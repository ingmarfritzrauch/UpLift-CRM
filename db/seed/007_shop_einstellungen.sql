-- Erfundene Beispieldaten: Aussehen und Kollektionen der Medien-Shops von Oberland und Fleigro.

insert into app.shop_einstellung (mandant_id, aktiv, gaeste, titel, einleitung, farbe, domains) values
  ('00000000-0000-4000-a000-000000000005', true, true, 'Medien-Shop Oberland',
   'Produktfotos, Freisteller und Stimmungsbilder für unsere Handelspartner. Nach der Freischaltung können Sie alle Medien mit gültiger Lizenz herunterladen.',
   '#2e7d32', '{https://www.oberland.example}'),
  ('00000000-0000-4000-a000-000000000006', true, false, 'Bilderdienst Fleigro', 'Bilder für unsere Kunden im Handel.', '#c25e00', '{}')
on conflict (mandant_id) do nothing;

insert into app.shop_kollektion (id, mandant_id, name, beschreibung, schlagwort, reihenfolge) values
  ('00000000-0000-4000-f800-000000000001', '00000000-0000-4000-a000-000000000005', 'Speck', 'Südtiroler Speck in allen Varianten', 'Speck', 1),
  ('00000000-0000-4000-f800-000000000002', '00000000-0000-4000-a000-000000000005', 'Freisteller', 'Produkte freigestellt für Prospekt und Web', 'Freisteller', 2),
  ('00000000-0000-4000-f800-000000000003', '00000000-0000-4000-a000-000000000005', 'Merafino', 'Alle Bilder der Marke Merafino', 'Merafino', 3),
  ('00000000-0000-4000-f800-000000000004', '00000000-0000-4000-a000-000000000006', 'Frischfleisch', null, 'Frischfleisch', 1)
on conflict (id) do nothing;
