#!/usr/bin/env bash
# EMON OVERRUNS BMS: a daily copy of this server PC's own records (database, logins, uploaded files) to the backup disk.
# This is the other direction from "emon-standby copy" (live server -> this PC): it only READS the BMS, and only writes
# inside <disk>/EMON-BMS-BACKUP. Anything else on the disk is left alone.
#   sudo bash bms-backup.sh install     set it up (every day at 10 PM Manila) and make the first copy now
#   sudo emon-bms-backup status         when was the last good copy, how many are kept, room left
#   sudo emon-bms-backup now            make a copy now
# A copy is first made in a folder named .unfinished-*; it only gets its date as name after it was read back completely.
# So a power cut halfway never leaves something that looks like a good copy. If the disk is not connected, nothing is
# written (a folder of the same name on the internal disk would fill it) and it is tried again every 30 minutes.
set -uo pipefail
umask 077
BASE=${EMON_STANDBY_DIR:-/opt/emon-standby}
DISK=${EMON_BACKUP_DISK:-/srv/backup}
KEEP=${EMON_BACKUP_KEEP:-60}
DEST=$DISK/EMON-BMS-BACKUP
STATE=$BASE/bms-backup-last.txt
FILES=$BASE/supabase/volumes/storage
BIN=/usr/local/bin/emon-bms-backup
NAME='20[0-9][0-9]-[0-1][0-9]-[0-3][0-9]_[0-2][0-9][0-5][0-9][0-5][0-9]'

now() { TZ=Asia/Manila date '+%Y-%m-%d %H:%M'; }
say() { printf '%s  %s\n' "$(now)" "$*"; }
die() {
  [ -n "${part:-}" ] && rm -rf "$part"
  echo "FAILED $(now): $*" > "$STATE" 2>/dev/null
  printf '\nBACKUP FAILED: %s\nThe BMS itself was not changed. Send this message to Claude.\n' "$*"; exit 1
}
copies() { find "$DEST" -mindepth 1 -maxdepth 1 -type d -name "$NAME" 2>/dev/null | sort; }
# the disk must really be connected, and be another disk than the one the BMS is on
disk_ok() {
  mountpoint -q "$DISK" || mount "$DISK" 2>/dev/null
  mountpoint -q "$DISK" && [ "$(stat -c %d "$DISK")" != "$(stat -c %d "$BASE")" ]
}

backup() {
  disk_ok || die "the backup disk is not connected at $DISK"
  mkdir -p "$DEST" || die "the backup disk cannot be written to"
  chmod 700 "$DEST" 2>/dev/null
  exec 8>"$BASE/bms-backup.lock"; flock -n 8 || { say "A backup is running already."; exit 0; }
  exec 9>"$BASE/copy.lock"; flock -w 900 9 || die "another copy is busy; try again later"
  find "$DEST" -mindepth 1 -maxdepth 1 -type d -name '.unfinished-*' -exec rm -rf {} +   # left by a power cut

  local ready=no
  for _ in $(seq 1 60); do docker exec supabase-db pg_isready -q -U postgres -h localhost 2>/dev/null && { ready=yes; break; }; sleep 3; done
  [ "$ready" = yes ] || die "the database is not running (sudo emon-standby start)"
  [ -d "$FILES" ] || die "the folder of the uploaded files was not found ($FILES)"

  local last need free stamp
  last=$(copies | tail -n1)
  need=$(( $(du -sk "$FILES" | cut -f1) + 1048576 ))
  [ -n "$last" ] && need=$(( need + $(du -sk "$last" | cut -f1) ))
  free=$(df -Pk "$DISK" | awk 'NR==2{print $4}')
  [ "$free" -gt "$need" ] || die "not enough room on the backup disk ($((free / 1048576)) GB free)"

  stamp=$(TZ=Asia/Manila date +%Y-%m-%d_%H%M%S); part=$DEST/.unfinished-$stamp
  mkdir "$part" || die "the backup disk cannot be written to"
  say "1/3  Copying the database..."
  docker exec supabase-db pg_dump -U supabase_admin -d postgres --format=custom > "$part/everything.dump" 2>"$part/messages.txt" \
    || die "database: $(tail -n1 "$part/messages.txt")"
  # after the database, so every file the database knows about is in it (tar's 1 = a file changed meanwhile: fine)
  say "2/3  Copying the uploaded files..."
  tar --xattrs --xattrs-include='user.*' -C "${FILES%/*}" -cf "$part/files.tar" "${FILES##*/}" 2>>"$part/messages.txt"
  [ $? -le 1 ] || die "uploaded files: $(tail -n1 "$part/messages.txt")"

  say "3/3  Reading the copy back to check it..."
  sync -f "$part/files.tar" || die "the copy could not be written to the disk"
  docker exec -i supabase-db pg_restore -l < "$part/everything.dump" > "$part/contents.txt" || die "the database copy cannot be read"
  grep -q 'TABLE DATA public customers ' "$part/contents.txt" && grep -q 'TABLE DATA auth users ' "$part/contents.txt" \
    || die "the database copy is not complete"
  docker exec -i supabase-db pg_restore -f /dev/null < "$part/everything.dump" || die "the database copy is damaged"
  local tables files; tables=$(grep -c 'TABLE DATA public ' "$part/contents.txt")
  files=$(tar -tf "$part/files.tar" | grep -vc '/$'); tar -tf "$part/files.tar" >/dev/null || die "the copy of the files is damaged"
  (cd "$part" && sha256sum everything.dump files.tar > sha256.txt) || die "the copy cannot be read back"
  [ -s "$part/messages.txt" ] || rm -f "$part/messages.txt"
  sync -f "$part/sha256.txt"; mv "$part" "$DEST/$stamp" || die "the copy could not be finished"
  part=""; sync -f "$DEST"
  echo "OK $(now)" > "$STATE"
  # only now, with a new good copy, are the oldest removed
  copies | head -n "-$KEEP" | while read -r d; do rm -rf "$d"; done
  say "BACKUP DONE: $tables tables, $files files, $(du -sh "$DEST/$stamp" | cut -f1), in $DEST/$stamp"
}

