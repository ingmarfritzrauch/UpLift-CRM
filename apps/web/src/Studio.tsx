import { Fragment, useCallback, useEffect, useState } from 'react';
import { Reiterleiste, useReiterSortierer } from './Reiter';
import {
  api, ApiFehler, EXTERN_ROLLEN, Ich, Lizenz, Mandant, Medienliste, Medium,
  anzeigbar, API_GRENZE, mediumHochladen, mediumUrl, PixxioDaten, Projekt, RECHTE, Rechte, STUDIO_ENDUNGEN, tag,
} from './api';
import { groesse } from './Dateiablage';

const fehlertext = (e: unknown) => (e instanceof ApiFehler ? e.message : 'Aktion fehlgeschlagen');
type Reiter = 'medien' | 'eingang' | 'lizenzen';
const zeit = (s: string | null) => (s ? new Date(s).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' }) : '–');
const KLASSE: Record<Rechte, string> = { ok: 'ok', warn: 'warn', exp: 'aus', future: '', none: 'aus' };
const Status = ({ r, bis }: { r: Rechte; bis?: string | null }) =>
  <span className={`chip ${KLASSE[r]}`}>{RECHTE[r]}{bis && r !== 'none' ? ` · bis ${tag(bis)}` : ''}</span>;

/**
 * Studio: Fotos und andere Medien mit Nutzungsrechten. Fotos mit Artikelnummer und gültiger Lizenz
 * holt NAV über die Schnittstelle /api/v1 ab. Shop, Portal und Schnittstelle verwalten die Einstellungen.
 */
export function Studio({ ich, mandant, melden, onEinstellungen }: {
  ich: Ich; mandant: Mandant; melden: (s: string) => void; onEinstellungen: () => void;
}) {
  const reiterSortiert = useReiterSortierer('studio');
  const [reiter, setReiter] = useState<Reiter>(reiterSortiert(['medien', 'eingang', 'lizenzen'].map((k) => [k] as [Reiter]))[0][0]);
  const [daten, setDaten] = useState<Medienliste | null>(null);
  const [lizenzen, setLizenzen] = useState<Lizenz[]>([]);
  const [q, setQ] = useState('');
  // '' alle, 'ohne' ohne Projekt, sonst Projekt-ID
  const [projekt, setProjekt] = useState('');
  const [projekte, setProjekte] = useState<Projekt[]>([]);
  const [fehler, setFehler] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);

  const laden = useCallback(async () => {
    try {
      const [d, l, p] = await Promise.all([
        api<Medienliste>('GET', `/medien?mandant=${mandant.id}&q=${encodeURIComponent(q)}&projekt=${encodeURIComponent(projekt)}`),
        api<Lizenz[]>('GET', `/lizenzen?mandant=${mandant.id}`),
        api<Projekt[]>('GET', `/projekte?mandant=${mandant.id}`).catch(() => [] as Projekt[]),
      ]);
      setDaten(d);
      setLizenzen(l);
      setProjekte(p);
      setFehler(null);
    } catch (e) { setFehler(fehlertext(e)); }
  }, [mandant.id, q, projekt]);
  useEffect(() => { const t = window.setTimeout(() => void laden(), 200); return () => window.clearTimeout(t); }, [laden]);

  async function hochladen(dateien: File[]) {
    let ok = 0;
    const probleme: string[] = [];
    for (const [i, d] of dateien.entries()) {
      const text = `Lädt ${i + 1} von ${dateien.length}: ${d.name} (${groesse(d.size)})`;
      setStatus(`${text} …`);
      try {
        const m = await mediumHochladen(mandant.id, d, (a) => setStatus(`${text} … ${Math.round(a * 100)} %`));
        // Ist ein Projekt gewählt, wird das neue Medium gleich mit ihm verbunden.
        if (projekt && projekt !== 'ohne') await api('PATCH', `/medien/${m.id}`, { projekt_id: projekt });
        ok++;
      } catch (e) { probleme.push(`${d.name}: ${fehlertext(e)}`); }
    }
    setStatus([`${ok} Datei${ok === 1 ? '' : 'en'} hochgeladen.`, ...probleme].join(' '));
    await laden();
  }

  const alle = daten?.medien ?? [];
  const eingang = alle.filter((m) => m.pruefung !== 'ok');
  const medien = reiter === 'eingang' ? eingang : alle;
  const reiterListe = reiterSortiert([
    ['medien', 'Medien', alle.length], ['eingang', 'Eingang von Externen', eingang.filter((m) => m.pruefung === 'offen').length],
    ['lizenzen', 'Lizenzen', lizenzen.length],
  ] as [Reiter, string, number | null][]);

  return (
    <section>
      <div className="kopfzeile">
        <div>
          <h1>Studio</h1>
          <p className="mu">Fotos und Medien von {mandant.kurz} mit Nutzungsrechten. Fotos mit Artikelnummer und gültiger Lizenz gehen über die
            Schnittstelle an NAV. Medien-Shop, Portal für Externe und Schnittstelle verwalten Sie unter{' '}
            <button className="link" onClick={onEinstellungen}>Einstellungen</button>.</p>
        </div>
        <div className="chips">
          <input className="suchfeld" type="search" placeholder="Titel, Artikelnummer, Schlagwort …" value={q} onChange={(e) => setQ(e.target.value)} />
          <select aria-label="Projekt" value={projekt} onChange={(e) => setProjekt(e.target.value)}>
            <option value="">Alle Projekte</option>
            <option value="ohne">Ohne Projekt</option>
            {projekte.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </div>
      </div>
      {fehler && <p className="fehler">{fehler}</p>}
      <Reiterleiste ansicht="studio" aktiv={reiter} onWahl={(k) => setReiter(k as Reiter)}
        reiter={reiterListe.map(([k, l, n]) => ({ key: k, inhalt: <>{l}{n != null && <b>{n}</b>}</> }))} />
      <div className="reiterinhalt">
        {(reiter === 'medien' || reiter === 'eingang') && (<>
          {reiter === 'eingang' && <p className="mu" style={{ marginTop: 0 }}>Uploads von Lieferanten, Fotografen und Agenturen über das Portal. Erst nach
            „Übernehmen“ gehen sie an NAV oder in den Shop.</p>}
          {reiter === 'medien' && daten?.rechte.hochladen && (
            <label className="ablage" style={{ marginBottom: 12 }}
              onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); void hochladen([...e.dataTransfer.files]); }}>
              <input type="file" multiple accept={STUDIO_ENDUNGEN}
                onChange={(e) => { const f = [...(e.target.files ?? [])]; e.target.value = ''; void hochladen(f); }} />
              <span>Dateien hier ablegen oder klicken</span>
              <small className="mu">Bilder (JPG, PNG, WebP, GIF, TIF, HEIC, PSD), Grafik (AI, EPS, INDD), PDF, DOCX, Videos (MP4, MOV, M4V, MKV, AVI, WebM)
                und MP3, auch Filme mit mehreren GB. An NAV gehen Dateien bis 25 MB. Beginnt der Dateiname mit der Artikelnummer
                („10012_Speck.jpg“), wird sie gleich eingetragen.</small>
            </label>
          )}
          {status && <p className="klein" role="status">{status}</p>}
          {!daten ? <p className="leer">Lädt …</p> : !medien.length ? <p className="leer">{reiter === 'eingang' ? 'Keine Uploads von Externen offen.' : 'Noch keine Medien.'}</p>
            : <div className="medien">{medien.map((m) => (
              <MediumKarte key={m.id} m={m} lizenzen={lizenzen.filter((l) => l.mandant_id === m.mandant_id)} ich={ich}
                projekte={projekte.filter((p) => p.mandant_id === m.mandant_id)}
                melden={melden} onGeaendert={laden} />
            ))}</div>}
        </>)}
        {reiter === 'lizenzen' && <Lizenzen mandant={mandant} lizenzen={lizenzen} darf={!!daten?.rechte.hochladen} melden={melden} onGeaendert={laden} />}
      </div>
    </section>
  );
}

