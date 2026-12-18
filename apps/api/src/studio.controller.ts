import {
  BadRequestException, Body, ConflictException, Controller, Delete, Get, HttpCode, NotFoundException, Param, Patch, Post, Query, Req, Res,
  UseGuards,
} from '@nestjs/common';
import { createHash, randomBytes } from 'node:crypto';
import type { Request, Response } from 'express';
import type { PoolClient } from 'pg';
import { AuthGuard, BenutzerId } from './auth';
import { Bereich } from './bereich';
import { dateiname } from './belege.controller';
import { DbService } from './db.service';
import { felder, setzen, uuid } from './eingabe';
import { nichtsGetroffen } from './firmen.controller';
import { datum } from './projekte.controller';
import { sha256 } from './schnittstelle.controller';
import {
  ablageAufraeumen, ablegen, anzeigbar, empfangen, KLEIN_MAX, MEDIUM_GROSS_MAX, mediumSenden, mediumTyp, verwerfen,
} from './dateiablage';

/** Dateitypen siehe dateiablage.ts. Uploads außerhalb von Studio (Portal, Aktivitäten) bleiben bei 25 MB. */
export { MEDIUM_TYPEN } from './dateiablage';
export const MEDIUM_MAX = KLEIN_MAX;

/** Liste aus Text ("a, b; c") oder Array; Einträge getrimmt, höchstens 100. */
export function liste(v: unknown, feld: string): string[] {
  const roh = Array.isArray(v) ? v : typeof v === 'string' ? v.split(/[,;\n]/) : v == null ? [] : null;
  if (!roh || roh.some((x) => typeof x !== 'string')) throw new BadRequestException(`${feld} muss eine Liste von Texten sein.`);
  const aus = [...new Set((roh as string[]).map((x) => x.trim()).filter(Boolean))];
  if (aus.length > 100 || aus.some((x) => x.length > 100)) throw new BadRequestException(`${feld} ist zu lang.`);
  return aus;
}

const MEDIUM_FELDER = ['titel', 'marke', 'kampagne', 'urheber', 'beschreibung', 'pruefung', 'pruef_notiz'] as const;

function mediumFelder(body: unknown) {
  const w: Record<string, unknown> = felder(body, MEDIUM_FELDER);
  const b = body as Record<string, unknown>;
  if ('artikelnummern' in b) w.artikelnummern = liste(b.artikelnummern, 'artikelnummern');
  if ('schlagwoerter' in b) w.schlagwoerter = liste(b.schlagwoerter, 'schlagwoerter');
  if ('shop' in b) {
    if (typeof b.shop !== 'boolean') throw new BadRequestException('shop muss wahr oder falsch sein.');
    w.shop = b.shop;
  }
  if ('pruefung' in w && !['offen', 'ok', 'abgelehnt'].includes(String(w.pruefung))) throw new BadRequestException('pruefung ist ungültig.');
  if ('mandanten' in b) w.mandanten = liste(b.mandanten, 'mandanten').map((m) => uuid(m, 'mandanten'));
  if ('titel' in w && !w.titel) throw new BadRequestException('Bitte einen Titel angeben.');
  // Projekt im selben Mandanten wie das Medium; null löst die Verbindung.
  if ('projekt_id' in b) w.projekt_id = b.projekt_id == null || b.projekt_id === '' ? null : uuid(b.projekt_id, 'projekt_id');
  return w;
}

const LIZENZ_FELDER = ['bezeichnung', 'rechteinhaber', 'bildnachweis', 'vertrag', 'gueltig_von', 'gueltig_bis', 'notiz'] as const;

function lizenzFelder(body: unknown) {
  const w: Record<string, unknown> = felder(body, LIZENZ_FELDER);
  for (const f of ['gueltig_von', 'gueltig_bis'] as const) if (f in w) w[f] = datum(w[f], f);
  const b = body as Record<string, unknown>;
  if ('kanaele' in b) w.kanaele = liste(b.kanaele, 'kanaele');
  return w;
}

