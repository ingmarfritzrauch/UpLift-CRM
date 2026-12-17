import {
  BadRequestException, Body, Controller, Delete, ForbiddenException, Get, HttpCode, NotFoundException, Param, Patch, Post, Put, Query, UseGuards,
} from '@nestjs/common';
import type { PoolClient } from 'pg';
import { DOKUMENTE } from './aktivitaet-dateien.controller';
import { AuthGuard, BenutzerId } from './auth';
import { Bereich } from './bereich';
import { DbService } from './db.service';
import { felder, setzen, uuid } from './eingabe';
import { nichtsGetroffen } from './firmen.controller';
import { betrag, datum } from './projekte.controller';
import { MEDIEN } from './studio.controller';

/** Stufen wie im Prototyp; „verkauft“ und „verloren“ schließen den Verkauf ab. */
export const PHASEN = ['Anfangsphase', 'Ausarbeitungsphase', 'Angebotsphase', 'Bemusterungsphase', 'Verhandlungsphase', 'mündliche Zusage',
  'schriftliche Zusage', 'verkauft', 'verloren'];
/** Vorschlag für den Fortschritt je Stufe (wie im Prototyp). */
export const PHASE_PROZENT: Record<string, number> = {
  Anfangsphase: 10, Ausarbeitungsphase: 20, Angebotsphase: 30, Bemusterungsphase: 40, Verhandlungsphase: 60, 'mündliche Zusage': 75,
  'schriftliche Zusage': 90, verkauft: 100, verloren: 0,
};
export const VERLUST_KATEGORIEN = ['Preis', 'Qualität', 'Exklusivität', 'Anforderung'];
export const ANFRAGE_KATEGORIEN = ['Bestellung', 'Reklamation', 'Muster', 'Information'];
export const PRIORITAETEN = ['Hoch', 'Normal', 'Niedrig'];
export const ANFRAGE_STATUS = ['Neu', 'In Bearbeitung', 'Wartet', 'Erledigt'];

const VERKAUF_FELDER = [
  'titel', 'firma_id', 'person_id', 'kundenkonto_id', 'projekt_id', 'phase', 'wahrscheinlichkeit', 'abschluss_bis', 'betrag', 'besitzer_id',
  'verlust_kategorie', 'verlust_grund', 'notiz',
] as const;
const ANFRAGE_FELDER = ['betreff', 'firma_id', 'person_id', 'verkauf_id', 'kategorie', 'prioritaet', 'status', 'eingang', 'anliegen'] as const;

function auswahl(v: unknown, liste: string[], feld: string) {
  if (v != null && !liste.includes(String(v))) throw new BadRequestException(`${feld} ist unbekannt.`);
}

function verkaufFelder(body: unknown, pflicht: string[]) {
  const w = felder(body, VERKAUF_FELDER, pflicht);
  auswahl(w.phase, PHASEN, 'phase');
  auswahl(w.verlust_kategorie, VERLUST_KATEGORIEN, 'verlust_kategorie');
  if ('abschluss_bis' in w) w.abschluss_bis = datum(w.abschluss_bis, 'abschluss_bis');
  if ('betrag' in w) w.betrag = betrag(w.betrag, 'betrag');
  if (w.wahrscheinlichkeit != null) {
    const n = Number(w.wahrscheinlichkeit);
    if (!Number.isInteger(n) || n < 0 || n > 100) throw new BadRequestException('wahrscheinlichkeit muss zwischen 0 und 100 liegen.');
    w.wahrscheinlichkeit = n;
  }
  for (const f of ['firma_id', 'person_id', 'kundenkonto_id', 'projekt_id', 'besitzer_id'] as const) if (w[f] != null) uuid(w[f], f);
  if (w.phase === 'verloren' && 'verlust_kategorie' in w && w.verlust_kategorie == null) {
    throw new BadRequestException('Für „verloren“ bitte eine Grund-Kategorie angeben.');
  }
  return w;
}

