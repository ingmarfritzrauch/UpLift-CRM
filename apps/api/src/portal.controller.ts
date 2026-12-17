import {
  BadRequestException, Body, CanActivate, ConflictException, Controller, Delete, ExecutionContext, ForbiddenException, Get, HttpCode,
  HttpException, Injectable, NotFoundException, Param, Patch, Post, Query, Req, Res, UnauthorizedException, UseGuards,
  createParamDecorator, HttpStatus,
} from '@nestjs/common';
import { createHash, randomBytes, scrypt as scryptCb, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import type { Request, Response } from 'express';
import { dateiname } from './belege.controller';
import { DbService } from './db.service';
import { felder, uuid } from './eingabe';
import { sha256 } from './schnittstelle.controller';
import { MEDIUM_MAX, liste } from './studio.controller';
import { zipErstellen } from './zip';
import { ablageLesen, mediumSenden, mediumTyp } from './dateiablage';
import * as QRCode from 'qrcode';
import { neuesGeheimnis, otpauthLink, pruefen } from './totp';

/**
 * Portal für Externe (Version 1):
 *   Lieferanten, Fotografen und Agenturen laden Medien mit Schlagwörtern ins Studio hoch,
 *   Kunden laden im Shop freigegebene Medien herunter, nachdem sie die Nutzungslizenz bestätigt haben.
 * Externe melden sich mit E-Mail und Passwort an (Sitzung im Cookie upl_portal, nur für /api/portal).
 * Wer mehr als den Shop sieht (Lieferanten, Fotografen, Agenturen, Partner, zu Verkäufen/Projekten Eingeladene),
 * braucht zusätzlich einen Code aus einer Authenticator-App. Die App wird nur über den persönlichen Einladungslink gekoppelt.
 * Sie sind keine CRM-Benutzer; die Datenbank erreichen sie nur über die Funktionen app.portal_*.
 */

const scrypt = promisify(scryptCb) as (pw: string, salt: Buffer, len: number, opt: object) => Promise<Buffer>;
const SCRYPT = { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
export const MIN_PASSWORT_EXTERN = 10;
const SITZUNG_STUNDEN = 12;
const COOKIE = 'upl_portal';

export async function passwortHash(pw: string): Promise<string> {
  const salt = randomBytes(16);
  const h = await scrypt(pw, salt, 32, SCRYPT);
  return `scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${salt.toString('base64url')}$${h.toString('base64url')}`;
}

export async function passwortPruefen(pw: string, gespeichert: string | null): Promise<boolean> {
  // Ohne gespeichertes Passwort trotzdem rechnen, damit die Antwortzeit nichts verrät.
  const teile = (gespeichert ?? '').split('$');
  const ok = teile.length === 6 && teile[0] === 'scrypt';
  const salt = ok ? Buffer.from(teile[4], 'base64url') : randomBytes(16);
  const soll = ok ? Buffer.from(teile[5], 'base64url') : randomBytes(32);
  const ist = await scrypt(pw, salt, soll.length, ok ? { N: Number(teile[1]), r: Number(teile[2]), p: Number(teile[3]), maxmem: SCRYPT.maxmem } : SCRYPT);
  return ok && timingSafeEqual(ist, soll);
}

function passwortRegeln(pw: unknown): string {
  if (typeof pw !== 'string' || pw.length < MIN_PASSWORT_EXTERN || pw.length > 200) {
    throw new BadRequestException(`Das Passwort muss mindestens ${MIN_PASSWORT_EXTERN} Zeichen lang sein.`);
  }
  return pw;
}

/** Einfache Bremse gegen Durchprobieren: höchstens 20 Versuche je IP und Zweck in 10 Minuten. */
const versuche = new Map<string, number[]>();
export function bremse(req: Request, zweck: string, max = 20) {
  const k = `${zweck}:${req.ip}`;
  const jetzt = Date.now();
  const zeiten = (versuche.get(k) ?? []).filter((t) => t > jetzt - 10 * 60_000);
  if (zeiten.length >= max) throw new HttpException('Zu viele Versuche. Bitte in einigen Minuten erneut versuchen.', HttpStatus.TOO_MANY_REQUESTS);
  zeiten.push(jetzt);
  versuche.set(k, zeiten);
  if (versuche.size > 10_000) versuche.clear();
}

function cookieWert(req: Request): string | null {
  for (const teil of (req.header('cookie') ?? '').split(';')) {
    const [k, ...v] = teil.trim().split('=');
    if (k === COOKIE) return v.join('=') || null;
  }
  return null;
}

function cookieSetzen(res: Response, wert: string, sekunden: number) {
  // Im Betrieb SameSite=None, damit die Anmeldung auch im eingebetteten Shop (iframe auf der eigenen Website) hält.
  // Schutz gegen fremde Seiten bleibt der Pflichtkopf X-Portal (ohne CORS-Freigabe kann keine fremde Seite ihn setzen).
  const art = process.env.NODE_ENV === 'production' ? 'SameSite=None; Secure' : 'SameSite=Lax';
  res.setHeader('Set-Cookie', `${COOKIE}=${wert}; Path=/api/portal; HttpOnly; ${art}; Max-Age=${sekunden}`);
}

/** Fehler aus den portal_*-Funktionen als HTTP-Antwort. */
function dbFehler(e: unknown): never {
  if (e instanceof HttpException) throw e;
  const code = (e as { code?: string })?.code;
  const msg = (e as Error)?.message;
  if (code === '42501') throw new ForbiddenException(msg);
  if (code === 'P0002') throw new NotFoundException(msg);
  if (code === '40001') throw new ConflictException(msg);
  if (code === '22023') throw new BadRequestException(msg);
  if (code === '23505') throw new ConflictException(msg?.startsWith('Diese Datei') ? msg : 'Diese Angaben gibt es schon.');
  throw e;
}

export type PortalKonto = {
  konto_id: string; mandant_id: string; rolle: string; name: string; firma: string | null; email: string;
  mandant_name: string; mandant_kurz: string; lizenz: string | null;
};
type PortalAnfrage = Request & { portalKonto?: PortalKonto };

@Injectable()
export class PortalGuard implements CanActivate {
  constructor(private readonly db: DbService) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest<PortalAnfrage>();
    // Schutz gegen fremde Seiten: Schreibende Anfragen brauchen den Kopf X-Portal (erzwingt bei fremden Seiten eine CORS-Vorabfrage).
    if (req.method !== 'GET' && req.method !== 'HEAD' && req.header('x-portal') !== '1') throw new ForbiddenException('Kopf X-Portal fehlt.');
    const token = cookieWert(req);
    if (!token || !/^[A-Za-z0-9_-]{30,100}$/.test(token)) throw new UnauthorizedException('Bitte anmelden.');
    const { rows } = await this.db.system('select * from app.portal_sitzung($1)', [sha256(token)]);
    if (!rows[0]) throw new UnauthorizedException('Sitzung abgelaufen. Bitte neu anmelden.');
    req.portalKonto = rows[0];
    return true;
  }
}

export const Konto = createParamDecorator(
  (_: unknown, ctx: ExecutionContext) => ctx.switchToHttp().getRequest<PortalAnfrage>().portalKonto!,
);

const ROLLEN = ['lieferant', 'fotograf', 'agentur', 'kunde', 'partner'];
const BEITRAG_ARTEN = ['einkaufspreis', 'nachricht'];

function kopfText(req: Request, name: string, max = 2000): string | null {
  const roh = req.header(name);
  if (roh == null) return null;
  let t: string;
  try { t = decodeURIComponent(roh); } catch { throw new BadRequestException(`Kopf ${name} ist ungültig.`); }
  t = t.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').trim();
  if (t.length > max) throw new BadRequestException(`Kopf ${name} ist zu lang.`);
  return t || null;
}

function dateiSenden(res: Response, d: { datei_name: string; mime_typ: string; inhalt: Buffer }, art: 'inline' | 'attachment') {
  res.setHeader('Content-Type', d.mime_typ);
  res.setHeader('Content-Disposition', `${art}; filename*=UTF-8''${encodeURIComponent(d.datei_name)}`);
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
  res.send(d.inhalt);
}

/** Öffentlicher Teil: Mandant anzeigen, registrieren, anmelden, Einladung einlösen. */
@Controller('api/portal')
export class PortalOeffentlichController {
  constructor(private readonly db: DbService) {}

  @Get('mandant/:kurz')
  async mandant(@Param('kurz') kurz: string) {
    if (!/^[A-Za-z0-9]{1,10}$/.test(kurz)) throw new NotFoundException('Portal nicht gefunden.');
    const { rows } = await this.db.system('select * from app.portal_mandant($1)', [kurz]);
    if (!rows[0]) throw new NotFoundException('Portal nicht gefunden.');
    const a = (await this.db.system('select * from app.portal_aussehen($1)', [rows[0].id])).rows[0];
    const k = rows[0].kurz.toLowerCase();
    return { name: rows[0].name, kurz: rows[0].kurz, farbe: a.farbe ?? rows[0].farbe, titel: a.titel ?? `Medien-Shop ${rows[0].name}`,
      portal: `Portal ${rows[0].name}`,
      einleitung: a.einleitung, logo: a.logo ? `/api/portal/bild/${k}/logo` : null,
      hintergrund: a.hintergrund ? `/api/portal/bild/${k}/hintergrund` : null, shop_offen: a.aktiv, gaeste: a.aktiv && a.gaeste };
  }

  /** Logo oder Titelbild des Shops. */
  @Get('bild/:kurz/:art')
  async bild(@Param('kurz') kurz: string, @Param('art') art: string, @Res() res: Response) {
    if (!/^[A-Za-z0-9]{1,10}$/.test(kurz) || !['logo', 'hintergrund'].includes(art)) throw new NotFoundException('Nicht gefunden.');
    const { rows } = await this.db.system('select b.* from app.portal_mandant($1) m, app.portal_bild(m.id, $2) b', [kurz, art]);
    if (!rows[0]) throw new NotFoundException('Kein Bild.');
    res.setHeader('Content-Type', rows[0].mime);
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    res.send(rows[0].inhalt);
  }

  /** Stöbern ohne Anmeldung, wenn der Mandant Gäste zulässt. Herunterladen geht nur angemeldet. */
  @Get('gast/:kurz/shop')
  async gastShop(@Param('kurz') kurz: string, @Query('q') q?: string) {
    const m = await this.mandantId(kurz);
    const a = (await this.db.system('select * from app.portal_aussehen($1)', [m])).rows[0];
    if (!a.aktiv || !a.gaeste) throw new UnauthorizedException('Bitte anmelden.');
    const such = (q ?? '').trim().toLowerCase().split(/\s+/).filter(Boolean).slice(0, 8);
    const [medien, kollektionen] = await Promise.all([
      this.db.system('select * from app.portal_gast_shop($1, $2)', [m, such]),
      this.db.system('select * from app.portal_kollektionen($1)', [m]),
    ]);
    return { geschlossen: false, gast: true, medien: medien.rows, kollektionen: kollektionen.rows, nutzungslizenz: null };
  }

  @Get('gast/:kurz/vorschau/:id')
  async gastVorschau(@Param('kurz') kurz: string, @Param('id') idRoh: string, @Res() res: Response) {
    const m = await this.mandantId(kurz);
    const { rows } = await this.db.system('select * from app.portal_gast_vorschau($1, $2)', [m, uuid(idRoh)]);
    if (!rows[0]?.inhalt) throw new NotFoundException('Keine Vorschau.');
    dateiSenden(res, { ...rows[0], datei_name: 'vorschau' }, 'inline');
  }

  private async mandantId(kurz: unknown): Promise<string> {
    if (typeof kurz !== 'string' || !/^[A-Za-z0-9]{1,10}$/.test(kurz)) throw new BadRequestException('mandant fehlt.');
    const { rows } = await this.db.system('select id from app.portal_mandant($1)', [kurz]);
    if (!rows[0]) throw new NotFoundException('Portal nicht gefunden.');
    return rows[0].id;
  }

  /**
   * Registrierung als Lieferant, Fotograf, Agentur oder Kunde. Das Konto ist „beantragt“, bis wir es freigeben.
   * Gibt es die E-Mail schon, lautet die Antwort gleich (verrät nicht, wer registriert ist).
   */
  @Post('registrieren')
  @HttpCode(202)
  async registrieren(@Req() req: Request, @Body() body: unknown) {
    bremse(req, 'registrieren', 10);
    const w = felder(body, ['mandant', 'rolle', 'name', 'firma', 'email', 'telefon', 'nachricht', 'passwort', 'datenschutz'],
      ['mandant', 'rolle', 'name', 'email', 'passwort']);
    if (!ROLLEN.includes(String(w.rolle))) throw new BadRequestException('rolle ist ungültig.');
    if (w.datenschutz !== true) throw new BadRequestException('Bitte die Datenschutzhinweise bestätigen.');
    const email = String(w.email).toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || email.length > 200) throw new BadRequestException('Bitte eine gültige E-Mail-Adresse angeben.');
    const pw = passwortRegeln((body as Record<string, unknown>).passwort);
    const m = await this.mandantId(w.mandant);
    const kurz = (s: unknown, n: number) => (s == null ? null : String(s).slice(0, n));
    await this.db.system('select app.portal_registrieren($1, $2, $3, $4, $5, $6, $7, $8)',
      [m, w.rolle, kurz(w.name, 200), kurz(w.firma, 200), email, kurz(w.telefon, 50), kurz(w.nachricht, 2000), await passwortHash(pw)]);
    return { ok: true, nachricht: 'Danke! Wir prüfen die Anfrage und schalten den Zugang frei. Danach kann man sich anmelden.' };
  }

  @Post('anmelden')
  @HttpCode(200)
  async anmelden(@Req() req: Request, @Res({ passthrough: true }) res: Response, @Body() body: unknown) {
    bremse(req, 'anmelden');
    const w = felder(body, ['mandant', 'email', 'passwort'], ['mandant', 'email', 'passwort']);
    const m = await this.mandantId(w.mandant);
    const pw = String((body as Record<string, unknown>).passwort);
    const { rows } = await this.db.system('select * from app.portal_konto_per_email($1, $2)', [m, String(w.email)]);
    const k = rows[0];
    const stimmt = await passwortPruefen(pw, k?.passwort_hash ?? null);
    const falsch = new UnauthorizedException('E-Mail oder Passwort stimmt nicht.');
    if (!k) throw falsch;
    if (k.gesperrt_bis && new Date(k.gesperrt_bis) > new Date()) throw new HttpException('Zu viele Fehlversuche. Bitte in 15 Minuten erneut versuchen.', HttpStatus.TOO_MANY_REQUESTS);
    if (!stimmt) {
      await this.db.system('select app.portal_anmeldung($1, false, null, null)', [k.id]);
      throw falsch;
    }
    if (k.status === 'beantragt') throw new ForbiddenException('Der Zugang ist noch nicht freigegeben. Wir melden uns.');
    if (k.status !== 'freigegeben') throw new ForbiddenException('Der Zugang ist gesperrt.');
    const zf = (await this.db.system('select * from app.portal_zwei_faktor_stand($1)', [k.id])).rows[0];
    if (zf?.pflicht) {
      if (!zf.aktiv) {
        throw new ForbiddenException('Für Ihren Zugang ist die Anmeldung mit Authenticator-App vorgeschrieben. ' +
          'Bitte lassen Sie sich von Ihrer Ansprechperson einen neuen Einladungslink geben und richten Sie die App darüber ein.');
      }
      const vorgang = randomBytes(32).toString('base64url');
      await this.db.system('select app.portal_code_vorgang($1, $2)', [k.id, sha256(vorgang)]);
      return { schritt: 'code', vorgang };
    }
    const token = randomBytes(32).toString('base64url');
    await this.db.system('select app.portal_anmeldung($1, true, $2, $3)',
      [k.id, sha256(token), new Date(Date.now() + SITZUNG_STUNDEN * 3600_000).toISOString()]);
    cookieSetzen(res, token, SITZUNG_STUNDEN * 3600);
    const ich = (await this.db.system('select * from app.portal_sitzung($1)', [sha256(token)])).rows[0];
    return ich;
  }

  /**
   * Zweiter Schritt: sechsstelliger Code aus der Authenticator-App, zur Anmeldung oder zum Abschluss der Einrichtung.
   * Der Vorgang gilt 5 Minuten (Einrichtung 15) und höchstens 5 Versuche; jeder Code nur einmal.
   */
  @Post('anmelden/code')
  @HttpCode(200)
  async anmeldenCode(@Req() req: Request, @Res({ passthrough: true }) res: Response, @Body() body: unknown) {
    bremse(req, 'code');
    const w = felder(body, ['vorgang', 'code'], ['vorgang', 'code']);
    const abgelaufen = new UnauthorizedException('Die Anmeldung ist abgelaufen. Bitte noch einmal von vorn beginnen.');
    if (!/^[A-Za-z0-9_-]{30,100}$/.test(String(w.vorgang))) throw abgelaufen;
    const h = sha256(String(w.vorgang));
    const v = (await this.db.system('select * from app.portal_vorgang($1)', [h])).rows[0];
    if (!v) throw abgelaufen;
    if (v.gesperrt) throw new HttpException('Zu viele Fehlversuche. Bitte in 15 Minuten erneut versuchen.', HttpStatus.TOO_MANY_REQUESTS);
    const schritt = pruefen(v.secret, String(w.code), v.letzt == null ? null : Number(v.letzt));
    if (schritt == null) {
      await this.db.system('select app.portal_code_falsch($1)', [h]);
      throw new UnauthorizedException('Der Code stimmt nicht. Bitte den aktuellen Code aus der App eingeben.');
    }
    const token = randomBytes(32).toString('base64url');
    const ok = (await this.db.system('select app.portal_code_ok($1, $2, $3, $4) as id',
      [h, schritt, sha256(token), new Date(Date.now() + SITZUNG_STUNDEN * 3600_000).toISOString()])).rows[0]?.id;
    if (!ok) throw new UnauthorizedException('Dieser Code wurde schon verwendet. Bitte den nächsten Code abwarten und neu anmelden.');
    cookieSetzen(res, token, SITZUNG_STUNDEN * 3600);
    return (await this.db.system('select * from app.portal_sitzung($1)', [sha256(token)])).rows[0];
  }

  @Post('abmelden')
  @HttpCode(204)
  async abmelden(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const token = cookieWert(req);
    if (token) await this.db.system('select app.portal_abmelden($1)', [sha256(token)]);
    cookieSetzen(res, '', 0);
  }

  @Get('einladung/:token')
  async einladung(@Req() req: Request, @Param('token') token: string) {
    bremse(req, 'einladung');
    if (!/^[A-Za-z0-9_-]{30,100}$/.test(token)) throw new NotFoundException('Einladung ungültig oder abgelaufen.');
    const { rows } = await this.db.system('select *, app.portal_einladung_zwei_faktor($1) as zwei_faktor from app.portal_einladung($1)', [sha256(token)]);
    if (!rows[0]) throw new NotFoundException('Einladung ungültig oder abgelaufen.');
    return rows[0];
  }

  /**
   * Passwort über den Einladungslink setzen (auch zum Zurücksetzen: intern neuen Link erzeugen).
   * Braucht das Konto den zweiten Faktor, kommt zuerst das Koppeln der App: Antwort { schritt: 'einrichten', vorgang,
   * geheimnis, qr }. Passwort und App gelten erst, wenn der erste Code stimmt (POST anmelden/code); bis dahin bleibt der Link gültig.
   */
  @Post('einladung')
  @HttpCode(200)
  async einladungEinloesen(@Req() req: Request, @Body() body: unknown) {
    bremse(req, 'einladung');
    const w = felder(body, ['token'], ['token']);
    const pw = passwortRegeln((body as Record<string, unknown>).passwort);
    if (!/^[A-Za-z0-9_-]{30,100}$/.test(String(w.token))) throw new NotFoundException('Einladung ungültig oder abgelaufen.');
    const eh = sha256(String(w.token));
    const e = (await this.db.system('select *, app.portal_einladung_zwei_faktor($1) as zwei_faktor from app.portal_einladung($1)', [eh])).rows[0];
    if (!e) throw new NotFoundException('Einladung ungültig oder abgelaufen.');
    if (e.zwei_faktor) {
      const geheimnis = neuesGeheimnis();
      const vorgang = randomBytes(32).toString('base64url');
      const id = (await this.db.system('select app.portal_einrichten_vorgang($1, $2, $3, $4) as id',
        [eh, sha256(vorgang), geheimnis, await passwortHash(pw)])).rows[0]?.id;
      if (!id) throw new NotFoundException('Einladung ungültig oder abgelaufen.');
      const link = otpauthLink(geheimnis, `Portal ${e.mandant_name}`, e.email);
      const svg = await QRCode.toString(link, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' });
      return { schritt: 'einrichten', vorgang, geheimnis, otpauth: link, qr: `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}` };
    }
    const { rows } = await this.db.system('select app.portal_einladung_einloesen($1, $2) as id', [eh, await passwortHash(pw)]);
    if (!rows[0]?.id) throw new NotFoundException('Einladung ungültig oder abgelaufen.');
    return { ok: true };
  }
}

/** Angemeldeter Teil: Uploads (Lieferanten, Fotografen, Agenturen) und Shop (Kunden). */
@Controller('api/portal')
@UseGuards(PortalGuard)
export class PortalController {
  constructor(private readonly db: DbService) {}

  private async sys<T = Record<string, unknown>>(sql: string, params: unknown[]): Promise<T[]> {
    try { return (await this.db.system(sql, params)).rows as T[]; } catch (e) { dbFehler(e); }
  }

  @Get('ich')
  ich(@Konto() k: PortalKonto) {
    return k;
  }

  // ---------------------------------------------------------------- Uploads

  @Get('uploads')
  uploads(@Konto() k: PortalKonto) {
    return this.sys('select * from app.portal_meine_medien($1)', [k.konto_id]);
  }

  /**
   * Upload: Datei als Anfragekörper. Angaben als Köpfe (URI-kodiert): X-Dateiname, X-Titel, X-Artikel, X-Schlagwoerter
   * (Pflicht, durch Komma getrennt), X-Urheber, X-Beschreibung.
   */
  @Post('uploads')
  async hochladen(@Konto() k: PortalKonto, @Req() req: Request) {
    if (k.rolle === 'kunde') throw new ForbiddenException('Dieses Konto darf nicht hochladen.');
    const inhalt = req.body;
    if (!Buffer.isBuffer(inhalt) || !inhalt.length) throw new BadRequestException('Die Datei ist leer.');
    if (inhalt.length > MEDIUM_MAX) throw new BadRequestException('Die Datei ist größer als 25 MB.');
    const typ = mediumTyp(dateiname(req.header('x-dateiname')), req.header('x-typ') ?? req.header('content-type'), inhalt.subarray(0, 64));
    const name = dateiname(req.header('x-dateiname'));
    const schlagwoerter = liste(kopfText(req, 'x-schlagwoerter') ?? '', 'schlagwoerter');
    if (!schlagwoerter.length) throw new BadRequestException('Bitte mindestens ein Schlagwort angeben.');
    // Artikelnummer wie im Studio auch aus dem Dateinamen („10012_speck.jpg“), wenn keine angegeben ist.
    const artAngabe = liste(kopfText(req, 'x-artikel') ?? '', 'artikelnummern');
    const artikel = artAngabe.length ? artAngabe : (name.match(/^(\d{3,})[ _-]/)?.slice(1) ?? []);
    const titel = (kopfText(req, 'x-titel', 200)
      ?? name.replace(/\.[^.]+$/, '').replace(/^\d{3,}[ _-]+/, '').replace(/[_-]+/g, ' ').trim()) || name;
    const sha = createHash('sha256').update(inhalt).digest('hex');
    const r = await this.sys<{ id: string }>('select app.portal_hochladen($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) as id',
      [k.konto_id, titel.slice(0, 200), name, typ, inhalt.length, sha, inhalt, artikel, schlagwoerter,
        kopfText(req, 'x-urheber', 200), kopfText(req, 'x-beschreibung')]);
    const alle = await this.sys<{ id: string }>('select * from app.portal_meine_medien($1)', [k.konto_id]);
    return alle.find((m) => m.id === r[0].id);
  }

  /** Angaben ändern, solange der Upload noch nicht geprüft ist. */
  @Patch('uploads/:id')
  async aendern(@Konto() k: PortalKonto, @Param('id') idRoh: string, @Body() body: unknown) {
    const id = uuid(idRoh);
    const w = felder(body, ['titel', 'urheber', 'beschreibung']);
    const b = body as Record<string, unknown>;
    const art = 'artikelnummern' in b ? liste(b.artikelnummern, 'artikelnummern') : null;
    const tags = 'schlagwoerter' in b ? liste(b.schlagwoerter, 'schlagwoerter') : null;
    if (tags && !tags.length) throw new BadRequestException('Bitte mindestens ein Schlagwort angeben.');
    if ('titel' in w && !w.titel) throw new BadRequestException('Bitte einen Titel angeben.');
    const r = await this.sys<{ ok: boolean }>('select app.portal_medium_aendern($1, $2, $3, $4, $5, $6, $7) as ok',
      [k.konto_id, id, w.titel ?? null, art, tags, w.urheber ?? null, w.beschreibung ?? null]);
    if (!r[0].ok) throw new ConflictException('Nicht gefunden oder schon geprüft – dann ist keine Änderung mehr möglich.');
    return (await this.sys<{ id: string }>('select * from app.portal_meine_medien($1)', [k.konto_id])).find((m) => m.id === id);
  }

  @Delete('uploads/:id')
  @HttpCode(204)
  async zurueckziehen(@Konto() k: PortalKonto, @Param('id') idRoh: string) {
    const r = await this.sys<{ ok: boolean }>('select app.portal_medium_zurueckziehen($1, $2) as ok', [k.konto_id, uuid(idRoh)]);
    if (!r[0].ok) throw new ConflictException('Nicht gefunden oder schon geprüft.');
  }

  @Get('uploads/:id/datei')
  async eigeneDatei(@Konto() k: PortalKonto, @Param('id') idRoh: string, @Res() res: Response) {
    const r = await this.sys<{ datei_name: string; mime_typ: string; inhalt: Buffer }>('select * from app.portal_eigene_datei($1, $2)', [k.konto_id, uuid(idRoh)]);
    if (!r[0]) throw new NotFoundException('Nicht gefunden.');
    dateiSenden(res, r[0], 'inline');
  }

  // ---------------------------------------------------------------- Zusammenarbeit in Verkäufen und Projekten

  /** Verkäufe und Projekte, zu denen wir dieses Konto eingeladen haben. */
  @Get('vorgaenge')
  vorgaenge(@Konto() k: PortalKonto) {
    return this.sys('select * from app.portal_vorgaenge($1)', [k.konto_id]);
  }

  /** Ein Vorgang: was Externe sehen dürfen, Positionen (nur Artikel und Menge) und die sichtbaren Beiträge. */
  @Get('vorgaenge/:id')
  async vorgang(@Konto() k: PortalKonto, @Param('id') idRoh: string) {
    const id = uuid(idRoh);
    const v = (await this.sys<{ id: string; art: string }>('select * from app.portal_vorgaenge($1)', [k.konto_id])).find((x) => x.id === id);
    if (!v) throw new ForbiddenException('Kein Zugriff (mehr) auf diesen Vorgang.');
    const [positionen, beitraege] = await Promise.all([
      v.art === 'verkauf' ? this.sys('select * from app.portal_positionen($1, $2)', [k.konto_id, id]) : Promise.resolve([]),
      this.sys('select * from app.portal_beitraege($1, $2)', [k.konto_id, id]),
    ]);
    return { ...v, positionen, beitraege };
  }

  /**
   * Beitrag ohne Datei: Einkaufspreise ({ art: 'einkaufspreis', titel, positionen: [{ position_id, einkaufspreis, einheit }],
   * waehrung, gueltig_bis, text }) oder Nachricht ({ art: 'nachricht', titel, text }). Geht intern in die Freigabe.
   */
  @Post('vorgaenge/:id/beitraege')
  async beitrag(@Konto() k: PortalKonto, @Param('id') idRoh: string, @Body() body: unknown) {
    const id = uuid(idRoh);
    const w = felder(body, ['art', 'titel', 'text', 'waehrung', 'gueltig_bis'], ['art']);
    if (!BEITRAG_ARTEN.includes(String(w.art))) throw new BadRequestException('art ist ungültig.');
    const roh = (body as Record<string, unknown>).positionen ?? [];
    if (!Array.isArray(roh) || roh.length > 200) throw new BadRequestException('Höchstens 200 Positionen.');
    const positionen = roh.map((p, i) => {
      const q = felder(p, ['position_id', 'einkaufspreis', 'einheit'], ['position_id']);
      const preis = q.einkaufspreis == null ? null : Number(String(q.einkaufspreis).replace(',', '.'));
      if (preis != null && (!Number.isFinite(preis) || preis < 0 || preis > 1e9)) throw new BadRequestException(`Position ${i + 1}: Preis ist ungültig.`);
      return { position_id: uuid(q.position_id, 'position_id'), einkaufspreis: preis, einheit: q.einheit == null ? null : String(q.einheit).slice(0, 30) };
    });
    const waehrung = w.waehrung == null ? 'EUR' : String(w.waehrung).toUpperCase();
    if (!/^[A-Z]{3}$/.test(waehrung)) throw new BadRequestException('waehrung ist ungültig (z. B. EUR).');
    const bis = w.gueltig_bis == null ? null : String(w.gueltig_bis);
    if (bis && !/^\d{4}-\d{2}-\d{2}$/.test(bis)) throw new BadRequestException('gueltig_bis ist kein Datum.');
    const titel = String(w.titel ?? (w.art === 'einkaufspreis' ? 'Einkaufspreise' : 'Nachricht')).slice(0, 200);
    const r = await this.sys<{ id: string }>('select app.portal_beitrag_einreichen($1, $2, $3, $4, $5, $6, $7, $8, null, null, null, null) as id',
      [k.konto_id, id, w.art, titel, w.text == null ? null : String(w.text).slice(0, 10000), JSON.stringify(positionen), waehrung, bis]);
    return (await this.sys<{ id: string }>('select * from app.portal_beitraege($1, $2)', [k.konto_id, id])).find((b) => b.id === r[0].id);
  }

  /**
   * Beitrag mit Datei (Spezifikation, Analyse, Dokument): Datei als Anfragekörper (application/octet-stream, höchstens 25 MB).
   * Köpfe (URI-kodiert): X-Dateiname, X-Art (spezifikation|analyse|dokument), X-Titel, X-Text.
   */
  @Post('vorgaenge/:id/dateien')
  async datei(@Konto() k: PortalKonto, @Param('id') idRoh: string, @Req() req: Request) {
    const id = uuid(idRoh);
    const inhalt = req.body;
    if (!Buffer.isBuffer(inhalt) || !inhalt.length) throw new BadRequestException('Die Datei ist leer.');
    if (inhalt.length > MEDIUM_MAX) throw new BadRequestException('Die Datei ist größer als 25 MB.');
    const art = kopfText(req, 'x-art', 20) ?? 'dokument';
    if (!['spezifikation', 'analyse', 'dokument'].includes(art)) throw new BadRequestException('X-Art ist ungültig.');
    const name = dateiname(req.header('x-dateiname'));
    const typ = (req.header('x-typ') ?? 'application/octet-stream').split(';')[0].trim().slice(0, 100) || 'application/octet-stream';
    const titel = (kopfText(req, 'x-titel', 200) ?? name.replace(/\.[^.]+$/, '')) || name;
    const r = await this.sys<{ id: string }>('select app.portal_beitrag_einreichen($1, $2, $3, $4, $5, null, null, null, $6, $7, $8, $9) as id',
      [k.konto_id, id, art, titel, kopfText(req, 'x-text', 10000), name, typ, inhalt, createHash('sha256').update(inhalt).digest('hex')]);
    return (await this.sys<{ id: string }>('select * from app.portal_beitraege($1, $2)', [k.konto_id, id])).find((b) => b.id === r[0].id);
  }

  @Get('vorgaenge/:id/beitraege/:beitrag/datei')
  async beitragDatei(@Konto() k: PortalKonto, @Param('id') idRoh: string, @Param('beitrag') bRoh: string, @Res() res: Response) {
    const r = await this.sys<{ datei_name: string; datei_typ: string; datei_inhalt: Buffer }>(
      'select * from app.portal_beitrag_datei($1, $2, $3)', [k.konto_id, uuid(idRoh), uuid(bRoh, 'beitrag')]);
    if (!r[0]) throw new NotFoundException('Nicht gefunden.');
    dateiSenden(res, { datei_name: r[0].datei_name, mime_typ: 'application/octet-stream', inhalt: r[0].datei_inhalt }, 'attachment');
  }

  /** Eigenen Beitrag zurückziehen, solange wir ihn noch nicht freigegeben oder abgelehnt haben. */
  @Delete('beitraege/:id')
  @HttpCode(204)
  async beitragZurueckziehen(@Konto() k: PortalKonto, @Param('id') idRoh: string) {
    const r = await this.sys<{ ok: boolean }>('select app.portal_beitrag_zurueckziehen($1, $2) as ok', [k.konto_id, uuid(idRoh)]);
    if (!r[0].ok) throw new ConflictException('Nicht gefunden oder schon geprüft.');
  }

  // ---------------------------------------------------------------- Shop

  @Get('shop')
  async shop(@Konto() k: PortalKonto, @Query('q') q?: string) {
    const such = (q ?? '').trim().toLowerCase().split(/\s+/).filter(Boolean).slice(0, 8);
    const offen = (await this.sys<{ aktiv: boolean }>('select aktiv from app.portal_aussehen($1)', [k.mandant_id]))[0]?.aktiv !== false;
    if (!offen) return { geschlossen: true, medien: [], kollektionen: [], nutzungslizenz: null };
    const [medien, lizenz, kollektionen] = await Promise.all([
      this.sys('select * from app.portal_shop($1, $2)', [k.konto_id, such]),
      this.sys('select * from app.portal_nutzungslizenz($1)', [k.konto_id]),
      this.sys('select * from app.portal_kollektionen($1)', [k.mandant_id]),
    ]);
    return { geschlossen: false, medien, nutzungslizenz: lizenz[0] ?? null, kollektionen };
  }

  /**
   * Sammelkorb: Nutzungslizenz und Medienlizenzen für mehrere Medien auf einmal bestätigen (höchstens 50).
   * Jede Bestätigung wird einzeln gespeichert. Antwort: Adresse für das ZIP-Paket (24 Stunden gültig).
   */
  @Post('korb/bestaetigen')
  async korb(@Konto() k: PortalKonto, @Req() req: Request, @Body() body: unknown) {
    const w = felder(body, ['nutzungslizenz_id', 'akzeptiert', 'zweck'], ['nutzungslizenz_id']);
    if (w.akzeptiert !== true) throw new BadRequestException('Bitte die Nutzungslizenz und die Lizenzbedingungen der Medien bestätigen.');
    const roh = (body as Record<string, unknown>).medien;
    if (!Array.isArray(roh) || !roh.length || roh.length > 50) throw new BadRequestException('Bitte 1 bis 50 Medien angeben.');
    const ids = [...new Set(roh.map((x) => uuid(x, 'medien')))];
    const n = uuid(w.nutzungslizenz_id, 'nutzungslizenz_id');
    const zweck = w.zweck == null ? null : String(w.zweck).slice(0, 500);
    const downloads: string[] = [];
    for (const id of ids) {
      const r = await this.sys<{ id: string }>('select app.portal_bestaetigen($1, $2, $3, $4, $5) as id', [k.konto_id, id, n, zweck, req.ip ?? null]);
      downloads.push(r[0].id);
    }
    const url = downloads.length === 1 ? `/api/portal/downloads/${downloads[0]}/datei` : `/api/portal/paket?ids=${downloads.join(',')}`;
    return { downloads, url, gueltig_stunden: 24 };
  }

  /** ZIP-Paket mit mehreren bestätigten Downloads (ids durch Komma getrennt). */
  @Get('paket')
  async paket(@Konto() k: PortalKonto, @Query('ids') idsRoh: string | undefined, @Res() res: Response) {
    const ids = [...new Set(String(idsRoh ?? '').split(',').filter(Boolean))].slice(0, 50).map((x) => uuid(x, 'ids'));
    if (!ids.length) throw new BadRequestException('ids fehlt.');
    const dateien: { name: string; inhalt: Buffer }[] = [];
    for (const id of ids) {
      const r = await this.sys<{ datei_name: string; sha256: string; inhalt: Buffer | null }>('select * from app.portal_shop_datei($1, $2)', [k.konto_id, id]);
      // Große Dateien liegen in der Ablage; ins ZIP nur bis 200 MB je Datei, größere bitte einzeln herunterladen.
      if (r[0]) dateien.push({ name: r[0].datei_name, inhalt: r[0].inhalt ?? await ablageLesen(r[0].sha256, 200 * 1024 * 1024) });
    }
    if (!dateien.length) throw new NotFoundException('Downloads abgelaufen oder Medien nicht mehr verfügbar. Bitte im Shop erneut bestätigen.');
    const name = `medien-${k.mandant_kurz.toLowerCase()}-${new Date().toISOString().slice(0, 10)}.zip`;
    dateiSenden(res, { datei_name: name, mime_typ: 'application/zip', inhalt: zipErstellen(dateien) }, 'attachment');
  }

  @Get('shop/:id/vorschau')
  async vorschau(@Konto() k: PortalKonto, @Param('id') idRoh: string, @Res() res: Response) {
    const r = await this.sys<{ mime_typ: string; inhalt: Buffer }>('select * from app.portal_shop_vorschau($1, $2)', [k.konto_id, uuid(idRoh)]);
    if (!r[0]?.inhalt) throw new NotFoundException('Keine Vorschau.');
    dateiSenden(res, { ...r[0], datei_name: 'vorschau' }, 'inline');
  }

  /**
   * Nutzungslizenz und Medienlizenz bestätigen. Pflicht: akzeptiert = true und die ID der gelesenen Fassung der Nutzungslizenz.
   * Antwort: Download-Adresse, 24 Stunden gültig.
   */
  @Post('shop/:id/bestaetigen')
  async bestaetigen(@Konto() k: PortalKonto, @Req() req: Request, @Param('id') idRoh: string, @Body() body: unknown) {
    const id = uuid(idRoh);
    const w = felder(body, ['nutzungslizenz_id', 'akzeptiert', 'zweck'], ['nutzungslizenz_id']);
    if (w.akzeptiert !== true) throw new BadRequestException('Bitte die Nutzungslizenz und die Lizenzbedingungen des Mediums bestätigen.');
    const n = uuid(w.nutzungslizenz_id, 'nutzungslizenz_id');
    const r = await this.sys<{ id: string }>('select app.portal_bestaetigen($1, $2, $3, $4, $5) as id',
      [k.konto_id, id, n, w.zweck == null ? null : String(w.zweck).slice(0, 500), req.ip ?? null]);
    return { download_id: r[0].id, url: `/api/portal/downloads/${r[0].id}/datei`, gueltig_stunden: 24 };
  }

  @Get('downloads/:id/datei')
  async download(@Konto() k: PortalKonto, @Param('id') idRoh: string, @Res() res: Response) {
    const r = await this.sys<{ datei_name: string; mime_typ: string; sha256: string; inhalt: Buffer | null }>(
      'select * from app.portal_shop_datei($1, $2)', [k.konto_id, uuid(idRoh)]);
    if (!r[0]) throw new NotFoundException('Download abgelaufen oder Medium nicht mehr verfügbar. Bitte im Shop erneut bestätigen.');
    // Große Dateien kommen aus der Ablage (mit Range, damit abgebrochene Downloads weiterlaufen).
    mediumSenden(res, r[0], {
      'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(r[0].datei_name)}`,
      'Cache-Control': 'private, no-store', 'Content-Security-Policy': "default-src 'none'; sandbox",
    });
  }
}
