import {
  BadRequestException, Body, ConflictException, Controller, Delete, ForbiddenException, Get, HttpCode, Injectable, NotFoundException,
  OnApplicationBootstrap, OnApplicationShutdown, Param, Post, Put, Query, UseGuards,
} from '@nestjs/common';
import Anthropic from '@anthropic-ai/sdk';
import type { PoolClient } from 'pg';
import { AuthGuard, BenutzerId } from './auth';
import { Bereich } from './bereich';
import { BELEG_MAX, BELEG_TYPEN, belegDateiAblegen, dateiname } from './belege.controller';
import { DbService } from './db.service';
import { felder, uuid } from './eingabe';
import { HILFE_MODELL } from './hilfe.controller';
import { ankuendigungBuchen, ausgabeBuchen, ausgabeEingabe, meinStand, netto } from './mein-budget.controller';
import { graphAufruf } from './sharepoint';

/**
 * Rechnungen und Bestellbestätigungen per Mail (Ingmar, 18.12.2026).
 *
 * Mitarbeiter leiten Mails an das Postfach des Mandanten weiter (Einstellungen → SharePoint → „Postfach für Rechnungen“).
 * Uplift ruft es alle 5 Minuten über Microsoft Graph ab, erkennt den Mitarbeiter am Absender, legt PDF- und Bildanhänge in den
 * Belegeingang und lässt die KI Art, Händler, Datum, Betrag und Projekt vorschlagen. In der Glocke bestätigt der Mitarbeiter den
 * Vorschlag oder beantwortet die Rückfrage in eigenen Worten; daraus schlägt die KI das Projekt vor. Gebucht wird nur nach Bestätigung.
 */

export type Mail = { von: string; betreff: string; text: string; mail_id: string; anhaenge: { name: string; typ: string; inhalt: Buffer }[] };

type Kandidat = { id: string; name: string; notiz: string | null; anteil: string | null; projektart: string | null };
export type MailVorschlag = {
  art: 'rechnung' | 'bestellung' | null; haendler: string | null; datum: string | null; brutto: number | null; mwst_satz: number | null;
  beschreibung: string | null; projekt_id: string | null; sicher: boolean; begruendung: string | null; frage: string | null;
};

const SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['art', 'haendler', 'datum', 'brutto', 'mwst_satz', 'beschreibung', 'projekt_id', 'sicher', 'begruendung', 'frage'],
  properties: {
    art: { type: ['string', 'null'], enum: ['rechnung', 'bestellung', null], description: 'rechnung = Rechnung/Quittung, bestellung = Bestell- oder Auftragsbestätigung' },
    haendler: { type: ['string', 'null'] },
    datum: { type: ['string', 'null'], description: 'JJJJ-MM-TT' },
    brutto: { type: ['number', 'null'], description: 'Gesamtbetrag inkl. MwSt in Euro' },
    mwst_satz: { type: ['number', 'null'] },
    beschreibung: { type: ['string', 'null'], description: 'Was gekauft wurde, höchstens 8 Wörter' },
    projekt_id: { type: ['string', 'null'], description: 'ID eines Projekts aus der Liste oder null' },
    sicher: { type: 'boolean', description: 'true nur, wenn das Projekt eindeutig aus Mail oder Antwort hervorgeht' },
    begruendung: { type: ['string', 'null'], description: 'Ein kurzer Satz, warum dieses Projekt' },
    frage: { type: ['string', 'null'], description: 'Wenn nicht sicher: eine kurze, freundliche Rückfrage an den Mitarbeiter (Du-Form)' },
  },
};

let client: Anthropic | undefined;

