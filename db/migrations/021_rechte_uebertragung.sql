-- Uplift CRM – Bildrechte intern an andere Mandanten übertragen (Abschrift) und wieder entziehen.
--
-- Übertragung
--   Der Eigentümer-Mandant eines Mediums überträgt die Nutzungsrechte an einen anderen Mandanten.
--   Der Empfänger bekommt eine Abschrift: Er sieht und nutzt das Medium (Studio, Shop, NAV-Schnittstelle),
--   dazu eine schreibgeschützte Kopie der Lizenzangaben zum Zeitpunkt der Übertragung.
--   Datei, Lizenzen und Änderungen bleiben beim Eigentümer. Technisch steht der Empfänger dann in medium.mandanten.
--
-- Entzug
--   Der Eigentümer entzieht die Rechte wieder (alle Medien einer Übertragung oder einzelne), mit Grund.
--   Ab sofort ist das Medium beim Empfänger gesperrt: Es verschwindet aus Studio und Shop, und NAV meldet es
--   über /api/v1/fotos/geloescht als gelöscht.
--   Der Empfänger bekommt einen Hinweis (Studio) und je Mandantenleiter eine Aufgabe im Tagebuch: Er muss seine
--   Kunden informieren, die das Bild von ihm bekommen haben. Mit „Kunden informiert“ quittiert er den Hinweis.
--
-- Geschrieben wird nur über die Funktionen unten (security definer, mit eigener Rechteprüfung).
-- Übertragen und entziehen dürfen Benutzer mit Schreibrecht im Eigentümer-Mandanten,
-- quittieren dürfen Benutzer mit Schreibrecht im Empfänger-Mandanten.

create table app.rechte_uebertragung (
  id                uuid primary key default gen_random_uuid(),
  -- Eigentümer-Mandant (gibt die Rechte ab)
  mandant_id        uuid not null references app.mandant,
  an_mandant_id     uuid not null references app.mandant,
  kanaele           text[] not null default '{}',
  -- darf der Empfänger die Medien an seine Kunden weitergeben (Shop, Weitergaben)?
  weitergabe_kunden boolean not null default true,
  notiz             text check (length(notiz) <= 2000),
  erstellt_von      uuid references app.benutzer default app.aktueller_benutzer(),
  erstellt_am       timestamptz not null default now(),
  check (an_mandant_id <> mandant_id)
);
create index rechte_uebertragung_mandant_idx on app.rechte_uebertragung (mandant_id, erstellt_am desc);
create index rechte_uebertragung_an_idx on app.rechte_uebertragung (an_mandant_id, erstellt_am desc);

create table app.rechte_entzug (
  id                    uuid primary key default gen_random_uuid(),
  uebertragung_id       uuid not null references app.rechte_uebertragung on delete cascade,
  mandant_id            uuid not null references app.mandant,
  an_mandant_id         uuid not null references app.mandant,
  grund                 text not null check (btrim(grund) <> '' and length(grund) <= 500),
  entzogen_von          uuid references app.benutzer default app.aktueller_benutzer(),
  entzogen_am           timestamptz not null default now(),
  -- Quittung des Empfängers: Kunden sind informiert
  kunden_informiert_am  timestamptz,
  kunden_informiert_von uuid references app.benutzer,
  kunden_info_notiz     text check (length(kunden_info_notiz) <= 2000)
);
create index rechte_entzug_an_idx on app.rechte_entzug (an_mandant_id, entzogen_am desc);
create index rechte_entzug_mandant_idx on app.rechte_entzug (mandant_id, entzogen_am desc);

create table app.rechte_uebertragung_medium (
  uebertragung_id uuid not null references app.rechte_uebertragung on delete cascade,
  medium_id       uuid not null references app.medium on delete cascade,
  -- Abschrift der Rechte beim Übertragen: Titel, Status und die Lizenzen des Eigentümers
  abschrift       jsonb not null,
  entzug_id       uuid references app.rechte_entzug,
  primary key (uebertragung_id, medium_id)
);
create index rechte_uebertragung_medium_idx on app.rechte_uebertragung_medium (medium_id);

-- Aufgaben im Tagebuch können auf einen Entzug zeigen; mit der Quittung sind sie erledigt.
alter table app.aktivitaet add column rechte_entzug_id uuid references app.rechte_entzug on delete set null;

