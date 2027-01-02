// WHO CAN SEE WHAT. Every SQL file of supabase/ is run in its own empty database (so a file that cannot run is found
// too), then the rules are tried as a visitor, as staff with few menus, and as the Director.
// Needs DATABASE_URL (see README.md); without it these tests are skipped.
import { test, before } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { DB } from "./setup.mjs";

const skip = DB ? false : "DATABASE_URL is not set (an empty PostgreSQL database for the tests)";
const SUPA = new URL("../../supabase/", import.meta.url);
const NAME = "eo_security_test";
const at = (name) => { const u = new URL(DB); u.pathname = "/" + name; return u.href; };
const run = (url, sql) => execFileSync("psql", [url, "-X", "-q", "-At", "-v", "ON_ERROR_STOP=1"], { input: sql, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"], maxBuffer: 1e8,
  env: { ...process.env, PGOPTIONS: "-c client_min_messages=error -c search_path=public,extensions" } });
const ONLY_LIVE = /^(197|224|253)_/; // each gives back one real ID card: it needs the live records

const U = { boss: "10000000-0000-4000-8000-000000000001", money: "10000000-0000-4000-8000-000000000002", shop: "10000000-0000-4000-8000-000000000003", waiting: "10000000-0000-4000-8000-000000000004" };
const CUST = "20000000-0000-4000-8000-000000000001", ORD = "30000000-0000-4000-8000-000000000001", EMP = "40000000-0000-4000-8000-000000000001";

before(() => {
  if (!DB) return;
  run(DB, `drop database if exists ${NAME} with (force);`);
  run(DB, `create database ${NAME};`);
  const files = ["portal_init.sql", ...readdirSync(SUPA).filter((f) => /^\d{3}_.*\.sql$/.test(f) && !ONLY_LIVE.test(f)).sort()];
  run(at(NAME), readFileSync(new URL("supabase-shim.sql", import.meta.url), "utf8"));
  // all in one go (a lot faster than one psql for each file); an error names the file it came from
  const all = files.map((f) => `\\echo ${f}\nbegin;\n${readFileSync(new URL(f, SUPA), "utf8").replace(/\r/g, "").replace(/create extension if not exists pg_(cron|net)[^;\n]*;?/gi, "select 1;")}\n;commit;`);
  try { run(at(NAME), `set synchronous_commit = off;\n${all.join("\n")}`); }
  catch (e) { throw new Error(`${(String(e.stdout).match(/^\w+\.sql$/gm) || ["?"]).pop()}: ${String(e.stderr || e).slice(0, 600)}`); }
  run(at(NAME), `set session_replication_role = replica;
    do $x$ declare c record; begin -- the test rows fill only what the tests read
      for c in select table_name, column_name from information_schema.columns k where table_schema = 'public' and is_nullable = 'NO' and is_generated = 'NEVER' and column_default is null
          and table_name in ('customers', 'customer_invoices', 'employees', 'payslips', 'customer_orders', 'collection_vouchers', 'order_letters')
          and column_name <> 'id' loop
        execute format('alter table public.%I alter column %I drop not null', c.table_name, c.column_name); end loop; end $x$;
    update public.company_settings set legal_version = '' where id = 1;
    insert into public.profiles (id, email, full_name, role, status, modules) values
      ('${U.boss}', 'boss@example.test', 'THE BOSS', 'admin', 'active', null),
      ('${U.money}', 'money@example.test', 'MONEY STAFF', 'staff', 'active', '{customers,invoices,payments,money}'),
      ('${U.shop}', 'shop@example.test', 'SHOP STAFF', 'staff', 'active', '{outlets}'),
      ('${U.waiting}', 'new@example.test', 'NOT APPROVED', 'viewer', 'pending', null);
    insert into public.customers (id, first_name, last_name, account_no, application_no, public_id, status, application_date) values ('${CUST}', 'Ana', 'Cruz', 'A-2026-0001', 'EO-2026-0001', 'BD20260001', 'active', '2026-01-05');
    insert into public.customer_invoices (invoice_no, customer_id, invoice_date, total_amount) values ('INV-202601-0001', '${CUST}', '2026-01-10', 5000);
    insert into public.employees (id, employee_no, first_name, last_name, status) values ('${EMP}', 'EOID-2026-0001', 'Ben', 'Reyes', 'active');
    insert into public.payslips (payslip_no, employee_id, period_month, pay_date, basic_pay) values ('PS-202601-0001', '${EMP}', '2026-01-01', '2026-01-31', 21000);
    insert into public.customer_orders (id, order_no, customer_id, status) values ('${ORD}', 'PO-202601-0001', '${CUST}', 'approved');
    insert into public.collection_vouchers (cv_no, amount, received_from, status, cv_date) values ('CV-202601-001', 7500, 'ANA CRUZ', 'paid', '2026-01-12');
    insert into public.order_letters (order_no, customer_id, subject, status) values ('EO-2026-01-0001', '${CUST}', 'Test letter', 'approved');
    insert into public.messages (sender_id, recipient_id, file_path) values ('${U.boss}', '${U.money}', 'chat/x/private.jpg');
    insert into storage.objects (bucket_id, name, owner, owner_id) values
      ('records', 'chat/x/private.jpg', '${U.boss}', '${U.boss}'), ('records', 'corder/${ORD}/delivery_1_a.jpg', null, null);`);
});

// what a login (or a visitor: null) gets for a query; the changes are undone
function as(who, sql, { headers = "", op = "", session = "" } = {}) {
  const claims = who ? JSON.stringify({ sub: U[who], role: "authenticated", ...(session && { session_id: session }) }) : "";
  return run(at(NAME), `begin; select set_config('request.jwt.claims', '${claims}', true), set_config('request.headers', '${headers}', true), set_config('storage.operation', '${op}', true) \\g /dev/null
    set local role ${who ? "authenticated" : "anon"};\n${sql};\nrollback;`).trim();
}
const json = (...a) => JSON.parse(as(...a));
const field = (r, name) => (r.fields.find(([k]) => k === name) || [])[1];

test("every table has row level security", { skip }, () => {
  assert.equal(run(at(NAME), "select string_agg(relname, ', ') from pg_class where relnamespace = 'public'::regnamespace and relkind in ('r','p') and not relrowsecurity").trim(), "");
});

test("a visitor and a login not approved yet read no private table", { skip }, () => {
  // counts the rows of every table and view in one go; a table that is refused outright counts as nothing
  const seen = (who) => as(who, `do $x$ declare t text; n bigint; hit text := ''; begin
      for t in select relname from pg_class where relnamespace = 'public'::regnamespace and relkind in ('r', 'v') order by 1 loop
        begin execute format('select count(*) from public.%I', t) into n; if n > 0 then hit := hit || ' ' || t; end if;
        exception when others then null; end;
      end loop; perform set_config('test.hit', btrim(hit), true); end $x$; select current_setting('test.hit')`)
    .split(" ").filter((t) => t && !["company_settings", "job_positions", "office_hours"].includes(t)); // public on purpose
  assert.deepEqual(seen(null), []);
  assert.deepEqual(seen("waiting"), ["profiles"]);
  assert.equal(as("waiting", "select count(*) from public.profiles"), "1"); // only the login's own row
});

test("no rule lets a visitor add or change a record", { skip }, () => {
  assert.equal(run(at(NAME), "select string_agg(tablename || ': ' || policyname, ', ') from pg_policies where schemaname = 'public' and cmd <> 'SELECT' and ('anon' = any(roles) or 'public' = any(roles))").trim(), "");
});

test("a chat file opens only for its two people and the Director", { skip }, () => {
  const q = "select count(*) from storage.objects where name like 'chat/%'";
  assert.equal(as("money", q), "1");
  assert.equal(as("boss", q), "1");
  assert.equal(as("shop", q), "0");
  assert.equal(as(null, q), "0");
});

test("a visitor opens a delivery photo by its address but cannot list them", { skip }, () => {
  const q = "select count(*) from storage.objects";
  assert.equal(as(null, q, { op: "storage.object.sign" }), "1");
  assert.equal(as(null, q, { op: "storage.object.list" }), "0");
  assert.equal(as(null, q, { op: "storage.object.list_v2" }), "0");
});

test("Verify: a number gives a visitor no name and no amount", { skip }, () => {
  const inv = json(null, "select public.verify_record('INV-202601-0001')");
  assert.equal(inv.found, true); assert.equal(inv.limited, true);
  assert.equal(field(inv, "Amount (PHP)"), undefined); assert.equal(field(inv, "Customer"), undefined);
  const cv = json(null, "select public.cv_verify('CV-202601-001')");
  assert.equal(cv.state, "PAID"); assert.equal(cv.amount, undefined);
});

test("Verify: staff see the details only of the menus they have", { skip }, () => {
  assert.equal(field(json("money", "select public.verify_record('INV-202601-0001')"), "Amount (PHP)"), "5,000.00");
  assert.equal(json("shop", "select public.verify_record('INV-202601-0001')").limited, true);
  assert.equal(field(json("money", "select public.verify_record('PS-202601-0001')"), "Net Pay (PHP)"), undefined);
  assert.equal(field(json("boss", "select public.verify_record('PS-202601-0001')"), "Net Pay (PHP)"), "21,000.00");
});

test("Verify: the amount check says only match or no match", { skip }, () => {
  assert.deepEqual(json(null, "select public.verify_amount('INV-202601-0001', 5000)"), { found: true, match: true });
  assert.deepEqual(json(null, "select public.verify_amount('inv-202601-0001', 50000)"), { found: true, match: false });
  assert.deepEqual(json(null, "select public.verify_amount('PS-202601-0001', 21000)"), { found: false });
});

test("Verify: a robot is stopped after 30 tries a minute", { skip }, () => {
  const many = (fn, n) => as(null, `select count(coalesce(public.${fn}::text, '-')) from generate_series(1, ${n})`, { headers: '{"cf-connecting-ip":"203.0.113.9"}' });
  for (const fn of ["verify_record('X-1')", "cv_verify('CV-202601-001')", "verify_insurance('INS-1')", "seal_by_ref('INV-1')", "paper_check('X-1')", "legal_verify('LT-20260101001-ABCD')"]) {
    assert.equal(many(fn, 30), "30", fn);
    assert.throws(() => many(fn, 31), /Too many tries/, fn);
  }
});

test("customer letters are for the menus with customers", { skip }, () => {
  const q = "select count(*) from public.order_letters";
  assert.equal(as("money", q), "1"); assert.equal(as("shop", q), "0"); assert.equal(as("boss", q), "1");
});

test("only the Director changes a photo or a signature", { skip }, () => {
  const no = /Only EMON HASAN changes a photo or a signature/, sig = `signature/${U.money}/Signature_1.png`;
  run(at(NAME), `set session_replication_role = replica; insert into auth.users (id) values ('${U.boss}'), ('${U.money}') on conflict do nothing;
    insert into storage.objects (bucket_id, name) values ('records', '${sig}');
    update public.employees set profile_id = '${U.money}' where id = '${EMP}';`);
  assert.throws(() => as("money", `select public.set_my_avatar('${U.money}/Photo_1.jpg')`), no);
  assert.throws(() => as("money", `select public.set_my_signature('${sig}')`), no);
  assert.throws(() => as("money", `select public.set_employee_photo('${EMP}', 'employee/${EMP}/Photo_1.jpg')`), /Only EMON HASAN/);
  assert.throws(() => as("money", `select public.set_employee_avatar('${EMP}', '${U.money}/Photo_1.jpg')`), no);
  for (const [b, n] of [["avatars", `${U.money}/Photo_1.jpg`], ["avatars", `${U.boss}/Photo_1.jpg`]]) {
    assert.throws(() => as("money", `insert into storage.objects (bucket_id, name) values ('${b}', '${n}')`), /row-level security/);
    as("boss", `insert into storage.objects (bucket_id, name) values ('${b}', '${n}')`);
  }
  assert.equal(as("boss", `select public.set_employee_photo('${EMP}', 'employee/${EMP}/Photo_1.jpg'); select public.set_employee_avatar('${EMP}', '${U.money}/Photo_1.jpg');
    select public.set_my_avatar('${U.boss}/Photo_1.jpg'); select e.photo_path || ' ' || p.avatar_path from public.employees e join public.profiles p on p.id = e.profile_id`), `employee/${EMP}/Photo_1.jpg ${U.money}/Photo_1.jpg`);
});

test("Analysis: only the Director, and the money is counted once", { skip }, () => {
  for (const fn of ["follow_ups", "business_numbers"]) for (const who of ["money", "shop", "waiting", null]) assert.throws(() => as(who, `select public.${fn}()`), /Not allowed|permission denied/, `${fn} ${who}`);
  const SHOP = "50000000-0000-4000-8000-000000000001", OWN = "20000000-0000-4000-8000-000000000009";
  const T = "(now() at time zone 'Asia/Manila')::date";
  // a store with its own customer account, its sales, expenses and moved cash; a customer's payment and the store's own
  const setup = `reset role; set local session_replication_role = replica;
    insert into public.customers (id, first_name, middle_name, last_name, account_no, public_id, status, application_date) values ('${OWN}', 'STORE', null, 'ACCOUNT', 'A-2026-0009', 'BD20260009', 'active', '2026-01-05');
    update private.sales_check_start set starts = ${T} + 1; -- these days are from before the nightly VERIFIED (SQL 314)
    insert into public.outlets (id, code, name, status, customer_id, monthly_rent, rent_day, created_at) values ('${SHOP}', 'SHOP-1', 'SHOP ONE', 'active', '${OWN}', 9000, 1, '2026-01-01');
    insert into public.outlet_sales (outlet_id, sale_date, cash) values ('${SHOP}', ${T}, 1000), ('${SHOP}', ${T} - 3, 700);
    insert into public.outlet_expenses (outlet_id, exp_date, kind, amount) values ('${SHOP}', ${T}, 'daily', 100), ('${SHOP}', ${T}, 'cashout', 800), ('${SHOP}', ${T}, 'deposit', 500);
    insert into public.payments_received (receipt_no, customer_id, amount, method, paid_date) values ('R-T1', '${CUST}', 2000, 'cash', ${T}), ('R-T2', '${OWN}', 600, 'cash', ${T});
    insert into public.cash_vouchers (csh_no, csh_date, paid_to, amount, method, status) values ('CSH-T1', ${T}, 'X', 50, 'cash', 'paid'), ('CSH-T2', ${T}, 'X', 40, 'cash', 'cancelled');
    set local session_replication_role = origin; set local role authenticated; `;
  const last = (out) => JSON.parse(out.split("\n").filter(Boolean).pop());
  const n = last(as("boss", `${setup} select public.business_numbers()`));
  const now = n.months.at(-1);
  assert.equal(n.months.length, 12);
  assert.ok(now.stores >= 1000); assert.equal(now.customers, 2000, "the store's own payment is not income");
  assert.equal(now.store_costs, 100, "cash out and a bank deposit are moved money, not a cost"); assert.equal(now.office, 50, "a cancelled voucher is left out");
  const a = n.aging, sum = a.soon + a.d30 + a.d60 + a.d90 + a.over;
  assert.equal(sum, 3000); assert.equal(a.customers, 1);
  assert.equal(n.stores[0].code, "SHOP-1"); assert.equal(n.top_customers[0]?.name ?? "ANA CRUZ", "ANA CRUZ");
  const f = last(as("boss", `${setup} select public.follow_ups()`));
  const of = (k) => f.filter((x) => x.kind === k);
  assert.equal(of("overdue")[0].amount, 3000); assert.equal(of("overdue")[0].title, "ANA CRUZ"); assert.equal(of("overdue").length, 1);
  assert.equal(of("report")[0].title, "SHOP-1", "no sales report yesterday");
  assert.equal(of("rent").at(-1).amount, 9000);
});

test("Analysis: EMON HASAN only, not another Admin or a Co-Admin; the morning follow-up goes to EMON HASAN only", { skip }, () => {
  const OTHER = "10000000-0000-4000-8000-000000000009";
  // the login of the shop gets the level for this check only
  for (const level of ["admin", "coadmin"]) {
    const other = `reset role; set local session_replication_role = replica; update public.profiles set role = '${level}' where id = '${U.shop}'; set local session_replication_role = origin; set local role authenticated;`;
    assert.equal(as("shop", `${other} select public.is_admin()`), level === "admin" ? "t" : "f");
    for (const fn of ["follow_ups", "business_numbers"]) assert.throws(() => as("shop", `${other} select public.${fn}()`), /Not allowed/, `${fn} ${level}`);
  }
  const got = as("boss", `reset role; insert into auth.users (id, email) values ('${OTHER}', 'second@example.test') on conflict do nothing; set local session_replication_role = replica;
    insert into public.profiles (id, email, full_name, role, status) values ('${OTHER}', 'second@example.test', 'SECOND ADMIN', 'admin', 'active') on conflict (id) do update set role = 'admin', status = 'active', full_name = 'SECOND ADMIN';
    set local session_replication_role = origin; delete from public.notifications; select private.follow_up_notice() \\g /dev/null
    select string_agg(p.full_name, ', ') from public.notifications n join public.profiles p on p.id = n.user_id where n.link = 'analysis'`);
  assert.equal(got, "THE BOSS");
});

test("Manufacturing: each step holds at most the step before it, and the cost of a piece is right", { skip }, () => {
  const LOT = "60000000-0000-4000-8000-000000000001", BILL = "70000000-0000-4000-8000-000000000001";
  // a login without the access, a login not approved yet and a visitor get nothing
  for (const who of ["shop", "waiting", null]) for (const fn of ["mfg_lots()", `mfg_lot('${LOT}')`, `mfg_save('${LOT}', 'received', '{"pcs":1}')`, `mfg_undo('${LOT}')`, `mfg_bill('${LOT}', '${LOT}')`])
    assert.throws(() => as(who, `select public.${fn}`), /Not allowed|Only the Director|permission denied/, `${fn} ${who}`);
  assert.throws(() => as("boss", `insert into public.mfg_entries (lot_id, kind, day, pcs) values ('${LOT}', 'received', current_date, 5)`), /permission denied/);
  const setup = `reset role; set local session_replication_role = replica;
    insert into public.purchase_orders (id, po_no, lot_name, po_date, items, total_qty, total_amount, status) values ('${LOT}', 'LOT-T-1', 'TEST LOT', current_date, '[]', 1000, 50000, 'approved');
    insert into public.pay_companies (id, name) values ('${BILL}', 'TEST COMPANY');
    insert into public.stock_bills (id, bill_no, company_id, batch_no, total_boxes) values ('${BILL}', 'EB-T-1', '${BILL}', 'T1', 9);
    insert into public.box_stock (serial_no, batch, qty, price, arrival_date) values ('T-1', 't1', 100, 0, current_date), ('T-2', 'T1', 100, 3000, current_date);
    set local session_replication_role = origin; set local role authenticated; `;
  const save = (kind, d) => `select public.mfg_save('${LOT}', '${kind}', '${JSON.stringify(d)}') \\g /dev/null\n`;
  const lot = (steps, who = "boss") => JSON.parse(as(who, `${setup}\n${steps} select public.mfg_lot('${LOT}')`).split("\n").filter(Boolean).pop());
  const work = save("received", { pcs: 1000 }) + save("rejected", { pcs: 20 }) + save("cost", { label: "labor", amount: 3900 });
  let l = lot("");
  assert.equal(l.step, "buy"); assert.equal(l.cost_pc, null);
  l = lot(work);
  assert.equal(l.step, "warehouse"); assert.equal(l.cost_pc, 55, "(50,000 + 3,900) / 980 good pcs");
  l = lot(work + save("completed", { pcs: 980 }) + save("boxed", { pcs: 900, boxes: 9 }) + save("shipped", { pcs: 900, boxes: 9, bill: BILL }));
  assert.equal(l.step, "completed", "80 pcs still wait for a box"); assert.equal(l.bills[0].arrived, 2); assert.equal(l.bills[0].sold, 1);
  l = lot(work + save("completed", { pcs: 980 }) + save("boxed", { pcs: 980, boxes: 10 }) + save("shipped", { pcs: 980, boxes: 10 }));
  assert.equal(l.step, "done");
  const ship = work + save("completed", { pcs: 980 }) + save("boxed", { pcs: 980, boxes: 10 }) + save("shipped", { pcs: 980, boxes: 10 });
  const late = `select public.mfg_bill((select id from public.mfg_entries where kind = 'shipped'), '${BILL}') \\g /dev/null\n`;
  assert.equal(lot(ship + late).bills[0].batch, "T1", "the e-bill put on the shipment later");
  assert.throws(() => lot(ship + late + late), /has its e-bill already/);
  assert.throws(() => lot(work + save("completed", { pcs: 981 })), /Only 1000 pcs were received/);
  assert.throws(() => lot(work + save("boxed", { pcs: 1, boxes: 1 })), /Only 0 pcs are completed/);
  assert.throws(() => lot(work + save("completed", { pcs: 500 }) + save("boxed", { pcs: 500, boxes: 5 }) + save("shipped", { pcs: 400, boxes: 6 })), /Only 5 boxes/);
  assert.throws(() => lot(work + save("received", { pcs: -5 })), /check constraint/);
  assert.throws(() => lot(work + save("closed", {}) + save("received", { pcs: 5 })), /finished/);
  // an entry that others stand on cannot be taken back; the last one can
  const undo = (kind) => `select public.mfg_undo((select id from public.mfg_entries where kind = '${kind}')) \\g /dev/null\n`;
  assert.throws(() => lot(work + save("completed", { pcs: 980 }) + undo("received")), /Only 0 pcs were received|Only  pcs/);
  assert.equal(lot(work + save("completed", { pcs: 980 }) + undo("completed")).completed, 0);
});

// ---------- 290: the password alone opens nothing: the device must be approved ----------
const DEV = { good: "good-device-0123456789", bad: "strange-device-0123456789" };
const SES = { good: "50000000-0000-4000-8000-000000000001", bad: "50000000-0000-4000-8000-000000000002" };
const from = (d) => ({ headers: JSON.stringify(d ? { "x-client-info": `supabase-js-web/2 eo-device/${DEV[d]}` } : { "x-client-info": "supabase-js-web/2" }) });
before(() => {
  if (!DB) return;
  run(at(NAME), `set session_replication_role = replica;
    update public.company_settings set device_grace_until = null where id = 1;
    insert into public.user_devices (user_id, device_id, name, status) values ('${U.money}', '${DEV.good}', 'PC', 'approved'), ('${U.boss}', 'boss-device-0123456789', 'PC', 'approved');
    insert into auth.users (id, email) values ('${U.money}', 'money@example.test') on conflict do nothing;
    insert into auth.sessions (id, user_id, created_at) values ('${SES.good}', '${U.money}', now()), ('${SES.bad}', '${U.money}', now() + interval '1 second');`);
});

test("a login on a device that is not approved reads no record of any table", { skip }, () => {
  const open = ["profiles", "employees", "company_settings", "legal_acceptances", "legal_rejections", "job_positions", "office_hours"];
  const tables = run(at(NAME), "select relname from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r' and has_table_privilege('authenticated', oid, 'select') order by 1").trim().split("\n").filter((t) => !open.includes(t));
  const count = tables.map((t) => `select '${t} ' || count(*) from public.${t}`).join(" union all ");
  for (const dev of ["bad", null]) assert.deepEqual(as("money", count, from(dev)).split("\n").filter((l) => !/ 0$/.test(l)), []);
  assert.ok(as("money", count, from("good")).split("\n").some((l) => /^customers 1$/.test(l)));
});

test("the approved device's number cannot be read from another device", { skip }, () => {
  assert.equal(as("money", "select count(*) from public.user_devices", from("bad")), "0");
  assert.equal(as("money", "select count(*) from public.user_devices", from("good")), "1");
});

test("a menu cannot be opened or changed from a device that is not approved", { skip }, () => {
  const q = "select public.has_module('customers'), public.can_write('customers')";
  assert.equal(as("money", q, from("bad")), "f|f");
  assert.equal(as("money", "select public.has_module('customers')", from("good")), "t");
});

test("a file opens only for a sign-in made on an approved device", { skip }, () => {
  const q = "select count(*) from storage.objects where name like 'chat/%'", op = "storage.object.sign";
  const check = (d) => run(at(NAME), `select set_config('request.jwt.claims', '${JSON.stringify({ sub: U.money, role: "authenticated", session_id: SES[d] })}', false), set_config('request.headers', '${from(d).headers}', false);
    select public.device_check('${DEV[d]}', 'PC') ->> 'status'`).trim().split("\n").pop();
  assert.equal(as("money", q, { ...from(null), op, session: SES.bad }), "0"); // a new sign-in that never showed its device
  assert.equal(check("bad"), "pending");
  assert.equal(as("money", q, { ...from(null), op, session: SES.bad }), "0");
  assert.equal(check("good"), "approved");
  assert.equal(as("money", q, { ...from(null), op, session: SES.good }), "1");
  assert.equal(as("money", q, { ...from("good"), op }), "1");
  assert.equal(as("money", q, { ...from("bad"), op, session: SES.good }), "0");
});

test("a profile photo stays in the person's own folder", { skip }, () => {
  assert.throws(() => as("boss", `select public.set_my_avatar('${U.money}/x.png')`), /own folder/);
  as("boss", `select public.set_my_avatar('${U.boss}/Photo_1.jpg')`);
});

test("every table is closed to a device that is not approved (a new table too: see SQL 320, part 7)", { skip }, () => {
  assert.equal(run(at(NAME), `select coalesce(string_agg(c.relname, ', '), '') from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p') and c.relrowsecurity
    and c.relname not in ('profiles', 'employees', 'company_settings', 'legal_acceptances', 'legal_rejections', 'job_positions', 'office_hours')
    and not exists (select 1 from pg_policies p where p.schemaname = 'public' and p.tablename = c.relname and p.policyname = 'approved device only')`).trim(), "");
});

test("Store stock: last count + invoiced - returned - sold, and an employee never sees the system's number", { skip }, () => {
  const S1 = "80000000-0000-4000-8000-000000000001", S2 = "80000000-0000-4000-8000-000000000002";
  for (const who of ["money", "waiting", null]) for (const fn of ["store_stock()", `store_counts_of('${S1}')`, `store_count_save('${S1}', current_date, 1)`, `store_count_undo('${S1}')`])
    assert.throws(() => as(who, `select public.${fn}`), /Not allowed|Only the Director|permission denied/, `${fn} ${who}`);
  assert.throws(() => as("boss", `insert into public.store_counts (outlet_id, day, pcs) values ('${S1}', current_date, 5)`), /permission denied/);
  const d = (n) => `public.manila_today() - ${n}`;
  const setup = `reset role; set local session_replication_role = replica;
    insert into public.outlets (id, code, name, status, customer_id) values ('${S1}', 'SHOP-T1', 'T1', 'active', '${CUST}'), ('${S2}', 'SHOP-T2', 'T2', 'active', null);
    update public.employees set profile_id = '${U.shop}' where id = '${EMP}';
    insert into public.outlet_staff (outlet_id, employee_id) values ('${S1}', '${EMP}');
    insert into public.customer_invoices (invoice_no, customer_id, invoice_date, total_pcs, total_amount) values
      ('T-1', '${CUST}', ${d(10)}, 999, 1), ('T-2', '${CUST}', ${d(8)}, 300, 1), ('T-3', '${CUST}', ${d(2)}, 50, 1);
    insert into public.credit_memos (memo_no, customer_id, memo_date, qty, is_return, return_kind, status, request_amount, defect_category, requested_action) values
      ('T-1', '${CUST}', ${d(7)}, 20, true, 'return', 'approved', 1, 'other', 'credit'), ('T-2', '${CUST}', ${d(7)}, 500, true, 'price_less', 'approved', 1, 'other', 'credit'), ('T-3', '${CUST}', ${d(7)}, 500, true, 'return', 'pending', 1, 'other', 'credit');
    insert into public.outlet_sales (outlet_id, sale_date, cash, pcs_sold) values ('${S1}', ${d(10)}, 100, 77), ('${S1}', ${d(6)}, 100, 80), ('${S1}', ${d(1)}, 100, 10), ('${S1}', ${d(0)}, 100, null);
    set local session_replication_role = origin; set local role authenticated; `;
  const count = (day, n) => `select public.store_count_save('${S1}', ${d(day)}, ${n}) \\g /dev/null\n`;
  const get = (who, steps, q) => JSON.parse(as(who, `${setup}\n${steps} select public.${q}`).split("\n").filter(Boolean).pop());
  assert.equal(get("boss", "", "store_stock()").find((r) => r.id === S1).now, null, "no count yet: no number");
  // 1000 at the end of day -10 (that day's invoice and sales are in it) + 300 - 20 - 80 = 1200; counted 1190
  const s = get("boss", count(10, 1000) + count(5, 1190), "store_stock()"), r = s.find((x) => x.id === S1);
  assert.equal(r.diff, -10); assert.equal(r.now, 1230, "1190 + 50 - 10"); assert.equal(r.days_no_pcs, 1);
  assert.equal(s.find((x) => x.id === S2).now, null, "a store with no account");
  assert.equal(get("boss", count(10, 1000) + count(5, 1190), `store_counts_of('${S1}')`)[0].system, 1200);
  const mine = get("shop", count(10, 1000) + count(5, 1190), `store_counts_of('${S1}')`);
  assert.equal(mine.length, 2); assert.ok(mine.every((c) => !("system" in c)));
  assert.throws(() => get("shop", "", `store_counts_of('${S2}')`), /Not allowed/, "another store");
  assert.throws(() => get("shop", "", "store_stock()"), /Not allowed/);
  assert.equal(as("shop", `${setup}\n${count(5, 9)} select count(*) from public.store_counts`).split("\n").pop(), "0", "the table itself is the Director's");
  assert.throws(() => get("shop", count(5, 9) + count(5, 8), "store_stock()"), /has its count already/);
  assert.throws(() => get("shop", count(5, 9) + count(6, 8), "store_stock()"), /newer count/);
  assert.throws(() => get("shop", count(-1, 9), "store_stock()"), /Check the date/);
});

