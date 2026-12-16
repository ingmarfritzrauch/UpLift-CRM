-- Erfundene Projekte mit Kosten und Marketing-Budgets für das laufende Jahr.
-- Lena (…b001) MS-Leiterin, Markus (…b002) AR-Leiter, Anna (…b003) MS-Vertrieb.

insert into app.marketing_budget (id, mandant_id, jahr, name, betrag, verantwortlich_id, erstellt_von)
select x.id::uuid, x.m::uuid, extract(year from current_date)::int, x.name, x.betrag, x.v::uuid, x.v::uuid
from (values
  ('00000000-0000-4000-f100-000000000001', '00000000-0000-4000-a000-000000000001', 'Messen',          60000, '00000000-0000-4000-b000-000000000001'),
  ('00000000-0000-4000-f100-000000000002', '00000000-0000-4000-a000-000000000001', 'Online-Werbung',  25000, '00000000-0000-4000-b000-000000000001'),
  ('00000000-0000-4000-f100-000000000003', '00000000-0000-4000-a000-000000000001', 'Verkaufsförderung', 15000, '00000000-0000-4000-b000-000000000001'),
  ('00000000-0000-4000-f100-000000000004', '00000000-0000-4000-a000-000000000002', 'Messen',          30000, '00000000-0000-4000-b000-000000000002')
) as x(id, m, name, betrag, v);

insert into app.projekt (id, mandant_id, name, projektart_id, phase, status, start, ende, verantwortlich_id, budget, marketing_budget_id, erstellt_von, notiz)
select x.id::uuid, x.m::uuid, x.name, (select id from app.projektart where name = x.art), x.phase, x.status::app.projekt_status,
       make_date(extract(year from current_date)::int, x.sm, 1), make_date(extract(year from current_date)::int, x.em, 28),
       x.v::uuid, x.budget, x.mb::uuid, x.v::uuid, x.notiz
from (values
  ('00000000-0000-4000-f200-000000000001', '00000000-0000-4000-a000-000000000001', 'Fachmesse Köln',              'Messe',             'Vorbereitung', 'laufend',  3, 10, '00000000-0000-4000-b000-000000000001', 42000, '00000000-0000-4000-f100-000000000001', 'Gemeinschaftsstand mit Verkostung.'),
  ('00000000-0000-4000-f200-000000000002', '00000000-0000-4000-a000-000000000001', 'Speckfest Bozen',         'Messe',             'Planung',      'planung',  6, 11, '00000000-0000-4000-b000-000000000003', 12000, '00000000-0000-4000-f100-000000000001', null),
  ('00000000-0000-4000-f200-000000000003', '00000000-0000-4000-a000-000000000001', 'Social Media Herbst',     'Marketingkampagne', 'Umsetzung',    'laufend',  8, 12, '00000000-0000-4000-b000-000000000001', 18000, '00000000-0000-4000-f100-000000000002', null),
  ('00000000-0000-4000-f200-000000000004', '00000000-0000-4000-a000-000000000002', 'Feinkostmesse Stuttgart', 'Messe',             'Anmeldung',    'laufend',  4, 11, '00000000-0000-4000-b000-000000000002', 25000, '00000000-0000-4000-f100-000000000004', null)
) as x(id, m, name, art, phase, status, sm, em, v, budget, mb, notiz);

