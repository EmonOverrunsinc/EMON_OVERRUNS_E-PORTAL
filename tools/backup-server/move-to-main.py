#!/usr/bin/env python3
"""EMON OVERRUNS: bring the records that were entered on the standby (the server PC) over to the main Supabase server.

  sudo python3 move-to-main.py check  <commit>   compare the two servers and rehearse the move. Nothing is kept on the
                                                 main server (the rehearsal is rolled back), staff can keep working.
  sudo python3 move-to-main.py move   <commit>   the real move: staff are paused for some minutes, all records are put
                                                 on both servers, then the portal and the apps use Supabase
                                                 and every change goes to this PC every 5 minutes.
                                                 (more SQL numbers may follow the commit, when the PC got more files)
  sudo emon-mirror status                        after the move: when was the last regular copy (every 5 minutes)
  sudo emon-mirror sync                          the regular copy now: the server in use -> the other one
  sudo emon-mirror back                          the PC took over and Supabase is well again: bring the last records to
                                                 Supabase and switch the staff back to it
  sudo python3 move-to-main.py unfreeze          only after a power cut in the middle of "move": staff work on the PC again

How it works. Three sets of rows are compared, column by column: the last copy that the standby started from ("before"),
the main server now, and the PC now. What changed on one side only is taken from that side. When both sides changed the
same value of the same record, the later time wins for times; anything else is a CONFLICT and the move does not start.
Running numbers (1, 2, 3 ... in logs and notifications) were given out on both servers: there the main server's own new
records get the next free numbers, so both are kept. A shop's sales day entered on both servers is shown side by side,
and the person chooses which one stays:  sales=pc | sales=main   and   expenses=pc | expenses=main | expenses=both
(written after the commit; before the choice, check rehearses with sales=pc expenses=both). The record that does not stay is still in the saved copies of both servers.
On the main server everything is ONE transaction: the missing SQL files, all rows, the checks. If anything fails, nothing
of it stays. The portal is only switched back after the main server was read again and holds every record.
"""
import contextlib, fcntl, hashlib, io, json, os, re, signal, subprocess, sys, tempfile, time, urllib.error, urllib.parse, urllib.request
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
def renumber(before, main, pc, counters):
    """records that got the same running number on both servers are two records: the main server's gets a free number.
    {table: how many}; main is changed in place"""
    done = {}
    for t, k in counters.items():
        if t not in main or t not in pc or k not in main[t][0] or k not in pc[t][0]: continue
        (mc, mr), (pc_, pr) = main[t], pc[t]
        bc, br = before.get(t, ([k], []))
        im, ip, ib = mc.index(k), pc_.index(k), bc.index(k)
        old = {r[ib] for r in br}; here = {r[ip]: r for r in pr if r[ip] not in old}
        same = [c for c in mc if c in pc_]
        free = max([int(r[ip]) for r in pr] + [int(r[im]) for r in mr] + [0]); out = []
        for r in sorted(mr, key=lambda r: int(r[im])):
            p = here.get(r[im])
            if r[im] not in old and p and any(r[mc.index(c)] != p[pc_.index(c)] for c in same):
                free += 1; r = r[:im] + (str(free),) + r[im + 1:]; done[t] = done.get(t, 0) + 1
            out.append(r)
        main[t] = (mc, out)
    return done


