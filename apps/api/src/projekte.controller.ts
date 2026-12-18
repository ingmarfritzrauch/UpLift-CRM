import {
  BadRequestException, Body, ConflictException, Controller, Delete, ForbiddenException, Get, HttpCode, NotFoundException, Param, Patch, Post, Put, Query, UseGuards,
} from '@nestjs/common';
import type { PoolClient } from 'pg';
import { AuthGuard, BenutzerId } from './auth';
import { Bereich } from './bereich';
import { betreuungFilter } from './betreuung.controller';
import { DbService } from './db.service';
import { felder, setzen, uuid } from './eingabe';
import { nichtsGetroffen } from './firmen.controller';

const PROJEKT_FELDER = [
  'name', 'projektart_id', 'phase', 'status', 'start', 'ende', 'verantwortlich_id', 'budget', 'notiz', 'marketing_budget_id',
  'herstellermarke_id', 'eigenmarke_id', 'kundenmarke_id',
] as const;
const KOSTEN_FELDER = [
  'typ', 'datum', 'beschreibung', 'kostenart', 'betrag', 'mwst_satz', 'brutto', 'lieferant_id', 'lieferant_name',
  'rechnungsnr', 'faellig', 'auftrag_id', 'erwartet', 'status', 'datei_name', 'zahlweg', 'ausfuehrend_id', 'inhaber_id', 'ohne_beleg',
] as const;
const STATUS = ['planung', 'laufend', 'abgeschlossen'];
const KOSTEN_TYPEN = ['rechnung', 'auftrag', 'plan'];
const AUFTRAG_STATUS = ['beantragt', 'freigegeben', 'abgeschlossen', 'storniert', 'abgelehnt'];
const ZAHLWEGE = ['rechnung', 'kreditkarte', 'auslage'];
/** Kostenarten wie im Prototyp. */
export const KOSTENARTEN = [
  'Standfläche und Raum', 'Catering', 'Einladungen und Werbemittel', 'Muster und Ware', 'Reise', 'Personal', 'Agentur',
  'Entwicklung und Labor', 'Sonstiges',
];

export function datum(v: unknown, feld: string): string | null {
  if (v == null) return null;
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v) || Number.isNaN(Date.parse(v))) {
    throw new BadRequestException(`${feld} ist kein gültiges Datum (JJJJ-MM-TT).`);
  }
  return v;
}

export function betrag(v: unknown, feld: string): number | null {
  if (v == null) return null;
  const n = typeof v === 'string' ? Number(v.replace(',', '.')) : v;
  if (typeof n !== 'number' || !Number.isFinite(n) || n < 0 || n > 9_999_999_999) {
    throw new BadRequestException(`${feld} ist kein gültiger Betrag.`);
  }
  return Math.round(n * 100) / 100;
}

function projektFelder(body: unknown, pflicht: string[]) {
  const w = felder(body, PROJEKT_FELDER, pflicht);
  if (w.status != null && !STATUS.includes(String(w.status))) throw new BadRequestException('status ist unbekannt.');
  for (const f of ['start', 'ende'] as const) if (f in w) w[f] = datum(w[f], f);
  if ('budget' in w) w.budget = betrag(w.budget, 'budget');
  for (const f of ['projektart_id', 'verantwortlich_id', 'marketing_budget_id', 'herstellermarke_id', 'eigenmarke_id', 'kundenmarke_id'] as const) {
    if (w[f] != null) uuid(w[f], f);
  }
  return w;
}

