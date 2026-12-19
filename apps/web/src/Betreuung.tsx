import { useCallback, useEffect, useState } from 'react';
import { api, ApiFehler, Betreuung, BetreuungBereich, BetreuungRegel, BetreuungStatus } from './api';

const fehlertext = (e: unknown) => (e instanceof ApiFehler ? e.message : 'Aktion fehlgeschlagen');

export const BETREUUNG_TEXT: Record<BetreuungStatus, string> = { gut: 'Gut betreut', mittel: 'Mittelmäßig betreut', vernachlaessigt: 'Vernachlässigt' };
const FARBE: Record<BetreuungStatus, string> = { gut: '#1f9d55', mittel: '#d69e2e', vernachlaessigt: '#d64545' };
const BEREICH_TEXT: Record<BetreuungBereich, string> = { firma: 'Firmen', projekt: 'Projekte', verkauf: 'Verkäufe' };
const KATEGORIE_TEXT: Record<BetreuungBereich, string> = { firma: 'Firmenkategorie', projekt: 'Projektart', verkauf: 'Kategorie der Firma' };
const TYPEN: [string, string][] = [['termin', 'Termine'], ['telefonat', 'Telefonate'], ['aufgabe', 'Aufgaben'], ['notiz', 'Notizen'], ['dokument', 'Dokumente']];

/** Erklärung für den Tooltip, z. B. „Gut betreut: 4 Aktivitäten in 90 Tagen (gut ab 3, mittel ab 1)“. */
export function betreuungTitel(b: Betreuung) {
  const letzte = b.letzte ? ` · letzte am ${new Date(b.letzte).toLocaleDateString('de-DE')}` : ' · noch keine Aktivität';
  return `${BETREUUNG_TEXT[b.status]}: ${b.anzahl} ${b.anzahl === 1 ? 'Aktivität' : 'Aktivitäten'} in ${b.tage} Tagen `
    + `(SaInt: gut ab ${b.gut_ab}, mittel ab ${b.mittel_ab}${b.kategorie ? `, Regel „${b.kategorie}“` : ''})${letzte}`;
}

/** Lachender, neutraler oder weinender Smiley; ohne Status (keine Regel, abgeschlossen) nichts. */
export function Smiley({ b, groesse = 18 }: { b: Betreuung | null | undefined; groesse?: number }) {
  if (!b) return null;
  const c = FARBE[b.status];
  const mund = b.status === 'gut' ? 'M7 13.5 Q12 18 17 13.5' : b.status === 'mittel' ? 'M7.5 15 H16.5' : 'M7 16.5 Q12 12 17 16.5';
  const titel = betreuungTitel(b);
  return (
    <svg className={`smiley smiley-${b.status}`} width={groesse} height={groesse} viewBox="0 0 24 24" role="img" aria-label={titel}>
      <title>{titel}</title>
      <circle cx="12" cy="12" r="10.5" fill={c} fillOpacity="0.15" stroke={c} strokeWidth="1.8" />
      <circle cx="8.5" cy="9.5" r="1.4" fill={c} />
      <circle cx="15.5" cy="9.5" r="1.4" fill={c} />
      <path d={mund} fill="none" stroke={c} strokeWidth="1.8" strokeLinecap="round" />
      {b.status === 'vernachlaessigt' && <ellipse cx="7.6" cy="13.2" rx="1" ry="1.5" fill="#3b82f6" />}
    </svg>
  );
}

/** Großer, blasser Smiley als Hintergrund eines Kartenbereichs (z. B. der Felder der Firmenkarte).
 *  Füllt den Bereich und wächst und schrumpft mit dem Fenster; liegt hinter der Schrift und ist für Screenreader unsichtbar. */
