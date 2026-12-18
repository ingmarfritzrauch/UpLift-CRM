import {
  BadRequestException, Body, Controller, Delete, ForbiddenException, Get, HttpCode, NotFoundException, Param, Patch, Post, Query, UseGuards,
} from '@nestjs/common';
import type { PoolClient } from 'pg';
import { AuthGuard, BenutzerId } from './auth';
import { DbService } from './db.service';
import { uuid } from './eingabe';

/**
 * SaInt, der Betreuungsstatus (Migration 028): Regeln je Mandant, ab wie vielen Aktivitäten in welchem Zeitraum eine Firma,
 * ein Projekt oder ein Verkauf gut betreut, mittel oder vernachlässigt ist. Die Regeln sehen und pflegen nur Administratoren
 * (Ingmar, 18.12.2026). Den Status selbst liefert app.betreuung() in Listen und Karten für alle, die den Datensatz sehen.
 */
export const BETREUUNG_STATUS = ['gut', 'mittel', 'vernachlaessigt'] as const;
export const BETREUUNG_BEREICHE = ['firma', 'projekt', 'verkauf'] as const;
const TYPEN = ['termin', 'telefonat', 'aufgabe', 'notiz', 'dokument'];

/** Filterwert aus der Abfrage prüfen (leer = kein Filter). */
export function betreuungFilter(v: unknown): string | null {
  if (v == null || v === '') return null;
  if (!BETREUUNG_STATUS.includes(v as never)) throw new BadRequestException('betreuung muss gut, mittel oder vernachlaessigt sein.');
  return v as string;
}

const AUSWAHL = `select id, mandant_id, bereich, kategorie, zeitraum_tage, gut_ab, mittel_ab, typen::text[] as typen, nur_erledigte
  from app.betreuung_regel`;

type Regel = { bereich?: string; kategorie?: string | null; zeitraum_tage?: number; gut_ab?: number; mittel_ab?: number; typen?: string[]; nur_erledigte?: boolean };

function pruefen(body: unknown, neu: boolean): Regel {
  if (!body || typeof body !== 'object') throw new BadRequestException('Angaben fehlen.');
  const b = body as Record<string, unknown>;
  const r: Regel = {};
  if (neu || 'bereich' in b) {
    if (!BETREUUNG_BEREICHE.includes(b.bereich as never)) throw new BadRequestException('bereich muss firma, projekt oder verkauf sein.');
    r.bereich = b.bereich as string;
  }
  if ('kategorie' in b) {
    if (b.kategorie != null && typeof b.kategorie !== 'string') throw new BadRequestException('kategorie muss Text sein.');
    const k = typeof b.kategorie === 'string' ? b.kategorie.trim() : '';
    if (k.length > 100) throw new BadRequestException('Die Kategorie ist zu lang (höchstens 100 Zeichen).');
    r.kategorie = k || null;
  }
  const zahl = (feld: 'zeitraum_tage' | 'gut_ab' | 'mittel_ab', min: number, max: number) => {
    if (!(feld in b)) { if (neu) throw new BadRequestException(`${feld} fehlt.`); return; }
    const n = Number(b[feld]);
    if (!Number.isInteger(n) || n < min || n > max) throw new BadRequestException(`${feld} muss eine ganze Zahl von ${min} bis ${max} sein.`);
    r[feld] = n;
  };
  zahl('zeitraum_tage', 7, 730); zahl('gut_ab', 1, 1000); zahl('mittel_ab', 1, 1000);
  if ('typen' in b) {
    if (!Array.isArray(b.typen) || !b.typen.length || b.typen.some((t) => !TYPEN.includes(t as string))) {
      throw new BadRequestException(`typen muss eine nicht leere Liste aus ${TYPEN.join(', ')} sein.`);
    }
    r.typen = [...new Set(b.typen as string[])];
  }
  if ('nur_erledigte' in b) {
    if (typeof b.nur_erledigte !== 'boolean') throw new BadRequestException('nur_erledigte muss true oder false sein.');
    r.nur_erledigte = b.nur_erledigte;
  }
  return r;
}

const fehler = (e: unknown): never => {
  const code = (e as { code?: string }).code;
  if (code === '23505') throw new BadRequestException('Für diese Kategorie gibt es schon eine Regel.');
  if (code === '23514') throw new BadRequestException('„Gut betreut ab“ muss größer sein als „mittel ab“.');
  throw e;
};

