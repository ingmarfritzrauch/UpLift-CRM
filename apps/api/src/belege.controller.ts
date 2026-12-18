import {
  BadRequestException, Body, ConflictException, Controller, Delete, ForbiddenException, Get, HttpCode, NotFoundException, Param, Patch,
  Post, Query, Req, Res, UseGuards,
} from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import type { Request, Response } from 'express';
import type { PoolClient } from 'pg';
import { AuthGuard, BenutzerId } from './auth';
import { Bereich } from './bereich';
import { DbService } from './db.service';
import { felder, setzen, uuid } from './eingabe';
import { nichtsGetroffen } from './firmen.controller';
import { betrag, datum, KOSTENARTEN } from './projekte.controller';
import { ablageAufraeumen, dateiInhalt, pufferAblegen } from './dateiablage';
import { spHochladen, spLesen, spLoeschen } from './sharepoint';

/** Erlaubte Dateien mit ihrer Kennung am Dateianfang. */
export const BELEG_TYPEN: Record<string, (b: Buffer) => boolean> = {
  'application/pdf': (b) => b.subarray(0, 5).toString('latin1') === '%PDF-',
  'image/jpeg': (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  'image/png': (b) => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
  'image/webp': (b) => b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP',
};
export const BELEG_MAX = 10 * 1024 * 1024;

const FELDER = [
  'lieferant_id', 'lieferant_name', 'rechnungsnr', 'datum', 'netto', 'mwst_satz', 'brutto', 'projekt_id', 'auftrag_id', 'notiz', 'verworfen',
] as const;

function belegFelder(body: unknown) {
  const w = felder(body, FELDER);
  if ('datum' in w) w.datum = datum(w.datum, 'datum');
  for (const f of ['netto', 'brutto'] as const) if (f in w) w[f] = betrag(w[f], f);
  if ('netto' in w && w.netto === 0) throw new BadRequestException('Der Nettobetrag muss größer als 0 sein.');
  if ('mwst_satz' in w) {
    w.mwst_satz = betrag(w.mwst_satz, 'mwst_satz');
    if (w.mwst_satz != null && Number(w.mwst_satz) > 100) throw new BadRequestException('mwst_satz ist ungültig.');
  }
  for (const f of ['lieferant_id', 'projekt_id', 'auftrag_id'] as const) if (w[f] != null) uuid(w[f], f);
  if ('verworfen' in w && typeof w.verworfen !== 'boolean') throw new BadRequestException('verworfen muss true oder false sein.');
  return w;
}

/** Belege ohne Dateiinhalt; zugeordnet = es gibt eine Rechnung mit diesem Beleg. */
const AUSWAHL = `
  select b.id, b.mandant_id, b.datei_name, b.mime_typ, b.groesse, b.verworfen, b.speicher, b.sp_url,
         case when k.id is not null then 'zugeordnet' when b.verworfen then 'verworfen' else 'offen' end as status,
         b.lieferant_id, coalesce(f.name, b.lieferant_name) as lieferant, b.lieferant_name, b.rechnungsnr,
         to_char(b.datum, 'YYYY-MM-DD') as datum, b.netto, b.mwst_satz, b.brutto, b.projekt_id, p.name as projekt,
         b.auftrag_id, a.auftragsnr, a.beschreibung as auftrag, b.notiz, b.erstellt_am, ev.name as erstellt_von_name,
         k.id as kosten_id, k.projekt_id as zugeordnet_projekt_id, kp.name as zugeordnet_projekt, ka.auftragsnr as zugeordnet_auftragsnr,
         k.erstellt_am as zugeordnet_am, kv.name as zugeordnet_von_name,
         (select string_agg(x.name, ', ') from app.projekt_kosten d join app.projekt x on x.id = d.projekt_id
          where d.typ = 'rechnung' and b.rechnungsnr is not null and lower(d.rechnungsnr) = lower(b.rechnungsnr)
            and (d.beleg_id is distinct from b.id) and d.mandant_id = b.mandant_id) as doppelt_in
  from app.beleg b
  left join app.firma f on f.id = b.lieferant_id
  left join app.projekt p on p.id = b.projekt_id
  left join app.projekt_kosten a on a.id = b.auftrag_id
  left join app.projekt_kosten k on k.beleg_id = b.id
  left join app.projekt kp on kp.id = k.projekt_id
  left join app.projekt_kosten ka on ka.id = k.auftrag_id
  left join app.benutzer kv on kv.id = k.erstellt_von
  left join app.benutzer ev on ev.id = b.erstellt_von`;

async function einer(c: PoolClient, id: string) {
  const { rows } = await c.query(`${AUSWAHL} where b.id = $1`, [id]);
  if (!rows[0]) throw new NotFoundException('Beleg nicht gefunden.');
  return rows[0];
}

/** Dateiname aus dem Kopf X-Dateiname (URL-kodiert), ohne Pfad und Steuerzeichen. */
export function dateiname(roh: string | undefined): string {
  let n = '';
  try {
    n = decodeURIComponent(roh ?? '');
  } catch {
    n = roh ?? '';
  }
  n = n.replace(/^.*[\\/]/, '').replace(/[\u0000-\u001f\u007f"]/g, '').trim().slice(0, 200);
  return n || 'Beleg';
}

/** Auftrag und Lieferant müssen zum Mandanten des Belegs passen bzw. sichtbar sein. */
async function verweisePruefen(c: PoolClient, id: string, w: Record<string, unknown>) {
  if (w.auftrag_id) {
    const a = await c.query(
      `select 1 from app.projekt_kosten k join app.beleg b on b.mandant_id = k.mandant_id
       where k.id = $1 and b.id = $2 and k.typ = 'auftrag'`, [w.auftrag_id, id]);
    if (!a.rowCount) throw new BadRequestException('Auftrag nicht gefunden.');
  }
  if (w.lieferant_id && !(await c.query('select app.firma_sichtbar($1) as ok', [w.lieferant_id])).rows[0].ok) {
    throw new BadRequestException('Lieferant nicht gefunden.');
  }
}

/**
 * Prüft und legt eine hochgeladene Datei im Belegeingang ab: in der SharePoint-Bibliothek des Mandanten, nur im Testzugang ohne
 * SharePoint in der Dateiablage. Die Datei kommt nie in die Datenbank. recht: SQL mit $1 = Mandant, liefert ok.
 */
export async function belegAblegen(db: DbService, b: string, m: string, req: Request, recht: string) {
  const typ = String(req.header('content-type') ?? '').split(';')[0].trim().toLowerCase();
  return belegDateiAblegen(db, b, m, { typ, inhalt: req.body, name: dateiname(req.header('x-dateiname')) }, recht);
}

/** Wie belegAblegen, für Dateien, die nicht im Anfragekörper kommen (z. B. Anhänge weitergeleiteter Mails). */
export async function belegDateiAblegen(db: DbService, b: string, m: string, datei: { typ: string; inhalt: unknown; name: string }, recht: string) {
  const { typ, inhalt, name } = datei;
  if (!BELEG_TYPEN[typ]) throw new BadRequestException('Bitte eine PDF-Datei oder ein Bild (JPEG, PNG, WebP) hochladen.');
  if (!Buffer.isBuffer(inhalt) || !inhalt.length) throw new BadRequestException('Die Datei ist leer.');
  if (inhalt.length > BELEG_MAX) throw new BadRequestException('Die Datei ist größer als 10 MB.');
  if (!BELEG_TYPEN[typ](inhalt)) throw new BadRequestException('Der Dateiinhalt passt nicht zum Dateityp.');
  const sha = createHash('sha256').update(inhalt).digest('hex');
  const ort = await db.alsBenutzer(b, async (c) => {
    const da = await c.query('select id from app.beleg where mandant_id = $1 and sha256 = $2', [m, sha]);
    if (da.rows[0]) throw new ConflictException({ message: 'Diese Datei liegt schon im Belegeingang.', id: da.rows[0].id });
    // Recht vorab prüfen, damit ohne Schreibrecht nichts nach SharePoint geht.
    if (!(await c.query(recht, [m])).rows[0].ok) {
      throw new ForbiddenException('Keine Berechtigung, Belege für diesen Mandanten hochzuladen.');
    }
    return (await c.query('select tenant_id, drive_id, ordner from app.mandant_sharepoint where mandant_id = $1', [m])).rows[0] as
      { tenant_id: string; drive_id: string; ordner: string } | undefined;
  });
  if (!ort && process.env.AUTH_MODUS !== 'dev') {
    throw new ConflictException('Für diesen Mandanten ist noch keine SharePoint-Ablage für Belege eingerichtet (Einstellungen → SharePoint).');
  }
  const id = randomUUID();
  const sp = ort ? await spHochladen(ort, id, name, inhalt, typ) : null;
  if (!sp) await pufferAblegen(inhalt);
  try {
    return await db.alsBenutzer(b, async (c) => {
      await c.query(
        `insert into app.beleg (id, mandant_id, datei_name, mime_typ, groesse, sha256, speicher, sp_tenant_id, sp_drive_id, sp_item_id, sp_url)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
        [id, m, name, typ, inhalt.length, sha, sp ? 'sharepoint' : 'datei', ort?.tenant_id ?? null, ort?.drive_id ?? null, sp?.item_id ?? null,
          sp?.url ?? null],
      );
      return einer(c, id);
    });
  } catch (f) {
    if (sp) await spLoeschen(ort!.tenant_id, ort!.drive_id, sp.item_id).catch(() => undefined);
    else await ablageAufraeumen(db, sha);
    throw f;
  }
}

@Controller('api')
@UseGuards(AuthGuard)
export class BelegeController {
  constructor(private readonly db: DbService) {}

  /** Belegeingang eines Mandanten: offen, zugeordnet oder verworfen. */
  @Bereich('belege')
  @Get('belege')
  liste(@BenutzerId() b: string, @Query('mandant') mandant?: string) {
    const m = uuid(mandant, 'mandant');
    return this.db.alsBenutzer(b, async (c) => {
      const { rows } = await c.query(`${AUSWAHL} where b.mandant_id = $1 order by b.erstellt_am desc limit 500`, [m]);
      const recht = await c.query('select app.darf_schreiben($1) as zuordnen', [m]);
      return { belege: rows, kostenarten: KOSTENARTEN, rechte: recht.rows[0] };
    });
  }

  /** Freigegebene Aufträge, deren Beleg überfällig ist (Beleg-bis-Datum vorbei, keine Rechnung). */
  @Bereich('belege')
  @Get('belege/fehlend')
  fehlend(@BenutzerId() b: string, @Query('mandant') mandant?: string) {
    const m = uuid(mandant, 'mandant');
    return this.db.alsBenutzer(b, async (c) => {
      const { rows } = await c.query(
        `select k.id, k.auftragsnr, k.beschreibung, k.projekt_id, p.name as projekt, coalesce(f.name, k.lieferant_name) as lieferant,
                k.zahlweg, au.name as ausfuehrend, to_char(k.erwartet, 'YYYY-MM-DD') as erwartet, k.betrag,
                (current_date - k.erwartet) as tage
         from app.projekt_kosten k
         join app.projekt p on p.id = k.projekt_id
         left join app.firma f on f.id = k.lieferant_id
         left join app.benutzer au on au.id = k.ausfuehrend_id
         where k.mandant_id = $1 and k.typ = 'auftrag' and k.status = 'freigegeben' and k.erwartet < current_date
           and not exists (select from app.projekt_kosten r where r.auftrag_id = k.id)
         order by k.erwartet`,
        [m],
      );
      return rows;
    });
  }

  /** Datei hochladen: Inhalt als Anfragekörper (PDF, JPEG, PNG oder WebP, höchstens 10 MB). */
  @Bereich('belege')
  @Post('belege')
  async hochladen(@BenutzerId() b: string, @Query('mandant') mandant: string | undefined, @Req() req: Request) {
    const m = uuid(mandant, 'mandant');
    return belegAblegen(this.db, b, m, req, 'select app.darf_schreiben($1) as ok');
  }

  @Get('belege/:id/datei')
  async datei(@BenutzerId() b: string, @Param('id') idRoh: string, @Res() res: Response) {
    const id = uuid(idRoh);
    const d = await this.db.alsBenutzer(b, async (c) => {
      const { rows } = await c.query(
        'select datei_name, mime_typ, sha256, inhalt, speicher, sp_tenant_id, sp_drive_id, sp_item_id from app.beleg where id = $1', [id]);
      if (!rows[0]) throw new NotFoundException('Beleg nicht gefunden.');
      return rows[0];
    });
    const inhalt: Buffer = d.speicher === 'sharepoint'
      ? await spLesen(d.sp_tenant_id, d.sp_drive_id, d.sp_item_id)
      : await dateiInhalt(d, BELEG_MAX);
    if (createHash('sha256').update(inhalt).digest('hex') !== d.sha256) {
      throw new ConflictException('Die Datei des Belegs wurde außerhalb von Uplift verändert (Prüfsumme passt nicht). Bitte die Buchhaltung informieren.');
    }
    res.setHeader('Content-Type', d.mime_typ);
    res.setHeader('Content-Disposition', `inline; filename*=UTF-8''${encodeURIComponent(d.datei_name)}`);
    res.setHeader('Cache-Control', 'private, no-store');
    // Bilder ohne jede Ausführung; PDFs brauchen den PDF-Betrachter des Browsers (dafür gilt die allgemeine CSP).
    if (d.mime_typ !== 'application/pdf') res.setHeader('Content-Security-Policy', "default-src 'none'; img-src 'self'; sandbox");
    res.send(inhalt);
  }

  @Patch('belege/:id')
  aendern(@BenutzerId() b: string, @Param('id') idRoh: string, @Body() body: unknown) {
    const id = uuid(idRoh);
    const w = belegFelder(body);
    if (!Object.keys(w).length) throw new BadRequestException('Nichts zu ändern.');
    const { sql, params } = setzen(w, 2);
    return this.db.alsBenutzer(b, async (c) => {
      const zu = await c.query('select 1 from app.projekt_kosten where beleg_id = $1', [id]);
      if (zu.rowCount) throw new ConflictException('Der Beleg ist schon zugeordnet. Änderungen bitte an der Rechnung im Projekt.');
      await verweisePruefen(c, id, w);
      const r = await c.query(`update app.beleg set ${sql} where id = $1`, [id, ...params]);
      if (!r.rowCount) await nichtsGetroffen(c, 'beleg', id);
      return einer(c, id);
    });
  }

  /**
   * Beleg einem Projekt zuordnen: Es entsteht eine Rechnung (Ist-Kosten, netto) mit diesem Beleg.
   * Angaben aus dem Anfragekörper ergänzen die am Beleg gespeicherten.
   * Bei Aufträgen mit Kreditkarte oder Auslage ist der Auftrag damit abgeschlossen.
   */
  @Post('belege/:id/zuordnen')
  @HttpCode(200)
  zuordnen(@BenutzerId() b: string, @Param('id') idRoh: string, @Body() body: unknown) {
    const id = uuid(idRoh);
    const w = belegFelder(body ?? {});
    const extra = felder(body ?? {}, ['kostenart', 'beschreibung']);
    if (extra.kostenart != null && !KOSTENARTEN.includes(String(extra.kostenart))) throw new BadRequestException('kostenart ist unbekannt.');
    return this.db.alsBenutzer(b, async (c) => {
      const { rows } = await c.query(
        `select id, mandant_id, datei_name, lieferant_id, lieferant_name, rechnungsnr, to_char(datum, 'YYYY-MM-DD') as datum, netto, mwst_satz,
                brutto, projekt_id, auftrag_id, notiz from app.beleg where id = $1`, [id]);
      const bel = rows[0];
      if (!bel) throw new NotFoundException('Beleg nicht gefunden.');
      if ((await c.query('select 1 from app.projekt_kosten where beleg_id = $1', [id])).rowCount) {
        throw new ConflictException('Der Beleg ist schon zugeordnet.');
      }
      await verweisePruefen(c, id, w);
      const v = { ...bel, ...w };
      if (!v.projekt_id) throw new BadRequestException('Bitte ein Projekt wählen.');
      if (!(Number(v.netto) > 0)) throw new BadRequestException('Bitte den Nettobetrag eintragen. Im Budget zählt immer netto.');
      const p = await c.query('select mandant_id, app.darf_schreiben(mandant_id) as ok from app.projekt where id = $1', [v.projekt_id]);
      if (!p.rows[0] || p.rows[0].mandant_id !== bel.mandant_id) throw new BadRequestException('Projekt nicht gefunden.');
      if (!p.rows[0].ok) throw new ForbiddenException('Keine Berechtigung, Kosten zu erfassen.');
      let auftrag: { zahlweg: string; status: string } | undefined;
      if (v.auftrag_id) {
        const a = await c.query(
          `select zahlweg, status from app.projekt_kosten where id = $1 and projekt_id = $2 and typ = 'auftrag'`, [v.auftrag_id, v.projekt_id]);
        auftrag = a.rows[0];
        if (!auftrag) throw new BadRequestException('Der Auftrag gehört nicht zu diesem Projekt.');
      }
      const netto = Number(v.netto);
      const satz = v.mwst_satz == null ? null : Number(v.mwst_satz);
      const brutto = v.brutto != null ? Number(v.brutto) : satz != null ? Math.round(netto * (1 + satz / 100) * 100) / 100 : null;
      const k = await c.query(
        `insert into app.projekt_kosten (mandant_id, projekt_id, typ, datum, beschreibung, kostenart, betrag, mwst_satz, brutto,
                                         lieferant_id, lieferant_name, rechnungsnr, auftrag_id, datei_name, beleg_id)
         values ($1, $2, 'rechnung', coalesce($3::date, current_date), $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14) returning id`,
        [bel.mandant_id, v.projekt_id, v.datum, extra.beschreibung ?? v.notiz, extra.kostenart ?? null, netto, satz, brutto,
          v.lieferant_id, v.lieferant_id ? null : v.lieferant_name, v.rechnungsnr, v.auftrag_id ?? null, bel.datei_name, id],
      );
      if (Object.keys(w).length) {
        const { sql, params } = setzen({ ...w, verworfen: false }, 2);
        await c.query(`update app.beleg set ${sql} where id = $1`, [id, ...params]);
      }
      if (auftrag && auftrag.status === 'freigegeben' && ['kreditkarte', 'auslage'].includes(auftrag.zahlweg)) {
        await c.query(`update app.projekt_kosten set status = 'abgeschlossen' where id = $1`, [v.auftrag_id]);
      }
      return { ...(await einer(c, id)), kosten_id: k.rows[0].id };
    });
  }

  @Delete('belege/:id')
  @HttpCode(204)
  async loeschen(@BenutzerId() b: string, @Param('id') idRoh: string) {
    const id = uuid(idRoh);
    const weg = await this.db.alsBenutzer(b, async (c) => {
      if ((await c.query('select 1 from app.projekt_kosten where beleg_id = $1', [id])).rowCount) {
        throw new ConflictException('Der Beleg ist einer Rechnung zugeordnet. Erst die Rechnung im Projekt löschen.');
      }
      const r = await c.query('delete from app.beleg where id = $1 returning sha256, speicher, sp_tenant_id, sp_drive_id, sp_item_id', [id]);
      if (!r.rowCount) await nichtsGetroffen(c, 'beleg', id);
      return r.rows[0];
    });
    // Datei mitlöschen. In SharePoint greift dabei der Papierkorb bzw. die Aufbewahrungsrichtlinie der Bibliothek.
    if (weg.speicher === 'sharepoint') {
      await spLoeschen(weg.sp_tenant_id, weg.sp_drive_id, weg.sp_item_id)
        .catch((e) => console.warn(`Beleg ${id}: Datei in SharePoint nicht gelöscht: ${e instanceof Error ? e.message : e}`));
    } else if (weg.speicher === 'datei') await ablageAufraeumen(this.db, weg.sha256);
  }
}
