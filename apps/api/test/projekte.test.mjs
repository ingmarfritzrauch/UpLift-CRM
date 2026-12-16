// Projekte mit Kosten und Marketing-Budgets über HTTP.
//   DATABASE_URL=postgresql://crm_app:...@host/db npm test -w apps/api
// Beispieldaten: db/seed/003_projekte.sql. Angelegtes wird am Ende wieder gelöscht.
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import main from '../dist/main.js';

const url = process.env.DATABASE_URL;
const MS = '00000000-0000-4000-a000-000000000001';
const MESSEN_MS = '00000000-0000-4000-f100-000000000001';
const KOELN = '00000000-0000-4000-f200-000000000001';
const SOCIAL = '00000000-0000-4000-f200-000000000003';
const STUTTGART = '00000000-0000-4000-f200-000000000004';
const AUFTRAG_STANDBAU = '00000000-0000-4000-f300-000000000001';
const ANNA = '00000000-0000-4000-b000-000000000003';
const JAHR = new Date().getFullYear();
const n = (x) => Number(x);

let app;
let basis;
const aufraeumen = [];

async function api(benutzer, methode, pfad, body) {
  const res = await fetch(basis + pfad, {
    method: methode,
    headers: { 'content-type': 'application/json', ...(benutzer ? { 'x-benutzer': benutzer } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

describe('Projekte und Marketing-Budgets', { skip: !url && 'DATABASE_URL nicht gesetzt' }, () => {
  before(async () => {
    process.env.AUTH_MODUS = 'dev';
    app = await main.erstelleApp();
    await app.listen(0);
    basis = (await app.getUrl()).replace('[::1]', 'localhost');
  });

  after(async () => {
    for (const pfad of aufraeumen.reverse()) await api('admin@uplift.example', 'DELETE', pfad);
    await app.close();
  });

  it('Projektliste mit Ist, offenen Aufträgen, geplant und Prognose', async () => {
    const r = await api('ap@uplift.example', 'GET', `/api/projekte?mandant=${MS}`);
    assert.equal(r.status, 200);
    assert.equal(r.body.length, 3);
    const k = r.body.find((p) => p.id === KOELN);
    // Ist: 12.000 + 8.400; offen: (24.000 − 12.000) + 6.500; geplant 3.500
    assert.deepEqual([k.ist, k.offen, k.geplant, k.prognose, k.frei].map(n), [20400, 18500, 3500, 42400, -400]);
    assert.equal(k.marketing_budget, 'Messen');
  });

  it('Mandantentrennung: AR sieht keine MS-Projekte', async () => {
    assert.equal((await api('mst@uplift.example', 'GET', `/api/projekte/${KOELN}`)).status, 404);
    const r = await api('mst@uplift.example', 'GET', `/api/projekte?mandant=${MS}`);
    assert.deepEqual(r.body, []);
  });

  it('Projektkarte liefert Rechnungen, Aufträge mit abgerechnetem Betrag und Plan', async () => {
    const r = await api('ap@uplift.example', 'GET', `/api/projekte/${KOELN}`);
    assert.equal(r.status, 200);
    const auftrag = r.body.kosten.find((k) => k.id === AUFTRAG_STANDBAU);
    assert.equal(n(auftrag.abgerechnet), 12000);
    assert.equal(r.body.kosten.filter((k) => k.typ === 'rechnung').length, 2);
    assert.equal(r.body.kosten.filter((k) => k.typ === 'plan').length, 1);
  });

  it('Vertrieb legt Projekt an, gibt Auftrag frei und erfasst Rechnung dazu', async () => {
    const p = await api('ap@uplift.example', 'POST', '/api/projekte', {
      mandant_id: MS, name: 'Testprojekt Kosten', budget: 10000, marketing_budget_id: MESSEN_MS, status: 'laufend',
      verantwortlich_id: ANNA, // als Projektleitung gibt sie auch über der Freigabegrenze selbst frei
    });
    assert.equal(p.status, 201);
    aufraeumen.push(`/api/projekte/${p.body.id}`);

    const a = await api('ap@uplift.example', 'POST', `/api/projekte/${p.body.id}/kosten`, {
      typ: 'auftrag', beschreibung: 'Druck Flyer', betrag: '3000,50', lieferant_name: 'Druckerei Test',
    });
    assert.equal(a.status, 201);
    const auftrag = a.body.kosten.find((k) => k.typ === 'auftrag');
    assert.equal(auftrag.status, 'freigegeben');
    assert.equal(n(a.body.offen), 3000.5);

    const r = await api('ap@uplift.example', 'POST', `/api/projekte/${p.body.id}/kosten`, {
      typ: 'rechnung', beschreibung: 'Flyer Teil 1', betrag: 1000, rechnungsnr: 'T-1', auftrag_id: auftrag.id,
    });
    assert.equal(r.status, 201);
    assert.deepEqual([r.body.ist, r.body.offen, r.body.frei].map(n), [1000, 2000.5, 6999.5]);

    // Abgeschlossener Auftrag: Rest verfällt
    const z = await api('ap@uplift.example', 'PATCH', `/api/projektkosten/${auftrag.id}`, { status: 'abgeschlossen' });
    assert.equal(z.status, 200);
    assert.deepEqual([z.body.ist, z.body.offen].map(n), [1000, 0]);
  });

  it('Rechnung kann keinen Auftrag eines anderen Projekts abrechnen', async () => {
    const r = await api('lm@uplift.example', 'POST', `/api/projekte/${SOCIAL}/kosten`, {
      typ: 'rechnung', betrag: 100, auftrag_id: AUFTRAG_STANDBAU,
    });
    assert.equal(r.status, 400);
  });

  it('Leser darf keine Kosten erfassen, ungültige Beträge werden abgelehnt', async () => {
    assert.equal((await api('je@uplift.example', 'POST', `/api/projekte/${KOELN}/kosten`, { typ: 'plan', betrag: 10 })).status, 403);
    assert.equal((await api('ap@uplift.example', 'POST', `/api/projekte/${KOELN}/kosten`, { typ: 'plan', betrag: -5 })).status, 400);
    assert.equal((await api('ap@uplift.example', 'POST', `/api/projekte/${KOELN}/kosten`, { typ: 'plan', betrag: 0 })).status, 400);
    assert.equal((await api('ap@uplift.example', 'POST', `/api/projekte/${KOELN}/kosten`, { typ: 'gutschrift', betrag: 5 })).status, 400);
  });

  it('Marketing-Übersicht summiert Ist und offene Aufträge je Budget', async () => {
    const r = await api('lm@uplift.example', 'GET', `/api/marketing?mandant=${MS}&jahr=${JAHR}`);
    assert.equal(r.status, 200);
    assert.equal(r.body.rechte.vergeben, true);
    const messen = r.body.budgets.find((b) => b.id === MESSEN_MS);
    assert.ok(messen);
    // Köln: Ist 20.400 + offen 18.500; Bozen: nur geplant 5.000
    assert.ok(n(messen.ausgaben) >= 38900);
    assert.equal(n(messen.verfuegbar), n(messen.budget) - n(messen.ausgaben));
    assert.equal(r.body.summe.budget, 100000);
    assert.ok(r.body.jahre.includes(JAHR));
  });

  it('Budgets vergeben nur Mandantenleiter und Administratoren', async () => {
    const neu = { mandant_id: MS, jahr: JAHR, name: 'Testbudget', betrag: 5000 };
    assert.equal((await api('ap@uplift.example', 'POST', '/api/marketing-budgets', neu)).status, 403);
    assert.equal((await api('mst@uplift.example', 'POST', '/api/marketing-budgets', neu)).status, 403);
    const r = await api('lm@uplift.example', 'POST', '/api/marketing-budgets', neu);
    assert.equal(r.status, 201);
    aufraeumen.push(`/api/marketing-budgets/${r.body.id}`);
    assert.deepEqual([r.body.budget, r.body.ausgaben, r.body.verfuegbar].map(n), [5000, 0, 5000]);
    assert.equal((await api('lm@uplift.example', 'POST', '/api/marketing-budgets', neu)).status, 409);
    assert.equal((await api('ap@uplift.example', 'PATCH', `/api/marketing-budgets/${r.body.id}`, { betrag: 1 })).status, 403);
    const g = await api('lm@uplift.example', 'PATCH', `/api/marketing-budgets/${r.body.id}`, { betrag: 7500 });
    assert.equal(n(g.body.budget), 7500);
  });

  it('Projekt kann nur einem Marketing-Budget des eigenen Mandanten zugeordnet werden', async () => {
    const r = await api('admin@uplift.example', 'PATCH', `/api/projekte/${STUTTGART}`, { marketing_budget_id: MESSEN_MS });
    assert.equal(r.status, 400);
    assert.equal((await api('admin@uplift.example', 'GET', `/api/projekte/${STUTTGART}`)).body.marketing_budget_id,
      '00000000-0000-4000-f100-000000000004');
  });
});
