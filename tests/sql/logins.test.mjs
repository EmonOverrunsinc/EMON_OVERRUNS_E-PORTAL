// The login protection (SQL 320) on a copy of the whole database: what blocks a login, what must never block one, and the
// confirm step. Needs DATABASE_URL (see README.md); without it these tests are skipped.
import { test, before } from "node:test";
import { createHmac } from "node:crypto";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";

const DB = process.env.DATABASE_URL, NAME = "eo_login_test";
const SUPA = new URL("../../supabase/", import.meta.url);
const skip = DB ? false : "DATABASE_URL is not set (an empty PostgreSQL database for the tests)";
const at = (name) => { const u = new URL(DB); u.pathname = "/" + name; return u.href; };
const run = (url, sql) => execFileSync("psql", [url, "-X", "-q", "-At", "-v", "ON_ERROR_STOP=1"], { input: sql, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"], maxBuffer: 1e8,
  env: { ...process.env, PGOPTIONS: "-c client_min_messages=error -c search_path=public,extensions" } });
const db = (sql) => run(at(NAME), sql).trim();
const ONLY_LIVE = /^(197|224|253)_/; // each gives back one real ID card: it needs the live records

const U = { boss: "10000000-0000-4000-8000-000000000001", ana: "10000000-0000-4000-8000-000000000002", ben: "10000000-0000-4000-8000-000000000003" };
const dev = (n) => `device-${n}-0123456789abcdef`;
let ses = 0;
const newSession = () => `50000000-0000-4000-8000-${String(++ses).padStart(12, "0")}`;

before(() => {
  if (!DB) return;
  run(DB, `drop database if exists ${NAME} with (force);`);
  run(DB, `create database ${NAME};`);
  const files = ["portal_init.sql", ...readdirSync(SUPA).filter((f) => /^\d{3}_.*\.sql$/.test(f) && !ONLY_LIVE.test(f)).sort()];
  run(at(NAME), readFileSync(new URL("supabase-shim.sql", import.meta.url), "utf8") + "\ncreate table auth.webauthn_credentials (id uuid primary key default gen_random_uuid(), user_id uuid, created_at timestamptz default now());");
  const all = files.map((f) => `\\echo ${f}\nbegin;\n${readFileSync(new URL(f, SUPA), "utf8").replace(/\r/g, "").replace(/create extension if not exists pg_(cron|net)[^;\n]*;?/gi, "select 1;")}\n;commit;`);
  try { run(at(NAME), `set synchronous_commit = off;\n${all.join("\n")}`); }
  catch (e) { throw new Error(`${(String(e.stdout).match(/^\w+\.sql$/gm) || ["?"]).pop()}: ${String(e.stderr || e).slice(0, 600)}`); }
  db(`set session_replication_role = replica;
    update public.company_settings set legal_version = '', device_approval = true, device_grace_until = now() - interval '1 day' where id = 1;
    insert into auth.users (id, email) values ('${U.boss}', 'boss@example.test'), ('${U.ana}', 'ana@example.test'), ('${U.ben}', 'ben@example.test');
    insert into public.profiles (id, email, username, full_name, role, status) values ('${U.boss}', 'boss@example.test', 'boss', 'THE BOSS', 'admin', 'active'),
      ('${U.ana}', 'ana@example.test', 'ana', 'ANA CRUZ', 'staff', 'active'), ('${U.ben}', 'ben@example.test', 'ben', 'BEN REYES', 'staff', 'active');
    insert into private.login_mails select id, email from auth.users;
    insert into public.user_devices (user_id, device_id, name, status) values ('${U.boss}', '${dev("boss")}', 'PC', 'approved'), ('${U.ana}', '${dev("ana")}', 'PHONE', 'approved'), ('${U.ben}', '${dev("ben")}', 'PHONE', 'approved');`);
});

const web = (d, ip, place) => JSON.stringify({ "x-client-info": `supabase-js-web/2 eo-device/${dev(d)}${place ? ` eo-place/${place}` : ""}`, "cf-connecting-ip": ip });
// one request from the internet, kept in the database (as on the live server)
function ask(who, sql, { d, ip = "203.0.113.1", place = "PH-Metro.Manila", session = "", amr } = {}) {
  const claims = who ? JSON.stringify({ sub: U[who], role: "authenticated", ...(session && { session_id: session }), ...(amr && { amr }) }) : "";
  return db(`begin; select set_config('request.jwt.claims', '${claims}', true), set_config('request.headers', '${web(d, ip, place)}', true) \\g /dev/null
    set local role ${who ? "authenticated" : "anon"};\n${sql};\ncommit;`);
}
const signIn = (who, o) => JSON.parse(ask(who, "select public.device_check('" + dev(o.d) + "', 'TEST PHONE')", { session: newSession(), ...o })).status;
const wrong = (login, o) => JSON.parse(ask(null, `select public.login_failed('${login}', 'TEST PHONE')`, o));
const state = (login, o) => JSON.parse(ask(null, `select public.login_state('${login}')`, o)).blocked;
const confirm = (who, o) => JSON.parse(ask(who, "select public.device_confirm()", o)).status;
const now = () => Math.floor(Date.now() / 1000) + 1;
const events = (who) => db(`select event || coalesce(':' || note, '') from public.login_log where user_id = '${U[who]}' order by id`).split("\n");

test("before the new screens are live nobody is stopped", { skip }, () => {
  assert.equal(signIn("ben", { d: "ben", place: "" }), "approved");
  const old = (country) => db(`begin; select set_config('request.jwt.claims', '${JSON.stringify({ sub: U.ben, role: "authenticated" })}', true), set_config('request.headers', '${JSON.stringify({ "x-client-info": `x eo-device/${dev("ben")}`, "cf-ipcountry": country })}', true) \\g /dev/null
    set local role authenticated; select public.device_check('${dev("ben")}', 'PHONE') ->> 'status'; commit;`);
  assert.equal(old("PH"), "approved"); assert.equal(old("SG"), "approved");
  assert.equal(db("select count(*) from public.login_log where event = 'blocked'"), "0");
});

