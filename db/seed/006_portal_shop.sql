-- Erfundene Beispieldaten für das Portal (externe Uploads) und den Medien-Shop.
-- Die Konten haben kein Passwort: Zum Ausprobieren intern freigeben und einen Einladungslink erzeugen.

insert into app.nutzungslizenz (mandant_id, version, titel, text, erstellt_von) values
  ('00000000-0000-4000-a000-000000000005', 0, 'Nutzungslizenz Medien-Shop Oberland',
   E'1. Die Medien dürfen nur für die Bewerbung und den Verkauf von Produkten der Oberland GmbH genutzt werden.\n'
   '2. Es gelten zusätzlich die Bedingungen der Lizenz des jeweiligen Mediums (Kanäle, Laufzeit, Bildnachweis).\n'
   '3. Bearbeitungen sind nur in üblichem Umfang erlaubt (Zuschnitt, Größe, Farbkorrektur); Freisteller nicht verfremden.\n'
   '4. Eine Weitergabe an Dritte ist nur an beauftragte Dienstleister (z. B. Druckerei, Agentur) für diesen Zweck erlaubt.\n'
   '5. Nach Ablauf der Lizenz dürfen die Medien nicht mehr neu veröffentlicht werden.',
   '00000000-0000-4000-b000-000000000005'),
  ('00000000-0000-4000-a000-000000000006', 0, 'Nutzungslizenz Medien-Shop Fleigro',
   E'1. Nutzung nur für Produkte der Fleigro GmbH im eigenen Handel.\n2. Bildnachweis wie angegeben nennen.\n'
   '3. Es gelten zusätzlich die Bedingungen der Lizenz des jeweiligen Mediums.',
   '00000000-0000-4000-b000-000000000005');

update app.medium set shop = true
where id in ('00000000-0000-4000-f500-000000000001', '00000000-0000-4000-f500-000000000002', '00000000-0000-4000-f500-000000000004');

insert into app.extern_konto (id, mandant_id, rolle, name, firma, email, telefon, nachricht, status, herkunft, lizenz_id, erstellt_von) values
  ('00000000-0000-4000-f700-000000000001', '00000000-0000-4000-a000-000000000005', 'fotograf', 'Maria Hofer', 'Studio Meran',
   'hofer@studio-meran.example', null, 'Wir liefern die neuen Freisteller für die Speck-Linie.', 'beantragt', 'portal',
   '00000000-0000-4000-f600-000000000001', null),
  ('00000000-0000-4000-f700-000000000002', '00000000-0000-4000-a000-000000000005', 'kunde', 'Peter Gruber', 'Feinkost Gruber KG',
   'einkauf@feinkost-gruber.example', '+43 512 000000', 'Brauchen Produktbilder für unseren Webshop.', 'beantragt', 'portal', null, null),
  ('00000000-0000-4000-f700-000000000003', '00000000-0000-4000-a000-000000000005', 'agentur', 'Tom Weiss', 'Agentur Nord',
   'tom@agentur-nord.example', null, null, 'gesperrt', 'intern', null, '00000000-0000-4000-b000-000000000005')
on conflict (id) do nothing;
