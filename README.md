# Uplift CRM

Eigenes CRM für mehrere Mandanten mit Mandantenwechsel per Klick, gezielter Freigabe einzelner Datensätze und mandantenübergreifender Suche. Aufbau und Bedienung orientieren sich an einem klassischen Desktop-CRM: Navigator links, Karte oben, Reiter darunter.

- **Konzept:** Dokument „Eigenes CRM – Konzept und Architektur“ in Claude; Zusammenfassung in [docs/konzept.md](docs/konzept.md).
- **Prototyp:** klickbarer Prototyp als Claude-Artifact „Uplift CRM Prototyp“, nur mit Beispieldaten. Er bleibt die Vorlage für Bedienung und Umfang.

## Stand

| Bereich | Stand |
| --- | --- |
| Datenbank | Mandanten, Benutzer mit Rolle je Mandant, Firma, Kontaktperson, Kundenkonto (NAV-Debitor), Freigaben, Tagebuch, Projekte mit Kosten, Marketing-Budgets, Änderungsprotokoll |
| Rechte | In PostgreSQL per Row-Level-Security erzwungen; die Anwendung kann sie nicht umgehen |
| Server | REST-API für Firmen, Personen, Kundenkonten, Suche, Freigaben, Tagebuch, Projekte mit Kosten und Marketing-Budgets |
| Oberfläche | Mandantenwahl, Suche (auch über alle Mandanten), Firmenliste, Firmenkarte mit Reitern Tagebuch, Kontaktpersonen, Kundenkonten, Freigaben, Notiz; Tagebuch mit Woche, Gruppe und Liste; Projektliste und Projektkarte mit „Kosten & Budget“; Dashboard mit Marketing-Budgets |
| Anmeldung | Nur Entwicklungsmodus mit Testbenutzern; Microsoft 365 (Entra ID) folgt |
| Betrieb | Ein Container (Dockerfile) für Server und Oberfläche, Passwortschutz für den Testzugang; Anleitung in [docs/betrieb.md](docs/betrieb.md). Eigener Server bei IONOS vorbereitet, automatisches Ausrollen per GitHub Actions: [deploy/ionos](deploy/ionos/README.md) |
| Noch nicht umgesetzt | Kontakt-Navigator, Verkauf und Angebote, bei Projekten Ablauf, beteiligte Firmen, Verkäufe und automatisches Auslesen hochgeladener Rechnungen, Anfragen, Auswahlen, Marketing (Mailings, Formulare), NAV-Schnittstelle, Migration aus SuperOffice |

### Rollen

| Rolle | Eigene Daten im Mandanten | Freigegebene Daten | Freigeben | Protokoll |
| --- | --- | --- | --- | --- |
| Administrator | lesen, schreiben, löschen | wie freigegeben | alle Datensätze | ja |
| Mandantenleiter | lesen, schreiben, löschen | wie freigegeben | im eigenen Mandanten | ja |
| Vertrieb | lesen, schreiben | wie freigegeben | nur eigene oder betreute Datensätze | nein |
| Leser | lesen | lesen | nein | nein |

Eine Freigabe „bearbeiten“ erlaubt Änderungen, aber kein Löschen; sie gilt nur für Benutzer, die im Ziel-Mandanten schreiben dürfen.

### Tagebuch

Termine, Telefonate, Aufgaben und Notizen. Ein Eintrag gehört dem Mandanten, in dem er angelegt wurde, und darf auf eine Firma oder Person zeigen, die der Benutzer sieht – auch auf eine freigegebene Firma eines anderen Mandanten.

