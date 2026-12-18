# Budgetanteile je Mitarbeiter und „Mein Budget“

Ziel (Besprechung mit dem Marketing, 18.12.2026): In Projekten geben viele Mitarbeiter auf verschiedenen Wegen Geld aus (Baumarkt,
Firmenkreditkarte, Auslage). Uplift ersetzt die Buchhaltung nicht, gibt aber mit wenig Aufwand einen möglichst genauen Budgetüberblick.

## Ablauf

1. **Anteile verteilen** – Projekt → „Kosten & Budget“ → „Budgetanteile je Mitarbeiter“ → „+ Anteil für Mitarbeiter“. Verteilen darf
   die Projektleitung (sowie Mandantenleiter und Administratoren).
2. **Ausgaben ankündigen** – das Marketing legt mit „+ Auftrag“ eine Ankündigung an und wählt den Mitarbeiter als Budgetinhaber.
   Sie zählt sofort als *verplant*, ob ein Beleg kommt oder nicht. „Beleg bis“ ist automatisch eine Woche später.
   Mitarbeiter können auch selbst ankündigen („Mein Budget“ → „Ausgabe ankündigen“). Über der Freigabegrenze wird beantragt.
3. **Ausgaben erfassen** – unter „Mein Budget“ (fürs Handy gebaut):
   - **Kassenbon fotografieren**: Das Foto geht in den Belegeingang (SharePoint), die KI liest Händler, Datum, Betrag brutto und MwSt.
     Ein Tipp aufs Projekt, fertig. Zu einer Ankündigung erfasst, ersetzt der Bon sie (die Ankündigung ist abgeschlossen).
   - **Ausgabe ohne Beleg**: Betrag brutto und MwSt eintragen; im Budget zählt netto. In der Projektkarte als „ohne Beleg“ markiert.
   - **Rechnungen per Mail weiterleiten**: siehe [rechnungen-per-mail.md](rechnungen-per-mail.md).
4. **Überblick** – jeder Mitarbeiter sieht je Projekt Anteil, verplant, ausgegeben, frei und eine Ampel:
   grün unter 80 %, gelb ab 80 %, rot ab 100 % (ausgegeben + verplant). Die Projektleitung sieht dasselbe je Mitarbeiter in der Projektkarte.
5. **Hinweise** (als Aufgabe im Tagebuch):
   - einmal je Anteil, sobald 80 % erreicht sind (nach einer Erhöhung des Anteils wieder);
   - eine Woche nach einer Ankündigung (Auslage oder Kreditkarte) ohne Beleg; erledigt sich, sobald der Bon erfasst oder die Ankündigung
     storniert ist. Aufträge mit Zahlweg „Rechnung an uns“ erinnert weiter der Belegeingang („Beleg fehlt“).

## Rechte

- Mitarbeiter mit Anteil dürfen in diesem Projekt eigene Ausgaben und Ankündigungen erfassen und eigene Bons hochladen, **auch mit der
  Rolle Leser**. Fremde Kosten ändern sie nicht.
- „Mein Budget“ steht für jeden im Menü (unabhängig von den Menüpunkten je Rolle), zeigt aber nur die eigenen Anteile.

## Technik

- Migration `050_budgetanteile.sql`: `app.projekt_anteil`, Spalten `inhaber_id`, `ohne_beleg`, `erinnert_am` an `app.projekt_kosten`,
  Sicht `app.anteil_stand`, Funktion `app.beleg_erinnerungen()` (stündlich und bei jedem Aufruf von „Mein Budget“).
- API: `GET /api/mein-budget`, `POST /api/mein-budget/bon` (Datei im Anfragekörper), `POST /api/mein-budget/ausgabe`,
  `POST /api/mein-budget/ankuendigung`, `POST /api/mein-budget/ankuendigung/:id/storno`, `PUT|DELETE /api/projekte/:id/anteile/:benutzer`.
- Ohne `ANTHROPIC_API_KEY` funktioniert alles, nur trägt der Mitarbeiter die Angaben vom Bon selbst ein.
