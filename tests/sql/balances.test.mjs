// The server's own balances: public.invoice_balances (what each invoice is paid, its balance, PAID / PARTIAL / UNPAID and
// due date) and public.customer_balances (the account's balance due), built from the project's SQL files (see setup.mjs).
// Needs DATABASE_URL (an empty PostgreSQL database); without it these tests are skipped.
import { test, before } from "node:test";
import assert from "node:assert/strict";
import { DB, psql, resetDb } from "./setup.mjs";

const skip = DB ? false : "DATABASE_URL is not set (an empty PostgreSQL database for the tests)";
before(() => { if (DB) resetDb(); });

const C = "00000000-0000-0000-0000-00000000000c";
const I1 = "00000000-0000-0000-0000-0000000000a1", I2 = "00000000-0000-0000-0000-0000000000a2";
const P1 = "00000000-0000-0000-0000-0000000000b1", P2 = "00000000-0000-0000-0000-0000000000b2";
// a customer with an opening balance of 1,000 (Jan 5) and two invoices: INV-1 Jan 10 5,000 and INV-2 Feb 10 3,000 (30 days)
const BASE = `
insert into public.customers (id, account_no, opening_balance, application_date) values ('${C}', 'EO-0001', 1000, '2026-01-05');
insert into public.customer_invoices (id, invoice_no, customer_id, invoice_date, total_amount, payment_terms, created_at) values
  ('${I1}', 'INV-1', '${C}', '2026-01-10', 5000, '30 DAYS', '2026-01-10 09:00+08'),
  ('${I2}', 'INV-2', '${C}', '2026-02-10', 3000, '30 DAYS', '2026-02-10 09:00+08');`;
const payment = (id, date, amount) => `insert into public.payments_received (id, receipt_no, customer_id, paid_date, amount) values ('${id}', 'OR-${id.slice(-2)}', '${C}', '${date}', ${amount});`;
const link = (pay, inv, amount, removed = "null") => `insert into public.payment_links (payment_id, invoice_id, customer_id, amount, removed_at) values ('${pay}', '${inv}', '${C}', ${amount}, ${removed});`;
const memo = (amount, { inv = "null", status = "approved", off = true } = {}) =>
  `insert into public.credit_memos (customer_id, invoice_id, status, requested_action, request_amount, off_balance, approved_at) values ('${C}', ${inv === "null" ? "null" : `'${inv}'`}, '${status}', 'credit', ${amount}, ${off}, '2026-02-20');`;
const letter = (type, amount, adjust = null, status = "applied", day = "2026-02-01") =>
  `insert into public.order_letters (customer_id, status, subject_type, adjust_type, amount, applied_at) values ('${C}', '${status}', '${type}', ${adjust ? `'${adjust}'` : "null"}, ${amount}, '${day} 10:00+08');`;

// runs the records in a transaction that is undone afterwards, and returns each invoice and the account's balance
function books(...sql) {
  const out = psql(`begin;\n${BASE}\n${sql.join("\n")}
select json_build_object(
  'inv', (select json_object_agg(invoice_no, json_build_object('paid', amount_paid::float, 'balance', balance::float, 'status', pay_status,
            'returned', amount_returned::float, 'due', due_date)) from public.invoice_balances),
  'due', (select balance_due::float from public.customer_balances where customer_id = '${C}'));
rollback;`);
  return JSON.parse(out.trim().split("\n").filter(Boolean).pop());
}
const inv = (b, no) => { const { paid, balance, status } = b.inv[no]; return { paid, balance, status }; };

test("nothing paid: every invoice is UNPAID; the balance due is opening + invoices", { skip }, () => {
  const b = books();
  assert.deepEqual(inv(b, "INV-1"), { paid: 0, balance: 5000, status: "unpaid" });
  assert.equal(b.due, 9000);
});

test("a payment not linked to an invoice pays the opening balance first, then the oldest invoice", { skip }, () => {
  const b = books(payment(P1, "2026-03-01", 4000));
  assert.deepEqual(inv(b, "INV-1"), { paid: 3000, balance: 2000, status: "partial" });
  assert.deepEqual(inv(b, "INV-2"), { paid: 0, balance: 3000, status: "unpaid" });
  assert.equal(b.due, 5000);
});

test("a payment linked to an invoice pays that invoice, even when an older one is unpaid", { skip }, () => {
  const b = books(payment(P1, "2026-02-15", 3000), link(P1, I2, 3000));
  assert.deepEqual(inv(b, "INV-2"), { paid: 3000, balance: 0, status: "paid" });
  assert.deepEqual(inv(b, "INV-1"), { paid: 0, balance: 5000, status: "unpaid" });
  assert.equal(b.due, 6000);
});

test("the unlinked part of a linked payment goes the oldest-first way", { skip }, () => {
  // 4,500 paid, 3,000 of it linked to INV-2: the other 1,500 pays the opening balance (1,000) and INV-1 (500)
  const b = books(payment(P1, "2026-02-15", 4500), link(P1, I2, 3000));
  assert.deepEqual(inv(b, "INV-1"), { paid: 500, balance: 4500, status: "partial" });
  assert.deepEqual(inv(b, "INV-2"), { paid: 3000, balance: 0, status: "paid" });
});