/** Medien ohne Dateiinhalt, mit Rechtestatus. */
export const MEDIEN = `
  select m.id, m.mandant_id, mm.kurz as mandant_kurz, m.mandanten, m.titel, m.datei_name, m.mime_typ, m.groesse::float8 as groesse, m.ablage,
         m.artikelnummern,
         m.schlagwoerter, m.marke, m.kampagne, m.urheber, m.beschreibung, m.erstellt_am, ev.name as erstellt_von_name, m.geaendert_am,
         app.medium_rechte(m.id) as rechte, to_char(app.medium_rechte_bis(m.id), 'YYYY-MM-DD') as rechte_bis,
         app.medium_bildnachweis(m.id) as bildnachweis,
         coalesce((select array_agg(ml.lizenz_id) from app.medium_lizenz ml where ml.medium_id = m.id), '{}') as lizenzen,
         app.darf_schreiben(m.mandant_id) as bearbeiten,
         m.pruefung, m.pruef_notiz, m.shop, m.extern_konto_id, ek.name as extern_name, ek.firma as extern_firma, ek.rolle as extern_rolle,
         m.projekt_id, pr.name as projekt, m.firma_id, fi.name as firma, m.person_id,
         nullif(concat_ws(' ', kp.vorname, kp.nachname), '') as person, m.verkauf_id, m.pixxio_daten
  from app.medium m
  join app.mandant mm on mm.id = m.mandant_id
  left join app.projekt pr on pr.id = m.projekt_id
  left join app.firma fi on fi.id = m.firma_id
  left join app.kontaktperson kp on kp.id = m.person_id
  left join app.benutzer ev on ev.id = m.erstellt_von
  left join app.extern_konto ek on ek.id = m.extern_konto_id`;

const LIZENZEN = `
  select l.id, l.mandant_id, l.bezeichnung, l.rechteinhaber, l.bildnachweis, l.vertrag, to_char(l.gueltig_von, 'YYYY-MM-DD') as gueltig_von,
         to_char(l.gueltig_bis, 'YYYY-MM-DD') as gueltig_bis, l.kanaele, l.notiz, app.lizenz_status(l.gueltig_von, l.gueltig_bis) as status,
         (select count(*)::int from app.medium_lizenz ml where ml.lizenz_id = l.id) as medien, l.datei_name
  from app.lizenz l`;

const SCHLUESSEL = `
  select s.id, s.mandant_id, s.bezeichnung, s.anfang, s.erstellt_am, ev.name as erstellt_von_name, s.zuletzt_am, s.aufrufe,
         s.widerrufen_am, wv.name as widerrufen_von_name
  from app.api_schluessel s
  left join app.benutzer ev on ev.id = s.erstellt_von
  left join app.benutzer wv on wv.id = s.widerrufen_von`;

async function medium(c: PoolClient, id: string) {
  const { rows } = await c.query(`${MEDIEN} where m.id = $1`, [id]);
  if (!rows[0]) throw new NotFoundException('Medium nicht gefunden.');
  return rows[0];
}

/** Zugeordnete Mandanten müssen existieren. */
async function mandantenPruefen(c: PoolClient, w: Record<string, unknown>) {
  const ms = w.mandanten as string[] | undefined;
  if (!ms?.length) return;
  const { rows } = await c.query('select count(*)::int as n from app.mandant where id = any($1)', [ms]);
  if (rows[0].n !== ms.length) throw new BadRequestException('Unbekannter Mandant in mandanten.');
}

@Controller('api')
@UseGuards(AuthGuard)
export class StudioController {
  constructor(private readonly db: DbService) {}

  // ---------------------------------------------------------------- Medien

