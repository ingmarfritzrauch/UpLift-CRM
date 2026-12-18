import {
  BadRequestException, CanActivate, Controller, ExecutionContext, Get, GoneException, Injectable, NotFoundException, Param, Query, Res,
  UnauthorizedException, UseGuards, createParamDecorator,
} from '@nestjs/common';
import { createHash } from 'node:crypto';
import type { Request, Response } from 'express';
import { DbService } from './db.service';
import { OPENAPI } from './openapi';
import { uuid } from './eingabe';
import { mediumSenden } from './dateiablage';

/**
 * Öffentliche Schnittstelle (Version 1) für andere Systeme, z. B. NAV.
 * Anmeldung mit einem API-Schlüssel des Mandanten:
 *   Authorization: Bearer upl_…   oder   X-API-Key: upl_…
 * Ein Schlüssel gehört genau einem Mandanten und sieht nur dessen Fotos (eigene und ihm zugeordnete).
 */
type SchluesselAnfrage = Request & { apiMandant?: string };

export const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

export function schluesselAusAnfrage(req: Request): string | null {
  const auth = req.header('authorization') ?? '';
  if (/^Bearer\s+/i.test(auth)) return auth.replace(/^Bearer\s+/i, '').trim();
  return req.header('x-api-key')?.trim() || null;
}

@Injectable()
export class ApiSchluesselGuard implements CanActivate {
  constructor(private readonly db: DbService) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest<SchluesselAnfrage>();
    const schluessel = schluesselAusAnfrage(req);
    if (!schluessel) throw new UnauthorizedException('API-Schlüssel fehlt (Authorization: Bearer … oder X-API-Key).');
    if (!/^upl_[A-Za-z0-9_-]{20,100}$/.test(schluessel)) throw new UnauthorizedException('API-Schlüssel ist ungültig.');
    const m = await this.db.apiAnmelden(sha256(schluessel));
    if (!m) throw new UnauthorizedException('API-Schlüssel ist unbekannt oder widerrufen.');
    req.apiMandant = m;
    return true;
  }
}

export const ApiMandant = createParamDecorator(
  (_: unknown, ctx: ExecutionContext) => ctx.switchToHttp().getRequest<SchluesselAnfrage>().apiMandant!,
);

/** Zeitpunkt für geaendert_seit: ISO 8601 (z. B. 2026-12-01 oder 2026-12-01T08:00:00Z). */
function zeitpunkt(v: string | undefined): string | null {
  if (v == null || v === '') return null;
  const d = new Date(v);
  if (!/^\d{4}-\d{2}-\d{2}/.test(v) || Number.isNaN(d.getTime())) {
    throw new BadRequestException('geaendert_seit muss ein Datum im Format JJJJ-MM-TT oder ein ISO-Zeitpunkt sein.');
  }
  return d.toISOString();
}

function janein(v: string | undefined, feld: string): boolean {
  if (v == null || v === '' || v === '0' || v === 'false') return false;
  if (v === '1' || v === 'true') return true;
  throw new BadRequestException(`${feld} muss 1 oder 0 sein.`);
}

/** Artikelnummer: wie im ERP, ohne Steuerzeichen, höchstens 50 Zeichen. */
function artikelnr(v: string | undefined): string | null {
  if (v == null || v === '') return null;
  const t = v.trim();
  if (!t || t.length > 50 || /[\u0000-\u001f\u007f]/.test(t)) throw new BadRequestException('artikel ist ungültig.');
  return t;
}

/** OpenAPI-Beschreibung, ohne Schlüssel abrufbar. */
@Controller('api/v1')
export class SchnittstelleDokuController {
  @Get('openapi.json')
  openapi() {
    return OPENAPI;
  }
}

@Controller('api/v1')
@UseGuards(ApiSchluesselGuard)
export class SchnittstelleController {
  constructor(private readonly db: DbService) {}

  /** Wer bin ich: Mandant des Schlüssels. Zum Testen der Verbindung. */
  @Get('mandant')
  async mandant(@ApiMandant() m: string) {
    const { rows } = await this.db.system('select * from app.api_mandant($1)', [m]);
    return rows[0];
  }

