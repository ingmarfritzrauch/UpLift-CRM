// Medien aus pixx.io übernehmen: Einstellung, Probelauf, Übernahme (Originaldateien, Metadaten, Lizenzen), zweiter Lauf ohne Doppelte.
// pixx.io wird durch einen kleinen Testserver ersetzt (PIXXIO_URL), der die Antworten der API v1 nachbildet.
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import main from '../dist/main.js';

const url = process.env.DATABASE_URL;
const MS = '00000000-0000-4000-a000-000000000001';
const ADMIN = 'admin@uplift.example';
const SCHLUESSEL = 'px-test-schluessel';

let app;
let basis;
let px;
let pxBasis;
const aufrufe = [];
let einmal429 = true;

const jpeg = (x) => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from(`JFIF Speck ${x} ${Math.random()}`)]);
const png = (x) => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from(`PNG ${x} ${Math.random()}`)]);
const VERTRAG = Buffer.from('%PDF-1.4\n% Lizenzvertrag Huber\n%%EOF\n');
const md5 = (b) => createHash('md5').update(b).digest('hex');

const inhalte = new Map([[101, jpeg(1)], [102, png(2)], [103, Buffer.from('nur Text')], [104, jpeg(4)]]);
const dateien = [
  {
    id: 101, fileName: 'Bauernspeck_Brett', fileExtension: 'jpg', subject: 'Bauernspeck am Brett', description: 'Speck auf Holzbrett',
    creator: 'Foto Huber', keywords: ['Speck', 'Brotzeit'], directory: { id: 5, name: 'Speck', path: '/Produkte/Speck' },
    metadataFields: { 77: { name: 'Artikelnummer', type: 'custom', value: '10012; 10013' }, 78: { name: 'Marke', type: 'custom', value: 'Merano' },
      79: { name: 'Einfach-Auswahlfeld', type: 'custom', value: 'Produktpass und Produktkatalog' }, 80: { name: 'Verwendung', value: ['Flyer', 'Katalog'] },
      81: { name: 'GPS', value: null } },
    staticCollections: [{ id: 3, name: 'Merano Katalog' }], rating: 4, modelReleases: [{ expires: null, modelRelease: { id: 11, name: 'Anna Model' } }],
    licenseReleases: [{ expires: '2030-01-31T00:00:00', licenseRelease: { id: 7, name: 'Fotoshooting 2025', license: { provider: 'Foto Huber' },
      fileName: 'Vertrag Huber.pdf', fileURL: '/gobackend/mediaserver?src=license_releases%2F7%2FVertrag.pdf' } }],
  },
  { id: 102, fileName: '20001_schinken.png', fileExtension: 'png', keywords: [], directory: { id: 5, name: 'Speck', path: '/Produkte/Speck' },
    metadataFields: { 77: { name: 'Artikelnummer', type: 'custom', value: '' }, 90: { name: 'CopyrightNotice', type: 'iptc', value: '© Hof Pichler' } } },
  { id: 103, fileName: 'liesmich.txt', fileExtension: 'txt', directory: { id: 6, name: 'Texte', path: '/Produkte/Speck/Texte' } },
  { id: 104, fileName: 'anderes.jpg', fileExtension: 'jpg', directory: { id: 9, name: 'Wein', path: '/Wein' } },
];
const aktuell = () => dateien.map((d) => ({ ...d, md5sum: md5(inhalte.get(d.id)), fileSize: inhalte.get(d.id).length }));

