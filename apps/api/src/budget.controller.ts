import { BadRequestException, Body, Controller, Get, Param, Put, Query, UseGuards } from '@nestjs/common';
import { AuthGuard, BenutzerId } from './auth';
import { Bereich } from './bereich';
import { DbService } from './db.service';
import { uuid } from './eingabe';
import { AUSWAHL, betrag } from './projekte.controller';

/**
 * Budget-Seite: alle Projekte eines Mandanten mit Budget oder Kosten, Summen,
 * Ist-Kosten je Monat und je Kostenart. Alle Beträge netto.
 */
@Controller('api')
@UseGuards(AuthGuard)
export class BudgetController {
  constructor(private readonly db: DbService) {}

  @Bereich('budget')
  @Get('budget')
  uebersicht(
    @BenutzerId() b: string,
    @Query('mandant') mandant?: string,
    @Query('jahr') jahrRoh?: string,
    @Query('projekte') auswahl?: string,
    @Query('projektart') artRoh?: string,
  ) {
    const m = uuid(mandant, 'mandant');
    const jahr = jahrRoh ? Number(jahrRoh) : null;
    if (jahr !== null && (!Number.isInteger(jahr) || jahr < 2000 || jahr > 2100)) throw new BadRequestException('jahr ist ungültig.');
    const alle = auswahl === 'alle';
    const art = artRoh ? uuid(artRoh, 'projektart') : null;
    return this.db.alsBenutzer(b, async (c) => {
      const projekte = await c.query(
        `${AUSWAHL}
         where p.mandant_id = $1
           and (coalesce(pa.kosten, false) or p.budget > 0 or exists (select from app.projekt_kosten k where k.projekt_id = p.id))
           and ($2 or p.status <> 'abgeschlossen')
           and ($3::uuid is null or p.projektart_id = $3)
           and ($4::int is null or (coalesce(extract(year from p.start)::int, 0) <= $4 and coalesce(extract(year from p.ende)::int, 9999) >= $4))
         order by case when p.budget is null then 1 else 0 end, p.budget - (s.ist + s.offen + s.geplant), p.name`,
        [m, alle, art, jahr],
      );
      const ids = projekte.rows.map((p) => p.id);
      const von = jahr ? `${jahr}-01-01` : null;
      const monate = await c.query(
        `with s as (select coalesce($2::date, (date_trunc('month', current_date) - interval '11 months')::date) as a),
         mon as (select generate_series(s.a, s.a + interval '11 months', interval '1 month')::date as m from s)
         select to_char(mon.m, 'YYYY-MM') as monat, coalesce(sum(k.betrag), 0) as betrag, count(k.id)::int as rechnungen
         from mon
         left join app.projekt_kosten k on k.typ = 'rechnung' and k.projekt_id = any ($1::uuid[]) and date_trunc('month', k.datum) = mon.m
         group by mon.m order by mon.m`,
        [ids, von],
      );
      const kostenarten = await c.query(
        `select coalesce(kostenart, 'Sonstiges') as kostenart, sum(betrag) as betrag, count(*)::int as rechnungen
         from app.projekt_kosten where typ = 'rechnung' and projekt_id = any ($1::uuid[]) group by 1 order by 2 desc`,
        [ids],
      );
      const weiteres = await c.query(
        `select (select count(*)::int from app.beleg b where b.mandant_id = $1 and not b.verworfen
                   and not exists (select from app.projekt_kosten k where k.beleg_id = b.id)) as belege_offen,
                (select array_agg(distinct y order by y) from app.projekt p,
                   lateral unnest(array[extract(year from p.start)::int, extract(year from p.ende)::int]) y
                 where p.mandant_id = $1 and y is not null) as jahre,
                (select json_agg(json_build_object('id', id, 'name', name) order by reihe, name) from app.projektart) as projektarten,
                (select freigabegrenze from app.mandant where id = $1) as freigabegrenze,
                app.darf_loeschen($1) as grenze_aendern`,
        [m],
      );
      const P = projekte.rows;
      const summe = (f: string) => P.reduce((s, p) => s + Number(p[f] ?? 0), 0);
      const w = weiteres.rows[0];
      return {
        projekte: P,
        summe: {
          budget: summe('budget'), ist: summe('ist'), offen: summe('offen'), geplant: summe('geplant'), prognose: summe('prognose'),
          ohne_budget: P.filter((p) => p.budget == null).length,
          ueber_budget: P.filter((p) => p.budget != null && Number(p.frei) < 0).length,
          beantragt: summe('auftraege_beantragt'), belege_fehlen: summe('belege_fehlen'), belege_offen: w.belege_offen,
        },
        monate: monate.rows,
        kostenarten: kostenarten.rows,
        jahre: w.jahre ?? [],
        projektarten: w.projektarten ?? [],
        freigabegrenze: w.freigabegrenze,
        rechte: { grenze_aendern: w.grenze_aendern },
      };
    });
  }

  /** Freigabegrenze eines Mandanten (netto); ändern nur Mandantenleiter und Administratoren. */
  @Put('mandanten/:id/freigabegrenze')
  grenze(@BenutzerId() b: string, @Param('id') idRoh: string, @Body() body: unknown) {
    const id = uuid(idRoh);
    const g = betrag((body as { grenze?: unknown } | null)?.grenze, 'grenze');
    if (g == null) throw new BadRequestException('Feld grenze fehlt.');
    return this.db.alsBenutzer(b, async (c) => {
      const { rows } = await c.query('select app.freigabegrenze_setzen($1, $2) as freigabegrenze', [id, g]);
      return rows[0];
    });
  }
}
