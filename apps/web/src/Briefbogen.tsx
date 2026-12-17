import { useCallback, useEffect, useState } from 'react';
import { api, ApiFehler, Mandant, testbenutzer } from './api';

const FELDER = [
  ['hr', 'Handelsregister (z. B. HRB Essen Nr. 5498)'], ['gf_titel', 'Bezeichnung (z. B. Geschäftsführerin)'], ['gf', 'Geschäftsführung (Namen)'],
  ['steuernr', 'Steuernummer'], ['ustid', 'USt-IdNr.'],
  ['bank', 'Bank 1'], ['bic', 'BIC Bank 1'], ['iban', 'IBAN Bank 1'], ['bank2', 'Bank 2'], ['bic2', 'BIC Bank 2'], ['iban2', 'IBAN Bank 2'],
] as const;
type Feld = (typeof FELDER)[number][0] | 'zusatz';
type Daten = Record<Feld, string | null>;
type Ansicht = { gesellschaft: string; gesellschaften: string[]; daten: Daten; siegel: { id: string; reihe: number; mime: string }[]; bearbeiten: boolean };

const fehlertext = (e: unknown) => (e instanceof ApiFehler ? e.message : 'Aktion fehlgeschlagen');
const kopf = () => ({ 'x-benutzer': testbenutzer() });

/** Siegel als Bild mit Anmeldung laden (die Adresse braucht den Benutzer im Kopf). */
function SiegelBild({ id }: { id: string }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let weg = false; let u: string | null = null;
    void fetch(`/api/briefbogen/siegel/${id}`, { headers: kopf() }).then(async (r) => {
      if (!r.ok || weg) return;
      u = URL.createObjectURL(await r.blob()); setUrl(u);
    });
    return () => { weg = true; if (u) URL.revokeObjectURL(u); };
  }, [id]);
  return url ? <img src={url} alt="Siegel" /> : <span className="mu">…</span>;
}

/**
 * Fußzeile für Briefe und Angebote je Mandant: Pflichtangaben, Bankverbindungen, freier Zusatz und Siegel.
 * Fakturieren mehrere Gesellschaften im Mandanten (Kundenkonto), hat jede eine eigene Fußzeile; „Standard“ gilt sonst.
 */
export function Briefbogen({ mandant, melden }: { mandant: Mandant; melden: (s: string) => void }) {
  const [ges, setGes] = useState('');
  const [v, setV] = useState<Ansicht | null>(null);
  const [w, setW] = useState<Daten | null>(null);

  const laden = useCallback(async () => {
    try {
      const a = await api<Ansicht>('GET', `/briefbogen?mandant=${mandant.id}&gesellschaft=${encodeURIComponent(ges)}`);
      setV(a); setW(a.daten);
    } catch (e) { melden(fehlertext(e)); }
  }, [mandant.id, ges, melden]);
  useEffect(() => { void laden(); }, [laden]);

  if (!v || !w) return <p className="leer">Lädt …</p>;
  const darf = v.bearbeiten;
  const geaendert = JSON.stringify(w) !== JSON.stringify(v.daten);

  async function speichern() {
    try {
      const a = await api<Ansicht>('PUT', '/briefbogen', { mandant_id: mandant.id, gesellschaft: ges, ...w });
      setV(a); setW(a.daten); melden('Fußzeile gespeichert');
    } catch (e) { melden(fehlertext(e)); }
  }
  async function hochladen(dateien: FileList | null) {
    for (const f of Array.from(dateien ?? [])) {
      const res = await fetch(`/api/briefbogen/${mandant.id}/siegel`, { method: 'POST', headers: { ...kopf(), 'content-type': f.type || 'application/octet-stream' }, body: f });
      const d = await res.json().catch(() => null);
      if (!res.ok) { melden(d?.message ?? `Fehler ${res.status}`); break; }
    }
    await laden();
  }
  async function entfernen(id: string) {
    try { await api('DELETE', `/briefbogen/siegel/${id}`); await laden(); } catch (e) { melden(fehlertext(e)); }
  }

  return (
    <div className="briefbogen">
      <p className="mu">Diese Angaben stehen als Fußzeile auf jedem Angebot (PDF) und jedem Brief von {mandant.name}.
        Die Siegel stehen rechts und werden alle gleich groß dargestellt, egal wie groß die hochgeladene Datei ist.</p>
      {v.gesellschaften.length > 0 && (
        <label className="ges">Fußzeile für
          <select value={ges} onChange={(e) => setGes(e.target.value)}>
            <option value="">Standard des Mandanten</option>
            {v.gesellschaften.map((g) => <option key={g} value={g}>Gesellschaft {g}</option>)}
          </select>
          <small className="mu">Ein Angebot nimmt die Fußzeile der Gesellschaft seines Kundenkontos, sonst den Standard.</small>
        </label>
      )}
      <div className="felder">
        {FELDER.map(([k, l]) => (
          <label key={k}>{l}<input value={w[k] ?? ''} maxLength={200} disabled={!darf} onChange={(e) => setW({ ...w, [k]: e.target.value })} /></label>
        ))}
        <label className="breit">Freier Text in der Fußzeile (mehrzeilig; ohne die Felder oben steht er mittig, z. B. zweisprachig)
          <textarea rows={3} maxLength={1000} value={w.zusatz ?? ''} disabled={!darf} onChange={(e) => setW({ ...w, zusatz: e.target.value })} /></label>
      </div>
      {darf && <div className="chips"><button className="btn pri" disabled={!geaendert} onClick={speichern}>Speichern</button>
        {geaendert && <button className="btn" onClick={() => setW(v.daten)}>Verwerfen</button>}</div>}

      <h3>Siegel und Zertifikate</h3>
      <div className="siegel">
        {v.siegel.map((s) => (
          <span key={s.id}><SiegelBild id={s.id} />
            {darf && <button className="x" onClick={() => entfernen(s.id)} aria-label="Siegel entfernen" title="Entfernen">×</button>}</span>
        ))}
        {!v.siegel.length && <span className="mu">Noch keine Siegel.</span>}
        {darf && <label className="btn klein">+ Siegel<input type="file" accept="image/png,image/jpeg,image/webp" multiple hidden
          onChange={(e) => { void hochladen(e.target.files); e.target.value = ''; }} /></label>}
      </div>
      <small className="mu">Die Siegel gelten für alle Gesellschaften des Mandanten. Im PDF werden PNG und JPEG gedruckt.</small>
    </div>
  );
}
