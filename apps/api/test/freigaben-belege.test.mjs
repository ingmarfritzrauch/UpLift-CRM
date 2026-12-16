// Kostenfreigaben, Belegeingang und Budget-Seite über HTTP.
//   DATABASE_URL=postgresql://crm_app:...@host/db npm test -w apps/api
// Beispieldaten: db/seed/003_projekte.sql und 004_freigaben_belege.sql. Angelegtes wird am Ende wieder gelöscht.
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import main from '../dist/main.js';

const url = process.env.DATABASE_URL;
const MS = '00000000-0000-4000-a000-000000000001';
const AR = '00000000-0000-4000-a000-000000000002';
const LENA = '00000000-0000-4000-b000-000000000001';
const KOELN = '00000000-0000-4000-f200-000000000001';
const AUFTRAG_STANDBAU = '00000000-0000-4000-f300-000000000001';
const n = (x) => Number(x);
const heute = new Date().toISOString().slice(0, 10);

let app;
let basis;
const projekte = [];
const belege = [];

async function api(benutzer, methode, pfad, body, typ = 'application/json') {
  const roh = Buffer.isBuffer(body);
  const res = await fetch(basis + pfad, {
    method: methode,
    headers: { 'content-type': typ, ...(benutzer ? { 'x-benutzer': benutzer } : {}), ...(roh ? { 'x-dateiname': encodeURIComponent('Rechnung Test ä.pdf') } : {}) },
    body: body === undefined ? undefined : roh ? body : JSON.stringify(body),
  });
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { json = text; }
  return { status: res.status, body: json, headers: res.headers };
}

/** Kleine, jedes Mal andere PDF-Datei. */
const pdf = (x) => Buffer.from(`%PDF-1.4\n% Testbeleg ${x} ${Math.random()}\n%%EOF\n`, 'latin1');

