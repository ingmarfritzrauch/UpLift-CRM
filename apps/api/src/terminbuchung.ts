/**
 * Terminbuchung je Benutzer (Migration 027): reine Rechenfunktionen, ohne Datenbank, damit sie sich einzeln testen lassen.
 * Alle Zeiten sind Ortszeit Europe/Berlin (gilt auch für Meran), so wie Termine im Tagebuch gespeichert sind.
 */

export const ZEITZONE = 'Europe/Berlin';
export const KENNUNG = /^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/;

/** {"1": [["09:00","12:00"]], …}: ISO-Wochentag 1 = Montag … 7 = Sonntag. */
export type Arbeitszeiten = Record<string, [string, string][]>;

export type Seite = {
  dauern: number[]; raster_min: number; puffer_min: number; vorlauf_std: number; tage_voraus: number;
  max_pro_tag: number | null; arbeitszeiten: Arbeitszeiten;
};
export type Belegt = { datum: string; beginn: string | null; dauer_min: number | null; online: boolean };
export type Tag = { datum: string; zeiten: string[] };

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$|^24:00$/;
export const minuten = (s: string) => Number(s.slice(0, 2)) * 60 + Number(s.slice(3, 5));
export const uhrzeit = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

/** Prüft und ordnet die Arbeitszeiten; wirft mit verständlicher Meldung. Höchstens 4 Blöcke je Tag. */
export function arbeitszeitenPruefen(v: unknown): Arbeitszeiten {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error('Arbeitszeiten fehlen.');
  const aus: Arbeitszeiten = {};
  for (const [tag, bloecke] of Object.entries(v as Record<string, unknown>)) {
    if (!/^[1-7]$/.test(tag)) throw new Error('Wochentage sind 1 (Montag) bis 7 (Sonntag).');
    if (!Array.isArray(bloecke) || bloecke.length > 4) throw new Error('Je Tag höchstens 4 Zeitblöcke.');
    const liste: [string, string][] = [];
    for (const b of bloecke) {
      if (!Array.isArray(b) || b.length !== 2 || !b.every((x) => typeof x === 'string' && HHMM.test(x))) {
        throw new Error('Zeiten bitte als SS:MM angeben, z. B. 09:00.');
      }
      if (minuten(b[1]) <= minuten(b[0])) throw new Error(`Ende ${b[1]} liegt nicht nach Beginn ${b[0]}.`);
      liste.push([b[0], b[1]]);
    }
    liste.sort((x, y) => minuten(x[0]) - minuten(y[0]));
    for (let i = 1; i < liste.length; i++) {
      if (minuten(liste[i][0]) < minuten(liste[i - 1][1])) throw new Error('Zeitblöcke eines Tages dürfen sich nicht überschneiden.');
    }
    if (liste.length) aus[tag] = liste;
  }
  return aus;
}

/** Datum und Minute des Tages jetzt in Europe/Berlin. */
export function jetztOrtszeit(jetzt = new Date()): { datum: string; minute: number } {
  const t = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone: ZEITZONE, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(jetzt).map((p) => [p.type, p.value]));
  return { datum: `${t.year}-${t.month}-${t.day}`, minute: Number(t.hour) * 60 + Number(t.minute) };
}

const tagNr = (datum: string) => Math.round(Date.parse(datum + 'T00:00:00Z') / 864e5);
const ausTagNr = (n: number) => new Date(n * 864e5).toISOString().slice(0, 10);
const wochentag = (datum: string) => ((new Date(datum + 'T00:00:00Z').getUTCDay() + 6) % 7) + 1;

/** Erster und letzter buchbarer Tag ab jetzt. */
export function buchbarerZeitraum(s: Seite, jetzt = jetztOrtszeit()): [string, string] {
  const heute = tagNr(jetzt.datum);
  const frueh = heute + Math.floor((jetzt.minute + s.vorlauf_std * 60) / 1440);
  return [ausTagNr(frueh), ausTagNr(heute + s.tage_voraus)];
}

