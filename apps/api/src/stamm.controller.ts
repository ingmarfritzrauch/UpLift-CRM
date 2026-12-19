import {
  BadRequestException, Body, Controller, Delete, Get, HttpCode, NotFoundException, Param, Post, Put, Query, UseGuards,
} from '@nestjs/common';
import { AuthGuard, BenutzerId } from './auth';
import { DbService } from './db.service';
import { felder, suchbegriff, uuid } from './eingabe';

@Controller('api')
@UseGuards(AuthGuard)
export class StammController {
  constructor(private readonly db: DbService) {}

  /** Angemeldeter Benutzer mit seinen Mandanten, Rollen und den sichtbaren Menüpunkten (menue) je Mandant. */
  @Get('ich')
  ich(@BenutzerId() b: string) {
    return this.db.alsBenutzer(b, async (c) => {
      const ich = await c.query('select id, name, email, kuerzel from app.benutzer where id = $1', [b]);
      const mandanten = await c.query(
        `select m.id, m.name, m.kurz, m.farbe, bm.rolle, app.menue(m.id) as menue, app.darf_recht(m.id, 'exportieren') as exportieren
         from app.benutzer_mandant bm join app.mandant m on m.id = bm.mandant_id
         where bm.benutzer_id = $1 order by m.kurz`,
        [b],
      );
      const reiter = await c.query('select ansicht, reihenfolge from app.benutzer_reiter where benutzer_id = $1', [b]);
      const start = (await c.query('select app.start_mandant($1) as m', [b])).rows[0].m as string | null;
      return { ...ich.rows[0], mandanten: mandanten.rows, start_mandant: start, reiter: Object.fromEntries(reiter.rows.map((r) => [r.ansicht, r.reihenfolge])) };
    });
  }

  /** Eigene Reihenfolge der Reiter einer Ansicht speichern; eine leere Liste stellt die Standardreihenfolge wieder her. */
  @Put('ich/reiter/:ansicht')
  reiter(@BenutzerId() b: string, @Param('ansicht') ansicht: string, @Body() body: unknown) {
    if (!/^[a-z][a-z0-9_-]{0,39}$/.test(ansicht)) throw new BadRequestException('Ungültige Ansicht.');
    const r = (body as { reihenfolge?: unknown } | null)?.reihenfolge;
    if (!Array.isArray(r) || r.length > 40 || r.some((x) => typeof x !== 'string' || !/^[a-z][a-z0-9_-]{0,39}$/.test(x))) {
      throw new BadRequestException('reihenfolge muss eine Liste von Reiter-Namen sein.');
    }
    const folge = [...new Set(r as string[])];
    return this.db.alsBenutzer(b, async (c) => {
      if (!folge.length) await c.query('delete from app.benutzer_reiter where benutzer_id = $1 and ansicht = $2', [b, ansicht]);
      else {
        await c.query(
          `insert into app.benutzer_reiter (benutzer_id, ansicht, reihenfolge) values ($1, $2, $3)
           on conflict (benutzer_id, ansicht) do update set reihenfolge = excluded.reihenfolge, geaendert_am = now()`,
          [b, ansicht, folge],
        );
      }
      return { ansicht, reihenfolge: folge };
    });
  }

  @Get('mandanten')
  mandanten(@BenutzerId() b: string) {
    return this.db.alsBenutzer(b, async (c) =>
      (await c.query('select id, name, kurz, farbe from app.mandant order by kurz')).rows);
  }

  /** Aktive Benutzer; mit mandant nur dessen Mitarbeiter samt Rolle (sichtbar, wenn man den Mandanten lesen darf). */
  @Get('benutzer')
  benutzer(@BenutzerId() b: string, @Query('mandant') mandant?: string) {
    const m = mandant ? uuid(mandant, 'mandant') : null;
    return this.db.alsBenutzer(b, async (c) =>
      (await c.query(
        m
          ? `select u.id, u.name, u.kuerzel, bm.rolle from app.benutzer u
             join app.benutzer_mandant bm on bm.benutzer_id = u.id and bm.mandant_id = $1
             where u.aktiv order by u.name`
          : 'select id, name, kuerzel from app.benutzer where aktiv order by name',
        m ? [m] : [],
      )).rows);
  }