export function SmileyHintergrund({ b }: { b: Betreuung | null | undefined }) {
  if (!b) return null;
  const c = FARBE[b.status];
  const mund = b.status === 'gut' ? 'M7 13.5 Q12 18 17 13.5' : b.status === 'mittel' ? 'M7.5 15 H16.5' : 'M7 16.5 Q12 12 17 16.5';
  return (
    <svg className={`smiley-hg smiley-${b.status}`} viewBox="0 0 24 24" preserveAspectRatio="xMidYMid meet" aria-hidden="true" focusable="false">
      <circle cx="12" cy="12" r="10.5" fill={c} fillOpacity="0.15" stroke={c} strokeWidth="1.8" />
      <circle cx="8.5" cy="9.5" r="1.4" fill={c} />
      <circle cx="15.5" cy="9.5" r="1.4" fill={c} />
      <path d={mund} fill="none" stroke={c} strokeWidth="1.8" strokeLinecap="round" />
      {b.status === 'vernachlaessigt' && <ellipse cx="7.6" cy="13.2" rx="1" ry="1.5" fill="#3b82f6" />}
    </svg>
  );
}

/** Filter für Listen: Betreuungsstatus und „nur meine“. */
export function BetreuungFilter({ status, meine, onStatus, onMeine, meineText }: {
  status: string; meine: boolean; onStatus: (s: string) => void; onMeine: (m: boolean) => void; meineText: string;
}) {
  return (
    <span className="betreuung-filter">
      <select className="filter" value={status} onChange={(e) => onStatus(e.target.value)} aria-label="SaInt" title="Nach SaInt-Status (Betreuung) filtern">
        <option value="">SaInt: alle</option>
        <option value="gut">🙂 Gut betreut</option>
        <option value="mittel">😐 Mittelmäßig</option>
        <option value="vernachlaessigt">😢 Vernachlässigt</option>
      </select>
      <label className="schalter" title={meineText}><input type="checkbox" checked={meine} onChange={(e) => onMeine(e.target.checked)} /> nur meine</label>
    </span>
  );
}

/** Abfrageteil für die Listen-API. */
export const betreuungParameter = (status: string, meine: boolean): Record<string, string> => ({
  ...(status ? { betreuung: status } : {}), ...(meine ? { meine: '1' } : {}),
});

type Antwort = { darf_aendern: boolean; regeln: BetreuungRegel[]; kategorien: string[]; projektarten: string[] };

/** Einstellungen → SaInt (nur Administratoren): Regeln je Bereich und Kategorie. */
export function BetreuungRegeln({ mandantId, melden }: { mandantId: string; melden: (s: string) => void }) {
  const [d, setD] = useState<Antwort | null>(null);
  const laden = useCallback(async () => {
    try { setD(await api<Antwort>('GET', `/betreuung/regeln?mandant=${mandantId}`)); } catch (e) { melden(fehlertext(e)); }
  }, [mandantId, melden]);
  useEffect(() => { void laden(); }, [laden]);
  const tun = async (f: () => Promise<unknown>) => { try { await f(); await laden(); } catch (e) { melden(fehlertext(e)); } };
  if (!d) return <p className="leer">Lädt …</p>;
  return (
    <div className="betreuung-regeln">
      <p className="mu">SaInt (Sales Intelligence) misst, wie gut eine Firma, ein Projekt oder ein Verkauf betreut ist, misst das CRM laufend an der Zahl der Aktivitäten
        (Datum im Zeitraum bis heute). Ab „gut betreut ab“ erscheint ein lachender, ab „mittel ab“ ein neutraler, darunter ein weinender Smiley.
        Eine Regel für eine Kategorie geht der Regel „alle übrigen“ vor. Abgeschlossene Projekte und verkaufte oder verlorene Verkäufe bekommen keinen Status.
        In den Listen lässt sich nach dem Status filtern, z. B. „Vernachlässigt“ + „nur meine“.</p>
      {(['firma', 'projekt', 'verkauf'] as BetreuungBereich[]).map((bereich) => (
        <RegelBlock key={bereich} bereich={bereich} regeln={d.regeln.filter((r) => r.bereich === bereich)} darf={d.darf_aendern}
          vorschlaege={bereich === 'projekt' ? d.projektarten : d.kategorien} mandantId={mandantId} tun={tun} />
      ))}
    </div>
  );
}

