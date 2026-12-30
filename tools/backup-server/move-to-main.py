#!/usr/bin/env python3
"""EMON OVERRUNS: bring the records that were entered on the standby (the server PC) over to the main Supabase server.

  sudo python3 move-to-main.py check  <commit>   compare the two servers and rehearse the move. Nothing is kept on the
                                                 main server (the rehearsal is rolled back), staff can keep working.
  sudo python3 move-to-main.py move   <commit>   the real move: staff are paused for some minutes, then the portal and
                                                 the apps use the main server again.
                                                 (more SQL numbers may follow the commit, when the PC got more files)
  sudo python3 move-to-main.py unfreeze          only after a power cut in the middle of "move": staff work on the PC again

How it works. Three sets of rows are compared, column by column: the last copy that the standby started from ("before"),
the main server now, and the PC now. What changed on one side only is taken from that side. When both sides changed the
same value of the same record, the later time wins for times; anything else is a CONFLICT and the move does not start.
On the main server everything is ONE transaction: the missing SQL files, all rows, the checks. If anything fails, nothing
of it stays. The portal is only switched back after the main server was read again and holds every record.
"""
import fcntl, json, os, re, signal, subprocess, sys, tempfile, time, urllib.error, urllib.parse, urllib.request
from collections import Counter

BASE = os.environ.get("EMON_STANDBY_DIR", "/opt/emon-standby")
RAW = os.environ.get("EMON_RAW", "https://raw.githubusercontent.com/EmonOverrunsinc/EMON_OVERRUNS_E-PORTAL")
API = os.environ.get("EMON_API", "https://api.github.com/repos/EmonOverrunsinc/EMON_OVERRUNS_E-PORTAL/contents/supabase")
LOCAL_API = os.environ.get("EMON_LOCAL_API", "http://127.0.0.1:8000")
DB = "supabase-db"
SQL_FILES = ["343", "349", "350", "351", "352", "353"]  # run only on the PC while the main server was away
AUTH_TABLES = ["users", "identities", "mfa_factors", "webauthn_credentials"]  # not the sessions: staff sign in again
# the standby stores '' where the main server may have NULL (see load_logins in standby.sh)
EMPTY_IS_NULL = {"confirmation_token", "recovery_token", "email_change_token_new", "email_change_token_current",
                 "email_change", "phone_change", "phone_change_token", "reauthentication_token"}
NOT_APP = "'information_schema','auth','storage','extensions','graphql','graphql_public','realtime','supabase_functions','supabase_migrations','vault','pgsodium','pgsodium_masks','net','cron','pgbouncer','pgmq','emon_import','topology','tiger','tiger_data'"
STATUS = BASE + "/status"
frozen = False


def say(t): print(time.strftime("%H:%M:%S", time.gmtime(time.time() + 8 * 3600)), "", t, flush=True)


class Stop(Exception): pass


def setting(path, key):
    v = ""
    for line in open(path, encoding="utf-8"):
        if line.startswith(key + "="): v = line[len(key) + 1:].strip()
    return v


def cloud_url():
    u = setting(BASE + "/settings.txt", "CLOUD_DB_URL")
    if not u: raise Stop("the main server's database address is not saved (sudo emon-standby set-database)")
    if "sslmode=" not in u and ".supabase.co" in u: u += ("&" if "?" in u else "?") + "sslmode=require"
    return u


def run(cmd, inp=None, out=None, what="", check=True):
    r = subprocess.run(cmd, stdin=inp or subprocess.DEVNULL, stdout=out or subprocess.PIPE, stderr=subprocess.PIPE)
    if check and r.returncode:
        err = r.stderr.decode("utf-8", "replace").strip().splitlines()
        raise Stop(f"{what}: {err[-1] if err else 'no answer'}")
    return r


def local(*args, **k): return run(["docker", "exec", "-i", "-e", "PGTZ=UTC", DB, args[0], "-U", "supabase_admin", "-d", "postgres", *args[1:]], **k)


