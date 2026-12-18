import {
  BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, HttpCode, Logger, Param, Post, Put, UseGuards,
} from '@nestjs/common';
import type { PoolClient } from 'pg';
import { AuthGuard, BenutzerId } from './auth';
import { Bereich } from './bereich';
import { ablageAufraeumen, ablegen, KLEIN_MAX, MEDIUM_GROSS_MAX, mediumTyp, stromEmpfangen, verwerfen } from './dateiablage';
import { DbService } from './db.service';
import { felder, uuid } from './eingabe';
import {
  alsMedium, dateiName, felderMitBeispiel, lizenzenAus, pixxioAdresse, pixxioBereit, pixxioDaten, PixxioDatei, pixxioDateien, pixxioDokument,
  pixxioOrdner, pixxioOriginal,
} from './pixxio';

/**
 * Einstellungen → pixx.io: Medien aus pixx.io nach Studio übernehmen (Mandantenleiter und Administratoren).
 *
 * 1. Ordner wählen (oder ganzer Mediaspace), Feld für die Artikelnummer und Lizenz für Dateien ohne Lizenzfreigabe.
 * 2. Probelauf: zeigt Anzahl, vorhandene Metadatenfelder mit Beispielwerten und wie die ersten Dateien in Studio aussehen würden.
 * 3. Übernahme: läuft im Hintergrund, lädt die Originaldateien in die Dateiablage und legt Medien und Lizenzen an. Ein weiterer
 *    Lauf aktualisiert nur (nichts doppelt), Dateien werden nur bei geänderter Prüfsumme neu geladen.
 */

const LAUF = `
  select l.id, l.status, l.ordner_pfad, l.gesamt, l.geprueft, l.neu, l.aktualisiert, l.unveraendert, l.uebersprungen, l.fehler,
         l.bytes::float8 as bytes, l.meldungen, l.gestartet_am, l.aktiv_am, l.beendet_am, b.name as gestartet_von_name
  from app.pixxio_lauf l left join app.benutzer b on b.id = l.gestartet_von`;

type Einstellung = { ordner_id: number | null; ordner_pfad: string | null; artikel_feld: string | null; standard_lizenz: string | null };
type Zaehler = { gesamt: number | null; geprueft: number; neu: number; aktualisiert: number; unveraendert: number; uebersprungen: number;
  fehler: number; bytes: number; meldungen: string[] };

/** Laufende Übernahmen in diesem Prozess (Lauf-ID → abbrechen?). */
const laufend = new Map<string, { abbrechen: boolean }>();
const MELDUNGEN_MAX = 50;
/**
 * Downloads gleichzeitig (PIXXIO_PARALLEL, Standard 1). Mehrere parallele Downloads brachten Node (undici) im Test hinter einem
 * Proxy zum Absturz; einzeln ist es stabil und für eine einmalige Übernahme schnell genug.
 */
const gleichzeitig = () => Math.min(4, Math.max(1, Number(process.env.PIXXIO_PARALLEL) || 1));

async function darf(c: PoolClient, m: string) {
  if (!(await c.query('select app.darf_loeschen($1) as ok', [m])).rows[0].ok) {
    throw new ForbiddenException('Nur Mandantenleiter und Administratoren übernehmen Medien aus pixx.io.');
  }
}

async function laden(c: PoolClient, m: string) {
  await darf(c, m);
  const e = (await c.query(
    `select ordner_id::float8 as ordner_id, ordner_pfad, artikel_feld, standard_lizenz from app.mandant_pixxio where mandant_id = $1`, [m])).rows[0];
  const laeufe = (await c.query(`${LAUF} where l.mandant_id = $1 order by l.gestartet_am desc limit 10`, [m])).rows;
  const herkunft = (await c.query('select count(*)::int as n from app.medium where mandant_id = $1 and pixxio_id is not null', [m])).rows[0].n;
  return {
    server_bereit: pixxioBereit(), adresse: pixxioBereit() ? pixxioAdresse() : null,
    einstellung: (e ?? { ordner_id: null, ordner_pfad: null, artikel_feld: null, standard_lizenz: null }) as Einstellung,
    laeufe, medien_aus_pixxio: herkunft,
  };
}

