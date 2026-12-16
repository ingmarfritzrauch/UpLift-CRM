// Prüft, dass die Datenbank Mandantentrennung, Rollen und Freigaben selbst erzwingt.
// Läuft gegen eine Datenbank mit Grundschema und Beispieldaten, als Anwendungsrolle crm_app:
//   DATABASE_URL=postgresql://crm_app:...@host/db npm run test:db
// Jeder Test läuft in einer Transaktion, die am Ende zurückgerollt wird.
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';

const url = process.env.DATABASE_URL;
const M = { MS: '00000000-0000-4000-a000-000000000001', AR: '00000000-0000-4000-a000-000000000002' };
const U = {
  lena: '00000000-0000-4000-b000-000000000001',   // MS Mandantenleiter, AR Leser
  markus: '00000000-0000-4000-b000-000000000002', // AR Mandantenleiter
  anna: '00000000-0000-4000-b000-000000000003',   // MS Vertrieb
  jonas: '00000000-0000-4000-b000-000000000004',  // MS Leser
};
const F = {
  huber: '00000000-0000-4000-c000-000000000001',    // MS, betreut von Lena
  brenner: '00000000-0000-4000-c000-000000000002',  // MS, angelegt von Anna
  vogt: '00000000-0000-4000-c000-000000000004',     // AR
  oberhofer: '00000000-0000-4000-c000-000000000006', // AR, für MS zum Bearbeiten freigegeben inkl. Personen
};

let pool;
before(() => { pool = new pg.Pool({ connectionString: url, max: 2 }); });
after(() => pool.end());

// Führt fn als angemeldeter Benutzer in einer Transaktion aus und rollt danach zurück.
async function als(benutzer, fn) {
  const c = await pool.connect();
  try {
    await c.query('begin');
    if (benutzer) await c.query("select set_config('app.benutzer_id', $1, true)", [benutzer]);
    return await fn(c);
  } finally {
    await c.query('rollback');
    c.release();
  }
}
const namen = (rows) => rows.map((r) => r.name).sort();

describe('Grundsätzliches', { skip: !url && 'DATABASE_URL nicht gesetzt' }, () => {
  it('läuft nicht als Superuser und umgeht RLS nicht', async () => {
    const { rows } = await pool.query('select rolsuper, rolbypassrls from pg_roles where rolname = current_user');
    assert.deepEqual(rows[0], { rolsuper: false, rolbypassrls: false });
  });

  it('ohne angemeldeten Benutzer ist nichts sichtbar', () => als(null, async (c) => {
    for (const t of ['mandant', 'benutzer', 'firma', 'kontaktperson', 'kundenkonto', 'freigabe']) {
      const { rows } = await c.query(`select count(*)::int as n from app.${t}`);
      assert.equal(rows[0].n, 0, t);
    }
  }));
});

describe('Mandantentrennung', { skip: !url && 'DATABASE_URL nicht gesetzt' }, () => {
  it('Markus (nur AR) sieht nur AR-Firmen', () => als(U.markus, async (c) => {
    const { rows } = await c.query('select name from app.firma');
    assert.deepEqual(namen(rows), ['Delikatessen Vogt', 'Hotel Seeblick', 'Räucherei Oberhofer']);
  }));

  it('Anna (nur MS) sieht MS-Firmen plus die freigegebene Räucherei', () => als(U.anna, async (c) => {
    const { rows } = await c.query('select name from app.firma');
    assert.deepEqual(namen(rows), ['Alpenmarkt Brenner GmbH', 'Feinkost Huber KG', 'Metzgerei Lanz', 'Räucherei Oberhofer']);
  }));

  it('Anna sieht Personen der freigegebenen Firma, aber keine anderen AR-Personen', () => als(U.anna, async (c) => {
    const { rows } = await c.query('select nachname from app.kontaktperson where mandant_id = $1', [M.AR]);
    assert.deepEqual(rows.map((r) => r.nachname), ['Oberhofer']);
  }));

  it('Kundenkonten fremder Firmen bleiben unsichtbar', () => als(U.anna, async (c) => {
    const { rows } = await c.query('select nummer from app.kundenkonto where firma_id = $1', [F.vogt]);
    assert.equal(rows.length, 0);
  }));

  it('Markus kann keine Firma im MS-Mandanten anlegen', () => als(U.markus, async (c) => {
    await assert.rejects(
      c.query("insert into app.firma (mandant_id, name) values ($1, 'Test')", [M.MS]),
      /row-level security/);
  }));

  it('Der Mandant einer Firma lässt sich nicht ändern', () => als(U.lena, async (c) => {
    await assert.rejects(
      c.query('update app.firma set mandant_id = $1 where id = $2', [M.AR, F.huber]),
      /Mandant eines Datensatzes kann nicht geändert werden|row-level security/);
  }));

  it('Eine Person kann nicht an eine Firma eines anderen Mandanten gehängt werden', () => als(U.lena, async (c) => {
    await assert.rejects(
      c.query("insert into app.kontaktperson (mandant_id, firma_id, nachname) values ($1, $2, 'Test')", [M.MS, F.vogt]),
      /foreign key/);
  }));
});

