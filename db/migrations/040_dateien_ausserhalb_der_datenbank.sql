-- Dateien raus aus der Datenbank (Absprache mit der IT, 18.12.2026), bevor echte Daten kommen.
--
-- * Studio-Medien (auch aus dem Portal und aus Aktivitäten) sowie Logo und Titelbild des Shops liegen in der Dateiablage
--   auf dem Server (DATEI_VERZEICHNIS, im Betrieb /srv/uplift/data/objects), Name = SHA-256. In der Datenbank stehen nur
--   Angaben und Prüfsumme.
-- * Belege liegen in der SharePoint-Bibliothek des Mandanten (app.mandant_sharepoint). Uplift speichert Laufwerk und
--   Element-ID von SharePoint und die Prüfsumme. Nur im Testzugang ohne SharePoint landen sie in der Dateiablage.
-- * Was noch in der Datenbank liegt (Beispieldaten, ältere Testdaten), verschiebt die Anwendung beim Start in die Ablage.
--   Spalten inhalt, logo, hintergrund bleiben dafür vorerst bestehen, werden für neue Dateien aber nicht mehr benutzt.

-- ---------------------------------------------------------------- Studio-Medien

alter table app.medium drop constraint medium_inhalt_check;
alter table app.medium add constraint medium_inhalt_check check ((ablage and inhalt is null) or (not ablage and inhalt is not null));

-- Portal-Upload: Datei liegt schon in der Ablage, p_inhalt ist dann null.
create or replace function app.portal_hochladen(p_konto uuid, p_titel text, p_datei_name text, p_mime text, p_groesse integer,
  p_sha256 text, p_inhalt bytea, p_artikel text[], p_schlagwoerter text[], p_urheber text, p_beschreibung text) returns uuid
  language plpgsql volatile security definer set search_path = app, pg_temp
  as $$
  declare k app.extern_konto; v uuid;
  begin
    k := app.portal_uploader(p_konto);
    if exists (select from app.medium where mandant_id = k.mandant_id and sha256 = p_sha256) then
      raise exception 'Diese Datei liegt schon im Studio.' using errcode = '23505';
    end if;
    insert into app.medium (mandant_id, titel, datei_name, mime_typ, groesse, sha256, inhalt, ablage, artikelnummern, schlagwoerter,
                            urheber, beschreibung, extern_konto_id, pruefung, erstellt_von)
    values (k.mandant_id, p_titel, p_datei_name, p_mime, p_groesse, p_sha256, p_inhalt, p_inhalt is null, coalesce(p_artikel, '{}'),
            coalesce(p_schlagwoerter, '{}'), coalesce(nullif(btrim(p_urheber), ''), k.firma, k.name), p_beschreibung, k.id, 'offen', null)
    returning id into v;
    if k.lizenz_id is not null then insert into app.medium_lizenz (medium_id, lizenz_id) values (v, k.lizenz_id); end if;
    return v;
  end $$;

-- Funktionen, die bisher nur inhalt lieferten, liefern zusätzlich sha256 (für die Ablage).
drop function app.portal_eigene_datei(uuid, uuid);
create function app.portal_eigene_datei(p_konto uuid, p_id uuid)
  returns table (datei_name text, mime_typ text, sha256 text, inhalt bytea)
  language sql stable security definer set search_path = app, pg_temp
  as $$
    select m.datei_name, m.mime_typ, m.sha256, m.inhalt from app.medium m
    where m.id = p_id and m.extern_konto_id = p_konto and (app.portal_uploader(p_konto)).id is not null
  $$;

drop function app.portal_shop_vorschau(uuid, uuid);
create function app.portal_shop_vorschau(p_konto uuid, p_medium uuid)
  returns table (mime_typ text, sha256 text, inhalt bytea)
  language sql stable security definer set search_path = app, pg_temp
  as $$
    select m.mime_typ, m.sha256, m.inhalt from app.medium m
    where m.id = p_medium and m.mime_typ like 'image/%' and app.shop_sichtbar((app.portal_kunde(p_konto)).mandant_id, m.id)
  $$;

drop function app.portal_gast_vorschau(uuid, uuid);
create function app.portal_gast_vorschau(p_mandant uuid, p_medium uuid)
  returns table (mime_typ text, sha256 text, inhalt bytea)
  language sql stable security definer set search_path = app, pg_temp
  as $$
    select m.mime_typ, m.sha256, m.inhalt from app.medium m
    where m.id = p_medium and m.mime_typ like 'image/%' and app.shop_sichtbar(p_mandant, m.id)
      and exists (select from app.shop_einstellung s where s.mandant_id = p_mandant and s.gaeste and s.aktiv)
  $$;

-- ---------------------------------------------------------------- Logo und Titelbild des Shops

alter table app.shop_einstellung
  add column logo_sha256 text check (logo_sha256 ~ '^[0-9a-f]{64}$'),
  add column hintergrund_sha256 text check (hintergrund_sha256 ~ '^[0-9a-f]{64}$');