/** Ohne KI: Projekt, dessen Name (ein Wort ab 4 Buchstaben) im Text vorkommt; bei genau einem Anteil dieses Projekt, aber unsicher. */
function ohneKi(text: string, projekte: Kandidat[]): Pick<MailVorschlag, 'projekt_id' | 'sicher' | 'begruendung'> {
  const t = text.toLowerCase();
  const treffer = projekte.filter((p) => p.name.toLowerCase().split(/[^\p{L}\p{N}]+/u).some((w) => w.length >= 4 && t.includes(w)));
  if (treffer.length === 1) return { projekt_id: treffer[0].id, sicher: false, begruendung: `„${treffer[0].name}“ kommt im Text vor.` };
  const mitAnteil = projekte.filter((p) => p.anteil != null);
  if (mitAnteil.length === 1) return { projekt_id: mitAnteil[0].id, sicher: false, begruendung: 'Dein einziges Projekt mit Budgetanteil.' };
  return { projekt_id: null, sicher: false, begruendung: null };
}

/** KI: Angaben aus Mail und Anhang lesen und ein Projekt vorschlagen; mit antwort nur noch das Projekt aus der Antwort des Mitarbeiters. */
export async function mailAuswerten(m: { betreff: string | null; text: string | null; antwort?: string | null; datei?: { typ: string; inhalt: Buffer } },
  projekte: Kandidat[]): Promise<MailVorschlag> {
  const leer: MailVorschlag = { art: null, haendler: null, datum: null, brutto: null, mwst_satz: null, beschreibung: null, projekt_id: null,
    sicher: false, begruendung: null, frage: null };
  if (!process.env.ANTHROPIC_API_KEY) return { ...leer, ...ohneKi([m.antwort, m.betreff, m.text].filter(Boolean).join(' '), projekte) };
  client ??= new Anthropic();
  const inhalt: Anthropic.Beta.BetaContentBlockParam[] = [];
  if (m.datei && !m.antwort) {
    const data = m.datei.inhalt.toString('base64');
    inhalt.push(m.datei.typ === 'application/pdf'
      ? { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data } }
      : { type: 'image', source: { type: 'base64', media_type: m.datei.typ as 'image/jpeg', data } });
  }
  inhalt.push({
    type: 'text',
    text: `Ein Mitarbeiter hat diese Mail an das Belegpostfach weitergeleitet (Rechnung oder Bestellbestätigung, Deutsch oder Italienisch).
Lies die Angaben und schlage das passende Projekt vor. Projekte (id | Name | Art | Notiz | Budgetanteil des Mitarbeiters):
${projekte.map((p) => `${p.id} | ${p.name} | ${p.projektart ?? ''} | ${(p.notiz ?? '').slice(0, 120)} | ${p.anteil ?? 'kein Anteil'}`).join('\n')}

Betreff: ${(m.betreff ?? '').slice(0, 300)}
Mailtext (gekürzt):
${(m.text ?? '').slice(0, 4000)}
${m.antwort ? `\nDer Mitarbeiter hat auf die Rückfrage, wozu das gehört, geantwortet: „${m.antwort.slice(0, 1000)}“\nWähle danach das Projekt.` : ''}
Was nicht sicher lesbar ist: null. Projekte mit Budgetanteil des Mitarbeiters sind wahrscheinlicher.`,
  });
  try {
    const a = await client.beta.messages.create({
      model: process.env.BON_MODELL || HILFE_MODELL(),
      max_tokens: 1500,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      messages: [{ role: 'user', content: inhalt }],
      output_config: { effort: 'low', format: { type: 'json_schema', schema: SCHEMA } },
    });
    const r = JSON.parse(a.content.find((x): x is Anthropic.Beta.BetaTextBlock => x.type === 'text')?.text ?? '{}') as Record<string, unknown>;
    const zahl = (v: unknown, max: number) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= max ? Math.round(v * 100) / 100 : null);
    const text = (v: unknown, n: number) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, n) : null);
    const projekt = typeof r.projekt_id === 'string' && projekte.some((p) => p.id === r.projekt_id) ? r.projekt_id : null;
    return {
      art: r.art === 'rechnung' || r.art === 'bestellung' ? r.art : null,
      haendler: text(r.haendler, 200),
      datum: typeof r.datum === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(r.datum) && !Number.isNaN(Date.parse(r.datum)) ? r.datum : null,
      brutto: zahl(r.brutto, 1_000_000), mwst_satz: zahl(r.mwst_satz, 100), beschreibung: text(r.beschreibung, 500),
      projekt_id: projekt, sicher: r.sicher === true && !!projekt, begruendung: text(r.begruendung, 500), frage: text(r.frage, 500),
    };
  } catch (e) {
    console.warn(`Mail nicht ausgewertet: ${e instanceof Error ? e.message : e}`);
    return { ...leer, ...ohneKi([m.antwort, m.betreff, m.text].filter(Boolean).join(' '), projekte) };
  }
}

