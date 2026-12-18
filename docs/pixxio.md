# Medien aus pixx.io übernehmen

Uplift holt die Bilder, Videos und PDFs aus pixx.io über die offizielle API und legt sie in Studio ab. Es kommen die
**Originaldateien ohne Umwandlung** (`downloadType: original`) und ihre Angaben:

| pixx.io | Studio |
|---|---|
| Titel (subject), sonst Dateiname | Titel |
| Beschreibung | Beschreibung |
| Urheber (creator) | Urheber |
| Schlagwörter | Schlagwörter |
| ein Metadatenfeld nach Wahl, z. B. „Artikelnummer“ (mehrere durch Komma oder Semikolon) | Artikelnummern (nur aus diesem Feld; Ziffern im Dateinamen sind in pixx.io oft Bildnummern) |
| Lizenzfreigaben mit Ablaufdatum | Lizenzen (eine je Freigabe und Ablaufdatum, „Aus pixx.io übernommen“) |

Dateien **ohne** Lizenzfreigabe wären in Uplift gesperrt (ohne gültige Lizenz kein Shop, keine NAV-Schnittstelle). Dafür lässt sich
in den Einstellungen eine Uplift-Lizenz wählen, die solche Dateien bekommen, z. B. „Eigene Fotos, unbefristet“.

## Einrichten (einmal, auf dem Server)

1. In pixx.io als Admin: Einstellungen → Verwaltung → API → API-Key → „Neuen Key erstellen“. Einen Benutzer zuweisen, der **alle**
   Dateien sehen und herunterladen darf, denn der Schlüssel hat genau dessen Rechte. Optional auf die IP-Adresse des Servers beschränken.
2. Auf dem Server in `/etc/uplift/app.env`: `PIXXIO_URL=https://<mediaspace>.pixxio.media` und `PIXXIO_API_KEY=<Schlüssel>`, dann neu starten.
   Der Schlüssel gehört nicht in Mails, Chats oder ins Repository.

## Übernehmen (je Mandant)

Einstellungen → **pixx.io** (Mandantenleiter und Administratoren):

1. Ordner wählen (mit Unterordnern) oder den ganzen Mediaspace, das Feld mit der Artikelnummer und die Lizenz für Dateien ohne Freigabe.
2. **Probelauf**: zeigt, wie viele Dateien kommen, welche Metadatenfelder es gibt (mit Beispielwert) und wie die ersten Dateien in
   Studio aussähen. Es wird nichts angelegt.
3. **Übernahme starten**: läuft im Hintergrund, die Seite zeigt den Stand. Abbrechen ist jederzeit möglich.

Ein weiterer Lauf legt nichts doppelt an: Er aktualisiert Angaben und Lizenzen und lädt eine Datei nur neu, wenn sie sich in pixx.io
geändert hat (MD5). Liegt dieselbe Datei schon von Hand in Studio, wird sie verknüpft statt doppelt angelegt. Von Hand vergebene
Lizenzen bleiben. So kann man bis zur Umstellung beliebig oft nachziehen.

Nicht übernommen werden Dateitypen, die Studio nicht kennt (die Liste der Meldungen nennt sie), und Dateien über der Höchstgröße
(`MEDIUM_MAX_GB`). pixx.io erlaubt 167 Aufrufe je 10 Sekunden und 50.000 am Tag; bei „zu viele Anfragen“ wartet Uplift und versucht es erneut.
