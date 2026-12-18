# KI-Hilfe mit geführten Klicks, Schulungen und Neuerungen

Statt eines Handbuchs: Oben in der Kopfzeile steht in jedem Bereich das **„?“** (auch Taste **F1**).

1. Der Benutzer schreibt oder spricht seine Frage („Wie lege ich einen Termin an?“).
2. Die KI fragt nach, wenn es mehrere Wege gibt oder etwas unklar ist.
3. Dann führt sie wie in einer Live-Schulung: Ein orangefarbener **Ring** zeigt auf genau ein Element, daneben sagt eine
   **Sprechblase**, was dort zu tun ist und warum. Auf Wunsch wird es **vorgelesen**.
4. Der Benutzer **klickt selbst**. Danach schaut die Hilfe neu auf den Bildschirm und zeigt den nächsten Schritt.
   Klickt er woanders hin, plant sie von dort aus weiter.
5. Am Ende sagt sie in einem Satz, was erreicht ist.

Sprachen: **Deutsch und Italienisch** (Umschalter DE · IT oben in der Hilfe). Die Oberfläche bleibt deutsch; auf Italienisch
nennt die Hilfe Knöpfe so, wie sie auf dem Bildschirm stehen, und erklärt sie auf Italienisch.

## Schulungen und „Neu in Uplift“

Dieselbe Führung trägt die **Schulungen** (Reiter „Schulungen“): Kurse wie „Erste Schritte“, „Verkauf“, „Anfragen“,
„Projekte und Kosten“, „Studio“ und für Administratoren „Verwaltung“. Jede Lektion hat ein festes Lernziel; die KI führt
aktiv dorthin und erklärt bei jedem Schritt, wozu er gut ist. Abgeschlossene Lektionen werden je Benutzer gespeichert
(`app.hilfe_fortschritt`, Migration 029) und als Fortschritt angezeigt.

**Neuerungen** erscheinen jedem Benutzer einmal als Band „Neu in Uplift“ und im Reiter „Neu“. „Zeigen“ startet eine
geführte Vorstellung der neuen Funktion.

Inhalte pflegen: `apps/api/src/hilfe-inhalt.ts` (Grundwissen `WISSEN`, `KURSE`, `NEUERUNGEN`). Bei jeder neuen Funktion
eine Neuerung mit Titel und Text auf Deutsch und Italienisch und einem Lernziel eintragen.

## Technik

- Oberfläche: `apps/web/src/Hilfe.tsx`. Bei jedem Schritt sammelt sie die sichtbaren Bedienelemente (Knöpfe, Reiter,
  Felder, Menüpunkte) mit ihrer Beschriftung und gibt ihnen kurze IDs (`e12 | Hauptbereich | Knopf | Speichern`).
- Server: `POST /api/hilfe/frage` fragt die Claude API (Anthropic) und bekommt eine feste JSON-Antwort
  (`rueckfrage`, `schritt` mit Element-ID, `antwort`, `fertig`). Nur IDs aus der Liste werden hervorgehoben.
  `GET /api/hilfe` liefert Kurse, Neuerungen und den eigenen Fortschritt, `PUT/DELETE /api/hilfe/fortschritt` speichert
  bzw. setzt ihn zurück.
- Modell: `HILFE_MODELL`, Standard `claude-opus-5-5`; erster Schritt mit mehr Überlegung (verstehen, planen), Folgeschritte
  schnell. Bremse: höchstens 60 Schritte je Benutzer in 10 Minuten.
- Stimme: Vorlesen über die Sprachausgabe des Browsers (läuft auf dem Gerät). Frage sprechen über die Spracherkennung des
  Browsers, wo vorhanden (Chrome/Edge schicken die Sprache dafür an Google; der Knopf ist freiwillig).

## Datenschutz

An Anthropic gehen: die Frage, das Gespräch und die **Beschriftungen** der sichtbaren Elemente. Dazu können Namen gehören,
die gerade auf dem Bildschirm stehen (z. B. Firmen in einer Liste). Was in Textfelder getippt wurde, wird nicht geschickt.
Ohne `ANTHROPIC_API_KEY` ist die Hilfe aus; Schulungen und Neuerungen sind dann sichtbar, die Führung nicht.

## Einrichten

`ANTHROPIC_API_KEY` in der `.env` des Servers setzen (Schlüssel aus der Claude Console, console.anthropic.com).
