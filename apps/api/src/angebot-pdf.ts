import PDFDocument from 'pdfkit';
import type { Briefbogen } from './briefbogen.controller';

type Position = { artikel: string; menge: string | number; preis: string | number; ueberschrift: boolean; summe?: string | number | null };
export type AngebotDaten = {
  mandant: string; firma: string | null; strasse: string | null; plz: string | null; ort: string | null; land: string | null;
  anrede: string | null; vorname: string | null; nachname: string | null; verkaeufer: string | null; verkaeufer_email: string | null;
  titel: string; version: number; basis: number | null; datum: Date;
  alternativen: { name: string; favorit: boolean; summe: string | number; positionen: Position[] }[];
  /** Fußzeile des Mandanten (Einstellungen › Briefbogen); ohne Angaben bleibt die Fußzeile leer. */
  fuss?: { daten: Briefbogen; siegel: Buffer[] };
};

const FUSS_HOEHE = 84;
const SIEGEL = 28;

/** Fußzeile wie im Briefbogen: oben rechts die Siegel (jedes im gleich großen Feld), darunter Register und Steuer, Bank 1, Bank 2. */
function fusszeile(doc: PDFKit.PDFDocument, f: NonNullable<AngebotDaten['fuss']>) {
  const d = f.daten;
  const spalten = [
    [d.hr, d.gf ? `${d.gf_titel || 'Geschäftsführung'}: ${d.gf}` : null, d.steuernr ? `St.-Nr. ${d.steuernr}` : null, d.ustid ? `USt-IdNr. ${d.ustid}` : null],
    [d.bank || d.iban ? 'Bankverbindungen:' : null, d.bank, d.bic ? `BIC: ${d.bic}` : null, d.iban ? `IBAN: ${d.iban}` : null],
    [d.bank2 || d.iban2 ? ' ' : null, d.bank2, d.bic2 ? `BIC: ${d.bic2}` : null, d.iban2 ? `IBAN: ${d.iban2}` : null],
  ].map((z) => z.filter((x): x is string => !!x).join('\n'));
  if (!spalten.some(Boolean) && !f.siegel.length && !d.zusatz) return;
  const { x, y } = doc;
  const unten = doc.page.margins.bottom;
  doc.page.margins.bottom = 0;
  const oben = doc.page.height - FUSS_HOEHE + 6;
  const textOben = f.siegel.length ? oben + SIEGEL + 6 : oben;
  const links = 56;
  const textBreite = 150;
  doc.font('Helvetica').fontSize(6.5).fillColor('#555');
  spalten.forEach((t, i) => { if (t) doc.text(t, links + i * (textBreite + 6), textOben, { width: textBreite, lineGap: 0.5, lineBreak: true }); });
  const rechts = doc.page.width - 56;
  let sx = rechts - f.siegel.length * (SIEGEL + 5) + 5;
  for (const bild of f.siegel) {
    try { doc.image(bild, sx, oben, { fit: [SIEGEL, SIEGEL], align: 'center', valign: 'center' }); } catch { /* kaputtes Bild: auslassen */ }
    sx += SIEGEL + 5;
  }
  if (d.zusatz) {
    const nurText = !spalten.some(Boolean);
    doc.text(d.zusatz, links, nurText ? textOben + 8 : textOben + 34, { width: rechts - links, align: nurText ? 'center' : 'left', lineGap: 1 });
  }
  doc.fillColor('#000');
  doc.page.margins.bottom = unten;
  doc.x = x; doc.y = y;
}

const EUR = new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' });
const ZAHL = new Intl.NumberFormat('de-DE', { maximumFractionDigits: 3 });

/**
 * Angebot als PDF (A4): Absender, Empfänger, Betreff mit Version, je Alternative eine Tabelle mit Überschriften,
 * Positionen und Summe. Nur Standardschriften (Helvetica), daher keine eingebetteten Dateien.
 */
