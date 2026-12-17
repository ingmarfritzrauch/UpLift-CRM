-- Uplift CRM – Funktionsrechte je Rolle und Benutzer, getrennt je Mandant. Erstes Recht: Daten exportieren.
--
-- Nicht jeder Benutzer darf Daten exportieren (Ingmar, 17.12.2026). Regel:
--   1. Ausnahme je Benutzer und Mandant (app.recht_benutzer: erlaubt true/false) schlägt alles.
--   2. Sonst Einstellung der Rolle im Mandanten (app.recht_rolle).
--   3. Sonst Standard: Mandantenleiter und Administratoren ja, Vertrieb und Leser nein.
-- Verwalten dürfen Mandantenleiter und Administratoren des Mandanten (Einstellungen → Menüpunkte & Benutzer).
-- Die API prüft das Recht bei jedem Export (app.darf_recht).

create function app.rechte() returns text[]
  language sql immutable
  as $$ select array['exportieren'] $$;

create table app.recht_rolle (
  mandant_id uuid not null references app.mandant on delete cascade,
  rolle      app.rolle not null,
  recht      text not null check (recht = any (app.rechte())),
  erlaubt    boolean not null,
  primary key (mandant_id, rolle, recht)
);

create table app.recht_benutzer (
  benutzer_id   uuid not null references app.benutzer on delete cascade,
  mandant_id    uuid not null references app.mandant on delete cascade,
  recht         text not null check (recht = any (app.rechte())),
  erlaubt       boolean not null,
  geaendert_von uuid references app.benutzer default app.aktueller_benutzer(),
  geaendert_am  timestamptz not null default now(),
  primary key (benutzer_id, mandant_id, recht)
);

alter table app.recht_rolle enable row level security;
alter table app.recht_benutzer enable row level security;

create policy lesen on app.recht_rolle for select using (app.darf_lesen(mandant_id));
create policy anlegen on app.recht_rolle for insert with check (app.darf_loeschen(mandant_id));
create policy aendern on app.recht_rolle for update using (app.darf_loeschen(mandant_id));
create policy loeschen on app.recht_rolle for delete using (app.darf_loeschen(mandant_id));

create policy lesen on app.recht_benutzer for select
  using (benutzer_id = app.aktueller_benutzer() or app.darf_loeschen(mandant_id));
create policy anlegen on app.recht_benutzer for insert with check (app.darf_loeschen(mandant_id));
create policy aendern on app.recht_benutzer for update using (app.darf_loeschen(mandant_id));
create policy loeschen on app.recht_benutzer for delete using (app.darf_loeschen(mandant_id));

grant select, insert, update, delete on app.recht_rolle, app.recht_benutzer to crm_app;

/** Standard einer Rolle, wenn der Mandant nichts eingestellt hat. */
create function app.recht_standard(p_rolle app.rolle, p_recht text) returns boolean
  language sql immutable
  as $$ select case p_recht when 'exportieren' then p_rolle >= 'mandantenleiter' else false end $$;

/** Hat der angemeldete Benutzer dieses Recht im Mandanten? Ohne Rolle im Mandanten: nein. */
create function app.darf_recht(p_mandant uuid, p_recht text) returns boolean
  language sql stable security definer set search_path = app, pg_temp
  as $$
    select case when app.rolle_in(p_mandant) is null then false else coalesce(
      (select rb.erlaubt from app.recht_benutzer rb
        where rb.benutzer_id = app.aktueller_benutzer() and rb.mandant_id = p_mandant and rb.recht = p_recht),
      (select rr.erlaubt from app.recht_rolle rr
        where rr.mandant_id = p_mandant and rr.rolle = app.rolle_in(p_mandant) and rr.recht = p_recht),
      app.recht_standard(app.rolle_in(p_mandant), p_recht))
    end
  $$;
