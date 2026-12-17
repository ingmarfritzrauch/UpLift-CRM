// Terminbuchung je Benutzer und E-Mail-Signatur (Migration 027).
//   Rechenteil ohne Datenbank; API-Teil mit DATABASE_URL=postgresql://crm_app:...@host/db npm test -w apps/api
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import main from '../dist/main.js';
import tb from '../dist/terminbuchung.js';

const { freieZeiten, arbeitszeitenPruefen, buchbarerZeitraum, signaturHtml, signaturText, jetztOrtszeit } = tb;

const SEITE = {
  dauern: [30, 60], raster_min: 30, puffer_min: 0, vorlauf_std: 0, tage_voraus: 30, max_pro_tag: null,
  arbeitszeiten: { 1: [['09:00', '12:00']], 2: [['09:00', '11:00'], ['14:00', '15:00']] },
};
// Montag, 4. Januar 2027, 08:00 Uhr
const JETZT = { datum: '2027-01-04', minute: 8 * 60 };

describe('Terminbuchung: freie Zeiten', () => {
  it('liefert Startzeiten im Raster innerhalb der Arbeitszeiten', () => {
    const t = freieZeiten(SEITE, [], 60, '2027-01-04', '2027-01-05', JETZT);
    assert.deepEqual(t, [
      { datum: '2027-01-04', zeiten: ['09:00', '09:30', '10:00', '10:30', '11:00'] },
      { datum: '2027-01-05', zeiten: ['09:00', '09:30', '10:00', '14:00'] },
    ]);
  });

  it('lässt belegte Zeiten mit Puffer aus und sperrt ganztägig belegte Tage', () => {
    const belegt = [
      { datum: '2027-01-04', beginn: '10:00', dauer_min: 30, online: false },
      { datum: '2027-01-05', beginn: null, dauer_min: null, online: false },
    ];
    assert.deepEqual(freieZeiten(SEITE, belegt, 30, '2027-01-04', '2027-01-05', JETZT),
      [{ datum: '2027-01-04', zeiten: ['09:00', '09:30', '10:30', '11:00', '11:30'] }]);
    assert.deepEqual(freieZeiten({ ...SEITE, puffer_min: 15 }, belegt, 30, '2027-01-04', '2027-01-04', JETZT),
      [{ datum: '2027-01-04', zeiten: ['09:00', '11:00', '11:30'] }]);
  });

  it('beachtet Vorlauf, Tage im Voraus und die Grenze je Tag', () => {
    const t = freieZeiten({ ...SEITE, vorlauf_std: 2 }, [], 30, '2027-01-04', '2027-01-04', JETZT);
    assert.equal(t[0].zeiten[0], '10:00', 'frühestens 2 Stunden ab 08:00');
    assert.equal(freieZeiten({ ...SEITE, tage_voraus: 0 }, [], 30, '2027-01-05', '2027-01-05', JETZT).length, 0);
    const online = [{ datum: '2027-01-04', beginn: '09:00', dauer_min: 30, online: true }];
    assert.equal(freieZeiten({ ...SEITE, max_pro_tag: 1 }, online, 30, '2027-01-04', '2027-01-04', JETZT).length, 0);
    assert.deepEqual(buchbarerZeitraum({ ...SEITE, vorlauf_std: 24 }, JETZT), ['2027-01-05', '2027-02-03']);
  });

  it('prüft Arbeitszeiten', () => {
    assert.deepEqual(arbeitszeitenPruefen({ 3: [['13:00', '17:00'], ['08:00', '12:00']], 4: [] }), { 3: [['08:00', '12:00'], ['13:00', '17:00']] });
    assert.throws(() => arbeitszeitenPruefen({ 8: [] }), /Wochentage/);
    assert.throws(() => arbeitszeitenPruefen({ 1: [['12:00', '09:00']] }), /nicht nach Beginn/);
    assert.throws(() => arbeitszeitenPruefen({ 1: [['09:00', '12:00'], ['11:00', '13:00']] }), /überschneiden/);
    assert.throws(() => arbeitszeitenPruefen({ 1: [['9:00', '12:00']] }), /SS:MM/);
  });

  it('rechnet die Ortszeit in Europe/Berlin', () => {
    assert.deepEqual(jetztOrtszeit(new Date('2027-01-04T23:30:00Z')), { datum: '2027-01-05', minute: 30 });
    assert.deepEqual(jetztOrtszeit(new Date('2027-07-01T10:00:00Z')), { datum: '2027-07-01', minute: 12 * 60 });
  });

  it('baut die Signatur mit Knopf zur Buchungsseite und maskiert Eingaben', () => {
    const s = { gruss: 'Viele Grüße', name: 'Anna <Pichler>', position: 'Vertrieb', firma: 'Merano Speck', adresse: null, telefon: '+39 0473 1',
      mobil: null, email: 'ap@x.example', web: 'merano-speck.example', zusatz: null, mit_buchung: true, buchung_text: 'Termin buchen', farbe: '#b4232c' };
    const html = signaturHtml(s, 'https://crm.example/buchen/anna-pichler');
    assert.match(html, /href="https:\/\/crm\.example\/buchen\/anna-pichler"/);
    assert.match(html, /Termin buchen/);
    assert.match(html, /Anna &lt;Pichler&gt;/);
    assert.match(html, /href="tel:\+3904731"/);
    assert.match(html, /href="https:\/\/merano-speck\.example"/);
    assert.doesNotMatch(signaturHtml({ ...s, mit_buchung: false }, 'https://crm.example/buchen/anna-pichler'), /buchen/);
    assert.doesNotMatch(signaturHtml(s, null), /buchen\//, 'ohne eingeschaltete Seite kein Knopf');
    assert.match(signaturText(s, 'https://crm.example/buchen/anna-pichler'), /Termin buchen: https:\/\/crm\.example\/buchen\/anna-pichler/);
  });
});

const url = process.env.DATABASE_URL;
const MS = '00000000-0000-4000-a000-000000000001';
const ANNA = 'ap@uplift.example';
const LENA = 'lm@uplift.example';
const HUBER = '00000000-0000-4000-d000-000000000001';
const ALLE_TAGE = Object.fromEntries([1, 2, 3, 4, 5, 6, 7].map((t) => [t, [['08:00', '18:00']]]));

let app;
let basis;
const angelegt = [];

async function api(benutzer, methode, pfad, body) {
  const res = await fetch(basis + pfad, {
    method: methode,
    headers: { 'content-type': 'application/json', ...(benutzer ? { 'x-benutzer': benutzer } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  const typ = res.headers.get('content-type') ?? '';
  return { status: res.status, body: typ.includes('json') && text ? JSON.parse(text) : text, headers: res.headers };
}

describe('Terminbuchung über die API', { skip: !url && 'DATABASE_URL nicht gesetzt' }, () => {
  before(async () => {
    process.env.AUTH_MODUS = 'dev';
    app = await main.erstelleApp();
    await app.listen(0);
    basis = (await app.getUrl()).replace('[::1]', 'localhost');
  });
  after(async () => {
    for (const id of angelegt) await api(ANNA, 'DELETE', `/api/aktivitaeten/${id}`);
    await api(ANNA, 'PUT', `/api/ich/buchung?mandant=${MS}`, { aktiv: false, kennung: 'anna-pichler', arbeitszeiten: ALLE_TAGE });
    await app.close();
  });

  it('schlägt Adresse und Arbeitszeiten vor, solange nichts gespeichert ist', async () => {
    const r = await api(ANNA, 'GET', `/api/ich/buchung?mandant=${MS}`);
    assert.equal(r.status, 200);
    assert.equal(r.body.kennung, 'anna-pichler');
    assert.equal(r.body.aktiv, false);
    assert.match(r.body.adresse, /\/buchen\/anna-pichler$/);
    assert.equal((await api(null, 'GET', '/api/v1/buchen/anna-pichler')).status, 404, 'ausgeschaltet: nicht öffentlich');
  });

  it('schaltet die Seite ein; Kunden buchen ohne Anmeldung, der Termin landet bei Anna an Person und Firma', async () => {
    const s = await api(ANNA, 'PUT', `/api/ich/buchung?mandant=${MS}`, {
      aktiv: true, kennung: 'anna-pichler', titel: 'Beratungsgespräch', ort: 'Telefon oder Teams', dauern: [30, 60],
      raster_min: 30, vorlauf_std: 0, tage_voraus: 21, arbeitszeiten: ALLE_TAGE,
    });
    assert.equal(s.status, 200, JSON.stringify(s.body));
    const info = await api(null, 'GET', '/api/v1/buchen/anna-pichler');
    assert.equal(info.status, 200);
    assert.equal(info.body.benutzer, 'Anna Pichler');
    assert.equal(info.body.mandant, 'Merano Speck AG / S.P.A.');
    assert.deepEqual(info.body.dauern, [30, 60]);
    assert.equal(info.body.email, undefined, 'keine E-Mail-Adresse des Benutzers öffentlich');

    const z = await api(null, 'GET', '/api/v1/buchen/anna-pichler/zeiten?dauer=60');
    assert.equal(z.status, 200);
    const tag = z.body.tage.find((t) => t.datum >= new Date(Date.now() + 7 * 864e5).toISOString().slice(0, 10));
    assert.ok(tag, 'in einer Woche ist etwas frei');
    const beginn = tag.zeiten[0];

    const b = await api(null, 'POST', '/api/v1/buchen/anna-pichler', {
      datum: tag.datum, beginn, dauer: 60, name: 'Sabine Huber', email: 'S.Huber@feinkost-huber.example', firma: 'Feinkost Huber', nachricht: 'Neue Saison',
    });
    assert.equal(b.status, 201, JSON.stringify(b.body));
    assert.match(b.body.ics, /BEGIN:VEVENT/);
    assert.match(b.body.ics, /LOCATION:Telefon oder Teams/);

    const liste = await api(ANNA, 'GET', `/api/aktivitaeten?mandant=${MS}&von=${tag.datum}&bis=${tag.datum}`);
    const t = (liste.body.aktivitaeten ?? liste.body).find((a) => a.titel === 'Beratungsgespräch: Sabine Huber (Feinkost Huber)');
    assert.ok(t, 'Termin im Tagebuch');
    angelegt.push(t.id);
    const d = (await api(ANNA, 'GET', `/api/aktivitaeten/${t.id}`)).body;
    assert.equal(d.person_id, HUBER, 'per E-Mail-Adresse der Person zugeordnet');
    assert.equal(d.terminart, 'kundentermin');
    assert.equal(d.beginn.slice(0, 5), beginn);
    assert.match(d.beschreibung, /Neue Saison/);

    const nochmal = await api(null, 'POST', '/api/v1/buchen/anna-pichler', { datum: tag.datum, beginn, dauer: 30, name: 'X', email: 'x@y.example' });
    assert.equal(nochmal.status, 409, 'dieselbe Zeit ist vergeben');
    const z2 = await api(null, 'GET', '/api/v1/buchen/anna-pichler/zeiten?dauer=30');
    assert.ok(!(z2.body.tage.find((x) => x.datum === tag.datum)?.zeiten ?? []).includes(beginn));
  });

  it('lehnt Zeiten außerhalb der Arbeitszeiten, fremde Adressen und Roboter ab', async () => {
    const tag = new Date(Date.now() + 8 * 864e5).toISOString().slice(0, 10);
    assert.equal((await api(null, 'POST', '/api/v1/buchen/anna-pichler', { datum: tag, beginn: '19:00', dauer: 30, name: 'X', email: 'x@y.example' })).status, 409);
    assert.equal((await api(null, 'POST', '/api/v1/buchen/anna-pichler', { datum: tag, beginn: '08:00', dauer: 45, name: 'X', email: 'x@y.example' })).status, 400);
    assert.equal((await api(null, 'POST', '/api/v1/buchen/anna-pichler', { datum: tag, beginn: '08:00', dauer: 30, name: 'X', email: 'kein-mail' })).status, 400);
    assert.equal((await api(null, 'POST', '/api/v1/buchen/anna-pichler', { datum: tag, beginn: '08:00', dauer: 30, name: 'X', email: 'x@y.example', website: 'spam' })).status, 400);
    const fremd = await api(LENA, 'PUT', `/api/ich/buchung?mandant=${MS}`, { aktiv: true, kennung: 'anna-pichler', arbeitszeiten: ALLE_TAGE });
    assert.equal(fremd.status, 400);
    assert.match(fremd.body.message, /schon jemand/);
    assert.equal((await api(ANNA, 'PUT', `/api/ich/buchung?mandant=${MS}`, { aktiv: true, kennung: 'anna-pichler', arbeitszeiten: { 1: [['12:00', '09:00']] } })).status, 400);
  });

  it('liefert die Buchungsseite als HTML ohne Testzugang', async () => {
    const r = await api(null, 'GET', '/buchen/anna-pichler');
    assert.equal(r.status, 200);
    assert.match(r.body, /<script src="\/buchen\/buchen\.js">/);
    assert.equal((await api(null, 'GET', '/buchen/buchen.js')).status, 200);
  });

  it('baut die Signatur je Mandant mit dem Link zur Buchungsseite', async () => {
    const r = await api(ANNA, 'GET', `/api/ich/signatur?mandant=${MS}`);
    assert.equal(r.status, 200);
    assert.equal(r.body.name, 'Anna Pichler');
    assert.equal(r.body.firma, 'Merano Speck AG / S.P.A.');
    assert.equal(r.body.buchung_aktiv, true);
    assert.match(r.body.html, /\/buchen\/anna-pichler/);
    const ohne = await api(ANNA, 'PUT', `/api/ich/signatur?mandant=${MS}`, { ...r.body, position: 'Vertrieb Italien', mit_buchung: false });
    assert.equal(ohne.status, 200, JSON.stringify(ohne.body));
    assert.equal(ohne.body.position, 'Vertrieb Italien');
    assert.doesNotMatch(ohne.body.html, /buchen/);
    const mit = await api(ANNA, 'PUT', `/api/ich/signatur?mandant=${MS}`, { ...ohne.body, mit_buchung: true, buchung_text: 'Gespräch buchen' });
    assert.match(mit.body.html, /Gespräch buchen/);
    assert.equal((await api(LENA, 'GET', `/api/ich/signatur?mandant=00000000-0000-4000-a000-000000000009`)).status, 404);
  });
});
