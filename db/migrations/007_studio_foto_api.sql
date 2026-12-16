-- Uplift CRM – Studio (Medien und Nutzungsrechte) und Foto-Schnittstelle für NAV (aus dem Prototyp).
--
-- Studio
--   Medien (Bilder, PDFs, Videos) gehören einem Mandanten und können weiteren Mandanten zur Nutzung
--   zugeordnet werden (Spalte mandanten). Über Artikelnummern sind sie Artikeln zugeordnet.
--   Lizenzen beschreiben die Nutzungsrechte (gültig von/bis). Ein Medium ist verwendbar, solange
--   mindestens eine zugeordnete Lizenz gilt. Ohne Lizenz oder mit abgelaufener Lizenz ist es gesperrt.
--
-- Schnittstelle (API) je Mandant
--   Mandantenleiter und Administratoren legen API-Schlüssel an. Gespeichert wird nur der SHA-256-Wert;
--   den Schlüssel selbst sieht man genau einmal beim Anlegen. Mit dem Schlüssel ruft ein anderes System
--   (z. B. NAV) die Fotos des Mandanten ab – ohne Benutzeranmeldung, nur lesend, nur Bilder mit
--   Artikelnummer, und die Bilddatei nur, wenn die Rechte gelten.

-- ---------------------------------------------------------------- Medien

create table app.medium (
  id             uuid primary key default gen_random_uuid(),
  mandant_id     uuid not null references app.mandant,
  -- weitere Mandanten, die das Medium nutzen dürfen (der Eigentümer zählt immer)
  mandanten      uuid[] not null default '{}',
  titel          text not null check (btrim(titel) <> '' and length(titel) <= 200),
  datei_name     text not null check (btrim(datei_name) <> '' and length(datei_name) <= 200),
  mime_typ       text not null check (mime_typ in ('image/jpeg', 'image/png', 'image/webp', 'application/pdf', 'video/mp4')),
  groesse        integer not null check (groesse between 1 and 33554432),
  sha256         text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  inhalt         bytea not null,
  artikelnummern text[] not null default '{}',
  schlagwoerter  text[] not null default '{}',
  marke          text,
  kampagne       text,
  urheber        text,
  beschreibung   text,
  erstellt_von   uuid references app.benutzer default app.aktueller_benutzer(),
  erstellt_am    timestamptz not null default now(),
  geaendert_von  uuid references app.benutzer,
  geaendert_am   timestamptz,
  unique (mandant_id, sha256)
);
create index medium_mandant_idx on app.medium (mandant_id, erstellt_am desc);
create index medium_artikel_idx on app.medium using gin (artikelnummern);
create index medium_mandanten_idx on app.medium using gin (mandanten);

/** Artikelnummern und Schlagwörter: getrimmt, ohne Leere und Doppelte. */
create function app.medium_normalisieren() returns trigger
  language plpgsql set search_path = app, pg_temp
  as $$
  begin
    new.artikelnummern := coalesce((select array_agg(distinct x order by x) from unnest(new.artikelnummern) t(v),
                                    lateral (select btrim(v) as x) y where x <> ''), '{}');
    new.schlagwoerter := coalesce((select array_agg(distinct x order by x) from unnest(new.schlagwoerter) t(v),
                                   lateral (select btrim(v) as x) y where x <> ''), '{}');
    new.mandanten := coalesce((select array_agg(distinct m order by m) from unnest(new.mandanten) t(m)
                               where m is not null and m <> new.mandant_id), '{}');
    return new;
  end $$;

create trigger medium_normalisieren before insert or update on app.medium
  for each row execute function app.medium_normalisieren();
create trigger medium_stempel before update on app.medium
  for each row execute function app.aenderung_stempeln();

-- ---------------------------------------------------------------- Lizenzen

create table app.lizenz (
  id            uuid primary key default gen_random_uuid(),
  mandant_id    uuid not null references app.mandant,
  bezeichnung   text not null check (btrim(bezeichnung) <> '' and length(bezeichnung) <= 200),
  rechteinhaber text,
  bildnachweis  text,
  vertrag       text,
  gueltig_von   date,
  gueltig_bis   date,
  kanaele       text[] not null default '{}',
  notiz         text,
  erstellt_von  uuid references app.benutzer default app.aktueller_benutzer(),
  erstellt_am   timestamptz not null default now(),
  geaendert_von uuid references app.benutzer,
  geaendert_am  timestamptz,
  check (gueltig_bis is null or gueltig_von is null or gueltig_bis >= gueltig_von)
);
create index lizenz_mandant_idx on app.lizenz (mandant_id);