test("another network, IP or city in the same country blocks nobody, and it is written down", { skip }, () => {
  assert.equal(signIn("ana", { d: "ana" }), "approved");
  assert.equal(signIn("ana", { d: "ana", ip: "198.51.100.7", place: "PH-Cebu" }), "approved");
  assert.equal(signIn("ana", { d: "ana", ip: "198.51.100.8", place: "" }), "approved"); // the place is not known
  assert.equal(events("ana").filter((e) => e === "signed_in").length, 3);
  assert.equal(events("ana").filter((e) => e === "new_ip").length, 2);
  assert.equal(db(`select ip || ' ' || country || ' ' || place from public.login_log where user_id = '${U.ana}' and event = 'new_ip' order by id limit 1`), "198.51.100.7 PH CEBU");
});

test("a login from a new country is stopped at once and opens after the person confirms, not with the password", { skip }, () => {
  const o = { d: "ana", ip: "192.0.2.50", place: "RU-Moscow", session: newSession() };
  assert.equal(signIn("ana", o), "pending");
  assert.equal(ask("ana", "select public.is_active()", o), "f");
  assert.match(db(`select title from public.notifications where user_id = '${U.boss}' order by created_at desc limit 1`), /^LOGIN BLOCKED: NEW COUNTRY RU/);
  assert.equal(confirm("ana", { ...o, amr: [{ method: "password", timestamp: now() }] }), "pending");
  assert.equal(confirm("ana", { ...o, amr: [{ method: "otp", timestamp: now() - 3600 }] }), "pending"); // an old code
  assert.equal(confirm("ana", { ...o, amr: [{ method: "otp", timestamp: now() }] }), "approved");
  assert.equal(signIn("ana", { ...o, session: newSession() }), "approved"); // the country is known now
});

test("the same rule stops EMON HASAN; the email code opens it, an email changed by a thief does not", { skip }, () => {
  assert.equal(signIn("boss", { d: "boss" }), "approved");
  const o = { d: "boss", ip: "192.0.2.60", place: "US-New.York", session: newSession(), amr: [{ method: "recovery", timestamp: now() }] };
  assert.equal(signIn("boss", o), "pending");
  db(`update auth.users set email = 'thief@example.test' where id = '${U.boss}'`);
  assert.equal(confirm("boss", o), "pending");
  db(`update auth.users set email = 'boss@example.test' where id = '${U.boss}'`);
  assert.equal(confirm("boss", o), "approved");
});

test("Face ID counts only when it was added on an approved device; the checks are seen by nobody", { skip }, () => {
  const o = { d: "boss2", session: newSession(), amr: [{ method: "passkey", timestamp: now() + 1 }] };
  db(`insert into auth.webauthn_credentials (user_id) values ('${U.boss}')`);
  assert.equal(signIn("boss", o), "pending");
  ask("boss", "select public.passkey_known()", o); // not from an approved device: it does not count
  assert.equal(confirm("boss", o), "pending");
  ask("boss", "select public.passkey_known()", { d: "boss", session: newSession() });
  assert.equal(confirm("boss", { ...o, amr: [{ method: "passkey", timestamp: now() + 1 }] }), "approved");
  assert.equal(db("select string_agg(passed::text, ',' order by id) from private.face_checks"), "false,true");
  assert.throws(() => ask("boss", "select count(*) from private.face_checks", { d: "boss" }), /permission denied/);
  assert.throws(() => db("delete from private.face_checks"), /cannot be changed or deleted/);
});

test("after 3 tries that failed only Face ID opens it, not the email code", { skip }, () => {
  const o = { d: "boss3", session: newSession() }, code = [{ method: "otp", timestamp: now() + 1 }];
  assert.equal(signIn("boss", o), "pending");
  for (let i = 0; i < 3; i++) assert.equal(confirm("boss", { ...o, amr: [{ method: "password", timestamp: now() }] }), "pending");
  assert.equal(JSON.parse(ask("boss", "select public.device_hold()", o)).face, true);
  assert.equal(confirm("boss", { ...o, amr: code }), "pending");
  assert.equal(confirm("boss", { ...o, amr: [{ method: "passkey", timestamp: now() + 1 }] }), "approved");
});

test("a new device of an employee waits for EMON HASAN, also with an email code", { skip }, () => {
  const o = { d: "ben2", session: newSession(), amr: [{ method: "otp", timestamp: now() }] };
  assert.equal(signIn("ben", o), "pending");
  assert.throws(() => confirm("ben", o), /EMON HASAN must approve/);
});

test("3 wrong passwords block the stranger's device, with the right password too; the owner keeps working", { skip }, () => {
  const thief = { d: "thief", ip: "192.0.2.99" };
  for (let i = 1; i <= 2; i++) assert.equal(wrong("ben", thief).left, 3 - i);
  assert.equal(state("ben", thief), false);
  assert.equal(wrong("ben", thief).blocked, true);
  assert.equal(state("ben", thief), true);
  assert.equal(signIn("ben", thief), "blocked");
  assert.equal(state("ben", { d: "ben" }), false);
  assert.equal(state("ben", { d: "ben", ip: "192.0.2.99" }), false); // on the same internet as the thief
  assert.equal(signIn("ben", { d: "ben" }), "approved");
  assert.ok(events("ben").includes("signed_in:RIGHT PASSWORD, BLOCKED DEVICE"));
  // EMON HASAN sees the block and opens it
  const b = JSON.parse(ask("boss", "select public.login_watch()", { d: "boss" })).blocks;
  assert.deepEqual(b.map((x) => [x.why, x.person, x.ip]), [["3 WRONG PASSWORDS", "BEN REYES", "192.0.2.99"]]);
  ask("boss", `select public.login_unblock(${b[0].id})`, { d: "boss" });
  assert.equal(state("ben", thief), false);
  assert.equal(signIn("ben", thief), "pending");
});

