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
import { datum } from './projekte.controller';

/*
 * Anfragen, aufgebaut wie in SuperOffice: Überblick in vier Spalten, Anfrage suchen mit Kriterien (UND/ODER),
 * Erwähnungen, Anfragekarte mit Nachrichten (Antworten, Allen antworten, Weiterleiten, Notiz), Details,
 * Änderungsprotokoll und verknüpften Anfragen, rechts die Eigenschaften.
 */

export const ANFRAGE_TYPEN = ['Produktreklamation', 'Instandhaltung/Reparatur', 'Lead', 'Service', 'Optimierung', 'Bewerbung',
  'Vertragsmanagement', 'Datenschutz', 'Stammdatenänderung', 'Bewertung'];
export const ANFRAGE_KATEGORIEN = ['Bestellung', 'Reklamation', 'Muster', 'Information'];
export const PRIORITAETEN = ['Hoch', 'Normal', 'Niedrig'];
/** Tage bis zur Eskalation; muss zu app.anfrage_eskalation_tage() passen. */
export const ESKALATION_TAGE: Record<string, number> = { Hoch: 3, Normal: 7, Niedrig: 14 };
export const ANFRAGE_STATUS = ['Zu bearbeiten', 'Wiedervorlage', 'Erledigt'];
export const ZUGRIFF = ['Intern', 'Extern'];
const NACHRICHT_ARTEN = ['eingang', 'antwort', 'weiterleitung', 'notiz'];

const ANFRAGE_FELDER = ['betreff', 'firma_id', 'person_id', 'verkauf_id', 'projekt_id', 'eigentuemer_id', 'kategorie', 'typ', 'prioritaet',
  'status', 'zugriff', 'kundennummer', 'lieferschein', 'fertig_bis', 'wiedervorlage_am', 'eingang', 'anliegen'] as const;

function auswahl(v: unknown, liste: string[], feld: string) {
  if (v != null && !liste.includes(String(v))) throw new BadRequestException(`${feld} ist unbekannt.`);
}

function zeitpunkt(v: unknown, feld: string): string | null {
  if (v == null) return null;
  if (typeof v !== 'string' || Number.isNaN(Date.parse(v))) throw new BadRequestException(`${feld} ist kein gültiger Zeitpunkt.`);
  return new Date(v).toISOString();
}

function anfrageFelder(body: unknown, pflicht: string[]) {
  const w = felder(body, ANFRAGE_FELDER, pflicht);
  auswahl(w.kategorie, ANFRAGE_KATEGORIEN, 'kategorie');
  auswahl(w.typ, ANFRAGE_TYPEN, 'typ');
  auswahl(w.prioritaet, PRIORITAETEN, 'prioritaet');
  auswahl(w.status, ANFRAGE_STATUS, 'status');
  auswahl(w.zugriff, ZUGRIFF, 'zugriff');
  if ('eingang' in w) w.eingang = datum(w.eingang, 'eingang');
  if ('fertig_bis' in w) w.fertig_bis = datum(w.fertig_bis, 'fertig_bis');
  if ('wiedervorlage_am' in w) w.wiedervorlage_am = zeitpunkt(w.wiedervorlage_am, 'wiedervorlage_am');
  for (const f of ['firma_id', 'person_id', 'verkauf_id', 'projekt_id', 'eigentuemer_id'] as const) if (w[f] != null) uuid(w[f], f);
  if (w.status === 'Wiedervorlage' && 'wiedervorlage_am' in w && w.wiedervorlage_am == null) {
    throw new BadRequestException('Für „Wiedervorlage“ bitte einen Zeitpunkt angeben.');
  }
  return w;
}

