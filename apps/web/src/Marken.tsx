import { useCallback, useEffect, useState } from 'react';
import { api, ApiFehler, Marke, MARKEN_LISTEN, MarkenArt, MarkenWerte, TERMINARTEN } from './api';

export type MarkenAnzeige = { terminarten: string[]; projektarten: string[]; gespeichert: boolean };

const fehlertext = (e: unknown) => (e instanceof ApiFehler ? e.message : 'Aktion fehlgeschlagen');

/** Markenlisten eines Mandanten (Herstellermarke, R&S Eigenmarke, Kundenmarke). */
export function useMarken(mandantId: string | undefined) {
  const [marken, setMarken] = useState<Marke[]>([]);
  const [darfAendern, setDarfAendern] = useState(false);
  const [anzeige, setAnzeige] = useState<MarkenAnzeige>({ terminarten: ['verkostung'], projektarten: [], gespeichert: false });
  const laden = useCallback(async () => {
    if (!mandantId) return;
    try {
      const r = await api<{ darf_aendern: boolean; marken: Marke[]; anzeige: MarkenAnzeige }>('GET', `/marken?mandant=${mandantId}`);
      setMarken(r.marken); setDarfAendern(r.darf_aendern); setAnzeige(r.anzeige);
    } catch { setMarken([]); }
  }, [mandantId]);
  useEffect(() => { void laden(); }, [laden]);
  return { marken, darfAendern, anzeige, laden };
}

/**
 * Drei Auswahlfelder für Formulare (FormData: herstellermarke_id, eigenmarke_id, kundenmarke_id).
 * Ausgeblendete Marken stehen nur zur Wahl, wenn sie schon gewählt sind.
 */
export function MarkenFelder({ marken, werte, mitDl }: { marken: Marke[]; werte?: Partial<MarkenWerte>; mitDl?: boolean }) {
  return (<>
    {MARKEN_LISTEN.map(([art, feld, label]) => {
      const gewaehlt = (werte?.[feld] as string | null | undefined) ?? '';
      const auswahl = marken.filter((k) => k.art === art && (k.aktiv || k.id === gewaehlt));
      const select = (
        <select name={feld} defaultValue={gewaehlt} key={`${feld}-${gewaehlt}-${auswahl.length}`}>
          <option value="">–</option>
          {auswahl.map((k) => <option key={k.id} value={k.id}>{k.name}</option>)}
        </select>
      );
      return mitDl
        ? <div key={feld}><dt>{label}</dt><dd>{select}</dd></div>
        : <label key={feld}>{label}{select}</label>;
    })}
  </>);
}

/** Anzeige der gewählten Marken als Zeilen einer Feldliste. */
export function markenZeilen(w: Partial<MarkenWerte>): [string, string | null | undefined][] {
  return [['Herstellermarke', w.herstellermarke], ['R&S Eigenmarke', w.eigenmarke], ['Kundenmarke', w.kundenmarke]];
}

