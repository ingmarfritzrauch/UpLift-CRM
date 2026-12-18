import { useCallback, useEffect, useState } from 'react';
import { Reiterleiste, useReiterSortierer } from './Reiter';
import {
  api, ApiFehler, ApiSchluessel, EXTERN_ROLLEN, ExternKonto, ExternRolle, ExternStatus, Kollektion, Lizenz, Mandant, Medienliste, Medium,
  Nutzungslizenz, ShopDownload, shopBildHochladen, ShopVerwaltung, WebsiteTermine,
} from './api';
import './einstellungen.css';
import { Menue } from './Menue';
import { Briefbogen } from './Briefbogen';
import { SharePoint } from './SharePoint';
import { Pixxio } from './Pixxio';
import { MailLink } from './Links';
import { MarkenVerwaltung } from './Marken';
import { BetreuungRegeln } from './Betreuung';
import { Konten } from './Konten';
import './anmeldung.css';

const fehlertext = (e: unknown) => (e instanceof ApiFehler ? e.message : 'Aktion fehlgeschlagen');
const zeit = (s: string | null) => (s ? new Date(s).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' }) : '–');
type Reiter = 'shop' | 'einbindung' | 'nutzung' | 'externe' | 'schnittstelle' | 'verkostungen' | 'marken' | 'briefbogen' | 'sharepoint' | 'pixxio' | 'betreuung' | 'menue' | 'konten';

/**
 * Einstellungen je Mandant: Medien-Shop (Aussehen, Kollektionen, Einbindung in die eigene Website), Nutzungslizenz und Downloads,
 * Konten für Externe (Portal) und die Foto-Schnittstelle für NAV. Ändern dürfen Mandantenleiter und Administratoren.
 */
export function Einstellungen({ mandant, melden, onMenueGeaendert, start }: {
  mandant: Mandant; melden: (s: string) => void; onMenueGeaendert: () => void; start?: string;
}) {
  const reiterSortiert = useReiterSortierer('einstellungen');
  const [reiter, setReiter] = useState<Reiter>((start as Reiter | undefined) ?? 'shop');
  const [medien, setMedien] = useState<Medienliste | null>(null);
  const [lizenzen, setLizenzen] = useState<Lizenz[]>([]);
  const [shop, setShop] = useState<ShopVerwaltung | null>(null);
  const laden = useCallback(async () => {
    try {
      const [m, l, s] = await Promise.all([
        api<Medienliste>('GET', `/medien?mandant=${mandant.id}`),
        api<Lizenz[]>('GET', `/lizenzen?mandant=${mandant.id}`),
        api<ShopVerwaltung>('GET', `/extern/shop?mandant=${mandant.id}`),
      ]);
      setMedien(m); setLizenzen(l); setShop(s);
    } catch (e) { melden(fehlertext(e)); }
  }, [mandant.id, melden]);
  useEffect(() => { void laden(); }, [laden]);

  const imShop = (medien?.medien ?? []).filter((m) => m.shop && m.mandant_id === mandant.id);
  const reiterListe: [Reiter, string][] = [
    ['shop', 'Medien-Shop'], ['einbindung', 'Einbindung in die Website'], ['nutzung', 'Nutzungslizenz & Downloads'],
    ['externe', 'Externe & Portal'], ...(medien?.rechte.schnittstelle ? [['schnittstelle', 'Schnittstelle (NAV)'] as [Reiter, string]] : []),
    ['verkostungen', 'Verkostungen auf der Website'], ['marken', 'Marken'], ['briefbogen', 'Briefbogen & Fußzeile'], ['sharepoint', 'Belege in SharePoint'],
    ...(mandant.rolle === 'mandantenleiter' || mandant.rolle === 'administrator' ? [['pixxio', 'Übernahme aus pixx.io'] as [Reiter, string]] : []),
    ...(mandant.rolle === 'administrator' ? [['betreuung', 'SaInt'] as [Reiter, string]] : []),
    ...(mandant.rolle === 'mandantenleiter' || mandant.rolle === 'administrator' ? [['menue', 'Menüpunkte, Rechte & Benutzer'] as [Reiter, string]] : []),
    ...(mandant.rolle === 'administrator' ? [['konten', 'Konten & Anmeldung'] as [Reiter, string]] : []),
  ];
  return (
    <section className="einstellungen">
      <div className="kopfzeile">
        <div>
          <h1>Einstellungen</h1>
          <p className="mu">Für {mandant.name}: Medien-Shop gestalten und auf der eigenen Website einbinden, Zugänge für Kunden, Lieferanten,
            Fotografen und Agenturen, Schnittstelle zu NAV, SaInt (Betreuungsstatus), Menüpunkte je Rolle und Benutzer, Konten und Anmeldung.</p>
        </div>
      </div>
      <Reiterleiste ansicht="einstellungen" aktiv={reiter} onWahl={(k) => setReiter(k as Reiter)}
        reiter={reiterSortiert(reiterListe).map(([k, l]) => ({ key: k, inhalt: l }))} />
      <div className="reiterinhalt">
        {!shop ? <p className="leer">Lädt …</p> : <>
          {reiter === 'shop' && <ShopAussehen v={shop} medien={imShop} melden={melden} onGeaendert={laden} />}
          {reiter === 'einbindung' && <Einbindung v={shop} melden={melden} onGeaendert={laden} />}
          {reiter === 'nutzung' && <Nutzung mandant={mandant} medien={imShop} melden={melden} />}
          {reiter === 'externe' && <Externe mandant={mandant} lizenzen={lizenzen} melden={melden} />}
          {reiter === 'schnittstelle' && <Schnittstelle mandant={mandant} melden={melden} />}
          {reiter === 'marken' && <MarkenVerwaltung mandantId={mandant.id} kurz={mandant.kurz} melden={melden} />}
          {reiter === 'verkostungen' && <VerkostungenWebsite mandant={mandant} melden={melden} />}
          {reiter === 'briefbogen' && <Briefbogen mandant={mandant} melden={melden} />}
          {reiter === 'sharepoint' && <SharePoint mandant={mandant} melden={melden} />}
          {reiter === 'pixxio' && <Pixxio mandant={mandant} lizenzen={lizenzen} melden={melden} />}
          {reiter === 'betreuung' && <BetreuungRegeln mandantId={mandant.id} melden={melden} />}
          {reiter === 'konten' && <Konten mandant={mandant} melden={melden} />}
          {reiter === 'menue' && <Menue mandant={mandant} melden={melden} onGeaendert={onMenueGeaendert} />}
        </>}
      </div>
    </section>
  );
}

/** Aussehen wie ein Bildportal: Titelbild, Logo, Farbe, Begrüßung; Gäste; Kollektionen als Kacheln. */
function ShopAussehen({ v, medien, melden, onGeaendert }: {
  v: ShopVerwaltung; medien: Medium[]; melden: (s: string) => void; onGeaendert: () => Promise<void>;
}) {
  const e = v.einstellung;
  const [w, setW] = useState({ titel: e.titel ?? '', einleitung: e.einleitung ?? '', farbe: e.farbe ?? v.mandant.farbe ?? '#1d2bd8', aktiv: e.aktiv, gaeste: e.gaeste });
  const [stand, setStand] = useState(0);
  const [neu, setNeu] = useState({ name: '', schlagwort: '', beschreibung: '' });
  const darf = v.bearbeiten;
  const titel = w.titel || `Medien-Shop ${v.mandant.name}`;
  const kurz = v.mandant.kurz.toLowerCase();
  const bild = (art: 'logo' | 'hintergrund') => `/api/portal/bild/${kurz}/${art}?v=${stand}`;
  const geaendert = w.titel !== (e.titel ?? '') || w.einleitung !== (e.einleitung ?? '') || w.farbe !== (e.farbe ?? v.mandant.farbe ?? '#1d2bd8')
    || w.aktiv !== e.aktiv || w.gaeste !== e.gaeste;

  async function speichern() {
    try {
      await api('PUT', '/extern/shop', { mandant_id: v.mandant.id, titel: w.titel || null, einleitung: w.einleitung || null, farbe: w.farbe, aktiv: w.aktiv, gaeste: w.gaeste });
      melden('Shop gespeichert'); await onGeaendert();
    } catch (x) { melden(fehlertext(x)); }
  }
  async function hoch(art: 'logo' | 'hintergrund', f: File | undefined) {
    if (!f) return;
    try { await shopBildHochladen(v.mandant.id, art, f); setStand((s) => s + 1); melden(art === 'logo' ? 'Logo gespeichert' : 'Titelbild gespeichert'); await onGeaendert(); }
    catch (x) { melden(fehlertext(x)); }
  }
  async function weg(art: 'logo' | 'hintergrund') {
    try { await api('POST', `/extern/shop/${v.mandant.id}/bild/${art}/entfernen`); setStand((s) => s + 1); await onGeaendert(); } catch (x) { melden(fehlertext(x)); }
  }
  const zaehlen = (k: Kollektion) => medien.filter((m) => m.marke?.toLowerCase() === k.schlagwort.toLowerCase()
    || m.schlagwoerter.some((s) => s.toLowerCase() === k.schlagwort.toLowerCase())).length;

  return (<>
    <p className="mu" style={{ marginTop: 0 }}>So sieht der Shop für Ihre Kunden aus: großes Titelbild mit Logo und Suche, darunter Kollektionen und alle
      freigegebenen Medien. {!darf && 'Ändern dürfen Mandantenleiter und Administratoren.'}</p>
    <div className="shop-raster">
      <div>
        <h2 className="kh">Aussehen</h2>
        <div className="felder eng einspaltig">
          <label>Titel<input value={w.titel} placeholder={`Medien-Shop ${v.mandant.name}`} maxLength={120} disabled={!darf} onChange={(x) => setW({ ...w, titel: x.target.value })} /></label>
          <label>Begrüßung auf dem Titelbild<textarea rows={3} maxLength={2000} value={w.einleitung} disabled={!darf}
            placeholder="z. B. Produktfotos und Freisteller für unsere Handelspartner." onChange={(x) => setW({ ...w, einleitung: x.target.value })} /></label>
          <label>Akzentfarbe<span className="farbe"><input type="color" value={w.farbe} disabled={!darf} onChange={(x) => setW({ ...w, farbe: x.target.value })} /><code>{w.farbe}</code></span></label>
          <label className="haken"><input type="checkbox" checked={w.aktiv} disabled={!darf} onChange={(x) => setW({ ...w, aktiv: x.target.checked })} />
            Shop geöffnet</label>
          <label className="haken"><input type="checkbox" checked={w.gaeste} disabled={!darf} onChange={(x) => setW({ ...w, gaeste: x.target.checked })} />
            Gäste dürfen ohne Anmeldung stöbern (Herunterladen nur mit freigegebenem Konto)</label>
        </div>
        {darf && <div className="chips"><button className="btn pri" disabled={!geaendert} onClick={speichern}>Speichern</button>
          {geaendert && <button className="btn" onClick={() => setW({ titel: e.titel ?? '', einleitung: e.einleitung ?? '', farbe: e.farbe ?? v.mandant.farbe, aktiv: e.aktiv, gaeste: e.gaeste })}>Verwerfen</button>}</div>}
        <h2 className="kh">Logo und Titelbild</h2>
        <div className="bilder">
          {(['logo', 'hintergrund'] as const).map((art) => (
            <div key={art} className="bildfeld">
              <b>{art === 'logo' ? 'Logo' : 'Titelbild'}</b>
              <small className="mu">{art === 'logo' ? 'PNG mit transparentem Hintergrund, höchstens 1 MB' : 'Querformat, mind. 1920 px breit, höchstens 5 MB'}</small>
              {e[art] ? <img src={bild(art)} alt="" className={art} /> : <span className="leer">noch keins</span>}
              {darf && <div className="chips">
                <label className="btn klein">Hochladen<input type="file" accept="image/png,image/jpeg,image/webp" hidden
                  onChange={(x) => { const f = x.target.files?.[0]; x.target.value = ''; void hoch(art, f); }} /></label>
                {e[art] && <button className="btn klein" onClick={() => weg(art)}>Entfernen</button>}
              </div>}
            </div>
          ))}
        </div>
      </div>
      <div>
        <h2 className="kh">Vorschau</h2>
        <div className="shop-vorschau" style={{ '--sf': w.farbe } as React.CSSProperties}>
          <div className="held" style={e.hintergrund ? { backgroundImage: `url("${bild('hintergrund')}")` } : undefined}>
            {e.logo && <img src={bild('logo')} alt="" />}
            <b>{titel}</b>
            {w.einleitung && <span>{w.einleitung}</span>}
            <i className="suchleiste">Wonach suchen Sie? <em>Suchen</em></i>
          </div>
          <div className="nav"><u>Übersicht</u>{v.kollektionen.map((k) => <span key={k.id}>{k.name}</span>)}</div>
          <div className="kacheln">{v.kollektionen.slice(0, 4).map((k) => <div key={k.id}><i /><b>{k.name}</b><small>{zaehlen(k) === 1 ? "1 Datei" : `${zaehlen(k)} Dateien`}</small></div>)}</div>
        </div>
        <p className="chips"><a className="btn klein" href={`${v.portal_pfad}`} target="_blank" rel="noreferrer">Shop öffnen ↗</a>
          {!w.aktiv && <span className="chip aus">geschlossen</span>}{w.gaeste && <span className="chip ok">Gäste willkommen</span>}
          <span className="chip">{medien.filter((m) => m.pruefung === 'ok' && ['ok', 'warn'].includes(m.rechte)).length} Medien sichtbar</span></p>
      </div>
    </div>

    <h2 className="kh">Kollektionen</h2>
    <p className="mu klein" style={{ marginTop: 0 }}>Kacheln auf der Startseite und Reiter in der Kopfleiste. Eine Kollektion zeigt alle Shop-Medien mit diesem
      Schlagwort oder dieser Marke.</p>
    <div className="tabellenrahmen"><table>
      <thead><tr><th>Name</th><th>Schlagwort oder Marke</th><th>Beschreibung</th><th className="rechts">Medien</th><th className="rechts">Reihenfolge</th><th></th></tr></thead>
      <tbody>
        {v.kollektionen.map((k) => <KollektionZeile key={k.id} k={k} anzahl={zaehlen(k)} darf={darf} melden={melden} onGeaendert={onGeaendert} />)}
        {darf && (
          <tr>
            <td><input value={neu.name} placeholder="z. B. Weihnachten" onChange={(x) => setNeu({ ...neu, name: x.target.value })} /></td>
            <td><input value={neu.schlagwort} placeholder="Weihnachten" onChange={(x) => setNeu({ ...neu, schlagwort: x.target.value })} /></td>
            <td><input value={neu.beschreibung} onChange={(x) => setNeu({ ...neu, beschreibung: x.target.value })} /></td>
            <td /><td />
            <td><button className="btn klein pri" disabled={!neu.name.trim() || !neu.schlagwort.trim()} onClick={async () => {
              try {
                await api('POST', '/extern/kollektionen', { mandant_id: v.mandant.id, ...neu, beschreibung: neu.beschreibung || null, reihenfolge: v.kollektionen.length + 1 });
                setNeu({ name: '', schlagwort: '', beschreibung: '' }); melden('Kollektion angelegt'); await onGeaendert();
              } catch (x) { melden(fehlertext(x)); }
            }}>+ Anlegen</button></td>
          </tr>
        )}
      </tbody>
    </table></div>
  </>);
}

function KollektionZeile({ k, anzahl, darf, melden, onGeaendert }: {
  k: Kollektion; anzahl: number; darf: boolean; melden: (s: string) => void; onGeaendert: () => Promise<void>;
}) {
  const aendern = async (feld: keyof Kollektion, wert: string | number) => {
    if (wert === k[feld]) return;
    try { await api('PATCH', `/extern/kollektionen/${k.id}`, { [feld]: wert }); await onGeaendert(); } catch (x) { melden(fehlertext(x)); }
  };
  if (!darf) return <tr><td>{k.name}</td><td>{k.schlagwort}</td><td>{k.beschreibung ?? '–'}</td><td className="rechts">{anzahl}</td><td className="rechts">{k.reihenfolge}</td><td /></tr>;
  return (
    <tr>
      <td><input defaultValue={k.name} onBlur={(x) => x.target.value.trim() && aendern('name', x.target.value.trim())} /></td>
      <td><input defaultValue={k.schlagwort} onBlur={(x) => x.target.value.trim() && aendern('schlagwort', x.target.value.trim())} /></td>
      <td><input defaultValue={k.beschreibung ?? ''} onBlur={(x) => aendern('beschreibung', x.target.value)} /></td>
      <td className="rechts">{anzahl}</td>
      <td className="rechts"><input type="number" className="zahl" defaultValue={k.reihenfolge} onBlur={(x) => aendern('reihenfolge', Number(x.target.value) || 0)} /></td>
      <td><button className="btn klein gefahr" onClick={async () => {
        if (!window.confirm(`Kollektion „${k.name}“ löschen? Die Medien bleiben im Shop.`)) return;
        try { await api('DELETE', `/extern/kollektionen/${k.id}`); melden('Kollektion gelöscht'); await onGeaendert(); } catch (x) { melden(fehlertext(x)); }
      }}>Löschen</button></td>
    </tr>
  );
}

/** HTML zum Einbinden: iframe (mit automatischer Höhe), Link, Knopf. Erlaubte Websites für den iframe. */
function Einbindung({ v, melden, onGeaendert }: { v: ShopVerwaltung; melden: (s: string) => void; onGeaendert: () => Promise<void> }) {
  const [domains, setDomains] = useState(v.einstellung.domains.join('\n'));
  const [art, setArt] = useState<'iframe' | 'link' | 'knopf'>('iframe');
  const kurz = v.mandant.kurz.toLowerCase();
  const url = `${window.location.origin}${v.portal_pfad}`;
  const farbe = v.einstellung.farbe ?? v.mandant.farbe ?? '#1d2bd8';
  const titel = v.einstellung.titel ?? `Medien-Shop ${v.mandant.name}`;
  const code = art === 'iframe'
    ? `<!-- Medien-Shop ${v.mandant.name}: eingebettet, Höhe passt sich an -->
<iframe src="${url}?einbettung=1" data-uplift-shop="${kurz}" title="${titel}"
  style="width:100%;height:900px;border:0" loading="lazy" allow="clipboard-write"></iframe>
<script src="${window.location.origin}/portal/einbetten.js" async></script>`
    : art === 'link'
      ? `<a href="${url}" target="_blank" rel="noopener">${titel}</a>`
      : `<a href="${url}" target="_blank" rel="noopener"
  style="display:inline-block;padding:12px 22px;border-radius:999px;background:${farbe};color:#fff;font:600 15px system-ui,sans-serif;text-decoration:none">
  Zum Medien-Shop
</a>`;
  const gespeichert = v.einstellung.domains.join('\n');
  return (<>
    <p className="mu" style={{ marginTop: 0 }}>Kopieren Sie den Code in Ihre Website (z. B. eine Seite „Downloads“ oder „Presse“). Der eingebettete Shop
      sieht aus wie unter <a href={v.portal_pfad} target="_blank" rel="noreferrer">{url}</a>, nur ohne großes Titelbild.</p>
    <div className="reiter klein" role="tablist">
      {([['iframe', 'Eingebettet (iframe)'], ['link', 'Textlink'], ['knopf', 'Knopf']] as const).map(([k, l]) =>
        <button key={k} role="tab" aria-selected={art === k} onClick={() => setArt(k)}>{l}</button>)}
    </div>
    <pre className="code einbettcode">{code}</pre>
    <div className="chips">
      <button className="btn pri" onClick={() => { void navigator.clipboard?.writeText(code); melden('HTML kopiert'); }}>HTML kopieren</button>
      <a className="btn" href={art === 'iframe' ? `${v.portal_pfad}?einbettung=1` : v.portal_pfad} target="_blank" rel="noreferrer">Ansehen ↗</a>
    </div>
    {art === 'iframe' && (<>
      <h2 className="kh">Websites, die den Shop einbetten dürfen</h2>
      <p className="mu klein" style={{ marginTop: 0 }}>Aus Sicherheitsgründen zeigen Browser den Shop nur auf diesen Websites im iframe an. Eine Adresse pro Zeile,
        z. B. https://www.ihre-firma.de. Hinweis: Manche Browser erlauben die Anmeldung im iframe nur eingeschränkt; Kunden können dann über
        „Anmelden“ den Shop im eigenen Fenster öffnen.</p>
      <textarea className="domains" rows={4} value={domains} disabled={!v.bearbeiten} placeholder="https://www.ihre-firma.de" onChange={(x) => setDomains(x.target.value)} />
      {v.bearbeiten && <div className="chips"><button className="btn pri" disabled={domains.trim() === gespeichert} onClick={async () => {
        try {
          await api('PUT', '/extern/shop', { mandant_id: v.mandant.id, domains: domains.split(/[\s,]+/).map((d) => d.trim()).filter(Boolean) });
          melden('Websites gespeichert'); await onGeaendert();
        } catch (x) { melden(fehlertext(x)); }
      }}>Websites speichern</button></div>}
      <h2 className="kh">Vorschau</h2>
      <iframe className="einbettvorschau" src={`${v.portal_pfad}?einbettung=1`} title="Vorschau des eingebetteten Shops" />
    </>)}
  </>);
}

/** Verkostungen auf der Website: öffentliche Adresse je Mandant ein- und ausschalten, Code zum Einbinden. */
function VerkostungenWebsite({ mandant, melden }: { mandant: Mandant; melden: (s: string) => void }) {
  const [w, setW] = useState<WebsiteTermine | null>(null);
  const [laeuft, setLaeuft] = useState(false);
  const laden = useCallback(async () => {
    try { setW(await api<WebsiteTermine>('GET', `/mandanten/${mandant.id}/website-termine`)); } catch (e) { melden(fehlertext(e)); }
  }, [mandant.id, melden]);
  useEffect(() => { void laden(); }, [laden]);
  if (!w) return <p className="mu">Lädt …</p>;
  const basis = `${window.location.origin}/api/v1/website/${w.kennung}/verkostungen`;
  const code = `<div data-uplift-verkostungen></div>\n<script src="${basis}.js" async></script>`;
  const kopieren = (t: string) => { void navigator.clipboard?.writeText(t); melden('Kopiert'); };
  async function speichern(neu: Partial<WebsiteTermine>) {
    setLaeuft(true);
    try {
      await api('PUT', `/mandanten/${mandant.id}/website-termine`, { aktiv: w!.aktiv, kennung: w!.kennung, ueberschrift: w!.ueberschrift, ...neu });
      melden('Gespeichert'); await laden();
    } catch (e) { melden(fehlertext(e)); }
    setLaeuft(false);
  }
  return (<>
    <p className="mu" style={{ marginTop: 0 }}>Termine mit der Terminart <b>Verkostung</b> und dem Haken <b>Auf der Website zeigen</b> erscheinen
      automatisch auf der Website von {mandant.kurz}. Öffentlich sind nur Titel, Datum, Uhrzeit, Ort, Name und Adresse der Firma (Markt)
      und der Text für die Website. Zurzeit {w.kommende === 1 ? 'ist 1 kommende Verkostung' : `sind ${w.kommende} kommende Verkostungen`} zum Veröffentlichen markiert.</p>
    <div className="karte">
      <label className="haken"><input type="checkbox" checked={w.aktiv} disabled={!w.darf_aendern || laeuft}
        onChange={(e) => void speichern({ aktiv: e.target.checked })} /> Verkostungen veröffentlichen</label>
      <div className="zwei" style={{ marginTop: 10 }}>
        <label>Kennung in der Adresse
          <input value={w.kennung} disabled={!w.darf_aendern} onChange={(e) => setW({ ...w, kennung: e.target.value.toLowerCase() })} />
        </label>
        <label>Überschrift
          <input value={w.ueberschrift} disabled={!w.darf_aendern} onChange={(e) => setW({ ...w, ueberschrift: e.target.value })} />
        </label>
      </div>
      {w.darf_aendern
        ? <button className="btn" disabled={laeuft} onClick={() => void speichern({})}>Speichern</button>
        : <small className="mu">Ändern dürfen Mandantenleiter und Administratoren.</small>}
      {w.geaendert_am && <small className="mu"> Zuletzt geändert {zeit(w.geaendert_am)} {w.geaendert_von_name}</small>}
    </div>
    {w.gespeichert && w.aktiv ? (<>
      <h2 className="kh">Auf der Website einbinden</h2>
      <p className="mu">Diesen Code an der Stelle der Seite einfügen, an der die Termine stehen sollen. Die Liste zeigt die kommenden 180 Tage
        und aktualisiert sich von selbst.</p>
      <pre className="code">{code}</pre>
      <button className="btn klein" onClick={() => kopieren(code)}>Code kopieren</button>
      <h2 className="kh">Weitere Adressen</h2>
      <pre className="code">{`JSON (für eigene Gestaltung):  ${basis}
Kalender zum Abonnieren:       ${basis}.ics
Zeitraum wählen:               ${basis}?von=2027-01-01&bis=2027-03-31`}</pre>
      <p><a href={basis} target="_blank" rel="noreferrer">Vorschau der Daten öffnen</a></p>
    </>) : <p className="mu">Sobald die Veröffentlichung eingeschaltet und gespeichert ist, steht hier der Code zum Einbinden.</p>}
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
            <td><b>{k.name}</b>{k.firma && <> · {k.firma}</>}<div className="mu klein"><MailLink email={k.email} />{k.telefon && ` · ${k.telefon}`}</div>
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

/** Unsere Nutzungslizenz (Fassungen) und wer was mit welcher Lizenz heruntergeladen hat. */
function Nutzung({ mandant, medien, melden }: { mandant: Mandant; medien: Medium[]; melden: (s: string) => void }) {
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
            <td>{d.konto_name}{d.konto_firma && ` · ${d.konto_firma}`}<div className="mu klein"><MailLink email={d.konto_email} /></div></td>
            <td>{d.medium_titel}</td>
            <td>Nutzungslizenz F. {d.nutzungslizenz_version}<div className="mu klein">{d.medienlizenzen.map((l) => l.bezeichnung).join(', ') || '–'}</div></td>
            <td>{d.zweck ?? '–'}</td><td className="rechts">{d.downloads}</td>
          </tr>))}</tbody>
      </table></div>
    )}
  </>);
}
