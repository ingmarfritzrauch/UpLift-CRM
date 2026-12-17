import { BadRequestException, Body, Controller, Delete, ForbiddenException, Get, HttpCode, NotFoundException, Param, Patch, Post, Put, Query, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import { randomBytes } from 'node:crypto';
import type { PoolClient } from 'pg';
import { AuthGuard, BenutzerId } from './auth';
import { Bereich } from './bereich';
import { DbService } from './db.service';
import { felder, setzen, uuid } from './eingabe';
import { nichtsGetroffen } from './firmen.controller';
import { sha256 } from './schnittstelle.controller';
import { MEDIUM_TYPEN, liste } from './studio.controller';

/**
 * Interne Verwaltung des Portals für Externe: Konten von Lieferanten, Fotografen, Agenturen und Shop-Kunden
 * freigeben oder sperren, Konten selbst anlegen (mit Einladungslink), unsere Nutzungslizenz für den Shop pflegen
 * und nachsehen, wer was mit welcher Lizenz heruntergeladen hat.
 */

const ROLLEN = ['lieferant', 'fotograf', 'agentur', 'kunde', 'partner'];
const STATUS = ['beantragt', 'freigegeben', 'gesperrt', 'abgelehnt'];
const EINLADUNG_TAGE = 7;

const KONTEN = `
  select k.id, k.mandant_id, k.rolle, k.name, k.firma, k.email, k.telefon, k.nachricht, k.status, k.herkunft, k.lizenz_id,
         l.bezeichnung as lizenz, k.notiz, k.einladung_bis, k.zuletzt_angemeldet, k.freigegeben_am, fv.name as freigegeben_von_name,
         k.erstellt_am, (select count(*)::int from app.medium m where m.extern_konto_id = k.id) as uploads,
         (select count(*)::int from app.medium m where m.extern_konto_id = k.id and m.pruefung = 'offen') as offen,
         (select count(*)::int from app.shop_download d where d.konto_id = k.id) as downloads,
         k.totp_aktiv, k.totp_seit, app.portal_zwei_faktor_pflicht(k.id) as zwei_faktor_pflicht,
         app.darf_schreiben(k.mandant_id) as bearbeiten
  from app.extern_konto k
  left join app.lizenz l on l.id = k.lizenz_id
  left join app.benutzer fv on fv.id = k.freigegeben_von`;

function kontoFelder(body: unknown) {
  const w: Record<string, unknown> = felder(body, ['rolle', 'name', 'firma', 'email', 'telefon', 'status', 'lizenz_id', 'notiz']);
  if ('rolle' in w && !ROLLEN.includes(String(w.rolle))) throw new BadRequestException('rolle ist ungültig.');
  if ('status' in w && !STATUS.includes(String(w.status))) throw new BadRequestException('status ist ungültig.');
  if ('name' in w && !w.name) throw new BadRequestException('Bitte einen Namen angeben.');
  if ('email' in w) {
    const e = String(w.email ?? '').toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e)) throw new BadRequestException('Bitte eine gültige E-Mail-Adresse angeben.');
    w.email = e;
  }
  if (w.lizenz_id != null) w.lizenz_id = uuid(w.lizenz_id, 'lizenz_id');
  return w;
}

async function konto(c: PoolClient, id: string) {
  const { rows } = await c.query(`${KONTEN} where k.id = $1`, [id]);
  if (!rows[0]) throw new NotFoundException('Konto nicht gefunden.');
  return rows[0];
}

/** Neuer Einladungslink (auch zum Zurücksetzen des Passworts). Der Klartext steht nur in der Antwort. */
export async function einladen(c: PoolClient, id: string) {
  const token = randomBytes(32).toString('base64url');
  const r = await c.query(
    `update app.extern_konto set einladung_hash = $2, einladung_bis = now() + make_interval(days => $3)
     where id = $1 and status = 'freigegeben' returning (select kurz from app.mandant where id = mandant_id) as kurz`,
    [id, sha256(token), EINLADUNG_TAGE]);
  if (!r.rows[0]) return null;
  return `/portal/${String(r.rows[0].kurz).toLowerCase()}?einladung=${token}`;
}

