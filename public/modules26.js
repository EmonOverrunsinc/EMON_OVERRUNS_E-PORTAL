/* EMON OVERRUNS: THE MAIN ACCOUNT OF THE COMPANY (3.99.925, SQL 372), like a bank account. Only EMON HASAN.
   * Money in is a CREDIT, money out a DEBIT, the balance is what the company has: in the bank, in GCash and in cash.
   * #companyaccount/<month>: the saved records of the month, newest first. Each line opens its record; nothing is typed here
     and nothing is changed. What is saved but not in the balance stands under the list.
   * The start is written once: what the company has on a day. From that day the records are counted. */
(() => {
  "use strict";
  const E = window.EO, V = window.EO_VIEWS;
  const { sb, esc, peso, mdy, $, ic, busy, num, toast, fail } = E;
  const php = (v) => `${num(v) < 0 ? "−" : ""}PHP ${peso(Math.abs(num(v)))}`;
  const WORD = { sales: "Store Sales", payment: "Customer Payment", collection: "Collection", store_cost: "Store Expense", salary: "Salary", salary_back: "Salary Returned", voucher: "Cash Voucher", billing: "Billing Payment", office: "Office Expense" };
  const WAY = { cash: "Cash", bank: "Bank", gcash: "GCash", check: "Check", other: "", bank_transfer: "Bank Transfer", online_transfer: "Online Transfer", deposit: "Bank Deposit" };
  const nextM = (m, n) => { const [y, k] = m.split("-").map(Number); return new Date(Date.UTC(y, k - 1 + n, 1)).toISOString().slice(0, 7); };

  // the search of a REFERENCE: the records that have no page of their own open their list (after the store cash, modules25)
  const moveBefore = E.findMove;
  E.findMove = async (id) => {
    const hit = await moveBefore?.(id); if (hit) return hit;
    const [o, v] = await Promise.all([sb.from("office_expenses").select("exp_date").eq("id", id).maybeSingle(), sb.from("cash_vouchers").select("id").eq("id", id).maybeSingle()]);
    return o.data ? `officeledger/${o.data.exp_date.slice(0, 7)}` : v.data ? "cvouchers" : "";
  };

  V.companyaccount = async (month) => {
    if (!E.S.mainDirector) { location.hash = "dashboard"; return; }
    const m = /^\d{4}-\d\d$/.test(month || "") ? `${month}-01` : null;
    E.shell("companyaccount", "Company Account", `<div id="coAcct">${busy()}</div>`);
    const here = E.stillHere(), { data: a, error } = await sb.rpc("company_account", { p_month: m });
    if (!here()) return;
    const box = $("#coAcct"), again = () => V.companyaccount(month);
    if (error || !a) {
      box.innerHTML = `<div class="empty">${!error || /PGRST202|schema cache|does not exist/i.test(`${error.code} ${error.message}`) ? "The Company Account is not ready: server update 372 is missing." : esc(E.whyText(error))}</div>`;
      return;
    }
    if (!a.start) {
      box.innerHTML = `<section class="sal sa"><div class="sal-top"><div><small>EMON OVERRUNS · Main Account</small><b>Not Started</b><span>Write once what the company has now.</span></div>
        <div class="sal-b"><button type="button" class="btn primary" id="coStart">${ic("plus")} Start Account</button></div></div></section>
        <div class="empty">From that day every payment and sale is added, and every salary, expense and bill is taken off.</div>`;
      $("#coStart").onclick = () => startForm(a, again);
      return;
    }
    let bal = num(a.opening);
    const rows = a.lines.map((l) => {
      const v = num(l.amount); bal = Math.round((bal + v) * 100) / 100;
      return { name: WORD[l.kind] || l.kind, what: [l.who, l.no, WAY[l.way] ?? l.way].filter(Boolean).join(" · "), date: l.day, plus: v > 0 ? v : 0, minus: v < 0 ? -v : 0, balance: bal, trx: l.id, href: l.link || "" };
    });
    const mon = a.month.slice(0, 7), first = a.start.day.slice(0, 7), now = a.today.slice(0, 7);
    const from = { start: true, name: a.from === a.start.day ? "Start" : "Month Before", what: a.from === a.start.day ? `written by ${a.start.by || "EMON HASAN"}` : "", date: a.from, balance: num(a.opening) };
    const show = rows.slice().reverse(), n = a.not_counted;
    const go = (x, icon, t) => (x ? `<a href="#companyaccount/${x}" aria-label="${t}">${ic(icon)}</a>` : `<span aria-hidden="true"></span>`);
    const left = [num(n.sales.n) && ["Store sales not verified yet", php(n.sales.sum), "salescheck"], num(n.bdt.n) && ["Billing payments in BDT only", `BDT ${peso(n.bdt.sum)}`, "billing"], num(n.projects.n) && ["Project payments", php(n.projects.sum), "projects"]].filter(Boolean);
    box.innerHTML = `<section class="sal sa"><div class="sal-top"><div><small>EMON OVERRUNS · Main Account</small><b${num(a.balance) < 0 ? ` class="neg"` : ""}>${php(a.balance)}</b><span>Balance · since ${esc(mdy(a.start.day))}</span></div>
        <div class="sal-b"><button type="button" class="btn" id="coStart">${ic("edit")} Change Start</button><button type="button" class="btn" id="coPrint">${ic("print")} Statement</button></div></div></section>
      <div class="cac-m">${go(mon > first && nextM(mon, -1), "back", "Month before")}<b>${esc(E.monthText(a.month))}</b>${go(mon < now && nextM(mon, 1), "next", "Next month")}</div>
      ${E.moneyTabs([["all", "All", [...show, from], ""], ["in", "Credit", show.filter((r) => r.plus), "No money came in."], ["out", "Debit", show.filter((r) => r.minus), "No money went out."]])}
      ${left.length ? `<h2 class="bg-h">Not in the Balance</h2><dl class="cac-dl co-left">${left.map(([k, v, to]) => `<div><dt><a href="#${to}">${esc(k)}</a></dt><dd>${esc(v)}</dd></div>`).join("")}</dl>` : ""}`;
    E.bindMoney(box);
    E.setRecords(`Transactions: ${rows.length}`);
    $("#coStart").onclick = () => startForm(a, again);
    $("#coPrint").onclick = () => statement(a, rows, from);
  };

  function startForm(a, done) {
    const s = a.start, w = E.modal(s ? "Change Start" : "Start Account", `<div class="formgrid ol-form">
        <div><label for="coDay">Day *</label><input type="date" id="coDay" max="${esc(a.today)}" value="${esc(s?.day || a.today)}"></div>
        <div><label for="coAmt">Money the company had *</label><input type="number" id="coAmt" min="0" step="0.01" inputmode="decimal" value="${s && E.eyeOpen() ? esc(s.amount) : ""}"></div></div>
      <p class="cac-note">Bank, GCash and cash together, with the cash in the stores, before the first sale or payment of that day. Records of that day and after it are counted.</p>`,
      `<button type="button" class="btn" data-x>Cancel</button><button type="button" class="btn primary" id="coSave">${ic("check")} Save</button>`);
    w.el.querySelector("[data-x]").onclick = w.close;
    $("#coSave", w.el).onclick = async (e) => {
      const day = $("#coDay", w.el).value, amt = $("#coAmt", w.el).value.replace(/,/g, "").trim(), b = e.currentTarget;
      if (!day) return toast("Choose the day.", true);
      if (!/^\d{1,11}(\.\d{1,2})?$/.test(amt)) { $("#coAmt", w.el).focus(); return toast("Check the amount.", true); }
      b.disabled = true;
      const { error } = await sb.rpc("company_account_start", { p_day: day, p_amount: amt });
      if (error) { b.disabled = false; return fail(error, "Could not save"); }
      w.close(); toast("Saved."); done();
    };
  }

  function statement(a, rows, from) {
    const sum = (k) => rows.reduce((t, r) => t + num(r[k]), 0), end = rows.length ? rows[rows.length - 1].balance : num(a.opening), money = (v) => `${v < 0 ? "-" : ""}${peso(Math.abs(v))}`;
    E.openPreview(`Company Account ${a.month.slice(0, 7)}`, E.listingPages({ title: "Company Account Statement", range: `${mdy(a.from)} to ${mdy(a.to)}`,
      cols: [{ label: "Date", nw: true, get: (r) => mdy(r.date) }, { label: "Transaction", html: (r) => `${esc(r.name)}${r.what ? `<small>${esc(r.what)}</small>` : ""}` }, { label: "Credit", num: true, nw: true, get: (r) => (r.plus ? peso(r.plus) : "") }, { label: "Debit", num: true, nw: true, get: (r) => (r.minus ? peso(r.minus) : "") }, { label: "Balance", num: true, nw: true, get: (r) => money(r.balance) }],
      rows: [from, ...rows],
      summary: { title: "Summary (PHP)", rows: [["Balance at the start", money(num(a.opening))], ["Credit", peso(sum("plus"))], ["Debit", peso(sum("minus"))]], total: ["Balance", money(end)] } }));
  }
})();
