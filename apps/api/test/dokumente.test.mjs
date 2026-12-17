// Dokumente und Medien als Aktivitäten: Dateien und Ordner im Projekt, bei Firmen und Personen hochladen;
// Bilder, Videos und PDFs gehen auf Wunsch („In Studio übernehmen“) nach Studio und sind mit Projekt, Firma oder Person verbunden.
//   DATABASE_URL=postgresql://crm_app:...@host/db npm test -w apps/api
// Angelegtes wird am Ende wieder gelöscht.
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import main from '../dist/main.js';

const url = process.env.DATABASE_URL;
const MS = '00000000-0000-4000-a000-000000000001';
const KOELN = '00000000-0000-4000-f200-000000000001';
const SPECKFEST = '00000000-0000-4000-f200-000000000002';
const STUTTGART = '00000000-0000-4000-f200-000000000004';
const HUBER = '00000000-0000-4000-c000-000000000001';
const SABINE = '00000000-0000-4000-d000-000000000001';
const ADMIN = 'admin@uplift.example';
const ANNA = 'ap@uplift.example';

let app;
let basis;
const dokumente = [];
const medien = [];
const medienInhalt = new Map();

async function api(benutzer, methode, pfad, body) {
  const res = await fetch(basis + pfad, {
    method: methode,
    headers: { 'content-type': 'application/json', ...(benutzer ? { 'x-benutzer': benutzer } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

async function hoch(benutzer, query, inhalt, name, typ, pfad = name) {
  const res = await fetch(`${basis}/api/aktivitaeten/dateien?${query}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/octet-stream', 'x-benutzer': benutzer, 'x-dateiname': encodeURIComponent(name),
      'x-typ': encodeURIComponent(typ), 'x-pfad': encodeURIComponent(pfad),
    },
    body: inhalt,
  });
  const body = await res.json().catch(() => null);
  if (res.ok && body?.art === 'dokument') dokumente.push(body.id);
  if (res.ok && body?.art === 'medium' && !body.vorhanden) { medien.push(body.id); medienInhalt.set(body.id, inhalt); }
  return { status: res.status, body };
}

const png = () => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from(`test ${Math.random()}`)]);
const mail = () => Buffer.from(`From: kunde@example.com\r\nSubject: Standplan ${Math.random()}\r\n\r\nAnbei der Plan.\r\n`);

describe('Dokumente und Medien in Aktivitäten', { skip: !url && 'DATABASE_URL nicht gesetzt' }, () => {
  before(async () => {
    process.env.AUTH_MODUS = 'dev';
    app = await main.erstelleApp();
    await app.listen(0);
    basis = (await app.getUrl()).replace('[::1]', 'localhost');
  });

  after(async () => {
    for (const id of dokumente) await api(ADMIN, 'DELETE', `/api/aktivitaeten/${id}/datei`);
    for (const id of medien) await api(ADMIN, 'DELETE', `/api/medien/${id}`);
    await app.close();
  });

  it('eine Mail aus einem Ordner wird ein Dokument im Projekt mit Ordnerpfad', async () => {
    const inhalt = mail();
    const r = await hoch(ANNA, `projekt=${KOELN}&studio=1`, inhalt, 'Standplan.eml', 'message/rfc822', 'Messe Köln/Mails/Standplan.eml');
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(r.body.art, 'dokument');

    const l = await api(ANNA, 'GET', `/api/projekte/${KOELN}/aktivitaeten`);
    assert.equal(l.status, 200);
    const d = l.body.aktivitaeten.find((a) => a.id === r.body.id);
    assert.ok(d, 'Dokument fehlt in den Aktivitäten des Projekts');
    assert.equal(d.typ, 'dokument');
    assert.equal(d.titel, 'Standplan');
    assert.equal(d.datei_name, 'Standplan.eml');
    assert.equal(d.datei_pfad, 'Messe Köln/Mails');
    assert.equal(d.erledigt, true);

    const dl = await fetch(`${basis}/api/aktivitaeten/${r.body.id}/datei`, { headers: { 'x-benutzer': ANNA } });
    assert.equal(dl.status, 200);
    assert.match(dl.headers.get('content-disposition') ?? '', /^attachment/);
    assert.match(dl.headers.get('content-security-policy') ?? '', /sandbox/);
    assert.deepEqual(Buffer.from(await dl.arrayBuffer()), inhalt);

    const nochmal = await hoch(ANNA, `projekt=${KOELN}`, inhalt, 'Standplan.eml', 'message/rfc822');
    assert.equal(nochmal.status, 409);
  });

  it('Bilder aus dem Projekt gehen nach Studio und sind dort mit dem Projekt verbunden', async () => {
    const bild = png();
    const r = await hoch(ANNA, `projekt=${KOELN}&studio=1`, bild, 'Stand_vorne.png', 'image/png', 'Fotos/Stand_vorne.png');
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(r.body.art, 'medium');

    const l = await api(ANNA, 'GET', `/api/projekte/${KOELN}/aktivitaeten`);
    const m = l.body.medien.find((x) => x.id === r.body.id);
    assert.ok(m, 'Medium fehlt im Projekt');
    assert.equal(m.projekt_id, KOELN);
    assert.equal(m.projekt, 'Fachmesse Köln');
    assert.equal(m.kampagne, 'Fotos');

    const studio = await api(ANNA, 'GET', `/api/medien?mandant=${MS}&projekt=${KOELN}`);
    assert.deepEqual(studio.body.medien.map((x) => x.id), [r.body.id]);
    const ohne = await api(ANNA, 'GET', `/api/medien?mandant=${MS}&projekt=ohne`);
    assert.ok(!ohne.body.medien.some((x) => x.id === r.body.id));

    // Schon in Studio: wird nicht doppelt angelegt
    const nochmal = await hoch(ANNA, `projekt=${KOELN}&studio=1`, bild, 'Kopie.png', 'image/png');
    assert.equal(nochmal.body.vorhanden, true);
    assert.equal(nochmal.body.id, r.body.id);
  });

  it('ohne Studio-Häkchen wird auch ein Bild ein Dokument', async () => {
    const r = await hoch(ANNA, `projekt=${KOELN}&studio=0`, png(), 'Skizze.png', 'image/png');
    assert.equal(r.status, 201);
    assert.equal(r.body.art, 'dokument');
  });

  it('in Studio einem Projekt zugeordnete Medien erscheinen im Projekt; nur Projekte desselben Mandanten', async () => {
    const r = await hoch(ANNA, `projekt=${KOELN}&studio=1`, png(), 'Speckbrett.png', 'image/png');
    const id = r.body.id;
    const p = await api(ANNA, 'PATCH', `/api/medien/${id}`, { projekt_id: SPECKFEST });
    assert.equal(p.status, 200, JSON.stringify(p.body));
    assert.equal(p.body.projekt_id, SPECKFEST);
    const l = await api(ANNA, 'GET', `/api/projekte/${SPECKFEST}/aktivitaeten`);
    assert.ok(l.body.medien.some((x) => x.id === id));

    assert.equal((await api(ADMIN, 'PATCH', `/api/medien/${id}`, { projekt_id: STUTTGART })).status, 400);
    const los = await api(ANNA, 'PATCH', `/api/medien/${id}`, { projekt_id: null });
    assert.equal(los.body.projekt_id, null);
  });

  it('bei einer Firma wird eine Datei ohne Studio-Häkchen ein Dokument im Tagebuch der Firma', async () => {
    const r = await hoch(ANNA, `firma=${HUBER}`, png(), 'Reklamation.png', 'image/png');
    assert.equal(r.status, 201);
    assert.equal(r.body.art, 'dokument');
    const t = await api(ANNA, 'GET', `/api/aktivitaeten?firma=${HUBER}`);
    const d = t.body.find((a) => a.id === r.body.id);
    assert.ok(d);
    assert.equal(d.typ, 'dokument');
    assert.equal(d.datei_name, 'Reklamation.png');
  });

  it('mit Studio-Häkchen gehen Bilder einer Firma oder Person nach Studio, verbunden mit Firma bzw. Person', async () => {
    const f = await hoch(ANNA, `firma=${HUBER}&studio=1`, png(), 'Ladenfront.png', 'image/png');
    assert.equal(f.status, 201, JSON.stringify(f.body));
    assert.equal(f.body.art, 'medium');
    const p = await hoch(ANNA, `person=${SABINE}&studio=1`, png(), 'Portrait.png', 'image/png');
    assert.equal(p.body.art, 'medium');

    const fm = await api(ANNA, 'GET', `/api/firmen/${HUBER}/medien`);
    assert.equal(fm.status, 200);
    const ids = fm.body.map((m) => m.id);
    assert.ok(ids.includes(f.body.id) && ids.includes(p.body.id), 'Firma zeigt auch die Medien ihrer Personen');
    const pm = await api(ANNA, 'GET', `/api/personen/${SABINE}/medien`);
    assert.deepEqual(pm.body.map((m) => m.id), [p.body.id]);
    assert.equal(pm.body[0].person, 'Sabine Huber');
    assert.equal(pm.body[0].firma, fm.body.find((m) => m.id === p.body.id).firma);
    assert.equal(pm.body[0].projekt_id, null);

    // Schon in Studio: Firma wird ergänzt, Projekt bleibt
    const imProjekt = await hoch(ANNA, `projekt=${KOELN}&studio=1`, png(), 'Messe.png', 'image/png');
    const bild = medienInhalt.get(imProjekt.body.id);
    const nochmal = await hoch(ANNA, `firma=${HUBER}&studio=1`, bild, 'Messe.png', 'image/png');
    assert.equal(nochmal.body.vorhanden, true);
    const m = (await api(ANNA, 'GET', `/api/firmen/${HUBER}/medien`)).body.find((x) => x.id === imProjekt.body.id);
    assert.equal(m.projekt_id, KOELN);
    assert.equal(m.firma_id, HUBER);
  });

  it('Rechte: Leser und fremde Mandanten dürfen nicht hochladen, genau ein Ziel ist Pflicht', async () => {
    assert.equal((await hoch('je@uplift.example', `projekt=${KOELN}`, mail(), 'a.eml', 'message/rfc822')).status, 403);
    assert.equal((await hoch(ANNA, `projekt=${STUTTGART}`, mail(), 'a.eml', 'message/rfc822')).status, 404);
    assert.equal((await hoch(ANNA, `projekt=${KOELN}&firma=${HUBER}`, mail(), 'a.eml', 'message/rfc822')).status, 400);
    assert.equal((await hoch(ANNA, '', mail(), 'a.eml', 'message/rfc822')).status, 400);
  });

  it('Dokumente entstehen nur beim Hochladen', async () => {
    const r = await api(ANNA, 'POST', '/api/aktivitaeten', { mandant_id: MS, typ: 'dokument', titel: 'x', datum: '2026-12-17' });
    assert.equal(r.status, 400);
  });
});
