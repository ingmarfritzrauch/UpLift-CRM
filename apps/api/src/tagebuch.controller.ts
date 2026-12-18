import {
  BadRequestException, Body, Controller, Delete, ForbiddenException, Get, HttpCode, NotFoundException, Param, Patch, Post, Query, UseGuards,
} from '@nestjs/common';
import type { PoolClient } from 'pg';
import { AuthGuard, BenutzerId } from './auth';
import { Bereich } from './bereich';
import { DbService } from './db.service';
import { felder, setzen, uuid } from './eingabe';
import { nichtsGetroffen } from './firmen.controller';

const FELDER = [
  'typ', 'titel', 'beschreibung', 'datum', 'beginn', 'dauer_min', 'ort', 'erledigt', 'zustaendig_id', 'firma_id', 'person_id',
  'projekt_id', 'verkauf_id', 'anfrage_id', 'terminart', 'website', 'website_text',
  'herstellermarke_id', 'eigenmarke_id', 'kundenmarke_id',
] as const;
const TYPEN = ['termin', 'telefonat', 'aufgabe', 'notiz'];
/** Terminarten (Migration 024). Verkostungen können auf der Website des Mandanten erscheinen. */
export const TERMINARTEN = ['kundentermin', 'verkostung', 'messe', 'schulung', 'intern'];
const MAX_TAGE = 62;

function datum(v: unknown, feld: string): string {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v) || Number.isNaN(Date.parse(v))) {
    throw new BadRequestException(`${feld} ist kein gültiges Datum (JJJJ-MM-TT).`);
  }
  return v;
}

function uhrzeit(v: unknown): string | null {
  if (v == null) return null;
  if (typeof v !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/.test(v)) {
    throw new BadRequestException('beginn ist keine gültige Uhrzeit (HH:MM).');
  }
  return v;
}

function idListe(v: unknown, feld: string): string[] {
  const liste = typeof v === 'string' ? v.split(',').filter(Boolean) : v;
  if (!Array.isArray(liste) || liste.length > 50) throw new BadRequestException(`${feld} muss eine Liste von IDs sein.`);
  return liste.map((x) => uuid(x, feld));
}

/** Prüft die Felder einer Aktivität; teilnehmer ist als einziges Feld eine Liste. */
function aktivitaetFelder(body: unknown, pflicht: string[]) {
  const roh = body as Record<string, unknown> | null;
  const teilnehmer = roh && typeof roh === 'object' && 'teilnehmer' in roh ? idListe(roh.teilnehmer ?? [], 'teilnehmer') : undefined;
  const w = felder(body, FELDER, pflicht);
  // 'dokument' entsteht nur beim Hochladen einer Datei, darf beim Ändern aber stehen bleiben.
  if (w.typ != null && ![...TYPEN, 'dokument'].includes(String(w.typ))) throw new BadRequestException('typ ist unbekannt.');
  if ('datum' in w) w.datum = datum(w.datum, 'datum');
  if ('beginn' in w) w.beginn = uhrzeit(w.beginn);
  for (const f of ['zustaendig_id', 'firma_id', 'person_id', 'projekt_id', 'verkauf_id', 'anfrage_id', 'herstellermarke_id', 'eigenmarke_id', 'kundenmarke_id'] as const) {
    if (w[f] != null) uuid(w[f], f);
  }
  if (w.dauer_min != null && !Number.isInteger(Number(w.dauer_min))) throw new BadRequestException('dauer_min muss eine ganze Zahl sein.');
  if (w.terminart != null && !TERMINARTEN.includes(String(w.terminart))) throw new BadRequestException('terminart ist unbekannt.');
  if ('website' in w && typeof w.website !== 'boolean') {
    if (w.website !== null) throw new BadRequestException('website muss true oder false sein.');
    w.website = false;
  }
  if (w.website_text != null && String(w.website_text).length > 2000) throw new BadRequestException('Der Text für die Website ist zu lang (höchstens 2000 Zeichen).');
  // Andere Typen haben keine Terminart; veröffentlicht werden nur Verkostungen.
  if (w.typ != null && w.typ !== 'termin') { w.terminart = null; w.website = false; }
  if ('terminart' in w && w.terminart !== 'verkostung') w.website = false;
  return { w, teilnehmer };
}

