import { FormEvent, useCallback, useEffect, useState } from 'react';
import { api, ApiFehler, Firma, FirmaZeile, testbenutzer } from './api';
import { groesse } from './Dateiablage';

/**
 * Zusammenarbeit mit Externen an einem Verkauf oder Projekt:
 *   Lieferanten (Verkauf) bzw. Partner, Agenturen, Lieferanten (Projekt) über das Portal einladen, ihre Beiträge
 *   freigeben oder ablehnen und ihnen schreiben. Beiträge kommen zusätzlich als Aufgabe „Freigabe: …“ in die Aktivitäten.
 */

type Zugriff = {
  id: string; konto_id: string; hinweis: string | null; bis: string | null; erteilt_am: string; erteilt_von_name: string | null;
  name: string; firma: string | null; email: string; rolle: string; konto_status: string; zuletzt_angemeldet: string | null; aktiv: boolean;
  firma_id: string | null; person_id: string | null;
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

export function Externe({ ziel, id, mandantId, mandantKurz, melden, onGeaendert }: {
  ziel: 'verkauf' | 'projekt'; id: string; mandantId: string; mandantKurz: string; melden: (s: string) => void; onGeaendert?: () => void;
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

  async function einladenAbsenden(body: Record<string, unknown>) {
    try {
      const r = await api<Zugriff & { einladung_link: string | null }>('POST', '/zusammenarbeit/zugriffe', { ...zielFeld, ...body });
      setEinladen(false);
      setLink(r.einladung_link ? location.origin + r.einladung_link : null);
      melden(r.einladung_link ? `${r.firma ?? r.name} eingeladen – Link unten weiterleiten` : `${r.firma ?? r.name} eingeladen – sieht den Vorgang beim nächsten Anmelden`);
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
        <p className="feldhinweis">Einladungslink (7 Tage gültig, bitte selbst weiterleiten). Darüber legt die Person ihr Passwort fest und koppelt ihre Authenticator-App; ohne Code aus der App kommt niemand hinein: <input readOnly value={link} onFocus={(e) => e.target.select()} style={{ width: '100%' }} />
          <button className="btn klein" onClick={() => { void navigator.clipboard?.writeText(link); melden('Link kopiert'); }}>Kopieren</button></p>
      )}

      {einladen && <Einladen ziel={ziel} mandantId={mandantId} u={u} onAbbrechen={() => setEinladen(false)} onSenden={einladenAbsenden} melden={melden} />}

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

/**
 * Einladen in drei Wegen: 1. Firma und Person aus dem CRM (Standard), 2. vorhandenes Portal-Konto, 3. neu erfassen.
 * Eingeladene sehen nur diesen Verkauf bzw. dieses Projekt und nur, was wir dort freigeben.
 */
function Einladen({ ziel, mandantId, u, onAbbrechen, onSenden, melden }: {
  ziel: 'verkauf' | 'projekt'; mandantId: string; u: Uebersicht; onAbbrechen: () => void;
  onSenden: (b: Record<string, unknown>) => Promise<void>; melden: (s: string) => void;
}) {
  const [weg, setWeg] = useState<'crm' | 'konto' | 'neu'>('crm');
  const [suche, setSuche] = useState('');
  const [treffer, setTreffer] = useState<FirmaZeile[]>([]);
  const [firma, setFirma] = useState<Firma | null>(null);
  const [person, setPerson] = useState('');
  const rollen = ziel === 'verkauf' ? ['lieferant', 'agentur', 'partner'] : ['partner', 'lieferant', 'agentur', 'fotograf', 'kunde'];
  const freieKonten = u.konten.filter((k) => !u.zugriffe.some((z) => z.konto_id === k.id));
  const schonDa = new Set(u.zugriffe.map((z) => z.person_id).filter(Boolean));

  useEffect(() => {
    if (weg !== 'crm' || suche.trim().length < 2) { setTreffer([]); return; }
    const t = setTimeout(() => api<FirmaZeile[]>('GET', `/firmen?mandant=${mandantId}&suche=${encodeURIComponent(suche)}`)
      .then((l) => setTreffer(l.filter((f) => f.mandant_id === mandantId).slice(0, 12))).catch((e) => melden(e.message)), 250);
    return () => clearTimeout(t);
  }, [suche, weg, mandantId, melden]);

  async function waehlen(f: FirmaZeile) {
    try { setFirma(await api<Firma>('GET', `/firmen/${f.id}`)); setPerson(''); setTreffer([]); setSuche(f.name); } catch (e) { melden((e as Error).message); }
  }

  function absenden(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;
    const basis = { hinweis: f.hinweis, bis: f.bis };
    if (weg === 'crm') {
      if (!person) { melden('Bitte eine Person der Firma wählen.'); return; }
      void onSenden({ ...basis, person_id: person, rolle: f.rolle });
    } else if (weg === 'konto') {
      if (!f.konto_id) { melden('Bitte ein Konto wählen.'); return; }
      void onSenden({ ...basis, konto_id: f.konto_id });
    } else {
      void onSenden({ ...basis, neu: { rolle: f.rolle, name: f.name, firma: f.firma, email: f.email } });
    }
  }

  const personen = (firma?.personen ?? []).filter((p) => !p.ausgeschieden);
  return (
    <form className="raster2" onSubmit={absenden}>
      <div className="breit segmente" role="tablist" aria-label="Wen einladen">
        <button type="button" role="tab" aria-selected={weg === 'crm'} onClick={() => setWeg('crm')}>Aus Firmen &amp; Personen</button>
        {freieKonten.length > 0 && <button type="button" role="tab" aria-selected={weg === 'konto'} onClick={() => setWeg('konto')}>Vorhandenes Portal-Konto</button>}
        <button type="button" role="tab" aria-selected={weg === 'neu'} onClick={() => setWeg('neu')}>Neu erfassen</button>
      </div>

      {weg === 'crm' && <>
        <label className="breit">Firma
          <input value={suche} onChange={(e) => { setSuche(e.target.value); setFirma(null); setPerson(''); }} placeholder="Firmenname oder Ort suchen …" autoComplete="off" />
        </label>
        {treffer.length > 0 && !firma && (
          <ul className="breit verlauf">{treffer.map((f) => (
            <li key={f.id}><button type="button" onClick={() => void waehlen(f)}><b>{f.name}</b><small className="mu">{[f.kategorie, f.ort].filter(Boolean).join(' · ')}</small></button></li>))}</ul>
        )}
        {firma && (
          <fieldset className="breit radios"><legend>Person bei {firma.name}</legend>
            {!personen.length && <p className="leer">Bei dieser Firma sind keine Personen erfasst. Bitte zuerst an der Firma anlegen oder „Neu erfassen“.</p>}
            {personen.map((p) => {
              const nameP = [p.vorname, p.nachname].filter(Boolean).join(' ');
              const grund = !p.email ? 'keine E-Mail hinterlegt' : schonDa.has(p.id) ? 'schon eingeladen' : '';
              return (
                <label key={p.id} className="schalter" title={grund}>
                  <input type="radio" name="person" value={p.id} disabled={!!grund} checked={person === p.id} onChange={() => setPerson(p.id)} />
                  {' '}{nameP}{p.funktion ? ` (${p.funktion})` : ''} <small className="mu">{grund || p.email}</small>
                </label>);
            })}
          </fieldset>
        )}
        <label>Rolle im Portal
          <select name="rolle" defaultValue={rollen[0]}>{rollen.map((r) => <option key={r} value={r}>{ROLLE[r]}</option>)}</select>
        </label>
      </>}

      {weg === 'konto' && (
        <label className="breit">Portal-Konto
          <select name="konto_id" defaultValue="">
            <option value="" disabled>Bitte wählen</option>
            {freieKonten.map((k) => <option key={k.id} value={k.id}>{k.firma ? `${k.firma} – ${k.name}` : k.name} ({ROLLE[k.rolle] ?? k.rolle})</option>)}
          </select>
        </label>
      )}

      {weg === 'neu' && <>
        <label>Rolle<select name="rolle" defaultValue={rollen[0]}>{rollen.map((r) => <option key={r} value={r}>{ROLLE[r]}</option>)}</select></label>
        <label>Firma<input name="firma" maxLength={200} /></label>
        <label>Name *<input name="name" maxLength={200} required /></label>
        <label>E-Mail *<input name="email" type="email" maxLength={200} required /></label>
        <p className="breit mu" style={{ margin: 0 }}>Nur wenn Firma oder Person noch nicht im CRM sind. Besser zuerst Firma und Person anlegen, dann über „Aus Firmen &amp; Personen“ einladen.</p>
      </>}

      <label>Zugriff bis (optional)<input name="bis" type="date" /></label>
      <label className="breit">Was brauchen wir? (sieht der Externe)<textarea name="hinweis" rows={2} maxLength={2000}
        placeholder={ziel === 'verkauf' ? 'z. B. Bitte Einkaufspreise 2027, Spezifikation und aktuelle Analyse' : 'z. B. Standplan und Zeitplan für den Aufbau'} /></label>
      <p className="breit mu" style={{ margin: 0 }}>
        {ziel === 'verkauf'
          ? 'Der Externe sieht nur diesen Verkauf: Titel, Nummer, deinen Hinweis sowie Artikel und Mengen. Keine Verkaufspreise, keinen Kunden, keine Notizen und keine anderen Lieferanten.'
          : 'Der Externe sieht nur dieses Projekt: Name, Zeitraum, Status und deinen Hinweis, dazu nur Beiträge, die ihr freigegeben habt. Keine Kosten, kein Budget, keine Notizen, keine Aktivitäten.'}
      </p>
      <footer className="breit"><button type="button" className="btn" onClick={onAbbrechen}>Abbrechen</button><button className="btn pri">Einladen</button></footer>
    </form>
  );
}
