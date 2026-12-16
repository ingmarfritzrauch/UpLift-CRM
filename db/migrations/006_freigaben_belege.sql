-- Uplift CRM – Kostenfreigaben, Belegeingang und Auswertung für die Budget-Seite (aus dem Prototyp).
--
-- Freigabe von Aufträgen
--   Jeder Mandant hat eine Freigabegrenze (Standard 500 € netto). Aufträge bis zur Grenze sind sofort
--   freigegeben. Darüber werden sie beantragt; freigeben oder ablehnen darf die Projektleitung
--   (verantwortlich im Projekt) sowie Mandantenleiter und Administratoren. Für jeden Antrag bekommt
--   die Projektleitung eine Aufgabe im Tagebuch.
--   Beantragt und abgelehnt zählen nicht im Budget. Ein abgeschlossener Auftrag ohne Rechnung zählt
--   weiter mit seinem Auftragswert (es kam keine Rechnung, die Leistung wurde aber erbracht).
--
-- Belegeingang
--   Hochgeladene Rechnungen (PDF oder Bild, höchstens 10 MB) liegen in app.beleg, bis sie einem
--   Projekt zugeordnet werden. Beim Zuordnen entsteht eine Rechnung (projekt_kosten.beleg_id).
--   Fehlende Belege: freigegebene Aufträge, deren „Beleg bis“-Datum vorbei ist, ohne Rechnung.

-- ---------------------------------------------------------------- Freigabegrenze und Auftragsdaten

alter table app.mandant add column freigabegrenze numeric(12, 2) not null default 500 check (freigabegrenze >= 0);

create sequence app.auftragsnr_seq start 1001;

alter table app.projekt_kosten
  add column auftragsnr      text unique,
  add column zahlweg         text check (zahlweg in ('rechnung', 'kreditkarte', 'auslage')),
  add column ausfuehrend_id  uuid references app.benutzer,
  add column entschieden_von uuid references app.benutzer,
  add column entschieden_am  timestamptz,
  add column beleg_id        uuid,
  add check (typ = 'auftrag' or (auftragsnr is null and zahlweg is null and ausfuehrend_id is null and entschieden_von is null)),
  add check (typ = 'rechnung' or beleg_id is null);

update app.projekt_kosten set auftragsnr = 'A-' || nextval('app.auftragsnr_seq'), zahlweg = 'rechnung'
where typ = 'auftrag';

-- Aufgaben im Tagebuch können auf einen Auftrag zeigen (Freigabe-Antrag); mit dem Auftrag verschwindet die Aufgabe.
alter table app.aktivitaet add column auftrag_id uuid references app.projekt_kosten on delete cascade;

/** Darf der angemeldete Benutzer Aufträge dieses Projekts freigeben? */
create function app.darf_kosten_freigeben(p_projekt uuid) returns boolean
  language sql stable security definer set search_path = app, pg_temp
  as $$
    select coalesce(app.darf_loeschen(p.mandant_id)
                    or (p.verantwortlich_id = app.aktueller_benutzer() and app.darf_schreiben(p.mandant_id)), false)
    from app.projekt p where p.id = p_projekt
  $$;

/** Mandantenleiter und Administratoren ändern die Freigabegrenze ihres Mandanten. */
create function app.freigabegrenze_setzen(p_mandant uuid, p_grenze numeric) returns numeric
  language plpgsql security definer set search_path = app, pg_temp
  as $$
  begin
    if not app.darf_loeschen(p_mandant) then
      raise exception 'Die Freigabegrenze ändern nur Mandantenleiter und Administratoren' using errcode = '42501';
    end if;
    update app.mandant set freigabegrenze = p_grenze where id = p_mandant;
    return p_grenze;
  end $$;

