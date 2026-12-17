# Foto-Schnittstelle für NAV

Standard-Schnittstelle für alle Mandanten: NAV (Business Central oder NAV mit Web-Aufrufen) holt die Artikelfotos eines Mandanten aus Studio und legt sie an der Artikelkarte ab. Jeder Mandant (etwa Oberland GmbH oder Fleigro GmbH) bekommt eigene Schlüssel und sieht nur seine Fotos.

## Schlüssel

In Uplift unter **Studio → Schnittstelle (NAV)** einen API-Schlüssel anlegen (Mandantenleiter oder Administrator). Er beginnt mit `upl_` und wird nur einmal angezeigt; gespeichert wird nur sein SHA-256-Wert. Ein Schlüssel lässt sich jederzeit widerrufen; Uplift zeigt, wann er zuletzt benutzt wurde.

Jeder Aufruf schickt den Schlüssel in einem der Köpfe:

```
Authorization: Bearer upl_…
X-API-Key: upl_…
```

Ohne, mit falschem oder widerrufenem Schlüssel: `401`. Der Testzugang (Basic-Auth vor der ganzen Anwendung) gilt für `/api/v1` nicht.

## Was geliefert wird

Medien aller Studio-Dateitypen (JPG, PNG, WebP, GIF, TIF, HEIC, PSD/PSB, AI, EPS, PS, INDD, PDF, DOCX, MP4, M4V, MOV, MKV, AVI, WebM, MP3, unbekannte Altdateien als `application/octet-stream`) bis **25 MB** mit mindestens einer Artikelnummer, die dem Mandanten gehören oder ihm freigegeben sind, und deren Lizenz gilt (`rechte` ist `ok` oder `warn`). Fotos ohne Lizenz, mit abgelaufener oder noch nicht gültiger Lizenz bleiben weg; mit `alle=1` kommen sie mit `verwendbar: false`, damit NAV sie entfernen kann.

## Aufrufe

Die maschinenlesbare Beschreibung (OpenAPI 3.0) liegt unter `GET /api/v1/openapi.json` (ohne Schlüssel) und als [openapi.json](openapi.json) im Repository. Version 1.1 (17.12.2026): mehr Dateitypen im Feld `mime_typ`, sonst unverändert. Größere Dateien bleiben in Studio und erscheinen nicht in der Schnittstelle.

| Aufruf | Ergebnis |
|---|---|
| `GET /api/v1/mandant` | Mandant des Schlüssels (Verbindungstest) |
| `GET /api/v1/fotos` | alle verwendbaren Fotos als JSON |
| `GET /api/v1/fotos?artikel=10012` | Fotos zu einer Artikelnummer |
| `GET /api/v1/fotos?geaendert_seit=2026-12-16T06:00:00Z` | nur seitdem neue oder geänderte Fotos, dazu `geloescht` |
| `GET /api/v1/fotos?alle=1` | auch gesperrte Fotos |
| `GET /api/v1/fotos/{id}/datei` | die Bilddatei; `410 Gone`, wenn die Rechte nicht mehr gelten |
| `GET /api/v1/artikel/{nr}/foto` | das zuletzt geänderte verwendbare Foto zum Artikel direkt als Datei (Kopf `X-Foto-Id`) |

Antwort von `/fotos`:

```json
{
  "mandant_id": "…",
  "stand": "2026-12-16T07:00:00.000Z",
  "anzahl": 1,
  "fotos": [{
    "id": "…", "titel": "Bauernspeck am Stück", "datei_name": "10012_bauernspeck.jpg", "mime_typ": "image/jpeg",
    "groesse": 482113, "sha256": "…", "artikelnummern": ["10012"], "marke": "Merafino", "schlagwoerter": ["Speck"],
    "urheber": "Studio Meran", "bildnachweis": "Foto: Studio Meran", "rechte": "ok", "rechte_bis": "2027-12-31",
    "verwendbar": true, "geaendert_am": "…", "datei_url": "/api/v1/fotos/…/datei"
  }],
  "geloescht": [{ "id": "…", "artikelnummern": ["10077"], "geloescht_am": "…" }]
}
```

`geaendert_am` ändert sich auch, wenn eine Lizenz zugeordnet, geändert oder abgelaufen ist. `sha256` und der `ETag` der Datei zeigen, ob NAV die Datei neu laden muss.

## Empfohlener Abgleich in NAV

1. Einmal `GET /fotos` und alle Dateien laden.
2. Danach regelmäßig (etwa stündlich in der Aufgabenwarteschlange) `GET /fotos?geaendert_seit=<stand der letzten Antwort>&alle=1`:
   Fotos mit `verwendbar: true` laden oder ersetzen (wenn `sha256` neu ist), Fotos mit `verwendbar: false` und alle aus `geloescht` an den Artikeln entfernen.
3. `stand` der Antwort als nächsten `geaendert_seit` merken.

Beispiel mit curl:

```
curl -H "Authorization: Bearer $UPLIFT_SCHLUESSEL" "https://crm.example/api/v1/fotos?artikel=10012"
curl -H "Authorization: Bearer $UPLIFT_SCHLUESSEL" -o 10012.jpg "https://crm.example/api/v1/artikel/10012/foto"
```