async function darfAendern(c: PoolClient, m: string) {
  if (!(await c.query('select app.ist_mandant_admin($1) as ok', [m])).rows[0].ok) {
    throw new ForbiddenException('SaInt-Regeln sehen und pflegen nur Administratoren.');
  }
}

@Controller('api')
@UseGuards(AuthGuard)
export class BetreuungController {
  constructor(private readonly db: DbService) {}

  /** Regeln des Mandanten mit den Kategorien und Projektarten, die zur Wahl stehen. */
  @Get('betreuung/regeln')
  regeln(@BenutzerId() b: string, @Query('mandant') mRoh: string) {
    const m = uuid(mRoh, 'mandant');
    return this.db.alsBenutzer(b, async (c) => {
      await darfAendern(c, m);
      const recht = true;
      const regeln = (await c.query(`${AUSWAHL} where mandant_id = $1 order by bereich, kategorie nulls last`, [m])).rows;
      const kategorien = (await c.query(
        `select distinct btrim(kategorie) as k from app.firma where mandant_id = $1 and btrim(coalesce(kategorie, '')) <> '' order by 1`, [m],
      )).rows.map((r) => r.k as string);
      const projektarten = (await c.query('select name from app.projektart order by reihe, name')).rows.map((r) => r.name as string);
      return { darf_aendern: recht, regeln, kategorien, projektarten };
    });
  }

  @Post('betreuung/regeln')
  anlegen(@BenutzerId() b: string, @Body() body: unknown) {
    const m = uuid((body as Record<string, unknown> | null)?.mandant_id, 'mandant_id');
    const r = pruefen(body, true);
    return this.db.alsBenutzer(b, async (c) => {
      await darfAendern(c, m);
      const { rows } = await c.query(
        `insert into app.betreuung_regel (mandant_id, bereich, kategorie, zeitraum_tage, gut_ab, mittel_ab, typen, nur_erledigte)
         values ($1, $2, $3, $4, $5, $6, coalesce($7::app.aktivitaet_typ[], '{termin,telefonat}'), coalesce($8, false)) returning id`,
        [m, r.bereich, r.kategorie ?? null, r.zeitraum_tage, r.gut_ab, r.mittel_ab, r.typen ?? null, r.nur_erledigte ?? null],
      ).catch(fehler);
      return (await c.query(`${AUSWAHL} where id = $1`, [rows[0].id])).rows[0];
    });
  }

  @Patch('betreuung/regeln/:id')
  aendern(@BenutzerId() b: string, @Param('id') idRoh: string, @Body() body: unknown) {
    const id = uuid(idRoh);
    const r = pruefen(body, false);
    delete r.bereich;
    const spalten = Object.keys(r) as (keyof Regel)[];
    if (!spalten.length) throw new BadRequestException('Nichts zu ändern.');
    return this.db.alsBenutzer(b, async (c) => {
      const alt = (await c.query('select mandant_id from app.betreuung_regel where id = $1', [id])).rows[0];
      if (!alt) throw new NotFoundException('Regel nicht gefunden.');
      await darfAendern(c, alt.mandant_id);
      await c.query(
        `update app.betreuung_regel set ${spalten.map((s, i) => `${s} = $${i + 2}${s === 'typen' ? '::app.aktivitaet_typ[]' : ''}`).join(', ')} where id = $1`,
        [id, ...spalten.map((s) => r[s])],
      ).catch(fehler);
      return (await c.query(`${AUSWAHL} where id = $1`, [id])).rows[0];
    });
  }

  @Delete('betreuung/regeln/:id')
  @HttpCode(204)
  async loeschen(@BenutzerId() b: string, @Param('id') idRoh: string) {
    const id = uuid(idRoh);
    await this.db.alsBenutzer(b, async (c) => {
      const alt = (await c.query('select mandant_id from app.betreuung_regel where id = $1', [id])).rows[0];
      if (!alt) throw new NotFoundException('Regel nicht gefunden.');
      await darfAendern(c, alt.mandant_id);
      await c.query('delete from app.betreuung_regel where id = $1', [id]);
    });
  }
}