-- Aufträge zuerst, damit Rechnungen darauf zeigen können.
insert into app.projekt_kosten (id, mandant_id, projekt_id, typ, datum, beschreibung, kostenart, betrag, lieferant_name, erwartet, status, erstellt_von)
select x.id::uuid, x.m::uuid, x.p::uuid, 'auftrag', current_date - x.vor, x.text, x.art, x.betrag, x.lief, current_date + x.erw, x.st::app.auftrag_status, x.v::uuid
from (values
  ('00000000-0000-4000-f300-000000000001', '00000000-0000-4000-a000-000000000001', '00000000-0000-4000-f200-000000000001', 60, 'Standbau 48 m²',            'Standfläche und Raum', 24000, 'Messebau Krämer GmbH', 20, 'freigegeben', '00000000-0000-4000-b000-000000000001'),
  ('00000000-0000-4000-f300-000000000002', '00000000-0000-4000-a000-000000000001', '00000000-0000-4000-f200-000000000001', 30, 'Catering Verkostung',       'Catering',             6500,  'Gastro Event Service', 40, 'freigegeben', '00000000-0000-4000-b000-000000000001'),
  ('00000000-0000-4000-f300-000000000003', '00000000-0000-4000-a000-000000000001', '00000000-0000-4000-f200-000000000003', 45, 'Agentur Kampagnenbetreuung', 'Agentur',             12000, 'Bergwerk Digital',     30, 'freigegeben', '00000000-0000-4000-b000-000000000001'),
  ('00000000-0000-4000-f300-000000000004', '00000000-0000-4000-a000-000000000002', '00000000-0000-4000-f200-000000000004', 20, 'Standmiete',                'Standfläche und Raum', 9800,  'Messegesellschaft Stuttgart (Beispiel)',      15, 'freigegeben', '00000000-0000-4000-b000-000000000002')
) as x(id, m, p, vor, text, art, betrag, lief, erw, st, v);

insert into app.projekt_kosten (mandant_id, projekt_id, typ, datum, beschreibung, kostenart, betrag, mwst_satz, brutto, lieferant_name, rechnungsnr, auftrag_id, erstellt_von)
select x.m::uuid, x.p::uuid, 'rechnung', current_date - x.vor, x.text, x.art, x.betrag, 19, round(x.betrag * 1.19, 2), x.lief, x.rnr, x.a::uuid, x.v::uuid
from (values
  ('00000000-0000-4000-a000-000000000001', '00000000-0000-4000-f200-000000000001', 50, 'Standbau Anzahlung 50 %',   'Standfläche und Raum', 12000, 'Messebau Krämer GmbH', 'MK-2231', '00000000-0000-4000-f300-000000000001', '00000000-0000-4000-b000-000000000001'),
  ('00000000-0000-4000-a000-000000000001', '00000000-0000-4000-f200-000000000001', 40, 'Standmiete Fachmesse Köln',          'Standfläche und Raum', 8400,  'Messegesellschaft Köln (Beispiel)',           'KM-88012', null, '00000000-0000-4000-b000-000000000001'),
  ('00000000-0000-4000-a000-000000000001', '00000000-0000-4000-f200-000000000003', 20, 'Kampagnenbetreuung August', 'Agentur',             4000,  'Bergwerk Digital',     'BD-104', '00000000-0000-4000-f300-000000000003', '00000000-0000-4000-b000-000000000001'),
  ('00000000-0000-4000-a000-000000000001', '00000000-0000-4000-f200-000000000003', 10, 'Anzeigen Instagram',        'Einladungen und Werbemittel', 3150, 'Social Ads Agentur (Beispiel)', 'FB-55710', null, '00000000-0000-4000-b000-000000000001'),
  ('00000000-0000-4000-a000-000000000002', '00000000-0000-4000-f200-000000000004', 5,  'Standmiete Anzahlung',      'Standfläche und Raum', 4900,  'Messegesellschaft Stuttgart (Beispiel)',      'MS-7781', '00000000-0000-4000-f300-000000000004', '00000000-0000-4000-b000-000000000002')
) as x(m, p, vor, text, art, betrag, lief, rnr, a, v);

insert into app.projekt_kosten (mandant_id, projekt_id, typ, datum, beschreibung, betrag, erwartet, erstellt_von)
values
  ('00000000-0000-4000-a000-000000000001', '00000000-0000-4000-f200-000000000001', 'plan', current_date, 'Reisekosten Standpersonal', 3500, current_date + 40, '00000000-0000-4000-b000-000000000001'),
  ('00000000-0000-4000-a000-000000000001', '00000000-0000-4000-f200-000000000002', 'plan', current_date, 'Standgebühr (Schätzung)',  5000, current_date + 90, '00000000-0000-4000-b000-000000000003');
