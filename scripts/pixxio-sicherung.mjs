#!/usr/bin/env node
// Komplettsicherung eines pixx.io-Mediaspace, unabhängig vom CRM.
//
// Holt über die pixx.io-API (v1):
//   * alle Originaldateien ohne Umwandlung (downloadType original), geprüft gegen die MD5-Summe aus pixx.io
//   * sämtliche Metadaten je Datei (Titel, Beschreibung, Urheber, Schlagwörter, alle Metadatenfelder, Ordner, Kollektionen,
//     Lizenz- und Model-Freigaben mit Ablaufdatum, Ort, Bewertung, Versionen …) als JSON-Zeilen
//   * Ordner, Lizenzen, Lizenzfreigaben, Metadatenfelder als eigene JSON-Dateien
//   * die Dokumente an Lizenz- und Model-Freigaben (meist PDFs)
//   * eine Übersicht als CSV (für Excel) und ein Protokoll
//
// Aufruf (Node 22, keine weiteren Pakete):
//   PIXXIO_URL=https://firma.pixxio.media PIXXIO_API_KEY=… node scripts/pixxio-sicherung.mjs /pfad/zur/sicherung
// Optionen: --nur-metadaten (keine Dateien laden), --max=N (nur die ersten N Dateien, zum Testen)
//
// Abbrechen und erneut starten ist jederzeit möglich: Vorhandene Dateien mit passender MD5 werden übersprungen.
// pixx.io erlaubt 167 Aufrufe je 10 s und 50.000 am Tag; das Skript lädt nacheinander und wartet bei 429.

import { createHash } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdir, rename, rm, stat, writeFile, appendFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

const args = process.argv.slice(2);
const ziel = args.find((a) => !a.startsWith('--'));
const nurMeta = args.includes('--nur-metadaten');
const max = Number((args.find((a) => a.startsWith('--max=')) ?? '').slice(6)) || Infinity;
const basis = (process.env.PIXXIO_URL ?? '').replace(/\/+$/, '');
if (!ziel || !basis) {
  console.error('Aufruf: PIXXIO_URL=https://… PIXXIO_API_KEY=… node scripts/pixxio-sicherung.mjs <Zielordner> [--nur-metadaten] [--max=N]');
  process.exit(1);
}
const kopf = process.env.PIXXIO_API_KEY ? { authorization: `Bearer ${process.env.PIXXIO_API_KEY}` } : {};

const DATEI_FELDER = ['id', 'fileName', 'fileExtension', 'fileSize', 'fileType', 'md5sum', 'subject', 'description', 'creator', 'keywords',
  'directory', 'metadataFields', 'importantMetadata', 'licenseReleases', 'modelReleases', 'propertyReleases', 'staticCollections', 'location',
  'rating', 'fileState', 'versions', 'hasSubversions', 'isArchived', 'isDownloadLocked', 'colorspace', 'width', 'height', 'orientation',
  'createDate', 'uploadDate', 'modifyDate', 'languageCodes', 'user'];
const UNTERFELDER = {
  directoryResponseFields: ['id', 'name', 'path'],
  licenseReleasesResponseFields: ['id', 'name', 'license', 'fileName', 'fileURL', 'content', 'releaseCreateDate', 'warningMessage', 'showWarningMessage'],
  licensesResponseFields: ['id', 'provider'],
  modelReleasesResponseFields: ['id', 'name', 'model', 'fileName', 'fileURL', 'releaseCreateDate'],
  modelsResponseFields: ['id', 'firstName', 'lastName', 'birthDate', 'email'],
  propertyReleasesResponseFields: ['id', 'name', 'property', 'fileName', 'fileURL', 'releaseCreateDate'],
  staticCollectionsResponseFields: ['id', 'name', 'description'],
  fileStateResponseFields: ['id', 'name'],
  userResponseFields: ['id', 'displayName', 'email'],
};

const warten = (ms) => new Promise((r) => setTimeout(r, ms));
const q = (o) => Object.entries(o).filter(([, v]) => v != null)
  .map(([k, v]) => `${k}=${encodeURIComponent(typeof v === 'object' ? JSON.stringify(v) : String(v))}`).join('&');

async function holen(url, mitSchluessel = true) {
  for (let versuch = 0; ; versuch++) {
    let res;
    try { res = await fetch(url, { headers: mitSchluessel ? kopf : {} }); } catch (e) {
      if (versuch >= 5) throw e;
      await warten(3000 * (versuch + 1));
      continue;
    }
    if ((res.status === 429 || res.status >= 500) && versuch < 6) { await res.body?.cancel(); await warten(3000 * (versuch + 1)); continue; }
    return res;
  }
}

