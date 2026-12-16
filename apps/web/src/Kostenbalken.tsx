import { eur, Geld } from './api';

/**
 * Budgetbalken: Ist, offene Aufträge und (optional) Geplantes nebeneinander, gemessen am Budget.
 * Wird das Budget überschritten, wächst der Balken über die Budgetmarke hinaus und zeigt sie als Strich.
 */
export function Kostenbalken({ budget, ist, offen, geplant, klein }: {
  budget: Geld | null; ist: Geld; offen: Geld; geplant?: Geld; klein?: boolean;
}) {
  const b = Number(budget ?? 0), i = Number(ist), o = Number(offen), g = Number(geplant ?? 0);
  const summe = i + o + g;
  const max = Math.max(b, summe) || 1;
  const w = (v: number) => `${(v / max) * 100}%`;
  const teile: [string, string, number][] = [['ist', 'Ist (Rechnungen)', i], ['offen', 'Offene Aufträge', o], ['plan', 'Geplant', g]];
  const name = teile.filter(([, , v]) => v > 0).map(([, l, v]) => `${l} ${eur(v)}`).join(', ') + (b ? ` von ${eur(b)} Budget` : '');
  return (
    <div className={`kbalken${klein ? ' klein' : ''}`} role="img" aria-label={name || 'Noch keine Kosten'} title={name}>
      {teile.map(([k, l, v]) => v > 0 && <i key={k} className={`k-${k}`} style={{ width: w(v) }} title={`${l}: ${eur(v)}`} />)}
      {b > 0 && summe > b && <b className="kmarke" style={{ left: w(b) }} />}
    </div>
  );
}

export function KostenLegende({ geplant = true }: { geplant?: boolean }) {
  return (
    <div className="klegende">
      <span><i className="k-ist" />Ist (Rechnungen)</span>
      <span><i className="k-offen" />Offene Aufträge</span>
      {geplant && <span><i className="k-plan" />Geplant</span>}
      <span><i className="k-marke" />Budget überschritten</span>
    </div>
  );
}

/** Kennzahl-Kachel: Bezeichnung, Wert, Untertitel; warn färbt den Wert rot und setzt ein Zeichen davor. */
export function Kennzahl({ label, wert, sub, warn, gut }: { label: string; wert: string; sub?: string; warn?: boolean; gut?: boolean }) {
  return (
    <div className="kennzahl">
      <span>{label}</span>
      <b className={warn ? 'warn' : gut ? 'gut' : ''}>{warn && <span aria-hidden="true">▲ </span>}{wert}</b>
      {sub && <small>{sub}</small>}
    </div>
  );
}
