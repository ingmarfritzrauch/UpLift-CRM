-- Uplift CRM – Zusammenarbeit mit Externen in Verkäufen und Projekten (Ingmar, 17.12.2026)
--
--   Wir geben einem externen Konto (Portal für Externe, siehe 008) gezielt Zugriff auf einen Verkauf oder ein Projekt.
--   * Verkauf: Lieferanten tragen Einkaufspreise zu den Positionen ein und laden Spezifikationen und Analysen hoch.
--     Sie sehen nur Titel, Nummer, unseren Hinweis und Artikel/Menge der Positionen – nie unsere Verkaufspreise,
--     den Kunden oder andere Lieferanten.
--   * Projekt: Eingeladene sehen nur dieses Projekt (Name, Zeitraum, Status, unseren Hinweis) und arbeiten mit
--     Nachrichten und Dokumenten mit. Freigegebene Beiträge sehen alle Eingeladenen des Projekts.
--   Jeder Beitrag von Externen kommt als Aufgabe „Freigabe: …“ in die Aktivitäten des Verkaufs bzw. Projekts.
--   Erst nach interner Freigabe wird er übernommen: Einkaufspreise in die Positionen, Dateien als Dokument
--   am Verkauf bzw. Projekt. Abgelehnte Beiträge sieht der Absender mit Grund.
--   Externe erreichen die Datenbank weiter nur über Funktionen app.portal_*.

-- ---------------------------------------------------------------- Rolle „Projektpartner“

alter table app.extern_konto drop constraint extern_konto_rolle_check;
alter table app.extern_konto add constraint extern_konto_rolle_check
  check (rolle in ('lieferant', 'fotograf', 'agentur', 'kunde', 'partner'));

-- ---------------------------------------------------------------- Einkaufspreis an der Position

alter table app.verkauf_position
  add column einkaufspreis numeric(12, 2) check (einkaufspreis >= 0),
  add column einkauf_quelle text check (length(einkauf_quelle) <= 300);

-- ---------------------------------------------------------------- Zugriff

create table app.extern_zugriff (
  id          uuid primary key default gen_random_uuid(),
  mandant_id  uuid not null references app.mandant,
  konto_id    uuid not null references app.extern_konto on delete cascade,
  verkauf_id  uuid,
  projekt_id  uuid,
  -- Was wir vom Externen brauchen; das sieht er im Portal (unsere internen Notizen nicht).
  hinweis     text check (length(hinweis) <= 2000),
  bis         date,
  erteilt_von uuid references app.benutzer default app.aktueller_benutzer(),
  erteilt_am  timestamptz not null default now(),
  check ((verkauf_id is null) <> (projekt_id is null)),
  unique (konto_id, verkauf_id),
  unique (konto_id, projekt_id),
  foreign key (verkauf_id, mandant_id) references app.verkauf (id, mandant_id) on delete cascade,
  foreign key (projekt_id, mandant_id) references app.projekt (id, mandant_id) on delete cascade
);
create index extern_zugriff_verkauf_idx on app.extern_zugriff (verkauf_id) where verkauf_id is not null;
create index extern_zugriff_projekt_idx on app.extern_zugriff (projekt_id) where projekt_id is not null;

/** Konto im selben Mandanten; an Verkäufe nur Lieferanten, Agenturen und Projektpartner (keine Kunden). */
create function app.extern_zugriff_pruefen() returns trigger
  language plpgsql security definer set search_path = app, pg_temp
  as $$
  declare r text;
  begin
    select rolle into r from app.extern_konto where id = new.konto_id and mandant_id = new.mandant_id;
    if r is null then raise exception 'Das externe Konto gehört zu einem anderen Mandanten.'; end if;
    if new.verkauf_id is not null and r not in ('lieferant', 'agentur', 'partner') then
      raise exception 'Zu Verkäufen lassen sich nur Lieferanten, Agenturen und Projektpartner einladen.';
    end if;
    return new;
  end $$;

create trigger extern_zugriff_pruefen before insert or update on app.extern_zugriff
  for each row execute function app.extern_zugriff_pruefen();
create trigger extern_zugriff_protokoll after insert or update or delete on app.extern_zugriff
  for each row execute function app.protokollieren();

-- ---------------------------------------------------------------- Beiträge

