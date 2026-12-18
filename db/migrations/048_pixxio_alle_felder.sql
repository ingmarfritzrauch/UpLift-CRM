-- pixx.io-Übernahme: alle gepflegten Angaben und die Dokumente an Lizenzfreigaben.
--
-- * medium.pixxio_daten: alles aus pixx.io, was keine eigene Spalte hat (alle Metadatenfelder wie „Einfach-Auswahlfeld“,
--   „Verwendung“, „CopyrightNotice“, Kollektionen, Ordner, Ort, Bewertung, Model-Releases). Wird in Studio angezeigt und durchsucht.
-- * lizenz.datei_*: das Dokument an der Lizenzfreigabe (meist PDF), in der Dateiablage wie die Medien.

alter table app.medium add column pixxio_daten jsonb;

alter table app.lizenz
  add column datei_name text check (datei_name is null or length(datei_name) <= 200),
  add column datei_mime text,
  add column datei_sha256 text check (datei_sha256 is null or datei_sha256 ~ '^[0-9a-f]{64}$');

-- Dateiablage: Lizenzdokumente zählen als benutzt, damit sie beim Aufräumen nicht gelöscht werden.
create or replace function app.ablage_benutzt(p_sha256 text) returns boolean
  language sql stable security definer set search_path = app, pg_temp
  as $$
    select exists (select from app.medium where sha256 = p_sha256 and ablage)
        or exists (select from app.beleg where sha256 = p_sha256 and speicher = 'datei')
        or exists (select from app.shop_einstellung where logo_sha256 = p_sha256 or hintergrund_sha256 = p_sha256)
        or exists (select from app.aktivitaet where datei_sha256 = p_sha256 and datei_ablage)
        or exists (select from app.extern_beitrag where datei_sha256 = p_sha256 and datei_ablage)
        or exists (select from app.briefbogen_siegel where sha256 = p_sha256)
        or exists (select from app.lizenz where datei_sha256 = p_sha256)
  $$;
