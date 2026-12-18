-- Uplift CRM – Rechnungen und Bestellbestätigungen per Mail weiterleiten.
--
-- Je Mandant ein Postfach (z. B. belege@firma.de) im Microsoft-365-Tenant des Mandanten. Uplift liest es über Microsoft Graph
-- (dieselbe App-Registrierung wie für SharePoint, Berechtigung Mail.ReadWrite nur für dieses Postfach).
-- Mitarbeiter leiten Rechnungen oder Bestellbestätigungen dorthin weiter. Uplift erkennt den Mitarbeiter am Absender, legt die
-- Anhänge in den Belegeingang und schlägt per KI das Projekt vor. Ist es unklar, fragt Uplift über die Glocke nach; der Mitarbeiter
-- antwortet in eigenen Worten („Deko für den Messestand Köln“), die KI schlägt daraufhin ein Projekt vor. Gebucht wird erst, wenn der
-- Mitarbeiter bestätigt (Absender lassen sich fälschen):
--   Rechnung          → Ausgabe auf seinen Budgetanteil (wie ein Kassenbon), Beleg dem Projekt zugeordnet
--   Bestellbestätigung → Ankündigung (verplant), bis die Rechnung kommt
-- Mails von unbekannten Absendern sehen Mandantenleiter und Administratoren unter Belege.

create table app.mandant_maileingang (
  mandant_id    uuid primary key references app.mandant on delete cascade,
  postfach      text not null check (postfach ~* '^[^@\s]+@[^@\s]+\.[a-z]{2,}$' and length(postfach) <= 200),
  aktiv         boolean not null default true,
  abgerufen_am  timestamptz,
  fehler        text,
  geaendert_von uuid references app.benutzer default app.aktueller_benutzer(),
  geaendert_am  timestamptz not null default now()
);

create table app.mail_eingang (
  id            uuid primary key default gen_random_uuid(),
  mandant_id    uuid not null references app.mandant,
  benutzer_id   uuid references app.benutzer,            -- erkannter Mitarbeiter (Absender); null = unbekannter Absender
  absender      text not null check (length(absender) <= 300),
  betreff       text check (length(betreff) <= 500),
  text          text check (length(text) <= 8000),        -- Mailtext gekürzt, für die KI und zur Ansicht
  empfangen_am  timestamptz not null default now(),
  mail_id       text check (length(mail_id) <= 500),      -- ID bei Microsoft Graph, damit keine Mail doppelt kommt
  beleg_id      uuid,
  anhaenge      integer not null default 0,
  -- Vorschlag der KI bzw. Angaben des Mitarbeiters
  art           text check (art in ('rechnung', 'bestellung')),
  haendler      text check (length(haendler) <= 200),
  datum         date,
  brutto        numeric(12, 2) check (brutto >= 0),
  mwst_satz     numeric(5, 2) check (mwst_satz between 0 and 100),
  beschreibung  text check (length(beschreibung) <= 500),
  projekt_id    uuid,
  begruendung   text check (length(begruendung) <= 500),
  frage         text check (length(frage) <= 500),        -- Rückfrage an den Mitarbeiter (Glocke)
  antwort       text check (length(antwort) <= 1000),
  status        text not null default 'frage' check (status in ('frage', 'vorschlag', 'erledigt', 'verworfen', 'unbekannt')),
  kosten_id     uuid references app.projekt_kosten on delete set null,
  erledigt_am   timestamptz,
  erstellt_am   timestamptz not null default now(),
  unique (mandant_id, mail_id),
  foreign key (beleg_id, mandant_id) references app.beleg (id, mandant_id) on delete set null (beleg_id),
  foreign key (projekt_id, mandant_id) references app.projekt (id, mandant_id) on delete set null (projekt_id),
  check ((status = 'unbekannt') = (benutzer_id is null))
);
create index mail_eingang_benutzer_idx on app.mail_eingang (benutzer_id, status);
create index mail_eingang_mandant_idx on app.mail_eingang (mandant_id, erstellt_am desc);