/** Spalten für Listen und Einzelansicht. Namen von Firma und Person nur, wenn sie für den Benutzer sichtbar sind. */
const AUSWAHL = `
  select a.id, a.mandant_id, m.kurz as mandant_kurz, m.farbe as mandant_farbe, a.typ, a.titel, a.beschreibung,
         to_char(a.datum, 'YYYY-MM-DD') as datum, to_char(a.beginn, 'HH24:MI') as beginn, a.dauer_min, a.ort,
         a.erledigt, a.erledigt_am, a.zustaendig_id, z.name as zustaendig, z.kuerzel as zustaendig_kuerzel, a.teilnehmer,
         coalesce((select json_agg(json_build_object('id', t.id, 'name', t.name, 'kuerzel', t.kuerzel) order by t.name)
                   from app.benutzer t where t.id = any (a.teilnehmer)), '[]') as teilnehmer_namen,
         a.firma_id, f.name as firma, a.person_id, nullif(concat_ws(' ', p.vorname, p.nachname), '') as person,
         a.erstellt_am, ev.name as erstellt_von_name, a.geaendert_am, gv.name as geaendert_von_name,
         a.projekt_id, pr.name as projekt, a.verkauf_id, vk.titel as verkauf, a.anfrage_id, an.betreff as anfrage,
         a.datei_name, a.datei_pfad, a.datei_groesse, a.terminart, a.website, a.website_text,
         a.herstellermarke_id, mh.name as herstellermarke, a.eigenmarke_id, me.name as eigenmarke, a.kundenmarke_id, mk.name as kundenmarke,
         json_build_object(
           'bearbeiten', app.darf_schreiben(a.mandant_id) or a.zustaendig_id = app.aktueller_benutzer(),
           'loeschen', app.darf_loeschen(a.mandant_id)
                       or (a.erstellt_von = app.aktueller_benutzer() and app.darf_schreiben(a.mandant_id))
         ) as rechte
  from app.aktivitaet a
  join app.mandant m on m.id = a.mandant_id
  join app.benutzer z on z.id = a.zustaendig_id
  left join app.firma f on f.id = a.firma_id
  left join app.kontaktperson p on p.id = a.person_id
  left join app.projekt pr on pr.id = a.projekt_id
  left join app.verkauf vk on vk.id = a.verkauf_id
  left join app.anfrage an on an.id = a.anfrage_id
  left join app.marke mh on mh.id = a.herstellermarke_id
  left join app.marke me on me.id = a.eigenmarke_id
  left join app.marke mk on mk.id = a.kundenmarke_id
  left join app.benutzer ev on ev.id = a.erstellt_von
  left join app.benutzer gv on gv.id = a.geaendert_von`;

async function eine(c: PoolClient, id: string) {
  const { rows } = await c.query(`${AUSWAHL} where a.id = $1`, [id]);
  if (!rows[0]) throw new NotFoundException('Eintrag nicht gefunden.');
  return rows[0];
}

@Controller('api')
@UseGuards(AuthGuard)
export class TagebuchController {
  constructor(private readonly db: DbService) {}

