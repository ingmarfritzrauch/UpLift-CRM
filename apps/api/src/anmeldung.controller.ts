import {
  BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, HttpCode, HttpException, HttpStatus, NotFoundException,
  Param, Post, Put, Query, Req, Res, UnauthorizedException, UseGuards,
} from '@nestjs/common';
import { createHash, randomBytes } from 'node:crypto';
import type { Request, Response } from 'express';
import {
  AuthGuard, BenutzerId, SITZUNG_COOKIE, SITZUNG_MAX_TAGE, SitzungHash, cookieLesen, devModus, sha256, sitzungCookieSetzen,
} from './auth';
import { Bereich } from './bereich';
import { DbService } from './db.service';
import { felder, uuid } from './eingabe';
import { bremse, passwortHash, passwortPruefen } from './portal.controller';

/**
 * Anmeldung der CRM-Benutzer (Doku: docs/anmeldung.md).
 *
 * E-Mail + Passwort: Das Passwort setzt jeder selbst über einen Einladungslink, den ein Administrator unter
 * Einstellungen → Konten & Anmeldung erzeugt. Microsoft 365: dieselbe App-Registrierung wie für SharePoint (MS_CLIENT_ID,
 * MS_CLIENT_SECRET); eingeschaltet, sobald MS_ANMELDUNG_TENANTS die erlaubten Tenants nennt.
 */

export const MIN_PASSWORT = 12;
const EINLADUNG_TAGE = 7;
const TOKEN = /^[A-Za-z0-9_-]{30,100}$/;
const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ROLLEN = ['leser', 'vertrieb', 'mandantenleiter', 'administrator'] as const;

const neuesToken = () => randomBytes(32).toString('base64url');
const sitzungSekunden = () => SITZUNG_MAX_TAGE * 24 * 3600;

function passwortRegeln(pw: unknown): string {
  if (typeof pw !== 'string' || pw.length < MIN_PASSWORT || pw.length > 200) {
    throw new BadRequestException(`Das Passwort muss mindestens ${MIN_PASSWORT} Zeichen lang sein.`);
  }
  if (new Set(pw).size < 5) throw new BadRequestException('Das Passwort ist zu einfach.');
  return pw;
}

/** Adresse, unter der Uplift erreichbar ist (für Einladungslinks und die Rückkehr von Microsoft). */
function basisAdresse(req: Request): string {
  const env = process.env.OEFFENTLICHE_ADRESSE?.replace(/\/$/, '');
  return env || `${req.protocol}://${req.get('host')}`;
}

/** Fehler aus den Datenbank-Funktionen mit ihrer eigenen (deutschen) Meldung. */
function dbFehler(e: unknown): never {
  if (e instanceof HttpException) throw e;
  const code = (e as { code?: string })?.code;
  const msg = (e as Error)?.message;
  if (code === '42501') throw new ForbiddenException(msg);
  if (code === 'P0002') throw new NotFoundException(msg);
  if (code === '22023') throw new BadRequestException(msg);
  if (code === '23505') throw new ConflictException(msg);
  throw e;
}

// ---------------------------------------------------------------- Microsoft 365 (Entra ID, OpenID Connect)

const msLogin = () => (process.env.MS_LOGIN_URL || 'https://login.microsoftonline.com').replace(/\/$/, '');

/** Erlaubte Tenants (GUIDs), z. B. Albert Rauch und Merano Speck. */
export function msTenants(env = process.env): string[] {
  return (env.MS_ANMELDUNG_TENANTS ?? '').split(/[\s,;]+/).map((t) => t.trim().toLowerCase()).filter((t) => GUID.test(t));
}
export const msAnmeldungBereit = (env = process.env) => !!(env.MS_CLIENT_ID && env.MS_CLIENT_SECRET && msTenants(env).length);
/** Ein Tenant: direkt dorthin; mehrere: Microsoft fragt nach dem Konto, geprüft wird danach. */
const msBehoerde = () => { const t = msTenants(); return t.length === 1 ? t[0] : 'organizations'; };
const MS_COOKIE = 'upl_ms';
const MS_PFAD = '/api/anmeldung/microsoft';

type MsAnspruch = { tid?: string; oid?: string; aud?: string; iss?: string; nonce?: string; exp?: number; email?: string; preferred_username?: string; upn?: string };

