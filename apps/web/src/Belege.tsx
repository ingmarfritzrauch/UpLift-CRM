import { useCallback, useEffect, useRef, useState } from 'react';
import { Reiterleiste, useReiter } from './Reiter';
import {
  api, ApiFehler, Beleg, Belegeingang, belegAnsehen, belegHochladen, eur, eur2, FehlenderBeleg, Mandant, Projekt, ProjektDetail, tag,
  ZAHLWEGE,
} from './api';

const fehlertext = (e: unknown) => (e instanceof ApiFehler ? e.message : 'Aktion fehlgeschlagen');
type Reiter = 'offen' | 'zugeordnet' | 'verworfen' | 'fehlt';
const REITER: [Reiter, string][] = [['offen', 'Offen'], ['zugeordnet', 'Zugeordnet'], ['verworfen', 'Verworfen'], ['fehlt', 'Fehlende Belege']];
const zeit = (s: string) => new Date(s).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' });

/**
 * Belegeingang: Rechnungen hochladen, Angaben ergänzen und einem Projekt (und Auftrag) zuordnen.
 * Beim Zuordnen entsteht im Projekt eine Rechnung mit dem Nettobetrag.
 */
export function Belege({ mandant, melden, onProjekt, start }: {
  mandant: Mandant; melden: (s: string) => void; onProjekt: (id: string) => void; start?: Reiter;
}) {
  const reiterListe = useReiter('belege', REITER);
  const [reiter, setReiter] = useState<Reiter>(start ?? reiterListe[0][0]);
  const [daten, setDaten] = useState<Belegeingang | null>(null);
  const [fehlend, setFehlend] = useState<FehlenderBeleg[]>([]);
  const [projekte, setProjekte] = useState<Projekt[]>([]);
  const [fehler, setFehler] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [ueber, setUeber] = useState(false);
  const eingabe = useRef<HTMLInputElement>(null);

  const laden = useCallback(async () => {
    try {
      const [d, f] = await Promise.all([
        api<Belegeingang>('GET', `/belege?mandant=${mandant.id}`),
        api<FehlenderBeleg[]>('GET', `/belege/fehlend?mandant=${mandant.id}`),
      ]);
      setDaten(d);
      setFehlend(f);
      setFehler(null);
    } catch (e) { setFehler(fehlertext(e)); }
  }, [mandant.id]);
  useEffect(() => { void laden(); }, [laden]);
  useEffect(() => {
    api<Projekt[]>('GET', `/projekte?mandant=${mandant.id}`).then((p) => setProjekte(p.filter((x) => x.status !== 'abgeschlossen'))).catch(() => undefined);
  }, [mandant.id]);

  async function hochladen(dateien: FileList | File[]) {
    const L = [...dateien];
    if (!L.length) return;
    let ok = 0;
    const probleme: string[] = [];
    for (const [i, d] of L.entries()) {
      setStatus(`Lädt ${i + 1} von ${L.length}: ${d.name} …`);
      try { await belegHochladen(mandant.id, d); ok++; } catch (e) { probleme.push(`${d.name}: ${fehlertext(e)}`); }
    }
    setStatus([`${ok} Beleg${ok === 1 ? '' : 'e'} hochgeladen.`, ...probleme].join(' '));
    setReiter('offen');
    await laden();
  }

  const darf = daten?.rechte.zuordnen ?? false;
  const liste = (daten?.belege ?? []).filter((b) => b.status === reiter);
  const anzahl = (r: Reiter) => (r === 'fehlt' ? fehlend.length : (daten?.belege ?? []).filter((b) => b.status === r).length);

  return (
    <section>
      <div className="kopfzeile">
        <div>
          <h1>Belegeingang</h1>
          <p className="mu">Rechnungen und Belege für Projektkosten in {mandant.kurz}. Hochladen, Angaben prüfen, einem Projekt zuordnen.
            Im Budget zählt immer der Nettobetrag.</p>
        </div>
      </div>
      {fehler && <p className="fehler">{fehler}</p>}

      {darf && (
        <div className="karte">
          <h2 className="kh" style={{ marginTop: 0 }}>Hochladen</h2>
          <label className={`ablage${ueber ? ' an' : ''}`}
            onDragOver={(e) => { e.preventDefault(); setUeber(true); }} onDragLeave={() => setUeber(false)}
            onDrop={(e) => { e.preventDefault(); setUeber(false); void hochladen(e.dataTransfer.files); }}>
            <input ref={eingabe} type="file" multiple accept="application/pdf,image/jpeg,image/png,image/webp"
              onChange={(e) => { const f = [...(e.target.files ?? [])]; e.target.value = ''; void hochladen(f); }} />
            <span>Dateien hier ablegen oder klicken</span>
            <small className="mu">PDF, JPEG, PNG oder WebP, je höchstens 10 MB. Automatisches Auslesen kommt in einem späteren Schritt.</small>
          </label>
          {status && <p className="klein" role="status">{status}</p>}
        </div>
      )}

      <Reiterleiste ansicht="belege" aktiv={reiter} onWahl={(k) => setReiter(k as Reiter)}
        reiter={reiterListe.map(([k, l]) => ({ key: k, inhalt: <>{l}<b>{anzahl(k)}</b></> }))} />
      <div className="reiterinhalt">
        {reiter === 'fehlt' ? <Fehlend liste={fehlend} onProjekt={onProjekt} />
          : !daten ? <p className="leer">Lädt …</p>
          : !liste.length ? <p className="leer">{reiter === 'offen' ? 'Keine offenen Belege.' : 'Nichts hier.'}</p>
          : liste.map((b) => (
            <BelegZeile key={b.id} b={b} darf={darf} projekte={projekte} kostenarten={daten.kostenarten}
              melden={melden} onProjekt={onProjekt} onGeaendert={laden} />
          ))}
      </div>
    </section>
  );
}