test("a person who mistypes on the own device waits 15 minutes, not longer", { skip }, () => {
  for (let i = 0; i < 2; i++) wrong("ana@example.test", { d: "ana" });
  const r = wrong("ana@example.test", { d: "ana" });
  assert.deepEqual([r.blocked, r.minutes], [true, 15]);
});

test("a device that tries other logins, and an address that changes its device each time, are blocked", { skip }, () => {
  const o = { d: "robot", ip: "192.0.2.101" };
  ["aaa1", "yaa2"].forEach((l) => assert.equal(wrong(l, o).blocked, false));
  assert.equal(wrong("ccc3", o).blocked, true);
  let r; for (let i = 0; i < 10; i++) r = wrong("ana", { d: "many" + i, ip: "192.0.2.102" });
  assert.equal(r.blocked, true);
  assert.equal(state("boss", { d: "fresh", ip: "192.0.2.102" }), true);
  assert.equal(state("boss", { d: "boss", ip: "192.0.2.102" }), false);
  assert.equal(db("select person from public.login_log where device_id like 'device-robot%' and event = 'wrong_password' order by id limit 1"), "AAA***"); // what was typed is not kept
});

test("the login record: everybody sees only the own part, nobody changes or deletes it", { skip }, () => {
  assert.equal(ask("ben", `select count(*) from public.login_log where user_id is distinct from '${U.ben}'`, { d: "ben" }), "0");
  assert.equal(ask(null, "select has_table_privilege('anon', 'public.login_log', 'select')", { d: "x" }), "f");
  for (const s of ["delete from public.login_log", "update public.login_log set ip = null"]) {
    assert.throws(() => ask("boss", s, { d: "boss" }), /permission denied/);
    assert.throws(() => db(s), /cannot be changed or deleted/);
  }
  assert.throws(() => ask("ben", "select public.login_watch()", { d: "ben" }), /Not allowed/);
  assert.throws(() => ask("ben", "select private.open_my_newest_device()", { d: "ben" }), /permission denied/);
});

test("the way back for EMON HASAN in the SQL Editor, and the update can run again", { skip }, () => {
  assert.equal(signIn("boss", { d: "boss8", place: "BR-Rio" }), "pending"); // a stranger waits too
  assert.equal(signIn("boss", { d: "boss9", place: "JP-Tokyo" }), "pending");
  assert.match(db("select private.open_my_newest_device()"), /^MORE THAN ONE DEVICE WAITS.*1 = .* BR.*2 = .* JP/);
  assert.match(db("select private.open_my_newest_device(2)"), /^OPENED/);
  assert.equal(events("boss").at(-1), "opened:OPENED BY HAND IN THE SQL EDITOR");
  assert.equal(signIn("boss", { d: "boss9", place: "JP-Tokyo" }), "approved");
  const out = db(readFileSync(new URL("320_login_watch.sql", SUPA), "utf8")).split("\n").pop();
  assert.equal(out, "320 OK: every login is watched · SQL 290: OK");
});

test("the work history: written by itself, opened only by EMON HASAN after the check", { skip }, () => {
  const s = newSession(), o = { d: "ben", session: s }, day = "(now() at time zone 'Asia/Manila')::date";
  ask("ben", "select public.use_ping(array['invoices', 'invoices', 'BAD KEY'])", o);
  db(`update private.work_time set last_at = now() - interval '5 minutes' where session_id = '${s}'`);
  ask("ben", "select public.use_ping(array['payments'])", o);
  db(`update private.work_time set last_at = now() - interval '3 hours' where session_id = '${s}'`); // away: not counted
  ask("ben", "select public.use_ping()", o);
  const as = (sql) => db(`begin; select set_config('request.jwt.claims', '${JSON.stringify({ sub: U.ben, session_id: s })}', true) \\g /dev/null\n${sql}; commit;`);
  as("insert into public.announcements (title, body) values ('SHOP', 'x')");
  as("update public.announcements set title = 'NEW SHOP' where title in ('SHOP','NEW SHOP')");
  as("update public.announcements set title = title where title in ('SHOP','NEW SHOP')"); // nothing changed: no line
  const b = { d: "boss", session: newSession() };
  assert.throws(() => ask("ben", `select public.work_day(${day})`, o), /Not allowed/);
  assert.throws(() => ask("boss", "select * from private.work_log", b), /permission denied/);
  assert.equal(JSON.parse(ask("boss", `select public.work_day(${day})`, b)).locked, true);
  db(`insert into private.work_keys values ('${b.session}', '${U.boss}', now() + interval '10 minutes')`);
  const r = JSON.parse(ask("boss", `select public.work_day(${day})`, b)), t = r.times.find((x) => x.session === s);
  assert.ok(Math.abs(t.seconds - 300) <= 2); assert.deepEqual(t.pages, { invoices: 2, payments: 1 });
  assert.deepEqual(r.acts.filter((x) => x.session === s && x.tbl === "announcements").map((x) => [x.action, x.label, x.fields]), [["changed", "NEW SHOP", "title"], ["saved", "SHOP", null]]);
  assert.equal(events("boss").at(-1), "history_opened");
  assert.throws(() => db("delete from private.work_log"), /cannot be changed or deleted/);
  assert.match(db(readFileSync(new URL("321_work_history.sql", SUPA), "utf8")).split("\n").pop(), /^321 OK: the work history is on for \d+ kinds/);
});