-- Status, Freigabe und Auftragsnummer eines Auftrags; Rechnungen nur zu freigegebenen Aufträgen.
-- Ohne angemeldeten Benutzer (Migrationen, Beispieldaten) gelten die Freigaberegeln nicht.
create function app.auftrag_freigabe() returns trigger
  language plpgsql security definer set search_path = app, pg_temp
  as $$
  declare
    grenze numeric;
    frei   boolean;
    ich    uuid := app.aktueller_benutzer();
  begin
    if new.typ = 'rechnung' and new.auftrag_id is not null
       and (tg_op = 'INSERT' or new.auftrag_id is distinct from old.auftrag_id)
       and exists (select from app.projekt_kosten where id = new.auftrag_id and status in ('beantragt', 'abgelehnt')) then
      raise exception 'Rechnungen gehören nur zu freigegebenen Aufträgen';
    end if;
    if new.typ <> 'auftrag' then return new; end if;

    if tg_op = 'UPDATE' and old.auftragsnr is not null then
      new.auftragsnr := old.auftragsnr;
    elsif new.auftragsnr is null then
      new.auftragsnr := 'A-' || nextval('app.auftragsnr_seq');
    end if;
    new.zahlweg := coalesce(new.zahlweg, 'rechnung');
    if ich is null then return new; end if;

    select m.freigabegrenze into grenze from app.mandant m where m.id = new.mandant_id;
    frei := app.darf_kosten_freigeben(new.projekt_id);

    if tg_op = 'INSERT' then
      new.entschieden_von := null;
      new.entschieden_am := null;
      if new.status is null then
        new.status := case when new.betrag <= grenze or frei then 'freigegeben' else 'beantragt' end;
      end if;
      if new.status = 'abgelehnt' then
        raise exception 'Ein neuer Auftrag kann nicht abgelehnt sein';
      end if;
      if new.status <> 'beantragt' and new.betrag > grenze then
        if not frei then
          raise exception 'Aufträge über % € netto gibt die Projektleitung frei', to_char(grenze, 'FM999G999G990') using errcode = '42501';
        end if;
        new.entschieden_von := ich;
        new.entschieden_am := now();
      end if;
      return new;
    end if;

    -- UPDATE: wer entschieden hat, setzt nur die Datenbank.
    new.entschieden_von := old.entschieden_von;
    new.entschieden_am := old.entschieden_am;
    if new.status is distinct from old.status then
      if old.status = 'beantragt' and new.status in ('freigegeben', 'abgelehnt') then
        if not frei then
          raise exception 'Freigeben oder ablehnen darf nur die Projektleitung' using errcode = '42501';
        end if;
        new.entschieden_von := ich;
        new.entschieden_am := now();
      elsif old.status = 'beantragt' and new.status = 'storniert' then
        null; -- Antrag zurückgezogen
      elsif old.status = 'abgelehnt' or new.status in ('beantragt', 'abgelehnt') then
        raise exception 'Dieser Statuswechsel ist nicht möglich';
      end if;
    end if;
    if new.status = 'freigegeben' and new.betrag > old.betrag and new.betrag > grenze and not frei then
      raise exception 'Einen Auftrag über % € netto zu erhöhen, muss die Projektleitung freigeben', to_char(grenze, 'FM999G999G990')
        using errcode = '42501';
    end if;
    return new;
  end $$;

create trigger auftrag_freigabe before insert or update on app.projekt_kosten
  for each row execute function app.auftrag_freigabe();

-- Aufgabe für die Projektleitung bei jedem Antrag; nach der Entscheidung ist sie erledigt.
create function app.auftrag_aufgabe() returns trigger
  language plpgsql security definer set search_path = app, pg_temp
  as $$
  declare
    pl uuid;
    pname text;
  begin
    if new.typ <> 'auftrag' then return null; end if;
    if new.status = 'beantragt' and (tg_op = 'INSERT' or old.status is distinct from 'beantragt') then
      select verantwortlich_id, name into pl, pname from app.projekt where id = new.projekt_id;
      if pl is not null and exists (select from app.benutzer_mandant where benutzer_id = pl and mandant_id = new.mandant_id) then
        insert into app.aktivitaet (mandant_id, typ, titel, beschreibung, datum, zustaendig_id, erstellt_von, auftrag_id)
        values (new.mandant_id, 'aufgabe', 'Auftrag ' || new.auftragsnr || ' freigeben: ' || coalesce(new.beschreibung, 'ohne Beschreibung'),
                'Projekt „' || pname || '“, ' || to_char(new.betrag, 'FM999G999G990D00') || ' € netto'
                  || coalesce(', ' || coalesce((select name from app.firma where id = new.lieferant_id), new.lieferant_name), '')
                  || '. Im Projekt unter „Kosten & Budget“ freigeben oder ablehnen.',
                current_date, pl, coalesce(app.aktueller_benutzer(), new.erstellt_von), new.id);
      end if;
    elsif tg_op = 'UPDATE' and old.status = 'beantragt' and new.status <> 'beantragt' then
      update app.aktivitaet set erledigt = true where auftrag_id = new.id and not erledigt;
    end if;
    return null;
  end $$;

create trigger auftrag_aufgabe after insert or update of status on app.projekt_kosten
  for each row execute function app.auftrag_aufgabe();

-- ---------------------------------------------------------------- Belegeingang

