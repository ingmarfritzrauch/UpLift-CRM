# Uplift CRM

Eigenes CRM für mehrere Mandanten mit Mandantenwechsel per Klick, gezielter Freigabe einzelner Datensätze und mandantenübergreifender Suche. Aufbau und Bedienung orientieren sich an einem klassischen Desktop-CRM: Navigator links, Karte oben, Reiter darunter.

## Stand

- **Konzept:** liegt als Dokument in Claude vor („Eigenes CRM – Konzept und Architektur“). Eine Zusammenfassung steht in [docs/konzept.md](docs/konzept.md).
- **Prototyp:** klickbarer Prototyp als Claude-Artifact („Uplift CRM Prototyp“), nur mit Beispieldaten.
- **Dieses Repository:** Ausgangspunkt für die echte Anwendung. Noch kein Code.

## Geplante Technik

| Baustein | Vorschlag |
| --- | --- |
| Datenbank | PostgreSQL mit Row-Level-Security (Mandantentrennung und Freigaben in der Datenbank erzwungen) |
| Backend | TypeScript (Node.js, z. B. NestJS) mit REST-API |
| Frontend | React, Desktop-Layout zuerst |
| Suche | PostgreSQL-Volltextsuche |
| Anmeldung | Microsoft-365-Konto (Entra ID) |
| Hosting | Rechenzentrum in der EU |

## Wichtig

Keine echten Kundendaten in dieses Repository einchecken, auch nicht als Testdaten.
