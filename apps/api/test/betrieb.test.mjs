// Betrieb: Konfigurationsprüfung, Testzugang-Passwort, Sicherheitsköpfe und Auslieferung der Oberfläche.
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import main from '../dist/main.js';
import db from '../dist/db.service.js';

describe('Konfiguration', () => {
  it('verbietet den Testbenutzer-Modus im Betrieb ohne Passwort', () => {
    assert.equal(main.pruefeKonfiguration({ NODE_ENV: 'production', AUTH_MODUS: 'dev' }).length, 1);
    assert.deepEqual(main.pruefeKonfiguration({ NODE_ENV: 'production', AUTH_MODUS: 'dev', TESTZUGANG_PASSWORT: 'x'.repeat(16) }), []);
    assert.deepEqual(main.pruefeKonfiguration({ AUTH_MODUS: 'dev' }), [], 'lokal ohne NODE_ENV erlaubt');
  });

  it('verlangt ein ausreichend langes Passwort', () => {
    assert.match(main.pruefeKonfiguration({ TESTZUGANG_PASSWORT: 'kurz' })[0], /16 Zeichen/);
  });

  it('leitet die Verbindung für crm_app aus der Eigentümer-Verbindung ab', () => {
    const url = db.appVerbindung({ DATABASE_URL_ADMIN: 'postgresql://owner:geheim@db.example:5432/crm?sslmode=require', APP_DB_PASSWORD: 'a/b c' });
    const u = new URL(url);
    assert.equal(u.username, 'crm_app');
    assert.equal(decodeURIComponent(u.password), 'a/b c');
    assert.equal(u.host, 'db.example:5432');
    assert.equal(u.search, '?sslmode=require');
    assert.equal(db.appVerbindung({ DATABASE_URL: 'postgresql://x@y/z', DATABASE_URL_ADMIN: 'postgresql://o@y/z', APP_DB_PASSWORD: 'p' }), 'postgresql://x@y/z');
  });
});

describe('Testzugang und Oberfläche', { skip: !process.env.DATABASE_URL && 'DATABASE_URL nicht gesetzt' }, () => {
  const PW = 'ein-langes-testpasswort';
  let app;
  let basis;

  before(async () => {
    process.env.AUTH_MODUS = 'dev';
    const web = mkdtempSync(join(tmpdir(), 'uplift-web-'));
    mkdirSync(join(web, 'assets'));
    writeFileSync(join(web, 'index.html'), '<!doctype html><title>Uplift CRM</title>');
    writeFileSync(join(web, 'assets', 'app-123.js'), 'console.log(1)');
    app = await main.erstelleApp({ ...process.env, AUTH_MODUS: 'dev', TESTZUGANG_PASSWORT: PW, WEB_DIST: web });
    await app.listen(0);
    basis = (await app.getUrl()).replace('[::1]', 'localhost');
  });
  after(() => app.close());

  const mit = (pw) => ({ authorization: 'Basic ' + Buffer.from('egal:' + pw).toString('base64') });

  it('ohne oder mit falschem Passwort: 401 mit Anmeldeaufforderung', async () => {
    const r = await fetch(basis + '/');
    assert.equal(r.status, 401);
    assert.match(r.headers.get('www-authenticate'), /^Basic /);
    assert.equal((await fetch(basis + '/api/ich', { headers: { ...mit('falsch'), 'x-benutzer': 'ap@uplift.example' } })).status, 401);
  });

  it('Gesundheitsprüfung bleibt für die Plattform offen', async () => {
    assert.equal((await fetch(basis + '/api/gesundheit')).status, 200);
  });

  it('mit Passwort: Oberfläche, Unterseiten und API', async () => {
    const start = await fetch(basis + '/', { headers: mit(PW) });
    assert.equal(start.status, 200);
    assert.match(await start.text(), /Uplift CRM/);
    assert.equal(start.headers.get('x-frame-options'), 'DENY');
    assert.match(start.headers.get('content-security-policy'), /default-src 'self'/);

    const unterseite = await fetch(basis + '/tagebuch', { headers: mit(PW) });
    assert.match(await unterseite.text(), /Uplift CRM/);

    const datei = await fetch(basis + '/assets/app-123.js', { headers: mit(PW) });
    assert.match(datei.headers.get('cache-control'), /immutable/);

    assert.equal((await fetch(basis + '/api/ich', { headers: { ...mit(PW), 'x-benutzer': 'ap@uplift.example' } })).status, 200);
    assert.equal((await fetch(basis + '/api/gibtsnicht', { headers: mit(PW) })).status, 404, 'unbekannte API-Pfade nicht als Seite');
  });
});
