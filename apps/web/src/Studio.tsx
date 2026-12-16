import { useCallback, useEffect, useState } from 'react';
import {
  api, ApiFehler, ApiSchluessel, EXTERN_ROLLEN, ExternKonto, ExternRolle, ExternStatus, Ich, Lizenz, Mandant, Medienliste, Medium,
  mediumHochladen, mediumUrl, Nutzungslizenz, RECHTE, Rechte, ShopDownload, tag,
} from './api';

const fehlertext = (e: unknown) => (e instanceof ApiFehler ? e.message : 'Aktion fehlgeschlagen');
type Reiter = 'medien' | 'eingang' | 'lizenzen' | 'externe' | 'shop' | 'schnittstelle';
const zeit = (s: string | null) => (s ? new Date(s).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' }) : '–');
const KLASSE: Record<Rechte, string> = { ok: 'ok', warn: 'warn', exp: 'aus', future: '', none: 'aus' };
const Status = ({ r, bis }: { r: Rechte; bis?: string | null }) =>
  <span className={`chip ${KLASSE[r]}`}>{RECHTE[r]}{bis && r !== 'none' ? ` · bis ${tag(bis)}` : ''}</span>;

/**
 * Studio: Fotos und andere Medien mit Nutzungsrechten. Fotos mit Artikelnummer und gültiger Lizenz
 * holt NAV über die Schnittstelle /api/v1 ab (Schlüssel je Mandant im Reiter Schnittstelle).
 */
export function Studio({ ich, mandant, melden }: { ich: Ich; mandant: Mandant; melden: (s: string) => void }) {
  const [reiter, setReiter] = useState<Reiter>('medien');
  const [daten, setDaten] = useState<Medienliste | null>(null);
  const [lizenzen, setLizenzen] = useState<Lizenz[]>([]);
  const [q, setQ] = useState('');
  const [fehler, setFehler] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);

  const laden = useCallback(async () => {
    try {
      const [d, l] = await Promise.all([
        api<Medienliste>('GET', `/medien?mandant=${mandant.id}&q=${encodeURIComponent(q)}`),
        api<Lizenz[]>('GET', `/lizenzen?mandant=${mandant.id}`),
      ]);
      setDaten(d);
      setLizenzen(l);
      setFehler(null);
    } catch (e) { setFehler(fehlertext(e)); }
  }, [mandant.id, q]);
  useEffect(() => { const t = window.setTimeout(() => void laden(), 200); return () => window.clearTimeout(t); }, [laden]);

  async function hochladen(dateien: File[]) {
    let ok = 0;
    const probleme: string[] = [];
    for (const [i, d] of dateien.entries()) {
      setStatus(`Lädt ${i + 1} von ${dateien.length}: ${d.name} …`);
      try { await mediumHochladen(mandant.id, d); ok++; } catch (e) { probleme.push(`${d.name}: ${fehlertext(e)}`); }
    }
    setStatus([`${ok} Datei${ok === 1 ? '' : 'en'} hochgeladen.`, ...probleme].join(' '));
    await laden();
  }

  const alle = daten?.medien ?? [];
  const eingang = alle.filter((m) => m.pruefung !== 'ok');
  const medien = reiter === 'eingang' ? eingang : alle;
  const reiterListe: [Reiter, string, number | null][] = [
    ['medien', 'Medien', alle.length], ['eingang', 'Eingang von Externen', eingang.filter((m) => m.pruefung === 'offen').length],
    ['lizenzen', 'Lizenzen', lizenzen.length], ['externe', 'Externe & Portal', null], ['shop', 'Shop', alle.filter((m) => m.shop).length],
    ...(daten?.rechte.schnittstelle ? [['schnittstelle', 'Schnittstelle (NAV)', null] as [Reiter, string, null]] : []),
  ];

  return (
    <section>
      <div className="kopfzeile">
        <div>
          <h1>Studio</h1>
          <p className="mu">Fotos und Medien von {mandant.kurz} mit Nutzungsrechten. Fotos mit Artikelnummer und gültiger Lizenz gehen über die
            Schnittstelle an NAV.</p>
        </div>
        <input className="suchfeld" type="search" placeholder="Titel, Artikelnummer, Schlagwort …" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      {fehler && <p className="fehler">{fehler}</p>}
      <div className="reiter" role="tablist">
        {reiterListe.map(([k, l, n]) => (
          <button key={k} role="tab" aria-selected={reiter === k} onClick={() => setReiter(k)}>{l}{n != null && <b>{n}</b>}</button>
        ))}
      </div>
      <div className="reiterinhalt">
        {(reiter === 'medien' || reiter === 'eingang') && (<>
          {reiter === 'eingang' && <p className="mu" style={{ marginTop: 0 }}>Uploads von Lieferanten, Fotografen und Agenturen über das Portal. Erst nach
            „Übernehmen“ gehen sie an NAV oder in den Shop.</p>}
          {reiter === 'medien' && daten?.rechte.hochladen && (
            <label className="ablage" style={{ marginBottom: 12 }}
              onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); void hochladen([...e.dataTransfer.files]); }}>
              <input type="file" multiple accept="image/jpeg,image/png,image/webp,application/pdf,video/mp4"
                onChange={(e) => { const f = [...(e.target.files ?? [])]; e.target.value = ''; void hochladen(f); }} />
              <span>Dateien hier ablegen oder klicken</span>
              <small className="mu">JPEG, PNG, WebP, PDF oder MP4, je höchstens 32 MB. Beginnt der Dateiname mit der Artikelnummer
                („10012_Speck.jpg“), wird sie gleich eingetragen.</small>
            </label>
          )}
          {status && <p className="klein" role="status">{status}</p>}
          {!daten ? <p className="leer">Lädt …</p> : !medien.length ? <p className="leer">{reiter === 'eingang' ? 'Keine Uploads von Externen offen.' : 'Noch keine Medien.'}</p>
            : <div className="medien">{medien.map((m) => (
              <MediumKarte key={m.id} m={m} lizenzen={lizenzen.filter((l) => l.mandant_id === m.mandant_id)} ich={ich}
                melden={melden} onGeaendert={laden} />
            ))}</div>}
        </>)}
        {reiter === 'lizenzen' && <Lizenzen mandant={mandant} lizenzen={lizenzen} darf={!!daten?.rechte.hochladen} melden={melden} onGeaendert={laden} />}
        {reiter === 'schnittstelle' && <Schnittstelle mandant={mandant} melden={melden} />}
        {reiter === 'externe' && <Externe mandant={mandant} lizenzen={lizenzen} melden={melden} />}
        {reiter === 'shop' && <Shop mandant={mandant} medien={alle.filter((m) => m.shop)} melden={melden} />}
      </div>
    </section>
  );
}

