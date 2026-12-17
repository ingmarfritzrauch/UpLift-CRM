// Verkostungen auf der Website (Migration 024): Terminart am Termin, Einstellung je Mandant und der öffentliche Abruf.
//   DATABASE_URL=postgresql://crm_app:...@host/db npm test -w apps/api
// Beispieldaten: db/seed/011_verkostungen.sql (AR veröffentlicht unter „gourmetscouts“).
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import main from '../dist/main.js';

const url = process.env.DATABASE_URL;
const MS = '00000000-0000-4000-a000-000000000001';
const AR = '00000000-0000-4000-a000-000000000002';
const LENA = 'lm@uplift.example';
const MARKUS = 'mst@uplift.example';
const ANNA = 'ap@uplift.example';
const VOGT = '00000000-0000-4000-c000-000000000004';
const tag = (n = 0) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);

let app;
let basis;
const angelegt = [];

async function api(benutzer, methode, pfad, body, kopf = {}) {
  const res = await fetch(basis + pfad, {
    method: methode,
    headers: { 'content-type': 'application/json', ...(benutzer ? { 'x-benutzer': benutzer } : {}), ...kopf },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  const typ = res.headers.get('content-type') ?? '';
  return { status: res.status, body: typ.includes('json') && text ? JSON.parse(text) : text, headers: res.headers };
}

describe('Verkostungen auf der Website', { skip: !url && 'DATABASE_URL nicht gesetzt' }, () => {
  before(async () => {
    process.env.AUTH_MODUS = 'dev';
    app = await main.erstelleApp();
    await app.listen(0);
    basis = (await app.getUrl()).replace('[::1]', 'localhost');
  });
  after(async () => {
    for (const id of angelegt) await api(MARKUS, 'DELETE', `/api/aktivitaeten/${id}`);
    await api(MARKUS, 'PUT', `/api/mandanten/${AR}/website-termine`, { aktiv: true, kennung: 'gourmetscouts', ueberschrift: 'Verkostungen im Markt' });
    await app.close();
  });

  it('liefert ohne Anmeldung nur veröffentlichte Verkostungen mit öffentlichen Feldern', async () => {
    const r = await api(null, 'GET', '/api/v1/website/gourmetscouts/verkostungen');
    assert.equal(r.status, 200);
    assert.equal(r.headers.get('access-control-allow-origin'), '*');
    assert.equal(r.body.ueberschrift, 'Verkostungen im Markt');
    const titel = r.body.verkostungen.map((v) => v.titel);
    assert.ok(titel.includes('Verkostung Südtiroler Speck'));
    assert.ok(!titel.includes('Verkostung (noch nicht bestätigt)'), 'ohne Haken „Website“ bleibt sie intern');
    const v = r.body.verkostungen.find((x) => x.titel === 'Verkostung Südtiroler Speck');
    assert.equal(v.beginn, '10:00');
    assert.equal(v.ende, '16:00');
    assert.equal(v.markt, 'Delikatessen Vogt');
    assert.equal(v.adresse.ort, 'Köln');
    assert.equal(v.text, 'Speck aus Naturns direkt vom Stück probieren.');
    assert.equal(v.datum, tag(18));
    assert.deepEqual(v.marken, ['Merano Speck', 'GourmetScouts']);
    for (const intern of ['beschreibung', 'zustaendig', 'zustaendig_id', 'person', 'teilnehmer', 'mandant_id']) assert.ok(!(intern in v), intern);
    assert.ok(!JSON.stringify(r.body).includes('Schneidemaschine'), 'interne Beschreibung');
  });

  it('kennt Kalender und Skript zum Einbinden', async () => {
    const ics = await api(null, 'GET', '/api/v1/website/gourmetscouts/verkostungen.ics');
    assert.equal(ics.status, 200);
    assert.match(ics.headers.get('content-type'), /text\/calendar/);
    assert.match(ics.body, /BEGIN:VEVENT[\s\S]*SUMMARY:Verkostung Südtiroler Speck/);
    assert.match(ics.body, new RegExp(`DTSTART;TZID=Europe/Berlin:${tag(18).replace(/-/g, '')}T100000`));
    const js = await api(null, 'GET', '/api/v1/website/gourmetscouts/verkostungen.js');
    assert.equal(js.status, 200);
    assert.match(js.headers.get('content-type'), /javascript/);
    assert.match(js.body, /data-uplift-verkostungen/);
  });

  it('unbekannte oder ausgeschaltete Kennung: 404; falscher Zeitraum: 400', async () => {
    assert.equal((await api(null, 'GET', '/api/v1/website/gibtsnicht/verkostungen')).status, 404);
    assert.equal((await api(null, 'GET', '/api/v1/website/../verkostungen')).status, 404);
    assert.equal((await api(null, 'GET', '/api/v1/website/gourmetscouts/verkostungen?von=2026-01-01&bis=2028-01-01')).status, 400);
    const aus = await api(MARKUS, 'PUT', `/api/mandanten/${AR}/website-termine`, { aktiv: false, kennung: 'gourmetscouts', ueberschrift: 'Verkostungen im Markt' });
    assert.equal(aus.status, 200);
    assert.equal((await api(null, 'GET', '/api/v1/website/gourmetscouts/verkostungen')).status, 404);
    await api(MARKUS, 'PUT', `/api/mandanten/${AR}/website-termine`, { aktiv: true, kennung: 'gourmetscouts', ueberschrift: 'Verkostungen im Markt' });
  });

  it('ein neuer Termin mit Terminart Verkostung und Haken erscheint, ändern auf Kundentermin nimmt ihn heraus', async () => {
    const neu = await api(MARKUS, 'POST', '/api/aktivitaeten', {
      mandant_id: AR, typ: 'termin', terminart: 'verkostung', website: true, website_text: 'Mit Gewinnspiel',
      titel: 'Verkostung Test', datum: tag(3), beginn: '09:00', dauer_min: 120, firma_id: VOGT,
    });
    assert.equal(neu.status, 201, JSON.stringify(neu.body));
    angelegt.push(neu.body.id);
    assert.equal(neu.body.terminart, 'verkostung');
    assert.equal(neu.body.website, true);
    let liste = (await api(null, 'GET', '/api/v1/website/gourmetscouts/verkostungen')).body.verkostungen;
    assert.ok(liste.some((v) => v.titel === 'Verkostung Test' && v.ende === '11:00'));

    const geaendert = await api(MARKUS, 'PATCH', `/api/aktivitaeten/${neu.body.id}`, { terminart: 'kundentermin' });
    assert.equal(geaendert.status, 200);
    assert.equal(geaendert.body.website, false, 'nur Verkostungen werden veröffentlicht');
    liste = (await api(null, 'GET', '/api/v1/website/gourmetscouts/verkostungen')).body.verkostungen;
    assert.ok(!liste.some((v) => v.titel === 'Verkostung Test'));
  });

  it('Aufgaben haben keine Terminart; unbekannte Terminart: 400', async () => {
    const a = await api(MARKUS, 'POST', '/api/aktivitaeten', { mandant_id: AR, typ: 'aufgabe', terminart: 'verkostung', website: true, titel: 'Aufgabe', datum: tag(1) });
    assert.equal(a.status, 201);
    angelegt.push(a.body.id);
    assert.equal(a.body.terminart, null);
    assert.equal(a.body.website, false);
    const b = await api(MARKUS, 'POST', '/api/aktivitaeten', { mandant_id: AR, typ: 'termin', terminart: 'party', titel: 'X', datum: tag(1) });
    assert.equal(b.status, 400);
  });

  it('Einstellung: lesen im Mandanten, ändern nur Mandantenleiter, Kennung nur einmal', async () => {
    const lesen = await api(MARKUS, 'GET', `/api/mandanten/${AR}/website-termine`);
    assert.equal(lesen.status, 200);
    assert.equal(lesen.body.kennung, 'gourmetscouts');
    assert.equal(lesen.body.darf_aendern, true);
    assert.ok(lesen.body.kommende >= 1);

    const vorschlag = await api(LENA, 'GET', `/api/mandanten/${MS}/website-termine`);
    assert.equal(vorschlag.body.gespeichert, false);
    assert.equal(vorschlag.body.kennung, 'ms');

    assert.equal((await api(ANNA, 'GET', `/api/mandanten/${AR}/website-termine`)).status, 404, 'Anna arbeitet nicht in AR');
    assert.equal((await api(ANNA, 'PUT', `/api/mandanten/${MS}/website-termine`, { kennung: 'ms-test' })).status, 404, 'Anna ist keine Mandantenleiterin');
    assert.equal((await api(LENA, 'PUT', `/api/mandanten/${MS}/website-termine`, { kennung: 'gourmetscouts' })).status, 400, 'Kennung von AR');
    assert.equal((await api(LENA, 'PUT', `/api/mandanten/${MS}/website-termine`, { kennung: 'Mit Leerzeichen' })).status, 400);
  });

  it('Markenlisten: lesen, anlegen nur Mandantenleiter, doppelt und fremde Liste abgelehnt', async () => {
    const liste = await api(MARKUS, 'GET', `/api/marken?mandant=${AR}`);
    assert.equal(liste.status, 200);
    assert.equal(liste.body.darf_aendern, true);
    const hersteller = liste.body.marken.filter((k) => k.art === 'hersteller').map((k) => k.name);
    assert.deepEqual(hersteller, ['Merano Speck', 'Specktron']);
    assert.equal((await api(ANNA, 'POST', '/api/marken', { mandant_id: MS, art: 'kunde', name: 'Test' })).status, 404, 'Anna ist keine Mandantenleiterin');
    const neu = await api(MARKUS, 'POST', '/api/marken', { mandant_id: AR, art: 'kunde', name: 'Testmarke Kunde' });
    assert.equal(neu.status, 201);
    assert.equal((await api(MARKUS, 'POST', '/api/marken', { mandant_id: AR, art: 'kunde', name: 'testmarke kunde' })).status, 400, 'doppelt');
    assert.equal((await api(MARKUS, 'POST', '/api/marken', { mandant_id: AR, art: 'sonstige', name: 'X' })).status, 400);

    // Kundenmarke im Feld Herstellermarke: abgelehnt
    const falsch = await api(MARKUS, 'POST', '/api/aktivitaeten', { mandant_id: AR, typ: 'termin', titel: 'X', datum: tag(2), herstellermarke_id: neu.body.id });
    assert.equal(falsch.status, 400);
    assert.match(falsch.body.message, /passenden Liste/);
    // MS-Marke an einem AR-Projekt: abgelehnt
    const ms = (await api(LENA, 'GET', `/api/marken?mandant=${MS}`)).body.marken[0];
    const p = await api(MARKUS, 'POST', '/api/projekte', { mandant_id: AR, name: 'Markenprojekt', herstellermarke_id: ms.id });
    assert.equal(p.status, 400);
    const ok = await api(MARKUS, 'POST', '/api/projekte', { mandant_id: AR, name: 'Markenprojekt', kundenmarke_id: neu.body.id });
    assert.equal(ok.status, 201, JSON.stringify(ok.body));
    assert.equal(ok.body.kundenmarke, 'Testmarke Kunde');

    const umbenannt = await api(MARKUS, 'PATCH', `/api/marken/${neu.body.id}`, { name: 'Testmarke K', aktiv: false });
    assert.equal(umbenannt.body.name, 'Testmarke K');
    assert.equal(umbenannt.body.verwendet, 1);
    assert.equal((await api(MARKUS, 'DELETE', `/api/marken/${neu.body.id}`)).status, 204);
    const danach = await api(MARKUS, 'GET', `/api/projekte/${ok.body.id}`);
    assert.equal(danach.body.kundenmarke_id, null, 'Feld wird beim Löschen der Marke leer');
    await api(MARKUS, 'DELETE', `/api/projekte/${ok.body.id}`);
  });

  it('stellt je Mandant ein, bei welchen Terminarten und Projektarten die Marken erscheinen', async () => {
    const start = await api(MARKUS, 'GET', `/api/marken?mandant=${AR}`);
    assert.equal(start.status, 200);
    assert.deepEqual(start.body.anzeige.terminarten, ['verkostung']);
    assert.equal(start.body.anzeige.gespeichert, false);
    assert.ok(start.body.anzeige.projektarten.length >= 1, 'Vorschlag mit Projektarten');
    const arten = (await api(MARKUS, 'GET', '/api/projektarten')).body.projektarten;
    const eine = arten[0].id;
    assert.equal((await api(ANNA, 'PUT', `/api/mandanten/${MS}/marken-anzeige`, { terminarten: [], projektarten: [] })).status, 404);
    assert.equal((await api(MARKUS, 'PUT', `/api/mandanten/${AR}/marken-anzeige`, { terminarten: ['party'], projektarten: [] })).status, 400);
    assert.equal((await api(MARKUS, 'PUT', `/api/mandanten/${AR}/marken-anzeige`, { terminarten: [], projektarten: ['kein-uuid'] })).status, 400);
    const ok = await api(MARKUS, 'PUT', `/api/mandanten/${AR}/marken-anzeige`, { terminarten: ['verkostung', 'messe'], projektarten: [eine] });
    assert.equal(ok.status, 200);
    const nachher = (await api(MARKUS, 'GET', `/api/marken?mandant=${AR}`)).body.anzeige;
    assert.deepEqual(nachher.terminarten.sort(), ['messe', 'verkostung']);
    assert.deepEqual(nachher.projektarten, [eine]);
    assert.equal(nachher.gespeichert, true);
    await api(MARKUS, 'PUT', `/api/mandanten/${AR}/marken-anzeige`, { terminarten: start.body.anzeige.terminarten, projektarten: start.body.anzeige.projektarten });
  });
});