async function api(benutzer, methode, pfad, body) {
  const res = await fetch(basis + pfad, {
    method: methode,
    headers: { 'content-type': 'application/json', ...(benutzer ? { 'x-benutzer': benutzer } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const buf = Buffer.from(await res.arrayBuffer());
  let json = null;
  try { json = buf.length ? JSON.parse(buf.toString('utf8')) : null; } catch { json = buf; }
  return { status: res.status, body: json, roh: buf };
}

function pixxioServer() {
  return createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    aufrufe.push(u.pathname);
    const json = (status, d) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(d)); };
    if (u.pathname.startsWith('/direkt/')) {
      assert.ok(!req.headers.authorization, 'Download-Adresse ohne Schlüssel');
      res.writeHead(200, { 'content-type': 'application/octet-stream' });
      return res.end(inhalte.get(Number(u.pathname.slice(8))));
    }
    if (req.headers.authorization !== `Bearer ${SCHLUESSEL}`) return json(401, { success: false, errormessage: 'invalid key' });
    if (u.pathname === '/gobackend/mediaserver') {
      res.writeHead(200, { 'content-type': 'application/pdf' });
      return res.end(VERTRAG);
    }
    if (u.pathname === '/api/v1/directories') {
      assert.ok(Number(u.searchParams.get('pageSize')) <= 20, 'pixx.io lehnt größere Seiten ab');
      return json(200, { success: true, quantity: 3, directories: [
        { id: 9, name: 'Wein', path: '/Wein', quantityWithSubdirectories: 1 },
        { id: 5, name: 'Speck', path: '/Produkte/Speck', quantityWithSubdirectories: 3 },
        { id: 6, name: 'Texte', path: '/Produkte/Speck/Texte', quantityWithSubdirectories: 1 },
      ] });
    }
    if (u.pathname === '/api/v1/files') {
      assert.equal(u.searchParams.get('showFiles'), 'true');
      const felder = JSON.parse(u.searchParams.get('responseFields'));
      assert.ok(felder.includes('licenseReleases') && felder.includes('metadataFields') && felder.includes('md5sum'));
      assert.deepEqual(JSON.parse(u.searchParams.get('licenseReleasesResponseFields')), ['id', 'name', 'license', 'fileName', 'fileURL']);
      const filter = u.searchParams.get('filter') ? JSON.parse(u.searchParams.get('filter')) : null;
      let liste = aktuell();
      if (filter) {
        assert.equal(filter.filterType, 'directory');
        assert.equal(filter.includeSubdirectories, true);
        const pfad = liste.find((d) => d.directory.id === filter.directoryID)?.directory.path;
        liste = liste.filter((d) => d.directory.path.startsWith(pfad));
      }
      const groesse = Math.min(2, Number(u.searchParams.get('pageSize')));
      const ab = Number(u.searchParams.get('pageCursor') ?? 0);
      const seite = liste.slice(ab, ab + groesse);
      return json(200, { success: true, quantity: liste.length, quantityType: 'eq', files: seite,
        ...(ab + groesse < liste.length ? { cursor: String(ab + groesse) } : {}) });
    }
    const m = /^\/api\/v1\/files\/(\d+)\/convert$/.exec(u.pathname);
    if (m) {
      assert.equal(u.searchParams.get('downloadType'), 'original');
      const id = Number(m[1]);
      if (id === 101 && einmal429) { einmal429 = false; res.writeHead(429, { 'retry-after': '0' }); return res.end(); }
      // Datei 102 kommt wie bei manchen Mediaspaces als Download-Adresse statt als Bytes.
      if (id === 102) return json(200, { success: true, downloadURL: `${pxBasis}/direkt/102` });
      res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-disposition': 'attachment' });
      return res.end(inhalte.get(id));
    }
    json(404, { success: false, errormessage: `unbekannt: ${u.pathname}` });
  });
}

