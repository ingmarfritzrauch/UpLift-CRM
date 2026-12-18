import { useCallback, useEffect, useState } from 'react';
import { api, ApiFehler, Lizenz, Mandant } from './api';

type Einstellung = { ordner_id: number | null; ordner_pfad: string | null; artikel_feld: string | null; standard_lizenz: string | null };
type Lauf = {
  id: string; status: 'laeuft' | 'fertig' | 'fehler' | 'abgebrochen'; ordner_pfad: string | null; gesamt: number | null; geprueft: number;
  neu: number; aktualisiert: number; unveraendert: number; uebersprungen: number; fehler: number; bytes: number; meldungen: string[];
  gestartet_am: string; beendet_am: string | null; gestartet_von_name: string | null;
};
type Ansicht = { server_bereit: boolean; adresse: string | null; einstellung: Einstellung; laeufe: Lauf[]; medien_aus_pixxio: number };
type Ordner = { id: number; name: string; path: string; quantityWithSubdirectories?: number };
type Probe = {
  anzahl: number | null; ungefaehr: boolean; vorschlag: string | null; geprueft: number; artikel_gefunden: number; ohne_lizenz: number;
  felder: { name: string; beispiel: string; gefuellt: number }[];
  beispiele: { pixxio_id: number; ordner: string | null; titel: string; datei_name: string; artikelnummern: string[]; schlagwoerter: string[];
    lizenzen: string[]; schon_da: boolean }[];
};