function Fehlend({ liste, onProjekt }: { liste: FehlenderBeleg[]; onProjekt: (id: string) => void }) {
  if (!liste.length) return <p className="leer">Zu allen freigegebenen Aufträgen sind die Belege rechtzeitig da.</p>;
  return (<>
    <p className="mu klein" style={{ marginTop: 0 }}>Freigegebene Aufträge, deren Beleg überfällig ist. Ihr Wert zählt als Kosten im Budget.
      Kommt keine Rechnung, bleibt es dabei, auch wenn der Auftrag abgeschlossen wird. Nur ein Storno gibt das Budget frei.</p>
    <div className="tabellenrahmen"><table className="karten">
      <thead><tr><th>Auftrag</th><th>Projekt</th><th>Lieferant</th><th>Ausführung</th><th>Zahlweg</th><th>Beleg bis</th><th className="rechts">Wert netto</th></tr></thead>
      <tbody>{liste.map((a) => (
        <tr key={a.id}>
          <td className="kt"><b>{a.auftragsnr}</b> {a.beschreibung}</td>
          <td data-l="Projekt"><button className="lnk" onClick={() => onProjekt(a.projekt_id)}>{a.projekt}</button></td>
          <td data-l="Lieferant">{a.lieferant}</td><td data-l="Ausführung">{a.ausfuehrend ?? '–'}</td><td data-l="Zahlweg">{ZAHLWEGE[a.zahlweg]}</td>
          <td data-l="Beleg bis">{tag(a.erwartet)}<div><span className="chip warn">{a.tage} Tag{a.tage === 1 ? '' : 'e'} überfällig</span></div></td>
          <td className="rechts" data-l="Wert netto">{eur2(a.betrag)}</td>
        </tr>))}</tbody>
    </table></div>
  </>);
}

