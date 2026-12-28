/* EMON OVERRUNS BUSINESS MANAGEMENT SOFTWARE — the customer's standing (3.18) and Request menu (3.10).
   STANDING: the whole record of an account (balance, overdue, limit, how it pays): TRUSTED, REGULAR or NEW.
   REQUEST (on the customer profile): Account Balance and the account status requests: Restrict (suspend), Lift Restriction,
   Close and Reopen. A status request waits for the Director, who approves or rejects it on the same profile (the Director's
   own request is carried out at once); a closed account also gets its Certificate of Closure.
   3.99.782: the Gate Pass Clearance and the Update Information Form were taken out (asked by EMON HASAN). */
(() => {
  "use strict";
  const E = window.EO;
  const { sb, S, C, esc, peso, isoToday, isoDay, mdy, $, $$, isAdmin, toast, fail, ic, num, fullName, verifyUrl } = E;
  const V = window.EO_VIEWS;

  // What the records say today: cleared or not, and why not.
  function gateCheck(c, ctx) {
    const today = isoToday();
    const bal = num(ctx.b?.balance_due);
    const overdue = (ctx.invs || []).filter((i) => num(i.balance) > 0.004 && i.due_date && i.due_date < today);
    const owed = overdue.reduce((s, i) => s + num(i.balance), 0);
    const limit = c.credit_limit == null ? null : num(c.credit_limit);
    const reasons = [];
    if (c.status !== "active") reasons.push(`The account is ${String(c.status || "").toUpperCase()}, not open.`);
    if (overdue.length) reasons.push(`${overdue.length} overdue invoice${overdue.length === 1 ? "" : "s"} (PHP ${peso(owed)}): ${overdue.slice(0, 4).map((i) => i.invoice_no).join(", ")}${overdue.length > 4 ? " …" : ""}.`);
    if (limit != null && bal > limit + 0.004) reasons.push(`Over the credit limit: balance PHP ${peso(bal)} is above the limit PHP ${peso(limit)}.`);
    return { ok: !reasons.length, reasons, overdue, owed, bal, limit, today };
  }
  const tr2 = (k, html) => `<tr><th>${esc(k)}</th><td>${html}</td></tr>`;
  // The person issuing: the Director's own signature is printed; anyone else signs the paper.
  // 3.99.27: the customer's verification QR code is at the bottom left, beside the signature (not in the header)
  const issuerBlock = (c) => {
    const sign = isAdmin() ? E.approvedBy(S.session?.user?.id, S.profile?.full_name, new Date().toISOString()) : null;
    const qr = c?.public_id ? `<div class="ol-qr"><img src="${E.qrDataUrl(verifyUrl(c.public_id))}" alt="Verification QR code"><small>Scan to check this account</small></div>` : "";
    return `<div class="ol-sign ${qr ? "" : "one"}">${qr}<div class="ol-auth${sign ? " has-sig" : ""}"><div class="ol-auth-name">${sign ? "" : esc(S.profile?.full_name || "")}</div><div class="line"></div>${sign ? E.sigMark({ ...sign, stamp: { ...(sign.stamp || { name: sign.name }), date: sign.at ? mdy(sign.at) : "" } }) : "Issued by · Authorized Representative"}</div></div>`; // 3.99.264: the stamp only (the date inside)
  };
  const codes = (c, no, qr = false) => `<div class="ph-codes"><div><img src="${E.pdf417DataUrl("EMONCUST|" + (c.account_no || c.application_no))}" alt="" class="ph-bar"><div class="mono">${esc(no)}</div></div>
    ${qr && c.public_id ? `<img src="${E.qrDataUrl(verifyUrl(c.public_id))}" alt="Verification QR code" class="ph-qr">` : ""}</div>`;

  // ----------------------------------------------------------------------
  // 3.15: the customer's whole record (invoices, payments, overdue, credit memos, returns, the gaps between payments, how many
  // days the customer takes to pay).
  // ----------------------------------------------------------------------
  const GATE = "Gate Pass Clearance";
  // the trusted-customer rule (3.16): every line must be met
  const TRUST = { months: 6, activeMonths: 3, paidInvoices: 5, lastPayDays: 45, overdueDays: 30, limitPct: 150 };
  const dayDiff = (a, b) => Math.round((new Date(b + "T00:00:00") - new Date(a + "T00:00:00")) / 86400000);
  function analyse(c, ctx) {
    const g = gateCheck(c, ctx), today = g.today;
    const invs = [...(ctx.invs || [])].sort((x, y) => String(x.invoice_date).localeCompare(String(y.invoice_date)) || String(x.invoice_no).localeCompare(String(y.invoice_no)));
    const pays = [...(ctx.pays || [])].sort((x, y) => String(x.paid_date).localeCompare(String(y.paid_date)));
    // when each invoice was fully paid, in the account's order (invoice_balances): a payment linked to an invoice pays that
    // invoice; the rest of the money (unlinked payments, what a link leaves over, credits not on an invoice, reduce
    // adjustments) pays the opening balance first and then the oldest invoices
    const mine = new Set(invs.map((i) => i.id)), direct = {}, q = [];
    for (const p of pays) {
      let left = num(p.amount);
      for (const l of [].concat(p.payment_links || [])) if (!l.removed_at && mine.has(l.invoice_id)) { (direct[l.invoice_id] ||= []).push({ d: p.paid_date, amt: num(l.amount) }); left -= num(l.amount); }
      if (left > 0.004) q.push({ d: p.paid_date, left });
    }
    for (const m of ctx.memos || []) if (["approved", "paid"].includes(m.status) && (m.off_balance ?? ["credit", "discount"].includes(m.requested_action)) && !mine.has(m.invoice_id) && m.approved_at) q.push({ d: isoDay(new Date(m.approved_at)), left: num(m.request_amount) });
    for (const o of ctx.orders || []) if (o.status === "applied" && o.subject_type === "settlement" && o.adjust_type === "reduce" && o.applied_at) q.push({ d: isoDay(new Date(o.applied_at)), left: num(o.amount) });
    let qi = 0;
    const pay = (need, last) => {
      while (need > 0.004 && qi < q.length) { const take = Math.min(need, q[qi].left); if (take > 0) { need -= take; q[qi].left -= take; if (!last || q[qi].d > last) last = q[qi].d; } if (q[qi].left <= 0.004) qi++; }
      return [need, last];
    };
    // linked payments first (what a link leaves over joins the rest), then the opening balance, then the oldest invoices
    const start = invs.map((i) => {
      let need = num(i.total_amount) - num(i.amount_returned), last = null;
      for (const x of direct[i.id] || []) {
        const take = Math.max(0, Math.min(need, x.amt)); if (take > 0) { need -= take; if (!last || x.d > last) last = x.d; }
        if (x.amt - take > 0.004) q.push({ d: x.d, left: x.amt - take });
      }
      return [need, last];
    });
    q.sort((x, y) => String(x.d).localeCompare(String(y.d)));
    pay(Math.max(0, num(c.opening_balance)), null);
    // 3.99.737: the additional charges and the amounts added by a settlement take their turn too, by their date (an invoice
    // of the same day first), as on the server; left out before, so a later invoice looked paid too early
    const owed = (ctx.orders || []).filter((o) => o.status === "applied" && (o.subject_type === "charge" || (o.subject_type === "settlement" && o.adjust_type === "add")))
      .map((o) => ({ d: isoDay(new Date(o.applied_at || o.created_at)), amount: num(o.amount) })).sort((x, y) => x.d.localeCompare(y.d));
    const rows = invs.map((i, k) => {
      while (owed.length && owed[0].d < String(i.invoice_date)) pay(owed.shift().amount, null);
      let [need, last] = start[k];
      [need, last] = pay(need, last);
      // paid or not comes from the server (invoice_balances); the payments only date it
      const paidOn = i.pay_status === "paid" ? (need <= 0.004 ? last || i.invoice_date : pays.length ? pays[pays.length - 1].paid_date : i.invoice_date) : null;
      return { i, paidOn, days: paidOn ? Math.max(0, dayDiff(i.invoice_date, paidOn)) : null, late: paidOn && i.due_date && paidOn > i.due_date ? dayDiff(i.due_date, paidOn) : 0 };
    });
    const paid = rows.filter((r) => r.paidOn), late = paid.filter((r) => r.late > 0);
    const avgDays = paid.length ? Math.round(paid.reduce((t, r) => t + r.days, 0) / paid.length) : null;
    const onTime = paid.length ? Math.round(((paid.length - late.length) / paid.length) * 100) : null;
    const gaps = pays.slice(1).map((p, k) => ({ p, gap: dayDiff(pays[k].paid_date, p.paid_date) }));
    const avgGap = gaps.length ? Math.round(gaps.reduce((t, x) => t + x.gap, 0) / gaps.length) : null;
    const lastPay = pays.length ? pays[pays.length - 1].paid_date : null;
    const cms = [], rets = [];
    for (const m of ctx.memos || []) (m.is_return ? rets : cms).push(m);
    const approvedSum = (list) => list.reduce((t, m) => t + (["approved", "paid"].includes(m.status) ? num(m.request_amount) : 0), 0);
    const cmApproved = approvedSum(cms), retApproved = approvedSum(rets), sinceLast = lastPay ? dayDiff(lastPay, today) : null;
    const overdueNow = g.overdue.map((i) => ({ i, days: dayDiff(i.due_date, today) }));
    const rating = !invs.length ? "NEW ACCOUNT" : overdueNow.length ? "OVERDUE NOW" : onTime == null ? "NO PAYMENT YET" : onTime >= 80 ? "GOOD PAYER" : onTime >= 50 ? "FAIR PAYER" : "SLOW PAYER";
    const notes = [];
    if (late.length && !overdueNow.length) notes.push(`Paid late before (${late.length} invoice${late.length === 1 ? "" : "s"}, at most ${Math.max(...late.map((r) => r.late))} days late), but nothing is overdue now.`);
    if (!late.length && paid.length) notes.push(`Every invoice was paid on or before its due date (${paid.length} paid).`);
    if (sinceLast > 60) notes.push(`No payment for ${sinceLast} days (last payment ${mdy(lastPay)}).`);
    if (retApproved > 0) notes.push(`Returns approved: PHP ${peso(retApproved)}.`);
    // 3.16: a trusted customer (old, buys regularly, keeps paying) is cleared by itself even with a recent overdue or over the
    // credit limit; a new account never is (it goes to the Director)
    const since = [c.application_date, invs[0]?.invoice_date].filter(Boolean).sort()[0] || today;
    const months = Math.floor(dayDiff(since, today) / 30.4);
    const recentMonths = new Set(invs.filter((i) => dayDiff(i.invoice_date, today) <= 183).map((i) => String(i.invoice_date).slice(0, 7))).size;
    const oldestOver = overdueNow.reduce((m, x) => Math.max(m, x.days), 0);
    const trust = [
      [`Business with us for ${TRUST.months} months or more`, months >= TRUST.months, `since ${mdy(since)} (${months} month${months === 1 ? "" : "s"})`],
      [`Buys regularly (invoices in ${TRUST.activeMonths} of the last 6 months)`, recentMonths >= TRUST.activeMonths, `${recentMonths} of 6 months`],
      [`At least ${TRUST.paidInvoices} invoices paid`, paid.length >= TRUST.paidInvoices, `${paid.length} paid`],
      [`Paid in the last ${TRUST.lastPayDays} days`, sinceLast != null && sinceLast <= TRUST.lastPayDays, lastPay ? `last payment ${mdy(lastPay)}` : "no payment yet"],
      [`Overdue not older than ${TRUST.overdueDays} days`, oldestOver <= TRUST.overdueDays, overdueNow.length ? `oldest ${oldestOver} days` : "nothing overdue"],
      [`Balance not above ${TRUST.limitPct}% of the credit limit`, g.limit == null || g.bal <= (g.limit * TRUST.limitPct) / 100 + 0.004, g.limit == null ? "no limit set" : `balance PHP ${peso(g.bal)} · limit PHP ${peso(g.limit)}`]
    ].map(([label, ok, why]) => ({ label, ok, why }));
    const trusted = c.status === "active" && trust.every((x) => x.ok);
    return { ...g, ok: g.ok || trusted, byTrust: !g.ok && trusted, trust, trusted, since, months,
      invs, pays, rows, paid, late, avgDays, onTime, gaps, avgGap, lastPay, sinceLast, cms, rets, cmApproved, retApproved, overdueNow, rating, notes,
      invoiced: invs.reduce((t, i) => t + num(i.total_amount), 0), paidTotal: pays.reduce((t, p) => t + num(p.amount), 0) };
  }
  const tile = (k, v, small = "") => `<div class="ga-tile"><small>${esc(k)}</small><b>${v}</b>${small ? `<span>${small}</span>` : ""}</div>`;
  function analysisHtml(a) {
    const daysTxt = (n) => (n == null ? "—" : `${n} day${n === 1 ? "" : "s"}`);
    return `<div class="ga-tiles">
        ${tile("Rating", esc(a.rating))}${tile("Invoices", String(a.invs.length), `PHP ${peso(a.invoiced)}`)}${tile("Paid", String(a.paid.length), `PHP ${peso(a.paidTotal)} received`)}
        ${tile("Overdue Now", String(a.overdueNow.length), a.overdueNow.length ? `PHP ${peso(a.owed)}` : "none")}
        ${tile("Average Days to Pay", daysTxt(a.avgDays))}${tile("Paid on Time", a.onTime == null ? "—" : a.onTime + "%", a.late.length ? `${a.late.length} late` : "")}
        ${tile("Average Gap Between Payments", daysTxt(a.avgGap))}${tile("Last Payment", a.lastPay ? esc(mdy(a.lastPay)) : "—", a.lastPay ? `${a.sinceLast} days ago` : "")}
        ${tile("Balance Due", `PHP ${peso(a.bal)}`, a.limit != null ? `limit PHP ${peso(a.limit)}` : "no credit limit")}
        ${tile("Credit Memos", String(a.cms.length), `PHP ${peso(a.cmApproved)} approved`)}${tile("Returns", String(a.rets.length), `PHP ${peso(a.retApproved)} approved`)}</div>
      <div class="ga-h">Trusted Customer Check ${a.trusted ? `<span class="pill approved">TRUSTED CUSTOMER</span>` : `<span class="pill pending">NOT YET</span>`}</div>
      <ul class="ga-trust">${a.trust.map((t) => `<li class="${t.ok ? "ok" : "no"}"><b>${t.ok ? "✔" : "✖"}</b> ${esc(t.label)} <small>${esc(t.why)}</small></li>`).join("")}</ul>
      ${a.notes.length ? `<ul class="ga-notes">${a.notes.map((n) => `<li>${esc(n)}</li>`).join("")}</ul>` : ""}
      ${a.overdueNow.length ? `<div class="ga-h">Overdue Invoices</div><table class="ga-t"><thead><tr><th>Invoice No</th><th>Due Date</th><th class="num">Days Overdue</th><th class="num">Balance</th></tr></thead><tbody>
        ${a.overdueNow.map((x) => `<tr><td>${esc(x.i.invoice_no)}</td><td>${esc(mdy(x.i.due_date))}</td><td class="num">${x.days}</td><td class="num">${peso(x.i.balance)}</td></tr>`).join("")}</tbody></table>` : ""}
      ${a.rows.length ? `<div class="ga-h">Invoice Payment Record</div><table class="ga-t"><thead><tr><th>Invoice No</th><th>Date</th><th>Due</th><th>Paid On</th><th class="num">Days to Pay</th><th class="num">Days Late</th></tr></thead><tbody>
        ${a.rows.slice(-12).reverse().map((r) => `<tr><td>${esc(r.i.invoice_no)}</td><td>${esc(mdy(r.i.invoice_date))}</td><td>${esc(mdy(r.i.due_date) || "—")}</td><td>${r.paidOn ? esc(mdy(r.paidOn)) : "<b>NOT PAID</b>"}</td><td class="num">${r.days ?? "—"}</td><td class="num">${r.late || ""}</td></tr>`).join("")}</tbody></table>` : ""}
      ${a.pays.length ? `<div class="ga-h">Payments and Gaps</div><table class="ga-t"><thead><tr><th>Date Paid</th><th>Receipt No</th><th class="num">Amount</th><th class="num">Days Since the Payment Before</th></tr></thead><tbody>
        ${a.pays.slice(-12).map((p, j, last) => { const k = a.pays.length - last.length + j; return `<tr><td>${esc(mdy(p.paid_date))}</td><td>${esc(p.receipt_no || "")}</td><td class="num">${peso(p.amount)}</td><td class="num">${k ? a.gaps[k - 1].gap : "—"}</td></tr>`; }).reverse().join("")}</tbody></table>` : ""}`;
  }

  // the History tab line of an approved Request for Clearance (the server writes it as "other by <request no>")
  const gateEventLabel = (ev) => (/^other by /i.test(ev.action) && String(ev.note || "").startsWith(GATE) ? `GATE PASS CLEARANCE APPROVED (${ev.action.replace(/^other by /i, "")})` : null);
  // ======================================================================
  // REQUEST menu on the customer profile
  // ======================================================================
  const docNo = (pre, c) => `${pre}-${isoToday().replace(/-/g, "")}-${c.account_no || c.application_no}`;
  const php2 = (n) => `PHP ${peso(n)}`;
  // 3.99.863: an account is closed and made active again by its blacklist record (E.blockWindow, SQL 353); "closure" stays for
  // the older requests, and "reopen" for a store account that was never used
  // the status requests: what it is called, who it is for, and what the account becomes
  const STATUS_REQ = {
    suspension: { title: "Restrict Account", sub: "No new invoices until lifted", from: ["active"], to: "SUSPENDED (RESTRICTED)", icon: "shield" },
    reactivation: { title: "Lift Restriction", sub: "Active again", from: ["suspended"], to: "ACTIVE", icon: "check" },
    closure: { title: "Close Account", sub: "", from: [], to: "CLOSED", icon: "x" },
    reopen: { title: "Reopen Account", sub: "Make the closed account active again", from: ["closed"], to: "ACTIVE", icon: "check" }
  };
  const reqTitle = (o) => STATUS_REQ[o.subject_type].title;
  const pendingOf = (orders) => (orders || []).filter((o) => STATUS_REQ[o.subject_type] && o.status === "pending");
  const canRequest = () => E.canWrite("customers") || E.canWrite("orders");

  function balancePage(c, ctx, no) {
    const b = ctx.b || {}, bal = num(b.balance_due), today = isoToday(), asOf = mdy(today);
    const open = (ctx.invs || []).filter((i) => num(i.balance) > 0.004).sort((x, y) => String(x.invoice_date).localeCompare(String(y.invoice_date)));
    const days = (d) => (d && d < today ? Math.floor((new Date(today + "T00:00:00") - new Date(d + "T00:00:00")) / 86400000) : 0);
    const st = num(b.total_settlement), ret = (ctx.invs || []).reduce((s2, i) => s2 + num(i.amount_returned), 0);
    return `${E.printHead("ACCOUNT BALANCE", codes(c, no))}
      <div class="cert-no"><span>Document No: <b>${esc(no)}</b></span><span>Date Issued: <b>${esc(asOf)}</b></span></div>
      <p class="cert-to">TO WHOM IT MAY CONCERN:</p>
      <p class="cert-body">This is to certify that, based on the records of ${esc(C.company.name)}, the account of <b>${esc(fullName(c).toUpperCase())}</b>, Account No <b class="nw">${esc(c.account_no || "")}</b>,
        ${bal > 0.004 ? `has a <b>total outstanding balance of PHP ${peso(bal)}</b> (${esc(E.words(bal))}) as of <span class="nw">${esc(asOf)}</span>.`
          : bal < -0.004 ? `has <b>no outstanding balance</b> as of <span class="nw">${esc(asOf)}</span>: the account has paid PHP ${peso(-bal)} more than the amount owed (balance <b>PHP ${peso(bal)}</b>).`
          : `has <b>no outstanding balance</b> as of <span class="nw">${esc(asOf)}</span>. The account is fully paid.`}</p>
      <div class="ol-sec">ACCOUNT DETAILS</div>
      <table class="ol-grid"><tbody>${tr2("Name of Customer", esc(fullName(c)))}${tr2("Account No", esc(c.account_no || "—"))}
        ${tr2("Account Status", esc(String(c.status || "").toUpperCase()))}${tr2("Account Opened", esc(mdy(c.application_date) || "—"))}</tbody></table>
      <div class="ol-sec">ACCOUNT SUMMARY</div>
      <table class="ol-grid"><tbody>${num(c.opening_balance) ? tr2("Opening Balance", php2(c.opening_balance)) : ""}${tr2("Total Invoiced", php2(b.total_invoiced))}
        ${num(b.total_charges) ? tr2("Additional Charges", php2(b.total_charges)) : ""}${st ? tr2("Settlement Adjustments", `${st < 0 ? "−" : "+"} ${php2(Math.abs(st))}`) : ""}
        ${tr2("Total Payments", `− ${php2(b.total_paid)}`)}${num(b.total_credits) ? tr2(`Credits / Discounts${ret ? " / Returns" : ""}`, `− ${php2(b.total_credits)}`) : ""}
        ${tr2("Total Outstanding Balance", `<b>${php2(bal)}</b>`)}</tbody></table>
      ${open.length ? `<div class="ol-sec">UNPAID INVOICES</div>
      <table class="ol-grid ol-sched"><thead><tr><th>Invoice No</th><th>Invoice Date</th><th>Due Date</th><th class="num">Days Overdue</th><th class="num">Balance (PHP)</th></tr></thead><tbody>
        ${open.map((i) => `<tr><td class="nw">${esc(i.invoice_no)}</td><td>${esc(mdy(i.invoice_date))}</td><td>${esc(mdy(i.due_date) || "—")}</td><td class="num">${days(i.due_date) || "—"}</td><td class="num">${peso(i.balance)}</td></tr>`).join("")}</tbody></table>` : ""}
      <p class="cert-body">Issued at the request of the account holder. Later payments are not included.</p>
      ${issuerBlock(c)}
      <div class="rp-foot"><span>Scan the QR code to check this account online.</span><span>${esc(no)}</span></div>`;
  }
  function closurePage(c, ctx, no, ord) {
    const bal = num(ctx.b?.balance_due);
    const when = ord?.applied_at ? mdy(ord.applied_at) : ord?.order_date ? mdy(ord.order_date) : "";
    return `${E.printHead("CERTIFICATE OF ACCOUNT CLOSURE", codes(c, no))}
      <div class="cert-no"><span>Certificate No: <b>${esc(no)}</b></span><span>Date Issued: <b>${esc(mdy(isoToday()))}</b></span></div>
      <p class="cert-to">TO WHOM IT MAY CONCERN:</p>
      <p class="cert-body">This is to certify that the account of <b>${esc(fullName(c).toUpperCase())}</b>, Account No <b class="nw">${esc(c.account_no || "")}</b>, with ${esc(C.company.name)}
        is <b>CLOSED</b>${when ? ` effective <span class="nw">${esc(when)}</span>` : ""}. No new purchases, invoices or deliveries are made on this account.
        ${bal > 0.004 ? `The remaining balance of <b>PHP ${peso(bal)}</b> (${esc(E.words(bal))}) must still be settled.` : bal < -0.004 ? `The account has a credit of PHP ${peso(-bal)} (balance PHP ${peso(bal)}).` : "The account has no remaining balance."}</p>
      <div class="ol-sec">ACCOUNT DETAILS</div>
      <table class="ol-grid"><tbody>${tr2("Name of Customer", esc(fullName(c)))}${tr2("Account No", esc(c.account_no || "—"))}
        ${tr2("Account Opened", esc(mdy(c.application_date) || "—"))}${tr2("Account Status", "<b>CLOSED</b>")}</tbody></table>
      <div class="ol-sec">CLOSURE</div>
      <table class="ol-grid"><tbody>${tr2("Date Closed", esc(when || "—"))}${tr2("Reason for Closure", `<b>${esc(ord?.closure_reason || c.status_note || "—")}</b>`)}${ord ? tr2("Request No", esc(ord.order_no)) : ""}
        ${tr2("Balance at Issue", `<b>${php2(bal)}</b>`)}</tbody></table>
      <p class="cert-body">The account can be reopened only with the approval of EMON HASAN.</p>
      ${issuerBlock(c)}
      <div class="rp-foot"><span>Scan the QR code to check this account online.</span><span>${esc(no)}</span></div>`;
  }
  // Print a document and write it in the customer's history
  const issueDoc = (c, title, no, page, note) => {
    E.openPreview(`${title} ${no}`, [page], { customerId: c.id });
    sb.rpc("log_customer_document", { p_customer: c.id, p_document: `${title.toUpperCase()} ${no}`, p_note: note || null }).then(() => {}, () => {});
  };

  // The Request menu. ctx: { b, invs, orders }
  function customerRequest(c, ctx) {
    const wait = pendingOf(ctx.orders)[0];
    const opts = [
      ["balance", "wallet", "Account Balance", "Balance today, with the unpaid invoices", true],
      ...Object.entries(STATUS_REQ).filter(([k, x]) => x.from.includes(c.status) && !(k === "reopen" && ctx.record)).map(([k, x]) => [k, x.icon, x.title,
        wait ? `${wait.order_no} (${STATUS_REQ[wait.subject_type].title}) is waiting for EMON HASAN` : !canRequest() ? "You have no access to make this request" : `${x.sub}. ${isAdmin() ? "As EMON HASAN it is done at once." : "EMON HASAN approves it."}`,
        !wait && canRequest()]),
      ...(["active", "suspended"].includes(c.status) && E.canWrite("customers") ? [["close", "x", "Close Account", `Blacklist: reason, details and proof. ${isAdmin() ? "It is closed at once." : "EMON HASAN approves it."}`, !wait]] : []),
      ...(c.status === "closed" ? [["closurecert", "doc", "Certificate of Account Closure", "Print the certificate of this closed account", true]] : [])
    ];
    const m = E.modal(`Request — ${fullName(c)} (${c.account_no || ""})`, `<div class="rq-list">${opts.map(([k, icon, t, sub, on]) =>
      `<button type="button" class="rq-opt" data-rq="${k}"${on ? "" : " disabled"}>${ic(icon)}<span><b>${esc(t)}</b><small>${esc(sub)}</small></span></button>`).join("")}</div>`,
      `<button type="button" class="btn" data-x>Close</button>`);
    $("[data-x]", m.el).onclick = m.close;
    $$("[data-rq]", m.el).forEach((b) => (b.onclick = async () => {
      const k = b.dataset.rq; m.close();
      await E.loadSignatures().catch(() => {});
      if (k === "balance") { const no = docNo("AB", c); return E.openPreview(`Account Balance ${no}`, [balancePage(c, ctx, no)], { customerId: c.id }); } // 3.97: only generated (not recorded)
      if (k === "close") return E.blockWindow({ src: "customer", id: c.id, name: fullName(c), after: () => V.customer(c.id) });
      if (k === "closurecert") {
        const ord = ctx.record ? { applied_at: ctx.record.decided_at } : (ctx.orders || []).filter((o) => o.subject_type === "closure" && o.status === "applied").sort((x, y) => String(y.applied_at || y.created_at).localeCompare(String(x.applied_at || x.created_at)))[0];
        const no = docNo("CA", c);
        return issueDoc(c, "Certificate of Account Closure", no, closurePage(c, ctx, no, ord));
      }
      statusForm(c, k, ctx);
    }));
  }
  // Restrict / lift / close / reopen: the reason, then it waits for the Director (the Director's own is done at once)
  function statusForm(c, kind, ctx) {
    const x = STATUS_REQ[kind], bal = num(ctx.b?.balance_due);
    const m = E.modal(`${x.title} — ${fullName(c)}`, `<div class="summary-box"><div class="fields wide"><span>Account</span><b>${esc(c.account_no || "")} · ${esc(String(c.status).toUpperCase())}</b>
        <span>Becomes</span><b>${esc(x.to)}</b><span>Balance Due</span><b class="${bal < 0 ? "neg" : ""}">PHP ${peso(bal)}</b></div></div>
      <div class="fields wide" style="margin-top:10px"><label for="rqWhy">Reason *</label><input type="text" id="rqWhy" maxlength="200" placeholder="${kind === "suspension" ? "e.g. overdue invoices not paid" : "e.g. balance settled"}">
        <label for="rqNote">Note</label><textarea id="rqNote" rows="2" maxlength="600" placeholder="Optional"></textarea></div>
      <p class="muted" style="margin:8px 0 0">${isAdmin() ? "The account changes as soon as you send it." : "EMON HASAN approves it."}</p>`,
      `<button type="button" class="btn" data-x>Cancel</button><button type="button" class="btn primary" data-ok>${ic("send")} ${isAdmin() ? `${esc(x.title)} Now` : "Send Request"}</button>`);
    $("[data-x]", m.el).onclick = m.close;
    $("[data-ok]", m.el).onclick = async (e) => {
      const why = $("#rqWhy", m.el).value.trim(), note = $("#rqNote", m.el).value.trim();
      if (!why) { $("#rqWhy", m.el).focus(); return toast("Please enter the reason.", true); }
      const btn = e.currentTarget; btn.disabled = true;
      const row = { customer_id: c.id, subject_type: kind, subject: `${x.title}: ${why}`, details: note || null, order_date: isoToday() };
      const { data: o, error } = await sb.from("order_letters").insert(row).select().single();
      if (error) { btn.disabled = false; return fail(error, "Could not send the request"); }
      if (isAdmin()) {
        const { error: e2 } = await sb.rpc("review_order_letter", { p_id: o.id, p_action: "approve", p_note: null });
        if (e2) { m.close(); fail(e2, `Request ${o.order_no} was saved but could not be carried out`); return V.customer(c.id); }
        m.close(); toast(`Done: account ${c.account_no} is now ${x.to}.`);
      } else { m.close(); toast(`Request ${o.order_no} sent to EMON HASAN.`); }
      V.customer(c.id);
    };
  }
  // The requests waiting for the Director, shown on the customer profile
  function requestsHtml(c, orders) {
    const list = pendingOf(orders);
    if (!list.length) return "";
    return `<div class="rq-wait">${list.map((o) => `<div class="rq-item" data-o="${o.id}"><span>${ic("clock")}</span><div><b>${esc(reqTitle(o))} · ${esc(o.order_no)}</b>
      <small>${esc(o.subject.replace(/^[^:]*:\s*/, ""))}${o.details ? " — " + esc(o.details) : ""} · asked by ${esc(o.created_by_name || "")} on ${esc(mdy(o.order_date))} · waiting for EMON HASAN</small></div>
      ${isAdmin() ? `<button type="button" class="btn small primary" data-ap="${o.id}">${ic("check")} Approve</button><button type="button" class="btn small danger" data-rj="${o.id}">${ic("x")} Reject</button>` : ""}</div>`).join("")}</div>`;
  }
  function bindRequests(c, orders) {
    const by = (id) => (orders || []).find((o) => o.id === id);
    $$("[data-ap]").forEach((b) => (b.onclick = async () => {
      const o = by(b.dataset.ap); if (!o) return;
      const to = STATUS_REQ[o.subject_type].to;
      if (!(await E.confirmBox(`Approve <b>${esc(reqTitle(o))}</b> (${esc(o.order_no)})? Account <b>${esc(c.account_no)}</b> becomes <b>${esc(to)}</b>.`, { ok: "Approve" }))) return;
      const { error } = await sb.rpc("review_order_letter", { p_id: o.id, p_action: "approve", p_note: null });
      if (error) return fail(error, "Could not approve");
      toast(`Approved: account ${c.account_no} is now ${to}.`); V.customer(c.id);
    }));
    $$("[data-rj]").forEach((b) => (b.onclick = async () => {
      const o = by(b.dataset.rj); if (!o) return;
      if (!(await E.confirmBox(`Reject <b>${esc(reqTitle(o))}</b> (${esc(o.order_no)})? The account stays as it is.`, { ok: "Reject", danger: true }))) return;
      const { error } = await sb.rpc("review_order_letter", { p_id: o.id, p_action: "reject", p_note: null });
      if (error) return fail(error, "Could not reject");
      toast("Rejected. The account stays as it is."); V.customer(c.id);
    }));
  }
  // A notification link "order/<id>" opens the customer of that request
  V.order = async (id) => {
    const { data } = await sb.from("order_letters").select("customer_id").eq("id", id).maybeSingle();
    location.replace(data?.customer_id ? "#customer/" + data.customer_id : "#dashboard");
  };

  // 3.18: the account standing next to the customer's name: TRUSTED CUSTOMER (passes every trusted check), NEW ACCOUNT
  // (with us less than TRUST.months) or REGULAR CUSTOMER. A click shows the full record and the trusted checks.
  function standingBadge(el, c, ctx) {
    if (!el) return;
    const a = analyse(c, ctx);
    const [kind, label] = a.trusted ? ["trusted", "TRUSTED CUSTOMER"] : a.months < TRUST.months ? ["new", "NEW ACCOUNT"] : ["regular", "REGULAR CUSTOMER"];
    const sinceTxt = `since ${mdy(a.since)} · ${a.months} month${a.months === 1 ? "" : "s"}`;
    el.innerHTML = `<button type="button" class="stand ${kind}" title="${esc(sinceTxt)} · ${esc(a.rating)}">${ic(kind === "trusted" ? "shield" : kind === "new" ? "plus" : "user")}<b>${label}</b><small>${esc(a.rating)}</small></button>`;
    $("button", el).onclick = () => E.modal(`${label} · ${fullName(c)}`, `<p class="stand-since">Business with us ${esc(sinceTxt)}</p>${analysisHtml(a)}`, "", { wide: true });
  }

  Object.assign(E, { standingBadge, customerRequest, requestsHtml, bindRequests, gateEventLabel });
})();