function Vorschau({ m }: { m: Medium }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!anzeigbar(m)) return;
    let u: string | null = null;
    mediumUrl(m.id).then((x) => { u = x; setUrl(x); }).catch(() => undefined);
    return () => { if (u) URL.revokeObjectURL(u); };
  }, [m]);
  const art = (m.datei_name.match(/\.([A-Za-z0-9]{1,6})$/)?.[1] ?? m.mime_typ.split('/')[1] ?? 'Datei').toUpperCase();
  return url ? <img src={url} alt={m.titel} /> : <span className="mu">{art} · {groesse(m.groesse)}</span>;
}

function MediumKarte({ m, lizenzen, ich, projekte, melden, onGeaendert }: {
  m: Medium; lizenzen: Lizenz[]; ich: Ich; projekte: Projekt[]; melden: (s: string) => void; onGeaendert: () => Promise<void>;
}) {
  const [offen, setOffen] = useState(false);
  const [w, setW] = useState({ titel: m.titel, artikelnummern: m.artikelnummern.join(', '), schlagwoerter: m.schlagwoerter.join(', '), urheber: m.urheber ?? '' });
  const [geteilt, setGeteilt] = useState<string[]>(m.mandanten);
  const [shop, setShop] = useState(m.shop);
  const [projektId, setProjektId] = useState(m.projekt_id ?? '');
  const andere = ich.mandanten.filter((x) => x.id !== m.mandant_id);
  async function tun(fn: () => Promise<unknown>, ok: string) {
    try { await fn(); melden(ok); await onGeaendert(); } catch (e) { melden(fehlertext(e)); }
  }
  const nav = m.artikelnummern.length > 0;
  const zuGross = m.groesse > API_GRENZE;
  return (
    <article className="medium">
      <div className="bild"><Vorschau m={m} /></div>
      <div className="mtext">
        <b>{m.titel}</b>
        <div className="chips">
          <Status r={m.rechte} bis={m.rechte_bis} />
          {m.artikelnummern.map((a) => <span key={a} className="chip">Art. {a}</span>)}
          {nav && (zuGross ? <span className="chip" title="Die Schnittstelle liefert Dateien bis 25 MB">nicht an NAV (über 25 MB)</span>
            : <span className={`chip ${['ok', 'warn'].includes(m.rechte) ? 'ok' : 'aus'}`}>{['ok', 'warn'].includes(m.rechte) ? 'an NAV' : 'für NAV gesperrt'}</span>)}
          {m.extern_konto_id && <span className="chip" title="Upload über das Portal">von {m.extern_firma || m.extern_name}</span>}
          {m.pruefung !== 'ok' && <span className={`chip ${m.pruefung === 'offen' ? 'warn' : 'aus'}`}>{m.pruefung === 'offen' ? 'in Prüfung' : 'abgelehnt'}</span>}
          {m.shop && <span className={`chip ${m.pruefung === 'ok' && ['ok', 'warn'].includes(m.rechte) ? 'ok' : 'aus'}`}>im Shop</span>}
          {m.projekt_id && <span className="chip" title="Erscheint im Projekt unter Aktivitäten">Projekt: {m.projekt ?? '…'}</span>}
          {m.mandanten.length > 0 && <span className="chip">auch {m.mandanten.map((x) => ich.mandanten.find((y) => y.id === x)?.kurz ?? '?').join(', ')}</span>}
        </div>
        {m.bildnachweis && <small className="mu">{m.bildnachweis}</small>}
        {m.pixxio_daten && <PixxioAngaben d={m.pixxio_daten} />}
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
            <label>Projekt<select value={projektId} onChange={(e) => setProjektId(e.target.value)}>
              <option value="">– kein Projekt –</option>
              {m.projekt_id && !projekte.some((p) => p.id === m.projekt_id) && <option value={m.projekt_id}>{m.projekt ?? 'Projekt'}</option>}
              {projekte.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select></label>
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
            <button className="btn klein pri" onClick={() => tun(() => api('PATCH', `/medien/${m.id}`, { ...w, mandanten: geteilt, shop, projekt_id: projektId || null }), 'Gespeichert')}>Speichern</button>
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
            <td><b>{l.bezeichnung}</b><div><Status r={l.status} /></div>
              {l.datei_name && <a className="klein" href={`/api/lizenzen/${l.id}/datei`} target="_blank" rel="noreferrer">📄 {l.datei_name}</a>}</td>
            <td>{l.rechteinhaber ?? '–'}</td><td>{l.bildnachweis ?? '–'}</td>
            <td>{l.gueltig_von ? tag(l.gueltig_von) : 'offen'} – {l.gueltig_bis ? tag(l.gueltig_bis) : 'unbefristet'}</td>
            <td>{l.kanaele.join(', ') || '–'}</td><td className="rechts">{l.medien}</td>
          </tr>))}</tbody>
      </table></div>
    )}
  </>);
}

