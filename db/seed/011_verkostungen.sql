-- Erfundene Verkostungen für die Website (Migration 024) und Markenlisten (Migration 025). AR (Albert Rauch / R&S) veröffentlicht unter „gourmetscouts“.

insert into app.website_termine (mandant_id, aktiv, kennung, ueberschrift) values
  ('00000000-0000-4000-a000-000000000002', true, 'gourmetscouts', 'Verkostungen im Markt');

-- Markenlisten (Migration 025), erfunden bis auf die eigenen Marken.
insert into app.marke (id, mandant_id, art, name) values
  ('00000000-0000-4000-f900-000000000001', '00000000-0000-4000-a000-000000000002', 'hersteller', 'Merano Speck'),
  ('00000000-0000-4000-f900-000000000002', '00000000-0000-4000-a000-000000000002', 'hersteller', 'Specktron'),
  ('00000000-0000-4000-f900-000000000003', '00000000-0000-4000-a000-000000000002', 'eigenmarke', 'GourmetScouts'),
  ('00000000-0000-4000-f900-000000000004', '00000000-0000-4000-a000-000000000002', 'kunde', 'Vogt Selection'),
  ('00000000-0000-4000-f900-000000000005', '00000000-0000-4000-a000-000000000001', 'hersteller', 'Merano Speck');

insert into app.aktivitaet (id, mandant_id, typ, terminart, website, website_text, titel, beschreibung, datum, beginn, dauer_min, ort,
                            zustaendig_id, firma_id, erstellt_von, herstellermarke_id, eigenmarke_id)
values
  ('00000000-0000-4000-e000-000000000101', '00000000-0000-4000-a000-000000000002', 'termin', 'verkostung', true,
   'Speck aus Naturns direkt vom Stück probieren.', 'Verkostung Südtiroler Speck', 'Intern: 2 kg Ware, Schneidemaschine mitnehmen.',
   current_date + 18, '10:00', 360, 'An der Frischetheke',
   '00000000-0000-4000-b000-000000000002', '00000000-0000-4000-c000-000000000004', '00000000-0000-4000-b000-000000000002',
   '00000000-0000-4000-f900-000000000001', '00000000-0000-4000-f900-000000000003'),
  ('00000000-0000-4000-e000-000000000102', '00000000-0000-4000-a000-000000000002', 'termin', 'verkostung', false,
   null, 'Verkostung (noch nicht bestätigt)', null,
   current_date + 25, '10:00', 240, null,
   '00000000-0000-4000-b000-000000000002', '00000000-0000-4000-c000-000000000004', '00000000-0000-4000-b000-000000000002', null, null);
