import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { createHash } from 'node:crypto';
import type { PoolClient } from 'pg';
import { DbService } from './db.service';
import { sharepointBereit, token } from './sharepoint';

/**
 * Office-365-Sync je Benutzer (wie der SuperOffice-Synchronizer), über Microsoft Graph mit Anwendungsrechten.
 *
 * Die App-Registrierung (MS_CLIENT_ID, MS_CLIENT_SECRET – dieselbe wie für SharePoint und die Anmeldung) braucht die
 * Anwendungsberechtigungen Contacts.ReadWrite und Calendars.ReadWrite. Der Exchange-Admin beschränkt sie mit „RBAC for Applications“
 * auf eine Gruppe mit den CRM-Benutzern; andere Postfächer erreicht die App nicht (siehe docs/office365-sync.md).
 *
 * Ein Lauf für einen Benutzer:
 *   1. Termine, die er in Outlook geändert hat (Zeit, Titel, Ort), ins CRM übernehmen – nur wenn sie im CRM seit dem letzten Sync
 *      unverändert sind, sonst gewinnt das CRM.
 *   2. Kontakte (Personen und Firmen, mit denen er arbeitet) in den Kontaktordner „Uplift CRM“ schreiben; was nicht mehr dazugehört, löschen.
 *   3. Seine CRM-Termine (30 Tage zurück bis 12 Monate voraus) in seinen Outlook-Kalender schreiben; gelöschte Termine dort löschen.
 * Geschrieben wird nur, was sich im CRM geändert hat (Prüfwert je Eintrag). Postfach ist immer die E-Mail-Adresse des Benutzers im CRM.
 *
 * O365_SYNC_MINUTEN: Abstand der Läufe (Standard 10, 0 = kein Hintergrund-Lauf). MS_GRAPH_URL ändert die Adresse von Graph (nur für Tests).
 */

const graphBasis = () => `${(process.env.MS_GRAPH_URL || 'https://graph.microsoft.com').replace(/\/$/, '')}/v1.0`;
export const ORDNER_NAME = 'Uplift CRM';
const ZEITZONE = 'W. Europe Standard Time';
/** Kennung im Outlook-Termin, damit er als Uplift-Termin erkennbar ist (eigene Eigenschaft mit fester GUID). */
const UPLIFT_ID = 'String {6b1c2f1e-6a51-4f0e-9a2d-3c8b5e7d9a10} Name UpliftId';
const MAX_KONTAKTE = 5000;

export class GraphFehler extends Error {
  constructor(readonly status: number, nachricht: string) { super(nachricht); }
}

function kurzfehler(status: number, d: { error?: { code?: string; message?: string } } | null) {
  if (status === 401 || status === 403) {
    return 'Kein Zugriff auf das Postfach. Die IT muss der App Contacts.ReadWrite und Calendars.ReadWrite geben und das Postfach in die '
      + 'erlaubte Gruppe aufnehmen (RBAC for Applications).';
  }
  if (status === 404 && d?.error?.code === 'ErrorInvalidUser') return 'Für die E-Mail-Adresse des Benutzers gibt es kein Postfach in diesem Tenant.';
  return (d?.error?.message ?? `Fehler ${status}`).slice(0, 300);
}

type Graph = (methode: string, pfad: string, json?: unknown) => Promise<unknown>;

function graphFuer(tenant: string, postfach: string): Graph {
  const basis = `${graphBasis()}/users/${encodeURIComponent(postfach)}`;
  return async (methode, pfad, json) => {
    for (let versuch = 0; ; versuch++) {
      // Zeiten in Antworten in derselben Zeitzone wie beim Schreiben (sonst liefert Graph UTC).
      const headers: Record<string, string> = { authorization: `Bearer ${await token(tenant)}`, prefer: `outlook.timezone="${ZEITZONE}"` };
      if (json !== undefined) headers['content-type'] = 'application/json';
      const url = pfad.startsWith('http') ? pfad : basis + pfad;
      let res: Response;
      try {
        res = await fetch(url, { method: methode, headers, body: json === undefined ? undefined : JSON.stringify(json) });
      } catch {
        throw new GraphFehler(0, 'Microsoft 365 nicht erreichbar.');
      }
      if ((res.status === 429 || res.status === 503) && versuch < 2) {
        const warten = Math.min(30, Number(res.headers.get('retry-after')) || 2);
        await new Promise((r) => setTimeout(r, warten * 1000));
        continue;
      }
      if (res.status === 204) return null;
      const d = (await res.json().catch(() => null)) as Record<string, unknown> | null;
      if (!res.ok) throw new GraphFehler(res.status, kurzfehler(res.status, d as never));
      return d;
    }
  };
}

