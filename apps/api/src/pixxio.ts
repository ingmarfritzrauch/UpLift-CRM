import { BadGatewayException, ServiceUnavailableException } from '@nestjs/common';

/**
 * Zugang zur pixx.io-API (REST, /api/v1) für die Übernahme nach Studio.
 *
 * PIXXIO_URL     Adresse des Mediaspace, z. B. https://firma.pixxio.media
 * PIXXIO_API_KEY Schlüssel aus pixx.io → Einstellungen → Verwaltung → API → API-Key. Er hat genau die Rechte des pixx.io-Benutzers,
 *                dem er zugewiesen ist; für die Übernahme also einen Benutzer nehmen, der alle Dateien sehen und herunterladen darf.
 *
 * Der Schlüssel steht nur in der Server-Umgebung, nie in der Datenbank oder im Browser.
 * pixx.io erlaubt 167 Aufrufe je 10 Sekunden und 50.000 am Tag; bei 429 wartet Uplift und versucht es erneut.
 */

export const pixxioBereit = (env = process.env) => !!(env.PIXXIO_URL && env.PIXXIO_API_KEY);
export const pixxioAdresse = (env = process.env) => (env.PIXXIO_URL ?? '').trim().replace(/\/+$/, '');

/** Felder, die Uplift je Datei abfragt. */
const DATEI_FELDER = [
  'id', 'fileName', 'fileExtension', 'fileSize', 'fileType', 'md5sum', 'subject', 'description', 'creator', 'keywords',
  'directory', 'metadataFields', 'licenseReleases', 'isArchived', 'isDownloadLocked', 'modifyDate',
  'staticCollections', 'location', 'rating', 'modelReleases', 'propertyReleases', 'createDate', 'uploadDate',
];

export type PixxioDatei = {
  id: number;
  fileName?: string;
  fileExtension?: string;
  fileSize?: number;
  fileType?: string;
  md5sum?: string;
  subject?: string;
  description?: string;
  creator?: string;
  keywords?: string[];
  directory?: { id?: number; name?: string; path?: string };
  metadataFields?: Record<string, { name?: string; value?: unknown; type?: string; editType?: string }>;
  licenseReleases?: { expires?: string | null; licenseRelease?: { id?: number; name?: string; license?: { provider?: string }; fileName?: string; fileURL?: string } }[];
  modelReleases?: { expires?: string | null; modelRelease?: { id?: number; name?: string; model?: { firstName?: string; lastName?: string } } }[];
  propertyReleases?: { expires?: string | null; propertyRelease?: { id?: number; name?: string } }[];
  staticCollections?: { id?: number; name?: string }[];
  location?: { address?: string; latitude?: number; longitude?: number } | null;
  rating?: number | null;
  createDate?: string;
  uploadDate?: string;
  isArchived?: boolean;
  isDownloadLocked?: boolean;
  modifyDate?: string;
};

export type PixxioOrdner = { id: number; name: string; path: string; quantity?: number; quantityWithSubdirectories?: number };

const warten = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** GET-Parameter wie im offiziellen pixx.io-Client: Objekte und Listen als JSON. */
function parameter(p: Record<string, unknown>) {
  return Object.entries(p).filter(([, v]) => v !== undefined && v !== null)
    .map(([k, v]) => `${k}=${encodeURIComponent(typeof v === 'object' ? JSON.stringify(v) : String(v))}`).join('&');
}

