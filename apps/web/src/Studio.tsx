import { useCallback, useEffect, useState } from 'react';
import {
  api, ApiFehler, ApiSchluessel, Ich, Lizenz, Mandant, Medienliste, Medium, mediumHochladen, mediumUrl, RECHTE, Rechte, tag,
} from './api';

const fehlertext = (e: unknown) => (e instanceof ApiFehler ? e.message : 'Aktion fehlgeschlagen');
type Reiter = 'medien' | 'lizenzen' | 'schnittstelle';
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

  const medien = daten?.medien ?? [];
  const reiterListe: [Reiter, string, number | null][] = [
    ['medien', 'Medien', medien.length], ['lizenzen', 'Lizenzen', lizenzen.length],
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
        {reiter === 'medien' && (<>
          {daten?.rechte.hochladen && (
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
          {!daten ? <p className="leer">Lädt …</p> : !medien.length ? <p className="leer">Noch keine Medien.</p>
            : <div className="medien">{medien.map((m) => (
              <MediumKarte key={m.id} m={m} lizenzen={lizenzen.filter((l) => l.mandant_id === m.mandant_id)} ich={ich}
                melden={melden} onGeaendert={laden} />
            ))}</div>}
        </>)}
        {reiter === 'lizenzen' && <Lizenzen mandant={mandant} lizenzen={lizenzen} darf={!!daten?.rechte.hochladen} melden={melden} onGeaendert={laden} />}
        {reiter === 'schnittstelle' && <Schnittstelle mandant={mandant} melden={melden} />}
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
          {m.mandanten.length > 0 && <span className="chip">auch {m.mandanten.map((x) => ich.mandanten.find((y) => y.id === x)?.kurz ?? '?').join(', ')}</span>}
        </div>
        {m.bildnachweis && <small className="mu">{m.bildnachweis}</small>}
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
            <button className="btn klein pri" onClick={() => tun(() => api('PATCH', `/medien/${m.id}`, { ...w, mandanten: geteilt }), 'Gespeichert')}>Speichern</button>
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
