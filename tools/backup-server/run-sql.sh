#!/usr/bin/env bash
# EMON OVERRUNS standby server: put numbered SQL files (supabase/NNN_*.sql) into this PC's own database, while the
# standby is in use and the Supabase SQL Editor of the live server cannot be reached.
#   sudo bash run-sql.sh <commit or branch> 343 349 350 ...
# 1. a full backup of this PC's database goes to /opt/emon-standby/before-sql-<date>  2. all files run together as the
# same user as in the SQL Editor (postgres): if one fails, NONE of them stays  3. each file's own OK line is shown.
# Safe to run again. The live server needs the same files when it is back.
set -uo pipefail
BASE=${EMON_STANDBY_DIR:-/opt/emon-standby}
RAW=${EMON_RAW:-https://raw.githubusercontent.com/EmonOverrunsinc/EMON_OVERRUNS_E-PORTAL}
API=${EMON_API:-https://api.github.com/repos/EmonOverrunsinc/EMON_OVERRUNS_E-PORTAL/contents/supabase}
die() { printf '\nSTOPPED: %s\nNothing was changed in the database. Send this message to Claude.\n' "$*"; exit 1; }

[ "$(id -u)" = 0 ] || die "start it with sudo"
[ $# -ge 2 ] || die "write the version and the SQL numbers"
ref=$1; shift
[ -d "$BASE" ] || die "this PC has no standby server ($BASE). Run it on the server PC."
[ -f "$BASE/status/LIVE" ] || [ "${FORCE:-}" = yes ] || die "the standby is not in use now: the next copy of the live server would remove this again"
docker exec supabase-db pg_isready -q -U postgres -h localhost || die "the database is not running (sudo emon-standby start)"
exec 9>"$BASE/copy.lock"; flock -w 300 9 || die "a copy is running; try again in a few minutes"

tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT
echo "1/3  Downloading the SQL files..."
curl -fsSL -m 60 "$API?ref=$ref" -o "$tmp/list.json" || die "GitHub did not answer (is the internet on?)"
{
  echo "set lock_timeout = '20s'; set client_min_messages = warning;"
  # a copy that was loaded lost Supabase's standard rights for NEW tables and functions of the app: the same as on the live server
  for k in tables sequences functions; do echo "alter default privileges for role postgres in schema public grant all on $k to postgres, anon, authenticated, service_role;"; done
  # the live server lets postgres use the timer of the morning jobs
  echo "do \$\$ begin if exists (select 1 from pg_extension where extname = 'pg_cron') then
    grant usage on schema cron to postgres; grant select on cron.job to postgres; grant execute on all functions in schema cron to postgres; end if; end \$\$;"
  echo "set session authorization postgres; set search_path = public, extensions;"
} > "$tmp/all.sql"
for n in "$@"; do
  name=$(python3 -c 'import json,sys; print(next((f["name"] for f in json.load(open(sys.argv[1])) if f["name"].startswith(sys.argv[2]+"_")), ""))' "$tmp/list.json" "$n")
  [ -n "$name" ] || die "SQL $n was not found"
  curl -fsSL -m 60 "$RAW/$ref/supabase/$name" -o "$tmp/$name" && [ -s "$tmp/$name" ] || die "SQL $n could not be downloaded"
  # the files' own begin/commit lines are left out: everything is one step here
  { printf '\\echo - %s\n' "$name"; tr -d '\r' < "$tmp/$name" | sed -E '/^(begin|commit);[[:space:]]*$/d'; echo; } >> "$tmp/all.sql"
done

echo "2/3  Backup of this PC's database..."
out=$BASE/before-sql-$(TZ=Asia/Manila date +%Y-%m-%d_%H%M%S); mkdir -p "$out"; chmod 700 "$out"
docker exec supabase-db pg_dump -U supabase_admin -d postgres --format=custom > "$out/everything.dump" 2>"$out/messages.txt" || die "the backup failed: $(tail -n1 "$out/messages.txt")"
docker exec -i supabase-db pg_restore -l < "$out/everything.dump" > "$tmp/list.txt" && grep -q 'TABLE DATA public customers ' "$tmp/list.txt" || die "the backup is not complete"
echo "     saved: $out ($(du -sh "$out" | cut -f1))"

echo "3/3  Running the SQL files..."
if docker exec -i supabase-db psql -U supabase_admin -d postgres -X -q -At -v ON_ERROR_STOP=1 --single-transaction < "$tmp/all.sql" > "$tmp/result.txt" 2>&1 \
  && ! grep -q 'NOT READY' "$tmp/result.txt"; then
  grep -E ' OK - |^- ' "$tmp/result.txt"
  printf '\nALL DONE. Send this whole message to Claude.\n'
else
  cat "$tmp/result.txt"
  if grep -q 'NOT READY' "$tmp/result.txt"; then printf '\nSTOPPED: one file says NOT READY. The backup is in %s. Send this message to Claude.\n' "$out"; exit 1; fi
  die "a SQL file did not run (the backup is in $out)"
fi
