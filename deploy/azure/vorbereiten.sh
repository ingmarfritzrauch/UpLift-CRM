#!/usr/bin/env bash
# Einmalig in der Azure Cloud Shell (Bash) ausführen – mit einem Konto, das Besitzer des Abonnements ist:
#   curl -fsSL https://raw.githubusercontent.com/ingmarfritzrauch/UpLift-CRM/main/deploy/azure/vorbereiten.sh | bash
#
# Legt die Ressourcengruppe an und erlaubt GitHub Actions (nur Branch main dieses Repositorys),
# darin zu arbeiten – ohne gespeichertes Passwort (OpenID Connect). Am Ende stehen drei Werte,
# die in GitHub als Variablen eingetragen werden.
set -euo pipefail

REPO="${REPO:-ingmarfritzrauch/UpLift-CRM}"
RG="${RG:-uplift-crm}"
ORT="${ORT:-germanywestcentral}"   # Frankfurt; alternativ italynorth (Mailand)

echo "Abonnement: $(az account show --query name -o tsv)"

echo "1/4 Dienste im Abonnement freischalten (dauert ein paar Minuten) …"
for p in Microsoft.App Microsoft.OperationalInsights Microsoft.DBforPostgreSQL Microsoft.ContainerRegistry; do
  az provider register -n "$p" --wait -o none
done

echo "2/4 Ressourcengruppe $RG in $ORT …"
az group create -n "$RG" -l "$ORT" -o none
SCOPE=$(az group show -n "$RG" --query id -o tsv)

echo "3/4 Zugang für GitHub Actions …"
APP=$(az ad app list --display-name uplift-crm-github --query "[0].appId" -o tsv)
if [ -z "$APP" ]; then
  APP=$(az ad app create --display-name uplift-crm-github --query appId -o tsv)
fi
az ad sp show --id "$APP" -o none 2>/dev/null || az ad sp create --id "$APP" -o none
VORHANDEN=$(az ad app federated-credential list --id "$APP" --query "[?name=='github-main'].name" -o tsv)
if [ -z "$VORHANDEN" ]; then
  az ad app federated-credential create --id "$APP" -o none --parameters "{
    \"name\": \"github-main\",
    \"issuer\": \"https://token.actions.githubusercontent.com\",
    \"subject\": \"repo:${REPO}:ref:refs/heads/main\",
    \"audiences\": [\"api://AzureADTokenExchange\"]
  }"
fi

echo "4/4 Rechte nur auf der Ressourcengruppe $RG …"
RECHT=0
for _ in 1 2 3 4 5 6 7 8 9 10 11 12; do
  if az role assignment create --assignee "$APP" --role Contributor --scope "$SCOPE" -o none 2>/dev/null; then RECHT=1; break; fi
  sleep 10   # das neue Dienstkonto ist manchmal erst nach einigen Sekunden sichtbar
done
if [ "$RECHT" != 1 ]; then
  echo "Die Rechtevergabe hat nicht geklappt. Bist du Besitzer des Abonnements? Skript einfach noch einmal ausführen." >&2
  exit 1
fi

echo
echo "Fertig. Diese drei Werte in GitHub eintragen (Settings → Secrets and variables → Actions → Variables):"
echo
echo "  AZURE_CLIENT_ID       = $APP"
echo "  AZURE_TENANT_ID       = $(az account show --query tenantId -o tsv)"
echo "  AZURE_SUBSCRIPTION_ID = $(az account show --query id -o tsv)"
echo