async function aufruf(pfad: string, p: Record<string, unknown> = {}, versuch = 0): Promise<Response> {
  if (!pixxioBereit()) {
    throw new ServiceUnavailableException('pixx.io ist auf dem Server nicht eingerichtet (PIXXIO_URL und PIXXIO_API_KEY fehlen).');
  }
  const q = parameter(p);
  const res = await fetch(`${pixxioAdresse()}/api/v1${pfad}${q ? `?${q}` : ''}`, {
    headers: { authorization: `Bearer ${process.env.PIXXIO_API_KEY}`, accept: 'application/json, application/octet-stream' },
  }).catch(() => { throw new BadGatewayException('pixx.io ist nicht erreichbar. Stimmt PIXXIO_URL?'); });
  if ((res.status === 429 || res.status >= 500) && versuch < 4) {
    await res.body?.cancel();
    await warten(Number(res.headers.get('retry-after')) * 1000 || 2500 * 2 ** versuch);
    return aufruf(pfad, p, versuch + 1);
  }
  if (res.status === 401 || res.status === 403) {
    await res.body?.cancel();
    throw new BadGatewayException('pixx.io lehnt den API-Schlüssel ab. Ist PIXXIO_API_KEY richtig und darf sein Benutzer die Dateien sehen?');
  }
  return res;
}

async function json<T>(pfad: string, p: Record<string, unknown> = {}): Promise<T> {
  const res = await aufruf(pfad, p);
  const d = (await res.json().catch(() => null)) as (T & { success?: boolean; errormessage?: string; errorMessage?: string }) | null;
  if (!res.ok || !d || d.success === false) {
    const text = d?.errormessage ?? d?.errorMessage;
    throw new BadGatewayException(`pixx.io meldet einen Fehler (${res.status})${text ? `: ${String(text).slice(0, 200)}` : ''}.`);
  }
  return d;
}

/** Alle Ordner des Mediaspace (für die Auswahl in den Einstellungen). */
export async function pixxioOrdner(): Promise<PixxioOrdner[]> {
  const aus: PixxioOrdner[] = [];
  // pixx.io erlaubt hier nur kleine Seiten (20 geht, 50 nicht).
  for (let page = 1; page <= 200; page++) {
    const d = await json<{ directories?: PixxioOrdner[]; quantity?: number }>('/directories', {
      page, pageSize: 20, responseFields: ['id', 'name', 'path', 'quantity', 'quantityWithSubdirectories'],
    });
    aus.push(...(d.directories ?? []));
    if (!d.directories?.length || aus.length >= (d.quantity ?? 0)) break;
  }
  return aus.sort((a, b) => String(a.path).localeCompare(String(b.path), 'de'));
}

/** Eine Seite Dateien (Cursor-Blätterung). ordnerId null = ganzer Mediaspace. */
export async function pixxioDateien(ordnerId: number | null, cursor: string | null, pageSize = 100) {
  const filter = ordnerId == null ? undefined : { filterType: 'directory', directoryID: ordnerId, includeSubdirectories: true };
  const d = await json<{ files?: PixxioDatei[]; cursor?: string; quantity?: number; quantityType?: string }>('/files', {
    showFiles: true, pageSize, pageCursor: cursor ?? undefined, responseFields: DATEI_FELDER, filter,
    // Ohne diese Angaben liefert pixx.io bei Ordner und Lizenzfreigabe nur die ID.
    directoryResponseFields: ['id', 'name', 'path'],
    licenseReleasesResponseFields: ['id', 'name', 'license', 'fileName', 'fileURL'],
    licensesResponseFields: ['id', 'provider'],
    modelReleasesResponseFields: ['id', 'name', 'model'],
    modelsResponseFields: ['id', 'firstName', 'lastName'],
    propertyReleasesResponseFields: ['id', 'name'],
    staticCollectionsResponseFields: ['id', 'name'],
  });
  return { dateien: d.files ?? [], cursor: d.cursor ?? null, anzahl: d.quantity ?? null, ungefaehr: d.quantityType === 'gte' };
}

/**
 * Originaldatei ohne Umwandlung (downloadType original). pixx.io antwortet mit den Bytes oder, je nach Einstellung, mit einer
 * JSON-Antwort, die eine Download-Adresse enthält; die wird dann ohne Schlüssel abgerufen.
 */
