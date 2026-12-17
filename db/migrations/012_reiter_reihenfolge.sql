-- Uplift CRM – Reihenfolge der Reiter je Benutzer und Ansicht.
--
-- Jeder Benutzer kann die Reiter einer Ansicht (z. B. Firmenkarte: Tagebuch, Kontaktpersonen, Kundenkonten …)
-- per Drag & Drop umsortieren. Gespeichert wird nur die eigene Reihenfolge; ohne Eintrag gilt die Standardreihenfolge.
-- Unbekannte oder neue Reiter hängt die Oberfläche hinten an.

create table app.benutzer_reiter (
  benutzer_id  uuid not null references app.benutzer on delete cascade default app.aktueller_benutzer(),
  ansicht      text not null check (ansicht ~ '^[a-z][a-z0-9_-]{0,39}$'),
  reihenfolge  text[] not null check (cardinality(reihenfolge) between 1 and 40),
  geaendert_am timestamptz not null default now(),
  primary key (benutzer_id, ansicht)
);

alter table app.benutzer_reiter enable row level security;

create policy eigene on app.benutzer_reiter for all
  using (benutzer_id = app.aktueller_benutzer())
  with check (benutzer_id = app.aktueller_benutzer());

grant select, insert, update, delete on app.benutzer_reiter to crm_app;
