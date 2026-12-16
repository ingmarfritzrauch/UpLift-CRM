-- Erfundene Beispieldaten für Entwicklung und Tests. Keine echten Kunden.
-- Mandanten nach Empfehlung im Konzept: Albert Rauch und R&S als ein gemeinsamer Mandant;
-- welche Gesellschaft fakturiert, steht am Kundenkonto.

insert into app.mandant (id, name, kurz, farbe) values
  ('00000000-0000-4000-a000-000000000001', 'Merano Speck AG / S.P.A.', 'MS', '#b4232c'),
  ('00000000-0000-4000-a000-000000000002', 'Albert Rauch GmbH / R&S Vertriebs GmbH', 'AR', '#1d2bd8');

insert into app.benutzer (id, name, email, kuerzel) values
  ('00000000-0000-4000-b000-000000000001', 'Lena Moser',     'lm@uplift.example',  'LM'),
  ('00000000-0000-4000-b000-000000000002', 'Markus Steiner', 'mst@uplift.example', 'MST'),
  ('00000000-0000-4000-b000-000000000003', 'Anna Pichler',   'ap@uplift.example',  'AP'),
  ('00000000-0000-4000-b000-000000000004', 'Jonas Egger',    'je@uplift.example',  'JE'),
  ('00000000-0000-4000-b000-000000000005', 'Admin Test',     'admin@uplift.example', 'ADM');

insert into app.benutzer_mandant (benutzer_id, mandant_id, rolle) values
  ('00000000-0000-4000-b000-000000000001', '00000000-0000-4000-a000-000000000001', 'mandantenleiter'),
  ('00000000-0000-4000-b000-000000000001', '00000000-0000-4000-a000-000000000002', 'leser'),
  ('00000000-0000-4000-b000-000000000002', '00000000-0000-4000-a000-000000000002', 'mandantenleiter'),
  ('00000000-0000-4000-b000-000000000003', '00000000-0000-4000-a000-000000000001', 'vertrieb'),
  ('00000000-0000-4000-b000-000000000004', '00000000-0000-4000-a000-000000000001', 'leser'),
  ('00000000-0000-4000-b000-000000000005', '00000000-0000-4000-a000-000000000001', 'administrator'),
  ('00000000-0000-4000-b000-000000000005', '00000000-0000-4000-a000-000000000002', 'administrator');

insert into app.firma (id, mandant_id, name, kategorie, strasse, plz, ort, land, telefon, email, web, betreuer_id, erstellt_von, notiz) values
  ('00000000-0000-4000-c000-000000000001', '00000000-0000-4000-a000-000000000001', 'Feinkost Huber KG', 'Kunde Handel', 'Viktualienweg 12', '80331', 'München', 'DE', '+49 89 1234560', 'einkauf@feinkost-huber.example', 'feinkost-huber.example', '00000000-0000-4000-b000-000000000001', '00000000-0000-4000-b000-000000000001', 'Frischetheke mit 14 m Bedienfläche.'),
  ('00000000-0000-4000-c000-000000000002', '00000000-0000-4000-a000-000000000001', 'Alpenmarkt Brenner GmbH', 'Kunde Handel', 'Innstraße 4', '83022', 'Rosenheim', 'DE', '+49 8031 555100', 'info@alpenmarkt.example', null, '00000000-0000-4000-b000-000000000003', '00000000-0000-4000-b000-000000000003', null),
  ('00000000-0000-4000-c000-000000000003', '00000000-0000-4000-a000-000000000001', 'Metzgerei Lanz', 'Kunde Gastronomie', 'Laubengasse 8', '39100', 'Bozen', 'IT', '+39 0471 123456', 'lanz@metzgerei.example', null, '00000000-0000-4000-b000-000000000001', '00000000-0000-4000-b000-000000000001', null),
  ('00000000-0000-4000-c000-000000000004', '00000000-0000-4000-a000-000000000002', 'Delikatessen Vogt', 'Kunde Handel', 'Ehrenstraße 21', '50672', 'Köln', 'DE', '+49 221 445566', 'info@vogt-delikatessen.example', null, '00000000-0000-4000-b000-000000000002', '00000000-0000-4000-b000-000000000002', null),
  ('00000000-0000-4000-c000-000000000005', '00000000-0000-4000-a000-000000000002', 'Hotel Seeblick', 'Kunde Gastronomie', 'Uferpromenade 10', '88131', 'Lindau', 'DE', '+49 8382 99880', 'kueche@seeblick.example', 'seeblick.example', '00000000-0000-4000-b000-000000000002', '00000000-0000-4000-b000-000000000002', null),
  ('00000000-0000-4000-c000-000000000006', '00000000-0000-4000-a000-000000000002', 'Räucherei Oberhofer', 'Partner', 'Gewerbezone 5', '39012', 'Meran', 'IT', '+39 0473 210000', 'info@oberhofer.example', null, '00000000-0000-4000-b000-000000000002', '00000000-0000-4000-b000-000000000002', 'Lohnräucherung, Kapazität nach Absprache.');

