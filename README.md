# Uplift CRM

Eigenes CRM für mehrere Mandanten mit Mandantenwechsel per Klick, gezielter Freigabe einzelner Datensätze und mandantenübergreifender Suche. Aufbau und Bedienung orientieren sich an einem klassischen Desktop-CRM: Navigator links, Karte oben, Reiter darunter.

- **Konzept:** Dokument „Eigenes CRM – Konzept und Architektur“ in Claude; Zusammenfassung in [docs/konzept.md](docs/konzept.md).
- **Prototyp:** klickbarer Prototyp als Claude-Artifact „Uplift CRM Prototyp“, nur mit Beispieldaten. Er bleibt die Vorlage für Bedienung und Umfang.

## Stand

| Bereich | Stand |
| --- | --- |
| Datenbank | Mandanten, Benutzer mit Rolle je Mandant, Firma, Kontaktperson, Kundenkonto (NAV-Debitor), Freigaben, Änderungsprotokoll |
| Rechte | In PostgreSQL per Row-Level-Security erzwungen; die Anwendung kann sie nicht umgehen |
| Server | REST-API für Firmen, Personen, Kundenkonten, Suche und Freigaben |
| Oberfläche | Mandantenwahl, Suche (auch über alle Mandanten), Firmenliste, Firmenkarte mit Reitern Kontaktpersonen, Kundenkonten, Freigaben, Notiz |
| Anmeldung | Nur Entwicklungsmodus mit Testbenutzern; Microsoft 365 (Entra ID) folgt |
| Noch nicht umgesetzt | Tagebuch, Verkauf und Angebote, Projekte, Anfragen, Auswahlen, Marketing, Dashboards, NAV-Schnittstelle, Migration aus SuperOffice |

### Rollen

| Rolle | Eigene Daten im Mandanten | Freigegebene Daten | Freigeben | Protokoll |
| --- | --- | --- | --- | --- |
| Administrator | lesen, schreiben, löschen | wie freigegeben | alle Datensätze | ja |
| Mandantenleiter | lesen, schreiben, löschen | wie freigegeben | im eigenen Mandanten | ja |
| Vertrieb | lesen, schreiben | wie freigegeben | nur eigene oder betreute Datensätze | nein |
| Leser | lesen | lesen | nein | nein |

Eine Freigabe „bearbeiten“ erlaubt Änderungen, aber kein Löschen; sie gilt nur für Benutzer, die im Ziel-Mandanten schreiben dürfen.

## Aufbau

```
apps/api     NestJS-Server (TypeScript), verbindet sich als Rolle crm_app
apps/web     React-Oberfläche (Vite)
db/          Migrationen, Beispieldaten, Tests der Zugriffsregeln
docs/        Konzeptzusammenfassung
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
- `AUTH_MODUS=dev` niemals in einer erreichbaren Umgebung mit echten Daten verwenden: Jeder könnte sich als beliebiger Benutzer ausgeben.
