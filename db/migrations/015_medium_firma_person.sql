-- Studio-Medien auch mit Firma und Kontaktperson verbinden
--
--   Beim Hochladen in der Firma oder bei einer Kontaktperson gibt es wie im Projekt die Checkbox
--   „In Studio übernehmen“ (dort standardmäßig aus). Mit Haken werden Bilder, Videos und PDFs Medien in
--   Studio und sind mit der Firma bzw. der Person (und deren Firma) verbunden.
--   Firma bzw. Person liegen immer im selben Mandanten wie das Medium.

alter table app.kontaktperson add constraint kontaktperson_id_mandant_key unique (id, mandant_id);

alter table app.medium
  add column firma_id  uuid,
  add column person_id uuid,
  add foreign key (firma_id, mandant_id) references app.firma (id, mandant_id) on delete set null (firma_id),
  add foreign key (person_id, mandant_id) references app.kontaktperson (id, mandant_id) on delete set null (person_id);
create index medium_firma_idx on app.medium (firma_id) where firma_id is not null;
create index medium_person_idx on app.medium (person_id) where person_id is not null;
