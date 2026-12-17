# Portal für Externe und Medien-Shop

## Wer nutzt was

| Rolle | Was sie im Portal tun |
|---|---|
| Lieferant, Fotograf/in, Agentur | Medien hochladen (JPEG, PNG, WebP, PDF, MP4, höchstens 32 MB) mit Pflicht-Schlagwörtern, optional Artikelnummern, Titel, Urheber, Beschreibung. Eigene Uploads ändern oder zurückziehen, solange sie in Prüfung sind. |
| Kunde | Im Shop alle freigegebenen Medien sehen, suchen und nach Bestätigung der Nutzungslizenz herunterladen. |

Adresse: `https://<server>/portal/<kürzel>`, z. B. `/portal/ol` für Oberland GmbH, `/portal/fg` für Fleigro GmbH.

Zusammenarbeit in Verkäufen und Projekten (Einkaufspreise, Spezifikationen, Analysen, Projektpartner): siehe [zusammenarbeit-externe.md](zusammenarbeit-externe.md).

## Zugang

- **Registrierung im Portal:** Das Konto ist „beantragt“. Im Studio unter **Externe & Portal** freigeben oder ablehnen.
- **Intern anlegen:** Studio → Externe & Portal → „Anlegen und einladen“. Das Konto ist gleich freigegeben; der Einladungslink (7 Tage, einmal benutzbar) wird angezeigt und muss selbst verschickt werden (noch kein Mailversand). Derselbe Knopf „Einladungslink“ dient zum Zurücksetzen eines vergessenen Passworts.
- **Sperren:** beendet offene Sitzungen sofort.
- Passwörter: mindestens 10 Zeichen, gespeichert als scrypt-Hash. Nach 5 Fehlversuchen 15 Minuten Sperre; zusätzlich höchstens 20 Anmeldeversuche je IP in 10 Minuten.
- **Zwei-Faktor-Anmeldung (Authenticator-App, TOTP)** ist Pflicht für Lieferanten, Fotografen, Agenturen, Projektpartner und jedes Konto, das zu einem Verkauf oder Projekt eingeladen ist (auch Shop-Kunden). Reine Shop-Kunden melden sich weiter nur mit Passwort an.
  - Eingerichtet wird die App nur über den persönlichen Einladungslink: Passwort festlegen → QR-Code scannen (oder Schlüssel eintippen) → ersten Code eingeben. Erst dann gelten Passwort und App, und der Link ist verbraucht. Wer nur das Passwort hat, kann keine App koppeln.
  - Jede Anmeldung: E-Mail + Passwort, danach 6-stelliger Code (Vorgang 5 Minuten, höchstens 5 Versuche, jeder Code nur einmal). Falsche Codes zählen wie falsche Passwörter (Sperre).
  - Wird ein Shop-Kunde zu einem Projekt eingeladen, endet seine Sitzung ohne zweiten Faktor; die Einladung liefert den Link zum Koppeln. Beim Freigeben eines selbst registrierten Lieferanten oder Fotografen kommt der Link ebenfalls gleich mit.
  - Neues Handy: Einstellungen › Externe › „Zwei-Faktor zurücksetzen“ (nur wer im Mandanten schreiben darf). Passwort, App und Sitzungen gelten dann nicht mehr; die Person richtet beides über den neuen Link neu ein.
  - Das Geheimnis liegt in `extern_konto.totp_secret` und ist für die Anwendung (Rolle `crm_app`) wie der Passwort-Hash unsichtbar; geprüft wird über `app.portal_*`-Funktionen (Migration 031).
- **Jeder Mandant hat sein eigenes Portal** unter `/portal/<kürzel>` (z. B. `/portal/ms`, `/portal/ar`, `/portal/ol`, `/portal/fg`) mit seinem Erscheinungsbild aus Einstellungen › Shop & Portal: Titelbild und Logo auf der Anmeldeseite und als Band über Zusammenarbeit und Uploads, Mandantenfarbe für Knöpfe, Kopfleiste und Markierungen, Titel „Portal <Mandant>“ (der Shop behält seinen eigenen Titel).
- Externe sind keine CRM-Benutzer. Sie erreichen die Datenbank nur über die Funktionen `app.portal_*`.

## Uploads von Externen

