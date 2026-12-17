import { FormEvent, useCallback, useEffect, useMemo, useState } from 'react';
import { abhakAnimation } from './Abhaken';
import { AktivitaetenFilter, filtern, useAktivitaetenFilter } from './AktivitaetenFilter';
import {
  Aktivitaet, AktivitaetTyp, aktivitaetDateiLaden, api, ApiFehler, Belegung, Benutzer, FirmaZeile, Ich, Mandant, Medium, Person, Terminart, TERMINARTEN,
} from './api';
import { Dateiablage, groesse, MedienKacheln } from './Dateiablage';
import { MarkenFelder, markenZeilen, useMarken } from './Marken';

// ---------------------------------------------------------------- Datum

const TAG_MS = 86_400_000;
/** Lokales Datum als JJJJ-MM-TT. */
export const isoTag = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const ausIso = (s: string) => { const [j, m, t] = s.split('-').map(Number); return new Date(j, m - 1, t); };
const plusTage = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const montagVon = (d: Date) => plusTage(d, -((d.getDay() + 6) % 7));
function kalenderwoche(d: Date) {
  const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  t.setUTCDate(t.getUTCDate() + 4 - (t.getUTCDay() || 7));
  return Math.ceil(((t.getTime() - Date.UTC(t.getUTCFullYear(), 0, 1)) / TAG_MS + 1) / 7);
}
const kurzDatum = (d: Date) => d.toLocaleDateString('de-DE', { day: 'numeric', month: 'short' });
const wochentag = (d: Date) => d.toLocaleDateString('de-DE', { weekday: 'short' });
const langDatum = (s: string) => ausIso(s).toLocaleDateString('de-DE', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });

function zeit(a: { beginn: string | null; dauer_min: number | null }) {
  if (!a.beginn) return '';
  if (!a.dauer_min) return a.beginn;
  const [h, m] = a.beginn.split(':').map(Number);
  const ende = h * 60 + m + a.dauer_min;
  return `${a.beginn}–${String(Math.floor(ende / 60) % 24).padStart(2, '0')}:${String(ende % 60).padStart(2, '0')}`;
}

const sortieren = <T extends { datum: string; beginn: string | null }>(l: T[]) =>
  [...l].sort((a, b) => a.datum.localeCompare(b.datum) || (a.beginn ?? '').localeCompare(b.beginn ?? ''));

// ---------------------------------------------------------------- Typen

export const TYPEN: [Exclude<AktivitaetTyp, 'dokument'>, string][] = [['termin', 'Termin'], ['telefonat', 'Telefonat'], ['aufgabe', 'Aufgabe'], ['notiz', 'Notiz']];
const TYP_NAME = { ...Object.fromEntries(TYPEN), dokument: 'Dokument' } as Record<AktivitaetTyp, string>;
const TYP_ZEICHEN: Record<AktivitaetTyp, string> = { termin: '◷', telefonat: '☎', aufgabe: '☐', notiz: '✎', dokument: '📄' };

const fehlertext = (e: unknown) => (e instanceof ApiFehler ? e.message : 'Aktion fehlgeschlagen');
const beteiligt = (a: Aktivitaet, id: string) => a.zustaendig_id === id || a.teilnehmer.includes(id);

type Ansicht = 'woche' | 'gruppe' | 'liste';
export type Vorlage = Partial<Pick<Aktivitaet, 'typ' | 'datum' | 'beginn' | 'firma_id' | 'person_id' | 'zustaendig_id' | 'projekt_id' | 'verkauf_id' | 'anfrage_id'>>;

// ---------------------------------------------------------------- Tagebuch