def cloud(*args, **k):
    # the password goes in through a private file, so it never shows in the list of running programs
    fd, env = tempfile.mkstemp()
    try:
        os.write(fd, f"U={cloud_url()}\nPGTZ=UTC\nPGCONNECT_TIMEOUT=20\n".encode()); os.close(fd)
        return run(["docker", "exec", "-i", "--env-file", env, DB, "sh", "-c", 't=$1; shift; exec "$t" "$U" "$@"', "--", *args], **k)
    finally: os.unlink(env)


def rows_of(r): return [l.split("\t") for l in r.stdout.decode("utf-8", "surrogateescape").split("\n") if l]
def q(side, sql, what): return rows_of(side("psql", "-X", "-q", "-At", "-F", "\t", "-c", sql, what=what))


# ---------- reading the three sets ----------
COPY = re.compile(r'^COPY ((?:"(?:[^"]|"")+"|\w+)\.(?:"(?:[^"]|"")+"|\w+)) \((.*)\) FROM stdin;$')
SETVAL = re.compile(r"^SELECT pg_catalog\.setval\('(.+)', (\d+), (true|false)\);$")


def read_dump(path):
    """{table: (columns, [row, ...])}, {sequence: (value, called)} out of a pg_dump file"""
    tables, seqs, cur = {}, {}, None
    p = subprocess.Popen(["docker", "exec", "-i", DB, "pg_restore", "--data-only", "-f", "-"], stdin=open(path, "rb"), stdout=subprocess.PIPE)
    for raw in p.stdout:
        line = raw.decode("utf-8", "surrogateescape").rstrip("\n")
        if cur is not None:
            if line == "\\.": cur = None
            else: cur.append(tuple(line.split("\t")))
            continue
        m = COPY.match(line)
        if m:
            cur = []; tables[m[1]] = (re.findall(r'"(?:[^"]|"")+"|\w+', m[2]), cur); continue
        m = SETVAL.match(line)
        if m: seqs[m[1]] = (int(m[2]), m[3])
    if p.wait() or cur is not None: raise Stop(f"the copy {path} cannot be read")
    return tables, seqs


def snapshot(side, name, out):
    schemas = [r[0] for r in q(side, f"select nspname from pg_namespace where nspname !~ '^(pg_|_)' and nspname not in ({NOT_APP})", name)]
    if "public" not in schemas: raise Stop(f"{name}: the tables of EMON OVERRUNS were not found")
    args = [f"--schema={s}" for s in schemas]
    for f, a in (("app", args), ("logins", ["--schema=auth", "--data-only", "--exclude-table-data=auth.audit_log_entries"])):
        with open(f"{out}/{f}.dump", "wb") as fh: side("pg_dump", *a, "--format=custom", "--no-owner", out=fh, what=name)
    return load(f"{out}/app.dump", f"{out}/logins.dump")


def load(app, logins):
    t, s = read_dump(app); a, _ = read_dump(logins)
    for n in AUTH_TABLES:
        if "auth." + n in a:
            cols, rows = a["auth." + n]
            fix = [i for i, c in enumerate(cols) if c in EMPTY_IS_NULL]
            if fix: rows = [tuple("" if i in fix and v == "\\N" else v for i, v in enumerate(r)) for r in rows]
            t["auth." + n] = (cols, rows)
    return t, s


def before_dir():
    """the copy the standby started from, and proof that it is that one"""
    try: ok = open(BASE + "/last-copy-ok.txt").read().split(None, 1)[1].strip()
    except (OSError, IndexError): raise Stop("the time of the last good copy is not known")
    d = f"{BASE}/backups/{ok[:10]}"
    if not os.path.exists(d + "/database.dump"): raise Stop(f"the copy of {ok} is not there any more ({d})")
    made = os.path.getmtime(d + "/database.dump")
    import calendar
    age = calendar.timegm(time.strptime(ok, "%Y-%m-%d %H:%M")) - 8 * 3600 - made
    if not -120 < age < 7200: raise Stop(f"the copy in {d} is not the one of {ok} that the PC started from")
    return d, ok


