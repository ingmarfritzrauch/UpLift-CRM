-- Terminbuchung je Benutzer und E-Mail-Signatur (Ingmar, 17.12.2026): Wie mit Book my calendar bekommt jeder Benutzer eine
-- eigene Buchungsseite, aber direkt aus seinem Uplift-Kalender. Kunden wählen dort eine freie Zeit; der Termin landet sofort
-- als Kundentermin beim Benutzer, mit Person und Firma, wenn die E-Mail-Adresse schon im CRM steht. Den Link fügt jeder auf
-- Wunsch als Knopf „Termin vereinbaren“ in seine E-Mail-Signatur ein.
--
-- Beides gilt je Benutzer UND Mandant: Wer für zwei Gesellschaften arbeitet, hat zwei Signaturen und kann für jede eine
-- eigene Buchungsseite haben (der Termin entsteht in diesem Mandanten). Frei/belegt rechnet über alle Mandanten des Benutzers.
--
-- Öffentlich (ohne Anmeldung) sind nur: Name des Benutzers, Name des Mandanten, Titel/Einleitung/Ort der Seite und die
-- belegten Zeiten ohne Titel. Gebucht wird über app.buchung_anlegen, das Überschneidungen unter Sperre prüft.

alter table app.aktivitaet
  add column online_gebucht boolean not null default false,
  add check (not online_gebucht or typ = 'termin');

-- ---------------------------------------------------------------- Buchungsseite je Benutzer und Mandant

create table app.benutzer_buchung (
  benutzer_id   uuid not null references app.benutzer on delete cascade,
  mandant_id    uuid not null references app.mandant on delete cascade,
  aktiv         boolean not null default false,
  -- Teil der öffentlichen Adresse /buchen/<kennung>, z. B. „lena-moser“
  kennung       text not null unique check (kennung ~ '^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$'),
  titel         text not null default 'Termin vereinbaren' check (btrim(titel) <> '' and length(titel) <= 100),
  einleitung    text check (einleitung is null or length(einleitung) <= 1000),
  -- Wo der Termin stattfindet, z. B. „Telefon oder Microsoft Teams“; steht auf der Seite und im Termin
  ort           text check (ort is null or length(ort) <= 200),
  -- Wählbare Dauern in Minuten
  dauern        integer[] not null default '{30}'
                check (cardinality(dauern) between 1 and 5 and 10 <= all (dauern) and 240 >= all (dauern)),
  -- Startzeiten im Abstand von … Minuten
  raster_min    integer not null default 30 check (raster_min in (10, 15, 20, 30, 60)),
  -- Freie Zeit vor und nach jedem Termin
  puffer_min    integer not null default 0 check (puffer_min between 0 and 120),
  -- Frühestens … Stunden ab jetzt buchbar
  vorlauf_std   integer not null default 24 check (vorlauf_std between 0 and 720),
  -- Höchstens … Tage im Voraus
  tage_voraus   integer not null default 30 check (tage_voraus between 1 and 180),
  -- Höchstens so viele online gebuchte Termine je Tag (null = ohne Grenze)
  max_pro_tag   integer check (max_pro_tag is null or max_pro_tag between 1 and 20),
  -- Buchbare Zeiten je Wochentag (ISO 1 = Montag … 7 = Sonntag): {"1": [["09:00","12:00"],["13:00","17:00"]], …}
  arbeitszeiten jsonb not null default
    '{"1":[["09:00","12:00"],["13:00","17:00"]],"2":[["09:00","12:00"],["13:00","17:00"]],"3":[["09:00","12:00"],["13:00","17:00"]],"4":[["09:00","12:00"],["13:00","17:00"]],"5":[["09:00","12:00"]]}'
    check (jsonb_typeof(arbeitszeiten) = 'object'),
  erstellt_von  uuid references app.benutzer default app.aktueller_benutzer(),
  erstellt_am   timestamptz not null default now(),
  geaendert_von uuid references app.benutzer,
  geaendert_am  timestamptz,
  primary key (benutzer_id, mandant_id)
);

-- ---------------------------------------------------------------- E-Mail-Signatur je Benutzer und Mandant