  /** Medien eines Mandanten: eigene und ihm zugeordnete. q sucht in Titel, Artikelnummern, Schlagwörtern, Urheber. */
  @Get('medien')
  medien(@BenutzerId() b: string, @Query('mandant') mandant?: string, @Query('q') q?: string, @Query('projekt') projekt?: string) {
    const m = uuid(mandant, 'mandant');
    // projekt=<id> nur Medien dieses Projekts, projekt=ohne nur Medien ohne Projekt
    const pr = projekt == null || projekt === '' ? null : projekt === 'ohne' ? 'ohne' : uuid(projekt, 'projekt');
    const such = (q ?? '').trim().toLowerCase().split(/\s+/).filter(Boolean).slice(0, 8);
    return this.db.alsBenutzer(b, async (c) => {
      const { rows } = await c.query(
        `${MEDIEN} where (m.mandant_id = $1 or $1 = any (m.mandanten))
           and (select bool_and(lower(concat_ws(' ', m.titel, m.datei_name, m.marke, m.kampagne, m.urheber,
                                                array_to_string(m.artikelnummern, ' '), array_to_string(m.schlagwoerter, ' '),
                                                m.pixxio_daten::text)) like '%' || w || '%')
                from unnest($2::text[]) w) is not false
           and ($3::text is null or ($3 = 'ohne' and m.projekt_id is null) or m.projekt_id::text = $3)
         order by m.erstellt_am desc limit 500`,
        [m, such, pr],
      );
      const recht = await c.query('select app.darf_schreiben($1) as hochladen, app.darf_loeschen($1) as schnittstelle', [m]);
      return { medien: rows, rechte: recht.rows[0] };
    });
  }

  /**
   * Datei hochladen: Inhalt als Anfragekörper (Datenstrom, beliebiger Content-Type), Dateiname in X-Dateiname.
   * Erlaubt sind die Typen aus dateiablage.ts, bis MEDIUM_GROSS_MAX (Standard 20 GB). Die Datei kommt immer in die Dateiablage, nie in die Datenbank.
   * Artikelnummern aus X-Artikel oder aus dem Anfang des Dateinamens.
   */
  @Bereich('studio')
  @Post('medien')
  async hochladen(@BenutzerId() b: string, @Query('mandant') mandant: string | undefined, @Req() req: Request) {
    const m = uuid(mandant, 'mandant');
    const name = dateiname(req.header('x-dateiname'));
    // Rechte vor dem Empfang prüfen, damit niemand ohne Schreibrecht GB-Dateien schicken kann.
    const darf = await this.db.alsBenutzer(b, async (c) => (await c.query('select app.darf_schreiben($1) as ok', [m])).rows[0].ok);
    if (!darf) throw new NotFoundException('Mandant nicht gefunden oder keine Berechtigung.');
    const e = await empfangen(req, MEDIUM_GROSS_MAX);
    let typ: string;
    try { typ = mediumTyp(name, req.header('x-typ') ?? req.header('content-type'), e.anfang); } catch (f) { await verwerfen(e); throw f; }
    // Artikelnummer aus dem Dateinamen wie im Prototyp: führende Ziffernfolge, z. B. „10012_bauernspeck.jpg“.
    const artikel = req.header('x-artikel') != null
      ? liste(decodeURIComponent(req.header('x-artikel') ?? ''), 'artikelnummern')
      : (name.match(/^(\d{3,})[ _-]/)?.slice(1) ?? []);
    const titel = name.replace(/\.[^.]+$/, '').replace(/^\d{3,}[ _-]+/, '').replace(/[_-]+/g, ' ').trim() || name;
    try {
      const da = await this.db.alsBenutzer(b, async (c) =>
        (await c.query('select id from app.medium where mandant_id = $1 and sha256 = $2', [m, e.sha256])).rows[0]);
      if (da) throw new ConflictException({ message: 'Diese Datei liegt schon in Studio.', id: da.id });
    } catch (f) { await verwerfen(e); throw f; }
    await ablegen(e);
    try {
      return await this.db.alsBenutzer(b, async (c) => {
        const { rows } = await c.query(
          `insert into app.medium (mandant_id, titel, datei_name, mime_typ, groesse, sha256, ablage, artikelnummern)
           values ($1, $2, $3, $4, $5, $6, true, $7) returning id`,
          [m, titel.slice(0, 200), name, typ, e.groesse, e.sha256, artikel],
        );
        return medium(c, rows[0].id);
      });
    } catch (f) { await ablageAufraeumen(this.db, e.sha256); throw f; }
  }

