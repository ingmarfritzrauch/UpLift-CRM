import { BadGatewayException, BadRequestException, ServiceUnavailableException } from '@nestjs/common';

/**
 * Belege in SharePoint (Microsoft Graph, nur Anwendungsrechte).
 *
 * Eine App-Registrierung in Entra ID (MS_CLIENT_ID, MS_CLIENT_SECRET) mit der Berechtigung Sites.Selected. Der Admin des
 * Microsoft-365-Tenants eines Mandanten gibt der App Schreibrecht für genau eine Website; mehr sieht die App nicht. Jeder
 * Mandant hinterlegt unter Einstellungen → SharePoint seinen Tenant, die Website und die Bibliothek (app.mandant_sharepoint).
 *
 * Dateien kommen nach <Ordner>/<Jahr>/<Monat>/<Kurz-ID>_<Dateiname>. Uplift speichert Tenant, Laufwerk und Element-ID und die
 * Prüfsumme; beim Abruf wird die Prüfsumme verglichen, damit eine in SharePoint veränderte Datei auffällt.
 *
 * MS_LOGIN_URL und MS_GRAPH_URL ändern die Adressen von Microsoft (nur für Tests).
 */

export const sharepointBereit = (env = process.env) => !!(env.MS_CLIENT_ID && env.MS_CLIENT_SECRET);

const login = () => (process.env.MS_LOGIN_URL || 'https://login.microsoftonline.com').replace(/\/$/, '');
const graphBasis = () => `${(process.env.MS_GRAPH_URL || 'https://graph.microsoft.com').replace(/\/$/, '')}/v1.0`;

/** Kleine Dateien in einem Aufruf, größere in Teilen (Graph: höchstens 4 MB je Aufruf, Teile in Vielfachen von 320 KiB). */
const EINFACH_MAX = 4 * 1024 * 1024;
const TEIL = 10 * 320 * 1024;

const tokens = new Map<string, { token: string; bis: number }>();

