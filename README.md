# Uplift CRM

Eigenes CRM für mehrere Mandanten mit Mandantenwechsel per Klick, gezielter Freigabe einzelner Datensätze und mandantenübergreifender Suche. Aufbau und Bedienung orientieren sich an einem klassischen Desktop-CRM: Navigator links, Karte oben, Reiter darunter.

- **Konzept:** Dokument „Eigenes CRM – Konzept und Architektur“ in Claude; Zusammenfassung in [docs/konzept.md](docs/konzept.md).
- **Prototyp:** klickbarer Prototyp als Claude-Artifact „Uplift CRM Prototyp“, nur mit Beispieldaten. Er bleibt die Vorlage für Bedienung und Umfang.

## Stand

| Bereich | Stand |
| --- | --- |
| Datenbank | Mandanten, Benutzer mit Rolle je Mandant, Firma, Kontaktperson, Kundenkonto (NAV-Debitor), Freigaben, Tagebuch, Projekte mit Kosten und Kostenfreigaben, Belegeingang, Marketing-Budgets, Änderungsprotokoll |
| Rechte | In PostgreSQL per Row-Level-Security erzwungen; die Anwendung kann sie nicht umgehen |
| Server | REST-API für Firmen, Personen, Kundenkonten, Suche, Freigaben, Tagebuch, Projekte mit Kosten, Kostenfreigaben, Belegeingang, Budget-Auswertung und Marketing-Budgets |
| Oberfläche | Mandantenwahl, Suche (auch über alle Mandanten), Firmenliste, Firmenkarte mit Reitern Tagebuch, Kontaktpersonen, Kundenkonten, Freigaben, Notiz; Tagebuch mit Woche, Gruppe und Liste; Projektliste und Projektkarte mit „Kosten & Budget“ (Aufträge beantragen, freigeben, ablehnen); Belegeingang; Budget-Seite mit Ist je Monat und Kostenart; Dashboard mit Marketing-Budgets |
| Anmeldung | Nur Entwicklungsmodus mit Testbenutzern; Microsoft 365 (Entra ID) folgt |
| Betrieb | Ein Container (Dockerfile) für Server und Oberfläche, Passwortschutz für den Testzugang; Anleitung in [docs/betrieb.md](docs/betrieb.md). Eigener Server bei IONOS vorbereitet, automatisches Ausrollen per GitHub Actions: [deploy/ionos](deploy/ionos/README.md) |
| Noch nicht umgesetzt | Kontakt-Navigator, Verkauf und Angebote, bei Projekten Ablauf, beteiligte Firmen, Verkäufe, automatisches Auslesen hochgeladener Rechnungen (KI) und Rechnungen per E-Mail, Anfragen, Auswahlen, Marketing (Mailings, Formulare), NAV-Schnittstelle, Migration aus SuperOffice |

### Rollen

| Rolle | Eigene Daten im Mandanten | Freigegebene Daten | Freigeben | Protokoll |
| --- | --- | --- | --- | --- |
| Administrator | lesen, schreiben, löschen | wie freigegeben | alle Datensätze | ja |
| Mandantenleiter | lesen, schreiben, löschen | wie freigegeben | im eigenen Mandanten | ja |
| Vertrieb | lesen, schreiben | wie freigegeben | nur eigene oder betreute Datensätze | nein |
| Leser | lesen | lesen | nein | nein |

Eine Freigabe „bearbeiten“ erlaubt Änderungen, aber kein Löschen; sie gilt nur für Benutzer, die im Ziel-Mandanten schreiben dürfen.

### Menüpunkte je Rolle und Benutzer

Damit niemand mit Bereichen überfordert wird, die er nicht braucht, legen Mandantenleiter und Administratoren unter **Einstellungen → Menüpunkte, Rechte & Benutzer** je Mandant fest, welche Menüpunkte jede Rolle sieht. Für einzelne Benutzer gibt es Ausnahmen (zusätzlich freischalten oder ausblenden), ebenfalls je Mandant. Ohne Einstellung sieht jeder alles. Ausgeblendete Bereiche sperrt auch die API (Listen und Anlegen im Bereich); was jemand mit Daten darf, regelt weiter die Rolle. „Einstellungen“ bleibt für Mandantenleiter und Administratoren immer sichtbar.

