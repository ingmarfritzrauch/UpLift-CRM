-- Uplift CRM – Externe Uploads ins Studio und Medien-Shop (Portal für Externe).
--
-- Externe Konten
--   Lieferanten, Fotografen und Agenturen laden Medien mit Schlagwörtern ins Studio hoch.
--   Kunden laden im Shop die Medien herunter, die wir für den Shop freigegeben haben.
--   Ein Konto entsteht entweder über die Registrierung im Portal (Status „beantragt“, intern freigeben)
--   oder intern (Status „freigegeben“ mit Einladungslink, über den die Person ihr Passwort setzt).
--   Externe sind keine CRM-Benutzer: Sie melden sich mit E-Mail und Passwort am Portal an und
--   erreichen die Datenbank nur über die Funktionen app.portal_* (wie die NAV-Schnittstelle über app.api_*).
--
-- Uploads von Externen
--   landen im Studio mit Prüfstatus „offen“. Erst nach interner Prüfung („ok“) gehen sie an NAV oder
--   in den Shop. Hat das Konto eine Standard-Lizenz, bekommt jeder Upload sie gleich zugeordnet.
--
-- Shop
--   Medien mit shop = true, Prüfstatus ok und gültiger Lizenz sieht jeder freigegebene Kunde des Mandanten.
--   Vor jedem Download bestätigt der Kunde unsere Nutzungslizenz (aktuelle Fassung des Mandanten) und die
--   Bedingungen der Medienlizenz (Rechteinhaber, Bildnachweis, Kanäle, Laufzeit). Jede Bestätigung wird mit
--   dem Wortlaut zum Zeitpunkt gespeichert (app.shop_download) und gilt 24 Stunden für den Download.

-- ---------------------------------------------------------------- Externe Konten

