-- Uplift CRM – Grundschema
-- Mandantentrennung und Freigaben werden mit Row-Level-Security in der Datenbank erzwungen.
-- Die Anwendung verbindet sich als Rolle crm_app (kein Tabelleneigentümer, kein BYPASSRLS)
-- und setzt je Transaktion: select set_config('app.benutzer_id', '<uuid>', true);

create schema if not exists app;

do $$ begin
  if not exists (select from pg_roles where rolname = 'crm_app') then
    create role crm_app nologin;
  end if;
end $$;

create type app.rolle as enum ('leser', 'vertrieb', 'mandantenleiter', 'administrator');
create type app.recht as enum ('lesen', 'bearbeiten');
create type app.datensatz_typ as enum ('firma', 'kontaktperson');

-- ---------------------------------------------------------------- Stammdaten

create table app.mandant (
  id          uuid primary key default gen_random_uuid(),
  name        text not null,
  kurz        text not null unique,
  farbe       text not null default '#1d2bd8' check (farbe ~ '^#[0-9a-fA-F]{6}$'),
  waehrung    char(3) not null default 'EUR',
  erstellt_am timestamptz not null default now()
);

create table app.benutzer (
  id          uuid primary key default gen_random_uuid(),
  name        text not null,
  email       text not null,
  kuerzel     text,
  aktiv       boolean not null default true,
  erstellt_am timestamptz not null default now()
);
create unique index benutzer_email_uq on app.benutzer (lower(email));

create table app.benutzer_mandant (
  benutzer_id uuid not null references app.benutzer on delete cascade,
  mandant_id  uuid not null references app.mandant on delete cascade,
  rolle       app.rolle not null,
  primary key (benutzer_id, mandant_id)
);

-- ---------------------------------------------------------------- Hilfsfunktionen

create function app.aktueller_benutzer() returns uuid
  language sql stable
  as $$ select nullif(current_setting('app.benutzer_id', true), '')::uuid $$;

-- Für die Anmeldung: findet den aktiven Benutzer zu einer E-Mail-Adresse.
create function app.benutzer_per_email(p_email text) returns uuid
  language sql stable security definer set search_path = app, pg_temp
  as $$ select id from app.benutzer where lower(email) = lower(p_email) and aktiv $$;

create function app.rolle_in(p_mandant uuid) returns app.rolle
  language sql stable security definer set search_path = app, pg_temp
  as $$
    select bm.rolle from app.benutzer_mandant bm
    join app.benutzer b on b.id = bm.benutzer_id and b.aktiv
    where bm.benutzer_id = app.aktueller_benutzer() and bm.mandant_id = p_mandant
  $$;

create function app.darf_lesen(p_mandant uuid) returns boolean
  language sql stable as $$ select app.rolle_in(p_mandant) is not null $$;

create function app.darf_schreiben(p_mandant uuid) returns boolean
  language sql stable as $$ select coalesce(app.rolle_in(p_mandant) >= 'vertrieb', false) $$;

create function app.darf_loeschen(p_mandant uuid) returns boolean
  language sql stable as $$ select coalesce(app.rolle_in(p_mandant) >= 'mandantenleiter', false) $$;

-- ---------------------------------------------------------------- Firma, Kontaktperson, Kundenkonto

create table app.firma (
  id           uuid primary key default gen_random_uuid(),
  mandant_id   uuid not null references app.mandant,
  name         text not null check (btrim(name) <> ''),
  kategorie    text,
  strasse      text,
  plz          text,
  ort          text,
  land         char(2),
  telefon      text,
  email        text,
  web          text,
  notiz        text,
  betreuer_id  uuid references app.benutzer,
  erstellt_von uuid references app.benutzer default app.aktueller_benutzer(),
  erstellt_am  timestamptz not null default now(),
  geaendert_von uuid references app.benutzer,
  geaendert_am timestamptz,
  suche        tsvector generated always as (
                 to_tsvector('simple', coalesce(name, '') || ' ' || coalesce(ort, '') || ' ' || coalesce(plz, ''))
               ) stored,
  unique (id, mandant_id)
);
create index firma_mandant_idx on app.firma (mandant_id, name);
create index firma_suche_idx on app.firma using gin (suche);

create table app.kontaktperson (
  id            uuid primary key default gen_random_uuid(),
  mandant_id    uuid not null,
  firma_id      uuid not null,
  anrede        text,
  vorname       text,
  nachname      text not null check (btrim(nachname) <> ''),
  funktion      text,
  telefon       text,
  mobil         text,
  email         text,
  ausgeschieden boolean not null default false,
  erstellt_von  uuid references app.benutzer default app.aktueller_benutzer(),
  erstellt_am   timestamptz not null default now(),
  geaendert_von uuid references app.benutzer,
  geaendert_am  timestamptz,
  suche         tsvector generated always as (
                  to_tsvector('simple', coalesce(vorname, '') || ' ' || coalesce(nachname, '') || ' ' || coalesce(email, ''))
                ) stored,
  -- Eine Person gehört immer zum Mandanten ihrer Firma.
  foreign key (firma_id, mandant_id) references app.firma (id, mandant_id) on delete cascade
);
create index kontaktperson_firma_idx on app.kontaktperson (firma_id);
create index kontaktperson_suche_idx on app.kontaktperson using gin (suche);

