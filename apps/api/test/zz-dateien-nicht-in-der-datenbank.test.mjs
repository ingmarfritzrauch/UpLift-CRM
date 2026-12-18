// Läuft als letzter Test (Name mit zz): Nach allen Uploads der anderen Tests liegt kein Dateiinhalt in der Datenbank.
// Dateien gehören in die Dateiablage bzw. Belege nach SharePoint (Migrationen 040 und 041).
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';

const url = process.env.DATABASE_URL_ADMIN;

describe('Keine Dateien in der Datenbank', { skip: !url && 'DATABASE_URL_ADMIN nicht gesetzt' }, () => {
  it('Medien, Belege, Shop-Bilder, Dokumente, Dateien von Externen und Siegel liegen außerhalb', async () => {
    const c = new pg.Client({ connectionString: url });
    await c.connect();
    try {
      const { rows } = await c.query(`select
        (select count(*)::int from app.medium where inhalt is not null) as medien,
        (select count(*)::int from app.beleg where inhalt is not null) as belege,
        (select count(*)::int from app.shop_einstellung where logo is not null or hintergrund is not null) as shop,
        (select count(*)::int from app.aktivitaet where datei_inhalt is not null) as dokumente,
        (select count(*)::int from app.extern_beitrag where datei_inhalt is not null) as externe,
        (select count(*)::int from app.briefbogen_siegel where inhalt is not null) as siegel`);
      assert.deepEqual(rows[0], { medien: 0, belege: 0, shop: 0, dokumente: 0, externe: 0, siegel: 0 });
    } finally {
      await c.end();
    }
  });
});