/** Eine Zeile je Anfrage; favorit und ungelesen gelten für den angemeldeten Benutzer. */
export const ANFRAGEN = `
  select a.id, a.nummer, a.mandant_id, m.kurz as mandant_kurz, m.farbe as mandant_farbe, a.betreff, a.firma_id, f.name as firma, a.person_id,
         nullif(concat_ws(' ', kp.vorname, kp.nachname), '') as person, kp.vorname as person_vorname, kp.email as person_email,
         kp.telefon as person_telefon, kp.mobil as person_mobil, a.verkauf_id, v.titel as verkauf,
         a.projekt_id, pr.name as projekt, a.eigentuemer_id, eg.name as eigentuemer, a.kategorie, a.typ, a.prioritaet, a.status, a.zugriff,
         a.kundennummer, a.lieferschein, to_char(a.fertig_bis, 'YYYY-MM-DD') as fertig_bis, a.frist, a.wiedervorlage_am,
         a.abgeschlossen_am, a.beantwortet_am, a.spam, to_char(a.eingang, 'YYYY-MM-DD') as eingang, a.anliegen,
         (select count(*)::int from app.aktivitaet ak where ak.anfrage_id = a.id) as aktivitaeten,
         ln.anzahl as nachrichten_anzahl, greatest(a.erstellt_am, ln.letzte) as letzte_nachricht_am,
         exists (select 1 from app.anfrage_favorit fv where fv.anfrage_id = a.id and fv.benutzer_id = app.aktueller_benutzer()) as favorit,
         coalesce((select g.gelesen_am < greatest(a.erstellt_am, ln.letzte_fremd) from app.anfrage_gelesen g
                   where g.anfrage_id = a.id and g.benutzer_id = app.aktueller_benutzer()), true) as ungelesen,
         a.erstellt_am, ev.name as erstellt_von_name, a.geaendert_am,
         json_build_object('bearbeiten', app.darf_schreiben(a.mandant_id), 'loeschen', app.darf_loeschen(a.mandant_id)) as rechte
  from app.anfrage a
  join app.mandant m on m.id = a.mandant_id
  left join lateral (
    select count(*)::int as anzahl, max(n.erstellt_am) as letzte,
           max(n.erstellt_am) filter (where n.erstellt_von is distinct from app.aktueller_benutzer()) as letzte_fremd
    from app.anfrage_nachricht n where n.anfrage_id = a.id) ln on true
  left join app.firma f on f.id = a.firma_id
  left join app.kontaktperson kp on kp.id = a.person_id
  left join app.verkauf v on v.id = a.verkauf_id
  left join app.projekt pr on pr.id = a.projekt_id
  left join app.benutzer eg on eg.id = a.eigentuemer_id
  left join app.benutzer ev on ev.id = a.erstellt_von`;

const NACHRICHTEN = `
  select n.id, n.von, n.art, n.intern, n.an, n.cc, n.text, to_char(n.datum, 'YYYY-MM-DD') as datum, n.sekunden, n.markiert,
         n.erstellt_von, b.name as erstellt_von_name, n.erstellt_am
  from app.anfrage_nachricht n left join app.benutzer b on b.id = n.erstellt_von`;

async function anfrage(c: PoolClient, id: string) {
  const { rows } = await c.query(`${ANFRAGEN} where a.id = $1`, [id]);
  if (!rows[0]) throw new NotFoundException('Anfrage nicht gefunden.');
  const [nachr, akt, verkn] = await Promise.all([
    c.query(`${NACHRICHTEN} where n.anfrage_id = $1 order by n.erstellt_am desc`, [id]),
    c.query(`${DOKUMENTE} where a.anfrage_id = $1 order by a.datum desc, a.erstellt_am desc limit 1000`, [id]),
    c.query(`${ANFRAGEN} where a.id in (select case when k.a_id = $1 then k.b_id else k.a_id end
                                        from app.anfrage_verknuepfung k where $1 in (k.a_id, k.b_id))
             order by a.nummer desc`, [id]),
  ]);
  return { ...rows[0], nachrichten: nachr.rows, aktivitaeten: akt.rows, verknuepft: verkn.rows };
}

/** Mandant der Anfrage, wenn der Benutzer darin schreiben darf. */
async function schreibbar(c: PoolClient, id: string): Promise<string> {
  const a = await c.query('select mandant_id, app.darf_schreiben(mandant_id) as ok from app.anfrage where id = $1', [id]);
  if (!a.rows[0]) throw new NotFoundException('Anfrage nicht gefunden.');
  if (!a.rows[0].ok) throw new ForbiddenException('Keine Berechtigung für diese Aktion.');
  return a.rows[0].mandant_id as string;
}

/** Eigentümer muss im Mandanten der Anfrage eine Rolle haben. */
async function eigentuemerPruefen(c: PoolClient, mandant: string, benutzer: unknown) {
  if (benutzer == null) return;
  const r = await c.query('select 1 from app.benutzer_mandant where mandant_id = $1 and benutzer_id = $2', [mandant, benutzer]);
  if (!r.rowCount) throw new BadRequestException('Der Eigentümer gehört nicht zu diesem Mandanten.');
}

async function einfuegen(c: PoolClient, tabelle: string, werte: Record<string, unknown>) {
  const spalten = Object.keys(werte);
  const { rows } = await c.query(
    `insert into app.${tabelle} (${spalten.join(', ')}) values (${spalten.map((_, i) => `$${i + 1}`).join(', ')}) returning id`,
    spalten.map((s) => werte[s]),
  );
  return rows[0].id as string;
}

// ---------------------------------------------------------------- Anfrage suchen

