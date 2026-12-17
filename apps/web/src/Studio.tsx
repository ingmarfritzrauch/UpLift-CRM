import { useCallback, useEffect, useState } from 'react';
import { Reiterleiste, useReiterSortierer } from './Reiter';
import {
  api, ApiFehler, EXTERN_ROLLEN, Ich, Lizenz, Mandant, Medienliste, Medium,
  anzeigbar, API_GRENZE, mediumHochladen, mediumUrl, Projekt, RECHTE, Rechte, RechteHinweis, RechteUebertragung, STUDIO_ENDUNGEN, tag,
} from './api';
import { groesse } from './Dateiablage';

const fehlertext = (e: unknown) => (e instanceof ApiFehler ? e.message : 'Aktion fehlgeschlagen');
type Reiter = 'medien' | 'eingang' | 'lizenzen' | 'mandanten' | 'hinweise';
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
  const [rechte, setRechte] = useState<{ abgegeben: RechteUebertragung[]; erhalten: RechteUebertragung[] }>({ abgegeben: [], erhalten: [] });
  const [hinweise, setHinweise] = useState<RechteHinweis[]>([]);
  const [auswahl, setAuswahl] = useState<string[]>([]);
  const [uebertragen, setUebertragen] = useState(false);

  const laden = useCallback(async () => {
    try {
      const [d, l, p, r, h] = await Promise.all([
        api<Medienliste>('GET', `/medien?mandant=${mandant.id}&q=${encodeURIComponent(q)}&projekt=${encodeURIComponent(projekt)}`),
        api<Lizenz[]>('GET', `/lizenzen?mandant=${mandant.id}`),
        api<Projekt[]>('GET', `/projekte?mandant=${mandant.id}`).catch(() => [] as Projekt[]),
        api<{ abgegeben: RechteUebertragung[]; erhalten: RechteUebertragung[] }>('GET', `/rechte-uebertragungen?mandant=${mandant.id}`),
        api<RechteHinweis[]>('GET', `/rechte-hinweise?mandant=${mandant.id}`),
      ]);
      setDaten(d);
      setLizenzen(l);
      setProjekte(p);
      // Übertragungen, deren Medien alle gelöscht sind, zeigen wir nicht mehr.
      setRechte({ abgegeben: r.abgegeben.filter((u) => u.medien.length), erhalten: r.erhalten.filter((u) => u.medien.length) });
      setHinweise(h);
      setAuswahl((a) => a.filter((id) => d.medien.some((m) => m.id === id)));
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
  const offeneHinweise = hinweise.filter((h) => !h.kunden_informiert_am);
  const eigene = (m: Medium) => m.mandant_id === mandant.id && m.bearbeiten;
  const reiterListe = reiterSortiert([
    ['medien', 'Medien', alle.length], ['eingang', 'Eingang von Externen', eingang.filter((m) => m.pruefung === 'offen').length],
    ['lizenzen', 'Lizenzen', lizenzen.length],
    ['mandanten', 'Rechte an Mandanten', rechte.abgegeben.filter((u) => u.aktiv > 0).length + rechte.erhalten.filter((u) => u.aktiv > 0).length],
    ['hinweise', 'Hinweise', offeneHinweise.length],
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
      {offeneHinweise.length > 0 && reiter !== 'hinweise' && (
        <p className="hinweis-band" role="alert">
          <b>Bildrechte entzogen:</b> {[...new Set(offeneHinweise.map((h) => h.mandant_kurz))].join(', ')} hat {mandant.kurz} Rechte an{' '}
          {((n) => `${n} Medi${n === 1 ? 'um' : 'en'}`)(offeneHinweise.reduce((n, h) => n + h.medien.length, 0))} entzogen. Bitte informieren Sie Ihre Kunden.{' '}
          <button className="link" onClick={() => setReiter('hinweise')}>Zu den Hinweisen</button>
        </p>
      )}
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
          {reiter === 'medien' && auswahl.length > 0 && (
            <div className="auswahlleiste">
              <b>{auswahl.length} ausgewählt</b>
              <button className="btn klein pri" onClick={() => setUebertragen(true)}>Rechte an Mandanten übertragen …</button>
              <button className="btn klein" onClick={() => setAuswahl([])}>Auswahl aufheben</button>
            </div>
          )}
          {uebertragen && (
            <Uebertragen mandant={mandant} medien={alle.filter((m) => auswahl.includes(m.id))} melden={melden}
              onFertig={async (ok) => { setUebertragen(false); if (ok) { setAuswahl([]); setReiter('mandanten'); await laden(); } }} />
          )}
          {!daten ? <p className="leer">Lädt …</p> : !medien.length ? <p className="leer">{reiter === 'eingang' ? 'Keine Uploads von Externen offen.' : 'Noch keine Medien.'}</p>
            : <div className="medien">{medien.map((m) => (
              <MediumKarte key={m.id} m={m} lizenzen={lizenzen.filter((l) => l.mandant_id === m.mandant_id)} ich={ich} mandant={mandant}
                projekte={projekte.filter((p) => p.mandant_id === m.mandant_id)}
                gewaehlt={reiter === 'medien' && eigene(m) ? auswahl.includes(m.id) : null}
                onWaehlen={(x) => setAuswahl((a) => (x ? [...a, m.id] : a.filter((y) => y !== m.id)))}
                melden={melden} onGeaendert={laden} />
            ))}</div>}
        </>)}
        {reiter === 'mandanten' && <RechteListe mandant={mandant} rechte={rechte} melden={melden} onGeaendert={laden} />}
        {reiter === 'hinweise' && <Hinweise hinweise={hinweise} melden={melden} onGeaendert={laden} />}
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

function MediumKarte({ m, lizenzen, ich, mandant, projekte, gewaehlt, onWaehlen, melden, onGeaendert }: {
  m: Medium; lizenzen: Lizenz[]; ich: Ich; mandant: Mandant; projekte: Projekt[]; gewaehlt: boolean | null; onWaehlen: (x: boolean) => void;
  melden: (s: string) => void; onGeaendert: () => Promise<void>;
}) {
  const [offen, setOffen] = useState(false);
  const [w, setW] = useState({ titel: m.titel, artikelnummern: m.artikelnummern.join(', '), schlagwoerter: m.schlagwoerter.join(', '), urheber: m.urheber ?? '' });
  const [shop, setShop] = useState(m.shop);
  const [projektId, setProjektId] = useState(m.projekt_id ?? '');
  async function tun(fn: () => Promise<unknown>, ok: string) {
    try { await fn(); melden(ok); await onGeaendert(); } catch (e) { melden(fehlertext(e)); }
  }
  const nav = m.artikelnummern.length > 0;
  const zuGross = m.groesse > API_GRENZE;
  return (
    <article className={`medium${gewaehlt ? ' gewaehlt' : ''}`}>
      <div className="bild"><Vorschau m={m} />
        {gewaehlt != null && <label className="waehlen" title="Für die Übertragung an einen Mandanten auswählen">
          <input type="checkbox" checked={gewaehlt} onChange={(e) => onWaehlen(e.target.checked)} aria-label={`${m.titel} auswählen`} /></label>}
      </div>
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
          {m.mandant_id !== mandant.id && <span className="chip" title="Rechte übertragen vom Eigentümer-Mandanten, nur lesen">Abschrift von {m.mandant_kurz}</span>}
          {m.mandant_id === mandant.id && m.mandanten.length > 0 && <span className="chip">übertragen an {m.mandanten.map((x) => ich.mandanten.find((y) => y.id === x)?.kurz ?? 'anderen Mandanten').join(', ')}</span>}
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
            <label>Projekt<select value={projektId} onChange={(e) => setProjektId(e.target.value)}>
              <option value="">– kein Projekt –</option>
              {m.projekt_id && !projekte.some((p) => p.id === m.projekt_id) && <option value={m.projekt_id}>{m.projekt ?? 'Projekt'}</option>}
              {projekte.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select></label>
          </div>
          <div className="chips">
            <label className="klein"><input type="checkbox" checked={shop} onChange={(e) => setShop(e.target.checked)} /> Im Shop für Kunden</label>
            <button className="btn klein pri" onClick={() => tun(() => api('PATCH', `/medien/${m.id}`, { ...w, shop, projekt_id: projektId || null }), 'Gespeichert')}>Speichern</button>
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

/** Ausgewählte Medien an einen anderen Mandanten übertragen (Abschrift der Rechte). */
function Uebertragen({ mandant, medien, melden, onFertig }: {
  mandant: Mandant; medien: Medium[]; melden: (s: string) => void; onFertig: (ok: boolean) => Promise<void>;
}) {
  const [alleMandanten, setAlleMandanten] = useState<Mandant[]>([]);
  const [an, setAn] = useState('');
  const [kanaele, setKanaele] = useState('');
  const [weitergabe, setWeitergabe] = useState(true);
  const [notiz, setNotiz] = useState('');
  useEffect(() => { api<Mandant[]>('GET', '/mandanten').then((l) => setAlleMandanten(l.filter((x) => x.id !== mandant.id))).catch(() => undefined); }, [mandant.id]);
  const ohneRechte = medien.filter((m) => !['ok', 'warn'].includes(m.rechte));
  async function los() {
    try {
      await api('POST', '/rechte-uebertragungen', { mandant_id: mandant.id, an_mandant_id: an, medien: medien.map((m) => m.id), kanaele, weitergabe_kunden: weitergabe, notiz });
      melden(`Rechte an ${medien.length} Medien übertragen`);
      await onFertig(true);
    } catch (e) { melden(fehlertext(e)); }
  }
  return (
    <div className="kasten">
      <h3>Bildrechte an einen Mandanten übertragen</h3>
      <p className="mu klein">{medien.length} Medien: {medien.map((m) => m.titel).join(', ')}. Der Mandant bekommt eine Abschrift der Rechte und kann die
        Bilder nutzen (Studio, Shop, NAV). Datei und Lizenzen bleiben bei {mandant.kurz}. Sie können die Rechte jederzeit wieder entziehen;
        der Mandant wird dann aufgefordert, seine Kunden zu informieren.</p>
      {ohneRechte.length > 0 && <p className="fehler klein">Ohne gültige Lizenz: {ohneRechte.map((m) => m.titel).join(', ')}. Der Empfänger kann diese Bilder erst nutzen, wenn die Lizenz gilt.</p>}
      <div className="felder eng">
        <label>An Mandant<select value={an} onChange={(e) => setAn(e.target.value)}>
          <option value="">– wählen –</option>
          {alleMandanten.map((x) => <option key={x.id} value={x.id}>{x.kurz} · {x.name}</option>)}
        </select></label>
        <label>Erlaubte Kanäle<input value={kanaele} placeholder="Web, Print, Social" onChange={(e) => setKanaele(e.target.value)} /></label>
        <label>Notiz<input value={notiz} onChange={(e) => setNotiz(e.target.value)} /></label>
      </div>
      <div className="chips">
        <label className="klein"><input type="checkbox" checked={weitergabe} onChange={(e) => setWeitergabe(e.target.checked)} /> Darf an eigene Kunden weitergeben</label>
        <button className="btn pri" disabled={!an} onClick={los}>Übertragen</button>
        <button className="btn" onClick={() => void onFertig(false)}>Abbrechen</button>
      </div>
    </div>
  );
}

/** Übertragene (abgegebene) und erhaltene Bildrechte; abgegebene lassen sich ganz oder je Medium entziehen. */
function RechteListe({ mandant, rechte, melden, onGeaendert }: {
  mandant: Mandant; rechte: { abgegeben: RechteUebertragung[]; erhalten: RechteUebertragung[] }; melden: (s: string) => void; onGeaendert: () => Promise<void>;
}) {
  async function entziehen(u: RechteUebertragung, medien: string[] | null) {
    const grund = window.prompt(`Grund für den Entzug (sieht ${u.an_mandant_kurz} im Hinweis):`, 'Lizenz abgelaufen');
    if (!grund?.trim()) return;
    try {
      await api('POST', `/rechte-uebertragungen/${u.id}/entziehen`, { grund, ...(medien ? { medien } : {}) });
      melden(`Rechte entzogen. ${u.an_mandant_kurz} wird aufgefordert, seine Kunden zu informieren.`);
      await onGeaendert();
    } catch (e) { melden(fehlertext(e)); }
  }
  const karte = (u: RechteUebertragung, eigen: boolean) => (
    <div key={u.id} className="kasten">
      <div className="kopfzeile">
        <div>
          <b>{eigen ? `An ${u.an_mandant_kurz} · ${u.an_mandant_name}` : `Von ${u.mandant_kurz} · ${u.mandant_name}`}</b>
          <div className="mu klein">übertragen {zeit(u.erstellt_am)} von {u.erstellt_von_name ?? '–'} · Kanäle: {u.kanaele.join(', ') || 'alle'} ·
            {u.weitergabe_kunden ? ' Weitergabe an Kunden erlaubt' : ' keine Weitergabe an Kunden'}{u.notiz ? ` · ${u.notiz}` : ''}</div>
        </div>
        {eigen && u.entziehen && u.aktiv > 0 && <button className="btn klein gefahr" onClick={() => entziehen(u, null)}>Alle Rechte entziehen</button>}
      </div>
      <div className="tabellenrahmen"><table>
        <thead><tr><th>Medium</th><th>Rechte (Abschrift)</th><th>Status</th><th></th></tr></thead>
        <tbody>{u.medien.map((m) => {
          const e = u.entzuege.find((x) => x.id === m.entzug_id);
          return (
            <tr key={m.medium_id}>
              <td><b>{m.abschrift.titel}</b>{m.abschrift.artikelnummern.length > 0 && <div className="mu klein">Art. {m.abschrift.artikelnummern.join(', ')}</div>}</td>
              <td className="klein">{m.abschrift.lizenzen.map((l) => `${l.bezeichnung}${l.rechteinhaber ? ` (${l.rechteinhaber})` : ''}, bis ${l.gueltig_bis ? tag(l.gueltig_bis) : 'unbefristet'}`).join('; ') || 'ohne Lizenz'}
                {m.abschrift.bildnachweis && <div className="mu">{m.abschrift.bildnachweis}</div>}</td>
              <td>{e ? <span className="chip aus" title={e.grund}>entzogen {zeit(e.entzogen_am)}{e.kunden_informiert_am ? ' · Kunden informiert' : ' · Kunden noch nicht informiert'}</span>
                : <span className="chip ok">aktiv</span>}</td>
              <td>{eigen && u.entziehen && !e && <button className="btn klein" onClick={() => entziehen(u, [m.medium_id])}>Entziehen</button>}</td>
            </tr>
          );
        })}</tbody>
      </table></div>
    </div>
  );
  return (<>
    <p className="mu" style={{ marginTop: 0 }}>Bildrechte von {mandant.kurz} an andere Mandanten übertragen Sie unter „Medien“: Bilder auswählen, dann
      „Rechte an Mandanten übertragen“. Beim Entzug bekommt der Mandant einen Hinweis und eine Aufgabe, seine Kunden zu informieren.</p>
    <h3>Abgegeben</h3>
    {rechte.abgegeben.length ? rechte.abgegeben.map((u) => karte(u, true)) : <p className="leer">Noch keine Rechte an andere Mandanten übertragen.</p>}
    <h3>Erhalten</h3>
    {rechte.erhalten.length ? rechte.erhalten.map((u) => karte(u, false)) : <p className="leer">Keine Bildrechte von anderen Mandanten.</p>}
  </>);
}

/** Hinweise an diesen Mandanten: Rechte wurden entzogen, Kunden informieren und quittieren. */
function Hinweise({ hinweise, melden, onGeaendert }: { hinweise: RechteHinweis[]; melden: (s: string) => void; onGeaendert: () => Promise<void> }) {
  async function quittieren(h: RechteHinweis) {
    const notiz = window.prompt('Wie wurden die Kunden informiert? (optional)', h.kunden.length ? `${h.kunden.length} Kunden per E-Mail informiert` : '');
    if (notiz == null) return;
    try { await api('POST', `/rechte-hinweise/${h.id}/quittieren`, { notiz }); melden('Quittiert: Kunden informiert'); await onGeaendert(); }
    catch (e) { melden(fehlertext(e)); }
  }
  if (!hinweise.length) return <p className="leer">Keine Hinweise. Hier erscheint es, wenn ein anderer Mandant Ihnen Bildrechte entzieht.</p>;
  return (<>{hinweise.map((h) => (
    <div key={h.id} className={`kasten${h.kunden_informiert_am ? '' : ' offen'}`}>
      <b>{h.mandant_kurz} hat die Bildrechte an {h.medien.length} Medi{h.medien.length === 1 ? 'um' : 'en'} entzogen</b>
      <div className="mu klein">{zeit(h.entzogen_am)} von {h.entzogen_von_name ?? '–'} · Grund: {h.grund}</div>
      <ul className="klein">{h.medien.map((m) => <li key={m.medium_id}>{m.titel}{m.artikelnummern.length ? ` (Art. ${m.artikelnummern.join(', ')})` : ''}</li>)}</ul>
      {!h.kunden_informiert_am && <p><b>Bitte informieren Sie alle Kunden, die diese Bilder von Ihnen bekommen haben:</b> Sie dürfen sie nicht mehr verwenden
        und müssen sie aus Website, Shop, Social Media und Drucksachen entfernen.</p>}
      <h4>Kunden mit Downloads aus Ihrem Shop ({h.kunden.length})</h4>
      {h.kunden.length ? <ul className="klein">{h.kunden.map((k) => <li key={k.id}>{k.name}{k.firma ? `, ${k.firma}` : ''} · <a href={`mailto:${k.email}`}>{k.email}</a> · {k.downloads} Download{k.downloads === 1 ? '' : 's'}, zuletzt {zeit(k.zuletzt)}</li>)}</ul>
        : <p className="mu klein">Keine Shop-Downloads. Denken Sie auch an Kunden, denen Sie die Bilder anders geschickt haben.</p>}
      {h.kunden_informiert_am
        ? <p className="chip ok">Kunden informiert {zeit(h.kunden_informiert_am)} von {h.kunden_informiert_von_name ?? '–'}{h.kunden_info_notiz ? ` · ${h.kunden_info_notiz}` : ''}</p>
        : h.quittieren && <button className="btn pri" onClick={() => quittieren(h)}>Kunden informiert</button>}
    </div>
  ))}</>);
}
