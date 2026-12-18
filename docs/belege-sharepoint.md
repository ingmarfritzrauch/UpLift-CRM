# Belege in SharePoint

Belege (Rechnungen, Quittungen) liegen nicht in Uplift, sondern in einer SharePoint-Bibliothek des jeweiligen Mandanten. Uplift speichert nur die Angaben zum Beleg, den Ort in SharePoint (Tenant, Laufwerk, Element-ID) und die Prüfsumme (SHA-256). Beim Öffnen vergleicht Uplift die Prüfsumme. Wurde die Datei in SharePoint verändert, zeigt Uplift sie nicht an und meldet das.

## Einmalig: App-Registrierung (IT)

1. In Entra ID eine App-Registrierung „Uplift CRM“ anlegen, **mehrinstanzenfähig**, wenn Mandanten in verschiedenen Microsoft-365-Tenants liegen. Es ist dieselbe App-Registrierung, die später auch die Anmeldung übernimmt.
2. API-Berechtigung **Microsoft Graph → Anwendungsberechtigung → Sites.Selected**. Mehr nicht.
3. Einen geheimen Clientschlüssel anlegen. Auf dem Server in `/etc/uplift/app.env`: `MS_CLIENT_ID` (Anwendungs-ID) und `MS_CLIENT_SECRET`.

## Je Mandant: Website freigeben (Admin des Tenants)

1. Administratorzustimmung für die App im Tenant des Mandanten erteilen.
2. Eine SharePoint-Website (z. B. `https://firma.sharepoint.com/sites/Belege`) mit einer Bibliothek „Belege“ anlegen.
3. Der App Schreibrecht für **nur diese Website** geben (Sites.Selected), z. B. mit PnP PowerShell:

   ```powershell
   Grant-PnPAzureADAppSitePermission -AppId <MS_CLIENT_ID> -DisplayName "Uplift CRM" -Site https://firma.sharepoint.com/sites/Belege -Permissions Write
   ```

4. Empfohlen: In der Bibliothek dürfen Benutzer nur lesen. Eine Aufbewahrungsrichtlinie (Microsoft Purview) verhindert, dass Belege an Uplift vorbei geändert oder endgültig gelöscht werden.

## In Uplift

**Einstellungen → Belege in SharePoint** (Mandantenleiter oder Administrator): Tenant-ID, Adresse der Website, Name der Bibliothek und Ordner (Standard `Uplift/Belege`). Beim Speichern prüft Uplift den Zugriff und nennt bei einem falschen Namen die vorhandenen Bibliotheken.

Ablage: `<Ordner>/<Jahr>/<Monat>/<Kurz-ID>_<Dateiname>`. Vorhandene Dateien werden nie überschrieben. Dateien über 4 MB werden in Teilen hochgeladen.

Wird ein Beleg in Uplift gelöscht (nur solange er keiner Rechnung zugeordnet ist), löscht Uplift auch die Datei in SharePoint. Dort greifen Papierkorb und Aufbewahrungsrichtlinie.

## Ohne SharePoint

- **Echtbetrieb:** Uplift nimmt keine Belege an, bis die Ablage für den Mandanten eingerichtet ist.
- **Testzugang** (`AUTH_MODUS=dev`): Belege landen in der Dateiablage auf dem Server. Für den Testserver empfiehlt sich eine eigene Test-Website, getrennt von den echten Bibliotheken.

## Ausgehende Verbindungen

HTTPS (443) zu `login.microsoftonline.com`, `graph.microsoft.com` und `*.sharepoint.com` (Downloads und Uploads in Teilen gehen direkt dorthin).
