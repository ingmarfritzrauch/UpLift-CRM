import { FormEvent, useCallback, useEffect, useState } from 'react';
import { Anfrage, api, ApiFehler, Benutzer, Firma, Ich, Mandant, Verkauf } from './api';
import { NeuerVerkauf, VerkaeufeTabelle } from './Verkaeufe';
import { AnfrageDialog, AnfragenTabelle } from './Anfragen';
import { FirmenTagebuch } from './Tagebuch';
import { Reiterleiste, sortiert } from './Reiter';
import { useBisBildschirmrand } from './AktivitaetenFilter';
import { MailLink, WebLink } from './Links';
import { StiftKnopf } from './Stift';
import { SmileyHintergrund, betreuungTitel } from './Betreuung';

type Reiter = 'tagebuch' | 'personen' | 'verkaeufe' | 'anfragen' | 'konten' | 'freigaben' | 'notiz';
const FIRMA_REITER: Reiter[] = ['tagebuch', 'personen', 'verkaeufe', 'anfragen', 'konten', 'freigaben', 'notiz'];

const FELDER: [keyof Firma, string][] = [
  ['kategorie', 'Kategorie'], ['strasse', 'Straße'], ['plz', 'PLZ'], ['ort', 'Ort'], ['land', 'Land'],
  ['telefon', 'Telefon'], ['email', 'E-Mail'], ['web', 'Web'],
];

const fehlertext = (e: unknown) => (e instanceof ApiFehler ? e.message : 'Aktion fehlgeschlagen');
const datum = (s: string | null) => (s ? new Date(s).toLocaleString('de-DE', { dateStyle: 'medium', timeStyle: 'short' }) : '');

