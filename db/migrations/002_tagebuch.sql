-- Uplift CRM – Tagebuch: Termine, Telefonate, Aufgaben und Notizen.
-- Eine Aktivität gehört dem Mandanten, in dem sie angelegt wurde. Sie darf auf eine Firma
-- oder Person zeigen, die für diesen Benutzer sichtbar ist – auch auf eine freigegebene
-- Firma eines anderen Mandanten (eigene Aktivitäten zu freigegebenen Firmen gehören dem Empfänger).

create type app.aktivitaet_typ as enum ('termin', 'telefonat', 'aufgabe', 'notiz');

create table app.aktivitaet (
  id            uuid primary key default gen_random_uuid(),
  mandant_id    uuid not null references app.mandant,
  typ           app.aktivitaet_typ not null,
  titel         text not null check (btrim(titel) <> ''),
  beschreibung  text,
  datum         date not null,
  beginn        time,
  dauer_min     integer check (dauer_min between 1 and 1440),
  ort           text,
  erledigt      boolean not null default false,
  erledigt_am   timestamptz,
  zustaendig_id uuid not null references app.benutzer default app.aktueller_benutzer(),
  teilnehmer    uuid[] not null default '{}',
  firma_id      uuid references app.firma on delete set null,
  person_id     uuid references app.kontaktperson on delete set null,
  erstellt_von  uuid references app.benutzer default app.aktueller_benutzer(),
  erstellt_am   timestamptz not null default now(),
  geaendert_von uuid references app.benutzer,
  geaendert_am  timestamptz,
  check (beginn is not null or dauer_min is null)
);
create index aktivitaet_mandant_datum_idx on app.aktivitaet (mandant_id, datum);
create index aktivitaet_zustaendig_idx on app.aktivitaet (zustaendig_id, datum);
create index aktivitaet_teilnehmer_idx on app.aktivitaet using gin (teilnehmer);
create index aktivitaet_firma_idx on app.aktivitaet (firma_id);
create index aktivitaet_person_idx on app.aktivitaet (person_id);

-- ---------------------------------------------------------------- Hilfsfunktionen

create function app.firma_sichtbar(p_id uuid) returns boolean
  language sql stable security definer set search_path = app, pg_temp
  as $$
    select exists (select from app.firma f where f.id = p_id
                   and (app.darf_lesen(f.mandant_id) or app.freigabe_recht('firma', f.id) is not null))
  $$;

create function app.person_sichtbar(p_id uuid) returns boolean
  language sql stable security definer set search_path = app, pg_temp
  as $$
    select exists (select from app.kontaktperson p where p.id = p_id
                   and (app.darf_lesen(p.mandant_id) or app.freigabe_recht('kontaktperson', p.id, p.firma_id) is not null))
  $$;

-- Firma und Person müssen sichtbar sein, und die Person muss zur Firma gehören.
create function app.verknuepfung_ok(p_firma uuid, p_person uuid) returns boolean
  language sql stable security definer set search_path = app, pg_temp
  as $$
    select (p_firma is null or app.firma_sichtbar(p_firma))
       and (p_person is null or (app.person_sichtbar(p_person)
            and (p_firma is null or exists (select from app.kontaktperson where id = p_person and firma_id = p_firma))))
  $$;

create function app.ist_beteiligt(p_zustaendig uuid, p_teilnehmer uuid[]) returns boolean
  language sql stable
  as $$ select app.aktueller_benutzer() = p_zustaendig or app.aktueller_benutzer() = any (p_teilnehmer) $$;