create trigger lizenz_stempel before update on app.lizenz
  for each row execute function app.aenderung_stempeln();

create table app.medium_lizenz (
  medium_id uuid not null references app.medium on delete cascade,
  lizenz_id uuid not null references app.lizenz on delete cascade,
  primary key (medium_id, lizenz_id)
);
create index medium_lizenz_lizenz_idx on app.medium_lizenz (lizenz_id);

/** Neue oder entfernte Lizenz ändert den Stand des Mediums (für „geändert seit“ der Schnittstelle). */
create function app.medium_lizenz_stempeln() returns trigger
  language plpgsql security definer set search_path = app, pg_temp
  as $$
  begin
    update app.medium set geaendert_am = now() where id = coalesce(new.medium_id, old.medium_id);
    return null;
  end $$;

create trigger medium_lizenz_stempeln after insert or delete on app.medium_lizenz
  for each row execute function app.medium_lizenz_stempeln();

/** Gelöschte Medien merken, damit die Schnittstelle sie dem Zielsystem als gelöscht melden kann. */
create table app.medium_geloescht (
  id             uuid primary key,
  mandant_id     uuid not null references app.mandant,
  mandanten      uuid[] not null default '{}',
  artikelnummern text[] not null default '{}',
  geloescht_am   timestamptz not null default now()
);

create function app.medium_loeschen_merken() returns trigger
  language plpgsql security definer set search_path = app, pg_temp
  as $$
  begin
    insert into app.medium_geloescht (id, mandant_id, mandanten, artikelnummern)
    values (old.id, old.mandant_id, old.mandanten, old.artikelnummern)
    on conflict (id) do update set geloescht_am = now();
    return null;
  end $$;

create trigger medium_loeschen_merken after delete on app.medium
  for each row when (old.mime_typ like 'image/%' and cardinality(old.artikelnummern) > 0)
  execute function app.medium_loeschen_merken();

/** Seit p_seit gelöschte Fotos eines Mandanten (nur IDs und Artikelnummern). */
create function app.api_fotos_geloescht(p_mandant uuid, p_seit timestamptz)
  returns table (id uuid, artikelnummern text[], geloescht_am timestamptz)
  language sql stable security definer set search_path = app, pg_temp
  as $$
    select g.id, g.artikelnummern, g.geloescht_am from app.medium_geloescht g
    where (g.mandant_id = p_mandant or p_mandant = any (g.mandanten)) and g.geloescht_am > p_seit
    order by g.geloescht_am
  $$;

/** Ab wie vielen Tagen vor Ablauf eine Lizenz als „läuft bald ab“ gilt (wie im Prototyp: 60). */
create function app.lizenz_status(p_von date, p_bis date) returns text
  language sql stable
  as $$
    select case
      when p_von is not null and p_von > current_date then 'future'
      when p_bis is null then 'ok'
      when p_bis < current_date then 'exp'
      when p_bis <= current_date + 60 then 'warn'
      else 'ok' end
  $$;

/**
 * Rechtestatus eines Mediums wie im Prototyp: gültig (ok), läuft bald ab (warn), noch nicht gültig (future),
 * abgelaufen (exp) oder ohne Lizenz (none). Die beste zugeordnete Lizenz zählt.
 */
create function app.medium_rechte(p_medium uuid) returns text
  language sql stable security definer set search_path = app, pg_temp
  as $$
    select coalesce(
      (select s from (select app.lizenz_status(l.gueltig_von, l.gueltig_bis) as s
                      from app.medium_lizenz ml join app.lizenz l on l.id = ml.lizenz_id where ml.medium_id = p_medium) x
       order by array_position(array['ok', 'warn', 'future', 'exp'], s) limit 1),
      'none')
  $$;

/** Ende der Nutzungsrechte: spätestes Ende der geltenden Lizenzen; null = unbefristet oder keine gültige Lizenz. */
create function app.medium_rechte_bis(p_medium uuid) returns date
  language sql stable security definer set search_path = app, pg_temp
  as $$
    select case when bool_or(l.gueltig_bis is null) then null else max(l.gueltig_bis) end
    from app.medium_lizenz ml join app.lizenz l on l.id = ml.lizenz_id
    where ml.medium_id = p_medium and app.lizenz_status(l.gueltig_von, l.gueltig_bis) in ('ok', 'warn')
  $$;