test("EMON HASAN's check opens the work history for that login only", { skip }, () => {
  const b = { d: "boss", session: newSession() };
  db("create or replace function private.vault_check(p_profile uuid, p_pin text) returns jsonb language sql as $f$ select jsonb_build_object('ok', p_pin = 'right') $f$");
  const open = (x) => JSON.parse(ask("boss", "select public.work_day(current_date)", x)).locked;
  ask("boss", "select public.vault_open('wrong')", b); assert.equal(open(b), true);
  ask("boss", "select public.vault_open('right')", b); assert.equal(open(b), false);
  assert.equal(open({ d: "boss", session: newSession() }), true);
});

// ---------- SQL 322: one trusted device ----------
const J = (who, sql, o) => JSON.parse(ask(who, `select public.${sql}`, o) || "null");
const CAT = "30000000-0000-4000-8000-000000000001", fresh = (d) => ({ d, session: newSession() });
const FILE322 = () => db(readFileSync(new URL("322_trusted_devices.sql", SUPA), "utf8")).split("\n").pop();
const data = `'{"model":"SAMSUNG A15","serial":"SN 123","phone":"0917","reason":"FIRST TRUSTED DEVICE"}'`;
const devRow = (d, col) => db(`select ${col} from public.user_devices where user_id = '${CAT}' and device_id = '${dev(d)}'`);

test("322: today's devices keep working: the one used last is trusted, the others work 1 month", { skip }, () => {
  U.cat = CAT;
  db(`set session_replication_role = replica;
    insert into auth.users (id, email) values ('${CAT}', 'cat@example.test');
    insert into public.profiles (id, email, username, full_name, role, status) values ('${CAT}', 'cat@example.test', 'cat', 'CAT LIM', 'staff', 'active');
    drop view public.user_devices_list; drop index public.user_devices_one_trusted; drop trigger zz_device_life on public.user_devices;
    alter table public.user_devices drop column trusted cascade, drop column expires_at, drop column waits_for;
    create view public.user_devices_list with (security_invoker = true) as select d.id, d.user_id, d.device_id, d.name, d.status, d.how, d.ip_address, d.first_seen, d.last_seen, d.decided_by, d.decided_by_name, d.decided_at, p.full_name, p.email, p.role from public.user_devices d join public.profiles p on p.id = d.user_id;
    insert into public.user_devices (user_id, device_id, name, status, last_seen) values ('${CAT}', '${dev("cat-old")}', 'TABLET', 'approved', now() - interval '9 days'), ('${CAT}', '${dev("cat")}', 'PHONE', 'approved', now()), ('${CAT}', '${dev("cat-x")}', 'OLD PC', 'blocked', now());`);
  assert.match(FILE322(), /^322 OK: \d+ trusted devices, \d+ other devices.*Requests list: OK$/);
  assert.equal(devRow("cat", "trusted || ' ' || coalesce(expires_at::text, 'no end')"), "true no end");
  assert.equal(devRow("cat-old", "trusted || ' ' || (expires_at::date - current_date between 27 and 32)"), "false true");
  assert.equal(devRow("cat-x", "trusted"), "f");
  assert.match(FILE322(), /^322 OK/); // again: nothing moves
  const file323 = () => db(readFileSync(new URL("323_device_list_reader.sql", SUPA), "utf8")).split("\n").pop();
  file323(); // the list reads with the rights of the reader (every later check of the list uses this one)
  assert.match(file323(), /^323/);
  assert.match(db("select reloptions::text from pg_class where oid = 'public.user_devices_list'::regclass"), /security_invoker=true/);
  assert.equal(signIn("cat", { d: "cat" }), "approved");
  assert.equal(signIn("cat", { d: "cat-old" }), "approved");
});

test("322: YES gives a code for 5 minutes, one time, and the trusted device keeps working", { skip }, () => {
  const n = fresh("cat-n1"), t = fresh("cat");
  assert.equal(signIn("cat", n), "pending");
  assert.equal(ask("cat", "select public.device_ok()", n), "f");
  let a = J("cat", "device_ask(true)", n);
  assert.equal(a.trusted, "TEST PHONE"); assert.equal(a.answer, null); assert.equal(a.wait, 180);
  assert.equal(J("cat", "device_asks()", n).length, 0); // the new device cannot answer itself
  assert.equal(J("cat", "device_asks()", fresh("cat-old")).length, 0); // nor another device
  assert.throws(() => J("cat", "device_code()", n), /Only your trusted device/);
  const q = J("cat", "device_asks()", t);
  assert.equal(q.length, 1);
  assert.throws(() => J("cat", `device_answer('${q[0].id}', true)`, n), /Only your trusted device/);
  assert.deepEqual(J("ben", "device_asks()", { d: "ben" }), []); // another person sees nothing
  const c = J("cat", `device_answer('${q[0].id}', true)`, t);
  assert.match(c.code, /^\d{6}$/); assert.match(c.qr, /^EODEV:[0-9a-f]{64}$/); assert.equal(c.seconds, 300);
  assert.equal(J("cat", "device_ask()", n).answer, "yes");
  const bad = String((+c.code + 1) % 1e6).padStart(6, "0");
  assert.match(J("cat", `device_use('${bad}')`, n).error, /Wrong code. 4 tries left/);
  assert.equal(J("cat", `device_use('${c.code}')`, n).status, "approved");
  assert.equal(signIn("cat", n), "approved"); assert.equal(signIn("cat", t), "approved");
  assert.equal(devRow("cat-n1", "expires_at::date - current_date between 27 and 32"), "t");
  const m = fresh("cat-n2"); signIn("cat", m);
  assert.match(J("cat", `device_use('${c.code}')`, m).error, /no code now/); // used one time
  // the QR code from My Devices, too old, then a new one; 5 wrong codes end a code
  const o = J("cat", "device_code()", t);
  db("update private.device_codes set until = now() - interval '1 second' where used_at is null");
  assert.match(J("cat", `device_use('${o.qr}')`, m).error, /older than 5 minutes/);
  const x = J("cat", "device_code()", t);
  for (let i = 0; i < 5; i++) J("cat", "device_use('EODEV:00')", m);
  assert.match(J("cat", `device_use('${x.qr}')`, m).error, /no code now/);
  assert.equal(J("cat", `device_use('${J("cat", "device_code()", t).qr}')`, m).status, "approved");
  assert.equal(events("cat").filter((e) => e.startsWith("device_code_wrong")).length, 6);
});