function einstellungAus(body: unknown): Einstellung {
  const w = felder(body, ['ordner_id', 'ordner_pfad', 'artikel_feld', 'standard_lizenz']);
  const o = w.ordner_id == null ? null : Number(w.ordner_id);
  if (o != null && (!Number.isSafeInteger(o) || o < 0)) throw new BadRequestException('ordner_id ist ungültig.');
  return {
    ordner_id: o,
    ordner_pfad: o == null ? null : String(w.ordner_pfad ?? '').slice(0, 500) || null,
    artikel_feld: w.artikel_feld == null ? null : String(w.artikel_feld).slice(0, 200),
    standard_lizenz: w.standard_lizenz == null ? null : uuid(w.standard_lizenz, 'standard_lizenz'),
  };
}

@Controller('api/mandanten/:mandant/pixxio')
@UseGuards(AuthGuard)
export class PixxioController {
  private readonly log = new Logger('pixx.io');

  constructor(private readonly db: DbService) {}

  @Bereich('einstellungen')
  @Get()
  zeigen(@BenutzerId() b: string, @Param('mandant') mRoh: string) {
    const m = uuid(mRoh, 'mandant');
    return this.db.alsBenutzer(b, (c) => laden(c, m));
  }

  /** Ordner, Artikelnummer-Feld und Lizenz für Dateien ohne Freigabe speichern. */
  @Bereich('einstellungen')
  @Put()
  speichern(@BenutzerId() b: string, @Param('mandant') mRoh: string, @Body() body: unknown) {
    const m = uuid(mRoh, 'mandant');
    const e = einstellungAus(body);
    return this.db.alsBenutzer(b, async (c) => {
      await darf(c, m);
      if (e.standard_lizenz) {
        const ok = await c.query('select 1 from app.lizenz where id = $1 and mandant_id = $2', [e.standard_lizenz, m]);
        if (!ok.rowCount) throw new BadRequestException('Die Lizenz gehört nicht zu diesem Mandanten.');
      }
      await c.query(
        `insert into app.mandant_pixxio (mandant_id, ordner_id, ordner_pfad, artikel_feld, standard_lizenz) values ($1, $2, $3, $4, $5)
         on conflict (mandant_id) do update set ordner_id = excluded.ordner_id, ordner_pfad = excluded.ordner_pfad,
           artikel_feld = excluded.artikel_feld, standard_lizenz = excluded.standard_lizenz,
           geaendert_von = app.aktueller_benutzer(), geaendert_am = now()`,
        [m, e.ordner_id, e.ordner_pfad, e.artikel_feld, e.standard_lizenz]);
      return laden(c, m);
    });
  }

  /** Ordner des Mediaspace für die Auswahl. */
  @Bereich('einstellungen')
  @Get('ordner')
  async ordner(@BenutzerId() b: string, @Param('mandant') mRoh: string) {
    const m = uuid(mRoh, 'mandant');
    await this.db.alsBenutzer(b, (c) => darf(c, m));
    return pixxioOrdner();
  }