const pruefwert = (x: unknown) => createHash('sha256').update(JSON.stringify(x)).digest('hex').slice(0, 32);

// ------------------------------------------------------------------ Was gehört in das Postfach?

/**
 * Personen, mit denen der Benutzer arbeitet: Personen der Firmen, die er betreut, und Personen, mit denen er in den letzten
 * 12 Monaten oder künftig einen Termin, ein Telefonat, eine Aufgabe oder einen Verkauf hat oder die er angelegt hat.
 * Firmen, mit denen er so arbeitet, die aber keine solche Person haben, kommen als Firmenkontakt dazu.
 */
const SQL_FIRMEN = `
  select f.id from app.firma f where f.betreuer_id = app.aktueller_benutzer()
  union select a.firma_id from app.aktivitaet a
    where a.firma_id is not null and app.ist_beteiligt(a.zustaendig_id, a.teilnehmer) and a.datum >= current_date - 365
  union select v.firma_id from app.verkauf v
    where v.firma_id is not null and v.besitzer_id = app.aktueller_benutzer()
      and (v.abgeschlossen_am is null or v.abgeschlossen_am >= now() - interval '365 days')`;

const SQL_PERSONEN = `
  select p.id from app.kontaktperson p join app.firma f on f.id = p.firma_id where f.betreuer_id = app.aktueller_benutzer()
  union select a.person_id from app.aktivitaet a
    where a.person_id is not null and app.ist_beteiligt(a.zustaendig_id, a.teilnehmer) and a.datum >= current_date - 365
  union select v.person_id from app.verkauf v
    where v.person_id is not null and v.besitzer_id = app.aktueller_benutzer()
      and (v.abgeschlossen_am is null or v.abgeschlossen_am >= now() - interval '365 days')
  union select p.id from app.kontaktperson p where p.erstellt_von = app.aktueller_benutzer() and p.erstellt_am >= now() - interval '365 days'`;

type Soll = { art: 'person' | 'firma' | 'termin'; id: string; inhalt: Record<string, unknown> };

const leer = (s: unknown) => (typeof s === 'string' && s.trim() ? s.trim() : undefined);
const ohneLeere = <T extends Record<string, unknown>>(o: T) =>
  Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && !(Array.isArray(v) && !v.length))) as T;

function adresse(f: Record<string, string | null>) {
  if (!f.strasse && !f.plz && !f.ort) return undefined;
  return ohneLeere({ street: leer(f.strasse), postalCode: leer(f.plz), city: leer(f.ort), countryOrRegion: leer(f.land) });
}

