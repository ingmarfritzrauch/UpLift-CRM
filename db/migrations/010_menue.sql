-- Uplift CRM – Menüpunkte je Rolle und Benutzer, getrennt je Mandant.
--
-- Damit nicht jeder Benutzer jeden Bereich sieht (weniger Überforderung):
--   1. Je Mandant und Rolle lassen sich Bereiche ausblenden (app.menue_rolle_aus).
--      Ohne Eintrag sieht eine Rolle alle Bereiche; neue Bereiche erscheinen also zunächst für alle.
--   2. Je Benutzer und Mandant gibt es Ausnahmen (app.menue_benutzer): einzelne Bereiche zusätzlich
--      freischalten (sichtbar = true) oder ausblenden (sichtbar = false). Die Ausnahme schlägt die Rolle.
-- „Einstellungen“ bleibt für Mandantenleiter und Administratoren immer sichtbar, damit sich niemand aussperrt.
-- Verwalten dürfen Mandantenleiter und Administratoren des Mandanten.
-- Ein ausgeblendeter Bereich wird auch von der API gesperrt (siehe apps/api/src/bereich.ts), nicht nur im Menü versteckt.

/** Alle Bereiche des Menüs; muss zu BEREICHE in apps/api/src/bereich.ts passen. */
create function app.bereiche() returns text[]
  language sql immutable
  as $$ select array['dashboard', 'firma', 'kontakt', 'tagebuch', 'verkauf', 'projekt', 'belege', 'budget', 'studio',
                     'anfragen', 'auswahl', 'einstellungen'] $$;

create table app.menue_rolle_aus (
  mandant_id uuid not null references app.mandant on delete cascade,
  rolle      app.rolle not null,
  bereich    text not null check (bereich = any (app.bereiche())),
  primary key (mandant_id, rolle, bereich)
);

create table app.menue_benutzer (
  benutzer_id   uuid not null references app.benutzer on delete cascade,
  mandant_id    uuid not null references app.mandant on delete cascade,
  bereich       text not null check (bereich = any (app.bereiche())),
  sichtbar      boolean not null,
  geaendert_von uuid references app.benutzer default app.aktueller_benutzer(),
  geaendert_am  timestamptz not null default now(),
  primary key (benutzer_id, mandant_id, bereich)
);

alter table app.menue_rolle_aus enable row level security;
alter table app.menue_benutzer enable row level security;

create policy lesen on app.menue_rolle_aus for select using (app.darf_lesen(mandant_id));
create policy anlegen on app.menue_rolle_aus for insert with check (app.darf_loeschen(mandant_id));
create policy loeschen on app.menue_rolle_aus for delete using (app.darf_loeschen(mandant_id));

-- Eigene Ausnahmen sieht jeder; alle Ausnahmen eines Mandanten sehen dessen Mandantenleiter und Administratoren.
create policy lesen on app.menue_benutzer for select
  using (benutzer_id = app.aktueller_benutzer() or app.darf_loeschen(mandant_id));
create policy anlegen on app.menue_benutzer for insert with check (app.darf_loeschen(mandant_id));
create policy aendern on app.menue_benutzer for update using (app.darf_loeschen(mandant_id));
create policy loeschen on app.menue_benutzer for delete using (app.darf_loeschen(mandant_id));

grant select, insert, delete on app.menue_rolle_aus to crm_app;
grant select, insert, update, delete on app.menue_benutzer to crm_app;

/** Sieht der angemeldete Benutzer diesen Bereich im Mandanten? Ohne Rolle im Mandanten: nein. */
create function app.menue_sichtbar(p_mandant uuid, p_bereich text) returns boolean
  language sql stable security definer set search_path = app, pg_temp
  as $$
    select case
      when app.rolle_in(p_mandant) is null then false
      when p_bereich = 'einstellungen' and app.rolle_in(p_mandant) >= 'mandantenleiter' then true
      else coalesce(
        (select mb.sichtbar from app.menue_benutzer mb
          where mb.benutzer_id = app.aktueller_benutzer() and mb.mandant_id = p_mandant and mb.bereich = p_bereich),
        not exists (select from app.menue_rolle_aus r
          where r.mandant_id = p_mandant and r.rolle = app.rolle_in(p_mandant) and r.bereich = p_bereich))
    end
  $$;

/** Sichtbare Bereiche des angemeldeten Benutzers im Mandanten, in Menü-Reihenfolge. */
create function app.menue(p_mandant uuid) returns text[]
  language sql stable security definer set search_path = app, pg_temp
  as $$
    select coalesce(array_agg(b order by i), '{}')
    from unnest(app.bereiche()) with ordinality as x(b, i)
    where app.menue_sichtbar(p_mandant, b)
  $$;
