import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { createHash, timingSafeEqual } from 'node:crypto';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { NextFunction, Request, Response } from 'express';
import { AppModule } from './app.module';
import { BELEG_TYPEN } from './belege.controller';
import { MEDIUM_MAX, MEDIUM_TYPEN } from './studio.controller';
import { AKTIVITAET_DATEI_TYP } from './aktivitaet-dateien.controller';
import { FehlerFilter } from './fehler';

const MIN_PASSWORT = 16;

/**
 * Verhindert gefährliche Einstellungen im Betrieb (NODE_ENV=production):
 * Der Testbenutzer-Modus ist dort nur hinter einem Testzugang-Passwort erlaubt.
 */
export function pruefeKonfiguration(env = process.env): string[] {
  const fehler: string[] = [];
  const pw = env.TESTZUGANG_PASSWORT;
  if (pw !== undefined && pw.length < MIN_PASSWORT) {
    fehler.push(`TESTZUGANG_PASSWORT muss mindestens ${MIN_PASSWORT} Zeichen lang sein.`);
  }
  if (env.NODE_ENV === 'production' && env.AUTH_MODUS === 'dev' && !pw) {
    fehler.push('AUTH_MODUS=dev ist im Betrieb nur mit TESTZUGANG_PASSWORT erlaubt: Sonst könnte sich jeder als beliebiger Benutzer ausgeben.');
  }
  const adresse = env.OEFFENTLICHE_ADRESSE;
  if (adresse !== undefined && adresse !== '' && !/^https?:\/\/[^/\s]+\/?$/.test(adresse)) {
    fehler.push('OEFFENTLICHE_ADRESSE muss eine Adresse wie https://uplift.example.com sein (ohne Pfad).');
  }
  if (env.NODE_ENV === 'production' && env.MS_ANMELDUNG_TENANTS && !adresse?.startsWith('https://')) {
    fehler.push('Für die Anmeldung mit Microsoft braucht der Betrieb OEFFENTLICHE_ADRESSE (https://…), die auch in der App-Registrierung steht.');
  }
  return fehler;
}

const hash = (s: string) => createHash('sha256').update(s).digest();

/** Gemeinsames Passwort vor der ganzen Anwendung (HTTP-Basic-Auth); der Benutzername ist beliebig. */
function testzugang(passwort: string, portalOffen: boolean) {
  const soll = hash(passwort);
  return (req: Request, res: Response, next: NextFunction) => {
    // Die Schnittstelle /api/v1 hat eigene API-Schlüssel (NAV kann kein zweites Passwort davorsetzen).
    if (req.path === '/api/gesundheit' || req.path.startsWith('/api/v1/')) return next();
    // Das Portal für Externe hat eine eigene Anmeldung; mit PORTAL_OEFFENTLICH=1 ist es ohne Testzugang-Passwort erreichbar.
    if (portalOffen && (req.path.startsWith('/portal/') || req.path.startsWith('/api/portal/'))) return next();
    const kopf = req.header('authorization') ?? '';
    if (kopf.startsWith('Basic ')) {
      const klar = Buffer.from(kopf.slice(6), 'base64').toString('utf8');
      const ist = hash(klar.slice(klar.indexOf(':') + 1));
      if (timingSafeEqual(ist, soll)) return next();
    }
    res.setHeader('WWW-Authenticate', 'Basic realm="Uplift CRM Testzugang", charset="UTF-8"');
    res.status(401).type('text/plain').send('Testzugang: Bitte mit dem vereinbarten Passwort anmelden.');
  };
}

function sicherheitskoepfe(_req: Request, res: Response, next: NextFunction) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('Content-Security-Policy',
    "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
  if (process.env.NODE_ENV === 'production') res.setHeader('Strict-Transport-Security', 'max-age=31536000');
  next();
}

/** Liefert die gebaute Oberfläche aus (apps/web/dist), falls vorhanden; alle anderen Pfade außer /api zeigen index.html. */
function oberflaeche(app: NestExpressApplication, verzeichnis: string) {
  app.useStaticAssets(verzeichnis, {
    index: false,
    setHeaders: (res, pfad) => {
      res.setHeader('Cache-Control', pfad.includes(`${join('assets', '')}`) ? 'public, max-age=31536000, immutable' : 'no-cache');
    },
  });
  const index = join(verzeichnis, 'index.html');
  app.use((req: Request, res: Response, next: NextFunction) => {
    if ((req.method !== 'GET' && req.method !== 'HEAD') || req.path.startsWith('/api') || req.path.startsWith('/portal/')) return next();
    res.setHeader('Cache-Control', 'no-cache');
    res.sendFile(index);
  });
}

export async function erstelleApp(env = process.env) {
  const fehler = pruefeKonfiguration(env);
  if (fehler.length) throw new Error(`Konfiguration unzulässig:\n- ${fehler.join('\n- ')}`);

  const app = await NestFactory.create<NestExpressApplication>(AppModule, { logger: ['error', 'warn'] });
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use(sicherheitskoepfe);
  if (env.TESTZUGANG_PASSWORT) app.use(testzugang(env.TESTZUGANG_PASSWORT, env.PORTAL_OEFFENTLICH === '1'));

  const web = resolve(env.WEB_DIST ?? join(__dirname, '../../web/dist'));
  if (existsSync(join(web, 'index.html'))) oberflaeche(app, web);

  // Belege, Studio-Medien und Dateien für Aktivitäten (application/octet-stream) kommen als Datei im Anfragekörper; die Grenze je
  // Zweck prüft der Controller (Belege 10 MB, sonst 25 MB). Uploads in Studio (POST /api/medien) liest der Controller selbst als
  // Datenstrom, weil sie mehrere GB groß sein können.
  const rohTypen = new Set([...Object.keys(BELEG_TYPEN), ...Object.keys(MEDIUM_TYPEN), AKTIVITAET_DATEI_TYP]);
  app.useBodyParser('raw', {
    limit: MEDIUM_MAX,
    type: (req: Request) => {
      if (req.method === 'POST' && /^\/api\/medien(\?|$)/.test(req.url ?? '')) return false;
      return rohTypen.has(String(req.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase());
    },
  });
  // Große Uploads dauern: Anfrage-Zeitlimit von Node (Standard 5 Minuten) auf 4 Stunden.
  const server = app.getHttpServer() as import('node:http').Server;
  server.requestTimeout = 4 * 60 * 60 * 1000;
  app.useGlobalFilters(new FehlerFilter());
  app.enableShutdownHooks();
  return app;
}

if (require.main === module) {
  erstelleApp()
    .then(async (app) => {
      const port = Number(process.env.PORT ?? 3000);
      await app.listen(port, '0.0.0.0');
      console.log(`Uplift CRM läuft auf Port ${port}${process.env.TESTZUGANG_PASSWORT ? ' (mit Testzugang-Passwort)' : ''}`);
    })
    .catch((e) => {
      console.error(e instanceof Error ? e.message : e);
      process.exit(1);
    });
}
