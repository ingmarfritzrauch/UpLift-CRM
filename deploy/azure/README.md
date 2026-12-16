# Uplift CRM in Azure

Ergebnis: Das CRM läuft unter einer eigenen `https://…azurecontainerapps.io`-Adresse im Rechenzentrum Frankfurt (`germanywestcentral`), geschützt durch ein Testzugang-Passwort, mit erfundenen Beispieldaten. Jede neue Version auf `main` wird nach grünen Tests automatisch ausgerollt.

## Einmalig einrichten

Du brauchst ein Azure-Abonnement, in dem du **Besitzer** bist (dasselbe Microsoft-Konto wie für Microsoft 365 geht, wenn ihr dort schon ein Abonnement habt; sonst unter portal.azure.com ein neues anlegen).

**1. Vorbereiten in der Cloud Shell (ca. 5 Minuten)**

Unter [portal.azure.com](https://portal.azure.com) oben das Symbol `>_` (Cloud Shell) öffnen, **Bash** wählen und diese Zeile einfügen:

```sh
curl -fsSL https://raw.githubusercontent.com/ingmarfritzrauch/UpLift-CRM/main/deploy/azure/vorbereiten.sh | bash
```

Das Skript legt die Ressourcengruppe `uplift-crm` an und erlaubt GitHub, nur darin zu arbeiten. Am Ende zeigt es drei Werte an.

Für Mailand statt Frankfurt: `curl … | ORT=italynorth bash`.

**2. Werte in GitHub eintragen**

Im Repository: *Settings → Secrets and variables → Actions*.

- Reiter **Variables** → *New repository variable*, dreimal: `AZURE_CLIENT_ID`, `AZURE_TENANT_ID`, `AZURE_SUBSCRIPTION_ID` mit den Werten aus Schritt 1.
- Reiter **Secrets** → *New repository secret*: `TESTZUGANG_PASSWORT`, ein selbst gewähltes Passwort mit mindestens 16 Zeichen. Damit meldet ihr euch später im Browser an (Benutzername beliebig).

**3. Erstes Ausrollen starten**

*Actions → Azure → Run workflow*. Der erste Lauf dauert etwa 10–15 Minuten, weil die Datenbank angelegt wird. Am Ende steht die Adresse in der Zusammenfassung des Laufs.

## Was angelegt wird

| Teil | Größe | Zweck |
| --- | --- | --- |
| Azure Database for PostgreSQL 16 | Burstable B1ms, 32 GB, 7 Tage Sicherung | Datenbank; nur aus Azure erreichbar, nur verschlüsselt |
| Azure Container Registry | Basic | speichert die gebauten Versionen |
| Azure Container Apps | 0,5 CPU, 1 GB, 0–1 Instanzen | die App; schläft ohne Zugriffe und wacht beim ersten Aufruf in einigen Sekunden auf |

Die laufenden Kosten liegen bei diesen Größen grob im Bereich von 20–30 € im Monat, überwiegend für die Datenbank. Den genauen Betrag zeigt Azure unter *Kostenverwaltung*. Alles liegt in der Ressourcengruppe `uplift-crm`; wer sie löscht, entfernt alles wieder.

## Datenschutz

Für Azure gilt der Datenschutznachtrag von Microsoft (DPA) über die Produktbedingungen. Ob das für euch ausreicht, sollte der Datenschutzbeauftragte bestätigen. Für die Testphase mit erfundenen Daten ist das unkritisch.

## Vor dem Echtbetrieb

- Anmeldung über Microsoft 365 statt Testbenutzer und Testzugang-Passwort.
- `BEISPIELDATEN` und `AUTH_MODUS=dev` entfernen; frische Datenbank ohne Beispieldaten.
- Datenbank nur über ein privates Netz statt „Zugriff aus Azure“ erreichbar machen, Sicherungsdauer verlängern.
- Eigene Domain, z. B. `crm.…`.