create table app.extern_beitrag (
  id            uuid primary key default gen_random_uuid(),
  mandant_id    uuid not null references app.mandant,
  verkauf_id    uuid,
  projekt_id    uuid,
  von           text not null check (von in ('extern', 'intern')),
  konto_id      uuid references app.extern_konto on delete set null,   -- Absender (extern)
  an_konto_id   uuid references app.extern_konto on delete cascade,    -- Empfänger einer internen Nachricht (null = alle Eingeladenen)
  autor         text not null,
  art           text not null check (art in ('einkaufspreis', 'spezifikation', 'analyse', 'dokument', 'nachricht')),
  titel         text not null check (btrim(titel) <> '' and length(titel) <= 200),
  text          text check (length(text) <= 10000),
  -- Einkaufspreise: [{position_id, artikel, menge, einkaufspreis, einheit}]
  positionen    jsonb not null default '[]' check (jsonb_typeof(positionen) = 'array'),
  waehrung      text not null default 'EUR' check (waehrung ~ '^[A-Z]{3}$'),
  gueltig_bis   date,
  datei_name    text check (datei_name is null or (btrim(datei_name) <> '' and length(datei_name) <= 200)),
  datei_typ     text check (datei_typ is null or length(datei_typ) <= 100),
  datei_groesse integer check (datei_groesse is null or datei_groesse between 1 and 33554432),
  datei_sha256  text check (datei_sha256 is null or datei_sha256 ~ '^[0-9a-f]{64}$'),
  datei_inhalt  bytea,
  status        text not null default 'eingereicht' check (status in ('eingereicht', 'freigegeben', 'abgelehnt')),
  pruef_notiz   text check (length(pruef_notiz) <= 2000),
  geprueft_von  uuid references app.benutzer,
  geprueft_am   timestamptz,
  aufgabe_id    uuid references app.aktivitaet on delete set null,    -- Aufgabe „Freigabe: …“
  dokument_id   uuid references app.aktivitaet on delete set null,    -- übernommene Datei
  erstellt_von  uuid references app.benutzer default app.aktueller_benutzer(),
  erstellt_am   timestamptz not null default now(),
  check ((verkauf_id is null) <> (projekt_id is null)),
  check ((datei_name is null) = (datei_inhalt is null)),
  check (von = 'intern' or konto_id is not null or status <> 'eingereicht'),
  check (art <> 'einkaufspreis' or verkauf_id is not null),
  foreign key (verkauf_id, mandant_id) references app.verkauf (id, mandant_id) on delete cascade,
  foreign key (projekt_id, mandant_id) references app.projekt (id, mandant_id) on delete cascade
);
create index extern_beitrag_verkauf_idx on app.extern_beitrag (verkauf_id, erstellt_am) where verkauf_id is not null;
create index extern_beitrag_projekt_idx on app.extern_beitrag (projekt_id, erstellt_am) where projekt_id is not null;
create index extern_beitrag_konto_idx on app.extern_beitrag (konto_id);
create index extern_beitrag_offen_idx on app.extern_beitrag (mandant_id) where status = 'eingereicht';

create trigger extern_beitrag_protokoll after insert or update or delete on app.extern_beitrag
  for each row execute function app.protokollieren();

-- ---------------------------------------------------------------- Portal: Zugriffe und Beiträge der Externen

/** Gültiger Zugriff eines freigegebenen Kontos (sonst Fehler 42501). */
create function app.portal_zugriff(p_konto uuid, p_zugriff uuid) returns app.extern_zugriff
  language plpgsql stable security definer set search_path = app, pg_temp
  as $$
  declare z app.extern_zugriff;
  begin
    select zz.* into z from app.extern_zugriff zz join app.extern_konto k on k.id = zz.konto_id and k.status = 'freigegeben'
    where zz.id = p_zugriff and zz.konto_id = p_konto and (zz.bis is null or zz.bis >= current_date);
    if z.id is null then raise exception 'Kein Zugriff (mehr) auf diesen Vorgang.' using errcode = '42501'; end if;
    return z;
  end $$;

/** Alle Verkäufe und Projekte, zu denen das Konto eingeladen ist. Nur, was Externe sehen dürfen. */
create function app.portal_vorgaenge(p_konto uuid)
  returns table (id uuid, art text, titel text, nummer text, hinweis text, bis date, status text, start date, ende date,
                 offen integer, abgelehnt integer, eingeladen_am timestamptz)
  language sql stable security definer set search_path = app, pg_temp
  as $$
    select z.id, case when z.verkauf_id is not null then 'verkauf' else 'projekt' end,
           coalesce(v.titel, p.name), case when v.id is not null then 'S' || lpad(v.nummer::text, 6, '0') end,
           z.hinweis, z.bis, coalesce(v.phase, p.status::text), p.start, coalesce(p.ende, v.abschluss_bis),
           (select count(*)::int from app.extern_beitrag b where b.konto_id = p_konto and b.status = 'eingereicht'
              and (b.verkauf_id = z.verkauf_id or b.projekt_id = z.projekt_id)),
           (select count(*)::int from app.extern_beitrag b where b.konto_id = p_konto and b.status = 'abgelehnt'
              and (b.verkauf_id = z.verkauf_id or b.projekt_id = z.projekt_id)),
           z.erteilt_am
    from app.extern_zugriff z
    join app.extern_konto k on k.id = z.konto_id and k.status = 'freigegeben'
    left join app.verkauf v on v.id = z.verkauf_id
    left join app.projekt p on p.id = z.projekt_id
    where z.konto_id = p_konto and (z.bis is null or z.bis >= current_date)
    order by z.erteilt_am desc
  $$;