status() {
  echo "Last run         : $(cat "$STATE" 2>/dev/null || echo 'none yet')"
  if disk_ok; then
    local last; last=$(copies | tail -n1)
    echo "Backup disk      : connected at $DISK, $(df -h "$DISK" | awk 'NR==2{print $4}') free"
    echo "Newest good copy : $(basename "${last:-none}")$([ -n "$last" ] && echo " ($(du -sh "$last" | cut -f1))")"
    echo "Copies kept      : $(copies | wc -l) (the newest $KEEP stay)"
  else
    echo "Backup disk      : NOT CONNECTED at $DISK"
  fi
  echo "Next copy        : $(systemctl show emon-bms-backup.timer -p NextElapseUSecRealtime --value 2>/dev/null || echo unknown)"
}

setup() {
  [ -d "$BASE/supabase" ] || die "this PC has no BMS server ($BASE). Run it on the server PC."
  echo "On the backup disk now (nothing of this is changed):"
  disk_ok || die "the backup disk is not connected at $DISK"
  findmnt -no SOURCE,FSTYPE,SIZE,AVAIL "$DISK"; ls -lA "$DISK" | head -n 30
  grep -qE "^[^#]*[[:space:]]$DISK[[:space:]]" /etc/fstab || echo "NOTE: this disk is not in /etc/fstab, so it may not connect by itself after a restart."
  echo
  install -m 755 "$0" "$BIN" || die "could not install"
  cat > /etc/systemd/system/emon-bms-backup.service <<UNIT
[Unit]
Description=EMON OVERRUNS BMS: copy the records to the backup disk
After=docker.service local-fs.target
StartLimitIntervalSec=12h
StartLimitBurst=20

[Service]
Type=oneshot
ExecStart=$BIN now
TimeoutStartSec=3h
Restart=on-failure
RestartSec=30min
Nice=10
UNIT
  # Persistent: when the PC was off at 10 PM, the copy is made after it starts
  cat > /etc/systemd/system/emon-bms-backup.timer <<'UNIT'
[Unit]
Description=EMON OVERRUNS BMS: daily copy to the backup disk

[Timer]
OnCalendar=*-*-* 22:00:00 Asia/Manila
Persistent=true

[Install]
WantedBy=timers.target
UNIT
  systemctl daemon-reload && systemctl enable --now emon-bms-backup.timer >/dev/null 2>&1 || die "the daily timer could not be switched on"
  (backup) || exit 1
  echo; status
  printf '\nALL DONE. Send this whole message to Claude.\n'
}

[ "$(id -u)" = 0 ] || { echo "Start it with sudo."; exit 1; }
case "${1:-status}" in
  install) setup ;;
  now) backup ;;
  status) status ;;
  *) sed -n '5,7p' "$0" | sed 's/^# *//'; exit 1 ;;
esac