describe('Rollen', { skip: !url && 'DATABASE_URL nicht gesetzt' }, () => {
  it('Leser darf lesen, aber nicht ändern', () => als(U.jonas, async (c) => {
    const sichtbar = await c.query('select count(*)::int as n from app.firma where mandant_id = $1', [M.MS]);
    assert.equal(sichtbar.rows[0].n, 3);
    const upd = await c.query("update app.firma set notiz = 'x' where id = $1", [F.huber]);
    assert.equal(upd.rowCount, 0);
    await assert.rejects(c.query("insert into app.firma (mandant_id, name) values ($1, 'Test')", [M.MS]), /row-level security/);
  }));

  it('Vertrieb darf anlegen und ändern, aber nicht löschen', () => als(U.anna, async (c) => {
    const neu = await c.query("insert into app.firma (mandant_id, name) values ($1, 'Neue Firma') returning id, erstellt_von", [M.MS]);
    assert.equal(neu.rows[0].erstellt_von, U.anna);
    const upd = await c.query("update app.firma set notiz = 'geändert' where id = $1 returning geaendert_von", [F.huber]);
    assert.equal(upd.rows[0].geaendert_von, U.anna);
    const del = await c.query('delete from app.firma where id = $1', [F.huber]);
    assert.equal(del.rowCount, 0);
  }));

  it('Mandantenleiter darf löschen', () => als(U.lena, async (c) => {
    const del = await c.query('delete from app.firma where id = $1', [F.huber]);
    assert.equal(del.rowCount, 1);
  }));

  it('Lena ist in AR nur Leser: AR-Firmen sichtbar, aber nicht änderbar', () => als(U.lena, async (c) => {
    const upd = await c.query("update app.firma set notiz = 'x' where id = $1", [F.vogt]);
    assert.equal(upd.rowCount, 0);
  }));
});

describe('Freigaben', { skip: !url && 'DATABASE_URL nicht gesetzt' }, () => {
  it('Freigabe "bearbeiten" erlaubt Änderungen, aber kein Löschen', () => als(U.anna, async (c) => {
    const upd = await c.query("update app.firma set notiz = 'von MS ergänzt' where id = $1", [F.oberhofer]);
    assert.equal(upd.rowCount, 1);
    const del = await c.query('delete from app.firma where id = $1', [F.oberhofer]);
    assert.equal(del.rowCount, 0);
  }));

  it('"bearbeiten" wirkt nicht für Leser im Ziel-Mandanten', () => als(U.jonas, async (c) => {
    const upd = await c.query("update app.firma set notiz = 'x' where id = $1", [F.oberhofer]);
    assert.equal(upd.rowCount, 0);
  }));

  it('Mandantenleiter gibt eine Firma frei, danach ist sie im anderen Mandanten sichtbar', async () => {
    await als(U.markus, async (c) => {
      await c.query(`insert into app.freigabe (typ, datensatz_id, von_mandant, an_mandant, recht)
                     values ('firma', $1, $2, $3, 'lesen')`, [F.vogt, M.AR, M.MS]);
      await c.query("select set_config('app.benutzer_id', $1, true)", [U.anna]);
      const { rows } = await c.query('select name from app.firma where id = $1', [F.vogt]);
      assert.deepEqual(namen(rows), ['Delikatessen Vogt']);
      const upd = await c.query("update app.firma set notiz = 'x' where id = $1", [F.vogt]);
      assert.equal(upd.rowCount, 0, 'nur Leserecht freigegeben');
    });
  });

  it('Niemand kann Datensätze eines fremden Mandanten freigeben', () => als(U.lena, async (c) => {
    await assert.rejects(
      c.query(`insert into app.freigabe (typ, datensatz_id, von_mandant, an_mandant)
               values ('firma', $1, $2, $3)`, [F.vogt, M.AR, M.MS]),
      /row-level security/);
  }));

  it('Vertrieb darf nur eigene Datensätze freigeben', () => als(U.anna, async (c) => {
    await c.query(`insert into app.freigabe (typ, datensatz_id, von_mandant, an_mandant)
                   values ('firma', $1, $2, $3)`, [F.brenner, M.MS, M.AR]);
    await assert.rejects(
      c.query(`insert into app.freigabe (typ, datensatz_id, von_mandant, an_mandant)
               values ('firma', $1, $2, $3)`, [F.huber, M.MS, M.AR]),
      /row-level security/);
  }));
});

describe('Protokoll', { skip: !url && 'DATABASE_URL nicht gesetzt' }, () => {
  it('Änderungen werden mit Benutzer und Mandant protokolliert', () => als(U.lena, async (c) => {
    await c.query("update app.firma set telefon = '+49 89 000' where id = $1", [F.huber]);
    const { rows } = await c.query(
      "select benutzer_id, mandant_id, aktion from app.protokoll where datensatz_id = $1 order by id desc limit 1", [F.huber]);
    assert.deepEqual(rows[0], { benutzer_id: U.lena, mandant_id: M.MS, aktion: 'update' });
  }));

  it('Vertrieb sieht das Protokoll nicht', () => als(U.anna, async (c) => {
    await c.query("update app.firma set telefon = '+49 89 000' where id = $1", [F.huber]);
    const { rows } = await c.query('select count(*)::int as n from app.protokoll');
    assert.equal(rows[0].n, 0);
  }));
});
