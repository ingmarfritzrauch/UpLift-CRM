import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { api, ApiFehler } from './api';
import './hilfe.css';

/**
 * KI-Hilfe mit geführten Klicks: Der Benutzer stellt oben über „?“ (oder F1) eine Frage. Die KI fragt nach, bis klar ist,
 * was er will, und zeigt dann Schritt für Schritt mit einem Ring und einer Sprechblase, wo er klicken oder etwas eintragen
 * soll; auf Wunsch liest sie es vor. Geklickt wird vom Benutzer selbst. Nach jedem Klick schaut die Hilfe neu auf den
 * Bildschirm und wählt den nächsten Schritt. Auf derselben Grundlage laufen Schulungen und „Neu in Uplift“.
 * Sprachen: Deutsch und Italienisch.
 */

type Sprache = 'de' | 'it';
type T2 = { de: string; it: string };
type Inhalt = {
  verfuegbar: boolean;
  kurse: { id: string; titel: T2; lektionen: { id: string; titel: T2 }[] }[];
  neuerungen: { id: string; datum: string; titel: T2; text: T2 }[];
  erledigt: string[];
  gesehen: string[];
};
type Lektion = { art: 'schulung'; kurs: string; id: string; titel: T2 } | { art: 'neu'; id: string; titel: T2 };
type Antwort = { art: 'rueckfrage' | 'schritt' | 'fertig' | 'antwort'; text: string; ziel: string | null; aktion: Aktion | null; plan: string[] };
type Aktion = 'klicken' | 'eingeben' | 'auswaehlen' | 'ansehen';
type Element = { el: HTMLElement; label: string; bereich: string };
type Schritt = Element & { text: string; aktion: Aktion; nr: number };
type Nachricht = { rolle: 'benutzer' | 'hilfe'; text: string };

const SEL = 'button,a[href],[role=tab],[role=option],[role=button],input:not([type=hidden]),select,textarea,summary';

function bezeichnung(el: HTMLElement): string {
  const a = el.getAttribute('aria-label') || el.getAttribute('title');
  let t = (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim();
  if (el.matches('input,select,textarea')) {
    // Nur die Beschriftung, nie den eingetippten Inhalt: der bleibt im Browser.
    const l = el.closest('label');
    const fuer = el.id ? document.querySelector(`label[for="${CSS.escape(el.id)}"]`) : null;
    t = (l?.querySelector('span')?.textContent?.trim()) || fuer?.textContent?.trim() || (l?.textContent?.replace(/\s+/g, ' ').trim())
      || el.getAttribute('placeholder') || '';
    const i = el as HTMLInputElement;
    if (i.type === 'checkbox' || i.type === 'radio') t += i.checked ? ' (an)' : ' (aus)';
    else if (el instanceof HTMLSelectElement) t += ` (Auswahl: ${el.selectedOptions[0]?.text ?? ''})`;
  }
  return (a && t && !t.includes(a) ? `${a} – ${t}` : a || t || '').slice(0, 90);
}

function bereichVon(el: HTMLElement): string | null {
  if (el.closest('.hilfe-ui')) return null;
  if (el.closest('.dialog-hg')) return 'Dialog';
  if (el.closest('.navigator')) return 'Menü links';
  if (el.closest('.kopf')) return 'Kopfzeile';
  if (el.closest('main')) return 'Hauptbereich';
  return 'Sonstiges';
}

/** Sichtbare Bedienelemente mit kurzer ID für die KI. Ist ein Dialog offen, nur dessen Elemente. */
function scannen(): { zeilen: string[]; karte: Map<string, Element> } {
  const karte = new Map<string, Element>();
  const zeilen: string[] = [];
  const dialog = !!document.querySelector('.dialog-hg');
  let n = 0;
  for (const el of document.querySelectorAll<HTMLElement>(SEL)) {
    const b = bereichVon(el);
    if (!b || (dialog && b !== 'Dialog')) continue;
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) continue;
    const cs = getComputedStyle(el);
    if (cs.visibility === 'hidden' || cs.display === 'none') continue;
    const l = bezeichnung(el);
    if (!l) continue;
    const id = `e${++n}`;
    karte.set(id, { el, label: l, bereich: b });
    const art = el.matches('input,textarea') ? 'Eingabefeld' : el.tagName === 'SELECT' ? 'Auswahlliste'
      : el.getAttribute('role') === 'tab' ? 'Reiter' : el.tagName === 'A' ? 'Link' : 'Knopf';
    const gesperrt = (el as HTMLButtonElement).disabled ? ' (gesperrt)' : '';
    const aussen = r.bottom < 0 || r.top > innerHeight ? ' (außerhalb, scrollen)' : '';
    zeilen.push(`${id} | ${b} | ${art} | ${l}${gesperrt}${aussen}`);
    if (zeilen.length >= 260) break;
  }
  return { zeilen, karte };
}