-- Debitor aus NAV: je Gesellschaft und Sortimentsbereich ein Eintrag an der Firma.
create table app.kundenkonto (
  id           uuid primary key default gen_random_uuid(),
  mandant_id   uuid not null,
  firma_id     uuid not null,
  nummer       text not null,
  gesellschaft text not null,
  bereich      text,
  preisliste   text,
  erstellt_am  timestamptz not null default now(),
  unique (gesellschaft, nummer),
  foreign key (firma_id, mandant_id) references app.firma (id, mandant_id) on delete cascade
);
create index kundenkonto_firma_idx on app.kundenkonto (firma_id);

-- ---------------------------------------------------------------- Freigaben

create table app.freigabe (
  id            uuid primary key default gen_random_uuid(),
  typ           app.datensatz_typ not null,
  datensatz_id  uuid not null,
  von_mandant   uuid not null references app.mandant,
  an_mandant    uuid not null references app.mandant,
  recht         app.recht not null default 'lesen',
  inkl_personen boolean not null default false,
  erteilt_von   uuid references app.benutzer default app.aktueller_benutzer(),
  erteilt_am    timestamptz not null default now(),
  check (von_mandant <> an_mandant),
  check (typ = 'firma' or not inkl_personen),
  unique (typ, datensatz_id, an_mandant)
);
create index freigabe_datensatz_idx on app.freigabe (typ, datensatz_id);

-- Höchstes Recht, das der aktuelle Benutzer über Freigaben auf einen Datensatz hat.
-- "bearbeiten" zählt nur, wenn der Benutzer im Ziel-Mandanten selbst schreiben darf.
create function app.freigabe_recht(p_typ app.datensatz_typ, p_id uuid, p_firma uuid default null)
  returns app.recht
  language sql stable security definer set search_path = app, pg_temp
  as $$
    select max(case when f.recht = 'bearbeiten' and app.darf_schreiben(f.an_mandant)
                    then 'bearbeiten'::app.recht else 'lesen'::app.recht end)
    from app.freigabe f
    where app.darf_lesen(f.an_mandant)
      and ((f.typ = p_typ and f.datensatz_id = p_id)
           or (p_typ = 'kontaktperson' and f.typ = 'firma' and f.inkl_personen and f.datensatz_id = p_firma))
  $$;

create function app.datensatz_mandant(p_typ app.datensatz_typ, p_id uuid) returns uuid
  language sql stable security definer set search_path = app, pg_temp
  as $$
    select case p_typ
      when 'firma' then (select mandant_id from app.firma where id = p_id)
      when 'kontaktperson' then (select mandant_id from app.kontaktperson where id = p_id)
    end
  $$;

-- Freigeben dürfen: Administrator und Mandantenleiter im Quell-Mandanten,
-- Vertrieb nur Datensätze, die er angelegt hat oder (bei Firmen) betreut.
create function app.darf_freigeben(p_typ app.datensatz_typ, p_id uuid, p_von uuid) returns boolean
  language sql stable security definer set search_path = app, pg_temp
  as $$
    select app.datensatz_mandant(p_typ, p_id) = p_von and case app.rolle_in(p_von)
      when 'administrator' then true
      when 'mandantenleiter' then true
      when 'vertrieb' then case p_typ
        when 'firma' then exists (select from app.firma
                                  where id = p_id and app.aktueller_benutzer() in (erstellt_von, betreuer_id))
        when 'kontaktperson' then exists (select from app.kontaktperson
                                          where id = p_id and erstellt_von = app.aktueller_benutzer())
      end
      else false
    end
  $$;

-- ---------------------------------------------------------------- Protokoll

create table app.protokoll (
  id           bigint generated always as identity primary key,
  zeit         timestamptz not null default now(),
  benutzer_id  uuid,
  mandant_id   uuid,
  tabelle      text not null,
  datensatz_id uuid,
  aktion       text not null,
  alt          jsonb,
  neu          jsonb
);
create index protokoll_datensatz_idx on app.protokoll (tabelle, datensatz_id);

create function app.protokollieren() returns trigger
  language plpgsql security definer set search_path = app, pg_temp
  as $$
  declare
    r jsonb := to_jsonb(coalesce(new, old)) - 'suche';
  begin
    insert into app.protokoll (benutzer_id, mandant_id, tabelle, datensatz_id, aktion, alt, neu)
    values (app.aktueller_benutzer(),
            coalesce((r ->> 'mandant_id'), (r ->> 'von_mandant'))::uuid,
            tg_table_name, (r ->> 'id')::uuid, lower(tg_op),
            case when tg_op <> 'INSERT' then to_jsonb(old) - 'suche' end,
            case when tg_op <> 'DELETE' then to_jsonb(new) - 'suche' end);
    return coalesce(new, old);
  end $$;