export function Firmenkarte({ id, ich, mandant, onZurueck, onGeloescht, melden, onVerkauf, onAnfrage }: {
  id: string; ich: Ich; mandant: Mandant | null; onZurueck: () => void; onGeloescht: () => void; melden: (s: string) => void;
  onVerkauf: (id: string) => void; onAnfrage: (id: string) => void;
}) {
  const [firma, setFirma] = useState<Firma | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const [bearbeiten, setBearbeiten] = useState(false);
  const mandanten = ich.mandanten;
  const ersterReiter = sortiert(FIRMA_REITER.map((k) => [k] as const), ich.reiter?.firma)[0][0];
  const [reiter, setReiter] = useState<Reiter>(ersterReiter);
  const panel = useBisBildschirmrand<HTMLDivElement>();
  const [anzahlTagebuch, setAnzahlTagebuch] = useState<number | null>(null);
  const [benutzer, setBenutzer] = useState<Benutzer[]>([]);

  const laden = useCallback(async () => {
    try {
      setFirma(await api<Firma>('GET', `/firmen/${id}`));
      setFehler(null);
    } catch (e) {
      setFehler(e instanceof ApiFehler && e.status === 404 ? 'Diese Firma gibt es nicht oder sie ist für dich nicht freigegeben.' : fehlertext(e));
    }
  }, [id]);

  useEffect(() => { void laden(); }, [laden]);
  useEffect(() => { api<Benutzer[]>('GET', '/benutzer').then(setBenutzer).catch(() => undefined); }, []);
  const [verkaeufe, setVerkaeufe] = useState<Verkauf[]>([]);
  const [anfragen, setAnfragen] = useState<Anfrage[]>([]);
  const [neu, setNeu] = useState<'verkauf' | 'anfrage' | null>(null);
  useEffect(() => {
    api<Verkauf[]>('GET', `/verkaeufe?firma=${id}`).then(setVerkaeufe).catch(() => setVerkaeufe([]));
    api<Anfrage[]>('GET', `/anfragen?firma=${id}`).then(setAnfragen).catch(() => setAnfragen([]));
  }, [id]);

  async function aktion(fn: () => Promise<unknown>, ok: string) {
    try {
      await fn();
      melden(ok);
      await laden();
      return true;
    } catch (e) {
      melden(fehlertext(e));
      return false;
    }
  }

  async function speichern(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const werte = Object.fromEntries(new FormData(e.currentTarget));
    if (await aktion(() => api('PATCH', `/firmen/${id}`, werte), 'Gespeichert')) setBearbeiten(false);
  }

  async function loeschen() {
    if (!firma || !confirm(`„${firma.name}“ mit allen Personen und Kundenkonten löschen?`)) return;
    try {
      await api('DELETE', `/firmen/${id}`);
      onGeloescht();
    } catch (e) {
      melden(fehlertext(e));
    }
  }

  if (fehler) return <section><button className="lnk" onClick={onZurueck}>‹ Zurück zur Liste</button><p className="fehler">{fehler}</p></section>;
  if (!firma) return <p className="leer">Lädt …</p>;

  const eigen = mandanten.some((m) => m.id === firma.mandant_id);
  // Verkäufe und Anfragen liegen im Mandanten der Firma.
  const darfNeu = !!mandant && mandant.id === firma.mandant_id && mandant.rolle !== 'leser';
  const r = firma.rechte;

  return (
    <section>
      <button className="lnk" onClick={onZurueck}>‹ Zurück zur Liste</button>
      <form className="karte" onSubmit={speichern}>
        <div className="kartenkopf">
          <div>
            {bearbeiten
              ? <input className="titel" name="name" defaultValue={firma.name} required aria-label="Name" />
              : <h1>{firma.name}</h1>}
            <div className="chips">
              <span className="mk" style={{ '--c': firma.mandant_farbe } as React.CSSProperties}>{firma.mandant_kurz}</span>
              {!eigen && <span className="chip warn">Freigegeben von {firma.mandant_name}</span>}
              {!r.bearbeiten && <span className="chip">Nur lesen</span>}
            </div>
          </div>
          <div className="aktionen">
            {bearbeiten ? (
              <>
                <button type="button" className="btn" onClick={() => setBearbeiten(false)}>Abbrechen</button>
                <button className="btn pri">Speichern</button>
              </>
            ) : (
              <>
                {r.bearbeiten && <StiftKnopf onClick={() => setBearbeiten(true)} />}
                {r.loeschen && <button type="button" className="btn gefahr" onClick={loeschen}>Löschen</button>}
              </>
            )}
          </div>
        </div>

        <dl className={firma.betreuung ? 'felder mit-smiley' : 'felder'} title={firma.betreuung ? betreuungTitel(firma.betreuung) : undefined}>
          <SmileyHintergrund b={firma.betreuung} />
          {FELDER.map(([k, label]) => (
            <div key={k}>
              <dt>{label}</dt>
              <dd>{bearbeiten
                ? <input name={k} defaultValue={(firma[k] as string | null) ?? ''} maxLength={k === 'land' ? 2 : undefined} aria-label={label} />
                : k === 'web' && firma.web ? <WebLink web={firma.web} />
                : k === 'email' && firma.email ? <MailLink email={firma.email} />
                : (firma[k] as string | null) || '–'}</dd>
            </div>
          ))}
          <div>
            <dt>Betreuer</dt>
            <dd>{bearbeiten
              ? <select name="betreuer_id" defaultValue={firma.betreuer_id ?? ''} aria-label="Betreuer">
                  <option value="">–</option>
                  {benutzer.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                </select>
              : firma.betreuer || '–'}</dd>
          </div>
        </dl>
        <p className="stempel mu">
          Angelegt {datum(firma.erstellt_am)}{firma.erstellt_von_name ? ` von ${firma.erstellt_von_name}` : ''}
          {firma.geaendert_am && ` · geändert ${datum(firma.geaendert_am)}${firma.geaendert_von_name ? ` von ${firma.geaendert_von_name}` : ''}`}
        </p>
        {bearbeiten && (
          <label className="notizfeld">Notiz<textarea name="notiz" rows={4} defaultValue={firma.notiz ?? ''} /></label>
        )}
      </form>

      <Reiterleiste ansicht="firma" aktiv={reiter} onWahl={(k) => setReiter(k as Reiter)}
        reiter={sortiert([['tagebuch', 'Tagebuch', anzahlTagebuch ?? 0], ['personen', 'Kontaktpersonen', firma.personen.length],
          ['verkaeufe', 'Verkäufe', verkaeufe.filter((v) => v.status === 'offen').length], ['anfragen', 'Anfragen', anfragen.filter((a) => a.status !== 'Erledigt').length], ['konten', 'Kundenkonten', firma.kundenkonten.length],
          ['freigaben', 'Freigaben', firma.freigaben.length], ['notiz', 'Notiz', firma.notiz ? 1 : 0]] as [Reiter, string, number][], ich.reiter?.firma)
          // Verkäufe und Anfragen nur, wenn der Menüpunkt für den Benutzer sichtbar ist.
          .filter(([k]) => !mandant?.menue || (k !== 'verkaeufe' || mandant.menue.includes('verkauf')) && (k !== 'anfragen' || mandant.menue.includes('anfragen')))
          .map(([k, l, n]) => ({ key: k, inhalt: <>{l}{n > 0 && <b>{n}</b>}</> }))} />
      <div className="reiterinhalt" ref={panel}>
        {reiter === 'tagebuch' && (
          <FirmenTagebuch firmaId={firma.id} personen={firma.personen} ich={ich} mandant={mandant} melden={melden} onAnzahl={setAnzahlTagebuch} />
        )}
        {reiter === 'personen' && <Personen firma={firma} aktion={aktion} />}
        {reiter === 'verkaeufe' && (<>
          {darfNeu && <div className="knopfzeile"><button className="btn klein" onClick={() => setNeu('verkauf')}>+ Verkauf</button></div>}
          {!verkaeufe.length ? <p className="leer">Keine Verkäufe.</p> : <div className="tabellenrahmen"><VerkaeufeTabelle zeilen={verkaeufe} onOeffnen={onVerkauf} /></div>}
        </>)}
        {reiter === 'anfragen' && (<>
          {darfNeu && <div className="knopfzeile"><button className="btn klein" onClick={() => setNeu('anfrage')}>+ Anfrage</button></div>}
          {!anfragen.length ? <p className="leer">Keine Anfragen.</p> : <AnfragenTabelle zeilen={anfragen} onOeffnen={onAnfrage} />}
        </>)}
        {reiter === 'konten' && <Konten firma={firma} aktion={aktion} />}
        {reiter === 'freigaben' && <Freigaben firma={firma} mandanten={mandanten} aktion={aktion} />}
        {reiter === 'notiz' && <p className="notiz">{firma.notiz || <span className="mu">Keine Notiz.</span>}</p>}
      </div>
      {neu === 'verkauf' && mandant && <NeuerVerkauf mandant={mandant} firmaVorgabe={firma.id} onAbbrechen={() => setNeu(null)}
        onAngelegt={(v) => { setNeu(null); melden('Verkauf angelegt'); onVerkauf(v); }} />}
      {neu === 'anfrage' && mandant && <AnfrageDialog mandant={mandant} firmaVorgabe={firma.id} onAbbrechen={() => setNeu(null)}
        onGespeichert={(a) => { setNeu(null); melden('Anfrage angelegt'); onAnfrage(a); }} />}
    </section>
  );
}

type Aktion = (fn: () => Promise<unknown>, ok: string) => Promise<boolean>;

function Personen({ firma, aktion }: { firma: Firma; aktion: Aktion }) {
  const [neu, setNeu] = useState(false);

  async function anlegen(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const werte = Object.fromEntries(new FormData(e.currentTarget));
    if (await aktion(() => api('POST', `/firmen/${firma.id}/personen`, werte), 'Person angelegt')) setNeu(false);
  }

  return (
    <>
      {firma.rechte.personen_anlegen && !neu && <button className="btn klein" onClick={() => setNeu(true)}>+ Person</button>}
      {neu && (
        <form className="inline" onSubmit={anlegen}>
          <select name="anrede" aria-label="Anrede" defaultValue=""><option value="">–</option><option>Frau</option><option>Herrn</option></select>
          <input name="vorname" placeholder="Vorname" aria-label="Vorname" />
          <input name="nachname" placeholder="Nachname *" aria-label="Nachname" required />
          <input name="funktion" placeholder="Funktion" aria-label="Funktion" />
          <input name="telefon" placeholder="Telefon" aria-label="Telefon" />
          <input name="email" type="email" placeholder="E-Mail" aria-label="E-Mail" />
          <button className="btn pri klein">Speichern</button>
          <button type="button" className="btn klein" onClick={() => setNeu(false)}>Abbrechen</button>
        </form>
      )}
      {!firma.personen.length ? <p className="leer">Keine Kontaktpersonen.</p> : (
        <table>
          <thead><tr><th>Name</th><th>Funktion</th><th>Telefon</th><th>E-Mail</th><th></th></tr></thead>
          <tbody>
            {firma.personen.map((p) => (
              <tr key={p.id} className={p.ausgeschieden ? 'aus' : ''}>
                <td>{[p.anrede, p.vorname, p.nachname].filter(Boolean).join(' ')}{p.ausgeschieden && ' (ausgeschieden)'}</td>
                <td>{p.funktion}</td>
                <td>{p.telefon}{p.mobil && <><br />{p.mobil}</>}</td>
                <td><MailLink email={p.email} /></td>
                <td className="rechts">
                  {p.bearbeiten && (
                    <button className="lnk" onClick={() => aktion(() => api('PATCH', `/personen/${p.id}`, { ausgeschieden: !p.ausgeschieden }),
                      p.ausgeschieden ? 'Wieder aktiv' : 'Als ausgeschieden markiert')}>
                      {p.ausgeschieden ? 'Reaktivieren' : 'Ausgeschieden'}
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  );
}

function Konten({ firma, aktion }: { firma: Firma; aktion: Aktion }) {
  const [neu, setNeu] = useState(false);
  const darf = firma.rechte.personen_anlegen;

  async function anlegen(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const werte = Object.fromEntries(new FormData(e.currentTarget));
    if (await aktion(() => api('POST', `/firmen/${firma.id}/kundenkonten`, werte), 'Kundenkonto angelegt')) setNeu(false);
  }

  return (
    <>
      <p className="mu hinweis">Debitoren aus NAV: je Gesellschaft und Sortimentsbereich ein Konto. Die Übertragung nach NAV folgt in einem späteren Schritt.</p>
      {darf && !neu && <button className="btn klein" onClick={() => setNeu(true)}>+ Kundenkonto</button>}
      {neu && (
        <form className="inline" onSubmit={anlegen}>
          <input name="nummer" placeholder="Debitorennummer *" aria-label="Debitorennummer" required />
          <select name="gesellschaft" aria-label="Gesellschaft" required defaultValue="">
            <option value="" disabled>Gesellschaft *</option><option>AR</option><option>R&amp;S</option><option>MS</option>
          </select>
          <input name="bereich" placeholder="Sortimentsbereich" aria-label="Sortimentsbereich" />
          <input name="preisliste" placeholder="Preisliste" aria-label="Preisliste" />
          <button className="btn pri klein">Speichern</button>
          <button type="button" className="btn klein" onClick={() => setNeu(false)}>Abbrechen</button>
        </form>
      )}
      {!firma.kundenkonten.length ? <p className="leer">Keine Kundenkonten.</p> : (
        <table>
          <thead><tr><th>Nummer</th><th>Gesellschaft</th><th>Bereich</th><th>Preisliste</th><th></th></tr></thead>
          <tbody>
            {firma.kundenkonten.map((k) => (
              <tr key={k.id}>
                <td>{k.nummer}</td><td>{k.gesellschaft}</td><td>{k.bereich}</td><td>{k.preisliste}</td>
                <td className="rechts">{firma.rechte.loeschen && (
                  <button className="lnk" onClick={() => confirm(`Kundenkonto ${k.nummer} entfernen?`) &&
                    aktion(() => api('DELETE', `/kundenkonten/${k.id}`), 'Kundenkonto entfernt')}>Entfernen</button>
                )}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  );
}

function Freigaben({ firma, mandanten, aktion }: { firma: Firma; mandanten: Mandant[]; aktion: Aktion }) {
  const [alle, setAlle] = useState<Mandant[]>(mandanten);
  useEffect(() => { api<Mandant[]>('GET', '/mandanten').then(setAlle).catch(() => undefined); }, []);
  const ziele = alle.filter((m) => m.id !== firma.mandant_id);

  async function freigeben(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    await aktion(() => api('POST', '/freigaben', {
      typ: 'firma', datensatz_id: firma.id, an_mandant: f.get('an_mandant'),
      recht: f.get('recht'), inkl_personen: f.get('inkl_personen') === 'on',
    }), 'Freigabe gespeichert');
  }

  return (
    <>
      <p className="mu hinweis">Eine Freigabe macht diese Firma in einem anderen Mandanten sichtbar. Sie bleibt im Eigentum von {firma.mandant_kurz}.</p>
      {firma.rechte.freigeben && ziele.length > 0 && (
        <form className="inline" onSubmit={freigeben}>
          <select name="an_mandant" aria-label="Ziel-Mandant" required>
            {ziele.map((m) => <option key={m.id} value={m.id}>an {m.kurz} – {m.name}</option>)}
          </select>
          <select name="recht" aria-label="Recht" defaultValue="lesen">
            <option value="lesen">lesen</option><option value="bearbeiten">bearbeiten</option>
          </select>
          <label className="schalter"><input type="checkbox" name="inkl_personen" defaultChecked /> inkl. Kontaktpersonen</label>
          <button className="btn pri klein">Freigeben</button>
        </form>
      )}
      {!firma.freigaben.length ? <p className="leer">Nicht freigegeben.</p> : (
        <table>
          <thead><tr><th>An</th><th>Recht</th><th>Personen</th><th>Erteilt</th><th></th></tr></thead>
          <tbody>
            {firma.freigaben.map((g) => (
              <tr key={g.id}>
                <td>{g.an_kurz} – {g.an_name}</td><td>{g.recht}</td><td>{g.inkl_personen ? 'ja' : 'nein'}</td>
                <td>{datum(g.erteilt_am)}{g.erteilt_von ? ` · ${g.erteilt_von}` : ''}</td>
                <td className="rechts">{firma.rechte.freigeben && (
                  <button className="lnk" onClick={() => aktion(() => api('DELETE', `/freigaben/${g.id}`), 'Freigabe widerrufen')}>Widerrufen</button>
                )}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  );
}