async function token(tenant: string): Promise<string> {
  if (!sharepointBereit()) {
    throw new ServiceUnavailableException('SharePoint ist auf dem Server nicht eingerichtet (MS_CLIENT_ID und MS_CLIENT_SECRET fehlen).');
  }
  const t = tokens.get(tenant);
  if (t && t.bis > Date.now()) return t.token;
  const res = await fetch(`${login()}/${encodeURIComponent(tenant)}/oauth2/v2.0/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: process.env.MS_CLIENT_ID!, client_secret: process.env.MS_CLIENT_SECRET!,
      scope: 'https://graph.microsoft.com/.default', grant_type: 'client_credentials',
    }),
  }).catch(() => { throw new BadGatewayException('Microsoft-Anmeldung nicht erreichbar.'); });
  const d = (await res.json().catch(() => ({}))) as { access_token?: string; expires_in?: number; error_description?: string };
  if (!res.ok || !d.access_token) {
    throw new BadGatewayException(`Anmeldung bei Microsoft für diesen Tenant fehlgeschlagen. Ist die App im Tenant zugelassen?${
      d.error_description ? ` (${d.error_description.split('\n')[0].slice(0, 200)})` : ''}`);
  }
  tokens.set(tenant, { token: d.access_token, bis: Date.now() + Math.max(60, (d.expires_in ?? 3600) - 120) * 1000 });
  return d.access_token;
}

type Optionen = { body?: BodyInit; json?: unknown; typ?: string; redirect?: RequestRedirect };

/** Graph-Aufruf mit dem Anwendungstoken des Tenants (auch für das Belegpostfach, siehe maileingang.ts). */
export const graphAufruf = (tenant: string, methode: string, pfad: string, o: Optionen = {}) => graph(tenant, methode, pfad, o);

async function graph(tenant: string, methode: string, pfad: string, o: Optionen = {}): Promise<Response> {
  const headers: Record<string, string> = { authorization: `Bearer ${await token(tenant)}` };
  let body = o.body;
  if (o.json !== undefined) { headers['content-type'] = 'application/json'; body = JSON.stringify(o.json); }
  if (o.typ) headers['content-type'] = o.typ;
  return fetch(`${graphBasis()}${pfad}`, { method: methode, headers, body, redirect: o.redirect })
    .catch(() => { throw new BadGatewayException('SharePoint nicht erreichbar.'); });
}

async function fehler(res: Response, was: string): Promise<never> {
  const d = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
  const grund = res.status === 403 || res.status === 401
    ? 'Kein Zugriff. Der Admin des Microsoft-365-Tenants muss der App für diese Website Schreibrecht geben (Sites.Selected).'
    : res.status === 404 ? 'Nicht gefunden.' : res.status === 429 || res.status === 503 ? 'SharePoint ist gerade überlastet, bitte gleich noch einmal.'
      : (d?.error?.message ?? `Fehler ${res.status}`).slice(0, 200);
  throw new BadGatewayException(`${was}: ${grund}`);
}

/** Website-Adresse und Bibliotheksname in die IDs für Graph auflösen. */
export async function websiteAufloesen(tenant: string, website: string, bibliothek: string) {
  let u: URL;
  try { u = new URL(website); } catch { throw new BadRequestException('Bitte die Adresse der SharePoint-Website angeben (https://….sharepoint.com/sites/…).'); }
  if (u.protocol !== 'https:' || !/^[a-z0-9-]+(\.[a-z0-9-]+)*\.sharepoint\.com$/i.test(u.hostname)) {
    throw new BadRequestException('Die Adresse muss eine SharePoint-Website sein (https://….sharepoint.com/sites/…).');
  }
  const pfad = u.pathname.replace(/\/+$/, '').replace(/\/(Forms\/AllItems\.aspx|SitePages\/.*|_layouts\/.*)$/i, '');
  const s = await graph(tenant, 'GET', `/sites/${u.hostname}${pfad ? `:${pfad.split('/').map(encodeURIComponent).join('/')}` : ''}?$select=id,webUrl`);
  if (!s.ok) await fehler(s, 'Website');
  const site = (await s.json()) as { id: string; webUrl: string };
  const d = await graph(tenant, 'GET', `/sites/${encodeURIComponent(site.id)}/drives?$select=id,name,webUrl`);
  if (!d.ok) await fehler(d, 'Bibliotheken der Website');
  const drives = ((await d.json()) as { value: { id: string; name: string; webUrl: string }[] }).value ?? [];
  const name = bibliothek.trim().toLowerCase();
  const drive = drives.find((x) => x.name.toLowerCase() === name || decodeURIComponent(x.webUrl).toLowerCase().endsWith(`/${name}`));
  if (!drive) {
    throw new BadRequestException(`Bibliothek „${bibliothek}“ nicht gefunden. Vorhanden: ${drives.map((x) => x.name).join(', ') || 'keine'}.`);
  }
  return { site_id: site.id, drive_id: drive.id, drive_url: drive.webUrl };
}

/** Prüft, ob die Bibliothek erreichbar ist. */
export async function bibliothekPruefen(tenant: string, drive: string) {
  const r = await graph(tenant, 'GET', `/drives/${encodeURIComponent(drive)}?$select=id,name,webUrl`);
  if (!r.ok) await fehler(r, 'Bibliothek');
  return (await r.json()) as { id: string; name: string; webUrl: string };
}

/** Name, den SharePoint erlaubt: ohne " * : < > ? / \ | # % und ohne Punkt oder Leerzeichen am Rand. */
export function spName(n: string) {
  const t = n.replace(/["*:<>?/\\|#%\u0000-\u001f]+/g, '_').replace(/^[\s.]+|[\s.]+$/g, '').slice(0, 150);
  return t || 'Beleg';
}

const pfadKodieren = (p: string) => p.split('/').filter(Boolean).map((x) => encodeURIComponent(spName(x))).join('/');

export type SpOrt = { tenant_id: string; drive_id: string; ordner: string };

/** Datei hochladen; ein vorhandener gleichnamiger Eintrag wird nicht überschrieben. */
export async function spHochladen(ort: SpOrt, id: string, dateiName: string, inhalt: Buffer, mime: string) {
  const jetzt = new Date();
  const pfad = pfadKodieren(`${ort.ordner}/${jetzt.getFullYear()}/${String(jetzt.getMonth() + 1).padStart(2, '0')}/${id.slice(0, 8)}_${dateiName}`);
  const drive = encodeURIComponent(ort.drive_id);
  let ergebnis: Response;
  if (inhalt.length <= EINFACH_MAX) {
    ergebnis = await graph(ort.tenant_id, 'PUT', `/drives/${drive}/root:/${pfad}:/content?@microsoft.graph.conflictBehavior=fail`,
      { body: new Uint8Array(inhalt), typ: mime });
  } else {
    const s = await graph(ort.tenant_id, 'POST', `/drives/${drive}/root:/${pfad}:/createUploadSession`,
      { json: { item: { '@microsoft.graph.conflictBehavior': 'fail' } } });
    if (!s.ok) await fehler(s, 'Upload nach SharePoint');
    const { uploadUrl } = (await s.json()) as { uploadUrl: string };
    ergebnis = new Response(null, { status: 500 });
    for (let von = 0; von < inhalt.length; von += TEIL) {
      const teil = inhalt.subarray(von, Math.min(von + TEIL, inhalt.length));
      // Die Upload-Adresse ist vorab berechtigt; sie bekommt kein Token.
      ergebnis = await fetch(uploadUrl, {
        method: 'PUT', body: new Uint8Array(teil),
        headers: { 'content-range': `bytes ${von}-${von + teil.length - 1}/${inhalt.length}` },
      }).catch(() => { throw new BadGatewayException('SharePoint nicht erreichbar.'); });
      if (!ergebnis.ok) {
        await fetch(uploadUrl, { method: 'DELETE' }).catch(() => undefined);
        break;
      }
    }
  }
  if (!ergebnis.ok) await fehler(ergebnis, 'Upload nach SharePoint');
  const item = (await ergebnis.json()) as { id: string; webUrl?: string };
  return { item_id: item.id, url: item.webUrl ?? null };
}

/** Datei aus SharePoint holen (Graph leitet auf eine vorab berechtigte Download-Adresse um). */
export async function spLesen(tenant: string, drive: string, item: string): Promise<Buffer> {
  const r = await graph(tenant, 'GET', `/drives/${encodeURIComponent(drive)}/items/${encodeURIComponent(item)}/content`, { redirect: 'manual' });
  let res = r;
  const ziel = r.headers.get('location');
  if (r.status >= 300 && r.status < 400 && ziel) {
    res = await fetch(ziel).catch(() => { throw new BadGatewayException('SharePoint nicht erreichbar.'); });
  }
  if (!res.ok) await fehler(res, 'Beleg aus SharePoint');
  return Buffer.from(await res.arrayBuffer());
}

/** Datei in SharePoint löschen (landet dort im Papierkorb bzw. unter Aufbewahrung). */
export async function spLoeschen(tenant: string, drive: string, item: string) {
  const r = await graph(tenant, 'DELETE', `/drives/${encodeURIComponent(drive)}/items/${encodeURIComponent(item)}`);
  if (!r.ok && r.status !== 404) await fehler(r, 'Löschen in SharePoint');
}
