// The login protection (SQL 320) on a copy of the whole database: what blocks a login, what must never block one, and the
// confirm step. Needs DATABASE_URL (see README.md); without it these tests are skipped.
import { test, before } from "node:test";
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
