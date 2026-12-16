#!/usr/bin/env bash
# Rollt Uplift CRM nach Azure aus. Läuft in GitHub Actions (Workflow "Azure"), angemeldet über OpenID Connect.
# Beim ersten Lauf legt es an: Container-Registry, PostgreSQL 16, Container-Apps-Umgebung und die App.
# Danach baut es nur noch das Image und setzt die neue Version.
#
# Erwartet: RG, VERSION (Git-Commit), TESTZUGANG_PASSWORT.
set -euo pipefail

: "${RG:?}" "${VERSION:?}" "${TESTZUGANG_PASSWORT:?TESTZUGANG_PASSWORT fehlt: in GitHub als Secret anlegen (mindestens 16 Zeichen).}"
if [ "${#TESTZUGANG_PASSWORT}" -lt 16 ]; then echo "TESTZUGANG_PASSWORT muss mindestens 16 Zeichen haben." >&2; exit 1; fi

az config set extension.use_dynamic_install=yes_without_prompt core.only_show_errors=true -o none 2>/dev/null || true
ORT=$(az group show -n "$RG" --query location -o tsv)
# Weltweit eindeutige Namen, stabil je Abonnement.
KENNUNG=$(az account show --query id -o tsv | tr -d '-' | cut -c1-8)
ACR="upliftcrm${KENNUNG}"
DB="uplift-crm-db-${KENNUNG}"
UMGEBUNG="uplift-crm-umgebung"
APP="uplift-crm"
BILD="${ACR}.azurecr.io/uplift-crm:${VERSION}"
zufall() { openssl rand -hex 24; }

echo "::group::Container-Registry $ACR"
az acr show -n "$ACR" -g "$RG" -o none 2>/dev/null \
  || az acr create -n "$ACR" -g "$RG" -l "$ORT" --sku Basic --admin-enabled true -o none
ACR_BENUTZER=$(az acr credential show -n "$ACR" --query username -o tsv)
ACR_PASSWORT=$(az acr credential show -n "$ACR" --query "passwords[0].value" -o tsv)
echo "::add-mask::$ACR_PASSWORT"
echo "::endgroup::"

echo "::group::Image bauen und hochladen"
echo "$ACR_PASSWORT" | docker login "${ACR}.azurecr.io" -u "$ACR_BENUTZER" --password-stdin
docker build -t "$BILD" .
docker push -q "$BILD"
echo "::endgroup::"

NEU=0
az containerapp show -n "$APP" -g "$RG" -o none 2>/dev/null || NEU=1

if [ "$NEU" = 1 ]; then
  echo "::group::PostgreSQL $DB (erster Lauf, dauert einige Minuten)"
  DB_PASSWORT=$(zufall); APP_DB_PASSWORT=$(zufall)
  echo "::add-mask::$DB_PASSWORT"; echo "::add-mask::$APP_DB_PASSWORT"
  if az postgres flexible-server show -n "$DB" -g "$RG" -o none 2>/dev/null; then
    # Server gibt es schon (abgebrochener erster Lauf): neues Passwort setzen, das in der App gespeichert wird.
    az postgres flexible-server update -n "$DB" -g "$RG" --admin-password "$DB_PASSWORT" -o none
  else
    # Burstable B1ms: kleinste Größe, reicht für die Testphase. Zugriff nur aus Azure, nur verschlüsselt.
    az postgres flexible-server create -n "$DB" -g "$RG" -l "$ORT" \
      --version 16 --tier Burstable --sku-name Standard_B1ms --storage-size 32 \
      --admin-user crmowner --admin-password "$DB_PASSWORT" \
      --public-access 0.0.0.0 --backup-retention 7 --database-name crm --yes -o none
  fi
  DB_HOST=$(az postgres flexible-server show -n "$DB" -g "$RG" --query fullyQualifiedDomainName -o tsv)
  DB_URL="postgresql://crmowner:${DB_PASSWORT}@${DB_HOST}:5432/crm?sslmode=require"
  echo "::endgroup::"

  echo "::group::Container-Apps-Umgebung"
  az containerapp env show -n "$UMGEBUNG" -g "$RG" -o none 2>/dev/null \
    || az containerapp env create -n "$UMGEBUNG" -g "$RG" -l "$ORT" -o none
  echo "::endgroup::"

  echo "::group::App anlegen"
  az containerapp create -n "$APP" -g "$RG" --environment "$UMGEBUNG" \
    --image "$BILD" --registry-server "${ACR}.azurecr.io" \
    --registry-username "$ACR_BENUTZER" --registry-password "$ACR_PASSWORT" \
    --ingress external --target-port 3000 --min-replicas 0 --max-replicas 1 --cpu 0.5 --memory 1Gi \
    --secrets "db-admin=${DB_URL}" "app-db-passwort=${APP_DB_PASSWORT}" "testzugang=${TESTZUGANG_PASSWORT}" \
    --env-vars "DATABASE_URL_ADMIN=secretref:db-admin" "APP_DB_PASSWORD=secretref:app-db-passwort" \
               "TESTZUGANG_PASSWORT=secretref:testzugang" "AUTH_MODUS=dev" "BEISPIELDATEN=1" "NODE_ENV=production" \
    -o none
  echo "::endgroup::"
else
  echo "::group::Neue Version setzen"
  # Passwort aus GitHub übernehmen, falls es dort geändert wurde.
  az containerapp secret set -n "$APP" -g "$RG" --secrets "testzugang=${TESTZUGANG_PASSWORT}" -o none
  az containerapp update -n "$APP" -g "$RG" --image "$BILD" -o none
  echo "::endgroup::"
fi

ADRESSE="https://$(az containerapp show -n "$APP" -g "$RG" --query properties.configuration.ingress.fqdn -o tsv)"

echo "::group::Prüfen"
for _ in $(seq 1 40); do
  if curl -sf "$ADRESSE/api/gesundheit" >/dev/null; then break; fi
  sleep 6
done
curl -sf "$ADRESSE/api/gesundheit"
test "$(curl -s -o /dev/null -w '%{http_code}' "$ADRESSE/")" = 401
SEITE=$(curl -sf -u "test:${TESTZUGANG_PASSWORT}" "$ADRESSE/")
grep -q '<title>Uplift CRM</title>' <<<"$SEITE"
echo "::endgroup::"

echo "Uplift CRM läuft: $ADRESSE"
if [ -n "${GITHUB_STEP_SUMMARY:-}" ]; then
  printf '### Uplift CRM ausgerollt\n\nAdresse: %s\n\nVersion: %s\n' "$ADRESSE" "${VERSION:0:7}" >> "$GITHUB_STEP_SUMMARY"
fi
