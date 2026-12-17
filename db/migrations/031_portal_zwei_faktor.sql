-- Portal für Externe: Zwei-Faktor-Anmeldung (Authenticator-App, TOTP nach RFC 6238).
--
-- Pflicht für alle, die mehr als den Medien-Shop sehen: Lieferanten, Fotografen, Agenturen, Projektpartner und jedes
-- Konto, das zu einem Verkauf oder Projekt eingeladen ist (auch Shop-Kunden).
-- Eingerichtet wird der zweite Faktor nur über den persönlichen Einladungslink (Passwort setzen + App koppeln in einem
-- Schritt). Wer nur ein Passwort hat, kann ihn nicht selbst einrichten; dafür braucht es einen neuen Link von uns.
-- Das Geheimnis bleibt für die Anwendung unsichtbar (wie der Passwort-Hash); geprüft wird über Funktionen.

alter table app.extern_konto
  add column totp_secret text check (totp_secret ~ '^[A-Z2-7]{32}$'),
  add column totp_aktiv  boolean not null default false,
  add column totp_seit   timestamptz,
  add column totp_letzt  bigint;   -- zuletzt verwendeter Zeitschritt: derselbe Code gilt nur einmal

alter table app.extern_sitzung add column zwei_faktor boolean not null default false;

/** Laufende Anmeldung zwischen Passwort und Code (5 Minuten) bzw. Einrichtung über den Einladungslink (15 Minuten). */
create table app.extern_anmeldung (
  hash            text primary key check (hash ~ '^[0-9a-f]{64}$'),
  konto_id        uuid not null references app.extern_konto on delete cascade,
  art             text not null check (art in ('code', 'einrichten')),
  neues_secret    text check (neues_secret ~ '^[A-Z2-7]{32}$'),
  passwort_hash   text,
  einladung_hash  text,
  versuche        integer not null default 0,
  ablauf          timestamptz not null,
  erstellt_am     timestamptz not null default now(),
  check ((art = 'einrichten') = (neues_secret is not null and passwort_hash is not null and einladung_hash is not null))
);
create index extern_anmeldung_konto_idx on app.extern_anmeldung (konto_id);
alter table app.extern_anmeldung enable row level security;  -- keine Policy, keine Rechte: nur über die Funktionen

grant select (totp_aktiv, totp_seit) on app.extern_konto to crm_app;

/** Braucht das Konto den zweiten Faktor? */
create function app.portal_zwei_faktor_pflicht(p_konto uuid) returns boolean
  language sql stable security definer set search_path = app, pg_temp
  as $$
    select k.rolle <> 'kunde' or exists (select from app.extern_zugriff z where z.konto_id = k.id)
    from app.extern_konto k where k.id = p_konto
  $$;

/** Stand für die Anmeldung. */
create function app.portal_zwei_faktor_stand(p_konto uuid) returns table (pflicht boolean, aktiv boolean)
  language sql stable security definer set search_path = app, pg_temp
  as $$ select app.portal_zwei_faktor_pflicht(k.id), k.totp_aktiv from app.extern_konto k where k.id = p_konto $$;

/** Nach richtigem Passwort: Vorgang für die Code-Eingabe anlegen. */
create function app.portal_code_vorgang(p_konto uuid, p_hash text) returns void
  language sql volatile security definer set search_path = app, pg_temp
  as $$
    delete from app.extern_anmeldung where ablauf < now();
    insert into app.extern_anmeldung (hash, konto_id, art, ablauf) values (p_hash, p_konto, 'code', now() + interval '5 minutes');
  $$;

/**
 * Einladungslink mit neuem Passwort: Vorgang zum Koppeln der App. Der Link wird erst eingelöst, wenn der erste Code stimmt.
 * Gibt die Konto-Id zurück (null, wenn der Link nicht gilt).
 */
create function app.portal_einrichten_vorgang(p_einladung_hash text, p_hash text, p_secret text, p_passwort_hash text) returns uuid
  language plpgsql volatile security definer set search_path = app, pg_temp
  as $$
  declare v uuid;
  begin
    select id into v from app.extern_konto where einladung_hash = p_einladung_hash and einladung_bis > now() and status = 'freigegeben';
    if v is null then return null; end if;
    delete from app.extern_anmeldung where ablauf < now() or (konto_id = v and art = 'einrichten');
    insert into app.extern_anmeldung (hash, konto_id, art, neues_secret, passwort_hash, einladung_hash, ablauf)
    values (p_hash, v, 'einrichten', p_secret, p_passwort_hash, p_einladung_hash, now() + interval '15 minutes');
    return v;
  end $$;

/** Laufender Vorgang mit dem Geheimnis, gegen das der Code geprüft wird. */
create function app.portal_vorgang(p_hash text)
  returns table (konto_id uuid, art text, secret text, letzt bigint, gesperrt boolean)
  language sql stable security definer set search_path = app, pg_temp
  as $$
    select a.konto_id, a.art, coalesce(a.neues_secret, k.totp_secret), k.totp_letzt, coalesce(k.gesperrt_bis > now(), false)
    from app.extern_anmeldung a join app.extern_konto k on k.id = a.konto_id and k.status = 'freigegeben'
    where a.hash = p_hash and a.ablauf > now() and a.versuche < 5
  $$;

