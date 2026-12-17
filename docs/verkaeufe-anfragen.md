# Verkäufe und Anfragen

Aus dem Prototyp übernommen (Migration 016, `apps/api/src/verkaeufe.controller.ts`, Oberfläche `apps/web/src/Verkaeufe.tsx`).
Menüpunkte „Verkauf“ und „Anfragen“; sichtbar je Rolle und Benutzer wie alle Menüpunkte (Einstellungen → Menüpunkte & Benutzer).

## Verkauf

- Titel, Firma, Kontaktperson, Kundenkonto (ERP), Projekt oder Kampagne, Verkäufer, Abschluss bis, Notiz.
- Stufen wie im Prototyp: Anfangsphase, Ausarbeitungsphase, Angebotsphase, Bemusterungsphase, Verhandlungsphase, mündliche Zusage,
  schriftliche Zusage, **verkauft**, **verloren**. Beim Wechsel der Stufe wird der Fortschritt (%) vorgeschlagen (10 … 90, verkauft 100,
  verloren 0). „verloren“ verlangt eine Grund-Kategorie (Preis, Qualität, Exklusivität, Anforderung) und optional eine Bemerkung.
- Umsatz = Summe der Angebotspositionen (Artikel, Menge, Preis); ohne Positionen zählt der Betrag.
- Am Verkauf: Aktivitäten (auch hochgeladene Dokumente), Medien aus Studio und die Anfragen zu diesem Verkauf.

## Anfrage

- Betreff, Firma, Kontaktperson, Verkauf, Kategorie (Bestellung, Reklamation, Muster, Information), Priorität, Status
  (Neu, In Bearbeitung, Wartet, Erledigt), Eingang, Anliegen.
- Verlauf: Nachrichten vom Kunden und Antworten von uns.
- Aktivitäten: jede Aktivität (Termin, Telefonat, Aufgabe, Notiz) hat im Dialog die Felder „Verkauf“ und „Anfrage“ und erscheint
  dann dort. Dateien aus Anfragen gehen nie nach Studio.

## API

- `GET /api/verkaeufe?mandant=…[&status=offen|gewonnen|verloren]`, `?firma=` oder `?projekt=` über alle sichtbaren Mandanten
- `GET|PATCH|DELETE /api/verkaeufe/:id`, `POST /api/verkaeufe`, `PUT /api/verkaeufe/:id/positionen` (Liste ersetzen)
- `GET /api/anfragen?mandant=…[&offen=1][&status=…]`, `?firma=` oder `?verkauf=`
- `GET|PATCH|DELETE /api/anfragen/:id`, `POST /api/anfragen`, `POST /api/anfragen/:id/nachrichten` (`von`: kunde | wir)
- `GET /api/verkaeufe/auswahl` – Stufen, Prozent je Stufe, Kategorien, Prioritäten, Status

## Noch nicht übernommen

Aus dem Prototyp fehlen im Code noch: Angebotsversionen und Alternativen, Angebot als PDF, Ertrag, Quelle/Incoterm,
Reiter „Verkäufe“ und „Anfragen“ in der Firmenkarte, Verkäufe am Projekt, Viva-Engage-Meldung bei gewonnenen Verkäufen.