/** Mögliche Projekte für den angemeldeten Benutzer: seine Anteile zuerst, dann offene Projekte des Mandanten. */
async function kandidaten(c: PoolClient, m: string): Promise<Kandidat[]> {
  const { rows } = await c.query(
    `select p.id, p.name, p.notiz, a.betrag::text as anteil, pa.name as projektart
     from app.projekt p left join app.projektart pa on pa.id = p.projektart_id
     left join app.projekt_anteil a on a.projekt_id = p.id and a.benutzer_id = app.aktueller_benutzer()
     where p.mandant_id = $1 and (p.status <> 'abgeschlossen' or a.id is not null)
       and (a.id is not null or app.darf_schreiben(p.mandant_id))
     order by a.id is null, p.start desc nulls last limit 60`, [m]);
  return rows;
}

const FRAGE = (betreff: string | null) => `Wozu gehört „${(betreff ?? 'deine weitergeleitete Mail').slice(0, 120)}“? Schreib kurz, wofür das war, dann schlage ich das Projekt vor.`;

/** Eine Mail verarbeiten: Absender erkennen, Anhänge in den Belegeingang, Vorschlag der KI, Eintrag für die Glocke. */
export async function mailVerarbeiten(db: DbService, m: string, mail: Mail): Promise<{ id: string | null; status: string }> {
  const von = mail.von.trim().toLowerCase();
  if ((await db.system('select app.mail_bekannt($1, $2) as ja', [m, mail.mail_id])).rows[0].ja) return { id: null, status: 'doppelt' };
  const b: string | null = (await db.system('select app.mail_absender($1, $2) as id', [m, von])).rows[0].id;
  const dateien = mail.anhaenge.filter((a) => BELEG_TYPEN[a.typ]?.(a.inhalt) && a.inhalt.length <= BELEG_MAX);
  if (!b) {
    const r = await db.system('select app.mail_unbekannt($1, $2, $3, $4, $5, $6) as id', [m, von, mail.betreff, mail.text, mail.mail_id, dateien.length]);
    return { id: r.rows[0].id, status: 'unbekannt' };
  }
  // Erster lesbarer Anhang wird der Beleg; weitere landen ebenfalls im Belegeingang.
  let beleg: { id: string } | null = null;
  for (const a of dateien) {
    try {
      const x = await belegDateiAblegen(db, b, m, { typ: a.typ, inhalt: a.inhalt, name: dateiname(a.name) },
        'select app.darf_schreiben($1) or app.hat_anteil_im_mandant($1) as ok');
      beleg ??= x;
    } catch (e) {
      if (e instanceof ConflictException && typeof e.getResponse() === 'object') {
        const id = (e.getResponse() as { id?: string }).id;
        if (id && !beleg) beleg = { id };
      } else if (!(e instanceof ForbiddenException)) throw e;
    }
  }
  const projekte = await db.alsBenutzer(b, (c) => kandidaten(c, m));
  const v = await mailAuswerten({ betreff: mail.betreff, text: mail.text, datei: beleg ? dateien[0] : undefined }, projekte);
  return db.alsBenutzer(b, async (c) => {
    const r = await c.query(
      `insert into app.mail_eingang (mandant_id, benutzer_id, absender, betreff, text, mail_id, beleg_id, anhaenge, art, haendler, datum, brutto,
                                     mwst_satz, beschreibung, projekt_id, begruendung, frage, status)
       values ($1, app.aktueller_benutzer(), $2, left($3, 500), left($4, 8000), $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17)
       on conflict (mandant_id, mail_id) do nothing returning id, status`,
      [m, von, mail.betreff, mail.text, mail.mail_id, beleg?.id ?? null, dateien.length, v.art ?? (beleg ? 'rechnung' : null), v.haendler, v.datum,
        v.brutto, v.mwst_satz, v.beschreibung, v.projekt_id, v.begruendung, v.sicher ? null : (v.frage ?? FRAGE(mail.betreff)),
        v.projekt_id ? 'vorschlag' : 'frage']);
    return r.rows[0] ?? { id: null, status: 'doppelt' };
  });
}