export async function pixxioOriginal(id: number): Promise<Response> {
  const res = await aufruf(`/files/${id}/convert`, { downloadType: 'original', responseType: 'binary' });
  const typ = res.headers.get('content-type') ?? '';
  if (res.ok && !typ.includes('json')) return res;
  const d = (await res.json().catch(() => null)) as { downloadURL?: string; errormessage?: string; errorMessage?: string } | null;
  if (res.ok && d?.downloadURL) {
    const r2 = await fetch(d.downloadURL).catch(() => { throw new BadGatewayException('Download aus pixx.io fehlgeschlagen.'); });
    if (r2.ok) return r2;
    await r2.body?.cancel();
  }
  const text = d?.errormessage ?? d?.errorMessage;
  throw new BadGatewayException(`Download aus pixx.io fehlgeschlagen (${res.status})${text ? `: ${String(text).slice(0, 200)}` : ''}.`);
}

/** Dokument an einer Lizenzfreigabe (Adresse aus fileURL, gleicher Mediaspace, mit Schlüssel). */
export async function pixxioDokument(url: string): Promise<Response> {
  const voll = url.startsWith('http') ? url : `${pixxioAdresse()}${url}`;
  if (new URL(voll).origin !== new URL(pixxioAdresse()).origin) throw new BadGatewayException('Dokument liegt nicht im Mediaspace.');
  const res = await fetch(voll, { headers: { authorization: `Bearer ${process.env.PIXXIO_API_KEY}` } })
    .catch(() => { throw new BadGatewayException('Dokument aus pixx.io nicht erreichbar.'); });
  if (!res.ok) { await res.body?.cancel(); throw new BadGatewayException(`Dokument aus pixx.io nicht ladbar (${res.status}).`); }
  return res;
}

// ---------------------------------------------------------------- Umsetzung der Metadaten

const text = (v: unknown): string => {
  if (v == null) return '';
  if (Array.isArray(v)) return v.map(text).filter(Boolean).join(', ');
  if (typeof v === 'object') {
    const o = v as Record<string, unknown>;
    return text(o.value ?? o.name ?? o.label ?? '');
  }
  return String(v).trim();
};

/** Wert eines Metadatenfelds nach seinem Namen (Groß-/Kleinschreibung egal). */
export function feldWert(d: PixxioDatei, name: string | null | undefined): string {
  if (!name) return '';
  const n = name.trim().toLowerCase();
  const f = Object.entries(d.metadataFields ?? {}).find(([k, x]) => (x?.name ?? k).trim().toLowerCase() === n);
  return f ? text(f[1]?.value) : '';
}

/** Namen aller Metadatenfelder mit einem Beispielwert (für die Auswahl „Artikelnummer steht in …“). */
export function felderMitBeispiel(dateien: PixxioDatei[]) {
  const m = new Map<string, { name: string; beispiel: string; gefuellt: number }>();
  for (const d of dateien) {
    for (const [k, f] of Object.entries(d.metadataFields ?? {})) {
      const name = (f?.name ?? k).trim();
      if (!name) continue;
      const w = text(f?.value);
      const e = m.get(name.toLowerCase()) ?? { name, beispiel: '', gefuellt: 0 };
      if (w) { e.gefuellt++; if (!e.beispiel) e.beispiel = w.slice(0, 80); }
      m.set(name.toLowerCase(), e);
    }
  }
  return [...m.values()].sort((a, b) => b.gefuellt - a.gefuellt || a.name.localeCompare(b.name, 'de'));
}

const liste = (s: string) => [...new Set(s.split(/[,;\n|]/).map((x) => x.trim()).filter(Boolean))];

export function dateiName(d: PixxioDatei) {
  let n = (d.fileName ?? '').trim() || `pixxio-${d.id}`;
  const e = (d.fileExtension ?? '').trim().replace(/^\./, '');
  if (e && !n.toLowerCase().endsWith(`.${e.toLowerCase()}`)) n = `${n}.${e}`;
  return n.replace(/[\\/\x00-\x1f]/g, '_').slice(0, 200);
}

