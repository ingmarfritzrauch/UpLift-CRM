// Spielt alle noch nicht angewendeten Migrationen aus db/migrations ein (in Dateinamen-Reihenfolge).
// Mit --seed zusätzlich die Beispieldaten aus db/seed.
// Verbindet sich als Eigentümer-Rolle: DATABASE_URL_ADMIN.
// Ist APP_DB_PASSWORD gesetzt, darf sich die Anwendungsrolle crm_app damit anmelden.
import { createHash, randomBytes } from 'node:crypto';
import { mkdir, readdir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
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
  await dateienUebernehmen();
} finally {
  await client.end();
}

/**
 * Dateien, die noch in der Datenbank liegen (Beispieldaten, ältere Testdaten), in die Dateiablage verschieben:
 * Studio-Medien, Logo und Titelbild des Shops, Belege ohne SharePoint, Dokumente an Aktivitäten, Dateien von Externen, Siegel. Erst wird die Datei geschrieben und geprüft, dann der
 * Datensatz umgestellt; ein Abbruch lässt also nie einen Verweis ohne Datei zurück. Darf beliebig oft laufen.
 */
async function dateienUebernehmen() {
  const ablage = resolve(process.env.DATEI_VERZEICHNIS || fileURLToPath(new URL('../dateien', import.meta.url)));
  const ablegen = async (inhalt, soll) => {
    const sha = createHash('sha256').update(inhalt).digest('hex');
    if (soll && sha !== soll) throw new Error(`Prüfsumme passt nicht (${soll})`);
    const ziel = join(ablage, 'medien', sha.slice(0, 2), sha);
    if (!(await stat(ziel).then(() => true, () => false))) {
      await mkdir(join(ablage, 'tmp'), { recursive: true });
      const tmp = join(ablage, 'tmp', randomBytes(12).toString('hex'));
      await writeFile(tmp, inhalt, { mode: 0o600 });
      await mkdir(join(ziel, '..'), { recursive: true });
      await rename(tmp, ziel);
    }
    return sha;
  };
  const schritte = [
    ['Studio-Medien', 'select id, sha256, inhalt from app.medium where not ablage and inhalt is not null limit 20',
      'update app.medium set inhalt = null, ablage = true where id = $1 and sha256 = $2'],
    ['Belege', "select id, sha256, inhalt from app.beleg where speicher = 'db' and inhalt is not null limit 20",
      "update app.beleg set inhalt = null, speicher = 'datei' where id = $1 and sha256 = $2"],
    ['Shop-Logos', 'select mandant_id as id, null as sha256, logo as inhalt from app.shop_einstellung where logo is not null limit 20',
      'update app.shop_einstellung set logo = null, logo_sha256 = $2 where mandant_id = $1'],
    ['Shop-Titelbilder', 'select mandant_id as id, null as sha256, hintergrund as inhalt from app.shop_einstellung where hintergrund is not null limit 20',
      'update app.shop_einstellung set hintergrund = null, hintergrund_sha256 = $2 where mandant_id = $1'],
    ['Dokumente an Aktivitäten', 'select id, datei_sha256 as sha256, datei_inhalt as inhalt from app.aktivitaet where datei_inhalt is not null limit 20',
      'update app.aktivitaet set datei_inhalt = null, datei_ablage = true where id = $1 and datei_sha256 = $2'],
    ['Dateien von Externen', 'select id, datei_sha256 as sha256, datei_inhalt as inhalt from app.extern_beitrag where datei_inhalt is not null limit 20',
      'update app.extern_beitrag set datei_inhalt = null, datei_ablage = true where id = $1 and datei_sha256 = $2'],
    ['Siegel', 'select id, null as sha256, inhalt from app.briefbogen_siegel where inhalt is not null limit 20',
      'update app.briefbogen_siegel set inhalt = null, sha256 = $2 where id = $1'],
  ];
  for (const [was, lesen, umstellen] of schritte) {
    let anzahl = 0;
    const fehler = new Set();
    for (;;) {
      const { rows } = await client.query(lesen);
      const offen = rows.filter((r) => !fehler.has(r.id));
      if (!offen.length) break;
      for (const r of offen) {
        try {
          const sha = await ablegen(r.inhalt, r.sha256);
          await client.query(umstellen, [r.id, sha]);
          anzahl++;
        } catch (e) {
          fehler.add(r.id);
          console.error(`${was}: ${r.id} bleibt in der Datenbank: ${e.message}`);
        }
      }
      if (rows.length < 20 && offen.length === rows.length) break;
    }
    if (anzahl) console.log(`${was} in die Dateiablage verschoben: ${anzahl}`);
  }
}