/** Für den Abruf ohne angemeldeten Benutzer: alle aktiven Postfächer mit dem Tenant aus der SharePoint-Einstellung. */
create function app.maileingang_postfaecher() returns table (mandant_id uuid, postfach text, tenant_id text)
  language sql stable security definer set search_path = app, pg_temp
  as $$ select e.mandant_id, e.postfach, s.tenant_id from app.mandant_maileingang e
        join app.mandant_sharepoint s on s.mandant_id = e.mandant_id where e.aktiv $$;

create function app.maileingang_stand(p_mandant uuid, p_fehler text) returns void
  language sql security definer set search_path = app, pg_temp
  as $$ update app.mandant_maileingang set abgerufen_am = now(), fehler = p_fehler where mandant_id = p_mandant $$;

/** Benutzer zum Absender, nur wenn er im Mandanten eine Rolle hat. */
create function app.mail_absender(p_mandant uuid, p_email text) returns uuid
  language sql stable security definer set search_path = app, pg_temp
  as $$ select b.id from app.benutzer b join app.benutzer_mandant bm on bm.benutzer_id = b.id and bm.mandant_id = p_mandant
        where lower(b.email) = lower(p_email) and b.aktiv $$;

/** Schon verarbeitet? */
create function app.mail_bekannt(p_mandant uuid, p_mail_id text) returns boolean
  language sql stable security definer set search_path = app, pg_temp
  as $$ select exists (select from app.mail_eingang where mandant_id = p_mandant and mail_id = p_mail_id) $$;

/** Mail eines unbekannten Absenders vermerken (ohne Anhänge; die bleiben im Postfach). */
create function app.mail_unbekannt(p_mandant uuid, p_absender text, p_betreff text, p_text text, p_mail_id text, p_anhaenge integer)
  returns uuid
  language sql security definer set search_path = app, pg_temp
  as $$ insert into app.mail_eingang (mandant_id, absender, betreff, text, mail_id, anhaenge, status)
        values (p_mandant, left(p_absender, 300), left(p_betreff, 500), left(p_text, 8000), p_mail_id, p_anhaenge, 'unbekannt')
        on conflict (mandant_id, mail_id) do nothing returning id $$;

alter table app.mandant_maileingang enable row level security;
alter table app.mail_eingang enable row level security;

create policy lesen on app.mandant_maileingang for select using (app.darf_lesen(mandant_id));
create policy anlegen on app.mandant_maileingang for insert with check (app.darf_loeschen(mandant_id));
create policy aendern on app.mandant_maileingang for update using (app.darf_loeschen(mandant_id));
create policy loeschen on app.mandant_maileingang for delete using (app.darf_loeschen(mandant_id));

-- Eigene Mails sieht und bearbeitet der Mitarbeiter; Mandantenleiter und Administratoren sehen alle des Mandanten.
create policy lesen on app.mail_eingang for select
  using ((benutzer_id = app.aktueller_benutzer() and app.darf_lesen(mandant_id)) or app.darf_loeschen(mandant_id));
create policy anlegen on app.mail_eingang for insert
  with check (benutzer_id = app.aktueller_benutzer() and app.darf_lesen(mandant_id));
create policy aendern on app.mail_eingang for update
  using ((benutzer_id = app.aktueller_benutzer() and app.darf_lesen(mandant_id)) or app.darf_loeschen(mandant_id));
create policy loeschen on app.mail_eingang for delete using (app.darf_loeschen(mandant_id));

grant select, insert, update, delete on app.mandant_maileingang, app.mail_eingang to crm_app;
revoke all on function app.maileingang_postfaecher(), app.maileingang_stand(uuid, text), app.mail_absender(uuid, text),
  app.mail_bekannt(uuid, text), app.mail_unbekannt(uuid, text, text, text, text, integer) from public;
grant execute on function app.maileingang_postfaecher(), app.maileingang_stand(uuid, text), app.mail_absender(uuid, text),
  app.mail_bekannt(uuid, text), app.mail_unbekannt(uuid, text, text, text, text, integer) to crm_app;