/** Wie aus einer pixx.io-Datei ein Studio-Medium wird. */
export function alsMedium(d: PixxioDatei, artikelFeld: string | null) {
  const name = dateiName(d);
  // Nur aus dem gewählten Feld. Ziffern am Anfang des Dateinamens sind in pixx.io oft Bildnummern („898 Fleisch Magazin.jpg“).
  const artikel = liste(feldWert(d, artikelFeld));
  const titel = (d.subject ?? '').trim() || name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim() || name;
  const kurz = (s: string | undefined, n: number) => { const t = (s ?? '').trim(); return t ? t.slice(0, n) : null; };
  return {
    titel: titel.slice(0, 200),
    datei_name: name,
    beschreibung: kurz(d.description, 4000),
    // Urheber aus pixx.io, sonst der IPTC-Copyright-Vermerk
    urheber: kurz(d.creator, 200) ?? kurz(feldWert(d, 'CopyrightNotice'), 200),
    artikelnummern: artikel.filter((x) => x.length <= 100).slice(0, 100),
    schlagwoerter: [...new Set((d.keywords ?? []).map((k) => String(k).trim()).filter((k) => k && k.length <= 100))].slice(0, 100),
  };
}

/**
 * Alles aus pixx.io, was keine eigene Spalte in Studio hat, damit nichts verloren geht: alle gefüllten Metadatenfelder (auch
 * Auswahlfelder, Copyright), Kollektionen, Ordner, Ort, Bewertung, Model- und Eigentums-Freigaben, Datumsangaben.
 */
export function pixxioDaten(d: PixxioDatei) {
  const felder: Record<string, string> = {};
  for (const [k, f] of Object.entries(d.metadataFields ?? {})) {
    const w = text(f?.value);
    if (w) felder[(f?.name ?? k).trim() || k] = w.slice(0, 2000);
  }
  const o: Record<string, unknown> = { id: d.id };
  if (Object.keys(felder).length) o.felder = felder;
  const koll = (d.staticCollections ?? []).map((k) => k.name).filter(Boolean);
  if (koll.length) o.kollektionen = koll;
  if (d.directory?.path) o.ordner = d.directory.path;
  if (d.location && (d.location.address || d.location.latitude != null)) o.ort = d.location;
  if (d.rating) o.bewertung = d.rating;
  const model = (d.modelReleases ?? []).map((r) => ({
    name: r.modelRelease?.name ?? [r.modelRelease?.model?.firstName, r.modelRelease?.model?.lastName].filter(Boolean).join(' '), bis: r.expires ?? null,
  })).filter((r) => r.name);
  if (model.length) o.model_releases = model;
  const eigentum = (d.propertyReleases ?? []).map((r) => ({ name: r.propertyRelease?.name, bis: r.expires ?? null })).filter((r) => r.name);
  if (eigentum.length) o.eigentums_freigaben = eigentum;
  if (d.createDate) o.erstellt = d.createDate;
  if (d.uploadDate) o.hochgeladen = d.uploadDate;
  return o;
}

/** Lizenzfreigaben einer Datei: je Freigabe und Ablaufdatum eine Uplift-Lizenz. */
export function lizenzenAus(d: PixxioDatei) {
  const aus = new Map<string, { schluessel: string; bezeichnung: string; rechteinhaber: string | null; gueltig_bis: string | null;
    datei_url: string | null; datei_name: string | null }>();
  for (const r of d.licenseReleases ?? []) {
    const l = r.licenseRelease;
    if (!l?.id) continue;
    const bis = /^\d{4}-\d{2}-\d{2}/.test(r.expires ?? '') ? r.expires!.slice(0, 10) : null;
    const name = (l.name ?? '').trim() || l.license?.provider?.trim() || `pixx.io-Lizenz ${l.id}`;
    const schluessel = `${l.id}|${bis ?? ''}`;
    aus.set(schluessel, {
      schluessel,
      bezeichnung: (bis ? `${name} (bis ${bis.split('-').reverse().join('.')})` : name).slice(0, 200),
      rechteinhaber: l.license?.provider?.trim() || null,
      gueltig_bis: bis,
      datei_url: l.fileURL ?? null,
      datei_name: l.fileName ? l.fileName.replace(/[\\/\x00-\x1f]/g, '_').slice(0, 200) : null,
    });
  }
  return [...aus.values()];
}