def shop_days(before, main, pc, choice):
    """a shop's day that was entered on both servers. Shows both, and takes out the one that was not chosen.
    Returns the conflicts that still need a choice"""
    open_, S, X, A, C = [], "public.outlet_sales", "public.outlet_expenses", "public.attachments", "public.sales_checks"
    if S not in main or S not in pc: return open_
    dicts = lambda d, t: [dict(zip(d[t][0], r)) for r in d[t][1]] if t in d else []
    names = {o["id"]: o.get("name", "?") for o in dicts(pc, "public.outlets")}
    def new(d, t):
        old = {r["id"] for r in dicts(before, t)}
        return [r for r in dicts(d, t) if r["id"] not in old]
    def drop(d, t, col, ids):
        if t in d: i = d[t][0].index(col); d[t] = (d[t][0], [r for r in d[t][1] if r[i] not in ids])
    def show(where, r, skip):
        print(f"    {where}: " + ", ".join(f"{k} {v}" for k, v in r.items() if k not in skip and v not in ("\\N", "0.00", "")))
    skip = {"id", "outlet_id", "sale_date", "exp_date", "created_by"}
    day = lambda r: (r["outlet_id"], r.get("sale_date") or r.get("exp_date"))
    here = {day(r): r for r in dicts(pc, S)}
    for m in new(main, S):
        p = here.get(day(m))
        if not p or p["id"] == m["id"]: continue
        print(f"\n  SALES DAY ON BOTH SERVERS: {names.get(m['outlet_id'], '?')}, {m['sale_date']}"); show("main server", m, skip); show("server PC  ", p, skip)
        pick = choice.get("sales")
        if pick not in ("pc", "main"): open_.append((S, "the same sales day on both, choose sales=pc or sales=main", 1)); continue
        d, gone, stays = (main, m["id"], p["id"]) if pick == "pc" else (pc, p["id"], m["id"])
        drop(d, S, "id", {gone}); drop(d, C, "sale_id", {gone})
        if A in d:  # its photos go to the record that stays
            cols, rows = d[A]; i = cols.index("owner_id")
            d[A] = (cols, [r[:i] + (stays,) + r[i + 1:] if r[i] == gone else r for r in rows])
        print(f"    stays: the one of the {'server PC' if pick == 'pc' else 'main server'}")
    mine, theirs = new(pc, X), new(main, X)
    twice = [m for m in theirs if any(day(p) == day(m) and p["kind"] == m["kind"] for p in mine)]
    for d in sorted({day(m) for m in twice}):
        print(f"\n  EXPENSES OF ONE DAY ON BOTH SERVERS: {names.get(d[0], '?')}, {d[1]}")
        for m in theirs:
            if day(m) == d: show("main server", m, skip)
        for p in mine:
            if day(p) == d: show("server PC  ", p, skip)
    if twice:
        pick = choice.get("expenses")
        if pick not in ("pc", "main", "both"): open_.append((X, "maybe the same expense on both, choose expenses=pc, expenses=main or expenses=both", len(twice)))
        elif pick == "pc": drop(main, X, "id", {m["id"] for m in twice})
        elif pick == "main": drop(pc, X, "id", {p["id"] for p in mine if any(day(p) == day(m) and p["kind"] == m["kind"] for m in twice)})
    return open_


def twins(target, uniques):
    """two different records with the same value where the database allows only one"""
    out = []
    for t, name, cols in uniques:
        seen = Counter()
        for names, rows in target.get(t, []):
            if not all(c in names for c in cols): continue
            ix = [names.index(c) for c in cols]
            seen.update(k for k in (tuple(r[i] for i in ix) for r in rows) if "\\N" not in k)
        n = sum(v - 1 for v in seen.values() if v > 1)
        if n: out.append((t, f"the same {', '.join(cols)} on both ({name})", n))
    return out


def merge(before, main, pc, keys, times, main_keys):
    """rows the main server must hold: {table: [(columns, [row])]}, a report and the conflicts"""
    target, report, conflicts = {}, [], []
    for t, (pcols, prows) in pc.items():
        auth = t.startswith("auth.")
        if auth and t not in main: continue
        mcols, mrows = main.get(t, (pcols, [])); bcols, brows = before.get(t, (mcols, []))
        key = keys.get(t)
        usable = lambda k: k and all(set(k) <= set(c) for c in (pcols, mcols, bcols)) and all(
            len({tuple(r[c.index(x)] for x in k) for r in rows}) == len(rows) for c, rows in ((pcols, prows), (mcols, mrows), (bcols, brows)))
        if not usable(key): key = main_keys.get(t) if usable(main_keys.get(t)) else None  # the key was changed by a later SQL file
        if not key:
            # no key: whole rows, compared over the columns that all have
            both_ = [c for c in pcols if c in mcols and c in bcols]
            cut_ = lambda cols, r: tuple(r[cols.index(c)] for c in both_)
            cp, cm, cb = (Counter(cut_(c, r) for r in rows) for c, rows in ((pcols, prows), (mcols, mrows), (bcols, brows)))
            gone, add, keep, extra = cb - cm, (cm - cb) - (cp - cb), [], []
            for r in prows:
                if gone[cut_(pcols, r)] > 0: gone[cut_(pcols, r)] -= 1
                else: keep.append(r)
            for r in mrows:
                if add[cut_(mcols, r)] > 0: add[cut_(mcols, r)] -= 1; extra.append(r)
            target[t] = [(pcols, keep)] + ([(mcols, extra)] if extra else [])
            new, dele = sum((cp - cb).values()), sum((cb - cp).values())
            if new or dele or extra or cb - cm: report.append((t, new, 0, dele, len(extra), 0, sum((cb - cm).values())))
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
            last = lambda r, i: max((r[i[c]] for c in i if (t, c) in times and r[i[c]] != "\\N"), default="")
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
                elif c == "ip_address": row.append(mv if last(m, im) > last(p, ip) else pv); ch_p = ch_m = True  # where it was seen last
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


