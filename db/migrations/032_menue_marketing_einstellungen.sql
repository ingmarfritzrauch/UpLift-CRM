-- Uplift CRM – Menü umbauen (Ingmar, 18.12.2026).
--
-- 1. Neuer Bereich „verkostungen“ (Liste der Verkostungstermine). Im Menü stehen Studio und Verkostungen
--    als Untermenüpunkte unter „Marketing“; „Marketing“ ist nur die Überschrift, kein eigener Bereich.
-- 2. „Einstellungen“ ist nicht mehr für alle sichtbar: Administratoren und Mandantenleiter sehen sie immer,
--    Leser und Vertrieb nur, wenn ihre Rolle sie freischaltet (app.menue_rolle_an) oder eine Ausnahme je Benutzer.
--    Für alle anderen Bereiche bleibt es beim Bisherigen: sichtbar, solange die Rolle sie nicht ausblendet.

create or replace function app.bereiche() returns text[]
  language sql immutable
  as $$ select array['dashboard', 'firma', 'kontakt', 'tagebuch', 'verkauf', 'projekt', 'belege', 'budget', 'studio',
                     'verkostungen', 'anfragen', 'auswahl', 'einstellungen'] $$;

/** Bereiche, die eine Rolle erst sieht, wenn sie dafür freigeschaltet ist; muss zu STANDARD_AUS in apps/api/src/bereich.ts passen. */
create function app.bereiche_standard_aus() returns text[]
  language sql immutable
  as $$ select array['einstellungen'] $$;

create table app.menue_rolle_an (
  mandant_id uuid not null references app.mandant on delete cascade,
  rolle      app.rolle not null,
  bereich    text not null check (bereich = any (app.bereiche_standard_aus())),
  primary key (mandant_id, rolle, bereich)
);

alter table app.menue_rolle_an enable row level security;
create policy lesen on app.menue_rolle_an for select using (app.darf_lesen(mandant_id));
create policy anlegen on app.menue_rolle_an for insert with check (app.darf_loeschen(mandant_id));
create policy loeschen on app.menue_rolle_an for delete using (app.darf_loeschen(mandant_id));
grant select, insert, delete on app.menue_rolle_an to crm_app;

-- Bisherige Ausblendungen von „Einstellungen“ sind jetzt der Normalfall.
delete from app.menue_rolle_aus where bereich = any (app.bereiche_standard_aus());

create or replace function app.menue_sichtbar(p_mandant uuid, p_bereich text) returns boolean
  language sql stable security definer set search_path = app, pg_temp
  as $$
    select case
      when app.rolle_in(p_mandant) is null then false
      when p_bereich = 'einstellungen' and app.rolle_in(p_mandant) >= 'mandantenleiter' then true
      else coalesce(
        (select mb.sichtbar from app.menue_benutzer mb
          where mb.benutzer_id = app.aktueller_benutzer() and mb.mandant_id = p_mandant and mb.bereich = p_bereich),
        case when p_bereich = any (app.bereiche_standard_aus())
          then exists (select from app.menue_rolle_an r
            where r.mandant_id = p_mandant and r.rolle = app.rolle_in(p_mandant) and r.bereich = p_bereich)
          else not exists (select from app.menue_rolle_aus r
            where r.mandant_id = p_mandant and r.rolle = app.rolle_in(p_mandant) and r.bereich = p_bereich)
        end)
    end
  $$;
