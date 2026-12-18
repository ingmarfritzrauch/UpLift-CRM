import {
  applyDecorators, BadRequestException, Body, CanActivate, Controller, ExecutionContext, ForbiddenException, Get, Injectable, Param, Put,
  SetMetadata, UseGuards,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import type { PoolClient } from 'pg';
import { AuthGuard, BenutzerId } from './auth';
import { DbService } from './db.service';
import { uuid } from './eingabe';

/** Bereiche des Menüs in Menü-Reihenfolge; muss zu app.bereiche() in db/migrations/032_menue_marketing_einstellungen.sql passen. */
export const BEREICHE = ['dashboard', 'firma', 'kontakt', 'tagebuch', 'verkauf', 'projekt', 'belege', 'budget', 'studio',
  'verkostungen', 'anfragen', 'auswahl', 'einstellungen'] as const;
export type BereichName = (typeof BEREICHE)[number];
/** Bereiche, die eine Rolle erst sieht, wenn sie dafür freigeschaltet ist (app.bereiche_standard_aus()). */
export const STANDARD_AUS: readonly BereichName[] = ['einstellungen'];
const ROLLEN = ['leser', 'vertrieb', 'mandantenleiter', 'administrator'] as const;

const SCHLUESSEL = 'uplift:bereich';

/**
 * Sperrt einen Endpunkt, wenn der Bereich für den Benutzer im angefragten Mandanten ausgeblendet ist.
 * Der Mandant kommt aus ?mandant=, aus mandant_id im Anfragekörper oder aus :mandant in der Adresse.
 * Endpunkte ohne Mandant (einzelne Datensätze per ID) prüft weiter nur die Row-Level-Security.
 */
export const Bereich = (bereich: BereichName) => applyDecorators(SetMetadata(SCHLUESSEL, bereich), UseGuards(BereichGuard));

@Injectable()
export class BereichGuard implements CanActivate {
  constructor(private readonly db: DbService, private readonly reflector: Reflector) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const bereich = this.reflector.get<BereichName | undefined>(SCHLUESSEL, ctx.getHandler());
    if (!bereich) return true;
    const req = ctx.switchToHttp().getRequest<Request & { benutzerId?: string }>();
    const roh = req.query?.mandant ?? (req.body as Record<string, unknown> | undefined)?.mandant_id ?? req.params?.mandant;
    if (typeof roh !== 'string' || !req.benutzerId) return true;
    const mandant = uuid(roh, 'mandant');
    const sichtbar = await this.db.alsBenutzer(req.benutzerId, async (c) =>
      // Ohne Rolle im Mandanten entscheidet wie bisher die Row-Level-Security (meist „nicht gefunden“).
      (await c.query('select app.rolle_in($1) is null or app.menue_sichtbar($1, $2) as s', [mandant, bereich])).rows[0].s as boolean);
    if (!sichtbar) throw new ForbiddenException('Dieser Bereich ist für dich in diesem Mandanten ausgeblendet.');
    return true;
  }
}

/** Funktionsrechte; muss zu app.rechte() in db/migrations/013_exportrecht.sql passen. */
export const RECHTE = ['exportieren'] as const;

function rechteWerte(body: unknown, nullErlaubt: boolean): [string, boolean | null][] {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new BadRequestException('Ungültige Anfrage.');
  const werte = Object.entries(body as Record<string, unknown>);
  if (!werte.length) throw new BadRequestException('Kein Recht angegeben.');
  for (const [k, v] of werte) {
    if (!(RECHTE as readonly string[]).includes(k)) throw new BadRequestException(`Unbekanntes Recht: ${k}.`);
    if (typeof v !== 'boolean' && !(nullErlaubt && v === null)) throw new BadRequestException(`Recht ${k} braucht true oder false${nullErlaubt ? ' (oder null)' : ''}.`);
  }
  return werte as [string, boolean | null][];
}

async function verwaltenPruefen(c: PoolClient, m: string) {
  const darf = (await c.query('select app.darf_loeschen($1) as d', [m])).rows[0].d as boolean;
  if (!darf) throw new ForbiddenException('Menüpunkte und Rechte verwalten dürfen nur Mandantenleiter und Administratoren.');
}

function bereichsliste(v: unknown, feld: string): BereichName[] {
  if (v === undefined) return [];
  if (!Array.isArray(v) || v.some((x) => typeof x !== 'string' || !(BEREICHE as readonly string[]).includes(x))) {
    throw new BadRequestException(`${feld} muss eine Liste gültiger Bereiche sein.`);
  }
  return [...new Set(v as BereichName[])];
}

/** Menüpunkte je Rolle und Ausnahmen je Benutzer verwalten (Mandantenleiter und Administratoren). */
@Controller('api')
@UseGuards(AuthGuard)
export class MenueController {
  constructor(private readonly db: DbService) {}

