// Betreuungsstatus: Regeln je Mandant und Kategorie, Status aus der Zahl der Aktivitäten, Filter in Listen.
//   DATABASE_URL=postgresql://crm_app:...@host/db npm test -w apps/api
// Angelegte Firmen, Aktivitäten und Regeln werden am Ende gelöscht.
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import main from '../dist/main.js';

const url = process.env.DATABASE_URL;
const MS = '00000000-0000-4000-a000-000000000001';
const ADMIN = 'admin@uplift.example';
const ANNA = 'ap@uplift.example';
const KAT = `Testkategorie ${Date.now()}`;

let app;
let basis;
const aufraeumen = [];

async function api(benutzer, methode, pfad, body) {
  const res = await fetch(basis + pfad, {
    method: methode,
    headers: { 'content-type': 'application/json', 'x-benutzer': benutzer },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

const heute = () => new Date().toISOString().slice(0, 10);

describe('Betreuungsstatus', { skip: !url && 'DATABASE_URL nicht gesetzt' }, () => {
  let firma;
  let regel;

  before(async () => {
    process.env.AUTH_MODUS = 'dev';
    app = await main.erstelleApp();
    await app.listen(0);
    basis = (await app.getUrl()).replace('[::1]', 'localhost');
  });

  after(async () => {
    for (const pfad of aufraeumen.reverse()) await api(ADMIN, 'DELETE', pfad);
    await app.close();
  });

  it('jeder Mandant hat Vorgaberegeln; nur Administratoren sehen und ändern sie', async () => {
    const r = await api(ADMIN, 'GET', `/api/betreuung/regeln?mandant=${MS}`);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.darf_aendern, true);
    for (const b of ['firma', 'projekt', 'verkauf']) assert.ok(r.body.regeln.some((x) => x.bereich === b && x.kategorie === null), b);
    assert.equal((await api(ANNA, 'GET', `/api/betreuung/regeln?mandant=${MS}`)).status, 403);
    const neu = await api(ANNA, 'POST', '/api/betreuung/regeln', { mandant_id: MS, bereich: 'firma', zeitraum_tage: 30, gut_ab: 2, mittel_ab: 1 });
    assert.equal(neu.status, 403);
    // Den Status sehen trotzdem alle, die die Firma sehen.
    const f = await api(ANNA, 'GET', `/api/firmen?mandant=${MS}`);
    assert.ok(f.body.some((x) => x.betreuung?.status), JSON.stringify(f.body.map((x) => x.betreuung)));
  });

  it('Regel je Kategorie: vernachlässigt → mittel → gut', async () => {
    const f = await api(ADMIN, 'POST', '/api/firmen', { mandant_id: MS, name: 'Betreuungstest GmbH', kategorie: KAT });
    assert.equal(f.status, 201, JSON.stringify(f.body));
    firma = f.body.id;
    aufraeumen.push(`/api/firmen/${firma}`);

    const falsch = await api(ADMIN, 'POST', '/api/betreuung/regeln', { mandant_id: MS, bereich: 'firma', kategorie: KAT, zeitraum_tage: 30, gut_ab: 1, mittel_ab: 2 });
    assert.equal(falsch.status, 400);
    const r = await api(ADMIN, 'POST', '/api/betreuung/regeln', {
      mandant_id: MS, bereich: 'firma', kategorie: KAT, zeitraum_tage: 30, gut_ab: 2, mittel_ab: 1, typen: ['telefonat'],
    });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    regel = r.body.id;
    aufraeumen.unshift(`/api/betreuung/regeln/${regel}`);
    const doppelt = await api(ADMIN, 'POST', '/api/betreuung/regeln', { mandant_id: MS, bereich: 'firma', kategorie: KAT.toUpperCase(), zeitraum_tage: 30, gut_ab: 2, mittel_ab: 1 });
    assert.equal(doppelt.status, 400);

    const status = async () => (await api(ADMIN, 'GET', `/api/firmen/${firma}`)).body.betreuung;
    let s = await status();
    assert.equal(s.status, 'vernachlaessigt');
    assert.equal(s.kategorie, KAT);
    assert.equal(s.tage, 30);

    // Ein Termin zählt nach dieser Regel nicht, ein Telefonat schon; Aktivitäten in der Zukunft zählen nicht.
    const akt = async (typ, datum) => {
      const a = await api(ADMIN, 'POST', '/api/aktivitaeten', { mandant_id: MS, typ, titel: `Test ${typ}`, datum, firma_id: firma });
      assert.equal(a.status, 201, JSON.stringify(a.body));
      aufraeumen.push(`/api/aktivitaeten/${a.body.id}`);
    };
    await akt('termin', heute());
    await akt('telefonat', '2099-01-01');
    assert.equal((await status()).status, 'vernachlaessigt');
    await akt('telefonat', heute());
    s = await status();
    assert.equal(s.status, 'mittel');
    assert.equal(s.anzahl, 1);
    await akt('telefonat', heute());
    assert.equal((await status()).status, 'gut');

    const liste = await api(ADMIN, 'GET', `/api/firmen?mandant=${MS}&betreuung=gut&kategorie=${encodeURIComponent(KAT)}`);
    assert.deepEqual(liste.body.map((x) => x.id), [firma]);
    const keine = await api(ADMIN, 'GET', `/api/firmen?mandant=${MS}&betreuung=vernachlaessigt&kategorie=${encodeURIComponent(KAT)}`);
    assert.equal(keine.body.length, 0);
    assert.equal((await api(ADMIN, 'GET', `/api/firmen?mandant=${MS}&betreuung=schlecht`)).status, 400);

    // Strengere Regel: jetzt nur noch mittel.
    const p = await api(ADMIN, 'PATCH', `/api/betreuung/regeln/${regel}`, { gut_ab: 5, mittel_ab: 2 });
    assert.equal(p.status, 200, JSON.stringify(p.body));
    assert.equal((await status()).status, 'mittel');
  });

  it('Projekte und Verkäufe tragen den Status, Listen filtern danach', async () => {
    const pr = await api(ADMIN, 'GET', `/api/projekte?mandant=${MS}`);
    assert.equal(pr.status, 200);
    const offen = pr.body.filter((x) => x.status !== 'abgeschlossen');
    assert.ok(offen.length && offen.every((x) => x.betreuung?.status), JSON.stringify(offen.map((x) => x.betreuung)));
    assert.ok(pr.body.filter((x) => x.status === 'abgeschlossen').every((x) => x.betreuung === null));
    const vern = await api(ADMIN, 'GET', `/api/projekte?mandant=${MS}&betreuung=vernachlaessigt`);
    assert.ok(vern.body.every((x) => x.betreuung.status === 'vernachlaessigt'));

    const v = await api(ADMIN, 'GET', `/api/verkaeufe?mandant=${MS}&status=offen`);
    assert.equal(v.status, 200);
    assert.ok(v.body.every((x) => x.betreuung?.status));
    const meine = await api(ANNA, 'GET', `/api/verkaeufe?mandant=${MS}&meine=1&betreuung=vernachlaessigt`);
    assert.equal(meine.status, 200);
    assert.ok(meine.body.every((x) => x.besitzer === 'Anna Pichler' && x.betreuung.status === 'vernachlaessigt'));
  });
});
