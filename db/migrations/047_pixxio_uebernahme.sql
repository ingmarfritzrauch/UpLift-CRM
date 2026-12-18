-- Uplift CRM – Medien aus pixx.io nach Studio übernehmen.
--
-- Uplift holt über die pixx.io-API (Mediaspace PIXXIO_URL, Schlüssel PIXXIO_API_KEY nur in der Server-Umgebung) die
-- Originaldateien ohne Umwandlung und ihre Metadaten: Titel, Beschreibung, Urheber, Schlagwörter, ein frei wählbares
-- Metadatenfeld als Artikelnummer und die Lizenzfreigaben mit Ablaufdatum.
--
-- * Je Mandant: welcher pixx.io-Ordner (mit Unterordnern) übernommen wird, welches Feld die Artikelnummer enthält und welche
--   Uplift-Lizenz Dateien ohne Lizenzfreigabe bekommen (sonst sind sie in Uplift gesperrt).
-- * Medien und Lizenzen merken sich ihre pixx.io-Herkunft. Ein zweiter Lauf legt nichts doppelt an, sondern aktualisiert die
--   Angaben und lädt eine Datei nur neu, wenn sie sich in pixx.io geändert hat (MD5).
-- * Jeder Lauf wird mit Zählern und den letzten Fehlermeldungen festgehalten.

alter table app.medium add column pixxio_id bigint, add column pixxio_md5 text;
create unique index medium_pixxio_idx on app.medium (mandant_id, pixxio_id) where pixxio_id is not null;

-- Schlüssel: <ID der Lizenzfreigabe>|<Ablaufdatum oder leer>. In pixx.io gilt das Ablaufdatum je Datei, in Uplift je Lizenz.
alter table app.lizenz add column pixxio_schluessel text;
create unique index lizenz_pixxio_idx on app.lizenz (mandant_id, pixxio_schluessel) where pixxio_schluessel is not null;

/** Liste so normalisiert, wie medium_normalisieren sie speichert (zum Vergleich „hat sich etwas geändert?“). */
create function app.liste_normal(p text[]) returns text[]
  language sql immutable set search_path = app, pg_temp
  as $$ select coalesce((select array_agg(distinct x order by x) from unnest(p) t(v), lateral (select btrim(v) as x) y where x <> ''), '{}') $$;
grant execute on function app.liste_normal(text[]) to crm_app;

create table app.mandant_pixxio (
  mandant_id       uuid primary key references app.mandant on delete cascade,
  ordner_id        bigint,
  ordner_pfad      text,
  artikel_feld     text check (artikel_feld is null or length(artikel_feld) <= 200),
  standard_lizenz  uuid references app.lizenz on delete set null,
  geaendert_von    uuid references app.benutzer default app.aktueller_benutzer(),
  geaendert_am     timestamptz not null default now()
);

create table app.pixxio_lauf (
  id             uuid primary key default gen_random_uuid(),
  mandant_id     uuid not null references app.mandant on delete cascade,
  status         text not null default 'laeuft' check (status in ('laeuft', 'fertig', 'fehler', 'abgebrochen')),
  ordner_pfad    text,
  gesamt         integer,
  geprueft       integer not null default 0,
  neu            integer not null default 0,
  aktualisiert   integer not null default 0,
  unveraendert   integer not null default 0,
  uebersprungen  integer not null default 0,
  fehler         integer not null default 0,
  bytes          bigint not null default 0,
  meldungen      text[] not null default '{}',
  gestartet_von  uuid references app.benutzer default app.aktueller_benutzer(),
  gestartet_am   timestamptz not null default now(),
  aktiv_am       timestamptz not null default now(),
  beendet_am     timestamptz
);
create index pixxio_lauf_mandant_idx on app.pixxio_lauf (mandant_id, gestartet_am desc);
-- Höchstens ein laufender Import je Mandant.
create unique index pixxio_lauf_einer_idx on app.pixxio_lauf (mandant_id) where status = 'laeuft';

alter table app.mandant_pixxio enable row level security;
create policy lesen on app.mandant_pixxio for select using (app.darf_lesen(mandant_id));
create policy anlegen on app.mandant_pixxio for insert with check (app.darf_loeschen(mandant_id));
create policy aendern on app.mandant_pixxio for update using (app.darf_loeschen(mandant_id));
create policy loeschen on app.mandant_pixxio for delete using (app.darf_loeschen(mandant_id));
grant select, insert, update, delete on app.mandant_pixxio to crm_app;

alter table app.pixxio_lauf enable row level security;
create policy lesen on app.pixxio_lauf for select using (app.darf_loeschen(mandant_id));
create policy anlegen on app.pixxio_lauf for insert with check (app.darf_loeschen(mandant_id));
create policy aendern on app.pixxio_lauf for update using (app.darf_loeschen(mandant_id));
grant select, insert, update on app.pixxio_lauf to crm_app;
