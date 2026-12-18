// Anmeldung mit eigenem Konto: Einladungslink, E-Mail + Passwort, Sitzung, Konten verwalten, Microsoft 365 (gegen einen
// nachgebauten Microsoft-Server). Der angelegte Testbenutzer wird am Ende über DATABASE_URL_ADMIN wieder gelöscht.
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import pg from 'pg';
import main from '../dist/main.js';
import anmeldung from '../dist/anmeldung.controller.js';

const url = process.env.DATABASE_URL;
const MS = '00000000-0000-4000-a000-000000000001';
const ADMIN = 'admin@uplift.example';
const TENANT = '11111111-2222-4333-8444-555555555555';
const FREMD = '99999999-2222-4333-8444-555555555555';
const EMAIL = `anmeldung-${Date.now()}@uplift.example`;
const PW = 'ein-sicheres-passwort-1';

let app;
let basis;
let ms;
let msBasis;
let msAntwort = () => ({});
let neuId;

const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const idToken = (a) => `${b64({ alg: 'RS256' })}.${b64(a)}.signatur`;

async function api(methode, pfad, { als, cookie, body, kopf } = {}) {
  const res = await fetch(basis + pfad, {
    method: methode,
    redirect: 'manual',
    headers: { 'content-type': 'application/json', ...(als ? { 'x-benutzer': als } : {}), ...(cookie ? { cookie } : {}), ...kopf },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let daten = null;
  try { daten = text ? JSON.parse(text) : null; } catch { daten = text; }
  const gesetzt = res.headers.getSetCookie().map((c) => c.split(';')[0]);
  return { status: res.status, body: daten, cookie: gesetzt.find((c) => c.startsWith('upl_sitzung=') && c !== 'upl_sitzung='), alle: gesetzt, location: res.headers.get('location') };
}

describe('Konfiguration der Anmeldung', () => {
  it('erlaubt nur gültige Tenants und verlangt im Betrieb eine öffentliche Adresse', () => {
    assert.deepEqual(anmeldung.msTenants({ MS_ANMELDUNG_TENANTS: `${TENANT}, kein-tenant;${FREMD.toUpperCase()}` }), [TENANT, FREMD]);
    assert.equal(anmeldung.msAnmeldungBereit({ MS_CLIENT_ID: 'a', MS_CLIENT_SECRET: 'b' }), false);
    assert.equal(anmeldung.msAnmeldungBereit({ MS_CLIENT_ID: 'a', MS_CLIENT_SECRET: 'b', MS_ANMELDUNG_TENANTS: TENANT }), true);
    assert.equal(main.pruefeKonfiguration({ NODE_ENV: 'production', MS_ANMELDUNG_TENANTS: TENANT }).length, 1);
    assert.deepEqual(main.pruefeKonfiguration({ NODE_ENV: 'production', MS_ANMELDUNG_TENANTS: TENANT, OEFFENTLICHE_ADRESSE: 'https://uplift.example.com' }), []);
    assert.equal(main.pruefeKonfiguration({ OEFFENTLICHE_ADRESSE: 'https://x.example.com/pfad' }).length, 1);
  });

  it('prüft das ID-Token von Microsoft', () => {
    const env = { MS_CLIENT_ID: 'app', MS_ANMELDUNG_TENANTS: TENANT };
    const gut = { aud: 'app', tid: TENANT, iss: `https://login.microsoftonline.com/${TENANT}/v2.0`, nonce: 'n', exp: Date.now() / 1000 + 600, oid: 'o1', preferred_username: 'x@y.example' };
    assert.deepEqual(anmeldung.idTokenPruefen(idToken(gut), 'n', env), { tid: TENANT, oid: 'o1', email: 'x@y.example' });
    assert.throws(() => anmeldung.idTokenPruefen(idToken({ ...gut, aud: 'andere' }), 'n', env), /andere Anwendung/);
    assert.throws(() => anmeldung.idTokenPruefen(idToken({ ...gut, tid: FREMD, iss: `https://login.microsoftonline.com/${FREMD}/v2.0` }), 'n', env), /nicht freigeschaltet/);
    assert.throws(() => anmeldung.idTokenPruefen(idToken({ ...gut, iss: 'https://boese.example/v2.0' }), 'n', env), /Aussteller/);
    assert.throws(() => anmeldung.idTokenPruefen(idToken(gut), 'falsch', env), /passt nicht/);
    assert.throws(() => anmeldung.idTokenPruefen(idToken({ ...gut, exp: 1 }), 'n', env), /abgelaufen/);
  });
});

describe('Anmeldung mit eigenem Konto', { skip: !url && 'DATABASE_URL nicht gesetzt' }, () => {
  before(async () => {
    ms = createServer((req, res) => {
      let roh = '';
      req.on('data', (c) => { roh += c; });
      req.on('end', () => {
        const u = new URL(req.url, msBasis);
        if (req.method === 'POST' && u.pathname.endsWith('/oauth2/v2.0/token')) {
          const p = new URLSearchParams(roh);
          const { status = 200, json } = msAntwort(p);
          res.writeHead(status, { 'content-type': 'application/json' });
          return res.end(JSON.stringify(json));
        }
        res.writeHead(404); res.end();
      });
    });
    await new Promise((r) => ms.listen(0, '127.0.0.1', r));
    msBasis = `http://127.0.0.1:${ms.address().port}`;
    process.env.AUTH_MODUS = 'dev';
    app = await main.erstelleApp();
    await app.listen(0);
    basis = (await app.getUrl()).replace('[::1]', 'localhost');
  });

  after(async () => {
    process.env.AUTH_MODUS = 'dev';
    for (const k of ['MS_CLIENT_ID', 'MS_CLIENT_SECRET', 'MS_LOGIN_URL', 'MS_ANMELDUNG_TENANTS']) delete process.env[k];
    await app.close();
    ms.close();
    if (process.env.DATABASE_URL_ADMIN && neuId) {
      const c = new pg.Client({ connectionString: process.env.DATABASE_URL_ADMIN });
      await c.connect();
      await c.query('delete from app.benutzer where id = $1', [neuId]);
      await c.end();
    }
  });

  let link;
  let sitzung;

  it('zeigt, was die Anmeldeseite anbietet', async () => {
    const r = await api('GET', '/api/anmeldung');
    assert.deepEqual(r.body, { testbenutzer: true, microsoft: false, passwort_min: 12 });
  });

  it('Konten verwalten dürfen nur Administratoren', async () => {
    assert.equal((await api('GET', `/api/mandanten/${MS}/konten`, { als: 'lm@uplift.example' })).status, 403);
    const r = await api('GET', `/api/mandanten/${MS}/konten`, { als: ADMIN });
    assert.equal(r.status, 200);
    assert.ok(r.body.konten.some((k) => k.email === 'ap@uplift.example' && k.rolle === 'vertrieb' && k.passwort === false));
  });

  it('Administrator legt einen Benutzer an und erzeugt einen Einladungslink', async () => {
    assert.equal((await api('POST', `/api/mandanten/${MS}/konten`, { als: ADMIN, body: { email: 'kaputt', rolle: 'vertrieb', name: 'X' } })).status, 400);
    const r = await api('POST', `/api/mandanten/${MS}/konten`, { als: ADMIN, body: { name: 'Erika Anmeldung', email: EMAIL, kuerzel: 'ea', rolle: 'vertrieb' } });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    neuId = r.body.id;
    assert.equal((await api('POST', `/api/mandanten/${MS}/konten`, { als: ADMIN, body: { email: EMAIL.toUpperCase(), rolle: 'leser' } })).status, 409);
    const e = await api('POST', `/api/mandanten/${MS}/konten/${neuId}/einladung`, { als: ADMIN });
    assert.equal(e.status, 201);
    assert.match(e.body.link, /\/#einladung=[A-Za-z0-9_-]{40,}$/);
    link = e.body.link.split('#einladung=')[1];
    const liste = (await api('GET', `/api/mandanten/${MS}/konten`, { als: ADMIN })).body.konten;
    const k = liste.find((x) => x.id === neuId);
    assert.equal(k.kuerzel, 'EA');
    assert.ok(k.einladung_bis);
    assert.equal(k.verwalten, true);
  });

  it('Einladung einlösen setzt das Passwort und meldet an; der Link gilt nur einmal', async () => {
    const info = await api('GET', `/api/anmeldung/einladung/${link}`);
    assert.deepEqual(info.body, { name: 'Erika Anmeldung', email: EMAIL, passwort_min: 12 });
    assert.equal((await api('POST', `/api/anmeldung/einladung/${link}`, { body: { passwort: 'zu-kurz' } })).status, 400);
    const r = await api('POST', `/api/anmeldung/einladung/${link}`, { body: { passwort: PW } });
    assert.equal(r.status, 200);
    assert.ok(r.cookie);
    const ich = await api('GET', '/api/ich', { cookie: r.cookie });
    assert.equal(ich.status, 200);
    assert.equal(ich.body.email, EMAIL);
    assert.equal((await api('POST', `/api/anmeldung/einladung/${link}`, { body: { passwort: PW } })).status, 404);
  });

  it('Anmeldung mit E-Mail und Passwort, Abmeldung beendet die Sitzung', async () => {
    assert.equal((await api('POST', '/api/anmeldung/passwort', { body: { email: EMAIL, passwort: 'falsch-falsch-falsch' } })).status, 401);
    assert.equal((await api('POST', '/api/anmeldung/passwort', { body: { email: 'niemand@uplift.example', passwort: PW } })).status, 401);
    const r = await api('POST', '/api/anmeldung/passwort', { body: { email: EMAIL.toUpperCase(), passwort: PW } });
    assert.equal(r.status, 200);
    sitzung = r.cookie;
    assert.equal((await api('GET', '/api/ich', { cookie: sitzung })).body.name, 'Erika Anmeldung');
    const zugang = await api('GET', '/api/ich/zugang', { cookie: sitzung });
    assert.equal(zugang.body.passwort, true);
    assert.equal(zugang.body.testbenutzer, false);
    const zweite = (await api('POST', '/api/anmeldung/passwort', { body: { email: EMAIL, passwort: PW } })).cookie;
    assert.equal((await api('POST', '/api/anmeldung/abmelden', { cookie: zweite })).status, 204);
    assert.equal((await api('GET', '/api/ich', { cookie: zweite })).status, 401);
    assert.equal((await api('GET', '/api/ich', { cookie: sitzung })).status, 200, 'andere Sitzung bleibt');
  });

  it('weist schreibende Anfragen fremder Websites ab', async () => {
    const r = await api('PUT', '/api/ich/reiter/firma', { cookie: sitzung, body: { reihenfolge: [] }, kopf: { 'sec-fetch-site': 'cross-site' } });
    assert.equal(r.status, 403);
    const o = await api('PUT', '/api/ich/reiter/firma', { cookie: sitzung, body: { reihenfolge: [] }, kopf: { origin: 'https://boese.example' } });
    assert.equal(o.status, 403);
    assert.equal((await api('PUT', '/api/ich/reiter/firma', { cookie: sitzung, body: { reihenfolge: [] } })).status, 200);
  });

  it('Passwort ändern verlangt das alte und beendet andere Sitzungen', async () => {
    const andere = (await api('POST', '/api/anmeldung/passwort', { body: { email: EMAIL, passwort: PW } })).cookie;
    assert.equal((await api('PUT', '/api/ich/zugang/passwort', { cookie: sitzung, body: { alt: 'falsch', neu: PW + 'x' } })).status, 400);
    assert.equal((await api('PUT', '/api/ich/zugang/passwort', { als: ADMIN, body: { neu: PW + 'x' } })).status, 403, 'nicht als Testbenutzer');
    assert.equal((await api('PUT', '/api/ich/zugang/passwort', { cookie: sitzung, body: { alt: PW, neu: PW + 'x' } })).status, 204);
    assert.equal((await api('GET', '/api/ich', { cookie: andere })).status, 401);
    assert.equal((await api('GET', '/api/ich', { cookie: sitzung })).status, 200);
    assert.equal((await api('POST', '/api/anmeldung/passwort', { body: { email: EMAIL, passwort: PW } })).status, 401);
    assert.equal((await api('POST', '/api/anmeldung/passwort', { body: { email: EMAIL, passwort: PW + 'x' } })).status, 200);
  });

  it('ohne Testbenutzer-Modus zählt der Kopf X-Benutzer nicht', async () => {
    process.env.AUTH_MODUS = '';
    try {
      assert.equal((await api('GET', '/api/ich', { als: ADMIN })).status, 401);
      assert.equal((await api('GET', '/api/anmeldung')).body.testbenutzer, false);
      assert.equal((await api('GET', '/api/ich', { cookie: sitzung })).status, 200);
    } finally { process.env.AUTH_MODUS = 'dev'; }
  });

  it('Rollen: der letzte Administrator bleibt', async () => {
    const admin = (await api('GET', `/api/mandanten/${MS}/konten`, { als: ADMIN })).body.konten.find((k) => k.email === ADMIN);
    const r = await api('PUT', `/api/mandanten/${MS}/konten/${admin.id}/rolle`, { als: ADMIN, body: { rolle: 'vertrieb' } });
    assert.equal(r.status, 400);
    assert.match(r.body.message, /mindestens einen Administrator/);
    assert.equal((await api('PUT', `/api/mandanten/${MS}/konten/${neuId}/rolle`, { als: ADMIN, body: { rolle: 'leser' } })).status, 204);
    assert.equal((await api('GET', '/api/ich', { cookie: sitzung })).body.mandanten.find((m) => m.id === MS).rolle, 'leser');
  });

  it('Anmeldung mit Microsoft 365 verknüpft über die E-Mail-Adresse und danach über die Objekt-ID', async () => {
    Object.assign(process.env, { MS_CLIENT_ID: 'uplift-test', MS_CLIENT_SECRET: 'geheim', MS_LOGIN_URL: msBasis, MS_ANMELDUNG_TENANTS: TENANT });
    assert.equal((await api('GET', '/api/anmeldung')).body.microsoft, true);

    async function durchlauf(anspruch) {
      const los = await api('GET', '/api/anmeldung/microsoft');
      assert.equal(los.status, 302);
      const ziel = new URL(los.location);
      assert.equal(ziel.origin + ziel.pathname, `${msBasis}/${TENANT}/oauth2/v2.0/authorize`);
      assert.equal(ziel.searchParams.get('code_challenge_method'), 'S256');
      const state = ziel.searchParams.get('state');
      const nonce = ziel.searchParams.get('nonce');
      const msCookie = los.alle.find((c) => c.startsWith('upl_ms='));
      msAntwort = (p) => {
        assert.equal(p.get('code'), 'code-123');
        assert.equal(p.get('client_secret'), 'geheim');
        assert.ok(p.get('code_verifier'));
        return { json: { id_token: idToken({ aud: 'uplift-test', tid: TENANT, iss: `${msBasis}/${TENANT}/v2.0`, nonce, exp: Date.now() / 1000 + 600, ...anspruch }) } };
      };
      return api('GET', `/api/anmeldung/microsoft/zurueck?code=code-123&state=${state}`, { cookie: msCookie });
    }

    const ohneState = await api('GET', '/api/anmeldung/microsoft/zurueck?code=x&state=y');
    assert.match(decodeURIComponent(ohneState.location), /anmeldefehler=Die Anmeldung ist abgelaufen/);

    const unbekannt = await durchlauf({ oid: 'oid-fremd', email: 'fremd@uplift.example' });
    assert.match(decodeURIComponent(unbekannt.location), /kein Konto/);
    assert.equal(unbekannt.cookie, undefined);

    const erst = await durchlauf({ oid: 'oid-erika', preferred_username: EMAIL.toUpperCase() });
    assert.equal(erst.location, '/');
    assert.equal((await api('GET', '/api/ich', { cookie: erst.cookie })).body.email, EMAIL);

    // Danach zählt die Objekt-ID, auch wenn die E-Mail-Adresse bei Microsoft anders lautet.
    const wieder = await durchlauf({ oid: 'oid-erika', email: 'umbenannt@uplift.example' });
    assert.equal((await api('GET', '/api/ich', { cookie: wieder.cookie })).body.email, EMAIL);

    // Ein zweites Microsoft-Konto mit derselben E-Mail-Adresse übernimmt den Benutzer nicht.
    const zweites = await durchlauf({ oid: 'oid-anderes', email: EMAIL });
    assert.match(decodeURIComponent(zweites.location), /kein Konto/);

    const k = (await api('GET', `/api/mandanten/${MS}/konten`, { als: ADMIN })).body.konten.find((x) => x.id === neuId);
    assert.equal(k.microsoft, true);
    assert.equal(k.zuletzt_art, 'microsoft');
  });

  it('Sperren löscht Passwort und Microsoft-Verknüpfung und beendet alle Sitzungen', async () => {
    assert.equal((await api('POST', `/api/mandanten/${MS}/konten/${neuId}/zuruecksetzen`, { als: 'lm@uplift.example' })).status, 403);
    assert.equal((await api('POST', `/api/mandanten/${MS}/konten/${neuId}/zuruecksetzen`, { als: ADMIN })).status, 204);
    assert.equal((await api('GET', '/api/ich', { cookie: sitzung })).status, 401);
    assert.equal((await api('POST', '/api/anmeldung/passwort', { body: { email: EMAIL, passwort: PW + 'x' } })).status, 401);
    const k = (await api('GET', `/api/mandanten/${MS}/konten`, { als: ADMIN })).body.konten.find((x) => x.id === neuId);
    assert.deepEqual([k.passwort, k.microsoft], [false, false]);
  });

  it('E-Mail-Domain bestimmt den Start-Mandanten', async () => {
    const AR = '00000000-0000-4000-a000-000000000002';
    assert.equal((await api('PUT', `/api/mandanten/${MS}/konten/domains`, { als: 'lm@uplift.example', body: { domains: ['uplift.example'] } })).status, 403);
    assert.equal((await api('PUT', `/api/mandanten/${MS}/konten/domains`, { als: ADMIN, body: { domains: ['kein domain'] } })).status, 400);
    try {
      assert.equal((await api('GET', '/api/ich', { als: 'mst@uplift.example' })).body.start_mandant, null);
      const r = await api('PUT', `/api/mandanten/${AR}/konten/domains`, { als: ADMIN, body: { domains: ['@Uplift.example', 'rauch.example'] } });
      assert.deepEqual(r.body.domains, ['rauch.example', 'uplift.example']);
      assert.equal((await api('GET', '/api/ich', { als: 'mst@uplift.example' })).body.start_mandant, AR);
      assert.equal((await api('GET', '/api/ich', { als: 'ap@uplift.example' })).body.start_mandant, null, 'nicht Mitglied in AR');
      await api('PUT', `/api/mandanten/${MS}/konten/domains`, { als: ADMIN, body: { domains: ['uplift.example'] } });
      // Lena ist in MS Mandantenleiterin und in AR Leserin: die höhere Rolle gewinnt.
      assert.equal((await api('GET', '/api/ich', { als: 'lm@uplift.example' })).body.start_mandant, MS);
      assert.deepEqual((await api('GET', `/api/mandanten/${AR}/konten`, { als: ADMIN })).body.domains, ['rauch.example', 'uplift.example']);
    } finally {
      await api('PUT', `/api/mandanten/${MS}/konten/domains`, { als: ADMIN, body: { domains: [] } });
      await api('PUT', `/api/mandanten/${AR}/konten/domains`, { als: ADMIN, body: { domains: [] } });
    }
  });

  it('nach 5 Fehlversuchen ist das Konto 15 Minuten gesperrt', async () => {
    const e = await api('POST', `/api/mandanten/${MS}/konten/${neuId}/einladung`, { als: ADMIN });
    await api('POST', `/api/anmeldung/einladung/${e.body.link.split('#einladung=')[1]}`, { body: { passwort: PW } });
    for (let i = 0; i < 5; i++) assert.equal((await api('POST', '/api/anmeldung/passwort', { body: { email: EMAIL, passwort: 'falsch-' + i } })).status, 401);
    assert.equal((await api('POST', '/api/anmeldung/passwort', { body: { email: EMAIL, passwort: PW } })).status, 429);
  });
});
