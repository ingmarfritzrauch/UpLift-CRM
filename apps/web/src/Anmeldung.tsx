import { FormEvent, ReactNode, useEffect, useState } from 'react';
import { api, ApiFehler, AnmeldeStatus, MeinZugang, TESTBENUTZER } from './api';
import adler from './bilder/uplift-adler.png';
import './anmeldung.css';

/** Was nach „Lift your …“ wechselt. */
const WORTE = ['Sales', 'Knowledge', 'Deals', 'Team', 'Business'];

function gruss() {
  const h = new Date().getHours();
  return h < 5 ? 'Noch wach?' : h < 11 ? 'Guten Morgen' : h < 14 ? 'Mahlzeit' : h < 18 ? 'Guten Tag' : 'Guten Abend';
}

/** Wechselndes Wort mit Gleiten nach oben. */
function Wechselwort() {
  const [i, setI] = useState(0);
  useEffect(() => { const t = window.setInterval(() => setI((x) => (x + 1) % WORTE.length), 2400); return () => window.clearInterval(t); }, []);
  return <span className="lg-wort" aria-live="off"><span key={i}>{WORTE[i]}</span></span>;
}

/**
 * Bühne der Anmeldung: links Adler, Slogan und aufsteigende Kurve (Aufwind), rechts die Karte.
 * abheben: kurz vor dem Wechsel ins CRM steigt alles nach oben weg.
 */
function Buehne({ children, abheben }: { children: ReactNode; abheben?: boolean }) {
  return (
    <div className={'lg-buehne' + (abheben ? ' abheben' : '')}>
      <section className="lg-marke" aria-label="Uplift CRM">
        <svg className="lg-kurve" viewBox="0 0 600 400" preserveAspectRatio="none" aria-hidden="true">
          <defs><linearGradient id="lgk" x1="0" x2="1"><stop offset="0" stopColor="#e3001b" stopOpacity="0" /><stop offset="1" stopColor="#e3001b" /></linearGradient></defs>
          <path d="M0 380 C 120 370, 160 330, 230 300 S 340 250, 390 190 S 500 90, 600 20" />
          <path className="b" d="M0 390 C 140 385, 200 360, 270 330 S 400 270, 460 200 S 560 110, 600 70" />
        </svg>
        <div className="lg-funken" aria-hidden="true">{Array.from({ length: 14 }, (_, i) => <i key={i} style={{ '--i': i } as React.CSSProperties} />)}</div>
        <div className="lg-inhalt">
          <img className="lg-adler" src={adler} alt="" width={112} height={112} />
          <div className="lg-wortmarke">Up<b>lift</b> <small>CRM</small></div>
          <h2 className="lg-slogan">Lift your <Wechselwort /></h2>
          <p className="lg-unter">Sales &amp; Knowledge mit Aufwind. Kunden, Verkauf und Wissen an einem Ort, damit dein Team höher fliegt.</p>
        </div>
      </section>
      <section className="lg-seite">{children}</section>
    </div>
  );
}

const fehlertext = (e: unknown) => (e instanceof ApiFehler ? e.message : 'Server nicht erreichbar.');

/** Liest #einladung=… bzw. #anmeldefehler=… aus der Adresse und entfernt es danach (der Link soll nicht im Verlauf bleiben). */
export function ausAdresse(): { einladung?: string; fehler?: string } {
  const h = new URLSearchParams(window.location.hash.slice(1));
  const einladung = h.get('einladung') ?? undefined;
  const fehler = h.get('anmeldefehler') ?? undefined;
  if (einladung || fehler) history.replaceState(null, '', window.location.pathname + window.location.search);
  return { einladung, fehler };
}

function MicrosoftLogo() {
  return (
    <svg width="18" height="18" viewBox="0 0 21 21" aria-hidden="true">
      <rect x="1" y="1" width="9" height="9" fill="#f25022" /><rect x="11" y="1" width="9" height="9" fill="#7fba00" />
      <rect x="1" y="11" width="9" height="9" fill="#00a4ef" /><rect x="11" y="11" width="9" height="9" fill="#ffb900" />
    </svg>
  );
}