  /** Suche über Firmen und Personen, im aktiven Mandanten oder (alle=1) in allen sichtbaren. */
  @Get('suche')
  suche(@BenutzerId() b: string, @Query('q') q?: string, @Query('mandant') mandant?: string, @Query('alle') alle?: string) {
    const begriff = suchbegriff(q);
    if (!begriff) return { firmen: [], personen: [] };
    const m = alle === '1' || alle === 'true' ? null : uuid(mandant, 'mandant');
    return this.db.alsBenutzer(b, async (c) => {
      const firmen = await c.query(
        `select f.id, f.name, f.ort, m.kurz as mandant_kurz, m.farbe as mandant_farbe, f.mandant_id
         from app.firma f join app.mandant m on m.id = f.mandant_id
         where f.suche @@ to_tsquery('simple', $1)
           and ($2::uuid is null or f.mandant_id = $2 or exists (
             select from app.freigabe g where g.an_mandant = $2 and g.typ = 'firma' and g.datensatz_id = f.id))
         order by f.name limit 20`,
        [begriff, m],
      );
      const personen = await c.query(
        `select p.id, p.vorname, p.nachname, p.funktion, p.firma_id, f.name as firma,
                m.kurz as mandant_kurz, m.farbe as mandant_farbe, p.mandant_id
         from app.kontaktperson p join app.firma f on f.id = p.firma_id join app.mandant m on m.id = p.mandant_id
         where p.suche @@ to_tsquery('simple', $1)
           and ($2::uuid is null or p.mandant_id = $2 or exists (
             select from app.freigabe g where g.an_mandant = $2 and (
               (g.typ = 'kontaktperson' and g.datensatz_id = p.id) or
               (g.typ = 'firma' and g.inkl_personen and g.datensatz_id = p.firma_id))))
         order by p.nachname, p.vorname limit 20`,
        [begriff, m],
      );
      return { firmen: firmen.rows, personen: personen.rows };
    });
  }

  // ---------------------------------------------------------------- Freigaben

  @Post('freigaben')
  freigeben(@BenutzerId() b: string, @Body() body: unknown) {
    const w = felder(body, ['typ', 'datensatz_id', 'an_mandant', 'recht', 'inkl_personen'], ['typ', 'datensatz_id', 'an_mandant']);
    if (!['firma', 'kontaktperson'].includes(String(w.typ))) throw new BadRequestException('typ muss firma oder kontaktperson sein.');
    if (w.recht != null && !['lesen', 'bearbeiten'].includes(String(w.recht))) throw new BadRequestException('recht muss lesen oder bearbeiten sein.');
    const id = uuid(w.datensatz_id, 'datensatz_id');
    const an = uuid(w.an_mandant, 'an_mandant');
    return this.db.alsBenutzer(b, async (c) => {
      const von = await c.query('select app.datensatz_mandant($1, $2) as m', [w.typ, id]);
      // datensatz_mandant sieht alle Datensätze; deshalb zusätzlich prüfen, ob der Benutzer ihn sehen darf.
      const tabelle = w.typ === 'firma' ? 'firma' : 'kontaktperson';
      const sichtbar = await c.query(`select 1 from app.${tabelle} where id = $1`, [id]);
      if (!von.rows[0].m || !sichtbar.rowCount) throw new NotFoundException('Datensatz nicht gefunden.');
      const { rows } = await c.query(
        `insert into app.freigabe (typ, datensatz_id, von_mandant, an_mandant, recht, inkl_personen)
         values ($1, $2, $3, $4, coalesce($5, 'lesen')::app.recht, coalesce($6, false))
         on conflict (typ, datensatz_id, an_mandant)
         do update set recht = excluded.recht, inkl_personen = excluded.inkl_personen
         returning id`,
        [w.typ, id, von.rows[0].m, an, w.recht, w.inkl_personen],
      );
      return rows[0];
    });
  }

  @Delete('freigaben/:id')
  @HttpCode(204)
  async widerrufen(@BenutzerId() b: string, @Param('id') idRoh: string) {
    const id = uuid(idRoh);
    await this.db.alsBenutzer(b, async (c) => {
      const r = await c.query('delete from app.freigabe where id = $1', [id]);
      if (!r.rowCount) throw new NotFoundException('Freigabe nicht gefunden oder keine Berechtigung.');
    });
  }
}
