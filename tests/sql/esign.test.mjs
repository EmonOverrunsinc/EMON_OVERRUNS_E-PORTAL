// The digital signature (SQL 193, 250, 330) on a copy of the whole database: a record nobody changed shows VERIFIED, whatever
// clock the function that saved it works in, and a record changed after signing still shows CHANGED.
// Needs DATABASE_URL (see README.md); without it these tests are skipped.
import { test, before } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";

const DB = process.env.DATABASE_URL, NAME = "eo_esign_test";
const SUPA = new URL("../../supabase/", import.meta.url);
const skip = DB ? false : "DATABASE_URL is not set (an empty PostgreSQL database for the tests)";
const at = (name) => { const u = new URL(DB); u.pathname = "/" + name; return u.href; };
const run = (url, sql) => execFileSync("psql", [url, "-X", "-q", "-At", "-v", "ON_ERROR_STOP=1"], { input: sql, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"], maxBuffer: 1e8,
  env: { ...process.env, PGOPTIONS: "-c client_min_messages=error -c search_path=public,extensions -c timezone=UTC" } });
const db = (sql) => run(at(NAME), sql).trim();
const ONLY_LIVE = /^(197|224|253)_/; // each gives back one real ID card: it needs the live records
const FIX = "330_esign_one_clock.sql";
const sqlOf = (f) => `\\echo ${f}\nbegin;\n${readFileSync(new URL(f, SUPA), "utf8").replace(/\r/g, "").replace(/create extension if not exists pg_(cron|net)[^;\n]*;?/gi, "select 1;")}\n;commit;`;

const BOSS = "10000000-0000-4000-8000-000000000001", CUST = "30000000-0000-4000-8000-000000000001", ORDER = (n) => `40000000-0000-4000-8000-00000000000${n}`;
const asBoss = (sql) => db(`select set_config('request.jwt.claims', '${JSON.stringify({ sub: BOSS, role: "authenticated" })}', false) \\g /dev/null\n${sql};`);
const invoiceOf = (n) => db(`select invoice_id from public.customer_orders where id = '${ORDER(n)}'`);
const state = (table, id) => asBoss(`select public.esign_verify('${table}', '${id}') ->> 'state'`);
const paper = (id) => asBoss(`select public.esign_check('${id}') ->> 'state'`);
const complete = (n) => asBoss(`select status from public.complete_customer_order('${ORDER(n)}')`);

before(() => {
  if (!DB) return;
  run(DB, `drop database if exists ${NAME} with (force);`);
  run(DB, `create database ${NAME};`);
  const files = ["portal_init.sql", ...readdirSync(SUPA).filter((f) => /^\d{3}_.*\.sql$/.test(f) && !ONLY_LIVE.test(f) && f !== FIX).sort()];
  run(at(NAME), readFileSync(new URL("supabase-shim.sql", import.meta.url), "utf8") + "\ncreate table auth.webauthn_credentials (id uuid primary key default gen_random_uuid(), user_id uuid, created_at timestamptz default now());");
  try { run(at(NAME), `set synchronous_commit = off;\n${files.map(sqlOf).join("\n")}`); }
  catch (e) { throw new Error(`${(String(e.stdout).match(/^\w+\.sql$/gm) || ["?"]).pop()}: ${String(e.stderr || e).slice(0, 600)}`); }
  db(`alter table public.customers drop constraint customers_location_check_check;
    set session_replication_role = replica;
    update public.company_settings set legal_version = '', device_approval = false where id = 1;
    insert into auth.users (id, email) values ('${BOSS}', 'boss@example.test');
    insert into public.profiles (id, email, username, full_name, role, status) values ('${BOSS}', 'boss@example.test', 'boss', 'THE BOSS', 'admin', 'active');
    insert into public.employees (id, profile_id, first_name, last_name, email) values ('20000000-0000-4000-8000-000000000001', '${BOSS}', 'THE', 'BOSS', 'boss@example.test');
    insert into public.customers (id, first_name, last_name, status, address, location_check) values ('${CUST}', 'TEST', 'CUSTOMER', 'active', 'X', 'ok');
    ${[1, 2].map((n) => `insert into public.order_assignees (order_id, employee_id, profile_id, full_name) values ('${ORDER(n)}', '20000000-0000-4000-8000-000000000001', '${BOSS}', 'THE BOSS');`).join("\n")}
    ${[1, 2].map((n) => `insert into public.customer_orders (id, order_no, customer_id, status, rider_name, delivery_photos, total_boxes, total_pcs, total_amount, payment_terms, order_date)
      values ('${ORDER(n)}', 'ORD-${n}', '${CUST}', 'approved', 'RIDER', array['x'], 30, 300, 5000, '60 DAYS', current_date);`).join("\n")}`);
  complete(1); // signed the old way, before 330
  run(at(NAME), sqlOf(FIX));
  complete(2); // signed after 330
});

test("an invoice made by COMPLETE DELIVERY and not changed shows VERIFIED, signed before or after 330", { skip }, () => {
  for (const n of [1, 2]) {
    assert.equal(state("customer_invoices", invoiceOf(n)), "VALID");
    assert.equal(paper(invoiceOf(n)), "VALID");
    assert.equal(state("customer_orders", ORDER(n)), "VALID");
  }
});

test("the check changes no signature and leaves the clock of the session as it was", { skip }, () => {
  const count = () => db("select count(*) from public.esign_log");
  const n = count(); state("customer_invoices", invoiceOf(1)); assert.equal(count(), n);
  assert.equal(asBoss(`select set_config('timezone', 'Asia/Tokyo', false) \\g /dev/null\nselect public.esign_verify('customer_invoices', '${invoiceOf(1)}') ->> 'state';\nshow timezone`), "VALID\nAsia/Tokyo");
});

test("a record changed after signing without a signature still shows CHANGED", { skip }, () => {
  const change = (set) => db(`set session_replication_role = replica; update public.customer_invoices set ${set} where id = '${invoiceOf(1)}'`);
  change("total_amount = total_amount + 1"); assert.equal(state("customer_invoices", invoiceOf(1)), "CHANGED");
  change("total_amount = total_amount - 1"); assert.equal(state("customer_invoices", invoiceOf(1)), "VALID");
  change("created_at = created_at + interval '8 hours'"); assert.equal(state("customer_invoices", invoiceOf(1)), "CHANGED"); // another moment, not another clock
  assert.equal(paper(invoiceOf(1)), "CHANGED");
});