  /**
   * Probelauf ohne zu speichern: Anzahl Dateien, Metadatenfelder mit Beispielwerten und eine Vorschau der ersten Dateien,
   * so wie sie in Studio ankämen. Mit ordner_id/artikel_feld im Körper lässt sich eine Auswahl vor dem Speichern prüfen.
   */
  @Bereich('einstellungen')
  @Post('probelauf')
  @HttpCode(200)
  async probelauf(@BenutzerId() b: string, @Param('mandant') mRoh: string, @Body() body: unknown) {
    const m = uuid(mRoh, 'mandant');
    const gespeichert = await this.db.alsBenutzer(b, async (c) => (await laden(c, m)).einstellung);
    const roh = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
    const e = Object.keys(roh).length ? einstellungAus({ ...gespeichert, ...roh }) : { ...gespeichert };
    const seite = await pixxioDateien(e.ordner_id, null, 50);
    const felderListe = felderMitBeispiel(seite.dateien);
    // Ohne gewähltes Feld: ein Feld vorschlagen, das nach Artikelnummer klingt, und die Vorschau damit zeigen.
    const vorschlag = e.artikel_feld ? null
      : (felderListe.filter((f) => /artikel|art\.?\s*-?nr|sku|ean/i.test(f.name)).sort((a, b) => b.gefuellt - a.gefuellt)[0]?.name ?? null);
    if (vorschlag) e.artikel_feld = vorschlag;
    const ids = seite.dateien.map((d) => d.id);
    const da = new Set<number>(await this.db.alsBenutzer(b, async (c) =>
      (await c.query('select pixxio_id::float8 as id from app.medium where mandant_id = $1 and pixxio_id = any($2::bigint[])', [m, ids]))
        .rows.map((r) => Number(r.id))));
    return {
      anzahl: seite.anzahl, ungefaehr: seite.ungefaehr,
      felder: felderListe, vorschlag,
      artikel_gefunden: seite.dateien.filter((d) => alsMedium(d, e.artikel_feld).artikelnummern.length).length,
      ohne_lizenz: seite.dateien.filter((d) => !lizenzenAus(d).length).length,
      geprueft: seite.dateien.length,
      beispiele: seite.dateien.slice(0, 12).map((d) => ({
        pixxio_id: d.id, ordner: d.directory?.path ?? null, groesse: d.fileSize ?? null, schon_da: da.has(d.id),
        ...alsMedium(d, e.artikel_feld), lizenzen: lizenzenAus(d).map((l) => l.bezeichnung), zusatz: pixxioDaten(d),
      })),
    };
  }

  /** Übernahme starten. Läuft im Hintergrund; den Stand liefert GET (laeufe). */
  @Bereich('einstellungen')
  @Post('uebernehmen')
  @HttpCode(202)
  async uebernehmen(@BenutzerId() b: string, @Param('mandant') mRoh: string) {
    const m = uuid(mRoh, 'mandant');
    if (!pixxioBereit()) throw new BadRequestException('pixx.io ist auf dem Server nicht eingerichtet (PIXXIO_URL und PIXXIO_API_KEY fehlen).');
    const { lauf, e } = await this.db.alsBenutzer(b, async (c) => {
      const e = (await laden(c, m)).einstellung;
      // Ein „laufender“ Lauf, der seit 10 Minuten nichts getan hat und hier nicht läuft (Neustart), gilt als abgebrochen.
      const alt = (await c.query(`select id from app.pixxio_lauf where mandant_id = $1 and status = 'laeuft'`, [m])).rows[0];
      if (alt && !laufend.has(alt.id)) {
        await c.query(`update app.pixxio_lauf set status = 'abgebrochen', beendet_am = now(),
                         meldungen = meldungen || '{Server wurde neu gestartet.}' where id = $1 and aktiv_am < now() - interval '10 minutes'`, [alt.id]);
      }
      try {
        const { rows } = await c.query('insert into app.pixxio_lauf (mandant_id, ordner_pfad) values ($1, $2) returning id', [m, e.ordner_pfad]);
        return { lauf: rows[0].id as string, e };
      } catch (f) {
        if ((f as { code?: string }).code === '23505') throw new ConflictException('Für diesen Mandanten läuft schon eine Übernahme.');
        throw f;
      }
    });
    laufend.set(lauf, { abbrechen: false });
    void this.ausfuehren(b, m, lauf, e).finally(() => laufend.delete(lauf));
    return this.db.alsBenutzer(b, async (c) => (await c.query(`${LAUF} where l.id = $1`, [lauf])).rows[0]);
  }

  @Bereich('einstellungen')
  @Post('abbrechen')
  @HttpCode(200)
  async abbrechen(@BenutzerId() b: string, @Param('mandant') mRoh: string) {
    const m = uuid(mRoh, 'mandant');
    return this.db.alsBenutzer(b, async (c) => {
      await darf(c, m);
      const l = (await c.query(`select id from app.pixxio_lauf where mandant_id = $1 and status = 'laeuft'`, [m])).rows[0];
      if (!l) throw new BadRequestException('Es läuft keine Übernahme.');
      const j = laufend.get(l.id);
      if (j) j.abbrechen = true;
      else await c.query(`update app.pixxio_lauf set status = 'abgebrochen', beendet_am = now() where id = $1`, [l.id]);
      return laden(c, m);
    });
  }

