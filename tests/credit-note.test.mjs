// The printed CREDIT NOTE (modules20.js): what is still to pay, with everything taken off it, and the total.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadPortal } from "./load-portal.mjs";

const { E } = loadPortal(["modules.js", "modules20.js"]);
const memo = { id: "m1", memo_no: "RPT-1", memo_date: "2026-12-01", approved_at: "2026-12-02T03:00:00Z", status: "approved", request_amount: 300, requested_action: "credit", is_return: true, invoice_id: "i2", return_lines: [{ item: "A1", boxes: 1, pcs: 10, amount: 300 }],
  customers: { first_name: "ANA", last_name: "CRUZ", account_no: "A-1", application_date: "2026-10-01", opening_balance: 0 } };
const inv = (n, d, total, credits, paid) => ({ id: `i${n}`, invoice_no: `CU-${n}`, invoice_date: d, total_amount: total, amount_returned: credits, amount_paid: paid, balance: Math.round((total - credits - paid) * 100) / 100 });
const pay = (n, d, amount, to) => ({ receipt_no: `AR-${n}`, paid_date: d, amount, payment_links: to ? [{ invoice_id: to, amount }] : [] });
// CU-1 is paid; the money without an invoice (450) pays its last 200, then 250 of CU-2
const invs = [inv(1, "2026-10-05", 600, 0, 600), inv(2, "2026-11-01", 1000, 300, 350.1), inv(3, "2026-12-10", 500, 0, 0)];
const pays = [pay(1, "2026-10-10", 400, "i1"), pay(2, "2026-11-15", 450), pay(3, "2026-11-20", 100.1, "i2")];
const words = (html) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
const show = (m, i = invs, p = pays, all = [m], orders = []) => { const a = E._docs.creditAccount(m, i, p, all, orders); return { a, t: words(E._docs.creditPages(m, a).join("")), list: a.groups.map((g) => `${g.rows.map((r) => `${r.ref} ${(r.plus - r.minus) / 100}`).join(", ")} = ${g.left / 100}`) }; };

test("only the unpaid invoices are shown, each with what was taken off it", () => {
  const { a, t, list } = show(memo);
  assert.deepEqual([...list], ["CU-2 1000, AR-2 -250, AR-3 -100.1, RPT-1 -300 = 349.9", "CU-3 500 = 500"]);
  assert.equal(a.shown, a.balance);
  assert.doesNotMatch(t, /CU-1 |AR-1 /);
  assert.match(t, /AR-2 PAYMENT RECEIVED PART OF 450\.00 − 250\.00/);
  assert.match(t, /RPT-1 RETURN THIS CREDIT NOTE/);
  assert.match(t, /TOTAL 1500\.00 − 650\.10 849\.90/);
  assert.match(t, /Balance .* PHP 849\.90/);
});

test("the opening balance and a charge that are not paid yet are shown too", () => {
  const c = { ...memo, customers: { ...memo.customers, opening_balance: 50 } }, charge = { subject_type: "charge", status: "applied", applied_at: "2026-12-20T03:00:00Z", order_no: "OL-1", amount: 80 };
  // the opening balance is the oldest, so it is paid first and 50 more stays open on CU-2
  const { a, list } = show(c, [invs[0], inv(2, "2026-11-01", 1000, 300, 300.1), invs[2]], pays, [c], [charge]);
  assert.deepEqual([...list], ["CU-2 1000, AR-2 -200, AR-3 -100.1, RPT-1 -300 = 399.9", "CU-3 500 = 500", "OL-1 80 = 80"]);
  assert.equal(a.shown, a.balance);
  const alone = show({ ...c, request_amount: 20, invoice_id: null }, [], []);
  assert.deepEqual([...alone.list], ["A-1 50, RPT-1 -20 = 30"]);
});

test("a credit note of a paid invoice, or given back in cash, stands on the paper without changing the total", () => {
  const paid = { ...memo, invoice_id: "i1", request_amount: 200 };
  const one = show(paid, [inv(1, "2026-10-05", 600, 200, 400), inv(2, "2026-11-01", 1000, 0, 550.1), invs[2]]);
  assert.equal(one.a.shown, one.a.balance);
  assert.match(one.t, /RPT-1 RETURN THIS CREDIT NOTE 200\.00 ALREADY USED FOR CU-1/);
  const cash = { ...memo, is_return: false, requested_action: "refund", settle_by: "cash" };
  const two = show(cash, [invs[0], inv(2, "2026-11-01", 1000, 0, 350.1), invs[2]]);
  assert.equal(two.a.shown, two.a.balance);
  assert.match(two.t, /RPT-1 REFUND THIS CREDIT NOTE 300\.00 GIVEN BACK BY CASH/);
});

test("a customer who paid too much is shown as overpaid", () => {
  const { a, t } = show(memo, [invs[0], inv(2, "2026-11-01", 1000, 300, 700), inv(3, "2026-12-10", 500, 0, 650.1)], [...pays, pay(4, "2026-12-20", 1000)]);
  assert.equal(a.shown, a.balance);
  assert.match(t, /OVERPAID .* Overpaid .* PHP 150\.10/);
});
