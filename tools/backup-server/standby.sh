#!/usr/bin/env bash
# EMON OVERRUNS standby server ("number 2 server") on an Ubuntu PC. Installed as /usr/local/bin/emon-standby by
# install.sh. Commands (run with sudo):
#   emon-standby status     is everything running, when was the last copy, is the standby in use
#   emon-standby copy       copy the live database and files to this PC now (runs by itself every 2 hours)
#   emon-standby go-live    the live server is down: switch the portal and the apps over to this PC
#                           (happens by itself when the live server is down for SWITCH_AFTER_MINUTES)
#   emon-standby go-back    the live server is back: switch back and save what was typed on the standby
#   emon-standby setup-address   one time: the fixed internet address (standby.<your domain>) through Cloudflare
#   emon-standby set-database | set-key   type the live database password / secret key again (checked before saving)
#   emon-standby start | stop | logs
set -uo pipefail

BASE=${EMON_STANDBY_DIR:-/opt/emon-standby}
SB=$BASE/supabase
SETTINGS=$BASE/settings.txt
# Supabase's own schemas: never part of the app copy (they come with this PC's Supabase)
SYSTEM_SCHEMAS="'information_schema','auth','storage','extensions','graphql','graphql_public','realtime','supabase_functions','supabase_migrations','vault','pgsodium','pgsodium_masks','net','cron','pgbouncer','pgmq','emon_import','topology','tiger','tiger_data'"
STATUS_DIR=$BASE/status
LIVE_FLAG=$STATUS_DIR/LIVE
CF_DIR=$BASE/cloudflared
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
PORTAL_BRANCH=$(getv "$SETTINGS" PORTAL_BRANCH); PORTAL_BRANCH=${PORTAL_BRANCH:-main}
STANDBY_HOST=$(getv "$SETTINGS" STANDBY_HOST); STANDBY_HOST=${STANDBY_HOST:-standby.emonoverruns.online}
AUTO_SWITCH=$(getv "$SETTINGS" AUTO_SWITCH); AUTO_SWITCH=${AUTO_SWITCH:-yes}
SWITCH_AFTER_MINUTES=$(getv "$SETTINGS" SWITCH_AFTER_MINUTES); SWITCH_AFTER_MINUTES=${SWITCH_AFTER_MINUTES:-15}
INTERNET_CHECK_URL=$(getv "$SETTINGS" INTERNET_CHECK_URL); INTERNET_CHECK_URL=${INTERNET_CHECK_URL:-https://www.cloudflare.com/cdn-cgi/trace}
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
  # Supabase's pooler only accepts encrypted connections: add sslmode=require to a Supabase address without sslmode
  local url=$CLOUD_DB_URL
  case "$url" in
    *sslmode=*) ;;
    *@*.supabase.com*\?*|*@*.supabase.co*\?*) url="$url&sslmode=require" ;;
    *@*.supabase.com*|*@*.supabase.co*) url="$url?sslmode=require" ;;
  esac
  printf 'CLOUD_DB_URL=%s\n' "$url" > "$envf"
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
  write_status
  start_tunnel
}

# /standby-status (what the portal asks every minute): is the standby switched on, since when, the time of its data,
# and its public key (the same kind of key as in the portal's config.js; it gives no access by itself)
write_status() {
  mkdir -p "$STATUS_DIR"; [ -f "$BASE/LIVE" ] && mv "$BASE/LIVE" "$LIVE_FLAG" # (older place of the flag)
  local active=false since="" copy
  [ -f "$LIVE_FLAG" ] && { active=true; since=$(cat "$LIVE_FLAG"); }
  copy=$(sed -n 's/^OK //p' "$BASE/last-copy-ok.txt" 2>/dev/null)
  printf '{"active":%s,"since":"%s","copy":"%s","key":"%s"}\n' "$active" "$since" "$copy" "$ANON_KEY" > "$STATUS_DIR/standby-status.json.new"
  chmod 644 "$STATUS_DIR/standby-status.json.new"; mv "$STATUS_DIR/standby-status.json.new" "$STATUS_DIR/standby-status.json"
}

