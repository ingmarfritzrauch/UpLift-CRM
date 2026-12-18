-- Anmeldung der CRM-Benutzer mit eigenem Konto statt Testbenutzer-Liste.
--
-- Zwei Wege, beide enden in derselben Sitzung (Cookie upl_sitzung, in der Datenbank nur als SHA-256-Wert):
--   1. E-Mail und Passwort. Das Passwort setzt der Benutzer selbst über einen Einladungslink, den ein Administrator erzeugt
--      (derselbe Weg dient zum Zurücksetzen). Nach 5 Fehlversuchen ist das Konto 15 Minuten gesperrt.
--   2. Microsoft 365 (Entra ID, gleiche App-Registrierung wie SharePoint). Beim ersten Mal wird das Microsoft-Konto über die
--      E-Mail-Adresse mit dem CRM-Benutzer verknüpft, danach über Tenant + Objekt-ID. Neue Benutzer entstehen dabei nie.
--
-- Passwort-Hash, Einladung und Sitzungen liegen in eigenen Tabellen ohne Rechte für crm_app; die Anwendung erreicht sie nur
-- über die Funktionen unten.

create table app.benutzer_zugang (
  benutzer_id          uuid primary key references app.benutzer on delete cascade,
  passwort_hash        text,
  passwort_gesetzt_am  timestamptz,
  einladung_hash       text unique,
  einladung_bis        timestamptz,
  einladung_von        uuid references app.benutzer on delete set null,
  fehlversuche         int not null default 0,
  gesperrt_bis         timestamptz,
  ms_tenant            text,
  ms_oid               text,
  zuletzt_angemeldet   timestamptz,
  zuletzt_art          text check (zuletzt_art in ('passwort', 'microsoft'))
);
create unique index benutzer_zugang_ms_uq on app.benutzer_zugang (ms_tenant, ms_oid) where ms_oid is not null;

create table app.benutzer_sitzung (
  hash         text primary key,
  benutzer_id  uuid not null references app.benutzer on delete cascade,
  art          text not null check (art in ('passwort', 'microsoft')),
  erstellt_am  timestamptz not null default now(),
  zuletzt_am   timestamptz not null default now(),
  ablauf       timestamptz not null
);
create index benutzer_sitzung_benutzer_idx on app.benutzer_sitzung (benutzer_id);

alter table app.benutzer_zugang enable row level security;
alter table app.benutzer_sitzung enable row level security;
-- Keine Policies und keine Rechte für crm_app: nur die Funktionen (security definer) greifen zu.

-- ---------------------------------------------------------------- Anmeldung (ohne angemeldeten Benutzer)

/** Passwort-Hash und Sperre zur E-Mail; nur aktive Benutzer. */
create function app.anmeldung_konto(p_email text)
  returns table (id uuid, passwort_hash text, gesperrt_bis timestamptz)
  language sql stable security definer set search_path = app, pg_temp
  as $$
    select b.id, z.passwort_hash, z.gesperrt_bis from app.benutzer b
    left join app.benutzer_zugang z on z.benutzer_id = b.id
    where lower(b.email) = lower(btrim(p_email)) and b.aktiv
  $$;

/** Ergebnis einer Anmeldung: bei Erfolg neue Sitzung, sonst Fehlversuch zählen (nach 5 Fehlversuchen 15 Minuten Sperre). */
create function app.anmeldung_ergebnis(p_benutzer uuid, p_ok boolean, p_sitzung_hash text, p_art text, p_ablauf timestamptz)
  returns void
  language plpgsql volatile security definer set search_path = app, pg_temp
  as $$
  begin
    insert into app.benutzer_zugang (benutzer_id) values (p_benutzer) on conflict do nothing;
    if p_ok then
      update app.benutzer_zugang set fehlversuche = 0, gesperrt_bis = null, zuletzt_angemeldet = now(), zuletzt_art = p_art
        where benutzer_id = p_benutzer;
      delete from app.benutzer_sitzung where benutzer_id = p_benutzer and ablauf < now();
      insert into app.benutzer_sitzung (hash, benutzer_id, art, ablauf) values (p_sitzung_hash, p_benutzer, p_art, p_ablauf);
    else
      update app.benutzer_zugang set fehlversuche = fehlversuche + 1,
        gesperrt_bis = case when fehlversuche + 1 >= 5 then now() + interval '15 minutes' else gesperrt_bis end
      where benutzer_id = p_benutzer;
    end if;
  end $$;