async function json(pfad, p = {}) {
  const res = await holen(`${basis}/api/v1${pfad}?${q(p)}`);
  const d = await res.json().catch(() => null);
  if (!res.ok || !d || d.success === false) throw new Error(`${pfad}: ${res.status} ${d?.errormessage ?? ''}`);
  return d;
}

const sauber = (s) => String(s ?? '').replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').trim().slice(0, 150) || 'datei';
const dateiname = (d) => {
  let n = sauber(d.fileName);
  const e = String(d.fileExtension ?? '').replace(/^\./, '');
  if (e && !n.toLowerCase().endsWith(`.${e.toLowerCase()}`)) n = `${n}.${e}`;
  return `${d.id}_${n}`;
};
const csv = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
const feld = (d, name) => Object.values(d.metadataFields ?? {}).find((f) => f?.name === name)?.value;
const text = (v) => (Array.isArray(v) ? v.join(', ') : v == null ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v));

async function md5Datei(pfad) {
  const h = createHash('md5');
  const { createReadStream } = await import('node:fs');
  for await (const s of createReadStream(pfad)) h.update(s);
  return h.digest('hex');
}

/** Datei laden (Datenstrom), MD5 prüfen, erst dann an den Zielort umbenennen. */
async function laden(url, pfad, md5, mitSchluessel = true) {
  const tmp = `${pfad}.teil`;
  for (let versuch = 0; versuch < 3; versuch++) {
    const res = await holen(url, mitSchluessel);
    let body = res.body;
    if (res.ok && (res.headers.get('content-type') ?? '').includes('json')) {
      const d = await res.json();
      if (!d.downloadURL) throw new Error(`keine Datei: ${d.errormessage ?? res.status}`);
      body = (await holen(d.downloadURL, false)).body;
    } else if (!res.ok) { await res.body?.cancel(); throw new Error(`HTTP ${res.status}`); }
    const h = createHash('md5');
    let n = 0;
    await pipeline(Readable.fromWeb(body), async function* (quelle) { for await (const s of quelle) { h.update(s); n += s.length; yield s; } },
      createWriteStream(tmp));
    const ist = h.digest('hex');
    if (!md5 || ist === md5) { await rename(tmp, pfad); return { groesse: n, md5: ist }; }
    await rm(tmp, { force: true });
  }
  throw new Error('MD5 stimmt nach drei Versuchen nicht');
}

const start = Date.now();
await mkdir(join(ziel, 'dateien'), { recursive: true });
await mkdir(join(ziel, 'metadaten'), { recursive: true });
await mkdir(join(ziel, 'freigaben'), { recursive: true });
const log = (s) => { console.log(s); return appendFile(join(ziel, 'protokoll.txt'), `${new Date().toISOString()} ${s}\n`); };

// ---------------------------------------------------------------- Verzeichnisse und Stammdaten (Fehler hier sind nicht fatal)
async function alleSeiten(pfad, schluessel, groesse, extra = {}) {
  const aus = [];
  for (let page = 1; page < 1000; page++) {
    const d = await json(pfad, { page, pageSize: groesse, ...extra });
    const teil = d[schluessel] ?? [];
    aus.push(...teil);
    if (!teil.length || aus.length >= (d.quantity ?? Infinity) || teil.length < groesse) break;
  }
  return aus;
}
for (const [name, fn] of [
  ['ordner', () => alleSeiten('/directories', 'directories', 20, { responseFields: ['id', 'name', 'path', 'parentID', 'quantity'] })],
  ['metadatenfelder', () => json('/metadataFields', {}).then((d) => d.metadataFields ?? d)],
  ['lizenzen', () => json('/licenses', {}).then((d) => d.licenses ?? d)],
  ['lizenzfreigaben', () => json('/licenseReleases', {}).then((d) => d.licenseReleases ?? d)],
]) {
  try { await writeFile(join(ziel, 'metadaten', `${name}.json`), JSON.stringify(await fn(), null, 1)); }
  catch (e) { await log(`Hinweis: ${name} nicht gesichert (${e.message}); die Angaben stehen zusätzlich je Datei in dateien.jsonl.`); }
}

