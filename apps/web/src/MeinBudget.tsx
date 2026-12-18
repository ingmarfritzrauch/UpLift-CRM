import { FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import {
  api, ApiFehler, belegAnsehen, bonHochladen, BonVorschlag, eur, eur2, Mandant, MeinBudgetStand, MeinPosten, MeinProjekt, tag, Zahlweg, ZAHLWEGE,
} from './api';

/**
 * Mein Budget (fürs Handy): je Projekt mein Anteil mit Ampel – verplant, ausgegeben, frei.
 * Ausgaben erfasse ich mit Foto vom Kassenbon (die KI liest die Angaben) oder ohne Beleg; vor dem Einkauf kann ich ankündigen.
 */

const fehlertext = (e: unknown) => (e instanceof ApiFehler ? e.message : 'Aktion fehlgeschlagen');
const AMPEL_TEXT = { gruen: 'im Rahmen', gelb: 'ab 80 % verbraucht', rot: 'Anteil ausgeschöpft', grau: 'kein Anteil festgelegt' };

/** Fotos vom Handy verkleinern (lange Seite 2000 px, JPEG): schneller hochgeladen, gut lesbar für die KI. PDFs bleiben, wie sie sind. */
async function verkleinern(datei: File): Promise<File> {
  if (!datei.type.startsWith('image/') || datei.size < 1_500_000) return datei;
  try {
    const bild = await createImageBitmap(datei);
    const f = Math.min(1, 2000 / Math.max(bild.width, bild.height));
    const c = document.createElement('canvas');
    c.width = Math.round(bild.width * f);
    c.height = Math.round(bild.height * f);
    c.getContext('2d')!.drawImage(bild, 0, 0, c.width, c.height);
    const blob = await new Promise<Blob | null>((r) => c.toBlob(r, 'image/jpeg', 0.85));
    return blob ? new File([blob], datei.name.replace(/\.\w+$/, '') + '.jpg', { type: 'image/jpeg' }) : datei;
  } catch {
    return datei;
  }
}

export function Ampelbalken({ anteil, ausgegeben, verplant }: { anteil: number | null; ausgegeben: number; verplant: number }) {
  const max = Math.max(anteil ?? 0, ausgegeben + verplant) || 1;
  const w = (v: number) => `${(v / max) * 100}%`;
  return (
    <div className="kbalken" role="img" aria-label={`Ausgegeben ${eur(ausgegeben)}, verplant ${eur(verplant)}${anteil != null ? ` von ${eur(anteil)}` : ''}`}>
      {ausgegeben > 0 && <i className="k-ist" style={{ width: w(ausgegeben) }} />}
      {verplant > 0 && <i className="k-offen" style={{ width: w(verplant) }} />}
      {anteil != null && anteil > 0 && ausgegeben + verplant > anteil && <b className="kmarke" style={{ left: w(anteil) }} />}
    </div>
  );
}

type Dialog = { art: 'ausgabe'; bon?: { beleg_id: string; datei_name: string; vorschlag: BonVorschlag | null; hinweis?: string }; auftrag?: MeinPosten; projekt?: string }
  | { art: 'ankuendigung'; projekt?: string };

export function MeinBudget({ mandant, melden }: { mandant: Mandant; melden: (s: string) => void }) {
  const [d, setD] = useState<MeinBudgetStand | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [laedt, setLaedt] = useState(false);
  const foto = useRef<HTMLInputElement>(null);
  const fotoFuer = useRef<{ auftrag?: MeinPosten; projekt?: string }>({});

  const laden = useCallback(async () => {
    try { setD(await api<MeinBudgetStand>('GET', `/mein-budget?mandant=${mandant.id}`)); setFehler(null); } catch (e) { setFehler(fehlertext(e)); }
  }, [mandant.id]);
  useEffect(() => { void laden(); }, [laden]);

  function fotografieren(f: { auftrag?: MeinPosten; projekt?: string } = {}) {
    fotoFuer.current = f;
    foto.current?.click();
  }
  async function bonGewaehlt(datei: File | undefined) {
    if (!datei) return;
    setLaedt(true);
    try {
      const b = await bonHochladen(mandant.id, await verkleinern(datei));
      const hinweis = b.ki_fehler ?? (!b.ki ? 'Das Auslesen per KI ist noch nicht eingerichtet. Bitte die Angaben eintragen.'
        : !b.vorschlag ? 'Der Bon war nicht lesbar. Bitte die Angaben eintragen.' : undefined);
      setDialog({ art: 'ausgabe', bon: { ...b, hinweis }, ...fotoFuer.current });
    } catch (e) { melden(fehlertext(e)); } finally {
      setLaedt(false);
      if (foto.current) foto.current.value = '';
    }
  }
  async function stornieren(a: MeinPosten) {
    if (!confirm(`Ankündigung „${a.beschreibung}“ stornieren? Es wurde nichts ausgegeben.`)) return;
    try { setD(await api<MeinBudgetStand>('POST', `/mein-budget/ankuendigung/${a.id}/storno`)); melden('Storniert'); } catch (e) { melden(fehlertext(e)); }
  }

  if (fehler) return <section><h1>Mein Budget</h1><p className="fehler">{fehler}</p></section>;
  if (!d) return <p className="leer">Lädt …</p>;
  const aktiv = d.projekte.filter((p) => p.status !== 'abgeschlossen' || Number(p.verplant) > 0);
  const warn = d.projekte.filter((p) => d.hinweise.includes(p.projekt_id));

  return (
    <section className="meinbudget">
      <div className="kopfzeile">
        <div><h1>Mein Budget</h1><p className="mu">{mandant.name} · deine Anteile an Projektbudgets</p></div>
      </div>
      <input ref={foto} type="file" accept="image/*,application/pdf" capture="environment" hidden onChange={(e) => void bonGewaehlt(e.target.files?.[0])} />

      {!d.projekte.length ? (
        <p className="leer">Du hast noch keinen Budgetanteil in einem Projekt. Den vergibt die Projektleitung im Projekt unter „Kosten &amp; Budget“.</p>
      ) : (<>
        <div className="mb-knoepfe">
          <button className="btn pri gross" disabled={laedt} onClick={() => fotografieren()}>{laedt ? 'Bon wird gelesen …' : '📷 Kassenbon fotografieren'}</button>
          <button className="btn gross" onClick={() => setDialog({ art: 'ausgabe' })}>✎ Ausgabe ohne Beleg</button>
          <button className="btn gross" onClick={() => setDialog({ art: 'ankuendigung' })}>＋ Ausgabe ankündigen</button>
        </div>

        {warn.map((p) => (
          <p key={p.projekt_id} className={`mb-hinweis ${p.ampel}`}>
            {p.ampel === 'rot' ? `„${p.projekt}“: Dein Anteil ist ausgeschöpft (${p.prozent ?? '–'} %). Bitte vor weiteren Ausgaben mit ${p.projektleitung ?? 'der Projektleitung'} sprechen.`
              : `„${p.projekt}“: ${p.prozent} % deines Anteils sind verbraucht oder verplant. Noch frei: ${eur(p.frei)}.`}
          </p>
        ))}

        <div className="mb-projekte">
          {aktiv.map((p) => <Projektkachel key={p.projekt_id} p={p} onFoto={() => fotografieren({ projekt: p.projekt_id })}
            onOhne={() => setDialog({ art: 'ausgabe', projekt: p.projekt_id })} onAnkuendigen={() => setDialog({ art: 'ankuendigung', projekt: p.projekt_id })} />)}
        </div>

        <h3 className="kh">Angekündigt, Beleg fehlt noch</h3>
        {!d.ankuendigungen.length ? <p className="leer">Keine offenen Ankündigungen.</p> : (
          <ul className="mb-liste">
            {d.ankuendigungen.map((a) => (
              <li key={a.id} className={a.beleg_fehlt ? 'warn' : ''}>
                <div>
                  <b>{a.beschreibung}</b> <span className="mu">{a.haendler}</span>
                  <div className="mu klein">{a.projekt} · {tag(a.datum)}{a.erfasst_von ? ` · von ${a.erfasst_von}` : ''} · {ZAHLWEGE[a.zahlweg ?? 'auslage']}</div>
                  {a.status === 'beantragt' && <span className="chip wartet">wartet auf Freigabe</span>}
                  {a.beleg_fehlt && <span className="chip warn">Beleg fehlt seit {tag(a.erwartet)}</span>}
                </div>
                <div className="mb-betrag">{eur2(a.betrag)}</div>
                <div className="mb-aktionen">
                  {a.status === 'freigegeben' && <>
                    <button className="btn klein pri" onClick={() => fotografieren({ auftrag: a, projekt: a.projekt_id })}>📷 Bon</button>
                    <button className="btn klein" onClick={() => setDialog({ art: 'ausgabe', auftrag: a, projekt: a.projekt_id })}>Ohne Beleg</button>
                  </>}
                  <button className="lnk klein" onClick={() => void stornieren(a)}>Stornieren</button>
                </div>
              </li>
            ))}
          </ul>
        )}

        <h3 className="kh">Meine letzten Ausgaben</h3>
        {!d.ausgaben.length ? <p className="leer">Noch keine Ausgaben erfasst.</p> : (
          <ul className="mb-liste">
            {d.ausgaben.map((a) => (
              <li key={a.id}>
                <div>
                  <b>{a.beschreibung || a.haendler || 'Ausgabe'}</b> {a.beschreibung && <span className="mu">{a.haendler}</span>}
                  <div className="mu klein">{a.projekt} · {tag(a.datum)}{a.ankuendigung ? ` · ersetzt „${a.ankuendigung}“` : ''}</div>
                </div>
                <div className="mb-betrag">{eur2(a.brutto ?? a.betrag)}<div className="mu klein">netto {eur2(a.betrag)}</div></div>
                <div className="mb-aktionen">
                  {a.beleg_id ? <button className="lnk" onClick={() => belegAnsehen(a.beleg_id!).catch((e) => melden(fehlertext(e)))}>📎 Bon</button>
                    : <span className="chip" title="Ohne Beleg erfasst">ohne Beleg</span>}
                </div>
              </li>
            ))}
          </ul>
        )}
      </>)}

      {dialog?.art === 'ausgabe' && <AusgabeDialog d={d} start={dialog} onAbbrechen={() => setDialog(null)}
        onGespeichert={(neu) => { setD(neu); setDialog(null); melden('Ausgabe erfasst'); }} />}
      {dialog?.art === 'ankuendigung' && <AnkuendigungDialog d={d} projekt={dialog.projekt} onAbbrechen={() => setDialog(null)}
        onGespeichert={(neu) => { setD(neu); setDialog(null); melden('Angekündigt'); }} />}
    </section>
  );
}

function Projektkachel({ p, onFoto, onOhne, onAnkuendigen }: { p: MeinProjekt; onFoto: () => void; onOhne: () => void; onAnkuendigen: () => void }) {
  const anteil = p.anteil == null ? null : Number(p.anteil);
  return (
    <div className={`karte mb-projekt ${p.ampel}`}>
      <div className="mb-kopf">
        <span className={`ampel ${p.ampel}`} title={AMPEL_TEXT[p.ampel]} aria-label={AMPEL_TEXT[p.ampel]} />
        <div><b>{p.projekt}</b><div className="mu klein">{p.projektleitung ? `Projektleitung ${p.projektleitung}` : ''}{p.notiz ? ` · ${p.notiz}` : ''}</div></div>
        <div className="mb-prozent">{p.prozent != null ? `${p.prozent} %` : ''}</div>
      </div>
      <Ampelbalken anteil={anteil} ausgegeben={Number(p.ausgegeben)} verplant={Number(p.verplant)} />
      <dl className="mb-zahlen">
        <div><dt>Mein Anteil</dt><dd>{eur(p.anteil)}</dd></div>
        <div><dt>Verplant</dt><dd>{eur(p.verplant)}</dd></div>
        <div><dt>Ausgegeben</dt><dd>{eur(p.ausgegeben)}</dd></div>
        <div><dt>Frei</dt><dd className={p.frei != null && Number(p.frei) < 0 ? 'warn' : 'gut'}>{p.frei == null ? '–' : eur(p.frei)}</dd></div>
      </dl>
      {(Number(p.beantragt) > 0 || p.belege_fehlen > 0) && (
        <p className="mu klein" style={{ margin: 0 }}>
          {[Number(p.beantragt) > 0 ? `${eur(p.beantragt)} warten auf Freigabe` : '', p.belege_fehlen ? `${p.belege_fehlen} Beleg${p.belege_fehlen === 1 ? '' : 'e'} fehlen` : '']
            .filter(Boolean).join(' · ')}
        </p>
      )}
      {p.status !== 'abgeschlossen' && (
        <div className="mb-kleinknoepfe">
          <button className="lnk" onClick={onFoto}>📷 Bon</button>
          <button className="lnk" onClick={onOhne}>Ohne Beleg</button>
          <button className="lnk" onClick={onAnkuendigen}>Ankündigen</button>
        </div>
      )}
    </div>
  );
}

function ProjektWahl({ d, wert, onWahl }: { d: MeinBudgetStand; wert: string; onWahl: (id: string) => void }) {
  const offen = d.projekte.filter((p) => p.status !== 'abgeschlossen');
  return (
    <label>Projekt *
      <select name="projekt_id" required value={wert} onChange={(e) => onWahl(e.target.value)}>
        {offen.length !== 1 && <option value="">– wählen –</option>}
        {offen.map((p) => <option key={p.projekt_id} value={p.projekt_id}>{p.projekt} · frei {eur(p.frei)}</option>)}
      </select>
    </label>
  );
}

function AusgabeDialog({ d, start, onAbbrechen, onGespeichert }: {
  d: MeinBudgetStand; start: Extract<Dialog, { art: 'ausgabe' }>; onAbbrechen: () => void; onGespeichert: (d: MeinBudgetStand) => void;
}) {
  const v = start.bon?.vorschlag;
  const offen = d.projekte.filter((p) => p.status !== 'abgeschlossen');
  const [projekt, setProjekt] = useState(start.projekt ?? start.auftrag?.projekt_id ?? (offen.length === 1 ? offen[0].projekt_id : ''));
  const [auftrag, setAuftrag] = useState(start.auftrag?.id ?? '');
  const [brutto, setBrutto] = useState(v?.brutto != null ? String(v.brutto) : '');
  const [mwst, setMwst] = useState(v?.mwst_satz != null ? String(v.mwst_satz) : '22');
  const [fehler, setFehler] = useState<string | null>(null);
  const [laeuft, setLaeuft] = useState(false);
  const ank = d.ankuendigungen.filter((a) => a.projekt_id === projekt && a.status === 'freigegeben');
  const netto = brutto ? Number(brutto.replace(',', '.')) / (1 + Number(mwst || 0) / 100) : 0;

  async function absenden(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.currentTarget));
    setLaeuft(true);
    try {
      onGespeichert(await api<MeinBudgetStand>('POST', '/mein-budget/ausgabe', {
        ...f, projekt_id: projekt, auftrag_id: auftrag || null, brutto: brutto.replace(',', '.'), mwst_satz: mwst || null,
        beleg_id: start.bon?.beleg_id ?? null,
      }));
    } catch (err) { setFehler(fehlertext(err)); } finally { setLaeuft(false); }
  }

  return (
    <div className="dialog-hg" onMouseDown={(e) => e.target === e.currentTarget && onAbbrechen()}>
      <form className="dialog" onSubmit={absenden}>
        <h2>{start.bon ? 'Kassenbon zuordnen' : 'Ausgabe ohne Beleg'}</h2>
        {start.bon && (
          <p className="mu klein" style={{ margin: 0 }}>
            📎 {start.bon.datei_name} liegt im Belegeingang. {v && !start.bon.hinweis ? 'Die KI hat die Angaben ausgelesen, bitte kurz prüfen.' : ''}
          </p>
        )}
        {start.bon?.hinweis && <p className="hinweis klein" style={{ margin: 0 }}>{start.bon.hinweis}</p>}
        {!start.bon && <p className="mu klein" style={{ margin: 0 }}>Zählt sofort im Budget. Kommt der Bon doch noch, gib ihn der Buchhaltung.</p>}
        <ProjektWahl d={d} wert={projekt} onWahl={(id) => { setProjekt(id); setAuftrag(''); }} />
        {ank.length > 0 && (
          <label>Ersetzt Ankündigung
            <select value={auftrag} onChange={(e) => setAuftrag(e.target.value)}>
              <option value="">– keine –</option>
              {ank.map((a) => <option key={a.id} value={a.id}>{a.beschreibung} · {eur(a.betrag)} · {tag(a.datum)}</option>)}
            </select>
          </label>
        )}
        <div className="zwei">
          <label>Betrag brutto (EUR) *<input type="number" step="0.01" min="0.01" required inputMode="decimal" value={brutto}
            onChange={(e) => setBrutto(e.target.value)} autoFocus={!start.bon} /></label>
          <label>MwSt %<input type="number" step="0.1" min="0" max="100" value={mwst} onChange={(e) => setMwst(e.target.value)} /></label>
        </div>
        {netto > 0 && <p className="mu klein" style={{ margin: 0 }}>Im Budget zählt netto: {eur2(netto)}</p>}
        <div className="zwei">
          <label>Händler<input name="haendler" defaultValue={v?.haendler ?? start.auftrag?.haendler ?? ''} /></label>
          <label>Datum<input type="date" name="datum" defaultValue={v?.datum ?? new Date().toISOString().slice(0, 10)} /></label>
        </div>
        <label>Was wurde gekauft?<input name="beschreibung" defaultValue={v?.beschreibung ?? start.auftrag?.beschreibung ?? ''} /></label>
        <label>Kostenart<select name="kostenart" defaultValue=""><option value="">–</option>{d.kostenarten.map((k) => <option key={k}>{k}</option>)}</select></label>
        {fehler && <p className="fehler">{fehler}</p>}
        <footer>
          <button type="button" className="btn" onClick={onAbbrechen}>{start.bon ? 'Später' : 'Abbrechen'}</button>
          <button className="btn pri" disabled={laeuft || !projekt}>{laeuft ? 'Speichert …' : 'Speichern'}</button>
        </footer>
      </form>
    </div>
  );
}

