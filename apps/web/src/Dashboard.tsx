import { FormEvent, useCallback, useEffect, useState } from 'react';
import { api, ApiFehler, Benutzer, eur, Mandant, MarketingBudget, MarketingUebersicht, Projekt } from './api';
import { Kennzahl, Kostenbalken, KostenLegende } from './Kostenbalken';

const fehlertext = (e: unknown) => (e instanceof ApiFehler ? e.message : 'Aktion fehlgeschlagen');

/**
 * Dashboard mit den Marketing-Budgets eines Jahres: vergeben, ausgegeben (Ist + offene Aufträge
 * aller zugeordneten Projekte) und verfügbar. Mandantenleiter vergeben und ändern Budgets hier.
 */
export function Dashboard({ mandant, melden, onProjekt }: {
  mandant: Mandant; melden: (s: string) => void; onProjekt: (id: string) => void;
}) {
  const [jahr, setJahr] = useState(new Date().getFullYear());
  const [d, setD] = useState<MarketingUebersicht | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const [offen, setOffen] = useState<string | null>(null);
  const [dialog, setDialog] = useState<MarketingBudget | 'neu' | null>(null);

  const laden = useCallback(async () => {
    try { setD(await api<MarketingUebersicht>('GET', `/marketing?mandant=${mandant.id}&jahr=${jahr}`)); setFehler(null); } catch (e) { setFehler(fehlertext(e)); }
  }, [mandant.id, jahr]);
  useEffect(() => { void laden(); }, [laden]);

  const s = d?.summe;
  const ueber = !!s && s.verfuegbar < 0;
  const jahre = d ? [...new Set([...d.jahre, jahr + 1])].sort((a, b) => b - a) : [jahr];

  return (
    <section>
      <div className="kopfzeile">
        <div><h1>Dashboard</h1><p className="mu">{mandant.name}</p></div>
      </div>

      <div className="karte">
        <div className="kopfzeile">
          <div>
            <h2>Marketing-Budgets</h2>
            <p className="mu hinweis">Ausgaben = Ist-Kosten aus Rechnungen + offene freigegebene Aufträge aller zugeordneten Projekte.</p>
          </div>
          <div className="aktionen">
            <select className="filter" value={jahr} onChange={(e) => setJahr(Number(e.target.value))} aria-label="Jahr">
              {jahre.map((j) => <option key={j} value={j}>{j}</option>)}
            </select>
            {d?.rechte.vergeben && <button className="btn pri" onClick={() => setDialog('neu')}>+ Budget vergeben</button>}
          </div>
        </div>
        {fehler && <p className="fehler">{fehler}</p>}
        {s && (
          <div className="kennzahlen">
            <Kennzahl label="Budget vergeben" wert={eur(s.budget)} sub={`${d!.budgets.length} Budget${d!.budgets.length === 1 ? '' : 's'}`} />
            <Kennzahl label="Ist-Kosten" wert={eur(s.ist)} sub="aus Rechnungen" />
            <Kennzahl label="Offene Aufträge" wert={eur(s.offen)} sub="freigegeben, noch nicht abgerechnet" />
            <Kennzahl label="Gesamtausgaben" wert={eur(s.ausgaben)} sub={s.budget ? `${Math.round((s.ausgaben / s.budget) * 100)} % des Budgets` : undefined} />
            <Kennzahl label={ueber ? 'Überschritten' : 'Verfügbar'} wert={eur(Math.abs(s.verfuegbar))} warn={ueber} gut={!ueber && s.budget > 0}
              sub={s.geplant ? `dazu ${eur(s.geplant)} geplant` : 'Budget − Gesamtausgaben'} />
          </div>
        )}
        {d && !d.budgets.length && (
          <p className="leer">Für {jahr} sind noch keine Marketing-Budgets vergeben.{d.rechte.vergeben ? ' Über „Budget vergeben“ anlegen.' : ''}</p>
        )}
        {d && d.budgets.length > 0 && (<>
          <KostenLegende />
          <div className="tabellenrahmen"><table className="budgets karten">
            <thead><tr><th>Budget</th><th className="rechts">Vergeben</th><th className="rechts">An Projekte verteilt</th>
              <th className="rechts">Ist</th><th className="rechts">Offene Aufträge</th><th className="rechts">Gesamtausgaben</th>
              <th className="rechts">Verfügbar</th><th style={{ minWidth: 160 }}>Verbrauch</th></tr></thead>
            <tbody>
              {d.budgets.map((b) => {
                const v = Number(b.verfuegbar);
                return [
                  <tr key={b.id} className="klickbar" onClick={() => setOffen(offen === b.id ? null : b.id)} tabIndex={0}
                    onKeyDown={(e) => e.key === 'Enter' && setOffen(offen === b.id ? null : b.id)} aria-expanded={offen === b.id}>
                    <td className="kt"><b>{offen === b.id ? '▾' : '▸'} {b.name}</b>
                      <div className="mu klein">{b.projekte} Projekt{b.projekte === 1 ? '' : 'e'}{b.verantwortlich ? ` · ${b.verantwortlich}` : ''}</div></td>
                    <td className="rechts" data-l="Vergeben">{eur(b.budget)}</td>
                    <td className="rechts" data-l="Verteilt">{eur(b.projektbudgets)}</td>
                    <td className="rechts" data-l="Ist">{eur(b.ist)}</td>
                    <td className="rechts" data-l="Offen">{eur(b.offen)}</td>
                    <td className="rechts" data-l="Ausgaben"><b>{eur(b.ausgaben)}</b></td>
                    <td className={`rechts${v < 0 ? ' warn' : ''}`} data-l="Verfügbar">{v < 0 && <span aria-hidden="true">▲ </span>}{eur(v)}</td>
                    <td className="kb"><Kostenbalken klein budget={b.budget} ist={b.ist} offen={b.offen} geplant={b.geplant} /></td>
                  </tr>,
                  offen === b.id && (
                    <tr key={b.id + '-p'} className="unterzeile"><td colSpan={8} className="kt">
                      <BudgetProjekte budget={b} mandant={mandant} onProjekt={onProjekt}
                        onBearbeiten={d.rechte.vergeben ? () => setDialog(b) : undefined} />
                    </td></tr>
                  ),
                ];
              })}
            </tbody>
          </table></div>
        </>)}
        {d && d.ohne_budget.projekte > 0 && (
          <p className="mu hinweis">{d.ohne_budget.projekte} laufende Projekte mit {eur(d.ohne_budget.ausgaben)} Ausgaben sind keinem Marketing-Budget zugeordnet.</p>
        )}
      </div>

      {dialog && <BudgetDialog mandant={mandant} jahr={jahr} budget={dialog === 'neu' ? null : dialog}
        onAbbrechen={() => setDialog(null)}
        onFertig={(msg) => { setDialog(null); melden(msg); void laden(); }} />}
    </section>
  );
}

