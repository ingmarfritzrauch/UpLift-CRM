import {
  BadRequestException, Body, ConflictException, Controller, Get, Header, HttpCode, HttpException, NotFoundException, Param, Post, Put,
  Query, Req, Res, UseGuards,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { AuthGuard, BenutzerId } from './auth';
import { DbService } from './db.service';
import { felder, uuid } from './eingabe';
import {
  arbeitszeitenPruefen, Belegt, buchbarerZeitraum, freieZeiten, KENNUNG, Seite, Signatur, signaturHtml, signaturText,
  terminIcs, zeitBuchbar,
} from './terminbuchung';
import { BUCHEN_SEITE, BUCHEN_SKRIPT, BUCHEN_STIL } from './terminbuchung-seite';

/**
 * Terminbuchung je Benutzer und E-Mail-Signatur (Migration 027).
 *
 * Öffentlich, ohne Anmeldung (Kunden buchen):
 *   GET  /buchen/<kennung>                         Buchungsseite (HTML)
 *   GET  /api/v1/buchen/<kennung>                  Angaben zur Seite
 *   GET  /api/v1/buchen/<kennung>/zeiten?dauer=30  freie Zeiten je Tag
 *   POST /api/v1/buchen/<kennung>                  Termin buchen → legt beim Benutzer einen Kundentermin an
 *
 * Für den angemeldeten Benutzer (je Mandant):
 *   GET/PUT /api/ich/buchung?mandant=…   eigene Buchungsseite einstellen
 *   GET/PUT /api/ich/signatur?mandant=…  eigene Signatur, mit HTML zum Kopieren nach Outlook
 */

function kennung(v: string): string {
  const k = String(v ?? '').toLowerCase();
  if (!KENNUNG.test(k)) throw new NotFoundException('Diese Buchungsseite gibt es nicht.');
  return k;
}

type SeiteZeile = Seite & {
  benutzer_id: string; mandant_id: string; kennung: string; benutzer: string; mandant: string; farbe: string | null;
  titel: string; einleitung: string | null; ort: string | null;
};

const datumText = (d: unknown) => (d instanceof Date
  ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` : String(d));

/** Öffentliche Adresse des Servers: OEFFENTLICHE_ADRESSE (z. B. https://crm.rs-europa.com), sonst aus der Anfrage. */
export function basisAdresse(req: Request, env = process.env): string {
  if (env.OEFFENTLICHE_ADRESSE) return env.OEFFENTLICHE_ADRESSE.replace(/\/+$/, '');
  return `${req.protocol}://${req.get('host')}`;
}

// Einfache Bremse gegen Massenbuchungen: höchstens 5 Buchungen je Adresse in 10 Minuten.
const versuche = new Map<string, number[]>();
function bremse(ip: string, jetzt = Date.now()) {
  const liste = (versuche.get(ip) ?? []).filter((t) => jetzt - t < 10 * 60e3);
  if (liste.length >= 5) throw new HttpException('Zu viele Buchungen in kurzer Zeit. Bitte später noch einmal versuchen.', 429);
  liste.push(jetzt);
  versuche.set(ip, liste);
  if (versuche.size > 5000) versuche.clear();
}

const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/;

@Controller('api/v1/buchen')
export class BuchungOeffentlichController {
  constructor(private readonly db: DbService) {}

  private async seite(k: string): Promise<SeiteZeile> {
    const s = (await this.db.system('select * from app.buchung_seite($1)', [kennung(k)])).rows[0];
    if (!s) throw new NotFoundException('Diese Buchungsseite gibt es nicht oder sie ist ausgeschaltet.');
    return s as SeiteZeile;
  }

  private async belegt(k: string, von: string, bis: string): Promise<Belegt[]> {
    const { rows } = await this.db.system('select * from app.buchung_belegt($1, $2, $3)', [kennung(k), von, bis]);
    return rows.map((r) => ({ datum: datumText(r.datum), beginn: r.beginn?.slice(0, 5) ?? null, dauer_min: r.dauer_min, online: r.online }));
  }

  @Get(':kennung')
  @Header('Cache-Control', 'no-cache')
  async angaben(@Param('kennung') k: string) {
    const s = await this.seite(k);
    const [von, bis] = buchbarerZeitraum(s);
    return {
      kennung: s.kennung, benutzer: s.benutzer, mandant: s.mandant, farbe: s.farbe, titel: s.titel, einleitung: s.einleitung, ort: s.ort,
      dauern: s.dauern, von, bis, zeitzone: 'Europe/Berlin',
    };
  }

  @Get(':kennung/zeiten')
  @Header('Cache-Control', 'no-cache')
  async zeiten(@Param('kennung') k: string, @Query('dauer') dRoh?: string) {
    const s = await this.seite(k);
    const dauer = dRoh ? Number(dRoh) : s.dauern[0];
    if (!s.dauern.includes(dauer)) throw new BadRequestException('Diese Dauer ist nicht buchbar.');
    const [von, bis] = buchbarerZeitraum(s);
    return { dauer, tage: freieZeiten(s, await this.belegt(k, von, bis), dauer, von, bis) };
  }

  @Post(':kennung')
  @HttpCode(201)
  async buchen(@Param('kennung') k: string, @Body() body: unknown, @Req() req: Request) {
    const w = felder(body, ['datum', 'beginn', 'dauer', 'name', 'email', 'telefon', 'firma', 'nachricht', 'website'], ['datum', 'beginn', 'dauer', 'name', 'email']);
    // Unsichtbares Feld „website“: füllen nur Roboter aus.
    if (w.website) throw new BadRequestException('Buchung abgelehnt.');
    const datum = String(w.datum);
    const beginn = String(w.beginn);
    const dauer = Number(w.dauer);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(datum) || !/^\d{2}:\d{2}$/.test(beginn)) throw new BadRequestException('Datum oder Uhrzeit ungültig.');
    const name = String(w.name).slice(0, 120);
    const email = String(w.email).toLowerCase();
    if (!EMAIL.test(email) || email.length > 254) throw new BadRequestException('Bitte eine gültige E-Mail-Adresse angeben.');
    const kurz = (v: unknown, n: number) => (v == null ? null : String(v).slice(0, n));
    const s = await this.seite(k);
    if (!s.dauern.includes(dauer)) throw new BadRequestException('Diese Dauer ist nicht buchbar.');
    if (!zeitBuchbar(s, await this.belegt(k, datum, datum), dauer, datum, beginn)) {
      throw new ConflictException('Diese Zeit ist nicht mehr frei. Bitte eine andere wählen.');
    }
    bremse(req.ip ?? 'unbekannt');
    let r;
    try {
      r = (await this.db.system('select * from app.buchung_anlegen($1, $2, $3, $4, $5, $6, $7, $8, $9)',
        [s.kennung, datum, beginn, dauer, name, email, kurz(w.telefon, 50), kurz(w.firma, 120), kurz(w.nachricht, 2000)])).rows[0];
    } catch (e) {
      if ((e as { code?: string }).code === 'UP409') throw new ConflictException((e as Error).message + '. Bitte eine andere Zeit wählen.');
      throw e;
    }
    const titel = `${s.titel} mit ${s.benutzer}`;
    return {
      ok: true, datum, beginn, dauer, benutzer: s.benutzer, mandant: s.mandant, ort: r.ort,
      ics: terminIcs({ id: r.id, titel, datum, beginn, dauer, ort: r.ort, beschreibung: `${titel} (${s.mandant}), gebucht von ${name}.` }),
    };
  }
}

