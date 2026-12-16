import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { Pool, PoolClient } from 'pg';

/**
 * Zugriff auf PostgreSQL als Anwendungsrolle crm_app.
 * Jede Abfrage für einen Benutzer läuft in einer eigenen Transaktion, in der
 * app.benutzer_id gesetzt ist. Die Row-Level-Security der Datenbank entscheidet
 * dann, was dieser Benutzer sehen und ändern darf.
 */
@Injectable()
export class DbService implements OnModuleDestroy {
  private readonly pool: Pool;

  constructor() {
    const url = process.env.DATABASE_URL;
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

  async onModuleDestroy() {
    await this.pool.end();
  }
}
