import { BadRequestException, Body, Controller, Get, HttpCode, NotFoundException, Param, Post, Query, UseGuards } from '@nestjs/common';
import type { PoolClient } from 'pg';
import { AuthGuard, BenutzerId } from './auth';
import { Bereich } from './bereich';
import { DbService } from './db.service';
import { felder, uuid } from './eingabe';
import { liste } from './studio.controller';

/** Übertragungen mit Medien (Abschrift) und Entzügen; sichtbar für Eigentümer und Empfänger. */
const UEBERTRAGUNGEN = `
  select u.id, u.mandant_id, mv.kurz as mandant_kurz, mv.name as mandant_name, u.an_mandant_id, ma.kurz as an_mandant_kurz,
         ma.name as an_mandant_name, u.kanaele, u.weitergabe_kunden, u.notiz, u.erstellt_am, ev.name as erstellt_von_name,
         coalesce((select json_agg(json_build_object('medium_id', um.medium_id, 'abschrift', um.abschrift, 'entzug_id', um.entzug_id)
                                   order by um.abschrift ->> 'titel')
                   from app.rechte_uebertragung_medium um where um.uebertragung_id = u.id), '[]') as medien,
         coalesce((select json_agg(json_build_object('id', e.id, 'grund', e.grund, 'entzogen_am', e.entzogen_am,
                                                     'entzogen_von_name', b.name, 'kunden_informiert_am', e.kunden_informiert_am)
                                   order by e.entzogen_am)
                   from app.rechte_entzug e left join app.benutzer b on b.id = e.entzogen_von where e.uebertragung_id = u.id), '[]') as entzuege,
         (select count(*)::int from app.rechte_uebertragung_medium um where um.uebertragung_id = u.id and um.entzug_id is null) as aktiv,
         app.darf_schreiben(u.mandant_id) as entziehen
  from app.rechte_uebertragung u
  join app.mandant mv on mv.id = u.mandant_id
  join app.mandant ma on ma.id = u.an_mandant_id
  left join app.benutzer ev on ev.id = u.erstellt_von`;

/** Hinweise an den Empfänger: entzogene Rechte, mit den Kunden, die die Bilder vom Empfänger bekommen haben. */
const HINWEISE = `
  select e.id, e.uebertragung_id, e.mandant_id, mv.kurz as mandant_kurz, mv.name as mandant_name, e.an_mandant_id, e.grund,
         e.entzogen_am, eb.name as entzogen_von_name, e.kunden_informiert_am, ib.name as kunden_informiert_von_name, e.kunden_info_notiz,
         coalesce((select json_agg(json_build_object('medium_id', um.medium_id, 'titel', um.abschrift ->> 'titel',
                                                     'artikelnummern', um.abschrift -> 'artikelnummern') order by um.abschrift ->> 'titel')
                   from app.rechte_uebertragung_medium um where um.entzug_id = e.id), '[]') as medien,
         coalesce((select json_agg(k order by k.name)
                   from (select ek.id, ek.name, ek.firma, ek.email, count(*)::int as downloads, max(sd.bestaetigt_am) as zuletzt
                         from app.shop_download sd join app.extern_konto ek on ek.id = sd.konto_id
                         where sd.mandant_id = e.an_mandant_id
                           and sd.medium_id in (select um.medium_id from app.rechte_uebertragung_medium um where um.entzug_id = e.id)
                         group by ek.id, ek.name, ek.firma, ek.email) k), '[]') as kunden,
         app.darf_schreiben(e.an_mandant_id) as quittieren
  from app.rechte_entzug e
  join app.mandant mv on mv.id = e.mandant_id
  left join app.benutzer eb on eb.id = e.entzogen_von
  left join app.benutzer ib on ib.id = e.kunden_informiert_von`;

async function uebertragung(c: PoolClient, id: string) {
  const { rows } = await c.query(`${UEBERTRAGUNGEN} where u.id = $1`, [id]);
  if (!rows[0]) throw new NotFoundException('Übertragung nicht gefunden.');
  return rows[0];
}

/**
 * Bildrechte intern an andere Mandanten übertragen (Abschrift), entziehen und den Hinweis an den Empfänger quittieren.
 * Die Regeln stehen in db/migrations/021_rechte_uebertragung.sql.
 */
@Controller('api')
@UseGuards(AuthGuard)
export class RechteController {
  constructor(private readonly db: DbService) {}