/**
 * Benutzer zur Sitzung, solange sie gültig ist (Ablauf, Leerlauf, Benutzer aktiv). Verlängert den Leerlauf höchstens alle
 * 5 Minuten, damit nicht jede Anfrage schreibt.
 */
create function app.sitzung_pruefen(p_hash text, p_leerlauf interval) returns uuid
  language plpgsql volatile security definer set search_path = app, pg_temp
  as $$
  declare s app.benutzer_sitzung;
  begin
    select x.* into s from app.benutzer_sitzung x join app.benutzer b on b.id = x.benutzer_id and b.aktiv
      where x.hash = p_hash and x.ablauf > now() and x.zuletzt_am > now() - p_leerlauf;
    if s.hash is null then return null; end if;
    if s.zuletzt_am < now() - interval '5 minutes' then
      update app.benutzer_sitzung set zuletzt_am = now() where hash = p_hash;
    end if;
    return s.benutzer_id;
  end $$;

create function app.sitzung_beenden(p_hash text) returns void
  language sql volatile security definer set search_path = app, pg_temp
  as $$ delete from app.benutzer_sitzung where hash = p_hash $$;

/** Einladung: für wen sie gilt (nur solange gültig). */
create function app.einladung_info(p_hash text) returns table (name text, email text)
  language sql stable security definer set search_path = app, pg_temp
  as $$
    select b.name, b.email from app.benutzer_zugang z join app.benutzer b on b.id = z.benutzer_id and b.aktiv
    where z.einladung_hash = p_hash and z.einladung_bis > now()
  $$;

/** Einladung einlösen: Passwort setzen; der Link gilt danach nicht mehr, alte Sitzungen enden. */
create function app.einladung_einloesen(p_hash text, p_passwort_hash text) returns uuid
  language plpgsql volatile security definer set search_path = app, pg_temp
  as $$
  declare v uuid;
  begin
    update app.benutzer_zugang z set passwort_hash = p_passwort_hash, passwort_gesetzt_am = now(),
      einladung_hash = null, einladung_bis = null, fehlversuche = 0, gesperrt_bis = null
    from app.benutzer b
    where z.einladung_hash = p_hash and z.einladung_bis > now() and b.id = z.benutzer_id and b.aktiv
    returning z.benutzer_id into v;
    if v is not null then delete from app.benutzer_sitzung where benutzer_id = v; end if;
    return v;
  end $$;

/**
 * Anmeldung mit Microsoft: Benutzer zu Tenant + Objekt-ID. Beim ersten Mal über die E-Mail-Adresse, sofern der Benutzer noch
 * mit keinem anderen Microsoft-Konto verknüpft ist; die Verknüpfung wird dann gespeichert. Legt nie Benutzer an.
 */
create function app.anmeldung_microsoft(p_tenant text, p_oid text, p_email text) returns uuid
  language plpgsql volatile security definer set search_path = app, pg_temp
  as $$
  declare v uuid;
  begin
    select z.benutzer_id into v from app.benutzer_zugang z join app.benutzer b on b.id = z.benutzer_id and b.aktiv
      where z.ms_tenant = p_tenant and z.ms_oid = p_oid;
    if v is not null then return v; end if;
    select b.id into v from app.benutzer b left join app.benutzer_zugang z on z.benutzer_id = b.id
      where lower(b.email) = lower(btrim(p_email)) and b.aktiv and z.ms_oid is null;
    if v is null then return null; end if;
    insert into app.benutzer_zugang (benutzer_id, ms_tenant, ms_oid) values (v, p_tenant, p_oid)
      on conflict (benutzer_id) do update set ms_tenant = excluded.ms_tenant, ms_oid = excluded.ms_oid;
    return v;
  end $$;

-- ---------------------------------------------------------------- Eigenes Konto (angemeldeter Benutzer)

create function app.mein_passwort_hash() returns text
  language sql stable security definer set search_path = app, pg_temp
  as $$ select passwort_hash from app.benutzer_zugang where benutzer_id = app.aktueller_benutzer() $$;

/** Eigenes Passwort ändern; alle anderen Sitzungen enden, die aktuelle (p_behalten) bleibt. */
create function app.mein_passwort_setzen(p_passwort_hash text, p_behalten text) returns void
  language plpgsql volatile security definer set search_path = app, pg_temp
  as $$
  declare b uuid := app.aktueller_benutzer();
  begin
    if b is null then raise exception 'Nicht angemeldet.' using errcode = '42501'; end if;
    insert into app.benutzer_zugang (benutzer_id) values (b) on conflict do nothing;
    update app.benutzer_zugang set passwort_hash = p_passwort_hash, passwort_gesetzt_am = now() where benutzer_id = b;
    delete from app.benutzer_sitzung where benutzer_id = b and hash is distinct from p_behalten;
  end $$;

