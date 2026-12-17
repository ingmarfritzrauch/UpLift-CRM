import { Controller, Get, Header, Param, Res } from '@nestjs/common';
import type { Response } from 'express';
import { DbService } from './db.service';

/**
 * Die Portal-Seite für Externe als eigenständige HTML-Seite (ohne die interne Oberfläche):
 *   /portal/<kürzel>              z. B. /portal/ol für Oberland GmbH
 *   /portal/<kürzel>?einbettung=1 kompakte Ansicht für den iframe auf der eigenen Website
 * Kunden stöbern im Medien-Shop (Startbild, Suche, Kollektionen, Detailansicht, Sammelkorb) und laden nach
 * Bestätigung der Nutzungslizenz herunter. Lieferanten, Fotografen und Agenturen laden hoch.
 * Aussehen (Titel, Farbe, Logo, Titelbild) stellt jeder Mandant in den Einstellungen ein.
 * Skript und Stile liegen unter /portal/portal.js und /portal/portal.css (die Sicherheitsrichtlinie erlaubt kein eingebettetes Skript).
 */

const SEITE = `<!DOCTYPE html>
<html lang="de">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>Medien-Shop</title>
<link rel="stylesheet" href="/portal/portal.css">
</head>
<body>
<div id="app"><p class="laedt">Lädt …</p></div>
<script src="/portal/portal.js"></script>
</body>
</html>`;