  /** Übertragungen eines Mandanten: abgegebene (er ist Eigentümer) und erhaltene. */
  @Bereich('studio')
  @Get('rechte-uebertragungen')
  liste(@BenutzerId() b: string, @Query('mandant') mandant?: string) {
    const m = uuid(mandant, 'mandant');
    return this.db.alsBenutzer(b, async (c) => {
      const { rows } = await c.query(`${UEBERTRAGUNGEN} where u.mandant_id = $1 or u.an_mandant_id = $1 order by u.erstellt_am desc limit 500`, [m]);
      return { abgegeben: rows.filter((r) => r.mandant_id === m), erhalten: rows.filter((r) => r.an_mandant_id === m) };
    });
  }

  @Get('rechte-uebertragungen/:id')
  eine(@BenutzerId() b: string, @Param('id') idRoh: string) {
    const id = uuid(idRoh);
    return this.db.alsBenutzer(b, (c) => uebertragung(c, id));
  }

  /** Rechte an Medien des Mandanten mandant_id an an_mandant_id übertragen. */
  @Bereich('studio')
  @Post('rechte-uebertragungen')
  uebertragen(@BenutzerId() b: string, @Body() body: unknown) {
    const f = felder(body, ['mandant_id', 'an_mandant_id', 'notiz', 'weitergabe_kunden'], ['mandant_id', 'an_mandant_id']);
    const von = uuid(f.mandant_id, 'mandant_id');
    const an = uuid(f.an_mandant_id, 'an_mandant_id');
    const roh = body as Record<string, unknown>;
    const medien = liste(roh.medien, 'medien').map((x) => uuid(x, 'medien'));
    if (!medien.length) throw new BadRequestException('Bitte mindestens ein Medium wählen.');
    const kanaele = liste(roh.kanaele, 'kanaele');
    if (f.weitergabe_kunden != null && typeof f.weitergabe_kunden !== 'boolean') throw new BadRequestException('weitergabe_kunden muss wahr oder falsch sein.');
    if (typeof f.notiz === 'string' && f.notiz.length > 2000) throw new BadRequestException('Die Notiz ist zu lang.');
    return this.db.alsBenutzer(b, async (c) => {
      const { rows } = await c.query('select app.rechte_uebertragen($1, $2, $3, $4, $5, $6) as id',
        [von, an, medien, kanaele, f.weitergabe_kunden ?? true, f.notiz ?? null]);
      return uebertragung(c, rows[0].id);
    });
  }

  /** Rechte entziehen: alle noch aktiven Medien der Übertragung oder nur medien. */
  @Post('rechte-uebertragungen/:id/entziehen')
  @HttpCode(200)
  entziehen(@BenutzerId() b: string, @Param('id') idRoh: string, @Body() body: unknown) {
    const id = uuid(idRoh);
    const { grund } = felder(body, ['grund'], ['grund']);
    if (String(grund).length > 500) throw new BadRequestException('Der Grund ist zu lang.');
    const roh = body as Record<string, unknown>;
    const medien = roh.medien == null ? null : liste(roh.medien, 'medien').map((x) => uuid(x, 'medien'));
    if (medien && !medien.length) throw new BadRequestException('Bitte mindestens ein Medium wählen.');
    return this.db.alsBenutzer(b, async (c) => {
      const { rows } = await c.query('select app.rechte_entziehen($1, $2, $3) as id', [id, medien, grund]);
      return { entzug_id: rows[0].id, uebertragung: await uebertragung(c, id) };
    });
  }

  /** Hinweise an einen Mandanten, dem Rechte entzogen wurden (offene zuerst). */
  @Bereich('studio')
  @Get('rechte-hinweise')
  hinweise(@BenutzerId() b: string, @Query('mandant') mandant?: string) {
    const m = uuid(mandant, 'mandant');
    return this.db.alsBenutzer(b, async (c) =>
      (await c.query(`${HINWEISE} where e.an_mandant_id = $1 order by e.kunden_informiert_am is not null, e.entzogen_am desc limit 200`, [m])).rows);
  }

  /** Empfänger bestätigt, dass er seine Kunden informiert hat. */
  @Post('rechte-hinweise/:id/quittieren')
  @HttpCode(200)
  quittieren(@BenutzerId() b: string, @Param('id') idRoh: string, @Body() body: unknown) {
    const id = uuid(idRoh);
    const { notiz } = felder(body ?? {}, ['notiz']);
    if (typeof notiz === 'string' && notiz.length > 2000) throw new BadRequestException('Die Notiz ist zu lang.');
    return this.db.alsBenutzer(b, async (c) => {
      await c.query('select app.rechte_entzug_quittieren($1, $2)', [id, notiz ?? null]);
      return (await c.query(`${HINWEISE} where e.id = $1`, [id])).rows[0];
    });
  }
}