insert into app.kontaktperson (id, mandant_id, firma_id, anrede, vorname, nachname, funktion, telefon, email, erstellt_von) values
  ('00000000-0000-4000-d000-000000000001', '00000000-0000-4000-a000-000000000001', '00000000-0000-4000-c000-000000000001', 'Frau',  'Sabine', 'Huber',     'Inhaberin',            '+49 89 1234561',  's.huber@feinkost-huber.example', '00000000-0000-4000-b000-000000000001'),
  ('00000000-0000-4000-d000-000000000002', '00000000-0000-4000-a000-000000000001', '00000000-0000-4000-c000-000000000001', 'Herrn', 'Jonas',  'Wirth',     'Leitung Frischetheke', '+49 89 1234565',  'j.wirth@feinkost-huber.example', '00000000-0000-4000-b000-000000000001'),
  ('00000000-0000-4000-d000-000000000003', '00000000-0000-4000-a000-000000000001', '00000000-0000-4000-c000-000000000002', 'Frau',  'Petra',  'Brenner',   'Geschäftsführung',     '+49 8031 555101', 'p.brenner@alpenmarkt.example',   '00000000-0000-4000-b000-000000000003'),
  ('00000000-0000-4000-d000-000000000004', '00000000-0000-4000-a000-000000000002', '00000000-0000-4000-c000-000000000004', 'Herrn', 'Karl',   'Vogt',      'Inhaber',              '+49 221 445567',  'karl@vogt-delikatessen.example', '00000000-0000-4000-b000-000000000002'),
  ('00000000-0000-4000-d000-000000000005', '00000000-0000-4000-a000-000000000002', '00000000-0000-4000-c000-000000000006', 'Herrn', 'Martin', 'Oberhofer', 'Betriebsleitung',      '+39 0473 210001', 'martin@oberhofer.example',       '00000000-0000-4000-b000-000000000002');

insert into app.kundenkonto (mandant_id, firma_id, nummer, gesellschaft, bereich, preisliste) values
  ('00000000-0000-4000-a000-000000000001', '00000000-0000-4000-c000-000000000001', 'D10234', 'MS',  'Wurst und Schinken', 'PL-10234'),
  ('00000000-0000-4000-a000-000000000002', '00000000-0000-4000-c000-000000000004', 'D20115', 'R&S', 'Wurst und Schinken', 'PL-20115'),
  ('00000000-0000-4000-a000-000000000002', '00000000-0000-4000-c000-000000000004', 'D20116', 'R&S', 'Frischfleisch',      'PL-20116'),
  ('00000000-0000-4000-a000-000000000002', '00000000-0000-4000-c000-000000000005', 'D10340', 'AR',  'Frischfleisch',      'PL-10340');

-- Räucherei Oberhofer (AR) ist für Merano Speck zum Bearbeiten freigegeben, inklusive Personen.
insert into app.freigabe (typ, datensatz_id, von_mandant, an_mandant, recht, inkl_personen, erteilt_von) values
  ('firma', '00000000-0000-4000-c000-000000000006', '00000000-0000-4000-a000-000000000002', '00000000-0000-4000-a000-000000000001', 'bearbeiten', true, '00000000-0000-4000-b000-000000000002');