export async function kontakteSoll(c: PoolClient): Promise<Soll[]> {
  const personen = (await c.query(
    `select p.id, p.anrede, p.vorname, p.nachname, p.funktion, p.telefon, p.mobil, p.email,
            f.name as firma, f.strasse, f.plz, f.ort, f.land, f.web, f.telefon as firma_telefon, m.name as mandant
     from app.kontaktperson p join app.firma f on f.id = p.firma_id join app.mandant m on m.id = p.mandant_id
     where p.id in (${SQL_PERSONEN}) and not p.ausgeschieden
     order by p.nachname, p.vorname limit ${MAX_KONTAKTE}`)).rows;
  const mitPerson = new Set<string>();
  const soll: Soll[] = personen.map((p) => {
    mitPerson.add(p.firma);
    const name = [p.vorname, p.nachname].filter(Boolean).join(' ');
    return {
      art: 'person', id: p.id,
      inhalt: ohneLeere({
        givenName: leer(p.vorname), surname: p.nachname, displayName: name, title: leer(p.anrede), jobTitle: leer(p.funktion),
        companyName: p.firma, businessPhones: [leer(p.telefon) ?? leer(p.firma_telefon)].filter(Boolean),
        mobilePhone: leer(p.mobil), emailAddresses: p.email ? [{ address: p.email, name }] : [],
        businessAddress: adresse(p), businessHomePage: leer(p.web), categories: [p.mandant],
        personalNotes: 'Aus Uplift CRM. Bitte im CRM ändern: Änderungen hier werden beim nächsten Abgleich überschrieben.',
      }),
    };
  });
  const firmen = (await c.query(
    `select f.id, f.name, f.strasse, f.plz, f.ort, f.land, f.telefon, f.email, f.web, m.name as mandant
     from app.firma f join app.mandant m on m.id = f.mandant_id
     where f.id in (${SQL_FIRMEN}) and not exists (select from app.kontaktperson p where p.firma_id = f.id and not p.ausgeschieden
       and p.id in (${SQL_PERSONEN}))
     order by f.name limit ${MAX_KONTAKTE}`)).rows;
  for (const f of firmen) {
    if (soll.length >= MAX_KONTAKTE) break;
    soll.push({
      art: 'firma', id: f.id,
      inhalt: ohneLeere({
        displayName: f.name, fileAs: f.name, companyName: f.name, businessPhones: [leer(f.telefon)].filter(Boolean),
        emailAddresses: f.email ? [{ address: f.email, name: f.name }] : [], businessAddress: adresse(f), businessHomePage: leer(f.web),
        categories: [f.mandant], personalNotes: 'Firma aus Uplift CRM. Bitte im CRM ändern.',
      }),
    });
  }
  return soll;
}

const zweistellig = (n: number) => String(n).padStart(2, '0');
function iso(datum: Date | string, minuten: number) {
  const d = typeof datum === 'string' ? new Date(`${datum}T00:00:00Z`) : new Date(Date.UTC(datum.getFullYear(), datum.getMonth(), datum.getDate()));
  d.setUTCMinutes(d.getUTCMinutes() + minuten);
  return `${d.getUTCFullYear()}-${zweistellig(d.getUTCMonth() + 1)}-${zweistellig(d.getUTCDate())}T${zweistellig(d.getUTCHours())}:${zweistellig(d.getUTCMinutes())}:00`;
}
const minutenVon = (t: string | null) => (t ? Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5)) : 0);

/** Termine des Benutzers (zuständig oder Teilnehmer), 30 Tage zurück bis 12 Monate voraus. */
export async function termineSoll(c: PoolClient): Promise<Soll[]> {
  const { rows } = await c.query(
    `select a.id, a.typ, a.titel, a.beschreibung, to_char(a.datum, 'YYYY-MM-DD') as datum, a.beginn::text as beginn, a.dauer_min, a.ort,
            f.name as firma, trim(coalesce(p.vorname, '') || ' ' || coalesce(p.nachname, '')) as person,
            m.name as mandant
     from app.aktivitaet a join app.mandant m on m.id = a.mandant_id
     left join app.firma f on f.id = a.firma_id left join app.kontaktperson p on p.id = a.person_id
     where app.ist_beteiligt(a.zustaendig_id, a.teilnehmer)
       and (a.typ = 'termin' or (a.typ = 'telefonat' and a.beginn is not null))
       and a.datum between current_date - 30 and current_date + 365
     order by a.datum, a.beginn`);
  return rows.map((a) => {
    const ganztags = !a.beginn;
    const beginn = minutenVon(a.beginn);
    const ende = ganztags ? 24 * 60 : beginn + (a.dauer_min ?? (a.typ === 'telefonat' ? 15 : 60));
    const bei = [a.firma, a.person].filter((x: string) => x && x.trim()).join(', ');
    const text = [a.beschreibung, bei && `Bei: ${bei}`, `Aus Uplift CRM (${a.mandant}). Zeit, Titel und Ort lassen sich auch hier ändern.`]
      .filter(Boolean).join('\n\n');
    return {
      art: 'termin', id: a.id,
      inhalt: ohneLeere({
        subject: a.typ === 'telefonat' ? `Telefonat: ${a.titel}` : a.titel,
        body: { contentType: 'text', content: text },
        start: { dateTime: iso(a.datum, beginn), timeZone: ZEITZONE },
        end: { dateTime: iso(a.datum, ende), timeZone: ZEITZONE },
        isAllDay: ganztags,
        location: a.ort ? { displayName: a.ort } : undefined,
        categories: [a.mandant],
        showAs: 'busy',
        singleValueExtendedProperties: [{ id: UPLIFT_ID, value: a.id }],
      }),
    };
  });
}