const fehlertext = (e: unknown) => (e instanceof ApiFehler ? e.message : 'Aktion fehlgeschlagen');
const zeit = (s: string | null) => (s ? new Date(s).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' }) : '–');
const mb = (b: number) => (b >= 1024 ** 3 ? `${(b / 1024 ** 3).toFixed(1)} GB` : `${Math.round(b / 1024 ** 2)} MB`);
const STATUS = { laeuft: 'läuft', fertig: 'fertig', fehler: 'Fehler', abgebrochen: 'abgebrochen' } as const;

/**
 * Einstellungen → pixx.io: Medien aus pixx.io nach Studio übernehmen. Ordner und Artikelnummer-Feld wählen, Probelauf ansehen,
 * Übernahme im Hintergrund starten. Mehrfach ausführbar, legt nichts doppelt an.
 */
export function Pixxio({ mandant, lizenzen, melden }: { mandant: Mandant; lizenzen: Lizenz[]; melden: (s: string) => void }) {
  const [v, setV] = useState<Ansicht | null>(null);
  const [w, setW] = useState<Einstellung>({ ordner_id: null, ordner_pfad: null, artikel_feld: null, standard_lizenz: null });
  const [ordner, setOrdner] = useState<Ordner[] | null>(null);
  const [probe, setProbe] = useState<Probe | null>(null);
  const [beschaeftigt, setBeschaeftigt] = useState(false);
  const basis = `/mandanten/${mandant.id}/pixxio`;

  const laden = useCallback(async (mitForm = false) => {
    try {
      const a = await api<Ansicht>('GET', basis);
      setV(a);
      if (mitForm) setW(a.einstellung);
    } catch (e) { melden(fehlertext(e)); }
  }, [basis, melden]);
  useEffect(() => { void laden(true); }, [laden]);
  useEffect(() => {
    if (!v?.server_bereit || ordner) return;
    api<Ordner[]>('GET', `${basis}/ordner`).then(setOrdner).catch((e) => { setOrdner([]); melden(fehlertext(e)); });
  }, [v?.server_bereit, ordner, basis, melden]);

  const laeuft = v?.laeufe[0]?.status === 'laeuft';
  useEffect(() => {
    if (!laeuft) return;
    const t = setInterval(() => { void laden(); }, 2000);
    return () => clearInterval(t);
  }, [laeuft, laden]);

  if (!v) return <p className="leer">Lädt …</p>;

  async function tun<T>(fn: () => Promise<T>, ok?: string) {
    setBeschaeftigt(true);
    try { const r = await fn(); if (ok) melden(ok); return r; } catch (f) { melden(fehlertext(f)); return null; } finally { setBeschaeftigt(false); }
  }
  const speichern = () => tun(async () => setV(await api<Ansicht>('PUT', basis, w)), 'Gespeichert');
  const probelauf = () => tun(async () => {
    const p = await api<Probe>('POST', `${basis}/probelauf`, w);
    setProbe(p);
    if (p.vorschlag && !w.artikel_feld) {
      setW((x) => ({ ...x, artikel_feld: p.vorschlag }));
      melden(`Artikelnummer aus dem Feld „${p.vorschlag}“ vorgeschlagen`);
    }
  });
  const starten = () => tun(async () => {
    await api<Ansicht>('PUT', basis, w);
    await api<Lauf>('POST', `${basis}/uebernehmen`);
    await laden();
  }, 'Übernahme gestartet');

  const l = v.laeufe[0];
  const eigene = lizenzen.filter((x) => x.mandant_id === mandant.id);

  return (<>
    <p className="mu" style={{ marginTop: 0 }}>Holt Bilder, Videos und PDFs aus pixx.io als <b>Originaldateien</b> nach Studio, mit Titel, Beschreibung,
      Urheber, Schlagwörtern, Artikelnummer und Lizenzfreigaben. Ein weiterer Lauf legt nichts doppelt an, sondern zieht nur Änderungen nach.
      {v.medien_aus_pixxio > 0 && <> Schon übernommen: <b>{v.medien_aus_pixxio}</b> Medien.</>}</p>
    {!v.server_bereit ? (
      <div className="karte warn">Auf dem Server fehlt noch der Zugang zu pixx.io (PIXXIO_URL und PIXXIO_API_KEY). Den API-Schlüssel legt ein
        pixx.io-Admin unter Einstellungen → Verwaltung → API an; die IT trägt ihn auf dem Server ein. Bitte nicht per Mail oder Chat schicken.</div>
    ) : <div className="mu klein">Verbunden mit {v.adresse}</div>}

    <h2 className="kh">Was übernommen wird</h2>
    <div className="felder">
      <label>Ordner in pixx.io (mit Unterordnern)
        <select value={w.ordner_id ?? ''} disabled={!v.server_bereit || laeuft} onChange={(x) => {
          const o = ordner?.find((y) => String(y.id) === x.target.value);
          setW({ ...w, ordner_id: o ? o.id : null, ordner_pfad: o ? o.path : null });
        }}>
          <option value="">Ganzer Mediaspace</option>
          {w.ordner_id != null && !ordner?.some((o) => o.id === w.ordner_id) && <option value={w.ordner_id}>{w.ordner_pfad ?? w.ordner_id}</option>}
          {(ordner ?? []).map((o) => <option key={o.id} value={o.id}>{o.path}{o.quantityWithSubdirectories != null ? ` (${o.quantityWithSubdirectories})` : ''}</option>)}
        </select></label>
      <label>Artikelnummer steht im Feld
        <input list="pixxio-felder" value={w.artikel_feld ?? ''} placeholder="z. B. Artikelnummer" disabled={laeuft}
          onChange={(x) => setW({ ...w, artikel_feld: x.target.value || null })} />
        <datalist id="pixxio-felder">{(probe?.felder ?? []).map((f) => <option key={f.name} value={f.name} />)}</datalist></label>
      <label>Lizenz für Dateien ohne Lizenzfreigabe
        <select value={w.standard_lizenz ?? ''} disabled={laeuft} onChange={(x) => setW({ ...w, standard_lizenz: x.target.value || null })}>
          <option value="">keine (Datei ist in Uplift gesperrt)</option>
          {eigene.map((x) => <option key={x.id} value={x.id}>{x.bezeichnung}{x.gueltig_bis ? ` (bis ${x.gueltig_bis})` : ''}</option>)}
        </select></label>
    </div>
    <div className="chips" style={{ marginTop: 8 }}>
      <button className="btn" disabled={beschaeftigt || laeuft} onClick={() => void speichern()}>Speichern</button>
      <button className="btn" disabled={beschaeftigt || !v.server_bereit} onClick={() => void probelauf()}>{beschaeftigt ? 'Prüft …' : 'Probelauf'}</button>
      <button className="btn pri" disabled={beschaeftigt || !v.server_bereit || laeuft} onClick={() => {
        if (!window.confirm(`Jetzt ${w.ordner_pfad ? `den Ordner ${w.ordner_pfad}` : 'den ganzen Mediaspace'} nach Studio (${mandant.kurz}) übernehmen?`)) return;
        void starten();
      }}>Übernahme starten</button>
    </div>

    {probe && (
      <div className="karte" style={{ marginTop: 12 }}>
        <b>Probelauf:</b> {probe.anzahl == null ? 'unbekannt viele' : `${probe.ungefaehr ? 'mindestens ' : ''}${probe.anzahl}`} Dateien.
        {' '}Von den ersten {probe.geprueft} haben {probe.artikel_gefunden} eine Artikelnummer, {probe.ohne_lizenz} keine Lizenzfreigabe.
        {probe.felder.length > 0 && (
          <div className="mu klein" style={{ marginTop: 6 }}>Metadatenfelder: {probe.felder.map((f) => (
            <button key={f.name} className="chip klein" title={f.beispiel ? `z. B. ${f.beispiel}` : 'leer'}
              onClick={() => setW({ ...w, artikel_feld: f.name })}>{f.name}{f.beispiel ? `: ${f.beispiel}` : ''}</button>
          ))} <span>(antippen = als Artikelnummer verwenden, dann Probelauf wiederholen)</span></div>
        )}
        <div className="tabellenrahmen" style={{ marginTop: 8 }}><table className="karten">
          <thead><tr><th>Datei</th><th>Titel</th><th>Artikel</th><th>Schlagwörter</th><th>Lizenz</th><th /></tr></thead>
          <tbody>{probe.beispiele.map((b) => (
            <tr key={b.pixxio_id}>
              <td>{b.datei_name}<div className="mu">{b.ordner}</div></td><td>{b.titel}</td><td>{b.artikelnummern.join(', ') || '–'}</td>
              <td>{b.schlagwoerter.slice(0, 6).join(', ') || '–'}</td><td>{b.lizenzen.join(', ') || (w.standard_lizenz ? 'Standardlizenz' : 'keine')}</td>
              <td>{b.schon_da ? 'schon da' : ''}</td>
            </tr>
          ))}</tbody>
        </table></div>
      </div>
    )}

    {l && (<>
      <h2 className="kh">Letzte Übernahme</h2>
      <div className={`karte${l.status === 'fehler' ? ' warn' : ''}`}>
        <b>{STATUS[l.status]}</b> · {l.ordner_pfad ?? 'ganzer Mediaspace'} · gestartet {zeit(l.gestartet_am)} {l.gestartet_von_name ?? ''}
        {l.beendet_am && <> · beendet {zeit(l.beendet_am)}</>}
        {l.gesamt != null && l.gesamt > 0 && (
          <div className="balken" style={{ marginTop: 6, height: 8, background: 'var(--ln)', borderRadius: 4 }}>
            <div style={{ width: `${Math.min(100, Math.round((l.geprueft / l.gesamt) * 100))}%`, height: '100%', background: 'var(--ac)', borderRadius: 4 }} />
          </div>
        )}
        <div className="mu klein" style={{ marginTop: 6 }}>
          {l.geprueft}{l.gesamt != null ? ` von ${l.gesamt}` : ''} geprüft · {l.neu} neu · {l.aktualisiert} aktualisiert · {l.unveraendert} unverändert ·
          {' '}{l.uebersprungen} übersprungen · {l.fehler} Fehler · {mb(l.bytes)} geladen</div>
        {laeuft && (
          <button className="btn klein" style={{ marginTop: 6 }} disabled={beschaeftigt}
            onClick={() => tun(async () => setV(await api<Ansicht>('POST', `${basis}/abbrechen`)), 'Wird abgebrochen')}>Abbrechen</button>
        )}
        {l.meldungen.length > 0 && (
          <details style={{ marginTop: 6 }}><summary className="klein">{l.meldungen.length} Meldungen</summary>
            <ul className="mu klein">{l.meldungen.map((x, i) => <li key={i}>{x}</li>)}</ul></details>
        )}
      </div>
      {v.laeufe.length > 1 && (
        <p className="mu klein">Frühere Läufe: {v.laeufe.slice(1).map((x) => `${zeit(x.gestartet_am)} ${STATUS[x.status]} (${x.neu} neu, ${x.aktualisiert} aktualisiert)`).join(' · ')}</p>
      )}
    </>)}
  </>);
}