/**
 * Prüft das ID-Token. Es kommt direkt vom Token-Endpunkt von Microsoft (TLS, mit Client-Geheimnis), deshalb genügt nach
 * OpenID Connect Core 3.1.3.7 die Prüfung der Angaben; die Signatur muss nicht zusätzlich geprüft werden.
 */
export function idTokenPruefen(idToken: string, nonce: string, env = process.env, jetzt = Date.now()): { tid: string; oid: string; email: string } {
  const teile = idToken.split('.');
  if (teile.length !== 3) throw new Error('ID-Token unlesbar.');
  let a: MsAnspruch;
  try { a = JSON.parse(Buffer.from(teile[1], 'base64url').toString('utf8')); } catch { throw new Error('ID-Token unlesbar.'); }
  const tid = String(a.tid ?? '').toLowerCase();
  if (a.aud !== env.MS_CLIENT_ID) throw new Error('ID-Token für eine andere Anwendung.');
  if (!msTenants(env).includes(tid)) throw new Error('Dieser Microsoft-Tenant ist für Uplift nicht freigeschaltet.');
  const basis = (env.MS_LOGIN_URL || 'https://login.microsoftonline.com').replace(/\/$/, '');
  if (String(a.iss ?? '').toLowerCase() !== `${basis}/${tid}/v2.0`.toLowerCase()) throw new Error('ID-Token von unerwartetem Aussteller.');
  if (!a.nonce || a.nonce !== nonce) throw new Error('ID-Token passt nicht zu dieser Anmeldung.');
  if (!a.exp || a.exp * 1000 < jetzt - 60_000) throw new Error('ID-Token abgelaufen.');
  const email = a.email || a.preferred_username || a.upn;
  if (!a.oid || !email) throw new Error('Microsoft hat keine E-Mail-Adresse geliefert.');
  return { tid, oid: a.oid, email };
}

// ---------------------------------------------------------------- Anmeldung (ohne angemeldeten Benutzer)

@Controller('api/anmeldung')
export class AnmeldungController {
  constructor(private readonly db: DbService) {}

  private async sitzungStarten(res: Response, benutzer: string, art: 'passwort' | 'microsoft') {
    const token = neuesToken();
    await this.db.system('select app.anmeldung_ergebnis($1, true, $2, $3, $4)',
      [benutzer, sha256(token), art, new Date(Date.now() + sitzungSekunden() * 1000).toISOString()]);
    sitzungCookieSetzen(res, token, sitzungSekunden());
  }

  /** Was die Anmeldeseite anbietet. */
  @Get()
  status() {
    return { testbenutzer: devModus(), microsoft: msAnmeldungBereit(), passwort_min: MIN_PASSWORT };
  }

  @Post('passwort')
  @HttpCode(200)
  async passwort(@Req() req: Request, @Res({ passthrough: true }) res: Response, @Body() body: unknown) {
    bremse(req, 'crm-anmelden');
    const w = felder(body, ['email', 'passwort'], ['email', 'passwort']);
    const { rows } = await this.db.system('select * from app.anmeldung_konto($1)', [String(w.email).slice(0, 200)]);
    const k = rows[0];
    const stimmt = await passwortPruefen(String(w.passwort).slice(0, 200), k?.passwort_hash ?? null);
    const falsch = new UnauthorizedException('E-Mail oder Passwort stimmt nicht.');
    if (!k) throw falsch;
    if (k.gesperrt_bis && new Date(k.gesperrt_bis) > new Date()) {
      throw new HttpException('Zu viele Fehlversuche. Bitte in 15 Minuten erneut versuchen.', HttpStatus.TOO_MANY_REQUESTS);
    }
    if (!stimmt) {
      await this.db.system('select app.anmeldung_ergebnis($1, false, null, null, null)', [k.id]);
      throw falsch;
    }
    await this.sitzungStarten(res, k.id, 'passwort');
    return { ok: true };
  }

  @Post('abmelden')
  @HttpCode(204)
  async abmelden(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const token = cookieLesen(req, SITZUNG_COOKIE);
    if (token) await this.db.system('select app.sitzung_beenden($1)', [sha256(token)]);
    sitzungCookieSetzen(res, '', 0);
  }

