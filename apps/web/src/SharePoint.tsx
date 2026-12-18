import type { MailEintrag } from './Glocke';
import { useCallback, useEffect, useState } from 'react';
import { api, ApiFehler, Mandant } from './api';

type Einstellung = {
  tenant_id: string; website: string; bibliothek: string; ordner: string; drive_url: string | null;
  geprueft_am: string; geaendert_am: string; geaendert_von_name: string | null; belege: number;
};
type Ansicht = { einstellung: Einstellung | null; server_bereit: boolean; rechte: { aendern: boolean } };

const fehlertext = (e: unknown) => (e instanceof ApiFehler ? e.message : 'Aktion fehlgeschlagen');
const zeit = (s: string | null) => (s ? new Date(s).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' }) : '–');
const LEER = { tenant_id: '', website: '', bibliothek: 'Belege', ordner: 'Uplift/Belege' };

/**
 * Einstellungen → SharePoint: In welche SharePoint-Bibliothek die Belege dieses Mandanten gehen. Die Dateien liegen nur dort,
 * Uplift speichert Angaben und Prüfsumme. Einrichten dürfen Mandantenleiter und Administratoren.
 */
export function SharePoint({ mandant, melden }: { mandant: Mandant; melden: (s: string) => void }) {
  const [v, setV] = useState<Ansicht | null>(null);
  const [w, setW] = useState(LEER);
  const [laeuft, setLaeuft] = useState(false);

  const laden = useCallback(async () => {
    try {
      const a = await api<Ansicht>('GET', `/mandanten/${mandant.id}/sharepoint`);
      setV(a);
      setW(a.einstellung ? { tenant_id: a.einstellung.tenant_id, website: a.einstellung.website, bibliothek: a.einstellung.bibliothek,
        ordner: a.einstellung.ordner } : LEER);
    } catch (e) { melden(fehlertext(e)); }
  }, [mandant.id, melden]);
  useEffect(() => { void laden(); }, [laden]);

  if (!v) return <p className="leer">Lädt …</p>;
  const darf = v.rechte.aendern;
  const e = v.einstellung;

  async function tun(fn: () => Promise<Ansicht>, ok: string) {
    setLaeuft(true);
    try { setV(await fn()); melden(ok); } catch (f) { melden(fehlertext(f)); } finally { setLaeuft(false); }
  }

  return (<>
    <p className="mu" style={{ marginTop: 0 }}>Belege von {mandant.kurz} liegen in einer SharePoint-Bibliothek eures Microsoft-365-Tenants, nicht in
      Uplift. Uplift merkt sich nur, wo die Datei liegt, und ihre Prüfsumme. Wird eine Datei in SharePoint verändert, meldet Uplift das beim Öffnen.</p>
    {!v.server_bereit && (
      <div className="karte warn">Auf dem Server fehlt noch die App-Registrierung für Microsoft 365 (MS_CLIENT_ID, MS_CLIENT_SECRET). Bitte die IT fragen.</div>
    )}
    {e ? (
      <div className="karte">
        <b>Eingerichtet:</b> Bibliothek „{e.bibliothek}“, Ordner {e.ordner}
        {e.drive_url && <> · <a href={e.drive_url} target="_blank" rel="noreferrer">in SharePoint öffnen</a></>}
        <div className="mu klein">Zuletzt geprüft {zeit(e.geprueft_am)} · geändert {zeit(e.geaendert_am)} {e.geaendert_von_name ?? ''} ·
          {' '}{e.belege} {e.belege === 1 ? 'Beleg' : 'Belege'} in SharePoint</div>
        {darf && (
          <div className="chips" style={{ marginTop: 8 }}>
            <button className="btn klein" disabled={laeuft} onClick={() => tun(() => api<Ansicht>('POST', `/mandanten/${mandant.id}/sharepoint/pruefen`), 'Verbindung ist in Ordnung')}>
              Verbindung prüfen</button>
            <button className="btn klein gefahr" disabled={laeuft} onClick={() => {
              if (!window.confirm('SharePoint-Ablage entfernen? Schon abgelegte Belege bleiben in SharePoint, neue Belege lassen sich erst nach erneutem Einrichten hochladen.')) return;
              void tun(() => api<Ansicht>('DELETE', `/mandanten/${mandant.id}/sharepoint`), 'Entfernt');
            }}>Entfernen</button>
          </div>
        )}
      </div>
    ) : (
      <div className="karte warn">Noch nicht eingerichtet. Im Echtbetrieb lassen sich Belege erst hochladen, wenn die SharePoint-Ablage eingerichtet ist.
        Im Testzugang landen sie bis dahin in der Dateiablage auf dem Server.</div>
    )}
    <h2 className="kh">{e ? 'Ändern' : 'Einrichten'}</h2>
    <ol className="mu klein">
      <li>Der Admin eures Microsoft-365-Tenants legt eine Website und darin eine Bibliothek für Belege an.</li>
      <li>Er gibt der Uplift-App Schreibrecht nur für diese Website (Berechtigung Sites.Selected). Mehr sieht Uplift nicht.</li>
      <li>Empfohlen: In der Bibliothek dürfen Benutzer nur lesen, und eine Aufbewahrungsrichtlinie verhindert Löschen und Ändern.</li>
      <li>Hier Tenant-ID, Adresse der Website und Namen der Bibliothek eintragen. Uplift prüft beim Speichern den Zugriff.</li>
    </ol>
    <div className="felder">
      <label>Tenant-ID (Entra ID → Übersicht)<input value={w.tenant_id} disabled={!darf} placeholder="xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx"
        onChange={(x) => setW({ ...w, tenant_id: x.target.value })} /></label>
      <label>Adresse der Website<input value={w.website} disabled={!darf} placeholder="https://firma.sharepoint.com/sites/Belege"
        onChange={(x) => setW({ ...w, website: x.target.value })} /></label>
      <label>Bibliothek<input value={w.bibliothek} disabled={!darf} onChange={(x) => setW({ ...w, bibliothek: x.target.value })} /></label>
      <label>Ordner in der Bibliothek<input value={w.ordner} disabled={!darf} onChange={(x) => setW({ ...w, ordner: x.target.value })} /></label>
    </div>
    {darf && (
      <button className="btn pri" disabled={laeuft || !w.tenant_id.trim() || !w.website.trim() || !w.bibliothek.trim()}
        onClick={() => tun(() => api<Ansicht>('PUT', `/mandanten/${mandant.id}/sharepoint`, w), 'Gespeichert und geprüft')}>
        {laeuft ? 'Prüft …' : 'Speichern und prüfen'}</button>
    )}
    <p className="mu klein">Ablage: {w.ordner || 'Uplift/Belege'}/Jahr/Monat/Datei. Vorhandene Dateien werden nie überschrieben.</p>
    <MailPostfach mandant={mandant} melden={melden} />
  </>);
}

/** Postfach für weitergeleitete Rechnungen und Bestellbestätigungen, mit den zuletzt eingegangenen Mails. */
function MailPostfach({ mandant, melden }: { mandant: Mandant; melden: (s: string) => void }) {
  const [d, setD] = useState<{ mails: MailEintrag[]; einstellung: { postfach: string; aktiv: boolean; abgerufen_am: string | null; fehler: string | null } | null } | null>(null);
  const [postfach, setPostfach] = useState('');
  const laden = useCallback(() => {
    api<NonNullable<typeof d>>('GET', `/maileingang?mandant=${mandant.id}`).then((x) => { setD(x); setPostfach(x.einstellung?.postfach ?? ''); }).catch(() => undefined);
  }, [mandant.id]);
  useEffect(laden, [laden]);
  if (!d) return null;
  const STATUS: Record<MailEintrag['status'], string> = { frage: 'Rückfrage offen', vorschlag: 'wartet auf Bestätigung', erledigt: 'zugeordnet', verworfen: 'verworfen', unbekannt: 'unbekannter Absender' };
  return (<>
    <h2 className="kh">Rechnungen per Mail</h2>
    <p className="mu klein">Mitarbeiter leiten Rechnungen und Bestellbestätigungen an dieses Postfach weiter. Uplift erkennt sie am Absender, legt Anhänge in den
      Belegeingang und fragt über die Glocke nach dem Projekt. Die IT gibt der App dafür Mail.ReadWrite nur für dieses Postfach (siehe Doku „Rechnungen per Mail“).</p>
    <div className="knopfzeile">
      <input type="email" value={postfach} onChange={(e) => setPostfach(e.target.value)} placeholder="belege@firma.de" aria-label="Postfach" style={{ minWidth: 240 }} />
      <button className="btn pri" onClick={() => api<{ hinweis: string | null }>('PUT', `/mandanten/${mandant.id}/maileingang`, { postfach })
        .then((r) => { melden(r.hinweis ?? 'Gespeichert'); laden(); }).catch((e) => melden(fehlertext(e)))}>Speichern</button>
      {d.einstellung && <button className="btn" onClick={() => api('DELETE', `/mandanten/${mandant.id}/maileingang`).then(() => { melden('Entfernt'); laden(); })
        .catch((e) => melden(fehlertext(e)))}>Entfernen</button>}
    </div>
    {d.einstellung && <p className="mu klein">{d.einstellung.abgerufen_am ? `Zuletzt abgerufen ${new Date(d.einstellung.abgerufen_am).toLocaleString('de-DE')}` : 'Noch nicht abgerufen'}
      {d.einstellung.fehler && <span className="fehler"> · {d.einstellung.fehler}</span>}</p>}
    {d.mails.length > 0 && (
      <div className="tabellenrahmen"><table className="karten">
        <thead><tr><th>Eingang</th><th>Von</th><th>Betreff</th><th>Projekt</th><th>Status</th></tr></thead>
        <tbody>{d.mails.slice(0, 50).map((m) => (
          <tr key={m.id}><td data-l="Eingang">{new Date(m.empfangen_am).toLocaleDateString('de-DE')}</td><td data-l="Von">{m.mitarbeiter ?? m.absender}</td>
            <td className="kt">{m.betreff}{m.anhaenge > 0 && <span className="mu"> 📎{m.anhaenge}</span>}</td><td data-l="Projekt">{m.projekt ?? '–'}</td>
            <td data-l="Status"><span className={`chip${m.status === 'unbekannt' ? ' warn' : ''}`}>{STATUS[m.status]}</span></td></tr>))}</tbody>
      </table></div>
    )}
  </>);
}
