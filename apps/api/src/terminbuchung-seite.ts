/**
 * Öffentliche Buchungsseite /buchen/<kennung> (Migration 027). Eigenständig, ohne die interne Oberfläche.
 * Ablauf: Dauer wählen → Tag → Uhrzeit → Name, E-Mail, optional Telefon, Firma, Nachricht → bestätigt, mit Kalendereintrag (.ics).
 * Alle Texte aus der Datenbank per textContent, nie als HTML.
 */

export const BUCHEN_SEITE = `<!DOCTYPE html>
<html lang="de">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>Termin vereinbaren</title>
<link rel="stylesheet" href="/buchen/buchen.css">
</head>
<body>
<main id="app" class="karte"><p class="mu">Lädt …</p></main>
<script src="/buchen/buchen.js"></script>
</body>
</html>`;

export const BUCHEN_STIL = `
:root{color-scheme:light dark;--bg:light-dark(#fff,#18181a);--pn:light-dark(#f3f4f7,#0f0f10);--ln:light-dark(#e1e4ea,#2c2c30);--ink:light-dark(#16181d,#ececef);--mu:light-dark(#646b7a,#9a9aa3);--mc:#1d2bd8;--bad:#b4232c}
*{box-sizing:border-box}
body{margin:0;background:var(--pn);color:var(--ink);font:15px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif;padding:24px 12px}
button,input,textarea{font:inherit;color:inherit}
.karte{max-width:760px;margin:0 auto;background:var(--bg);border:1px solid var(--ln);border-radius:16px;overflow:hidden}
.kopf{padding:22px 26px;border-bottom:1px solid var(--ln);border-top:5px solid var(--mc)}
.kopf small{color:var(--mu);display:block}
.kopf h1{margin:2px 0 4px;font-size:22px}
.kopf p{margin:6px 0 0}
.inhalt{padding:20px 26px 26px}
.mu{color:var(--mu)}.fehler{color:var(--bad)}
h2{font-size:15px;margin:18px 0 8px}
.chips{display:flex;flex-wrap:wrap;gap:8px}
.chip{border:1px solid var(--ln);background:var(--bg);border-radius:999px;padding:6px 14px;cursor:pointer}
.chip[aria-pressed=true]{background:var(--mc);border-color:var(--mc);color:#fff}
.tage{display:grid;grid-template-columns:repeat(auto-fill,minmax(92px,1fr));gap:8px}
.tag{border:1px solid var(--ln);background:var(--bg);border-radius:12px;padding:8px 4px;cursor:pointer;text-align:center;line-height:1.2}
.tag b{display:block;font-size:20px}
.tag small{color:var(--mu);font-size:12px}
.tag[aria-pressed=true]{border-color:var(--mc);outline:2px solid var(--mc)}
.zeiten{display:grid;grid-template-columns:repeat(auto-fill,minmax(80px,1fr));gap:8px}
.zeit{border:1px solid var(--mc);color:var(--mc);background:var(--bg);border-radius:10px;padding:8px 0;cursor:pointer;font-weight:600}
.zeit[aria-pressed=true]{background:var(--mc);color:#fff}
form{display:grid;grid-template-columns:1fr 1fr;gap:12px;margin-top:8px}
label{display:flex;flex-direction:column;gap:4px;font-size:13px;color:var(--mu)}
label.breit,.breit{grid-column:1/-1}
.fehler:empty{display:none}
input,textarea{background:var(--bg);border:1px solid var(--ln);border-radius:8px;padding:9px 11px;width:100%}
input:focus,textarea:focus{outline:2px solid var(--mc);outline-offset:-1px}
.versteckt{position:absolute;left:-9999px;width:1px;height:1px;overflow:hidden}
.btn{border:1px solid var(--mc);background:var(--mc);color:#fff;border-radius:10px;padding:10px 18px;cursor:pointer;font-weight:600;text-decoration:none;display:inline-block}
.btn.zweit{background:var(--bg);color:var(--mc)}
.btn:disabled{opacity:.5;cursor:default}
.wahl{grid-column:1/-1;background:var(--pn);border-radius:10px;padding:10px 14px}
.ok{font-size:40px;line-height:1;color:var(--mc)}
@media (max-width:560px){form{grid-template-columns:1fr}.kopf,.inhalt{padding-left:16px;padding-right:16px}}
`;

