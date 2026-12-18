-- Uplift CRM – Office-365-Sync je Benutzer (wie der SuperOffice-Synchronizer).
--
-- Ist der Sync für einen Benutzer eingeschaltet (Standard: aus), legt Uplift in seinem Exchange-Online-Postfach an:
--   * Kontakte: Personen und Firmen, mit denen er arbeitet, in einem eigenen Kontaktordner „Uplift CRM“ (Uplift ist führend).
--   * Termine: seine Termine aus dem CRM im Outlook-Kalender; Zeit, Titel und Ort, die er in Outlook ändert, kommen zurück ins CRM.
-- Der Sync läuft als dieser Benutzer: Die Row-Level-Security entscheidet, was er sieht, und nur das kommt in sein Postfach.

create table app.o365_sync (
  benutzer_id      uuid primary key references app.benutzer on delete cascade,
  aktiv            boolean not null default false,
  kontakte         boolean not null default true,
  termine          boolean not null default true,
  -- Microsoft-365-Tenant des Postfachs; leer = Tenant aus der SharePoint-Einstellung eines seiner Mandanten
  tenant_id        text check (tenant_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'),
  kontaktordner_id text,
  -- Beim Ausschalten auf Wunsch: alles, was Uplift angelegt hat, wieder aus Outlook entfernen
  aufraeumen       boolean not null default false,
  -- Änderungen in Outlook ab diesem Zeitpunkt werden beim nächsten Lauf gelesen
  outlook_seit     timestamptz,
  letzter_lauf     timestamptz,
  letzter_erfolg   timestamptz,
  fehler           text,
  ergebnis         jsonb,
  geaendert_von    uuid references app.benutzer default app.aktueller_benutzer(),
  geaendert_am     timestamptz not null default now()
);

-- Was Uplift in welchem Postfach angelegt hat (je Benutzer und Datensatz ein Eintrag in Outlook).
create table app.o365_sync_eintrag (
  benutzer_id       uuid not null references app.benutzer on delete cascade,
  art               text not null check (art in ('person', 'firma', 'termin')),
  datensatz_id      uuid not null,
  ms_id             text not null,
  -- Prüfwert des zuletzt geschriebenen Inhalts: nur bei Änderung im CRM wird neu geschrieben
  pruefwert         text not null,
  synchronisiert_am timestamptz not null default now(),
  primary key (benutzer_id, art, datensatz_id)
);
create index o365_sync_eintrag_ms_idx on app.o365_sync_eintrag (benutzer_id, ms_id);

-- Einschalten dürfen der Benutzer selbst sowie Mandantenleiter und Administratoren eines gemeinsamen Mandanten.
create function app.o365_darf(p_benutzer uuid) returns boolean
  language sql stable security definer set search_path = app, pg_temp
  as $$
    select p_benutzer = app.aktueller_benutzer()
        or exists (select from app.benutzer_mandant bm
                   where bm.benutzer_id = p_benutzer and app.darf_loeschen(bm.mandant_id))
  $$;

-- Für den Hintergrund-Lauf: Benutzer mit eingeschaltetem Sync (oder offenem Aufräumen). Liefert nur IDs.
create function app.o365_sync_benutzer() returns setof uuid
  language sql stable security definer set search_path = app, pg_temp
  as $$
    select s.benutzer_id from app.o365_sync s join app.benutzer b on b.id = s.benutzer_id and b.aktiv
    where s.aktiv or s.aufraeumen
    order by s.letzter_lauf nulls first
  $$;

-- Tenant-Vorschlag aus der SharePoint-Einstellung eines Mandanten des Benutzers.
create function app.o365_tenant_vorschlag(p_benutzer uuid) returns text
  language sql stable security definer set search_path = app, pg_temp
  as $$
    select sp.tenant_id from app.mandant_sharepoint sp
    join app.benutzer_mandant bm on bm.mandant_id = sp.mandant_id and bm.benutzer_id = p_benutzer
    where app.o365_darf(p_benutzer)
    order by sp.geaendert_am limit 1
  $$;

-- Postfach = E-Mail-Adresse des Benutzers im CRM. Nie eine frei eingegebene Adresse.
create function app.o365_postfach(p_benutzer uuid) returns text
  language sql stable security definer set search_path = app, pg_temp
  as $$ select email from app.benutzer where id = p_benutzer and app.o365_darf(p_benutzer) $$;

alter table app.o365_sync enable row level security;
create policy lesen on app.o365_sync for select using (app.o365_darf(benutzer_id));
create policy anlegen on app.o365_sync for insert with check (app.o365_darf(benutzer_id));
create policy aendern on app.o365_sync for update using (app.o365_darf(benutzer_id));
grant select, insert, update on app.o365_sync to crm_app;

-- Einträge sieht und schreibt nur der Lauf des Benutzers selbst.
alter table app.o365_sync_eintrag enable row level security;
create policy eigene on app.o365_sync_eintrag for all
  using (benutzer_id = app.aktueller_benutzer()) with check (benutzer_id = app.aktueller_benutzer());
grant select, insert, update, delete on app.o365_sync_eintrag to crm_app;

revoke all on function app.o365_darf(uuid), app.o365_sync_benutzer(), app.o365_tenant_vorschlag(uuid), app.o365_postfach(uuid) from public;
grant execute on function app.o365_darf(uuid), app.o365_sync_benutzer(), app.o365_tenant_vorschlag(uuid), app.o365_postfach(uuid) to crm_app;
