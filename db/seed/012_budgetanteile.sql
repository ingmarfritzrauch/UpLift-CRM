-- Budgetanteile je Mitarbeiter (erfundene Beispieldaten): „Fachmesse Köln“ (Projektleitung Lena) verteilt Anteile an Anna und Jonas.
-- Jonas ist im Mandanten nur Leser und erfasst seine Ausgaben unter „Mein Budget“.
insert into app.projekt_anteil (mandant_id, projekt_id, benutzer_id, betrag, notiz, erstellt_von) values
  ('00000000-0000-4000-a000-000000000001', '00000000-0000-4000-f200-000000000001', '00000000-0000-4000-b000-000000000003', 800, 'Deko und Verkostungsmaterial', '00000000-0000-4000-b000-000000000001'),
  ('00000000-0000-4000-a000-000000000001', '00000000-0000-4000-f200-000000000001', '00000000-0000-4000-b000-000000000004', 1500, 'Baumarkt Standbau', '00000000-0000-4000-b000-000000000001');