/** Die Buchungsseite selbst (eigenständiges HTML, Skript und Stile als eigene Dateien wegen der Sicherheitsrichtlinie). */
@Controller('buchen')
export class BuchungSeiteController {
  @Get('buchen.js')
  @Header('Content-Type', 'text/javascript; charset=utf-8')
  @Header('Cache-Control', 'no-cache')
  skript() { return BUCHEN_SKRIPT; }

  @Get('buchen.css')
  @Header('Content-Type', 'text/css; charset=utf-8')
  @Header('Cache-Control', 'no-cache')
  stil() { return BUCHEN_STIL; }

  @Get(':kennung')
  seite(@Param('kennung') k: string, @Res() res: Response) {
    kennung(k);
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache');
    res.send(BUCHEN_SEITE);
  }
}

// ---------------------------------------------------------------- Eigene Einstellungen

const BUCHUNG_FELDER = ['aktiv', 'kennung', 'titel', 'einleitung', 'ort', 'raster_min', 'puffer_min', 'vorlauf_std', 'tage_voraus', 'max_pro_tag'];
const SIGNATUR_FELDER = ['gruss', 'name', 'position', 'firma', 'adresse', 'telefon', 'mobil', 'email', 'web', 'zusatz', 'mit_buchung', 'buchung_text', 'farbe'];

/** Vorschlag für die Kennung aus dem Namen: „Lena Moser“ → „lena-moser“. */
export function kennungVorschlag(name: string): string {
  const k = name.toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss')
    .normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, '');
  return KENNUNG.test(k) ? k : 'termin';
}

function zahl(v: unknown, feld: string, erlaubt?: (n: number) => boolean) {
  if (v == null) return null;
  const n = Number(v);
  if (!Number.isInteger(n) || (erlaubt && !erlaubt(n))) throw new BadRequestException(`${feld} hat einen ungültigen Wert.`);
  return n;
}

@Controller('api/ich')
@UseGuards(AuthGuard)
export class MeineBuchungController {
  constructor(private readonly db: DbService) {}