# ---------- joining them ----------
def merge(before, main, pc, keys, times):
    """rows the main server must hold: {table: [(columns, [row])]}, a report and the conflicts"""
    target, report, conflicts = {}, [], []
    for t, (pcols, prows) in pc.items():
        auth = t.startswith("auth.")
        if auth and t not in main: continue
        mcols, mrows = main.get(t, (pcols, [])); bcols, brows = before.get(t, (mcols, []))
        key = keys.get(t)
        if not key or not all(k in pcols and k in mcols and k in bcols for k in key):
            # no key: whole rows, compared over the columns that all have
            if mcols != pcols and mrows: conflicts.append((t, "table without a key has other columns", len(mrows)))
            extra = list((Counter(mrows) - Counter(brows)).elements()) if mcols == bcols == pcols else []
            gone = Counter(brows) - Counter(mrows) if mcols == bcols == pcols else Counter()
            keep = list((Counter(prows) - gone).elements())
            # a row added alike on both sides is one row
            extra = list((Counter(extra) - Counter(keep)).elements())
            target[t] = [(pcols, keep + extra)]
            new = sum((Counter(prows) - Counter(brows)).values()) if pcols == bcols else len(prows)
            if new or extra or gone: report.append((t, new, 0, 0, len(extra), 0, sum(gone.values())))
            continue
        def index(cols, rows): return {tuple(r[cols.index(k)] for k in key): r for r in rows}
        P, M, B = index(pcols, prows), index(mcols, mrows), index(bcols, brows)
        ip, im, ib = ({c: i for i, c in enumerate(x)} for x in (pcols, mcols, bcols))
        cols = [c for c in mcols] if auth else list(pcols)  # logins: the main server's own columns
        full, part = [], {}
        pa = pu = pd = ma = mu = md = 0
        def emit(names, row):
            if names == cols: full.append(tuple(row))
            else: part.setdefault(tuple(names), []).append(tuple(row))
        for k in list(P) + [k for k in M if k not in P]:
            p, m, b = P.get(k), M.get(k), B.get(k)
            if p is None:
                if b is not None:  # deleted on the PC
                    pd += 1
                    if any(m[im[c]] != b[ib[c]] for c in mcols if c in ib and not (t, c) in times): conflicts.append((t, "deleted on the PC, changed on the main server", 1))
                    continue
                ma += 1; names = [c for c in cols if c in im]; emit(names, [m[im[c]] for c in names]); continue
            if m is None:
                if b is not None:  # deleted on the main server
                    if all(p[ip[c]] == b[ib[c]] for c in pcols if c in ib): md += 1; continue
                    conflicts.append((t, "deleted on the main server, changed on the PC", 1))
                else: pa += 1
                names = [c for c in cols if c in ip]; emit(names, [p[ip[c]] for c in names]); continue
            row, names, ch_p, ch_m = [], [], False, False
            for c in cols:
                if c not in ip and c not in im: continue
                names.append(c)
                if c not in im: row.append(p[ip[c]]); ch_p = ch_p or b is None; continue
                if c not in ip: row.append(m[im[c]]); continue
                pv, mv = p[ip[c]], m[im[c]]
                if pv == mv: row.append(pv); continue
                bv = b[ib[c]] if b is not None and c in ib else None
                if mv == bv: row.append(pv); ch_p = True
                elif pv == bv: row.append(mv); ch_m = True
                elif (t, c) in times: row.append(max((v for v in (pv, mv) if v != "\\N"), default="\\N")); ch_p = ch_m = True
                else: conflicts.append((t, f"column {c} changed on both", 1)); row.append(pv); ch_p = ch_m = True
            pu += ch_p; mu += ch_m
            emit(names, row)
        target[t] = [(cols, full)] + [(list(n), r) for n, r in part.items()]
        if pa or pu or pd or ma or mu or md: report.append((t, pa, pu, pd, ma, mu, md))
    for t in main:
        if t not in pc and t in before and Counter(main[t][1]) != Counter(before[t][1]): conflicts.append((t, "table is not on the PC", len(main[t][1])))
    return target, report, conflicts