  @Get('medien/:id')
  einMedium(@BenutzerId() b: string, @Param('id') idRoh: string) {
    const id = uuid(idRoh);
    return this.db.alsBenutzer(b, (c) => medium(c, id));
  }

  /** Datei ansehen oder herunterladen (?download=1). Große Dateien mit Range-Anfragen (Videos, fortsetzbare Downloads). */
  @Get('medien/:id/datei')
  async datei(@BenutzerId() b: string, @Param('id') idRoh: string, @Query('download') download: string | undefined, @Res() res: Response) {
    const id = uuid(idRoh);
    const d = await this.db.alsBenutzer(b, async (c) => {
      const { rows } = await c.query('select datei_name, mime_typ, sha256, inhalt from app.medium where id = $1', [id]);
      if (!rows[0]) throw new NotFoundException('Medium nicht gefunden.');
      return rows[0];
    });
    const art = download === '1' || !anzeigbar(d.mime_typ) ? 'attachment' : 'inline';
    mediumSenden(res, d, {
      'Content-Disposition': `${art}; filename*=UTF-8''${encodeURIComponent(d.datei_name)}`,
      'Cache-Control': 'private, max-age=300',
      ...(d.mime_typ !== 'application/pdf' ? { 'Content-Security-Policy': "default-src 'none'; img-src 'self'; media-src 'self'; sandbox" } : {}),
    });
  }

  @Patch('medien/:id')
  aendern(@BenutzerId() b: string, @Param('id') idRoh: string, @Body() body: unknown) {
    const id = uuid(idRoh);
    const w = mediumFelder(body);
    if (!Object.keys(w).length) throw new BadRequestException('Nichts zu ändern.');
    const { sql, params } = setzen(w, 2);
    return this.db.alsBenutzer(b, async (c) => {
      await mandantenPruefen(c, w);
      const r = await c.query(`update app.medium set ${sql} where id = $1`, [id, ...params]);
      if (!r.rowCount) await nichtsGetroffen(c, 'medium', id);
      return medium(c, id);
    });
  }

  @Delete('medien/:id')
  @HttpCode(204)
  async loeschen(@BenutzerId() b: string, @Param('id') idRoh: string) {
    const id = uuid(idRoh);
    const weg = await this.db.alsBenutzer(b, async (c) => {
      const r = await c.query('delete from app.medium where id = $1 returning sha256, ablage', [id]);
      if (!r.rowCount) await nichtsGetroffen(c, 'medium', id);
      return r.rows[0] as { sha256: string; ablage: boolean };
    });
    // Datei in der Ablage entfernen, wenn kein anderes Medium (auch anderer Mandanten) denselben Inhalt hat.
    if (weg.ablage) await ablageAufraeumen(this.db, weg.sha256);
  }

  /** Lizenz einem Medium zuordnen (beide im selben Mandanten). */
  @Post('medien/:id/lizenzen')
  @HttpCode(200)
  lizenzZuordnen(@BenutzerId() b: string, @Param('id') idRoh: string, @Body() body: unknown) {
    const id = uuid(idRoh);
    const l = uuid(felder(body, ['lizenz_id'], ['lizenz_id']).lizenz_id, 'lizenz_id');
    return this.db.alsBenutzer(b, async (c) => {
      const ok = await c.query(
        `select m.mandant_id = l.mandant_id as gleich, app.darf_schreiben(m.mandant_id) as darf
         from app.medium m, app.lizenz l where m.id = $1 and l.id = $2`, [id, l]);
      if (!ok.rows[0]) throw new NotFoundException('Medium oder Lizenz nicht gefunden.');
      if (!ok.rows[0].gleich) throw new BadRequestException('Lizenz und Medium gehören zu verschiedenen Mandanten.');
      if (!ok.rows[0].darf) await nichtsGetroffen(c, 'medium', id);
      await c.query('insert into app.medium_lizenz (medium_id, lizenz_id) values ($1, $2) on conflict do nothing', [id, l]);
      return medium(c, id);
    });
  }

