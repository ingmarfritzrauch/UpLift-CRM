-- Uplift CRM – Shop-Einstellungen je Mandant (Aussehen, Kollektionen, Einbindung in die eigene Website).
--
-- Jeder Mandant gestaltet seinen Medien-Shop selbst: Titel, Einleitung, Farbe, Logo, Titelbild, ob der Shop geöffnet ist,
-- ob Gäste ohne Anmeldung stöbern dürfen,
-- und Kollektionen (Kacheln auf der Startseite, die Medien nach Schlagwort oder Marke bündeln).
-- Erlaubte Websites (domains) dürfen den Shop per iframe einbetten.
-- Verwalten dürfen Mandantenleiter und Administratoren.

create table app.shop_einstellung (
  mandant_id    uuid primary key references app.mandant,
  aktiv         boolean not null default true,
  titel         text check (length(titel) <= 120),
  einleitung    text check (length(einleitung) <= 2000),
  farbe         text check (farbe ~ '^#[0-9a-fA-F]{6}$'),
  logo          bytea check (octet_length(logo) <= 1048576),
  logo_mime     text check (logo_mime in ('image/png', 'image/jpeg', 'image/webp')),
  -- großes Titelbild oben auf der Startseite
  hintergrund      bytea check (octet_length(hintergrund) <= 5242880),
  hintergrund_mime text check (hintergrund_mime in ('image/png', 'image/jpeg', 'image/webp')),
  -- Gäste dürfen ohne Anmeldung stöbern (Vorschau); herunterladen nur angemeldete, freigegebene Kunden
  gaeste        boolean not null default false,
  domains       text[] not null default '{}',
  erstellt_von  uuid references app.benutzer default app.aktueller_benutzer(),
  erstellt_am   timestamptz not null default now(),
  geaendert_von uuid references app.benutzer,
  geaendert_am  timestamptz
);

create trigger shop_einstellung_stempel before update on app.shop_einstellung
  for each row execute function app.aenderung_stempeln();

create table app.shop_kollektion (
  id           uuid primary key default gen_random_uuid(),
  mandant_id   uuid not null references app.mandant,
  name         text not null check (btrim(name) <> '' and length(name) <= 100),
  beschreibung text check (length(beschreibung) <= 500),
  -- Filter: Medien mit diesem Schlagwort oder dieser Marke (Groß-/Kleinschreibung egal)
  schlagwort   text not null check (btrim(schlagwort) <> '' and length(schlagwort) <= 100),
  reihenfolge  integer not null default 0,
  erstellt_am  timestamptz not null default now()
);
create index shop_kollektion_mandant_idx on app.shop_kollektion (mandant_id, reihenfolge);

alter table app.shop_einstellung enable row level security;
alter table app.shop_kollektion enable row level security;

create policy lesen on app.shop_einstellung for select using (app.darf_lesen(mandant_id));
create policy anlegen on app.shop_einstellung for insert with check (app.darf_loeschen(mandant_id));
create policy aendern on app.shop_einstellung for update using (app.darf_loeschen(mandant_id));

create policy lesen on app.shop_kollektion for select using (app.darf_lesen(mandant_id));
create policy anlegen on app.shop_kollektion for insert with check (app.darf_loeschen(mandant_id));
create policy aendern on app.shop_kollektion for update using (app.darf_loeschen(mandant_id));
create policy loeschen on app.shop_kollektion for delete using (app.darf_loeschen(mandant_id));

grant select, insert, update on app.shop_einstellung to crm_app;
grant select, insert, update, delete on app.shop_kollektion to crm_app;

/** Aussehen des Shops für die öffentliche Portal-Seite (ohne Anmeldung). */
create function app.portal_aussehen(p_mandant uuid)
  returns table (aktiv boolean, titel text, einleitung text, farbe text, logo boolean, hintergrund boolean, gaeste boolean, domains text[])
  language sql stable security definer set search_path = app, pg_temp
  as $$
    select coalesce(s.aktiv, true), s.titel, s.einleitung, coalesce(s.farbe, m.farbe), s.logo is not null, s.hintergrund is not null,
           coalesce(s.gaeste, false), coalesce(s.domains, '{}')
    from app.mandant m left join app.shop_einstellung s on s.mandant_id = m.id
    where m.id = p_mandant
  $$;

create function app.portal_bild(p_mandant uuid, p_art text)
  returns table (inhalt bytea, mime text)
  language sql stable security definer set search_path = app, pg_temp
  as $$
    select case p_art when 'logo' then s.logo else s.hintergrund end, case p_art when 'logo' then s.logo_mime else s.hintergrund_mime end
    from app.shop_einstellung s where s.mandant_id = p_mandant and (case p_art when 'logo' then s.logo else s.hintergrund end) is not null
  $$;