async function warteAufLauf() {
  for (let i = 0; i < 100; i++) {
    const v = await api(ADMIN, 'GET', `/api/mandanten/${MS}/pixxio`);
    if (v.body.laeufe[0] && v.body.laeufe[0].status !== 'laeuft') return v.body.laeufe[0];
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('Übernahme wurde nicht fertig');
}

const ausPixxio = async () => (await api(ADMIN, 'GET', `/api/medien?mandant=${MS}`)).body.medien.filter((m) => ['Bauernspeck_Brett.jpg', '20001_schinken.png'].includes(m.datei_name));

describe('Medien aus pixx.io übernehmen', { skip: !url && 'DATABASE_URL nicht gesetzt' }, () => {
  let standard;

  before(async () => {
    px = pixxioServer();
    await new Promise((r) => px.listen(0, '127.0.0.1', r));
    pxBasis = `http://127.0.0.1:${px.address().port}`;
    Object.assign(process.env, { AUTH_MODUS: 'dev', PIXXIO_URL: `${pxBasis}/`, PIXXIO_API_KEY: SCHLUESSEL });
    app = await main.erstelleApp();
    await app.listen(0);
    basis = (await app.getUrl()).replace('[::1]', 'localhost');
    // Einstellung aus früheren Läufen zurücksetzen
    await api(ADMIN, 'PUT', `/api/mandanten/${MS}/pixxio`, {});
  });

  after(async () => {
    for (const m of await ausPixxio()) await api(ADMIN, 'DELETE', `/api/medien/${m.id}`);
    for (const l of (await api(ADMIN, 'GET', `/api/lizenzen?mandant=${MS}`)).body) {
      if (l.notiz === 'Aus pixx.io übernommen' || l.id === standard) await api(ADMIN, 'DELETE', `/api/lizenzen/${l.id}`);
    }
    await api(ADMIN, 'PUT', `/api/mandanten/${MS}/pixxio`, {});
    await app.close();
    px.close();
    for (const k of ['PIXXIO_URL', 'PIXXIO_API_KEY']) delete process.env[k];
  });

  it('Einstellung: nur Mandantenleiter und Administratoren; Ordner aus pixx.io', async () => {
    const v = await api(ADMIN, 'GET', `/api/mandanten/${MS}/pixxio`);
    assert.equal(v.status, 200, JSON.stringify(v.body));
    assert.equal(v.body.server_bereit, true);
    assert.equal(v.body.adresse, pxBasis);
    assert.equal(v.body.einstellung.ordner_id, null);
    assert.equal((await api('ap@uplift.example', 'GET', `/api/mandanten/${MS}/pixxio`)).status, 403);
    assert.equal((await api('ap@uplift.example', 'POST', `/api/mandanten/${MS}/pixxio/uebernehmen`)).status, 403);
    const o = await api(ADMIN, 'GET', `/api/mandanten/${MS}/pixxio/ordner`);
    assert.deepEqual(o.body.map((x) => x.path), ['/Produkte/Speck', '/Produkte/Speck/Texte', '/Wein']);
  });

  it('Probelauf zeigt Felder, Anzahl und Vorschau, ohne etwas anzulegen', async () => {
    const p = await api(ADMIN, 'POST', `/api/mandanten/${MS}/pixxio/probelauf`, { ordner_id: 5, ordner_pfad: '/Produkte/Speck', artikel_feld: 'artikelnummer' });
    assert.equal(p.status, 200, JSON.stringify(p.body));
    assert.equal(p.body.anzahl, 3);
    assert.equal(p.body.felder[0].name, 'Artikelnummer');
    assert.equal(p.body.felder[0].beispiel, '10012; 10013');
    assert.ok(p.body.felder.some((f) => f.name === 'Marke'));
    const speck = p.body.beispiele.find((b) => b.pixxio_id === 101);
    assert.deepEqual(speck.artikelnummern, ['10012', '10013']);
    assert.equal(speck.titel, 'Bauernspeck am Brett');
    assert.equal(speck.datei_name, 'Bauernspeck_Brett.jpg');
    assert.deepEqual(speck.lizenzen, ['Fotoshooting 2025 (bis 31.01.2030)']);
    assert.equal(speck.schon_da, false);
    // Leeres Feld: keine Artikelnummer (Ziffern im Dateinamen sind in pixx.io oft Bildnummern)
    assert.deepEqual(p.body.beispiele.find((b) => b.pixxio_id === 102).artikelnummern, []);
    assert.equal((await ausPixxio()).length, 0);
    // Ohne gewähltes Feld schlägt der Probelauf das Artikelnummer-Feld vor
    const v = await api(ADMIN, 'POST', `/api/mandanten/${MS}/pixxio/probelauf`, { ordner_id: 5, ordner_pfad: '/Produkte/Speck', artikel_feld: null });
    assert.equal(v.body.vorschlag, 'Artikelnummer');
    assert.deepEqual(v.body.beispiele.find((b) => b.pixxio_id === 101).artikelnummern, ['10012', '10013']);
  });

  it('Übernahme lädt Originale, legt Medien und Lizenzen an; zweiter Lauf legt nichts doppelt an', async () => {
    const l = await api(ADMIN, 'POST', '/api/lizenzen', { mandant_id: MS, bezeichnung: 'Eigene Fotos (pixx.io-Test)' });
    standard = l.body.id;
    const s = await api(ADMIN, 'PUT', `/api/mandanten/${MS}/pixxio`,
      { ordner_id: 5, ordner_pfad: '/Produkte/Speck', artikel_feld: 'Artikelnummer', standard_lizenz: standard });
    assert.equal(s.status, 200, JSON.stringify(s.body));
    assert.equal(s.body.einstellung.ordner_pfad, '/Produkte/Speck');

    const start = await api(ADMIN, 'POST', `/api/mandanten/${MS}/pixxio/uebernehmen`);
    assert.equal(start.status, 202, JSON.stringify(start.body));
    const lauf = await warteAufLauf();
    assert.equal(lauf.status, 'fertig', JSON.stringify(lauf));
    assert.equal(lauf.gesamt, 3);
    assert.equal(lauf.neu, 2);
    assert.equal(lauf.uebersprungen, 1);
    assert.equal(lauf.fehler, 0, lauf.meldungen.join('\n'));
    assert.match(lauf.meldungen[0], /liesmich\.txt/);
    assert.ok(!aufrufe.includes('/api/v1/files/104/convert'), 'Datei außerhalb des Ordners nicht geladen');

    const medien = await ausPixxio();
    const speck = medien.find((m) => m.datei_name === 'Bauernspeck_Brett.jpg');
    assert.equal(speck.titel, 'Bauernspeck am Brett');
    assert.deepEqual(speck.artikelnummern, ['10012', '10013']);
    assert.deepEqual(speck.schlagwoerter, ['Brotzeit', 'Speck']);
    assert.equal(speck.urheber, 'Foto Huber');
    assert.equal(speck.mime_typ, 'image/jpeg');
    assert.equal(speck.rechte_bis, '2030-01-31');
    // Alles ohne eigene Spalte steht in pixxio_daten (leere Felder nicht)
    assert.deepEqual(speck.pixxio_daten.felder, { Artikelnummer: '10012; 10013', Marke: 'Merano', 'Einfach-Auswahlfeld': 'Produktpass und Produktkatalog',
      Verwendung: 'Flyer, Katalog' });
    assert.deepEqual(speck.pixxio_daten.kollektionen, ['Merano Katalog']);
    assert.equal(speck.pixxio_daten.ordner, '/Produkte/Speck');
    assert.equal(speck.pixxio_daten.bewertung, 4);
    assert.deepEqual(speck.pixxio_daten.model_releases, [{ name: 'Anna Model', bis: null }]);
    // Suche findet auch Werte aus pixx.io-Feldern
    const such = await api(ADMIN, 'GET', `/api/medien?mandant=${MS}&q=produktkatalog`);
    assert.ok(such.body.medien.some((x) => x.id === speck.id));
    const datei = await api(ADMIN, 'GET', `/api/medien/${speck.id}/datei`);
    assert.ok(datei.roh.equals(inhalte.get(101)), 'Original unverändert');
    const schinken = medien.find((m) => m.datei_name === '20001_schinken.png');
    assert.deepEqual(schinken.lizenzen, [standard]);
    assert.deepEqual(schinken.artikelnummern, []);
    assert.equal(schinken.urheber, '© Hof Pichler', 'Copyright als Urheber, wenn kein Urheber gepflegt');
    assert.ok((await api(ADMIN, 'GET', `/api/medien/${schinken.id}/datei`)).roh.equals(inhalte.get(102)));
    const lz = (await api(ADMIN, 'GET', `/api/lizenzen?mandant=${MS}`)).body.find((x) => x.bezeichnung === 'Fotoshooting 2025 (bis 31.01.2030)');
    assert.equal(lz.rechteinhaber, 'Foto Huber');
    assert.equal(lz.gueltig_bis, '2030-01-31');
    assert.equal(lz.datei_name, 'Vertrag Huber.pdf');
    const vertrag = await api(ADMIN, 'GET', `/api/lizenzen/${lz.id}/datei`);
    assert.equal(vertrag.status, 200);
    assert.ok(vertrag.roh.equals(VERTRAG), 'Lizenzdokument aus pixx.io');

    // Zweiter Lauf: nichts Neues, keine Downloads für unveränderte Dateien
    aufrufe.length = 0;
    await api(ADMIN, 'POST', `/api/mandanten/${MS}/pixxio/uebernehmen`);
    const zwei = await warteAufLauf();
    assert.equal(zwei.status, 'fertig');
    assert.equal(zwei.neu, 0);
    assert.equal(zwei.unveraendert, 2);
    assert.ok(!aufrufe.includes('/api/v1/files/101/convert'));
    assert.equal((await ausPixxio()).length, 2);

    // Dritter Lauf: Schlagwort in pixx.io geändert, Datei 102 ersetzt, Lizenz für 102 vergeben
    dateien[0].keywords = ['Speck', 'Südtirol'];
    inhalte.set(102, png('neu'));
    dateien[1].licenseReleases = [{ licenseRelease: { id: 8, name: 'Agentur unbefristet' } }];
    await api(ADMIN, 'POST', `/api/mandanten/${MS}/pixxio/uebernehmen`);
    const drei = await warteAufLauf();
    assert.equal(drei.aktualisiert, 2, JSON.stringify(drei));
    assert.equal(drei.neu, 0);
    const nachher = await ausPixxio();
    assert.deepEqual(nachher.find((m) => m.id === speck.id).schlagwoerter, ['Speck', 'Südtirol']);
    const s2 = nachher.find((m) => m.id === schinken.id);
    assert.ok((await api(ADMIN, 'GET', `/api/medien/${s2.id}/datei`)).roh.equals(inhalte.get(102)), 'neue Datei');
    assert.equal(s2.lizenzen.length, 1);
    assert.notEqual(s2.lizenzen[0], standard, 'Standardlizenz ersetzt durch Freigabe aus pixx.io');
  });

  it('falscher Schlüssel wird verständlich gemeldet', async () => {
    process.env.PIXXIO_API_KEY = 'falsch';
    const p = await api(ADMIN, 'POST', `/api/mandanten/${MS}/pixxio/probelauf`, {});
    process.env.PIXXIO_API_KEY = SCHLUESSEL;
    assert.equal(p.status, 502);
    assert.match(p.body.message, /API-Schlüssel/);
  });
});