# The fixed address: a named Cloudflare tunnel from STANDBY_HOST to this PC (made once by setup-address). It runs all the
# time so the portal can ask /standby-status, but the database only answers through it while the standby is switched on.
start_tunnel() {
  [ -f "$CF_DIR/config.yml" ] || return 0
  [ -n "$(docker ps -q -f name=^emon-tunnel$)" ] && return 0
  docker rm -f emon-tunnel >/dev/null 2>&1
  docker run -d --name emon-tunnel --restart unless-stopped --network "$NET" -v "$CF_DIR:/home/nonroot/.cloudflared:ro" \
    "$TUNNEL_IMAGE" tunnel --no-autoupdate --config /home/nonroot/.cloudflared/config.yml run >/dev/null \
    || say "The fixed address could not be started (docker logs emon-tunnel)"
}

setup_address() {
  mkdir -p "$CF_DIR"; chown 65532:65532 "$CF_DIR"; chmod 700 "$CF_DIR"
  local cf=(docker run --rm -v "$CF_DIR:/home/nonroot/.cloudflared" "$TUNNEL_IMAGE")
  if [ ! -f "$CF_DIR/cert.pem" ]; then
    echo
    echo "  A Cloudflare address will appear below. Copy it into the browser, sign in to Cloudflare,"
    echo "  click your domain (${STANDBY_HOST#*.}) and then Authorize. Then come back here and wait."
    echo
    "${cf[@]}" tunnel login || die "Cloudflare sign-in did not finish"
  fi
  if ! ls "$CF_DIR"/*.json >/dev/null 2>&1; then
    "${cf[@]}" tunnel create emon-standby || die "could not make the Cloudflare tunnel"
  fi
  local cred id; cred=$(ls "$CF_DIR"/*.json | head -n1); id=$(basename "$cred" .json)
  "${cf[@]}" tunnel route dns --overwrite-dns emon-standby "$STANDBY_HOST" || die "could not point $STANDBY_HOST to this PC"
  cat > "$CF_DIR/config.yml" <<EOF
tunnel: $id
credentials-file: /home/nonroot/.cloudflared/$id.json
ingress:
  - hostname: $STANDBY_HOST
    service: http://emon-portal:81
  - service: http_status:404
EOF
  chown -R 65532:65532 "$CF_DIR"
  docker rm -f emon-tunnel >/dev/null 2>&1
  start_tunnel
  sleep 10
  if curl -fsS -m 20 "https://$STANDBY_HOST/standby-status" >/dev/null; then
    say "Fixed address ready: https://$STANDBY_HOST (closed until the standby is switched on)"
  else
    say "The address is made; it can take a few minutes before https://$STANDBY_HOST answers"
  fi
}

# The portal pages: a copy of public/ from GitHub (main branch), with this PC's own connection in config.js.
update_portal() {
  local dir=$BASE/portal auth=()
  if [ -n "$GITHUB_TOKEN" ]; then
    auth=(-c "http.https://github.com/.extraheader=AUTHORIZATION: basic $(printf 'x-access-token:%s' "$GITHUB_TOKEN" | base64 -w0)")
  fi
  if [ -d "$dir/.git" ]; then
    git "${auth[@]}" -C "$dir" fetch -q --depth 1 origin "$PORTAL_BRANCH" && git -C "$dir" reset -q --hard FETCH_HEAD \
      || { say "Portal pages: could not get the newest pages from GitHub, keeping the copy from before"; }
  else
    rm -rf "$dir"
    git "${auth[@]}" clone -q --depth 1 --branch "$PORTAL_BRANCH" --filter=blob:none --sparse "$PORTAL_REPO" "$dir" \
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
  if [ -f /usr/local/bin/emon-mirror ] && [ -f "$dir/tools/backup-server/move-to-main.py" ]; then
    install -m 755 "$dir/tools/backup-server/move-to-main.py" /usr/local/bin/emon-mirror.new && mv /usr/local/bin/emon-mirror.new /usr/local/bin/emon-mirror
  fi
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

# 1. Take a copy of the live database (kept for KEEP_DAYS days in backups/<date>).
dump_cloud() {
  local out=$1
  say "Copying the live database..."
  # the app's own schemas: public plus any it made itself (for example "private"), not Supabase's own ones
  cloud psql -X -At -c "select nspname from pg_namespace where nspname !~ '^(pg_|_)' and nspname not in ($SYSTEM_SCHEMAS) order by nspname <> 'public', nspname" \
    > "$out/app-schemas.txt" || return 1
  grep -qx public "$out/app-schemas.txt" || return 1
  local args=() sch
  while read -r sch; do [ -n "$sch" ] && args+=("--schema=$sch"); done < "$out/app-schemas.txt"
  cloud pg_dump "${args[@]}" --format=custom --no-owner > "$out/database.dump" || return 1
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

# The regular copy (emon-mirror, every 5 minutes) sends only what changed. When a SQL file changed the live database
# itself, it calls this: everything new, tables and functions too. It has checked first that this PC has nothing of its own.
full_copy() {
  exec 9>"$BASE/copy.lock"; flock -w 600 9 || die "a copy is running already"
  [ -f "$LIVE_FLAG" ] && die "the standby is in use"
  mkdir -p "$BASE/logs" "$BASE/backups"; start
  local out; out=$BASE/backups/$(TZ=Asia/Manila date +%F)
  rm -rf "$out.part"; mkdir -p "$out.part"
  dump_cloud "$out.part" || { rm -rf "$out.part"; die "the live database did not answer"; }
  rm -rf "$out"; mv "$out.part" "$out"
  rm -f "$BASE/last-copy-ok.txt"   # while it loads, the standby may not take over with half a copy
  load_local "$out" || die "the copy could not be loaded"
  if grep -E '^pg_restore: error' "$BASE/logs/last-load-errors.txt" | grep -vq 'already exists'; then die "the copy loaded with problems (see $BASE/logs/last-load-errors.txt)"; fi
  echo "OK $(TZ=Asia/Manila date '+%Y-%m-%d %H:%M')" | tee "$BASE/last-copy-ok.txt" > "$BASE/last-copy.txt"; write_status
  ls -1d "$BASE"/backups/????-??-?? 2>/dev/null | sort | head -n "-$KEEP_DAYS" | while read -r d; do rm -rf "$d"; done
}

# 2. Load that copy into this PC's database, replacing what the standby had.
load_local() {
  local out=$1 c=/tmp/emon-restore errs=$BASE/logs/last-load-errors.txt
  docker exec supabase-db rm -rf $c && docker exec supabase-db mkdir -p $c || return 1
  for f in database.dump logins.dump login-and-file-rules.dump; do docker cp -q "$out/$f" "supabase-db:$c/$f" || return 1; done
  say "Loading the copy into the standby..."
  # empty the standby: the app's schema and the logins (Supabase's own tables stay)
  # the app's extra schemas (for example "private"): dropped here, the restore makes them again
  local sch
  while read -r sch; do
    [ -n "$sch" ] && [ "$sch" != public ] && { lsql -c "set client_min_messages = warning; drop schema if exists \"$sch\" cascade;" < /dev/null || return 1; }
  done < <(cat "$out/app-schemas.txt" 2>/dev/null; lsql -At -c "select nspname from pg_namespace where nspname !~ '^(pg_|_)' and nspname not in ($SYSTEM_SCHEMAS, 'public')")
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
  # (first without the file rules from before: one that the live server took away must not stay here)
  lsql <<'SQL' || return 1
do $$ declare r record; begin
  for r in select policyname, tablename from pg_policies where schemaname = 'storage' loop
    execute format('drop policy %I on storage.%I', r.policyname, r.tablename);
  end loop;
end $$;
SQL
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
  say "EMON OVERRUNS standby: copy of the live portal"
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
    if load_local "$out"; then echo "OK $(TZ=Asia/Manila date '+%Y-%m-%d %H:%M')" > "$BASE/last-copy-ok.txt"; write_status; else ok=0; fi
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
  [ -f "$BASE/mirror/last.json" ] && emon-mirror status
  [ -f "$STATUS_DIR/HOLD" ] && echo "PAUSED           : copies and the automatic switch are paused"
  total=$(dc ps -a --format '{{.Name}}' 2>/dev/null | wc -l)
  up=$(dc ps --status running --format '{{.Name}}' 2>/dev/null | wc -l)
  echo "Programs running : $up of $total"
  echo "Last copy        : $(cat "$BASE/last-copy.txt" 2>/dev/null || echo 'none yet')"
  echo "Standby data from: $(sed -n 's/^OK //p' "$BASE/last-copy-ok.txt" 2>/dev/null)"
  local newest; newest=$(ls -1d "$BASE"/backups/????-??-?? 2>/dev/null | tail -n1)
  echo "Newest copy      : $(basename "${newest:-none}") ($(ls -1d "$BASE"/backups/????-??-?? 2>/dev/null | wc -l) kept)"
  if [ -n "$newest" ] && [ ! -f "$BASE/mirror/last.json" ]; then
    # Supabase Free includes 5 GB of downloads a month; each copy downloads about the size of the database copy
    local kb; kb=$(du -sk "$newest" | cut -f1)
    echo "Downloads/month  : about $(( kb * 8 * 30 / 1024 )) MB for the database copies (Supabase Free plan includes 5,000 MB)"
  fi
  echo "Files copied     : $(find "$BASE/files" -type f ! -name buckets.json 2>/dev/null | wc -l) ($(du -sh "$BASE/files" 2>/dev/null | cut -f1))"
  if wait_db >/dev/null 2>&1; then
    echo "Standby has      : $(lsql -At -c "select count(*) from information_schema.tables where table_schema='public'") tables, $(lsql -At -c 'select count(*) from auth.users') logins"
  fi
  echo "Disk free        : $(df -h "$BASE" | awk 'NR==2{print $4}')"
  if [ -f "$CF_DIR/config.yml" ]; then
    echo "Fixed address    : https://$STANDBY_HOST ($( [ -n "$(docker ps -q -f name=^emon-tunnel$)" ] && echo running || echo NOT RUNNING))"
  else
    echo "Fixed address    : not set up yet (sudo emon-standby setup-address)"
  fi
  echo "Live server      : $(cat "$STATUS_DIR/watch.txt" 2>/dev/null || echo 'not checked yet')"
  echo "Automatic switch : $AUTO_SWITCH, after $SWITCH_AFTER_MINUTES minutes down"
  if [ -f "$LIVE_FLAG" ]; then
    echo "IN USE           : YES since $(cat "$LIVE_FLAG"). Staff are working on this PC."
    [ -s "$BASE/tunnel-url.txt" ] && echo "                   temporary address: $(cat "$BASE/tunnel-url.txt")"
  else
    echo "In use           : no (waiting, copy of the live server)"
  fi
  echo "Open on this PC  : http://localhost:8080   (database screens: http://localhost:8000)"
}

tunnel_url() { docker logs emon-tunnel-quick 2>&1 | grep -o 'https://[a-z0-9-]*\.trycloudflare\.com' | tail -n1; }

# The standby may only take over when it holds a good copy: a finished load, with tables and logins in it.
standby_ready() {
  [ -s "$BASE/last-copy-ok.txt" ] || return 1
  wait_db >/dev/null 2>&1 || return 1
  local n u
  n=$(lsql -At -c "select count(*) from information_schema.tables where table_schema = 'public'" 2>/dev/null)
  u=$(lsql -At -c "select count(*) from auth.users" 2>/dev/null)
  [ "${n:-0}" -gt 0 ] 2>/dev/null && [ "${u:-0}" -gt 0 ] 2>/dev/null
}

go_live() {
  local why=${1:-by hand} force=${2:-}
  exec 9>"$BASE/copy.lock"; flock -w 900 9 || die "a copy is running; try again in a few minutes"
  start
  if [ ! -f "$LIVE_FLAG" ] && ! standby_ready && [ "$force" != force ]; then
    die "NOT switched: the standby has no good copy of the live server yet (no tables or logins). Run 'sudo emon-standby copy' first. ('sudo emon-standby go-live force' switches anyway.)"
  fi
  [ -f "$LIVE_FLAG" ] || TZ=Asia/Manila date '+%Y-%m-%d %H:%M' > "$LIVE_FLAG"
  write_status
  say "The standby is now IN USE ($why). Copies will not replace it until 'emon-standby go-back'."
  # the scheduled jobs of the live server (monthly statements and so on)
  local jobs; jobs=$(ls -1d "$BASE"/backups/????-??-?? 2>/dev/null | tail -n1)/scheduled-jobs.sql
  if [ -s "$jobs" ]; then
    lsql -c "create extension if not exists pg_cron" >/dev/null 2>&1
    lsql < "$jobs" >/dev/null 2>&1 && say "Scheduled jobs switched on ($(wc -l < "$jobs"))" || say "Scheduled jobs could not be switched on"
  fi
  if [ -f "$CF_DIR/config.yml" ]; then
    echo
    echo "  The portal (www.emonoverruns.online) and the apps now use this PC, within about a minute."
    echo "  Staff sign in again with their usual login and password. A banner shows they are on the standby."
    echo
    return 0
  fi
  # no fixed address set up: a temporary one
  if [ -z "$(docker ps -q -f name=emon-tunnel-quick)" ]; then
    docker rm -f emon-tunnel-quick >/dev/null 2>&1
    docker run -d --name emon-tunnel-quick --restart unless-stopped --network "$NET" "$TUNNEL_IMAGE" \
      tunnel --no-autoupdate --url http://emon-portal:80 >/dev/null || die "the internet address could not be opened"
  fi
  local url=""
  for _ in $(seq 1 30); do url=$(tunnel_url); [ -n "$url" ] && break; sleep 2; done
  [ -n "$url" ] || die "the internet address did not come up (docker logs emon-tunnel-quick)"
  echo "$url" > "$BASE/tunnel-url.txt"
  echo
  echo "  No fixed address is set up, so the portal can't switch by itself. The standby portal is open at:"
  echo "     $url"
  echo "  Send this address to the staff. (It changes if this PC restarts: 'emon-standby status' shows the newest.)"
  echo
}

go_back() {
  if [ -f "$LIVE_FLAG" ] && [ -f "$BASE/mirror/last.json" ]; then die "use 'sudo emon-mirror back': it brings the last records over first"; fi
  start
  local stamp; stamp=$(TZ=Asia/Manila date +%Y-%m-%d_%H%M); local out=$BASE/used-standby-$stamp
  mkdir -p "$out"
  say "Saving everything that was typed into the standby to $out ..."
  local args=(--schema=public) sch
  while read -r sch; do [ -n "$sch" ] && args+=("--schema=$sch"); done < <(lsql -At -c "select nspname from pg_namespace where nspname !~ '^(pg_|_)' and nspname not in ($SYSTEM_SCHEMAS, 'public')")
  docker exec supabase-db pg_dump -U supabase_admin -d postgres "${args[@]}" --format=custom --no-owner > "$out/database.dump" || die "could not save the standby's data"
  docker exec supabase-db pg_dump -U supabase_admin -d postgres --schema=auth --data-only --format=custom > "$out/logins.dump"
  docker exec supabase-db pg_dump -U supabase_admin -d postgres --schema=storage --data-only --format=custom > "$out/files-list.dump"
  [ -f "$LIVE_FLAG" ] && cp "$LIVE_FLAG" "$out/in-use-since.txt"
  lsql -c "select cron.unschedule(jobid) from cron.job" >/dev/null 2>&1
  docker rm -f emon-tunnel-quick >/dev/null 2>&1
  rm -f "$LIVE_FLAG" "$BASE/tunnel-url.txt" "$STATUS_DIR/down-count"
  # copies stay off until the standby's work is on the live server, so it is not replaced before then
  touch "$STATUS_DIR/HOLD"
  write_status
  echo
  echo "  Switched back: the portal and the apps use the live server again within about a minute."
  echo "  The standby's data is saved in $out"
  echo "  IMPORTANT: sales, payments and other changes made on the standby are NOT on the live server yet."
  echo "  Ask for help to bring them over. Until then the copies are paused; afterwards run: sudo emon-standby resume"
  echo
}

# Every minute (emon-standby-watch.timer): is the live server answering? This PC is the only judge, so the portal never
# has half the staff on one server and half on the other. It only counts a minute as "down" when this PC's own internet
# works (Cloudflare answers) but the live server does not answer at all, or answers with a server error.
watch() {
  mkdir -p "$STATUS_DIR"
  [ -f "$LIVE_FLAG" ] && { start_tunnel; echo "standby in use" > "$STATUS_DIR/watch.txt"; return 0; }
  local now; now=$(TZ=Asia/Manila date '+%Y-%m-%d %H:%M')
  if ! curl -fsS -o /dev/null -m 10 "$INTERNET_CHECK_URL"; then
    echo "$now: this PC has no internet (not counted)" > "$STATUS_DIR/watch.txt"; return 0
  fi
  case "$CLOUD_URL" in
    https://*.supabase.co|https://*.supabase.co/) ;;
    *) echo "$now: CLOUD_URL in $SETTINGS is not a Supabase address (not counted)" | tee "$STATUS_DIR/watch.txt" >> "$BASE/logs/watch.log"
       rm -f "$STATUS_DIR/down-count"; return 0 ;;
  esac
  local key; key=$(sed -nE 's/.*supabaseKey:[[:space:]]*"([^"]*)".*/\1/p' "$BASE/portal/public/config.js" 2>/dev/null | head -n1)
  local a r; a=$(curl -s -o /dev/null -w '%{http_code}' -m 20 "$CLOUD_URL/auth/v1/health" -H "apikey: $key")
  r=$(curl -s -o /dev/null -w '%{http_code}' -m 20 "$CLOUD_URL/rest/v1/" -H "apikey: $key")
  local n=0
  # down only when BOTH the login service and the data service give no answer or a server error
  if { [ "$a" -ge 200 ] 2>/dev/null && [ "$a" -lt 500 ]; } || { [ "$r" -ge 200 ] 2>/dev/null && [ "$r" -lt 500 ]; }; then
    rm -f "$STATUS_DIR/down-count"
    echo "$now: OK" > "$STATUS_DIR/watch.txt"
    start_tunnel
    return 0
  fi
  n=$(( $(cat "$STATUS_DIR/down-count" 2>/dev/null || echo 0) + 1 )); echo "$n" > "$STATUS_DIR/down-count"
  echo "$now: NOT ANSWERING for $n minute(s) (login $a, data $r)" | tee "$STATUS_DIR/watch.txt" >> "$BASE/logs/watch.log"
  if [ "$AUTO_SWITCH" = yes ] && [ "$n" -ge "$SWITCH_AFTER_MINUTES" ] && [ ! -f "$STATUS_DIR/HOLD" ]; then
    if ! standby_ready; then
      echo "$now: NOT switched: the standby has no good copy yet" | tee "$STATUS_DIR/watch.txt" >> "$BASE/logs/watch.log"; return 0
    fi
    go_live "the live server did not answer for $n minutes" >> "$BASE/logs/watch.log" 2>&1
  fi
}

