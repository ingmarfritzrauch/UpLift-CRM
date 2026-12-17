import { DragEvent, useEffect, useRef, useState } from 'react';
import { AktivitaetenFilter, filtern, istMail, useAktivitaetenFilter } from './AktivitaetenFilter';
import {
  anzeigbar, api, ApiFehler, aktivitaetDateiHochladen, aktivitaetDateiLaden, DateiZiel, dateiPfad, Medium, mediumUrl, ProjektAktivitaet, ProjektAktivitaeten, tag,
} from './api';

const fehlertext = (e: unknown) => (e instanceof ApiFehler ? e.message : 'Hochladen fehlgeschlagen');
export const groesse = (b: number | null) => (b == null ? '' : b > 1e9 ? `${(b / 1e9).toFixed(1)} GB` : b > 1e6 ? `${(b / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1e3))} KB`);

type Eintrag = { webkitGetAsEntry?: () => FileSystemEntry | null };

/** Hineingezogene Dateien und Ordner (rekursiv) mit ihrem Pfad im Ordner. */
async function ausAblage(dt: DataTransfer): Promise<File[]> {
  const eintraege = [...dt.items].filter((i) => i.kind === 'file').map((i) => (i as unknown as Eintrag).webkitGetAsEntry?.() ?? null);
  if (!eintraege.length || eintraege.some((e) => !e)) return [...dt.files];
  const aus: File[] = [];
  const lesen = async (e: FileSystemEntry, pfad: string): Promise<void> => {
    if (e.isFile) {
      const f = await new Promise<File | null>((ok) => (e as FileSystemFileEntry).file(ok, () => ok(null)));
      if (f) { Object.defineProperty(f, 'pfad', { value: pfad + f.name }); aus.push(f); }
    } else if (e.isDirectory) {
      const leser = (e as FileSystemDirectoryEntry).createReader();
      for (;;) {
        const teil = await new Promise<FileSystemEntry[]>((ok) => leser.readEntries(ok, () => ok([])));
        if (!teil.length) break;
        for (const k of teil) await lesen(k, `${pfad}${e.name}/`);
      }
    }
  };
  for (const e of eintraege) await lesen(e as FileSystemEntry, '');
  return aus;
}

/**
 * Dateien oder ganze Ordner als Aktivitäten ablegen (Projekt, Firma oder Kontaktperson).
 * Mit „In Studio übernehmen“ gehen Bilder, Videos und PDFs stattdessen nach Studio, verbunden mit dem Projekt, der Firma
 * oder der Person. Im Projekt ist der Haken gesetzt, bei Firma und Person nicht.
 */
const ZIEL_STUDIO: Record<DateiZiel, string> = {
  projekt: 'mit dem Projekt', firma: 'mit der Firma', person: 'mit der Person und ihrer Firma', verkauf: 'mit dem Verkauf und seinem Projekt', anfrage: '',
};

