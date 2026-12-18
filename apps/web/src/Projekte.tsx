import { FormEvent, useCallback, useEffect, useState } from 'react';
import {
  api, exportieren, ApiFehler, AuftragStatus, Benutzer, belegAnsehen, belegHochladen, eur, eur2, FirmaZeile, Kosten, KostenTyp, Mandant,
  MarketingUebersicht, Projekt, Projektart, ProjektDetail, ProjektStatus, tag, Zahlweg, ZAHLWEGE,
} from './api';
import { MarkenFelder, useMarken } from './Marken';
import { ProjektAktivitaetenListe } from './Dateiablage';
import { Externe } from './Externe';
import { Kennzahl, Kostenbalken, KostenLegende } from './Kostenbalken';
import { StiftKnopf } from './Stift';
import { BetreuungFilter, betreuungParameter, Smiley } from './Betreuung';

const STATUS: Record<ProjektStatus, string> = { planung: 'Planung', laufend: 'Laufend', abgeschlossen: 'Abgeschlossen' };
const AUFTRAG_STATUS: Record<AuftragStatus, string> = {
  beantragt: 'wartet auf Freigabe', freigegeben: 'freigegeben', abgeschlossen: 'abgeschlossen', storniert: 'storniert', abgelehnt: 'abgelehnt',
};
/** Offen: freigegeben und noch nicht abgerechnet; abgeschlossen ohne Rechnung zählt mit dem Auftragswert. */
export const auftragOffen = (k: Kosten) =>
  k.status === 'freigegeben' || (k.status === 'abgeschlossen' && !Number(k.abgerechnet))
    ? Math.max(0, Number(k.betrag) - Number(k.abgerechnet ?? 0)) : 0;
const fehlertext = (e: unknown) => (e instanceof ApiFehler ? e.message : 'Aktion fehlgeschlagen');
const leerZuNull = (o: Record<string, FormDataEntryValue>) =>
  Object.fromEntries(Object.entries(o).map(([k, v]) => [k, typeof v === 'string' && v.trim() === '' ? null : v]));

type Stamm = { projektarten: Projektart[]; kostenarten: string[] };
function useStamm(mandant: Mandant) {
  const [stamm, setStamm] = useState<Stamm>({ projektarten: [], kostenarten: [] });
  const [benutzer, setBenutzer] = useState<Benutzer[]>([]);
  const [budgets, setBudgets] = useState<{ id: string; name: string; jahr: number }[]>([]);
  useEffect(() => {
    api<Stamm>('GET', '/projektarten').then(setStamm).catch(() => undefined);
    api<Benutzer[]>('GET', '/benutzer').then(setBenutzer).catch(() => undefined);
    const j = new Date().getFullYear();
    Promise.all([j - 1, j, j + 1].map((x) => api<MarketingUebersicht>('GET', `/marketing?mandant=${mandant.id}&jahr=${x}`)))
      .then((r) => setBudgets(r.flatMap((u) => u.budgets.map((b) => ({ id: b.id, name: b.name, jahr: b.jahr })))))
      .catch(() => undefined);
  }, [mandant.id]);
  return { ...stamm, benutzer, budgets };
}

// ---------------------------------------------------------------- Liste

