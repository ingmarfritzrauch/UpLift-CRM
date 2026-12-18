import { BadRequestException, Body, Controller, Delete, ForbiddenException, Get, HttpCode, Param, Post, Put, UseGuards } from '@nestjs/common';
import type { PoolClient } from 'pg';
import { AuthGuard, BenutzerId } from './auth';
import { Bereich } from './bereich';
import { DbService } from './db.service';
import { felder, uuid } from './eingabe';
import { bibliothekPruefen, sharepointBereit, websiteAufloesen } from './sharepoint';

const TENANT = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function laden(c: PoolClient, m: string) {
  const { rows } = await c.query(
    `select s.tenant_id, s.website, s.bibliothek, s.ordner, s.drive_url, s.geprueft_am, s.geaendert_am, b.name as geaendert_von_name,
            (select count(*)::int from app.beleg x where x.mandant_id = $1 and x.speicher = 'sharepoint') as belege
     from app.mandant_sharepoint s left join app.benutzer b on b.id = s.geaendert_von where s.mandant_id = $1`, [m]);
  const recht = (await c.query('select app.darf_loeschen($1) as ok', [m])).rows[0].ok as boolean;
  return { einstellung: rows[0] ?? null, server_bereit: sharepointBereit(), rechte: { aendern: recht } };
}

/** Einstellungen → SharePoint: wohin die Belege eines Mandanten gehen. Einrichten dürfen Mandantenleiter und Administratoren. */
@Controller('api/mandanten/:mandant/sharepoint')
@UseGuards(AuthGuard)
export class SharepointController {
  constructor(private readonly db: DbService) {}

  @Bereich('einstellungen')
  @Get()
  zeigen(@BenutzerId() b: string, @Param('mandant') mRoh: string) {
    const m = uuid(mRoh, 'mandant');
    return this.db.alsBenutzer(b, (c) => laden(c, m));
  }

  /** Tenant-ID, Website-Adresse und Bibliothek speichern. Uplift prüft dabei, ob es die Bibliothek erreicht. */
  @Bereich('einstellungen')
  @Put()
  async speichern(@BenutzerId() b: string, @Param('mandant') mRoh: string, @Body() body: unknown) {
    const m = uuid(mRoh, 'mandant');
    const w = felder(body, ['tenant_id', 'website', 'bibliothek', 'ordner'], ['tenant_id', 'website', 'bibliothek']);
    const tenant = String(w.tenant_id).trim();
    if (!TENANT.test(tenant)) throw new BadRequestException('Die Tenant-ID ist eine GUID (Entra ID → Übersicht → Mandanten-ID).');
    const website = String(w.website).trim().slice(0, 500);
    const bibliothek = String(w.bibliothek).trim().slice(0, 200);
    const ordner = String(w.ordner ?? 'Uplift/Belege').trim().replace(/^\/+|\/+$/g, '').slice(0, 200) || 'Uplift/Belege';
    if (ordner.split('/').some((x) => x === '..' || x === '.')) throw new BadRequestException('Der Ordner ist ungültig.');
    await this.darf(b, m);
    const ids = await websiteAufloesen(tenant, website, bibliothek);
    return this.db.alsBenutzer(b, async (c) => {
      await c.query(
        `insert into app.mandant_sharepoint (mandant_id, tenant_id, website, bibliothek, ordner, site_id, drive_id, drive_url)
         values ($1, $2, $3, $4, $5, $6, $7, $8)
         on conflict (mandant_id) do update set tenant_id = excluded.tenant_id, website = excluded.website, bibliothek = excluded.bibliothek,
           ordner = excluded.ordner, site_id = excluded.site_id, drive_id = excluded.drive_id, drive_url = excluded.drive_url,
           geprueft_am = now(), geaendert_von = app.aktueller_benutzer(), geaendert_am = now()`,
        [m, tenant, website, bibliothek, ordner, ids.site_id, ids.drive_id, ids.drive_url]);
      return laden(c, m);
    });
  }

  /** Verbindung erneut prüfen. */
  @Bereich('einstellungen')
  @Post('pruefen')
  @HttpCode(200)
  async pruefen(@BenutzerId() b: string, @Param('mandant') mRoh: string) {
    const m = uuid(mRoh, 'mandant');
    const s = await this.db.alsBenutzer(b, async (c) =>
      (await c.query('select tenant_id, drive_id from app.mandant_sharepoint where mandant_id = $1', [m])).rows[0]);
    if (!s) throw new BadRequestException('Noch nicht eingerichtet.');
    await bibliothekPruefen(s.tenant_id, s.drive_id);
    return this.db.alsBenutzer(b, async (c) => {
      await c.query('update app.mandant_sharepoint set geprueft_am = now() where mandant_id = $1', [m]);
      return laden(c, m);
    });
  }

  /** Einstellung entfernen. Schon abgelegte Belege bleiben in SharePoint und lassen sich weiter öffnen. */
  @Bereich('einstellungen')
  @Delete()
  async entfernen(@BenutzerId() b: string, @Param('mandant') mRoh: string) {
    const m = uuid(mRoh, 'mandant');
    await this.darf(b, m);
    return this.db.alsBenutzer(b, async (c) => {
      await c.query('delete from app.mandant_sharepoint where mandant_id = $1', [m]);
      return laden(c, m);
    });
  }

  private async darf(b: string, m: string) {
    const ok = await this.db.alsBenutzer(b, async (c) => (await c.query('select app.darf_loeschen($1) as ok', [m])).rows[0].ok);
    if (!ok) throw new ForbiddenException('Nur Mandantenleiter und Administratoren richten SharePoint ein.');
  }
}