# ---------- the one transaction on the main server ----------
SHAPE = r"""select 'function', p.oid::regprocedure::text, md5(replace(pg_get_functiondef(p.oid), chr(13), '')) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname in ('public', 'private') and p.prokind = 'f' and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')
 union all select 'column', format('%s.%s.%s', table_schema, table_name, column_name), data_type || is_nullable || is_generated from information_schema.columns where table_schema in ('public', 'private')
 union all select 'rule', format('%s.%s: %s', schemaname, tablename, policyname), md5(cmd || roles::text || regexp_replace(coalesce(qual, '') || coalesce(with_check, ''), ' AS \w+\)', ')', 'g')) from pg_policies where schemaname in ('public', 'private', 'storage')
 union all select 'trigger', format('%s: %s', tgrelid::regclass, tgname), tgenabled::text || md5(pg_get_triggerdef(t.oid)) from pg_trigger t join pg_class c on c.oid = t.tgrelid join pg_namespace n on n.oid = c.relnamespace
  where not tgisinternal and n.nspname in ('public', 'private')"""

ORPHANS = """do $chk$ declare r record; bad bigint; n int := 0; begin
  for r in select c.conname, c.conrelid::regclass::text child, c.confrelid::regclass::text parent,
      string_agg(format('p.%I = c.%I', pa.attname, ca.attname), ' and ' order by k.i) link,
      string_agg(format('c.%I is not null', ca.attname), ' and ' order by k.i) filled
    from pg_constraint c join pg_namespace n on n.oid = c.connamespace
    cross join lateral unnest(c.conkey, c.confkey) with ordinality k(ck, pk, i)
    join pg_attribute ca on ca.attrelid = c.conrelid and ca.attnum = k.ck join pg_attribute pa on pa.attrelid = c.confrelid and pa.attnum = k.pk
    where c.contype = 'f' and n.nspname in ('public', 'private') group by c.oid, c.conname, c.conrelid, c.confrelid loop
    execute format('select count(*) from %s c where %s and not exists (select 1 from %s p where %s)', r.child, r.filled, r.parent, r.link) into bad;
    if bad > 0 then raise exception 'BROKEN LINK: % rows of % point to a missing row of % (%)', bad, r.child, r.parent, r.conname; end if;
  end loop; end $chk$;"""


def fetch(url):
    with urllib.request.urlopen(url, timeout=60) as r: return r.read()


def missing_sql(commit):
    names = [f["name"] for f in json.loads(fetch(f"{API}?ref={commit}"))]
    out = []
    for n in SQL_FILES:
        name = next((x for x in names if x.startswith(n + "_") and x.endswith(".sql")), None)
        if not name: raise Stop(f"SQL {n} was not found")
        text = fetch(f"{RAW}/{commit}/supabase/{name}").decode("utf-8").replace("\r", "")
        out.append(f"\\echo - {name}\n" + re.sub(r"(?im)^(begin|commit);\s*$", "", text) + "\n")
    return "".join(out)


def build(path, sql, target, seqs, real):
    with open(path, "w", encoding="utf-8", errors="surrogateescape", newline="\n") as f:
        w = f.write
        w("\\set ON_ERROR_STOP on\nbegin;\nset local statement_timeout = 0; set local lock_timeout = '30s'; set local idle_in_transaction_session_timeout = 0; set client_min_messages = warning;\n")
        w("set local search_path = public, extensions;\n" + sql)
        # no triggers while the rows go in: no messages to customers, no changed dates, no second ledger lines
        w("set local session_replication_role = replica;\nset local search_path = '';\n")
        for t in target: w(f"delete from {t};\n")
        for t, blocks in target.items():
            for cols, rows in blocks:
                if not rows: continue
                w(f"copy {t} ({', '.join(cols)}) from stdin;\n")
                for r in rows: w("\t".join(r) + "\n")
                w("\\.\n")
            n = sum(len(r) for _, r in blocks)
            w(f"do $c$ begin if (select count(*) from {t}) <> {n} then raise exception 'COUNT: {t.replace(chr(39), '')} does not hold {n} rows'; end if; end $c$;\n")
        w("set local session_replication_role = origin;\nset local search_path = public, extensions;\n" + ORPHANS + "\n")
        w("\\echo SHAPE\n" + SHAPE + ";\n\\echo SHAPE-END\n")
        if real:
            for s, (v, called) in seqs.items(): w(f"select 'seq' from pg_catalog.setval('{s}', {v}, {called});\n")
            w("notify pgrst, 'reload schema';\ncommit;\n\\echo COMMITTED\n")
        else: w("rollback;\n\\echo REHEARSED\n")


