import { useCallback, useEffect, useState } from 'react';
import { api, ApiFehler, Mandant, MeineBuchung, MeineSignatur } from './api';
import './meine.css';

const fehlertext = (e: unknown) => (e instanceof ApiFehler ? e.message : 'Aktion fehlgeschlagen');
const TAGE: [string, string][] = [['1', 'Montag'], ['2', 'Dienstag'], ['3', 'Mittwoch'], ['4', 'Donnerstag'], ['5', 'Freitag'], ['6', 'Samstag'], ['7', 'Sonntag']];
const DAUERN = [15, 20, 30, 45, 60, 90, 120];

/**
 * Meine Einstellungen (für jeden Benutzer, je Mandant): eigene Buchungsseite für Kunden und E-Mail-Signatur,
 * auf Wunsch mit Knopf „Termin vereinbaren“, der zur Buchungsseite führt.
 */
export function MeineEinstellungen({ mandant, melden }: { mandant: Mandant; melden: (s: string) => void }) {
  const [reiter, setReiter] = useState<'buchung' | 'signatur'>('buchung');
  return (
    <section className="meine">
      <h1>Meine Einstellungen</h1>
      <p className="mu">Gilt für dich im Mandanten {mandant.kurz} ({mandant.name}). Wer für mehrere Gesellschaften arbeitet, stellt jede oben rechts über den Mandanten ein.</p>
      <div className="knopfzeile" role="tablist">
        <button role="tab" aria-selected={reiter === 'buchung'} className={reiter === 'buchung' ? 'btn pri' : 'btn'} onClick={() => setReiter('buchung')}>Terminbuchung</button>
        <button role="tab" aria-selected={reiter === 'signatur'} className={reiter === 'signatur' ? 'btn pri' : 'btn'} onClick={() => setReiter('signatur')}>E-Mail-Signatur</button>
      </div>
      {reiter === 'buchung' ? <Buchung key={mandant.id} mandant={mandant} melden={melden} /> : <SignaturForm key={mandant.id} mandant={mandant} melden={melden} />}
    </section>
  );
}

