#!/usr/bin/env bash
# EMON OVERRUNS office phones: sudo emon-phone <command> (made by tools/phone-system/install.sh)
# The numbers are in /etc/emon-phone/phones.txt (NUMBER|NAME|PASSWORD, only root reads it). Every change writes the
# settings of Asterisk again from that list.
set -euo pipefail
DIR=/etc/emon-phone; LIST=$DIR/phones.txt; NETS=$DIR/networks.txt; AST=/etc/asterisk
SIP=5060; RTP1=10000; RTP2=10100; ECHO=600
MARK="; EMON OVERRUNS office phones: written by emon-phone, changes made here are lost"
die() { printf '\033[1;31m%s\033[0m\n' "$*" >&2; exit 1; }
[ "$(id -u)" = 0 ] || exec sudo "$0" "$@"

card_of() { ip -4 route show default | awk '{for (i=1;i<NF;i++) if ($i=="dev") {print $(i+1); exit}}'; }
my_ip() { local d; d=$(card_of); [ -z "$d" ] || ip -4 -o addr show dev "$d" scope global | awk '{split($4,a,"/"); print a[1]; exit}'; }
my_net() { local d; d=$(card_of); [ -z "$d" ] || ip -4 route show dev "$d" scope link | awk '$1 ~ "/" && $1 !~ /^169\.254/ {print $1; exit}'; }
private_net() { [[ "$1" =~ ^(10\.|192\.168\.|172\.(1[6-9]|2[0-9]|3[01])\.)[0-9.]+/([89]|[12][0-9]|3[0-2])$ ]] && python3 -c 'import ipaddress,sys; ipaddress.ip_network(sys.argv[1])' "$1" 2>/dev/null; }
new_pass() { local p; p=$(LC_ALL=C tr -dc 'abcdefghjkmnpqrstuvwxyz23456789' < <(head -c 4096 /dev/urandom)); echo "${p:0:14}"; }
number_ok() { [[ "$1" =~ ^[1-9][0-9]{2}$ ]] && [ "$1" != "$ECHO" ] || die "The number must have 3 digits, for example 104 (not $ECHO: that is the sound test)."; }
clean_name() { local n; n=$(printf '%s' "$*" | LC_ALL=C tr 'a-z' 'A-Z' | LC_ALL=C tr -cd 'A-Z0-9 .-' | sed 's/  */ /g; s/^ //; s/ $//'); [ -n "$n" ] || die "Type the name of the phone, for example: sudo emon-phone add 104 STORE"; echo "${n:0:40}"; }
has() { grep -q "^$1|" "$LIST"; }
need() { has "$1" || die "There is no phone $1. See: sudo emon-phone list"; }
put() { local t; t=$(mktemp "$DIR/.new.XXXXXX"); cat > "$t"; chmod 600 "$t"; mv "$t" "$1"; }
running() { timeout 5 asterisk -rx "core waitfullybooted" 2>/dev/null | grep -q "fully booted"; } # without internet it needs about 10 seconds to start
others() { [ ! -s "$NETS" ] || grep -v '^$' "$NETS"; }

write() { # write <file>: from standard input; a file that is not ours is kept once as <file>.before-emon
  local f=$AST/$1
  if [ -f "$f" ] && ! head -n1 "$f" | grep -qF "$MARK" && [ ! -f "$f.before-emon" ]; then cp -p "$f" "$f.before-emon"; fi
  { echo "$MARK"; cat; } > "$f.new"
  chown root:asterisk "$f.new"; chmod 640 "$f.new"; mv "$f.new" "$f"
}

