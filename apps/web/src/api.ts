// Zugriff auf die Uplift-API. Im Entwicklungsmodus wird der angemeldete Testbenutzer
// über den Kopf X-Benutzer übertragen; später ersetzt die Anmeldung über Microsoft 365 das.

export type Rolle = 'leser' | 'vertrieb' | 'mandantenleiter' | 'administrator';
export type Mandant = { id: string; name: string; kurz: string; farbe: string; rolle?: Rolle };
export type Ich = { id: string; name: string; email: string; kuerzel: string | null; mandanten: Mandant[] };
export type Benutzer = { id: string; name: string; kuerzel: string | null };

export type FirmaZeile = {
  id: string; name: string; kategorie: string | null; plz: string | null; ort: string | null; land: string | null;
  telefon: string | null; mandant_id: string; mandant_kurz: string; mandant_farbe: string;
  betreuer: string | null; freigegeben: boolean;
};

export type Person = {
  id: string; anrede: string | null; vorname: string | null; nachname: string; funktion: string | null;
  telefon: string | null; mobil: string | null; email: string | null; ausgeschieden: boolean; bearbeiten: boolean;
};
export type Kundenkonto = { id: string; nummer: string; gesellschaft: string; bereich: string | null; preisliste: string | null };
export type Freigabe = {
  id: string; recht: 'lesen' | 'bearbeiten'; inkl_personen: boolean; erteilt_am: string;
  an_kurz: string; an_name: string; erteilt_von: string | null;
};

export type Firma = {
  id: string; mandant_id: string; mandant_kurz: string; mandant_name: string; mandant_farbe: string;
  name: string; kategorie: string | null; strasse: string | null; plz: string | null; ort: string | null;
  land: string | null; telefon: string | null; email: string | null; web: string | null; notiz: string | null;
  betreuer_id: string | null; betreuer: string | null;
  erstellt_am: string; erstellt_von_name: string | null; geaendert_am: string | null; geaendert_von_name: string | null;
  rechte: { bearbeiten: boolean; loeschen: boolean; freigeben: boolean; personen_anlegen: boolean };
  personen: Person[]; kundenkonten: Kundenkonto[]; freigaben: Freigabe[];
};

export type Treffer = {
  firmen: { id: string; name: string; ort: string | null; mandant_kurz: string; mandant_farbe: string; mandant_id: string }[];
  personen: {
    id: string; vorname: string | null; nachname: string; funktion: string | null; firma_id: string; firma: string;
    mandant_kurz: string; mandant_farbe: string; mandant_id: string;
  }[];
};

export const TESTBENUTZER = [
  ['lm@uplift.example', 'Lena Moser – MS Mandantenleiterin, AR Leserin'],
  ['mst@uplift.example', 'Markus Steiner – AR Mandantenleiter'],
  ['ap@uplift.example', 'Anna Pichler – MS Vertrieb'],
  ['je@uplift.example', 'Jonas Egger – MS Leser'],
  ['admin@uplift.example', 'Admin Test – Administrator in allen Mandanten'],
] as const;

export class ApiFehler extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

let benutzer = localStorage.getItem('uplift.testbenutzer') ?? TESTBENUTZER[0][0];
export const testbenutzer = () => benutzer;
export function setzeTestbenutzer(email: string) {
  benutzer = email;
  localStorage.setItem('uplift.testbenutzer', email);
}