function Buchung({ mandant, melden }: { mandant: Mandant; melden: (s: string) => void }) {
  const [v, setV] = useState<MeineBuchung | null>(null);
  const laden = useCallback(async () => {
    try { setV(await api<MeineBuchung>('GET', `/ich/buchung?mandant=${mandant.id}`)); } catch (e) { melden(fehlertext(e)); }
  }, [mandant.id, melden]);
  useEffect(() => { void laden(); }, [laden]);
  if (!v) return <p className="leer">Lädt …</p>;
  const setzen = (p: Partial<MeineBuchung>) => setV({ ...v, ...p });
  const zeiten = v.arbeitszeiten;
  const block = (tag: string, i: number, j: 0 | 1, wert: string) => {
    const neu = { ...zeiten, [tag]: (zeiten[tag] ?? []).map((b, k) => (k === i ? (j === 0 ? [wert, b[1]] : [b[0], wert]) as [string, string] : b)) };
    setzen({ arbeitszeiten: neu });
  };
  async function speichern() {
    try {
      const { adresse: _a, gespeichert: _g, kommende_buchungen: _k, ...rest } = v!;
      const r = await api<MeineBuchung>('PUT', `/ich/buchung?mandant=${mandant.id}`, rest);
      setV({ ...v!, ...r }); melden('Buchungsseite gespeichert');
    } catch (e) { melden(fehlertext(e)); }
  }
  return (
    <div className="karte">
      <p className="mu">Kunden wählen auf deiner Seite eine freie Zeit. Frei ist, was in deinen Arbeitszeiten liegt und in Uplift nicht schon belegt ist
        (Termine und Telefonate aus allen Mandanten). Die Buchung steht sofort als Kundentermin in deinem Tagebuch, bei bekannter E-Mail-Adresse
        gleich an Person und Firma.</p>
      <label className="check"><input type="checkbox" checked={v.aktiv} onChange={(e) => setzen({ aktiv: e.target.checked })} /> Buchungsseite eingeschaltet</label>
      <div className="felder">
        <label>Adresse
          <span className="adresse"><small className="mu">…/buchen/</small><input value={v.kennung} onChange={(e) => setzen({ kennung: e.target.value.toLowerCase() })} /></span>
        </label>
        <label>Überschrift<input value={v.titel} maxLength={100} onChange={(e) => setzen({ titel: e.target.value })} /></label>
        <label>Ort<input value={v.ort ?? ''} placeholder="z. B. Telefon oder Microsoft Teams" maxLength={200} onChange={(e) => setzen({ ort: e.target.value })} /></label>
      </div>
      <label className="breit">Einleitung<textarea rows={2} value={v.einleitung ?? ''} maxLength={1000} onChange={(e) => setzen({ einleitung: e.target.value })} /></label>
      <h3>Dauer</h3>
      <div className="chips">
        {DAUERN.map((d) => (
          <label key={d} className="chip"><input type="checkbox" checked={v.dauern.includes(d)}
            onChange={(e) => setzen({ dauern: e.target.checked ? [...v.dauern, d].sort((x, y) => x - y) : v.dauern.filter((x) => x !== d) })} /> {d} Min.</label>
        ))}
      </div>
      <h3>Arbeitszeiten</h3>
      <table className="arbeitszeiten"><tbody>
        {TAGE.map(([t, name]) => (
          <tr key={t}>
            <th><label className="check"><input type="checkbox" checked={!!zeiten[t]?.length}
              onChange={(e) => { const n = { ...zeiten }; if (e.target.checked) n[t] = [['09:00', '17:00']]; else delete n[t]; setzen({ arbeitszeiten: n }); }} /> {name}</label></th>
            <td>
              {(zeiten[t] ?? []).map((b, i) => (
                <span key={i} className="block">
                  <input type="time" value={b[0]} onChange={(e) => block(t, i, 0, e.target.value)} /> –
                  <input type="time" value={b[1]} onChange={(e) => block(t, i, 1, e.target.value)} />
                  <button className="link" title="Block entfernen" onClick={() => setzen({ arbeitszeiten: { ...zeiten, [t]: zeiten[t].filter((_, k) => k !== i) } })}>✕</button>
                </span>
              ))}
              {!!zeiten[t]?.length && zeiten[t].length < 4 && (
                <button className="link" onClick={() => setzen({ arbeitszeiten: { ...zeiten, [t]: [...zeiten[t], ['14:00', '17:00']] } })}>+ Block</button>
              )}
            </td>
          </tr>
        ))}
      </tbody></table>
      <div className="felder eng">
        <label>Startzeiten alle
          <select value={v.raster_min} onChange={(e) => setzen({ raster_min: Number(e.target.value) })}>
            {[10, 15, 20, 30, 60].map((n) => <option key={n} value={n}>{n} Minuten</option>)}
          </select></label>
        <label>Puffer vor/nach Terminen (Min.)<input type="number" min={0} max={120} value={v.puffer_min} onChange={(e) => setzen({ puffer_min: Number(e.target.value) })} /></label>
        <label>Frühestens in … Stunden<input type="number" min={0} max={720} value={v.vorlauf_std} onChange={(e) => setzen({ vorlauf_std: Number(e.target.value) })} /></label>
        <label>Höchstens … Tage im Voraus<input type="number" min={1} max={180} value={v.tage_voraus} onChange={(e) => setzen({ tage_voraus: Number(e.target.value) })} /></label>
        <label>Online-Termine je Tag (leer = ohne Grenze)<input type="number" min={1} max={20} value={v.max_pro_tag ?? ''}
          onChange={(e) => setzen({ max_pro_tag: e.target.value ? Number(e.target.value) : null })} /></label>
      </div>
      <div className="knopfzeile">
        <button className="btn pri" onClick={() => void speichern()}>Speichern</button>
        {v.gespeichert && v.aktiv && <>
          <a className="btn" href={v.adresse} target="_blank" rel="noopener noreferrer">Seite ansehen ↗</a>
          <button className="btn" onClick={() => void navigator.clipboard.writeText(v.adresse).then(() => melden('Link kopiert'))}>Link kopieren</button>
        </>}
        {v.kommende_buchungen > 0 && <span className="mu">{v.kommende_buchungen} kommende Online-Buchungen</span>}
      </div>
    </div>
  );
}