/** Positionen eines Verkaufs für den Lieferanten: Artikel und Menge, keine Verkaufspreise. */
create function app.portal_positionen(p_konto uuid, p_zugriff uuid)
  returns table (id uuid, alternative text, reihe integer, artikel text, menge numeric)
  language sql stable security definer set search_path = app, pg_temp
  as $$
    select vp.id, a.name, vp.reihe, vp.artikel, vp.menge
    from app.verkauf_position vp join app.verkauf_alternative a on a.id = vp.alternative_id
    where vp.verkauf_id = (app.portal_zugriff(p_konto, p_zugriff)).verkauf_id and not vp.ueberschrift
    order by a.reihe, vp.reihe, vp.id
  $$;

/**
 * Beiträge, die das Konto in diesem Vorgang sehen darf:
 *   eigene (jeder Status), interne Nachrichten an das Konto, und – nur in Projekten – freigegebene Beiträge
 *   und interne Nachrichten an alle Eingeladenen. In Verkäufen sehen Lieferanten einander nie.
 */
create function app.portal_beitraege(p_konto uuid, p_zugriff uuid)
  returns table (id uuid, von text, autor text, eigen boolean, art text, titel text, text text, positionen jsonb, waehrung text,
                 gueltig_bis date, datei_name text, datei_groesse integer, status text, pruef_notiz text, erstellt_am timestamptz)
  language sql stable security definer set search_path = app, pg_temp
  as $$
    with z as (select * from app.portal_zugriff(p_konto, p_zugriff))
    select b.id, b.von, b.autor, b.konto_id is not distinct from p_konto, b.art, b.titel, b.text, b.positionen, b.waehrung,
           b.gueltig_bis, b.datei_name, b.datei_groesse, b.status,
           case when b.konto_id = p_konto then b.pruef_notiz end, b.erstellt_am
    from app.extern_beitrag b, z
    where (b.verkauf_id = z.verkauf_id or b.projekt_id = z.projekt_id)
      and (b.konto_id = p_konto
           or (b.von = 'intern' and b.an_konto_id = p_konto)
           or (z.projekt_id is not null and b.status = 'freigegeben' and (b.an_konto_id is null or b.an_konto_id = p_konto)))
    order by b.erstellt_am
  $$;

/**
 * Beitrag einreichen. Legt die Aufgabe „Freigabe: …“ am Verkauf bzw. Projekt an (zuständig: Besitzer des Verkaufs bzw.
 * Projektverantwortlicher, sonst wer den Zugriff erteilt hat). Einkaufspreise nur zu Positionen dieses Verkaufs.
 */
create function app.portal_beitrag_einreichen(p_konto uuid, p_zugriff uuid, p_art text, p_titel text, p_text text,
  p_positionen jsonb, p_waehrung text, p_gueltig_bis date, p_datei_name text, p_datei_typ text, p_datei_inhalt bytea, p_datei_sha256 text)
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
    elsif p_datei_inhalt is null and coalesce(btrim(p_text), '') = '' then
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
                                    datei_name, datei_typ, datei_groesse, datei_sha256, datei_inhalt, erstellt_von)
    values (z.mandant_id, z.verkauf_id, z.projekt_id, 'extern', k.id, coalesce(k.firma, k.name), p_art, btrim(p_titel), nullif(btrim(p_text), ''),
            pos, coalesce(nullif(p_waehrung, ''), 'EUR'), p_gueltig_bis,
            p_datei_name, p_datei_typ, octet_length(p_datei_inhalt), p_datei_sha256, p_datei_inhalt, null)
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

/** Eigenen, noch nicht geprüften Beitrag zurückziehen (die Aufgabe verschwindet mit). */
create function app.portal_beitrag_zurueckziehen(p_konto uuid, p_id uuid) returns boolean
  language plpgsql volatile security definer set search_path = app, pg_temp
  as $$
  declare a uuid;
  begin
    delete from app.extern_beitrag b where b.id = p_id and b.konto_id = p_konto and b.status = 'eingereicht'
      and exists (select from app.extern_zugriff z where z.konto_id = p_konto
                  and (z.verkauf_id = b.verkauf_id or z.projekt_id = b.projekt_id))
    returning aufgabe_id into a;
    if not found then return false; end if;
    if a is not null then delete from app.aktivitaet where id = a; end if;
    return true;
  end $$;