function kostenFelder(body: unknown, pflicht: string[]) {
  const w = felder(body, KOSTEN_FELDER, pflicht);
  if (w.typ != null && !KOSTEN_TYPEN.includes(String(w.typ))) throw new BadRequestException('typ ist unbekannt.');
  if (w.status != null && !AUFTRAG_STATUS.includes(String(w.status))) throw new BadRequestException('status ist unbekannt.');
  if (w.zahlweg != null && !ZAHLWEGE.includes(String(w.zahlweg))) throw new BadRequestException('zahlweg ist unbekannt.');
  for (const f of ['datum', 'faellig', 'erwartet'] as const) if (f in w) w[f] = datum(w[f], f);
  for (const f of ['betrag', 'brutto'] as const) if (f in w) w[f] = betrag(w[f], f);
  if ('mwst_satz' in w) w.mwst_satz = betrag(w.mwst_satz, 'mwst_satz');
  for (const f of ['lieferant_id', 'auftrag_id', 'ausfuehrend_id', 'inhaber_id'] as const) if (w[f] != null) uuid(w[f], f);
  if ('ohne_beleg' in w && typeof w.ohne_beleg !== 'boolean') w.ohne_beleg = false;
  return w;
}

/** Kennzahlen je Projekt: Budget, Ist, offene Aufträge, geplant, Prognose, frei. */
const KENNZAHLEN = `
  s.ist, s.offen, s.geplant, (s.ist + s.offen + s.geplant) as prognose,
  case when p.budget is null then null else p.budget - (s.ist + s.offen + s.geplant) end as frei,
  s.beantragt, s.auftraege_beantragt, s.belege_fehlen`;

export const AUSWAHL = `
  select p.id, p.mandant_id, m.kurz as mandant_kurz, m.farbe as mandant_farbe, p.name, p.projektart_id, pa.name as projektart,
         pa.phasen, p.phase, p.status, to_char(p.start, 'YYYY-MM-DD') as start, to_char(p.ende, 'YYYY-MM-DD') as ende,
         p.verantwortlich_id, v.name as verantwortlich, p.budget, p.notiz, p.marketing_budget_id, mb.name as marketing_budget,
         mb.jahr as marketing_jahr, ${KENNZAHLEN},
         p.herstellermarke_id, mh.name as herstellermarke, p.eigenmarke_id, me.name as eigenmarke, p.kundenmarke_id, mk.name as kundenmarke,
         p.erstellt_am, ev.name as erstellt_von_name, p.geaendert_am, gv.name as geaendert_von_name,
         m.freigabegrenze, app.betreuung('projekt', p.id) as betreuung,
         json_build_object('bearbeiten', app.darf_schreiben(p.mandant_id), 'loeschen', app.darf_loeschen(p.mandant_id),
                           'kosten_freigeben', app.darf_kosten_freigeben(p.id)) as rechte
  from app.projekt p
  join app.mandant m on m.id = p.mandant_id
  join app.projekt_stand s on s.projekt_id = p.id
  left join app.projektart pa on pa.id = p.projektart_id
  left join app.benutzer v on v.id = p.verantwortlich_id
  left join app.marketing_budget mb on mb.id = p.marketing_budget_id
  left join app.marke mh on mh.id = p.herstellermarke_id
  left join app.marke me on me.id = p.eigenmarke_id
  left join app.marke mk on mk.id = p.kundenmarke_id
  left join app.benutzer ev on ev.id = p.erstellt_von
  left join app.benutzer gv on gv.id = p.geaendert_von`;

