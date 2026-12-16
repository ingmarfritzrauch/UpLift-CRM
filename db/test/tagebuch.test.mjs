// Zugriffsregeln des Tagebuchs, als Anwendungsrolle crm_app (siehe rls.test.mjs).
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';

const url = process.env.DATABASE_URL;
const M = { MS: '00000000-0000-4000-a000-000000000001', AR: '00000000-0000-4000-a000-000000000002' };
const U = {
  lena: '00000000-0000-4000-b000-000000000001',
  markus: '00000000-0000-4000-b000-000000000002',
  anna: '00000000-0000-4000-b000-000000000003',
  jonas: '00000000-0000-4000-b000-000000000004',
};
const F = { huber: '00000000-0000-4000-c000-000000000001', vogt: '00000000-0000-4000-c000-000000000004', oberhofer: '00000000-0000-4000-c000-000000000006' };
const P = { sabine: '00000000-0000-4000-d000-000000000001', vogt: '00000000-0000-4000-d000-000000000004', oberhofer: '00000000-0000-4000-d000-000000000005' };
const A = {
  jahresgespraech: '00000000-0000-4000-e000-000000000001',
  preisliste: '00000000-0000-4000-e000-000000000004',
  messe: '00000000-0000-4000-e000-000000000009',
  intern: '00000000-0000-4000-e000-000000000010',
};

let pool;
before(() => { pool = new pg.Pool({ connectionString: url, max: 2 }); });
after(() => pool.end());

async function als(benutzer, fn) {
  const c = await pool.connect();
  try {
    await c.query('begin');
    await c.query("select set_config('app.benutzer_id', $1, true)", [benutzer]);
    return await fn(c);
  } finally {
    await c.query('rollback');
    c.release();
  }
}
const titel = async (c, sql = 'select titel from app.aktivitaet', p = []) => (await c.query(sql, p)).rows.map((r) => r.titel).sort();
const neu = (c, werte) => {
  const k = Object.keys(werte);
  return c.query(`insert into app.aktivitaet (${k.join(', ')}) values (${k.map((_, i) => `$${i + 1}`).join(', ')}) returning *`, Object.values(werte));
};

describe('Tagebuch: Sichtbarkeit', { skip: !url && 'DATABASE_URL nicht gesetzt' }, () => {
  it('Anna sieht MS-Einträge und den AR-Termin, an dem sie teilnimmt, aber nicht den internen AR-Termin', () => als(U.anna, async (c) => {
    const t = await titel(c);
    assert.ok(t.includes('Messevorbereitung Gourmet 2027'));
    assert.ok(!t.includes('Interne Planung AR'));
    assert.ok(!t.includes('Besuch Delikatessen Vogt'));
    assert.equal(t.length, 8, '7 aus dem Tagebuch und die Freigabe-Aufgabe für Lena (db/seed/004)');
  }));

  it('Markus sieht nur AR-Einträge', () => als(U.markus, async (c) => {
    const { rows } = await c.query('select distinct mandant_id from app.aktivitaet');
    assert.deepEqual(rows.map((r) => r.mandant_id), [M.AR]);
  }));

  it('Belegung zeigt Anna den internen AR-Termin nur als Zeitblock ohne Titel', () => als(U.anna, async (c) => {
    const { rows } = await c.query("select * from app.belegung($1, current_date - 14, current_date + 14)", [[U.markus]]);
    assert.equal(rows.length, 3, 'Besuch Vogt, Telefonat Silvester, interne Planung');
    assert.deepEqual(Object.keys(rows[0]).sort(), ['beginn', 'benutzer_id', 'datum', 'dauer_min', 'mandant_kurz']);
    assert.ok(rows.every((r) => r.mandant_kurz === 'AR'));
  }));

  it('Belegung enthält nichts, was der Benutzer ohnehin sieht', () => als(U.lena, async (c) => {
    const { rows } = await c.query("select * from app.belegung($1, current_date - 14, current_date + 14)", [[U.markus, U.anna]]);
    assert.equal(rows.length, 0, 'Lena liest MS und AR');
  }));

  it('Belegung ist auf zwei Monate begrenzt', () => als(U.anna, async (c) => {
    const { rows } = await c.query("select * from app.belegung($1, current_date - 100, current_date + 100)", [[U.markus]]);
    assert.equal(rows.length, 0);
  }));
});

