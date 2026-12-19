import { FormEvent, useCallback, useEffect, useState } from 'react';
import { api, ApiFehler, Konto, Mandant, Rolle } from './api';

const fehlertext = (e: unknown) => (e instanceof ApiFehler ? e.message : 'Aktion fehlgeschlagen');
const zeit = (s: string | null) => (s ? new Date(s).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' }) : '–');
const ROLLEN: [Rolle, string][] = [['leser', 'Leser'], ['vertrieb', 'Vertrieb'], ['mandantenleiter', 'Mandantenleiter'], ['administrator', 'Administrator']];

function Zugang({ k }: { k: Konto }) {
  if (k.gesperrt_bis) return <span className="chip warn">gesperrt bis {zeit(k.gesperrt_bis)}</span>;
  const arten = [k.passwort && 'Passwort', k.microsoft && 'Microsoft'].filter(Boolean).join(' + ');
  if (arten) return <span className="chip gut">{arten}</span>;
  if (k.einladung_bis) return <span className="chip wartet">eingeladen bis {zeit(k.einladung_bis)}</span>;
  return <span className="chip">noch kein Zugang</span>;
}

/**
 * Einstellungen → Konten & Anmeldung (nur Administratoren): Benutzer anlegen, Rollen vergeben, Einladungslinks zum Setzen
 * oder Zurücksetzen des Passworts erzeugen und Zugänge sperren.
 */
export function Konten({ mandant, melden }: { mandant: Mandant; melden: (s: string) => void }) {
  const [daten, setDaten] = useState<{ konten: Konto[]; domains: string[]; microsoft: boolean } | null>(null);
  const [domains, setDomains] = useState<string | null>(null);
  const [neu, setNeu] = useState<{ name: string; email: string; kuerzel: string; rolle: Rolle } | null>(null);
  const [link, setLink] = useState<{ name: string; email: string; link: string; bis: string } | null>(null);
  const laden = useCallback(async () => {
    try {
      const d = await api<{ konten: Konto[]; domains: string[]; microsoft: boolean }>('GET', `/mandanten/${mandant.id}/konten`);
      setDaten(d); setDomains((x) => x ?? d.domains.join(', '));
    } catch (e) { melden(fehlertext(e)); }
  }, [mandant.id, melden]);
  useEffect(() => { void laden(); }, [laden]);

  async function einladen(k: Konto) {
    try {
      const r = await api<{ link: string; bis: string }>('POST', `/mandanten/${mandant.id}/konten/${k.id}/einladung`);
      setLink({ name: k.name, email: k.email, ...r });
      await laden();
    } catch (e) { melden(fehlertext(e)); }
  }
  async function rolle(k: Konto, r: Rolle | null) {
    if (r === null && !window.confirm(`${k.name} aus ${mandant.name} entfernen?`)) return;
    try { await api('PUT', `/mandanten/${mandant.id}/konten/${k.id}/rolle`, { rolle: r }); melden(r ? 'Rolle geändert' : 'Aus dem Mandanten entfernt'); await laden(); }
    catch (e) { melden(fehlertext(e)); await laden(); }
  }
  async function sperren(k: Konto) {
    if (!window.confirm(`Zugang von ${k.name} sperren? Passwort und Microsoft-Verknüpfung werden gelöscht, alle Sitzungen enden. Mit einem neuen Einladungslink kommt ${k.name} wieder herein.`)) return;
    try { await api('POST', `/mandanten/${mandant.id}/konten/${k.id}/zuruecksetzen`); melden('Zugang gesperrt'); await laden(); }
    catch (e) { melden(fehlertext(e)); }
  }
  async function domainsSpeichern(e: FormEvent) {
    e.preventDefault();
    try {
      const r = await api<{ domains: string[] }>('PUT', `/mandanten/${mandant.id}/konten/domains`, { domains: (domains ?? '').split(/[\s,;]+/) });
      setDomains(r.domains.join(', ')); melden('Domains gespeichert'); await laden();
    } catch (x) { melden(fehlertext(x)); }
  }
  async function anlegen(e: FormEvent) {
    e.preventDefault();
    if (!neu) return;
    try {
      const { id } = await api<{ id: string }>('POST', `/mandanten/${mandant.id}/konten`, neu);
      setNeu(null);
      const r = await api<{ link: string; bis: string }>('POST', `/mandanten/${mandant.id}/konten/${id}/einladung`).catch(() => null);
      if (r) setLink({ name: neu.name || neu.email, email: neu.email, ...r });
      await laden();
    } catch (x) { melden(fehlertext(x)); }
  }

  const mail = link && `mailto:${encodeURIComponent(link.email)}?subject=${encodeURIComponent('Dein Zugang zu Uplift CRM')}&body=${encodeURIComponent(
    `Hallo ${link.name},\n\nüber diesen Link legst du dein Passwort für Uplift CRM fest (gültig bis ${zeit(link.bis)}, nur einmal verwendbar):\n${link.link}\n\nDanach meldest du dich mit ${link.email} und deinem Passwort an${daten?.microsoft ? ' oder mit deinem Microsoft-Konto' : ''}.\n`)}`;

  return (
    <div className="konten">
      <div className="kartenkopf">
        <p className="mu" style={{ margin: 0, maxWidth: 720 }}>
          Jeder Benutzer meldet sich mit eigener E-Mail-Adresse und eigenem Passwort an. Das Passwort legt er selbst über einen
          Einladungslink fest (7 Tage gültig); derselbe Weg setzt ein vergessenes Passwort zurück.{' '}
          {daten?.microsoft ? 'Die Anmeldung mit Microsoft 365 ist eingeschaltet: Wer im Microsoft-Konto dieselbe E-Mail-Adresse hat, kommt auch ohne Passwort herein.'
            : 'Die Anmeldung mit Microsoft 365 kommt dazu, sobald die IT die App-Registrierung eingerichtet hat.'}
        </p>
        <button className="btn pri" onClick={() => setNeu({ name: '', email: '', kuerzel: '', rolle: 'vertrieb' })}>+ Benutzer</button>
      </div>
      {daten && (
        <form className="domains" onSubmit={domainsSpeichern}>
          <label>E-Mail-Domains von {mandant.name}
            <input value={domains ?? ''} placeholder="z. B. merano-speck.com, rauch.it" onChange={(e) => setDomains(e.target.value)} />
          </label>
          <button className="btn" disabled={(domains ?? '') === daten.domains.join(', ')}>Speichern</button>
          <small className="mu">Wer eine Adresse mit dieser Domain hat, startet nach der Anmeldung in {mandant.name}, sofern er hier Mitglied ist.
            Rechte gibt die Domain keine; die kommen weiter aus der Rolle.</small>
        </form>
      )}
      {!daten ? <p className="leer">Lädt …</p> : (
        <table className="tabelle">
          <thead><tr><th>Name</th><th>E-Mail</th><th>Rolle</th><th>Zugang</th><th>Zuletzt angemeldet</th><th /></tr></thead>
          <tbody>
            {daten.konten.map((k) => (
              <tr key={k.id}>
                <td><b>{k.name}</b>{k.kuerzel && <span className="mu"> · {k.kuerzel}</span>}
                  {k.mandanten.length > 1 && <div className="mu klein">auch in {k.mandanten.filter((x) => x !== mandant.kurz).join(', ')}</div>}</td>
                <td>{k.email}</td>
                <td>
                  <select value={k.rolle} onChange={(e) => void rolle(k, e.target.value as Rolle)} aria-label={`Rolle von ${k.name}`}>
                    {ROLLEN.map(([r, l]) => <option key={r} value={r}>{l}</option>)}
                  </select>
                </td>
                <td><Zugang k={k} /></td>
                <td>{k.zuletzt_angemeldet ? <>{zeit(k.zuletzt_angemeldet)}<span className="mu"> · {k.zuletzt_art === 'microsoft' ? 'Microsoft' : 'Passwort'}</span></> : '–'}</td>
                <td className="aktionen">
                  {k.verwalten ? <>
                    <button className="btn klein" onClick={() => void einladen(k)}>{k.passwort ? 'Passwort zurücksetzen' : 'Einladungslink'}</button>
                    {(k.passwort || k.microsoft || k.einladung_bis) && <button className="btn klein gefahr" onClick={() => void sperren(k)}>Sperren</button>}
                  </> : <span className="mu klein" title="Den Zugang ändern darf nur, wer in allen Mandanten dieses Benutzers Administrator ist.">Zugang verwaltet ein anderer Mandant</span>}
                  <button className="btn klein" onClick={() => void rolle(k, null)} title={`Aus ${mandant.name} entfernen`}>Entfernen</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {neu && (
        <div className="dialog-hg" onClick={() => setNeu(null)}>
          <form className="dialog" onClick={(e) => e.stopPropagation()} onSubmit={anlegen}>
            <h2>Benutzer für {mandant.name}</h2>
            <p className="mu" style={{ margin: 0 }}>Gibt es die E-Mail-Adresse schon (etwa aus einem anderen Mandanten), bekommt dieser Benutzer hier die gewählte Rolle.</p>
            <label>E-Mail<input type="email" required value={neu.email} onChange={(e) => setNeu({ ...neu, email: e.target.value })} autoFocus /></label>
            <div className="zwei">
              <label>Name<input value={neu.name} onChange={(e) => setNeu({ ...neu, name: e.target.value })} /></label>
              <label>Kürzel<input value={neu.kuerzel} maxLength={10} onChange={(e) => setNeu({ ...neu, kuerzel: e.target.value })} /></label>
            </div>
            <label>Rolle
              <select value={neu.rolle} onChange={(e) => setNeu({ ...neu, rolle: e.target.value as Rolle })}>
                {ROLLEN.map(([r, l]) => <option key={r} value={r}>{l}</option>)}
              </select>
            </label>
            <footer>
              <button type="button" className="btn" onClick={() => setNeu(null)}>Abbrechen</button>
              <button className="btn pri">Anlegen und Einladungslink erzeugen</button>
            </footer>
          </form>
        </div>
      )}

      {link && (
        <div className="dialog-hg" onClick={() => setLink(null)}>
          <div className="dialog" onClick={(e) => e.stopPropagation()}>
            <h2>Einladungslink für {link.name}</h2>
            <p className="mu" style={{ margin: 0 }}>Gültig bis {zeit(link.bis)} und nur einmal verwendbar. Uplift verschickt ihn nicht selbst: bitte per E-Mail
              oder Teams an {link.email} geben. Der Link wird nur jetzt angezeigt.</p>
            <input readOnly value={link.link} onFocus={(e) => e.target.select()} aria-label="Einladungslink" />
            <footer>
              <a className="btn" href={mail ?? '#'}>Als E-Mail öffnen</a>
              <button className="btn" onClick={() => { void navigator.clipboard?.writeText(link.link); melden('Link kopiert'); }}>Kopieren</button>
              <button className="btn pri" onClick={() => setLink(null)}>Fertig</button>
            </footer>
          </div>
        </div>
      )}
    </div>
  );
}