const GLOCKE = `
  select e.id, e.absender, e.betreff, left(e.text, 1500) as text, e.empfangen_am, e.beleg_id, bl.datei_name, e.anhaenge, e.art, e.haendler,
         to_char(e.datum, 'YYYY-MM-DD') as datum, e.brutto, e.mwst_satz, e.beschreibung, e.projekt_id, p.name as projekt, e.begruendung,
         e.frage, e.antwort, e.status
  from app.mail_eingang e left join app.projekt p on p.id = e.projekt_id left join app.beleg bl on bl.id = e.beleg_id`;

async function glocke(c: PoolClient, m: string) {
  const { rows } = await c.query(
    `${GLOCKE} where e.mandant_id = $1 and e.benutzer_id = app.aktueller_benutzer() and e.status in ('frage', 'vorschlag')
     order by e.erstellt_am desc limit 50`, [m]);
  const projekte = await kandidaten(c, m);
  return { offen: rows, projekte: projekte.map((p) => ({ id: p.id, name: p.name, anteil: p.anteil })) };
}

async function eigener(c: PoolClient, id: string) {
  const { rows } = await c.query(`${GLOCKE} where e.id = $1 and e.benutzer_id = app.aktueller_benutzer()`, [id]);
  if (!rows[0]) throw new NotFoundException('Nicht gefunden.');
  return rows[0];
}

@Controller('api')
@UseGuards(AuthGuard)
export class MaileingangController {
  constructor(private readonly db: DbService) {}

  /** Glocke: eigene weitergeleitete Mails, die auf Bestätigung oder Antwort warten. */
  @Get('glocke')
  zeigen(@BenutzerId() b: string, @Query('mandant') mandant?: string) {
    const m = uuid(mandant, 'mandant');
    return this.db.alsBenutzer(b, (c) => glocke(c, m));
  }

  /** Antwort auf die Rückfrage („Deko für den Messestand Köln“): die KI schlägt daraufhin das Projekt vor. */
  @Post('glocke/:id/antwort')
  @HttpCode(200)
  async antwort(@BenutzerId() b: string, @Param('id') idRoh: string, @Body() body: unknown) {
    const id = uuid(idRoh);
    const text = String(felder(body, ['text'], ['text']).text).slice(0, 1000);
    const e = await this.db.alsBenutzer(b, async (c) => {
      const x = await eigener(c, id);
      if (!['frage', 'vorschlag'].includes(x.status)) throw new ConflictException('Diese Mail ist schon erledigt.');
      const m = (await c.query('select mandant_id from app.mail_eingang where id = $1', [id])).rows[0].mandant_id as string;
      return { ...x, mandant_id: m, projekte: await kandidaten(c, m) };
    });
    const v = await mailAuswerten({ betreff: e.betreff, text: e.text, antwort: text }, e.projekte);
    return this.db.alsBenutzer(b, async (c) => {
      await c.query(
        `update app.mail_eingang set antwort = $2, projekt_id = $3, begruendung = $4, status = case when $3::uuid is null then 'frage' else 'vorschlag' end,
                                     frage = case when $3::uuid is null then $5 else frage end where id = $1`,
        [id, text, v.projekt_id, v.begruendung, v.frage ?? 'Ich habe kein passendes Projekt gefunden. Bitte wähle es aus der Liste.']);
      return glocke(c, e.mandant_id);
    });
  }

