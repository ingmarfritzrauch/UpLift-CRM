import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

/**
 * Einmalcodes für Authenticator-Apps (TOTP nach RFC 6238: SHA-1, 6 Ziffern, 30 Sekunden),
 * z. B. Microsoft Authenticator, Google Authenticator, 1Password.
 */

const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export const SCHRITT_SEKUNDEN = 30;

export function base32(buf: Buffer): string {
  let bits = 0, wert = 0, aus = '';
  for (const b of buf) {
    wert = (wert << 8) | b;
    bits += 8;
    while (bits >= 5) { aus += B32[(wert >>> (bits - 5)) & 31]; bits -= 5; }
  }
  if (bits > 0) aus += B32[(wert << (5 - bits)) & 31];
  return aus;
}

export function base32Lesen(s: string): Buffer {
  let bits = 0, wert = 0;
  const aus: number[] = [];
  for (const z of s.replace(/=+$/, '').toUpperCase()) {
    const i = B32.indexOf(z);
    if (i < 0) throw new Error('Ungültiges Base32.');
    wert = (wert << 5) | i;
    bits += 5;
    if (bits >= 8) { aus.push((wert >>> (bits - 8)) & 255); bits -= 8; }
  }
  return Buffer.from(aus);
}

/** Neues Geheimnis: 20 Zufallsbytes = 32 Zeichen Base32. */
export function neuesGeheimnis(): string {
  return base32(randomBytes(20));
}

export function code(geheimnis: string, schritt: number): string {
  const z = Buffer.alloc(8);
  z.writeBigUInt64BE(BigInt(schritt));
  const h = createHmac('sha1', base32Lesen(geheimnis)).update(z).digest();
  const o = h[h.length - 1] & 15;
  const n = (h.readUInt32BE(o) & 0x7fffffff) % 1_000_000;
  return String(n).padStart(6, '0');
}

export function aktuellerSchritt(jetzt = Date.now()): number {
  return Math.floor(jetzt / 1000 / SCHRITT_SEKUNDEN);
}

/**
 * Prüft einen Code (ein Schritt Toleranz in beide Richtungen für ungenaue Uhren).
 * Gibt den getroffenen Zeitschritt zurück, sonst null. Schritte bis einschließlich `letzt` zählen nicht mehr.
 */
export function pruefen(geheimnis: string, eingabe: string, letzt: number | null, jetzt = Date.now()): number | null {
  const c = String(eingabe ?? '').replace(/\s/g, '');
  if (!/^\d{6}$/.test(c)) return null;
  const t = aktuellerSchritt(jetzt);
  let treffer: number | null = null;
  for (const s of [t - 1, t, t + 1]) {
    // alle drei vergleichen, damit die Laufzeit nichts verrät
    if (timingSafeEqual(Buffer.from(code(geheimnis, s)), Buffer.from(c)) && (letzt == null || s > letzt) && treffer == null) treffer = s;
  }
  return treffer;
}

/** Link für den QR-Code der Authenticator-App. */
export function otpauthLink(geheimnis: string, aussteller: string, konto: string): string {
  const a = aussteller.replace(/:/g, ' ');
  return `otpauth://totp/${encodeURIComponent(a)}:${encodeURIComponent(konto)}?secret=${geheimnis}` +
    `&issuer=${encodeURIComponent(a)}&algorithm=SHA1&digits=6&period=${SCHRITT_SEKUNDEN}`;
}