type Kriterium = { feld: string; op: string; werte: unknown[] };
/** Felder der Suche: Spalte und Art (liste = „ist eines von“, text = „enthält“, datum = „ab/bis“). */
const SUCHFELDER: Record<string, { sql: string; art: 'liste' | 'text' | 'datum' | 'zahl' }> = {
  eigentuemer: { sql: 'a.eigentuemer_id::text', art: 'liste' },
  status: { sql: 'a.status', art: 'liste' },
  typ: { sql: 'a.typ', art: 'liste' },
  kategorie: { sql: 'a.kategorie', art: 'liste' },
  prioritaet: { sql: 'a.prioritaet', art: 'liste' },
  zugriff: { sql: 'a.zugriff', art: 'liste' },
  betreff: { sql: 'a.betreff', art: 'text' },
  firma: { sql: 'f.name', art: 'text' },
  person: { sql: `concat_ws(' ', kp.vorname, kp.nachname)`, art: 'text' },
  text: { sql: `concat_ws(' ', a.anliegen, (select string_agg(n.text, ' ') from app.anfrage_nachricht n where n.anfrage_id = a.id))`, art: 'text' },
  kundennummer: { sql: 'a.kundennummer', art: 'text' },
  lieferschein: { sql: 'a.lieferschein', art: 'text' },
  id: { sql: 'a.nummer', art: 'zahl' },
  erstellt: { sql: 'a.erstellt_am::date', art: 'datum' },
  geaendert: { sql: 'coalesce(a.geaendert_am, a.erstellt_am)::date', art: 'datum' },
  frist: { sql: 'a.frist::date', art: 'datum' },
};
const OPERATOREN: Record<string, string[]> = {
  liste: ['ist eines von', 'ist keines von', 'ist leer', 'ist nicht leer'],
  text: ['enthält', 'beginnt mit', 'ist', 'ist leer', 'ist nicht leer'],
  datum: ['ab', 'bis', 'ist', 'ist leer', 'ist nicht leer'],
  zahl: ['ist', 'größer als', 'kleiner als'],
};

/** Baut aus ODER-Gruppen von UND-Kriterien eine WHERE-Bedingung; alle Werte als Parameter. */
export function suchbedingung(gruppen: unknown, params: unknown[]): string {
  if (!Array.isArray(gruppen) || gruppen.length > 10) throw new BadRequestException('Ungültige Suchkriterien.');
  const oder = gruppen.map((g) => {
    if (!Array.isArray(g) || g.length > 20) throw new BadRequestException('Ungültige Suchkriterien.');
    const und = (g as Kriterium[]).map((k) => {
      const f = k && SUCHFELDER[k.feld];
      if (!f) throw new BadRequestException(`Unbekanntes Suchfeld: ${k?.feld}.`);
      if (!OPERATOREN[f.art].includes(k.op)) throw new BadRequestException(`Operator „${k.op}“ passt nicht zu ${k.feld}.`);
      const werte = Array.isArray(k.werte) ? k.werte.filter((w) => w != null && String(w).trim() !== '').map((w) => String(w).trim()).slice(0, 50) : [];
      if (k.op === 'ist leer') return `nullif(${f.sql}::text, '') is null`;
      if (k.op === 'ist nicht leer') return `nullif(${f.sql}::text, '') is not null`;
      if (!werte.length) return 'true';
      const p = (v: unknown) => { params.push(v); return `$${params.length}`; };
      if (f.art === 'liste') {
        if (k.feld === 'eigentuemer') {
          // „ich“ steht für den angemeldeten Benutzer, „niemand“ für Anfragen ohne Eigentümer.
          const ids = werte.filter((w) => w !== 'ich' && w !== 'niemand');
          const teile = [ids.length ? `${f.sql} = any(${p(ids)}::text[])` : 'false',
            werte.includes('ich') ? 'a.eigentuemer_id = app.aktueller_benutzer()' : 'false',
            werte.includes('niemand') ? 'a.eigentuemer_id is null' : 'false'];
          const s = `(${teile.join(' or ')})`;
          return k.op === 'ist keines von' ? `not coalesce(${s}, false)` : s;
        }
        const s = `${f.sql} = any(${p(werte)}::text[])`;
        return k.op === 'ist keines von' ? `not coalesce(${s}, false)` : s;
      }
      if (f.art === 'text') {
        const w = werte[0].replace(/[\\%_]/g, (x) => '\\' + x);
        if (k.op === 'ist') return `lower(${f.sql}) = lower(${p(werte[0])})`;
        return `${f.sql} ilike ${p(k.op === 'beginnt mit' ? `${w}%` : `%${w}%`)}`;
      }
      if (f.art === 'zahl') {
        const n = Number(werte[0]);
        if (!Number.isFinite(n)) throw new BadRequestException(`${k.feld} braucht eine Zahl.`);
        return `${f.sql} ${k.op === 'ist' ? '=' : k.op === 'größer als' ? '>' : '<'} ${p(n)}`;
      }
      const d = datum(werte[0], k.feld);
      return `${f.sql} ${k.op === 'ab' ? '>=' : k.op === 'bis' ? '<=' : '='} ${p(d)}::date`;
    });
    return und.length ? `(${und.join(' and ')})` : 'true';
  });
  return oder.length ? `(${oder.join(' or ')})` : 'true';
}

