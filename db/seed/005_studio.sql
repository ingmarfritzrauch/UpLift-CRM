-- Erfundene Beispieldaten für Studio und die Foto-Schnittstelle.
-- Zwei weitere Mandanten wie im Prototyp (Oberland und Fleigro), damit die Schnittstelle je Mandant
-- getestet werden kann. Die Bilder sind winzige Platzhalter.

insert into app.mandant (id, name, kurz, farbe) values
  ('00000000-0000-4000-a000-000000000005', 'Oberland GmbH', 'OL', '#2e7d32'),
  ('00000000-0000-4000-a000-000000000006', 'Fleigro GmbH',  'FG', '#c25e00')
on conflict (id) do nothing;

insert into app.benutzer_mandant (benutzer_id, mandant_id, rolle) values
  ('00000000-0000-4000-b000-000000000005', '00000000-0000-4000-a000-000000000005', 'administrator'),
  ('00000000-0000-4000-b000-000000000005', '00000000-0000-4000-a000-000000000006', 'administrator'),
  ('00000000-0000-4000-b000-000000000002', '00000000-0000-4000-a000-000000000005', 'mandantenleiter')
on conflict do nothing;

with bild(b) as (select decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==', 'base64'))
insert into app.medium (id, mandant_id, mandanten, titel, datei_name, mime_typ, groesse, sha256, inhalt, artikelnummern, schlagwoerter, marke, urheber, erstellt_von)
select v.id::uuid, v.mandant::uuid, v.mandanten::uuid[], v.titel, v.datei, 'image/png', length(x), encode(sha256(x), 'hex'), x,
       v.artikel::text[], v.tags::text[], v.marke, v.urheber, '00000000-0000-4000-b000-000000000005'
from (values
  ('00000000-0000-4000-f500-000000000001', '00000000-0000-4000-a000-000000000005', '{00000000-0000-4000-a000-000000000006}',
   'Bauernspeck am Stück', '10012_bauernspeck.png', '{10012}', '{Speck,Freisteller}', 'Merafino', 'Studio Meran', 1),
  ('00000000-0000-4000-f500-000000000002', '00000000-0000-4000-a000-000000000005', '{}',
   'Kaminwurzen 4er', '10045_kaminwurzen.png', '{10045}', '{Wurst}', 'Alpiana', 'Studio Meran', 2),
  ('00000000-0000-4000-f500-000000000003', '00000000-0000-4000-a000-000000000005', '{}',
   'Schinken Theke (alt)', '10077_schinken.png', '{10077}', '{Schinken}', 'Alpiana', 'Agentur Nord', 3),
  ('00000000-0000-4000-f500-000000000004', '00000000-0000-4000-a000-000000000006', '{}',
   'Hackfleisch gemischt 500 g', '20031_hack.png', '{20031}', '{Frischfleisch}', null, 'Fotograf Berger', 4)
) as v(id, mandant, mandanten, titel, datei, artikel, tags, marke, urheber, n)
cross join bild
cross join lateral (select bild.b || convert_to(v.n::text, 'UTF8') as x) y;

insert into app.lizenz (id, mandant_id, bezeichnung, rechteinhaber, bildnachweis, gueltig_von, gueltig_bis, kanaele, erstellt_von) values
  ('00000000-0000-4000-f600-000000000001', '00000000-0000-4000-a000-000000000005', 'Buyout Produktfotos 2026', 'Studio Meran',
   'Foto: Studio Meran', current_date - 200, null, '{Website,Verpackung,Handel & Kunden}', '00000000-0000-4000-b000-000000000005'),
  ('00000000-0000-4000-f600-000000000002', '00000000-0000-4000-a000-000000000005', 'Agentur Nord, Kampagne 2024', 'Agentur Nord',
   'Foto: Agentur Nord', current_date - 800, current_date - 10, '{Print}', '00000000-0000-4000-b000-000000000005'),
  ('00000000-0000-4000-f600-000000000003', '00000000-0000-4000-a000-000000000006', 'Fotograf Berger, 2 Jahre', 'Fotograf Berger',
   'Foto: M. Berger', current_date - 30, current_date + 30, '{Website,Handel & Kunden}', '00000000-0000-4000-b000-000000000005');

insert into app.medium_lizenz (medium_id, lizenz_id) values
  ('00000000-0000-4000-f500-000000000001', '00000000-0000-4000-f600-000000000001'),
  ('00000000-0000-4000-f500-000000000002', '00000000-0000-4000-f600-000000000001'),
  ('00000000-0000-4000-f500-000000000003', '00000000-0000-4000-f600-000000000002'),
  ('00000000-0000-4000-f500-000000000004', '00000000-0000-4000-f600-000000000003');
