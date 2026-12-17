// Verkäufe und Anfragen: anlegen, Stufen, Positionen, Aktivitäten verknüpfen, Dateien (Anfragen nie nach Studio).
//   DATABASE_URL=postgresql://crm_app:...@host/db npm test -w apps/api
// Angelegtes wird am Ende wieder gelöscht.
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import main from '../dist/main.js';

const url = process.env.DATABASE_URL;
const MS = '00000000-0000-4000-a000-000000000001';
const AR = '00000000-0000-4000-a000-000000000002';
const HUBER = '00000000-0000-4000-c000-000000000001';
const VOGT = '00000000-0000-4000-c000-000000000004';
const JONAS_WIRTH = '00000000-0000-4000-d000-000000000002';
const KOELN = '00000000-0000-4000-f200-000000000001';
const JAHRESVERTRAG = '00000000-0000-4000-f300-000000000001';
const ADMIN = 'admin@uplift.example';
const ANNA = 'ap@uplift.example';
const LESER = 'je@uplift.example';

let app;
let basis;
const aufraeumen = [];
const versionsPdfs = [];

async function api(benutzer, methode, pfad, body) {
  const res = await fetch(basis + pfad, {
    method: methode,
    headers: { 'content-type': 'application/json', ...(benutzer ? { 'x-benutzer': benutzer } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

async function hoch(query, inhalt, name, typ) {
  const res = await fetch(`${basis}/api/aktivitaeten/dateien?${query}`, {
    method: 'POST',
    headers: { 'content-type': 'application/octet-stream', 'x-benutzer': ANNA, 'x-dateiname': encodeURIComponent(name), 'x-typ': typ },
    body: inhalt,
  });
  const body = await res.json().catch(() => null);
  if (res.ok && body?.art === 'dokument') aufraeumen.push(`/api/aktivitaeten/${body.id}/datei`);
  if (res.ok && body?.art === 'medium' && !body.vorhanden) aufraeumen.push(`/api/medien/${body.id}`);
  return { status: res.status, body };
}

const png = () => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from(`test ${Math.random()}`)]);

describe('Verkäufe und Anfragen', { skip: !url && 'DATABASE_URL nicht gesetzt' }, () => {
  before(async () => {
    process.env.AUTH_MODUS = 'dev';
    app = await main.erstelleApp();
    await app.listen(0);
    basis = (await app.getUrl()).replace('[::1]', 'localhost');
  });

  after(async () => {
    for (const p of aufraeumen.reverse()) await api(ADMIN, 'DELETE', p);
    // PDFs von Angebotsversionen lassen sich erst löschen, wenn der Verkauf (mit seinen Versionen) weg ist.
    for (const a of versionsPdfs) await api(ADMIN, 'DELETE', `/api/aktivitaeten/${a}/datei`);
    await app.close();
  });

  it('Verkauf anlegen: Firma aus der Person, Fortschritt aus der Stufe, Umsatz aus Positionen', async () => {
    const r = await api(ANNA, 'POST', '/api/verkaeufe', { mandant_id: MS, titel: 'Test Theke', person_id: JONAS_WIRTH, phase: 'Angebotsphase', betrag: 500 });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    aufraeumen.push(`/api/verkaeufe/${r.body.id}`);
    assert.equal(r.body.firma_id, HUBER);
    assert.equal(r.body.wahrscheinlichkeit, 30);
    assert.equal(r.body.status, 'offen');
    assert.equal(Number(r.body.umsatz), 500);
    assert.equal(Number(r.body.ertrag_prozent), 25);
    assert.equal(Number(r.body.ertrag), 125);
    const e = await api(ANNA, 'PATCH', `/api/verkaeufe/${r.body.id}`, { ertrag_prozent: 40 });
    assert.equal(e.status, 200, JSON.stringify(e.body));
    assert.equal(Number(e.body.ertrag), 200);
    assert.equal((await api(ANNA, 'PATCH', `/api/verkaeufe/${r.body.id}`, { ertrag_prozent: 120 })).status, 400);

    const p = await api(ANNA, 'PUT', `/api/verkaeufe/${r.body.id}/angebot`, { alternativen: [{ name: 'Angebot', positionen: [
      { artikel: 'Wurstwaren', ueberschrift: true }, { artikel: 'Speck', menge: 10, preis: 12.5 }, { artikel: 'Schinken', menge: 2, preis: 5 }] }] });
    assert.equal(p.status, 200, JSON.stringify(p.body));
    assert.equal(p.body.alternativen.length, 1);
    assert.equal(p.body.alternativen[0].positionen.length, 3);
    assert.equal(p.body.alternativen[0].favorit, true);
    assert.equal(Number(p.body.umsatz), 135);

    const v = await api(ANNA, 'PATCH', `/api/verkaeufe/${r.body.id}`, { phase: 'verkauft' });
    assert.equal(v.body.status, 'gewonnen');
    assert.equal(v.body.wahrscheinlichkeit, 100);
    assert.ok(v.body.abgeschlossen_am);
  });

  it('Verkauf bekommt die Uplift-Nummer S000010…; die SuperOffice-Nummer bleibt als alte Nummer', async () => {
    const r = await api(ANNA, 'POST', '/api/verkaeufe', { mandant_id: MS, titel: 'Test Nummer', firma_id: HUBER, alte_nummer: ' 34195 ' });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    aufraeumen.push(`/api/verkaeufe/${r.body.id}`);
    assert.match(r.body.nr, /^S\d{6}$/);
    assert.equal(r.body.alte_nummer, '34195');
    const zu_lang = await api(ANNA, 'PATCH', `/api/verkaeufe/${r.body.id}`, { alte_nummer: 'x'.repeat(51) });
    assert.equal(zu_lang.status, 400);
    const leer = await api(ANNA, 'PATCH', `/api/verkaeufe/${r.body.id}`, { alte_nummer: null });
    assert.equal(leer.status, 200, JSON.stringify(leer.body));
    assert.equal(leer.body.alte_nummer, null);
  });

  it('verloren braucht eine Grund-Kategorie; Wiederöffnen löscht den Grund', async () => {
    const r = await api(ANNA, 'POST', '/api/verkaeufe', { mandant_id: MS, titel: 'Test verloren', firma_id: HUBER });
    aufraeumen.push(`/api/verkaeufe/${r.body.id}`);
    assert.equal((await api(ANNA, 'PATCH', `/api/verkaeufe/${r.body.id}`, { phase: 'verloren' })).status, 400);
    const v = await api(ANNA, 'PATCH', `/api/verkaeufe/${r.body.id}`, { phase: 'verloren', verlust_kategorie: 'Preis', verlust_grund: 'zu teuer' });
    assert.equal(v.status, 200, JSON.stringify(v.body));
    assert.equal(v.body.status, 'verloren');
    const o = await api(ANNA, 'PATCH', `/api/verkaeufe/${r.body.id}`, { phase: 'Verhandlungsphase' });
    assert.equal(o.body.verlust_kategorie, null);
    assert.equal(o.body.abgeschlossen_am, null);
    assert.equal(o.body.wahrscheinlichkeit, 60);
  });

  it('Verknüpfungen bleiben im Mandanten; Leser dürfen nicht anlegen', async () => {
    assert.equal((await api(ANNA, 'POST', '/api/verkaeufe', { mandant_id: MS, titel: 'x', firma_id: VOGT })).status, 400);
    assert.equal((await api(ADMIN, 'POST', '/api/anfragen', { mandant_id: AR, betreff: 'x', verkauf_id: JAHRESVERTRAG })).status, 400);
    assert.notEqual((await api(LESER, 'POST', '/api/verkaeufe', { mandant_id: MS, titel: 'x' })).status, 201);
  });

  it('Listen nach Mandant, Firma und Status', async () => {
    const l = await api(ANNA, 'GET', `/api/verkaeufe?mandant=${MS}&status=offen`);
    assert.equal(l.status, 200);
    assert.ok(l.body.some((v) => v.id === JAHRESVERTRAG));
    assert.ok(l.body.every((v) => v.status === 'offen' && v.mandant_id === MS));
    const f = await api(ANNA, 'GET', `/api/verkaeufe?firma=${HUBER}`);
    assert.ok(f.body.every((v) => v.firma_id === HUBER));
    const a = await api(ANNA, 'GET', `/api/anfragen?mandant=${MS}&offen=1`);
    assert.ok(a.body.length >= 1 && a.body.every((x) => x.status !== 'Erledigt'));
  });

  it('Aktivität mit Anfrage verbinden: erscheint in der Anfrage und im Verkauf', async () => {
    const an = await api(ANNA, 'POST', '/api/anfragen', { mandant_id: MS, betreff: 'Test Reklamation', firma_id: HUBER, verkauf_id: JAHRESVERTRAG, kategorie: 'Reklamation' });
    assert.equal(an.status, 201, JSON.stringify(an.body));
    aufraeumen.push(`/api/anfragen/${an.body.id}`);
    const n = await api(ANNA, 'POST', `/api/anfragen/${an.body.id}/nachrichten`, { von: 'kunde', text: 'Folie kaputt' });
    assert.equal(n.body.nachrichten.length, 1);

    const akt = await api(ANNA, 'POST', '/api/aktivitaeten', {
      mandant_id: MS, typ: 'telefonat', titel: 'Rückruf zur Reklamation', datum: '2026-12-17', firma_id: HUBER, anfrage_id: an.body.id, verkauf_id: JAHRESVERTRAG,
    });
    assert.equal(akt.status, 201, JSON.stringify(akt.body));
    aufraeumen.push(`/api/aktivitaeten/${akt.body.id}`);
    assert.equal(akt.body.anfrage, 'Test Reklamation');

    const d = await api(ANNA, 'GET', `/api/anfragen/${an.body.id}`);
    assert.ok(d.body.aktivitaeten.some((a) => a.id === akt.body.id));
    const v = await api(ANNA, 'GET', `/api/verkaeufe/${JAHRESVERTRAG}`);
    assert.ok(v.body.aktivitaeten.some((a) => a.id === akt.body.id));
    assert.ok(v.body.anfragen.some((a) => a.id === an.body.id));

    // Nachträglich mit einer anderen Anfrage verbinden geht per PATCH
    const los = await api(ANNA, 'PATCH', `/api/aktivitaeten/${akt.body.id}`, { anfrage_id: null });
    assert.equal(los.body.anfrage_id, null);
  });

  it('Dateien: aus Anfragen nie nach Studio, aus Verkäufen mit Häkchen mit Verkauf und Projekt verbunden', async () => {
    const an = await api(ANNA, 'POST', '/api/anfragen', { mandant_id: MS, betreff: 'Test Foto', firma_id: HUBER });
    aufraeumen.push(`/api/anfragen/${an.body.id}`);
    const r = await hoch(`anfrage=${an.body.id}&studio=1`, png(), 'Schaden.png', 'image/png');
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(r.body.art, 'dokument');
    const d = await api(ANNA, 'GET', `/api/anfragen/${an.body.id}`);
    const dok = d.body.aktivitaeten.find((a) => a.id === r.body.id);
    assert.ok(dok);
    assert.equal(dok.firma_id, HUBER);

    const vk = await api(ANNA, 'POST', '/api/verkaeufe', { mandant_id: MS, titel: 'Test mit Projekt', firma_id: HUBER, projekt_id: KOELN });
    aufraeumen.push(`/api/verkaeufe/${vk.body.id}`);
    const ohne = await hoch(`verkauf=${vk.body.id}`, png(), 'Angebot.png', 'image/png');
    assert.equal(ohne.body.art, 'dokument');
    const mit = await hoch(`verkauf=${vk.body.id}&studio=1`, png(), 'Thekenfoto.png', 'image/png');
    assert.equal(mit.body.art, 'medium');
    const v = await api(ANNA, 'GET', `/api/verkaeufe/${vk.body.id}`);
    assert.deepEqual(v.body.medien.map((m) => m.id), [mit.body.id]);
    assert.equal(v.body.medien[0].projekt_id, KOELN);
    assert.equal(v.body.medien[0].firma_id, null);
    assert.ok(v.body.aktivitaeten.some((a) => a.id === ohne.body.id));
  });

  it('Angebot mit Alternativen: Favorit bestimmt den Umsatz; PDF schließt Versionen ab, Reaktivieren öffnet sie wieder', async () => {
    const vk = await api(ANNA, 'POST', '/api/verkaeufe', { mandant_id: MS, titel: 'Test Angebot', person_id: JONAS_WIRTH });
    aufraeumen.push(`/api/verkaeufe/${vk.body.id}`);
    const id = vk.body.id;
    assert.equal((await api(ANNA, 'POST', `/api/verkaeufe/${id}/angebot/pdf`)).status, 400, 'ohne Positionen kein PDF');

    const a = await api(ANNA, 'PUT', `/api/verkaeufe/${id}/angebot`, { alternativen: [
      { name: 'Variante A', positionen: [{ artikel: 'Speck', menge: 10, preis: 10 }] },
      { name: 'Variante B', favorit: true, positionen: [{ artikel: 'Speck', menge: 20, preis: 9 }] },
    ] });
    assert.equal(Number(a.body.umsatz), 180);
    assert.equal(a.body.naechste_version, 1);

    const v1 = await api(ANNA, 'POST', `/api/verkaeufe/${id}/angebot/pdf`);
    assert.equal(v1.status, 201, JSON.stringify(v1.body));
    assert.equal(v1.body.versionen.length, 1);
    assert.equal(v1.body.versionen[0].nummer, 1);
    assert.equal(Number(v1.body.versionen[0].betrag), 180);
    const dok = v1.body.aktivitaeten.find((x) => x.id === v1.body.versionen[0].aktivitaet_id);
    assert.ok(dok, 'PDF fehlt in den Aktivitäten');
    assert.equal(dok.firma_id, HUBER);
    const pdf = await fetch(`${basis}/api/aktivitaeten/${dok.id}/datei`, { headers: { 'x-benutzer': ANNA } });
    const bytes = Buffer.from(await pdf.arrayBuffer());
    assert.equal(bytes.subarray(0, 5).toString(), '%PDF-');
    assert.equal((await api(ANNA, 'DELETE', `/api/aktivitaeten/${dok.id}/datei`)).status, 409, 'Versions-PDF bleibt');
    versionsPdfs.push(dok.id);

    // Weiter bearbeiten, Version 2, dann Version 1 reaktivieren: Inhalt von 1, nächste Version 3 basiert auf 1
    await api(ANNA, 'PUT', `/api/verkaeufe/${id}/angebot`, { alternativen: [{ name: 'Angebot', positionen: [{ artikel: 'Speck', menge: 5, preis: 10 }] }] });
    const v2 = await api(ANNA, 'POST', `/api/verkaeufe/${id}/angebot/pdf`);
    assert.equal(v2.body.versionen[0].nummer, 2);
    versionsPdfs.push(v2.body.versionen[0].aktivitaet_id);
    const re = await api(ANNA, 'POST', `/api/verkaeufe/${id}/versionen/1/reaktivieren`);
    assert.equal(re.status, 201, JSON.stringify(re.body));
    assert.equal(re.body.version_basis, 1);
    assert.deepEqual(re.body.alternativen.map((x) => x.name), ['Variante A', 'Variante B']);
    assert.equal(Number(re.body.umsatz), 180);
    const v3 = await api(ANNA, 'POST', `/api/verkaeufe/${id}/angebot/pdf`);
    assert.equal(v3.body.versionen[0].nummer, 3);
    versionsPdfs.push(v3.body.versionen[0].aktivitaet_id);
    assert.equal(v3.body.versionen[0].basis, 1);
    assert.equal(v3.body.version_basis, null);
  });
});
