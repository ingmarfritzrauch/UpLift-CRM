# Uplift CRM auf einem IONOS-Server

Ergebnis: Das CRM läuft auf einem eigenen Server in einem deutschen Rechenzentrum unter `https://…`, geschützt durch ein Testzugang-Passwort, mit erfundenen Beispieldaten. Jede neue Version auf `main` wird nach grünen Tests automatisch ausgerollt.

Auf dem Server laufen vier Container (Docker Compose):

| Container | Aufgabe |
| --- | --- |
| `db` | PostgreSQL 16, nur intern erreichbar |
| `app` | Uplift CRM (Server und Oberfläche) |
| `caddy` | HTTPS mit automatischem Zertifikat, leitet http auf https um |
| `sicherung` | täglich eine Datenbanksicherung nach `/opt/uplift-crm/sicherungen`, 14 Tage aufbewahrt |

## Einmalig einrichten

**1. Server bestellen**

Bei IONOS einen **VPS Linux** mit **Ubuntu 24.04** und mindestens **2 GB RAM** bestellen, Rechenzentrum Deutschland. Im IONOS-Kundenbereich den **Auftragsverarbeitungsvertrag** abschließen. Notieren: IP-Adresse und root-Passwort (stehen im Cloud Panel beim Server).

**2. Optional: eigene Adresse**

Für eine Adresse wie `crm.eure-domain.de`: in der DNS-Verwaltung (bei IONOS unter *Domains & SSL*) einen **A-Record** `crm` auf die IP des Servers anlegen. Ohne eigene Adresse bekommt der Server automatisch `https://<ip-mit-bindestrichen>.sslip.io`.

**3. Server einrichten (ca. 5 Minuten)**

Am Mac im Programm *Terminal* (unter Windows: *PowerShell*) anmelden:

```sh
ssh root@<IP-des-Servers>
```

Dann diese Zeile einfügen (mit eigener Adresse: `… | DOMAIN=crm.eure-domain.de bash`):

```sh
curl -fsSL https://raw.githubusercontent.com/ingmarfritzrauch/UpLift-CRM/main/deploy/ionos/einrichten.sh | bash
```

Das Skript installiert Docker, schaltet die Firewall auf SSH, HTTP und HTTPS, legt Zufallspasswörter an und startet die Datenbank. Am Ende zeigt es:

- zwei Werte und einen Schlüsselblock für GitHub,
- das **Testzugang-Passwort** – bitte notieren.

Das Skript darf jederzeit erneut laufen; Daten und Passwörter bleiben erhalten.

**4. Werte in GitHub eintragen**

Im Repository: *Settings → Secrets and variables → Actions*.

- Reiter **Variables**: `IONOS_HOST` und `IONOS_SSH_HOSTKEY` mit den angezeigten Werten.
- Reiter **Secrets**: `IONOS_SSH_KEY` mit dem ganzen Schlüsselblock von `-----BEGIN` bis `END … KEY-----`.

**5. Erstes Ausrollen**

*Actions → IONOS → Run workflow*. Nach wenigen Minuten ist das CRM unter der angezeigten Adresse erreichbar. Der Browser fragt nach dem Testzugang-Passwort (Benutzername beliebig).

## Sicherheit

- Der Schlüssel für GitHub darf auf dem Server nur eine neue Version einspielen (`ausrollen.sh`), keine anderen Befehle ausführen.
- Die Zugangsdaten liegen nur auf dem Server in `/opt/uplift-crm/.env`, nicht in GitHub.
- Sicherheitsupdates von Ubuntu werden automatisch eingespielt.
- Empfohlen: im IONOS Cloud Panel die Anmeldung als root per Passwort durch einen eigenen SSH-Schlüssel ersetzen.

## Vor dem Echtbetrieb

- Anmeldung über Microsoft 365 statt Testbenutzer und Testzugang-Passwort.
- In `.env` `AUTH_MODUS`, `TESTZUGANG_PASSWORT` und `BEISPIELDATEN` entfernen und mit leerer Datenbank neu beginnen.
- Sicherungen zusätzlich außerhalb des Servers ablegen (z. B. IONOS Backup oder S3-Speicher).
- Eigene Adresse unter eurer Domain.

## Nützliche Befehle auf dem Server

```sh
cd /opt/uplift-crm
docker compose ps                 # läuft alles?
docker compose logs --tail 50 app # Meldungen der App
docker compose restart app        # App neu starten
```
