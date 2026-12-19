// Zugriff auf die Uplift-API. Angemeldet ist man über das Sitzungs-Cookie (E-Mail + Passwort oder Microsoft 365).
// Nur im Testbenutzer-Modus (AUTH_MODUS=dev) wählt der Kopf X-Benutzer zusätzlich einen Testbenutzer.

export type Rolle = 'leser' | 'vertrieb' | 'mandantenleiter' | 'administrator';
/** menue: Bereiche, die der Benutzer in diesem Mandanten im Menü sieht (aus Rolle und persönlichen Ausnahmen). */
export type Mandant = { id: string; name: string; kurz: string; farbe: string; rolle?: Rolle; menue?: string[]; exportieren?: boolean };

/** Menüpunkte eines Mandanten verwalten: ausgeblendete Bereiche je Rolle, Ausnahmen je Benutzer. */
export type MenueVerwaltung = {
  bereiche: string[];
  rollen: Record<Rolle, string[]>;
  /** wirksame Funktionsrechte je Rolle, z. B. { vertrieb: { exportieren: false } } */
  rechte: Record<Rolle, Record<string, boolean>>;
  /** rechte: Ausnahmen des Benutzers (fehlt = wie Rolle) */
  benutzer: { id: string; name: string; kuerzel: string | null; rolle: Rolle; an: string[]; aus: string[]; rechte: Record<string, boolean> }[];
};
/** reiter: eigene Reihenfolge der Reiter je Ansicht (z. B. firma, studio, belege, einstellungen). */
/** start_mandant: Mandant zur Domain der E-Mail-Adresse (Einstellungen → Konten & Anmeldung), dort startet man nach der Anmeldung. */
export type Ich = { id: string; name: string; email: string; kuerzel: string | null; mandanten: Mandant[]; start_mandant?: string | null; reiter?: Record<string, string[]> };
export type Benutzer = { id: string; name: string; kuerzel: string | null };

export type FirmaZeile = {
  id: string; name: string; kategorie: string | null; plz: string | null; ort: string | null; land: string | null;
  telefon: string | null; mandant_id: string; mandant_kurz: string; mandant_farbe: string;
  betreuer: string | null; freigegeben: boolean; betreuung: Betreuung | null;
};

