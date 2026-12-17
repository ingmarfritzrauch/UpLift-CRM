# Anfragen (aufgebaut wie in SuperOffice)

Menü und Bedienung sind dem Anfragen-Bereich von SuperOffice CRM Online nachempfunden (Aufbau und Abläufe, keine fremden Marken oder Grafiken).
Migration `019_anfragen_wie_superoffice.sql`, Schnittstelle `apps/api/src/anfragen.controller.ts`, Oberfläche `apps/web/src/Anfragen.tsx`.

## Seitenleiste links

- **Neu** – neue Anfrage (Eigentümer ist vorbelegt mit dem angemeldeten Benutzer).
- **In Anfragen suchen** – Schnellsuche nach ID, Titel oder Firma; Enter öffnet den ersten Treffer.
- **Überblick**, **Anfrage suchen**, **Erwähnungen** (Zahl = ungelesene Erwähnungen).
- **Angeheftet** – gemerkte Suchen („Suche anheften“ in den Ergebnissen).
- **Registerkarten** – zuletzt geöffnete Anfragen, einzeln schließbar. Angeheftet und Registerkarten liegen im Browser, je Benutzer und Mandant.
- Mit ◧ lässt sich die Seitenleiste ausblenden.

## Überblick

Vier Spalten: **Nicht zugeordnete Anfragen** (offen, ohne Eigentümer), **Eigene unbearbeitete Anfragen** (offen, Eigentümer = ich),
**Meine Favoriten**, **Zuletzt eingegangene Anfragen**. Jede Spalte lässt sich umsortieren (neueste/älteste zuerst).
Eine Karte zeigt Typ-Symbol, Titel, ID, Firma und Status; **fett mit Punkt = ungelesen** (neu oder neue Nachricht eines anderen seit dem letzten Öffnen).

## Anfrage suchen

Reiter **Kriterien** und **Ergebnisse**. Kriterien bestehen aus Feld, Bedingung und Werten; Kriterien einer Gruppe gelten mit **UND**,
weitere Gruppen (Knopf **Oder**) mit **ODER**. Standard: Eigentümer ist „Ich“ und Status ist „Zu bearbeiten“ oder „Wiedervorlage“.
Felder: Eigentümer (auch „Ich“, „niemand“), Status, Anfragetyp, Kategorie, Priorität, Zugriffsstufe, Titel, Firma, Person,
Text in Nachrichten, Kundennummer, Lieferscheinnummer, Anfrage-ID, Erstellt, Zuletzt geändert, Bearbeitungsfrist.
Ergebnisse mit Vorschau rechts (beim Zeigen auf eine Zeile), Anzahl, Zurück, Suche anheften.

## Erwähnungen

Wer in einer **internen Notiz** `@` tippt, bekommt die Kollegen des Mandanten zur Auswahl. Erwähnte sehen die Notiz unter „Erwähnungen“
(alle oder nur ungelesene) und können sie als gelesen/ungelesen markieren.

## Anfragekarte

- Kopf: Typ-Symbol, Titel, Person und Firma, **ID**, ☆ Favorit, ↻ Aktualisieren, Stift (Bearbeiten), ⋮ mit **Annehmen** (ich werde Eigentümer),
  **Verknüpfen**, **Aufteilen** (gewählte Nachrichten in eine neue, verknüpfte Anfrage), **Zusammenführen** (andere Anfrage hierher, danach
  gelöscht; braucht das Löschrecht), **Drucken**, **Als ungelesen markieren**, **Als Spam markieren** (erledigt, aus allen Listen), **Löschen**.
- Darunter Projekt, Verkauf, Kategorie, Status.
- Reiter **Nachrichten**: Antworten, Allen antworten, Weiterleiten, Interne Notiz, „+ Eingang“ (z. B. Anruf des Kunden erfassen);
  alle auf-/zuklappen; Filter Alle / Nur extern / Nur intern / Nur markierte. Im Editor: An, Cc, Vorlage einfügen, **Stoppuhr für die
  aufgewendete Zeit** (anhaltbar), Sichtbarkeit Intern/Extern, Senden/Abbrechen. Jede Nachricht zeigt Absender, Zeit, aufgewendete Zeit,
  Art (Eingang, Beantwortet, Weitergeleitet, Interne Notiz) und lässt sich mit ⚑ markieren.
  **Senden speichert die Nachricht im Verlauf; der E-Mail-Versand kommt mit der Mail-Anbindung.**