def apply(path, real):
    with open(path, "rb") as fh: r = cloud("psql", "-X", "-q", "-At", "-F", "\t", inp=fh, check=False)
    out = r.stdout.decode("utf-8", "replace"); err = r.stderr.decode("utf-8", "replace").strip()
    if "NOT READY" in out: raise Stop("a SQL file says NOT READY: " + next(l for l in out.splitlines() if "NOT READY" in l))
    if r.returncode or ("COMMITTED" if real else "REHEARSED") not in out:
        # the message only, not the lines with the record's own values
        raise Stop("the main server did not accept it: " + "\n".join(l for l in err.splitlines() if re.search("ERROR|FATAL|could not|CONTEXT: +COPY [^:]*$", l))[:600])
    return {tuple(l.split("\t")) for l in out.split("SHAPE\n", 1)[1].split("SHAPE-END", 1)[0].splitlines() if l}


# ---------- uploaded files ----------
FILES_SQL = "select bucket_id, name, coalesce(metadata->>'size', ''), coalesce(metadata->>'mimetype', ''), updated_at > {since}, coalesce(owner_id, '') from storage.objects where metadata is not null"


def files_todo(since, copied):
    s, c = ("'" + x.replace("'", "") + "+08'::timestamptz" for x in (since, copied))
    here = {(r[0], r[1]): r[2:] for r in q(local, FILES_SQL.format(since=s), "files of the PC")}
    there = {(r[0], r[1]): r[2:] for r in q(cloud, FILES_SQL.format(since=c), "files of the main server")}
    todo = [k for k, r in here.items() if k not in there or (r[2] == "t" and r[0] != there[k][0])]
    both = [k for k in todo if k in there and there[k][2] == "t"]
    return here, todo, both


def send_files(here, todo):
    lk, ck = setting(BASE + "/supabase/.env", "SERVICE_ROLE_KEY"), setting(BASE + "/settings.txt", "CLOUD_SERVICE_KEY")
    url = setting(BASE + "/settings.txt", "CLOUD_URL").rstrip("/")
    for b, n in todo:
        p = f"/storage/v1/object/{urllib.parse.quote(b)}/{urllib.parse.quote(n)}"
        for attempt in range(4):
            try:
                with urllib.request.urlopen(urllib.request.Request(LOCAL_API + p, headers={"apikey": lk, "Authorization": "Bearer " + lk}), timeout=120) as r: data = r.read()
                urllib.request.urlopen(urllib.request.Request(url + p, data=data, method="POST", headers={"apikey": ck, "Authorization": "Bearer " + ck,
                    "x-upsert": "true", "Content-Type": here[(b, n)][1] or "application/octet-stream"}), timeout=120).close()
                break
            except (urllib.error.URLError, OSError) as e:
                if attempt == 3: raise Stop(f"a file could not be moved ({b}): {e}")
                time.sleep(3 * (attempt + 1))
    own = [(b, n, here[(b, n)][3]) for b, n in todo if here[(b, n)][3]]
    if own:  # whose file it is (needed by the rule that people may change their own files)
        lit = lambda v: "'" + v.replace("'", "''") + "'"
        cloud("psql", "-X", "-q", "-v", "ON_ERROR_STOP=1", "-c", "update storage.objects o set owner_id = v.w, owner = v.w::uuid from (values " +
              ",".join(f"({lit(b)},{lit(n)},{lit(w)})" for b, n, w in own) + ") v(b, n, w) where o.bucket_id = v.b and o.name = v.n", what="owners of the files")