  /**
   * Einträge im Zeitraum von–bis (höchstens 62 Tage), im Mandanten oder (alle=1) in allen sichtbaren.
   * Mit firma oder person ist kein Zeitraum nötig. benutzer: Zuständiger oder Teilnehmer (Liste mit Kommas).
   * offen=1: nur unerledigte Aufgaben, Termine und Telefonate.
   */
  @Bereich('tagebuch')
  @Get('aktivitaeten')
  liste(
    @BenutzerId() b: string,
    @Query('von') von?: string, @Query('bis') bis?: string,
    @Query('mandant') mandant?: string, @Query('alle') alle?: string,
    @Query('benutzer') benutzer?: string, @Query('firma') firma?: string, @Query('person') person?: string,
    @Query('offen') offen?: string, @Query('typ') typ?: string,
  ) {
    const f = firma ? uuid(firma, 'firma') : null;
    const p = person ? uuid(person, 'person') : null;
    const alleM = alle === '1' || alle === 'true' || !!f || !!p;
    const m = alleM ? (mandant ? uuid(mandant, 'mandant') : null) : uuid(mandant, 'mandant');
    const v = von ? datum(von, 'von') : null;
    const bi = bis ? datum(bis, 'bis') : null;
    if (!f && !p) {
      if (!v || !bi) throw new BadRequestException('von und bis fehlen.');
      const tage = (Date.parse(bi) - Date.parse(v)) / 86_400_000;
      if (tage < 0 || tage > MAX_TAGE) throw new BadRequestException(`Der Zeitraum darf höchstens ${MAX_TAGE} Tage umfassen.`);
    }
    const ben = benutzer ? idListe(benutzer, 'benutzer') : null;
    const typen = typ ? typ.split(',') : null;
    if (typen?.some((t) => ![...TYPEN, 'dokument'].includes(t))) throw new BadRequestException('typ ist unbekannt.');
    const nurOffen = offen === '1' || offen === 'true';
    return this.db.alsBenutzer(b, async (c) => {
      const { rows } = await c.query(
        `${AUSWAHL}
         where ($1::uuid is null or a.mandant_id = $1)
           and ($2::date is null or a.datum >= $2) and ($3::date is null or a.datum <= $3)
           and ($4::uuid[] is null or a.zustaendig_id = any ($4) or a.teilnehmer && $4)
           and ($5::uuid is null or a.firma_id = $5)
           and ($6::uuid is null or a.person_id = $6)
           and ($7::app.aktivitaet_typ[] is null or a.typ = any ($7))
           and (not $8 or (not a.erledigt and a.typ <> 'notiz'))
         order by a.datum ${f || p ? 'desc' : 'asc'}, a.beginn nulls first, a.titel
         limit 1000`,
        [m, v, bi, ben, f, p, typen, nurOffen],
      );
      return rows;
    });
  }

  /**
   * Verkostungen (Termine der Terminart „Verkostung“) eines Mandanten, Menü Marketing › Verkostungen.
   * Ohne Zeitraum: ab 30 Tagen zurück bis ein Jahr voraus; höchstens 2 Jahre.
   */
  @Bereich('verkostungen')
  @Get('verkostungen')
  verkostungen(@BenutzerId() b: string, @Query('mandant') mandant?: string, @Query('von') von?: string, @Query('bis') bis?: string) {
    const m = uuid(mandant, 'mandant');
    const heute = Date.now();
    const v = von ? datum(von, 'von') : new Date(heute - 30 * 86_400_000).toISOString().slice(0, 10);
    const bi = bis ? datum(bis, 'bis') : new Date(heute + 365 * 86_400_000).toISOString().slice(0, 10);
    const tage = (Date.parse(bi) - Date.parse(v)) / 86_400_000;
    if (tage < 0 || tage > 731) throw new BadRequestException('Der Zeitraum darf höchstens 2 Jahre umfassen.');
    return this.db.alsBenutzer(b, async (c) => {
      const { rows } = await c.query(
        `${AUSWAHL}
         where a.mandant_id = $1 and a.typ = 'termin' and a.terminart = 'verkostung' and a.datum between $2 and $3
         order by a.datum, a.beginn nulls first, a.titel
         limit 1000`,
        [m, v, bi],
      );
      return rows;
    });
  }