/** Bildnachweis(e) der geltenden Lizenzen, z. B. „Foto: Studio Meran“. */
create function app.medium_bildnachweis(p_medium uuid) returns text
  language sql stable security definer set search_path = app, pg_temp
  as $$
    select string_agg(distinct l.bildnachweis, ' / ')
    from app.medium_lizenz ml join app.lizenz l on l.id = ml.lizenz_id
    where ml.medium_id = p_medium and l.bildnachweis is not null
      and app.lizenz_status(l.gueltig_von, l.gueltig_bis) in ('ok', 'warn')
  $$;

-- ---------------------------------------------------------------- API-Schlüssel je Mandant

create table app.api_schluessel (
  id             uuid primary key default gen_random_uuid(),
  mandant_id     uuid not null references app.mandant,
  bezeichnung    text not null check (btrim(bezeichnung) <> '' and length(bezeichnung) <= 100),
  -- erste Zeichen des Schlüssels zum Wiedererkennen, z. B. „upl_3f9a…“
  anfang         text not null,
  hash           text not null unique check (hash ~ '^[0-9a-f]{64}$'),
  erstellt_von   uuid references app.benutzer default app.aktueller_benutzer(),
  erstellt_am    timestamptz not null default now(),
  zuletzt_am     timestamptz,
  aufrufe        bigint not null default 0,
  widerrufen_von uuid references app.benutzer,
  widerrufen_am  timestamptz
);
create index api_schluessel_mandant_idx on app.api_schluessel (mandant_id);

/**
 * Prüft einen API-Schlüssel (als SHA-256-Wert) und liefert seinen Mandanten.
 * Zählt den Aufruf. Unbekannte oder widerrufene Schlüssel: null.
 */
create function app.api_anmelden(p_hash text) returns uuid
  language sql volatile security definer set search_path = app, pg_temp
  as $$
    update app.api_schluessel set zuletzt_am = now(), aufrufe = aufrufe + 1
    where hash = p_hash and widerrufen_am is null
    returning mandant_id
  $$;

/**
 * Fotos eines Mandanten für die Schnittstelle: Bilder mit mindestens einer Artikelnummer, die dem
 * Mandanten gehören oder ihm zugeordnet sind. Mit p_alle auch gesperrte (ohne oder mit abgelaufener
 * Lizenz), damit das Zielsystem sie entfernen kann. p_seit: nur seitdem geänderte Fotos; dazu zählen
 * auch Änderungen an Lizenzen und Lizenzen, die seitdem abgelaufen oder gültig geworden sind.
 */
create function app.api_fotos(p_mandant uuid, p_seit timestamptz, p_artikel text, p_alle boolean)
  returns table (
    id uuid, titel text, datei_name text, mime_typ text, groesse integer, sha256 text, artikelnummern text[],
    marke text, schlagwoerter text[], urheber text, bildnachweis text, rechte text, rechte_bis date,
    verwendbar boolean, geaendert_am timestamptz)
  language sql stable security definer set search_path = app, pg_temp
  as $$
    select m.id, m.titel, m.datei_name, m.mime_typ, m.groesse, m.sha256, m.artikelnummern, m.marke, m.schlagwoerter,
           m.urheber, app.medium_bildnachweis(m.id), r.rechte, app.medium_rechte_bis(m.id), r.rechte in ('ok', 'warn'),
           greatest(coalesce(m.geaendert_am, m.erstellt_am), lz.geaendert)
    from app.medium m
    cross join lateral (select app.medium_rechte(m.id) as rechte) r
    left join lateral (
      select max(greatest(coalesce(l.geaendert_am, l.erstellt_am),
                          case when l.gueltig_bis < current_date then (l.gueltig_bis + 1)::timestamptz end,
                          case when l.gueltig_von <= current_date then l.gueltig_von::timestamptz end)) as geaendert
      from app.medium_lizenz ml join app.lizenz l on l.id = ml.lizenz_id where ml.medium_id = m.id) lz on true
    where (m.mandant_id = p_mandant or p_mandant = any (m.mandanten))
      and m.mime_typ like 'image/%'
      and cardinality(m.artikelnummern) > 0
      and (p_artikel is null or lower(p_artikel) = any (select lower(a) from unnest(m.artikelnummern) a))
      and (p_alle or r.rechte in ('ok', 'warn'))
      and (p_seit is null or greatest(coalesce(m.geaendert_am, m.erstellt_am), lz.geaendert) > p_seit)
    order by greatest(coalesce(m.geaendert_am, m.erstellt_am), lz.geaendert), m.id
  $$;

