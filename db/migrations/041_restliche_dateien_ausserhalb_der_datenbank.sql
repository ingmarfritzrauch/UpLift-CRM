-- Die übrigen Dateien raus aus der Datenbank (Ingmar, 18.12.2026), wie Studio-Medien in Migration 040:
-- Dokumente an Aktivitäten (auch Angebots-PDFs), Dateien von Externen zu Verkäufen und Projekten, Siegel im Briefbogen.
-- Sie liegen in der Dateiablage (DATEI_VERZEICHNIS), in der Datenbank nur Angaben und Prüfsumme. Ältere Inhalte verschiebt
-- db/migrate.mjs beim Start.

-- Alte Prüfungen „Name genau dann, wenn Inhalt“ ersetzen.
do $$
declare r record;
begin
  for r in select c.conrelid::regclass as tab, c.conname from pg_constraint c
           where c.contype = 'c' and c.conrelid in ('app.aktivitaet'::regclass, 'app.extern_beitrag'::regclass)
             and pg_get_constraintdef(c.oid) like '%datei_inhalt%'
  loop
    execute format('alter table %s drop constraint %I', r.tab, r.conname);
  end loop;
end $$;

alter table app.aktivitaet add column datei_ablage boolean not null default false;
alter table app.aktivitaet
  add constraint aktivitaet_datei_check check ((datei_name is null) = (datei_inhalt is null and not datei_ablage)),
  add constraint aktivitaet_datei_ort_check check (not (datei_ablage and datei_inhalt is not null)),
  add constraint aktivitaet_datei_angaben_check check (datei_name is null or (datei_groesse is not null and datei_sha256 is not null));

alter table app.extern_beitrag add column datei_ablage boolean not null default false;
alter table app.extern_beitrag
  add constraint extern_beitrag_datei_check check ((datei_name is null) = (datei_inhalt is null and not datei_ablage)),
  add constraint extern_beitrag_datei_ort_check check (not (datei_ablage and datei_inhalt is not null)),
  add constraint extern_beitrag_datei_angaben_check check (datei_name is null or (datei_groesse is not null and datei_sha256 is not null));
grant insert (datei_ablage) on app.extern_beitrag to crm_app;

alter table app.briefbogen_siegel alter column inhalt drop not null;
alter table app.briefbogen_siegel
  add column sha256 text check (sha256 ~ '^[0-9a-f]{64}$'),
  add constraint briefbogen_siegel_datei_check check (inhalt is not null or sha256 is not null);

-- ---------------------------------------------------------------- Portal: Dateien von Externen

drop function app.portal_beitrag_einreichen(uuid, uuid, text, text, text, jsonb, text, date, text, text, bytea, text);

/**
 * Beitrag einreichen (wie in Migration 026). Die Datei liegt schon in der Dateiablage; übergeben werden nur Name, Typ,
 * Größe und Prüfsumme.
 */
