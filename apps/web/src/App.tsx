import { useCallback, useEffect, useRef, useState } from 'react';
import { AnmeldeStatus, api, ApiFehler, beiAbmeldung, Ich, Mandant, setzeTestbenutzer, testbenutzer, TESTBENUTZER, Treffer } from './api';
import { Anmeldeseite, ausAdresse, Einladungsseite, MeinZugangDialog } from './Anmeldung';
import { Firmenkarte } from './Firmenkarte';
import { Belege } from './Belege';
import { Budget } from './Budget';
import { MeinBudget } from './MeinBudget';
import { Glocke } from './Glocke';
import { Dashboard } from './Dashboard';
import { Firmenliste, NeueFirma } from './Firmenliste';
import { Projektkarte, Projektliste } from './Projekte';
import { Einstellungen } from './Einstellungen';
import { Studio } from './Studio';
import { Tagebuch } from './Tagebuch';
import { Verkaufskarte, Verkaufsliste } from './Verkaeufe';
import { Anfragen } from './Anfragen';
import { ReiterKontext } from './Reiter';
import { Hilfe } from './Hilfe';
import { Verkostungen } from './Verkostungen';

type Ansicht = { art: 'liste' } | { art: 'tagebuch' } | { art: 'firma'; id: string; personId?: string }
  | { art: 'dashboard' } | { art: 'projekte' } | { art: 'projekt'; id: string }
  | { art: 'belege'; reiter?: 'offen' | 'fehlt' } | { art: 'budget' } | { art: 'meinbudget' } | { art: 'studio' } | { art: 'verkostungen' } | { art: 'einstellungen'; reiter?: string }
  | { art: 'verkaeufe' } | { art: 'verkauf'; id: string } | { art: 'anfragen' } | { art: 'anfrage'; id: string };

/** Menüpunkte: [Bereich, Name, schon umgesetzt]. Untermenüpunkte stehen in GRUPPEN unter ihrer Überschrift. */
const NAVIGATOR: [string, string, boolean][] = [
  ['dashboard', 'Dashboard', true],
  ['firma', 'Firma', true],
  ['kontakt', 'Kontakt', false],
  ['tagebuch', 'Tagebuch', true],
  ['verkauf', 'Verkauf', true],
  ['projekt', 'Projekt', true],
  ['belege', 'Belege', true],
  ['budget', 'Budget', true],
  ['meinbudget', 'Mein Budget', true],
  ['studio', 'Studio', true],
  ['verkostungen', 'Verkostungen', true],
  ['anfragen', 'Anfragen', true],
  ['auswahl', 'Auswahl', false],
  ['einstellungen', 'Einstellungen', true],
];

/** Überschriften im Menü mit ihren Untermenüpunkten; die Überschrift steht dort, wo der erste Untermenüpunkt stünde. */
const GRUPPEN: [string, string[]][] = [['Marketing', ['studio', 'verkostungen']]];
const gruppeVon = (k: string) => GRUPPEN.find(([, ks]) => ks.includes(k));

function ansichtFuer(k: string): Ansicht {
  return k === 'tagebuch' ? { art: 'tagebuch' } : k === 'dashboard' ? { art: 'dashboard' } : k === 'projekt' ? { art: 'projekte' }
    : k === 'belege' ? { art: 'belege' } : k === 'budget' ? { art: 'budget' } : k === 'meinbudget' ? { art: 'meinbudget' } : k === 'studio' ? { art: 'studio' } : k === 'verkostungen' ? { art: 'verkostungen' }
    : k === 'einstellungen' ? { art: 'einstellungen' } : k === 'verkauf' ? { art: 'verkaeufe' } : k === 'anfragen' ? { art: 'anfragen' }
    : { art: 'liste' };
}

/** Nach einer neuen Anmeldung zählt wieder der Start-Mandant (Domain der E-Mail-Adresse), nicht der zuletzt benutzte. */
const neuerStart = () => localStorage.removeItem('uplift.mandant');

