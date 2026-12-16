-- Uplift CRM – Projekte mit Budget und Kosten (übernommen aus dem Prototyp, Reiter „Kosten & Budget“).
--
-- Kosten eines Projekts gibt es in drei Arten:
--   rechnung – eingegangene Rechnung, zählt als Ist-Kosten (Nettobetrag)
--   auftrag  – freigegebener Auftrag für künftige Kosten. Solange er „freigegeben“ ist, zählt
--              der noch nicht abgerechnete Rest (Auftragswert − Rechnungen zu diesem Auftrag)
--              als offen. „abgeschlossen“ und „storniert“ zählen nicht mehr.
--   plan     – geplante Kosten ohne Auftrag (Schätzung, z. B. Reisen)
-- Prognose = Ist + offene Aufträge + geplant; frei = Budget − Prognose.
--
-- Rechte wie bei Firmen: lesen alle Benutzer des Mandanten, anlegen und ändern wer schreiben
-- darf, löschen Mandantenleiter und Administratoren.

create type app.projekt_status as enum ('planung', 'laufend', 'abgeschlossen');
create type app.kosten_typ as enum ('rechnung', 'auftrag', 'plan');
create type app.auftrag_status as enum ('freigegeben', 'abgeschlossen', 'storniert');

-- Projektart: bestimmt Phasen und ob Kosten ausgewertet werden. Gilt für alle Mandanten.
create table app.projektart (
  id       uuid primary key default gen_random_uuid(),
  name     text not null unique check (btrim(name) <> ''),
  phasen   text[] not null default '{}',
  kosten   boolean not null default true,
  reihe    integer not null default 0
);

create table app.projekt (
  id                uuid primary key default gen_random_uuid(),
  mandant_id        uuid not null references app.mandant,
  name              text not null check (btrim(name) <> ''),
  projektart_id     uuid references app.projektart,
  phase             text,
  status            app.projekt_status not null default 'planung',
  start             date,
  ende              date,
  verantwortlich_id uuid references app.benutzer,
  budget            numeric(12, 2) check (budget >= 0),
  notiz             text,
  erstellt_von      uuid references app.benutzer default app.aktueller_benutzer(),
  erstellt_am       timestamptz not null default now(),
  geaendert_von     uuid references app.benutzer,
  geaendert_am      timestamptz,
  check (ende is null or start is null or ende >= start),
  unique (id, mandant_id)
);
create index projekt_mandant_idx on app.projekt (mandant_id, name);

create table app.projekt_kosten (
  id             uuid primary key default gen_random_uuid(),
  mandant_id     uuid not null,
  projekt_id     uuid not null,
  typ            app.kosten_typ not null,
  datum          date not null default current_date,
  beschreibung   text,
  kostenart      text,
  betrag         numeric(12, 2) not null check (betrag > 0),       -- netto
  mwst_satz      numeric(5, 2) check (mwst_satz between 0 and 100),
  brutto         numeric(12, 2) check (brutto >= 0),
  lieferant_id   uuid references app.firma on delete set null,
  lieferant_name text,
  rechnungsnr    text,
  faellig        date,
  auftrag_id     uuid,                                              -- nur Rechnung: zu welchem Auftrag
  erwartet       date,                                              -- Auftrag/Plan: wann die Rechnung erwartet wird
  status         app.auftrag_status,                                -- nur Auftrag
  datei_name     text,
  erstellt_von   uuid references app.benutzer default app.aktueller_benutzer(),
  erstellt_am    timestamptz not null default now(),
  geaendert_von  uuid references app.benutzer,
  geaendert_am   timestamptz,
  unique (id, projekt_id),
  -- Kosten gehören immer zum Mandanten ihres Projekts.
  foreign key (projekt_id, mandant_id) references app.projekt (id, mandant_id) on delete cascade,
  -- Eine Rechnung kann nur einen Auftrag desselben Projekts abrechnen.
  foreign key (auftrag_id, projekt_id) references app.projekt_kosten (id, projekt_id) on delete set null (auftrag_id),
  check (typ = 'rechnung' or (auftrag_id is null and rechnungsnr is null and faellig is null)),
  check ((typ = 'auftrag') = (status is not null))
);
create index projekt_kosten_projekt_idx on app.projekt_kosten (projekt_id, typ, datum);
create index projekt_kosten_auftrag_idx on app.projekt_kosten (auftrag_id);