export async function eines(c: PoolClient, id: string) {
  const { rows } = await c.query(`${AUSWAHL} where p.id = $1`, [id]);
  if (!rows[0]) throw new NotFoundException('Projekt nicht gefunden.');
  const kosten = await c.query(
    `select k.id, k.typ, to_char(k.datum, 'YYYY-MM-DD') as datum, k.beschreibung, k.kostenart, k.betrag, k.mwst_satz, k.brutto,
            k.lieferant_id, coalesce(f.name, k.lieferant_name) as lieferant, k.lieferant_name, k.rechnungsnr,
            to_char(k.faellig, 'YYYY-MM-DD') as faellig, k.auftrag_id, a.beschreibung as auftrag,
            to_char(k.erwartet, 'YYYY-MM-DD') as erwartet, k.status, k.datei_name, b.name as erstellt_von_name,
            k.auftragsnr, k.zahlweg, k.ausfuehrend_id, au.name as ausfuehrend, k.entschieden_am, en.name as entschieden_von_name,
            k.beleg_id, a.auftragsnr as auftrag_nr, k.erstellt_von, k.inhaber_id, ih.name as inhaber, k.ohne_beleg,
            (k.typ = 'auftrag' and k.status = 'freigegeben' and k.erwartet < current_date
               and not exists (select from app.projekt_kosten r where r.auftrag_id = k.id)) as beleg_fehlt,
            case when k.typ = 'auftrag' then coalesce((select sum(r.betrag) from app.projekt_kosten r where r.auftrag_id = k.id), 0) end
              as abgerechnet,
            app.darf_loeschen(k.mandant_id) or (k.erstellt_von = app.aktueller_benutzer() and app.darf_schreiben(k.mandant_id))
              as loeschen
     from app.projekt_kosten k
     left join app.firma f on f.id = k.lieferant_id
     left join app.projekt_kosten a on a.id = k.auftrag_id
     left join app.benutzer b on b.id = k.erstellt_von
     left join app.benutzer au on au.id = k.ausfuehrend_id
     left join app.benutzer en on en.id = k.entschieden_von
     left join app.benutzer ih on ih.id = k.inhaber_id
     where k.projekt_id = $1
     order by k.typ, k.datum desc, k.erstellt_am desc`,
    [id],
  );
  return { ...rows[0], kosten: kosten.rows, anteile: await anteile(c, id) };
}

/** Budgetanteile je Mitarbeiter mit Stand: Anteil, ausgegeben, verplant, frei. */
export async function anteile(c: PoolClient, projekt: string) {
  const { rows } = await c.query(
    `select s.benutzer_id, b.name, b.kuerzel, s.anteil_id, s.anteil, s.notiz, s.ausgegeben, s.verplant, s.beantragt,
            s.ankuendigungen_offen, s.belege_fehlen, s.ohne_beleg,
            case when s.anteil is null then null else s.anteil - s.ausgegeben - s.verplant end as frei
     from app.anteil_stand s join app.benutzer b on b.id = s.benutzer_id
     where s.projekt_id = $1 order by s.anteil is null, b.name`, [projekt]);
  return rows;
}

@Controller('api')
@UseGuards(AuthGuard)
export class ProjekteController {
  constructor(private readonly db: DbService) {}

  @Get('projektarten')
  arten(@BenutzerId() b: string) {
    return this.db.alsBenutzer(b, async (c) => {
      const { rows } = await c.query('select id, name, phasen, kosten from app.projektart order by reihe, name');
      return { projektarten: rows, kostenarten: KOSTENARTEN };
    });
  }

  /** Projekte eines Mandanten mit Kennzahlen; optional nur die eines Marketing-Budgets. */
  @Get('projekte')
  liste(@BenutzerId() b: string, @Query('mandant') mandant?: string, @Query('marketing_budget') mb?: string,
    @Query('betreuung') betreuung?: string, @Query('meine') meine?: string) {
    const m = uuid(mandant, 'mandant');
    const budget = mb ? uuid(mb, 'marketing_budget') : null;
    const st = betreuungFilter(betreuung);
    return this.db.alsBenutzer(b, async (c) => {
      const { rows } = await c.query(
        `select * from (${AUSWAHL} where p.mandant_id = $1 and ($2::uuid is null or p.marketing_budget_id = $2)
           and (not $4 or p.verantwortlich_id = app.aktueller_benutzer())) x
         where ($3::text is null or x.betreuung->>'status' = $3)
         order by x.status = 'abgeschlossen', x.start desc nulls last, x.name limit 500`,
        [m, budget, st, meine === '1' || meine === 'true'],
      );
      return rows;
    });
  }

  @Get('projekte/:id')
  detail(@BenutzerId() b: string, @Param('id') idRoh: string) {
    const id = uuid(idRoh);
    return this.db.alsBenutzer(b, (c) => eines(c, id));
  }

