#!/usr/bin/env bash
# EMON OVERRUNS standby server ("number 2 server"): one-time setup on an Ubuntu PC (22.04 or newer, 64-bit).
#   sudo bash install.sh
# It installs Docker, a complete Supabase (the same database system the live portal uses) and the portal pages into
# /opt/emon-standby, asks for the live server's database address and key, copies everything once, and sets a copy
# to run every night at 10:30 PM (Manila time). Running it again is safe: it keeps what is already set up.
set -euo pipefail

BASE=/opt/emon-standby
SB=$BASE/supabase
SUPABASE_REF=self-hosted/v0.8.6   # the Supabase release this was tested with
HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)

say() { printf '\n\033[1m%s\033[0m\n' "$*"; }
die() { printf '\n\033[1;31mSTOPPED: %s\033[0m\n' "$*"; exit 1; }

[ "$(id -u)" = 0 ] || exec sudo bash "$0" "$@"
grep -qi ubuntu /etc/os-release || echo "Note: this was made for Ubuntu; other Linux may need changes."

say "1/7  Checking this PC"
mem=$(awk '/MemTotal/{print int($2/1024/1024+0.5)}' /proc/meminfo)
free=$(df -BG --output=avail / | tail -n1 | tr -dc 0-9)
echo "Memory: ${mem} GB, free disk: ${free} GB"
[ "$mem" -ge 4 ] || echo "WARNING: less than 4 GB memory; the standby may be slow."
[ "$free" -ge 20 ] || die "at least 20 GB of free disk space is needed"

say "2/7  Installing Docker and tools (a few minutes)"
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y -qq git openssl curl ca-certificates >/dev/null
if ! docker compose version >/dev/null 2>&1; then
  apt-get install -y -qq docker.io docker-compose-v2 >/dev/null || die "could not install Docker"
fi
systemctl enable --now docker >/dev/null 2>&1 || true
cv=$(docker compose version --short | sed 's/^v//')
if [ "$(printf '%s\n2.24.4\n' "$cv" | sort -V | head -n1)" != 2.24.4 ]; then
  die "Docker Compose $cv is too old (2.24.4 or newer needed). Install Docker from docs.docker.com/engine/install/ubuntu, then run this again."
fi
docker --version

say "3/7  Setting up Supabase in $SB"
mkdir -p "$BASE"/{bin,backups,files,logs}
chmod 700 "$BASE"
if [ ! -f "$SB/docker-compose.yml" ]; then
  tmp=$(mktemp -d)
  git clone -q --depth 1 --branch "$SUPABASE_REF" --filter=blob:none --sparse https://github.com/supabase/supabase "$tmp/src"
  git -C "$tmp/src" sparse-checkout set docker
  mkdir -p "$SB"; cp -a "$tmp/src/docker/." "$SB/"; rm -rf "$tmp"
  echo "$SUPABASE_REF" > "$SB/.supabase-version"
fi
if [ ! -f "$SB/.env" ]; then
  cp "$SB/.env.example" "$SB/.env"
  (cd "$SB" && sh utils/generate-keys.sh --update-env >/dev/null)
  rm -f "$SB/.env.old"
  setv() { if grep -q "^$1=" "$SB/.env"; then sed -i "s|^$1=.*|$1=$2|" "$SB/.env"; else echo "$1=$2" >> "$SB/.env"; fi; }
  setv COMPOSE_FILE docker-compose.yml:docker-compose.emon.yml
  setv API_GW_HTTP_PORT 127.0.0.1:8000          # database screens: this PC only
  setv SUPABASE_PUBLIC_URL http://localhost:8080
  setv API_EXTERNAL_URL http://localhost:8080/auth/v1
  setv SITE_URL http://localhost:8080
  setv POOLER_TENANT_ID emon-standby
  setv STUDIO_DEFAULT_ORGANIZATION "EMON OVERRUNS"
  setv STUDIO_DEFAULT_PROJECT "E-Portal standby"
  setv ENABLE_EMAIL_AUTOCONFIRM true            # no email is sent from the standby