@Controller('api/extern')
@UseGuards(AuthGuard)
export class ExternController {
  constructor(private readonly db: DbService) {}

  @Bereich('einstellungen')
  @Get('konten')
  konten(@BenutzerId() b: string, @Query('mandant') mandant?: string) {
    const m = uuid(mandant, 'mandant');
    return this.db.alsBenutzer(b, async (c) =>
      (await c.query(`${KONTEN} where k.mandant_id = $1
        order by array_position(array['beantragt', 'freigegeben', 'gesperrt', 'abgelehnt'], k.status), k.erstellt_am desc`, [m])).rows);
  }

  /** Intern angelegtes Konto: gleich freigegeben, mit Einladungslink zum Setzen des Passworts (7 Tage gültig). */
  @Bereich('einstellungen')
  @Post('konten')
  anlegen(@BenutzerId() b: string, @Body() body: unknown) {
    const m = uuid(felder(body, ['mandant_id'], ['mandant_id']).mandant_id, 'mandant_id');
    const w = kontoFelder(body);
    if (!w.name || !w.email || !w.rolle) throw new BadRequestException('Bitte Rolle, Name und E-Mail angeben.');
    w.status = 'freigegeben';
    const spalten = ['mandant_id', 'herkunft', ...Object.keys(w)];
    return this.db.alsBenutzer(b, async (c) => {
      const { rows } = await c.query(
        `insert into app.extern_konto (${spalten.join(', ')}) values (${spalten.map((_, i) => `$${i + 1}`).join(', ')}) returning id`,
        [m, 'intern', ...Object.values(w)]);
      const link = await einladen(c, rows[0].id);
      return { ...(await konto(c, rows[0].id)), einladung_link: link };
    });
  }

  /**
   * Freigeben, sperren, ablehnen oder Angaben ändern. Beim Sperren oder Ablehnen enden offene Sitzungen sofort.
   * Beim Freigeben eines Kontos, das die Authenticator-App braucht, kommt der Einladungslink zum Einrichten mit.
   */
  @Patch('konten/:id')
  aendern(@BenutzerId() b: string, @Param('id') idRoh: string, @Body() body: unknown) {
    const id = uuid(idRoh);
    const w = kontoFelder(body);
    if (!Object.keys(w).length) throw new BadRequestException('Nichts zu ändern.');
    if (w.status === 'freigegeben') Object.assign(w, { fehlversuche: 0, gesperrt_bis: null });
    const { sql, params } = setzen(w, 2);
    return this.db.alsBenutzer(b, async (c) => {
      const r = await c.query(`update app.extern_konto set ${sql} where id = $1`, [id, ...params]);
      if (!r.rowCount) await nichtsGetroffen(c, 'extern_konto', id);
      const k = await konto(c, id);
      // Freigegeben, aber Authenticator-App fehlt (z. B. selbst registrierter Fotograf): gleich den Link zum Einrichten mitgeben.
      if (w.status === 'freigegeben' && k.zwei_faktor_pflicht && !k.totp_aktiv) return { ...k, einladung_link: await einladen(c, id) };
      return k;
    });
  }

  @Post('konten/:id/einladung')
  @HttpCode(200)
  einladung(@BenutzerId() b: string, @Param('id') idRoh: string) {
    const id = uuid(idRoh);
    return this.db.alsBenutzer(b, async (c) => {
      const link = await einladen(c, id);
      if (!link) {
        await konto(c, id);
        throw new BadRequestException('Einladungslinks gibt es nur für freigegebene Konten, in deren Mandant man schreiben darf.');
      }
      return { ...(await konto(c, id)), einladung_link: link };
    });
  }