function Vorschau({ m }: { m: Medium }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!m.mime_typ.startsWith('image/')) return;
    let u: string | null = null;
    mediumUrl(m.id).then((x) => { u = x; setUrl(x); }).catch(() => undefined);
    return () => { if (u) URL.revokeObjectURL(u); };
  }, [m.id, m.mime_typ, m.geaendert_am]);
  return url ? <img src={url} alt={m.titel} /> : <span className="mu">{m.mime_typ === 'application/pdf' ? 'PDF' : m.mime_typ === 'video/mp4' ? 'Video' : '…'}</span>;
}

function MediumKarte({ m, lizenzen, ich, melden, onGeaendert }: {
  m: Medium; lizenzen: Lizenz[]; ich: Ich; melden: (s: string) => void; onGeaendert: () => Promise<void>;
}) {
  const [offen, setOffen] = useState(false);
  const [w, setW] = useState({ titel: m.titel, artikelnummern: m.artikelnummern.join(', '), schlagwoerter: m.schlagwoerter.join(', '), urheber: m.urheber ?? '' });
  const [geteilt, setGeteilt] = useState<string[]>(m.mandanten);
  const [shop, setShop] = useState(m.shop);
  const andere = ich.mandanten.filter((x) => x.id !== m.mandant_id);
  async function tun(fn: () => Promise<unknown>, ok: string) {
    try { await fn(); melden(ok); await onGeaendert(); } catch (e) { melden(fehlertext(e)); }
  }
  const nav = m.mime_typ.startsWith('image/') && m.artikelnummern.length > 0;
  return (
    <article className="medium">
      <div className="bild"><Vorschau m={m} /></div>
      <div className="mtext">
        <b>{m.titel}</b>
        <div className="chips">
          <Status r={m.rechte} bis={m.rechte_bis} />
          {m.artikelnummern.map((a) => <span key={a} className="chip">Art. {a}</span>)}
          {nav && <span className={`chip ${['ok', 'warn'].includes(m.rechte) ? 'ok' : 'aus'}`}>{['ok', 'warn'].includes(m.rechte) ? 'an NAV' : 'für NAV gesperrt'}</span>}
          {m.extern_konto_id && <span className="chip" title="Upload über das Portal">von {m.extern_firma || m.extern_name}</span>}
          {m.pruefung !== 'ok' && <span className={`chip ${m.pruefung === 'offen' ? 'warn' : 'aus'}`}>{m.pruefung === 'offen' ? 'in Prüfung' : 'abgelehnt'}</span>}
          {m.shop && <span className={`chip ${m.pruefung === 'ok' && ['ok', 'warn'].includes(m.rechte) ? 'ok' : 'aus'}`}>im Shop</span>}
          {m.mandanten.length > 0 && <span className="chip">auch {m.mandanten.map((x) => ich.mandanten.find((y) => y.id === x)?.kurz ?? '?').join(', ')}</span>}
        </div>
        {m.bildnachweis && <small className="mu">{m.bildnachweis}</small>}
        {m.pruef_notiz && <small className="mu">Hinweis: {m.pruef_notiz}</small>}
        {m.bearbeiten && m.pruefung === 'offen' && (
          <div className="chips">
            <button className="btn klein pri" onClick={() => tun(() => api('PATCH', `/medien/${m.id}`, { pruefung: 'ok', pruef_notiz: null }), 'Übernommen')}>Übernehmen</button>
            <button className="btn klein" onClick={() => {
              const grund = window.prompt('Grund für die Ablehnung (sieht der Absender im Portal):');
              if (grund != null) void tun(() => api('PATCH', `/medien/${m.id}`, { pruefung: 'abgelehnt', pruef_notiz: grund }), 'Abgelehnt');
            }}>Ablehnen</button>
          </div>
        )}
        {m.bearbeiten && <button className="btn klein" onClick={() => setOffen(!offen)}>{offen ? 'Schließen' : 'Bearbeiten'}</button>}
      </div>
      {offen && (
        <div className="mbearbeiten">
          <div className="felder eng">
            <label>Titel<input value={w.titel} onChange={(e) => setW({ ...w, titel: e.target.value })} /></label>
            <label>Artikelnummern<input value={w.artikelnummern} placeholder="10012, 10013" onChange={(e) => setW({ ...w, artikelnummern: e.target.value })} /></label>
            <label>Schlagwörter<input value={w.schlagwoerter} onChange={(e) => setW({ ...w, schlagwoerter: e.target.value })} /></label>
            <label>Urheber<input value={w.urheber} onChange={(e) => setW({ ...w, urheber: e.target.value })} /></label>
          </div>
          {andere.length > 0 && (
            <div className="chips"><span className="mu klein">Auch für:</span>
              {andere.map((x) => (
                <label key={x.id} className="klein"><input type="checkbox" checked={geteilt.includes(x.id)}
                  onChange={(e) => setGeteilt(e.target.checked ? [...geteilt, x.id] : geteilt.filter((y) => y !== x.id))} /> {x.kurz}</label>
              ))}
            </div>
          )}
          <div className="chips">
            <label className="klein"><input type="checkbox" checked={shop} onChange={(e) => setShop(e.target.checked)} /> Im Shop für Kunden</label>
            <button className="btn klein pri" onClick={() => tun(() => api('PATCH', `/medien/${m.id}`, { ...w, mandanten: geteilt, shop }), 'Gespeichert')}>Speichern</button>
            <select className="klein" value="" onChange={(e) => e.target.value && tun(() => api('POST', `/medien/${m.id}/lizenzen`, { lizenz_id: e.target.value }), 'Lizenz zugeordnet')}>
              <option value="">Lizenz zuordnen …</option>
              {lizenzen.filter((l) => !m.lizenzen.includes(l.id)).map((l) => <option key={l.id} value={l.id}>{l.bezeichnung} ({RECHTE[l.status]})</option>)}
            </select>
            {lizenzen.filter((l) => m.lizenzen.includes(l.id)).map((l) => (
              <button key={l.id} className="chip knopf" title="Zuordnung lösen"
                onClick={() => tun(() => api('DELETE', `/medien/${m.id}/lizenzen/${l.id}`), 'Lizenz gelöst')}>{l.bezeichnung} ✕</button>
            ))}
            <button className="btn klein gefahr" onClick={() => window.confirm(`„${m.titel}“ löschen?`) && tun(() => api('DELETE', `/medien/${m.id}`), 'Gelöscht')}>Löschen</button>
          </div>
        </div>
      )}
    </article>
  );
}