/** Löst {vorname}, {betreff}, {id}, {ich} … in einer Antwortvorlage auf (im Client; hier nur die Liste für die Doku). */
export const VORLAGE_PLATZHALTER = ['{vorname}', '{person}', '{firma}', '{betreff}', '{id}', '{ich}'];

@Controller('api')
@UseGuards(AuthGuard)
export class AnfragenController {
  constructor(private readonly db: DbService) {}

  @Get('anfragen/auswahl')
  listenwerte() {
    return { typen: ANFRAGE_TYPEN, kategorien: ANFRAGE_KATEGORIEN, prioritaeten: PRIORITAETEN, eskalation_tage: ESKALATION_TAGE,
      status: ANFRAGE_STATUS, zugriff: ZUGRIFF, suchfelder: Object.fromEntries(Object.entries(SUCHFELDER).map(([k, v]) => [k, v.art])),
      operatoren: OPERATOREN, platzhalter: VORLAGE_PLATZHALTER };
  }

  /** Anfragen eines Mandanten (oder einer Firma / eines Verkaufs / Projekts). offen=1: alles außer „Erledigt“. Spam nur mit spam=1. */
  @Bereich('anfragen')
  @Get('anfragen')
  anfragen(@BenutzerId() b: string, @Query('mandant') mandant?: string, @Query('firma') firma?: string, @Query('verkauf') verkaufId?: string,
    @Query('projekt') projekt?: string, @Query('status') status?: string, @Query('offen') offen?: string, @Query('spam') spam?: string) {
    const f = firma ? uuid(firma, 'firma') : null;
    const v = verkaufId ? uuid(verkaufId, 'verkauf') : null;
    const p = projekt ? uuid(projekt, 'projekt') : null;
    const m = f || v || p ? (mandant ? uuid(mandant, 'mandant') : null) : uuid(mandant, 'mandant');
    auswahl(status || null, ANFRAGE_STATUS, 'status');
    return this.db.alsBenutzer(b, async (c) => (await c.query(
      `${ANFRAGEN}
       where ($1::uuid is null or a.mandant_id = $1) and ($2::uuid is null or a.firma_id = $2) and ($3::uuid is null or a.verkauf_id = $3)
         and ($4::uuid is null or a.projekt_id = $4) and ($5::text is null or a.status = $5) and (not $6 or a.status <> 'Erledigt')
         and (a.spam = $7)
       order by a.status = 'Erledigt', a.erstellt_am desc limit 1000`,
      [m, f, v, p, status || null, offen === '1' || offen === 'true', spam === '1'])).rows);
  }

  /** Anfrage suchen: { mandant_id, gruppen: [[{ feld, op, werte }]] } – Gruppen mit ODER, Kriterien in einer Gruppe mit UND. */
  @Bereich('anfragen')
  @Post('anfragen/suche')
  @HttpCode(200)
  suche(@BenutzerId() b: string, @Body() body: { mandant_id?: unknown; gruppen?: unknown }) {
    const m = uuid(body?.mandant_id, 'mandant_id');
    const params: unknown[] = [m];
    const bedingung = suchbedingung(body?.gruppen ?? [], params);
    return this.db.alsBenutzer(b, async (c) => (await c.query(
      `${ANFRAGEN} where a.mandant_id = $1 and not a.spam and ${bedingung} order by a.erstellt_am desc limit 1000`, params)).rows);
  }

  /** Erwähnungen des angemeldeten Benutzers (mit @ in einer Notiz). */
  @Bereich('anfragen')
  @Get('anfragen/erwaehnungen')
  erwaehnungen(@BenutzerId() b: string, @Query('mandant') mandant?: string, @Query('ungelesen') ungelesen?: string) {
    const m = uuid(mandant, 'mandant');
    return this.db.alsBenutzer(b, async (c) => (await c.query(
      `select e.id, e.anfrage_id, a.nummer, a.betreff, a.status, f.name as firma, e.gelesen, e.erstellt_am, vb.name as von, n.text
       from app.anfrage_erwaehnung e
       join app.anfrage a on a.id = e.anfrage_id
       join app.anfrage_nachricht n on n.id = e.nachricht_id
       left join app.firma f on f.id = a.firma_id
       left join app.benutzer vb on vb.id = e.von_id
       where e.mandant_id = $1 and e.benutzer_id = app.aktueller_benutzer() and (not $2 or not e.gelesen)
       order by e.erstellt_am desc limit 200`, [m, ungelesen === '1'])).rows);
  }