create table app.beleg (
  id             uuid primary key default gen_random_uuid(),
  mandant_id     uuid not null references app.mandant,
  datei_name     text not null check (btrim(datei_name) <> '' and length(datei_name) <= 200),
  mime_typ       text not null check (mime_typ in ('application/pdf', 'image/jpeg', 'image/png', 'image/webp')),
  groesse        integer not null check (groesse between 1 and 10485760),
  sha256         text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  inhalt         bytea not null,
  verworfen      boolean not null default false,
  -- Angaben zur Rechnung, vor dem Zuordnen von Hand ergänzt
  lieferant_id   uuid references app.firma on delete set null,
  lieferant_name text,
  rechnungsnr    text,
  datum          date,
  netto          numeric(12, 2) check (netto > 0),
  mwst_satz      numeric(5, 2) check (mwst_satz between 0 and 100),
  brutto         numeric(12, 2) check (brutto >= 0),
  projekt_id     uuid,
  auftrag_id     uuid references app.projekt_kosten on delete set null,
  notiz          text,
  erstellt_von   uuid references app.benutzer default app.aktueller_benutzer(),
  erstellt_am    timestamptz not null default now(),
  geaendert_von  uuid references app.benutzer,
  geaendert_am   timestamptz,
  unique (id, mandant_id),
  unique (mandant_id, sha256),
  foreign key (projekt_id, mandant_id) references app.projekt (id, mandant_id) on delete set null (projekt_id)
);
create index beleg_mandant_idx on app.beleg (mandant_id, erstellt_am desc);

alter table app.projekt_kosten
  add foreign key (beleg_id, mandant_id) references app.beleg (id, mandant_id) on delete set null (beleg_id);
create unique index projekt_kosten_beleg_uq on app.projekt_kosten (beleg_id) where beleg_id is not null;

create trigger beleg_stempel before update on app.beleg
  for each row execute function app.aenderung_stempeln();

-- ---------------------------------------------------------------- Auswertung je Projekt

create or replace view app.projekt_stand with (security_invoker = true) as
  select p.id as projekt_id, p.mandant_id, p.budget,
         coalesce(sum(k.betrag) filter (where k.typ = 'rechnung'), 0)::numeric(14, 2) as ist,
         coalesce(sum(greatest(k.betrag - coalesce(abg.summe, 0), 0))
                    filter (where k.typ = 'auftrag'
                              and (k.status = 'freigegeben' or (k.status = 'abgeschlossen' and abg.summe is null))), 0)::numeric(14, 2)
           as offen,
         coalesce(sum(k.betrag) filter (where k.typ = 'plan'), 0)::numeric(14, 2) as geplant,
         count(*) filter (where k.typ = 'rechnung')::int as rechnungen,
         count(*) filter (where k.typ = 'auftrag' and k.status = 'freigegeben')::int as auftraege_offen,
         count(*) filter (where k.typ = 'auftrag' and k.status = 'beantragt')::int as auftraege_beantragt,
         coalesce(sum(k.betrag) filter (where k.typ = 'auftrag' and k.status = 'beantragt'), 0)::numeric(14, 2) as beantragt,
         count(*) filter (where k.typ = 'auftrag' and k.status = 'freigegeben' and k.erwartet < current_date
                            and abg.summe is null)::int as belege_fehlen
  from app.projekt p
  left join app.projekt_kosten k on k.projekt_id = p.id
  left join lateral (select sum(r.betrag) as summe from app.projekt_kosten r
                     where r.auftrag_id = k.id and k.typ = 'auftrag') abg on true
  group by p.id;

-- ---------------------------------------------------------------- Row-Level-Security

alter table app.beleg enable row level security;

create policy lesen on app.beleg for select using (app.darf_lesen(mandant_id));
create policy anlegen on app.beleg for insert with check (app.darf_schreiben(mandant_id));
create policy aendern on app.beleg for update using (app.darf_schreiben(mandant_id));
create policy loeschen on app.beleg for delete
  using (app.darf_loeschen(mandant_id) or (erstellt_von = app.aktueller_benutzer() and app.darf_schreiben(mandant_id)));

grant select, insert, update, delete on app.beleg to crm_app;
grant usage on sequence app.auftragsnr_seq to crm_app;
revoke all on function app.darf_kosten_freigeben(uuid), app.freigabegrenze_setzen(uuid, numeric),
  app.auftrag_freigabe(), app.auftrag_aufgabe() from public;
grant execute on function app.darf_kosten_freigeben(uuid), app.freigabegrenze_setzen(uuid, numeric),
  app.auftrag_freigabe(), app.auftrag_aufgabe() to crm_app;
