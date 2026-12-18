import { FormEvent, useCallback, useEffect, useState } from 'react';
import { api, ApiFehler, belegAnsehen, eur2, Mandant, tag, Zahlweg, ZAHLWEGE } from './api';

/**
 * Glocke oben rechts: weitergeleitete Rechnungen und Bestellbestätigungen, die auf mich warten.
 * Uplift schlägt das Projekt vor (KI) oder fragt nach, wozu es gehört; ich antworte in eigenen Worten, bestätige oder verwerfe.
 */

export type MailEintrag = {
  id: string; absender: string; betreff: string | null; text: string | null; empfangen_am: string; beleg_id: string | null; datei_name: string | null;
  anhaenge: number; art: 'rechnung' | 'bestellung' | null; haendler: string | null; datum: string | null; brutto: string | null; mwst_satz: string | null;
  beschreibung: string | null; projekt_id: string | null; projekt: string | null; begruendung: string | null; frage: string | null;
  antwort: string | null; status: 'frage' | 'vorschlag' | 'erledigt' | 'verworfen' | 'unbekannt'; mitarbeiter?: string | null; erledigt_am?: string | null;
};
type GlockeDaten = { offen: MailEintrag[]; projekte: { id: string; name: string; anteil: string | null }[] };
const fehlertext = (e: unknown) => (e instanceof ApiFehler ? e.message : 'Aktion fehlgeschlagen');

export function Glocke({ mandant, melden, onGebucht }: { mandant: Mandant; melden: (s: string) => void; onGebucht?: () => void }) {
  const [d, setD] = useState<GlockeDaten | null>(null);
  const [auf, setAuf] = useState(false);
  const laden = useCallback(() => { api<GlockeDaten>('GET', `/glocke?mandant=${mandant.id}`).then(setD).catch(() => undefined); }, [mandant.id]);
  useEffect(() => {
    laden();
    const t = window.setInterval(laden, 120_000);
    return () => window.clearInterval(t);
  }, [laden]);
  const anzahl = d?.offen.length ?? 0;

  return (
    <div className="glocke">
      <button className="glockenknopf" aria-label={`Hinweise${anzahl ? `: ${anzahl} offen` : ''}`} aria-expanded={auf}
        title={anzahl ? `${anzahl} weitergeleitete Mail${anzahl === 1 ? '' : 's'} zuordnen` : 'Keine offenen Hinweise'} onClick={() => { setAuf(!auf); if (!auf) laden(); }}>
        🔔{anzahl > 0 && <b>{anzahl}</b>}
      </button>
      {auf && (
        <div className="glockenfeld" role="dialog" aria-label="Hinweise">
          <div className="gl-kopf"><b>Weitergeleitete Rechnungen</b><button className="lnk" onClick={() => setAuf(false)} aria-label="Schließen">×</button></div>
          {!anzahl ? <p className="leer">Nichts offen. Rechnungen und Bestellbestätigungen einfach an das Belegpostfach weiterleiten.</p>
            : d!.offen.map((e) => <Eintrag key={e.id} e={e} projekte={d!.projekte} melden={melden}
              onNeu={(neu, gebucht) => { setD(neu); if (gebucht) { melden('Zugeordnet'); onGebucht?.(); } }} />)}
        </div>
      )}
    </div>
  );
}

