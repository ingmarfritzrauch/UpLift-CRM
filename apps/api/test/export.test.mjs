// Daten exportieren ist ein Recht je Rolle (Standard: Mandantenleiter und Administratoren) mit Ausnahmen je Benutzer, getrennt je Mandant.
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import main from '../dist/main.js';

const url = process.env.DATABASE_URL;
const MS = '00000000-0000-4000-a000-000000000001';
const AR = '00000000-0000-4000-a000-000000000002';
const ANNA = '00000000-0000-4000-b000-000000000003'; // MS Vertrieb
let app;
let basis;

async function roh(benutzer, methode, pfad, body) {
  return fetch(basis + pfad, {
    method: methode,
    headers: { 'content-type': 'application/json', 'x-benutzer': benutzer },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}
const status = async (...a) => (await roh(...a)).status;
const exportiert = async (benutzer, mandant) =>
  (await (await roh(benutzer, 'GET', '/api/ich')).json()).mandanten.find((m) => m.id === mandant).exportieren;

describe('Exportrecht', { skip: !url && 'DATABASE_URL nicht gesetzt' }, () => {
  before(async () => {
    process.env.AUTH_MODUS = 'dev';
    app = await main.erstelleApp();
    await app.listen(0);
    basis = (await app.getUrl()).replace('[::1]', 'localhost');
  });

  after(async () => {
    await roh('admin@uplift.example', 'PUT', `/api/mandanten/${MS}/rechte/rollen/vertrieb`, { exportieren: false });
    await roh('admin@uplift.example', 'PUT', `/api/mandanten/${MS}/rechte/rollen/mandantenleiter`, { exportieren: true });
    await roh('admin@uplift.example', 'PUT', `/api/mandanten/${MS}/rechte/benutzer/${ANNA}`, { exportieren: null });
    await app.close();
  });

  it('Standard: Mandantenleiter darf, Vertrieb und Leser nicht', async () => {
    assert.equal(await exportiert('lm@uplift.example', MS), true);
    assert.equal(await exportiert('lm@uplift.example', AR), false, 'in AR ist Lena nur Leserin');
    assert.equal(await exportiert('ap@uplift.example', MS), false);
    const r = await roh('lm@uplift.example', 'GET', `/api/export/firmen?mandant=${MS}`);
    assert.equal(r.status, 200);
    assert.match(r.headers.get('content-type'), /text\/csv/);
    const bytes = Buffer.from(await r.arrayBuffer());
    assert.deepEqual([...bytes.subarray(0, 3)], [0xef, 0xbb, 0xbf], 'UTF-8 mit BOM, damit Excel Umlaute richtig zeigt');
    const text = bytes.subarray(3).toString('utf8');
    assert.ok(text.startsWith('Name;Kategorie'));
    assert.ok(text.includes('Feinkost Huber KG'));
    assert.equal(await status('ap@uplift.example', 'GET', `/api/export/firmen?mandant=${MS}`), 403);
    assert.equal(await status('je@uplift.example', 'GET', `/api/export/projekte?mandant=${MS}`), 403);
    assert.equal(await status('lm@uplift.example', 'GET', `/api/export/projekte?mandant=${AR}`), 403);
    assert.equal(await status('lm@uplift.example', 'GET', `/api/export/projekte?mandant=${MS}`), 200);
  });

  it('Rolle freischalten und Ausnahme je Benutzer sperren', async () => {
    assert.equal(await status('lm@uplift.example', 'PUT', `/api/mandanten/${MS}/rechte/rollen/vertrieb`, { exportieren: true }), 200);
    assert.equal(await exportiert('ap@uplift.example', MS), true);
    assert.equal(await status('ap@uplift.example', 'GET', `/api/export/firmen?mandant=${MS}`), 200);
    assert.equal(await status('lm@uplift.example', 'PUT', `/api/mandanten/${MS}/rechte/benutzer/${ANNA}`, { exportieren: false }), 200);
    assert.equal(await status('ap@uplift.example', 'GET', `/api/export/firmen?mandant=${MS}`), 403);
    const v = await (await roh('lm@uplift.example', 'GET', `/api/mandanten/${MS}/menue`)).json();
    assert.equal(v.rechte.vertrieb.exportieren, true);
    assert.equal(v.rechte.leser.exportieren, false);
    assert.deepEqual(v.benutzer.find((u) => u.id === ANNA).rechte, { exportieren: false });
    await roh('lm@uplift.example', 'PUT', `/api/mandanten/${MS}/rechte/benutzer/${ANNA}`, { exportieren: null });
    assert.equal(await exportiert('ap@uplift.example', MS), true, 'null = wieder wie Rolle');
  });

  it('nur Mandantenleiter und Administratoren vergeben Rechte; ungültiges wird abgelehnt', async () => {
    assert.equal(await status('ap@uplift.example', 'PUT', `/api/mandanten/${MS}/rechte/rollen/vertrieb`, { exportieren: true }), 403);
    assert.equal(await status('lm@uplift.example', 'PUT', `/api/mandanten/${AR}/rechte/rollen/leser`, { exportieren: true }), 403);
    assert.equal(await status('lm@uplift.example', 'PUT', `/api/mandanten/${MS}/rechte/rollen/vertrieb`, { loeschen: true }), 400);
    assert.equal(await status('lm@uplift.example', 'PUT', `/api/mandanten/${MS}/rechte/rollen/vertrieb`, { exportieren: null }), 400);
  });
});
