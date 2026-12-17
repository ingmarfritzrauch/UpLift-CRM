// Eigene Reihenfolge der Reiter je Benutzer und Ansicht.
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import main from '../dist/main.js';

const url = process.env.DATABASE_URL;
let app;
let basis;

async function api(benutzer, methode, pfad, body) {
  const res = await fetch(basis + pfad, {
    method: methode,
    headers: { 'content-type': 'application/json', 'x-benutzer': benutzer },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

describe('Reiter-Reihenfolge', { skip: !url && 'DATABASE_URL nicht gesetzt' }, () => {
  before(async () => {
    process.env.AUTH_MODUS = 'dev';
    app = await main.erstelleApp();
    await app.listen(0);
    basis = (await app.getUrl()).replace('[::1]', 'localhost');
  });

  after(async () => {
    await api('ap@uplift.example', 'PUT', '/api/ich/reiter/firma', { reihenfolge: [] });
    await app.close();
  });

  it('jeder speichert seine eigene Reihenfolge, /ich liefert sie', async () => {
    const r = await api('ap@uplift.example', 'PUT', '/api/ich/reiter/firma', { reihenfolge: ['personen', 'tagebuch', 'personen'] });
    assert.equal(r.status, 200);
    assert.deepEqual(r.body.reihenfolge, ['personen', 'tagebuch']);
    assert.deepEqual((await api('ap@uplift.example', 'GET', '/api/ich')).body.reiter, { firma: ['personen', 'tagebuch'] });
    assert.deepEqual((await api('je@uplift.example', 'GET', '/api/ich')).body.reiter, {}, 'andere Benutzer sehen sie nicht');
  });

  it('leere Liste stellt die Standardreihenfolge wieder her', async () => {
    await api('ap@uplift.example', 'PUT', '/api/ich/reiter/firma', { reihenfolge: [] });
    assert.deepEqual((await api('ap@uplift.example', 'GET', '/api/ich')).body.reiter, {});
  });

  it('ungültige Angaben werden abgelehnt', async () => {
    assert.equal((await api('ap@uplift.example', 'PUT', '/api/ich/reiter/Firma!', { reihenfolge: ['a'] })).status, 400);
    assert.equal((await api('ap@uplift.example', 'PUT', '/api/ich/reiter/firma', { reihenfolge: 'a' })).status, 400);
    assert.equal((await api('ap@uplift.example', 'PUT', '/api/ich/reiter/firma', { reihenfolge: [1] })).status, 400);
  });
});
