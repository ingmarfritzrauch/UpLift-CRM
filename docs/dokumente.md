# Dokumente und Medien in Aktivitäten

Wunsch von Ingmar (17.12.2026): Aktivitäten können auch Dokumente sein (Mails, PDF, JPG …). Man soll nicht nur eine Datei,
sondern über einen Ordner auch viele Dateien auf einmal hochladen können. Medien, die in Studio mit einem Projekt verbunden
werden, erscheinen im Projekt, und Medien, die im Projekt hochgeladen werden, erscheinen in Studio.

## So funktioniert es

| Wo | Was passiert mit einer Datei |
| --- | --- |
| Projekt → „Dateien oder Ordner hochladen“ | Bilder, Videos und PDFs werden mit Häkchen „In Studio übernehmen“ (im Projekt vorausgewählt) ein Medium in Studio mit `projekt_id`; alles andere (und alles ohne Häkchen) wird eine Aktivität „Dokument“ am Projekt |
| Firma → Tagebuch → „Dateien oder Ordner“ | wie im Projekt, aber „In Studio übernehmen“ ist zuerst aus. Mit Haken: Bilder, Videos und PDFs werden ein Medium mit `firma_id`; sonst eine Aktivität „Dokument“ an der Firma. Medien der Firma (auch die ihrer Personen) stehen im Tagebuch unter „Medien aus Studio“ |
| Kontaktperson (API, `?person=`) | eine Aktivität „Dokument“ an der Person (und ihrer Firma); mit `&studio=1` ein Medium mit `person_id` und `firma_id` |
| Studio → Medium bearbeiten → Projekt | das Medium erscheint im Projekt unter „Medien aus Studio“; Filter „Projekt“ in Studio |

- Ordner: per Knopf „Ordner wählen“ oder durch Hineinziehen. Der Pfad im Ordner wird gespeichert (`datei_pfad`, bei Studio-Medien als Kampagne/Ordner).
- Doppelte Dateien (gleicher Inhalt) legt Uplift nicht zweimal an. Liegt ein Bild schon in Studio, wird es nur mit dem Projekt verbunden.
- Herunterladen geht immer als Download in einer Sandbox, weil die Dateien beliebigen Inhalt haben können.
- Das Änderungsprotokoll speichert keine Dateiinhalte.

## Schnittstelle

- `POST /api/aktivitaeten/dateien?projekt=<id>|firma=<id>|person=<id>[&studio=1]` – Körper: Datei als `application/octet-stream`,
  Köpfe `X-Dateiname`, `X-Typ` (MIME-Typ), `X-Pfad` (Pfad im Ordner), je URL-kodiert. Antwort `{ art: 'dokument' | 'medium', id }`.
- `GET /api/projekte/:id/aktivitaeten` – Aktivitäten des Projekts und die verbundenen Studio-Medien.
- `GET /api/firmen/:id/medien`, `GET /api/personen/:id/medien` – Studio-Medien einer Firma (mit ihren Personen) bzw. einer Person (Migration 015).
- `GET /api/aktivitaeten/:id/datei` – Datei herunterladen; `DELETE /api/aktivitaeten/:id/datei` – Dokument löschen.
- `GET /api/medien?mandant=…&projekt=<id>|ohne`, `PATCH /api/medien/:id { projekt_id }` – Studio nach Projekt filtern und zuordnen.

Datenbank: Migration `014_aktivitaet_dokumente.sql` (Aktivitätstyp `dokument`, Spalten `datei_*` und `projekt_id` an `app.aktivitaet`,
`projekt_id` an `app.medium`, Projekt immer im selben Mandanten).

## Verkäufe und Anfragen (Migration 016)

- Upload auch beim Verkauf (`?verkauf=`) und bei einer Anfrage (`?anfrage=`); die Aktivität übernimmt Firma, Person, Projekt bzw. Verkauf.
- Verkauf: „In Studio übernehmen“ zuerst aus. Mit Haken wird das Medium mit dem Verkauf (`medium.verkauf_id`) und dessen Projekt
  verbunden und erscheint am Verkauf unter „Medien aus Studio“.
- Anfrage: keine Checkbox. Dateien aus Anfragen gehen nie nach Studio (oft Reklamationen), auch nicht mit `&studio=1`.
- Jede Aktivität lässt sich mit einem Verkauf und einer Anfrage verbinden (`aktivitaet.verkauf_id`, `anfrage_id`) und erscheint dort.
- Mehr in [verkaeufe-anfragen.md](verkaeufe-anfragen.md).