function Eintrag({ e, projekte, melden, onNeu }: {
  e: MailEintrag; projekte: GlockeDaten['projekte']; melden: (s: string) => void; onNeu: (d: GlockeDaten, gebucht?: boolean) => void;
}) {
  const [antwort, setAntwort] = useState('');
  const [form, setForm] = useState(false);
  const [art, setArt] = useState<'rechnung' | 'bestellung'>(e.art ?? 'rechnung');
  const [laeuft, setLaeuft] = useState(false);
  async function tun(fn: () => Promise<GlockeDaten>, gebucht?: boolean) {
    setLaeuft(true);
    try { onNeu(await fn(), gebucht); } catch (x) { melden(fehlertext(x)); } finally { setLaeuft(false); }
  }
  function zuordnen(ev: FormEvent<HTMLFormElement>) {
    ev.preventDefault();
    const f = Object.fromEntries(new FormData(ev.currentTarget));
    void tun(() => api<GlockeDaten>('POST', `/glocke/${e.id}/zuordnen`, { ...f, art }), true);
  }

  return (
    <div className="gl-eintrag">
      <div className="mu klein">{tag(e.empfangen_am.slice(0, 10))} · {e.absender}</div>
      <b>{e.betreff || '(ohne Betreff)'}</b>
      {e.beleg_id && <button className="lnk klein" onClick={() => belegAnsehen(e.beleg_id!).catch((x) => melden(fehlertext(x)))}>📎 {e.datei_name ?? 'Anhang'}</button>}
      {(e.haendler || e.brutto) && <div className="klein">{[e.haendler, e.brutto && eur2(e.brutto), e.datum && tag(e.datum)].filter(Boolean).join(' · ')}</div>}
      {e.status === 'vorschlag' && e.projekt && (
        <p className="gl-vorschlag">Vorschlag: <b>{e.projekt}</b>{e.begruendung && <span className="mu"> – {e.begruendung}</span>}</p>
      )}
      {e.status === 'frage' && <p className="gl-frage">{e.frage}</p>}
      {!form && (
        <form className="gl-antwort" onSubmit={(ev) => { ev.preventDefault(); if (antwort.trim()) void tun(() => api<GlockeDaten>('POST', `/glocke/${e.id}/antwort`, { text: antwort })).then(() => setAntwort('')); }}>
          <input value={antwort} onChange={(ev) => setAntwort(ev.target.value)} placeholder={e.status === 'frage' ? 'Wofür war das? z. B. Deko Messestand Köln' : 'Anderes Projekt? Kurz beschreiben …'} aria-label="Antwort" />
          <button className="btn klein" disabled={laeuft || !antwort.trim()}>Senden</button>
        </form>
      )}
      {form ? (
        <form className="gl-form" onSubmit={zuordnen}>
          <div className="gl-art" role="group" aria-label="Art">
            <button type="button" aria-pressed={art === 'rechnung'} onClick={() => setArt('rechnung')}>Rechnung</button>
            <button type="button" aria-pressed={art === 'bestellung'} onClick={() => setArt('bestellung')}>Bestellbestätigung</button>
          </div>
          <label>Projekt<select name="projekt_id" required defaultValue={e.projekt_id ?? ''}>
            <option value="" disabled>– wählen –</option>
            {projekte.map((p) => <option key={p.id} value={p.id}>{p.name}{p.anteil ? '' : ' (kein Anteil)'}</option>)}</select></label>
          <div className="zwei">
            <label>Brutto (EUR)<input name="brutto" type="number" step="0.01" min="0.01" required inputMode="decimal" defaultValue={e.brutto ?? ''} /></label>
            <label>MwSt %<input name="mwst_satz" type="number" step="0.1" min="0" max="100" defaultValue={e.mwst_satz ?? '22'} /></label>
          </div>
          <div className="zwei">
            <label>Händler<input name="haendler" defaultValue={e.haendler ?? ''} /></label>
            <label>Datum<input name="datum" type="date" defaultValue={e.datum ?? ''} /></label>
          </div>
          <label>Was?<input name="beschreibung" defaultValue={e.beschreibung ?? ''} /></label>
          {art === 'bestellung' && <label>Bezahlt mit<select name="zahlweg" defaultValue="kreditkarte">
            {(Object.entries(ZAHLWEGE) as [Zahlweg, string][]).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>}
          <p className="mu klein" style={{ margin: 0 }}>{art === 'rechnung' ? 'Zählt als ausgegeben auf deinem Anteil, der Beleg wird dem Projekt zugeordnet.'
            : 'Zählt als verplant, bis die Rechnung kommt (die dann einfach auch weiterleiten).'}</p>
          <div className="knopfzeile"><button className="btn pri" disabled={laeuft}>Zuordnen</button><button type="button" className="btn" onClick={() => setForm(false)}>Zurück</button></div>
        </form>
      ) : (
        <div className="knopfzeile">
          <button className="btn klein pri" onClick={() => setForm(true)}>{e.projekt ? 'Passt, prüfen und zuordnen' : 'Selbst zuordnen'}</button>
          <button className="lnk klein" disabled={laeuft} onClick={() => { if (confirm('Diese Mail verwerfen? Ein Anhang bleibt im Belegeingang.')) void tun(() => api<GlockeDaten>('POST', `/glocke/${e.id}/verwerfen`)); }}>Verwerfen</button>
        </div>
      )}
    </div>
  );
}