describe('Kostenfreigaben, Belege und Budget-Seite', { skip: !url && 'DATABASE_URL nicht gesetzt' }, () => {
  let projekt;

  before(async () => {
    process.env.AUTH_MODUS = 'dev';
    app = await main.erstelleApp();
    await app.listen(0);
    basis = (await app.getUrl()).replace('[::1]', 'localhost');
    const p = await api('admin@uplift.example', 'POST', '/api/projekte', {
      mandant_id: MS, name: 'Testprojekt Freigaben', budget: 10000, status: 'laufend', verantwortlich_id: LENA,
    });
    assert.equal(p.status, 201);
    projekt = p.body.id;
    projekte.push(projekt);
  });

  after(async () => {
    for (const id of projekte) await api('admin@uplift.example', 'DELETE', `/api/projekte/${id}`);
    for (const id of belege) await api('admin@uplift.example', 'DELETE', `/api/belege/${id}`);
    await api('admin@uplift.example', 'PUT', `/api/mandanten/${MS}/freigabegrenze`, { grenze: 500 });
    await app.close();
  });

  const auftrag = (body, wer = 'ap@uplift.example') =>
    api(wer, 'POST', `/api/projekte/${projekt}/kosten`, { typ: 'auftrag', lieferant_name: 'Test GmbH', ...body });
  const neuester = (detail, text) => detail.kosten.find((k) => k.beschreibung === text);

  it('bis zur Freigabegrenze sofort freigegeben, darüber beantragt mit Aufgabe für die Projektleitung', async () => {
    const klein = await auftrag({ beschreibung: 'Kleinmaterial', betrag: 300 });
    assert.equal(klein.status, 201);
    const k = neuester(klein.body, 'Kleinmaterial');
    assert.equal(k.status, 'freigegeben');
    assert.match(k.auftragsnr, /^A-\d{4,}$/);
    assert.equal(k.zahlweg, 'rechnung');
    assert.equal(n(klein.body.freigabegrenze), 500);

    const gross = await auftrag({ beschreibung: 'Standbau Zusatz', betrag: 2000, zahlweg: 'kreditkarte', ausfuehrend_id: LENA });
    const g = neuester(gross.body, 'Standbau Zusatz');
    assert.equal(g.status, 'beantragt');
    assert.equal(g.ausfuehrend, 'Lena Moser');
    assert.deepEqual([gross.body.offen, gross.body.beantragt, gross.body.auftraege_beantragt].map(n), [300, 2000, 1]);
    assert.equal(gross.body.rechte.kosten_freigeben, false, 'Anna ist nicht die Projektleitung');

    const t = await api('lm@uplift.example', 'GET', `/api/aktivitaeten?mandant=${MS}&von=${heute}&bis=${heute}`);
    assert.ok(t.body.some((a) => a.titel === `Auftrag ${g.auftragsnr} freigeben: Standbau Zusatz` && a.zustaendig_id === LENA && !a.erledigt));
  });

  it('über der Grenze darf nur die Projektleitung direkt freigeben', async () => {
    const r = await auftrag({ beschreibung: 'Direkt', betrag: 900, status: 'freigegeben' });
    assert.equal(r.status, 403);
    const l = await auftrag({ beschreibung: 'Durch Lena', betrag: 900 }, 'lm@uplift.example');
    assert.equal(neuester(l.body, 'Durch Lena').status, 'freigegeben');
    assert.equal(neuester(l.body, 'Durch Lena').entschieden_von_name, 'Lena Moser');
    // Anna darf einen freigegebenen Auftrag nicht über die Grenze erhöhen
    const id = neuester(l.body, 'Durch Lena').id;
    assert.equal((await api('ap@uplift.example', 'PATCH', `/api/projektkosten/${id}`, { betrag: 1200 })).status, 403);
    assert.equal((await api('ap@uplift.example', 'PATCH', `/api/projektkosten/${id}`, { betrag: 800 })).status, 200);
  });

  it('Projektleitung gibt frei oder lehnt ab; danach ist der Antrag erledigt', async () => {
    const d = await api('ap@uplift.example', 'GET', `/api/projekte/${projekt}`);
    const g = neuester(d.body, 'Standbau Zusatz');
    assert.equal((await api('ap@uplift.example', 'POST', `/api/projektkosten/${g.id}/entscheidung`, { freigeben: true })).status, 403);
    assert.equal((await api('ap@uplift.example', 'PATCH', `/api/projektkosten/${g.id}`, { status: 'freigegeben' })).status, 403);
    const f = await api('lm@uplift.example', 'POST', `/api/projektkosten/${g.id}/entscheidung`, { freigeben: true });
    assert.equal(f.status, 200);
    const fg = neuester(f.body, 'Standbau Zusatz');
    assert.equal(fg.status, 'freigegeben');
    assert.equal(fg.entschieden_von_name, 'Lena Moser');
    assert.deepEqual([f.body.offen, f.body.beantragt].map(n), [300 + 800 + 2000, 0]);
    assert.equal((await api('lm@uplift.example', 'POST', `/api/projektkosten/${g.id}/entscheidung`, { freigeben: false })).status, 409);
    const t = await api('lm@uplift.example', 'GET', `/api/aktivitaeten?mandant=${MS}&von=${heute}&bis=${heute}`);
    assert.ok(t.body.find((a) => a.titel.startsWith(`Auftrag ${g.auftragsnr} `)).erledigt);

    const n2 = await auftrag({ beschreibung: 'Abzulehnen', betrag: 5000 });
    const a = neuester(n2.body, 'Abzulehnen');
    const ab = await api('admin@uplift.example', 'POST', `/api/projektkosten/${a.id}/entscheidung`, { freigeben: false });
    assert.equal(neuester(ab.body, 'Abzulehnen').status, 'abgelehnt');
    assert.equal((await api('lm@uplift.example', 'PATCH', `/api/projektkosten/${a.id}`, { status: 'freigegeben' })).status, 400);
    const re = await api('ap@uplift.example', 'POST', `/api/projekte/${projekt}/kosten`, { typ: 'rechnung', betrag: 10, auftrag_id: a.id });
    assert.equal(re.status, 400);
  });

  it('Freigabegrenze ändern nur Mandantenleiter und Administratoren', async () => {
    assert.equal((await api('ap@uplift.example', 'PUT', `/api/mandanten/${MS}/freigabegrenze`, { grenze: 5000 })).status, 403);
    assert.equal((await api('mst@uplift.example', 'PUT', `/api/mandanten/${MS}/freigabegrenze`, { grenze: 5000 })).status, 403);
    const r = await api('lm@uplift.example', 'PUT', `/api/mandanten/${MS}/freigabegrenze`, { grenze: '2500' });
    assert.equal(r.status, 200);
    const a = await auftrag({ beschreibung: 'Unter neuer Grenze', betrag: 2000 });
    assert.equal(neuester(a.body, 'Unter neuer Grenze').status, 'freigegeben');
    await api('lm@uplift.example', 'PUT', `/api/mandanten/${MS}/freigabegrenze`, { grenze: 500 });
  });

  it('Beleg hochladen: nur PDF oder Bild, keine Dubletten, nur im eigenen Mandanten sichtbar', async () => {
    const datei = pdf('a');
    const r = await api('ap@uplift.example', 'POST', `/api/belege?mandant=${MS}`, datei, 'application/pdf');
    assert.equal(r.status, 201);
    belege.push(r.body.id);
    assert.equal(r.body.status, 'offen');
    assert.equal(r.body.datei_name, 'Rechnung Test ä.pdf');
    assert.equal(r.body.inhalt, undefined);
    assert.equal((await api('ap@uplift.example', 'POST', `/api/belege?mandant=${MS}`, datei, 'application/pdf')).status, 409);
    assert.equal((await api('ap@uplift.example', 'POST', `/api/belege?mandant=${MS}`, Buffer.from('kein pdf'), 'application/pdf')).status, 400);
    assert.equal((await api('ap@uplift.example', 'POST', `/api/belege?mandant=${MS}`, pdf('b'), 'text/html')).status, 400);
    assert.equal((await api('je@uplift.example', 'POST', `/api/belege?mandant=${MS}`, pdf('c'), 'application/pdf')).status, 403);
    assert.equal((await api('ap@uplift.example', 'POST', `/api/belege?mandant=${AR}`, pdf('d'), 'application/pdf')).status, 403);

    const d = await api('ap@uplift.example', 'GET', `/api/belege/${r.body.id}/datei`);
    assert.equal(d.status, 200);
    assert.equal(d.headers.get('content-type'), 'application/pdf');
    assert.equal(d.headers.get('x-content-type-options'), 'nosniff');
    assert.match(d.headers.get('content-disposition'), /^inline; filename\*=UTF-8''Rechnung%20Test%20%C3%A4\.pdf$/);
    assert.equal((await api('mst@uplift.example', 'GET', `/api/belege/${r.body.id}/datei`)).status, 404);
    const l = await api('mst@uplift.example', 'GET', `/api/belege?mandant=${MS}`);
    assert.deepEqual(l.body.belege, []);
  });

  it('Beleg zuordnen erzeugt eine Rechnung; Kreditkarten-Auftrag ist damit abgeschlossen', async () => {
    const id = belege[0];
    const d = await api('ap@uplift.example', 'GET', `/api/projekte/${projekt}`);
    const kk = neuester(d.body, 'Standbau Zusatz');
    assert.equal((await api('ap@uplift.example', 'POST', `/api/belege/${id}/zuordnen`, { projekt_id: projekt })).status, 400, 'ohne Netto');
    assert.equal((await api('ap@uplift.example', 'POST', `/api/belege/${id}/zuordnen`,
      { projekt_id: projekt, netto: 100, auftrag_id: AUFTRAG_STANDBAU })).status, 400, 'Auftrag aus anderem Projekt');
    assert.equal((await api('ap@uplift.example', 'PATCH', `/api/belege/${id}`,
      { auftrag_id: '00000000-0000-4000-f300-000000000004' })).status, 400, 'Auftrag aus anderem Mandanten');

    const z = await api('ap@uplift.example', 'POST', `/api/belege/${id}/zuordnen`, {
      projekt_id: projekt, auftrag_id: kk.id, netto: '1950,00', mwst_satz: 19, lieferant_name: 'Messebau Test', rechnungsnr: 'MT-1',
      datum: heute, kostenart: 'Standfläche und Raum',
    });
    assert.equal(z.status, 200);
    assert.equal(z.body.status, 'zugeordnet');
    assert.equal(z.body.zugeordnet_projekt_id, projekt);
    const p = await api('ap@uplift.example', 'GET', `/api/projekte/${projekt}`);
    const rech = p.body.kosten.find((k) => k.beleg_id === id);
    assert.deepEqual([rech.typ, n(rech.betrag), n(rech.brutto), rech.auftrag_id], ['rechnung', 1950, 2320.5, kk.id]);
    assert.equal(neuester(p.body, 'Standbau Zusatz').status, 'abgeschlossen');
    // Abgeschlossen mit Rechnung: Rest verfällt; Ist enthält die Rechnung.
    assert.equal(n(p.body.ist), 1950);

    assert.equal((await api('ap@uplift.example', 'POST', `/api/belege/${id}/zuordnen`, { projekt_id: projekt, netto: 1 })).status, 409);
    assert.equal((await api('ap@uplift.example', 'DELETE', `/api/belege/${id}`)).status, 409);
    // Rechnung löschen: Beleg ist wieder offen
    assert.equal((await api('ap@uplift.example', 'DELETE', `/api/projektkosten/${rech.id}`)).status, 204);
    const l = await api('ap@uplift.example', 'GET', `/api/belege?mandant=${MS}`);
    assert.equal(l.body.belege.find((b) => b.id === id).status, 'offen');
  });

  it('abgeschlossener Auftrag ohne Rechnung zählt weiter mit seinem Wert', async () => {
    const a = await auftrag({ beschreibung: 'Ohne Rechnung', betrag: 400 });
    const vorher = n(a.body.offen);
    const z = await api('ap@uplift.example', 'PATCH', `/api/projektkosten/${neuester(a.body, 'Ohne Rechnung').id}`, { status: 'abgeschlossen' });
    assert.equal(n(z.body.offen), vorher);
  });

  it('fehlende Belege: freigegebene Aufträge mit überfälligem Beleg', async () => {
    const r = await api('ap@uplift.example', 'GET', `/api/belege/fehlend?mandant=${MS}`);
    assert.equal(r.status, 200);
    const f = r.body.find((x) => x.id === '00000000-0000-4000-f300-000000000006');
    assert.ok(f);
    assert.equal(f.tage, 5);
    assert.deepEqual((await api('mst@uplift.example', 'GET', `/api/belege/fehlend?mandant=${MS}`)).body, []);
  });

  it('Budget-Seite: Projekte, Summen, Ist je Monat und je Kostenart', async () => {
    const r = await api('lm@uplift.example', 'GET', `/api/budget?mandant=${MS}`);
    assert.equal(r.status, 200);
    const k = r.body.projekte.find((p) => p.id === KOELN);
    assert.deepEqual([k.ist, k.offen, k.beantragt].map(n), [20400, 18500, 1400]);
    assert.equal(r.body.monate.length, 12);
    assert.equal(r.body.monate.reduce((s, m) => s + n(m.betrag), 0), r.body.kostenarten.reduce((s, x) => s + n(x.betrag), 0));
    assert.ok(r.body.kostenarten.some((x) => x.kostenart === 'Standfläche und Raum'));
    assert.ok(r.body.summe.beantragt >= 1);
    assert.ok(r.body.summe.belege_fehlen >= 1);
    assert.ok(r.body.summe.belege_offen >= 1);
    assert.equal(r.body.rechte.grenze_aendern, true);
    assert.equal(r.body.summe.ist, r.body.projekte.reduce((s, p) => s + n(p.ist), 0));

    const j = await api('ap@uplift.example', 'GET', `/api/budget?mandant=${MS}&jahr=${new Date().getFullYear()}`);
    assert.equal(j.body.monate[0].monat, `${new Date().getFullYear()}-01`);
    assert.equal(j.body.rechte.grenze_aendern, false);
    assert.equal((await api('ap@uplift.example', 'GET', `/api/budget?mandant=${MS}&jahr=1999`)).status, 400);
    assert.deepEqual((await api('mst@uplift.example', 'GET', `/api/budget?mandant=${MS}`)).body.projekte, []);
  });
});
