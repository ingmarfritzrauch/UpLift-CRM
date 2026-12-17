-- Erfundene Beispieldaten für den Anfragen-Bereich wie in SuperOffice (Überblick, Eigentümer, Notizen, Vorlagen).
-- MS = …a001; Anna Pichler = …b003, Lena Moser = …b001.

update app.anfrage set typ = 'Produktreklamation', eigentuemer_id = '00000000-0000-4000-b000-000000000003', kundennummer = '10077'
 where id = '00000000-0000-4000-f400-000000000001';
update app.anfrage set typ = 'Service' where id = '00000000-0000-4000-f400-000000000002';

insert into app.anfrage (id, mandant_id, betreff, firma_id, kategorie, typ, prioritaet, status, eingang, anliegen, erstellt_von)
values
  ('00000000-0000-4000-f400-000000000003', '00000000-0000-4000-a000-000000000001', 'Etikett falsch gedruckt (MHD fehlt)',
   '00000000-0000-4000-c000-000000000001', 'Reklamation', 'Produktreklamation', 'Hoch', 'Zu bearbeiten', current_date,
   'Auf der letzten Lieferung fehlt auf den Etiketten das MHD. Bitte um Rückmeldung bis Freitag.', '00000000-0000-4000-b000-000000000001');

insert into app.anfrage_nachricht (id, mandant_id, anfrage_id, von, art, intern, text, datum, sekunden, erstellt_von) values
  ('00000000-0000-4000-f410-000000000001', '00000000-0000-4000-a000-000000000001', '00000000-0000-4000-f400-000000000001', 'wir', 'notiz', true,
   '@Lena Moser bitte Gutschrift für zwei Kartons freigeben.', current_date - 2, 120, '00000000-0000-4000-b000-000000000003');

insert into app.anfrage_erwaehnung (mandant_id, anfrage_id, nachricht_id, benutzer_id, von_id) values
  ('00000000-0000-4000-a000-000000000001', '00000000-0000-4000-f400-000000000001', '00000000-0000-4000-f410-000000000001',
   '00000000-0000-4000-b000-000000000001', '00000000-0000-4000-b000-000000000003');

insert into app.antwortvorlage (mandant_id, name, text, erstellt_von) values
  ('00000000-0000-4000-a000-000000000001', 'Eingangsbestätigung',
   E'Hallo {vorname},\n\nhiermit bestätigen wir den Erhalt Ihrer Anfrage mit dem Titel „{betreff}“ und der Fallnummer {id}.\nDie Anfrage wird schnellstmöglich bearbeitet.\n\nMit freundlichen Grüßen\n{ich}',
   '00000000-0000-4000-b000-000000000001'),
  ('00000000-0000-4000-a000-000000000001', 'Gutschrift veranlasst',
   E'Hallo {vorname},\n\ndie Gutschrift zu Ihrer Reklamation ({id}) ist veranlasst.\n\nMit freundlichen Grüßen\n{ich}',
   '00000000-0000-4000-b000-000000000001');
