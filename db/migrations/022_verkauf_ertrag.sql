-- Uplift CRM – Ertrag am Verkauf
--   Ertrag in Prozent vom Umsatz (Standard 25 %), angezeigt im Kopf der Verkaufskarte neben dem Umsatz.
--   Der Ertrag in Euro wird nicht gespeichert, sondern aus Umsatz × Prozent berechnet.

alter table app.verkauf
  add column if not exists ertrag_prozent numeric(5, 2) not null default 25 check (ertrag_prozent between 0 and 100);