create table app.benutzer_signatur (
  benutzer_id   uuid not null references app.benutzer on delete cascade,
  mandant_id    uuid not null references app.mandant on delete cascade,
  gruss         text check (gruss is null or length(gruss) <= 200),
  name          text check (name is null or length(name) <= 100),
  position      text check (position is null or length(position) <= 100),
  firma         text check (firma is null or length(firma) <= 200),
  adresse       text check (adresse is null or length(adresse) <= 300),
  telefon       text check (telefon is null or length(telefon) <= 50),
  mobil         text check (mobil is null or length(mobil) <= 50),
  email         text check (email is null or length(email) <= 200),
  web           text check (web is null or length(web) <= 200),
  zusatz        text check (zusatz is null or length(zusatz) <= 1000),
  -- Knopf zur Buchungsseite einfügen (nur wenn die Buchungsseite eingeschaltet ist)
  mit_buchung   boolean not null default true,
  buchung_text  text not null default 'Termin mit mir vereinbaren' check (btrim(buchung_text) <> '' and length(buchung_text) <= 60),
  farbe         text check (farbe is null or farbe ~ '^#[0-9a-fA-F]{6}$'),
  erstellt_von  uuid references app.benutzer default app.aktueller_benutzer(),
  erstellt_am   timestamptz not null default now(),
  geaendert_von uuid references app.benutzer,
  geaendert_am  timestamptz,
  primary key (benutzer_id, mandant_id)
);

-- Nur im eigenen Mandanten: Wer den Mandanten verlässt, verliert die Seite (Prüfung auch beim öffentlichen Abruf).
create function app.eigener_eintrag(p_benutzer uuid, p_mandant uuid) returns boolean
  language sql stable security definer set search_path = app, pg_temp
  as $$
    select p_benutzer = app.aktueller_benutzer()
       and exists (select from app.benutzer_mandant where benutzer_id = p_benutzer and mandant_id = p_mandant)
  $$;

create trigger benutzer_buchung_stempel before update on app.benutzer_buchung
  for each row execute function app.aenderung_stempeln();
create trigger benutzer_signatur_stempel before update on app.benutzer_signatur
  for each row execute function app.aenderung_stempeln();

alter table app.benutzer_buchung enable row level security;
alter table app.benutzer_signatur enable row level security;
-- Jeder pflegt nur seine eigene Seite und Signatur; Mandantenleiter sehen die Buchungsseiten ihres Mandanten.
create policy lesen on app.benutzer_buchung for select
  using (app.eigener_eintrag(benutzer_id, mandant_id) or app.darf_loeschen(mandant_id));
create policy anlegen on app.benutzer_buchung for insert with check (app.eigener_eintrag(benutzer_id, mandant_id));
create policy aendern on app.benutzer_buchung for update using (app.eigener_eintrag(benutzer_id, mandant_id))
  with check (app.eigener_eintrag(benutzer_id, mandant_id));
create policy loeschen on app.benutzer_buchung for delete using (app.eigener_eintrag(benutzer_id, mandant_id));
create policy eigen on app.benutzer_signatur for all
  using (app.eigener_eintrag(benutzer_id, mandant_id)) with check (app.eigener_eintrag(benutzer_id, mandant_id));
grant select, insert, update, delete on app.benutzer_buchung, app.benutzer_signatur to crm_app;

-- ---------------------------------------------------------------- Öffentlicher Abruf

/** Eingeschaltete Buchungsseite zu einer Kennung, nur solange der Benutzer aktiv ist und im Mandanten arbeitet. */
create function app.buchung_seite(p_kennung text)
  returns table (
    benutzer_id uuid, mandant_id uuid, kennung text, benutzer text, mandant text, farbe text, titel text, einleitung text,
    ort text, dauern integer[], raster_min integer, puffer_min integer, vorlauf_std integer, tage_voraus integer,
    max_pro_tag integer, arbeitszeiten jsonb)
  language sql stable security definer set search_path = app, pg_temp
  as $$
    select s.benutzer_id, s.mandant_id, s.kennung, b.name, m.name, m.farbe, s.titel, s.einleitung, s.ort, s.dauern,
           s.raster_min, s.puffer_min, s.vorlauf_std, s.tage_voraus, s.max_pro_tag, s.arbeitszeiten
    from app.benutzer_buchung s
    join app.benutzer b on b.id = s.benutzer_id and b.aktiv
    join app.mandant m on m.id = s.mandant_id
    where s.kennung = lower(p_kennung) and s.aktiv
      and exists (select from app.benutzer_mandant bm where bm.benutzer_id = s.benutzer_id and bm.mandant_id = s.mandant_id)
  $$;

/**
 * Belegte Zeiten des Benutzers (alle Mandanten, Termine und Telefonate, nicht erledigte; als Zuständiger oder Teilnehmer),
 * ohne Titel, Firma oder Mandant. beginn null = ganzer Tag belegt. online: am Tag gezählt für max_pro_tag.
 */