  private async mitglied(c: import('pg').PoolClient, b: string, m: string) {
    const r = (await c.query('select m.name, m.farbe from app.benutzer_mandant bm join app.mandant m on m.id = bm.mandant_id where bm.benutzer_id = $1 and bm.mandant_id = $2', [b, m])).rows[0];
    if (!r) throw new NotFoundException('Mandant nicht gefunden.');
    return r as { name: string; farbe: string };
  }

  @Get('buchung')
  lesen(@BenutzerId() b: string, @Query('mandant') mRoh: string, @Req() req: Request) {
    const m = uuid(mRoh, 'mandant');
    return this.db.alsBenutzer(b, async (c) => {
      await this.mitglied(c, b, m);
      const r = (await c.query('select * from app.benutzer_buchung where benutzer_id = $1 and mandant_id = $2', [b, m])).rows[0];
      const name = (await c.query('select name from app.benutzer where id = $1', [b])).rows[0].name as string;
      const v = r ?? {
        benutzer_id: b, mandant_id: m, aktiv: false, kennung: kennungVorschlag(name), titel: 'Termin vereinbaren', einleitung: null, ort: null,
        dauern: [30], raster_min: 30, puffer_min: 0, vorlauf_std: 24, tage_voraus: 30, max_pro_tag: null,
        arbeitszeiten: { 1: [['09:00', '12:00'], ['13:00', '17:00']], 2: [['09:00', '12:00'], ['13:00', '17:00']], 3: [['09:00', '12:00'], ['13:00', '17:00']], 4: [['09:00', '12:00'], ['13:00', '17:00']], 5: [['09:00', '12:00']] },
      };
      const gebucht = (await c.query(
        `select count(*)::int as n from app.aktivitaet where zustaendig_id = $1 and mandant_id = $2 and online_gebucht and datum >= current_date`, [b, m])).rows[0].n;
      return { ...v, gespeichert: !!r, adresse: `${basisAdresse(req)}/buchen/${v.kennung}`, kommende_buchungen: gebucht };
    });
  }

  @Put('buchung')
  speichern(@BenutzerId() b: string, @Query('mandant') mRoh: string, @Body() body: unknown, @Req() req: Request) {
    const m = uuid(mRoh, 'mandant');
    const w = felder(body, BUCHUNG_FELDER, ['kennung']);
    const roh = body as Record<string, unknown>;
    const kenn = String(w.kennung).toLowerCase();
    if (!KENNUNG.test(kenn)) throw new BadRequestException('Die Adresse darf nur Kleinbuchstaben, Ziffern und Bindestriche haben (3 bis 40 Zeichen).');
    if (w.aktiv != null && typeof w.aktiv !== 'boolean') throw new BadRequestException('aktiv muss true oder false sein.');
    const dauern = roh.dauern ?? [30];
    if (!Array.isArray(dauern) || !dauern.length || dauern.length > 5 || dauern.some((d) => !Number.isInteger(d) || d < 10 || d > 240)) {
      throw new BadRequestException('Dauern: 1 bis 5 Werte zwischen 10 und 240 Minuten.');
    }
    let zeiten;
    try { zeiten = arbeitszeitenPruefen(roh.arbeitszeiten); } catch (e) { throw new BadRequestException((e as Error).message); }
    if (!Object.keys(zeiten).length && w.aktiv) throw new BadRequestException('Bitte mindestens einen Tag mit buchbaren Zeiten angeben.');
    const werte = [
      b, m, w.aktiv ?? false, kenn, w.titel ?? 'Termin vereinbaren', w.einleitung, w.ort, [...new Set(dauern as number[])].sort((x, y) => x - y),
      zahl(w.raster_min, 'Raster', (n) => [10, 15, 20, 30, 60].includes(n)) ?? 30,
      zahl(w.puffer_min, 'Puffer', (n) => n >= 0 && n <= 120) ?? 0,
      zahl(w.vorlauf_std, 'Vorlauf', (n) => n >= 0 && n <= 720) ?? 24,
      zahl(w.tage_voraus, 'Tage im Voraus', (n) => n >= 1 && n <= 180) ?? 30,
      zahl(w.max_pro_tag, 'Termine je Tag', (n) => n >= 1 && n <= 20),
      JSON.stringify(zeiten),
    ];
    return this.db.alsBenutzer(b, async (c) => {
      await this.mitglied(c, b, m);
      // Kennungen anderer sind per RLS unsichtbar; die öffentliche Funktion verrät nur eingeschaltete. Die Eindeutigkeit sichert der Index.
      if ((await c.query('select 1 from app.buchung_seite($1) where not (benutzer_id = $2 and mandant_id = $3)', [kenn, b, m])).rowCount) {
        throw new BadRequestException('Diese Adresse benutzt schon jemand anderes.');
      }
      try {
        await c.query(
          `insert into app.benutzer_buchung (benutzer_id, mandant_id, aktiv, kennung, titel, einleitung, ort, dauern, raster_min, puffer_min,
             vorlauf_std, tage_voraus, max_pro_tag, arbeitszeiten)
           values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
           on conflict (benutzer_id, mandant_id) do update set aktiv = excluded.aktiv, kennung = excluded.kennung, titel = excluded.titel,
             einleitung = excluded.einleitung, ort = excluded.ort, dauern = excluded.dauern, raster_min = excluded.raster_min,
             puffer_min = excluded.puffer_min, vorlauf_std = excluded.vorlauf_std, tage_voraus = excluded.tage_voraus,
             max_pro_tag = excluded.max_pro_tag, arbeitszeiten = excluded.arbeitszeiten`, werte);
      } catch (e) {
        if ((e as { code?: string }).code === '23505') throw new BadRequestException('Diese Adresse benutzt schon jemand anderes.');
        throw e;
      }
      const r = (await c.query('select * from app.benutzer_buchung where benutzer_id = $1 and mandant_id = $2', [b, m])).rows[0];
      return { ...r, gespeichert: true, adresse: `${basisAdresse(req)}/buchen/${r.kennung}` };
    });
  }