/** Falscher Code: zählt am Vorgang und am Konto (nach 5 Fehlversuchen 15 Minuten Sperre). */
create function app.portal_code_falsch(p_hash text) returns void
  language plpgsql volatile security definer set search_path = app, pg_temp
  as $$
  declare v uuid;
  begin
    update app.extern_anmeldung set versuche = versuche + 1 where hash = p_hash returning konto_id into v;
    delete from app.extern_anmeldung where hash = p_hash and versuche >= 5;
    if v is not null then perform app.portal_anmeldung(v, false, null, null); end if;
  end $$;

/**
 * Richtiger Code: Vorgang abschließen und Sitzung anlegen. Beim Einrichten werden Passwort und Geheimnis gesetzt
 * und der Einladungslink verbraucht. Ein schon benutzter Zeitschritt zählt nicht (Schutz gegen Wiederverwenden).
 */
create function app.portal_code_ok(p_hash text, p_schritt bigint, p_sitzung_hash text, p_ablauf timestamptz) returns uuid
  language plpgsql volatile security definer set search_path = app, pg_temp
  as $$
  declare a app.extern_anmeldung; v uuid;
  begin
    select * into a from app.extern_anmeldung where hash = p_hash and ablauf > now() and versuche < 5 for update;
    if a.hash is null then return null; end if;
    if a.art = 'einrichten' then
      update app.extern_konto set passwort_hash = a.passwort_hash, totp_secret = a.neues_secret, totp_aktiv = true, totp_seit = now(),
        totp_letzt = p_schritt, einladung_hash = null, einladung_bis = null
      where id = a.konto_id and einladung_hash = a.einladung_hash and einladung_bis > now() and status = 'freigegeben'
      returning id into v;
      if v is not null then delete from app.extern_sitzung where konto_id = v; end if;
    else
      update app.extern_konto set totp_letzt = p_schritt
      where id = a.konto_id and totp_aktiv and status = 'freigegeben' and (totp_letzt is null or totp_letzt < p_schritt)
      returning id into v;
    end if;
    delete from app.extern_anmeldung where hash = p_hash;
    if v is null then return null; end if;
    perform app.portal_anmeldung(v, true, p_sitzung_hash, p_ablauf);
    update app.extern_sitzung set zwei_faktor = true where hash = p_sitzung_hash;
    return v;
  end $$;

/** Sitzungen ohne zweiten Faktor gelten nicht (mehr), sobald das Konto ihn braucht – etwa nach einer Einladung zu einem Projekt. */
create or replace function app.portal_sitzung(p_hash text)
  returns table (konto_id uuid, mandant_id uuid, rolle text, name text, firma text, email text,
                 mandant_name text, mandant_kurz text, lizenz text)
  language sql stable security definer set search_path = app, pg_temp
  as $$
    select k.id, k.mandant_id, k.rolle, k.name, k.firma, k.email, m.name, m.kurz, l.bezeichnung
    from app.extern_sitzung s
    join app.extern_konto k on k.id = s.konto_id and k.status = 'freigegeben'
    join app.mandant m on m.id = k.mandant_id
    left join app.lizenz l on l.id = k.lizenz_id
    where s.hash = p_hash and s.ablauf > now() and (s.zwei_faktor or not app.portal_zwei_faktor_pflicht(k.id))
  $$;

/**
 * Intern: zweiten Faktor zurücksetzen (z. B. neues Handy). Passwort und Sitzungen werden ungültig;
 * danach braucht die Person einen neuen Einladungslink und koppelt die App neu.
 */
create function app.extern_zwei_faktor_zuruecksetzen(p_konto uuid) returns void
  language plpgsql volatile security definer set search_path = app, pg_temp
  as $$
  declare m uuid;
  begin
    select mandant_id into m from app.extern_konto where id = p_konto;
    if m is null or not app.darf_lesen(m) then raise exception 'Konto nicht gefunden.' using errcode = 'P0002'; end if;
    if not app.darf_schreiben(m) then raise exception 'Keine Berechtigung.' using errcode = '42501'; end if;
    update app.extern_konto set totp_secret = null, totp_aktiv = false, totp_seit = null, totp_letzt = null, passwort_hash = null
    where id = p_konto;
    delete from app.extern_sitzung where konto_id = p_konto;
    delete from app.extern_anmeldung where konto_id = p_konto;
  end $$;

revoke all on function app.portal_zwei_faktor_pflicht(uuid), app.portal_zwei_faktor_stand(uuid), app.portal_code_vorgang(uuid, text),
  app.portal_einrichten_vorgang(text, text, text, text), app.portal_vorgang(text), app.portal_code_falsch(text),
  app.portal_code_ok(text, bigint, text, timestamptz), app.extern_zwei_faktor_zuruecksetzen(uuid) from public;
grant execute on function app.portal_zwei_faktor_pflicht(uuid), app.portal_zwei_faktor_stand(uuid), app.portal_code_vorgang(uuid, text),
  app.portal_einrichten_vorgang(text, text, text, text), app.portal_vorgang(text), app.portal_code_falsch(text),
  app.portal_code_ok(text, bigint, text, timestamptz), app.extern_zwei_faktor_zuruecksetzen(uuid) to crm_app;

/** Braucht das Konto hinter einem gültigen Einladungslink den zweiten Faktor? (null: Link gilt nicht) */
create function app.portal_einladung_zwei_faktor(p_hash text) returns boolean
  language sql stable security definer set search_path = app, pg_temp
  as $$
    select app.portal_zwei_faktor_pflicht(k.id) from app.extern_konto k
    where k.einladung_hash = p_hash and k.einladung_bis > now() and k.status = 'freigegeben'
  $$;
revoke all on function app.portal_einladung_zwei_faktor(text) from public;
grant execute on function app.portal_einladung_zwei_faktor(text) to crm_app;
