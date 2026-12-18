-- Uplift CRM – Budgetanteile je Mitarbeiter im Projekt.
--
-- Viele Mitarbeiter geben in einem Projekt Geld aus (Baumarkt, Kreditkarte, Auslage). Die Buchhaltung wird nicht ersetzt; Ziel ist ein
-- möglichst genauer Budgetüberblick mit möglichst wenig Aufwand:
--   Anteil      – die Projektleitung (oder das Marketing) gibt jedem Mitarbeiter einen Anteil am Projektbudget.
--   Ankündigung – ein Auftrag mit Budgetinhaber (inhaber_id). Das Marketing erfasst ihn für den Mitarbeiter, oder der Mitarbeiter
--                 selbst. Er zählt sofort als „verplant“, ob ein Beleg kommt oder nicht. „Beleg bis“ ist eine Woche nach dem Datum.
--   Ausgabe     – eine Rechnung mit Budgetinhaber: mit Kassenbon (Foto, Belegeingang) oder ohne Beleg erfasst. Zu einer Ankündigung
--                 erfasst, ersetzt sie diese (Kreditkarte/Auslage: Ankündigung abgeschlossen).
-- Jeder Mitarbeiter sieht seinen Stand je Projekt: Anteil, verplant, ausgegeben, frei.
-- Hinweise als Aufgabe im Tagebuch: einmal ab 80 % des Anteils, und eine Woche nach einer Ankündigung ohne Beleg.

alter table app.projekt_kosten
  add column inhaber_id  uuid references app.benutzer,
  add column ohne_beleg  boolean not null default false,   -- Ausgabe bewusst ohne Beleg erfasst
  add column erinnert_am timestamptz,                      -- Erinnerung „Beleg fehlt“ an den Budgetinhaber verschickt
  add check (typ <> 'plan' or inhaber_id is null);
create index projekt_kosten_inhaber_idx on app.projekt_kosten (inhaber_id, projekt_id) where inhaber_id is not null;

-- Bisherige Aufträge mit Ausführung gehören der ausführenden Person, ihre Rechnungen ebenso.
update app.projekt_kosten set inhaber_id = ausfuehrend_id where typ = 'auftrag' and ausfuehrend_id is not null;
update app.projekt_kosten r set inhaber_id = a.inhaber_id
from app.projekt_kosten a where r.auftrag_id = a.id and r.typ = 'rechnung' and a.inhaber_id is not null;
-- Schon überfällige Aufträge von vorher stehen unter Belege → „Beleg fehlt“; dafür keine nachträgliche Erinnerungswelle.
update app.projekt_kosten set erinnert_am = now() where typ = 'auftrag' and inhaber_id is not null and erwartet < current_date;

create table app.projekt_anteil (
  id            uuid primary key default gen_random_uuid(),
  mandant_id    uuid not null,
  projekt_id    uuid not null,
  benutzer_id   uuid not null references app.benutzer,
  betrag        numeric(12, 2) not null check (betrag >= 0),
  notiz         text,
  hinweis_am    timestamptz,                               -- Hinweis „80 % erreicht“ verschickt
  erstellt_von  uuid references app.benutzer default app.aktueller_benutzer(),
  erstellt_am   timestamptz not null default now(),
  geaendert_von uuid references app.benutzer,
  geaendert_am  timestamptz,
  unique (projekt_id, benutzer_id),
  foreign key (projekt_id, mandant_id) references app.projekt (id, mandant_id) on delete cascade
);

-- Budgetinhaber: Vorgabe aus Ausführung bzw. Auftrag; muss Benutzer des Mandanten sein. Ankündigungen: Beleg bis = Datum + 7 Tage.
create function app.kosten_inhaber() returns trigger
  language plpgsql security definer set search_path = app, pg_temp
  as $$
  begin
    if new.typ = 'auftrag' and new.inhaber_id is null and new.ausfuehrend_id is not null
       and (tg_op = 'INSERT' or new.ausfuehrend_id is distinct from old.ausfuehrend_id) then
      new.inhaber_id := new.ausfuehrend_id;
    end if;
    if new.typ = 'rechnung' and new.inhaber_id is null and new.auftrag_id is not null then
      select inhaber_id into new.inhaber_id from app.projekt_kosten where id = new.auftrag_id;
    end if;
    if new.inhaber_id is not null
       and (tg_op = 'INSERT' or new.inhaber_id is distinct from old.inhaber_id)
       and not exists (select from app.benutzer_mandant where benutzer_id = new.inhaber_id and mandant_id = new.mandant_id) then
      raise exception 'Der Budgetinhaber ist kein Benutzer dieses Mandanten';
    end if;
    if new.typ = 'auftrag' and new.inhaber_id is not null and new.erwartet is null then
      new.erwartet := new.datum + 7;
    end if;
    if new.typ <> 'rechnung' or new.beleg_id is not null then new.ohne_beleg := false; end if;
    return new;
  end $$;

