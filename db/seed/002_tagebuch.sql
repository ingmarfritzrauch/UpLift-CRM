-- Erfundene Tagebuch-Einträge rund um die aktuelle Woche.
-- Lena (…b001) MS-Leiterin, Markus (…b002) AR-Leiter, Anna (…b003) MS-Vertrieb.

with w as (select current_date - (extract(isodow from current_date)::int - 1) as mo, current_date as heute)
insert into app.aktivitaet (id, mandant_id, typ, titel, datum, beginn, dauer_min, ort, erledigt, zustaendig_id, teilnehmer, firma_id, person_id, erstellt_von, beschreibung)
select x.id::uuid, x.m::uuid, x.typ::app.aktivitaet_typ, x.titel, x.datum, x.beginn::time, x.dauer, x.ort, x.erl, x.zust::uuid, x.teil::uuid[], x.firma::uuid, x.person::uuid, x.zust::uuid, x.text
from w, lateral (values
  -- Merano Speck
  ('00000000-0000-4000-e000-000000000001', '00000000-0000-4000-a000-000000000001', 'termin',    'Jahresgespräch 2027',               w.mo + 1,    '10:00', 60,  'Bei Feinkost Huber, München', false, '00000000-0000-4000-b000-000000000001', '{00000000-0000-4000-b000-000000000003}', '00000000-0000-4000-c000-000000000001', '00000000-0000-4000-d000-000000000001', 'Jahresmengen und Aktionen 2027 besprechen.'),
  ('00000000-0000-4000-e000-000000000002', '00000000-0000-4000-a000-000000000001', 'telefonat', 'Nachfassen Angebot Specktron',      w.heute,     '14:00', 15,  null, false, '00000000-0000-4000-b000-000000000003', '{}', '00000000-0000-4000-c000-000000000002', '00000000-0000-4000-d000-000000000003', null),
  ('00000000-0000-4000-e000-000000000003', '00000000-0000-4000-a000-000000000001', 'aufgabe',   'Muster Alpiana versenden',          w.heute + 1, null,    null, null, false, '00000000-0000-4000-b000-000000000003', '{}', '00000000-0000-4000-c000-000000000003', null, null),
  ('00000000-0000-4000-e000-000000000004', '00000000-0000-4000-a000-000000000001', 'aufgabe',   'Preisliste 2027 an Bestandskunden', w.heute - 2, null,    null, null, false, '00000000-0000-4000-b000-000000000001', '{}', null, null, null),
  ('00000000-0000-4000-e000-000000000005', '00000000-0000-4000-a000-000000000001', 'notiz',     'Reklamation telefonisch aufgenommen', w.heute - 3, '11:15', null, null, true, '00000000-0000-4000-b000-000000000001', '{}', '00000000-0000-4000-c000-000000000003', null, 'Eine Lieferung Speck zu warm angekommen, Gutschrift zugesagt.'),
  -- Aktivität in MS zur freigegebenen Firma von AR: gehört MS
  ('00000000-0000-4000-e000-000000000006', '00000000-0000-4000-a000-000000000001', 'termin',    'Abstimmung Lohnräucherung Januar',  w.mo + 3,    '13:00', 60,  'Räucherei Oberhofer, Meran', false, '00000000-0000-4000-b000-000000000001', '{}', '00000000-0000-4000-c000-000000000006', '00000000-0000-4000-d000-000000000005', null),
  -- Albert Rauch / R&S
  ('00000000-0000-4000-e000-000000000007', '00000000-0000-4000-a000-000000000002', 'termin',    'Besuch Delikatessen Vogt',          w.mo + 2,    '15:00', 90,  'Köln', false, '00000000-0000-4000-b000-000000000002', '{}', '00000000-0000-4000-c000-000000000004', '00000000-0000-4000-d000-000000000004', null),
  ('00000000-0000-4000-e000-000000000008', '00000000-0000-4000-a000-000000000002', 'telefonat', 'Bedarf Silvester klären',           w.heute,     '16:00', 15,  null, false, '00000000-0000-4000-b000-000000000002', '{}', '00000000-0000-4000-c000-000000000005', null, null),
  -- AR-Termin mit Anna (MS) als Teilnehmerin: Anna sieht ihn, obwohl sie in AR keine Rechte hat
  ('00000000-0000-4000-e000-000000000009', '00000000-0000-4000-a000-000000000002', 'termin',    'Messevorbereitung Gourmet 2027',    w.mo + 3,    '09:00', 120, 'Showroom', false, '00000000-0000-4000-b000-000000000002', '{00000000-0000-4000-b000-000000000003}', null, null, null),
  -- Interner AR-Termin: für Anna in der Gruppenansicht nur "belegt"
  ('00000000-0000-4000-e000-000000000010', '00000000-0000-4000-a000-000000000002', 'termin',    'Interne Planung AR',                w.mo + 1,    '08:00', 60,  null, false, '00000000-0000-4000-b000-000000000002', '{}', null, null, 'Vertraulich: Konditionen 2027.')
) as x(id, m, typ, titel, datum, beginn, dauer, ort, erl, zust, teil, firma, person, text);
