#!/bin/sh
# Läuft auf dem Server, wenn GitHub Actions eine neue Version schickt (erzwungener Befehl des Ausroll-Schlüssels).
# Liest das gepackte Image von der Standardeingabe, lädt es und startet die App neu.
set -eu
cd /opt/uplift-crm
gunzip | docker load
docker compose up -d --remove-orphans
echo "Warte auf die App …"
for _ in $(seq 1 60); do
  if docker compose exec -T app wget -qO- http://127.0.0.1:3000/api/gesundheit >/dev/null 2>&1; then
    docker image prune -f >/dev/null
    echo "Uplift CRM läuft."
    exit 0
  fi
  sleep 2
done
docker compose logs --tail 40 app
echo "Die App ist nicht gestartet." >&2
exit 1
