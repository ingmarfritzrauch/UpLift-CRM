import { createContext, ReactNode, useContext, useRef, useState } from 'react';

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
export function Reiterleiste({ ansicht, reiter, aktiv, onWahl, klein }: {
  ansicht: string; reiter: { key: string; inhalt: ReactNode }[]; aktiv: string; onWahl: (k: string) => void; klein?: boolean;
}) {
  const { folge, setzen } = useContext(ReiterKontext);
  const ziehe = useRef<string | null>(null);
  const [ueber, setUeber] = useState<string | null>(null);
  const keys = reiter.map((r) => r.key);
  function verschieben(k: string, ziel: number) {
    const von = keys.indexOf(k);
    if (von < 0 || ziel < 0 || ziel >= keys.length || von === ziel) return;
    const neu = [...keys];
    neu.splice(von, 1);
    neu.splice(ziel, 0, k);
    setzen(ansicht, neu);
  }
  return (
    <div className={`reiter${klein ? ' klein' : ''}`} role="tablist"
      title="Reihenfolge ändern: Reiter mit der Maus an eine andere Stelle ziehen (oder Alt + Pfeiltaste)">
      {reiter.map(({ key, inhalt }) => (
        <button key={key} role="tab" aria-selected={aktiv === key} draggable className={ueber === key ? 'ziel' : undefined}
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