/** Datei eines Beitrags, den das Konto sehen darf. */
create function app.portal_beitrag_datei(p_konto uuid, p_zugriff uuid, p_id uuid)
  returns table (datei_name text, datei_typ text, datei_inhalt bytea)
  language sql stable security definer set search_path = app, pg_temp
  as $$
    select b.datei_name, b.datei_typ, b.datei_inhalt from app.extern_beitrag b
    where b.id = p_id and b.datei_inhalt is not null
      and b.id in (select x.id from app.portal_beitraege(p_konto, p_zugriff) x)
  $$;

-- ---------------------------------------------------------------- Intern: Freigabe (mit den Rechten des Benutzers)

/**
 * Beitrag freigeben oder ablehnen. Freigabe übernimmt Einkaufspreise in die Positionen (mit Quelle) und legt eine
 * Datei als Dokument am Verkauf bzw. Projekt ab. Die Aufgabe „Freigabe: …“ wird erledigt.
 * Läuft mit den Rechten des Benutzers: Row-Level-Security entscheidet, ob er im Mandanten schreiben darf.
 */
create function app.extern_beitrag_entscheiden(p_id uuid, p_freigeben boolean, p_notiz text) returns app.extern_beitrag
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
      if b.datei_inhalt is not null then
        insert into app.aktivitaet (mandant_id, typ, titel, beschreibung, datum, verkauf_id, projekt_id, erledigt,
                                    datei_name, datei_typ, datei_groesse, datei_sha256, datei_inhalt)
        values (b.mandant_id, 'dokument', left(b.titel, 300),
                'Von ' || b.autor || ' über das Portal (' || b.art || '), freigegeben.' || coalesce(E'\n\n' || b.text, ''),
                current_date, b.verkauf_id, b.projekt_id, true,
                b.datei_name, b.datei_typ, b.datei_groesse, b.datei_sha256, b.datei_inhalt)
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

-- ---------------------------------------------------------------- Row-Level-Security

alter table app.extern_zugriff enable row level security;
alter table app.extern_beitrag enable row level security;

create policy lesen on app.extern_zugriff for select using (app.darf_lesen(mandant_id));
create policy anlegen on app.extern_zugriff for insert with check (app.darf_schreiben(mandant_id));
create policy aendern on app.extern_zugriff for update using (app.darf_schreiben(mandant_id));
create policy loeschen on app.extern_zugriff for delete using (app.darf_schreiben(mandant_id));

create policy lesen on app.extern_beitrag for select using (app.darf_lesen(mandant_id));
-- Intern nur Nachrichten an Externe anlegen; Beiträge von Externen kommen über portal_beitrag_einreichen.
create policy anlegen on app.extern_beitrag for insert with check (app.darf_schreiben(mandant_id) and von = 'intern');
create policy aendern on app.extern_beitrag for update using (app.darf_schreiben(mandant_id));
create policy loeschen on app.extern_beitrag for delete using (app.darf_loeschen(mandant_id));

grant select, insert, update, delete on app.extern_zugriff to crm_app;
grant select, delete on app.extern_beitrag to crm_app;
grant insert (mandant_id, verkauf_id, projekt_id, von, an_konto_id, autor, art, titel, text, datei_name, datei_typ, datei_groesse,
              datei_sha256, datei_inhalt, status) on app.extern_beitrag to crm_app;
grant update (status, pruef_notiz, geprueft_von, geprueft_am, dokument_id) on app.extern_beitrag to crm_app;

revoke all on function app.extern_zugriff_pruefen(), app.portal_zugriff(uuid, uuid), app.portal_vorgaenge(uuid),
  app.portal_positionen(uuid, uuid), app.portal_beitraege(uuid, uuid),
  app.portal_beitrag_einreichen(uuid, uuid, text, text, text, jsonb, text, date, text, text, bytea, text),
  app.portal_beitrag_zurueckziehen(uuid, uuid), app.portal_beitrag_datei(uuid, uuid, uuid),
  app.extern_beitrag_entscheiden(uuid, boolean, text) from public;
grant execute on function app.extern_zugriff_pruefen(), app.portal_zugriff(uuid, uuid), app.portal_vorgaenge(uuid),
  app.portal_positionen(uuid, uuid), app.portal_beitraege(uuid, uuid),
  app.portal_beitrag_einreichen(uuid, uuid, text, text, text, jsonb, text, date, text, text, bytea, text),
  app.portal_beitrag_zurueckziehen(uuid, uuid), app.portal_beitrag_datei(uuid, uuid, uuid),
  app.extern_beitrag_entscheiden(uuid, boolean, text) to crm_app;