create function app.buchung_belegt(p_kennung text, p_von date, p_bis date)
  returns table (datum date, beginn time, dauer_min integer, online boolean)
  language sql stable security definer set search_path = app, pg_temp
  as $$
    select a.datum, a.beginn, a.dauer_min, a.online_gebucht and a.mandant_id = s.mandant_id
    from app.buchung_seite(p_kennung) s
    join app.aktivitaet a on (a.zustaendig_id = s.benutzer_id or s.benutzer_id = any (a.teilnehmer))
    where a.datum between p_von and p_bis
      and p_bis - p_von <= 190
      and a.typ in ('termin', 'telefonat')
      and not a.erledigt
  $$;

/**
 * Bucht einen Termin. Die Zeit muss der Server vorher gegen Arbeitszeiten, Vorlauf und Raster geprüft haben; hier wird unter
 * Sperre je Benutzer nur noch geprüft, dass sie (mit Puffer) frei ist und die Tagesgrenze nicht überschritten wird.
 * Ist die E-Mail-Adresse als Kontaktperson im Mandanten bekannt, hängt der Termin an Person und Firma.
 * Fehler: SQLSTATE UP409 = Zeit inzwischen belegt, P0002 = Seite unbekannt.
 */
create function app.buchung_anlegen(
  p_kennung text, p_datum date, p_beginn time, p_dauer integer,
  p_name text, p_email text, p_telefon text, p_firma text, p_nachricht text)
  returns table (id uuid, titel text, ort text, benutzer text, mandant text)
  language plpgsql security definer set search_path = app, pg_temp
  as $$
  declare
    s record;
    v_person uuid;
    v_firma uuid;
    v_id uuid;
    v_titel text;
    v_von timestamp := p_datum + p_beginn;
  begin
    select * into s from app.buchung_seite(p_kennung);
    if not found then raise exception 'Unbekannte Buchungsseite' using errcode = 'P0002'; end if;
    if p_dauer is null or not (p_dauer = any (s.dauern)) then raise exception 'Dauer nicht buchbar' using errcode = '22023'; end if;
    perform pg_advisory_xact_lock(hashtextextended('buchung:' || s.benutzer_id::text, 0));

    if exists (
      select from app.aktivitaet a
      where (a.zustaendig_id = s.benutzer_id or s.benutzer_id = any (a.teilnehmer))
        and a.datum = p_datum and a.typ in ('termin', 'telefonat') and not a.erledigt
        and (a.beginn is null
             or (a.datum + a.beginn) < v_von + make_interval(mins => p_dauer + s.puffer_min)
                and (a.datum + a.beginn + make_interval(mins => coalesce(a.dauer_min, 30) + s.puffer_min)) > v_von)
    ) then
      raise exception 'Diese Zeit ist inzwischen vergeben' using errcode = 'UP409';
    end if;
    if s.max_pro_tag is not null and (
      select count(*) from app.aktivitaet a
      where a.zustaendig_id = s.benutzer_id and a.mandant_id = s.mandant_id and a.datum = p_datum and a.online_gebucht and not a.erledigt
    ) >= s.max_pro_tag then
      raise exception 'An diesem Tag sind keine Termine mehr frei' using errcode = 'UP409';
    end if;

    select k.id, k.firma_id into v_person, v_firma
    from app.kontaktperson k
    where k.mandant_id = s.mandant_id and lower(k.email) = lower(p_email) and not k.ausgeschieden
    order by k.erstellt_am
    limit 1;

    v_titel := left(s.titel || ': ' || p_name || coalesce(' (' || nullif(btrim(p_firma), '') || ')', ''), 200);
    insert into app.aktivitaet (mandant_id, typ, terminart, titel, beschreibung, datum, beginn, dauer_min, ort,
                                zustaendig_id, person_id, firma_id, erstellt_von, online_gebucht)
    values (s.mandant_id, 'termin', 'kundentermin', v_titel,
            concat_ws(E'\n',
              'Online gebucht über die Buchungsseite.',
              'Name: ' || p_name,
              'E-Mail: ' || p_email,
              'Telefon: ' || nullif(btrim(p_telefon), ''),
              'Firma: ' || nullif(btrim(p_firma), ''),
              case when nullif(btrim(p_nachricht), '') is not null then E'\nNachricht:\n' || btrim(p_nachricht) end),
            p_datum, p_beginn, p_dauer, s.ort, s.benutzer_id, v_person, v_firma, null, true)
    returning app.aktivitaet.id into v_id;

    return query select v_id, v_titel, s.ort, s.benutzer, s.mandant;
  end $$;

revoke all on function app.eigener_eintrag(uuid, uuid), app.buchung_seite(text), app.buchung_belegt(text, date, date),
  app.buchung_anlegen(text, date, time, integer, text, text, text, text, text) from public;
grant execute on function app.eigener_eintrag(uuid, uuid), app.buchung_seite(text), app.buchung_belegt(text, date, date),
  app.buchung_anlegen(text, date, time, integer, text, text, text, text, text) to crm_app;