function Lizenzen({ mandant, lizenzen, darf, melden, onGeaendert }: {
  mandant: Mandant; lizenzen: Lizenz[]; darf: boolean; melden: (s: string) => void; onGeaendert: () => Promise<void>;
}) {
  const leer = { bezeichnung: '', rechteinhaber: '', bildnachweis: '', gueltig_von: '', gueltig_bis: '', kanaele: '' };
  const [w, setW] = useState(leer);
  async function anlegen() {
    try {
      await api('POST', '/lizenzen', { ...w, mandant_id: mandant.id, gueltig_von: w.gueltig_von || null, gueltig_bis: w.gueltig_bis || null });
      setW(leer); melden('Lizenz angelegt'); await onGeaendert();
    } catch (e) { melden(fehlertext(e)); }
  }
  return (<>
    {darf && (
      <div className="felder eng">
        <label>Bezeichnung<input value={w.bezeichnung} onChange={(e) => setW({ ...w, bezeichnung: e.target.value })} /></label>
        <label>Rechteinhaber<input value={w.rechteinhaber} onChange={(e) => setW({ ...w, rechteinhaber: e.target.value })} /></label>
        <label>Bildnachweis<input value={w.bildnachweis} placeholder="© Fotograf" onChange={(e) => setW({ ...w, bildnachweis: e.target.value })} /></label>
        <label>Gültig ab<input type="date" value={w.gueltig_von} onChange={(e) => setW({ ...w, gueltig_von: e.target.value })} /></label>
        <label>Gültig bis<input type="date" value={w.gueltig_bis} onChange={(e) => setW({ ...w, gueltig_bis: e.target.value })} /></label>
        <label>Kanäle<input value={w.kanaele} placeholder="Web, Print, Social" onChange={(e) => setW({ ...w, kanaele: e.target.value })} /></label>
        <div><button className="btn pri" disabled={!w.bezeichnung.trim()} onClick={anlegen}>+ Lizenz</button></div>
      </div>
    )}
    {!lizenzen.length ? <p className="leer">Noch keine Lizenzen.</p> : (
      <div className="tabellenrahmen"><table>
        <thead><tr><th>Lizenz</th><th>Rechteinhaber</th><th>Bildnachweis</th><th>Gültig</th><th>Kanäle</th><th className="rechts">Medien</th></tr></thead>
        <tbody>{lizenzen.map((l) => (
          <tr key={l.id}>
            <td><b>{l.bezeichnung}</b><div><Status r={l.status} /></div></td>
            <td>{l.rechteinhaber ?? '–'}</td><td>{l.bildnachweis ?? '–'}</td>
            <td>{l.gueltig_von ? tag(l.gueltig_von) : 'offen'} – {l.gueltig_bis ? tag(l.gueltig_bis) : 'unbefristet'}</td>
            <td>{l.kanaele.join(', ') || '–'}</td><td className="rechts">{l.medien}</td>
          </tr>))}</tbody>
      </table></div>
    )}
  </>);
}