  @Get('einladung/:token')
  async einladung(@Req() req: Request, @Param('token') token: string) {
    bremse(req, 'crm-einladung');
    if (!TOKEN.test(token)) throw new NotFoundException('Der Link ist ungültig oder abgelaufen.');
    const { rows } = await this.db.system('select * from app.einladung_info($1)', [sha256(token)]);
    if (!rows[0]) throw new NotFoundException('Der Link ist ungültig oder abgelaufen. Bitte beim Administrator einen neuen anfordern.');
    return { ...rows[0], passwort_min: MIN_PASSWORT };
  }

  /** Passwort über den Einladungslink setzen; danach ist man gleich angemeldet. */
  @Post('einladung/:token')
  @HttpCode(200)
  async einloesen(@Req() req: Request, @Res({ passthrough: true }) res: Response, @Param('token') token: string, @Body() body: unknown) {
    bremse(req, 'crm-einladung');
    if (!TOKEN.test(token)) throw new NotFoundException('Der Link ist ungültig oder abgelaufen.');
    const pw = passwortRegeln((body as { passwort?: unknown } | null)?.passwort);
    const { rows } = await this.db.system('select app.einladung_einloesen($1, $2) as id', [sha256(token), await passwortHash(pw)]);
    if (!rows[0]?.id) throw new NotFoundException('Der Link ist ungültig oder abgelaufen. Bitte beim Administrator einen neuen anfordern.');
    await this.sitzungStarten(res, rows[0].id, 'passwort');
    return { ok: true };
  }

  /** Weiter zu Microsoft (Authorization Code mit PKCE). */
  @Get('microsoft')
  microsoft(@Req() req: Request, @Res() res: Response) {
    if (!msAnmeldungBereit()) {
      res.redirect(302, '/#anmeldefehler=' + encodeURIComponent('Die Anmeldung mit Microsoft ist noch nicht eingerichtet.'));
      return;
    }
    const state = neuesToken();
    const nonce = neuesToken();
    const verifier = neuesToken();
    const sicher = process.env.NODE_ENV === 'production' ? '; Secure' : '';
    res.append('Set-Cookie', `${MS_COOKIE}=${state}.${nonce}.${verifier}; Path=${MS_PFAD}; HttpOnly; SameSite=Lax${sicher}; Max-Age=600`);
    const p = new URLSearchParams({
      client_id: process.env.MS_CLIENT_ID!, response_type: 'code', response_mode: 'query', scope: 'openid profile email',
      redirect_uri: `${basisAdresse(req)}${MS_PFAD}/zurueck`, state, nonce, prompt: 'select_account',
      code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256',
    });
    res.redirect(302, `${msLogin()}/${msBehoerde()}/oauth2/v2.0/authorize?${p}`);
  }

  @Get('microsoft/zurueck')
  async zurueck(@Req() req: Request, @Res() res: Response, @Query() q: Record<string, string | undefined>) {
    const sicher = process.env.NODE_ENV === 'production' ? '; Secure' : '';
    res.append('Set-Cookie', `${MS_COOKIE}=; Path=${MS_PFAD}; HttpOnly; SameSite=Lax${sicher}; Max-Age=0`);
    const fehler = (text: string) => res.redirect(302, '/#anmeldefehler=' + encodeURIComponent(text));
    try {
      bremse(req, 'crm-microsoft');
      if (!msAnmeldungBereit()) return fehler('Die Anmeldung mit Microsoft ist noch nicht eingerichtet.');
      if (q.error) return fehler(q.error === 'access_denied' ? 'Anmeldung bei Microsoft abgebrochen.' : 'Microsoft hat die Anmeldung abgelehnt.');
      const [state, nonce, verifier] = (cookieLesen(req, MS_COOKIE) ?? '').split('.');
      if (!state || !q.state || q.state !== state || !q.code) return fehler('Die Anmeldung ist abgelaufen. Bitte noch einmal versuchen.');
      const antwort = await fetch(`${msLogin()}/${msBehoerde()}/oauth2/v2.0/token`, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          client_id: process.env.MS_CLIENT_ID!, client_secret: process.env.MS_CLIENT_SECRET!, grant_type: 'authorization_code',
          code: q.code, redirect_uri: `${basisAdresse(req)}${MS_PFAD}/zurueck`, code_verifier: verifier, scope: 'openid profile email',
        }),
      }).catch(() => null);
      const d = (await antwort?.json().catch(() => ({}))) as { id_token?: string } | undefined;
      if (!antwort?.ok || !d?.id_token) return fehler('Microsoft hat die Anmeldung nicht bestätigt.');
      let ms: { tid: string; oid: string; email: string };
      try { ms = idTokenPruefen(d.id_token, nonce); } catch (e) { return fehler((e as Error).message); }
      const { rows } = await this.db.system('select app.anmeldung_microsoft($1, $2, $3) as id', [ms.tid, ms.oid, ms.email]);
      if (!rows[0]?.id) return fehler(`Für ${ms.email} gibt es in Uplift kein Konto. Bitte beim Administrator melden.`);
      await this.sitzungStarten(res, rows[0].id, 'microsoft');
      res.redirect(302, '/');
    } catch (e) {
      if (e instanceof HttpException && e.getStatus() === 429) return fehler('Zu viele Versuche. Bitte in einigen Minuten erneut versuchen.');
      throw e;
    }
  }
}

