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
import { angebotAlsPdf } from './angebot-pdf';
import { briefbogenLaden } from './briefbogen.controller';
import { createHash } from 'node:crypto';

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

/** Umsatz: Summe der favorisierten Alternative (sonst der ersten), ohne Überschriften; ohne Positionen der Betrag. */
const UMSATZ = `coalesce((select sum(round(vp.menge * vp.preis, 2)) from app.verkauf_position vp
  where not vp.ueberschrift and vp.alternative_id = (select va.id from app.verkauf_alternative va where va.verkauf_id = v.id
                                                      order by va.favorit desc, va.reihe, va.name limit 1)), v.betrag)`;

export const VERKAEUFE = `
  select v.id, v.mandant_id, m.kurz as mandant_kurz, m.farbe as mandant_farbe, v.titel, v.firma_id, f.name as firma, v.person_id,
         nullif(concat_ws(' ', kp.vorname, kp.nachname), '') as person, v.kundenkonto_id, kk.nummer as kundenkonto,
         kk.gesellschaft, kk.preisliste, v.projekt_id, pr.name as projekt, v.phase,
         case v.phase when 'verkauft' then 'gewonnen' when 'verloren' then 'verloren' else 'offen' end as status,
         v.wahrscheinlichkeit, to_char(v.abschluss_bis, 'YYYY-MM-DD') as abschluss_bis, v.betrag, ${UMSATZ} as umsatz,
         v.besitzer_id, bs.name as besitzer, v.verlust_kategorie, v.verlust_grund, v.notiz, v.abgeschlossen_am, v.version_basis,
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
  const [alt, akt, anf, med, ver] = await Promise.all([
    alternativen(c, id),
    c.query(`${DOKUMENTE} where a.verkauf_id = $1 order by a.datum desc, a.erstellt_am desc limit 1000`, [id]),
    c.query(`${ANFRAGEN} where a.verkauf_id = $1 order by a.eingang desc`, [id]),
    c.query(`${MEDIEN} where m.verkauf_id = $1 order by m.erstellt_am desc limit 500`, [id]),
    c.query(`select vv.nummer, vv.basis, vv.betrag, vv.inhalt, vv.abgeschlossen_am, b.name as abgeschlossen_von, vv.aktivitaet_id, a.datei_name
             from app.verkauf_version vv left join app.benutzer b on b.id = vv.abgeschlossen_von
             left join app.aktivitaet a on a.id = vv.aktivitaet_id where vv.verkauf_id = $1 order by vv.nummer desc`, [id]),
  ]);
  const naechste = (ver.rows[0]?.nummer ?? 0) + 1;
  return { ...rows[0], alternativen: alt, aktivitaeten: akt.rows, anfragen: anf.rows, medien: med.rows, versionen: ver.rows, naechste_version: naechste };
}

type Position = { artikel: string; menge: number; preis: number; ueberschrift: boolean };
type Alternative = { name: string; favorit: boolean; positionen: Position[] };

/** Alternativen des Angebots mit Positionen und Summe (ohne Überschriften). */
async function alternativen(c: PoolClient, id: string) {
  const { rows } = await c.query(
    `select a.id, a.name, a.favorit, a.reihe,
            coalesce((select json_agg(json_build_object('id', p.id, 'artikel', p.artikel, 'menge', p.menge, 'preis', p.preis,
                       'ueberschrift', p.ueberschrift, 'summe', case when p.ueberschrift then null else round(p.menge * p.preis, 2) end)
                       order by p.reihe, p.id) from app.verkauf_position p where p.alternative_id = a.id), '[]') as positionen,
            coalesce((select sum(round(p.menge * p.preis, 2)) from app.verkauf_position p where p.alternative_id = a.id and not p.ueberschrift), 0) as summe
     from app.verkauf_alternative a where a.verkauf_id = $1 order by a.reihe, a.name`, [id]);
  return rows;
}

/** Prüft das Angebot aus dem Anfragekörper: { alternativen: [{ name, favorit, positionen: [{ artikel, menge, preis, ueberschrift }] }] }. */
function angebotFelder(body: unknown): Alternative[] {
  const roh = (body as { alternativen?: unknown } | null)?.alternativen;
  if (!Array.isArray(roh) || roh.length > 10) throw new BadRequestException('Bitte höchstens 10 Alternativen senden.');
  const alts = roh.map((a, i) => {
    const w = felder(a, ['name', 'favorit'], []);
    const pos = (a as { positionen?: unknown }).positionen ?? [];
    if (!Array.isArray(pos) || pos.length > 200) throw new BadRequestException(`Alternative ${i + 1}: höchstens 200 Positionen.`);
    return {
      name: String(w.name ?? (roh.length > 1 ? `Variante ${String.fromCharCode(65 + i)}` : 'Angebot')).slice(0, 100),
      favorit: w.favorit === true,
      positionen: pos.map((p, j) => {
        const q = felder(p, ['artikel', 'menge', 'preis', 'ueberschrift'], ['artikel']);
        const ueberschrift = q.ueberschrift === true;
        const menge = q.menge == null ? 1 : Number(q.menge);
        if (!Number.isFinite(menge) || menge < 0 || menge > 1e9) throw new BadRequestException(`Position ${j + 1}: Menge ist ungültig.`);
        return { artikel: String(q.artikel).slice(0, 300), menge: ueberschrift ? 0 : menge,
          preis: ueberschrift ? 0 : betrag(q.preis ?? 0, `Position ${j + 1}: Preis`) ?? 0, ueberschrift };
      }),
    };
  });
  // Genau eine favorisierte Alternative, sobald es welche gibt.
  if (alts.length && !alts.some((a) => a.favorit)) alts[0].favorit = true;
  let fav = false;
  for (const a of alts) { if (a.favorit && fav) a.favorit = false; fav ||= a.favorit; }
  return alts;
}

async function angebotSpeichern(c: PoolClient, mandant: string, id: string, alts: Alternative[]) {
  await c.query('delete from app.verkauf_alternative where verkauf_id = $1', [id]);
  for (const [i, a] of alts.entries()) {
    const { rows } = await c.query(
      'insert into app.verkauf_alternative (mandant_id, verkauf_id, name, favorit, reihe) values ($1, $2, $3, $4, $5) returning id',
      [mandant, id, a.name, a.favorit, i + 1]);
    for (const [j, p] of a.positionen.entries()) {
      await c.query(`insert into app.verkauf_position (mandant_id, verkauf_id, alternative_id, reihe, artikel, menge, preis, ueberschrift)
                     values ($1, $2, $3, $4, $5, $6, $7, $8)`, [mandant, id, rows[0].id, j + 1, p.artikel, p.menge, p.preis, p.ueberschrift]);
    }
  }
}

async function schreibbar(c: PoolClient, id: string) {
  const v = await c.query('select mandant_id, app.darf_schreiben(mandant_id) as ok from app.verkauf where id = $1', [id]);
  if (!v.rows[0]) throw new NotFoundException('Verkauf nicht gefunden.');
  if (!v.rows[0].ok) throw new ForbiddenException('Keine Berechtigung für diese Aktion.');
  return v.rows[0].mandant_id as string;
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

  /** Angebot (Alternativen mit Positionen und Überschriften) ersetzen. Eine leere Liste entfernt alles (dann zählt der Betrag). */
  @Put('verkaeufe/:id/angebot')
  angebot(@BenutzerId() b: string, @Param('id') idRoh: string, @Body() body: unknown) {
    const id = uuid(idRoh);
    const alts = angebotFelder(body);
    return this.db.alsBenutzer(b, async (c) => {
      await angebotSpeichern(c, await schreibbar(c, id), id, alts);
      return verkauf(c, id);
    });
  }

  /**
   * Angebot als PDF erzeugen: schließt die aktuelle Fassung als nächste Version ab (Abschrift des Inhalts) und legt das PDF
   * als Aktivität „Dokument“ am Verkauf ab (mit Firma und Person).
   */
  @Post('verkaeufe/:id/angebot/pdf')
  async angebotPdf(@BenutzerId() b: string, @Param('id') idRoh: string) {
    const id = uuid(idRoh);
    return this.db.alsBenutzer(b, async (c) => {
      const mandant = await schreibbar(c, id);
      // Sperre gegen doppelte Versionsnummern bei gleichzeitigem Klick
      await c.query('select 1 from app.verkauf where id = $1 for update', [id]);
      const v = await verkauf(c, id);
      const alts = v.alternativen as { name: string; favorit: boolean; summe: string; positionen: { ueberschrift: boolean }[] }[];
      if (!alts.some((a) => a.positionen.some((p) => !p.ueberschrift))) throw new BadRequestException('Bitte zuerst Angebotspositionen erfassen.');
      const nummer = v.naechste_version as number;
      const kopf = (await c.query(
        `select m.name as mandant, f.name as firma, f.strasse, f.plz, f.ort, f.land, kp.anrede, kp.vorname, kp.nachname, bs.name as verkaeufer,
                bs.email as verkaeufer_email
         from app.verkauf v join app.mandant m on m.id = v.mandant_id left join app.firma f on f.id = v.firma_id
         left join app.kontaktperson kp on kp.id = v.person_id left join app.benutzer bs on bs.id = coalesce(v.besitzer_id, app.aktueller_benutzer())
         where v.id = $1`, [id])).rows[0];
      const ges = (await c.query('select kk.gesellschaft from app.verkauf v join app.kundenkonto kk on kk.id = v.kundenkonto_id where v.id = $1', [id])).rows[0];
      const fuss = await briefbogenLaden(c, mandant, ges?.gesellschaft);
      const pdf = await angebotAlsPdf({ ...kopf, fuss, titel: v.titel, version: nummer, basis: v.version_basis, datum: new Date(), alternativen: alts });
      const name = `Angebot ${v.titel} - Version ${nummer}.pdf`.replace(/[\\/:*?"<>|]+/g, ' ');
      const akt = await c.query(
        `insert into app.aktivitaet (mandant_id, typ, titel, datum, erledigt, firma_id, person_id, projekt_id, verkauf_id, datei_name, datei_typ,
                                     datei_groesse, datei_sha256, datei_inhalt, beschreibung)
         values ($1, 'dokument', $2, current_date, true, $3, $4, $5, $6, $7, 'application/pdf', $8, $9, $10, $11) returning id`,
        [mandant, `Angebot ${v.titel} – Version ${nummer} (PDF)`.slice(0, 200), v.firma_id, v.person_id, v.projekt_id, id, name, pdf.length,
          createHash('sha256').update(pdf).digest('hex'), pdf, v.version_basis ? `Basiert auf Version ${v.version_basis}.` : null]);
      await c.query(
        `insert into app.verkauf_version (mandant_id, verkauf_id, nummer, basis, betrag, inhalt, aktivitaet_id)
         values ($1, $2, $3, $4, $5, $6, $7)`,
        [mandant, id, nummer, v.version_basis ?? (nummer > 1 ? nummer - 1 : null), v.umsatz, JSON.stringify(alts), akt.rows[0].id]);
      await c.query('update app.verkauf set version_basis = null where id = $1', [id]);
      return verkauf(c, id);
    });
  }

  /** Abgeschlossene Version wieder zum Bearbeiten öffnen: ersetzt das aktuelle Angebot durch ihren Inhalt. */
  @Post('verkaeufe/:id/versionen/:nummer/reaktivieren')
  reaktivieren(@BenutzerId() b: string, @Param('id') idRoh: string, @Param('nummer') nr: string) {
    const id = uuid(idRoh);
    const nummer = Number(nr);
    if (!Number.isInteger(nummer) || nummer < 1) throw new BadRequestException('Unbekannte Version.');
    return this.db.alsBenutzer(b, async (c) => {
      const mandant = await schreibbar(c, id);
      const { rows } = await c.query('select inhalt from app.verkauf_version where verkauf_id = $1 and nummer = $2', [id, nummer]);
      if (!rows[0]) throw new NotFoundException('Version nicht gefunden.');
      await angebotSpeichern(c, mandant, id, angebotFelder({ alternativen: rows[0].inhalt }));
      await c.query('update app.verkauf set version_basis = $2 where id = $1', [id, nummer]);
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