create trigger kosten_inhaber before insert or update on app.projekt_kosten
  for each row execute function app.kosten_inhaber();

create function app.anteil_pruefen() returns trigger
  language plpgsql security definer set search_path = app, pg_temp
  as $$
  begin
    if not exists (select from app.benutzer_mandant where benutzer_id = new.benutzer_id and mandant_id = new.mandant_id) then
      raise exception 'Dieser Mitarbeiter ist kein Benutzer des Mandanten';
    end if;
    -- Anteil erhöht: der 80-%-Hinweis kann später wieder kommen.
    if tg_op = 'UPDATE' and new.betrag > old.betrag then new.hinweis_am := null; end if;
    return new;
  end $$;

create trigger anteil_pruefen before insert or update on app.projekt_anteil
  for each row execute function app.anteil_pruefen();
create trigger anteil_stempel before update on app.projekt_anteil
  for each row execute function app.aenderung_stempeln();
create trigger anteil_protokoll after insert or update or delete on app.projekt_anteil
  for each row execute function app.protokollieren();

-- ---------------------------------------------------------------- Stand je Mitarbeiter und Projekt

-- Verplant  = freigegebene Ankündigungen, noch nicht abgerechnet (abgeschlossen ohne Rechnung zählt mit dem Wert)
-- Beantragt = Ankündigungen über der Freigabegrenze, die noch auf die Projektleitung warten (zählen nicht)
-- Ausgegeben = Rechnungen/Ausgaben des Mitarbeiters (netto)
create view app.anteil_stand with (security_invoker = true) as
  with paare as (
    select projekt_id, mandant_id, benutzer_id from app.projekt_anteil
    union
    select projekt_id, mandant_id, inhaber_id from app.projekt_kosten where inhaber_id is not null
  ), k as (
    select k.projekt_id, k.inhaber_id, k.typ, k.status, k.betrag, k.erwartet, k.ohne_beleg,
           (select sum(r.betrag) from app.projekt_kosten r where r.auftrag_id = k.id) as abgerechnet
    from app.projekt_kosten k where k.inhaber_id is not null
  )
  select x.projekt_id, x.mandant_id, x.benutzer_id, a.id as anteil_id, a.betrag as anteil, a.notiz,
         coalesce(sum(k.betrag) filter (where k.typ = 'rechnung'), 0)::numeric(14, 2) as ausgegeben,
         coalesce(sum(greatest(k.betrag - coalesce(k.abgerechnet, 0), 0))
                    filter (where k.typ = 'auftrag'
                              and (k.status = 'freigegeben' or (k.status = 'abgeschlossen' and k.abgerechnet is null))), 0)::numeric(14, 2)
           as verplant,
         coalesce(sum(k.betrag) filter (where k.typ = 'auftrag' and k.status = 'beantragt'), 0)::numeric(14, 2) as beantragt,
         count(k.*) filter (where k.typ = 'auftrag' and k.status = 'freigegeben' and k.abgerechnet is null)::int as ankuendigungen_offen,
         count(k.*) filter (where k.typ = 'auftrag' and k.status = 'freigegeben' and k.abgerechnet is null
                              and k.erwartet < current_date)::int as belege_fehlen,
         count(k.*) filter (where k.typ = 'rechnung' and k.ohne_beleg)::int as ohne_beleg
  from paare x
  left join app.projekt_anteil a on a.projekt_id = x.projekt_id and a.benutzer_id = x.benutzer_id
  left join k on k.projekt_id = x.projekt_id and k.inhaber_id = x.benutzer_id
  group by x.projekt_id, x.mandant_id, x.benutzer_id, a.id;

-- ---------------------------------------------------------------- Hinweise als Aufgabe im Tagebuch

