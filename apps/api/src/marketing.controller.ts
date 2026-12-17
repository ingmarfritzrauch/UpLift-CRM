import {
  BadRequestException, Body, Controller, Delete, Get, HttpCode, NotFoundException, Param, Patch, Post, Query, UseGuards,
} from '@nestjs/common';
import type { PoolClient } from 'pg';
import { AuthGuard, BenutzerId } from './auth';
import { Bereich } from './bereich';
import { DbService } from './db.service';
import { felder, setzen, uuid } from './eingabe';
import { nichtsGetroffen } from './firmen.controller';
import { betrag } from './projekte.controller';

const FELDER = ['jahr', 'name', 'betrag', 'verantwortlich_id', 'notiz'] as const;

function budgetFelder(body: unknown, pflicht: string[]) {
  const w = felder(body, FELDER, pflicht);
  if (w.jahr != null && (!Number.isInteger(Number(w.jahr)) || Number(w.jahr) < 2000 || Number(w.jahr) > 2100)) {
    throw new BadRequestException('jahr ist ungültig.');
  }
  if ('betrag' in w) w.betrag = betrag(w.betrag, 'betrag');
  if (w.verantwortlich_id != null) uuid(w.verantwortlich_id, 'verantwortlich_id');
  return w;
}

/**
 * Je Marketing-Budget: vergeben, an Projekte verteilt, Ist, offene Aufträge, geplant,
 * Gesamtausgaben (Ist + offene Aufträge), Prognose (+ geplant) und verfügbar (Budget − Gesamtausgaben).
 */
const STAND = `
  select s.budget_id as id, s.mandant_id, s.jahr, s.name, s.budget, s.projektbudgets, s.ist, s.offen, s.geplant, s.projekte,
         (s.ist + s.offen) as ausgaben, (s.ist + s.offen + s.geplant) as prognose, s.budget - (s.ist + s.offen) as verfuegbar,
         b.verantwortlich_id, v.name as verantwortlich, b.notiz
  from app.marketing_stand s
  join app.marketing_budget b on b.id = s.budget_id
  left join app.benutzer v on v.id = b.verantwortlich_id`;

async function eines(c: PoolClient, id: string) {
  const { rows } = await c.query(`${STAND} where s.budget_id = $1`, [id]);
  if (!rows[0]) throw new NotFoundException('Marketing-Budget nicht gefunden.');
  return rows[0];
}

@Controller('api')
@UseGuards(AuthGuard)
export class MarketingController {
  constructor(private readonly db: DbService) {}

  /** Übersicht für das Dashboard: alle Marketing-Budgets eines Mandanten in einem Jahr mit Summen. */
  @Get('marketing')
  uebersicht(@BenutzerId() b: string, @Query('mandant') mandant?: string, @Query('jahr') jahrRoh?: string) {
    const m = uuid(mandant, 'mandant');
    const jahr = jahrRoh ? Number(jahrRoh) : new Date().getFullYear();
    if (!Number.isInteger(jahr) || jahr < 2000 || jahr > 2100) throw new BadRequestException('jahr ist ungültig.');
    return this.db.alsBenutzer(b, async (c) => {
      const budgets = await c.query(`${STAND} where s.mandant_id = $1 and s.jahr = $2 order by s.name`, [m, jahr]);
      const jahre = await c.query(
        'select distinct jahr from app.marketing_budget where mandant_id = $1 union select $2::int order by 1 desc', [m, jahr]);
      const ohne = await c.query(
        `select count(*)::int as projekte, coalesce(sum(s.ist + s.offen), 0) as ausgaben
         from app.projekt p join app.projekt_stand s on s.projekt_id = p.id
         where p.mandant_id = $1 and p.marketing_budget_id is null and p.status <> 'abgeschlossen'`, [m]);
      const recht = await c.query('select app.darf_loeschen($1) as vergeben', [m]);
      const sum = (k: string) => budgets.rows.reduce((s, r) => s + Number(r[k]), 0);
      const summe = Object.fromEntries(
        ['budget', 'projektbudgets', 'ist', 'offen', 'geplant', 'ausgaben', 'prognose', 'verfuegbar'].map((k) => [k, Math.round(sum(k) * 100) / 100]));
      return {
        jahr, jahre: jahre.rows.map((r) => r.jahr), budgets: budgets.rows, summe,
        ohne_budget: ohne.rows[0], rechte: { vergeben: recht.rows[0].vergeben },
      };
    });
  }

  @Bereich('dashboard')
  @Post('marketing-budgets')
  anlegen(@BenutzerId() b: string, @Body() body: unknown) {
    const w = budgetFelder(body, ['jahr', 'name', 'betrag']);
    const werte: Record<string, unknown> = { ...w, mandant_id: uuid((body as Record<string, unknown>).mandant_id, 'mandant_id') };
    const spalten = Object.keys(werte);
    return this.db.alsBenutzer(b, async (c) => {
      const { rows } = await c.query(
        `insert into app.marketing_budget (${spalten.join(', ')}) values (${spalten.map((_, i) => `$${i + 1}`).join(', ')}) returning id`,
        spalten.map((s) => werte[s]),
      );
      return eines(c, rows[0].id);
    });
  }

  @Patch('marketing-budgets/:id')
  aendern(@BenutzerId() b: string, @Param('id') idRoh: string, @Body() body: unknown) {
    const id = uuid(idRoh);
    const w = budgetFelder(body, []);
    for (const p of ['jahr', 'name', 'betrag']) if (p in w && w[p] == null) throw new BadRequestException(`Feld ${p} darf nicht leer sein.`);
    if (!Object.keys(w).length) throw new BadRequestException('Nichts zu ändern.');
    const { sql, params } = setzen(w, 2);
    return this.db.alsBenutzer(b, async (c) => {
      const r = await c.query(`update app.marketing_budget set ${sql} where id = $1`, [id, ...params]);
      if (!r.rowCount) await nichtsGetroffen(c, 'marketing_budget', id);
      return eines(c, id);
    });
  }

  /** Löscht das Budget; zugeordnete Projekte bleiben erhalten und verlieren nur die Zuordnung. */
  @Delete('marketing-budgets/:id')
  @HttpCode(204)
  async loeschen(@BenutzerId() b: string, @Param('id') idRoh: string) {
    const id = uuid(idRoh);
    await this.db.alsBenutzer(b, async (c) => {
      const r = await c.query('delete from app.marketing_budget where id = $1', [id]);
      if (!r.rowCount) await nichtsGetroffen(c, 'marketing_budget', id);
    });
  }
}
