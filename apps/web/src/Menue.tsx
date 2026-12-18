import { useCallback, useEffect, useState } from 'react';
import { api, ApiFehler, Mandant, MenueVerwaltung, Rolle } from './api';

const fehlertext = (e: unknown) => (e instanceof ApiFehler ? e.message : 'Aktion fehlgeschlagen');

export const BEREICH_LABEL: Record<string, string> = {
  dashboard: 'Dashboard', firma: 'Firma', kontakt: 'Kontakt', tagebuch: 'Tagebuch', verkauf: 'Verkauf', projekt: 'Projekt',
  belege: 'Belege', budget: 'Budget', studio: 'Marketing › Studio', verkostungen: 'Marketing › Verkostungen', anfragen: 'Anfragen', auswahl: 'Auswahl', einstellungen: 'Einstellungen',
};
const RECHT_LABEL: Record<string, string> = { exportieren: 'Daten exportieren' };
const SPAETER = ['kontakt', 'verkauf', 'anfragen', 'auswahl'];
const ROLLEN: [Rolle, string][] = [['leser', 'Leser'], ['vertrieb', 'Vertrieb'], ['mandantenleiter', 'Mandantenleiter'], ['administrator', 'Administrator']];
const immerSichtbar = (r: Rolle, b: string) => b === 'einstellungen' && (r === 'mandantenleiter' || r === 'administrator');

/**
 * Menüpunkte je Mandant: welche Bereiche jede Rolle sieht, und Ausnahmen für einzelne Benutzer.
 * Ausgeblendete Bereiche sperrt auch der Server. Einstellungen bleiben für Mandantenleiter und Administratoren immer sichtbar;
 * Leser und Vertrieb sehen sie nur, wenn ihre Rolle (oder eine Ausnahme) sie freischaltet.
 */
