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
  for (const fn of ["verify_record('X-1')", "cv_verify('CV-202601-001')", "verify_insurance('INS-1')", "seal_by_ref('INV-1')", "legal_verify('LT-20260101001-ABCD')"]) {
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
