import { FormEvent, useCallback, useEffect, useState } from 'react';
import {
  Aktivitaet, aktivitaetDateiLaden, Anfrage, AnfrageDetail, api, ApiFehler, Benutzer, eur, eur2, Firma, FirmaZeile, Ich, Mandant, ProjektAktivitaet,
  Projekt, tag, Verkauf, VerkaufAlternative, VerkaufDetail, VerkaufListenwerte, VerkaufStatus,
} from './api';
import { AktivitaetenTabelle, Dateiablage, MedienKacheln } from './Dateiablage';
import { Eintrag, Vorlage } from './Tagebuch';

const fehlertext = (e: unknown) => (e instanceof ApiFehler ? e.message : 'Aktion fehlgeschlagen');
const leerZuNull = (o: Record<string, FormDataEntryValue>) =>
  Object.fromEntries(Object.entries(o).map(([k, v]) => [k, typeof v === 'string' && v.trim() === '' ? null : v]));
const heute = () => new Date().toISOString().slice(0, 10);
const STATUS_NAME: Record<VerkaufStatus, string> = { offen: 'Offen', gewonnen: 'Verkauft', verloren: 'Verloren' };

const LEER: VerkaufListenwerte = { phasen: [], prozent: {}, verlust_kategorien: [], anfrage_kategorien: [], prioritaeten: [], anfrage_status: [] };
function useListenwerte() {
  const [w, setW] = useState<VerkaufListenwerte>(LEER);
  useEffect(() => { api<VerkaufListenwerte>('GET', '/verkaeufe/auswahl').then(setW).catch(() => undefined); }, []);
  return w;
}

/** Firmen, Personen und Kundenkonten der gewählten Firma, Projekte und Benutzer des Mandanten für die Auswahlfelder. */
function useStamm(mandant: Mandant, firmaId: string) {
  const [firmen, setFirmen] = useState<FirmaZeile[]>([]);
  const [firma, setFirma] = useState<Firma | null>(null);
  const [projekte, setProjekte] = useState<Projekt[]>([]);
  const [benutzer, setBenutzer] = useState<Benutzer[]>([]);
  const [verkaeufe, setVerkaeufe] = useState<Verkauf[]>([]);
  useEffect(() => {
    api<FirmaZeile[]>('GET', `/firmen?mandant=${mandant.id}`).then((l) => setFirmen(l.filter((f) => !f.freigegeben))).catch(() => undefined);
    api<Projekt[]>('GET', `/projekte?mandant=${mandant.id}`).then(setProjekte).catch(() => undefined);
    api<Benutzer[]>('GET', `/benutzer?mandant=${mandant.id}`).then(setBenutzer).catch(() => undefined);
    api<Verkauf[]>('GET', `/verkaeufe?mandant=${mandant.id}`).then(setVerkaeufe).catch(() => undefined);
  }, [mandant.id]);
  useEffect(() => {
    if (!firmaId) { setFirma(null); return; }
    api<Firma>('GET', `/firmen/${firmaId}`).then(setFirma).catch(() => setFirma(null));
  }, [firmaId]);
  return { firmen, firma, projekte, benutzer, verkaeufe };
}

/** Firma und Kontaktperson (Person nur aus der gewählten Firma). */
function FirmaPerson({ stamm, firmaId, setFirmaId, personId }: {
  stamm: ReturnType<typeof useStamm>; firmaId: string; setFirmaId: (id: string) => void; personId?: string | null;
}) {
  return (
    <div className="zwei">
      <label>Firma<select name="firma_id" value={firmaId} onChange={(e) => setFirmaId(e.target.value)}>
        <option value="">–</option>{stamm.firmen.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}</select></label>
      <label>Kontaktperson<select name="person_id" defaultValue={personId ?? ''} key={`${firmaId}-${stamm.firma?.id ?? ''}`} disabled={!firmaId}>
        <option value="">–</option>
        {(stamm.firma?.personen ?? []).filter((p) => !p.ausgeschieden || p.id === personId)
          .map((p) => <option key={p.id} value={p.id}>{[p.vorname, p.nachname].filter(Boolean).join(' ')}</option>)}</select></label>
    </div>
  );
}

/** Aktivitäten-Bereich mit „+ Aktivität“ und Datei-Upload; öffnet Einträge im Tagebuch-Dialog. */
function Aktivitaeten({ ziel, id, aktivitaeten, vorlage, ich, mandant, darf, studio, melden, onGeaendert }: {
  ziel: 'verkauf' | 'anfrage'; id: string; aktivitaeten: ProjektAktivitaet[]; vorlage: Vorlage; ich: Ich; mandant: Mandant; darf: boolean;
  studio: boolean; melden: (s: string) => void; onGeaendert: () => void;
}) {
  const [ablage, setAblage] = useState(false);
  const [offen, setOffen] = useState<Aktivitaet | Vorlage | null>(null);
  return (
    <>
      <div className="kopfzeile">
        <h3 className="kh">Aktivitäten ({aktivitaeten.length})</h3>
        {darf && (
          <div className="aktionen">
            <button className="btn klein" onClick={() => setOffen({ ...vorlage, typ: 'telefonat', datum: heute() })}>+ Aktivität</button>
            <button className="btn klein" aria-expanded={ablage} onClick={() => setAblage(!ablage)}>⇪ Dateien oder Ordner</button>
          </div>
        )}
      </div>
      {ablage && <Dateiablage ziel={ziel} id={id} studio={studio} onFertig={(m) => { melden(m); setAblage(false); onGeaendert(); }} />}
      <AktivitaetenTabelle aktivitaeten={aktivitaeten} melden={melden} onGeaendert={onGeaendert} ichId={ich.id}
        leer="Noch keine Aktivitäten. Termine, Telefonate oder Dateien hier anlegen."
        onOeffnen={(a) => api<Aktivitaet>('GET', `/aktivitaeten/${a.id}`).then(setOffen).catch((e) => melden(fehlertext(e)))} />
      {offen && (
        <Eintrag wert={offen} mandant={mandant} ich={ich}
          onSchliessen={(g) => { setOffen(null); if (g) { melden(g); onGeaendert(); } }} />
      )}
    </>
  );
}