export function angebotAlsPdf(d: AngebotDaten): Promise<Buffer> {
  return new Promise((ok, fehler) => {
    const doc = new PDFDocument({ size: 'A4', margins: { top: 56, left: 56, right: 56, bottom: d.fuss ? FUSS_HOEHE + 14 : 56 }, info: { Title: `Angebot ${d.titel} – Version ${d.version}`, Author: d.mandant } });
    const teile: Buffer[] = [];
    doc.on('data', (b: Buffer) => teile.push(b));
    doc.on('end', () => ok(Buffer.concat(teile)));
    doc.on('error', fehler);
    if (d.fuss) {
      const f = d.fuss;
      fusszeile(doc, f);
      doc.on('pageAdded', () => fusszeile(doc, f));
    }

    const links = 56;
    const breite = doc.page.width - 112;
    doc.font('Helvetica-Bold').fontSize(16).text(d.mandant, links, 56);
    doc.font('Helvetica').fontSize(8).fillColor('#666').text(d.mandant, links, 110);
    doc.fillColor('#000').fontSize(10.5);
    const person = [d.anrede === 'Frau' ? 'Frau' : d.anrede ? 'Herrn' : '', d.vorname, d.nachname].filter(Boolean).join(' ');
    const empfaenger = [d.firma, person, d.strasse, [d.plz, d.ort].filter(Boolean).join(' '), d.land && d.land !== 'DE' ? d.land : null]
      .filter(Boolean).join('\n');
    doc.text(empfaenger || ' ', links, 124, { width: 250 });
    doc.fontSize(9).text([`Datum: ${d.datum.toLocaleDateString('de-DE')}`, d.verkaeufer ? `Ihr Ansprechpartner: ${d.verkaeufer}` : '',
      d.verkaeufer_email ?? ''].filter(Boolean).join('\n'), links + 300, 124, { width: breite - 300, align: 'right' });

    doc.moveDown(4);
    doc.font('Helvetica-Bold').fontSize(13).text(`Angebot: ${d.titel}`, links, Math.max(doc.y, 220), { width: breite });
    doc.font('Helvetica').fontSize(9).fillColor('#666')
      .text(`Version ${d.version}${d.basis ? ` (basiert auf Version ${d.basis})` : ''}`, { width: breite });
    doc.fillColor('#000').fontSize(10.5).moveDown(0.8);
    const gruss = d.anrede === 'Frau' && d.nachname ? `Sehr geehrte Frau ${d.nachname},`
      : d.anrede && d.nachname ? `Sehr geehrter Herr ${d.nachname},` : 'Guten Tag,';
    doc.text(gruss, { width: breite });
    doc.text('gerne unterbreiten wir Ihnen folgendes Angebot:', { width: breite }).moveDown(0.6);

    const spalten = [{ b: breite - 230, a: 'left' }, { b: 60, a: 'right' }, { b: 80, a: 'right' }, { b: 90, a: 'right' }] as const;
    const zeile = (werte: string[], fett = false) => {
      if (doc.y > doc.page.height - doc.page.margins.bottom - 30) doc.addPage();
      const y = doc.y;
      let x = links;
      doc.font(fett ? 'Helvetica-Bold' : 'Helvetica').fontSize(9.5);
      let hoehe = 0;
      werte.forEach((w, i) => {
        const h = doc.heightOfString(w, { width: spalten[i].b - 6 });
        doc.text(w, x + 3, y, { width: spalten[i].b - 6, align: spalten[i].a });
        hoehe = Math.max(hoehe, h);
        x += spalten[i].b;
      });
      doc.y = y + hoehe + 5;
      doc.x = links;
    };
    const linie = () => { doc.moveTo(links, doc.y).lineTo(links + breite, doc.y).lineWidth(0.5).strokeColor('#999').stroke(); doc.y += 4; };

    const mehrere = d.alternativen.length > 1;
    for (const a of d.alternativen) {
      if (mehrere) {
        doc.moveDown(0.6).font('Helvetica-Bold').fontSize(11).text(`${a.name}${a.favorit ? ' (empfohlen)' : ''}`, links, doc.y, { width: breite });
        doc.moveDown(0.3);
      }
      zeile(['Artikel', 'Menge', 'Preis', 'Summe'], true);
      linie();
      for (const p of a.positionen) {
        if (p.ueberschrift) { doc.moveDown(0.3); zeile([p.artikel, '', '', ''], true); continue; }
        const summe = p.summe ?? Math.round(Number(p.menge) * Number(p.preis) * 100) / 100;
        zeile([p.artikel, ZAHL.format(Number(p.menge)), EUR.format(Number(p.preis)), EUR.format(Number(summe))]);
      }
      linie();
      zeile([`Summe${mehrere ? ` ${a.name}` : ''} (netto)`, '', '', EUR.format(Number(a.summe))], true);
    }

    doc.moveDown(1.2).font('Helvetica').fontSize(10.5);
    if (doc.y > doc.page.height - doc.page.margins.bottom - 70) doc.addPage();
    doc.text('Alle Preise verstehen sich netto zuzüglich der gesetzlichen Mehrwertsteuer.', links, doc.y, { width: breite });
    doc.moveDown(0.8).text('Mit freundlichen Grüßen', { width: breite });
    if (d.verkaeufer) doc.text(d.verkaeufer, { width: breite });
    doc.text(d.mandant, { width: breite });
    doc.end();
  });
}
