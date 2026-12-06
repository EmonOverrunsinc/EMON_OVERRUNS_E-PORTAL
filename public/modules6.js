/* EMON OVERRUNS E-PORTAL — EO-Office (3.1, QC Test made simple in 3.3, Pass / Fail in 3.8, plain stickers in 3.9): QC Test and Collection Voucher.
   QC TEST (3.33): the plain QC TEST form (no barcode, no number) is printed from Download Forms and filled in on paper. Then Add QC Test
   takes every detail at once: the goods, the Qty by color (added up to the Qty), Pass or Fail for each of the 10 checks (pieces for a Fail
   when wanted; the mending limit, e.g. 60 PCS or 35%), the total score (suggested as 100 minus 10 for each Fail; 80 passes) and notes.
   Submit gives the number QC-YYYY-#### and opens the 2 stickers (QTY FOUND = the Qty; PASS in green, FAIL in red): one goes on the paper
   form, which is then scanned in on the page of the QC test. That page shows all of it and can update it. No lock and no private code.
   COLLECTION VOUCHER: money collected, recorded month by month, with the receipt picture; the empty paper around the
   receipt is cut off before it is saved. The EO-Office page opens with a mini dashboard of both. */
(() => {
  "use strict";
  const E = window.EO;
  const { sb, S, C, esc, peso, isoToday, mdy, monthOf, monthText, $, $$, isAdmin, meId, pill, toast, fail, ic, busy, num } = E;
  const V = window.EO_VIEWS;
  const canW = () => E.canWrite("eooffice");
  const notSet = (e) => /qc_tests|collection_vouchers|create_qc|save_collection|qc_open|schema cache/i.test(e?.message || "");
  const needUpdate = `<div class="empty">Manila Office needs the database update <b>024_eo_office.sql</b>. Run it in the Supabase SQL Editor.</div>`;
  const monthShort = (m) => new Date(m + "-01T00:00:00").toLocaleDateString("en-US", { month: "short" }).toUpperCase();
  const thisMonth = () => isoToday().slice(0, 7);
  const prevMonth = (m, n = 1) => { const d = new Date(m + "-01T00:00:00"); d.setMonth(d.getMonth() - n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`; };
  const short = (n) => { n = num(n); return n >= 1e6 ? (n / 1e6).toFixed(1).replace(/\.0$/, "") + "M" : n >= 1e3 ? (n / 1e3).toFixed(1).replace(/\.0$/, "") + "K" : String(Math.round(n)); };
  const rand = () => Math.random().toString(36).slice(2, 8);
  const METHODS = { cash: "Cash", bank: "Bank Transfer / Deposit", gcash: "GCash / Online", check: "Check", other: "Other" };
  // 3.91: an UNPAID voucher (a coverage added to the account) is not counted until the payment is received
  const unpaid = (v) => v.status === "unpaid";
  const overdue = (v) => unpaid(v) && v.pay_by && v.pay_by < E.isoToday();
  const cvState = (v) => (!unpaid(v) ? pill("approved", "PAID") : overdue(v) ? pill("rejected", `EXPIRED · ${mdy(v.pay_by)}`) : pill("pending", `UNPAID · PAY BEFORE ${mdy(v.pay_by)}`));
  const methodLabel = (k) => (k === "account" ? "Customer Account" : METHODS[k] || k || ""); // 3.95: paid through the customer's account
  const methodText = (v) => (unpaid(v) ? "TO COLLECT" : methodLabel(v.method));
  // 3.95: who the money is from: a customer (their account no), an employee (their ID no) or anyone else (nothing)
  const payerOf = (v) => (!v.payer_no ? null : v.customer_id ? ["Account", v.payer_no] : v.employee_id ? ["Employee ID", v.payer_no] : null);

  // The 10 checks, each one Pass or Fail. A Fail takes 10 points off 100 (the person may write another total).
  const CHECKS = [
    ["colors", "COLORS EQUAL"], ["sizes", "SIZES EQUAL"], ["bundle_colors", "BUNDLE COLORS COMPLETE"], ["wrong_bundle", "BUNDLE CORRECT"], ["stain", "NO STAIN"],
    ["missing_label", "LABEL PRESENT"], ["missing_tag", "TAG PRESENT"], ["mistake_package", "PACKAGE CORRECT"],
    ["mending", "MENDING NOT MORE THAN"], ["label_info", "LABEL INFORMATION CORRECT"]];
  const PASS_MARK = 80; // the requirement to pass the QC test: a total score of 80 or more
  const verdict = (score) => (score == null || score === "" ? "" : Number(score) >= PASS_MARK ? "PASS" : "FAIL");
  // 3.33: a number of pieces as typed (digits only) and as saved (a whole number, or null when empty)
  const digits = (v) => String(v ?? "").replace(/\D/g, "");
  const pcs = (v) => (digits(v) === "" ? null : Number(digits(v).slice(0, 9)));

  // ======================================================================
  // EO-Office page: mini dashboard, QC Test tab, Collection Voucher tab
  // ======================================================================
  // The pages of EO-Office: QC Test and Collection Voucher (this page), Employees and Payroll (3.23), Credit Memo and Project (3.24: no Job Applications / Job Positions)
  const eoTabs = (on) => `<nav class="subnav reg-nav" aria-label="Manila office sections">${[["eooffice", `${ic("shield")} Manila Office`, "eooffice"], ["custorders", "Customer Orders", "eooffice"], ["creditmemos", "Credit Memos", "creditmemos"], ["projects", "Projects", "projects"], ["insurance", "Coverage", "eooffice"], ["mbilling", "Billing", "mbilling"], ["outlets","Stores","outlets"]]
    .filter((x) => E.hasModule(x[2]) && (x[2] !== "eooffice" || E.isStaff())).map(([k, l]) => `<a href="#${k}" class="${k === on ? "on" : ""}" ${k === on ? 'aria-current="page"' : ""}>${l}</a>`).join("")}</nav>`;
  // 3.99.158: MANILA OFFICE (was EO-Office): a card for every part on top, with its number
  // 3.99.529: Employees and Payroll have their own menu (Employees)
  const MNL = [["custorders", "Customer Orders", "box", "Orders, boxes, deliveries and invoices", "eooffice"], ["creditmemos", "Credit Memos", "receipt", "Returns, credits and discounts", "creditmemos"],
    ["projects", "Projects", "folder", "Projects and payments", "projects"], ["insurance", "Coverage", "shield", "Order coverage certificates", "eooffice"],
    ["mbilling", "Billing", "building", "Manila companies, payments and vouchers", "mbilling"],
    ["outlets", "Stores", "building", "Store sales and monthly statements", "outlets"],
    ["officevouchers", "Office Vouchers", "receipt", "Money received and paid out at once", "eooffice"],
    ["register", "Registration", "doc", "Every paper: code, date and transaction ID", "__dir"]]; // 3.99.279: the Director only
  const mnlCount = {
    custorders: () => sb.from("customer_orders").select("id", { count: "exact", head: true }).in("status", ["pending", "approved"]).then((r) => (r.error ? "" : r.count ? `${r.count} open order${r.count === 1 ? "" : "s"}` : "No open orders")),
    creditmemos: () => sb.from("credit_memos").select("id", { count: "exact", head: true }).eq("status", "pending").then((r) => (r.error ? "" : r.count ? `${r.count} waiting for approval` : "Nothing waiting")),
    projects: () => sb.from("projects").select("id", { count: "exact", head: true }).then((r) => (r.error ? "" : `${r.count || 0} project${r.count === 1 ? "" : "s"}`)),
    mbilling: () => sb.from("pay_companies").select("id", { count: "exact", head: true }).eq("office", "manila").then((r) => (r.error ? "" : `${r.count || 0} compan${r.count === 1 ? "y" : "ies"}`)),
    // 3.99.418: Office Vouchers: today's pairs and their total (SQL 175)
    officevouchers: () => sb.from("cash_vouchers").select("amount").eq("csh_date", E.isoToday()).then((r) => { if (r.error) return "";
      const n = (r.data || []).length, t = (r.data || []).reduce((x, v) => x + Number(v.amount || 0), 0);
      return n ? `${n} today · PHP ${E.peso(t)}` : "None today"; }),
    insurance: () => sb.from("order_insurance").select("id", { count: "exact", head: true }).in("status", ["unpaid", "review"]).then((r) => (r.error ? "" : r.count ? `${r.count} to check` : "Nothing to check"))
  };
  // 3.99.279: DOCUMENT REGISTER (the Director): every paper the portal made, newest first; search, type, open, download
  const REG = [
    ["customer_invoices", "INVOICE", "invoice_no", "invoice_date", "invoice", "total_amount"],
    ["payments_received", "PAYMENT RECEIPT", "receipt_no", "paid_date", "payment", "amount"],
    ["customer_orders", "CUSTOMER ORDER", "order_no", "order_date", "custorder", "total_amount"],
    ["credit_memos", "CREDIT MEMO", "memo_no", "memo_date", "creditmemo", "request_amount"],
    ["order_insurance", "COVERAGE", "ins_no", "created_at", "insurance", "amount"],
    ["collection_vouchers", "COLLECTION VOUCHER", "cv_no", "cv_date", "collection", "amount"],
    ["pay_vouchers", "PAYMENT VOUCHER", "voucher_no", "pay_date", "voucher", "amount"],
    ["purchase_orders", "PURCHASE ORDER", "po_no", "po_date", "po", "total_amount"],
    ["payslips", "PAYSLIP", "payslip_no", "pay_date", "", "net_pay"],
    ["cash_vouchers", "CASH VOUCHER", "csh_no", "csh_date", "officevouchers", "amount"]]; // 3.99.419
  // 3.99.408: OFFICE VOUCHERS (SQL 175): one step makes a Collection Voucher (money received) and a Cash Voucher (the same
  // money paid out right away), linked; one paper shows both
  const OV_METHODS = [["cash", "Cash"], ["gcash", "GCash"], ["bank", "Bank"], ["check", "Check"], ["other", "Other"]];
  const pairPaper = (c, v) => {
    const amt = Number(c.amount || 0), money = `PHP ${E.peso(amt)}`, inWords = E.words ? String(E.words(amt) || "").toUpperCase() : "";
    const row = (k, val) => `<tr><th>${k}</th><td>${esc(val || "—")}</td></tr>`;
    const box = (title, code, rows, signA, signB, nameA = "", stampB = "") => `<div class="ovp-box"><div class="ovp-h"><b>${title}</b><span class="mono">${esc(code)}</span></div>
      <table class="ovp-t"><tbody>${rows}</tbody></table>
      <div class="ovp-amt"><small>AMOUNT</small><b>${money}</b>${inWords ? `<i>${esc(inWords)}</i>` : ""}</div>
      <div class="ovp-sign"><div><div class="ovp-who">${nameA ? `<b>${esc(String(nameA).toUpperCase())}</b>` : ""}</div><div class="sl"></div><small>${signA}</small></div><div><div class="ovp-who">${stampB}</div><div class="sl"></div><small>${signB}</small></div></div></div>`;
    if (!v) return `<div class="ovp">${E.printHead("PETTY CASH VOUCHER", `<div class="soa-no"><small>DATE</small><b>${esc(E.mdy(c.csh_date).toUpperCase())}</b><small>PETTY CASH</small></div>`)}
      ${box("PETTY CASH · MONEY PAID OUT", c.csh_no, row("PAID TO", c.paid_to) + row("METHOD", String(c.method || "").toUpperCase()) + row("REFERENCE NO", c.reference_no) + row("PURPOSE", c.purpose) + row("PREPARED BY", c.created_by_name), "RECEIVED BY (PAYEE) · SIGNATURE", "APPROVED BY · DIRECTOR IN CHARGE", c.paid_to,
        E.isAdmin() && E.stampHtml ? E.stampHtml({ ...E.stampOf(E.S.profile.id, E.S.profile.full_name || "", "", true), date: E.mdy(c.csh_date) }) : "")}
      ${c.status === "cancelled" ? `<div class="ovp-void">CANCELLED${c.cancel_note ? ` · ${esc(String(c.cancel_note).toUpperCase())}` : ""}</div>` : ""}</div>`; // 3.99.461
    return `<div class="ovp">${E.printHead("OFFICE VOUCHERS", `<div class="soa-no"><small>DATE</small><b>${esc(E.mdy(c.csh_date || v?.cv_date).toUpperCase())}</b><small>COLLECTION + CASH</small></div>`)}
      ${box("COLLECTION VOUCHER · MONEY RECEIVED", v?.cv_no || "", row("RECEIVED FROM", v?.received_from) + row("METHOD", String(v?.method || "").toUpperCase()) + row("REFERENCE NO", v?.reference_no) + row("PURPOSE", v?.note) + row("RECEIVED BY", v?.received_by), "PAID BY (PAYER)", "RECEIVED BY · EMON OVERRUNS")}
      ${box("CASH VOUCHER · MONEY PAID OUT", c.csh_no, row("PAID TO", c.paid_to) + row("METHOD", String(c.method || "").toUpperCase()) + row("REFERENCE NO", c.reference_no) + row("PURPOSE", c.purpose) + row("PREPARED BY", c.created_by_name), "RECEIVED BY (PAYEE) · SIGNATURE", "APPROVED BY · DIRECTOR IN CHARGE", c.paid_to, // 3.99.456: the payee signs; the Director in charge of the office approves
        E.isAdmin() && E.stampHtml ? E.stampHtml({ ...E.stampOf(E.S.profile.id, E.S.profile.full_name || "", "", true), date: E.mdy(c.csh_date) }) : "")}
      <p class="ovp-note">THE TWO VOUCHERS ARE LINKED: THE MONEY RECEIVED ABOVE WAS PAID OUT BELOW ON THE SAME DAY.</p>
      ${c.status === "cancelled" ? `<div class="ovp-void">CANCELLED${c.cancel_note ? ` · ${esc(String(c.cancel_note).toUpperCase())}` : ""}</div>` : ""}</div>`;
  };
  // 3.99.539: EOID CARD APPLICATIONS on Office Vouchers (instead of the Net Flow chart, the Director only): every employee's
  // card application, newest first: NEW (the first card), RENEWAL and REISSUE, with the card, the fee and the state
  async function eoidApps(el) {
    if (!el) return;
    const safe = (q) => Promise.resolve(q).then((r) => r.data || [], () => []);
    const [reqs, cards, emps] = await Promise.all([safe(sb.from("card_reissue_requests").select("*").order("filed_at", { ascending: false }).limit(500)),
      safe(sb.from("employee_cards").select("id, employee_id, card_no, status, stage, issued_at, valid_until, fee_cv_id, fee_deducted_at").order("issued_at", { ascending: true })),
      safe(sb.from("employees").select("id, first_name, last_name, employee_no"))]);
    if (!el.isConnected) return;
    const emOf = new Map(emps.map((e) => [e.id, e])), cardOf = new Map(cards.map((c) => [c.id, c])), fromReq = new Set(reqs.map((r) => r.new_card_id).filter(Boolean));
    const fee = (c) => (!c ? "" : c.fee_cv_id || c.fee_deducted_at ? "PAID" : "NOT PAID");
    const state = (c) => (!c ? "" : c.status === "active" ? "ACTIVE" : c.status === "blocked" ? "ON HOLD" : String(c.stage || c.status || "").replace(/_/g, " ").toUpperCase());
    const first = new Map(); cards.forEach((c) => { if (!first.has(c.employee_id)) first.set(c.employee_id, c); });
    const rows = [...reqs.map((r) => { const c = cardOf.get(r.new_card_id);
        return { kind: r.kind === "renewal" ? "RENEWAL" : "REISSUE", date: r.filed_at, ref: r.ref_no || "", emp: r.employee_id, card: c?.card_no || "", fee: fee(c),
          st: r.status === "pending" ? "WAITING FOR YOU" : r.status === "approved" ? (c ? state(c) : "APPROVED") : String(r.status || "").toUpperCase(), req: r }; }),
      ...[...first.values()].filter((c) => !fromReq.has(c.id)).map((c) => ({ kind: "NEW", date: c.issued_at, ref: "", emp: c.employee_id, card: c.card_no, fee: fee(c), st: state(c) }))]
      .sort((a, b) => String(b.date || "").localeCompare(String(a.date || "")));
    const n = (k) => rows.filter((r) => r.kind === k).length, wait = rows.filter((r) => r.st === "WAITING FOR YOU").length;
    el.innerHTML = `<h3>${ic("idcard")} EOID Card Applications <span class="ovx-n">${rows.length}</span></h3>
      <div class="ovx-sum"><span><b>${n("NEW")}</b> New</span><span><b>${n("RENEWAL")}</b> Renewal</span><span><b>${n("REISSUE")}</b> Reissue</span>${wait ? `<span class="w"><b>${wait}</b> Waiting for you</span>` : ""}</div>
      <div id="ovxRows">${E.grid({ cols: [{ label: "Date", get: (r) => mdy(String(r.date || "").slice(0, 10)) }, { label: "Application", html: (r) => `<span class="ica-k ${r.kind === "RENEWAL" ? "rn" : r.kind === "NEW" ? "nw" : ""}">${r.kind}</span>` },
        { label: "Employee", get: (r) => E.fullName(emOf.get(r.emp) || {}) }, { label: "Ref No", get: (r) => r.ref }, { label: "EOID Card No", get: (r) => r.card },
        { label: "Fee", get: (r) => r.fee }, { label: "Status", get: (r) => r.st }], rows, onRow: true, limit: 10, empty: "No EOID card application yet." })}</div>`;
    E.bindGrid($("#ovxRows", el), rows, (r) => (r.req && E.printReissueApp ? E.printReissueApp(r.req) : (location.hash = "employee/" + r.emp)));
  }
  V.officevouchers = async () => {
    const can = E.isAdmin() || E.canWrite("eooffice");
    E.shell("officevouchers", "Office Vouchers", `${eoTabs("eooffice")}<div class="btnrow ov-new">${can ? `<a class="btn primary" href="#newcollection">${ic("plus")} New Collection Voucher</a><button type="button" class="btn primary" id="ovPetty">${ic("plus")} New Petty Cash Voucher</button>` : ""}</div><div id="ovList">${busy("Loading vouchers")}</div>`);
    const here = E.stillHere();
    if (E.isAdmin()) E.loadSigners?.([E.S.profile.id]).catch(() => {}); // the Director's stamp for the Cash Voucher
    // 3.99.456: the office's money in one place: statistics, the month's chart and every Collection Voucher and Cash Voucher
    const [cashR, colR, salR] = await Promise.all([sb.from("cash_vouchers").select("*").order("created_at", { ascending: false }).limit(500),
      sb.from("collection_vouchers").select("*").order("created_at", { ascending: false }).limit(500),
      sb.from("salary_payments").select("id, payment_no, employee_id, amount, pay_date, created_at, employees(first_name, last_name)").order("created_at", { ascending: false }).limit(500).then((r) => r, () => ({ data: [] }))]); // 3.99.495: salary = money out
    if (!here()) return;
    if (cashR.error && colR.error) { $("#ovList").innerHTML = `<div class="empty">${esc(cashR.error.message || colR.error.message)}</div>`; return; }
    const cash = (cashR.data || []).filter((c) => c.status !== "cancelled"), cols = (colR.data || []).filter((v) => v.status !== "cancelled"), cvOf = new Map(cols.map((v) => [v.id, v])); // 3.99.495: cancelled ones are not listed
    const sal = salR.data || [];
    const m = E.isoToday().slice(0, 7), inM = (d) => String(d || "").slice(0, 7) === m, live = (r) => r.status !== "cancelled";
    const sum = (rows) => rows.reduce((t, r) => t + Number(r.amount || 0), 0);
    const colM = cols.filter((v) => live(v) && v.status === "paid" && inM(v.cv_date)), cashM = cash.filter((c) => live(c) && inM(c.csh_date)), salM = sal.filter((x) => inM(x.pay_date));
    const outM = sum(cashM) + sum(salM);
    const tile = (k, v, sub, cls = "") => `<div class="tile ${cls}"><div class="k">${k}</div><div class="v">${v}</div><div class="s">${sub}</div></div>`;
    // 3.99.502: the money flow is the NET FLOW chart (bars around zero and the running-total line), like the Manila Office
    const rows = [...cols.map((v) => ({ kind: "col", id: v.id, no: v.cv_no, date: v.cv_date, who: v.received_from, what: v.note, amount: v.amount, status: v.status, r: v })),
      ...cash.map((c) => ({ kind: "cash", id: c.id, no: c.csh_no, date: c.csh_date, who: c.paid_to, what: c.purpose, amount: c.amount, status: c.status, r: c })),
      ...sal.map((x) => ({ kind: "sal", id: x.id, no: x.payment_no, date: x.pay_date, who: `${x.employees?.first_name || ""} ${x.employees?.last_name || ""}`.trim(), what: "SALARY", amount: x.amount, status: "paid", r: x }))]
      .sort((x, y) => String(y.date).localeCompare(String(x.date)) || String(y.r.created_at).localeCompare(String(x.r.created_at)));
    $("#ovList").innerHTML = `<div class="tiles ov-tiles">${tile("Collected", `PHP ${E.peso(sum(colM))}`, `${colM.length} collection voucher${colM.length === 1 ? "" : "s"} · ${E.monthText ? E.monthText(m) : m}`, "ok")}
        ${tile("Paid Out", `PHP ${E.peso(outM)}`, "Petty cash + salary")}
        ${tile("Net", `PHP ${E.peso(sum(colM) - outM)}`, "Collected − paid out", sum(colM) - outM < 0 ? "bad" : "")}</div>
      ${isAdmin() ? `<section class="box ovx" id="ovEoid"><h3>${ic("idcard")} EOID Card Applications</h3><div class="loading">Loading…</div></section>` : ""}
      <div class="seg ov-seg" id="ovF"><button type="button" class="on" data-k="">All</button><button type="button" data-k="col">Collection</button><button type="button" data-k="cash">Cash</button><button type="button" data-k="sal">Salary</button></div>
      <div id="ovRows"></div>`;
    const pillOf = (r) => r.status === "cancelled" ? `<span class="pill rejected">CANCELLED</span>` : r.status === "unpaid" ? `<span class="pill pending">UNPAID</span>` : `<span class="pill approved">PAID</span>`;
    const openRow = (r) => { // 3.99.461: a tap opens the voucher
      if (r.kind === "col") { location.hash = `collection/${r.id}`; return; }
      if (r.kind === "sal") { if (r.r.employee_id) location.hash = `employee/${r.r.employee_id}`; return; }
      const c = cash.find((x) => x.id === r.id); E.openPreview(`${c.collection_id ? "OFFICE VOUCHERS" : "PETTY CASH VOUCHER"} ${c.csh_no}`, [pairPaper(c, cvOf.get(c.collection_id))], { trx: c.id, size: "letter" });
    };
    const paint = (k) => {
      const list = rows.filter((r) => !k || r.kind === k);
      $("#ovRows").innerHTML = list.length ? E.grid({ cols: [
        { label: "Date", get: (r) => E.mdy(r.date) },
        { label: "Voucher", html: (r) => `<b class="mono">${esc(r.no || "")}</b><small class="ov-k ${r.kind}">${r.kind === "cash" ? "PETTY CASH" : r.kind === "sal" ? "SALARY" : "COLLECTION"}</small>` },
        { label: "Name", get: (r) => String(r.who || "").toUpperCase() },
        { label: "Amount", get: (r) => E.peso(r.amount), num: true },
        { label: "Status", html: pillOf },
        { label: "", html: (r) => r.kind === "cash" && E.isAdmin() && r.status !== "cancelled" ? `<button type="button" class="btn small danger icon-only" data-ovx="${esc(r.id)}" aria-label="Cancel ${esc(r.no)}" title="Cancel">${ic("x")}</button>` : "" }],
        rows: list, limit: 60, onRow: openRow }) : `<div class="empty">No vouchers here.</div>`;
      E.bindGrid($("#ovRows"), list, openRow);
      $$("[data-ovx]").forEach((b) => (b.onclick = async (ev) => {
        ev.stopPropagation();
        const c = cash.find((r) => r.id === b.dataset.ovx); if (!c) return;
        const note = await new Promise((done) => {
          let ok = false;
          const md = E.modal("Cancel Voucher", `<p style="margin-top:0">Cancel <b>${esc(c.csh_no)}</b>${c.collection_id ? ` and its Collection Voucher <b>${esc(cvOf.get(c.collection_id)?.cv_no || "")}</b>` : ""}? Both stay on record, marked CANCELLED.</p>
            <label for="ovWhy">Why is it cancelled?</label><input id="ovWhy" type="text" maxlength="300">`,
            `<button type="button" class="btn" data-x>Back</button><button type="button" class="btn danger" id="ovXok">${ic("x")} Cancel Voucher</button>`, { onClose: () => { if (!ok) done(null); } });
          $("[data-x]", md.el).onclick = () => { md.close(); };
          $("#ovXok", md.el).onclick = () => { const v = $("#ovWhy", md.el).value.trim(); if (!v) return toast("Write why it is cancelled.", true); ok = true; md.close(); done(v); };
          setTimeout(() => $("#ovWhy", md.el)?.focus(), 200);
        });
        if (!note || !String(note).trim()) return;
        const { error } = await sb.rpc("cancel_office_pair", { p_cash: c.id, p_note: String(note).trim() });
        if (error) return E.fail(error, /cancel_office_pair|schema cache|PGRST202/.test(error.message || "") ? "Run the database update 188 first" : "Could not cancel the voucher");
        toast(`${c.csh_no} cancelled.`); V.officevouchers();
      }));
    };
    $$("#ovF button").forEach((b) => (b.onclick = () => { $$("#ovF button").forEach((x) => x.classList.toggle("on", x === b)); paint(b.dataset.k); }));
    paint("");
    eoidApps($("#ovEoid")).catch(() => {}); // 3.99.539: instead of the Net Flow chart
    E.setRecords?.(`Vouchers: ${rows.length}`);
    // 3.99.461: PETTY CASH VOUCHER: money paid out of the office cash on its own (SQL 191)
    if ($("#ovPetty")) $("#ovPetty").onclick = () => {
      const m = E.modal("New Petty Cash Voucher", `<div class="fields wide">
          <label for="pcDate">Date</label><input id="pcDate" type="date" value="${E.isoToday()}" max="${E.isoToday()}">
          <label for="pcAmt">Amount</label><input id="pcAmt" type="number" inputmode="decimal" min="0.01" step="0.01" placeholder="0.00">
          <label for="pcTo">Paid To</label><input id="pcTo" type="text" maxlength="120" placeholder="Who the money is paid to">
          <label for="pcPurpose">Purpose</label><input id="pcPurpose" type="text" maxlength="200" placeholder="e.g. WATER DELIVERY">
          <label for="pcMethod">Method</label><select id="pcMethod">${OV_METHODS.map(([k, l]) => `<option value="${k}">${l}</option>`).join("")}</select>
          <label for="pcRef">Reference No</label><input id="pcRef" type="text" maxlength="80" placeholder="Optional"></div>`,
        `<button type="button" class="btn" data-x>Cancel</button><button type="button" class="btn primary" id="pcSave">${ic("check")} Save Petty Cash Voucher</button>`);
      $("[data-x]", m.el).onclick = () => m.close();
      $("#pcSave", m.el).onclick = async () => {
        const v = (id) => $("#" + id, m.el).value.trim();
        if (!(Number(v("pcAmt")) > 0)) return toast("Type the amount.", true);
        if (!v("pcTo")) return toast("Type who the money is paid to.", true);
        if (!v("pcPurpose")) return toast("Type the purpose.", true);
        const btn = $("#pcSave", m.el); btn.disabled = true;
        const { data: r, error: err } = await sb.rpc("create_petty_cash", { p_data: { date: v("pcDate"), amount: v("pcAmt"), paid_to: v("pcTo"), purpose: v("pcPurpose"), method: v("pcMethod"), reference_no: v("pcRef") } });
        btn.disabled = false;
        if (err) return E.fail(err, /create_petty_cash|schema cache|PGRST202/.test(err.message || "") ? "Run the database update 191 first" : "Could not save the voucher");
        m.close(); toast(`Saved: ${r.csh_no}.`); V.officevouchers();
      };
    };
  };
  V.register = async () => {
    if (!E.isAdmin()) { E.shell("register", "Registration", `<div class="empty">Only the Director opens Registration.</div>`); return; }
    E.shell("register", "Registration", `<div class="reg-bar"><input type="search" id="rgQ" placeholder="Search by code, number, name or transaction ID" aria-label="Search">
      <select id="rgT" aria-label="Type"><option value="">All documents</option>${REG.map((x) => `<option>${x[1]}</option>`).join("")}<option>DAILY SALES REPORT</option></select>
      <button type="button" class="btn" id="rgLog">${ic("download")} Download Log</button></div><div id="rgList">${busy("Loading documents")}</div>`);
    const here = E.stillHere();
    const got = await Promise.all(REG.map(([t, kind, noK, dK, route, amtK]) => sb.from(t).select("*").order("created_at", { ascending: false }).limit(400)
      .then(({ data }) => (data || []).filter((r) => r[noK]).map((r) => ({ kind, no: r[noK], date: r[dK] || r.created_at, at: r.created_at, by: r.created_by_name || r.prepared_by_name || r.approved_by_name || "",
        who: r.customer_name || [r.first_name, r.last_name].filter(Boolean).join(" ") || r.received_from || r.lot_name || "", amt: r[amtK], id: r.id, route })), () => [])));
    // the shops' Daily Sales Reports (DSR-SHOP1-20261119)
    const dsr = await Promise.all([sb.from("outlet_sales").select("id, outlet_id, sale_date, total, created_at, created_by_name").order("created_at", { ascending: false }).limit(400),
      sb.from("outlets").select("id, code, name")]).then(([a, b]) => { const oc = new Map((b.data || []).map((o) => [o.id, o]));
      return (a.data || []).map((r) => { const o = oc.get(r.outlet_id) || {}; return { kind: "DAILY SALES REPORT", no: `${String(o.code || "").toUpperCase()}-${String(r.sale_date).replace(/-/g, "")}`,
        date: r.sale_date, at: r.created_at, by: r.created_by_name || "", who: o.code ? `${o.code}${o.name && o.name !== o.code ? " · " + o.name : ""}` : "", amt: r.total, id: r.id, route: "outlet", rid: r.outlet_id }; }); }, () => []);
    if (!here()) return;
    const all = [...got.flat(), ...dsr].sort((a, b) => String(b.at || b.date).localeCompare(String(a.at || a.date)));
    // 3.99.419: the document code of each paper (CLN-4827-26001) from the register (SQL 174-178); the search finds it written any way
    const nos = [...new Set(all.map((r) => r.no).filter(Boolean))];
    for (let i = 0; i < nos.length; i += 300) {
      const { data } = await Promise.resolve(sb.rpc("doc_codes_for", { p_numbers: nos.slice(i, i + 300) })).then((x) => x, () => ({ data: [] }));
      const m = new Map((data || []).map((x) => [x.old_no, x.code]));
      all.forEach((r) => { if (m.has(r.no)) r.code = m.get(r.no); });
    }
    all.forEach((r) => { if (!r.code && /^[A-Z]{3}-\d{4}-\d{5,}$/.test(r.no || "")) r.code = r.no; }); // a cash voucher's no is its code
    if (!here()) return;
    const norm = (x) => String(x || "").toLowerCase().replace(/[^a-z0-9]/g, "");
    const show = () => {
      const q = $("#rgQ").value.trim().toLowerCase(), t = $("#rgT").value;
      const rows = all.filter((r) => (!t || r.kind === t) && (!q || [r.no, r.code, r.who, r.by, r.id, r.kind].join(" ").toLowerCase().includes(q) || (norm(q).length > 3 && norm(r.code).includes(norm(q)))));
      $("#rgList").innerHTML = `<p class="muted reg-n">${rows.length} document${rows.length === 1 ? "" : "s"}</p>` + E.grid({ cols: [
        { label: "Date", get: (r) => mdy(String(r.date).slice(0, 10)) }, { label: "Paper", get: (r) => r.kind }, { label: "Code", html: (r) => `<b class="mono">${esc(r.code || r.no)}</b>` },
        { label: "Name", get: (r) => String(r.who || "").toUpperCase() }, { label: "Amount", get: (r) => (r.amt != null ? peso(r.amt) : "") }, { label: "By", get: (r) => String(r.by || "").toUpperCase() },
        { label: "TRX ID", html: (r) => `<small class="mono reg-trx">${esc(String(r.id).toUpperCase())}</small>` }],
        rows, limit: 50, onRow: (r) => { if (r.route) location.hash = `${r.route}/${r.rid || r.id}`; } });
    };
    $("#rgQ").oninput = show; $("#rgT").onchange = show; show();
    $("#rgLog").onclick = () => E.downloadLog("REGISTRATION", all.map((r) => ({ at: r.at || r.date, what: `${r.kind} ${r.no}${r.amt != null ? ` · PHP ${peso(r.amt)}` : ""}`, by: r.by, note: `${String(r.who || "").toUpperCase()}${r.who ? " · " : ""}TRX ${String(r.id).toUpperCase()}` })));
  };
  E.officeReport = (title) => {
    const cards = document.querySelector(".reg-cards");
    if (!cards) return;
    const btn = document.createElement("button");
    btn.type = "button"; btn.className = "btn small"; btn.textContent = "Print office dashboard";
    cards.before(btn);
    btn.onclick = () => {
      const rows = [...cards.querySelectorAll(".reg-card")].map(card =>
        `<tr><td>${esc(card.querySelector("b")?.textContent || "")}</td><td>${esc(card.querySelector("em")?.textContent || card.querySelector("small")?.textContent || "")}</td></tr>`).join("");
      const posts = [...document.querySelectorAll("#offStaff .off-slot")].map(slot =>
        `<p><b>${esc(slot.querySelector("h3").textContent)}</b> · ${esc([...slot.querySelectorAll(".off-emp b")].map(b=>b.textContent).join(", ") || "No assignment shown")}</p>`).join("");
      const metrics = [...document.querySelectorAll("#eoBody .tile, #officeOutlets .ol-kpi")].map(tile => {
        const label = tile.querySelector(".k, small")?.textContent || "";
        const value = tile.querySelector(".v, b")?.textContent || "";
        return `<tr><td>${esc(label)}</td><td>${esc(value)}</td></tr>`;
      }).join("");
      E.openPreview(title + " dashboard", [E.printHead(title.toUpperCase()) + posts + `<table class="soa-t"><thead><tr><th>Office area</th><th>Summary</th></tr></thead><tbody>${rows}${metrics}</tbody></table>`]);
    };
  };
  // 3.99.496: NET FLOW (Manila Office dashboard), like a market net-flow chart: one bar a day around the zero line (green up:
  // more money in than out; red down: more out than in), a grey line for the running total, the amounts on the left and the
  // dates below. IN = Collection Vouchers paid; OUT = Petty Cash Vouchers + salary paid. A tap on a day shows that day.
  async function netFlow(el, opts = {}) {
    const span = opts.span || 30;
    if (!el || E.S?.hideMoney) { if (el) el.hidden = true; return; }
    const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    const [y, mo, d] = E.isoToday().split("-").map(Number);
    const days = Array.from({ length: span }, (_, i) => iso(new Date(y, mo - 1, d - span + 1 + i)));
    const from = days[0], to = days[days.length - 1];
    const { inM, outM } = await opts.load(from, to);
    if (!el.isConnected) return;
    const ins = days.map((k) => inM.get(k) || 0), outs = days.map((k) => outM.get(k) || 0), net = days.map((_, i) => ins[i] - outs[i]);
    const run = []; net.reduce((t, v, i) => (run[i] = t + v), 0);
    if (!ins.some(Boolean) && !outs.some(Boolean)) { el.innerHTML = `<h3>Net Flow</h3><div class="empty">No money in or out in the last ${span} days.</div>`; return; }
    // 3.99.506: round axis numbers; the running total (grey line) has its own numbers on the right, so it reads right
    const W = Math.max(300, Math.min(1000, Math.round(el.clientWidth - 32) || 640)), H = W < 500 ? 230 : 250, L = 48, R = 46, T = 10, B = 24, cw = (W - L - R) / span; // drawn at the real width: labels stay readable
    const k = E.kNum, sc = E.niceTicks(Math.min(0, ...net), Math.max(0, ...net), W < 500 ? 4 : 5), top = sc.top, bot = sc.bot;
    const Y = (v) => T + (H - T - B) * (top - v) / (top - bot);
    const rs = E.niceTicks(Math.min(0, ...run), Math.max(0, ...run), sc.ticks.length - 1), RY = (v) => T + (H - T - B) * (rs.top - v) / (rs.top - rs.bot);
    const grid = sc.ticks.map((v) => `<line x1="${L}" x2="${W - R}" y1="${Y(v).toFixed(1)}" y2="${Y(v).toFixed(1)}" class="nf-grid"/><text x="${L - 8}" y="${(Y(v) + 3.5).toFixed(1)}" text-anchor="end" class="nf-ax">${k(v)}</text>`).join("")
      + rs.ticks.map((v) => `<text x="${W - R + 6}" y="${(RY(v) + 3.5).toFixed(1)}" class="nf-ax nf-axr">${k(v)}</text>`).join("");
    const bars = net.map((v, i) => { if (!v) return `<line x1="${(L + i * cw + cw * 0.2).toFixed(1)}" x2="${(L + i * cw + cw * 0.8).toFixed(1)}" y1="${Y(0).toFixed(1)}" y2="${Y(0).toFixed(1)}" class="nf-flat"/>`;
      const y1 = Y(Math.max(0, v)), y2 = Y(Math.min(0, v)); return `<rect x="${(L + i * cw + cw * 0.2).toFixed(1)}" y="${y1.toFixed(1)}" width="${(cw * 0.6).toFixed(1)}" height="${Math.max(1, y2 - y1).toFixed(1)}" class="${v > 0 ? "nf-in" : "nf-out"}" data-i="${i}"/>`; }).join("");
    const line = `<polyline points="${run.map((v, i) => `${(L + i * cw + cw / 2).toFixed(1)},${RY(v).toFixed(1)}`).join(" ")}" class="nf-line"/>`;
    const step = Math.max(1, Math.round(span / (W < 500 ? 4 : 6))), mmdd = (s) => `${s.slice(5, 7)}/${s.slice(8, 10)}`;
    const xl = days.map((s, i) => (i % step === 0 || i === span - 1) && !(i !== span - 1 && span - 1 - i < step * 0.8) ? `<text x="${i === span - 1 ? W - R : (L + i * cw + cw / 2).toFixed(1)}" y="${H - 6}" text-anchor="${i === span - 1 ? "end" : "middle"}" class="nf-ax">${mmdd(s)}</text>` : "").join("");
    const hits = days.map((_, i) => `<rect x="${(L + i * cw).toFixed(1)}" y="${T}" width="${cw.toFixed(1)}" height="${H - T - B}" class="nf-hit" data-i="${i}"/>`).join("");
    const total = net.reduce((a, b) => a + b, 0);
    el.innerHTML = `<div class="nf-head"><h3>Net Flow</h3><span class="muted">${esc(opts.place || "")} · last ${span} days</span></div>
      <div class="nf-sum"><div><small>Date</small><b id="nfDate"></b></div><div><small id="nfWord"></small><b id="nfVal"></b></div><div class="r"><small>Total Net · ${span} days</small><b class="${total < 0 ? "neg" : "pos"}">PHP ${peso(total)}</b></div></div>
      <svg class="nf-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="Net flow of the last ${span} days">${grid}<line x1="${L}" x2="${W - R}" y1="${Y(0).toFixed(1)}" y2="${Y(0).toFixed(1)}" class="nf-zero"/>${bars}${line}${xl}${hits}<rect class="nf-sel" x="0" y="${T}" width="${cw.toFixed(1)}" height="${H - T - B}" hidden/></svg>
      <div class="nf-sub" id="nfSub"></div>
      <div class="nf-key nf-legend"><span><i class="in"></i>Money in</span><span><i class="out"></i>Money out</span><span><i class="ln"></i>Running total (right numbers)</span></div>
      <div class="seg nf-seg">${[30, 60, 90].map((n) => `<button type="button" data-n="${n}"${n === span ? ' class="on"' : ""}>${n} Days</button>`).join("")}</div>`;
    const show = (i) => {
      const v = net[i];
      $("#nfDate", el).textContent = E.mdy(days[i]);
      $("#nfWord", el).textContent = v < 0 ? "Net Outflow" : "Net Inflow";
      $("#nfVal", el).innerHTML = `${v < 0 ? "−" : ""}PHP ${peso(Math.abs(v))} <i class="nf-dot ${v < 0 ? "out" : "in"}"></i>`;
      $("#nfSub", el).innerHTML = `<span class="in">IN PHP ${peso(ins[i])}</span><span class="out">OUT PHP ${peso(outs[i])}</span><span>Running total PHP ${peso(run[i])}</span>`;
      const sel = $(".nf-sel", el); sel.setAttribute("x", (L + i * cw).toFixed(1)); sel.hidden = false;
    };
    $$(".nf-hit", el).forEach((r) => (r.onclick = () => show(+r.dataset.i)));
    $$(".nf-seg button", el).forEach((b) => (b.onclick = () => netFlow(el, { ...opts, span: +b.dataset.n })));
    let last = span - 1; while (last > 0 && !ins[last] && !outs[last]) last--;
    show(last);
  }
  E.netFlow = netFlow;
  // the Manila Office: IN = Collection Vouchers paid; OUT = Petty Cash Vouchers + salary paid
  const officeNetFlow = (el) => netFlow(el, { place: "Manila Office", load: async (from, to) => {
    const safe = (q) => Promise.resolve(q).then((r) => r.data || [], () => []);
    const [cvs, cash, sal] = await Promise.all([
      safe(sb.from("collection_vouchers").select("cv_date, amount, status").gte("cv_date", from).lte("cv_date", to)),
      safe(sb.from("cash_vouchers").select("csh_date, amount, status").gte("csh_date", from).lte("csh_date", to)),
      safe(sb.from("salary_payments").select("pay_date, amount").gte("pay_date", from).lte("pay_date", to))]);
    const add = (map, k, v) => map.set(k, (map.get(k) || 0) + num(v)), inM = new Map(), outM = new Map();
    cvs.filter((v) => v.status === "paid").forEach((v) => add(inM, v.cv_date, v.amount));
    cash.filter((c) => c.status !== "cancelled").forEach((c) => add(outM, c.csh_date, c.amount));
    sal.forEach((x) => add(outM, x.pay_date, x.amount));
    return { inM, outM };
  } });
  V.eooffice = async (tab, month) => {
    const cards = MNL.filter((x) => (x[4] === "__dir" ? E.isAdmin() : E.hasModule(x[4]) && (x[4] !== "eooffice" || E.isStaff())));
    E.shell("eooffice", "Manila Office", `<section class="off-staff" id="offStaff" hidden></section><div class="reg-cards mnl-cards">${cards.map(([k, l, icon, say]) => `<a class="reg-card" href="#${k}"><span class="reg-ic">${ic(icon)}</span><div><b>${esc(l)}</b><small>${esc(say)}</small><em id="mnlN-${k}"></em></div><span class="reg-go">${ic("next")}</span></a>`).join("")}</div>
      ${E.hasModule("eooffice") && E.isStaff() ? '<section class="box nf" id="offFlow"><h3>Net Flow</h3><div class="loading">Loading…</div></section>' : ""}
      ${E.hasModule("outlets") ? '<section class="box"><h3>Manila Stores</h3><div id="officeOutlets"></div></section>' : ""}
      <section class="prize-pool" id="dPrize" hidden></section>
      <div id="eoBody">${busy()}</div>`);
    E.officeReport("Manila Office"); officeNetFlow($("#offFlow")).catch(() => {}); E.outletsBox?.($("#officeOutlets")); E.officeStaff?.($("#offStaff"), "manila"); // 3.99.326: the office's assigned employees on top
    if ($("#dPrize")) sb.rpc("prize_pool").then(({ data: p }) => { // 3.99.250: the prize pool, on the office page
      const el = $("#dPrize"); if (!el || !p) return;
      el.innerHTML = `<div class="pz-ic">${ic("crown")}</div><div class="pz-main"><small>PRIZE POOL</small><b>PHP ${peso(p.redeemed)}</b><em>REDEEMED · ${p.redeemed_n} TIME${p.redeemed_n === 1 ? "" : "S"}</em></div>
        <div class="pz-main pz-open"><small>TO REDEEM</small><b>PHP ${peso(p.open)}</b><em>${p.gold} GOLD · ${p.silver} SILVER · ${p.bronze} BRONZE</em></div>`;
      el.hidden = false;
    }, () => {});
    const here = E.stillHere();
    cards.forEach(([k]) => mnlCount[k] && mnlCount[k]().then((t) => { if (here() && $(`#mnlN-${k}`)) $(`#mnlN-${k}`).textContent = t; }, () => {}));
    if (!E.hasModule("eooffice") || !E.isStaff()) { $("#eoBody").innerHTML = ""; return; }
    const [qc, cv] = await Promise.all([
      sb.from("qc_tests").select("*").order("created_at", { ascending: false }).limit(2000),
      sb.from("collection_vouchers").select("*").order("cv_date", { ascending: false }).order("created_at", { ascending: false }).limit(5000)]);
    if (!here() || !$("#eoBody")) return;
    const bad = qc.error || cv.error;
    if (bad) { $("#eoBody").innerHTML = notSet(bad) ? needUpdate : `<div class="empty">${esc(bad.message)}</div>`; return; }
    const tests = qc.data || [], allCv = cv.data || [], vouchers = allCv.filter((v) => !unpaid(v)), toCollect = allCv.filter(unpaid);
    const now = thisMonth(), last = prevMonth(now);
    const sum = (rows) => rows.reduce((s, v) => s + num(v.amount), 0);
    const byMonth = new Map();
    vouchers.forEach((v) => { const m = monthOf(v.cv_date); if (!byMonth.has(m)) byMonth.set(m, []); byMonth.get(m).push(v); });
    const monthRows = [...byMonth.keys()].sort().reverse().map((m) => ({ m, n: byMonth.get(m).length, total: sum(byMonth.get(m)) }));
    const qNow = tests.filter((t) => monthOf(E.isoDay(new Date(t.created_at))) === now), scored = qNow.filter((t) => t.score != null);
    const passNow = scored.filter((t) => verdict(t.score) === "PASS").length;
    const avgScore = scored.length ? Math.round(scored.reduce((s, t) => s + t.score, 0) / scored.length) : null;
    const six = Array.from({ length: 6 }, (_, i) => prevMonth(now, 5 - i)).map((m) => ({ m, total: sum(byMonth.get(m) || []) }));
    const top = Math.max(1, ...six.map((x) => x.total));
    const t = tab || "qc";
    $("#eoBody").innerHTML = `
      <div class="eo-mini">
        <div class="tiles">
          <div class="tile"><span class="tile-ic">${ic("shield")}</span><div class="k">QC This Month</div><div class="v">${qNow.length}</div><small>${avgScore == null ? "No result yet" : `${passNow} pass · ${scored.length - passNow} fail · average ${avgScore} / 100`}</small></div>
          <div class="tile"><span class="tile-ic">${ic("wallet")}</span><div class="k">This Month</div><div class="v">${peso(sum(byMonth.get(now) || []))}</div><small>${(byMonth.get(now) || []).length} voucher(s)</small></div>
          <div class="tile"><span class="tile-ic">${ic("wallet")}</span><div class="k">Last Month</div><div class="v">${peso(sum(byMonth.get(last) || []))}</div><small>${monthText(last)}</small></div>
          ${toCollect.length ? `<div class="tile warn"><span class="tile-ic">${ic("clock")}</span><div class="k">To Collect</div><div class="v">${peso(sum(toCollect))}</div><small>${toCollect.length} voucher(s)${toCollect.filter(overdue).length ? ` · ${toCollect.filter(overdue).length} expired` : ""} · not counted until paid</small></div>` : ""}
        </div>
        <div class="eo-bars" aria-label="Collection by month">${six.map((x) => `<button type="button" class="eo-bar${x.m === now ? " now" : ""} ${x.total >= six.reduce((a, y) => a + y.total, 0) / 6 ? "up" : "dn"}" data-m="${x.m}" title="${esc(monthText(x.m))}: PHP ${peso(x.total)}">
          <span class="eo-fill" style="height:${Math.max(3, Math.round((x.total / top) * 100))}%"></span><small>PHP ${short(x.total)}</small><b>${monthShort(x.m)}</b></button>`).join("")}</div>
      </div>
      <div class="tabs" id="eoTabs"><button type="button" data-t="qc" class="${t === "qc" ? "on" : ""}">QC Test</button><button type="button" data-t="cv" class="${t === "cv" ? "on" : ""}">Collection Voucher</button></div>
      <div id="eoTab"></div>`;
    const qcCols = [{ label: "QC No", get: (r) => r.qc_no }, { label: "Date", get: (r) => mdy(r.created_at) }, { label: "Serial No", get: (r) => r.serial_no || "" },
      { label: "Item", get: (r) => r.item || "" }, { label: "Brand", get: (r) => r.brand || "" }, { label: "Batch", get: (r) => r.batch || "" }, { label: "CTN", get: (r) => r.ctn || "" },
      { label: "Qty", num: true, get: (r) => (r.qty == null ? "" : E.qtyText(r.qty)) },
      { label: "Score", num: true, get: (r) => (r.score == null ? "—" : `${r.score} / 100`) },
      { label: "Result", html: (r) => { const v = verdict(r.score); return v ? pill(v === "PASS" ? "approved" : "rejected", v) : ""; } }, { label: "Status", html: (r) => pill(r.status === "done" ? "approved" : "pending", r.status === "done" ? "TESTED" : "NOT TESTED YET") }];
    const cvCols = [{ label: "Voucher No", get: (r) => r.cv_no }, { label: "Date", get: (r) => mdy(r.cv_date) }, { label: "Received From", get: (r) => r.received_from },
      { label: "Method", get: methodText }, { label: "Amount", num: true, get: (r) => peso(r.amount) }, { label: "Status", html: cvState },
      { label: "Receipt", html: (r) => (r.receipt_path ? pill("approved", "ON FILE") : pill("pending", "NO RECEIPT")) }, { label: "Made By", get: (r) => r.created_by_name || "" }];
    const show = (k, m) => {
      $$("#eoTabs button").forEach((b) => b.classList.toggle("on", b.dataset.t === k));
      const box = $("#eoTab");
      if (k === "qc") {
        box.innerHTML = `<div class="btnrow">${canW() ? `<a class="btn primary" href="#newqc">${ic("plus")} New QC Test</a>` : ""}<button type="button" class="btn" id="qcPlain">${ic("print")} Print QC Test Form</button></div>
          
          <div class="qc-find"><input type="search" id="qcFind" placeholder="Search: QC No, serial, item, brand, batch, CTN — or scan the barcode" aria-label="Search QC tests" autocomplete="off">
            <button type="button" class="btn" id="qcScan">${ic("scan")} Scan</button></div>
          <div id="qcGrid"></div>`;
        // a barcode (typed by a scanner, or the QC number) opens that QC test at once; any other words filter the list
        const norm = (q) => { const m = /EMONQCK?\|\s*(QC-\d{4}-\d+)/i.exec(q); return (m ? m[1] : q).trim().toLowerCase(); };
        // the words of each test, made once (the list is filtered on every key)
        const hay = tests.map((r) => [r.qc_no, r.serial_no, r.item, r.brand, r.batch, r.ctn].map((x) => String(x || "").toLowerCase()));
        let shown = tests, lastW = null;
        const paint = () => {
          const w = norm($("#qcFind").value);
          if (w === lastW) return;
          lastW = w;
          shown = w ? tests.filter((r, i) => hay[i].some((x) => x.includes(w))) : tests;
          $("#qcGrid").innerHTML = E.grid({ cols: qcCols, rows: shown, onRow: true, empty: w ? "No QC test matches that." : "No QC tests yet." });
          E.bindGrid($("#qcGrid"), shown, (r) => (location.hash = "qc/" + r.id));
        };
        // 3.35: a long list is drawn once typing pauses; Enter (a barcode scanner ends with it) draws it at once
        let timer = null;
        $("#qcFind").oninput = () => { clearTimeout(timer); if (tests.length > 300) timer = setTimeout(paint, 120); else paint(); };
        $("#qcFind").onkeydown = (e) => {
          if (e.key !== "Enter") return;
          clearTimeout(timer); paint();
          if (shown.length === 1) { e.preventDefault(); location.hash = "qc/" + shown[0].id; }
        };
        $("#qcScan").onclick = () => E.scanDialog((text) => E.openScanned(text));
        $("#qcPlain").onclick = printBlankQc;
        paint();
        return;
      }
      if (m) {
        const rs = byMonth.get(m) || [];
        box.innerHTML = `<div class="btnrow"><button type="button" class="btn small" id="cvBack">${ic("back")} All months</button><b class="po-mh">${esc(monthText(m))}</b>
          <button type="button" class="btn small" id="cvPrintM">${ic("print")} PDF</button></div>
          ${E.grid({ cols: cvCols, rows: rs, onRow: true, empty: "No collection this month." })}
          <div class="lp-sum"><span>Vouchers</span><b>${rs.length}</b><span>Total collected</span><b>PHP ${peso(sum(rs))}</b></div>`;
        E.bindGrid(box, rs, (r) => (location.hash = "collection/" + r.id));
        $("#cvBack").onclick = () => show("cv");
        $("#cvPrintM").onclick = () => E.openPreview(`Collection ${monthText(m)}`, monthPages(m, rs));
        return;
      }
      box.innerHTML = `${canW() ? `<div class="btnrow"><a class="btn primary" href="#newcollection">${ic("plus")} New Collection Voucher</a></div>` : ""}
        ${toCollect.length ? `<h3 class="sec">${ic("clock")} Unpaid — To Collect (${toCollect.length}) · PHP ${peso(sum(toCollect))}</h3><div id="cvUnpaid">${E.grid({ cols: cvCols, rows: toCollect, onRow: true })}</div><h3 class="sec">Collected — by month</h3>` : ""}
        <div id="cvMonths">${E.grid({ cols: [{ label: "Month", get: (r) => monthText(r.m) }, { label: "Vouchers", num: true, get: (r) => r.n }, { label: "Total Collected", num: true, get: (r) => peso(r.total) }],
          rows: monthRows, onRow: true, empty: "No collection recorded yet." })}</div>`;
      if ($("#cvUnpaid")) E.bindGrid($("#cvUnpaid"), toCollect, (r) => (location.hash = "collection/" + r.id));
      E.bindGrid($("#cvMonths"), monthRows, (r) => show("cv", r.m));
    };
    $$("#eoTabs button").forEach((b) => (b.onclick = () => show(b.dataset.t)));
    $$(".eo-bar").forEach((b) => (b.onclick = () => show("cv", b.dataset.m)));
    show(t, month);
    E.setRecords(`QC tests: ${tests.length} · vouchers: ${vouchers.length}${toCollect.length ? ` · unpaid: ${toCollect.length}` : ""}`);
  };

  // ======================================================================
  // QC Test (3.33): the plain QC TEST form (no barcode) is printed from Download Forms and filled in on paper. Then Add QC Test
  // takes every detail at once (goods, Qty by color, the 10 checks, notes); when it is submitted the 2 stickers open to print:
  // one goes on the paper form, which is then scanned in. The page of a QC test shows all of it and can update it.
  // ======================================================================
  const FRESH = new Set(); // a QC test just added or updated: its stickers open
  const MAX_COLORS = 12;
  V.newqc = () => {
    if (!canW()) { location.hash = "eooffice"; return; }
    E.shell("newqc", "New QC Test", busy());
    draw({}, { checks: {}, numbers: {}, docs: [] });
  };

  const boxTick = (on) => `<span class="qc-box${on ? " on" : ""}"></span>`;
  const numOf = (r, k) => (r?.numbers?.[k] ?? (k === "mending" ? r?.mending_limit : "") ?? "");
  // One check is "fail" (ticked), "pass" or "" (not checked yet). A saved test has every check decided, so a check that is not a
  // fail is a pass; r.choice (the screen before it is saved) says it directly.
  const choiceOf = (t, r, k) => (r?.choice ? r.choice[k] || "" : r?.checks?.[k] ? "fail" : t.status === "done" ? "pass" : "");
  const tally = (t, r) => {
    let pass = 0, fail = 0, open = 0;
    for (const [k] of CHECKS) { const c = choiceOf(t, r, k); if (c === "fail") fail++; else if (c === "pass") pass++; else open++; }
    const score = t.score != null ? Number(t.score) : open ? null : 100 - 10 * fail;
    return { pass, fail, open, score, verdict: verdict(score) };
  };
  // Qty Found: the pieces written for the Fail checks, added together (the stickers show the goods Qty)
  const qtyFound = (t, r) => CHECKS.reduce((n, [k]) => n + (choiceOf(t, r, k) === "fail" ? parseInt(String(r?.numbers?.[k] ?? "").replace(/[^\d]/g, ""), 10) || 0 : 0), 0);
  // What the stickers say: once every check is decided (nothing before that)
  const resultOf = (t, r) => {
    const T = r ? tally(t, r) : null;
    return T && !T.open && T.score != null ? { ...T, qty: qtyFound(t, r), when: t.tested_at || new Date().toISOString(), by: t.tested_by_name || S.profile?.full_name || "" } : null;
  };
  // The result sticker: the logo, the barcode with the QC number, the date, the Qty of the goods (empty to write by hand when it was
  // not written), the result (3.33: PASS in green, FAIL in red) and who checked it.
  // 3.99.108: the sticker in the security layout: microtext lines "EMON OVERRUNS · QC TEST RESULT · QC no" (whole words)
  const qcMicro = (t) => `<div class="qc-micro">${Array.from({ length: 5 }, () => [C.company.name, "QC TEST RESULT", t.qc_no]).flat().map((w) => `<span>${esc(w)}</span>`).join("")}</div>`;
  const qcCard = (t, res, code = null) => `<div class="qc-card${code != null ? " qc-sec" : ""}">${code != null ? qcMicro(t) : ""}<div class="qc-card-h">${E.logoHtml("qc-card-logo")}<b>QC TEST RESULT</b></div>
    <div class="qc-card-code"><img src="${E.pdf417DataUrl("EMONQC|" + t.qc_no)}" alt="" class="ph-bar"><div class="mono">${esc(t.qc_no)}</div></div>
    <div class="qc-card-row"><span>Checked Date</span><b>${res ? esc(mdy(res.when)) : ""}</b></div>
    <div class="qc-card-row"><span>Qty Found</span><b>${res && t.qty != null ? esc(E.qtyText(t.qty)) : ""}</b></div>
    <div class="qc-card-row"><span>Result</span><b class="qc-res">${res ? `Pass ${res.pass} · Fail ${res.fail}` : ""}</b><b class="qc-verdict${res ? " " + res.verdict.toLowerCase() : ""}">${res ? res.verdict : ""}</b></div>
    <div class="qc-card-row"><span>Check By</span><b>${res ? esc(res.by) : ""}</b></div>
    ${code != null ? `<div class="qc-card-seal">${E.secSeal(t.qc_no, { code, trx: t.id, by: E.eoidOf?.(t.created_by) || "" })}</div>${qcMicro(t)}` : ""}</div>`;
  // The 2 stickers on plain paper: nothing else on the page (no heading, no footer, no date).
  // 3.99.106: each sticker carries the security seal of the QC test (its unique seal no)
  const stickerPage = (t, res, code = "") => `<div class="qc-cards qc-sticker">${qcCard(t, res, code)}${qcCard(t, res, code)}</div>`;
  const openStickers = async (t, r) => { const code = await E.sealCode("qc", t.qc_no); E.openPreview(`QC Stickers ${t.qc_no}`, [stickerPage(t, resultOf(t, r), code)], { bare: true, trx: t.id }); };

  // The plain QC TEST form (Download Forms): no barcode and no number, filled in by hand; the result sticker goes in its box.
  function qcPaper() {
    const rows = CHECKS.map(([k, label], i) => `<tr><td class="qx-n">${i + 1}</td><td class="qx-c">${esc(label)}${k === "mending" ? ` <span class="qx-lim">&nbsp;</span>` : ""}</td>
      <td class="qx-b">${boxTick(false)}</td><td class="qx-b">${boxTick(false)}</td><td class="qx-q"><span class="qc-line"></span></td></tr>`).join("");
    const pair = `<td class="qx-cc"></td><td class="qx-cq"></td>`, sum = (k) => `<div class="qx-sum"><small>${esc(k)}</small><b>&nbsp;</b></div>`;
    return `<div class="qx-plain">${E.printHead("QC TEST", `<div class="qx-date"><small>Date</small><b>&nbsp;</b></div>`)}
      ${E.cxSec("Goods")}${E.cxKv([["Item", ""], ["Brand", ""], ["Serial No", ""], ["Batch", ""], ["CTN", ""], ["Qty (pcs)", ""]].map(([k, v]) => [k, v, "blank"]), "c3")}
      <div class="qx-h">QTY BY COLOR <small>Write each color and its pieces; added up they are the Qty.</small></div>
      <table class="qx-t qx-col"><thead><tr>${`<th class="qx-cc">Color</th><th class="qx-cq">Pcs</th>`.repeat(3)}</tr></thead><tbody><tr>${pair.repeat(3)}</tr><tr>${pair.repeat(3)}</tr></tbody></table>
      <div class="qx-h">QUALITY CHECK <small>Pass / Fail</small></div>
      <table class="qx-t"><thead><tr><th class="qx-n">#</th><th class="qx-c">Check</th><th class="qx-b">Pass</th><th class="qx-b">Fail</th><th class="qx-q">Qty Found</th></tr></thead><tbody>${rows}</tbody></table>
      <div class="qx-h">RESULT <small>To PASS the QC test the score must be ${PASS_MARK} or more. Each FAIL takes 10 points off.</small></div>
      <div class="qx-res">${sum("Total Pass")}${sum("Total Fail")}${sum("Qty Found")}<div class="qx-sum qx-verdict"><small>QC Result</small><span>${boxTick(false)} PASS</span><span>${boxTick(false)} FAIL</span></div></div>
      <div class="qx-foot"><div class="qx-foot-l"><div class="qx-notes"><b>NOTES</b></div>
        <div class="qx-sign"><div><b>&nbsp;</b><span>Checked By · Signature</span></div><div><b>&nbsp;</b><span>Checked Date</span></div></div></div>
        <div class="qx-stk"><span>QC TEST RESULT STICKER</span><small>Stick the sticker here</small></div></div></div>`;
  }
  const printBlankQc = () => E.openPreview("QC Test Form", [qcPaper()], { onePage: true });

  V.qc = async (id) => {
    E.shell("qc", "QC Test", busy());
    const here = E.stillHere();
    const [tq, rq] = await Promise.all([sb.from("qc_tests").select("*").eq("id", id).maybeSingle(), sb.from("qc_results").select("*").eq("qc_id", id).maybeSingle()]);
    if (!here()) return;
    if (tq.error && notSet(tq.error)) { $("#main").innerHTML = needUpdate; return; }
    const t = tq.data;
    if (!t) { $("#main").innerHTML = `<div class="empty">QC test not found. <a href="#eooffice">Back to Manila Office</a></div>`; return; }
    if (rq.error && /qc_results|permission/i.test(rq.error.message || "")) { $("#main").innerHTML = `<div class="empty">QC Test needs the database update <b>025_qc_simple.sql</b>. Run it in the Supabase SQL Editor.</div>`; return; }
    const r = rq.data || { checks: {}, numbers: {}, docs: [] };
    $(".band h1") && ($(".band h1").textContent = `QC Test › ${t.qc_no}`);
    draw(t, r);
    if (FRESH.delete(id) && t.status === "done") openStickers(t, r);
    E.setRecords(`QC test: ${t.qc_no}`);
  };

  // 3.99.160: the uploads of a QC test (the paper form with its sticker): the form logo is shown, press it to open.
  // canRemove: a submitted (locked) QC test keeps its uploads; only the Director removes one.
  function qcDocs(t, docs, here, canRemove, setBusy) {
    let busyUp = false;
    const paintDocs = () => {
      $("#qcDocs").innerHTML = docs.length ? docs.map((p, i) => `<div class="qc-doc"><button type="button" class="qc-doc-open" data-i="${i}" aria-label="Open upload ${i + 1}">${E.logoHtml("qc-doc-logo")}
          <b>QC FORM</b><small>Press to open${docs.length > 1 ? ` · ${i + 1}` : ""}</small></button>${canRemove ? `<button type="button" class="qc-doc-rm" data-r="${i}" aria-label="Remove">${ic("trash")}</button>` : ""}</div>`).join("")
        : `<div class="empty small">No form uploaded.</div>`;
      $("#qcUpL").hidden = docs.length >= 6;
      $$("#qcDocs .qc-doc-open").forEach((b) => (b.onclick = () => E.viewFile({ storage_path: docs[Number(b.dataset.i)], mime: "", file_name: `${t.qc_no} QC Form` })));
      $$("#qcDocs .qc-doc-rm").forEach((b) => (b.onclick = async () => {
        if (!(await E.confirmBox(`Remove this upload of <b>${esc(t.qc_no)}</b>? You can upload it again.`, { ok: "Remove", danger: true }))) return;
        const keep = docs.filter((_, i) => i !== Number(b.dataset.r));
        if (busyUp) return toast("Wait until the upload is finished.", true);
        const { data: d, error } = await sb.rpc("qc_set_docs", { p_id: t.id, p_docs: keep });
        if (error) return fail(error, "Could not remove the file");
        docs.splice(0, docs.length, ...keep);
        if (d.removed?.length) sb.storage.from("records").remove(d.removed).then(() => {}, () => {});
        if (here()) paintDocs();
      }));
    };
    paintDocs();
    $("#qcUp").onchange = async (e) => {
      const picked = Array.from(e.target.files).slice(0, 6 - docs.length); e.target.value = "";
      if (!picked.length || busyUp) return;
      busyUp = true; setBusy(true);
      const lab = $("#qcUpL"); lab.classList.add("disabled");
      const added = [];
      for (const raw of picked) {
        if (raw.size > 25 * 1024 * 1024) { toast(`${raw.name} is larger than 25 MB and was skipped.`, true); continue; }
        const f = await E.slimFile(raw);
        const path = `qc/${t.id}/doc_${Date.now()}_${rand()}.${E.extOf(f)}`;
        const up = await sb.storage.from("records").upload(path, f, { contentType: f.type || "application/octet-stream" });
        if (up.error) { toast("A file could not be uploaded: " + up.error.message, true); continue; }
        added.push(path);
      }
      const finish = () => { busyUp = false; setBusy(false); if (here()) lab.classList.remove("disabled"); };
      if (!added.length) return finish();
      const { error } = await sb.rpc("qc_set_docs", { p_id: t.id, p_docs: [...docs, ...added] });
      if (error) { sb.storage.from("records").remove(added).then(() => {}, () => {}); finish(); return fail(error, "Could not save the upload"); }
      docs.push(...added);
      finish();
      toast("Upload saved.");
      if (here()) paintDocs();
    };
  }

  // 3.99.160: a SUBMITTED QC test: one clear page that cannot be changed. Only the paper form can still be uploaded
  // (the sticker goes on it after the test); the Director alone removes an upload or deletes the QC test.
  function drawLocked(t, r) {
    const here = E.stillHere(), docs = [...(r.docs || [])];
    const res = resultOf(t, r) || { verdict: verdict(t.score) || "", score: t.score, pass: 0, fail: 0, qty: 0, when: t.tested_at, by: t.tested_by_name || "" };
    const vd = String(res.verdict || "").toLowerCase();
    const lines = (Array.isArray(t.qty_lines) ? t.qty_lines : []).filter((l) => l && (l.c || l.q != null));
    const kv = (k, v) => `<div class="qcl-kv"><small>${esc(k)}</small><b>${esc(v == null || v === "" ? "—" : String(v))}</b></div>`;
    const row = ([k, label], i) => {
      const c = choiceOf(t, r, k), n = r.numbers?.[k];
      return `<div class="qcl-row ${c}"><span class="qcl-n">${i + 1}</span><span class="qcl-l">${esc(label)}${k === "mending" && t.mending_max ? ` <em>${esc(t.mending_max)}</em>` : ""}</span>
        ${c === "fail" && n ? `<span class="qcl-q">${esc(n)} pcs</span>` : ""}<span class="qcl-pf ${c}">${c === "fail" ? `${ic("x")} FAIL` : `${ic("check")} PASS`}</span></div>`;
    };
    $("#main").innerHTML = `<div class="qcl">
      <section class="qcl-hero ${vd}">
        <div class="qcl-verd"><b>${esc(res.verdict || "—")}</b><span>${esc(String(res.score ?? "—"))} / 100</span></div>
        <div class="qcl-m"><h2>${esc(t.qc_no)}</h2><p>${esc([t.item, t.brand].filter(Boolean).join(" · ") || "QC TEST")}</p>
          <div class="qcl-chips"><span class="lock">${ic("key")} SUBMITTED · LOCKED</span><span>Pass ${res.pass} · Fail ${res.fail}</span>${res.qty ? `<span>Qty Found ${esc(String(res.qty))}</span>` : ""}</div>
          <small>Checked ${esc(mdy(res.when))}${res.by ? ` by ${esc(res.by)}` : ""}</small></div>
      </section>
      <div class="qcl-grid">
        <section class="qcl-card"><h3>${ic("box")} Goods</h3>
          <div class="qcl-kvs">${kv("QC No", t.qc_no)}${kv("Date", mdy(t.created_at))}${kv("Serial No", t.serial_no)}${kv("Item", t.item)}${kv("Brand", t.brand)}${kv("Batch", t.batch)}${kv("CTN", t.ctn)}${kv("Total Qty (pcs)", t.qty != null ? E.qtyText(t.qty) : "")}</div>
          ${lines.length ? `<div class="qcl-sub">Qty by Color</div><div class="qcl-colors">${lines.map((l) => `<span>${esc(l.c || "—")}${l.q != null ? ` <b>${esc(E.qtyText(l.q))}</b>` : ""}</span>`).join("")}</div>` : ""}</section>
        <section class="qcl-card"><h3>${ic("shield")} Quality Check</h3><div class="qcl-list">${CHECKS.map(row).join("")}</div></section>
      </div>
      ${r.remarks ? `<section class="qcl-card"><h3>${ic("doc")} Notes</h3><p class="qcl-notes">${esc(r.remarks)}</p></section>` : ""}
      <section class="qcl-card"><h3>${ic("upload")} QC Form (paper copy)</h3>
        
        <div class="qc-docs" id="qcDocs"></div>
        <div class="btnrow"><label class="btn primary" for="qcUp" id="qcUpL">${ic("upload")} Upload Form</label><input type="file" id="qcUp" hidden multiple accept="image/*,application/pdf" data-save-now></div></section>
      <div class="qcl-foot"><span class="qcl-note">${ic("key")} Submitted QC tests are locked: the result cannot be changed.</span>
        <button type="button" class="btn primary" id="qcSticker">${ic("print")} Print 2 Stickers</button>${isAdmin() ? `<button type="button" class="btn danger" id="qcDel">${ic("trash")} Delete</button>` : ""}<a class="btn" href="#eooffice">Close</a></div>
    </div>`;
    qcDocs(t, docs, here, isAdmin(), () => {});
    $("#qcSticker").onclick = () => openStickers(t, r);
    if ($("#qcDel")) $("#qcDel").onclick = async () => {
      if (!(await E.confirmBox(`Delete QC test <b>${esc(t.qc_no)}</b> with its result and uploads? This cannot be undone.`, { ok: "Delete", danger: true }))) return;
      const { data: gone, error } = await sb.rpc("delete_qc", { p_id: t.id });
      if (error) return fail(error, "Could not delete");
      if (gone?.length) sb.storage.from("records").remove(gone).then(() => {}, () => {});
      toast("Deleted."); location.hash = "eooffice";
    };
  }

  // Add QC Test (t = {}) and the page of a QC test: every detail on one screen
  function draw(t, r) {
    if (t.id && t.status === "done") return drawLocked(t, r); // 3.99.160: submitted: locked, nothing can be changed
    const isNew = !t.id, here = E.stillHere();
    let busyUp = false; // a paper copy is being uploaded
    const docs = [...(r.docs || [])];
    const start = Object.fromEntries(CHECKS.map(([k]) => [k, choiceOf(t, r, k)]));
    const done = t.status === "done", res = done ? resultOf(t, r) : null;
    const full = isNew || "qty" in t; // the server has 043_qc_qty.sql: the goods, the Qty, the colors and the mending limit can be saved
    const off = full ? "" : " disabled";
    let manual = t.score != null && t.score !== 100 - 10 * Object.values(start).filter((c) => c === "fail").length;
    const lines = Array.isArray(t.qty_lines) && t.qty_lines.length ? t.qty_lines : [{}];
    const colorRow = (l = {}) => `<div class="qc-color"><input type="text" class="qcC" maxlength="30" placeholder="Color, e.g. WHITE" value="${esc(l.c || "")}" aria-label="Color"${off}>
      <input type="text" class="qcQ" inputmode="numeric" maxlength="9" placeholder="Pcs" value="${esc(digits(l.q))}" aria-label="Pieces of this color"${off}>
      <button type="button" class="linkbtn del qcX" aria-label="Remove this color"${off}>${ic("x")}</button></div>`;
    const field = (id, label, v, max, ph = "") => `<label for="${id}">${label}</label><input type="text" id="${id}" maxlength="${max}" value="${esc(v || "")}"${ph ? ` placeholder="${ph}"` : ""}${off}>`;
    $("#main").innerHTML = `<div class="window"><div class="wtitle">${isNew ? "Add QC Test" : `${esc(t.qc_no)}${t.item ? ` · ${esc(t.item)}` : ""} ${pill(done ? "approved" : "pending", done ? "TESTED" : "NOT TESTED YET")}`}</div><div class="wbody">
      ${isNew ? `` : ""}
      ${res ? `<div class="qc-banner ${res.verdict.toLowerCase()}"><b>${res.verdict}</b><span>${res.score} / 100 · Pass ${res.pass} · Fail ${res.fail}${t.qty != null ? ` · Qty ${E.qtyText(t.qty)}` : ""}${res.qty ? ` · Qty Found ${res.qty}` : ""}</span><small>Checked ${esc(mdy(res.when))}${res.by ? ` by ${esc(res.by)}` : ""}</small></div>` : ""}
      ${isNew ? "" : `<div class="pgrid2 qc-head">${E.cell("QC No", t.qc_no)}${E.cell("Date", mdy(t.created_at))}</div>`}
      ${full ? "" : `<div class="banner warn">${ic("bell")} The goods, the Qty, the colors and the mending number need the database update 043_qc_qty.sql to be changed here. Ask EMON HASAN.</div>`}
      <fieldset class="opt"><legend>Goods</legend><div class="fields wide">
        ${field("qcSerial", "Serial No", t.serial_no, 60)}${field("qcItem", "Item", t.item, 120, "e.g. LADIES TENTOP")}${field("qcBrand", "Brand", t.brand, 80)}
        ${field("qcBatch", "Batch", t.batch, 60)}${field("qcCtn", "CTN", t.ctn, 60, "Carton number")}</div></fieldset>
      <fieldset class="opt"><legend>Qty by Color</legend>
        <div class="qc-colors" id="qcColors">${lines.map(colorRow).join("")}</div>
        <button type="button" class="btn small" id="qcAddColor"${off}>${ic("plus")} Add Color</button>
        <div class="qc-qty"><label for="qcQty">Total Qty (pcs)</label><input type="text" id="qcQty" inputmode="numeric" maxlength="9" placeholder="e.g. 420" value="${esc(digits(t.qty))}"${off}>
          <small class="muted" id="qcQtyHint"></small></div></fieldset>
      <fieldset class="opt"><legend>Quality Check</legend>

        <div class="btnrow" style="margin:0 0 8px"><button type="button" class="btn small" id="qcAllPass">${ic("check")} All Pass</button><span class="qc-tally" id="qcTally"></span></div>
        <div class="qc-list" id="qcList">${CHECKS.map(([k, label], i) => `<div class="qc-row pf" data-k="${k}"><span class="qc-n">${i + 1}</span>
          <span class="qc-t"><b>${esc(label)}${k === "mending" ? ` <input type="text" class="qc-lim" id="qcMend" maxlength="20" placeholder="60 PCS / 35%" value="${esc(t.mending_max || "")}" aria-label="Mending not more than (for example 60 PCS or 35%)"${off}>` : ""}</b></span>
          <span class="qc-pf" role="radiogroup" aria-label="${esc(label)}"><label class="qc-pass"><input type="radio" name="qc_${k}" value="pass"${start[k] === "pass" ? " checked" : ""}><span>Pass</span></label><label class="qc-fail"><input type="radio" name="qc_${k}" value="fail"${start[k] === "fail" ? " checked" : ""}><span>Fail</span></label></span>
          <input type="text" class="qc-num" data-n="${k}" inputmode="numeric" maxlength="9" placeholder="Pcs" value="${esc(String(numOf(r, k)))}" aria-label="${esc(label)} Qty Found (not required)"${start[k] === "fail" ? "" : " hidden"}></div>`).join("")}</div>
        <div class="qc-score"><label for="qcTotal">Total Score</label><input type="number" id="qcTotal" min="0" max="100" step="1" inputmode="numeric" value="${t.score ?? 100}"><span class="qc-big">/ 100</span>
          <span class="qc-verd" id="qcVerd"></span><small class="muted" id="qcHint"></small></div></fieldset>
      <fieldset class="opt"><legend>Notes</legend>
        <textarea id="qcNotes" rows="3" maxlength="1000" placeholder="Notes about the goods or the check, e.g. DOMINANT: 50 OF WHITE" aria-label="Notes">${esc(r.remarks || "")}</textarea></fieldset>
      ${isNew ? "" : `<fieldset class="opt"><legend>Upload the Form</legend>
        
        <div class="qc-docs" id="qcDocs"></div>
        <div class="btnrow"><label class="btn primary" for="qcUp" id="qcUpL">${ic("upload")} Upload Form</label><input type="file" id="qcUp" hidden multiple accept="image/*,application/pdf" data-save-now></div></fieldset>`}
    </div><div class="wfoot">${isNew ? `<button type="button" class="btn" id="qcCancel">Cancel</button><button type="button" class="btn primary" id="qcSave">${ic("check")} Submit QC Test</button>`
      : `<button type="button" class="btn primary" id="qcSave">${ic("check")} ${done ? "Update" : "Save"}</button><button type="button" class="btn" id="qcSticker"${done ? "" : " disabled"}>${ic("print")} Print 2 Stickers</button>
      ${isAdmin() ? `<button type="button" class="btn danger" id="qcDel">${ic("trash")} Delete</button>` : ""}<a class="btn" href="#eooffice">Close</a>`}</div></div>`;
    const choice = (k) => $(`#qcList input[name="qc_${k}"]:checked`)?.value || "";
    // the colors written (a line with a color or pieces) and their pieces added up (null when no line has pieces)
    const colorsNow = () => $$("#qcColors .qc-color").map((x) => ({ c: $(".qcC", x).value.trim().toUpperCase(), q: pcs($(".qcQ", x).value) })).filter((l) => l.c || l.q != null);
    const colorSum = (ls) => (ls.some((l) => l.q != null) ? ls.reduce((s, l) => s + (l.q || 0), 0) : null);
    const read = () => {
      const pick = {}, checks = {}, numbers = {};
      for (const [k] of CHECKS) { const v = choice(k); pick[k] = v; checks[k] = v === "fail"; const n = $(`#qcList input[data-n="${k}"]`).value.trim(); if (v === "fail" && n) numbers[k] = n; }
      return { choice: pick, checks, numbers, score: $("#qcTotal").value, notes: $("#qcNotes").value.trim(), lines: colorsNow(), qty: $("#qcQty").value, mending: $("#qcMend").value.trim(),
        goods: { serial_no: $("#qcSerial").value, item: $("#qcItem").value, brand: $("#qcBrand").value, batch: $("#qcBatch").value, ctn: $("#qcCtn").value } };
    };
    // the Total Qty follows the colors when they have pieces; otherwise it is written
    const sumColors = () => {
      const s = colorSum(colorsNow()), q = $("#qcQty");
      if (s != null) q.value = String(s);
      q.readOnly = s != null || !full;
      $("#qcQtyHint").textContent = s != null ? "Added up from the colors. It prints as QTY FOUND on the 2 stickers." : "Write the total, or add the colors above. It prints as QTY FOUND on the 2 stickers.";
    };
    $("#qcColors").oninput = (e) => { if (e.target.classList.contains("qcQ")) e.target.value = digits(e.target.value); sumColors(); };
    $("#qcColors").onclick = (e) => {
      const x = e.target.closest(".qcX"); if (!x) return;
      x.closest(".qc-color").remove();
      if (!$("#qcColors .qc-color")) $("#qcColors").insertAdjacentHTML("beforeend", colorRow());
      sumColors();
    };
    $("#qcAddColor").onclick = () => {
      if ($$("#qcColors .qc-color").length >= MAX_COLORS) return toast(`Up to ${MAX_COLORS} colors.`, true);
      $("#qcColors").insertAdjacentHTML("beforeend", colorRow()); $("#qcColors .qc-color:last-child .qcC").focus();
    };
    $("#qcQty").oninput = (e) => (e.target.value = digits(e.target.value));
    const refresh = () => {
      let pass = 0, fail = 0, qty = 0;
      for (const [k] of CHECKS) { const v = choice(k), box = $(`#qcList input[data-n="${k}"]`); if (v === "pass") pass++; else if (v === "fail") { fail++; qty += parseInt(box.value, 10) || 0; } box.hidden = v !== "fail"; }
      const open = CHECKS.length - pass - fail;
      if (!manual) $("#qcTotal").value = 100 - 10 * fail;
      $("#qcTally").innerHTML = `Pass <b>${pass}</b> · Fail <b>${fail}</b>${qty ? ` · Qty Found <b>${qty}</b>` : ""}${open ? ` · Not checked <b>${open}</b>` : ""}`;
      const v = open || $("#qcTotal").value === "" ? "" : verdict($("#qcTotal").value);
      $("#qcVerd").textContent = v; $("#qcVerd").className = `qc-verd ${v.toLowerCase()}`;
      $("#qcHint").textContent = manual ? `To pass: ${PASS_MARK} or more.` : `Suggested: 100 − 10 for each Fail. You can write another total. To pass: ${PASS_MARK} or more.`;
    };
    $("#qcList").onchange = (e) => {
      if (e.target.type !== "radio") return;
      refresh();
      if (e.target.value === "fail") $(`#qcList input[data-n="${e.target.name.slice(3)}"]`)?.focus();
    };
    $("#qcList").oninput = (e) => { if (e.target.classList.contains("qc-num")) { e.target.value = e.target.value.replace(/\D/g, ""); refresh(); } }; // the Qty Found is a whole number
    $("#qcTotal").oninput = () => { manual = true; refresh(); };
    $("#qcAllPass").onclick = () => { for (const [k] of CHECKS) { if (!choice(k)) $(`#qcList input[name="qc_${k}"][value="pass"]`).checked = true; } refresh(); };
    sumColors(); refresh();
    if ($("#qcCancel")) $("#qcCancel").onclick = () => history.back();

    // Submit (Add QC Test) / Save / Update: everything is kept and the 2 stickers open to print
    $("#qcSave").onclick = async (e) => {
      const v = read(); const s = Number(v.score);
      const open = CHECKS.filter(([k]) => !v.choice[k]);
      if (open.length) { $(`#qcList [data-k="${open[0][0]}"]`)?.scrollIntoView({ block: "center" }); return toast(`Choose Pass or Fail for every check (${open.length} not checked).`, true); }
      if (v.score === "" || !Number.isInteger(s) || s < 0 || s > 100) return toast("Write the total score from 0 to 100.", true);
      if (busyUp) return toast("Wait until the upload is finished.", true);
      const result = { checks: v.checks, numbers: v.numbers, score: s, remarks: v.notes };
      const all = { ...v.goods, qty_lines: v.lines, qty: colorSum(v.lines) ?? pcs(v.qty), mending_max: v.mending, ...result };
      const btn = e.currentTarget; btn.disabled = true;
      let id = t.id;
      if (isNew) {
        let { data: d, error } = await sb.rpc("qc_add", { p_data: all });
        if (error && /qc_add|PGRST202|schema cache/i.test(`${error.code} ${error.message}`)) {
          // the server does not have 043 yet: the QC test is made as before (without the Qty, the colors and the mending limit)
          const c = await sb.rpc("create_qc", { p_data: v.goods });
          error = c.error;
          if (!error) { d = c.data; error = (await sb.rpc("qc_save", { p_id: d.id, p_data: result })).error; if (!error) toast("Saved without the Qty, the colors and the mending number: they need the database update 043_qc_qty.sql. Ask EMON HASAN.", true); }
        }
        if (error) { btn.disabled = false; return fail(error, notSet(error) ? "Run the database update 025_qc_simple.sql first" : "Could not add the QC test"); }
        id = d.id;
      } else {
        const { error } = await sb.rpc("qc_save", { p_id: t.id, p_data: full ? all : result });
        if (error) { btn.disabled = false; return fail(error, /qc_save|schema cache/i.test(error.message) ? "Run the database update 025_qc_simple.sql first" : "Could not save the result"); }
      }
      if (!here()) return; // the person went to another page while it was saved
      toast(`${isNew ? "QC test added" : "Saved"}. Total score ${s} / 100 — ${verdict(s)}.`);
      FRESH.add(id); // the page shows what was saved and the stickers open
      if (isNew) location.hash = "qc/" + id; else V.qc(id);
    };
    if (isNew) return;
    $("#qcSticker").onclick = () => {
      if (t.status !== "done") return;
      const v = read();
      if (v.score !== String(t.score) || CHECKS.some(([k]) => choice(k) !== start[k]) || (full && digits(colorSum(v.lines) ?? v.qty) !== digits(t.qty))) return toast("Press Update first: the stickers print the saved result.", true);
      openStickers(t, r);
    };
    qcDocs(t, docs, here, true, (b) => { busyUp = b; if ($("#qcSave")) $("#qcSave").disabled = b; });
    if ($("#qcDel")) $("#qcDel").onclick = async () => {
      if (!(await E.confirmBox(`Delete QC test <b>${esc(t.qc_no)}</b> with its result and uploads? This cannot be undone.`, { ok: "Delete", danger: true }))) return;
      const { data: gone, error } = await sb.rpc("delete_qc", { p_id: t.id });
      if (error) return fail(error, "Could not delete");
      if (gone?.length) sb.storage.from("records").remove(gone).then(() => {}, () => {});
      toast("Deleted."); location.hash = "eooffice";
    };
  }

  // ======================================================================
  // Collection Voucher
  // ======================================================================
  // The receipt picture with its empty area cut off: the paper is found (a dark table around it is cut), then the blank
  // paper above, below and at the sides of the writing. Gives the picture as it was when nothing can be cut.
  async function cutEmpty(file) {
    if (!file || !/^image\/(jpeg|png|webp|bmp)$/i.test(file.type || "")) return file;
    const url = URL.createObjectURL(file);
    try {
      const img = await new Promise((ok, bad) => { const i = new Image(); i.onload = () => ok(i); i.onerror = bad; i.src = url; });
      const W = img.naturalWidth, H = img.naturalHeight;
      if (!W || !H) return file;
      const k = Math.min(1, 900 / Math.max(W, H)), w = Math.max(1, Math.round(W * k)), h = Math.max(1, Math.round(H * k));
      const cv = document.createElement("canvas"); cv.width = w; cv.height = h;
      const g = cv.getContext("2d", { willReadFrequently: true }); g.drawImage(img, 0, 0, w, h);
      const px = g.getImageData(0, 0, w, h).data, lum = new Uint8Array(w * h), hist = new Uint32Array(256);
      for (let i = 0; i < w * h; i++) { const v = (px[i * 4] * 299 + px[i * 4 + 1] * 587 + px[i * 4 + 2] * 114) / 1000 | 0; lum[i] = v; hist[v]++; }
      let acc = 0, paper = 255; for (let v = 0; v < 256; v++) { acc += hist[v]; if (acc >= w * h * 0.95) { paper = v; break; } }
      if (paper < 120) return file; // a dark picture: nothing to cut
      const rowCov = (mask, x0, x1, y) => { let n = 0; for (let x = x0; x <= x1; x++) if (mask(lum[y * w + x])) n++; return n / (x1 - x0 + 1); };
      const colCov = (mask, y0, y1, x) => { let n = 0; for (let y = y0; y <= y1; y++) if (mask(lum[y * w + x])) n++; return n / (y1 - y0 + 1); };
      // 1. the paper: bright rows and columns (a dark table around it is cut)
      const bright = (v) => v >= paper - 45;
      let y0 = 0, y1 = h - 1, x0 = 0, x1 = w - 1;
      // (a narrow receipt strip is a small part of a row, so a row counts when 12% of it is paper)
      while (y0 < y1 && rowCov(bright, 0, w - 1, y0) < 0.12) y0++;
      while (y1 > y0 && rowCov(bright, 0, w - 1, y1) < 0.12) y1--;
      while (x0 < x1 && colCov(bright, y0, y1, x0) < 0.35) x0++;
      while (x1 > x0 && colCov(bright, y0, y1, x1) < 0.35) x1--;
      if (y1 - y0 < h * 0.25 || x1 - x0 < w * 0.1) return file; // no paper found: keep the picture
      // 2. the writing: dark rows and columns inside the paper; the blank paper around it is cut
      const ink = (v) => v < paper - 40;
      const minI = (len) => Math.max(2 / len, 0.004);
      let a = y0, b = y1, c = x0, d = x1;
      while (a < b && rowCov(ink, x0, x1, a) < minI(x1 - x0 + 1)) a++;
      while (b > a && rowCov(ink, x0, x1, b) < minI(x1 - x0 + 1)) b--;
      while (c < d && colCov(ink, a, b, c) < minI(b - a + 1)) c++;
      while (d > c && colCov(ink, a, b, d) < minI(b - a + 1)) d--;
      if (b - a < h * 0.04 || d - c < w * 0.04) { a = y0; b = y1; c = x0; d = x1; } // no writing found: keep the paper
      const padY = Math.round((b - a) * 0.03) + 6, padX = Math.round((d - c) * 0.03) + 6;
      a = Math.max(y0, a - padY); b = Math.min(y1, b + padY); c = Math.max(x0, c - padX); d = Math.min(x1, d + padX);
      if ((d - c + 1) * (b - a + 1) > w * h * 0.97) return file; // nothing worth cutting
      if (d - c < w * 0.1 || b - a < h * 0.1) return file; // too small to be a receipt: keep the picture
      const out = document.createElement("canvas"), sx = W / w, sy = H / h;
      const L = Math.max(1, Math.round((d - c + 1) * sx)), T = Math.max(1, Math.round((b - a + 1) * sy));
      out.width = L; out.height = T;
      out.getContext("2d").drawImage(img, Math.round(c * sx), Math.round(a * sy), L, T, 0, 0, L, T);
      const blob = await new Promise((ok) => out.toBlob(ok, "image/jpeg", 0.92));
      return blob ? new File([blob], (file.name || "Receipt").replace(/\.[^.]*$/, "") + ".jpg", { type: "image/jpeg", lastModified: Date.now() }) : file;
    } catch (_) { return file; } finally { URL.revokeObjectURL(url); }
  }

  V.newcollection = () => cvForm(null);
  V.editcollection = async (id) => {
    E.shell("editcollection", "Edit Collection Voucher", busy());
    const here = E.stillHere();
    const { data: v } = await sb.from("collection_vouchers").select("*").eq("id", id).maybeSingle();
    if (!here()) return;
    if (!v) { $("#main").innerHTML = `<div class="empty">Collection voucher not found.</div>`; return; }
    cvForm(v);
  };
  const canChange = (v) => isAdmin() || (v.created_by === meId() && Date.now() - new Date(v.created_at).getTime() < 864e5);

  async function cvForm(v) {
    if (!canW()) { location.hash = "eooffice"; return; }
    E.shell(v ? "editcollection" : "newcollection", v ? `Edit ${v.cv_no}` : "New Collection Voucher", `
      <form class="window" id="cvoForm" novalidate><div class="wtitle">${v ? `Collection Voucher ${esc(v.cv_no)}` : "Collection Voucher"}</div><div class="wbody">
        <fieldset class="opt"><legend>Collection</legend><div class="fields wide">
          <label for="cvDate">Date</label><input type="date" id="cvDate" value="${esc(v?.cv_date || isoToday())}">
          <label for="cvWho">Collected From</label><select id="cvWho"><option value="">Other person</option><option value="customer" ${v?.customer_id ? "selected" : ""}>Customer</option><option value="employee" ${v?.employee_id ? "selected" : ""}>Employee</option></select>
          <span class="cv-row cv-cust"${v?.customer_id ? "" : " hidden"}>Customer *</span><div class="cv-row cv-cust" id="cvCust"${v?.customer_id ? "" : " hidden"}></div>
          <label for="cvEmp" class="cv-row cv-emp"${v?.employee_id ? "" : " hidden"}>Employee *</label><select id="cvEmp" class="cv-row cv-emp"${v?.employee_id ? "" : " hidden"}><option value="">— Choose the employee —</option></select>
          <label for="cvFrom">Received From *</label><input type="text" id="cvFrom" maxlength="120" value="${esc(v?.received_from || "")}" placeholder="Name of the customer or person">
          <label for="cvAmt">Amount Collected *</label><input type="number" id="cvAmt" min="0" step="0.01" inputmode="decimal" value="${v ? num(v.amount) : ""}">
          <label for="cvMethod">Method</label><select id="cvMethod">${Object.entries(METHODS).map(([k, l]) => `<option value="${k}" ${v?.method === k ? "selected" : ""}>${esc(l)}</option>`).join("")}</select>
          <label for="cvRef">Reference No</label><input type="text" id="cvRef" maxlength="60" value="${esc(v?.reference_no || "")}">
          <label for="cvNote">Note</label><input type="text" id="cvNote" maxlength="300" value="${esc(v?.note || "")}"></div></fieldset>
        <fieldset class="opt"><legend>Receipt Picture</legend>
          
          <div class="cv-prev" id="cvPrev"></div>
          <div class="btnrow"><label class="btn primary" for="cvoFile">${ic("camera")} ${v?.receipt_path ? "Change Receipt" : "Add Receipt"}</label><input type="file" id="cvoFile" hidden accept="image/*,application/pdf">
            <label class="chk" id="cvWholeL" hidden><input type="checkbox" id="cvWhole"> Keep the whole picture (do not cut)</label></div></fieldset>
      </div><div class="wfoot"><button type="button" class="btn" id="cvCancel">Cancel</button><button type="submit" class="btn primary">${v ? "Save" : "Save Collection Voucher"}</button></div></form>`);
    const here = E.stillHere();
    if (v && !canChange(v)) { toast("Only EMON HASAN can change this voucher now.", true); location.hash = "collection/" + v.id; return; }
    let orig = null, ready = null, pending = null, token = 0, shownUrl = ""; // the picture chosen, the cleaned copy to save, the cleaning that is running
    const oldUrl = v?.receipt_path ? (await E.signedMap([v.receipt_path])).get(v.receipt_path) : "";
    if (!here() || !$("#cvPrev")) return;
    // 3.95: from a customer (their account no shows on the voucher), an employee (their ID no) or another person (nothing)
    let cust = null, empLoaded = false, presetting = true;
    const who = () => $("#cvWho").value;
    const fillFrom = (name) => { if (name && !presetting) $("#cvFrom").value = name; };
    const loadEmps = async () => {
      if (empLoaded) return;
      empLoaded = true;
      const { data, error } = await sb.rpc("cv_employees");
      const sel = $("#cvEmp");
      if (!sel?.isConnected) return;
      if (error) { empLoaded = false; sel.innerHTML = `<option value="">Run the database update 093_collection_voucher_key.sql first</option>`; return; }
      sel.innerHTML = `<option value="">— Choose the employee —</option>` + (data || []).map((e) => `<option value="${esc(e.id)}" data-name="${esc(e.name)}" ${e.id === v?.employee_id ? "selected" : ""}>${esc(`${e.name} · ${e.employee_no}${e.status !== "active" ? ` (${String(e.status).toUpperCase()})` : ""}`)}</option>`).join("");
    };
    const showWho = () => {
      $$(".cv-cust").forEach((x) => (x.hidden = who() !== "customer"));
      $$(".cv-emp").forEach((x) => (x.hidden = who() !== "employee"));
      if (who() === "employee") loadEmps();
    };
    const preset = v?.customer_id ? (await E.getCustomer(v.customer_id)) || undefined : undefined;
    if (!here() || !$("#cvCust")) return;
    E.customerPicker($("#cvCust"), { statuses: ["active", "suspended", "closed"], onPick: (c) => { cust = c; fillFrom(E.fullName(c)); }, preset });
    presetting = false;
    $("#cvWho").onchange = showWho;
    $("#cvEmp").onchange = (e) => fillFrom(e.target.selectedOptions[0]?.dataset.name);
    showWho();
    const paint = (src, note = "") => { const el = $("#cvPrev"); if (!el) return; el.innerHTML = src ? `<img src="${esc(src)}" alt="Receipt">${note ? `<small>${esc(note)}</small>` : ""}` : ""; };
    paint(oldUrl, oldUrl ? "Receipt on file" : "");
    // The newest choice wins; Save waits for the cleaning to finish.
    const prepare = () => {
      if (!orig) return Promise.resolve();
      const mine = ++token, whole = $("#cvWhole").checked, pic = orig;
      if ($("#cvPrev")) $("#cvPrev").innerHTML = busy("Cleaning the picture");
      pending = (async () => {
        const cut = whole ? pic : await cutEmpty(pic);
        const out = await E.slimFile(cut, "doc");
        if (mine !== token) return; // another picture was chosen meanwhile
        ready = out;
        if (shownUrl) URL.revokeObjectURL(shownUrl);
        shownUrl = URL.createObjectURL(out);
        paint(shownUrl, whole ? "Whole picture. This is the picture that will be saved." : cut === pic ? "Nothing to cut. This is the picture that will be saved." : "The empty area was cut off. This is the picture that will be saved.");
      })();
      return pending;
    };
    $("#cvoFile").onchange = async (e) => {
      const f = e.target.files[0]; e.target.value = "";
      if (!f) return;
      orig = f; ready = null; $("#cvWholeL").hidden = !/^image\//.test(f.type);
      if (!/^image\//.test(f.type)) { token++; ready = f; paint("", ""); $("#cvPrev").innerHTML = `<div class="empty small">${esc(f.name)}</div>`; return; }
      await prepare();
    };
    $("#cvWhole").onchange = prepare;
    $("#cvCancel").onclick = () => history.back();
    $("#cvoForm").onsubmit = async (e) => {
      e.preventDefault();
      const from = $("#cvFrom").value.trim(), amt = num($("#cvAmt").value);
      if (!from) return toast("Write who the money was collected from.", true);
      if (!(amt > 0)) return toast("Write the amount collected.", true);
      const w = who(), empId = $("#cvEmp").value;
      if (w === "customer" && !cust) return toast("Choose the customer.", true);
      if (w === "employee" && !empId) return toast("Choose the employee.", true);
      E.setBusy(e.target, true, "Saving");
      if (pending) await pending.catch(() => {}); // the receipt picture is ready before it is saved
      const { data: row, error } = await sb.rpc("save_collection", { p_id: v?.id || null, p_data: { cv_date: $("#cvDate").value || null, received_from: from, amount: amt,
        method: $("#cvMethod").value, reference_no: $("#cvRef").value, note: $("#cvNote").value,
        customer_id: w === "customer" ? cust.id : "", employee_id: w === "employee" ? empId : "" } });
      if (error) { E.setBusy(e.target, false); return fail(error, notSet(error) ? "Run the database update 024_eo_office.sql first" : "Could not save the voucher"); }
      if (ready) {
        const path = `collection/${row.id}/receipt_${Date.now()}_${rand()}.${E.extOf(ready)}`;
        const up = await sb.storage.from("records").upload(path, ready, { contentType: ready.type || "image/jpeg" });
        if (up.error) toast("The receipt could not be uploaded: " + up.error.message, true);
        else {
          const r = await sb.rpc("set_collection_receipt", { p_id: row.id, p_path: path });
          if (r.error) { toast("The receipt could not be saved: " + r.error.message, true); sb.storage.from("records").remove([path]).then(() => {}, () => {}); }
          else if (r.data) sb.storage.from("records").remove([r.data]).then(() => {}, () => {});
        }
      }
      toast(v ? "Saved." : `Collection voucher ${row.cv_no} saved.`);
      location.hash = "collection/" + row.id;
    };
  }

  V.collection = async (id) => {
    E.shell("collection", "Collection Voucher", busy());
    const here = E.stillHere();
    const { data: v, error } = await sb.from("collection_vouchers").select("*").eq("id", id).maybeSingle();
    if (!here()) return;
    if (error && notSet(error)) { $("#main").innerHTML = needUpdate; return; }
    if (!v) { $("#main").innerHTML = `<div class="empty">Collection voucher not found. <a href="#eooffice/cv">Back to Manila Office</a></div>`; return; }
    const url = v.receipt_path ? (await E.signedMap([v.receipt_path])).get(v.receipt_path) || "" : "";
    if (!here()) return;
    const isPdf = /\.pdf$/i.test(v.receipt_path || "");
    // 3.99.426: printed = locked for staff (only the Director changes it); every change is a new version (SQL 179)
    const [ver, vers] = await Promise.all([
      Promise.resolve(sb.rpc("doc_version", { p_id: v.id })).then((r) => (r.error ? null : r.data), () => null),
      isAdmin() ? Promise.resolve(sb.from("record_changes").select("action, changes, previous, actor_name, created_at").eq("target_id", v.id).in("action", ["edited", "correction", "correction approved"]).order("created_at")).then((r) => r.data || [], () => []) : []]);
    if (!here()) return;
    const locked = false; // 3.99.503: no lock after print (a printed voucher can still be changed; every change is a new version)
    const FIELD = { cv_date: "Date", received_from: "Received From", amount: "Amount", method: "Method", reference_no: "Reference No", note: "Note", customer_id: "Customer", employee_id: "Employee", payer_no: "Account / ID No" };
    const shown = (k, x) => (x == null || x === "" ? "—" : k === "amount" ? peso(x) : k === "cv_date" ? mdy(x) : k === "method" ? methodLabel(x) : /_id$/.test(k) ? "changed" : String(x));
    const verBox = vers.length ? `<fieldset class="opt cv-vers"><legend>Versions</legend><ol class="cv-vlist">${vers.map((r, i) => `<li><b>VERSION ${i + 2}</b> · ${esc(E.dateTime(r.created_at))} · ${esc(r.actor_name || "")}
        <span>${Object.keys(r.changes || {}).filter((k) => FIELD[k]).map((k) => `${esc(FIELD[k])}: <s>${esc(shown(k, r.previous?.[k]))}</s> → <b>${esc(shown(k, r.changes[k]))}</b>`).join(" · ") || "details changed"}</span></li>`).join("")}</ol></fieldset>` : "";
    $(".band h1") && ($(".band h1").textContent = `Collection Voucher › ${v.cv_no}`);
    $("#main").innerHTML = `<div class="window"><div class="wtitle">${esc(v.cv_no)} · PHP ${peso(v.amount)} ${cvState(v)}${ver?.version > 1 ? ` <span class="pill">VERSION ${ver.version}</span>` : ""}</div><div class="wbody">
      ${unpaid(v) ? `<div class="banner ${overdue(v) ? "closed" : "warn"}">${ic("clock")} <b>UNPAID${overdue(v) ? " — EXPIRED" : ""}</b> · issued ${esc(mdy(v.issued_on || v.cv_date))} · <b>pay before ${esc(mdy(v.pay_by))}</b>. Not counted in the collection until the payment is received: press <b>Receive Payment</b> and scan the QR code of the printed voucher (no scan for the Customer Account).</div>`
        : v.paid_at ? `<div class="banner ok">${ic("check")} <b>PAID</b> on ${esc(mdy(v.cv_date))}${v.received_by ? ` · received by ${esc(v.received_by)}` : ""} · recorded by ${esc(v.paid_by_name || "")} · issued ${esc(mdy(v.issued_on))}</div>` : ""}
      <div class="pgrid2 qc-head">${E.cell("Voucher No", v.cv_no)}${E.cell(unpaid(v) ? "Issued" : "Date", mdy(unpaid(v) ? v.issued_on || v.cv_date : v.cv_date))}${E.cell("Received From", v.received_from)}${E.cell(unpaid(v) ? "Amount to Collect" : "Amount", peso(v.amount), "hl")}
        ${E.cell("Method", methodText(v))}${E.cell("Reference No", v.reference_no || "")}${E.cell("Note", v.note || "")}${E.cell("Recorded By", v.created_by_name || "")}${payerOf(v) ? E.cell(...payerOf(v)) : ""}</div>
      <p class="muted">${esc(E.words(v.amount, "PESOS"))}</p>
      <fieldset class="opt"><legend>Receipt</legend>${url ? (isPdf ? `<button type="button" class="btn" id="cvOpen">${ic("eye")} Open the Receipt (PDF)</button>`
        : `<button type="button" class="cv-receipt" id="cvOpen" aria-label="Open the receipt"><img src="${esc(url)}" alt="Receipt"></button>`) : `<div class="empty small">No receipt picture.</div>`}</fieldset>${verBox}
    </div><div class="wfoot">${unpaid(v) && canW() ? `<button type="button" class="btn ok" id="cvRecv">${ic("wallet")} Receive Payment</button>` : ""}<button type="button" class="btn primary" id="cvPdf">${ic("print")} PDF</button>
      ${canW() && canChange(v) && !locked ? `<a class="btn" href="#editcollection/${v.id}">${ic("edit")} Edit</a>` : ""}${isAdmin() ? `<button type="button" class="btn danger" id="cvDel">${ic("trash")} Delete</button>` : ""}
      <a class="btn" href="#eooffice/cv">Close</a></div></div>`;
    if ($("#cvOpen")) $("#cvOpen").onclick = () => E.viewFile({ storage_path: v.receipt_path, mime: isPdf ? "application/pdf" : "image/jpeg", file_name: `${v.cv_no} Receipt` });
    // 3.94: A5 landscape; 3.95: the QR code of an unpaid voucher holds its key (it unlocks Receive Payment)
    // 3.95: 2 copies on one page (the customer's copy and the office copy), the receipt picture on its own page; 3.99.423: on Letter paper
    $("#cvPdf").onclick = async () => { const card = isCardFee(v); if (card && !v._card) v._card = await cardFeeKind(v);
      E.openPreview(`Collection Voucher ${v.cv_no}`, [cvTwo(v, unpaid(v) ? await cvKey(v) : ""), ...(url && !isPdf ? [cvPicPage(v, url)] : [])], { bare: true, trx: v.id, file: v.cv_no, size: "letter" }); }; // 3.99.527: the PDF is named by the voucher no
    if ($("#cvRecv")) $("#cvRecv").onclick = () => receivePayment(v); // 3.91
    if ($("#cvDel")) $("#cvDel").onclick = async () => {
      if (!(await E.confirmBox(`Delete collection voucher <b>${esc(v.cv_no)}</b> (PHP ${peso(v.amount)} from ${esc(v.received_from)})? This cannot be undone.`, { ok: "Delete", danger: true }))) return;
      const { data: gone, error: e2 } = await sb.rpc("delete_collection", { p_id: v.id });
      if (e2) return fail(e2, "Could not delete");
      if (gone) sb.storage.from("records").remove([gone]).then(() => {}, () => {});
      toast("Deleted."); location.hash = "eooffice/cv";
    };
    E.setRecords(`Collection voucher: ${v.cv_no}`);
  };

  // 3.95: the key in the QR code of an unpaid voucher ("" on a server without 093: the QR code then has no key)
  const cvKey = async (v) => { const { data, error } = await sb.rpc("cv_pay_key", { p_id: v.id }); return error ? "" : data || ""; };
  // 3.91: RECEIVE PAYMENT on an unpaid voucher: PAID on that date with the amount received (then it is counted).
  // 3.95: cash, bank, GCash, check or other is locked until the QR code of the printed voucher is scanned (its key must
  // match); the Customer Account (only on a customer's voucher) needs no scan.
  function receivePayment(v) {
    const opts = { ...METHODS, ...(v.customer_id ? { account: "Customer Account" } : {}) };
    let key = "";
    const m = E.modal(`Receive Payment — ${v.cv_no}`, `<p class="muted" style="margin-top:0">${esc(v.received_from)} · ${esc(v.note || "")}</p><div class="fields wide">
        <label for="rpAmt">Amount Received *</label><input type="number" id="rpAmt" min="0" step="0.01" inputmode="decimal" value="${num(v.amount)}">
        <label for="rpMethod">Paid By *</label><select id="rpMethod">${Object.entries(opts).map(([k, l]) => `<option value="${k}">${esc(l)}</option>`).join("")}</select>
        <span>QR Code *</span><div class="rp-qr" id="rpQr"></div>
        <label for="rpRef">Reference No</label><input type="text" id="rpRef" maxlength="60" placeholder="e.g. bank or GCash ref no (optional)">
        <label for="rpBy">Received By</label><input type="text" id="rpBy" maxlength="120" value="${esc(S.profile?.full_name || "")}" placeholder="the employee who received the money">
        <label for="rpDate">Payment Date *</label><input type="date" id="rpDate" value="${E.isoToday()}" max="${E.isoToday()}">
        <label for="rpFile">Receipt (optional)</label><input type="file" id="rpFile" accept="image/*,application/pdf"></div>`,
      `<button type="button" class="btn" data-x>Cancel</button><button type="button" class="btn ok" data-ok>${ic("check")} Payment Received</button>`);
    const box = $("#rpQr", m.el), okBtn = $("[data-ok]", m.el), needScan = () => $("#rpMethod", m.el).value !== "account";
    const scan = () => E.scanDialog(async (text) => {
      const p = String(text || "").trim().split("|");
      if (!/^EMONCV$/i.test(p[0] || "")) return toast("That is not the QR code of a collection voucher.", true);
      if (String(p[1] || "").toUpperCase() !== String(v.cv_no).toUpperCase()) return toast(`That QR code is of voucher ${String(p[1] || "").toUpperCase()}, not ${v.cv_no}.`, true);
      if (!p[2]) return toast("That code has no key: scan the square QR code (not the barcode). A voucher printed before has no key: print it again.", true);
      const { data, error } = await sb.rpc("cv_check_key", { p_id: v.id, p_key: p[2] });
      if (error) return fail(error, /cv_check_key|schema cache|PGRST202/.test(error.message || "") ? "Run the database update 093_collection_voucher_key.sql first" : "Could not check the QR code");
      if (!data) return toast("That QR code does not match this voucher. Scan the QR code of its newest print.", true);
      key = p[2]; paint(); toast("QR code checked.");
    }, { title: `Scan the QR Code of ${v.cv_no}`, hint: "Point the camera at the square QR code of the printed voucher." });
    const paint = () => {
      const need = needScan();
      box.innerHTML = !need ? `<span class="rp-qr-st ok">${ic("check")} Customer Account: no scan needed</span>`
        : key ? `<span class="rp-qr-st ok">${ic("check")} QR code checked · voucher ${esc(v.cv_no)}</span>`
        : `<button type="button" class="btn small primary" id="rpScan">${ic("scan")} Scan the QR Code</button><span class="rp-qr-st">Scan to unlock</span>`;
      okBtn.disabled = need && !key;
      if ($("#rpScan", m.el)) $("#rpScan", m.el).onclick = scan;
    };
    $("#rpMethod", m.el).onchange = paint;
    paint();
    $("[data-x]", m.el).onclick = m.close;
    okBtn.onclick = async (e) => {
      const btn = e.currentTarget, amt = num($("#rpAmt", m.el).value);
      if (!(amt > 0)) return toast("Write the amount received.", true);
      if (needScan() && !key) return toast("Scan the QR code of the printed voucher first.", true);
      btn.disabled = true;
      const { data: row, error } = await sb.rpc("cv_receive", { p_id: v.id, p_amount: amt, p_method: $("#rpMethod", m.el).value, p_ref: $("#rpRef", m.el).value,
        p_received_by: $("#rpBy", m.el).value, p_date: $("#rpDate", m.el).value || null, p_key: needScan() ? key : null });
      if (error) { btn.disabled = false; return fail(error, /cv_receive|schema cache|PGRST202/.test(error.message || "") ? "Run the database update 093_collection_voucher_key.sql first" : "Could not record the payment"); }
      const f = $("#rpFile", m.el).files[0];
      if (f) {
        const file = (await E.slimFile(f, "receipt").catch(() => f)) || f;
        const path = `collection/${v.id}/receipt_${Date.now()}_${rand()}.${E.extOf(file)}`;
        const up = await sb.storage.from("records").upload(path, file, { contentType: file.type || "image/jpeg" });
        if (!up.error) { const r = await sb.rpc("set_collection_receipt", { p_id: v.id, p_path: path }); if (r.data) sb.storage.from("records").remove([r.data]).then(() => {}, () => {}); }
        else toast("The receipt could not be uploaded: " + up.error.message, true);
      }
      m.close(); toast(`${row.cv_no} PAID · PHP ${peso(row.amount)} · counted in ${monthText(monthOf(row.cv_date))}.`); V.collection(v.id);
    };
  }

  // 3.95: the Collection Voucher on A5 landscape, laid out like an official receipt (ink saver): the company and the status
  // stamp, the details in 2 columns with the PURPOSE and the ACCOUNT (a customer's account no or an employee's ID no; nothing
  // for anyone else), the QR code (on an unpaid voucher it holds the key that unlocks Receive Payment), the particulars,
  // NOTHING FOLLOWS, the total in figures and in words, the signature line (ISSUED BY when unpaid / RECEIVED BY when paid), the barcode (the Verification page: PAID / UNPAID).
  // 3.99.523: THE ID CARD FEE RECEIPT: EOID APPLICATION · PAYMENT FOR: NEW / RENEWAL / REISSUE EOID CARD FEE
  // (the card on the voucher: made from a reissue application = REISSUE; the employee had a card before = RENEWAL; else NEW)
  const isCardFee = (v) => /^EMPLOYEE ID CARD FEE/i.test(String(v.note || "").trim());
  // the applicant's EOID details for the receipt: the card, the kind (NEW / RENEWAL / REISSUE), the employee and the photo
  async function cardFeeKind(v) {
    const out = { kind: "NEW", card_no: String(v.note).split(" · ")[1]?.trim() || "" };
    try {
      if (!out.card_no) return out;
      const { data: c } = await sb.from("employee_cards").select("*").eq("card_no", out.card_no).maybeSingle(); if (!c) return out;
      const [q, old, em] = await Promise.all([sb.from("card_reissue_requests").select("*").eq("new_card_id", c.id).limit(1),
        sb.from("employee_cards").select("id", { count: "exact", head: true }).eq("employee_id", c.employee_id).lt("issued_at", c.issued_at),
        sb.from("employees").select("*").eq("id", c.employee_id).maybeSingle()]);
      const r = q.data?.[0];
      let e = em.data || {};
      // 3.99.537: THE EMPLOYEE'S NEW DATA from the EOID application: a card made from a job application before the
      // employee's record was complete takes the photo, the signature and the employee from that application
      const ja = c.application_no || e.job_application_id ? await (c.application_no ? sb.from("job_applications").select("*").eq("application_no", c.application_no) : sb.from("job_applications").select("*").eq("id", e.job_application_id)).maybeSingle().then((x) => x.data, () => null) : null;
      if (!e.id && ja?.employee_id) e = await sb.from("employees").select("*").eq("id", ja.employee_id).maybeSingle().then((x) => x.data || {}, () => ({}));
      const profId = e.profile_id || ja?.profile_id;
      const [prof] = await Promise.all([profId ? sb.from("profiles").select("signature_path, signature_status").eq("id", profId).maybeSingle().then((x) => x.data, () => null) : null, E.loadSignatures?.().catch(() => {})]);
      out.kind = r ? (r.kind === "renewal" || /RENEW|EXPIR/i.test(r.reason || "") ? "RENEWAL" : "REISSUE") : old.count > 0 ? "RENEWAL" : "NEW";
      // the card's end date; a card not made yet: how long it will be valid (6 or 12 months from the day it is made)
      const months = e.card_valid_months === 12 ? 12 : 6;
      Object.assign(out, { ref_no: r?.ref_no || "", reason: r?.kind === "renewal" ? "" : r?.reason || "", valid_until: c.valid_until ? mdy(c.valid_until) : `${months} MONTHS FROM ISSUE`, issued_at: c.issued_at,
        name: fullName(e) || ja?.full_name || "", employee_no: e.employee_no || "" });
      const sigPath = prof?.signature_status === "approved" ? prof.signature_path : e.signature_path;
      const photoPath = e.photo_path || ja?.photo_path || "";
      const [photo, sig] = await Promise.all([photoPath ? E.signedMap([photoPath]).then((x) => x.get(photoPath) || "", () => "") : "", sigPath ? E.uploadedSignature?.(sigPath).catch(() => "") : ""]);
      Object.assign(out, { photo, sig: sig || "" });
    } catch (_) {}
    return out;
  }
  // the EOID APPLICATION box on the receipt (fills the A5 copy): the photo with the employee's signature under it and the
  // applicant's card details
  const cardFeeBox = (v) => { const k = v._card || {}, f = (a, b) => `<span>${esc(a)}</span><b>${esc(b || "—")}</b>`;
    // 3.99.537: APPLICANT · EMPLOYEE NO, EOID CARD NO · APPLICATION, VALID UNTIL (no position, no application no)
    const two = [["Applicant", k.name || v.received_from], ["Employee No", k.employee_no], ["EOID Card No", k.card_no], ["Application", `${k.kind || "NEW"} EOID CARD`],
      ["Valid Until", k.valid_until], ...(k.ref_no && k.reason ? [["Reason", String(k.reason).toUpperCase()]] : [])];
    if (two.length % 2) two.push(["Card Issued", k.issued_at ? mdy(String(k.issued_at).slice(0, 10)) : ""]);
    return `<div class="cvr-eoid"><div class="cvr-eoid-me"><div class="cvr-eoid-pic">${k.photo ? `<img src="${esc(k.photo)}" alt="">` : `<span>PHOTO</span>`}</div>
        <div class="cvr-eoid-sig">${k.sig ? `<img src="${esc(k.sig)}" alt="">` : ""}</div><small>SIGNATURE</small></div>
      <div><div class="cvr-eoid-h">APPLICANT · EOID CARD DETAILS</div><div class="cvr-f two" data-eo-raw>${two.map((x) => f(x[0], x[1])).join("")}</div></div></div>`; };
  const cvPurpose = (v) => (v.ins_id || /^COVERAGE INS-/i.test(String(v.note || "").trim()) ? "COVERAGE" : "COLLECTION");
  function cvPage(v, key = "") {
    const st = !unpaid(v) ? ["paid", "PAID", mdy(v.cv_date)] : overdue(v) ? ["expired", "EXPIRED", `WAS DUE ${mdy(v.pay_by)}`] : ["unpaid", "UNPAID", `PAY BEFORE ${mdy(v.pay_by)}`];
    const purpose = cvPurpose(v), payer = payerOf(v);
    // 3.99.525: the ID card fee: the particulars name the card and the APPLICATION NO (not the EOID twice)
    const what = isCardFee(v) ? ["EMPLOYEE ID CARD FEE", v._card?.card_no || String(v.note).split(" · ")[1]].filter(Boolean).join(" · ") : String(v.note || "").trim() || purpose;
    const dates = unpaid(v) ? [["Issue Date", mdy(v.issued_on || v.cv_date)], ["Pay Before", mdy(v.pay_by)]]
      : v.issued_on && v.issued_on !== v.cv_date ? [["Issue Date", mdy(v.issued_on)], ["Payment Date", mdy(v.cv_date)]] : [["Payment Date", mdy(v.cv_date)]];
    const fields = [["Voucher No", v.cv_no], ["Reference No", v.reference_no], ...dates, ...(isCardFee(v) ? [] : [["Purpose", purpose, "purpose"]]), ...(payer ? [payer] : []),
      ["Status", !unpaid(v) ? `PAID BY ${methodLabel(v.method).toUpperCase()}` : overdue(v) ? "EXPIRED · NOT PAID ON TIME" : "UNPAID · TO COLLECT", "st-" + st[0], true],
      ["Received From", v.received_from, "", true]];
    const sign = unpaid(v) ? ["ISSUED BY", v.created_by_name] : ["RECEIVED BY", v.received_by || v.paid_by_name || v.created_by_name];
    const f = (x) => `<span>${esc(x[0])}</span><b class="${x[2] || ""}${x[3] ? " w" : ""}">${esc(x[1] || "—")}</b>`;
    return `<div class="cvr">
      <div class="cvr-head"><div class="cvr-co">${E.logoHtml("cvr-logo")}<div><b>${esc(C.company.name)}</b><small class="tag">${esc(C.company.tagline || "")}</small>
        <small>${esc(C.company.address.join(", "))} · ${esc(C.company.email)}${E.siteText()}</small></div></div>
        <div class="cvr-stamp ink-stamp ${st[0]}"><b>${st[0] === "paid" ? `<svg class="st-ck" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12.5l5 5L20 6.5" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"/></svg>` : ""}${st[1]}</b><small>${esc(st[2])}</small></div></div>
      ${isCardFee(v) ? `<div class="cvr-title">EOID APPLICATION</div><div class="cvr-sub cvr-box"><b>${esc(v._card?.kind || "NEW")} EOID CARD FEE</b></div>`
        : `<div class="cvr-title">COLLECTION VOUCHER</div><div class="cvr-sub">${purpose === "COVERAGE" ? "COVERAGE PAYMENT" : "COLLECTION RECEIPT"}</div>`}
      <div class="cvr-dash"></div>
      <div class="cvr-main"><div class="cvr-f two">${fields.map(f).join("")}</div>
        <div class="cvr-qr"><img src="${E.qrDataUrl(`EMONCV|${v.cv_no}${key ? "|" + key : ""}`)}" alt="Voucher QR code"><small>${esc(v.cv_no)}</small></div>
        ${unpaid(v) ? `<div class="cvr-qr cvr-pay"><img src="img/instapay-qr.png" alt="InstaPay QR to pay"><small>PAY BY INSTAPAY</small></div>` : ""}</div>
      <div class="cvr-dot"></div>
      <table class="cvr-tbl"><thead><tr><th>PARTICULARS</th><th class="num">${unpaid(v) ? "AMOUNT TO COLLECT" : "AMOUNT"} (PHP)</th></tr></thead>
        <tbody><tr><td>${esc(what)}</td><td class="num">${peso(v.amount)}</td></tr></tbody></table>
      <div class="cvr-nf">************************ NOTHING FOLLOWS ************************</div>
      <div class="cvr-bottom"><div class="cvr-words">${esc(E.words(v.amount, "PESOS"))}</div><div class="cvr-total"><span>TOTAL: PHP</span><b>${peso(v.amount)}</b></div></div>
      ${isCardFee(v) ? cardFeeBox(v) : ""}
      <div class="cvr-sign"><div><i></i><b>${esc(sign[1] || "")}</b><small>${sign[0]}</small></div></div>
      <div class="cvr-foot"><div class="cvr-note">${unpaid(v) ? `Not paid yet: counted in the collection only when the payment is received. Bring this voucher when you pay: its QR code is scanned to receive the payment.` : "Payment received with thanks."}
          System generated by the ${esc(E.APP)} · scan the barcode to check PAID / UNPAID.<br>Printed ${esc(E.dateTime(new Date().toISOString()))}${S.profile?.full_name ? ` by ${esc(S.profile.full_name)}` : ""}</div>
        <div class="cvr-bar"><img src="${E.pdf417DataUrl("EMONCV|" + v.cv_no)}" alt="Voucher barcode"><small>${esc(v.cv_no)}</small></div></div>
    </div>`;
  }
  // 3.95: one page = 2 copies of the voucher with a cut line between them (3.99.423: a Letter page, 8.5 × 11 in)
  // 3.99.523: the ID card fee receipt is the applicant's: APPLICANT COPY and OFFICE COPY (every other voucher: CUSTOMER COPY)
  const cvCopies = (v) => (isCardFee(v) ? ["APPLICANT COPY", "OFFICE COPY"] : ["CUSTOMER COPY", "OFFICE COPY"]);
  // the ID card fee receipt: A4 with each copy an exact A5 half (APPLICANT COPY · OFFICE COPY), the cut line between them
  const cvTwo = (v, key) => `<div class="cv2${isCardFee(v) ? " eo2" : ""}">${cvCopies(v).map((c) => `<div class="cv2-half"><span class="cv2-tag">${c}</span>${cvPage(v, key)}</div>`).join(isCardFee(v) ? `<div class="cv2-cut"></div>` : `<div class="cv2-cut"><span>✂ CUT HERE</span></div>`)}</div>`; // 3.99.537: the EOID receipt: no CUT HERE
  // 3.95: the Verification page: a collection voucher's few details and PAID / UNPAID / EXPIRED (for anyone; no name)
  async function cvVerify(code) {
    const { data, error } = await sb.rpc("cv_verify", { p_code: code });
    if (error || !data?.found) return null;
    const s = data.state, cls = s === "PAID" ? "vf-ok" : s === "EXPIRED" ? "vf-bad" : "vf-ok vf-warn";
    return `<div class="${cls} vf-cv"><div class="vf-seal">${s === "PAID" ? ic("check") : s === "EXPIRED" ? "!" : ic("clock")}</div><div class="vf-title">${esc(s)}</div>
      <div class="vf-sub"><b>COLLECTION VOUCHER ${esc(data.cv_no)} · ${esc(s === "PAID" ? `PAID ON ${mdy(data.paid_on)}` : s === "EXPIRED" ? `NOT PAID · WAS DUE ${mdy(data.pay_by)}` : `NOT PAID YET · PAY BEFORE ${mdy(data.pay_by)}`)}</b></div>
      <table class="vf-fields"><tbody><tr><th>Voucher No</th><td>${esc(data.cv_no)}</td></tr><tr><th>Purpose</th><td>${esc(data.purpose)}</td></tr>
        <tr><th>Amount</th><td>PHP ${peso(data.amount)}</td></tr><tr><th>Issue Date</th><td>${esc(mdy(data.issued_on))}</td></tr>
        <tr><th>Status</th><td>${esc(s === "PAID" ? `PAID · ${mdy(data.paid_on)}` : s === "EXPIRED" ? `EXPIRED · WAS DUE ${mdy(data.pay_by)}` : `UNPAID · PAY BEFORE ${mdy(data.pay_by)}`)}</td></tr></tbody></table>
      <small class="vf-checked">Checked ${esc(E.dateTime(new Date().toISOString()))} · ${esc(E.APP)}</small></div>`;
  }
  // the receipt picture of the voucher, on its own A5 page
  const cvPicPage = (v, pic) => `<div class="cvr cvr-picpage"><div class="cvr-title sm">RECEIPT · ${esc(v.cv_no)}</div><div class="cvr-pic"><img src="${esc(pic)}" alt="Receipt"></div></div>`;

  // The month's vouchers as a PDF, split over pages when the list is long.
  function monthPages(m, rs) {
    const sorted = [...rs].sort((a, b) => String(a.cv_date).localeCompare(String(b.cv_date)) || String(a.cv_no).localeCompare(String(b.cv_no)));
    const total = sorted.reduce((s, v) => s + num(v.amount), 0);
    return E.pagedDoc({
      head: E.printHead("MONTHLY COLLECTION", `<div class="sb-no"><small>Month</small><b>${esc(monthText(m))}</b></div>`), contHead: E.printHead("MONTHLY COLLECTION", ""),
      top: "", boxTitle: `Collection Vouchers — ${monthText(m)}`,
      thead: `<tr><th>#</th><th>Voucher No</th><th>Date</th><th>Received From</th><th>Method</th><th class="num">Amount</th></tr>`,
      rows: sorted, rowHtml: (v, i) => `<tr><td>${i + 1}</td><td>${esc(v.cv_no)}</td><td>${esc(mdy(v.cv_date))}</td><td>${esc(v.received_from)}</td><td>${esc(methodLabel(v.method))}</td><td class="num">${peso(v.amount)}</td></tr>`,
      totalRow: `<tr class="ptl-tot"><td colspan="5">TOTAL COLLECTED · ${sorted.length} VOUCHER(S)</td><td class="num">${peso(total)}</td></tr>`,
      bottom: `<p class="pdecl">${esc(E.words(total, "PESOS"))}</p>${E.sigs("Prepared by", "Checked by")}`,
      caps: { single: 22, first: 26, next: 32, last: 16 } });
  }

  Object.assign(E, { cutEmpty, eoTabs, qcVerdict: verdict, printBlankQc, cvVerify });
  E._docs = { ...(E._docs || {}), cvPage, cvTwo }; // 3.94: for the print checks
})();
