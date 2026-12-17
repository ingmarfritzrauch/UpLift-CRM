// Zusammenarbeit mit Externen: Lieferanten tragen zu einem Verkauf Einkaufspreise, Spezifikationen und Analysen ein,
// Projektpartner arbeiten in einem Projekt mit. Alles kommt als Aufgabe in die Aktivitäten und wird erst nach Freigabe übernommen.
//   DATABASE_URL=postgresql://crm_app:...@host/db npm test -w apps/api
// Beispieldaten: Verkauf „Jahresvertrag Frischetheke“ (MS, Anna) und Projekt „Fachmesse Köln“ (MS, Lena).
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import main from '../dist/main.js';
import { aktuellerSchritt, code } from '../dist/totp.js';

const url = process.env.DATABASE_URL;
const MS = '00000000-0000-4000-a000-000000000001';
const VERKAUF = '00000000-0000-4000-f300-000000000001';
const PROJEKT = '00000000-0000-4000-f200-000000000001';
const ANNA = 'ap@uplift.example';
const LENA = 'lm@uplift.example';
const LESER = 'je@uplift.example';
const MARKUS = 'mst@uplift.example';
const ADMIN = 'admin@uplift.example';
const PW = 'Sehr-geheimes-Testpasswort-2';
const lauf = Math.random().toString(36).slice(2, 8);

let app;
let basis;
const konten = [];
const aufraeumen = { beitraege: new Set(), aktivitaeten: new Set() };