  /**
   * Zwei-Faktor zurücksetzen (z. B. neues Handy): Passwort, App-Kopplung und Sitzungen gelten nicht mehr.
   * Antwort mit neuem Einladungslink, über den die Person Passwort und App neu einrichtet.
   */
  @Post('konten/:id/zwei-faktor-zuruecksetzen')
  @HttpCode(200)
  zweiFaktorZuruecksetzen(@BenutzerId() b: string, @Param('id') idRoh: string) {
    const id = uuid(idRoh);
    return this.db.alsBenutzer(b, async (c) => {
      try {
        await c.query('select app.extern_zwei_faktor_zuruecksetzen($1)', [id]);
      } catch (e) {
        const code = (e as { code?: string }).code;
        if (code === 'P0002') throw new NotFoundException('Konto nicht gefunden.');
        if (code === '42501') throw new ForbiddenException('Keine Berechtigung.');
        throw e;
      }
      const link = await einladen(c, id);
      return { ...(await konto(c, id)), einladung_link: link };
    });
  }

  @Delete('konten/:id')
  @HttpCode(204)
  async loeschen(@BenutzerId() b: string, @Param('id') idRoh: string) {
    const id = uuid(idRoh);
    await this.db.alsBenutzer(b, async (c) => {
      const r = await c.query('delete from app.extern_konto where id = $1', [id]);
      if (!r.rowCount) await nichtsGetroffen(c, 'extern_konto', id);
    });
  }

  // ---------------------------------------------------------------- Nutzungslizenz für den Shop

  /** Aktuelle Fassung und alle früheren (für den Nachweis, was ein Kunde bestätigt hat). */
  @Get('nutzungslizenz')
  nutzungslizenz(@BenutzerId() b: string, @Query('mandant') mandant?: string) {
    const m = uuid(mandant, 'mandant');
    return this.db.alsBenutzer(b, async (c) => {
      const { rows } = await c.query(
        `select n.id, n.version, n.titel, n.text, n.erstellt_am, ev.name as erstellt_von_name,
                (select count(*)::int from app.shop_download d where d.nutzungslizenz_id = n.id) as bestaetigungen
         from app.nutzungslizenz n left join app.benutzer ev on ev.id = n.erstellt_von
         where n.mandant_id = $1 order by n.version desc`, [m]);
      const darf = (await c.query('select app.darf_loeschen($1) as ok', [m])).rows[0].ok;
      return { aktuell: rows[0] ?? null, fassungen: rows, bearbeiten: darf };
    });
  }

  /** Neue Fassung (Mandantenleiter, Administratoren). Kunden müssen danach neu bestätigen. */
  @Bereich('einstellungen')
  @Post('nutzungslizenz')
  nutzungslizenzNeu(@BenutzerId() b: string, @Body() body: unknown) {
    const w = felder(body, ['mandant_id', 'titel', 'text'], ['mandant_id', 'titel', 'text']);
    const m = uuid(w.mandant_id, 'mandant_id');
    return this.db.alsBenutzer(b, async (c) => {
      const { rows } = await c.query(
        'insert into app.nutzungslizenz (mandant_id, version, titel, text) values ($1, 0, $2, $3) returning id, version, titel, text, erstellt_am',
        [m, String(w.titel).slice(0, 200), String(w.text)]);
      return rows[0];
    });
  }

  // ---------------------------------------------------------------- Shop-Downloads

  @Get('downloads')
  downloads(@BenutzerId() b: string, @Query('mandant') mandant?: string) {
    const m = uuid(mandant, 'mandant');
    return this.db.alsBenutzer(b, async (c) =>
      (await c.query(
        `select d.id, d.medium_id, d.medium_titel, d.konto_id, k.name as konto_name, k.firma as konto_firma, k.email as konto_email,
                n.version as nutzungslizenz_version, d.medienlizenzen, d.zweck, d.bestaetigt_am, d.heruntergeladen_am, d.downloads
         from app.shop_download d
         join app.extern_konto k on k.id = d.konto_id
         join app.nutzungslizenz n on n.id = d.nutzungslizenz_id
         where d.mandant_id = $1 order by d.bestaetigt_am desc limit 500`, [m])).rows);
  }

  // ---------------------------------------------------------------- Shop: Aussehen, Kollektionen, Einbindung (Einstellungen)

