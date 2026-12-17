-- Uplift CRM – Verkäufe und Anfragen (übernommen aus dem Prototyp)
--
--   Verkauf: Verkaufschance mit Stufe (wie im Prototyp), Fortschritt in %, Abschluss bis, Betrag oder
--   Angebotspositionen, Firma, Kontaktperson, Kundenkonto (ERP) und Projekt. Die Stufen „verkauft“ und
--   „verloren“ schließen den Verkauf ab; „verloren“ braucht eine Grund-Kategorie.
--   Anfrage: Anliegen eines Kunden (Bestellung, Reklamation, Muster, Information) mit Status, Priorität,
--   Verlauf (Nachrichten) und optional einem Verkauf.
--   Aktivitäten lassen sich mit einem Verkauf und einer Anfrage verbinden und erscheinen dort.
--   Dateien aus Anfragen werden nie Studio-Medien (oft Reklamationen); Medien können zu einem Verkauf gehören.
--   Alle Verknüpfungen bleiben im selben Mandanten. Rechte wie bei Projekten.

alter table app.kundenkonto add constraint kundenkonto_id_mandant_key unique (id, mandant_id);

create table app.verkauf (
  id                uuid primary key default gen_random_uuid(),
  mandant_id        uuid not null references app.mandant,
  titel             text not null check (btrim(titel) <> '' and length(titel) <= 200),
  firma_id          uuid,
  person_id         uuid,
  kundenkonto_id    uuid,
  projekt_id        uuid,
  phase             text not null default 'Anfangsphase' check (phase in ('Anfangsphase', 'Ausarbeitungsphase', 'Angebotsphase',
                      'Bemusterungsphase', 'Verhandlungsphase', 'mündliche Zusage', 'schriftliche Zusage', 'verkauft', 'verloren')),
  wahrscheinlichkeit integer check (wahrscheinlichkeit between 0 and 100),
  abschluss_bis     date,
  betrag            numeric(12, 2) check (betrag >= 0),
  besitzer_id       uuid references app.benutzer default app.aktueller_benutzer(),
  verlust_kategorie text check (verlust_kategorie in ('Preis', 'Qualität', 'Exklusivität', 'Anforderung')),
  verlust_grund     text,
  notiz             text,
  abgeschlossen_am  timestamptz,
  erstellt_von      uuid references app.benutzer default app.aktueller_benutzer(),
  erstellt_am       timestamptz not null default now(),
  geaendert_von     uuid references app.benutzer,
  geaendert_am      timestamptz,
  check (phase <> 'verloren' or verlust_kategorie is not null),
  unique (id, mandant_id),
  foreign key (firma_id, mandant_id) references app.firma (id, mandant_id) on delete set null (firma_id),
  foreign key (person_id, mandant_id) references app.kontaktperson (id, mandant_id) on delete set null (person_id),
  foreign key (kundenkonto_id, mandant_id) references app.kundenkonto (id, mandant_id) on delete set null (kundenkonto_id),
  foreign key (projekt_id, mandant_id) references app.projekt (id, mandant_id) on delete set null (projekt_id)
);
create index verkauf_mandant_idx on app.verkauf (mandant_id, abschluss_bis);
create index verkauf_firma_idx on app.verkauf (firma_id) where firma_id is not null;
create index verkauf_projekt_idx on app.verkauf (projekt_id) where projekt_id is not null;

-- Angebotspositionen (einfache Liste; die Summe ersetzt den Betrag, sobald es Positionen gibt)
create table app.verkauf_position (
  id          uuid primary key default gen_random_uuid(),
  mandant_id  uuid not null,
  verkauf_id  uuid not null,
  reihe       integer not null default 0,
  artikel     text not null check (btrim(artikel) <> '' and length(artikel) <= 300),
  menge       numeric(12, 3) not null default 1 check (menge >= 0),
  preis       numeric(12, 2) not null default 0 check (preis >= 0),
  foreign key (verkauf_id, mandant_id) references app.verkauf (id, mandant_id) on delete cascade
);
create index verkauf_position_idx on app.verkauf_position (verkauf_id, reihe);

create table app.anfrage (
  id          uuid primary key default gen_random_uuid(),
  mandant_id  uuid not null references app.mandant,
  betreff     text not null check (btrim(betreff) <> '' and length(betreff) <= 200),
  firma_id    uuid,
  person_id   uuid,
  verkauf_id  uuid,
  kategorie   text not null default 'Information' check (kategorie in ('Bestellung', 'Reklamation', 'Muster', 'Information')),
  prioritaet  text not null default 'Normal' check (prioritaet in ('Hoch', 'Normal', 'Niedrig')),
  status      text not null default 'Neu' check (status in ('Neu', 'In Bearbeitung', 'Wartet', 'Erledigt')),
  eingang     date not null default current_date,
  anliegen    text,
  erstellt_von  uuid references app.benutzer default app.aktueller_benutzer(),
  erstellt_am   timestamptz not null default now(),
  geaendert_von uuid references app.benutzer,
  geaendert_am  timestamptz,
  unique (id, mandant_id),
  foreign key (firma_id, mandant_id) references app.firma (id, mandant_id) on delete set null (firma_id),
  foreign key (person_id, mandant_id) references app.kontaktperson (id, mandant_id) on delete set null (person_id),
  foreign key (verkauf_id, mandant_id) references app.verkauf (id, mandant_id) on delete set null (verkauf_id)
);
create index anfrage_mandant_idx on app.anfrage (mandant_id, eingang desc);
create index anfrage_firma_idx on app.anfrage (firma_id) where firma_id is not null;
create index anfrage_verkauf_idx on app.anfrage (verkauf_id) where verkauf_id is not null;