/** Wie man selbst angemeldet ist (für „Mein Zugang“). */
create function app.mein_zugang() returns table (passwort boolean, microsoft boolean, zuletzt_angemeldet timestamptz)
  language sql stable security definer set search_path = app, pg_temp
  as $$
    select coalesce(z.passwort_hash is not null, false), coalesce(z.ms_oid is not null, false), z.zuletzt_angemeldet
    from app.benutzer b left join app.benutzer_zugang z on z.benutzer_id = b.id where b.id = app.aktueller_benutzer()
  $$;

-- ---------------------------------------------------------------- Konten verwalten (Administratoren eines Mandanten)

/** Darf der angemeldete Benutzer den Zugang von p_benutzer ändern? Nur wer in jedem Mandanten des Benutzers Administrator ist. */
create function app.darf_zugang_verwalten(p_benutzer uuid) returns boolean
  language sql stable security definer set search_path = app, pg_temp
  as $$
    select exists (select from app.benutzer_mandant where benutzer_id = p_benutzer)
       and not exists (select from app.benutzer_mandant bm where bm.benutzer_id = p_benutzer
                       and app.rolle_in(bm.mandant_id) is distinct from 'administrator')
  $$;

/** Konten eines Mandanten mit Anmeldestand; nur für Administratoren dieses Mandanten. */
create function app.konten(p_mandant uuid)
  returns table (id uuid, name text, email text, kuerzel text, aktiv boolean, rolle app.rolle, mandanten text[],
                 passwort boolean, microsoft boolean, einladung_bis timestamptz, gesperrt_bis timestamptz,
                 zuletzt_angemeldet timestamptz, zuletzt_art text, verwalten boolean)
  language plpgsql stable security definer set search_path = app, pg_temp
  as $$
  begin
    if app.rolle_in(p_mandant) is distinct from 'administrator' then
      raise exception 'Konten verwalten dürfen nur Administratoren.' using errcode = '42501';
    end if;
    return query
      select b.id, b.name, b.email, b.kuerzel, b.aktiv, bm.rolle,
             (select array_agg(m.kurz order by m.kurz) from app.benutzer_mandant x join app.mandant m on m.id = x.mandant_id
              where x.benutzer_id = b.id),
             coalesce(z.passwort_hash is not null, false), coalesce(z.ms_oid is not null, false),
             case when z.einladung_bis > now() then z.einladung_bis end, case when z.gesperrt_bis > now() then z.gesperrt_bis end,
             z.zuletzt_angemeldet, z.zuletzt_art, app.darf_zugang_verwalten(b.id)
      from app.benutzer_mandant bm join app.benutzer b on b.id = bm.benutzer_id
      left join app.benutzer_zugang z on z.benutzer_id = b.id
      where bm.mandant_id = p_mandant order by b.name;
  end $$;

/** Neuen Benutzer anlegen oder einen vorhandenen (gleiche E-Mail) dem Mandanten zuordnen. */
create function app.konto_anlegen(p_mandant uuid, p_name text, p_email text, p_kuerzel text, p_rolle app.rolle) returns uuid
  language plpgsql volatile security definer set search_path = app, pg_temp
  as $$
  declare v uuid;
  begin
    if app.rolle_in(p_mandant) is distinct from 'administrator' then
      raise exception 'Konten anlegen dürfen nur Administratoren.' using errcode = '42501';
    end if;
    if btrim(coalesce(p_email, '')) !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
      raise exception 'Bitte eine gültige E-Mail-Adresse angeben.' using errcode = '22023';
    end if;
    select id into v from app.benutzer where lower(email) = lower(btrim(p_email));
    if v is null then
      if btrim(coalesce(p_name, '')) = '' then raise exception 'Bitte einen Namen angeben.' using errcode = '22023'; end if;
      insert into app.benutzer (name, email, kuerzel) values (btrim(p_name), lower(btrim(p_email)), nullif(upper(btrim(p_kuerzel)), ''))
        returning id into v;
    end if;
    if exists (select from app.benutzer_mandant where benutzer_id = v and mandant_id = p_mandant) then
      raise exception 'Diesen Benutzer gibt es in diesem Mandanten schon.' using errcode = '23505';
    end if;
    insert into app.benutzer_mandant (benutzer_id, mandant_id, rolle) values (v, p_mandant, p_rolle);
    return v;
  end $$;