test("a removed link does not count", { skip }, () => {
  const b = books(payment(P1, "2026-02-15", 3000), link(P1, I2, 3000, "'2026-02-16'"));
  assert.deepEqual(inv(b, "INV-1"), { paid: 2000, balance: 3000, status: "partial" });
  assert.deepEqual(inv(b, "INV-2"), { paid: 0, balance: 3000, status: "unpaid" });
});

test("paying more than owed: the newest invoice shows the overpayment as a negative balance", { skip }, () => {
  const b = books(payment(P1, "2026-03-01", 6000), payment(P2, "2026-03-20", 4000));
  assert.deepEqual(inv(b, "INV-1"), { paid: 5000, balance: 0, status: "paid" });
  assert.deepEqual(inv(b, "INV-2"), { paid: 4000, balance: -1000, status: "paid" });
  assert.equal(b.due, -1000);
});

test("an approved credit or return on an invoice pays that invoice first", { skip }, () => {
  const b = books(memo(700, { inv: I2 }), payment(P1, "2026-03-01", 1000));
  assert.equal(b.inv["INV-2"].returned, 700);
  assert.deepEqual(inv(b, "INV-2"), { paid: 0, balance: 2300, status: "partial" });
  assert.deepEqual(inv(b, "INV-1"), { paid: 0, balance: 5000, status: "unpaid" }, "the 1,000 payment went to the opening balance");
  assert.equal(b.due, 9000 - 700 - 1000);
});

test("a credit not on an invoice pays the oldest-first way", { skip }, () => {
  const b = books(memo(1500));
  assert.deepEqual(inv(b, "INV-1"), { paid: 500, balance: 4500, status: "partial" });
  assert.equal(b.due, 7500);
});

test("credits not approved, or not taken off the balance (refund, cash), do not count", { skip }, () => {
  const b = books(memo(999, { status: "pending" }), memo(999, { status: "rejected" }), memo(999, { off: false }), memo(999, { inv: I1, off: false }));
  assert.deepEqual(inv(b, "INV-1"), { paid: 0, balance: 5000, status: "unpaid" });
  assert.equal(b.due, 9000);
});

test("an additional charge is owed from its day, in date order with the invoices", { skip }, () => {
  // charge of 400 applied Feb 1 (after INV-1, before INV-2); 6,400 paid: opening 1,000, INV-1 5,000, the charge 400, INV-2 nothing
  const b = books(letter("charge", 400), payment(P1, "2026-03-01", 6400));
  assert.deepEqual(inv(b, "INV-1"), { paid: 5000, balance: 0, status: "paid" });
  assert.deepEqual(inv(b, "INV-2"), { paid: 0, balance: 3000, status: "unpaid" });
  assert.equal(b.due, 3000);
});

test("settlement adjustments: add is owed, reduce pays the oldest-first way; only applied ones count", { skip }, () => {
  const b = books(letter("settlement", 200, "add"), letter("settlement", 1500, "reduce"), letter("charge", 999, null, "approved"));
  assert.deepEqual(inv(b, "INV-1"), { paid: 500, balance: 4500, status: "partial" });
  assert.equal(b.due, 9000 + 200 - 1500);
});

test("due dates: N DAYS after the invoice; COD and PAID on the invoice day; no terms 30 days; plus any extension", { skip }, () => {
  const add = (no, terms, ext = 0) => `insert into public.customer_invoices (invoice_no, customer_id, invoice_date, total_amount, payment_terms, due_extension_days) values ('${no}', '${C}', '2026-03-01', 100, ${terms === null ? "null" : `'${terms}'`}, ${ext});`;
  const b = books(add("T15", "15 DAYS"), add("COD", "COD"), add("OLDCOD", "CASH ON DELIVERY"), add("PAID", "PAID"), add("NONE", null), add("ODD", "NEXT MONTH"), add("EXT", "15 DAYS", 15));
  const due = Object.fromEntries(["T15", "COD", "OLDCOD", "PAID", "NONE", "ODD", "EXT"].map((n) => [n, b.inv[n].due]));
  assert.deepEqual(due, { T15: "2026-03-16", COD: "2026-03-01", OLDCOD: "2026-03-01", PAID: "2026-03-01", NONE: "2026-03-31", ODD: "2026-03-31", EXT: "2026-03-31" });
});

test("invoices on the same day are paid in the order they were made", { skip }, () => {
  const b = books(`update public.customers set opening_balance = 0 where id = '${C}';
insert into public.customer_invoices (invoice_no, customer_id, invoice_date, total_amount, created_at) values
  ('SAME-B', '${C}', '2026-01-10', 100, '2026-01-10 11:00+08'), ('SAME-C', '${C}', '2026-01-10', 100, '2026-01-10 12:00+08');`,
    payment(P1, "2026-03-01", 5150));
  assert.equal(b.inv["INV-1"].status, "paid", "INV-1 was made first (9:00)");
  assert.deepEqual(inv(b, "SAME-B"), { paid: 100, balance: 0, status: "paid" });
  assert.deepEqual(inv(b, "SAME-C"), { paid: 50, balance: 50, status: "partial" });
});