# Settings are written with python (a password or key may hold any character); this script already runs as root.
save_setting() {
  V="$2" python3 -c 'import os,re,sys
f,k=sys.argv[1],sys.argv[2]; v=os.environ["V"]; s=open(f).read()
s=re.sub(r"(?m)^"+k+r"=.*$", lambda m: k+"="+v, s) if re.search(r"(?m)^"+k+"=", s) else s.rstrip("\n")+"\n"+k+"="+v+"\n"
open(f,"w").write(s)' "$SETTINGS" "$1"
}

db_ok() { CLOUD_DB_URL=$1 cloud psql -X -Atc "select 1" 2>&1 | tail -n1; }
key_ok() { curl -s -o /dev/null -m 20 -w '%{http_code}' "$CLOUD_URL/storage/v1/bucket" -H "apikey: $1" -H "Authorization: Bearer $1"; }

# Asks only for the database PASSWORD and builds the Session pooler address itself (user postgres.<project>, the
# Singapore pooler), then checks it really connects before saving.
set_database() {
  wait_db || start
  local ref region; ref=$(printf '%s' "$CLOUD_URL" | sed -nE 's#^https://([a-z0-9]+)\.supabase\.co.*#\1#p')
  region=$(getv "$SETTINGS" DB_REGION); region=${region:-ap-southeast-1}
  [ -n "$ref" ] || die "CLOUD_URL in $SETTINGS is not a Supabase address (https://<project>.supabase.co)"
  local pw enc u h r
  for _ in 1 2 3; do
    echo "Supabase database password (Supabase > Project Settings > Database; if you don't know it, use"
    read -rsp "Reset database password there first). It stays hidden while you type: " pw < /dev/tty; echo
    enc=$(P="$pw" python3 -c 'import os,urllib.parse; print(urllib.parse.quote(os.environ["P"], safe=""))')
    for h in aws-0 aws-1; do
      u="postgresql://postgres.$ref:$enc@$h-$region.pooler.supabase.com:5432/postgres?sslmode=require"
      r=$(db_ok "$u")
      if [ "$r" = 1 ]; then save_setting CLOUD_DB_URL "$u"; CLOUD_DB_URL=$u; say "Live database: connected and saved"; return 0; fi
      case "$r" in *password*) break ;; esac # the right server, the wrong password: no need to try the other
    done
    say "Could not connect: ${r##*FATAL: }"
  done
  die "the live database password was not accepted 3 times"
}