/** Anmeldeseite: E-Mail + Passwort, Microsoft 365 (wenn eingerichtet), im Testbenutzer-Modus zusätzlich die Testbenutzer. */
export function Anmeldeseite({ status, startFehler, onAngemeldet, onTestbenutzer }: {
  status: AnmeldeStatus | null; startFehler?: string; onAngemeldet: () => void; onTestbenutzer: (email: string) => void;
}) {
  const [email, setEmail] = useState(localStorage.getItem('uplift.email') ?? '');
  const [passwort, setPasswort] = useState('');
  const [fehler, setFehler] = useState<string | null>(startFehler ?? null);
  const [laeuft, setLaeuft] = useState(false);
  const [abheben, setAbheben] = useState(false);
  const [wackeln, setWackeln] = useState(0);
  /** Erst kurz abheben lassen, dann ins CRM (ohne Animation sofort). */
  const los = (fn: () => void) => {
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) { fn(); return; }
    setAbheben(true); window.setTimeout(fn, 650);
  };

  async function anmelden(e: FormEvent) {
    e.preventDefault();
    setLaeuft(true); setFehler(null);
    try {
      await api('POST', '/anmeldung/passwort', { email: email.trim(), passwort });
      localStorage.setItem('uplift.email', email.trim());
      los(onAngemeldet);
    } catch (x) { setFehler(fehlertext(x)); setPasswort(''); setWackeln((w) => w + 1); }
    finally { setLaeuft(false); }
  }

  return (
    <Buehne abheben={abheben}>
      <form key={wackeln} className={'anmeldekarte' + (wackeln ? ' wackeln' : '')} onSubmit={anmelden}>
        <p className="lg-gruss">{gruss()}!</p>
        <h1>Willkommen bei Uplift</h1>
        {status?.microsoft && <>
          <a className="btn ms" href="/api/anmeldung/microsoft"><MicrosoftLogo /> Mit Microsoft anmelden</a>
          <div className="oder"><span>oder mit E-Mail und Passwort</span></div>
        </>}
        <label>E-Mail
          <input type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} autoFocus={!email} />
        </label>
        <label>Passwort
          <input type="password" autoComplete="current-password" required value={passwort} onChange={(e) => setPasswort(e.target.value)} autoFocus={!!email} />
        </label>
        {fehler && <p className="fehler" role="alert">{fehler}</p>}
        <button className="btn pri lg-los" disabled={laeuft}>{laeuft ? 'Hebt ab …' : <>Abheben <span aria-hidden="true">↗</span></>}</button>
        <p className="mu klein">Noch kein Passwort oder vergessen? Der Administrator deines Mandanten schickt dir einen Link, über den du es setzt.</p>
        {status?.testbenutzer && (
          <details className="testzugang">
            <summary>Testzugang mit erfundenen Daten</summary>
            <p className="mu klein">Nur auf dem Testserver: als Testbenutzer arbeiten, ohne Passwort.</p>
            {TESTBENUTZER.map(([m, label]) => (
              <button type="button" key={m} className="btn klein" onClick={() => los(() => onTestbenutzer(m))}>{label}</button>
            ))}
          </details>
        )}
      </form>
    </Buehne>
  );
}

