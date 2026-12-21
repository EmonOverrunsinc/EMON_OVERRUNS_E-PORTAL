// Balances and the oldest-first order of payments, as the portal works them out in the browser:
// recordAt (public/modules11.js, what EVA and the Gate Pass rule read) and the Gate Pass check (public/modules8.js).
// The order: a credit or return on an invoice and a payment linked to an invoice pay that invoice first; all the rest of the
// money pays the opening balance first, then the oldest invoices.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadPortal } from "./load-portal.mjs";

const { E } = loadPortal(["modules8.js", "modules11.js"], { extra: { "modules8.js": "E._gate = { gateCheck, analyse };" } });
const { recordAt } = E.gateAI;
const { gateCheck, analyse } = E._gate;

const cust = (extra = {}) => ({ id: "c1", status: "active", application_date: "2026-01-05", opening_balance: 1000, credit_limit: null, ...extra });
const inv = (id, date, amount, extra = {}) => ({ id, invoice_no: `INV-${id}`, invoice_date: date, total_amount: amount, payment_terms: "30 DAYS", ...extra });
const pay = (id, date, amount, links = []) => ({ id, paid_date: date, amount, payment_links: links });
const link = (invoice_id, amount, extra = {}) => ({ invoice_id, amount, removed_at: null, ...extra });
const memo = (id, extra) => ({ id, status: "approved", approved_at: "2026-02-20T02:00:00Z", requested_action: "credit", request_amount: 100, ...extra });
const close = (a, b, msg) => assert.ok(Math.abs(a - b) < 0.005, `${msg ?? ""} expected ${b}, got ${a}`);

// two invoices, 30 days each: INV-1 (Jan 10, 5,000, due Feb 9) and INV-2 (Feb 10, 3,000, due Mar 12)
const INVS = [inv("1", "2026-01-10", 5000), inv("2", "2026-02-10", 3000)];

test("balance = opening balance + invoices − payments", () => {
  const r = recordAt(cust(), { invs: INVS, pays: [pay("p1", "2026-03-01", 4000)] }, "2026-03-20");
  close(r.bal, 1000 + 8000 - 4000);
  close(r.invoiced, 8000);
});

test("a payment not linked to an invoice pays the opening balance first, then the oldest invoice", () => {
  const r = recordAt(cust(), { invs: INVS, pays: [pay("p1", "2026-03-01", 4000)] }, "2026-03-20");
  // 1,000 to the opening balance, 3,000 to INV-1 (2,000 still owed), nothing to INV-2
  assert.equal(r.nOver, 2, "both invoices are past due and not fully paid");
  close(r.overAmt, 2000 + 3000);
  assert.equal(r.oldest, 39, "INV-1 was due Feb 9: 39 days late on Mar 20");
  assert.equal(r.paidN, 0);
});

test("when the money covers everything, each invoice is dated paid on the payment that finished it", () => {
  const r = recordAt(cust(), { invs: INVS, pays: [pay("p1", "2026-02-01", 6000), pay("p2", "2026-03-25", 3000)] }, "2026-04-01");
  // p1: 1,000 opening + 5,000 INV-1 (paid Feb 1, on time); p2: INV-2 (paid Mar 25, after its Mar 12 due date)
  assert.equal(r.paidN, 2);
  assert.equal(r.onTime, 1);
  assert.equal(r.nOver, 0);
  close(r.bal, 0);
  assert.equal(r.avgDays, Math.round((22 + 43) / 2), "INV-1 took 22 days, INV-2 43 days");
});

test("a payment linked to an invoice pays that invoice first, even when an older one is unpaid", () => {
  const r = recordAt(cust(), { invs: INVS, pays: [pay("p1", "2026-02-15", 3000, [link("2", 3000)])] }, "2026-03-20");
  assert.equal(r.paidN, 1, "INV-2 is paid");
  assert.equal(r.onTime, 1);
  assert.equal(r.nOver, 1, "INV-1 (older) is still owed in full");
  close(r.overAmt, 5000);
});