  @Patch('anfragen/erwaehnungen/:id')
  erwaehnungGelesen(@BenutzerId() b: string, @Param('id') idRoh: string, @Body() body: { gelesen?: unknown }) {
    const id = uuid(idRoh);
    if (typeof body?.gelesen !== 'boolean') throw new BadRequestException('gelesen braucht true oder false.');
    return this.db.alsBenutzer(b, async (c) => {
      const r = await c.query('update app.anfrage_erwaehnung set gelesen = $2 where id = $1 and benutzer_id = app.aktueller_benutzer() returning id, gelesen', [id, body.gelesen]);
      if (!r.rowCount) throw new NotFoundException('Erwähnung nicht gefunden.');
      return r.rows[0];
    });
  }

  // ---------------------------------------------------------------- Antwortvorlagen

  @Bereich('anfragen')
  @Get('antwortvorlagen')
  vorlagen(@BenutzerId() b: string, @Query('mandant') mandant?: string) {
    const m = uuid(mandant, 'mandant');
    return this.db.alsBenutzer(b, async (c) => (await c.query(
      'select id, name, text from app.antwortvorlage where mandant_id = $1 order by name', [m])).rows);
  }

  @Bereich('anfragen')
  @Post('antwortvorlagen')
  vorlageAnlegen(@BenutzerId() b: string, @Body() body: unknown) {
    const w = felder(body, ['mandant_id', 'name', 'text'], ['mandant_id', 'name', 'text']);
    uuid(w.mandant_id, 'mandant_id');
    return this.db.alsBenutzer(b, async (c) => (await c.query(
      'insert into app.antwortvorlage (mandant_id, name, text) values ($1, $2, $3) returning id, name, text', [w.mandant_id, w.name, w.text])).rows[0]);
  }

  @Delete('antwortvorlagen/:id')
  @HttpCode(204)
  async vorlageLoeschen(@BenutzerId() b: string, @Param('id') idRoh: string) {
    const id = uuid(idRoh);
    await this.db.alsBenutzer(b, async (c) => {
      const r = await c.query('delete from app.antwortvorlage where id = $1', [id]);
      if (!r.rowCount) await nichtsGetroffen(c, 'antwortvorlage', id);
    });
  }

  // ---------------------------------------------------------------- einzelne Anfrage

  /** Öffnen markiert die Anfrage für den Benutzer als gelesen. */
  @Get('anfragen/:id')
  anfrageDetail(@BenutzerId() b: string, @Param('id') idRoh: string) {
    const id = uuid(idRoh);
    return this.db.alsBenutzer(b, async (c) => {
      await c.query(`insert into app.anfrage_gelesen (anfrage_id) select id from app.anfrage where id = $1
                     on conflict (benutzer_id, anfrage_id) do update set gelesen_am = now()`, [id]);
      return anfrage(c, id);
    });
  }

  @Bereich('anfragen')
  @Post('anfragen')
  anfrageAnlegen(@BenutzerId() b: string, @Body() body: unknown) {
    const w = anfrageFelder(body, ['betreff']);
    const mandant = uuid((body as Record<string, unknown>).mandant_id, 'mandant_id');
    return this.db.alsBenutzer(b, async (c) => {
      await eigentuemerPruefen(c, mandant, w.eigentuemer_id);
      return anfrage(c, await einfuegen(c, 'anfrage', { ...w, mandant_id: mandant }));
    });
  }