  // ---------------------------------------------------------------- Hintergrundlauf

  private async ausfuehren(b: string, m: string, lauf: string, e: Einstellung) {
    const z: Zaehler = { gesamt: null, geprueft: 0, neu: 0, aktualisiert: 0, unveraendert: 0, uebersprungen: 0, fehler: 0, bytes: 0, meldungen: [] };
    const melden = (s: string) => { if (z.meldungen.length < MELDUNGEN_MAX) z.meldungen.push(s.slice(0, 300)); };
    const sichern = (status?: string) => this.db.alsBenutzer(b, (c) => c.query(
      `update app.pixxio_lauf set gesamt = $2, geprueft = $3, neu = $4, aktualisiert = $5, unveraendert = $6, uebersprungen = $7, fehler = $8,
         bytes = $9, meldungen = $10, aktiv_am = now(), status = coalesce($11, status), beendet_am = case when $11 is null then null else now() end
       where id = $1`,
      [lauf, z.gesamt, z.geprueft, z.neu, z.aktualisiert, z.unveraendert, z.uebersprungen, z.fehler, z.bytes, z.meldungen, status ?? null]));
    try {
      let cursor: string | null = null;
      let erste = true;
      do {
        const s = await pixxioDateien(e.ordner_id, cursor);
        if (erste) { z.gesamt = s.anzahl; erste = false; }
        cursor = s.cursor && s.dateien.length ? s.cursor : null;
        const n = gleichzeitig();
        for (let i = 0; i < s.dateien.length; i += n) {
          if (laufend.get(lauf)?.abbrechen) { await sichern('abgebrochen'); return; }
          await Promise.all(s.dateien.slice(i, i + n).map(async (d) => {
            try {
              const ergebnis = await this.datei(b, m, d, e);
              z[ergebnis.art]++;
              z.bytes += ergebnis.bytes;
              if (ergebnis.art === 'uebersprungen') melden(`${dateiName(d)}: ${ergebnis.grund}`);
            } catch (f) {
              z.fehler++;
              melden(`${dateiName(d)}: ${f instanceof Error ? f.message : String(f)}`);
            }
            z.geprueft++;
          }));
        }
        await sichern();
      } while (cursor);
      await sichern('fertig');
    } catch (f) {
      this.log.error(`Übernahme ${lauf}: ${f instanceof Error ? f.message : String(f)}`);
      melden(f instanceof Error ? f.message : String(f));
      await sichern('fehler').catch(() => undefined);
    }
  }

  /** Eine pixx.io-Datei nach Studio übernehmen. */
  private async datei(b: string, m: string, d: PixxioDatei, e: Einstellung):
    Promise<{ art: 'neu' | 'aktualisiert' | 'unveraendert' | 'uebersprungen'; bytes: number; grund?: string }> {
    if (!Number.isSafeInteger(d.id)) return { art: 'uebersprungen', bytes: 0, grund: 'ohne ID' };
    const w = alsMedium(d, e.artikel_feld);
    const zusatz = JSON.stringify(pixxioDaten(d));
    const lizenzen = lizenzenAus(d);
    try {
      return await this.dateiUebernehmen(b, m, d, e, w, zusatz, lizenzen);
    } finally {
      await this.lizenzDokumente(b, m, lizenzen);
    }
  }

