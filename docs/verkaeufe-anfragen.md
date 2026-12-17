# Verkäufe und Anfragen

Aus dem Prototyp übernommen (Migration 016, `apps/api/src/verkaeufe.controller.ts`, Oberfläche `apps/web/src/Verkaeufe.tsx`).
Menüpunkte „Verkauf“ und „Anfragen“; sichtbar je Rolle und Benutzer wie alle Menüpunkte (Einstellungen → Menüpunkte & Benutzer).

## Verkauf

- Titel, Firma, Kontaktperson, Kundenkonto (ERP), Projekt oder Kampagne, Verkäufer, Abschluss bis, Notiz.
- Nummer (Migration 023): Uplift vergibt sie automatisch (ab 10) und zeigt sie sechsstellig mit S vor dem Titel, z. B. „S000010 - Theke“.
  Die frühere SuperOffice-Nummer steht im Feld „Alte Nummer (SuperOffice)“ (`alte_nummer`, max. 50 Zeichen).
- Stufen wie im Prototyp: Anfangsphase, Ausarbeitungsphase, Angebotsphase, Bemusterungsphase, Verhandlungsphase, mündliche Zusage,
  schriftliche Zusage, **verkauft**, **verloren**. Beim Wechsel der Stufe wird der Fortschritt (%) vorgeschlagen (10 … 90, verkauft 100,
  verloren 0). „verloren“ verlangt eine Grund-Kategorie (Preis, Qualität, Exklusivität, Anforderung) und optional eine Bemerkung.
- Angebot (Migration 017): eine oder mehrere Alternativen („Variante A/B“) mit Positionen (Artikel, Menge, Preis) und Überschriften.
  Umsatz = Summe der favorisierten Alternative; ohne Positionen zählt der Betrag.
- Ertrag (Migration 022): Prozent vom Umsatz je Verkauf (Standard 25 %), im Kopf der Verkaufskarte neben dem Umsatz.
  Der Ertrag in Euro wird berechnet (Umsatz × Prozent), nicht gespeichert.
- „Angebot als PDF erzeugen“ schließt die aktuelle Fassung als Version ab: das PDF liegt als Aktivität „Dokument“ am Verkauf
  (mit Firma und Person), der Inhalt als unveränderliche Abschrift. Das PDF einer Version lässt sich nicht löschen.
  Eine abgeschlossene Version lässt sich ansehen und „reaktivieren“: ihr Inhalt wird wieder bearbeitbar, das nächste PDF
  wird eine neue Version mit dem Vermerk „basiert auf Version n“.
- In der Firmenkarte gibt es die Reiter „Verkäufe“ und „Anfragen“ (mit „+ Verkauf“ / „+ Anfrage“), sofern die Menüpunkte sichtbar sind.
- Am Verkauf: Aktivitäten (auch hochgeladene Dokumente), Medien aus Studio und die Anfragen zu diesem Verkauf.

## Anfrage

Anfragen sind seit Migration 020 wie in SuperOffice aufgebaut: siehe [anfragen.md](anfragen.md).
Aktivitäten lassen sich weiter mit Verkauf und Anfrage verbinden; Dateien aus Anfragen gehen nie nach Studio.

## API

- `GET /api/verkaeufe?mandant=…[&status=offen|gewonnen|verloren]`, `?firma=` oder `?projekt=` über alle sichtbaren Mandanten
- `GET|PATCH|DELETE /api/verkaeufe/:id`, `POST /api/verkaeufe`
- `PUT /api/verkaeufe/:id/angebot` `{ alternativen: [{ name, favorit, positionen: [{ artikel, menge, preis, ueberschrift }] }] }`
- `POST /api/verkaeufe/:id/angebot/pdf` (neue Version + PDF), `POST /api/verkaeufe/:id/versionen/:nummer/reaktivieren`
- Anfragen: siehe [anfragen.md](anfragen.md)
- `GET /api/verkaeufe/auswahl` – Stufen, Prozent je Stufe, Kategorien, Prioritäten, Status

## Noch nicht übernommen

Aus dem Prototyp fehlen im Code noch: Briefvorlagen mit Logo für das PDF (im Code ein schlichtes A4-Layout), Artikelstamm mit
Rabatt/Gebinde/Bildern in Positionen, Ertrag je Position (Spanne), Quelle/Incoterm, Übertragung an das ERP, Verkäufe am Projekt, Viva-Engage-Meldung.
