// Belege in SharePoint: Einstellung je Mandant, Upload (klein und in Teilen), Abruf mit Prüfsumme, Löschen.
// Microsoft (Anmeldung und Graph) wird durch einen kleinen Testserver ersetzt (MS_LOGIN_URL, MS_GRAPH_URL).
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import main from '../dist/main.js';

const url = process.env.DATABASE_URL;
const MS = '00000000-0000-4000-a000-000000000001';
const ADMIN = 'admin@uplift.example';
const TENANT = '11111111-2222-4333-8444-555555555555';
const SITE = 'rauch.sharepoint.com,aaaa,bbbb';
const DRIVE = 'b!belege-drive';

let app;
let basis;
let ms;
let msBasis;
const belege = [];
/** Dateien im Test-SharePoint: item-id → { pfad, inhalt } */
const dateien = new Map();
const sitzungen = new Map();
let naechste = 1;

async function api(benutzer, methode, pfad, body, typ = 'application/json') {
  const roh = Buffer.isBuffer(body);
  const res = await fetch(basis + pfad, {
    method: methode,
    headers: { 'content-type': typ, ...(benutzer ? { 'x-benutzer': benutzer } : {}), ...(roh ? { 'x-dateiname': encodeURIComponent('Rechnung 12-2026: Müller?.pdf') } : {}) },
    body: body === undefined ? undefined : roh ? body : JSON.stringify(body),
  });
  const buf = Buffer.from(await res.arrayBuffer());
  let json = null;
  try { json = buf.length ? JSON.parse(buf.toString('utf8')) : null; } catch { json = buf; }
  return { status: res.status, body: json, roh: buf };
}

const pdf = (x, groesse = 0) => Buffer.concat([Buffer.from(`%PDF-1.4\n% Beleg ${x} ${Math.random()}\n`, 'latin1'), Buffer.alloc(groesse, 0x20),
  Buffer.from('\n%%EOF\n', 'latin1')]);

function lesen(req) {
  return new Promise((fertig) => { const t = []; req.on('data', (d) => t.push(d)); req.on('end', () => fertig(Buffer.concat(t))); });
}

function msServer() {
  return createServer(async (req, res) => {
    const body = await lesen(req);
    const u = new URL(req.url, 'http://x');
    const json = (status, d) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(d)); };
    if (req.method === 'POST' && u.pathname === `/${TENANT}/oauth2/v2.0/token`) {
      const f = new URLSearchParams(body.toString());
      if (f.get('client_secret') !== 'geheim-fuer-tests') return json(401, { error_description: 'invalid client' });
      return json(200, { access_token: 'tok', expires_in: 3600 });
    }
    if (u.pathname.startsWith('/upload/')) {
      const s = sitzungen.get(u.pathname);
      if (!s) return json(404, {});
      const [, von, bis, gesamt] = /bytes (\d+)-(\d+)\/(\d+)/.exec(req.headers['content-range']);
      assert.equal(Number(von), s.teile.reduce((a, t) => a + t.length, 0));
      assert.ok(!req.headers.authorization, 'Upload-Adresse ohne Token');
      s.teile.push(body);
      if (Number(bis) + 1 < Number(gesamt)) return json(202, { nextExpectedRanges: [`${Number(bis) + 1}-`] });
      const id = `item${naechste++}`;
      dateien.set(id, { pfad: s.pfad, inhalt: Buffer.concat(s.teile) });
      return json(201, { id, webUrl: `https://rauch.sharepoint.com/${s.pfad}` });
    }
    if (u.pathname.startsWith('/download/')) {
      const d = dateien.get(u.pathname.slice(10));
      if (!d) return json(404, {});
      res.writeHead(200, { 'content-type': 'application/octet-stream' }); return res.end(d.inhalt);
    }
    if (req.headers.authorization !== 'Bearer tok') return json(401, {});
    const p = decodeURIComponent(u.pathname.replace(/^\/v1\.0/, ''));
    if (p === '/sites/rauch.sharepoint.com:/sites/Belege') return json(200, { id: SITE, webUrl: 'https://rauch.sharepoint.com/sites/Belege' });
    if (p === '/sites/rauch.sharepoint.com:/sites/Verboten') return json(403, { error: { message: 'Access denied' } });
    if (p === `/sites/${SITE}/drives`) {
      return json(200, { value: [{ id: 'b!dok', name: 'Dokumente', webUrl: 'https://rauch.sharepoint.com/sites/Belege/Freigegebene%20Dokumente' },
        { id: DRIVE, name: 'Belege', webUrl: 'https://rauch.sharepoint.com/sites/Belege/Belege' }] });
    }
    if (p === `/drives/${DRIVE}`) return json(200, { id: DRIVE, name: 'Belege', webUrl: 'https://rauch.sharepoint.com/sites/Belege/Belege' });
    let m = /^\/drives\/([^/]+)\/root:\/(.+):\/content$/.exec(p);
    if (req.method === 'PUT' && m) {
      assert.equal(m[1], DRIVE);
      assert.equal(u.searchParams.get('@microsoft.graph.conflictBehavior'), 'fail');
      const id = `item${naechste++}`;
      dateien.set(id, { pfad: m[2], inhalt: body });
      return json(201, { id, webUrl: `https://rauch.sharepoint.com/${m[2]}` });
    }
    m = /^\/drives\/([^/]+)\/root:\/(.+):\/createUploadSession$/.exec(p);
    if (req.method === 'POST' && m) {
      const pfad = `/upload/${naechste++}`;
      sitzungen.set(pfad, { pfad: m[2], teile: [] });
      return json(200, { uploadUrl: `${msBasis}${pfad}` });
    }
    m = /^\/drives\/([^/]+)\/items\/([^/]+)(\/content)?$/.exec(p);
    if (m && m[3] && req.method === 'GET') {
      if (!dateien.has(m[2])) return json(404, {});
      res.writeHead(302, { location: `${msBasis}/download/${m[2]}` }); return res.end();
    }
    if (m && !m[3] && req.method === 'DELETE') { dateien.delete(m[2]); res.writeHead(204); return res.end(); }
    json(404, { error: { message: `unbekannt: ${req.method} ${p}` } });
  });
}