test("322: NO blocks the new device and EMON HASAN is told at once", { skip }, () => {
  const n = fresh("cat-thief"), t = fresh("cat");
  signIn("cat", n); J("cat", "device_ask(true)", n);
  const q = J("cat", "device_asks()", t);
  db(`delete from public.notifications where user_id = '${U.boss}'`);
  assert.equal(J("cat", `device_answer('${q[0].id}', false)`, t).blocked, true);
  assert.equal(signIn("cat", n), "blocked");
  assert.throws(() => J("cat", "device_use('123456')", n), /cannot be opened with a code/);
  assert.equal(J("cat", `device_answer('${q[0].id}', true)`, t).old, true);
  assert.equal(db(`select title from public.notifications where user_id = '${U.boss}'`), "LOGIN BLOCKED: NOT THE PERSON");
});

test("322: asking again waits 3, 6, 12, 24 minutes and starts again after 1 day", { skip }, () => {
  const n = fresh("cat-n3"); signIn("cat", n);
  const waits = [], older = (iv) => db(`update private.device_asks set at = at - interval '${iv}' where device = (select id from public.user_devices where device_id = '${dev("cat-n3")}')`);
  for (const m of [3, 6, 12, 24]) { waits.push(J("cat", "device_ask(true)", n).wait / 60); J("cat", "device_ask(true)", n); older(`${m} minutes 1 second`); }
  assert.deepEqual(waits, [3, 6, 12, 24]);
  assert.equal(db(`select count(*) from private.device_asks a join public.user_devices d on d.id = a.device where d.device_id = '${dev("cat-n3")}'`), "4"); // too early: not sent
  older("1 day");
  assert.equal(J("cat", "device_ask(true)", n).wait, 180);
});

test("322: after 1 month another device is closed, stays in the list and is opened again; the trusted one has no end", { skip }, () => {
  const n = fresh("cat-n1"), t = fresh("cat");
  db(`update public.user_devices set expires_at = now() - interval '1 minute' where device_id = '${dev("cat-n1")}'`);
  assert.equal(ask("cat", "select public.device_ok()", n), "f"); // at once, also before the next check
  assert.equal(J("cat", "my_devices()", t).devices.find((d) => d.ends && new Date(d.ends) < new Date()).status, "expired");
  assert.equal(signIn("cat", n), "pending");
  J("cat", "device_ask(true)", n);
  assert.ok(J("cat", "device_asks()", t).length); // the question comes again
  assert.equal(J("cat", `device_use('${J("cat", "device_code()", t).code}')`, n).status, "approved");
  const l = J("cat", "my_devices()", t);
  assert.equal(l.trusted_here, true); assert.equal(l.devices[0].trusted, true); assert.equal(l.devices[0].ends, null); assert.ok(!JSON.stringify(l).includes("0123456789abcdef"));
});

test("322: a new trusted device: the printed request, and only the check of the Requests list approves it", { skip }, () => {
  const n = fresh("cat-new"), b = fresh("boss"); signIn("cat", n);
  assert.throws(() => J("cat", `device_request('{"model":"X"}')`, n), /Fill in the brand/);
  const r = J("cat", `device_request(${data})`, n);
  assert.match(r.trx, /^E(?!20)\d{8}$/); assert.equal(r.status, "waiting");
  assert.equal(J("cat", "device_ask()", n).request.trx, r.trx); // printed again from the waiting page
  const list = ask("boss", "select public.request_list()", b), row = JSON.parse(list).find((x) => x.id === r.id);
  assert.equal(row.person, "CAT LIM"); assert.equal(row.printed, true);
  assert.ok(![r.trx, "SN 123"].some((x) => (list + ask("boss", "select to_jsonb(q) - 'data' from public.device_requests q", b)).includes(x)));
  assert.equal(JSON.parse(list).filter((x) => x.kind === "device" && !x.paper).length, 0); // the old device rows are gone
  assert.throws(() => ask("cat", `select private.device_request_decide('${r.id}', true, null)`, n), /permission denied/);
  assert.throws(() => ask("boss", `select private.device_request_decide('${r.id}', true, null)`, b), /permission denied/);
  assert.throws(() => ask("boss", `select public.device_decide('${devRow("cat-new", "id")}', 'approve')`, b), /printed request/);
  const verify = (trx, serial) => J("boss", `request_verify('device', '${r.id}', '${trx}', '{"name":"cat lim","serial":"${serial}"}')`, b);
  const decide = (pin) => J("boss", `request_decide('device', '${r.id}', 'approve', null, '${pin}')`, b);
  assert.equal(decide("right").ok, false); // no paper matched yet
  assert.equal(verify(r.trx, "SN 999").ok, false); assert.equal(verify("AAAAA-AAAAA", "SN 123").ok, false);
  const good = verify(r.trx.toLowerCase(), "sn123");
  assert.equal(good.ok, true); assert.ok(good.details.some(([k, v]) => k === "Brand and Model" && v === "SAMSUNG A15"));
  assert.equal(decide("wrong").ok, false); // the password or passkey is needed
  assert.equal(devRow("cat-new", "status"), "pending");
  assert.equal(decide("right").ok, true);
  assert.equal(devRow("cat-new", "status || trusted"), "approvedtrue");
  assert.equal(devRow("cat", "status || trusted || how"), "removedfalseREPLACED BY TEST PHONE");
  assert.equal(signIn("cat", n), "approved");
  assert.equal(db(`select count(*) from public.user_devices where user_id = '${CAT}' and trusted`), "1");
  assert.equal(ask("cat", "select count(*) from public.device_requests", n), "1");
  assert.equal(ask("ben", "select count(*) from public.device_requests", { d: "ben" }), "0");
});