  @Get('mandanten/:id/menue')
  lesen(@BenutzerId() b: string, @Param('id') idRoh: string) {
    const m = uuid(idRoh);
    return this.db.alsBenutzer(b, async (c) => {
      const darf = (await c.query('select app.darf_loeschen($1) as d', [m])).rows[0].d as boolean;
      if (!darf) throw new ForbiddenException('Menüpunkte verwalten dürfen nur Mandantenleiter und Administratoren.');
      const aus = await c.query('select rolle::text as rolle, bereich from app.menue_rolle_aus where mandant_id = $1', [m]);
      const an = await c.query('select rolle::text as rolle, bereich from app.menue_rolle_an where mandant_id = $1', [m]);
      const ben = await c.query(
        `select u.id, u.name, u.kuerzel, bm.rolle,
                coalesce(array_agg(mb.bereich) filter (where mb.sichtbar), '{}') as an,
                coalesce(array_agg(mb.bereich) filter (where not mb.sichtbar), '{}') as aus
         from app.benutzer_mandant bm join app.benutzer u on u.id = bm.benutzer_id and u.aktiv
         left join app.menue_benutzer mb on mb.benutzer_id = u.id and mb.mandant_id = bm.mandant_id
         where bm.mandant_id = $1 group by u.id, u.name, u.kuerzel, bm.rolle order by u.name`,
        [m],
      );
      // Je Rolle die ausgeblendeten Bereiche; Bereiche aus STANDARD_AUS sind ausgeblendet, solange die Rolle sie nicht freischaltet.
      const rollen = Object.fromEntries(ROLLEN.map((r) => [r, BEREICHE.filter((x) => STANDARD_AUS.includes(x)
        ? !an.rows.some((y) => y.rolle === r && y.bereich === x)
        : aus.rows.some((y) => y.rolle === r && y.bereich === x))]));
      // Funktionsrechte (bisher: exportieren): wirksamer Wert je Rolle, Ausnahme je Benutzer (null = wie Rolle)
      const rr = await c.query(
        `select r.rolle::text as rolle, x.recht,
                coalesce((select erlaubt from app.recht_rolle where mandant_id = $1 and rolle = r.rolle and recht = x.recht),
                         app.recht_standard(r.rolle, x.recht)) as erlaubt
         from unnest(enum_range(null::app.rolle)) r(rolle), unnest(app.rechte()) x(recht)`,
        [m],
      );
      const rb = await c.query('select benutzer_id, recht, erlaubt from app.recht_benutzer where mandant_id = $1', [m]);
      const rechte = Object.fromEntries(ROLLEN.map((r) => [r, Object.fromEntries(rr.rows.filter((x) => x.rolle === r).map((x) => [x.recht, x.erlaubt]))]));
      const benutzer = ben.rows.map((u) => ({
        ...u, rechte: Object.fromEntries(rb.rows.filter((x) => x.benutzer_id === u.id).map((x) => [x.recht, x.erlaubt])),
      }));
      return { bereiche: BEREICHE, rollen, rechte, benutzer };
    });
  }

  /** Ausgeblendete Bereiche einer Rolle setzen (ersetzt die bisherige Liste). Fehlt „einstellungen“ in der Liste, ist sie für die Rolle freigeschaltet. */
  @Put('mandanten/:id/menue/rollen/:rolle')
  rolle(@BenutzerId() b: string, @Param('id') idRoh: string, @Param('rolle') rolle: string, @Body() body: unknown) {
    const m = uuid(idRoh);
    if (!(ROLLEN as readonly string[]).includes(rolle)) throw new BadRequestException('Unbekannte Rolle.');
    const aus = bereichsliste((body as { aus?: unknown } | null)?.aus, 'aus');
    return this.db.alsBenutzer(b, async (c) => {
      const darf = (await c.query('select app.darf_loeschen($1) as d', [m])).rows[0].d as boolean;
      if (!darf) throw new ForbiddenException('Menüpunkte verwalten dürfen nur Mandantenleiter und Administratoren.');
      await c.query('delete from app.menue_rolle_aus where mandant_id = $1 and rolle = $2', [m, rolle]);
      await c.query('delete from app.menue_rolle_an where mandant_id = $1 and rolle = $2', [m, rolle]);
      const ausNormal = aus.filter((x) => !STANDARD_AUS.includes(x));
      const freigeschaltet = STANDARD_AUS.filter((x) => !aus.includes(x));
      if (ausNormal.length) {
        await c.query('insert into app.menue_rolle_aus (mandant_id, rolle, bereich) select $1, $2, unnest($3::text[])', [m, rolle, ausNormal]);
      }
      if (freigeschaltet.length) {
        await c.query('insert into app.menue_rolle_an (mandant_id, rolle, bereich) select $1, $2, unnest($3::text[])', [m, rolle, freigeschaltet]);
      }
      return { rolle, aus };
    });
  }