/** Erst die Anmeldung, dann das CRM. */
export function App() {
  const [start] = useState(ausAdresse);
  const [status, setStatus] = useState<AnmeldeStatus | null>(null);
  const [einladung, setEinladung] = useState(start.einladung);
  const [phase, setPhase] = useState<'pruefen' | 'anmelden' | 'drin'>('pruefen');
  const [stand, setStand] = useState(0);

  const pruefen = useCallback(async () => {
    let s: AnmeldeStatus | null = null;
    try { s = await api<AnmeldeStatus>('GET', '/anmeldung'); setStatus(s); } catch { /* Server nicht erreichbar: unten */ }
    if (s && !s.testbenutzer && testbenutzer()) setzeTestbenutzer('');
    try { await api('GET', '/ich'); setPhase('drin'); setStand((x) => x + 1); } catch { setPhase('anmelden'); }
  }, []);
  useEffect(() => { if (!einladung) void pruefen(); }, [pruefen, einladung]);
  useEffect(() => beiAbmeldung(() => { setzeTestbenutzer(''); neuerStart(); setPhase('anmelden'); }), []);
  // Einladungslink in einem schon offenen Uplift-Fenster geöffnet: nur die Raute ändert sich.
  useEffect(() => {
    const neu = () => { const a = ausAdresse(); if (a.einladung) setEinladung(a.einladung); };
    window.addEventListener('hashchange', neu);
    return () => window.removeEventListener('hashchange', neu);
  }, []);

  if (einladung) {
    return <Einladungsseite token={einladung} onFertig={() => { setEinladung(undefined); setzeTestbenutzer(''); }} onAbbrechen={() => setEinladung(undefined)} />;
  }
  if (phase === 'pruefen') return null;
  if (phase === 'anmelden') {
    return <Anmeldeseite status={status} startFehler={start.fehler} onAngemeldet={() => { setzeTestbenutzer(''); void pruefen(); }}
      onTestbenutzer={(m) => { neuerStart(); setzeTestbenutzer(m); void pruefen(); }} />;
  }
  return <Crm key={stand} testbetrieb={!!status?.testbenutzer} onAbmelden={async () => {
    if (testbenutzer()) setzeTestbenutzer('');
    else await api('POST', '/anmeldung/abmelden').catch(() => undefined);
    neuerStart();
    setPhase('anmelden');
  }} />;
}

