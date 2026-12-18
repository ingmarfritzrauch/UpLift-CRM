# Betrieb

Uplift CRM läuft als **ein Container**: Der Server liefert die Oberfläche und die API aus und spielt beim Start ausstehende Datenbank-Migrationen ein. Dazu kommt eine **PostgreSQL-16-Datenbank**. Beides muss laut Konzept in einem Rechenzentrum in der EU stehen (Deutschland oder Italien), mit Auftragsverarbeitungsvertrag beim Anbieter.

## Phasen

| Phase | Anmeldung | Daten | Zweck |
| --- | --- | --- | --- |
| Testzugang | gemeinsames Passwort vor der ganzen App, danach Testbenutzer wählbar | nur erfundene Beispieldaten | Bedienung im Browser und auf dem Handy testen, Feedback sammeln |
| Mit Konten | jeder mit eigenem Konto: E-Mail + Passwort, sobald eingerichtet auch Microsoft 365 | echte Mandanten | Testserver mit echten Mandanten, danach Echtbetrieb |

Im Testzugang kann jeder, der das Passwort kennt, als beliebiger Testbenutzer arbeiten. Deshalb dort **niemals echte Kundendaten** eingeben. Ohne `AUTH_MODUS=dev` zeigt Uplift eine Anmeldeseite, und jeder braucht ein eigenes Konto. Wie man das erste Konto anlegt: [anmeldung.md](anmeldung.md).

## Einstellungen

| Variable | Pflicht | Bedeutung |
| --- | --- | --- |
| `DATABASE_URL_ADMIN` | ja | Verbindung des Datenbank-Eigentümers, wie sie der Anbieter liefert. Wird nur für Migrationen genutzt. Der Eigentümer braucht das Recht, Rollen anzulegen (`CREATEROLE`), was bei den üblichen verwalteten PostgreSQL-Diensten der Standard ist. |
| `APP_DB_PASSWORD` | ja | Langes Zufallspasswort für die Anwendungsrolle `crm_app`. Der Server verbindet sich damit; für sie gilt die Row-Level-Security. |
| `DATABASE_URL` | nein | Nur falls die Anwendungsrolle über eine andere Adresse erreichbar ist. Sonst wird sie aus `DATABASE_URL_ADMIN` abgeleitet. |
| `NODE_ENV` | ja | `production` (im Image voreingestellt). |
| `AUTH_MODUS` | Testzugang | `dev` = zusätzlich zur Anmeldeseite Testbenutzer wählbar. Weglassen, sobald echte Daten im Spiel sind. Im Betrieb nur zusammen mit `TESTZUGANG_PASSWORT` erlaubt, sonst startet der Server nicht. |
| `TESTZUGANG_PASSWORT` | Testzugang | Mindestens 16 Zeichen. Der Browser fragt es beim ersten Aufruf ab (Benutzername beliebig). |
| `BEISPIELDATEN` | nein | `1` lädt die erfundenen Beispieldaten einmalig. Nur im Testzugang. |
| `ANTHROPIC_API_KEY` | nein | Schlüssel für die KI-Hilfe (Claude API von Anthropic). Ohne ihn zeigt die Hilfe „noch nicht eingerichtet“; der Rest läuft normal. Siehe [ki-hilfe.md](ki-hilfe.md). |
| `HILFE_MODELL` | nein | Modell der KI-Hilfe, Standard `claude-opus-5-5`. |
| `BON_MODELL` | nein | Modell zum Auslesen von Kassenbons und weitergeleiteten Rechnungen, Standard wie `HILFE_MODELL`. Ohne `ANTHROPIC_API_KEY` trägt der Mitarbeiter die Angaben selbst ein. Siehe [budgetanteile.md](budgetanteile.md). |
| `ERINNERUNGEN` | nein | `0` schaltet die stündlichen Erinnerungen „Beleg fehlt“ ab. |
| `MAILEINGANG` | nein | `0` schaltet den Abruf der Belegpostfächer (alle 5 Minuten) ab. Siehe [rechnungen-per-mail.md](rechnungen-per-mail.md). |
| `DATEI_VERZEICHNIS` | ja | Dateiablage für alle Dateien außer Belegen: Studio-Medien, Dokumente an Aktivitäten, Dateien von Externen, Shop-Bilder, Siegel (im Betrieb `/srv/uplift/data/objects`, im Container eingehängt, beschreibbar für UID 10001). Ohne Angabe: Ordner `dateien` im Anwendungsverzeichnis, nur für Entwicklung. |
| `MS_CLIENT_ID` | Echtbetrieb | App-Registrierung in Entra ID für die Belege in SharePoint (Berechtigung Sites.Selected). Siehe [belege-sharepoint.md](belege-sharepoint.md). |
| `MS_CLIENT_SECRET` | Echtbetrieb | Geheimer Schlüssel dieser App-Registrierung. |
| `MS_ANMELDUNG_TENANTS` | nein | Tenant-IDs (GUIDs, durch Komma getrennt), deren Benutzer sich mit Microsoft 365 anmelden dürfen. Schaltet „Mit Microsoft anmelden“ ein. Siehe [anmeldung.md](anmeldung.md). |
| `OEFFENTLICHE_ADRESSE` | mit Microsoft | Adresse von Uplift, z. B. `https://uplift-test.rs-europa.com`. Für Einladungslinks und die Rückkehr von Microsoft; im Betrieb Pflicht, sobald `MS_ANMELDUNG_TENANTS` gesetzt ist. |
| `PIXXIO_URL` | für die Übernahme | Adresse des pixx.io-Mediaspace, z. B. `https://gourmetscouts-rs-europa.pixxio.media`. Siehe [pixxio.md](pixxio.md). |
| `PIXXIO_API_KEY` | für die Übernahme | API-Schlüssel aus pixx.io (Einstellungen → Verwaltung → API). Nach der Übernahme kann er wieder raus. |
| `PORT` | nein | Standard 3000. |

## Dateien

In der Datenbank liegen keine Dateien, nur Angaben und Prüfsummen (SHA-256):

- **Studio-Medien** (auch aus dem Portal und aus Aktivitäten), **Dokumente an Aktivitäten** (auch Angebots-PDFs), **Dateien von Externen** zu Verkäufen und Projekten, Logo und Titelbild des Shops sowie die **Siegel im Briefbogen** liegen in der Dateiablage `DATEI_VERZEICHNIS`, Name = Prüfsumme. Gleicher Inhalt liegt nur einmal da. Das Verzeichnis gehört in die Sicherung.
- **Belege** liegen in der SharePoint-Bibliothek des Mandanten (siehe [belege-sharepoint.md](belege-sharepoint.md)). Ohne SharePoint-Einstellung nimmt Uplift im Echtbetrieb keine Belege an; nur im Testzugang landen sie dann in der Dateiablage.

Liegen noch Dateien in der Datenbank (Beispieldaten, ältere Testdaten), verschiebt `db/migrate.mjs` sie bei jedem Start in die Ablage: erst wird die Datei geschrieben und geprüft, dann der Datensatz umgestellt.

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