export function Tagebuch({ ich, mandant, melden, onFirma }: {
  ich: Ich; mandant: Mandant; melden: (s: string) => void; onFirma: (id: string) => void;
}) {
  const [ansicht, setAnsicht] = useState<Ansicht>(() => (localStorage.getItem('uplift.tagebuch') as Ansicht) || 'woche');
  const [montag, setMontag] = useState(() => montagVon(new Date()));
  const [alleMandanten, setAlleMandanten] = useState(false);
  const [eintraege, setEintraege] = useState<Aktivitaet[] | null>(null);
  const [belegung, setBelegung] = useState<Belegung[]>([]);
  const [mitarbeiter, setMitarbeiter] = useState<Benutzer[]>([]);
  const [fehler, setFehler] = useState<string | null>(null);
  const [offen, setOffen] = useState<Aktivitaet | Vorlage | null>(null);
  const [stand, setStand] = useState(0);

  useEffect(() => { localStorage.setItem('uplift.tagebuch', ansicht); }, [ansicht]);
  useEffect(() => {
    api<Benutzer[]>('GET', `/benutzer?mandant=${mandant.id}`).then(setMitarbeiter).catch(() => setMitarbeiter([]));
  }, [mandant.id]);

  const tage = useMemo(() => Array.from({ length: 7 }, (_, i) => plusTage(montag, i)), [montag]);
  const von = isoTag(tage[0]);
  const bis = isoTag(tage[6]);
  const gruppe = ansicht === 'gruppe' ? mitarbeiter.map((m) => m.id) : [];

  // Immer alle sichtbaren Einträge laden; ob die anderer Mandanten erscheinen, entscheidet der Schalter.
  // "belegt" zeigt die Gruppenansicht nur für Einträge, die der Benutzer gar nicht sehen darf.
  const laden = useCallback(async () => {
    try {
      const p = new URLSearchParams({ alle: '1', von, bis });
      if (ansicht === 'woche') p.set('benutzer', ich.id);
      if (ansicht === 'gruppe') { if (!gruppe.length) return; p.set('benutzer', gruppe.join(',')); }
      const [e, b] = await Promise.all([
        api<Aktivitaet[]>('GET', `/aktivitaeten?${p}`),
        ansicht === 'gruppe'
          ? api<Belegung[]>('GET', `/belegung?${new URLSearchParams({ von, bis, benutzer: gruppe.join(',') })}`)
          : Promise.resolve([]),
      ]);
      setEintraege(e);
      setBelegung(b);
      setFehler(null);
    } catch (err) {
      setFehler(fehlertext(err));
    }
    // gruppe ergibt sich aus mitarbeiter und ansicht
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ansicht, von, bis, ich.id, mitarbeiter, stand]);

  useEffect(() => { void laden(); }, [laden]);

  const darfAnlegen = mandant.rolle !== 'leser';
  const sichtbar = (a: Aktivitaet) => alleMandanten || a.mandant_id === mandant.id;

  async function erledigen(a: Aktivitaet) {
    try {
      await api('PATCH', `/aktivitaeten/${a.id}`, { erledigt: !a.erledigt });
      melden(a.erledigt ? 'Wieder offen' : 'Erledigt');
      setStand((s) => s + 1);
    } catch (e) {
      melden(fehlertext(e));
    }
  }

  const heute = isoTag(new Date());
  const kw = kalenderwoche(montag);

  return (
    <section>
      <div className="kopfzeile">
        <div>
          <h1>Tagebuch</h1>
          <p className="mu">KW {kw} · {kurzDatum(tage[0])} – {kurzDatum(tage[6])} {tage[6].getFullYear()}</p>
        </div>
        {darfAnlegen && (
          <button className="btn pri" onClick={() => setOffen({ datum: heute >= von && heute <= bis ? heute : von })}>+ Eintrag</button>
        )}
      </div>

      <div className="werkzeuge">
        <div className="segmente" role="tablist" aria-label="Ansicht">
          {([['woche', 'Woche'], ['gruppe', 'Gruppe'], ['liste', 'Liste']] as [Ansicht, string][]).map(([k, l]) => (
            <button key={k} role="tab" aria-selected={ansicht === k} onClick={() => { setEintraege(null); setAnsicht(k); }}>{l}</button>
          ))}
        </div>
        <div className="blaettern">
          <button className="btn klein" aria-label="Vorige Woche" onClick={() => setMontag((m) => plusTage(m, -7))}>‹</button>
          <button className="btn klein" onClick={() => setMontag(montagVon(new Date()))}>Heute</button>
          <button className="btn klein" aria-label="Nächste Woche" onClick={() => setMontag((m) => plusTage(m, 7))}>›</button>
        </div>
        <label className="schalter">
          <input type="checkbox" checked={alleMandanten} onChange={(e) => setAlleMandanten(e.target.checked)} /> Termine aller Mandanten
        </label>
      </div>

      {fehler && <p className="fehler">{fehler}</p>}
      {!eintraege ? <p className="leer">Lädt …</p> : (
        <>
          {ansicht === 'woche' && (
            <Woche tage={tage} heute={heute} eintraege={eintraege} sichtbar={sichtbar}
              onOeffnen={setOffen} onErledigen={erledigen}
              onNeu={darfAnlegen ? (datum) => setOffen({ datum }) : undefined} />
          )}
          {ansicht === 'gruppe' && (
            <Gruppe tage={tage} heute={heute} mitarbeiter={mitarbeiter} eintraege={eintraege} belegung={belegung}
              sichtbar={sichtbar} onOeffnen={setOffen}
              onNeu={darfAnlegen ? (datum, zustaendig_id) => setOffen({ datum, zustaendig_id }) : undefined} />
          )}
          {ansicht === 'liste' && (
            <Liste eintraege={eintraege.filter(sichtbar)} ich={ich} mandant={mandant} von={von} bis={bis}
              onOeffnen={setOffen} onErledigen={erledigen} onFirma={onFirma} />
          )}
        </>
      )}

      {offen && (
        <Eintrag wert={offen} mandant={mandant} ich={ich}
          onSchliessen={(geaendert) => { setOffen(null); if (geaendert) { melden(geaendert); setStand((s) => s + 1); } }} />
      )}
    </section>
  );
}

// ---------------------------------------------------------------- Ansichten