-- Rechnungen dürfen nur auf Aufträge zeigen; ein Auftrag mit Rechnungen bleibt ein Auftrag.
create function app.projekt_kosten_pruefen() returns trigger
  language plpgsql security definer set search_path = app, pg_temp
  as $$
  begin
    if new.auftrag_id is not null
       and not exists (select from app.projekt_kosten where id = new.auftrag_id and typ = 'auftrag') then
      raise exception 'Eine Rechnung kann nur einem freigegebenen Auftrag zugeordnet werden';
    end if;
    if tg_op = 'UPDATE' and (new.typ <> old.typ or new.projekt_id <> old.projekt_id)
       and exists (select from app.projekt_kosten where auftrag_id = new.id) then
      raise exception 'Zu diesem Auftrag sind schon Rechnungen erfasst';
    end if;
    if new.lieferant_id is not null and not app.firma_sichtbar(new.lieferant_id) then
      raise exception 'Lieferant nicht gefunden';
    end if;
    return new;
  end $$;

create trigger projekt_kosten_pruefen before insert or update on app.projekt_kosten
  for each row execute function app.projekt_kosten_pruefen();
create trigger projekt_stempel before update on app.projekt
  for each row execute function app.aenderung_stempeln();
create trigger projekt_kosten_stempel before update on app.projekt_kosten
  for each row execute function app.aenderung_stempeln();
create trigger projekt_protokoll after insert or update or delete on app.projekt
  for each row execute function app.protokollieren();
create trigger projekt_kosten_protokoll after insert or update or delete on app.projekt_kosten
  for each row execute function app.protokollieren();

-- ---------------------------------------------------------------- Auswertung je Projekt

-- security_invoker: es gilt die Row-Level-Security des aufrufenden Benutzers.
create view app.projekt_stand with (security_invoker = true) as
  select p.id as projekt_id, p.mandant_id, p.budget,
         coalesce(sum(k.betrag) filter (where k.typ = 'rechnung'), 0)::numeric(14, 2) as ist,
         coalesce(sum(greatest(k.betrag - coalesce(abg.summe, 0), 0))
                    filter (where k.typ = 'auftrag' and k.status = 'freigegeben'), 0)::numeric(14, 2) as offen,
         coalesce(sum(k.betrag) filter (where k.typ = 'plan'), 0)::numeric(14, 2) as geplant,
         count(*) filter (where k.typ = 'rechnung')::int as rechnungen,
         count(*) filter (where k.typ = 'auftrag' and k.status = 'freigegeben')::int as auftraege_offen
  from app.projekt p
  left join app.projekt_kosten k on k.projekt_id = p.id
  left join lateral (select sum(r.betrag) as summe from app.projekt_kosten r
                     where r.auftrag_id = k.id and k.typ = 'auftrag') abg on true
  group by p.id;

-- ---------------------------------------------------------------- Row-Level-Security

alter table app.projektart     enable row level security;
alter table app.projekt        enable row level security;
alter table app.projekt_kosten enable row level security;

create policy lesen on app.projektart for select using (app.aktueller_benutzer() is not null);

create policy lesen on app.projekt for select using (app.darf_lesen(mandant_id));
create policy anlegen on app.projekt for insert with check (app.darf_schreiben(mandant_id));
create policy aendern on app.projekt for update using (app.darf_schreiben(mandant_id));
create policy loeschen on app.projekt for delete using (app.darf_loeschen(mandant_id));

create policy lesen on app.projekt_kosten for select using (app.darf_lesen(mandant_id));
create policy anlegen on app.projekt_kosten for insert with check (app.darf_schreiben(mandant_id));
create policy aendern on app.projekt_kosten for update using (app.darf_schreiben(mandant_id));
create policy loeschen on app.projekt_kosten for delete
  using (app.darf_loeschen(mandant_id) or (erstellt_von = app.aktueller_benutzer() and app.darf_schreiben(mandant_id)));

grant select on app.projektart, app.projekt_stand to crm_app;
grant select, insert, update, delete on app.projekt, app.projekt_kosten to crm_app;
revoke all on function app.projekt_kosten_pruefen() from public;
grant execute on function app.projekt_kosten_pruefen() to crm_app;

-- Projektarten wie im Prototyp.
insert into app.projektart (name, phasen, kosten, reihe) values
  ('Messe', '{Idee,Planung,Anmeldung,Vorbereitung,Durchführung,Nachbereitung}', true, 1),
  ('Marketingkampagne', '{Idee,Konzept,Freigabe,Umsetzung,Auswertung}', true, 2),
  ('Produktentwicklung', '{Idee,Rezeptur,Muster,Verkostung,Markteinführung}', true, 3),
  ('Listung', '{Anbahnung,Angebot,Verhandlung,Listung}', false, 4);