export function Dateiablage({ ziel, id, studio, onFertig }: {
  ziel: DateiZiel; id: string; studio?: boolean; onFertig: (meldung: string) => void;
}) {
  const [dateien, setDateien] = useState<File[]>([]);
  const [nachStudio, setNachStudio] = useState(ziel === 'projekt');
  const [status, setStatus] = useState<string | null>(null);
  const [laeuft, setLaeuft] = useState(false);
  const ordnerFeld = useRef<HTMLInputElement>(null);
  useEffect(() => { ordnerFeld.current?.setAttribute('webkitdirectory', ''); }, []);

  function dazu(neu: File[]) {
    const schluessel = (f: File) => `${dateiPfad(f)}|${f.size}`;
    const da = new Set(dateien.map(schluessel));
    setDateien([...dateien, ...neu.filter((f) => !f.name.startsWith('.') && !da.has(schluessel(f)))]);
  }
  async function ablegen(e: DragEvent) {
    e.preventDefault();
    dazu(await ausAblage(e.dataTransfer));
  }
  async function hochladen() {
    setLaeuft(true);
    let dok = 0, med = 0;
    const probleme: string[] = [];
    for (const [i, d] of dateien.entries()) {
      setStatus(`Lädt ${i + 1} von ${dateien.length}: ${dateiPfad(d)} …`);
      try {
        const r = await aktivitaetDateiHochladen(ziel, id, d, !!studio && ziel !== 'anfrage' && nachStudio);
        if (r.art === 'medium') med++; else dok++;
      } catch (e) { probleme.push(`${d.name}: ${fehlertext(e)}`); }
    }
    setLaeuft(false);
    setDateien([]);
    setStatus(probleme.length ? probleme.join(' · ') : null);
    onFertig([dok && `${dok} Dokument${dok === 1 ? '' : 'e'} abgelegt`, med && `${med} in Studio`, probleme.length && `${probleme.length} mit Fehler`]
      .filter(Boolean).join(' · ') || 'Nichts hochgeladen');
  }

  return (
    <div className="dateiablage">
      <label className="ablage" onDragOver={(e) => e.preventDefault()} onDrop={ablegen}>
        <input type="file" multiple onChange={(e) => { const f = [...(e.target.files ?? [])]; e.target.value = ''; dazu(f); }} />
        <span>Dateien oder ganze Ordner hier ablegen oder klicken</span>
        <small className="mu">Mails (.eml, .msg), PDFs, Bilder, Office-Dateien, je höchstens 25 MB. Jede Datei wird eine Aktivität „Dokument“.</small>
      </label>
      <div className="chips">
        <label className="btn klein">Ordner wählen
          <input ref={ordnerFeld} type="file" multiple hidden onChange={(e) => { const f = [...(e.target.files ?? [])]; e.target.value = ''; dazu(f); }} />
        </label>
        {ziel === 'anfrage' && <span className="klein mu">Dateien aus Anfragen gehen nie nach Studio (oft Reklamationen).</span>}
        {studio && ziel !== 'anfrage' && (
          <label className="klein"><input type="checkbox" checked={nachStudio} onChange={(e) => setNachStudio(e.target.checked)} /> <b>In Studio übernehmen</b>: Bilder, Videos und
            PDFs landen in Studio, verbunden {ZIEL_STUDIO[ziel]}. Ohne Haken werden sie nur Dokumente unter Aktivitäten.</label>
        )}
      </div>
      {dateien.length > 0 && (
        <>
          <ul className="dateiliste">
            {dateien.slice(0, 200).map((d, i) => (
              <li key={`${dateiPfad(d)}${i}`}><span>{dateiPfad(d)}</span><span className="mu">{groesse(d.size)}</span>
                <button className="lnk" aria-label="Entfernen" onClick={() => setDateien(dateien.filter((_, j) => j !== i))}>×</button></li>
            ))}
            {dateien.length > 200 && <li className="mu">… und {dateien.length - 200} weitere</li>}
          </ul>
          <button className="btn pri" disabled={laeuft} onClick={hochladen}>{dateien.length} Datei{dateien.length === 1 ? '' : 'en'} hochladen</button>
        </>
      )}
      {status && <p className="klein" role="status">{status}</p>}
    </div>
  );
}

/** Studio-Medien als kleine Kacheln. */
export function MedienKacheln({ medien }: { medien: Medium[] }) {
  return (
    <div className="medien">{medien.map((m) => (
      <article key={m.id} className="medium"><div className="bild"><MediumBild m={m} /></div><div className="mtext"><b>{m.titel}</b><small className="mu">{m.datei_name}</small></div></article>
    ))}</div>
  );
}

/** Kleines Vorschaubild eines Studio-Mediums. */
export function MediumBild({ m }: { m: Medium }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!anzeigbar(m)) return;
    let u: string | null = null;
    mediumUrl(m.id).then((x) => { u = x; setUrl(x); }).catch(() => undefined);
    return () => { if (u) URL.revokeObjectURL(u); };
  }, [m.id, m.mime_typ]);
  return url ? <img src={url} alt={m.titel} /> : <span className="mu">{m.mime_typ === 'application/pdf' ? 'PDF' : m.mime_typ === 'video/mp4' ? 'Video' : '…'}</span>;
}


const TYP: Record<string, string> = { termin: 'Termin', telefonat: 'Telefonat', aufgabe: 'Aufgabe', notiz: 'Notiz', dokument: 'Dokument' };

/**
 * Aktivitäten eines Projekts mit hochgeladenen Dokumenten und den Studio-Medien, die mit dem Projekt verbunden sind
 * (hier oder in Studio). Dateien und Ordner lassen sich direkt hochladen.
 */
