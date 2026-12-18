import { FormEvent, useCallback, useEffect, useState } from 'react';
import {
  Aktivitaet, aktivitaetDateiLaden, api, ApiFehler, Benutzer, eur, eur2, Firma, FirmaZeile, Ich, Mandant, ProjektAktivitaet,
  Projekt, tag, Verkauf, VerkaufAlternative, VerkaufDetail, VerkaufListenwerte, VerkaufStatus,
} from './api';
import { AktivitaetenTabelle, Dateiablage, MedienKacheln } from './Dateiablage';
import { Externe } from './Externe';
import { Eintrag, Vorlage } from './Tagebuch';
import { StiftKnopf } from './Stift';
import { BetreuungFilter, betreuungParameter, Smiley } from './Betreuung';
import { AnfragenTabelle } from './Anfragen';

const fehlertext = (e: unknown) => (e instanceof ApiFehler ? e.message : 'Aktion fehlgeschlagen');
export const leerZuNull = (o: Record<string, FormDataEntryValue>) =>
  Object.fromEntries(Object.entries(o).map(([k, v]) => [k, typeof v === 'string' && v.trim() === '' ? null : v]));
const heute = () => new Date().toISOString().slice(0, 10);
const STATUS_NAME: Record<VerkaufStatus, string> = { offen: 'Offen', gewonnen: 'Verkauft', verloren: 'Verloren' };
const zeitpunkt = (s: string) => new Date(s).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });

const LEER: VerkaufListenwerte = { phasen: [], prozent: {}, verlust_kategorien: [], anfrage_kategorien: [], prioritaeten: [], anfrage_status: [] };
function useListenwerte() {
  const [w, setW] = useState<VerkaufListenwerte>(LEER);
  useEffect(() => { api<VerkaufListenwerte>('GET', '/verkaeufe/auswahl').then(setW).catch(() => undefined); }, []);
  return w;
}