/** Einmal je Anteil: ab 80 % (ausgegeben + verplant) eine Aufgabe für den Mitarbeiter. */
create function app.anteil_hinweis() returns trigger
  language plpgsql security definer set search_path = app, pg_temp
  as $$
  declare
    r record;
  begin
    for r in
      select a.id, a.mandant_id, a.projekt_id, a.benutzer_id, a.betrag, p.name,
             coalesce((select sum(k.betrag) from app.projekt_kosten k
                       where k.projekt_id = a.projekt_id and k.inhaber_id = a.benutzer_id and k.typ = 'rechnung'), 0)
             + coalesce((select sum(greatest(k.betrag - coalesce((select sum(x.betrag) from app.projekt_kosten x where x.auftrag_id = k.id), 0), 0))
                         from app.projekt_kosten k
                         where k.projekt_id = a.projekt_id and k.inhaber_id = a.benutzer_id and k.typ = 'auftrag'
                           and (k.status = 'freigegeben'
                                or (k.status = 'abgeschlossen' and not exists (select from app.projekt_kosten x where x.auftrag_id = k.id)))), 0)
               as genutzt
      from app.projekt_anteil a join app.projekt p on p.id = a.projekt_id
      where a.projekt_id = new.projekt_id and a.benutzer_id = new.inhaber_id and a.hinweis_am is null and a.betrag > 0
    loop
      if r.genutzt >= r.betrag * 0.8 then
        insert into app.aktivitaet (mandant_id, projekt_id, typ, titel, beschreibung, datum, zustaendig_id, erstellt_von)
        values (r.mandant_id, r.projekt_id, 'aufgabe',
                'Budget „' || r.name || '“: ' || round(r.genutzt / r.betrag * 100) || ' % deines Anteils verbraucht',
                'Dein Anteil: ' || to_char(r.betrag, 'FM999G999G990D00') || ' €, verbraucht oder verplant: '
                  || to_char(r.genutzt, 'FM999G999G990D00') || ' €. Frei: ' || to_char(r.betrag - r.genutzt, 'FM999G999G990D00')
                  || ' €. Bei Bedarf mit der Projektleitung sprechen. Details unter „Mein Budget“.',
                current_date, r.benutzer_id, coalesce(app.aktueller_benutzer(), r.benutzer_id));
        update app.projekt_anteil set hinweis_am = now() where id = r.id;
      end if;
    end loop;
    return null;
  end $$;

create trigger anteil_hinweis after insert or update of betrag, status, inhaber_id on app.projekt_kosten
  for each row when (new.inhaber_id is not null) execute function app.anteil_hinweis();

/**
 * Erinnerungen „Beleg fehlt“: eine Woche nach einer Ankündigung (Beleg bis vorbei, Auslage oder Kreditkarte) ohne Rechnung bekommt der Budgetinhaber eine
 * Aufgabe, einmal je Ankündigung. Ohne Mandant für alle Mandanten (stündlicher Lauf der API), sonst nur für diesen.
 */
create function app.beleg_erinnerungen(p_mandant uuid default null) returns integer
  language plpgsql security definer set search_path = app, pg_temp
  as $$
  declare
    n integer := 0;
    r record;
  begin
    for r in
      select k.id, k.mandant_id, k.projekt_id, k.inhaber_id, k.auftragsnr, k.beschreibung, k.betrag, k.datum, p.name
      from app.projekt_kosten k join app.projekt p on p.id = k.projekt_id
      where k.typ = 'auftrag' and k.status = 'freigegeben' and k.inhaber_id is not null and k.erinnert_am is null
        and k.zahlweg in ('auslage', 'kreditkarte')  -- den Bon hat der Mitarbeiter; Rechnungen von Lieferanten: Belege → „Beleg fehlt“
        and k.erwartet < current_date and (p_mandant is null or k.mandant_id = p_mandant)
        and not exists (select from app.projekt_kosten x where x.auftrag_id = k.id)
        and exists (select from app.benutzer_mandant bm where bm.benutzer_id = k.inhaber_id and bm.mandant_id = k.mandant_id)
      for update of k skip locked
    loop
      insert into app.aktivitaet (mandant_id, projekt_id, typ, titel, beschreibung, datum, zustaendig_id, erstellt_von, auftrag_id)
      values (r.mandant_id, r.projekt_id, 'aufgabe', 'Beleg fehlt: ' || coalesce(r.beschreibung, r.auftragsnr) || ' (' || r.name || ')',
              'Angekündigt am ' || to_char(r.datum, 'DD.MM.YYYY') || ' über ' || to_char(r.betrag, 'FM999G999G990D00')
                || ' €. Bitte den Kassenbon unter „Mein Budget“ fotografieren oder die Ausgabe ohne Beleg erfassen. '
                || 'Ist nichts ausgegeben worden, die Ankündigung dort stornieren.',
              current_date, r.inhaber_id, r.inhaber_id, r.id);
      update app.projekt_kosten set erinnert_am = now() where id = r.id;
      n := n + 1;
    end loop;
    return n;
  end $$;

