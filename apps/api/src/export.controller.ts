import { Controller, ForbiddenException, Get, Header, Query, UseGuards } from '@nestjs/common';
import type { PoolClient } from 'pg';
import { AuthGuard, BenutzerId } from './auth';
import { Bereich } from './bereich';
import { DbService } from './db.service';
import { uuid } from './eingabe';
import { AUSWAHL } from './projekte.controller';

/** CSV für Excel: Semikolon, UTF-8 mit BOM, Werte in Anführungszeichen wenn nötig; Formeln werden entschärft. */
export function csv(kopf: string[], zeilen: unknown[][]): string {
  const zelle = (v: unknown) => {
    let s = v == null ? '' : v instanceof Date ? v.toISOString().slice(0, 10) : String(v);
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return /[;"\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return '\ufeff' + [kopf, ...zeilen].map((z) => z.map(zelle).join(';')).join('\r\n') + '\r\n';
}

async function exportPruefen(c: PoolClient, mandant: string) {
  const { rows } = await c.query("select app.darf_recht($1, 'exportieren') as d", [mandant]);
  if (!rows[0].d) throw new ForbiddenException('Exportieren ist für dich in diesem Mandanten nicht freigegeben.');
}

/**
 * Exporte als CSV. Nur mit dem Recht „Daten exportieren“ (je Rolle und Benutzer, siehe Migration 013).
 * Es wird nur exportiert, was der Benutzer ohnehin sehen darf (Row-Level-Security).
 */
@Controller('api/export')
@UseGuards(AuthGuard)
export class ExportController {
  constructor(private readonly db: DbService) {}

  @Get('firmen')
  @Bereich('firma')
  @Header('content-type', 'text/csv; charset=utf-8')
  @Header('content-disposition', 'attachment; filename="firmen.csv"')
  firmen(@BenutzerId() b: string, @Query('mandant') mandant?: string) {
    const m = uuid(mandant, 'mandant');
    return this.db.alsBenutzer(b, async (c) => {
      await exportPruefen(c, m);
      const { rows } = await c.query(
        `select f.name, f.kategorie, f.strasse, f.plz, f.ort, f.land, f.telefon, f.email, f.web, bt.name as betreuer, mm.kurz as mandant
         from app.firma f join app.mandant mm on mm.id = f.mandant_id left join app.benutzer bt on bt.id = f.betreuer_id
         where f.mandant_id = $1 or exists (select from app.freigabe g where g.an_mandant = $1 and g.typ = 'firma' and g.datensatz_id = f.id)
         order by f.name`,
        [m],
      );
      return csv(['Name', 'Kategorie', 'Straße', 'PLZ', 'Ort', 'Land', 'Telefon', 'E-Mail', 'Web', 'Betreuer', 'Mandant'],
        rows.map((r) => [r.name, r.kategorie, r.strasse, r.plz, r.ort, r.land, r.telefon, r.email, r.web, r.betreuer, r.mandant]));
    });
  }

  @Get('projekte')
  @Bereich('projekt')
  @Header('content-type', 'text/csv; charset=utf-8')
  @Header('content-disposition', 'attachment; filename="projekte.csv"')
  projekte(@BenutzerId() b: string, @Query('mandant') mandant?: string) {
    const m = uuid(mandant, 'mandant');
    return this.db.alsBenutzer(b, async (c) => {
      await exportPruefen(c, m);
      const { rows } = await c.query(`${AUSWAHL} where p.mandant_id = $1 order by p.start desc nulls last, p.name`, [m]);
      const zahl = (v: unknown) => (v == null ? '' : String(v).replace('.', ','));
      return csv(['Name', 'Projektart', 'Phase', 'Status', 'Start', 'Ende', 'Verantwortlich', 'Budget', 'Ist', 'Offen', 'Geplant', 'Prognose', 'Marketing-Budget'],
        rows.map((r) => [r.name, r.projektart, r.phase, r.status, r.start, r.ende, r.verantwortlich, zahl(r.budget), zahl(r.ist), zahl(r.offen),
          zahl(r.geplant), zahl(r.prognose), r.marketing_budget]));
    });
  }
}