test("322: EMON HASAN's trusted device is lost: the confirm step opens a new one, and nobody reads another device's number", { skip }, () => {
  db(`update public.user_devices set status = 'removed' where user_id = '${U.boss}'`);
  const o = { ...fresh("boss-lost"), amr: [{ method: "otp", timestamp: now() + 1 }] };
  assert.equal(signIn("boss", o), "pending");
  assert.equal(J("boss", "device_hold()", o).self, true);
  assert.equal(confirm("boss", o), "approved");
  assert.equal(signIn("boss", o), "approved");
  assert.equal(J("boss", `device_request(${data})`, o).status, "waiting");
  assert.throws(() => ask("cat", "select device_id from public.user_devices", { d: "cat-new" }), /permission denied/);
  assert.equal(ask("cat", "select count(device_id) || ' ' || count(*) from public.user_devices_list", { d: "cat-new" }).split(" ")[0], "0");
  assert.equal(ask("cat", `select count(*) from public.user_devices_list where user_id <> '${CAT}'`, { d: "cat-new" }), "0");
  assert.ok(+ask("boss", "select count(device_id) from public.user_devices_list", { d: "boss-lost" }) > 5);
  assert.ok(+ask("cat", "select count(*) from public.user_devices_list", { d: "cat-new" }) > 0); // own devices are there
  assert.throws(() => ask("cat", "select private.device_number(id) from public.user_devices", { d: "cat-new" }), /permission denied/);
  assert.throws(() => db("set role anon; select * from public.user_devices_list"), /permission denied/);
});

test("322: a trusted device stopped in a new country stays the trusted one after the confirm step", { skip }, () => {
  const o = { d: "cat-new", place: "JP-Tokyo", session: newSession() };
  assert.equal(signIn("cat", o), "pending");
  assert.throws(() => J("cat", "device_code()", o), /Only your trusted device/);
  assert.equal(confirm("cat", { ...o, amr: [{ method: "otp", timestamp: now() + 1 }] }), "approved");
  assert.equal(devRow("cat-new", "trusted || coalesce(expires_at::text, '')"), "true");
});

// ---------- SQL 333: the authenticator app ----------
const otpNow = (key, step = 0) => { // what the app on the phone shows: made here, not with the server's own function
  const bits = [...key].map((c) => "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567".indexOf(c).toString(2).padStart(5, "0")).join("");
  const n = Buffer.alloc(8); n.writeBigInt64BE(BigInt(Math.floor(Date.now() / 30000) + step));
  const h = createHmac("sha1", Buffer.from(bits.match(/.{8}/g).map((b) => parseInt(b, 2)))).update(n).digest(), o = h[19] & 15;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1e6).padStart(6, "0");
};
const freeOtp = () => db("update private.login_otp set last_step = 0, tries = 0, locked_until = null; set session_replication_role = replica; delete from public.login_log where event = 'not_confirmed'");
const danRow = (d, col) => db(`select ${col} from public.user_devices where user_id = '${U.dan}' and device_id = '${dev(d)}'`);
let KEY, CODES;

test("333: the app is linked only on an open device, with the password, and after its first right code", { skip }, () => {
  U.dan = "40000000-0000-4000-8000-000000000001";
  db(`set session_replication_role = replica; insert into auth.users (id, email) values ('${U.dan}', 'dan@example.test');
    insert into public.profiles (id, email, username, full_name, role, status) values ('${U.dan}', 'dan@example.test', 'dan', 'DAN LIM', 'staff', 'active');
    insert into private.login_mails values ('${U.dan}', 'dan@example.test'); insert into private.login_places (user_id, country) values ('${U.dan}', 'PH') on conflict do nothing;`);
  // the real password check again (a test above put its own in its place)
  db(readFileSync(new URL("226_fingerprint_authorize.sql", SUPA), "utf8").match(/create or replace function private\.vault_check[\s\S]*?\nend \$\$;/)[0]);
  assert.match(db(readFileSync(new URL("333_authenticator_app.sql", SUPA), "utf8")), /333 OK/); // a second run (320 was run again above)
  db(`update auth.users set encrypted_password = extensions.crypt('Right-pass-1', extensions.gen_salt('bf', 4))`);
  const t = fresh("dan"), n = fresh("otp-n1"); signIn("dan", t); signIn("dan", n);
  assert.deepEqual(J("dan", "otp_state()", t), { on: false });
  for (const f of ["otp_state()", "otp_start('Right-pass-1')", "otp_link('123456')", "otp_codes('Right-pass-1')", "otp_remove('Right-pass-1')"]) assert.throws(() => J("dan", f, n), /Not allowed|Open this device first/, f);
  assert.match(J("dan", "otp_start('wrong')", t).why, /Wrong password/);
  const s = J("dan", "otp_start('Right-pass-1')", t); KEY = s.key;
  assert.match(KEY, /^[A-Z2-7]{32}$/); assert.ok(s.uri.startsWith("otpauth://totp/EMON%20OVERRUNS:") && s.uri.includes(`secret=${KEY}`));
  assert.equal(J("dan", "device_hold()", n).otp, false); // not before the first right code
  assert.match(J("dan", `device_otp('${otpNow(KEY)}')`, n).error, /No authenticator app/);
  assert.equal(J("dan", `otp_link('${otpNow(KEY, 40)}')`, t).ok, false);
  CODES = J("dan", `otp_link('${otpNow(KEY)}')`, t).codes;
  assert.equal(new Set(CODES).size, 8); assert.match(CODES[0], /^[A-Z2-7]{5}-[A-Z2-7]{5}$/);
  assert.equal(J("dan", "otp_state()", t).codes, 8);
  assert.throws(() => db("set role authenticated; select secret from private.login_otp"), /permission denied/);
  assert.throws(() => ask(null, "select public.device_otp('123456')", n), /permission denied/);
});

