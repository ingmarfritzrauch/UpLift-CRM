import {
  BadRequestException, Body, Controller, Delete, ForbiddenException, Get, HttpCode, NotFoundException, Param, Patch, Post, Query, UseGuards,
} from '@nestjs/common';
import type { PoolClient } from 'pg';
import { AuthGuard, BenutzerId } from './auth';
import { Bereich } from './bereich';
import { betreuungFilter } from './betreuung.controller';
import { DbService } from './db.service';
import { felder, setzen, suchbegriff, uuid } from './eingabe';

const FIRMA_FELDER = ['name', 'kategorie', 'strasse', 'plz', 'ort', 'land', 'telefon', 'email', 'web', 'notiz', 'betreuer_id'] as const;
const PERSON_FELDER = ['anrede', 'vorname', 'nachname', 'funktion', 'telefon', 'mobil', 'email', 'ausgeschieden'] as const;
const KONTO_FELDER = ['nummer', 'gesellschaft', 'bereich', 'preisliste'] as const;

/** Wenn ein Update oder Delete nichts traf: 403, falls der Datensatz sichtbar ist, sonst 404. */
export async function nichtsGetroffen(c: PoolClient, tabelle: string, id: string): Promise<never> {
  const { rowCount } = await c.query(`select 1 from app.${tabelle} where id = $1`, [id]);
  if (rowCount) throw new ForbiddenException('Keine Berechtigung für diese Aktion.');
  throw new NotFoundException('Datensatz nicht gefunden.');
}

/** Bedingung "gehört zum Mandanten oder ist für ihn freigegeben". */
const IM_MANDANTEN = `(f.mandant_id = $1 or exists (
  select from app.freigabe g where g.an_mandant = $1 and g.typ = 'firma' and g.datensatz_id = f.id))`;

@Controller('api')
@UseGuards(AuthGuard)
export class FirmenController {
  constructor(private readonly db: DbService) {}

  @Get('firmen')
  liste(@BenutzerId() b: string, @Query('mandant') mandant?: string, @Query('suche') suche?: string, @Query('alle') alle?: string,
    @Query('betreuung') betreuung?: string, @Query('meine') meine?: string, @Query('kategorie') kategorie?: string) {
    const alleM = alle === '1' || alle === 'true';
    const m = alleM ? null : uuid(mandant, 'mandant');
    const q = suchbegriff(suche);
    const st = betreuungFilter(betreuung);
    const kat = typeof kategorie === 'string' && kategorie.trim() ? kategorie.trim().slice(0, 100) : null;
    return this.db.alsBenutzer(b, async (c) => {
      const { rows } = await c.query(
        `select * from (
           select f.id, f.name, f.kategorie, f.plz, f.ort, f.land, f.telefon, f.mandant_id, f.betreuer_id,
                  m.kurz as mandant_kurz, m.farbe as mandant_farbe, bt.name as betreuer,
                  not app.darf_lesen(f.mandant_id) as freigegeben, app.betreuung('firma', f.id) as betreuung
           from app.firma f
           join app.mandant m on m.id = f.mandant_id
           left join app.benutzer bt on bt.id = f.betreuer_id
           where ($1::uuid is null or ${IM_MANDANTEN})
             and ($2::text is null or f.suche @@ to_tsquery('simple', $2))
             and ($4::text is null or lower(f.kategorie) = lower($4))
             and (not $5 or f.betreuer_id = app.aktueller_benutzer())) x
         where ($3::text is null or x.betreuung->>'status' = $3)
         order by x.name
         limit 500`,
        [m, q, st, kat, meine === '1' || meine === 'true'],
      );
      return rows;
    });
  }

