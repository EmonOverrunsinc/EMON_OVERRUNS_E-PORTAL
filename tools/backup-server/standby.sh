#!/usr/bin/env bash
# EMON OVERRUNS standby server ("number 2 server") on an Ubuntu PC. Installed as /usr/local/bin/emon-standby by
# install.sh. Commands (run with sudo):
#   emon-standby status     is everything running, when was the last copy, is the standby in use
#   emon-standby copy       copy the live database and files to this PC now (runs by itself every night)
#   emon-standby go-live    the live server is down: open the standby to staff on an https:// internet address
#   emon-standby go-back    the live server is back: close the standby again and save what was typed into it
#   emon-standby start | stop | logs
set -uo pipefail

BASE=${EMON_STANDBY_DIR:-/opt/emon-standby}
SB=$BASE/supabase
SETTINGS=$BASE/settings.txt
LIVE_FLAG=$BASE/LIVE
NET=supabase_default
NODE_IMAGE=node:22-alpine
TUNNEL_IMAGE=cloudflare/cloudflared:2026.12.2

say() { printf '%s  %s\n' "$(TZ=Asia/Manila date '+%Y-%m-%d %H:%M')" "$*"; }
die() { say "STOPPED: $*"; exit 1; }

[ "$(id -u)" = 0 ] || exec sudo -E "$0" "$@"
[ -d "$SB" ] || die "the standby is not installed yet (run install.sh first)"