function anfrageFelder(body: unknown, pflicht: string[]) {
  const w = felder(body, ANFRAGE_FELDER, pflicht);
  auswahl(w.kategorie, ANFRAGE_KATEGORIEN, 'kategorie');
  auswahl(w.prioritaet, PRIORITAETEN, 'prioritaet');
  auswahl(w.status, ANFRAGE_STATUS, 'status');
  if ('eingang' in w) w.eingang = datum(w.eingang, 'eingang');
  for (const f of ['firma_id', 'person_id', 'verkauf_id'] as const) if (w[f] != null) uuid(w[f], f);
  return w;
}

/** Umsatz: Summe der Positionen, sonst der Betrag. */
const UMSATZ = `coalesce((select sum(round(vp.menge * vp.preis, 2)) from app.verkauf_position vp where vp.verkauf_id = v.id), v.betrag)`;

export const VERKAEUFE = `
  select v.id, v.mandant_id, m.kurz as mandant_kurz, m.farbe as mandant_farbe, v.titel, v.firma_id, f.name as firma, v.person_id,
         nullif(concat_ws(' ', kp.vorname, kp.nachname), '') as person, v.kundenkonto_id, kk.nummer as kundenkonto,
         kk.gesellschaft, kk.preisliste, v.projekt_id, pr.name as projekt, v.phase,
         case v.phase when 'verkauft' then 'gewonnen' when 'verloren' then 'verloren' else 'offen' end as status,
         v.wahrscheinlichkeit, to_char(v.abschluss_bis, 'YYYY-MM-DD') as abschluss_bis, v.betrag, ${UMSATZ} as umsatz,
         v.besitzer_id, bs.name as besitzer, v.verlust_kategorie, v.verlust_grund, v.notiz, v.abgeschlossen_am,
         v.erstellt_am, ev.name as erstellt_von_name, v.geaendert_am, gv.name as geaendert_von_name,
         json_build_object('bearbeiten', app.darf_schreiben(v.mandant_id), 'loeschen', app.darf_loeschen(v.mandant_id)) as rechte
  from app.verkauf v
  join app.mandant m on m.id = v.mandant_id
  left join app.firma f on f.id = v.firma_id
  left join app.kontaktperson kp on kp.id = v.person_id
  left join app.kundenkonto kk on kk.id = v.kundenkonto_id
  left join app.projekt pr on pr.id = v.projekt_id
  left join app.benutzer bs on bs.id = v.besitzer_id
  left join app.benutzer ev on ev.id = v.erstellt_von
  left join app.benutzer gv on gv.id = v.geaendert_von`;

export const ANFRAGEN = `
  select a.id, a.mandant_id, m.kurz as mandant_kurz, m.farbe as mandant_farbe, a.betreff, a.firma_id, f.name as firma, a.person_id,
         nullif(concat_ws(' ', kp.vorname, kp.nachname), '') as person, a.verkauf_id, v.titel as verkauf, a.kategorie, a.prioritaet,
         a.status, to_char(a.eingang, 'YYYY-MM-DD') as eingang, a.anliegen,
         (select count(*)::int from app.aktivitaet ak where ak.anfrage_id = a.id) as aktivitaeten,
         a.erstellt_am, ev.name as erstellt_von_name, a.geaendert_am,
         json_build_object('bearbeiten', app.darf_schreiben(a.mandant_id), 'loeschen', app.darf_loeschen(a.mandant_id)) as rechte
  from app.anfrage a
  join app.mandant m on m.id = a.mandant_id
  left join app.firma f on f.id = a.firma_id
  left join app.kontaktperson kp on kp.id = a.person_id
  left join app.verkauf v on v.id = a.verkauf_id
  left join app.benutzer ev on ev.id = a.erstellt_von`;

async function verkauf(c: PoolClient, id: string) {
  const { rows } = await c.query(`${VERKAEUFE} where v.id = $1`, [id]);
  if (!rows[0]) throw new NotFoundException('Verkauf nicht gefunden.');
  const [pos, akt, anf, med] = await Promise.all([
    c.query('select id, reihe, artikel, menge, preis, round(menge * preis, 2) as summe from app.verkauf_position where verkauf_id = $1 order by reihe, id', [id]),
    c.query(`${DOKUMENTE} where a.verkauf_id = $1 order by a.datum desc, a.erstellt_am desc limit 1000`, [id]),
    c.query(`${ANFRAGEN} where a.verkauf_id = $1 order by a.eingang desc`, [id]),
    c.query(`${MEDIEN} where m.verkauf_id = $1 order by m.erstellt_am desc limit 500`, [id]),
  ]);
  return { ...rows[0], positionen: pos.rows, aktivitaeten: akt.rows, anfragen: anf.rows, medien: med.rows };
}

