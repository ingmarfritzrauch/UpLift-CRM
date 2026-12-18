import { BadRequestException, Body, Controller, ForbiddenException, Get, HttpCode, Param, Post, Put, UseGuards } from '@nestjs/common';
import type { PoolClient } from 'pg';
import { AuthGuard, BenutzerId } from './auth';
import { Bereich } from './bereich';
import { DbService } from './db.service';
import { felder, uuid } from './eingabe';
import { O365SyncDienst } from './o365-sync';
import { sharepointBereit } from './sharepoint';

const TENANT = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const SPALTEN = `s.aktiv, s.kontakte, s.termine, s.tenant_id, s.aufraeumen, s.letzter_lauf, s.letzter_erfolg, s.fehler, s.ergebnis,
  s.geaendert_am, gv.name as geaendert_von_name`;

async function zustand(c: PoolClient, benutzer: string) {
  const { rows } = await c.query(
    `select b.id, b.name, b.email, ${SPALTEN}, app.o365_tenant_vorschlag(b.id) as tenant_vorschlag,
            (select count(*)::int from app.o365_sync_eintrag x where x.benutzer_id = b.id and x.art <> 'termin') as kontakte_anzahl,
            (select count(*)::int from app.o365_sync_eintrag x where x.benutzer_id = b.id and x.art = 'termin') as termine_anzahl
     from app.benutzer b left join app.o365_sync s on s.benutzer_id = b.id left join app.benutzer gv on gv.id = s.geaendert_von
     where b.id = $1 and app.o365_darf(b.id)`, [benutzer]);
  if (!rows[0]) throw new ForbiddenException('Keine Berechtigung für diesen Benutzer.');
  const r = rows[0];
  return { ...r, aktiv: !!r.aktiv, kontakte: r.kontakte ?? true, termine: r.termine ?? true, aufraeumen: !!r.aufraeumen,
    kontakte_anzahl: r.kontakte_anzahl ?? 0, termine_anzahl: r.termine_anzahl ?? 0 };
}

/** Einschalten, ausschalten (auf Wunsch mit Aufräumen in Outlook), Kontakte/Termine wählen, Tenant setzen. */
async function speichern(c: PoolClient, benutzer: string, body: unknown) {
  const w = felder(body, ['aktiv', 'kontakte', 'termine', 'tenant_id', 'aufraeumen']);
  for (const k of ['aktiv', 'kontakte', 'termine', 'aufraeumen']) {
    if (w[k] !== undefined && typeof w[k] !== 'boolean') throw new BadRequestException(`${k} muss wahr oder falsch sein.`);
  }
  let tenant: string | null | undefined;
  if (w.tenant_id !== undefined) {
    tenant = w.tenant_id === null ? null : String(w.tenant_id).trim() || null;
    if (tenant && !TENANT.test(tenant)) throw new BadRequestException('Die Tenant-ID ist eine GUID (Entra ID → Übersicht → Mandanten-ID).');
  }
  if (!(await c.query('select app.o365_darf($1) as ok', [benutzer])).rows[0].ok) {
    throw new ForbiddenException('Den Sync schalten nur der Benutzer selbst sowie Mandantenleiter und Administratoren.');
  }
  if (w.kontakte === false && w.termine === false) throw new BadRequestException('Bitte Kontakte, Termine oder beides wählen.');
  const aktiv = w.aktiv as boolean | undefined;
  await c.query(
    `insert into app.o365_sync (benutzer_id, aktiv, kontakte, termine, tenant_id, aufraeumen)
     values ($1, coalesce($2, false), coalesce($3, true), coalesce($4, true), $5, coalesce($6, false) and not coalesce($2, false))
     on conflict (benutzer_id) do update set
       aktiv = coalesce($2, app.o365_sync.aktiv),
       kontakte = coalesce($3, app.o365_sync.kontakte),
       termine = coalesce($4, app.o365_sync.termine),
       tenant_id = case when $7 then $5 else app.o365_sync.tenant_id end,
       -- Einschalten bricht ein offenes Aufräumen ab; Ausschalten mit aufraeumen=true entfernt beim nächsten Lauf alles aus Outlook.
       aufraeumen = case when $2 is true then false when $2 is false then coalesce($6, false) else app.o365_sync.aufraeumen end,
       fehler = case when $2 is true and not app.o365_sync.aktiv then null else app.o365_sync.fehler end,
       geaendert_von = app.aktueller_benutzer(), geaendert_am = now()`,
    [benutzer, aktiv ?? null, w.kontakte ?? null, w.termine ?? null, tenant ?? null, w.aufraeumen ?? null, tenant !== undefined]);
  return zustand(c, benutzer);
}