  private async dateiUebernehmen(b: string, m: string, d: PixxioDatei, e: Einstellung, w: ReturnType<typeof alsMedium>, zusatz: string,
    lizenzen: ReturnType<typeof lizenzenAus>): Promise<{ art: 'neu' | 'aktualisiert' | 'unveraendert' | 'uebersprungen'; bytes: number; grund?: string }> {
    const vorhanden = await this.db.alsBenutzer(b, async (c) => (await c.query(
      'select id, sha256, pixxio_md5 from app.medium where mandant_id = $1 and pixxio_id = $2', [m, d.id])).rows[0] as
      { id: string; sha256: string; pixxio_md5: string | null } | undefined);

    // Nur Angaben aktualisieren, wenn sich die Datei in pixx.io nicht geändert hat.
    if (vorhanden && (!d.md5sum || d.md5sum === vorhanden.pixxio_md5)) {
      const geaendert = await this.db.alsBenutzer(b, async (c) => {
        const r = await c.query(
          `update app.medium set titel = $2, beschreibung = $3, urheber = $4, artikelnummern = $5, schlagwoerter = $6, pixxio_daten = $7
           where id = $1 and (titel, coalesce(beschreibung, ''), coalesce(urheber, ''), artikelnummern, schlagwoerter, pixxio_daten)
             is distinct from ($2, coalesce($3, ''), coalesce($4, ''), app.liste_normal($5), app.liste_normal($6), $7::jsonb)`,
          [vorhanden.id, w.titel, w.beschreibung, w.urheber, w.artikelnummern, w.schlagwoerter, zusatz]);
        const l = await this.lizenzen(c, m, vorhanden.id, lizenzen, e.standard_lizenz);
        return !!r.rowCount || l;
      });
      return { art: geaendert ? 'aktualisiert' : 'unveraendert', bytes: 0 };
    }

    if (d.fileSize && d.fileSize > MEDIUM_GROSS_MAX) return { art: 'uebersprungen', bytes: 0, grund: 'größer als die Höchstgröße in Studio' };
    const res = await pixxioOriginal(d.id);
    if (!res.body) throw new Error('pixx.io lieferte keine Datei.');
    const empf = await stromEmpfangen(res.body, MEDIUM_GROSS_MAX);
    let typ: string;
    try { typ = mediumTyp(w.datei_name, res.headers.get('content-type') ?? undefined, empf.anfang); } catch (f) {
      await verwerfen(empf);
      return { art: 'uebersprungen', bytes: 0, grund: f instanceof Error ? f.message : 'Dateityp nicht erlaubt' };
    }

    if (vorhanden) {
      // Datei in pixx.io ersetzt: neue Datei ablegen, alte aufräumen.
      await ablegen(empf);
      await this.db.alsBenutzer(b, async (c) => {
        await c.query(
          `update app.medium set datei_name = $2, mime_typ = $3, groesse = $4, sha256 = $5, inhalt = null, ablage = true, pixxio_md5 = $6,
             titel = $7, beschreibung = $8, urheber = $9, artikelnummern = $10, schlagwoerter = $11, pixxio_daten = $12 where id = $1`,
          [vorhanden.id, w.datei_name, typ, empf.groesse, empf.sha256, d.md5sum ?? null, w.titel, w.beschreibung, w.urheber,
            w.artikelnummern, w.schlagwoerter, zusatz]);
        await this.lizenzen(c, m, vorhanden.id, lizenzen, e.standard_lizenz);
      });
      if (vorhanden.sha256 !== empf.sha256) await ablageAufraeumen(this.db, vorhanden.sha256);
      return { art: 'aktualisiert', bytes: empf.groesse };
    }

    // Gleiche Datei schon in Studio (z. B. von Hand hochgeladen): verknüpfen und Angaben ergänzen statt doppelt anlegen.
    const gleich = await this.db.alsBenutzer(b, async (c) => (await c.query(
      'select id from app.medium where mandant_id = $1 and sha256 = $2', [m, empf.sha256])).rows[0] as { id: string } | undefined);
    if (gleich) {
      await verwerfen(empf);
      await this.db.alsBenutzer(b, async (c) => {
        await c.query(
          `update app.medium set pixxio_id = $2, pixxio_md5 = $3, artikelnummern = artikelnummern || $4::text[],
             schlagwoerter = schlagwoerter || $5::text[], beschreibung = coalesce(beschreibung, $6), urheber = coalesce(urheber, $7),
             pixxio_daten = $8
           where id = $1`,
          [gleich.id, d.id, d.md5sum ?? null, w.artikelnummern, w.schlagwoerter, w.beschreibung, w.urheber, zusatz]);
        await this.lizenzen(c, m, gleich.id, lizenzen, e.standard_lizenz);
      });
      return { art: 'aktualisiert', bytes: 0 };
    }

    await ablegen(empf);
    try {
      await this.db.alsBenutzer(b, async (c) => {
        const { rows } = await c.query(
          `insert into app.medium (mandant_id, titel, datei_name, mime_typ, groesse, sha256, ablage, artikelnummern, schlagwoerter,
             beschreibung, urheber, pixxio_id, pixxio_md5, pixxio_daten)
           values ($1, $2, $3, $4, $5, $6, true, $7, $8, $9, $10, $11, $12, $13) returning id`,
          [m, w.titel, w.datei_name, typ, empf.groesse, empf.sha256, w.artikelnummern, w.schlagwoerter, w.beschreibung, w.urheber,
            d.id, d.md5sum ?? null, zusatz]);
        await this.lizenzen(c, m, rows[0].id, lizenzen, e.standard_lizenz);
      });
    } catch (f) { await ablageAufraeumen(this.db, empf.sha256); throw f; }
    return { art: 'neu', bytes: empf.groesse };
  }