-- Verlauf einer Anfrage: Nachrichten vom Kunden und an den Kunden
create table app.anfrage_nachricht (
  id          uuid primary key default gen_random_uuid(),
  mandant_id  uuid not null,
  anfrage_id  uuid not null,
  von         text not null check (von in ('kunde', 'wir')),
  text        text not null check (btrim(text) <> ''),
  datum       date not null default current_date,
  erstellt_von uuid references app.benutzer default app.aktueller_benutzer(),
  erstellt_am  timestamptz not null default now(),
  foreign key (anfrage_id, mandant_id) references app.anfrage (id, mandant_id) on delete cascade
);
create index anfrage_nachricht_idx on app.anfrage_nachricht (anfrage_id, erstellt_am);

-- ---------------------------------------------------------------- Verknüpfungen

alter table app.aktivitaet
  add column verkauf_id uuid,
  add column anfrage_id uuid,
  add foreign key (verkauf_id, mandant_id) references app.verkauf (id, mandant_id) on delete set null (verkauf_id),
  add foreign key (anfrage_id, mandant_id) references app.anfrage (id, mandant_id) on delete set null (anfrage_id);
create index aktivitaet_verkauf_idx on app.aktivitaet (verkauf_id) where verkauf_id is not null;
create index aktivitaet_anfrage_idx on app.aktivitaet (anfrage_id) where anfrage_id is not null;

alter table app.medium
  add column verkauf_id uuid,
  add foreign key (verkauf_id, mandant_id) references app.verkauf (id, mandant_id) on delete set null (verkauf_id);
create index medium_verkauf_idx on app.medium (verkauf_id) where verkauf_id is not null;

-- ---------------------------------------------------------------- Abschluss stempeln

create function app.verkauf_pruefen() returns trigger
  language plpgsql set search_path = app, pg_temp
  as $$
  begin
    if new.phase in ('verkauft', 'verloren') then
      if tg_op = 'INSERT' or old.phase not in ('verkauft', 'verloren') then new.abgeschlossen_am := now(); end if;
    else
      new.abgeschlossen_am := null;
    end if;
    if new.phase <> 'verloren' then
      new.verlust_kategorie := null;
      new.verlust_grund := null;
    end if;
    if new.phase = 'verkauft' then new.wahrscheinlichkeit := 100;
    elsif new.phase = 'verloren' then new.wahrscheinlichkeit := 0;
    end if;
    -- Firma aus der Person ergänzen
    if new.person_id is not null and new.firma_id is null then
      select firma_id into new.firma_id from app.kontaktperson where id = new.person_id;
    end if;
    return new;
  end $$;

create trigger verkauf_pruefen before insert or update on app.verkauf for each row execute function app.verkauf_pruefen();
create trigger verkauf_stempel before update on app.verkauf for each row execute function app.aenderung_stempeln();
create trigger verkauf_protokoll after insert or update or delete on app.verkauf for each row execute function app.protokollieren();
create trigger verkauf_position_protokoll after insert or update or delete on app.verkauf_position for each row execute function app.protokollieren();
create trigger anfrage_stempel before update on app.anfrage for each row execute function app.aenderung_stempeln();
create trigger anfrage_protokoll after insert or update or delete on app.anfrage for each row execute function app.protokollieren();
create trigger anfrage_nachricht_protokoll after insert or update or delete on app.anfrage_nachricht for each row execute function app.protokollieren();

-- ---------------------------------------------------------------- Row-Level-Security

alter table app.verkauf           enable row level security;
alter table app.verkauf_position  enable row level security;
alter table app.anfrage           enable row level security;
alter table app.anfrage_nachricht enable row level security;

create policy lesen on app.verkauf for select using (app.darf_lesen(mandant_id));
create policy anlegen on app.verkauf for insert with check (app.darf_schreiben(mandant_id));
create policy aendern on app.verkauf for update using (app.darf_schreiben(mandant_id));
create policy loeschen on app.verkauf for delete using (app.darf_loeschen(mandant_id));

create policy lesen on app.verkauf_position for select using (app.darf_lesen(mandant_id));
create policy anlegen on app.verkauf_position for insert with check (app.darf_schreiben(mandant_id));
create policy aendern on app.verkauf_position for update using (app.darf_schreiben(mandant_id));
create policy loeschen on app.verkauf_position for delete using (app.darf_schreiben(mandant_id));

create policy lesen on app.anfrage for select using (app.darf_lesen(mandant_id));
create policy anlegen on app.anfrage for insert with check (app.darf_schreiben(mandant_id));
create policy aendern on app.anfrage for update using (app.darf_schreiben(mandant_id));
create policy loeschen on app.anfrage for delete using (app.darf_loeschen(mandant_id));

create policy lesen on app.anfrage_nachricht for select using (app.darf_lesen(mandant_id));
create policy anlegen on app.anfrage_nachricht for insert with check (app.darf_schreiben(mandant_id));
create policy loeschen on app.anfrage_nachricht for delete using (app.darf_loeschen(mandant_id));

grant select, insert, update, delete on app.verkauf, app.verkauf_position, app.anfrage, app.anfrage_nachricht to crm_app;
revoke all on function app.verkauf_pruefen() from public;
grant execute on function app.verkauf_pruefen() to crm_app;