// ------------------------------------------------------------------ Änderungen aus Outlook

type OutlookTermin = {
  id: string; subject?: string; isAllDay?: boolean; isCancelled?: boolean; lastModifiedDateTime?: string;
  start?: { dateTime: string }; end?: { dateTime: string }; location?: { displayName?: string };
};

/** Zeitangabe aus Graph (in ZEITZONE angefordert) in Datum und Minuten zerlegen. */
function zerlegen(s: string) {
  const [d, t = '00:00'] = s.split('T');
  return { datum: d, minuten: Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5)) };
}

/** Termin aus Outlook auf die CRM-Felder abbilden. Mehrtägige Termine werden nicht zurückgeschrieben. */
export function ausOutlook(e: OutlookTermin, typ: string) {
  if (!e.start || !e.end) return null;
  const s = zerlegen(e.start.dateTime);
  const x = zerlegen(e.end.dateTime);
  let titel = (e.subject ?? '').trim();
  if (typ === 'telefonat') titel = titel.replace(/^Telefonat:\s*/i, '');
  if (!titel) return null;
  if (e.isAllDay) return { titel: titel.slice(0, 500), datum: s.datum, beginn: null, dauer: null, ort: e.location?.displayName?.trim() || null };
  const dauer = (Date.parse(`${x.datum}T00:00:00Z`) - Date.parse(`${s.datum}T00:00:00Z`)) / 60000 + x.minuten - s.minuten;
  if (dauer < 1 || dauer > 1440) return null;
  return {
    titel: titel.slice(0, 500), datum: s.datum, beginn: `${zweistellig(Math.floor(s.minuten / 60))}:${zweistellig(s.minuten % 60)}`,
    dauer, ort: e.location?.displayName?.trim() || null,
  };
}

// ------------------------------------------------------------------ Lauf

export type Ergebnis = {
  kontakte: { angelegt: number; geaendert: number; geloescht: number; gesamt: number };
  termine: { angelegt: number; geaendert: number; geloescht: number; gesamt: number; aus_outlook: number };
  fehler: string[];
};

type Einstellung = { aktiv: boolean; kontakte: boolean; termine: boolean; aufraeumen: boolean; tenant_id: string | null;
  kontaktordner_id: string | null; outlook_seit: Date | null };

@Injectable()
export class O365SyncDienst implements OnModuleInit, OnModuleDestroy {
  private uhr?: NodeJS.Timeout;
  private readonly laufend = new Set<string>();

  constructor(private readonly db: DbService) {}

  onModuleInit() {
    const minuten = Number(process.env.O365_SYNC_MINUTEN ?? 10);
    if (!minuten || !sharepointBereit()) return;
    this.uhr = setInterval(() => void this.alle(), minuten * 60_000);
    this.uhr.unref();
  }

  onModuleDestroy() { if (this.uhr) clearInterval(this.uhr); }

  /** Alle Benutzer mit eingeschaltetem Sync nacheinander. */
  async alle() {
    const { rows } = await this.db.system('select app.o365_sync_benutzer() as id');
    for (const { id } of rows) {
      await this.lauf(id).catch((e) => console.warn(`Office-365-Sync für ${id}: ${e instanceof Error ? e.message : e}`));
    }
  }

