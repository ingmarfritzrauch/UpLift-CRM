# Rechnungen und Bestellbestätigungen per Mail

Mitarbeiter leiten Rechnungen oder Bestellbestätigungen (z. B. von Online-Shops) an ein Postfach weiter, z. B. `belege@firma.de`.
Uplift ruft das Postfach alle 5 Minuten ab und

1. erkennt den Mitarbeiter am **Absender** (Mailadresse seines Uplift-Kontos, Rolle im Mandanten nötig),
2. legt PDF- und Bildanhänge in den **Belegeingang** (SharePoint),
3. lässt die **KI** Art (Rechnung oder Bestellbestätigung), Händler, Datum, Betrag und das **Projekt** vorschlagen,
4. zeigt das in der **Glocke** oben rechts: Vorschlag bestätigen, oder bei einer Rückfrage in eigenen Worten antworten
   („Deko für den Messestand Köln“), worauf die KI das Projekt vorschlägt.

Gebucht wird erst nach Bestätigung durch den Mitarbeiter (Absender lassen sich fälschen):

- **Rechnung** → Ausgabe auf seinen Budgetanteil, der Beleg ist dem Projekt zugeordnet.
- **Bestellbestätigung** → Ankündigung (*verplant*); der Anhang bleibt mit Vermerk im Belegeingang. Die spätere Rechnung einfach auch weiterleiten.

Mails von unbekannten Absendern erscheinen unter Einstellungen → SharePoint → „Rechnungen per Mail“; ihre Anhänge kommen nicht in den Belegeingang.

## Voraussetzungen (IT)

1. SharePoint für Belege ist eingerichtet ([belege-sharepoint.md](belege-sharepoint.md)); Uplift nimmt den Tenant von dort.
2. Ein Postfach (freigegebenes Postfach genügt, keine Lizenz) im Microsoft-365-Tenant des Mandanten.
3. Für dieselbe App-Registrierung „Uplift CRM“: **Microsoft Graph → Anwendungsberechtigung → Mail.ReadWrite**, Administratorzustimmung.
   Damit die App **nur dieses Postfach** lesen kann, den Zugriff in Exchange Online einschränken (RBAC für Anwendungen), z. B.:

   ```powershell
   Connect-ExchangeOnline
   New-ServicePrincipal -AppId <MS_CLIENT_ID> -ObjectId <Objekt-ID der Unternehmensanwendung> -DisplayName "Uplift CRM"
   New-ManagementScope -Name "Uplift Belegpostfach" -RecipientRestrictionFilter "PrimarySmtpAddress -eq 'belege@firma.de'"
   New-ManagementRoleAssignment -App <MS_CLIENT_ID> -Role "Application Mail.ReadWrite" -CustomResourceScope "Uplift Belegpostfach"
   ```

   (Dann die Graph-Berechtigung Mail.ReadWrite in Entra ID wieder entfernen; die Exchange-Rolle ersetzt sie auf das eine Postfach beschränkt.)
4. In Uplift: Einstellungen → SharePoint → „Rechnungen per Mail“ → Postfach eintragen.

Uplift liest nur ungelesene Mails im Posteingang und markiert sie danach als gelesen. Mails werden nicht gelöscht.

Datenschutz: Betreff, Mailtext (gekürzt) und der erste Anhang gehen zur Auswertung an die Claude API von Anthropic (nur mit `ANTHROPIC_API_KEY`).
Ohne Schlüssel schlägt Uplift das Projekt vor, dessen Name im Text vorkommt, oder fragt nach.

## Testzugang

Ohne Postfach lässt sich eine weitergeleitete Mail nachstellen (nur `AUTH_MODUS=dev`): `POST /api/maileingang/probe?mandant=<id>` mit
`{ "betreff", "text", "anhang": "<Base64>", "anhang_typ": "application/pdf" }`. Absender ist der angemeldete Testbenutzer.