/** Rolle im Mandanten ändern oder (p_rolle null) aus dem Mandanten entfernen. Der letzte Administrator bleibt. */
create function app.konto_rolle(p_mandant uuid, p_benutzer uuid, p_rolle app.rolle) returns void
  language plpgsql volatile security definer set search_path = app, pg_temp
  as $$
  declare alt app.rolle;
  begin
    if app.rolle_in(p_mandant) is distinct from 'administrator' then
      raise exception 'Rollen ändern dürfen nur Administratoren.' using errcode = '42501';
    end if;
    select rolle into alt from app.benutzer_mandant where benutzer_id = p_benutzer and mandant_id = p_mandant for update;
    if alt is null then raise exception 'Benutzer nicht in diesem Mandanten.' using errcode = 'P0002'; end if;
    if alt = 'administrator' and p_rolle is distinct from 'administrator' and not exists (
      select from app.benutzer_mandant bm join app.benutzer b on b.id = bm.benutzer_id and b.aktiv
      where bm.mandant_id = p_mandant and bm.rolle = 'administrator' and bm.benutzer_id <> p_benutzer) then
      raise exception 'Der Mandant braucht mindestens einen Administrator.' using errcode = '22023';
    end if;
    if p_rolle is null then
      delete from app.benutzer_mandant where benutzer_id = p_benutzer and mandant_id = p_mandant;
      -- Ohne Mandant kann der Benutzer nichts mehr sehen; laufende Sitzungen enden trotzdem sofort.
      if not exists (select from app.benutzer_mandant where benutzer_id = p_benutzer) then
        delete from app.benutzer_sitzung where benutzer_id = p_benutzer;
      end if;
    else
      update app.benutzer_mandant set rolle = p_rolle where benutzer_id = p_benutzer and mandant_id = p_mandant;
    end if;
  end $$;

/** Einladungslink erzeugen (auch zum Zurücksetzen des Passworts). Das alte Passwort gilt, bis der Link eingelöst ist. */
create function app.konto_einladen(p_benutzer uuid, p_hash text, p_bis timestamptz) returns void
  language plpgsql volatile security definer set search_path = app, pg_temp
  as $$
  begin
    if not app.darf_zugang_verwalten(p_benutzer) then
      raise exception 'Nur wer in allen Mandanten dieses Benutzers Administrator ist, darf seinen Zugang ändern.' using errcode = '42501';
    end if;
    insert into app.benutzer_zugang (benutzer_id, einladung_hash, einladung_bis, einladung_von)
      values (p_benutzer, p_hash, p_bis, app.aktueller_benutzer())
      on conflict (benutzer_id) do update set einladung_hash = excluded.einladung_hash, einladung_bis = excluded.einladung_bis,
        einladung_von = excluded.einladung_von;
  end $$;

/** Zugang sperren: Passwort, Einladung und Microsoft-Verknüpfung löschen, alle Sitzungen beenden. */
create function app.konto_zuruecksetzen(p_benutzer uuid) returns void
  language plpgsql volatile security definer set search_path = app, pg_temp
  as $$
  begin
    if not app.darf_zugang_verwalten(p_benutzer) then
      raise exception 'Nur wer in allen Mandanten dieses Benutzers Administrator ist, darf seinen Zugang ändern.' using errcode = '42501';
    end if;
    update app.benutzer_zugang set passwort_hash = null, passwort_gesetzt_am = null, einladung_hash = null, einladung_bis = null,
      ms_tenant = null, ms_oid = null, fehlversuche = 0, gesperrt_bis = null
    where benutzer_id = p_benutzer;
    delete from app.benutzer_sitzung where benutzer_id = p_benutzer;
  end $$;

revoke all on function app.anmeldung_konto, app.anmeldung_ergebnis, app.sitzung_pruefen, app.sitzung_beenden, app.einladung_info,
  app.einladung_einloesen, app.anmeldung_microsoft, app.mein_passwort_hash, app.mein_passwort_setzen, app.mein_zugang,
  app.darf_zugang_verwalten, app.konten, app.konto_anlegen, app.konto_rolle, app.konto_einladen, app.konto_zuruecksetzen from public;
grant execute on function app.anmeldung_konto, app.anmeldung_ergebnis, app.sitzung_pruefen, app.sitzung_beenden, app.einladung_info,
  app.einladung_einloesen, app.anmeldung_microsoft, app.mein_passwort_hash, app.mein_passwort_setzen, app.mein_zugang,
  app.darf_zugang_verwalten, app.konten, app.konto_anlegen, app.konto_rolle, app.konto_einladen, app.konto_zuruecksetzen to crm_app;
