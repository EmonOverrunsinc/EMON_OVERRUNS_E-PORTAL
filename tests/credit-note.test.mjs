// The printed CREDIT NOTE (modules20.js): what it says about the invoice and the balance.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadPortal } from "./load-portal.mjs";

const { E } = loadPortal(["modules.js", "modules20.js"]);
const memo = { id: "m1", memo_no: "RPT-1", memo_date: "2026-12-01", approved_at: "2026-12-02T03:00:00Z", approved_by_name: "EMON HASAN", status: "approved", request_amount: 300, requested_action: "credit", customers: { first_name: "ANA", last_name: "CRUZ", account_no: "A-1" } };
const words = (html) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

test("the corrected invoice amount takes off the earlier credits and this one", () => {
  const t = words(E._docs.creditPage({ ...memo, is_return: true, return_lines: [{ item: "A1", boxes: 1, pcs: 10, amount: 300 }] }, { invoice_no: "CU-1", invoice_date: "2026-11-01", total_amount: 1000 }, [{ ...memo, id: "m0", memo_no: "RPT-0", requested_action: "discount", request_amount: 200 }]));
  assert.match(t, /INVOICE AMOUNT INVOICE 2026-11-01 1000\.00 RPT-0 DISCOUNT 2026-12-02 − 200\.00 RPT-1 RETURN 2026-12-02 − 300\.00 NEW INVOICE AMOUNT CORRECTION 2026-12-02 500\.00/);
});

test("a credit is taken off the balance, money given back in cash is not", () => {
  assert.match(words(E._docs.creditPage({ ...memo, settle_by: "account_credit" }, null)), /TAKEN OFF THE CUSTOMER&#39;S BALANCE Amount in Words WORDS 300\.00/);
  assert.doesNotMatch(words(E._docs.creditPage({ ...memo, requested_action: "refund", settle_by: "cash" }, null)), /TAKEN OFF/);
});