create trigger rechte_uebertragung_protokoll after insert or update or delete on app.rechte_uebertragung
  for each row execute function app.protokollieren();
create trigger rechte_entzug_protokoll after insert or update or delete on app.rechte_entzug
  for each row execute function app.protokollieren();

-- ---------------------------------------------------------------- Hilfsfunktionen

/** Hat das Medium eine aktive Übertragung an diesen Mandanten? */
create function app.medium_uebertragen_an(p_medium uuid, p_an uuid) returns boolean
  language sql stable security definer set search_path = app, pg_temp
  as $$
    select exists (select from app.rechte_uebertragung_medium um join app.rechte_uebertragung u on u.id = um.uebertragung_id
                   where um.medium_id = p_medium and u.an_mandant_id = p_an and um.entzug_id is null)
  $$;

/** Abschrift der Rechte eines Mediums (Lizenzen des Eigentümers, so wie sie jetzt sind). */
create function app.medium_abschrift(p_medium uuid) returns jsonb
  language sql stable security definer set search_path = app, pg_temp
  as $$
    select jsonb_build_object(
      'titel', m.titel, 'datei_name', m.datei_name, 'artikelnummern', m.artikelnummern,
      'rechte', app.medium_rechte(m.id), 'rechte_bis', app.medium_rechte_bis(m.id), 'bildnachweis', app.medium_bildnachweis(m.id),
      'lizenzen', coalesce((select jsonb_agg(jsonb_build_object(
          'bezeichnung', l.bezeichnung, 'rechteinhaber', l.rechteinhaber, 'bildnachweis', l.bildnachweis, 'vertrag', l.vertrag,
          'gueltig_von', l.gueltig_von, 'gueltig_bis', l.gueltig_bis, 'kanaele', l.kanaele) order by l.bezeichnung)
        from app.medium_lizenz ml join app.lizenz l on l.id = ml.lizenz_id where ml.medium_id = m.id), '[]'::jsonb))
    from app.medium m where m.id = p_medium
  $$;

/** Wer einen Mandanten aus medium.mandanten nimmt, solange eine Übertragung aktiv ist, muss sie entziehen. */
create function app.medium_mandanten_pruefen() returns trigger
  language plpgsql set search_path = app, pg_temp
  as $$
  declare weg uuid;
  begin
    for weg in select x from unnest(old.mandanten) x where not x = any (new.mandanten) loop
      if app.medium_uebertragen_an(new.id, weg) then
        raise exception 'Die Bildrechte für diesen Mandanten bitte über „Rechte entziehen“ zurücknehmen, damit er seine Kunden informiert';
      end if;
    end loop;
    return new;
  end $$;

create trigger medium_mandanten_pruefen before update of mandanten on app.medium
  for each row when (old.mandanten is distinct from new.mandanten)
  execute function app.medium_mandanten_pruefen();

-- ---------------------------------------------------------------- Übertragen, entziehen, quittieren

/** Rechte an Medien des Mandanten p_von an p_an übertragen. Schon aktiv übertragene Medien werden übersprungen. */
create function app.rechte_uebertragen(p_von uuid, p_an uuid, p_medien uuid[], p_kanaele text[], p_weitergabe boolean, p_notiz text)
  returns uuid
  language plpgsql volatile security definer set search_path = app, pg_temp
  as $$
  declare
    v uuid;
    neu uuid[];
  begin
    if not app.darf_schreiben(p_von) then
      raise exception 'Bildrechte übertragen darf nur, wer im Eigentümer-Mandanten schreiben darf' using errcode = '42501';
    end if;
    if p_an is null or p_an = p_von or not exists (select from app.mandant where id = p_an) then
      raise exception 'Bitte einen anderen Mandanten als Empfänger wählen';
    end if;
    if coalesce(cardinality(p_medien), 0) = 0 then
      raise exception 'Bitte mindestens ein Medium wählen';
    end if;
    if exists (select from unnest(p_medien) x where not exists (select from app.medium m where m.id = x and m.mandant_id = p_von)) then
      raise exception 'Übertragen kann nur der Eigentümer-Mandant des Mediums' using errcode = '42501';
    end if;
    select array_agg(distinct x) into neu from unnest(p_medien) x where not app.medium_uebertragen_an(x, p_an);
    if neu is null then
      raise exception 'Diese Medien sind dem Mandanten schon übertragen';
    end if;

    insert into app.rechte_uebertragung (mandant_id, an_mandant_id, kanaele, weitergabe_kunden, notiz)
    values (p_von, p_an, coalesce(p_kanaele, '{}'), coalesce(p_weitergabe, true), nullif(btrim(p_notiz), ''))
    returning id into v;
    insert into app.rechte_uebertragung_medium (uebertragung_id, medium_id, abschrift)
    select v, x, app.medium_abschrift(x) from unnest(neu) x;
    update app.medium set mandanten = array_append(mandanten, p_an)
    where id = any (neu) and not p_an = any (mandanten);
    return v;
  end $$;

