// Office-365-Sync: standardmäßig aus, je Benutzer einschaltbar; Kontakte in den Ordner „Uplift CRM“, Termine in den Kalender,
// Änderungen aus Outlook zurück ins CRM, Aufräumen beim Ausschalten. Microsoft wird durch einen kleinen Testserver ersetzt.
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import main from '../dist/main.js';

const url = process.env.DATABASE_URL;
const MS = '00000000-0000-4000-a000-000000000001';
const AP = 'ap@uplift.example';
const AP_ID = '00000000-0000-4000-b000-000000000003';
const JE = 'je@uplift.example';
const LM = 'lm@uplift.example';
const TENANT = '11111111-2222-4333-8444-555555555555';

let app;
let basis;
let ms;
/** Postfach → { ordner: Map, kontakte: Map, termine: Map } */
const postfaecher = new Map();
const aufrufe = [];
let naechste = 1;
const termine = [];

async function api(benutzer, methode, pfad, body) {
  const res = await fetch(basis + pfad, {
    method: methode,
    headers: { 'content-type': 'application/json', ...(benutzer ? { 'x-benutzer': benutzer } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const t = await res.text();
  return { status: res.status, body: t ? JSON.parse(t) : null };
}

const lesen = (req) => new Promise((ok) => { const t = []; req.on('data', (d) => t.push(d)); req.on('end', () => ok(Buffer.concat(t).toString())); });
const fach = (p) => {
  if (!postfaecher.has(p)) postfaecher.set(p, { ordner: new Map(), kontakte: new Map(), termine: new Map() });
  return postfaecher.get(p);
};

function msServer() {
  return createServer(async (req, res) => {
    const roh = await lesen(req);
    const body = roh ? JSON.parse(roh.startsWith('{') ? roh : '{}') : {};
    const u = new URL(req.url, 'http://x');
    const json = (status, d) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(d === undefined ? '' : JSON.stringify(d)); };
    if (req.method === 'POST' && u.pathname === `/${TENANT}/oauth2/v2.0/token`) return json(200, { access_token: 'tok', expires_in: 3600 });
    if (req.headers.authorization !== 'Bearer tok') return json(401, {});
    const m = /^\/v1\.0\/users\/([^/]+)(\/.*)$/.exec(u.pathname);
    if (!m) return json(404, {});
    const postfach = decodeURIComponent(m[1]);
    const p = m[2];
    aufrufe.push(`${req.method} ${postfach} ${p}`);
    if (postfach === 'je@uplift.example') return json(403, { error: { code: 'ErrorAccessDenied', message: 'Access denied' } });
    const f = fach(postfach);
    assert.equal(req.headers.prefer, 'outlook.timezone="W. Europe Standard Time"');
    if (p === '/contactFolders' && req.method === 'GET') {
      const name = /displayName eq '(.+)'/.exec(u.searchParams.get('$filter'))[1];
      return json(200, { value: [...f.ordner.entries()].filter(([, n]) => n === name).map(([id]) => ({ id })) });
    }
    if (p === '/contactFolders' && req.method === 'POST') { const id = `ordner${naechste++}`; f.ordner.set(id, body.displayName); return json(201, { id }); }
    let x = /^\/contactFolders\/([^/]+)$/.exec(p);
    if (x) {
      if (!f.ordner.has(x[1])) return json(404, {});
      if (req.method === 'DELETE') { f.ordner.delete(x[1]); return json(204); }
      return json(200, { id: x[1] });
    }
    x = /^\/contactFolders\/([^/]+)\/contacts(?:\/([^/]+))?$/.exec(p);
    if (x && req.method === 'POST') { const id = `kontakt${naechste++}`; f.kontakte.set(id, { ...body, ordner: x[1] }); return json(201, { id }); }
    if (x && req.method === 'PATCH') {
      if (!f.kontakte.has(x[2])) return json(404, { error: { code: 'ErrorItemNotFound' } });
      Object.assign(f.kontakte.get(x[2]), body); return json(200, { id: x[2] });
    }
    x = /^\/contacts\/([^/]+)$/.exec(p);
    if (x && req.method === 'DELETE') { f.kontakte.delete(x[1]); return json(204); }
    if (p === '/calendar') return json(200, { id: 'kalender' });
    if (p === '/events' && req.method === 'POST') {
      const id = `termin${naechste++}`; f.termine.set(id, { ...body, id, lastModifiedDateTime: new Date().toISOString() }); return json(201, { id });
    }
    if (p === '/events' && req.method === 'GET') {
      const seit = /lastModifiedDateTime ge (\S+)/.exec(u.searchParams.get('$filter'))[1];
      return json(200, { value: [...f.termine.values()].filter((t) => t.lastModifiedDateTime >= seit) });
    }
    x = /^\/events\/([^/]+)$/.exec(p);
    if (x && req.method === 'PATCH') {
      if (!f.termine.has(x[1])) return json(404, { error: { code: 'ErrorItemNotFound' } });
      Object.assign(f.termine.get(x[1]), body, { lastModifiedDateTime: new Date().toISOString() }); return json(200, { id: x[1] });
    }
    if (x && req.method === 'DELETE') { f.termine.delete(x[1]); return json(204); }
    json(404, { error: { message: `unbekannt: ${req.method} ${p}` } });
  });
}

const heute = (tage = 0) => { const d = new Date(Date.now() + tage * 864e5); return d.toISOString().slice(0, 10); };

describe('Office-365-Sync', { skip: !url && 'DATABASE_URL nicht gesetzt' }, () => {
  before(async () => {
    ms = msServer();
    await new Promise((r) => ms.listen(0, '127.0.0.1', r));
    const msBasis = `http://127.0.0.1:${ms.address().port}`;
    Object.assign(process.env, { AUTH_MODUS: 'dev', MS_CLIENT_ID: 'uplift-test', MS_CLIENT_SECRET: 'geheim-fuer-tests', MS_LOGIN_URL: msBasis,
      MS_GRAPH_URL: msBasis, O365_SYNC_MINUTEN: '0' });
    app = await main.erstelleApp();
    await app.listen(0);
    basis = (await app.getUrl()).replace('[::1]', 'localhost');
  });

  after(async () => {
    for (const id of termine) await api(LM, 'DELETE', `/api/aktivitaeten/${id}`);
    for (const b of [AP, JE]) await api(b, 'PUT', '/api/office365/ich', { aktiv: false, tenant_id: null });
    await app.close();
    ms.close();
    for (const k of ['MS_CLIENT_ID', 'MS_CLIENT_SECRET', 'MS_LOGIN_URL', 'MS_GRAPH_URL', 'O365_SYNC_MINUTEN']) delete process.env[k];
  });

  it('ist standardmäßig aus und lässt sich nicht ohne Einschalten abgleichen', async () => {
    const r = await api(AP, 'GET', '/api/office365/ich');
    assert.equal(r.status, 200);
    assert.equal(r.body.aktiv, false);
    assert.equal(r.body.server_bereit, true);
    assert.equal((await api(AP, 'POST', '/api/office365/ich/jetzt')).status, 400);
  });

  it('Rechte: nur der Benutzer selbst oder Mandantenleiter/Administratoren', async () => {
    assert.equal((await api(JE, 'GET', `/api/mandanten/${MS}/office365`)).status, 403);
    assert.equal((await api(JE, 'PUT', `/api/mandanten/${MS}/office365/${AP_ID}`, { aktiv: true })).status, 403);
    const liste = await api(LM, 'GET', `/api/mandanten/${MS}/office365`);
    assert.equal(liste.status, 200);
    assert.ok(liste.body.benutzer.some((b) => b.email === AP && b.aktiv === false));
    assert.equal((await api(AP, 'PUT', '/api/office365/ich', { tenant_id: 'abc' })).status, 400);
    assert.equal((await api(AP, 'PUT', '/api/office365/ich', { kontakte: false, termine: false })).status, 400);
  });

  it('Mandantenleiter schaltet ein; Kontakte und Termine landen im Postfach des Benutzers', async () => {
    const t = await api(AP, 'POST', '/api/aktivitaeten', { mandant_id: MS, typ: 'termin', titel: 'O365-Testtermin', datum: heute(3), beginn: '09:30',
      dauer_min: 90, ort: 'Brenner', firma_id: '00000000-0000-4000-c000-000000000002' });
    assert.equal(t.status, 201, JSON.stringify(t.body));
    termine.push(t.body.id);
    const ein = await api(LM, 'PUT', `/api/mandanten/${MS}/office365/${AP_ID}`, { aktiv: true, tenant_id: TENANT });
    assert.equal(ein.status, 200, JSON.stringify(ein.body));
    assert.equal(ein.body.aktiv, true);
    const r = await api(LM, 'POST', `/api/mandanten/${MS}/office365/${AP_ID}/jetzt`);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.lauf_fehler, null);
    assert.deepEqual(r.body.lauf.fehler, []);
    const f = postfaecher.get(AP);
    assert.deepEqual([...f.ordner.values()], ['Uplift CRM']);
    assert.ok(f.kontakte.size >= 1);
    const k = [...f.kontakte.values()].find((x) => x.companyName === 'Alpenmarkt Brenner GmbH');
    assert.ok(k, 'Person der betreuten Firma');
    const e = [...f.termine.values()].find((x) => x.subject === 'O365-Testtermin');
    assert.ok(e);
    assert.equal(e.start.dateTime, `${heute(3)}T09:30:00`);
    assert.equal(e.end.dateTime, `${heute(3)}T11:00:00`);
    assert.equal(e.start.timeZone, 'W. Europe Standard Time');
    assert.equal(e.location.displayName, 'Brenner');
    assert.equal(e.singleValueExtendedProperties[0].value, t.body.id);
    assert.equal(postfaecher.has(LM), false, 'nur das Postfach des Benutzers');
  });

  it('schreibt nur Geändertes; Änderungen im CRM werden nachgezogen, gelöschte Termine entfernt', async () => {
    const vorher = aufrufe.length;
    await api(AP, 'POST', '/api/office365/ich/jetzt');
    assert.equal(aufrufe.slice(vorher).filter((a) => /POST|PATCH|DELETE/.test(a)).length, 0, aufrufe.slice(vorher).join('\n'));
    assert.equal((await api(AP, 'PATCH', `/api/aktivitaeten/${termine[0]}`, { titel: 'O365-Testtermin 2027' })).status, 200);
    const zweiter = await api(AP, 'POST', '/api/aktivitaeten', { mandant_id: MS, typ: 'termin', titel: 'Messe', datum: heute(10) });
    termine.push(zweiter.body.id);
    const r = await api(AP, 'POST', '/api/office365/ich/jetzt');
    assert.equal(r.body.lauf.termine.geaendert, 1);
    assert.equal(r.body.lauf.termine.angelegt, 1);
    const f = postfaecher.get(AP);
    const messe = [...f.termine.values()].find((x) => x.subject === 'Messe');
    assert.equal(messe.isAllDay, true);
    assert.equal(messe.end.dateTime, `${heute(11)}T00:00:00`);
    assert.equal((await api(LM, 'DELETE', `/api/aktivitaeten/${zweiter.body.id}`)).status, 204);
    termine.pop();
    const r2 = await api(AP, 'POST', '/api/office365/ich/jetzt');
    assert.equal(r2.body.lauf.termine.geloescht, 1);
    assert.ok(![...f.termine.values()].some((x) => x.subject === 'Messe'));
  });

  it('übernimmt Zeit, Titel und Ort aus Outlook ins CRM', async () => {
    const f = postfaecher.get(AP);
    const e = [...f.termine.values()].find((x) => x.subject === 'O365-Testtermin 2027');
    Object.assign(e, { subject: 'O365-Testtermin verschoben', start: { dateTime: `${heute(4)}T14:00:00.0000000` },
      end: { dateTime: `${heute(4)}T15:00:00.0000000` }, location: { displayName: 'Video' }, lastModifiedDateTime: new Date(Date.now() + 5000).toISOString() });
    const r = await api(AP, 'POST', '/api/office365/ich/jetzt');
    assert.equal(r.body.lauf.termine.aus_outlook, 1, JSON.stringify(r.body.lauf));
    const a = await api(AP, 'GET', `/api/aktivitaeten/${termine[0]}`);
    assert.equal(a.body.titel, 'O365-Testtermin verschoben');
    assert.equal(a.body.datum.slice(0, 10), heute(4));
    assert.equal(a.body.beginn.slice(0, 5), '14:00');
    assert.equal(a.body.dauer_min, 60);
    assert.equal(a.body.ort, 'Video');
  });

  it('meldet fehlende Berechtigung im Postfach verständlich', async () => {
    await api(JE, 'PUT', '/api/office365/ich', { aktiv: true, tenant_id: TENANT, kontakte: false });
    const r = await api(JE, 'POST', '/api/office365/ich/jetzt');
    assert.equal(r.status, 200);
    assert.match(r.body.lauf_fehler ?? r.body.fehler, /RBAC for Applications/);
    assert.match(r.body.fehler, /RBAC for Applications/);
  });

  it('Ausschalten mit Aufräumen entfernt alles, was Uplift angelegt hat', async () => {
    const aus = await api(AP, 'PUT', '/api/office365/ich', { aktiv: false, aufraeumen: true });
    assert.equal(aus.body.aufraeumen, true);
    const r = await api(AP, 'POST', '/api/office365/ich/jetzt');
    assert.equal(r.body.lauf_fehler, null);
    const f = postfaecher.get(AP);
    assert.equal(f.kontakte.size, 0);
    assert.equal(f.termine.size, 0);
    assert.equal(f.ordner.size, 0);
    assert.equal(r.body.aufraeumen, false);
    assert.equal(r.body.kontakte_anzahl, 0);
  });
});
