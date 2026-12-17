// Bildrechte intern an andere Mandanten übertragen (Abschrift), entziehen und den Hinweis quittieren.
//   DATABASE_URL=postgresql://crm_app:...@host/db npm test -w apps/api
// Beispieldaten: Merano Speck (MS: lm Mandantenleiter, ap Vertrieb, je Leser) und Albert Rauch (AR: mst Mandantenleiter, lm Leser).
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import main from '../dist/main.js';

const url = process.env.DATABASE_URL;
const MS = '00000000-0000-4000-a000-000000000001';
const AR = '00000000-0000-4000-a000-000000000002';
const ADMIN = 'admin@uplift.example';
const AP = 'ap@uplift.example';
const JE = 'je@uplift.example';
const LM = 'lm@uplift.example';
const MST = 'mst@uplift.example';
const MST_ID = '00000000-0000-4000-b000-000000000002';

let app;
let basis;
const medien = [];
const lizenzen = [];
let schluesselAR;
let schluesselId;

async function api(benutzer, methode, pfad, body, kopf = {}) {
  const roh = Buffer.isBuffer(body);
  const res = await fetch(basis + pfad, {
    method: methode,
    headers: { 'content-type': roh ? 'image/png' : 'application/json', ...(benutzer ? { 'x-benutzer': benutzer } : {}), ...kopf },
    body: body === undefined ? undefined : roh ? body : JSON.stringify(body),
  });
  const typ = res.headers.get('content-type') ?? '';
  return { status: res.status, body: typ.includes('json') ? await res.json() : null };
}
const png = () => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from(`rechte ${Math.random()}`)]);
const heute = new Date().toISOString().slice(0, 10);

