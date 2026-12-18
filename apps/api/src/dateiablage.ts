import { BadRequestException, NotFoundException, PayloadTooLargeException } from '@nestjs/common';
import { createHash, randomBytes } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdir, open, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { Request, Response } from 'express';

/**
 * Dateitypen in Studio und Dateiablage.
 *
 * Alle Studio-Medien (und Logo/Titelbild des Shops) liegen in der Dateiablage auf dem Server, nicht in der Datenbank:
 * Verzeichnis DATEI_VERZEICHNIS (im Betrieb /srv/uplift/data/objects), Unterordner medien/<2 Zeichen>/<SHA-256>. Gleiche
 * Inhalte liegen nur einmal da. Ältere Datensätze mit Inhalt in der Datenbank verschiebt db/migrate.mjs beim Start.
 * Uploads außerhalb von Studio (Portal, Aktivitäten) sind bis 25 MB groß (KLEIN_MAX).
 * Die Schnittstelle /api/v1 für NAV liefert nur Dateien bis 25 MB (Grenze der Gegenseite).
 */
export const KLEIN_MAX = 25 * 1024 * 1024;
export const API_GRENZE = KLEIN_MAX;
/** Höchstgröße einer Datei in Studio, einstellbar mit MEDIUM_MAX_GB (Standard 20 GB, höchstens 50 GB wie in der Datenbank). */
export const MEDIUM_GROSS_MAX = Math.min(50, Math.max(1, Number(process.env.MEDIUM_MAX_GB) || 20)) * 1024 ** 3;

const text = (b: Buffer, von: number, bis: number) => b.subarray(von, bis).toString('latin1');
const ftyp = (b: Buffer) => text(b, 4, 8) === 'ftyp';
const marke = (b: Buffer) => text(b, 8, 12);
const PS = (b: Buffer) => text(b, 0, 4) === '%!PS';
const EPS_BINAER = (b: Buffer) => b.subarray(0, 4).equals(Buffer.from([0xc5, 0xd0, 0xd3, 0xc6]));
const PDF = (b: Buffer) => text(b, 0, 5) === '%PDF-';
const EBML = (b: Buffer) => b.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3]));
const INDD = Buffer.from('0606edf5d81d46e5bd31efe7fe74b71d', 'hex');
const HEIC_MARKEN = ['heic', 'heix', 'heim', 'heis', 'hevc', 'hevx', 'mif1', 'msf1'];

type Typ = { mime: string; endungen: string[]; name: string; pruefen: (b: Buffer) => boolean };