/** Bilddatei für die Schnittstelle: nur Bilder des Mandanten mit Artikelnummer und geltenden Rechten. */
create function app.api_foto_datei(p_mandant uuid, p_medium uuid)
  returns table (datei_name text, mime_typ text, sha256 text, inhalt bytea, verwendbar boolean)
  language sql stable security definer set search_path = app, pg_temp
  as $$
    select m.datei_name, m.mime_typ, m.sha256, m.inhalt, app.medium_rechte(m.id) in ('ok', 'warn')
    from app.medium m
    where m.id = p_medium and (m.mandant_id = p_mandant or p_mandant = any (m.mandanten))
      and m.mime_typ like 'image/%' and cardinality(m.artikelnummern) > 0
  $$;

/** Name des Mandanten zum Schlüssel (der Schnittstelle fehlt ein angemeldeter Benutzer für die RLS). */
create function app.api_mandant(p_mandant uuid)
  returns table (id uuid, name text, kurz text)
  language sql stable security definer set search_path = app, pg_temp
  as $$ select m.id, m.name, m.kurz from app.mandant m where m.id = p_mandant $$;

-- ---------------------------------------------------------------- Row-Level-Security

alter table app.medium enable row level security;
alter table app.lizenz enable row level security;
alter table app.medium_lizenz enable row level security;
alter table app.api_schluessel enable row level security;
alter table app.medium_geloescht enable row level security;

-- Lesen: Eigentümer-Mandant oder ein zugeordneter Mandant. Ändern: nur im Eigentümer-Mandanten.
create policy lesen on app.medium for select
  using (app.darf_lesen(mandant_id) or exists (select from unnest(mandanten) m where app.darf_lesen(m)));
create policy anlegen on app.medium for insert with check (app.darf_schreiben(mandant_id));
create policy aendern on app.medium for update using (app.darf_schreiben(mandant_id));
create policy loeschen on app.medium for delete
  using (app.darf_loeschen(mandant_id) or (erstellt_von = app.aktueller_benutzer() and app.darf_schreiben(mandant_id)));

create policy lesen on app.lizenz for select using (app.darf_lesen(mandant_id));
create policy anlegen on app.lizenz for insert with check (app.darf_schreiben(mandant_id));
create policy aendern on app.lizenz for update using (app.darf_schreiben(mandant_id));
create policy loeschen on app.lizenz for delete using (app.darf_loeschen(mandant_id));

-- Zuordnung: Medium und Lizenz müssen im selben Mandanten liegen, in dem man schreiben darf.
create policy lesen on app.medium_lizenz for select
  using (exists (select from app.medium m where m.id = medium_id));
create policy anlegen on app.medium_lizenz for insert with check (
  exists (select from app.medium m join app.lizenz l on l.id = lizenz_id
          where m.id = medium_id and l.mandant_id = m.mandant_id and app.darf_schreiben(m.mandant_id)));
create policy loeschen on app.medium_lizenz for delete
  using (exists (select from app.medium m where m.id = medium_id and app.darf_schreiben(m.mandant_id)));

-- API-Schlüssel verwalten nur Mandantenleiter und Administratoren; löschen geht nicht, nur widerrufen.
create policy lesen on app.api_schluessel for select using (app.darf_loeschen(mandant_id));
create policy anlegen on app.api_schluessel for insert with check (app.darf_loeschen(mandant_id));
create policy widerrufen on app.api_schluessel for update using (app.darf_loeschen(mandant_id));

grant select, insert, update, delete on app.medium, app.lizenz to crm_app;
grant select, insert, delete on app.medium_lizenz to crm_app;
grant select, insert on app.api_schluessel to crm_app;
grant update (widerrufen_von, widerrufen_am) on app.api_schluessel to crm_app;

revoke all on function app.medium_normalisieren(), app.lizenz_status(date, date), app.medium_rechte(uuid),
  app.medium_rechte_bis(uuid), app.medium_bildnachweis(uuid), app.api_anmelden(text),
  app.api_fotos(uuid, timestamptz, text, boolean), app.api_foto_datei(uuid, uuid), app.medium_lizenz_stempeln(),
  app.medium_loeschen_merken(), app.api_fotos_geloescht(uuid, timestamptz), app.api_mandant(uuid) from public;
grant execute on function app.medium_normalisieren(), app.lizenz_status(date, date), app.medium_rechte(uuid),
  app.medium_rechte_bis(uuid), app.medium_bildnachweis(uuid), app.api_anmelden(text),
  app.api_fotos(uuid, timestamptz, text, boolean), app.api_foto_datei(uuid, uuid), app.medium_lizenz_stempeln(),
  app.medium_loeschen_merken(), app.api_fotos_geloescht(uuid, timestamptz), app.api_mandant(uuid) to crm_app;
