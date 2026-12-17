import { BadRequestException, Body, Controller, Get, Header, NotFoundException, Param, Put, Query, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import { AuthGuard, BenutzerId } from './auth';
import { DbService } from './db.service';
import { felder, uuid } from './eingabe';

/**
 * Verkostungen auf der Website (Migration 024). Termine der Terminart „Verkostung“ mit dem Haken „Auf der Website zeigen“
 * liest die Internetseite eines Mandanten ohne Anmeldung:
 *   GET /api/v1/website/<kennung>/verkostungen        JSON
 *   GET /api/v1/website/<kennung>/verkostungen.ics    Kalender (zum Abonnieren)
 *   GET /api/v1/website/<kennung>/verkostungen.js     Skript, das die Liste in die Seite schreibt
 * Es gibt nur öffentliche Angaben; die Daten sind für jeden gedacht, daher CORS für alle Seiten.
 */
const KENNUNG = /^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/;
const MAX_TAGE = 400;

function kennung(v: string): string {
  const k = String(v ?? '').toLowerCase();
  if (!KENNUNG.test(k)) throw new NotFoundException('Unbekannte Website.');
  return k;
}

const tag = (d: Date) => d.toISOString().slice(0, 10);
const plusTage = (d: Date, n: number) => new Date(d.getTime() + n * 864e5);

/** Zeitraum aus von/bis (JJJJ-MM-TT); ohne Angabe ab heute für 180 Tage, höchstens 400 Tage. */
export function zeitraum(von?: string, bis?: string, heute = new Date()): [string, string] {
  const pruefe = (v: string | undefined, feld: string) => {
    if (v == null || v === '') return null;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(v) || Number.isNaN(Date.parse(v))) throw new BadRequestException(`${feld} muss ein Datum JJJJ-MM-TT sein.`);
    return v;
  };
  const v = pruefe(von, 'von') ?? tag(heute);
  const b = pruefe(bis, 'bis') ?? tag(plusTage(new Date(v), 180));
  if (b < v) throw new BadRequestException('bis liegt vor von.');
  if ((Date.parse(b) - Date.parse(v)) / 864e5 > MAX_TAGE) throw new BadRequestException(`Höchstens ${MAX_TAGE} Tage auf einmal.`);
  return [v, b];
}

type Zeile = {
  id: string; titel: string; datum: string; beginn: string | null; ende: string | null; dauer_min: number | null;
  markt: string | null; strasse: string | null; plz: string | null; stadt: string | null; land: string | null; ort: string | null;
  text: string | null; herstellermarke: string | null; eigenmarke: string | null; kundenmarke: string | null; geaendert_am: Date;
};