  /**
   * Bestätigen: Rechnung → Ausgabe auf den eigenen Budgetanteil (Beleg dem Projekt zugeordnet);
   * Bestellbestätigung → Ankündigung (verplant), der Anhang bleibt als Nachweis im Belegeingang (verworfen, mit Vermerk).
   */
  @Post('glocke/:id/zuordnen')
  @HttpCode(200)
  zuordnen(@BenutzerId() b: string, @Param('id') idRoh: string, @Body() body: unknown) {
    const id = uuid(idRoh);
    const w = felder(body, ['art', 'zahlweg'], ['art']);
    if (!['rechnung', 'bestellung'].includes(String(w.art))) throw new BadRequestException('art ist rechnung oder bestellung.');
    const zahlweg = String(w.zahlweg ?? 'kreditkarte');
    if (!['rechnung', 'kreditkarte', 'auslage'].includes(zahlweg)) throw new BadRequestException('zahlweg ist unbekannt.');
    return this.db.alsBenutzer(b, async (c) => {
      const e = await eigener(c, id);
      if (!['frage', 'vorschlag'].includes(e.status)) throw new ConflictException('Diese Mail ist schon erledigt.');
      const a = ausgabeEingabe({ ...(body as object), beleg_id: w.art === 'rechnung' ? e.beleg_id : null });
      let kosten: string;
      let mandant: string;
      if (w.art === 'rechnung') {
        ({ kosten_id: kosten, mandant_id: mandant } = await ausgabeBuchen(c, a));
      } else {
        ({ kosten_id: kosten, mandant_id: mandant } = await ankuendigungBuchen(c, {
          projekt: a.projekt, betrag: netto(a.brutto, a.satz), beschreibung: a.beschreibung ?? e.betreff ?? 'Bestellung', haendler: a.haendler,
          tag: a.tag, zahlweg,
        }));
        if (e.beleg_id) {
          const nr = (await c.query('select auftragsnr from app.projekt_kosten where id = $1', [kosten])).rows[0]?.auftragsnr;
          await c.query(`update app.beleg set verworfen = true, projekt_id = $2, notiz = $3 where id = $1
                           and not exists (select from app.projekt_kosten where beleg_id = $1)`,
            [e.beleg_id, a.projekt, `Bestellbestätigung zu ${nr ?? 'Ankündigung'}, keine Rechnung`]).catch(() => undefined);
        }
      }
      await c.query(
        `update app.mail_eingang set status = 'erledigt', erledigt_am = now(), kosten_id = $2, projekt_id = $3, art = $4, brutto = $5,
                                     mwst_satz = $6, haendler = $7, beschreibung = $8 where id = $1`,
        [id, kosten, a.projekt, w.art, a.brutto, a.satz, a.haendler, a.beschreibung]);
      return { ...(await glocke(c, mandant)), mein_budget: await meinStand(c, mandant) };
    });
  }

  @Post('glocke/:id/verwerfen')
  @HttpCode(200)
  verwerfen(@BenutzerId() b: string, @Param('id') idRoh: string) {
    const id = uuid(idRoh);
    return this.db.alsBenutzer(b, async (c) => {
      const r = await c.query(
        `update app.mail_eingang set status = 'verworfen', erledigt_am = now() where id = $1 and benutzer_id = app.aktueller_benutzer()
           and status in ('frage', 'vorschlag') returning mandant_id`, [id]);
      if (!r.rows[0]) throw new ConflictException('Diese Mail ist schon erledigt.');
      return glocke(c, r.rows[0].mandant_id);
    });
  }

  /** Belege → „Per Mail“: alle weitergeleiteten Mails des Mandanten (Mandantenleiter, Administratoren), auch unbekannte Absender. */
  @Bereich('belege')
  @Get('maileingang')
  liste(@BenutzerId() b: string, @Query('mandant') mandant?: string) {
    const m = uuid(mandant, 'mandant');
    return this.db.alsBenutzer(b, async (c) => {
      const { rows } = await c.query(
        `${GLOCKE.replace('select e.id,', 'select e.id, mb.name as mitarbeiter, e.erledigt_am,')} left join app.benutzer mb on mb.id = e.benutzer_id
         where e.mandant_id = $1 order by e.erstellt_am desc limit 200`, [m]);
      const e = await c.query('select postfach, aktiv, abgerufen_am, fehler from app.mandant_maileingang where mandant_id = $1', [m]);
      return { mails: rows, einstellung: e.rows[0] ?? null, rechte: (await c.query('select app.darf_loeschen($1) as aendern', [m])).rows[0] };
    });
  }