  /** Ein Lauf für einen Benutzer. Läuft schon einer, wird nichts getan. */
  async lauf(benutzer: string): Promise<Ergebnis | null> {
    if (this.laufend.has(benutzer)) return null;
    this.laufend.add(benutzer);
    const erg: Ergebnis = {
      kontakte: { angelegt: 0, geaendert: 0, geloescht: 0, gesamt: 0 },
      termine: { angelegt: 0, geaendert: 0, geloescht: 0, gesamt: 0, aus_outlook: 0 }, fehler: [],
    };
    const beginn = new Date();
    try {
      const vorab = await this.db.alsBenutzer(benutzer, async (c) => {
        const e = (await c.query('select * from app.o365_sync where benutzer_id = $1', [benutzer])).rows[0] as Einstellung | undefined;
        const postfach = (await c.query('select app.o365_postfach($1) as p', [benutzer])).rows[0].p as string | null;
        const tenant = e?.tenant_id ?? (await c.query('select app.o365_tenant_vorschlag($1) as t', [benutzer])).rows[0].t as string | null;
        return { e, postfach, tenant };
      });
      const { e, postfach, tenant } = vorab;
      if (!e || (!e.aktiv && !e.aufraeumen)) return null;
      if (!sharepointBereit()) throw new Error('Auf dem Server fehlt die App-Registrierung für Microsoft 365 (MS_CLIENT_ID, MS_CLIENT_SECRET).');
      if (!tenant) throw new Error('Kein Microsoft-365-Tenant hinterlegt.');
      if (!postfach) throw new Error('Der Benutzer hat keine E-Mail-Adresse.');
      const g = graphFuer(tenant, postfach);

      if (e.aufraeumen) {
        await this.aufraeumen(benutzer, g, e, erg);
        await this.db.alsBenutzer(benutzer, (c) => c.query(
          `update app.o365_sync set aufraeumen = false, kontaktordner_id = null, outlook_seit = null, letzter_lauf = $2, letzter_erfolg = $2,
             fehler = $3, ergebnis = $4 where benutzer_id = $1`,
          [benutzer, beginn, erg.fehler.length ? erg.fehler.slice(0, 5).join(' · ') : null, erg]));
        return erg;
      }

      // Zugriff auf das Postfach vorab prüfen, damit eine fehlende Freigabe auch ohne Termine auffällt.
      if (e.termine) await g('GET', '/calendar?$select=id');
      if (e.termine) await this.ausOutlookLesen(benutzer, g, e, erg);
      let ordner = e.kontaktordner_id;
      if (e.kontakte) {
        ordner = await this.ordner(g, ordner);
        const soll = await this.db.alsBenutzer(benutzer, kontakteSoll);
        erg.kontakte.gesamt = soll.length;
        await this.abgleichen(benutzer, g, soll, ['person', 'firma'], (id) => `/contactFolders/${ordner}/contacts${id ? `/${id}` : ''}`,
          erg.kontakte, erg.fehler);
      } else {
        await this.entfernen(benutzer, g, ['person', 'firma'], (id) => `/contacts/${id}`, erg.kontakte, erg.fehler);
      }
      if (e.termine) {
        const soll = await this.db.alsBenutzer(benutzer, termineSoll);
        erg.termine.gesamt = soll.length;
        await this.abgleichen(benutzer, g, soll, ['termin'], (id) => `/events${id ? `/${id}` : ''}`, erg.termine, erg.fehler);
      } else {
        await this.entfernen(benutzer, g, ['termin'], (id) => `/events/${id}`, erg.termine, erg.fehler);
      }
      await this.db.alsBenutzer(benutzer, (c) => c.query(
        `update app.o365_sync set kontaktordner_id = $2, outlook_seit = $3, letzter_lauf = $3, letzter_erfolg = $3, fehler = $4, ergebnis = $5
         where benutzer_id = $1`,
        [benutzer, ordner, beginn, erg.fehler.length ? erg.fehler.slice(0, 5).join(' · ') : null, erg]));
      return erg;
    } catch (f) {
      const text = f instanceof Error ? f.message : String(f);
      await this.db.alsBenutzer(benutzer, (c) => c.query(
        'update app.o365_sync set letzter_lauf = $2, fehler = $3 where benutzer_id = $1', [benutzer, beginn, text.slice(0, 500)]))
        .catch(() => undefined);
      throw f;
    } finally {
      this.laufend.delete(benutzer);
    }
  }

  /** Kontaktordner „Uplift CRM“ finden oder anlegen. */
  private async ordner(g: Graph, bekannt: string | null): Promise<string> {
    if (bekannt) {
      try { await g('GET', `/contactFolders/${bekannt}?$select=id`); return bekannt; } catch (f) {
        if (!(f instanceof GraphFehler && f.status === 404)) throw f;
      }
    }
    const liste = (await g('GET', `/contactFolders?$filter=${encodeURIComponent(`displayName eq '${ORDNER_NAME}'`)}&$select=id`)) as { value: { id: string }[] };
    if (liste.value?.[0]) return liste.value[0].id;
    const neu = (await g('POST', '/contactFolders', { displayName: ORDNER_NAME })) as { id: string };
    return neu.id;
  }