// ---------------------------------------------------------------- Eigener Zugang

@Controller('api/ich/zugang')
@UseGuards(AuthGuard)
export class MeinZugangController {
  constructor(private readonly db: DbService) {}

  @Get()
  zeigen(@BenutzerId() b: string, @SitzungHash() sitzung: string | null) {
    return this.db.alsBenutzer(b, async (c) => ({
      ...(await c.query('select * from app.mein_zugang()')).rows[0],
      testbenutzer: !sitzung, microsoft_moeglich: msAnmeldungBereit(), passwort_min: MIN_PASSWORT,
    }));
  }

  /** Eigenes Passwort ändern (mit dem bisherigen; ohne bisheriges Passwort, etwa nach Anmeldung mit Microsoft, direkt). */
  @Put('passwort')
  @HttpCode(204)
  async passwort(@Req() req: Request, @BenutzerId() b: string, @SitzungHash() sitzung: string | null, @Body() body: unknown) {
    if (!sitzung) throw new ForbiddenException('Im Testbenutzer-Modus lässt sich kein Passwort setzen. Bitte mit eigenem Konto anmelden.');
    bremse(req, 'crm-passwort');
    const w = (body ?? {}) as { alt?: unknown; neu?: unknown };
    const neu = passwortRegeln(w.neu);
    const hash = await passwortHash(neu);
    await this.db.alsBenutzer(b, async (c) => {
      const alt = (await c.query('select app.mein_passwort_hash() as h')).rows[0].h as string | null;
      if (alt && !(await passwortPruefen(typeof w.alt === 'string' ? w.alt.slice(0, 200) : '', alt))) {
        throw new BadRequestException('Das bisherige Passwort stimmt nicht.');
      }
      await c.query('select app.mein_passwort_setzen($1, $2)', [hash, sitzung]);
    });
  }
}

// ---------------------------------------------------------------- Konten verwalten (Administratoren)

@Controller('api/mandanten/:mandant/konten')
@UseGuards(AuthGuard)
export class KontenController {
  constructor(private readonly db: DbService) {}

  @Bereich('einstellungen')
  @Get()
  liste(@BenutzerId() b: string, @Param('mandant') mRoh: string) {
    const m = uuid(mRoh, 'mandant');
    return this.db.alsBenutzer(b, async (c) => ({
      konten: (await c.query('select * from app.konten($1)', [m])).rows,
      domains: (await c.query('select domain from app.mandant_domain where mandant_id = $1 order by domain', [m])).rows.map((r) => r.domain as string),
      microsoft: msAnmeldungBereit(),
    })).catch(dbFehler);
  }

