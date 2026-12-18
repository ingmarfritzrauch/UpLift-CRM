// KI-Hilfe: Inhalte, Fortschritt je Benutzer, Prüfung der Anfrage und Aufbereitung der KI-Antwort.
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import main from '../dist/main.js';
import hilfe from '../dist/hilfe.controller.js';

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

const anfrage = {
  sprache: 'it',
  verlauf: [{ rolle: 'benutzer', text: 'Come creo un appuntamento?' }],
  seite: 'Bereich: Tagebuch',
  elemente: ['e1 | Menü links | Knopf | Tagebuch', 'e2 | Kopfzeile | Knopf | + Firma'],
};

describe('KI-Hilfe ohne Datenbank', () => {
  it('Anfrage wird geprüft und zugeschnitten', () => {
    const a = hilfe.hilfeAnfrage({ ...anfrage, sprache: 'fr', elemente: Array.from({ length: 400 }, (_, i) => `e${i} | x | y | ${'z'.repeat(500)}`) });
    assert.equal(a.sprache, 'de', 'unbekannte Sprache wird Deutsch');
    assert.equal(a.elemente.length, 300);
    assert.ok(a.elemente.every((e) => e.length <= 200));
    assert.throws(() => hilfe.hilfeAnfrage({ ...anfrage, verlauf: [] }), /verlauf/);
    assert.throws(() => hilfe.hilfeAnfrage({ ...anfrage, verlauf: [{ rolle: 'system', text: 'x' }] }), /rolle/);
    assert.throws(() => hilfe.hilfeAnfrage({ ...anfrage, lektion: { art: 'schulung', kurs: 'gibtsnicht', id: 'x' } }), /Lektion/);
  });

  it('Italienisch und Lernziel einer Schulung stehen in der Anweisung', () => {
    const a = hilfe.hilfeAnfrage({ ...anfrage, lektion: { art: 'schulung', kurs: 'start', id: 'termin' } });
    const p = hilfe.hilfePrompt(a);
    assert.match(p.nachricht, /ITALIENISCH/);
    assert.match(p.nachricht, /Lernziel: Im Tagebuch einen Termin/);
    assert.match(p.nachricht, /e1 \| Menü links \| Knopf \| Tagebuch/);
    assert.doesNotMatch(p.system, /Tagebuch \| /, 'Bildschirmdaten nicht in der festen Anweisung');
  });

  it('nur Ziele aus der Liste gelten', () => {
    const a = hilfe.hilfeAnfrage(anfrage);
    const ok = hilfe.hilfeAntwort({ art: 'schritt', text: 'Cliccate su „Tagebuch“.', ziel: 'e1', aktion: 'klicken', plan: ['Tagebuch'] }, a);
    assert.deepEqual([ok.art, ok.ziel, ok.aktion], ['schritt', 'e1', 'klicken']);
    const falsch = hilfe.hilfeAntwort({ art: 'schritt', text: 'x', ziel: 'e99', aktion: 'klicken', plan: [] }, a);
    assert.equal(falsch.art, 'antwort');
    assert.equal(falsch.ziel, null);
    assert.equal(hilfe.hilfeAntwort(null, a).text, 'Al momento non ho una risposta.');
  });
});

describe('KI-Hilfe', { skip: !url && 'DATABASE_URL nicht gesetzt' }, () => {
  let schluessel;
  before(async () => {
    process.env.AUTH_MODUS = 'dev';
    schluessel = process.env.ANTHROPIC_API_KEY;
    delete process.env.ANTHROPIC_API_KEY;
    app = await main.erstelleApp();
    await app.listen(0);
    basis = (await app.getUrl()).replace('[::1]', 'localhost');
    await api('ap@uplift.example', 'DELETE', '/api/hilfe/fortschritt');
  });

  after(async () => {
    await api('ap@uplift.example', 'DELETE', '/api/hilfe/fortschritt');
    if (schluessel) process.env.ANTHROPIC_API_KEY = schluessel;
    await app.close();
  });

  it('liefert Schulungen und Neuerungen; Verwaltung nur für Administratoren', async () => {
    const r = await api('ap@uplift.example', 'GET', '/api/hilfe');
    assert.equal(r.status, 200);
    assert.equal(r.body.verfuegbar, false);
    assert.ok(r.body.kurse.some((k) => k.id === 'start' && k.titel.it === 'Primi passi'));
    assert.ok(!r.body.kurse.some((k) => k.id === 'verwaltung'));
    assert.ok(r.body.neuerungen.length > 0);
    assert.ok(!('ziel' in r.body.kurse[0].lektionen[0]), 'Lernziele bleiben auf dem Server');
    const admin = await api('admin@uplift.example', 'GET', '/api/hilfe');
    assert.ok(admin.body.kurse.some((k) => k.id === 'verwaltung'));
  });

  it('merkt Fortschritt je Benutzer', async () => {
    assert.equal((await api('ap@uplift.example', 'PUT', '/api/hilfe/fortschritt', { art: 'lektion', schluessel: 'start/termin' })).status, 200);
    assert.equal((await api('ap@uplift.example', 'PUT', '/api/hilfe/fortschritt', { art: 'lektion', schluessel: 'start/termin' })).status, 200, 'doppelt ist kein Fehler');
    assert.equal((await api('ap@uplift.example', 'PUT', '/api/hilfe/fortschritt', { art: 'neuerung', schluessel: '2026-12-17a' })).status, 200);
    const r = await api('ap@uplift.example', 'GET', '/api/hilfe');
    assert.deepEqual(r.body.erledigt, ['start/termin']);
    assert.deepEqual(r.body.gesehen, ['2026-12-17a']);
    assert.deepEqual((await api('je@uplift.example', 'GET', '/api/hilfe')).body.erledigt, [], 'andere sehen ihn nicht');
    assert.equal((await api('ap@uplift.example', 'PUT', '/api/hilfe/fortschritt', { art: 'lektion', schluessel: 'start/gibtsnicht' })).status, 400);
    assert.equal((await api('ap@uplift.example', 'PUT', '/api/hilfe/fortschritt', { art: 'x', schluessel: 'start/termin' })).status, 400);
  });

  it('ohne Schlüssel sagt die Hilfe, dass sie nicht eingerichtet ist', async () => {
    const r = await api('ap@uplift.example', 'POST', '/api/hilfe/frage', anfrage);
    assert.equal(r.status, 503);
    assert.match(r.body.message, /nicht eingerichtet/);
    assert.equal((await api('ap@uplift.example', 'POST', '/api/hilfe/frage', { ...anfrage, verlauf: 'x' })).status, 400);
  });
});
