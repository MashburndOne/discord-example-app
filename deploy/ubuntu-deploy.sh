#!/bin/bash
set -euo pipefail

if [[ "${EUID}" -ne 0 ]]; then
  echo "Run this script with sudo."
  exit 1
fi

apt-get update
apt-get install -y curl ca-certificates git caddy

if ! command -v node >/dev/null 2>&1; then
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
  apt-get install -y nodejs
fi

SOURCE_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
INSTALL_DIR="/opt/mashburn-discord-bot"

getent group mashburn-bot >/dev/null || useradd --system --home "$INSTALL_DIR" --shell /usr/sbin/nologin mashburn-bot
mkdir -p "$INSTALL_DIR"

tar \
  --exclude='./node_modules' \
  --exclude='./.env' \
  --exclude='./.env.*' \
  -C "$SOURCE_DIR" \
  -cf - . | tar -C "$INSTALL_DIR" -xf -

cd "$INSTALL_DIR"
npm ci
node --check app.js

if [[ ! -f "$INSTALL_DIR/.env" ]]; then
  echo "Create $INSTALL_DIR/.env from .env.sample before starting the service."
  exit 2
fi

install -m 0644 "$SOURCE_DIR/deploy/discord-bot.service" /etc/systemd/system/discord-bot.service
install -m 0644 "$SOURCE_DIR/deploy/Caddyfile" /etc/caddy/Caddyfile
chown -R mashburn-bot:mashburn-bot "$INSTALL_DIR"
chmod 0600 "$INSTALL_DIR/.env"

systemctl daemon-reload
systemctl enable --now caddy
systemctl enable --now discord-bot

echo "Bot service installed. Verify https://bot.mashburnitai.com/health"