const STIL = `
:root{color-scheme:light dark;--bg:light-dark(#fff,#111318);--pn:light-dark(#f3f4f7,#181b22);--ln:light-dark(#e1e4ea,#2b303b);--ink:light-dark(#16181d,#eceef3);--mu:light-dark(#646b7a,#9aa1b1);--mf:#1d2bd8;--ok:#1f8a4c;--warn:#c27c0e;--bad:#b4232c}
*{box-sizing:border-box}
html{scroll-behavior:smooth}
body{margin:0;background:var(--pn);color:var(--ink);font:15px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif}
button,input,select,textarea{font:inherit;color:inherit}
a{color:var(--mf)}
.laedt{padding:40px;text-align:center;color:var(--mu)}
.mu{color:var(--mu)}.fehler{color:var(--bad)}.ok{color:var(--ok)}
.btn{border:1px solid var(--ln);background:var(--bg);border-radius:8px;padding:8px 14px;cursor:pointer;display:inline-flex;align-items:center;gap:6px;text-decoration:none;color:var(--ink)}
.btn:hover{border-color:var(--mf)}
.btn.pri{background:var(--mf);border-color:var(--mf);color:#fff}
.btn.pri:disabled{background:var(--ln);border-color:var(--ln);color:var(--mu);cursor:default}
.btn.klein{padding:4px 10px;font-size:13px}
.link{border:0;background:none;color:var(--mf);padding:0;cursor:pointer;text-decoration:underline}
input,select,textarea{background:var(--bg);border:1px solid var(--ln);border-radius:8px;padding:9px 11px;width:100%}
input:focus,select:focus,textarea:focus{outline:2px solid var(--mf);outline-offset:-1px}
label.f{display:flex;flex-direction:column;gap:4px;font-size:13px;color:var(--mu);margin-bottom:12px}
label.check{display:flex;gap:8px;align-items:flex-start;margin:10px 0;color:var(--ink)}
label.check input{width:auto;margin-top:3px}
/* Startbild */
.held{position:relative;min-height:62vh;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;color:#fff;padding:40px 20px;
  background:linear-gradient(160deg,var(--mf),#0b0d12);background-size:cover;background-position:center}
.held.bild::before{content:"";position:absolute;inset:0;background:linear-gradient(180deg,rgb(0 0 0/.15),rgb(0 0 0/.45))}
.held>*{position:relative}
.held img.logo{max-height:96px;max-width:240px;margin-bottom:18px;filter:drop-shadow(0 2px 8px rgb(0 0 0/.35))}
.held h1{font-size:clamp(26px,4vw,44px);margin:0 0 10px;font-weight:600;text-shadow:0 2px 12px rgb(0 0 0/.4)}
.held p{max-width:720px;margin:0 auto 22px;font-size:17px;text-shadow:0 1px 8px rgb(0 0 0/.4)}
.held .suche{width:min(640px,100%);display:flex;background:#fff;border-radius:999px;padding:4px 4px 4px 18px;box-shadow:0 8px 30px rgb(0 0 0/.25)}
.held .suche input{border:0;background:none;color:#16181d;padding:10px 0}
.held .suche input:focus{outline:none}
.held .suche button{border:0;background:var(--mf);color:#fff;border-radius:999px;padding:0 22px;cursor:pointer}
.held .runter{position:absolute;bottom:14px;left:50%;transform:translateX(-50%);color:#fff;font-size:26px;text-decoration:none;opacity:.85}
.eingebettet .held{min-height:0;padding:28px 16px}
.eingebettet .held h1{font-size:24px}.eingebettet .held p,.eingebettet .held .runter{display:none}
/* Kopfleiste */
.kopf{position:sticky;top:0;z-index:20;background:var(--bg);border-bottom:1px solid var(--ln)}
.kopf .zeile{max-width:1280px;margin:0 auto;display:flex;align-items:center;gap:12px;padding:10px 20px}
.kopf .marke{display:flex;align-items:center;gap:10px;font-weight:600;white-space:nowrap;cursor:pointer;background:none;border:0;padding:0}
.kopf .marke img{height:30px;max-width:110px;object-fit:contain}
.kopf .marke .kz{width:30px;height:30px;border-radius:8px;background:var(--mf);color:#fff;display:grid;place-items:center;font-size:12px;font-weight:800}
.kopf .sk{flex:1;max-width:520px;margin-left:auto}
.kopf .sk input{border-radius:999px;padding:7px 14px}
.kopf .rechts{display:flex;gap:8px;align-items:center;margin-left:auto}
.zahl{background:var(--mf);color:#fff;border-radius:999px;font-size:11px;padding:0 6px;min-width:18px;text-align:center}
.kollnav{max-width:1280px;margin:0 auto;display:flex;gap:4px;overflow-x:auto;padding:0 16px;scrollbar-width:thin}
.kollnav button{border:0;background:none;padding:10px 12px;white-space:nowrap;cursor:pointer;color:var(--mu);border-bottom:2px solid transparent}
.kollnav button[aria-current=true]{color:var(--ink);border-bottom-color:var(--mf);font-weight:600}
@media(max-width:700px){.kopf .zeile{flex-wrap:wrap}.kopf .sk{order:3;max-width:none;flex-basis:100%}.kopf .marke span{display:none}}
main{max-width:1280px;margin:0 auto;padding:22px 20px 60px}
h2{font-size:18px;margin:8px 0 14px;font-weight:600}
.leiste{display:flex;flex-wrap:wrap;gap:10px;align-items:center;margin:26px 0 14px}
.leiste h2{margin:0;margin-right:auto}
.leiste select{width:auto}
/* Kollektionen */
.koll{display:grid;grid-template-columns:repeat(auto-fill,minmax(230px,1fr));gap:16px}
.kk{background:var(--bg);border:1px solid var(--ln);border-radius:12px;overflow:hidden;cursor:pointer;text-align:left;padding:0;display:flex;flex-direction:column}
.kk:hover{box-shadow:0 6px 20px rgb(0 0 0/.08);border-color:var(--mf)}
.kk .mosaik{aspect-ratio:4/3;display:grid;grid-template-columns:1fr 1fr;grid-template-rows:1fr 1fr;gap:2px;background:var(--pn)}
.kk .mosaik img{width:100%;height:100%;object-fit:cover;display:block}
.kk .mosaik.eins img{grid-column:1/-1;grid-row:1/-1}
.kk .txt{padding:10px 12px}.kk b{display:block}.kk small{color:var(--mu)}
/* Raster */
.raster{display:grid;grid-template-columns:repeat(auto-fill,minmax(200px,1fr));gap:16px}
.karte{position:relative;background:var(--bg);border:1px solid var(--ln);border-radius:12px;overflow:hidden;display:flex;flex-direction:column}
.karte .bild{aspect-ratio:1;background:repeating-conic-gradient(var(--pn) 0 25%,var(--bg) 0 50%) 0 0/16px 16px;display:grid;place-items:center;cursor:zoom-in;border:0;padding:0;width:100%}
.karte .bild img{width:100%;height:100%;object-fit:contain;-webkit-user-drag:none}
.karte .bild .typ{font-weight:700;color:var(--mu)}
.karte .txt{padding:8px 10px;font-size:13.5px;display:flex;justify-content:space-between;gap:6px}
.karte .txt span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.karte .aktionen{position:absolute;top:8px;right:8px;display:flex;gap:6px;opacity:0;transition:opacity .15s}
.karte:hover .aktionen,.karte:focus-within .aktionen,.karte .aktionen.an{opacity:1}
.rund{width:34px;height:34px;border-radius:50%;border:0;background:rgb(255 255 255/.92);color:#16181d;display:grid;place-items:center;cursor:pointer;box-shadow:0 2px 8px rgb(0 0 0/.2);font-size:16px}
.rund.an{background:var(--mf);color:#fff}
@media(hover:none){.karte .aktionen{opacity:1}}
.chips{display:flex;flex-wrap:wrap;gap:5px}.chip{font-size:12px;border-radius:99px;padding:1px 8px;background:var(--pn);border:1px solid var(--ln)}
.chip.ok{color:var(--ok)}.chip.warn{color:var(--warn)}.chip.bad{color:var(--bad)}
/* Detailansicht */
.detail{position:fixed;inset:0;z-index:50;display:grid;grid-template-columns:1fr 400px;background:var(--bg)}
.detail .buehne{position:relative;background:var(--pn);display:flex;flex-direction:column;min-height:0}
.detail .buehne .name{padding:16px;text-align:center;font-size:14px}
.detail .buehne .gross{flex:1;display:grid;place-items:center;padding:16px 64px;min-height:0}
.detail .buehne .gross img{width:100%;height:100%;object-fit:contain}
.detail .nav{position:absolute;top:50%;transform:translateY(-50%)}
.detail .nav.l{left:14px}.detail .nav.r{right:14px}
.detail .zaehler{padding:10px;text-align:center;font-size:13px;color:var(--mu)}
.detail aside{border-left:1px solid var(--ln);display:flex;flex-direction:column;min-height:0}
.detail aside .tabs{display:flex;border-bottom:1px solid var(--ln)}
.detail aside .tabs button{flex:1;border:0;background:none;padding:14px;cursor:pointer;color:var(--mu);border-bottom:2px solid transparent}
.detail aside .tabs button[aria-selected=true]{color:var(--ink);border-bottom-color:var(--mf);font-weight:600}
.detail aside .inhalt{flex:1;overflow:auto;padding:18px 20px}
.detail aside .fuss{padding:14px 20px;border-top:1px solid var(--ln);display:flex;gap:8px;justify-content:flex-end}
.detail dl{display:grid;grid-template-columns:auto 1fr;gap:6px 14px;margin:0;font-size:14px}
.detail dt{color:var(--mu)}.detail dd{margin:0}
.detail .zu{position:absolute;top:10px;right:10px;z-index:2}
@media(max-width:860px){.detail{grid-template-columns:1fr;grid-template-rows:45vh 1fr}.detail aside{border-left:0;border-top:1px solid var(--ln)}.detail .buehne .gross{padding:8px 50px}}
.lizenz{background:var(--pn);border-radius:10px;padding:10px 12px;font-size:13.5px;margin-bottom:10px}
.lizenztext{white-space:pre-wrap;max-height:260px;overflow:auto;background:var(--pn);border-radius:8px;padding:10px;font-size:13px}
/* Korb */
.korb{position:fixed;top:0;right:0;bottom:0;width:min(440px,100%);z-index:40;background:var(--bg);border-left:1px solid var(--ln);box-shadow:-10px 0 30px rgb(0 0 0/.15);display:flex;flex-direction:column}
.korb header{display:flex;align-items:center;padding:14px 18px;border-bottom:1px solid var(--ln)}
.korb header h2{margin:0;margin-right:auto}
.korb .liste{flex:1;overflow:auto;padding:10px 18px}
.korb .pos{display:flex;gap:10px;align-items:center;padding:8px 0;border-bottom:1px solid var(--ln)}
.korb .pos img,.korb .pos .typ{width:56px;height:56px;object-fit:contain;background:var(--pn);border-radius:6px;display:grid;place-items:center;font-size:11px}
.korb .pos div{flex:1;min-width:0;font-size:14px}
.korb .fuss{padding:14px 18px;border-top:1px solid var(--ln)}
/* Anmeldung */
.tor{min-height:100vh;display:grid;grid-template-columns:minmax(0,1.15fr) minmax(380px,560px);background:var(--bg)}
.tor-marke{position:relative;color:#fff;padding:48px 52px;display:flex;flex-direction:column;justify-content:flex-end;gap:10px;
  background:linear-gradient(160deg,var(--mf),#0b0d12);background-size:cover;background-position:center;overflow:hidden}
.tor-marke.bild::before{content:"";position:absolute;inset:0;background:linear-gradient(180deg,rgb(0 0 0/.05) 30%,rgb(0 0 0/.65))}
.tor-marke>*{position:relative}
.tor-marke .logo-gross{position:absolute;top:40px;left:52px;max-height:84px;max-width:260px;object-fit:contain;filter:drop-shadow(0 2px 10px rgb(0 0 0/.35))}
.tor-marke .kz{position:absolute;top:40px;left:52px;width:64px;height:64px;border-radius:16px;background:rgb(255 255 255/.18);display:grid;place-items:center;font-weight:800;font-size:20px;font-style:normal}
.tor-marke h1{font-size:clamp(28px,3.6vw,46px);margin:0;font-weight:650;text-shadow:0 2px 14px rgb(0 0 0/.35)}
.tor-marke p{margin:0;max-width:560px;font-size:17px;opacity:.95}
.tor-marke ul.sicher{list-style:none;padding:0;margin:14px 0 0;display:flex;flex-wrap:wrap;gap:8px}
.tor-marke ul.sicher li{background:rgb(0 0 0/.28);backdrop-filter:blur(4px);border:1px solid rgb(255 255 255/.25);border-radius:999px;padding:4px 12px;font-size:13px}
.tor-form{display:grid;place-items:center;padding:36px 24px;border-top:6px solid var(--mf)}
.tor .box{background:var(--bg);width:min(420px,100%)}
.tor .box.breit{width:min(520px,100%)}
.tor h2{font-size:24px;margin:0 0 4px;font-weight:600}
.tor .unter{color:var(--mu);margin:0 0 20px}
.tor .schritt{display:inline-block;font-size:12px;font-weight:600;color:var(--mf);text-transform:uppercase;letter-spacing:.06em;margin-bottom:6px}
.tor ol.anleitung{padding-left:20px;margin:0 0 14px}.tor ol.anleitung li{margin-bottom:10px}
.tor .qr{display:flex;gap:16px;align-items:center;flex-wrap:wrap;margin:8px 0}
.tor .qr img{width:176px;height:176px;background:#fff;border-radius:10px;padding:6px;border:1px solid var(--ln)}
.tor code.geheim{font:600 14px/1.6 ui-monospace,Menlo,Consolas,monospace;background:var(--pn);border:1px solid var(--ln);border-radius:8px;padding:6px 10px;display:inline-block;word-break:break-all;user-select:all}
input.code{font:600 26px/1.2 ui-monospace,Menlo,Consolas,monospace;letter-spacing:.3em;text-align:center;padding:12px}
@media(max-width:860px){.tor{grid-template-columns:1fr}.tor-marke{min-height:260px;padding:28px}.tor-marke .logo-gross,.tor-marke .kz{top:24px;left:28px;max-height:60px}.tor-marke ul.sicher{display:none}}
.eingebettet .tor{min-height:0;grid-template-columns:1fr}.eingebettet .tor-marke{min-height:150px;padding:20px}.eingebettet .tor-marke ul.sicher,.eingebettet .tor-marke p{display:none}
/* Band mit Mandanten-Design über den Seiten für Eingeladene */
.band{position:relative;color:#fff;background:linear-gradient(160deg,var(--mf),#0b0d12);background-size:cover;background-position:center}
.band.bild::before{content:"";position:absolute;inset:0;background:linear-gradient(90deg,rgb(0 0 0/.6),rgb(0 0 0/.2))}
.band-in{position:relative;max-width:1280px;margin:0 auto;padding:34px 20px;display:flex;gap:22px;align-items:center}
.band-in img{max-height:64px;max-width:170px;object-fit:contain;background:rgb(255 255 255/.92);border-radius:10px;padding:8px}
.band h1{margin:0;font-size:clamp(22px,3vw,32px);font-weight:650}
.band p{margin:4px 0 0;opacity:.92}
.eingebettet .band-in{padding:18px 16px}
.kopf{border-top:4px solid var(--mf)}
.chip.marke{background:color-mix(in srgb,var(--mf) 12%,var(--bg));border-color:color-mix(in srgb,var(--mf) 35%,var(--ln));color:var(--mf);font-weight:600}
.zeilen{display:grid;grid-template-columns:1fr 1fr;gap:0 12px}@media(max-width:560px){.zeilen{grid-template-columns:1fr}}
.tor .breit-btn{width:100%;justify-content:center;padding:11px}
.tor .wege{display:flex;flex-direction:column;gap:6px;margin-top:14px;font-size:14px}
dialog{border:1px solid var(--ln);border-radius:14px;max-width:640px;width:calc(100% - 24px);background:var(--bg);color:var(--ink);padding:22px}
dialog::backdrop{background:rgb(0 0 0/.45)}
footer.fuss{max-width:1280px;margin:0 auto;padding:20px;color:var(--mu);font-size:13px;display:flex;gap:14px;flex-wrap:wrap}
/* Zusammenarbeit */
.vorgaenge{display:grid;grid-template-columns:repeat(auto-fill,minmax(300px,1fr));gap:14px}
button.vorgang{text-align:left;cursor:pointer;font:inherit;color:inherit;margin:0;border-left:5px solid var(--mf)}
button.vorgang:hover{border-color:var(--mf)}
button.vorgang h3{margin:8px 0 4px}
table.tab{width:100%;border-collapse:collapse;margin:8px 0 14px;font-size:14px}
table.tab th,table.tab td{border-bottom:1px solid var(--ln);padding:6px 8px;text-align:left}
table.tab .r{text-align:right}
.beitrag.wir{border-color:var(--mf)}
/* Uploads */
.ablage{border:2px dashed var(--ln);border-radius:12px;padding:26px;text-align:center;cursor:pointer;display:block;background:var(--bg)}
.ablage input{display:none}
.feld{background:var(--bg);border:1px solid var(--ln);border-radius:12px;padding:18px;margin-bottom:18px}
`;