  @Get('signatur')
  signatur(@BenutzerId() b: string, @Query('mandant') mRoh: string, @Req() req: Request) {
    const m = uuid(mRoh, 'mandant');
    return this.db.alsBenutzer(b, (c) => this.signaturLaden(c, b, m, req));
  }

  @Put('signatur')
  signaturSpeichern(@BenutzerId() b: string, @Query('mandant') mRoh: string, @Body() body: unknown, @Req() req: Request) {
    const m = uuid(mRoh, 'mandant');
    const w = felder(body, SIGNATUR_FELDER);
    if (w.mit_buchung != null && typeof w.mit_buchung !== 'boolean') throw new BadRequestException('mit_buchung muss true oder false sein.');
    if (w.farbe != null && !/^#[0-9a-fA-F]{6}$/.test(String(w.farbe))) throw new BadRequestException('Farbe bitte als #RRGGBB.');
    const grenzen: Record<string, number> = { gruss: 200, name: 100, position: 100, firma: 200, adresse: 300, telefon: 50, mobil: 50, email: 200, web: 200, zusatz: 1000, buchung_text: 60 };
    for (const [f, n] of Object.entries(grenzen)) if (w[f] != null && String(w[f]).length > n) throw new BadRequestException(`${f} ist zu lang (höchstens ${n} Zeichen).`);
    const spalten = SIGNATUR_FELDER;
    const werte = spalten.map((s) => (s === 'mit_buchung' ? (w.mit_buchung ?? true) : s === 'buchung_text' ? (w.buchung_text ?? 'Termin mit mir vereinbaren') : w[s] ?? null));
    return this.db.alsBenutzer(b, async (c) => {
      await this.mitglied(c, b, m);
      await c.query(
        `insert into app.benutzer_signatur (benutzer_id, mandant_id, ${spalten.join(', ')})
         values ($1, $2, ${spalten.map((_, i) => `$${i + 3}`).join(', ')})
         on conflict (benutzer_id, mandant_id) do update set ${spalten.map((s) => `${s} = excluded.${s}`).join(', ')}`, [b, m, ...werte]);
      return this.signaturLaden(c, b, m, req);
    });
  }

  /** Gespeicherte Signatur oder ein Vorschlag aus Benutzer und Mandant; dazu das fertige HTML und der Text. */
  private async signaturLaden(c: import('pg').PoolClient, b: string, m: string, req: Request) {
    const md = await this.mitglied(c, b, m);
    const r = (await c.query('select * from app.benutzer_signatur where benutzer_id = $1 and mandant_id = $2', [b, m])).rows[0];
    const ben = (await c.query('select name, email from app.benutzer where id = $1', [b])).rows[0];
    const bu = (await c.query('select aktiv, kennung from app.benutzer_buchung where benutzer_id = $1 and mandant_id = $2', [b, m])).rows[0];
    const s: Signatur = r ?? {
      gruss: 'Mit freundlichen Grüßen', name: ben.name, position: null, firma: md.name, adresse: null, telefon: null, mobil: null,
      email: ben.email, web: null, zusatz: null, mit_buchung: true, buchung_text: 'Termin mit mir vereinbaren', farbe: md.farbe,
    };
    const url = bu?.aktiv ? `${basisAdresse(req)}/buchen/${bu.kennung}` : null;
    return {
      ...s, gespeichert: !!r, buchung_aktiv: !!bu?.aktiv, buchung_adresse: url,
      html: signaturHtml(s, url), text: signaturText(s, url),
    };
  }
}

