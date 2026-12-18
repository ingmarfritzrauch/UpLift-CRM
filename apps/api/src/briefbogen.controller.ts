import { BadRequestException, Body, Controller, Delete, Get, HttpCode, NotFoundException, Param, Post, Put, Query, Req, Res, UseGuards } from '@nestjs/common';
import type { Request, Response } from 'express';
import type { PoolClient } from 'pg';
import { AuthGuard, BenutzerId } from './auth';
import { Bereich } from './bereich';
import { DbService } from './db.service';
import { felder, uuid } from './eingabe';
import { MEDIUM_TYPEN } from './studio.controller';
import { ablageAufraeumen, dateiInhalt, pufferAblegen } from './dateiablage';

/**
 * Briefbogen je Mandant: Angaben für die Fußzeile von Briefen und Angeboten (Handelsregister, Geschäftsführung,
 * Steuernummern, zwei Bankverbindungen, Zusatz) und Siegel/Zertifikate als Bilder. Lesen: alle mit Rolle im Mandanten;
 * ändern: Mandantenleiter und Administratoren (Row-Level-Security, siehe db/migrations/019_briefbogen.sql).
 */

export const BRIEFBOGEN_FELDER = ['gf_titel', 'gf', 'hr', 'steuernr', 'ustid', 'bank', 'bic', 'iban', 'bank2', 'bic2', 'iban2', 'zusatz'] as const;
export type Briefbogen = Partial<Record<(typeof BRIEFBOGEN_FELDER)[number], string | null>>;
const SIEGEL_TYPEN = ['image/png', 'image/jpeg', 'image/webp'];
const SIEGEL_MAX = 1024 * 1024;
const SIEGEL_ANZAHL = 12;

/** Fußzeilendaten (der Gesellschaft, sonst Standard) und Siegelbilder eines Mandanten, für das Angebots-PDF. */
export async function briefbogenLaden(c: PoolClient, mandant: string, gesellschaft?: string | null) {
  const daten = ((await c.query(
    `select ${BRIEFBOGEN_FELDER.join(', ')} from app.briefbogen where mandant_id = $1 and gesellschaft in ($2, '')
     order by gesellschaft = '' limit 1`, [mandant, gesellschaft ?? ''])).rows[0] ?? {}) as Briefbogen;
  const siegel = (await c.query('select mime, sha256, inhalt from app.briefbogen_siegel where mandant_id = $1 order by reihe, erstellt_am', [mandant]))
    .rows.filter((r) => r.mime !== 'image/webp') as { mime: string; sha256: string; inhalt: Buffer | null }[]; // pdfkit kann nur PNG und JPEG
  // Siegel liegen in der Dateiablage (ältere noch in der Datenbank); fehlt eine Datei, bleibt das Siegel weg statt das PDF zu verhindern.
  const bilder = await Promise.all(siegel.map((s) => dateiInhalt(s, SIEGEL_MAX).catch(() => null)));
  return { daten, siegel: bilder.filter((x): x is Buffer => !!x) };
}

function gesellschaftWert(v: unknown) {
  const g = v == null ? '' : String(v).trim();
  if (g.length > 20) throw new BadRequestException('gesellschaft ist zu lang.');
  return g;
}

async function ansicht(c: PoolClient, mandant: string, gesellschaft: string) {
  const daten = (await c.query(`select ${BRIEFBOGEN_FELDER.join(', ')}, geaendert_am from app.briefbogen where mandant_id = $1 and gesellschaft = $2`,
    [mandant, gesellschaft])).rows[0] ?? null;
  const gesellschaften = (await c.query(
    `select g from (select gesellschaft as g from app.kundenkonto where mandant_id = $1
                    union select gesellschaft from app.briefbogen where mandant_id = $1) x where g <> '' order by g`, [mandant])).rows.map((r) => r.g as string);
  const siegel = (await c.query('select id, reihe, mime from app.briefbogen_siegel where mandant_id = $1 order by reihe, erstellt_am', [mandant])).rows;
  const bearbeiten = (await c.query('select app.darf_loeschen($1) as ok', [mandant])).rows[0].ok as boolean;
  return { gesellschaft, gesellschaften, daten: daten ?? Object.fromEntries(BRIEFBOGEN_FELDER.map((f) => [f, null])), siegel, bearbeiten };
}

async function darf(c: PoolClient, mandant: string) {
  if (!(await c.query('select app.darf_loeschen($1) as ok', [mandant])).rows[0].ok) {
    throw new NotFoundException('Nur Mandantenleiter und Administratoren pflegen den Briefbogen.');
  }
}

@Controller('api/briefbogen')
@UseGuards(AuthGuard)
export class BriefbogenController {
  constructor(private readonly db: DbService) {}

  @Bereich('einstellungen')
  @Get()
  laden(@BenutzerId() b: string, @Query('mandant') mandant?: string, @Query('gesellschaft') gRoh?: string) {
    const m = uuid(mandant, 'mandant');
    const g = gesellschaftWert(gRoh);
    return this.db.alsBenutzer(b, (c) => ansicht(c, m, g));
  }