function RegelBlock({ bereich, regeln, darf, vorschlaege, mandantId, tun }: {
  bereich: BetreuungBereich; regeln: BetreuungRegel[]; darf: boolean; vorschlaege: string[]; mandantId: string;
  tun: (f: () => Promise<unknown>) => Promise<void>;
}) {
  const [neu, setNeu] = useState('');
  const liste = `betreuung-kat-${bereich}`;
  const frei = vorschlaege.filter((k) => !regeln.some((r) => r.kategorie?.toLowerCase() === k.toLowerCase()));
  return (
    <div className="karte betreuung-block">
      <h3>{BEREICH_TEXT[bereich]}</h3>
      <table>
        <thead><tr><th>{KATEGORIE_TEXT[bereich]}</th><th>Zeitraum (Tage)</th><th>🙂 gut betreut ab</th><th>😐 mittel ab</th>
          <th>Es zählen</th><th>nur erledigte</th><th></th></tr></thead>
        <tbody>
          {regeln.map((r) => <RegelZeile key={r.id + JSON.stringify(r)} r={r} darf={darf} tun={tun} />)}
          {!regeln.length && <tr><td colSpan={7} className="mu">Keine Regel – {BEREICH_TEXT[bereich]} bekommen keinen Status.</td></tr>}
        </tbody>
      </table>
      {darf && (
        <form className="zeile" onSubmit={(e) => {
          e.preventDefault();
          void tun(() => api('POST', '/betreuung/regeln', { mandant_id: mandantId, bereich, kategorie: neu.trim() || null, zeitraum_tage: 90, gut_ab: 3, mittel_ab: 1 }))
            .then(() => setNeu(''));
        }}>
          <input className="filter" list={liste} value={neu} onChange={(e) => setNeu(e.target.value)} placeholder={regeln.some((r) => !r.kategorie) ? KATEGORIE_TEXT[bereich] : `${KATEGORIE_TEXT[bereich]} (leer = alle übrigen)`}
            aria-label={KATEGORIE_TEXT[bereich]} />
          <datalist id={liste}>{frei.map((k) => <option key={k} value={k} />)}</datalist>
          <button className="btn">+ Regel</button>
        </form>
      )}
    </div>
  );
}

function RegelZeile({ r, darf, tun }: { r: BetreuungRegel; darf: boolean; tun: (f: () => Promise<unknown>) => Promise<void> }) {
  const aendern = (w: Partial<BetreuungRegel>) => void tun(() => api('PATCH', `/betreuung/regeln/${r.id}`, w));
  const zahl = (feld: 'zeitraum_tage' | 'gut_ab' | 'mittel_ab') => (
    <input type="number" min={feld === 'zeitraum_tage' ? 7 : 1} max={feld === 'zeitraum_tage' ? 730 : 1000} defaultValue={r[feld]} disabled={!darf}
      className="zahl" aria-label={feld}
      onBlur={(e) => { const n = Number(e.target.value); if (n !== r[feld]) aendern({ [feld]: n }); }} />
  );
  return (
    <tr>
      <td>{r.kategorie ?? <i className="mu">alle übrigen</i>}</td>
      <td>{zahl('zeitraum_tage')}</td>
      <td>{zahl('gut_ab')}</td>
      <td>{zahl('mittel_ab')}</td>
      <td><div className="typen">
        {TYPEN.map(([t, l]) => (
          <label key={t} className="schalter"><input type="checkbox" checked={r.typen.includes(t)} disabled={!darf}
            onChange={(e) => {
              const typen = e.target.checked ? [...r.typen, t] : r.typen.filter((x) => x !== t);
              if (typen.length) aendern({ typen });
            }} /> {l}</label>
        ))}
      </div></td>
      <td><input type="checkbox" checked={r.nur_erledigte} disabled={!darf} aria-label="nur erledigte" onChange={(e) => aendern({ nur_erledigte: e.target.checked })} /></td>
      <td>{darf && <button className="btn klein" title="Regel löschen" onClick={() => void tun(() => api('DELETE', `/betreuung/regeln/${r.id}`))}>✕</button>}</td>
    </tr>
  );
}