/** Passwort über den Einladungslink setzen. */
export function Einladungsseite({ token, onFertig, onAbbrechen }: { token: string; onFertig: () => void; onAbbrechen: () => void }) {
  const [info, setInfo] = useState<{ name: string; email: string; passwort_min: number } | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const [pw, setPw] = useState({ a: '', b: '' });
  const [laeuft, setLaeuft] = useState(false);
  useEffect(() => {
    api<{ name: string; email: string; passwort_min: number }>('GET', `/anmeldung/einladung/${encodeURIComponent(token)}`)
      .then(setInfo).catch((e) => setFehler(fehlertext(e)));
  }, [token]);

  async function setzen(e: FormEvent) {
    e.preventDefault();
    if (pw.a !== pw.b) { setFehler('Die beiden Passwörter sind nicht gleich.'); return; }
    setLaeuft(true); setFehler(null);
    try {
      await api('POST', `/anmeldung/einladung/${encodeURIComponent(token)}`, { passwort: pw.a });
      if (info) localStorage.setItem('uplift.email', info.email);
      onFertig();
    } catch (x) { setFehler(fehlertext(x)); }
    finally { setLaeuft(false); }
  }

  return (
    <Buehne>
      <form className="anmeldekarte" onSubmit={setzen}>
        <p className="lg-gruss">Willkommen an Bord!</p>
        <h1>Passwort festlegen</h1>
        {!info && !fehler && <p className="mu">Lädt …</p>}
        {info && <>
          <p>Für <b>{info.name}</b> ({info.email}). Danach meldest du dich mit dieser E-Mail-Adresse und dem neuen Passwort an.</p>
          <label>Neues Passwort (mindestens {info.passwort_min} Zeichen)
            <input type="password" autoComplete="new-password" required minLength={info.passwort_min} value={pw.a} onChange={(e) => setPw({ ...pw, a: e.target.value })} autoFocus />
          </label>
          <label>Noch einmal
            <input type="password" autoComplete="new-password" required value={pw.b} onChange={(e) => setPw({ ...pw, b: e.target.value })} />
          </label>
        </>}
        {fehler && <p className="fehler" role="alert">{fehler}</p>}
        {info && <button className="btn pri" disabled={laeuft}>{laeuft ? 'Speichern …' : 'Passwort speichern und anmelden'}</button>}
        <button type="button" className="btn" onClick={onAbbrechen}>Zur Anmeldung</button>
      </form>
    </Buehne>
  );
}

/** Mein Zugang: wie man angemeldet ist, Passwort ändern. */
export function MeinZugangDialog({ name, onSchliessen, onAbmelden, melden }: {
  name: string; onSchliessen: () => void; onAbmelden: () => void; melden: (s: string) => void;
}) {
  const [z, setZ] = useState<MeinZugang | null>(null);
  const [pw, setPw] = useState({ alt: '', a: '', b: '' });
  const [fehler, setFehler] = useState<string | null>(null);
  useEffect(() => { api<MeinZugang>('GET', '/ich/zugang').then(setZ).catch((e) => setFehler(fehlertext(e))); }, []);

  async function speichern(e: FormEvent) {
    e.preventDefault();
    if (pw.a !== pw.b) { setFehler('Die beiden neuen Passwörter sind nicht gleich.'); return; }
    try {
      await api('PUT', '/ich/zugang/passwort', { alt: pw.alt, neu: pw.a });
      melden('Passwort geändert. Auf anderen Geräten bist du jetzt abgemeldet.');
      onSchliessen();
    } catch (x) { setFehler(fehlertext(x)); }
  }

  return (
    <div className="dialog-hg" onClick={onSchliessen}>
      <form className="dialog" onClick={(e) => e.stopPropagation()} onSubmit={speichern}>
        <h2>{name}</h2>
        {z && <p className="mu">
          {z.testbenutzer ? 'Du arbeitest gerade als Testbenutzer (ohne eigene Anmeldung).' : <>
            Anmeldung mit {[z.passwort && 'Passwort', z.microsoft && 'Microsoft'].filter(Boolean).join(' und ') || 'Einladungslink'}
            {z.zuletzt_angemeldet && <>, zuletzt am {new Date(z.zuletzt_angemeldet).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' })}</>}.
          </>}
        </p>}
        {z && !z.testbenutzer && <>
          {z.passwort && <label>Bisheriges Passwort
            <input type="password" autoComplete="current-password" required value={pw.alt} onChange={(e) => setPw({ ...pw, alt: e.target.value })} />
          </label>}
          <div className="zwei">
            <label>{z.passwort ? 'Neues Passwort' : 'Passwort festlegen'} (≥ {z.passwort_min})
              <input type="password" autoComplete="new-password" required minLength={z.passwort_min} value={pw.a} onChange={(e) => setPw({ ...pw, a: e.target.value })} />
            </label>
            <label>Noch einmal
              <input type="password" autoComplete="new-password" required value={pw.b} onChange={(e) => setPw({ ...pw, b: e.target.value })} />
            </label>
          </div>
        </>}
        {fehler && <p className="fehler" role="alert">{fehler}</p>}
        <footer>
          <button type="button" className="btn gefahr" style={{ marginRight: 'auto' }} onClick={onAbmelden}>Abmelden</button>
          <button type="button" className="btn" onClick={onSchliessen}>Schließen</button>
          {z && !z.testbenutzer && <button className="btn pri">Passwort speichern</button>}
        </footer>
      </form>
    </div>
  );
}
