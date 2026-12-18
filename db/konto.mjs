// Erstes Konto auf einem neuen Server anlegen (oder ein Passwort zurücksetzen, wenn kein Administrator mehr hereinkommt).
//
//   node db/konto.mjs <email> "<Name>" <Rolle> <Mandant-Kürzel>[,<Kürzel>…]
//   node db/konto.mjs ingmar@example.com "Ingmar Rauch" administrator MS,AR
//
// Legt den Benutzer an (falls es ihn noch nicht gibt), gibt ihm die Rolle in den genannten Mandanten und druckt einen
// Einladungslink (7 Tage gültig), über den er sein Passwort setzt. Danach legt er alle weiteren Konten in Uplift an:
// Einstellungen → Konten & Anmeldung. Verbindet sich als Eigentümer-Rolle (DATABASE_URL_ADMIN).
// Im Container: docker compose exec app node db/konto.mjs …
import { createHash, randomBytes } from 'node:crypto';
import pg from 'pg';

const [email, name, rolle, kuerzel] = process.argv.slice(2);
const ROLLEN = ['leser', 'vertrieb', 'mandantenleiter', 'administrator'];
if (!email || !name || !ROLLEN.includes(rolle) || !kuerzel) {
  console.error('Aufruf: node db/konto.mjs <email> "<Name>" <leser|vertrieb|mandantenleiter|administrator> <Mandant-Kürzel>[,…]');
  process.exit(1);
}
if (!process.env.DATABASE_URL_ADMIN) {
  console.error('DATABASE_URL_ADMIN fehlt.');
  process.exit(1);
}

const client = new pg.Client({ connectionString: process.env.DATABASE_URL_ADMIN });
await client.connect();
try {
  await client.query('begin');
  const kurz = kuerzel.split(',').map((k) => k.trim().toUpperCase()).filter(Boolean);
  const mandanten = (await client.query('select id, kurz from app.mandant where upper(kurz) = any($1)', [kurz])).rows;
  const fehlt = kurz.filter((k) => !mandanten.some((m) => m.kurz.toUpperCase() === k));
  if (fehlt.length) {
    const alle = (await client.query('select kurz from app.mandant order by kurz')).rows.map((r) => r.kurz);
    throw new Error(`Mandant unbekannt: ${fehlt.join(', ')}. Vorhanden: ${alle.join(', ') || '(keine)'}`);
  }
  let id = (await client.query('select id from app.benutzer where lower(email) = lower($1)', [email.trim()])).rows[0]?.id;
  if (!id) {
    id = (await client.query('insert into app.benutzer (name, email) values ($1, lower($2)) returning id', [name.trim(), email.trim()])).rows[0].id;
    console.log(`Benutzer angelegt: ${name} <${email}>`);
  }
  for (const m of mandanten) {
    await client.query(
      `insert into app.benutzer_mandant (benutzer_id, mandant_id, rolle) values ($1, $2, $3)
       on conflict (benutzer_id, mandant_id) do update set rolle = excluded.rolle`, [id, m.id, rolle]);
    console.log(`  ${m.kurz}: ${rolle}`);
  }
  const token = randomBytes(32).toString('base64url');
  const hash = createHash('sha256').update(token).digest('hex');
  await client.query(
    `insert into app.benutzer_zugang (benutzer_id, einladung_hash, einladung_bis) values ($1, $2, now() + interval '7 days')
     on conflict (benutzer_id) do update set einladung_hash = excluded.einladung_hash, einladung_bis = excluded.einladung_bis`, [id, hash]);
  await client.query('commit');
  const basis = (process.env.OEFFENTLICHE_ADRESSE || 'https://<adresse-von-uplift>').replace(/\/$/, '');
  console.log(`\nEinladungslink (7 Tage gültig, nur einmal verwendbar):\n${basis}/#einladung=${token}`);
} catch (e) {
  await client.query('rollback').catch(() => undefined);
  console.error(e.message);
  process.exitCode = 1;
} finally {
  await client.end();
}