  /** Einstellungen des Shops eines Mandanten (ohne Bilddaten) und seine Kollektionen. */
  @Get('shop')
  shop(@BenutzerId() b: string, @Query('mandant') mandant?: string) {
    const m = uuid(mandant, 'mandant');
    return this.db.alsBenutzer(b, async (c) => {
      const mm = (await c.query('select id, name, kurz, farbe from app.mandant where id = $1', [m])).rows[0];
      if (!mm) throw new NotFoundException('Mandant nicht gefunden.');
      const e = await shopLaden(c, m);
      const kollektionen = (await c.query(
        'select id, name, beschreibung, schlagwort, reihenfolge from app.shop_kollektion where mandant_id = $1 order by reihenfolge, name', [m])).rows;
      const darf = (await c.query('select app.darf_loeschen($1) as ok', [m])).rows[0].ok;
      return {
        mandant: mm, bearbeiten: darf, kollektionen,
        einstellung: e ?? { aktiv: true, gaeste: false, titel: null, einleitung: null, farbe: null, domains: [], logo: false, hintergrund: false },
        portal_pfad: `/portal/${String(mm.kurz).toLowerCase()}`,
      };
    });
  }

  /** Aussehen und Zugang speichern (Mandantenleiter, Administratoren). */
  @Bereich('einstellungen')
  @Put('shop')
  shopSpeichern(@BenutzerId() b: string, @Body() body: unknown) {
    const roh = felder(body, ['mandant_id', 'aktiv', 'gaeste', 'titel', 'einleitung', 'farbe'], ['mandant_id']);
    const m = uuid(roh.mandant_id, 'mandant_id');
    const w: Record<string, unknown> = {};
    for (const f of ['aktiv', 'gaeste', 'titel', 'einleitung', 'farbe']) if (f in roh) w[f] = roh[f];
    for (const f of ['aktiv', 'gaeste']) if (f in w && typeof w[f] !== 'boolean') throw new BadRequestException(`${f} muss wahr oder falsch sein.`);
    if (w.farbe != null && !/^#[0-9a-fA-F]{6}$/.test(String(w.farbe))) throw new BadRequestException('farbe muss wie #1d2bd8 aussehen.');
    const bd = body as Record<string, unknown>;
    if ('domains' in bd) {
      const d = liste(bd.domains, 'domains').map((x) => x.replace(/\/+$/, ''));
      for (const x of d) if (!/^https:\/\/[a-z0-9.-]+(:\d+)?$/i.test(x)) throw new BadRequestException(`Website „${x}“ muss wie https://www.beispiel.de aussehen.`);
      w.domains = d.slice(0, 20);
    }
    const spalten = Object.keys(w);
    return this.db.alsBenutzer(b, async (c) => {
      const darf = (await c.query('select app.darf_loeschen($1) as ok', [m])).rows[0].ok;
      if (!darf) throw new NotFoundException('Nur Mandantenleiter und Administratoren verwalten den Shop.');
      await c.query(
        `insert into app.shop_einstellung (mandant_id${spalten.map((x) => ', ' + x).join('')}) values ($1${spalten.map((_, i) => `, $${i + 2}`).join('')})
         on conflict (mandant_id) do update set ${spalten.length ? spalten.map((x) => `${x} = excluded.${x}`).join(', ') : 'mandant_id = excluded.mandant_id'}`,
        [m, ...Object.values(w)]);
      return shopLaden(c, m);
    });
  }

  /** Logo (höchstens 1 MB) oder Titelbild (höchstens 5 MB) hochladen: PNG, JPEG oder WebP als Anfragekörper. */
  @Post('shop/:mandant/bild/:art')
  @HttpCode(200)
  bildHochladen(@BenutzerId() b: string, @Param('mandant') mRoh: string, @Param('art') art: string, @Req() req: Request) {
    const m = uuid(mRoh, 'mandant');
    if (art !== 'logo' && art !== 'hintergrund') throw new NotFoundException('Nicht gefunden.');
    const typ = String(req.header('content-type') ?? '').split(';')[0].trim().toLowerCase();
    const inhalt = req.body;
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(typ) || !Buffer.isBuffer(inhalt) || !MEDIUM_TYPEN[typ](inhalt)) {
      throw new BadRequestException('Bitte ein Bild (PNG, JPEG oder WebP) hochladen.');
    }
    const max = art === 'logo' ? 1 : 5;
    if (inhalt.length > max * 1024 * 1024) throw new BadRequestException(`Das Bild ist größer als ${max} MB.`);
    return this.db.alsBenutzer(b, async (c) => {
      const darf = (await c.query('select app.darf_loeschen($1) as ok', [m])).rows[0].ok;
      if (!darf) throw new NotFoundException('Nur Mandantenleiter und Administratoren verwalten den Shop.');
      await c.query(
        `insert into app.shop_einstellung (mandant_id, ${art}, ${art}_mime) values ($1, $2, $3)
         on conflict (mandant_id) do update set ${art} = excluded.${art}, ${art}_mime = excluded.${art}_mime`, [m, inhalt, typ]);
      return shopLaden(c, m);
    });
  }

