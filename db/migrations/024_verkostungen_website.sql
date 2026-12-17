-- Verkostungen auf der Website (Ingmar, 17.12.2026): Termine der Terminart „Verkostung“ erscheinen je Mandant
-- auf der eigenen Internetseite (z. B. GourmetScouts), ohne dass jemand sie dort zweimal pflegt.
--
-- Ein Termin hat jetzt eine Terminart. Nur Verkostungen mit dem Haken „Auf der Website zeigen“ werden veröffentlicht,
-- und nur mit öffentlichen Angaben: Titel, Datum, Uhrzeit, Markt (Name und Adresse der Firma), Ort und ein eigener
-- Text für die Website. Die interne Beschreibung, Personen, Zuständige und Teilnehmer bleiben im CRM.
--
-- Die Website liest ohne Anmeldung unter /api/v1/website/<kennung>/verkostungen (JSON, Kalender, Skript zum Einbinden).
-- Kennung und Ein/Aus stellt der Mandantenleiter in den Einstellungen ein. 024, weil 021 (PR 8) und 022 (PR 23) belegt sind.

alter table app.aktivitaet
  add column terminart    text check (terminart in ('kundentermin', 'verkostung', 'messe', 'schulung', 'intern')),
  add column website      boolean not null default false,
  add column website_text text check (website_text is null or length(website_text) <= 2000),
  add check (terminart is null or typ = 'termin'),
  add check (not website or (typ = 'termin' and terminart = 'verkostung'));
create index aktivitaet_website_idx on app.aktivitaet (mandant_id, datum) where website;

-- ---------------------------------------------------------------- Einstellung je Mandant

create table app.website_termine (
  mandant_id    uuid primary key references app.mandant,
  aktiv         boolean not null default false,
  -- Teil der öffentlichen Adresse, z. B. „gourmetscouts“
  kennung       text not null unique check (kennung ~ '^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$'),
  -- Kopf über der Liste im eingebundenen Skript
  ueberschrift  text not null default 'Verkostungen' check (btrim(ueberschrift) <> '' and length(ueberschrift) <= 100),
  erstellt_von  uuid references app.benutzer default app.aktueller_benutzer(),
  erstellt_am   timestamptz not null default now(),
  geaendert_von uuid references app.benutzer,
  geaendert_am  timestamptz
);

create trigger website_termine_stempel before update on app.website_termine
  for each row execute function app.aenderung_stempeln();
create trigger website_termine_protokoll after insert or update or delete on app.website_termine
  for each row execute function app.protokollieren();

alter table app.website_termine enable row level security;
-- Lesen darf jeder im Mandanten (er sieht die öffentliche Adresse), ändern nur Mandantenleiter und Administratoren.
create policy lesen on app.website_termine for select using (app.darf_lesen(mandant_id));
create policy anlegen on app.website_termine for insert with check (app.darf_loeschen(mandant_id));
create policy aendern on app.website_termine for update using (app.darf_loeschen(mandant_id));
grant select, insert, update on app.website_termine to crm_app;

-- ---------------------------------------------------------------- Öffentlicher Abruf

/** Mandant zu einer Kennung, nur wenn die Veröffentlichung eingeschaltet ist. */
create function app.website_mandant(p_kennung text)
  returns table (mandant_id uuid, name text, kurz text, kennung text, ueberschrift text)
  language sql stable security definer set search_path = app, pg_temp
  as $$
    select m.id, m.name, m.kurz, w.kennung, w.ueberschrift
    from app.website_termine w join app.mandant m on m.id = w.mandant_id
    where w.kennung = lower(p_kennung) and w.aktiv
  $$;

/**
 * Veröffentlichte Verkostungen eines Mandanten im Zeitraum, nur öffentliche Felder.
 * Markt und Adresse kommen aus der verknüpften Firma; „ort“ ist die Ortsangabe am Termin (z. B. „Eingang Frischetheke“).
 */
create function app.website_verkostungen(p_kennung text, p_von date, p_bis date)
  returns table (
    id uuid, titel text, datum date, beginn time, ende time, dauer_min integer, markt text, strasse text, plz text,
    stadt text, land char(2), ort text, text text, geaendert_am timestamptz)
  language sql stable security definer set search_path = app, pg_temp
  as $$
    select a.id, a.titel, a.datum, a.beginn,
           case when a.beginn is not null and a.dauer_min is not null then (a.beginn + make_interval(mins => a.dauer_min))::time end,
           a.dauer_min, f.name, f.strasse, f.plz, f.ort, f.land, a.ort, a.website_text,
           coalesce(a.geaendert_am, a.erstellt_am)
    from app.website_mandant(p_kennung) w
    join app.aktivitaet a on a.mandant_id = w.mandant_id
    left join app.firma f on f.id = a.firma_id
    where a.website and a.typ = 'termin' and a.terminart = 'verkostung'
      and a.datum between p_von and p_bis
    order by a.datum, a.beginn nulls first, a.titel
  $$;

revoke all on function app.website_mandant(text), app.website_verkostungen(text, date, date) from public;
grant execute on function app.website_mandant(text), app.website_verkostungen(text, date, date) to crm_app;