# settings.txt and Supabase's .env are KEY=value lines; read them without running them
getv() { sed -n "s/^$2=//p" "$1" | tail -n1; }
CLOUD_DB_URL=$(getv "$SETTINGS" CLOUD_DB_URL)
CLOUD_URL=$(getv "$SETTINGS" CLOUD_URL)
CLOUD_SERVICE_KEY=$(getv "$SETTINGS" CLOUD_SERVICE_KEY)
KEEP_DAYS=$(getv "$SETTINGS" KEEP_DAYS); KEEP_DAYS=${KEEP_DAYS:-30}
PORTAL_REPO=$(getv "$SETTINGS" PORTAL_REPO); PORTAL_REPO=${PORTAL_REPO:-https://github.com/EmonOverrunsinc/EMON_OVERRUNS_E-PORTAL.git}
GITHUB_TOKEN=$(getv "$SETTINGS" GITHUB_TOKEN)
ANON_KEY=$(getv "$SB/.env" ANON_KEY)
SERVICE_ROLE_KEY=$(getv "$SB/.env" SERVICE_ROLE_KEY)

dc() { (cd "$SB" && docker compose "$@"); }
# psql / pg_restore on this PC's database, as the database's super user
lsql() { docker exec -i supabase-db psql -U supabase_admin -d postgres -X -q -v ON_ERROR_STOP=1 "$@"; }
lrestore() { docker exec -i supabase-db pg_restore -U supabase_admin -d postgres "$@"; }
# pg_dump / psql on the LIVE database. The PostgreSQL 17 tools inside the standby's database container are used, and
# the password goes in through a private file, so it never shows in the list of running programs.
cloud() {
  local envf; envf=$(mktemp); chmod 600 "$envf"
  printf 'CLOUD_DB_URL=%s\n' "$CLOUD_DB_URL" > "$envf"
  docker exec -i --env-file "$envf" supabase-db sh -c 'tool=$1; shift; exec "$tool" "$CLOUD_DB_URL" "$@"' -- "$@"
  local rc=$?; rm -f "$envf"; return $rc
}

wait_db() {
  for _ in $(seq 1 60); do
    docker exec supabase-db pg_isready -U postgres -h localhost >/dev/null 2>&1 && return 0
    sleep 3
  done
  return 1
}

start() {
  dc up -d --remove-orphans >/dev/null 2>&1 || dc up -d --remove-orphans || die "the standby's programs did not start"
  wait_db || die "the standby's database did not start"
}

# The portal pages: a copy of public/ from GitHub (main branch), with this PC's own connection in config.js.
update_portal() {
  local dir=$BASE/portal auth=()
  if [ -n "$GITHUB_TOKEN" ]; then
    auth=(-c "http.https://github.com/.extraheader=AUTHORIZATION: basic $(printf 'x-access-token:%s' "$GITHUB_TOKEN" | base64 -w0)")
  fi
  if [ -d "$dir/.git" ]; then
    git "${auth[@]}" -C "$dir" fetch -q --depth 1 origin main && git -C "$dir" reset -q --hard FETCH_HEAD \
      || { say "Portal pages: could not get the newest pages from GitHub, keeping the copy from before"; }
  else
    rm -rf "$dir"
    git "${auth[@]}" clone -q --depth 1 --filter=blob:none --sparse "$PORTAL_REPO" "$dir" \
      && git -C "$dir" sparse-checkout set public supabase/functions tools/backup-server \
      || die "could not download the portal pages from GitHub ($PORTAL_REPO)"
  fi
  [ -f "$dir/public/config.js" ] || die "the portal pages have no config.js"
  sed -E -e 's#(supabaseUrl:[[:space:]]*)"[^"]*"#\1location.origin#' \
         -e "s#(supabaseKey:[[:space:]]*)\"[^\"]*\"#\1\"$ANON_KEY\"#" \
         "$dir/public/config.js" > "$BASE/portal-config.js.new" && mv "$BASE/portal-config.js.new" "$BASE/portal-config.js"
  # the server functions (card login), next to Supabase's own "main" router
  local changed=0
  if [ -d "$dir/supabase/functions" ]; then
    for f in "$dir"/supabase/functions/*/; do
      local name; name=$(basename "$f")
      [ "$name" = main ] && continue
      if ! diff -rq "$f" "$SB/volumes/functions/$name" >/dev/null 2>&1; then
        rm -rf "$SB/volumes/functions/$name"; cp -R "$f" "$SB/volumes/functions/$name"; changed=1
      fi
    done
  fi
  [ "$changed" = 1 ] && [ -n "$(docker ps -q -f name=supabase-edge-functions)" ] && docker restart supabase-edge-functions >/dev/null
  # newer copies of these scripts, when main has them
  if [ -f "$dir/tools/backup-server/standby.sh" ]; then
    install -m 755 "$dir/tools/backup-server/standby.sh" "$BASE/bin/standby.sh.new" && mv "$BASE/bin/standby.sh.new" "$BASE/bin/standby.sh"
    install -m 644 "$dir/tools/backup-server/mirror-files.mjs" "$BASE/bin/mirror-files.mjs"
    if ! cmp -s "$dir/tools/backup-server/emon-portal.conf" "$SB/emon-portal.conf"; then
      cp "$dir/tools/backup-server/emon-portal.conf" "$SB/emon-portal.conf"
      [ -n "$(docker ps -q -f name=emon-portal)" ] && docker restart emon-portal >/dev/null
    fi
  fi
  say "Portal pages: $(git -C "$dir" log -1 --format='%h %s' 2>/dev/null | cut -c1-80)"
}

files() { # files download|upload
  local envf; envf=$(mktemp); chmod 600 "$envf"
  printf 'FILES_DIR=/files\nCLOUD_URL=%s\nCLOUD_SERVICE_KEY=%s\nLOCAL_URL=http://kong:8000\nLOCAL_SERVICE_KEY=%s\n' \
    "$CLOUD_URL" "$CLOUD_SERVICE_KEY" "$SERVICE_ROLE_KEY" > "$envf"
  docker run --rm --network "$NET" --env-file "$envf" -v "$BASE/files:/files" \
    -v "$BASE/bin/mirror-files.mjs:/mirror-files.mjs:ro" "$NODE_IMAGE" node /mirror-files.mjs "$1"
  local rc=$?; rm -f "$envf"; return $rc
}

# 1. Take tonight's copy of the live database (kept for KEEP_DAYS days in backups/<date>).
dump_cloud() {
  local out=$1
  say "Copying the live database..."
  cloud pg_dump --schema=public --format=custom --no-owner > "$out/database.dump" || return 1
  # logins (data only: this PC's Supabase makes the tables itself); the audit log is left out, it only grows
  cloud pg_dump --schema=auth --data-only --format=custom --exclude-table=auth.schema_migrations \
    --exclude-table-data=auth.audit_log_entries > "$out/logins.dump" || return 1
  # the portal's own rules on logins and files (triggers, row security), and the uploaded-files list
  cloud pg_dump --schema=auth --schema=storage --schema-only --format=custom > "$out/login-and-file-rules.dump" || return 1
  cloud pg_dump --schema=storage --data-only --format=custom --exclude-table=storage.migrations > "$out/files-list.dump" || return 1
  cloud psql -X -At -c "select format('create extension if not exists %I with schema %I;', e.extname, n.nspname)
    from pg_extension e join pg_namespace n on n.oid = e.extnamespace where e.extname <> 'plpgsql' order by 1" > "$out/extensions.sql" || return 1
  cloud psql -X -At -c "select format('select cron.schedule(%L, %L, %L);', jobname, schedule, command) from cron.job where active order by jobname" \
    > "$out/scheduled-jobs.sql" 2>/dev/null || : > "$out/scheduled-jobs.sql"
  [ -s "$out/database.dump" ] || return 1
  say "Live database copied ($(du -sh "$out" | cut -f1))"
}

# The logins go in first, because the app's tables point to them. The live server's login system (Supabase Auth) is
# often a slightly different version from this PC's, with a column more or less, so the rows are first put into
# look-alike tables in a side schema (emon_import) and then copied over column by column, for the columns both have.
load_logins() {
  local c=$1
  {
    echo "drop schema if exists emon_import cascade; create schema emon_import;"
    docker exec supabase-db sh -c "pg_restore -l $c/login-and-file-rules.dump | grep ' TABLE auth ' > $c/auth-tables.list && pg_restore --no-owner -L $c/auth-tables.list -f - $c/login-and-file-rules.dump" \
      | sed -E 's/^CREATE TABLE auth\./CREATE TABLE emon_import./'
    docker exec supabase-db pg_restore --data-only -f - "$c/logins.dump" | sed -E 's/^COPY auth\./COPY emon_import./'
    cat <<'SQL'
set session_replication_role = replica;
do $$ declare r record; cols text; begin
  for r in select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
           where n.nspname = 'emon_import' and c.relkind = 'r' loop
    if to_regclass(format('auth.%I', r.relname)) is null then
      raise warning 'logins: the standby has no table auth.% (skipped)', r.relname; continue;
    end if;
    select string_agg(quote_ident(a.attname), ', ' order by a.attnum) into cols
      from pg_attribute a
     where a.attrelid = format('emon_import.%I', r.relname)::regclass and a.attnum > 0 and not a.attisdropped and a.attgenerated = ''
       and exists (select 1 from pg_attribute b where b.attrelid = format('auth.%I', r.relname)::regclass
                     and b.attname = a.attname and b.attnum > 0 and not b.attisdropped and b.attgenerated = '');
    begin
      execute format('insert into auth.%I (%s) overriding system value select %s from emon_import.%I', r.relname, cols, cols, r.relname);
    exception when others then
      raise warning 'logins: table auth.% not copied: %', r.relname, sqlerrm;
    end;
  end loop;
end $$;
set session_replication_role = origin;
drop schema emon_import cascade;
-- some versions of the login system cannot read an empty (NULL) token column, only ''
do $$ declare col text; begin
  for col in select column_name from information_schema.columns where table_schema = 'auth' and table_name = 'users'
             and column_name in ('confirmation_token', 'recovery_token', 'email_change_token_new', 'email_change_token_current',
                                 'email_change', 'phone_change', 'phone_change_token', 'reauthentication_token') loop
    execute format('update auth.users set %1$I = '''' where %1$I is null', col);
  end loop;
end $$;
SQL
  } | docker exec -i supabase-db psql -U supabase_admin -d postgres -X -q 2>&1 >/dev/null | grep -E 'ERROR|WARNING' | sed 's/^/pg_restore: error: /'
}

# 2. Load that copy into this PC's database, replacing what the standby had.
load_local() {
  local out=$1 c=/tmp/emon-restore errs=$BASE/logs/last-load-errors.txt
  docker exec supabase-db rm -rf $c && docker exec supabase-db mkdir -p $c || return 1
  for f in database.dump logins.dump login-and-file-rules.dump; do docker cp -q "$out/$f" "supabase-db:$c/$f" || return 1; done
  say "Loading the copy into the standby..."
  # empty the standby: the app's schema and the logins (Supabase's own tables stay)
  lsql <<'SQL' || return 1
set client_min_messages = warning;
drop schema if exists public cascade;
create schema public;
alter schema public owner to pg_database_owner;
grant usage on schema public to postgres, anon, authenticated, service_role;
grant all on schema public to postgres;
do $$ declare t text; begin
  select string_agg(format('%I.%I', schemaname, tablename), ', ') into t
    from pg_tables where schemaname = 'auth' and tablename <> 'schema_migrations';
  if t is not null then execute 'truncate ' || t || ' cascade'; end if;
end $$;
SQL
  # the same extensions as the live server (those not already here)
  lsql < "$out/extensions.sql" >/dev/null 2>&1 || true
  : > "$errs"
  load_logins "$c" 2>>"$errs"
  # the app: tables, functions, rules and all rows, owned by "postgres" as on the live server
  # (not the "default privileges" lines: they only matter for tables made later, and only the live server makes them)
  docker exec supabase-db sh -c "pg_restore -l $c/database.dump | grep -v -e ' SCHEMA - public ' -e ' DEFAULT ACL ' > $c/database.list"
  lrestore --no-owner --role=postgres -L "$c/database.list" "$c/database.dump" 2>>"$errs"
  # the app's own triggers and row security on logins and files (Supabase's own ones are there already)
  docker exec supabase-db sh -c "pg_restore -l $c/login-and-file-rules.dump | grep -E ' (TRIGGER|POLICY|ROW SECURITY|FUNCTION) ' > $c/rules.list"
  lrestore --no-owner -L "$c/rules.list" "$c/login-and-file-rules.dump" 2>>"$errs"
  lsql -c "grant usage on schema public to anon, authenticated, service_role; notify pgrst, 'reload schema';" || true
  docker exec supabase-db rm -rf $c
  # "already exists" only means the standby has that rule already
  local real; real=$(grep -E '^pg_restore: error' "$errs" | grep -vc 'already exists')
  local n; n=$(lsql -At -c "select count(*) from information_schema.tables where table_schema = 'public'")
  local u; u=$(lsql -At -c "select count(*) from auth.users")
  say "Standby loaded: $n tables, $u logins${real:+, $real problems}"
  if [ "${real:-0}" != 0 ]; then
    say "Problems while loading (see $errs):"; grep -E '^pg_restore: error' "$errs" | grep -v 'already exists' | head -5
  fi
  [ "${n:-0}" -gt 0 ] && [ "${u:-0}" -gt 0 ]
}

copy() {
  exec 9>"$BASE/copy.lock"; flock -n 9 || die "a copy is running already"
  mkdir -p "$BASE/logs" "$BASE/backups" "$BASE/files"
  local day out ok=1; day=$(TZ=Asia/Manila date +%F); out=$BASE/backups/$day
  exec > >(tee -a "$BASE/logs/copy-$day.log") 2>&1
  say "EMON OVERRUNS standby: nightly copy"
  [ -n "$CLOUD_DB_URL" ] || die "CLOUD_DB_URL is empty in $SETTINGS"
  start
  update_portal
  rm -rf "$out.part"; mkdir -p "$out.part"
  if dump_cloud "$out.part"; then
    rm -rf "$out"; mv "$out.part" "$out"
  else
    rm -rf "$out.part"; say "Could not copy the live database (is the internet on? is the live server down?)"; ok=0
  fi
  if [ -f "$LIVE_FLAG" ]; then
    say "The standby is IN USE (go-live), so it was not replaced with the live copy. Run 'emon-standby go-back' when the live server is back."
  elif [ "$ok" = 1 ]; then
    load_local "$out" || ok=0
  fi
  if [ -n "$CLOUD_SERVICE_KEY" ]; then
    files download || ok=0
    [ -f "$LIVE_FLAG" ] || files upload || ok=0
  else
    say "Files: skipped (CLOUD_SERVICE_KEY is empty in $SETTINGS)"
  fi
  # remove copies older than KEEP_DAYS
  ls -1d "$BASE"/backups/????-??-?? 2>/dev/null | sort | head -n "-$KEEP_DAYS" | while read -r d; do rm -rf "$d"; say "Old copy removed: $(basename "$d")"; done
  find "$BASE/logs" -name 'copy-*.log' -mtime +"$KEEP_DAYS" -delete
  if [ "$ok" = 1 ]; then
    echo "OK $(TZ=Asia/Manila date '+%Y-%m-%d %H:%M')" > "$BASE/last-copy.txt"; say "COPY DONE"
  else
    echo "FAILED $(TZ=Asia/Manila date '+%Y-%m-%d %H:%M') (see $BASE/logs/copy-$day.log)" > "$BASE/last-copy.txt"; say "COPY FAILED"; return 1
  fi
}

status() {
  local up total
  total=$(dc ps -a --format '{{.Name}}' 2>/dev/null | wc -l)
  up=$(dc ps --status running --format '{{.Name}}' 2>/dev/null | wc -l)
  echo "Programs running : $up of $total"
  echo "Last copy        : $(cat "$BASE/last-copy.txt" 2>/dev/null || echo 'none yet')"
  echo "Newest copy      : $(ls -1d "$BASE"/backups/????-??-?? 2>/dev/null | tail -n1 | xargs -r basename) ($(ls -1d "$BASE"/backups/????-??-?? 2>/dev/null | wc -l) kept)"
  echo "Files copied     : $(find "$BASE/files" -type f ! -name buckets.json 2>/dev/null | wc -l) ($(du -sh "$BASE/files" 2>/dev/null | cut -f1))"
  if wait_db >/dev/null 2>&1; then
    echo "Standby has      : $(lsql -At -c "select count(*) from information_schema.tables where table_schema='public'") tables, $(lsql -At -c 'select count(*) from auth.users') logins"
  fi
  echo "Disk free        : $(df -h "$BASE" | awk 'NR==2{print $4}')"
  if [ -f "$LIVE_FLAG" ]; then
    echo "IN USE           : YES since $(cat "$LIVE_FLAG")  ->  $(cat "$BASE/tunnel-url.txt" 2>/dev/null)"
  else
    echo "In use           : no (waiting, copy of the live server)"
  fi
  echo "Open on this PC  : http://localhost:8080   (database screens: http://localhost:8000)"
}

tunnel_url() { docker logs emon-tunnel 2>&1 | grep -o 'https://[a-z0-9-]*\.trycloudflare\.com' | tail -n1; }

go_live() {
  start
  [ -f "$LIVE_FLAG" ] || TZ=Asia/Manila date '+%Y-%m-%d %H:%M' > "$LIVE_FLAG"
  say "The standby is now IN USE. Nightly copies will not replace it until 'emon-standby go-back'."
  # the scheduled jobs of the live server (monthly statements and so on)
  local jobs; jobs=$(ls -1d "$BASE"/backups/????-??-?? 2>/dev/null | tail -n1)/scheduled-jobs.sql
  if [ -s "$jobs" ]; then
    lsql -c "create extension if not exists pg_cron" >/dev/null 2>&1
    lsql < "$jobs" >/dev/null 2>&1 && say "Scheduled jobs switched on ($(wc -l < "$jobs"))" || say "Scheduled jobs could not be switched on"
  fi
  if ! [ -n "$(docker ps -q -f name=emon-tunnel)" ]; then
    docker rm -f emon-tunnel >/dev/null 2>&1
    docker run -d --name emon-tunnel --restart unless-stopped --network "$NET" "$TUNNEL_IMAGE" \
      tunnel --no-autoupdate --url http://emon-portal:80 >/dev/null || die "the internet address could not be opened"
  fi
  local url=""
  for _ in $(seq 1 30); do url=$(tunnel_url); [ -n "$url" ] && break; sleep 2; done
  [ -n "$url" ] || die "the internet address did not come up (docker logs emon-tunnel)"
  echo "$url" > "$BASE/tunnel-url.txt"
  echo
  echo "  The standby portal is open at:   $url"
  echo "  Send this address to the staff. Everybody signs in with their usual email and password."
  echo "  (The address changes if this PC restarts: run 'emon-standby status' to see the newest one.)"
  echo
}

go_back() {
  start
  local stamp; stamp=$(TZ=Asia/Manila date +%Y-%m-%d_%H%M); local out=$BASE/used-standby-$stamp
  mkdir -p "$out"
  say "Saving everything that was typed into the standby to $out ..."
  docker exec supabase-db pg_dump -U supabase_admin -d postgres --schema=public --format=custom --no-owner > "$out/database.dump" || die "could not save the standby's data"
  docker exec supabase-db pg_dump -U supabase_admin -d postgres --schema=auth --data-only --format=custom > "$out/logins.dump"
  docker exec supabase-db pg_dump -U supabase_admin -d postgres --schema=storage --data-only --format=custom > "$out/files-list.dump"
  lsql -c "select cron.unschedule(jobid) from cron.job" >/dev/null 2>&1
  docker rm -f emon-tunnel >/dev/null 2>&1
  rm -f "$LIVE_FLAG" "$BASE/tunnel-url.txt"
  echo
  echo "  The standby is closed again. Its data is saved in $out"
  echo "  IMPORTANT: sales, payments and other changes made on the standby are NOT on the live server yet."
  echo "  Keep that folder and ask for help to bring those changes over before tonight's copy runs."
  echo
}

case "${1:-status}" in
  status) status ;;
  copy) copy ;;
  go-live) go_live ;;
  go-back) go_back ;;
  start) start; say "Standby started"; ;;
  stop) docker rm -f emon-tunnel >/dev/null 2>&1; dc down; say "Standby stopped" ;;
  update-portal) update_portal ;;
  logs) ls -1t "$BASE"/logs/copy-*.log 2>/dev/null | head -n1 | xargs -r cat ;;
  *) sed -n '2,9p' "$0" | sed 's/^# \{0,1\}//'; exit 1 ;;
esac