apply() {
  local net n name pass; net=$(my_net)
  [ -n "$net" ] || die "This PC is not connected to the office network. Connect it, then run: sudo emon-phone refresh"
  private_net "$net" || die "The network of this PC ($net) is not a private office network. For safety nothing was changed."
  { echo "[transport-udp]"; echo "type=transport"; echo "protocol=udp"; echo "bind=0.0.0.0:$SIP"
    echo; echo "; only the office network (and the networks added with emon-phone allow)"
    echo "[office-only]"; echo "type=acl"; echo "deny=0.0.0.0/0.0.0.0"
    { echo "$net"; others; } | sort -u | sed 's/^/permit=/'
    while IFS='|' read -r n name pass; do [ -n "$n" ] || continue
      printf '\n[%s]\ntype=endpoint\ncontext=staff\ndisallow=all\nallow=ulaw,alaw\nauth=%s\naors=%s\ncallerid="%s" <%s>\ndirect_media=no\nrtp_symmetric=yes\nforce_rport=yes\nrewrite_contact=yes\nallow_transfer=no\n' "$n" "$n" "$n" "$name" "$n"
      printf '[%s]\ntype=auth\nauth_type=userpass\nusername=%s\npassword=%s\n[%s]\ntype=aor\nmax_contacts=1\nremove_existing=yes\nqualify_frequency=60\n' "$n" "$n" "$pass" "$n"
    done < "$LIST"
  } | write pjsip.conf
  { echo "[general]"; echo "static=yes"; echo "writeprotect=yes"; echo; echo "[staff]"
    while IFS='|' read -r n name pass; do [ -n "$n" ] || continue
      printf 'exten => %s,1,Dial(PJSIP/%s,45)\n same => n,Playback(vm-nobodyavail)\n same => n,Hangup()\n' "$n" "$n"
    done < "$LIST"
    printf 'exten => %s,1,Answer()\n same => n,Playback(demo-echotest)\n same => n,Echo()\n same => n,Hangup()\n' "$ECHO"
    printf 'exten => _X.,1,Answer()\n same => n,Playback(ss-noservice)\n same => n,Hangup()\n'
  } | write extensions.conf
  printf '[general]\nrtpstart=%s\nrtpend=%s\n' "$RTP1" "$RTP2" | write rtp.conf
  # the other telephone systems and doors of Asterisk stay off
  { echo "[modules]"; echo "autoload=yes"; for m in chan_iax2 chan_sip chan_skinny chan_unistim chan_mgcp chan_ooh323 pbx_dundi pbx_ael pbx_lua res_phoneprov res_pjsip_phoneprov_provider app_voicemail app_voicemail_imap app_voicemail_odbc res_ari res_ari_applications res_ari_asterisk res_ari_bridges res_ari_channels res_ari_device_states res_ari_endpoints res_ari_events res_ari_model res_ari_playbacks res_ari_recordings res_ari_sounds res_geolocation res_pjsip_geolocation res_smdi res_adsi app_adsiprog cdr_sqlite3_custom cel_sqlite3_custom res_hep res_hep_pjsip res_hep_rtcp res_snmp cdr_radius cel_radius res_config_ldap res_config_pgsql cdr_pgsql cel_pgsql cdr_tds cel_tds; do echo "noload=$m.so"; done; } | write modules.conf
  printf '[general]\nenabled=no\n' | write manager.conf
  printf '[general]\nenabled=no\n' | write http.conf
  if [ "${1:-}" = restart ] || ! running; then
    systemctl restart asterisk
    for _ in $(seq 40); do running && break; sleep 1; done
    running || die "The telephone exchange did not start. Send a picture of: sudo journalctl -u asterisk -n 40"
  else asterisk -rx "core reload" >/dev/null; fi
  echo "$net" > "$DIR/last-network"
  firewall "$net"
}

# the firewall (switched on by the standby server's setup): only our own rules are changed
firewall() {
  command -v ufw >/dev/null && ufw status | grep -q "^Status: active" || return 0
  local x
  while x=$(ufw status numbered | grep 'EMON office phones' | tail -n1 | sed -n 's/^\[ *\([0-9]*\)\].*/\1/p'); [ -n "$x" ]; do ufw --force delete "$x" >/dev/null; done
  for x in $({ echo "$1"; others; } | sort -u); do
    ufw allow from "$x" to any port "$SIP" proto udp comment 'EMON office phones' >/dev/null
    ufw allow from "$x" to any port "$RTP1:$RTP2" proto udp comment 'EMON office phones' >/dev/null
  done
}

