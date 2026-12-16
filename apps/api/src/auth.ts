import {
  CanActivate, ExecutionContext, Injectable, UnauthorizedException, createParamDecorator,
} from '@nestjs/common';
import type { Request } from 'express';
import { DbService } from './db.service';

type AngemeldeteAnfrage = Request & { benutzerId?: string };

/**
 * Anmeldung.
 * AUTH_MODUS=dev: Der Benutzer wird über den Kopf "X-Benutzer" (E-Mail-Adresse) gewählt.
 *   Nur für Entwicklung und Tests mit Beispieldaten.
 * Produktion: Anmeldung über Microsoft 365 (Entra ID) – noch nicht umgesetzt,
 *   deshalb werden ohne AUTH_MODUS=dev alle Anfragen abgelehnt.
 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(private readonly db: DbService) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest<AngemeldeteAnfrage>();
    if (process.env.AUTH_MODUS !== 'dev') {
      throw new UnauthorizedException('Anmeldung über Microsoft 365 ist noch nicht eingerichtet.');
    }
    const email = req.header('x-benutzer');
    if (!email) throw new UnauthorizedException('Kopf X-Benutzer fehlt.');
    const id = await this.db.benutzerPerEmail(email);
    if (!id) throw new UnauthorizedException('Unbekannter oder inaktiver Benutzer.');
    req.benutzerId = id;
    return true;
  }
}

export const BenutzerId = createParamDecorator(
  (_: unknown, ctx: ExecutionContext) => ctx.switchToHttp().getRequest<AngemeldeteAnfrage>().benutzerId!,
);
