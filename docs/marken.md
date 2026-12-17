# Marken an Terminen und Projekten

Drei Felder, die jeweils aus einer eigenen Liste je Mandant gefüllt werden:

| Feld | Liste (`app.marke.art`) |
|---|---|
| Herstellermarke | `hersteller` |
| R&S Eigenmarke | `eigenmarke` |
| Kundenmarke | `kunde` |

## Bedienung

**Einstellungen › Marken** (Mandantenleiter und Administratoren):

- Oben: *Wo die Markenfelder erscheinen*. Häkchen je **Terminart** (Kundentermin, Verkostung, Messe, Schulung, Intern) und je **Projektart**. Ohne Einstellung gelten: Verkostung sowie Marketingkampagne, Produktentwicklung und Listung.
- Darunter die drei Listen: Marke hinzufügen, umbenennen, ausblenden (bleibt an alten Einträgen stehen, ist aber nicht mehr wählbar) oder löschen (das Feld wird an Terminen und Projekten leer).

Im **Termin-Dialog** erscheinen die drei Felder, sobald eine angehakte Terminart gewählt ist. Im **Projekt** (neu und Bearbeiten) erscheinen sie bei einer angehakten Projektart. Bei Verkostungen auf der Website werden die gewählten Marken mit ausgegeben (`marken` im JSON, Zeile „Marken:“ im Kalender und im Einbau-Skript).

Produkte: Einen Artikelstamm gibt es im Code noch nicht. Die drei Felder kommen dort dazu, sobald Artikel umgesetzt werden.

## Technik

- Migration `025_marken.sql`: Tabelle `app.marke`, Spalten `herstellermarke_id`, `eigenmarke_id`, `kundenmarke_id` an `app.aktivitaet` und `app.projekt` (bei Löschen der Marke `null`), Trigger `app.marken_pruefen` (Marke muss zum Mandanten und zur passenden Liste gehören), Tabelle `app.marken_anzeige` (Terminarten, Projektarten je Mandant).
- API: `GET /api/marken?mandant=` (Listen + Anzeige-Einstellung), `POST /api/marken`, `PATCH|DELETE /api/marken/:id`, `PUT /api/mandanten/:id/marken-anzeige`.
- Die Anzeige-Einstellung steuert nur die Oberfläche; die API nimmt die Felder immer an.