def apply(path, real, side=None):
    with open(path, "rb") as fh: r = (side or cloud)("psql", "-X", "-q", "-At", "-F", "\t", inp=fh, check=False)
    out = r.stdout.decode("utf-8", "replace"); err = r.stderr.decode("utf-8", "replace").strip()
    if "NOT READY" in out: raise Stop("a SQL file says NOT READY: " + next(l for l in out.splitlines() if "NOT READY" in l))
    if r.returncode or ("COMMITTED" if real else "REHEARSED") not in out:
        # the message only, not the lines with the record's own values
        raise Stop(("the PC" if side is local else "the main server") + " did not accept it: " + "\n".join(l for l in err.splitlines() if re.search("ERROR|FATAL|could not|CONTEXT: +COPY [^:]*$", l))[:600])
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


def files_back(since, copied):
    """files that only the main server has, or that changed only there"""
    s, c = ("'" + x.replace("'", "") + "+08'::timestamptz" for x in (since, copied))
    here = {(r[0], r[1]): r[2:] for r in q(local, FILES_SQL.format(since=s), "files of the PC")}
    there = {(r[0], r[1]): r[2:] for r in q(cloud, FILES_SQL.format(since=c), "files of the main server")}
    return there, [k for k, r in there.items() if r[2] == "t" and (k not in here or (r[0] != here[k][0] and here[k][2] != "t"))]


# ---------- the regular copy: the server in use -> the other one ----------
MIRROR = BASE + "/mirror"
BEAT = "private.server_beat"
# The daily and monthly jobs run on one server only: every copy leaves the time here on the server that RECEIVES it, and
# that server's jobs do nothing until it has not been the copy for 10 minutes.
GATE = f"""create table if not exists {BEAT} (one boolean primary key default true check (one), at timestamptz not null);
alter table {BEAT} enable row level security; revoke all on {BEAT} from public, anon, authenticated;
create or replace function private.jobs_here() returns boolean language sql stable security definer set search_path = '' as
  $f$ select not exists (select 1 from {BEAT} where at > now() - interval '10 minutes') $f$;
revoke execute on function private.jobs_here() from public, anon, authenticated;"""
GATE_JOBS = """select cron.alter_job(jobid, command := 'do $gate$ begin if private.jobs_here() then execute ' || quote_literal(command) || '; end if; end $gate$')
  from cron.job where command not like '%private.jobs_here()%'"""
BEAT_NOW = f"insert into {BEAT} (one, at) values (true, now()) on conflict (one) do update set at = excluded.at"


STANDBY = os.environ.get("EMON_STANDBY_BIN", "/usr/local/bin/emon-standby")
SHAPE_SUM = "set search_path = public, extensions; select md5(string_agg(x::text, '' order by x::text collate \"C\")) from (" + SHAPE + ") x"


def stamp(t=None): return time.strftime("%Y-%m-%d %H:%M", time.gmtime((t or time.time()) + 8 * 3600))


def one(side, sql, what): side("psql", "-X", "-q", "-At", "-v", "ON_ERROR_STOP=1", "-c", sql, what=what)


def long_list(side, sql, what):
    """a long list from Supabase is downloaded only when it changed: every 5 minutes the same lists would use up the
    monthly download limit of the Free plan. Its fingerprint is made there."""
    if side is not cloud or not os.path.isdir(MIRROR): return q(side, sql, what)
    path = f"{MIRROR}/list-{hashlib.md5(sql.encode()).hexdigest()[:12]}.json"
    mark = q(side, f"select md5(coalesce(string_agg(x::text, '|' order by x::text collate \"C\"), '')) from ({sql}) x", what)[0][0]
    try:
        kept = json.load(open(path))
        if kept["mark"] == mark: return kept["rows"]
    except (OSError, ValueError, KeyError): pass
    rows = q(side, sql, what)
    with open(path + ".new", "w") as f: json.dump({"mark": mark, "rows": rows}, f)
    os.replace(path + ".new", path)
    return rows


def files_list(side):
    return {f"{r[0]}/{r[1]}": r for r in long_list(side, "select bucket_id, name, coalesce(metadata->>'size', ''), updated_at, coalesce(owner_id, ''), coalesce(metadata->>'mimetype', '') from storage.objects where metadata is not null", "the list of files")}


def note(text):
    with open(MIRROR + "/status.new", "w") as f: f.write(text + "\n")
    os.replace(MIRROR + "/status.new", MIRROR + "/status.txt")


def primary(side):
    out = {}
    for t, c in long_list(side, "select format('%I.%I', n.nspname, c.relname), quote_ident(a.attname) from pg_index i join pg_class c on c.oid = i.indrelid join pg_namespace n on n.oid = c.relnamespace join pg_attribute a on a.attrelid = c.oid and a.attnum = any(i.indkey) where i.indisprimary", "keys"): out.setdefault(t, []).append(c)
    return out


