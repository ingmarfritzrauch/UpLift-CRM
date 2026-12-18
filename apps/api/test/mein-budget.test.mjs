// Budgetanteile je Mitarbeiter, Ankündigungen, eigene Ausgaben (mit Kassenbon oder ohne Beleg), Hinweise und Erinnerungen.
//   DATABASE_URL=postgresql://crm_app:...@host/db npm test -w apps/api
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import main from '../dist/main.js';

const url = process.env.DATABASE_URL;
const MS = '00000000-0000-4000-a000-000000000001';
const LENA = '00000000-0000-4000-b000-000000000001';   // Mandantenleiterin MS, Projektleitung
const ANNA = '00000000-0000-4000-b000-000000000003';   // Vertrieb/Marketing MS
const JONAS = '00000000-0000-4000-b000-000000000004';  // Leser MS: nur sein Anteil
const ADMIN = 'admin@uplift.example';
const n = (x) => Number(x);
const vorTagen = (t) => new Date(Date.now() - t * 864e5).toISOString().slice(0, 10);
const png = () => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from(`bon ${Math.random()}`)]);

let app;
let basis;
let projekt;
let anderes;
const belege = [];

async function api(benutzer, methode, pfad, body, typ = 'application/json') {
  const roh = Buffer.isBuffer(body);
  const res = await fetch(basis + pfad, {
    method: methode,
    headers: { 'content-type': typ, 'x-benutzer': benutzer, ...(roh ? { 'x-dateiname': 'bon.png' } : {}) },
    body: body === undefined ? undefined : roh ? body : JSON.stringify(body),
  });
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { json = text; }
  return { status: res.status, body: json };
}

/** Aufgaben eines Benutzers (als dieser Benutzer gelesen, wie im Tagebuch). */
async function aufgaben(benutzer, muster) {
  const c = new pg.Client({ connectionString: url });
  await c.connect();
  try {
    await c.query('begin');
    await c.query("select set_config('app.benutzer_id', $1, true)", [benutzer]);
    const { rows } = await c.query(
      "select titel, erledigt, auftrag_id from app.aktivitaet where zustaendig_id = $1 and typ = 'aufgabe' and titel like $2 and erstellt_am > now() - interval '10 minutes'",
      [benutzer, muster]);
    await c.query('commit');
    return rows;
  } finally { await c.end(); }
}