create or replace function app.portal_aussehen(p_mandant uuid)
  returns table (aktiv boolean, titel text, einleitung text, farbe text, logo boolean, hintergrund boolean, gaeste boolean, domains text[])
  language sql stable security definer set search_path = app, pg_temp
  as $$
    select coalesce(s.aktiv, true), s.titel, s.einleitung, coalesce(s.farbe, m.farbe),
           coalesce(s.logo_sha256 is not null or s.logo is not null, false),
           coalesce(s.hintergrund_sha256 is not null or s.hintergrund is not null, false),
           coalesce(s.gaeste, false), coalesce(s.domains, '{}')
    from app.mandant m left join app.shop_einstellung s on s.mandant_id = m.id
    where m.id = p_mandant
  $$;

drop function app.portal_bild(uuid, text);
create function app.portal_bild(p_mandant uuid, p_art text)
  returns table (inhalt bytea, mime text, sha256 text)
  language sql stable security definer set search_path = app, pg_temp
  as $$
    select case p_art when 'logo' then s.logo else s.hintergrund end,
           case p_art when 'logo' then s.logo_mime else s.hintergrund_mime end,
           case p_art when 'logo' then s.logo_sha256 else s.hintergrund_sha256 end
    from app.shop_einstellung s
    where s.mandant_id = p_mandant
      and coalesce(case p_art when 'logo' then s.logo_sha256 else s.hintergrund_sha256 end,
                   case p_art when 'logo' then s.logo::text else s.hintergrund::text end) is not null
  $$;

revoke all on function app.portal_eigene_datei(uuid, uuid), app.portal_shop_vorschau(uuid, uuid), app.portal_gast_vorschau(uuid, uuid),
  app.portal_bild(uuid, text) from public;
grant execute on function app.portal_eigene_datei(uuid, uuid), app.portal_shop_vorschau(uuid, uuid), app.portal_gast_vorschau(uuid, uuid),
  app.portal_bild(uuid, text) to crm_app;

-- ---------------------------------------------------------------- Belege

alter table app.beleg alter column inhalt drop not null;
alter table app.beleg
  -- db = noch in der Datenbank (nur alte Daten), datei = Dateiablage (nur Testzugang), sharepoint = Bibliothek des Mandanten
  add column speicher text not null default 'db' check (speicher in ('db', 'datei', 'sharepoint')),
  add column sp_tenant_id text,
  add column sp_drive_id text,
  add column sp_item_id text,
  add column sp_url text,
  add constraint beleg_ablage_check check (
    (speicher = 'db' and inhalt is not null)
    or (speicher = 'datei' and inhalt is null)
    or (speicher = 'sharepoint' and inhalt is null and sp_tenant_id is not null and sp_drive_id is not null and sp_item_id is not null));

/** SharePoint-Ablage je Mandant: Website und Bibliothek, für die der Tenant-Admin der App Sites.Selected freigegeben hat. */
create table app.mandant_sharepoint (
  mandant_id   uuid primary key references app.mandant on delete cascade,
  tenant_id    text not null check (tenant_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'),
  website      text not null check (website ~ '^https://[A-Za-z0-9.-]+\.sharepoint\.com/' and length(website) <= 500),
  bibliothek   text not null check (btrim(bibliothek) <> '' and length(bibliothek) <= 200),
  ordner       text not null default 'Uplift/Belege' check (length(ordner) <= 200 and ordner !~ '(^|/)\.\.(/|$)'),
  site_id      text not null,
  drive_id     text not null,
  drive_url    text,
  geprueft_am  timestamptz not null default now(),
  geaendert_von uuid references app.benutzer default app.aktueller_benutzer(),
  geaendert_am timestamptz not null default now()
);

alter table app.mandant_sharepoint enable row level security;
-- Lesen dürfen alle mit Zugriff auf den Mandanten (zum Hochladen nötig, enthält keine Geheimnisse); einrichten nur Mandantenleiter
-- und Administratoren.
create policy lesen on app.mandant_sharepoint for select using (app.darf_lesen(mandant_id));
create policy anlegen on app.mandant_sharepoint for insert with check (app.darf_loeschen(mandant_id));
create policy aendern on app.mandant_sharepoint for update using (app.darf_loeschen(mandant_id));
create policy loeschen on app.mandant_sharepoint for delete using (app.darf_loeschen(mandant_id));
grant select, insert, update, delete on app.mandant_sharepoint to crm_app;

-- ---------------------------------------------------------------- Ablage aufräumen

/** Braucht noch irgendein Datensatz die Datei mit diesem Hash in der Dateiablage? */
create or replace function app.ablage_benutzt(p_sha256 text) returns boolean
  language sql stable security definer set search_path = app, pg_temp
  as $$
    select exists (select from app.medium where sha256 = p_sha256 and ablage)
        or exists (select from app.beleg where sha256 = p_sha256 and speicher = 'datei')
        or exists (select from app.shop_einstellung where logo_sha256 = p_sha256 or hintergrund_sha256 = p_sha256)
  $$;