async function anfrage(c: PoolClient, id: string) {
  const { rows } = await c.query(`${ANFRAGEN} where a.id = $1`, [id]);
  if (!rows[0]) throw new NotFoundException('Anfrage nicht gefunden.');
  const [nachr, akt] = await Promise.all([
    c.query(`select n.id, n.von, n.text, to_char(n.datum, 'YYYY-MM-DD') as datum, b.name as erstellt_von_name, n.erstellt_am
             from app.anfrage_nachricht n left join app.benutzer b on b.id = n.erstellt_von where n.anfrage_id = $1 order by n.datum, n.erstellt_am`, [id]),
    c.query(`${DOKUMENTE} where a.anfrage_id = $1 order by a.datum desc, a.erstellt_am desc limit 1000`, [id]),
  ]);
  return { ...rows[0], nachrichten: nachr.rows, aktivitaeten: akt.rows };
}

async function einfuegen(c: PoolClient, tabelle: string, werte: Record<string, unknown>) {
  const spalten = Object.keys(werte);
  const { rows } = await c.query(
    `insert into app.${tabelle} (${spalten.join(', ')}) values (${spalten.map((_, i) => `$${i + 1}`).join(', ')}) returning id`,
    spalten.map((s) => werte[s]),
  );
  return rows[0].id as string;
}

@Controller('api')
@UseGuards(AuthGuard)
export class VerkaeufeController {
  constructor(private readonly db: DbService) {}

  @Get('verkaeufe/auswahl')
  listenwerte() {
    return { phasen: PHASEN, prozent: PHASE_PROZENT, verlust_kategorien: VERLUST_KATEGORIEN, anfrage_kategorien: ANFRAGE_KATEGORIEN,
      prioritaeten: PRIORITAETEN, anfrage_status: ANFRAGE_STATUS };
  }

  // ---------------------------------------------------------------- Verkäufe

  /** Verkäufe eines Mandanten (oder einer Firma / eines Projekts über alle sichtbaren Mandanten). status: offen, gewonnen, verloren. */
  @Bereich('verkauf')
  @Get('verkaeufe')
  liste(@BenutzerId() b: string, @Query('mandant') mandant?: string, @Query('firma') firma?: string, @Query('projekt') projekt?: string,
    @Query('status') status?: string) {
    const f = firma ? uuid(firma, 'firma') : null;
    const p = projekt ? uuid(projekt, 'projekt') : null;
    const m = f || p ? (mandant ? uuid(mandant, 'mandant') : null) : uuid(mandant, 'mandant');
    if (status && !['offen', 'gewonnen', 'verloren'].includes(status)) throw new BadRequestException('status ist unbekannt.');
    return this.db.alsBenutzer(b, async (c) => (await c.query(
      `select * from (${VERKAEUFE}) x
       where ($1::uuid is null or x.mandant_id = $1) and ($2::uuid is null or x.firma_id = $2) and ($3::uuid is null or x.projekt_id = $3)
         and ($4::text is null or x.status = $4)
       order by x.status <> 'offen', x.abschluss_bis nulls last, x.titel limit 1000`, [m, f, p, status || null])).rows);
  }

  @Get('verkaeufe/:id')
  detail(@BenutzerId() b: string, @Param('id') idRoh: string) {
    const id = uuid(idRoh);
    return this.db.alsBenutzer(b, (c) => verkauf(c, id));
  }

  @Bereich('verkauf')
  @Post('verkaeufe')
  anlegen(@BenutzerId() b: string, @Body() body: unknown) {
    const w = verkaufFelder(body, ['titel']);
    const mandant = uuid((body as Record<string, unknown>).mandant_id, 'mandant_id');
    if (w.wahrscheinlichkeit == null) w.wahrscheinlichkeit = PHASE_PROZENT[String(w.phase ?? 'Anfangsphase')];
    return this.db.alsBenutzer(b, async (c) => verkauf(c, await einfuegen(c, 'verkauf', { ...w, mandant_id: mandant })));
  }