describe('Mein Budget: Anteile je Mitarbeiter', { skip: !url && 'DATABASE_URL nicht gesetzt' }, () => {
  before(async () => {
    process.env.AUTH_MODUS = 'dev';
    process.env.ERINNERUNGEN = '0';
    delete process.env.ANTHROPIC_API_KEY;
    app = await main.erstelleApp();
    await app.listen(0);
    basis = (await app.getUrl()).replace('[::1]', 'localhost');
    const p = await api(ADMIN, 'POST', '/api/projekte', { mandant_id: MS, name: 'Test Anteile Messe', budget: 10000, status: 'laufend', verantwortlich_id: LENA });
    assert.equal(p.status, 201);
    projekt = p.body.id;
    anderes = (await api(ADMIN, 'POST', '/api/projekte', { mandant_id: MS, name: 'Test Anteile ohne Jonas', budget: 500 })).body.id;
  });

  after(async () => {
    for (const id of [projekt, anderes]) await api(ADMIN, 'DELETE', `/api/projekte/${id}`);
    for (const id of belege) await api(ADMIN, 'DELETE', `/api/belege/${id}`);
    // Hinweise bleiben nach dem Löschen des Projekts als Aufgabe stehen; als Eigentümer aufräumen, wenn möglich.
    const c = new pg.Client({ connectionString: process.env.DATABASE_URL_ADMIN ?? url });
    await c.connect();
    await c.query("delete from app.aktivitaet where zustaendig_id = $1 and titel like 'Budget „Test Anteile%'", [JONAS]).catch(() => undefined);
    await c.end();
    await app.close();
  });

  it('nur die Projektleitung verteilt Anteile', async () => {
    const nein = await api('ap@uplift.example', 'PUT', `/api/projekte/${projekt}/anteile/${JONAS}`, { betrag: 1000 });
    assert.equal(nein.status, 403);
    const ja = await api('lm@uplift.example', 'PUT', `/api/projekte/${projekt}/anteile/${JONAS}`, { betrag: 1000, notiz: 'Standbau' });
    assert.equal(ja.status, 200);
    await api('lm@uplift.example', 'PUT', `/api/projekte/${projekt}/anteile/${ANNA}`, { betrag: 500 });
    const j = ja.body.anteile.find((a) => a.benutzer_id === JONAS);
    assert.deepEqual([j.anteil, j.frei, j.ausgegeben].map(n), [1000, 1000, 0]);
  });

  it('das Marketing kündigt eine Ausgabe für Jonas an: sofort verplant, Beleg bis in einer Woche', async () => {
    const r = await api('ap@uplift.example', 'POST', `/api/projekte/${projekt}/kosten`, {
      typ: 'auftrag', beschreibung: 'Baumarkt Standbau', betrag: 300, zahlweg: 'auslage', inhaber_id: JONAS, lieferant_name: 'OBI',
    });
    assert.equal(r.status, 201);
    const k = r.body.kosten.find((x) => x.beschreibung === 'Baumarkt Standbau');
    assert.equal(k.inhaber, 'Jonas Egger');
    assert.equal(k.status, 'freigegeben');
    assert.equal(k.erwartet, vorTagen(-7));

    const m = await api('je@uplift.example', 'GET', `/api/mein-budget?mandant=${MS}`);
    assert.equal(m.status, 200);
    const p = m.body.projekte.find((x) => x.projekt_id === projekt);
    assert.deepEqual([p.anteil, p.verplant, p.ausgegeben, p.frei].map(n), [1000, 300, 0, 700]);
    assert.equal(p.ampel, 'gruen');
    assert.equal(p.prozent, 30);
    assert.equal(m.body.ankuendigungen.length, 1);
  });

  it('Jonas (nur Leser) erfasst eine Ausgabe ohne Beleg: brutto rein, netto zählt', async () => {
    const r = await api('je@uplift.example', 'POST', '/api/mein-budget/ausgabe', {
      projekt_id: projekt, brutto: 122, mwst_satz: 22, haendler: 'Tankstelle', beschreibung: 'Diesel Transporter',
    });
    assert.equal(r.status, 201);
    const a = r.body.ausgaben.find((x) => x.beschreibung === 'Diesel Transporter');
    assert.equal(n(a.betrag), 100);
    assert.equal(a.ohne_beleg, true);
    assert.equal(n(r.body.projekte.find((x) => x.projekt_id === projekt).ausgegeben), 100);
  });

  it('Kassenbon fotografieren ersetzt die Ankündigung', async () => {
    const bon = await api('je@uplift.example', 'POST', `/api/mein-budget/bon?mandant=${MS}`, png(), 'image/png');
    assert.equal(bon.status, 201, JSON.stringify(bon.body));
    belege.push(bon.body.beleg_id);
    assert.equal(bon.body.vorschlag, null, 'ohne ANTHROPIC_API_KEY trägt man selbst ein');
    const ank = (await api('je@uplift.example', 'GET', `/api/mein-budget?mandant=${MS}`)).body.ankuendigungen[0];
    const r = await api('je@uplift.example', 'POST', '/api/mein-budget/ausgabe', {
      projekt_id: projekt, brutto: 244, mwst_satz: 22, haendler: 'OBI', beschreibung: 'Schrauben, Leim', beleg_id: bon.body.beleg_id, auftrag_id: ank.id,
    });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    const p = r.body.projekte.find((x) => x.projekt_id === projekt);
    assert.deepEqual([p.verplant, p.ausgegeben, p.frei].map(n), [0, 300, 700]);
    assert.equal(r.body.ankuendigungen.length, 0);
    const beleg = (await api(ADMIN, 'GET', `/api/belege?mandant=${MS}`)).body.belege.find((b) => b.id === bon.body.beleg_id);
    assert.equal(beleg.status, 'zugeordnet');
    assert.equal(beleg.zugeordnet_projekt, 'Test Anteile Messe');
    const nochmal = await api('je@uplift.example', 'POST', '/api/mein-budget/ausgabe', { projekt_id: projekt, brutto: 10, beleg_id: bon.body.beleg_id });
    assert.equal(nochmal.status, 400);
  });

  it('über der Freigabegrenze wird die Ankündigung beantragt und zählt noch nicht', async () => {
    const r = await api('je@uplift.example', 'POST', '/api/mein-budget/ankuendigung', { projekt_id: projekt, betrag: 600, beschreibung: 'Zelt' });
    assert.equal(r.status, 201);
    const p = r.body.projekte.find((x) => x.projekt_id === projekt);
    assert.deepEqual([p.beantragt, p.verplant].map(n), [600, 0]);
    assert.equal(r.body.ankuendigungen.find((a) => a.beschreibung === 'Zelt').status, 'beantragt');
  });

  it('ab 80 % bekommt Jonas einmal einen Hinweis als Aufgabe', async () => {
    let r = await api('je@uplift.example', 'POST', '/api/mein-budget/ankuendigung', { projekt_id: projekt, betrag: 490, beschreibung: 'Teppich' });
    assert.equal(r.body.projekte.find((x) => x.projekt_id === projekt).ampel, 'gruen');
    assert.equal((await aufgaben(JONAS, 'Budget „Test Anteile Messe“%')).length, 0);
    r = await api('je@uplift.example', 'POST', '/api/mein-budget/ankuendigung', { projekt_id: projekt, betrag: 20, beschreibung: 'Klebeband' });
    const p = r.body.projekte.find((x) => x.projekt_id === projekt);
    assert.equal(p.ampel, 'gelb');
    assert.equal(p.prozent, 81);
    assert.ok(r.body.hinweise.includes(projekt));
    const h = await aufgaben(JONAS, 'Budget „Test Anteile Messe“%');
    assert.equal(h.length, 1);
    assert.match(h[0].titel, /81 %/);
    await api('je@uplift.example', 'POST', '/api/mein-budget/ankuendigung', { projekt_id: projekt, betrag: 10, beschreibung: 'Kabel' });
    assert.equal((await aufgaben(JONAS, 'Budget „Test Anteile Messe“%')).length, 1, 'nur einmal');
  });

  it('eine Woche nach der Ankündigung ohne Beleg kommt die Erinnerung, mit dem Beleg ist sie erledigt', async () => {
    const r = await api('je@uplift.example', 'POST', '/api/mein-budget/ankuendigung', {
      projekt_id: projekt, betrag: 50, beschreibung: 'Farbe', datum: vorTagen(8),
    });
    const ank = r.body.ankuendigungen.find((a) => a.beschreibung === 'Farbe');
    const m = await api('je@uplift.example', 'GET', `/api/mein-budget?mandant=${MS}`);
    assert.equal(m.body.ankuendigungen.find((a) => a.id === ank.id).beleg_fehlt, true);
    let e = await aufgaben(JONAS, 'Beleg fehlt: Farbe%');
    assert.equal(e.length, 1);
    assert.equal(e[0].erledigt, false);
    await api('je@uplift.example', 'GET', `/api/mein-budget?mandant=${MS}`);
    assert.equal((await aufgaben(JONAS, 'Beleg fehlt: Farbe%')).length, 1, 'nur einmal');
    const a = await api('je@uplift.example', 'POST', '/api/mein-budget/ausgabe', { projekt_id: projekt, brutto: 48.8, mwst_satz: 22, auftrag_id: ank.id });
    assert.equal(a.status, 201);
    e = await aufgaben(JONAS, 'Beleg fehlt: Farbe%');
    assert.equal(e[0].erledigt, true);
  });

  it('Ankündigung stornieren gibt den Betrag frei', async () => {
    const m = await api('je@uplift.example', 'GET', `/api/mein-budget?mandant=${MS}`);
    const t = m.body.ankuendigungen.find((a) => a.beschreibung === 'Teppich');
    const vorher = n(m.body.projekte.find((x) => x.projekt_id === projekt).frei);
    const s = await api('je@uplift.example', 'POST', `/api/mein-budget/ankuendigung/${t.id}/storno`);
    assert.equal(s.status, 200);
    assert.equal(n(s.body.projekte.find((x) => x.projekt_id === projekt).frei), vorher + 490);
    assert.equal((await api('je@uplift.example', 'POST', `/api/mein-budget/ankuendigung/${t.id}/storno`)).status, 409);
  });

  it('ohne Anteil keine eigenen Ausgaben; fremde Ankündigungen nicht nutzbar', async () => {
    const r = await api('je@uplift.example', 'POST', '/api/mein-budget/ausgabe', { projekt_id: anderes, brutto: 10 });
    assert.equal(r.status, 403);
    const b = await api('je@uplift.example', 'POST', `/api/projekte/${projekt}/kosten`, { typ: 'rechnung', betrag: 10 });
    assert.equal(b.status, 403, 'als Leser nur über Mein Budget');
    const fremd = await api('ap@uplift.example', 'POST', `/api/projekte/${projekt}/kosten`, { typ: 'auftrag', beschreibung: 'Annas Einkauf', betrag: 40, inhaber_id: ANNA });
    const id = fremd.body.kosten.find((k) => k.beschreibung === 'Annas Einkauf').id;
    const x = await api('je@uplift.example', 'POST', '/api/mein-budget/ausgabe', { projekt_id: projekt, brutto: 40, auftrag_id: id });
    assert.equal(x.status, 400);
  });

  it('die Projektkarte zeigt den Stand je Mitarbeiter', async () => {
    const d = await api('lm@uplift.example', 'GET', `/api/projekte/${projekt}`);
    const j = d.body.anteile.find((a) => a.benutzer_id === JONAS);
    const a = d.body.anteile.find((x) => x.benutzer_id === ANNA);
    assert.equal(n(j.anteil), 1000);
    assert.equal(j.ohne_beleg, 2);
    assert.deepEqual([a.anteil, a.verplant].map(n), [500, 40]);
  });
});