  /**
   * Medien des Mandanten mit Artikelnummer (Fotos und alle anderen Studio-Dateitypen), nur Dateien bis 25 MB.
   *   artikel=10012          nur Fotos zu dieser Artikelnummer
   *   geaendert_seit=…       nur seitdem neue oder geänderte Fotos (für den regelmäßigen Abgleich)
   *   alle=1                 auch gesperrte Fotos (ohne oder mit abgelaufener Lizenz), damit NAV sie entfernen kann
   * Mit geaendert_seit enthält die Antwort zusätzlich die seitdem gelöschten Fotos.
   */
  @Get('fotos')
  async fotos(@ApiMandant() m: string, @Res({ passthrough: true }) res: Response,
    @Query('artikel') artikel?: string, @Query('geaendert_seit') seit?: string, @Query('alle') alle?: string) {
    const s = zeitpunkt(seit);
    const a = artikelnr(artikel);
    const stand = new Date().toISOString();
    const { rows } = await this.db.system('select * from app.api_fotos($1, $2, $3, $4)', [m, s, a, janein(alle, 'alle')]);
    const geloescht = s ? (await this.db.system('select * from app.api_fotos_geloescht($1, $2)', [m, s])).rows : [];
    res.setHeader('Cache-Control', 'no-store');
    return {
      mandant_id: m,
      stand,
      anzahl: rows.length,
      fotos: rows.map((r) => ({
        ...r,
        groesse: Number(r.groesse),
        rechte_bis: r.rechte_bis ? toDatum(r.rechte_bis) : null,
        datei_url: `/api/v1/fotos/${r.id}/datei`,
      })),
      ...(s ? { geloescht: geloescht.filter((g) => !a || g.artikelnummern.some((x: string) => x.toLowerCase() === a.toLowerCase())) } : {}),
    };
  }

  /** Datei eines Mediums. Gesperrte (Rechte fehlen oder abgelaufen): 410. */
  @Get('fotos/:id/datei')
  async datei(@ApiMandant() m: string, @Param('id') idRoh: string, @Res() res: Response) {
    const id = uuid(idRoh);
    const { rows } = await this.db.system('select * from app.api_foto_datei($1, $2)', [m, id]);
    const d = rows[0];
    if (!d) throw new NotFoundException('Foto nicht gefunden.');
    if (!d.verwendbar) throw new GoneException('Für dieses Foto liegen keine gültigen Nutzungsrechte vor.');
    senden(res, d);
  }

  /**
   * Das Foto zu einer Artikelnummer direkt als Datei (das zuletzt geänderte verwendbare; Bilder vor anderen Dateitypen).
   * Praktisch für den Import in die Artikelkarte von NAV.
   */
  @Get('artikel/:nr/foto')
  async artikelFoto(@ApiMandant() m: string, @Param('nr') nrRoh: string, @Res() res: Response) {
    const nr = artikelnr(nrRoh)!;
    const { rows } = await this.db.system('select id from app.api_fotos($1, null, $2, false) order by mime_typ like \'image/%\' desc, geaendert_am desc limit 1', [m, nr]);
    if (!rows[0]) throw new NotFoundException('Kein verwendbares Foto zu dieser Artikelnummer.');
    const d = (await this.db.system('select * from app.api_foto_datei($1, $2)', [m, rows[0].id])).rows[0];
    res.setHeader('X-Foto-Id', rows[0].id);
    senden(res, d);
  }
}

function toDatum(d: Date | string): string {
  if (typeof d === 'string') return d.slice(0, 10);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function senden(res: Response, d: { datei_name: string; mime_typ: string; sha256: string; inhalt: Buffer | null }) {
  // Aus der Datenbank (ältere Datensätze) oder aus der Dateiablage.
  mediumSenden(res, d, {
    'Content-Disposition': `inline; filename*=UTF-8''${encodeURIComponent(d.datei_name)}`,
    'ETag': `"${d.sha256}"`, 'Cache-Control': 'private, no-cache', 'Content-Security-Policy': "default-src 'none'; sandbox",
  });
}
