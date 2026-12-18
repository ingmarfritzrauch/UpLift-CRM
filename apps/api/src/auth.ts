import {
  CanActivate, ExecutionContext, ForbiddenException, Injectable, UnauthorizedException, createParamDecorator,
} from '@nestjs/common';
import { createHash } from 'node:crypto';
import type { Request, Response } from 'express';
import { DbService } from './db.service';

type AngemeldeteAnfrage = Request & { benutzerId?: string; sitzungHash?: string };

export const SITZUNG_COOKIE = 'upl_sitzung';
/** Ohne Aktivität endet eine Sitzung nach 12 Stunden, spätestens nach 14 Tagen. */
export const SITZUNG_LEERLAUF_STUNDEN = 12;
export const SITZUNG_MAX_TAGE = 14;

export const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

export function cookieLesen(req: Request, name: string): string | null {
  for (const teil of (req.header('cookie') ?? '').split(';')) {
    const [k, ...v] = teil.trim().split('=');
    if (k === name) return v.join('=') || null;
  }
  return null;
}

/** Sitzungs-Cookie: nur für diese Website (HttpOnly, SameSite=Lax, im Betrieb nur über HTTPS). */
export function sitzungCookieSetzen(res: Response, wert: string, sekunden: number) {
  const sicher = process.env.NODE_ENV === 'production' ? '; Secure' : '';
  res.append('Set-Cookie', `${SITZUNG_COOKIE}=${wert}; Path=/; HttpOnly; SameSite=Lax${sicher}; Max-Age=${sekunden}`);
}

/** Schreibende Anfragen von fremden Websites abweisen (zusätzlich zu SameSite=Lax). */
function vonFremderSeite(req: Request): boolean {
  if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') return false;
  const site = req.header('sec-fetch-site');
  if (site && site !== 'same-origin' && site !== 'none') return true;
  const origin = req.header('origin');
  if (!origin) return false;
  try { return new URL(origin).host !== req.get('host'); } catch { return true; }
}

export const devModus = () => process.env.AUTH_MODUS === 'dev';

/**
 * Anmeldung der CRM-Benutzer.
 * - Normalfall: Sitzung im Cookie upl_sitzung, entstanden über E-Mail + Passwort oder Microsoft 365 (siehe anmeldung.controller.ts).
 * - AUTH_MODUS=dev: Zusätzlich darf der Kopf "X-Benutzer" (E-Mail-Adresse) den Benutzer wählen. Nur für Entwicklung, Tests und
 *   den Testzugang mit erfundenen Daten.
 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(private readonly db: DbService) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest<AngemeldeteAnfrage>();
    const email = devModus() ? req.header('x-benutzer') : undefined;
    if (email) {
      const id = await this.db.benutzerPerEmail(email);
      if (!id) throw new UnauthorizedException('Unbekannter oder inaktiver Benutzer.');
      req.benutzerId = id;
      return true;
    }
    const token = cookieLesen(req, SITZUNG_COOKIE);
    if (token && /^[A-Za-z0-9_-]{30,100}$/.test(token)) {
      if (vonFremderSeite(req)) throw new ForbiddenException('Anfrage von einer fremden Website abgelehnt.');
      const hash = sha256(token);
      const { rows } = await this.db.system('select app.sitzung_pruefen($1, $2::interval) as id', [hash, `${SITZUNG_LEERLAUF_STUNDEN} hours`]);
      if (rows[0]?.id) {
        req.benutzerId = rows[0].id;
        req.sitzungHash = hash;
        return true;
      }
      throw new UnauthorizedException('Sitzung abgelaufen. Bitte neu anmelden.');
    }
    throw new UnauthorizedException('Bitte anmelden.');
  }
}

export const BenutzerId = createParamDecorator(
  (_: unknown, ctx: ExecutionContext) => ctx.switchToHttp().getRequest<AngemeldeteAnfrage>().benutzerId!,
);

/** SHA-256 der aktuellen Sitzung (null bei X-Benutzer im Entwicklungsmodus). */
export const SitzungHash = createParamDecorator(
  (_: unknown, ctx: ExecutionContext) => ctx.switchToHttp().getRequest<AngemeldeteAnfrage>().sitzungHash ?? null,
);