create function app.portal_beitrag_einreichen(p_konto uuid, p_zugriff uuid, p_art text, p_titel text, p_text text,
  p_positionen jsonb, p_waehrung text, p_gueltig_bis date, p_datei_name text, p_datei_typ text, p_datei_groesse integer, p_datei_sha256 text)
  returns uuid
  language plpgsql volatile security definer set search_path = app, pg_temp
  as $$
  declare
    z app.extern_zugriff; k app.extern_konto; pos jsonb := '[]'; v uuid; a uuid; zust uuid; ttl text; firma uuid;
  begin
    z := app.portal_zugriff(p_konto, p_zugriff);
    select * into k from app.extern_konto where id = p_konto;
    if p_art not in ('einkaufspreis', 'spezifikation', 'analyse', 'dokument', 'nachricht') then raise exception 'Unbekannte Art.'; end if;
    if p_art = 'einkaufspreis' and z.verkauf_id is null then raise exception 'Einkaufspreise gibt es nur in Verkäufen.'; end if;
    if p_art = 'einkaufspreis' then
      select coalesce(jsonb_agg(jsonb_build_object('position_id', vp.id, 'artikel', vp.artikel, 'menge', vp.menge,
               'einkaufspreis', (e ->> 'einkaufspreis')::numeric(12, 2), 'einheit', nullif(left(btrim(e ->> 'einheit'), 30), ''))
               order by vp.reihe), '[]')
      into pos
      from jsonb_array_elements(coalesce(p_positionen, '[]')) e
      join app.verkauf_position vp on vp.id = (e ->> 'position_id')::uuid and vp.verkauf_id = z.verkauf_id and not vp.ueberschrift
      where nullif(e ->> 'einkaufspreis', '') is not null;
      if jsonb_array_length(pos) = 0 then raise exception 'Bitte mindestens einen Einkaufspreis angeben.' using errcode = '22023'; end if;
      if exists (select from jsonb_array_elements(pos) e where (e ->> 'einkaufspreis')::numeric < 0) then
        raise exception 'Preise dürfen nicht negativ sein.' using errcode = '22023';
      end if;
    elsif p_datei_name is null and coalesce(btrim(p_text), '') = '' then
      raise exception 'Bitte eine Datei oder einen Text angeben.' using errcode = '22023';
    end if;

    if z.verkauf_id is not null then
      select coalesce(case when exists (select from app.benutzer_mandant bm join app.benutzer b on b.id = bm.benutzer_id and b.aktiv
                                        where bm.benutzer_id = vv.besitzer_id and bm.mandant_id = vv.mandant_id) then vv.besitzer_id end, z.erteilt_von),
             vv.firma_id
      into zust, firma from app.verkauf vv where vv.id = z.verkauf_id;
    else
      select coalesce(case when exists (select from app.benutzer_mandant bm join app.benutzer b on b.id = bm.benutzer_id and b.aktiv
                                        where bm.benutzer_id = pp.verantwortlich_id and bm.mandant_id = pp.mandant_id) then pp.verantwortlich_id end, z.erteilt_von)
      into zust from app.projekt pp where pp.id = z.projekt_id;
    end if;

    insert into app.extern_beitrag (mandant_id, verkauf_id, projekt_id, von, konto_id, autor, art, titel, text, positionen, waehrung, gueltig_bis,
                                    datei_name, datei_typ, datei_groesse, datei_sha256, datei_ablage, erstellt_von)
    values (z.mandant_id, z.verkauf_id, z.projekt_id, 'extern', k.id, coalesce(k.firma, k.name), p_art, btrim(p_titel), nullif(btrim(p_text), ''),
            pos, coalesce(nullif(p_waehrung, ''), 'EUR'), p_gueltig_bis,
            p_datei_name, p_datei_typ, p_datei_groesse, p_datei_sha256, p_datei_name is not null, null)
    returning id into v;

    if zust is not null then
      ttl := 'Freigabe: ' || case p_art when 'einkaufspreis' then 'Einkaufspreise' when 'spezifikation' then 'Spezifikation'
                                          when 'analyse' then 'Analyse' when 'dokument' then 'Dokument' else 'Nachricht' end
             || ' von ' || coalesce(k.firma, k.name);
      insert into app.aktivitaet (mandant_id, typ, titel, beschreibung, datum, zustaendig_id, verkauf_id, projekt_id, erstellt_von)
      values (z.mandant_id, 'aufgabe', left(ttl, 300),
              btrim(p_titel) || coalesce(E'\n\n' || nullif(btrim(p_text), ''), '')
                || E'\n\nEingereicht im Portal von ' || k.name || ' (' || k.email || '). Freigeben oder ablehnen unter „Externe“.',
              current_date, zust, z.verkauf_id, z.projekt_id, null)
      returning id into a;
      update app.extern_beitrag set aufgabe_id = a where id = v;
    end if;
    return v;
  end $$;

drop function app.portal_beitrag_datei(uuid, uuid, uuid);
/** Datei eines Beitrags, den das Konto sehen darf. */
create function app.portal_beitrag_datei(p_konto uuid, p_zugriff uuid, p_id uuid)
  returns table (datei_name text, datei_typ text, datei_sha256 text, datei_inhalt bytea)
  language sql stable security definer set search_path = app, pg_temp
  as $$
    select b.datei_name, b.datei_typ, b.datei_sha256, b.datei_inhalt from app.extern_beitrag b
    where b.id = p_id and b.datei_name is not null
      and b.id in (select x.id from app.portal_beitraege(p_konto, p_zugriff) x)
  $$;

