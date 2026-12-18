import {
  BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, HttpCode, HttpException, HttpStatus, Injectable,
  NotFoundException, OnApplicationBootstrap, OnApplicationShutdown, Param, Post, Query, Req, ServiceUnavailableException, UseGuards,
} from '@nestjs/common';
import Anthropic from '@anthropic-ai/sdk';
import type { Request } from 'express';
import type { PoolClient } from 'pg';
import { AuthGuard, BenutzerId } from './auth';
import { belegAblegen, BELEG_TYPEN } from './belege.controller';
import { dateiInhalt } from './dateiablage';
import { DbService } from './db.service';
import { felder, uuid } from './eingabe';
import { HILFE_MODELL } from './hilfe.controller';
import { betrag, datum, KOSTENARTEN } from './projekte.controller';
import { spLesen } from './sharepoint';

/**
 * „Mein Budget“: jeder Mitarbeiter sieht je Projekt seinen Anteil, was verplant (angekündigt) und ausgegeben ist und was frei ist,
 * und erfasst eigene Ausgaben – mit Foto vom Kassenbon (die KI liest Händler, Datum, Betrag, MwSt) oder ohne Beleg.
 * Gedacht fürs Handy. Die Buchhaltung wird nicht ersetzt; Belege landen wie immer im Belegeingang (SharePoint).
 * Ampel: grün unter 80 %, gelb ab 80 %, rot ab 100 % (ausgegeben + verplant im Verhältnis zum Anteil).
 */

const AMPEL = (anteil: number | null, genutzt: number) =>
  anteil == null || anteil <= 0 ? (genutzt > 0 ? 'rot' : 'grau') : genutzt >= anteil ? 'rot' : genutzt >= anteil * 0.8 ? 'gelb' : 'gruen';

const MEINE_PROJEKTE = `
  select s.projekt_id, p.name as projekt, p.status, p.budget as projektbudget, v.name as projektleitung,
         s.anteil, s.notiz, s.ausgegeben, s.verplant, s.beantragt, s.ankuendigungen_offen, s.belege_fehlen, s.ohne_beleg,
         case when s.anteil is null then null else s.anteil - s.ausgegeben - s.verplant end as frei
  from app.anteil_stand s
  join app.projekt p on p.id = s.projekt_id
  left join app.benutzer v on v.id = p.verantwortlich_id
  where s.mandant_id = $1 and s.benutzer_id = app.aktueller_benutzer()
  order by p.status = 'abgeschlossen', p.name`;

export async function meinStand(c: PoolClient, m: string) {
  const { rows } = await c.query(MEINE_PROJEKTE, [m]);
  const projekte = rows.map((r) => {
    const anteil = r.anteil == null ? null : Number(r.anteil);
    const genutzt = Number(r.ausgegeben) + Number(r.verplant);
    return { ...r, prozent: anteil ? Math.round((genutzt / anteil) * 100) : null, ampel: AMPEL(anteil, genutzt) };
  });
  const k = await c.query(
    `select k.id, k.projekt_id, p.name as projekt, k.typ, k.status, to_char(k.datum, 'YYYY-MM-DD') as datum, k.beschreibung, k.betrag,
            k.brutto, k.zahlweg, k.auftragsnr, to_char(k.erwartet, 'YYYY-MM-DD') as erwartet, coalesce(f.name, k.lieferant_name) as haendler,
            k.beleg_id, k.ohne_beleg, k.auftrag_id, a.beschreibung as ankuendigung, ev.name as erfasst_von,
            k.typ = 'auftrag' and k.status = 'freigegeben' and k.erwartet < current_date as beleg_fehlt,
            case when k.typ = 'auftrag' then (current_date - k.datum) end as tage
     from app.projekt_kosten k
     join app.projekt p on p.id = k.projekt_id
     left join app.firma f on f.id = k.lieferant_id
     left join app.projekt_kosten a on a.id = k.auftrag_id
     left join app.benutzer ev on ev.id = k.erstellt_von
     where k.mandant_id = $1 and k.inhaber_id = app.aktueller_benutzer()
       and (k.typ = 'rechnung' or (k.status in ('beantragt', 'freigegeben')
                                   and not exists (select from app.projekt_kosten r where r.auftrag_id = k.id)))
     order by k.typ = 'rechnung', k.datum desc, k.erstellt_am desc limit 200`, [m]);
  return {
    projekte,
    ankuendigungen: k.rows.filter((x) => x.typ === 'auftrag'),
    ausgaben: k.rows.filter((x) => x.typ === 'rechnung').slice(0, 50),
    hinweise: projekte.filter((p) => p.ampel === 'gelb' || p.ampel === 'rot').map((p) => p.projekt_id),
    kostenarten: KOSTENARTEN,
    ki: !!process.env.ANTHROPIC_API_KEY,
  };
}

