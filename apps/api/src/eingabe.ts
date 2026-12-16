import { BadRequestException } from '@nestjs/common';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function uuid(v: unknown, feld = 'id'): string {
  if (typeof v !== 'string' || !UUID.test(v)) throw new BadRequestException(`${feld} ist keine gültige ID.`);
  return v;
}

/**
 * Übernimmt aus dem Anfragekörper nur die erlaubten Felder.
 * Leere Zeichenketten werden zu null; andere Typen als Text, Zahl, Wahrheitswert oder null werden abgelehnt.
 */
export function felder(body: unknown, erlaubt: readonly string[], pflicht: readonly string[] = []) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new BadRequestException('Ungültige Anfrage.');
  const aus: Record<string, string | number | boolean | null> = {};
  for (const [k, v] of Object.entries(body)) {
    if (!erlaubt.includes(k)) continue;
    if (v !== null && !['string', 'number', 'boolean'].includes(typeof v)) {
      throw new BadRequestException(`Feld ${k} hat einen ungültigen Wert.`);
    }
    aus[k] = typeof v === 'string' ? (v.trim() === '' ? null : v.trim()) : (v as never);
  }
  for (const p of pflicht) if (aus[p] == null) throw new BadRequestException(`Feld ${p} fehlt.`);
  return aus;
}

/** Baut "spalte = $n, ..." für ein UPDATE aus bereits geprüften Feldnamen. */
export function setzen(werte: Record<string, unknown>, start = 1) {
  const spalten = Object.keys(werte);
  return {
    sql: spalten.map((s, i) => `${s} = $${i + start}`).join(', '),
    params: spalten.map((s) => werte[s]),
  };
}

/** Präfixsuche für PostgreSQL-Volltext: "fein hub" -> "fein:* & hub:*". */
export function suchbegriff(q: unknown): string | null {
  if (typeof q !== 'string') return null;
  const woerter = q.toLowerCase().match(/[\p{L}\p{N}]+/gu);
  return woerter?.length ? woerter.slice(0, 8).map((w) => `${w}:*`).join(' & ') : null;
}
