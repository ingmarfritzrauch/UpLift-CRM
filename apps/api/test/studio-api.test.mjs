// Studio (Medien, Lizenzen) und die Foto-Schnittstelle /api/v1 für NAV.
//   DATABASE_URL=postgresql://crm_app:...@host/db npm test -w apps/api
// Beispieldaten: db/seed/005_studio.sql. Angelegtes wird am Ende wieder gelöscht.
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import main from '../dist/main.js';

const url = process.env.DATABASE_URL;
const MS = '00000000-0000-4000-a000-000000000001';
const OL = '00000000-0000-4000-a000-000000000005';
const FG = '00000000-0000-4000-a000-000000000006';
const SPECK_OL = '00000000-0000-4000-f500-000000000001';
const ABGELAUFEN = '00000000-0000-4000-f500-000000000003';
const ADMIN = 'admin@uplift.example';

let app;
let basis;
const medien = [];
const lizenzen = [];

async function api(benutzer, methode, pfad, body, kopf = {}) {
  const roh = Buffer.isBuffer(body);
  const res = await fetch(basis + pfad, {
    method: methode,
    headers: { 'content-type': roh ? 'image/png' : 'application/json', ...(benutzer ? { 'x-benutzer': benutzer } : {}), ...kopf },
    body: body === undefined ? undefined : roh ? body : JSON.stringify(body),
  });
  const typ = res.headers.get('content-type') ?? '';
  const daten = typ.includes('json') ? await res.json() : Buffer.from(await res.arrayBuffer());
  return { status: res.status, body: daten, headers: res.headers };
}
const nav = (schluessel, pfad, kopf = {}) => api(null, 'GET', pfad, undefined, { authorization: `Bearer ${schluessel}`, ...kopf });

/** Kleine, jedes Mal andere PNG-Datei (nur Kennung, reicht für den Test). */
const png = () => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from(`test ${Math.random()}`)]);