  /** Funktionsrecht einer Rolle setzen, z. B. { exportieren: false }. */
  @Put('mandanten/:id/rechte/rollen/:rolle')
  rechtRolle(@BenutzerId() b: string, @Param('id') idRoh: string, @Param('rolle') rolle: string, @Body() body: unknown) {
    const m = uuid(idRoh);
    if (!(ROLLEN as readonly string[]).includes(rolle)) throw new BadRequestException('Unbekannte Rolle.');
    const werte = rechteWerte(body, false);
    return this.db.alsBenutzer(b, async (c) => {
      await verwaltenPruefen(c, m);
      for (const [recht, erlaubt] of werte) {
        await c.query(
          `insert into app.recht_rolle (mandant_id, rolle, recht, erlaubt) values ($1, $2, $3, $4)
           on conflict (mandant_id, rolle, recht) do update set erlaubt = excluded.erlaubt`,
          [m, rolle, recht, erlaubt],
        );
      }
      return Object.fromEntries(werte);
    });
  }

  /** Ausnahme eines Benutzers bei einem Funktionsrecht: true = erlauben, false = sperren, null = wie Rolle. */
  @Put('mandanten/:id/rechte/benutzer/:benutzer')
  rechtBenutzer(@BenutzerId() b: string, @Param('id') idRoh: string, @Param('benutzer') bRoh: string, @Body() body: unknown) {
    const m = uuid(idRoh);
    const u = uuid(bRoh, 'benutzer');
    const werte = rechteWerte(body, true);
    return this.db.alsBenutzer(b, async (c) => {
      await verwaltenPruefen(c, m);
      const mitglied = await c.query('select 1 from app.benutzer_mandant where benutzer_id = $1 and mandant_id = $2', [u, m]);
      if (!mitglied.rowCount) throw new BadRequestException('Der Benutzer gehört nicht zu diesem Mandanten.');
      for (const [recht, erlaubt] of werte) {
        if (erlaubt === null) await c.query('delete from app.recht_benutzer where benutzer_id = $1 and mandant_id = $2 and recht = $3', [u, m, recht]);
        else {
          await c.query(
            `insert into app.recht_benutzer (benutzer_id, mandant_id, recht, erlaubt) values ($1, $2, $3, $4)
             on conflict (benutzer_id, mandant_id, recht) do update set erlaubt = excluded.erlaubt, geaendert_von = app.aktueller_benutzer(), geaendert_am = now()`,
            [u, m, recht, erlaubt],
          );
        }
      }
      return Object.fromEntries(werte);
    });
  }

  /** Ausnahmen eines Benutzers setzen: an = zusätzlich freischalten, aus = ausblenden (ersetzt die bisherigen). */
  @Put('mandanten/:id/menue/benutzer/:benutzer')
  benutzer(@BenutzerId() b: string, @Param('id') idRoh: string, @Param('benutzer') bRoh: string, @Body() body: unknown) {
    const m = uuid(idRoh);
    const u = uuid(bRoh, 'benutzer');
    const an = bereichsliste((body as { an?: unknown } | null)?.an, 'an');
    const aus = bereichsliste((body as { aus?: unknown } | null)?.aus, 'aus');
    if (an.some((x) => aus.includes(x))) throw new BadRequestException('Ein Bereich kann nicht zugleich frei und ausgeblendet sein.');
    return this.db.alsBenutzer(b, async (c) => {
      const darf = (await c.query('select app.darf_loeschen($1) as d', [m])).rows[0].d as boolean;
      if (!darf) throw new ForbiddenException('Menüpunkte verwalten dürfen nur Mandantenleiter und Administratoren.');
      const mitglied = await c.query('select 1 from app.benutzer_mandant where benutzer_id = $1 and mandant_id = $2', [u, m]);
      if (!mitglied.rowCount) throw new BadRequestException('Der Benutzer gehört nicht zu diesem Mandanten.');
      await c.query('delete from app.menue_benutzer where benutzer_id = $1 and mandant_id = $2', [u, m]);
      const zeilen = [...an.map((x) => [x, true] as const), ...aus.map((x) => [x, false] as const)];
      if (zeilen.length) {
        await c.query(
          `insert into app.menue_benutzer (benutzer_id, mandant_id, bereich, sichtbar)
           select $1, $2, unnest($3::text[]), unnest($4::boolean[])`,
          [u, m, zeilen.map((z) => z[0]), zeilen.map((z) => z[1])],
        );
      }
      return { an, aus };
    });
  }
}