function Kachel({ a, onOeffnen, onErledigen, kurz }: {
  a: Aktivitaet; onOeffnen: (a: Aktivitaet) => void; onErledigen?: (a: Aktivitaet) => void; kurz?: boolean;
}) {
  const abhakbar = onErledigen && a.typ !== 'notiz' && a.rechte.bearbeiten;
  return (
    <div className={`kachel t-${a.typ}${a.erledigt ? ' erledigt' : ''}`} style={{ '--c': a.mandant_farbe } as React.CSSProperties}>
      {abhakbar && (
        <input type="checkbox" checked={a.erledigt} onChange={(e) => { if (!a.erledigt) abhakAnimation(e.currentTarget); onErledigen(a); }} aria-label={`${a.titel} erledigt`} />
      )}
      <button onClick={() => onOeffnen(a)}>
        <span className="zeile1">
          {!abhakbar && <span aria-hidden="true">{TYP_ZEICHEN[a.typ]}</span>}
          {zeit(a) && <b>{zeit(a)}</b>}
          <span className="mk klein" title={`Mandant ${a.mandant_kurz}`}>{a.mandant_kurz}</span>
        </span>
        <span className="titelzeile">{a.titel}</span>
        {!kurz && (a.firma || a.person) && <small>{[a.firma, a.person].filter(Boolean).join(' · ')}</small>}
      </button>
    </div>
  );
}

function Belegt({ zeitraum, kurz }: { zeitraum: string; kurz: string }) {
  return <div className="belegt" title="Belegt – Details sind für dich nicht sichtbar">{zeitraum || 'ganztägig'} · belegt <span>{kurz}</span></div>;
}

function Woche({ tage, heute, eintraege, sichtbar, onOeffnen, onErledigen, onNeu }: {
  tage: Date[]; heute: string; eintraege: Aktivitaet[]; sichtbar: (a: Aktivitaet) => boolean;
  onOeffnen: (a: Aktivitaet) => void; onErledigen: (a: Aktivitaet) => void; onNeu?: (datum: string) => void;
}) {
  return (
    <div className="woche">
      {tage.map((t) => {
        const tag = isoTag(t);
        const liste = sortieren(eintraege.filter((a) => a.datum === tag));
        return (
          <div key={tag} className={`tag${tag === heute ? ' heute' : ''}${t.getDay() % 6 === 0 ? ' we' : ''}`}>
            <div className="tagkopf">
              <span><b>{wochentag(t)}</b> {kurzDatum(t)}</span>
              {onNeu && <button className="lnk" aria-label={`Neuer Eintrag am ${kurzDatum(t)}`} onClick={() => onNeu(tag)}>+</button>}
            </div>
            {liste.filter(sichtbar).map((a) => <Kachel key={a.id} a={a} onOeffnen={onOeffnen} onErledigen={onErledigen} />)}
          </div>
        );
      })}
    </div>
  );
}

