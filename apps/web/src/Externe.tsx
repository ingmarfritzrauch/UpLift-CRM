import { FormEvent, useCallback, useEffect, useState } from 'react';
import { api, ApiFehler, testbenutzer } from './api';
import { groesse } from './Dateiablage';

/**
 * Zusammenarbeit mit Externen an einem Verkauf oder Projekt:
 *   Lieferanten (Verkauf) bzw. Partner, Agenturen, Lieferanten (Projekt) über das Portal einladen, ihre Beiträge
 *   freigeben oder ablehnen und ihnen schreiben. Beiträge kommen zusätzlich als Aufgabe „Freigabe: …“ in die Aktivitäten.
 */

type Zugriff = {
  id: string; konto_id: string; hinweis: string | null; bis: string | null; erteilt_am: string; erteilt_von_name: string | null;
  name: string; firma: string | null; email: string; rolle: string; konto_status: string; zuletzt_angemeldet: string | null; aktiv: boolean;
};
type Beitrag = {
  id: string; von: 'extern' | 'intern'; konto_id: string | null; an_konto_id: string | null; an_firma: string | null; autor: string;
  art: string; titel: string; text: string | null; waehrung: string; gueltig_bis: string | null; datei_name: string | null; datei_groesse: number | null;
  positionen: { artikel: string; menge: string; einkaufspreis: string; einheit: string | null }[];
  status: 'eingereicht' | 'freigegeben' | 'abgelehnt'; pruef_notiz: string | null; geprueft_von_name: string | null; erstellt_am: string;
};
type Uebersicht = { bearbeiten: boolean; offen: number; zugriffe: Zugriff[]; beitraege: Beitrag[];
  konten: { id: string; name: string; firma: string | null; email: string; rolle: string }[] };

const ART: Record<string, string> = { einkaufspreis: 'Einkaufspreise', spezifikation: 'Spezifikation', analyse: 'Analyse', dokument: 'Dokument', nachricht: 'Nachricht' };
const ROLLE: Record<string, string> = { lieferant: 'Lieferant', agentur: 'Agentur', partner: 'Projektpartner', fotograf: 'Fotograf/in', kunde: 'Kunde' };
const STATUS: Record<string, [string, string]> = { eingereicht: ['wartet auf Freigabe', 'warn'], freigegeben: ['freigegeben', 'ok'], abgelehnt: ['abgelehnt', 'bad'] };
const zeit = (s: string) => new Date(s).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' });
const geld = (v: string | number, w: string) => Number(v).toLocaleString('de-DE', { style: 'currency', currency: w || 'EUR' });

