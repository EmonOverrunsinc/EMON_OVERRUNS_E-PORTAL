#!/usr/bin/env bash
# EMON OVERRUNS office phones: one-time setup on the Ubuntu PC (22.04 or newer).
#   sudo bash install.sh
# The Ubuntu PC becomes the office telephone exchange (Asterisk). Each phone with the free Linphone app gets a number
# (101, 102 ...) and they call each other inside the office network, with no load and no outside line. Only the office
# network can reach it, on the call ports only: the standby portal on this PC stays closed to the office WiFi.
# Running it again is safe: the numbers and passwords stay. Afterwards everything is done with: sudo emon-phone
set -euo pipefail
HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
say() { printf '\n\033[1m%s\033[0m\n' "$*"; }
die() { printf '\n\033[1;31mSTOPPED: %s\033[0m\n' "$*"; exit 1; }
[ "$(id -u)" = 0 ] || exec sudo bash "$0" "$@"

say "1/3  Installing the telephone exchange (a few minutes)"
export DEBIAN_FRONTEND=noninteractive
# a new Asterisk starts with example settings: it is stopped at once, and starts again with our own (step 2)
new=0; command -v asterisk >/dev/null || new=1
apt-get update -qq || echo "Note: the package list could not be refreshed; trying with the one on this PC."
apt-get install -y -qq asterisk asterisk-core-sounds-en-gsm >/dev/null || die "Asterisk could not be installed. Check the internet, then run this again."
[ "$new" = 0 ] || systemctl stop asterisk || true
install -m 755 "$HERE/phone.sh" /usr/local/bin/emon-phone

say "2/3  The numbers and the settings"
emon-phone setup

say "3/3  Checking"
systemctl enable asterisk >/dev/null 2>&1 || true
emon-phone status
say "Finished. Type these in Linphone, one number on each phone:"
emon-phone cards