/**
 * Rechte einer Übertragung entziehen: alle noch aktiven Medien oder nur p_medien.
 * Legt den Hinweis an den Empfänger an und je Mandantenleiter (sonst Administrator) dort eine Aufgabe.
 */
create function app.rechte_entziehen(p_uebertragung uuid, p_medien uuid[], p_grund text) returns uuid
  language plpgsql volatile security definer set search_path = app, pg_temp
  as $$
  declare
    u app.rechte_uebertragung;
    e uuid;
    weg uuid[];
    titel text;
    an_name text;
    von_name text;
    zust uuid[];
  begin
    select * into u from app.rechte_uebertragung where id = p_uebertragung;
    if u.id is null or not app.darf_lesen(u.mandant_id) then
      raise exception 'Übertragung nicht gefunden' using errcode = 'P0002';
    end if;
    if not app.darf_schreiben(u.mandant_id) then
      raise exception 'Rechte entziehen darf nur, wer im Eigentümer-Mandanten schreiben darf' using errcode = '42501';
    end if;
    if coalesce(btrim(p_grund), '') = '' then
      raise exception 'Bitte einen Grund angeben';
    end if;
    select array_agg(medium_id) into weg from app.rechte_uebertragung_medium
    where uebertragung_id = u.id and entzug_id is null and (p_medien is null or medium_id = any (p_medien));
    if weg is null then
      raise exception 'Hier ist nichts mehr zu entziehen';
    end if;

    insert into app.rechte_entzug (uebertragung_id, mandant_id, an_mandant_id, grund)
    values (u.id, u.mandant_id, u.an_mandant_id, btrim(p_grund)) returning id into e;
    update app.rechte_uebertragung_medium set entzug_id = e where uebertragung_id = u.id and medium_id = any (weg);
    update app.medium set mandanten = array_remove(mandanten, u.an_mandant_id)
    where id = any (weg) and not app.medium_uebertragen_an(id, u.an_mandant_id);

    select string_agg('– ' || (um.abschrift ->> 'titel')
                      || coalesce(' (Art. ' || nullif(array_to_string(array(select jsonb_array_elements_text(um.abschrift -> 'artikelnummern')), ', '), '') || ')', ''),
                      E'\n' order by um.abschrift ->> 'titel')
      into titel from app.rechte_uebertragung_medium um where um.entzug_id = e;
    select name into an_name from app.mandant where id = u.an_mandant_id;
    select name into von_name from app.mandant where id = u.mandant_id;

    select array_agg(bm.benutzer_id) into zust from app.benutzer_mandant bm join app.benutzer b on b.id = bm.benutzer_id and b.aktiv
    where bm.mandant_id = u.an_mandant_id and bm.rolle = 'mandantenleiter';
    if zust is null then
      select array_agg(bm.benutzer_id) into zust from app.benutzer_mandant bm join app.benutzer b on b.id = bm.benutzer_id and b.aktiv
      where bm.mandant_id = u.an_mandant_id and bm.rolle = 'administrator';
    end if;
    insert into app.aktivitaet (mandant_id, typ, titel, beschreibung, datum, zustaendig_id, erstellt_von, rechte_entzug_id)
    select u.an_mandant_id, 'aufgabe',
           'Bildrechte entzogen: bitte Kunden informieren (' || cardinality(weg) || ' Medi' || case when cardinality(weg) = 1 then 'um' else 'en' end || ')',
           von_name || ' hat ' || an_name || ' die Bildrechte entzogen. Grund: ' || btrim(p_grund) || E'.\n\n' || titel
             || E'\n\nBitte informieren Sie alle Kunden, die diese Bilder von Ihnen bekommen haben: Sie dürfen sie nicht mehr verwenden'
             || ' und müssen sie aus allen Kanälen entfernen. Danach in Studio unter „Hinweise“ auf „Kunden informiert“ klicken.',
           current_date, z, app.aktueller_benutzer(), e
    from unnest(zust) z;
    return e;
  end $$;

