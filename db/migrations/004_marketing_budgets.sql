-- Uplift CRM – Marketing-Budgets.
-- Mandantenleiter vergeben je Jahr Marketing-Budgets (z. B. „Messen“, „Online“, „Print“).
-- Projekte werden einem Marketing-Budget zugeordnet; ihre Kosten zählen dann darauf:
--   Gesamtausgaben = Ist (Rechnungen) + offene freigegebene Aufträge aller zugeordneten Projekte
--   Prognose       = Gesamtausgaben + geplante Kosten
--   verfügbar      = Budget − Gesamtausgaben
-- Die Projektbudgets zeigen, wie viel des Marketing-Budgets schon an Projekte verteilt ist.

create table app.marketing_budget (
  id                uuid primary key default gen_random_uuid(),
  mandant_id        uuid not null references app.mandant,
  jahr              integer not null check (jahr between 2000 and 2100),
  name              text not null check (btrim(name) <> ''),
  betrag            numeric(12, 2) not null check (betrag >= 0),
  verantwortlich_id uuid references app.benutzer,
  notiz             text,
  erstellt_von      uuid references app.benutzer default app.aktueller_benutzer(),
  erstellt_am       timestamptz not null default now(),
  geaendert_von     uuid references app.benutzer,
  geaendert_am      timestamptz,
  unique (mandant_id, jahr, name),
  unique (id, mandant_id)
);
create index marketing_budget_jahr_idx on app.marketing_budget (mandant_id, jahr);

-- Ein Projekt kann einem Marketing-Budget desselben Mandanten zugeordnet sein.
alter table app.projekt add column marketing_budget_id uuid;
alter table app.projekt add foreign key (marketing_budget_id, mandant_id)
  references app.marketing_budget (id, mandant_id) on delete set null (marketing_budget_id);
create index projekt_marketing_budget_idx on app.projekt (marketing_budget_id);

create trigger marketing_budget_stempel before update on app.marketing_budget
  for each row execute function app.aenderung_stempeln();
create trigger marketing_budget_protokoll after insert or update or delete on app.marketing_budget
  for each row execute function app.protokollieren();

-- Je Marketing-Budget: vergeben, an Projekte verteilt, Ist, offene Aufträge, geplant.
create view app.marketing_stand with (security_invoker = true) as
  select b.id as budget_id, b.mandant_id, b.jahr, b.name, b.betrag as budget,
         coalesce(sum(p.budget), 0)::numeric(14, 2) as projektbudgets,
         coalesce(sum(s.ist), 0)::numeric(14, 2) as ist,
         coalesce(sum(s.offen), 0)::numeric(14, 2) as offen,
         coalesce(sum(s.geplant), 0)::numeric(14, 2) as geplant,
         count(p.id)::int as projekte
  from app.marketing_budget b
  left join app.projekt p on p.marketing_budget_id = b.id
  left join app.projekt_stand s on s.projekt_id = p.id
  group by b.id;

alter table app.marketing_budget enable row level security;

-- Sehen alle Benutzer des Mandanten; vergeben und ändern nur Mandantenleiter und Administratoren.
create policy lesen on app.marketing_budget for select using (app.darf_lesen(mandant_id));
create policy anlegen on app.marketing_budget for insert with check (app.darf_loeschen(mandant_id));
create policy aendern on app.marketing_budget for update using (app.darf_loeschen(mandant_id));
create policy loeschen on app.marketing_budget for delete using (app.darf_loeschen(mandant_id));

grant select, insert, update, delete on app.marketing_budget to crm_app;
grant select on app.marketing_stand to crm_app;