PLAIN = "set timezone = 'UTC'; set datestyle = 'ISO, MDY'; set intervalstyle = 'postgres'; set extra_float_digits = 3; set statement_timeout = 0; "


def columns(side):
    out = {}
    for t, c in long_list(side, f"select format('%I.%I', n.nspname, c.relname), quote_ident(a.attname) from pg_attribute a join pg_class c on c.oid = a.attrelid join pg_namespace n on n.oid = c.relnamespace where c.relkind = 'r' and a.attnum > 0 and not a.attisdropped and a.attgenerated = '' and (n.nspname = 'auth' or (n.nspname !~ '^(pg_|_)' and n.nspname not in ({NOT_APP}))) order by a.attrelid, a.attnum", "columns"): out.setdefault(t, []).append(c)
    return {t: c for t, c in out.items() if t != BEAT and (not t.startswith("auth.") or t[5:] in AUTH_TABLES)}


def cell(t, c): return f"coalesce({c}, '')" if t.startswith("auth.") and c in EMPTY_IS_NULL else c
def finger(t, cols): return "md5(row(" + ", ".join(cell(t, c) for c in cols) + ")::text)"


def table_sums(side, shared, name):
    """one fingerprint for each table, made on the server itself: almost nothing goes over the internet"""
    sql = " union all ".join(f"select '{t}', count(*)::text, md5(coalesce(string_agg(h, '' order by h), '')) from (select {finger(t, c)} h from {t}) x" for t, c in shared.items())
    return {r[0]: r[1:] for r in q(side, PLAIN + sql, name)}


def row_sums(side, t, cols, key, name):
    k = "row(" + ", ".join(key) + ")::text" if key else finger(t, cols)
    return Counter((r[0], r[1]) for r in q(side, PLAIN + f"select {k}, {finger(t, cols)} from {t}", name))


def feed(side, lines, what):
    """a script for psql through a private file"""
    with tempfile.TemporaryFile() as f:
        f.write("".join(lines).encode("utf-8", "surrogateescape")); f.seek(0)
        r = side("psql", "-X", "-q", "-At", inp=f, check=False)
    if r.returncode:
        err = r.stderr.decode("utf-8", "replace")
        raise Stop(f"{what}: " + "\n".join(l for l in err.splitlines() if re.search("ERROR|FATAL|could not", l))[:400])
    return r.stdout.decode("utf-8", "surrogateescape")


