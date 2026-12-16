import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { Pool, PoolClient } from 'pg';

/**
 * Zugriff auf PostgreSQL als Anwendungsrolle crm_app.
 * Jede Abfrage für einen Benutzer läuft in einer eigenen Transaktion, in der
 * app.benutzer_id gesetzt ist. Die Row-Level-Security der Datenbank entscheidet
 * dann, was dieser Benutzer sehen und ändern darf.
 */
/**
 * Verbindung der Anwendungsrolle crm_app. Ohne DATABASE_URL wird sie aus DATABASE_URL_ADMIN
 * und APP_DB_PASSWORD abgeleitet (gleicher Server, Benutzer crm_app); das genügt bei Anbietern,
 * die nur eine Verbindungsadresse für den Eigentümer liefern.
 */
export function appVerbindung(env = process.env): string | undefined {
  if (env.DATABASE_URL) return env.DATABASE_URL;
  if (!env.DATABASE_URL_ADMIN || !env.APP_DB_PASSWORD) return undefined;
  const u = new URL(env.DATABASE_URL_ADMIN);
  u.username = 'crm_app';
  u.password = encodeURIComponent(env.APP_DB_PASSWORD);
  return u.toString();
}

@Injectable()
export class DbService implements OnModuleDestroy {
  private readonly pool: Pool;

  constructor() {
    const url = appVerbindung();
    if (!url) throw new Error('DATABASE_URL fehlt (siehe .env.example).');
    this.pool = new Pool({ connectionString: url, max: Number(process.env.DB_POOL_MAX ?? 10) });
  }

  async alsBenutzer<T>(benutzerId: string, fn: (c: PoolClient) => Promise<T>): Promise<T> {
    const c = await this.pool.connect();
    try {
      await c.query('begin');
      await c.query("select set_config('app.benutzer_id', $1, true)", [benutzerId]);
      const ergebnis = await fn(c);
      await c.query('commit');
      return ergebnis;
    } catch (e) {
      await c.query('rollback').catch(() => undefined);
      throw e;
    } finally {
      c.release();
    }
  }

  /** Nur für die Anmeldung: Benutzer-ID zu einer E-Mail-Adresse. */
  async benutzerPerEmail(email: string): Promise<string | null> {
    const { rows } = await this.pool.query('select app.benutzer_per_email($1) as id', [email]);
    return rows[0]?.id ?? null;
  }

  /** Nur für die Schnittstelle: Mandant zu einem API-Schlüssel (SHA-256-Wert), null wenn unbekannt oder widerrufen. */
  async apiAnmelden(hash: string): Promise<string | null> {
    const { rows } = await this.pool.query('select app.api_anmelden($1) as m', [hash]);
    return rows[0]?.m ?? null;
  }

  /**
   * Abfrage ohne angemeldeten Benutzer. Nur für die Schnittstellen-Funktionen (app.api_*),
   * die selbst auf den Mandanten des geprüften API-Schlüssels einschränken.
   */
  system(sql: string, params: unknown[] = []) {
    return this.pool.query(sql, params);
  }

  async onModuleDestroy() {
    await this.pool.end();
  }
}