  @Get('firmen/:id')
  detail(@BenutzerId() b: string, @Param('id') idRoh: string) {
    const id = uuid(idRoh);
    return this.db.alsBenutzer(b, async (c) => {
      const { rows } = await c.query(
        `select f.*, m.kurz as mandant_kurz, m.name as mandant_name, m.farbe as mandant_farbe,
                bt.name as betreuer, ev.name as erstellt_von_name, gv.name as geaendert_von_name,
                app.betreuung('firma', f.id) as betreuung,
                json_build_object(
                  'bearbeiten', app.darf_schreiben(f.mandant_id) or app.freigabe_recht('firma', f.id) = 'bearbeiten',
                  'loeschen', app.darf_loeschen(f.mandant_id),
                  'freigeben', app.darf_freigeben('firma', f.id, f.mandant_id),
                  'personen_anlegen', app.darf_schreiben(f.mandant_id)
                ) as rechte
         from app.firma f
         join app.mandant m on m.id = f.mandant_id
         left join app.benutzer bt on bt.id = f.betreuer_id
         left join app.benutzer ev on ev.id = f.erstellt_von
         left join app.benutzer gv on gv.id = f.geaendert_von
         where f.id = $1`,
        [id],
      );
      if (!rows[0]) throw new NotFoundException('Firma nicht gefunden.');
      const { suche: _, ...firma } = rows[0];
      const personen = await c.query(
        `select id, anrede, vorname, nachname, funktion, telefon, mobil, email, ausgeschieden,
                app.darf_schreiben(mandant_id) or app.freigabe_recht('kontaktperson', id, firma_id) = 'bearbeiten' as bearbeiten
         from app.kontaktperson where firma_id = $1 order by ausgeschieden, nachname, vorname`,
        [id],
      );
      const konten = await c.query(
        'select id, nummer, gesellschaft, bereich, preisliste from app.kundenkonto where firma_id = $1 order by gesellschaft, nummer',
        [id],
      );
      const freigaben = await c.query(
        `select g.id, g.recht, g.inkl_personen, g.erteilt_am, m.kurz as an_kurz, m.name as an_name, b.name as erteilt_von
         from app.freigabe g join app.mandant m on m.id = g.an_mandant left join app.benutzer b on b.id = g.erteilt_von
         where g.typ = 'firma' and g.datensatz_id = $1 order by m.kurz`,
        [id],
      );
      return { ...firma, personen: personen.rows, kundenkonten: konten.rows, freigaben: freigaben.rows };
    });
  }

  @Bereich('firma')
  @Post('firmen')
  anlegen(@BenutzerId() b: string, @Body() body: unknown) {
    const werte = felder(body, [...FIRMA_FELDER, 'mandant_id'], ['mandant_id', 'name']);
    uuid(werte.mandant_id, 'mandant_id');
    if (werte.betreuer_id != null) uuid(werte.betreuer_id, 'betreuer_id');
    const spalten = Object.keys(werte);
    return this.db.alsBenutzer(b, async (c) => {
      const { rows } = await c.query(
        `insert into app.firma (${spalten.join(', ')}) values (${spalten.map((_, i) => `$${i + 1}`).join(', ')}) returning id`,
        spalten.map((s) => werte[s]),
      );
      return rows[0];
    });
  }

  @Patch('firmen/:id')
  aendern(@BenutzerId() b: string, @Param('id') idRoh: string, @Body() body: unknown) {
    const id = uuid(idRoh);
    const werte = felder(body, FIRMA_FELDER);
    if (!Object.keys(werte).length) return { id };
    if ('name' in werte && werte.name == null) throw new BadRequestException('Der Name darf nicht leer sein.');
    if (werte.betreuer_id != null) uuid(werte.betreuer_id, 'betreuer_id');
    const s = setzen(werte, 2);
    return this.db.alsBenutzer(b, async (c) => {
      const r = await c.query(`update app.firma set ${s.sql} where id = $1 returning id`, [id, ...s.params]);
      if (!r.rowCount) await nichtsGetroffen(c, 'firma', id);
      return r.rows[0];
    });
  }

