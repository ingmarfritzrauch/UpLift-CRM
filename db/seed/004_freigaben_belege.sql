-- Freigabe-Antrag, fehlender Beleg und ein offener Beleg im Eingang (erfundene Beispieldaten).
-- Anna (…b003, Vertrieb) beantragt für „Fachmesse Köln“ (Projektleitung Lena) einen Auftrag über der Freigabegrenze.
insert into app.projekt_kosten (id, mandant_id, projekt_id, typ, datum, beschreibung, kostenart, betrag, lieferant_name, erwartet, status, zahlweg, ausfuehrend_id, erstellt_von)
values
  ('00000000-0000-4000-f300-000000000005', '00000000-0000-4000-a000-000000000001', '00000000-0000-4000-f200-000000000001', 'auftrag',
   current_date - 2, 'Hostessen für zwei Messetage', 'Personal', 1400, 'Event Personal (Beispiel)', current_date + 30, 'beantragt', 'rechnung',
   '00000000-0000-4000-b000-000000000003', '00000000-0000-4000-b000-000000000003'),
  -- Freigegeben, Beleg seit fünf Tagen überfällig.
  ('00000000-0000-4000-f300-000000000006', '00000000-0000-4000-a000-000000000001', '00000000-0000-4000-f200-000000000002', 'auftrag',
   current_date - 20, 'Flyer DIN A5, 2.000 Stück', 'Einladungen und Werbemittel', 780, 'Druckerei Beispiel GmbH', current_date - 5, 'freigegeben', 'rechnung',
   '00000000-0000-4000-b000-000000000003', '00000000-0000-4000-b000-000000000003');

-- Die passende Rechnung liegt im Belegeingang, schon mit Angaben, aber noch nicht zugeordnet.
insert into app.beleg (id, mandant_id, datei_name, mime_typ, groesse, sha256, inhalt, lieferant_name, rechnungsnr, datum, netto, mwst_satz, brutto,
                       projekt_id, auftrag_id, erstellt_von)
select '00000000-0000-4000-f400-000000000001', '00000000-0000-4000-a000-000000000001', 'Rechnung_Druckerei_Beispiel.pdf', 'application/pdf',
       length(d), encode(sha256(d), 'hex'), d, 'Druckerei Beispiel GmbH', 'DB-2026-4711', current_date - 1, 780, 19, 928.20,
       '00000000-0000-4000-f200-000000000002', '00000000-0000-4000-f300-000000000006', '00000000-0000-4000-b000-000000000003'
from (select decode('JVBERi0xLjQKMSAwIG9iago8PCAvVHlwZSAvQ2F0YWxvZyAvUGFnZXMgMiAwIFIgPj4KZW5kb2JqCjIgMCBvYmoKPDwgL1R5cGUgL1BhZ2VzIC9LaWRzIFszIDAgUl0gL0NvdW50IDEgPj4KZW5kb2JqCjMgMCBvYmoKPDwgL1R5cGUgL1BhZ2UgL1BhcmVudCAyIDAgUiAvTWVkaWFCb3ggWzAgMCA1OTUgODQyXSAvUmVzb3VyY2VzIDw8IC9Gb250IDw8IC9GMSA1IDAgUiA+PiA+PiAvQ29udGVudHMgNCAwIFIgPj4KZW5kb2JqCjQgMCBvYmoKPDwgL0xlbmd0aCAzMjAgPj4Kc3RyZWFtCkJUIC9GMSAxMiBUZiA2MCA3ODAgVGQgMTYgVEwKKERydWNrZXJlaSBCZWlzcGllbCBHbWJIIC0gV2Vya3N0cmFzc2UgMTIgLSA5NDAzMiBQYXNzYXUpIFRqIFQqCihSZWNobnVuZyBOci4gREItMjAyNi00NzExKSBUaiBUKgooSWhyZSBCZXN0ZWxsdW5nOiBGbHllciBESU4gQTUsIDIuMDAwIFN0dWVjaykgVGogVCoKKFN1bW1lIG5ldHRvIDc4MCwwMCBFVVIpIFRqIFQqCigxOSAlIE13U3QgMTQ4LDIwIEVVUikgVGogVCoKKEdlc2FtdGJldHJhZyA5MjgsMjAgRVVSKSBUaiBUKgooRXJmdW5kZW5lIEJlaXNwaWVscmVjaG51bmcgZnVlciBUZXN0cy4pIFRqIFQqCkVUCmVuZHN0cmVhbQplbmRvYmoKNSAwIG9iago8PCAvVHlwZSAvRm9udCAvU3VidHlwZSAvVHlwZTEgL0Jhc2VGb250IC9IZWx2ZXRpY2EgPj4KZW5kb2JqCnhyZWYKMCA2CjAwMDAwMDAwMDAgNjU1MzUgZiAKMDAwMDAwMDAwOSAwMDAwMCBuIAowMDAwMDAwMDU4IDAwMDAwIG4gCjAwMDAwMDAxMTUgMDAwMDAgbiAKMDAwMDAwMDI0MSAwMDAwMCBuIAowMDAwMDAwNjEyIDAwMDAwIG4gCnRyYWlsZXIKPDwgL1NpemUgNiAvUm9vdCAxIDAgUiA+PgpzdGFydHhyZWYKNjgyCiUlRU9GCg==', 'base64') as d) x;
