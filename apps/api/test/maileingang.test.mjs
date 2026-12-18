// Rechnungen und Bestellbestätigungen per Mail: Absender erkennen, Beleg ablegen, Projekt vorschlagen, Rückfrage über die Glocke.
// Ohne ANTHROPIC_API_KEY schlägt Uplift das Projekt über den Namen im Text vor.
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import main from '../dist/main.js';

const url = process.env.DATABASE_URL;
const MS = '00000000-0000-4000-a000-000000000001';
const LENA = '00000000-0000-4000-b000-000000000001';
const JONAS = '00000000-0000-4000-b000-000000000004';
const ADMIN = 'admin@uplift.example';
const JE = 'je@uplift.example';
const n = (x) => Number(x);
const pdf = () => Buffer.from(`%PDF-1.4\n% Mailrechnung ${Math.random()}\n%%EOF\n`, 'latin1').toString('base64');

let app;
let basis;
let projekt;
const belege = [];

async function api(benutzer, methode, pfad, body) {
  const res = await fetch(basis + pfad, {
    method: methode, headers: { 'content-type': 'application/json', 'x-benutzer': benutzer }, body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { json = text; }
  return { status: res.status, body: json };
}
const probe = (body, wer = JE) => api(wer, 'POST', `/api/maileingang/probe?mandant=${MS}`, body);
const glocke = async () => (await api(JE, 'GET', `/api/glocke?mandant=${MS}`)).body;

describe('Rechnungen per Mail und Glocke', { skip: !url && 'DATABASE_URL nicht gesetzt' }, () => {
  before(async () => {
    process.env.AUTH_MODUS = 'dev';
    delete process.env.ANTHROPIC_API_KEY;
    app = await main.erstelleApp();
    await app.listen(0);
    basis = (await app.getUrl()).replace('[::1]', 'localhost');
    projekt = (await api(ADMIN, 'POST', '/api/projekte', { mandant_id: MS, name: 'Ankerprojekt Mailtest', budget: 3000, status: 'laufend', verantwortlich_id: LENA })).body.id;
    await api('lm@uplift.example', 'PUT', `/api/projekte/${projekt}/anteile/${JONAS}`, { betrag: 1000 });
  });

  after(async () => {
    await api(ADMIN, 'DELETE', `/api/projekte/${projekt}`);
    for (const id of belege) await api(ADMIN, 'DELETE', `/api/belege/${id}`);
    await app.close();
  });

  it('Rechnung von Jonas: Beleg im Eingang, Projekt aus dem Text vorgeschlagen, nach Bestätigung auf seinem Anteil', async () => {
    const r = await probe({ betreff: 'WG: Ihre Rechnung 4711', text: 'Material für den Stand, Ankerprojekt', anhang: pdf() });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(r.body.status, 'vorschlag');
    const g = await glocke();
    const e = g.offen.find((x) => x.id === r.body.id);
    assert.equal(e.projekt_id, projekt);
    assert.equal(e.art, 'rechnung');
    assert.ok(e.beleg_id);
    belege.push(e.beleg_id);
    assert.ok(g.projekte.some((p) => p.id === projekt));

    const z = await api(JE, 'POST', `/api/glocke/${e.id}/zuordnen`, { art: 'rechnung', projekt_id: projekt, brutto: 122, mwst_satz: 22, haendler: 'Bauhaus' });
    assert.equal(z.status, 200, JSON.stringify(z.body));
    assert.ok(!z.body.offen.some((x) => x.id === e.id));
    const p = z.body.mein_budget.projekte.find((x) => x.projekt_id === projekt);
    assert.equal(n(p.ausgegeben), 100);
    const beleg = (await api(ADMIN, 'GET', `/api/belege?mandant=${MS}`)).body.belege.find((b) => b.id === e.beleg_id);
    assert.equal(beleg.status, 'zugeordnet');
    assert.equal((await api(JE, 'POST', `/api/glocke/${e.id}/zuordnen`, { art: 'rechnung', projekt_id: projekt, brutto: 1 })).status, 409);
  });

  it('unklar: Rückfrage in der Glocke, Antwort in eigenen Worten, Bestellbestätigung wird Ankündigung', async () => {
    const r = await probe({ betreff: 'Bestellbestätigung Nr. 99', text: 'Vielen Dank für Ihre Bestellung.', anhang: pdf() });
    assert.equal(r.body.status, 'frage');
    let e = (await glocke()).offen.find((x) => x.id === r.body.id);
    assert.match(e.frage, /Wozu gehört/);
    belege.push(e.beleg_id);
    const a = await api(JE, 'POST', `/api/glocke/${e.id}/antwort`, { text: 'Teppich für den Stand vom Ankerprojekt' });
    assert.equal(a.status, 200);
    e = a.body.offen.find((x) => x.id === r.body.id);
    assert.equal(e.status, 'vorschlag');
    assert.equal(e.projekt_id, projekt);
    assert.equal(e.antwort, 'Teppich für den Stand vom Ankerprojekt');
    const z = await api(JE, 'POST', `/api/glocke/${e.id}/zuordnen`, { art: 'bestellung', projekt_id: projekt, brutto: 244, mwst_satz: 22, beschreibung: 'Teppich', zahlweg: 'kreditkarte' });
    assert.equal(z.status, 200, JSON.stringify(z.body));
    const p = z.body.mein_budget.projekte.find((x) => x.projekt_id === projekt);
    assert.equal(n(p.verplant), 200);
    assert.ok(z.body.mein_budget.ankuendigungen.some((x) => x.beschreibung === 'Teppich' && x.zahlweg === 'kreditkarte'));
    const beleg = (await api(ADMIN, 'GET', `/api/belege?mandant=${MS}`)).body.belege.find((b) => b.id === e.beleg_id);
    assert.equal(beleg.status, 'verworfen');
    assert.match(beleg.notiz, /Bestellbestätigung zu A-\d+/);
  });

  it('verwerfen und unbekannte Absender', async () => {
    const r = await probe({ betreff: 'Newsletter', text: 'nichts' });
    assert.equal((await api(JE, 'POST', `/api/glocke/${r.body.id}/verwerfen`)).status, 200);
    assert.ok(!(await glocke()).offen.some((x) => x.id === r.body.id));

    const u = await probe({ von: 'fremd@example.org', betreff: 'Rechnung', text: 'bitte zahlen', anhang: pdf() });
    assert.equal(u.body.status, 'unbekannt');
    const liste = await api(ADMIN, 'GET', `/api/maileingang?mandant=${MS}`);
    assert.equal(liste.status, 200);
    const x = liste.body.mails.find((m) => m.id === u.body.id);
    assert.equal(x.absender, 'fremd@example.org');
    assert.equal(x.anhaenge, 1);
    assert.equal(x.beleg_id, null, 'Anhänge von Unbekannten kommen nicht in den Belegeingang');
    const jonas = await api(JE, 'GET', `/api/maileingang?mandant=${MS}`);
    assert.ok(jonas.status === 403 || !jonas.body.mails.some((m) => m.id === u.body.id));
  });

  it('fremde Einträge in der Glocke sind nicht erreichbar', async () => {
    const r = await probe({ betreff: 'Rechnung Annas', text: 'x' }, 'ap@uplift.example');
    assert.equal((await api(JE, 'POST', `/api/glocke/${r.body.id}/antwort`, { text: 'Ankerprojekt' })).status, 404);
    await api('ap@uplift.example', 'POST', `/api/glocke/${r.body.id}/verwerfen`);
  });

  it('Postfach einstellen nur als Mandantenleiter', async () => {
    assert.equal((await api(JE, 'PUT', `/api/mandanten/${MS}/maileingang`, { postfach: 'belege@example.org' })).status, 403);
    const ok = await api(ADMIN, 'PUT', `/api/mandanten/${MS}/maileingang`, { postfach: 'Belege@Example.org' });
    assert.equal(ok.status, 200);
    assert.equal(ok.body.postfach, 'belege@example.org');
    assert.equal((await api(ADMIN, 'GET', `/api/maileingang?mandant=${MS}`)).body.einstellung.postfach, 'belege@example.org');
    assert.equal((await api(ADMIN, 'DELETE', `/api/mandanten/${MS}/maileingang`)).status, 204);
  });
});
