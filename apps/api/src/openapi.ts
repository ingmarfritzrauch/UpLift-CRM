import { DATEITYPEN, API_GRENZE } from './dateiablage';

/**
 * OpenAPI-Beschreibung der Schnittstelle /api/v1 (für NAV und andere Systeme). Ausgeliefert unter /api/v1/openapi.json,
 * eine Kopie liegt in docs/openapi.json (ein Test prüft, dass beide gleich sind).
 */
const MIME = [...new Set(DATEITYPEN.map((t) => t.mime)), 'application/octet-stream'];

const fehler = (text: string) => ({ description: text, content: { 'application/json': { schema: { $ref: '#/components/schemas/Fehler' } } } });

export const OPENAPI = {
  openapi: '3.0.3',
  info: {
    title: 'Uplift CRM – Studio-Schnittstelle',
    version: '1.1.0',
    description:
      'Medien aus Studio für NAV und andere Systeme, je Mandant mit eigenem API-Schlüssel (Studio → Schnittstelle). '
      + 'Geliefert werden Medien mit mindestens einer Artikelnummer, geprüft, mit gültiger Lizenz und höchstens '
      + `${API_GRENZE / 1024 / 1024} MB groß. Version 1.1: alle Dateitypen aus Studio (vorher nur Bilder), Felder unverändert.`,
  },
  servers: [{ url: '/', description: 'Adresse des Uplift-Servers, z. B. https://crm.example' }],
  security: [{ bearer: [] }, { apiKey: [] }],
  paths: {
    '/api/v1/mandant': {
      get: {
        summary: 'Mandant des Schlüssels (Verbindungstest)',
        operationId: 'mandant',
        responses: {
          200: { description: 'Mandant', content: { 'application/json': { schema: { $ref: '#/components/schemas/Mandant' } } } },
          401: fehler('Schlüssel fehlt, ist falsch oder widerrufen'),
        },
      },
    },
    '/api/v1/fotos': {
      get: {
        summary: 'Medien des Mandanten',
        description: 'Ohne Parameter alle verwendbaren Medien. Für den regelmäßigen Abgleich geaendert_seit = stand der letzten Antwort und alle=1.',
        operationId: 'fotos',
        parameters: [
          { name: 'artikel', in: 'query', schema: { type: 'string' }, description: 'Nur Medien zu dieser Artikelnummer' },
          { name: 'geaendert_seit', in: 'query', schema: { type: 'string', format: 'date-time' },
            description: 'Nur seitdem neue oder geänderte Medien (auch Lizenzänderungen); dann zusätzlich „geloescht“' },
          { name: 'alle', in: 'query', schema: { type: 'string', enum: ['0', '1'] },
            description: '1: auch gesperrte Medien (verwendbar = false), damit sie entfernt werden können' },
        ],
        responses: {
          200: { description: 'Liste', content: { 'application/json': { schema: { $ref: '#/components/schemas/Fotoliste' } } } },
          400: fehler('Ungültiger Parameter'),
          401: fehler('Schlüssel fehlt, ist falsch oder widerrufen'),
        },
      },
    },
    '/api/v1/fotos/{id}/datei': {
      get: {
        summary: 'Datei eines Mediums',
        operationId: 'fotoDatei',
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }],
        responses: {
          200: { description: 'Datei (Content-Type laut mime_typ, ETag = "sha256")',
            content: Object.fromEntries(MIME.map((m) => [m, { schema: { type: 'string', format: 'binary' } }])) },
          401: fehler('Schlüssel fehlt, ist falsch oder widerrufen'),
          404: fehler('Unbekannt oder nicht für diesen Mandanten'),
          410: fehler('Keine gültigen Nutzungsrechte mehr'),
        },
      },
    },
    '/api/v1/artikel/{nr}/foto': {
      get: {
        summary: 'Neuestes verwendbares Medium zu einer Artikelnummer als Datei (Bilder zuerst)',
        operationId: 'artikelFoto',
        parameters: [{ name: 'nr', in: 'path', required: true, schema: { type: 'string' } }],
        responses: {
          200: { description: 'Datei; Kopf X-Foto-Id enthält die ID',
            headers: { 'X-Foto-Id': { schema: { type: 'string', format: 'uuid' } } },
            content: Object.fromEntries(MIME.map((m) => [m, { schema: { type: 'string', format: 'binary' } }])) },
          401: fehler('Schlüssel fehlt, ist falsch oder widerrufen'),
          404: fehler('Kein verwendbares Medium zu dieser Artikelnummer'),
        },
      },
    },
  },
  components: {
    securitySchemes: {
      bearer: { type: 'http', scheme: 'bearer', description: 'Authorization: Bearer upl_…' },
      apiKey: { type: 'apiKey', in: 'header', name: 'X-API-Key' },
    },
    schemas: {
      Fehler: { type: 'object', properties: { statusCode: { type: 'integer' }, message: { type: 'string' } } },
      Mandant: { type: 'object', properties: { id: { type: 'string', format: 'uuid' }, name: { type: 'string' }, kurz: { type: 'string' } } },
      Foto: {
        type: 'object',
        required: ['id', 'titel', 'datei_name', 'mime_typ', 'groesse', 'sha256', 'artikelnummern', 'rechte', 'verwendbar', 'datei_url'],
        properties: {
          id: { type: 'string', format: 'uuid' },
          titel: { type: 'string' },
          datei_name: { type: 'string' },
          mime_typ: { type: 'string', enum: MIME },
          groesse: { type: 'integer', maximum: API_GRENZE, description: 'Bytes' },
          sha256: { type: 'string', pattern: '^[0-9a-f]{64}$' },
          artikelnummern: { type: 'array', items: { type: 'string' } },
          marke: { type: 'string', nullable: true },
          schlagwoerter: { type: 'array', items: { type: 'string' } },
          urheber: { type: 'string', nullable: true },
          bildnachweis: { type: 'string', nullable: true },
          rechte: { type: 'string', enum: ['ok', 'warn', 'exp', 'future', 'none'],
            description: 'ok gültig, warn läuft bald ab, exp abgelaufen, future noch nicht gültig, none keine Lizenz' },
          rechte_bis: { type: 'string', format: 'date', nullable: true },
          verwendbar: { type: 'boolean' },
          geaendert_am: { type: 'string', format: 'date-time' },
          datei_url: { type: 'string', example: '/api/v1/fotos/{id}/datei' },
        },
      },
      Fotoliste: {
        type: 'object',
        properties: {
          mandant_id: { type: 'string', format: 'uuid' },
          stand: { type: 'string', format: 'date-time', description: 'Als nächstes geaendert_seit verwenden' },
          anzahl: { type: 'integer' },
          fotos: { type: 'array', items: { $ref: '#/components/schemas/Foto' } },
          geloescht: {
            type: 'array', description: 'Nur mit geaendert_seit',
            items: { type: 'object', properties: {
              id: { type: 'string', format: 'uuid' }, artikelnummern: { type: 'array', items: { type: 'string' } },
              geloescht_am: { type: 'string', format: 'date-time' } } },
          },
        },
      },
    },
  },
};