describe('Studio und Foto-Schnittstelle', { skip: !url && 'DATABASE_URL nicht gesetzt' }, () => {
  let schluesselFG;
  let schluesselOL;
  let idOL;

  before(async () => {
    process.env.AUTH_MODUS = 'dev';
    // Gleiche Ablage wie db/migrate.mjs, damit die Beispielmedien (beim Migrieren aus der Datenbank verschoben) da sind.
    process.env.DATEI_VERZEICHNIS ??= fileURLToPath(new URL('../../../dateien', import.meta.url));
    app = await main.erstelleApp();
    await app.listen(0);
    basis = (await app.getUrl()).replace('[::1]', 'localhost');
  });

  after(async () => {
    for (const id of medien) await api(ADMIN, 'DELETE', `/api/medien/${id}`);
    for (const id of lizenzen) await api(ADMIN, 'DELETE', `/api/lizenzen/${id}`);
    for (const [m, id] of [[OL, idOL]]) if (id) await api(ADMIN, 'POST', `/api/mandanten/${m}/api-schluessel/${id}/widerrufen`);
    await app.close();
  });

  it('Administrator legt je Mandant einen API-Schlüssel an; der Klartext kommt nur einmal', async () => {
    const fg = await api(ADMIN, 'POST', `/api/mandanten/${FG}/api-schluessel`, { bezeichnung: 'NAV Test FG' });
    assert.equal(fg.status, 201);
    assert.match(fg.body.schluessel, /^upl_[A-Za-z0-9_-]{32}$/);
    assert.equal(fg.body.anfang, fg.body.schluessel.slice(0, 10));
    schluesselFG = fg.body.schluessel;
    const ol = await api(ADMIN, 'POST', `/api/mandanten/${OL}/api-schluessel`, { bezeichnung: 'NAV Test OL' });
    schluesselOL = ol.body.schluessel;
    idOL = ol.body.id;
    const liste = await api(ADMIN, 'GET', `/api/mandanten/${FG}/api-schluessel`);
    assert.equal(liste.status, 200);
    assert.ok(liste.body.some((s) => s.id === fg.body.id));
    assert.ok(liste.body.every((s) => !('schluessel' in s) && !('hash' in s)));
  });

  it('Leser und Vertrieb verwalten keine Schlüssel', async () => {
    const r = await api('je@uplift.example', 'POST', `/api/mandanten/${MS}/api-schluessel`, { bezeichnung: 'x' });
    assert.ok([403, 404].includes(r.status), `Status ${r.status}`);
    const l = await api('ap@uplift.example', 'GET', `/api/mandanten/${MS}/api-schluessel`);
    assert.equal(l.status, 404);
  });

  it('ohne, mit falschem oder mit fremdem Schlüssel: 401', async () => {
    assert.equal((await api(null, 'GET', '/api/v1/fotos')).status, 401);
    assert.equal((await nav('upl_falschfalschfalschfalschfalsch', '/api/v1/fotos')).status, 401);
    assert.equal((await nav('kein-schluessel', '/api/v1/fotos')).status, 401);
  });

  it('NAV sieht den eigenen Mandanten und nur verwendbare Fotos', async () => {
    const m = await nav(schluesselFG, '/api/v1/mandant');
    assert.equal(m.status, 200);
    assert.equal(m.body.id, FG);
    const fg = await nav(schluesselFG, '/api/v1/fotos');
    assert.equal(fg.status, 200);
    const nrFG = fg.body.fotos.flatMap((f) => f.artikelnummern);
    assert.ok(nrFG.includes('10012'), 'mit Fleigro geteiltes Foto aus Oberland');
    assert.ok(nrFG.includes('20031'));
    assert.ok(!nrFG.includes('10045'), 'nicht geteiltes Oberland-Foto');
    assert.ok(fg.body.fotos.every((f) => f.verwendbar && ['ok', 'warn'].includes(f.rechte)));
    assert.equal(fg.body.fotos[0].datei_url, `/api/v1/fotos/${fg.body.fotos[0].id}/datei`);
    assert.ok(!('inhalt' in fg.body.fotos[0]));

    const ol = await nav(schluesselOL, '/api/v1/fotos');
    assert.ok(!ol.body.fotos.some((f) => f.id === ABGELAUFEN), 'abgelaufene Lizenz fehlt');
    const alle = await nav(schluesselOL, '/api/v1/fotos?alle=1');
    const ab = alle.body.fotos.find((f) => f.id === ABGELAUFEN);
    assert.equal(ab.rechte, 'exp');
    assert.equal(ab.verwendbar, false);
    assert.equal((await nav(schluesselOL, `/api/v1/fotos/${ABGELAUFEN}/datei`)).status, 410);
    assert.equal((await nav(schluesselFG, `/api/v1/fotos/${ABGELAUFEN}/datei`)).status, 404, 'fremder Mandant');
  });

  it('Datei je Foto und je Artikelnummer, mit ETag', async () => {
    const d = await nav(schluesselFG, `/api/v1/fotos/${SPECK_OL}/datei`);
    assert.equal(d.status, 200);
    assert.match(d.headers.get('etag'), /^"[0-9a-f]{64}"$/);
    const a = await nav(schluesselFG, '/api/v1/artikel/10012/foto');
    assert.equal(a.status, 200);
    assert.equal(a.headers.get('x-foto-id'), SPECK_OL);
    assert.equal((await nav(schluesselFG, '/api/v1/artikel/10045/foto')).status, 404);
    assert.equal((await nav(schluesselFG, '/api/v1/fotos?artikel=10012')).body.anzahl, 1);
  });

  it('Hochladen in Studio, Artikelnummer und Lizenz: danach liefert die Schnittstelle das Foto; Löschen meldet sie', async () => {
    const seit = new Date(Date.now() - 1000).toISOString();
    const up = await api(ADMIN, 'POST', `/api/medien?mandant=${OL}`, png(), { 'x-dateiname': encodeURIComponent('99001_Test Speck.png') });
    assert.equal(up.status, 201);
    medien.push(up.body.id);
    assert.deepEqual(up.body.artikelnummern, ['99001']);
    assert.equal(up.body.ablage, true, 'auch kleine Dateien liegen in der Dateiablage, nicht in der Datenbank');
    assert.equal(up.body.titel, 'Test Speck');
    assert.equal(up.body.rechte, 'none');
    assert.equal((await api(ADMIN, 'POST', `/api/medien?mandant=${OL}`, Buffer.from('kein png'))).status, 400);

    // Ohne Lizenz noch nicht verwendbar
    assert.equal((await nav(schluesselOL, '/api/v1/fotos?artikel=99001')).body.anzahl, 0);

    const l = await api(ADMIN, 'POST', '/api/lizenzen', { mandant_id: OL, bezeichnung: 'Testlizenz', bildnachweis: '© Test', gueltig_bis: '2099-12-31', kanaele: ['Web', 'Print'] });
    assert.equal(l.status, 201);
    lizenzen.push(l.body.id);
    assert.equal(l.body.status, 'ok');
    const z = await api(ADMIN, 'POST', `/api/medien/${up.body.id}/lizenzen`, { lizenz_id: l.body.id });
    assert.equal(z.status, 200);
    assert.equal(z.body.rechte, 'ok');

    const p = await api(ADMIN, 'PATCH', `/api/medien/${up.body.id}`, { artikelnummern: '99001, 99002', mandanten: [FG] });
    assert.equal(p.status, 200);
    assert.deepEqual(p.body.artikelnummern, ['99001', '99002']);

    const neu = await nav(schluesselOL, `/api/v1/fotos?geaendert_seit=${encodeURIComponent(seit)}`);
    const f = neu.body.fotos.find((x) => x.id === up.body.id);
    assert.ok(f, 'geändertes Foto im Abgleich');
    assert.equal(f.bildnachweis, '© Test');
    assert.equal(f.rechte_bis, '2099-12-31');
    assert.ok((await nav(schluesselFG, '/api/v1/fotos?artikel=99002')).body.anzahl === 1, 'für Fleigro freigegeben');

    const z2 = await api(ADMIN, 'DELETE', `/api/medien/${up.body.id}`);
    assert.equal(z2.status, 204);
    medien.pop();
    const weg = await nav(schluesselOL, `/api/v1/fotos?geaendert_seit=${encodeURIComponent(seit)}`);
    assert.ok(weg.body.geloescht.some((g) => g.id === up.body.id), 'gelöschtes Foto gemeldet');
  });

  it('doppelte Datei wird erkannt', async () => {
    const datei = png();
    const a = await api(ADMIN, 'POST', `/api/medien?mandant=${OL}`, datei, { 'x-dateiname': 'doppelt.png' });
    medien.push(a.body.id);
    const b = await api(ADMIN, 'POST', `/api/medien?mandant=${OL}`, datei, { 'x-dateiname': 'doppelt.png' });
    assert.equal(b.status, 409);
  });

  it('OpenAPI-Beschreibung ohne Schlüssel, gleich wie docs/openapi.json', async () => {
    const r = await api(null, 'GET', '/api/v1/openapi.json');
    assert.equal(r.status, 200);
    assert.equal(r.body.openapi, '3.0.3');
    assert.ok(r.body.components.schemas.Foto.properties.mime_typ.enum.includes('image/vnd.adobe.photoshop'));
    assert.deepEqual(r.body, JSON.parse(readFileSync(new URL('../../../docs/openapi.json', import.meta.url), 'utf8')));
  });

  it('weitere Dateitypen der IT-Liste: Typ aus Endung und Inhalt, an NAV wie Fotos', async () => {
    const lade = (name, inhalt) => api(ADMIN, 'POST', `/api/medien?mandant=${OL}`, inhalt,
      { 'content-type': 'application/octet-stream', 'x-dateiname': encodeURIComponent(name) });
    const zufall = () => Buffer.from(` ${Math.random()} `.repeat(4));
    const faelle = [
      ['99101_Plakat.psd', Buffer.concat([Buffer.from('8BPS'), zufall()]), 'image/vnd.adobe.photoshop'],
      ['99102_Etikett.tif', Buffer.concat([Buffer.from('II*\0'), zufall()]), 'image/tiff'],
      ['99103_Logo.eps', Buffer.concat([Buffer.from('%!PS-Adobe-3.0 EPSF-3.0\n'), zufall()]), 'application/postscript'],
      ['99104_Spot.mov', Buffer.concat([Buffer.from([0, 0, 0, 20]), Buffer.from('ftypqt  '), zufall()]), 'video/quicktime'],
      ['99105_Handy.heic', Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypheic'), zufall()]), 'image/heic'],
      ['99106_Jingle.mp3', Buffer.concat([Buffer.from('ID3'), zufall()]), 'audio/mpeg'],
      ['99107_Altbestand.file', zufall(), 'application/octet-stream'],
      ['99108_falsch.jpg', Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), zufall()]), 'image/png'],
    ];
    const l = await api(ADMIN, 'POST', '/api/lizenzen', { mandant_id: OL, bezeichnung: 'Testlizenz Typen', gueltig_bis: '2099-12-31' });
    lizenzen.push(l.body.id);
    for (const [name, inhalt, mime] of faelle) {
      const r = await lade(name, inhalt);
      assert.equal(r.status, 201, `${name}: ${JSON.stringify(r.body)}`);
      assert.equal(r.body.mime_typ, mime, name);
      medien.push(r.body.id);
      await api(ADMIN, 'POST', `/api/medien/${r.body.id}/lizenzen`, { lizenz_id: l.body.id });
    }
    assert.equal((await lade('Vertrag.exe', Buffer.from('MZ' + Math.random()))).status, 400);
    assert.equal((await lade('Bild.psd', Buffer.from('kein psd ' + Math.random()))).status, 400);
    const psd = await nav(schluesselOL, '/api/v1/fotos?artikel=99101');
    assert.equal(psd.body.anzahl, 1);
    assert.equal(psd.body.fotos[0].mime_typ, 'image/vnd.adobe.photoshop');
    assert.equal(typeof psd.body.fotos[0].groesse, 'number');
    const d = await nav(schluesselOL, `/api/v1/fotos/${psd.body.fotos[0].id}/datei`);
    assert.equal(d.status, 200);
    assert.equal(d.headers.get('content-type'), 'image/vnd.adobe.photoshop');
  });

  it('große Datei (über 25 MB): in der Ablage statt in der Datenbank, mit Range; nicht an NAV', async () => {
    const gross = Buffer.alloc(26 * 1024 * 1024 + 123, 7);
    Buffer.from([0, 0, 0, 20, ...Buffer.from('ftypisom')]).copy(gross);
    gross.write(String(Math.random()), 100);
    const r = await api(ADMIN, 'POST', `/api/medien?mandant=${OL}`, gross,
      { 'content-type': 'application/octet-stream', 'x-dateiname': encodeURIComponent('99200_Imagefilm.mp4') });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    medien.push(r.body.id);
    assert.equal(r.body.ablage, true);
    assert.equal(r.body.groesse, gross.length);
    const l = await api(ADMIN, 'POST', '/api/lizenzen', { mandant_id: OL, bezeichnung: 'Testlizenz Film', gueltig_bis: '2099-12-31' });
    lizenzen.push(l.body.id);
    await api(ADMIN, 'POST', `/api/medien/${r.body.id}/lizenzen`, { lizenz_id: l.body.id });

    const teil = await api(ADMIN, 'GET', `/api/medien/${r.body.id}/datei`, undefined, { range: 'bytes=0-15' });
    assert.equal(teil.status, 206);
    assert.equal(teil.body.length, 16);
    assert.equal(teil.headers.get('content-type'), 'video/mp4');
    const ganz = await api(ADMIN, 'GET', `/api/medien/${r.body.id}/datei`);
    assert.equal(ganz.body.length, gross.length);

    assert.equal((await nav(schluesselOL, '/api/v1/fotos?artikel=99200')).body.anzahl, 0, 'über 25 MB nicht an NAV');
    assert.equal((await nav(schluesselOL, `/api/v1/fotos/${r.body.id}/datei`)).status, 404);

    const sha = createHash('sha256').update(gross).digest('hex');
    const pfad = join(process.env.DATEI_VERZEICHNIS, 'medien', sha.slice(0, 2), sha);
    assert.ok(existsSync(pfad), 'Datei liegt in der Ablage');
    const del = await api(ADMIN, 'DELETE', `/api/medien/${r.body.id}`);
    assert.equal(del.status, 204);
    medien.pop();
    assert.ok(!existsSync(pfad), 'nach dem Löschen aufgeräumt');
  });

  it('widerrufener Schlüssel gilt sofort nicht mehr', async () => {
    const w = await api(ADMIN, 'POST', `/api/mandanten/${OL}/api-schluessel/${idOL}/widerrufen`);
    assert.equal(w.status, 200);
    assert.ok(w.body.widerrufen_am);
    idOL = null;
    assert.equal((await nav(schluesselOL, '/api/v1/fotos')).status, 401);
    // X-API-Key geht ebenso
    assert.equal((await api(null, 'GET', '/api/v1/mandant', undefined, { 'x-api-key': schluesselFG })).status, 200);
  });
});
