import { crc32 } from 'node:zlib';

/**
 * Einfaches ZIP-Archiv ohne Kompression (Bilder, PDFs und Videos sind schon komprimiert).
 * Dateinamen in UTF-8; doppelte Namen bekommen einen Zähler.
 */
export function zipErstellen(dateien: { name: string; inhalt: Buffer; zeit?: Date }[]): Buffer {
  const teile: Buffer[] = [];
  const verzeichnis: Buffer[] = [];
  const vergeben = new Set<string>();
  let pos = 0;
  for (const d of dateien) {
    let name = d.name.replace(/[\\/]/g, '_') || 'datei';
    for (let i = 2; vergeben.has(name.toLowerCase()); i++) name = d.name.replace(/(\.[^.]*)?$/, (e) => ` (${i})${e}`);
    vergeben.add(name.toLowerCase());
    const n = Buffer.from(name, 'utf8');
    const crc = crc32(d.inhalt) >>> 0;
    const t = d.zeit ?? new Date();
    const dosZeit = (t.getHours() << 11) | (t.getMinutes() << 5) | Math.floor(t.getSeconds() / 2);
    const dosDatum = ((t.getFullYear() - 1980) << 9) | ((t.getMonth() + 1) << 5) | t.getDate();
    const kopf = Buffer.alloc(30);
    kopf.writeUInt32LE(0x04034b50, 0); kopf.writeUInt16LE(20, 4); kopf.writeUInt16LE(0x0800, 6); kopf.writeUInt16LE(0, 8);
    kopf.writeUInt16LE(dosZeit, 10); kopf.writeUInt16LE(dosDatum, 12); kopf.writeUInt32LE(crc, 14);
    kopf.writeUInt32LE(d.inhalt.length, 18); kopf.writeUInt32LE(d.inhalt.length, 22); kopf.writeUInt16LE(n.length, 26); kopf.writeUInt16LE(0, 28);
    const z = Buffer.alloc(46);
    z.writeUInt32LE(0x02014b50, 0); z.writeUInt16LE(20, 4); z.writeUInt16LE(20, 6); z.writeUInt16LE(0x0800, 8); z.writeUInt16LE(0, 10);
    z.writeUInt16LE(dosZeit, 12); z.writeUInt16LE(dosDatum, 14); z.writeUInt32LE(crc, 16); z.writeUInt32LE(d.inhalt.length, 20);
    z.writeUInt32LE(d.inhalt.length, 24); z.writeUInt16LE(n.length, 28); z.writeUInt32LE(pos, 42);
    teile.push(kopf, n, d.inhalt);
    verzeichnis.push(z, n);
    pos += 30 + n.length + d.inhalt.length;
  }
  const vz = Buffer.concat(verzeichnis);
  const ende = Buffer.alloc(22);
  ende.writeUInt32LE(0x06054b50, 0); ende.writeUInt16LE(dateien.length, 8); ende.writeUInt16LE(dateien.length, 10);
  ende.writeUInt32LE(vz.length, 12); ende.writeUInt32LE(pos, 16);
  return Buffer.concat([...teile, vz, ende]);
}
