#!/bin/sh
# One-time setup of a fresh Ubuntu server (24.04 or 22.04) for Two Cents.
# Run it as root from the app folder that deploy/push.sh copied over:
#
#   sh /opt/two-cents/deploy/setup.sh 203-0-113-5.sslip.io
#
# The argument is the address people will open: your domain, or the server's
# IP written with dashes plus .sslip.io, which points at that IP and needs no
# DNS setup. Caddy gets an HTTPS certificate for it.
#
# It installs Node 24 and Caddy, adds a "twocents" user that runs the app and
# the nodes, downloads fnn, installs two systemd services (two-cents-nodes and
# two-cents) and the Caddy site, and lets only SSH, HTTP and HTTPS through
# the firewall. On a machine with under 2 GB of memory it adds 1 GB of swap.
# Running it again is safe.
set -eu

SITE="${1:?usage: sh deploy/setup.sh <address, e.g. 203-0-113-5.sslip.io>}"
APP_DIR="$(cd "$(dirname "$0")/.." && pwd)"
RUN_AS=twocents
export DEBIAN_FRONTEND=noninteractive

apt-get update -q
apt-get install -y -q curl ca-certificates xz-utils gnupg rsync debian-keyring debian-archive-keyring apt-transport-https

# A 1 GB swap file on machines with under 2 GB of memory and no swap yet, as
# a cushion for the nodes and npm.
if [ -z "$(swapon --show --noheadings)" ] && [ "$(awk '/^MemTotal/ {print $2}' /proc/meminfo)" -lt 2000000 ]; then
  fallocate -l 1G /swapfile
  chmod 600 /swapfile
  mkswap /swapfile
  swapon /swapfile
  grep -q '^/swapfile ' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi

# Node 24 from nodejs.org, checked against the SHA-256 list it publishes.
if ! command -v node >/dev/null 2>&1 || [ "$(node -p 'process.versions.node.split(".")[0]')" -lt 24 ]; then
  case "$(uname -m)" in
    x86_64) ARCH=x64 ;;
    aarch64 | arm64) ARCH=arm64 ;;
    *) echo "No Node build for $(uname -m)"; exit 1 ;;
  esac
  BASE=https://nodejs.org/dist/latest-v24.x
  TMP="$(mktemp -d)"
  curl -fsSL "$BASE/SHASUMS256.txt" -o "$TMP/SHASUMS256.txt"
  FILE="$(grep -o "node-v[0-9.]*-linux-$ARCH.tar.xz" "$TMP/SHASUMS256.txt" | head -n 1)"
  curl -fsSL "$BASE/$FILE" -o "$TMP/$FILE"
  (cd "$TMP" && grep " $FILE\$" SHASUMS256.txt | sha256sum -c -)
  tar -xJf "$TMP/$FILE" -C /usr/local --strip-components=1 --no-same-owner
  rm -rf "$TMP"
fi
echo "node $(node --version)"

# Caddy, from its official apt repository.
if ! command -v caddy >/dev/null 2>&1; then
  curl -fsSL https://dl.cloudsmith.io/public/caddy/stable/gpg.key | gpg --dearmor --yes -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -fsSL https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt > /etc/apt/sources.list.d/caddy-stable.list
  apt-get update -q
  apt-get install -y -q caddy
fi

# The user everything runs as. Its home is outside the app folder, so a push
# never touches npm's cache.
id "$RUN_AS" >/dev/null 2>&1 || useradd --system --create-home --home-dir "/var/lib/$RUN_AS" --shell /usr/sbin/nologin "$RUN_AS"
chown -R "$RUN_AS:$RUN_AS" "$APP_DIR"

# Dependencies, and the Linux build of fnn (checked against its SHA-256)
# unless it's already here.
cd "$APP_DIR"
runuser -u "$RUN_AS" -- npm ci --omit=dev --no-audit --no-fund
[ -x .fiber/bin/fnn ] || runuser -u "$RUN_AS" -- sh scripts/get-fnn.sh

# The two services.
for unit in two-cents-nodes two-cents; do
  sed "s|@APP_DIR@|$APP_DIR|g" "deploy/$unit.service" > "/etc/systemd/system/$unit.service"
done
systemctl daemon-reload
systemctl enable two-cents-nodes two-cents

# The Caddy site.
sed "s|@SITE@|$SITE|g" deploy/Caddyfile > /etc/caddy/Caddyfile
systemctl restart caddy

# Firewall: SSH, HTTP and HTTPS only. The Fiber nodes' RPC listens on
# 127.0.0.1 and the app on 127.0.0.1, so neither is reachable from outside.
if command -v ufw >/dev/null 2>&1; then
  { ufw allow OpenSSH && ufw allow 80/tcp && ufw allow 443/tcp && ufw --force enable; } ||
    echo "Couldn't turn on the firewall (ufw). Allow only ports 22, 80 and 443 in your provider's firewall instead."
fi

if [ -f .fiber/nodes/payer/password ]; then
  systemctl restart two-cents-nodes two-cents
  echo "Running at https://$SITE (check with: systemctl status two-cents-nodes two-cents)"
else
  echo "Set up, but there are no Fiber nodes here yet. Either move yours: sh deploy/push.sh <server> --move-nodes"
  echo "or make new ones: cd $APP_DIR && runuser -u $RUN_AS -- npm run fiber:setup"
fi
