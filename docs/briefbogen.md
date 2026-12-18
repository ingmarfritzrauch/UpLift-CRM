# Briefbogen & Fußzeile

Jedes Angebot (PDF) bekommt unten eine Fußzeile des Mandanten: Handelsregister,
Geschäftsführung, Steuernummer, USt-IdNr., bis zu zwei Bankverbindungen und
rechts die Siegel/Zertifikate. Ohne diese Felder steht der freie Text mittig
(z. B. Merano Speck, zweisprachig).

- Pflege: Einstellungen › „Briefbogen & Fußzeile“ (sehen alle, ändern nur
  Mandantenleitung und Admin).
- Gesellschaft: Albert Rauch und R&S sind ein Mandant. Die Fußzeile kann je
  Gesellschaft (Feld des Kundenkontos) hinterlegt werden; ein Angebot nimmt die
  Fußzeile der Gesellschaft seines Kundenkontos, sonst den Standard (`''`).
- Siegel gelten für alle Gesellschaften des Mandanten (PNG, JPEG, WebP, je 1 MB,
  max. 12). Im PDF werden sie in ein gleich großes Feld (28 × 28 pt) eingepasst,
  damit sie alle gleich groß wirken. WebP erscheint nur in der Oberfläche, nicht
  im PDF.
- Tabellen: `app.briefbogen` (Schlüssel Mandant + Gesellschaft),
  `app.briefbogen_siegel` (Migration 019; die Bilder selbst liegen seit
  Migration 041 in der Dateiablage, in der Tabelle steht nur die Prüfsumme). Beispieldaten: `db/seed/009_briefbogen.sql`
  (Siegel sind Ausschnitte aus einem Screenshot und sollten durch Originale
  ersetzt werden).
- API: `GET/PUT /api/briefbogen`, `POST /api/briefbogen/:mandant/siegel`,
  `GET/DELETE /api/briefbogen/siegel/:id`.