/** Projekt, in dem der angemeldete Benutzer eigene Ausgaben erfassen darf (Anteil, eigene Kosten oder Schreibrecht). */
async function eigenesProjekt(c: PoolClient, projekt: string) {
  const { rows } = await c.query(
    `select id, mandant_id, name, app.hat_anteil(id) or app.darf_schreiben(mandant_id) as ok from app.projekt where id = $1`, [projekt]);
  if (!rows[0]) throw new NotFoundException('Projekt nicht gefunden.');
  if (!rows[0].ok) throw new ForbiddenException('In diesem Projekt hast du keinen Budgetanteil. Bitte die Projektleitung fragen.');
  return rows[0] as { id: string; mandant_id: string; name: string };
}

export const netto = (brutto: number, satz: number | null) => Math.round((brutto / (1 + (satz ?? 0) / 100)) * 100) / 100;


export type Ausgabe = {
  projekt: string; brutto: number; satz: number | null; tag: string | null; haendler: string | null; beschreibung: string | null;
  kostenart: string | null; auftrag: string | null; beleg: string | null;
};

export function ausgabeEingabe(body: unknown): Ausgabe {
  const w = felder(body, ['projekt_id', 'brutto', 'mwst_satz', 'haendler', 'datum', 'beschreibung', 'kostenart', 'auftrag_id', 'beleg_id'],
    ['projekt_id', 'brutto']);
  const brutto = betrag(w.brutto, 'brutto')!;
  if (!(brutto > 0)) throw new BadRequestException('Bitte den Betrag eintragen.');
  const satz = w.mwst_satz == null ? null : betrag(w.mwst_satz, 'mwst_satz');
  if (satz != null && satz > 100) throw new BadRequestException('mwst_satz ist ungültig.');
  if (w.kostenart != null && !KOSTENARTEN.includes(String(w.kostenart))) throw new BadRequestException('kostenart ist unbekannt.');
  return {
    projekt: uuid(w.projekt_id, 'projekt_id'), brutto, satz, tag: datum(w.datum ?? null, 'datum'),
    haendler: (w.haendler as string | null) ?? null, beschreibung: (w.beschreibung as string | null) ?? null,
    kostenart: (w.kostenart as string | null) ?? null,
    auftrag: w.auftrag_id ? uuid(w.auftrag_id, 'auftrag_id') : null, beleg: w.beleg_id ? uuid(w.beleg_id, 'beleg_id') : null,
  };
}

/** Bucht eine eigene Ausgabe als Rechnung auf den Budgetanteil des angemeldeten Benutzers. */
export async function ausgabeBuchen(c: PoolClient, a: Ausgabe) {
  const p = await eigenesProjekt(c, a.projekt);
  if (a.auftrag) {
    const r = await c.query(
      `select status from app.projekt_kosten where id = $1 and projekt_id = $2 and typ = 'auftrag' and inhaber_id = app.aktueller_benutzer()`,
      [a.auftrag, a.projekt]);
    if (!r.rows[0]) throw new BadRequestException('Diese Ankündigung gehört nicht zu dir oder nicht zu diesem Projekt.');
    if (r.rows[0].status !== 'freigegeben') throw new BadRequestException('Die Ankündigung ist nicht (mehr) freigegeben.');
  }
  let dateiName: string | null = null;
  if (a.beleg) {
    const bl = await c.query(
      `select datei_name, mandant_id from app.beleg where id = $1 and erstellt_von = app.aktueller_benutzer()
         and not exists (select from app.projekt_kosten where beleg_id = $1)`, [a.beleg]);
    if (!bl.rows[0] || bl.rows[0].mandant_id !== p.mandant_id) throw new BadRequestException('Kassenbon nicht gefunden oder schon zugeordnet.');
    dateiName = bl.rows[0].datei_name;
  }
  const n = netto(a.brutto, a.satz);
  const k = await c.query(
    `insert into app.projekt_kosten (mandant_id, projekt_id, typ, datum, beschreibung, kostenart, betrag, mwst_satz, brutto,
                                     lieferant_name, auftrag_id, datei_name, beleg_id, inhaber_id, ohne_beleg)
     values ($1, $2, 'rechnung', coalesce($3::date, current_date), $4, $5, $6, $7, $8, $9, $10, $11, $12, app.aktueller_benutzer(), $13)
     returning id`,
    [p.mandant_id, a.projekt, a.tag, a.beschreibung, a.kostenart, n, a.satz, a.brutto, a.haendler, a.auftrag, dateiName, a.beleg, !a.beleg]);
  if (a.beleg) {
    await c.query(
      `update app.beleg set lieferant_name = $2, datum = coalesce($3::date, current_date), netto = $4, mwst_satz = $5, brutto = $6,
                            projekt_id = $7, auftrag_id = $8, notiz = $9, verworfen = false where id = $1`,
      [a.beleg, a.haendler, a.tag, n, a.satz, a.brutto, a.projekt, a.auftrag, a.beschreibung]);
  }
  if (a.auftrag) await c.query(`update app.projekt_kosten set status = 'abgeschlossen' where id = $1`, [a.auftrag]);
  return { kosten_id: k.rows[0].id as string, mandant_id: p.mandant_id };
}