  @Patch('verkaeufe/:id')
  aendern(@BenutzerId() b: string, @Param('id') idRoh: string, @Body() body: unknown) {
    const id = uuid(idRoh);
    const w = verkaufFelder(body, []);
    for (const p of ['titel', 'phase']) if (p in w && w[p] == null) throw new BadRequestException(`Feld ${p} darf nicht leer sein.`);
    if (!Object.keys(w).length) throw new BadRequestException('Nichts zu ändern.');
    // Neue Stufe ohne eigenen Fortschritt: Vorschlag der Stufe übernehmen (wie im Prototyp).
    if (w.phase != null && !('wahrscheinlichkeit' in w)) w.wahrscheinlichkeit = PHASE_PROZENT[String(w.phase)];
    const { sql, params } = setzen(w, 2);
    return this.db.alsBenutzer(b, async (c) => {
      const r = await c.query(`update app.verkauf set ${sql} where id = $1`, [id, ...params]);
      if (!r.rowCount) await nichtsGetroffen(c, 'verkauf', id);
      return verkauf(c, id);
    });
  }

  @Delete('verkaeufe/:id')
  @HttpCode(204)
  async loeschen(@BenutzerId() b: string, @Param('id') idRoh: string) {
    const id = uuid(idRoh);
    await this.db.alsBenutzer(b, async (c) => {
      const r = await c.query('delete from app.verkauf where id = $1', [id]);
      if (!r.rowCount) await nichtsGetroffen(c, 'verkauf', id);
    });
  }

  /** Angebotspositionen ersetzen: [{ artikel, menge, preis }]. Eine leere Liste entfernt alle (dann zählt wieder der Betrag). */
  @Put('verkaeufe/:id/positionen')
  positionen(@BenutzerId() b: string, @Param('id') idRoh: string, @Body() body: unknown) {
    const id = uuid(idRoh);
    if (!Array.isArray(body) || body.length > 200) throw new BadRequestException('Bitte eine Liste mit höchstens 200 Positionen senden.');
    const liste = body.map((p, i) => {
      const w = felder(p, ['artikel', 'menge', 'preis'], ['artikel']);
      const menge = w.menge == null ? 1 : Number(w.menge);
      if (!Number.isFinite(menge) || menge < 0 || menge > 1e9) throw new BadRequestException(`Position ${i + 1}: Menge ist ungültig.`);
      return { artikel: String(w.artikel).slice(0, 300), menge, preis: betrag(w.preis ?? 0, `Position ${i + 1}: Preis`) ?? 0 };
    });
    return this.db.alsBenutzer(b, async (c) => {
      const v = await c.query('select mandant_id, app.darf_schreiben(mandant_id) as ok from app.verkauf where id = $1', [id]);
      if (!v.rows[0]) throw new NotFoundException('Verkauf nicht gefunden.');
      if (!v.rows[0].ok) throw new ForbiddenException('Keine Berechtigung für diese Aktion.');
      await c.query('delete from app.verkauf_position where verkauf_id = $1', [id]);
      for (const [i, p] of liste.entries()) {
        await c.query('insert into app.verkauf_position (mandant_id, verkauf_id, reihe, artikel, menge, preis) values ($1, $2, $3, $4, $5, $6)',
          [v.rows[0].mandant_id, id, i + 1, p.artikel, p.menge, p.preis]);
      }
      return verkauf(c, id);
    });
  }

  // ---------------------------------------------------------------- Anfragen