function Gruppe({ tage, heute, mitarbeiter, eintraege, belegung, sichtbar, onOeffnen, onNeu }: {
  tage: Date[]; heute: string; mitarbeiter: Benutzer[]; eintraege: Aktivitaet[]; belegung: Belegung[];
  sichtbar: (a: Aktivitaet) => boolean; onOeffnen: (a: Aktivitaet) => void; onNeu?: (datum: string, benutzer: string) => void;
}) {
  if (!mitarbeiter.length) return <p className="leer">Keine Mitarbeiter in diesem Mandanten.</p>;
  return (
    <div className="gruppe-rahmen">
      <table className="gruppe">
        <thead>
          <tr>
            <th>Mitarbeiter</th>
            {tage.map((t) => <th key={t.getTime()} className={isoTag(t) === heute ? 'heute' : ''}>{wochentag(t)} {kurzDatum(t)}</th>)}
          </tr>
        </thead>
        <tbody>
          {mitarbeiter.map((m) => (
            <tr key={m.id}>
              <th scope="row">{m.name}</th>
              {tage.map((t) => {
                const tag = isoTag(t);
                const eigene = eintraege.filter((a) => a.datum === tag && beteiligt(a, m.id) && a.typ !== 'notiz' && sichtbar(a));
                const fremd = belegung.filter((b) => b.datum === tag && b.benutzer_id === m.id);
                const zellen = sortieren([
                  ...eigene.map((a) => ({ datum: a.datum, beginn: a.beginn, a })),
                  ...fremd.map((b) => ({ datum: b.datum, beginn: b.beginn, b })),
                ]);
                return (
                  <td key={tag} className={tag === heute ? 'heute' : ''}>
                    {zellen.map((z, i) => 'a' in z
                      ? <Kachel key={z.a.id} a={z.a} onOeffnen={onOeffnen} kurz />
                      : <Belegt key={`b${i}`} zeitraum={zeit(z.b)} kurz={z.b.mandant_kurz} />)}
                    {onNeu && <button className="zelle-neu" aria-label={`Neuer Eintrag für ${m.name} am ${kurzDatum(t)}`}
                      onClick={() => onNeu(tag, m.id)}>+</button>}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Liste({ eintraege, ich, mandant, von, bis, onOeffnen, onErledigen, onFirma }: {
  eintraege: Aktivitaet[]; ich: Ich; mandant: Mandant; von: string; bis: string;
  onOeffnen: (a: Aktivitaet) => void; onErledigen: (a: Aktivitaet) => void; onFirma: (id: string) => void;
}) {
  const [typ, setTyp] = useState<AktivitaetTyp | ''>('');
  const [nurMeine, setNurMeine] = useState(false);
  const [nurOffen, setNurOffen] = useState(false);
  const [ueberfaellig, setUeberfaellig] = useState<Aktivitaet[]>([]);

  // Offene Aufgaben aus früheren Wochen nicht aus den Augen verlieren.
  useEffect(() => {
    const p = new URLSearchParams({
      mandant: mandant.id, von: isoTag(plusTage(ausIso(von), -60)), bis: isoTag(plusTage(ausIso(von), -1)), typ: 'aufgabe', offen: '1',
    });
    api<Aktivitaet[]>('GET', `/aktivitaeten?${p}`).then(setUeberfaellig).catch(() => setUeberfaellig([]));
  }, [mandant.id, von, eintraege]);

  const gefiltert = eintraege.filter((a) =>
    (!typ || a.typ === typ) && (!nurMeine || beteiligt(a, ich.id)) && (!nurOffen || (!a.erledigt && a.typ !== 'notiz')));
  const alt = ueberfaellig.filter((a) => (!typ || typ === 'aufgabe') && (!nurMeine || beteiligt(a, ich.id)));

  const zeile = (a: Aktivitaet, spaet = false) => (
    <tr key={a.id} className={a.erledigt ? 'aus' : ''} onClick={() => onOeffnen(a)}>
      <td onClick={(e) => e.stopPropagation()}>
        {a.typ !== 'notiz' && (
          <input type="checkbox" checked={a.erledigt} disabled={!a.rechte.bearbeiten} onChange={(e) => { if (!a.erledigt) abhakAnimation(e.currentTarget); onErledigen(a); }} aria-label={`${a.titel} erledigt`} />
        )}
      </td>
      <td className={spaet ? 'spaet' : ''}>{langDatum(a.datum)}<br /><small className="mu">{zeit(a)}</small></td>
      <td>{TYP_NAME[a.typ]}</td>
      <td><b>{a.titel}</b>{a.ort && <><br /><small className="mu">{a.ort}</small></>}</td>
      <td onClick={(e) => e.stopPropagation()}>
        {a.firma && a.firma_id ? <button className="lnk" onClick={() => onFirma(a.firma_id!)}>{a.firma}</button> : null}
        {a.person && <><br /><small>{a.person}</small></>}
      </td>
      <td>{a.zustaendig}{a.teilnehmer_namen.length > 0 && <><br /><small className="mu">+ {a.teilnehmer_namen.map((t) => t.name).join(', ')}</small></>}</td>
      <td><span className="mk" style={{ '--c': a.mandant_farbe } as React.CSSProperties}>{a.mandant_kurz}</span></td>
    </tr>
  );

  return (
    <div className="karte liste">
      <div className="listenfilter">
        <select className="filter" value={typ} onChange={(e) => setTyp(e.target.value as AktivitaetTyp | '')} aria-label="Typ">
          <option value="">Alle Typen</option>
          {TYPEN.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          <option value="dokument">Dokument</option>
        </select>
        <label className="schalter"><input type="checkbox" checked={nurMeine} onChange={(e) => setNurMeine(e.target.checked)} /> Nur meine</label>
        <label className="schalter"><input type="checkbox" checked={nurOffen} onChange={(e) => setNurOffen(e.target.checked)} /> Nur offene</label>
      </div>
      {!gefiltert.length && !alt.length ? <p className="leer">Keine Einträge in dieser Woche.</p> : (
        <div className="tabellenrahmen">
          <table>
            <thead><tr><th aria-label="Erledigt"></th><th>Datum</th><th>Typ</th><th>Titel</th><th>Firma / Person</th><th>Zuständig</th><th>Mandant</th></tr></thead>
            <tbody>
              {alt.length > 0 && <tr className="abschnitt"><td colSpan={7}>Überfällige Aufgaben aus früheren Wochen</td></tr>}
              {alt.map((a) => zeile(a, true))}
              {alt.length > 0 && gefiltert.length > 0 && <tr className="abschnitt"><td colSpan={7}>Diese Woche</td></tr>}
              {gefiltert.map((a) => zeile(a))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- Firmenkarte

/** Reiter "Tagebuch" der Firmenkarte: alle sichtbaren Einträge zu dieser Firma, neueste zuerst. */
export function FirmenTagebuch({ firmaId, personen, ich, mandant, melden, onAnzahl }: {
  firmaId: string; personen: Person[]; ich: Ich; mandant: Mandant | null; melden: (s: string) => void;
  onAnzahl?: (n: number) => void;
}) {
  const [eintraege, setEintraege] = useState<Aktivitaet[] | null>(null);
  const [offen, setOffen] = useState<Aktivitaet | Vorlage | null>(null);
  const [stand, setStand] = useState(0);
  const [ablage, setAblage] = useState(false);
  const [medien, setMedien] = useState<Medium[]>([]);
  const [filter] = useAktivitaetenFilter();
  const gezeigt = eintraege ? filtern(eintraege, filter) : null;

  useEffect(() => {
    api<Medium[]>('GET', `/firmen/${firmaId}/medien`).then(setMedien).catch(() => setMedien([]));
    api<Aktivitaet[]>('GET', `/aktivitaeten?firma=${firmaId}`)
      .then((l) => { setEintraege(l); onAnzahl?.(l.length); })
      .catch((e) => { setEintraege([]); melden(fehlertext(e)); });
  }, [firmaId, stand, melden, onAnzahl]);

  async function erledigen(a: Aktivitaet) {
    try {
      await api('PATCH', `/aktivitaeten/${a.id}`, { erledigt: !a.erledigt });
      setStand((s) => s + 1);
    } catch (e) {
      melden(fehlertext(e));
    }
  }

  const darfAnlegen = mandant && mandant.rolle !== 'leser';
  return (
    <>
      {darfAnlegen && (
        <div className="knopfzeile">
          {TYPEN.map(([k, l]) => (
            <button key={k} className="btn klein" onClick={() => setOffen({ typ: k, firma_id: firmaId, datum: isoTag(new Date()) })}>+ {l}</button>
          ))}
          <button className="btn klein" aria-expanded={ablage} onClick={() => setAblage(!ablage)}>⇪ Dateien oder Ordner</button>
        </div>
      )}
      {darfAnlegen && ablage && (
        <Dateiablage ziel="firma" id={firmaId} studio onFertig={(m) => { melden(m); setAblage(false); setStand((s) => s + 1); }} />
      )}
      {eintraege && eintraege.length > 0 && <AktivitaetenFilter alle={eintraege} gefiltert={gezeigt!.length} ichId={ich.id} />}
      {!eintraege || !gezeigt ? <p className="leer">Lädt …</p> : !eintraege.length ? <p className="leer">Noch keine Einträge.</p>
        : !gezeigt.length ? <p className="leer">Keine Einträge für diesen Filter.</p> : (
        <ul className="verlauf">
          {gezeigt.map((a) => (
            <li key={a.id} className={a.erledigt ? 'erledigt' : ''}>
              {a.typ !== 'notiz' && (
                <input type="checkbox" checked={a.erledigt} disabled={!a.rechte.bearbeiten} onChange={(e) => { if (!a.erledigt) abhakAnimation(e.currentTarget); void erledigen(a); }} aria-label={`${a.titel} erledigt`} />
              )}
              <button onClick={() => (a.datei_name ? aktivitaetDateiLaden(a.id, a.datei_name).catch((e) => melden(fehlertext(e))) : setOffen(a))}
                title={a.datei_name ? `${a.datei_name} herunterladen` : undefined}>
                <span className="mu">{langDatum(a.datum)}{zeit(a) && ` · ${zeit(a)}`} · {a.typ === 'dokument' && /\.(eml|msg)$/i.test(a.datei_name ?? '') ? 'E-Mail' : TYP_NAME[a.typ]}</span>
                <b>{a.titel}</b>
                <small className="mu">{(a.datei_name ? [a.datei_pfad, groesse(a.datei_groesse)] : [a.person, a.zustaendig]).filter(Boolean).join(' · ')}</small>
              </button>
              <span className="mk" style={{ '--c': a.mandant_farbe } as React.CSSProperties}>{a.mandant_kurz}</span>
            </li>
          ))}
        </ul>
      )}
      {medien.length > 0 && (
        <>
          <h3 className="kh">Medien aus Studio ({medien.length})</h3>
          <MedienKacheln medien={medien} />
        </>
      )}
      {offen && mandant && (
        <Eintrag wert={offen} mandant={mandant} ich={ich} personenVorlage={personen}
          onSchliessen={(g) => { setOffen(null); if (g) { melden(g); setStand((s) => s + 1); } }} />
      )}
    </>
  );
}

// ---------------------------------------------------------------- Dialog

export function Eintrag({ wert, mandant, ich, personenVorlage, onSchliessen }: {
  wert: Aktivitaet | Vorlage; mandant: Mandant; ich: Ich; personenVorlage?: Person[];
  onSchliessen: (meldung?: string) => void;
}) {
  const vorhanden = 'id' in wert ? (wert as Aktivitaet) : null;
  const nurLesen = !!vorhanden && !vorhanden.rechte.bearbeiten;
  const mandantId = vorhanden?.mandant_id ?? mandant.id;

  const [typ, setTyp] = useState<AktivitaetTyp>(wert.typ ?? 'termin');
  const [firmaId, setFirmaId] = useState(wert.firma_id ?? '');
  const [personId, setPersonId] = useState(wert.person_id ?? '');
  const [verkaufId, setVerkaufId] = useState(wert.verkauf_id ?? '');
  const [anfrageId, setAnfrageId] = useState(wert.anfrage_id ?? '');
  const [verkaeufe, setVerkaeufe] = useState<{ id: string; titel: string; firma_id: string | null }[]>([]);
  const [anfragen, setAnfragen] = useState<{ id: string; betreff: string; firma_id: string | null; status: string }[]>([]);
  const [beginn, setBeginn] = useState(wert.beginn ?? (!vorhanden && ['termin', 'telefonat'].includes(wert.typ ?? 'termin') ? '09:00' : ''));
  const [teilnehmer, setTeilnehmer] = useState<string[]>(vorhanden?.teilnehmer ?? []);
  const [firmen, setFirmen] = useState<FirmaZeile[]>([]);
  const [personen, setPersonen] = useState<Person[]>(personenVorlage ?? []);
  const [mitarbeiter, setMitarbeiter] = useState<Benutzer[]>([]);
  const [alleBenutzer, setAlleBenutzer] = useState<Benutzer[]>([]);
  const [fehler, setFehler] = useState<string | null>(null);
  const [laeuft, setLaeuft] = useState(false);

  useEffect(() => {
    if (nurLesen) return;
    api<FirmaZeile[]>('GET', `/firmen?mandant=${mandantId}`).then(setFirmen).catch(() => undefined);
    api<Benutzer[]>('GET', `/benutzer?mandant=${mandantId}`).then(setMitarbeiter).catch(() => undefined);
    api<Benutzer[]>('GET', '/benutzer').then(setAlleBenutzer).catch(() => undefined);
    // Verkauf und Anfrage nur, wenn der Bereich im Mandanten sichtbar ist (sonst bleibt die Liste leer).
    api<{ id: string; titel: string; firma_id: string | null }[]>('GET', `/verkaeufe?mandant=${mandantId}`).then(setVerkaeufe).catch(() => undefined);
    api<{ id: string; betreff: string; firma_id: string | null; status: string }[]>('GET', `/anfragen?mandant=${mandantId}`).then(setAnfragen).catch(() => undefined);
  }, [mandantId, nurLesen]);

  useEffect(() => {
    if (nurLesen || !firmaId) { if (!firmaId) setPersonen([]); return; }
    api<{ personen: Person[] }>('GET', `/firmen/${firmaId}`).then((f) => setPersonen(f.personen.filter((p) => !p.ausgeschieden || p.id === personId)))
      .catch(() => setPersonen([]));
    // personId nur für die Anzeige ausgeschiedener, bereits gewählter Personen
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [firmaId, nurLesen]);

  const mitZeit = typ === 'termin' || typ === 'telefonat';
  const [terminart, setTerminart] = useState<Terminart | ''>(vorhanden?.terminart ?? '');
  const [website, setWebsite] = useState(vorhanden?.website ?? false);
  const { marken, anzeige } = useMarken(nurLesen ? undefined : mandantId);
  const mitMarken = typ === 'termin' && !!terminart && anzeige.terminarten.includes(terminart);

  async function speichern(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const werte: Record<string, unknown> = {
      typ, titel: f.get('titel'), datum: f.get('datum'), beschreibung: f.get('beschreibung'),
      beginn: mitZeit || beginn ? beginn : null,
      dauer_min: (mitZeit || beginn) && beginn && f.get('dauer_min') ? Number(f.get('dauer_min')) : null,
      ort: typ === 'termin' ? f.get('ort') : null,
      terminart: typ === 'termin' ? terminart || null : null,
      website: typ === 'termin' && terminart === 'verkostung' && f.get('website') === 'on',
      website_text: typ === 'termin' && terminart === 'verkostung' ? f.get('website_text') : null,
      // Marken nur, wo sie für die Terminart angezeigt werden; sonst bleiben sie, wie sie sind.
      ...(mitMarken
        ? { herstellermarke_id: f.get('herstellermarke_id'), eigenmarke_id: f.get('eigenmarke_id'), kundenmarke_id: f.get('kundenmarke_id') } : {}),
      zustaendig_id: f.get('zustaendig_id'), teilnehmer,
      firma_id: firmaId || null, person_id: personId || null, verkauf_id: verkaufId || null, anfrage_id: anfrageId || null,
      ...(!vorhanden && wert.projekt_id ? { projekt_id: wert.projekt_id } : {}),
      erledigt: f.get('erledigt') === 'on',
    };
    setLaeuft(true);
    try {
      if (vorhanden) await api('PATCH', `/aktivitaeten/${vorhanden.id}`, werte);
      else await api('POST', '/aktivitaeten', { ...werte, mandant_id: mandantId });
      onSchliessen(vorhanden ? 'Gespeichert' : `${TYP_NAME[typ]} angelegt`);
    } catch (err) {
      setFehler(fehlertext(err));
      setLaeuft(false);
    }
  }

  async function loeschen() {
    if (!vorhanden || !confirm(`„${vorhanden.titel}“ löschen?`)) return;
    try {
      await api('DELETE', `/aktivitaeten/${vorhanden.id}`);
      onSchliessen('Gelöscht');
    } catch (err) {
      setFehler(fehlertext(err));
    }
  }

  // Firma aus dem Eintrag auch dann anbieten, wenn sie (freigegeben) nicht in der Liste des Mandanten steht.
  const firmenAuswahl = vorhanden?.firma_id && !firmen.some((f) => f.id === vorhanden.firma_id)
    ? [{ id: vorhanden.firma_id, name: vorhanden.firma ?? '(nicht sichtbar)' } as FirmaZeile, ...firmen] : firmen;
  const zustaendig = wert.zustaendig_id ?? ich.id;
  const mitarbeiterAuswahl = mitarbeiter.some((m) => m.id === zustaendig) || !vorhanden
    ? mitarbeiter : [{ id: zustaendig, name: vorhanden.zustaendig, kuerzel: null }, ...mitarbeiter];

  return (
    <div className="dialog-hg" onClick={(e) => e.target === e.currentTarget && onSchliessen()}>
      <form className="dialog breit" onSubmit={speichern} aria-label={vorhanden ? 'Eintrag' : 'Neuer Eintrag'}
        onKeyDown={(e) => e.key === 'Escape' && onSchliessen()}>
        <div className="dialogkopf">
          <h2>{vorhanden ? (nurLesen ? vorhanden.titel : 'Eintrag bearbeiten') : 'Neuer Eintrag'}</h2>
          <span className="mk" style={{ '--c': vorhanden?.mandant_farbe ?? mandant.farbe } as React.CSSProperties}>
            {vorhanden?.mandant_kurz ?? mandant.kurz}
          </span>
        </div>

        {nurLesen ? <Ansehen a={vorhanden!} /> : (
          <>
            <div className="segmente" role="radiogroup" aria-label="Typ">
              {TYPEN.map(([k, l]) => (
                <button type="button" key={k} role="radio" aria-checked={typ === k} onClick={() => {
                  setTyp(k);
                  if (!vorhanden) setBeginn((b) => (k === 'termin' || k === 'telefonat' ? b || '09:00' : ''));
                }}>{TYP_ZEICHEN[k]} {l}</button>
              ))}
            </div>
            <label>Titel *<input name="titel" required defaultValue={vorhanden?.titel ?? ''} autoFocus /></label>
            <div className="drei">
              <label>Datum *<input type="date" name="datum" required defaultValue={wert.datum ?? isoTag(new Date())} /></label>
              <label>{mitZeit ? 'Beginn' : 'Uhrzeit'}<input type="time" value={beginn} onChange={(e) => setBeginn(e.target.value)} /></label>
              <label>Dauer
                <select name="dauer_min" defaultValue={vorhanden ? String(vorhanden.dauer_min ?? '') : mitZeit ? (typ === 'telefonat' ? '15' : '60') : ''} disabled={!beginn}>
                  <option value="">–</option>
                  {[15, 30, 45, 60, 90, 120, 180, 240, 480].map((m) => <option key={m} value={m}>{m < 60 ? `${m} Min.` : `${m / 60} Std.`}</option>)}
                </select>
              </label>
            </div>
            {typ === 'termin' && (
              <div className="zwei">
                <label>Terminart
                  <select value={terminart} onChange={(e) => {
                    const t = e.target.value as Terminart | '';
                    setTerminart(t);
                    if (t === 'verkostung' && !vorhanden) setWebsite(true);
                  }}>
                    <option value="">–</option>
                    {TERMINARTEN.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                  </select>
                </label>
                <label>Ort<input name="ort" defaultValue={vorhanden?.ort ?? ''} /></label>
              </div>
            )}
            {mitMarken && <div className="drei"><MarkenFelder marken={marken} werte={vorhanden ?? undefined} /></div>}
            {typ === 'termin' && terminart === 'verkostung' && (
              <div className="karte website-termin">
                <label className="schalter"><input type="checkbox" name="website" checked={website} onChange={(e) => setWebsite(e.target.checked)} />
                  {' '}Auf der Website zeigen</label>
                {website && <>
                  <label>Text für die Website<textarea name="website_text" rows={2} maxLength={2000} defaultValue={vorhanden?.website_text ?? ''}
                    placeholder="z. B. Speck aus Naturns direkt vom Stück probieren." /></label>
                  <small className="mu">Öffentlich sind nur Titel, Datum, Uhrzeit, Ort, Name und Adresse der Firma (Markt) und dieser Text.
                    Beschreibung, Personen und Teilnehmer bleiben intern.</small>
                </>}
                {!website && <input type="hidden" name="website_text" value={vorhanden?.website_text ?? ''} />}
              </div>
            )}
            <div className="zwei">
              <label>Firma
                <select value={firmaId} onChange={(e) => { setFirmaId(e.target.value); setPersonId(''); }}>
                  <option value="">–</option>
                  {firmenAuswahl.map((f) => <option key={f.id} value={f.id}>{f.name}{f.freigegeben ? ` (von ${f.mandant_kurz})` : ''}</option>)}
                </select>
              </label>
              <label>Person
                <select value={personId} onChange={(e) => setPersonId(e.target.value)} disabled={!firmaId}>
                  <option value="">–</option>
                  {personen.map((p) => <option key={p.id} value={p.id}>{[p.vorname, p.nachname].filter(Boolean).join(' ')}</option>)}
                  {vorhanden?.person_id && !personen.some((p) => p.id === vorhanden.person_id) &&
                    <option value={vorhanden.person_id}>{vorhanden.person ?? '(nicht sichtbar)'}</option>}
                </select>
              </label>
            </div>
            <div className="zwei">
              <label>Verkauf
                <select value={verkaufId} onChange={(e) => setVerkaufId(e.target.value)}>
                  <option value="">–</option>
                  {verkaeufe.filter((v) => !firmaId || !v.firma_id || v.firma_id === firmaId || v.id === verkaufId)
                    .map((v) => <option key={v.id} value={v.id}>{v.titel}</option>)}
                  {vorhanden?.verkauf_id && !verkaeufe.some((v) => v.id === vorhanden.verkauf_id) &&
                    <option value={vorhanden.verkauf_id}>{vorhanden.verkauf ?? '(nicht sichtbar)'}</option>}
                </select>
              </label>
              <label>Anfrage
                <select value={anfrageId} onChange={(e) => setAnfrageId(e.target.value)}>
                  <option value="">–</option>
                  {anfragen.filter((a) => !firmaId || !a.firma_id || a.firma_id === firmaId || a.id === anfrageId)
                    .map((a) => <option key={a.id} value={a.id}>{a.betreff}{a.status === 'Erledigt' ? ' (erledigt)' : ''}</option>)}
                  {vorhanden?.anfrage_id && !anfragen.some((a) => a.id === vorhanden.anfrage_id) &&
                    <option value={vorhanden.anfrage_id}>{vorhanden.anfrage ?? '(nicht sichtbar)'}</option>}
                </select>
              </label>
            </div>
            <div className="zwei">
              <label>Zuständig
                <select name="zustaendig_id" defaultValue={zustaendig} key={mitarbeiterAuswahl.length}>
                  {mitarbeiterAuswahl.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
                </select>
              </label>
              {mitZeit && (
                <div className="teilnehmerfeld">
                  <span id="teilnehmer-titel">Weitere Teilnehmer</span>
                  <div className="teilnehmer" role="group" aria-labelledby="teilnehmer-titel">
                    {alleBenutzer.filter((b) => b.id !== zustaendig).map((b) => (
                      <label key={b.id} className={`schalter${teilnehmer.includes(b.id) ? ' an' : ''}`}>
                        <input type="checkbox" checked={teilnehmer.includes(b.id)}
                          onChange={(e) => setTeilnehmer((t) => e.target.checked ? [...t, b.id] : t.filter((x) => x !== b.id))} /> {b.name}
                      </label>
                    ))}
                  </div>
                </div>
              )}
            </div>
            <label>Beschreibung<textarea name="beschreibung" rows={3} defaultValue={vorhanden?.beschreibung ?? ''} /></label>
            {typ !== 'notiz' && (
              <label className="schalter"><input type="checkbox" name="erledigt" defaultChecked={vorhanden?.erledigt ?? false}
                onChange={(e) => { if (e.target.checked) abhakAnimation(e.target); }} /> Erledigt</label>
            )}
            {vorhanden && (
              <p className="stempel mu">
                Angelegt {new Date(vorhanden.erstellt_am).toLocaleString('de-DE', { dateStyle: 'medium', timeStyle: 'short' })}
                {vorhanden.erstellt_von_name && ` von ${vorhanden.erstellt_von_name}`}
                {vorhanden.geaendert_am && ` · geändert von ${vorhanden.geaendert_von_name ?? '?'}`}
              </p>
            )}
          </>
        )}

        {fehler && <p className="fehler" role="alert">{fehler}</p>}
        <footer>
          {vorhanden?.rechte.loeschen && <button type="button" className="btn gefahr" onClick={loeschen}>Löschen</button>}
          <span style={{ flex: 1 }} />
          <button type="button" className="btn" onClick={() => onSchliessen()}>{nurLesen ? 'Schließen' : 'Abbrechen'}</button>
          {!nurLesen && <button className="btn pri" disabled={laeuft}>Speichern</button>}
        </footer>
      </form>
    </div>
  );
}

function Ansehen({ a }: { a: Aktivitaet }) {
  const zeilen: [string, React.ReactNode][] = [
    ['Typ', TYP_NAME[a.typ]],
    ['Terminart', TERMINARTEN.find(([k]) => k === a.terminart)?.[1]],
    ['Website', a.website ? 'wird auf der Website gezeigt' : null],
    ...markenZeilen(a),
    ['Wann', `${langDatum(a.datum)}${zeit(a) ? ` · ${zeit(a)}` : ''}`],
    ['Ort', a.ort],
    ['Firma', a.firma],
    ['Person', a.person],
    ['Projekt', a.projekt],
    ['Verkauf', a.verkauf],
    ['Anfrage', a.anfrage],
    ['Zuständig', a.zustaendig],
    ['Teilnehmer', a.teilnehmer_namen.map((t) => t.name).join(', ')],
    ['Status', a.typ === 'notiz' ? null : a.erledigt ? 'erledigt' : 'offen'],
  ];
  return (
    <>
      <p className="chip">Nur lesen</p>
      <dl className="felder eng">
        {zeilen.filter(([, w]) => w).map(([k, w]) => <div key={k}><dt>{k}</dt><dd>{w}</dd></div>)}
      </dl>
      {a.beschreibung && <p className="notiz">{a.beschreibung}</p>}
    </>
  );
}
