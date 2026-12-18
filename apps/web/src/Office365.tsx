import { useCallback, useEffect, useState } from 'react';
import { api, ApiFehler, Mandant } from './api';

type Zahl = { angelegt: number; geaendert: number; geloescht: number; gesamt: number; aus_outlook?: number };
export type O365Stand = {
  id: string; name: string; email: string; aktiv: boolean; kontakte: boolean; termine: boolean; tenant_id: string | null;
  tenant_vorschlag: string | null; aufraeumen: boolean; letzter_lauf: string | null; letzter_erfolg: string | null; fehler: string | null;
  ergebnis: { kontakte: Zahl; termine: Zahl; fehler: string[] } | null; geaendert_am: string | null; geaendert_von_name: string | null;
  kontakte_anzahl?: number; termine_anzahl?: number; server_bereit?: boolean; lauf_fehler?: string | null;
};

const fehlertext = (e: unknown) => (e instanceof ApiFehler ? e.message : 'Aktion fehlgeschlagen');
const zeit = (s: string | null) => (s ? new Date(s).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' }) : '–');

function statusText(s: O365Stand) {
  if (s.aufraeumen) return 'Wird aus Outlook entfernt …';
  if (!s.aktiv) return 'Aus';
  if (s.fehler) return `Fehler: ${s.fehler}`;
  if (!s.letzter_erfolg) return 'Ein, wartet auf den ersten Abgleich';
  const e = s.ergebnis;
  return `Ein · zuletzt ${zeit(s.letzter_erfolg)}${e ? ` · ${e.kontakte.gesamt} Kontakte, ${e.termine.gesamt} Termine` : ''}`;
}

/**
 * Einstellungen → Office 365: Kontakte und Termine mit Outlook abgleichen (wie der SuperOffice-Synchronizer).
 * Oben schaltet jeder Benutzer seinen eigenen Sync; Mandantenleiter und Administratoren sehen darunter alle Benutzer des Mandanten.
 */
export function Office365({ mandant, melden }: { mandant: Mandant; melden: (s: string) => void }) {
  const leiter = mandant.rolle === 'mandantenleiter' || mandant.rolle === 'administrator';
  const [ich, setIch] = useState<O365Stand | null>(null);
  const [alle, setAlle] = useState<O365Stand[] | null>(null);
  const [laeuft, setLaeuft] = useState<string | null>(null);

  const laden = useCallback(async () => {
    try {
      setIch(await api<O365Stand>('GET', '/office365/ich'));
      if (leiter) setAlle((await api<{ benutzer: O365Stand[] }>('GET', `/mandanten/${mandant.id}/office365`)).benutzer);
    } catch (e) { melden(fehlertext(e)); }
  }, [leiter, mandant.id, melden]);
  useEffect(() => { void laden(); }, [laden]);

  if (!ich) return <p className="leer">Lädt …</p>;

  const pfad = (s: O365Stand) => (s.id === ich.id ? '/office365/ich' : `/mandanten/${mandant.id}/office365/${s.id}`);

  async function speichern(s: O365Stand, w: Partial<O365Stand>, ok: string) {
    setLaeuft(s.id);
    try { await api('PUT', pfad(s), w); melden(ok); await laden(); } catch (e) { melden(fehlertext(e)); } finally { setLaeuft(null); }
  }
  async function jetzt(s: O365Stand) {
    setLaeuft(s.id);
    try {
      const r = await api<O365Stand>('POST', `${pfad(s)}/jetzt`);
      melden(r.lauf_fehler ? `Abgleich fehlgeschlagen: ${r.lauf_fehler}` : 'Abgleich fertig');
      await laden();
    } catch (e) { melden(fehlertext(e)); } finally { setLaeuft(null); }
  }
  function ausschalten(s: O365Stand) {
    const weg = window.confirm('Sync ausschalten.\n\nSollen die Kontakte und Termine, die Uplift in Outlook angelegt hat, dort auch entfernt werden?\n'
      + 'OK = entfernen, Abbrechen = in Outlook stehen lassen.');
    void speichern(s, { aktiv: false, aufraeumen: weg }, weg ? 'Ausgeschaltet, Einträge werden aus Outlook entfernt' : 'Ausgeschaltet');
  }

  return (<>
    <p className="mu" style={{ marginTop: 0 }}>Uplift legt Kontakte und Termine im eigenen Microsoft-365-Postfach an, wie der Synchronizer von SuperOffice.
      Standardmäßig ist das aus und wird je Benutzer eingeschaltet.</p>
    {ich.server_bereit === false && (
      <div className="karte warn">Auf dem Server fehlt noch die App-Registrierung für Microsoft 365 (MS_CLIENT_ID, MS_CLIENT_SECRET). Bitte die IT fragen.</div>
    )}
    <ul className="mu klein">
      <li><b>Kontakte:</b> Personen und Firmen, mit denen du arbeitest (du betreust die Firma, hattest in den letzten 12 Monaten einen Termin,
        ein Telefonat, eine Aufgabe oder einen Verkauf mit ihnen, oder hast die Person angelegt). Sie liegen in Outlook im Kontaktordner
        „Uplift CRM“ und werden im CRM gepflegt.</li>
      <li><b>Termine:</b> deine Termine und geplanten Telefonate (30 Tage zurück bis 12 Monate voraus) im Outlook-Kalender. Verschiebst du einen
        Termin in Outlook oder änderst Titel oder Ort, übernimmt Uplift das. Teilnehmer bekommen keine Einladung von Outlook.</li>
      <li>Abgleich etwa alle 10 Minuten, sofort mit „Jetzt abgleichen“.</li>
    </ul>

    <h2 className="kh">Mein Postfach ({ich.email})</h2>
    <SyncKarte s={ich} laeuft={laeuft === ich.id} onSpeichern={speichern} onJetzt={jetzt} onAus={ausschalten} />

    {leiter && alle && (<>
      <h2 className="kh">Benutzer von {mandant.kurz}</h2>
      <div className="tabellenrahmen"><table>
        <thead><tr><th>Benutzer</th><th>Sync</th><th>Kontakte</th><th>Termine</th><th>Stand</th><th /></tr></thead>
        <tbody>
          {alle.map((s) => (
            <tr key={s.id}>
              <td>{s.name}<div className="mu klein">{s.email}</div></td>
              <td><label className="chips"><input type="checkbox" checked={s.aktiv} disabled={laeuft === s.id}
                onChange={(e) => (e.target.checked
                  ? void speichern(s, { aktiv: true, tenant_id: s.tenant_id ?? s.tenant_vorschlag }, `Sync für ${s.name} eingeschaltet`)
                  : ausschalten(s))} /> {s.aktiv ? 'ein' : 'aus'}</label></td>
              <td><input type="checkbox" checked={s.kontakte} disabled={laeuft === s.id || (!s.termine && s.kontakte)}
                onChange={(e) => void speichern(s, { kontakte: e.target.checked }, 'Gespeichert')} /></td>
              <td><input type="checkbox" checked={s.termine} disabled={laeuft === s.id || (!s.kontakte && s.termine)}
                onChange={(e) => void speichern(s, { termine: e.target.checked }, 'Gespeichert')} /></td>
              <td className={'klein' + (s.fehler ? ' fehlertext' : ' mu')}>{statusText(s)}</td>
              <td>{(s.aktiv || s.aufraeumen) && <button className="btn klein" disabled={laeuft === s.id} onClick={() => void jetzt(s)}>
                {laeuft === s.id ? 'Läuft …' : 'Jetzt abgleichen'}</button>}</td>
            </tr>
          ))}
        </tbody>
      </table></div>
    </>)}

    <h2 className="kh">Was die IT einrichtet</h2>
    <ol className="mu klein">
      <li>Die Uplift-App (dieselbe App-Registrierung wie für SharePoint und die Anmeldung) bekommt in Entra ID die Anwendungsrechte
        Contacts.ReadWrite und Calendars.ReadWrite.</li>
      <li>In Exchange Online beschränkt die IT diese Rechte auf eine Gruppe mit den CRM-Benutzern (RBAC for Applications). Andere Postfächer
        erreicht Uplift nicht.</li>
      <li>Postfach ist immer die E-Mail-Adresse des Benutzers in Uplift.</li>
    </ol>
  </>);
}

function SyncKarte({ s, laeuft, onSpeichern, onJetzt, onAus }: {
  s: O365Stand; laeuft: boolean; onSpeichern: (s: O365Stand, w: Partial<O365Stand>, ok: string) => Promise<void>;
  onJetzt: (s: O365Stand) => Promise<void>; onAus: (s: O365Stand) => void;
}) {
  const [tenant, setTenant] = useState(s.tenant_id ?? '');
  useEffect(() => setTenant(s.tenant_id ?? ''), [s.tenant_id]);
  return (
    <div className={'karte' + (s.fehler && s.aktiv ? ' warn' : '')}>
      <div className="chips">
        <label><input type="checkbox" checked={s.kontakte} disabled={laeuft || (!s.termine && s.kontakte)}
          onChange={(e) => void onSpeichern(s, { kontakte: e.target.checked }, 'Gespeichert')} /> Kontakte</label>
        <label><input type="checkbox" checked={s.termine} disabled={laeuft || (!s.kontakte && s.termine)}
          onChange={(e) => void onSpeichern(s, { termine: e.target.checked }, 'Gespeichert')} /> Termine</label>
      </div>
      <div className="felder" style={{ marginTop: 8 }}>
        <label>Microsoft-365-Tenant-ID{s.tenant_vorschlag && !s.tenant_id ? ' (leer = wie bei SharePoint)' : ''}
          <input value={tenant} placeholder={s.tenant_vorschlag ?? 'xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx'} disabled={laeuft}
            onChange={(e) => setTenant(e.target.value)}
            onBlur={() => { if (tenant.trim() !== (s.tenant_id ?? '')) void onSpeichern(s, { tenant_id: tenant.trim() || null }, 'Tenant gespeichert'); }} />
        </label>
      </div>
      <p className={'klein' + (s.fehler ? ' fehlertext' : ' mu')}>{statusText(s)}
        {s.aktiv && s.kontakte_anzahl !== undefined && ` · in Outlook: ${s.kontakte_anzahl} Kontakte, ${s.termine_anzahl} Termine`}
        {s.ergebnis?.termine.aus_outlook ? ` · ${s.ergebnis.termine.aus_outlook} Änderung(en) aus Outlook übernommen` : ''}</p>
      {s.ergebnis && s.ergebnis.fehler.length > 0 && (
        <details className="klein"><summary>{s.ergebnis.fehler.length} Hinweis(e) beim letzten Abgleich</summary>
          <ul>{s.ergebnis.fehler.map((f, i) => <li key={i}>{f}</li>)}</ul></details>
      )}
      <div className="chips">
        {s.aktiv
          ? <button className="btn klein" disabled={laeuft} onClick={() => onAus(s)}>Ausschalten</button>
          : <button className="btn pri klein" disabled={laeuft || (!tenant.trim() && !s.tenant_vorschlag)}
            onClick={() => void onSpeichern(s, { aktiv: true, ...(tenant.trim() ? { tenant_id: tenant.trim() } : {}) }, 'Sync eingeschaltet')}>
            Sync einschalten</button>}
        {(s.aktiv || s.aufraeumen) && <button className="btn klein" disabled={laeuft} onClick={() => void onJetzt(s)}>
          {laeuft ? 'Läuft …' : 'Jetzt abgleichen'}</button>}
      </div>
    </div>
  );
}