/** Das Element eines Schritts wiederfinden, wenn die Seite neu gezeichnet wurde. */
function finden(s: Element): HTMLElement | null {
  if (s.el.isConnected) return s.el;
  for (const el of document.querySelectorAll<HTMLElement>(SEL)) {
    if (bereichVon(el) === s.bereich && bezeichnung(el) === s.label) { s.el = el; return el; }
  }
  return null;
}

const SPRECH = { de: 'de-DE', it: 'it-IT' } as const;
/** Ruhige Männerstimmen der gängigen Systeme (Windows, macOS, Edge, Chrome), in dieser Reihenfolge bevorzugt. */
const MAENNLICH = {
  de: ['Conrad', 'Killian', 'Florian', 'Stefan', 'Markus', 'Yannick', 'Viktor', 'Martin', 'Ralf', 'male', 'männlich'],
  it: ['Diego', 'Giuseppe', 'Benigno', 'Cosimo', 'Luca', 'Gianni', 'Rinaldo', 'male', 'maschile'],
} as const;
const gewaehlt: Partial<Record<Sprache, SpeechSynthesisVoice>> = {};
/** Immer dieselbe Stimme je Sprache: eine männliche, sonst die erste passende. Nie wechselnde Stimmen. */
function stimmeFuer(sprache: Sprache): SpeechSynthesisVoice | undefined {
  const alle = speechSynthesis.getVoices().filter((v) => v.lang.toLowerCase().startsWith(sprache));
  const frueher = gewaehlt[sprache];
  if (frueher && alle.some((v) => v.voiceURI === frueher.voiceURI)) return frueher;
  const v = MAENNLICH[sprache].map((n) => alle.find((x) => x.name.toLowerCase().includes(n.toLowerCase()))).find(Boolean) ?? alle[0];
  if (v) gewaehlt[sprache] = v;
  return v;
}
function sagen(text: string, sprache: Sprache, an: boolean) {
  if (!an || !text || !('speechSynthesis' in window)) return;
  // Erst alles Laufende beenden: Es spricht immer nur eine Stimme.
  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text.slice(0, 1500));
  u.lang = SPRECH[sprache];
  const stimme = stimmeFuer(sprache);
  if (stimme) u.voice = stimme;
  speechSynthesis.speak(u);
}
const still = () => { if ('speechSynthesis' in window) speechSynthesis.cancel(); };

type Erkennung = { lang: string; interimResults: boolean; start(): void; stop(): void; onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null; onend: (() => void) | null };
const Erkenner = (window as unknown as { SpeechRecognition?: new () => Erkennung; webkitSpeechRecognition?: new () => Erkennung }).SpeechRecognition
  ?? (window as unknown as { webkitSpeechRecognition?: new () => Erkennung }).webkitSpeechRecognition;

const lokal = (k: string, v?: string) => { try { if (v === undefined) return localStorage.getItem(k); localStorage.setItem(k, v); } catch { /* egal */ } return null; };