function Schnittstelle({ mandant, melden }: { mandant: Mandant; melden: (s: string) => void }) {
  const [liste, setListe] = useState<ApiSchluessel[]>([]);
  const [neu, setNeu] = useState<ApiSchluessel | null>(null);
  const [bez, setBez] = useState('NAV Artikelbilder');
  const laden = useCallback(async () => {
    try { setListe(await api<ApiSchluessel[]>('GET', `/mandanten/${mandant.id}/api-schluessel`)); } catch (e) { melden(fehlertext(e)); }
  }, [mandant.id, melden]);
  useEffect(() => { void laden(); }, [laden]);
  const basis = `${window.location.origin}/api/v1`;
  return (<>
    <p className="mu" style={{ marginTop: 0 }}>Mit einem API-Schlüssel ruft NAV die Fotos von {mandant.kurz} ab: nur Bilder mit Artikelnummer und gültiger
      Lizenz, auch solche, die ein anderer Mandant für {mandant.kurz} freigegeben hat. Den Schlüssel sieht man nur einmal beim Anlegen.</p>
    <div className="chips">
      <input value={bez} onChange={(e) => setBez(e.target.value)} aria-label="Bezeichnung des Schlüssels" />
      <button className="btn pri" disabled={!bez.trim()} onClick={async () => {
        try { setNeu(await api<ApiSchluessel>('POST', `/mandanten/${mandant.id}/api-schluessel`, { bezeichnung: bez })); await laden(); } catch (e) { melden(fehlertext(e)); }
      }}>+ API-Schlüssel</button>
    </div>
    {neu?.schluessel && (
      <div className="karte">
        <b>Neuer Schlüssel „{neu.bezeichnung}“. Jetzt kopieren, er wird nicht wieder angezeigt:</b>
        <pre className="code">{neu.schluessel}</pre>
        <button className="btn klein" onClick={() => { void navigator.clipboard?.writeText(neu.schluessel!); melden('Kopiert'); }}>Kopieren</button>
      </div>
    )}
    <div className="tabellenrahmen" style={{ marginTop: 12 }}><table>
      <thead><tr><th>Bezeichnung</th><th>Schlüssel</th><th>Angelegt</th><th>Zuletzt benutzt</th><th className="rechts">Aufrufe</th><th></th></tr></thead>
      <tbody>{liste.map((s) => (
        <tr key={s.id} className={s.widerrufen_am ? 'mu' : ''}>
          <td>{s.bezeichnung}</td><td><code>{s.anfang}…</code></td><td>{zeit(s.erstellt_am)} {s.erstellt_von_name}</td>
          <td>{zeit(s.zuletzt_am)}</td><td className="rechts">{s.aufrufe}</td>
          <td>{s.widerrufen_am ? `widerrufen ${zeit(s.widerrufen_am)}`
            : <button className="btn klein gefahr" onClick={async () => {
              if (!window.confirm(`Schlüssel „${s.bezeichnung}“ widerrufen? NAV kann damit sofort nicht mehr abrufen.`)) return;
              try { await api('POST', `/mandanten/${mandant.id}/api-schluessel/${s.id}/widerrufen`); melden('Widerrufen'); await laden(); } catch (e) { melden(fehlertext(e)); }
            }}>Widerrufen</button>}</td>
        </tr>))}</tbody>
    </table></div>
    <h2 className="kh">Abruf aus NAV</h2>
    <pre className="code">{`Authorization: Bearer upl_…   (oder Kopf X-API-Key: upl_…)

GET ${basis}/fotos                         alle verwendbaren Fotos (JSON)
GET ${basis}/fotos?geaendert_seit=…        nur Änderungen seit dem letzten Abgleich, inkl. „geloescht“
GET ${basis}/fotos?artikel=10012           Fotos zu einer Artikelnummer
GET ${basis}/fotos/{id}/datei              Bilddatei (410, wenn die Rechte abgelaufen sind)
GET ${basis}/artikel/10012/foto            neuestes Foto zum Artikel direkt als Datei`}</pre>
  </>);
}

