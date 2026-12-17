# Zusammenarbeit mit Externen in Verkäufen und Projekten

Externe (Lieferanten, Agenturen, Projektpartner …) arbeiten über das **Portal für Externe** (`/portal/<kürzel>`, siehe
[portal-shop.md](portal-shop.md)) direkt an einem Verkauf oder Projekt mit. Sie sehen nur, wozu wir sie eingeladen haben.
Alles, was sie eintragen, kommt als Aufgabe **„Freigabe: …“** in die Aktivitäten und wird erst nach unserer Freigabe übernommen.

## Einladen

Verkauf oder Projekt öffnen → Bereich **„Lieferanten & Externe“** bzw. **„Externe Beteiligte“** → **+ Externe einladen**:

1. **Aus Firmen & Personen** (Standard): Firma suchen, Kontaktperson wählen, Rolle wählen. Name, Firma und E-Mail kommen
   aus der Person (ohne E-Mail an der Person geht es nicht). Das Portal-Konto bleibt mit Firma und Person verbunden; wird
   dieselbe Person später zu einem anderen Verkauf oder Projekt eingeladen, nutzt sie dasselbe Konto (kein neuer Link).
2. **Vorhandenes Portal-Konto** wählen.
3. **Neu erfassen** (Rolle, Firma, Name, E-Mail) – nur, wenn Firma oder Person noch nicht im CRM sind.

Neue Konten sind gleich freigegeben; der Einladungslink (7 Tage) erscheint und muss noch selbst verschickt werden (Mailversand folgt).
- **Was brauchen wir?** – dieser Hinweis ist das Einzige, was der Externe außer Titel und Zeitraum von uns liest
  (z. B. „Bitte Einkaufspreise 2027, Spezifikation und aktuelle Analyse“). Interne Notizen sieht er nie.
- optional **Zugriff bis** (danach ist der Vorgang im Portal weg).
- Verkäufe: nur Lieferanten, Agenturen und Projektpartner (keine Kunden-Konten). Projekte: alle Rollen.
- **×** entzieht den Zugriff sofort; Beiträge bleiben bei uns. Ein gesperrtes Konto verliert alle Zugriffe.

Einladen, freigeben und schreiben darf, wer im Mandanten schreiben darf (Vertrieb, Mandantenleiter, Administratoren).

## Was Externe sehen und tun

| | Verkauf (z. B. Lieferant) | Projekt (z. B. Messebauer, Agentur) |
|---|---|---|
| sehen | Titel, Uplift-Nr., Entscheidung bis, unseren Hinweis, **Artikel und Mengen** der Angebotspositionen | Name, Zeitraum, Status, unseren Hinweis |
| sehen nie | Verkaufspreise, Kunde, Notizen, andere Lieferanten und deren Beiträge | Kosten, Budget, Notizen; Beiträge anderer erst nach Freigabe |
| eintragen | **Einkaufspreise** je Position (Einheit, Währung, gültig bis, Bemerkung), **Spezifikationen**, **Analysen**, Dokumente, Nachrichten | Dokumente, Spezifikationen, Analysen, Nachrichten |

Externe sehen ihre eigenen Beiträge mit Status (*wartet auf Freigabe*, *freigegeben*, *abgelehnt* mit unserem Grund) und
können sie zurückziehen, solange sie noch nicht entschieden sind. Dateien: je höchstens 25 MB.

## Freigabe

Jeder Beitrag erzeugt eine Aufgabe „Freigabe: Einkaufspreise von Hofspeck KG“ (zuständig: Besitzer des Verkaufs bzw.
Projektverantwortlicher, sonst wer eingeladen hat). Im Bereich „Lieferanten & Externe“:

- **Freigeben** – Einkaufspreise werden in die Angebotspositionen übernommen (Spalte **Einkauf** mit Quelle
  „Lieferant, Datum, gültig bis …“); Dateien landen als Dokument in den Aktivitäten des Verkaufs bzw. Projekts.
  In Projekten sehen danach alle Eingeladenen den Beitrag.
- **Ablehnen** – mit Grund, den der Absender im Portal sieht.
- Die Aufgabe wird dabei erledigt.

Einkaufspreise gehören zum Artikel: Wird das Angebot neu gespeichert, bleiben sie erhalten. Schicken zwei Lieferanten
Preise für denselben Artikel, gilt der zuletzt freigegebene.

## Nachrichten

**✉ Nachricht** schreibt einem Eingeladenen (in Verkäufen immer einzeln, damit Lieferanten einander nicht sehen) oder –
in Projekten – allen Eingeladenen. Nachrichten von uns brauchen keine Freigabe.

## Technik

- Migration `030_externe_aus_firmen.sql`: `extern_konto.firma_id/person_id` (gleicher Mandant).
- Migration `026_externe_zusammenarbeit.sql`: `app.extern_zugriff` (Konto ↔ Verkauf/Projekt), `app.extern_beitrag`,
  `verkauf_position.einkaufspreis/einkauf_quelle`, Rolle `partner`.
- Externe erreichen die Daten nur über `app.portal_vorgaenge/portal_positionen/portal_beitraege/portal_beitrag_*`.
  Die Freigabe (`app.extern_beitrag_entscheiden`) läuft mit den Rechten des Benutzers (Row-Level-Security).
- API intern: `GET /api/zusammenarbeit?verkauf=|projekt=`, `GET /api/zusammenarbeit/offen?mandant=`,
  `POST/PATCH/DELETE /api/zusammenarbeit/zugriffe`, `POST /api/zusammenarbeit/nachrichten`,
  `POST /api/zusammenarbeit/beitraege/:id/entscheidung`, `GET …/beitraege/:id/datei`, `DELETE …/beitraege/:id`.
- API Portal: `GET /api/portal/vorgaenge`, `GET /api/portal/vorgaenge/:id`, `POST …/:id/beitraege` (Preise, Nachricht),
  `POST …/:id/dateien` (Datei im Anfragekörper), `GET …/:id/beitraege/:b/datei`, `DELETE /api/portal/beitraege/:id`.

## Noch offen

- Mailversand (Einladung, Hinweis an den Zuständigen bei neuem Beitrag, an den Externen bei Freigabe/Ablehnung).
- Ertrag aus den Einkaufspreisen berechnen (sobald „Ertrag am Verkauf“ gemergt ist).
- Aufgaben an Externe vergeben und Termine mit ihnen teilen.