export type Ankuendigung = { projekt: string; betrag: number; beschreibung: string; haendler: string | null; tag: string | null; zahlweg: string };

export function ankuendigungEingabe(body: unknown): Ankuendigung {
  const w = felder(body, ['projekt_id', 'betrag', 'beschreibung', 'haendler', 'datum', 'zahlweg'], ['projekt_id', 'betrag', 'beschreibung']);
  const wert = betrag(w.betrag, 'betrag')!;
  if (!(wert > 0)) throw new BadRequestException('Bitte den Betrag eintragen.');
  const zahlweg = String(w.zahlweg ?? 'auslage');
  if (!['rechnung', 'kreditkarte', 'auslage'].includes(zahlweg)) throw new BadRequestException('zahlweg ist unbekannt.');
  return {
    projekt: uuid(w.projekt_id, 'projekt_id'), betrag: wert, beschreibung: String(w.beschreibung), haendler: (w.haendler as string | null) ?? null,
    tag: datum(w.datum ?? null, 'datum'), zahlweg,
  };
}

/** Eigene Ankündigung (Auftrag mit dem angemeldeten Benutzer als Budgetinhaber). */
export async function ankuendigungBuchen(c: PoolClient, a: Ankuendigung) {
  const p = await eigenesProjekt(c, a.projekt);
  const k = await c.query(
    `insert into app.projekt_kosten (mandant_id, projekt_id, typ, datum, beschreibung, betrag, lieferant_name, zahlweg, ausfuehrend_id, inhaber_id)
     values ($1, $2, 'auftrag', coalesce($3::date, current_date), $4, $5, $6, $7, app.aktueller_benutzer(), app.aktueller_benutzer()) returning id`,
    [p.mandant_id, a.projekt, a.tag, a.beschreibung, a.betrag, a.haendler, a.zahlweg]);
  return { kosten_id: k.rows[0].id as string, mandant_id: p.mandant_id };
}

// ---------------------------------------------------------------- Kassenbon mit der KI auslesen

export type BonVorschlag = {
  haendler: string | null; datum: string | null; brutto: number | null; mwst_satz: number | null; beschreibung: string | null;
};

const BON_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['haendler', 'datum', 'brutto', 'mwst_satz', 'beschreibung'],
  properties: {
    haendler: { type: ['string', 'null'], description: 'Name des Geschäfts oder Lieferanten, z. B. „OBI Bozen“' },
    datum: { type: ['string', 'null'], description: 'Belegdatum als JJJJ-MM-TT' },
    brutto: { type: ['number', 'null'], description: 'Gesamtbetrag inkl. MwSt in Euro (zu zahlen)' },
    mwst_satz: { type: ['number', 'null'], description: 'Überwiegender MwSt-Satz in Prozent, z. B. 22, 19, 10' },
    beschreibung: { type: ['string', 'null'], description: 'Was gekauft wurde, höchstens 8 Wörter, z. B. „Schrauben, Holzleim, Klebeband“' },
  },
};

let client: Anthropic | undefined;