export function Menue({ mandant, melden, onGeaendert }: { mandant: Mandant; melden: (s: string) => void; onGeaendert: () => void }) {
  const [v, setV] = useState<MenueVerwaltung | null>(null);
  const [wer, setWer] = useState('');
  const laden = useCallback(async () => {
    try { setV(await api<MenueVerwaltung>('GET', `/mandanten/${mandant.id}/menue`)); } catch (e) { melden(fehlertext(e)); }
  }, [mandant.id, melden]);
  useEffect(() => { void laden(); }, [laden]);
  if (!v) return <p className="leer">Lädt …</p>;

  async function rolleSetzen(r: Rolle, b: string, sichtbar: boolean) {
    const aus = sichtbar ? v!.rollen[r].filter((x) => x !== b) : [...v!.rollen[r], b];
    try {
      await api('PUT', `/mandanten/${mandant.id}/menue/rollen/${r}`, { aus });
      await laden(); onGeaendert();
    } catch (e) { melden(fehlertext(e)); }
  }
  async function ausnahmeSetzen(u: MenueVerwaltung['benutzer'][number], b: string, wert: '' | 'an' | 'aus') {
    const an = u.an.filter((x) => x !== b), aus = u.aus.filter((x) => x !== b);
    if (wert === 'an') an.push(b);
    if (wert === 'aus') aus.push(b);
    try {
      await api('PUT', `/mandanten/${mandant.id}/menue/benutzer/${u.id}`, { an, aus });
      await laden(); onGeaendert();
    } catch (e) { melden(fehlertext(e)); }
  }

  async function rechtRolle(r: Rolle, recht: string, erlaubt: boolean) {
    try {
      await api('PUT', `/mandanten/${mandant.id}/rechte/rollen/${r}`, { [recht]: erlaubt });
      await laden(); onGeaendert();
    } catch (e) { melden(fehlertext(e)); }
  }
  async function rechtBenutzer(u: MenueVerwaltung['benutzer'][number], recht: string, wert: '' | 'an' | 'aus') {
    try {
      await api('PUT', `/mandanten/${mandant.id}/rechte/benutzer/${u.id}`, { [recht]: wert === '' ? null : wert === 'an' });
      await laden(); onGeaendert();
    } catch (e) { melden(fehlertext(e)); }
  }

  const u = v.benutzer.find((x) => x.id === wer) ?? null;
  const mitAusnahmen = v.benutzer.filter((x) => x.an.length || x.aus.length || Object.keys(x.rechte).length);
  return (<>
    <p className="mu" style={{ marginTop: 0 }}>Damit niemand überfordert wird: Legen Sie für {mandant.name} fest, welche Menüpunkte jede Rolle sieht.
      Für einzelne Benutzer können Sie Ausnahmen machen. Ausgeblendete Bereiche sind auch über die Schnittstelle gesperrt.
      Was Benutzer mit Daten dürfen, regelt weiter die Rolle. Darunter legen Sie fest, wer Daten exportieren darf.
      „Einstellungen“ sehen Mandantenleiter und Administratoren immer; Leser und Vertrieb nur, wenn Sie es hier freischalten.</p>

    <h2 className="kh">Menüpunkte je Rolle</h2>
    <div className="tabellenrahmen">
      <table className="menue-tabelle">
        <thead><tr><th>Bereich</th>{ROLLEN.map(([r, l]) => <th key={r} className="mitte">{l}</th>)}</tr></thead>
        <tbody>
          {v.bereiche.map((b) => (
            <tr key={b}>
              <td>{BEREICH_LABEL[b] ?? b}{SPAETER.includes(b) && <span className="mu klein"> (kommt später)</span>}</td>
              {ROLLEN.map(([r, l]) => (
                <td key={r} className="mitte">
                  <input type="checkbox" aria-label={`${BEREICH_LABEL[b]} für ${l}`} disabled={immerSichtbar(r, b)}
                    checked={immerSichtbar(r, b) || !v.rollen[r].includes(b)} onChange={(e) => void rolleSetzen(r, b, e.target.checked)} />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>

    <h2 className="kh">Rechte je Rolle</h2>
    <div className="tabellenrahmen">
      <table className="menue-tabelle">
        <thead><tr><th>Recht</th>{ROLLEN.map(([r, l]) => <th key={r} className="mitte">{l}</th>)}</tr></thead>
        <tbody>
          {Object.entries(RECHT_LABEL).map(([recht, label]) => (
            <tr key={recht}>
              <td>{label}</td>
              {ROLLEN.map(([r, l]) => (
                <td key={r} className="mitte">
                  <input type="checkbox" aria-label={`${label} für ${l}`} checked={!!v.rechte[r]?.[recht]}
                    onChange={(e) => void rechtRolle(r, recht, e.target.checked)} />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
    <p className="mu klein">Exportieren heißt: Listen als CSV-Datei herunterladen (z. B. Firmen, Projekte). Ohne dieses Recht sieht man den Knopf nicht, und der Server lehnt den Export ab.</p>

    <h2 className="kh">Ausnahmen je Benutzer</h2>
    <div className="felder eng">
      <label>Benutzer<select value={wer} onChange={(e) => setWer(e.target.value)}>
        <option value="">Benutzer wählen …</option>
        {v.benutzer.map((x) => <option key={x.id} value={x.id}>{x.name} ({ROLLEN.find(([r]) => r === x.rolle)?.[1]})</option>)}
      </select></label>
    </div>
    {u && (
      <div className="tabellenrahmen">
        <table className="menue-tabelle">
          <thead><tr><th>Bereich</th><th>Laut Rolle</th><th>Für {u.name}</th><th>Ergebnis</th></tr></thead>
          <tbody>
            {v.bereiche.map((b) => {
              const rolle = immerSichtbar(u.rolle, b) || !v.rollen[u.rolle].includes(b);
              const wert = u.an.includes(b) ? 'an' : u.aus.includes(b) ? 'aus' : '';
              const ergebnis = immerSichtbar(u.rolle, b) || (wert === 'an' ? true : wert === 'aus' ? false : rolle);
              return (
                <tr key={b}>
                  <td>{BEREICH_LABEL[b] ?? b}</td>
                  <td className="mu">{rolle ? 'sichtbar' : 'ausgeblendet'}</td>
                  <td>
                    <select value={wert} disabled={immerSichtbar(u.rolle, b)} aria-label={`${BEREICH_LABEL[b]} für ${u.name}`}
                      onChange={(e) => void ausnahmeSetzen(u, b, e.target.value as '' | 'an' | 'aus')}>
                      <option value="">wie Rolle</option><option value="an">freischalten</option><option value="aus">ausblenden</option>
                    </select>
                  </td>
                  <td><span className={`chip ${ergebnis ? 'ok' : 'aus'}`}>{ergebnis ? 'sichtbar' : 'ausgeblendet'}</span></td>
                </tr>
              );
            })}
            {Object.entries(RECHT_LABEL).map(([recht, label]) => {
              const rolle = !!v.rechte[u.rolle]?.[recht];
              const wert = u.rechte[recht] === true ? 'an' : u.rechte[recht] === false ? 'aus' : '';
              const ergebnis = wert === 'an' ? true : wert === 'aus' ? false : rolle;
              return (
                <tr key={recht} className="recht">
                  <td>{label}</td>
                  <td className="mu">{rolle ? 'erlaubt' : 'nicht erlaubt'}</td>
                  <td>
                    <select value={wert} aria-label={`${label} für ${u.name}`} onChange={(e) => void rechtBenutzer(u, recht, e.target.value as '' | 'an' | 'aus')}>
                      <option value="">wie Rolle</option><option value="an">erlauben</option><option value="aus">sperren</option>
                    </select>
                  </td>
                  <td><span className={`chip ${ergebnis ? 'ok' : 'aus'}`}>{ergebnis ? 'erlaubt' : 'gesperrt'}</span></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    )}
    {mitAusnahmen.length > 0 && (<>
      <p className="mu klein">Benutzer mit Ausnahmen:</p>
      <div className="chips">
        {mitAusnahmen.map((x) => (
          <button key={x.id} className="btn klein" onClick={() => setWer(x.id)}>
            {x.name}: {[...x.an.map((b) => `+${BEREICH_LABEL[b]}`), ...x.aus.map((b) => `−${BEREICH_LABEL[b]}`),
              ...Object.entries(x.rechte).map(([r, e]) => `${e ? '+' : '−'}${RECHT_LABEL[r] ?? r}`)].join(', ')}
          </button>
        ))}
      </div>
    </>)}
  </>);
}
