// Portal für Externe: Uploads von Lieferanten/Fotografen/Agenturen und der Medien-Shop für Kunden.
//   DATABASE_URL=postgresql://crm_app:...@host/db npm test -w apps/api
// Beispieldaten: db/seed/005_studio.sql und 006_portal_shop.sql. Angelegtes wird am Ende wieder gelöscht
// (außer neuen Fassungen der Nutzungslizenz, die bleiben als Nachweis bestehen).
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import main from '../dist/main.js';
import { aktuellerSchritt, code } from '../dist/totp.js';

const url = process.env.DATABASE_URL;
const OL = '00000000-0000-4000-a000-000000000005';
const SPECK_OL = '00000000-0000-4000-f500-000000000001';
const ABGELAUFEN = '00000000-0000-4000-f500-000000000003';
const FG_HACK = '00000000-0000-4000-f500-000000000004';
const BUYOUT = '00000000-0000-4000-f600-000000000001';
const ADMIN = 'admin@uplift.example';
const LESER = 'je@uplift.example';
const PW = 'Sehr-geheimes-Testpasswort-1';
const lauf = Math.random().toString(36).slice(2, 8);

let app;
let basis;
const konten = [];
const medien = [];

async function intern(benutzer, methode, pfad, body) {
  const res = await fetch(basis + '/api' + pfad, {
    method: methode,
    headers: { 'content-type': 'application/json', 'x-benutzer': benutzer },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, body: res.status === 204 ? null : await res.json() };
}

/** Kleiner Browser fürs Portal: merkt sich das Sitzungs-Cookie. */
function portal() {
  let cookie = '';
  return async function (methode, pfad, body, kopf = {}) {
    const roh = Buffer.isBuffer(body);
    const res = await fetch(basis + '/api/portal' + pfad, {
      method: methode,
      headers: { 'x-portal': '1', ...(body !== undefined ? { 'content-type': roh ? 'image/png' : 'application/json' } : {}),
        ...(cookie ? { cookie } : {}), ...kopf },
      body: body === undefined ? undefined : roh ? body : JSON.stringify(body),
    });
    const sc = res.headers.get('set-cookie');
    if (sc) cookie = sc.split(';')[0];
    const typ = res.headers.get('content-type') ?? '';
    const daten = res.status === 204 ? null : typ.includes('json') ? await res.json() : Buffer.from(await res.arrayBuffer());
    return { status: res.status, body: daten, headers: res.headers, setCookie: sc };
  };
}

const png = () => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from(`portal ${Math.random()}`)]);