  @Patch('anfragen/:id')
  anfrageAendern(@BenutzerId() b: string, @Param('id') idRoh: string, @Body() body: unknown) {
    const id = uuid(idRoh);
    const w = anfrageFelder(body, []);
    for (const p of ['betreff', 'kategorie', 'typ', 'prioritaet', 'status', 'zugriff', 'eingang']) {
      if (p in w && w[p] == null) throw new BadRequestException(`Feld ${p} darf nicht leer sein.`);
    }
    if (!Object.keys(w).length) throw new BadRequestException('Nichts zu ändern.');
    const { sql, params } = setzen(w, 2);
    return this.db.alsBenutzer(b, async (c) => {
      if ('eigentuemer_id' in w) await eigentuemerPruefen(c, await schreibbar(c, id), w.eigentuemer_id);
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

  /** Annehmen: der angemeldete Benutzer wird Eigentümer. */
  @Post('anfragen/:id/annehmen')
  @HttpCode(200)
  annehmen(@BenutzerId() b: string, @Param('id') idRoh: string) {
    const id = uuid(idRoh);
    return this.db.alsBenutzer(b, async (c) => {
      await eigentuemerPruefen(c, await schreibbar(c, id), b);
      await c.query('update app.anfrage set eigentuemer_id = app.aktueller_benutzer() where id = $1', [id]);
      return anfrage(c, id);
    });
  }

  /** Als Spam markieren: erledigt und aus allen Listen genommen. */
  @Post('anfragen/:id/spam')
  @HttpCode(200)
  spam(@BenutzerId() b: string, @Param('id') idRoh: string) {
    const id = uuid(idRoh);
    return this.db.alsBenutzer(b, async (c) => {
      await schreibbar(c, id);
      await c.query(`update app.anfrage set status = 'Erledigt', spam = true where id = $1`, [id]);
      return anfrage(c, id);
    });
  }

  @Put('anfragen/:id/favorit')
  @HttpCode(204)
  async favorit(@BenutzerId() b: string, @Param('id') idRoh: string) {
    const id = uuid(idRoh);
    await this.db.alsBenutzer(b, async (c) => {
      const r = await c.query('insert into app.anfrage_favorit (anfrage_id) select id from app.anfrage where id = $1 on conflict do nothing', [id]);
      if (!r.rowCount && !(await c.query('select 1 from app.anfrage where id = $1', [id])).rowCount) throw new NotFoundException('Anfrage nicht gefunden.');
    });
  }

  @Delete('anfragen/:id/favorit')
  @HttpCode(204)
  async keinFavorit(@BenutzerId() b: string, @Param('id') idRoh: string) {
    const id = uuid(idRoh);
    await this.db.alsBenutzer(b, (c) => c.query('delete from app.anfrage_favorit where anfrage_id = $1 and benutzer_id = app.aktueller_benutzer()', [id]));
  }

  /** Als ungelesen markieren (erscheint im Überblick wieder fett). */
  @Delete('anfragen/:id/gelesen')
  @HttpCode(204)
  async ungelesen(@BenutzerId() b: string, @Param('id') idRoh: string) {
    const id = uuid(idRoh);
    await this.db.alsBenutzer(b, (c) => c.query('delete from app.anfrage_gelesen where anfrage_id = $1 and benutzer_id = app.aktueller_benutzer()', [id]));
  }

  @Get('anfragen/:id/protokoll')
  protokoll(@BenutzerId() b: string, @Param('id') idRoh: string) {
    const id = uuid(idRoh);
    return this.db.alsBenutzer(b, async (c) => {
      if (!(await c.query('select 1 from app.anfrage where id = $1', [id])).rowCount) throw new NotFoundException('Anfrage nicht gefunden.');
      const { rows } = await c.query('select * from app.anfrage_protokoll($1)', [id]);
      const AUS = new Set(['geaendert_am', 'geaendert_von', 'frist', 'abgeschlossen_am', 'id', 'mandant_id', 'erstellt_am', 'erstellt_von', 'suche']);
      return rows.map((r) => {
        const alt = (r.alt ?? {}) as Record<string, unknown>;
        const neu = (r.neu ?? {}) as Record<string, unknown>;
        const felder = r.aktion === 'update'
          ? Object.keys(neu).filter((k) => !AUS.has(k) && JSON.stringify(alt[k]) !== JSON.stringify(neu[k])).map((k) => ({ feld: k, alt: alt[k] ?? null, neu: neu[k] ?? null }))
          : [];
        return { zeit: r.zeit, benutzer: r.benutzer, tabelle: r.tabelle, aktion: r.aktion, felder,
          art: r.tabelle === 'anfrage_nachricht' ? (neu.art ?? alt.art) : null };
      }).filter((r) => r.aktion !== 'update' || r.felder.length);
    });
  }

  /**
   * Nachricht im Verlauf: eingang (vom Kunden), antwort, weiterleitung oder notiz (immer intern).
   * erwaehnt: Benutzer-IDs, die per @ in einer Notiz erwähnt wurden. Eine Antwort setzt „beantwortet am“.
   */
  @Post('anfragen/:id/nachrichten')
  nachricht(@BenutzerId() b: string, @Param('id') idRoh: string, @Body() body: unknown) {
    const id = uuid(idRoh);
    const w = felder(body, ['von', 'art', 'text', 'datum', 'intern', 'an', 'cc', 'sekunden'], ['text']);
    const art = (w.art ?? (w.von === 'kunde' ? 'eingang' : 'antwort')) as string;
    auswahl(art, NACHRICHT_ARTEN, 'art');
    auswahl(w.von, ['kunde', 'wir'], 'von');
    const tag = w.datum == null ? null : datum(w.datum, 'datum');
    const sek = w.sekunden == null ? 0 : Number(w.sekunden);
    if (!Number.isInteger(sek) || sek < 0 || sek > 86400 * 7) throw new BadRequestException('sekunden ist ungültig.');
    const roh = (body as Record<string, unknown>).erwaehnt;
    const erwaehnt = roh == null ? [] : Array.isArray(roh) ? [...new Set(roh.map((x) => uuid(x, 'erwaehnt')))] : (() => { throw new BadRequestException('erwaehnt muss eine Liste sein.'); })();
    const intern = art === 'notiz' ? true : w.intern === true;
    return this.db.alsBenutzer(b, async (c) => {
      const mandant = await schreibbar(c, id);
      const n = await c.query(
        `insert into app.anfrage_nachricht (mandant_id, anfrage_id, von, art, text, datum, intern, an, cc, sekunden)
         values ($1, $2, $3, $4, $5, coalesce($6::date, current_date), $7, $8, $9, $10) returning id`,
        [mandant, id, art === 'eingang' ? 'kunde' : 'wir', art, w.text, tag, intern, w.an ?? null, w.cc ?? null, sek]);
      if (erwaehnt.length) {
        const ok = await c.query('select benutzer_id from app.benutzer_mandant where mandant_id = $1 and benutzer_id = any($2::uuid[])', [mandant, erwaehnt]);
        for (const r of ok.rows) {
          await c.query('insert into app.anfrage_erwaehnung (mandant_id, anfrage_id, nachricht_id, benutzer_id) values ($1, $2, $3, $4)',
            [mandant, id, n.rows[0].id, r.benutzer_id]);
        }
      }
      if (art === 'antwort' || art === 'weiterleitung') await c.query('update app.anfrage set beantwortet_am = now() where id = $1', [id]);
      else await c.query('update app.anfrage set geaendert_am = geaendert_am where id = $1', [id]);
      return anfrage(c, id);
    });
  }

  /** Nachricht markieren (Fähnchen). */
  @Patch('anfragen/:id/nachrichten/:nid')
  nachrichtMarkieren(@BenutzerId() b: string, @Param('id') idRoh: string, @Param('nid') nidRoh: string, @Body() body: { markiert?: unknown }) {
    const id = uuid(idRoh), nid = uuid(nidRoh, 'nachricht');
    if (typeof body?.markiert !== 'boolean') throw new BadRequestException('markiert braucht true oder false.');
    return this.db.alsBenutzer(b, async (c) => {
      await schreibbar(c, id);
      const r = await c.query('update app.anfrage_nachricht set markiert = $3 where id = $2 and anfrage_id = $1', [id, nid, body.markiert]);
      if (!r.rowCount) throw new NotFoundException('Nachricht nicht gefunden.');
      return anfrage(c, id);
    });
  }

  // ---------------------------------------------------------------- Verknüpfen, Zusammenführen, Aufteilen

  @Post('anfragen/:id/verknuepfungen')
  verknuepfen(@BenutzerId() b: string, @Param('id') idRoh: string, @Body() body: { anfrage_id?: unknown }) {
    const id = uuid(idRoh), andere = uuid(body?.anfrage_id, 'anfrage_id');
    if (id === andere) throw new BadRequestException('Eine Anfrage lässt sich nicht mit sich selbst verknüpfen.');
    return this.db.alsBenutzer(b, async (c) => {
      const m = await schreibbar(c, id);
      if (m !== await schreibbar(c, andere)) throw new BadRequestException('Nur Anfragen desselben Mandanten lassen sich verknüpfen.');
      const [x, y] = [id, andere].sort();
      await c.query('insert into app.anfrage_verknuepfung (mandant_id, a_id, b_id) values ($1, $2, $3) on conflict do nothing', [m, x, y]);
      return anfrage(c, id);
    });
  }

  @Delete('anfragen/:id/verknuepfungen/:andere')
  verknuepfungLoesen(@BenutzerId() b: string, @Param('id') idRoh: string, @Param('andere') andereRoh: string) {
    const id = uuid(idRoh), andere = uuid(andereRoh, 'andere');
    return this.db.alsBenutzer(b, async (c) => {
      await schreibbar(c, id);
      const [x, y] = [id, andere].sort();
      await c.query('delete from app.anfrage_verknuepfung where a_id = $1 and b_id = $2', [x, y]);
      return anfrage(c, id);
    });
  }

  /**
   * Zusammenführen: Nachrichten, Aktivitäten und Verknüpfungen der anderen Anfrage wandern hierher,
   * ihr Anliegen wird eine eingegangene Nachricht; danach wird die andere Anfrage gelöscht.
   */
  @Post('anfragen/:id/zusammenfuehren')
  @HttpCode(200)
  zusammenfuehren(@BenutzerId() b: string, @Param('id') idRoh: string, @Body() body: { anfrage_id?: unknown }) {
    const id = uuid(idRoh), andere = uuid(body?.anfrage_id, 'anfrage_id');
    if (id === andere) throw new BadRequestException('Bitte eine andere Anfrage wählen.');
    return this.db.alsBenutzer(b, async (c) => {
      const m = await schreibbar(c, id);
      if (m !== await schreibbar(c, andere)) throw new BadRequestException('Nur Anfragen desselben Mandanten lassen sich zusammenführen.');
      const o = (await c.query('select nummer, betreff, anliegen, eingang, erstellt_von, erstellt_am from app.anfrage where id = $1', [andere])).rows[0];
      if (o.anliegen) {
        await c.query(`insert into app.anfrage_nachricht (mandant_id, anfrage_id, von, art, text, datum, erstellt_am)
                       values ($1, $2, 'kunde', 'eingang', $3, $4, $5)`, [m, id, `[${o.nummer}: ${o.betreff}]\n${o.anliegen}`, o.eingang, o.erstellt_am]);
      }
      await c.query('update app.anfrage_nachricht set anfrage_id = $1 where anfrage_id = $2', [id, andere]);
      await c.query('update app.anfrage_erwaehnung set anfrage_id = $1 where anfrage_id = $2', [id, andere]);
      await c.query('update app.aktivitaet set anfrage_id = $1 where anfrage_id = $2', [id, andere]);
      const k = await c.query(`select case when a_id = $1 then b_id else a_id end as x from app.anfrage_verknuepfung where $1 in (a_id, b_id)`, [andere]);
      for (const r of k.rows) {
        if (r.x === id) continue;
        const [x, y] = [id, r.x as string].sort();
        await c.query('insert into app.anfrage_verknuepfung (mandant_id, a_id, b_id) values ($1, $2, $3) on conflict do nothing', [m, x, y]);
      }
      const d = await c.query('delete from app.anfrage where id = $1', [andere]);
      if (!d.rowCount) throw new ForbiddenException('Die andere Anfrage darfst du nicht löschen; Zusammenführen braucht das Löschrecht.');
      return anfrage(c, id);
    });
  }

  /** Aufteilen: gewählte Nachrichten wandern in eine neue Anfrage (gleiche Firma, Person, Typ), beide werden verknüpft. */
  @Post('anfragen/:id/aufteilen')
  aufteilen(@BenutzerId() b: string, @Param('id') idRoh: string, @Body() body: { betreff?: unknown; nachrichten?: unknown }) {
    const id = uuid(idRoh);
    const betreff = typeof body?.betreff === 'string' ? body.betreff.trim() : '';
    if (!betreff) throw new BadRequestException('Feld betreff fehlt.');
    if (!Array.isArray(body?.nachrichten) || !body.nachrichten.length) throw new BadRequestException('Bitte mindestens eine Nachricht wählen.');
    const ids = (body.nachrichten as unknown[]).map((x) => uuid(x, 'nachrichten'));
    return this.db.alsBenutzer(b, async (c) => {
      const m = await schreibbar(c, id);
      const neu = (await c.query(
        `insert into app.anfrage (mandant_id, betreff, firma_id, person_id, verkauf_id, projekt_id, kategorie, typ, prioritaet, zugriff, eigentuemer_id)
         select mandant_id, $2, firma_id, person_id, verkauf_id, projekt_id, kategorie, typ, prioritaet, zugriff, eigentuemer_id from app.anfrage where id = $1
         returning id`, [id, betreff])).rows[0].id as string;
      const r = await c.query('update app.anfrage_nachricht set anfrage_id = $1 where anfrage_id = $2 and id = any($3::uuid[])', [neu, id, ids]);
      if (r.rowCount !== ids.length) throw new BadRequestException('Mindestens eine Nachricht gehört nicht zu dieser Anfrage.');
      await c.query('update app.anfrage_erwaehnung set anfrage_id = $1 where nachricht_id = any($2::uuid[])', [neu, ids]);
      const [x, y] = [id, neu].sort();
      await c.query('insert into app.anfrage_verknuepfung (mandant_id, a_id, b_id) values ($1, $2, $3)', [m, x, y]);
      return anfrage(c, neu);
    });
  }
}
