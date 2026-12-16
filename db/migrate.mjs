// Spielt alle noch nicht angewendeten Migrationen aus db/migrations ein (in Dateinamen-Reihenfolge).
// Mit --seed zusätzlich die Beispieldaten aus db/seed.
// Verbindet sich als Eigentümer-Rolle: DATABASE_URL_ADMIN.
// Ist APP_DB_PASSWORD gesetzt, darf sich die Anwendungsrolle crm_app damit anmelden.
import { readdir, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const url = process.env.DATABASE_URL_ADMIN;
if (!url) {
  console.error('DATABASE_URL_ADMIN fehlt (siehe .env.example).');
  process.exit(1);
}

const dir = (sub) => fileURLToPath(new URL(sub, import.meta.url));
const client = new pg.Client({ connectionString: url });
await client.connect();

try {
  await client.query(`create table if not exists public.schema_migrationen (
    datei text primary key, angewendet_am timestamptz not null default now())`);
  const done = new Set((await client.query('select datei from public.schema_migrationen')).rows.map((r) => r.datei));
  const files = (await readdir(dir('./migrations/'))).filter((f) => f.endsWith('.sql')).sort();

  for (const f of files) {
    if (done.has(f)) continue;
    const sql = await readFile(dir('./migrations/' + f), 'utf8');
    await client.query('begin');
    try {
      await client.query(sql);
      await client.query('insert into public.schema_migrationen (datei) values ($1)', [f]);
      await client.query('commit');
      console.log('Migration angewendet:', f);
    } catch (e) {
      await client.query('rollback');
      throw new Error(`Migration ${f} fehlgeschlagen: ${e.message}`);
    }
  }

  if (process.env.APP_DB_PASSWORD) {
    await client.query(`alter role crm_app login password ${client.escapeLiteral(process.env.APP_DB_PASSWORD)}`);
  }

  if (process.argv.includes('--seed')) {
    // Jede Beispieldaten-Datei wird genau einmal eingespielt, vermerkt als "seed/<datei>".
    const erledigt = new Set((await client.query('select datei from public.schema_migrationen')).rows.map((r) => r.datei));
    // Ältere Fassungen vermerkten die Stammdaten nicht; vorhandene Mandanten heißen: schon geladen.
    if (!erledigt.has('seed/001_stammdaten.sql') && (await client.query('select 1 from app.mandant limit 1')).rowCount) {
      await client.query('insert into public.schema_migrationen (datei) values ($1)', ['seed/001_stammdaten.sql']);
      erledigt.add('seed/001_stammdaten.sql');
    }
    for (const f of (await readdir(dir('./seed/'))).filter((x) => x.endsWith('.sql')).sort()) {
      if (erledigt.has('seed/' + f)) continue;
      await client.query('begin');
      try {
        await client.query(await readFile(dir('./seed/' + f), 'utf8'));
        await client.query('insert into public.schema_migrationen (datei) values ($1)', ['seed/' + f]);
        await client.query('commit');
        console.log('Beispieldaten geladen:', f);
      } catch (e) {
        await client.query('rollback');
        throw new Error(`Beispieldaten ${f} fehlgeschlagen: ${e.message}`);
      }
    }
  }
} finally {
  await client.end();
}