set_key() {
  local k c
  for _ in 1 2 3; do
    echo "Supabase > Project Settings > API Keys > Secret keys > copy the key (sb_secret_...)."
    read -rsp "Paste the key here (it stays hidden): " k < /dev/tty; echo
    k=$(printf '%s' "$k" | tr -d '[:space:]')
    c=$(key_ok "$k")
    if [ "$c" = 200 ]; then save_setting CLOUD_SERVICE_KEY "$k"; CLOUD_SERVICE_KEY=$k; say "Secret key: works and saved"; return 0; fi
    say "That key did not work (answer $c). Copy the whole secret key and try again."
  done
  die "the secret key was not accepted 3 times"
}

# install.sh: ask again only for what does not work
check_settings() {
  if [ "$(db_ok "$CLOUD_DB_URL")" = 1 ]; then say "Live database: connected"; else set_database; fi
  if [ "$(key_ok "$CLOUD_SERVICE_KEY")" = 200 ]; then say "Secret key: works"; else set_key; fi
}

resume() {
  rm -f "$STATUS_DIR/HOLD"
  say "Copies switched on again. The next copy replaces the standby with the live server."
}

case "${1:-status}" in
  status) status ;;
  copy) if [ -f "$STATUS_DIR/HOLD" ]; then say "Copies are paused after a switch-over (run 'emon-standby resume' when the standby's work is on the live server)"
        elif [ -f "$BASE/mirror/last.json" ]; then update_portal; emon-mirror sync
        else copy; fi ;;
  full-copy) full_copy ;;
  write-status) write_status ;;
  go-live) go_live "by hand" "${2:-}" ;;
  go-back) go_back ;;
  resume) resume ;;
  watch) watch ;;
  set-database) set_database ;;
  set-key) set_key ;;
  check-settings) check_settings ;;
  setup-address) start; setup_address ;;
  start) start; say "Standby started"; ;;
  stop) docker rm -f emon-tunnel emon-tunnel-quick >/dev/null 2>&1; dc down; say "Standby stopped" ;;
  update-portal) update_portal ;;
  logs) ls -1t "$BASE"/logs/copy-*.log 2>/dev/null | head -n1 | xargs -r cat; tail -n 20 "$BASE/logs/watch.log" 2>/dev/null ;;
  *) sed -n '2,11p' "$0" | sed 's/^# \{0,1\}//'; exit 1 ;;
esac