export const BUCHEN_SKRIPT = String.raw`(function(){
var app=document.getElementById('app');
var k=decodeURIComponent(location.pathname.split('/').filter(Boolean)[1]||'');
var api='/api/v1/buchen/'+encodeURIComponent(k);
var info,dauer,tage=[],tag=null,zeit=null;
function el(t,c,x){var e=document.createElement(t);if(c)e.className=c;if(x!=null)e.textContent=x;return e}
function datumLang(d){return new Date(d+'T12:00:00').toLocaleDateString('de-DE',{weekday:'long',day:'numeric',month:'long',year:'numeric'})}
function json(r){return r.json().catch(function(){return{}}).then(function(j){if(!r.ok)throw new Error(j.message||'Fehler '+r.status);return j})}
function kopf(){var h=el('header','kopf');h.appendChild(el('small','',info.mandant));h.appendChild(el('h1','',info.titel+' mit '+info.benutzer));
 if(info.ort)h.appendChild(el('p','mu','Ort: '+info.ort));if(info.einleitung)h.appendChild(el('p','',info.einleitung));return h}
function zeichnen(){app.textContent='';app.appendChild(kopf());var i=el('div','inhalt');app.appendChild(i);
 if(info.dauern.length>1){i.appendChild(el('h2','','Dauer'));var c=el('div','chips');info.dauern.forEach(function(d){var b=el('button','chip',d+' Minuten');b.type='button';b.setAttribute('aria-pressed',String(d===dauer));b.onclick=function(){dauer=d;tag=null;zeit=null;laden()};c.appendChild(b)});i.appendChild(c)}
 else i.appendChild(el('p','mu','Dauer: '+dauer+' Minuten'));
 i.appendChild(el('h2','','Tag wählen'));
 if(!tage.length){i.appendChild(el('p','mu','Zurzeit ist keine Zeit frei. Bitte später noch einmal schauen oder direkt Kontakt aufnehmen.'));return}
 var t=el('div','tage');tage.forEach(function(x){var d=new Date(x.datum+'T12:00:00'),b=el('button','tag');b.type='button';b.setAttribute('aria-pressed',String(tag===x));
  b.appendChild(el('small','',d.toLocaleDateString('de-DE',{weekday:'short'})));b.appendChild(el('b','',String(d.getDate())));b.appendChild(el('small','',d.toLocaleDateString('de-DE',{month:'short'})+' · '+x.zeiten.length+' frei'));
  b.onclick=function(){tag=x;zeit=null;zeichnen()};t.appendChild(b)});i.appendChild(t);
 if(!tag)return;
 i.appendChild(el('h2','','Uhrzeit am '+datumLang(tag.datum)));var z=el('div','zeiten');
 tag.zeiten.forEach(function(s){var b=el('button','zeit',s);b.type='button';b.setAttribute('aria-pressed',String(zeit===s));b.onclick=function(){zeit=s;zeichnen();var f=document.querySelector('form input[name=name]');if(f)f.focus()};z.appendChild(b)});i.appendChild(z);
 if(!zeit)return;
 i.appendChild(el('h2','','Ihre Angaben'));var f=el('form');f.noValidate=false;
 f.appendChild(el('div','wahl',datumLang(tag.datum)+', '+zeit+' Uhr · '+dauer+' Minuten'));
 function feld(n,l,typ,pflicht,breit){var lb=el('label',breit?'breit':'',l+(pflicht?' *':''));var e=typ==='textarea'?el('textarea'):el('input');if(typ!=='textarea')e.type=typ;e.name=n;e.required=!!pflicht;if(typ==='textarea')e.rows=3;lb.appendChild(e);f.appendChild(lb);return e}
 feld('name','Name','text',true);feld('email','E-Mail','email',true);feld('telefon','Telefon','tel');feld('firma','Firma','text');feld('nachricht','Worum geht es?','textarea',false,true);
 var hp=el('label','versteckt','Website');var hpi=el('input');hpi.name='website';hpi.tabIndex=-1;hpi.autocomplete='off';hp.appendChild(hpi);f.appendChild(hp);
 var fe=el('p','fehler breit');var knopf=el('button','btn','Termin verbindlich buchen');knopf.type='submit';var zeile=el('div','breit');zeile.appendChild(knopf);f.appendChild(fe);f.appendChild(zeile);
 f.onsubmit=function(ev){ev.preventDefault();knopf.disabled=true;fe.textContent='';var d={datum:tag.datum,beginn:zeit,dauer:dauer};
  Array.prototype.forEach.call(f.elements,function(x){if(x.name)d[x.name]=x.value});
  fetch(api,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(d)}).then(json).then(fertig).catch(function(e){fe.textContent=e.message;knopf.disabled=false;if(/frei|vergeben/.test(e.message)){zeit=null;laden(e.message)}})};
 i.appendChild(f)}
function fertig(r){app.textContent='';app.appendChild(kopf());var i=el('div','inhalt');app.appendChild(i);i.appendChild(el('div','ok','✓'));
 i.appendChild(el('h2','','Ihr Termin ist gebucht.'));i.appendChild(el('p','',datumLang(r.datum)+', '+r.beginn+' Uhr, '+r.dauer+' Minuten mit '+r.benutzer+(r.ort?' · '+r.ort:'')));
 var a=el('a','btn zweit','In meinen Kalender eintragen');a.href=URL.createObjectURL(new Blob([r.ics],{type:'text/calendar'}));a.download='termin.ics';i.appendChild(a)}
function laden(hinweis){fetch(api+'/zeiten?dauer='+dauer).then(json).then(function(j){tage=j.tage;if(tag)tag=tage.filter(function(x){return x.datum===tag.datum})[0]||null;zeichnen();if(hinweis){var p=el('p','fehler',hinweis);app.querySelector('.inhalt').prepend(p)}}).catch(fehler)}
function fehler(e){app.textContent='';var i=el('div','inhalt');i.appendChild(el('p','fehler',e.message||'Die Seite konnte nicht geladen werden.'));app.appendChild(i)}
fetch(api).then(json).then(function(j){info=j;dauer=j.dauern[0];document.title=j.titel+' – '+j.benutzer;if(j.farbe)document.documentElement.style.setProperty('--mc',j.farbe);laden()}).catch(fehler);
})();`;