test("Cash account of a store: balance, checks, hold, correction, and a locked cash out", { skip }, () => {
  const S = "80000000-0000-4000-8000-000000000001", d = (n) => `public.manila_today() - ${n}`, id = (n) => `81000000-0000-4000-8000-00000000000${n}`, E = id(9), V = id(8);
  const take = (n, amount, seen, way = "cash", day = 0) => `public.store_cash_collect('${id(n)}', '${S}', ${d(day)}, ${amount}, '${way}', 'The Boss', 'BDO 1', null, ${seen})`;
  const calls = ["store_cash_list()", `store_cash_of('${S}')`, `store_cash_start('${S}', current_date, 1)`, `store_cash_hold('${S}', true, 'x')`, take(1, 1, 1).slice(7), `store_cash_release('${id(1)}', true)`, `store_cash_fix('${id(1)}', '${E}', 1, 'x')`];
  for (const who of ["money", "shop", "waiting", null]) for (const fn of calls) assert.throws(() => as(who, `select public.${fn}`), /Not allowed|permission denied/, `${fn} ${who}`);
  assert.throws(() => as("boss", `insert into public.store_cash_accounts (outlet_id, start_day, start_amount) values ('${S}', current_date, 5)`), /permission denied/);
  // before the start: 500 on day 9. From day 5: 1000 + 800 cash (GCash is not counted) - 50 daily cost - 300 cash out = 1450
  const setup = `reset role; set local session_replication_role = replica;
    insert into public.outlets (id, code, name, status) values ('${S}', 'SHOP-T1', 'T1', 'active');
    insert into public.outlet_sales (id, outlet_id, sale_date, cash, gcash) values ('${id(6)}', '${S}', ${d(9)}, 500, 0), ('${id(7)}', '${S}', ${d(4)}, 600, 900), ('${id(5)}', '${S}', ${d(0)}, 200, 0);
    insert into public.sales_checks (sale_id, status) values ('${id(7)}', 'verified');
    insert into public.outlet_expenses (id, outlet_id, exp_date, kind, payee, amount) values ('${id(4)}', '${S}', ${d(4)}, 'daily', null, 50), ('${E}', '${S}', ${d(0)}, 'cashout', 'A', 100), ('${V}', '${S}', ${d(4)}, 'cashout', 'B', 200);
    set local session_replication_role = origin; set local role authenticated; select public.store_cash_start('${S}', ${d(5)}, 1000);`;
  const last = (sql, who = "boss") => as(who, `${setup}\n${sql}`).split("\n").filter(Boolean).pop(), get = (sql, who) => JSON.parse(last(sql, who));
  const bal = "select to_jsonb(private.store_cash_now(o)) from (select '" + S + "'::uuid o) x", now = (steps) => get(`${steps}; reset role; ${bal}`);
  const list = get("select public.store_cash_list()").find((r) => r.id === S);
  assert.equal(list.balance, 1450); assert.equal(list.missing, 4, "days 5, 3, 2 and 1");
  assert.equal(get(`select public.store_cash_open('${S}', ${d(0)})`).amount >= 1000, true);
  const ok = get(`select ${take(1, 450, 1450, "bank")}`);
  assert.equal(ok.status, "done"); assert.equal(ok.after_amount, 1000); assert.match(ok.no, /^COL-\d{4}-\d{4}$/); assert.ok(ok.deposit_id);
  assert.equal(now(`select ${take(1, 450, 1450)}; select ${take(1, 450, 1450)}`), 1000, "the same press twice is one transaction");
  assert.equal(get(`select ${take(1, 450, 1400)}`).status, "changed", "the balance moved: nothing is saved");
  // ON HOLD: more than the store has, the same cash twice, the account on hold
  const over = get(`select ${take(1, 1451, 1450)}`); assert.equal(over.status, "hold"); assert.match(JSON.stringify(over.checks), /Only PHP 1,450\.00 is in the store/);
  assert.equal(get(`select ${take(1, 1451, 1450)}; select public.store_cash_release('${id(1)}', true)`).status, "hold", "the money is not there: no release");
  const twice = `select ${take(1, 100.5, 1450)}; select ${take(2, 100.5, 1349.5)}`;
  assert.equal(get(twice).status, "hold"); assert.equal(now(twice), 1349.5);
  assert.equal(now(`${twice}; select public.store_cash_release('${id(2)}', true)`), 1249);
  assert.equal(now(`${twice}; select public.store_cash_release('${id(2)}', false)`), 1349.5);
  const shut = `select public.store_cash_hold('${S}', true, 'COUNTING'); select ${take(1, 10, 1450)}`;
  assert.match(JSON.stringify(get(shut).checks), /on hold: COUNTING/); assert.equal(now(shut), 1450);
  assert.equal(get(`${shut}; select public.store_cash_release('${id(1)}', true)`).status, "hold");
  assert.equal(get(`${shut}; select public.store_cash_hold('${S}', false); select public.store_cash_release('${id(1)}', true)`).status, "done");
  // a correction is a new transaction; the first one stays
  const fix = `select public.store_cash_fix('${id(1)}', '${V}', 150, 'COUNTED WRONG')`;
  assert.equal(get(fix).amount, -50); assert.equal(now(fix), 1500);
  assert.throws(() => last(`${fix}; select public.store_cash_fix('${id(2)}', '${V}', 150, 'x')`), /The amount is the same/);
  assert.throws(() => last(`select public.store_cash_fix('${id(1)}', '${V}', 5000, 'x')`), /is in the store/);
  // locked: a collection, and a cash out of a VERIFIED day. Open: a cash out of a day not verified yet, but never to minus
  const upd = (who, amount) => `update public.outlet_expenses set amount = ${amount} where id = '${who}' returning amount`;
  assert.throws(() => last(upd(V, 1)), /This cash out is locked/); assert.throws(() => last(`reset role; delete from public.outlet_expenses where id = '${V}'`), /locked/);
  assert.throws(() => last(`select ${take(1, 450, 1450)}; update public.outlet_expenses set amount = 1 where note like 'COL-%'`), /locked/);
  assert.equal(Number(last(upd(E, 90))), 90); assert.throws(() => last(upd(E, -90)), /Enter the amount/);
  assert.throws(() => last(`insert into public.outlet_expenses (outlet_id, exp_date, kind, payee, amount) values ('${S}', ${d(0)}, 'cashout', 'A', -5)`), /Enter the amount/);
  assert.throws(() => last(`select ${take(1, 450, 1450)}; select public.store_cash_start('${S}', ${d(5)}, 1)`), /in use/);
  // SQL 371: a VERIFIED day is closed for the store's employees; an open day is not
  const staffAdds = (day) => `reset role; set local session_replication_role = replica; update public.employees set profile_id = '${U.shop}' where id = '${EMP}'; insert into public.outlet_staff (outlet_id, employee_id) values ('${S}', '${EMP}');
    set local session_replication_role = origin; select set_config('request.jwt.claims', '{"sub":"${U.shop}","role":"authenticated"}', true); set local role authenticated;
    insert into public.outlet_expenses (outlet_id, exp_date, kind, payee, amount) values ('${S}', ${d(day)}, 'cashout', 'C', 7) returning amount`;
  assert.throws(() => last(staffAdds(4)), /VERIFIED. Ask the Director/); assert.equal(Number(last(staffAdds(0))), 7);
});

test("Box ledger: a locked record no by batch and year, and the status of a box by itself", { skip }, () => {
  const box = (s, batch, x = "") => `('${s}', '${batch}', 10, ${x || "null, null, null"})`;
  const setup = `reset role; delete from public.box_stock; insert into public.box_stock (serial_no, batch, qty, ship_date, release_date, price) values
    ${[box("B-2", "b7", "'2026-01-20', null, null"), box("B-1", "B7", "'2026-01-20', '2026-02-10', null"), box("C-1", "C1", "'2026-03-05', '2026-03-20', 90"), box("D-1", "B7", "'2027-01-03', null, null"), box("E-1", ""), box("F-1", "F9")].join(", ")};
    insert into public.customer_order_boxes (order_id, serial_no) values ('${ORD}', 'F-1'); set local role authenticated; `;
  const rows = (more = "", who = "boss") => JSON.parse(as(who, `${setup}${more} select coalesce(json_object_agg(serial_no, json_build_array(record_no, state)), '{}') from public.box_book`).split("\n").filter(Boolean).pop());
  const r = rows();
  assert.deepEqual(r["B-1"], ["AA2026010001", "stock"]); assert.deepEqual(r["B-2"], ["AA2026010002", "shipped"]);
  assert.deepEqual(r["C-1"], ["AB2026020001", "sold"], "the second batch of the year is 02");
  assert.deepEqual(r["D-1"], ["AA2027010001", "shipped"], "a new year starts at AA again");
  assert.equal(r["E-1"][0], null, "no batch, no record no yet"); assert.equal(r["E-1"][1], "prepared"); assert.equal(r["F-1"][1], "order");
  // a box taken out and read again keeps its number; a later box of the batch goes on
  const again = rows(`reset role; delete from public.box_stock where serial_no = 'B-1'; insert into public.box_stock (serial_no, batch, qty) values ('A-0', 'B7', 1), ('B-1', 'ZZ', 1); set local role authenticated;`);
  assert.equal(again["B-1"][0], "AA2026010001"); assert.match(again["A-0"][0], /^AA202701000[2]$/, "no date: the newest year of its batch");
  assert.throws(() => as("boss", `${setup} reset role; update public.box_records set record_no = 'X'`), /locked/);
  assert.throws(() => as("boss", `${setup} reset role; delete from public.box_records`), /locked/);
  assert.throws(() => as("boss", `${setup} update public.box_records set seq = 9`), /permission denied/);
  const b = JSON.parse(as("boss", `${setup} select to_json(x) from public.box_batch_book x where batch = 'C1'`).split("\n").filter(Boolean).pop());
  assert.equal(b.boxes, 1); assert.equal(b.sold, 1);
  assert.equal(as("shop", `${setup} select count(*) from public.box_book`).split("\n").pop(), "0");
  assert.equal(run(at(NAME), "select private.batch_letters(0) || private.batch_letters(27) || private.batch_letters(675) || private.batch_letters(676)").trim(), "AABBZZAAA");
});

test("Open box: one box on two orders, never more pcs than it has, and the rest stays ready to sell", { skip }, () => {
  const O2 = "30000000-0000-4000-8000-000000000002", O3 = "30000000-0000-4000-8000-000000000003";
  const setup = `reset role; insert into public.customer_orders (id, order_no, customer_id, status) values ('${O2}', 'PO-202601-0002', '${CUST}', 'approved'), ('${O3}', 'PO-202601-0003', '${CUST}', 'approved');
    insert into public.box_stock (serial_no, product, batch, qty, price, release_date) values ('X-1', 'SHIRT', 'X1', 100, null, '2026-01-10'), ('X-2', 'SHIRT', 'X1', 50, null, '2026-01-10'); set local role authenticated; `;
  const add = (o, d) => `select null from public.add_order_box('${o}', '${JSON.stringify(d)}') \\g /dev/null\n`;
  const cancel = (o) => `reset role; update public.customer_orders set status = 'cancelled' where id = '${o}'; set local role authenticated; `;
  const see = (sql, ser = "X-1") => JSON.parse(as("boss", `${setup}${sql} select json_build_array(state, is_open, pcs_out, pcs_left) from public.box_book where serial_no = '${ser}'`).split("\n").filter(Boolean).pop());
  const part = add(ORD, { serial_no: "X-1", pcs: 40, part: true });
  assert.deepEqual(see(""), ["stock", false, 0, 100]);
  assert.deepEqual(see(part), ["stock", true, 40, 60], "the rest is still in the warehouse, ready to sell");
  assert.deepEqual(see(part + add(O2, { serial_no: "X-1", pcs: 25, part: true })), ["stock", true, 65, 35]);
  assert.deepEqual(see(part + add(O2, { serial_no: "X-1", pcs: 999 })), ["order", false, 100, 0], "without a part: all that is left");
  assert.deepEqual(see(part + add(O2, { serial_no: "X-1" }) + cancel(O2)), ["stock", true, 40, 60], "a cancelled order gives its pcs back");
  assert.deepEqual(see(`${part} reset role; update public.box_stock set price = 90 where serial_no = 'X-1'; set local role authenticated;`), ["stock", true, 40, 60], "a price in the sheet does not sell the rest");
  // both orders completed: sold
  assert.equal(see(`${part + add(O2, { serial_no: "X-1" })} reset role; set local session_replication_role = replica; update public.customer_orders set status = 'completed'; set local session_replication_role = origin; set local role authenticated;`)[0], "sold");
  assert.throws(() => see(part + add(O2, { serial_no: "X-1", pcs: 61, part: true })), /only 60 pcs left/);
  assert.throws(() => see(part + add(O2, { serial_no: "X-1" }) + add(O3, { serial_no: "X-1", pcs: 1, part: true })), /no pcs left/);
  // a box that is not shared: one order only, as before
  assert.throws(() => see(add(ORD, { serial_no: "X-2" }) + add(O2, { serial_no: "X-2" }), "X-2"), /is on order PO-202601-0001 already/);
  assert.throws(() => see(add(ORD, { serial_no: "X-2" }) + add(O2, { serial_no: "X-2", pcs: 5, part: true }), "X-2"), /is on order PO-202601-0001 already/);
  // the pcs of a box on an order: part = true opens it; a shared box is checked
  const change = (d) => `select public.change_order_box(id, '${JSON.stringify(d)}') from public.customer_order_boxes where serial_no in ('X-1', 'X-2') and order_id = '${ORD}' \\g /dev/null\n`;
  assert.deepEqual(see(add(ORD, { serial_no: "X-2" }) + change({ pcs: 20, part: true }), "X-2"), ["stock", true, 20, 30]);
  assert.deepEqual(see(add(ORD, { serial_no: "X-2" }) + change({ pcs: 48 }), "X-2"), ["order", false, 48, 0], "a corrected count does not open the box");
  assert.throws(() => see(part + add(O2, { serial_no: "X-1" }) + change({ pcs: 41 })), /only 40 pcs left/);
  assert.throws(() => as("shop", `${setup}${part}`), /Not allowed/);
  assert.throws(() => as("boss", `insert into public.box_shares (serial_no) values ('X-1')`), /permission denied/);
  assert.equal(JSON.parse(as("boss", `${setup}${part} select json_build_array(open_boxes, pcs_left) from public.box_batch_book where batch = 'X1'`).split("\n").pop()).join(), "1,110");
});