  /** E-Mail-Domains des Mandanten: Wer so eine Adresse hat, startet nach der Anmeldung hier. */
  @Bereich('einstellungen')
  @Put('domains')
  async domains(@BenutzerId() b: string, @Param('mandant') mRoh: string, @Body() body: unknown) {
    const m = uuid(mRoh, 'mandant');
    const roh = (body as { domains?: unknown } | null)?.domains;
    if (!Array.isArray(roh) || roh.length > 20 || roh.some((d) => typeof d !== 'string')) throw new BadRequestException('domains muss eine Liste sein.');
    const liste = [...new Set((roh as string[]).map((d) => d.trim().toLowerCase().replace(/^@/, '')).filter(Boolean))];
    const falsch = liste.find((d) => !/^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/.test(d));
    if (falsch) throw new BadRequestException(`Keine gültige Domain: ${falsch}`);
    await this.db.alsBenutzer(b, (c) => c.query('select app.mandant_domains_setzen($1, $2)', [m, liste])).catch(dbFehler);
    return { domains: liste.sort() };
  }

  @Bereich('einstellungen')
  @Post()
  anlegen(@BenutzerId() b: string, @Param('mandant') mRoh: string, @Body() body: unknown) {
    const m = uuid(mRoh, 'mandant');
    const w = felder(body, ['name', 'email', 'kuerzel', 'rolle'], ['email', 'rolle']);
    if (!(ROLLEN as readonly string[]).includes(String(w.rolle))) throw new BadRequestException('Unbekannte Rolle.');
    const kurz = (v: unknown, n: number) => (v == null ? null : String(v).slice(0, n));
    return this.db.alsBenutzer(b, async (c) => ({
      id: (await c.query('select app.konto_anlegen($1, $2, $3, $4, $5) as id',
        [m, kurz(w.name, 200), kurz(w.email, 200), kurz(w.kuerzel, 10), w.rolle])).rows[0].id as string,
    })).catch(dbFehler);
  }

  /** Rolle ändern; rolle null entfernt den Benutzer aus dem Mandanten. */
  @Bereich('einstellungen')
  @Put(':id/rolle')
  @HttpCode(204)
  async rolle(@BenutzerId() b: string, @Param('mandant') mRoh: string, @Param('id') idRoh: string, @Body() body: unknown) {
    const m = uuid(mRoh, 'mandant');
    const id = uuid(idRoh);
    const r = (body as { rolle?: unknown } | null)?.rolle ?? null;
    if (r !== null && !(ROLLEN as readonly string[]).includes(String(r))) throw new BadRequestException('Unbekannte Rolle.');
    await this.db.alsBenutzer(b, (c) => c.query('select app.konto_rolle($1, $2, $3)', [m, id, r])).catch(dbFehler);
  }

  /** Einladungslink (7 Tage gültig) zum Setzen oder Zurücksetzen des Passworts. Uplift verschickt ihn nicht selbst. */
  @Bereich('einstellungen')
  @Post(':id/einladung')
  async einladen(@Req() req: Request, @BenutzerId() b: string, @Param('mandant') mRoh: string, @Param('id') idRoh: string) {
    const m = uuid(mRoh, 'mandant');
    const id = uuid(idRoh);
    const token = neuesToken();
    const bis = new Date(Date.now() + EINLADUNG_TAGE * 24 * 3600_000);
    await this.db.alsBenutzer(b, async (c) => {
      const drin = await c.query('select 1 from app.benutzer_mandant where mandant_id = $1 and benutzer_id = $2', [m, id]);
      if (!drin.rowCount) throw new NotFoundException('Benutzer nicht in diesem Mandanten.');
      await c.query('select app.konto_einladen($1, $2, $3)', [id, sha256(token), bis.toISOString()]);
    }).catch(dbFehler);
    return { link: `${basisAdresse(req)}/#einladung=${token}`, bis: bis.toISOString() };
  }

  /** Zugang sperren: Passwort und Microsoft-Verknüpfung löschen, alle Sitzungen beenden. */
  @Bereich('einstellungen')
  @Post(':id/zuruecksetzen')
  @HttpCode(204)
  async zuruecksetzen(@BenutzerId() b: string, @Param('mandant') mRoh: string, @Param('id') idRoh: string) {
    const m = uuid(mRoh, 'mandant');
    const id = uuid(idRoh);
    await this.db.alsBenutzer(b, async (c) => {
      const drin = await c.query('select 1 from app.benutzer_mandant where mandant_id = $1 and benutzer_id = $2', [m, id]);
      if (!drin.rowCount) throw new NotFoundException('Benutzer nicht in diesem Mandanten.');
      await c.query('select app.konto_zuruecksetzen($1)', [id]);
    }).catch(dbFehler);
  }
}