const hhmm = (t: string | null) => (t ? t.slice(0, 5) : null);
const datumText = (d: unknown) => (d instanceof Date ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` : String(d));

export function eintrag(r: Zeile) {
  return {
    id: r.id,
    titel: r.titel,
    datum: datumText(r.datum),
    beginn: hhmm(r.beginn),
    ende: hhmm(r.ende),
    markt: r.markt,
    adresse: r.markt ? { strasse: r.strasse, plz: r.plz, ort: r.stadt, land: r.land?.trim() || null } : null,
    ort: r.ort,
    text: r.text,
    marken: [r.herstellermarke, r.eigenmarke, r.kundenmarke].filter((x): x is string => !!x),
    geaendert_am: r.geaendert_am,
  };
}

// ---------------------------------------------------------------- Kalender (RFC 5545)

const icsText = (s: string) => s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
/** Zeilen über 75 Bytes falten (RFC 5545, 3.1). */
function falten(zeile: string): string {
  const teile: string[] = [];
  let rest = zeile;
  let max = 75;
  while (Buffer.byteLength(rest) > max) {
    let n = max;
    while (Buffer.byteLength(rest.slice(0, n)) > max) n--;
    teile.push(rest.slice(0, n));
    rest = rest.slice(n);
    max = 74;
  }
  teile.push(rest);
  return teile.join('\r\n ');
}
const kompakt = (datum: string, zeit?: string | null) => datum.replace(/-/g, '') + (zeit ? 'T' + zeit.replace(':', '') + '00' : '');
const utc = (d: Date) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');

export function kalender(name: string, liste: ReturnType<typeof eintrag>[], host: string): string {
  const z = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Uplift CRM//Verkostungen//DE', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
    `X-WR-CALNAME:${icsText(name)}`, 'X-WR-TIMEZONE:Europe/Berlin'];
  for (const e of liste) {
    const adr = e.adresse ? [e.markt, e.adresse.strasse, [e.adresse.plz, e.adresse.ort].filter(Boolean).join(' ')].filter(Boolean).join(', ') : '';
    const ort = [e.ort, adr].filter(Boolean).join(' · ');
    z.push('BEGIN:VEVENT', `UID:${e.id}@${host}`, `DTSTAMP:${utc(new Date(e.geaendert_am))}`);
    if (e.beginn) {
      z.push(`DTSTART;TZID=Europe/Berlin:${kompakt(e.datum, e.beginn)}`);
      if (e.ende) z.push(`DTEND;TZID=Europe/Berlin:${kompakt(e.datum, e.ende)}`);
    } else {
      const folgetag = tag(plusTage(new Date(e.datum + 'T00:00:00Z'), 1));
      z.push(`DTSTART;VALUE=DATE:${kompakt(e.datum)}`, `DTEND;VALUE=DATE:${kompakt(folgetag)}`);
    }
    z.push(`SUMMARY:${icsText(e.titel)}`);
    if (ort) z.push(`LOCATION:${icsText(ort)}`);
    const beschr = [e.marken.length ? `Marken: ${e.marken.join(', ')}` : '', e.text ?? ''].filter(Boolean).join('\n');
    if (beschr) z.push(`DESCRIPTION:${icsText(beschr)}`);
    z.push('END:VEVENT');
  }
  z.push('END:VCALENDAR');
  return z.map(falten).join('\r\n') + '\r\n';
}

// ---------------------------------------------------------------- Skript zum Einbinden

/**
 * Schreibt die Liste in jedes Element mit data-uplift-verkostungen (sonst direkt hinter das Skript).
 * Alle Texte per textContent, nie als HTML. Aussehen über die Klassen upl-vk-*; die Seite darf sie überschreiben.
 */
const SKRIPT = String.raw`(function(){
var s=document.currentScript;if(!s)return;var u=s.src.replace(/\.js(\?.*)?$/,'');
var ziele=document.querySelectorAll('[data-uplift-verkostungen]');
if(!ziele.length){var d=document.createElement('div');d.setAttribute('data-uplift-verkostungen','');s.parentNode.insertBefore(d,s.nextSibling);ziele=[d]}
if(!document.getElementById('upl-vk-stil')){var st=document.createElement('style');st.id='upl-vk-stil';
st.textContent='.upl-vk{display:grid;gap:12px;font:inherit}.upl-vk-k{display:grid;grid-template-columns:76px 1fr;gap:14px;align-items:start;padding:14px 16px;border:1px solid rgba(0,0,0,.12);border-radius:14px;background:#fff}.upl-vk-d{display:flex;flex-direction:column;align-items:center;justify-content:center;border-radius:10px;background:#d6001c;color:#fff;padding:8px 4px;line-height:1.1;text-align:center}.upl-vk-d b{font-size:26px}.upl-vk-d small{font-size:12px;text-transform:uppercase;letter-spacing:.04em}.upl-vk-t{margin:0 0 4px;font-size:17px}.upl-vk-m{margin:0;color:rgba(0,0,0,.65);font-size:14px}.upl-vk-x{margin:6px 0 0;font-size:14px}.upl-vk-mk{margin:4px 0 0;font-size:13px;font-weight:600;color:#d6001c}.upl-vk-leer{color:rgba(0,0,0,.6)}';
document.head.appendChild(st)}
function el(t,c,x){var e=document.createElement(t);if(c)e.className=c;if(x!=null)e.textContent=x;return e}
fetch(u,{headers:{accept:'application/json'}}).then(function(r){if(!r.ok)throw r;return r.json()}).then(function(j){
ziele.forEach(function(z){z.textContent='';var b=z.getAttribute('data-anzahl'),liste=j.verkostungen.slice(0,b?+b||50:50),w=el('div','upl-vk');
if(!liste.length){w.appendChild(el('p','upl-vk-leer','Zurzeit sind keine Verkostungen geplant.'))}
liste.forEach(function(v){var d=new Date(v.datum+'T12:00:00'),k=el('article','upl-vk-k'),dd=el('div','upl-vk-d'),r=el('div');
dd.appendChild(el('small','',d.toLocaleDateString('de-DE',{weekday:'short'})));dd.appendChild(el('b','',String(d.getDate())));dd.appendChild(el('small','',d.toLocaleDateString('de-DE',{month:'short'})));
r.appendChild(el('h3','upl-vk-t',v.titel));
var zeit=v.beginn?(v.beginn+(v.ende?' – '+v.ende:'')+' Uhr'):'';
var a=v.adresse?[v.markt,v.adresse.strasse,[v.adresse.plz,v.adresse.ort].filter(Boolean).join(' ')].filter(Boolean).join(', '):'';
r.appendChild(el('p','upl-vk-m',[d.toLocaleDateString('de-DE',{day:'numeric',month:'long',year:'numeric'}),zeit].filter(Boolean).join(' · ')));
if(a||v.ort)r.appendChild(el('p','upl-vk-m',[a,v.ort].filter(Boolean).join(' · ')));
if(v.marken&&v.marken.length)r.appendChild(el('p','upl-vk-mk',v.marken.join(' · ')));
if(v.text)r.appendChild(el('p','upl-vk-x',v.text));
k.appendChild(dd);k.appendChild(r);w.appendChild(k)});z.appendChild(w)})
}).catch(function(){ziele.forEach(function(z){z.textContent='Die Termine konnten gerade nicht geladen werden.'})})})();`;

@Controller('api/v1/website')
export class WebsiteOeffentlichController {
  constructor(private readonly db: DbService) {}

  private async laden(k: string, von?: string, bis?: string) {
    const kenn = kennung(k);
    const [v, b] = zeitraum(von, bis);
    const m = (await this.db.system('select * from app.website_mandant($1)', [kenn])).rows[0];
    if (!m) throw new NotFoundException('Unbekannte Website oder Veröffentlichung ausgeschaltet.');
    const { rows } = await this.db.system('select * from app.website_verkostungen($1, $2, $3)', [kenn, v, b]);
    return { m, von: v, bis: b, liste: (rows as Zeile[]).map(eintrag) };
  }

  @Get(':kennung/verkostungen')
  @Header('Access-Control-Allow-Origin', '*')
  @Header('Cache-Control', 'public, max-age=300')
  async json(@Param('kennung') k: string, @Query('von') von?: string, @Query('bis') bis?: string) {
    const { m, von: v, bis: b, liste } = await this.laden(k, von, bis);
    return { kennung: m.kennung, ueberschrift: m.ueberschrift, von: v, bis: b, stand: new Date().toISOString(), anzahl: liste.length, verkostungen: liste };
  }

  @Get(':kennung/verkostungen.ics')
  async ics(@Param('kennung') k: string, @Res() res: Response) {
    const { m, liste } = await this.laden(k);
    res.setHeader('Content-Type', 'text/calendar; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=900');
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Content-Disposition', `inline; filename="${m.kennung}-verkostungen.ics"`);
    res.send(kalender(m.ueberschrift, liste, 'uplift-crm'));
  }

  @Get(':kennung/verkostungen.js')
  @Header('Content-Type', 'text/javascript; charset=utf-8')
  @Header('Cache-Control', 'public, max-age=3600')
  @Header('Access-Control-Allow-Origin', '*')
  @Header('Cross-Origin-Resource-Policy', 'cross-origin')
  skript(@Param('kennung') k: string) {
    kennung(k);
    return SKRIPT;
  }
}

// ---------------------------------------------------------------- Einstellung je Mandant

const EINSTELLUNG = `
  select w.mandant_id, w.aktiv, w.kennung, w.ueberschrift, w.geaendert_am, b.name as geaendert_von_name
  from app.website_termine w left join app.benutzer b on b.id = w.geaendert_von`;

@Controller('api')
@UseGuards(AuthGuard)
export class WebsiteController {
  constructor(private readonly db: DbService) {}

  /** Einstellung des Mandanten; ohne Eintrag ein Vorschlag aus dem Kürzel. darf_aendern: Mandantenleiter oder Administrator. */
  @Get('mandanten/:id/website-termine')
  lesen(@BenutzerId() b: string, @Param('id') idRoh: string) {
    const m = uuid(idRoh, 'mandant');
    return this.db.alsBenutzer(b, async (c) => {
      const { rows } = await c.query(`select app.darf_lesen($1) as lesen, app.darf_loeschen($1) as aendern, kurz from app.mandant where id = $1`, [m]);
      if (!rows[0]?.lesen) throw new NotFoundException('Mandant nicht gefunden.');
      const w = (await c.query(`${EINSTELLUNG} where w.mandant_id = $1`, [m])).rows[0];
      const zahl = (await c.query(
        `select count(*)::int as n from app.aktivitaet where mandant_id = $1 and website and datum >= current_date`, [m])).rows[0].n;
      return {
        ...(w ?? { mandant_id: m, aktiv: false, kennung: String(rows[0].kurz).toLowerCase().replace(/[^a-z0-9-]/g, '') || 'website', ueberschrift: 'Verkostungen', geaendert_am: null, geaendert_von_name: null }),
        gespeichert: !!w, darf_aendern: rows[0].aendern, kommende: zahl,
      };
    });
  }

  @Put('mandanten/:id/website-termine')
  speichern(@BenutzerId() b: string, @Param('id') idRoh: string, @Body() body: unknown) {
    const m = uuid(idRoh, 'mandant');
    const w = felder(body, ['aktiv', 'kennung', 'ueberschrift'], ['kennung']);
    const kenn = String(w.kennung).toLowerCase();
    if (!KENNUNG.test(kenn)) throw new BadRequestException('Die Kennung darf nur Kleinbuchstaben, Ziffern und Bindestriche haben (3 bis 40 Zeichen).');
    if (w.aktiv != null && typeof w.aktiv !== 'boolean') throw new BadRequestException('aktiv muss true oder false sein.');
    const ueberschrift = w.ueberschrift == null ? 'Verkostungen' : String(w.ueberschrift).slice(0, 100);
    return this.db.alsBenutzer(b, async (c) => {
      if (!(await c.query('select app.darf_loeschen($1) as ok', [m])).rows[0].ok) {
        throw new NotFoundException('Nur Mandantenleiter und Administratoren stellen die Website ein.');
      }
      const belegt = (await c.query('select 1 from app.website_termine where kennung = $1 and mandant_id <> $2', [kenn, m])).rowCount
        // Kennungen anderer Mandanten sind per RLS unsichtbar; die öffentliche Funktion verrät nur eingeschaltete.
        || (await c.query('select 1 from app.website_mandant($1) where mandant_id <> $2', [kenn, m])).rowCount;
      if (belegt) throw new BadRequestException('Diese Kennung benutzt schon ein anderer Mandant.');
      try {
        await c.query(
          `insert into app.website_termine (mandant_id, aktiv, kennung, ueberschrift) values ($1, $2, $3, $4)
           on conflict (mandant_id) do update set aktiv = excluded.aktiv, kennung = excluded.kennung, ueberschrift = excluded.ueberschrift`,
          [m, w.aktiv ?? false, kenn, ueberschrift]);
      } catch (e) {
        if ((e as { code?: string }).code === '23505') throw new BadRequestException('Diese Kennung benutzt schon ein anderer Mandant.');
        throw e;
      }
      return (await c.query(`${EINSTELLUNG} where w.mandant_id = $1`, [m])).rows[0];
    });
  }
}
