# Betrieb

Uplift CRM läuft als **ein Container**: Der Server liefert die Oberfläche und die API aus und spielt beim Start ausstehende Datenbank-Migrationen ein. Dazu kommt eine **PostgreSQL-16-Datenbank**. Beides muss laut Konzept in einem Rechenzentrum in der EU stehen (Deutschland oder Italien), mit Auftragsverarbeitungsvertrag beim Anbieter.

## Phasen

| Phase | Anmeldung | Daten | Zweck |
| --- | --- | --- | --- |
| Testzugang | gemeinsames Passwort vor der ganzen App, danach Testbenutzer wählbar | nur erfundene Beispieldaten | Bedienung im Browser und auf dem Handy testen, Feedback sammeln |
| Echtbetrieb | Microsoft 365 (Entra ID), jeder mit eigenem Konto | echte Daten | erst nach Anmeldung, Datenschutzprüfung und Migration |

Im Testzugang kann jeder, der das Passwort kennt, als beliebiger Testbenutzer arbeiten. Deshalb dort **niemals echte Kundendaten** eingeben.

## Einstellungen

| Variable | Pflicht | Bedeutung |
| --- | --- | --- |
| `DATABASE_URL_ADMIN` | ja | Verbindung des Datenbank-Eigentümers, wie sie der Anbieter liefert. Wird nur für Migrationen genutzt. Der Eigentümer braucht das Recht, Rollen anzulegen (`CREATEROLE`), was bei den üblichen verwalteten PostgreSQL-Diensten der Standard ist. |
| `APP_DB_PASSWORD` | ja | Langes Zufallspasswort für die Anwendungsrolle `crm_app`. Der Server verbindet sich damit; für sie gilt die Row-Level-Security. |
| `DATABASE_URL` | nein | Nur falls die Anwendungsrolle über eine andere Adresse erreichbar ist. Sonst wird sie aus `DATABASE_URL_ADMIN` abgeleitet. |
| `NODE_ENV` | ja | `production` (im Image voreingestellt). |
| `AUTH_MODUS` | Testzugang | `dev` = Testbenutzer wählbar. Im Betrieb nur zusammen mit `TESTZUGANG_PASSWORT` erlaubt, sonst startet der Server nicht. |
| `TESTZUGANG_PASSWORT` | Testzugang | Mindestens 16 Zeichen. Der Browser fragt es beim ersten Aufruf ab (Benutzername beliebig). |
| `BEISPIELDATEN` | nein | `1` lädt die erfundenen Beispieldaten einmalig. Nur im Testzugang. |
| `ANTHROPIC_API_KEY` | nein | Schlüssel für die KI-Hilfe (Claude API von Anthropic). Ohne ihn zeigt die Hilfe „noch nicht eingerichtet“; der Rest läuft normal. Siehe [ki-hilfe.md](ki-hilfe.md). |
| `HILFE_MODELL` | nein | Modell der KI-Hilfe, Standard `claude-opus-5-5`. |
| `PORT` | nein | Standard 3000. |

`/api/gesundheit` ist ohne Passwort erreichbar und dient der Plattform als Lebenszeichen.

Ist die Verbindung zur Datenbank verschlüsselt (empfohlen), hängt man an beide Adressen die Angaben des Anbieters an, etwa `?sslmode=require`.

## Start

```sh
docker build -t uplift-crm .
docker run -p 3000:3000 \
  -e DATABASE_URL_ADMIN=postgresql://eigentuemer:passwort@host:5432/crm \
  -e APP_DB_PASSWORD=… -e AUTH_MODUS=dev -e TESTZUGANG_PASSWORT=… -e BEISPIELDATEN=1 \
  uplift-crm
```

Ohne Docker: `npm ci && npm run build && NODE_ENV=production npm start`.

## IONOS

Gewählt ist ein eigener Server bei IONOS (VPS mit Ubuntu, Rechenzentrum in Deutschland). Datenbank, App, HTTPS und tägliche Sicherung laufen dort mit Docker Compose. Einrichtung und automatisches Ausrollen: [deploy/ionos/README.md](../deploy/ionos/README.md).

## Geprüft

Bei jedem Push baut GitHub Actions das Image, startet es gegen eine leere Datenbank und prüft Passwortschutz, Oberfläche und API. Zusätzlich wurde der Start einmal gegen eine Datenbank geprüft, deren Eigentümer wie bei verwalteten Diensten kein Superuser ist, nur `CREATEROLE` hat.

Die Server-Einrichtung für IONOS wurde einmal vollständig nachgestellt:
- Einrichtungsskript gelaufen, auch ein zweiter Lauf ohne Datenverlust.
- Neue Version per SSH übertragen.
- Der Schlüssel kann nur ausrollen, keine anderen Befehle.
- HTTPS mit Weiterleitung und Passwortschutz greifen.
- Die tägliche Sicherung läuft.