describe('Belege in SharePoint', { skip: !url && 'DATABASE_URL nicht gesetzt' }, () => {
  before(async () => {
    ms = msServer();
    await new Promise((r) => ms.listen(0, '127.0.0.1', r));
    msBasis = `http://127.0.0.1:${ms.address().port}`;
    Object.assign(process.env, { AUTH_MODUS: 'dev', MS_CLIENT_ID: 'uplift-test', MS_CLIENT_SECRET: 'geheim-fuer-tests', MS_LOGIN_URL: msBasis, MS_GRAPH_URL: msBasis });
    app = await main.erstelleApp();
    await app.listen(0);
    basis = (await app.getUrl()).replace('[::1]', 'localhost');
  });

  after(async () => {
    for (const id of belege) await api(ADMIN, 'DELETE', `/api/belege/${id}`);
    await api(ADMIN, 'DELETE', `/api/mandanten/${MS}/sharepoint`);
    await app.close();
    ms.close();
    for (const k of ['MS_CLIENT_ID', 'MS_CLIENT_SECRET', 'MS_LOGIN_URL', 'MS_GRAPH_URL']) delete process.env[k];
  });

  it('einrichten: nur Mandantenleiter und Administratoren, Bibliothek wird geprüft', async () => {
    const leer = await api(ADMIN, 'GET', `/api/mandanten/${MS}/sharepoint`);
    assert.equal(leer.status, 200);
    assert.equal(leer.body.einstellung, null);
    assert.equal(leer.body.server_bereit, true);
    const w = { tenant_id: TENANT, website: 'https://rauch.sharepoint.com/sites/Belege', bibliothek: 'Belege' };
    assert.equal((await api('ap@uplift.example', 'PUT', `/api/mandanten/${MS}/sharepoint`, w)).status, 403);
    assert.equal((await api(ADMIN, 'PUT', `/api/mandanten/${MS}/sharepoint`, { ...w, tenant_id: 'abc' })).status, 400);
    assert.equal((await api(ADMIN, 'PUT', `/api/mandanten/${MS}/sharepoint`, { ...w, website: 'https://example.com/sites/x' })).status, 400);
    const falsch = await api(ADMIN, 'PUT', `/api/mandanten/${MS}/sharepoint`, { ...w, bibliothek: 'Rechnungen' });
    assert.equal(falsch.status, 400);
    assert.match(falsch.body.message, /Dokumente, Belege/);
    const verboten = await api(ADMIN, 'PUT', `/api/mandanten/${MS}/sharepoint`, { ...w, website: 'https://rauch.sharepoint.com/sites/Verboten' });
    assert.equal(verboten.status, 502);
    assert.match(verboten.body.message, /Sites\.Selected/);
    const ok = await api(ADMIN, 'PUT', `/api/mandanten/${MS}/sharepoint`, w);
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.equal(ok.body.einstellung.ordner, 'Uplift/Belege');
    assert.equal(ok.body.einstellung.drive_url, 'https://rauch.sharepoint.com/sites/Belege/Belege');
    assert.equal((await api(ADMIN, 'POST', `/api/mandanten/${MS}/sharepoint/pruefen`)).status, 200);
  });

  it('Beleg geht nach SharePoint, nicht in die Datenbank, und kommt unverändert zurück', async () => {
    const datei = pdf('klein');
    const r = await api('ap@uplift.example', 'POST', `/api/belege?mandant=${MS}`, datei, 'application/pdf');
    assert.equal(r.status, 201, JSON.stringify(r.body));
    belege.push(r.body.id);
    assert.equal(r.body.speicher, 'sharepoint');
    const [item, d] = [...dateien.entries()].at(-1);
    assert.match(d.pfad, new RegExp(`^Uplift/Belege/\\d{4}/\\d{2}/${r.body.id.slice(0, 8)}_Rechnung 12-2026_ Müller_\\.pdf$`));
    assert.ok(d.inhalt.equals(datei));
    const zurueck = await api('ap@uplift.example', 'GET', `/api/belege/${r.body.id}/datei`);
    assert.equal(zurueck.status, 200);
    assert.ok(zurueck.roh.equals(datei));

    // In SharePoint verändert: Uplift merkt es an der Prüfsumme.
    dateien.get(item).inhalt = pdf('anders');
    const geaendert = await api('ap@uplift.example', 'GET', `/api/belege/${r.body.id}/datei`);
    assert.equal(geaendert.status, 409);
    assert.match(geaendert.body.message, /verändert/);
  });

  it('große Belege in Teilen, Löschen entfernt die Datei in SharePoint', async () => {
    const datei = pdf('gross', 9 * 1024 * 1024);
    const r = await api('ap@uplift.example', 'POST', `/api/belege?mandant=${MS}`, datei, 'application/pdf');
    assert.equal(r.status, 201, JSON.stringify(r.body));
    const [item, d] = [...dateien.entries()].at(-1);
    assert.ok(d.inhalt.equals(datei));
    const zurueck = await api('ap@uplift.example', 'GET', `/api/belege/${r.body.id}/datei`);
    assert.ok(zurueck.roh.equals(datei));
    assert.equal((await api('ap@uplift.example', 'DELETE', `/api/belege/${r.body.id}`)).status, 204);
    assert.ok(!dateien.has(item), 'in SharePoint gelöscht');
  });

  it('ohne SharePoint-Einstellung landet ein Beleg im Testzugang in der Dateiablage', async () => {
    const weg = await api(ADMIN, 'DELETE', `/api/mandanten/${MS}/sharepoint`);
    assert.equal(weg.body.einstellung, null);
    const datei = pdf('ablage');
    const r = await api('ap@uplift.example', 'POST', `/api/belege?mandant=${MS}`, datei, 'application/pdf');
    assert.equal(r.status, 201);
    belege.push(r.body.id);
    assert.equal(r.body.speicher, 'datei');
    assert.ok((await api('ap@uplift.example', 'GET', `/api/belege/${r.body.id}/datei`)).roh.equals(datei));
    // Der schon in SharePoint abgelegte Beleg bleibt erreichbar (Tenant und Laufwerk stehen am Beleg).
    const alt = await api('ap@uplift.example', 'GET', `/api/belege/${belege[0]}/datei`);
    assert.equal(alt.status, 409, `weiter aus SharePoint, dort verändert: ${belege[0]} ${alt.roh.toString().slice(0, 80)}`);
  });
});
