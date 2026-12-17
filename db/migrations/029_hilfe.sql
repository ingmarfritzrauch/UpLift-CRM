-- Uplift CRM – KI-Hilfe: Fortschritt in Schulungen und gesehene Neuerungen je Benutzer (Ingmar, 17.12.2026).
--
--   Die Inhalte (Lektionen, Neuerungen) stehen im Code (apps/api/src/hilfe-inhalt.ts). Hier steht nur, welche Lektion ein
--   Benutzer abgeschlossen ("kurs/lektion") und welche Neuerung er gesehen oder weggeklickt hat. Jeder sieht nur seine Einträge.

create table app.hilfe_fortschritt (
  benutzer_id uuid not null references app.benutzer on delete cascade default app.aktueller_benutzer(),
  art         text not null check (art in ('lektion', 'neuerung')),
  schluessel  text not null check (schluessel ~ '^[a-z0-9/-]{1,60}$'),
  am          timestamptz not null default now(),
  primary key (benutzer_id, art, schluessel)
);

alter table app.hilfe_fortschritt enable row level security;

create policy eigene on app.hilfe_fortschritt for all
  using (benutzer_id = app.aktueller_benutzer())
  with check (benutzer_id = app.aktueller_benutzer());

grant select, insert, delete on app.hilfe_fortschritt to crm_app;