### Daten exportieren

Exportieren (Firmen- und Projektliste als CSV für Excel) ist ein Recht. Standard: Mandantenleiter und Administratoren dürfen, Vertrieb und Leser nicht. Unter **Einstellungen → Menüpunkte, Rechte & Benutzer** lässt es sich je Mandant für jede Rolle ändern und für einzelne Benutzer erlauben oder sperren. Ohne das Recht fehlt der Knopf „⇩ Exportieren“, und die API (`/api/export/…`) antwortet mit 403.

### Reiter selbst anordnen

Jeder Benutzer kann die Reiter einer Ansicht (Firmenkarte, Studio, Belege, Einstellungen) per Drag & Drop oder mit Alt + Pfeiltaste umsortieren, z. B. „Tagebuch“ ganz nach links. Die Reihenfolge gilt nur für ihn und wird gespeichert (`app.benutzer_reiter`); ↺ stellt die Standardreihenfolge wieder her. Der erste Reiter ist beim Öffnen aktiv.

### Terminbuchung und E-Mail-Signatur

Unter **Meine Einstellungen** (oben rechts) schaltet jeder Benutzer je Mandant eine eigene Buchungsseite `/buchen/<name>` ein: Arbeitszeiten, Dauern, Vorlauf. Kunden buchen dort ohne Anmeldung eine freie Zeit; frei ist, was in Uplift (alle Mandanten) nicht belegt ist. Der Termin steht sofort als Kundentermin im Tagebuch, bei bekannter E-Mail-Adresse an Person und Firma. Die E-Mail-Signatur je Mandant enthält auf Wunsch einen Knopf zur Buchungsseite und lässt sich nach Outlook kopieren. Details: [docs/terminbuchung.md](docs/terminbuchung.md).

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
- **Aufträge** sind gebundene Kosten. Jeder bekommt eine Auftragsnummer (A-1001 …), die der Lieferant auf der Rechnung angeben soll. Offen ist der Auftragswert abzüglich der schon zugeordneten Rechnungen. Ein abgeschlossener Auftrag ohne Rechnung zählt weiter mit seinem Wert; ein stornierter oder abgelehnter zählt nicht.
- **Geplante Kosten** sind Schätzungen ohne Auftrag.

Prognose = Ist + offene Aufträge + geplant. Sehen dürfen alle Benutzer des Mandanten, erfassen alle, die dort schreiben dürfen.

**Kostenfreigabe:** Jeder Mandant hat eine Freigabegrenze (Standard 500 € netto, ändern auf der Budget-Seite durch Mandantenleiter und Administratoren). Aufträge bis zur Grenze sind sofort freigegeben. Darüber werden sie beantragt: Die Projektleitung (verantwortlich im Projekt) bekommt eine Aufgabe im Tagebuch und gibt frei oder lehnt ab; das dürfen auch Mandantenleiter und Administratoren. Beantragte und abgelehnte Aufträge zählen nicht im Budget. Die Regeln prüft die Datenbank selbst (Trigger `app.auftrag_freigabe`).

### Belegeingang

Rechnungen als PDF oder Bild (höchstens 10 MB) hochladen, Angaben ergänzen und einem Projekt und Auftrag zuordnen; dabei entsteht die Rechnung im Projekt. Eine Rechnung lässt sich auch direkt im Projekt mit Beleg erfassen. Dateien liegen in der Datenbank (Tabelle `app.beleg`), dieselbe Datei kann je Mandant nur einmal hochgeladen werden. Bei Aufträgen mit Firmenkreditkarte oder Auslage schließt der zugeordnete Beleg den Auftrag ab. „Fehlende Belege“ listet freigegebene Aufträge, deren „Beleg bis“-Datum vorbei ist.

### Budget-Seite

Alle Projekte eines Mandanten mit Budget oder Kosten, gefiltert nach Jahr, Status und Projektart: Summen, Hinweise (über Budget, wartende Freigaben, fehlende Belege, Belege im Eingang), Ist-Kosten je Monat und je Kostenart.

