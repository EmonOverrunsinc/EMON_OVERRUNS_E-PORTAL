// Statement of account (public/modules.js): which records go on it, debit or credit, and the running and ending balances.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadPortal } from "./load-portal.mjs";

const { E } = loadPortal(["modules.js"], { extra: { "modules.js": "E._soa = { before, within, coveredFrom, openMonth };" } });
const { txnsOf, soaPages } = E._docs;
const { before, within } = E._soa;

const cust = { id: "c1", account_no: "EO-0001", first_name: "JUAN", last_name: "CRUZ", application_date: "2026-01-05", opening_balance: 1000 };
const inv = (id, date, amount, extra = {}) => ({ id, invoice_no: `INV-${id}`, invoice_date: date, total_amount: amount, ...extra });
const pay = (id, date, amount) => ({ id, receipt_no: `OR-${id}`, paid_date: date, amount });
const memo = (id, extra) => ({ id, memo_no: `CM-${id}`, status: "approved", approved_at: "2026-02-10T02:00:00Z", requested_action: "credit", request_amount: 100, ...extra });
const plain = (v) => JSON.parse(JSON.stringify(v)); // arrays made inside the sandbox, as plain arrays
const eq = (actual, expected, msg) => assert.deepEqual(plain(actual), expected, msg);
const sum = (rows, k) => rows.reduce((s, x) => s + x[k], 0);

test("the opening balance, invoices and payments are on the statement", () => {
  const t = txnsOf([inv("1", "2026-01-10", 5000)], [pay("1", "2026-01-20", 2000)], [], [], cust);
  eq(t.map((x) => [x.date, x.desc, x.debit, x.credit]), [
    ["2026-01-05", "OPENING BALANCE", 1000, 0],
    ["2026-01-10", "INVOICE", 5000, 0],
    ["2026-01-20", "PAYMENT RECEIVED", 0, 2000],
  ]);
});

test("the account of a customer: an invoice is credit, a payment debit, and the balance is the same as on the statement", () => {
  const a = E._docs.custAccount(cust, [inv("1", "2026-01-10", 5000.1), inv("2", "2026-02-15", 0.2)], [pay("1", "2026-01-20", 7000)], [memo("1", {})], []);
  eq(a.map((x) => [x.desc, x.plus, x.minus, x.balance]), [
    ["OPENING BALANCE", 1000, 0, 1000], ["INVOICE", 5000.1, 0, 6000.1], ["PAYMENT RECEIVED", 0, 7000, -999.9], ["CREDIT MEMO", 0, 100, -1099.9], ["INVOICE", 0.2, 0, -1099.7],
  ]);
});

test("no opening balance line when the account opened at zero", () => {
  const t = txnsOf([inv("1", "2026-01-10", 5000)], [], [], [], { ...cust, opening_balance: 0 });
  eq(t.map((x) => x.desc), ["INVOICE"]);
});

test("only approved credit memos that go to the account are a credit", () => {
  const memos = [
    memo("ok", { request_amount: 300 }),                                   // approved account credit: counts
    memo("disc", { requested_action: "discount", request_amount: 50 }),    // approved discount: counts
    memo("paid", { status: "paid", request_amount: 20 }),                  // paid: counts
    memo("wait", { status: "pending", request_amount: 999 }),              // not approved yet
    memo("noday", { approved_at: null, request_amount: 999 }),             // no approval date
    memo("cash", { settle_by: "cash", request_amount: 999 }),              // handed back in cash, not on the account
    memo("bank", { settle_by: "bank_transfer", request_amount: 999 }),     // handed back by bank transfer
    memo("refund", { requested_action: "refund", request_amount: 999 }),   // refund
    memo("swap", { requested_action: "replacement", request_amount: 999 }),// replacement
  ];
  const t = txnsOf([], [], memos, [], { ...cust, opening_balance: 0 });
  assert.equal(sum(t, "credit"), 370);
  eq(t.map((x) => x.desc).sort(), ["CREDIT MEMO", "CREDIT MEMO", "DISCOUNT"]);
  assert.ok(t.every((x) => x.date === "2026-02-10"), "a memo is dated on the day it was approved");
});

test("a return is shown as RETURN", () => {
  const t = txnsOf([], [], [memo("r", { is_return: true, po_number: "PO-9" })], [], { ...cust, opening_balance: 0 });
  assert.equal(t[0].desc, "RETURN · PO-9");
});