test("333: a new device and a stopped login open with the code, one time; a normal login is never asked", { skip }, () => {
  const t = fresh("dan"), n = fresh("otp-n1"); freeOtp();
  assert.equal(signIn("dan", t), "approved"); // the daily device: no code
  assert.equal(J("dan", "device_hold()", n).otp, true);
  const c = otpNow(KEY);
  assert.equal(J("dan", `device_otp('${c}')`, n).status, "approved");
  assert.equal(ask("dan", "select public.device_ok()", n), "t");
  assert.equal(danRow("otp-n1", "how || ' ' || trusted || ' ' || (expires_at::date - current_date between 27 and 32)"), "CONFIRMED: AUTHENTICATOR APP false true");
  const m = fresh("otp-n2"); signIn("dan", m);
  assert.match(J("dan", `device_otp('${c}')`, m).error, /Wrong code/); // used one time
  const abroad = { ...fresh("otp-n1"), ip: "192.0.2.77", place: "RU-Moscow" };
  assert.equal(signIn("dan", abroad), "pending"); freeOtp();
  assert.equal(J("dan", "device_hold()", abroad).self, true);
  assert.equal(J("dan", `device_otp('${otpNow(KEY)}')`, abroad).status, "approved");
  // a recovery code: small letters too, one time
  assert.equal(J("dan", `device_otp('${CODES[0].toLowerCase()}')`, m).status, "approved");
  assert.equal(J("dan", "otp_state()", t).codes, 7);
  const o = fresh("otp-n3"); signIn("dan", o);
  assert.match(J("dan", `device_otp('${CODES[0]}')`, o).error, /Wrong code/);
  // the code of one person opens nothing for another
  const b = fresh("otp-ben"); signIn("ben", b);
  assert.match(J("ben", `device_otp('${otpNow(KEY)}')`, b).error, /No authenticator app/);
});

test("333: 3 wrong tries close one device to codes, 5 on any devices lock the codes for 1 hour, and a blocked device stays blocked", { skip }, () => {
  freeOtp(); db(`delete from public.notifications where title = 'WRONG LOGIN CODES'`);
  const a = fresh("otp-n3"), b = fresh("otp-n4"), c = fresh("otp-n5"); signIn("dan", b); signIn("dan", c);
  const r = [1, 2, 3].map(() => J("dan", "device_otp('ABCDEFGHJK')", a));
  assert.equal(r[2].face, true);
  assert.match(J("dan", `device_otp('${otpNow(KEY)}')`, a).error, /3 tries failed/); // also the right code
  J("dan", "device_otp('ABCDEFGHJK')", b);
  assert.match(J("dan", "device_otp('ABCDEFGHJK')", b).error, /Locked after 5 wrong codes/);
  assert.match(J("dan", `device_otp('${otpNow(KEY)}')`, c).error, /Locked after 5 wrong codes/); // a fresh device does not help
  assert.equal(db("select count(*) from public.notifications where title = 'WRONG LOGIN CODES'"), "2");
  freeOtp(); db(`update public.user_devices set status = 'blocked' where device_id = '${dev("otp-n5")}'`);
  assert.throws(() => J("dan", `device_otp('${otpNow(KEY)}')`, c), /must approve/);
});

test("333: a new app replaces the old one only when it is confirmed; EMON HASAN removes a lost one, others cannot", { skip }, () => {
  freeOtp(); const t = fresh("dan"), n = fresh("otp-n6"); signIn("dan", n);
  const k2 = J("dan", "otp_start('Right-pass-1')", t).key, u = U.dan;
  assert.equal(J("dan", `device_otp('${otpNow(KEY)}')`, n).status, "approved"); // the old one still works
  assert.equal(J("dan", `otp_link('${otpNow(k2)}')`, t).ok, true);
  const m = fresh("otp-n7"); signIn("dan", m);
  assert.match(J("dan", `device_otp('${CODES[1]}')`, m).error, /Wrong code/); // old recovery codes are gone
  assert.throws(() => J("ben", `otp_remove('Right-pass-1', '${u}')`, fresh("ben")), /Only EMON HASAN/);
  assert.throws(() => J("ben", `otp_state('${u}')`, fresh("ben")), /Not allowed/);
  db(`set session_replication_role = replica; update public.user_devices set status = 'approved', held = null, expires_at = null where device_id = '${dev("boss")}'`);
  assert.equal(J("boss", `otp_state('${u}')`, fresh("boss")).on, true);
  assert.match(J("boss", `otp_remove('nope', '${u}')`, fresh("boss")).why, /Wrong password/);
  assert.equal(J("boss", `otp_remove('Right-pass-1', '${u}')`, fresh("boss")).ok, true);
  assert.equal(J("dan", "device_hold()", m).otp, false);
  assert.deepEqual(events("dan").filter((e) => e.startsWith("otp_")), ["otp_on", "otp_on:REPLACED THE OLD APP", "otp_off:BY EMON HASAN"]);
});

// ---------- SQL 338: the passcode after the ID card ----------
let CARD = "", PASS = "805213";
const card = (d, fn = "state", code = PASS, o = {}) => JSON.parse(ask(null, `select to_jsonb(public.${fn === "state" ? `card_passcode_state('${CARD}')` : `card_passcode('${CARD}', '${code}', 'TEST PHONE')`})`, { d, ...o }));
const calm = () => db("delete from private.rate_hits; delete from private.login_blocks; set session_replication_role = replica; delete from public.login_log where event in ('wrong_password','blocked')");

