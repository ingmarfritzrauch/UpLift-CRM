import {
  BadRequestException, Body, ConflictException, Controller, Delete, ForbiddenException, Get, HttpCode, NotFoundException, Param, Patch,
  Post, Query, Res, UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import type { PoolClient } from 'pg';
import { AuthGuard, BenutzerId } from './auth';
import { DbService } from './db.service';
import { felder, setzen, uuid } from './eingabe';
import { einladen } from './extern.controller';
import { nichtsGetroffen } from './firmen.controller';

/**
 * Zusammenarbeit mit Externen in Verkäufen und Projekten (intern):
 *   Externe Konten (Portal für Externe) zu einem Verkauf oder Projekt einladen, ihnen schreiben, und ihre Beiträge
 *   (Einkaufspreise, Spezifikationen, Analysen, Dokumente, Nachrichten) freigeben oder ablehnen.
 *   Jeder Beitrag erscheint als Aufgabe „Freigabe: …“ in den Aktivitäten des Verkaufs bzw. Projekts.
 * Doku: docs/zusammenarbeit-externe.md
 */

const BEITRAG_SPALTEN = `b.id, b.mandant_id, b.verkauf_id, b.projekt_id, b.von, b.konto_id, b.an_konto_id, b.autor, b.art, b.titel, b.text,
  b.positionen, b.waehrung, b.gueltig_bis, b.datei_name, b.datei_typ, b.datei_groesse, b.status, b.pruef_notiz, b.geprueft_am,
  gv.name as geprueft_von_name, b.aufgabe_id, b.dokument_id, b.erstellt_am, an.name as an_name, coalesce(an.firma, an.name) as an_firma`;

const BEITRAEGE = `select ${BEITRAG_SPALTEN} from app.extern_beitrag b
  left join app.benutzer gv on gv.id = b.geprueft_von
  left join app.extern_konto an on an.id = b.an_konto_id`;

const ZUGRIFFE = `select z.id, z.konto_id, z.verkauf_id, z.projekt_id, z.hinweis, z.bis, z.erteilt_am, eb.name as erteilt_von_name,
    k.name, k.firma, k.email, k.rolle, k.status as konto_status, k.zuletzt_angemeldet, k.firma_id, k.person_id,
    (k.status = 'freigegeben' and (z.bis is null or z.bis >= current_date)) as aktiv
  from app.extern_zugriff z join app.extern_konto k on k.id = z.konto_id left join app.benutzer eb on eb.id = z.erteilt_von`;

type Ziel = { spalte: 'verkauf_id' | 'projekt_id'; id: string };

function ziel(verkauf: unknown, projekt: unknown): Ziel {
  if (verkauf && projekt) throw new BadRequestException('Bitte entweder verkauf oder projekt angeben.');
  if (verkauf) return { spalte: 'verkauf_id', id: uuid(verkauf, 'verkauf') };
  if (projekt) return { spalte: 'projekt_id', id: uuid(projekt, 'projekt') };
  throw new BadRequestException('verkauf oder projekt fehlt.');
}

async function mandantVon(c: PoolClient, z: Ziel): Promise<string> {
  const t = z.spalte === 'verkauf_id' ? 'verkauf' : 'projekt';
  const r = await c.query(`select mandant_id, app.darf_schreiben(mandant_id) as ok from app.${t} where id = $1`, [z.id]);
  if (!r.rows[0]) throw new NotFoundException(t === 'verkauf' ? 'Verkauf nicht gefunden.' : 'Projekt nicht gefunden.');
  if (!r.rows[0].ok) throw new ForbiddenException('Keine Berechtigung für diese Aktion.');
  return r.rows[0].mandant_id;
}

function zugriffFelder(body: unknown) {
  const w: Record<string, unknown> = felder(body, ['hinweis', 'bis']);
  if (w.hinweis != null) w.hinweis = String(w.hinweis).slice(0, 2000);
  if (w.bis != null && !/^\d{4}-\d{2}-\d{2}$/.test(String(w.bis))) throw new BadRequestException('bis ist kein Datum.');
  return w;
}

function dbFehler(e: unknown): never {
  const code = (e as { code?: string })?.code;
  const msg = (e as Error)?.message;
  if (code === '42501') throw new ForbiddenException(msg);
  if (code === 'P0002') throw new NotFoundException(msg);
  if (code === '40001') throw new ConflictException(msg);
  if (code === '22023') throw new BadRequestException(msg);
  if (code === '23505') throw new ConflictException('Dieses Konto ist hier schon eingeladen.');
  if (code === 'P0001') throw new BadRequestException(msg);
  throw e;
}

@Controller('api/zusammenarbeit')
@UseGuards(AuthGuard)
export class ZusammenarbeitController {
  constructor(private readonly db: DbService) {}

  private als<T>(b: string, fn: (c: PoolClient) => Promise<T>): Promise<T> {
    return this.db.alsBenutzer(b, fn).catch(dbFehler);
  }

  /** Eingeladene, Beiträge (ohne Dateiinhalt) und einladbare Konten des Mandanten zu einem Verkauf oder Projekt. */
  @Get()
  uebersicht(@BenutzerId() b: string, @Query('verkauf') verkauf?: string, @Query('projekt') projekt?: string) {
    const z = ziel(verkauf, projekt);
    return this.als(b, async (c) => {
      const t = z.spalte === 'verkauf_id' ? 'verkauf' : 'projekt';
      const m = await c.query(`select mandant_id, app.darf_schreiben(mandant_id) as bearbeiten from app.${t} where id = $1`, [z.id]);
      if (!m.rows[0]) throw new NotFoundException('Nicht gefunden.');
      const rollen = z.spalte === 'verkauf_id' ? ['lieferant', 'agentur', 'partner'] : ['lieferant', 'fotograf', 'agentur', 'kunde', 'partner'];
      const [zugriffe, beitraege, konten] = await Promise.all([
        c.query(`${ZUGRIFFE} where z.${z.spalte} = $1 order by z.erteilt_am`, [z.id]),
        c.query(`${BEITRAEGE} where b.${z.spalte} = $1 order by b.erstellt_am desc`, [z.id]),
        c.query(`select id, name, firma, email, rolle, status from app.extern_konto
                 where mandant_id = $1 and status = 'freigegeben' and rolle = any ($2) order by coalesce(firma, name)`, [m.rows[0].mandant_id, rollen]),
      ]);
      return { bearbeiten: m.rows[0].bearbeiten, zugriffe: zugriffe.rows, beitraege: beitraege.rows, konten: konten.rows,
        offen: beitraege.rows.filter((x) => x.status === 'eingereicht').length };
    });
  }

  /** Offene Beiträge eines Mandanten (warten auf Freigabe). */
  @Get('offen')
  offen(@BenutzerId() b: string, @Query('mandant') mandant?: string) {
    const m = uuid(mandant, 'mandant');
    return this.als(b, async (c) => (await c.query(
      `select x.*, coalesce(v.titel, p.name) as vorgang from (${BEITRAEGE} where b.mandant_id = $1 and b.status = 'eingereicht') x
       left join app.verkauf v on v.id = x.verkauf_id left join app.projekt p on p.id = x.projekt_id
       order by x.erstellt_am`, [m])).rows);
  }

  /**
   * Einladen, drei Wege:
   *   1. Person aus dem CRM ({ person_id, rolle }): Name, Firma und E-Mail kommen aus der Kontaktperson; gibt es zu ihr
   *      (oder ihrer E-Mail) schon ein Portal-Konto, wird es verwendet, sonst angelegt.
   *   2. Vorhandenes Portal-Konto ({ konto_id }).
   *   3. Neu erfassen ({ neu: { rolle, name, firma, email } }).
   * Dazu { verkauf_id | projekt_id, hinweis, bis }. Bei neuen Konten kommt der Einladungslink (7 Tage) zurück.
   */
  @Post('zugriffe')
  einladen(@BenutzerId() b: string, @Body() body: unknown) {
    const r = body as Record<string, unknown>;
    const z = ziel(r?.verkauf_id, r?.projekt_id);
    const w = zugriffFelder(body);
    return this.als(b, async (c) => {
      const mandant = await mandantVon(c, z);
      let konto: string;
      let link: string | null = null;
      if (r.person_id) {
        const pid = uuid(r.person_id, 'person_id');
        const rolle = String(r.rolle ?? (z.spalte === 'verkauf_id' ? 'lieferant' : 'partner'));
        if (!['lieferant', 'fotograf', 'agentur', 'kunde', 'partner'].includes(rolle)) throw new BadRequestException('rolle ist ungültig.');
        const p = (await c.query(`select p.id, p.mandant_id, p.firma_id, p.ausgeschieden, lower(btrim(p.email)) as email,
                                          btrim(concat_ws(' ', p.vorname, p.nachname)) as name, f.name as firma
                                   from app.kontaktperson p left join app.firma f on f.id = p.firma_id where p.id = $1`, [pid])).rows[0];
        if (!p) throw new NotFoundException('Kontaktperson nicht gefunden.');
        if (p.mandant_id !== mandant) throw new BadRequestException('Die Person gehört zu einem anderen Mandanten.');
        if (p.ausgeschieden) throw new BadRequestException('Die Person ist ausgeschieden.');
        if (!p.email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(p.email)) {
          throw new BadRequestException(`Bei ${p.name} ist keine gültige E-Mail-Adresse hinterlegt. Bitte zuerst an der Person eintragen.`);
        }
        const vorh = (await c.query(`select id, status from app.extern_konto where mandant_id = $1 and (person_id = $2 or email = $3)
                                     order by (person_id = $2) desc limit 1`, [mandant, pid, p.email])).rows[0];
        if (vorh) {
          if (vorh.status !== 'freigegeben') throw new ConflictException('Zu dieser Person gibt es ein Portal-Konto, das nicht freigegeben ist. Bitte unter Einstellungen › Externe prüfen.');
          konto = vorh.id;
          await c.query('update app.extern_konto set person_id = coalesce(person_id, $2), firma_id = coalesce(firma_id, $3) where id = $1', [konto, pid, p.firma_id]);
        } else {
          const k = await c.query(`insert into app.extern_konto (mandant_id, rolle, name, firma, email, status, herkunft, firma_id, person_id)
                                   values ($1, $2, $3, $4, $5, 'freigegeben', 'intern', $6, $7) returning id`,
            [mandant, rolle, p.name.slice(0, 200), p.firma ? String(p.firma).slice(0, 200) : null, p.email, p.firma_id, pid]);
          konto = k.rows[0].id;
          link = await einladen(c, konto);
        }
      } else if (r.neu) {
        const n = felder(r.neu, ['rolle', 'name', 'firma', 'email'], ['rolle', 'name', 'email']);
        const email = String(n.email).toLowerCase();
        if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new BadRequestException('Bitte eine gültige E-Mail-Adresse angeben.');
        if (!['lieferant', 'fotograf', 'agentur', 'kunde', 'partner'].includes(String(n.rolle))) throw new BadRequestException('rolle ist ungültig.');
        const vorh = await c.query('select id, status from app.extern_konto where mandant_id = $1 and email = $2', [mandant, email]);
        if (vorh.rows[0]) {
          if (vorh.rows[0].status !== 'freigegeben') throw new ConflictException('Zu dieser E-Mail gibt es ein Konto, das nicht freigegeben ist. Bitte unter Einstellungen › Externe prüfen.');
          konto = vorh.rows[0].id;
        } else {
          const k = await c.query(`insert into app.extern_konto (mandant_id, rolle, name, firma, email, status, herkunft)
                                   values ($1, $2, $3, $4, $5, 'freigegeben', 'intern') returning id`,
            [mandant, n.rolle, String(n.name).slice(0, 200), n.firma == null ? null : String(n.firma).slice(0, 200), email]);
          konto = k.rows[0].id;
          link = await einladen(c, konto);
        }
      } else {
        konto = uuid(r.konto_id, 'konto_id');
      }
      const ins = await c.query(`insert into app.extern_zugriff (mandant_id, konto_id, ${z.spalte}, hinweis, bis)
                                 values ($1, $2, $3, $4, $5) returning id`, [mandant, konto, z.id, w.hinweis ?? null, w.bis ?? null]);
      // Wer noch keine Authenticator-App gekoppelt hat (z. B. bisheriger Shop-Kunde), braucht dafür einen Link –
      // außer es läuft schon eine gültige Einladung (die bleibt gültig, damit kein verschickter Link plötzlich ungültig wird).
      const st = (await c.query('select totp_aktiv, einladung_bis > now() as offen from app.extern_konto where id = $1', [konto])).rows[0];
      if (!link && st && !st.totp_aktiv && !st.offen) {
        link = await einladen(c, konto);
      }
      const zz = (await c.query(`${ZUGRIFFE} where z.id = $1`, [ins.rows[0].id])).rows[0];
      return { ...zz, einladung_link: link };
    });
  }

  @Patch('zugriffe/:id')
  aendern(@BenutzerId() b: string, @Param('id') idRoh: string, @Body() body: unknown) {
    const id = uuid(idRoh);
    const w = zugriffFelder(body);
    if (!Object.keys(w).length) throw new BadRequestException('Nichts zu ändern.');
    const { sql, params } = setzen(w, 2);
    return this.als(b, async (c) => {
      const r = await c.query(`update app.extern_zugriff set ${sql} where id = $1`, [id, ...params]);
      if (!r.rowCount) await nichtsGetroffen(c, 'extern_zugriff', id);
      return (await c.query(`${ZUGRIFFE} where z.id = $1`, [id])).rows[0];
    });
  }

  /** Zugriff entziehen: Das Konto sieht den Vorgang sofort nicht mehr. Seine Beiträge bleiben bei uns. */
  @Delete('zugriffe/:id')
  @HttpCode(204)
  async entziehen(@BenutzerId() b: string, @Param('id') idRoh: string) {
    const id = uuid(idRoh);
    await this.als(b, async (c) => {
      const r = await c.query('delete from app.extern_zugriff where id = $1', [id]);
      if (!r.rowCount) await nichtsGetroffen(c, 'extern_zugriff', id);
    });
  }

  /** Nachricht an einen Eingeladenen (an_konto_id) oder – im Projekt – an alle Eingeladenen. */
  @Post('nachrichten')
  nachricht(@BenutzerId() b: string, @Body() body: unknown) {
    const r = body as Record<string, unknown>;
    const z = ziel(r?.verkauf_id, r?.projekt_id);
    const w = felder(body, ['an_konto_id', 'titel', 'text'], ['text']);
    const an = w.an_konto_id == null ? null : uuid(w.an_konto_id, 'an_konto_id');
    if (!an && z.spalte === 'verkauf_id') throw new BadRequestException('In Verkäufen geht eine Nachricht immer an einen Lieferanten (an_konto_id).');
    return this.als(b, async (c) => {
      const mandant = await mandantVon(c, z);
      if (an && !(await c.query(`select 1 from app.extern_zugriff where konto_id = $1 and ${z.spalte} = $2`, [an, z.id])).rowCount) {
        throw new BadRequestException('Dieses Konto ist hier nicht eingeladen.');
      }
      const ich = (await c.query('select name from app.benutzer where id = app.aktueller_benutzer()')).rows[0]?.name ?? 'Wir';
      const m = (await c.query('select name from app.mandant where id = $1', [mandant])).rows[0]?.name;
      const ins = await c.query(`insert into app.extern_beitrag (mandant_id, ${z.spalte}, von, an_konto_id, autor, art, titel, text, status)
        values ($1, $2, 'intern', $3, $4, 'nachricht', $5, $6, 'freigegeben') returning id`,
        [mandant, z.id, an, m ? `${ich} (${m})` : ich, String(w.titel ?? 'Nachricht').slice(0, 200), String(w.text).slice(0, 10000)]);
      return (await c.query(`${BEITRAEGE} where b.id = $1`, [ins.rows[0].id])).rows[0];
    });
  }

  /** Freigeben ({ freigeben: true }) übernimmt Einkaufspreise und Dateien; ablehnen braucht einen Grund (notiz). */
  @Post('beitraege/:id/entscheidung')
  @HttpCode(200)
  entscheiden(@BenutzerId() b: string, @Param('id') idRoh: string, @Body() body: unknown) {
    const id = uuid(idRoh);
    const w = felder(body, ['freigeben', 'notiz'], ['freigeben']);
    if (typeof w.freigeben !== 'boolean') throw new BadRequestException('freigeben braucht true oder false.');
    return this.als(b, async (c) => {
      await c.query('select app.extern_beitrag_entscheiden($1, $2, $3)', [id, w.freigeben, w.notiz == null ? null : String(w.notiz).slice(0, 2000)]);
      return (await c.query(`${BEITRAEGE} where b.id = $1`, [id])).rows[0];
    });
  }

  /** Beitrag löschen (Mandantenleiter/Administratoren), samt offener Freigabe-Aufgabe. Übernommene Dokumente bleiben. */
  @Delete('beitraege/:id')
  @HttpCode(204)
  async loeschen(@BenutzerId() b: string, @Param('id') idRoh: string) {
    const id = uuid(idRoh);
    await this.als(b, async (c) => {
      const r = await c.query('delete from app.extern_beitrag where id = $1 returning aufgabe_id, status', [id]);
      if (!r.rowCount) await nichtsGetroffen(c, 'extern_beitrag', id);
      if (r.rows[0].aufgabe_id && r.rows[0].status === 'eingereicht') await c.query('delete from app.aktivitaet where id = $1', [r.rows[0].aufgabe_id]);
    });
  }

  @Get('beitraege/:id/datei')
  async datei(@BenutzerId() b: string, @Param('id') idRoh: string, @Res() res: Response) {
    const id = uuid(idRoh);
    const r = await this.als(b, async (c) =>
      (await c.query('select datei_name, datei_inhalt from app.extern_beitrag where id = $1 and datei_inhalt is not null', [id])).rows[0]);
    if (!r) throw new NotFoundException('Nicht gefunden.');
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(r.datei_name)}`);
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    res.send(r.datei_inhalt);
  }
}
