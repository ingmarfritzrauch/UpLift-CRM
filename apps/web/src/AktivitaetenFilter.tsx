import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * Zwei Filter für jede Aktivitätenliste (wie in SuperOffice):
 *  1. Art: Alle, Termine & Aufgaben, E-Mails, Dokumente
 *  2. Datum (Zeitraum) und Benutzer (zuständig oder Teilnehmer)
 * Die Wahl gilt für alle Aktivitätenlisten und bleibt im Browser gespeichert.
 */
type Filterbar = {
  typ: string; datum: string; zustaendig_id: string; zustaendig?: string | null;
  teilnehmer?: string[]; teilnehmer_namen?: { id: string; name: string }[];
  datei_name?: string | null; datei_typ?: string | null;
};
type Art = 'alle' | 'termin' | 'mail' | 'dok';
type Zeit = 'alle' | 'heute' | '7' | '30' | '90' | 'jahr' | 'zukunft' | 'frei';
export type AktFilter = { art: Art; zeit: Zeit; von: string; bis: string; wer: string };

const ARTEN: [Art, string][] = [['alle', 'Alle'], ['termin', 'Termine & Aufgaben'], ['mail', 'E-Mails'], ['dok', 'Dokumente']];
const ZEITEN: [Zeit, string][] = [['alle', 'Alle Daten'], ['heute', 'Heute'], ['7', 'Letzte 7 Tage'], ['30', 'Letzte 30 Tage'], ['90', 'Letzte 90 Tage'], ['jahr', 'Dieses Jahr'], ['zukunft', 'Ab heute (geplant)'], ['frei', 'Zeitraum …']];
const LEER: AktFilter = { art: 'alle', zeit: 'alle', von: '', bis: '', wer: '' };
const SCHLUESSEL = 'uplift.aktivitaetenfilter';