  /** Zeitblöcke, in denen Benutzer durch Einträge belegt sind, die der aktuelle Benutzer nicht sehen darf. */
  @Get('belegung')
  belegung(@BenutzerId() b: string, @Query('von') von?: string, @Query('bis') bis?: string, @Query('benutzer') benutzer?: string) {
    const v = datum(von, 'von');
    const bi = datum(bis, 'bis');
    const tage = (Date.parse(bi) - Date.parse(v)) / 86_400_000;
    if (tage < 0 || tage > MAX_TAGE) throw new BadRequestException(`Der Zeitraum darf höchstens ${MAX_TAGE} Tage umfassen.`);
    const ben = idListe(benutzer ?? '', 'benutzer');
    return this.db.alsBenutzer(b, async (c) => {
      const { rows } = await c.query(
        `select benutzer_id, to_char(datum, 'YYYY-MM-DD') as datum, to_char(beginn, 'HH24:MI') as beginn, dauer_min, mandant_kurz
         from app.belegung($1, $2, $3) order by datum, beginn nulls first`,
        [ben, v, bi],
      );
      return rows;
    });
  }

  @Get('aktivitaeten/:id')
  detail(@BenutzerId() b: string, @Param('id') idRoh: string) {
    const id = uuid(idRoh);
    return this.db.alsBenutzer(b, (c) => eine(c, id));
  }

  @Post('aktivitaeten')
  anlegen(@BenutzerId() b: string, @Body() body: unknown) {
    const { w, teilnehmer } = aktivitaetFelder(body, ['typ', 'titel', 'datum']);
    if (w.typ === 'dokument') throw new BadRequestException('Dokumente entstehen beim Hochladen einer Datei.');
    const mandant = uuid((body as Record<string, unknown>).mandant_id, 'mandant_id');
    const werte: Record<string, unknown> = { ...w, mandant_id: mandant };
    if (teilnehmer) werte.teilnehmer = teilnehmer;
    const spalten = Object.keys(werte);
    return this.db.alsBenutzer(b, async (c) => {
      // Vorab, damit eine fehlende Berechtigung nicht als Fehler zum Zuständigen gemeldet wird.
      const recht = await c.query('select app.darf_schreiben($1) as ok', [mandant]);
      if (!recht.rows[0].ok) throw new ForbiddenException('Keine Berechtigung, in diesem Mandanten anzulegen.');
      const { rows } = await c.query(
        `insert into app.aktivitaet (${spalten.join(', ')})
         values (${spalten.map((_, i) => `$${i + 1}`).join(', ')}) returning id`,
        spalten.map((s) => werte[s]),
      );
      return eine(c, rows[0].id);
    });
  }

  @Patch('aktivitaeten/:id')
  aendern(@BenutzerId() b: string, @Param('id') idRoh: string, @Body() body: unknown) {
    const id = uuid(idRoh);
    const { w, teilnehmer } = aktivitaetFelder(body, []);
    for (const p of ['typ', 'titel', 'datum', 'zustaendig_id', 'erledigt']) {
      if (p in w && w[p] == null) throw new BadRequestException(`Feld ${p} darf nicht leer sein.`);
    }
    const werte: Record<string, unknown> = { ...w };
    if (teilnehmer) werte.teilnehmer = teilnehmer;
    if (!Object.keys(werte).length) throw new BadRequestException('Nichts zu ändern.');
    const { sql, params } = setzen(werte, 2);
    return this.db.alsBenutzer(b, async (c) => {
      const r = await c.query(`update app.aktivitaet set ${sql} where id = $1`, [id, ...params]);
      if (!r.rowCount) await nichtsGetroffen(c, 'aktivitaet', id);
      return eine(c, id);
    });
  }

  @Delete('aktivitaeten/:id')
  @HttpCode(204)
  async loeschen(@BenutzerId() b: string, @Param('id') idRoh: string) {
    const id = uuid(idRoh);
    await this.db.alsBenutzer(b, async (c) => {
      const r = await c.query('delete from app.aktivitaet where id = $1', [id]);
      if (!r.rowCount) await nichtsGetroffen(c, 'aktivitaet', id);
    });
  }
}
