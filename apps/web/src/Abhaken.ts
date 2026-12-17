// Kurze Animation, wenn etwas als erledigt/abgeschlossen abgehakt wird: grüner Haken springt aus dem Kästchen,
// ein Ring und ein paar Konfetti-Punkte fliegen weg (ca. 0,7 s). Mit „Bewegung reduzieren“ nur der Haken.
const FARBEN = ['#1f9d55', '#e3001b', '#f5b400', '#0f6cbd'];

export function abhakAnimation(el: Element | null) {
  if (!el || typeof document === 'undefined') return;
  const r = el.getBoundingClientRect();
  if (!r.width && !r.height) return;
  const d = document.createElement('div');
  d.className = 'abhaken';
  d.setAttribute('aria-hidden', 'true');
  d.style.left = `${r.left + r.width / 2}px`;
  d.style.top = `${r.top + r.height / 2}px`;
  const punkte = Array.from({ length: 12 }, (_, i) => {
    const w = (i / 12) * Math.PI * 2 + Math.random() * 0.3, q = 26 + Math.random() * 16;
    return `<i style="--x:${(Math.cos(w) * q).toFixed(1)}px;--y:${(Math.sin(w) * q).toFixed(1)}px;background:${FARBEN[i % 4]}"></i>`;
  }).join('');
  d.innerHTML = `<u></u><b>✓</b>${punkte}`;
  document.body.append(d);
  el.classList.remove('abhaken-pop');
  void (el as HTMLElement).offsetWidth;
  el.classList.add('abhaken-pop');
  window.setTimeout(() => { d.remove(); el.classList.remove('abhaken-pop'); }, 750);
}
