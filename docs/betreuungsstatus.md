# SaInt (Betreuungsstatus)

Misst laufend, ob eine Firma, ein Projekt oder ein Verkauf gut betreut ist – nach dem Vorbild der Aktivitätsmonitore in SuperOffice
(dort „SAINT“). Angezeigt wird ein Smiley:

| Smiley | Status | Bedingung |
|---|---|---|
| lachend (grün) | gut betreut | Aktivitäten im Zeitraum ≥ „gut betreut ab“ |
| neutral (gelb) | mittelmäßig | Aktivitäten im Zeitraum ≥ „mittel ab“ |
| weinend (rot) | vernachlässigt | darunter |

## Einstellungen je Mandant

Einstellungen → SaInt. Den Reiter und die Regeln sehen und ändern nur Administratoren (Ingmar, 18.12.2026); den Smiley sehen alle, die den Datensatz sehen. Je Bereich gibt es Regeln:

- **Firmen** je Firmenkategorie (z. B. Kunde Handel, Lieferant),
- **Projekte** je Projektart,
- **Verkäufe** je Kategorie der Firma des Verkaufs.

Eine Regel ohne Kategorie gilt für „alle übrigen“; eine Regel für die Kategorie geht vor. Je Regel: Zeitraum in Tagen (7–730),
Schwellen, welche Aktivitätsarten zählen (Termine, Telefonate, Aufgaben, Notizen, Dokumente) und ob nur erledigte zählen.
Gezählt wird nach dem Datum der Aktivität, von heute rückwärts; künftige Aktivitäten zählen nicht. Bei Firmen zählen auch
Aktivitäten ihrer Verkäufe. Abgeschlossene Projekte und verkaufte oder verlorene Verkäufe haben keinen Status.

Neue Mandanten bekommen eine Vorgabe: Firmen 90 Tage (gut ab 3, mittel ab 1), Projekte 30 Tage (3/1), Verkäufe 30 Tage (2/1),
gezählt werden Termine und Telefonate.

## Anzeige und Auswahl

- Smiley in den Listen (Firmen, Projekte, Verkäufe) und neben dem Namen auf Firmenkarte, Projekt und Verkauf; der Tooltip nennt
  Anzahl, Zeitraum, Schwellen und die letzte Aktivität.
- Filter „SaInt“ und „nur meine“ (Betreuer der Firma, Verantwortlicher des Projekts, Verkäufer) in allen drei Listen,
  bei Firmen zusätzlich nach Kategorie – z. B. „meine vernachlässigten Lieferanten“.
- API: `GET /api/firmen|projekte|verkaeufe?…&betreuung=gut|mittel|vernachlaessigt&meine=1`, Feld `betreuung` in Listen und
  Detail; Regeln unter `/api/betreuung/regeln`. Berechnet wird bei jedem Abruf in `app.betreuung()` (Migration 028).
