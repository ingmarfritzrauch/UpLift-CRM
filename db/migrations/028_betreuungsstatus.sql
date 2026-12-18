-- Uplift CRM – SaInt, der Betreuungsstatus (Ingmar, 17.12.2026; Logik nach dem Vorbild der Aktivitätsmonitore in SuperOffice)
--   18.12.2026: heißt „SaInt“; die Regeln sehen und ändern nur Administratoren (Einstellungen › SaInt).
--
--   Jeder Mandant legt in den Einstellungen fest, ab wie vielen Aktivitäten in welchem Zeitraum eine Firma,
--   ein Projekt oder ein Verkauf als „gut betreut“, „mittel“ oder „vernachlässigt“ gilt – für Firmen je Kategorie
--   (z. B. Kunde, Lieferant), für Projekte je Projektart, für Verkäufe je Kategorie der Firma.
--   Eine Regel ohne Kategorie gilt für alle übrigen. Ohne passende Regel gibt es keinen Status.
--   Gezählt werden Aktivitäten der gewählten Arten, deren Datum im Zeitraum bis heute liegt
--   (wahlweise nur erledigte). Bei der Firma zählen auch Aktivitäten ihrer Verkäufe mit.
--   Abgeschlossene Projekte und verkaufte oder verlorene Verkäufe bekommen keinen Status.
--   Berechnet wird bei jedem Abruf, also immer aktuell; Listen lassen sich nach dem Status filtern.

create table app.betreuung_regel (
  id            uuid primary key default gen_random_uuid(),
  mandant_id    uuid not null references app.mandant,
  bereich       text not null check (bereich in ('firma', 'projekt', 'verkauf')),
  kategorie     text check (kategorie is null or (btrim(kategorie) <> '' and length(kategorie) <= 100)),
  zeitraum_tage integer not null default 90 check (zeitraum_tage between 7 and 730),
  gut_ab        integer not null check (gut_ab between 1 and 1000),
  mittel_ab     integer not null check (mittel_ab between 1 and 1000),
  typen         app.aktivitaet_typ[] not null default '{termin,telefonat}' check (cardinality(typen) > 0),
  nur_erledigte boolean not null default false,
  erstellt_von  uuid references app.benutzer default app.aktueller_benutzer(),
  erstellt_am   timestamptz not null default now(),
  geaendert_von uuid references app.benutzer,
  geaendert_am  timestamptz,
  check (gut_ab > mittel_ab)
);
create unique index betreuung_regel_idx on app.betreuung_regel (mandant_id, bereich, lower(coalesce(kategorie, '')));

create trigger betreuung_regel_stempel before update on app.betreuung_regel for each row execute function app.aenderung_stempeln();
create trigger betreuung_regel_protokoll after insert or update or delete on app.betreuung_regel
  for each row execute function app.protokollieren();

alter table app.betreuung_regel enable row level security;
create function app.ist_mandant_admin(p_mandant uuid) returns boolean
  language sql stable as $$ select coalesce(app.rolle_in(p_mandant) = 'administrator', false) $$;
create policy lesen on app.betreuung_regel for select using (app.ist_mandant_admin(mandant_id));
create policy anlegen on app.betreuung_regel for insert with check (app.ist_mandant_admin(mandant_id));
create policy aendern on app.betreuung_regel for update using (app.ist_mandant_admin(mandant_id));
create policy loeschen on app.betreuung_regel for delete using (app.ist_mandant_admin(mandant_id));

/** Passende Regel für den Status (für alle lesbar, die den Status sehen; die Regeln selbst sehen nur Administratoren). */
create function app.betreuung_regel_fuer(p_mandant uuid, p_bereich text, p_kategorie text) returns app.betreuung_regel
  language sql stable security definer set search_path = app, pg_temp
  as $$
    select g.* from app.betreuung_regel g
    where g.mandant_id = p_mandant and g.bereich = p_bereich
      and (g.kategorie is null or lower(g.kategorie) = lower(btrim(p_kategorie)))
      and app.darf_lesen(p_mandant)
    order by g.kategorie is null
    limit 1
  $$;