/** Hochgeladene Mails (.eml/.msg) zählen als E-Mail, andere Dateien als Dokument. */
export function istMail(a: Filterbar) {
  return a.typ === 'dokument' && (/\.(eml|msg)$/i.test(a.datei_name ?? '') || /^message\//i.test(a.datei_typ ?? '') || a.datei_typ === 'application/vnd.ms-outlook');
}
function artVon(a: Filterbar): Exclude<Art, 'alle'> {
  if (a.typ !== 'dokument') return 'termin';
  return istMail(a) ? 'mail' : 'dok';
}
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
function zeitraum(f: AktFilter, jetzt = new Date()): [string, string] {
  const t = iso(jetzt), vor = (n: number) => { const d = new Date(jetzt); d.setDate(d.getDate() - n); return iso(d); };
  switch (f.zeit) {
    case 'heute': return [t, t];
    case '7': return [vor(7), t];
    case '30': return [vor(30), t];
    case '90': return [vor(90), t];
    case 'jahr': return [`${t.slice(0, 4)}-01-01`, `${t.slice(0, 4)}-12-31`];
    case 'zukunft': return [t, ''];
    case 'frei': return [f.von, f.bis];
    default: return ['', ''];
  }
}

export function filtern<T extends Filterbar>(liste: T[], f: AktFilter): T[] {
  const [von, bis] = zeitraum(f);
  return liste.filter((a) => {
    if (f.art !== 'alle' && artVon(a) !== f.art) return false;
    const d = (a.datum ?? '').slice(0, 10);
    if (von && d < von) return false;
    if (bis && (!d || d > bis)) return false;
    if (f.wer && a.zustaendig_id !== f.wer && !(a.teilnehmer ?? []).includes(f.wer)) return false;
    return true;
  });
}

function laden(): AktFilter {
  try { return { ...LEER, ...JSON.parse(localStorage.getItem(SCHLUESSEL) ?? '{}') }; } catch { return LEER; }
}
const hoerer = new Set<(f: AktFilter) => void>();

/** Filterzustand, geteilt von allen Listen auf der Seite. */
export function useAktivitaetenFilter(): [AktFilter, (f: Partial<AktFilter> | null) => void] {
  const [f, setF] = useState<AktFilter>(laden);
  useEffect(() => { hoerer.add(setF); return () => { hoerer.delete(setF); }; }, []);
  const setzen = (neu: Partial<AktFilter> | null) => {
    const n = neu === null ? LEER : { ...laden(), ...neu };
    try { localStorage.setItem(SCHLUESSEL, JSON.stringify(n)); } catch { /* privat */ }
    hoerer.forEach((h) => h(n));
  };
  return [f, setzen];
}

/** Filterleiste über einer Aktivitätenliste. Benutzer kommen aus der Liste selbst. */
export function AktivitaetenFilter<T extends Filterbar>({ alle, gefiltert, ichId }: { alle: T[]; gefiltert: number; ichId?: string }) {
  const [f, setzen] = useAktivitaetenFilter();
  const namen = new Map<string, string>();
  for (const a of alle) {
    if (a.zustaendig_id) namen.set(a.zustaendig_id, a.zustaendig ?? namen.get(a.zustaendig_id) ?? '');
    for (const t of a.teilnehmer_namen ?? []) namen.set(t.id, t.name);
  }
  if (f.wer && !namen.has(f.wer)) namen.set(f.wer, f.wer === ichId ? 'ich' : 'gewählter Benutzer');
  const aktiv = f.art !== 'alle' || f.zeit !== 'alle' || !!f.wer;
  return (
    <div className="aktfilter" role="group" aria-label="Aktivitäten filtern">
      <div className="segment" role="group" aria-label="Art">
        {ARTEN.map(([k, l]) => (
          <button key={k} type="button" aria-pressed={f.art === k} className={f.art === k ? 'an' : undefined} onClick={() => setzen({ art: k })}>{l}</button>
        ))}
      </div>
      <select aria-label="Datum" value={f.zeit} onChange={(e) => setzen({ zeit: e.target.value as Zeit })}>
        {ZEITEN.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
      </select>
      {f.zeit === 'frei' && (
        <>
          <input type="date" aria-label="Von" value={f.von} onChange={(e) => setzen({ von: e.target.value })} />
          <span className="mu">–</span>
          <input type="date" aria-label="Bis" value={f.bis} onChange={(e) => setzen({ bis: e.target.value })} />
        </>
      )}
      <select aria-label="Benutzer" value={f.wer} onChange={(e) => setzen({ wer: e.target.value })}>
        <option value="">Alle Benutzer</option>
        {ichId && <option value={ichId}>Nur ich</option>}
        {[...namen].filter(([id]) => id !== ichId).sort((a, b) => a[1].localeCompare(b[1], 'de')).map(([id, n]) => <option key={id} value={id}>{n}</option>)}
      </select>
      {aktiv && (
        <>
          <span className="mu">{gefiltert} von {alle.length}</span>
          <button type="button" className="link" onClick={() => setzen(null)}>Filter zurücksetzen</button>
        </>
      )}
    </div>
  );
}

/**
 * Begrenzt ein Panel (z. B. den Reiterinhalt einer Datensatzkarte) auf die Höhe bis zum
 * Bildschirmrand; der Inhalt scrollt dann in sich. Auf schmalen Bildschirmen aus.
 * Liefert eine Callback-Ref, damit es auch greift, wenn das Panel erst nach dem Laden erscheint.
 */
export function useBisBildschirmrand<T extends HTMLElement>(abstand = 16, minimum = 240) {
  const aufraeumen = useRef<(() => void) | null>(null);
  useEffect(() => () => aufraeumen.current?.(), []);
  return useCallback((el: T | null) => {
    aufraeumen.current?.();
    aufraeumen.current = null;
    if (!el) return;
    const passen = () => {
      if (window.innerWidth <= 760) { el.style.maxHeight = ''; el.style.overflowY = ''; return; }
      const oben = el.getBoundingClientRect().top + window.scrollY;
      const h = `${Math.max(minimum, Math.floor(window.innerHeight - oben - abstand))}px`;
      if (el.style.maxHeight !== h) el.style.maxHeight = h;
      el.style.overflowY = 'auto';
    };
    passen();
    const ro = new ResizeObserver(passen);
    ro.observe(document.body);
    window.addEventListener('resize', passen);
    aufraeumen.current = () => { ro.disconnect(); window.removeEventListener('resize', passen); };
  }, [abstand, minimum]);
}