create function app.aenderung_stempeln() returns trigger
  language plpgsql
  as $$
  begin
    if new.mandant_id is distinct from old.mandant_id then
      raise exception 'Der Mandant eines Datensatzes kann nicht geändert werden';
    end if;
    new.geaendert_von := app.aktueller_benutzer();
    new.geaendert_am := now();
    new.erstellt_von := old.erstellt_von;
    new.erstellt_am := old.erstellt_am;
    return new;
  end $$;

create trigger firma_stempel before update on app.firma
  for each row execute function app.aenderung_stempeln();
create trigger kontaktperson_stempel before update on app.kontaktperson
  for each row execute function app.aenderung_stempeln();

create trigger firma_protokoll after insert or update or delete on app.firma
  for each row execute function app.protokollieren();
create trigger kontaktperson_protokoll after insert or update or delete on app.kontaktperson
  for each row execute function app.protokollieren();
create trigger kundenkonto_protokoll after insert or update or delete on app.kundenkonto
  for each row execute function app.protokollieren();
create trigger freigabe_protokoll after insert or update or delete on app.freigabe
  for each row execute function app.protokollieren();

-- ---------------------------------------------------------------- Row-Level-Security

alter table app.mandant          enable row level security;
alter table app.benutzer         enable row level security;
alter table app.benutzer_mandant enable row level security;
alter table app.firma            enable row level security;
alter table app.kontaktperson    enable row level security;
alter table app.kundenkonto      enable row level security;
alter table app.freigabe         enable row level security;
alter table app.protokoll        enable row level security;

-- Mandanten und Benutzernamen sieht jeder angemeldete Benutzer (für Herkunftsmarken und Auswahlfelder).
create policy lesen on app.mandant for select using (app.aktueller_benutzer() is not null);
create policy lesen on app.benutzer for select using (app.aktueller_benutzer() is not null);
create policy lesen on app.benutzer_mandant for select
  using (benutzer_id = app.aktueller_benutzer() or app.darf_lesen(mandant_id));

create policy lesen on app.firma for select
  using (app.darf_lesen(mandant_id) or app.freigabe_recht('firma', id) is not null);
create policy anlegen on app.firma for insert with check (app.darf_schreiben(mandant_id));
create policy aendern on app.firma for update
  using (app.darf_schreiben(mandant_id) or app.freigabe_recht('firma', id) = 'bearbeiten');
create policy loeschen on app.firma for delete using (app.darf_loeschen(mandant_id));

create policy lesen on app.kontaktperson for select
  using (app.darf_lesen(mandant_id) or app.freigabe_recht('kontaktperson', id, firma_id) is not null);
create policy anlegen on app.kontaktperson for insert with check (app.darf_schreiben(mandant_id));
create policy aendern on app.kontaktperson for update
  using (app.darf_schreiben(mandant_id) or app.freigabe_recht('kontaktperson', id, firma_id) = 'bearbeiten');
create policy loeschen on app.kontaktperson for delete using (app.darf_loeschen(mandant_id));

create policy lesen on app.kundenkonto for select
  using (app.darf_lesen(mandant_id) or app.freigabe_recht('firma', firma_id) is not null);
create policy anlegen on app.kundenkonto for insert with check (app.darf_schreiben(mandant_id));
create policy aendern on app.kundenkonto for update using (app.darf_schreiben(mandant_id));
create policy loeschen on app.kundenkonto for delete using (app.darf_loeschen(mandant_id));

create policy lesen on app.freigabe for select
  using (app.darf_lesen(von_mandant) or app.darf_lesen(an_mandant));
create policy erteilen on app.freigabe for insert
  with check (app.darf_freigeben(typ, datensatz_id, von_mandant));
create policy aendern on app.freigabe for update
  using (app.darf_freigeben(typ, datensatz_id, von_mandant))
  with check (app.darf_freigeben(typ, datensatz_id, von_mandant));
create policy widerrufen on app.freigabe for delete
  using (app.darf_freigeben(typ, datensatz_id, von_mandant));

create policy lesen on app.protokoll for select using (app.darf_loeschen(mandant_id));

-- ---------------------------------------------------------------- Rechte der Anwendungsrolle

grant usage on schema app to crm_app;
grant select on app.mandant, app.benutzer, app.benutzer_mandant, app.protokoll to crm_app;
grant select, insert, update, delete on app.firma, app.kontaktperson, app.kundenkonto, app.freigabe to crm_app;
revoke all on all functions in schema app from public;
grant execute on all functions in schema app to crm_app;