test("Sales check: asked at 11:30 PM, only VERIFIED sales are in the office's books, one reminder with an email", { skip }, () => {
  const S1 = "80000000-0000-4000-8000-000000000001", S2 = "80000000-0000-4000-8000-000000000002", A = "90000000-0000-4000-8000-000000000001", B = "90000000-0000-4000-8000-000000000002", OLD = "90000000-0000-4000-8000-000000000003";
  const sys = (sql) => `reset role; ${sql}; set local role authenticated; `, d = "date '2026-12-23'";
  const tick = (t) => sys(`select private.sales_check_tick('2026-12-${t}+08') \\g /dev/null\n`);
  const setup = sys(`set local session_replication_role = replica; update private.sales_check_start set starts = ${d};
    insert into auth.users (id, email) values ('${U.boss}', 'boss@example.test') on conflict (id) do update set email = excluded.email;
    insert into public.outlets (id, code, name, status, created_at) values ('${S1}', 'SHOP-T1', 'T1', 'active', '2026-01-01'), ('${S2}', 'SHOP-T2', 'T2', 'active', '2026-01-01');
    update public.employees set profile_id = '${U.shop}' where id = '${EMP}'; insert into public.outlet_staff (outlet_id, employee_id) values ('${S1}', '${EMP}');
    insert into public.outlet_sales (id, outlet_id, sale_date, cash, created_by) values ('${OLD}', '${S1}', ${d} - 1, 700, '${U.shop}'), ('${A}', '${S1}', ${d}, 1000, '${U.shop}'), ('${B}', '${S2}', ${d}, 50, null);
    delete from public.notifications; set local session_replication_role = origin`);
  const last = (who, sql) => as(who, `${setup}${sql}`).split("\n").pop();
  const books = sys("select 1 \\g /dev/null\n") + "reset role; select coalesce(string_agg(total::text, ',' order by sale_date, total), '') from private.office_sales";
  const decide = (sale, total, ok, why = "") => `do $x$ begin perform public.sales_check_decide(jsonb_build_array(jsonb_build_object('id', (select id from public.sales_checks where sale_id = '${sale}'), 'total', ${total})), ${ok}, '${why}'); end $x$; `;
  const me = (who) => `select set_config('request.jwt.claims', '${JSON.stringify({ sub: U[who], role: "authenticated" })}', true) \\g /dev/null\n`;
  const notes = (who) => `reset role; select coalesce(string_agg(title, '|' order by id), '') from public.notifications where user_id = '${U[who]}'`;
  assert.equal(last("boss", `${tick("23 23:29")} select count(*) from public.sales_checks`), "0", "not before 11:30 PM");
  assert.equal(last("boss", `${tick("23 23:30")} select count(*) from public.sales_checks`), "2", "the day before the start is not asked");
  assert.equal(last("boss", tick("23 23:30") + books), "700.00", "waiting sales are not in the office's books");
  assert.equal(last("boss", tick("23 23:30") + me("boss") + decide(A, 1000, true) + decide(B, 50, false, "wrong") + books), "700.00,1000.00");
  assert.equal(last("boss", tick("23 23:30") + tick("24 00:00") + tick("24 00:30") + tick("24 01:00") + tick("24 03:00") + notes("boss")), "Verify store sales · PHP 1,050.00|Not verified yet · PHP 1,050.00", "one request, one reminder");
  const mail = last("boss", tick("23 23:30") + tick("24 00:30") + "reset role; select replace(to_email || ' ' || subject || ' ' || body, E'\\n', '/') from private.mails");
  assert.match(mail, /^boss@example.test Verify store sales · PHP 1,050.00 2 sales reports wait.*SHOP-T1 · DECEMBER 23 2026.*#salescheck/);
  assert.equal(last("boss", tick("23 23:30") + me("boss") + decide(A, 1000, true) + decide(B, 50, true) + tick("24 00:30") + "reset role; select count(*) from private.mails"), "0", "answered: no email");
  // a changed report waits again and the office keeps the verified number
  const change = `update public.outlet_sales set cash = 1200 where id = '${A}'; `;
  assert.equal(last("boss", tick("23 23:30") + me("boss") + decide(A, 1000, true) + change + books), "700.00,1000.00");
  assert.equal(last("boss", tick("23 23:30") + me("boss") + decide(A, 1000, true) + change + decide(A, 1200, true) + books), "700.00,1200.00");
  assert.throws(() => last("boss", tick("23 23:30") + me("boss") + change + decide(A, 1000, true)), /was changed/);
  assert.throws(() => last("boss", tick("23 23:30") + me("boss") + decide(A, 1000, false)), /Write why/);
  // the store's employee never changes a saved report directly (SQL 316: it sends a request) and never decides
  const total = `select total from public.outlet_sales where id = '${A}'`;
  assert.equal(last("shop", tick("23 23:30") + me("shop") + change + total), "1000.00", "waiting: not changed");
  const rejected = tick("23 23:30") + me("boss") + decide(A, 1000, false, "wrong cash") + me("shop");
  assert.equal(last("shop", rejected + change + total), "1000.00", "rejected: by request too");
  assert.match(last("shop", rejected + notes("shop")), /REJECTED/);
  assert.equal(last("shop", tick("23 23:30") + me("shop") + "select count(*) from public.sales_checks"), "1", "only its own store");
  for (const who of ["shop", "money", null]) for (const fn of ["sales_check_list()", "sales_check_decide('[]', true)"]) assert.throws(() => as(who, `select public.${fn}`), /Not allowed|permission denied/);
  assert.throws(() => as("boss", "update public.sales_checks set status = 'verified'"), /permission denied/);
  // an email is given out once, with its key only
  const take = `reset role; insert into private.mails (key, to_email, subject, body) values ('${A}', 'x@example.test', 's', 'b'); set local role anon; select public.take_mail('${A}') \\g /dev/null\nselect coalesce(public.take_mail('${A}')::text, 'gone')`;
  assert.equal(as(null, take), "gone");
  const list = JSON.parse(last("boss", tick("23 23:30") + me("boss") + "select public.sales_check_list()"));
  assert.equal(list.waiting.length, 2); assert.equal(list.waiting[0].code, "SHOP-T1");
});

test("Requests: Approve only after the printed paper matches, with the password; 5 wrong tries stop the check", { skip }, () => {
  const R = "a0000000-0000-4000-8000-000000000001";
  const me = (who) => `select set_config('request.jwt.claims', '${JSON.stringify({ sub: U[who], role: "authenticated" })}', true) \\g /dev/null\n`;
  const setup = `reset role; set local session_replication_role = replica;
    insert into auth.users (id, email) values ('${U.boss}', 'boss@example.test') on conflict (id) do nothing; update auth.users set encrypted_password = extensions.crypt('Secret-1', extensions.gen_salt('bf', 4)) where id = '${U.boss}';
    update public.employees set profile_id = '${U.shop}', middle_name = 'Mea' where id = '${EMP}';
    insert into public.card_reissue_requests (id, ref_no, employee_id, reason, kind, filed_by, filed_by_name) values ('${R}', 'EOE-TEST-1', '${EMP}', 'LOST', 'reissue', '${U.shop}', 'SHOP STAFF');
    set local session_replication_role = origin; set local role authenticated; `;
  // the paper is printed by the applicant; its TRX ID stays in a setting of the test only
  const print = `${me("shop")} select set_config('test.trx', public.request_paper('card', '${R}'), true) \\g /dev/null\n${me("boss")}`;
  const verify = (trx = "current_setting('test.trx')", name = "ben  reyes") => `select public.request_verify('card', '${R}', ${trx}, '{"name": "${name}"}') `;
  const decide = (act = "approve", pin = "Secret-1") => `select public.request_decide('card', '${R}', '${act}', null, '${pin}') `;
  const quiet = "\\g /dev/null\n", status = `; select status from public.card_reissue_requests where id = '${R}'`;
  const last = (sql, who = "boss") => as(who, setup + sql).split("\n").pop(), J = (...a) => JSON.parse(last(...a));
  assert.match(last(`${print} select current_setting('test.trx')`), /^E(?!20)\d{8}$/);
  assert.equal(last(`${print}${me("shop")} select public.request_paper('card', '${R}') = current_setting('test.trx')`), "t", "printed again: the same TRX ID");
  assert.equal(last(`${me("boss")} select coalesce(public.request_paper('card', '${R}'), 'none')`), "none", "the Director does not get it");
  assert.equal(last(`${me("money")} select coalesce(public.request_paper('card', '${R}'), 'none')`), "none");
  // the list: the status, no TRX ID and no answer
  const list = J(`${print} select public.request_list()`), row = list.find((x) => x.id === R), trx = last(`${print} select public.request_list()::text like '%' || replace(current_setting('test.trx'), '-', '') || '%' or public.request_list()::text like '%' || current_setting('test.trx') || '%'`);
  assert.equal(row.status, "waiting"); assert.equal(row.printed, true); assert.equal(row.ask[0].key, "name"); assert.equal(row.details, undefined); assert.equal(row.matches, undefined); assert.equal(trx, "f");
  // the match
  assert.match(J(verify("'22222-22222'")).why, /not printed yet/);
  assert.equal(J(print + verify("'22222-22222'")).left, 4);
  assert.equal(J(print + verify(undefined, "someone else")).ok, false); assert.equal(J(print + verify(undefined, "")).ok, false);
  const good = J(print + verify("lower(replace(current_setting('test.trx'), '-', ' '))", "BEN MEA REYES"));
  assert.equal(good.ok, true); assert.ok(good.details.some(([k, v]) => k === "Reason" && v === "LOST"));
  assert.equal(J(print + (verify("'22222-22222'") + quiet).repeat(5) + verify()).locked, true, "the right paper too, after 5 wrong tries");
  // the decision
  assert.equal(J(print + decide()).verify, true, "no match, no approval");
  assert.equal(J(print + verify() + quiet + decide("approve", "wrong")).ok, false);
  assert.equal(last(print + verify() + quiet + decide() + quiet + status.slice(1)), "approved");
  assert.equal(J(print + verify() + quiet + decide() + quiet + decide()).gone, true);
  assert.equal(last(print + decide("reject", "") + quiet + status.slice(1)), "rejected", "a refusal needs no paper");
  assert.throws(() => last(`${print + verify() + quiet} select public.reissue_decide('${R}', 'approve', null)`), /VERIFY FIRST/, "the old way is closed");
  assert.equal(J(`${print + verify() + quiet} reset role; update private.request_checks set at = now() - interval '11 minutes'; set local role authenticated; ${decide()}`).verify, true, "10 minutes only");
  for (const who of ["shop", "money", null]) for (const fn of ["request_list()", `request_verify('card', '${R}', 'x')`, `request_decide('card', '${R}', 'approve')`]) assert.throws(() => as(who, `select public.${fn}`), /Only the Director|permission denied/);
  assert.throws(() => as("boss", `select private.trx_code('card', '${R}', now())`), /permission denied/);
  assert.throws(() => as("boss", "select * from private.trx_codes"), /permission denied/);
});

test("Request access: a store's sales edit goes to the employee of that area, not to the Director; one area at a time", { skip }, () => {
  const S1 = "80000000-0000-4000-8000-000000000001", S2 = "80000000-0000-4000-8000-000000000002", A = "90000000-0000-4000-8000-000000000001", B = "90000000-0000-4000-8000-000000000002", C = "a1000000-0000-4000-8000-000000000001", E2 = "40000000-0000-4000-8000-000000000002";
  const me = (who) => `select set_config('request.jwt.claims', '${JSON.stringify({ sub: U[who], role: "authenticated" })}', true) \\g /dev/null\n`, quiet = " \\g /dev/null\n";
  const sys = (sql) => `reset role; ${sql}; set local role authenticated; `;
  // shop = the store's employee (SHOP-T1), money = the office employee
  const setup = sys(`set local session_replication_role = replica;
    insert into public.outlets (id, code, name, status, created_at) values ('${S1}', 'SHOP-T1', 'T1', 'active', '2026-01-01'), ('${S2}', 'SHOP-T2', 'T2', 'active', '2026-01-01');
    update public.employees set profile_id = '${U.shop}' where id = '${EMP}'; insert into public.outlet_staff (outlet_id, employee_id) values ('${S1}', '${EMP}');
    insert into public.employees (id, employee_no, first_name, last_name, status, profile_id) values ('${E2}', 'EOID-2026-0002', 'Mia', 'Lim', 'active', '${U.money}');
    insert into public.employee_cards (id, card_no, employee_id, status, issued_at, valid_until, activated_at) values ('${C}', 'EOID-2026-0001', '${EMP}', 'active', current_date, current_date + 300, now());
    insert into private.employee_card_keys (card_id, secret) values ('${C}', '${"A".repeat(40)}') on conflict (card_id) do update set secret = excluded.secret;
    insert into public.outlet_sales (id, outlet_id, sale_date, cash, gcash, created_by) values ('${A}', '${S1}', current_date - 1, 1000, 0, '${U.shop}'), ('${B}', '${S2}', current_date - 1, 50, 0, null);
    insert into public.sales_checks (sale_id, status) values ('${A}', 'verified');
    delete from public.notifications; set local session_replication_role = origin`);
  const last = (sql, who = "boss") => as(who, `${setup}${me(who)}${sql}`).split("\n").pop(), J = (...a) => JSON.parse(last(...a));
  const give = (who, area, kinds) => `${me("boss")}select public.request_access_set('${U[who]}', ${area ? `'${area}'` : "null"}, '{${kinds}}')${quiet}`;
  const ask = (data = '{"cash": 800, "gcash": 400}', card = "null", sale = A) => `select public.sale_edit_request('${sale}', '${data}', 'wrong cash', ${card}) `;
  const sent = me("shop") + ask() + quiet, CARD = `'EMONID|EOID-2026-0001|${"A".repeat(40)}'`;
  const id = sys("select set_config('test.id', (select id::text from public.sale_edits limit 1), true) \\g /dev/null\nselect 1 \\g /dev/null\nselect 1");
  const answer = (ok) => `${id}select public.request_answer('sale_edit', current_setting('test.id')::uuid, ${ok}) `;
  const bell = "reset role; select coalesce(string_agg(p.full_name, ',' order by p.full_name), 'nobody') from public.notifications n join public.profiles p on p.id = n.user_id where n.title like '%Sales edit SE-%'";
  const sale = `reset role; select cash || '/' || gcash || '/' || (select status || changed from public.sales_checks where sale_id = '${A}') from public.outlet_sales where id = '${A}'`;
  // asking
  assert.equal(J(me("shop") + ask(), "shop").ok, true);
  assert.equal(last(sent + sale), "1000.00/0.00/verifiedfalse", "nothing is changed before the answer");
  assert.equal(last(`${me("shop")}${ask(undefined, CARD)}${quiet}reset role; select scanned from public.sale_edits`), "t");
  assert.match(J(me("shop") + ask(undefined, `'EMONID|EOID-2026-0001|${"B".repeat(40)}'`)).why, /not an ID card/);
  assert.match(J(sys(`update public.employee_cards set employee_id = '${E2}' where id = '${C}'`) + me("shop") + ask(undefined, CARD)).why, /not your own/);
  assert.match(J(sys(`update public.employee_cards set status = 'cancelled' where id = '${C}'`) + me("shop") + ask(undefined, CARD)).why, /CANCELLED/);
  assert.match(J(me("shop") + ask('{"cash": 1000, "outlet_id": "x", "created_by": null}')).why, /Nothing is changed/, "other fields are left out");
  assert.throws(() => last(sent + ask()), /already waiting/);
  assert.throws(() => last(me("shop") + ask('{"cash": -5}')), /Check the numbers/);
  assert.throws(() => last(me("shop") + ask(undefined, "null", B)), /Not allowed/, "another store");
  assert.throws(() => last(me("money") + ask()), /Not allowed/);
  // who gets it
  assert.equal(last(sent + bell), "THE BOSS", "nobody has the tick");
  assert.equal(last(give("money", "stores", "sale_edit") + sent + bell), "MONEY STAFF", "not the Director");
  assert.equal(last(give("money", "stores", "closure") + sent + bell), "THE BOSS", "another request of the area");
  assert.equal(last(give("money", "stores", "sale_edit") + give("boss", null, "sale_edit") + sent + bell), "MONEY STAFF,THE BOSS", "his own choice");
  assert.equal(last(give("money", "stores", "sale_edit") + sys(`insert into public.staff_days (employee_id, day, kind) values ('${E2}', public.manila_today(), 'off')`) + sent + bell), "THE BOSS", "a day off");
  assert.equal(last(give("money", "stores", "sale_edit") + sys(`insert into public.outlet_staff (outlet_id, employee_id) values ('${S2}', '${E2}')`) + sent + bell), "THE BOSS", "hired for another store");
  // the answer
  const given = give("money", "stores", "sale_edit") + sent;
  assert.equal(last(given + me("money") + answer(true) + quiet + sale), "800.00/400.00/waitingtrue", "saved, and the Director verifies it again");
  assert.equal(last(given + me("money") + answer(false) + quiet + sale), "1000.00/0.00/verifiedfalse");
  assert.equal(last(given + me("money") + answer(true) + quiet + "reset role; select actor_name || '/' || requested_by_name || '/' || (request_no like 'SE-%') from public.record_changes where target_table = 'outlet_sales'"), "MONEY STAFF/SHOP STAFF/true");
  assert.equal(last(given + me("money") + answer(true) + quiet + me("shop") + "select string_agg(title, '|') from public.notifications"), "SHOP-T1 · Sales edit APPROVED");
  assert.equal(last(given + me("boss") + answer(true) + quiet + sale), "800.00/400.00/waitingtrue", "the Director can always decide");
  assert.equal(last(given + me("money") + answer(true) + quiet + answer(true)), "resolved");
  assert.throws(() => last(sent + me("money") + answer(true)), /Not allowed/, "no tick");
  assert.throws(() => last(give("shop", "stores", "sale_edit") + sent + answer(true)), /Not allowed/, "never an own request");
  assert.throws(() => last(given + sys(`update public.outlet_sales set cash = 900 where id = '${A}'`) + me("money") + answer(true)), /changed after this request/);
  // the lists
  const kinds = (who) => `${me(who)}select public.my_requests()`;
  assert.deepEqual(J(given + kinds("money")), { kinds: ["sale_edit"], waiting: { sale_edit: 1 } });
  assert.deepEqual(J(given + kinds("shop")), { kinds: [], waiting: {} });
  assert.deepEqual(J(given + kinds("boss")).waiting, {}, "it is not sent to him");
  assert.deepEqual(J(given + me("boss") + "select public.request_list()").filter((x) => x.kind !== "device").map((x) => x.kind + x.answer), ["sale_edittrue"], "but he sees it");
  assert.equal(J(given + me("money") + "select public.request_list()").length, 1);
  assert.equal(last(given + me("money") + "select public.notification_inbox() ->> 'pending'"), "1");
  assert.throws(() => last(given + me("shop") + "select public.request_list()"), /Only the Director/);
  // the other kinds: a non-working day, and a collection voucher older than 24 hours
  const day = `${me("shop")}select public.outlet_closure_request('${S1}', array[public.manila_today() + 1], 'inventory')${quiet}`, dayId = sys("select set_config('test.id', (select id::text from public.outlet_closures limit 1), true) \\g /dev/null\nselect 1");
  assert.equal(last(give("money", "stores", "closure") + day + dayId + me("money") + `select public.request_answer('closure', current_setting('test.id')::uuid, true)${quiet}reset role; select status || (select count(*) from public.notifications where user_id = '${U.boss}') from public.outlet_closures`), "approved0");
  assert.throws(() => last(day + dayId + me("money") + "select public.outlet_closure_decide(current_setting('test.id')::uuid, true)"), /Only EMON HASAN/);
  const cv = sys(`update public.profiles set modules = '{eooffice,outlets}' where id = '${U.shop}'`) + me("shop") + `select public.edit_submit('collection', (select id from public.collection_vouchers), '{"received_from": "ANA CRUZ", "amount": "9000", "method": "cash"}', true)${quiet}` + sys("select set_config('test.id', (select id::text from public.edit_requests limit 1), true) \\g /dev/null\nselect 1");
  const cvEnd = "reset role; select amount || (select count(*) from private.deciding)::text from public.collection_vouchers";
  assert.equal(last(give("money", "sales", "edit") + cv + me("money") + `select public.request_answer('edit', current_setting('test.id')::uuid, true)${quiet}` + cvEnd), "9000.000");
  assert.throws(() => last(give("money", "sales", "edit") + cv + me("money") + `select public.save_collection((select id from public.collection_vouchers), '{"received_from": "ANA CRUZ", "amount": "1"}')`), /Director|Not allowed|EMON HASAN/);
  // a print request: its message goes to the employee with the tick
  const print = me("shop") + `select public.request_print('invoice', '${CUST}', 'INV-1')${quiet}reset role; select string_agg(p.full_name, ',') from public.notifications n join public.profiles p on p.id = n.user_id where n.title like 'Print request%'`;
  assert.equal(last(print), "THE BOSS"); assert.equal(last(give("money", "sales", "print") + print), "MONEY STAFF");
  // one area at a time, set by EMON HASAN only
  assert.throws(() => last(give("money", "stores", "sale_edit,edit")), /one area/);
  assert.equal(last(give("money", "stores", "sale_edit") + give("money", "sales", "edit,print") + "select (public.request_access_get('" + U.money + "') ->> 'area') || (public.request_access_get('" + U.money + "') ->> 'kinds')"), 'sales["edit", "print"]');
  assert.equal(last(give("money", "stores", "sale_edit") + give("money", null, "") + "reset role; select count(*) from private.request_access"), "0");
  for (const who of ["shop", "money", null]) for (const fn of [`request_access_get('${U.shop}')`, `request_access_set('${U.shop}', 'stores', '{sale_edit}')`]) assert.throws(() => as(who, `select public.${fn}`), /Only EMON HASAN|permission denied/);
  assert.throws(() => as("money", "select * from private.request_access"), /permission denied/);
  assert.throws(() => as("shop", "insert into public.sale_edits (request_no) values ('x')"), /permission denied/);
});

test("Encrypted TRX ID: one for each record, found by anyone with the paper, the server ID only for staff", { skip }, () => {
  const inv = "(select id from public.customer_invoices where invoice_no = 'INV-202601-0001')";
  const out = as("boss", `select public.doc_trx(array[${inv}]) = public.doc_trx(array[${inv}, null]) as same;
    select value from jsonb_each_text(public.doc_trx(array[${inv}]))`).split("\n");
  assert.equal(out[0], "t", "the same TRX ID on every print");
  assert.match(out[1], /^E(?!20)\d{8}$/);
  const make = `reset role; insert into private.trx_codes (code, kind, record_id, revision) select 'ABCDE23456', 'doc', id, '2026-01-01+00' from public.customer_invoices where invoice_no = 'INV-202601-0001';
    insert into private.trx_codes (code, kind, record_id, revision) values ('SECRET2345', 'device', gen_random_uuid(), now()); `;
  const find = (who, code) => JSON.parse(as(who, `${make} set local role ${who ? "authenticated" : "anon"}; select public.trx_find('${code}')`).split("\n").pop());
  assert.deepEqual(find(null, "abcde-23456"), { id: null, no: "INV-202601-0001", found: true, issued: null, paper: null });
  assert.equal(find("waiting", "ABCDE-23456").id, null);
  assert.match(find("money", "ABCDE 23456").id, /^[0-9a-f-]{36}$/);
  assert.deepEqual(find("boss", "SECRE-T2345"), { found: false }, "a request's secret TRX ID is never found here");
  assert.deepEqual(find(null, "ZZZZZ-ZZZZZ"), { found: false });
  const list = JSON.parse(as("money", "select public.trx_find(public.doc_trx() ->> 'new')"));
  assert.ok(list.found && list.issued && !list.no, "a list: when it was printed");
  for (const who of [null, "waiting"]) assert.throws(() => as(who, "select public.doc_trx()"), /permission denied|Active account/);
  // SQL 335: a paper printed before keeps its old TRX ID, the record printed again has a new one; both open it
  const both = as("boss", `${make} set local role authenticated; select public.trx_find('ABCDE-23456') ->> 'no', public.trx_find(public.doc_trx(array[${inv}]) ->> ${inv}::text) ->> 'no'`).split("\n").pop();
  assert.equal(both, "INV-202601-0001|INV-202601-0001");
  const many = as("boss", "reset role; select count(distinct c), bool_and(c ~ '^E[0-9]{8}$' and c !~ '^.20') from (select private.trx_code('doc', gen_random_uuid(), now()) c from generate_series(1, 5000)) x").split("\n").pop();
  assert.equal(many, "5000|t");
  // 10 wrong ones: a visitor waits, also with a right one; the staff does not
  const tries = (who, n) => as(who, `${make} set local role ${who ? "authenticated" : "anon"}; select public.trx_find('E1234567' || (i % 10)) from generate_series(1, ${n}) i \\g /dev/null\nselect public.trx_find('ABCDE-23456') ->> 'no'`, { headers: who ? "" : '{"cf-connecting-ip": "203.0.113.7"}' }).split("\n").pop();
  assert.equal(tries(null, 9), "INV-202601-0001");
  for (const who of [null, "waiting"]) assert.throws(() => tries(who, 10), /Too many wrong TRX IDs/);
  assert.equal(tries("money", 25), "INV-202601-0001");
});

test("Verification of an ID card: photo, name, position, place and start for anyone, only while the card is valid; no list of photos", { skip }, () => {
  const CARD = "c3000000-0000-4000-8000-000000000001", PIC = `employee/${EMP}/photo_1.jpg`;
  const make = (more = "") => `reset role; set local session_replication_role = replica;
    update public.employees set middle_name = 'Dela', position = 'Store Manager', date_hired = '2025-03-01', address = 'HOME ADDRESS 5', phone = '0917', work_location = 'REGIONAL OFFICE MANILA', photo_path = '${PIC}' where id = '${EMP}';
    insert into public.employee_cards (id, employee_id, card_no, valid_until, activated_at) values ('${CARD}', '${EMP}', 'EOID-2026-0077', current_date + 30, now());
    insert into public.security_seals (code, kind, ref, serial) values ('2577295327642521', 'idcard', 'EOID-2026-0077', '2026-000777');
    insert into public.box_stock (serial_no, product, brand, qty, batch) values ('ZZ20260001', 'SHIRT', 'B', 12, 'ZZ');
    insert into private.trx_codes (code, kind, record_id, revision) values ('CARDX23456', 'doc', '${CARD}', '2026-12-25+00'), ('BXXXX23456', 'doc', md5('box|ZZ20260001')::uuid, '2026-12-25+00');
    insert into storage.objects (bucket_id, name) values ('records', '${PIC}'), ('records', 'employee/${EMP}/id_front.jpg'); ${more};
    set local session_replication_role = origin; set local role anon; `;
  const get = (q, more) => JSON.parse(as(null, `${make(more)} select ${q}`).split("\n").pop());
  const card = get("public.paper_check('eoid-2026-0077')");
  assert.deepEqual(card, { found: true, kind: "idcard", ref: "EOID-2026-0077", person: { state: "VALID", name: "BEN DELA REYES", position: "Store Manager", work_place: "REGIONAL OFFICE MANILA", start_work: "2025-03-01", photo: PIC } });
  assert.deepEqual(get("public.paper_check('2026-000777')"), card, "the sticker no of a card printed before");
  assert.deepEqual(get("public.trx_find('CARDX-23456')").paper, card, "its TRX ID");
  assert.equal(get("public.trx_find('BXXXX-23456')").paper.pcs, 12, "a box by its TRX ID");
  assert.equal(get("public.paper_check('ZZ20260001')").found, false, "a visitor cannot count the boxes by their serial no");
  const files = (more, op = "storage.object.sign") => as(null, `${make(more)} set local storage.operation = '${op}'; select name from storage.objects`).split("\n").pop();
  assert.equal(files(), PIC, "only the photo of the card, no other file of the employee");
  assert.notEqual(files("", "storage.object.list"), PIC, "no list");
  for (const [more, state] of [["update public.employee_cards set status = 'blocked' where id = '" + CARD + "'", "BLOCKED"], ["update public.employee_cards set valid_until = current_date - 3 where id = '" + CARD + "'", "EXPIRED"],
    ["update public.employees set status = 'terminated' where id = '" + EMP + "'", "NOT VALID"], ["update public.employee_cards set activated_at = null where id = '" + CARD + "'", "NOT ACTIVATED"]]) {
    assert.deepEqual(get("public.paper_check('EOID-2026-0077')", more).person, { state }, "no name and no photo: " + state);
    assert.notEqual(files(more), PIC, state);
  }
  const many = (n) => as(null, `${make()} select count(*) from generate_series(1, ${n}) g where (public.paper_check('EOID-2026-0077') ->> 'found')::boolean`, { headers: '{"cf-connecting-ip":"9.9.9.9"}' });
  assert.throws(() => many(11), /Too many tries/);
  assert.throws(() => as(null, "select public.box_trx('ZZ20260001')"), /permission denied/);
  assert.match(as("boss", `${make().replace("set local role anon", "set local role authenticated")} select public.box_trx('ZZ20260001') || (public.trx_find('BXXXX-23456') ->> 'no')`).split("\n").pop(), /^BXXXX-23456ZZ20260001$/);
});

test("Blacklist check: a match is stopped by the server, saved and linked; it opens once after the Director approves", { skip }, () => {
  const OLD = "b1000000-0000-4000-8000-000000000001", GONE = "b1000000-0000-4000-8000-000000000002", JOB = "b1000000-0000-4000-8000-000000000003";
  const me = (who) => `select set_config('request.jwt.claims', '${JSON.stringify({ sub: U[who], role: "authenticated" })}', true) \\g /dev/null\n`, quiet = " \\g /dev/null\n";
  const setup = `reset role; create or replace function public.esign_ok() returns boolean language sql stable as 'select true'; set local session_replication_role = replica;
    insert into auth.users (id, email) values ('${U.boss}', 'boss@example.test'), ('${U.waiting}', 'rico@example.test') on conflict (id) do nothing; update auth.users set encrypted_password = extensions.crypt('Secret-1', extensions.gen_salt('bf', 4)) where id = '${U.boss}';
    insert into public.customers (id, first_name, last_name, account_no, application_no, public_id, status, application_date, phone, facebook_link) values ('${OLD}', 'Lito', 'Dela Cruz', 'A-2026-0090', 'EO-2026-0090', 'BD20260090', 'closed', '2026-01-05', '0917 111 2222', 'https://facebook.com/lito.old');
    insert into public.employees (id, employee_no, first_name, last_name, email, phone, id_number, status) values ('${GONE}', 'EO-20260190', 'Rico', 'Santos', 'rico@example.test', '09183334444', 'N01-23-456789', 'terminated');
    set local session_replication_role = origin; set local role authenticated; `;
  const last = (sql, who = "money") => as(who, setup + sql).split("\n").pop(), J = (...a) => JSON.parse(last(...a));
  const D = (o) => `'${JSON.stringify(o)}'::jsonb`, check = (o, kind = "customer") => `select public.blacklist_check('${kind}', ${D(o)}, '{"ncFirst": "x"}') `;
  const lito = { first_name: "lito", last_name: "Delacruz", phone: "+63 917 111 2222" }, name = { first_name: "Dela Cruz", last_name: "Lito", phone: "09990001111" };
  const add = (o) => `insert into public.customers (first_name, last_name, phone, address, facebook_link) values ('${o.first_name}', '${o.last_name}', '${o.phone}', 'X', ${o.facebook_link ? `'${o.facebook_link}'` : "null"}) `;
  const decide = (ok = true, pin = "Secret-1") => `${me("boss")} select public.blacklist_decide((public.blacklist_list() -> 0 ->> 'id')::uuid, ${ok}, 'ok', '${pin}') `;
  // nobody else is stopped
  assert.equal(J(check({ first_name: "Maria", last_name: "Reyes", phone: "09175550000" })).ok, true);
  // two details: BLOCKED; one detail: not sure
  const a = J(check(lito)); assert.equal(a.ok, false); assert.equal(a.sure, true); assert.equal(a.status, "waiting"); assert.equal(a.same, "name, phone"); assert.match(a.no, /^BR-\d{6}-\d{3}$/);
  const b = J(check(name)); assert.equal(b.sure, false); assert.equal(b.same, "name");
  assert.equal(J(check({ first_name: "Other", last_name: "Man", phone: "1", facebook_link: "https://m.facebook.com/lito.old" })).sure, true);
  assert.equal(J(check({ first_name: "Other", last_name: "Man", id_number: "n01 23 456789" }, "employee"), "boss").sure, true);
  // the server stops it also without the form
  assert.throws(() => last(add(lito)), /BLACKLIST: .*WAIT FOR REVIEW/);
  assert.throws(() => last(check(lito) + quiet + add(lito)), /BLACKLIST/);
  // the same person again: one request, more tries, linked to the closed account
  const list = J(`${check(lito) + quiet + check(lito) + quiet + me("boss")} select public.blacklist_list('${OLD}')`);
  assert.equal(list.length, 1); assert.ok(list[0].details.some(([k, v]) => k === "CLOSED ACCOUNT" && /A-2026-0090/.test(v))); assert.ok(list[0].details.some(([k, v]) => k === "Tries" && v === "2"));
  assert.equal(last(`${check(lito) + quiet + me("boss")} select public.blacklist_waiting()`), "1");
  // the approval: with the password, for this person, once
  assert.equal(J(check(lito) + quiet + decide(true, "wrong")).ok, false);
  const fb = { ...lito, facebook_link: "https://facebook.com/lito.old" };
  assert.equal(last(`${check(fb) + quiet + decide() + quiet + me("money") + check(fb) + quiet + add(fb)}; select count(*) from public.customers where phone = '${lito.phone}' and status = 'pending'`), "1", "also the older check of closed accounts lets this person in");
  assert.throws(() => last(`${check(lito) + quiet + decide() + quiet + me("money") + check(lito) + quiet + add(lito)}; ${add(lito)}`), /BLACKLIST/, "once");
  assert.throws(() => last(`${check(lito) + quiet + decide() + quiet + me("money") + add({ ...name })}`), /BLACKLIST/, "not for another person");
  assert.throws(() => last(`${check(lito) + quiet + decide() + quiet} reset role; update private.blacklist_tries set decided_at = now() - interval '31 days'; set local role authenticated; ${me("money") + add(lito)}`), /BLACKLIST/, "30 days");
  const formOf = (who) => last(`${check(lito) + quiet + decide() + quiet} reset role; select set_config('test.id', (select id::text from private.blacklist_tries order by created_at desc limit 1), true)${quiet} set local role authenticated; ${me(who)} select coalesce(public.blacklist_form(current_setting('test.id')::uuid) ->> 'ncFirst', 'none')`);
  assert.equal(formOf("money"), "x"); assert.equal(formOf("shop"), "none", "only the person who typed it");
  // refused: it stays closed, and can be approved later
  assert.equal(J(check(lito) + quiet + decide(false, "") + quiet + me("money") + check(lito)).status, "refused");
  assert.equal(J(check(lito) + quiet + decide(false, "") + quiet + decide()).ok, true);
  // a job application is received; the approval of it waits for this check
  const apply = `reset role; insert into public.job_applications (id, position_title, company_name, full_name, phone, email, profile_id) values ('${JOB}', 'Driver', 'EMON OVERRUNS', 'Rico Santos', '09183334444', 'rico@example.test', '${U.waiting}');
    insert into public.attachments (owner_type, owner_id, kind, storage_path, file_name) values ('job_application', '${JOB}', 'signed_form', 'x', 'x'); update public.profiles set email = 'rico@example.test' where id = '${U.waiting}'; set local role authenticated; `;
  const review = `select (public.review_job_application('${JOB}', 'approve', 'staff')).status`;
  assert.equal(J(`${apply} select public.blacklist_list()`, "boss")[0].details.some(([k]) => k === "TERMINATED"), true);
  assert.throws(() => last(apply + review, "boss"), /BLACKLIST/, "the old record cannot come back without it");
  assert.equal(last(apply + decide() + quiet + review, "boss"), "approved");
  // who may
  for (const who of ["shop", null]) assert.throws(() => last(check(lito), who), /Not allowed|permission denied/);
  assert.throws(() => last(check(lito, "employee")), /Not allowed/);
  for (const fn of ["blacklist_list()", `blacklist_decide('${OLD}', true)`]) for (const who of ["money", "shop", null]) assert.throws(() => as(who, `select public.${fn}`), /Only the Director|permission denied/);
  assert.throws(() => as("boss", "select * from private.blacklist_tries"), /permission denied/);
});

test("The ledger: a deleted record is kept for good, and only EMON HASAN downloads, after the check", { skip }, () => {
  const S = "c1000000-0000-4000-8000-000000000001", other = "c1000000-0000-4000-8000-000000000002";
  const key = `reset role; insert into private.work_keys values ('${S}', '${U.boss}', now() + interval '10 minutes'); set local role authenticated; `;
  const last = (who, sql, session = S) => as(who, `${sql}`, { session }).split("\n").pop();
  const boss = (sql, session) => last("boss", sql, session), book = "select public.ledger_book()", save = "select public.ledger_download('Invoices', 'excel', 2, '{a,b}')";
  // deleted: out of the list, a full copy in the book, with who did it
  const gone = "delete from public.collection_vouchers where cv_no = 'CV-202601-001'; ";
  const r = JSON.parse(boss(`reset role; ${gone}${key}${book}`));
  assert.equal(r.deleted[0].data.cv_no, "CV-202601-001"); assert.equal(Number(r.deleted[0].data.amount), 7500); assert.equal(r.deleted[0].by_name, "THE BOSS");
  // nobody touches the book, the owner of the database included
  for (const x of ["delete from private.ledger_kept", "update private.ledger_kept set by_name = 'x'", "truncate private.ledger_kept"]) assert.throws(() => boss(`reset role; ${gone}${x}`), /kept permanently/, x);
  assert.throws(() => boss(`${key}select * from private.ledger_kept`), /permission denied/);
  // a download: closed before the check, for another login of the same person, and for everybody else; then written down
  assert.deepEqual(JSON.parse(boss(save)), { ok: false, locked: true }); assert.equal(JSON.parse(boss(book)).locked, true);
  assert.equal(JSON.parse(boss(key + save, other)).ok, false);
  const d = JSON.parse(boss(`${key}${save} \\g /dev/null\n${book}`)).downloads[0];
  assert.deepEqual([d.what, d.kind, d.rows], ["Invoices", "excel", 2]);
  for (const who of ["money", "shop", null]) for (const x of [save, book]) assert.throws(() => last(who, x), /Only EMON HASAN|permission denied/);
});

test("Budget: EMON HASAN only; spent comes from the records; a month that is over stays as it is", { skip }, () => {
  const SHOP = "50000000-0000-4000-8000-000000000001", M = "date_trunc('month', now() at time zone 'Asia/Manila')::date";
  const setup = `reset role; set local session_replication_role = replica;
    insert into public.outlets (id, code, name, status, monthly_rent, rent_day, created_at) values ('${SHOP}', 'SHOP-1', 'SHOP ONE', 'active', 9000, 1, '2026-01-01');
    delete from public.outlet_expenses; delete from public.cash_vouchers;
    insert into public.outlet_expenses (outlet_id, exp_date, kind, amount) values ('${SHOP}', ${M}, 'daily', 100), ('${SHOP}', ${M}, 'cashout', 800), ('${SHOP}', ${M} - 5, 'daily', 300);
    insert into public.cash_vouchers (csh_no, csh_date, paid_to, amount, method, status) values ('CSH-B1', ${M}, 'X', 50, 'cash', 'paid');
    set local session_replication_role = origin; set local role authenticated; `;
  const last = (sql) => JSON.parse(as("boss", setup + sql).split("\n").filter(Boolean).pop()), of = (d, k) => d.lines.find((l) => l.line === k);
  const save = (m, lines) => `select public.budget_save(${m}, '${JSON.stringify(lines)}');`, all = { in: 90000, office: "40.50", [`store:${SHOP}`]: 500 };
  const empty = last("select public.budget_month()");
  assert.equal(empty.saved, false); assert.equal(empty.open, true); assert.equal(of(empty, "office").budget, null);
  const d = last(`${save(M, all)} ${save(M, { office: 60 })} select public.budget_month()`);
  assert.equal(d.saved, true); assert.equal(of(d, "office").budget, 60); assert.equal(of(d, "office").spent, 50);
  const s = of(d, `store:${SHOP}`); assert.equal(s.budget, 500); assert.equal(s.spent, 100, "cash out is moved, not spent"); assert.ok(s.avg > 0 && s.avg <= 300);
  assert.equal(last(`${save(`(${M} + interval '1 month')::date`, all)} select public.budget_month((${M} + interval '1 month')::date)`).saved, true);
  assert.throws(() => last(save(`${M} - 1`, all)), /This month is over/);
  assert.throws(() => last(save(`(${M} + interval '2 months')::date`, all)), /Only this month/);
  for (const bad of [{ office: -1 }, { office: "abc" }, { rent: 5 }, { "store:50000000-0000-4000-8000-0000000000ff": 5 }, {}]) assert.throws(() => last(save(M, bad)), /./, JSON.stringify(bad));
  for (const who of ["money", "shop", "waiting", null]) for (const x of ["select public.budget_month()", save(M, all)]) assert.throws(() => as(who, x), /Not allowed|permission denied/);
  assert.throws(() => last("select * from private.budget_lines"), /permission denied/);
});

test("Budget: an office employee looks, without salaries and money in; a store employee gets nothing", { skip }, () => {
  const SHOP = "50000000-0000-4000-8000-000000000001", E1 = "40000000-0000-4000-8000-0000000000b1", M = "date_trunc('month', now() at time zone 'Asia/Manila')::date";
  const lines = JSON.stringify({ in: 90000, salaries: 7000, office: 60, [`store:${SHOP}`]: 500 });
  // the boss makes the budget, then the login "money" (its work place is given) asks
  const sql = (place, more, ask) => `reset role; set local session_replication_role = replica;
    insert into public.outlets (id, code, name, status, created_at) values ('${SHOP}', 'SHOP-1', 'SHOP ONE', 'active', '2026-01-01');
    delete from public.outlet_expenses; delete from public.cash_vouchers;
    insert into public.outlet_expenses (outlet_id, exp_date, kind, amount) values ('${SHOP}', ${M}, 'daily', 100), ('${SHOP}', ${M}, 'cashout', 800);
    insert into public.cash_vouchers (csh_no, csh_date, paid_to, amount, method, status) values ('CSH-B1', ${M}, 'X', 50, 'cash', 'paid');
    insert into public.employees (id, employee_no, first_name, last_name, status, profile_id, work_location) values ('${E1}', 'EOID-2026-0091', 'Mo', 'Ney', 'active', '${U.money}', '${place}'); ${more}
    set local session_replication_role = origin; set local role authenticated;
    select public.budget_save(${M}, '${lines}') \\g /dev/null
    select public.budget_month()::text \\g /dev/null
    select set_config('request.jwt.claims', '{"sub":"${U.money}","role":"authenticated"}', true) \\g /dev/null
    ${ask}`;
  const ask = (place, more, q) => as("boss", sql(place, more, q)).split("\n").filter(Boolean).pop(), OFFICE = "REGIONAL OFFICE MANILA";
  const d = JSON.parse(ask(OFFICE, "", "select public.budget_month()"));
  assert.deepEqual(d.lines.map((l) => [l.line, l.budget, l.spent]), [["expenses", null, 0], ["office", 60, 50], ["suppliers", null, 0], [`store:${SHOP}`, 500, 100]]);
  assert.equal(d.open, false); assert.equal(d.look, true); assert.doesNotMatch(JSON.stringify(d), /salaries|avg|90000|7000/);
  assert.equal(ask(OFFICE, "", "select public.budget_open()"), "t");
  assert.throws(() => ask(OFFICE, "", `select public.budget_save(${M}, '{"office":1}')`), /Not allowed/);
  for (const f of ["private.budget_director(null)", "private.budget_office(null)", "private.in_office()"]) assert.throws(() => ask(OFFICE, "", `select ${f}`), /permission denied/);
  const inShop = `insert into public.outlet_staff (outlet_id, employee_id) values ('${SHOP}', '${E1}');`;
  const cover = `insert into public.staff_days (employee_id, day, kind, outlet_id, cover_for) values ('${E1}', public.manila_today(), 'cover', '${SHOP}', '${EMP}');`;
  for (const [place, more] of [[OFFICE, inShop], [OFFICE, cover], ["SHOP-1", ""], ["NO WORK PLACE", ""], [OFFICE, `update public.employees set status = 'terminated' where id = '${E1}';`]]) {
    assert.equal(ask(place, more, "select public.budget_open()"), "f", place + more);
    assert.throws(() => ask(place, more, "select public.budget_month()"), /Not allowed/, place + more);
  }
});

test("Internet bill of a store: number and days are kept, only the Director corrects it", { skip }, () => {
  const SHOP = "50000000-0000-4000-8000-0000000000c1", D = "(now() at time zone 'Asia/Manila')::date";
  const ok = `reset role; set local session_replication_role = replica; insert into public.outlets (id, code, name) values ('${SHOP}', 'SHOP-C1', 'TEST'); set local session_replication_role = origin; set local role authenticated;`;
  const last = (...sql) => as("boss", sql.join("\n")).split("\n").filter(Boolean).pop();
  const add = (kind = "'bills'", no = "'0917'", days = 30) => `insert into public.outlet_expenses (outlet_id, exp_date, kind, amount, bill, bill_no, valid_days) values ('${SHOP}', ${D}, ${kind}, 999, 'internet', ${no}, ${days});`;
  const edit = (no = "'acc 9'", days = 28) => `select public.outlet_bill_edit((select id from public.outlet_expenses where bill = 'internet'), ${D}, 'PLDT', 1000, null, ${no}, ${days});`;
  assert.equal(last(ok, add(), edit(), "select bill_no || ' ' || valid_days || ' ' || amount from public.outlet_expenses where bill = 'internet';"), "ACC 9 28 1000.00");
  for (const bad of [add("'rent'"), add("'bills'", "null"), add("'bills'", "'1'", "null"), add("'bills'", "'1'", 0)]) assert.throws(() => last(ok, bad), /outlet_expenses_bill_check/, bad);
  assert.throws(() => last(ok, add(), edit("' '")), /internet number/);
  assert.throws(() => last(ok, add(), edit("'1'", 0)), /days paid/);
  assert.throws(() => last(ok, add(), `reset role; select set_config('request.jwt.claims', '{"sub":"${U.money}","role":"authenticated"}', true) \\g /dev/null\nset local role authenticated;`, edit()), /Only the Director/);
});

test("Internet connection and pay lock: no second payment of the internet or the rent before its date", { skip }, () => {
  const SHOP = "50000000-0000-4000-8000-0000000000c2", D = "(now() at time zone 'Asia/Manila')::date", M = `date_trunc('month', ${D})::date`;
  const raw = (sql) => `reset role; set local session_replication_role = replica; ${sql} set local session_replication_role = origin; set local role authenticated;`;
  const shop = (rent = 1000, day = 1) => raw(`insert into public.outlets (id, code, name, monthly_rent, rent_day) values ('${SHOP}', 'SHOP-C2', 'TEST', ${rent}, ${day});`);
  const last = (...sql) => as("boss", sql.join("\n")).split("\n").filter(Boolean).pop();
  const conn = (no = "acc 1", id = "null", place = `'${SHOP}'`) => `select public.net_connection_save(${place}, ${id}, '${no}', 'Smart Home Wifi');`;
  const pay = (day = D, no = "ACC 1") => `insert into public.outlet_expenses (outlet_id, exp_date, kind, amount, bill, bill_no, valid_days) values ('${SHOP}', ${day}, 'bills', 999, 'internet', '${no}', 30);`;
  const rent = (amount = 1000, day = D) => `insert into public.outlet_expenses (outlet_id, exp_date, kind, amount) values ('${SHOP}', ${day}, 'rent', ${amount});`;
  assert.equal(last(shop(), conn(), pay(), "select bill_name || ' ' || bill_no from public.outlet_expenses where bill = 'internet';"), "SMART HOME WIFI ACC 1");
  assert.throws(() => last(shop(), conn(), pay(), pay()), /internet is paid/);
  assert.throws(() => last(shop(), conn(), pay(), pay(D, "ANOTHER")), /internet is paid/); // another number does not open it
  assert.throws(() => last(shop(), pay(`${D} - 29`), pay()), /internet is paid/); // no connection saved yet
  assert.equal(last(shop(), conn(), pay(`${D} - 30`), pay(), "select count(*) from public.outlet_expenses where bill = 'internet';"), "2"); // on the day itself
  assert.throws(() => last(shop(), conn(), pay(`${D} + 1`)), /future/);
  // a corrected connection stays paid; a new one has its own bill
  const own = `(select id from public.net_connections where outlet_id = '${SHOP}' and ended_at is null)`;
  assert.throws(() => last(shop(), conn(), pay(), conn("ACC 2", own), pay(D, "ACC 2")), /internet is paid/);
  assert.equal(last(shop(), pay(), raw("update public.outlet_expenses set created_at = now() - interval '1 hour' where bill = 'internet';"), conn("ACC 2"), pay(D, "ACC 2"), "select count(*) from public.outlet_expenses where bill = 'internet';"), "2");
  assert.throws(() => last(shop(), conn(" ")), /Account No/);
  assert.throws(() => last(shop(), `reset role; select set_config('request.jwt.claims', '{"sub":"${U.money}","role":"authenticated"}', true) \\g /dev/null\nset local role authenticated;`, conn()), /Not allowed/);
  assert.throws(() => last(shop(), conn(), "delete from public.net_connections;"), /permission denied/);
  // the rent: the rest of a part payment is open, a paid month is not
  const rents = `select count(*) from public.outlet_expenses where outlet_id = '${SHOP}' and kind = 'rent';`;
  assert.equal(last(shop(), rent(400), rent(600), rents), "2");
  assert.throws(() => last(shop(), rent(400), rent(600), rent(1)), /Next rent/);
  assert.equal(last(shop(0), rent(), rent(), rents), "2"); // no rent is set for the store
  // the month before is paid: this month's rent opens on its date
  const before = raw(`insert into public.outlet_expenses (outlet_id, exp_date, kind, amount) values ('${SHOP}', ${M} - 3, 'rent', 1000);`);
  assert.equal(last(shop(), before, rent(), rents), "2");
  if (Number(last(`select extract(day from ${D})::int;`)) < 28) { assert.throws(() => last(shop(1000, 31), before, rent()), /Next rent/); assert.equal(last(shop(1000, 31), rent(), rents), "1"); }
  // the warning: 2 days before and on the day
  const warn = (ago) => last(shop(), conn(), raw(pay(`${D} - ${ago}`)), "reset role; select private.bill_warning();");
  assert.deepEqual([27, 28, 29, 30, 31].map(warn), ["0", "1", "0", "1", "0"]);
  // the office
  const office = `select public.office_expense_save(null, '{"category":"internet","paid_to":"PLDT","amount":"500","bill_no":"ACC 9","valid_days":"30","sure":true}'::jsonb || jsonb_build_object('date', ${D}));`;
  assert.equal(last(conn("ACC 9", "null", "null"), office, "select bill_name from public.office_expenses where bill_no = 'ACC 9';"), "SMART HOME WIFI");
  assert.throws(() => last(conn("ACC 9", "null", "null"), office, office), /internet is paid/);
  assert.match(last(office, raw("update public.office_expenses set status = 'cancelled';"), office), /OEX-/); // a cancelled bill does not lock
});

test("Office Ledger: the office writes and reads it, nothing is deleted, the Budget and the Analysis count it once", { skip }, () => {
  const SHOP = "50000000-0000-4000-8000-000000000001", E1 = "40000000-0000-4000-8000-0000000000b1", D = "(now() at time zone 'Asia/Manila')::date", OFFICE = "REGIONAL OFFICE MANILA";
  const setup = (place, more = "") => `reset role; create or replace function public.esign_ok() returns boolean language sql stable as 'select true'; set local session_replication_role = replica;
    delete from public.outlet_expenses; delete from public.cash_vouchers; delete from public.pay_vouchers;
    insert into public.cash_vouchers (csh_no, csh_date, paid_to, amount, method, status) values ('CSH-B1', ${D}, 'SECRET PERSON', 50, 'cash', 'paid');
    update public.profiles set modules = '{eooffice}' where id = '${U.money}';
    insert into public.employees (id, employee_no, first_name, last_name, status, profile_id, work_location) values ('${E1}', 'EOID-2026-0091', 'Mo', 'Ney', 'active', '${U.money}', '${place}'); ${more}
    set local session_replication_role = origin; set local role authenticated;`;
  const be = (who) => `reset role; select set_config('request.jwt.claims', '{"sub":"${U[who]}","role":"authenticated"}', true) \\g /dev/null\nset local role authenticated;`;
  const last = (...sql) => as("boss", sql.join("\n")).split("\n").filter(Boolean).pop();
  const exp = (o) => `'${JSON.stringify({ category: "supplies", paid_to: "Shop", amount: "200", ...o })}'::jsonb || jsonb_build_object('date', ${D})`;
  const add = (o = {}) => `select public.office_expense_save(null, ${exp(o)});`, fix = (o) => `select public.office_expense_save((select id from public.office_expenses order by exp_no limit 1), ${exp(o)});`;
  const cancel = "select public.office_expense_cancel((select id from public.office_expenses order by exp_no limit 1), 'wrong');", spent = "select l ->> 'spent' from jsonb_array_elements(public.budget_month() -> 'lines') l where l ->> 'line' = 'expenses';";
  const analysis = "select coalesce(public.business_numbers() -> 'months' -> 11 ->> 'expenses', '0');", ok = setup(OFFICE);
  assert.match(last(ok, add()), /"no": "OEX-\d{4}-0001"/);
  assert.equal(Number(last(ok, be("money"), add(), spent)), 200);
  assert.equal(Number(last(ok, be("money"), add(), be("boss"), spent)), 200);
  assert.equal(Number(last(ok, add(), analysis)), 200);
  // a cancelled expense stays in the book and is not counted
  assert.equal(Number(last(ok, add(), cancel, spent)), 0);
  assert.equal(Number(last(ok, add(), cancel, analysis)), 0);
  assert.equal(last(ok, add(), cancel, "select status from public.office_expenses;"), "cancelled");
  // the same money twice: asked first, and no name is told
  const twice = last(ok, add({ amount: "50" })); assert.match(twice, /Cash Voucher CSH-B1/); assert.doesNotMatch(twice, /SECRET/);
  assert.equal(last(ok, add({ amount: "50" }), "select count(*) from public.office_expenses;"), "0");
  assert.match(last(ok, add({ amount: "50", sure: true })), /OEX-/);
  assert.match(last(ok, add(), add()), /Office Ledger OEX-/);
  // a correction keeps what it was; an employee corrects only the own expense, on the same day
  assert.equal(last(ok, be("money"), add(), fix({ amount: "250.5" }), be("boss"), "select (previous ->> 'amount') || ' ' || (changes ->> 'amount') || ' ' || (select amount from public.office_expenses) from public.record_changes where target_table = 'office_expenses';"), "200.00 250.50 250.50");
  assert.throws(() => last(ok, add(), be("money"), fix({ amount: "1" })), /Only EMON HASAN/);
  assert.throws(() => last(ok, be("money"), add(), "reset role; update public.office_expenses set created_at = now() - interval '2 days'; set local role authenticated;", fix({ amount: "1" })), /Only EMON HASAN/);
  assert.throws(() => last(ok, add(), be("money"), cancel), /Not allowed/);
  // SQL 360: the internet number and the days paid; an older screen that does not send them keeps them; another type has none
  const net = { category: "internet", bill_no: "acc 88", valid_days: "30" }, bill = "select coalesce(bill_no, '-') || ' ' || coalesce(valid_days, 0) from public.office_expenses;";
  assert.equal(last(ok, add(net), bill), "ACC 88 30");
  assert.equal(last(ok, add(net), fix({ category: "internet" }), bill), "ACC 88 30");
  assert.equal(last(ok, add(net), fix({}), bill), "- 0");
  assert.equal(last(ok, add({ category: "internet" }), bill), "- 0");
  for (const d of ["0", "367", "x", ""]) assert.throws(() => last(ok, add({ ...net, valid_days: d })), /days paid/, d);
  for (const bad of [{ amount: "0" }, { amount: "-5" }, { amount: "abc" }, { category: "salaries" }, { paid_to: " " }, { method: "x" }]) assert.throws(() => last(ok, add(bad)), /Please/, JSON.stringify(bad));
  assert.throws(() => last(ok, `select public.office_expense_save(null, ${exp({})} || jsonb_build_object('date', ${D} + 1));`), /future/);
  // nobody writes past the two functions, EMON HASAN included
  for (const x of ["delete from public.office_expenses;", "update public.office_expenses set amount = 1;", "insert into public.office_expenses (exp_no, exp_date, category, paid_to, amount) values ('X', now(), 'other', 'X', 1);"]) assert.throws(() => last(ok, add(), x), /permission denied/);
  // a store employee, and an office employee without the access "11 Manila Office"
  const shop = setup("SHOP-1");
  assert.equal(last(shop, add(), be("money"), "select count(*) from public.office_expenses;"), "0");
  assert.equal(last(shop, be("money"), "select public.can_see_kind('office_expense');"), "f");
  assert.equal(last(ok, be("money"), "select public.can_see_kind('office_expense');"), "t");
  assert.throws(() => last(shop, be("money"), add()), /Not allowed/);
  assert.throws(() => last(setup(OFFICE, `update public.profiles set modules = '{customers}' where id = '${U.money}';`), be("money"), add()), /Not allowed/);
  // a receipt photo can be kept with it, and the Budget has the new line
  assert.match(last(ok, add(), `insert into public.attachments (owner_type, owner_id, kind, storage_path, file_name) select 'office_expense', id, 'receipt', 'office_expense/a/b.jpg', 'b' from public.office_expenses returning kind;`), /receipt/);
  assert.equal(Number(last(ok, `select public.budget_save(${D}, '{"expenses": 900}');`, "select l ->> 'budget' from jsonb_array_elements(public.budget_month() -> 'lines') l where l ->> 'line' = 'expenses';")), 900);
});

test("Salaries: each counts once, in the month of its payslip, also when it is paid in another month", { skip }, () => {
  const E1 = "40000000-0000-4000-8000-0000000000b2", M = "date_trunc('month', (now() at time zone 'Asia/Manila'))::date", id = (n) => `60000000-0000-4000-8000-00000000000${n}`;
  // [payslip month, pay date, amount, method]; the fifth is from before the salary payments: no payment of its own
  const slips = [[`(${M} - interval '1 month')::date`, M, 100, "CASH"], [`(${M} - interval '2 months')::date`, `(${M} - interval '2 months')::date + 9`, 20, "CASH"], [`(${M} - interval '1 month')::date`, `(${M} - interval '2 months')::date + 9`, 3, "CASH"], [M, M, 5000, "ID CARD FEE"]];
  const setup = `reset role; set local session_replication_role = replica; delete from public.salary_payments; delete from public.payslips;
    insert into public.employees (id, employee_no, first_name, last_name, status) values ('${E1}', 'EOID-2026-0092', 'Pay', 'Day', 'active');
    ${slips.map(([month, day, a, how], i) => `insert into public.payslips (id, payslip_no, employee_id, period_month, pay_date, basic_pay, issued_at) values ('${id(i)}', 'PS-T${i}', '${E1}', ${month}, ${month}, 9000, now());
      insert into public.salary_payments (payment_no, employee_id, payslip_id, amount, pay_date, method) values ('SP-T${i}', '${E1}', '${id(i)}', ${a}, ${day}, '${how}');`).join("\n")}
    insert into public.payslips (id, payslip_no, employee_id, period_month, pay_date, basic_pay) values ('${id(9)}', 'PS-T9', '${E1}', (${M} - interval '1 month')::date, ${M}, 7);
    set local session_replication_role = origin; set local role authenticated;`;
  const months = JSON.parse(as("boss", `${setup} select public.business_numbers() -> 'months'`).split("\n").filter(Boolean).pop()).map((m) => Number(m.salaries || 0));
  assert.deepEqual(months.slice(-4), [0, 20, 110, 0]);
  const spent = as("boss", `${setup} select l ->> 'spent' from jsonb_array_elements(public.budget_month((${M} - interval '1 month')::date) -> 'lines') l where l ->> 'line' = 'salaries'`).split("\n").filter(Boolean).pop();
  assert.equal(Number(spent), 110);
});

test("Reach customers: one group each, the answer takes the customer off the list, only for the Customers menu", { skip }, () => {
  const id = (n) => `20000000-0000-4000-8000-0000000001${n}`, D = "(now() at time zone 'Asia/Manila')::date";
  const people = [["11", "BOUGHT", 60, [5, 200]], ["12", "STOPPED", 400, [50, 100]], ["13", "NEVER", 20, []], ["14", "NEW", 2, []], ["15", "REGULAR", 90, [30]], ["16", "GONE", 900, [500]], ["17", "SHOPACC", 90, [60]]];
  const setup = `reset role; create or replace function public.esign_ok() returns boolean language sql stable as 'select true'; set local session_replication_role = replica; delete from public.customer_invoices; delete from public.customers;
    ${people.map(([n, name, made, inv]) => `insert into public.customers (id, first_name, last_name, account_no, application_no, public_id, status, application_date, created_at) values ('${id(n)}', '${name}', 'X', 'R-${n}', 'RA-${n}', 'RP-${n}', 'active', ${D}, now() - interval '${made} days');
      ${inv.map((d) => `insert into public.customer_invoices (invoice_no, customer_id, invoice_date, total_amount) values ('INV-R${n}-${d}', '${id(n)}', ${D} - ${d}, 100);`).join("")}`).join("")}
    insert into public.outlets (id, code, name, status, customer_id) values ('50000000-0000-4000-8000-000000000009', 'SHOP-9', 'SHOP', 'active', '${id("17")}');
    set local session_replication_role = origin; set local role authenticated; `;
  const last = (sql, who = "money") => JSON.parse(as(who, `${setup}${sql} select public.reach_list()`).split("\n").filter(Boolean).pop());
  const save = (n, a, note) => `select public.reach_save('${id(n)}', '${a}', ${note ? `'${note}'` : "null"});`, old = (d) => `reset role; update private.customer_reach set at = at - interval '${d} days'; set local role authenticated;`;
  const kinds = (d) => d.list.map((r) => `${r.first}:${r.kind}`).join(" ");
  assert.equal(kinds(last("")), "BOUGHT:bought STOPPED:stopped NEVER:never");
  const d = last(save("11", "happy") + save("12", "no_answer") + save("13", "problem", "wrong size"));
  assert.equal(kinds(d), "NEVER:problem"); assert.equal(d.list[0].note, "wrong size"); assert.deepEqual([d.reached, d.happy, d.asked], [3, 1, 2]);
  assert.equal(kinds(last(save("12", "no_answer") + old(3))), "BOUGHT:bought STOPPED:stopped NEVER:never", "no answer: again after 3 days");
  assert.equal(kinds(last(save("12", "not_interested") + old(100))), "BOUGHT:bought NEVER:never");
  assert.equal(kinds(last(save("11", "happy") + old(4))), "STOPPED:stopped NEVER:never", "asked once after an order");
  assert.equal(last(save("13", "problem", "wrong size") + save("13", "no_answer")).list[0].note, "wrong size", "a problem stays until it is solved");
  assert.equal(kinds(last(save("13", "problem", "wrong size") + save("13", "solved"))), "BOUGHT:bought STOPPED:stopped");
  assert.throws(() => last(save("12", "will_buy") + save("12", "will_buy")), /already contacted/);
  assert.throws(() => last(save("17", "will_buy")), /already contacted/);
  assert.throws(() => last(save("12", "happy")), /choose the answer/);
  assert.throws(() => last(save("11", "problem")), /what the problem is/);
  for (const who of ["shop", "waiting", null]) for (const x of ["select public.reach_list()", save("11", "happy")]) assert.throws(() => as(who, x), /Not allowed|permission denied/);
  assert.throws(() => as("boss", "select * from private.customer_reach"), /permission denied/);
});

test("Inventory: EMON HASAN only; factory, boxes and stores from the records, and how long each product lasts", { skip }, () => {
  const D = "(now() at time zone 'Asia/Manila')::date", SOLD = "30000000-0000-4000-8000-000000000009";
  const setup = `reset role; set local session_replication_role = replica; delete from public.box_stock; delete from public.box_sales;
    insert into public.box_stock (serial_no, product, batch, qty, ship_date, release_date, sold_date, price, added_at) values
      ('I-1', 'Shirt ', 'I1', 100, null, ${D} - 5, null, null, now()), ('I-2', 'SHIRT', 'I1', 100, ${D} - 5, null, null, null, now()), ('I-3', 'SHIRT', 'I1', 100, null, null, null, null, now()),
      ('I-4', 'SHIRT', 'I1', 100, null, ${D} - 50, null, null, now()), ('I-5', 'SHIRT', 'I1', 200, null, ${D} - 50, ${D} - 40, 90, now()), ('I-6', 'SHIRT', 'I1', 500, null, ${D} - 200, ${D} - 150, 90, now()),
      ('I-7', 'JACKET', 'I1', 80, null, null, null, null, now() - interval '100 days'), ('I-8', 'CAP', 'I1', 60, null, ${D} - 50, null, null, now()), ('I-9', 'SHIRT', 'I1', 70, null, ${D} - 9, null, null, now());
    update public.box_stock set release_date = ${D} - 90, arrival_date = ${D} - 90 where serial_no = 'I-7';
    insert into public.customer_orders (id, order_no, customer_id, status) values ('${SOLD}', 'PO-I-9', '${CUST}', 'completed');
    insert into public.customer_order_boxes (order_id, serial_no, pcs) values ('${SOLD}', 'I-4', 100), ('${SOLD}', 'I-8', 60), ('${ORD}', 'I-9', 70);
    insert into public.box_sales (serial_no, order_id, pcs, sold_at) values ('I-4', '${SOLD}', 100, now()), ('I-8', '${SOLD}', 60, now());
    set local session_replication_role = origin; set local role authenticated; `;
  const d = JSON.parse(as("boss", `${setup} select public.inventory_book()`).split("\n").filter(Boolean).pop()), of = (p) => d.products.find((x) => x.product === p);
  assert.deepEqual(d.boxes, { prepared: { boxes: 1, pcs: 100 }, shipped: { boxes: 1, pcs: 100 }, stock: { boxes: 2, pcs: 180 }, order: { boxes: 1, pcs: 70 } });
  const s = of("SHIRT"); // sold 100 on an order + 200 only in the sheet; the 500 were sold too long ago
  assert.deepEqual([s.pcs, s.boxes, s.coming, s.ordered, s.sold, s.lasts, s.mark], [100, 1, 200, 70, 300, 30, "ok"]);
  assert.equal(of("JACKET").mark, "slow"); assert.equal(of("CAP").mark, "out"); assert.equal(d.products[0].product, "CAP");
  assert.ok(d.factory.receive >= 0 && d.stores.stores >= 0);
  for (const who of ["money", "shop", "waiting", null]) assert.throws(() => as(who, "select public.inventory_book()"), /Not allowed|permission denied/);
});

test("Agreements: a running number for each year, never changed; the saved agreement stays as it is", { skip }, () => {
  const add = (n, at, who, role) => `('60000000-0000-4000-8000-00000000000${n}', 'LT-2026010100${n}-ABC${n}', '${U[who]}', '${who.toUpperCase()} NAME HERE', '${role}', 'PORTAL T${n}', repeat('a', 64), '${at}')`;
  const setup = `reset role; insert into public.legal_acceptances (id, ref_no, user_id, full_name, role, terms_version, terms_hash, accepted_at) values
    ${add(1, "2026-05-01", "money", "staff")}, ${add(2, "2026-12-31 15:59+00", "boss", "admin")}, ${add(3, "2026-12-31 16:01+00", "shop", "staff")}; `;
  const ids = "array(select ('60000000-0000-4000-8000-00000000000' || g)::uuid from generate_series(1, 3) g)";
  const last = (who, sql, role = "authenticated") => JSON.parse(as(who, `${setup} set local role ${role}; ${sql}`).split("\n").filter(Boolean).pop());
  const nos = (who) => Object.values(last(who, `select public.legal_no(${ids})`)).sort();
  assert.deepEqual(nos("money"), ["202600001"]);
  assert.deepEqual(nos("shop"), ["202700001"], "a new year in Manila starts at 1");
  assert.deepEqual([last("boss", "select public.legal_find('202600002')").no, last("money", "select public.legal_find('202600001')").name], ["202600002", "MONEY N. H."]);
  assert.deepEqual(last(null, "select public.legal_find('202600001')", "anon"), { found: false, scan: true }, "numbers in a row tell a visitor nothing");
  assert.equal(last(null, "select public.legal_verify('LT-20260101001-ABC1')", "anon").no, "202600001");
  assert.throws(() => as(null, "select public.legal_no('{}')"), /permission denied/);
  assert.throws(() => as("boss", "select * from private.legal_numbers"), /permission denied/);
  for (const x of ["update private.legal_numbers set n = 9", "delete from private.legal_numbers"]) assert.throws(() => as("boss", `${setup} ${x}`), /cannot be changed or deleted/);
});

test("USER AGREEMENT: one for every login, the server keeps the proof, the older agreements stay", { skip }, () => {
  const old = `('PORTAL 4.00 · T', 'LT-20261130001-OLD1')`, ses = "50000000-0000-4000-8000-0000000000aa";
  const setup = `reset role; update public.company_settings set legal_version = '5.00 · T', legal_paused = false where id = 1;
    insert into auth.users (id, email) values ('${U.money}', 'money@example.test') on conflict do nothing;
    insert into auth.sessions (id, user_id, created_at) values ('${ses}', '${U.money}', '2026-12-25 01:02+08');
    insert into public.legal_acceptances (user_id, full_name, role, terms_hash, accepted_at, terms_version, ref_no) select '${U.money}', 'MONEY STAFF', 'staff', repeat('a', 64), '2026-11-30'::timestamptz, * from (values ${old}) v;
    insert into public.employees (first_name, middle_name, last_name, status, profile_id, phone, address, date_hired, position, id_number, work_location, photo_path, monthly_salary)
      values ('Niña', 'De', 'Reyes', 'active', '${U.money}', '0917 000 1111', '12 TEST STREET', '2026-06-01', 'CASHIER', 'PASSPORT-SECRET-1', 'WAREHOUSE', 'employee/a/photo.jpg', 21000);
    insert into public.user_devices (id, user_id, device_id, name, status, trusted) values ('70000000-0000-4000-8000-000000000001', '${U.money}', 'test-device-000001', 'TEST PHONE', 'approved', true); set local role authenticated;`;
  const headers = JSON.stringify({ "x-client-info": "x eo-device/test-device-000001 eo-place/PH-Pasay", "cf-connecting-ip": "203.0.113.9" }), web = { session: ses, headers };
  const go = (who, sql, o = web) => as(who, `${setup} ${sql}`, o).split("\n").filter(Boolean).pop();
  const accept = (details, ver = "USER 5.00 · T", hash = "b".repeat(64)) => `(select to_jsonb(r) from public.accept_legal_terms('${ver}', '${hash}', 'PHONE', '${JSON.stringify(details)}', '{"status":"allowed","lat":14.5,"lng":121}', null) r)`;
  const good = { typed_name: " nina  de reyes ", read_to_end: true, screen: "390x844", phone: "0999 FAKE" };
  assert.equal(go("money", "select public.is_active()"), "f", "the older agreement does not open the new one");
  assert.equal(go("money", "reset role; update public.company_settings set legal_paused = true where id = 1; set local role authenticated; select public.is_active()"), "t", "SQL 334: nobody is asked while it is paused");
  assert.throws(() => go("money", `select ${accept({ ...good, typed_name: "ANA CRUZ" })}`), /not the same as your record: NIÑA DE REYES/);
  assert.throws(() => go("money", `select ${accept({ ...good, typed_name: "" })}`), /Type your full name/);
  assert.throws(() => go("money", `select ${accept({ typed_name: "NIÑA DE REYES" })}`), /to the end/);
  assert.throws(() => go("money", `select ${accept(good, "USER 9.00 · T")}`), /Close EMON OVERRUNS ONE and open it again/);
  assert.throws(() => go("money", `select ${accept(good, "PORTAL 5.00 · T")}`), /Close EMON OVERRUNS ONE and open it again/);
  assert.throws(() => go("money", `select ${accept(good, undefined, "x")}`), /text of the agreement is missing/);
  const open = "select public.legal_open() \\g /dev/null\n", r = JSON.parse(go("money", `${open} select ${accept(good)}`)), d = r.details;
  assert.equal(JSON.parse(go("money", "select public.legal_open()")).name, "NIÑA DE REYES");
  assert.deepEqual([r.full_name, r.ip_address, d.phone, d.address, d.date_hired, d.position, d.work_place, d.photo_path, d.typed_name, d.trusted, d.device_name, d.place],
    ["NIÑA DE REYES", "203.0.113.9", "0917 000 1111", "12 TEST STREET", "2026-06-01", "CASHIER", "WAREHOUSE", "employee/a/photo.jpg", "NINA DE REYES", true, "TEST PHONE", "PASAY, PH"]);
  assert.equal(new Date(d.signed_in_at).toISOString(), "2026-12-24T17:02:00.000Z"); assert.ok(d.opened_at); assert.match(d.employee_no, /^EO/);
  assert.doesNotMatch(JSON.stringify(r), /SECRET|21000|FAKE/, "no ID number, no salary, nothing the device made up");
  assert.equal(go("money", `${open} select ${accept(good)} \\g /dev/null\nselect public.is_active()`), "t");
  assert.equal(go("money", `select ${accept(good)} \\g /dev/null\nselect count(*) from public.legal_acceptances where terms_version = 'PORTAL 4.00 · T' and terms_hash = repeat('a', 64)`), "1");
  // the public check of the paper: no personal details
  const pub = go("money", `select set_config('t.ref', ${accept(good)} ->> 'ref_no', true) \\g /dev/null\nset local role anon; select public.legal_verify(current_setting('t.ref'))`);
  assert.equal(JSON.parse(pub).found, true); assert.doesNotMatch(pub, /0917|TEST STREET|EOID|WAREHOUSE|REYES/);
  assert.equal(JSON.parse(go("boss", "select public.legal_open()", { headers: "" })).name, "THE BOSS", "a login without an employee record agrees with its own name");
  assert.throws(() => as(null, "select public.legal_open()"), /permission denied/); assert.throws(() => as(null, "select public.device_paper()"), /permission denied/);
  assert.throws(() => go("money", "select * from private.legal_opens"), /permission denied/); assert.throws(() => go("money", `select private.person_card('${U.boss}')`), /permission denied/);
  // DEVICE REGISTRATION: the person, the agreement and the device; the own paper only (EMON HASAN: of everyone)
  assert.throws(() => go("money", "select public.device_paper()"), /not open yet/, "no paper before the agreement");
  const paper = JSON.parse(go("money", `select ${accept(good)} \\g /dev/null\nselect public.device_paper()`));
  assert.deepEqual([paper.person.full_name, paper.person.phone, paper.device.name, paper.device.trusted, paper.agreement.terms_version, paper.agreement.ip], ["NIÑA DE REYES", "0917 000 1111", "TEST PHONE", true, "USER 5.00 · T", "203.0.113.9"]);
  assert.equal(paper.person.photo_path, undefined);
  const other = `select public.device_paper('70000000-0000-4000-8000-000000000001')`, off = "reset role; update public.company_settings set legal_version = '' where id = 1; set local role authenticated;";
  assert.throws(() => go("shop", `${off} ${other}`, {}), /Device not found/);
  assert.equal(JSON.parse(go("boss", `${off} ${other}`, {})).person.address, "12 TEST STREET");
  // its number is given one time by the system, and nobody reads or changes the list
  assert.match(paper.device.no, /^20\d{2}00001$/);
  const no = "(public.device_paper('70000000-0000-4000-8000-000000000001') #>> '{device,no}')";
  assert.equal(go("boss", `${off} select ${no} = ${no}`, {}), "t");
  assert.throws(() => go("boss", "select * from private.device_reg_numbers"), /permission denied/);
  assert.throws(() => go("boss", `${off} ${other} \\g /dev/null\nreset role; update private.device_reg_numbers set n = 9`, {}), /cannot be changed/);
  // a person of a store: the address of that store
  const shop = "reset role; with o as (insert into public.outlets (code, name, address) values ('T-9', 'TEST SHOP', '5 STORE ROAD') returning id) insert into public.outlet_staff (outlet_id, employee_id) select o.id, e.id from o, public.employees e where e.profile_id = '" + U.money + "'; set local role authenticated;";
  assert.equal(JSON.parse(go("boss", `${off} ${shop} ${other}`, {})).person.work_address, "5 STORE ROAD");
});

test("SQL 331: a login opens only the menus on its list, and only the kinds of files that belong to them", { skip }, () => {
  const mods = (list, sql) => as("shop", `reset role; update public.profiles set modules = ${list} where id = '${U.shop}'; set local role authenticated; ${sql}`);
  const all = "select concat_ws(',', public.has_module('customers'), public.can_write('payments') or (public.has_module('payments') and not public.esign_ok()), public.can_write_store(), public.sees_money(), public.has_module('outlets'))";
  assert.equal(mods("null", all), "f,f,f,f,f"); assert.equal(mods("'{}'", all), "f,f,f,f,f");
  assert.equal(mods("'{outlets}'", all), "f,f,t,f,t"); assert.equal(mods("'{customers,payments,money}'", all), "t,t,f,t,f");
  assert.equal(as("boss", all), "t,t,t,t,t");
  // a new login without an employee record starts with no menu
  assert.equal(as(null, "reset role; insert into auth.users (id, email) values ('10000000-0000-4000-8000-0000000000aa', 'x@example.test'); select role || status || modules::text from public.profiles where id = '10000000-0000-4000-8000-0000000000aa'"), "viewerpending{}");
  const kinds = "select concat_ws(',', public.can_see_kind('insurance'), public.can_see_kind('something new'), public.can_see_kind(null), public.can_see_kind('chat'), public.can_see_kind('outlet'))";
  assert.equal(as("shop", kinds), "f,f,f,t,t"); assert.equal(mods("'{eooffice}'", kinds), "t,f,f,t,f"); assert.equal(as("boss", kinds), "t,t,t,t,t");
  // every folder the portal saves files in is on the list
  const js = readdirSync(new URL("../../public/", import.meta.url)).filter((f) => /^(app|modules\d*)\.js$/.test(f)).map((f) => readFileSync(new URL("../../public/" + f, import.meta.url), "utf8")).join("\n");
  const sql = readFileSync(new URL("331_access_rules.sql", SUPA), "utf8"), named = new Set([...sql.matchAll(/when '([a-z_]+)' then/g)].map((m) => m[1]));
  for (const [, k] of js.matchAll(/`([a-z_]+)\/\$\{[^`]*\}?[^`]*\.\$\{E?\.?extOf/g)) assert.ok(named.has(k), `files in ${k}/ have no rule`);
  // the balance of a customer
  const due = `select public.account_due('${CUST}') ->> 'balance_due'`;
  assert.equal(as("shop", due), ""); assert.equal(Number(as("money", due)), 5000);
  // the log of the Verify page and the old document tables
  const logs = "reset role; alter table public.verification_log alter column document_id drop not null; insert into public.verification_log (action) values ('verified'); set local role authenticated; select count(*) > 0 from public.verification_log";
  assert.equal(as("money", logs), "f"); assert.equal(as("boss", logs), "t");
});

test("SQL 331: the EOID and the password are checked together; nothing is told when one of them is wrong", { skip }, () => {
  const setup = `reset role; insert into auth.users (id, email, encrypted_password) values ('${U.money}', 'money@example.test', extensions.crypt('Right-Pass-1', extensions.gen_salt('bf', 4))) on conflict (id) do update set email = excluded.email, encrypted_password = excluded.encrypted_password;
    select set_config('eo.allow_change', 'on', true) \\g /dev/null
    update public.employees set profile_id = '${U.money}' where id = '${EMP}'; update public.profiles set modules = '{payments}' where id = '${U.money}'; set local role anon; `;
  const web = (n, dev = "try-device-0000001") => ({ headers: JSON.stringify({ "x-client-info": `x eo-device/${dev}`, "cf-connecting-ip": `203.0.113.${n}` }) });
  const check = (id, pw) => `select public.login_check('${id}', '${pw}', 'TEST PHONE')`, go = (sql, o = web(50)) => as(null, setup + sql, o);
  assert.deepEqual(JSON.parse(go(check("eoid-2026-0001", "Right-Pass-1"))), { ok: true, email: "money@example.test" });
  const bad = JSON.parse(go(check("EOID-2026-0001", "wrong"))), none = JSON.parse(go(check("EOID-2026-9999", "Right-Pass-1")));
  assert.deepEqual(bad, { ok: false, left: 2, blocked: false }); assert.deepEqual(none, bad, "an EOID that does not exist gets the same answer");
  for (const id of ["money@example.test", "MONEY", "", "EOID-2026-0001'' or ''1"]) assert.deepEqual(JSON.parse(go(check(id, "Right-Pass-1"))), { ok: false });
  // the third wrong password stops the device; the right one is then refused too
  const wrong = `${check("EOID-2026-0001", "wrong")} \\g /dev/null\n`;
  const after = JSON.parse(go(wrong.repeat(3) + check("EOID-2026-0001", "Right-Pass-1")));
  assert.equal(after.ok, false); assert.equal(after.blocked, true); assert.equal(after.email, undefined);
  // many places at once: the login waits, the person's own approved device goes on
  const many = `reset role; insert into public.login_log (user_id, person, event, suspicious, device_id, ip) select '${U.money}', 'X', 'wrong_password', true, 'bot-device-00000' || g, '198.51.100.' || g from generate_series(1, 10) g; `;
  const own = `insert into public.user_devices (user_id, device_id, status, name) values ('${U.money}', 'own-device-0000001', 'approved', 'OWN'); set local role anon; `;
  assert.equal(JSON.parse(go(many + own + check("EOID-2026-0001", "Right-Pass-1"))).blocked, true);
  assert.equal(JSON.parse(go(many + own + check("EOID-2026-0001", "Right-Pass-1"), web(51, "own-device-0000001"))).ok, true);
  // the wrong try is on the person's record, without the password
  const log = go(`${wrong}reset role; select event || ' ' || user_id || ' ' || (l::text ~ 'wrong[^_]') from public.login_log l order by at desc limit 1`);
  assert.equal(log, `wrong_password ${U.money} false`);
  assert.throws(() => as("money", check("EOID-2026-0001", "x")), /permission denied/);
  // the older way ends one day after the first sign-in with the new one
  const old = "select public.login_email('EOID-2026-0001')";
  assert.equal(go(old), "money@example.test");
  assert.equal(go(`reset role; insert into private.switches values ('login_check', now() - interval '2 days'); set local role anon; ${old}`), "");
  assert.equal(go(`${check("EOID-2026-0001", "Right-Pass-1")} \\g /dev/null\n${old}`), "money@example.test");
});

// SQL 337: the card type and the months make the bill and the valid date; the bill's amount cannot be changed
test("an ID card of each type and validity gets its own bill", { skip }, () => {
  const setup = `reset role; set local session_replication_role = replica; update public.employees set photo_path = 'x.jpg', signature_path = 's.png', position = 'SALES', middle_name = 'M', approval_status = 'approved' where id = '${EMP}';
    delete from public.employee_cards where employee_id = '${EMP}'; set local session_replication_role = origin;
    set local role authenticated;`;
  const issue = (args) => `select c.id as card, c.fee_cv_id as cv from public.issue_employee_card('${EMP}'${args}) c \\gset\n`;
  const bill = (type, months) => as("boss", `${setup} ${issue(`, ${months}, '${type}'`)}
    select v.amount || ' ' || v.status || ' ' || v.received_from || ' ' || (c.valid_until = ((now() at time zone 'Asia/Manila')::date + interval '${months} months')::date) || ' ' || jsonb_array_length(v.items)
      from public.employee_cards c join public.collection_vouchers v on v.id = c.fee_cv_id where c.id = :'card'`);
  const TYPE = { nfc: 200, pvc: 150, laminated: 50 }, VALID = { 3: 20, 6: 30, 12: 50, 24: 50 };
  for (const [t, a] of Object.entries(TYPE)) for (const [m, b] of Object.entries(VALID)) assert.equal(bill(t, m), `${a + b + 40}.00 unpaid BEN M REYES true 4`);
  // the portal before 3.99.806: no type, no bill
  assert.equal(as("boss", `${setup} ${issue("")} select c.card_type is null and c.fee_cv_id is null from public.employee_cards c where c.id = :'card'`), "t");
  assert.throws(() => as("boss", `${setup} ${issue(", 5, 'nfc'")}`), /Choose the card type/);
  assert.throws(() => as("money", `select public.issue_employee_card('${EMP}', 3, 'nfc')`), /Only the Director/);
  assert.equal(as("money", "select public.card_prices() is null"), "t");
  assert.throws(() => as("boss", `${setup} ${issue(", 3, 'pvc'")} reset role; update public.collection_vouchers set amount = 1 where id = :'cv'`), /ID card fee is PHP 210/);
  // cancelled before it is printed: the bill ends; a bill past its date opens again only for a card in use
  const end = `select public.end_employee_card(:'card', 'cancelled', '') \\g /dev/null\n`;
  assert.equal(as("boss", `${setup} ${issue(", 3, 'pvc'")} ${end} select pay_by < (now() at time zone 'Asia/Manila')::date from public.collection_vouchers where id = :'cv'`), "t");
  assert.throws(() => as("boss", `${setup} ${issue(", 3, 'pvc'")} ${end} select public.card_bill_extend(:'card')`), /paid or still open/);
  assert.equal(as("boss", `${setup} ${issue(", 3, 'pvc'")} reset role; update public.collection_vouchers set pay_by = pay_by - 60 where id = :'cv'; set local role authenticated;
    select public.card_bill_extend(:'card') = (now() at time zone 'Asia/Manila')::date + 30`), "t");
  // paid with the key of the printed bill
  assert.equal(as("boss", `${setup} ${issue(", 12, 'nfc'")} select public.cv_pay_key(:'cv') as k \\gset
    select r.status || ' ' || r.amount from public.cv_receive(:'cv', 290, 'cash', '', 'BOSS', null, :'k') r`), "paid 290.00");
});

// SQL 344: one application, 5 steps: each step waits for the one before it
const APP = `reset role; set local session_replication_role = replica; delete from public.employee_applications where employee_id = '${EMP}'; delete from public.employee_cards where employee_id = '${EMP}';
    update public.employees set photo_path = 'x.jpg', signature_path = 's.png', position = 'SALES', middle_name = 'M', approval_status = 'pending' where id = '${EMP}';
    insert into public.attachments (owner_type, owner_id, kind, storage_path, file_name) values ('employee', '${EMP}', 'valid_id', 'employee/x/id.jpg', 'UMID');
    set local session_replication_role = origin; set local role authenticated;`;
const START = `select public.application_start('${EMP}', 'pvc', 12) as app \\gset\n`;
const PAID = `reset role; update public.collection_vouchers set status = 'paid' where id = (select bill_id from public.employee_applications where id = :'app'); set local role authenticated;`;
const CALL = (fn) => `select public.${fn}(:'app') \\g /dev/null\n`;
const NOW = "select x ->> 'step' || ' ' || (x ->> 'status') from jsonb_array_elements(public.application_list(:'app')) x;";
test("the employee application goes through its 5 steps in order", { skip }, () => {
  assert.equal(as("boss", `${APP} ${START} ${NOW} ${PAID} ${NOW} ${CALL("application_verify")} ${NOW} ${CALL("application_generate")} ${NOW} ${CALL("application_proof_ok")} ${NOW}
    select card_id as card from public.employee_applications where id = :'app' \\gset
    select public.card_send_printing(:'card') \\g /dev/null
    ${NOW} select public.card_arrived(:'card') \\g /dev/null
    select public.card_received_office(:'card') \\g /dev/null
    ${NOW} select e.approval_status || ' ' || (c.application_no = a.application_no) || ' ' || (c.fee_cv_id = a.bill_id) || ' ' || c.valid_months || ' ' || v.amount || ' ' || (select count(*) from public.collection_vouchers x where x.employee_id = e.id)
      from public.employee_applications a join public.employees e on e.id = a.employee_id join public.employee_cards c on c.id = a.card_id join public.collection_vouchers v on v.id = a.bill_id where a.id = :'app'`),
  ["1 WAITING FOR PAYMENT", "2 READY TO VERIFY", "3 READY FOR PROOF", "3 PROOF TO APPROVE", "4 READY TO PRINT", "4 PRINTING", "5 READY TO RELEASE", "approved true true 12 240.00 1"].join("\n"));
  // no step before its turn
  assert.throws(() => as("boss", `${APP} ${START} ${CALL("application_verify")}`), /WAITING FOR PAYMENT/);
  assert.throws(() => as("boss", `${APP} ${START} ${PAID} ${CALL("application_generate")}`), /READY TO VERIFY/);
  assert.throws(() => as("boss", `${APP} ${START} ${PAID} ${CALL("application_verify")} ${CALL("application_generate")} select public.card_send_printing((select card_id from public.employee_applications where id = :'app'))`), /Approve the proof first/);
  for (const [col, say] of [["photo_path", "PHOTO NEEDED"], ["signature_path", "SIGNATURE NEEDED"]]) {
    assert.equal(as("boss", `${APP} ${START} ${PAID} reset role; set local session_replication_role = replica; update public.employees set ${col} = null where id = '${EMP}'; set local role authenticated; ${NOW}`), `2 ${say}`);
  }
  assert.equal(as("boss", `${APP} ${START} ${PAID} reset role; set local session_replication_role = replica; delete from public.attachments where owner_id = '${EMP}'; set local role authenticated; ${NOW}`), "2 ID NEEDED");
  // a new name before the printing: the proof is approved again
  assert.equal(as("boss", `${APP} ${START} ${PAID} ${CALL("application_verify")} ${CALL("application_generate")} ${CALL("application_proof_ok")} select public.director_edit_employee('${EMP}', '{"first_name":"Benny"}') \\g /dev/null\n ${NOW}`), "3 PROOF TO APPROVE");
});
test("an employee has one open application, one bill, and staff see none of it", { skip }, () => {
  // the same choice twice: the same bill; another choice: the first bill ends
  assert.equal(as("boss", `${APP} ${START} ${START} select public.application_start('${EMP}', 'nfc', 24) = :'app';
    select string_agg(amount || ' ' || (pay_by >= (now() at time zone 'Asia/Manila')::date), ', ' order by amount) from public.collection_vouchers where employee_id = '${EMP}'`), "t\n240.00 false, 290.00 true");
  assert.throws(() => as("boss", `${APP} ${START} ${PAID} select public.application_start('${EMP}', 'nfc', 24)`), /already paid/);
  assert.throws(() => as("boss", `${APP} ${START} reset role; insert into public.card_reissue_requests (ref_no, employee_id, reason, kind) values ('EOE-T-2', '${EMP}', 'LOST', 'reissue')`), /already open/);
  assert.throws(() => as("boss", `${APP} ${START} reset role; update public.collection_vouchers set amount = 1 where id = (select bill_id from public.employee_applications where id = :'app')`), /ID card fee is PHP 240/);
  assert.equal(as("boss", `${APP} ${START} ${CALL("application_cancel")} ${NOW} select pay_by < (now() at time zone 'Asia/Manila')::date from public.collection_vouchers where employee_id = '${EMP}'`), "1 CANCELLED\nt");
  // a new employee gets the application by itself
  assert.equal(as("boss", "insert into public.employees (first_name, last_name, position, approval_status) values ('NEW', 'PERSON', 'SALES', 'pending') returning id as e \\gset\n select x ->> 'step' || ' ' || (x ->> 'status') || ' ' || (x ->> 'kind') from jsonb_array_elements(public.application_list(null, :'e')) x"), "1 CHOOSE THE CARD new");
  assert.throws(() => as("money", "select public.application_list()"), /Only the Director/);
  for (const f of [`application_start('${EMP}', 'pvc', 12)`, `application_verify('${EMP}')`, `application_generate('${EMP}')`, `application_proof_ok('${EMP}')`, `application_cancel('${EMP}')`]) {
    assert.throws(() => as("money", `select public.${f}`), /Only the Director/); assert.throws(() => as(null, `select public.${f}`), /permission denied/);
  }
  assert.equal(as("money", "select count(*) from public.employee_applications"), "0");
});
test("a renewal keeps the old card working until the new one is made", { skip }, () => {
  const old = `reset role; set local session_replication_role = replica; insert into public.employee_cards (employee_id, card_no, valid_until, status, stage, application_no, activated_at) values ('${EMP}', 'EOID-2025-9001', (now() at time zone 'Asia/Manila')::date + 10, 'active', 'active', '2025EOE01001', now());
    insert into public.employee_applications (application_no, employee_id, card_id, old_card) select application_no, employee_id, id, true from public.employee_cards where card_no = 'EOID-2025-9001'; set local session_replication_role = origin;
    insert into public.card_reissue_requests (ref_no, employee_id, reason, kind, status, decided_at) values ('2026EOE99001', '${EMP}', 'RENEWAL', 'renewal', 'approved', now()); set local role authenticated;`;
  const state = "select status from public.employee_cards where card_no = 'EOID-2025-9001';";
  assert.equal(as("boss", `${APP} ${old} ${START} ${PAID} ${CALL("application_verify")} ${state} ${CALL("application_generate")} ${state}
    select a.kind || ' ' || a.application_no || ' ' || q.status from public.employee_applications a join public.card_reissue_requests q on q.id = a.request_id where a.id = :'app'`), "active\nreplaced\nrenewal 2026EOE99001 done");
  assert.throws(() => as("boss", `${APP} ${old.replace(/insert into public.card_reissue_requests.*?;/, "")} ${START}`), /still in use/);
});

// SQL 345: the chip is compared with the card, the SIGNATURE ID is the employee's own
const CARD345 = `reset role; set local session_replication_role = replica; delete from public.employee_cards where employee_id = '${EMP}'; delete from private.esign_keys where employee_id = '${EMP}';
  insert into public.employee_cards (employee_id, card_no, valid_until, status, stage) values ('${EMP}', 'EOID-2026-9345', (now() at time zone 'Asia/Manila')::date + 90, 'active', 'collected') returning id as card \\gset
  insert into private.employee_card_keys (card_id, secret) values (:'card', repeat('ab', 20)) on conflict (card_id) do update set secret = excluded.secret; set local session_replication_role = origin; set local role authenticated;`;
test("the NFC chip of a card matches, or is revoked", { skip }, () => {
  const state = "select coalesce(nullif(public.card_chip_state(:'card') ->> 'state', ''), 'none');", check = (code, chip = '04:a1:b2:c3:d4:e5:f6') => `select public.card_chip_check(:'card', ${code}, '${chip}', true) ->> 'state';`, GOOD = "'EMONID|EOID-2026-9345|' || upper(repeat('ab', 20))";
  assert.equal(as("boss", `${CARD345} ${state} ${check(GOOD)} ${state} ${check("''")} ${check(GOOD)} ${check("'EMONID|EOID-2026-9346|' || upper(repeat('ab', 20))")} ${check(GOOD)}
    reset role; update private.employee_card_keys set secret = repeat('cd', 20) where card_id = :'card'; set local role authenticated; ${state}`), "none\nok\nok\nrevoked\nok\nrevoked\nok\nrevoked");
  for (const f of [`card_chip_state('${EMP}')`, `card_chip_check('${EMP}', '', '')`, `card_sign_id('${EMP}')`]) assert.throws(() => as("money", `select public.${f}`), /Only the Director/);
});
test("the SIGNATURE ID on the card is the employee's own and stays at the activation", { skip }, () => {
  assert.equal(as("boss", `${CARD345} select public.card_sign_id(:'card') as sn \\gset
    select :'sn' ~ '^EOES-[0-9]{4}-[0-9A-F]{4}-[0-9A-F]{4}$', public.card_sign_id(:'card') = :'sn';
    reset role; update public.employee_cards set stage = 'active', activated_at = now() where id = :'card';
    select count(*) || ' ' || bool_and(serial = :'sn') from private.esign_keys where employee_id = '${EMP}' and status = 'active';
    update public.employee_cards set status = 'blocked' where id = :'card'; update public.employee_cards set status = 'active' where id = :'card';
    select count(*) || ' ' || bool_and(serial = :'sn') from private.esign_keys where employee_id = '${EMP}' and status = 'active';`), "t|t\n1 true\n1 true");
});
test("every use of an NFC chip is recorded with the IP address", { skip }, () => {
  const use = (code) => `select public.card_nfc_used(${code}, 'phone', '04A1B2C3D4E5F6') \\g /dev/null\n`;
  assert.equal(as("boss", `${CARD345} reset role; select coalesce(max(id), 0) as was from public.login_log \\gset
    select set_config('request.headers', '{"cf-connecting-ip":"203.0.113.7"}', true) \\g /dev/null
    select set_config('request.jwt.claims', '{"role":"anon"}', true), set_config('request.jwt.claim.sub', '', true) \\g /dev/null
    set local role anon; ${use("'EMONID|EOID-2026-9345|' || upper(repeat('ab', 20))")} ${use("'EMONID|EOID-2026-9345|' || upper(repeat('cd', 20))")} ${use("'hello'")} reset role;
    select event || ' ' || suspicious || ' ' || ip || ' ' || note || ' ' || device_name from public.login_log where id > :was order by id;`),
  "nfc_used false 203.0.113.7 EOID-2026-9345 PHONE\nnfc_unknown true 203.0.113.7 EOID-2026-9345 · WRONG CODE PHONE");
});
test("the code of a card in another chip is a copy", { skip }, () => {
  const GOOD = "'EMONID|EOID-2026-9345|' || upper(repeat('ab', 20))", A = "04A1B2C3D4E5F6", B = "04FFFFFFFFFFFF";
  const check = (chip, fresh) => `select public.card_chip_check(:'card', ${GOOD}, '${chip}', ${fresh}) ->> 'state';`;
  const use = (chip) => `select coalesce(nullif(public.card_nfc_used(${GOOD}, 'phone', '${chip}'), ''), 'fine');`;
  const anon = `select set_config('request.jwt.claims', '{"role":"anon"}', true), set_config('request.jwt.claim.sub', '', true) \\g /dev/null
    set local role anon;`;
  // written, the same chip again, a copy at the Director's check; at the sign in: the chip, a copy, a phone (4 bytes), no number (iPhone)
  assert.equal(as("boss", `${CARD345} ${check(A, true)} ${check(A, false)} ${check(B, false)} ${check(A, false)} ${anon} ${use("04:a1:b2:c3:d4:e5:f6")} ${use(B)} ${use("08112233")} ${use("")}
    reset role; select count(*) from public.login_log where event = 'nfc_copy' and note like 'EOID-2026-9345%'; select count(*) from public.notifications where title = 'LOGIN BLOCKED: COPIED NFC CARD';`),
  "ok\nok\nrevoked\nok\nfine\ncopy\ncopy\nfine\n2\n2");
  assert.throws(() => as("boss", `${CARD345} ${check("08112233", true)}`), /can be copied/);
  assert.throws(() => as("boss", `${CARD345} ${check("", true)}`), /Update the app/);
});
test("a USB card reader fills in the EOID, and nothing more", { skip }, () => {
  const save = (chip) => `reset role; insert into private.employee_card_chips (card_id, key_hash, chip_id, matched_at) values (:'card', 'x', '${chip}', now()) on conflict (card_id) do update set chip_id = excluded.chip_id, revoked_at = null;`;
  const anon = `select set_config('request.jwt.claims', '{"role":"anon"}', true), set_config('request.jwt.claim.sub', '', true) \\g /dev/null
    set local role anon;`;
  const tap = (n) => `select r ->> 'state' || coalesce(' ' || (r ->> 'card_no'), '') from public.card_by_reader('${n}', 'pc') r;`;
  // 2124547208 = 7EA20488 (his reader), 2282005118 = 8804A27E (the other way around); another card, a short number, a text, too big
  assert.equal(as("boss", `${CARD345} ${save("04A27E11223344")} ${anon} ${["2124547208", "2282005118", "2124547209", "12345678", "hello", "9999999999"].map(tap).join(" ")}
    reset role; update public.employee_cards set status = 'blocked' where id = :'card'; ${anon} ${tap("2124547208")}`),
  "ok EOID-2026-9345\nok EOID-2026-9345\nunknown\nunknown\nunknown\nunknown\nunknown");
  assert.equal(as("boss", `${CARD345} ${save("04A27E11223344")} reset role; select coalesce(max(id), 0) as was from public.login_log \\gset
    ${anon} ${tap("2124547208")} reset role; select event || ' ' || note || ' ' || device_name from public.login_log where id > :was;`), "ok EOID-2026-9345\nnfc_used EOID-2026-9345 · USB READER PC");
});
test("the scan of the Director's own NFC card authorizes one time, and only approvals", { skip }, () => {
  const S = "50000000-0000-4000-8000-000000000001", A = "04A1B2C3D4E5F6", o = { session: S, headers: JSON.stringify({ "x-client-info": "supabase-js-web/2 eo-device/boss-device-0123456789" }) };
  const GOOD = "'EMONID|EOID-2026-9345|' || upper(repeat('ab', 20))", ok = (f) => `select coalesce(${f} ->> 'why', 'ok');`, scan = (chip = A, code = GOOD) => ok(`public.card_authorize(${code}, '${chip}', 'phone')`);
  const mine = (who, stage = "active") => `${CARD345} reset role; set local session_replication_role = replica; update public.employees set profile_id = '${U[who]}' where id = '${EMP}'; update public.employee_cards set stage = '${stage}' where id = :'card'; update private.employee_card_keys set secret = upper(secret) where card_id = :'card'; set local session_replication_role = origin;
    insert into private.employee_card_chips (card_id, key_hash, chip_id, matched_at) values (:'card', private.card_key_hash(:'card'), '${A}', now()); set local role authenticated;`;
  const approve = ok("public.director_authorize('', '')"), NO = /^Fingerprint not confirmed/;
  let r = as("boss", `${mine("boss")} ${approve} ${scan()} ${ok("public.vault_open('')")} ${approve} ${approve} ${scan()} reset role; update private.card_passes set until = now() - interval '1 second'; set local role authenticated; ${approve}
    reset role; select event || ' ' || note from public.login_log where event = 'nfc_authorized' order by id desc limit 1;`, o).split("\n");
  assert.match(r[0], NO); assert.equal(r[1], "ok"); assert.match(r[2], NO, "Settings asks for the password"); assert.equal(r[3], "ok"); assert.match(r[4], NO, "one scan, one time");
  assert.equal(r[5], "ok"); assert.match(r[6], NO, "too late"); assert.equal(r[7], "nfc_authorized EOID-2026-9345");
  r = as("boss", `${mine("boss")} ${scan("04FFFFFFFFFFFF")} ${scan("")} ${scan(A, "'EMONID|EOID-2026-9345|' || upper(repeat('cd', 20))")} ${approve}`, o).split("\n");
  assert.deepEqual(r.slice(0, 3), ["COPIED CARD. It cannot authorize.", "This phone did not read the number of the chip. Update the app, then try again.", "This ID card is not valid."]); assert.match(r[3], NO);
  assert.equal(as("boss", `${mine("boss", "collected")} ${scan()}`, o), "This ID card is not active yet.");
  assert.equal(as("boss", `${mine("money")} ${scan()}`, o), "Only a Director's ID card can authorize.");
  // a staff login: the Director's card authorizes there, the scan of another sign in does not count
  const staff = { session: S, ...from("good") };
  r = as("money", `${mine("boss")} ${ok(`public.director_authorize(${GOOD}, '')`)} ${scan()} ${ok(`public.director_authorize(${GOOD}, '')`)}`, staff).split("\n");
  assert.match(r[0], NO); assert.deepEqual(r.slice(1), ["ok", "ok"]);
  assert.throws(() => as("boss", `${mine("boss")} ${scan()}`, { ...o, session: "" }), /Sign in first/);
  assert.throws(() => as(null, `select public.card_authorize('', '')`), /permission denied/);
});
test("a chip belongs to one ID card for good", { skip }, () => {
  const A = "04A1B2C3D4E5F6", B = "04FFFFFFFFFFFF", code = (no, k) => `'EMONID|${no}|' || upper(repeat('${k}', 20))`;
  const check = (card, no, k, chip) => `select public.card_chip_check(:'${card}', ${code(no, k)}, '${chip}', true) ->> 'state';`;
  const free = (card, chip) => `select coalesce(nullif(public.card_chip_free(:'${card}', '${chip}'), ''), 'free');`;
  // the first card has chip A; then it ends and the employee gets a second card
  const two = (note) => `${CARD345} ${free("card", A)} ${check("card", "EOID-2026-9345", "ab", A)} reset role; set local session_replication_role = replica;
    update public.employee_cards set status = 'replaced', ended_note = ${note} where id = :'card';
    insert into public.employee_cards (employee_id, card_no, valid_until, status, stage) values ('${EMP}', 'EOID-2026-9346', (now() at time zone 'Asia/Manila')::date + 90, 'active', 'collected') returning id as next \\gset
    insert into private.employee_card_keys (card_id, secret) values (:'next', repeat('cd', 20)) on conflict (card_id) do update set secret = excluded.secret; set local session_replication_role = origin; set local role authenticated;`;
  assert.equal(as("boss", `${two("null")} ${free("next", A)} ${free("next", B)} ${check("next", "EOID-2026-9346", "cd", B)} ${free("next", B)} ${free("next", "04111111111111")}`),
    ["free", "ok", "LOCKED. This chip belongs to card EOID-2026-9345. Use a new card.", "free", "ok", "free", "LOCKED. Card EOID-2026-9346 has its own chip already. Lost or damaged: make a new application."].join("\n"));
  assert.throws(() => as("boss", `${two("null")} ${check("next", "EOID-2026-9346", "cd", A)}`), /belongs to card EOID-2026-9345/);
  assert.throws(() => as("boss", `${CARD345} ${check("card", "EOID-2026-9345", "ab", A)} ${check("card", "EOID-2026-9345", "ab", B)}`), /has its own chip already/);
  assert.throws(() => as("boss", `${CARD345} ${check("card", "EOID-2026-9345", "ab", A)} reset role; update private.employee_card_chips set chip_id = null where card_id = :'card'`), /locked for good/);
  // undone before the printing: nobody had that card, its chip is free
  assert.equal(as("boss", `${two("'MADE BY MISTAKE · UNDONE'")} ${free("next", A)} ${check("next", "EOID-2026-9346", "cd", A)}`), "free\nok\nfree\nok");
  assert.throws(() => as("money", `select public.card_chip_free('${EMP}', '${A}')`), /Only the Director/);
});
test("the Director's own card on the USB reader shows the amounts, and opens nothing else", { skip }, () => {
  const o = { session: "50000000-0000-4000-8000-000000000001", headers: JSON.stringify({ "x-client-info": "supabase-js-web/2 eo-device/boss-device-0123456789" }) };
  const mine = (chip = "04A27E11223344") => `${CARD345} reset role; set local session_replication_role = replica; update public.employees set profile_id = '${U.boss}' where id = '${EMP}'; update public.employee_cards set stage = 'active' where id = :'card'; set local session_replication_role = origin;
    ${chip ? `insert into private.employee_card_chips (card_id, key_hash, chip_id, matched_at) values (:'card', 'x', '${chip}', now());` : ""} set local role authenticated;`;
  const tap = (n) => `select coalesce(public.card_show_amounts('${n}', 'pc') ->> 'why', 'ok');`, NOT = "This is not your ID card.";
  assert.equal(as("boss", `${mine()} ${tap("2124547208")} ${tap("2124547209")} reset role; select (select count(*) from private.work_keys) || ' ' || (select count(*) from private.card_passes);`, o), `ok\n${NOT}\n0 0`);
  assert.equal(as("boss", `${mine()} ${Array(5).fill(tap("123")).join(" ")} ${tap("2124547208")}`, o), [...Array(5).fill(NOT), "Too many wrong cards. Type your password."].join("\n"));
  assert.match(as("boss", `${mine("")} ${tap("2124547208")}`, o), /not saved yet/);
  assert.throws(() => as("money", `select public.card_show_amounts('2124547208')`), /Only the Director/);
  assert.throws(() => as(null, `select public.card_show_amounts('2124547208')`), /permission denied/);
});
test("an employee verifies the own NFC card, and changes nothing on it", { skip }, () => {
  const A = "04A1B2C3D4E5F6", GOOD = "'EMONID|EOID-2026-9345|' || upper(repeat('ab', 20))", staff = from("good");
  const mine = (chip = A) => `${CARD345} reset role; set local session_replication_role = replica; update public.employees set profile_id = null where profile_id = '${U.money}'; update public.employees set profile_id = '${U.money}' where id = '${EMP}';
    ${chip ? `insert into private.employee_card_chips (card_id, key_hash, chip_id, matched_at) values (:'card', private.card_key_hash(:'card'), '${chip}', now());` : ""} set local session_replication_role = origin; set local role authenticated;`;
  const see = "select coalesce((select (x ->> 'state') || ' ' || (x ->> 'verified_at' is not null) from public.my_card_chip() x), 'nothing');";
  const scan = (chip = A, code = GOOD) => `select coalesce(public.my_card_verify(${code}, '${chip}', 'phone') ->> 'why', 'ok');`;
  assert.equal(as("money", `${mine("")} ${see} ${scan()}`, staff), "nothing\nYour ID card has no NFC chip yet.");
  // a copy, another code, no number: refused, the card stays as it is; then the card itself
  assert.equal(as("money", `${mine()} reset role; select coalesce(max(id), 0) as was from public.login_log \\gset
    set local role authenticated; ${see} ${scan("04FFFFFFFFFFFF")} ${scan(A, "'EMONID|EOID-2026-9346|' || upper(repeat('cd', 20))")} ${scan("")} ${see} ${scan("04:a1:b2:c3:d4:e5:f6")} ${see}
    reset role; select event || ' ' || suspicious from public.login_log where id > :was order by id;`, staff),
  ["ok false", "COPIED CARD. This is not the chip of your ID card.", "This is not your ID card.", "This phone did not read the number of the chip. Update the app, then try again.", "ok false", "ok", "ok true", "nfc_copy true", "nfc_unknown true", "nfc_match false"].join("\n"));
  assert.match(as("money", `${mine()} reset role; update private.employee_card_chips set revoked_at = now(); set local role authenticated; ${scan()} ${see}`, staff), /^NFC REVOKED\..*\nrevoked false$/);
  for (const f of ["my_card_chip()", "my_card_verify('', '')"]) assert.throws(() => as(null, `select public.${f}`), /permission denied/);
});
// SQL 355: every writing has its own code, the one before is useless, the ID card and its QR code stay
test("a new NFC on the same ID card stops the old one everywhere", { skip }, () => {
  const A = "04A1B2C3D4E5F6", B = "04FFFFFFFFFFFF", QR = "'EMONID|EOID-2026-9345|' || upper(repeat('ab', 20))", o = { session: "50000000-0000-4000-8000-000000000001", headers: JSON.stringify({ "x-client-info": "supabase-js-web/2 eo-device/boss-device-0123456789" }) };
  const mine = `${CARD345} reset role; set local session_replication_role = replica; update public.employees set profile_id = null where profile_id = '${U.boss}'; update public.employees set profile_id = '${U.boss}' where id = '${EMP}'; update public.employee_cards set stage = 'active' where id = :'card';
    update private.employee_card_keys set secret = upper(secret) where card_id = :'card'; set local session_replication_role = origin; set local role authenticated;`;
  const legacy = `${mine} select public.card_chip_check(:'card', ${QR}, '${A}', true) \\g /dev/null\n`; // written before 355: the chip holds the code of the QR
  const ask = (v, chip, code = "''", qr = "''") => `select r ->> 'code' as ${v}, coalesce(r ->> 'why', case when (r ->> 'qr')::boolean then 'qr' else 'write' end) as said from public.card_nfc_new(:'card', '${chip}', ${code}, ${qr}) r \\gset\n select :'said';`;
  const check = (code, chip) => `select concat_ws(' ', r ->> 'state', r ->> 'read', case when (r ->> 'unfinished')::boolean then 'unfinished' end, r ->> 'old') from public.card_chip_check(:'card', ${code}, '${chip}') r;`;
  const auth = (code, chip) => `select coalesce(r ->> 'why', 'ok ' || (r ->> 'code' = ${QR})) from public.card_authorize(${code}, '${chip}', 'phone') r;`;
  const verify = (code, chip) => `select coalesce(public.my_card_verify(${code}, '${chip}', 'phone') ->> 'why', 'ok');`;
  const show = "select coalesce(public.card_show_amounts('2124547208', 'pc') ->> 'why', 'ok');";
  const anon = `select set_config('request.jwt.claims', '{"role":"anon"}', true), set_config('request.jwt.claim.sub', '', true) \\g /dev/null
    set local role anon;`;
  const open = (code, chip) => `select concat_ws(' ', r ->> 'state', r ->> 'code' = ${QR}) from public.card_nfc_open(${code}, 'phone', '${chip}') r;`;
  const OLD = "OLD NFC. It does not work any more.";
  // the same chip is written again: until it is read back the old one works, then only the new one
  assert.equal(as("boss", `${legacy} ${ask("n1", A, QR)} ${check(QR, A)} ${ask("n1", A, QR)} ${auth(QR, A)} ${check(":'n1'", A)} ${auth(QR, A)} ${auth(":'n1'", A)} ${verify(QR, A)} ${verify(":'n1'", A)} ${check(QR, A)} ${check(":'n1'", A)}
    ${anon} ${open(QR, A)} ${open(QR, "")} ${open(":'n1'", A)} ${open(":'n1'", "")} ${open(":'n1'", B)} select public.card_nfc_used(${QR}, 'phone', '${A}'); select public.card_state(${QR}) ->> 'state' <> 'invalid'; select public.card_state(:'n1') ->> 'state';`, o),
  ["write", "ok 0", "write", "ok true", "ok 1", OLD, "ok true", OLD, "ok", "ok old 1", "ok 1", "old", "old", "ok t", "ok t", "copy", "copy", "t", "invalid"].join("\n"));
  // again, on a new blank chip: the QR code of the printed card first; the chip and the code before are both useless
  assert.equal(as("boss", `${legacy} ${ask("n1", A, QR)} ${check(":'n1'", A)} ${ask("x", B)} ${ask("x", B, "''", "'EMONID|EOID-2026-9346|' || upper(repeat('ab', 20))")} ${ask("n2", B, "''", QR)} ${auth(":'n2'", B)} ${check(":'n1'", A)} ${check(":'n2'", B)}
    ${auth(":'n1'", A)} ${auth(":'n2'", B)} ${check("''", A)} ${check(":'n2'", A)} ${check(":'n2'", B)} select (public.card_chip_state(:'card') ->> 'state') || ' ' || (select chip ->> 'own' from public.nfc_cards() where card_no = 'EOID-2026-9345');
    ${anon} ${open(":'n1'", "")} ${open(QR, "")} ${open(":'n2'", "")}`, o),
  ["write", "ok 1", "qr", "This is not the QR code of card EOID-2026-9345. Nothing was changed.", "write", "The new NFC is not finished. Open the ID card page and press Check Card.", "ok unfinished 1", "ok 2", OLD, "ok true", "ok old 2", "ok old 2", "ok 2", "ok true", "old", "old", "ok t"].join("\n"));
  // the USB reader takes the chip in use only
  assert.equal(as("boss", `${mine} select public.card_chip_check(:'card', ${QR}, '04A27E11223344', true) \\g /dev/null\n ${show} ${ask("n1", B, "''", QR)} ${check(":'n1'", B)} ${show}`, o), "ok\nwrite\nok 1\nThis is not your ID card.");
  // the code is not kept, and nobody else writes or sees the list
  assert.equal(as("boss", `${legacy} ${ask("n1", A, QR)} reset role; select count(*) from private.employee_card_chips_new n where n.key_hash = private.nfc_hash(split_part(:'n1', '|', 3));`, o), "write\n1");
  for (const f of [`card_nfc_new('${EMP}', '${A}')`, "nfc_cards()"]) { assert.throws(() => as("money", `select public.${f}`), /Only the Director/); assert.throws(() => as(null, `select public.${f}`), /permission denied/); }
});
// SQL 357: Revoke stops the NFC without a new one; then it is written again
test("a revoked NFC is useless at once, the ID card stays, and it can be written again", { skip }, () => {
  const A = "04A1B2C3D4E5F6", QR = "'EMONID|EOID-2026-9345|' || upper(repeat('ab', 20))", o = { session: "50000000-0000-4000-8000-000000000001", headers: JSON.stringify({ "x-client-info": "supabase-js-web/2 eo-device/boss-device-0123456789" }) };
  const mine = `${CARD345} reset role; set local session_replication_role = replica; update public.employees set profile_id = null where profile_id = '${U.boss}'; update public.employees set profile_id = '${U.boss}' where id = '${EMP}'; update public.employee_cards set stage = 'active' where id = :'card';
    update private.employee_card_keys set secret = upper(secret) where card_id = :'card'; set local session_replication_role = origin; set local role authenticated; select public.card_chip_check(:'card', ${QR}, '${A}', true) \\g /dev/null
`;
  const write = (v) => `select public.card_nfc_new(:'card', '${A}') ->> 'code' as ${v} \\gset\n select public.card_chip_check(:'card', :'${v}', '${A}') ->> 'state';`, off = "select public.card_nfc_revoke(:'card') ->> 'state';";
  const auth = (code) => `select coalesce(public.card_authorize(${code}, '${A}') ->> 'why', 'ok');`, open = (code) => `select public.card_nfc_open(${code}, 'phone', '${A}') ->> 'state';`, OLD = "OLD NFC. It does not work any more.";
  const anon = "select set_config('request.jwt.claims', '{\"role\":\"anon\"}', true), set_config('request.jwt.claim.sub', '', true) \\g /dev/null\n set local role anon;";
  // written before 355 (the code of the QR), revoked, written, revoked again, written again
  assert.equal(as("boss", `${mine} ${auth(QR)} ${off} ${auth(QR)} ${off} select coalesce(public.card_chip_check(:'card', ${QR}, '${A}') ->> 'read', ''); ${write("n1")} ${auth(":'n1'")} ${off} ${auth(":'n1'")} ${write("n2")} ${auth(":'n2'")} ${auth(":'n1'")}
    ${anon} ${open(":'n1'")} ${open(QR)} ${open(":'n2'")} select public.card_state(${QR}) ->> 'state' <> 'invalid';`, o),
  ["ok", "revoked", OLD, "revoked", "old", "ok", "ok", "revoked", OLD, "ok", "ok", OLD, "old", "old", "ok", "t"].join("\n"));
  // the status REVOKED of a check stops the sign in too, until the card is checked again; the written date stays at a check
  assert.equal(as("boss", `${mine} ${write("n1")} select public.card_chip_check(:'card', '', '${A}') ->> 'state'; ${anon} ${open(":'n1'")}`, o), "ok\nrevoked\nold");
  assert.equal(as("boss", `${mine} reset role; update private.employee_card_chips set written_at = '2026-12-01'; set local role authenticated; select (public.card_chip_check(:'card', ${QR}, '${A}') ->> 'written_at')::date;`, o), "2026-12-01");
  assert.throws(() => as("boss", `${CARD345} ${off}`), /not written yet/);
  assert.throws(() => as("money", `select public.card_nfc_revoke('${EMP}')`), /Only the Director/); assert.throws(() => as(null, `select public.card_nfc_revoke('${EMP}')`), /permission denied/);
});
test("a chip of another ID card is never written over, also an old chip", { skip }, () => {
  const A = "04A1B2C3D4E5F6", B = "04FFFFFFFFFFFF", C = "04111111111111", QR = "'EMONID|EOID-2026-9345|' || upper(repeat('ab', 20))";
  const ask = (card, chip, code = "''") => `select r ->> 'code' as n1, coalesce(r ->> 'why', 'write') as said from public.card_nfc_new(:'${card}', '${chip}', ${code}, ${QR}) r \\gset\n select :'said';`;
  const next = `reset role; set local session_replication_role = replica; update public.employee_cards set status = 'replaced' where id = :'card';
    insert into public.employee_cards (employee_id, card_no, valid_until, status, stage) values ('${EMP}', 'EOID-2026-9346', (now() at time zone 'Asia/Manila')::date + 90, 'active', 'generated') returning id as next \\gset
    insert into private.employee_card_keys (card_id, secret) values (:'next', repeat('cd', 20)) on conflict (card_id) do update set secret = excluded.secret; set local session_replication_role = origin; set local role authenticated;`;
  const NO = "LOCKED. This chip belongs to card EOID-2026-9345. Nothing was changed.";
  // chip A then B on the first card; for the next card both stay locked, and so does an unknown chip that holds the first card's code
  assert.equal(as("boss", `${CARD345} select public.card_chip_check(:'card', ${QR}, '${A}', true) \\g /dev/null\n ${ask("card", B)} select public.card_chip_check(:'card', :'n1', '${B}') ->> 'state'; ${next} ${ask("next", A)} ${ask("next", B)} ${ask("next", C, QR)} ${ask("next", C)}`),
    ["write", "ok", NO, NO, NO, "write"].join("\n"));
  assert.throws(() => as("boss", `${CARD345} ${next} ${ask("card", A)}`), /not in use/);
  assert.throws(() => as("boss", `${CARD345} ${ask("card", A)} select public.card_chip_check(:'card', :'n1', '${B}')`), /not the card that was written/);
  assert.throws(() => as("boss", `${CARD345} ${ask("card", A)} select public.card_chip_check(:'card', '', '${A}')`), /was not read/);
  assert.throws(() => as("boss", `${CARD345} ${ask("card", A)} select public.card_chip_check(:'card', :'n1', '${A}') \\g /dev/null\n select public.card_chip_free(:'card', '${A}'); reset role; update private.employee_card_chips_old set ended_at = now() - interval '1 day'; update private.employee_card_chips set chip_id = '${C}' where card_id = :'card'`), /locked for good/);
});
test("Hold Account: follow up until paid, HOLD after 3 tries, back only with a signed request, the limit is strict", { skip }, () => {
  const D = "(now() at time zone 'Asia/Manila')::date";
  const ORD_ID = "30000000-0000-4000-8000-000000000077", root = (sql) => ` reset role; set local session_replication_role = replica; ${sql} set local session_replication_role = origin; set local role authenticated; `;
  const why = (sql) => `do $x$ begin ${sql}; perform set_config('t.w', 'ok', true); exception when others then perform set_config('t.w', sqlerrm, true); end $x$; select current_setting('t.w');`;
  const state = `select coalesce(public.account_marks() ->> '${CUST}', 'none');`;
  const inv = (n) => why(`insert into public.customer_invoices (customer_id, invoice_date, total_amount) values ('${CUST}', ${D}, ${n})`);
  const order = (n) => ` reset role; ${why(`insert into public.customer_orders (id, order_no, customer_id, status, total_amount) values ('${ORD_ID}', 'PO-T77', '${CUST}', 'approved', 0); update public.customer_orders set total_amount = ${n} where id = '${ORD_ID}'`)} set local role authenticated; `; // the portal saves an order through its own function
  const lines = (s) => s.split("\n").filter(Boolean);
  const staff = (sql) => as("money", `reset role; create or replace function public.esign_ok() returns boolean language sql stable as 'select true'; set local role authenticated; ${sql}`); // an employee with a signature
  // who may open it
  for (const who of ["shop", "waiting", null]) for (const f of ["collection_list()", `collection_account('${CUST}')`, `collection_save('${CUST}', '{}')`]) assert.throws(() => as(who, `select public.${f}`), /Not allowed|permission denied/, `${f} ${who}`);
  assert.throws(() => as("money", `select public.collection_set('${CUST}', 'hold', 'x')`), /Only EMON HASAN/);
  assert.equal(as("shop", "select public.account_marks()"), "{}");
  // the next day to follow up follows the answer; what is missing is asked
  const next = (o) => `select (public.collection_save('${CUST}', '${JSON.stringify({ done: "CALLED", said: "WAIT", ...o })}') ->> 'next_on')::date - ${D};`, bad = (o) => why(`perform public.collection_save('${CUST}', '${JSON.stringify(o)}')`);
  assert.deepEqual(lines(staff(`select x ->> 'overdue' || ' ' || (x ->> 'tries') || ' ' || ((x ->> 'next_on')::date = ${D}) from jsonb_array_elements(public.collection_list() -> 'rows') x;
    ${next({ answer: "no_answer", said: "" })} ${next({ answer: "says_paid" })} ${next({ answer: "refused" })} ${bad({ answer: "promised", said: "x", done: "x" })} ${bad({ answer: "refused", done: "x" })} ${bad({ answer: "no_answer" })} ${bad({ done: "x" })}`)),
  ["5000.00 0 true", "2", "1", "3", "Choose the promised date: today up to 31 days from now.", "Write what the customer said.", "Write what you did.", "Choose what the customer answered."]);
  // three tries, the day has come: HOLD by itself, once; two tries: not yet; the Director and the employee are told
  const three = (k = 3) => next({ answer: "refused" }).repeat(k) + root(`update private.collection_log set next_on = ${D};`);
  const morning = ` reset role; select set_config('t.me', current_setting('request.jwt.claims'), true), set_config('request.jwt.claims', '', true) \\g /dev/null
    select private.collection_morning(); select set_config('request.jwt.claims', current_setting('t.me'), true) \\g /dev/null
    set local role authenticated; `;
  assert.equal(lines(staff(`${three(2)} ${morning} ${state}`)).pop(), "none");
  const hold = `${three()} ${morning}`;
  assert.deepEqual(lines(staff(`${hold} ${morning} ${state} ${inv(10)} ${order(10)} reset role;
    select count(*) from private.collection_log where kind = 'hold'; select count(*) from public.notifications where title = 'ON HOLD · ANA CRUZ'; select count(*) from public.notifications where user_id = '${U.boss}' and title like 'REFUSES OR HAS A PROBLEM%';`)).slice(-6),
  ["hold", ...Array(2).fill("ON HOLD: this account is under collection. Nothing new can be recorded until it is paid and EMON HASAN approves its return."), "1", "2", "3"]);
  // a payment is always taken; a part payment starts the three tries again
  const pay = (n, at = "now()") => `insert into public.payments_received (receipt_no, customer_id, amount, method, paid_date) values ('R-C${n}', '${CUST}', ${n}, 'cash', ${D});`;
  assert.deepEqual(lines(staff(`${hold} ${pay(100)} ${root("update public.payments_received set created_at = now() + interval '1 minute' where amount = 100;")} select (x ->> 'tries') || ' ' || ((x ->> 'next_on')::date - ${D}) from jsonb_array_elements(public.collection_list() -> 'rows') x;
    reset role; select count(*) from public.notifications where title = 'PAYMENT AFTER FOLLOW-UP · ANA CRUZ' and user_id = '${U.boss}';`)).slice(-2), ["0 3", "1"]);
  // the return: only when nothing is overdue, only through the signed paper
  const ret = why(`perform public.account_request('${CUST}', 'return', null, 'PAID IN FULL')`);
  assert.match(lines(staff(`${hold} ${ret}`)).pop(), /overdue balance PHP 5,000.00 must be paid first/);
  const decide = (yes = "approve") => ` reset role; select private.req_account_decide((select id from private.account_requests where status = 'waiting'), '${yes}', null); set local role authenticated; `;
  assert.throws(() => as("money", "select private.req_account_decide(gen_random_uuid(), 'approve', null)"), /permission denied/);
  const back = (limit = 1000) => `${hold} ${pay(5000)} ${morning} ${ret} ${ret} ${decide()} ${root(`update public.customers set credit_limit = ${limit} where id = '${CUST}'; update public.customer_orders set status = 'cancelled' where id = '${ORD}';`)}`;
  assert.deepEqual(lines(staff(`${hold} ${pay(5000)} ${morning} ${ret} ${ret} ${state} ${decide()} ${state} reset role; select count(*) from public.notifications where title = 'PAID · ANA CRUZ';`)).slice(-5), ["ok", "A request of this account is already waiting.", "hold", "monitoring", "2"]);
  // under monitoring: up to the limit is free; above it one approved request opens one record, up to its amount
  const last = (n, sql) => lines(staff(`${back()} ${sql}`)).slice(-n), over = /^OVER THE CREDIT LIMIT/;
  assert.deepEqual(last(1, inv(1000)), ["ok"]);
  assert.match(last(1, inv(1001))[0], over);
  assert.match(last(1, `${order(900)} ${inv(200)}`)[0], over, "an open purchase order counts");
  const ask = (n) => `${why(`perform public.account_request('${CUST}', 'limit', ${n}, 'BIG ORDER')`)} ${decide()}`;
  const two = last(2, `${ask(3000)} ${inv(3000)} ${inv(10)}`); assert.equal(two[0], "ok"); assert.match(two[1], over, "one approval, one record");
  assert.match(last(1, `${ask(3000)} ${inv(3001)}`)[0], over);
  assert.match(last(1, `${why(`perform public.account_request('${CUST}', 'limit', 3000, 'BIG ORDER')`)} ${decide("reject")} ${inv(3000)}`)[0], over);
  // a purchase order that was accepted: its invoice is written at the delivery, also when the account is on HOLD since
  assert.deepEqual(last(3, `${ask(3000)} ${order(3000)} ${root(`update private.collection_accounts set state = 'hold'; update public.profiles set modules = modules || '{eooffice}' where id = '${U.money}'; insert into public.order_assignees (order_id, profile_id, full_name, is_director) values ('${ORD_ID}', '${U.boss}', 'THE BOSS', true);`)}
    select set_config('request.jwt.claims', '${JSON.stringify({ sub: U.boss, role: "authenticated" })}', true) \\g /dev/null
    select status from public.complete_customer_order('${ORD_ID}'); select count(*) from public.customer_invoices where po_number = 'PO-T77';`), ["ok", "completed", "1"]);
  // no limit written: every new amount needs the request
  assert.match(lines(staff(`${back("null")} ${inv(1)}`)).pop(), over);
  // the monitoring ends: a normal account
  assert.deepEqual(lines(as("boss", `${root(`insert into private.collection_accounts (customer_id, state) values ('${CUST}', 'monitoring');`)} select public.collection_set('${CUST}', 'end', 'GOOD PAYER'); ${state}`)), ["none"]);
});
test("363: a new payment notice is made only after the own passcode, or the password without one", { skip }, () => {
  const headers = JSON.stringify({ "x-client-info": "x eo-device/notice-device-00001" });
  const SET = (code = true) => `reset role; create or replace function public.esign_ok() returns boolean language sql stable as 'select true'; set local session_replication_role = replica;
    insert into public.user_devices (user_id, device_id, name, status) select id, 'notice-device-00001', 'PC', 'approved' from unnest('{${U.money},${U.shop}}'::uuid[]) id;
    insert into auth.users (id, email, encrypted_password) values ('${U.money}', 'money@example.test', extensions.crypt('Right-pass-1', extensions.gen_salt('bf', 4))) on conflict (id) do update set encrypted_password = excluded.encrypted_password;
    ${code ? `insert into private.login_passcodes (user_id, hash) values ('${U.money}', extensions.crypt('805213', extensions.gen_salt('bf', 4)));` : ""}
    set local session_replication_role = origin; set local role authenticated;`;
  const call = (code, pin = null) => `select public.notice_new('${CUST}', 5000, 5000, '[{"invoice_no":"INV-202601-0001"}]', ${code ? `'${code}'` : "null"}, ${pin ? `'${pin}'` : "null"});`;
  const count = `reset role; select count(*) from public.payment_notices where customer_id = '${CUST}'; set local role authenticated;`;
  const go = (sql, code, who = "money") => as(who, SET(code) + sql, { headers }).split("\n").filter(Boolean).map((x) => JSON.parse(x));
  const wrong = go(call("111111") + count + call("805213") + count);
  assert.deepEqual([wrong[0].ok, wrong[0].why, wrong[1], wrong[2].ok, wrong[3]], [false, "Wrong passcode.", 0, true, 1]); // a wrong one makes nothing
  assert.match(wrong[2].notice.ref_no, /^EO\d{11}$/); assert.equal(wrong[2].notice.sent_by_name, "MONEY STAFF");
  const none = go(call("805213") + call(null, "nope-nope") + count + call(null, "Right-pass-1") + count, false); // no passcode: the password
  assert.deepEqual([none[0].password, none[1].ok, none[2], none[3].ok, none[4]], [true, false, 0, true, 1]);
  const ten = go(call("111111").repeat(10) + call("805213") + count); // 10 wrong in a row remove it
  assert.match(ten[9].why, /10 wrong passcodes/); assert.equal(ten[10].ok, false); assert.equal(ten[11], 0);
  // not around it, not by someone without the customers, not on a device that is not open
  assert.throws(() => as("money", `${SET()} select public.notice_issue('${CUST}', 'notice', 1, 1, '[]')`, { headers }), /permission denied/);
  assert.throws(() => go(call("805213"), true, "shop"), /Not allowed/);
  assert.throws(() => as(null, call("805213")), /permission denied/);
  assert.throws(() => as("money", SET() + call("805213"), { headers: headers.replace("00001", "00002") }), /Open this device first|Not allowed/);
});
test("a purchase order is delivered and completed only with its person: a verified active employee, or a Director", { skip }, () => {
  const E2 = "40000000-0000-4000-8000-000000000002", E3 = "40000000-0000-4000-8000-000000000003";
  // MONEY STAFF is the employee Ben Reyes and may write orders; E2 waits for approval, E3 is frozen
  const SET = `reset role; set local session_replication_role = replica;
    update public.profiles set modules = '{eooffice}' where id in ('${U.money}', '${U.shop}'); update public.employees set profile_id = null where profile_id in ('${U.money}', '${U.boss}');
    update public.employees set profile_id = '${U.money}', approval_status = 'approved', work_location = '11 Manila Office' where id = '${EMP}';
    insert into public.employees (id, employee_no, first_name, last_name, status, approval_status, frozen_at) values ('${E2}', 'EOID-2026-0002', 'Not', 'Approved', 'active', 'pending', null), ('${E3}', 'EOID-2026-0003', 'Is', 'Frozen', 'inactive', 'approved', now());
    update public.customer_orders set order_date = current_date, total_boxes = 1, total_pcs = 10, total_amount = 100, payment_terms = '30 DAYS', delivery_code = 'abcdef012345' where id = '${ORD}'; set local session_replication_role = origin;`;
  const who = (u) => `select set_config('request.jwt.claims', '${u ? JSON.stringify({ sub: U[u], role: "authenticated" }) : ""}', true) \\g /dev/null\nset local role ${u ? "authenticated" : "anon"};`;
  const assign = (...ids) => `select public.order_assign('${ORD}', array[${ids.map((x) => `'${x}'`).join(",")}]::uuid[]);`;
  const send = "select public.delivery_complete('PO-202601-0001', 'abcdef012345');", state = `reset role; select status || ' ' || (delivery_request_at is not null) from public.customer_orders where id = '${ORD}';`;
  const go = (sql) => as("boss", SET + sql);
  // the list: the Director first, then the approved and active employees only
  assert.equal(go(`${who("boss")} select full_name || ' ' || is_director from public.delivery_people();`), "THE BOSS true\nBen Reyes false");
  // nobody assigned: no way to send or complete it, not even for the Director
  for (const [u, sql] of [["boss", send], ["money", send], [null, send], ["boss", `select public.complete_customer_order('${ORD}');`]]) assert.throws(() => go(`${who(u)} ${sql}`), /has no delivery person/);
  assert.throws(() => go(`${who("boss")} ${assign()}`), /Choose who delivers/);
  for (const x of [E2, E3, CUST]) assert.throws(() => go(`${who("boss")} ${assign(EMP, x)}`), /Only a verified and active employee/);
  // an employee: only that person sends it, then the Director approves it
  for (const u of ["shop", null]) assert.throws(() => go(`${who("boss")} ${assign(EMP)} ${who(u)} ${send}`), /Only the (person|employees) assigned/);
  assert.throws(() => go(`${who("boss")} ${assign(EMP)} ${who("money")} select public.complete_customer_order('${ORD}');`), /completed by the Director/);
  assert.equal(go(`${who("boss")} ${assign(EMP)} ${who("money")} ${send} ${state} ${who("boss")} select (public.decide_delivery('${ORD}', 'approve')).status; reset role;
    select t.step || ' ' || t.employee_name || ' BY ' || t.by_name from public.order_tracking t where t.order_id = '${ORD}';`), "1\nsubmitted\napproved true\ncompleted\nassigned Ben Reyes BY THE BOSS");
  // left after the assignment: another person is needed; left after sending it: the Director can still approve
  const left = `reset role; set local session_replication_role = replica; update public.employees set status = 'suspended' where id = '${EMP}'; set local session_replication_role = origin;`;
  assert.throws(() => go(`${who("boss")} ${assign(EMP)} ${left} ${who("boss")} ${send}`), /not a verified and active employee now/);
  assert.equal(go(`${who("boss")} ${assign(EMP)} ${who("money")} ${send} ${left} ${who("boss")} select (public.decide_delivery('${ORD}', 'approve')).status;`), "1\nsubmitted\ncompleted");
  // the Director's own delivery, without an employee record: saved in the same way
  assert.equal(go(`${who("boss")} ${assign(U.boss)} ${assign(U.boss)} ${send} select (x ->> 'full_name') || ' ' || (x ->> 'is_director') || ' ' || (x ->> 'ok') || ' ' || (x ->> 'mine') from jsonb_array_elements(public.order_team('${ORD}')) x;
    reset role; select t.step || ' ' || t.employee_name from public.order_tracking t where t.order_id = '${ORD}'; select status from public.customer_orders where id = '${ORD}';`), "1\n1\ncompleted\nTHE BOSS true true true\nassigned THE BOSS\ncompleted");
  assert.throws(() => as(null, `select public.order_team('${ORD}')`), /permission denied/);
  assert.throws(() => as(null, "select public.delivery_team('PO-202601-0001', 'wrong')"), /not known/);
});

// SQL 352: cancel first then reapply; a freeze is temporary; a block has a reason, details and proof, and is applied by the approval
const BL = `reset role; set local session_replication_role = replica; insert into auth.users (id, email) values ('${U.boss}', 'boss@example.test'), ('${U.waiting}', 'rico@example.test') on conflict (id) do nothing; update auth.users set encrypted_password = extensions.crypt('Secret-1', extensions.gen_salt('bf', 4)) where id = '${U.boss}';
    update public.employees set status = 'active', profile_id = '${U.waiting}' where id = '${EMP}'; update public.profiles set status = 'active' where id = '${U.waiting}'; set local session_replication_role = origin; set local role authenticated;`;
const FILE = `select public.block_file('employee', '${EMP}', 'Theft', 'Took cash from the drawer') as bl \\gset\n`;
const PROOF = "insert into public.attachments (owner_type, owner_id, kind, storage_path, file_name) values ('block', :'bl', 'proof', 'block/x/p.jpg', 'PROOF');";
const BDO = (act, note = "null", pin = "Secret-1") => `select coalesce(public.block_decide(:'bl', '${act}', ${note}, '${pin}') ->> 'why', 'ok');`;
const EST = `select e.status || ' ' || (e.frozen_at is not null) || ' ' || (select string_agg(c.status, ',' order by c.issued_at) from public.employee_cards c where c.employee_id = e.id) || ' ' || (select p.status from public.profiles p where p.id = e.profile_id) from public.employees e where e.id = '${EMP}';`;
test("a card in use is cancelled first, then the employee reapplies", { skip }, () => {
  const go = `select public.application_start('${EMP}', 'pvc', 12) as app \\gset\n`, ask = `reset role; insert into public.card_reissue_requests (ref_no, employee_id, reason, kind) values ('EOE-T-9', '${EMP}', 'LOST', 'reissue');`;
  assert.throws(() => as("boss", `${APP} ${CARD345} ${go}`), /EOID-2026-9345 is still in use\. Cancel it first, then reapply/);
  assert.throws(() => as("boss", `${APP} ${CARD345} ${ask}`), /still in use\. Cancel it first, then reapply/);
  assert.equal(as("boss", `${APP} ${CARD345} select public.end_employee_card(:'card', 'cancelled', 'LOST') \\g /dev/null\n ${go} select kind from public.employee_applications where id = :'app'`), "reissue");
});
test("a freeze stops everything and brings everything back", { skip }, () => {
  const fz = `select public.freeze_employee('${EMP}', 'CHECK') \\g /dev/null\n`, un = `select public.unfreeze_employee('${EMP}') \\g /dev/null\n`;
  assert.equal(as("boss", `${BL} ${CARD345} ${fz} ${EST} ${un} ${EST}`), "inactive true active disabled\nactive false active active");
  assert.throws(() => as("boss", `${APP} ${BL} ${fz} select public.application_start('${EMP}', 'pvc', 12)`), /frozen\. Unfreeze first/);
  assert.throws(() => as("boss", `${APP} ${BL} ${START} ${PAID} ${fz} ${CALL("application_verify")}`), /frozen\. Unfreeze first/);
  assert.throws(() => as("boss", `${BL} ${CARD345} ${fz} reset role; update public.employee_cards set stage = 'active' where id = :'card'`), /frozen\. Unfreeze first/);
  assert.throws(() => as("boss", `${BL} ${fz} reset role; select public.allow_record_change() \\g /dev/null\n update public.employees set status = 'active' where id = '${EMP}'`), /frozen\. Unfreeze first/);
});
test("a block needs proof, is applied by the approval, and after it the employee reapplies", { skip }, () => {
  assert.equal(as("boss", `${APP} ${BL} ${CARD345} ${FILE} ${EST} ${BDO("approve")} ${PROOF} ${BDO("approve", "null", "wrong")} ${EST} ${BDO("approve")} ${EST} ${BDO("approve")}
    ${BDO("unblock")} ${BDO("unblock", "'CLEARED'")} ${EST} select b ->> 'status' || ' ' || (b ->> 'reason') || ' ' || (b ->> 'files') || ' ' || (b ->> 'card_no') from jsonb_array_elements(public.block_list('${EMP}')) b;
    select public.application_start('${EMP}', 'pvc', 12) is not null;`).replace(/Wrong password.*/, "Wrong password"),
  ["active false active active", "Add the proof first.", "Wrong password", "active false active active", "ok", "inactive true blacklisted disabled", "This record is already decided.",
    "Write why it is unblocked.", "ok", "active false cancelled active", "lifted THEFT 1 EOID-2026-9345", "t"].join("\n"));
  const blocked = `${APP} ${BL} ${CARD345} ${FILE} ${PROOF} ${BDO("approve")}`;
  assert.throws(() => as("boss", `${blocked} select public.application_start('${EMP}', 'pvc', 12)`), /blocked \(BL-\d{6}-\d{3}\)\. Unblock first/);
  assert.throws(() => as("boss", `${blocked} select public.unfreeze_employee('${EMP}')`), /blocked \(BL-/);
  // frozen first, then blocked: the unblock gives back the status from before the freeze; an open application is closed
  assert.equal(as("boss", `${APP} ${BL} ${START} select public.freeze_employee('${EMP}') \\g /dev/null\n ${FILE} ${PROOF} ${BDO("approve")} ${NOW} ${BDO("unblock", "'CLEARED'")} select status from public.employees where id = '${EMP}'`), "ok\n1 CANCELLED\nok\nactive");
  // rejected: nothing changes
  assert.equal(as("boss", `${BL} ${CARD345} ${FILE} ${BDO("reject", "'NOT TRUE'", "")} ${EST}`), "ok\nactive false active active");
});
test("the office files a block, only the Director decides", { skip }, () => {
  const staff = from("good"), off = `reset role; update public.profiles set modules = '{eooffice}' where id = '${U.money}'; set local role authenticated;`;
  assert.equal(as("money", `${BL} ${off} ${FILE} ${PROOF} select b ->> 'status' || ' ' || (b ->> 'files') from jsonb_array_elements(public.block_list('${EMP}')) b;
    reset role; select count(*) from public.notifications where title like 'Block request BL-%' and user_id = '${U.boss}'`, staff), "waiting 1\n1");
  for (const [sql, say] of [[`${FILE} ${BDO("approve")}`, /Only the Director/], [`${FILE} ${FILE}`, /already open/], ["select public.block_list()", /Only the Director/],
    [`select public.block_file('employee', '${EMP}', 'Theft', 'x')`, /Write what happened/], ["select * from public.block_records", /permission denied/]]) assert.throws(() => as("money", `${BL} ${off} ${sql}`, staff), say);
  assert.throws(() => as("shop", FILE), /Only the office/);
  for (const f of [`block_file('employee', '${EMP}', 'Theft', 'Took cash')`, "block_list()", `block_decide('${EMP}', 'reject')`]) assert.throws(() => as(null, `select public.${f}`), /permission denied/);
});

// SQL 343: the numbers of the office phones: every active employee reads them, only the Director writes, nothing for others
test("the office phones: read by the staff, written by the Director, on the office network only", { skip }, () => {
  const read = "select public.office_phones()", save = (a, list) => `select public.office_phones_save('${a}', '${JSON.stringify(list)}')`;
  const first = JSON.parse(as("shop", read));
  assert.equal(first.address, ""); assert.deepEqual(first.phones.map((p) => p.number), ["101", "102", "103"]);
  assert.equal(as("waiting", read), "");
  assert.throws(() => as(null, read), /permission denied/);
  assert.throws(() => as("shop", "select * from private.office_phones"), /permission denied/);
  assert.throws(() => as("money", save("192.168.1.200", [])), /Only the Director/);
  const ok = JSON.parse(as("boss", save("192.168.1.200", [{ number: "104", name: " store  1 ", profile_id: U.shop }, { number: "102", name: "office", profile_id: "" }])));
  assert.deepEqual(ok, { address: "192.168.1.200", phones: [{ number: "102", name: "OFFICE", profile_id: null }, { number: "104", name: "STORE 1", profile_id: U.shop }] });
  for (const bad of ["8.8.8.8", "172.32.0.1", "192.168.1.999", "192.168.1.2;x", "example.com"]) assert.throws(() => as("boss", save(bad, [])), /address of the Ubuntu PC/, bad);
  assert.throws(() => as("boss", save("", [{ number: "600", name: "X" }])), /600 is the sound test/);
  assert.throws(() => as("boss", save("", [{ number: "104", name: "A" }, { number: "104", name: "B" }])), /two times/);
  assert.throws(() => as("boss", save("", [{ number: "104", name: "A", profile_id: U.shop }, { number: "105", name: "B", profile_id: U.shop }])), /already has another number/);
  assert.throws(() => as("boss", save("", [{ number: "104", name: "A", profile_id: U.waiting }])), /active employee/);
});

// SQL 353: a customer is closed only by a block record, only the Director brings the account back, and a new account is verified first
test("Blacklist Customers: closed by the approval of a record with proof, active again only by the Director", { skip }, () => {
  const lines = (s) => s.split("\n").filter(Boolean);
  const st = `select status || ' ' || coalesce(status_note, '-') from public.customers where id = '${CUST}';`, me = (who) => `select set_config('request.jwt.claims', '${JSON.stringify({ sub: U[who], role: "authenticated" })}', true) \\g /dev/null\n`;
  const file = `select public.block_file('customer', '${CUST}', 'Did not pay', 'Three checks came back') as bl \\gset\n`;
  const why = (sql) => `do $x$ begin ${sql}; perform set_config('t.w', 'ok', true); exception when others then perform set_config('t.w', sqlerrm, true); end $x$; select current_setting('t.w');`;
  const root = (sql) => ` reset role; ${sql} set local role authenticated; `;
  // the employee files it, the Director approves it, and nothing else closes or opens the account
  const out = lines(as("money", `${BL} ${file} ${st} ${root(why(`update public.customers set status = 'closed' where id = '${CUST}'`))} ${me("boss")} ${BDO("approve")} ${PROOF} ${BDO("approve")} ${st}
    ${root(why(`update public.customers set status = 'active' where id = '${CUST}'`))} select jsonb_array_length(public.blacklist_customers()); select x ->> 'status' || ' ' || (x ->> 'account') || ' ' || (x ->> 'balance') from jsonb_array_elements(public.blacklist_customers()) x;
    ${why("perform public.remove_attachment((select id from public.attachments where owner_type = 'block' limit 1))")} ${BDO("unblock")} ${BDO("unblock", "'PAID'")} ${st} select action || ' ' || note from public.customer_events where customer_id = '${CUST}' order by id desc limit 1;`));
  assert.match(out[1], /closed with a blacklist record/);
  assert.equal(out[0], "active -"); assert.equal(out[2], "Add the proof first."); assert.equal(out[3], "ok");
  assert.match(out[4], /^closed BL-\d{6}-\d{3}: DID NOT PAY$/); assert.match(out[5], /on the blacklist \(BL-/);
  assert.equal(out[6], "1"); assert.equal(out[7], "applied A-2026-0001 5000.00"); assert.match(out[8], /kept for good/);
  assert.equal(out[9], "Write why it is unblocked."); assert.deepEqual(out.slice(10, 12), ["ok", "active -"]); assert.match(out[12], /^active again, BL-.* lifted PAID$/);
  // who may do and see what
  assert.throws(() => as("shop", file), /Only the office/);
  for (const who of ["money", "shop", null]) assert.throws(() => as(who, "select public.blacklist_customers()"), /Only EMON HASAN|permission denied/);
  assert.throws(() => as("money", "select public.block_list()"), /Only the Director/);
  assert.equal(as("money", `${BL} ${file} ${PROOF} select jsonb_array_length(public.block_list('${CUST}')); select count(*) from public.attachments where owner_type = 'block';`), "1\n1");
  // an employee's record stays hidden from the customers menu
  assert.equal(as("boss", `${BL} ${FILE} ${PROOF} ${me("money")} select jsonb_array_length(public.block_list('${EMP}')); select count(*) from public.attachments where owner_type = 'block';`).split("\n").slice(-2).join(), "0,0");
  assert.throws(() => as("boss", `reset role; set local session_replication_role = replica; update public.customers set status = 'pending' where id = '${CUST}'; set local session_replication_role = origin; set local role authenticated; ${file}`), /Only an active or suspended/);
});
test("the accounts closed before get their record once, with the number they show", { skip }, () => {
  const OLD = "b1000000-0000-4000-8000-0000000000a1", part = readFileSync(new URL("353_customer_blacklist.sql", SUPA), "utf8").split("-- ---------- 2.")[1].split("-- ---------- 3.")[0].replace(/^.*\n/, "");
  const got = as("boss", `reset role; set local session_replication_role = replica;
    insert into public.customers (id, first_name, last_name, account_no, status, status_note) values ('${OLD}', 'Old', 'Payer', 'OP-202606007', 'closed', 'EO-2026-06-0007: Close Account: no payment'), (gen_random_uuid(), 'Store', 'Account', 'SA-1', 'closed', 'Not used: x'), (gen_random_uuid(), 'No', 'Letter', 'NL-202606008', 'closed', null);
    insert into public.order_letters (order_no, customer_id, subject_type, subject, closure_reason, status, applied_at, approved_by_name) values ('EO-2026-06-0007', '${OLD}', 'closure', 'Close Account: no payment', 'no payment', 'applied', '2026-06-09 10:00+08', 'THE BOSS');
    set local session_replication_role = origin; ${part} ${part}
    select no || ' ' || person || ' ' || reason || ' ' || status || ' ' || coalesce(decided_by_name, '-') from public.block_records order by no;`);
  assert.equal(got, "BL-2026-06-0007 OLD PAYER NO PAYMENT applied THE BOSS\nBL-202606008 NO LETTER CLOSED ACCOUNT applied -");
});
test("a new account is verified against all records first, and the same person has one account", { skip }, () => {
  const P = { first_name: "Nena", middle_name: "", last_name: "Villar", phone: "0917 555 0101", email: "", facebook_name: "", facebook_link: "" };
  const check = (o = {}) => `select public.blacklist_check('customer', '${JSON.stringify({ ...P, ...o })}'::jsonb, null);`;
  const add = (o = {}) => { const x = { ...P, ...o }; return `insert into public.customers (first_name, last_name, phone, address, facebook_link) values ('${x.first_name}', '${x.last_name}', '${x.phone}', 'X', nullif('${x.facebook_link}', ''));`; };
  const quiet = (s) => s.replace(/;$/, " \\g /dev/null\n"), ok = "select count(*) from public.customers where last_name ilike 'villar';";
  const run2 = (sql) => as("money", `reset role; create or replace function public.esign_ok() returns boolean language sql stable as 'select true'; set local role authenticated; ${sql}`);
  const r = JSON.parse(run2(check())); assert.equal(r.ok, true); assert.match(r.check, /^VR-\d{6}-\d{3}$/);
  assert.throws(() => run2(add()), /VERIFY FIRST/);
  assert.throws(() => run2(`${quiet(check())} ${add({ phone: "09175550102" })}`), /VERIFY FIRST/, "another phone needs another check");
  assert.equal(run2(`${quiet(check())} ${add({ first_name: "NENA", phone: "+639175550101" })} ${ok}`), "1", "the same person, written another way");
  assert.equal(run2(`${quiet(check())} ${add()} select note ~ '^VR-' from public.customer_events where action = 'verified against all records';`), "t");
  // the second account of the same person
  const two = JSON.parse(run2(`${quiet(check())} ${add()} ${check()}`)); assert.deepEqual([two.ok, two.double, two.same], [false, true, "name, phone"]);
  assert.throws(() => run2(`${quiet(check())} ${quiet(check({ first_name: "Villar", last_name: "Nena" }))} ${add()} ${add({ first_name: "Villar", last_name: "Nena" })}`), /DUPLICATE/, "both were checked before either was submitted");
  assert.throws(() => run2(`${quiet(check())} ${add()} ${add({ phone: "09990001111" })}`), /VERIFY FIRST/, "one check, one application");
  assert.equal(JSON.parse(run2(`${quiet(check())} ${add()} ${check({ phone: "09990001111" })}`)).ok, true, "only the same name: the Director looks at it");
});
test("people, papers and old files are not deleted any more", { skip }, () => {
  for (const t of ["customers", "employees", "order_letters", "projects", "pay_companies", "pay_accounts", "job_applications", "job_positions"]) assert.throws(() => as("boss", `select public.delete_record('${t}', '${EMP}')`), /cannot be deleted/, t);
  const f = (age) => `reset role; insert into public.attachments (id, owner_type, owner_id, kind, storage_path, file_name, created_at) values ('${ORD}', 'customer', '${CUST}', 'requirement', 'customer/x/a.jpg', 'A', now() - interval '${age}'); set local role authenticated; select public.remove_attachment('${ORD}');`;
  assert.equal(as("boss", f("1 hour")), "customer/x/a.jpg");
  assert.throws(() => as("boss", f("2 days")), /kept for good/);
});

// SQL 356: files are added only to records the person may open, answered requests leave the unread list, the balance function is closed
test("356: a file is added only to a kind of record the person may open", { skip }, () => {
  const add = (who, kind, owner) => as(who, `insert into public.attachments (owner_type, owner_id, kind, file_name, storage_path) values ('${kind}', '${owner}', 'receipt', 'x', '${kind}/${owner}/x.jpg')`);
  const put = (who, kind, owner) => as(who, `insert into storage.objects (bucket_id, name) values ('records', '${kind}/${owner}/x.jpg')`);
  for (const f of [add, put]) {
    assert.throws(() => f("shop", "customer", CUST), /row-level security/);
    assert.throws(() => f("shop", "payslip", CUST), /row-level security/);
    assert.throws(() => f("money", "employee", CUST), /row-level security/); // another person: only the own file is open
    f("shop", "outlet_sales", CUST); f("money", "customer", CUST); f("boss", "employee", EMP);
  }
});
test("356: the opening balance is not asked directly", { skip }, () => {
  for (const who of [null, "shop", "money", "boss"]) assert.throws(() => as(who, `select public.balance_before('${CUST}', '2027-01-01')`), /permission denied/);
});
test("356: an answered application or credit memo is done in the notifications", { skip }, () => {
  const out = run(at(NAME), `begin; set local session_replication_role = replica;
    insert into public.customers (id, first_name, last_name, status) values ('20000000-0000-4000-8000-0000000000f5', 'New', 'One', 'pending');
    insert into public.notifications (user_id, title, link) values ('${U.boss}', 'New customer application EO-1', 'customer/20000000-0000-4000-8000-0000000000f5'), ('${U.boss}', 'New customer application EO-2', 'customer/${CUST}');
    set local session_replication_role = origin; select set_config('request.jwt.claims', '{"sub":"${U.boss}","role":"authenticated"}', true) \\g /dev/null
    select public.allow_record_change() \\g /dev/null
    update public.customers set status = 'verified' where id = '20000000-0000-4000-8000-0000000000f5';
    select 'A' || count(*) from public.notifications where title like 'New customer application EO-_' and done_at is not null;
    update public.customers set status = 'rejected' where id = '20000000-0000-4000-8000-0000000000f5';
    select 'B' || string_agg(title, ',') from public.notifications where title like 'New customer application EO-_' and is_read and done_at is not null; rollback;`);
  assert.match(out, /A0/); assert.match(out, /BNew customer application EO-1$/m);
});

// SQL 358: a salary made by staff waits for the Director, he hears of the money staff save, staff with the tick approve six more kinds
const HR = "10000000-0000-4000-8000-0000000000a1", HR2 = "10000000-0000-4000-8000-0000000000a2", SLIP = `(select id from public.payslips where notes = 'T358')`;
const act358 = (steps) => run(at(NAME), `begin; set local session_replication_role = replica;
  insert into public.profiles (id, email, full_name, role, status, modules) values ('${HR}', 'hr@example.test', 'HR ONE', 'staff', 'active', '{eooffice,customers}'), ('${HR2}', 'hr2@example.test', 'HR TWO', 'staff', 'active', '{eooffice,customers,payments}');
  update public.employees set profile_id = '${HR}' where id = '${EMP}';
  insert into private.request_access (profile_id, area, kinds) values ('${HR}', 'orders', '{customer,delivery,insurance,upload,contact}');
  insert into public.customer_orders (id, order_no, customer_id, status, created_by, total_amount) values ('30000000-0000-4000-8000-0000000000b1', 'PO-T1', '${CUST}', 'pending', '${HR2}', 100), ('30000000-0000-4000-8000-0000000000b2', 'PO-T2', '${CUST}', 'pending', '${HR}', 100);
  insert into public.contact_messages (id, ref_no, name, reply_via, reply_to, message) values ('30000000-0000-4000-8000-0000000000c1', 'MS-T1', 'Visitor', 'sms', '09170000000', 'Hello');
  set local session_replication_role = origin;
  create or replace function public.esign_ok() returns boolean language sql as 'select true';
  ${steps.map(([who, sql]) => `reset role; select set_config('request.jwt.claims', '{"sub":"${who}","role":"authenticated"}', true) \\g /dev/null
  ${who ? "set local role authenticated;" : ""} ${sql};`).join("\n")} rollback;`);
const issue = `select 'S:' || net_pay from public.issue_payslip('{"employee_id":"${EMP}","pay_type":"bonus","bonus":"50000","notes":"T358","period_month":"2026-02-01"}')`;
const pay = `reset role; select 'P:' || amount from public.pay_salary(${SLIP}, 50000, '2026-03-01', 'Cash', null, null, '')`;
const answer = (kind, id, ok = true, note = "null") => `select 'A:' || public.request_answer('${kind}', ${id}, ${ok}, ${note})`;
test("358: a payslip made by staff is not paid before the Director approves it", { skip }, () => {
  assert.throws(() => act358([[HR, issue], [HR, pay]]), /waits for the Director/);
  assert.throws(() => act358([[HR, issue], [HR, answer("salary", SLIP)]]), /Not allowed/);
  assert.throws(() => act358([[HR, issue], [HR, `select private.salary_decide(${SLIP}, true, null)`]]), /permission denied/);
  assert.throws(() => act358([[HR, `insert into public.payslips (employee_id, period_month, pay_date, basic_pay) values ('${EMP}', '2026-02-01', '2026-02-01', 9)`]]), /row-level security/);
  assert.throws(() => act358([[HR, issue], [HR, `update public.salary_checks set status = 'approved'`]]), /permission denied/);
  // approved: the card of the employee is still asked, as before
  assert.throws(() => act358([[HR, issue], [U.boss, answer("salary", SLIP)], [HR, pay]]), /Scan the QR code/);
  const told = act358([[HR, issue], ["", `select 'T:' || count(*) from public.notifications where user_id = '${U.boss}' and title like 'Salary PS-%to approve'; select 'E:' || count(*) from public.notifications where title like 'Payslip PS-%issued'`], [U.boss, answer("salary", SLIP)], ["", `select 'E:' || count(*) from public.notifications where title like 'Payslip PS-%issued'`]]);
  assert.match(told, /T:1\nE:0\nA:ok\nE:1/);
  assert.match(act358([[HR, issue], [U.boss, answer("salary", SLIP, false, "'too high'")], ["", `select 'N:' || (select count(*) from public.payslips where notes = 'T358') || (select status from public.salary_checks where requested_by = '${HR}')`]]), /A:ok\nN:0rejected/);
  // the Director's own payslip, and his own payment, need nothing more
  assert.match(act358([[U.boss, issue], [U.boss, pay]]), /S:50000.00\nP:50000.00/);
  assert.match(act358([[HR, issue], [U.boss, pay], ["", `select 'C:' || status from public.salary_checks where requested_by = '${HR}'`]]), /P:50000.00\nC:approved/);
});
test("358: the Director hears of a payment that staff save, not of the own one", { skip }, () => {
  const add = `insert into public.payments_received (customer_id, amount, paid_date, method) values ('${CUST}', 90, '2026-02-01', 'cash')`, n = ["", "select 'M:' || count(*) from public.notifications where title like 'Customer payment PAY-%saved'"];
  assert.match(act358([[HR2, add], n]), /M:1/); assert.match(act358([[U.boss, add], n]), /M:0/);
});
test("358: staff with the tick approve the requests of others, only from the list", { skip }, () => {
  const o1 = "'30000000-0000-4000-8000-0000000000b1'", o2 = "'30000000-0000-4000-8000-0000000000b2'", msg = "'30000000-0000-4000-8000-0000000000c1'";
  assert.match(act358([[HR, answer("customer", o1)], ["", `select 'O:' || status || approved_by_name from public.customer_orders where id = ${o1}`]]), /A:ok\nO:approvedHR ONE/);
  assert.match(act358([[HR, answer("contact", msg)], ["", `select 'O:' || status from public.contact_messages where id = ${msg}`]]), /O:replied/);
  assert.throws(() => act358([[HR, answer("customer", o2)]]), /Not allowed/, "an own request");
  assert.throws(() => act358([[HR2, answer("customer", o1)]]), /Not allowed/, "no tick");
  assert.throws(() => act358([[HR, `select public.decide_customer_order(${o1}, 'approve')`]]), /Only the Director/, "not directly");
  assert.throws(() => act358([[HR, answer("customer", o1)], [HR, `select public.decide_customer_order(${o2}, 'approve')`]]), /Only the Director/, "not after an answer");
  assert.throws(() => act358([[HR, `select public.contact_message_action(${msg}, 'delete')`]]), /Only EMON HASAN/);
  assert.throws(() => act358([["", `set local session_replication_role = replica; update public.profiles set modules = '{payments}' where id = '${HR}'; set local session_replication_role = origin`], [HR, answer("customer", o1)]]), /Not allowed/, "the menu is gone");
  const kinds = (who) => act358([[who, `select 'K:' || string_agg(x ->> 'kind' || (x ->> 'id'), ',') from jsonb_array_elements(public.request_list()) x where x ->> 'status' = 'waiting'`]]);
  assert.ok(kinds(HR).includes("b1") && !kinds(HR).includes("b2"));
});

// SQL 359: days off from - until: only Messages stay open; the work notifications wait; DAY OFF UNTIL in place of the title
test("a day off leaves only Messages", { skip }, () => {
  const O1 = "91000000-0000-4000-8000-000000000001", A = "92000000-0000-4000-8000-000000000001", B = "92000000-0000-4000-8000-000000000002";
  const sys = (q) => `reset role; select set_config('request.jwt.claims', '', true) \\g /dev/null\n${q};\n`;
  const me = (who) => `reset role; select set_config('request.jwt.claims', '${JSON.stringify({ sub: U[who], role: "authenticated" })}', true) \\g /dev/null\nset local role authenticated;\n`;
  const go = (q) => as("boss", sys(`insert into public.outlets (id, code, name, status) values ('${O1}', 'SHOP-D1', 'D1', 'active');
    insert into public.employees (id, employee_no, first_name, last_name, position, status, profile_id) values ('${A}', 'EOID-2026-0901', 'Ana', 'Off', 'CASHIER', 'active', '${U.money}'), ('${B}', 'EOID-2026-0902', 'Ben', 'Cover', 'HELPER', 'active', '${U.shop}');
    set local session_replication_role = replica; update public.employees set profile_id = null where profile_id in ('${U.money}', '${U.shop}') and id not in ('${A}', '${B}'); set local session_replication_role = origin; -- one employee for each login
    update public.profiles set modules = '{customers,invoices,payments,money}', role = 'staff' where id = '${U.money}';
    insert into public.outlet_staff (outlet_id, employee_id) values ('${O1}', '${A}')`) + q).split("\n").pop();
  const off = (from = 0, until = 3, cover = `'${B}'`) => `${me("boss")}select public.staff_off_range('${A}', public.manila_today() + ${from}, public.manila_today() + ${until}, ${cover}) \\g /dev/null\n`;
  const day = (n) => `upper(to_char(public.manila_today() + ${n}, 'FMDD Mon YYYY'))`;
  assert.equal(go(off() + sys("select string_agg(kind || ':' || n, ',' order by kind) from (select kind, count(*) n from public.staff_days group by 1) x")), "cover:4,off:4");
  assert.equal(go(off() + sys(`select string_agg(n::text, ',') from (select count(*) n from public.notifications where user_id in ('${U.money}', '${U.shop}') and title ~ ' · .* to ' group by user_id) x`)), "1,1", "one notice each");
  assert.equal(go(off() + sys(`select body ~ 'UNTIL .*, IN PLACE OF ANA OFF' and body !~ 'FOR THAT DAY' from public.notifications where user_id = '${U.shop}'`)), "t");
  // the work is closed, Messages are open
  const gate = "select concat_ws(',', public.is_active(), public.is_staff(), public.has_module('customers'), public.has_module('invoices'), public.chat_ok())";
  assert.equal(go(me("money") + gate), "t,t,t,t,t");
  assert.equal(go(off() + me("money") + gate), "f,f,f,f,t");
  assert.equal(go(off() + me("money") + "select count(*) from public.customers"), "0");
  assert.equal(go(off() + me("money") + `insert into public.messages (recipient_id, body) values ('${U.boss}', 'Hello'); select count(*) from public.messages where body = 'Hello'`), "1");
  assert.equal(go(off() + me("money") + `select count(*) from storage.objects where name = 'chat/x/private.jpg'`), "1", "the photo sent to this login");
  assert.equal(go(off() + sys(`update public.profiles set status = 'disabled' where id = '${U.money}'`) + me("money") + "select public.chat_ok()"), "f", "a stopped login");
  // the notifications of the work wait, and are there again after the day off
  const note = sys(`select public.notify_user('${U.money}', 'WORK', 'x', 'invoices'), public.notify_user('${U.money}', 'New message', 'x', 'chat/${U.boss}')`);
  assert.equal(go(off() + note + me("money") + "select string_agg(title, ',') from public.notifications"), "New message");
  assert.equal(go(off() + note + sys("delete from public.staff_days") + me("money") + "select count(*) from public.notifications where title = 'WORK'"), "1");
  // the title, for everyone; the last day of days that follow each other
  assert.equal(go(off() + me("shop") + `select job_position = 'DAY OFF UNTIL ' || ${day(3)} from public.chat_contacts() where id = '${U.money}'`), "t");
  assert.equal(go(off(0, 1, "null") + off(2, 5, "null") + me("money") + "select (public.my_workday() -> 'off' ->> 'until')::date - public.manila_today()"), "5");
  assert.equal(go(off(0, 1, "null") + off(3, 5, "null") + me("money") + "select (public.my_workday() -> 'off' ->> 'until')::date - public.manila_today()"), "1", "a work day between");
  assert.equal(go(off(1, 3) + me("shop") + `select job_position from public.chat_contacts() where id = '${U.money}'`), "CASHIER", "not yet");
  // removed in one go; only the Director
  assert.equal(go(off() + me("boss") + "select public.staff_off_remove(array(select id from public.staff_days_list())) \\g /dev/null\n" + sys("select count(*) from public.staff_days")), "0");
  assert.throws(() => go(me("shop") + `select public.staff_off_range('${A}', public.manila_today(), public.manila_today())`), /Only the Director/);
  assert.throws(() => go(off() + me("shop") + "select public.staff_off_remove(array['92000000-0000-4000-8000-000000000001']::uuid[])"), /Only the Director/);
  assert.throws(() => go(me("boss") + `select public.staff_off_range('${A}', public.manila_today() + 3, public.manila_today())`), /before the first day/);
});

// SQL 364: a salary withdrawal is checked like in a bank: set aside, on hold, released, signed and paid, cancelled
const W = "(select id from public.salary_withdrawals order by created_at desc limit 1)", HOUR = "interval '30 hours'";
const asSystem = (sql) => `set local session_replication_role = replica; ${sql}; set local session_replication_role = origin`;
const act364 = (steps, { card = true } = {}) => run(at(NAME), `begin; set local session_replication_role = replica;
  insert into public.profiles (id, email, full_name, role, status, modules) values ('${HR}', 'hr@example.test', 'HR ONE', 'staff', 'active', '{eooffice}');
  delete from public.payslips where employee_id = '${EMP}'; delete from public.employee_cards where employee_id = '${EMP}';
  ${card ? `insert into public.employee_cards (employee_id, card_no, valid_until, status, activated_at) values ('${EMP}', 'EOID-2026-0001', current_date + 100, 'active', now());` : ""}
  insert into public.payslips (id, payslip_no, employee_id, period_month, pay_date, basic_pay, issued_at) values ('60000000-0000-4000-8000-0000000000e1', 'PS-W1', '${EMP}', '2026-10-01', '2026-10-31', 1000, now()), ('60000000-0000-4000-8000-0000000000e2', 'PS-W2', '${EMP}', '2026-11-01', '2026-11-30', 5000, now());
  set local session_replication_role = origin;
  create or replace function public.esign_ok() returns boolean language sql as 'select true';
  ${steps.map(([who, sql]) => `reset role; select set_config('request.jwt.claims', '{"sub":"${who}","role":"authenticated"}', true) \\g /dev/null
  ${who ? "set local role authenticated;" : ""} ${sql};`).join("\n")} rollback;`);
const take = (n, how = "Cash", eoid = "EOID-2026-01") => `select 'W:' || status || ' ' || coalesce((select string_agg(x ->> 'key', ',') from jsonb_array_elements(checks) x where not (x ->> 'ok')::boolean), 'ok') from public.salary_withdraw('${EMP}', ${n}, null, '${how}', null, '${eoid}')`;
const GC = ["", `select public.employee_pay_account_save('${EMP}', 'gcash', '09170000009', 'ANA CRUZ') from set_config('request.jwt.claims', '{"sub":"${U.boss}"}', true)`];
const paid364 = (signed = true, ref = "null") => `select 'P:' || status from public.salary_withdraw_pay(${W}, ${signed}, ${ref})`, later = ["", `update public.salary_payments set created_at = now() - ${HOUR}; update public.salary_withdrawals set paid_at = now() - ${HOUR} where status = 'paid'`];
test("364: a withdrawal is set aside, signed, then paid from the oldest salary first, once", { skip }, () => {
  const B = U.boss;
  const out = act364([[B, take(1500)], [B, "select 'N:' || count(*) from public.salary_payments where payslip_id::text like '60000000%e_'"], [B, paid364()],
    ["", `select 'S:' || string_agg(s.payslip_no || '=' || p.amount, ',' order by s.payslip_no) || ' ' || bool_or(p.id = ${W}) from public.salary_payments p join public.payslips s on s.id = p.payslip_id where p.employee_id = '${EMP}'`]]);
  assert.match(out, /W:ready ok\nN:0\nP:paid\nS:PS-W1=1000.00,PS-W2=500.00 true/);
  assert.throws(() => act364([[B, take(1500)], [B, paid364(false)]]), /signs the withdrawal slip first/);
  assert.throws(() => act364([[B, take(1500)], [B, paid364()], [B, paid364()]]), /PAID already/);
  assert.throws(() => act364([GC, [B, take(1500, "GCash")], [B, paid364()]]), /reference no/);
  assert.throws(() => act364([GC, [B, take(100, "GCash")], [B, paid364(true, "'R1'")], later, [B, take(200, "GCash")], [B, paid364(true, "'r1'")]]), /already used/);
});
test("364: what fails a check is on hold, and only the Director releases it, never without the money", { skip }, () => {
  const B = U.boss, free = `select 'R:' || status from public.salary_withdraw_release(${W}, 'I know it')`;
  assert.match(act364([[B, take(6000.01)]]), /W:hold money/);
  assert.throws(() => act364([[B, take(6000.01)], [B, free]]), /cannot be released. Only PHP 6,000.00/);
  assert.match(act364([[B, take(500)], [B, take(700)]]), /W:ready ok\nW:hold clear/);
  assert.match(act364([[B, take(5800)], [B, take(700)]]), /W:hold money,clear/);
  assert.match(act364([[B, take(500)], [B, paid364()], [B, take(500)], [B, free], [B, paid364()]]), /W:hold clear\nR:ready\nP:paid/);
  assert.match(act364([[B, take(1)], [B, paid364()], [B, take(2)], [B, paid364()], [B, take(3)], [B, paid364()], [B, take(4)], later, [B, `select 'C:' || status from public.salary_withdraw_cancel(${W})`], [B, take(4)]]), /W:hold clear\nC:cancelled\nW:ready ok/);
  // no valid EOID, no withdrawal: nothing is saved, for the Director too
  const freeze = ["", asSystem(`update public.employees set frozen_at = now(), status = 'inactive' where id = '${EMP}'`)];
  assert.throws(() => act364([[B, take(500)]], { card: false }), /NO ID CARD. No withdrawal/);
  assert.throws(() => act364([freeze, [B, take(500)]]), /FROZEN. No withdrawal/);
  for (const [set, say] of [["valid_until = current_date - 1", /EXPIRED/], ["status = 'cancelled'", /CANCELLED/], ["activated_at = null", /NOT ACTIVATED/]])
    assert.throws(() => act364([["", `set local session_replication_role = replica; update public.employee_cards set ${set} where employee_id = '${EMP}'; set local session_replication_role = origin`], [B, take(500)]]), say);
  assert.throws(() => act364([[B, take(500, "Cash", "EOID-2026-77")]]), /not found/); assert.throws(() => act364([[B, take(500, "Cash", "")]]), /not found/);
  assert.throws(() => act364([["", asSystem("insert into public.employees (employee_no, first_name, last_name, status) values ('EOID-2026-0077', 'Other', 'One', 'active')")], [B, take(500, "Cash", "EOID-2026-77")]]), /another employee/);
  assert.match(act364([[B, `select public.salary_account_hold('${EMP}', true, 'Asked by him')`], [B, take(500)], [B, `select public.salary_account_hold('${EMP}', false)`]]), /W:hold stop/);
  assert.match(act364([["", "insert into public.salary_checks (payslip_id, status) values ('60000000-0000-4000-8000-0000000000e2', 'waiting')"], [B, take(1001)]]), /W:hold money/);
  // stopped after the checks: no money is given
  assert.throws(() => act364([[B, take(500)], freeze, [B, paid364()]]), /FROZEN. No withdrawal/);
  assert.match(act364([[B, take(500)], [B, `select public.salary_account_hold('${EMP}', true, 'because')`], ["", "update public.salary_holds set held_at = clock_timestamp()"], [B, paid364()], ["", `select 'N:' || count(*) from public.salary_payments where employee_id = '${EMP}'`]]), /P:hold\nN:0/);
  // a frozen account still gets its monthly salary; it stays in the account until the freeze is lifted
  const give = `select 'S:' || net_pay from public.issue_payslip('{"employee_id":"${EMP}","pay_type":"salary","basic_pay":"700","period_month":"2026-12-01"}')`;
  assert.match(act364([freeze, [B, give]]), /S:700.00/);
  assert.throws(() => act364([[HR, take(500)]]), /Scan the QR code/);
  assert.throws(() => act364([[B, take(9000)], [HR, free]]), /Only the Director/);
  assert.throws(() => act364([[HR, `select public.salary_account_hold('${EMP}', true, 'because')`]]), /Only the Director/);
  assert.throws(() => act364([[B, take(500)], [HR, "update public.salary_withdrawals set status = 'paid'"]]), /permission denied/);
  assert.throws(() => act364([[U.shop, take(500)]]), /Not allowed/);
});
test("364: a blacklisted employee: the Director withdraws the full amount once, then 0; no new salary", { skip }, () => {
  const B = U.boss, block = ["", asSystem(`insert into public.block_records (no, src, src_id, person, reason, details, status, decided_at) values ('BL-T1', 'employee', '${EMP}', 'X', 'THEFT', 'details', 'applied', now());
    update public.employee_cards set status = 'blacklisted' where employee_id = '${EMP}'; update public.employees set frozen_at = now(), status = 'inactive' where id = '${EMP}'`)];
  const give = `select public.issue_payslip('{"employee_id":"${EMP}","pay_type":"salary","basic_pay":"700","period_month":"2026-12-01"}')`, list = `select 'L:' || (x ->> 'status') || ' ' || (x ->> 'balance') from jsonb_array_elements(public.blacklist_employees()) x where x ->> 'id' = '${EMP}'`;
  const out = act364([block, [B, list], [B, take(6000)], [B, paid364()], [B, list]]);
  assert.match(out, /L:applied 6000.00\nW:ready ok\nP:paid\nL:applied 0.00/);
  assert.throws(() => act364([block, [B, take(500)]]), /Only the full amount of PHP 6,000.00/);
  assert.throws(() => act364([[B, take(500)], block, [B, paid364()]]), /Only the full amount/);
  assert.throws(() => act364([block, [B, take(6000, "Cash", "EOID-2026-77")]]), /not found/);
  assert.throws(() => act364([block, [B, give]]), /Blacklisted. No new salary/);
  assert.match(act364([block, [B, `select public.salary_account_hold('${EMP}', true, 'because')`], [B, take(6000)]]), /W:hold stop/);
  assert.throws(() => act364([[B, take(6000)], block, [HR, paid364()]]), /Only the Director/);
  assert.throws(() => act364([[HR, "select public.blacklist_employees()"]]), /Only EMON HASAN/);
});
test("364: the old way to pay leaves the money that is set aside; a deleted payment leaves matching records", { skip }, () => {
  const B = U.boss, old = (n) => `reset role; select 'O:' || amount from public.pay_salary('60000000-0000-4000-8000-0000000000e1', ${n}, null, 'Cash', null, null, '')`;
  assert.throws(() => act364([[B, take(600)], [B, old(500)]]), /PHP 600.00 of this salary is set aside/);
  assert.match(act364([[B, take(600)], [B, old(400)]]), /O:400.00/);
  assert.throws(() => act364([[B, `select public.salary_account_hold('${EMP}', true, 'because')`], [B, old(5)]]), /on hold/);
  assert.match(act364([[B, take(600)], [B, paid364()], [B, `select public.delete_salary_payment(${W})`], ["", `select 'D:' || status from public.salary_withdrawals where id = ${W}`], [B, take(600)]]), /D:cancelled\nW:ready ok/);
  // the employee sees the own ones, not what is on hold
  const mine = ["", asSystem(`update public.employees set profile_id = '${U.shop}' where id = '${EMP}'`)], see = [U.shop, "select 'M:' || count(*) from public.salary_withdrawals"];
  assert.match(act364([mine, [B, take(600)], see]), /M:1/); assert.match(act364([mine, [B, take(9000)], see]), /M:0/); assert.match(act364([[B, take(600)], see]), /M:0/);
});

// SQL 366: edit until VERIFIED, then locked for everybody; a mistake after that is a new credit or debit
const S1 = "60000000-0000-4000-8000-0000000000e1", S2 = "60000000-0000-4000-8000-0000000000e2";
const sums = (k) => ["", `select '${k}:' || string_agg(coalesce(p.method, '-') || ' ' || s.payslip_no || ' ' || p.amount, ', ' order by p.created_at, s.payslip_no) from public.salary_payments p join public.payslips s on s.id = p.payslip_id where p.employee_id = '${EMP}'`];
const bal = (k) => ["", `select '${k}:' || private.salary_balance('${EMP}')`];
test("366: before Verified the Director edits with a reason, checked again and written down; then it is locked", { skip }, () => {
  const B = U.boss, edit = (n, why = "typed wrong", how = "Cash", ref = "null") => `select public.salary_edit_debit(${W}, ${n}, public.manila_today(), '${how}', ${ref}, null, '${why}') is not null`, verify = (i) => `select 'V:' || public.salary_verify(array[${i}]::uuid[])`;
  const credit = (n, why = "typed wrong") => `select 'E:' || net_pay from public.salary_edit_credit('${S2}', '{"pay_type":"salary","period_month":"2026-11-01","basic_pay":"${n}"}', '${why}')`;
  const paid = [[B, take(500)], [B, paid364()]];
  assert.match(act364([...paid, [B, edit(1500)], sums("P"), ["", `select 'K:' || w.status || ' ' || w.amount || ' ' || jsonb_array_length(w.parts) || ' ' || bool_or(p.id = w.id) || ' ' || (select count(*) from public.salary_edits) from public.salary_withdrawals w, public.salary_payments p group by w.id`],
    [B, edit(200)], sums("Q"), bal("L")]), /P:CASH PS-W1 1000.00, CASH PS-W2 500.00\nK:paid 1500.00 2 true 1\nt\nQ:CASH PS-W1 200.00\nL:5800.00/);
  assert.throws(() => act364([...paid, [B, edit(6000.01)]]), /Only PHP 6,000.00 can be withdrawn/);
  assert.throws(() => act364([...paid, [B, edit(600, "")]]), /Write the reason/); assert.throws(() => act364([...paid, [HR, edit(600)]]), /Only the Director/);
  assert.throws(() => act364([...paid, [B, edit(600, "other way", "GCash")]]), /reference no/);
  assert.throws(() => act364([...paid, ["", asSystem(`update public.employees set frozen_at = now() where id = '${EMP}'`)], [B, edit(600)]]), /FROZEN. No edit/);
  assert.match(act364([[B, credit(5200)], bal("L")]), /E:5200.00\nL:6200.00/);
  assert.throws(() => act364([[B, take(1500)], [B, credit(499)]]), /PHP 500.00 of this salary is withdrawn or set aside/);
  // verified: no edit and no delete, for the Director too
  for (const sql of [edit(600), `select public.delete_salary_payment(${W})`]) assert.throws(() => act364([...paid, [B, verify(W)], [B, sql]]), /Verified. It cannot be changed or deleted/);
  for (const sql of [credit(5200), `select public.delete_record('payslips', '${S2}')`, `select public.allow_record_change(); delete from public.payslips where id = '${S2}'`]) assert.throws(() => act364([[B, verify(`'${S2}'`)], [B, sql]]), /Verified|permission denied/);
  assert.match(act364([[B, take(1500)], [B, paid364()], [B, verify(W)]]), /V:2/, "both payments of the withdrawal");
  assert.throws(() => act364([[HR, verify(`'${S2}'`)]]), /Only the Director/);
});
test("366: a correction is a new credit or debit; what is not in the account goes off the next salary", { skip }, () => {
  const B = U.boss, verify = (i) => [B, `select 'V:' || public.salary_verify(array[${i}]::uuid[])`], fix = (of, kind, n) => [B, `select 'F:' || kind || ' ' || taken from public.salary_correct(${of}, '${kind}', ${n}, 'counted wrong')`];
  const give = (who = B) => [who, `select 'S:' || net_pay from public.issue_payslip('{"employee_id":"${EMP}","pay_type":"salary","basic_pay":"700","period_month":"2026-12-01"}')`];
  assert.throws(() => act364([fix(`'${S2}'`, "debit", 100)]), /not verified yet/);
  assert.match(act364([verify(`'${S2}'`), fix(`'${S2}'`, "debit", 1200), sums("P"), bal("L")]), /F:debit 1200.00\nP:CORRECTION PS-W1 1000.00, CORRECTION PS-W2 200.00\nL:4800.00/);
  // everything is withdrawn: the overpaid 900 goes off the next salaries
  const empty = [[B, take(6000)], [B, paid364()], verify(`'${S2}'`), fix(`'${S2}'`, "debit", 900)], open = ["", "select 'O:' || sum(amount - taken) from public.salary_fixes"];
  assert.match(act364([...empty, bal("L"), give(), bal("M"), open]), /F:debit 0.00\nL:0.00\nS:700.00\nM:0.00\nO:200.00/);
  // a salary of the staff: only after the approval
  assert.match(act364([...empty, give(HR), open, [B, "select private_ok from (select 1 private_ok) x"], ["", `select set_config('request.jwt.claims', '{"sub":"${B}"}', true); select private.salary_decide((select id from public.payslips where period_month = '2026-12-01' and employee_id = '${EMP}'), true, null)`], open]), /O:900.00[^]*O:200.00/);
  assert.match(act364([[B, take(500)], [B, paid364()], verify(W), fix(W, "credit", 100), bal("L"), ["", `select 'N:' || notes from public.payslips where pay_type = 'other' and employee_id = '${EMP}'`]]), /F:credit 0.00\nL:5600.00\nN:CORRECTION OF SP-\d+-\d+ · counted wrong/);
  // the Budget: only money that really went out
  const spent = (k) => [B, `select '${k}:' || coalesce((select sum(v) from (select (m -> 'salaries')::numeric v from jsonb_path_query(public.business_numbers(), '$.**') m where jsonb_typeof(m) = 'object' and m ? 'salaries') x), 0)`];
  const out = act364([[B, take(500)], [B, paid364()], spent("A"), verify(`'${S2}'`), fix(`'${S2}'`, "debit", 300), spent("B"), verify(W), fix(W, "debit", 40), spent("C"), fix(W, "credit", 100), spent("D")]), at_ = (k) => Number(out.match(new RegExp(`${k}:(-?[\\d.]+)`))[1]);
  assert.equal(at_("B"), at_("A")); assert.ok(at_("C") - at_("B") >= 40, out); assert.ok(at_("D") < at_("C"), out);
  assert.throws(() => act364([verify(`'${S2}'`), [HR, `select public.salary_correct('${S2}', 'debit', 5, 'because')`]]), /Only the Director/);
  assert.throws(() => act364([[B, "update public.salary_fixes set amount = 1"]]), /permission denied/);
});

// SQL 371: the rights behind the rules
test("371: a visitor has no right on a table, and a login cannot empty one", { skip }, () => {
  const rights = (who, kind) => run(at(NAME), `select coalesce(string_agg(distinct table_name, ',' order by table_name), '') from information_schema.role_table_grants where table_schema = 'public' and grantee = '${who}' ${kind}`).trim();
  assert.equal(rights("anon", ""), "company_settings,job_positions,office_hours"); assert.equal(rights("anon", "and privilege_type <> 'SELECT'"), "");
  assert.equal(rights("authenticated", "and privilege_type in ('TRUNCATE', 'TRIGGER', 'REFERENCES')"), "");
  assert.match(run(at(NAME), "begin; create table public.t371 (a int); set local role anon; do $x$ begin perform 1 from public.t371; exception when insufficient_privilege then perform set_config('t.r', 'NO', true); end $x$; select current_setting('t.r', true); rollback"), /NO/);
});
test("371: a salary is paid only with the checks, and not by its owner", { skip }, () => {
  const B = U.boss, own = ["", asSystem(`update public.employees set profile_id = '${HR}' where id = '${EMP}'`)];
  assert.throws(() => act364([[B, "select public.pay_salary('60000000-0000-4000-8000-0000000000e1', 5, null, 'Cash', null, null, '')"]]), /permission denied/);
  assert.throws(() => act364([own, [B, take(600)], [HR, paid364()]]), /your own salary/);
  assert.match(act364([own, [B, take(600)], [B, paid364()]]), /P:paid/); assert.match(act364([[B, take(600)], [HR, paid364()]]), /P:paid/);
});

// SQL 368: an advance comes off the salary by itself and is linked; one running REFERENCE for credits and debits; a locked Account No
const say = (k, sql) => ["", `select '${k}:' || coalesce((${sql})::text, '-')`];
const give368 = (type, month, n, more = "") => `select 'S:' || net_pay || ' ' || advance_deduction from public.issue_payslip('{"employee_id":"${EMP}","pay_type":"${type}","${type === "advance" ? "advance_amount" : "basic_pay"}":"${n}","period_month":"${month}-01"${more}}')`;
const slipOf = (type, month) => `(select id from public.payslips where employee_id = '${EMP}' and pay_type = '${type}' and period_month = '${month}-01' order by created_at desc, payslip_no desc limit 1)`;
const links = (k) => say(k, `select string_agg(a.period_month || ' ' || coalesce(s.period_month::text, 'old') || ' ' || c.amount, ', ' order by s.period_month, a.period_month, c.amount) from public.salary_advance_cuts c join public.payslips a on a.id = c.advance_id left join public.payslips s on s.id = c.salary_id where c.employee_id = '${EMP}'`);
test("368: an advance comes off the salary of its month by itself, typed or not, and is linked", { skip }, () => {
  const B = U.boss, adv = (m, n) => [B, give368("advance", m, n)], pay = (m, n, more) => [B, give368("salary", m, n, more)];
  const edit = (id, data, why = "typed wrong") => [B, `select 'E:' || net_pay || ' ' || advance_deduction from public.salary_edit_credit(${id}, '${data}', '${why}')`];
  assert.match(act364([adv("2026-12", 5000), pay("2026-12", 15000, ',"advance_deduction":"1"'), links("L"), bal("B")]), /S:5000.00 0.00\nS:10000.00 5000.00\nL:2026-12-01 2026-12-01 5000.00\nB:21000.00/, "15,000 - 5,000 = 10,000");
  assert.match(act364([adv("2026-12", 2000), adv("2026-12", 1000), adv("2027-01", 700), pay("2026-12", 15000), pay("2027-01", 15000)]), /S:12000.00 3000.00\nS:14300.00 700.00/, "several; one of a later month waits");
  assert.match(act364([adv("2026-12", 20000), pay("2026-12", 15000), say("D", `select status || ' ' || balance from public.payslip_balances where id = ${slipOf("salary", "2026-12")}`), pay("2027-01", 15000), links("L")]), /S:0.00 15000.00\nD:paid 0.00\nS:10000.00 5000.00\nL:2026-12-01 2026-12-01 15000.00, 2026-12-01 2027-01-01 5000.00/, "more than the salary");
  assert.match(act364([pay("2026-12", 15000), adv("2026-12", 500), pay("2027-01", 15000)]), /S:15000.00 0.00\nS:500.00 0.00\nS:14500.00 500.00/, "after the salary: the next one");
  assert.match(act364([adv("2026-12", 5000), [B, give368("bonus", "2026-12", 0, ',"bonus":"900","advance_deduction":"300"')], pay("2026-12", 15000)]), /S:900.00 0.00\nS:10000.00 5000.00/, "a bonus keeps its amount");
  // an edit: the deduction follows, is never typed, and the advance can't go below what is taken off
  const both = [adv("2026-12", 5000), pay("2026-12", 15000)], data = (n, x = "") => `{"pay_type":"salary","period_month":"2026-12-01","basic_pay":"${n}"${x}}`, ad = (n) => `{"pay_type":"advance","period_month":"2026-12-01","advance_amount":"${n}"}`;
  assert.match(act364([...both, edit(slipOf("salary", "2026-12"), data(15000, ',"advance_deduction":"1","notes":"x"')), edit(slipOf("salary", "2026-12"), data(3000)), edit(slipOf("salary", "2026-12"), data(16000)), links("L")]), /E:10000.00 5000.00\nE:0.00 3000.00\nE:11000.00 5000.00\nL:2026-12-01 2026-12-01 5000.00/);
  assert.match(act364([...both, edit(slipOf("salary", "2026-12"), `{"pay_type":"other","period_month":"2026-12-01","basic_pay":"15000"}`), links("L")]), /E:15000.00 0.00\nL:-/);
  assert.throws(() => act364([...both, edit(slipOf("advance", "2026-12"), ad(4000))]), /PHP 5,000.00 of this advance is deducted already \(PS-[^)]+\)/);
  assert.match(act364([...both, edit(slipOf("advance", "2026-12"), ad(6000)), pay("2027-01", 15000)]), /S:14000.00 1000.00/);
  assert.throws(() => act364([...both, ["", `select set_config('request.jwt.claims', '{"sub":"${B}"}', true); select set_config('eo.allow_change', 'on', true); delete from public.payslips where id = ${slipOf("advance", "2026-12")}`]]), /deducted from PS-\S+ already. It stays/);
  // verified and corrected
  const ok = (i) => [B, `select 'V:' || public.salary_verify(array[${i}]::uuid[])`], fix = (of, kind, n) => [B, `select 'F:' || kind from public.salary_correct(${of}, '${kind}', ${n}, 'counted wrong')`];
  assert.match(act364([adv("2026-12", 5000), ok(slipOf("advance", "2026-12")), fix(slipOf("advance", "2026-12"), "debit", 1000), pay("2026-12", 15000)]), /S:11000.00 4000.00/);
  assert.throws(() => act364([...both, ok(slipOf("advance", "2026-12")), fix(slipOf("advance", "2026-12"), "debit", 1000)]), /deducted from the salary already/);
  // an advance of the staff waits for the Director: not taken off before the yes
  assert.match(act364([[HR, give368("advance", "2026-12", 5000)], pay("2026-12", 15000)]), /S:15000.00 0.00/);
  assert.throws(() => act364([[HR, `insert into public.salary_advance_cuts (employee_id, advance_id, amount) values ('${EMP}', '${S1}', 1)`]]), /permission denied/);
});
test("368: every credit and debit gets the next REFERENCE of the year, once; a withdrawal from two salaries has one", { skip }, () => {
  const B = U.boss, yr = new Date(Date.now() + 288e5).getUTCFullYear(), refs = (k) => say(k, `select string_agg(m.kind || ' ' || (m.n - b.n0) || case when m.lead then '' else 'p' end, ', ' order by m.n, m.lead desc) from private.money_ref m, (select coalesce(max(n) filter (where at < now()), 0) n0 from private.money_ref where year = ${yr}) b where m.at >= now()`);
  assert.match(act364([[B, give368("bonus", "2026-12", 0, ',"bonus":"500"')], [B, take(1000)], [B, paid364()], [B, give368("bonus", "2026-12", 0, ',"bonus":"1"')], refs("R")]), /R:credit 1, debit 2, credit 3/);
  const two = [[B, take(1500)], [B, paid364()]];
  assert.match(act364([...two, refs("R"), [B, `select public.salary_edit_debit(${W}, 500, public.manila_today(), 'Cash', null, null, 'typed wrong') is not null`], [B, `select public.salary_edit_debit(${W}, 2000, public.manila_today(), 'Cash', null, null, 'typed wrong') is not null`], refs("Q"),
    [B, `select 'M:' || (public.money_refs(array[${W}]) ->> ${W}::text)`]]), new RegExp(`R:debit 1, debit 1p\\nt\\nt\\nQ:debit 1, debit 1p(, debit 1p)?\\nM:${yr}-\\d{5}`));
  const find = (who) => [who, `select 'F:' || (public.money_ref_find((select split_part(public.money_refs(array['${S1}', ${W}]) ->> ${W}::text, '-', 2)::int), ${yr}) -> 0 ->> 'id' = ${W}::text)`];
  assert.match(act364([...two, find(B)]), /F:true/);
  assert.match(act364([["", `select 'N:' || private.money_ref_give('${S1}', 'credit', '2099-01-05') || private.money_ref_give('${S2}', 'debit', '2099-01-06') || private.money_ref_give('${S1}', 'credit', '2099-02-05') || private.money_ref_give('${EMP}', 'credit', '2100-01-01')`]]), /N:1211/, "from 1 again each year");
  assert.throws(() => act364([[B, "select * from private.money_ref"]]), /permission denied/);
});
test("368: every employee has an Account No that nobody can change; 20000, the year, 01, 02 and on", { skip }, () => {
  const B = U.boss;
  assert.match(act364([["", `select 'G:' || string_agg(private.account_give(gen_random_uuid(), '2099-03-01'), ',') from generate_series(1, 100) g(i) where i in (1, 2, 99, 100) or private.account_give(md5(i::text)::uuid, '2099-03-01') is null`]]), /G:200009901,200009902,200009999,2000099100/);
  for (const sql of ["update public.employee_accounts set account_no = '1'", "delete from public.employee_accounts"]) { assert.throws(() => act364([["", `select private.account_give('${EMP}')`], ["", sql]]), /locked/); assert.throws(() => act364([[B, sql]]), /permission denied/); }
  assert.match(act364([["", `insert into public.employees (id, first_name, last_name, email, approval_status) values ('91000000-0000-4000-8000-000000000077', 'NEW', 'ONE', 'new@example.test', 'pending')`], say("P", "select account_no from public.employee_accounts where employee_id = '91000000-0000-4000-8000-000000000077'"),
    ["", "alter table public.employees disable trigger user; alter table public.employees enable trigger ab_account_approved; update public.employees set approval_status = 'approved' where id = '91000000-0000-4000-8000-000000000077'"], say("Q", "select account_no ~ '^20000\\d{4}$' from public.employee_accounts where employee_id = '91000000-0000-4000-8000-000000000077'")]), /P:-[^]*Q:true/);
});
test("368: GCash or bank goes only to the saved account; it is changed only by the Director and stays with the withdrawal", { skip }, () => {
  const B = U.boss, save = (who, kind, n, holder = "ana  cruz", bank = "null") => [who, `select 'A:' || public.employee_pay_account_save('${EMP}', '${kind}', '${n}', '${holder}', ${bank})::text`], see = (who, k) => [who, `select '${k}:' || public.employee_pay_accounts('${EMP}')::text`];
  const to = (way) => [B, take(1000).replace(/'cash'/i, `'${way}'`)], kept = (who, k) => [who, `select '${k}:' || (select string_agg(v ->> 'number', ',') from jsonb_each(public.salary_withdrawal_accounts((select array_agg(id) from public.salary_withdrawals))) x(i, v))`];
  assert.notEqual(to("GCash")[1], take(1000), "the way is changed");
  assert.throws(() => act364([to("GCash")]), /No GCash account is saved/);
  assert.throws(() => act364([save(B, "gcash", "09170000001"), to("Bank Transfer")]), /No bank account is saved/);
  const r = act364([save(HR, "gcash", "+63 917 000 0001"), save(HR, "bank", "0012-3456-78", "ANA CRUZ", "'bdo'"), see(HR, "H"), see(B, "B"), to("GCash"), save(B, "gcash", "09180000002"), kept(B, "K"), see(B, "C")]);
  assert.match(r, /H:.*"\*{7}0001".*/); assert.match(r, /B:.*"ANA CRUZ".*"09170000001"/); assert.match(r, /B:.*"BDO"/); assert.match(r, /K:09170000001\n/, "the old number stays"); assert.match(r, /C:.*09180000002/);
  assert.throws(() => act364([save(HR, "gcash", "09170000001"), save(HR, "gcash", "09990000009")]), /Only the Director/);
  assert.throws(() => act364([save(B, "gcash", "0917")]), /11 digits/); assert.throws(() => act364([save(B, "bank", "123456")]), /Enter the bank/);
  assert.throws(() => act364([[B, "select * from public.employee_pay_accounts"]]), /permission denied/); assert.throws(() => act364([[B, "select * from public.salary_withdrawal_accounts"]]), /permission denied/);
});