  @Bereich('projekt')
  @Post('projekte')
  anlegen(@BenutzerId() b: string, @Body() body: unknown) {
    const w = projektFelder(body, ['name']);
    const werte: Record<string, unknown> = { ...w, mandant_id: uuid((body as Record<string, unknown>).mandant_id, 'mandant_id') };
    const spalten = Object.keys(werte);
    return this.db.alsBenutzer(b, async (c) => {
      const { rows } = await c.query(
        `insert into app.projekt (${spalten.join(', ')}) values (${spalten.map((_, i) => `$${i + 1}`).join(', ')}) returning id`,
        spalten.map((s) => werte[s]),
      );
      return eines(c, rows[0].id);
    });
  }

  @Patch('projekte/:id')
  aendern(@BenutzerId() b: string, @Param('id') idRoh: string, @Body() body: unknown) {
    const id = uuid(idRoh);
    const w = projektFelder(body, []);
    if ('name' in w && w.name == null) throw new BadRequestException('Feld name darf nicht leer sein.');
    if ('status' in w && w.status == null) throw new BadRequestException('Feld status darf nicht leer sein.');
    if (!Object.keys(w).length) throw new BadRequestException('Nichts zu ändern.');
    const { sql, params } = setzen(w, 2);
    return this.db.alsBenutzer(b, async (c) => {
      const r = await c.query(`update app.projekt set ${sql} where id = $1`, [id, ...params]);
      if (!r.rowCount) await nichtsGetroffen(c, 'projekt', id);
      return eines(c, id);
    });
  }

  @Delete('projekte/:id')
  @HttpCode(204)
  async loeschen(@BenutzerId() b: string, @Param('id') idRoh: string) {
    const id = uuid(idRoh);
    await this.db.alsBenutzer(b, async (c) => {
      const r = await c.query('delete from app.projekt where id = $1', [id]);
      if (!r.rowCount) await nichtsGetroffen(c, 'projekt', id);
    });
  }

  // ---------------------------------------------------------------- Kosten

  /** Rechnung, freigegebener Auftrag oder geplante Kosten zu einem Projekt erfassen. */
  @Post('projekte/:id/kosten')
  kostenAnlegen(@BenutzerId() b: string, @Param('id') idRoh: string, @Body() body: unknown) {
    const projekt = uuid(idRoh);
    const w = kostenFelder(body, ['typ', 'betrag']);
    if (!Number(w.betrag)) throw new BadRequestException('Der Betrag muss größer als 0 sein.');
    // Ohne Status entscheidet die Datenbank: bis zur Freigabegrenze freigegeben, darüber beantragt.
    return this.db.alsBenutzer(b, async (c) => {
      const p = await c.query('select mandant_id, app.darf_schreiben(mandant_id) as ok from app.projekt where id = $1', [projekt]);
      if (!p.rows[0]) throw new NotFoundException('Projekt nicht gefunden.');
      if (!p.rows[0].ok) throw new ForbiddenException('Keine Berechtigung, Kosten zu erfassen.');
      const werte: Record<string, unknown> = { ...w, projekt_id: projekt, mandant_id: p.rows[0].mandant_id };
      const spalten = Object.keys(werte);
      await c.query(
        `insert into app.projekt_kosten (${spalten.join(', ')}) values (${spalten.map((_, i) => `$${i + 1}`).join(', ')})`,
        spalten.map((s) => werte[s]),
      );
      return eines(c, projekt);
    });
  }

  // ---------------------------------------------------------------- Budgetanteile je Mitarbeiter

