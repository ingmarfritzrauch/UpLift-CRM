-- Uplift CRM – Angebote am Verkauf: Alternativen, Überschriften, Versionen (wie im Prototyp)
--
--   Ein Angebot hat eine oder mehrere Alternativen (z. B. „Variante A“, „Variante B“), jede mit Positionen
--   und Überschriften. Die favorisierte Alternative bestimmt den Umsatz des Verkaufs.
--   „Angebot als PDF erzeugen“ schließt die aktuelle Fassung als Version ab: Inhalt als Abschrift
--   (verkauf_version.inhalt), das PDF als Aktivität „Dokument“ am Verkauf. Eine abgeschlossene Version lässt sich
--   wieder zum Bearbeiten öffnen (verkauf.version_basis); beim nächsten PDF entsteht eine neue Version.

create table app.verkauf_alternative (
  id          uuid primary key default gen_random_uuid(),
  mandant_id  uuid not null,
  verkauf_id  uuid not null,
  name        text not null check (btrim(name) <> '' and length(name) <= 100),
  favorit     boolean not null default false,
  reihe       integer not null default 0,
  unique (id, mandant_id),
  foreign key (verkauf_id, mandant_id) references app.verkauf (id, mandant_id) on delete cascade
);
create index verkauf_alternative_idx on app.verkauf_alternative (verkauf_id, reihe);
create unique index verkauf_alternative_favorit_idx on app.verkauf_alternative (verkauf_id) where favorit;

alter table app.verkauf_position
  add column alternative_id uuid,
  add column ueberschrift boolean not null default false;

-- Vorhandene Positionen bekommen je Verkauf eine Alternative „Angebot“ (favorisiert).
insert into app.verkauf_alternative (mandant_id, verkauf_id, name, favorit, reihe)
select distinct mandant_id, verkauf_id, 'Angebot', true, 1 from app.verkauf_position;
update app.verkauf_position p set alternative_id = a.id from app.verkauf_alternative a where a.verkauf_id = p.verkauf_id;

alter table app.verkauf_position
  alter column alternative_id set not null,
  add foreign key (alternative_id, mandant_id) references app.verkauf_alternative (id, mandant_id) on delete cascade;
create index verkauf_position_alternative_idx on app.verkauf_position (alternative_id, reihe);

create table app.verkauf_version (
  id                uuid primary key default gen_random_uuid(),
  mandant_id        uuid not null,
  verkauf_id        uuid not null,
  nummer            integer not null check (nummer > 0),
  basis             integer,
  betrag            numeric(12, 2),
  inhalt            jsonb not null,
  aktivitaet_id     uuid references app.aktivitaet on delete set null,
  abgeschlossen_am  timestamptz not null default now(),
  abgeschlossen_von uuid references app.benutzer default app.aktueller_benutzer(),
  unique (verkauf_id, nummer),
  foreign key (verkauf_id, mandant_id) references app.verkauf (id, mandant_id) on delete cascade
);

alter table app.verkauf add column version_basis integer;

create trigger verkauf_alternative_protokoll after insert or update or delete on app.verkauf_alternative
  for each row execute function app.protokollieren();
create trigger verkauf_version_protokoll after insert or update or delete on app.verkauf_version
  for each row execute function app.protokollieren();

alter table app.verkauf_alternative enable row level security;
alter table app.verkauf_version     enable row level security;

create policy lesen on app.verkauf_alternative for select using (app.darf_lesen(mandant_id));
create policy anlegen on app.verkauf_alternative for insert with check (app.darf_schreiben(mandant_id));
create policy aendern on app.verkauf_alternative for update using (app.darf_schreiben(mandant_id));
create policy loeschen on app.verkauf_alternative for delete using (app.darf_schreiben(mandant_id));

-- Abgeschlossene Versionen sind unveränderlich; löschen nur mit dem Verkauf.
create policy lesen on app.verkauf_version for select using (app.darf_lesen(mandant_id));
create policy anlegen on app.verkauf_version for insert with check (app.darf_schreiben(mandant_id));

grant select, insert, update, delete on app.verkauf_alternative to crm_app;
grant select, insert on app.verkauf_version to crm_app;
