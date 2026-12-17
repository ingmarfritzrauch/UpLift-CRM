import { FormEvent, useEffect, useState } from 'react';
import { api, ApiFehler, exportieren, FirmaZeile, Mandant } from './api';
import { BetreuungFilter, betreuungParameter, Smiley } from './Betreuung';

export function Firmenliste({ mandant, onOeffnen }: { mandant: Mandant; onOeffnen: (id: string) => void }) {
  const [zeilen, setZeilen] = useState<FirmaZeile[] | null>(null);
  const [filter, setFilter] = useState('');
  const [fehler, setFehler] = useState<string | null>(null);
  const [betreuung, setBetreuung] = useState('');
  const [meine, setMeine] = useState(false);
  const [kategorie, setKategorie] = useState('');
  const [kategorien, setKategorien] = useState<string[]>([]);
  useEffect(() => { setKategorie(''); }, [mandant.id]);

  useEffect(() => {
    const t = window.setTimeout(async () => {
      const p = new URLSearchParams({
        mandant: mandant.id, ...(filter.trim() ? { suche: filter } : {}), ...(kategorie ? { kategorie } : {}), ...betreuungParameter(betreuung, meine),
      });
      try {
        const z = await api<FirmaZeile[]>('GET', `/firmen?${p}`);
        setZeilen(z);
        if (!kategorie) setKategorien((alt) => [...new Set([...alt, ...z.map((f) => f.kategorie?.trim()).filter((k): k is string => !!k)])].sort());
        setFehler(null);
      } catch (e) {
        setFehler(e instanceof Error ? e.message : 'Laden fehlgeschlagen');
      }
    }, filter ? 200 : 0);
    return () => window.clearTimeout(t);
  }, [mandant.id, filter, betreuung, meine, kategorie]);

  return (
    <section>
      <div className="kopfzeile">
        <div>
          <h1>Firmen</h1>
          <p className="mu">{mandant.name} · Rolle: {mandant.rolle}</p>
        </div>
        <div className="aktionen">
          <input type="search" className="filter" placeholder="Liste filtern" value={filter}
            onChange={(e) => setFilter(e.target.value)} aria-label="Liste filtern" />
          <select className="filter" value={kategorie} onChange={(e) => setKategorie(e.target.value)} aria-label="Kategorie" title="Nach Kategorie filtern">
            <option value="">Kategorie: alle</option>
            {kategorien.map((k) => <option key={k}>{k}</option>)}
          </select>
          <BetreuungFilter status={betreuung} meine={meine} onStatus={setBetreuung} onMeine={setMeine} meineText="Nur Firmen, bei denen ich Betreuer bin" />
        {mandant.exportieren && (
          <button className="btn" title="Alle Firmen dieses Mandanten als CSV für Excel"
            onClick={() => exportieren('firmen', mandant.id, `Firmen ${mandant.kurz}.csv`).catch((e) => setFehler(e instanceof ApiFehler ? e.message : 'Export fehlgeschlagen'))}>
            ⇩ Exportieren</button>
        )}
        </div>
      </div>
      {fehler && <p className="fehler">{fehler}</p>}
      {zeilen && !zeilen.length && <p className="leer">{betreuung || meine || kategorie ? 'Keine Firmen für diese Auswahl.' : 'Keine Firmen.'}</p>}
      {zeilen && zeilen.length > 0 && (
        <div className="karte liste">
          <table>
            <thead><tr><th className="smiley-sp" title="Betreuung"></th><th>Name</th><th>Kategorie</th><th>Ort</th><th>Telefon</th><th>Betreuer</th><th></th></tr></thead>
            <tbody>
              {zeilen.map((f) => (
                <tr key={f.id} onClick={() => onOeffnen(f.id)} tabIndex={0}
                  onKeyDown={(e) => e.key === 'Enter' && onOeffnen(f.id)}>
                  <td className="smiley-sp"><Smiley b={f.betreuung} /></td>
                  <td><b>{f.name}</b></td>
                  <td>{f.kategorie}</td>
                  <td>{[f.plz, f.ort].filter(Boolean).join(' ')}{f.land ? ` (${f.land})` : ''}</td>
                  <td>{f.telefon}</td>
                  <td>{f.betreuer}</td>
                  <td>{f.freigegeben && <span className="mk" style={{ '--c': f.mandant_farbe } as React.CSSProperties}
                    title="Von einem anderen Mandanten freigegeben">von {f.mandant_kurz}</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

export function NeueFirma({ mandant, onAbbrechen, onAngelegt }: {
  mandant: Mandant; onAbbrechen: () => void; onAngelegt: (id: string) => void;
}) {
  const [fehler, setFehler] = useState<string | null>(null);

  async function absenden(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const werte = Object.fromEntries(new FormData(e.currentTarget));
    try {
      const r = await api<{ id: string }>('POST', '/firmen', { ...werte, mandant_id: mandant.id });
      onAngelegt(r.id);
    } catch (err) {
      setFehler(err instanceof ApiFehler ? err.message : 'Speichern fehlgeschlagen');
    }
  }

  return (
    <div className="dialog-hg" onMouseDown={(e) => e.target === e.currentTarget && onAbbrechen()}>
      <form className="dialog" onSubmit={absenden}>
        <h2>Neue Firma in {mandant.kurz}</h2>
        <label>Name *<input name="name" required autoFocus /></label>
        <label>Kategorie<input name="kategorie" placeholder="z. B. Kunde Handel" /></label>
        <label>Straße<input name="strasse" /></label>
        <div className="zwei">
          <label>PLZ<input name="plz" /></label>
          <label>Ort<input name="ort" /></label>
        </div>
        <div className="zwei">
          <label>Land<input name="land" maxLength={2} placeholder="DE" /></label>
          <label>Telefon<input name="telefon" /></label>
        </div>
        <label>E-Mail<input name="email" type="email" /></label>
        {fehler && <p className="fehler">{fehler}</p>}
        <footer>
          <button type="button" className="btn" onClick={onAbbrechen}>Abbrechen</button>
          <button className="btn pri">Anlegen</button>
        </footer>
      </form>
    </div>
  );
}
