import { Controller, Get, Header, Param, Res } from '@nestjs/common';
import type { Response } from 'express';

/**
 * Die Portal-Seite für Externe als eigenständige HTML-Seite (ohne die interne Oberfläche):
 *   /portal/<kürzel>   z. B. /portal/ol für Oberland GmbH
 * Lieferanten, Fotografen und Agenturen laden dort hoch, Kunden nutzen den Shop.
 * Das Skript liegt unter /portal/portal.js (die Sicherheitsrichtlinie erlaubt kein eingebettetes Skript).
 */

const SEITE = `<!DOCTYPE html>
<html lang="de">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>Medienportal</title>
<style>
:root{color-scheme:light dark;--bg:light-dark(#fff,#0d0e18);--pn:light-dark(#f4f5f9,#151728);--ln:light-dark(#dde0ea,#2a2e45);--ink:light-dark(#14110f,#eceef7);--mu:light-dark(#5b6072,#9da3bd);--ac:light-dark(#1d2bd8,#8d97ff);--ok:#1f8a4c;--warn:#c27c0e;--bad:#b4232c}
*{box-sizing:border-box}
body{margin:0;background:var(--pn);color:var(--ink);font:15px/1.5 system-ui,sans-serif}
header{background:var(--bg);border-bottom:1px solid var(--ln);padding:14px 20px;display:flex;align-items:center;gap:14px;flex-wrap:wrap}
header .logo{width:34px;height:34px;border-radius:9px;background:var(--mf,var(--ac));color:#fff;display:grid;place-items:center;font-weight:800}
header h1{font-size:18px;margin:0}header .mu{font-size:13px}header .rechts{margin-left:auto;display:flex;gap:8px;align-items:center}
main{max-width:1100px;margin:0 auto;padding:20px}
.karte{background:var(--bg);border:1px solid var(--ln);border-radius:12px;padding:18px;margin-bottom:16px}
.schmal{max-width:480px;margin:20px auto}
h2{font-size:17px;margin:0 0 12px}
label{display:flex;flex-direction:column;gap:4px;font-size:13px;color:var(--mu);margin-bottom:10px}
label.check{flex-direction:row;align-items:flex-start;gap:8px;color:var(--ink)}
input,select,textarea{font:inherit;color:var(--ink);background:var(--bg);border:1px solid var(--ln);border-radius:8px;padding:8px 10px}
textarea{min-height:70px}
button{font:inherit;border:1px solid var(--ln);background:var(--bg);color:var(--ink);border-radius:8px;padding:8px 14px;cursor:pointer}
button.pri{background:var(--ac);border-color:var(--ac);color:#fff}button:disabled{opacity:.5;cursor:default}
button.link{border:0;background:none;color:var(--ac);padding:0;text-decoration:underline}
.mu{color:var(--mu)}.fehler{color:var(--bad)}.ok{color:var(--ok)}
.reiter{display:flex;gap:6px;margin-bottom:14px}.reiter button[aria-selected=true]{background:var(--ac);color:#fff;border-color:var(--ac)}
.raster{display:grid;grid-template-columns:repeat(auto-fill,minmax(210px,1fr));gap:14px}
.medium{background:var(--bg);border:1px solid var(--ln);border-radius:12px;overflow:hidden;display:flex;flex-direction:column}
.medium .bild{aspect-ratio:4/3;background:var(--pn);display:grid;place-items:center;color:var(--mu)}
.medium .bild img{width:100%;height:100%;object-fit:contain;-webkit-user-drag:none}
.medium .txt{padding:10px 12px;display:flex;flex-direction:column;gap:6px;flex:1}
.chips{display:flex;flex-wrap:wrap;gap:5px}.chip{font-size:12px;border-radius:99px;padding:1px 8px;background:var(--pn);border:1px solid var(--ln)}
.chip.ok{color:var(--ok)}.chip.warn{color:var(--warn)}.chip.bad{color:var(--bad)}
.ablage{border:2px dashed var(--ln);border-radius:12px;padding:20px;text-align:center;cursor:pointer;display:block;color:var(--ink)}
.ablage input{display:none}
.zeilen{display:grid;grid-template-columns:1fr 1fr;gap:0 12px}@media(max-width:640px){.zeilen{grid-template-columns:1fr}}
dialog{border:1px solid var(--ln);border-radius:14px;max-width:640px;width:calc(100% - 24px);background:var(--bg);color:var(--ink);padding:20px}
dialog::backdrop{background:rgb(0 0 0/.4)}
.lizenztext{white-space:pre-wrap;max-height:240px;overflow:auto;background:var(--pn);border-radius:8px;padding:10px;font-size:13px}
table{width:100%;border-collapse:collapse;font-size:14px}td,th{text-align:left;padding:6px 8px;border-bottom:1px solid var(--ln);vertical-align:top}
</style>
</head>
<body>
<header><div class="logo" id="logo">U</div><div><h1 id="titel">Medienportal</h1><div class="mu" id="untertitel">Uploads für Partner · Medien-Shop für Kunden</div></div><div class="rechts" id="kopf"></div></header>
<main id="inhalt"><p class="mu">Lädt …</p></main>
<script src="/portal/portal.js"></script>
</body>
</html>`;

