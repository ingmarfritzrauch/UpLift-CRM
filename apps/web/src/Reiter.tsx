import { createContext, ReactNode, useContext, useEffect, useRef, useState } from 'react';

/** Eigene Reihenfolge der Reiter je Ansicht (aus /ich) und Speichern einer neuen Reihenfolge. */
export type ReiterFolge = { folge: Record<string, string[]>; setzen: (ansicht: string, reihenfolge: string[]) => void };
export const ReiterKontext = createContext<ReiterFolge>({ folge: {}, setzen: () => undefined });

/** Sortiert Reiter nach der gespeicherten Reihenfolge; unbekannte oder neue Reiter bleiben in Standardreihenfolge dahinter. */
export function sortiert<T extends readonly [string, ...unknown[]]>(liste: readonly T[], folge: string[] | undefined): T[] {
  if (!folge?.length) return [...liste];
  const pos = (k: string, i: number) => { const p = folge.indexOf(k); return p < 0 ? 1000 + i : p; };
  return liste.map((x, i) => [x, pos(x[0], i)] as const).sort((a, b) => a[1] - b[1]).map(([x]) => x);
}

/** Reiter einer Ansicht in der Reihenfolge des Benutzers. */
export function useReiter<T extends readonly [string, ...unknown[]]>(ansicht: string, liste: readonly T[]): T[] {
  return sortiert(liste, useContext(ReiterKontext).folge[ansicht]);
}

/** Sortierfunktion für eine Ansicht, wenn die Reiterliste erst später im Komponentenkörper entsteht. */
export function useReiterSortierer(ansicht: string) {
  const folge = useContext(ReiterKontext).folge[ansicht];
  return <T extends readonly [string, ...unknown[]]>(liste: readonly T[]) => sortiert(liste, folge);
}

/**
 * Reiterleiste, deren Reihenfolge jeder Benutzer per Drag & Drop (oder Alt + Pfeiltaste) ändern kann.
 * Die Reihenfolge wird je Benutzer und Ansicht gespeichert; ↺ stellt die Standardreihenfolge wieder her.
 */
const istTouch = typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)').matches;