export function ProjektAktivitaetenListe({ projektId, melden }: { projektId: string; melden: (s: string) => void }) {
  const [d, setD] = useState<ProjektAktivitaeten | null>(null);
  const [ablage, setAblage] = useState(false);
  const [stand, setStand] = useState(0);
  useEffect(() => {
    api<ProjektAktivitaeten>('GET', `/projekte/${projektId}/aktivitaeten`).then(setD).catch((e) => melden(fehlertext(e)));
  }, [projektId, stand, melden]);
  if (!d) return <p className="leer">Lädt …</p>;
  return (
    <>
      <div className="kopfzeile">
        <h3 className="kh">Aktivitäten und Dokumente</h3>
        {d.hochladen && <button className="btn klein" aria-expanded={ablage} onClick={() => setAblage(!ablage)}>⇪ Dateien oder Ordner hochladen</button>}
      </div>
      {ablage && <Dateiablage ziel="projekt" id={projektId} studio onFertig={(m) => { melden(m); setAblage(false); setStand((x) => x + 1); }} />}
      <AktivitaetenTabelle aktivitaeten={d.aktivitaeten} melden={melden} onGeaendert={() => setStand((x) => x + 1)} />
      <h3 className="kh">Medien aus Studio ({d.medien.length})</h3>
      {!d.medien.length ? <p className="leer">Noch keine. Bilder, Videos und PDFs, die hier hochgeladen oder in Studio diesem Projekt zugeordnet werden, erscheinen hier und in Studio.</p>
        : <MedienKacheln medien={d.medien} />}
    </>
  );
}

/** Aktivitäten als Tabelle; hochgeladene Dokumente lassen sich herunterladen und löschen. */
export function AktivitaetenTabelle({ aktivitaeten: alle, melden, onGeaendert, onOeffnen, leer, ichId }: {
  aktivitaeten: ProjektAktivitaet[]; melden: (s: string) => void; onGeaendert: () => void;
  onOeffnen?: (a: ProjektAktivitaet) => void; leer?: string; ichId?: string;
}) {
  const [filter] = useAktivitaetenFilter();
  const aktivitaeten = filtern(alle, filter);
  async function entfernen(id: string, name: string) {
    if (!window.confirm(`„${name}“ löschen?`)) return;
    try { await api('DELETE', `/aktivitaeten/${id}/datei`); onGeaendert(); melden('Gelöscht'); } catch (e) { melden(fehlertext(e)); }
  }
  if (!alle.length) return <p className="leer">{leer ?? 'Noch keine Aktivitäten. Mails, PDFs oder ganze Ordner hier hochladen.'}</p>;
  return (<>
    <AktivitaetenFilter alle={alle} gefiltert={aktivitaeten.length} ichId={ichId} />
    {!aktivitaeten.length ? <p className="leer">Keine Aktivitäten für diesen Filter.</p> : <div className="tabellenrahmen"><table>
      <thead><tr><th>Datum</th><th>Typ</th><th>Beschreibung</th><th>Wer</th><th /></tr></thead>
      <tbody>{aktivitaeten.map((a) => (
        <tr key={a.id}>
          <td>{tag(a.datum)}</td><td>{istMail(a) ? 'E-Mail' : TYP[a.typ] ?? a.typ}</td>
          <td>{a.datei_name
            ? <button className="link" onClick={() => aktivitaetDateiLaden(a.id, a.datei_name!).catch((e) => melden(fehlertext(e)))}>{a.titel}</button>
            : onOeffnen ? <button className="link" onClick={() => onOeffnen(a)}>{a.titel}</button> : a.titel}
            {a.datei_name && <div className="mu klein">{[a.datei_pfad, a.datei_name, groesse(a.datei_groesse)].filter(Boolean).join(' · ')}</div>}</td>
          <td>{a.zustaendig ?? a.erstellt_von_name ?? ''}</td>
          <td>{a.typ === 'dokument' && a.loeschen && <button className="lnk" aria-label="Dokument löschen" onClick={() => entfernen(a.id, a.titel)}>×</button>}</td>
        </tr>))}</tbody>
    </table></div>}
  </>);
}
