-- E-Mail-Domains je Mandant: Wer sich anmeldet, startet im Mandanten, zu dem die Domain seiner E-Mail-Adresse gehört
-- (sofern er dort Mitglied ist; bei mehreren Treffern der mit der höchsten Rolle). Rechte gibt die Domain keine.
create table app.mandant_domain (
  mandant_id uuid not null references app.mandant on delete cascade,
  domain     text not null check (domain ~ '^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$'),
  primary key (mandant_id, domain)
);
create index mandant_domain_domain_idx on app.mandant_domain (domain);

alter table app.mandant_domain enable row level security;
create policy lesen on app.mandant_domain for select using (true);
grant select on app.mandant_domain to crm_app;

/** Mandant, in dem der Benutzer nach der Anmeldung startet (über die Domain seiner E-Mail-Adresse), sonst null. */
create function app.start_mandant(p_benutzer uuid) returns uuid
  language sql stable security definer set search_path = app, pg_temp
  as $$
    select bm.mandant_id from app.benutzer b
    join app.benutzer_mandant bm on bm.benutzer_id = b.id
    join app.mandant_domain d on d.mandant_id = bm.mandant_id and d.domain = lower(split_part(b.email, '@', 2))
    where b.id = p_benutzer order by bm.rolle desc limit 1
  $$;

/** Domains eines Mandanten ersetzen; nur Administratoren dieses Mandanten. */
create function app.mandant_domains_setzen(p_mandant uuid, p_domains text[]) returns void
  language plpgsql volatile security definer set search_path = app, pg_temp
  as $$
  begin
    if app.rolle_in(p_mandant) is distinct from 'administrator' then
      raise exception 'Domains festlegen dürfen nur Administratoren.' using errcode = '42501';
    end if;
    delete from app.mandant_domain where mandant_id = p_mandant;
    insert into app.mandant_domain (mandant_id, domain)
      select distinct p_mandant, lower(btrim(x)) from unnest(p_domains) x where btrim(x) <> '';
  end $$;

revoke all on function app.start_mandant, app.mandant_domains_setzen from public;
grant execute on function app.start_mandant, app.mandant_domains_setzen to crm_app;