// ---------------------------------------------------------------- Metadaten aller Dateien
const dateien = [];
let cursor = null;
do {
  const d = await json('/files', { showFiles: true, pageSize: 100, pageCursor: cursor, responseFields: DATEI_FELDER, ...UNTERFELDER });
  dateien.push(...(d.files ?? []));
  cursor = d.cursor && d.files?.length ? d.cursor : null;
  process.stdout.write(`\rMetadaten: ${dateien.length} von ${d.quantity ?? '?'}   `);
} while (cursor && dateien.length < max);
console.log('');
const liste = dateien.slice(0, max === Infinity ? undefined : max);
await writeFile(join(ziel, 'metadaten', 'dateien.jsonl'), liste.map((d) => JSON.stringify(d)).join('\n') + '\n');
const felder = [...new Set(liste.flatMap((d) => Object.values(d.metadataFields ?? {}).map((f) => f?.name).filter(Boolean)))].sort();
await writeFile(join(ziel, 'metadaten', 'uebersicht.csv'), '\ufeff' + [
  ['id', 'datei', 'ordner', 'titel', 'beschreibung', 'urheber', 'schlagwoerter', 'kollektionen', 'lizenzfreigaben', 'model_releases', 'groesse', 'md5',
    ...felder].map(csv).join(';'),
  ...liste.map((d) => [d.id, dateiname(d), d.directory?.path, d.subject, d.description, d.creator, (d.keywords ?? []).join(', '),
    (d.staticCollections ?? []).map((k) => k.name).join(', '),
    (d.licenseReleases ?? []).map((r) => `${r.licenseRelease?.name ?? r.licenseRelease?.id}${r.expires ? ` (bis ${r.expires.slice(0, 10)})` : ''}`).join(', '),
    (d.modelReleases ?? []).map((r) => r.modelRelease?.name ?? r.modelRelease?.id).join(', '), d.fileSize, d.md5sum,
    ...felder.map((f) => text(feld(d, f)))].map(csv).join(';')),
].join('\r\n'));
await log(`Metadaten von ${liste.length} Dateien gesichert (${(liste.reduce((s, d) => s + (d.fileSize ?? 0), 0) / 1e9).toFixed(1)} GB).`);

// ---------------------------------------------------------------- Dokumente an Freigaben
const freigaben = new Map();
for (const d of liste) {
  for (const [art, r] of [...(d.licenseReleases ?? []).map((x) => ['lizenz', x.licenseRelease]), ...(d.modelReleases ?? []).map((x) => ['model', x.modelRelease]),
    ...(d.propertyReleases ?? []).map((x) => ['eigentum', x.propertyRelease])]) {
    if (r?.fileURL) freigaben.set(`${art}_${r.id}`, r);
  }
}
let fFehler = 0;
for (const [k, r] of freigaben) {
  const pfad = join(ziel, 'freigaben', `${k}_${sauber(r.fileName)}`);
  if (await stat(pfad).then(() => true, () => false)) continue;
  try { await laden(r.fileURL.startsWith('http') ? r.fileURL : `${basis}${r.fileURL}`, pfad, null); } catch (e) { fFehler++; await log(`Freigabe ${k}: ${e.message}`); }
}
await log(`Dokumente an Freigaben: ${freigaben.size} (${fFehler} Fehler).`);

if (nurMeta) { await log('Nur Metadaten gesichert (--nur-metadaten).'); process.exit(0); }

// ---------------------------------------------------------------- Originaldateien
let neu = 0; let da = 0; let fehler = 0; let bytes = 0;
for (const [i, d] of liste.entries()) {
  const pfad = join(ziel, 'dateien', dateiname(d));
  try {
    const s = await stat(pfad).catch(() => null);
    if (s && (!d.md5sum || (await md5Datei(pfad)) === d.md5sum)) { da++; continue; }
    const r = await laden(`${basis}/api/v1/files/${d.id}/convert?${q({ downloadType: 'original', responseType: 'binary' })}`, pfad, d.md5sum);
    neu++; bytes += r.groesse;
  } catch (e) { fehler++; await log(`Datei ${d.id} ${d.fileName}: ${e.message}`); }
  if (i % 20 === 0 || i === liste.length - 1) {
    const min = (Date.now() - start) / 60000;
    process.stdout.write(`\rDateien: ${i + 1}/${liste.length} · neu ${neu} · schon da ${da} · Fehler ${fehler} · ${(bytes / 1e9).toFixed(1)} GB · ${min.toFixed(0)} min   `);
  }
}
console.log('');
await log(`Fertig: ${liste.length} Dateien, ${neu} neu geladen, ${da} schon vorhanden und geprüft, ${fehler} Fehler. ${fehler ? 'Bitte erneut starten.' : 'Alles vollständig.'}`);
process.exit(fehler ? 2 : 0);
