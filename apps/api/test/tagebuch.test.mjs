// Tagebuch über HTTP: Zeiträume, Sichtbarkeit, Belegung, Anlegen, Erledigen und Löschen.
//   DATABASE_URL=postgresql://crm_app:...@host/db npm test -w apps/api
// Die Beispieldaten liegen relativ zur aktuellen Woche (db/seed/002_tagebuch.sql).
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import main from '../dist/main.js';

const url = process.env.DATABASE_URL;
const MS = '00000000-0000-4000-a000-000000000001';
const AR = '00000000-0000-4000-a000-000000000002';
const LENA = '00000000-0000-4000-b000-000000000001';
const MARKUS = '00000000-0000-4000-b000-000000000002';
const ANNA = '00000000-0000-4000-b000-000000000003';
const HUBER = '00000000-0000-4000-c000-000000000001';
const VOGT = '00000000-0000-4000-c000-000000000004';
const SABINE = '00000000-0000-4000-d000-000000000001';
const KARL = '00000000-0000-4000-d000-000000000004';
const e = (n) => `00000000-0000-4000-e000-${String(n).padStart(12, '0')}`;

const tag = (d) => d.toISOString().slice(0, 10);
const heute = new Date(tag(new Date()));
const montag = new Date(heute.getTime() - ((heute.getUTCDay() + 6) % 7) * 86_400_000);
const plus = (d, n) => tag(new Date(d.getTime() + n * 86_400_000));
// Zwei Wochen ab Montag der Vorwoche: deckt alle Beispieleinträge ab.
const VON = plus(montag, -7);
const BIS = plus(montag, 13);

let app;
let basis;