async function intern(benutzer, methode, pfad, body) {
  const res = await fetch(basis + '/api' + pfad, {
    method: methode,
    headers: { 'content-type': 'application/json', 'x-benutzer': benutzer },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const typ = res.headers.get('content-type') ?? '';
  return { status: res.status, body: res.status === 204 ? null : typ.includes('json') ? await res.json() : Buffer.from(await res.arrayBuffer()) };
}

function portal() {
  let cookie = '';
  return async function (methode, pfad, body, kopf = {}) {
    const roh = Buffer.isBuffer(body);
    const res = await fetch(basis + '/api/portal' + pfad, {
      method: methode,
      headers: { 'x-portal': '1', ...(body !== undefined ? { 'content-type': roh ? 'application/octet-stream' : 'application/json' } : {}),
        ...(cookie ? { cookie } : {}), ...kopf },
      body: body === undefined ? undefined : roh ? body : JSON.stringify(body),
    });
    const sc = res.headers.get('set-cookie');
    if (sc) cookie = sc.split(';')[0];
    const typ = res.headers.get('content-type') ?? '';
    return { status: res.status, body: res.status === 204 ? null : typ.includes('json') ? await res.json() : Buffer.from(await res.arrayBuffer()) };
  };
}

/** Konto über den Einladungslink aktivieren: Passwort setzen, Authenticator-App koppeln (Code wie die App berechnen), angemeldet. */
async function aktivieren(p, link) {
  const token = new URL(link, 'http://x').searchParams.get('einladung');
  const e = await p('POST', '/einladung', { token, passwort: PW });
  assert.equal(e.status, 200);
  assert.equal(e.body.schritt, 'einrichten');
  const a = await p('POST', '/anmelden/code', { vorgang: e.body.vorgang, code: code(e.body.geheimnis, aktuellerSchritt()) });
  assert.equal(a.status, 200);
  return a.body;
}

describe('Zusammenarbeit mit Externen in Verkäufen und Projekten', { skip: !url && 'DATABASE_URL nicht gesetzt' }, () => {
  const lief = portal();
  const lief2 = portal();
  const partner = portal();
  let liefZugriff;
  let lief2Zugriff;
  let partnerZugriff;
  let positionen;
  let preisBeitrag;
  let specBeitrag;

  before(async () => {
    process.env.AUTH_MODUS = 'dev';
    app = await main.erstelleApp();
    await app.listen(0);
    basis = (await app.getUrl()).replace('[::1]', 'localhost');
  });

  after(async () => {
    // Übernommene Einkaufspreise zurücksetzen, damit die Beispieldaten gleich bleiben.
    const v = await intern(ADMIN, 'GET', `/verkaeufe/${VERKAUF}`);
    if (v.status === 200) {
      await intern(ADMIN, 'PUT', `/verkaeufe/${VERKAUF}/angebot`, { alternativen: v.body.alternativen.map((a) => ({ ...a,
        positionen: a.positionen.map(({ artikel, menge, preis, ueberschrift }) => ({ artikel, menge, preis, ueberschrift, einkaufspreis: null })) })) }).catch(() => {});
    }
    for (const ziel of [`verkauf=${VERKAUF}`, `projekt=${PROJEKT}`]) {
      const u = await intern(ADMIN, 'GET', `/zusammenarbeit?${ziel}`);
      for (const b of u.body?.beitraege ?? []) {
        if (!konten.includes(b.konto_id) && !konten.includes(b.an_konto_id) && !aufraeumen.beitraege.has(b.id)) continue;
        for (const a of [b.aufgabe_id, b.dokument_id]) if (a) await intern(ADMIN, 'DELETE', `/aktivitaeten/${a}`);
        await intern(ADMIN, 'DELETE', `/zusammenarbeit/beitraege/${b.id}`);
      }
    }
    for (const id of konten) await intern(ADMIN, 'DELETE', `/extern/konten/${id}`);
    await app.close();
  });

  it('Lieferant wird zum Verkauf eingeladen (neues Konto mit Einladungslink); Kunden-Konten gehen nicht', async () => {
    const leser = await intern(LESER, 'POST', '/zusammenarbeit/zugriffe', { verkauf_id: VERKAUF, neu: { rolle: 'lieferant', name: 'X', email: `x-${lauf}@l.example` } });
    assert.equal(leser.status, 403);
    const kunde = await intern(ANNA, 'POST', '/zusammenarbeit/zugriffe', { verkauf_id: VERKAUF, neu: { rolle: 'kunde', name: 'K', email: `k-${lauf}@l.example` } });
    assert.equal(kunde.status, 400);

    const email = `speck-${lauf}@lieferant.example`;
    const r = await intern(ANNA, 'POST', '/zusammenarbeit/zugriffe', { verkauf_id: VERKAUF, hinweis: 'Bitte EK 2027 und Spezifikation',
      neu: { rolle: 'lieferant', name: 'Maria Huber', firma: 'Hofspeck KG', email } });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    liefZugriff = r.body.id;
    konten.push(r.body.konto_id);
    assert.match(r.body.einladung_link, /^\/portal\/ms\?einladung=/);
    const ich = await aktivieren(lief, r.body.einladung_link, email);
    assert.equal(ich.rolle, 'lieferant');

    const nochmal = await intern(ANNA, 'POST', '/zusammenarbeit/zugriffe', { verkauf_id: VERKAUF, konto_id: r.body.konto_id });
    assert.equal(nochmal.status, 409);

    const email2 = `wett-${lauf}@lieferant.example`;
    const r2 = await intern(ANNA, 'POST', '/zusammenarbeit/zugriffe', { verkauf_id: VERKAUF, neu: { rolle: 'lieferant', name: 'Zweiter', firma: 'Konkurrenz AG', email: email2 } });
    assert.equal(r2.status, 201);
    lief2Zugriff = r2.body.id;
    konten.push(r2.body.konto_id);
    await aktivieren(lief2, r2.body.einladung_link, email2);
  });

  it('Lieferant sieht nur Titel, Hinweis und Artikel/Menge – keine Verkaufspreise', async () => {
    const l = await lief('GET', '/vorgaenge');
    assert.equal(l.status, 200);
    assert.equal(l.body.length, 1);
    assert.equal(l.body[0].art, 'verkauf');
    assert.equal(l.body[0].titel, 'Jahresvertrag Frischetheke');
    assert.equal(l.body[0].hinweis, 'Bitte EK 2027 und Spezifikation');
    const v = await lief('GET', `/vorgaenge/${liefZugriff}`);
    assert.equal(v.status, 200);
    positionen = v.body.positionen;
    assert.equal(positionen.length, 2);
    assert.ok(!('preis' in positionen[0]));
    assert.ok(!JSON.stringify(v.body).includes('21.9'));
    assert.equal((await lief('GET', `/vorgaenge/${lief2Zugriff}`)).status, 403);
  });

  it('Einkaufspreise einreichen → Aufgabe „Freigabe“ in den Aktivitäten des Verkaufs', async () => {
    const leer = await lief('POST', `/vorgaenge/${liefZugriff}/beitraege`, { art: 'einkaufspreis', positionen: [] });
    assert.equal(leer.status, 400);
    const r = await lief('POST', `/vorgaenge/${liefZugriff}/beitraege`, { art: 'einkaufspreis', titel: 'EK 2027', waehrung: 'EUR', gueltig_bis: '2027-12-31',
      positionen: [{ position_id: positionen[0].id, einkaufspreis: '14,20', einheit: 'Stück' }, { position_id: positionen[1].id, einkaufspreis: 5.1 }] });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    preisBeitrag = r.body.id;
    assert.equal(r.body.status, 'eingereicht');
    assert.equal(r.body.positionen.length, 2);

    const u = await intern(ANNA, 'GET', `/zusammenarbeit?verkauf=${VERKAUF}`);
    assert.equal(u.status, 200);
    assert.equal(u.body.beitraege.filter((x) => x.status === 'eingereicht' && konten.includes(x.konto_id)).length, 1);
    assert.ok(u.body.offen >= 1);
    assert.equal(u.body.zugriffe.filter((z) => konten.includes(z.konto_id)).length, 2);
    const b = u.body.beitraege.find((x) => x.id === preisBeitrag);
    assert.equal(b.autor, 'Hofspeck KG');

    const v = await intern(ANNA, 'GET', `/verkaeufe/${VERKAUF}`);
    const aufgabe = v.body.aktivitaeten.find((a) => a.id === b.aufgabe_id);
    assert.ok(aufgabe, 'Aufgabe am Verkauf');
    assert.equal(aufgabe.typ, 'aufgabe');
    assert.match(aufgabe.titel, /^Freigabe: Einkaufspreise von Hofspeck KG/);
    // Noch nicht übernommen
    assert.equal(v.body.alternativen[0].positionen[0].einkaufspreis, null);
  });

  it('Spezifikation als Datei; der andere Lieferant sieht nichts davon', async () => {
    const pdf = Buffer.from('%PDF-1.4 Spezifikation ' + lauf);
    const r = await lief('POST', `/vorgaenge/${liefZugriff}/dateien`, pdf,
      { 'x-dateiname': encodeURIComponent('Spezifikation Speck.pdf'), 'x-art': 'spezifikation', 'x-typ': 'application/pdf' });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    specBeitrag = r.body.id;
    assert.equal(r.body.datei_name, 'Spezifikation Speck.pdf');
    const d = await lief('GET', `/vorgaenge/${liefZugriff}/beitraege/${specBeitrag}/datei`);
    assert.equal(d.status, 200);
    assert.equal(d.body.toString(), pdf.toString());

    const andere = await lief2('GET', `/vorgaenge/${lief2Zugriff}`);
    assert.equal(andere.body.beitraege.length, 0);
    assert.equal((await lief2('GET', `/vorgaenge/${lief2Zugriff}/beitraege/${specBeitrag}/datei`)).status, 404);
    assert.equal((await lief2('DELETE', `/beitraege/${specBeitrag}`)).status, 409);
  });

  it('Freigabe übernimmt Einkaufspreise und legt die Datei als Dokument ab; Ablehnen braucht einen Grund', async () => {
    assert.equal((await intern(LESER, 'POST', `/zusammenarbeit/beitraege/${preisBeitrag}/entscheidung`, { freigeben: true })).status, 403);
    const f = await intern(ANNA, 'POST', `/zusammenarbeit/beitraege/${preisBeitrag}/entscheidung`, { freigeben: true });
    assert.equal(f.status, 200, JSON.stringify(f.body));
    assert.equal(f.body.status, 'freigegeben');
    assert.equal(f.body.geprueft_von_name, 'Anna Pichler');
    assert.equal((await intern(ANNA, 'POST', `/zusammenarbeit/beitraege/${preisBeitrag}/entscheidung`, { freigeben: false, notiz: 'x' })).status, 409);

    const v = await intern(ANNA, 'GET', `/verkaeufe/${VERKAUF}`);
    const p = v.body.alternativen[0].positionen;
    assert.equal(Number(p[0].einkaufspreis), 14.2);
    assert.equal(Number(p[1].einkaufspreis), 5.1);
    assert.match(p[0].einkauf_quelle, /^Hofspeck KG, .*gültig bis 31\.12\.2027/);
    assert.ok(v.body.aktivitaeten.find((a) => a.id === f.body.aufgabe_id).erledigt);

    // Angebot neu speichern: Einkaufspreise bleiben am Artikel
    const neu = await intern(ANNA, 'PUT', `/verkaeufe/${VERKAUF}/angebot`, { alternativen: v.body.alternativen.map((a) => ({ name: a.name, favorit: a.favorit,
      positionen: a.positionen.map(({ artikel, menge, preis }) => ({ artikel, menge, preis })) })) });
    assert.equal(neu.status, 200, JSON.stringify(neu.body));
    assert.equal(Number(neu.body.alternativen[0].positionen[0].einkaufspreis), 14.2);

    const ohneGrund = await intern(ANNA, 'POST', `/zusammenarbeit/beitraege/${specBeitrag}/entscheidung`, { freigeben: false });
    assert.equal(ohneGrund.status, 400);
    const ok = await intern(ANNA, 'POST', `/zusammenarbeit/beitraege/${specBeitrag}/entscheidung`, { freigeben: true });
    assert.equal(ok.status, 200);
    const v2 = await intern(ANNA, 'GET', `/verkaeufe/${VERKAUF}`);
    const dok = v2.body.aktivitaeten.find((a) => a.id === ok.body.dokument_id);
    assert.ok(dok, 'Dokument am Verkauf');
    assert.equal(dok.typ, 'dokument');
  });

  it('Abgelehnt: Lieferant sieht den Grund; Nachricht an den Lieferanten; Zugriff entziehen', async () => {
    const r = await lief('POST', `/vorgaenge/${liefZugriff}/beitraege`, { art: 'nachricht', text: 'Lieferzeit 3 Wochen' });
    assert.equal(r.status, 201);
    assert.equal((await intern(ANNA, 'POST', `/zusammenarbeit/beitraege/${r.body.id}/entscheidung`, { freigeben: false, notiz: 'Bitte 2 Wochen' })).status, 200);
    const n = await intern(ANNA, 'POST', '/zusammenarbeit/nachrichten', { verkauf_id: VERKAUF, text: 'Danke für die Preise!' });
    assert.equal(n.status, 400);
    const konto = (await intern(ANNA, 'GET', `/zusammenarbeit?verkauf=${VERKAUF}`)).body.zugriffe.find((z) => z.id === liefZugriff).konto_id;
    assert.equal((await intern(ANNA, 'POST', '/zusammenarbeit/nachrichten', { verkauf_id: VERKAUF, an_konto_id: konto, text: 'Danke für die Preise!' })).status, 201);

    const v = await lief('GET', `/vorgaenge/${liefZugriff}`);
    const abgelehnt = v.body.beitraege.find((b) => b.id === r.body.id);
    assert.equal(abgelehnt.status, 'abgelehnt');
    assert.equal(abgelehnt.pruef_notiz, 'Bitte 2 Wochen');
    assert.ok(v.body.beitraege.some((b) => b.von === 'intern' && b.text === 'Danke für die Preise!'));
    assert.equal((await lief2('GET', `/vorgaenge/${lief2Zugriff}`)).body.beitraege.length, 0);

    assert.equal((await intern(ANNA, 'DELETE', `/zusammenarbeit/zugriffe/${lief2Zugriff}`)).status, 204);
    assert.equal((await lief2('GET', '/vorgaenge')).body.length, 0);
    assert.equal((await lief2('GET', `/vorgaenge/${lief2Zugriff}`)).status, 403);
  });

  it('Projektpartner sieht nur das Projekt; freigegebene Beiträge und Nachrichten an alle sehen alle Eingeladenen', async () => {
    const email = `agentur-${lauf}@partner.example`;
    const r = await intern(LENA, 'POST', '/zusammenarbeit/zugriffe', { projekt_id: PROJEKT, hinweis: 'Standbau Köln',
      neu: { rolle: 'partner', name: 'Tom Bauer', firma: 'Messebau Süd', email } });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    partnerZugriff = r.body.id;
    konten.push(r.body.konto_id);
    await aktivieren(partner, r.body.einladung_link, email);
    // Der Lieferant aus dem Verkauf kommt auch dazu
    const k = (await intern(ANNA, 'GET', `/zusammenarbeit?verkauf=${VERKAUF}`)).body.zugriffe.find((z) => z.id === liefZugriff).konto_id;
    const z2 = await intern(LENA, 'POST', '/zusammenarbeit/zugriffe', { projekt_id: PROJEKT, konto_id: k });
    assert.equal(z2.status, 201);

    const v = await partner('GET', `/vorgaenge/${partnerZugriff}`);
    assert.equal(v.status, 200);
    assert.equal(v.body.titel, 'Fachmesse Köln');
    assert.equal(v.body.art, 'projekt');
    assert.deepEqual(v.body.positionen, []);
    assert.equal((await partner('POST', `/vorgaenge/${partnerZugriff}/beitraege`, { art: 'einkaufspreis', positionen: [{ position_id: positionen[0].id, einkaufspreis: 1 }] })).status, 400);

    const plan = await partner('POST', `/vorgaenge/${partnerZugriff}/dateien`, Buffer.from('Standplan ' + lauf), { 'x-dateiname': 'standplan.pdf', 'x-art': 'dokument' });
    assert.equal(plan.status, 201);
    // Vor der Freigabe sieht der Lieferant den Standplan nicht
    assert.equal((await lief('GET', `/vorgaenge/${z2.body.id}`)).body.beitraege.length, 0);
    const p = await intern(LENA, 'GET', `/projekte/${PROJEKT}`);
    assert.ok(p.status === 200);
    assert.equal((await intern(LENA, 'POST', `/zusammenarbeit/beitraege/${plan.body.id}/entscheidung`, { freigeben: true })).status, 200);
    const alle = await intern(LENA, 'POST', '/zusammenarbeit/nachrichten', { projekt_id: PROJEKT, text: 'Aufbau am Montag 8 Uhr' });
    assert.equal(alle.status, 201);
    aufraeumen.beitraege.add(alle.body.id);
    const sicht = await lief('GET', `/vorgaenge/${z2.body.id}`);
    assert.equal(sicht.body.beitraege.length, 2);
    assert.ok(sicht.body.beitraege.some((b) => b.titel === 'standplan' && b.datei_name === 'standplan.pdf' && b.pruef_notiz === null));
    assert.equal((await lief('GET', `/vorgaenge/${z2.body.id}/beitraege/${plan.body.id}/datei`)).status, 200);

    // Offene Beiträge je Mandant; Markus (anderer Mandant) sieht nichts
    assert.equal((await intern(MARKUS, 'GET', `/zusammenarbeit?projekt=${PROJEKT}`)).status, 404);
    assert.equal((await intern(LENA, 'GET', `/zusammenarbeit/offen?mandant=${MS}`)).status, 200);
  });

  it('Person aus dem CRM einladen: Name, Firma, E-Mail aus der Kontaktperson; zweite Einladung nutzt dasselbe Konto', async () => {
    const PETRA = '00000000-0000-4000-d000-000000000003';
    const r = await intern(LENA, 'POST', '/zusammenarbeit/zugriffe', { projekt_id: PROJEKT, person_id: PETRA, rolle: 'partner', hinweis: 'Mitarbeit Messe' });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    konten.push(r.body.konto_id);
    assert.equal(r.body.name, 'Petra Brenner');
    assert.equal(r.body.firma, 'Alpenmarkt Brenner GmbH');
    assert.equal(r.body.email, 'p.brenner@alpenmarkt.example');
    assert.equal(r.body.person_id, PETRA);
    assert.match(r.body.einladung_link, /einladung=/);
    // Zum Verkauf eingeladen: dasselbe Konto, kein neuer Link (der erste gilt noch)
    const r2 = await intern(ANNA, 'POST', '/zusammenarbeit/zugriffe', { verkauf_id: VERKAUF, person_id: PETRA, rolle: 'partner' });
    assert.equal(r2.status, 201, JSON.stringify(r2.body));
    assert.equal(r2.body.konto_id, r.body.konto_id);
    assert.equal(r2.body.einladung_link, null);
    assert.equal((await intern(ANNA, 'POST', '/zusammenarbeit/zugriffe', { verkauf_id: VERKAUF, person_id: PETRA })).status, 409);
    // Leser dürfen nicht; Person eines anderen Mandanten geht nicht
    assert.equal((await intern(LESER, 'POST', '/zusammenarbeit/zugriffe', { projekt_id: PROJEKT, person_id: '00000000-0000-4000-d000-000000000001' })).status, 403);
  });

  it('gesperrtes Konto verliert den Zugriff sofort; eigener offener Beitrag lässt sich zurückziehen', async () => {
    const r = await partner('POST', `/vorgaenge/${partnerZugriff}/beitraege`, { art: 'nachricht', text: 'Frage zum Strom' });
    assert.equal(r.status, 201);
    const u = await intern(LENA, 'GET', `/zusammenarbeit?projekt=${PROJEKT}`);
    const aufgabe = u.body.beitraege.find((b) => b.id === r.body.id).aufgabe_id;
    assert.equal((await partner('DELETE', `/beitraege/${r.body.id}`)).status, 204);
    const p = await intern(LENA, 'GET', `/projekte/${PROJEKT}`);
    assert.ok(!(p.body.aktivitaeten ?? []).some((a) => a.id === aufgabe));

    const konto = u.body.zugriffe.find((z) => z.id === partnerZugriff).konto_id;
    assert.equal((await intern(ADMIN, 'PATCH', `/extern/konten/${konto}`, { status: 'gesperrt' })).status, 200);
    assert.equal((await partner('GET', '/vorgaenge')).status, 401);
  });
});