/** Einstellungen → Marken: die drei Listen pflegen. */
export function MarkenVerwaltung({ mandantId, kurz, melden }: { mandantId: string; kurz: string; melden: (s: string) => void }) {
  const { marken, darfAendern, anzeige, laden } = useMarken(mandantId);
  const [neu, setNeu] = useState<Record<MarkenArt, string>>({ hersteller: '', eigenmarke: '', kunde: '' });
  const [projektarten, setProjektarten] = useState<{ id: string; name: string }[]>([]);
  useEffect(() => {
    api<{ projektarten: { id: string; name: string }[] }>('GET', '/projektarten').then((r) => setProjektarten(r.projektarten)).catch(() => undefined);
  }, []);
  const umschalten = (liste: string[], wert: string, an: boolean) => (an ? [...new Set([...liste, wert])] : liste.filter((x) => x !== wert));
  const anzeigeSetzen = (neuA: Partial<MarkenAnzeige>) => void tun(
    () => api('PUT', `/mandanten/${mandantId}/marken-anzeige`, { terminarten: anzeige.terminarten, projektarten: anzeige.projektarten, ...neuA }),
    'Gespeichert');
  async function tun(f: () => Promise<unknown>, ok: string) {
    try { await f(); melden(ok); await laden(); } catch (e) { melden(fehlertext(e)); }
  }
  return (<>
    <p className="mu" style={{ marginTop: 0 }}>Drei Listen für {kurz}: Sie füllen die Felder Herstellermarke, R&amp;S Eigenmarke und Kundenmarke
      bei den unten gewählten Terminarten und Projektarten (später auch in Produkten). Ausgeblendete Marken bleiben an bestehenden Einträgen stehen, sind aber nicht mehr
      wählbar.{!darfAendern && ' Pflegen dürfen Mandantenleiter und Administratoren.'}</p>
    <section className="karte">
      <h2 className="kh" style={{ marginTop: 0 }}>Wo die Markenfelder erscheinen</h2>
      <div className="markenanzeige">
        <div><b>Terminarten</b>
          {TERMINARTEN.map(([k, l]) => (
            <label className="haken" key={k}><input type="checkbox" disabled={!darfAendern} checked={anzeige.terminarten.includes(k)}
              onChange={(e) => anzeigeSetzen({ terminarten: umschalten(anzeige.terminarten, k, e.target.checked) })} /> {l}</label>))}
        </div>
        <div><b>Projektarten</b>
          {projektarten.map((a) => (
            <label className="haken" key={a.id}><input type="checkbox" disabled={!darfAendern} checked={anzeige.projektarten.includes(a.id)}
              onChange={(e) => anzeigeSetzen({ projektarten: umschalten(anzeige.projektarten, a.id, e.target.checked) })} /> {a.name}</label>))}
        </div>
      </div>
    </section>
    <div className="markenlisten" style={{ marginTop: 12 }}>
      {MARKEN_LISTEN.map(([art, , label]) => (
        <section className="karte" key={art}>
          <h2 className="kh" style={{ marginTop: 0 }}>{label}</h2>
          <ul className="markenliste">
            {marken.filter((k) => k.art === art).map((k) => (
              <li key={k.id} className={k.aktiv ? '' : 'mu'}>
                <span>{k.name}{!k.aktiv && ' (ausgeblendet)'}{k.verwendet > 0 && <small className="mu"> · {k.verwendet}×</small>}</span>
                {darfAendern && <span className="aktionen">
                  <button className="btn klein" onClick={() => {
                    const n = window.prompt('Neuer Name', k.name);
                    if (n && n.trim() && n.trim() !== k.name) void tun(() => api('PATCH', `/marken/${k.id}`, { name: n.trim() }), 'Umbenannt');
                  }}>Umbenennen</button>
                  <button className="btn klein" onClick={() => void tun(() => api('PATCH', `/marken/${k.id}`, { aktiv: !k.aktiv }), k.aktiv ? 'Ausgeblendet' : 'Wieder wählbar')}>
                    {k.aktiv ? 'Ausblenden' : 'Einblenden'}</button>
                  <button className="btn klein gefahr" onClick={() => {
                    if (!window.confirm(`„${k.name}“ löschen?${k.verwendet ? ` Bei ${k.verwendet} Einträgen wird das Feld dann leer.` : ''}`)) return;
                    void tun(() => api('DELETE', `/marken/${k.id}`), 'Gelöscht');
                  }}>Löschen</button>
                </span>}
              </li>))}
            {!marken.some((k) => k.art === art) && <li className="mu">Noch keine Einträge.</li>}
          </ul>
          {darfAendern && (
            <form className="chips" onSubmit={(e) => {
              e.preventDefault();
              const name = neu[art].trim();
              if (!name) return;
              void tun(async () => { await api('POST', '/marken', { mandant_id: mandantId, art, name }); setNeu({ ...neu, [art]: '' }); }, 'Hinzugefügt');
            }}>
              <input value={neu[art]} onChange={(e) => setNeu({ ...neu, [art]: e.target.value })} placeholder="Neue Marke" aria-label={`Neue ${label}`} />
              <button className="btn" disabled={!neu[art].trim()}>Hinzufügen</button>
            </form>
          )}
        </section>
      ))}
    </div>
  </>);
}