async function api(benutzer, methode, pfad, body) {
  const res = await fetch(basis + pfad, {
    method: methode,
    headers: { 'content-type': 'application/json', ...(benutzer ? { 'x-benutzer': benutzer } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

describe('Tagebuch-API', { skip: !url && 'DATABASE_URL nicht gesetzt' }, () => {
  const angelegt = [];

  before(async () => {
    process.env.AUTH_MODUS = 'dev';
    app = await main.erstelleApp();
    await app.listen(0);
    basis = (await app.getUrl()).replace('[::1]', 'localhost');
  });

  after(async () => {
    for (const id of angelegt) await api('admin@uplift.example', 'DELETE', `/api/aktivitaeten/${id}`);
    await app.close();
  });

  it('verlangt einen Zeitraum von höchstens 62 Tagen', async () => {
    assert.equal((await api('ap@uplift.example', 'GET', `/api/aktivitaeten?mandant=${MS}`)).status, 400);
    assert.equal((await api('ap@uplift.example', 'GET', `/api/aktivitaeten?mandant=${MS}&von=${VON}&bis=${plus(montag, 60)}`)).status, 400);
    assert.equal((await api('ap@uplift.example', 'GET', `/api/aktivitaeten?mandant=${MS}&von=gestern&bis=${BIS}`)).status, 400);
  });

  it('Mandantenansicht zeigt nur Einträge dieses Mandanten, "alle" auch Beteiligungen woanders', async () => {
    const ms = await api('ap@uplift.example', 'GET', `/api/aktivitaeten?mandant=${MS}&von=${VON}&bis=${BIS}`);
    assert.equal(ms.status, 200);
    assert.ok(ms.body.every((a) => a.mandant_kurz === 'MS'));
    assert.equal(ms.body.length, 7, '6 aus dem Tagebuch und die Freigabe-Aufgabe aus db/seed/004');

    const alle = await api('ap@uplift.example', 'GET', `/api/aktivitaeten?alle=1&von=${VON}&bis=${BIS}`);
    const ar = alle.body.filter((a) => a.mandant_kurz === 'AR');
    assert.deepEqual(ar.map((a) => a.id), [e(9)], 'Anna sieht von AR nur den Termin, an dem sie teilnimmt');
    assert.equal(ar[0].rechte.bearbeiten, false);
  });

  it('liefert Namen, Teilnehmer und Rechte', async () => {
    const r = await api('ap@uplift.example', 'GET', `/api/aktivitaeten/${e(1)}`);
    assert.equal(r.status, 200);
    assert.equal(r.body.zustaendig, 'Lena Moser');
    assert.deepEqual(r.body.teilnehmer_namen.map((t) => t.name), ['Anna Pichler']);
    assert.equal(r.body.firma, 'Feinkost Huber KG');
    assert.equal(r.body.person, 'Sabine Huber');
    assert.equal(r.body.beginn, '10:00');
    assert.deepEqual(r.body.rechte, { bearbeiten: true, loeschen: false });
  });

  it('nicht sichtbare Einträge gibt es nicht, auch nicht über die ID', async () => {
    assert.equal((await api('ap@uplift.example', 'GET', `/api/aktivitaeten/${e(10)}`)).status, 404);
    assert.equal((await api('ap@uplift.example', 'PATCH', `/api/aktivitaeten/${e(10)}`, { titel: 'x' })).status, 404);
  });

  it('filtert nach Benutzer, Firma und offenen Einträgen', async () => {
    const anna = await api('lm@uplift.example', 'GET', `/api/aktivitaeten?mandant=${MS}&von=${VON}&bis=${BIS}&benutzer=${ANNA}`);
    assert.deepEqual(anna.body.map((a) => a.id).sort(), [e(1), e(2), e(3)]);

    const huber = await api('lm@uplift.example', 'GET', `/api/aktivitaeten?firma=${HUBER}`);
    assert.deepEqual(huber.body.map((a) => a.id), [e(1)]);

    const offen = await api('lm@uplift.example', 'GET', `/api/aktivitaeten?mandant=${MS}&von=${VON}&bis=${BIS}&offen=1`);
    assert.ok(!offen.body.some((a) => a.erledigt || a.typ === 'notiz'));
  });

  it('Belegung zeigt fremde Termine nur als Zeitblock', async () => {
    const r = await api('ap@uplift.example', 'GET', `/api/belegung?von=${VON}&bis=${BIS}&benutzer=${MARKUS},${ANNA}`);
    assert.equal(r.status, 200);
    assert.deepEqual(Object.keys(r.body[0]).sort(), ['beginn', 'benutzer_id', 'datum', 'dauer_min', 'mandant_kurz']);
    assert.equal(r.body.filter((x) => x.benutzer_id === MARKUS).length, 3);
    assert.equal(r.body.filter((x) => x.benutzer_id === ANNA).length, 0, 'Annas eigene Termine sieht sie ohnehin');
  });

  it('Mitarbeiterliste eines Mandanten nur für dessen Leser', async () => {
    const r = await api('ap@uplift.example', 'GET', `/api/benutzer?mandant=${MS}`);
    assert.deepEqual(r.body.map((u) => u.name), ['Admin Test', 'Anna Pichler', 'Jonas Egger', 'Lena Moser']);
    assert.deepEqual((await api('ap@uplift.example', 'GET', `/api/benutzer?mandant=${AR}`)).body, []);
  });

  it('Anlegen, Erledigen und Löschen einer Aufgabe', async () => {
    const neu = await api('ap@uplift.example', 'POST', '/api/aktivitaeten', {
      mandant_id: MS, typ: 'aufgabe', titel: '  Rückruf Huber ', datum: plus(montag, 2), person_id: SABINE, teilnehmer: [LENA],
    });
    assert.equal(neu.status, 201);
    angelegt.push(neu.body.id);
    assert.equal(neu.body.titel, 'Rückruf Huber');
    assert.equal(neu.body.firma_id, HUBER, 'Firma wird aus der Person ergänzt');
    assert.equal(neu.body.zustaendig_id, ANNA);
    assert.deepEqual(neu.body.rechte, { bearbeiten: true, loeschen: true });

    const erledigt = await api('ap@uplift.example', 'PATCH', `/api/aktivitaeten/${neu.body.id}`, { erledigt: true });
    assert.equal(erledigt.status, 200);
    assert.equal(erledigt.body.erledigt, true);
    assert.ok(erledigt.body.erledigt_am);
    assert.equal(erledigt.body.geaendert_von_name, 'Anna Pichler');

    // Jonas ist Leser in MS: sehen ja, ändern und löschen nein.
    assert.equal((await api('je@uplift.example', 'PATCH', `/api/aktivitaeten/${neu.body.id}`, { titel: 'x' })).status, 403);
    assert.equal((await api('je@uplift.example', 'DELETE', `/api/aktivitaeten/${neu.body.id}`)).status, 403);

    assert.equal((await api('ap@uplift.example', 'DELETE', `/api/aktivitaeten/${neu.body.id}`)).status, 204);
    angelegt.pop();
  });

  it('lehnt ungültige Eingaben verständlich ab', async () => {
    const basisWerte = { mandant_id: MS, typ: 'termin', titel: 'Test', datum: plus(montag, 1) };
    const fall = async (extra) => {
      const r = await api('ap@uplift.example', 'POST', '/api/aktivitaeten', { ...basisWerte, ...extra });
      if (r.status === 201) angelegt.push(r.body.id); // unerwartet angelegt: trotzdem aufräumen
      return r;
    };

    assert.equal((await fall({ typ: 'party' })).status, 400);
    assert.equal((await fall({ beginn: '25:00' })).status, 400);
    assert.equal((await fall({ dauer_min: 30 })).status, 400, 'Dauer ohne Beginn');
    assert.equal((await fall({ teilnehmer: 'kein-array' })).status, 400);
    const fremd = await fall({ zustaendig_id: MARKUS });
    assert.equal(fremd.status, 400);
    assert.match(fremd.body.message, /Zuständige/);
    assert.equal((await fall({ firma_id: VOGT })).status, 403, 'Firma aus AR ist für Anna nicht sichtbar');
    assert.equal((await fall({ firma_id: HUBER, person_id: KARL })).status, 403);
    assert.equal((await fall({ mandant_id: AR })).status, 403);
  });
});