describe('Portal: externe Uploads und Medien-Shop', { skip: !url && 'DATABASE_URL nicht gesetzt' }, () => {
  const foto = portal();
  const kunde = portal();
  let fotoKonto;
  let kundeKonto;
  let uploadId;

  before(async () => {
    process.env.AUTH_MODUS = 'dev';
    app = await main.erstelleApp();
    await app.listen(0);
    basis = (await app.getUrl()).replace('[::1]', 'localhost');
  });

  after(async () => {
    for (const id of medien) await intern(ADMIN, 'DELETE', `/medien/${id}`);
    for (const id of konten) await intern(ADMIN, 'DELETE', `/extern/konten/${id}`);
    await app.close();
  });

  it('die Portal-Seite ist eine eigene HTML-Seite mit Skript', async () => {
    const s = await fetch(basis + '/portal/ol');
    assert.equal(s.status, 200);
    assert.match(s.headers.get('content-type'), /text\/html/);
    assert.match(await s.text(), /\/portal\/portal\.js/);
    const j = await fetch(basis + '/portal/portal.js');
    assert.match(j.headers.get('content-type'), /javascript/);
    const m = await foto('GET', '/mandant/ol');
    assert.equal(m.body.name, 'Oberland GmbH');
    assert.equal((await foto('GET', '/mandant/xx9')).status, 404);
  });

  it('Fotograf registriert sich; ohne Freigabe keine Anmeldung', async () => {
    const email = `foto-${lauf}@beispiel.example`;
    const zuKurz = await foto('POST', '/registrieren', { mandant: 'ol', rolle: 'fotograf', name: 'F', email, passwort: 'kurz', datenschutz: true });
    assert.equal(zuKurz.status, 400);
    const r = await foto('POST', '/registrieren', { mandant: 'ol', rolle: 'fotograf', name: 'Fotografin Test', firma: 'Licht & Co',
      email, passwort: PW, datenschutz: true, nachricht: 'Neue Bilder' });
    assert.equal(r.status, 202);
    // Doppelte Registrierung verrät nichts
    const nochmal = await foto('POST', '/registrieren', { mandant: 'ol', rolle: 'kunde', name: 'X', email, passwort: PW, datenschutz: true });
    assert.equal(nochmal.status, 202);
    const a = await foto('POST', '/anmelden', { mandant: 'ol', email, passwort: PW });
    assert.equal(a.status, 403);
    const liste = await intern(ADMIN, 'GET', `/extern/konten?mandant=${OL}`);
    fotoKonto = liste.body.find((k) => k.email === email);
    assert.ok(fotoKonto);
    konten.push(fotoKonto.id);
    assert.equal(fotoKonto.status, 'beantragt');
    assert.equal(fotoKonto.rolle, 'fotograf');
    assert.ok(!('passwort_hash' in fotoKonto));
  });

  it('Leser dürfen Konten nicht freigeben', async () => {
    const r = await intern(LESER, 'PATCH', `/extern/konten/${fotoKonto.id}`, { status: 'freigegeben' });
    assert.ok([403, 404].includes(r.status), `Status ${r.status}`);
  });

  it('nach der Freigabe: Anmeldung, Upload nur mit Schlagwörtern, Standard-Lizenz wird zugeordnet', async () => {
    const f = await intern(ADMIN, 'PATCH', `/extern/konten/${fotoKonto.id}`, { status: 'freigegeben', lizenz_id: BUYOUT });
    assert.equal(f.status, 200);
    assert.equal(f.body.freigegeben_von_name, 'Admin Test');
    // Fotografen brauchen die Authenticator-App: mit Passwort allein geht es nicht, die Freigabe liefert den Link zum Einrichten.
    assert.match(f.body.einladung_link, /^\/portal\/ol\?einladung=/);
    const falsch = await foto('POST', '/anmelden', { mandant: 'ol', email: fotoKonto.email, passwort: 'falsch-falsch-falsch' });
    assert.equal(falsch.status, 401);
    const nurPw = await foto('POST', '/anmelden', { mandant: 'ol', email: fotoKonto.email.toUpperCase(), passwort: PW });
    assert.equal(nurPw.status, 403);
    assert.match(nurPw.body.message, /Authenticator-App/);
    const token = new URL(f.body.einladung_link, basis).searchParams.get('einladung');
    const e = await foto('POST', '/einladung', { token, passwort: PW });
    assert.equal(e.body.schritt, 'einrichten');
    const a = await foto('POST', '/anmelden/code', { vorgang: e.body.vorgang, code: code(e.body.geheimnis, aktuellerSchritt()) });
    assert.equal(a.status, 200);
    assert.match(a.setCookie, /HttpOnly; SameSite=Lax/);
    assert.equal(a.body.rolle, 'fotograf');

    const ohne = await foto('POST', '/uploads', png(), { 'x-dateiname': 'speck.png' });
    assert.equal(ohne.status, 400);
    const u = await foto('POST', '/uploads', png(), {
      'x-dateiname': encodeURIComponent('10012_speck neu.png'), 'x-schlagwoerter': encodeURIComponent('Speck, Freisteller, Weihnachten'),
      'x-artikel': '10012', 'x-titel': encodeURIComponent('Speck Weihnachten'),
    });
    assert.equal(u.status, 201);
    uploadId = u.body.id;
    medien.push(uploadId);
    assert.equal(u.body.pruefung, 'offen');
    assert.deepEqual(u.body.schlagwoerter, ['Freisteller', 'Speck', 'Weihnachten']);
    assert.equal(u.body.urheber, 'Licht & Co');

    const m = await intern(ADMIN, 'GET', `/medien/${uploadId}`);
    assert.equal(m.body.pruefung, 'offen');
    assert.equal(m.body.extern_name, 'Fotografin Test');
    assert.deepEqual(m.body.lizenzen, [BUYOUT]);
  });

  it('ohne Kopf X-Portal keine schreibenden Anfragen (Schutz vor fremden Seiten)', async () => {
    const r = await foto('PATCH', `/uploads/${uploadId}`, { schlagwoerter: 'x' }, { 'x-portal': '' });
    assert.equal(r.status, 403);
  });

  it('Uploads sind änderbar, solange sie in Prüfung sind; danach nicht mehr', async () => {
    const r = await foto('PATCH', `/uploads/${uploadId}`, { schlagwoerter: 'Speck, Weihnachten, Geschenk' });
    assert.equal(r.status, 200);
    assert.deepEqual(r.body.schlagwoerter, ['Geschenk', 'Speck', 'Weihnachten']);
    const ok = await intern(ADMIN, 'PATCH', `/medien/${uploadId}`, { pruefung: 'ok', shop: true });
    assert.equal(ok.status, 200);
    assert.equal(ok.body.shop, true);
    assert.equal((await foto('PATCH', `/uploads/${uploadId}`, { schlagwoerter: 'neu' })).status, 409);
    assert.equal((await foto('DELETE', `/uploads/${uploadId}`)).status, 409);
    const eigen = await foto('GET', `/uploads/${uploadId}/datei`);
    assert.equal(eigen.status, 200);
  });

  it('Fotografen haben keinen Shop', async () => {
    assert.equal((await foto('GET', '/shop')).status, 403);
  });

  it('intern angelegter Kunde bekommt einen Einladungslink und setzt sein Passwort', async () => {
    const email = `kunde-${lauf}@beispiel.example`;
    const k = await intern(ADMIN, 'POST', '/extern/konten', { mandant_id: OL, rolle: 'kunde', name: 'Kunde Test', firma: 'Feinkost Test', email });
    assert.equal(k.status, 201);
    kundeKonto = k.body;
    konten.push(k.body.id);
    assert.equal(k.body.status, 'freigegeben');
    assert.equal(k.body.herkunft, 'intern');
    const token = new URL(k.body.einladung_link, basis).searchParams.get('einladung');
    assert.match(k.body.einladung_link, /^\/portal\/ol\?einladung=/);
    const e = await kunde('GET', `/einladung/${token}`);
    assert.equal(e.status, 200);
    assert.equal(e.body.email, email);
    assert.equal((await kunde('POST', '/einladung', { token, passwort: 'kurz' })).status, 400);
    assert.equal((await kunde('POST', '/einladung', { token, passwort: PW })).status, 200);
    assert.equal((await kunde('POST', '/einladung', { token, passwort: PW })).status, 404);
    const a = await kunde('POST', '/anmelden', { mandant: 'ol', email, passwort: PW });
    assert.equal(a.status, 200);
    assert.equal(a.body.rolle, 'kunde');
    assert.equal((await kunde('POST', '/uploads', png(), { 'x-schlagwoerter': 'x' })).status, 403);
  });

  it('Shop zeigt nur freigegebene, geprüfte Medien mit gültiger Lizenz des eigenen Mandanten', async () => {
    const s = await kunde('GET', '/shop');
    assert.equal(s.status, 200);
    const ids = s.body.medien.map((m) => m.id);
    assert.ok(ids.includes(SPECK_OL));
    assert.ok(ids.includes(uploadId));
    assert.ok(!ids.includes(ABGELAUFEN));
    assert.ok(!ids.includes(FG_HACK));
    assert.ok(s.body.nutzungslizenz?.version >= 1);
    const speck = s.body.medien.find((m) => m.id === SPECK_OL);
    assert.equal(speck.medienlizenzen[0].bezeichnung, 'Buyout Produktfotos 2026');
    assert.equal(speck.bestaetigt_bis, null);
    const such = await kunde('GET', '/shop?q=weihnachten');
    assert.deepEqual(such.body.medien.map((m) => m.id), [uploadId]);
    assert.equal((await kunde('GET', `/shop/${SPECK_OL}/vorschau`)).status, 200);
    assert.equal((await kunde('GET', `/shop/${ABGELAUFEN}/vorschau`)).status, 404);
  });

  it('Download nur nach Bestätigung der aktuellen Nutzungslizenz; wird protokolliert', async () => {
    const s = await kunde('GET', '/shop');
    const n = s.body.nutzungslizenz;
    assert.equal((await kunde('POST', `/shop/${SPECK_OL}/bestaetigen`, { nutzungslizenz_id: n.id })).status, 400);
    assert.equal((await kunde('POST', `/shop/${ABGELAUFEN}/bestaetigen`, { nutzungslizenz_id: n.id, akzeptiert: true })).status, 404);
    const b = await kunde('POST', `/shop/${SPECK_OL}/bestaetigen`, { nutzungslizenz_id: n.id, akzeptiert: true, zweck: 'Webshop' });
    assert.equal(b.status, 201);
    const d = await kunde('GET', b.body.url.replace('/api/portal', ''));
    assert.equal(d.status, 200);
    assert.match(d.headers.get('content-disposition'), /^attachment; filename\*=UTF-8''10012_bauernspeck\.png/);
    // Fremde Kunden können die Download-Adresse nicht benutzen
    assert.equal((await foto('GET', b.body.url.replace('/api/portal', ''))).status, 403);

    const log = await intern(ADMIN, 'GET', `/extern/downloads?mandant=${OL}`);
    const eintrag = log.body.find((x) => x.id === b.body.download_id);
    assert.equal(eintrag.konto_name, 'Kunde Test');
    assert.equal(eintrag.zweck, 'Webshop');
    assert.equal(eintrag.downloads, 1);
    assert.equal(eintrag.nutzungslizenz_version, n.version);
    assert.equal(eintrag.medienlizenzen[0].rechteinhaber, 'Studio Meran');
    const nach = await kunde('GET', '/shop');
    assert.ok(nach.body.medien.find((m) => m.id === SPECK_OL).bestaetigt_bis);
  });

  it('neue Fassung der Nutzungslizenz: alte Bestätigung zählt nicht für neue Downloads', async () => {
    const alt = (await kunde('GET', '/shop')).body.nutzungslizenz;
    assert.equal((await intern(LESER, 'POST', '/extern/nutzungslizenz', { mandant_id: OL, titel: 'x', text: 'y' })).status, 403);
    const neu = await intern(ADMIN, 'POST', '/extern/nutzungslizenz', { mandant_id: OL, titel: alt.titel, text: alt.text + '\n6. Test-Zusatz.' });
    assert.equal(neu.status, 201);
    assert.equal(neu.body.version, alt.version + 1);
    const r = await kunde('POST', `/shop/${SPECK_OL}/bestaetigen`, { nutzungslizenz_id: alt.id, akzeptiert: true });
    assert.equal(r.status, 409);
    const ok = await kunde('POST', `/shop/${SPECK_OL}/bestaetigen`, { nutzungslizenz_id: neu.body.id, akzeptiert: true });
    assert.equal(ok.status, 201);
  });

  it('Sammelkorb: mehrere Medien auf einmal bestätigen, Download als ZIP-Paket', async () => {
    const s = await kunde('GET', '/shop');
    assert.deepEqual(s.body.kollektionen.map((k) => k.name).slice(0, 3), ['Speck', 'Freisteller', 'Merafino']);
    const speck = s.body.kollektionen.find((k) => k.name === 'Speck');
    assert.ok(speck.anzahl >= 1 && speck.bilder.length >= 1);
    const n = s.body.nutzungslizenz;
    const ids = [SPECK_OL, uploadId];
    assert.equal((await kunde('POST', '/korb/bestaetigen', { medien: ids, nutzungslizenz_id: n.id })).status, 400);
    assert.equal((await kunde('POST', '/korb/bestaetigen', { medien: [], nutzungslizenz_id: n.id, akzeptiert: true })).status, 400);
    assert.equal((await kunde('POST', '/korb/bestaetigen', { medien: [SPECK_OL, ABGELAUFEN], nutzungslizenz_id: n.id, akzeptiert: true })).status, 404);
    const b = await kunde('POST', '/korb/bestaetigen', { medien: ids, nutzungslizenz_id: n.id, akzeptiert: true, zweck: 'Prospekt' });
    assert.equal(b.status, 201);
    assert.equal(b.body.downloads.length, 2);
    assert.match(b.body.url, /^\/api\/portal\/paket\?ids=/);
    const z = await kunde('GET', b.body.url.replace('/api/portal', ''));
    assert.equal(z.status, 200);
    assert.equal(z.headers.get('content-type'), 'application/zip');
    assert.match(z.headers.get('content-disposition'), /medien-ol-\d{4}-\d{2}-\d{2}\.zip/);
    assert.equal(z.body.readUInt32LE(0), 0x04034b50);
    assert.ok(z.body.includes(Buffer.from('10012_bauernspeck.png')));
    assert.equal((await foto('GET', b.body.url.replace('/api/portal', ''))).status, 403);
  });

  it('gesperrtes Konto: Sitzung endet sofort', async () => {
    assert.equal((await intern(ADMIN, 'PATCH', `/extern/konten/${kundeKonto.id}`, { status: 'gesperrt' })).status, 200);
    assert.equal((await kunde('GET', '/shop')).status, 401);
    assert.equal((await kunde('POST', '/anmelden', { mandant: 'ol', email: kundeKonto.email, passwort: PW })).status, 403);
  });

  it('Uploads in Prüfung gehen nicht an NAV', async () => {
    const k = await intern(ADMIN, 'POST', `/mandanten/${OL}/api-schluessel`, { bezeichnung: 'Portal Test' });
    try {
      const u = await foto('POST', '/uploads', png(), { 'x-dateiname': 'a.png', 'x-schlagwoerter': 'Test', 'x-artikel': '10012' });
      medien.push(u.body.id);
      const r = await fetch(`${basis}/api/v1/fotos?artikel=10012`, { headers: { authorization: `Bearer ${k.body.schluessel}` } });
      const ids = (await r.json()).fotos.map((f) => f.id);
      assert.ok(ids.includes(uploadId));
      assert.ok(!ids.includes(u.body.id));
    } finally {
      await intern(ADMIN, 'POST', `/mandanten/${OL}/api-schluessel/${k.body.id}/widerrufen`);
    }
  });
});