  @Bereich('einstellungen')
  @Put()
  speichern(@BenutzerId() b: string, @Body() body: unknown) {
    const w = felder(body, ['mandant_id', 'gesellschaft', ...BRIEFBOGEN_FELDER], ['mandant_id']);
    const m = uuid(w.mandant_id, 'mandant_id');
    const g = gesellschaftWert(w.gesellschaft);
    const werte = BRIEFBOGEN_FELDER.map((f) => {
      const v = w[f] == null ? null : String(w[f]);
      const max = f === 'zusatz' ? 1000 : 200;
      if (v && v.length > max) throw new BadRequestException(`${f} ist zu lang (höchstens ${max} Zeichen).`);
      return v;
    });
    return this.db.alsBenutzer(b, async (c) => {
      await darf(c, m);
      await c.query(
        `insert into app.briefbogen (mandant_id, gesellschaft, ${BRIEFBOGEN_FELDER.join(', ')})
         values ($1, $2, ${BRIEFBOGEN_FELDER.map((_, i) => `$${i + 3}`).join(', ')})
         on conflict (mandant_id, gesellschaft) do update set ${BRIEFBOGEN_FELDER.map((f) => `${f} = excluded.${f}`).join(', ')},
           geaendert_von = app.aktueller_benutzer(), geaendert_am = now()`,
        [m, g, ...werte]);
      return ansicht(c, m, g);
    });
  }

  /** Siegel hochladen: PNG, JPEG oder WebP bis 1 MB als Anfragekörper. Es wird hinten angehängt. */
  @Bereich('einstellungen')
  @Post(':mandant/siegel')
  @HttpCode(200)
  async siegelHochladen(@BenutzerId() b: string, @Param('mandant') mRoh: string, @Req() req: Request) {
    const m = uuid(mRoh, 'mandant');
    const typ = String(req.header('content-type') ?? '').split(';')[0].trim().toLowerCase();
    const inhalt = req.body;
    if (!SIEGEL_TYPEN.includes(typ) || !Buffer.isBuffer(inhalt) || !MEDIUM_TYPEN[typ](inhalt)) {
      throw new BadRequestException('Bitte ein Bild (PNG, JPEG oder WebP) hochladen.');
    }
    if (inhalt.length > SIEGEL_MAX) throw new BadRequestException('Das Bild ist größer als 1 MB.');
    // Bild in die Dateiablage, in der Datenbank nur Prüfsumme und Typ.
    const sha = await pufferAblegen(inhalt);
    return this.db.alsBenutzer(b, async (c) => {
      await darf(c, m);
      const n = (await c.query('select count(*)::int as n, coalesce(max(reihe), -1) + 1 as naechste from app.briefbogen_siegel where mandant_id = $1', [m])).rows[0];
      if (n.n >= SIEGEL_ANZAHL) throw new BadRequestException(`Höchstens ${SIEGEL_ANZAHL} Siegel je Mandant.`);
      await c.query('insert into app.briefbogen_siegel (mandant_id, reihe, mime, sha256) values ($1, $2, $3, $4)', [m, n.naechste, typ, sha]);
      return ansicht(c, m, '');
    }).catch(async (f) => { await ablageAufraeumen(this.db, sha); throw f; });
  }

  /** Siegel als Bild (für die Vorschau in den Einstellungen). */
  @Get('siegel/:id')
  async siegel(@BenutzerId() b: string, @Param('id') idRoh: string, @Res() res: Response) {
    const id = uuid(idRoh);
    const s = await this.db.alsBenutzer(b, async (c) => {
      const r = (await c.query('select mime, sha256, inhalt from app.briefbogen_siegel where id = $1', [id])).rows[0];
      if (!r) throw new NotFoundException('Siegel nicht gefunden.');
      return r as { mime: string; sha256: string; inhalt: Buffer | null };
    });
    const inhalt = await dateiInhalt(s, SIEGEL_MAX);
    res.set({ 'Content-Type': s.mime, 'Cache-Control': 'private, max-age=300', 'Content-Security-Policy': "default-src 'none'; sandbox" });
    res.send(inhalt);
  }

  @Delete('siegel/:id')
  async siegelLoeschen(@BenutzerId() b: string, @Param('id') idRoh: string) {
    const id = uuid(idRoh);
    const { sha, ergebnis } = await this.db.alsBenutzer(b, async (c) => {
      const r = await c.query('delete from app.briefbogen_siegel where id = $1 returning mandant_id, sha256', [id]);
      if (!r.rows[0]) throw new NotFoundException('Siegel nicht gefunden oder keine Berechtigung.');
      return { sha: r.rows[0].sha256 as string | null, ergebnis: await ansicht(c, r.rows[0].mandant_id, '') };
    });
    await ablageAufraeumen(this.db, sha);
    return ergebnis;
  }
}