def sync(paused=False):
    """from the server in use to the other one. Only what differs goes over; a record that the copy has of its own is
    never overwritten: the copy stops and says so."""
    if not os.path.exists(MIRROR + "/last.json"): raise Stop("the regular copy is not started yet (the move comes first)")
    if not paused:
        if os.path.exists(STATUS + "/LIVE.paused"): return
        lock = open(BASE + "/copy.lock", "w")  # the same lock as taking over: never a copy into a server that is taking over
        try: fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError: return
    pc_main = paused or os.path.exists(STATUS + "/LIVE")
    if not pc_main and os.path.exists(STATUS + "/HOLD"): return
    src, dst = (local, cloud) if pc_main else (cloud, local)
    sname, dname = ("this PC", "Supabase") if pc_main else ("Supabase", "this PC")
    one(src, f"delete from {BEAT}", f"{sname} does not answer"); one(dst, BEAT_NOW, f"{dname} does not answer")
    began, last = time.time(), json.load(open(MIRROR + "/last.json"))
    scol, dcol = columns(src), columns(dst)
    shape = last.get("shape") if pc_main else q(cloud, SHAPE_SUM, "Supabase")[0][0]
    if not pc_main and shape != last.get("shape"):  # a SQL file ran on Supabase: take everything, functions too
        have = {t: dcol[t] for t in last["tables"] if t in dcol}
        now = table_sums(local, have, dname)
        if any(t in scol and set(scol[t]) >= set(c) and now[t] != last["tables"][t] and now[t] != table_sums(cloud, {t: c}, sname)[t] for t, c in have.items()):
            raise Stop(f"{dname} has records of its own. Nothing was overwritten; they must be joined first")
        fcntl.flock(lock, fcntl.LOCK_UN)
        r = subprocess.run([STANDBY, "full-copy"], stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
        if r.returncode: raise Stop("the full copy did not work: " + (r.stdout.decode("utf-8", "replace").strip().splitlines() or ["?"])[-1])
        fcntl.flock(lock, fcntl.LOCK_EX)
        if os.path.exists(STATUS + "/LIVE"): return
        one(local, BEAT_NOW, dname); dcol, scol = columns(local), columns(cloud)
        last["tables"] = table_sums(local, {t: [c for c in cols if c in dcol[t]] for t, cols in scol.items() if t in dcol}, dname); last["shape"] = shape
        with open(MIRROR + "/last.new", "w") as f: json.dump(last, f)
        os.replace(MIRROR + "/last.new", MIRROR + "/last.json")
        say("This PC has the newest tables and functions of Supabase")
    for t in scol:
        if not t.startswith("auth.") and set(scol[t]) != set(dcol.get(t, ())): raise Stop(f"table {t} is not the same on both servers: a SQL file ran only on one of them")
    shared = {t: [c for c in cols if c in dcol[t]] for t, cols in scol.items() if t in dcol}
    a, b = table_sums(src, shared, sname), table_sums(dst, shared, dname)
    keys, script, sent = primary(src), [], 0
    for t in shared:
        if b[t] != last["tables"].get(t) and b[t] != a[t]: raise Stop(f"{dname} has records of its own in {t}. Nothing was overwritten; they must be joined first")
    todo = [t for t in shared if a[t] != b[t]]
    for i, t in enumerate(todo):
        cols, key = shared[t], keys.get(t); names = ", ".join(cols)
        A, B = row_sums(src, t, cols, key, sname), row_sums(dst, t, cols, key, dname)
        out, new = {k for k, _ in B - A}, {k for k, _ in A - B}; sent += len(out | new)
        match = "row(" + ", ".join(key) + ")::text" if key else finger(t, cols)
        esc = lambda k: k.replace("\\", "\\\\").replace("\t", "\\t").replace("\n", "\\n").replace("\r", "\\r") + "\n"
        rows = ""
        if new:
            rows = feed(src, [PLAIN, "\\set ON_ERROR_STOP on\ncreate temp table k (k text primary key);\ncopy k from stdin;\n", *map(esc, sorted(new)), "\\.\n",
                              f"copy (select {', '.join(cell(t, c) for c in cols)} from {t} where {match} in (select k from k)) to stdout;\n"], sname)
        script += [f"create temp table k{i} (k text primary key) on commit drop;\ncopy k{i} from stdin;\n", *map(esc, sorted(out)), "\\.\n",
                   f"delete from {t} where {match} in (select k from k{i});\ncopy {t} ({names}) from stdin;\n", rows, "\\.\n"]
    seq_sql = f"select format('%I.%I', schemaname, sequencename), coalesce(last_value, start_value), last_value is not null from pg_sequences where schemaname !~ '^(pg_|_)' and schemaname not in ({NOT_APP})"
    sa, sb = ({r[0]: r[1:] for r in q(x, seq_sql, n)} for x, n in ((src, sname), (dst, dname)))
    seqs = [f"select 'seq' from pg_catalog.setval('{n}', {v[0]}, {'true' if v[1] == 't' else 'false'});\n" for n, v in sa.items() if n in sb and sb[n] != v]
    if script or seqs:
        out = feed(dst, ["\\set ON_ERROR_STOP on\nbegin;\n", PLAIN, "set local lock_timeout = '30s'; set client_min_messages = warning; set local session_replication_role = replica;\n",
                         *script, *seqs, "commit;\n\\echo COMMITTED\n"], f"{dname} did not accept the copy")
        if "COMMITTED" not in out: raise Stop(f"{dname} did not accept the copy")
    fa, fb = files_list(src), files_list(dst)
    send = [tuple(r[:2]) for k, r in fa.items() if k not in fb or (r[2] != fb[k][2]) or (k in last["files"] and last["files"][k] != r[3] and r[3] > fb[k][3])]
    if send: send_files({tuple(r[:2]): [r[2], r[5], "", r[4]] for r in fa.values()}, send, back=not pc_main)
    key_, url = (setting(BASE + "/settings.txt", "CLOUD_SERVICE_KEY"), setting(BASE + "/settings.txt", "CLOUD_URL").rstrip("/")) if pc_main else (setting(BASE + "/supabase/.env", "SERVICE_ROLE_KEY"), LOCAL_API)
    for k, r in fb.items():  # deleted on the server in use (only files that both had)
        if k in fa or k not in last["files"]: continue
        try: urllib.request.urlopen(urllib.request.Request(f"{url}/storage/v1/object/{urllib.parse.quote(r[0])}/{urllib.parse.quote(r[1])}", method="DELETE", headers={"apikey": key_, "Authorization": "Bearer " + key_}), timeout=60).close()
        except urllib.error.HTTPError as e:
            if e.code not in (400, 404): raise
    save_last(table_sums(dst, shared, dname), fa, shape)
    note(f"OK {stamp(began)}, {sname} -> {dname}")
    if not pc_main:  # the time that the standby shows, and that it needs before it may take over
        for n in ("last-copy-ok.txt", "last-copy.txt"):
            with open(f"{BASE}/{n}", "w") as f: f.write(f"OK {stamp(began)}\n")
        subprocess.run([STANDBY, "write-status"], stdout=subprocess.DEVNULL)
    say(f"Copied {sname} -> {dname}: {sent} records in {len(todo)} tables, {len(send)} files")


def save_last(tables, files, shape=None):
    with open(MIRROR + "/last.new", "w") as f: json.dump({"tables": tables, "files": {k: r[3] for k, r in files.items()}, "shape": shape}, f)
    os.replace(MIRROR + "/last.new", MIRROR + "/last.json")


UNITS = {"emon-mirror.service": """[Unit]
Description=EMON OVERRUNS: copy the new records of the server in use to the other one
After=docker.service network-online.target

[Service]
Type=oneshot
ExecStart=/usr/local/bin/emon-mirror sync
TimeoutStartSec=20min
""", "emon-mirror.timer": """[Unit]
Description=EMON OVERRUNS: copy between the two servers every 5 minutes

[Timer]
OnBootSec=3min
OnUnitActiveSec=5min
AccuracySec=5s

[Install]
WantedBy=timers.target
"""}


def start_mirror():
    if os.environ.get("EMON_NO_SYSTEMD"): return
    with open(os.path.abspath(__file__), "rb") as f, open("/usr/local/bin/emon-mirror.new", "wb") as g: g.write(f.read())
    os.chmod("/usr/local/bin/emon-mirror.new", 0o755); os.replace("/usr/local/bin/emon-mirror.new", "/usr/local/bin/emon-mirror")
    for n, t in UNITS.items():
        with open("/etc/systemd/system/" + n, "w") as f: f.write(t)
        os.chmod("/etc/systemd/system/" + n, 0o644)
    run(["systemctl", "daemon-reload"], what="timer"); run(["systemctl", "enable", "--now", "emon-mirror.timer"], what="timer")


def switch_to_main():
    """the staff are paused and both servers hold the same: the portal and the apps go to Supabase"""
    global frozen
    r = subprocess.run([STANDBY, "go-back"], stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
    st = json.load(open(STATUS + "/standby-status.json"))
    if r.returncode or st.get("active"): raise Stop("the records are on Supabase, but the switch did not work")
    frozen = False
    for n in ("LIVE.paused", "HOLD"):  # from now on the PC is the copy, and takes over when Supabase fails
        if os.path.exists(f"{STATUS}/{n}"): os.unlink(f"{STATUS}/{n}")


def back():
    if not os.path.exists(MIRROR + "/last.json"): raise Stop("the regular copy is not started yet (the move comes first)")
    if not os.path.exists(STATUS + "/LIVE"): raise Stop("staff are on Supabase already")
    say("1/3  Bringing the records of this PC to Supabase..."); sync()
    lock = open(BASE + "/copy.lock", "w"); fcntl.flock(lock, fcntl.LOCK_EX)
    say("2/3  Staff are paused for a moment: the last records..."); freeze(); sync(paused=True)
    say("3/3  Switching to Supabase..."); switch_to_main()
    one(local, BEAT_NOW, "the jobs of this PC"); one(cloud, f"delete from {BEAT}", "the jobs of Supabase")
    print("\nALL DONE. The website and the apps use Supabase again within a minute. Staff sign in again.")


def pc_blocks(target, pc):
    """the joined rows for the PC: the logins only with the columns that its own login system has"""
    out = {}
    for t, blocks in target.items():
        have = pc[t][0]; out[t] = []
        for cols, rows in blocks:
            keep = [c for c in cols if c in have]; ix = [cols.index(c) for c in keep]
            out[t].append((keep, rows if keep == cols else [tuple(r[i] for i in ix) for r in rows]))
    return out


def lost_rows(target, have):
    lost = 0
    for t, blocks in target.items():
        cols, rows = have.get(t, ([], []))
        for names, want in blocks:
            if not all(c in cols for c in names): lost += len(want); print(f"  NOT THE SAME  {t}: other columns"); continue
            ix = [cols.index(c) for c in names]
            n = sum((Counter(want) - Counter(tuple(r[i] for i in ix) for r in rows)).values())
            if n: print(f"  NOT THE SAME  {t}: {n}")
            lost += n
    return lost


def send_files(here, todo, back=False):
    """files of the PC to the main server; back: the other direction"""
    if not todo: return
    lk, ck = setting(BASE + "/supabase/.env", "SERVICE_ROLE_KEY"), setting(BASE + "/settings.txt", "CLOUD_SERVICE_KEY")
    url, src = setting(BASE + "/settings.txt", "CLOUD_URL").rstrip("/"), LOCAL_API
    if back: lk, ck, src, url = ck, lk, url, src
    for b, n in todo:
        p = f"/storage/v1/object/{urllib.parse.quote(b)}/{urllib.parse.quote(n)}"
        for attempt in range(4):
            try:
                with urllib.request.urlopen(urllib.request.Request(src + p, headers={"apikey": lk, "Authorization": "Bearer " + lk}), timeout=120) as r: data = r.read()
                urllib.request.urlopen(urllib.request.Request(url + p, data=data, method="POST", headers={"apikey": ck, "Authorization": "Bearer " + ck,
                    "x-upsert": "true", "Content-Type": here[(b, n)][1] or "application/octet-stream"}), timeout=120).close()
                break
            except (urllib.error.URLError, OSError) as e:
                if attempt == 3: raise Stop(f"a file could not be moved ({b}): {e}")
                time.sleep(3 * (attempt + 1))
    own = [(b, n, here[(b, n)][3]) for b, n in todo if here[(b, n)][3]]
    if own:  # whose file it is (needed by the rule that people may change their own files)
        lit = lambda v: "'" + v.replace("'", "''") + "'"
        (local if back else cloud)("psql", "-X", "-q", "-v", "ON_ERROR_STOP=1", "-c", "update storage.objects o set owner_id = v.w, owner = v.w::uuid from (values " +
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
    if what == "status": print("Regular copy     : " + (open(MIRROR + "/status.txt").read().strip() if os.path.exists(MIRROR + "/status.txt") else "not started")); return
    if what == "sync": return sync()
    if what == "back": return back()
    if what not in ("check", "move") or len(sys.argv) < 3: print(__doc__); sys.exit(1)
    real, commit = what != "check", sys.argv[2]
    choice = dict(a.split("=", 1) for a in sys.argv[3:] if "=" in a)
    SQL_FILES.extend(n for n in sys.argv[3:] if "=" not in n and n not in SQL_FILES)  # later SQL files that also ran on the PC only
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
    for d in ("", "/main", "/pc", "/main-after", "/pc-after"): os.mkdir(out + d)
    if real: say("     Staff are paused from now on."); freeze()
    say("2/6  Saving both servers to " + out)
    M, mseq = snapshot(cloud, "main server", out + "/main"); P, pseq = snapshot(local, "server PC", out + "/pc")
    B, _ = load(bdir + "/database.dump", bdir + "/logins.dump")
    say("3/6  Comparing...")
    times = set()
    keys, main_keys = primary(local), primary(cloud)
    uniques = [(t, n, c.split("\x1f")) for t, n, c in q(local, "select format('%I.%I', n.nspname, c.relname), x.relname, string_agg(quote_ident(a.attname), E'\\x1f' order by a.attnum) from pg_index i join pg_class c on c.oid = i.indrelid join pg_class x on x.oid = i.indexrelid join pg_namespace n on n.oid = c.relnamespace join pg_attribute a on a.attrelid = c.oid and a.attnum = any(i.indkey) where i.indisunique and i.indpred is null and i.indexprs is null group by 1, 2", "keys")]
    # tables whose key is a running number, and that no other table points to
    counters = dict(q(local, "select format('%I.%I', n.nspname, c.relname), quote_ident(a.attname) from pg_index i join pg_class c on c.oid = i.indrelid join pg_namespace n on n.oid = c.relnamespace join pg_attribute a on a.attrelid = c.oid and a.attnum = i.indkey[0] where i.indisprimary and i.indnkeyatts = 1 and a.atttypid in ('int8'::regtype, 'int4'::regtype) and pg_get_serial_sequence(format('%I.%I', n.nspname, c.relname), a.attname) is not null and not exists (select 1 from pg_constraint f where f.contype = 'f' and f.confrelid = c.oid)", "keys"))
    owned = {t: q_ for t, q_ in q(local, "select format('%I.%I', n.nspname, c.relname), pg_get_serial_sequence(format('%I.%I', n.nspname, c.relname), a.attname) from pg_index i join pg_class c on c.oid = i.indrelid join pg_namespace n on n.oid = c.relnamespace join pg_attribute a on a.attrelid = c.oid and a.attnum = i.indkey[0] where i.indisprimary and i.indnkeyatts = 1 and pg_get_serial_sequence(format('%I.%I', n.nspname, c.relname), a.attname) is not null", "keys")}
    for t, c in q(local, "select format('%I.%I', n.nspname, c.relname), quote_ident(a.attname) from pg_attribute a join pg_class c on c.oid = a.attrelid join pg_namespace n on n.oid = c.relnamespace where c.relkind = 'r' and a.attnum > 0 and a.atttypid in ('timestamptz'::regtype, 'timestamp'::regtype)", "columns"): times.add((t, c))
    print(f"\n  Both servers were the same at {copied}. This PC is in use since {since}.")
    moved = renumber(B, M, P, counters)
    choose = shop_days(B, M, P, choice)
    if choose and not real:  # rehearse the rest already, as if the PC's sales day and every expense stay
        with contextlib.redirect_stdout(io.StringIO()): shop_days(B, M, P, {"sales": "pc", "expenses": "both", **choice})
    target, report, conflicts = merge(B, M, P, keys, times, main_keys)
    conflicts += choose
    conflicts += twins(target, uniques)
    seqs = {s: max(v, mseq.get(s, (0, "false"))) for s, v in pseq.items()}
    for t in moved:
        top = max(int(r[c.index(counters[t])]) for c, rows in target[t] for r in rows)
        seqs[owned[t]] = max(seqs.get(owned[t], (0, "false")), (top, "true"))
    here, todo, both = files_todo(since, copied)
    print()
    print(f"  {'table':42}{'--- on this PC ---':>24}{'-- on the main server --':>28}\n  {'':42}{'new':>8}{'changed':>8}{'deleted':>8}{'new':>12}{'changed':>8}{'deleted':>8}")
    for r in sorted(report): print(f"  {r[0]:42}{r[1]:>8}{r[2]:>8}{r[3]:>8}{r[4]:>12}{r[5]:>8}{r[6]:>8}")
    print(f"\n  Records that get a new running number: {sum(moved.values())} ({', '.join(f'{t} {n}' for t, n in sorted(moved.items())) or 'none'})")
    print(f"  Uploaded files to move: {len(todo)}")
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
    lost = lost_rows(target, A)
    if lost: raise Stop(f"{lost} records on the main server are not the same as they should be")
    _, left, _ = files_todo(since, copied)
    if left: raise Stop(f"{len(left)} uploaded files are missing on the main server")
    say("Supabase has every record. Now the same on this PC...")
    there, other = files_back(since, copied); send_files(there, other, back=True)
    mine_t = pc_blocks(target, P)
    build(plan, "", mine_t, seqs, True)
    try: apply(plan, True, local)
    finally: os.unlink(plan)
    mine2, _ = snapshot(local, "server PC", out + "/pc-after")
    if lost_rows(mine_t, mine2): raise Stop("this PC does not hold every record")
    for side, n in ((cloud, "the jobs of Supabase"), (local, "the jobs of this PC")):
        one(side, GATE, n); one(side, GATE_JOBS, n)
    say("Both servers hold every record and file. Switching to Supabase...")
    prog = fetch(f"{RAW}/{commit}/tools/backup-server/standby.sh")  # the standby program that knows the regular copy
    if not prog.startswith(b"#!"): raise Stop("the new standby program could not be downloaded")
    with open(BASE + "/bin/standby.sh.new", "wb") as f: f.write(prog)
    os.chmod(BASE + "/bin/standby.sh.new", 0o755); os.replace(BASE + "/bin/standby.sh.new", BASE + "/bin/standby.sh")
    switch_to_main()
    one(local, BEAT_NOW, "the jobs of this PC"); one(cloud, f"delete from {BEAT}", "the jobs of Supabase")
    os.makedirs(MIRROR, exist_ok=True)
    ccol, lcol = columns(cloud), columns(local)
    save_last(table_sums(local, {t: [c for c in cols if c in ccol[t]] for t, cols in lcol.items() if t in ccol}, "this PC"), files_list(local))
    fcntl.flock(lock, fcntl.LOCK_UN); start_mirror()
    print("\nALL DONE. The website and the apps use Supabase within a minute. Staff sign in again.\nEvery change on Supabase now goes to this PC every 5 minutes. See it with: sudo emon-mirror status\nSend this whole message to Claude.")


if __name__ == "__main__":
    if os.geteuid(): sys.exit("Start it with sudo.")
    def cut(*_): raise Stop("it was stopped by hand")
    for s in (signal.SIGINT, signal.SIGTERM, signal.SIGHUP): signal.signal(s, cut)
    try: main()
    except Exception as e:
        msg = str(e) if isinstance(e, Stop) else f"{type(e).__name__}: {e}"
        if sys.argv[1:2] == ["sync"]:
            try: old = open(MIRROR + "/status.txt").read().strip().split("; last good copy ")[-1].replace("OK ", "")
            except OSError: old = "none"
            if os.path.isdir(MIRROR): note(f"FAILED: {msg}; last good copy {old}")
            print("FAILED: " + msg); sys.exit(1)
        was = frozen
        if frozen: unfreeze()
        print(f"\nSTOPPED: {msg}\n" + ("Staff work on this PC again, nothing is lost. " if was else "") + "Do NOT run go-back, resume or copy. Send this whole message to Claude.")
        sys.exit(1)