export function Projektliste({ mandant, onOeffnen, melden }: {
  mandant: Mandant; onOeffnen: (id: string) => void; melden: (s: string) => void;
}) {
  const [zeilen, setZeilen] = useState<Projekt[] | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const [neu, setNeu] = useState(false);
  const darf = mandant.rolle && mandant.rolle !== 'leser';
  const [betreuung, setBetreuung] = useState('');
  const [meine, setMeine] = useState(false);

  useEffect(() => {
    const p = new URLSearchParams({ mandant: mandant.id, ...betreuungParameter(betreuung, meine) });
    api<Projekt[]>('GET', `/projekte?${p}`).then(setZeilen).catch((e) => setFehler(fehlertext(e)));
  }, [mandant.id, betreuung, meine]);

  return (
    <section>
      <div className="kopfzeile">
        <div><h1>Projekte</h1><p className="mu">{mandant.name}</p></div>
        <div className="aktionen">
          <BetreuungFilter status={betreuung} meine={meine} onStatus={setBetreuung} onMeine={setMeine} meineText="Nur Projekte, für die ich verantwortlich bin" />
          {mandant.exportieren && (
            <button className="btn" title="Alle Projekte dieses Mandanten als CSV für Excel"
              onClick={() => exportieren('projekte', mandant.id, `Projekte ${mandant.kurz}.csv`).catch((e) => setFehler(fehlertext(e)))}>
              ⇩ Exportieren</button>
          )}
          {darf && <button className="btn pri" onClick={() => setNeu(true)}>+ Projekt</button>}
        </div>
      </div>
      {fehler && <p className="fehler">{fehler}</p>}
      {zeilen && !zeilen.length && <p className="leer">Noch keine Projekte.</p>}
      {zeilen && zeilen.length > 0 && (
        <div className="karte liste tabellenrahmen">
          <table className="karten">
            <thead><tr><th className="smiley-sp" title="SaInt"></th><th>Name</th><th>Art</th><th>Status</th><th>Zeitraum</th><th>Marketing-Budget</th>
              <th className="rechts">Budget</th><th className="rechts">Ist + offen</th><th style={{ minWidth: 140 }}>Verbrauch</th></tr></thead>
            <tbody>
              {zeilen.map((p) => (
                <tr key={p.id} onClick={() => onOeffnen(p.id)} tabIndex={0} onKeyDown={(e) => e.key === 'Enter' && onOeffnen(p.id)}
                  className={p.status === 'abgeschlossen' ? 'aus' : ''}>
                  <td className="smiley-sp"><Smiley b={p.betreuung} /></td>
                  <td className="kt"><b>{p.name}</b>{p.phase && <div className="mu klein">{p.phase}</div>}</td>
                  <td data-l="Art">{p.projektart}</td>
                  <td data-l="Status">{STATUS[p.status]}</td>
                  <td className="kw" data-l="Zeitraum">{[tag(p.start), tag(p.ende)].filter(Boolean).join(' – ')}</td>
                  <td className="kw" data-l="Marketing-Budget">{p.marketing_budget ? `${p.marketing_budget} ${p.marketing_jahr}` : <span className="mu">–</span>}</td>
                  <td className="rechts" data-l="Budget">{eur(p.budget)}</td>
                  <td className="rechts" data-l="Ist + offen">{eur(Number(p.ist) + Number(p.offen))}</td>
                  <td className="kb"><Kostenbalken klein budget={p.budget} ist={p.ist} offen={p.offen} geplant={p.geplant} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {neu && <NeuesProjekt mandant={mandant} onAbbrechen={() => setNeu(false)}
        onAngelegt={(id) => { setNeu(false); melden('Projekt angelegt'); onOeffnen(id); }} />}
    </section>
  );
}

function NeuesProjekt({ mandant, onAbbrechen, onAngelegt, vorgabe }: {
  mandant: Mandant; onAbbrechen: () => void; onAngelegt: (id: string) => void; vorgabe?: { marketing_budget_id?: string };
}) {
  const { projektarten, benutzer, budgets } = useStamm(mandant);
  const { marken, anzeige } = useMarken(mandant.id);
  const [art, setArt] = useState('');
  const [fehler, setFehler] = useState<string | null>(null);
  async function absenden(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    try {
      const r = await api<{ id: string }>('POST', '/projekte', { ...leerZuNull(Object.fromEntries(new FormData(e.currentTarget))), mandant_id: mandant.id });
      onAngelegt(r.id);
    } catch (err) { setFehler(fehlertext(err)); }
  }
  return (
    <div className="dialog-hg" onMouseDown={(e) => e.target === e.currentTarget && onAbbrechen()}>
      <form className="dialog" onSubmit={absenden}>
        <h2>Neues Projekt in {mandant.kurz}</h2>
        <label>Name *<input name="name" required autoFocus /></label>
        <div className="zwei">
          <label>Projektart<select name="projektart_id" value={art} onChange={(e) => setArt(e.target.value)}>
            <option value="">–</option>{projektarten.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></label>
          <label>Verantwortlich<select name="verantwortlich_id" defaultValue="">
            <option value="">–</option>{benutzer.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></label>
        </div>
        <div className="zwei">
          <label>Start<input name="start" type="date" /></label>
          <label>Ende<input name="ende" type="date" /></label>
        </div>
        <div className="zwei">
          <label>Budget (EUR)<input name="budget" type="number" min="0" step="100" inputMode="decimal" /></label>
          <label>Marketing-Budget<select name="marketing_budget_id" defaultValue={vorgabe?.marketing_budget_id ?? ''}>
            <option value="">– keines –</option>{budgets.map((b) => <option key={b.id} value={b.id}>{b.name} {b.jahr}</option>)}</select></label>
        </div>
        {art && anzeige.projektarten.includes(art) && <div className="drei"><MarkenFelder marken={marken} /></div>}
        {fehler && <p className="fehler">{fehler}</p>}
        <footer>
          <button type="button" className="btn" onClick={onAbbrechen}>Abbrechen</button>
          <button className="btn pri">Anlegen</button>
        </footer>
      </form>
    </div>
  );
}

// ---------------------------------------------------------------- Karte

export function Projektkarte({ id, mandant, onZurueck, onGeloescht, melden }: {
  id: string; mandant: Mandant; onZurueck: () => void; onGeloescht: () => void; melden: (s: string) => void;
}) {
  const [p, setP] = useState<ProjektDetail | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const [bearbeiten, setBearbeiten] = useState(false);
  const [dialog, setDialog] = useState<KostenTyp | null>(null);
  const stamm = useStamm(mandant);
  const { marken, anzeige } = useMarken(p?.mandant_id ?? mandant.id);
  const [artWahl, setArtWahl] = useState<string | null>(null);
  const [akt, setAkt] = useState(0);

  const laden = useCallback(async () => {
    try { setP(await api<ProjektDetail>('GET', `/projekte/${id}`)); setFehler(null); } catch (e) {
      setFehler(e instanceof ApiFehler && e.status === 404 ? 'Dieses Projekt gibt es nicht oder du darfst es nicht sehen.' : fehlertext(e));
    }
  }, [id]);
  useEffect(() => { void laden(); }, [laden]);

  async function aktion(fn: () => Promise<unknown>, ok: string) {
    try { await fn(); melden(ok); await laden(); return true; } catch (e) { melden(fehlertext(e)); return false; }
  }
  async function speichern(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const w = leerZuNull(Object.fromEntries(new FormData(e.currentTarget)));
    if (await aktion(() => api('PATCH', `/projekte/${id}`, w), 'Gespeichert')) setBearbeiten(false);
  }
  async function loeschen() {
    if (!p || !confirm(`Projekt „${p.name}“ mit allen Kosten löschen?`)) return;
    try { await api('DELETE', `/projekte/${id}`); onGeloescht(); } catch (e) { melden(fehlertext(e)); }
  }

  if (fehler) return <section><button className="lnk" onClick={onZurueck}>‹ Zurück zur Liste</button><p className="fehler">{fehler}</p></section>;
  if (!p) return <p className="leer">Lädt …</p>;

  const r = p.rechte;
  const budget = p.budget == null ? null : Number(p.budget);
  const prognose = Number(p.prognose);
  const ueber = budget != null && prognose > budget;
  const rechnungen = p.kosten.filter((k) => k.typ === 'rechnung');
  const auftraege = p.kosten.filter((k) => k.typ === 'auftrag')
    .sort((a, b) => Number(b.status === 'beantragt') - Number(a.status === 'beantragt') || b.datum.localeCompare(a.datum));
  const fehlen = auftraege.filter((k) => k.beleg_fehlt).length;
  const grenze = Number(p.freigabegrenze);
  const plan = p.kosten.filter((k) => k.typ === 'plan');
  const art = stamm.projektarten.find((a) => a.id === p.projektart_id);
  const entfernen = (k: Kosten) => async () => {
    if (confirm('Diesen Eintrag löschen?')) await aktion(() => api('DELETE', `/projektkosten/${k.id}`), 'Gelöscht');
  };

  return (
    <section>
      <button className="lnk" onClick={onZurueck}>‹ Zurück zur Liste</button>
      <form className="karte" onSubmit={speichern}>
        <div className="kartenkopf">
          <div>
            <div className="mu klein">{p.projektart ?? 'Projekt'}</div>
            {bearbeiten ? <input className="kt" name="name" defaultValue={p.name} required aria-label="Name" /> : <h1>{p.name} <Smiley b={p.betreuung} groesse={24} /></h1>}
            <div className="chips">
              <span className="mk" style={{ '--c': p.mandant_farbe } as React.CSSProperties}>{p.mandant_kurz}</span>
              <span className="chip">{STATUS[p.status]}</span>
              {p.phase && <span className="chip">{p.phase}</span>}
              {p.marketing_budget && <span className="chip">Marketing-Budget {p.marketing_budget} {p.marketing_jahr}</span>}
            </div>
          </div>
          <div className="aktionen">
            {bearbeiten ? (<>
              <button type="button" className="btn" onClick={() => setBearbeiten(false)}>Abbrechen</button>
              <button className="btn pri">Speichern</button>
            </>) : (<>
              {r.bearbeiten && <StiftKnopf onClick={() => setBearbeiten(true)} />}
              {r.loeschen && <button type="button" className="btn gefahr" onClick={loeschen}>Löschen</button>}
            </>)}
          </div>
        </div>
        {bearbeiten ? (
          <dl className="felder">
            <div><dt>Projektart</dt><dd><select name="projektart_id" value={artWahl ?? p.projektart_id ?? ''} onChange={(e) => setArtWahl(e.target.value)}>
              <option value="">–</option>{stamm.projektarten.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></dd></div>
            <div><dt>Phase</dt><dd><select name="phase" defaultValue={p.phase ?? ''}>
              <option value="">–</option>{(art?.phasen ?? (p.phase ? [p.phase] : [])).map((x) => <option key={x}>{x}</option>)}</select></dd></div>
            <div><dt>Status</dt><dd><select name="status" defaultValue={p.status}>
              {Object.entries(STATUS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></dd></div>
            <div><dt>Verantwortlich</dt><dd><select name="verantwortlich_id" defaultValue={p.verantwortlich_id ?? ''}>
              <option value="">–</option>{stamm.benutzer.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></dd></div>
            <div><dt>Start</dt><dd><input type="date" name="start" defaultValue={p.start ?? ''} /></dd></div>
            <div><dt>Ende</dt><dd><input type="date" name="ende" defaultValue={p.ende ?? ''} /></dd></div>
            <div><dt>Budget (EUR)</dt><dd><input type="number" min="0" step="100" name="budget" defaultValue={p.budget ?? ''} /></dd></div>
            <div><dt>Marketing-Budget</dt><dd><select name="marketing_budget_id" defaultValue={p.marketing_budget_id ?? ''}>
              <option value="">– keines –</option>{stamm.budgets.map((b) => <option key={b.id} value={b.id}>{b.name} {b.jahr}</option>)}</select></dd></div>
            {anzeige.projektarten.includes(artWahl ?? p.projektart_id ?? '') && <MarkenFelder marken={marken} werte={p} mitDl />}
          </dl>
        ) : (
          <dl className="felder">
            <div><dt>Verantwortlich</dt><dd>{p.verantwortlich || '–'}</dd></div>
            <div><dt>Zeitraum</dt><dd>{[tag(p.start), tag(p.ende)].filter(Boolean).join(' – ') || '–'}</dd></div>
            <div><dt>Budget</dt><dd>{eur(p.budget)}</dd></div>
            {p.herstellermarke && <div><dt>Herstellermarke</dt><dd>{p.herstellermarke}</dd></div>}
            {p.eigenmarke && <div><dt>R&amp;S Eigenmarke</dt><dd>{p.eigenmarke}</dd></div>}
            {p.kundenmarke && <div><dt>Kundenmarke</dt><dd>{p.kundenmarke}</dd></div>}
          </dl>
        )}
        {bearbeiten ? <label className="notizfeld">Beschreibung<textarea name="notiz" rows={3} defaultValue={p.notiz ?? ''} /></label>
          : p.notiz && <p className="notiz">{p.notiz}</p>}
      </form>

      <div className="reiter" role="tablist"><button role="tab" aria-selected="true">Kosten &amp; Budget<b>{p.kosten.length}</b></button></div>
      <div className="reiterinhalt">
        {r.bearbeiten && (
          <div className="knopfzeile">
            <button className="btn pri" onClick={() => setDialog('rechnung')}>+ Rechnung erfassen</button>
            <button className="btn" onClick={() => setDialog('auftrag')}>+ Auftrag</button>
            <button className="btn" onClick={() => setDialog('plan')}>+ Geplante Kosten</button>
            <span className="mu klein">Aufträge über {eur(grenze)} netto gibt {p.verantwortlich ?? 'die Projektleitung'} frei</span>
          </div>
        )}
        <div className="kennzahlen">
          <Kennzahl label="Budget" wert={eur(p.budget)} sub={budget == null ? 'noch nicht festgelegt' : undefined} />
          <Kennzahl label="Ist-Kosten" wert={eur(p.ist)} sub={`${rechnungen.length} Rechnung${rechnungen.length === 1 ? '' : 'en'}`} />
          <Kennzahl label="Offene Aufträge" wert={eur(p.offen)}
            sub={['freigegeben, noch nicht abgerechnet', p.auftraege_beantragt ? `${p.auftraege_beantragt} wartet auf Freigabe` : '',
              fehlen ? `${fehlen} ohne Beleg` : ''].filter(Boolean).join(' · ')} />
          <Kennzahl label="Geplant" wert={eur(p.geplant)} sub={`${plan.length} Posten`} />
          <Kennzahl label="Prognose" wert={eur(prognose)} warn={ueber}
            sub={budget ? `${Math.round((prognose / budget) * 100)} % des Budgets` : 'Ist + Aufträge + Planung'} />
          <Kennzahl label={ueber ? 'Voraussichtlich überschritten' : 'Voraussichtlich frei'}
            wert={budget == null ? '–' : eur(Math.abs(budget - prognose))} warn={ueber} gut={!ueber && budget != null} sub="Budget − Prognose" />
        </div>
        <Kostenbalken budget={p.budget} ist={p.ist} offen={p.offen} geplant={p.geplant} />
        <KostenLegende />

        <BudgetAnteile p={p} benutzer={stamm.benutzer} onGeaendert={(neu) => setP(neu)} melden={melden} />

        <h3 className="kh">Rechnungen (Ist-Kosten)</h3>
        {!rechnungen.length ? <p className="leer">Noch keine Rechnungen.</p> : (
          <div className="tabellenrahmen"><table className="karten">
            <thead><tr><th>Datum</th><th>Lieferant</th><th>Rechnungsnr.</th><th>Leistung</th><th>Auftrag</th><th className="rechts">Netto</th><th className="rechts">Brutto</th><th>Beleg</th><th /></tr></thead>
            <tbody>{rechnungen.map((k) => (
              <tr key={k.id}>
                <td data-l="Datum">{tag(k.datum)}</td><td data-l="Lieferant">{k.lieferant}{k.inhaber && <div className="mu klein">von {k.inhaber}</div>}</td><td data-l="Rechnungsnr.">{k.rechnungsnr}</td>
                <td className="kt">{k.beschreibung}{k.kostenart && <div className="mu klein">{k.kostenart}</div>}</td>
                <td data-l="Auftrag">{k.auftrag ? <>{k.auftrag_nr && <b>{k.auftrag_nr} </b>}{k.auftrag}</> : <span className="mu">–</span>}</td>
                <td className="rechts" data-l="Netto">{eur2(k.betrag)}</td><td className="rechts" data-l="Brutto">{eur2(k.brutto)}</td>
                <td data-l="Beleg">{k.beleg_id ? <button className="lnk" onClick={() => belegAnsehen(k.beleg_id!).catch((e) => melden(fehlertext(e)))}
                  title={k.datei_name ?? undefined} style={{ whiteSpace: 'nowrap' }}>📎 ansehen</button> : k.ohne_beleg ? <span className="chip">ohne Beleg</span> : <span className="mu">–</span>}</td>
                <td className="kx">{k.loeschen && <button className="lnk" onClick={entfernen(k)} aria-label="Rechnung löschen">×</button>}</td>
              </tr>))}</tbody>
          </table></div>
        )}

        <h3 className="kh">Aufträge (gebundene Kosten)</h3>
        {!auftraege.length ? <p className="leer">Noch keine Aufträge. Bestellungen zählen als gebundene Kosten, bis die Rechnung kommt.</p> : (
          <div className="tabellenrahmen"><table className="karten">
            <thead><tr><th>Nr.</th><th>Angelegt</th><th>Ausführung / Budget</th><th>Auftrag</th><th>Zahlweg</th><th>Beleg bis</th>
              <th className="rechts">Wert netto</th><th className="rechts">Abgerechnet</th><th className="rechts">Offen</th><th>Status</th><th /></tr></thead>
            <tbody>{auftraege.map((k) => {
              const ohneRechnung = k.status === 'abgeschlossen' && !Number(k.abgerechnet);
              return (
                <tr key={k.id} className={k.status === 'abgelehnt' || k.status === 'storniert' ? 'aus' : k.status === 'beantragt' ? 'wartet' : ''}>
                  <td className="nr" data-l="Nr."><b>{k.auftragsnr}</b></td>
                  <td data-l="Angelegt">{tag(k.datum)}<div className="mu klein">{k.erstellt_von_name}</div></td>
                  <td data-l="Ausführung">{k.inhaber ?? k.ausfuehrend ?? <span className="mu">–</span>}</td>
                  <td className="kt">{k.beschreibung}<div className="mu klein">{k.lieferant}</div></td>
                  <td data-l="Zahlweg">{ZAHLWEGE[k.zahlweg ?? 'rechnung']}</td>
                  <td data-l="Beleg bis">{tag(k.erwartet)}{k.beleg_fehlt && <div><span className="chip warn">Beleg fehlt</span></div>}</td>
                  <td className="rechts" data-l="Wert netto">{eur2(k.betrag)}</td><td className="rechts" data-l="Abgerechnet">{eur2(k.abgerechnet)}</td>
                  <td className="rechts" data-l="Offen"><b>{eur2(auftragOffen(k))}</b></td>
                  <td className="kst">
                    {k.status === 'beantragt' ? (r.kosten_freigeben ? (
                      <div className="entscheiden">
                        <button className="btn klein pri" onClick={() => aktion(() => api('POST', `/projektkosten/${k.id}/entscheidung`, { freigeben: true }), 'Auftrag freigegeben')}>Freigeben</button>
                        <button className="btn klein" onClick={() => aktion(() => api('POST', `/projektkosten/${k.id}/entscheidung`, { freigeben: false }), 'Auftrag abgelehnt')}>Ablehnen</button>
                      </div>
                    ) : <span className="chip wartet">wartet auf Freigabe</span>)
                      : r.bearbeiten && k.status !== 'abgelehnt' ? (
                        <select value={k.status ?? 'freigegeben'} aria-label="Status des Auftrags"
                          onChange={(e) => aktion(() => api('PATCH', `/projektkosten/${k.id}`, { status: e.target.value }), 'Status geändert')}>
                          <option value="freigegeben">freigegeben</option><option value="abgeschlossen">abgeschlossen</option><option value="storniert">storniert</option>
                        </select>) : <span className="chip">{AUFTRAG_STATUS[k.status ?? 'freigegeben']}</span>}
                    {ohneRechnung && <div><span className="chip warn" title="Es kam keine Rechnung. Der Auftragswert zählt als Kosten im Budget.">ohne Rechnung · Wert zählt</span></div>}
                    {k.entschieden_von_name && k.status !== 'beantragt' && (
                      <div className="mu klein">{k.status === 'abgelehnt' ? 'abgelehnt' : 'freigegeben'} von {k.entschieden_von_name}</div>)}
                  </td>
                  <td className="kx">
                    {k.status === 'beantragt' && r.bearbeiten && !r.kosten_freigeben && (
                      <button className="lnk klein" onClick={() => aktion(() => api('PATCH', `/projektkosten/${k.id}`, { status: 'storniert' }), 'Antrag zurückgezogen')}>Zurückziehen</button>)}
                    {k.loeschen && <button className="lnk" onClick={entfernen(k)} aria-label="Auftrag löschen">×</button>}
                  </td>
                </tr>);
            })}</tbody>
          </table></div>
        )}

        <h3 className="kh">Geplante Kosten</h3>
        {!plan.length ? <p className="leer">Noch nichts geplant. Für Kosten ohne Auftrag (z. B. Reisen) eine Schätzung eintragen.</p> : (
          <div className="tabellenrahmen"><table>
            <thead><tr><th>Erwartet</th><th>Beschreibung</th><th className="rechts">Betrag</th><th /></tr></thead>
            <tbody>{plan.map((k) => (
              <tr key={k.id}><td>{tag(k.erwartet)}</td><td>{k.beschreibung}</td><td className="rechts">{eur2(k.betrag)}</td>
                <td>{k.loeschen && <button className="lnk" onClick={entfernen(k)} aria-label="Eintrag löschen">×</button>}</td></tr>))}</tbody>
          </table></div>
        )}
      </div>

      <Externe ziel="projekt" id={p.id} mandantId={p.mandant_id} mandantKurz={p.mandant_kurz} melden={melden} onGeaendert={() => setAkt((n) => n + 1)} />

      <div className="karte"><ProjektAktivitaetenListe key={akt} projektId={p.id} melden={melden} /></div>

      {dialog && <KostenDialog typ={dialog} projekt={p} kostenarten={stamm.kostenarten} mandant={mandant} benutzer={stamm.benutzer}
        onAbbrechen={() => setDialog(null)}
        onGespeichert={(neu) => { setDialog(null); setP(neu); melden('Gespeichert'); }} />}
    </section>
  );
}

const TITEL: Record<KostenTyp, string> = { rechnung: 'Rechnung erfassen', auftrag: 'Neuer Auftrag', plan: 'Geplante Kosten' };

function KostenDialog({ typ, projekt, kostenarten, mandant, benutzer, onAbbrechen, onGespeichert }: {
  typ: KostenTyp; projekt: ProjektDetail; kostenarten: string[]; mandant: Mandant; benutzer: Benutzer[];
  onAbbrechen: () => void; onGespeichert: (p: ProjektDetail) => void;
}) {
  const [wert, setWert] = useState('');
  const [datei, setDatei] = useState<File | null>(null);
  const [laeuft, setLaeuft] = useState(false);
  const grenze = Number(projekt.freigabegrenze);
  const beantragen = typ === 'auftrag' && !projekt.rechte.kosten_freigeben && Number(wert.replace(',', '.')) > grenze;
  const [fehler, setFehler] = useState<string | null>(null);
  const [firmen, setFirmen] = useState<FirmaZeile[]>([]);
  const [netto, setNetto] = useState('');
  const [mwst, setMwst] = useState('19');
  const heute = new Date().toISOString().slice(0, 10);
  const offeneAuftraege = projekt.kosten.filter((k) => k.typ === 'auftrag' && k.status === 'freigegeben');
  useEffect(() => { if (typ !== 'plan') api<FirmaZeile[]>('GET', `/firmen?mandant=${mandant.id}`).then(setFirmen).catch(() => undefined); }, [typ, mandant.id]);
  const brutto = netto ? (Number(netto.replace(',', '.')) * (1 + Number(mwst || 0) / 100)).toFixed(2) : '';

  async function absenden(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const w = leerZuNull(Object.fromEntries(new FormData(e.currentTarget)));
    delete w.beleg;
    setLaeuft(true);
    try {
      if (typ === 'rechnung' && datei) {
        // Mit Beleg: Datei in den Belegeingang, dann diesem Projekt zuordnen (es entsteht die Rechnung).
        const b = await belegHochladen(mandant.id, datei);
        const { betrag: netto, faellig, ...rest } = w;
        const z = await api<{ kosten_id: string }>('POST', `/belege/${b.id}/zuordnen`, { ...rest, netto, projekt_id: projekt.id });
        if (faellig) await api('PATCH', `/projektkosten/${z.kosten_id}`, { faellig });
        onGespeichert(await api<ProjektDetail>('GET', `/projekte/${projekt.id}`));
      } else {
        onGespeichert(await api<ProjektDetail>('POST', `/projekte/${projekt.id}/kosten`, { ...w, typ }));
      }
    } catch (err) { setFehler(fehlertext(err)); } finally { setLaeuft(false); }
  }

  return (
    <div className="dialog-hg" onMouseDown={(e) => e.target === e.currentTarget && onAbbrechen()}>
      <form className="dialog breit" onSubmit={absenden}>
        <h2>{TITEL[typ]}</h2>
        <p className="mu" style={{ margin: 0 }}>{projekt.name}</p>
        {typ !== 'plan' && (
          <div className="zwei">
            <label>Lieferant (Firma)<select name="lieferant_id" defaultValue="">
              <option value="">– nicht im CRM, rechts eintragen –</option>{firmen.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}</select></label>
            <label>Lieferant (Name)<input name="lieferant_name" /></label>
          </div>
        )}
        <label>{typ === 'rechnung' ? 'Leistung' : typ === 'auftrag' ? 'Auftrag *' : 'Beschreibung *'}
          <input name="beschreibung" required={typ !== 'rechnung'} autoFocus /></label>
        {typ === 'rechnung' && (<>
          <div className="drei">
            <label>Rechnungsnummer<input name="rechnungsnr" /></label>
            <label>Rechnungsdatum<input type="date" name="datum" defaultValue={heute} /></label>
            <label>Fällig am<input type="date" name="faellig" /></label>
          </div>
          <div className="drei">
            <label>Netto (EUR) *<input name="betrag" type="number" step="0.01" min="0.01" required inputMode="decimal" value={netto} onChange={(e) => setNetto(e.target.value)} /></label>
            <label>MwSt %<input name="mwst_satz" type="number" step="0.1" min="0" max="100" value={mwst} onChange={(e) => setMwst(e.target.value)} /></label>
            <label>Brutto (EUR)<input name="brutto" type="number" step="0.01" min="0" defaultValue={brutto} key={brutto} /></label>
          </div>
          <div className="zwei">
            <label>Kostenart<select name="kostenart" defaultValue="">
              <option value="">–</option>{kostenarten.map((a) => <option key={a}>{a}</option>)}</select></label>
            <label>Zu freigegebenem Auftrag<select name="auftrag_id" defaultValue="">
              <option value="">– kein Auftrag –</option>
              {offeneAuftraege.map((a) => <option key={a.id} value={a.id}>
                {a.auftragsnr} · {a.beschreibung} · offen {eur(Math.max(0, Number(a.betrag) - Number(a.abgerechnet ?? 0)))}</option>)}</select></label>
          </div>
          <label>Beleg (PDF oder Bild, höchstens 10 MB)
            <input type="file" name="beleg" accept="application/pdf,image/jpeg,image/png,image/webp"
              onChange={(e) => setDatei(e.target.files?.[0] ?? null)} /></label>
          {datei && <p className="mu klein" style={{ margin: 0 }}>Der Beleg landet im Belegeingang und ist dort dieser Rechnung zugeordnet.</p>}
        </>)}
        {typ === 'auftrag' && (<>
          <div className="drei">
            <label>Wert netto (EUR) *<input name="betrag" type="number" step="0.01" min="0.01" required inputMode="decimal"
              value={wert} onChange={(e) => setWert(e.target.value)} /></label>
            <label>Angelegt am<input type="date" name="datum" defaultValue={heute} /></label>
            <label>Beleg bis<input type="date" name="erwartet" /></label>
          </div>
          <div className="drei">
            <label>Zahlweg<select name="zahlweg" defaultValue="rechnung">
              {(Object.entries(ZAHLWEGE) as [Zahlweg, string][]).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
            <label title="Die Ausgabe zählt auf den Budgetanteil dieses Mitarbeiters (Ankündigung)">Mitarbeiter / Budgetinhaber<select name="ausfuehrend_id" defaultValue="">
              <option value="">–</option>{benutzer.map((b) => <option key={b.id} value={b.id}>{b.name}{projekt.anteile.some((a) => a.benutzer_id === b.id && a.anteil != null) ? ' · hat Anteil' : ''}</option>)}</select></label>
            <label>Kostenart<select name="kostenart" defaultValue="">
              <option value="">–</option>{kostenarten.map((a) => <option key={a}>{a}</option>)}</select></label>
          </div>
          <p className={`klein ${beantragen ? 'hinweis' : 'mu'}`} style={{ margin: 0 }}>
            {beantragen
              ? `Über ${eur(grenze)} netto: Der Auftrag wird beantragt. ${projekt.verantwortlich ?? 'Die Projektleitung'} bekommt eine Aufgabe und gibt ihn frei oder lehnt ab.`
              : `Bis ${eur(grenze)} netto ist der Auftrag sofort freigegeben${projekt.rechte.kosten_freigeben ? ', als Projektleitung gibst du auch größere Aufträge direkt frei' : ''}. Er erhält eine Auftragsnummer, die der Lieferant auf der Rechnung angeben soll.`}
          </p>
        </>)}
        {typ === 'plan' && (
          <div className="zwei">
            <label>Betrag (EUR) *<input name="betrag" type="number" step="0.01" min="0.01" required inputMode="decimal" /></label>
            <label>Erwartet am<input type="date" name="erwartet" /></label>
          </div>
        )}
        {fehler && <p className="fehler">{fehler}</p>}
        <footer>
          <button type="button" className="btn" onClick={onAbbrechen}>Abbrechen</button>
          <button className="btn pri" disabled={laeuft}>{beantragen ? 'Beantragen' : laeuft ? 'Speichert …' : 'Speichern'}</button>
        </footer>
      </form>
    </div>
  );
}


// ---------------------------------------------------------------- Budgetanteile je Mitarbeiter

/**
 * Anteile am Projektbudget je Mitarbeiter: Anteil, verplant (Ankündigungen), ausgegeben, frei, mit Ampel.
 * Verteilen darf die Projektleitung; Ausgaben kündigt das Marketing mit „+ Auftrag“ und Mitarbeiter als Budgetinhaber an.
 */
function BudgetAnteile({ p, benutzer, onGeaendert, melden }: {
  p: ProjektDetail; benutzer: Benutzer[]; onGeaendert: (p: ProjektDetail) => void; melden: (s: string) => void;
}) {
  const [neu, setNeu] = useState(false);
  const darf = p.rechte.kosten_freigeben;
  const verteilt = p.anteile.reduce((s, a) => s + Number(a.anteil ?? 0), 0);
  if (!p.anteile.length && !darf) return null;
  async function setzen(benutzerId: string, betrag: string, notiz?: string | null) {
    try { onGeaendert(await api<ProjektDetail>('PUT', `/projekte/${p.id}/anteile/${benutzerId}`, { betrag, notiz: notiz ?? null })); melden('Anteil gespeichert'); }
    catch (e) { melden(fehlertext(e)); }
  }
  async function entfernen(benutzerId: string, name: string) {
    if (!confirm(`Anteil von ${name} entfernen? Seine erfassten Kosten bleiben im Projekt.`)) return;
    try { onGeaendert(await api<ProjektDetail>('DELETE', `/projekte/${p.id}/anteile/${benutzerId}`)); } catch (e) { melden(fehlertext(e)); }
  }
  return (<>
    <h3 className="kh">Budgetanteile je Mitarbeiter</h3>
    <p className="mu klein" style={{ marginTop: 0 }}>
      Verteilt {eur(verteilt)}{p.budget != null ? ` von ${eur(p.budget)}` : ''}. Jeder sieht seinen Stand unter „Mein Budget“ und erfasst dort Ausgaben mit Kassenbon-Foto oder ohne Beleg.
      Ausgaben für einen Mitarbeiter ankündigen: „+ Auftrag“ mit Mitarbeiter als Budgetinhaber.
    </p>
    {p.anteile.length > 0 && (
      <div className="tabellenrahmen"><table className="karten">
        <thead><tr><th>Mitarbeiter</th><th className="rechts">Anteil</th><th className="rechts">Verplant</th><th className="rechts">Ausgegeben</th>
          <th className="rechts">Frei</th><th style={{ minWidth: 120 }}>Verbrauch</th><th>Hinweise</th><th /></tr></thead>
        <tbody>{p.anteile.map((a) => {
          const anteil = a.anteil == null ? null : Number(a.anteil);
          const genutzt = Number(a.ausgegeben) + Number(a.verplant);
          const ampel = anteil == null || anteil <= 0 ? 'grau' : genutzt >= anteil ? 'rot' : genutzt >= anteil * 0.8 ? 'gelb' : 'gruen';
          return (
            <tr key={a.benutzer_id}>
              <td className="kt"><span className={`ampel ${ampel}`} /> {a.name}{a.notiz && <div className="mu klein">{a.notiz}</div>}</td>
              <td className="rechts" data-l="Anteil">{darf ? (
                <input className="anteil-ein" type="number" min="0" step="50" defaultValue={a.anteil ?? ''} placeholder="–" aria-label={`Anteil ${a.name}`}
                  onBlur={(e) => { if (e.target.value !== String(a.anteil ?? '') && e.target.value !== '') void setzen(a.benutzer_id, e.target.value, a.notiz); }} />
              ) : eur(a.anteil)}</td>
              <td className="rechts" data-l="Verplant">{eur(a.verplant)}</td>
              <td className="rechts" data-l="Ausgegeben">{eur(a.ausgegeben)}</td>
              <td className={`rechts ${a.frei != null && Number(a.frei) < 0 ? 'warn' : ''}`} data-l="Frei">{a.frei == null ? '–' : eur(a.frei)}</td>
              <td className="kb"><Kostenbalken klein budget={a.anteil} ist={a.ausgegeben} offen={a.verplant} /></td>
              <td data-l="Hinweise">
                {Number(a.beantragt) > 0 && <span className="chip wartet">{eur(a.beantragt)} beantragt</span>}
                {a.belege_fehlen > 0 && <span className="chip warn">{a.belege_fehlen} Beleg{a.belege_fehlen === 1 ? '' : 'e'} fehlen</span>}
                {a.ohne_beleg > 0 && <span className="chip">{a.ohne_beleg} ohne Beleg</span>}
              </td>
              <td className="kx">{darf && a.anteil_id && <button className="lnk" onClick={() => void entfernen(a.benutzer_id, a.name)} aria-label="Anteil entfernen">×</button>}</td>
            </tr>);
        })}</tbody>
      </table></div>
    )}
    {darf && (neu ? (
      <form className="knopfzeile" onSubmit={(e) => {
        e.preventDefault();
        const f = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;
        void setzen(f.benutzer, f.betrag, f.notiz || null).then(() => setNeu(false));
      }}>
        <select name="benutzer" required defaultValue="" aria-label="Mitarbeiter">
          <option value="" disabled>Mitarbeiter wählen</option>
          {benutzer.filter((b) => !p.anteile.some((a) => a.benutzer_id === b.id && a.anteil_id)).map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
        </select>
        <input name="betrag" type="number" min="0" step="50" required placeholder="Anteil EUR" inputMode="decimal" aria-label="Anteil in EUR" style={{ width: 120 }} />
        <input name="notiz" placeholder="Wofür (optional)" aria-label="Wofür" />
        <button className="btn pri">Speichern</button>
        <button type="button" className="btn" onClick={() => setNeu(false)}>Abbrechen</button>
      </form>
    ) : <div className="knopfzeile"><button className="btn" onClick={() => setNeu(true)}>+ Anteil für Mitarbeiter</button></div>)}
  </>);
}