  @Post('shop/:mandant/bild/:art/entfernen')
  @HttpCode(200)
  bildEntfernen(@BenutzerId() b: string, @Param('mandant') mRoh: string, @Param('art') art: string) {
    const m = uuid(mRoh, 'mandant');
    if (art !== 'logo' && art !== 'hintergrund') throw new NotFoundException('Nicht gefunden.');
    return this.db.alsBenutzer(b, async (c) => {
      const r = await c.query(`update app.shop_einstellung set ${art} = null, ${art}_mime = null where mandant_id = $1`, [m]);
      if (!r.rowCount) throw new NotFoundException('Nicht gefunden oder keine Berechtigung.');
      return shopLaden(c, m);
    });
  }

  @Bereich('einstellungen')
  @Post('kollektionen')
  kollektionNeu(@BenutzerId() b: string, @Body() body: unknown) {
    const w = felder(body, ['mandant_id', 'name', 'beschreibung', 'schlagwort', 'reihenfolge'], ['mandant_id', 'name', 'schlagwort']);
    const m = uuid(w.mandant_id, 'mandant_id');
    return this.db.alsBenutzer(b, async (c) => (await c.query(
      `insert into app.shop_kollektion (mandant_id, name, beschreibung, schlagwort, reihenfolge) values ($1, $2, $3, $4, $5)
       returning id, name, beschreibung, schlagwort, reihenfolge`,
      [m, w.name, w.beschreibung ?? null, w.schlagwort, Number(w.reihenfolge ?? 0) || 0])).rows[0]);
  }

  @Patch('kollektionen/:id')
  kollektionAendern(@BenutzerId() b: string, @Param('id') idRoh: string, @Body() body: unknown) {
    const id = uuid(idRoh);
    const w: Record<string, unknown> = felder(body, ['name', 'beschreibung', 'schlagwort', 'reihenfolge']);
    if (!Object.keys(w).length) throw new BadRequestException('Nichts zu ändern.');
    if ('reihenfolge' in w) w.reihenfolge = Number(w.reihenfolge) || 0;
    const { sql, params } = setzen(w, 2);
    return this.db.alsBenutzer(b, async (c) => {
      const r = await c.query(`update app.shop_kollektion set ${sql} where id = $1 returning id, name, beschreibung, schlagwort, reihenfolge`, [id, ...params]);
      if (!r.rowCount) await nichtsGetroffen(c, 'shop_kollektion', id);
      return r.rows[0];
    });
  }

  @Delete('kollektionen/:id')
  @HttpCode(204)
  async kollektionLoeschen(@BenutzerId() b: string, @Param('id') idRoh: string) {
    const id = uuid(idRoh);
    await this.db.alsBenutzer(b, async (c) => {
      const r = await c.query('delete from app.shop_kollektion where id = $1', [id]);
      if (!r.rowCount) await nichtsGetroffen(c, 'shop_kollektion', id);
    });
  }
}

async function shopLaden(c: PoolClient, m: string) {
  return (await c.query(
    `select aktiv, gaeste, titel, einleitung, farbe, domains, logo is not null as logo, hintergrund is not null as hintergrund, geaendert_am
     from app.shop_einstellung where mandant_id = $1`, [m])).rows[0] ?? null;
}