  /** Postfach einstellen (Mandantenleiter, Administratoren). Braucht die SharePoint-Einstellung (Tenant). */
  @Bereich('einstellungen')
  @Put('mandanten/:mandant/maileingang')
  speichern(@BenutzerId() b: string, @Param('mandant') mRoh: string, @Body() body: unknown) {
    const m = uuid(mRoh, 'mandant');
    const w = felder(body, ['postfach', 'aktiv'], ['postfach']);
    const postfach = String(w.postfach).trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[a-z]{2,}$/.test(postfach)) throw new BadRequestException('Bitte eine Mailadresse angeben, z. B. belege@firma.de.');
    return this.db.alsBenutzer(b, async (c) => {
      if (!(await c.query('select app.darf_loeschen($1) as ok', [m])).rows[0].ok) throw new ForbiddenException('Nur Mandantenleiter und Administratoren.');
      await c.query(
        `insert into app.mandant_maileingang (mandant_id, postfach, aktiv) values ($1, $2, $3)
         on conflict (mandant_id) do update set postfach = excluded.postfach, aktiv = excluded.aktiv, fehler = null,
           geaendert_von = app.aktueller_benutzer(), geaendert_am = now()`, [m, postfach, w.aktiv !== false]);
      const sp = (await c.query('select 1 from app.mandant_sharepoint where mandant_id = $1', [m])).rowCount;
      return { postfach, aktiv: w.aktiv !== false, hinweis: sp ? null : 'Erst wenn SharePoint eingerichtet ist (Tenant), ruft Uplift das Postfach ab.' };
    });
  }

  @Bereich('einstellungen')
  @Delete('mandanten/:mandant/maileingang')
  @HttpCode(204)
  async entfernen(@BenutzerId() b: string, @Param('mandant') mRoh: string) {
    const m = uuid(mRoh, 'mandant');
    await this.db.alsBenutzer(b, (c) => c.query('delete from app.mandant_maileingang where mandant_id = $1', [m]));
  }

  /**
   * Nur im Testzugang (AUTH_MODUS=dev): eine weitergeleitete Mail nachstellen, ohne Postfach. Absender ist der angemeldete Benutzer,
   * wenn nicht anders angegeben. Anhang als Base64.
   */
  @Post('maileingang/probe')
  async probe(@BenutzerId() b: string, @Query('mandant') mandant: string | undefined, @Body() body: unknown) {
    if (process.env.AUTH_MODUS !== 'dev') throw new NotFoundException();
    const m = uuid(mandant, 'mandant');
    const w = felder(body, ['von', 'betreff', 'text', 'anhang', 'anhang_typ', 'anhang_name']);
    const von = (w.von as string | null) ?? (await this.db.alsBenutzer(b, async (c) => (await c.query('select email from app.benutzer where id = $1', [b])).rows[0].email));
    const anhaenge = w.anhang ? [{ name: String(w.anhang_name ?? 'Rechnung.pdf'), typ: String(w.anhang_typ ?? 'application/pdf'), inhalt: Buffer.from(String(w.anhang), 'base64') }] : [];
    return mailVerarbeiten(this.db, m, {
      von: String(von), betreff: String(w.betreff ?? ''), text: String(w.text ?? ''), mail_id: `probe-${Date.now()}-${Math.random()}`, anhaenge,
    });
  }
}

// ---------------------------------------------------------------- Abruf über Microsoft Graph