export function Hilfe({ ichId, bereichName, mandantName }: { ichId: string; bereichName: string; mandantName: string }) {
  const [offen, setOffen] = useState(false);
  const [reiter, setReiter] = useState<'frage' | 'kurse' | 'neu'>('frage');
  const [sprache, setSprache] = useState<Sprache>(() => (lokal('uplift.hilfe.sprache') as Sprache) || (navigator.language.startsWith('it') ? 'it' : 'de'));
  const [stimme, setStimme] = useState(() => lokal('uplift.hilfe.stimme') !== '0');
  const [verlauf, setVerlauf] = useState<Nachricht[]>([]);
  const [busy, setBusy] = useState(false);
  const [schritt, setSchritt] = useState<Schritt | null>(null);
  const [inhalt, setInhalt] = useState<Inhalt | null>(null);
  const [frage, setFrage] = useState('');
  const [band, setBand] = useState(true);
  const [hoert, setHoert] = useState(false);
  const [fertigLek, setFertigLek] = useState<Lektion | null>(null);
  const plan = useRef<string[]>([]);
  const erledigt = useRef<string[]>([]);
  const lek = useRef<Lektion | null>(null);
  const lauf = useRef(0);
  const verlaufRef = useRef<Nachricht[]>([]);
  verlaufRef.current = verlauf;
  // Nach einem Klick wechselt oft der Bereich: der nächste Schritt muss den aktuellen Stand lesen, nicht den beim Klick.
  const lage = useRef({ bereichName, mandantName });
  lage.current = { bereichName, mandantName };
  const t = useCallback((de: string, it: string) => (sprache === 'it' ? it : de), [sprache]);
  const tt = useCallback((x: T2) => x[sprache], [sprache]);

  useEffect(() => {
    api<Inhalt>('GET', '/hilfe').then(setInhalt).catch(() => setInhalt(null));
    setVerlauf([]); setSchritt(null); plan.current = []; erledigt.current = []; lek.current = null;
  }, [ichId]);

  const merken = useCallback((art: 'lektion' | 'neuerung', schluessel: string) => {
    setInhalt((i) => i && (art === 'lektion' ? { ...i, erledigt: [...new Set([...i.erledigt, schluessel])] } : { ...i, gesehen: [...new Set([...i.gesehen, schluessel])] }));
    api('PUT', '/hilfe/fortschritt', { art, schluessel }).catch(() => undefined);
  }, []);

  /** Einen Schritt bei der KI holen: mit Gespräch, Plan, erledigten Schritten und dem, was jetzt zu sehen ist. */
  const fragen = useCallback(async (v: Nachricht[], ereignis?: string) => {
    if (ereignis) erledigt.current = [...erledigt.current, ereignis];
    const nr = ++lauf.current;
    setBusy(true);
    const { zeilen, karte } = scannen();
    const dialog = document.querySelector('.dialog-hg h2, .dialog-hg h3')?.textContent?.trim();
    const titel = document.querySelector('main h1, main h2')?.textContent?.trim();
    const { bereichName: bn, mandantName: mn } = lage.current;
    const seite = `Bereich: ${bn}${titel ? ` · Überschrift: ${titel.slice(0, 80)}` : ''}${dialog ? ` · offener Dialog: ${dialog.slice(0, 80)}` : ''}. Mandant: ${mn}.`;
    const l = lek.current;
    try {
      const a = await api<Antwort>('POST', '/hilfe/frage', {
        sprache, verlauf: v, plan: plan.current, erledigt: erledigt.current, seite, elemente: zeilen,
        lektion: l ? (l.art === 'schulung' ? { art: l.art, kurs: l.kurs, id: l.id } : { art: l.art, id: l.id }) : null,
      });
      if (nr !== lauf.current) return;
      setBusy(false);
      if (a.plan?.length) plan.current = a.plan;
      const z = a.ziel ? karte.get(a.ziel) : undefined;
      if (a.art === 'schritt' && z) {
        setVerlauf([...v, { rolle: 'hilfe', text: a.text }]);
        setSchritt({ ...z, text: a.text, aktion: a.aktion ?? 'klicken', nr: erledigt.current.length + 1 });
        setOffen(false);
        const r = z.el.getBoundingClientRect();
        if (r.top < 70 || r.bottom > innerHeight - 20) z.el.scrollIntoView({ block: 'center', behavior: 'smooth' });
        sagen(a.text, sprache, stimme);
        return;
      }
      setSchritt(null);
      setOffen(true);
      if (a.art === 'fertig') {
        if (l?.art === 'schulung') { merken('lektion', `${l.kurs}/${l.id}`); setFertigLek(l); }
        lek.current = null; plan.current = []; erledigt.current = [];
        setVerlauf([...v, { rolle: 'hilfe', text: `✓ ${a.text}` }]);
      } else setVerlauf([...v, { rolle: 'hilfe', text: a.text }]);
      sagen(a.text, sprache, stimme);
    } catch (e) {
      if (nr !== lauf.current) return;
      setBusy(false); setSchritt(null); setOffen(true);
      const msg = e instanceof ApiFehler ? e.message : t('Das hat nicht geklappt. Bitte noch einmal senden.', 'Non ha funzionato. Inviate di nuovo.');
      setVerlauf([...v, { rolle: 'hilfe', text: msg }]);
    }
  }, [sprache, stimme, merken, t]);

  const senden = useCallback((q: string) => {
    const s = q.trim();
    if (!s || busy) return;
    setFrage('');
    if (!schritt && !verlaufRef.current.length) { plan.current = []; erledigt.current = []; }
    const v = [...verlaufRef.current, { rolle: 'benutzer' as const, text: s }];
    setVerlauf(v);
    void fragen(v);
  }, [busy, schritt, fragen]);

  const neuStart = useCallback(() => {
    lauf.current++; setBusy(false); setSchritt(null); still();
    setVerlauf([]); plan.current = []; erledigt.current = []; lek.current = null; setFertigLek(null);
  }, []);

  const lektionStarten = useCallback((l: Lektion) => {
    neuStart();
    lek.current = l;
    if (l.art === 'neu') merken('neuerung', l.id);
    setReiter('frage'); setOffen(true);
    const v: Nachricht[] = [{ rolle: 'benutzer', text: (l.art === 'schulung' ? t('Schulung: ', 'Corso: ') : t('Neu: ', 'Novità: ')) + tt(l.titel) }];
    setVerlauf(v);
    void fragen(v);
  }, [neuStart, merken, fragen, t, tt]);

  /** Weiter zum nächsten Schritt, nachdem der Benutzer geklickt oder eingetragen hat (kurz warten, bis die Seite steht). */
  const weiter = useCallback((was: string) => {
    still();
    setSchritt(null);
    window.setTimeout(() => void fragen(verlaufRef.current, was), 650);
  }, [fragen]);

  // Klicks, Auswahlen und Eingaben beobachten – nie blockieren.
  useEffect(() => {
    if (!schritt) return;
    const klick = (e: MouseEvent) => {
      const z = e.target as HTMLElement;
      if (z.closest('.hilfe-ui')) return;
      const el = finden(schritt);
      const treffer = !!el && (el === z || el.contains(z));
      if (z.closest('.hilfe-knopf') && !treffer) return;
      if (schritt.aktion === 'klicken' || (schritt.aktion === 'auswaehlen' && el?.matches('button,[role=option],[role=tab]'))) {
        const anders = z.closest<HTMLElement>(SEL);
        weiter(treffer ? `${schritt.label} geklickt` : `Benutzer hat stattdessen „${anders ? bezeichnung(anders) : 'eine andere Stelle'}“ geklickt`);
      }
    };
    const aenderung = (e: Event) => {
      if (schritt.aktion !== 'eingeben' && schritt.aktion !== 'auswaehlen') return;
      const el = finden(schritt);
      const z = e.target as HTMLInputElement;
      if (el && (el === z || el.contains(z)) && (schritt.aktion === 'auswaehlen' || z.type === 'checkbox' || z.type === 'radio')) {
        weiter(`${schritt.label}: ${schritt.aktion === 'auswaehlen' ? 'ausgewählt' : 'gesetzt'}`);
      }
    };
    const taste = (e: KeyboardEvent) => {
      const el = finden(schritt);
      if (schritt.aktion === 'eingeben' && e.key === 'Enter' && !e.shiftKey && el?.contains(e.target as Node) && (e.target as HTMLElement).tagName !== 'TEXTAREA') {
        weiter(`${schritt.label}: ausgefüllt`);
      }
    };
    document.addEventListener('click', klick, true);
    document.addEventListener('change', aenderung, true);
    document.addEventListener('keydown', taste, true);
    return () => {
      document.removeEventListener('click', klick, true);
      document.removeEventListener('change', aenderung, true);
      document.removeEventListener('keydown', taste, true);
    };
  }, [schritt, weiter]);

  useEffect(() => {
    const f1 = (e: KeyboardEvent) => {
      if (e.key === 'F1') { e.preventDefault(); setOffen((o) => !o); }
      if (e.key === 'Escape' && schritt) { lauf.current++; setSchritt(null); still(); setOffen(true); }
    };
    document.addEventListener('keydown', f1);
    return () => document.removeEventListener('keydown', f1);
  }, [schritt]);

  const mikrofon = useRef<Erkennung | null>(null);
  function diktieren() {
    if (!Erkenner) return;
    if (hoert) { mikrofon.current?.stop(); return; }
    still();
    const r = new Erkenner();
    r.lang = SPRECH[sprache];
    r.interimResults = false;
    r.onresult = (e) => {
      const txt = Array.from(e.results).map((x) => x[0].transcript).join(' ');
      setFrage((f) => (f ? `${f} ${txt}` : txt));
    };
    r.onend = () => setHoert(false);
    mikrofon.current = r;
    setHoert(true);
    r.start();
  }

  const neuOffen = inhalt?.neuerungen.filter((n) => !inhalt.gesehen.includes(n.id)) ?? [];
  const kopf = (
    <header>
      <b>{t('Hilfe', 'Aiuto')}</b>
      <span className="mu">{reiter === 'kurse' ? t('Geführte Schulungen: Sie klicken, Uplift erklärt.', 'Corsi guidati: voi cliccate, Uplift spiega.')
        : reiter === 'neu' ? t('Was sich geändert hat – auf Wunsch gezeigt.', 'Cosa è cambiato – mostrato su richiesta.')
          : t('Fragen Sie einfach – ich zeige Ihnen, wo Sie klicken.', 'Chiedete pure – vi mostro dove cliccare.')}</span>
      <button type="button" className="hilfe-sprache" title="Sprache / Lingua" onClick={() => { const s = sprache === 'it' ? 'de' : 'it'; setSprache(s); lokal('uplift.hilfe.sprache', s); still(); }}>
        {sprache === 'it' ? <><b>IT</b> · DE</> : <><b>DE</b> · IT</>}
      </button>
      <button type="button" className="hilfe-ib" aria-pressed={stimme} title={stimme ? t('Vorlesen ist an', 'Lettura attiva') : t('Vorlesen ist aus', 'Lettura disattivata')}
        onClick={() => { setStimme(!stimme); lokal('uplift.hilfe.stimme', stimme ? '0' : '1'); if (stimme) still(); }}>{stimme ? '🔊' : '🔇'}</button>
      <button type="button" className="hilfe-ib" aria-label={t('Hilfe schließen', 'Chiudi aiuto')} onClick={() => { setOffen(false); if (!schritt) still(); }}>×</button>
    </header>
  );
  const reiterLeiste = (
    <nav className="hilfe-reiter" role="tablist">
      {([['frage', t('Frage stellen', 'Fare una domanda')], ['kurse', t('Schulungen', 'Corsi')], ['neu', t('Neu', 'Novità')]] as const).map(([k, l]) => (
        <button key={k} type="button" role="tab" aria-selected={reiter === k} onClick={() => setReiter(k)}>
          {l}{k === 'neu' && neuOffen.length > 0 && <i>{neuOffen.length}</i>}
        </button>
      ))}
    </nav>
  );

  const naechste = (() => {
    if (!fertigLek || fertigLek.art !== 'schulung' || !inhalt) return null;
    const k = inhalt.kurse.find((x) => x.id === fertigLek.kurs);
    const i = k?.lektionen.findIndex((x) => x.id === fertigLek.id) ?? -1;
    const n = k?.lektionen[i + 1];
    if (!k) return null;
    return n
      ? <button type="button" className="btn pri" onClick={() => lektionStarten({ art: 'schulung', kurs: k.id, id: n.id, titel: n.titel })}>{t('Weiter', 'Avanti')}: {tt(n.titel)}</button>
      : <span className="mu">{t('Kurs', 'Corso')} „{tt(k.titel)}“ {t('abgeschlossen', 'completato')}.</span>;
  })();

  const panel = offen && (
    <aside className="hilfe-ui hilfe-panel" aria-label={t('Hilfe', 'Aiuto')}>
      {kopf}
      {reiterLeiste}
      {reiter === 'frage' && <>
        <div className="hilfe-verlauf" ref={(el) => { if (el) el.scrollTop = el.scrollHeight; }}>
          {inhalt && !inhalt.verfuegbar && <p className="hilfe-hinweis">{t('Die KI-Hilfe ist auf diesem Server noch nicht eingerichtet.', 'L’aiuto IA non è ancora configurato su questo server.')}</p>}
          {!verlauf.length && <div className="hilfe-leer">
            <p>{t('Beschreiben Sie, was Sie tun möchten oder wo es hakt. Ich frage nach, wenn etwas unklar ist, und führe Sie dann Schritt für Schritt hin. Klicken tun Sie selbst.',
              'Descrivete cosa volete fare o dove vi siete bloccati. Se qualcosa non è chiaro vi chiedo, poi vi guido passo per passo. A cliccare siete voi.')}</p>
            {(sprache === 'it'
              ? ['Come creo un appuntamento con un cliente?', 'Dove vedo le vendite aperte?', 'Come carico una foto nello Studio?']
              : ['Wie lege ich einen Termin mit einem Kunden an?', 'Wo sehe ich die offenen Verkäufe?', 'Wie lade ich ein Foto ins Studio?']
            ).map((b) => <button key={b} type="button" className="hilfe-chip" onClick={() => senden(b)}>{b}</button>)}
          </div>}
          {verlauf.map((m, i) => <div key={i} className={`hilfe-m ${m.rolle === 'benutzer' ? 'u' : 'k'}`}>{m.text}</div>)}
          {busy && <div className="hilfe-m k busy">{t('Ich schaue mir das an …', 'Ci do un’occhiata …')}</div>}
        </div>
        <form className="hilfe-form" onSubmit={(e) => { e.preventDefault(); senden(frage); }}>
          <textarea rows={2} value={frage} disabled={busy} autoFocus aria-label={t('Ihre Frage', 'La vostra domanda')}
            placeholder={hoert ? t('Ich höre zu …', 'Vi ascolto …') : t('Ihre Frage, z. B. „Wie lege ich einen Termin an?“', 'La vostra domanda, p. es. „Come creo un appuntamento?“')}
            onChange={(e) => setFrage(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); senden(frage); } }} />
          {Erkenner && <button type="button" className={`hilfe-ib${hoert ? ' an' : ''}`} aria-pressed={hoert} title={t('Frage sprechen', 'Dettare la domanda')} onClick={diktieren}>🎤</button>}
          <button className="btn pri" disabled={busy || !frage.trim()}>{t('Senden', 'Invia')}</button>
        </form>
        {verlauf.length > 0 && <div className="hilfe-fuss">{naechste}<button type="button" className="link" onClick={neuStart}>{t('Neue Frage beginnen', 'Nuova domanda')}</button></div>}
      </>}
      {reiter === 'kurse' && <div className="hilfe-verlauf">
        {inhalt?.kurse.map((k) => {
          const n = k.lektionen.filter((l) => inhalt.erledigt.includes(`${k.id}/${l.id}`)).length;
          return (
            <section key={k.id} className="hilfe-kurs">
              <h3>{tt(k.titel)}<small>{n} {t('von', 'di')} {k.lektionen.length}</small></h3>
              <div className="hilfe-balken"><i style={{ width: `${Math.round((n / k.lektionen.length) * 100)}%` }} /></div>
              {k.lektionen.map((l, i) => {
                const ok = inhalt.erledigt.includes(`${k.id}/${l.id}`);
                return (
                  <button key={l.id} type="button" className={`hilfe-lektion${ok ? ' ok' : ''}`} onClick={() => lektionStarten({ art: 'schulung', kurs: k.id, id: l.id, titel: l.titel })}>
                    <span>{ok ? '✓' : i + 1}</span>{tt(l.titel)}
                  </button>
                );
              })}
            </section>
          );
        })}
      </div>}
      {reiter === 'neu' && <div className="hilfe-verlauf">
        {inhalt?.neuerungen.map((n) => {
          const neu = !inhalt.gesehen.includes(n.id);
          return (
            <section key={n.id} className={`hilfe-neu${neu ? ' an' : ''}`}>
              <small>{new Date(n.datum).toLocaleDateString(sprache === 'it' ? 'it-IT' : 'de-DE')}{neu && <> · <b>{t('neu', 'nuovo')}</b></>}</small>
              <h3>{tt(n.titel)}</h3>
              <p>{tt(n.text)}</p>
              <button type="button" className={`btn${neu ? ' pri' : ''}`} onClick={() => lektionStarten({ art: 'neu', id: n.id, titel: n.titel })}>{t('Zeigen', 'Mostra')}</button>
            </section>
          );
        })}
      </div>}
    </aside>
  );

  return (
    <>
      <button type="button" className={`hilfe-knopf${offen || schritt ? ' an' : ''}`} title={t('Hilfe – Frage stellen (F1)', 'Aiuto – fare una domanda (F1)')}
        aria-label={t('Hilfe: Frage stellen, Schulungen, Neuerungen', 'Aiuto: domande, corsi, novità')} onClick={() => setOffen(!offen || !!schritt)}>?</button>
      {createPortal(<>
        {panel}
        {schritt && <Fuehrung schritt={schritt} t={t}
          onWeiter={() => weiter(`${schritt.label}: erledigt`)}
          onVorlesen={() => sagen(schritt.text, sprache, true)}
          onFrage={() => setOffen(true)}
          onStop={() => { lauf.current++; setSchritt(null); still(); setVerlauf((v) => [...v, { rolle: 'hilfe', text: t('Führung beendet.', 'Guida terminata.') }]); setOffen(true); }} />}
        {band && !offen && !schritt && neuOffen.length > 0 && inhalt?.verfuegbar && (
          <div className="hilfe-ui hilfe-band" role="status">
            <b>{t('Neu in Uplift', 'Novità in Uplift')}</b>
            <span>{neuOffen.length === 1 ? tt(neuOffen[0].titel) : t(`${neuOffen.length} Neuerungen, z. B. ${neuOffen[0].titel.de}`, `${neuOffen.length} novità, p. es. ${neuOffen[0].titel.it}`)}</span>
            <button type="button" className="btn pri" onClick={() => { setBand(false); if (neuOffen.length === 1) lektionStarten({ art: 'neu', id: neuOffen[0].id, titel: neuOffen[0].titel }); else { setReiter('neu'); setOffen(true); } }}>{t('Zeigen', 'Mostra')}</button>
            <button type="button" className="btn" onClick={() => setBand(false)}>{t('Später', 'Più tardi')}</button>
          </div>
        )}
      </>, document.body)}
    </>
  );
}