- **Sehen:** alle Leser des Mandanten sowie Zuständige und Teilnehmer, auch aus anderen Mandanten.
- **Ändern:** wer im Mandanten schreiben darf, und der Zuständige (etwa um eine Aufgabe zu erledigen). Teilnehmer sehen nur.
- **Löschen:** Mandantenleiter und Administratoren; Vertrieb nur selbst angelegte Einträge.
- **Ansichten:** *Woche* zeigt die eigenen Einträge, *Gruppe* die Mitarbeiter des Mandanten nebeneinander, *Liste* alle Einträge der Woche samt überfälliger Aufgaben. Der Schalter „Termine aller Mandanten“ blendet Einträge aus anderen Mandanten ein.
- **Belegt:** Termine, die man nicht sehen darf, zeigt die Gruppenansicht nur als grauen Block mit Uhrzeit und Mandantenkürzel – ohne Titel und Firma.

### Projekte und Kosten

Übernommen aus dem Prototyp (Reiter „Kosten & Budget“). Ein Projekt hat ein Budget und drei Arten von Kosten:

- **Rechnungen** sind Ist-Kosten (netto). Eine Rechnung kann einem freigegebenen Auftrag zugeordnet werden.
- **Freigegebene Aufträge** sind künftige Kosten. Offen ist der Auftragswert abzüglich der schon zugeordneten Rechnungen. Ein abgeschlossener oder stornierter Auftrag zählt nicht mehr.
- **Geplante Kosten** sind Schätzungen ohne Auftrag.

Prognose = Ist + offene Aufträge + geplant. Sehen dürfen alle Benutzer des Mandanten, erfassen alle, die dort schreiben dürfen.

### Marketing-Budgets im Dashboard

Mandantenleiter und Administratoren vergeben je Jahr Marketing-Budgets (etwa „Messen“ oder „Online-Werbung“). Projekte werden einem Marketing-Budget zugeordnet. Das Dashboard zeigt je Budget und in Summe: vergeben, an Projekte verteilt, Ist, offene Aufträge, **Gesamtausgaben (Ist + offene Aufträge)** und verfügbar. Ein Klick auf ein Budget zeigt seine Projekte.

## Aufbau

```
apps/api     NestJS-Server (TypeScript), verbindet sich als Rolle crm_app
apps/web     React-Oberfläche (Vite)
db/          Migrationen, Beispieldaten, Tests der Zugriffsregeln
docs/        Konzeptzusammenfassung, Betrieb
scripts/     Start im Container
deploy/      Einrichtung und Ausrollen auf dem IONOS-Server
Dockerfile   Betriebs-Image
```

## Lokal starten

Voraussetzungen: Node.js 22 und Docker (oder ein eigenes PostgreSQL 16).

```sh
cp .env.example .env
docker compose up -d          # Datenbank starten
npm install
npm run db:seed               # Schema anlegen und Beispieldaten laden
npm run dev:api               # Server auf http://localhost:3000/api
npm run dev:web               # Oberfläche auf http://localhost:5173
```

Oben rechts in der Oberfläche wählst du den **Testbenutzer**. So lässt sich prüfen, was jede Rolle sieht und darf:

| Testbenutzer | Rolle |
| --- | --- |
| Lena Moser | MS Mandantenleiterin, AR Leserin |
| Markus Steiner | AR Mandantenleiter |
| Anna Pichler | MS Vertrieb |
| Jonas Egger | MS Leser |
| Admin Test | Administrator in beiden Mandanten |

Die Beispieldaten sind erfunden. Albert Rauch und R&S sind nach Empfehlung im Konzept ein gemeinsamer Mandant „AR“; die fakturierende Gesellschaft steht am Kundenkonto.

## Tests

```sh
npm test         # Zugriffsregeln der Datenbank und API-Abläufe
npm run build    # Server und Oberfläche bauen
```

Die Tests brauchen eine Datenbank mit Beispieldaten (`npm run db:seed`). Auf GitHub laufen sie bei jedem Push automatisch (`.github/workflows/tests.yml`).

## Wichtig

- Keine echten Kundendaten einchecken, auch nicht als Testdaten.
- `AUTH_MODUS=dev` niemals in einer erreichbaren Umgebung mit echten Daten verwenden: Jeder könnte sich als beliebiger Benutzer ausgeben. Im Betrieb startet der Server damit nur hinter einem Testzugang-Passwort.