const SKRIPT = String.raw`'use strict';
(function () {
  var teile = location.pathname.split('/').filter(Boolean);
  var kurz = (teile[1] || '').toLowerCase();
  var params = new URLSearchParams(location.search);
  var inhalt = document.getElementById('inhalt');
  var kopf = document.getElementById('kopf');
  var mandant = null, ich = null;
  var ROLLEN = { lieferant: 'Lieferant', fotograf: 'Fotograf/in', agentur: 'Agentur', kunde: 'Kunde (Medien-Shop)' };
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
      var c = arguments[i];
      if (c == null || c === false) continue;
      [].concat(c).forEach(function (x) { if (x != null && x !== false) el.append(x instanceof Node ? x : String(x)); });
    }
    return el;
  }
  function leeren(el) { while (el.firstChild) el.removeChild(el.firstChild); return el; }
  function datum(s) { return s ? new Date(s).toLocaleDateString('de-DE') : ''; }
  function groesse(n) { return n > 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB'; }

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
    try { mandant = await api('GET', '/mandant/' + encodeURIComponent(kurz)); }
    catch (e) { leeren(inhalt).append(h('div', { class: 'karte schmal' }, h('h2', { text: 'Portal nicht gefunden' }), h('p', { class: 'mu', text: 'Bitte den Link prüfen, den Sie von uns erhalten haben.' }))); return; }
    document.title = 'Medienportal · ' + mandant.name;
    document.getElementById('titel').textContent = 'Medienportal ' + mandant.name;
    document.getElementById('logo').textContent = mandant.kurz;
    if (mandant.farbe) document.documentElement.style.setProperty('--mf', mandant.farbe);
    if (params.get('einladung')) return einladung(params.get('einladung'));
    try { ich = await api('GET', '/ich'); } catch (e) { ich = null; }
    zeigen();
  }

  function zeigen() {
    leeren(kopf);
    if (!ich) return eingang('anmelden');
    kopf.append(h('span', { class: 'mu', text: ich.name + ' · ' + ROLLEN[ich.rolle] }),
      h('button', { onclick: async function () { await api('POST', '/abmelden'); ich = null; zeigen(); }, text: 'Abmelden' }));
    if (ich.rolle === 'kunde') shop(); else uploads();
  }

  // ------------------------------------------------------------ Anmelden, registrieren, Einladung

  function eingang(art) {
    var box = h('div', { class: 'karte schmal' });
    var tabs = h('div', { class: 'reiter', role: 'tablist' },
      h('button', { role: 'tab', 'aria-selected': String(art === 'anmelden'), onclick: function () { eingang('anmelden'); }, text: 'Anmelden' }),
      h('button', { role: 'tab', 'aria-selected': String(art === 'registrieren'), onclick: function () { eingang('registrieren'); }, text: 'Registrieren' }));
    var info = h('div');
    box.append(tabs);
    if (art === 'anmelden') {
      var f = h('form', { onsubmit: async function (ev) {
        ev.preventDefault();
        try { ich = await api('POST', '/anmelden', { mandant: kurz, email: f.email.value, passwort: f.passwort.value }); zeigen(); }
        catch (e) { meldung(info, e.message); }
      } },
        h('label', null, 'E-Mail', h('input', { name: 'email', type: 'email', required: true, autocomplete: 'username' })),
        h('label', null, 'Passwort', h('input', { name: 'passwort', type: 'password', required: true, autocomplete: 'current-password' })),
        h('button', { class: 'pri', type: 'submit', text: 'Anmelden' }), info,
        h('p', { class: 'mu', text: 'Passwort vergessen? Bitte Ihre Ansprechperson bei uns um einen neuen Einladungslink.' }));
      box.append(f);
    } else {
      var r = h('form', { onsubmit: async function (ev) {
        ev.preventDefault();
        if (r.passwort.value !== r.passwort2.value) return meldung(info, 'Die Passwörter stimmen nicht überein.');
        try {
          var d = await api('POST', '/registrieren', { mandant: kurz, rolle: r.rolle.value, name: r.name.value, firma: r.firma.value,
            email: r.email.value, telefon: r.telefon.value, nachricht: r.nachricht.value, passwort: r.passwort.value, datenschutz: r.datenschutz.checked });
          leeren(box).append(h('h2', { text: 'Anfrage gesendet' }), h('p', { text: d.nachricht }),
            h('button', { onclick: function () { eingang('anmelden'); }, text: 'Zur Anmeldung' }));
        } catch (e) { meldung(info, e.message); }
      } },
        h('label', null, 'Ich bin', h('select', { name: 'rolle', required: true },
          Object.keys(ROLLEN).map(function (k) { return h('option', { value: k, text: ROLLEN[k] }); }))),
        h('div', { class: 'zeilen' },
          h('label', null, 'Name', h('input', { name: 'name', required: true, autocomplete: 'name' })),
          h('label', null, 'Firma', h('input', { name: 'firma', autocomplete: 'organization' })),
          h('label', null, 'E-Mail', h('input', { name: 'email', type: 'email', required: true, autocomplete: 'email' })),
          h('label', null, 'Telefon', h('input', { name: 'telefon', autocomplete: 'tel' })),
          h('label', null, 'Passwort (mind. 10 Zeichen)', h('input', { name: 'passwort', type: 'password', required: true, minlength: '10', autocomplete: 'new-password' })),
          h('label', null, 'Passwort wiederholen', h('input', { name: 'passwort2', type: 'password', required: true, minlength: '10', autocomplete: 'new-password' }))),
        h('label', null, 'Nachricht an uns (optional)', h('textarea', { name: 'nachricht', maxlength: '2000', placeholder: 'z. B. für welche Produkte Sie Fotos liefern oder wofür Sie Medien brauchen' })),
        h('label', { class: 'check' }, h('input', { type: 'checkbox', name: 'datenschutz', required: true }),
          h('span', { text: 'Ich bin einverstanden, dass meine Angaben zur Prüfung und Verwaltung des Zugangs gespeichert werden.' })),
        h('button', { class: 'pri', type: 'submit', text: 'Zugang beantragen' }), info,
        h('p', { class: 'mu', text: 'Wir prüfen jede Anfrage und schalten den Zugang frei. Kunden sehen danach alle Medien, die wir für den Shop freigegeben haben.' }));
      box.append(r);
    }
    leeren(inhalt).append(box);
  }

  async function einladung(token) {
    var box = h('div', { class: 'karte schmal' });
    leeren(inhalt).append(box);
    var e;
    try { e = await api('GET', '/einladung/' + encodeURIComponent(token)); }
    catch (x) { box.append(h('h2', { text: 'Einladung ungültig' }), h('p', { class: 'mu', text: 'Der Link ist abgelaufen oder wurde schon benutzt. Bitte fordern Sie einen neuen an.' }),
      h('button', { onclick: function () { history.replaceState(null, '', location.pathname); eingang('anmelden'); }, text: 'Zur Anmeldung' })); return; }
    var info = h('div');
    var f = h('form', { onsubmit: async function (ev) {
      ev.preventDefault();
      if (f.passwort.value !== f.passwort2.value) return meldung(info, 'Die Passwörter stimmen nicht überein.');
      try {
        await api('POST', '/einladung', { token: token, passwort: f.passwort.value });
        history.replaceState(null, '', location.pathname);
        ich = await api('POST', '/anmelden', { mandant: kurz, email: e.email, passwort: f.passwort.value });
        zeigen();
      } catch (x) { meldung(info, x.message); }
    } },
      h('input', { type: 'hidden', name: 'username', value: e.email, autocomplete: 'username' }),
      h('label', null, 'Neues Passwort (mind. 10 Zeichen)', h('input', { name: 'passwort', type: 'password', required: true, minlength: '10', autocomplete: 'new-password' })),
      h('label', null, 'Passwort wiederholen', h('input', { name: 'passwort2', type: 'password', required: true, minlength: '10', autocomplete: 'new-password' })),
      h('button', { class: 'pri', type: 'submit', text: 'Passwort setzen und anmelden' }), info);
    box.append(h('h2', { text: 'Willkommen, ' + e.name }), h('p', { class: 'mu', text: 'Zugang als ' + ROLLEN[e.rolle] + ' bei ' + e.mandant_name + ' (' + e.email + ').' }), f);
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
          await api('POST', '/uploads', d, { 'content-type': d.type || 'application/octet-stream', 'x-dateiname': encodeURIComponent(d.name),
            'x-schlagwoerter': encodeURIComponent(f.schlagwoerter.value), 'x-artikel': encodeURIComponent(f.artikel.value),
            'x-urheber': encodeURIComponent(f.urheber.value), 'x-beschreibung': encodeURIComponent(f.beschreibung.value),
            ...(dateien.length === 1 && f.titel.value ? { 'x-titel': encodeURIComponent(f.titel.value) } : {}) });
          ok++;
        } catch (e) { fehler.push(d.name + ': ' + e.message); }
      }
      meldung(status, ok + ' Datei' + (ok === 1 ? '' : 'en') + ' hochgeladen. ' + fehler.join(' '), fehler.length ? 'fehler' : 'ok');
      if (ok) { dateien = []; gewaehlt.textContent = ''; f.reset(); laden(); }
    } },
      h('label', { class: 'ablage', ondragover: function (e) { e.preventDefault(); }, ondrop: function (e) { e.preventDefault(); waehlen([].slice.call(e.dataTransfer.files)); } },
        h('input', { type: 'file', multiple: true, accept: 'image/jpeg,image/png,image/webp,application/pdf,video/mp4',
          onchange: function (e) { waehlen([].slice.call(e.target.files)); } }),
        h('b', { text: 'Dateien hier ablegen oder klicken' }), h('br'),
        h('small', { class: 'mu', text: 'JPEG, PNG, WebP, PDF oder MP4, je höchstens 32 MB.' })), gewaehlt,
      h('div', { class: 'zeilen' },
        h('label', null, 'Schlagwörter (Pflicht, durch Komma getrennt)', h('input', { name: 'schlagwoerter', required: true, placeholder: 'Speck, Freisteller, Weihnachten' })),
        h('label', null, 'Artikelnummern (falls bekannt)', h('input', { name: 'artikel', placeholder: '10012, 10013' })),
        h('label', null, 'Titel (bei einer Datei)', h('input', { name: 'titel', maxlength: '200' })),
        h('label', null, 'Urheber / Bildnachweis', h('input', { name: 'urheber', placeholder: ich.firma || ich.name }))),
      h('label', null, 'Beschreibung', h('textarea', { name: 'beschreibung', maxlength: '2000' })),
      h('button', { class: 'pri', type: 'submit', text: 'Hochladen' }), status);
    function waehlen(l) { dateien = l; gewaehlt.textContent = l.length ? l.length + ' Datei(en): ' + l.map(function (x) { return x.name; }).join(', ') : ''; }

    leeren(inhalt).append(
      h('div', { class: 'karte' }, h('h2', { text: 'Medien hochladen' }),
        h('p', { class: 'mu', text: 'Ihre Uploads prüfen wir, bevor wir sie verwenden. Solange sie in Prüfung sind, können Sie Angaben ändern oder sie zurückziehen.' +
          (ich.lizenz ? ' Für Ihre Uploads gilt die Lizenz „' + ich.lizenz + '“.' : '') }), f),
      h('h2', { text: 'Meine Uploads' }), liste);

    async function laden() {
      var l;
      try { l = await api('GET', '/uploads'); } catch (e) { return meldung(liste, e.message); }
      leeren(liste);
      if (!l.length) liste.append(h('p', { class: 'mu', text: 'Noch keine Uploads.' }));
      l.forEach(function (m) { liste.append(uploadKarte(m, laden)); });
    }
    laden();
  }

  function uploadKarte(m, neu) {
    var p = PRUEFUNG[m.pruefung] || [m.pruefung, ''];
    var txt = h('div', { class: 'txt' }, h('b', { text: m.titel }),
      h('div', { class: 'chips' }, h('span', { class: 'chip ' + p[1], text: p[0] }),
        m.artikelnummern.map(function (a) { return h('span', { class: 'chip', text: 'Art. ' + a }); }),
        m.schlagwoerter.map(function (a) { return h('span', { class: 'chip', text: a }); })),
      m.pruef_notiz ? h('small', { class: 'mu', text: 'Hinweis: ' + m.pruef_notiz }) : null,
      h('small', { class: 'mu', text: datum(m.erstellt_am) + ' · ' + groesse(m.groesse) }));
    if (m.pruefung === 'offen') {
      txt.append(h('div', { class: 'chips' },
        h('button', { onclick: async function () {
          var s = prompt('Schlagwörter (durch Komma getrennt)', m.schlagwoerter.join(', '));
          if (s == null) return;
          var a = prompt('Artikelnummern (durch Komma getrennt)', m.artikelnummern.join(', '));
          if (a == null) return;
          try { await api('PATCH', '/uploads/' + m.id, { schlagwoerter: s, artikelnummern: a }); neu(); } catch (e) { alert(e.message); }
        }, text: 'Schlagwörter ändern' }),
        h('button', { onclick: async function () {
          if (!confirm('„' + m.titel + '“ zurückziehen?')) return;
          try { await api('DELETE', '/uploads/' + m.id); neu(); } catch (e) { alert(e.message); }
        }, text: 'Zurückziehen' })));
    }
    return h('article', { class: 'medium' },
      h('div', { class: 'bild' }, m.mime_typ.indexOf('image/') === 0 ? h('img', { src: '/api/portal/uploads/' + m.id + '/datei', alt: m.titel, loading: 'lazy' }) : (m.mime_typ === 'application/pdf' ? 'PDF' : 'Video')),
      txt);
  }

  // ------------------------------------------------------------ Shop (Kunden)

  async function shop() {
    var raster = h('div', { class: 'raster' });
    var such = h('input', { type: 'search', placeholder: 'Suchen: Titel, Artikelnummer, Schlagwort …', style: 'flex:1' });
    var daten = null, t = null;
    such.addEventListener('input', function () { clearTimeout(t); t = setTimeout(laden, 250); });
    leeren(inhalt).append(
      h('div', { class: 'karte' }, h('h2', { text: 'Medien-Shop' }),
        h('p', { class: 'mu', text: 'Alle Medien, die wir für Sie freigegeben haben. Vor jedem Download bestätigen Sie unsere Nutzungslizenz und die Lizenzbedingungen des Mediums.' }),
        h('div', { style: 'display:flex;gap:8px' }, such)), raster);

    async function laden() {
      try { daten = await api('GET', '/shop?q=' + encodeURIComponent(such.value)); } catch (e) { return meldung(raster, e.message); }
      leeren(raster);
      if (!daten.medien.length) raster.append(h('p', { class: 'mu', text: such.value ? 'Nichts gefunden.' : 'Zurzeit sind keine Medien freigegeben.' }));
      daten.medien.forEach(function (m) {
        raster.append(h('article', { class: 'medium' },
          h('div', { class: 'bild' }, m.mime_typ.indexOf('image/') === 0 ? h('img', { src: '/api/portal/shop/' + m.id + '/vorschau', alt: m.titel, loading: 'lazy' }) : (m.mime_typ === 'application/pdf' ? 'PDF' : 'Video')),
          h('div', { class: 'txt' }, h('b', { text: m.titel }),
            h('div', { class: 'chips' }, m.artikelnummern.map(function (a) { return h('span', { class: 'chip', text: 'Art. ' + a }); }),
              m.schlagwoerter.slice(0, 4).map(function (a) { return h('span', { class: 'chip', text: a }); })),
            m.bildnachweis ? h('small', { class: 'mu', text: m.bildnachweis }) : null,
            h('small', { class: 'mu', text: (m.rechte_bis ? 'Nutzung bis ' + datum(m.rechte_bis) : 'Nutzung unbefristet') + ' · ' + groesse(m.groesse) }),
            h('button', { class: 'pri', disabled: !daten.nutzungslizenz, onclick: function () { bestaetigen(m); },
              text: m.bestaetigt_bis ? 'Erneut herunterladen' : 'Lizenz bestätigen & herunterladen' }))));
      });
      if (!daten.nutzungslizenz && daten.medien.length) raster.prepend(h('p', { class: 'fehler', text: 'Der Shop ist noch nicht freigeschaltet (Nutzungslizenz fehlt).' }));
    }

    function bestaetigen(m) {
      var n = daten.nutzungslizenz;
      var info = h('div');
      var dlg = h('dialog');
      var haken = h('input', { type: 'checkbox', required: true });
      var zweck = h('input', { maxlength: '500', placeholder: 'z. B. Prospekt KW 50, Webshop, Social Media' });
      var lizenzen = m.medienlizenzen.map(function (l) {
        return h('li', null, h('b', { text: l.bezeichnung }),
          l.rechteinhaber ? ' · Rechteinhaber: ' + l.rechteinhaber : '', l.bildnachweis ? ' · Bildnachweis: „' + l.bildnachweis + '“' : '',
          ' · Kanäle: ' + (l.kanaele.length ? l.kanaele.join(', ') : 'ohne Einschränkung'),
          ' · gültig ' + (l.gueltig_bis ? 'bis ' + datum(l.gueltig_bis) : 'unbefristet'), l.hinweis ? h('div', { class: 'mu', text: l.hinweis }) : null);
      });
      var f = h('form', { onsubmit: async function (ev) {
        ev.preventDefault();
        try {
          var r = await api('POST', '/shop/' + m.id + '/bestaetigen', { nutzungslizenz_id: n.id, akzeptiert: haken.checked, zweck: zweck.value });
          var a = h('a', { href: r.url, download: '' });
          document.body.append(a); a.click(); a.remove();
          dlg.close(); laden();
        } catch (e) { meldung(info, e.message); if (e.status === 409) laden(); }
      } },
        h('h2', { text: m.titel }),
        h('h3', { text: 'Lizenz des Mediums' }), h('ul', null, lizenzen),
        h('h3', { text: n.titel + ' (Fassung ' + n.version + ')' }), h('div', { class: 'lizenztext', text: n.text }),
        h('label', null, 'Verwendungszweck (optional)', zweck),
        h('label', { class: 'check' }, haken, h('span', { text: 'Ich habe die Nutzungslizenz (Fassung ' + n.version + ') und die Lizenzbedingungen des Mediums gelesen und akzeptiere sie. Ich verwende das Medium nur im erlaubten Umfang und nenne den Bildnachweis.' })),
        info,
        h('div', { class: 'chips' }, h('button', { class: 'pri', type: 'submit', text: 'Bestätigen und herunterladen' }),
          h('button', { type: 'button', onclick: function () { dlg.close(); }, text: 'Abbrechen' })));
      dlg.append(f);
      dlg.addEventListener('close', function () { dlg.remove(); });
      document.body.append(dlg);
      dlg.showModal();
    }
    laden();
  }

  start();
})();
`;

@Controller('portal')
export class PortalSeiteController {
  @Get('portal.js')
  @Header('Content-Type', 'text/javascript; charset=utf-8')
  @Header('Cache-Control', 'no-cache')
  skript() {
    return SKRIPT;
  }

  @Get(':kurz')
  seite(@Param('kurz') _kurz: string, @Res() res: Response) {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache');
    res.send(SEITE);
  }
}
