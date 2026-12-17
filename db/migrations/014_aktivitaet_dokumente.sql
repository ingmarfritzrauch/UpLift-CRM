-- Dokumente und Medien im Projekt
--
--   Im Projekt lassen sich Dateien und ganze Ordner hochladen.
--   * Bilder, Videos und PDFs (die Dateitypen von Studio) werden Medien in Studio und sind mit dem
--     Projekt verbunden (medium.projekt_id). Umgekehrt erscheinen Medien, die in Studio einem
--     Projekt zugeordnet werden, im Projekt.
--   * Alle anderen Dateien (Mails .eml/.msg, Office-Dateien, …) werden Aktivitäten vom Typ
--     „dokument“ mit der Datei (aktivitaet.datei_*). datei_pfad hält den Ordner beim Hochladen.
--   Projekt und Medium bzw. Aktivität liegen immer im selben Mandanten.

alter type app.aktivitaet_typ add value if not exists 'dokument';

-- ---------------------------------------------------------------- Medien

alter table app.medium
  add column projekt_id uuid,
  add foreign key (projekt_id, mandant_id) references app.projekt (id, mandant_id) on delete set null (projekt_id);
create index medium_projekt_idx on app.medium (projekt_id) where projekt_id is not null;

-- ---------------------------------------------------------------- Aktivitäten

alter table app.aktivitaet
  add column projekt_id   uuid,
  add column datei_name   text check (datei_name is null or (btrim(datei_name) <> '' and length(datei_name) <= 200)),
  add column datei_pfad   text check (datei_pfad is null or length(datei_pfad) <= 500),
  add column datei_typ    text check (datei_typ is null or length(datei_typ) <= 100),
  add column datei_groesse integer check (datei_groesse is null or datei_groesse between 1 and 33554432),
  add column datei_sha256 text check (datei_sha256 is null or datei_sha256 ~ '^[0-9a-f]{64}$'),
  add column datei_inhalt bytea,
  add check ((datei_name is null) = (datei_inhalt is null)),
  add check (datei_inhalt is null or (datei_groesse is not null and datei_sha256 is not null)),
  add foreign key (projekt_id, mandant_id) references app.projekt (id, mandant_id) on delete set null (projekt_id);
create index aktivitaet_projekt_idx on app.aktivitaet (projekt_id) where projekt_id is not null;

-- ---------------------------------------------------------------- Protokoll ohne Dateiinhalte

-- Das Änderungsprotokoll speichert die Zeilen als JSON. Dateiinhalte (bis 32 MB) gehören nicht hinein.
create or replace function app.protokollieren() returns trigger
  language plpgsql security definer set search_path = app, pg_temp
  as $$
  declare
    r jsonb := to_jsonb(coalesce(new, old)) - 'suche';
  begin
    insert into app.protokoll (benutzer_id, mandant_id, tabelle, datensatz_id, aktion, alt, neu)
    values (app.aktueller_benutzer(),
            coalesce((r ->> 'mandant_id'), (r ->> 'von_mandant'))::uuid,
            tg_table_name, (r ->> 'id')::uuid, lower(tg_op),
            case when tg_op <> 'INSERT' then to_jsonb(old) - 'suche' - 'datei_inhalt' - 'inhalt' end,
            case when tg_op <> 'DELETE' then to_jsonb(new) - 'suche' - 'datei_inhalt' - 'inhalt' end);
    return coalesce(new, old);
  end $$;