/**
 * Freie Startzeiten je Tag für eine Dauer: innerhalb der Arbeitszeiten, im Raster, nach dem Vorlauf, ohne Überschneidung mit
 * belegten Zeiten (± Puffer). Ganztägige Einträge sperren den Tag; die Tagesgrenze zählt online gebuchte Termine.
 */
export function freieZeiten(s: Seite, belegt: Belegt[], dauer: number, von: string, bis: string, jetzt = jetztOrtszeit()): Tag[] {
  const heute = tagNr(jetzt.datum);
  const ab = heute * 1440 + jetzt.minute + s.vorlauf_std * 60;
  const letzter = Math.min(tagNr(bis), heute + s.tage_voraus);
  const jeTag = new Map<string, Belegt[]>();
  for (const b of belegt) jeTag.set(b.datum, [...(jeTag.get(b.datum) ?? []), b]);
  const tage: Tag[] = [];
  for (let n = Math.max(tagNr(von), heute); n <= letzter; n++) {
    const datum = ausTagNr(n);
    const liste = jeTag.get(datum) ?? [];
    if (liste.some((b) => b.beginn == null)) continue;
    if (s.max_pro_tag != null && liste.filter((b) => b.online).length >= s.max_pro_tag) continue;
    const zeiten: string[] = [];
    for (const [a, e] of s.arbeitszeiten[String(wochentag(datum))] ?? []) {
      const ende = minuten(e);
      for (let t = Math.ceil(minuten(a) / s.raster_min) * s.raster_min; t + dauer <= ende; t += s.raster_min) {
        if (n * 1440 + t < ab) continue;
        const frei = liste.every((b) => {
          const bs = minuten(b.beginn!);
          const be = bs + (b.dauer_min ?? 30);
          return !(bs < t + dauer + s.puffer_min && be + s.puffer_min > t);
        });
        if (frei) zeiten.push(uhrzeit(t));
      }
    }
    if (zeiten.length) tage.push({ datum, zeiten });
  }
  return tage;
}

/** Ist genau diese Startzeit buchbar? (Prüfung vor dem Anlegen; die Datenbank prüft Überschneidungen noch einmal unter Sperre.) */
export function zeitBuchbar(s: Seite, belegt: Belegt[], dauer: number, datum: string, beginn: string, jetzt = jetztOrtszeit()): boolean {
  return freieZeiten(s, belegt, dauer, datum, datum, jetzt).some((t) => t.zeiten.includes(beginn));
}

// ---------------------------------------------------------------- Kalendereintrag für den Kunden

const icsText = (s: string) => s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
const kompakt = (datum: string, zeit: string) => datum.replace(/-/g, '') + 'T' + zeit.replace(':', '') + '00';

export function terminIcs(t: { id: string; titel: string; datum: string; beginn: string; dauer: number; ort: string | null; beschreibung: string }): string {
  const ende = minuten(t.beginn) + t.dauer;
  const endDatum = ende >= 1440 ? ausTagNr(tagNr(t.datum) + 1) : t.datum;
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Uplift CRM//Terminbuchung//DE', 'METHOD:PUBLISH', 'BEGIN:VEVENT',
    `UID:${t.id}@uplift-crm`, `DTSTAMP:${new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '')}`,
    `DTSTART;TZID=${ZEITZONE}:${kompakt(t.datum, t.beginn)}`, `DTEND;TZID=${ZEITZONE}:${kompakt(endDatum, uhrzeit(ende % 1440))}`,
    `SUMMARY:${icsText(t.titel)}`, ...(t.ort ? [`LOCATION:${icsText(t.ort)}`] : []), `DESCRIPTION:${icsText(t.beschreibung)}`,
    'END:VEVENT', 'END:VCALENDAR'].join('\r\n') + '\r\n';
}

// ---------------------------------------------------------------- E-Mail-Signatur

