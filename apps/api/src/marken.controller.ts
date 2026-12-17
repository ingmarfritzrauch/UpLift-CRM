import {
  BadRequestException, Body, Controller, Delete, Get, HttpCode, NotFoundException, Param, Patch, Post, Put, Query, UseGuards,
} from '@nestjs/common';
import { AuthGuard, BenutzerId } from './auth';
import type { PoolClient } from 'pg';
import { DbService } from './db.service';
import { felder, uuid } from './eingabe';

/**
 * Markenlisten je Mandant (Migration 025): Herstellermarke, R&S Eigenmarke, Kundenmarke.
 * Lesen darf jeder im Mandanten, pflegen Mandantenleiter und Administratoren.
 */
export const MARKEN_ARTEN = ['hersteller', 'eigenmarke', 'kunde'] as const;
/** Feld am Datensatz je Liste. */
export const MARKEN_FELDER = ['herstellermarke_id', 'eigenmarke_id', 'kundenmarke_id'] as const;

const AUSWAHL = `select k.id, k.mandant_id, k.art, k.name, k.aktiv,
  ((select count(*) from app.aktivitaet a where k.id in (a.herstellermarke_id, a.eigenmarke_id, a.kundenmarke_id))
   + (select count(*) from app.projekt p where k.id in (p.herstellermarke_id, p.eigenmarke_id, p.kundenmarke_id)))::int as verwendet
  from app.marke k`;

function pruefen(body: unknown, pflicht: string[]) {
  const w = felder(body, ['art', 'name', 'aktiv'], pflicht);
  if (w.art != null && !MARKEN_ARTEN.includes(w.art as never)) throw new BadRequestException('art muss hersteller, eigenmarke oder kunde sein.');
  if (w.name != null && String(w.name).length > 100) throw new BadRequestException('Der Name ist zu lang (höchstens 100 Zeichen).');
  if (w.aktiv != null && typeof w.aktiv !== 'boolean') throw new BadRequestException('aktiv muss true oder false sein.');
  return w;
}

const TERMINARTEN = ['kundentermin', 'verkostung', 'messe', 'schulung', 'intern'];
const STANDARD_PROJEKTARTEN = ['Marketingkampagne', 'Produktentwicklung', 'Listung'];

/** Bei welchen Terminarten und Projektarten die Markenfelder erscheinen; ohne Eintrag die Vorgabe. */
async function anzeige(c: PoolClient, m: string): Promise<{ terminarten: string[]; projektarten: string[]; gespeichert: boolean }> {
  const r = (await c.query('select terminarten, projektarten from app.marken_anzeige where mandant_id = $1', [m])).rows[0];
  if (r) return { terminarten: r.terminarten, projektarten: r.projektarten, gespeichert: true };
  const pa = (await c.query('select id from app.projektart where name = any ($1)', [STANDARD_PROJEKTARTEN])).rows.map((x) => x.id as string);
  return { terminarten: ['verkostung'], projektarten: pa, gespeichert: false };
}

function liste(v: unknown, feld: string): string[] {
  if (!Array.isArray(v) || v.length > 50 || v.some((x) => typeof x !== 'string')) throw new BadRequestException(`${feld} muss eine Liste sein.`);
  return [...new Set(v as string[])];
}

const doppelt = (e: unknown) => {
  if ((e as { code?: string }).code === '23505') throw new BadRequestException('Diese Marke steht schon in der Liste.');
  throw e;
};

@Controller('api')
@UseGuards(AuthGuard)
export class MarkenController {
  constructor(private readonly db: DbService) {}

  @Get('marken')
  liste(@BenutzerId() b: string, @Query('mandant') mRoh: string) {
    const m = uuid(mRoh, 'mandant');
    return this.db.alsBenutzer(b, async (c) => {
      const recht = (await c.query('select app.darf_loeschen($1) as ok', [m])).rows[0].ok;
      const { rows } = await c.query(`${AUSWAHL} where k.mandant_id = $1 order by k.art, lower(k.name)`, [m]);
      return { darf_aendern: recht, marken: rows, anzeige: await anzeige(c, m) };
    });
  }

