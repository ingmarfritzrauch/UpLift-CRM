import { FormEvent, Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  aktivitaetDateiLaden, Anfrage, AnfrageDetail, AnfrageKriterium, AnfrageListenwerte, AnfrageNachricht, AnfrageProtokoll, AnfrageStatus, api,
  ApiFehler, Antwortvorlage, Benutzer, Erwaehnung, Ich, Mandant, tag,
} from './api';
import { Aktivitaeten, FirmaPerson, leerZuNull, useStamm } from './Verkaeufe';
import { StiftKnopf } from './Stift';
import './anfragen.css';

/*
 * Anfragen, aufgebaut wie in SuperOffice:
 *   links  Überblick · Anfrage suchen · Erwähnungen · Angeheftet (gemerkte Suchen) · Registerkarten (zuletzt geöffnet)
 *   Mitte  Überblick in vier Spalten, Suche mit Kriterien/Ergebnissen, Erwähnungen oder die Anfragekarte
 *   Karte  Kopf mit ID, Favorit, Anheften, Aktualisieren, Stift, ⋮-Menü; Reiter Nachrichten · Details · Änderungsprotokoll ·
 *          Verknüpfte Anfragen · Aktivitäten; rechts Eigenschaften, Antwortvorlagen, Nachrichtenübersicht, Anhänge.
 */

