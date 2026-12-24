// The Gate Pass check and the customer analysis, as the portal works them out in the browser (public/modules8.js).
// The order: a credit or return on an invoice and a payment linked to an invoice pay that invoice first; all the rest of the
// money pays the opening balance first, then the oldest invoices.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadPortal } from "./load-portal.mjs";

const { E } = loadPortal(["modules8.js"], { extra: { "modules8.js": "E._gate = { gateCheck, analyse };" } });
const { gateCheck, analyse } = E._gate;

const cust = (extra = {}) => ({ id: "c1", status: "active", application_date: "2026-01-05", opening_balance: 1000, credit_limit: null, ...extra });
const inv = (id, date, amount, extra = {}) => ({ id, invoice_no: `INV-${id}`, invoice_date: date, total_amount: amount, payment_terms: "30 DAYS", ...extra });
const pay = (id, date, amount, links = []) => ({ id, paid_date: date, amount, payment_links: links });
const close = (a, b, msg) => assert.ok(Math.abs(a - b) < 0.005, `${msg ?? ""} expected ${b}, got ${a}`);

// ---- Gate Pass check: reads the server's balances (invoice_balances, customer_balances)
const row = (id, date, total, balance, due, pay_status) => ({ ...inv(id, date, total), balance, due_date: due, pay_status });

test("gate pass: an open account with nothing overdue and within its limit is cleared", () => {
  const g = gateCheck(cust({ credit_limit: 10000 }), { b: { balance_due: 3000 }, invs: [row("2", "2026-12-10", 3000, 3000, "2027-01-09", "unpaid")] });
  assert.equal(g.ok, true);
  assert.equal(g.reasons.length, 0);
});

test("gate pass: an overdue invoice, a balance over the limit, or a closed account stops it", () => {
  const ctx = { b: { balance_due: 12000 }, invs: [row("1", "2026-10-01", 5000, 2000, "2026-10-31", "partial"), row("2", "2026-12-10", 10000, 10000, "2027-01-09", "unpaid")] };
  const g = gateCheck(cust({ credit_limit: 10000, status: "suspended" }), ctx);
  assert.equal(g.ok, false);
  assert.equal(g.reasons.length, 3);
  close(g.owed, 2000, "only the overdue part is owed now");
  assert.equal(g.overdue.length, 1);
});

test("gate pass: a balance exactly at the limit is still within it", () => {
  assert.equal(gateCheck(cust({ credit_limit: 5000 }), { b: { balance_due: 5000 }, invs: [] }).ok, true);
  assert.equal(gateCheck(cust({ credit_limit: 5000 }), { b: { balance_due: 5000.01 }, invs: [] }).ok, false);
});

test("customer analysis: invoices are dated paid in the oldest-first order", () => {
  const invs = [row("1", "2026-01-10", 5000, 0, "2026-02-09", "paid"), row("2", "2026-02-10", 3000, 0, "2026-03-12", "paid")];
  const a = analyse(cust(), { b: { balance_due: 0 }, invs, pays: [pay("p1", "2026-02-01", 6000), pay("p2", "2026-03-25", 3000)] });
  const paidOn = Object.fromEntries([...a.rows].map((r) => [r.i.invoice_no, r.paidOn]));
  assert.deepEqual({ ...paidOn }, { "INV-1": "2026-02-01", "INV-2": "2026-03-25" });
  assert.equal(a.late.length, 1, "INV-2 was paid 13 days late");
  assert.equal(a.onTime, 50);
});

test("gate pass: an additional charge is paid before a later invoice, as on the server", () => {
  const invs = [row("1", "2026-01-10", 5000, 0, "2026-02-09", "paid"), row("2", "2026-03-10", 3000, 0, "2026-04-09", "paid")];
  const orders = [{ status: "applied", subject_type: "charge", amount: 1000, applied_at: "2026-02-01T04:00:00Z" }];
  const pays = [pay("p1", "2026-03-15", 8000), pay("p2", "2026-05-01", 1000)];
  const paidOn = (o) => analyse(cust({ opening_balance: 0 }), { b: { balance_due: 0 }, invs, pays, orders: o }).rows.map((r) => r.paidOn);
  assert.deepEqual([...paidOn([])], ["2026-03-15", "2026-03-15"]);
  assert.deepEqual([...paidOn(orders)], ["2026-03-15", "2026-05-01"]);
  assert.deepEqual([...paidOn([{ ...orders[0], applied_at: "2026-03-10T04:00:00Z" }])], ["2026-03-15", "2026-03-15"], "a charge of the same day comes after the invoice");
  assert.deepEqual([...paidOn([{ ...orders[0], status: "pending" }])], ["2026-03-15", "2026-03-15"]);
});

test("analysis: a payment also saved as a collection voucher is found once, others are left alone", () => {
  const twice = loadPortal(["modules20.js"], { extra: { "modules20.js": "E._twice = paidTwice;" } }).E._twice;
  const who = { first_name: "ANA", middle_name: "MEA", last_name: "CRUZ" };
  const p = (id, date, amount, customer_id = "c1", customers = who) => ({ id, paid_date: date, amount, customer_id, customers });
  const v = (id, date, amount, customer_id = null, received_from = "") => ({ id, cv_date: date, amount, customer_id, received_from });
  const ids = (vs, ps) => twice(vs, ps).map((x) => `${x.v.id}-${x.p.id}`).sort().join(" ");
  assert.equal(ids([v("v1", "2026-12-01", "500.00", "c1")], [p("p1", "2026-12-01", 500)]), "v1-p1");
  assert.equal(ids([v("v1", "2026-12-01", 500, "c1")], [p("p1", "2026-12-04", 500), p("p2", "2026-12-02", 500)]), "v1-p2", "the nearest date, one record once");
  assert.equal(ids([v("v1", "2026-12-01", 500, "c1")], [p("p1", "2026-12-05", 500), p("p2", "2026-12-01", 501), p("p3", "2026-12-01", 500, "c2")]), "", "too late, another amount, another customer");
  assert.equal(ids([v("v1", "2026-11-30", 500, null, "Ana M. Cruz")], [p("p1", "2026-12-01", 500)]), "v1-p1", "by the name written, also over a month's end");
  assert.equal(ids([v("v1", "2026-12-01", 500, null, "ANA REYES"), v("v2", "2026-12-01", 500, null, "")], [p("p1", "2026-12-01", 500)]), "");
});