export async function api<T>(methode: string, pfad: string, body?: unknown): Promise<T> {
  const res = await fetch('/api' + pfad, {
    method: methode,
    headers: { 'content-type': 'application/json', 'x-benutzer': benutzer },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  const daten = text ? JSON.parse(text) : null;
  if (!res.ok) {
    const msg = daten?.message;
    throw new ApiFehler(res.status, Array.isArray(msg) ? msg.join(' ') : msg ?? `Fehler ${res.status}`);
  }
  return daten as T;
}

export type AktivitaetTyp = 'termin' | 'telefonat' | 'aufgabe' | 'notiz';
export type Aktivitaet = {
  id: string; mandant_id: string; mandant_kurz: string; mandant_farbe: string; typ: AktivitaetTyp;
  titel: string; beschreibung: string | null; datum: string; beginn: string | null; dauer_min: number | null; ort: string | null;
  erledigt: boolean; erledigt_am: string | null; zustaendig_id: string; zustaendig: string; zustaendig_kuerzel: string | null;
  teilnehmer: string[]; teilnehmer_namen: Benutzer[];
  firma_id: string | null; firma: string | null; person_id: string | null; person: string | null;
  erstellt_am: string; erstellt_von_name: string | null; geaendert_am: string | null; geaendert_von_name: string | null;
  rechte: { bearbeiten: boolean; loeschen: boolean };
};
export type Belegung = { benutzer_id: string; datum: string; beginn: string | null; dauer_min: number | null; mandant_kurz: string };

// ---------------------------------------------------------------- Projekte, Kosten, Marketing-Budgets
// Beträge kommen aus PostgreSQL (numeric) als Text; mit Number() umrechnen.

export type Geld = string | number;
export type ProjektStatus = 'planung' | 'laufend' | 'abgeschlossen';
export type KostenTyp = 'rechnung' | 'auftrag' | 'plan';
export type AuftragStatus = 'freigegeben' | 'abgeschlossen' | 'storniert';
export type Projektart = { id: string; name: string; phasen: string[]; kosten: boolean };

export type Projekt = {
  id: string; mandant_id: string; mandant_kurz: string; mandant_farbe: string; name: string;
  projektart_id: string | null; projektart: string | null; phasen: string[] | null; phase: string | null; status: ProjektStatus;
  start: string | null; ende: string | null; verantwortlich_id: string | null; verantwortlich: string | null;
  budget: Geld | null; notiz: string | null; marketing_budget_id: string | null; marketing_budget: string | null; marketing_jahr: number | null;
  ist: Geld; offen: Geld; geplant: Geld; prognose: Geld; frei: Geld | null;
  erstellt_am: string; erstellt_von_name: string | null; geaendert_am: string | null; geaendert_von_name: string | null;
  rechte: { bearbeiten: boolean; loeschen: boolean };
};

export type Kosten = {
  id: string; typ: KostenTyp; datum: string; beschreibung: string | null; kostenart: string | null;
  betrag: Geld; mwst_satz: Geld | null; brutto: Geld | null; lieferant_id: string | null; lieferant: string | null;
  rechnungsnr: string | null; faellig: string | null; auftrag_id: string | null; auftrag: string | null;
  erwartet: string | null; status: AuftragStatus | null; datei_name: string | null; erstellt_von_name: string | null;
  abgerechnet: Geld | null; loeschen: boolean;
};
export type ProjektDetail = Projekt & { kosten: Kosten[] };

export type MarketingBudget = {
  id: string; mandant_id: string; jahr: number; name: string; budget: Geld; projektbudgets: Geld;
  ist: Geld; offen: Geld; geplant: Geld; ausgaben: Geld; prognose: Geld; verfuegbar: Geld; projekte: number;
  verantwortlich_id: string | null; verantwortlich: string | null; notiz: string | null;
};
export type MarketingSumme = Record<'budget' | 'projektbudgets' | 'ist' | 'offen' | 'geplant' | 'ausgaben' | 'prognose' | 'verfuegbar', number>;
export type MarketingUebersicht = {
  jahr: number; jahre: number[]; budgets: MarketingBudget[]; summe: MarketingSumme;
  ohne_budget: { projekte: number; ausgaben: Geld }; rechte: { vergeben: boolean };
};

const EUR = new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 });
const EUR2 = new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' });
/** Betrag ohne Cent, für Kacheln und Summen. */
export const eur = (v: Geld | null | undefined) => (v == null || v === '' ? '–' : EUR.format(Number(v)));
/** Betrag mit Cent, für Rechnungen und Aufträge. */
export const eur2 = (v: Geld | null | undefined) => (v == null || v === '' ? '–' : EUR2.format(Number(v)));
export const tag = (s: string | null) => (s ? new Date(s + 'T12:00').toLocaleDateString('de-DE') : '');
