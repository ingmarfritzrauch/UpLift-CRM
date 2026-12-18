import { useEffect, useState } from 'react';
import { Aktivitaet, api, ApiFehler, Mandant } from './api';

const fehlertext = (e: unknown) => (e instanceof ApiFehler ? e.message : 'Laden fehlgeschlagen');
const tag = (d: string) => new Date(d + 'T00:00:00').toLocaleDateString('de-DE', { weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric' });

/**
 * Marketing › Verkostungen: alle Termine der Terminart „Verkostung“ im Mandanten, kommende zuerst.
 * Angelegt und bearbeitet werden sie wie jeder Termin im Tagebuch; die Veröffentlichung auf der Website
 * steuert Einstellungen › Verkostungen auf der Website.
 */
export function Verkostungen({ mandant, onFirma, onEinstellungen }: {
  mandant: Mandant; onFirma: (id: string) => void; onEinstellungen?: () => void;
}) {
  const [zeilen, setZeilen] = useState<Aktivitaet[] | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const [vergangene, setVergangene] = useState(false);

  useEffect(() => {
    api<Aktivitaet[]>('GET', `/verkostungen?mandant=${mandant.id}`).then(setZeilen).catch((e) => setFehler(fehlertext(e)));
  }, [mandant.id]);

  const heute = new Date().toISOString().slice(0, 10);
  const sichtbar = (zeilen ?? []).filter((a) => vergangene || a.datum >= heute);
  return (
    <section>
      <div className="kopfzeile">
        <div><h1>Verkostungen</h1>
          <p className="mu">{mandant.name}: Termine der Terminart „Verkostung“. Neue Verkostungen legen Sie im Tagebuch als Termin an.</p></div>
        <div className="aktionen">
          <label className="schalter"><input type="checkbox" checked={vergangene} onChange={(e) => setVergangene(e.target.checked)} /> Letzte 30 Tage zeigen</label>
          {onEinstellungen && <button className="btn" onClick={onEinstellungen}>Auf der Website zeigen …</button>}
        </div>
      </div>
      {fehler && <p className="fehler">{fehler}</p>}
      {zeilen && !sichtbar.length && <p className="leer">Keine Verkostungen geplant.</p>}
      {sichtbar.length > 0 && (
        <div className="karte liste tabellenrahmen">
          <table className="karten">
            <thead><tr><th>Datum</th><th>Titel</th><th>Firma</th><th>Ort</th><th>Zuständig</th><th>Website</th></tr></thead>
            <tbody>
              {sichtbar.map((a) => (
                <tr key={a.id} className={a.datum < heute ? 'aus' : ''}
                  onClick={() => a.firma_id && onFirma(a.firma_id)} tabIndex={a.firma_id ? 0 : -1}
                  onKeyDown={(e) => e.key === 'Enter' && a.firma_id && onFirma(a.firma_id)}>
                  <td className="kw" data-l="Datum">{tag(a.datum)}{a.beginn && <div className="mu klein">{a.beginn} Uhr</div>}</td>
                  <td className="kt"><b>{a.titel}</b>
                    {[a.herstellermarke, a.eigenmarke, a.kundenmarke].some(Boolean) && (
                      <div className="mu klein">{[a.herstellermarke, a.eigenmarke, a.kundenmarke].filter(Boolean).join(' · ')}</div>)}</td>
                  <td data-l="Firma">{a.firma ?? <span className="mu">–</span>}</td>
                  <td data-l="Ort">{a.ort ?? <span className="mu">–</span>}</td>
                  <td data-l="Zuständig">{a.zustaendig}</td>
                  <td data-l="Website">{a.website ? <span className="chip">auf der Website</span> : <span className="mu">–</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