  /** Anteil eines Mitarbeiters am Projektbudget setzen (Projektleitung, Mandantenleiter, Administratoren). */
  @Put('projekte/:id/anteile/:benutzer')
  anteilSetzen(@BenutzerId() b: string, @Param('id') idRoh: string, @Param('benutzer') bRoh: string, @Body() body: unknown) {
    const id = uuid(idRoh);
    const ma = uuid(bRoh, 'benutzer');
    const w = felder(body, ['betrag', 'notiz'], ['betrag']);
    const wert = betrag(w.betrag, 'betrag');
    return this.db.alsBenutzer(b, async (c) => {
      const p = await c.query('select mandant_id, app.darf_kosten_freigeben(id) as ok from app.projekt where id = $1', [id]);
      if (!p.rows[0]) throw new NotFoundException('Projekt nicht gefunden.');
      if (!p.rows[0].ok) throw new ForbiddenException('Budgetanteile verteilt die Projektleitung.');
      await c.query(
        `insert into app.projekt_anteil (mandant_id, projekt_id, benutzer_id, betrag, notiz) values ($1, $2, $3, $4, $5)
         on conflict (projekt_id, benutzer_id) do update set betrag = excluded.betrag, notiz = excluded.notiz`,
        [p.rows[0].mandant_id, id, ma, wert, w.notiz ?? null]);
      return eines(c, id);
    });
  }

  @Delete('projekte/:id/anteile/:benutzer')
  anteilLoeschen(@BenutzerId() b: string, @Param('id') idRoh: string, @Param('benutzer') bRoh: string) {
    const id = uuid(idRoh);
    const ma = uuid(bRoh, 'benutzer');
    return this.db.alsBenutzer(b, async (c) => {
      const r = await c.query('delete from app.projekt_anteil where projekt_id = $1 and benutzer_id = $2', [id, ma]);
      if (!r.rowCount) throw new ForbiddenException('Budgetanteile verteilt die Projektleitung.');
      return eines(c, id);
    });
  }

  @Patch('projektkosten/:id')
  kostenAendern(@BenutzerId() b: string, @Param('id') idRoh: string, @Body() body: unknown) {
    const id = uuid(idRoh);
    const w = kostenFelder(body, []);
    delete w.typ;
    if ('betrag' in w && !Number(w.betrag)) throw new BadRequestException('Der Betrag muss größer als 0 sein.');
    if (!Object.keys(w).length) throw new BadRequestException('Nichts zu ändern.');
    const { sql, params } = setzen(w, 2);
    return this.db.alsBenutzer(b, async (c) => {
      const r = await c.query(`update app.projekt_kosten set ${sql} where id = $1 returning projekt_id`, [id, ...params]);
      if (!r.rowCount) await nichtsGetroffen(c, 'projekt_kosten', id);
      return eines(c, r.rows[0].projekt_id);
    });
  }

  /** Projektleitung (oder Mandantenleitung) gibt einen beantragten Auftrag frei oder lehnt ihn ab. */
  @Post('projektkosten/:id/entscheidung')
  @HttpCode(200)
  entscheiden(@BenutzerId() b: string, @Param('id') idRoh: string, @Body() body: unknown) {
    const id = uuid(idRoh);
    const freigeben = (body as { freigeben?: unknown } | null)?.freigeben;
    if (typeof freigeben !== 'boolean') throw new BadRequestException('Feld freigeben (true oder false) fehlt.');
    return this.db.alsBenutzer(b, async (c) => {
      const k = await c.query(
        `select projekt_id, status, app.darf_kosten_freigeben(projekt_id) as ok from app.projekt_kosten where id = $1 and typ = 'auftrag'`,
        [id],
      );
      if (!k.rows[0]) throw new NotFoundException('Auftrag nicht gefunden.');
      if (k.rows[0].status !== 'beantragt') throw new ConflictException('Über diesen Auftrag ist schon entschieden.');
      if (!k.rows[0].ok) throw new ForbiddenException('Freigeben oder ablehnen darf nur die Projektleitung.');
      await c.query('update app.projekt_kosten set status = $2 where id = $1', [id, freigeben ? 'freigegeben' : 'abgelehnt']);
      return eines(c, k.rows[0].projekt_id);
    });
  }

  @Delete('projektkosten/:id')
  @HttpCode(204)
  async kostenLoeschen(@BenutzerId() b: string, @Param('id') idRoh: string) {
    const id = uuid(idRoh);
    await this.db.alsBenutzer(b, async (c) => {
      const r = await c.query('delete from app.projekt_kosten where id = $1', [id]);
      if (!r.rowCount) await nichtsGetroffen(c, 'projekt_kosten', id);
    });
  }
}
