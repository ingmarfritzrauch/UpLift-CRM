#!/bin/sh
# Start im Betrieb (Container): erst ausstehende Migrationen, dann der Server.
# BEISPIELDATEN=1 lädt zusätzlich die erfundenen Beispieldaten – nur für die Testphase.
set -e
if [ -n "$DATABASE_URL_ADMIN" ]; then
  if [ "$BEISPIELDATEN" = "1" ]; then node db/migrate.mjs --seed; else node db/migrate.mjs; fi
fi
exec node apps/api/dist/main.js