const SKRIPT = String.raw`'use strict';
(function () {
  var teile = location.pathname.split('/').filter(Boolean);
  var kurz = (teile[1] || '').toLowerCase();
  var params = new URLSearchParams(location.search);
  var eingebettet = params.get('einbettung') === '1';
  if (eingebettet) document.documentElement.classList.add('eingebettet');
  var app = document.getElementById('app');
  var M = null, ich = null, gast = false, shop = null;
  var ansicht = { koll: '', q: '', sort: 'neu', typ: '', marke: '' };
  var korb = [];
  try { korb = JSON.parse(sessionStorage.getItem('korb:' + kurz) || '[]'); } catch (e) { korb = []; }
  var ROLLEN = { lieferant: 'Lieferant', fotograf: 'Fotograf/in', agentur: 'Agentur', kunde: 'Kunde (Medien-Shop)', partner: 'Projektpartner' };
  var vorgaenge = [];
  var PRUEFUNG = { offen: ['in Prüfung', 'warn'], ok: ['übernommen', 'ok'], abgelehnt: ['abgelehnt', 'bad'] };

  function h(tag, attr) {
    var el = document.createElement(tag);
    for (var k in (attr || {})) {
      var v = attr[k];
      if (v == null || v === false) continue;
      if (k.slice(0, 2) === 'on') el.addEventListener(k.slice(2), v);
      else if (k === 'text') el.textContent = v;
      else el.setAttribute(k, v === true ? '' : v);
    }
    for (var i = 2; i < arguments.length; i++) {
      [arguments[i]].flat(Infinity).forEach(function (x) { if (x != null && x !== false) el.append(x instanceof Node ? x : String(x)); });
    }
    return el;
  }
  function leeren(el) { while (el.firstChild) el.removeChild(el.firstChild); return el; }
  function datum(s) { return s ? new Date(s).toLocaleDateString('de-DE') : ''; }
  function groesse(n) { return n > 1048576 ? (n / 1048576).toFixed(1).replace('.', ',') + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB'; }
  function typVon(m) { return m.mime_typ.indexOf('image/') === 0 ? 'bild' : m.mime_typ === 'video/mp4' ? 'video' : 'pdf'; }
  function vorschau(m) { return gast ? '/api/portal/gast/' + kurz + '/vorschau/' + m.id : '/api/portal/shop/' + m.id + '/vorschau'; }
  function korbSpeichern() { try { sessionStorage.setItem('korb:' + kurz, JSON.stringify(korb)); } catch (e) {} }
  function hoehe() { if (eingebettet && parent !== window) parent.postMessage({ uplift_shop: kurz, hoehe: document.documentElement.scrollHeight }, '*'); }
  if (eingebettet) { new ResizeObserver(hoehe).observe(document.body); }

  async function api(methode, pfad, body, kopfe) {
    var roh = body instanceof Blob;
    var res = await fetch('/api/portal' + pfad, {
      method: methode, credentials: 'same-origin',
      headers: Object.assign({ 'x-portal': '1' }, body !== undefined && !roh ? { 'content-type': 'application/json' } : {}, kopfe || {}),
      body: body === undefined ? undefined : roh ? body : JSON.stringify(body)
    });
    if (res.status === 204) return null;
    var d = (res.headers.get('content-type') || '').indexOf('json') >= 0 ? await res.json() : null;
    if (!res.ok) { var e = new Error((d && (Array.isArray(d.message) ? d.message.join(' ') : d.message)) || 'Fehler ' + res.status); e.status = res.status; throw e; }
    return d;
  }
  function meldung(el, text, art) { leeren(el); if (text) el.append(h('p', { class: art || 'fehler', role: 'status', text: text })); }

  async function start() {
    try { M = await api('GET', '/mandant/' + encodeURIComponent(kurz)); }
    catch (e) { leeren(app).append(h('div', { class: 'tor' }, h('div', { class: 'box' }, h('h1', { text: 'Shop nicht gefunden' }), h('p', { class: 'unter', text: 'Bitte den Link prüfen, den Sie von uns erhalten haben.' })))); return; }
    document.title = M.portal;
    if (M.farbe) document.documentElement.style.setProperty('--mf', M.farbe);
    if (params.get('einladung')) return einladung(params.get('einladung'));
    try { ich = await api('GET', '/ich'); } catch (e) { ich = null; }
    route();
  }

  function route() {
    // Wie bei Bildportalen üblich: Erlaubt der Mandant Gäste, öffnet der Shop direkt, Anmelden geht über die Kopfleiste.
    gast = !ich && M.gaeste;
    if (!ich && !gast) return tor(params.get('registrieren') ? 'registrieren' : 'anmelden');
    if (ich) {
      return api('GET', '/vorgaenge').then(function (l) { vorgaenge = l || []; }, function () { vorgaenge = []; }).then(startseite);
    }
    ladeShop();
  }

  /** Eingeladene starten bei ihren Verkäufen und Projekten, sonst wie bisher: Uploads bzw. Shop. */
  function startseite() {
    if (vorgaenge.length || ich.rolle === 'partner') return vorgaengeSeite();
    if (ich.rolle !== 'kunde') return uploads();
    ladeShop();
  }

  /** Anmeldeseiten: links das Erscheinungsbild des Mandanten (Titelbild, Logo, Farbe), rechts das Formular. */
  function torSeite(box) {
    var marke = h('section', { class: 'tor-marke' + (M.hintergrund ? ' bild' : '') },
      M.logo ? h('img', { class: 'logo-gross', src: M.logo, alt: M.name }) : h('i', { class: 'kz', text: M.kurz }),
      h('h1', { text: M.portal }),
      h('p', { text: 'Zusammenarbeit, Uploads und Medien-Shop von ' + M.name + (/\.$/.test(M.name) ? '' : '.') }),
      h('ul', { class: 'sicher' }, h('li', { text: 'Zugang nur auf persönliche Einladung' }), h('li', { text: 'Passwort + Authenticator-App' }),
        h('li', { text: 'Sie sehen nur, was wir für Sie freigeben' })));
    if (M.hintergrund) marke.style.backgroundImage = 'url("' + M.hintergrund + '")';
    document.title = M.portal;
    return h('div', { class: 'tor' }, marke, h('section', { class: 'tor-form' }, box));
  }

  /** Band mit Titelbild, Logo und Farbe des Mandanten über Zusammenarbeit und Uploads. */
  function band(titel, text) {
    var b = h('section', { class: 'band' + (M.hintergrund ? ' bild' : '') },
      h('div', { class: 'band-in' }, M.logo ? h('img', { src: M.logo, alt: M.name }) : null,
        h('div', null, h('h1', { text: titel }), text ? h('p', { text: text }) : null)));
    if (M.hintergrund) b.style.backgroundImage = 'url("' + M.hintergrund + '")';
    return b;
  }

  function sauber() { history.replaceState(null, '', location.pathname + (eingebettet ? '?einbettung=1' : '')); }

  /** Eingabefeld für den 6-stelligen Code aus der Authenticator-App. */
  function codeForm(vorgang, knopf) {
    var info = h('div');
    var f = h('form', { onsubmit: async function (ev) {
      ev.preventDefault();
      try { ich = await api('POST', '/anmelden/code', { vorgang: vorgang, code: f.code.value }); sauber(); route(); }
      catch (e) { f.code.value = ''; f.code.focus(); meldung(info, e.message); }
    } },
      h('label', { class: 'f' }, '6-stelliger Code aus der App',
        h('input', { name: 'code', class: 'code', inputmode: 'numeric', autocomplete: 'one-time-code', pattern: '[0-9 ]{6,7}', maxlength: '7', required: true, placeholder: '000000' })),
      h('button', { class: 'btn pri breit-btn', type: 'submit', text: knopf }), info);
    setTimeout(function () { f.code.focus(); }, 0);
    return f;
  }

  function codeSeite(vorgang) {
    var box = h('div', { class: 'box' },
      h('span', { class: 'schritt', text: 'Schritt 2 von 2' }), h('h2', { text: 'Code aus der App' }),
      h('p', { class: 'unter', text: 'Öffnen Sie Ihre Authenticator-App und geben Sie den aktuellen Code für „' + M.portal + '“ ein.' }),
      codeForm(vorgang, 'Bestätigen und anmelden'),
      h('div', { class: 'wege' },
        h('span', null, h('button', { type: 'button', class: 'link', onclick: function () { tor('anmelden'); }, text: '‹ Zurück zur Anmeldung' })),
        h('span', { class: 'mu', text: 'Neues Handy oder App verloren? Ihre Ansprechperson bei uns setzt die App-Anmeldung zurück und schickt Ihnen einen neuen Link.' })));
    leeren(app).append(torSeite(box));
    hoehe();
  }

  function einrichtenSeite(d) {
    var gruppen = d.geheimnis.match(/.{1,4}/g).join(' ');
    var box = h('div', { class: 'box breit' },
      h('span', { class: 'schritt', text: 'Schritt 2 von 2' }), h('h2', { text: 'Authenticator-App koppeln' }),
      h('p', { class: 'unter', text: 'Damit nur Sie sich anmelden können, fragen wir bei jeder Anmeldung zusätzlich einen Code aus Ihrem Handy ab.' }),
      h('ol', { class: 'anleitung' },
        h('li', { text: 'Installieren Sie eine Authenticator-App, z. B. Microsoft Authenticator oder Google Authenticator (falls noch nicht vorhanden).' }),
        h('li', null, 'Scannen Sie in der App diesen QR-Code:',
          h('div', { class: 'qr' }, h('img', { src: d.qr, alt: 'QR-Code für die Authenticator-App' }),
            h('div', null, h('small', { class: 'mu', text: 'Scannen nicht möglich? Diesen Schlüssel in der App eingeben:' }), h('br'),
              h('code', { class: 'geheim', text: gruppen }), h('br'),
              h('a', { class: 'btn klein', href: d.otpauth, style: 'margin-top:8px', text: 'Auf diesem Handy in der App öffnen' })))),
        h('li', { text: 'Geben Sie den 6-stelligen Code ein, den die App jetzt anzeigt.' })),
      codeForm(d.vorgang, 'App koppeln und anmelden'),
      h('p', { class: 'mu', style: 'font-size:13px', text: 'Ihr Passwort gilt erst, wenn die App gekoppelt ist. Der Vorgang läuft nach 15 Minuten ab; dann einfach den Einladungslink noch einmal öffnen.' }));
    leeren(app).append(torSeite(box));
    hoehe();
  }

  // ------------------------------------------------------------ Anmelden, registrieren, Einladung

  function tor(art) {
    var info = h('div');
    var box = h('div', { class: 'box' + (art === 'registrieren' ? ' breit' : '') }, h('h2', { text: art === 'registrieren' ? 'Zugang beantragen' : 'Anmelden' }));
    if (art === 'anmelden') {
      var f = h('form', { onsubmit: async function (ev) {
        ev.preventDefault();
        try {
          var d = await api('POST', '/anmelden', { mandant: kurz, email: f.email.value, passwort: f.passwort.value });
          if (d && d.schritt === 'code') return codeSeite(d.vorgang);
          ich = d; route();
        }
        catch (e) { meldung(info, e.message); }
      } },
        h('label', { class: 'f' }, 'E-Mail', h('input', { name: 'email', type: 'email', required: true, autocomplete: 'username', placeholder: 'name@firma.de' })),
        h('label', { class: 'f' }, 'Passwort', h('input', { name: 'passwort', type: 'password', required: true, autocomplete: 'current-password' })),
        h('button', { class: 'btn pri breit-btn', type: 'submit', text: 'Anmelden' }), info,
        h('div', { class: 'wege' },
          h('span', null, 'Noch keinen Zugang? → ', h('button', { type: 'button', class: 'link', onclick: function () { tor('registrieren'); }, text: 'Jetzt registrieren' })),
          h('span', { class: 'mu', text: 'Passwort vergessen? Ihre Ansprechperson bei uns schickt Ihnen einen neuen Link.' }),
          M.gaeste ? h('span', { style: 'text-align:right' }, '→ ', h('button', { type: 'button', class: 'link', onclick: route, text: 'Ohne Anmeldung stöbern' })) : null));
      box.append(h('p', { class: 'unter', text: 'Mit E-Mail und Passwort; Lieferanten und Partner bestätigen danach mit dem Code aus ihrer Authenticator-App.' }), f);
    } else {
      var r = h('form', { onsubmit: async function (ev) {
        ev.preventDefault();
        if (r.passwort.value !== r.passwort2.value) return meldung(info, 'Die Passwörter stimmen nicht überein.');
        try {
          var d = await api('POST', '/registrieren', { mandant: kurz, rolle: r.rolle.value, name: r.name.value, firma: r.firma.value,
            email: r.email.value, telefon: r.telefon.value, nachricht: r.nachricht.value, passwort: r.passwort.value, datenschutz: r.datenschutz.checked });
          leeren(box).append(h('h1', { text: 'Anfrage gesendet' }), h('p', { class: 'unter', text: d.nachricht }),
            h('button', { class: 'btn pri breit-btn', onclick: function () { tor('anmelden'); }, text: 'Zur Anmeldung' }));
        } catch (e) { meldung(info, e.message); }
      } },
        h('label', { class: 'f' }, 'Ich bin', h('select', { name: 'rolle', required: true },
          ['kunde', 'lieferant', 'fotograf', 'agentur'].map(function (k) { return h('option', { value: k, text: ROLLEN[k] }); }))),
        h('div', { class: 'zeilen' },
          h('label', { class: 'f' }, 'Name *', h('input', { name: 'name', required: true, autocomplete: 'name' })),
          h('label', { class: 'f' }, 'Firma', h('input', { name: 'firma', autocomplete: 'organization' })),
          h('label', { class: 'f' }, 'E-Mail *', h('input', { name: 'email', type: 'email', required: true, autocomplete: 'email' })),
          h('label', { class: 'f' }, 'Telefon', h('input', { name: 'telefon', autocomplete: 'tel' })),
          h('label', { class: 'f' }, 'Passwort (mind. 10 Zeichen) *', h('input', { name: 'passwort', type: 'password', required: true, minlength: '10', autocomplete: 'new-password' })),
          h('label', { class: 'f' }, 'Passwort wiederholen *', h('input', { name: 'passwort2', type: 'password', required: true, minlength: '10', autocomplete: 'new-password' }))),
        h('label', { class: 'f' }, 'Nachricht an uns (optional)', h('textarea', { name: 'nachricht', maxlength: '2000', rows: '2', placeholder: 'z. B. wofür Sie die Medien brauchen oder welche Bilder Sie liefern' })),
        h('label', { class: 'check' }, h('input', { type: 'checkbox', name: 'datenschutz', required: true }),
          h('span', { text: 'Ich bin einverstanden, dass meine Angaben zur Prüfung und Verwaltung des Zugangs gespeichert werden.' })),
        h('button', { class: 'btn pri breit-btn', type: 'submit', text: 'Zugang beantragen' }), info,
        h('div', { class: 'wege' }, h('span', null, 'Schon registriert? → ', h('button', { type: 'button', class: 'link', onclick: function () { tor('anmelden'); }, text: 'Anmelden' }))));
      box.append(h('p', { class: 'unter', text: 'Wir prüfen jede Anfrage und schalten den Zugang frei.' }), r);
    }
    leeren(app).append(torSeite(box));
    hoehe();
  }

  async function einladung(token) {
    var box = h('div', { class: 'box' });
    leeren(app).append(torSeite(box));
    var e;
    try { e = await api('GET', '/einladung/' + encodeURIComponent(token)); }
    catch (x) { box.append(h('h2', { text: 'Einladung ungültig' }), h('p', { class: 'unter', text: 'Der Link ist abgelaufen oder wurde schon benutzt. Bitte fordern Sie einen neuen an.' }),
      h('button', { class: 'btn pri breit-btn', onclick: function () { history.replaceState(null, '', location.pathname); tor('anmelden'); }, text: 'Zur Anmeldung' })); return; }
    var info = h('div');
    var f = h('form', { onsubmit: async function (ev) {
      ev.preventDefault();
      if (f.passwort.value !== f.passwort2.value) return meldung(info, 'Die Passwörter stimmen nicht überein.');
      try {
        var d = await api('POST', '/einladung', { token: token, passwort: f.passwort.value });
        if (d && d.schritt === 'einrichten') return einrichtenSeite(d);
        sauber();
        ich = await api('POST', '/anmelden', { mandant: kurz, email: e.email, passwort: f.passwort.value });
        route();
      } catch (x) { meldung(info, x.message); }
    } },
      h('input', { type: 'hidden', name: 'username', value: e.email, autocomplete: 'username' }),
      h('label', { class: 'f' }, 'Neues Passwort (mind. 10 Zeichen)', h('input', { name: 'passwort', type: 'password', required: true, minlength: '10', autocomplete: 'new-password' })),
      h('label', { class: 'f' }, 'Passwort wiederholen', h('input', { name: 'passwort2', type: 'password', required: true, minlength: '10', autocomplete: 'new-password' })),
      h('button', { class: 'btn pri breit-btn', type: 'submit', text: e.zwei_faktor ? 'Weiter zur Authenticator-App' : 'Passwort setzen und anmelden' }), info);
    box.append(e.zwei_faktor ? h('span', { class: 'schritt', text: 'Schritt 1 von 2' }) : null,
      h('h2', { text: 'Willkommen, ' + e.name }), h('p', { class: 'unter', text: 'Persönlicher Zugang als ' + ROLLEN[e.rolle] + ' bei ' + e.mandant_name + ' (' + e.email + '). ' +
        (e.zwei_faktor ? 'Legen Sie zuerst Ihr Passwort fest, danach koppeln Sie Ihre Authenticator-App.' : 'Bitte legen Sie Ihr Passwort fest.') }), f);
  }

  async function abmelden() {
    await api('POST', '/abmelden').catch(function () {});
    ich = null; korb = []; korbSpeichern(); route();
  }

  // ------------------------------------------------------------ Kopf und Startbild

  function kopfleiste(mitSuche) {
    var zeile = h('div', { class: 'zeile' },
      h('button', { class: 'marke', type: 'button', onclick: function () { if (!shop || (ich && ich.rolle !== 'kunde')) return ich ? startseite() : null; ansicht.koll = ''; ansicht.q = ''; zeichnen(); scrollTo(0, 0); } },
        M.logo ? h('img', { src: M.logo, alt: '' }) : h('i', { class: 'kz', text: M.kurz }), h('span', { text: mitSuche ? M.titel : M.portal })));
    if (mitSuche) {
      var s = h('input', { type: 'search', placeholder: 'Suchen: Titel, Artikelnummer, Schlagwort …', value: ansicht.q, 'aria-label': 'Suchen' });
      var t;
      s.addEventListener('input', function () { clearTimeout(t); t = setTimeout(function () { ansicht.q = s.value; ladeShop(true); }, 300); });
      zeile.append(h('div', { class: 'sk' }, s));
    }
    var rechts = h('div', { class: 'rechts' });
    if (mitSuche) rechts.append(h('button', { class: 'btn', type: 'button', onclick: korbZeigen, title: 'Sammelkorb' }, '★ Korb', korb.length ? h('span', { class: 'zahl', text: korb.length }) : null));
    if (ich && (vorgaenge.length || ich.rolle === 'partner')) rechts.append(h('button', { class: 'btn klein', type: 'button', onclick: vorgaengeSeite }, 'Zusammenarbeit', vorgaenge.length ? h('span', { class: 'zahl', text: vorgaenge.length }) : null));
    if (ich && ich.rolle !== 'kunde' && (vorgaenge.length || ich.rolle === 'partner')) rechts.append(h('button', { class: 'btn klein', type: 'button', onclick: uploads, text: 'Medien hochladen' }));
    if (ich && ich.rolle === 'kunde' && vorgaenge.length) rechts.append(h('button', { class: 'btn klein', type: 'button', onclick: function () { ladeShop(); }, text: 'Medien-Shop' }));
    if (ich) rechts.append(h('span', { class: 'mu', style: 'font-size:13px', text: ich.name }), h('button', { class: 'btn klein', type: 'button', onclick: abmelden, text: 'Abmelden' }));
    else rechts.append(h('button', { class: 'btn pri', type: 'button', onclick: function () { tor('anmelden'); }, text: 'Anmelden' }));
    zeile.append(rechts);
    return zeile;
  }

  // ------------------------------------------------------------ Shop

  async function ladeShop(nurListe) {
    try { shop = await api('GET', (gast ? '/gast/' + kurz + '/shop' : '/shop') + '?q=' + encodeURIComponent(ansicht.q)); }
    catch (e) { if (e.status === 401) { ich = null; M.gaeste = false; return tor('anmelden'); } leeren(app).append(h('p', { class: 'laedt fehler', text: e.message })); return; }
    korb = korb.filter(function (id) { return shop.medien.some(function (m) { return m.id === id; }) || ansicht.q; });
    if (nurListe && document.getElementById('liste')) return listeZeichnen();
    zeichnen();
  }

  function sichtbar() {
    var L = shop.medien.slice();
    if (ansicht.koll) {
      var k = shop.kollektionen.find(function (x) { return x.id === ansicht.koll; });
      if (k) { var w = k.schlagwort.toLowerCase(); L = L.filter(function (m) { return (m.marke || '').toLowerCase() === w || m.schlagwoerter.some(function (s) { return s.toLowerCase() === w; }); }); }
    }
    if (ansicht.typ) L = L.filter(function (m) { return typVon(m) === ansicht.typ; });
    if (ansicht.marke) L = L.filter(function (m) { return m.marke === ansicht.marke; });
    if (ansicht.sort === 'titel') L.sort(function (a, b) { return a.titel.localeCompare(b.titel, 'de'); });
    return L;
  }

  function zeichnen() {
    leeren(app);
    if (shop.geschlossen) {
      app.append(h('header', { class: 'kopf' }, kopfleiste(false)), h('main', null, h('div', { class: 'feld' }, h('h2', { text: 'Der Medien-Shop ist gerade geschlossen.' }), h('p', { class: 'mu', text: 'Bitte versuchen Sie es später noch einmal.' }))));
      return;
    }
    if (!ansicht.koll && !ansicht.q) {
      var such = h('input', { type: 'search', placeholder: 'Wonach suchen Sie?', 'aria-label': 'Suchen' });
      var held = h('section', { class: 'held' + (M.hintergrund ? ' bild' : '') },
        M.logo ? h('img', { class: 'logo', src: M.logo, alt: M.name }) : null,
        h('h1', { text: M.titel }), M.einleitung ? h('p', { text: M.einleitung }) : null,
        h('form', { class: 'suche', onsubmit: function (ev) { ev.preventDefault(); ansicht.q = such.value; ladeShop(); } }, such, h('button', { type: 'submit', text: 'Suchen' })),
        h('a', { class: 'runter', href: '#inhalt', 'aria-label': 'Nach unten', text: '⌄' }));
      if (M.hintergrund) held.style.backgroundImage = 'url("' + M.hintergrund + '")';
      app.append(held);
    }
    var nav = h('nav', { class: 'kollnav', 'aria-label': 'Kollektionen' },
      h('button', { type: 'button', 'aria-current': String(!ansicht.koll), onclick: function () { ansicht.koll = ''; zeichnen(); }, text: 'Übersicht' }),
      shop.kollektionen.map(function (k) { return h('button', { type: 'button', 'aria-current': String(ansicht.koll === k.id), onclick: function () { ansicht.koll = k.id; zeichnen(); }, text: k.name }); }));
    app.append(h('header', { class: 'kopf' }, kopfleiste(true), shop.kollektionen.length ? nav : null));
    var main = h('main', { id: 'inhalt' });
    if (gast) main.append(h('div', { class: 'feld' }, h('b', { text: 'Sie stöbern als Gast. ' }), 'Zum Herunterladen bitte ', h('button', { class: 'link', type: 'button', onclick: function () { tor('anmelden'); }, text: 'anmelden' }), ' oder ', h('button', { class: 'link', type: 'button', onclick: function () { tor('registrieren'); }, text: 'Zugang beantragen' }), '.'));
    if (ich && !shop.nutzungslizenz) main.append(h('div', { class: 'feld fehler', text: 'Downloads sind noch nicht freigeschaltet (Nutzungsbedingungen fehlen).' }));
    var koll = shop.kollektionen.find(function (x) { return x.id === ansicht.koll; });
    if (koll) main.append(h('div', null, h('h2', { style: 'font-size:24px', text: koll.name }), koll.beschreibung ? h('p', { class: 'mu', text: koll.beschreibung }) : null));
    if (!ansicht.koll && !ansicht.q && shop.kollektionen.length) {
      main.append(h('h2', { text: 'Kollektionen' }), h('div', { class: 'koll' }, shop.kollektionen.map(function (k) {
        var b = k.bilder || [];
        return h('button', { class: 'kk', type: 'button', onclick: function () { ansicht.koll = k.id; zeichnen(); scrollTo(0, 0); } },
          h('div', { class: 'mosaik' + (b.length === 1 ? ' eins' : '') }, b.map(function (id) { return h('img', { src: gast ? '/api/portal/gast/' + kurz + '/vorschau/' + id : '/api/portal/shop/' + id + '/vorschau', alt: '', loading: 'lazy' }); })),
          h('div', { class: 'txt' }, h('b', { text: k.name }), h('small', { text: k.anzahl === 1 ? '1 Datei' : k.anzahl ? k.anzahl + ' Dateien' : 'Keine Dateien' })));
      })));
    }
    var marken = Array.from(new Set(shop.medien.map(function (m) { return m.marke; }).filter(Boolean))).sort();
    function sel(name, wert, optionen) {
      return h('select', { 'aria-label': name, onchange: function (e) { ansicht[name] = e.target.value; listeZeichnen(); } },
        optionen.map(function (o) { return h('option', { value: o[0], selected: o[0] === wert, text: o[1] }); }));
    }
    main.append(h('div', { class: 'leiste' }, h('h2', { id: 'anzahl' }),
      sel('typ', ansicht.typ, [['', 'Alle Typen'], ['bild', 'Bilder'], ['video', 'Videos'], ['pdf', 'PDF']]),
      marken.length ? sel('marke', ansicht.marke, [['', 'Alle Marken']].concat(marken.map(function (m) { return [m, m]; }))) : null,
      sel('sort', ansicht.sort, [['neu', 'Neueste zuerst'], ['titel', 'Titel A–Z']])),
      h('div', { class: 'raster', id: 'liste' }));
    app.append(main, h('footer', { class: 'fuss' }, h('span', { text: '© ' + M.name }),
      shop.nutzungslizenz ? h('button', { class: 'link', type: 'button', onclick: bedingungenZeigen, text: 'Nutzungsbedingungen' }) : null));
    listeZeichnen();
  }

  function listeZeichnen() {
    var L = sichtbar(), box = document.getElementById('liste');
    document.getElementById('anzahl').textContent = (ansicht.q ? 'Suche „' + ansicht.q + '“: ' : '') + (L.length === 1 ? '1 Datei' : L.length + ' Dateien');
    leeren(box);
    if (!L.length) box.append(h('p', { class: 'mu', text: ansicht.q ? 'Nichts gefunden.' : 'Zurzeit sind hier keine Medien freigegeben.' }));
    L.forEach(function (m, i) {
      var drin = korb.indexOf(m.id) >= 0;
      box.append(h('article', { class: 'karte' },
        h('button', { class: 'bild', type: 'button', title: 'Details', onclick: function () { detail(L, i, 'info'); } },
          typVon(m) === 'bild' ? h('img', { src: vorschau(m), alt: m.titel, loading: 'lazy' }) : h('span', { class: 'typ', text: typVon(m) === 'video' ? 'VIDEO' : 'PDF' })),
        h('div', { class: 'aktionen' + (drin ? ' an' : '') },
          h('button', { class: 'rund', type: 'button', title: 'Herunterladen', 'aria-label': 'Herunterladen', onclick: function () { detail(L, i, 'download'); }, text: '⤓' }),
          h('button', { class: 'rund' + (drin ? ' an' : ''), type: 'button', title: drin ? 'Aus dem Korb' : 'In den Korb', 'aria-label': drin ? 'Aus dem Korb' : 'In den Korb', onclick: function () { korbUmschalten(m.id); }, text: '★' })),
        h('div', { class: 'txt' }, h('span', { text: m.titel }), h('small', { class: 'mu', text: m.marke || '' }))));
    });
    hoehe();
  }

  function korbUmschalten(id) {
    var i = korb.indexOf(id);
    if (i >= 0) korb.splice(i, 1); else if (korb.length < 50) korb.push(id); else alert('Höchstens 50 Medien je Paket.');
    korbSpeichern();
    zeichnen();
  }

  function lizenzBlock(m) {
    if (!m.medienlizenzen || !m.medienlizenzen.length) return h('p', { class: 'mu', text: 'Keine Angaben zur Lizenz.' });
    return m.medienlizenzen.map(function (l) {
      return h('div', { class: 'lizenz' }, h('b', { text: l.bezeichnung }),
        h('div', null, l.rechteinhaber ? 'Rechteinhaber: ' + l.rechteinhaber : null),
        l.bildnachweis ? h('div', null, 'Bildnachweis: „' + l.bildnachweis + '“ (bitte nennen)') : null,
        h('div', null, 'Kanäle: ' + (l.kanaele && l.kanaele.length ? l.kanaele.join(', ') : 'ohne Einschränkung')),
        h('div', null, 'Nutzung ' + (l.gueltig_bis ? 'bis ' + datum(l.gueltig_bis) : 'unbefristet')),
        l.hinweis ? h('div', { class: 'mu', text: l.hinweis }) : null);
    });
  }

  function bedingungenZeigen() {
    var n = shop.nutzungslizenz;
    var d = h('dialog', null, h('h2', { text: n.titel + ' (Fassung ' + n.version + ')' }), h('div', { class: 'lizenztext', text: n.text }),
      h('p', null, h('button', { class: 'btn', type: 'button', onclick: function () { d.close(); }, text: 'Schließen' })));
    d.addEventListener('close', function () { d.remove(); });
    document.body.append(d); d.showModal();
  }

  /** Bestätigungsformular für einen oder mehrere Medien. Lädt danach die Datei bzw. das ZIP-Paket. */
  function bestaetigung(medien, fertig) {
    var n = shop.nutzungslizenz, info = h('div');
    if (gast || !ich) return h('div', null, h('p', { text: 'Zum Herunterladen bitte anmelden. Neue Kunden beantragen einen Zugang; wir schalten ihn frei.' }),
      h('div', { class: 'chips' }, h('button', { class: 'btn pri', type: 'button', onclick: function () { tor('anmelden'); }, text: 'Anmelden' }),
        h('button', { class: 'btn', type: 'button', onclick: function () { tor('registrieren'); }, text: 'Zugang beantragen' })));
    if (!n) return h('p', { class: 'fehler', text: 'Downloads sind noch nicht freigeschaltet (Nutzungsbedingungen fehlen).' });
    var haken = h('input', { type: 'checkbox', required: true });
    var zweck = h('input', { maxlength: '500', placeholder: 'z. B. Prospekt KW 50, Webshop, Social Media' });
    var knopf = h('button', { class: 'btn pri', type: 'submit', disabled: true, text: medien.length > 1 ? medien.length + ' Dateien als ZIP herunterladen' : 'Herunterladen' });
    haken.addEventListener('change', function () { knopf.disabled = !haken.checked; });
    return h('form', { onsubmit: async function (ev) {
      ev.preventDefault();
      knopf.disabled = true;
      try {
        var r = await api('POST', '/korb/bestaetigen', { medien: medien.map(function (m) { return m.id; }), nutzungslizenz_id: n.id, akzeptiert: haken.checked, zweck: zweck.value });
        var a = h('a', { href: r.url, download: '' }); document.body.append(a); a.click(); a.remove();
        meldung(info, 'Download gestartet. Der Link gilt 24 Stunden.', 'ok');
        if (fertig) fertig();
      } catch (e) { meldung(info, e.message); knopf.disabled = false; if (e.status === 409) ladeShop(); }
    } },
      h('label', { class: 'f' }, 'Format', h('select', { disabled: true }, h('option', { text: 'Original' }))),
      h('label', { class: 'f' }, 'Verwendungszweck (optional)', zweck),
      h('label', { class: 'check' }, haken, h('span', null, 'Ich habe die ', h('button', { class: 'link', type: 'button', onclick: bedingungenZeigen, text: 'Nutzungsbedingungen (Fassung ' + n.version + ')' }),
        ' und die Lizenzbedingungen ' + (medien.length > 1 ? 'der Medien' : 'des Mediums') + ' gelesen und akzeptiere sie. Ich nenne den Bildnachweis.')),
      info, h('div', { style: 'text-align:right' }, knopf));
  }

  function detail(L, i, tab) {
    var m = L[i];
    var zu = function () { box.remove(); document.removeEventListener('keydown', taste); document.body.style.overflow = ''; };
    var taste = function (e) { if (e.key === 'Escape') zu(); if (e.key === 'ArrowRight' && i < L.length - 1) { zu(); detail(L, i + 1, tab); } if (e.key === 'ArrowLeft' && i > 0) { zu(); detail(L, i - 1, tab); } };
    var inhalt = h('div', { class: 'inhalt' });
    var tabs = h('div', { class: 'tabs', role: 'tablist' });
    function zeige(t) {
      tab = t; leeren(tabs); leeren(inhalt);
      [['info', 'Info'], ['download', 'Herunterladen']].forEach(function (x) { tabs.append(h('button', { role: 'tab', type: 'button', 'aria-selected': String(t === x[0]), onclick: function () { zeige(x[0]); }, text: x[1] })); });
      if (t === 'info') {
        inhalt.append(h('div', null, h('h2', { text: m.titel }), h('dl', null,
          m.artikelnummern.length ? [h('dt', { text: 'Artikelnummer' }), h('dd', { text: m.artikelnummern.join(', ') })] : null,
          m.marke ? [h('dt', { text: 'Marke' }), h('dd', { text: m.marke })] : null,
          m.urheber ? [h('dt', { text: 'Urheber' }), h('dd', { text: m.urheber })] : null,
          m.bildnachweis ? [h('dt', { text: 'Bildnachweis' }), h('dd', { text: m.bildnachweis })] : null,
          [h('dt', { text: 'Nutzung' }), h('dd', { text: m.rechte_bis ? 'bis ' + datum(m.rechte_bis) : 'unbefristet' })],
          [h('dt', { text: 'Datei' }), h('dd', { text: typVon(m).toUpperCase() + ' · ' + groesse(m.groesse) })],
          m.erstellt_am ? [h('dt', { text: 'Hochgeladen' }), h('dd', { text: datum(m.erstellt_am) })] : null),
          m.beschreibung ? h('p', { text: m.beschreibung }) : null,
          m.schlagwoerter.length ? h('div', { class: 'chips', style: 'margin:12px 0' }, m.schlagwoerter.map(function (s) { return h('span', { class: 'chip', text: s }); })) : null,
          h('h3', { style: 'font-size:15px', text: 'Lizenz' }), lizenzBlock(m)));
      } else {
        inhalt.append(h('div', null, h('h2', { text: 'Herunterladen' }), lizenzBlock(m), bestaetigung([m], function () { ladeShop(); })));
      }
    }
    var drin = korb.indexOf(m.id) >= 0;
    var box = h('div', { class: 'detail', role: 'dialog', 'aria-modal': 'true', 'aria-label': m.titel },
      h('div', { class: 'buehne' },
        h('div', { class: 'name', text: m.titel }),
        h('div', { class: 'gross' }, typVon(m) === 'bild' ? h('img', { src: vorschau(m), alt: m.titel }) : h('b', { class: 'mu', text: typVon(m) === 'video' ? 'Video – Vorschau nach dem Download' : 'PDF-Dokument' })),
        h('button', { class: 'rund nav l', type: 'button', 'aria-label': 'Vorheriges', disabled: i === 0, onclick: function () { zu(); detail(L, i - 1, tab); }, text: '‹' }),
        h('button', { class: 'rund nav r', type: 'button', 'aria-label': 'Nächstes', disabled: i >= L.length - 1, onclick: function () { zu(); detail(L, i + 1, tab); }, text: '›' }),
        h('div', { class: 'zaehler', text: (i + 1) + ' / ' + L.length })),
      h('aside', null, tabs, inhalt, h('div', { class: 'fuss' },
        h('button', { class: 'btn', type: 'button', onclick: function () { korbUmschalten(m.id); zu(); detail(L, i, tab); }, text: drin ? '★ Aus dem Korb' : '☆ In den Korb' }),
        h('button', { class: 'btn', type: 'button', onclick: zu, text: 'Schließen' }))));
    zeige(tab);
    document.body.append(box);
    document.body.style.overflow = 'hidden';
    document.addEventListener('keydown', taste);
  }

  function korbZeigen() {
    var alt = document.querySelector('.korb'); if (alt) { alt.remove(); return; }
    var medien = korb.map(function (id) { return shop.medien.find(function (m) { return m.id === id; }); }).filter(Boolean);
    var liste = h('div', { class: 'liste' });
    var p = h('aside', { class: 'korb', 'aria-label': 'Sammelkorb' },
      h('header', null, h('h2', { text: 'Sammelkorb (' + medien.length + ')' }), h('button', { class: 'btn klein', type: 'button', onclick: function () { p.remove(); }, text: 'Schließen' })), liste);
    if (!medien.length) liste.append(h('p', { class: 'mu', text: 'Noch leer. Mit ★ legen Sie Medien in den Korb und laden sie später zusammen als ZIP-Paket herunter.' }));
    medien.forEach(function (m) {
      liste.append(h('div', { class: 'pos' }, typVon(m) === 'bild' ? h('img', { src: vorschau(m), alt: '' }) : h('span', { class: 'typ', text: typVon(m).toUpperCase() }),
        h('div', null, h('b', { text: m.titel }), h('div', { class: 'mu', text: (m.bildnachweis || '') })),
        h('button', { class: 'btn klein', type: 'button', onclick: function () { korbUmschalten(m.id); p.remove(); korbZeigen(); }, text: 'Entfernen' })));
    });
    if (medien.length) p.append(h('div', { class: 'fuss' }, bestaetigung(medien, function () { korb = []; korbSpeichern(); setTimeout(function () { p.remove(); ladeShop(); }, 1500); })));
    document.body.append(p);
  }

  // ------------------------------------------------------------ Zusammenarbeit in Verkäufen und Projekten

  var ART = { einkaufspreis: 'Einkaufspreise', spezifikation: 'Spezifikation', analyse: 'Analyse', dokument: 'Dokument', nachricht: 'Nachricht' };
  var BSTATUS = { eingereicht: ['wartet auf Freigabe', 'warn'], freigegeben: ['freigegeben', 'ok'], abgelehnt: ['abgelehnt', 'bad'] };
  function zeit(s) { return s ? new Date(s).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' }) : ''; }

  async function vorgaengeSeite() {
    try { vorgaenge = await api('GET', '/vorgaenge'); } catch (e) { vorgaenge = []; }
    var liste = h('div', { class: 'vorgaenge' });
    if (!vorgaenge.length) liste.append(h('p', { class: 'mu', text: 'Sie sind noch zu keinem Verkauf oder Projekt eingeladen. Sobald wir Sie einladen, erscheint es hier.' }));
    vorgaenge.forEach(function (v) {
      liste.append(h('button', { class: 'feld vorgang', type: 'button', onclick: function () { vorgangSeite(v.id); } },
        h('div', { class: 'chips' }, h('span', { class: 'chip marke', text: v.art === 'verkauf' ? 'Anfrage Einkauf' : 'Projekt' }),
          v.nummer ? h('span', { class: 'chip', text: v.nummer }) : null,
          v.offen ? h('span', { class: 'chip warn', text: v.offen + ' in Prüfung' }) : null,
          v.abgelehnt ? h('span', { class: 'chip bad', text: v.abgelehnt + ' abgelehnt' }) : null),
        h('h3', { text: v.titel }),
        v.hinweis ? h('p', { text: v.hinweis }) : null,
        h('small', { class: 'mu', text: [v.start ? 'ab ' + datum(v.start) : '', v.ende ? (v.art === 'verkauf' ? 'Entscheidung bis ' : 'bis ') + datum(v.ende) : '',
          v.bis ? 'Zugang bis ' + datum(v.bis) : ''].filter(Boolean).join(' · ') })));
    });
    leeren(app).append(h('header', { class: 'kopf' }, kopfleiste(false)),
      band('Zusammenarbeit mit ' + M.name, 'Guten Tag, ' + ich.name + '. Hier sind die Verkäufe und Projekte, zu denen wir Sie eingeladen haben. Ihre Angaben prüfen wir, bevor wir sie übernehmen.'),
      h('main', null, liste));
    hoehe();
  }

  async function vorgangSeite(id) {
    var v;
    try { v = await api('GET', '/vorgaenge/' + id); } catch (e) { alert(e.message); return vorgaengeSeite(); }
    var status = h('div');
    var main = h('main', null,
      h('p', null, h('button', { class: 'link', type: 'button', onclick: vorgaengeSeite, text: '‹ Alle Vorgänge' })),
      h('div', { class: 'feld' },
        h('div', { class: 'chips' }, h('span', { class: 'chip', text: v.art === 'verkauf' ? 'Anfrage Einkauf' : 'Projekt' }), v.nummer ? h('span', { class: 'chip', text: v.nummer }) : null),
        h('h2', { text: v.titel }),
        v.hinweis ? h('p', { style: 'white-space:pre-wrap', text: v.hinweis }) : null,
        h('small', { class: 'mu', text: [v.start ? 'ab ' + datum(v.start) : '', v.ende ? (v.art === 'verkauf' ? 'Entscheidung bis ' : 'bis ') + datum(v.ende) : ''].filter(Boolean).join(' · ') })));

    // Einkaufspreise (nur Verkäufe)
    if (v.art === 'verkauf' && v.positionen.length) {
      var zeilen = v.positionen.map(function (p) {
        return { p: p, preis: h('input', { type: 'text', inputmode: 'decimal', placeholder: '0,00', 'aria-label': 'Einkaufspreis ' + p.artikel, style: 'width:110px;text-align:right' }),
          einheit: h('input', { type: 'text', maxlength: '30', placeholder: 'kg, Stück …', 'aria-label': 'Einheit ' + p.artikel, style: 'width:110px' }) };
      });
      var mehrereAlt = new Set(v.positionen.map(function (p) { return p.alternative; })).size > 1;
      var ek = h('form', { onsubmit: async function (ev) {
        ev.preventDefault();
        var pos = zeilen.filter(function (z) { return z.preis.value.trim(); }).map(function (z) { return { position_id: z.p.id, einkaufspreis: z.preis.value.trim(), einheit: z.einheit.value.trim() }; });
        if (!pos.length) return meldung(status, 'Bitte mindestens einen Preis eintragen.');
        try {
          await api('POST', '/vorgaenge/' + id + '/beitraege', { art: 'einkaufspreis', titel: 'Einkaufspreise', positionen: pos, waehrung: ek.waehrung.value, gueltig_bis: ek.bis.value || null, text: ek.text.value });
          vorgangSeite(id);
        } catch (e) { meldung(status, e.message); }
      } },
        h('table', { class: 'tab' }, h('thead', null, h('tr', null, mehrereAlt ? h('th', { text: 'Variante' }) : null, h('th', { text: 'Artikel' }), h('th', { class: 'r', text: 'Menge' }), h('th', { class: 'r', text: 'Ihr Einkaufspreis' }), h('th', { text: 'Einheit' }))),
          h('tbody', null, zeilen.map(function (z) { return h('tr', null, mehrereAlt ? h('td', { text: z.p.alternative }) : null, h('td', { text: z.p.artikel }), h('td', { class: 'r', text: Number(z.p.menge).toLocaleString('de-DE') }), h('td', { class: 'r' }, z.preis), h('td', null, z.einheit)); }))),
        h('div', { class: 'zeilen' },
          h('label', { class: 'f' }, 'Währung', h('select', { name: 'waehrung' }, ['EUR', 'CHF', 'USD', 'GBP'].map(function (w) { return h('option', { value: w, text: w }); }))),
          h('label', { class: 'f' }, 'Preise gültig bis', h('input', { type: 'date', name: 'bis' }))),
        h('label', { class: 'f' }, 'Bemerkung (Lieferzeit, Mindestmenge, Incoterm …)', h('textarea', { name: 'text', rows: '2', maxlength: '10000' })),
        h('button', { class: 'btn pri', type: 'submit', text: 'Einkaufspreise einreichen' }));
      main.append(h('div', { class: 'feld' }, h('h3', { text: 'Einkaufspreise' }), ek));
    }

    // Dateien: Spezifikationen, Analysen, Dokumente
    var dateien = [];
    var gewaehlt = h('p', { class: 'mu' });
    var df = h('form', { onsubmit: async function (ev) {
      ev.preventDefault();
      if (!dateien.length) return meldung(status, 'Bitte Dateien auswählen.');
      var fehler = [];
      for (var i = 0; i < dateien.length; i++) {
        var d = dateien[i];
        meldung(status, 'Lädt ' + (i + 1) + ' von ' + dateien.length + ': ' + d.name + ' …', 'mu');
        try {
          await api('POST', '/vorgaenge/' + id + '/dateien', d, Object.assign({ 'content-type': 'application/octet-stream', 'x-typ': d.type || 'application/octet-stream',
            'x-dateiname': encodeURIComponent(d.name), 'x-art': df.art.value, 'x-text': encodeURIComponent(df.text.value) },
            dateien.length === 1 && df.titel.value ? { 'x-titel': encodeURIComponent(df.titel.value) } : {}));
        } catch (e) { fehler.push(d.name + ': ' + e.message); }
      }
      if (fehler.length) return meldung(status, fehler.join(' '));
      vorgangSeite(id);
    } },
      h('label', { class: 'ablage', ondragover: function (e) { e.preventDefault(); }, ondrop: function (e) { e.preventDefault(); waehlen([].slice.call(e.dataTransfer.files)); } },
        h('input', { type: 'file', multiple: true, onchange: function (e) { waehlen([].slice.call(e.target.files)); } }),
        h('b', { text: 'Dateien hier ablegen oder klicken' }), h('br'), h('small', { class: 'mu', text: 'PDF, Word, Excel, Bilder … je höchstens 25 MB.' })), gewaehlt,
      h('div', { class: 'zeilen' },
        h('label', { class: 'f' }, 'Art', h('select', { name: 'art' }, (v.art === 'verkauf' ? ['spezifikation', 'analyse', 'dokument'] : ['dokument', 'spezifikation', 'analyse'])
          .map(function (a) { return h('option', { value: a, text: ART[a] }); }))),
        h('label', { class: 'f' }, 'Titel (bei einer Datei)', h('input', { name: 'titel', maxlength: '200' }))),
      h('label', { class: 'f' }, 'Bemerkung', h('textarea', { name: 'text', rows: '2', maxlength: '10000' })),
      h('button', { class: 'btn pri', type: 'submit', text: 'Hochladen' }));
    function waehlen(l) { dateien = l; gewaehlt.textContent = l.length ? l.length + ' Datei(en): ' + l.map(function (x) { return x.name; }).join(', ') : ''; }
    main.append(h('div', { class: 'feld' }, h('h3', { text: v.art === 'verkauf' ? 'Spezifikationen und Analysen' : 'Dokumente' }), df));

    // Nachricht
    var nf = h('form', { onsubmit: async function (ev) {
      ev.preventDefault();
      try { await api('POST', '/vorgaenge/' + id + '/beitraege', { art: 'nachricht', titel: nf.titel.value || 'Nachricht', text: nf.text.value }); vorgangSeite(id); }
      catch (e) { meldung(status, e.message); }
    } },
      h('label', { class: 'f' }, 'Betreff', h('input', { name: 'titel', maxlength: '200' })),
      h('label', { class: 'f' }, 'Nachricht', h('textarea', { name: 'text', rows: '3', required: true, maxlength: '10000' })),
      h('button', { class: 'btn', type: 'submit', text: 'Senden' }));
    main.append(h('div', { class: 'feld' }, h('h3', { text: 'Nachricht an uns' }), nf), status);

    // Verlauf
    var verlauf = h('div', { class: 'verlauf' });
    if (!v.beitraege.length) verlauf.append(h('p', { class: 'mu', text: 'Noch keine Beiträge.' }));
    v.beitraege.slice().reverse().forEach(function (b) {
      var st = BSTATUS[b.status] || [b.status, ''];
      verlauf.append(h('div', { class: 'feld beitrag' + (b.von === 'intern' ? ' wir' : '') },
        h('div', { class: 'chips' }, h('b', { text: b.eigen ? 'Sie' : b.autor }), h('span', { class: 'chip', text: ART[b.art] || b.art }),
          b.von === 'extern' && b.eigen ? h('span', { class: 'chip ' + st[1], text: st[0] }) : null, h('small', { class: 'mu', text: zeit(b.erstellt_am) })),
        h('b', { text: b.titel }),
        b.text ? h('p', { style: 'white-space:pre-wrap;margin:6px 0', text: b.text }) : null,
        b.positionen.length ? h('table', { class: 'tab' }, h('tbody', null, b.positionen.map(function (p) {
          return h('tr', null, h('td', { text: p.artikel }), h('td', { class: 'r', text: Number(p.einkaufspreis).toLocaleString('de-DE', { style: 'currency', currency: b.waehrung }) }), h('td', { text: p.einheit || '' }));
        }))) : null,
        b.gueltig_bis ? h('small', { class: 'mu', text: 'gültig bis ' + datum(b.gueltig_bis) }) : null,
        b.datei_name ? h('p', null, h('a', { class: 'btn klein', href: '/api/portal/vorgaenge/' + id + '/beitraege/' + b.id + '/datei', download: b.datei_name, text: '⤓ ' + b.datei_name + ' (' + groesse(b.datei_groesse) + ')' })) : null,
        b.pruef_notiz ? h('p', { class: 'mu', text: 'Unser Hinweis: ' + b.pruef_notiz }) : null,
        b.eigen && b.status === 'eingereicht' ? h('button', { class: 'btn klein', type: 'button', onclick: async function () {
          if (!confirm('„' + b.titel + '“ zurückziehen?')) return;
          try { await api('DELETE', '/beitraege/' + b.id); vorgangSeite(id); } catch (e) { alert(e.message); }
        }, text: 'Zurückziehen' }) : null));
    });
    main.append(h('h2', { text: 'Verlauf' }), verlauf);
    leeren(app).append(h('header', { class: 'kopf' }, kopfleiste(false)),
      band(v.titel, (v.art === 'verkauf' ? 'Anfrage Einkauf' : 'Projekt') + ' · Zusammenarbeit mit ' + M.name), main);
    scrollTo(0, 0);
    hoehe();
  }

  // ------------------------------------------------------------ Uploads (Lieferanten, Fotografen, Agenturen)

  async function uploads() {
    var liste = h('div', { class: 'raster' });
    var status = h('div');
    var dateien = [];
    var gewaehlt = h('p', { class: 'mu' });
    var f = h('form', { onsubmit: async function (ev) {
      ev.preventDefault();
      if (!dateien.length) return meldung(status, 'Bitte Dateien auswählen.');
      var ok = 0, fehler = [];
      for (var i = 0; i < dateien.length; i++) {
        var d = dateien[i];
        meldung(status, 'Lädt ' + (i + 1) + ' von ' + dateien.length + ': ' + d.name + ' …', 'mu');
        try {
          await api('POST', '/uploads', d, Object.assign({ 'content-type': 'application/octet-stream', 'x-typ': d.type || 'application/octet-stream', 'x-dateiname': encodeURIComponent(d.name),
            'x-schlagwoerter': encodeURIComponent(f.schlagwoerter.value), 'x-artikel': encodeURIComponent(f.artikel.value),
            'x-urheber': encodeURIComponent(f.urheber.value), 'x-beschreibung': encodeURIComponent(f.beschreibung.value) },
            dateien.length === 1 && f.titel.value ? { 'x-titel': encodeURIComponent(f.titel.value) } : {}));
          ok++;
        } catch (e) { fehler.push(d.name + ': ' + e.message); }
      }
      meldung(status, ok + ' Datei' + (ok === 1 ? '' : 'en') + ' hochgeladen. ' + fehler.join(' '), fehler.length ? 'fehler' : 'ok');
      if (ok) { dateien = []; gewaehlt.textContent = ''; f.reset(); laden(); }
    } },
      h('label', { class: 'ablage', ondragover: function (e) { e.preventDefault(); }, ondrop: function (e) { e.preventDefault(); waehlen([].slice.call(e.dataTransfer.files)); } },
        h('input', { type: 'file', multiple: true, accept: '.jpg,.jpeg,.jpe,.png,.webp,.gif,.tif,.tiff,.psd,.psb,.heic,.heif,.pdf,.ai,.eps,.ps,.indd,.docx,.mov,.qt,.m4v,.mp4,.webm,.mkv,.avi,.mp3,.file', onchange: function (e) { waehlen([].slice.call(e.target.files)); } }),
        h('b', { text: 'Dateien hier ablegen oder klicken' }), h('br'), h('small', { class: 'mu', text: 'Bilder (JPG, PNG, TIF, HEIC, PSD …), Grafik (AI, EPS, INDD), PDF, Videos (MP4, MOV …), je höchstens 25 MB.' })), gewaehlt,
      h('div', { class: 'zeilen' },
        h('label', { class: 'f' }, 'Schlagwörter * (durch Komma getrennt)', h('input', { name: 'schlagwoerter', required: true, placeholder: 'Speck, Freisteller, Weihnachten' })),
        h('label', { class: 'f' }, 'Artikelnummern (falls bekannt)', h('input', { name: 'artikel', placeholder: '10012, 10013' })),
        h('label', { class: 'f' }, 'Titel (bei einer Datei)', h('input', { name: 'titel', maxlength: '200' })),
        h('label', { class: 'f' }, 'Urheber / Bildnachweis', h('input', { name: 'urheber', placeholder: ich.firma || ich.name }))),
      h('label', { class: 'f' }, 'Beschreibung', h('textarea', { name: 'beschreibung', maxlength: '2000', rows: '2' })),
      h('button', { class: 'btn pri', type: 'submit', text: 'Hochladen' }), status);
    function waehlen(l) { dateien = l; gewaehlt.textContent = l.length ? l.length + ' Datei(en): ' + l.map(function (x) { return x.name; }).join(', ') : ''; }

    leeren(app).append(h('header', { class: 'kopf' }, kopfleiste(false)), band('Medien für ' + M.name, 'Guten Tag, ' + ich.name + '. Laden Sie hier Fotos, Videos und Datenblätter für uns hoch.'), h('main', null,
      h('div', { class: 'feld' }, h('h2', { text: 'Medien hochladen' }),
        h('p', { class: 'mu', text: 'Ihre Uploads prüfen wir, bevor wir sie verwenden. Solange sie in Prüfung sind, können Sie Angaben ändern oder sie zurückziehen.' +
          (ich.lizenz ? ' Für Ihre Uploads gilt die Lizenz „' + ich.lizenz + '“.' : '') }), f),
      h('h2', { text: 'Meine Uploads' }), liste));

    async function laden() {
      var l;
      try { l = await api('GET', '/uploads'); } catch (e) { return meldung(liste, e.message); }
      leeren(liste);
      if (!l.length) liste.append(h('p', { class: 'mu', text: 'Noch keine Uploads.' }));
      l.forEach(function (m) { liste.append(uploadKarte(m, laden)); });
      hoehe();
    }
    laden();
  }

  function uploadKarte(m, neu) {
    var p = PRUEFUNG[m.pruefung] || [m.pruefung, ''];
    var txt = h('div', { style: 'padding:10px 12px;display:flex;flex-direction:column;gap:6px' }, h('b', { text: m.titel }),
      h('div', { class: 'chips' }, h('span', { class: 'chip ' + p[1], text: p[0] }),
        m.artikelnummern.map(function (a) { return h('span', { class: 'chip', text: 'Art. ' + a }); }),
        m.schlagwoerter.map(function (a) { return h('span', { class: 'chip', text: a }); })),
      m.pruef_notiz ? h('small', { class: 'mu', text: 'Hinweis: ' + m.pruef_notiz }) : null,
      h('small', { class: 'mu', text: datum(m.erstellt_am) + ' · ' + groesse(m.groesse) }));
    if (m.pruefung === 'offen') {
      txt.append(h('div', { class: 'chips' },
        h('button', { class: 'btn klein', type: 'button', onclick: async function () {
          var s = prompt('Schlagwörter (durch Komma getrennt)', m.schlagwoerter.join(', ')); if (s == null) return;
          var a = prompt('Artikelnummern (durch Komma getrennt)', m.artikelnummern.join(', ')); if (a == null) return;
          try { await api('PATCH', '/uploads/' + m.id, { schlagwoerter: s, artikelnummern: a }); neu(); } catch (e) { alert(e.message); }
        }, text: 'Schlagwörter ändern' }),
        h('button', { class: 'btn klein', type: 'button', onclick: async function () {
          if (!confirm('„' + m.titel + '“ zurückziehen?')) return;
          try { await api('DELETE', '/uploads/' + m.id); neu(); } catch (e) { alert(e.message); }
        }, text: 'Zurückziehen' })));
    }
    return h('article', { class: 'karte' },
      h('div', { class: 'bild', style: 'cursor:default' }, m.mime_typ.indexOf('image/') === 0 ? h('img', { src: '/api/portal/uploads/' + m.id + '/datei', alt: m.titel, loading: 'lazy' }) : h('span', { class: 'typ', text: m.mime_typ === 'application/pdf' ? 'PDF' : 'VIDEO' })),
      txt);
  }

  start();
})();
`;