revoke all on function app.betreuung_regel_fuer(uuid, text, text) from public;
grant execute on function app.betreuung_regel_fuer(uuid, text, text) to crm_app;
grant select, insert, update, delete on app.betreuung_regel to crm_app;

-- Vorgabe für alle bestehenden Mandanten: je Bereich eine Regel für alle Kategorien.
insert into app.betreuung_regel (mandant_id, bereich, zeitraum_tage, gut_ab, mittel_ab)
select m.id, v.bereich, v.tage, v.gut, v.mittel
from app.mandant m
cross join (values ('firma', 90, 3, 1), ('projekt', 30, 3, 1), ('verkauf', 30, 2, 1)) v(bereich, tage, gut, mittel);

-- Neue Mandanten bekommen dieselbe Vorgabe.
create function app.betreuung_vorgabe() returns trigger
  language plpgsql security definer set search_path = app, pg_temp
  as $$
  begin
    insert into app.betreuung_regel (mandant_id, bereich, zeitraum_tage, gut_ab, mittel_ab, erstellt_von)
    select new.id, v.bereich, v.tage, v.gut, v.mittel, null
    from (values ('firma', 90, 3, 1), ('projekt', 30, 3, 1), ('verkauf', 30, 2, 1)) v(bereich, tage, gut, mittel);
    return new;
  end $$;
create trigger mandant_betreuung_vorgabe after insert on app.mandant for each row execute function app.betreuung_vorgabe();
revoke all on function app.betreuung_vorgabe() from public;

/**
 * Betreuungsstatus eines Datensatzes: {status: gut|mittel|vernachlaessigt, anzahl, tage, gut_ab, mittel_ab, kategorie, letzte}
 * oder null (keine Regel, abgeschlossen, nicht sichtbar). Läuft mit den Rechten des Aufrufers: gezählt wird, was er sieht.
 */
create function app.betreuung(p_bereich text, p_id uuid) returns jsonb
  language plpgsql stable set search_path = app, pg_temp
  as $$
  declare
    v_mandant uuid; v_kat text; v_offen boolean := true; r app.betreuung_regel; n integer; v_letzte date; v_status text;
  begin
    if p_bereich = 'firma' then
      select mandant_id, kategorie into v_mandant, v_kat from app.firma where id = p_id;
    elsif p_bereich = 'projekt' then
      select p.mandant_id, pa.name, p.status <> 'abgeschlossen' into v_mandant, v_kat, v_offen
      from app.projekt p left join app.projektart pa on pa.id = p.projektart_id where p.id = p_id;
    elsif p_bereich = 'verkauf' then
      select v.mandant_id, f.kategorie, v.phase not in ('verkauft', 'verloren') into v_mandant, v_kat, v_offen
      from app.verkauf v left join app.firma f on f.id = v.firma_id where v.id = p_id;
    else
      raise exception 'Unbekannter Bereich %', p_bereich;
    end if;
    if v_mandant is null or not v_offen then return null; end if;

    r := app.betreuung_regel_fuer(v_mandant, p_bereich, v_kat);
    if r.id is null then return null; end if;

    select count(*) filter (where a.datum >= current_date - r.zeitraum_tage and (not r.nur_erledigte or a.erledigt)),
           max(a.datum)
      into n, v_letzte
    from app.aktivitaet a
    where a.typ = any (r.typen) and a.datum <= current_date
      and case p_bereich
            when 'firma' then a.firma_id = p_id
                              or a.verkauf_id in (select v.id from app.verkauf v where v.firma_id = p_id)
            when 'projekt' then a.projekt_id = p_id
            else a.verkauf_id = p_id
          end;

    v_status := case when n >= r.gut_ab then 'gut' when n >= r.mittel_ab then 'mittel' else 'vernachlaessigt' end;
    return jsonb_build_object('status', v_status, 'anzahl', n, 'tage', r.zeitraum_tage, 'gut_ab', r.gut_ab,
                              'mittel_ab', r.mittel_ab, 'kategorie', r.kategorie, 'letzte', v_letzte);
  end $$;
grant execute on function app.betreuung(text, uuid) to crm_app;