function Crm({ testbetrieb, onAbmelden }: { testbetrieb: boolean; onAbmelden: () => void }) {
  const [ich, setIch] = useState<Ich | null>(null);
  const [zugang, setZugang] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);
  const [mandantId, setMandantId] = useState<string | null>(localStorage.getItem('uplift.mandant'));
  const [ansicht, setAnsicht] = useState<Ansicht>({ art: 'liste' });
  const [neu, setNeu] = useState(false);
  /** Aufgeklappte Menü-Gruppen (z. B. Marketing); standardmäßig eingeklappt, gemerkt im Browser. */
  const [offen, setOffen] = useState<string[]>(() => { try { return JSON.parse(localStorage.getItem('uplift.menue.offen') ?? '[]'); } catch { return []; } });
  const umschalten = (g: string) => setOffen((o) => {
    const n = o.includes(g) ? o.filter((x) => x !== g) : [...o, g];
    localStorage.setItem('uplift.menue.offen', JSON.stringify(n));
    return n;
  });
  const [stand, setStand] = useState(0);
  const [meldung, setMeldung] = useState<string | null>(null);

  const melden = useCallback((s: string) => {
    setMeldung(s);
    window.setTimeout(() => setMeldung((m) => (m === s ? null : m)), 3500);
  }, []);

  const laden = useCallback(async () => {
    try {
      const d = await api<Ich>('GET', '/ich');
      setIch(d);
      setFehler(null);
      const RANG = ['leser', 'vertrieb', 'mandantenleiter', 'administrator'];
      const start = [...d.mandanten].sort((x, y) => RANG.indexOf(y.rolle ?? '') - RANG.indexOf(x.rolle ?? ''))[0];
      setMandantId((m) => (d.mandanten.some((x) => x.id === m) ? m : d.start_mandant ?? start?.id ?? null));
    } catch (e) {
      setIch(null);
      setFehler(e instanceof ApiFehler && e.status === 401 ? 'Anmeldung fehlgeschlagen.' : 'Server nicht erreichbar. Läuft die API?');
    }
  }, []);

  useEffect(() => { void laden(); }, [laden]);
  useEffect(() => { if (mandantId) localStorage.setItem('uplift.mandant', mandantId); }, [mandantId]);

  const mandant = ich?.mandanten.find((m) => m.id === mandantId) ?? null;
  /** Reihenfolge der Reiter je Ansicht: sofort anzeigen, im Hintergrund für den Benutzer speichern. */
  const reiterSetzen = useCallback((ansicht: string, reihenfolge: string[]) => {
    setIch((i) => {
      if (!i) return i;
      const r = { ...(i.reiter ?? {}) };
      if (reihenfolge.length) r[ansicht] = reihenfolge; else delete r[ansicht];
      return { ...i, reiter: r };
    });
    api('PUT', `/ich/reiter/${ansicht}`, { reihenfolge }).catch((e) => melden(e instanceof ApiFehler ? e.message : 'Reihenfolge nicht gespeichert'));
  }, [melden]);
  const darfAnlegen = mandant?.rolle && mandant.rolle !== 'leser';
  const bereich = ansicht.art === 'tagebuch' ? 'tagebuch' : ansicht.art === 'dashboard' ? 'dashboard'
    : ansicht.art === 'projekte' || ansicht.art === 'projekt' ? 'projekt' : ansicht.art === 'belege' ? 'belege'
    : ansicht.art === 'budget' ? 'budget' : ansicht.art === 'meinbudget' ? 'meinbudget' : ansicht.art === 'studio' ? 'studio' : ansicht.art === 'verkostungen' ? 'verkostungen' : ansicht.art === 'einstellungen' ? 'einstellungen'
    : ansicht.art === 'verkaeufe' || ansicht.art === 'verkauf' ? 'verkauf' : ansicht.art === 'anfragen' || ansicht.art === 'anfrage' ? 'anfragen' : 'firma';
  /** Menüpunkte, die der Benutzer im aktiven Mandanten sieht (Rolle und persönliche Ausnahmen, verwaltet unter Einstellungen). */
  // „Mein Budget“ sieht jeder: dort steht nur der eigene Anteil an Projektbudgets.
  const navigator = NAVIGATOR.filter(([k]) => k === 'meinbudget' || !mandant?.menue || mandant.menue.includes(k));
  const ausgeblendet = !!mandant?.menue && ansicht.art !== 'firma' && bereich !== 'meinbudget' && !mandant.menue.includes(bereich);
  useEffect(() => {
    if (!ausgeblendet) return;
    const erster = navigator.find(([, , aktiv]) => aktiv);
    setAnsicht(erster ? ansichtFuer(erster[0]) : { art: 'liste' });
  }, [ausgeblendet]); // eslint-disable-line react-hooks/exhaustive-deps
  /** Beim Wechsel von Benutzer oder Mandant: Listenansichten bleiben, Datensätze schließen. */
  const behalten = (a: Ansicht): Ansicht => (a.art === 'firma' ? { art: 'liste' } : a.art === 'projekt' ? { art: 'projekte' }
    : a.art === 'verkauf' ? { art: 'verkaeufe' } : a.art === 'anfrage' ? { art: 'anfragen' } : a);

  function benutzerWechseln(email: string) {
    setzeTestbenutzer(email);
    setAnsicht(behalten);
    void laden();
  }

  function oeffnen(t: { art: 'firma'; id: string; mandantId: string; personId?: string }) {
    if (ich?.mandanten.some((m) => m.id === t.mandantId)) setMandantId(t.mandantId);
    setAnsicht({ art: 'firma', id: t.id, personId: t.personId });
  }

  return (
    <ReiterKontext.Provider value={{ folge: ich?.reiter ?? {}, setzen: reiterSetzen }}>
    <div className="app" style={{ '--mc': mandant?.farbe ?? '#1d2bd8' } as React.CSSProperties}>
      <header className="kopf">
        <div className="marke">Up<b>lift</b></div>
        <div className="mandanten" role="group" aria-label="Mandant wählen">
          {ich?.mandanten.map((m) => (
            <button key={m.id} className="mandant" aria-pressed={m.id === mandantId} title={`${m.name} (${m.rolle})`}
              style={{ '--c': m.farbe } as React.CSSProperties}
              onClick={() => { setMandantId(m.id); setAnsicht(behalten); }}>
              <i />{m.kurz}
            </button>
          ))}
        </div>
        {mandant && <Suche key={ich!.id} mandant={mandant} onOeffnen={oeffnen} />}
        {darfAnlegen && <button className="btn pri" onClick={() => setNeu(true)}>+ Firma</button>}
        {mandant && <Glocke key={`${ich!.id}-${mandant.id}`} mandant={mandant} melden={melden}
          onGebucht={() => { if (ansicht.art === 'meinbudget') setStand((x) => x + 1); }} />}
        {ich && <Hilfe ichId={ich.id} mandantName={mandant?.name ?? ''}
          bereichName={(NAVIGATOR.find(([k]) => k === bereich)?.[1] ?? bereich) + (ansicht.art === 'firma' || ansicht.art === 'projekt' || ansicht.art === 'verkauf' || ansicht.art === 'anfrage' ? ' (ein Datensatz ist geöffnet)' : '')} />}
        {testbetrieb && testbenutzer() && (
          <label className="testbenutzer" title="Nur im Testzugang mit erfundenen Daten: als welcher Benutzer arbeiten">
            <span>Testbenutzer</span>
            <select value={testbenutzer()} onChange={(e) => benutzerWechseln(e.target.value)}>
              {TESTBENUTZER.map(([email, label]) => <option key={email} value={email}>{label}</option>)}
            </select>
          </label>
        )}
        {ich && (
          <button className="ichknopf" title={`${ich.name} (${ich.email}): Mein Zugang, Abmelden`} aria-label="Mein Zugang und Abmelden" onClick={() => setZugang(true)}>
            {ich.kuerzel ?? ich.name.split(/\s+/).map((w) => w[0]).join('').slice(0, 3)}
          </button>
        )}
      </header>

      <div className="rumpf">
        <nav className="navigator" aria-label="Bereiche">
          {navigator.map(([k, label, aktiv], i) => {
            const g = gruppeVon(k);
            const knopf = (
              <button key={k} disabled={!aktiv} className={(k === bereich ? 'an' : '') + (g ? ' unter' : '')} aria-current={k === bereich ? 'page' : undefined}
                title={aktiv ? undefined : 'Kommt in einem späteren Schritt'}
                onClick={() => aktiv && setAnsicht(ansichtFuer(k))}>
                {label}
              </button>
            );
            if (!g) return knopf;
            // Eingeklappt: Untermenüpunkte nur zeigen, wenn die Gruppe offen ist oder einer davon gerade geöffnet ist
            const aktivDrin = g[1].includes(bereich);
            const auf = offen.includes(g[0]) || aktivDrin;
            const sub = auf ? knopf : null;
            // Überschrift vor dem ersten sichtbaren Untermenüpunkt der Gruppe
            if (i > 0 && gruppeVon(navigator[i - 1][0]) === g) return sub;
            return [<button key={'g-' + g[0]} className={'navgruppe' + (aktivDrin ? ' an' : '')} aria-expanded={auf}
              disabled={aktivDrin} title={aktivDrin ? undefined : auf ? 'Einklappen' : 'Aufklappen'} onClick={() => umschalten(g[0])}>
              <span className="pfeil" aria-hidden="true">{auf ? '▾' : '▸'}</span>{g[0]}</button>, sub];
          })}
        </nav>
        <main>
          {fehler && <p className="fehler">{fehler}</p>}
          {ich && !mandant && <p className="leer">Dieser Benutzer hat noch keinen Mandanten.</p>}
          {mandant && ansicht.art === 'liste' && (
            <Firmenliste key={`${mandant.id}-${stand}`} mandant={mandant}
              onOeffnen={(id) => setAnsicht({ art: 'firma', id })} />
          )}
          {mandant && ansicht.art === 'tagebuch' && (
            <Tagebuch key={`${ich!.id}-${mandant.id}`} ich={ich!} mandant={mandant} melden={melden}
              onFirma={(id) => setAnsicht({ art: 'firma', id })} />
          )}
          {mandant && ansicht.art === 'dashboard' && (
            <Dashboard key={`${ich!.id}-${mandant.id}`} mandant={mandant} melden={melden}
              onProjekt={(id) => setAnsicht({ art: 'projekt', id })} />
          )}
          {mandant && ansicht.art === 'projekte' && (
            <Projektliste key={`${ich!.id}-${mandant.id}`} mandant={mandant} melden={melden}
              onOeffnen={(id) => setAnsicht({ art: 'projekt', id })} />
          )}
          {mandant && ansicht.art === 'belege' && (
            <Belege key={`${ich!.id}-${mandant.id}-${ansicht.reiter ?? ''}`} mandant={mandant} melden={melden} start={ansicht.reiter}
              onProjekt={(id) => setAnsicht({ art: 'projekt', id })} />
          )}
          {mandant && ansicht.art === 'budget' && (
            <Budget key={`${ich!.id}-${mandant.id}`} mandant={mandant} melden={melden}
              onProjekt={(id) => setAnsicht({ art: 'projekt', id })} onBelege={(reiter) => setAnsicht({ art: 'belege', reiter })} />
          )}
          {mandant && ansicht.art === 'meinbudget' && <MeinBudget key={`${ich!.id}-${mandant.id}-${stand}`} mandant={mandant} melden={melden} />}
          {mandant && ansicht.art === 'studio' && <Studio key={`${ich!.id}-${mandant.id}`} ich={ich!} mandant={mandant} melden={melden}
            onEinstellungen={() => setAnsicht({ art: 'einstellungen' })} />}
          {mandant && ansicht.art === 'einstellungen' && <Einstellungen key={`${ich!.id}-${mandant.id}-${ansicht.reiter ?? ''}`} mandant={mandant} melden={melden}
            start={ansicht.reiter} onMenueGeaendert={() => void laden()} />}
          {mandant && ansicht.art === 'verkostungen' && (
            <Verkostungen key={`${ich!.id}-${mandant.id}`} mandant={mandant} onFirma={(id) => setAnsicht({ art: 'firma', id })}
              onEinstellungen={!mandant.menue || mandant.menue.includes('einstellungen') ? () => setAnsicht({ art: 'einstellungen', reiter: 'verkostungen' }) : undefined} />
          )}
          {mandant && ansicht.art === 'verkaeufe' && (
            <Verkaufsliste key={`${ich!.id}-${mandant.id}`} mandant={mandant} melden={melden} onOeffnen={(id) => setAnsicht({ art: 'verkauf', id })} />
          )}
          {mandant && ansicht.art === 'verkauf' && (
            <Verkaufskarte key={ansicht.id} id={ansicht.id} ich={ich!} mandant={mandant} melden={melden}
              onZurueck={() => setAnsicht({ art: 'verkaeufe' })} onAnfrage={(id) => setAnsicht({ art: 'anfrage', id })}
              onGeloescht={() => { melden('Verkauf gelöscht'); setAnsicht({ art: 'verkaeufe' }); }} />
          )}
          {mandant && (ansicht.art === 'anfragen' || ansicht.art === 'anfrage') && (
            <Anfragen key={`${ich!.id}-${mandant.id}`} mandant={mandant} ich={ich!} melden={melden} start={ansicht.art === 'anfrage' ? ansicht.id : undefined}
              onVerkauf={(id) => setAnsicht({ art: 'verkauf', id })} onFirma={(id) => setAnsicht({ art: 'firma', id })}
              onProjekt={(id) => setAnsicht({ art: 'projekt', id })} />
          )}
          {mandant && ansicht.art === 'projekt' && (
            <Projektkarte key={ansicht.id} id={ansicht.id} mandant={mandant} melden={melden}
              onZurueck={() => setAnsicht({ art: 'projekte' })}
              onGeloescht={() => { melden('Projekt gelöscht'); setAnsicht({ art: 'projekte' }); }} />
          )}
          {mandant && ansicht.art === 'firma' && (
            <Firmenkarte key={`${ansicht.id}-${stand}`} id={ansicht.id} ich={ich!} mandant={mandant}
              onZurueck={() => setAnsicht({ art: 'liste' })}
              onGeloescht={() => { melden('Firma gelöscht'); setAnsicht({ art: 'liste' }); }}
              onVerkauf={(id) => setAnsicht({ art: 'verkauf', id })} onAnfrage={(id) => setAnsicht({ art: 'anfrage', id })}
              melden={melden} />
          )}
        </main>
      </div>

      {neu && mandant && (
        <NeueFirma mandant={mandant} onAbbrechen={() => setNeu(false)}
          onAngelegt={(id) => { setNeu(false); setStand((s) => s + 1); melden('Firma angelegt'); setAnsicht({ art: 'firma', id }); }} />
      )}
      {zugang && <MeinZugangDialog name={ich?.name ?? ''} onSchliessen={() => setZugang(false)} onAbmelden={onAbmelden} melden={melden} />}
      {meldung && <div className="meldung" role="status">{meldung}</div>}
    </div>
    </ReiterKontext.Provider>
  );
}

