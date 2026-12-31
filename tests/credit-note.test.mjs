// The printed CREDIT NOTE (modules20.js): every line that made the balance, and the total.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadPortal } from "./load-portal.mjs";

const { E } = loadPortal(["modules.js", "modules20.js"]);
const memo = { id: "m1", memo_no: "RPT-1", memo_date: "2026-12-01", approved_at: "2026-12-02T03:00:00Z", status: "approved", request_amount: 300, requested_action: "credit", is_return: true, invoice_id: "i1", return_lines: [{ item: "A1", boxes: 1, pcs: 10, amount: 300 }],
  customers: { first_name: "ANA", last_name: "CRUZ", account_no: "A-1", application_date: "2026-10-01", opening_balance: 50 } };
const invs = [{ id: "i1", invoice_no: "CU-1", invoice_date: "2026-11-01", total_amount: 1000, amount_returned: 300, amount_paid: 400.1, balance: 299.9 }, { id: "i2", invoice_no: "CU-2", invoice_date: "2026-12-10", total_amount: 500, amount_returned: 0, amount_paid: 0, balance: 500 }];
const pays = [{ receipt_no: "AR-1", paid_date: "2026-11-15", amount: 400.1, payment_links: [{ invoice_id: "i1", amount: 400.1 }] }];
const words = (html) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
const show = (m, i = invs, p = pays, all = [m], orders = []) => { const a = E._docs.creditAccount(m, i, p, all, orders); return { a, t: words(E._docs.creditPages(m, a).join("")) }; };

test("each line shows where the balance comes from, up to the total", () => {
  const { a, t } = show(memo);
  assert.deepEqual([...a.rows.map((x) => [x.ref, x.desc, x.bal])].map((r) => r.join(" ")), ["A-1 OPENING BALANCE 50", "CU-1 INVOICE 1050", "AR-1 PAYMENT RECEIVED 649.9", "RPT-1 RETURN 349.9", "CU-2 INVOICE 849.9"]);
  assert.deepEqual([...a.rows].filter((x) => x.me).map((x) => x.ref).join(), "RPT-1");
  assert.match(t, /AR-1 PAYMENT RECEIVED FOR CU-1 − 400\.10 649\.90/);
  assert.match(t, /RPT-1 RETURN THIS CREDIT NOTE FROM CU-1/);
  assert.match(t, /OPENING BALANCE, CHARGES 50\.00 TOTAL 849\.90/); // the unpaid invoices and the rest are the same balance
  assert.match(t, /Balance .* PHP 849\.90/);
});

test("money given back in cash stands in the list and leaves the balance as it is", () => {
  const { a, t } = show({ ...memo, is_return: false, requested_action: "refund", settle_by: "cash" });
  const at = a.rows.findIndex((x) => x.me);
  assert.equal(a.rows[at].bal, a.rows[at - 1].bal);
  assert.match(t, /300\.00 GIVEN BACK BY CASH, SAME BALANCE/);
});

test("a waiting or rejected credit is not counted, an old one without its approval day is", () => {
  assert.equal(show(memo, invs, pays, [memo, { ...memo, id: "m2", status: "pending" }, { ...memo, id: "m3", status: "rejected" }]).a.balance, 849.9);
  assert.equal(show(memo, invs, pays, [memo, { ...memo, id: "m4", approved_at: null, request_amount: 100 }]).a.balance, 749.9);
});

test("a customer who paid too much is shown as overpaid", () => {
  assert.match(show(memo, invs, [...pays, { receipt_no: "AR-2", paid_date: "2026-12-20", amount: 1000 }]).t, /Overpaid .* PHP 150\.10/);
});