  @Delete('medien/:id/lizenzen/:lizenz')
  lizenzEntfernen(@BenutzerId() b: string, @Param('id') idRoh: string, @Param('lizenz') lRoh: string) {
    const id = uuid(idRoh);
    const l = uuid(lRoh, 'lizenz');
    return this.db.alsBenutzer(b, async (c) => {
      const r = await c.query('delete from app.medium_lizenz where medium_id = $1 and lizenz_id = $2', [id, l]);
      if (!r.rowCount) {
        const da = await c.query('select 1 from app.medium_lizenz where medium_id = $1 and lizenz_id = $2', [id, l]);
        if (da.rowCount) await nichtsGetroffen(c, 'medium', id);
        throw new NotFoundException('Diese Lizenz ist dem Medium nicht zugeordnet.');
      }
      return medium(c, id);
    });
  }

  // ---------------------------------------------------------------- Lizenzen

  @Get('lizenzen')
  lizenzen(@BenutzerId() b: string, @Query('mandant') mandant?: string) {
    const m = uuid(mandant, 'mandant');
    return this.db.alsBenutzer(b, async (c) =>
      (await c.query(`${LIZENZEN} where l.mandant_id = $1 order by l.gueltig_bis nulls last, l.bezeichnung`, [m])).rows);
  }

  @Bereich('studio')
  @Post('lizenzen')
  lizenzAnlegen(@BenutzerId() b: string, @Body() body: unknown) {
    const m = uuid(felder(body, ['mandant_id'], ['mandant_id']).mandant_id, 'mandant_id');
    const w = lizenzFelder(body);
    if (!w.bezeichnung) throw new BadRequestException('Bitte eine Bezeichnung angeben.');
    const spalten = ['mandant_id', ...Object.keys(w)];
    return this.db.alsBenutzer(b, async (c) => {
      const { rows } = await c.query(
        `insert into app.lizenz (${spalten.join(', ')}) values (${spalten.map((_, i) => `$${i + 1}`).join(', ')}) returning id`,
        [m, ...Object.values(w)]);
      return (await c.query(`${LIZENZEN} where l.id = $1`, [rows[0].id])).rows[0];
    });
  }

  /** Dokument zur Lizenz (z. B. Lizenzvertrag aus pixx.io) ansehen oder herunterladen. */
  @Get('lizenzen/:id/datei')
  async lizenzDatei(@BenutzerId() b: string, @Param('id') idRoh: string, @Res() res: Response) {
    const id = uuid(idRoh);
    const d = await this.db.alsBenutzer(b, async (c) => {
      const { rows } = await c.query('select datei_name, datei_mime, datei_sha256 from app.lizenz where id = $1', [id]);
      if (!rows[0]?.datei_sha256) throw new NotFoundException('Zu dieser Lizenz gibt es kein Dokument.');
      return rows[0];
    });
    const art = anzeigbar(d.datei_mime) ? 'inline' : 'attachment';
    mediumSenden(res, { datei_name: d.datei_name, mime_typ: d.datei_mime, sha256: d.datei_sha256, inhalt: null }, {
      'Content-Disposition': `${art}; filename*=UTF-8''${encodeURIComponent(d.datei_name)}`,
      'Cache-Control': 'private, max-age=300',
      ...(d.datei_mime !== 'application/pdf' ? { 'Content-Security-Policy': "default-src 'none'; img-src 'self'; sandbox" } : {}),
    });
  }

