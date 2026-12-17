-- Erfundene Verkäufe und Anfragen (wie im Prototyp). MS = …a001, AR = …a002.
-- Braucht Migration 017 (Alternativen im Angebot).
-- Lena (…b001) MS-Leiterin, Markus (…b002) AR-Leiter, Anna (…b003) MS-Vertrieb.

insert into app.verkauf (id, mandant_id, titel, firma_id, person_id, kundenkonto_id, projekt_id, phase, wahrscheinlichkeit,
                         abschluss_bis, betrag, besitzer_id, erstellt_von, notiz)
select x.id::uuid, x.m::uuid, x.titel, x.f::uuid, x.p::uuid,
       (select k.id from app.kundenkonto k where k.firma_id = x.f::uuid and k.mandant_id = x.m::uuid order by k.nummer limit 1),
       x.pr::uuid, x.phase, x.w, current_date + x.tage, x.betrag, x.b::uuid, x.b::uuid, x.notiz
from (values
  ('00000000-0000-4000-f300-000000000001', '00000000-0000-4000-a000-000000000001', 'Jahresvertrag Frischetheke', '00000000-0000-4000-c000-000000000001',
   '00000000-0000-4000-d000-000000000002', null, 'Verhandlungsphase', 60, 20, null::numeric, '00000000-0000-4000-b000-000000000003', 'Preise für 2027 stehen.'),
  ('00000000-0000-4000-f300-000000000002', '00000000-0000-4000-a000-000000000001', 'Erstlistung Alpenmarkt', '00000000-0000-4000-c000-000000000002',
   '00000000-0000-4000-d000-000000000003', '00000000-0000-4000-f200-000000000001', 'Angebotsphase', 30, 14, 1600, '00000000-0000-4000-b000-000000000003', null),
  ('00000000-0000-4000-f300-000000000003', '00000000-0000-4000-a000-000000000002', 'Silvester-Buffet Hotel Seeblick', '00000000-0000-4000-c000-000000000005',
   null, null, 'Ausarbeitungsphase', 20, 10, 1800, '00000000-0000-4000-b000-000000000002', null)
) as x(id, m, titel, f, p, pr, phase, w, tage, betrag, b, notiz);

insert into app.verkauf_alternative (id, mandant_id, verkauf_id, name, favorit, reihe) values
  ('00000000-0000-4000-f310-000000000001', '00000000-0000-4000-a000-000000000001', '00000000-0000-4000-f300-000000000001', 'Angebot', true, 1);

insert into app.verkauf_position (mandant_id, verkauf_id, alternative_id, reihe, artikel, menge, preis) values
  ('00000000-0000-4000-a000-000000000001', '00000000-0000-4000-f300-000000000001', '00000000-0000-4000-f310-000000000001', 1, 'Speck g.g.A., Stück 800 g', 240, 21.90),
  ('00000000-0000-4000-a000-000000000001', '00000000-0000-4000-f300-000000000001', '00000000-0000-4000-f310-000000000001', 2, 'Alpenschinken, 350 g', 300, 8.40);

insert into app.anfrage (id, mandant_id, betreff, firma_id, person_id, verkauf_id, kategorie, prioritaet, status, eingang, anliegen, erstellt_von)
values
  ('00000000-0000-4000-f400-000000000001', '00000000-0000-4000-a000-000000000001', 'Reklamation Lieferung', '00000000-0000-4000-c000-000000000001',
   '00000000-0000-4000-d000-000000000002', '00000000-0000-4000-f300-000000000001', 'Reklamation', 'Hoch', 'Zu bearbeiten', current_date - 3,
   'Zwei Kartons Alpenschinken mit beschädigter Folie angekommen.', '00000000-0000-4000-b000-000000000003'),
  ('00000000-0000-4000-f400-000000000002', '00000000-0000-4000-a000-000000000001', 'Muster für Neueröffnung', '00000000-0000-4000-c000-000000000002',
   null, null, 'Muster', 'Normal', 'Zu bearbeiten', current_date - 1, 'Bitte Muster der Thekenware für die Eröffnung im März.', '00000000-0000-4000-b000-000000000003');

insert into app.anfrage_nachricht (mandant_id, anfrage_id, von, text, datum, erstellt_von) values
  ('00000000-0000-4000-a000-000000000001', '00000000-0000-4000-f400-000000000001', 'wir',
   'Ersatz ist veranlasst, die beschädigte Ware holen wir am Donnerstag ab.', current_date - 3, '00000000-0000-4000-b000-000000000003');
