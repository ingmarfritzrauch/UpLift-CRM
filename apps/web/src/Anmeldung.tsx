import { FormEvent, useEffect, useState } from 'react';
import { api, ApiFehler, AnmeldeStatus, MeinZugang, TESTBENUTZER } from './api';
import './anmeldung.css';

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

  async function anmelden(e: FormEvent) {
    e.preventDefault();
    setLaeuft(true); setFehler(null);
    try {
      await api('POST', '/anmeldung/passwort', { email: email.trim(), passwort });
      localStorage.setItem('uplift.email', email.trim());
      onAngemeldet();
    } catch (x) { setFehler(fehlertext(x)); setPasswort(''); }
    finally { setLaeuft(false); }
  }

  return (
    <div className="anmeldung">
      <form className="anmeldekarte" onSubmit={anmelden}>
        <div className="marke">Up<b>lift</b></div>
        <h1>Anmelden</h1>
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
        <button className="btn pri" disabled={laeuft}>{laeuft ? 'Anmelden …' : 'Anmelden'}</button>
        <p className="mu klein">Noch kein Passwort oder vergessen? Der Administrator deines Mandanten schickt dir einen Link, über den du es setzt.</p>
        {status?.testbenutzer && (
          <details className="testzugang">
            <summary>Testzugang mit erfundenen Daten</summary>
            <p className="mu klein">Nur auf dem Testserver: als Testbenutzer arbeiten, ohne Passwort.</p>
            {TESTBENUTZER.map(([m, label]) => (
              <button type="button" key={m} className="btn klein" onClick={() => onTestbenutzer(m)}>{label}</button>
            ))}
          </details>
        )}
      </form>
    </div>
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
    <div className="anmeldung">
      <form className="anmeldekarte" onSubmit={setzen}>
        <div className="marke">Up<b>lift</b></div>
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
    </div>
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