test("charges and settlement adjustments: only applied ones, add is a debit, reduce is a credit", () => {
  const o = (id, extra) => ({ id, order_no: `OL-${id}`, status: "applied", applied_at: "2026-03-01T03:00:00Z", amount: 100, ...extra });
  const orders = [
    o("ch", { subject_type: "charge", amount: 250 }),
    o("add", { subject_type: "settlement", adjust_type: "add", amount: 40 }),
    o("red", { subject_type: "settlement", adjust_type: "reduce", amount: 70 }),
    o("wait", { subject_type: "charge", status: "approved", amount: 999 }),   // approved, not carried out yet
    o("other", { subject_type: "suspension", amount: 999 }),                  // not money
  ];
  const t = txnsOf([], [], [], orders, { ...cust, opening_balance: 0 });
  assert.equal(sum(t, "debit"), 290);
  assert.equal(sum(t, "credit"), 70);
  eq(t.map((x) => x.desc).sort(), ["ADDITIONAL CHARGE", "SETTLEMENT ADJUSTMENT", "SETTLEMENT ADJUSTMENT"]);
});

test("an insurance bill is shown as COVERAGE with its insurance number", () => {
  const t = txnsOf([inv("1", "2026-01-10", 800, { po_number: "INS-202601-7" })], [], [], [], { ...cust, opening_balance: 0 });
  assert.equal(t[0].desc, "COVERAGE");
  assert.equal(t[0].ref, "INS-202601-7");
});

test("lines are in date order, and on the same day the debit comes before the credit", () => {
  const t = txnsOf([inv("2", "2026-02-01", 300), inv("1", "2026-01-15", 100)], [pay("1", "2026-01-15", 100), pay("2", "2026-01-12", 50)], [], [], { ...cust, opening_balance: 0 });
  eq(t.map((x) => `${x.date} ${x.desc}`), [
    "2026-01-12 PAYMENT RECEIVED", "2026-01-15 INVOICE", "2026-01-15 PAYMENT RECEIVED", "2026-02-01 INVOICE",
  ]);
});

test("a month's beginning balance is everything before the 1st; its lines are only that month", () => {
  const t = txnsOf([inv("1", "2026-01-10", 5000), inv("2", "2026-02-03", 1200)],
    [pay("1", "2026-01-20", 2000), pay("2", "2026-02-27", 4000)], [], [], cust);
  assert.equal(before(t, "2026-02-01"), 1000 + 5000 - 2000);
  const feb = within(t, "2026-02-01", "2026-02-28");
  eq(feb.map((x) => x.ref), ["INV-2", "OR-2"]);
  assert.equal(before(t, "2026-02-01") + sum(feb, "debit") - sum(feb, "credit"), 1200, "February's ending balance");
  assert.equal(before(t, "2026-03-01"), 1200, "March starts where February ended");
});

test("the printed statement keeps a running balance and ends at opening + debit − credit", () => {
  const t = txnsOf([inv("1", "2026-01-10", 5000)], [pay("1", "2026-01-20", 2000), pay("2", "2026-01-25", 500.5)], [], [], { ...cust, opening_balance: 0 });
  const [page] = soaPages(cust, { start: "2026-01-01", end: "2026-01-31", opening: 750, no: "SOA-202601-EO-0001" }, t, []);
  const balances = [...page.matchAll(/<td class="num">([\d.-]+)<\/td><\/tr>/g)].map((m) => m[1]);
  assert.deepEqual(balances, ["750.00", "5750.00", "3750.00", "3249.50", "3249.50"], "beginning, each line, ending");
  assert.match(page, /AMOUNT DUE<\/span><b>PHP 3249\.50<\/b>/);
});

test("an overpaid statement says OVERPAID", () => {
  const t = txnsOf([inv("1", "2026-01-10", 100)], [pay("1", "2026-01-20", 300)], [], [], { ...cust, opening_balance: 0 });
  const [page] = soaPages(cust, { start: "2026-01-01", end: "2026-01-31", opening: 0 }, t, []);
  assert.match(page, /PHP -200\.00/);
  assert.match(page, /OVERPAID/);
});

test("a saved statement's closing balance is printed as saved", () => {
  const [page] = soaPages(cust, { start: "2026-01-01", end: "2026-01-31", opening: 0, closing: 123.45 }, [], []);
  assert.match(page, /AMOUNT DUE<\/span><b>PHP 123\.45<\/b>/);
});