const fehlertext = (e: unknown) => (e instanceof ApiFehler ? e.message : 'Aktion fehlgeschlagen');
const heute = () => new Date().toISOString().slice(0, 10);
const zeit = (s: string | null | undefined) => (s ? new Date(s).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' }) : '');
const langZeit = (s: string) => new Date(s).toLocaleString('de-DE', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const dauer = (sek: number) => { const h = Math.floor(sek / 3600), m = Math.floor((sek % 3600) / 60); return h ? `${h}h ${m}m` : `${m}m`; };
const initialen = (n: string | null) => (n ?? '?').split(/\s+/).filter(Boolean).slice(0, 2).map((x) => x[0]).join('').toUpperCase();
const lokal = (s: string | null) => (s ? new Date(new Date(s).getTime() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16) : '');

const LEER: AnfrageListenwerte = { typen: [], kategorien: [], prioritaeten: [], eskalation_tage: {}, status: [], zugriff: [], suchfelder: {}, operatoren: {}, platzhalter: [] };
let werteCache: Promise<AnfrageListenwerte> | null = null;
function useWerte() {
  const [w, setW] = useState<AnfrageListenwerte>(LEER);
  useEffect(() => {
    werteCache ??= api<AnfrageListenwerte>('GET', '/anfragen/auswahl');
    werteCache.then(setW).catch(() => { werteCache = null; });
  }, []);
  return w;
}

/** Symbol je Anfragetyp (eigene, schlichte Zeichen). */
const TYP_SYMBOL: Record<string, string> = {
  Produktreklamation: '⚑', 'Instandhaltung/Reparatur': '🔧', Lead: '◎', Service: '🚚', Optimierung: '⚙', Bewerbung: '✉',
  Vertragsmanagement: '🗂', Datenschutz: '🔒', Stammdatenänderung: '✎', Bewertung: '★',
};
export function TypSymbol({ typ }: { typ: string }) {
  return <span className="anf-typ" title={typ} aria-label={typ}>{TYP_SYMBOL[typ] ?? '•'}</span>;
}
const STATUS_SYMBOL: Record<string, string> = { 'Zu bearbeiten': '🛠', Wiedervorlage: '📅', Erledigt: '✓' };
export function StatusPille({ a }: { a: Pick<Anfrage, 'status' | 'wiedervorlage_am'> }) {
  return (
    <span className={`anf-status s-${a.status === 'Zu bearbeiten' ? 'offen' : a.status === 'Wiedervorlage' ? 'wv' : 'fertig'}`}
      title={a.status === 'Wiedervorlage' && a.wiedervorlage_am ? `Wiedervorlage ${zeit(a.wiedervorlage_am)}` : a.status}>
      {STATUS_SYMBOL[a.status]} {a.status}
    </span>
  );
}

// ---------------------------------------------------------------- Ablage im Browser (je Benutzer und Mandant)

type Gemerkt = { name: string; gruppen: AnfrageKriterium[][] };
function useAblage<T>(schluessel: string, start: T) {
  const [w, setW] = useState<T>(() => { try { return JSON.parse(localStorage.getItem(schluessel) ?? '') as T; } catch { return start; } });
  useEffect(() => { try { setW(JSON.parse(localStorage.getItem(schluessel) ?? '') as T); } catch { setW(start); } }, [schluessel]); // eslint-disable-line react-hooks/exhaustive-deps
  const setzen = useCallback((f: (alt: T) => T) => setW((alt) => { const n = f(alt); localStorage.setItem(schluessel, JSON.stringify(n)); return n; }), [schluessel]);
  return [w, setzen] as const;
}
type Reiter = { id: string; nummer: number; betreff: string; unter: string; typ: string };

// ---------------------------------------------------------------- Tabelle (Firmenkarte, Verkauf)

export function AnfragenTabelle({ zeilen, onOeffnen }: { zeilen: Anfrage[]; onOeffnen: (id: string) => void }) {
  return (
    <div className="tabellenrahmen">
      <table className="karten">
        <thead><tr><th>ID</th><th>Titel</th><th>Typ</th><th>Status</th><th>Eigentümer</th><th>Erstellt</th></tr></thead>
        <tbody>{zeilen.map((a) => (
          <tr key={a.id} onClick={() => onOeffnen(a.id)} tabIndex={0} onKeyDown={(e) => e.key === 'Enter' && onOeffnen(a.id)} className={a.status === 'Erledigt' ? 'aus' : ''}>
            <td data-l="ID">{a.nummer}</td>
            <td className="kt">{a.ungelesen ? <b>{a.betreff}</b> : a.betreff}{a.firma && <div className="mu klein">{a.firma}</div>}</td>
            <td data-l="Typ"><TypSymbol typ={a.typ} /> {a.typ}</td>
            <td data-l="Status"><StatusPille a={a} /></td>
            <td data-l="Eigentümer">{a.eigentuemer ?? <span className="mu">–</span>}</td>
            <td data-l="Erstellt">{zeit(a.erstellt_am)}</td>
          </tr>))}</tbody>
      </table>
    </div>
  );
}

// ---------------------------------------------------------------- Neue Anfrage / Bearbeiten

export function AnfrageDialog({ mandant, a, firmaVorgabe, ich, onAbbrechen, onGespeichert }: {
  mandant: Mandant; a?: AnfrageDetail; firmaVorgabe?: string; ich?: Ich; onAbbrechen: () => void; onGespeichert: (id: string) => void;
}) {
  const [firmaId, setFirmaId] = useState(a?.firma_id ?? firmaVorgabe ?? '');
  const stamm = useStamm(mandant, firmaId);
  const w = useWerte();
  const [fehler, setFehler] = useState<string | null>(null);
  async function absenden(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const werte = leerZuNull(Object.fromEntries(new FormData(e.currentTarget)));
    try {
      const r = a ? await api<{ id: string }>('PATCH', `/anfragen/${a.id}`, werte) : await api<{ id: string }>('POST', '/anfragen', { ...werte, mandant_id: mandant.id });
      onGespeichert(r.id);
    } catch (err) { setFehler(fehlertext(err)); }
  }
  return (
    <div className="dialog-hg" onMouseDown={(e) => e.target === e.currentTarget && onAbbrechen()}>
      <form className="dialog breit" onSubmit={absenden}>
        <h2>{a ? `Anfrage ${a.nummer} bearbeiten` : `Neue Anfrage in ${mandant.kurz}`}</h2>
        <label>Titel *<input name="betreff" required autoFocus defaultValue={a?.betreff ?? ''} /></label>
        <FirmaPerson stamm={stamm} firmaId={firmaId} setFirmaId={setFirmaId} personId={a?.person_id} />
        <div className="drei">
          <label>Anfragetyp<select name="typ" defaultValue={a?.typ ?? 'Service'} key={`t${w.typen.length}`}>
            {w.typen.map((k) => <option key={k}>{k}</option>)}</select></label>
          <label>Kategorie<select name="kategorie" defaultValue={a?.kategorie ?? 'Information'} key={`k${w.kategorien.length}`}>
            {w.kategorien.map((k) => <option key={k}>{k}</option>)}</select></label>
          <label>Priorität<select name="prioritaet" defaultValue={a?.prioritaet ?? 'Normal'} key={`p${w.prioritaeten.length}`}>
            {w.prioritaeten.map((k) => <option key={k} value={k}>{k} ({w.eskalation_tage[k]} Tage)</option>)}</select></label>
        </div>
        <div className="drei">
          <label>Eigentümer<select name="eigentuemer_id" defaultValue={a ? a.eigentuemer_id ?? '' : ich?.id ?? ''} key={`e${stamm.benutzer.length}`}>
            <option value="">– niemand –</option>{stamm.benutzer.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></label>
          <label>Verkauf<select name="verkauf_id" defaultValue={a?.verkauf_id ?? ''} key={`v${stamm.verkaeufe.length}`}>
            <option value="">–</option>
            {stamm.verkaeufe.filter((v) => !firmaId || !v.firma_id || v.firma_id === firmaId || v.id === a?.verkauf_id)
              .map((v) => <option key={v.id} value={v.id}>{v.titel}</option>)}</select></label>
          <label>Projekt<select name="projekt_id" defaultValue={a?.projekt_id ?? ''} key={`pr${stamm.projekte.length}`}>
            <option value="">–</option>{stamm.projekte.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
        </div>
        {!a && <label>Anliegen (erste Nachricht)<textarea name="anliegen" rows={5} /></label>}
        {a && <label>Anliegen<textarea name="anliegen" rows={4} defaultValue={a.anliegen ?? ''} /></label>}
        <label style={{ maxWidth: 200 }}>Eingang<input type="date" name="eingang" defaultValue={a?.eingang ?? heute()} required /></label>
        {fehler && <p className="fehler">{fehler}</p>}
        <footer>
          <button type="button" className="btn" onClick={onAbbrechen}>Abbrechen</button>
          <button className="btn pri">{a ? 'Speichern' : 'Anlegen'}</button>
        </footer>
      </form>
    </div>
  );
}

// ---------------------------------------------------------------- Bereich mit Seitenleiste

type Sicht = { art: 'ueberblick' } | { art: 'suche' } | { art: 'erwaehnungen' } | { art: 'anfrage'; id: string };

export function Anfragen({ mandant, ich, start, melden, onVerkauf, onFirma, onProjekt }: {
  mandant: Mandant; ich: Ich; start?: string; melden: (s: string) => void;
  onVerkauf: (id: string) => void; onFirma: (id: string) => void; onProjekt: (id: string) => void;
}) {
  const [sicht, setSicht] = useState<Sicht>(start ? { art: 'anfrage', id: start } : { art: 'ueberblick' });
  const [neu, setNeu] = useState(false);
  const [stand, setStand] = useState(0);
  const [reiter, setReiter] = useAblage<Reiter[]>(`uplift.anfragen.reiter.${ich.id}.${mandant.id}`, []);
  const [gemerkt, setGemerkt] = useAblage<Gemerkt[]>(`uplift.anfragen.gemerkt.${ich.id}.${mandant.id}`, []);
  const [suche, setSuche] = useState<AnfrageKriterium[][] | null>(null);
  const [q, setQ] = useState('');
  const [treffer, setTreffer] = useState<Anfrage[] | null>(null);
  const [ungelesen, setUngelesen] = useState(0);
  const darf = mandant.rolle && mandant.rolle !== 'leser';
  const [eng, setEng] = useAblage<boolean>(`uplift.anfragen.eng.${ich.id}`, false);

  useEffect(() => { if (start) setSicht({ art: 'anfrage', id: start }); }, [start]);
  useEffect(() => {
    api<Erwaehnung[]>('GET', `/anfragen/erwaehnungen?mandant=${mandant.id}&ungelesen=1`).then((l) => setUngelesen(l.length)).catch(() => setUngelesen(0));
  }, [mandant.id, sicht, stand]);
  // Schnellsuche in der Seitenleiste: ID oder Titel
  useEffect(() => {
    if (q.trim().length < 2) { setTreffer(null); return; }
    const t = window.setTimeout(() => {
      const zahl = /^\d+$/.test(q.trim());
      api<Anfrage[]>('POST', '/anfragen/suche', { mandant_id: mandant.id, gruppen: [[zahl ? { feld: 'id', op: 'ist', werte: [q.trim()] } : { feld: 'betreff', op: 'enthält', werte: [q] }],
        ...(zahl ? [] : [[{ feld: 'firma', op: 'enthält', werte: [q] }]])] }).then(setTreffer).catch(() => setTreffer([]));
    }, 200);
    return () => window.clearTimeout(t);
  }, [q, mandant.id]);

  const oeffnen = useCallback((id: string) => { setQ(''); setSicht({ art: 'anfrage', id }); }, []);
  const geoeffnet = useCallback((a: Anfrage) => {
    setReiter((l) => [{ id: a.id, nummer: a.nummer, betreff: a.betreff, unter: [a.person, a.firma].filter(Boolean).join(', '), typ: a.typ },
      ...l.filter((r) => r.id !== a.id)].slice(0, 12));
  }, [setReiter]);
  const aktiv = sicht.art === 'anfrage' ? sicht.id : null;

  return (
    <div className={`anf-bereich${eng ? ' eng' : ''}`}>
      {eng && <button className="anf-icon anf-auf" title="Seitenleiste einblenden" aria-label="Seitenleiste einblenden" onClick={() => setEng(() => false)}>◧</button>}
      {!eng && <aside className="anf-seite" aria-label="Anfragen">
        <div className="kopfzeile"><h2>Anfragen</h2>
          <span className="chips" style={{ margin: 0 }}>{darf && <button className="btn klein pri" onClick={() => setNeu(true)} title="Neue Anfrage">+ Neu</button>}
            <button className="anf-icon klein" title="Seitenleiste ausblenden" aria-label="Seitenleiste ausblenden" onClick={() => setEng(() => true)}>◧</button></span></div>
        <div className="anf-schnell">
          <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="In Anfragen suchen (ID, Titel, Firma)" aria-label="In Anfragen suchen"
            onKeyDown={(e) => { if (e.key === 'Escape') setQ(''); if (e.key === 'Enter' && treffer?.[0]) oeffnen(treffer[0].id); }} />
          {treffer && (
            <div className="anf-treffer">
              {!treffer.length && <p className="leer">Keine Treffer.</p>}
              {treffer.slice(0, 12).map((a) => (
                <button key={a.id} onClick={() => oeffnen(a.id)}><TypSymbol typ={a.typ} /><span><b>{a.nummer}: {a.betreff}</b><small>{a.firma ?? ''}</small></span></button>
              ))}
            </div>
          )}
        </div>
        <nav className="anf-menue">
          <button className={sicht.art === 'ueberblick' ? 'an' : ''} onClick={() => setSicht({ art: 'ueberblick' })}>▦ Überblick</button>
          <button className={sicht.art === 'suche' ? 'an' : ''} onClick={() => { setSuche(null); setSicht({ art: 'suche' }); }}>⌕ Anfrage suchen</button>
          <button className={sicht.art === 'erwaehnungen' ? 'an' : ''} onClick={() => setSicht({ art: 'erwaehnungen' })}>
            @ Erwähnungen {ungelesen > 0 && <span className="anf-zahl">{ungelesen}</span>}</button>
        </nav>
        {gemerkt.length > 0 && (
          <section>
            <h3>Angeheftet <small>({gemerkt.length})</small></h3>
            {gemerkt.map((g, i) => (
              <div key={i} className="anf-reiter">
                <button onClick={() => { setSuche(g.gruppen); setSicht({ art: 'suche' }); }}>⌕ {g.name}</button>
                <button className="x" aria-label={`${g.name} lösen`} title="Lösen" onClick={() => setGemerkt((l) => l.filter((_, j) => j !== i))}>×</button>
              </div>
            ))}
          </section>
        )}
        <section>
          <h3>Registerkarten <small>({reiter.length})</small></h3>
          {!reiter.length && <p className="leer klein">Geöffnete Anfragen erscheinen hier.</p>}
          {reiter.map((r) => (
            <div key={r.id} className={`anf-reiter${aktiv === r.id ? ' an' : ''}`}>
              <button onClick={() => oeffnen(r.id)}><TypSymbol typ={r.typ} /><span><b>{r.nummer}: {r.betreff}</b><small>{r.unter}</small></span></button>
              <button className="x" aria-label={`${r.nummer} schließen`} title="Schließen"
                onClick={() => { setReiter((l) => l.filter((x) => x.id !== r.id)); if (aktiv === r.id) setSicht({ art: 'ueberblick' }); }}>×</button>
            </div>
          ))}
        </section>
      </aside>}
      <div className="anf-inhalt">
        {sicht.art === 'ueberblick' && <Ueberblick key={`${mandant.id}-${stand}`} mandant={mandant} ich={ich} onOeffnen={oeffnen} />}
        {sicht.art === 'suche' && <Suche key={`${mandant.id}-${JSON.stringify(suche)}`} mandant={mandant} start={suche} onOeffnen={oeffnen}
          onMerken={(g) => { setGemerkt((l) => [...l, g]); melden(`„${g.name}“ angeheftet`); }} />}
        {sicht.art === 'erwaehnungen' && <Erwaehnungen key={mandant.id} mandant={mandant} onOeffnen={oeffnen} onGeaendert={() => setStand((s) => s + 1)} />}
        {sicht.art === 'anfrage' && (
          <Anfragekarte key={sicht.id} id={sicht.id} ich={ich} mandant={mandant} melden={melden} onGeladen={geoeffnet} onOeffnen={oeffnen}
            onVerkauf={onVerkauf} onFirma={onFirma} onProjekt={onProjekt}
            onGeloescht={() => { setReiter((l) => l.filter((x) => x.id !== sicht.id)); melden('Anfrage gelöscht'); setSicht({ art: 'ueberblick' }); }} />
        )}
      </div>
      {neu && <AnfrageDialog mandant={mandant} ich={ich} onAbbrechen={() => setNeu(false)}
        onGespeichert={(id) => { setNeu(false); melden('Anfrage angelegt'); oeffnen(id); }} />}
    </div>
  );
}

// ---------------------------------------------------------------- Überblick

function Ueberblick({ mandant, ich, onOeffnen }: { mandant: Mandant; ich: Ich; onOeffnen: (id: string) => void }) {
  const [alle, setAlle] = useState<Anfrage[] | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const [alt, setAlt] = useState<Record<string, boolean>>({});
  const laden = useCallback(() => {
    api<Anfrage[]>('GET', `/anfragen?mandant=${mandant.id}`).then((l) => { setAlle(l); setFehler(null); }).catch((e) => setFehler(fehlertext(e)));
  }, [mandant.id]);
  useEffect(() => { laden(); }, [laden]);
  const offen = (alle ?? []).filter((a) => a.status !== 'Erledigt');
  const spalten: [string, string, Anfrage[], string][] = [
    ['nicht', 'Nicht zugeordnete Anfragen', offen.filter((a) => !a.eigentuemer_id), 'Alle offenen Anfragen haben einen Eigentümer.'],
    ['eigene', 'Eigene unbearbeitete Anfragen', offen.filter((a) => a.eigentuemer_id === ich.id), 'Keine offenen Anfragen für dich.'],
    ['fav', 'Meine Favoriten', (alle ?? []).filter((a) => a.favorit), 'Mit ☆ in einer Anfrage zu den Favoriten nehmen.'],
    ['neu', 'Zuletzt eingegangene Anfragen', (alle ?? []).slice(0, 50), 'Noch keine Anfragen.'],
  ];
  return (
    <section className="anf-ueberblick">
      <div className="kopfzeile anf-kopf"><h1>Überblick</h1><button className="btn klein" onClick={laden} title="Aktualisieren">↻ Aktualisieren</button></div>
      {fehler && <p className="fehler">{fehler}</p>}
      {!alle && !fehler && <p className="leer">Lädt …</p>}
      {alle && (
        <div className="anf-spalten">
          {spalten.map(([k, titel, zeilen, leer]) => {
            const sortiert = [...zeilen].sort((x, y) => (alt[k] ? 1 : -1) * (Date.parse(x.letzte_nachricht_am) - Date.parse(y.letzte_nachricht_am)));
            return (
              <div key={k} className="anf-spalte">
                <div className="kopfzeile"><h3>{titel} <small className="mu">({zeilen.length})</small></h3>
                  <button className="lnk" onClick={() => setAlt((s) => ({ ...s, [k]: !s[k] }))} title={alt[k] ? 'Älteste zuerst' : 'Neueste zuerst'}
                    aria-label="Sortierung umkehren">{alt[k] ? '↑' : '↓'}</button></div>
                {!zeilen.length && <p className="leer klein">{leer}</p>}
                {sortiert.map((a) => <Karte key={a.id} a={a} onOeffnen={onOeffnen} />)}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

function Karte({ a, onOeffnen }: { a: Anfrage; onOeffnen: (id: string) => void }) {
  return (
    <button className={`anf-karte${a.ungelesen ? ' ungelesen' : ''}`} onClick={() => onOeffnen(a.id)}>
      <TypSymbol typ={a.typ} />
      <span className="t"><span className="b">{a.betreff}</span>
        <span className="u"><small>ID{a.nummer}{a.firma ? ` · ${a.firma}` : ''}</small><StatusPille a={a} /></span></span>
      {a.ungelesen && <i className="punkt" aria-label="ungelesen" />}
    </button>
  );
}

// ---------------------------------------------------------------- Anfrage suchen

const FELD_LABEL: Record<string, string> = {
  eigentuemer: 'Eigentümer', status: 'Status', typ: 'Anfragetyp', kategorie: 'Kategorie', prioritaet: 'Priorität', zugriff: 'Zugriffsstufe',
  betreff: 'Titel', firma: 'Firma', person: 'Person', text: 'Text in Nachrichten', kundennummer: 'Kundennummer', lieferschein: 'Lieferscheinnummer',
  id: 'Anfrage-ID', erstellt: 'Erstellt', geaendert: 'Zuletzt geändert', frist: 'Bearbeitungsfrist',
};
const STANDARD: AnfrageKriterium[][] = [[
  { feld: 'eigentuemer', op: 'ist eines von', werte: ['ich'] },
  { feld: 'status', op: 'ist eines von', werte: ['Zu bearbeiten', 'Wiedervorlage'] },
]];

function Suche({ mandant, start, onOeffnen, onMerken }: {
  mandant: Mandant; start: AnfrageKriterium[][] | null; onOeffnen: (id: string) => void; onMerken: (g: Gemerkt) => void;
}) {
  const w = useWerte();
  const [gruppen, setGruppen] = useState<AnfrageKriterium[][]>(start ?? STANDARD);
  const [reiter, setReiter] = useState<'kriterien' | 'ergebnisse'>(start ? 'ergebnisse' : 'kriterien');
  const [ergebnis, setErgebnis] = useState<Anfrage[] | null>(null);
  const [vorschau, setVorschau] = useState<Anfrage | null>(null);
  const [mitVorschau, setMitVorschau] = useState(true);
  const [fehler, setFehler] = useState<string | null>(null);
  const [benutzer, setBenutzer] = useState<Benutzer[]>([]);
  useEffect(() => { api<Benutzer[]>('GET', `/benutzer?mandant=${mandant.id}`).then(setBenutzer).catch(() => undefined); }, [mandant.id]);

  const suchen = useCallback(async (g = gruppen) => {
    try { setErgebnis(await api<Anfrage[]>('POST', '/anfragen/suche', { mandant_id: mandant.id, gruppen: g })); setFehler(null); setReiter('ergebnisse'); }
    catch (e) { setFehler(fehlertext(e)); }
  }, [gruppen, mandant.id]);
  useEffect(() => { if (start) void suchen(start); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const optionen = (feld: string): [string, string][] => feld === 'eigentuemer'
    ? [['ich', 'Ich'], ['niemand', '– niemand –'], ...benutzer.map((b) => [b.id, b.name] as [string, string])]
    : feld === 'status' ? w.status.map((s) => [s, s]) : feld === 'typ' ? w.typen.map((s) => [s, s]) : feld === 'kategorie' ? w.kategorien.map((s) => [s, s])
    : feld === 'prioritaet' ? w.prioritaeten.map((s) => [s, s]) : feld === 'zugriff' ? w.zugriff.map((s) => [s, s]) : [];
  const setze = (gi: number, ki: number, k: Partial<AnfrageKriterium>) =>
    setGruppen((l) => l.map((g, i) => (i !== gi ? g : g.map((x, j) => (j !== ki ? x : { ...x, ...k })))));

  return (
    <section className="anf-suche">
      <div className="segmente" role="tablist">
        <button role="tab" aria-selected={reiter === 'kriterien'} onClick={() => setReiter('kriterien')}>Kriterien</button>
        <button role="tab" aria-selected={reiter === 'ergebnisse'} onClick={() => setReiter('ergebnisse')} disabled={!ergebnis}>Ergebnisse</button>
      </div>
      {fehler && <p className="fehler">{fehler}</p>}
      {reiter === 'kriterien' && (
        <div className="karte anf-kriterien">
          {gruppen.map((g, gi) => (
            <Fragment key={gi}>
              {gi > 0 && <div className="anf-oder"><span>Oder</span><button className="x" aria-label="Gruppe entfernen" onClick={() => setGruppen((l) => l.filter((_, i) => i !== gi))}>×</button></div>}
              {g.map((k, ki) => {
                const art = w.suchfelder[k.feld] ?? 'text';
                const ops = w.operatoren[art] ?? [];
                const ohneWert = k.op === 'ist leer' || k.op === 'ist nicht leer';
                const opt = optionen(k.feld);
                return (
                  <div key={ki} className="anf-krit">
                    <select aria-label="Feld" value={k.feld} onChange={(e) => {
                      const a2 = w.suchfelder[e.target.value]; setze(gi, ki, { feld: e.target.value, op: (w.operatoren[a2] ?? [''])[0], werte: [] });
                    }}>{Object.keys(w.suchfelder).map((f) => <option key={f} value={f}>{FELD_LABEL[f] ?? f}</option>)}</select>
                    <select aria-label="Bedingung" value={k.op} onChange={(e) => setze(gi, ki, { op: e.target.value })}>
                      {ops.map((o) => <option key={o}>{o}</option>)}</select>
                    {ohneWert ? <span /> : art === 'liste' ? (
                      <div className="anf-werte">
                        {k.werte.map((v) => <span key={v} className="chip">{opt.find((o) => o[0] === v)?.[1] ?? v}
                          <button type="button" aria-label="entfernen" onClick={() => setze(gi, ki, { werte: k.werte.filter((x) => x !== v) })}>×</button></span>)}
                        <select aria-label="Werte auswählen" value="" onChange={(e) => e.target.value && setze(gi, ki, { werte: [...k.werte, e.target.value] })}>
                          <option value="">Objekte auswählen</option>
                          {opt.filter((o) => !k.werte.includes(o[0])).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                        </select>
                      </div>
                    ) : (
                      <input aria-label="Wert" type={art === 'datum' ? 'date' : art === 'zahl' ? 'number' : 'text'} value={k.werte[0] ?? ''}
                        onChange={(e) => setze(gi, ki, { werte: [e.target.value] })} onKeyDown={(e) => e.key === 'Enter' && void suchen()} />
                    )}
                    <span className="mu klein">UND</span>
                    <button className="x" aria-label="Kriterium entfernen" onClick={() => setGruppen((l) => l.map((x, i) => (i !== gi ? x : x.filter((_, j) => j !== ki))).filter((x) => x.length || l.length === 1))}>×</button>
                  </div>
                );
              })}
              <button className="btn klein pri" onClick={() => setGruppen((l) => l.map((x, i) => (i !== gi ? x : [...x, { feld: 'betreff', op: 'enthält', werte: [] }])))}>⊕ Kriterium hinzufügen</button>
            </Fragment>
          ))}
          <div className="anf-oder"><button className="btn klein" onClick={() => setGruppen((l) => [...l, [{ feld: 'betreff', op: 'enthält', werte: [] }]])}>Oder</button></div>
          <footer className="anf-fuss">
            <button className="btn klein" onClick={() => setGruppen([[]])}>Alles löschen</button>
            <button className="btn klein" onClick={() => setGruppen(STANDARD)}>Auf Standard zurücksetzen</button>
            <span style={{ flex: 1 }} />
            <button className="btn pri" onClick={() => void suchen()}>Suchen</button>
          </footer>
        </div>
      )}
      {reiter === 'ergebnisse' && ergebnis && (
        <div className={`anf-ergebnis${mitVorschau ? ' mit' : ''}`}>
          <div className="karte liste">
            {!ergebnis.length ? <p className="leer">Es wurden keine übereinstimmenden Anfragen gefunden.</p> : (
              <div className="tabellenrahmen"><table className="karten">
                <thead><tr><th>Anfrage-ID</th><th>Titel</th><th>Firma</th><th>Erstellt</th><th>Zuletzt geändert</th><th>Kategorie</th><th>Status</th></tr></thead>
                <tbody>{ergebnis.map((a) => (
                  <tr key={a.id} tabIndex={0} onClick={() => onOeffnen(a.id)} onKeyDown={(e) => e.key === 'Enter' && onOeffnen(a.id)}
                    onMouseEnter={() => setVorschau(a)} onFocus={() => setVorschau(a)}>
                    <td>{a.nummer}</td><td className="kt">{a.ungelesen ? <b>{a.betreff}</b> : a.betreff}</td><td>{a.firma ?? ''}</td>
                    <td>{zeit(a.erstellt_am)}</td><td>{zeit(a.geaendert_am ?? a.erstellt_am)}</td><td>{a.kategorie}</td><td><StatusPille a={a} /></td>
                  </tr>))}</tbody>
              </table></div>
            )}
            <footer className="anf-fuss">
              <button className="lnk" onClick={() => setMitVorschau(!mitVorschau)}>{mitVorschau ? 'Vorschau ausblenden' : 'Vorschau einblenden'}</button>
              <span style={{ flex: 1 }} />
              <span className="mu">Anzahl: {ergebnis.length}</span>
              <button className="btn klein" onClick={() => setReiter('kriterien')}>Zurück</button>
              <button className="btn klein pri" onClick={() => { const name = prompt('Name für die angeheftete Suche:', 'Meine Suche'); if (name?.trim()) onMerken({ name: name.trim(), gruppen }); }}>Suche anheften</button>
              <button className="btn klein" onClick={() => void suchen()} title="Aktualisieren" aria-label="Aktualisieren">↻</button>
            </footer>
          </div>
          {mitVorschau && <aside className="karte anf-vorschau">{vorschau ? <Vorschau a={vorschau} /> : <p className="leer">Zeige auf eine Anfrage, um die Vorschau zu sehen.</p>}</aside>}
        </div>
      )}
    </section>
  );
}

function Vorschau({ a }: { a: Anfrage }) {
  return (
    <div>
      <div className="anf-vkopf"><TypSymbol typ={a.typ} /><div><b>{a.betreff}</b><div className="mu klein">{[a.person, a.firma].filter(Boolean).join(', ')}</div></div>{a.favorit && <span title="Favorit">★</span>}</div>
      <dl className="anf-dl">
        <dt>ID</dt><dd>{a.nummer}</dd><dt>Bearbeitungsfrist</dt><dd>{zeit(a.frist)}</dd><dt>Zuletzt geändert</dt><dd>{zeit(a.geaendert_am ?? a.erstellt_am)}</dd>
        <dt>Eigentümer</dt><dd>{a.eigentuemer ?? '–'}</dd><dt>Status</dt><dd><StatusPille a={a} /></dd><dt>Kategorie</dt><dd>{a.kategorie}</dd>
        <dt>Priorität</dt><dd>{a.prioritaet}</dd>
      </dl>
      <h4>Details</h4>
      <dl className="anf-dl">
        <dt>Person</dt><dd>{a.person ?? '–'}</dd><dt>E-Mail</dt><dd>{a.person_email ?? '–'}</dd><dt>Telefon</dt><dd>{a.person_telefon ?? a.person_mobil ?? '–'}</dd>
        <dt>Firma</dt><dd>{a.firma ?? '–'}</dd><dt>Zugriffsstufe</dt><dd>{a.zugriff}</dd><dt>Verkauf</dt><dd>{a.verkauf ?? '–'}</dd>
        <dt>Projekt</dt><dd>{a.projekt ?? '–'}</dd><dt>Erstellt</dt><dd>{zeit(a.erstellt_am)}</dd>
      </dl>
    </div>
  );
}

// ---------------------------------------------------------------- Erwähnungen

function Erwaehnungen({ mandant, onOeffnen, onGeaendert }: { mandant: Mandant; onOeffnen: (id: string) => void; onGeaendert: () => void }) {
  const [nur, setNur] = useState(false);
  const [l, setL] = useState<Erwaehnung[] | null>(null);
  const laden = useCallback(() => { api<Erwaehnung[]>('GET', `/anfragen/erwaehnungen?mandant=${mandant.id}${nur ? '&ungelesen=1' : ''}`).then(setL).catch(() => setL([])); }, [mandant.id, nur]);
  useEffect(() => { laden(); }, [laden]);
  async function gelesen(e: Erwaehnung, g: boolean) { await api('PATCH', `/anfragen/erwaehnungen/${e.id}`, { gelesen: g }).catch(() => undefined); laden(); onGeaendert(); }
  return (
    <section>
      <div className="kopfzeile anf-kopf"><h1>Erwähnungen</h1><button className="btn klein" onClick={laden}>↻ Aktualisieren</button></div>
      <div className="karte">
        <select aria-label="Filter" value={nur ? 'u' : 'a'} onChange={(e) => setNur(e.target.value === 'u')} className="filter">
          <option value="a">Alle Erwähnungen</option><option value="u">Ungelesene Erwähnungen</option></select>
        {l && !l.length && <div className="anf-leer"><b>Bisher keine Erwähnungen</b><p className="mu">Wenn ein Kollege dich in einer Notiz zu einer Anfrage mit @ erwähnt, erscheint das hier.</p></div>}
        {l && l.map((e) => (
          <div key={e.id} className={`anf-erw${e.gelesen ? '' : ' ungelesen'}`}>
            <button className="t" onClick={() => { void gelesen(e, true); onOeffnen(e.anfrage_id); }}>
              <b>{e.nummer}: {e.betreff}</b><small className="mu">{e.von ?? 'Jemand'} · {zeit(e.erstellt_am)}{e.firma ? ` · ${e.firma}` : ''}</small>
              <span>{e.text}</span>
            </button>
            <button className="lnk" onClick={() => void gelesen(e, !e.gelesen)}>{e.gelesen ? 'Als ungelesen markieren' : 'Als gelesen markieren'}</button>
          </div>
        ))}
      </div>
    </section>
  );
}

// ---------------------------------------------------------------- Anfragekarte

type KReiter = 'nachrichten' | 'details' | 'protokoll' | 'verknuepft' | 'aktivitaeten';
type Leiste = 'eigenschaften' | 'vorlagen' | 'liste' | 'anhaenge';
type Entwurf = { art: 'antwort' | 'weiterleitung' | 'notiz' | 'eingang'; an: string; cc: string; text: string; intern: boolean; erwaehnt: string[] };

function Anfragekarte({ id, ich, mandant, melden, onGeladen, onOeffnen, onGeloescht, onVerkauf, onFirma, onProjekt }: {
  id: string; ich: Ich; mandant: Mandant; melden: (s: string) => void; onGeladen: (a: Anfrage) => void; onOeffnen: (id: string) => void;
  onGeloescht: () => void; onVerkauf: (id: string) => void; onFirma: (id: string) => void; onProjekt: (id: string) => void;
}) {
  const [a, setA] = useState<AnfrageDetail | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const [reiter, setReiter] = useState<KReiter>('nachrichten');
  const [leiste, setLeiste] = useState<Leiste>('eigenschaften');
  const [bearbeiten, setBearbeiten] = useState(false);
  const [menue, setMenue] = useState(false);
  const [waehlen, setWaehlen] = useState<null | 'verknuepfen' | 'zusammenfuehren'>(null);
  const [aufteilen, setAufteilen] = useState(false);
  const [entwurf, setEntwurf] = useState<Entwurf | null>(null);
  const geladen = useRef(onGeladen); geladen.current = onGeladen;

  const laden = useCallback(async () => {
    try { const d = await api<AnfrageDetail>('GET', `/anfragen/${id}`); setA(d); setFehler(null); geladen.current(d); } catch (e) {
      setFehler(e instanceof ApiFehler && e.status === 404 ? 'Diese Anfrage gibt es nicht oder du darfst sie nicht sehen.' : fehlertext(e));
    }
  }, [id]);
  useEffect(() => { void laden(); }, [laden]);
  async function aktion(fn: () => Promise<unknown>, ok: string) {
    try { const r = await fn(); if (r && typeof r === 'object' && 'nachrichten' in r) setA(r as AnfrageDetail); else await laden(); melden(ok); return true; }
    catch (e) { melden(fehlertext(e)); return false; }
  }
  if (fehler) return <section><p className="fehler">{fehler}</p></section>;
  if (!a) return <p className="leer">Lädt …</p>;
  const r = a.rechte;
  const patch = (w: Record<string, unknown>, ok = 'Gespeichert') => aktion(() => api('PATCH', `/anfragen/${id}`, w), ok);
  const vorlage = (art: Entwurf['art'], alle = false): Entwurf => ({
    art, an: art === 'antwort' ? [a.person_email, ...(alle ? (a.nachrichten.find((n) => n.art === 'eingang')?.cc ?? '').split(/[,;]\s*/) : [])].filter(Boolean).join(', ') : '',
    cc: '', text: art === 'weiterleitung' ? `\n\n---------- Weitergeleitete Anfrage ${a.nummer}: ${a.betreff} ----------\n${a.nachrichten.find((n) => n.art === 'eingang')?.text ?? a.anliegen ?? ''}` : '',
    intern: art === 'notiz', erwaehnt: [],
  });

  async function loeschen() {
    setMenue(false);
    if (!a || !confirm(`Anfrage ${a.nummer} „${a.betreff}“ löschen?`)) return;
    try { await api('DELETE', `/anfragen/${id}`); onGeloescht(); } catch (e) { melden(fehlertext(e)); }
  }

  return (
    <section className="anf-karte-seite">
      <div className="karte anf-kopfkarte">
        <div className="anf-titel">
          <TypSymbol typ={a.typ} />
          <div>
            <h1>{a.betreff}</h1>
            <div className="mu">
              {a.person && <span>{a.person}</span>}{a.person && a.firma && ', '}
              {a.firma_id && <button className="link" onClick={() => onFirma(a.firma_id!)}>{a.firma}</button>}
            </div>
          </div>
          <div className="anf-werkzeuge">
            <span className="anf-id">ID: <b>{a.nummer}</b></span>
            <button className={`anf-icon${a.favorit ? ' an' : ''}`} aria-pressed={a.favorit} title={a.favorit ? 'Aus Favoriten entfernen' : 'Zu Favoriten'}
              onClick={() => void aktion(() => api(a.favorit ? 'DELETE' : 'PUT', `/anfragen/${id}/favorit`), a.favorit ? 'Aus Favoriten entfernt' : 'Zu Favoriten')}>{a.favorit ? '★' : '☆'}</button>
            <button className="anf-icon" title="Aktualisieren" aria-label="Aktualisieren" onClick={() => void laden()}>↻</button>
            {r.bearbeiten && <StiftKnopf onClick={() => setBearbeiten(true)} />}
            <div className="anf-menue-wrap">
              <button className="anf-icon" aria-haspopup="menu" aria-expanded={menue} aria-label="Weitere Aktionen" onClick={() => setMenue(!menue)}>⋮</button>
              {menue && (
                <div className="anf-pop" role="menu" onMouseLeave={() => setMenue(false)}>
                  {r.bearbeiten && <>
                    <button role="menuitem" disabled={a.eigentuemer_id === ich.id} onClick={() => { setMenue(false); void aktion(() => api('POST', `/anfragen/${id}/annehmen`), 'Angenommen'); }}>Annehmen</button>
                    <button role="menuitem" onClick={() => { setMenue(false); setWaehlen('verknuepfen'); }}>Verknüpfen</button>
                    <button role="menuitem" disabled={!a.nachrichten.length} onClick={() => { setMenue(false); setAufteilen(true); }}>Aufteilen</button>
                    {r.loeschen && <button role="menuitem" onClick={() => { setMenue(false); setWaehlen('zusammenfuehren'); }}>Zusammenführen</button>}
                  </>}
                  <button role="menuitem" onClick={() => { setMenue(false); window.print(); }}>Drucken</button>
                  <button role="menuitem" onClick={() => { setMenue(false); void aktion(() => api('DELETE', `/anfragen/${id}/gelesen`), 'Als ungelesen markiert'); }}>Als ungelesen markieren</button>
                  {r.bearbeiten && <button role="menuitem" onClick={() => { setMenue(false); if (confirm('Als Spam markieren? Die Anfrage wird erledigt und verschwindet aus den Listen.')) void aktion(() => api('POST', `/anfragen/${id}/spam`), 'Als Spam markiert'); }}>Als Spam markieren</button>}
                  {r.loeschen && <button role="menuitem" className="gefahr" onClick={() => void loeschen()}>Löschen</button>}
                </div>
              )}
            </div>
          </div>
        </div>
        <dl className="anf-kurz">
          {a.projekt_id && <><dt>Projekt</dt><dd><button className="link" onClick={() => onProjekt(a.projekt_id!)}>{a.projekt}</button></dd></>}
          {a.verkauf_id && <><dt>Verkauf</dt><dd><button className="link" onClick={() => onVerkauf(a.verkauf_id!)}>{a.verkauf}</button></dd></>}
          <dt>Kategorie</dt><dd>{a.kategorie}</dd>
          <dt>Status</dt><dd><StatusPille a={a} />{a.spam && <span className="chip warn">Spam</span>}</dd>
        </dl>
      </div>

      <div className="anf-koerper">
        <div className="karte anf-haupt">
          <div className="segmente anf-reiterleiste" role="tablist">
            {([['nachrichten', 'Nachrichten'], ['details', 'Details'], ['protokoll', 'Änderungsprotokoll'], ['verknuepft', `Verknüpfte Anfragen (${a.verknuepft.length})`],
              ['aktivitaeten', `Aktivitäten (${a.aktivitaeten.length})`]] as [KReiter, string][]).map(([k, l]) => (
              <button key={k} role="tab" aria-selected={reiter === k} onClick={() => setReiter(k)}>{l}</button>))}
          </div>
          {reiter === 'nachrichten' && (
            <Nachrichten a={a} ich={ich} mandant={mandant} darf={r.bearbeiten} entwurf={entwurf} setEntwurf={setEntwurf} vorlage={vorlage}
              onGesendet={(d, ok) => { setA(d); setEntwurf(null); melden(ok); }} melden={melden}
              onMarkieren={(n) => void aktion(() => api('PATCH', `/anfragen/${id}/nachrichten/${n.id}`, { markiert: !n.markiert }), n.markiert ? 'Markierung entfernt' : 'Markiert')} />
          )}
          {reiter === 'details' && (
            <dl className="anf-details">
              <dt>ID</dt><dd>{a.nummer}</dd><dt>Erstellt</dt><dd>{zeit(a.erstellt_am)}</dd>
              <dt>Bearbeitungsfrist</dt><dd className={a.frist && a.status !== 'Erledigt' && Date.parse(a.frist) < Date.now() ? 'rot' : ''}>{zeit(a.frist)}</dd>
              <dt>Zuletzt geändert</dt><dd>{zeit(a.geaendert_am ?? a.erstellt_am)}</dd><dt>Abgeschlossen</dt><dd>{zeit(a.abgeschlossen_am)}</dd>
              <dt>Beantwortet am</dt><dd>{zeit(a.beantwortet_am)}</dd><dt>Erstellt von</dt><dd>{a.erstellt_von_name ?? ''}</dd>
              <dt>Eingang</dt><dd>{tag(a.eingang)}</dd><dt>Wiedervorlage</dt><dd>{zeit(a.wiedervorlage_am)}</dd>
              <dt>Zugriffsstufe</dt><dd>{a.zugriff}</dd><dt>Verkauf</dt><dd>{a.verkauf ?? ''}</dd><dt>Projekt</dt><dd>{a.projekt ?? ''}</dd>
              <dt>Kundennummer</dt><dd>{a.kundennummer ?? ''}</dd><dt>Lieferscheinnummer</dt><dd>{a.lieferschein ?? ''}</dd>
              <dt>Fertigstellung bis</dt><dd>{tag(a.fertig_bis)}</dd><dt>Mandant</dt><dd>{a.mandant_kurz}</dd>
            </dl>
          )}
          {reiter === 'protokoll' && <Protokoll id={a.id} stand={a.geaendert_am ?? ''} />}
          {reiter === 'verknuepft' && (
            <div>
              {!a.verknuepft.length && <p className="leer">Keine verknüpften Anfragen.</p>}
              {a.verknuepft.map((v) => (
                <div key={v.id} className="anf-verkn">
                  <Karte a={v} onOeffnen={onOeffnen} />
                  {r.bearbeiten && <button className="lnk" onClick={() => void aktion(() => api('DELETE', `/anfragen/${id}/verknuepfungen/${v.id}`), 'Beziehung entfernt')}>Beziehung entfernen</button>}
                </div>
              ))}
              {r.bearbeiten && <button className="btn klein" onClick={() => setWaehlen('verknuepfen')}>⊕ Beziehung hinzufügen</button>}
            </div>
          )}
          {reiter === 'aktivitaeten' && (
            <Aktivitaeten ziel="anfrage" id={a.id} aktivitaeten={a.aktivitaeten} ich={ich} mandant={mandant} darf={r.bearbeiten} studio={false} melden={melden}
              onGeaendert={() => void laden()}
              vorlage={{ anfrage_id: a.id, firma_id: a.firma_id ?? undefined, person_id: a.person_id ?? undefined, verkauf_id: a.verkauf_id ?? undefined }} />
          )}
        </div>

        <aside className="karte anf-leiste">
          <div className="anf-leiste-inhalt">
            {leiste === 'eigenschaften' && <Eigenschaften a={a} mandant={mandant} darf={r.bearbeiten} patch={patch} />}
            {leiste === 'vorlagen' && <Vorlagen mandant={mandant} darf={r.bearbeiten} melden={melden}
              onEinfuegen={(t) => { const text = platzhalter(t, a, ich); setReiter('nachrichten'); setEntwurf((e) => (e ? { ...e, text: e.text ? `${e.text}\n${text}` : text } : { ...vorlage('antwort'), text })); }}
              entwurf={entwurf?.text ?? ''} />}
            {leiste === 'liste' && (
              <div><h3>Nachrichten</h3>
                {!a.nachrichten.length && <p className="leer klein">Noch keine Nachrichten.</p>}
                {a.nachrichten.map((n) => (
                  <button key={n.id} className={`anf-mini${n.art === 'notiz' ? ' notiz' : ''}`} onClick={() => { setReiter('nachrichten'); document.getElementById(`n-${n.id}`)?.scrollIntoView({ behavior: 'smooth' }); }}>
                    <b>{n.art === 'eingang' ? (a.person ?? 'Kunde') : n.erstellt_von_name ?? 'Wir'}</b><small>{zeit(n.erstellt_am)}</small>
                    <span>{ART_LABEL[n.art]}</span><span className="mu">{n.text.slice(0, 80)}</span>
                  </button>))}
              </div>
            )}
            {leiste === 'anhaenge' && (
              <div><h3>Anhänge</h3>
                {!a.aktivitaeten.some((x) => x.datei_name) && <p className="leer klein">Keine Dateien. Dateien unter „Aktivitäten“ hochladen (gehen nie nach Studio).</p>}
                {a.aktivitaeten.filter((x) => x.datei_name).map((x) => (
                  <button key={x.id} className="anf-mini" onClick={() => aktivitaetDateiLaden(x.id, x.datei_name!).catch((e) => melden(fehlertext(e)))}>
                    <b>📎 {x.datei_name}</b><small>{tag(x.datum)}</small></button>))}
              </div>
            )}
          </div>
          <nav className="anf-leiste-icons" aria-label="Seitenleiste">
            {([['eigenschaften', '☰', 'Eigenschaften'], ['vorlagen', '📄', 'Antwortvorlagen'], ['liste', '💬', 'Nachrichten'], ['anhaenge', '📎', 'Anhänge']] as [Leiste, string, string][])
              .map(([k, s, l]) => <button key={k} className={leiste === k ? 'an' : ''} title={l} aria-label={l} aria-pressed={leiste === k} onClick={() => setLeiste(k)}>{s}</button>)}
          </nav>
        </aside>
      </div>

      {bearbeiten && <AnfrageDialog mandant={mandant} a={a} onAbbrechen={() => setBearbeiten(false)}
        onGespeichert={() => { setBearbeiten(false); melden('Gespeichert'); void laden(); }} />}
      {waehlen && <AnfrageWaehlen mandant={mandant} ohne={[a.id, ...a.verknuepft.map((v) => v.id)]}
        titel={waehlen === 'verknuepfen' ? 'Mit Anfrage verknüpfen' : 'Andere Anfrage hierher zusammenführen'}
        hinweis={waehlen === 'zusammenfuehren' ? 'Nachrichten, Aktivitäten und Verknüpfungen der gewählten Anfrage kommen hierher; die gewählte Anfrage wird danach gelöscht.' : undefined}
        onAbbrechen={() => setWaehlen(null)}
        onGewaehlt={(x) => { const w = waehlen; setWaehlen(null);
          if (w === 'zusammenfuehren' && !confirm(`Anfrage ${x.nummer} „${x.betreff}“ hierher zusammenführen und danach löschen?`)) return;
          void aktion(() => api('POST', `/anfragen/${id}/${w === 'verknuepfen' ? 'verknuepfungen' : 'zusammenfuehren'}`, { anfrage_id: x.id }), w === 'verknuepfen' ? 'Verknüpft' : 'Zusammengeführt'); }} />}
      {aufteilen && <Aufteilen a={a} onAbbrechen={() => setAufteilen(false)}
        onAufgeteilt={(neu) => { setAufteilen(false); melden(`Neue Anfrage ${neu.nummer} angelegt`); onOeffnen(neu.id); }} melden={melden} />}
    </section>
  );
}

/** Platzhalter einer Antwortvorlage füllen. */
function platzhalter(t: string, a: Anfrage, ich: Ich) {
  return t.replace(/\{vorname\}/g, a.person_vorname ?? a.person ?? '').replace(/\{person\}/g, a.person ?? '').replace(/\{firma\}/g, a.firma ?? '')
    .replace(/\{betreff\}/g, a.betreff).replace(/\{id\}/g, String(a.nummer)).replace(/\{ich\}/g, ich.name);
}

const ART_LABEL: Record<AnfrageNachricht['art'], string> = { eingang: 'Eingang', antwort: 'Beantwortet', weiterleitung: 'Weitergeleitet', notiz: 'Interne Notiz' };

function Nachrichten({ a, ich, mandant, darf, entwurf, setEntwurf, vorlage, onGesendet, onMarkieren, melden }: {
  a: AnfrageDetail; ich: Ich; mandant: Mandant; darf: boolean; entwurf: Entwurf | null; setEntwurf: (e: Entwurf | null) => void;
  vorlage: (art: Entwurf['art'], alle?: boolean) => Entwurf; onGesendet: (d: AnfrageDetail, ok: string) => void;
  onMarkieren: (n: AnfrageNachricht) => void; melden: (s: string) => void;
}) {
  const [zu, setZu] = useState<Record<string, boolean>>({});
  const [filter, setFilter] = useState<'alle' | 'extern' | 'intern' | 'markiert'>('alle');
  // Anliegen der Anfrage erscheint als erste eingegangene Nachricht.
  const alle: AnfrageNachricht[] = useMemo(() => [...a.nachrichten, ...(a.anliegen ? [{
    id: 'anliegen', von: 'kunde', art: 'eingang', intern: false, an: null, cc: null, text: a.anliegen, datum: a.eingang, sekunden: 0, markiert: false,
    erstellt_von: null, erstellt_von_name: null, erstellt_am: a.erstellt_am,
  } as AnfrageNachricht] : [])], [a]);
  const sichtbar = alle.filter((n) => filter === 'alle' || (filter === 'extern' ? !n.intern : filter === 'intern' ? n.intern : n.markiert));
  const allesZu = sichtbar.length > 0 && sichtbar.every((n) => zu[n.id]);
  return (
    <div className="anf-nachrichten">
      <div className="anf-leiste-oben">
        {darf && <>
          <button className="anf-icon" title="Antworten" aria-label="Antworten" onClick={() => setEntwurf(vorlage('antwort'))}>↩</button>
          <button className="anf-icon" title="Allen antworten" aria-label="Allen antworten" onClick={() => setEntwurf(vorlage('antwort', true))}>⤺</button>
          <button className="anf-icon" title="Weiterleiten" aria-label="Weiterleiten" onClick={() => setEntwurf(vorlage('weiterleitung'))}>↪</button>
          <button className="anf-icon" title="Interne Notiz" aria-label="Interne Notiz" onClick={() => setEntwurf(vorlage('notiz'))}>🗒</button>
          <button className="btn klein" title="Nachricht vom Kunden erfassen (z. B. Anruf)" onClick={() => setEntwurf(vorlage('eingang'))}>+ Eingang</button>
        </>}
        <span style={{ flex: 1 }} />
        <button className="anf-icon" title={allesZu ? 'Alle aufklappen' : 'Alle zuklappen'} aria-label={allesZu ? 'Alle aufklappen' : 'Alle zuklappen'}
          onClick={() => setZu(allesZu ? {} : Object.fromEntries(sichtbar.map((n) => [n.id, true])))}>{allesZu ? '⇕' : '⇳'}</button>
        <select className="filter" aria-label="Nachrichten anzeigen" value={filter} onChange={(e) => setFilter(e.target.value as typeof filter)}>
          <option value="alle">Alle anzeigen ({alle.length})</option><option value="extern">Nur extern</option><option value="intern">Nur intern</option><option value="markiert">Nur markierte</option>
        </select>
      </div>
      {entwurf && <Editor key={entwurf.art} a={a} ich={ich} mandant={mandant} entwurf={entwurf} setEntwurf={setEntwurf} onGesendet={onGesendet} melden={melden} />}
      {!sichtbar.length && <p className="leer">Keine Nachrichten.</p>}
      {sichtbar.map((n) => {
        const name = n.art === 'eingang' ? (a.person ?? a.firma ?? 'Kunde') : (n.erstellt_von_name ?? 'Wir');
        return (
          <article key={n.id} id={`n-${n.id}`} className={`anf-msg a-${n.art}${n.intern ? ' intern' : ''}`}>
            <header>
              <button className="anf-icon klein" aria-label={zu[n.id] ? 'Aufklappen' : 'Zuklappen'} onClick={() => setZu((s) => ({ ...s, [n.id]: !s[n.id] }))}>{zu[n.id] ? '›' : '⌄'}</button>
              <span className="anf-av">{initialen(name)}</span>
              <b>{name}</b><span className="mu klein">{langZeit(n.erstellt_am)}</span>
              <span style={{ flex: 1 }} />
              {n.sekunden > 0 && <span className="mu klein">Aufgewendete Zeit: {dauer(n.sekunden)}</span>}
              <span className={`anf-badge b-${n.art}`}>{ART_LABEL[n.art]}{n.intern && n.art !== 'notiz' ? ' · intern' : ''}</span>
              {darf && n.id !== 'anliegen' && <button className={`anf-icon klein${n.markiert ? ' an' : ''}`} aria-pressed={n.markiert} title="Markieren" aria-label="Markieren" onClick={() => onMarkieren(n)}>⚑</button>}
            </header>
            {!zu[n.id] && <>
              {(n.an || n.cc) && <div className="mu klein anf-an">An: {n.an}{n.cc ? ` · Cc: ${n.cc}` : ''}</div>}
              <div className="anf-text">{n.text}</div>
            </>}
          </article>
        );
      })}
    </div>
  );
}

function Editor({ a, ich, mandant, entwurf, setEntwurf, onGesendet, melden }: {
  a: AnfrageDetail; ich: Ich; mandant: Mandant; entwurf: Entwurf; setEntwurf: (e: Entwurf | null) => void;
  onGesendet: (d: AnfrageDetail, ok: string) => void; melden: (s: string) => void;
}) {
  const [sek, setSek] = useState(0);
  const [laeuft, setLaeuft] = useState(true);
  const [cc, setCc] = useState(!!entwurf.cc);
  const [benutzer, setBenutzer] = useState<Benutzer[]>([]);
  const [at, setAt] = useState<string | null>(null);
  const [vorlagen, setVorlagen] = useState<Antwortvorlage[]>([]);
  const feld = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { if (!laeuft) return; const t = window.setInterval(() => setSek((s) => s + 1), 1000); return () => window.clearInterval(t); }, [laeuft]);
  useEffect(() => {
    api<Benutzer[]>('GET', `/benutzer?mandant=${mandant.id}`).then(setBenutzer).catch(() => undefined);
    api<Antwortvorlage[]>('GET', `/antwortvorlagen?mandant=${mandant.id}`).then(setVorlagen).catch(() => undefined);
    feld.current?.focus();
  }, [mandant.id]);
  const setze = (w: Partial<Entwurf>) => setEntwurf({ ...entwurf, ...w });
  const notiz = entwurf.art === 'notiz';

  async function senden() {
    if (!entwurf.text.trim()) { feld.current?.focus(); return; }
    const erwaehnt = entwurf.erwaehnt.filter((bid) => { const b = benutzer.find((x) => x.id === bid); return b && entwurf.text.includes(`@${b.name}`); });
    try {
      const d = await api<AnfrageDetail>('POST', `/anfragen/${a.id}/nachrichten`, { art: entwurf.art, text: entwurf.text, intern: entwurf.intern,
        an: entwurf.an || null, cc: entwurf.cc || null, sekunden: sek, erwaehnt });
      onGesendet(d, notiz ? 'Notiz gespeichert' : entwurf.art === 'eingang' ? 'Eingang erfasst' : 'Im Verlauf gespeichert (E-Mail-Versand folgt mit der Mail-Anbindung)');
    } catch (e) { melden(fehlertext(e)); }
  }
  const treffer = at === null ? [] : benutzer.filter((b) => b.id !== ich.id && b.name.toLowerCase().includes(at.toLowerCase())).slice(0, 6);
  return (
    <div className={`anf-editor${notiz ? ' notiz' : ''}`}>
      <div className="anf-editor-kopf">
        <b>{notiz ? 'Interne Notiz' : entwurf.art === 'weiterleitung' ? 'Weiterleiten' : entwurf.art === 'eingang' ? 'Eingang vom Kunden' : 'Antworten'}</b>
        {!notiz && entwurf.art !== 'eingang' && <>
          <input aria-label="An" placeholder="Empfänger hinzufügen" value={entwurf.an} onChange={(e) => setze({ an: e.target.value })} />
          <button className="btn klein" onClick={() => setCc(!cc)}>Cc/Bcc</button>
        </>}
      </div>
      {cc && !notiz && <input className="anf-cc" aria-label="Cc" placeholder="Cc" value={entwurf.cc} onChange={(e) => setze({ cc: e.target.value })} />}
      <div className="anf-editor-feld">
        <textarea ref={feld} rows={8} value={entwurf.text} aria-label="Text" placeholder={notiz ? 'Notiz … mit @Name einen Kollegen erwähnen' : 'Nachricht …'}
          onChange={(e) => {
            setze({ text: e.target.value });
            const vor = e.target.value.slice(0, e.target.selectionStart ?? 0), m = notiz ? /@([\p{L} ]{0,30})$/u.exec(vor) : null;
            setAt(m ? m[1] : null);
          }} />
        {treffer.length > 0 && (
          <div className="anf-at" role="listbox">
            {treffer.map((b) => <button key={b.id} role="option" aria-selected={false} onClick={() => {
              const el = feld.current!, pos = el.selectionStart ?? entwurf.text.length, vor = entwurf.text.slice(0, pos).replace(/@([\p{L} ]{0,30})$/u, `@${b.name} `);
              setze({ text: vor + entwurf.text.slice(pos), erwaehnt: [...new Set([...entwurf.erwaehnt, b.id])] }); setAt(null); el.focus();
            }}>@{b.name}</button>)}
          </div>
        )}
      </div>
      <div className="anf-editor-fuss">
        {vorlagen.length > 0 && <select className="filter" aria-label="Antwortvorlage einfügen" value="" onChange={(e) => {
          const v = vorlagen.find((x) => x.id === e.target.value); if (v) setze({ text: (entwurf.text ? entwurf.text + '\n' : '') + platzhalter(v.text, a, ich) });
        }}><option value="">Vorlage einfügen …</option>{vorlagen.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}</select>}
        <span className="anf-uhr" title="Aufgewendete Zeit">{Math.floor(sek / 3600)}h {Math.floor((sek % 3600) / 60)}m {sek % 60}s</span>
        <button className="anf-icon" aria-label={laeuft ? 'Zeit anhalten' : 'Zeit weiterlaufen lassen'} title={laeuft ? 'Anhalten' : 'Weiter'} onClick={() => setLaeuft(!laeuft)}>{laeuft ? '⏸' : '▶'}</button>
        {!notiz && <select className="filter" aria-label="Sichtbarkeit" value={entwurf.intern ? 'Intern' : 'Extern'} onChange={(e) => setze({ intern: e.target.value === 'Intern' })}>
          <option>Intern</option><option>Extern</option></select>}
        <span style={{ flex: 1 }} />
        <button className="btn pri" onClick={() => void senden()}>{notiz || entwurf.art === 'eingang' ? 'Speichern' : 'Senden'}</button>
        <button className="btn" onClick={() => setEntwurf(null)}>Abbrechen</button>
      </div>
    </div>
  );
}

function Eigenschaften({ a, mandant, darf, patch }: {
  a: AnfrageDetail; mandant: Mandant; darf: boolean; patch: (w: Record<string, unknown>, ok?: string) => Promise<boolean>;
}) {
  const w = useWerte();
  const stamm = useStamm(mandant, a.firma_id ?? '');
  const [wv, setWv] = useState(false);
  const sel = (feld: string, wert: string | null, liste: [string, string][], leer?: string) => (
    <select disabled={!darf} value={wert ?? ''} onChange={(e) => void patch({ [feld]: e.target.value || null })}>
      {leer !== undefined && <option value="">{leer}</option>}
      {liste.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
    </select>
  );
  const text = (feld: 'kundennummer' | 'lieferschein') => (
    <input disabled={!darf} defaultValue={a[feld] ?? ''} key={`${feld}${a[feld]}`}
      onBlur={(e) => { if ((e.target.value.trim() || null) !== a[feld]) void patch({ [feld]: e.target.value }); }} />
  );
  return (
    <div className="anf-eig">
      <h3>Eigenschaften</h3>
      <label>Anfragetyp{sel('typ', a.typ, w.typen.map((t) => [t, `${TYP_SYMBOL[t] ?? ''} ${t}`]))}</label>
      <label>Status
        <select disabled={!darf} value={wv ? 'Wiedervorlage' : a.status} onChange={(e) => {
          const s = e.target.value as AnfrageStatus;
          if (s === 'Wiedervorlage') { setWv(true); return; }
          setWv(false); void patch({ status: s }, `Status: ${s}`);
        }}>{w.status.map((s) => <option key={s} value={s}>{STATUS_SYMBOL[s]} {s}</option>)}</select>
      </label>
      {(wv || a.status === 'Wiedervorlage') && darf && (
        <div className="anf-wv">
          <span className="mu klein">Wiedervorlage am</span>
          <div className="chips">
            {([['Morgen', 1], ['In 3 Tagen', 3], ['In 1 Woche', 7]] as [string, number][]).map(([l, d]) => (
              <button key={l} className="btn klein" onClick={() => { const t = new Date(); t.setDate(t.getDate() + d); t.setHours(8, 0, 0, 0); setWv(false);
                void patch({ status: 'Wiedervorlage', wiedervorlage_am: t.toISOString() }, `Wiedervorlage ${zeit(t.toISOString())}`); }}>{l}</button>))}
          </div>
          <input type="datetime-local" defaultValue={lokal(a.wiedervorlage_am)} aria-label="Wiedervorlage am"
            onChange={(e) => { if (e.target.value) { setWv(false); void patch({ status: 'Wiedervorlage', wiedervorlage_am: new Date(e.target.value).toISOString() }, 'Wiedervorlage gesetzt'); } }} />
        </div>
      )}
      <label>Eigentümer{sel('eigentuemer_id', a.eigentuemer_id, stamm.benutzer.map((b) => [b.id, b.name]), '– niemand –')}</label>
      <label>Kategorie{sel('kategorie', a.kategorie, w.kategorien.map((k) => [k, k]))}</label>
      <label>Kundennummer{text('kundennummer')}</label>
      <label>Lieferscheinnummer{text('lieferschein')}</label>
      <label>Priorität{sel('prioritaet', a.prioritaet, w.prioritaeten.map((p) => [p, `${p} (${w.eskalation_tage[p]} Tage bis zur Eskalation)`]))}</label>
      <label>Zugriffsstufe{sel('zugriff', a.zugriff, w.zugriff.map((z) => [z, z]))}</label>
      <label>Fertigstellung bis<input type="date" disabled={!darf} defaultValue={a.fertig_bis ?? ''} key={a.fertig_bis ?? ''}
        onChange={(e) => void patch({ fertig_bis: e.target.value || null })} /></label>
      <label>Projekt{sel('projekt_id', a.projekt_id, stamm.projekte.map((p) => [p.id, p.name]), '–')}</label>
      <label>Verkauf{sel('verkauf_id', a.verkauf_id, stamm.verkaeufe.filter((v) => !a.firma_id || !v.firma_id || v.firma_id === a.firma_id || v.id === a.verkauf_id).map((v) => [v.id, v.titel]), '–')}</label>
    </div>
  );
}

function Vorlagen({ mandant, darf, entwurf, melden, onEinfuegen }: {
  mandant: Mandant; darf: boolean; entwurf: string; melden: (s: string) => void; onEinfuegen: (t: string) => void;
}) {
  const [l, setL] = useState<Antwortvorlage[] | null>(null);
  const [q, setQ] = useState('');
  const [offen, setOffen] = useState<string | null>(null);
  const laden = useCallback(() => { api<Antwortvorlage[]>('GET', `/antwortvorlagen?mandant=${mandant.id}`).then(setL).catch(() => setL([])); }, [mandant.id]);
  useEffect(() => { laden(); }, [laden]);
  return (
    <div className="anf-vorlagen">
      <h3>Antwortvorlagen</h3>
      <input type="search" placeholder="Vorlage suchen" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Vorlage suchen" />
      {l && !l.length && <p className="leer klein">Noch keine Vorlagen.</p>}
      {(l ?? []).filter((v) => v.name.toLowerCase().includes(q.toLowerCase())).map((v) => (
        <div key={v.id} className="anf-vorlage">
          <button className="lnk" onClick={() => setOffen(offen === v.id ? null : v.id)}>{offen === v.id ? '⌄' : '›'} {v.name}</button>
          {offen === v.id && <>
            <pre>{v.text}</pre>
            <div className="chips">
              {darf && <button className="btn klein pri" onClick={() => onEinfuegen(v.text)}>Einfügen</button>}
              {darf && <button className="btn klein gefahr" onClick={async () => { if (!confirm(`Vorlage „${v.name}“ löschen?`)) return;
                try { await api('DELETE', `/antwortvorlagen/${v.id}`); laden(); } catch (e) { melden(fehlertext(e)); } }}>Löschen</button>}
            </div>
          </>}
        </div>
      ))}
      {darf && entwurf.trim() && <button className="btn klein" onClick={async () => {
        const name = prompt('Name der Vorlage:'); if (!name?.trim()) return;
        try { await api('POST', '/antwortvorlagen', { mandant_id: mandant.id, name, text: entwurf }); melden('Vorlage gespeichert'); laden(); } catch (e) { melden(fehlertext(e)); }
      }}>Aktuellen Text als Vorlage speichern</button>}
      <p className="mu klein">Platzhalter: {'{vorname}'}, {'{person}'}, {'{firma}'}, {'{betreff}'}, {'{id}'}, {'{ich}'}</p>
    </div>
  );
}

const FELDNAME: Record<string, string> = {
  betreff: 'Titel', status: 'Status', typ: 'Anfragetyp', kategorie: 'Kategorie', prioritaet: 'Priorität', eigentuemer_id: 'Eigentümer',
  zugriff: 'Zugriffsstufe', projekt_id: 'Projekt', verkauf_id: 'Verkauf', firma_id: 'Firma', person_id: 'Person', kundennummer: 'Kundennummer',
  lieferschein: 'Lieferscheinnummer', fertig_bis: 'Fertigstellung bis', wiedervorlage_am: 'Wiedervorlage', beantwortet_am: 'Beantwortet am',
  anliegen: 'Anliegen', eingang: 'Eingang', spam: 'Spam', markiert: 'Markierung', anfrage_id: 'Anfrage',
};
function Protokoll({ id, stand }: { id: string; stand: string }) {
  const [l, setL] = useState<AnfrageProtokoll[] | null>(null);
  const [q, setQ] = useState('');
  useEffect(() => { api<AnfrageProtokoll[]>('GET', `/anfragen/${id}/protokoll`).then(setL).catch(() => setL([])); }, [id, stand]);
  const wert = (v: unknown) => (v == null || v === '' ? '–' : typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(v) ? zeit(v) : /^[0-9a-f-]{36}$/.test(String(v)) ? '(geändert)' : String(v));
  const zeilen = (l ?? []).map((p) => ({
    p, was: p.tabelle === 'anfrage' ? (p.aktion === 'insert' ? 'Anfrage angelegt' : p.felder.map((f) => `${FELDNAME[f.feld] ?? f.feld}: ${wert(f.alt)} → ${wert(f.neu)}`).join('; '))
      : p.tabelle === 'anfrage_nachricht' ? (p.aktion === 'insert' ? `${ART_LABEL[(p.art ?? 'antwort') as AnfrageNachricht['art']]} hinzugefügt` : p.aktion === 'delete' ? 'Nachricht entfernt' : `Nachricht: ${p.felder.map((f) => FELDNAME[f.feld] ?? f.feld).join(', ')}`)
      : p.aktion === 'insert' ? 'Verknüpfung hinzugefügt' : 'Verknüpfung entfernt',
  })).filter((z) => !q || `${z.was} ${z.p.benutzer}`.toLowerCase().includes(q.toLowerCase()));
  return (
    <div>
      <input type="search" className="filter" placeholder="Suchen" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Im Protokoll suchen" />
      {!l && <p className="leer">Lädt …</p>}
      {l && !zeilen.length && <p className="leer">Keine Einträge.</p>}
      {zeilen.length > 0 && <div className="tabellenrahmen"><table>
        <thead><tr><th>Zeit</th><th>Benutzer</th><th>Änderung</th></tr></thead>
        <tbody>{zeilen.map((z, i) => <tr key={i}><td>{zeit(z.p.zeit)}</td><td>{z.p.benutzer ?? '–'}</td><td>{z.was}</td></tr>)}</tbody>
      </table></div>}
    </div>
  );
}

function AnfrageWaehlen({ mandant, ohne, titel, hinweis, onAbbrechen, onGewaehlt }: {
  mandant: Mandant; ohne: string[]; titel: string; hinweis?: string; onAbbrechen: () => void; onGewaehlt: (a: Anfrage) => void;
}) {
  const [q, setQ] = useState('');
  const [l, setL] = useState<Anfrage[]>([]);
  useEffect(() => {
    const t = window.setTimeout(() => {
      const g = !q.trim() ? [[]] : /^\d+$/.test(q.trim()) ? [[{ feld: 'id', op: 'ist', werte: [q.trim()] }]]
        : [[{ feld: 'betreff', op: 'enthält', werte: [q] }], [{ feld: 'firma', op: 'enthält', werte: [q] }]];
      api<Anfrage[]>('POST', '/anfragen/suche', { mandant_id: mandant.id, gruppen: g }).then(setL).catch(() => setL([]));
    }, 200);
    return () => window.clearTimeout(t);
  }, [q, mandant.id]);
  return (
    <div className="dialog-hg" onMouseDown={(e) => e.target === e.currentTarget && onAbbrechen()}>
      <div className="dialog breit">
        <h2>{titel}</h2>
        {hinweis && <p className="mu">{hinweis}</p>}
        <input type="search" autoFocus placeholder="ID, Titel oder Firma" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Anfrage suchen" />
        <div className="anf-wahl">
          {l.filter((x) => !ohne.includes(x.id)).slice(0, 30).map((x) => <Karte key={x.id} a={x} onOeffnen={() => onGewaehlt(x)} />)}
        </div>
        <footer><button className="btn" onClick={onAbbrechen}>Abbrechen</button></footer>
      </div>
    </div>
  );
}

function Aufteilen({ a, onAbbrechen, onAufgeteilt, melden }: {
  a: AnfrageDetail; onAbbrechen: () => void; onAufgeteilt: (neu: AnfrageDetail) => void; melden: (s: string) => void;
}) {
  const [wahl, setWahl] = useState<string[]>([]);
  const [betreff, setBetreff] = useState(`${a.betreff} (Teil 2)`);
  return (
    <div className="dialog-hg" onMouseDown={(e) => e.target === e.currentTarget && onAbbrechen()}>
      <form className="dialog breit" onSubmit={async (e) => {
        e.preventDefault();
        try { onAufgeteilt(await api<AnfrageDetail>('POST', `/anfragen/${a.id}/aufteilen`, { betreff, nachrichten: wahl })); } catch (err) { melden(fehlertext(err)); }
      }}>
        <h2>Anfrage aufteilen</h2>
        <p className="mu">Die gewählten Nachrichten kommen in eine neue Anfrage (gleiche Firma, Person und Typ). Beide Anfragen werden verknüpft.</p>
        <label>Titel der neuen Anfrage<input value={betreff} onChange={(e) => setBetreff(e.target.value)} required /></label>
        <div className="anf-wahl">
          {a.nachrichten.map((n) => (
            <label key={n.id} className="schalter"><input type="checkbox" checked={wahl.includes(n.id)}
              onChange={(e) => setWahl((l) => (e.target.checked ? [...l, n.id] : l.filter((x) => x !== n.id)))} />
              {zeit(n.erstellt_am)} · {ART_LABEL[n.art]} · {n.text.slice(0, 70)}</label>
          ))}
        </div>
        <footer>
          <button type="button" className="btn" onClick={onAbbrechen}>Abbrechen</button>
          <button className="btn pri" disabled={!wahl.length}>Aufteilen</button>
        </footer>
      </form>
    </div>
  );
}