/**
 * Office-365-Sync (Einstellungen → Office 365): jeder Benutzer für sich, Mandantenleiter und Administratoren für die Benutzer
 * ihres Mandanten. Standard: aus.
 */
@Controller('api')
@UseGuards(AuthGuard)
export class O365Controller {
  constructor(private readonly db: DbService, private readonly sync: O365SyncDienst) {}

  @Get('office365/ich')
  async ich(@BenutzerId() b: string) {
    return { ...(await this.db.alsBenutzer(b, (c) => zustand(c, b))), server_bereit: sharepointBereit() };
  }

  @Put('office365/ich')
  async ichSpeichern(@BenutzerId() b: string, @Body() body: unknown) {
    return { ...(await this.db.alsBenutzer(b, (c) => speichern(c, b, body))), server_bereit: sharepointBereit() };
  }

  @Post('office365/ich/jetzt')
  @HttpCode(200)
  async ichJetzt(@BenutzerId() b: string) {
    return this.jetzt(b, b);
  }

  /** Benutzer des Mandanten mit ihrem Sync-Stand (Mandantenleiter und Administratoren). */
  @Bereich('einstellungen')
  @Get('mandanten/:mandant/office365')
  liste(@BenutzerId() b: string, @Param('mandant') mRoh: string) {
    const m = uuid(mRoh, 'mandant');
    return this.db.alsBenutzer(b, async (c) => {
      if (!(await c.query('select app.darf_loeschen($1) as ok', [m])).rows[0].ok) {
        throw new ForbiddenException('Die Übersicht sehen Mandantenleiter und Administratoren.');
      }
      const { rows } = await c.query(
        `select b.id, b.name, b.email, ${SPALTEN}, app.o365_tenant_vorschlag(b.id) as tenant_vorschlag
         from app.benutzer_mandant bm join app.benutzer b on b.id = bm.benutzer_id and b.aktiv
         left join app.o365_sync s on s.benutzer_id = b.id left join app.benutzer gv on gv.id = s.geaendert_von
         where bm.mandant_id = $1 order by b.name`, [m]);
      return { benutzer: rows.map((r) => ({ ...r, aktiv: !!r.aktiv, kontakte: r.kontakte ?? true, termine: r.termine ?? true,
        aufraeumen: !!r.aufraeumen })), server_bereit: sharepointBereit() };
    });
  }

  @Bereich('einstellungen')
  @Put('mandanten/:mandant/office365/:benutzer')
  async fuerBenutzer(@BenutzerId() b: string, @Param('mandant') mRoh: string, @Param('benutzer') zRoh: string, @Body() body: unknown) {
    const m = uuid(mRoh, 'mandant');
    const z = uuid(zRoh, 'benutzer');
    await this.leiter(b, m, z);
    return this.db.alsBenutzer(b, (c) => speichern(c, z, body));
  }

  @Bereich('einstellungen')
  @Post('mandanten/:mandant/office365/:benutzer/jetzt')
  @HttpCode(200)
  async fuerBenutzerJetzt(@BenutzerId() b: string, @Param('mandant') mRoh: string, @Param('benutzer') zRoh: string) {
    const m = uuid(mRoh, 'mandant');
    const z = uuid(zRoh, 'benutzer');
    await this.leiter(b, m, z);
    return this.jetzt(b, z);
  }

  private async leiter(b: string, m: string, z: string) {
    const ok = await this.db.alsBenutzer(b, async (c) => (await c.query(
      `select app.darf_loeschen($1) and exists (select from app.benutzer_mandant where mandant_id = $1 and benutzer_id = $2) as ok`, [m, z])).rows[0].ok);
    if (!ok) throw new ForbiddenException('Nur Mandantenleiter und Administratoren schalten den Sync für Benutzer ihres Mandanten.');
  }

  /** Sofort abgleichen. Der Lauf läuft als der Benutzer, dessen Postfach es ist. */
  private async jetzt(b: string, z: string) {
    const e = await this.db.alsBenutzer(b, (c) => zustand(c, z));
    if (!e.aktiv && !e.aufraeumen) throw new BadRequestException('Der Sync ist für diesen Benutzer ausgeschaltet.');
    let ergebnis = null;
    let fehler: string | null = null;
    try { ergebnis = await this.sync.lauf(z); } catch (f) { fehler = f instanceof Error ? f.message : String(f); }
    return { ...(await this.db.alsBenutzer(b, (c) => zustand(c, z))), server_bereit: sharepointBereit(), lauf: ergebnis, lauf_fehler: fehler };
  }
}