describe('Tagebuch: Anlegen und Verknüpfen', { skip: !url && 'DATABASE_URL nicht gesetzt' }, () => {
  it('Anna legt einen Termin an; Zuständige ist standardmäßig sie selbst, die Firma kommt aus der Person', () => als(U.anna, async (c) => {
    const { rows } = await neu(c, { mandant_id: M.MS, typ: 'telefonat', titel: 'Rückruf', datum: '2027-01-10', person_id: P.sabine });
    assert.equal(rows[0].zustaendig_id, U.anna);
    assert.equal(rows[0].firma_id, F.huber);
  }));

  it('Verknüpfung mit freigegebener Firma eines anderen Mandanten ist erlaubt', () => als(U.anna, async (c) => {
    const { rows } = await neu(c, { mandant_id: M.MS, typ: 'termin', titel: 'Besuch', datum: '2027-01-10', firma_id: F.oberhofer, person_id: P.oberhofer });
    assert.equal(rows[0].mandant_id, M.MS);
  }));

  it('Verknüpfung mit nicht sichtbarer Firma oder Person wird abgelehnt', () => als(U.anna, async (c) => {
    await assert.rejects(neu(c, { mandant_id: M.MS, typ: 'termin', titel: 'X', datum: '2027-01-10', firma_id: F.vogt }), /row-level security/);
    await c.query('rollback'); await c.query('begin');
    await c.query("select set_config('app.benutzer_id', $1, true)", [U.anna]);
    await assert.rejects(neu(c, { mandant_id: M.MS, typ: 'termin', titel: 'X', datum: '2027-01-10', person_id: P.vogt }), /row-level security/);
  }));

  it('Person muss zur gewählten Firma gehören', () => als(U.lena, async (c) => {
    await assert.rejects(neu(c, { mandant_id: M.MS, typ: 'termin', titel: 'X', datum: '2027-01-10', firma_id: F.huber, person_id: P.oberhofer }), /row-level security/);
  }));

  it('Zuständiger muss im Mandanten arbeiten; Teilnehmer dürfen aus anderen Mandanten kommen', () => als(U.lena, async (c) => {
    await assert.rejects(neu(c, { mandant_id: M.MS, typ: 'aufgabe', titel: 'X', datum: '2027-01-10', zustaendig_id: U.markus }), /Zuständige muss im Mandanten/);
    await c.query('rollback'); await c.query('begin');
    await c.query("select set_config('app.benutzer_id', $1, true)", [U.lena]);
    const { rows } = await neu(c, { mandant_id: M.MS, typ: 'termin', titel: 'Gemeinsam', datum: '2027-01-10', teilnehmer: [U.markus, U.lena, U.markus] });
    assert.deepEqual(rows[0].teilnehmer, [U.markus], 'doppelt und Zuständige entfernt');
  }));

  it('Leser kann nichts anlegen; Markus nicht in MS', async () => {
    await als(U.jonas, async (c) => {
      await assert.rejects(neu(c, { mandant_id: M.MS, typ: 'notiz', titel: 'X', datum: '2027-01-10' }), /row-level security/);
    });
    await als(U.markus, async (c) => {
      await assert.rejects(neu(c, { mandant_id: M.MS, typ: 'notiz', titel: 'X', datum: '2027-01-10', zustaendig_id: U.markus }), /row-level security|Zuständige/);
    });
  });
});

describe('Tagebuch: Ändern und Löschen', { skip: !url && 'DATABASE_URL nicht gesetzt' }, () => {
  it('Erledigen setzt und entfernt den Zeitpunkt', () => als(U.lena, async (c) => {
    const a = await c.query('update app.aktivitaet set erledigt = true where id = $1 returning erledigt_am', [A.preisliste]);
    assert.ok(a.rows[0].erledigt_am);
    const b = await c.query('update app.aktivitaet set erledigt = false where id = $1 returning erledigt_am', [A.preisliste]);
    assert.equal(b.rows[0].erledigt_am, null);
  }));

  it('Teilnehmerin aus anderem Mandanten sieht den Termin, darf ihn aber nicht ändern', () => als(U.anna, async (c) => {
    const r = await c.query("update app.aktivitaet set titel = 'x' where id = $1", [A.messe]);
    assert.equal(r.rowCount, 0);
  }));

  it('Vertrieb löscht nur selbst angelegte Einträge', () => als(U.anna, async (c) => {
    const fremd = await c.query('delete from app.aktivitaet where id = $1', [A.jahresgespraech]);
    assert.equal(fremd.rowCount, 0);
    const { rows } = await neu(c, { mandant_id: M.MS, typ: 'notiz', titel: 'Eigene Notiz', datum: '2027-01-10' });
    const eigen = await c.query('delete from app.aktivitaet where id = $1', [rows[0].id]);
    assert.equal(eigen.rowCount, 1);
  }));

  it('Wird eine Firma gelöscht, bleiben ihre Aktivitäten ohne Verknüpfung erhalten', () => als(U.lena, async (c) => {
    await c.query('delete from app.firma where id = $1', [F.huber]);
    const { rows } = await c.query('select firma_id, person_id from app.aktivitaet where id = $1', [A.jahresgespraech]);
    assert.deepEqual(rows[0], { firma_id: null, person_id: null });
  }));
});