/** Firmen, Personen und Kundenkonten der gewählten Firma, Projekte und Benutzer des Mandanten für die Auswahlfelder. */
export function useStamm(mandant: Mandant, firmaId: string) {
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
export function FirmaPerson({ stamm, firmaId, setFirmaId, personId }: {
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
export function Aktivitaeten({ ziel, id, aktivitaeten, vorlage, ich, mandant, darf, studio, melden, onGeaendert }: {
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
  const [betreuung, setBetreuung] = useState('');
  const [meine, setMeine] = useState(false);
  useEffect(() => {
    setZeilen(null);
    const p = new URLSearchParams({ mandant: mandant.id, ...(status ? { status } : {}), ...betreuungParameter(betreuung, meine) });
    api<Verkauf[]>('GET', `/verkaeufe?${p}`).then(setZeilen).catch((e) => setFehler(fehlertext(e)));
  }, [mandant.id, status, betreuung, meine]);
  const summe = (zeilen ?? []).reduce((s, v) => s + Number(v.umsatz ?? 0), 0);
  const gewichtet = (zeilen ?? []).reduce((s, v) => s + Number(v.umsatz ?? 0) * (v.wahrscheinlichkeit ?? 0) / 100, 0);
  return (
    <section>
      <div className="kopfzeile">
        <div><h1>Verkäufe</h1><p className="mu">{mandant.name}</p></div>
        <div className="aktionen">
          <BetreuungFilter status={betreuung} meine={meine} onStatus={setBetreuung} onMeine={setMeine} meineText="Nur Verkäufe, bei denen ich Verkäufer bin" />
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
            fuss={<tr><td colSpan={4}>{zeilen.length} Verkäufe{status === 'offen' ? ` · gewichtet ${eur(gewichtet)}` : ''}</td><td className="rechts"><b>{eur(summe)}</b></td><td colSpan={3} /></tr>} />
        </div>
      )}
      {neu && <NeuerVerkauf mandant={mandant} onAbbrechen={() => setNeu(false)} onAngelegt={(id) => { setNeu(false); melden('Verkauf angelegt'); onOeffnen(id); }} />}
    </section>
  );
}

export function VerkaeufeTabelle({ zeilen, onOeffnen, fuss }: { zeilen: Verkauf[]; onOeffnen: (id: string) => void; fuss?: React.ReactNode }) {
  return (
    <table className="karten">
      <thead><tr><th className="smiley-sp" title="Betreuung"></th><th>Titel</th><th>Firma</th><th>Stufe</th><th className="rechts">Umsatz</th><th className="rechts">%</th><th>Abschluss bis</th><th>Verkäufer</th></tr></thead>
      <tbody>
        {zeilen.map((v) => (
          <tr key={v.id} onClick={() => onOeffnen(v.id)} tabIndex={0} onKeyDown={(e) => e.key === 'Enter' && onOeffnen(v.id)} className={v.status !== 'offen' ? 'aus' : ''}>
            <td className="smiley-sp"><Smiley b={v.betreuung} /></td>
            <td className="kt"><b>{v.nr} - {v.titel}</b>{v.projekt && <div className="mu klein">Projekt {v.projekt}</div>}</td>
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
        <div className="kartenkopf vk-kopf">
          <div className="vk-titel">
            <span className="vk-symbol" aria-hidden="true">€</span>
            <div>
              {bearbeiten ? <input className="kt" name="titel" defaultValue={v.titel} required aria-label="Titel" /> : <h1><span className="vk-nr">{v.nr} - </span>{v.titel} <Smiley b={v.betreuung} groesse={24} /></h1>}
              <div className="chips">
                <span className="mk" style={{ '--c': v.mandant_farbe } as React.CSSProperties}>{v.mandant_kurz}</span>
              </div>
            </div>
          </div>
          {!bearbeiten && <div className="vk-betrag" title="Umsatz">{eur(v.umsatz)}</div>}
          <div className="aktionen">
            {bearbeiten ? (<>
              <button type="button" className="btn" onClick={() => { setBearbeiten(false); setFirmaId(v.firma_id ?? ''); }}>Abbrechen</button>
              <button className="btn pri">Speichern</button>
            </>) : (<>
              {r.bearbeiten && <StiftKnopf onClick={() => setBearbeiten(true)} />}
              {r.loeschen && <button type="button" className="btn gefahr" onClick={loeschen}>Löschen</button>}
            </>)}
          </div>
        </div>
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
              <div><dt>Alte Nummer (SuperOffice)</dt><dd><input name="alte_nummer" maxLength={50} defaultValue={v.alte_nummer ?? ''} /></dd></div>
              <div><dt>Verkäufer</dt><dd><select name="besitzer_id" defaultValue={v.besitzer_id ?? ''}>
                <option value="">–</option>{stamm.benutzer.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></dd></div>
            </dl>
            <label>Notiz<textarea name="notiz" rows={3} defaultValue={v.notiz ?? ''} /></label>
          </>
        ) : (
          <div className="vk-spalten">
            <dl className="vk-felder">
              <div><dt>Firma</dt><dd>{v.firma || '–'}</dd></div>
              <div><dt>Kundenkonto (ERP)</dt><dd>{v.kundenkonto ? `${v.gesellschaft} ${v.kundenkonto}${v.preisliste ? ` · Preisliste ${v.preisliste}` : ''}` : '–'}</dd></div>
              <div><dt>Person</dt><dd>{v.person || '–'}</dd></div>
              <div><dt>Projekt</dt><dd>{v.projekt || '–'}</dd></div>
              {v.notiz && <div><dt>Notiz</dt><dd>{v.notiz}</dd></div>}
            </dl>
            <dl className="vk-felder">
              <div><dt>Nummer</dt><dd>{v.nr}{v.alte_nummer && <span className="mu"> · alte Nummer {v.alte_nummer}</span>}</dd></div>
              <div><dt>Besitzer</dt><dd>{v.besitzer || '–'}</dd></div>
              <div><dt>Abschluss bis</dt><dd>{tag(v.abschluss_bis) || '–'}</dd></div>
              <div><dt>Stufe</dt><dd>
                <span className="vk-stufen" role="group" aria-label="Stufe">
                  {werte.phasen.map((p, i) => {
                    const an = p === v.phase;
                    return (
                      <button type="button" key={p} disabled={!r.bearbeiten} aria-pressed={an} title={p} aria-label={p}
                        className={(an ? (p === 'verloren' ? 'an verloren' : 'an') : i < pi && pi < 7 ? 'vorbei' : '') + (i === 7 ? ' trenn' : '')}
                        onClick={() => !an && stufe(p)}>{an ? p : i + 1 <= 7 ? i + 1 : p === 'verkauft' ? '✓' : '✕'}</button>
                    );
                  })}
                  {v.wahrscheinlichkeit != null && v.status === 'offen' && <b className="vk-pz">{v.wahrscheinlichkeit} %</b>}
                </span>
                {v.verlust_kategorie && <div className="mu klein">Verloren: {v.verlust_kategorie}{v.verlust_grund ? ` – ${v.verlust_grund}` : ''}</div>}
              </dd></div>
            </dl>
          </div>
        )}
        {!bearbeiten && (
          <div className="vk-fuss">
            <label className="schalter"><input type="checkbox" disabled checked={v.status !== 'offen'} readOnly /> Abgeschlossen{v.abgeschlossen_am ? ` am ${zeitpunkt(v.abgeschlossen_am)}` : ''}</label>
            <span className="mu">Aktualisiert: {zeitpunkt(v.geaendert_am ?? v.erstellt_am)} {v.geaendert_von_name ?? v.erstellt_von_name ?? ''}</span>
          </div>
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

      <Externe ziel="verkauf" id={v.id} mandantId={v.mandant_id} mandantKurz={mandant.kurz} melden={melden} onGeaendert={() => void laden()} />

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
  // Einkaufspreise (intern; z. B. vom Lieferanten über das Portal nach Freigabe) nur zeigen, wenn es welche gibt.
  const ek = a.positionen.some((p) => p.einkaufspreis != null);
  return (
    <div className="tabellenrahmen"><table>
      <thead><tr><th>Artikel</th><th className="rechts">Menge</th>{ek && <th className="rechts">Einkauf</th>}<th className="rechts">Preis</th><th className="rechts">Summe</th></tr></thead>
      <tbody>{a.positionen.map((p, i) => p.ueberschrift
        ? <tr key={i} className="ueberschrift"><td colSpan={ek ? 5 : 4}><b>{p.artikel}</b></td></tr>
        : <tr key={i}><td>{p.artikel}</td><td className="rechts">{Number(p.menge).toLocaleString('de-DE')}</td>
          {ek && <td className="rechts ek" title={p.einkauf_quelle ?? ''}>{p.einkaufspreis != null ? eur2(p.einkaufspreis) : '–'}{p.einkauf_quelle && <small>{p.einkauf_quelle}</small>}</td>}
          <td className="rechts">{eur2(p.preis)}</td><td className="rechts">{eur2(p.summe ?? Number(p.menge) * Number(p.preis))}</td></tr>)}</tbody>
      <tfoot><tr><td colSpan={ek ? 4 : 3}>Summe</td><td className="rechts"><b>{eur2(a.summe)}</b></td></tr></tfoot>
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