-- Vor dem Speichern: Firma aus der Person ergänzen, Zuständigen und Teilnehmer prüfen, Erledigt-Zeitpunkt setzen.
create function app.aktivitaet_pruefen() returns trigger
  language plpgsql security definer set search_path = app, pg_temp
  as $$
  begin
    if new.person_id is not null and new.firma_id is null then
      select firma_id into new.firma_id from app.kontaktperson where id = new.person_id;
    end if;
    if not exists (select from app.benutzer_mandant bm join app.benutzer b on b.id = bm.benutzer_id and b.aktiv
                   where bm.benutzer_id = new.zustaendig_id and bm.mandant_id = new.mandant_id) then
      raise exception 'Der Zuständige muss im Mandanten der Aktivität arbeiten';
    end if;
    new.teilnehmer := array(select distinct x from unnest(new.teilnehmer) x where x <> new.zustaendig_id);
    if exists (select from unnest(new.teilnehmer) x where not exists (select from app.benutzer b where b.id = x and b.aktiv)) then
      raise exception 'Unbekannter Teilnehmer';
    end if;
    if new.erledigt and (tg_op = 'INSERT' or not old.erledigt) then
      new.erledigt_am := now();
    elsif not new.erledigt then
      new.erledigt_am := null;
    end if;
    return new;
  end $$;

create trigger aktivitaet_pruefen before insert or update on app.aktivitaet
  for each row execute function app.aktivitaet_pruefen();
create trigger aktivitaet_stempel before update on app.aktivitaet
  for each row execute function app.aenderung_stempeln();
create trigger aktivitaet_protokoll after insert or update or delete on app.aktivitaet
  for each row execute function app.protokollieren();

-- ---------------------------------------------------------------- Row-Level-Security

alter table app.aktivitaet enable row level security;

-- Sichtbar im eigenen Mandanten sowie für Zuständige und Teilnehmer.
create policy lesen on app.aktivitaet for select
  using (app.darf_lesen(mandant_id) or app.ist_beteiligt(zustaendig_id, teilnehmer));
create policy anlegen on app.aktivitaet for insert
  with check (app.darf_schreiben(mandant_id) and app.verknuepfung_ok(firma_id, person_id));
-- Ändern darf, wer im Mandanten schreiben darf, sowie der Zuständige (z. B. eine Aufgabe erledigen).
create policy aendern on app.aktivitaet for update
  using (app.darf_schreiben(mandant_id) or zustaendig_id = app.aktueller_benutzer())
  with check ((app.darf_schreiben(mandant_id) or zustaendig_id = app.aktueller_benutzer())
              and app.verknuepfung_ok(firma_id, person_id));
create policy loeschen on app.aktivitaet for delete
  using (app.darf_loeschen(mandant_id)
         or (erstellt_von = app.aktueller_benutzer() and app.darf_schreiben(mandant_id)));

grant select, insert, update, delete on app.aktivitaet to crm_app;

-- ---------------------------------------------------------------- Belegung für die Gruppenansicht

-- Zeigt für die Gruppenansicht, wann Benutzer belegt sind, auch in Mandanten, die der
-- aktuelle Benutzer nicht sehen darf. Liefert nur Zeitpunkt, Dauer und Mandantenkürzel
-- der Einträge, die er nicht ohnehin sehen darf – keinen Titel, keine Firma.
create function app.belegung(p_benutzer uuid[], p_von date, p_bis date)
  returns table (benutzer_id uuid, datum date, beginn time, dauer_min integer, mandant_kurz text)
  language sql stable security definer set search_path = app, pg_temp
  as $$
    select b, a.datum, a.beginn, a.dauer_min, m.kurz
    from app.aktivitaet a
    join app.mandant m on m.id = a.mandant_id
    cross join lateral unnest(array[a.zustaendig_id] || a.teilnehmer) b
    where app.aktueller_benutzer() is not null
      and b = any (p_benutzer)
      and a.datum between p_von and p_bis
      and p_bis - p_von <= 62
      and a.typ in ('termin', 'telefonat')
      and not a.erledigt
      and not (app.darf_lesen(a.mandant_id) or app.ist_beteiligt(a.zustaendig_id, a.teilnehmer))
  $$;

revoke all on function app.firma_sichtbar(uuid), app.person_sichtbar(uuid), app.verknuepfung_ok(uuid, uuid),
  app.ist_beteiligt(uuid, uuid[]), app.aktivitaet_pruefen(), app.belegung(uuid[], date, date) from public;
grant execute on function app.firma_sichtbar(uuid), app.person_sichtbar(uuid), app.verknuepfung_ok(uuid, uuid),
  app.ist_beteiligt(uuid, uuid[]), app.aktivitaet_pruefen(), app.belegung(uuid[], date, date) to crm_app;