show_card() {
  local n name pass; IFS='|' read -r n name pass < <(grep "^$1|" "$LIST")
  printf '\n  %s\n    Username      %s\n    Password      %s\n    Domain        %s\n    Display name  %s\n    Transport     UDP\n' "$name" "$n" "$pass" "$(my_ip)" "$name"
}
online() { asterisk -rx "pjsip show contacts" 2>/dev/null | grep -Eq "Contact: +$1/.* (Avail|NonQual)"; }

cmd=${1:-help}; shift || true
[ -f "$LIST" ] || [ "$cmd" = setup ] || [ "$cmd" = help ] || die "The phones are not set up yet: run tools/phone-system/install.sh"
case $cmd in
  setup)
    mkdir -p "$DIR"; chmod 700 "$DIR"
    if [ ! -s "$LIST" ]; then
      printf '101|EMON HASAN|%s\n102|OFFICE|%s\n103|WAREHOUSE|%s\n' "$(new_pass)" "$(new_pass)" "$(new_pass)" | put "$LIST"
    fi
    apply restart ;;
  add) number_ok "${1:-}"; has "$1" && die "$1 is already used. See: sudo emon-phone list"
    n=$1; shift; name=$(clean_name "$@")
    { cat "$LIST"; echo "$n|$name|$(new_pass)"; } | sort -t'|' -k1,1n | put "$LIST"; apply; show_card "$n" ;;
  rename) need "${1:-}"; n=$1; shift; name=$(clean_name "$@"); awk -F'|' -v OFS='|' -v n="$n" -v v="$name" '$1==n{$2=v}1' "$LIST" | put "$LIST"; apply; echo "$n is now $name." ;;
  remove) need "${1:-}"; { grep -v "^$1|" "$LIST" || true; } | put "$LIST"; apply; echo "Phone $1 is removed and cannot call any more." ;;
  password) need "${1:-}"; awk -F'|' -v OFS='|' -v n="$1" -v v="$(new_pass)" '$1==n{$3=v}1' "$LIST" | put "$LIST"; apply; echo "The old password of $1 stopped. The new one:"; show_card "$1" ;;
  card) need "${1:-}"; show_card "$1" ;;
  cards) cut -d'|' -f1 "$LIST" | while read -r n; do [ -z "$n" ] || show_card "$n"; done; echo ;;
  allow) private_net "${1:-}" || die "Type a private network, for example: sudo emon-phone allow 10.8.0.0/24"
    { others; echo "$1"; } | sort -u | put "$NETS"; apply; echo "Phones of $1 can connect too." ;;
  refresh) apply restart; echo "The settings are written again for the network $(my_net). Address of this PC: $(my_ip)" ;;
  list|status)
    running && echo "Telephone exchange: OK" || echo "Telephone exchange: NOT RUNNING. Run: sudo emon-phone refresh"
    echo "Address of this PC (Domain in Linphone): $(my_ip)"
    [ "$(my_net)" = "$(cat "$DIR/last-network" 2>/dev/null)" ] || echo "THE NETWORK OF THIS PC CHANGED. Run: sudo emon-phone refresh"
    ip -4 -o addr show dev "$(card_of)" | grep -q dynamic && echo "Keep this address the same: reserve it for this PC in the router."
    while IFS='|' read -r n name _; do [ -n "$n" ] || continue; printf '  %s  %-24s %s\n' "$n" "$name" "$(online "$n" && echo 'connected' || echo 'not connected')"; done < "$LIST" ;;
  *) cat <<'H'
sudo emon-phone status                which phones are connected
sudo emon-phone cards                 what to type in Linphone, for every phone
sudo emon-phone card 101              the same for one phone
sudo emon-phone add 104 STORE         a new phone
sudo emon-phone rename 102 OFFICE 2   another name
sudo emon-phone password 102          a new password (a phone was lost)
sudo emon-phone remove 104            the phone cannot call any more
sudo emon-phone allow 10.8.0.0/24     another private network (the store VPN)
sudo emon-phone refresh               after the network of the PC changed
Dial 600 on any phone to hear yourself (sound test).
H
  ;;
esac