describe('Bildrechte an Mandanten übertragen und entziehen', { skip: !url && 'DATABASE_URL nicht gesetzt' }, () => {
  let bild;
  let bild2;
  let ueb;

  before(async () => {
    process.env.AUTH_MODUS = 'dev';
    app = await main.erstelleApp();
    await app.listen(0);
    basis = (await app.getUrl()).replace('[::1]', 'localhost');
    for (const name of ['88001_Rechte Speck.png', '88002_Rechte Kaminwurz.png']) {
      const up = await api(AP, 'POST', `/api/medien?mandant=${MS}`, png(), { 'x-dateiname': encodeURIComponent(name) });
      assert.equal(up.status, 201);
      medien.push(up.body.id);
    }
    [bild, bild2] = medien;
    const l = await api(AP, 'POST', '/api/lizenzen', { mandant_id: MS, bezeichnung: 'Shooting Test', rechteinhaber: 'Studio Test', bildnachweis: '© Studio Test', gueltig_bis: '2099-12-31', kanaele: ['Web'] });
    lizenzen.push(l.body.id);
    for (const id of medien) assert.equal((await api(AP, 'POST', `/api/medien/${id}/lizenzen`, { lizenz_id: l.body.id })).status, 200);
    const s = await api(ADMIN, 'POST', `/api/mandanten/${AR}/api-schluessel`, { bezeichnung: 'NAV Test Rechte' });
    schluesselAR = s.body.schluessel;
    schluesselId = s.body.id;
  });

  after(async () => {
    for (const id of medien) await api(ADMIN, 'DELETE', `/api/medien/${id}`);
    for (const id of lizenzen) await api(ADMIN, 'DELETE', `/api/lizenzen/${id}`);
    if (schluesselId) await api(ADMIN, 'POST', `/api/mandanten/${AR}/api-schluessel/${schluesselId}/widerrufen`);
    await app.close();
  });

  it('Leser darf nicht übertragen; nur eigene Medien; nicht an sich selbst', async () => {
    const r = await api(JE, 'POST', '/api/rechte-uebertragungen', { mandant_id: MS, an_mandant_id: AR, medien: [bild] });
    assert.equal(r.status, 403);
    const fremd = await api(MST, 'POST', '/api/rechte-uebertragungen', { mandant_id: AR, an_mandant_id: MS, medien: [bild] });
    assert.equal(fremd.status, 403);
    const selbst = await api(AP, 'POST', '/api/rechte-uebertragungen', { mandant_id: MS, an_mandant_id: MS, medien: [bild] });
    assert.equal(selbst.status, 400);
  });

  it('Vertrieb überträgt; der Empfänger sieht Medium und Abschrift der Lizenz, ändern kann er nichts', async () => {
    const r = await api(AP, 'POST', '/api/rechte-uebertragungen',
      { mandant_id: MS, an_mandant_id: AR, medien: [bild, bild2], kanaele: ['Web'], weitergabe_kunden: true, notiz: 'Für den Webshop' });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    ueb = r.body;
    assert.equal(ueb.medien.length, 2);
    assert.equal(ueb.aktiv, 2);
    const ab = ueb.medien.find((m) => m.medium_id === bild).abschrift;
    assert.equal(ab.rechte, 'ok');
    assert.equal(ab.lizenzen[0].bezeichnung, 'Shooting Test');
    assert.equal(ab.lizenzen[0].bildnachweis, '© Studio Test');

    const liste = await api(MST, 'GET', `/api/medien?mandant=${AR}`);
    const m = liste.body.medien.find((x) => x.id === bild);
    assert.ok(m, 'Medium beim Empfänger sichtbar');
    assert.equal(m.bearbeiten, false);
    assert.ok([403, 404].includes((await api(MST, 'PATCH', `/api/medien/${bild}`, { titel: 'fremd' })).status));
    assert.equal((await api(MST, 'GET', `/api/lizenzen?mandant=${AR}`)).body.length, 0, 'Lizenz selbst bleibt beim Eigentümer');

    const erhalten = await api(MST, 'GET', `/api/rechte-uebertragungen?mandant=${AR}`);
    assert.ok(erhalten.body.erhalten.some((u) => u.id === ueb.id));
    assert.equal(erhalten.body.erhalten.find((u) => u.id === ueb.id).entziehen, false);
    const abgegeben = await api(AP, 'GET', `/api/rechte-uebertragungen?mandant=${MS}`);
    assert.ok(abgegeben.body.abgegeben.some((u) => u.id === ueb.id));

    const nav = await fetch(`${basis}/api/v1/fotos?artikel=88001`, { headers: { authorization: `Bearer ${schluesselAR}` } });
    assert.equal((await nav.json()).anzahl, 1, 'NAV des Empfängers bekommt das Foto');
  });

  it('doppelt übertragen geht nicht; Mandant über Medium-Bearbeitung entfernen auch nicht', async () => {
    const r = await api(AP, 'POST', '/api/rechte-uebertragungen', { mandant_id: MS, an_mandant_id: AR, medien: [bild] });
    assert.equal(r.status, 400);
    assert.match(r.body.message, /schon übertragen/);
    const p = await api(AP, 'PATCH', `/api/medien/${bild}`, { mandanten: [] });
    assert.equal(p.status, 400);
    assert.match(p.body.message, /Rechte entziehen/);
  });

  it('Entzug eines Mediums: Empfänger verliert es, NAV meldet es gelöscht, Mandantenleiter bekommt Aufgabe und Hinweis', async () => {
    const seit = new Date(Date.now() - 1000).toISOString();
    assert.equal((await api(MST, 'POST', `/api/rechte-uebertragungen/${ueb.id}/entziehen`, { grund: 'x' })).status, 404, 'Empfänger sieht die Übertragung des Eigentümers nicht zum Entziehen');
    assert.equal((await api(AP, 'POST', `/api/rechte-uebertragungen/${ueb.id}/entziehen`, {})).status, 400);
    const e = await api(AP, 'POST', `/api/rechte-uebertragungen/${ueb.id}/entziehen`, { grund: 'Lizenz vom Fotografen widerrufen', medien: [bild] });
    assert.equal(e.status, 200, JSON.stringify(e.body));
    assert.equal(e.body.uebertragung.aktiv, 1);
    assert.equal(e.body.uebertragung.entzuege.length, 1);

    const liste = await api(MST, 'GET', `/api/medien?mandant=${AR}`);
    assert.ok(!liste.body.medien.some((x) => x.id === bild), 'entzogenes Medium weg');
    assert.ok(liste.body.medien.some((x) => x.id === bild2), 'anderes Medium bleibt');

    const nav = await (await fetch(`${basis}/api/v1/fotos?geaendert_seit=${encodeURIComponent(seit)}`, { headers: { authorization: `Bearer ${schluesselAR}` } })).json();
    assert.ok(nav.geloescht.some((g) => g.id === bild), 'NAV meldet das entzogene Foto als gelöscht');
    assert.ok(!nav.fotos.some((f) => f.id === bild));

    const h = await api(MST, 'GET', `/api/rechte-hinweise?mandant=${AR}`);
    const hin = h.body.find((x) => x.id === e.body.entzug_id);
    assert.ok(hin, 'Hinweis beim Empfänger');
    assert.equal(hin.grund, 'Lizenz vom Fotografen widerrufen');
    assert.equal(hin.kunden_informiert_am, null);
    assert.deepEqual(hin.medien.map((m) => m.medium_id), [bild]);
    assert.ok(Array.isArray(hin.kunden));

    const auf = await api(MST, 'GET', `/api/aktivitaeten?mandant=${AR}&von=${heute}&bis=${heute}&benutzer=${MST_ID}&offen=1`);
    const a = auf.body.find((x) => x.titel.startsWith('Bildrechte entzogen'));
    assert.ok(a, 'Aufgabe für den Mandantenleiter');
    assert.match(a.beschreibung, /informieren Sie alle Kunden/);
  });

  it('nur der Empfänger quittiert „Kunden informiert“; danach ist die Aufgabe erledigt', async () => {
    const h = (await api(MST, 'GET', `/api/rechte-hinweise?mandant=${AR}`)).body.find((x) => x.uebertragung_id === ueb.id);
    assert.equal((await api(LM, 'POST', `/api/rechte-hinweise/${h.id}/quittieren`, {})).status, 403, 'Leser im Empfänger');
    assert.equal((await api(AP, 'POST', `/api/rechte-hinweise/${h.id}/quittieren`, {})).status, 404, 'Eigentümer ohne Rolle beim Empfänger');
    const q = await api(MST, 'POST', `/api/rechte-hinweise/${h.id}/quittieren`, { notiz: 'Zwei Händler per Mail informiert' });
    assert.equal(q.status, 200, JSON.stringify(q.body));
    assert.ok(q.body.kunden_informiert_am);
    assert.equal(q.body.kunden_informiert_von_name, 'Markus Steiner');
    assert.equal((await api(MST, 'POST', `/api/rechte-hinweise/${h.id}/quittieren`, {})).status, 400, 'schon quittiert');
    const auf = await api(MST, 'GET', `/api/aktivitaeten?mandant=${AR}&von=${heute}&bis=${heute}&benutzer=${MST_ID}&offen=1`);
    assert.ok(!auf.body.some((x) => x.titel.startsWith('Bildrechte entzogen')), 'Aufgabe erledigt');
  });

  it('Rest entziehen; danach ist nichts mehr zu entziehen', async () => {
    const e = await api(AP, 'POST', `/api/rechte-uebertragungen/${ueb.id}/entziehen`, { grund: 'Vertrag beendet' });
    assert.equal(e.status, 200);
    assert.equal(e.body.uebertragung.aktiv, 0);
    assert.equal((await api(AP, 'POST', `/api/rechte-uebertragungen/${ueb.id}/entziehen`, { grund: 'nochmal' })).status, 400);
    // Erneut übertragen geht wieder
    const neu = await api(AP, 'POST', '/api/rechte-uebertragungen', { mandant_id: MS, an_mandant_id: AR, medien: [bild] });
    assert.equal(neu.status, 201);
    await api(AP, 'POST', `/api/rechte-uebertragungen/${neu.body.id}/entziehen`, { grund: 'Test aufräumen' });
  });
});