/** Script für Websites, die den Shop per iframe einbetten: passt die Höhe des iframes an den Inhalt an. */
const EINBETTEN = String.raw`(function () {
  window.addEventListener('message', function (e) {
    var d = e.data;
    if (!d || typeof d.uplift_shop !== 'string' || typeof d.hoehe !== 'number') return;
    document.querySelectorAll('iframe[data-uplift-shop="' + d.uplift_shop.replace(/[^a-z0-9]/gi, '') + '"]').forEach(function (f) {
      if (f.contentWindow === e.source) f.style.height = Math.max(400, d.hoehe) + 'px';
    });
  });
})();
`;

@Controller('portal')
export class PortalSeiteController {
  constructor(private readonly db: DbService) {}

  @Get('portal.js')
  @Header('Content-Type', 'text/javascript; charset=utf-8')
  @Header('Cache-Control', 'no-cache')
  skript() {
    return SKRIPT;
  }

  @Get('portal.css')
  @Header('Content-Type', 'text/css; charset=utf-8')
  @Header('Cache-Control', 'no-cache')
  stil() {
    return STIL;
  }

  /** Für die eigene Website: <script src="…/portal/einbetten.js" async></script> passt die iframe-Höhe an. */
  @Get('einbetten.js')
  @Header('Content-Type', 'text/javascript; charset=utf-8')
  @Header('Cache-Control', 'public, max-age=3600')
  @Header('Access-Control-Allow-Origin', '*')
  @Header('Cross-Origin-Resource-Policy', 'cross-origin')
  einbetten() {
    return EINBETTEN;
  }

  /**
   * Die Seite selbst. Einbetten (iframe) dürfen nur die Websites, die der Mandant in den Einstellungen eingetragen hat.
   */
  @Get(':kurz')
  async seite(@Param('kurz') kurz: string, @Res() res: Response) {
    let domains: string[] = [];
    if (/^[A-Za-z0-9]{1,10}$/.test(kurz)) {
      const { rows } = await this.db.system('select a.domains from app.portal_mandant($1) m, app.portal_aussehen(m.id) a', [kurz]);
      domains = (rows[0]?.domains ?? []).filter((d: string) => /^https:\/\/[a-z0-9.-]+(:\d+)?$/i.test(d));
    }
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Content-Security-Policy',
      `default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; frame-ancestors 'self'${domains.map((d) => ' ' + d).join('')}; base-uri 'none'; form-action 'self'`);
    if (domains.length) res.removeHeader('X-Frame-Options');
    else res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.send(SEITE);
  }
}
