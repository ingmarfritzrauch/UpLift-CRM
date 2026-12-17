import {
  BadRequestException, ConflictException, Controller, Delete, ForbiddenException, Get, HttpCode, NotFoundException, Param, Post, Query, Req, Res,
  UseGuards,
} from '@nestjs/common';
import { createHash } from 'node:crypto';
import type { Request, Response } from 'express';
import type { PoolClient } from 'pg';
import { AuthGuard, BenutzerId } from './auth';
import { dateiname } from './belege.controller';
import { DbService } from './db.service';
import { uuid } from './eingabe';
import { nichtsGetroffen } from './firmen.controller';
import { MEDIEN, MEDIUM_MAX, MEDIUM_TYPEN } from './studio.controller';

/** Dateien für Aktivitäten (Projekt, Firma, Person) kommen immer als application/octet-stream; der eigentliche Typ steht in X-Typ. */
export const AKTIVITAET_DATEI_TYP = 'application/octet-stream';

function kopf(req: Request, name: string, max: number): string {
  let v = req.header(name) ?? '';
  try {
    v = decodeURIComponent(v);
  } catch {
    /* unverändert lassen */
  }
  return v.replace(/[\u0000-\u001f\u007f"]/g, '').trim().slice(0, max);
}

/** Ordnerpfad beim Hochladen („Kunde/Mails“), ohne Dateinamen, ohne „..“ und führende Schrägstriche. */
export function ordner(roh: string): string | null {
  const teile = roh.replace(/\\/g, '/').split('/').map((t) => t.trim()).filter((t) => t && t !== '.' && t !== '..');
  teile.pop();
  const o = teile.join('/').slice(0, 500);
  return o || null;
}

const DOKUMENTE = `
  select a.id, a.mandant_id, a.typ, a.titel, a.beschreibung, to_char(a.datum, 'YYYY-MM-DD') as datum, a.erledigt,
         a.zustaendig_id, z.name as zustaendig, a.firma_id, f.name as firma, a.person_id, a.projekt_id,
         a.datei_name, a.datei_pfad, a.datei_typ, a.datei_groesse, a.erstellt_am, ev.name as erstellt_von_name,
         app.darf_loeschen(a.mandant_id) or (a.erstellt_von = app.aktueller_benutzer() and app.darf_schreiben(a.mandant_id)) as loeschen
  from app.aktivitaet a
  left join app.benutzer z on z.id = a.zustaendig_id
  left join app.benutzer ev on ev.id = a.erstellt_von
  left join app.firma f on f.id = a.firma_id`;

type Ziel = { mandant_id: string; schreiben: boolean; projekt_id: string | null; firma_id: string | null; person_id: string | null };

/** Wohin die Datei gehört: Mandant und Verknüpfungen der neuen Aktivität. */
async function ziel(c: PoolClient, art: 'projekt' | 'firma' | 'person', id: string): Promise<Ziel> {
  const sql = {
    projekt: 'select mandant_id, id as projekt_id, null::uuid as firma_id, null::uuid as person_id from app.projekt where id = $1',
    firma: 'select mandant_id, null::uuid as projekt_id, id as firma_id, null::uuid as person_id from app.firma where id = $1',
    person: 'select mandant_id, null::uuid as projekt_id, firma_id, id as person_id from app.kontaktperson where id = $1',
  }[art];
  const { rows } = await c.query(`select x.*, app.darf_schreiben(x.mandant_id) as schreiben from (${sql}) x`, [id]);
  if (!rows[0]) throw new NotFoundException(art === 'projekt' ? 'Projekt nicht gefunden.' : art === 'firma' ? 'Firma nicht gefunden.' : 'Kontaktperson nicht gefunden.');
  return rows[0];
}

async function projekt(c: PoolClient, id: string) {
  const { rows } = await c.query('select mandant_id, app.darf_schreiben(mandant_id) as schreiben from app.projekt where id = $1', [id]);
  if (!rows[0]) throw new NotFoundException('Projekt nicht gefunden.');
  return rows[0] as { mandant_id: string; schreiben: boolean };
}

@Controller('api')
@UseGuards(AuthGuard)
export class AktivitaetDateienController {
  constructor(private readonly db: DbService) {}

  /** Aktivitäten des Projekts (auch hochgeladene Dokumente) und die mit ihm verbundenen Studio-Medien. */
  @Get('projekte/:id/aktivitaeten')
  liste(@BenutzerId() b: string, @Param('id') idRoh: string) {
    const id = uuid(idRoh);
    return this.db.alsBenutzer(b, async (c) => {
      const p = await projekt(c, id);
      const akt = await c.query(`${DOKUMENTE} where a.projekt_id = $1 order by a.datum desc, a.erstellt_am desc limit 1000`, [id]);
      const med = await c.query(`${MEDIEN} where m.projekt_id = $1 order by m.erstellt_am desc limit 500`, [id]);
      return { aktivitaeten: akt.rows, medien: med.rows, hochladen: p.schreiben };
    });
  }

  /** Studio-Medien, die mit einer Firma (auch über ihre Personen) verbunden sind. */
  @Get('firmen/:id/medien')
  firmaMedien(@BenutzerId() b: string, @Param('id') id: string) {
    return this.medienVon(b, 'm.firma_id', uuid(id));
  }

  /** Studio-Medien, die mit einer Kontaktperson verbunden sind. */
  @Get('personen/:id/medien')
  personMedien(@BenutzerId() b: string, @Param('id') id: string) {
    return this.medienVon(b, 'm.person_id', uuid(id));
  }

  private medienVon(b: string, spalte: 'm.firma_id' | 'm.person_id', id: string) {
    return this.db.alsBenutzer(b, async (c) =>
      (await c.query(`${MEDIEN} where ${spalte} = $1 order by m.erstellt_am desc limit 500`, [id])).rows);
  }

  /**
   * Eine Datei als Aktivität ablegen (für Ordner: je Datei ein Aufruf) – im Projekt (?projekt=), bei einer Firma (?firma=)
   * oder einer Kontaktperson (?person=). Körper: Dateiinhalt als application/octet-stream, Köpfe X-Dateiname, X-Typ
   * (MIME-Typ der Datei) und X-Pfad (Pfad im hochgeladenen Ordner).
   * Mit ?studio=1 werden Bilder, Videos und PDFs Medien in Studio, verbunden mit dem Projekt, der Firma oder der Person
   * (und deren Firma).
   * Alles andere wird eine Aktivität vom Typ „dokument“ mit der Datei.
   */
  @Post('aktivitaeten/dateien')
  async hochladen(@BenutzerId() b: string, @Query() q: Record<string, string | undefined>, @Req() req: Request) {
    const ziele = (['projekt', 'firma', 'person'] as const).filter((k) => q[k]);
    if (ziele.length !== 1) throw new BadRequestException('Bitte genau eines angeben: projekt, firma oder person.');
    const art = ziele[0];
    const zielId = uuid(q[art], art);
    const inhalt = req.body;
    if (!Buffer.isBuffer(inhalt) || !inhalt.length) throw new BadRequestException('Die Datei ist leer.');
    if (inhalt.length > MEDIUM_MAX) throw new BadRequestException('Die Datei ist größer als 32 MB.');
    const name = dateiname(req.header('x-dateiname'));
    const pfad = ordner(kopf(req, 'x-pfad', 700));
    const typ = kopf(req, 'x-typ', 100).toLowerCase().split(';')[0].trim() || 'application/octet-stream';
    const sha = createHash('sha256').update(inhalt).digest('hex');
    const alsMedium = q.studio === '1' && !!MEDIUM_TYPEN[typ] && MEDIUM_TYPEN[typ](inhalt);
    return this.db.alsBenutzer(b, async (c) => {
      const z = await ziel(c, art, zielId);
      if (!z.schreiben) throw new ForbiddenException('Keine Berechtigung, hier hochzuladen.');
      if (alsMedium) {
        const da = await c.query('select id, projekt_id, firma_id, person_id from app.medium where mandant_id = $1 and sha256 = $2',
          [z.mandant_id, sha]);
        if (da.rows[0]) {
          // Liegt schon in Studio: fehlende Verknüpfungen ergänzen, vorhandene nicht überschreiben.
          const v = da.rows[0];
          await c.query(
            `update app.medium set projekt_id = coalesce(projekt_id, $2), firma_id = coalesce(firma_id, $3), person_id = coalesce(person_id, $4)
             where id = $1`, [v.id, z.projekt_id, z.firma_id, z.person_id]);
          const andersWo = art === 'projekt' && v.projekt_id && v.projekt_id !== zielId;
          return { art: 'medium', id: v.id, vorhanden: true, anderes_projekt: !!andersWo };
        }
        const titel = name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim() || name;
        const { rows } = await c.query(
          `insert into app.medium (mandant_id, titel, datei_name, mime_typ, groesse, sha256, inhalt, projekt_id, firma_id, person_id, kampagne)
           values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) returning id`,
          [z.mandant_id, titel.slice(0, 200), name, typ, inhalt.length, sha, inhalt, z.projekt_id, z.firma_id, z.person_id, pfad],
        );
        return { art: 'medium', id: rows[0].id, vorhanden: false };
      }
      const da = await c.query(
        `select id from app.aktivitaet where datei_sha256 = $1 and mandant_id = $2
           and projekt_id is not distinct from $3 and firma_id is not distinct from $4 and person_id is not distinct from $5 limit 1`,
        [sha, z.mandant_id, z.projekt_id, z.firma_id, z.person_id]);
      if (da.rows[0]) throw new ConflictException({ message: `„${name}“ liegt hier schon.`, id: da.rows[0].id });
      const titel = name.replace(/\.[^.]+$/, '').trim() || name;
      const { rows } = await c.query(
        `insert into app.aktivitaet (mandant_id, typ, titel, datum, erledigt, projekt_id, firma_id, person_id, datei_name, datei_pfad, datei_typ,
                                     datei_groesse, datei_sha256, datei_inhalt, beschreibung)
         values ($1, 'dokument', $2, current_date, true, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) returning id`,
        [z.mandant_id, titel.slice(0, 200), z.projekt_id, z.firma_id, z.person_id, name, pfad, typ, inhalt.length, sha, inhalt,
          pfad ? `Ordner: ${pfad}` : null],
      );
      return { art: 'dokument', id: rows[0].id };
    });
  }

  /** Hochgeladene Datei einer Aktivität herunterladen. */
  @Get('aktivitaeten/:id/datei')
  async datei(@BenutzerId() b: string, @Param('id') idRoh: string, @Res() res: Response) {
    const id = uuid(idRoh);
    const d = await this.db.alsBenutzer(b, async (c) => {
      const { rows } = await c.query('select datei_name, datei_inhalt from app.aktivitaet where id = $1 and datei_inhalt is not null', [id]);
      if (!rows[0]) throw new NotFoundException('Datei nicht gefunden.');
      return rows[0];
    });
    // Immer als Download und in einer Sandbox: die Datei stammt von Benutzern und kann beliebigen Inhalt haben.
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(d.datei_name)}`);
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    res.setHeader('Cache-Control', 'private, no-store');
    res.send(d.datei_inhalt);
  }

  /** Dokument (Aktivität mit Datei) aus dem Projekt löschen. */
  @Delete('aktivitaeten/:id/datei')
  @HttpCode(204)
  async loeschen(@BenutzerId() b: string, @Param('id') idRoh: string) {
    const id = uuid(idRoh);
    await this.db.alsBenutzer(b, async (c) => {
      const r = await c.query("delete from app.aktivitaet where id = $1 and typ = 'dokument'", [id]);
      if (!r.rowCount) await nichtsGetroffen(c, 'aktivitaet', id);
    });
  }
}
