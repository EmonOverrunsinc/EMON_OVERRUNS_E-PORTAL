// The dashes of a number are optional (public/app.js, 3.99.809): sign in, the searches and Verification.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const src = readFileSync(new URL("../public/app.js", import.meta.url), "utf8");
const part = src.slice(src.indexOf("// <numbers>"), src.indexOf("// </numbers>"));
const EOID = { "EO-20260601": "EOID-2026-0006" }; // what the portal knows: the employee no behind an EOID
const { recNo, noForms, finds, likeNo, isNo, eoShort, eoidLike } = new Function("eoidNo", `${part}; return { recNo, noForms, finds, likeNo, isNo, eoShort, eoidLike };`)((x) => (/^EOID-/.test(x) ? x : EOID[x] || ""));

test("an EOID is the same with, without or with other dashes", () => {
  for (const t of ["EOID-2026-0006", "EOID20260006", "eoid20260006", " EOID 2026 0006 ", "EOID-20260006", "EOID2026-0006"]) assert.equal(recNo(t), "EOID-2026-0006", t);
});

test("the other numbers get the dashes they are saved with, and a right one stays", () => {
  for (const no of ["INV-202610-0001", "PO-202611-0002", "OR-202610-0001", "CV-202612-0012", "CV-202612-012", "INS-202612-0003", "QC-2026-0044", "A-2026-1004-001", "BD20261004001", "LT-20261225001-0A1F", "SHOP-1-20261119", "DSR-SHOP1-20261119"]) {
    assert.equal(recNo(no), no); assert.equal(recNo(no.replace(/-/g, "").toLowerCase()), no);
  }
});

test("names, emails, phones and codes are left as typed", () => {
  for (const t of ["ANA CRUZ", "check@example.test", "ANA 09171234567", "09171234567", "EMONID|EOID-2026-0006|AB", "4827-26001", "INV-2026-0001", "EO-2026-10-0001", ""]) assert.equal(recNo(t), t);
  assert.equal(isNo("ANA 09171234567"), false);
});

test("a number with more than one form: every form is tried", () => {
  assert.ok(noForms("EO2026100001").includes("EO-2026-10-0001"));
  assert.ok(noForms("AB202606001").includes("AB-202606001"));
  assert.deepEqual(noForms("ANA CRUZ"), []);
});

test("a list finds the number with or without dashes, and an employee by the EOID", () => {
  for (const q of ["INV2026100001", "inv-202610-0001", "202610-0001", "2026100001", ""]) assert.ok(finds(["ANA CRUZ", "INV-202610-0001"], q), q);
  for (const q of ["EOID20260006", "EOID-2026-0006", "eoid2026"]) assert.ok(finds(["ANA CRUZ", "EO-20260601"], q), q);
  assert.ok(finds(["ANA CRUZ", "CASHIER"], "ana cruz")); assert.ok(finds(["ANA", null, undefined], "ana"));
  assert.ok(!finds(["ANA CRUZ", "INV-202610-0001"], "INV2026100002")); assert.ok(!finds(["ANA CRUZ"], "EOID20260006"));
});

test("the server search pattern fits the saved number", () => {
  const fits = (p, v) => new RegExp(`^.*${p.replace(/%/g, ".*")}.*$`, "i").test(v);
  for (const [t, v] of [["INV2026100001", "INV-202610-0001"], ["EO2026100001", "EO-2026-10-0001"], ["QC20260044", "QC-2026-0044"], ["A20261004001", "A-2026-1004-001"], ["AB202606001", "AB-202606001"], ["BD-20261004001", "BD20261004001"]]) assert.ok(fits(likeNo(t), v), t);
  assert.equal(likeNo("ana"), "ana");
});

// 3.99.925: an EOID is shown with four digits again; the two digits of 3.99.903 are still the same person
test("an EOID is shown with four digits", () => {
  for (const [a, b] of [["EOID-2026-0001", "EOID-2026-0001"], ["EOID-2026-01", "EOID-2026-0001"], ["EOID-2026-11", "EOID-2026-0011"], ["EOID-2026-100", "EOID-2026-0100"], ["EOID-2027-1234", "EOID-2027-1234"], ["EOID202601", "EOID20260001"], ["EOID-2026-00", "EOID-2026-00"], ["EOID-2026", "EOID-2026"],
    ["Card EOID-2026-01 cancelled, new: EOID-2026-0012.", "Card EOID-2026-0001 cancelled, new: EOID-2026-0012."], ["EOID\u20112026\u201101", "EOID\u20112026\u20110001"], ["EO-20260001", "EO-20260001"], ["QC-2026-01", "QC-2026-01"], ["", ""], [null, ""]]) assert.equal(eoShort(a), b);
});

test("01 and 0001 are asked as the same saved number", () => {
  for (const t of ["EOID-2026-01", "EOID202601", "eoid 2026 01", "EOID-2026-0001", "EOID-2026-001"]) assert.equal(recNo(t), "EOID-2026-0001", t);
  assert.equal(recNo("EOID-2026-11"), "EOID-2026-0011"); assert.equal(recNo("EOID-2026-100"), "EOID-2026-0100"); assert.equal(recNo("EOID-2027-1234"), "EOID-2027-1234");
  for (let n = 1; n < 1200; n++) { const no = `EOID-2026-${String(n).padStart(4, "0")}`; assert.equal(eoShort(no), no); assert.equal(recNo(`EOID-2026-${String(n).padStart(2, "0")}`), no); }
});

test("a list finds the person by both forms, and 01 is not 0100", () => {
  for (const q of ["EOID-2026-06", "eoid202606", "EOID-2026-0006", "EOID-2026-00", "202606"]) { assert.ok(finds(["ANA", "EO-20260601"], q), q); assert.ok(finds(["ANA", "EOID-2026-0006"], q), q); }
  for (const c of ["EOID-2026-0100", "EOID-2026-0010", "EOID-2026-0101"]) { assert.ok(!finds([c], "EOID-2026-01"), c); assert.ok(!eoidLike(c, "EOID202601"), c); }
  assert.ok(finds(["FEE EOID-2026-0001 PAID"], "EOID-2026-01"));
  const fits = (p, v) => new RegExp(`^.*${p.replace(/%/g, ".*")}.*$`, "i").test(v);
  for (const q of ["EOID-2026-01", "EOID20260001"]) assert.ok(fits(likeNo(q), "FEE EOID-2026-0001"), q);
});

test("a withdrawal is shown with three letters (WDL-), and found with the old and the new letters", () => {
  assert.equal(eoShort("SP-202701-001 of PS-202612-004"), "WDL-202701-001 of PS-202612-004");
  for (const x of ["PSL-4397-26001", "PSL-2026-0001", "INV-202701-001", "SP-2027", "WDL-202701-001"]) assert.equal(eoShort(x), x);
  for (const x of ["WDL-202701-001", "wdl202701001", "SP-202701-001", "WDL 202701 001"]) assert.equal(recNo(x), "SP-202701-001", x);
  assert.equal(recNo("PSL-2026-0112"), "PSL-2026-0112");
  assert.ok(finds(["SP-202701-001"], "WDL-202701-001"));
});