// ---------------------------------------------------------------- Verkäufe

export function Verkaufsliste({ mandant, onOeffnen, melden }: { mandant: Mandant; onOeffnen: (id: string) => void; melden: (s: string) => void }) {
  const [status, setStatus] = useState<VerkaufStatus | ''>('offen');
  const [zeilen, setZeilen] = useState<Verkauf[] | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const [neu, setNeu] = useState(false);
  const darf = mandant.rolle && mandant.rolle !== 'leser';
  useEffect(() => {
    setZeilen(null);
    api<Verkauf[]>('GET', `/verkaeufe?mandant=${mandant.id}${status ? `&status=${status}` : ''}`).then(setZeilen).catch((e) => setFehler(fehlertext(e)));
  }, [mandant.id, status]);
  const summe = (zeilen ?? []).reduce((s, v) => s + Number(v.umsatz ?? 0), 0);
  const gewichtet = (zeilen ?? []).reduce((s, v) => s + Number(v.umsatz ?? 0) * (v.wahrscheinlichkeit ?? 0) / 100, 0);
  return (
    <section>
      <div className="kopfzeile">
        <div><h1>Verkäufe</h1><p className="mu">{mandant.name}</p></div>
        <div className="aktionen">
          <div className="segmente" role="radiogroup" aria-label="Status">
            {([['offen', 'Offen'], ['gewonnen', 'Verkauft'], ['verloren', 'Verloren'], ['', 'Alle']] as const).map(([k, l]) => (
              <button key={k} type="button" role="radio" aria-checked={status === k} onClick={() => setStatus(k)}>{l}</button>
            ))}
          </div>
          {darf && <button className="btn pri" onClick={() => setNeu(true)}>+ Verkauf</button>}
        </div>
      </div>
      {fehler && <p className="fehler">{fehler}</p>}
      {zeilen && !zeilen.length && <p className="leer">Keine Verkäufe.</p>}
      {zeilen && zeilen.length > 0 && (
        <div className="karte liste tabellenrahmen">
          <VerkaeufeTabelle zeilen={zeilen} onOeffnen={onOeffnen}
            fuss={<tr><td colSpan={3}>{zeilen.length} Verkäufe{status === 'offen' ? ` · gewichtet ${eur(gewichtet)}` : ''}</td><td className="rechts"><b>{eur(summe)}</b></td><td colSpan={3} /></tr>} />
        </div>
      )}
      {neu && <NeuerVerkauf mandant={mandant} onAbbrechen={() => setNeu(false)} onAngelegt={(id) => { setNeu(false); melden('Verkauf angelegt'); onOeffnen(id); }} />}
    </section>
  );
}

export function VerkaeufeTabelle({ zeilen, onOeffnen, fuss }: { zeilen: Verkauf[]; onOeffnen: (id: string) => void; fuss?: React.ReactNode }) {
  return (
    <table className="karten">
      <thead><tr><th>Titel</th><th>Firma</th><th>Stufe</th><th className="rechts">Umsatz</th><th className="rechts">%</th><th>Abschluss bis</th><th>Verkäufer</th></tr></thead>
      <tbody>
        {zeilen.map((v) => (
          <tr key={v.id} onClick={() => onOeffnen(v.id)} tabIndex={0} onKeyDown={(e) => e.key === 'Enter' && onOeffnen(v.id)} className={v.status !== 'offen' ? 'aus' : ''}>
            <td className="kt"><b>{v.titel}</b>{v.projekt && <div className="mu klein">Projekt {v.projekt}</div>}</td>
            <td data-l="Firma">{v.firma ?? <span className="mu">–</span>}</td>
            <td data-l="Stufe">{v.phase}</td>
            <td className="rechts" data-l="Umsatz">{eur(v.umsatz)}</td>
            <td className="rechts" data-l="%">{v.wahrscheinlichkeit ?? ''}</td>
            <td data-l="Abschluss bis">{tag(v.abschluss_bis)}</td>
            <td data-l="Verkäufer">{v.besitzer ?? ''}</td>
          </tr>
        ))}
      </tbody>
      {fuss && <tfoot>{fuss}</tfoot>}
    </table>
  );
}

