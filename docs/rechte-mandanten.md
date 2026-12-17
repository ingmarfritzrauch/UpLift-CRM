# Bildrechte an Mandanten übertragen und entziehen

Studio → Medien: Bilder des eigenen Mandanten auswählen → „Rechte an Mandanten übertragen …“.

- **Übertragung (Abschrift):** Der Ziel-Mandant sieht und nutzt die Bilder in Studio, Shop und über die NAV-Schnittstelle.
  Er bekommt eine schreibgeschützte Abschrift der Rechte (Lizenzen, Bildnachweis, Gültigkeit zum Zeitpunkt der Übertragung).
  Datei und Lizenzen bleiben beim Eigentümer; nur er kann sie ändern. Festgehalten werden erlaubte Kanäle,
  ob der Empfänger an eigene Kunden weitergeben darf (wird derzeit nur dokumentiert) und eine Notiz.
- **Entzug:** Studio → „Rechte an Mandanten“ → „Alle Rechte entziehen“ oder je Bild „Entziehen“, mit Grund.
  Ab sofort ist das Bild beim Empfänger weg (Studio, Shop); NAV des Empfängers bekommt es unter `geloescht` gemeldet.
- **Hinweis an den Empfänger:** In seinem Studio erscheint ein rotes Band und der Reiter „Hinweise“ mit Grund, Bildern und
  den Kunden, die die Bilder aus seinem Shop heruntergeladen haben. Jeder Mandantenleiter (ohne Mandantenleiter: Administrator)
  bekommt eine Aufgabe im Tagebuch. Mit „Kunden informiert“ quittiert der Empfänger; die Aufgaben sind dann erledigt.
- Ein Mandant lässt sich nicht mehr still über die Medienbearbeitung entfernen, solange eine Übertragung aktiv ist.

Rechte: Übertragen und entziehen darf, wer im Eigentümer-Mandanten schreiben darf (Vertrieb und höher).
Quittieren darf, wer im Empfänger-Mandanten schreiben darf. Alles steht im Protokoll (app.protokoll).
Technik: db/migrations/011_rechte_uebertragung.sql, apps/api/src/rechte.controller.ts, Tests apps/api/test/rechte.test.mjs.