create table app.extern_konto (
  id                 uuid primary key default gen_random_uuid(),
  mandant_id         uuid not null references app.mandant,
  rolle              text not null check (rolle in ('lieferant', 'fotograf', 'agentur', 'kunde')),
  name               text not null check (btrim(name) <> '' and length(name) <= 200),
  firma              text check (length(firma) <= 200),
  email              text not null check (email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' and length(email) <= 200),
  telefon            text check (length(telefon) <= 50),
  nachricht          text check (length(nachricht) <= 2000),
  status             text not null default 'beantragt' check (status in ('beantragt', 'freigegeben', 'gesperrt', 'abgelehnt')),
  herkunft           text not null default 'portal' check (herkunft in ('portal', 'intern')),
  -- Lizenz, die jeder Upload dieses Kontos automatisch erhält (z. B. Rahmenvertrag mit dem Fotografen)
  lizenz_id          uuid references app.lizenz on delete set null,
  notiz              text,
  passwort_hash      text,
  einladung_hash     text unique check (einladung_hash ~ '^[0-9a-f]{64}$'),
  einladung_bis      timestamptz,
  fehlversuche       integer not null default 0,
  gesperrt_bis       timestamptz,
  zuletzt_angemeldet timestamptz,
  freigegeben_von    uuid references app.benutzer,
  freigegeben_am     timestamptz,
  erstellt_von       uuid references app.benutzer default app.aktueller_benutzer(),
  erstellt_am        timestamptz not null default now(),
  geaendert_von      uuid references app.benutzer,
  geaendert_am       timestamptz
);
create unique index extern_konto_email_idx on app.extern_konto (mandant_id, lower(email));

create trigger extern_konto_stempel before update on app.extern_konto
  for each row execute function app.aenderung_stempeln();

/** Freigabe merken; Lizenz des Kontos muss zum Mandanten gehören. */
create function app.extern_konto_pruefen() returns trigger
  language plpgsql security definer set search_path = app, pg_temp
  as $$
  begin
    new.email := lower(btrim(new.email));
    if new.lizenz_id is not null and not exists (select from app.lizenz l where l.id = new.lizenz_id and l.mandant_id = new.mandant_id) then
      raise exception 'Die Lizenz gehört zu einem anderen Mandanten.';
    end if;
    if new.status = 'freigegeben' and (tg_op = 'INSERT' or old.status is distinct from 'freigegeben') then
      new.freigegeben_am := now();
      new.freigegeben_von := app.aktueller_benutzer();
    end if;
    return new;
  end $$;

create trigger extern_konto_pruefen before insert or update on app.extern_konto
  for each row execute function app.extern_konto_pruefen();

create table app.extern_sitzung (
  hash        text primary key check (hash ~ '^[0-9a-f]{64}$'),
  konto_id    uuid not null references app.extern_konto on delete cascade,
  erstellt_am timestamptz not null default now(),
  ablauf      timestamptz not null
);
create index extern_sitzung_konto_idx on app.extern_sitzung (konto_id);

-- ---------------------------------------------------------------- Medien: Herkunft, Prüfung, Shop

alter table app.medium
  add column extern_konto_id uuid references app.extern_konto on delete set null,
  add column pruefung text not null default 'ok' check (pruefung in ('offen', 'ok', 'abgelehnt')),
  add column pruef_notiz text,
  add column shop boolean not null default false;
create index medium_extern_idx on app.medium (extern_konto_id) where extern_konto_id is not null;
create index medium_shop_idx on app.medium (mandant_id) where shop;

-- ---------------------------------------------------------------- Nutzungslizenz (unsere Bedingungen für den Shop)

create table app.nutzungslizenz (
  id           uuid primary key default gen_random_uuid(),
  mandant_id   uuid not null references app.mandant,
  version      integer not null,
  titel        text not null check (btrim(titel) <> '' and length(titel) <= 200),
  text         text not null check (btrim(text) <> '' and length(text) <= 20000),
  erstellt_von uuid references app.benutzer default app.aktueller_benutzer(),
  erstellt_am  timestamptz not null default now(),
  unique (mandant_id, version)
);

/** Jede Änderung ist eine neue Fassung (Version zählt je Mandant hoch); alte Fassungen bleiben für den Nachweis. */
create function app.nutzungslizenz_version() returns trigger
  language plpgsql security definer set search_path = app, pg_temp
  as $$
  begin
    perform pg_advisory_xact_lock(hashtext('nutzungslizenz:' || new.mandant_id));
    new.version := coalesce((select max(version) from app.nutzungslizenz where mandant_id = new.mandant_id), 0) + 1;
    return new;
  end $$;

create trigger nutzungslizenz_version before insert on app.nutzungslizenz
  for each row execute function app.nutzungslizenz_version();

-- ---------------------------------------------------------------- Shop-Downloads (Bestätigungen)

create table app.shop_download (
  id                 uuid primary key default gen_random_uuid(),
  mandant_id         uuid not null references app.mandant,
  konto_id           uuid not null references app.extern_konto on delete cascade,
  medium_id          uuid references app.medium on delete set null,
  medium_titel       text not null,
  nutzungslizenz_id  uuid not null references app.nutzungslizenz,
  -- Bedingungen der Medienlizenz(en) zum Zeitpunkt der Bestätigung
  medienlizenzen     jsonb not null default '[]',
  zweck              text check (length(zweck) <= 500),
  ip                 text,
  bestaetigt_am      timestamptz not null default now(),
  heruntergeladen_am timestamptz,
  downloads          integer not null default 0
);
create index shop_download_mandant_idx on app.shop_download (mandant_id, bestaetigt_am desc);
create index shop_download_konto_idx on app.shop_download (konto_id, medium_id);

-- ---------------------------------------------------------------- NAV-Schnittstelle: nur geprüfte Medien

create or replace function app.api_fotos(p_mandant uuid, p_seit timestamptz, p_artikel text, p_alle boolean)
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
      and m.pruefung = 'ok'
      and (p_artikel is null or lower(p_artikel) = any (select lower(a) from unnest(m.artikelnummern) a))
      and (p_alle or r.rechte in ('ok', 'warn'))
      and (p_seit is null or greatest(coalesce(m.geaendert_am, m.erstellt_am), lz.geaendert) > p_seit)
    order by greatest(coalesce(m.geaendert_am, m.erstellt_am), lz.geaendert), m.id
  $$;

create or replace function app.api_foto_datei(p_mandant uuid, p_medium uuid)
  returns table (datei_name text, mime_typ text, sha256 text, inhalt bytea, verwendbar boolean)
  language sql stable security definer set search_path = app, pg_temp
  as $$
    select m.datei_name, m.mime_typ, m.sha256, m.inhalt, app.medium_rechte(m.id) in ('ok', 'warn')
    from app.medium m
    where m.id = p_medium and (m.mandant_id = p_mandant or p_mandant = any (m.mandanten))
      and m.mime_typ like 'image/%' and cardinality(m.artikelnummern) > 0 and m.pruefung = 'ok'
  $$;

-- ---------------------------------------------------------------- Portal: öffentlich (ohne Anmeldung)

/** Mandant zum Kürzel in der Portal-Adresse (/portal/ol). */
create function app.portal_mandant(p_kurz text)
  returns table (id uuid, name text, kurz text, farbe text)
  language sql stable security definer set search_path = app, pg_temp
  as $$ select m.id, m.name, m.kurz, m.farbe from app.mandant m where lower(m.kurz) = lower(p_kurz) $$;

/** Registrierung. Gibt es die E-Mail im Mandanten schon, passiert nichts (null) – ohne das zu verraten. */
create function app.portal_registrieren(p_mandant uuid, p_rolle text, p_name text, p_firma text, p_email text,
  p_telefon text, p_nachricht text, p_passwort_hash text) returns uuid
  language plpgsql volatile security definer set search_path = app, pg_temp
  as $$
  declare v uuid;
  begin
    insert into app.extern_konto (mandant_id, rolle, name, firma, email, telefon, nachricht, passwort_hash, status, herkunft, erstellt_von)
    values (p_mandant, p_rolle, p_name, p_firma, p_email, p_telefon, p_nachricht, p_passwort_hash, 'beantragt', 'portal', null)
    on conflict do nothing
    returning id into v;
    return v;
  end $$;

/** Für die Anmeldung: Passwort-Hash und Status zur E-Mail. */
create function app.portal_konto_per_email(p_mandant uuid, p_email text)
  returns table (id uuid, passwort_hash text, status text, gesperrt_bis timestamptz)
  language sql stable security definer set search_path = app, pg_temp
  as $$
    select k.id, k.passwort_hash, k.status, k.gesperrt_bis from app.extern_konto k
    where k.mandant_id = p_mandant and k.email = lower(btrim(p_email))
  $$;

/** Ergebnis einer Anmeldung: Bei Erfolg neue Sitzung, sonst Fehlversuch zählen (nach 5 Fehlversuchen 15 Minuten Sperre). */
create function app.portal_anmeldung(p_konto uuid, p_ok boolean, p_sitzung_hash text, p_ablauf timestamptz) returns void
  language plpgsql volatile security definer set search_path = app, pg_temp
  as $$
  begin
    if p_ok then
      update app.extern_konto set fehlversuche = 0, gesperrt_bis = null, zuletzt_angemeldet = now() where id = p_konto;
      delete from app.extern_sitzung where konto_id = p_konto and ablauf < now();
      insert into app.extern_sitzung (hash, konto_id, ablauf) values (p_sitzung_hash, p_konto, p_ablauf);
    else
      update app.extern_konto set fehlversuche = fehlversuche + 1,
        gesperrt_bis = case when fehlversuche + 1 >= 5 then now() + interval '15 minutes' else gesperrt_bis end
      where id = p_konto;
    end if;
  end $$;

/** Angemeldetes Konto zur Sitzung; nur freigegebene Konten mit gültiger Sitzung. */
create function app.portal_sitzung(p_hash text)
  returns table (konto_id uuid, mandant_id uuid, rolle text, name text, firma text, email text,
                 mandant_name text, mandant_kurz text, lizenz text)
  language sql stable security definer set search_path = app, pg_temp
  as $$
    select k.id, k.mandant_id, k.rolle, k.name, k.firma, k.email, m.name, m.kurz, l.bezeichnung
    from app.extern_sitzung s
    join app.extern_konto k on k.id = s.konto_id and k.status = 'freigegeben'
    join app.mandant m on m.id = k.mandant_id
    left join app.lizenz l on l.id = k.lizenz_id
    where s.hash = p_hash and s.ablauf > now()
  $$;

create function app.portal_abmelden(p_hash text) returns void
  language sql volatile security definer set search_path = app, pg_temp
  as $$ delete from app.extern_sitzung where hash = p_hash $$;

/** Einladung: zeigt, für wen sie gilt (nur solange gültig). */
create function app.portal_einladung(p_hash text)
  returns table (name text, email text, rolle text, mandant_name text, mandant_kurz text)
  language sql stable security definer set search_path = app, pg_temp
  as $$
    select k.name, k.email, k.rolle, m.name, m.kurz from app.extern_konto k join app.mandant m on m.id = k.mandant_id
    where k.einladung_hash = p_hash and k.einladung_bis > now() and k.status = 'freigegeben'
  $$;

/** Einladung einlösen: Passwort setzen; der Link gilt danach nicht mehr. Alte Sitzungen enden. */
create function app.portal_einladung_einloesen(p_hash text, p_passwort_hash text) returns uuid
  language plpgsql volatile security definer set search_path = app, pg_temp
  as $$
  declare v uuid;
  begin
    update app.extern_konto set passwort_hash = p_passwort_hash, einladung_hash = null, einladung_bis = null,
      fehlversuche = 0, gesperrt_bis = null
    where einladung_hash = p_hash and einladung_bis > now() and status = 'freigegeben'
    returning id into v;
    if v is not null then delete from app.extern_sitzung where konto_id = v; end if;
    return v;
  end $$;

-- ---------------------------------------------------------------- Portal: Uploads (Lieferanten, Fotografen, Agenturen)

create function app.portal_uploader(p_konto uuid) returns app.extern_konto
  language plpgsql stable security definer set search_path = app, pg_temp
  as $$
  declare k app.extern_konto;
  begin
    select * into k from app.extern_konto where id = p_konto and status = 'freigegeben' and rolle <> 'kunde';
    if k.id is null then raise exception 'Dieses Konto darf nicht hochladen.' using errcode = '42501'; end if;
    return k;
  end $$;

create function app.portal_hochladen(p_konto uuid, p_titel text, p_datei_name text, p_mime text, p_groesse integer,
  p_sha256 text, p_inhalt bytea, p_artikel text[], p_schlagwoerter text[], p_urheber text, p_beschreibung text) returns uuid
  language plpgsql volatile security definer set search_path = app, pg_temp
  as $$
  declare k app.extern_konto; v uuid;
  begin
    k := app.portal_uploader(p_konto);
    if exists (select from app.medium where mandant_id = k.mandant_id and sha256 = p_sha256) then
      raise exception 'Diese Datei liegt schon im Studio.' using errcode = '23505';
    end if;
    insert into app.medium (mandant_id, titel, datei_name, mime_typ, groesse, sha256, inhalt, artikelnummern, schlagwoerter,
                            urheber, beschreibung, extern_konto_id, pruefung, erstellt_von)
    values (k.mandant_id, p_titel, p_datei_name, p_mime, p_groesse, p_sha256, p_inhalt, coalesce(p_artikel, '{}'),
            coalesce(p_schlagwoerter, '{}'), coalesce(nullif(btrim(p_urheber), ''), k.firma, k.name), p_beschreibung, k.id, 'offen', null)
    returning id into v;
    if k.lizenz_id is not null then insert into app.medium_lizenz (medium_id, lizenz_id) values (v, k.lizenz_id); end if;
    return v;
  end $$;

create function app.portal_meine_medien(p_konto uuid)
  returns table (id uuid, titel text, datei_name text, mime_typ text, groesse integer, artikelnummern text[],
                 schlagwoerter text[], urheber text, beschreibung text, pruefung text, pruef_notiz text, erstellt_am timestamptz)
  language sql stable security definer set search_path = app, pg_temp
  as $$
    select m.id, m.titel, m.datei_name, m.mime_typ, m.groesse, m.artikelnummern, m.schlagwoerter, m.urheber, m.beschreibung,
           m.pruefung, m.pruef_notiz, m.erstellt_am
    from app.medium m where m.extern_konto_id = p_konto and (app.portal_uploader(p_konto)).id is not null
    order by m.erstellt_am desc limit 500
  $$;

/** Eigene Uploads ändern, solange sie noch nicht geprüft sind. null-Werte lassen das Feld unverändert. */
create function app.portal_medium_aendern(p_konto uuid, p_id uuid, p_titel text, p_artikel text[], p_schlagwoerter text[],
  p_urheber text, p_beschreibung text) returns boolean
  language plpgsql volatile security definer set search_path = app, pg_temp
  as $$
  begin
    perform app.portal_uploader(p_konto);
    update app.medium set titel = coalesce(p_titel, titel), artikelnummern = coalesce(p_artikel, artikelnummern),
      schlagwoerter = coalesce(p_schlagwoerter, schlagwoerter), urheber = coalesce(p_urheber, urheber),
      beschreibung = coalesce(p_beschreibung, beschreibung)
    where id = p_id and extern_konto_id = p_konto and pruefung = 'offen';
    return found;
  end $$;

/** Eigenen, noch nicht geprüften Upload zurückziehen. */
create function app.portal_medium_zurueckziehen(p_konto uuid, p_id uuid) returns boolean
  language plpgsql volatile security definer set search_path = app, pg_temp
  as $$
  begin
    perform app.portal_uploader(p_konto);
    delete from app.medium where id = p_id and extern_konto_id = p_konto and pruefung = 'offen';
    return found;
  end $$;

create function app.portal_eigene_datei(p_konto uuid, p_id uuid)
  returns table (datei_name text, mime_typ text, inhalt bytea)
  language sql stable security definer set search_path = app, pg_temp
  as $$
    select m.datei_name, m.mime_typ, m.inhalt from app.medium m
    where m.id = p_id and m.extern_konto_id = p_konto and (app.portal_uploader(p_konto)).id is not null
  $$;

-- ---------------------------------------------------------------- Portal: Shop (Kunden)

create function app.portal_kunde(p_konto uuid) returns app.extern_konto
  language plpgsql stable security definer set search_path = app, pg_temp
  as $$
  declare k app.extern_konto;
  begin
    select * into k from app.extern_konto where id = p_konto and status = 'freigegeben' and rolle = 'kunde';
    if k.id is null then raise exception 'Dieses Konto hat keinen Zugang zum Shop.' using errcode = '42501'; end if;
    return k;
  end $$;

/** Im Shop sichtbar: freigegeben für den Shop, geprüft, mit geltender Lizenz, im Mandanten des Kunden (eigen oder zugeordnet). */
create function app.shop_sichtbar(p_mandant uuid, p_medium uuid) returns boolean
  language sql stable security definer set search_path = app, pg_temp
  as $$
    select exists (select from app.medium m where m.id = p_medium and m.shop and m.pruefung = 'ok'
                   and (m.mandant_id = p_mandant or p_mandant = any (m.mandanten))
                   and app.medium_rechte(m.id) in ('ok', 'warn'))
  $$;

/** Bedingungen der geltenden Medienlizenzen, wie sie der Kunde bestätigt. */
create function app.shop_medienlizenzen(p_medium uuid) returns jsonb
  language sql stable security definer set search_path = app, pg_temp
  as $$
    select coalesce(jsonb_agg(jsonb_build_object(
             'bezeichnung', l.bezeichnung, 'rechteinhaber', l.rechteinhaber, 'bildnachweis', l.bildnachweis,
             'kanaele', to_jsonb(l.kanaele), 'gueltig_von', l.gueltig_von, 'gueltig_bis', l.gueltig_bis, 'hinweis', l.notiz)
             order by l.bezeichnung), '[]')
    from app.medium_lizenz ml join app.lizenz l on l.id = ml.lizenz_id
    where ml.medium_id = p_medium and app.lizenz_status(l.gueltig_von, l.gueltig_bis) in ('ok', 'warn')
  $$;

create function app.portal_nutzungslizenz(p_konto uuid)
  returns table (id uuid, version integer, titel text, text text, erstellt_am timestamptz)
  language sql stable security definer set search_path = app, pg_temp
  as $$
    select n.id, n.version, n.titel, n.text, n.erstellt_am from app.nutzungslizenz n
    where n.mandant_id = (app.portal_kunde(p_konto)).mandant_id
    order by n.version desc limit 1
  $$;

create function app.portal_shop(p_konto uuid, p_such text[])
  returns table (id uuid, titel text, mime_typ text, groesse integer, artikelnummern text[], schlagwoerter text[], marke text,
                 urheber text, beschreibung text, bildnachweis text, rechte_bis date, medienlizenzen jsonb, bestaetigt_bis timestamptz)
  language sql stable security definer set search_path = app, pg_temp
  as $$
    with k as (select * from app.portal_kunde(p_konto))
    select m.id, m.titel, m.mime_typ, m.groesse, m.artikelnummern, m.schlagwoerter, m.marke, m.urheber, m.beschreibung,
           app.medium_bildnachweis(m.id), app.medium_rechte_bis(m.id), app.shop_medienlizenzen(m.id),
           (select max(d.bestaetigt_am) + interval '24 hours' from app.shop_download d
            where d.konto_id = p_konto and d.medium_id = m.id and d.bestaetigt_am > now() - interval '24 hours')
    from app.medium m, k
    where m.shop and m.pruefung = 'ok' and (m.mandant_id = k.mandant_id or k.mandant_id = any (m.mandanten))
      and app.medium_rechte(m.id) in ('ok', 'warn')
      and (select bool_and(lower(concat_ws(' ', m.titel, m.marke, m.urheber, m.beschreibung, array_to_string(m.artikelnummern, ' '),
                                           array_to_string(m.schlagwoerter, ' '))) like '%' || w || '%')
           from unnest(coalesce(p_such, '{}')) w) is not false
    order by m.erstellt_am desc limit 500
  $$;

/** Vorschau im Shop (nur Bilder, nur für freigegebene Kunden). */
create function app.portal_shop_vorschau(p_konto uuid, p_medium uuid)
  returns table (mime_typ text, inhalt bytea)
  language sql stable security definer set search_path = app, pg_temp
  as $$
    select m.mime_typ, m.inhalt from app.medium m
    where m.id = p_medium and m.mime_typ like 'image/%' and app.shop_sichtbar((app.portal_kunde(p_konto)).mandant_id, m.id)
  $$;

/**
 * Bestätigung der Nutzungslizenz (aktuelle Fassung) und der Medienlizenz für ein Medium.
 * Speichert den Wortlaut der Medienlizenzen; gibt die ID der Bestätigung zurück, die 24 Stunden zum Download berechtigt.
 */
create function app.portal_bestaetigen(p_konto uuid, p_medium uuid, p_nutzungslizenz uuid, p_zweck text, p_ip text) returns uuid
  language plpgsql volatile security definer set search_path = app, pg_temp
  as $$
  declare k app.extern_konto; aktuell uuid; v uuid;
  begin
    k := app.portal_kunde(p_konto);
    if not app.shop_sichtbar(k.mandant_id, p_medium) then
      raise exception 'Dieses Medium ist im Shop nicht verfügbar.' using errcode = 'P0002';
    end if;
    select n.id into aktuell from app.nutzungslizenz n where n.mandant_id = k.mandant_id order by n.version desc limit 1;
    if aktuell is null then raise exception 'Für den Shop ist noch keine Nutzungslizenz hinterlegt.'; end if;
    if p_nutzungslizenz is distinct from aktuell then
      raise exception 'Die Nutzungslizenz wurde inzwischen geändert. Bitte die aktuelle Fassung lesen und bestätigen.' using errcode = '40001';
    end if;
    insert into app.shop_download (mandant_id, konto_id, medium_id, medium_titel, nutzungslizenz_id, medienlizenzen, zweck, ip)
    select k.mandant_id, k.id, m.id, m.titel, aktuell, app.shop_medienlizenzen(m.id), nullif(btrim(p_zweck), ''), p_ip
    from app.medium m where m.id = p_medium
    returning id into v;
    return v;
  end $$;

/** Datei zu einer Bestätigung: nur innerhalb von 24 Stunden und solange das Medium im Shop ist. Zählt den Download. */
create function app.portal_shop_datei(p_konto uuid, p_download uuid)
  returns table (datei_name text, mime_typ text, sha256 text, inhalt bytea)
  language plpgsql volatile security definer set search_path = app, pg_temp
  as $$
  declare k app.extern_konto; d app.shop_download;
  begin
    k := app.portal_kunde(p_konto);
    select * into d from app.shop_download where id = p_download and konto_id = k.id and bestaetigt_am > now() - interval '24 hours';
    if d.id is null or d.medium_id is null or not app.shop_sichtbar(k.mandant_id, d.medium_id) then return; end if;
    update app.shop_download set downloads = downloads + 1, heruntergeladen_am = coalesce(heruntergeladen_am, now()) where id = d.id;
    return query select m.datei_name, m.mime_typ, m.sha256, m.inhalt from app.medium m where m.id = d.medium_id;
  end $$;

-- ---------------------------------------------------------------- Row-Level-Security (interne Verwaltung)

alter table app.extern_konto enable row level security;
alter table app.extern_sitzung enable row level security;
alter table app.nutzungslizenz enable row level security;
alter table app.shop_download enable row level security;

create policy lesen on app.extern_konto for select using (app.darf_lesen(mandant_id));
create policy anlegen on app.extern_konto for insert with check (app.darf_schreiben(mandant_id));
create policy aendern on app.extern_konto for update using (app.darf_schreiben(mandant_id));
create policy loeschen on app.extern_konto for delete using (app.darf_loeschen(mandant_id));

create policy lesen on app.nutzungslizenz for select using (app.darf_lesen(mandant_id));
create policy anlegen on app.nutzungslizenz for insert with check (app.darf_loeschen(mandant_id));

create policy lesen on app.shop_download for select using (app.darf_lesen(mandant_id));

-- Passwort- und Einladungs-Hash bleiben für die Anwendung unsichtbar; gesetzt werden sie nur über Funktionen.
grant select (id, mandant_id, rolle, name, firma, email, telefon, nachricht, status, herkunft, lizenz_id, notiz, einladung_bis,
              fehlversuche, gesperrt_bis, zuletzt_angemeldet, freigegeben_von, freigegeben_am, erstellt_von, erstellt_am,
              geaendert_von, geaendert_am) on app.extern_konto to crm_app;
grant insert (mandant_id, rolle, name, firma, email, telefon, status, herkunft, lizenz_id, notiz, einladung_hash, einladung_bis)
  on app.extern_konto to crm_app;
grant update (rolle, name, firma, email, telefon, status, lizenz_id, notiz, einladung_hash, einladung_bis, fehlversuche, gesperrt_bis)
  on app.extern_konto to crm_app;
grant delete on app.extern_konto to crm_app;
grant select, insert on app.nutzungslizenz to crm_app;
grant select on app.shop_download to crm_app;

/** Intern: Sitzungen eines Kontos beenden (beim Sperren oder Ablehnen). */
create function app.extern_sitzungen_beenden() returns trigger
  language plpgsql security definer set search_path = app, pg_temp
  as $$
  begin
    if new.status <> 'freigegeben' then delete from app.extern_sitzung where konto_id = new.id; end if;
    return null;
  end $$;

create trigger extern_sitzungen_beenden after update of status on app.extern_konto
  for each row execute function app.extern_sitzungen_beenden();

revoke all on function app.extern_konto_pruefen(), app.nutzungslizenz_version(), app.extern_sitzungen_beenden(),
  app.portal_mandant(text), app.portal_registrieren(uuid, text, text, text, text, text, text, text),
  app.portal_konto_per_email(uuid, text), app.portal_anmeldung(uuid, boolean, text, timestamptz), app.portal_sitzung(text),
  app.portal_abmelden(text), app.portal_einladung(text), app.portal_einladung_einloesen(text, text), app.portal_uploader(uuid),
  app.portal_hochladen(uuid, text, text, text, integer, text, bytea, text[], text[], text, text), app.portal_meine_medien(uuid),
  app.portal_medium_aendern(uuid, uuid, text, text[], text[], text, text), app.portal_medium_zurueckziehen(uuid, uuid),
  app.portal_eigene_datei(uuid, uuid), app.portal_kunde(uuid), app.shop_sichtbar(uuid, uuid), app.shop_medienlizenzen(uuid),
  app.portal_nutzungslizenz(uuid), app.portal_shop(uuid, text[]), app.portal_shop_vorschau(uuid, uuid),
  app.portal_bestaetigen(uuid, uuid, uuid, text, text), app.portal_shop_datei(uuid, uuid) from public;
grant execute on function app.extern_konto_pruefen(), app.nutzungslizenz_version(), app.extern_sitzungen_beenden(),
  app.portal_mandant(text), app.portal_registrieren(uuid, text, text, text, text, text, text, text),
  app.portal_konto_per_email(uuid, text), app.portal_anmeldung(uuid, boolean, text, timestamptz), app.portal_sitzung(text),
  app.portal_abmelden(text), app.portal_einladung(text), app.portal_einladung_einloesen(text, text), app.portal_uploader(uuid),
  app.portal_hochladen(uuid, text, text, text, integer, text, bytea, text[], text[], text, text), app.portal_meine_medien(uuid),
  app.portal_medium_aendern(uuid, uuid, text, text[], text[], text, text), app.portal_medium_zurueckziehen(uuid, uuid),
  app.portal_eigene_datei(uuid, uuid), app.portal_kunde(uuid), app.shop_sichtbar(uuid, uuid), app.shop_medienlizenzen(uuid),
  app.portal_nutzungslizenz(uuid), app.portal_shop(uuid, text[]), app.portal_shop_vorschau(uuid, uuid),
  app.portal_bestaetigen(uuid, uuid, uuid, text, text), app.portal_shop_datei(uuid, uuid) to crm_app;