  /** Soll-Stand ins Postfach schreiben: anlegen, ändern (nur bei geändertem Prüfwert), Überzähliges löschen. */
  private async abgleichen(benutzer: string, g: Graph, soll: Soll[], arten: string[], pfad: (id?: string) => string,
    zahl: { angelegt: number; geaendert: number; geloescht: number }, fehler: string[]) {
    const ist = await this.db.alsBenutzer(benutzer, async (c) => (await c.query(
      'select art, datensatz_id, ms_id, pruefwert from app.o365_sync_eintrag where benutzer_id = $1 and art = any($2)', [benutzer, arten])).rows);
    const vorhanden = new Map(ist.map((x) => [`${x.art}:${x.datensatz_id}`, x]));
    for (const s of soll) {
      const schluessel = `${s.art}:${s.id}`;
      const alt = vorhanden.get(schluessel);
      vorhanden.delete(schluessel);
      const pw = pruefwert(s.inhalt);
      if (alt && alt.pruefwert === pw) continue;
      try {
        let msId = alt?.ms_id as string | undefined;
        if (msId) {
          try {
            await g('PATCH', pfad(msId), s.inhalt);
            zahl.geaendert++;
          } catch (f) {
            // In Outlook gelöscht: neu anlegen, weil sich der Datensatz im CRM geändert hat.
            if (!(f instanceof GraphFehler && f.status === 404)) throw f;
            msId = undefined;
          }
        }
        if (!msId) {
          msId = ((await g('POST', pfad(), s.inhalt)) as { id: string }).id;
          zahl.angelegt++;
        }
        await this.db.alsBenutzer(benutzer, (c) => c.query(
          `insert into app.o365_sync_eintrag (benutzer_id, art, datensatz_id, ms_id, pruefwert) values ($1, $2, $3, $4, $5)
           on conflict (benutzer_id, art, datensatz_id) do update set ms_id = excluded.ms_id, pruefwert = excluded.pruefwert, synchronisiert_am = now()`,
          [benutzer, s.art, s.id, msId, pw]));
      } catch (f) {
        if (fehler.length < 20) fehler.push(`${s.art === 'termin' ? 'Termin' : 'Kontakt'} „${String(s.inhalt.subject ?? s.inhalt.displayName)}“: ${f instanceof Error ? f.message : f}`);
        if (f instanceof GraphFehler && (f.status === 401 || f.status === 403)) throw f;
      }
    }
    // Nicht mehr dabei. Termine, die nur aus dem Zeitfenster gefallen sind, bleiben in Outlook stehen.
    for (const x of vorhanden.values()) {
      const bleibt = x.art === 'termin' && await this.db.alsBenutzer(benutzer, async (c) => (await c.query(
        `select exists (select from app.aktivitaet a where a.id = $1 and app.ist_beteiligt(a.zustaendig_id, a.teilnehmer)
           and a.typ in ('termin', 'telefonat') and a.datum < current_date - 30) as alt`, [x.datensatz_id])).rows[0].alt);
      try {
        if (!bleibt) {
          await g('DELETE', pfad(x.ms_id)).catch((f) => { if (!(f instanceof GraphFehler && f.status === 404)) throw f; });
          zahl.geloescht++;
        }
        await this.db.alsBenutzer(benutzer, (c) => c.query(
          'delete from app.o365_sync_eintrag where benutzer_id = $1 and art = $2 and datensatz_id = $3', [benutzer, x.art, x.datensatz_id]));
      } catch (f) {
        if (fehler.length < 20) fehler.push(`Löschen in Outlook: ${f instanceof Error ? f.message : f}`);
      }
    }
  }