export function NeuerVerkauf({ mandant, firmaVorgabe, onAbbrechen, onAngelegt }: {
  mandant: Mandant; firmaVorgabe?: string; onAbbrechen: () => void; onAngelegt: (id: string) => void;
}) {
  const [firmaId, setFirmaId] = useState(firmaVorgabe ?? '');
  const stamm = useStamm(mandant, firmaId);
  const werte = useListenwerte();
  const [fehler, setFehler] = useState<string | null>(null);
  async function absenden(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    try {
      const r = await api<{ id: string }>('POST', '/verkaeufe', { ...leerZuNull(Object.fromEntries(new FormData(e.currentTarget))), mandant_id: mandant.id });
      onAngelegt(r.id);
    } catch (err) { setFehler(fehlertext(err)); }
  }
  return (
    <div className="dialog-hg" onMouseDown={(e) => e.target === e.currentTarget && onAbbrechen()}>
      <form className="dialog" onSubmit={absenden}>
        <h2>Neuer Verkauf in {mandant.kurz}</h2>
        <label>Titel *<input name="titel" required autoFocus /></label>
        <FirmaPerson stamm={stamm} firmaId={firmaId} setFirmaId={setFirmaId} />
        <div className="zwei">
          <label>Stufe<select name="phase" defaultValue="Anfangsphase">
            {werte.phasen.filter((p) => p !== 'verloren').map((p) => <option key={p}>{p}</option>)}</select></label>
          <label>Abschluss bis<input name="abschluss_bis" type="date" /></label>
        </div>
        <div className="zwei">
          <label>Betrag ohne Positionen (EUR)<input name="betrag" type="number" min="0" step="0.01" inputMode="decimal" /></label>
          <label>Projekt oder Kampagne<select name="projekt_id" defaultValue="">
            <option value="">–</option>{stamm.projekte.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
        </div>
        {fehler && <p className="fehler">{fehler}</p>}
        <footer>
          <button type="button" className="btn" onClick={onAbbrechen}>Abbrechen</button>
          <button className="btn pri">Anlegen</button>
        </footer>
      </form>
    </div>
  );
}

export function Verkaufskarte({ id, ich, mandant, onZurueck, onGeloescht, onAnfrage, melden }: {
  id: string; ich: Ich; mandant: Mandant; onZurueck: () => void; onGeloescht: () => void; onAnfrage: (id: string) => void;
  melden: (s: string) => void;
}) {
  const [v, setV] = useState<VerkaufDetail | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const [bearbeiten, setBearbeiten] = useState(false);
  const [positionen, setPositionen] = useState(false);
  const [verloren, setVerloren] = useState(false);
  const [firmaId, setFirmaId] = useState('');
  const werte = useListenwerte();
  const stamm = useStamm(mandant, firmaId);

  const laden = useCallback(async () => {
    try { const d = await api<VerkaufDetail>('GET', `/verkaeufe/${id}`); setV(d); setFirmaId(d.firma_id ?? ''); setFehler(null); } catch (e) {
      setFehler(e instanceof ApiFehler && e.status === 404 ? 'Diesen Verkauf gibt es nicht oder du darfst ihn nicht sehen.' : fehlertext(e));
    }
  }, [id]);
  useEffect(() => { void laden(); }, [laden]);

  async function aktion(fn: () => Promise<unknown>, ok: string) {
    try { await fn(); melden(ok); await laden(); return true; } catch (e) { melden(fehlertext(e)); return false; }
  }
  async function speichern(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const w = leerZuNull(Object.fromEntries(new FormData(e.currentTarget)));
    if (await aktion(() => api('PATCH', `/verkaeufe/${id}`, w), 'Gespeichert')) setBearbeiten(false);
  }
  async function loeschen() {
    if (!v || !confirm(`Verkauf „${v.titel}“ löschen?`)) return;
    try { await api('DELETE', `/verkaeufe/${id}`); onGeloescht(); } catch (e) { melden(fehlertext(e)); }
  }
  const stufe = (phase: string) => (phase === 'verloren' ? setVerloren(true) : void aktion(() => api('PATCH', `/verkaeufe/${id}`, { phase }), `Stufe: ${phase}`));

  if (fehler) return <section><button className="lnk" onClick={onZurueck}>‹ Zurück zur Liste</button><p className="fehler">{fehler}</p></section>;
  if (!v) return <p className="leer">Lädt …</p>;
  const r = v.rechte;
  const pi = werte.phasen.indexOf(v.phase);

  return (
    <section>
      <button className="lnk" onClick={onZurueck}>‹ Zurück zur Liste</button>
      <form className="karte" onSubmit={speichern}>
        <div className="kartenkopf">
          <div>
            <div className="mu klein">Verkauf</div>
            {bearbeiten ? <input className="kt" name="titel" defaultValue={v.titel} required aria-label="Titel" /> : <h1>{v.titel}</h1>}
            <div className="chips">
              <span className="mk" style={{ '--c': v.mandant_farbe } as React.CSSProperties}>{v.mandant_kurz}</span>
              <span className="chip">{STATUS_NAME[v.status]}</span>
              <span className="chip">{eur(v.umsatz)}{v.wahrscheinlichkeit != null && v.status === 'offen' ? ` · ${v.wahrscheinlichkeit} %` : ''}</span>
              {v.verlust_kategorie && <span className="chip warn">Verloren: {v.verlust_kategorie}{v.verlust_grund ? ` – ${v.verlust_grund}` : ''}</span>}
            </div>
          </div>
          <div className="aktionen">
            {bearbeiten ? (<>
              <button type="button" className="btn" onClick={() => { setBearbeiten(false); setFirmaId(v.firma_id ?? ''); }}>Abbrechen</button>
              <button className="btn pri">Speichern</button>
            </>) : (<>
              {r.bearbeiten && <button type="button" className="btn" onClick={() => setBearbeiten(true)}>Bearbeiten</button>}
              {r.loeschen && <button type="button" className="btn gefahr" onClick={loeschen}>Löschen</button>}
            </>)}
          </div>
        </div>
        {!bearbeiten && (
          <div className="stufen" role="group" aria-label="Stufe">
            {werte.phasen.map((p, i) => (
              <button type="button" key={p} disabled={!r.bearbeiten} aria-pressed={p === v.phase}
                className={p === v.phase ? (p === 'verloren' ? 'an verloren' : 'an') : i < pi && pi < 7 ? 'vorbei' : ''}
                onClick={() => p !== v.phase && stufe(p)}>{p}</button>
            ))}
          </div>
        )}
        {bearbeiten ? (
          <>
            <FirmaPerson stamm={stamm} firmaId={firmaId} setFirmaId={setFirmaId} personId={v.person_id} />
            <dl className="felder">
              <div><dt>Kundenkonto (ERP)</dt><dd><select name="kundenkonto_id" defaultValue={v.kundenkonto_id ?? ''} key={stamm.firma?.id ?? ''} disabled={!firmaId}>
                <option value="">–</option>{(stamm.firma?.kundenkonten ?? []).map((k) => <option key={k.id} value={k.id}>{k.gesellschaft} {k.nummer}{k.bereich ? ` · ${k.bereich}` : ''}</option>)}</select></dd></div>
              <div><dt>Projekt oder Kampagne</dt><dd><select name="projekt_id" defaultValue={v.projekt_id ?? ''}>
                <option value="">–</option>{stamm.projekte.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></dd></div>
              <div><dt>Fortschritt (%)</dt><dd><input type="number" min="0" max="100" name="wahrscheinlichkeit" defaultValue={v.wahrscheinlichkeit ?? ''} /></dd></div>
              <div><dt>Abschluss bis</dt><dd><input type="date" name="abschluss_bis" defaultValue={v.abschluss_bis ?? ''} /></dd></div>
              <div><dt>Betrag ohne Positionen (EUR)</dt><dd><input type="number" min="0" step="0.01" name="betrag" defaultValue={v.betrag ?? ''} /></dd></div>
              <div><dt>Verkäufer</dt><dd><select name="besitzer_id" defaultValue={v.besitzer_id ?? ''}>
                <option value="">–</option>{stamm.benutzer.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></dd></div>
            </dl>
            <label>Notiz<textarea name="notiz" rows={3} defaultValue={v.notiz ?? ''} /></label>
          </>
        ) : (
          <dl className="felder">
            <div><dt>Firma</dt><dd>{v.firma || '–'}</dd></div>
            <div><dt>Kontaktperson</dt><dd>{v.person || '–'}</dd></div>
            <div><dt>Kundenkonto (ERP)</dt><dd>{v.kundenkonto ? `${v.gesellschaft} ${v.kundenkonto}${v.preisliste ? ` · Preisliste ${v.preisliste}` : ''}` : '–'}</dd></div>
            <div><dt>Projekt oder Kampagne</dt><dd>{v.projekt || '–'}</dd></div>
            <div><dt>Abschluss bis</dt><dd>{tag(v.abschluss_bis) || '–'}</dd></div>
            <div><dt>Verkäufer</dt><dd>{v.besitzer || '–'}</dd></div>
            {v.notiz && <div><dt>Notiz</dt><dd>{v.notiz}</dd></div>}
          </dl>
        )}
      </form>

      <Angebot v={v} melden={melden} onBearbeiten={() => setPositionen(true)}
        onPdf={() => void aktion(() => api('POST', `/verkaeufe/${id}/angebot/pdf`), `Version ${v.naechste_version} abgeschlossen und als PDF in den Aktivitäten abgelegt`)}
        onReaktivieren={(n) => confirm(`Version ${n} wieder öffnen? Das aktuelle Angebot wird durch Version ${n} ersetzt. Beim nächsten PDF entsteht eine neue Version.`)
          && void aktion(() => api('POST', `/verkaeufe/${id}/versionen/${n}/reaktivieren`), `Version ${n} zum Bearbeiten geöffnet`)} />

      <div className="karte">
        <Aktivitaeten ziel="verkauf" id={v.id} aktivitaeten={v.aktivitaeten} ich={ich} mandant={mandant} darf={r.bearbeiten} studio melden={melden}
          onGeaendert={() => void laden()}
          vorlage={{ verkauf_id: v.id, firma_id: v.firma_id ?? undefined, person_id: v.person_id ?? undefined, projekt_id: v.projekt_id ?? undefined }} />
        {v.medien.length > 0 && <><h3 className="kh">Medien aus Studio ({v.medien.length})</h3><MedienKacheln medien={v.medien} /></>}
      </div>

      <div className="karte">
        <h3 className="kh">Anfragen ({v.anfragen.length})</h3>
        {!v.anfragen.length ? <p className="leer">Keine Anfragen zu diesem Verkauf.</p> : <AnfragenTabelle zeilen={v.anfragen} onOeffnen={onAnfrage} />}
      </div>

      {positionen && <AngebotDialog v={v} onAbbrechen={() => setPositionen(false)}
        onGespeichert={() => { setPositionen(false); melden('Angebot gespeichert'); void laden(); }} />}
      {verloren && (
        <div className="dialog-hg" onMouseDown={(e) => e.target === e.currentTarget && setVerloren(false)}>
          <form className="dialog" onSubmit={async (e) => {
            e.preventDefault();
            const f = Object.fromEntries(new FormData(e.currentTarget));
            if (await aktion(() => api('PATCH', `/verkaeufe/${id}`, { phase: 'verloren', ...leerZuNull(f) }), 'Als verloren abgeschlossen')) setVerloren(false);
          }}>
            <h2>Verkauf verloren</h2>
            <p className="mu">„{v.titel}“ wird als verloren abgeschlossen. Bitte den Grund angeben.</p>
            <fieldset className="radios"><legend>Grund-Kategorie *</legend>
              {werte.verlust_kategorien.map((g) => <label key={g} className="schalter"><input type="radio" name="verlust_kategorie" value={g} required /> {g}</label>)}
            </fieldset>
            <label>Grund (Bemerkung)<textarea name="verlust_grund" rows={2} /></label>
            <footer>
              <button type="button" className="btn" onClick={() => setVerloren(false)}>Abbrechen</button>
              <button className="btn pri">Als verloren abschließen</button>
            </footer>
          </form>
        </div>
      )}
    </section>
  );
}

function AlternativeTabelle({ a }: { a: VerkaufAlternative }) {
  return (
    <div className="tabellenrahmen"><table>
      <thead><tr><th>Artikel</th><th className="rechts">Menge</th><th className="rechts">Preis</th><th className="rechts">Summe</th></tr></thead>
      <tbody>{a.positionen.map((p, i) => p.ueberschrift
        ? <tr key={i} className="ueberschrift"><td colSpan={4}><b>{p.artikel}</b></td></tr>
        : <tr key={i}><td>{p.artikel}</td><td className="rechts">{Number(p.menge).toLocaleString('de-DE')}</td>
          <td className="rechts">{eur2(p.preis)}</td><td className="rechts">{eur2(p.summe ?? Number(p.menge) * Number(p.preis))}</td></tr>)}</tbody>
      <tfoot><tr><td colSpan={3}>Summe</td><td className="rechts"><b>{eur2(a.summe)}</b></td></tr></tfoot>
    </table></div>
  );
}

/** Angebot: aktuelle Fassung mit Alternativen, „Angebot als PDF erzeugen“ und abgeschlossene Versionen. */
function Angebot({ v, melden, onBearbeiten, onPdf, onReaktivieren }: {
  v: VerkaufDetail; melden: (s: string) => void; onBearbeiten: () => void; onPdf: () => void; onReaktivieren: (n: number) => void;
}) {
  const [zeige, setZeige] = useState<number | null>(null);
  const ed = v.rechte.bearbeiten;
  const hatPos = v.alternativen.some((a) => a.positionen.some((p) => !p.ueberschrift));
  const gezeigt = zeige != null ? v.versionen.find((x) => x.nummer === zeige) : null;
  const alts = gezeigt ? gezeigt.inhalt : v.alternativen;
  return (
    <div className="karte">
      <div className="kopfzeile">
        <h3 className="kh">Angebot</h3>
        {v.versionen.length > 0 && (
          <div className="segmente" role="radiogroup" aria-label="Version">
            <button type="button" role="radio" aria-checked={zeige == null} onClick={() => setZeige(null)}>Version {v.naechste_version} (in Bearbeitung)</button>
            {v.versionen.map((x) => <button type="button" key={x.nummer} role="radio" aria-checked={zeige === x.nummer} onClick={() => setZeige(x.nummer)}>Version {x.nummer}</button>)}
          </div>
        )}
      </div>
      {gezeigt ? (
        <div className="vsel">
          <span>📄 <b>Version {gezeigt.nummer}</b> · abgeschlossen am {tag(gezeigt.abgeschlossen_am.slice(0, 10))}{gezeigt.abgeschlossen_von ? ` von ${gezeigt.abgeschlossen_von}` : ''}
            {gezeigt.basis ? ` · basiert auf Version ${gezeigt.basis}` : ''} · {eur(gezeigt.betrag)}</span>
          <span className="aktionen">
            {gezeigt.aktivitaet_id && gezeigt.datei_name && <button className="btn klein" onClick={() =>
              aktivitaetDateiLaden(gezeigt.aktivitaet_id!, gezeigt.datei_name!).catch((e) => melden(fehlertext(e)))}>PDF ansehen</button>}
            {ed && <button className="btn klein pri" onClick={() => { onReaktivieren(gezeigt.nummer); setZeige(null); }}
              title="Öffnet diese Version zum Bearbeiten. Beim nächsten PDF entsteht eine neue Version.">Version {gezeigt.nummer} reaktivieren und bearbeiten</button>}
          </span>
        </div>
      ) : (
        <div className="vsel">
          <span>Version {v.naechste_version} in Bearbeitung{v.version_basis ? ` · basiert auf Version ${v.version_basis}` : ''}</span>
          {ed && <span className="aktionen">
            <button className="btn klein" onClick={onBearbeiten}>Positionen bearbeiten</button>
            <button className="btn klein pri" disabled={!hatPos} onClick={onPdf}
              title="Erzeugt das Angebot als PDF, legt es in den Aktivitäten ab und schließt die Version ab">Angebot als PDF erzeugen</button>
          </span>}
        </div>
      )}
      {!alts.length ? <p className="leer">Noch keine Angebotspositionen. Ohne Positionen zählt der Betrag ({eur(v.betrag)}).</p>
        : alts.map((a, i) => (
          <div key={i} className={`alternative${a.favorit ? ' fav' : ''}`}>
            {(alts.length > 1 || a.name !== 'Angebot') && <div className="kopfzeile"><b>{a.name}</b>{a.favorit && alts.length > 1 && <span className="chip">★ favorisiert</span>}</div>}
            <AlternativeTabelle a={a} />
          </div>
        ))}
    </div>
  );
}

type Zeile = { artikel: string; menge: string; preis: string; ueberschrift: boolean };
type Alt = { name: string; favorit: boolean; zeilen: Zeile[] };

function AngebotDialog({ v, onAbbrechen, onGespeichert }: { v: VerkaufDetail; onAbbrechen: () => void; onGespeichert: () => void }) {
  const [alts, setAlts] = useState<Alt[]>(() => (v.alternativen.length ? v.alternativen : [{ name: 'Angebot', favorit: true, summe: 0, positionen: [] }])
    .map((a) => ({ name: a.name, favorit: a.favorit, zeilen: a.positionen.length ? a.positionen.map((p) => ({ artikel: p.artikel, menge: String(Number(p.menge)),
      preis: String(Number(p.preis)), ueberschrift: p.ueberschrift })) : [{ artikel: '', menge: '1', preis: '0', ueberschrift: false }] })));
  const [ak, setAk] = useState(0);
  const [fehler, setFehler] = useState<string | null>(null);
  const zahl = (x: string) => Number(x.replace(',', '.')) || 0;
  const alt = alts[ak];
  const setAlt = (f: (a: Alt) => Alt) => setAlts((l) => l.map((a, i) => (i === ak ? f(a) : a)));
  const setze = (i: number, k: keyof Zeile, w: string) => setAlt((a) => ({ ...a, zeilen: a.zeilen.map((z, j) => (j === i ? { ...z, [k]: w } : z)) }));
  const schieben = (i: number, d: number) => setAlt((a) => {
    const z = [...a.zeilen]; const j = i + d; if (j < 0 || j >= z.length) return a; [z[i], z[j]] = [z[j], z[i]]; return { ...a, zeilen: z };
  });
  async function speichern(e: FormEvent) {
    e.preventDefault();
    try {
      await api('PUT', `/verkaeufe/${v.id}/angebot`, { alternativen: alts.map((a) => ({ name: a.name, favorit: a.favorit,
        positionen: a.zeilen.filter((z) => z.artikel.trim()).map((z) => ({ artikel: z.artikel, ueberschrift: z.ueberschrift,
          menge: z.ueberschrift ? 0 : zahl(z.menge), preis: z.ueberschrift ? 0 : zahl(z.preis) })) })).filter((a) => a.positionen.length) });
      onGespeichert();
    } catch (err) { setFehler(fehlertext(err)); }
  }
  const summe = alt.zeilen.filter((z) => !z.ueberschrift).reduce((s, z) => s + zahl(z.menge) * zahl(z.preis), 0);
  return (
    <div className="dialog-hg" onMouseDown={(e) => e.target === e.currentTarget && onAbbrechen()}>
      <form className="dialog breit" onSubmit={speichern}>
        <h2>Angebot bearbeiten · Version {v.naechste_version}</h2>
        <div className="chips">
          <div className="segmente" role="tablist" aria-label="Alternativen">
            {alts.map((a, i) => <button type="button" role="tab" key={i} aria-selected={i === ak} onClick={() => setAk(i)}>{a.favorit ? '★ ' : ''}{a.name || `Alternative ${i + 1}`}</button>)}
          </div>
          {alts.length < 10 && <button type="button" className="btn klein" onClick={() => {
            setAlts((l) => [...l, { name: `Variante ${String.fromCharCode(65 + l.length)}`, favorit: false,
              zeilen: alt.zeilen.map((z) => ({ ...z })) }]); setAk(alts.length);
          }} title="Kopiert die aktuelle Alternative als Ausgangspunkt">+ Alternative</button>}
        </div>
        <div className="zwei">
          <label>Name der Alternative<input value={alt.name} onChange={(e) => setAlt((a) => ({ ...a, name: e.target.value }))} /></label>
          <div className="chips">
            <label className="schalter"><input type="radio" name="favorit" checked={alt.favorit}
              onChange={() => setAlts((l) => l.map((a, i) => ({ ...a, favorit: i === ak })))} /> Favorisiert (zählt als Umsatz)</label>
            {alts.length > 1 && <button type="button" className="btn klein gefahr" onClick={() => {
              setAlts((l) => { const r = l.filter((_, i) => i !== ak); if (!r.some((a) => a.favorit)) r[0].favorit = true; return r; }); setAk(0);
            }}>Alternative entfernen</button>}
          </div>
        </div>
        <div className="tabellenrahmen"><table>
          <thead><tr><th>Artikel / Überschrift</th><th className="rechts">Menge</th><th className="rechts">Preis (EUR)</th><th /></tr></thead>
          <tbody>{alt.zeilen.map((z, i) => (
            <tr key={i} className={z.ueberschrift ? 'ueberschrift' : ''}>
              <td colSpan={z.ueberschrift ? 3 : 1}><input value={z.artikel} onChange={(e) => setze(i, 'artikel', e.target.value)}
                aria-label={z.ueberschrift ? 'Überschrift' : 'Artikel'} placeholder={z.ueberschrift ? 'Überschrift / Thema' : 'Artikel'} /></td>
              {!z.ueberschrift && <>
                <td><input className="rechts" inputMode="decimal" value={z.menge} onChange={(e) => setze(i, 'menge', e.target.value)} aria-label="Menge" size={6} /></td>
                <td><input className="rechts" inputMode="decimal" value={z.preis} onChange={(e) => setze(i, 'preis', e.target.value)} aria-label="Preis" size={8} /></td>
              </>}
              <td className="nowrap">
                <button type="button" className="lnk" aria-label="Nach oben" onClick={() => schieben(i, -1)}>↑</button>
                <button type="button" className="lnk" aria-label="Nach unten" onClick={() => schieben(i, 1)}>↓</button>
                <button type="button" className="lnk" aria-label="Entfernen" onClick={() => setAlt((a) => ({ ...a, zeilen: a.zeilen.filter((_, j) => j !== i) }))}>×</button>
              </td>
            </tr>))}</tbody>
          <tfoot><tr><td colSpan={2}>
            <button type="button" className="btn klein" onClick={() => setAlt((a) => ({ ...a, zeilen: [...a.zeilen, { artikel: '', menge: '1', preis: '0', ueberschrift: false }] }))}>+ Position</button>{' '}
            <button type="button" className="btn klein" onClick={() => setAlt((a) => ({ ...a, zeilen: [...a.zeilen, { artikel: '', menge: '0', preis: '0', ueberschrift: true }] }))}>+ Überschrift</button>
          </td><td className="rechts"><b>{eur2(summe)}</b></td><td /></tr></tfoot>
        </table></div>
        {fehler && <p className="fehler">{fehler}</p>}
        <footer>
          <button type="button" className="btn" onClick={onAbbrechen}>Abbrechen</button>
          <button className="btn pri">Speichern</button>
        </footer>
      </form>
    </div>
  );
}

// ---------------------------------------------------------------- Anfragen

export function AnfragenTabelle({ zeilen, onOeffnen }: { zeilen: Anfrage[]; onOeffnen: (id: string) => void }) {
  return (
    <div className="tabellenrahmen">
      <table className="karten">
        <thead><tr><th>Betreff</th><th>Firma</th><th>Kategorie</th><th>Priorität</th><th>Status</th><th>Eingang</th></tr></thead>
        <tbody>{zeilen.map((a) => (
          <tr key={a.id} onClick={() => onOeffnen(a.id)} tabIndex={0} onKeyDown={(e) => e.key === 'Enter' && onOeffnen(a.id)} className={a.status === 'Erledigt' ? 'aus' : ''}>
            <td className="kt"><b>{a.betreff}</b>{a.verkauf && <div className="mu klein">Verkauf {a.verkauf}</div>}</td>
            <td data-l="Firma">{a.firma ?? <span className="mu">–</span>}</td>
            <td data-l="Kategorie">{a.kategorie}</td>
            <td data-l="Priorität">{a.prioritaet === 'Hoch' ? <span className="chip warn">Hoch</span> : a.prioritaet}</td>
            <td data-l="Status">{a.status}</td>
            <td data-l="Eingang">{tag(a.eingang)}</td>
          </tr>))}</tbody>
      </table>
    </div>
  );
}

export function Anfragenliste({ mandant, onOeffnen, melden }: { mandant: Mandant; onOeffnen: (id: string) => void; melden: (s: string) => void }) {
  const [nurOffen, setNurOffen] = useState(true);
  const [zeilen, setZeilen] = useState<Anfrage[] | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const [neu, setNeu] = useState(false);
  const darf = mandant.rolle && mandant.rolle !== 'leser';
  useEffect(() => {
    api<Anfrage[]>('GET', `/anfragen?mandant=${mandant.id}${nurOffen ? '&offen=1' : ''}`).then(setZeilen).catch((e) => setFehler(fehlertext(e)));
  }, [mandant.id, nurOffen]);
  return (
    <section>
      <div className="kopfzeile">
        <div><h1>Anfragen</h1><p className="mu">{mandant.name}</p></div>
        <div className="aktionen">
          <label className="schalter"><input type="checkbox" checked={nurOffen} onChange={(e) => setNurOffen(e.target.checked)} /> Nur offene</label>
          {darf && <button className="btn pri" onClick={() => setNeu(true)}>+ Anfrage</button>}
        </div>
      </div>
      {fehler && <p className="fehler">{fehler}</p>}
      {zeilen && !zeilen.length && <p className="leer">Keine Anfragen.</p>}
      {zeilen && zeilen.length > 0 && <div className="karte liste"><AnfragenTabelle zeilen={zeilen} onOeffnen={onOeffnen} /></div>}
      {neu && <AnfrageDialog mandant={mandant} onAbbrechen={() => setNeu(false)}
        onGespeichert={(id) => { setNeu(false); melden('Anfrage angelegt'); onOeffnen(id); }} />}
    </section>
  );
}

export function AnfrageDialog({ mandant, a, firmaVorgabe, onAbbrechen, onGespeichert }: {
  mandant: Mandant; a?: AnfrageDetail; firmaVorgabe?: string; onAbbrechen: () => void; onGespeichert: (id: string) => void;
}) {
  const [firmaId, setFirmaId] = useState(a?.firma_id ?? firmaVorgabe ?? '');
  const stamm = useStamm(mandant, firmaId);
  const werte = useListenwerte();
  const [fehler, setFehler] = useState<string | null>(null);
  async function absenden(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const w = leerZuNull(Object.fromEntries(new FormData(e.currentTarget)));
    try {
      const r = a ? await api<{ id: string }>('PATCH', `/anfragen/${a.id}`, w) : await api<{ id: string }>('POST', '/anfragen', { ...w, mandant_id: mandant.id });
      onGespeichert(r.id);
    } catch (err) { setFehler(fehlertext(err)); }
  }
  return (
    <div className="dialog-hg" onMouseDown={(e) => e.target === e.currentTarget && onAbbrechen()}>
      <form className="dialog" onSubmit={absenden}>
        <h2>{a ? 'Anfrage bearbeiten' : `Neue Anfrage in ${mandant.kurz}`}</h2>
        <label>Betreff *<input name="betreff" required autoFocus defaultValue={a?.betreff ?? ''} /></label>
        <FirmaPerson stamm={stamm} firmaId={firmaId} setFirmaId={setFirmaId} personId={a?.person_id} />
        <label>Verkauf<select name="verkauf_id" defaultValue={a?.verkauf_id ?? ''}>
          <option value="">–</option>
          {stamm.verkaeufe.filter((v) => !firmaId || !v.firma_id || v.firma_id === firmaId || v.id === a?.verkauf_id)
            .map((v) => <option key={v.id} value={v.id}>{v.titel}</option>)}</select></label>
        <div className="drei">
          <label>Kategorie<select name="kategorie" defaultValue={a?.kategorie ?? 'Information'} key={werte.anfrage_kategorien.length}>
            {werte.anfrage_kategorien.map((k) => <option key={k}>{k}</option>)}</select></label>
          <label>Priorität<select name="prioritaet" defaultValue={a?.prioritaet ?? 'Normal'} key={werte.prioritaeten.length}>
            {werte.prioritaeten.map((k) => <option key={k}>{k}</option>)}</select></label>
          <label>Eingang<input type="date" name="eingang" defaultValue={a?.eingang ?? heute()} required /></label>
        </div>
        <label>Anliegen<textarea name="anliegen" rows={4} defaultValue={a?.anliegen ?? ''} /></label>
        {fehler && <p className="fehler">{fehler}</p>}
        <footer>
          <button type="button" className="btn" onClick={onAbbrechen}>Abbrechen</button>
          <button className="btn pri">{a ? 'Speichern' : 'Anlegen'}</button>
        </footer>
      </form>
    </div>
  );
}

export function Anfragekarte({ id, ich, mandant, onZurueck, onGeloescht, onVerkauf, melden }: {
  id: string; ich: Ich; mandant: Mandant; onZurueck: () => void; onGeloescht: () => void; onVerkauf: (id: string) => void;
  melden: (s: string) => void;
}) {
  const [a, setA] = useState<AnfrageDetail | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const [bearbeiten, setBearbeiten] = useState(false);
  const werte = useListenwerte();
  const laden = useCallback(async () => {
    try { setA(await api<AnfrageDetail>('GET', `/anfragen/${id}`)); setFehler(null); } catch (e) {
      setFehler(e instanceof ApiFehler && e.status === 404 ? 'Diese Anfrage gibt es nicht oder du darfst sie nicht sehen.' : fehlertext(e));
    }
  }, [id]);
  useEffect(() => { void laden(); }, [laden]);
  async function aktion(fn: () => Promise<unknown>, ok: string) {
    try { await fn(); melden(ok); await laden(); return true; } catch (e) { melden(fehlertext(e)); return false; }
  }
  async function loeschen() {
    if (!a || !confirm(`Anfrage „${a.betreff}“ löschen?`)) return;
    try { await api('DELETE', `/anfragen/${id}`); onGeloescht(); } catch (e) { melden(fehlertext(e)); }
  }

  if (fehler) return <section><button className="lnk" onClick={onZurueck}>‹ Zurück zur Liste</button><p className="fehler">{fehler}</p></section>;
  if (!a) return <p className="leer">Lädt …</p>;
  const r = a.rechte;
  return (
    <section>
      <button className="lnk" onClick={onZurueck}>‹ Zurück zur Liste</button>
      <div className="karte">
        <div className="kartenkopf">
          <div>
            <div className="mu klein">Anfrage · {a.kategorie}</div>
            <h1>{a.betreff}</h1>
            <div className="chips">
              <span className="mk" style={{ '--c': a.mandant_farbe } as React.CSSProperties}>{a.mandant_kurz}</span>
              {a.prioritaet === 'Hoch' && <span className="chip warn">Priorität hoch</span>}
              {r.bearbeiten ? (
                <select aria-label="Status" value={a.status} onChange={(e) => void aktion(() => api('PATCH', `/anfragen/${id}`, { status: e.target.value }), `Status: ${e.target.value}`)}>
                  {werte.anfrage_status.map((s) => <option key={s}>{s}</option>)}
                </select>
              ) : <span className="chip">{a.status}</span>}
            </div>
          </div>
          <div className="aktionen">
            {r.bearbeiten && <button className="btn" onClick={() => setBearbeiten(true)}>Bearbeiten</button>}
            {r.loeschen && <button className="btn gefahr" onClick={loeschen}>Löschen</button>}
          </div>
        </div>
        <dl className="felder">
          <div><dt>Firma</dt><dd>{a.firma || '–'}</dd></div>
          <div><dt>Kontaktperson</dt><dd>{a.person || '–'}</dd></div>
          <div><dt>Verkauf</dt><dd>{a.verkauf_id ? <button className="link" onClick={() => onVerkauf(a.verkauf_id!)}>{a.verkauf}</button> : '–'}</dd></div>
          <div><dt>Eingang</dt><dd>{tag(a.eingang)}</dd></div>
        </dl>
        <h3 className="kh">Verlauf</h3>
        <div className="nachrichten">
          {a.anliegen && <div className="nachricht"><small className="mu">Kunde · {tag(a.eingang)}</small><p>{a.anliegen}</p></div>}
          {a.nachrichten.map((n) => (
            <div key={n.id} className={`nachricht${n.von === 'wir' ? ' wir' : ''}`}>
              <small className="mu">{n.von === 'wir' ? (n.erstellt_von_name ?? 'Wir') : 'Kunde'} · {tag(n.datum)}</small><p>{n.text}</p>
            </div>
          ))}
        </div>
        {r.bearbeiten && (
          <form className="nachricht-neu" onSubmit={async (e) => {
            e.preventDefault();
            const f = e.currentTarget;
            const w = Object.fromEntries(new FormData(f));
            if (await aktion(() => api('POST', `/anfragen/${id}/nachrichten`, w), 'Im Verlauf ergänzt')) f.reset();
          }}>
            <textarea name="text" rows={2} required placeholder="Nachricht im Verlauf ergänzen …" aria-label="Nachricht" />
            <div className="chips">
              <select name="von" defaultValue="wir" aria-label="Von"><option value="wir">Antwort von uns</option><option value="kunde">Vom Kunden</option></select>
              <button className="btn klein">Ergänzen</button>
            </div>
          </form>
        )}
      </div>
      <div className="karte">
        <Aktivitaeten ziel="anfrage" id={a.id} aktivitaeten={a.aktivitaeten} ich={ich} mandant={mandant} darf={r.bearbeiten} studio={false} melden={melden}
          onGeaendert={() => void laden()}
          vorlage={{ anfrage_id: a.id, firma_id: a.firma_id ?? undefined, person_id: a.person_id ?? undefined, verkauf_id: a.verkauf_id ?? undefined }} />
      </div>
      {bearbeiten && <AnfrageDialog mandant={mandant} a={a} onAbbrechen={() => setBearbeiten(false)}
        onGespeichert={() => { setBearbeiten(false); melden('Gespeichert'); void laden(); }} />}
    </section>
  );
}