test("338: the passcode is made on an open device with the password; an easy one is refused; nobody reads it", { skip }, () => {
  calm();
  db(`set session_replication_role = replica; update auth.users set email_confirmed_at = now() where id = '${U.dan}';
    insert into public.employees (id, employee_no, first_name, last_name, email, status, profile_id, date_of_birth) values ('60000000-0000-4000-8000-000000000001', 'EOID-2026-0901', 'DAN', 'LIM', 'dan@example.test', 'active', '${U.dan}', '1990-07-24');
    insert into public.employee_cards (id, employee_id, card_no, valid_until, activated_at) values ('60000000-0000-4000-8000-000000000002', '60000000-0000-4000-8000-000000000001', 'EOID-2026-0901', current_date + 90, now());
    insert into private.employee_card_keys (card_id, secret) values ('60000000-0000-4000-8000-000000000002', '${"AB".repeat(20)}') on conflict (card_id) do update set secret = excluded.secret;`);
  CARD = `EMONID|EOID-2026-0901|${"AB".repeat(20)}`;
  const t = fresh("dan"), n = fresh("pc-new"); signIn("dan", t); signIn("dan", n);
  assert.deepEqual(J("dan", "passcode_state()", t), { on: false });
  assert.equal(card("dan"), "none");
  for (const f of ["passcode_state()", `passcode_set('${PASS}', 'Right-pass-1')`, "passcode_remove()"]) assert.throws(() => J("dan", f, n), /Not allowed|Open this device first/, f);
  for (const c of ["111111", "123456", "654321", "890123", "121212", "123123", "072490", "240790", "900724"]) assert.equal(J("dan", `passcode_set('${c}', 'Right-pass-1')`, t).weak, true, c);
  assert.match(J("dan", "passcode_set('12a456', 'Right-pass-1')", t).why, /6 numbers/);
  assert.match(J("dan", `passcode_set('${PASS}', 'wrong')`, t).why, /Wrong password/);
  assert.equal(J("dan", `passcode_set('${PASS}', 'Right-pass-1')`, t).ok, true);
  assert.equal(J("dan", "passcode_state()", t).on, true);
  assert.throws(() => db("set role authenticated; select hash from private.login_passcodes"), /permission denied/);
  assert.throws(() => ask("dan", `select private.passcode_session('${U.dan}')`, t), /permission denied/);
  assert.throws(() => ask(null, `select private.passcode_session('${U.dan}')`, n), /permission denied/);
});

test("338: the card and the passcode sign in only on a device that is open for this person", { skip }, () => {
  calm();
  assert.equal(card("dan"), "ready");
  const r = card("dan", "go");
  assert.equal(r.ok, true); assert.match(r.token, /^[a-z2-7]{12}$/);
  assert.equal(db(`select s.aal || ' ' || a.authentication_method || ' ' || r.revoked || ' ' || r.user_id from auth.refresh_tokens r join auth.sessions s on s.id = r.session_id join auth.mfa_amr_claims a on a.session_id = s.id where r.token = '${r.token}'`), `aal1 password false ${U.dan}`);
  // a new device, another person's device, one that ended or is held: the password, also with the right passcode
  const no = (d) => { assert.equal(card(d), "new_device", d); assert.deepEqual(card(d, "go"), { ok: false, password: true }, d); };
  no("pc-new"); no("pc-never"); no("ben");
  const row = (v) => db(`set session_replication_role = replica; update public.user_devices set ${v} where user_id = '${U.dan}' and device_id = '${dev("dan")}'`);
  calm(); row("expires_at = now() - interval '1 day'"); no("dan"); row("expires_at = null, held = 'X'"); no("dan"); row("held = null");
  // a card that ended, and a wrong code of the card
  db("set session_replication_role = replica; update public.employee_cards set status = 'blacklisted' where card_no = 'EOID-2026-0901'");
  assert.equal(card("dan"), "none"); assert.equal(card("dan", "go").token, undefined);
  db("set session_replication_role = replica; update public.employee_cards set status = 'active' where card_no = 'EOID-2026-0901'");
  const good = CARD; CARD = good.replace(/AB$/, "AC"); assert.equal(card("dan"), "none"); assert.equal(card("dan", "go").ok, false); CARD = good;
});

test("338: 3 wrong passcodes stop the device, 10 in a row remove the passcode, a right one starts the count again", { skip }, () => {
  calm(); db("update private.login_passcodes set tries = 0");
  const bad = () => card("dan", "go", "999990");
  assert.equal(bad().left, 2); assert.equal(bad().left, 1); assert.equal(bad().blocked, true);
  assert.equal(card("dan", "go").blocked, true); // the right one too
  calm(); assert.equal(card("dan", "go").ok, true);
  assert.equal(db("select tries from private.login_passcodes"), "0");
  for (let i = 0; i < 10; i++) { calm(); assert.equal(bad().ok, false); }
  calm(); assert.equal(card("dan"), "none");
  assert.equal(events("dan").at(-1), "passcode_off:10 WRONG PASSCODES");
  assert.equal(db(`select count(*) from public.notifications where user_id = '${U.dan}' and title = 'PASSCODE REMOVED'`), "1");
  // made again and removed by the person; the update can run again
  const t = fresh("dan"); J("dan", `passcode_set('${PASS}', 'Right-pass-1')`, t);
  assert.match(db(readFileSync(new URL("338_passcode.sql", SUPA), "utf8")).split("\n").pop(), /^338 OK/);
  assert.equal(card("dan"), "ready");
  ask("dan", "select public.passcode_remove()", t); assert.equal(card("dan"), "none");
});
