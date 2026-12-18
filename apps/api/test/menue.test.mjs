// Menüpunkte je Rolle und Ausnahmen je Benutzer, getrennt je Mandant; ausgeblendete Bereiche sperrt auch die API.
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import main from '../dist/main.js';

const url = process.env.DATABASE_URL;
const MS = '00000000-0000-4000-a000-000000000001';
const AR = '00000000-0000-4000-a000-000000000002';
const ANNA = '00000000-0000-4000-b000-000000000003'; // MS Vertrieb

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
const menue = async (benutzer, mandant) =>
  (await api(benutzer, 'GET', '/api/ich')).body.mandanten.find((m) => m.id === mandant).menue;

describe('Menüpunkte', { skip: !url && 'DATABASE_URL nicht gesetzt' }, () => {
  before(async () => {
    process.env.AUTH_MODUS = 'dev';
    app = await main.erstelleApp();
    await app.listen(0);
    basis = (await app.getUrl()).replace('[::1]', 'localhost');
  });

  after(async () => {
    await api('admin@uplift.example', 'PUT', `/api/mandanten/${MS}/menue/rollen/vertrieb`, { aus: ['einstellungen'] });
    await api('admin@uplift.example', 'PUT', `/api/mandanten/${MS}/menue/rollen/mandantenleiter`, { aus: [] });
    await api('admin@uplift.example', 'PUT', `/api/mandanten/${MS}/menue/benutzer/${ANNA}`, {});
    await app.close();
  });

  it('ohne Einstellung sieht jeder alle Bereiche außer Einstellungen', async () => {
    const m = await menue('ap@uplift.example', MS);
    assert.ok(m.includes('studio') && m.includes('verkostungen') && m.includes('belege') && m.includes('dashboard'));
    assert.ok(!m.includes('einstellungen'), 'Einstellungen sind für Vertrieb zunächst ausgeblendet');
    assert.ok((await menue('lm@uplift.example', MS)).includes('einstellungen'));
    const v = (await api('lm@uplift.example', 'GET', `/api/mandanten/${MS}/menue`)).body;
    assert.ok(v.rollen.vertrieb.includes('einstellungen') && v.rollen.leser.includes('einstellungen'));
  });

  it('Rolle kann Einstellungen freischalten', async () => {
    assert.equal((await api('lm@uplift.example', 'PUT', `/api/mandanten/${MS}/menue/rollen/vertrieb`, { aus: [] })).status, 200);
    assert.ok((await menue('ap@uplift.example', MS)).includes('einstellungen'));
    assert.ok(!(await api('lm@uplift.example', 'GET', `/api/mandanten/${MS}/menue`)).body.rollen.vertrieb.includes('einstellungen'));
    await api('lm@uplift.example', 'PUT', `/api/mandanten/${MS}/menue/rollen/vertrieb`, { aus: ['einstellungen'] });
    assert.ok(!(await menue('ap@uplift.example', MS)).includes('einstellungen'));
  });

  it('Verkostungen haben einen eigenen Bereich', async () => {
    const r = await api('ap@uplift.example', 'GET', `/api/verkostungen?mandant=${MS}`);
    assert.equal(r.status, 200);
    assert.ok(Array.isArray(r.body) && r.body.every((a) => a.terminart === 'verkostung'));
    await api('lm@uplift.example', 'PUT', `/api/mandanten/${MS}/menue/rollen/vertrieb`, { aus: ['einstellungen', 'verkostungen'] });
    assert.equal((await api('ap@uplift.example', 'GET', `/api/verkostungen?mandant=${MS}`)).status, 403);
    await api('lm@uplift.example', 'PUT', `/api/mandanten/${MS}/menue/rollen/vertrieb`, { aus: ['einstellungen'] });
  });

  it('nur Mandantenleiter und Administratoren verwalten das Menü', async () => {
    assert.equal((await api('ap@uplift.example', 'GET', `/api/mandanten/${MS}/menue`)).status, 403);
    assert.equal((await api('ap@uplift.example', 'PUT', `/api/mandanten/${MS}/menue/rollen/vertrieb`, { aus: ['studio'] })).status, 403);
    // Lena ist in AR nur Leserin
    assert.equal((await api('lm@uplift.example', 'PUT', `/api/mandanten/${AR}/menue/rollen/leser`, { aus: ['studio'] })).status, 403);
    const r = await api('lm@uplift.example', 'GET', `/api/mandanten/${MS}/menue`);
    assert.equal(r.status, 200);
    assert.ok(r.body.benutzer.some((b) => b.id === ANNA && b.rolle === 'vertrieb'));
  });

  it('Rolle blendet Bereiche aus, und die API sperrt sie', async () => {
    const r = await api('lm@uplift.example', 'PUT', `/api/mandanten/${MS}/menue/rollen/vertrieb`, { aus: ['studio', 'belege', 'budget', 'einstellungen'] });
    assert.equal(r.status, 200);
    const m = await menue('ap@uplift.example', MS);
    assert.ok(!m.includes('studio') && !m.includes('belege') && !m.includes('budget'));
    assert.ok(m.includes('firma'));
    assert.equal((await api('ap@uplift.example', 'GET', `/api/belege?mandant=${MS}`)).status, 403);
    assert.equal((await api('ap@uplift.example', 'GET', `/api/budget?mandant=${MS}`)).status, 403);
    // andere Rollen im selben Mandanten sind nicht betroffen
    assert.ok((await menue('lm@uplift.example', MS)).includes('studio'));
    assert.equal((await api('lm@uplift.example', 'GET', `/api/belege?mandant=${MS}`)).status, 200);
  });

  it('Ausnahme je Benutzer schaltet frei oder blendet aus', async () => {
    const r = await api('lm@uplift.example', 'PUT', `/api/mandanten/${MS}/menue/benutzer/${ANNA}`, { an: ['belege'], aus: ['tagebuch'] });
    assert.equal(r.status, 200);
    const m = await menue('ap@uplift.example', MS);
    assert.ok(m.includes('belege'), 'Freischaltung schlägt die Rolle');
    assert.ok(!m.includes('tagebuch'));
    assert.ok(!m.includes('studio'), 'Rolle gilt weiter für den Rest');
    assert.equal((await api('ap@uplift.example', 'GET', `/api/belege?mandant=${MS}`)).status, 200);
    assert.equal((await api('ap@uplift.example', 'GET', `/api/aktivitaeten?mandant=${MS}&von=2026-01-01&bis=2026-01-31`)).status, 403);
    const liste = (await api('lm@uplift.example', 'GET', `/api/mandanten/${MS}/menue`)).body.benutzer.find((b) => b.id === ANNA);
    assert.deepEqual([liste.an, liste.aus], [['belege'], ['tagebuch']]);
  });

  it('ungültige Angaben werden abgelehnt', async () => {
    assert.equal((await api('lm@uplift.example', 'PUT', `/api/mandanten/${MS}/menue/rollen/vertrieb`, { aus: ['gibtsnicht'] })).status, 400);
    assert.equal((await api('lm@uplift.example', 'PUT', `/api/mandanten/${MS}/menue/benutzer/${ANNA}`, { an: ['studio'], aus: ['studio'] })).status, 400);
    // Markus gehört nicht zu MS
    assert.equal((await api('lm@uplift.example', 'PUT', `/api/mandanten/${MS}/menue/benutzer/00000000-0000-4000-b000-000000000002`, { aus: ['studio'] })).status, 400);
  });

  it('Einstellungen bleiben für Mandantenleiter immer sichtbar', async () => {
    await api('admin@uplift.example', 'PUT', `/api/mandanten/${MS}/menue/rollen/mandantenleiter`, { aus: ['einstellungen', 'studio'] });
    const m = await menue('lm@uplift.example', MS);
    assert.ok(m.includes('einstellungen'));
    assert.ok(!m.includes('studio'));
  });
});