test("what a link leaves over (link above the invoice, or the unlinked part of the payment) pays the oldest-first order", () => {
  // 4,500 paid: 3,500 linked to INV-2 (only 3,000 owed), 1,000 not linked → 1,500 free: 1,000 opening, 500 INV-1
  const r = recordAt(cust(), { invs: INVS, pays: [pay("p1", "2026-02-15", 4500, [link("2", 3500)])] }, "2026-03-20");
  close(r.overAmt, 4500, "INV-1 still owes 4,500");
  close(r.bal, 1000 + 8000 - 4500);
});

test("a removed link does not count: the money goes the oldest-first way", () => {
  const r = recordAt(cust(), { invs: INVS, pays: [pay("p1", "2026-02-15", 3000, [link("2", 3000, { removed_at: "2026-02-16T00:00:00Z" })])] }, "2026-03-20");
  // 1,000 opening, 2,000 INV-1 → INV-1 owes 3,000, INV-2 owes 3,000
  close(r.overAmt, 6000);
  assert.equal(r.paidN, 0);
});

test("records after the day asked about are left out", () => {
  const recs = { invs: [...INVS, inv("3", "2026-04-01", 9999)], pays: [pay("p1", "2026-03-01", 4000), pay("p2", "2026-03-30", 500)] };
  const r = recordAt(cust(), recs, "2026-03-20");
  close(r.bal, 5000);
  assert.equal(r.nInv, 2);
});

test("credits: one on an invoice pays that invoice; one not on an invoice pays the oldest-first order", () => {
  const memos = [
    memo("m1", { invoice_id: "2", request_amount: 3000 }),          // pays INV-2 in full
    memo("m2", { request_amount: 1000 }),                           // free: pays the opening balance
  ];
  const r = recordAt(cust(), { invs: INVS, memos, pays: [] }, "2026-03-20");
  close(r.bal, 1000 + 8000 - 4000);
  assert.equal(r.paidN, 1, "INV-2 is paid by its credit");
  close(r.overAmt, 5000, "INV-1 untouched: the free credit went to the opening balance");
});

test("only approved credits, and only from the day they were approved", () => {
  const memos = [memo("ok", { request_amount: 200 }), memo("wait", { status: "pending", request_amount: 999 }),
    memo("late", { approved_at: "2026-04-01T02:00:00Z", request_amount: 999 }), memo("refund", { requested_action: "refund", request_amount: 999 })];
  const r = recordAt(cust(), { invs: INVS, memos, pays: [] }, "2026-03-20");
  close(r.bal, 9000 - 200);
});

test("returns are counted as returned", () => {
  const r = recordAt(cust(), { invs: INVS, memos: [memo("r", { invoice_id: "1", is_return: true, request_amount: 700 })] }, "2026-03-20");
  close(r.returned, 700);
  close(r.bal, 9000 - 700);
});

test("charges add to the balance; a reduce adjustment takes off and pays the oldest-first order", () => {
  const letters = [
    { status: "applied", applied_at: "2026-02-01T01:00:00Z", subject_type: "charge", amount: 400 },
    { status: "applied", applied_at: "2026-02-01T01:00:00Z", subject_type: "settlement", adjust_type: "add", amount: 100 },
    { status: "applied", applied_at: "2026-02-02T01:00:00Z", subject_type: "settlement", adjust_type: "reduce", amount: 1500 },
    { status: "approved", applied_at: null, subject_type: "charge", amount: 999 },
  ];
  const r = recordAt(cust(), { invs: INVS, letters, pays: [] }, "2026-03-20");
  close(r.charges, 500);
  close(r.bal, 1000 + 8000 + 500 - 1500);
  close(r.overAmt, 4500 + 3000, "1,500: 1,000 to the opening balance, 500 to INV-1; INV-2 owed in full");
});

test("an invoice with no due date is never overdue", () => {
  const r = recordAt(cust({ opening_balance: 0 }), { invs: [inv("1", "2026-01-10", 5000, { payment_terms: null })] }, "2026-12-19");
  assert.equal(r.nOver, 0);
});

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
