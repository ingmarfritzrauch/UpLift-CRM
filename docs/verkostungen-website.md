# Verkostungen auf der Website

Termine mit der Terminart **Verkostung** erscheinen je Mandant automatisch auf der eigenen Internetseite (zum Beispiel GourmetScouts). Gepflegt wird nur im CRM; die Website liest die Termine bei jedem Aufruf.

## Im CRM

1. Termin anlegen, **Terminart: Verkostung** wählen. Der Haken **Auf der Website zeigen** ist bei neuen Verkostungen gesetzt; ohne Haken bleibt die Verkostung intern (etwa solange sie nicht bestätigt ist).
2. Als **Firma** den Markt wählen. Name und Adresse der Firma erscheinen auf der Website, **Ort** ergänzt sie (zum Beispiel „An der Frischetheke“).
3. Optional einen **Text für die Website** schreiben.

Öffentlich sind nur Titel, Datum, Uhrzeit, Ort, Name und Adresse der Firma und der Text für die Website. Beschreibung, Personen, Zuständige und Teilnehmer bleiben im CRM.

Unter **Einstellungen → Verkostungen auf der Website** schaltet ein Mandantenleiter oder Administrator die Veröffentlichung je Mandant ein, legt die **Kennung** für die Adresse (zum Beispiel `gourmetscouts`) und die Überschrift fest und kopiert den Code zum Einbinden.

## Auf der Website

Den Code an die Stelle der Seite setzen, an der die Termine stehen sollen:

```html
<div data-uplift-verkostungen></div>
<script src="https://<uplift-server>/api/v1/website/gourmetscouts/verkostungen.js" async></script>
```

Das Skript schreibt die kommenden Verkostungen (180 Tage) als Karten in das Element. Aussehen über die Klassen `upl-vk-*` anpassbar; `data-anzahl="5"` begrenzt die Liste.

Wer die Liste selbst gestalten will (etwa im Seitenbaukasten), liest das JSON:

| Aufruf (ohne Anmeldung) | Ergebnis |
|---|---|
| `GET /api/v1/website/<kennung>/verkostungen` | JSON, kommende 180 Tage |
| `GET /api/v1/website/<kennung>/verkostungen?von=2027-01-01&bis=2027-03-31` | Zeitraum, höchstens 400 Tage |
| `GET /api/v1/website/<kennung>/verkostungen.ics` | Kalender zum Abonnieren |
| `GET /api/v1/website/<kennung>/verkostungen.js` | Skript zum Einbinden |

```json
{
  "kennung": "gourmetscouts", "ueberschrift": "Verkostungen im Markt", "von": "2027-01-01", "bis": "2027-06-30",
  "stand": "2026-12-17T20:00:00.000Z", "anzahl": 1,
  "verkostungen": [{
    "id": "…", "titel": "Verkostung Südtiroler Speck", "datum": "2027-01-04", "beginn": "10:00", "ende": "16:00",
    "markt": "Delikatessen Vogt", "adresse": { "strasse": "Ehrenstraße 21", "plz": "50672", "ort": "Köln", "land": "DE" },
    "ort": "An der Frischetheke", "text": "Speck aus Naturns direkt vom Stück probieren.", "geaendert_am": "…"
  }]
}
```

Die Antworten erlauben den Abruf von jeder Website (CORS `*`) und dürfen 5 Minuten (JSON), 15 Minuten (Kalender) und 1 Stunde (Skript) zwischengespeichert werden. Unbekannte oder ausgeschaltete Kennung: `404`. Der Testzugang (Basic-Auth) gilt für `/api/v1` nicht.

## Technik

Migration `024_verkostungen_website.sql`: Spalten `terminart`, `website`, `website_text` an `app.aktivitaet` (nur Termine; veröffentlicht werden nur Verkostungen), Tabelle `app.website_termine` (Einstellung je Mandant, ändern nur Mandantenleiter und Administratoren), öffentliche Funktionen `app.website_mandant()` und `app.website_verkostungen()`, die nur die freigegebenen Felder liefern. Code: `apps/api/src/website.controller.ts`, Test `apps/api/test/website.test.mjs`.