function AnkuendigungDialog({ d, projekt: start, onAbbrechen, onGespeichert }: {
  d: MeinBudgetStand; projekt?: string; onAbbrechen: () => void; onGespeichert: (d: MeinBudgetStand) => void;
}) {
  const offen = d.projekte.filter((p) => p.status !== 'abgeschlossen');
  const [projekt, setProjekt] = useState(start ?? (offen.length === 1 ? offen[0].projekt_id : ''));
  const [fehler, setFehler] = useState<string | null>(null);
  const [laeuft, setLaeuft] = useState(false);

  async function absenden(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setLaeuft(true);
    try {
      onGespeichert(await api<MeinBudgetStand>('POST', '/mein-budget/ankuendigung', { ...Object.fromEntries(new FormData(e.currentTarget)), projekt_id: projekt }));
    } catch (err) { setFehler(fehlertext(err)); } finally { setLaeuft(false); }
  }

  return (
    <div className="dialog-hg" onMouseDown={(e) => e.target === e.currentTarget && onAbbrechen()}>
      <form className="dialog" onSubmit={absenden}>
        <h2>Ausgabe ankündigen</h2>
        <p className="mu klein" style={{ margin: 0 }}>Zählt sofort als verplant. Nach dem Einkauf den Bon fotografieren; nach einer Woche ohne Bon kommt eine Erinnerung.</p>
        <ProjektWahl d={d} wert={projekt} onWahl={setProjekt} />
        <label>Wofür? *<input name="beschreibung" required autoFocus placeholder="z. B. Baumarkt: Material Standbau" /></label>
        <div className="zwei">
          <label>Betrag ca. netto (EUR) *<input name="betrag" type="number" step="0.01" min="0.01" required inputMode="decimal" /></label>
          <label>Bezahlt mit<select name="zahlweg" defaultValue="auslage">
            {(Object.entries(ZAHLWEGE) as [Zahlweg, string][]).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
        </div>
        <label>Händler<input name="haendler" /></label>
        {fehler && <p className="fehler">{fehler}</p>}
        <footer>
          <button type="button" className="btn" onClick={onAbbrechen}>Abbrechen</button>
          <button className="btn pri" disabled={laeuft || !projekt}>{laeuft ? 'Speichert …' : 'Ankündigen'}</button>
        </footer>
      </form>
    </div>
  );
}