  @Post('marken')
  anlegen(@BenutzerId() b: string, @Body() body: unknown) {
    const w = pruefen(body, ['art', 'name']);
    const m = uuid((body as Record<string, unknown>).mandant_id, 'mandant_id');
    return this.db.alsBenutzer(b, async (c) => {
      if (!(await c.query('select app.darf_loeschen($1) as ok', [m])).rows[0].ok) {
        throw new NotFoundException('Markenlisten pflegen Mandantenleiter und Administratoren.');
      }
      const { rows } = await c.query('insert into app.marke (mandant_id, art, name) values ($1, $2, $3) returning id', [m, w.art, w.name]).catch(doppelt);
      return (await c.query(`${AUSWAHL} where k.id = $1`, [rows[0].id])).rows[0];
    });
  }

  /** Umbenennen oder ausblenden (aktiv = false: nicht mehr wählbar, bestehende Zuordnungen bleiben). */
  @Patch('marken/:id')
  aendern(@BenutzerId() b: string, @Param('id') idRoh: string, @Body() body: unknown) {
    const id = uuid(idRoh);
    const w = pruefen(body, []);
    delete w.art;
    if (!Object.keys(w).length) throw new BadRequestException('Nichts zu ändern.');
    if ('name' in w && w.name == null) throw new BadRequestException('Der Name darf nicht leer sein.');
    const spalten = Object.keys(w);
    return this.db.alsBenutzer(b, async (c) => {
      const r = await c.query(`update app.marke set ${spalten.map((s, i) => `${s} = $${i + 2}`).join(', ')} where id = $1`,
        [id, ...spalten.map((s) => w[s])]).catch(doppelt);
      if (!r.rowCount) throw new NotFoundException('Marke nicht gefunden oder keine Berechtigung.');
      return (await c.query(`${AUSWAHL} where k.id = $1`, [id])).rows[0];
    });
  }

  /** Löschen; an Terminen und Projekten wird das Feld dann leer. */
  @Delete('marken/:id')
  @HttpCode(204)
  async loeschen(@BenutzerId() b: string, @Param('id') idRoh: string) {
    const id = uuid(idRoh);
    await this.db.alsBenutzer(b, async (c) => {
      const r = await c.query('delete from app.marke where id = $1', [id]);
      if (!r.rowCount) throw new NotFoundException('Marke nicht gefunden oder keine Berechtigung.');
    });
  }

  /** Bei welchen Terminarten und Projektarten die Markenfelder erscheinen (Mandantenleiter, Administratoren). */
  @Put('mandanten/:id/marken-anzeige')
  anzeigeSetzen(@BenutzerId() b: string, @Param('id') idRoh: string, @Body() body: unknown) {
    const m = uuid(idRoh, 'mandant');
    const roh = (body ?? {}) as Record<string, unknown>;
    const ta = liste(roh.terminarten, 'terminarten');
    if (ta.some((t) => !TERMINARTEN.includes(t))) throw new BadRequestException('Unbekannte Terminart.');
    const pa = liste(roh.projektarten, 'projektarten').map((x) => uuid(x, 'projektarten'));
    return this.db.alsBenutzer(b, async (c) => {
      if (!(await c.query('select app.darf_loeschen($1) as ok', [m])).rows[0].ok) {
        throw new NotFoundException('Das stellen Mandantenleiter und Administratoren ein.');
      }
      if ((await c.query('select count(*)::int as n from app.projektart where id = any ($1)', [pa])).rows[0].n !== pa.length) {
        throw new BadRequestException('Unbekannte Projektart.');
      }
      await c.query(
        `insert into app.marken_anzeige (mandant_id, terminarten, projektarten) values ($1, $2, $3)
         on conflict (mandant_id) do update set terminarten = excluded.terminarten, projektarten = excluded.projektarten`, [m, ta, pa]);
      return anzeige(c, m);
    });
  }
}