/** Angaben aus pixx.io, die keine eigene Spalte haben (aufklappbar, damit die Karte kurz bleibt). */
function PixxioAngaben({ d }: { d: PixxioDaten }) {
  const zeilen: [string, string][] = [
    ...(d.ordner ? [['Ordner', d.ordner] as [string, string]] : []),
    ...(d.kollektionen?.length ? [['Kollektionen', d.kollektionen.join(', ')] as [string, string]] : []),
    ...Object.entries(d.felder ?? {}).filter(([k]) => k !== 'Artikelnummer'),
    ...(d.ort?.address ? [['Ort', d.ort.address] as [string, string]] : []),
    ...(d.bewertung ? [['Bewertung', '★'.repeat(d.bewertung)] as [string, string]] : []),
    ...(d.model_releases?.length ? [['Model-Releases', d.model_releases.map((r) => r.name + (r.bis ? ` (bis ${r.bis.slice(0, 10)})` : '')).join(', ')] as [string, string]] : []),
  ];
  if (!zeilen.length) return null;
  return (
    <details className="klein"><summary className="mu">Aus pixx.io ({zeilen.length})</summary>
      <dl className="mu" style={{ margin: '4px 0', display: 'grid', gridTemplateColumns: 'auto 1fr', gap: '2px 8px' }}>
        {zeilen.map(([k, v]) => <Fragment key={k}><dt>{k}</dt><dd style={{ margin: 0 }}>{v}</dd></Fragment>)}
      </dl>
    </details>
  );
}
