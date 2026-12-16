import { useCallback, useEffect, useState } from 'react';
import { api, ApiFehler, BudgetSeite, eur, eur2, Mandant } from './api';
import { Kennzahl, Kostenbalken, KostenLegende } from './Kostenbalken';

const fehlertext = (e: unknown) => (e instanceof ApiFehler ? e.message : 'Aktion fehlgeschlagen');

/**
 * Budget-Seite je Mandant: alle Projekte mit Budget oder Kosten, Summen, Hinweise
 * (über Budget, Freigaben, fehlende Belege), Ist-Kosten je Monat und je Kostenart. Alle Beträge netto.
 */
export function Budget({ mandant, melden, onProjekt, onBelege }: {
  mandant: Mandant; melden: (s: string) => void; onProjekt: (id: string) => void; onBelege: (reiter: 'offen' | 'fehlt') => void;
}) {
  const [f, setF] = useState({ jahr: '', projekte: 'laufend', projektart: '' });
  const [d, setD] = useState<BudgetSeite | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const [grenzeBearbeiten, setGrenzeBearbeiten] = useState(false);

  const laden = useCallback(async () => {
    const q = new URLSearchParams({ mandant: mandant.id, projekte: f.projekte, ...(f.jahr ? { jahr: f.jahr } : {}),
      ...(f.projektart ? { projektart: f.projektart } : {}) });
    try { setD(await api<BudgetSeite>('GET', `/budget?${q}`)); setFehler(null); } catch (e) { setFehler(fehlertext(e)); }
  }, [mandant.id, f]);
  useEffect(() => { void laden(); }, [laden]);

  async function grenzeSpeichern(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const grenze = new FormData(e.currentTarget).get('grenze');
    try {
      await api('PUT', `/mandanten/${mandant.id}/freigabegrenze`, { grenze });
      setGrenzeBearbeiten(false);
      melden('Freigabegrenze gespeichert');
      await laden();
    } catch (err) { melden(fehlertext(err)); }
  }

  const s = d?.summe;
  const rest = s ? s.budget - s.prognose : 0;
  const prozent = (v: number) => (s?.budget ? `${Math.round((v / s.budget) * 100)} % des Budgets` : '');

  return (
    <section>
      <div className="kopfzeile">
        <div>
          <h1>Budget</h1>
          <p className="mu">Alle Projekte von {mandant.kurz} mit Budget oder Kosten. Alle Beträge netto ohne Mehrwertsteuer.
            Prognose = Ist-Kosten + offene Aufträge + geplante Kosten.</p>
        </div>
      </div>
      {fehler && <p className="fehler">{fehler}</p>}

      <div className="filterzeile">
        <label>Jahr <select value={f.jahr} onChange={(e) => setF({ ...f, jahr: e.target.value })}>
          <option value="">alle</option>{(d?.jahre ?? []).map((j) => <option key={j}>{j}</option>)}</select></label>
        <label>Projekte <select value={f.projekte} onChange={(e) => setF({ ...f, projekte: e.target.value })}>
          <option value="laufend">laufende (ohne abgeschlossene)</option><option value="alle">alle</option></select></label>
        <label>Projektart <select value={f.projektart} onChange={(e) => setF({ ...f, projektart: e.target.value })}>
          <option value="">alle</option>{(d?.projektarten ?? []).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></label>
        <span className="mu klein">{d ? `${d.projekte.length} Projekt${d.projekte.length === 1 ? '' : 'e'}` : ''}</span>
        <span style={{ flex: 1 }} />
        {d && (grenzeBearbeiten ? (
          <form className="grenze" onSubmit={grenzeSpeichern}>
            <label>Freigabegrenze netto (EUR) <input name="grenze" type="number" min="0" step="50" defaultValue={Number(d.freigabegrenze)} autoFocus /></label>
            <button className="btn klein pri">Speichern</button>
            <button type="button" className="btn klein" onClick={() => setGrenzeBearbeiten(false)}>Abbrechen</button>
          </form>
        ) : (
          <span className="klein mu">Aufträge über <b>{eur(d.freigabegrenze)}</b> gibt die Projektleitung frei
            {d.rechte.grenze_aendern && <> · <button className="lnk" onClick={() => setGrenzeBearbeiten(true)}>ändern</button></>}</span>
        ))}
      </div>

      {!d ? <p className="leer">Lädt …</p> : (<>
        <div className="karte">
        <div className="kennzahlen" style={{ marginTop: 0 }}>
          <Kennzahl label="Budget gesamt" wert={eur(s!.budget)}
            sub={s!.ohne_budget ? `${s!.ohne_budget} Projekt${s!.ohne_budget === 1 ? '' : 'e'} ohne Budget` : 'alle Projekte mit Budget'} />
          <Kennzahl label="Ist-Kosten" wert={eur(s!.ist)} sub={prozent(s!.ist) || 'Rechnungen'} />
          <Kennzahl label="Offene Aufträge" wert={eur(s!.offen)} sub="freigegeben, noch nicht abgerechnet" />
          <Kennzahl label="Geplant" wert={eur(s!.geplant)} sub="geplante Kosten" />
          <Kennzahl label="Prognose" wert={eur(s!.prognose)} warn={!!s!.budget && s!.prognose > s!.budget} sub={prozent(s!.prognose) || 'Ist + Aufträge + Planung'} />
          <Kennzahl label={rest < 0 ? 'Voraussichtlich überschritten' : 'Voraussichtlich frei'} wert={s!.budget ? eur(Math.abs(rest)) : '–'}
            warn={!!s!.budget && rest < 0} gut={!!s!.budget && rest >= 0} sub="Budget − Prognose" />
        </div>
        {s!.budget > 0 && (<>
          <Kostenbalken budget={s!.budget} ist={s!.ist} offen={s!.offen} geplant={s!.geplant} />
          <KostenLegende />
        </>)}
        <div className="chips" style={{ marginTop: 10 }}>
          {s!.ueber_budget ? <span className="chip warn">▲ {s!.ueber_budget} Projekt{s!.ueber_budget === 1 ? '' : 'e'} über Budget</span>
            : <span className="chip">✓ kein Projekt über Budget</span>}
          {s!.beantragt > 0 && <span className="chip wartet">{s!.beantragt} Auftr{s!.beantragt === 1 ? 'ag wartet' : 'äge warten'} auf Freigabe</span>}
          <button className={`chip knopf${s!.belege_fehlen ? ' warn' : ''}`} onClick={() => onBelege('fehlt')}>
            {s!.belege_fehlen} fehlende{s!.belege_fehlen === 1 ? 'r' : ''} Beleg{s!.belege_fehlen === 1 ? '' : 'e'}</button>
          <button className="chip knopf" onClick={() => onBelege('offen')}>{s!.belege_offen} Beleg{s!.belege_offen === 1 ? '' : 'e'} im Eingang</button>
        </div>
        </div>

        <div className="karte">
          <h2 className="kh" style={{ marginTop: 0 }}>Projekte</h2>
          {!d.projekte.length ? <p className="leer">Keine Projekte mit Budget oder Kosten für diese Auswahl.</p> : (
            <div className="tabellenrahmen"><table className="karten">
              <thead><tr><th>Projekt</th><th>Verantwortlich</th><th className="rechts">Budget</th><th className="rechts">Ist</th><th className="rechts">Aufträge</th>
                <th className="rechts">Geplant</th><th className="rechts">Prognose</th><th style={{ minWidth: 140 }}>Verteilung</th><th className="rechts">Frei / über</th></tr></thead>
              <tbody>{d.projekte.map((p) => {
                const frei = p.frei == null ? null : Number(p.frei);
                return (
                  <tr key={p.id} className="klickbar" onClick={() => onProjekt(p.id)} tabIndex={0} onKeyDown={(e) => e.key === 'Enter' && onProjekt(p.id)}>
                    <td className="kt"><b>{p.name}</b><div className="mu klein">{[p.projektart, p.phase].filter(Boolean).join(' · ')}
                      {p.auftraege_beantragt > 0 && <> · <span className="wartet-text">{p.auftraege_beantragt} wartet auf Freigabe</span></>}</div></td>
                    <td className="kw" data-l="Verantwortlich">{p.verantwortlich ?? '–'}</td>
                    <td className="rechts" data-l="Budget">{p.budget == null ? <span className="mu">–</span> : eur(p.budget)}</td>
                    <td className="rechts" data-l="Ist">{eur(p.ist)}</td><td className="rechts" data-l="Aufträge">{eur(p.offen)}</td><td className="rechts" data-l="Geplant">{eur(p.geplant)}</td>
                    <td className="rechts" data-l="Prognose"><b>{eur(p.prognose)}</b></td>
                    <td className="kb"><Kostenbalken klein budget={p.budget} ist={p.ist} offen={p.offen} geplant={p.geplant} /></td>
                    <td className={`rechts${frei != null && frei < 0 ? ' warn' : ''}`} data-l="Frei / über">
                      {frei == null ? <span className="mu">kein Budget</span> : frei < 0 ? <b>▲ {eur(-frei)} über</b> : <b className="gut-text">{eur(frei)} frei</b>}
                      {frei != null && Number(p.budget) > 0 && <div className="mu klein">{Math.round((Number(p.prognose) / Number(p.budget)) * 100)} %</div>}
                    </td>
                  </tr>);
              })}</tbody>
              <tfoot><tr><td className="kt"><b>Summe</b></td><td /><td className="rechts" data-l="Budget"><b>{eur(s!.budget)}</b></td><td className="rechts" data-l="Ist"><b>{eur(s!.ist)}</b></td>
                <td className="rechts" data-l="Aufträge"><b>{eur(s!.offen)}</b></td><td className="rechts" data-l="Geplant"><b>{eur(s!.geplant)}</b></td><td className="rechts" data-l="Prognose"><b>{eur(s!.prognose)}</b></td><td />
                <td className={`rechts${rest < 0 ? ' warn' : ''}`} data-l="Frei / über"><b>{s!.budget ? (rest < 0 ? `▲ ${eur(-rest)} über` : `${eur(rest)} frei`) : ''}</b></td></tr></tfoot>
            </table></div>
          )}
        </div>

        <div className="budgetraster">
          <div className="karte">
            <h2 className="kh" style={{ marginTop: 0 }}>Ist-Kosten je Monat</h2>
            <Monate monate={d.monate} />
          </div>
          <div className="karte">
            <h2 className="kh" style={{ marginTop: 0 }}>Ist-Kosten nach Kostenart</h2>
            <Kostenarten liste={d.kostenarten} />
          </div>
        </div>
      </>)}
    </section>
  );
}

/** Schritt für die y-Achse: 1, 2, 2,5 oder 5 mal Zehnerpotenz. */
function schritt(max: number) {
  const q = max / 3, e = Math.pow(10, Math.floor(Math.log10(q || 1))), n = q / e;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * e;
}

/** Säulendiagramm: Ist-Kosten (Rechnungen, netto) je Monat; eine Reihe, Wert am höchsten Monat, Details beim Überfahren. */
function Monate({ monate }: { monate: BudgetSeite['monate'] }) {
  const [hover, setHover] = useState<number | null>(null);
  const werte = monate.map((m) => Number(m.betrag));
  const max = Math.max(1, ...werte) * 1.12;
  const W = 640, H = 210, links = 64, unten = 26, oben = 16, bw = (W - links - 8) / Math.max(1, monate.length);
  const y = (v: number) => oben + (H - oben - unten) * (1 - v / max);
  const st = schritt(max);
  const ticks = Array.from({ length: Math.floor(max / st) + 1 }, (_, i) => i * st);
  const hoechster = werte.indexOf(Math.max(...werte));
  const name = (m: string) => new Date(m + '-15').toLocaleDateString('de-DE', { month: 'short' }).replace('.', '');
  const summe = werte.reduce((a, b) => a + b, 0);
  if (!summe) return <p className="leer">Noch keine Rechnungen in diesem Zeitraum.</p>;
  const h = hover == null ? null : monate[hover];
  return (
    <div className="monate">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Ist-Kosten netto je Monat, zusammen ${eur(summe)}`}>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={links} x2={W - 8} y1={y(t)} y2={y(t)} className="gitter" />
            <text x={links - 6} y={y(t) + 4} textAnchor="end" className="achse">{eur(t)}</text>
          </g>
        ))}
        {monate.map((m, i) => {
          const v = werte[i], x = links + i * bw + 4, w = bw - 8, top = y(v), hh = H - unten - top, r = Math.min(4, w / 2, hh);
          return (
            <g key={m.monat} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)} className={hover === i ? 'an' : ''}>
              <rect x={x - 3} y={oben} width={w + 6} height={H - unten - oben} fill="transparent" />
              {v > 0 && <path className="saeule" d={`M${x} ${H - unten}V${top + r}q0 -${r} ${r} -${r}H${x + w - r}q${r} 0 ${r} ${r}V${H - unten}Z`} />}
              {i === hoechster && v > 0 && <text x={x + w / 2} y={top - 5} textAnchor="middle" className="wert">{eur(v)}</text>}
              <text x={x + w / 2} y={H - 8} textAnchor="middle" className="achse">
                {name(m.monat)}{i === 0 || m.monat.endsWith('-01') ? ` ${m.monat.slice(2, 4)}` : ''}</text>
            </g>
          );
        })}
      </svg>
      <p className="mu klein monatsinfo" aria-live="polite">
        {h ? `${name(h.monat)} ${h.monat.slice(0, 4)}: ${eur2(h.betrag)} netto · ${h.rechnungen} Rechnung${h.rechnungen === 1 ? '' : 'en'}`
          : `Zusammen ${eur(summe)} netto. Für Details über eine Säule fahren.`}
      </p>
      <details className="tabelle-ansicht"><summary className="klein">Als Tabelle</summary>
        <table><thead><tr><th>Monat</th><th className="rechts">Ist netto</th><th className="rechts">Rechnungen</th></tr></thead>
          <tbody>{monate.map((m) => <tr key={m.monat}><td>{m.monat}</td><td className="rechts">{eur2(m.betrag)}</td><td className="rechts">{m.rechnungen}</td></tr>)}</tbody></table>
      </details>
    </div>
  );
}

function Kostenarten({ liste }: { liste: BudgetSeite['kostenarten'] }) {
  if (!liste.length) return <p className="leer">Noch keine Rechnungen.</p>;
  const max = Math.max(1, ...liste.map((k) => Number(k.betrag)));
  const summe = liste.reduce((a, k) => a + Number(k.betrag), 0);
  return (
    <div className="kostenarten">
      {liste.map((k) => (
        <div key={k.kostenart} className="kostenart" title={`${k.kostenart}: ${eur2(k.betrag)} netto (${Math.round((Number(k.betrag) / summe) * 100)} %), ${k.rechnungen} Rechnung${k.rechnungen === 1 ? '' : 'en'}`}>
          <span>{k.kostenart}</span>
          <div><i style={{ width: `${(Number(k.betrag) / max) * 100}%` }} /></div>
          <b>{eur(k.betrag)}</b>
        </div>
      ))}
    </div>
  );
}