/** Liest Händler, Datum, Brutto und MwSt-Satz aus dem Foto oder PDF eines Kassenbons. Ohne ANTHROPIC_API_KEY: null. */
export async function bonAuslesen(inhalt: Buffer, typ: string): Promise<BonVorschlag | null> {
  if (!process.env.ANTHROPIC_API_KEY) return null;
  client ??= new Anthropic();
  const daten = inhalt.toString('base64');
  const datei: Anthropic.Beta.BetaContentBlockParam = typ === 'application/pdf'
    ? { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: daten } }
    : { type: 'image', source: { type: 'base64', media_type: typ as 'image/jpeg' | 'image/png' | 'image/webp', data: daten } };
  try {
    const a = await client.beta.messages.create({
      model: process.env.BON_MODELL || HILFE_MODELL(),
      max_tokens: 1000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      messages: [{
        role: 'user',
        content: [datei, {
          type: 'text',
          text: 'Das ist ein Kassenbon oder eine Rechnung (Deutsch oder Italienisch). Lies Händler, Belegdatum, Gesamtbetrag brutto in Euro, '
            + 'den überwiegenden MwSt-Satz und kurz, was gekauft wurde. Was nicht sicher lesbar ist: null.',
        }],
      }],
      output_config: { effort: 'low', format: { type: 'json_schema', schema: BON_SCHEMA } },
    });
    const t = a.content.find((x): x is Anthropic.Beta.BetaTextBlock => x.type === 'text')?.text ?? '';
    const r = JSON.parse(t) as Record<string, unknown>;
    const zahl = (v: unknown, max: number) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= max ? Math.round(v * 100) / 100 : null);
    const text = (v: unknown, n: number) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, n) : null);
    const d = typeof r.datum === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(r.datum) && !Number.isNaN(Date.parse(r.datum)) ? r.datum : null;
    return { haendler: text(r.haendler, 120), datum: d, brutto: zahl(r.brutto, 1_000_000), mwst_satz: zahl(r.mwst_satz, 100), beschreibung: text(r.beschreibung, 200) };
  } catch (e) {
    if (e instanceof Anthropic.RateLimitError) throw new HttpException('Die KI ist gerade ausgelastet. Bitte die Angaben selbst eintragen.', HttpStatus.TOO_MANY_REQUESTS);
    console.warn(`Kassenbon nicht ausgelesen: ${e instanceof Error ? e.message : e}`);
    return null;
  }
}

@Controller('api')
@UseGuards(AuthGuard)
export class MeinBudgetController {
  constructor(private readonly db: DbService) {}

  /** Mein Stand je Projekt, offene Ankündigungen, letzte Ausgaben. Verschickt fällige Erinnerungen dieses Mandanten. */
  @Get('mein-budget')
  stand(@BenutzerId() b: string, @Query('mandant') mandant?: string) {
    const m = uuid(mandant, 'mandant');
    return this.db.alsBenutzer(b, async (c) => {
      await c.query('select app.beleg_erinnerungen($1)', [m]);
      return meinStand(c, m);
    });
  }

  /**
   * Kassenbon fotografieren: Datei in den Belegeingang (wie unter Belege), dann liest die KI die Angaben aus.
   * Zugeordnet wird erst mit POST mein-budget/ausgabe und beleg_id, nachdem der Mitarbeiter die Angaben bestätigt hat.
   */
  @Post('mein-budget/bon')
  async bon(@BenutzerId() b: string, @Query('mandant') mandant: string | undefined, @Req() req: Request) {
    const m = uuid(mandant, 'mandant');
    const beleg = await belegAblegen(this.db, b, m, req, 'select app.darf_schreiben($1) or app.hat_anteil_im_mandant($1) as ok');
    const typ = String(req.header('content-type') ?? '').split(';')[0].trim().toLowerCase();
    let vorschlag: BonVorschlag | null = null;
    let kiFehler: string | null = null;
    try { vorschlag = BELEG_TYPEN[typ] ? await bonAuslesen(req.body as Buffer, typ) : null; } catch (e) {
      kiFehler = e instanceof Error ? e.message : 'Die KI konnte den Bon nicht lesen.';
    }
    return { beleg_id: beleg.id, datei_name: beleg.datei_name, vorschlag, ki_fehler: kiFehler, ki: !!process.env.ANTHROPIC_API_KEY };
  }