/** Erlaubte Typen in der Reihenfolge, in der der Inhalt erkannt wird, wenn die Endung nichts sagt. */
export const DATEITYPEN: Typ[] = [
  { mime: 'image/jpeg', endungen: ['jpg', 'jpeg', 'jpe'], name: 'JPEG', pruefen: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  { mime: 'image/png', endungen: ['png'], name: 'PNG', pruefen: (b) => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) },
  { mime: 'image/webp', endungen: ['webp'], name: 'WebP', pruefen: (b) => text(b, 0, 4) === 'RIFF' && text(b, 8, 12) === 'WEBP' },
  { mime: 'image/gif', endungen: ['gif'], name: 'GIF', pruefen: (b) => text(b, 0, 4) === 'GIF8' },
  { mime: 'image/tiff', endungen: ['tif', 'tiff'], name: 'TIFF', pruefen: (b) => ['II*\0', 'MM\0*'].includes(text(b, 0, 4)) },
  { mime: 'image/vnd.adobe.photoshop', endungen: ['psd', 'psb'], name: 'Photoshop (PSD/PSB)', pruefen: (b) => text(b, 0, 4) === '8BPS' },
  { mime: 'image/heic', endungen: ['heic', 'heif'], name: 'HEIC', pruefen: (b) => ftyp(b) && HEIC_MARKEN.includes(marke(b)) },
  { mime: 'application/pdf', endungen: ['pdf'], name: 'PDF', pruefen: PDF },
  // Illustrator speichert als PDF oder (alt) als PostScript.
  { mime: 'application/illustrator', endungen: ['ai'], name: 'Illustrator (AI)', pruefen: (b) => PDF(b) || PS(b) },
  { mime: 'application/postscript', endungen: ['eps', 'ps'], name: 'PostScript/EPS', pruefen: (b) => PS(b) || EPS_BINAER(b) },
  { mime: 'application/x-indesign', endungen: ['indd'], name: 'InDesign (INDD)', pruefen: (b) => b.subarray(0, 16).equals(INDD) },
  { mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', endungen: ['docx'], name: 'Word (DOCX)',
    pruefen: (b) => text(b, 0, 4) === 'PK\x03\x04' },
  { mime: 'video/quicktime', endungen: ['mov', 'qt'], name: 'QuickTime (MOV)',
    pruefen: (b) => ['ftyp', 'moov', 'mdat', 'wide', 'free', 'skip', 'pnot'].includes(text(b, 4, 8)) },
  { mime: 'video/x-m4v', endungen: ['m4v'], name: 'M4V', pruefen: ftyp },
  { mime: 'video/mp4', endungen: ['mp4'], name: 'MP4', pruefen: (b) => ftyp(b) && !HEIC_MARKEN.includes(marke(b)) },
  { mime: 'video/webm', endungen: ['webm'], name: 'WebM', pruefen: EBML },
  { mime: 'video/x-matroska', endungen: ['mkv'], name: 'Matroska (MKV)', pruefen: EBML },
  { mime: 'video/x-msvideo', endungen: ['avi'], name: 'AVI', pruefen: (b) => text(b, 0, 4) === 'RIFF' && text(b, 8, 11) === 'AVI' },
  { mime: 'audio/mpeg', endungen: ['mp3'], name: 'MP3', pruefen: (b) => text(b, 0, 3) === 'ID3' || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0) },
];
/** Dateien mit der Endung .file aus dem alten Archiv: Typ aus dem Inhalt, sonst als unbekannte Datei. */
const UNBEKANNT = 'application/octet-stream';

export const ERLAUBT_TEXT = 'JPG, PNG, WebP, GIF, TIF, HEIC, PSD/PSB, AI, EPS, PS, INDD, PDF, DOCX, MP4, M4V, MOV, MKV, AVI, WebM, MP3';
/** Für das accept-Attribut von Datei-Auswahlen. */
export const ENDUNGEN = [...DATEITYPEN.flatMap((t) => t.endungen), 'file'];

/** Prüfung je MIME-Typ (für Stellen, die schon einen Typ kennen). */
export const MEDIUM_TYPEN: Record<string, (b: Buffer) => boolean> = Object.fromEntries(DATEITYPEN.map((t) => [t.mime, t.pruefen]));

const endung = (name: string) => (name.match(/\.([A-Za-z0-9]{1,6})$/)?.[1] ?? '').toLowerCase();

/**
 * Bestimmt den Dateityp aus Endung und Dateianfang (mindestens 64 Bytes). Wirft 400, wenn der Typ nicht erlaubt ist oder
 * der Inhalt nicht zur Endung passt. Ohne bekannte Endung zählt der Inhalt (und der angegebene MIME-Typ, wenn er passt).
 */
export function mediumTyp(dateiName: string, angegeben: string | undefined, anfang: Buffer): string {
  const e = endung(dateiName);
  const nachEndung = DATEITYPEN.find((t) => t.endungen.includes(e));
  if (nachEndung) {
    if (nachEndung.pruefen(anfang)) return nachEndung.mime;
    // Häufig: .jpg, das eigentlich PNG ist, oder .mov als MP4. Dann zählt der erkannte Inhalt, wenn er erlaubt ist.
    const erkannt = DATEITYPEN.find((t) => t.pruefen(anfang));
    if (erkannt) return erkannt.mime;
    throw new BadRequestException(`Der Dateiinhalt passt nicht zum Dateityp ${nachEndung.name}.`);
  }
  const a = String(angegeben ?? '').split(';')[0].trim().toLowerCase();
  const nachAngabe = DATEITYPEN.find((t) => t.mime === a && t.pruefen(anfang));
  if (nachAngabe) return nachAngabe.mime;
  const erkannt = DATEITYPEN.find((t) => t.pruefen(anfang));
  if (erkannt) return erkannt.mime;
  if (e === 'file') return UNBEKANNT;
  throw new BadRequestException(`Dieser Dateityp ist in Studio nicht erlaubt. Erlaubt sind ${ERLAUBT_TEXT}.`);
}