  @Delete('firmen/:id')
  @HttpCode(204)
  async loeschen(@BenutzerId() b: string, @Param('id') idRoh: string) {
    const id = uuid(idRoh);
    await this.db.alsBenutzer(b, async (c) => {
      const r = await c.query('delete from app.firma where id = $1', [id]);
      if (!r.rowCount) await nichtsGetroffen(c, 'firma', id);
    });
  }

  // ---------------------------------------------------------------- Kontaktpersonen

  @Post('firmen/:id/personen')
  personAnlegen(@BenutzerId() b: string, @Param('id') idRoh: string, @Body() body: unknown) {
    const firma = uuid(idRoh);
    const werte = felder(body, PERSON_FELDER, ['nachname']);
    const spalten = Object.keys(werte);
    return this.db.alsBenutzer(b, async (c) => {
      const f = await c.query('select mandant_id from app.firma where id = $1', [firma]);
      if (!f.rows[0]) throw new NotFoundException('Firma nicht gefunden.');
      const { rows } = await c.query(
        `insert into app.kontaktperson (mandant_id, firma_id, ${spalten.join(', ')})
         values ($1, $2, ${spalten.map((_, i) => `$${i + 3}`).join(', ')}) returning id`,
        [f.rows[0].mandant_id, firma, ...spalten.map((s) => werte[s])],
      );
      return rows[0];
    });
  }

  @Patch('personen/:id')
  personAendern(@BenutzerId() b: string, @Param('id') idRoh: string, @Body() body: unknown) {
    const id = uuid(idRoh);
    const werte = felder(body, PERSON_FELDER);
    if (!Object.keys(werte).length) return { id };
    if ('nachname' in werte && werte.nachname == null) throw new BadRequestException('Der Nachname darf nicht leer sein.');
    const s = setzen(werte, 2);
    return this.db.alsBenutzer(b, async (c) => {
      const r = await c.query(`update app.kontaktperson set ${s.sql} where id = $1 returning id`, [id, ...s.params]);
      if (!r.rowCount) await nichtsGetroffen(c, 'kontaktperson', id);
      return r.rows[0];
    });
  }

  @Delete('personen/:id')
  @HttpCode(204)
  async personLoeschen(@BenutzerId() b: string, @Param('id') idRoh: string) {
    const id = uuid(idRoh);
    await this.db.alsBenutzer(b, async (c) => {
      const r = await c.query('delete from app.kontaktperson where id = $1', [id]);
      if (!r.rowCount) await nichtsGetroffen(c, 'kontaktperson', id);
    });
  }

  // ---------------------------------------------------------------- Kundenkonten (Debitoren aus NAV)

  @Post('firmen/:id/kundenkonten')
  kontoAnlegen(@BenutzerId() b: string, @Param('id') idRoh: string, @Body() body: unknown) {
    const firma = uuid(idRoh);
    const werte = felder(body, KONTO_FELDER, ['nummer', 'gesellschaft']);
    const spalten = Object.keys(werte);
    return this.db.alsBenutzer(b, async (c) => {
      const f = await c.query('select mandant_id from app.firma where id = $1', [firma]);
      if (!f.rows[0]) throw new NotFoundException('Firma nicht gefunden.');
      const { rows } = await c.query(
        `insert into app.kundenkonto (mandant_id, firma_id, ${spalten.join(', ')})
         values ($1, $2, ${spalten.map((_, i) => `$${i + 3}`).join(', ')}) returning id`,
        [f.rows[0].mandant_id, firma, ...spalten.map((s) => werte[s])],
      );
      return rows[0];
    });
  }

  @Delete('kundenkonten/:id')
  @HttpCode(204)
  async kontoLoeschen(@BenutzerId() b: string, @Param('id') idRoh: string) {
    const id = uuid(idRoh);
    await this.db.alsBenutzer(b, async (c) => {
      const r = await c.query('delete from app.kundenkonto where id = $1', [id]);
      if (!r.rowCount) await nichtsGetroffen(c, 'kundenkonto', id);
    });
  }
}