/**
 * Medien im Shop eines Mandanten für Gäste (ohne Anmeldung), nur wenn der Mandant das erlaubt und der Shop offen ist.
 * Gleiche Regeln wie für Kunden: für den Shop freigegeben, geprüft, gültige Lizenz.
 */
create function app.portal_gast_shop(p_mandant uuid, p_such text[])
  returns table (id uuid, titel text, mime_typ text, groesse integer, artikelnummern text[], schlagwoerter text[], marke text,
                 urheber text, beschreibung text, bildnachweis text, rechte_bis date, medienlizenzen jsonb, erstellt_am timestamptz)
  language sql stable security definer set search_path = app, pg_temp
  as $$
    select m.id, m.titel, m.mime_typ, m.groesse, m.artikelnummern, m.schlagwoerter, m.marke, m.urheber, m.beschreibung,
           app.medium_bildnachweis(m.id), app.medium_rechte_bis(m.id), app.shop_medienlizenzen(m.id), m.erstellt_am
    from app.medium m
    where exists (select from app.shop_einstellung s where s.mandant_id = p_mandant and s.gaeste and s.aktiv)
      and m.shop and m.pruefung = 'ok' and (m.mandant_id = p_mandant or p_mandant = any (m.mandanten))
      and app.medium_rechte(m.id) in ('ok', 'warn')
      and (select bool_and(lower(concat_ws(' ', m.titel, m.marke, m.urheber, m.beschreibung, array_to_string(m.artikelnummern, ' '),
                                           array_to_string(m.schlagwoerter, ' '))) like '%' || w || '%')
           from unnest(coalesce(p_such, '{}')) w) is not false
    order by m.erstellt_am desc limit 500
  $$;

create function app.portal_gast_vorschau(p_mandant uuid, p_medium uuid)
  returns table (mime_typ text, inhalt bytea)
  language sql stable security definer set search_path = app, pg_temp
  as $$
    select m.mime_typ, m.inhalt from app.medium m
    where m.id = p_medium and m.mime_typ like 'image/%' and app.shop_sichtbar(p_mandant, m.id)
      and exists (select from app.shop_einstellung s where s.mandant_id = p_mandant and s.gaeste and s.aktiv)
  $$;

/**
 * Kollektionen eines Mandanten mit Anzahl sichtbarer Medien und bis zu vier Vorschaubildern.
 * Der Aufrufer prüft vorher, ob der Kunde angemeldet ist oder Gäste stöbern dürfen.
 */
create function app.portal_kollektionen(p_mandant uuid)
  returns table (id uuid, name text, beschreibung text, schlagwort text, anzahl integer, bilder uuid[])
  language sql stable security definer set search_path = app, pg_temp
  as $$
    with k as (select p_mandant as mandant_id),
    sichtbar as (
      select m.id, m.marke, m.schlagwoerter, m.mime_typ, m.erstellt_am from app.medium m, k
      where m.shop and m.pruefung = 'ok' and (m.mandant_id = k.mandant_id or k.mandant_id = any (m.mandanten))
        and app.medium_rechte(m.id) in ('ok', 'warn'))
    select c.id, c.name, c.beschreibung, c.schlagwort,
           (select count(*)::int from sichtbar s where lower(c.schlagwort) = lower(coalesce(s.marke, ''))
              or lower(c.schlagwort) = any (select lower(x) from unnest(s.schlagwoerter) x)),
           coalesce((select array_agg(b.id) from (select s.id from sichtbar s where s.mime_typ like 'image/%'
              and (lower(c.schlagwort) = lower(coalesce(s.marke, '')) or lower(c.schlagwort) = any (select lower(x) from unnest(s.schlagwoerter) x))
              order by s.erstellt_am desc limit 4) b), '{}')
    from app.shop_kollektion c, k where c.mandant_id = k.mandant_id
    order by c.reihenfolge, c.name
  $$;

revoke all on function app.portal_aussehen(uuid), app.portal_bild(uuid, text), app.portal_kollektionen(uuid),
  app.portal_gast_shop(uuid, text[]), app.portal_gast_vorschau(uuid, uuid) from public;
grant execute on function app.portal_aussehen(uuid), app.portal_bild(uuid, text), app.portal_kollektionen(uuid),
  app.portal_gast_shop(uuid, text[]), app.portal_gast_vorschau(uuid, uuid) to crm_app;
