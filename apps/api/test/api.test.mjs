// Startet die gebaute API gegen eine Datenbank mit Beispieldaten und prüft die wichtigsten Abläufe über HTTP.
//   DATABASE_URL=postgresql://crm_app:...@host/db npm test -w apps/api
// Angelegte Testdaten werden am Ende wieder gelöscht.
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import main from '../dist/main.js';

const url = process.env.DATABASE_URL;
const MS = '00000000-0000-4000-a000-000000000001';
const AR = '00000000-0000-4000-a000-000000000002';
const HUBER = '00000000-0000-4000-c000-000000000001';
const VOGT = '00000000-0000-4000-c000-000000000004';
const OBERHOFER = '00000000-0000-4000-c000-000000000006';

let app;
let basis;
const aufraeumen = [];

async function api(benutzer, methode, pfad, body) {
  const res = await fetch(basis + pfad, {
    method: methode,
    headers: { 'content-type': 'application/json', ...(benutzer ? { 'x-benutzer': benutzer } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

describe('API', { skip: !url && 'DATABASE_URL nicht gesetzt' }, () => {
  before(async () => {
    process.env.AUTH_MODUS = 'dev';
    app = await main.erstelleApp();
    await app.listen(0);
    basis = (await app.getUrl()).replace('[::1]', 'localhost');
  });

  after(async () => {
    for (const pfad of aufraeumen.reverse()) await api('admin@uplift.example', 'DELETE', pfad);
    await app.close();
  });

  it('ohne Anmeldung gibt es nichts', async () => {
    assert.equal((await api(null, 'GET', '/api/ich')).status, 401);
    assert.equal((await api('niemand@example.com', 'GET', '/api/ich')).status, 401);
  });

  it('/ich liefert Mandanten und Rollen', async () => {
    const r = await api('lm@uplift.example', 'GET', '/api/ich');
    assert.equal(r.status, 200);
    assert.deepEqual(r.body.mandanten.map((m) => [m.kurz, m.rolle]), [['AR', 'leser'], ['MS', 'mandantenleiter']]);
  });

  it('Firmenliste je Mandant enthält freigegebene Firmen mit Herkunft', async () => {
    const r = await api('ap@uplift.example', 'GET', `/api/firmen?mandant=${MS}`);
    assert.equal(r.status, 200);
    const ober = r.body.find((f) => f.id === OBERHOFER);
    assert.ok(ober, 'freigegebene Firma fehlt');
    assert.equal(ober.freigegeben, true);
    assert.equal(ober.mandant_kurz, 'AR');
    assert.equal(r.body.filter((f) => !f.freigegeben).length, 3);
  });

  it('fremde Firma ist nicht abrufbar (404 statt 403)', async () => {
    const r = await api('ap@uplift.example', 'GET', `/api/firmen/${VOGT}`);
    assert.equal(r.status, 404);
  });

  it('Detail liefert Personen, Kundenkonten und Rechte', async () => {
    const r = await api('ap@uplift.example', 'GET', `/api/firmen/${HUBER}`);
    assert.equal(r.status, 200);
    assert.equal(r.body.personen.length, 2);
    assert.equal(r.body.kundenkonten[0].nummer, 'D10234');
    assert.deepEqual(r.body.rechte, { bearbeiten: true, loeschen: false, freigeben: false, personen_anlegen: true });
  });

  it('Suche findet per Wortanfang, im Mandanten und übergreifend', async () => {
    const imMs = await api('lm@uplift.example', 'GET', `/api/suche?q=vog&mandant=${MS}`);
    assert.equal(imMs.body.firmen.length, 0);
    const alle = await api('lm@uplift.example', 'GET', '/api/suche?q=vog&alle=1');
    assert.deepEqual(alle.body.firmen.map((f) => [f.name, f.mandant_kurz]), [['Delikatessen Vogt', 'AR']]);
    assert.equal(alle.body.personen[0].nachname, 'Vogt');
  });

  it('Vertrieb legt Firma und Person an, ändert sie, darf sie aber nicht löschen', async () => {
    const neu = await api('ap@uplift.example', 'POST', '/api/firmen', { mandant_id: MS, name: '  API-Test GmbH ', ort: 'Meran', land: 'IT' });
    assert.equal(neu.status, 201);
    aufraeumen.push(`/api/firmen/${neu.body.id}`);
    const p = await api('ap@uplift.example', 'POST', `/api/firmen/${neu.body.id}/personen`, { vorname: 'Eva', nachname: 'Test' });
    assert.equal(p.status, 201);
    const upd = await api('ap@uplift.example', 'PATCH', `/api/firmen/${neu.body.id}`, { telefon: '+39 1', unbekannt: 'wird ignoriert' });
    assert.equal(upd.status, 200);
    const d = await api('ap@uplift.example', 'GET', `/api/firmen/${neu.body.id}`);
    assert.equal(d.body.name, 'API-Test GmbH');
    assert.equal(d.body.telefon, '+39 1');
    assert.equal(d.body.geaendert_von_name, 'Anna Pichler');
    assert.equal((await api('ap@uplift.example', 'DELETE', `/api/firmen/${neu.body.id}`)).status, 403);
  });

  it('Leser darf nicht ändern, fremder Mandant darf nicht anlegen', async () => {
    assert.equal((await api('je@uplift.example', 'PATCH', `/api/firmen/${HUBER}`, { notiz: 'x' })).status, 403);
    assert.equal((await api('mst@uplift.example', 'POST', '/api/firmen', { mandant_id: MS, name: 'X' })).status, 403);
  });

  it('ungültige Eingaben werden abgelehnt', async () => {
    assert.equal((await api('lm@uplift.example', 'POST', '/api/firmen', { mandant_id: MS })).status, 400);
    assert.equal((await api('lm@uplift.example', 'GET', '/api/firmen/kein-uuid')).status, 400);
    assert.equal((await api('lm@uplift.example', 'PATCH', `/api/firmen/${HUBER}`, { name: '' })).status, 400);
    assert.equal((await api('lm@uplift.example', 'POST', '/api/firmen', { mandant_id: MS, name: { x: 1 } })).status, 400);
  });

  it('Freigabe erteilen, sichtbar machen und widerrufen', async () => {
    const f = await api('mst@uplift.example', 'POST', '/api/freigaben', { typ: 'firma', datensatz_id: VOGT, an_mandant: MS, recht: 'lesen' });
    assert.equal(f.status, 201);
    assert.equal((await api('ap@uplift.example', 'GET', `/api/firmen/${VOGT}`)).status, 200);
    assert.equal((await api('ap@uplift.example', 'PATCH', `/api/firmen/${VOGT}`, { notiz: 'x' })).status, 403);
    assert.equal((await api('mst@uplift.example', 'DELETE', `/api/freigaben/${f.body.id}`)).status, 204);
    assert.equal((await api('ap@uplift.example', 'GET', `/api/firmen/${VOGT}`)).status, 404);
  });

  it('fremde Datensätze kann niemand freigeben', async () => {
    const r = await api('lm@uplift.example', 'POST', '/api/freigaben', { typ: 'firma', datensatz_id: VOGT, an_mandant: MS });
    assert.equal(r.status, 403);
  });

  it('Kundenkonto-Nummer ist je Gesellschaft eindeutig', async () => {
    const r = await api('lm@uplift.example', 'POST', `/api/firmen/${HUBER}/kundenkonten`, { nummer: 'D10234', gesellschaft: 'MS' });
    assert.equal(r.status, 409);
  });
});
