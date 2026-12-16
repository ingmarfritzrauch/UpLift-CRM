#!/usr/bin/env bash
# Richtet einen frischen Ubuntu-Server (z. B. IONOS VPS) für Uplift CRM ein. Als root ausführen:
#   curl -fsSL https://raw.githubusercontent.com/ingmarfritzrauch/UpLift-CRM/main/deploy/ionos/einrichten.sh | bash
# Mit eigener Adresse (vorher A-Record auf die Server-IP setzen):
#   curl -fsSL …/einrichten.sh | DOMAIN=crm.example.de bash
#
# Darf mehrfach laufen: vorhandene Passwörter, Daten und der Ausroll-Schlüssel bleiben erhalten.
# NEUER_SCHLUESSEL=1 erzeugt einen neuen Ausroll-Schlüssel (der alte gilt dann nicht mehr).
set -euo pipefail

QUELLE="${QUELLE:-https://raw.githubusercontent.com/ingmarfritzrauch/UpLift-CRM/main/deploy/ionos}"
ZIEL=/opt/uplift-crm
BENUTZER=uplift

[ "$(id -u)" = 0 ] || { echo "Bitte als root ausführen." >&2; exit 1; }
command -v apt-get >/dev/null || { echo "Dieses Skript ist für Ubuntu oder Debian gedacht." >&2; exit 1; }

if command -v ip >/dev/null; then
  IP=$(ip -4 route get 1.1.1.1 | awk '{for (i = 1; i < NF; i++) if ($i == "src") print $(i + 1)}')
else
  IP=$(hostname -I | awk '{print $1}')
fi
DOMAIN="${DOMAIN:-}"
if [ -z "$DOMAIN" ] && [ -f "$ZIEL/.env" ]; then DOMAIN=$(sed -n 's/^DOMAIN=//p' "$ZIEL/.env"); fi
# Ohne eigene Adresse: <ip>.sslip.io zeigt automatisch auf diesen Server und bekommt ein echtes Zertifikat.
[ -n "$DOMAIN" ] || DOMAIN="${IP//./-}.sslip.io"

echo "1/6 Docker und Updates …"
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
if ! command -v docker >/dev/null || ! docker compose version >/dev/null 2>&1; then
  apt-get install -y -qq docker.io docker-compose-v2 >/dev/null || { curl -fsSL https://get.docker.com | sh; }
fi
apt-get install -y -qq unattended-upgrades ufw openssl >/dev/null
systemctl enable --now docker >/dev/null

echo "2/6 Firewall: nur SSH, HTTP und HTTPS …"
ufw allow OpenSSH >/dev/null
ufw allow 80/tcp >/dev/null
ufw allow 443/tcp >/dev/null
ufw --force enable >/dev/null

echo "3/6 Benutzer $BENUTZER und Verzeichnis $ZIEL …"
id "$BENUTZER" >/dev/null 2>&1 || useradd -m -s /bin/sh "$BENUTZER"
usermod -aG docker "$BENUTZER"
mkdir -p "$ZIEL/sicherungen"
for datei in docker-compose.yml Caddyfile ausrollen.sh; do
  curl -fsSL "$QUELLE/$datei" -o "$ZIEL/$datei"
done
chmod 755 "$ZIEL/ausrollen.sh"

echo "4/6 Zugangsdaten …"
zufall() { openssl rand -hex 24; }
NEUES_TESTPASSWORT=""
if [ ! -f "$ZIEL/.env" ]; then
  NEUES_TESTPASSWORT=$(openssl rand -base64 18 | tr -d '/+=' | cut -c1-20)
  cat > "$ZIEL/.env" <<ENV
# Zugangsdaten für Uplift CRM – nicht weitergeben.
DOMAIN=$DOMAIN
DB_PASSWORT=$(zufall)
APP_DB_PASSWORT=$(zufall)
# Testphase: Testbenutzer wählbar, geschützt durch das Testzugang-Passwort, mit erfundenen Beispieldaten.
AUTH_MODUS=dev
TESTZUGANG_PASSWORT=$NEUES_TESTPASSWORT
BEISPIELDATEN=1
ENV
else
  sed -i "s/^DOMAIN=.*/DOMAIN=$DOMAIN/" "$ZIEL/.env"
fi
chown -R "$BENUTZER:$BENUTZER" "$ZIEL"
chown root:root "$ZIEL/ausrollen.sh"   # der Ausroll-Schlüssel darf sein eigenes Skript nicht ändern
chmod 600 "$ZIEL/.env"

echo "5/6 Ausroll-Schlüssel für GitHub …"
SSH_DIR="/home/$BENUTZER/.ssh"
mkdir -p "$SSH_DIR"
PRIVAT=""
if [ ! -s "$SSH_DIR/authorized_keys" ] || [ "${NEUER_SCHLUESSEL:-0}" = 1 ]; then
  TMP=$(mktemp -d)
  ssh-keygen -q -t ed25519 -N "" -C "github-ausrollen" -f "$TMP/schluessel"
  # Der Schlüssel darf nur ausrollen: kein Terminal, keine Weiterleitung, nur dieses eine Skript.
  echo "command=\"$ZIEL/ausrollen.sh\",no-port-forwarding,no-X11-forwarding,no-agent-forwarding,no-pty $(cat "$TMP/schluessel.pub")" > "$SSH_DIR/authorized_keys"
  PRIVAT=$(cat "$TMP/schluessel")
  rm -rf "$TMP"
fi
chown -R "$BENUTZER:$BENUTZER" "$SSH_DIR"
chmod 700 "$SSH_DIR"
chmod 600 "$SSH_DIR/authorized_keys"

echo "6/6 Datenbank starten …"
cd "$ZIEL"
runuser -u "$BENUTZER" -- docker compose up -d db sicherung >/dev/null
if docker image inspect uplift-crm:aktuell >/dev/null 2>&1; then
  runuser -u "$BENUTZER" -- docker compose up -d >/dev/null
fi

HOSTKEY="$IP $(cut -d' ' -f1,2 /etc/ssh/ssh_host_ed25519_key.pub)"
cat <<FERTIG

============================================================
Server ist eingerichtet. Adresse: https://$DOMAIN

In GitHub eintragen (Settings → Secrets and variables → Actions):

Reiter "Variables":
  IONOS_HOST          = $IP
  IONOS_SSH_HOSTKEY   = $HOSTKEY
FERTIG
if [ -n "$PRIVAT" ]; then
  cat <<FERTIG

Reiter "Secrets":
  IONOS_SSH_KEY       = der komplette Block unten, mit den Zeilen BEGIN und END:

$PRIVAT
FERTIG
else
  echo
  echo "Secret IONOS_SSH_KEY: unverändert (neu erzeugen mit NEUER_SCHLUESSEL=1)."
fi
if [ -n "$NEUES_TESTPASSWORT" ]; then
  cat <<FERTIG

Testzugang-Passwort für den Browser (Benutzername beliebig) – bitte notieren:
  $NEUES_TESTPASSWORT
FERTIG
else
  echo
  echo "Testzugang-Passwort: unverändert, steht in $ZIEL/.env."
fi
echo "============================================================"