async function dateiLaden(b: Beitrag) {
  const res = await fetch(`/api/zusammenarbeit/beitraege/${b.id}/datei`, { headers: { 'x-benutzer': testbenutzer() } });
  if (!res.ok) throw new ApiFehler(res.status, 'Datei nicht gefunden.');
  const url = URL.createObjectURL(await res.blob());
  const a = document.createElement('a');
  a.href = url; a.download = b.datei_name ?? 'datei';
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function Externe({ ziel, id, mandantKurz, melden, onGeaendert }: {
  ziel: 'verkauf' | 'projekt'; id: string; mandantKurz: string; melden: (s: string) => void; onGeaendert?: () => void;
}) {
  const [u, setU] = useState<Uebersicht | null>(null);
  const [einladen, setEinladen] = useState(false);
  const [link, setLink] = useState<string | null>(null);
  const [nachricht, setNachricht] = useState(false);
  const laden = useCallback(() => api<Uebersicht>('GET', `/zusammenarbeit?${ziel}=${id}`).then(setU).catch((e) => melden(e.message)), [ziel, id, melden]);
  useEffect(() => { void laden(); }, [laden]);
  if (!u) return null;

  async function aktion(fn: () => Promise<unknown>, ok: string) {
    try { await fn(); melden(ok); await laden(); onGeaendert?.(); return true; } catch (e) { melden((e as Error).message); return false; }
  }
  const zielFeld = ziel === 'verkauf' ? { verkauf_id: id } : { projekt_id: id };
  const portal = `${location.origin}/portal/${mandantKurz.toLowerCase()}`;

  async function einladenAbsenden(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;
    const body = f.konto_id ? { ...zielFeld, konto_id: f.konto_id, hinweis: f.hinweis, bis: f.bis }
      : { ...zielFeld, hinweis: f.hinweis, bis: f.bis, neu: { rolle: f.rolle, name: f.name, firma: f.firma, email: f.email } };
    try {
      const r = await api<Zugriff & { einladung_link: string | null }>('POST', '/zusammenarbeit/zugriffe', body);
      setEinladen(false);
      setLink(r.einladung_link ? location.origin + r.einladung_link : null);
      melden(`${r.firma ?? r.name} eingeladen`);
      await laden();
    } catch (err) { melden((err as Error).message); }
  }

  return (
    <div className="karte externe">
      <div className="kopfzeile">
        <div>
          <h3 className="kh">{ziel === 'verkauf' ? 'Lieferanten & Externe' : 'Externe Beteiligte'} ({u.zugriffe.length})
            {u.offen > 0 && <span className="chip warn" style={{ marginLeft: 8 }}>{u.offen} wartet auf Freigabe</span>}</h3>
          <p className="mu">{ziel === 'verkauf'
            ? 'Lieferanten tragen im Portal Einkaufspreise ein und laden Spezifikationen und Analysen hoch. Sie sehen nur Artikel und Mengen, nie Verkaufspreise, Kunde oder andere Lieferanten.'
            : 'Eingeladene sehen nur dieses Projekt und arbeiten mit Nachrichten und Dokumenten mit. Freigegebene Beiträge sehen alle Eingeladenen.'}</p>
        </div>
        {u.bearbeiten && (
          <div className="aktionen">
            <button className="btn klein" onClick={() => setEinladen(!einladen)} aria-expanded={einladen}>+ Externe einladen</button>
            {u.zugriffe.length > 0 && <button className="btn klein" onClick={() => setNachricht(!nachricht)} aria-expanded={nachricht}>✉ Nachricht</button>}
          </div>
        )}
      </div>

      {link && (
        <p className="feldhinweis">Einladungslink (7 Tage gültig, bitte selbst weiterleiten): <input readOnly value={link} onFocus={(e) => e.target.select()} style={{ width: '100%' }} />
          <button className="btn klein" onClick={() => { void navigator.clipboard?.writeText(link); melden('Link kopiert'); }}>Kopieren</button></p>
      )}

      {einladen && (
        <form className="raster2" onSubmit={einladenAbsenden}>
          <label>Vorhandenes Konto
            <select name="konto_id" defaultValue="">
              <option value="">– neues Konto anlegen –</option>
              {u.konten.filter((k) => !u.zugriffe.some((z) => z.konto_id === k.id)).map((k) =>
                <option key={k.id} value={k.id}>{k.firma ? `${k.firma} – ${k.name}` : k.name} ({ROLLE[k.rolle] ?? k.rolle})</option>)}
            </select>
          </label>
          <label>Rolle (neu)
            <select name="rolle" defaultValue={ziel === 'verkauf' ? 'lieferant' : 'partner'}>
              {(ziel === 'verkauf' ? ['lieferant', 'agentur', 'partner'] : ['partner', 'lieferant', 'agentur', 'fotograf', 'kunde'])
                .map((r) => <option key={r} value={r}>{ROLLE[r]}</option>)}
            </select>
          </label>
          <label>Firma (neu)<input name="firma" maxLength={200} /></label>
          <label>Name (neu)<input name="name" maxLength={200} /></label>
          <label>E-Mail (neu)<input name="email" type="email" maxLength={200} /></label>
          <label>Zugriff bis (optional)<input name="bis" type="date" /></label>
          <label className="breit">Was brauchen wir? (sieht der Externe)<textarea name="hinweis" rows={2} maxLength={2000}
            placeholder={ziel === 'verkauf' ? 'z. B. Bitte Einkaufspreise 2027, Spezifikation und aktuelle Analyse' : 'z. B. Standplan und Zeitplan für den Aufbau'} /></label>
          <footer className="breit"><button type="button" className="btn" onClick={() => setEinladen(false)}>Abbrechen</button><button className="btn pri">Einladen</button></footer>
        </form>
      )}

      {nachricht && (
        <form className="raster2" onSubmit={async (e) => {
          e.preventDefault();
          const f = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;
          if (await aktion(() => api('POST', '/zusammenarbeit/nachrichten', { ...zielFeld, an_konto_id: f.an || null, titel: f.titel, text: f.text }), 'Nachricht gesendet')) setNachricht(false);
        }}>
          <label>An
            <select name="an" required={ziel === 'verkauf'} defaultValue="">
              {ziel === 'projekt' ? <option value="">Alle Eingeladenen</option> : <option value="" disabled>Bitte wählen</option>}
              {u.zugriffe.map((z) => <option key={z.konto_id} value={z.konto_id}>{z.firma ?? z.name}</option>)}
            </select>
          </label>
          <label>Betreff<input name="titel" maxLength={200} /></label>
          <label className="breit">Text<textarea name="text" rows={3} required maxLength={10000} /></label>
          <footer className="breit"><button type="button" className="btn" onClick={() => setNachricht(false)}>Abbrechen</button><button className="btn pri">Senden</button></footer>
        </form>
      )}

      {u.zugriffe.length === 0 ? <p className="leer">Noch niemand eingeladen. Portal: {portal}</p> : (
        <div className="tabellenrahmen"><table>
          <thead><tr><th>Wer</th><th>Rolle</th><th>Hinweis</th><th>Zugriff</th><th /></tr></thead>
          <tbody>{u.zugriffe.map((z) => (
            <tr key={z.id} className={z.aktiv ? '' : 'aus'}>
              <td><b>{z.firma ?? z.name}</b><br /><small className="mu">{z.firma ? `${z.name} · ` : ''}{z.email}</small></td>
              <td>{ROLLE[z.rolle] ?? z.rolle}</td>
              <td><small>{z.hinweis ?? '–'}</small></td>
              <td><small>{z.aktiv ? (z.bis ? `bis ${new Date(z.bis).toLocaleDateString('de-DE')}` : 'aktiv') : z.konto_status !== 'freigegeben' ? `Konto ${z.konto_status}` : 'abgelaufen'}
                <br /><span className="mu">{z.zuletzt_angemeldet ? `zuletzt ${zeit(z.zuletzt_angemeldet)}` : 'noch nicht angemeldet'}</span></small></td>
              <td>{u.bearbeiten && <button className="lnk" title="Zugriff entziehen" aria-label="Zugriff entziehen"
                onClick={() => confirm(`Zugriff für ${z.firma ?? z.name} entziehen? Bisherige Beiträge bleiben erhalten.`)
                  && void aktion(() => api('DELETE', `/zusammenarbeit/zugriffe/${z.id}`), 'Zugriff entzogen')}>×</button>}</td>
            </tr>))}</tbody>
        </table></div>
      )}

      {u.beitraege.length > 0 && <h3 className="kh">Beiträge ({u.beitraege.length})</h3>}
      <ul className="verlauf beitraege">
        {u.beitraege.map((b) => (
          <li key={b.id} className={b.von === 'intern' ? 'wir' : ''}>
            <div className="chips" style={{ marginTop: 0 }}>
              <b>{b.autor}</b><span className="chip">{ART[b.art] ?? b.art}</span>
              {b.von === 'extern' && <span className={`chip ${STATUS[b.status][1]}`}>{STATUS[b.status][0]}</span>}
              {b.von === 'intern' && <span className="chip">an {b.an_firma ?? 'alle Eingeladenen'}</span>}
              <span className="mu">{zeit(b.erstellt_am)}</span>
            </div>
            <div><b>{b.titel}</b></div>
            {b.text && <p className="notiz" style={{ whiteSpace: 'pre-wrap' }}>{b.text}</p>}
            {b.positionen.length > 0 && (
              <div className="tabellenrahmen"><table>
                <thead><tr><th>Artikel</th><th className="rechts">Menge</th><th className="rechts">Einkaufspreis</th><th>Einheit</th></tr></thead>
                <tbody>{b.positionen.map((p, i) => <tr key={i}><td>{p.artikel}</td><td className="rechts">{Number(p.menge).toLocaleString('de-DE')}</td>
                  <td className="rechts">{geld(p.einkaufspreis, b.waehrung)}</td><td>{p.einheit ?? ''}</td></tr>)}</tbody>
              </table>{b.gueltig_bis && <small className="mu">Preise gültig bis {new Date(b.gueltig_bis).toLocaleDateString('de-DE')}</small>}</div>
            )}
            {b.datei_name && <button className="btn klein" onClick={() => void dateiLaden(b).catch((e) => melden(e.message))}>⤓ {b.datei_name} ({groesse(b.datei_groesse)})</button>}
            {b.pruef_notiz && <small className="mu">Hinweis: {b.pruef_notiz}</small>}
            {b.geprueft_von_name && <small className="mu"> · {b.status === 'freigegeben' ? 'freigegeben' : 'abgelehnt'} von {b.geprueft_von_name}</small>}
            {u.bearbeiten && b.status === 'eingereicht' && (
              <div className="chips">
                <button className="btn klein pri" onClick={() => void aktion(() => api('POST', `/zusammenarbeit/beitraege/${b.id}/entscheidung`, { freigeben: true }),
                  b.art === 'einkaufspreis' ? 'Freigegeben – Einkaufspreise übernommen' : b.datei_name ? 'Freigegeben – Datei als Dokument abgelegt' : 'Freigegeben')}>
                  ✓ Freigeben{b.art === 'einkaufspreis' ? ' & Preise übernehmen' : ''}</button>
                <button className="btn klein" onClick={() => {
                  const g = prompt('Grund für die Ablehnung (sieht der Absender):');
                  if (g) void aktion(() => api('POST', `/zusammenarbeit/beitraege/${b.id}/entscheidung`, { freigeben: false, notiz: g }), 'Abgelehnt');
                }}>Ablehnen</button>
              </div>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