  /** Dokumente an Lizenzfreigaben einmal in die Dateiablage holen (fehlt eins, versucht es der nächste Lauf erneut). */
  private async lizenzDokumente(b: string, m: string, liste: ReturnType<typeof lizenzenAus>) {
    for (const l of liste) {
      if (!l.datei_url) continue;
      const offen = await this.db.alsBenutzer(b, async (c) => (await c.query(
        'select id from app.lizenz where mandant_id = $1 and pixxio_schluessel = $2 and datei_sha256 is null', [m, l.schluessel])).rows[0]);
      if (!offen) continue;
      try {
        const res = await pixxioDokument(l.datei_url);
        const empf = await stromEmpfangen(res.body!, KLEIN_MAX * 4);
        const name = l.datei_name ?? 'Lizenz.pdf';
        let typ = 'application/octet-stream';
        try { typ = mediumTyp(name, res.headers.get('content-type') ?? undefined, empf.anfang); } catch { /* unbekannter Typ: als Download */ }
        await ablegen(empf);
        await this.db.alsBenutzer(b, (c) => c.query(
          'update app.lizenz set datei_name = $2, datei_mime = $3, datei_sha256 = $4 where id = $1', [offen.id, name, typ, empf.sha256]));
      } catch (f) {
        this.log.warn(`Lizenzdokument ${l.schluessel}: ${f instanceof Error ? f.message : String(f)}`);
      }
    }
  }

  /**
   * Lizenzen eines übernommenen Mediums abgleichen: Lizenzfreigaben aus pixx.io anlegen und zuordnen, nicht mehr vorhandene
   * pixx.io-Lizenzen lösen. Ohne Freigabe die gewählte Standardlizenz. Von Hand zugeordnete Lizenzen bleiben. true = geändert.
   */
  private async lizenzen(c: PoolClient, m: string, medium: string, liste: ReturnType<typeof lizenzenAus>, standard: string | null) {
    const ids: string[] = [];
    for (const l of liste) {
      const { rows } = await c.query(
        `insert into app.lizenz (mandant_id, bezeichnung, rechteinhaber, gueltig_bis, pixxio_schluessel, notiz)
         values ($1, $2, $3, $4, $5, 'Aus pixx.io übernommen') on conflict (mandant_id, pixxio_schluessel) where pixxio_schluessel is not null
         do update set bezeichnung = excluded.bezeichnung, rechteinhaber = excluded.rechteinhaber returning id`,
        [m, l.bezeichnung, l.rechteinhaber, l.gueltig_bis, l.schluessel]);
      ids.push(rows[0].id);
    }
    if (!ids.length && standard) ids.push(standard);
    // Hat die Datei in pixx.io eine Lizenzfreigabe bekommen, gilt die Standardlizenz nicht mehr.
    const ohneStandard = liste.length && standard
      ? await c.query('delete from app.medium_lizenz where medium_id = $1 and lizenz_id = $2', [medium, standard]) : null;
    const weg = await c.query(
      `delete from app.medium_lizenz ml using app.lizenz l
       where ml.medium_id = $1 and l.id = ml.lizenz_id and l.pixxio_schluessel is not null and not (l.id = any($2::uuid[]))`, [medium, ids]);
    const dazu = ids.length ? await c.query(
      `insert into app.medium_lizenz (medium_id, lizenz_id) select $1, x from unnest($2::uuid[]) x on conflict do nothing`, [medium, ids]) : null;
    return !!weg.rowCount || !!dazu?.rowCount || !!ohneStandard?.rowCount;
  }
}