/** Empfänger bestätigt: Kunden sind informiert. Erledigt die Aufgaben dazu. */
create function app.rechte_entzug_quittieren(p_entzug uuid, p_notiz text) returns void
  language plpgsql volatile security definer set search_path = app, pg_temp
  as $$
  declare an uuid;
  begin
    select an_mandant_id into an from app.rechte_entzug where id = p_entzug;
    if an is null or not app.darf_lesen(an) then
      raise exception 'Hinweis nicht gefunden' using errcode = 'P0002';
    end if;
    if not app.darf_schreiben(an) then
      raise exception 'Quittieren darf nur der Mandant, dem die Rechte entzogen wurden' using errcode = '42501';
    end if;
    update app.rechte_entzug set kunden_informiert_am = now(), kunden_informiert_von = app.aktueller_benutzer(),
                                 kunden_info_notiz = nullif(btrim(p_notiz), '')
    where id = p_entzug and kunden_informiert_am is null;
    if not found then
      raise exception 'Dieser Hinweis ist schon quittiert';
    end if;
    update app.aktivitaet set erledigt = true where rechte_entzug_id = p_entzug and not erledigt;
  end $$;

-- ---------------------------------------------------------------- NAV: entzogene Fotos als gelöscht melden

create or replace function app.api_fotos_geloescht(p_mandant uuid, p_seit timestamptz)
  returns table (id uuid, artikelnummern text[], geloescht_am timestamptz)
  language sql stable security definer set search_path = app, pg_temp
  as $$
    select g.id, g.artikelnummern, g.geloescht_am from app.medium_geloescht g
    where (g.mandant_id = p_mandant or p_mandant = any (g.mandanten)) and g.geloescht_am > p_seit
    union all
    select m.id, m.artikelnummern, max(e.entzogen_am) from app.rechte_entzug e
    join app.rechte_uebertragung_medium um on um.entzug_id = e.id
    join app.medium m on m.id = um.medium_id
    where e.an_mandant_id = p_mandant and e.entzogen_am > p_seit
      and m.mime_typ like 'image/%' and cardinality(m.artikelnummern) > 0
      and m.mandant_id <> p_mandant and not p_mandant = any (m.mandanten)
    group by m.id, m.artikelnummern
    order by 3
  $$;

-- ---------------------------------------------------------------- Row-Level-Security

alter table app.rechte_uebertragung enable row level security;
alter table app.rechte_uebertragung_medium enable row level security;
alter table app.rechte_entzug enable row level security;

-- Beide Seiten sehen die Übertragung und den Entzug; schreiben geht nur über die Funktionen.
create policy lesen on app.rechte_uebertragung for select
  using (app.darf_lesen(mandant_id) or app.darf_lesen(an_mandant_id));
create policy lesen on app.rechte_uebertragung_medium for select
  using (exists (select from app.rechte_uebertragung u where u.id = uebertragung_id));
create policy lesen on app.rechte_entzug for select
  using (app.darf_lesen(mandant_id) or app.darf_lesen(an_mandant_id));

grant select on app.rechte_uebertragung, app.rechte_uebertragung_medium, app.rechte_entzug to crm_app;

revoke all on function app.medium_uebertragen_an(uuid, uuid), app.medium_abschrift(uuid), app.medium_mandanten_pruefen(),
  app.rechte_uebertragen(uuid, uuid, uuid[], text[], boolean, text), app.rechte_entziehen(uuid, uuid[], text),
  app.rechte_entzug_quittieren(uuid, text) from public;
grant execute on function app.medium_uebertragen_an(uuid, uuid), app.medium_abschrift(uuid), app.medium_mandanten_pruefen(),
  app.rechte_uebertragen(uuid, uuid, uuid[], text[], boolean, text), app.rechte_entziehen(uuid, uuid[], text),
  app.rechte_entzug_quittieren(uuid, text) to crm_app;