### Studio und Foto-Schnittstelle für NAV

Studio verwaltet Fotos und andere Medien (JPG, PNG, WebP, GIF, TIF, HEIC, PSD/PSB, AI, EPS, PS, INDD, PDF, DOCX, MP4, M4V, MOV, MKV, AVI, WebM, MP3 und Altdateien mit Endung .file; auch Filme mit mehreren GB, Grenze `MEDIUM_MAX_GB`, Standard 20 GB) mit Artikelnummern, Schlagwörtern und Lizenzen. Ein Medium gehört einem Mandanten und kann weiteren Mandanten freigegeben werden. Der Rechtestatus ergibt sich aus den zugeordneten Lizenzen (gültig, läuft in 60 Tagen ab, abgelaufen, noch nicht gültig, keine Lizenz). Dateien bis 25 MB liegen in der Datenbank, größere in der Dateiablage (`DATEI_VERZEICHNIS`, auf dem Server das Volume `dateien`; gehört in die Server-Sicherung, nicht in den täglichen pg_dump).

Über `/api/v1` holt NAV (oder jedes andere System) die Fotos eines Mandanten ab, mit einem API-Schlüssel je Mandant (Studio → Schnittstelle, nur Mandantenleiter und Administratoren). Geliefert werden Medien aller Dateitypen mit Artikelnummer und gültiger Lizenz bis 25 MB. OpenAPI-Beschreibung: `/api/v1/openapi.json` (Kopie in [docs/openapi.json](docs/openapi.json)). Beschreibung für die NAV-Seite: [docs/schnittstelle-nav.md](docs/schnittstelle-nav.md).

### Dokumente und Medien in Aktivitäten

Im Projekt, im Tagebuch einer Firma, im Verkauf und in einer Anfrage lassen sich Dateien und ganze Ordner hochladen (Mails, PDFs, Bilder, Office-Dateien, je höchstens 25 MB; größere Dateien direkt in Studio). Jede Datei wird eine Aktivität „Dokument“ mit Datei und Ordnerpfad. Mit „In Studio übernehmen“ (im Projekt vorausgewählt, bei Firma, Person und Verkauf zuerst aus) gehen Bilder, Videos und PDFs stattdessen nach Studio, verbunden mit dem Datensatz; aus Anfragen nie. Einzelheiten: [docs/dokumente.md](docs/dokumente.md).

## Verkäufe und Anfragen

Verkäufe mit Stufen, Angebotspositionen und Verlustgrund; Anfragen aufgebaut wie in SuperOffice (Überblick, Suche, Erwähnungen, Nachrichten und Notizen, Eigenschaften; [docs/anfragen.md](docs/anfragen.md)). Jede Aktivität lässt sich mit einem Verkauf und einer Anfrage verbinden und erscheint dort. Einzelheiten: [docs/verkaeufe-anfragen.md](docs/verkaeufe-anfragen.md).

### Portal für Externe und Medien-Shop

Unter `/portal/<kürzel>` (z. B. `/portal/ol`) gibt es je Mandant eine eigene Seite für Externe. Lieferanten, Fotografen und Agenturen laden dort Medien mit Schlagwörtern hoch; die Uploads landen im Studio unter „Eingang von Externen“ und gehen erst nach „Übernehmen“ an NAV oder in den Shop. Kunden sehen im Shop alle Medien mit dem Haken „Im Shop für Kunden“ (geprüft, gültige Lizenz) und bestätigen vor jedem Download unsere Nutzungslizenz und die Bedingungen der Medienlizenz; jede Bestätigung wird mit Wortlaut gespeichert. Konten entstehen über die Registrierung im Portal (intern freigeben) oder intern mit Einladungslink. Aussehen (Titelbild, Logo, Farbe, Kollektionen), Gastzugang und das HTML zum Einbinden in die eigene Website stellt jeder Mandant unter **Einstellungen** ein. Mehr: [docs/portal-shop.md](docs/portal-shop.md).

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
