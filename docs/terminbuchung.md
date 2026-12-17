# Terminbuchung je Benutzer und E-Mail-Signatur

Wie mit einem Buchungsdienst (bisher Book my calendar) bekommt jeder Benutzer eine eigene Seite, auf der Kunden einen Termin buchen. Der Unterschied: Frei und belegt kommen direkt aus Uplift, und die Buchung steht sofort als Termin im Tagebuch. Ein externes Abo ist dafür nicht mehr nötig.

## Für jeden Benutzer: Meine Einstellungen

Oben rechts **Meine Einstellungen**. Alles gilt je Mandant: Wer für zwei Gesellschaften arbeitet, wechselt oben den Mandanten und stellt jede einzeln ein.

**Terminbuchung**

- **Buchungsseite eingeschaltet** und **Adresse** (`/buchen/lena-moser`, Vorschlag aus dem Namen; jede Adresse gibt es nur einmal).
- **Überschrift**, **Ort** (z. B. „Telefon oder Microsoft Teams“), **Einleitung**.
- **Dauer**: eine oder mehrere (15 bis 120 Minuten); der Kunde wählt.
- **Arbeitszeiten** je Wochentag, bis zu 4 Blöcke (z. B. 9–12 und 13–17 Uhr).
- **Startzeiten alle** 10/15/20/30/60 Minuten, **Puffer** vor und nach Terminen, **frühestens in … Stunden**, **höchstens … Tage im Voraus**, **Online-Termine je Tag**.

Frei ist, was in den Arbeitszeiten liegt und nicht belegt ist. Belegt sind alle offenen Termine und Telefonate, bei denen der Benutzer zuständig oder Teilnehmer ist, **in allen Mandanten**; ein Termin ohne Uhrzeit sperrt den ganzen Tag. Zeiten gelten in Europe/Berlin (auch für Meran).

**E-Mail-Signatur**

Gruß, Name, Position, Firma, Adresse, Telefon, Mobil, E-Mail, Website, Farbe und ein kleiner Zusatz (z. B. Pflichtangaben). Mit **Knopf zur Terminbuchung einfügen** erscheint ein farbiger Knopf („Termin mit mir vereinbaren“, Text änderbar), der zur eigenen Buchungsseite führt; nur solange die Seite eingeschaltet ist. **Signatur kopieren** legt sie formatiert in die Zwischenablage. In Outlook: Einstellungen › E-Mail › Signaturen › Neue Signatur › einfügen. **Als HTML-Datei** speichert sie zum Verteilen.

## Für Kunden: die Buchungsseite

`https://<server>/buchen/<adresse>`: Dauer wählen, Tag, Uhrzeit, dann Name und E-Mail (Pflicht), Telefon, Firma, Nachricht. Danach gibt es den Termin als Kalendereintrag (.ics). Öffentlich sind nur Name des Benutzers, Mandant, Überschrift, Ort, Einleitung und die freien Zeiten, keine Titel oder Kunden anderer Termine.

## Was im CRM entsteht

Ein **Kundentermin** beim Benutzer im Mandanten der Seite, Titel „Überschrift: Name (Firma)“, Ort der Seite, in der Beschreibung die Angaben des Kunden. Steht die E-Mail-Adresse bei einer Kontaktperson im Mandanten, hängt der Termin an Person und Firma. Der Termin ist als **online gebucht** gekennzeichnet (`aktivitaet.online_gebucht`). Zwei gleichzeitige Buchungen derselben Zeit sind ausgeschlossen (Sperre je Benutzer in der Datenbank).

Schutz: verstecktes Feld gegen Roboter, höchstens 5 Buchungen je Adresse in 10 Minuten.

Noch offen: Bestätigung per E-Mail an Kunde und Benutzer und ein Absage-Link (kommt mit dem Mailversand), Abgleich mit dem Outlook-Kalender (kommt mit der Microsoft-365-Anmeldung).

## Schnittstelle

| Aufruf | Anmeldung | Ergebnis |
|---|---|---|
| `GET /buchen/<adresse>` | keine | Buchungsseite |
| `GET /api/v1/buchen/<adresse>` | keine | Angaben der Seite, buchbarer Zeitraum |
| `GET /api/v1/buchen/<adresse>/zeiten?dauer=30` | keine | `{ dauer, tage: [{ datum, zeiten: ["09:00", …] }] }` |
| `POST /api/v1/buchen/<adresse>` | keine | `{ datum, beginn, dauer, name, email, telefon?, firma?, nachricht? }` → 201 mit `ics`; 409 wenn vergeben |
| `GET/PUT /api/ich/buchung?mandant=<id>` | Benutzer | eigene Buchungsseite |
| `GET/PUT /api/ich/signatur?mandant=<id>` | Benutzer | eigene Signatur, mit fertigem `html` und `text` |

## Technik

Migration `027_terminbuchung.sql`: Tabellen `app.benutzer_buchung` und `app.benutzer_signatur` (je Benutzer und Mandant, jeder pflegt nur seine eigenen; Mandantenleiter sehen die Buchungsseiten ihres Mandanten), öffentliche Funktionen `app.buchung_seite`, `app.buchung_belegt` (nur Zeiten), `app.buchung_anlegen` (prüft unter Sperre). Code: `apps/api/src/terminbuchung.ts` (Rechnen, Signatur), `terminbuchung.controller.ts`, `terminbuchung-seite.ts`; Oberfläche `apps/web/src/MeineEinstellungen.tsx`. Test `apps/api/test/terminbuchung.test.mjs`.
