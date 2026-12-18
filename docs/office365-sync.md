# Office-365-Sync für Kontakte und Termine

Wie der Synchronizer von SuperOffice: Uplift legt Kontakte und Termine im Exchange-Online-Postfach des Benutzers an.
**Standardmäßig aus**, einzuschalten je Benutzer unter Einstellungen → „Office 365 Sync“ (vom Benutzer selbst oder von
Mandantenleitern und Administratoren für die Benutzer ihres Mandanten).

## Was synchronisiert wird

| | Richtung | Wohin | Was |
|---|---|---|---|
| Kontakte | Uplift → Outlook | eigener Kontaktordner **„Uplift CRM“** | Personen der Firmen, die der Benutzer betreut, und Personen, mit denen er in den letzten 12 Monaten oder künftig einen Termin, ein Telefonat, eine Aufgabe oder einen Verkauf hat oder die er angelegt hat. Firmen, mit denen er so arbeitet, die aber keine solche Person haben, kommen als Firmenkontakt dazu. Ausgeschiedene Personen nicht. Höchstens 5000. |
| Termine | Uplift ↔ Outlook | Standardkalender | Termine und geplante Telefonate (mit Uhrzeit), bei denen er zuständig oder Teilnehmer ist, 30 Tage zurück bis 12 Monate voraus. Ohne Uhrzeit = ganztägig. |

- Uplift ist für Kontakte führend: Änderungen in Outlook werden beim nächsten Abgleich überschrieben, sobald sich der Datensatz im CRM ändert.
- Termine: Verschiebt der Benutzer einen Termin in Outlook oder ändert Titel oder Ort, übernimmt Uplift das. Wurde der Termin
  im CRM seit dem letzten Abgleich geändert, gewinnt das CRM. Mehrtägige Termine aus Outlook werden nicht zurückgeschrieben.
- Teilnehmer werden in Outlook nicht eingeladen (keine Einladungs-Mails); jeder Teilnehmer mit eingeschaltetem Sync bekommt den Termin in seinen eigenen Kalender.
- Löscht jemand einen Termin im CRM oder fällt eine Person aus der Auswahl, löscht Uplift den Eintrag in Outlook. Termine, die nur
  aus dem Zeitfenster fallen, bleiben in Outlook stehen. Löscht der Benutzer einen Eintrag in Outlook, legt Uplift ihn erst wieder an,
  wenn sich der Datensatz im CRM ändert.
- Ausschalten: Auf Wunsch entfernt Uplift alles, was es in Outlook angelegt hat (Kontaktordner und Termine).
- Der Abgleich läuft als der Benutzer: Die Row-Level-Security entscheidet, was er sieht, und nur das kommt in sein Postfach.
  Postfach ist immer die E-Mail-Adresse des Benutzers in Uplift, nie eine frei eingegebene Adresse.
- Abgleich alle `O365_SYNC_MINUTEN` (Standard 10) und sofort mit „Jetzt abgleichen“. Geschrieben wird nur, was sich geändert hat.

## Einrichtung durch die IT

Dieselbe App-Registrierung wie für SharePoint und die Anmeldung (`MS_CLIENT_ID`, `MS_CLIENT_SECRET`).

1. Entra ID → App-Registrierung → API-Berechtigungen → Microsoft Graph → **Anwendungsberechtigungen**:
   `Contacts.ReadWrite` und `Calendars.ReadWrite` hinzufügen.
2. **Nicht** tenantweit freigeben, sondern in Exchange Online auf die CRM-Benutzer beschränken
   ([RBAC for Applications](https://learn.microsoft.com/exchange/permissions-exo/application-rbac)):

   ```powershell
   Connect-ExchangeOnline
   # E-Mail-aktivierte Sicherheitsgruppe mit allen CRM-Benutzern
   New-DistributionGroup -Name "Uplift CRM Sync" -Type Security -Members ingmar@…, …
   New-ServicePrincipal -AppId <MS_CLIENT_ID> -ObjectId <Objekt-ID des Unternehmensanwendung> -DisplayName "Uplift CRM"
   New-ManagementScope -Name "Uplift CRM Sync" -RecipientRestrictionFilter "MemberOfGroup -eq '<DN der Gruppe>'"
   New-ManagementRoleAssignment -App <MS_CLIENT_ID> -Role "Application Contacts.ReadWrite" -CustomResourceScope "Uplift CRM Sync"
   New-ManagementRoleAssignment -App <MS_CLIENT_ID> -Role "Application Calendars.ReadWrite" -CustomResourceScope "Uplift CRM Sync"
   # Prüfen
   Test-ServicePrincipalAuthorization -Identity <MS_CLIENT_ID> -Resource ingmar@…
   ```

   Wichtig: Werden die Rechte zusätzlich in Entra ID mit Administratorzustimmung tenantweit erteilt, gelten sie für alle Postfächer.
   Für die Beschränkung die Graph-Berechtigungen in Entra ID nicht zustimmen, sondern nur über die Rollenzuweisungen oben vergeben.
3. Neue CRM-Benutzer in die Gruppe aufnehmen. Ohne Gruppe meldet Uplift „Kein Zugriff auf das Postfach … (RBAC for Applications)“.
4. Tenant-ID: Uplift nimmt die Tenant-ID aus der SharePoint-Einstellung eines Mandanten des Benutzers; sonst in der Einstellung eintragen.

## Technik

- `apps/api/src/o365-sync.ts` (Abgleich), `apps/api/src/o365.controller.ts` (Einstellungen), Migration `045_office365_sync.sql`
  (`app.o365_sync` je Benutzer, `app.o365_sync_eintrag` mit Outlook-ID und Prüfwert je Datensatz).
- Microsoft Graph mit Client-Credentials; Zeiten in „W. Europe Standard Time“. Uplift-Termine tragen die eigene Eigenschaft
  `UpliftId` (GUID `6b1c2f1e-6a51-4f0e-9a2d-3c8b5e7d9a10`).
- Test: `apps/api/test/office365-sync.test.mjs` mit einem kleinen Graph-Testserver.