  /** Einen schon hochgeladenen Bon noch einmal auslesen lassen (z. B. nach einem Fehler der KI). */
  @Post('mein-budget/bon/:id/auslesen')
  @HttpCode(200)
  async nochmal(@BenutzerId() b: string, @Param('id') idRoh: string) {
    const id = uuid(idRoh);
    if (!process.env.ANTHROPIC_API_KEY) throw new ServiceUnavailableException('Das Auslesen per KI ist noch nicht eingerichtet (ANTHROPIC_API_KEY fehlt).');
    const d = await this.db.alsBenutzer(b, async (c) => {
      const { rows } = await c.query(
        `select mime_typ, sha256, inhalt, speicher, sp_tenant_id, sp_drive_id, sp_item_id from app.beleg
         where id = $1 and erstellt_von = app.aktueller_benutzer()`, [id]);
      if (!rows[0]) throw new NotFoundException('Beleg nicht gefunden.');
      return rows[0];
    });
    const inhalt: Buffer = d.speicher === 'sharepoint' ? await spLesen(d.sp_tenant_id, d.sp_drive_id, d.sp_item_id) : await dateiInhalt(d, 10 * 1024 * 1024);
    return { vorschlag: await bonAuslesen(inhalt, d.mime_typ) };
  }

  /**
   * Eigene Ausgabe erfassen – mit Kassenbon (beleg_id) oder ohne Beleg. Betrag brutto wie auf dem Bon; im Budget zählt netto.
   * Mit auftrag_id ersetzt sie die eigene Ankündigung: die Ankündigung ist damit abgeschlossen.
   */
  @Post('mein-budget/ausgabe')
  ausgabe(@BenutzerId() b: string, @Body() body: unknown) {
    const a = ausgabeEingabe(body);
    return this.db.alsBenutzer(b, async (c) => {
      const r = await ausgabeBuchen(c, a);
      return { kosten_id: r.kosten_id, ...(await meinStand(c, r.mandant_id)) };
    });
  }

  /** Eigene Ausgabe ankündigen (z. B. vor dem Baumarkt). Zählt sofort als verplant; über der Freigabegrenze wird sie beantragt. */
  @Post('mein-budget/ankuendigung')
  ankuendigen(@BenutzerId() b: string, @Body() body: unknown) {
    const a = ankuendigungEingabe(body);
    return this.db.alsBenutzer(b, async (c) => meinStand(c, (await ankuendigungBuchen(c, a)).mandant_id));
  }

  /** Eigene Ankündigung stornieren (es wurde nichts ausgegeben) bzw. den Antrag zurückziehen. */
  @Post('mein-budget/ankuendigung/:id/storno')
  @HttpCode(200)
  storno(@BenutzerId() b: string, @Param('id') idRoh: string) {
    const id = uuid(idRoh);
    return this.db.alsBenutzer(b, async (c) => {
      const r = await c.query(
        `update app.projekt_kosten set status = 'storniert' where id = $1 and typ = 'auftrag' and inhaber_id = app.aktueller_benutzer()
           and status in ('beantragt', 'freigegeben') and not exists (select from app.projekt_kosten x where x.auftrag_id = $1)
         returning mandant_id`, [id]);
      if (!r.rows[0]) throw new ConflictException('Diese Ankündigung kann nicht (mehr) storniert werden.');
      return meinStand(c, r.rows[0].mandant_id);
    });
  }
}

/** Stündlich: Erinnerungen „Beleg fehlt“ für alle Mandanten (zusätzlich zu jedem Aufruf von „Mein Budget“). */
@Injectable()
export class BelegErinnerungen implements OnApplicationBootstrap, OnApplicationShutdown {
  private uhr?: NodeJS.Timeout;
  constructor(private readonly db: DbService) {}

  onApplicationBootstrap() {
    // Nicht in Tests (node --test) und abschaltbar mit ERINNERUNGEN=0.
    if (process.env.ERINNERUNGEN === '0' || process.env.NODE_TEST_CONTEXT) return;
    const lauf = () => this.db.system('select app.beleg_erinnerungen()').catch((e) => console.warn(`Beleg-Erinnerungen: ${e instanceof Error ? e.message : e}`));
    this.uhr = setInterval(lauf, 60 * 60 * 1000);
    this.uhr.unref();
    setTimeout(lauf, 30_000).unref();
  }

  onApplicationShutdown() {
    if (this.uhr) clearInterval(this.uhr);
  }
}