export type Signatur = {
  gruss: string | null; name: string | null; position: string | null; firma: string | null; adresse: string | null;
  telefon: string | null; mobil: string | null; email: string | null; web: string | null; zusatz: string | null;
  mit_buchung: boolean; buchung_text: string; farbe: string | null;
};

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const zeilen = (s: string) => esc(s).replace(/\r?\n/g, '<br>');
const webHref = (w: string) => (/^https?:\/\//i.test(w) ? w : `https://${w}`);
const telHref = (t: string) => 'tel:' + t.replace(/[^\d+]/g, '');

/**
 * Signatur als HTML für Outlook und andere Mailprogramme: nur Tabellen und Inline-Stile, keine Bilder.
 * Der Knopf zur Buchungsseite erscheint, wenn mit_buchung gesetzt und eine Adresse übergeben ist (Seite eingeschaltet).
 */
export function signaturHtml(s: Signatur, buchungUrl: string | null): string {
  const farbe = s.farbe ?? '#1d2bd8';
  const schrift = 'font-family:Arial,Helvetica,sans-serif;font-size:13px;line-height:1.45;color:#222222';
  const z: string[] = [];
  if (s.gruss) z.push(`<tr><td style="${schrift};padding:0 0 10px 0">${zeilen(s.gruss)}</td></tr>`);
  if (s.name) z.push(`<tr><td style="${schrift};font-size:14px;font-weight:bold;color:${farbe}">${esc(s.name)}</td></tr>`);
  if (s.position) z.push(`<tr><td style="${schrift};color:#555555">${esc(s.position)}</td></tr>`);
  if (s.firma || s.adresse) {
    z.push(`<tr><td style="${schrift};padding-top:6px">${s.firma ? `<b>${esc(s.firma)}</b>` : ''}${s.firma && s.adresse ? '<br>' : ''}${s.adresse ? zeilen(s.adresse) : ''}</td></tr>`);
  }
  const kontakt = [
    s.telefon && `Tel. <a href="${esc(telHref(s.telefon))}" style="color:#222222;text-decoration:none">${esc(s.telefon)}</a>`,
    s.mobil && `Mobil <a href="${esc(telHref(s.mobil))}" style="color:#222222;text-decoration:none">${esc(s.mobil)}</a>`,
    s.email && `<a href="mailto:${esc(s.email)}" style="color:${farbe};text-decoration:none">${esc(s.email)}</a>`,
    s.web && `<a href="${esc(webHref(s.web))}" style="color:${farbe};text-decoration:none">${esc(s.web.replace(/^https?:\/\//i, ''))}</a>`,
  ].filter(Boolean);
  if (kontakt.length) z.push(`<tr><td style="${schrift};padding-top:6px">${kontakt.join('<br>')}</td></tr>`);
  if (s.mit_buchung && buchungUrl) {
    z.push(`<tr><td style="padding-top:12px"><table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>`
      + `<td bgcolor="${farbe}" style="border-radius:6px;background:${farbe}">`
      + `<a href="${esc(buchungUrl)}" style="display:inline-block;padding:8px 16px;font-family:Arial,Helvetica,sans-serif;font-size:13px;font-weight:bold;color:#ffffff;text-decoration:none;border-radius:6px">`
      + `${esc(s.buchung_text)} &#8250;</a></td></tr></table></td></tr>`);
  }
  if (s.zusatz) z.push(`<tr><td style="${schrift};font-size:11px;color:#777777;padding-top:12px">${zeilen(s.zusatz)}</td></tr>`);
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse">${z.join('')}</table>`;
}

/** Dieselbe Signatur als reiner Text (für Mailprogramme ohne HTML). */
export function signaturText(s: Signatur, buchungUrl: string | null): string {
  return [
    s.gruss, '', s.name, s.position, s.firma, s.adresse,
    s.telefon && `Tel. ${s.telefon}`, s.mobil && `Mobil ${s.mobil}`, s.email, s.web,
    s.mit_buchung && buchungUrl ? `\n${s.buchung_text}: ${buchungUrl}` : null,
    s.zusatz ? `\n${s.zusatz}` : null,
  ].filter((x) => x != null).join('\n').replace(/\n{3,}/g, '\n\n').trim();
}