/** Betreuungsstatus (Einstellungen → Betreuungsstatus); null = keine Regel oder abgeschlossen. */
export type BetreuungStatus = 'gut' | 'mittel' | 'vernachlaessigt';
export type BetreuungBereich = 'firma' | 'projekt' | 'verkauf';
export type Betreuung = {
  status: BetreuungStatus; anzahl: number; tage: number; gut_ab: number; mittel_ab: number; kategorie: string | null; letzte: string | null;
};
export type BetreuungRegel = {
  id: string; mandant_id: string; bereich: BetreuungBereich; kategorie: string | null; zeitraum_tage: number; gut_ab: number; mittel_ab: number;
  typen: string[]; nur_erledigte: boolean;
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
  betreuer_id: string | null; betreuer: string | null; betreuung: Betreuung | null;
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

/** Leer = kein Testbenutzer, es zählt das Sitzungs-Cookie. */
let benutzer = localStorage.getItem('uplift.testbenutzer') ?? '';
export const testbenutzer = () => benutzer;
/** email leer: Testbenutzer abwählen (mit eigenem Konto arbeiten). */
export function setzeTestbenutzer(email: string) {
  benutzer = email;
  if (email) localStorage.setItem('uplift.testbenutzer', email); else localStorage.removeItem('uplift.testbenutzer');
}

/** Wird die Sitzung ungültig (401), meldet sich die Oberfläche ab und zeigt die Anmeldung. */
const ABGEMELDET = 'uplift:abgemeldet';
export const beiAbmeldung = (fn: () => void) => {
  window.addEventListener(ABGEMELDET, fn);
  return () => window.removeEventListener(ABGEMELDET, fn);
};

export type AnmeldeStatus = { testbenutzer: boolean; microsoft: boolean; passwort_min: number };
export type MeinZugang = {
  passwort: boolean; microsoft: boolean; zuletzt_angemeldet: string | null; testbenutzer: boolean; microsoft_moeglich: boolean; passwort_min: number;
};
export type Konto = {
  id: string; name: string; email: string; kuerzel: string | null; aktiv: boolean; rolle: Rolle; mandanten: string[];
  passwort: boolean; microsoft: boolean; einladung_bis: string | null; gesperrt_bis: string | null;
  zuletzt_angemeldet: string | null; zuletzt_art: 'passwort' | 'microsoft' | null; verwalten: boolean;
};

export async function api<T>(methode: string, pfad: string, body?: unknown): Promise<T> {
  const res = await fetch('/api' + pfad, {
    method: methode,
    headers: { 'content-type': 'application/json', 'x-benutzer': benutzer },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (res.status === 401 && !pfad.startsWith('/anmeldung')) window.dispatchEvent(new Event(ABGEMELDET));
  const text = await res.text();
  const daten = text ? JSON.parse(text) : null;
  if (!res.ok) {
    const msg = daten?.message;
    throw new ApiFehler(res.status, Array.isArray(msg) ? msg.join(' ') : msg ?? `Fehler ${res.status}`);
  }
  return daten as T;
}

/** Lädt einen Export (CSV) herunter; nur mit dem Recht „Daten exportieren“. */
export async function exportieren(art: 'firmen' | 'projekte', mandantId: string, dateiname: string) {
  const res = await fetch(`/api/export/${art}?mandant=${mandantId}`, { headers: { 'x-benutzer': benutzer } });
  if (!res.ok) {
    const d = await res.json().catch(() => null);
    throw new ApiFehler(res.status, d?.message ?? `Fehler ${res.status}`);
  }
  const url = URL.createObjectURL(await res.blob());
  const a = document.createElement('a');
  a.href = url; a.download = dateiname;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export type AktivitaetTyp = 'termin' | 'telefonat' | 'aufgabe' | 'notiz' | 'dokument';
export type Aktivitaet = {
  id: string; mandant_id: string; mandant_kurz: string; mandant_farbe: string; typ: AktivitaetTyp;
  titel: string; beschreibung: string | null; datum: string; beginn: string | null; dauer_min: number | null; ort: string | null;
  erledigt: boolean; erledigt_am: string | null; zustaendig_id: string; zustaendig: string; zustaendig_kuerzel: string | null;
  teilnehmer: string[]; teilnehmer_namen: Benutzer[];
  firma_id: string | null; firma: string | null; person_id: string | null; person: string | null;
  projekt_id: string | null; projekt: string | null; verkauf_id: string | null; verkauf: string | null;
  anfrage_id: string | null; anfrage: string | null;
  erstellt_am: string; erstellt_von_name: string | null; geaendert_am: string | null; geaendert_von_name: string | null;
  rechte: { bearbeiten: boolean; loeschen: boolean };
  /** Hochgeladenes Dokument (typ 'dokument'): Datei und Ordner beim Hochladen. */
  datei_name: string | null; datei_pfad: string | null; datei_groesse: number | null;
  /** Nur bei Terminen. Verkostungen mit website = true erscheinen auf der Website des Mandanten. */
  terminart: Terminart | null; website: boolean; website_text: string | null;
} & MarkenWerte;
/** Drei Markenfelder an Verkostung und Projekt (Migration 025), je aus einer Liste des Mandanten. */
export type MarkenArt = 'hersteller' | 'eigenmarke' | 'kunde';
export type Marke = { id: string; mandant_id: string; art: MarkenArt; name: string; aktiv: boolean; verwendet: number };
export type MarkenWerte = {
  herstellermarke_id: string | null; herstellermarke: string | null; eigenmarke_id: string | null; eigenmarke: string | null;
  kundenmarke_id: string | null; kundenmarke: string | null;
};
export const MARKEN_LISTEN: [MarkenArt, keyof MarkenWerte, string][] = [
  ['hersteller', 'herstellermarke_id', 'Herstellermarke'], ['eigenmarke', 'eigenmarke_id', 'R&S Eigenmarke'], ['kunde', 'kundenmarke_id', 'Kundenmarke'],
];
export type Terminart = 'kundentermin' | 'verkostung' | 'messe' | 'schulung' | 'intern';
export const TERMINARTEN: [Terminart, string][] = [
  ['kundentermin', 'Kundentermin'], ['verkostung', 'Verkostung'], ['messe', 'Messe'], ['schulung', 'Schulung'], ['intern', 'Intern'],
];
/** Veröffentlichung der Verkostungen auf der Website je Mandant. */
export type WebsiteTermine = {
  mandant_id: string; aktiv: boolean; kennung: string; ueberschrift: string; geaendert_am: string | null; geaendert_von_name: string | null;
  gespeichert: boolean; darf_aendern: boolean; kommende: number;
};
export type Belegung = { benutzer_id: string; datum: string; beginn: string | null; dauer_min: number | null; mandant_kurz: string };

// ---------------------------------------------------------------- Projekte, Kosten, Marketing-Budgets
// Beträge kommen aus PostgreSQL (numeric) als Text; mit Number() umrechnen.

export type Geld = string | number;
export type ProjektStatus = 'planung' | 'laufend' | 'abgeschlossen';
export type KostenTyp = 'rechnung' | 'auftrag' | 'plan';
export type AuftragStatus = 'beantragt' | 'freigegeben' | 'abgeschlossen' | 'storniert' | 'abgelehnt';
export type Zahlweg = 'rechnung' | 'kreditkarte' | 'auslage';
export const ZAHLWEGE: Record<Zahlweg, string> = { rechnung: 'Rechnung an uns', kreditkarte: 'Firmenkreditkarte', auslage: 'Auslage, privat bezahlt' };
export type Projektart = { id: string; name: string; phasen: string[]; kosten: boolean };

export type Projekt = {
  id: string; mandant_id: string; mandant_kurz: string; mandant_farbe: string; name: string;
  projektart_id: string | null; projektart: string | null; phasen: string[] | null; phase: string | null; status: ProjektStatus;
  start: string | null; ende: string | null; verantwortlich_id: string | null; verantwortlich: string | null;
  budget: Geld | null; notiz: string | null; marketing_budget_id: string | null; marketing_budget: string | null; marketing_jahr: number | null;
  ist: Geld; offen: Geld; geplant: Geld; prognose: Geld; frei: Geld | null;
  beantragt: Geld; auftraege_beantragt: number; belege_fehlen: number; freigabegrenze: Geld; betreuung?: Betreuung | null;
  erstellt_am: string; erstellt_von_name: string | null; geaendert_am: string | null; geaendert_von_name: string | null;
  rechte: { bearbeiten: boolean; loeschen: boolean; kosten_freigeben: boolean };
} & MarkenWerte;

export type Kosten = {
  id: string; typ: KostenTyp; datum: string; beschreibung: string | null; kostenart: string | null;
  betrag: Geld; mwst_satz: Geld | null; brutto: Geld | null; lieferant_id: string | null; lieferant: string | null;
  rechnungsnr: string | null; faellig: string | null; auftrag_id: string | null; auftrag: string | null;
  erwartet: string | null; status: AuftragStatus | null; datei_name: string | null; erstellt_von_name: string | null;
  abgerechnet: Geld | null; loeschen: boolean;
  auftragsnr: string | null; zahlweg: Zahlweg | null; ausfuehrend_id: string | null; ausfuehrend: string | null;
  entschieden_am: string | null; entschieden_von_name: string | null; beleg_id: string | null; auftrag_nr: string | null;
  beleg_fehlt: boolean; erstellt_von: string | null; inhaber_id: string | null; inhaber: string | null; ohne_beleg: boolean;
};
/** Budgetanteil eines Mitarbeiters im Projekt mit Stand. */
export type Anteil = {
  benutzer_id: string; name: string; kuerzel: string | null; anteil_id: string | null; anteil: Geld | null; notiz: string | null;
  ausgegeben: Geld; verplant: Geld; beantragt: Geld; frei: Geld | null; ankuendigungen_offen: number; belege_fehlen: number; ohne_beleg: number;
};
export type ProjektDetail = Projekt & { kosten: Kosten[]; anteile: Anteil[] };

// ---------------------------------------------------------------- Mein Budget

export type Ampel = 'gruen' | 'gelb' | 'rot' | 'grau';
export type MeinProjekt = {
  projekt_id: string; projekt: string; status: ProjektStatus; projektbudget: Geld | null; projektleitung: string | null;
  anteil: Geld | null; notiz: string | null; ausgegeben: Geld; verplant: Geld; beantragt: Geld; frei: Geld | null;
  ankuendigungen_offen: number; belege_fehlen: number; ohne_beleg: number; prozent: number | null; ampel: Ampel;
};
export type MeinPosten = {
  id: string; projekt_id: string; projekt: string; typ: 'rechnung' | 'auftrag'; status: AuftragStatus | null; datum: string;
  beschreibung: string | null; betrag: Geld; brutto: Geld | null; zahlweg: Zahlweg | null; auftragsnr: string | null; erwartet: string | null;
  haendler: string | null; beleg_id: string | null; ohne_beleg: boolean; auftrag_id: string | null; ankuendigung: string | null;
  erfasst_von: string | null; beleg_fehlt: boolean; tage: number | null;
};
export type MeinBudgetStand = {
  projekte: MeinProjekt[]; ankuendigungen: MeinPosten[]; ausgaben: MeinPosten[]; hinweise: string[]; kostenarten: string[]; ki: boolean;
};
export type BonVorschlag = { haendler: string | null; datum: string | null; brutto: number | null; mwst_satz: number | null; beschreibung: string | null };

/** Kassenbon (Foto oder PDF) hochladen; die KI liest, wenn eingerichtet, Händler, Datum, Betrag und MwSt aus. */
export async function bonHochladen(mandantId: string, datei: File):
  Promise<{ beleg_id: string; datei_name: string; vorschlag: BonVorschlag | null; ki_fehler: string | null; ki: boolean }> {
  const res = await fetch(`/api/mein-budget/bon?mandant=${mandantId}`, {
    method: 'POST',
    headers: { 'content-type': datei.type || 'application/octet-stream', 'x-benutzer': benutzer, 'x-dateiname': encodeURIComponent(datei.name || 'Kassenbon.jpg') },
    body: datei,
  });
  const daten = await res.json().catch(() => null);
  if (!res.ok) throw new ApiFehler(res.status, daten?.message ?? `Fehler ${res.status}`);
  return daten;
}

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

// ---------------------------------------------------------------- Belegeingang und Budget-Seite

export type BelegStatus = 'offen' | 'zugeordnet' | 'verworfen';
export type Beleg = {
  id: string; mandant_id: string; datei_name: string; mime_typ: string; groesse: number; verworfen: boolean; status: BelegStatus;
  lieferant_id: string | null; lieferant: string | null; lieferant_name: string | null; rechnungsnr: string | null; datum: string | null;
  netto: Geld | null; mwst_satz: Geld | null; brutto: Geld | null; projekt_id: string | null; projekt: string | null;
  auftrag_id: string | null; auftragsnr: string | null; auftrag: string | null; notiz: string | null;
  erstellt_am: string; erstellt_von_name: string | null;
  kosten_id: string | null; zugeordnet_projekt_id: string | null; zugeordnet_projekt: string | null; zugeordnet_auftragsnr: string | null;
  zugeordnet_am: string | null; zugeordnet_von_name: string | null; doppelt_in: string | null;
};
export type Belegeingang = { belege: Beleg[]; kostenarten: string[]; rechte: { zuordnen: boolean } };
export type FehlenderBeleg = {
  id: string; auftragsnr: string; beschreibung: string | null; projekt_id: string; projekt: string; lieferant: string | null;
  zahlweg: Zahlweg; ausfuehrend: string | null; erwartet: string; betrag: Geld; tage: number;
};
export type BudgetSeite = {
  projekte: Projekt[];
  summe: {
    budget: number; ist: number; offen: number; geplant: number; prognose: number; ohne_budget: number; ueber_budget: number;
    beantragt: number; belege_fehlen: number; belege_offen: number;
  };
  monate: { monat: string; betrag: Geld; rechnungen: number }[];
  kostenarten: { kostenart: string; betrag: Geld; rechnungen: number }[];
  jahre: number[]; projektarten: { id: string; name: string }[]; freigabegrenze: Geld; rechte: { grenze_aendern: boolean };
};

/** Datei in den Belegeingang hochladen (Inhalt als Anfragekörper). */
export async function belegHochladen(mandantId: string, datei: File): Promise<Beleg> {
  const res = await fetch(`/api/belege?mandant=${mandantId}`, {
    method: 'POST',
    headers: { 'content-type': datei.type || 'application/octet-stream', 'x-benutzer': benutzer, 'x-dateiname': encodeURIComponent(datei.name) },
    body: datei,
  });
  const daten = await res.json().catch(() => null);
  if (!res.ok) throw new ApiFehler(res.status, daten?.message ?? `Fehler ${res.status}`);
  return daten as Beleg;
}

/** Beleg in neuem Tab zeigen (die Datei wird mit Anmeldung geladen). */
export async function belegAnsehen(id: string) {
  const fenster = window.open('', '_blank');
  const res = await fetch(`/api/belege/${id}/datei`, { headers: { 'x-benutzer': benutzer } });
  if (!res.ok) { fenster?.close(); throw new ApiFehler(res.status, 'Beleg konnte nicht geladen werden.'); }
  const url = URL.createObjectURL(await res.blob());
  if (fenster) fenster.location.href = url; else window.location.href = url;
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

// ---------------------------------------------------------------- Studio (Medien und Rechte) und Foto-Schnittstelle

export type Rechte = 'ok' | 'warn' | 'exp' | 'future' | 'none';
export const RECHTE: Record<Rechte, string> = {
  ok: 'Rechte gültig', warn: 'Läuft bald ab', exp: 'Abgelaufen', future: 'Noch nicht gültig', none: 'Keine Lizenz',
};
export type Medium = {
  id: string; mandant_id: string; mandant_kurz: string; mandanten: string[]; titel: string; datei_name: string; mime_typ: string; groesse: number;
  artikelnummern: string[]; schlagwoerter: string[]; marke: string | null; kampagne: string | null; urheber: string | null;
  beschreibung: string | null; erstellt_am: string; erstellt_von_name: string | null; geaendert_am: string;
  rechte: Rechte; rechte_bis: string | null; bildnachweis: string | null; lizenzen: string[]; bearbeiten: boolean;
  pruefung: 'offen' | 'ok' | 'abgelehnt'; pruef_notiz: string | null; shop: boolean; extern_konto_id: string | null;
  extern_name: string | null; extern_firma: string | null; extern_rolle: ExternRolle | null;
  projekt_id: string | null; projekt: string | null;
  firma_id: string | null; firma: string | null; person_id: string | null; person: string | null;
  /** Alles aus pixx.io ohne eigene Spalte (Metadatenfelder, Kollektionen, Ordner, Ort, Bewertung, Model-Releases). */
  pixxio_daten?: PixxioDaten | null;
};
export type ExternRolle = 'lieferant' | 'fotograf' | 'agentur' | 'kunde';
export const EXTERN_ROLLEN: Record<ExternRolle, string> = { lieferant: 'Lieferant', fotograf: 'Fotograf/in', agentur: 'Agentur', kunde: 'Kunde (Shop)' };
export type ExternStatus = 'beantragt' | 'freigegeben' | 'gesperrt' | 'abgelehnt';
export type ExternKonto = {
  id: string; mandant_id: string; rolle: ExternRolle; name: string; firma: string | null; email: string; telefon: string | null;
  nachricht: string | null; status: ExternStatus; herkunft: 'portal' | 'intern'; lizenz_id: string | null; lizenz: string | null;
  notiz: string | null; einladung_bis: string | null; zuletzt_angemeldet: string | null; freigegeben_am: string | null;
  freigegeben_von_name: string | null; erstellt_am: string; uploads: number; offen: number; downloads: number; bearbeiten: boolean;
  einladung_link?: string | null;
};
export type Nutzungslizenz = { id: string; version: number; titel: string; text: string; erstellt_am: string; erstellt_von_name: string | null; bestaetigungen: number };
export type ShopDownload = {
  id: string; medium_id: string | null; medium_titel: string; konto_name: string; konto_firma: string | null; konto_email: string;
  nutzungslizenz_version: number; medienlizenzen: { bezeichnung: string; rechteinhaber: string | null; bildnachweis: string | null; kanaele: string[]; gueltig_bis: string | null }[];
  zweck: string | null; bestaetigt_am: string; heruntergeladen_am: string | null; downloads: number;
};
export type Medienliste = { medien: Medium[]; rechte: { hochladen: boolean; schnittstelle: boolean } };
export type Lizenz = {
  id: string; mandant_id: string; bezeichnung: string; rechteinhaber: string | null; bildnachweis: string | null; vertrag: string | null;
  gueltig_von: string | null; gueltig_bis: string | null; kanaele: string[]; notiz: string | null; status: Rechte; medien: number;
  datei_name?: string | null;
};
export type PixxioDaten = {
  id: number; felder?: Record<string, string>; kollektionen?: string[]; ordner?: string; ort?: { address?: string; latitude?: number; longitude?: number };
  bewertung?: number; model_releases?: { name: string; bis: string | null }[]; eigentums_freigaben?: { name: string; bis: string | null }[];
  erstellt?: string; hochgeladen?: string;
};
export type ApiSchluessel = {
  id: string; mandant_id: string; bezeichnung: string; anfang: string; erstellt_am: string; erstellt_von_name: string | null;
  zuletzt_am: string | null; aufrufe: number; widerrufen_am: string | null; widerrufen_von_name: string | null; schluessel?: string;
};

/** Erlaubte Dateien in Studio (wie dateiablage.ts in der API). */
export const STUDIO_ENDUNGEN = '.jpg,.jpeg,.jpe,.png,.webp,.gif,.tif,.tiff,.psd,.psb,.heic,.heif,.pdf,.ai,.eps,.ps,.indd,.docx,.mov,.qt,.m4v,.mp4,.webm,.mkv,.avi,.mp3,.file';
/** Bis 25 MB liefert die Schnittstelle an NAV; größere Dateien bleiben in Studio. */
export const API_GRENZE = 25 * 1024 * 1024;
/** Kann der Browser die Datei als Vorschau zeigen? */
export const anzeigbar = (m: { mime_typ: string; groesse: number }) =>
  ['image/jpeg', 'image/png', 'image/webp', 'image/gif'].includes(m.mime_typ) && m.groesse <= API_GRENZE;

/**
 * Datei in Studio hochladen. Der Inhalt geht als Datenstrom (auch Filme mit mehreren GB); der Typ ergibt sich auf dem Server
 * aus Endung und Inhalt. onFortschritt bekommt den Anteil 0..1.
 */
export function mediumHochladen(mandantId: string, datei: File, onFortschritt?: (anteil: number) => void): Promise<Medium> {
  return new Promise((fertig, fehler) => {
    const x = new XMLHttpRequest();
    x.open('POST', `/api/medien?mandant=${mandantId}`);
    x.setRequestHeader('content-type', 'application/octet-stream');
    x.setRequestHeader('x-typ', datei.type || 'application/octet-stream');
    x.setRequestHeader('x-benutzer', benutzer);
    x.setRequestHeader('x-dateiname', encodeURIComponent(datei.name));
    x.upload.onprogress = (e) => { if (e.lengthComputable) onFortschritt?.(e.loaded / e.total); };
    x.onload = () => {
      let daten: { message?: string } | null = null;
      try { daten = JSON.parse(x.responseText); } catch { /* leer */ }
      if (x.status >= 200 && x.status < 300) fertig(daten as Medium);
      else fehler(new ApiFehler(x.status, daten?.message ?? `Fehler ${x.status}`));
    };
    x.onerror = () => fehler(new ApiFehler(0, 'Verbindung unterbrochen.'));
    x.send(datei);
  });
}

// ---------------------------------------------------------------- Dokumente und Medien im Projekt

/** Aktivität im Projekt, auch ein hochgeladenes Dokument (typ 'dokument' mit Datei). */
export type ProjektAktivitaet = {
  id: string; mandant_id: string; typ: AktivitaetTyp; titel: string; beschreibung: string | null; datum: string; erledigt: boolean;
  zustaendig_id: string; zustaendig: string | null; firma_id: string | null; firma: string | null; person_id: string | null; projekt_id: string | null;
  verkauf_id: string | null; anfrage_id: string | null;
  datei_name: string | null; datei_pfad: string | null; datei_typ: string | null; datei_groesse: number | null;
  erstellt_am: string; erstellt_von_name: string | null; loeschen: boolean;
};
export type ProjektAktivitaeten = { aktivitaeten: ProjektAktivitaet[]; medien: Medium[]; hochladen: boolean };
export type ProjektUpload = { art: 'medium' | 'dokument'; id: string; vorhanden?: boolean; anderes_projekt?: boolean };

/** Pfad einer Datei im gewählten oder hineingezogenen Ordner („Kunde/Mails/angebot.pdf“), sonst nur der Name. */
export const dateiPfad = (d: File) => (d as File & { pfad?: string }).pfad || d.webkitRelativePath || d.name;

/** Eine Datei als Aktivität ablegen (Projekt, Firma oder Kontaktperson). studio (nur Projekt): Bilder, Videos und PDFs werden Medien in Studio. */
export type DateiZiel = 'projekt' | 'firma' | 'person' | 'verkauf' | 'anfrage';
export async function aktivitaetDateiHochladen(ziel: DateiZiel, id: string, datei: File, studio: boolean): Promise<ProjektUpload> {
  const res = await fetch(`/api/aktivitaeten/dateien?${ziel}=${id}&studio=${studio ? 1 : 0}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/octet-stream', 'x-benutzer': benutzer, 'x-dateiname': encodeURIComponent(datei.name),
      'x-typ': encodeURIComponent(datei.type || ''), 'x-pfad': encodeURIComponent(dateiPfad(datei)),
    },
    body: datei,
  });
  const daten = await res.json().catch(() => null);
  if (!res.ok) throw new ApiFehler(res.status, daten?.message ?? `Fehler ${res.status}`);
  return daten as ProjektUpload;
}

/** Hochgeladene Datei einer Aktivität herunterladen (mit Anmeldung geladen). */
export async function aktivitaetDateiLaden(id: string, name: string) {
  const res = await fetch(`/api/aktivitaeten/${id}/datei`, { headers: { 'x-benutzer': benutzer } });
  if (!res.ok) throw new ApiFehler(res.status, 'Datei konnte nicht geladen werden.');
  const url = URL.createObjectURL(await res.blob());
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** Datei eines Mediums als Objekt-URL (für Vorschaubilder; die Datei wird mit Anmeldung geladen). */
export async function mediumUrl(id: string): Promise<string> {
  const res = await fetch(`/api/medien/${id}/datei`, { headers: { 'x-benutzer': benutzer } });
  if (!res.ok) throw new ApiFehler(res.status, 'Datei konnte nicht geladen werden.');
  return URL.createObjectURL(await res.blob());
}

export type ShopEinstellung = {
  aktiv: boolean; gaeste: boolean; titel: string | null; einleitung: string | null; farbe: string | null; domains: string[];
  logo: boolean; hintergrund: boolean; geaendert_am?: string | null;
};
export type Kollektion = { id: string; name: string; beschreibung: string | null; schlagwort: string; reihenfolge: number };
export type ShopVerwaltung = {
  mandant: { id: string; name: string; kurz: string; farbe: string }; bearbeiten: boolean;
  kollektionen: Kollektion[]; einstellung: ShopEinstellung; portal_pfad: string;
};

/** Logo oder Titelbild des Medien-Shops hochladen (PNG, JPEG, WebP). */
export async function shopBildHochladen(mandantId: string, art: 'logo' | 'hintergrund', datei: File): Promise<ShopEinstellung> {
  const res = await fetch(`/api/extern/shop/${mandantId}/bild/${art}`, {
    method: 'POST', headers: { 'content-type': datei.type || 'application/octet-stream', 'x-benutzer': benutzer }, body: datei,
  });
  const daten = await res.json().catch(() => null);
  if (!res.ok) throw new ApiFehler(res.status, daten?.message ?? `Fehler ${res.status}`);
  return daten as ShopEinstellung;
}

// ---------------------------------------------------------------- Verkäufe und Anfragen

export type VerkaufStatus = 'offen' | 'gewonnen' | 'verloren';
export type Verkauf = {
  id: string; nr: string; alte_nummer: string | null; mandant_id: string; mandant_kurz: string; mandant_farbe: string; titel: string;
  firma_id: string | null; firma: string | null; person_id: string | null; person: string | null;
  kundenkonto_id: string | null; kundenkonto: string | null; gesellschaft: string | null; preisliste: string | null;
  projekt_id: string | null; projekt: string | null; phase: string; status: VerkaufStatus; wahrscheinlichkeit: number | null;
  abschluss_bis: string | null; betrag: Geld | null; umsatz: Geld | null; besitzer_id: string | null; besitzer: string | null;
  verlust_kategorie: string | null; verlust_grund: string | null; notiz: string | null; abgeschlossen_am: string | null; version_basis: number | null;
  betreuung?: Betreuung | null;
  erstellt_am: string; erstellt_von_name: string | null; geaendert_am: string | null; geaendert_von_name: string | null;
  rechte: { bearbeiten: boolean; loeschen: boolean };
};
export type VerkaufPosition = { id?: string; artikel: string; menge: Geld; preis: Geld; ueberschrift: boolean; summe?: Geld | null;
  einkaufspreis?: Geld | null; einkauf_quelle?: string | null };
export type VerkaufAlternative = { id?: string; name: string; favorit: boolean; summe: Geld; positionen: VerkaufPosition[] };
export type VerkaufVersion = {
  nummer: number; basis: number | null; betrag: Geld | null; inhalt: VerkaufAlternative[]; abgeschlossen_am: string; abgeschlossen_von: string | null;
  aktivitaet_id: string | null; datei_name: string | null;
};
export type Anfrage = {
  id: string; nummer: number; mandant_id: string; mandant_kurz: string; mandant_farbe: string; betreff: string;
  firma_id: string | null; firma: string | null; person_id: string | null; person: string | null; person_vorname: string | null;
  person_email: string | null; person_telefon: string | null; person_mobil: string | null; verkauf_id: string | null; verkauf: string | null;
  projekt_id: string | null; projekt: string | null; eigentuemer_id: string | null; eigentuemer: string | null;
  kategorie: string; typ: string; prioritaet: string; status: AnfrageStatus; zugriff: 'Intern' | 'Extern';
  kundennummer: string | null; lieferschein: string | null; fertig_bis: string | null; frist: string | null; wiedervorlage_am: string | null;
  abgeschlossen_am: string | null; beantwortet_am: string | null; spam: boolean; eingang: string; anliegen: string | null; aktivitaeten: number;
  nachrichten_anzahl: number; letzte_nachricht_am: string; favorit: boolean; ungelesen: boolean;
  erstellt_am: string; erstellt_von_name: string | null; geaendert_am: string | null;
  rechte: { bearbeiten: boolean; loeschen: boolean };
};
export type AnfrageStatus = 'Zu bearbeiten' | 'Wiedervorlage' | 'Erledigt';
export type AnfrageNachricht = {
  id: string; von: 'kunde' | 'wir'; art: 'eingang' | 'antwort' | 'weiterleitung' | 'notiz'; intern: boolean; an: string | null; cc: string | null;
  text: string; datum: string; sekunden: number; markiert: boolean; erstellt_von: string | null; erstellt_von_name: string | null; erstellt_am: string;
};
export type AnfrageListenwerte = {
  typen: string[]; kategorien: string[]; prioritaeten: string[]; eskalation_tage: Record<string, number>; status: AnfrageStatus[];
  zugriff: string[]; suchfelder: Record<string, 'liste' | 'text' | 'datum' | 'zahl'>; operatoren: Record<string, string[]>; platzhalter: string[];
};
export type AnfrageKriterium = { feld: string; op: string; werte: string[] };
export type Erwaehnung = {
  id: string; anfrage_id: string; nummer: number; betreff: string; status: string; firma: string | null; gelesen: boolean;
  erstellt_am: string; von: string | null; text: string;
};
export type Antwortvorlage = { id: string; name: string; text: string };
export type AnfrageProtokoll = {
  zeit: string; benutzer: string | null; tabelle: string; aktion: 'insert' | 'update' | 'delete'; art: string | null;
  felder: { feld: string; alt: unknown; neu: unknown }[];
};
export type VerkaufDetail = Verkauf & {
  alternativen: VerkaufAlternative[]; versionen: VerkaufVersion[]; naechste_version: number;
  aktivitaeten: ProjektAktivitaet[]; anfragen: Anfrage[]; medien: Medium[];
};
export type AnfrageDetail = Anfrage & { nachrichten: AnfrageNachricht[]; aktivitaeten: ProjektAktivitaet[]; verknuepft: Anfrage[] };
export type VerkaufListenwerte = {
  phasen: string[]; prozent: Record<string, number>; verlust_kategorien: string[]; anfrage_kategorien: string[];
  prioritaeten: string[]; anfrage_status: string[];
};
