// Anfragen wie in SuperOffice: ID, Eigentümer/Annehmen, Status, Nachrichten und Notizen mit Erwähnung,
// gelesen/Favorit, Suche mit UND/ODER, Verknüpfen, Aufteilen, Zusammenführen, Änderungsprotokoll, Antwortvorlagen.
//   DATABASE_URL=postgresql://crm_app:...@host/db npm test -w apps/api
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import main from '../dist/main.js';

const url = process.env.DATABASE_URL;
const MS = '00000000-0000-4000-a000-000000000001';
const AR = '00000000-0000-4000-a000-000000000002';
const HUBER = '00000000-0000-4000-c000-000000000001';
const LENA = '00000000-0000-4000-b000-000000000001';
const MARKUS = '00000000-0000-4000-b000-000000000002';
const ADMIN = 'admin@uplift.example';
const ANNA = 'ap@uplift.example';
const LENA_MAIL = 'lm@uplift.example';
const LESER = 'je@uplift.example';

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

async function neu(werte) {
  const r = await api(ANNA, 'POST', '/api/anfragen', { mandant_id: MS, ...werte });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  aufraeumen.push(`/api/anfragen/${r.body.id}`);
  return r.body;
}

describe('Anfragen wie in SuperOffice', { skip: !url && 'DATABASE_URL nicht gesetzt' }, () => {
  before(async () => {
    process.env.AUTH_MODUS = 'dev';
    app = await main.erstelleApp();
    await app.listen(0);
    basis = (await app.getUrl()).replace('[::1]', 'localhost');
  });

  after(async () => {
    for (const p of aufraeumen.reverse()) await api(ADMIN, 'DELETE', p);
    await app?.close();
  });

  it('Neue Anfrage: fortlaufende ID, Status „Zu bearbeiten“, Frist aus der Priorität, ungelesen erst nach Öffnen weg', async () => {
    const a = await neu({ betreff: 'Etikett ohne MHD', firma_id: HUBER, typ: 'Produktreklamation', prioritaet: 'Hoch' });
    assert.ok(Number(a.nummer) > 10000);
    assert.equal(a.status, 'Zu bearbeiten');
    assert.equal(a.typ, 'Produktreklamation');
    const tage = (Date.parse(a.frist) - Date.parse(a.erstellt_am)) / 864e5;
    assert.equal(Math.round(tage), 3);
    const liste = await api(LENA_MAIL, 'GET', `/api/anfragen?mandant=${MS}`);
    assert.equal(liste.body.find((x) => x.id === a.id).ungelesen, true);
    await api(LENA_MAIL, 'GET', `/api/anfragen/${a.id}`);
    const nachher = await api(LENA_MAIL, 'GET', `/api/anfragen?mandant=${MS}`);
    assert.equal(nachher.body.find((x) => x.id === a.id).ungelesen, false);
    assert.equal((await api(ANNA, 'POST', '/api/anfragen', { mandant_id: MS, betreff: 'x', typ: 'Quatsch' })).status, 400);
    assert.equal((await api(ANNA, 'POST', '/api/anfragen', { mandant_id: MS, betreff: 'x', status: 'Neu' })).status, 400);
  });

  it('Annehmen, Eigentümer nur aus dem Mandanten, Wiedervorlage braucht Zeitpunkt, Erledigt setzt Abschluss', async () => {
    const a = await neu({ betreff: 'Rückruf Lieferschein' });
    const an = await api(ANNA, 'POST', `/api/anfragen/${a.id}/annehmen`);
    assert.equal(an.status, 200);
    assert.equal(an.body.eigentuemer, 'Anna Pichler');
    assert.equal((await api(ANNA, 'PATCH', `/api/anfragen/${a.id}`, { eigentuemer_id: MARKUS })).status, 400);
    assert.equal((await api(ANNA, 'PATCH', `/api/anfragen/${a.id}`, { eigentuemer_id: LENA })).body.eigentuemer, 'Lena Moser');
    assert.equal((await api(ANNA, 'PATCH', `/api/anfragen/${a.id}`, { status: 'Wiedervorlage', wiedervorlage_am: null })).status, 400);
    const wv = await api(ANNA, 'PATCH', `/api/anfragen/${a.id}`, { status: 'Wiedervorlage', wiedervorlage_am: '2027-01-08T09:00:00Z' });
    assert.equal(wv.body.status, 'Wiedervorlage');
    assert.ok(wv.body.wiedervorlage_am);
    const er = await api(ANNA, 'PATCH', `/api/anfragen/${a.id}`, { status: 'Erledigt' });
    assert.ok(er.body.abgeschlossen_am);
    assert.equal(er.body.wiedervorlage_am, null);
    assert.equal((await api(LESER, 'POST', `/api/anfragen/${a.id}/annehmen`)).status, 403);
  });

  it('Antwort, Weiterleitung und Notiz mit @-Erwähnung; Markieren; Erwähnungen je Benutzer', async () => {
    const a = await neu({ betreff: 'Gutschrift Kartons', firma_id: HUBER });
    const e = await api(ANNA, 'POST', `/api/anfragen/${a.id}/nachrichten`, { art: 'eingang', text: 'Zwei Kartons beschädigt' });
    assert.equal(e.body.nachrichten[0].von, 'kunde');
    const r = await api(ANNA, 'POST', `/api/anfragen/${a.id}/nachrichten`, { art: 'antwort', text: 'Danke, wir prüfen', an: 'kunde@example.com', sekunden: 90 });
    assert.ok(r.body.beantwortet_am);
    assert.equal(r.body.nachrichten[0].sekunden, 90);
    const n = await api(ANNA, 'POST', `/api/anfragen/${a.id}/nachrichten`, { art: 'notiz', text: '@Lena Moser bitte freigeben', erwaehnt: [LENA, MARKUS] });
    assert.equal(n.body.nachrichten[0].intern, true);
    const m = await api(LENA_MAIL, 'GET', `/api/anfragen/erwaehnungen?mandant=${MS}&ungelesen=1`);
    const meine = m.body.filter((x) => x.anfrage_id === a.id);
    assert.equal(meine.length, 1);
    assert.equal((await api(LENA_MAIL, 'PATCH', `/api/anfragen/erwaehnungen/${meine[0].id}`, { gelesen: true })).body.gelesen, true);
    // Markus hat keine Rolle in MS: wird nicht erwähnt.
    const mk = await api('mst@uplift.example', 'GET', `/api/anfragen/erwaehnungen?mandant=${AR}`);
    assert.ok(!mk.body.some((x) => x.anfrage_id === a.id));
    const f = await api(ANNA, 'PATCH', `/api/anfragen/${a.id}/nachrichten/${n.body.nachrichten[0].id}`, { markiert: true });
    assert.equal(f.body.nachrichten[0].markiert, true);
    const w = await api(ANNA, 'POST', `/api/anfragen/${a.id}/nachrichten`, { art: 'weiterleitung', text: 'zur Info', an: 'lager@example.com' });
    assert.equal(w.body.nachrichten[0].art, 'weiterleitung');
  });

  it('Favoriten und „als ungelesen markieren“ gelten je Benutzer', async () => {
    const a = await neu({ betreff: 'Favorit-Test' });
    assert.equal((await api(ANNA, 'PUT', `/api/anfragen/${a.id}/favorit`)).status, 204);
    assert.equal((await api(ANNA, 'GET', `/api/anfragen/${a.id}`)).body.favorit, true);
    assert.equal((await api(LENA_MAIL, 'GET', `/api/anfragen/${a.id}`)).body.favorit, false);
    await api(ANNA, 'DELETE', `/api/anfragen/${a.id}/gelesen`);
    assert.equal((await api(ANNA, 'GET', `/api/anfragen?mandant=${MS}`)).body.find((x) => x.id === a.id).ungelesen, true);
    assert.equal((await api(ANNA, 'DELETE', `/api/anfragen/${a.id}/favorit`)).status, 204);
  });

  it('Anfrage suchen: Kriterien mit UND, Gruppen mit ODER, Eigentümer „ich“/„niemand“', async () => {
    const a = await neu({ betreff: 'Suchtest Pancetta', typ: 'Lead', prioritaet: 'Niedrig' });
    const b = await neu({ betreff: 'Suchtest Speck', typ: 'Service' });
    await api(ANNA, 'POST', `/api/anfragen/${b.id}/annehmen`);
    const such = (gruppen) => api(ANNA, 'POST', '/api/anfragen/suche', { mandant_id: MS, gruppen });
    let r = await such([[{ feld: 'betreff', op: 'enthält', werte: ['Suchtest'] }, { feld: 'typ', op: 'ist eines von', werte: ['Lead'] }]]);
    assert.deepEqual(r.body.map((x) => x.id), [a.id]);
    r = await such([[{ feld: 'typ', op: 'ist eines von', werte: ['Lead'] }, { feld: 'betreff', op: 'enthält', werte: ['Suchtest'] }],
      [{ feld: 'eigentuemer', op: 'ist eines von', werte: ['ich'] }, { feld: 'betreff', op: 'beginnt mit', werte: ['Suchtest'] }]]);
    assert.deepEqual(r.body.map((x) => x.id).sort(), [a.id, b.id].sort());
    r = await such([[{ feld: 'eigentuemer', op: 'ist eines von', werte: ['niemand'] }, { feld: 'betreff', op: 'enthält', werte: ['Suchtest'] }]]);
    assert.deepEqual(r.body.map((x) => x.id), [a.id]);
    r = await such([[{ feld: 'id', op: 'ist', werte: [String(a.nummer)] }]]);
    assert.deepEqual(r.body.map((x) => x.id), [a.id]);
    assert.equal((await such([[{ feld: 'drop table', op: 'ist', werte: ['x'] }]])).status, 400);
    assert.equal((await such([[{ feld: 'typ', op: 'enthält', werte: ['x'] }]])).status, 400);
  });

  it('Verknüpfen, Aufteilen und Zusammenführen; Änderungsprotokoll für Leser der Anfrage', async () => {
    const a = await neu({ betreff: 'Haupt', firma_id: HUBER });
    const b = await neu({ betreff: 'Doppelt', anliegen: 'Gleiches Anliegen nochmal' });
    const c = await neu({ betreff: 'Verwandt' });
    let r = await api(ANNA, 'POST', `/api/anfragen/${a.id}/verknuepfungen`, { anfrage_id: c.id });
    assert.deepEqual(r.body.verknuepft.map((x) => x.id), [c.id]);
    assert.deepEqual((await api(ANNA, 'GET', `/api/anfragen/${c.id}`)).body.verknuepft.map((x) => x.id), [a.id]);
    // Zusammenführen braucht das Löschrecht für die andere Anfrage
    assert.equal((await api(ANNA, 'POST', `/api/anfragen/${a.id}/zusammenfuehren`, { anfrage_id: b.id })).status, 403);
    r = await api(ADMIN, 'POST', `/api/anfragen/${a.id}/zusammenfuehren`, { anfrage_id: b.id });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.ok(r.body.nachrichten.some((n) => n.text.includes('Gleiches Anliegen')));
    assert.equal((await api(ANNA, 'GET', `/api/anfragen/${b.id}`)).status, 404);
    const n1 = (await api(ANNA, 'POST', `/api/anfragen/${a.id}/nachrichten`, { art: 'eingang', text: 'Zweites Thema: Preise' })).body.nachrichten[0].id;
    const t = await api(ANNA, 'POST', `/api/anfragen/${a.id}/aufteilen`, { betreff: 'Preise', nachrichten: [n1] });
    assert.equal(t.status, 201);
    aufraeumen.push(`/api/anfragen/${t.body.id}`);
    assert.equal(t.body.firma_id, HUBER);
    assert.deepEqual(t.body.nachrichten.map((x) => x.id), [n1]);
    assert.ok(t.body.verknuepft.some((x) => x.id === a.id));
    await api(ANNA, 'PATCH', `/api/anfragen/${a.id}`, { prioritaet: 'Hoch' });
    const p = await api(LESER, 'GET', `/api/anfragen/${a.id}/protokoll`);
    assert.equal(p.status, 200);
    assert.ok(p.body.some((x) => x.felder.some((f) => f.feld === 'prioritaet' && f.neu === 'Hoch')));
    assert.ok(p.body.some((x) => x.tabelle === 'anfrage_nachricht' && x.aktion === 'insert'));
  });

  it('Spam: erledigt und nicht mehr in der Liste; Antwortvorlagen je Mandant', async () => {
    const a = await neu({ betreff: 'Gewinnspiel!!!' });
    const s = await api(ANNA, 'POST', `/api/anfragen/${a.id}/spam`);
    assert.equal(s.body.status, 'Erledigt');
    assert.equal(s.body.spam, true);
    assert.ok(!(await api(ANNA, 'GET', `/api/anfragen?mandant=${MS}`)).body.some((x) => x.id === a.id));
    const v = await api(ANNA, 'POST', '/api/antwortvorlagen', { mandant_id: MS, name: 'Test-Vorlage', text: 'Hallo {vorname}' });
    assert.equal(v.status, 201);
    assert.ok((await api(ANNA, 'GET', `/api/antwortvorlagen?mandant=${MS}`)).body.some((x) => x.id === v.body.id));
    assert.equal((await api(LESER, 'POST', '/api/antwortvorlagen', { mandant_id: MS, name: 'x', text: 'y' })).status, 403);
    assert.equal((await api(ANNA, 'DELETE', `/api/antwortvorlagen/${v.body.id}`)).status, 204);
  });
});