const STATUS_TEXT: Record<ExternStatus, [string, string]> = {
  beantragt: ['beantragt', 'warn'], freigegeben: ['freigegeben', 'ok'], gesperrt: ['gesperrt', 'aus'], abgelehnt: ['abgelehnt', 'aus'],
};

/** Externe Konten: Registrierungen aus dem Portal freigeben, Konten anlegen und einladen, sperren. */
function Externe({ mandant, lizenzen, melden }: { mandant: Mandant; lizenzen: Lizenz[]; melden: (s: string) => void }) {
  const [konten, setKonten] = useState<ExternKonto[] | null>(null);
  const [link, setLink] = useState<{ name: string; url: string } | null>(null);
  const leer = { rolle: 'fotograf' as ExternRolle, name: '', firma: '', email: '', lizenz_id: '' };
  const [w, setW] = useState(leer);
  const laden = useCallback(async () => {
    try { setKonten(await api<ExternKonto[]>('GET', `/extern/konten?mandant=${mandant.id}`)); } catch (e) { melden(fehlertext(e)); }
  }, [mandant.id, melden]);
  useEffect(() => { void laden(); }, [laden]);
  const portal = `${window.location.origin}/portal/${mandant.kurz.toLowerCase()}`;
  async function tun(fn: () => Promise<ExternKonto | unknown>, ok: string) {
    try {
      const k = await fn() as ExternKonto | null;
      if (k && typeof k === 'object' && 'einladung_link' in k && k.einladung_link) setLink({ name: k.name, url: window.location.origin + k.einladung_link });
      melden(ok); await laden();
    } catch (e) { melden(fehlertext(e)); }
  }
  return (<>
    <p className="mu" style={{ marginTop: 0 }}>Lieferanten, Fotografen und Agenturen laden über das Portal Medien mit Schlagwörtern hoch; Kunden laden im Shop
      die freigegebenen Medien herunter. Registrierungen erscheinen hier als „beantragt“, bis jemand sie freigibt.</p>
    <div className="karte">
      <b>Portal von {mandant.kurz}:</b> <a href={portal} target="_blank" rel="noreferrer">{portal}</a>{' '}
      <button className="btn klein" onClick={() => { void navigator.clipboard?.writeText(portal); melden('Kopiert'); }}>Kopieren</button>
    </div>
    {link && (
      <div className="karte">
        <b>Einladungslink für {link.name} (7 Tage gültig, nur einmal benutzbar). Jetzt kopieren und selbst verschicken:</b>
        <pre className="code">{link.url}</pre>
        <button className="btn klein" onClick={() => { void navigator.clipboard?.writeText(link.url); melden('Kopiert'); }}>Kopieren</button>
      </div>
    )}
    <h2 className="kh">Konto selbst anlegen</h2>
    <div className="felder eng">
      <label>Rolle<select value={w.rolle} onChange={(e) => setW({ ...w, rolle: e.target.value as ExternRolle })}>
        {Object.entries(EXTERN_ROLLEN).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
      <label>Name<input value={w.name} onChange={(e) => setW({ ...w, name: e.target.value })} /></label>
      <label>Firma<input value={w.firma} onChange={(e) => setW({ ...w, firma: e.target.value })} /></label>
      <label>E-Mail<input type="email" value={w.email} onChange={(e) => setW({ ...w, email: e.target.value })} /></label>
      {w.rolle !== 'kunde' && <label>Lizenz für Uploads<select value={w.lizenz_id} onChange={(e) => setW({ ...w, lizenz_id: e.target.value })}>
        <option value="">keine</option>{lizenzen.map((l) => <option key={l.id} value={l.id}>{l.bezeichnung}</option>)}</select></label>}
      <div><button className="btn pri" disabled={!w.name.trim() || !w.email.trim()} onClick={() => tun(async () => {
        const k = await api<ExternKonto>('POST', '/extern/konten', { ...w, mandant_id: mandant.id, lizenz_id: w.rolle === 'kunde' ? null : w.lizenz_id || null });
        setW(leer); return k;
      }, 'Konto angelegt')}>+ Anlegen und einladen</button></div>
    </div>
    {!konten ? <p className="leer">Lädt …</p> : !konten.length ? <p className="leer">Noch keine externen Konten.</p> : (
      <div className="tabellenrahmen" style={{ marginTop: 12 }}><table>
        <thead><tr><th>Name</th><th>Rolle</th><th>Status</th><th>Lizenz für Uploads</th><th className="rechts">Uploads</th><th className="rechts">Downloads</th><th>Zuletzt</th><th></th></tr></thead>
        <tbody>{konten.map((k) => (
          <tr key={k.id}>
            <td><b>{k.name}</b>{k.firma && <> · {k.firma}</>}<div className="mu klein">{k.email}{k.telefon && ` · ${k.telefon}`}</div>
              {k.nachricht && <div className="klein">„{k.nachricht}“</div>}</td>
            <td>{EXTERN_ROLLEN[k.rolle]}<div className="mu klein">{k.herkunft === 'portal' ? 'Registrierung' : 'intern angelegt'}</div></td>
            <td><span className={`chip ${STATUS_TEXT[k.status][1]}`}>{STATUS_TEXT[k.status][0]}</span>
              {k.freigegeben_von_name && <div className="mu klein">von {k.freigegeben_von_name}</div>}</td>
            <td>{k.rolle === 'kunde' ? '–' : k.bearbeiten ? (
              <select className="klein" value={k.lizenz_id ?? ''} onChange={(e) => tun(() => api('PATCH', `/extern/konten/${k.id}`, { lizenz_id: e.target.value || null }), 'Gespeichert')}>
                <option value="">keine</option>{lizenzen.map((l) => <option key={l.id} value={l.id}>{l.bezeichnung}</option>)}</select>) : k.lizenz ?? '–'}</td>
            <td className="rechts">{k.uploads}{k.offen > 0 && <span className="chip warn">{k.offen} offen</span>}</td>
            <td className="rechts">{k.downloads}</td>
            <td>{zeit(k.zuletzt_angemeldet)}</td>
            <td>{k.bearbeiten && <div className="chips" style={{ marginTop: 0 }}>
              {k.status !== 'freigegeben' && <button className="btn klein pri" onClick={() => tun(() => api('PATCH', `/extern/konten/${k.id}`, { status: 'freigegeben' }), 'Freigegeben')}>Freigeben</button>}
              {k.status === 'beantragt' && <button className="btn klein" onClick={() => tun(() => api('PATCH', `/extern/konten/${k.id}`, { status: 'abgelehnt' }), 'Abgelehnt')}>Ablehnen</button>}
              {k.status === 'freigegeben' && <button className="btn klein" onClick={() => tun(() => api('POST', `/extern/konten/${k.id}/einladung`), 'Neuer Link')}>Einladungslink</button>}
              {k.status === 'freigegeben' && <button className="btn klein gefahr" onClick={() => tun(() => api('PATCH', `/extern/konten/${k.id}`, { status: 'gesperrt' }), 'Gesperrt')}>Sperren</button>}
            </div>}</td>
          </tr>))}</tbody>
      </table></div>
    )}
  </>);
}

/** Shop: unsere Nutzungslizenz (Fassungen) und wer was mit welcher Lizenz heruntergeladen hat. */
function Shop({ mandant, medien, melden }: { mandant: Mandant; medien: Medium[]; melden: (s: string) => void }) {
  const [nl, setNl] = useState<{ aktuell: Nutzungslizenz | null; fassungen: Nutzungslizenz[]; bearbeiten: boolean } | null>(null);
  const [dl, setDl] = useState<ShopDownload[]>([]);
  const [entwurf, setEntwurf] = useState<{ titel: string; text: string } | null>(null);
  const laden = useCallback(async () => {
    try {
      const [a, b] = await Promise.all([
        api<{ aktuell: Nutzungslizenz | null; fassungen: Nutzungslizenz[]; bearbeiten: boolean }>('GET', `/extern/nutzungslizenz?mandant=${mandant.id}`),
        api<ShopDownload[]>('GET', `/extern/downloads?mandant=${mandant.id}`),
      ]);
      setNl(a); setDl(b);
    } catch (e) { melden(fehlertext(e)); }
  }, [mandant.id, melden]);
  useEffect(() => { void laden(); }, [laden]);
  const sichtbar = medien.filter((m) => m.pruefung === 'ok' && ['ok', 'warn'].includes(m.rechte)).length;
  return (<>
    <p className="mu" style={{ marginTop: 0 }}>Im Shop sehen freigegebene Kunden alle Medien mit dem Haken „Im Shop für Kunden“, die geprüft sind und eine gültige Lizenz
      haben ({sichtbar} von {medien.length}). Vor jedem Download bestätigen sie unsere Nutzungslizenz und die Bedingungen der Medienlizenz.</p>
    <h2 className="kh">Nutzungslizenz {nl?.aktuell ? `(Fassung ${nl.aktuell.version})` : ''}</h2>
    {!nl ? <p className="leer">Lädt …</p> : entwurf ? (
      <div className="karte">
        <label>Titel<input value={entwurf.titel} onChange={(e) => setEntwurf({ ...entwurf, titel: e.target.value })} /></label>
        <label>Text<textarea rows={10} value={entwurf.text} onChange={(e) => setEntwurf({ ...entwurf, text: e.target.value })} /></label>
        <p className="mu klein">Speichern legt eine neue Fassung an. Kunden müssen danach vor dem nächsten Download neu bestätigen.</p>
        <div className="chips">
          <button className="btn pri" disabled={!entwurf.titel.trim() || !entwurf.text.trim()} onClick={async () => {
            try { await api('POST', '/extern/nutzungslizenz', { mandant_id: mandant.id, ...entwurf }); setEntwurf(null); melden('Neue Fassung gespeichert'); await laden(); }
            catch (e) { melden(fehlertext(e)); }
          }}>Neue Fassung speichern</button>
          <button className="btn" onClick={() => setEntwurf(null)}>Abbrechen</button>
        </div>
      </div>
    ) : (
      <div className="karte">
        {nl.aktuell ? <><b>{nl.aktuell.titel}</b><pre className="code" style={{ whiteSpace: 'pre-wrap' }}>{nl.aktuell.text}</pre>
          <small className="mu">Seit {zeit(nl.aktuell.erstellt_am)} {nl.aktuell.erstellt_von_name ?? ''} · {nl.aktuell.bestaetigungen} Bestätigungen</small></>
          : <p className="fehler">Noch keine Nutzungslizenz – ohne sie kann im Shop niemand herunterladen.</p>}
        {nl.bearbeiten && <div><button className="btn klein" onClick={() => setEntwurf({ titel: nl.aktuell?.titel ?? `Nutzungslizenz Medien-Shop ${mandant.kurz}`, text: nl.aktuell?.text ?? '' })}>
          {nl.aktuell ? 'Ändern (neue Fassung)' : 'Anlegen'}</button></div>}
      </div>
    )}
    <h2 className="kh">Downloads</h2>
    {!dl.length ? <p className="leer">Noch keine Downloads.</p> : (
      <div className="tabellenrahmen"><table>
        <thead><tr><th>Bestätigt</th><th>Kunde</th><th>Medium</th><th>Lizenz</th><th>Zweck</th><th className="rechts">Downloads</th></tr></thead>
        <tbody>{dl.map((d) => (
          <tr key={d.id}>
            <td>{zeit(d.bestaetigt_am)}</td>
            <td>{d.konto_name}{d.konto_firma && ` · ${d.konto_firma}`}<div className="mu klein">{d.konto_email}</div></td>
            <td>{d.medium_titel}</td>
            <td>Nutzungslizenz F. {d.nutzungslizenz_version}<div className="mu klein">{d.medienlizenzen.map((l) => l.bezeichnung).join(', ') || '–'}</div></td>
            <td>{d.zweck ?? '–'}</td><td className="rechts">{d.downloads}</td>
          </tr>))}</tbody>
      </table></div>
    )}
  </>);
}