function Suche({ mandant, onOeffnen }: {
  mandant: Mandant;
  onOeffnen: (t: { art: 'firma'; id: string; mandantId: string; personId?: string }) => void;
}) {
  const [q, setQ] = useState('');
  const [alle, setAlle] = useState(false);
  const [treffer, setTreffer] = useState<Treffer | null>(null);
  const lauf = useRef(0);

  useEffect(() => {
    if (q.trim().length < 2) { setTreffer(null); return; }
    const nr = ++lauf.current;
    const t = window.setTimeout(async () => {
      const p = new URLSearchParams({ q, ...(alle ? { alle: '1' } : { mandant: mandant.id }) });
      try {
        const d = await api<Treffer>('GET', `/suche?${p}`);
        if (nr === lauf.current) setTreffer(d);
      } catch { /* Suche ist nicht kritisch */ }
    }, 200);
    return () => window.clearTimeout(t);
  }, [q, alle, mandant.id]);

  const schliessen = () => { setQ(''); setTreffer(null); };
  const leer = treffer && !treffer.firmen.length && !treffer.personen.length;

  return (
    <div className="suche">
      <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Suchen: Firma, Person …"
        aria-label="Suche" onKeyDown={(e) => e.key === 'Escape' && schliessen()} />
      <label className="schalter"><input type="checkbox" checked={alle} onChange={(e) => setAlle(e.target.checked)} /> Alle Mandanten</label>
      {treffer && (
        <div className="treffer">
          {leer && <p className="leer">Keine Treffer.</p>}
          {treffer.firmen.map((f) => (
            <button key={f.id} onClick={() => { schliessen(); onOeffnen({ art: 'firma', id: f.id, mandantId: f.mandant_id }); }}>
              <span className="mk" style={{ '--c': f.mandant_farbe } as React.CSSProperties}>{f.mandant_kurz}</span>
              <b>{f.name}</b><small>{f.ort ?? ''}</small>
            </button>
          ))}
          {treffer.personen.map((p) => (
            <button key={p.id} onClick={() => { schliessen(); onOeffnen({ art: 'firma', id: p.firma_id, mandantId: p.mandant_id, personId: p.id }); }}>
              <span className="mk" style={{ '--c': p.mandant_farbe } as React.CSSProperties}>{p.mandant_kurz}</span>
              <b>{[p.vorname, p.nachname].filter(Boolean).join(' ')}</b><small>{[p.funktion, p.firma].filter(Boolean).join(' · ')}</small>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