/** Kann der Browser die Datei selbst anzeigen (Vorschau)? */
export const anzeigbar = (mime: string) =>
  ['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'application/pdf', 'video/mp4', 'video/webm', 'video/x-m4v', 'audio/mpeg'].includes(mime);

// ---------------------------------------------------------------- Ablage auf dem Server

/** Ohne DATEI_VERZEICHNIS: Ordner dateien im Projektverzeichnis (wie db/migrate.mjs), nur für Entwicklung und Tests. */
export function ablageVerzeichnis(env = process.env) {
  return resolve(env.DATEI_VERZEICHNIS || join(__dirname, '..', '..', '..', 'dateien'));
}
export const ablagePfad = (sha: string) => {
  if (!/^[0-9a-f]{64}$/.test(sha)) throw new Error('Ungültiger Hash');
  return join(ablageVerzeichnis(), 'medien', sha.slice(0, 2), sha);
};

export type Empfangen = { pfad: string; groesse: number; sha256: string; anfang: Buffer };

/**
 * Liest den Anfragekörper als Datenstrom in eine Zwischendatei (nie ganz in den Speicher), berechnet dabei SHA-256 und
 * bricht ab, sobald max überschritten ist.
 */
export async function empfangen(req: Request, max: number): Promise<Empfangen> {
  const laenge = Number(req.header('content-length'));
  if (laenge > max) throw new PayloadTooLargeException(`Die Datei ist zu groß (höchstens ${Math.round(max / 1024 ** 3)} GB).`);
  const tmp = join(ablageVerzeichnis(), 'tmp');
  await mkdir(tmp, { recursive: true });
  const pfad = join(tmp, randomBytes(12).toString('hex'));
  const hash = createHash('sha256');
  const anfang: Buffer[] = [];
  let groesse = 0;
  const aus = createWriteStream(pfad, { mode: 0o600 });
  try {
    await new Promise<void>((fertig, fehler) => {
      req.on('data', (stueck: Buffer) => {
        groesse += stueck.length;
        if (groesse > max) {
          req.pause();
          fehler(new PayloadTooLargeException(`Die Datei ist zu groß (höchstens ${Math.round(max / 1024 ** 3)} GB).`));
          return;
        }
        if (groesse - stueck.length < 64) anfang.push(stueck.subarray(0, 64));
        hash.update(stueck);
        if (!aus.write(stueck)) { req.pause(); aus.once('drain', () => req.resume()); }
      });
      req.on('end', () => aus.end(() => fertig()));
      req.on('error', fehler);
      req.on('aborted', () => fehler(new BadRequestException('Upload abgebrochen.')));
      aus.on('error', fehler);
    });
  } catch (e) {
    aus.destroy();
    await rm(pfad, { force: true });
    throw e;
  }
  if (!groesse) { await rm(pfad, { force: true }); throw new BadRequestException('Die Datei ist leer.'); }
  return { pfad, groesse, sha256: hash.digest('hex'), anfang: Buffer.concat(anfang).subarray(0, 64) };
}

/**
 * Wie empfangen, aber aus einem Web-Datenstrom (z. B. fetch-Antwort beim Abruf aus pixx.io). Wirft einen Fehler mit
 * verständlichem Text, wenn die Datei leer oder größer als max ist.
 */
export async function stromEmpfangen(strom: ReadableStream<Uint8Array>, max: number): Promise<Empfangen> {
  const tmp = join(ablageVerzeichnis(), 'tmp');
  await mkdir(tmp, { recursive: true });
  const pfad = join(tmp, randomBytes(12).toString('hex'));
  const hash = createHash('sha256');
  const anfang: Buffer[] = [];
  let groesse = 0;
  // Mit pipeline in eine Datei (Gegendruck wie bei fs-Streams); for-await mit einzelnen Schreibaufrufen brachte undici zum Absturz.
  const pruefen = new Transform({
    transform(stueck: Buffer, _k, weiter) {
      if (groesse < 64) anfang.push(stueck.subarray(0, 64 - groesse));
      groesse += stueck.length;
      if (groesse > max) { weiter(new PayloadTooLargeException(`Die Datei ist zu groß (höchstens ${Math.round(max / 1024 ** 3)} GB).`)); return; }
      hash.update(stueck);
      weiter(null, stueck);
    },
  });
  try {
    await pipeline(Readable.fromWeb(strom as import('node:stream/web').ReadableStream<Uint8Array>), pruefen, createWriteStream(pfad, { mode: 0o600 }));
  } catch (e) {
    await rm(pfad, { force: true });
    throw e;
  }
  if (!groesse) { await rm(pfad, { force: true }); throw new BadRequestException('Die Datei ist leer.'); }
  return { pfad, groesse, sha256: hash.digest('hex'), anfang: Buffer.concat(anfang).subarray(0, 64) };
}

/** Zwischendatei in die Ablage legen (gleicher Inhalt liegt nur einmal da). */
export async function ablegen(e: Empfangen) {
  const ziel = ablagePfad(e.sha256);
  await mkdir(join(ziel, '..'), { recursive: true });
  if (await stat(ziel).then(() => true, () => false)) await rm(e.pfad, { force: true });
  else await rename(e.pfad, ziel);
}

export const verwerfen = (e: Empfangen) => rm(e.pfad, { force: true });

/** Datei aus dem Speicher in die Ablage legen (atomar über eine Zwischendatei). Gibt den SHA-256-Wert zurück. */
export async function pufferAblegen(inhalt: Buffer): Promise<string> {
  const sha = createHash('sha256').update(inhalt).digest('hex');
  const ziel = ablagePfad(sha);
  if (await stat(ziel).then(() => true, () => false)) return sha;
  const tmp = join(ablageVerzeichnis(), 'tmp');
  await mkdir(tmp, { recursive: true });
  const pfad = join(tmp, randomBytes(12).toString('hex'));
  await writeFile(pfad, inhalt, { mode: 0o600 });
  await mkdir(join(ziel, '..'), { recursive: true });
  await rename(pfad, ziel);
  return sha;
}

/** Inhalt einer Datei: aus der Datenbank (ältere Datensätze) oder aus der Ablage. */
export async function dateiInhalt(d: { sha256: string; inhalt?: Buffer | null }, max = KLEIN_MAX): Promise<Buffer> {
  return d.inhalt ?? ablageLesen(d.sha256, max);
}

/** Datei aus der Ablage entfernen. */
export const ablageLoeschen = (sha: string) => rm(ablagePfad(sha), { force: true });

/** Datei einer großen Ablage als Puffer (z. B. für ZIP), nur bis max. */
export async function ablageLesen(sha: string, max: number): Promise<Buffer> {
  const f = await open(ablagePfad(sha), 'r').catch(() => { throw new NotFoundException('Datei fehlt in der Ablage.'); });
  try {
    if ((await f.stat()).size > max) throw new PayloadTooLargeException('Die Datei ist zu groß. Bitte einzeln herunterladen.');
    return await f.readFile();
  } finally { await f.close(); }
}

/**
 * Sendet eine Mediendatei: aus der Datenbank (inhalt) oder aus der Ablage (mit Range-Anfragen, damit Videos
 * springen können und große Downloads fortgesetzt werden).
 */
export function mediumSenden(res: Response, d: { datei_name: string; mime_typ: string; sha256: string; inhalt: Buffer | null },
  koepfe: Record<string, string>) {
  for (const [k, v] of Object.entries(koepfe)) res.setHeader(k, v);
  res.setHeader('Content-Type', d.mime_typ);
  if (d.inhalt) { res.send(d.inhalt); return; }
  res.sendFile(ablagePfad(d.sha256), { headers: { 'Content-Type': d.mime_typ }, etag: true, lastModified: false, acceptRanges: true, dotfiles: 'deny' },
    (err) => {
      if (!err || res.headersSent) return;
      res.status(404).type('application/json').send(JSON.stringify({ statusCode: 404, message: 'Datei fehlt in der Ablage.' }));
    });
}

/** Nach dem Löschen eines Mediums: Datei aus der Ablage entfernen, wenn kein Medium sie mehr braucht. */
export async function ablageAufraeumen(db: { system: (sql: string, p: unknown[]) => Promise<{ rows: { benutzt: boolean }[] }> },
  sha: string | null | undefined) {
  if (!sha) return;
  const { rows } = await db.system('select app.ablage_benutzt($1) as benutzt', [sha]);
  if (!rows[0]?.benutzt) await ablageLoeschen(sha);
}
