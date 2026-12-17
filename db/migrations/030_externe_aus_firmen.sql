-- Uplift CRM – Externe aus vorhandenen Firmen und Personen einladen (Ingmar, 17.12.2026)
--   Erster Weg beim Einladen: Firma und Kontaktperson aus dem CRM wählen. Das Portal-Konto merkt sich, zu welcher
--   Firma und Person es gehört; Name, Firma und E-Mail kommen aus der Person. Neu erfassen bleibt der zweite Weg.
--   Firma und Person müssen zum Mandanten des Kontos gehören.

alter table app.extern_konto
  add column firma_id  uuid,
  add column person_id uuid,
  add foreign key (firma_id, mandant_id) references app.firma (id, mandant_id) on delete set null (firma_id),
  add foreign key (person_id, mandant_id) references app.kontaktperson (id, mandant_id) on delete set null (person_id);
create unique index extern_konto_person_idx on app.extern_konto (person_id) where person_id is not null;

grant select (firma_id, person_id), insert (firma_id, person_id), update (firma_id, person_id) on app.extern_konto to crm_app;