- Landen im Studio des Mandanten mit Status **in Prüfung** (Reiter „Eingang von Externen“).
- **Übernehmen** → normales Medium; geht an NAV (mit Artikelnummer und gültiger Lizenz) und, mit Haken „Im Shop für Kunden“, in den Shop.
- **Ablehnen** mit Grund; den Grund sieht der Absender im Portal.
- Hat das Konto eine **Lizenz für Uploads** (z. B. Rahmenvertrag mit dem Fotografen), bekommt jeder Upload sie automatisch zugeordnet.

## Shop

- Sichtbar ist ein Medium, wenn: Haken „Im Shop für Kunden“, geprüft, gültige Lizenz, und es gehört dem Mandanten des Kunden oder ist ihm zugeordnet.
- **Nutzungslizenz:** unser Text je Mandant (Einstellungen → Nutzungslizenz & Downloads, Mandantenleiter und Administratoren). Jede Änderung ist eine neue Fassung; ältere bleiben gespeichert. Ohne Nutzungslizenz kann niemand herunterladen.
- **Download:** Der Kunde sieht die Bedingungen der Medienlizenz (Rechteinhaber, Bildnachweis, Kanäle, Laufzeit) und die aktuelle Nutzungslizenz, hakt die Bestätigung an und lädt herunter. Gespeichert werden Kunde, Medium, Fassung der Nutzungslizenz, Wortlaut der Medienlizenz, Zweck, IP und Zeit. Die Bestätigung gilt 24 Stunden für dieses Medium. Gibt es inzwischen eine neue Fassung, muss neu bestätigt werden.
- Übersicht aller Downloads: Einstellungen → Nutzungslizenz & Downloads.
- **Sammelkorb:** Mit ★ sammelt der Kunde Medien (höchstens 50), bestätigt einmal für alle und lädt sie als ZIP-Paket. Jede Bestätigung wird einzeln gespeichert.

## Aussehen und Einbindung (Einstellungen → Medien-Shop)

Die Verwaltung von Portal und Shop liegt unter **Einstellungen** (nicht mehr im Studio). Jeder Mandant stellt dort selbst ein:

- **Aussehen** wie ein Bildportal: großes Titelbild mit Logo, Titel, Begrüßung und Suche; darunter Kollektionen als Kacheln und alle Medien als Raster
  mit Detailansicht (vor/zurück, Reiter Info und Herunterladen). Akzentfarbe, Logo (≤ 1 MB) und Titelbild (≤ 5 MB) als PNG, JPEG oder WebP.
- **Shop geöffnet** und **Gäste**: Mit Gästen öffnet der Shop direkt; stöbern geht ohne Anmeldung, herunterladen nur mit freigegebenem Konto.
- **Kollektionen:** Name, Schlagwort oder Marke, Beschreibung, Reihenfolge. Eine Kollektion zeigt alle Shop-Medien mit diesem Schlagwort oder dieser Marke.
- **Einbindung in die Website:** fertiges HTML zum Kopieren – iframe (`/portal/<kürzel>?einbettung=1`, kompakte Ansicht; das Skript
  `/portal/einbetten.js` passt die Höhe an), Textlink oder Knopf. Den iframe zeigen Browser nur auf den eingetragenen Websites
  (`Content-Security-Policy: frame-ancestors`), z. B. `https://www.oberland.example`.

Ändern dürfen Mandantenleiter und Administratoren, alle anderen sehen die Einstellungen nur.

## Betrieb

- Solange der Testzugang (`TESTZUGANG_PASSWORT`) aktiv ist, liegt auch das Portal dahinter. Mit `PORTAL_OEFFENTLICH=1` sind `/portal/…` und `/api/portal/…` ohne dieses Passwort erreichbar (eigene Anmeldung bleibt).
- Sitzungs-Cookie `upl_portal`: HttpOnly, 12 Stunden; im Betrieb `SameSite=None; Secure`, damit die Anmeldung auch im eingebetteten Shop funktioniert (sonst `SameSite=Lax`). Schreibende Anfragen brauchen zusätzlich den Kopf `X-Portal: 1`.

## Noch offen

- Mailversand (Einladung, Benachrichtigung bei neuer Registrierung oder neuem Upload).
- Vorschaubilder im Shop sind die Originaldatei; verkleinerte Vorschau mit Wasserzeichen folgt.
- Bestätigung der Datenschutzhinweise verweist noch auf keinen Text.