  /** Anfragen eines Mandanten (oder einer Firma / eines Verkaufs). offen=1: alles außer „Erledigt“. */
  @Bereich('anfragen')
  @Get('anfragen')
  anfragen(@BenutzerId() b: string, @Query('mandant') mandant?: string, @Query('firma') firma?: string, @Query('verkauf') verkaufId?: string,
    @Query('status') status?: string, @Query('offen') offen?: string) {
    const f = firma ? uuid(firma, 'firma') : null;
    const v = verkaufId ? uuid(verkaufId, 'verkauf') : null;
    const m = f || v ? (mandant ? uuid(mandant, 'mandant') : null) : uuid(mandant, 'mandant');
    auswahl(status || null, ANFRAGE_STATUS, 'status');
    return this.db.alsBenutzer(b, async (c) => (await c.query(
      `${ANFRAGEN}
       where ($1::uuid is null or a.mandant_id = $1) and ($2::uuid is null or a.firma_id = $2) and ($3::uuid is null or a.verkauf_id = $3)
         and ($4::text is null or a.status = $4) and (not $5 or a.status <> 'Erledigt')
       order by a.status = 'Erledigt', a.eingang desc, a.betreff limit 1000`,
      [m, f, v, status || null, offen === '1' || offen === 'true'])).rows);
  }

  @Get('anfragen/:id')
  anfrageDetail(@BenutzerId() b: string, @Param('id') idRoh: string) {
    const id = uuid(idRoh);
    return this.db.alsBenutzer(b, (c) => anfrage(c, id));
  }

  @Bereich('anfragen')
  @Post('anfragen')
  anfrageAnlegen(@BenutzerId() b: string, @Body() body: unknown) {
    const w = anfrageFelder(body, ['betreff']);
    const mandant = uuid((body as Record<string, unknown>).mandant_id, 'mandant_id');
    return this.db.alsBenutzer(b, async (c) => anfrage(c, await einfuegen(c, 'anfrage', { ...w, mandant_id: mandant })));
  }

  @Patch('anfragen/:id')
  anfrageAendern(@BenutzerId() b: string, @Param('id') idRoh: string, @Body() body: unknown) {
    const id = uuid(idRoh);
    const w = anfrageFelder(body, []);
    for (const p of ['betreff', 'kategorie', 'prioritaet', 'status', 'eingang']) {
      if (p in w && w[p] == null) throw new BadRequestException(`Feld ${p} darf nicht leer sein.`);
    }
    if (!Object.keys(w).length) throw new BadRequestException('Nichts zu ändern.');
    const { sql, params } = setzen(w, 2);
    return this.db.alsBenutzer(b, async (c) => {
      const r = await c.query(`update app.anfrage set ${sql} where id = $1`, [id, ...params]);
      if (!r.rowCount) await nichtsGetroffen(c, 'anfrage', id);
      return anfrage(c, id);
    });
  }

  @Delete('anfragen/:id')
  @HttpCode(204)
  async anfrageLoeschen(@BenutzerId() b: string, @Param('id') idRoh: string) {
    const id = uuid(idRoh);
    await this.db.alsBenutzer(b, async (c) => {
      const r = await c.query('delete from app.anfrage where id = $1', [id]);
      if (!r.rowCount) await nichtsGetroffen(c, 'anfrage', id);
    });
  }

  /** Nachricht im Verlauf der Anfrage: von „kunde“ (eingegangen) oder „wir“ (Antwort). */
  @Post('anfragen/:id/nachrichten')
  nachricht(@BenutzerId() b: string, @Param('id') idRoh: string, @Body() body: unknown) {
    const id = uuid(idRoh);
    const w = felder(body, ['von', 'text', 'datum'], ['von', 'text']);
    auswahl(w.von, ['kunde', 'wir'], 'von');
    const tag = w.datum == null ? null : datum(w.datum, 'datum');
    return this.db.alsBenutzer(b, async (c) => {
      const a = await c.query('select mandant_id, app.darf_schreiben(mandant_id) as ok from app.anfrage where id = $1', [id]);
      if (!a.rows[0]) throw new NotFoundException('Anfrage nicht gefunden.');
      if (!a.rows[0].ok) throw new ForbiddenException('Keine Berechtigung für diese Aktion.');
      await c.query('insert into app.anfrage_nachricht (mandant_id, anfrage_id, von, text, datum) values ($1, $2, $3, $4, coalesce($5::date, current_date))',
        [a.rows[0].mandant_id, id, w.von, w.text, tag]);
      return anfrage(c, id);
    });
  }
}
