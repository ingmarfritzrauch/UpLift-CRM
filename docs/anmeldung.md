# Anmeldung

Jeder Benutzer hat ein eigenes Konto. Es gibt zwei Wege hinein, beide führen zur selben Sitzung (Cookie `upl_sitzung`, HttpOnly,
SameSite=Lax, im Betrieb nur über HTTPS; ohne Aktivität endet sie nach 12 Stunden, spätestens nach 14 Tagen):

1. **E-Mail + Passwort.** Das Passwort (mindestens 12 Zeichen) legt jeder selbst über einen **Einladungslink** fest. Den Link erzeugt
   ein Administrator unter *Einstellungen → Konten & Anmeldung*; er gilt 7 Tage und nur einmal. Uplift verschickt ihn nicht selbst
   (der Dialog bietet „Als E-Mail öffnen“ und „Kopieren“). Derselbe Weg setzt ein vergessenes Passwort zurück; das alte gilt, bis
   der neue Link eingelöst ist. Nach 5 Fehlversuchen ist das Konto 15 Minuten gesperrt, dazu höchstens 20 Versuche je IP in 10 Minuten.
2. **Microsoft 365** („Mit Microsoft anmelden“), sobald `MS_ANMELDUNG_TENANTS` gesetzt ist. Beim ersten Mal wird das Microsoft-Konto
   über die E-Mail-Adresse mit dem Uplift-Benutzer verknüpft, danach über Tenant + Objekt-ID. Uplift legt dabei **nie** Benutzer an:
   Wer kein Konto in Uplift hat, kommt nicht herein.

Mit `AUTH_MODUS=dev` (Testzugang mit erfundenen Daten) bietet die Anmeldeseite zusätzlich die Testbenutzer an.

## Konten verwalten

*Einstellungen → Konten & Anmeldung* sehen nur **Administratoren** des Mandanten:

- **+ Benutzer**: E-Mail, Name, Kürzel, Rolle. Gibt es die E-Mail-Adresse schon (anderer Mandant), bekommt dieser Benutzer hier die Rolle.
  Danach erscheint gleich der Einladungslink.
- **Rolle** ändern oder **Entfernen** aus dem Mandanten. Der letzte Administrator eines Mandanten bleibt.
- **Einladungslink / Passwort zurücksetzen** und **Sperren** (Passwort und Microsoft-Verknüpfung löschen, alle Sitzungen beenden).
  Beides darf nur, wer in **allen** Mandanten dieses Benutzers Administrator ist; sonst könnte ein Administrator von Mandant A
  den Zugang eines Benutzers übernehmen, der auch in Mandant B arbeitet.

**E-Mail-Domains** je Mandant (oben im selben Reiter, z. B. `merano-speck.com`): Wer eine Adresse mit dieser Domain hat, startet
nach der Anmeldung in diesem Mandanten, sofern er dort Mitglied ist; passen mehrere, gewinnt der mit der höchsten Rolle. Ohne Treffer
startet man im Mandanten mit der höchsten Rolle. Danach merkt sich Uplift bis zur Abmeldung den zuletzt benutzten Mandanten.
Rechte gibt die Domain keine.

Jeder Benutzer ändert sein Passwort selbst über den runden Knopf mit seinem Kürzel oben rechts (dort auch „Abmelden“). Ändern beendet
alle anderen Sitzungen.

## Erstes Konto auf einem neuen Server

Solange niemand ein Konto hat, legt der Server-Administrator das erste an:

```sh
docker compose exec app node db/konto.mjs ingmar@example.com "Ingmar Rauch" administrator MS,AR
# lokal: npm run konto -- ingmar@example.com "Ingmar Rauch" administrator MS,AR
```

Das Skript legt den Benutzer an (falls nötig), gibt ihm die Rolle in den genannten Mandanten (Kürzel) und druckt einen
Einladungslink. Alle weiteren Konten legt dieser Administrator dann in Uplift an. Dasselbe Skript hilft, wenn kein Administrator
mehr hereinkommt.

## Microsoft 365 einschalten (für die IT)

Dieselbe App-Registrierung wie für die Belege in SharePoint ([belege-sharepoint.md](belege-sharepoint.md)), also dieselben
`MS_CLIENT_ID` und `MS_CLIENT_SECRET`. Zusätzlich in Entra ID:

1. **Authentifizierung → Plattform „Web“ → Umleitungs-URI**: `https://<adresse>/api/anmeldung/microsoft/zurueck`, je Server eine
   (Test und Produktion).
2. **API-Berechtigungen**: delegiert `openid`, `profile`, `email` (Microsoft Graph). Admin-Zustimmung je Tenant erteilen, damit die
   Benutzer nicht einzeln gefragt werden.
3. Gehören die Benutzer zu mehreren Tenants (z. B. Albert Rauch und Merano Speck), muss die App für „Konten in einem beliebigen
   Organisationsverzeichnis“ registriert sein und in jedem Tenant zugelassen werden. Das ist für SharePoint ohnehin so.
4. Auf dem Server: `MS_ANMELDUNG_TENANTS=<tenant-guid>[,<tenant-guid>]` und `OEFFENTLICHE_ADRESSE=https://<adresse>`.

Uplift prüft im ID-Token Anwendung (`aud`), Tenant (`tid` muss in `MS_ANMELDUNG_TENANTS` stehen), Aussteller, `nonce` und Ablauf.
Das Token kommt direkt vom Token-Endpunkt (TLS, mit Client-Geheimnis, PKCE), deshalb prüft Uplift die Signatur nicht zusätzlich
(OpenID Connect Core 3.1.3.7). Weil nur die eigenen Tenants zugelassen sind, kann sich niemand aus einem fremden Tenant mit einer
passend gewählten E-Mail-Adresse anmelden.

## Technik

- Migration `042_anmeldung.sql`: `app.benutzer_zugang` (Passwort-Hash scrypt, Einladung, Sperre, Microsoft-Verknüpfung) und
  `app.benutzer_sitzung` (nur SHA-256 des Cookies). Keine Rechte für `crm_app`; Zugriff nur über die Funktionen `app.anmeldung_*`,
  `app.sitzung_*`, `app.einladung_*`, `app.mein_*`, `app.konto_*`.
- Server: `apps/api/src/anmeldung.controller.ts`, Prüfung jeder Anfrage in `apps/api/src/auth.ts`. Schreibende Anfragen fremder
  Websites (Kopf `Sec-Fetch-Site` bzw. `Origin`) werden abgewiesen.
- Oberfläche: `apps/web/src/Anmeldung.tsx` (Anmeldeseite, Einladung, Mein Zugang), `apps/web/src/Konten.tsx`.
- Das Portal für Externe hat weiter seine eigene Anmeldung (`docs/portal-shop.md`); Passwort-Hash und Bremse sind dieselben.