describe('Medien-Shop: Aussehen, Gäste, Kollektionen und Einbindung', { skip: !url && 'DATABASE_URL nicht gesetzt' }, () => {
  const FG = '00000000-0000-4000-a000-000000000006';
  const FREMD = 'lm@uplift.example';
  let vorher;
  const kollektionen = [];

  before(async () => {
    process.env.AUTH_MODUS = 'dev';
    app = await main.erstelleApp();
    await app.listen(0);
    basis = (await app.getUrl()).replace('[::1]', 'localhost');
    vorher = (await intern(ADMIN, 'GET', `/extern/shop?mandant=${OL}`)).body.einstellung;
  });

  after(async () => {
    for (const id of kollektionen) await intern(ADMIN, 'DELETE', `/extern/kollektionen/${id}`);
    await intern(ADMIN, 'PUT', '/extern/shop', { mandant_id: OL, aktiv: vorher.aktiv, gaeste: vorher.gaeste, titel: vorher.titel,
      einleitung: vorher.einleitung, farbe: vorher.farbe, domains: vorher.domains });
    await intern(ADMIN, 'POST', `/extern/shop/${OL}/bild/logo/entfernen`);
    await app.close();
  });

  it('Aussehen des Shops ist öffentlich lesbar', async () => {
    const g = portal();
    const m = await g('GET', '/mandant/ol');
    assert.equal(m.body.titel, 'Medien-Shop Oberland');
    assert.equal(m.body.farbe, '#2e7d32');
    assert.equal(m.body.gaeste, true);
    assert.equal(m.body.logo, null);
    const f = await g('GET', '/mandant/fg');
    assert.equal(f.body.gaeste, false);
  });

  it('Gäste stöbern ohne Anmeldung, wenn der Mandant es erlaubt – ohne Download', async () => {
    const g = portal();
    const s = await g('GET', '/gast/ol/shop');
    assert.equal(s.status, 200);
    assert.equal(s.body.gast, true);
    assert.equal(s.body.nutzungslizenz, null);
    const ids = s.body.medien.map((m) => m.id);
    assert.ok(ids.includes(SPECK_OL));
    assert.ok(!ids.includes(ABGELAUFEN));
    assert.ok(!ids.includes(FG_HACK));
    assert.ok(s.body.kollektionen.length >= 3);
    assert.equal((await g('GET', `/gast/ol/vorschau/${SPECK_OL}`)).status, 200);
    assert.equal((await g('GET', `/gast/ol/vorschau/${ABGELAUFEN}`)).status, 404);
    assert.equal((await g('GET', '/gast/fg/shop')).status, 401);
    assert.equal((await g('GET', '/shop')).status, 401);
    assert.equal((await g('POST', '/korb/bestaetigen', { medien: [SPECK_OL], nutzungslizenz_id: SPECK_OL, akzeptiert: true })).status, 401);
  });

  it('Einstellungen: nur Mandantenleiter und Administratoren ändern den Shop', async () => {
    const l = await intern(LESER, 'GET', `/extern/shop?mandant=${OL}`);
    assert.equal(l.status, 200);
    assert.equal(l.body.bearbeiten, false);
    assert.equal(l.body.portal_pfad, '/portal/ol');
    assert.equal((await intern(LESER, 'PUT', '/extern/shop', { mandant_id: OL, titel: 'Gehackt' })).status, 404);
    assert.equal((await intern(LESER, 'POST', '/extern/kollektionen', { mandant_id: OL, name: 'x', schlagwort: 'x' })).status, 403);
    assert.equal((await intern(ADMIN, 'PUT', '/extern/shop', { mandant_id: OL, farbe: 'rot' })).status, 400);
    assert.equal((await intern(ADMIN, 'PUT', '/extern/shop', { mandant_id: OL, domains: ['http://unsicher.example'] })).status, 400);
    const r = await intern(ADMIN, 'PUT', '/extern/shop', { mandant_id: OL, titel: 'Bilder Oberland', farbe: '#123456', gaeste: false, domains: ['https://www.oberland.example/'] });
    assert.equal(r.status, 200);
    assert.deepEqual(r.body.domains, ['https://www.oberland.example']);
    const m = await portal()('GET', '/mandant/ol');
    assert.equal(m.body.titel, 'Bilder Oberland');
    assert.equal(m.body.gaeste, false);
    assert.equal((await portal()('GET', '/gast/ol/shop')).status, 401);
  });

  it('Logo hochladen und ausliefern', async () => {
    const roh = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('logo')]);
    const kein = await fetch(`${basis}/api/extern/shop/${OL}/bild/logo`, { method: 'POST', headers: { 'content-type': 'image/png', 'x-benutzer': ADMIN }, body: Buffer.from('kein bild') });
    assert.equal(kein.status, 400);
    const up = await fetch(`${basis}/api/extern/shop/${OL}/bild/logo`, { method: 'POST', headers: { 'content-type': 'image/png', 'x-benutzer': ADMIN }, body: roh });
    assert.equal(up.status, 200);
    assert.equal((await up.json()).logo, true);
    const m = await portal()('GET', '/mandant/ol');
    assert.equal(m.body.logo, '/api/portal/bild/ol/logo');
    const b = await fetch(basis + m.body.logo);
    assert.equal(b.status, 200);
    assert.equal(b.headers.get('content-type'), 'image/png');
    assert.equal((await fetch(basis + '/api/portal/bild/ol/hintergrund')).status, 404);
  });

  it('Kollektionen anlegen, ändern, löschen; Shop zeigt sie mit Anzahl', async () => {
    const k = await intern(ADMIN, 'POST', '/extern/kollektionen', { mandant_id: OL, name: 'Alpiana', schlagwort: 'alpiana', reihenfolge: 9 });
    assert.equal(k.status, 201);
    kollektionen.push(k.body.id);
    assert.equal((await intern(ADMIN, 'PATCH', `/extern/kollektionen/${k.body.id}`, { beschreibung: 'Unsere Marke Alpiana' })).status, 200);
    const s = await intern(ADMIN, 'GET', `/extern/shop?mandant=${OL}`);
    assert.ok(s.body.kollektionen.some((x) => x.id === k.body.id && x.beschreibung === 'Unsere Marke Alpiana'));
    // Fremde Mandantenleitung sieht die Kollektion nicht
    assert.equal((await intern(FREMD, 'PATCH', `/extern/kollektionen/${k.body.id}`, { name: 'x' })).status, 404);
    assert.equal((await intern(ADMIN, 'DELETE', `/extern/kollektionen/${k.body.id}`)).status, 204);
    kollektionen.pop();
  });

  it('Einbindung per iframe nur auf den eingetragenen Websites', async () => {
    const ol = await fetch(basis + '/portal/ol?einbettung=1');
    assert.equal(ol.status, 200);
    assert.match(ol.headers.get('content-security-policy'), /frame-ancestors 'self' https:\/\/www\.oberland\.example;/);
    assert.equal(ol.headers.get('x-frame-options'), null);
    const fg = await fetch(basis + '/portal/fg');
    assert.match(fg.headers.get('content-security-policy'), /frame-ancestors 'self';/);
    assert.equal(fg.headers.get('x-frame-options'), 'SAMEORIGIN');
    const css = await fetch(basis + '/portal/portal.css');
    assert.match(css.headers.get('content-type'), /text\/css/);
    const e = await fetch(basis + '/portal/einbetten.js');
    assert.match(e.headers.get('content-type'), /javascript/);
    assert.equal(e.headers.get('access-control-allow-origin'), '*');
  });
});