-- Erledigt sich die Ankündigung (Rechnung, abgeschlossen, storniert), ist auch die Erinnerung erledigt.
create function app.erinnerung_erledigen() returns trigger
  language plpgsql security definer set search_path = app, pg_temp
  as $$
  begin
    if new.typ = 'rechnung' and new.auftrag_id is not null then
      update app.aktivitaet set erledigt = true where auftrag_id = new.auftrag_id and not erledigt and titel like 'Beleg fehlt:%';
    elsif new.typ = 'auftrag' and new.status <> 'freigegeben' then
      update app.aktivitaet set erledigt = true where auftrag_id = new.id and not erledigt and titel like 'Beleg fehlt:%';
    end if;
    return null;
  end $$;

create trigger erinnerung_erledigen after insert or update of status, auftrag_id on app.projekt_kosten
  for each row execute function app.erinnerung_erledigen();

-- ---------------------------------------------------------------- Rechte

/** Mitarbeiter mit Anteil oder eigenen Kosten im Projekt: dürfen dort eigene Ausgaben erfassen, auch als Leser. */
create function app.hat_anteil(p_projekt uuid) returns boolean
  language sql stable security definer set search_path = app, pg_temp
  as $$
    select exists (select from app.projekt_anteil where projekt_id = p_projekt and benutzer_id = app.aktueller_benutzer())
        or exists (select from app.projekt_kosten where projekt_id = p_projekt and inhaber_id = app.aktueller_benutzer())
  $$;

alter table app.projekt_anteil enable row level security;

-- Sehen: alle Benutzer des Mandanten. Verteilen: Projektleitung, Mandantenleiter, Administratoren.
create policy lesen on app.projekt_anteil for select using (app.darf_lesen(mandant_id));
create policy anlegen on app.projekt_anteil for insert with check (app.darf_kosten_freigeben(projekt_id));
create policy aendern on app.projekt_anteil for update using (app.darf_kosten_freigeben(projekt_id));
create policy loeschen on app.projekt_anteil for delete using (app.darf_kosten_freigeben(projekt_id));

-- Eigene Ausgaben und Ankündigungen: auch Leser mit Anteil, aber nur für sich selbst und ohne Plan-Kosten.
create policy anlegen_eigene on app.projekt_kosten for insert
  with check (inhaber_id = app.aktueller_benutzer() and typ in ('rechnung', 'auftrag') and app.darf_lesen(mandant_id)
              and app.hat_anteil(projekt_id));
create policy aendern_eigene on app.projekt_kosten for update
  using (inhaber_id = app.aktueller_benutzer() and app.darf_lesen(mandant_id) and app.hat_anteil(projekt_id))
  with check (inhaber_id = app.aktueller_benutzer());
create policy loeschen_eigene on app.projekt_kosten for delete
  using (erstellt_von = app.aktueller_benutzer() and inhaber_id = app.aktueller_benutzer() and app.darf_lesen(mandant_id));

-- Kassenbons: wer einen Anteil hat, darf sie auch als Leser in den Belegeingang laden und zuordnen.
create function app.hat_anteil_im_mandant(p_mandant uuid) returns boolean
  language sql stable security definer set search_path = app, pg_temp
  as $$ select exists (select from app.projekt_anteil where mandant_id = p_mandant and benutzer_id = app.aktueller_benutzer()) $$;

create policy anlegen_eigene on app.beleg for insert
  with check (erstellt_von = app.aktueller_benutzer() and app.darf_lesen(mandant_id) and app.hat_anteil_im_mandant(mandant_id));
create policy aendern_eigene on app.beleg for update
  using (erstellt_von = app.aktueller_benutzer() and app.darf_lesen(mandant_id) and app.hat_anteil_im_mandant(mandant_id));

grant select, insert, update, delete on app.projekt_anteil to crm_app;
grant select on app.anteil_stand to crm_app;
revoke all on function app.kosten_inhaber(), app.anteil_pruefen(), app.anteil_hinweis(), app.beleg_erinnerungen(uuid),
  app.erinnerung_erledigen(), app.hat_anteil(uuid), app.hat_anteil_im_mandant(uuid) from public;
grant execute on function app.kosten_inhaber(), app.anteil_pruefen(), app.anteil_hinweis(), app.beleg_erinnerungen(uuid),
  app.erinnerung_erledigen(), app.hat_anteil(uuid), app.hat_anteil_im_mandant(uuid) to crm_app;