# ---------- pausing the staff ----------
def freeze():
    """The API closes (503) because LIVE is away; /standby-status still says the PC is in use, so nobody moves to the
    main server yet. HOLD stops the automatic copy and switch."""
    global frozen
    open(STATUS + "/HOLD", "a").close(); frozen = True
    os.rename(STATUS + "/LIVE", STATUS + "/LIVE.paused"); time.sleep(5)


def unfreeze():
    global frozen
    if os.path.exists(STATUS + "/LIVE.paused"): os.rename(STATUS + "/LIVE.paused", STATUS + "/LIVE")
    frozen = False
    # normally still "in use"; not when the switch back stopped halfway
    try: on = json.load(open(STATUS + "/standby-status.json")).get("active")
    except (OSError, ValueError): on = False
    if not on: subprocess.run([os.environ.get("EMON_STANDBY_BIN", "/usr/local/bin/emon-standby"), "start"], stdout=subprocess.DEVNULL)


def main():
    what = sys.argv[1] if len(sys.argv) > 1 else ""
    if what == "unfreeze": unfreeze(); print("Staff work on this PC again."); return
    if what not in ("check", "move") or len(sys.argv) < 3: print(__doc__); sys.exit(1)
    real, commit = what == "move", sys.argv[2]
    SQL_FILES.extend(n for n in sys.argv[3:] if n not in SQL_FILES)  # later SQL files that also ran on the PC only
    if os.path.exists(STATUS + "/LIVE.paused"): raise Stop("a move was cut off before. Run the same line with the word unfreeze first")
    if not os.path.exists(STATUS + "/LIVE"): raise Stop("this PC is not in use now, so there is nothing to move")
    lock = open(BASE + "/copy.lock", "w")
    for _ in range(60):
        try: fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB); break
        except OSError: time.sleep(5)
    else: raise Stop("a copy is running; try again in a few minutes")
    os.umask(0o077)
    since = open(STATUS + "/LIVE").read().strip()
    say("1/6  Connecting to the main server...")
    if q(cloud, "select 1", "the main server does not answer") != [["1"]]: raise Stop("the main server does not answer")
    sql = missing_sql(commit); bdir, copied = before_dir()
    out = f"{BASE}/move-{time.strftime('%Y-%m-%d_%H%M%S', time.gmtime(time.time() + 8 * 3600))}"
    for d in ("", "/main", "/pc", "/main-after"): os.mkdir(out + d)
    if real: say("     Staff are paused from now on."); freeze()
    say("2/6  Saving both servers to " + out)
    M, mseq = snapshot(cloud, "main server", out + "/main"); P, pseq = snapshot(local, "server PC", out + "/pc")
    B, _ = load(bdir + "/database.dump", bdir + "/logins.dump")
    say("3/6  Comparing...")
    keys, times = {}, set()
    for t, c in q(local, "select format('%I.%I', n.nspname, c.relname), quote_ident(a.attname) from pg_index i join pg_class c on c.oid = i.indrelid join pg_namespace n on n.oid = c.relnamespace join pg_attribute a on a.attrelid = c.oid and a.attnum = any(i.indkey) where i.indisprimary", "keys"): keys.setdefault(t, []).append(c)
    for t, c in q(local, "select format('%I.%I', n.nspname, c.relname), quote_ident(a.attname) from pg_attribute a join pg_class c on c.oid = a.attrelid join pg_namespace n on n.oid = c.relnamespace where c.relkind = 'r' and a.attnum > 0 and a.atttypid in ('timestamptz'::regtype, 'timestamp'::regtype)", "columns"): times.add((t, c))
    target, report, conflicts = merge(B, M, P, keys, times)
    seqs = {s: max(v, mseq.get(s, (0, "false"))) for s, v in pseq.items()}
    here, todo, both = files_todo(since, copied)
    print(f"\n  Both servers were the same at {copied}. This PC is in use since {since}.\n")
    print(f"  {'table':42}{'--- on this PC ---':>24}{'-- on the main server --':>28}\n  {'':42}{'new':>8}{'changed':>8}{'deleted':>8}{'new':>12}{'changed':>8}{'deleted':>8}")
    for r in sorted(report): print(f"  {r[0]:42}{r[1]:>8}{r[2]:>8}{r[3]:>8}{r[4]:>12}{r[5]:>8}{r[6]:>8}")
    print(f"\n  Uploaded files to move: {len(todo)}")
    grouped = Counter()
    for t, w, n in conflicts: grouped[(t, w)] += n
    if both: grouped[("uploaded files", "changed on both")] += len(both)
    for (t, w), n in sorted(grouped.items()): print(f"  CONFLICT  {t}: {w} ({n})")
    print(flush=True)
    if real and grouped: raise Stop("there are conflicts (see above)")
    plan = out + "/plan.sql"
    say("4/6  " + ("Moving the uploaded files..." if real else "Rehearsing on the main server (nothing is kept)..."))
    if real: send_files(here, todo)
    if real: say("5/6  Moving the records, all in one step...")
    build(plan, sql, target, seqs, real)
    try: shape = apply(plan, real)
    finally: os.unlink(plan)
    mine = {tuple(r) for r in q(local, "set search_path = public, extensions; " + SHAPE, "functions of the PC")}
    diff = sorted({(k, n) for k, n, _ in shape ^ mine})
    for k, n in diff[:40]: print(f"  DIFFERENT  {k} {n}")
    if len(diff) > 40: print(f"  ... and {len(diff) - 40} more")
    if not real:
        print(f"\nCHECK DONE. Nothing was changed. {sum(len(r) for b in target.values() for _, r in b)} rows in {len(target)} tables fit the main server; "
              f"{sum(grouped.values())} conflicts, {len(diff)} differences.\nDo NOT run go-back, resume or copy. Send this whole message to Claude.")
        return
    say("6/6  Reading the main server again to check every record...")
    A, _ = snapshot(cloud, "main server", out + "/main-after")
    lost = 0
    for t, blocks in target.items():
        cols, rows = A.get(t, ([], []))
        for names, want in blocks:
            if not all(c in cols for c in names): lost += len(want); continue
            ix = [cols.index(c) for c in names]
            n = sum((Counter(want) - Counter(tuple(r[i] for i in ix) for r in rows)).values())
            if n: print(f"  NOT THE SAME  {t}: {n}")
            lost += n
    if lost: raise Stop(f"{lost} records on the main server are not the same as they should be")
    _, left, _ = files_todo(since, copied)
    if left: raise Stop(f"{len(left)} uploaded files are missing on the main server")
    say("Every record and file is on the main server. Switching back...")
    # LIVE stays away: go-back closes the PC for the staff and pauses the copies (HOLD)
    fcntl.flock(lock, fcntl.LOCK_UN)
    r = subprocess.run([os.environ.get("EMON_STANDBY_BIN", "/usr/local/bin/emon-standby"), "go-back"], stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
    st = json.load(open(STATUS + "/standby-status.json"))
    if r.returncode or st.get("active"): raise Stop("the records are on the main server, but the switch back did not work")
    globals()["frozen"] = False; os.unlink(STATUS + "/LIVE.paused")
    print("\nALL DONE. EMON OVERRUNS uses the main server again within a minute. Staff sign in again.\nDo NOT run resume or copy yet. Send this whole message to Claude.")


if __name__ == "__main__":
    if os.geteuid(): sys.exit("Start it with sudo.")
    def cut(*_): raise Stop("it was stopped by hand")
    for s in (signal.SIGINT, signal.SIGTERM, signal.SIGHUP): signal.signal(s, cut)
    try: main()
    except Exception as e:
        msg = str(e) if isinstance(e, Stop) else f"{type(e).__name__}: {e}"
        was = frozen
        if frozen: unfreeze()
        print(f"\nSTOPPED: {msg}\n" + ("Staff work on this PC again, nothing is lost. " if was else "") + "Do NOT run go-back, resume or copy. Send this whole message to Claude.")
        sys.exit(1)