const SIG_FELDER: [keyof MeineSignatur, string][] = [
  ['name', 'Name'], ['position', 'Position'], ['firma', 'Firma'], ['telefon', 'Telefon'], ['mobil', 'Mobil'], ['email', 'E-Mail'], ['web', 'Website'],
];

function SignaturForm({ mandant, melden }: { mandant: Mandant; melden: (s: string) => void }) {
  const [v, setV] = useState<MeineSignatur | null>(null);
  const laden = useCallback(async () => {
    try { setV(await api<MeineSignatur>('GET', `/ich/signatur?mandant=${mandant.id}`)); } catch (e) { melden(fehlertext(e)); }
  }, [mandant.id, melden]);
  useEffect(() => { void laden(); }, [laden]);
  if (!v) return <p className="leer">Lädt …</p>;
  const setzen = (p: Partial<MeineSignatur>) => setV({ ...v, ...p });
  async function speichern() {
    try { setV(await api<MeineSignatur>('PUT', `/ich/signatur?mandant=${mandant.id}`, v)); melden('Signatur gespeichert'); } catch (e) { melden(fehlertext(e)); }
  }
  /** Als formatierten Text kopieren: In Outlook unter Einstellungen › Signaturen einfügen, Formatierung und Knopf bleiben erhalten. */
  async function kopieren() {
    try {
      await navigator.clipboard.write([new ClipboardItem({
        'text/html': new Blob([v!.html], { type: 'text/html' }), 'text/plain': new Blob([v!.text], { type: 'text/plain' }),
      })]);
      melden('Signatur kopiert – in Outlook unter Signaturen einfügen');
    } catch { await navigator.clipboard.writeText(v!.text); melden('Als Text kopiert'); }
  }
  function herunterladen() {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([`<!DOCTYPE html><html><head><meta charset="utf-8"></head><body>${v!.html}</body></html>`], { type: 'text/html' }));
    a.download = `Signatur ${mandant.kurz}.htm`; a.click(); URL.revokeObjectURL(a.href);
  }
  return (
    <div className="karte signatur">
      <div>
        <label className="breit">Gruß<input value={v.gruss ?? ''} onChange={(e) => setzen({ gruss: e.target.value })} /></label>
        <div className="felder eng">
          {SIG_FELDER.map(([k, l]) => <label key={k}>{l}<input value={(v[k] as string | null) ?? ''} onChange={(e) => setzen({ [k]: e.target.value })} /></label>)}
          <label>Farbe<input type="color" value={v.farbe ?? '#1d2bd8'} onChange={(e) => setzen({ farbe: e.target.value })} /></label>
        </div>
        <label className="breit">Adresse<textarea rows={2} value={v.adresse ?? ''} onChange={(e) => setzen({ adresse: e.target.value })} /></label>
        <label className="breit">Zusatz (klein, z. B. Pflichtangaben)<textarea rows={2} value={v.zusatz ?? ''} onChange={(e) => setzen({ zusatz: e.target.value })} /></label>
        <label className="check"><input type="checkbox" checked={v.mit_buchung} onChange={(e) => setzen({ mit_buchung: e.target.checked })} /> Knopf zur Terminbuchung einfügen</label>
        {v.mit_buchung && <label className="breit">Text auf dem Knopf<input value={v.buchung_text} maxLength={60} onChange={(e) => setzen({ buchung_text: e.target.value })} /></label>}
        {v.mit_buchung && !v.buchung_aktiv && <p className="hinweis">Deine Buchungsseite ist noch ausgeschaltet. Schalte sie unter „Terminbuchung“ ein, dann erscheint der Knopf.</p>}
        <div className="knopfzeile"><button className="btn pri" onClick={() => void speichern()}>Speichern</button></div>
      </div>
      <div>
        <h3>Vorschau</h3>
        {/* Das HTML baut der Server aus maskierten Eingaben (signaturHtml). */}
        <div className="vorschau" dangerouslySetInnerHTML={{ __html: v.html }} />
        <div className="knopfzeile">
          <button className="btn" onClick={() => void kopieren()}>Signatur kopieren</button>
          <button className="btn" onClick={herunterladen}>Als HTML-Datei</button>
        </div>
        <p className="mu klein">Outlook: Einstellungen › E-Mail › Signaturen › Neue Signatur › einfügen (Strg+V). Erst speichern, dann kopieren.</p>
      </div>
    </div>
  );
}