- Reiter **Details** (ID, Erstellt, Bearbeitungsfrist, Zuletzt geändert, Abgeschlossen, Beantwortet am, Erstellt von, Wiedervorlage, Zugriffsstufe …),
  **Änderungsprotokoll** (wer hat wann was geändert; für alle, die die Anfrage sehen), **Verknüpfte Anfragen**, **Aktivitäten** (wie bisher, mit Datei-Upload;
  Dateien aus Anfragen gehen nie nach Studio).
- Seitenleiste rechts mit Symbolen: **Eigenschaften** (Anfragetyp, Status, Eigentümer, Kategorie, Kundennummer, Lieferscheinnummer, Priorität,
  Zugriffsstufe, Fertigstellung bis, Projekt, Verkauf – Änderungen werden sofort gespeichert), **Antwortvorlagen** (je Mandant, mit Platzhaltern
  `{vorname}`, `{person}`, `{firma}`, `{betreff}`, `{id}`, `{ich}`; aktuellen Text als Vorlage speichern), **Nachrichten** (kompakte Liste), **Anhänge**.

## Werte

- Status: **Zu bearbeiten**, **Wiedervorlage** (mit Zeitpunkt: morgen, in 3 Tagen, in 1 Woche oder frei), **Erledigt**.
  Alte Werte wurden umgesetzt: Neu/In Bearbeitung → Zu bearbeiten, Wartet → Wiedervorlage.
- Anfragetyp: Produktreklamation, Instandhaltung/Reparatur, Lead, Service, Optimierung, Bewerbung, Vertragsmanagement, Datenschutz,
  Stammdatenänderung, Bewertung (wie in Ingmars SuperOffice). Bisherige Reklamationen wurden Typ „Produktreklamation“.
- Priorität: Hoch (3 Tage bis zur Eskalation), Normal (7), Niedrig (14) – daraus die **Bearbeitungsfrist**.
- Zugriffsstufe: Intern, Extern. ID: fortlaufend ab 10001.

## API

- `GET /api/anfragen/auswahl` – Typen, Kategorien, Prioritäten mit Eskalationstagen, Status, Suchfelder und Bedingungen
- `GET /api/anfragen?mandant=…[&offen=1][&status=…][&spam=1]`, `?firma=`, `?verkauf=` oder `?projekt=`
- `POST /api/anfragen/suche` `{ mandant_id, gruppen: [[{ feld, op, werte }]] }`
- `GET /api/anfragen/erwaehnungen?mandant=…[&ungelesen=1]`, `PATCH /api/anfragen/erwaehnungen/:id` `{ gelesen }`
- `GET|PATCH|DELETE /api/anfragen/:id` (GET markiert als gelesen), `POST /api/anfragen`
- `POST /api/anfragen/:id/nachrichten` `{ art: eingang|antwort|weiterleitung|notiz, text, intern, an, cc, sekunden, erwaehnt: [benutzer_id] }`
- `PATCH /api/anfragen/:id/nachrichten/:nid` `{ markiert }`
- `POST /api/anfragen/:id/annehmen`, `/spam`, `PUT|DELETE /api/anfragen/:id/favorit`, `DELETE /api/anfragen/:id/gelesen`
- `GET /api/anfragen/:id/protokoll`
- `POST /api/anfragen/:id/verknuepfungen` `{ anfrage_id }`, `DELETE /api/anfragen/:id/verknuepfungen/:andere`
- `POST /api/anfragen/:id/zusammenfuehren` `{ anfrage_id }`, `POST /api/anfragen/:id/aufteilen` `{ betreff, nachrichten: [id] }`
- `GET|POST /api/antwortvorlagen?mandant=…`, `DELETE /api/antwortvorlagen/:id`

## Noch nicht übernommen

E-Mail-Versand und -Eingang (Postfach je Kategorie), KI-Antworthilfe/Zusammenfassung, FAQ veröffentlichen, Eigentümer-Gruppen
(z. B. „Facilitymanagement“), frei definierbare Zusatzfelder je Anfragetyp, Eskalation per Benachrichtigung.