export function Reiterleiste({ ansicht, reiter, aktiv, onWahl, klein }: {
  ansicht: string; reiter: { key: string; inhalt: ReactNode }[]; aktiv: string; onWahl: (k: string) => void; klein?: boolean;
}) {
  const { folge, setzen } = useContext(ReiterKontext);
  const ziehe = useRef<string | null>(null);
  const [ueber, setUeber] = useState<string | null>(null);
  const keys = reiter.map((r) => r.key);
  const leiste = useRef<HTMLDivElement>(null);
  const verschiebenRef = useRef<(k: string, ziel: number) => void>(() => undefined);
  const keysRef = useRef(keys);
  keysRef.current = keys;
  verschiebenRef.current = verschieben;
  // Touch (iPhone/iPad): HTML5-Drag geht dort nicht zuverlässig. Halten (~380 ms), dann ziehen;
  // wer vorher mehr als 8 px bewegt, wischt und die Leiste scrollt normal.
  useEffect(() => {
    const el = leiste.current;
    if (!el) return;
    let timer: number | undefined;
    let start: { x: number; y: number; key: string } | null = null;
    let aktivZieh: string | null = null;
    let ziel: string | null = null;
    let klickSperren = false;
    const keyBei = (x: number, y: number) =>
      (document.elementFromPoint(x, y)?.closest('[data-reiter]') as HTMLElement | null)?.dataset.reiter ?? null;
    const ende = () => {
      window.clearTimeout(timer);
      if (aktivZieh) {
        el.classList.remove('zieht');
        if (ziel && ziel !== aktivZieh) verschiebenRef.current(aktivZieh, keysRef.current.indexOf(ziel));
        klickSperren = true;
        window.setTimeout(() => { klickSperren = false; }, 400);
      }
      start = null; aktivZieh = null; ziel = null; setUeber(null);
    };
    const onStart = (e: TouchEvent) => {
      const t = e.touches[0];
      const key = (e.target as HTMLElement).closest<HTMLElement>('[data-reiter]')?.dataset.reiter;
      if (!t || !key || e.touches.length > 1) return;
      start = { x: t.clientX, y: t.clientY, key };
      timer = window.setTimeout(() => {
        if (!start) return;
        aktivZieh = start.key;
        el.classList.add('zieht');
        navigator.vibrate?.(15);
      }, 380);
    };
    const onMove = (e: TouchEvent) => {
      const t = e.touches[0];
      if (!t || !start) return;
      if (!aktivZieh) {
        if (Math.hypot(t.clientX - start.x, t.clientY - start.y) > 8) { window.clearTimeout(timer); start = null; }
        return;
      }
      e.preventDefault();
      ziel = keyBei(t.clientX, t.clientY);
      setUeber(ziel && ziel !== aktivZieh ? ziel : null);
    };
    const onClick = (e: MouseEvent) => { if (klickSperren) { klickSperren = false; e.stopPropagation(); e.preventDefault(); } };
    el.addEventListener('touchstart', onStart, { passive: true });
    el.addEventListener('touchmove', onMove, { passive: false });
    el.addEventListener('touchend', ende);
    el.addEventListener('touchcancel', ende);
    el.addEventListener('click', onClick, true);
    const onMenue = (e: Event) => { if (start || aktivZieh) e.preventDefault(); };
    el.addEventListener('contextmenu', onMenue);
    return () => {
      window.clearTimeout(timer);
      el.removeEventListener('touchstart', onStart);
      el.removeEventListener('touchmove', onMove);
      el.removeEventListener('touchend', ende);
      el.removeEventListener('touchcancel', ende);
      el.removeEventListener('click', onClick, true);
      el.removeEventListener('contextmenu', onMenue);
    };
  }, []);
  function verschieben(k: string, ziel: number) {
    const von = keys.indexOf(k);
    if (von < 0 || ziel < 0 || ziel >= keys.length || von === ziel) return;
    const neu = [...keys];
    neu.splice(von, 1);
    neu.splice(ziel, 0, k);
    setzen(ansicht, neu);
  }
  return (
    <div ref={leiste} className={`reiter${klein ? ' klein' : ''}`} role="tablist"
      title="Reihenfolge ändern: Reiter mit der Maus an eine andere Stelle ziehen, am Handy gedrückt halten und ziehen (oder Alt + Pfeiltaste)">
      {reiter.map(({ key, inhalt }) => (
        <button key={key} role="tab" data-reiter={key} aria-selected={aktiv === key} draggable={!istTouch} className={ueber === key ? 'ziel' : undefined}
          onClick={() => onWahl(key)}
          onDragStart={(e) => { ziehe.current = key; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', key); }}
          onDragOver={(e) => { if (ziehe.current) { e.preventDefault(); setUeber(key); } }}
          onDragLeave={() => setUeber((u) => (u === key ? null : u))}
          onDragEnd={() => { ziehe.current = null; setUeber(null); }}
          onDrop={(e) => { e.preventDefault(); const k = ziehe.current; ziehe.current = null; setUeber(null); if (k) verschieben(k, keys.indexOf(key)); }}
          onKeyDown={(e) => {
            if (!e.altKey || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return;
            e.preventDefault();
            verschieben(key, keys.indexOf(key) + (e.key === 'ArrowLeft' ? -1 : 1));
          }}>
          {inhalt}
        </button>
      ))}
      {!!folge[ansicht]?.length && (
        <button type="button" className="zuruecksetzen" title="Ursprüngliche Reihenfolge der Reiter wiederherstellen"
          aria-label="Reihenfolge der Reiter zurücksetzen" onClick={() => setzen(ansicht, [])}>↺</button>
      )}
    </div>
  );
}