/** HTML der Mail grob in Text (für KI und Anzeige). */
export function mailText(html: string) {
  return html.replace(/<(style|script)[\s\S]*?<\/\1>/gi, ' ').replace(/<br\s*\/?>|<\/p>|<\/div>|<\/tr>/gi, '\n').replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
    .replace(/[ \t]+/g, ' ').replace(/\n\s*\n+/g, '\n').trim().slice(0, 8000);
}

/** Bei weitergeleiteten Mails steht der echte Absender als From; der Mitarbeiter ist der, der weiterleitet (Absender der Mail an uns). */
async function postfachAbrufen(db: DbService, p: { mandant_id: string; postfach: string; tenant_id: string }) {
  const basis = `/users/${encodeURIComponent(p.postfach)}/mailFolders/inbox/messages`;
  const res = await graphAufruf(p.tenant_id, 'GET',
    `${basis}?$filter=isRead eq false&$top=20&$select=id,subject,from,sender,body,hasAttachments,receivedDateTime&$orderby=receivedDateTime`);
  if (!res.ok) throw new Error(`Postfach ${p.postfach}: Fehler ${res.status}`);
  const liste = ((await res.json()) as { value: { id: string; subject?: string; from?: { emailAddress?: { address?: string } };
    sender?: { emailAddress?: { address?: string } }; body?: { contentType?: string; content?: string }; hasAttachments?: boolean }[] }).value ?? [];
  for (const n of liste) {
    const anhaenge: Mail['anhaenge'] = [];
    if (n.hasAttachments) {
      const a = await graphAufruf(p.tenant_id, 'GET', `${basis}/${encodeURIComponent(n.id)}/attachments?$top=10`);
      if (a.ok) {
        for (const x of ((await a.json()) as { value: { '@odata.type'?: string; name?: string; contentType?: string; contentBytes?: string; size?: number }[] }).value ?? []) {
          if (x['@odata.type'] !== '#microsoft.graph.fileAttachment' || !x.contentBytes || (x.size ?? 0) > BELEG_MAX) continue;
          const typ = (x.contentType ?? '').toLowerCase().split(';')[0];
          anhaenge.push({ name: x.name ?? 'Anhang', typ: typ === 'image/jpg' ? 'image/jpeg' : typ, inhalt: Buffer.from(x.contentBytes, 'base64') });
        }
      }
    }
    const body = n.body?.content ?? '';
    await mailVerarbeiten(db, p.mandant_id, {
      von: n.sender?.emailAddress?.address ?? n.from?.emailAddress?.address ?? '', betreff: n.subject ?? '',
      text: n.body?.contentType === 'html' ? mailText(body) : body.slice(0, 8000), mail_id: n.id, anhaenge,
    });
    await graphAufruf(p.tenant_id, 'PATCH', `${basis}/${encodeURIComponent(n.id)}`, { json: { isRead: true } }).catch(() => undefined);
  }
}

/** Alle 5 Minuten die Postfächer abrufen (nicht in Tests, abschaltbar mit MAILEINGANG=0). */
@Injectable()
export class MailAbruf implements OnApplicationBootstrap, OnApplicationShutdown {
  private uhr?: NodeJS.Timeout;
  private laeuft = false;
  constructor(private readonly db: DbService) {}

  onApplicationBootstrap() {
    if (process.env.MAILEINGANG === '0' || process.env.NODE_TEST_CONTEXT || !process.env.MS_CLIENT_ID) return;
    this.uhr = setInterval(() => void this.lauf(), 5 * 60 * 1000);
    this.uhr.unref();
  }

  async lauf() {
    if (this.laeuft) return;
    this.laeuft = true;
    try {
      for (const p of (await this.db.system('select * from app.maileingang_postfaecher()')).rows) {
        let fehler: string | null = null;
        try { await postfachAbrufen(this.db, p); } catch (e) { fehler = (e instanceof Error ? e.message : String(e)).slice(0, 300); console.warn(`Maileingang: ${fehler}`); }
        await this.db.system('select app.maileingang_stand($1, $2)', [p.mandant_id, fehler]);
      }
    } finally { this.laeuft = false; }
  }

  onApplicationShutdown() {
    if (this.uhr) clearInterval(this.uhr);
  }
}