/** Ring um das Ziel und Sprechblase daneben; folgt beim Scrollen und wenn die Seite neu gezeichnet wird. */
function Fuehrung({ schritt, t, onWeiter, onVorlesen, onFrage, onStop }: {
  schritt: Schritt; t: (de: string, it: string) => string; onWeiter: () => void; onVorlesen: () => void; onFrage: () => void; onStop: () => void;
}) {
  const ring = useRef<HTMLDivElement>(null);
  const blase = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let raf = 0;
    const schleife = () => {
      const el = finden(schritt);
      const r0 = ring.current, b0 = blase.current;
      if (r0 && b0) {
        if (el) {
          const r = el.getBoundingClientRect(), p = 6;
          r0.hidden = false;
          Object.assign(r0.style, { left: `${r.left - p}px`, top: `${r.top - p}px`, width: `${r.width + 2 * p}px`, height: `${r.height + 2 * p}px` });
          const bw = b0.offsetWidth || 300, bh = b0.offsetHeight || 120;
          let x = r.right + 16, y = r.top + r.height / 2 - bh / 2;
          if (x + bw > innerWidth - 8) x = r.left - bw - 16;
          if (x < 8) {
            x = Math.max(8, Math.min(innerWidth - bw - 8, r.left + r.width / 2 - bw / 2));
            y = r.bottom + 16;
            if (y + bh > innerHeight - 8) y = r.top - bh - 16;
          }
          y = Math.max(8, Math.min(innerHeight - bh - 8, y));
          Object.assign(b0.style, { left: `${x}px`, top: `${y}px`, right: '', bottom: '' });
        } else {
          r0.hidden = true;
          Object.assign(b0.style, { left: '', top: '', right: '16px', bottom: '16px' });
        }
      }
      raf = requestAnimationFrame(schleife);
    };
    schleife();
    return () => cancelAnimationFrame(raf);
  }, [schritt]);
  const wort: Record<Aktion, string> = {
    klicken: t('Bitte hier klicken', 'Cliccate qui'), eingeben: t('Hier eintragen', 'Inserite qui'),
    auswaehlen: t('Hier auswählen', 'Scegliete qui'), ansehen: t('Hier ansehen', 'Guardate qui'),
  };
  return (
    <>
      <div ref={ring} className="hilfe-ring" />
      <div ref={blase} className="hilfe-ui hilfe-blase" role="dialog" aria-live="polite">
        <div className="hilfe-blase-kopf">
          <b>{t('Schritt', 'Passo')} {schritt.nr}</b><span>{wort[schritt.aktion]}</span>
          <button type="button" aria-label={t('Hilfe beenden', 'Termina guida')} title={t('Hilfe beenden', 'Termina guida')} onClick={onStop}>×</button>
        </div>
        <p>{schritt.text}</p>
        <div className="hilfe-blase-fuss">
          <button type="button" className="btn" title={t('Noch einmal vorlesen', 'Rileggi')} onClick={onVorlesen}>🔊</button>
          <button type="button" className="btn" onClick={onFrage}>{t('Frage stellen', 'Fare una domanda')}</button>
          {schritt.aktion !== 'klicken' && <button type="button" className="btn pri" onClick={onWeiter}>
            {schritt.aktion === 'ansehen' ? t('Verstanden', 'Capito') : t('Fertig, weiter', 'Fatto, avanti')}
          </button>}
        </div>
      </div>
    </>
  );
}
