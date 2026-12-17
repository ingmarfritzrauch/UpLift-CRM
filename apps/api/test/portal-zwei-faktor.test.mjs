// Portal für Externe: Anmeldung mit Passwort und Authenticator-App (TOTP).
//   DATABASE_URL=postgresql://crm_app:...@host/db npm test -w apps/api
// Die Codes berechnet der Test wie eine Authenticator-App aus dem Schlüssel, den die Einrichtung anzeigt.
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import main from '../dist/main.js';
import { aktuellerSchritt, code, otpauthLink, pruefen } from '../dist/totp.js';

const url = process.env.DATABASE_URL;
const MS = '00000000-0000-4000-a000-000000000001';
const PROJEKT = '00000000-0000-4000-f200-000000000001';
const ADMIN = 'admin@uplift.example';
const LESER = 'je@uplift.example';
const MARKUS = 'mst@uplift.example';
const PW = 'Sehr-geheimes-Testpasswort-3';
const lauf = Math.random().toString(36).slice(2, 8);

let app;
let basis;
const konten = [];

async function intern(benutzer, methode, pfad, body) {
  const res = await fetch(basis + '/api' + pfad, {
    method: methode,
    headers: { 'content-type': 'application/json', 'x-benutzer': benutzer },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, body: res.status === 204 ? null : await res.json() };
}

function portal() {
  let cookie = '';
  return async function (methode, pfad, body) {
    const res = await fetch(basis + '/api/portal' + pfad, {
      method: methode,
      headers: { 'x-portal': '1', ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...(cookie ? { cookie } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const sc = res.headers.get('set-cookie');
    if (sc) cookie = sc.split(';')[0];
    return { status: res.status, body: res.status === 204 ? null : await res.json(), setCookie: sc };
  };
}

const tokenAus = (link) => new URL(link, 'http://x').searchParams.get('einladung');

describe('TOTP-Berechnung', () => {
  it('stimmt mit dem Prüfwert aus RFC 6238 überein', () => {
    // RFC 6238, Anhang B: Schlüssel "12345678901234567890" (Base32 GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ), T = 59 s → 94287082 (8 Stellen) → 287082
    assert.equal(code('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ', 1), '287082');
    assert.equal(code('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ', Math.floor(1111111109 / 30)), '081804');
  });
  it('lässt einen Schritt Abweichung zu, aber keinen schon benutzten', () => {
    const g = 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP';
    const t = aktuellerSchritt();
    assert.equal(pruefen(g, code(g, t - 1), null), t - 1);
    assert.equal(pruefen(g, code(g, t + 1), null), t + 1);
    assert.equal(pruefen(g, code(g, t - 3), null), null);
    assert.equal(pruefen(g, code(g, t), t), null);
    assert.equal(pruefen(g, 'abc123', null), null);
    assert.match(otpauthLink(g, 'Portal Merano Speck', 'a@b.example'), /^otpauth:\/\/totp\/Portal%20Merano%20Speck:a%40b\.example\?secret=JBSW/);
  });
});

describe('Portal: Zwei-Faktor-Anmeldung', { skip: !url && 'DATABASE_URL nicht gesetzt' }, () => {
  const lief = portal();
  const kunde = portal();
  let liefKonto;
  let geheimnis;
  let schrittEinrichtung;
  let kundeKonto;

  before(async () => {
    process.env.AUTH_MODUS = 'dev';
    app = await main.erstelleApp();
    await app.listen(0);
    basis = (await app.getUrl()).replace('[::1]', 'localhost');
  });

  after(async () => {
    for (const id of konten) await intern(ADMIN, 'DELETE', `/extern/konten/${id}`);
    await app.close();
  });

  it('Mandanten-Design: eigenes Portal je Mandant mit Titel „Portal <Name>“', async () => {
    for (const k of ['ms', 'ar', 'ol', 'fg']) {
      const m = await lief('GET', `/mandant/${k}`);
      assert.equal(m.status, 200, k);
      assert.equal(m.body.portal, `Portal ${m.body.name}`);
    }
  });

  it('Einladung: Passwort festlegen, App koppeln; der Link gilt erst nach dem ersten richtigen Code als benutzt', async () => {
    const k = await intern(ADMIN, 'POST', '/extern/konten', { mandant_id: MS, rolle: 'lieferant', name: 'Lieferant 2FA', email: `zf-${lauf}@beispiel.example` });
    assert.equal(k.status, 201);
    liefKonto = k.body;
    konten.push(liefKonto.id);
    assert.equal(liefKonto.zwei_faktor_pflicht, true);
    assert.equal(liefKonto.totp_aktiv, false);
    assert.ok(!('totp_secret' in liefKonto));
    const token = tokenAus(liefKonto.einladung_link);

    const info = await lief('GET', `/einladung/${token}`);
    assert.equal(info.body.zwei_faktor, true);
    const e = await lief('POST', '/einladung', { token, passwort: PW });
    assert.equal(e.status, 200);
    assert.equal(e.body.schritt, 'einrichten');
    assert.match(e.body.geheimnis, /^[A-Z2-7]{32}$/);
    assert.match(e.body.qr, /^data:image\/svg\+xml;base64,/);
    assert.match(e.body.otpauth, /issuer=Portal%20Merano%20Speck/);
    assert.equal(e.setCookie, null);

    // Falscher Code: noch nichts gesetzt, Link gilt weiter, Passwort allein reicht nicht
    const falsch = await lief('POST', '/anmelden/code', { vorgang: e.body.vorgang, code: '000000' === code(e.body.geheimnis, aktuellerSchritt()) ? '111111' : '000000' });
    assert.equal(falsch.status, 401);
    assert.equal((await lief('GET', `/einladung/${token}`)).status, 200);
    const nurPw = await lief('POST', '/anmelden', { mandant: 'ms', email: liefKonto.email, passwort: PW });
    assert.equal(nurPw.status, 401);

    geheimnis = e.body.geheimnis;
    schrittEinrichtung = aktuellerSchritt();
    const ok = await lief('POST', '/anmelden/code', { vorgang: e.body.vorgang, code: code(geheimnis, schrittEinrichtung) });
    assert.equal(ok.status, 200);
    assert.match(ok.setCookie, /^upl_portal=.+HttpOnly/);
    assert.equal(ok.body.rolle, 'lieferant');
    assert.equal((await lief('GET', '/ich')).status, 200);
    assert.equal((await lief('GET', `/einladung/${token}`)).status, 404);
    assert.equal((await lief('POST', '/anmelden/code', { vorgang: e.body.vorgang, code: code(geheimnis, schrittEinrichtung + 1) })).status, 401);

    const liste = await intern(ADMIN, 'GET', `/extern/konten?mandant=${MS}`);
    const ich = liste.body.find((x) => x.id === liefKonto.id);
    assert.equal(ich.totp_aktiv, true);
  });

  it('Anmeldung: Passwort ergibt noch keine Sitzung, erst der Code; derselbe Code gilt nur einmal', async () => {
    await lief('POST', '/abmelden');
    assert.equal((await lief('GET', '/ich')).status, 401);
    const a = await lief('POST', '/anmelden', { mandant: 'ms', email: liefKonto.email, passwort: PW });
    assert.equal(a.status, 200);
    assert.equal(a.body.schritt, 'code');
    assert.equal(a.setCookie, null);
    assert.equal((await lief('GET', '/ich')).status, 401);
    // Code der Einrichtung noch einmal: abgewiesen
    assert.equal((await lief('POST', '/anmelden/code', { vorgang: a.body.vorgang, code: code(geheimnis, schrittEinrichtung) })).status, 401);
    const ok = await lief('POST', '/anmelden/code', { vorgang: a.body.vorgang, code: code(geheimnis, schrittEinrichtung + 1) });
    assert.equal(ok.status, 200);
    assert.equal((await lief('GET', '/vorgaenge')).status, 200);
  });

  it('nach 5 falschen Codes ist der Vorgang verbraucht und das Konto kurz gesperrt', async () => {
    const a = await lief('POST', '/anmelden', { mandant: 'ms', email: liefKonto.email, passwort: PW });
    const richtig = code(geheimnis, aktuellerSchritt() + 1);
    const falsch = richtig === '123456' ? '654321' : '123456';
    for (let i = 0; i < 5; i++) assert.equal((await lief('POST', '/anmelden/code', { vorgang: a.body.vorgang, code: falsch })).status, 401);
    const danach = await lief('POST', '/anmelden/code', { vorgang: a.body.vorgang, code: richtig });
    assert.equal(danach.status, 401);
    assert.match(danach.body.message, /abgelaufen/);
    assert.equal((await lief('POST', '/anmelden', { mandant: 'ms', email: liefKonto.email, passwort: PW })).status, 429);
    // intern wieder freigeben hebt die Sperre auf
    const f = await intern(ADMIN, 'PATCH', `/extern/konten/${liefKonto.id}`, { status: 'freigegeben' });
    assert.equal(f.status, 200);
    assert.equal(f.body.einladung_link, undefined);
  });

  it('Zwei-Faktor zurücksetzen: nur wer schreiben darf; danach gelten Passwort, App und Sitzung nicht mehr', async () => {
    assert.ok([403, 404].includes((await intern(LESER, 'POST', `/extern/konten/${liefKonto.id}/zwei-faktor-zuruecksetzen`)).status));
    assert.equal((await intern(MARKUS, 'POST', `/extern/konten/${liefKonto.id}/zwei-faktor-zuruecksetzen`)).status, 404);
    assert.equal((await lief('GET', '/ich')).status, 200);
    const r = await intern(ADMIN, 'POST', `/extern/konten/${liefKonto.id}/zwei-faktor-zuruecksetzen`);
    assert.equal(r.status, 200);
    assert.equal(r.body.totp_aktiv, false);
    assert.match(r.body.einladung_link, /^\/portal\/ms\?einladung=/);
    assert.equal((await lief('GET', '/ich')).status, 401);
    assert.equal((await lief('POST', '/anmelden', { mandant: 'ms', email: liefKonto.email, passwort: PW })).status, 401);
    // Neu einrichten mit neuem Schlüssel
    const e = await lief('POST', '/einladung', { token: tokenAus(r.body.einladung_link), passwort: PW });
    assert.equal(e.body.schritt, 'einrichten');
    assert.notEqual(e.body.geheimnis, geheimnis);
    assert.equal((await lief('POST', '/anmelden/code', { vorgang: e.body.vorgang, code: code(e.body.geheimnis, aktuellerSchritt()) })).status, 200);
  });

  it('Shop-Kunden brauchen keine App – bis man sie zu einem Projekt einlädt', async () => {
    const k = await intern(ADMIN, 'POST', '/extern/konten', { mandant_id: MS, rolle: 'kunde', name: 'Kunde 2FA', email: `zfk-${lauf}@beispiel.example` });
    kundeKonto = k.body;
    konten.push(kundeKonto.id);
    assert.equal(kundeKonto.zwei_faktor_pflicht, false);
    const e = await kunde('POST', '/einladung', { token: tokenAus(kundeKonto.einladung_link), passwort: PW });
    assert.deepEqual(e.body, { ok: true });
    const a = await kunde('POST', '/anmelden', { mandant: 'ms', email: kundeKonto.email, passwort: PW });
    assert.equal(a.body.rolle, 'kunde');
    assert.equal((await kunde('GET', '/ich')).status, 200);

    const z = await intern(ADMIN, 'POST', '/zusammenarbeit/zugriffe', { projekt_id: PROJEKT, konto_id: kundeKonto.id });
    assert.equal(z.status, 201);
    assert.match(z.body.einladung_link, /einladung=/);
    // Die alte Sitzung ohne zweiten Faktor gilt nicht mehr
    assert.equal((await kunde('GET', '/ich')).status, 401);
    const nurPw = await kunde('POST', '/anmelden', { mandant: 'ms', email: kundeKonto.email, passwort: PW });
    assert.equal(nurPw.status, 403);
    const ein = await kunde('POST', '/einladung', { token: tokenAus(z.body.einladung_link), passwort: PW });
    assert.equal(ein.body.schritt, 'einrichten');
    assert.equal((await kunde('POST', '/anmelden/code', { vorgang: ein.body.vorgang, code: code(ein.body.geheimnis, aktuellerSchritt()) })).status, 200);
    const v = await kunde('GET', '/vorgaenge');
    assert.ok(v.body.some((x) => x.id === z.body.id && x.art === 'projekt'));
  });
});
