-- Uplift CRM – Fußzeile für Briefe und Angebote je Mandant.
--
-- Jeder Mandant pflegt unter Einstellungen › Briefbogen seine Pflichtangaben (Handelsregister, Geschäftsführung,
-- Steuernummer, USt-IdNr.), bis zu zwei Bankverbindungen, einen freien Zusatz und Siegel/Zertifikate als Bilder.
-- Das Angebots-PDF druckt daraus auf jeder Seite eine Fußzeile; die Siegel stehen rechts, alle gleich groß
-- (jedes Bild wird in ein gleich großes Feld eingepasst).
-- Fakturieren in einem Mandanten mehrere Gesellschaften (z. B. AR und R&S), gibt es je Gesellschaft eine eigene Fußzeile
-- (gesellschaft wie am Kundenkonto); gesellschaft = '' ist der Standard des Mandanten. Das Angebot nimmt die Fußzeile
-- der Gesellschaft seines Kundenkontos, sonst den Standard. Die Siegel gelten für alle Gesellschaften des Mandanten.
-- Lesen dürfen alle mit Rolle im Mandanten, ändern Mandantenleiter und Administratoren.

create table app.briefbogen (
  mandant_id    uuid not null references app.mandant on delete cascade,
  gesellschaft  text not null default '' check (length(gesellschaft) <= 20),
  gf_titel      text,
  gf            text,
  hr            text,
  steuernr      text,
  ustid         text,
  bank          text,
  bic           text,
  iban          text,
  bank2         text,
  bic2          text,
  iban2         text,
  zusatz        text,
  geaendert_von uuid references app.benutzer default app.aktueller_benutzer(),
  geaendert_am  timestamptz not null default now(),
  primary key (mandant_id, gesellschaft)
);

create table app.briefbogen_siegel (
  id          uuid primary key default gen_random_uuid(),
  mandant_id  uuid not null references app.mandant on delete cascade,
  reihe       int not null default 0,
  mime        text not null check (mime in ('image/png', 'image/jpeg', 'image/webp')),
  inhalt      bytea not null check (octet_length(inhalt) <= 1048576),
  erstellt_am timestamptz not null default now()
);
create index on app.briefbogen_siegel (mandant_id, reihe);

alter table app.briefbogen enable row level security;
alter table app.briefbogen_siegel enable row level security;

create policy lesen on app.briefbogen for select using (app.darf_lesen(mandant_id));
create policy anlegen on app.briefbogen for insert with check (app.darf_loeschen(mandant_id));
create policy aendern on app.briefbogen for update using (app.darf_loeschen(mandant_id));

create policy lesen on app.briefbogen_siegel for select using (app.darf_lesen(mandant_id));
create policy anlegen on app.briefbogen_siegel for insert with check (app.darf_loeschen(mandant_id));
create policy aendern on app.briefbogen_siegel for update using (app.darf_loeschen(mandant_id));
create policy loeschen on app.briefbogen_siegel for delete using (app.darf_loeschen(mandant_id));

create policy loeschen on app.briefbogen for delete using (app.darf_loeschen(mandant_id));

grant select, insert, update, delete on app.briefbogen to crm_app;
grant select, insert, update, delete on app.briefbogen_siegel to crm_app;