function BudgetProjekte({ budget, mandant, onProjekt, onBearbeiten }: {
  budget: MarketingBudget; mandant: Mandant; onProjekt: (id: string) => void; onBearbeiten?: () => void;
}) {
  const [p, setP] = useState<Projekt[] | null>(null);
  useEffect(() => {
    api<Projekt[]>('GET', `/projekte?mandant=${mandant.id}&marketing_budget=${budget.id}`).then(setP).catch(() => setP([]));
  }, [mandant.id, budget.id]);
  return (
    <div className="budgetprojekte">
      {budget.notiz && <p className="notiz">{budget.notiz}</p>}
      {!p ? <p className="leer">Lädt …</p> : !p.length ? <p className="leer">Noch keine Projekte zugeordnet. Im Projekt unter „Bearbeiten“ das Marketing-Budget wählen.</p> : (
        <ul>
          {p.map((x) => (
            <li key={x.id}>
              <button className="lnk" onClick={() => onProjekt(x.id)}>{x.name}</button>
              <span className="mu klein">{x.projektart ?? ''}</span>
              <span className="rechts">{eur(Number(x.ist) + Number(x.offen))} von {eur(x.budget)}</span>
              <Kostenbalken klein budget={x.budget} ist={x.ist} offen={x.offen} geplant={x.geplant} />
            </li>
          ))}
        </ul>
      )}
      {onBearbeiten && <button className="btn klein" onClick={onBearbeiten}>Budget bearbeiten</button>}
    </div>
  );
}

function BudgetDialog({ mandant, jahr, budget, onAbbrechen, onFertig }: {
  mandant: Mandant; jahr: number; budget: MarketingBudget | null; onAbbrechen: () => void; onFertig: (msg: string) => void;
}) {
  const [fehler, setFehler] = useState<string | null>(null);
  const [benutzer, setBenutzer] = useState<Benutzer[]>([]);
  useEffect(() => { api<Benutzer[]>('GET', '/benutzer').then(setBenutzer).catch(() => undefined); }, []);

  async function absenden(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const w = Object.fromEntries([...new FormData(e.currentTarget)].map(([k, v]) => [k, v === '' ? null : v]));
    try {
      if (budget) await api('PATCH', `/marketing-budgets/${budget.id}`, w);
      else await api('POST', '/marketing-budgets', { ...w, mandant_id: mandant.id });
      onFertig(budget ? 'Budget geändert' : 'Budget vergeben');
    } catch (err) { setFehler(fehlertext(err)); }
  }
  async function loeschen() {
    if (!budget || !confirm(`Budget „${budget.name}“ löschen? Zugeordnete Projekte bleiben erhalten.`)) return;
    try { await api('DELETE', `/marketing-budgets/${budget.id}`); onFertig('Budget gelöscht'); } catch (err) { setFehler(fehlertext(err)); }
  }

  return (
    <div className="dialog-hg" onMouseDown={(e) => e.target === e.currentTarget && onAbbrechen()}>
      <form className="dialog" onSubmit={absenden}>
        <h2>{budget ? 'Marketing-Budget bearbeiten' : `Marketing-Budget vergeben (${mandant.kurz})`}</h2>
        <label>Bezeichnung *<input name="name" required autoFocus defaultValue={budget?.name} placeholder="z. B. Messen, Online-Werbung" /></label>
        <div className="zwei">
          <label>Jahr *<input name="jahr" type="number" min="2000" max="2100" required defaultValue={budget?.jahr ?? jahr} /></label>
          <label>Betrag (EUR) *<input name="betrag" type="number" min="0" step="100" required inputMode="decimal" defaultValue={budget ? Number(budget.budget) : ''} /></label>
        </div>
        <label>Verantwortlich<select name="verantwortlich_id" defaultValue={budget?.verantwortlich_id ?? ''}>
          <option value="">–</option>{benutzer.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></label>
        <label>Notiz<textarea name="notiz" rows={2} defaultValue={budget?.notiz ?? ''} /></label>
        {fehler && <p className="fehler">{fehler}</p>}
        <footer>
          {budget && <button type="button" className="btn gefahr" onClick={loeschen} style={{ marginRight: 'auto' }}>Löschen</button>}
          <button type="button" className="btn" onClick={onAbbrechen}>Abbrechen</button>
          <button className="btn pri">{budget ? 'Speichern' : 'Vergeben'}</button>
        </footer>
      </form>
    </div>
  );
}