fi
chmod 600 "$SB/.env"
cp "$HERE/docker-compose.emon.yml" "$HERE/emon-portal.conf" "$SB/"
install -m 755 "$HERE/standby.sh" "$BASE/bin/standby.sh"
install -m 644 "$HERE/mirror-files.mjs" "$BASE/bin/mirror-files.mjs"
ln -sf "$BASE/bin/standby.sh" /usr/local/bin/emon-standby

say "4/7  The live server's details"
if [ ! -s "$BASE/settings.txt" ] || ! grep -q '^CLOUD_DB_URL=postgres' "$BASE/settings.txt"; then
  cp "$HERE/settings.example.txt" "$BASE/settings.txt"; chmod 600 "$BASE/settings.txt"
  echo "Supabase > your project > Connect (top of the page) > Session pooler > copy the URI."
  echo "Put your database password in it where it says [YOUR-PASSWORD]."
  read -rp "Paste the URI here: " url < /dev/tty
  case "$url" in postgres://*|postgresql://*) ;; *) die "that does not look like a database URI (it starts with postgresql://)";; esac
  echo
  echo "Supabase > Project Settings > API Keys > Secret keys > copy the key (sb_secret_...)."
  read -rsp "Paste the key here (it stays hidden): " key < /dev/tty; echo
  esc() { printf '%s' "$1" | sed 's/[&|\\]/\\&/g'; }
  sed -i "s|^CLOUD_DB_URL=.*|CLOUD_DB_URL=$(esc "$url")|; s|^CLOUD_SERVICE_KEY=.*|CLOUD_SERVICE_KEY=$(esc "$key")|" "$BASE/settings.txt"
else
  echo "Already set in $BASE/settings.txt"
fi

say "5/7  Downloading the portal pages and starting the standby (the first time takes 5-15 minutes)"
emon-standby update-portal
(cd "$SB" && docker compose pull -q)
docker pull -q node:22-alpine >/dev/null
docker pull -q "$(sed -n 's/^TUNNEL_IMAGE=//p' "$BASE/bin/standby.sh")" >/dev/null || true
emon-standby start

say "6/7  Nightly copy at 10:30 PM (Manila time)"
cat > /etc/systemd/system/emon-standby-copy.service <<'EOF'
[Unit]
Description=EMON OVERRUNS standby: copy the live portal to this PC
After=network-online.target docker.service
Wants=network-online.target

[Service]
Type=oneshot
ExecStart=/usr/local/bin/emon-standby copy
TimeoutStartSec=3h
EOF
cat > /etc/systemd/system/emon-standby-copy.timer <<'EOF'
[Unit]
Description=EMON OVERRUNS standby: nightly copy

[Timer]
OnCalendar=*-*-* 22:30:00 Asia/Manila
Persistent=true
RandomizedDelaySec=5m

[Install]
WantedBy=timers.target
EOF
systemctl daemon-reload
systemctl enable --now emon-standby-copy.timer >/dev/null

say "7/7  First copy of the live portal (can take a while if there are many photos)"
if emon-standby copy; then ok=1; else ok=0; fi

dash=$(sed -n 's/^DASHBOARD_PASSWORD=//p' "$SB/.env")
say "Finished."
emon-standby status || true
cat <<EOF

  Standby portal on this PC : http://localhost:8080   (sign in as usual)
  Database screens          : http://localhost:8000   user: supabase   password: $dash
  Write that password down. Your settings are in $BASE/settings.txt (keep private).

  Every night at 10:30 PM this PC copies the live portal by itself. Leave it switched on (or it copies at the next start).
  Check it any time with:      emon-standby status
EOF
[ "$ok" = 1 ] || printf '\n\033[1;31mThe first copy had a problem: see above, fix it, then run: sudo emon-standby copy\033[0m\n'