/** Freigabe wie in Migration 026; die übernommene Datei bleibt, wo sie liegt (Dateiablage oder noch Datenbank). */
create or replace function app.extern_beitrag_entscheiden(p_id uuid, p_freigeben boolean, p_notiz text) returns app.extern_beitrag
  language plpgsql volatile set search_path = app, pg_temp
  as $$
  declare b app.extern_beitrag; d uuid;
  begin
    select * into b from app.extern_beitrag where id = p_id;
    if b.id is null then raise exception 'Beitrag nicht gefunden.' using errcode = 'P0002'; end if;
    if not app.darf_schreiben(b.mandant_id) then raise exception 'Keine Berechtigung für diese Aktion.' using errcode = '42501'; end if;
    select * into b from app.extern_beitrag where id = p_id for update;
    if b.status <> 'eingereicht' then raise exception 'Der Beitrag wurde schon entschieden.' using errcode = '40001'; end if;
    if not p_freigeben and coalesce(btrim(p_notiz), '') = '' then
      raise exception 'Bitte einen Grund für die Ablehnung angeben.' using errcode = '22023';
    end if;

    if p_freigeben then
      if b.art = 'einkaufspreis' then
        update app.verkauf_position vp
          set einkaufspreis = (e ->> 'einkaufspreis')::numeric(12, 2),
              einkauf_quelle = left(b.autor || ', ' || to_char(now(), 'DD.MM.YYYY')
                || case when b.waehrung <> 'EUR' then ', ' || b.waehrung else '' end
                || case when b.gueltig_bis is not null then ', gültig bis ' || to_char(b.gueltig_bis, 'DD.MM.YYYY') else '' end, 300)
          from jsonb_array_elements(b.positionen) e
          where vp.verkauf_id = b.verkauf_id and not vp.ueberschrift
            -- Wurde das Angebot inzwischen neu gespeichert, haben die Positionen neue IDs: dann über den Artikel zuordnen.
            and (vp.id = (e ->> 'position_id')::uuid
                 or (not exists (select from app.verkauf_position x where x.id = (e ->> 'position_id')::uuid)
                     and lower(btrim(vp.artikel)) = lower(btrim(e ->> 'artikel'))));
      end if;
      if b.datei_name is not null then
        insert into app.aktivitaet (mandant_id, typ, titel, beschreibung, datum, verkauf_id, projekt_id, erledigt,
                                    datei_name, datei_typ, datei_groesse, datei_sha256, datei_inhalt, datei_ablage)
        values (b.mandant_id, 'dokument', left(b.titel, 300),
                'Von ' || b.autor || ' über das Portal (' || b.art || '), freigegeben.' || coalesce(E'\n\n' || b.text, ''),
                current_date, b.verkauf_id, b.projekt_id, true,
                b.datei_name, b.datei_typ, b.datei_groesse, b.datei_sha256, b.datei_inhalt, b.datei_ablage)
        returning id into d;
      end if;
    end if;

    update app.extern_beitrag set status = case when p_freigeben then 'freigegeben' else 'abgelehnt' end,
      pruef_notiz = nullif(btrim(p_notiz), ''), geprueft_von = app.aktueller_benutzer(), geprueft_am = now(), dokument_id = d
    where id = b.id returning * into b;
    if b.aufgabe_id is not null then
      update app.aktivitaet set erledigt = true,
        beschreibung = coalesce(beschreibung, '') || E'\n\n' || case when p_freigeben then 'Freigegeben' else 'Abgelehnt' end
          || coalesce(': ' || nullif(btrim(p_notiz), ''), '') || '.'
      where id = b.aufgabe_id;
    end if;
    return b;
  end $$;

revoke all on function app.portal_beitrag_einreichen(uuid, uuid, text, text, text, jsonb, text, date, text, text, integer, text),
  app.portal_beitrag_datei(uuid, uuid, uuid) from public;
grant execute on function app.portal_beitrag_einreichen(uuid, uuid, text, text, text, jsonb, text, date, text, text, integer, text),
  app.portal_beitrag_datei(uuid, uuid, uuid) to crm_app;

-- ---------------------------------------------------------------- Ablage aufräumen

create or replace function app.ablage_benutzt(p_sha256 text) returns boolean
  language sql stable security definer set search_path = app, pg_temp
  as $$
    select exists (select from app.medium where sha256 = p_sha256 and ablage)
        or exists (select from app.beleg where sha256 = p_sha256 and speicher = 'datei')
        or exists (select from app.shop_einstellung where logo_sha256 = p_sha256 or hintergrund_sha256 = p_sha256)
        or exists (select from app.aktivitaet where datei_sha256 = p_sha256 and datei_ablage)
        or exists (select from app.extern_beitrag where datei_sha256 = p_sha256 and datei_ablage)
        or exists (select from app.briefbogen_siegel where sha256 = p_sha256)
  $$;