  @Patch('lizenzen/:id')
  lizenzAendern(@BenutzerId() b: string, @Param('id') idRoh: string, @Body() body: unknown) {
    const id = uuid(idRoh);
    const w = lizenzFelder(body);
    if ('bezeichnung' in w && !w.bezeichnung) throw new BadRequestException('Bitte eine Bezeichnung angeben.');
    if (!Object.keys(w).length) throw new BadRequestException('Nichts zu ändern.');
    const { sql, params } = setzen(w, 2);
    return this.db.alsBenutzer(b, async (c) => {
      const r = await c.query(`update app.lizenz set ${sql} where id = $1`, [id, ...params]);
      if (!r.rowCount) await nichtsGetroffen(c, 'lizenz', id);
      return (await c.query(`${LIZENZEN} where l.id = $1`, [id])).rows[0];
    });
  }

  @Delete('lizenzen/:id')
  @HttpCode(204)
  async lizenzLoeschen(@BenutzerId() b: string, @Param('id') idRoh: string) {
    const id = uuid(idRoh);
    await this.db.alsBenutzer(b, async (c) => {
      const r = await c.query('delete from app.lizenz where id = $1', [id]);
      if (!r.rowCount) await nichtsGetroffen(c, 'lizenz', id);
    });
  }

  // ---------------------------------------------------------------- API-Schlüssel (Mandantenleiter, Administratoren)

  @Get('mandanten/:id/api-schluessel')
  schluessel(@BenutzerId() b: string, @Param('id') idRoh: string) {
    const m = uuid(idRoh, 'mandant');
    return this.db.alsBenutzer(b, async (c) => {
      const darf = (await c.query('select app.darf_loeschen($1) as ok', [m])).rows[0].ok;
      if (!darf) throw new NotFoundException('Nur Mandantenleiter und Administratoren verwalten die Schnittstelle.');
      return (await c.query(`${SCHLUESSEL} where s.mandant_id = $1 order by s.widerrufen_am nulls first, s.erstellt_am desc`, [m])).rows;
    });
  }

  /** Neuer Schlüssel. Der Klartext steht nur in dieser Antwort und wird nirgends gespeichert. */
  @Post('mandanten/:id/api-schluessel')
  schluesselAnlegen(@BenutzerId() b: string, @Param('id') idRoh: string, @Body() body: unknown) {
    const m = uuid(idRoh, 'mandant');
    const { bezeichnung } = felder(body, ['bezeichnung'], ['bezeichnung']);
    const klar = 'upl_' + randomBytes(24).toString('base64url');
    return this.db.alsBenutzer(b, async (c) => {
      const { rows } = await c.query(
        'insert into app.api_schluessel (mandant_id, bezeichnung, anfang, hash) values ($1, $2, $3, $4) returning id',
        [m, String(bezeichnung).slice(0, 100), klar.slice(0, 10), sha256(klar)]);
      const s = (await c.query(`${SCHLUESSEL} where s.id = $1`, [rows[0].id])).rows[0];
      return { ...s, schluessel: klar };
    });
  }

  @Post('mandanten/:id/api-schluessel/:sid/widerrufen')
  @HttpCode(200)
  schluesselWiderrufen(@BenutzerId() b: string, @Param('id') idRoh: string, @Param('sid') sRoh: string) {
    const m = uuid(idRoh, 'mandant');
    const s = uuid(sRoh);
    return this.db.alsBenutzer(b, async (c) => {
      const r = await c.query(
        `update app.api_schluessel set widerrufen_am = now(), widerrufen_von = $3
         where id = $1 and mandant_id = $2 and widerrufen_am is null`, [s, m, b]);
      if (!r.rowCount) throw new NotFoundException('Schlüssel nicht gefunden oder schon widerrufen.');
      return (await c.query(`${SCHLUESSEL} where s.id = $1`, [s])).rows[0];
    });
  }
}
