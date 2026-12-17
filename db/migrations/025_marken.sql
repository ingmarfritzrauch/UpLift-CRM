-- Marken (Ingmar, 17.12.2026): Verkostungen, Projekte und Produkte bekommen drei Markenfelder, jedes aus einer eigenen Liste:
-- Herstellermarke, R&S Eigenmarke und Kundenmarke. Die Listen pflegt jeder Mandant selbst (Einstellungen → Marken).
-- Produkte (Artikelstamm) gibt es im Code noch nicht; dort kommen dieselben drei Felder hin, sobald es sie gibt.

create type app.marken_art as enum ('hersteller', 'eigenmarke', 'kunde');

create table app.marke (
  id            uuid primary key default gen_random_uuid(),
  mandant_id    uuid not null references app.mandant,
  art           app.marken_art not null,
  name          text not null check (btrim(name) <> '' and length(name) <= 100),
  aktiv         boolean not null default true,
  erstellt_von  uuid references app.benutzer default app.aktueller_benutzer(),
  erstellt_am   timestamptz not null default now(),
  geaendert_von uuid references app.benutzer,
  geaendert_am  timestamptz
);
create unique index marke_name_idx on app.marke (mandant_id, art, lower(name));

create trigger marke_stempel before update on app.marke for each row execute function app.aenderung_stempeln();
create trigger marke_protokoll after insert or update or delete on app.marke for each row execute function app.protokollieren();

alter table app.marke enable row level security;
create policy lesen on app.marke for select using (app.darf_lesen(mandant_id));
create policy anlegen on app.marke for insert with check (app.darf_loeschen(mandant_id));
create policy aendern on app.marke for update using (app.darf_loeschen(mandant_id));
create policy loeschen on app.marke for delete using (app.darf_loeschen(mandant_id));
grant select, insert, update, delete on app.marke to crm_app;

-- ---------------------------------------------------------------- Felder an Aktivität und Projekt

alter table app.aktivitaet
  add column herstellermarke_id uuid references app.marke on delete set null,
  add column eigenmarke_id      uuid references app.marke on delete set null,
  add column kundenmarke_id     uuid references app.marke on delete set null;
alter table app.projekt
  add column herstellermarke_id uuid references app.marke on delete set null,
  add column eigenmarke_id      uuid references app.marke on delete set null,
  add column kundenmarke_id     uuid references app.marke on delete set null;

/** Jede gewählte Marke muss zum Mandanten des Datensatzes gehören und aus der passenden Liste kommen. */
create function app.marken_pruefen() returns trigger
  language plpgsql security definer set search_path = app, pg_temp
  as $$
  begin
    if (new.herstellermarke_id is not null and not exists (select from app.marke where id = new.herstellermarke_id and mandant_id = new.mandant_id and art = 'hersteller'))
       or (new.eigenmarke_id is not null and not exists (select from app.marke where id = new.eigenmarke_id and mandant_id = new.mandant_id and art = 'eigenmarke'))
       or (new.kundenmarke_id is not null and not exists (select from app.marke where id = new.kundenmarke_id and mandant_id = new.mandant_id and art = 'kunde')) then
      raise exception 'Die Marke gehört nicht zur passenden Liste dieses Mandanten';
    end if;
    return new;
  end $$;
create trigger aktivitaet_marken before insert or update of herstellermarke_id, eigenmarke_id, kundenmarke_id on app.aktivitaet
  for each row execute function app.marken_pruefen();
create trigger projekt_marken before insert or update of herstellermarke_id, eigenmarke_id, kundenmarke_id on app.projekt
  for each row execute function app.marken_pruefen();
revoke all on function app.marken_pruefen() from public;

-- ---------------------------------------------------------------- Website: Marken der Verkostung mit ausgeben

drop function app.website_verkostungen(text, date, date);
create function app.website_verkostungen(p_kennung text, p_von date, p_bis date)
  returns table (
    id uuid, titel text, datum date, beginn time, ende time, dauer_min integer, markt text, strasse text, plz text,
    stadt text, land char(2), ort text, text text, herstellermarke text, eigenmarke text, kundenmarke text, geaendert_am timestamptz)
  language sql stable security definer set search_path = app, pg_temp
  as $$
    select a.id, a.titel, a.datum, a.beginn,
           case when a.beginn is not null and a.dauer_min is not null then (a.beginn + make_interval(mins => a.dauer_min))::time end,
           a.dauer_min, f.name, f.strasse, f.plz, f.ort, f.land, a.ort, a.website_text,
           mh.name, me.name, mk.name,
           coalesce(a.geaendert_am, a.erstellt_am)
    from app.website_mandant(p_kennung) w
    join app.aktivitaet a on a.mandant_id = w.mandant_id
    left join app.firma f on f.id = a.firma_id
    left join app.marke mh on mh.id = a.herstellermarke_id
    left join app.marke me on me.id = a.eigenmarke_id
    left join app.marke mk on mk.id = a.kundenmarke_id
    where a.website and a.typ = 'termin' and a.terminart = 'verkostung'
      and a.datum between p_von and p_bis
    order by a.datum, a.beginn nulls first, a.titel
  $$;
revoke all on function app.website_verkostungen(text, date, date) from public;
grant execute on function app.website_verkostungen(text, date, date) to crm_app;

-- ---------------------------------------------------------------- Wo die Markenfelder erscheinen (Ingmar: je Terminart und Projektart)

-- Je Mandant: bei welchen Terminarten und Projektarten die drei Markenfelder angezeigt werden.
-- Ohne Eintrag gilt: Terminart Verkostung; Projektarten Marketingkampagne, Produktentwicklung und Listung.
create table app.marken_anzeige (
  mandant_id    uuid primary key references app.mandant,
  terminarten   text[] not null default '{verkostung}',
  projektarten  uuid[] not null default '{}',
  erstellt_von  uuid references app.benutzer default app.aktueller_benutzer(),
  erstellt_am   timestamptz not null default now(),
  geaendert_von uuid references app.benutzer,
  geaendert_am  timestamptz,
  check (terminarten <@ array['kundentermin', 'verkostung', 'messe', 'schulung', 'intern'])
);
create trigger marken_anzeige_stempel before update on app.marken_anzeige for each row execute function app.aenderung_stempeln();
create trigger marken_anzeige_protokoll after insert or update or delete on app.marken_anzeige for each row execute function app.protokollieren();
alter table app.marken_anzeige enable row level security;
create policy lesen on app.marken_anzeige for select using (app.darf_lesen(mandant_id));
create policy anlegen on app.marken_anzeige for insert with check (app.darf_loeschen(mandant_id));
create policy aendern on app.marken_anzeige for update using (app.darf_loeschen(mandant_id));
grant select, insert, update on app.marken_anzeige to crm_app;
