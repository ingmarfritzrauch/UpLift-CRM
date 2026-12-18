// Briefbogen je Mandant: Fußzeile (je Gesellschaft) und Siegel; nur Mandantenleiter und Administratoren ändern.
//   DATABASE_URL=postgresql://crm_app:...@host/db npm test -w apps/api
// Geänderte Werte werden am Ende zurückgesetzt, hochgeladene Siegel gelöscht.
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import main from '../dist/main.js';

const url = process.env.DATABASE_URL;
const MS = '00000000-0000-4000-a000-000000000001';
const AR = '00000000-0000-4000-a000-000000000002';
const ADMIN = 'admin@uplift.example';
const ANNA = 'ap@uplift.example';

let app;
let basis;
let msVorher;

async function api(benutzer, methode, pfad, body) {
  const res = await fetch(basis + pfad, {
    method: methode,
    headers: { 'content-type': 'application/json', 'x-benutzer': benutzer },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

const png = () => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from(`test ${Math.random()}`)]);

describe('Briefbogen', { skip: !url && 'DATABASE_URL nicht gesetzt' }, () => {
  before(async () => {
    process.env.AUTH_MODUS = 'dev';
    app = await main.erstelleApp();
    await app.listen(0);
    basis = (await app.getUrl()).replace('[::1]', 'localhost');
    msVorher = (await api(ADMIN, 'GET', `/api/briefbogen?mandant=${MS}`)).body.daten;
  });

  after(async () => {
    await api(ADMIN, 'PUT', '/api/briefbogen', { mandant_id: MS, gesellschaft: '', ...msVorher });
    await app.close();
  });

  it('Albert Rauch: Standard und R&S haben eigene Fußzeilen, Siegel gelten für beide', async () => {
    const std = await api(ADMIN, 'GET', `/api/briefbogen?mandant=${AR}`);
    assert.equal(std.status, 200, JSON.stringify(std.body));
    assert.equal(std.body.daten.hr, 'HRB Essen Nr. 5498');
    assert.deepEqual(std.body.gesellschaften, ['AR', 'R&S']);
    assert.ok(std.body.siegel.length >= 6);
    const rs = await api(ADMIN, 'GET', `/api/briefbogen?mandant=${AR}&gesellschaft=${encodeURIComponent('R&S')}`);
    assert.equal(rs.body.daten.gf, 'Inge Rauch, Christian Auer');
    assert.equal(rs.body.daten.iban, 'DE49 3604 0039 0425 0239 00');
  });

  it('Vertrieb sieht Einstellungen erst nach Freischaltung, darf dann lesen, aber nicht ändern', async () => {
    assert.equal((await api(ANNA, 'GET', `/api/briefbogen?mandant=${MS}`)).status, 403);
    await api(ADMIN, 'PUT', `/api/mandanten/${MS}/menue/rollen/vertrieb`, { aus: [] });
    const g = await api(ANNA, 'GET', `/api/briefbogen?mandant=${MS}`);
    assert.equal(g.status, 200);
    assert.equal(g.body.bearbeiten, false);
    assert.match(g.body.daten.zusatz, /Gesellschaftskapital/);
    const p = await api(ANNA, 'PUT', '/api/briefbogen', { mandant_id: MS, zusatz: 'nein' });
    await api(ADMIN, 'PUT', `/api/mandanten/${MS}/menue/rollen/vertrieb`, { aus: ['einstellungen'] });
    assert.equal(p.status, 404);
  });

  it('Administrator speichert Felder und lädt Siegel hoch und wieder weg', async () => {
    const p = await api(ADMIN, 'PUT', '/api/briefbogen', { mandant_id: MS, ...msVorher, hr: 'Test HR 1' });
    assert.equal(p.status, 200, JSON.stringify(p.body));
    assert.equal(p.body.daten.hr, 'Test HR 1');
    assert.equal((await api(ADMIN, 'PUT', '/api/briefbogen', { mandant_id: MS, hr: 'x'.repeat(201) })).status, 400);

    const res = await fetch(`${basis}/api/briefbogen/${MS}/siegel`, { method: 'POST', headers: { 'content-type': 'image/png', 'x-benutzer': ADMIN }, body: png() });
    const h = await res.json();
    assert.equal(res.status, 200, JSON.stringify(h));
    const neu = h.siegel.at(-1);
    const bild = await fetch(`${basis}/api/briefbogen/siegel/${neu.id}`, { headers: { 'x-benutzer': ANNA } });
    assert.equal(bild.status, 200);
    assert.equal(bild.headers.get('content-type'), 'image/png');
    assert.equal((await api(ANNA, 'DELETE', `/api/briefbogen/siegel/${neu.id}`)).status, 404);
    const weg = await api(ADMIN, 'DELETE', `/api/briefbogen/siegel/${neu.id}`);
    assert.equal(weg.status, 200);
    assert.ok(!weg.body.siegel.some((s) => s.id === neu.id));

    const falsch = await fetch(`${basis}/api/briefbogen/${MS}/siegel`, { method: 'POST', headers: { 'content-type': 'image/png', 'x-benutzer': ADMIN }, body: Buffer.from('kein bild') });
    assert.equal(falsch.status, 400);
  });
});
