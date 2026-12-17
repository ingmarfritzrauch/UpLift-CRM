-- Studio: alle Dateitypen aus dem bisherigen Bildarchiv (Liste der IT, 17.12.2026) und große Dateien.
--
-- * Dateitypen: JPG/JPEG, PNG, WebP, GIF, TIF/TIFF, HEIC, PSD/PSB, AI, EPS, PS, INDD, PDF, DOCX, MP4, M4V, MOV, MKV, AVI,
--   WebM, MP3 und Dateien ohne erkennbaren Typ (Endung .file) als application/octet-stream.
-- * Größe: Dateien bis 25 MB liegen wie bisher in der Datenbank (inhalt). Größere (etwa Filme mit mehreren GB) liegen
--   in der Dateiablage auf dem Server (Verzeichnis DATEI_VERZEICHNIS, Name = SHA-256), inhalt ist dann leer.
-- * Die Schnittstelle /api/v1 (NAV) liefert alle Dateitypen, aber wie mit der IT vereinbart nur Dateien bis 25 MB.

alter table app.medium drop constraint medium_mime_typ_check;
alter table app.medium add constraint medium_mime_typ_check check (mime_typ in (
  'image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/tiff', 'image/heic', 'image/vnd.adobe.photoshop',
  'application/illustrator', 'application/postscript', 'application/x-indesign', 'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'video/mp4', 'video/x-m4v', 'video/quicktime', 'video/x-matroska', 'video/x-msvideo', 'video/webm', 'audio/mpeg',
  'application/octet-stream'));

alter table app.medium drop constraint medium_groesse_check;
alter table app.medium alter column groesse type bigint;
-- Obergrenze wie MEDIUM_GROSS_MAX in der App (höchstens 50 GB); die App setzt die tatsächliche Grenze.
alter table app.medium add constraint medium_groesse_check check (groesse between 1 and 53687091200);

alter table app.medium alter column inhalt drop not null;
alter table app.medium add column ablage boolean not null default false;
alter table app.medium add constraint medium_inhalt_check check (
  (ablage and inhalt is null and groesse > 26214400) or (not ablage and inhalt is not null and groesse <= 26214400)) not valid;

-- Funktionen, die groesse als integer liefern, auf bigint umstellen (Rückgabetyp ändern geht nur mit drop und create).
do $$
declare f record; def text;
begin
  for f in select p.oid, p.oid::regprocedure::text as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'app' and p.proname in ('api_fotos', 'portal_meine_medien', 'portal_shop', 'portal_gast_shop')
  loop
    def := replace(pg_get_functiondef(f.oid), 'groesse integer', 'groesse bigint');
    execute format('drop function %s', f.sig);
    execute def;
    execute format('revoke all on function %s from public', f.sig);
    execute format('grant execute on function %s to crm_app', f.sig);
  end loop;
end $$;

-- Schnittstelle: alle Dateitypen, aber nur bis 25 MB (Grenze der Gegenseite).
create or replace function app.api_fotos(p_mandant uuid, p_seit timestamptz, p_artikel text, p_alle boolean)
  returns table (
    id uuid, titel text, datei_name text, mime_typ text, groesse bigint, sha256 text, artikelnummern text[],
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
      and m.groesse <= 26214400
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
      and m.groesse <= 26214400 and cardinality(m.artikelnummern) > 0 and m.pruefung = 'ok'
  $$;

-- Gelöschte Medien mit Artikelnummer für den Abgleich merken, jetzt für alle Dateitypen.
drop trigger medium_loeschen_merken on app.medium;
create trigger medium_loeschen_merken after delete on app.medium
  for each row when (cardinality(old.artikelnummern) > 0 and old.groesse <= 26214400)
  execute function app.medium_loeschen_merken();

/** Wird die Datei in der Ablage noch gebraucht (anderes Medium mit gleichem Inhalt)? Für das Aufräumen nach dem Löschen. */
create function app.ablage_benutzt(p_sha256 text) returns boolean
  language sql stable security definer set search_path = app, pg_temp
  as $$ select exists (select from app.medium where sha256 = p_sha256 and ablage) $$;
revoke all on function app.ablage_benutzt(text) from public;
grant execute on function app.ablage_benutzt(text) to crm_app;