  /** Alles einer Art löschen, was Uplift angelegt hat (Kontakte oder Termine ausgeschaltet). */
  private async entfernen(benutzer: string, g: Graph, arten: string[], pfad: (id: string) => string,
    zahl: { geloescht: number }, fehler: string[]) {
    const ist = await this.db.alsBenutzer(benutzer, async (c) => (await c.query(
      'select art, datensatz_id, ms_id from app.o365_sync_eintrag where benutzer_id = $1 and art = any($2)', [benutzer, arten])).rows);
    for (const x of ist) {
      try {
        await g('DELETE', pfad(x.ms_id)).catch((f) => { if (!(f instanceof GraphFehler && f.status === 404)) throw f; });
        zahl.geloescht++;
        await this.db.alsBenutzer(benutzer, (c) => c.query(
          'delete from app.o365_sync_eintrag where benutzer_id = $1 and art = $2 and datensatz_id = $3', [benutzer, x.art, x.datensatz_id]));
      } catch (f) {
        if (fehler.length < 20) fehler.push(`Löschen in Outlook: ${f instanceof Error ? f.message : f}`);
      }
    }
  }

  private async aufraeumen(benutzer: string, g: Graph, e: Einstellung, erg: Ergebnis) {
    await this.entfernen(benutzer, g, ['person', 'firma'], (id) => `/contacts/${id}`, erg.kontakte, erg.fehler);
    await this.entfernen(benutzer, g, ['termin'], (id) => `/events/${id}`, erg.termine, erg.fehler);
    if (e.kontaktordner_id) {
      await g('DELETE', `/contactFolders/${e.kontaktordner_id}`).catch((f) => {
        if (!(f instanceof GraphFehler && f.status === 404)) erg.fehler.push(`Kontaktordner: ${f instanceof Error ? f.message : f}`);
      });
    }
  }

  /** Termine, die seit dem letzten Lauf in Outlook geändert wurden, ins CRM übernehmen. */
  private async ausOutlookLesen(benutzer: string, g: Graph, e: Einstellung, erg: Ergebnis) {
    if (!e.outlook_seit) return;
    const seit = new Date(e.outlook_seit.getTime() - 60_000).toISOString();
    const eintraege = await this.db.alsBenutzer(benutzer, async (c) => (await c.query(
      `select x.ms_id, x.datensatz_id, x.synchronisiert_am, a.typ, coalesce(a.geaendert_am, a.erstellt_am) as geaendert
       from app.o365_sync_eintrag x join app.aktivitaet a on a.id = x.datensatz_id
       where x.benutzer_id = $1 and x.art = 'termin'`, [benutzer])).rows);
    if (!eintraege.length) return;
    const nachMs = new Map(eintraege.map((x) => [x.ms_id as string, x]));
    let url: string | undefined = `/events?$filter=${encodeURIComponent(`lastModifiedDateTime ge ${seit}`)}`
      + '&$select=id,subject,start,end,isAllDay,isCancelled,location,lastModifiedDateTime&$top=100';
    const geaendert: OutlookTermin[] = [];
    for (let seite = 0; url && seite < 20; seite++) {
      const d = (await g('GET', url)) as { value: OutlookTermin[]; '@odata.nextLink'?: string };
      geaendert.push(...(d.value ?? []).filter((x) => nachMs.has(x.id)));
      url = d['@odata.nextLink'];
    }
    for (const t of geaendert) {
      const x = nachMs.get(t.id)!;
      if (t.isCancelled) continue;
      // Wurde der Termin im CRM nach dem letzten Abgleich geändert, gewinnt das CRM.
      if (new Date(x.geaendert).getTime() > new Date(x.synchronisiert_am).getTime()) continue;
      const neu = ausOutlook(t, x.typ);
      if (!neu) continue;
      try {
        const n = await this.db.alsBenutzer(benutzer, async (c) => (await c.query(
          `update app.aktivitaet set titel = $2, datum = $3, beginn = $4, dauer_min = $5, ort = $6
           where id = $1 and (titel, datum, beginn, dauer_min, ort) is distinct from ($2, $3::date, $4::time, $5::int, $6)`,
          [x.datensatz_id, neu.titel, neu.datum, neu.beginn, neu.dauer, neu.ort])).rowCount);
        if (n) erg.termine.aus_outlook++;
      } catch (f) {
        if (erg.fehler.length < 20) erg.fehler.push(`Änderung aus Outlook „${neu.titel}“ nicht übernommen: ${f instanceof Error ? f.message : f}`);
      }
    }
  }
}