function BelegZeile({ b, darf, projekte, kostenarten, melden, onProjekt, onGeaendert }: {
  b: Beleg; darf: boolean; projekte: Projekt[]; kostenarten: string[];
  melden: (s: string) => void; onProjekt: (id: string) => void; onGeaendert: () => Promise<void>;
}) {
  const [w, setW] = useState({
    lieferant_name: b.lieferant ?? '', rechnungsnr: b.rechnungsnr ?? '', datum: b.datum ?? '', netto: b.netto == null ? '' : String(Number(b.netto)),
    mwst_satz: b.mwst_satz == null ? '19' : String(Number(b.mwst_satz)), projekt_id: b.projekt_id ?? '', auftrag_id: b.auftrag_id ?? '',
    kostenart: '', beschreibung: b.notiz ?? '',
  });
  const [auftraege, setAuftraege] = useState<ProjektDetail['kosten']>([]);
  const [laeuft, setLaeuft] = useState(false);
  useEffect(() => {
    if (!w.projekt_id) { setAuftraege([]); return; }
    api<ProjektDetail>('GET', `/projekte/${w.projekt_id}`)
      .then((p) => setAuftraege(p.kosten.filter((k) => k.typ === 'auftrag' && k.status === 'freigegeben')))
      .catch(() => setAuftraege([]));
  }, [w.projekt_id]);
  const setze = (k: keyof typeof w) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
    setW((x) => ({ ...x, [k]: e.target.value, ...(k === 'projekt_id' ? { auftrag_id: '' } : {}) }));
  const netto = Number(w.netto.replace(',', '.'));
  const brutto = netto && w.mwst_satz !== '' ? netto * (1 + Number(w.mwst_satz) / 100) : null;

  async function tun(fn: () => Promise<unknown>, ok: string) {
    setLaeuft(true);
    try { await fn(); melden(ok); await onGeaendert(); } catch (e) { melden(fehlertext(e)); } finally { setLaeuft(false); }
  }
  const zuordnen = () => tun(() => api('POST', `/belege/${b.id}/zuordnen`, {
    lieferant_name: w.lieferant_name || null, rechnungsnr: w.rechnungsnr || null, datum: w.datum || null, netto: w.netto || null,
    mwst_satz: w.mwst_satz || null, projekt_id: w.projekt_id || null, auftrag_id: w.auftrag_id || null,
    kostenart: w.kostenart || null, beschreibung: w.beschreibung || null,
  }), 'Beleg zugeordnet');

  return (
    <article className="beleg">
      <div className="belegkopf">
        <span className="belegicon" aria-hidden="true">{b.mime_typ === 'application/pdf' ? 'PDF' : 'Bild'}</span>
        <div style={{ minWidth: 0, flex: 1 }}>
          <b>{b.lieferant ?? 'Lieferant noch offen'}</b>{' '}
          <span className="mu">{[b.rechnungsnr && `Nr. ${b.rechnungsnr}`, b.datum && tag(b.datum)].filter(Boolean).join(' · ')}</span>
          <div className="mu klein">
            <button className="lnk" onClick={() => belegAnsehen(b.id).catch((e) => melden(fehlertext(e)))}>{b.datei_name}</button>
            {' · '}{Math.max(1, Math.round(b.groesse / 1024))} KB · hochgeladen von {b.erstellt_von_name ?? '–'} am {zeit(b.erstellt_am)}
          </div>
        </div>
        <div className="belegbetrag"><b>{b.netto != null ? eur2(b.netto) : '–'}</b><small className="mu">netto</small></div>
      </div>
      {b.doppelt_in && b.status === 'offen' && <p className="hinweis klein">Möglicherweise doppelt: Rechnung {b.rechnungsnr} steht schon in {b.doppelt_in}.</p>}

      {b.status === 'offen' && darf && (<>
        <div className="belegfelder">
          <label>Lieferant<input value={w.lieferant_name} onChange={setze('lieferant_name')} /></label>
          <label>Rechnungsnr.<input value={w.rechnungsnr} onChange={setze('rechnungsnr')} /></label>
          <label>Rechnungsdatum<input type="date" value={w.datum} onChange={setze('datum')} /></label>
          <label>Netto (EUR) *<input type="number" step="0.01" min="0.01" inputMode="decimal" value={w.netto} onChange={setze('netto')} /></label>
          <label>MwSt %<input type="number" step="0.1" min="0" max="100" value={w.mwst_satz} onChange={setze('mwst_satz')} /></label>
          <label>Brutto<output className="mu">{brutto ? eur2(brutto) : '–'}</output></label>
          <label>Projekt *<select value={w.projekt_id} onChange={setze('projekt_id')}>
            <option value="">– Projekt wählen –</option>{projekte.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
          <label>Auftrag<select value={w.auftrag_id} onChange={setze('auftrag_id')} disabled={!w.projekt_id}>
            <option value="">– ohne Auftrag –</option>
            {auftraege.map((a) => <option key={a.id} value={a.id}>{a.auftragsnr} · {a.beschreibung} · {eur(a.betrag)}</option>)}</select></label>
          <label>Kostenart<select value={w.kostenart} onChange={setze('kostenart')}>
            <option value="">–</option>{kostenarten.map((k) => <option key={k}>{k}</option>)}</select></label>
          <label className="breit">Leistung<input value={w.beschreibung} onChange={setze('beschreibung')} placeholder="z. B. Flyer DIN A5, 2.000 Stück" /></label>
        </div>
        <div className="knopfzeile" style={{ marginTop: 8, marginBottom: 0 }}>
          {auftraege.find((a) => a.id === w.auftrag_id && a.zahlweg !== 'rechnung') && (
            <span className="mu klein">Der Auftrag wird damit abgeschlossen (bezahlt per {ZAHLWEGE[auftraege.find((a) => a.id === w.auftrag_id)!.zahlweg!]}).</span>)}
          <span style={{ flex: 1 }} />
          <button className="btn" disabled={laeuft} onClick={() => tun(() => api('PATCH', `/belege/${b.id}`, { verworfen: true }), 'Beleg verworfen')}>Verwerfen</button>
          <button className="btn pri" disabled={laeuft || !w.projekt_id || !(netto > 0)} onClick={zuordnen}>Zuordnen</button>
        </div>
      </>)}

      {b.status === 'zugeordnet' && (
        <p className="mu klein" style={{ margin: '6px 0 0' }}>
          Zugeordnet zu <button className="lnk" onClick={() => onProjekt(b.zugeordnet_projekt_id!)}>{b.zugeordnet_projekt}</button>
          {b.zugeordnet_auftragsnr && ` · Auftrag ${b.zugeordnet_auftragsnr}`}
          {b.zugeordnet_von_name && ` · von ${b.zugeordnet_von_name}`}{b.zugeordnet_am && ` am ${zeit(b.zugeordnet_am)}`}
        </p>
      )}
      {b.status === 'verworfen' && darf && (
        <div className="knopfzeile" style={{ marginTop: 6, marginBottom: 0 }}>
          <span style={{ flex: 1 }} />
          <button className="btn gefahr" disabled={laeuft} onClick={() => confirm('Beleg endgültig löschen?') && tun(() => api('DELETE', `/belege/${b.id}`), 'Beleg gelöscht')}>Löschen</button>
          <button className="btn" disabled={laeuft} onClick={() => tun(() => api('PATCH', `/belege/${b.id}`, { verworfen: false }), 'Beleg wieder offen')}>Wieder öffnen</button>
        </div>
      )}
    </article>
  );
}
