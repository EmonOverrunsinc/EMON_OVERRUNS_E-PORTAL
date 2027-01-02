/* EMON OVERRUNS — ANALYSIS (3.99.737), for the Director only.
   One page over the whole business, made from the records already saved (nothing is typed here):
   * TO FOLLOW UP: overdue customers, accounts over the limit, stores without yesterday's report, rent due, late orders and
     vouchers about to expire. Each line opens its record. The same list comes as one notification every morning at 8:00 AM.
   * MONEY IN AND OUT for 12 months, the unpaid invoices by age, the stores against the same days of last month, the best
     day of the week, the best customers, the customers who stopped buying, and the boxes in stock.
   The numbers are worked out on the server (300_business_analysis.sql: follow_ups, business_numbers). */
(() => {
  "use strict";
  const E = window.EO, V = window.EO_VIEWS;
  const { sb, esc, peso, mdy, $, $$, ic, busy, num, monthText, qtyText } = E;

  const IN = [["stores", "Store sales"], ["customers", "Customer payments"], ["collections", "Collection vouchers"]];
  const OUT = [["store_costs", "Store expenses"], ["salaries", "Salaries"], ["expenses", "Office expenses"], ["office", "Cash vouchers"], ["suppliers", "Billing payments"]];
  const total = (row, list) => list.reduce((t, [k]) => t + num(row?.[k]), 0);
  const php = (v) => `${num(v) < 0 ? "−" : ""}PHP ${peso(Math.abs(num(v)))}`;
  // the change against the same days of last month, in words and an arrow (never by colour alone)
  const change = (now, before, upIsGood = true) => {
    if (!num(before)) return `<span class="an-ch">no record last month</span>`;
    const p = ((num(now) - num(before)) / num(before)) * 100, flat = Math.abs(p) < 0.5;
    return `<span class="an-ch ${flat ? "" : (p > 0) === upIsGood ? "good" : "bad"}">${flat ? "same as" : `${p > 0 ? "▲" : "▼"} ${Math.abs(p).toFixed(0)}% vs`} last month</span>`;
  };
  const KIND = { overdue: ["wallet", "Overdue customers"], limit: ["shield", "Over the credit limit"], report: ["building", "No sales report"],
    rent: ["receipt", "Store rent"], order: ["box", "Late purchase orders"], voucher: ["clock", "Vouchers about to expire"] };

  function followHtml(list) {
    if (!list.length) return `<p class="an-none">${ic("check")} Nothing to follow up today.</p>`;
    return Object.entries(KIND).map(([k, [icon, label]]) => {
      const rows = list.filter((r) => r.kind === k);
      if (!rows.length) return "";
      const sum = rows.reduce((t, r) => t + num(r.amount), 0);
      return `<details class="an-fu"${k === "overdue" ? " open" : ""}><summary><span class="an-ic">${ic(icon)}</span><b>${esc(label)}</b><i>${rows.length}</i>${sum && k !== "limit" ? `<em>${php(sum)}</em>` : ""}</summary>
        ${rows.map((r, i) => `<a class="an-row" href="#${esc(k === "overdue" ? r.link.replace(/^customer\//, "collectarea/") : r.link)}"${i >= 8 ? " hidden" : ""}><span><b>${esc(r.title)}</b><small>${esc(r.detail)}</small></span>
          <span class="an-r">${r.amount == null ? "" : `<b>${php(r.amount)}</b>`}${r.days > 0 && k !== "report" ? `<small>${r.days} day${r.days === 1 ? "" : "s"} late</small>` : k === "limit" ? "<small>over</small>" : ""}</span></a>`).join("")}
        ${rows.length > 8 ? `<button type="button" class="btn small an-more">Show All ${rows.length}</button>` : ""}</details>`;
    }).join("");
  }

  // MONEY IN AND OUT: two bars a month from one zero line; tap a month: where it came from and where it went
  function moneyChart(el, months) {
    const W = Math.max(280, Math.round(el.clientWidth)), ph = W < 560, L = 44, R = 4, T = 8, HM = ph ? 170 : 220, H = T + HM + 22, cw = (W - L - R) / months.length;
    const bw = Math.min(20, (cw - 6) / 2), sc = E.niceTicks(0, Math.max(1000, ...months.flatMap((m) => [m.in, m.out])), 4), Y = (v) => T + HM * (1 - v / sc.top);
    const f = (v) => v.toFixed(1), name = (m) => new Date(`${m}-01T00:00:00`).toLocaleDateString("en-US", { month: "short" });
    // the top of a bar is round, its foot stands flat on the line
    const bar = (x, v, cls) => { const h = Y(0) - Y(v), r = Math.min(4, h, bw / 2); return v > 0 ? `<path class="${cls}" d="M${f(x)} ${f(Y(0))}v${f(-(h - r))}q0 ${f(-r)} ${f(r)} ${f(-r)}h${f(bw - 2 * r)}q${f(r)} 0 ${f(r)} ${f(r)}v${f(h - r)}z"/>` : ""; };
    $(".an-plot", el)?.remove();
    el.insertAdjacentHTML("afterbegin", `<svg class="an-plot" viewBox="0 0 ${W} ${H}" role="img" aria-label="Money in and money out for each of the last ${months.length} months">
      ${sc.ticks.map((v) => `<line x1="${L}" x2="${W - R}" y1="${f(Y(v))}" y2="${f(Y(v))}" class="cx-grid"/><text x="${L - 6}" y="${f(Y(v) + 3.5)}" text-anchor="end" class="cx-ax">${E.kNum(v)}</text>`).join("")}
      <rect class="an-sel" y="${T}" width="${f(cw)}" height="${HM}" rx="6"/>
      ${months.map((m, i) => { const x = L + cw * i + cw / 2; return `${bar(x - bw - 1, m.in, "an-in")}${bar(x + 1, m.out, "an-out")}${ph && (months.length - 1 - i) % 2 ? "" : `<text x="${f(x)}" y="${H - 6}" text-anchor="middle" class="cx-ax">${name(m.m)}</text>`}`; }).join("")}
      ${months.map((m, i) => `<rect class="an-hit" x="${f(L + cw * i)}" y="0" width="${f(cw)}" height="${H}" data-i="${i}"/>`).join("")}</svg>`);
    const side = (m, list, sum, label, cls) => `<div><h4><i class="an-key ${cls}"></i>${label}<b>${php(sum)}</b></h4>${list.map(([k, l]) => `<p>${l}<span>${php(m[k])}</span></p>`).join("")}</div>`;
    const show = (i) => {
      const m = months[i], left = m.in - m.out;
      $(".an-sel", el).setAttribute("x", f(L + cw * i));
      $(".an-month", el).innerHTML = `<div class="an-mh"><b>${esc(monthText(m.m + "-01"))}</b><span>Left <b class="${left < 0 ? "neg" : ""}">${php(left)}</b></span></div><div class="an-sides">${side(m, IN, m.in, "Money in", "an-in")}${side(m, OUT, m.out, "Money out", "an-out")}</div>`;
    };
    $$(".an-hit", el).forEach((r) => { r.onclick = () => show(+r.dataset.i); r.onpointerenter = (e) => { if (e.pointerType === "mouse") show(+r.dataset.i); }; });
    show(months.length - 1);
  }

  // one bar a line, the longest is full; the value is written beside it
  const bars = (rows) => { const top = Math.max(1, ...rows.map((r) => r.v)); return `<div class="an-bars">${rows.map((r) => `<div><span>${esc(r.l)}</span><i><u style="width:${r.v > 0 ? Math.max(1, (r.v / top) * 100).toFixed(1) : 0}%"></u></i><b>${r.t || php(r.v)}</b></div>`).join("")}</div>`; };
  const box = (title, sub, html, cls = "") => `<section class="box an-box ${cls}"><h3>${title}</h3><div class="in">${sub ? `<p class="an-sub">${sub}</p>` : ""}${html}</div></section>`;

  // THE SAME MONEY IN BOTH PLACES? (3.99.765) A customer's payment and a collection voucher with the same customer, the same
  // amount and a date at most 3 days apart. Each record is used once, the nearest dates first. A voucher not linked to a
  // customer is compared by the name written on it. Only a list to check: nothing is changed.
  const wordsOf = (t) => String(t || "").toUpperCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  function paidTwice(vouchers, payments) {
    const pairs = [], usedV = new Set(), usedP = new Set(), cents = (v) => Math.round(num(v) * 100);
    for (const v of vouchers) {
      const written = new Set(wordsOf(v.received_from));
      for (const p of payments) {
        if (cents(v.amount) !== cents(p.amount)) continue;
        const apart = Math.abs(Date.parse(v.cv_date) - Date.parse(p.paid_date)) / 864e5;
        if (!(apart <= 3)) continue;
        const name = wordsOf(`${p.customers?.first_name || ""} ${p.customers?.last_name || ""}`);
        if (v.customer_id ? v.customer_id === p.customer_id : name.length > 1 && name.every((w) => written.has(w))) pairs.push({ v, p, apart });
      }
    }
    return pairs.sort((a, b) => a.apart - b.apart).filter(({ v, p }) => !usedV.has(v.id) && !usedP.has(p.id) && usedV.add(v.id) && usedP.add(p.id))
      .sort((a, b) => (a.p.paid_date < b.p.paid_date ? 1 : -1));
  }
  // the records the page counts as money in, from the first month of the chart
  async function readTwice(first) {
    const vs = await E.allRows(() => sb.from("collection_vouchers").select("id, cv_no, cv_date, received_from, amount, customer_id").gte("cv_date", first).eq("status", "paid").neq("method", "account").is("employee_id", null).order("id"));
    if (vs.error) throw vs.error;
    const amounts = [...new Set(vs.data.map((v) => num(v.amount)))], ps = [];
    const { data: own, error } = await sb.from("outlets").select("customer_id, created_at").not("customer_id", "is", null);
    if (error) throw error;
    for (let i = 0; i < amounts.length; i += 100) {
      const r = await E.allRows(() => sb.from("payments_received").select("id, receipt_no, paid_date, amount, customer_id, customers(first_name,middle_name,last_name)").gte("paid_date", first).in("amount", amounts.slice(i, i + 100)).order("id"));
      if (r.error) throw r.error;
      ps.push(...r.data);
    }
    // a store's own account is not counted as income, so it cannot be counted twice
    return paidTwice(vs.data, ps.filter((p) => !own.some((o) => o.customer_id === p.customer_id && p.paid_date >= E.dayOf(o.created_at))));
  }
  const twiceHtml = (rows) => !rows.length ? `<p class="an-none">${ic("check")} No payment was found in both places in the last 12 months.</p>`
    : `<p class="an-sub"><b>${rows.length}</b> to check · ${php(rows.reduce((t, r) => t + num(r.p.amount), 0))} may be counted twice in Money In. Same customer and amount, at most 3 days apart.</p>${E.grid({ cols: [
      { label: "Customer", html: (r) => `<b>${esc(E.fullName(r.p.customers) || r.v.received_from)}</b>` }, { label: "Amount", num: true, get: (r) => peso(r.p.amount) },
      { label: "Payment", html: (r) => `<span><a href="#payment/${esc(r.p.id)}">${esc(r.p.receipt_no)}</a><br>${esc(mdy(r.p.paid_date))}</span>` },
      { label: "Collection Voucher", html: (r) => `<span><a href="#collection/${esc(r.v.id)}">${esc(r.v.cv_no)}</a><br>${esc(mdy(r.v.cv_date))}</span>` }], rows })}`;

  V.analysis = async () => {
    if (!E.S.mainDirector) /* 3.99.739: EMON HASAN only */ { location.hash = "dashboard"; return; }
    E.shell("analysis", "Analysis", `<div id="anBody">${busy()}</div>`);
    const here = E.stillHere();
    const [fu, bn] = await Promise.all([sb.rpc("follow_ups"), sb.rpc("business_numbers")]);
    if (!here()) return;
    const error = fu.error || bn.error, d = bn.data;
    if (error || !d) {
      const old = !error || /PGRST202|schema cache|does not exist/i.test(`${error.code} ${error.message}`);
      $("#anBody").innerHTML = `<div class="empty">${old ? "The Analysis page is not ready: server update 300 is missing." : esc(E.whyText(error))}</div>`;
      return;
    }
    const list = fu.data || [], months = (d.months || []).map((m) => ({ ...m, in: total(m, IN), out: total(m, OUT) }));
    const now = months[months.length - 1] || { in: 0, out: 0 }, was = d.last_same_days || {}, a = d.aging || {}, st = d.stores || [], stock = d.stock || {};
    const late = ["d30", "d60", "d90", "over"].reduce((t, k) => t + num(a[k]), 0), owed = late + num(a.soon);
    const day = Number(String(d.day).slice(8, 10)), days = new Date(+String(d.day).slice(0, 4), +String(d.day).slice(5, 7), 0).getDate();
    const sold = st.reduce((t, s) => t + num(s.now), 0), pace = sold + st.reduce((t, s) => t + num(s.avg), 0) * (days - day);
    const kpi = (k, v, s) => `<div class="an-kpi"><small>${k}</small><b>${php(v)}</b>${s}</div>`;
    const WD = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"], wk = (d.weekdays || []).map((w) => ({ l: WD[w.d - 1], v: num(w.avg) }));
    const best = wk.length > 1 ? wk.reduce((x, y) => (y.v > x.v ? y : x)) : null;
    $("#anBody").innerHTML = `
      <div id="anCollect"></div><div id="anBlack"></div>${box(`To follow up <span class="an-n">${list.length}</span>`, "", followHtml(list), "an-follow")}
      <div id="anCredit"></div>
      <div class="an-kpis">${kpi("Money in this month", now.in, change(now.in, total(was, IN)))}${kpi("Money out this month", now.out, change(now.out, total(was, OUT), false))}
        ${kpi("Left this month", now.in - now.out, `<span class="an-ch">in minus out, to date</span>`)}${kpi("Customers owe", owed, `<span class="an-ch ${late ? "bad" : ""}">${php(late)} overdue</span>`)}</div>
      ${box("Money in and out", `<i class="an-key an-in"></i>Money in <i class="an-key an-out"></i>Money out`, `<div id="anMoney"><div class="an-month" aria-live="polite"></div></div>
        <details class="an-table"><summary>Show as a table</summary>${E.grid({ cols: [{ label: "Month", get: (r) => monthText(r.m + "-01") }, { label: "Money In", num: true, get: (r) => peso(r.in) }, { label: "Money Out", num: true, get: (r) => peso(r.out) }, { label: "Left", num: true, get: (r) => peso(r.in - r.out) }], rows: [...months].reverse(), limit: 0 })}</details>`)}
      ${box("Payments recorded twice?", "", `<div id="anTwice">${busy()}</div>`)}
      <div class="an-two">
        ${box("Unpaid invoices by age", `${qtyText(a.invoices)} invoice${num(a.invoices) === 1 ? "" : "s"} · ${qtyText(a.customers)} customer${num(a.customers) === 1 ? "" : "s"}`,
          bars([["Not due yet", a.soon], ["1 to 30 days late", a.d30], ["31 to 60 days late", a.d60], ["61 to 90 days late", a.d90], ["Over 90 days late", a.over]].map(([l, v]) => ({ l, v: num(v) }))))}
        ${wk.length ? box("Store sales by day of the week", best ? `Best day: <b>${best.l}</b> · average of the last 12 weeks` : "Average of the last 12 weeks", bars(wk)) : ""}
      </div>
      ${st.length ? box("Stores this month", `At this pace the month ends at about <b>${php(pace)}</b> in sales (${php(sold)} so far)`, `<div id="anStores">${E.grid({ cols: [{ label: "Store", html: (r) => `<b>${esc(r.code)}</b>` }, { label: "Sales", num: true, get: (r) => peso(r.now) },
        { label: "Same Days Last Month", num: true, get: (r) => peso(r.before) }, { label: "Change", html: (r) => change(r.now, r.before) }, { label: "Expenses", num: true, get: (r) => peso(r.costs) }, { label: "Average a Day", num: true, get: (r) => peso(r.avg) }], rows: st, onRow: true, limit: 0 })}</div>`) : ""}
      ${box("Best customers", "Invoices of the last 12 months", `<div id="anTop">${E.grid({ cols: [{ label: "Customer", html: (r) => `<b>${esc(r.name)}</b>` }, { label: "Invoices", num: true, get: (r) => qtyText(r.n) }, { label: "Bought", num: true, get: (r) => peso(r.total) },
        { label: "Share", num: true, get: (r) => `${num(d.customers_total) ? ((num(r.total) / num(d.customers_total)) * 100).toFixed(0) : 0}%` }, { label: "Unpaid", num: true, get: (r) => peso(r.unpaid) }], rows: d.top_customers || [], onRow: true, limit: 0, empty: "No invoices in the last 12 months." })}</div>`)}
      ${(d.quiet || []).length ? box("Customers who stopped buying", "Bought 3 times or more, but nothing for 45 days", `<div id="anQuiet">${E.grid({ cols: [{ label: "Customer", html: (r) => `<b>${esc(r.name)}</b>` }, { label: "Last Invoice", get: (r) => mdy(r.last) }, { label: "Days Ago", num: true, get: (r) => qtyText(r.days) }, { label: "Bought in All", num: true, get: (r) => peso(r.total) }], rows: d.quiet, onRow: true, limit: 0 })}</div>`) : ""}
      ${num(stock.boxes) ? box("Boxes in stock", `${qtyText(stock.boxes)} box${num(stock.boxes) === 1 ? "" : "es"} · ${qtyText(stock.pcs)} pcs${num(stock.old) ? ` · <b>${qtyText(stock.old)} here for more than 60 days</b>` : ""} · <a href="#boxsheet">Open Box Sheet</a>`,
        bars((stock.products || []).map((p) => ({ l: p.product, v: num(p.boxes), t: `${qtyText(p.boxes)} box${num(p.boxes) === 1 ? "" : "es"}` })))) : ""}`;
    const go = (id, rows, page) => { const el = $(id); if (el) E.bindGrid(el, rows, (r) => (location.hash = `${page}/${r.id}`)); };
    go("#anStores", st, "outlet"); go("#anTop", d.top_customers || [], "customer"); go("#anQuiet", d.quiet || [], "customer");
    $$(".an-more").forEach((b) => (b.onclick = () => { $$("[hidden]", b.parentElement).forEach((x) => (x.hidden = false)); b.remove(); }));
    creditCard($("#anCredit"), here);
    E.collectionCard($("#anCollect")); E.blacklistCard($("#anBlack")); // 3.99.860, 3.99.863
    const plot = $("#anMoney");
    if (months.length) {
      moneyChart(plot, months);
      let w = plot.clientWidth; // drawn again when the page gets wider or narrower (a turned phone, the menu)
      new ResizeObserver((_, ro) => { if (!plot.isConnected) return ro.disconnect(); if (Math.abs(plot.clientWidth - w) > 8) { w = plot.clientWidth; moneyChart(plot, months); } }).observe(plot);
    }
    // read after the page is shown, so it never slows it down
    if (months.length) readTwice(`${months[0].m}-01`).then((rows) => { if (!here()) return; const el = $("#anTwice"); el.innerHTML = twiceHtml(rows); },
      (e) => { if (here()) $("#anTwice").innerHTML = `<div class="empty">${esc(e.message || "Could not read the records.")}</div>`; });
    else $("#anTwice").innerHTML = twiceHtml([]);
    E.setRecords(`To follow up: ${list.length}`);
  };

  // ---------- THE MONTHLY BUDGET (3.99.777, SQL 325: budget_month, budget_save; 3.99.822, SQL 339: who may open it) ----------
  // 3.99.822: the OFFICE has its own budget (salaries, cash vouchers, billing payments) and EACH STORE has its own. Every card reads
  // the same: what is left, the bar, spent of budget, then where the money went. What is spent is counted by itself from the saved
  // records. A new budget starts with the average of the last 3 months, so there is little to type. EMON HASAN sees and changes everything; an employee of the office only looks,
  // without the salaries and the money in (the server leaves them out); an employee of a store has no Budget page
  // the amounts of this page also show for an office employee without "See Balances & History": they are no customer balances
  const bpeso = (v) => num(v).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }), bphp = (v) => `PHP ${bpeso(v)}`;
  const BUDGET_PAGE = { expenses: "officeledger", salaries: "payroll", office: "officevouchers", suppliers: "billing" };
  const COST = { daily: "Daily costs", rent: "Rent", supplier: "Supplier", bills: "Bills", salary: "Salary", other: "Other" };
  const nextMonth = (m, by) => { const d = new Date(+m.slice(0, 4), +m.slice(5, 7) - 1 + by, 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`; };
  const isStore = (l) => l.line.startsWith("store:");
  // an area = one budget: the office with its lines, or one store
  const budgetArea = (key, name, lines) => {
    const sum = (k) => lines.reduce((t, l) => t + num(l[k]), 0), budget = sum("budget"), spent = sum("spent"), used = budget ? (spent / budget) * 100 : 0;
    return { key, name, lines, budget, spent, used, avg: sum("avg"), left: budget - spent, state: !budget ? "none" : spent > budget ? "over" : used >= 90 ? "near" : "ok" };
  };
  const BUDGET_MARK = { ok: ["paid", "OK"], near: ["pending", "ALMOST USED"], over: ["overdue", "OVER"], none: ["draft", "NO BUDGET"] };
  const budgetBar = (a) => `<i class="bg-bar ${a.state}"><u style="width:${Math.min(100, a.used).toFixed(1)}%"></u></i>`;
  const budgetTop = (a) => (a.state === "none" ? `<div class="bg-left"><small>Spent</small><b>${bphp(a.spent)}</b></div>`
    : `<div class="bg-left ${a.state}"><small>${a.left < 0 ? "Over the budget" : "Left to spend"}</small><b>${bphp(Math.abs(a.left))}</b></div>${budgetBar(a)}
      <p class="bg-of"><span>Spent <b>${bphp(a.spent)}</b></span><span>Budget <b>${bphp(a.budget)}</b></span></p>`);
  V.budget = async (month) => {
    const boss = !!E.S.mainDirector;
    if (!boss && !E.S.budgetOpen) { location.hash = "dashboard"; return; }
    E.shell("budget", "Budget", `<div id="bgBody">${busy()}</div>`);
    const here = E.stillHere(), asked = /^\d{4}-\d\d$/.test(month || "") ? month : E.isoToday().slice(0, 7);
    const [{ data: d, error }, kinds] = await Promise.all([sb.rpc("budget_month", { p_month: `${asked}-01` }),
      // where the money of each store went; without it the page still shows every budget
      !boss ? {} : E.allRows(() => sb.from("outlet_expenses").select("outlet_id, kind, amount").gte("exp_date", `${asked}-01`).lt("exp_date", `${nextMonth(asked, 1)}-01`).lte("exp_date", E.isoToday()).order("id")).catch(() => ({}))]);
    if (!here()) return;
    if (error || !d) {
      const old = !error || /PGRST202|schema cache|does not exist/i.test(`${error.code} ${error.message}`);
      $("#bgBody").innerHTML = `<div class="empty">${old ? "The Budget page is not ready: server update 325 is missing." : esc(E.whyText(error))}</div>`;
      return;
    }
    const lines = d.lines || [], goal = lines.find((l) => l.line === "in") || {}, now = String(d.day).slice(0, 7);
    const office = budgetArea("office", "Office", lines.filter((l) => l.line !== "in" && !isStore(l)));
    const RANK = { over: 0, near: 1, ok: 2, none: 3 };
    const stores = lines.filter(isStore).map((l) => budgetArea(l.line, l.label, [l])).sort((a, b) => RANK[a.state] - RANK[b.state]); // the stores to look at come first
    // a store with no budget, no cost now and none in 3 months (a closed store) is kept in a list below
    const idle = (a) => a.state === "none" && !a.spent && !a.avg, shown = stores.filter((a) => !idle(a)), rest = stores.filter(idle);
    // all together: only the areas with a budget are compared; what was spent without a budget is told apart
    const areas = [office, ...stores], all = budgetArea("all", "", areas.filter((a) => a.budget).flatMap((a) => a.lines)), loose = areas.filter((a) => !a.budget).reduce((t, a) => t + a.spent, 0);
    const byKind = (a) => {
      const o = {};
      for (const x of kinds?.data || []) if (COST[x.kind] && `store:${x.outlet_id}` === a.key) o[x.kind] = (o[x.kind] || 0) + num(x.amount);
      return Object.entries(o).filter(([, v]) => v).sort((x, y) => y[1] - x[1]);
    };
    const go = (m, dir) => `<a class="btn small icon" href="#budget/${m}" aria-label="${esc(monthText(m))}">${ic(dir)}</a>`;
    const edit = (a) => (d.open ? `<button type="button" class="btn small${a.budget ? "" : " primary"}" data-bg="${esc(a.key)}" aria-label="${a.budget ? "Change" : "Set"} the budget of ${esc(a.name)}">${ic("edit")} ${a.budget ? "Change" : "Set Budget"}</button>` : "");
    const head = (a, icon) => `<header>${ic(icon)}<h3>${esc(a.name)}</h3>${E.pill(...BUDGET_MARK[a.state])}</header>`;
    const store = (a) => { const list = byKind(a); return `<section class="bg-card ${a.state}">${head(a, "building")}${budgetTop(a)}
      ${list.length ? `<div class="bg-list">${list.map(([k, v]) => `<p><span>${COST[k]}</span><b>${bpeso(v)}</b></p>`).join("")}</div>` : ""}
      <footer>${edit(a)}${boss ? `<a class="btn small" href="#outlet/${esc(a.key.slice(6))}">Open Store</a>` : ""}</footer></section>`; };
    const line = (l) => { const a = budgetArea(l.line, l.label, [l]); const link = boss || l.line === "expenses", tag = link ? "a" : "div"; return `<${tag} class="bg-line"${link ? ` href="#${BUDGET_PAGE[l.line]}"` : ""}><span><b>${esc(l.label)}</b><small>${a.budget ? `${bpeso(a.spent)} of ${bpeso(a.budget)}` : `${bpeso(a.spent)} spent, no budget`}</small></span>
      ${a.budget ? budgetBar(a) : "<i></i>"}<span class="bg-r ${a.state}">${a.budget ? `<b>${bpeso(Math.abs(a.left))}</b><small>${a.left < 0 ? "over" : "left"}</small>` : ""}</span></${tag}>`; };
    const days = new Date(+d.month.slice(0, 4), +d.month.slice(5, 7), 0).getDate(), day = +String(d.day).slice(8, 10);
    $("#bgBody").innerHTML = `
      <div class="bg-top"><div class="bg-month">${d.month > nextMonth(now, -11) ? go(nextMonth(d.month, -1), "back") : ""}<span><b>${esc(monthText(d.month))}</b>${d.month === now ? `<small>day ${day} of ${days}</small>` : ""}</span>${d.month <= now ? go(nextMonth(d.month, 1), "next") : ""}</div>
        ${d.open ? `<button type="button" class="btn primary" data-bg="all">${ic("edit")} ${d.saved ? "Change All" : "Make All Budgets"}</button>` : ""}</div>
      <section class="bg-card bg-all ${all.state}"><div><h3>All Together</h3>${all.budget ? budgetTop(all) : `<p class="bg-none">${d.open ? "No budget for this month yet. Press <b>Make All Budgets</b>: the average of your last 3 months is filled in for you." : boss ? "No budget was made for this month." : "No budget for this month yet."}</p>`}</div>
        <div class="bg-side">${all.budget && loose ? `<p><span>Spent without a budget</span><b>${bphp(loose)}</b></p>` : ""}${all.budget ? "" : `<p><span>Spent</span><b>${bphp(loose)}</b></p>`}
          ${boss ? `<p><span>Money in</span><b>${bphp(goal.spent)}</b></p>${num(goal.budget) ? `<p><span>Money in goal</span><b>${bphp(goal.budget)}</b></p>` : ""}` : "<p><span>Salaries are not included</span></p>"}</div></section>
      <h2 class="bg-h">Office Budget</h2>
      <section class="bg-card bg-office ${office.state}"><div>${head(office, "shield")}${budgetTop(office)}<footer>${edit(office)}${lines.some((l) => l.line === "expenses") ? `<a class="btn small" href="#officeledger/${esc(d.month)}">${ic("receipt")} Office Ledger</a>` : ""}</footer></div><div>${office.lines.map(line).join("")}</div></section>
      <h2 class="bg-h">Store Budgets</h2>
      ${shown.length ? `<div class="bg-stores">${shown.map(store).join("")}</div>` : `<div class="empty">No store costs yet.</div>`}
      ${rest.length ? `<details class="bg-rest"><summary>${E.many(rest.length, "store")} without costs</summary><div class="bg-stores">${rest.map(store).join("")}</div></details>` : ""}`;
    $$("[data-bg]", $("#bgBody")).forEach((b) => (b.onclick = () => {
      const k = b.dataset.bg, a = areas.find((x) => x.key === k);
      editBudget(d, a ? a.name : "All Budgets", a ? [["", a.lines]] : [["Office", office.lines], ["Stores", [...shown, ...rest].flatMap((x) => x.lines)], ["Money in", goal.line ? [goal] : []]]);
    }));
    E.setRecords(`Stores: ${stores.length}`);
  };
  // only the lines of the window are saved: the other budgets of the month stay as they are
  async function editBudget(d, title, groups) {
    if (!E.eyeOpen()) return E.toast("Press Show Amounts first.", true); // the amounts stand in the boxes
    const lines = groups.flatMap(([, l]) => l);
    const start = (l) => (l.budget != null ? num(l.budget) : Math.ceil(num(l.avg) / 100) * 100); // a round amount to start with
    const field = (l) => { const i = lines.indexOf(l); return `<div><label for="bg${i}">${esc(l.line === "in" ? "Goal" : isStore(l) && lines.length === 1 ? "Budget of the month" : l.label)}</label><input type="number" id="bg${i}" min="0" step="0.01" inputmode="decimal" value="${start(l) || ""}"><small class="bg-avg">Average PHP ${bpeso(l.avg)}</small></div>`; };
    const m = E.modal(`${esc(title)} · ${monthText(d.month)}`, groups.filter(([, l]) => l.length).map(([name, l]) => `${name ? `<h4 class="bg-g">${name}</h4>` : ""}<div class="formgrid ol-form">${l.map(field).join("")}</div>`).join("") + `<p class="bg-sum" aria-live="polite"></p>`,
      `<button type="button" class="btn" data-x>Cancel</button><button type="button" class="btn primary" id="bgSave">${ic("check")} Save</button>`);
    const val = (i) => $(`#bg${i}`, m.el).value.trim();
    const sums = () => { const out = lines.reduce((t, l, i) => t + (l.line === "in" ? 0 : num(val(i))), 0), g = lines.findIndex((l) => l.line === "in"), goal = g < 0 ? 0 : num(val(g));
      $(".bg-sum", m.el).innerHTML = lines.length < 2 ? "" : `Budget <b>${bphp(out)}</b>${goal ? ` · Left from the goal <b>${bphp(goal - out)}</b>` : ""}`; };
    m.el.oninput = sums; sums();
    $("[data-x]", m.el).onclick = m.close;
    $("#bgSave", m.el).onclick = async (e) => {
      const bad = lines.findIndex((l, i) => !$(`#bg${i}`, m.el).checkValidity() || !/^(\d{1,11}(\.\d{1,2})?)?$/.test(val(i)));
      if (bad >= 0) { $(`#bg${bad}`, m.el).focus(); return E.toast("Check this amount.", true); }
      const btn = e.currentTarget; btn.disabled = true;
      const { error } = await sb.rpc("budget_save", { p_month: `${d.month}-01`, p_lines: Object.fromEntries(lines.map((l, i) => [l.line, val(i) || "0"])) });
      if (error) { btn.disabled = false; return E.fail(error, "Could not save"); }
      m.close(); E.toast("Budget saved."); V.budget(d.month);
    };
  }

  // ---------- THE OFFICE LEDGER (3.99.829, SQL 340: office_expenses, office_expense_save, office_expense_cancel) ----------
  // Every expense of the office is written here once; the Budget and the Analysis count it by themselves. The same people as the
  // Budget page. Nothing is deleted: a wrong expense is corrected or cancelled and stays in the book. Billing payments and
  // cash vouchers are counted from their own pages, so they are only told here.
  // 3.99.846: every salary payment stands in the book by itself, for EMON HASAN only. It is read from Payroll each time and never
  // copied: a deleted payment is gone from here too, and the Budget and the Analysis keep counting it once, as Salaries.
  const SPENT_ON = { supplies: "Office Supplies", utilities: "Electricity and Water", internet: "Internet and Phone", rent: "Rent", transport: "Transport", food: "Food", repairs: "Repairs", permits: "Permits and Fees", equipment: "Equipment", other: "Other" };
  const PAID_BY = { cash: "Cash", bank: "Bank Transfer", gcash: "GCash", check: "Check", other: "Other" };
  // the salaries of a month, as lines of the ledger: the month of the PAYSLIP counts, also when it was paid later (a December payslip
  // paid in January stands in December, with its real pay date). The same rule as "Salaries" in the Budget (SQL 300, 342): no card
  // fees, and a payslip from before the salary payments (issued_at empty) was paid on its pay date
  async function salaryLines(from, to) {
    const who = "employees(first_name,middle_name,last_name)", span = (q, month) => q.gte(month, from).lt(month, to).lte("pay_date", E.isoToday()).order("pay_date").order("id");
    const [paid, old, back] = await Promise.all([
      E.allRows(() => span(sb.from("salary_payments").select(`id, payment_no, payslip_id, amount, pay_date, method, created_at, payslips!inner(payslip_no, pay_type, period_month), ${who}`), "payslips.period_month")),
      E.allRows(() => span(sb.from("payslips").select(`id, payslip_no, pay_type, period_month, net_pay, pay_date, created_at, ${who}`).is("issued_at", null), "period_month")),
      // SQL 366: a withdrawal that was less than written: the rest was not paid (the same as in the Budget)
      Promise.resolve(sb.from("salary_fixes").select(`id, of_no, slip_id, amount, made_at, ${who}`).eq("kind", "credit").eq("of_kind", "debit").gte("made_at", `${from}T00:00:00+08:00`).lt("made_at", `${to}T00:00:00+08:00`)).catch(() => ({}))]);
    if (paid.error || old.error) return { error: paid.error || old.error, rows: [] };
    const line = (x, slip, no, amount, slipId) => ({ salary: slipId, id: x.id, exp_no: no, exp_date: x.pay_date, category: slip.pay_type === "advance" ? "Salary Advance" : "Salary", paid_to: (E.fullName(x.employees || {}) || "Employee").toUpperCase(), amount: num(amount), created_at: x.created_at,
      note: slip.payslip_no && slip.payslip_no !== no ? `Salary ${slip.payslip_no}` : "" });
    const rows = [...(paid.data || []).filter((x) => !["ID CARD FEE", "CORRECTION"].includes(x.method)).map((x) => line(x, x.payslips || {}, x.payment_no, x.amount, x.payslip_id)), ...(old.data || []).map((x) => line(x, x, x.payslip_no, x.net_pay, x.id)),
      ...(back?.data || []).map((x) => ({ ...line({ ...x, pay_date: E.dayOf(x.made_at), created_at: x.made_at }, {}, x.of_no, -num(x.amount), x.slip_id), note: `Correction of ${x.of_no}` }))];
    // the signed receipt of each payment is kept with its payslip: "SP-... Signed Copy"
    const ids = [...new Set(rows.map((x) => x.salary))], files = [];
    for (let i = 0; i < ids.length; i += 100) files.push(...((await E.allRows(() => sb.from("attachments").select("id, owner_id, file_name").eq("owner_type", "payslip").eq("kind", "receipt").in("owner_id", ids.slice(i, i + 100)).order("id"))).data || []));
    for (const x of rows) x.signed = files.some((f) => f.owner_id === x.salary && String(f.file_name || "").startsWith(`${x.exp_no} `) && !/ Receipt$/.test(f.file_name));
    return { rows };
  }
  V.officeledger = async (month) => {
    const boss = !!E.S.mainDirector, write = (boss || !!E.S.budgetOpen) && E.canWrite("eooffice");
    if (!boss && !E.S.budgetOpen) { location.hash = "dashboard"; return; }
    E.shell("officeledger", "Office Ledger", `<div id="olBody">${busy()}</div>`);
    const now = E.isoToday().slice(0, 7), first = nextMonth(now, -11), m = /^\d{4}-\d\d$/.test(month || "") && month <= now && month >= first ? month : now;
    const here = E.stillHere();
    const [r, b, pay, fl, bills, conns] = await Promise.all([
      E.allRows(() => sb.from("office_expenses").select("*").gte("exp_date", `${m}-01`).lt("exp_date", `${nextMonth(m, 1)}-01`).order("exp_date").order("exp_no").order("id")),
      sb.rpc("budget_month", { p_month: `${m}-01` }), boss ? salaryLines(`${m}-01`, `${nextMonth(m, 1)}-01`) : { rows: [] },
      E.allRows(() => sb.from("attachments").select("*").eq("owner_type", "office_expense").gte("created_at", `${m}-01T00:00:00+08:00`).order("created_at").order("id")),
      // 3.99.882: the internet bills of the office (SQL 360), from any month; undefined = that update is not on the server yet
      sb.from("office_expenses").select("*").eq("category", "internet").eq("status", "saved").not("valid_days", "is", null).order("exp_date", { ascending: false }).order("created_at", { ascending: false }).limit(24).then((x) => (x.error ? undefined : x.data || []), () => undefined),
      E.net.conns(null)]); // 3.99.926: its connection (SQL 373); null = not on the server yet
    if (!here()) return;
    if (r.error) {
      const old = /PGRST20[25]|42P01|schema cache|does not exist/i.test(`${r.error.code} ${r.error.message}`);
      $("#olBody").innerHTML = `<div class="empty">${old ? "The Office Ledger is not ready: server update 340 is missing." : esc(E.whyText(r.error))}</div>`;
      return;
    }
    const book = r.data || [], live = book.filter((x) => x.status !== "cancelled"), kinds = {}, sums = (list) => list.reduce((t, x) => t + num(x.amount), 0);
    const spent = sums(live), salaries = sums(pay.rows), rows = [...book, ...pay.rows].sort((x, y) => (x.exp_date < y.exp_date ? -1 : x.exp_date > y.exp_date ? 1 : new Date(x.created_at) - new Date(y.created_at)));
    let run = 0; // the total of the month after each line
    for (const x of live) kinds[x.category] = (kinds[x.category] || 0) + num(x.amount);
    for (const x of rows) { if (x.status !== "cancelled") run += num(x.amount); x.run = run; }
    rows.reverse(); // the newest first
    const files = fl.data || [];
    const filesOf = (x) => files.filter((f) => f.owner_id === x.id);
    const lines = b.data?.lines || [], mine = lines.find((l) => l.line === "expenses");
    const area = budgetArea("expenses", "Office Expenses", [{ line: "expenses", budget: mine?.budget, spent }]);
    const also = lines.filter((l) => ["office", "suppliers"].includes(l.line) || (l.line === "salaries" && !!pay.error));
    const go = (x, dir) => `<a class="btn small icon" href="#officeledger/${x}" aria-label="${esc(monthText(x))}">${ic(dir)}</a>`;
    const inet = E.net.now(conns, bills), ns = inet.state;
    const byKind = Object.entries(kinds).sort((x, y) => y[1] - x[1]);
    $("#olBody").innerHTML = `
      <div class="bg-top"><div class="bg-month">${m > first ? go(nextMonth(m, -1), "back") : ""}<span><b>${esc(monthText(m))}</b><small>${E.many(live.length, "expense")}${pay.rows.length ? `, ${E.many(pay.rows.length, "salary payment")}` : ""}</small></span>${m < now ? go(nextMonth(m, 1), "next") : ""}</div>
        <div class="btnrow net-row">${inet.conn ? E.pill(ns.k === "unpaid" ? "pending" : ns.k, `${ns.say} · ${ns.text}`) : ""}${write && bills !== undefined ? `<button type="button" class="btn" id="olNet">${ic(ns.icon)} ${inet.conn ? "Internet" : "Add Connection"}</button>` : ""}${write ? `<button type="button" class="btn primary" id="olAdd">${ic("plus")} Add Expense</button>` : ""}</div></div>
      <section class="bg-card bg-all ${area.state}"><div><header><h3>Office Expenses</h3>${E.pill(...BUDGET_MARK[area.state])}</header>${budgetTop(area)}<footer><a class="btn small" href="#budget/${m}">${ic("wallet")} Open Budget</a></footer></div>
        <div class="bg-side">${byKind.length ? byKind.map(([k, v]) => `<p><span>${esc(SPENT_ON[k] || k)}</span><b>${bphp(v)}</b></p>`).join("") : "<p><span>No expense in this month yet.</span></p>"}
          ${pay.rows.length ? `<p><span>Salaries</span><b>${bphp(salaries)}</b></p><p class="ol-all"><span>All together</span><b>${bphp(spent + salaries)}</b></p>` : ""}</div></section>
      ${pay.error ? `<div class="banner warn">The salaries could not be loaded: ${esc(E.whyText(pay.error))}</div>` : ""}
      <h2 class="bg-h">${boss ? "Expenses and Salaries" : "Expenses"}</h2>
      <div id="olRows">${E.grid({ cols: [{ label: "Date", get: (x) => mdy(x.exp_date) }, { label: "No", get: (x) => x.exp_no }, { label: "Type", get: (x) => SPENT_ON[x.category] || x.category }, { label: "Paid To", wrap: true, html: (x) => `<b>${esc(x.paid_to)}</b>` },
        { label: "Note", wrap: true, get: (x) => [x.valid_days ? `${x.bill_no} · ${E.net.state(x).text}` : "", x.note].filter(Boolean).join(" · ") }, { label: "Receipt", html: (x) => ((x.salary ? x.signed : filesOf(x).length) ? E.pill("paid", "YES") : "") }, { label: "Status", html: (x) => (x.salary ? E.pill("paid", "PAID") : x.status === "cancelled" ? E.pill("overdue", "CANCELLED") : x.corrected_at ? E.recMark("fix") : "") },
        { label: "Amount", num: true, html: (x) => (x.status === "cancelled" ? `<s>${bpeso(x.amount)}</s>` : `<b>${bpeso(x.amount)}</b>`) }, { label: "Total", num: true, get: (x) => bpeso(x.run) }], rows, onRow: true, limit: 50, empty: write ? "No expense yet. Press Add Expense." : "No expense in this month." })}</div>
      ${boss ? "" : `<p class="ol-say">Salaries are counted by themselves. Do not write them here.</p>`}
      ${also.length ? `<h2 class="bg-h">Also in the Office Budget</h2><section class="bg-card"><p class="ol-say">Counted from their own pages. Do not write them here again.</p><div class="bg-list">${also.map((l) => `<p><span>${esc(l.label)}</span><b>${bphp(l.spent)}</b></p>`).join("")}</div></section>` : ""}`;
    if ($("#olAdd")) $("#olAdd").onclick = () => officeExpense(null, m, null, bills !== undefined);
    if ($("#olNet")) $("#olNet").onclick = () => {
      const last = inet.last, pay = (conn) => officeExpense(null, m, last ? { ...last, amount: E.eyeOpen() ? last.amount : "", conn } : { conn }, true), done = () => V.officeledger(m);
      if (!inet.conn) return conns ? E.net.connForm("Office", null, null, done) : pay();
      E.net.window("Office", null, inet, { rows: bills || [], pay: () => pay(conns ? inet.conn : null), receipt: (x) => officeNet(x, inet.conn), done, money: bphp });
    };
    E.bindGrid($("#olRows"), rows, (x) => (x.salary ? (location.hash = `payslip/${x.salary}`) : showExpense(x, filesOf(x), m, boss, write)));
    E.setRecords(`Expenses: ${live.length}`);
  };
  const officeNet = (x, conn) => E.net.receipt({ code: "OFFICE", name: "MANILA OFFICE", office: true }, x, conn);
  function showExpense(x, files, m, boss, write) {
    const off = x.status === "cancelled", own = x.created_by === E.meId() && E.isoDay(new Date(x.created_at)) === E.isoToday();
    const row = (k, v) => (v ? `<tr><td>${k}</td><td>${v}</td></tr>` : "");
    const w = E.modal(`Office Expense ${esc(x.exp_no)}`, `<table class="grid"><tbody>${row("Amount", `<b>${bphp(x.amount)}</b>`)}${row("Date", esc(mdy(x.exp_date)))}${row("Type", esc(SPENT_ON[x.category] || x.category))}${row("Paid To", esc(x.paid_to))}${row("Paid By", esc(PAID_BY[x.method] || x.method))}
        ${x.valid_days ? row("Service", esc(x.bill_name || "")) + row("Account No", esc(x.bill_no)) + row("Days Paid", `${x.valid_days} · ${E.net.state(x).text}`) : ""}${row("Reference No", esc(x.reference_no || ""))}${row("Note", esc(x.note || ""))}${row("Written By", `${esc(x.created_by_name || "")} · ${esc(E.dateTime(x.created_at))}`)}${x.corrected_at ? row("Corrected", esc(E.dateTime(x.corrected_at))) : ""}
        ${off ? row("Cancelled", `${esc(x.cancelled_by_name || "")} · ${esc(E.dateTime(x.cancelled_at))}<br>${esc(x.cancel_note || "")}`) : ""}</tbody></table><h4 class="bg-g">Receipt</h4>${E.filesHtml(files, "No receipt photo.")}`,
      `${x.valid_days && !off ? `<button type="button" class="btn" id="oxRec">${ic("print")} Receipt</button>` : ""}${boss && !off ? `<button type="button" class="btn danger" id="oxOff">Cancel Expense</button>` : ""}${write && !off && (boss || own) ? `<button type="button" class="btn" id="oxFix">${ic("edit")} Edit</button>` : ""}<button type="button" class="btn primary" data-x>Close</button>`, { wide: true });
    E.bindFiles(w.el);
    $("[data-x]", w.el).onclick = w.close;
    if ($("#oxFix", w.el)) $("#oxFix", w.el).onclick = () => { if (boss && !E.eyeOpen()) return E.toast("Press Show Amounts first.", true); w.close(); officeExpense(x, m, null, "valid_days" in x); };
    if ($("#oxRec", w.el)) $("#oxRec", w.el).onclick = () => { w.close(); officeNet(x); };
    if ($("#oxOff", w.el)) $("#oxOff", w.el).onclick = () => { w.close(); cancelExpense(x, m); };
  }
  function cancelExpense(x, m) {
    const w = E.modal(`Cancel ${esc(x.exp_no)}`, `<p>It stays in the ledger, marked CANCELLED, and is not counted any more.</p><label for="oxWhy">Why? *</label><input type="text" id="oxWhy" maxlength="300">`,
      `<button type="button" class="btn" data-x>Back</button><button type="button" class="btn danger" id="oxYes">Cancel Expense</button>`);
    $("[data-x]", w.el).onclick = w.close;
    $("#oxYes", w.el).onclick = async (e) => {
      const why = $("#oxWhy", w.el).value.trim(), btn = e.currentTarget;
      if (!why) { $("#oxWhy", w.el).focus(); return E.toast("Write why it is cancelled.", true); }
      btn.disabled = true;
      const { error } = await sb.rpc("office_expense_cancel", { p_id: x.id, p_note: why });
      if (error) { btn.disabled = false; return E.fail(error, "Could not cancel"); }
      w.close(); E.toast(`${x.exp_no} cancelled.`); V.officeledger(m);
    };
  }
  // pay (3.99.882): Pay Internet: the last internet bill, its number and company are filled in; net: SQL 360 is on the server
  function officeExpense(x, m, pay = null, net = false) {
    const v = (k) => esc(x?.[k] ?? (pay && ["amount", "paid_to"].includes(k) ? pay[k] : "") ?? ""), opts = (list, on) => Object.entries(list).map(([k, l]) => `<option value="${k}"${k === on ? " selected" : ""}>${esc(l)}</option>`).join("");
    const conn = pay?.conn; // 3.99.926: Pay Bill: the type and who is paid come from the connection
    const w = E.modal(x ? `Edit ${esc(x.exp_no)}` : pay ? "Office · Pay Internet Bill" : "Add Office Expense", `<div class="formgrid ol-form">
        <div><label for="oxDate">Date *</label><input id="oxDate" type="date" max="${E.isoToday()}" value="${x ? v("exp_date") : pay || m === E.isoToday().slice(0, 7) ? E.isoToday() : `${m}-01`}"></div>
        <div><label for="oxAmt">Amount *</label><input id="oxAmt" type="number" min="0.01" step="0.01" inputmode="decimal" value="${v("amount")}"></div>
        ${conn ? E.net.box(conn) : ""}<div${conn ? " hidden" : ""}><label for="oxKind">Type *</label><select id="oxKind">${x ? "" : `<option value="">Choose</option>`}${opts(SPENT_ON, pay ? "internet" : x?.category)}</select></div>
        <div${conn ? " hidden" : ""}><label for="oxWho">Paid To *</label><input type="text" id="oxWho" maxlength="120" value="${conn ? esc(conn.service) : v("paid_to")}"></div>
        <div><label for="oxHow">Paid By *</label><select id="oxHow">${opts(PAID_BY, x?.method || pay?.method || "cash")}</select></div>
        <div><label for="oxRef">Reference No</label><input type="text" id="oxRef" maxlength="80" value="${v("reference_no")}"></div>
        ${net ? `<div class="span2 formgrid ol-form" id="nbBox" hidden>${conn ? E.net.days(pay.valid_days) : E.net.fields(x || pay)}<div class="${conn ? "" : "span2 "}ol-prev">${ic("plug")} Connected Until <b id="nbExp"></b></div></div>` : ""}
        <div class="span2"><label for="oxNote">Note</label><input type="text" id="oxNote" maxlength="500" value="${v("note")}"></div>
        <div class="span2"><label for="oxPic">${x ? "Add Receipt Photo" : "Receipt Photo"}</label><input id="oxPic" type="file" accept="image/*,application/pdf" multiple></div>
      </div>`, `<button type="button" class="btn" data-x>Cancel</button><button type="button" class="btn primary" id="oxSave">${ic("check")} ${conn ? "Pay Bill" : "Save"}</button>`, { wide: true });
    const val = (id) => $(id, w.el).value.trim(), stop = (id, say) => { $(id, w.el).focus(); E.toast(say, true); };
    $("[data-x]", w.el).onclick = w.close;
    const kind = $("#oxKind", w.el), box = $("#nbBox", w.el);
    // an old internet expense without a number stays as it is until a number is written
    if (box) { const show = () => (box.hidden = kind.value !== "internet"); kind.addEventListener("change", show); show(); E.net.exp(w.el, "#oxDate"); }
    $("#oxSave", w.el).onclick = async (e) => {
      const btn = e.currentTarget, data = { date: val("#oxDate"), amount: val("#oxAmt"), category: val("#oxKind"), paid_to: val("#oxWho"), method: val("#oxHow"), reference_no: val("#oxRef"), note: val("#oxNote") };
      if (!data.date) return stop("#oxDate", "Choose the date.");
      if (!/^\d{1,11}(\.\d{1,2})?$/.test(data.amount) || !(num(data.amount) > 0)) return stop("#oxAmt", "Check the amount.");
      if (!data.category) return stop("#oxKind", "Choose the type.");
      if (!data.paid_to) return stop("#oxWho", "Enter who was paid.");
      if (box && !box.hidden) {
        if (x?.category === "internet" && !x.bill_no && !conn && !val("#nbNo")) data.bill_no = "";
        else { const bill = E.net.read(w.el, conn); if (!bill) return; Object.assign(data, bill); }
      }
      btn.disabled = true;
      // a salary is in the book already; only EMON HASAN sees salaries, so only he is asked
      if (!x && E.S.mainDirector) {
        const at = new Date(`${data.date}T12:00:00`), near = (by) => { const d = new Date(at); d.setDate(d.getDate() + by); return E.isoDay(d); };
        const { data: same } = await sb.from("salary_payments").select("payment_no, pay_date").eq("amount", data.amount).gte("pay_date", near(-3)).lte("pay_date", near(3)).limit(3);
        if (same?.length && !(await E.confirmBox(`A salary of the same amount is in the ledger already: <b>${esc(same.map((s) => `${s.payment_no} of ${mdy(s.pay_date)}`).join(", "))}</b>. Is this another expense?`, { title: "Written Twice?", ok: "Yes, Save It" }))) { btn.disabled = false; return; }
      }
      const save = (sure) => sb.rpc("office_expense_save", { p_id: x?.id || null, p_data: sure ? { ...data, sure: true } : data });
      let { data: r, error } = await save(false);
      if (!error && r?.twice) {
        if (!(await E.confirmBox(`The same amount is written already: <b>${esc(r.twice)}</b>. Is this another expense?`, { title: "Written Twice?", ok: "Yes, Save It" }))) { btn.disabled = false; return; }
        ({ data: r, error } = await save(true));
      }
      if (error || !r?.id) { btn.disabled = false; return E.fail(error || { message: "" }, /PGRST202|schema cache/.test(`${error?.code} ${error?.message}`) ? "Server update 340 is missing" : "Could not save"); }
      const pics = Array.from($("#oxPic", w.el).files || []), failed = pics.length ? await E.uploadRecords("office_expense", r.id, "receipt", pics) : 0;
      w.close(); E.toast(failed ? `Saved; ${E.many(failed, "photo")} could not be uploaded.` : `${r.no} saved.`, !!failed);
      const to = data.date.slice(0, 7);
      if (to === m) V.officeledger(m); else location.hash = `officeledger/${to}`;
      if (conn) { const { data: paid } = await sb.from("office_expenses").select("*").eq("id", r.id).maybeSingle(); if (paid) officeNet(paid, conn); }
    };
  }

  // ---------- REACH CUSTOMERS (3.99.781, SQL 326: reach_list, reach_save), for the Customers menu ----------
  // Who to contact today, with a message ready to paste on Facebook. The employee sends it; then the answer is saved here
  // and the customer leaves the list for some time.
  const REACH = {
    problem: ["Has a problem", "Solve it first, then ask if everything is fine", "You told us about a problem with your order. Is everything fine now?", ["no_answer", "solved", "problem"]],
    bought: ["Are they happy?", "Bought 3 to 14 days ago", "Thank you for your order. Are you happy with the items? If something is wrong, please tell us and we will help you.", ["no_answer", "happy", "problem"]],
    stopped: ["Stopped buying", "No order for 45 days or more", "We have not seen an order from you for some time. Would you like to see pictures of the items we have now?", ["no_answer", "will_buy", "not_interested", "problem"]],
    never: ["Never bought", "Has an account, but no order yet", "Thank you for opening an account with us. Would you like to see pictures of the items we have now?", ["no_answer", "will_buy", "not_interested", "problem"]] };
  const ANSWER = { no_answer: "No Answer", happy: "Happy", will_buy: "Will Buy", not_interested: "Not Interested", problem: "Has a Problem", solved: "Solved" };
  const reachText = (r) => `Good day, ${String(r.first || "").trim().toLowerCase().replace(/(^|[\s-])\p{L}/gu, (x) => x.toUpperCase())}! This is EMON OVERRUNS. ${REACH[r.kind][2]}`;
  V.reach = async () => {
    if (!E.canWrite("customers")) { location.hash = "customers"; return; }
    E.shell("reach", "Reach Customers", `<div id="rcBody">${busy()}</div>`);
    const here = E.stillHere();
    const { data: d, error } = await sb.rpc("reach_list");
    if (!here()) return;
    if (error || !d) {
      const old = !error || /PGRST202|schema cache|does not exist/i.test(`${error.code} ${error.message}`);
      $("#rcBody").innerHTML = `<div class="empty">${old ? "This page is not ready: server update 326 is missing." : esc(E.whyText(error))}</div>`;
      return;
    }
    const list = d.list || [], kpi = (k, v, s) => `<div class="an-kpi"><small>${k}</small><b>${v}</b><span class="an-ch">${s}</span></div>`;
    const why = (r) => [r.kind === "problem" ? esc(r.note || "") : r.last ? `Last order ${esc(mdy(r.last))} · ${r.days} days ago` : "No order yet",
      r.at && r.kind !== "problem" ? `Last contact ${esc(mdy(r.at))}: ${ANSWER[r.answer]}` : ""].filter(Boolean).join("<br>");
    $("#rcBody").innerHTML = `
      <div class="an-kpis">${kpi("To contact", list.length, "customers today")}${kpi("Contacted", num(d.reached), "this month")}${kpi("Bought", num(d.bought), "after we contacted them this month")}
        ${kpi("Happy", num(d.asked) ? `${num(d.happy)} of ${num(d.asked)}` : "–", "customers who answered in 90 days")}</div>
      ${Object.entries(REACH).map(([k, [label, sub]]) => {
        const rows = list.filter((r) => r.kind === k);
        return !rows.length ? "" : box(`${label} <span class="an-n">${rows.length}</span>`, sub, rows.map((r, i) => `<button type="button" class="an-row rc-row" data-id="${esc(r.id)}"${i >= 8 ? " hidden" : ""}>
          <span><b>${esc(r.name)}</b><small>${why(r)}</small></span><span class="an-r">${r.late ? `<small class="rc-late">Overdue invoice</small>` : ""}<small>${E.fbUrl(r.fb) ? "Facebook" : r.phone ? "Phone only" : "No contact saved"}</small></span></button>`).join("")
          + (rows.length > 8 ? `<button type="button" class="btn small an-more">Show All ${rows.length}</button>` : ""), "an-follow rc-box");
      }).join("") || `<div class="empty">Nobody to contact today.</div>`}`;
    $$(".rc-box .an-more").forEach((b) => (b.onclick = () => { $$(".rc-row", b.parentElement).forEach((x) => (x.hidden = false)); b.remove(); }));
    $$(".rc-row").forEach((b) => (b.onclick = () => reachOne(list.find((r) => r.id === b.dataset.id))));
    E.setRecords(`To contact: ${list.length}`);
  };
  function reachOne(r) {
    const fb = E.fbUrl(r.fb), tel = String(r.phone || "").replace(/[^\d+]/g, "");
    const m = E.modal(r.name, `<label class="rc-l" for="rcText">Message</label><textarea id="rcText" rows="5" maxlength="1000">${esc(reachText(r))}</textarea>
      <div class="btnrow">${fb ? `<a class="btn primary" id="rcOpen" href="${esc(fb)}" target="_blank" rel="noopener noreferrer">${ic("copy")} Copy and Open Facebook</a>` : `<button type="button" class="btn primary" id="rcOpen">${ic("copy")} Copy Message</button>`}
        ${tel ? `<a class="btn" href="tel:${esc(tel)}">${ic("call")} Call</a>` : ""}<a class="btn" href="#customer/${esc(r.id)}" id="rcProfile">${ic("user")} Profile</a></div>
      ${fb ? "" : `<p class="muted">No Facebook link is saved for this customer${r.fb_name ? `. Facebook name: <b>${esc(r.fb_name)}</b>` : ""}.</p>`}
      <fieldset class="opt"><legend>The customer's answer</legend><div class="checks rc-ans">${REACH[r.kind][3].map((a) => `<label><input type="radio" name="rcA" value="${a}"> ${a === "problem" && r.kind === "problem" ? "Still a Problem" : ANSWER[a]}</label>`).join("")}</div>
        <input type="text" id="rcNote" maxlength="300" aria-label="Note" placeholder="Note"></fieldset>`,
      `<button type="button" class="btn" data-x>Close</button><button type="button" class="btn primary" id="rcSave">${ic("check")} Save Answer</button>`);
    const picked = () => $("input[name=rcA]:checked", m.el)?.value;
    $("#rcOpen", m.el).onclick = () => { // the link opens by itself; the copy must start in the same tap
      const t = $("#rcText", m.el), no = () => { t.select(); E.toast("Select the message and copy it.", true); };
      if (!navigator.clipboard) return no();
      navigator.clipboard.writeText(t.value).then(() => E.toast("Message copied. Paste it to the customer."), no);
    };
    $("#rcProfile", m.el).onclick = () => m.close();
    $(".rc-ans", m.el).onchange = () => { $("#rcNote", m.el).placeholder = picked() === "problem" ? "What is the problem? *" : "Note"; };
    $("[data-x]", m.el).onclick = m.close;
    $("#rcSave", m.el).onclick = async (e) => {
      const a = picked(), note = $("#rcNote", m.el).value.trim();
      if (!a) return E.toast("Choose the answer.", true);
      if (a === "problem" && !note) { $("#rcNote", m.el).focus(); return E.toast("Write what the problem is.", true); }
      const btn = e.currentTarget; btn.disabled = true;
      const { error } = await sb.rpc("reach_save", { p_customer: r.id, p_answer: a, p_note: note || null });
      if (error) { btn.disabled = false; return E.fail(error, "Could not save"); }
      m.close(); E.toast("Answer saved."); V.reach();
    };
  }

  // ---------- INVENTORY (3.99.901, SQL 362: inventory_sales, inventory_sold), EMON HASAN only ----------
  // EMON HASAN, 2027-01-01: the goal of this page is SALES. First what was sold, then each product (how many of its boxes are sold)
  // and every sold box with SOLD FINISHED. No low stock, no days left: of the stock only what can still be sold is told
  E.soldPill = () => `<span class="pill bx-sold iv-done">SOLD FINISHED <i>${ic("check")}</i></span>`;
  V.stock = async () => {
    if (!E.S.mainDirector) { location.hash = "dashboard"; return; }
    E.shell("stock", "Inventory", `<div id="stBody">${busy()}</div>`);
    const here = E.stillHere();
    const [{ data: d, error }, first] = await Promise.all([sb.rpc("inventory_sales"), sb.rpc("inventory_sold", { p_find: "", p_from: 0 })]);
    if (!here()) return;
    if (error || !d) {
      const old = !error || /PGRST202|schema cache|does not exist/i.test(`${error.code} ${error.message}`);
      $("#stBody").innerHTML = `<div class="empty">${old ? "The Inventory page is not ready: server update 362 is missing." : esc(E.whyText(error))}</div>`;
      return;
    }
    const s = d.sold || {}, l = d.left || {}, all = d.products || [], done = (p) => num(p.sold) > 0 && !num(p.boxes_left);
    const boxes = (n) => `${qtyText(n)} box${num(n) === 1 ? "" : "es"}`, sales = (n) => `${qtyText(n)} sale${num(n) === 1 ? "" : "s"}`;
    const kpi = (k, x, more = "") => `<div class="an-kpi"><small>${k}</small><b>${php(x?.amount)}</b><span class="an-ch">${boxes(x?.boxes)} · ${qtyText(x?.pcs)} pcs</span>${more}</div>`;
    const left = (icon, label, n, href) => `<a href="#${href}">${ic(icon)}<span>${label}</span><b>${boxes(n)}</b></a>`;
    const note = [num(s.all?.no_price) ? `${sales(s.all.no_price)} without a price` : "", num(d.no_day) ? `${boxes(d.no_day)} without a date` : ""].filter(Boolean).join(" · ");
    $("#stBody").innerHTML = `
      <div class="an-kpis iv-top">${kpi("Sold this month", s.month, change(s.month?.amount, s.before?.amount))}${kpi("Sold today", s.today)}${kpi("Sold this year", s.year)}</div>
      <nav class="iv-left" aria-label="Boxes still to sell">${left("warehouse", "Ready to sell", l.ready, "boxsheet")}${left("receipt", "On order", l.order, "custorders")}${left("t_local_shipping", "Coming", l.coming, "boxsheet")}</nav>
      ${box("Sales by month", "", bars([...(d.months || [])].reverse().map((m) => ({ l: monthText(`${m.m}-01`), v: num(m.amount), t: `${php(m.amount)}<small>${boxes(m.boxes)}</small>` }))), "iv-months")}
      ${box("Products", "", `<div class="tabs" id="stTabs">${[["", "All", all.length], ["sell", "To Sell", all.filter((p) => num(p.boxes_left)).length], ["done", "Sold Finished", all.filter(done).length]]
        .map(([k, t, n]) => `<button type="button" data-k="${k}"${k ? "" : ` class="on"`}>${t} (${n})</button>`).join("")}</div><div id="stRes"></div>`)}
      ${box("Sold boxes", note, `<label class="emd-q">${ic("search")}<input type="search" id="ivQ" placeholder="Serial no, product, customer, invoice" aria-label="Search sold boxes" autocomplete="off"></label><p class="muted" id="ivN" role="status"></p><div id="ivRes"></div><div class="btnrow" id="ivMore"></div>`)}
      <p class="iv-foot"><a href="#manufacturing">${ic("factory")} Manufacturing</a></p>`;
    // the bar: how many of all the boxes of the product are sold
    const part = (p) => { const n = num(p.sold) + num(p.boxes_left); return `<span class="iv-part"><span>${qtyText(p.sold)} of ${boxes(n)}</span><i><u style="width:${n ? Math.floor((num(p.sold) / n) * 100) : 0}%"></u></i></span>`; };
    const show = (k) => {
      const rows = k === "sell" ? all.filter((p) => num(p.boxes_left)) : k ? all.filter(done) : all;
      $("#stRes").innerHTML = E.grid({ cols: [{ label: "Product", wrap: true, html: (p) => `<b>${esc(p.product)}</b>` }, { label: "Boxes Sold", html: (p) => (done(p) ? E.soldPill() : part(p)) },
        { label: "Sold (Pcs)", num: true, get: (p) => qtyText(p.pcs) }, { label: "This Month", num: true, get: (p) => peso(p.month_amount) }, { label: "All Sales", num: true, get: (p) => peso(p.amount) },
        { label: "Last Sold", phone: false, get: (p) => (p.last ? mdy(p.last) : "") }, { label: "Ready (Boxes)", num: true, get: (p) => qtyText(p.ready) }],
        rows, empty: k ? "No product here." : "No product in the Box Sheet yet." });
      E.setRecords(`Products: ${rows.length}`);
    };
    $$("#stTabs button").forEach((t) => (t.onclick = () => { $$("#stTabs button").forEach((x) => x.classList.toggle("on", x === t)); show(t.dataset.k); }));
    show("");
    // the sold boxes: 20 at a time, the newest first
    const fresh = E.loadGuard();
    let q = "", rows = [], t;
    const list = ({ data, error: bad }, more) => {
      if (bad) { $("#ivMore").innerHTML = ""; $("#ivN").textContent = ""; $("#ivRes").innerHTML = `<div class="empty">${esc(E.whyText(bad))}</div>`; return; }
      rows = [...(more ? rows : []), ...(data?.rows || [])];
      $("#ivN").textContent = `${sales(data?.n)}${q ? " found" : ""}`;
      $("#ivRes").innerHTML = E.grid({ cols: [{ label: "Box", html: (r) => `<b class="mono">${esc(r.serial_no)}</b>` }, { label: "Status", html: (r) => (r.finished ? E.soldPill() : `<span class="pill bx-open">${ic("box")} PART SOLD</span>`) },
        { label: "Date", get: (r) => (r.day ? mdy(r.day) : "—") }, { label: "Product", wrap: true, get: (r) => r.product }, { label: "Customer", wrap: true, get: (r) => r.customer || "—" }, { label: "Pcs", num: true, get: (r) => qtyText(r.pcs) },
        { label: "Invoice", html: (r) => { const to = r.invoice_id ? `invoice/${r.invoice_id}` : r.order_id ? `custorder/${r.order_id}` : "", no = r.invoice_no || (r.order_id ? "Order" : ""); return to ? `<a href="#${esc(to)}">${esc(no)}</a>` : esc(no || "—"); } },
        { label: "Amount", num: true, get: (r) => (r.amount == null ? "—" : peso(r.amount)) }], rows, limit: 0, empty: q ? "No sold box matches." : "No box is sold yet." });
      $("#ivMore").innerHTML = rows.length < num(data?.n) ? `<button type="button" class="btn small">Show More</button>` : "";
      const b = $("#ivMore button"); if (b) b.onclick = () => { b.disabled = true; load(true); };
    };
    const load = async (more) => { const ok = fresh(), got = await sb.rpc("inventory_sold", { p_find: q, p_from: more ? rows.length : 0 }); if (ok() && here() && $("#ivRes")) list(got, more); };
    list(first);
    $("#ivQ").oninput = (e) => { clearTimeout(t); t = setTimeout(() => { const v = e.target.value.trim(); if (v === q || !here()) return; q = v; load(); }, 250); };
  };

  // ---------- CREDIT NOTES (3.99.864, no SQL): every approved credit memo and return of a customer, printed as a CREDIT NOTE ----------
  // Nothing is saved here: the record stays the credit memo (#creditmemo). A replacement gives no money back, so it has no credit note;
  // a memo that waits for approval or was rejected cannot be printed as one.
  const isCredit = (m) => E.memo.memoApproved(m) && m.requested_action !== "replacement" && num(m.request_amount) > 0;
  const creditDay = (m) => (m.approved_at ? E.isoDay(new Date(m.approved_at)) : m.memo_date); // the day it counts, as on the statement
  const creditKind = (m) => (m.is_return ? E.memo.RET_KIND[m.return_kind] || "Return of Items" : { credit: "Credit", discount: "Discount", refund: "Refund" }[m.requested_action] || "Credit");
  const readCredits = () => E.allRows(() => sb.from("credit_memos").select("*, customers(first_name,middle_name,last_name,account_no)").order("created_at", { ascending: false }).order("id"));
  const creditSum = (list) => list.reduce((t, m) => t + num(m.request_amount), 0);

  // the card on the Analysis page; without the records the page stays as it is
  async function creditCard(el, here) {
    const { data, error } = await readCredits().catch((e) => ({ error: e }));
    if (error || !here() || !el) return;
    const month = E.isoToday().slice(0, 7), now = (data || []).filter((m) => isCredit(m) && creditDay(m).startsWith(month));
    el.innerHTML = `<a class="cn-card" href="#creditnotes"><span class="an-ic">${ic("receipt")}</span><span><b>Credit Notes</b><small>${now.length ? `${now.length} this month · ${php(creditSum(now))}` : "None this month"}</small></span>${ic("next")}</a>`;
  }

  V.creditnotes = async () => {
    if (!E.S.mainDirector) { location.hash = "dashboard"; return; }
    E.shell("creditnotes", "Credit Notes", `<div id="cnBody">${busy()}</div>`);
    const here = E.stillHere(), { data, error } = await readCredits();
    if (!here()) return;
    if (error) { $("#cnBody").innerHTML = `<div class="empty">${esc(E.whyText(error))}</div>`; return; }
    const rows = (data || []).filter(isCredit).sort((a, b) => creditDay(b).localeCompare(creditDay(a))), wait = (data || []).filter((m) => m.status === "pending");
    const today = E.isoToday(), part = (from) => rows.filter((m) => creditDay(m).startsWith(from));
    const kpi = (k, list) => `<div class="an-kpi"><small>${k}</small><b>${php(creditSum(list))}</b><span class="an-ch">${E.many(list.length, "credit note")}</span></div>`;
    $("#cnBody").innerHTML = `<div class="an-kpis">${kpi("This month", part(today.slice(0, 7)))}${kpi("This year", part(today.slice(0, 4)))}</div>
      ${wait.length ? `<a class="cn-wait" href="#creditmemos">${ic("clock")} ${E.many(wait.length, "credit memo")} waiting for your approval</a>` : ""}
      <div id="cnList">${E.grid({ cols: [{ label: "Date", get: (m) => mdy(creditDay(m)) }, { label: "Credit Note No", html: (m) => `<b>${esc(m.memo_no)}</b>` },
        { label: "Customer", wrap: true, get: (m) => E.fullName(m.customers) }, { label: "Type", get: creditKind }, { label: "Amount", num: true, get: (m) => peso(m.request_amount) },
        { label: "", html: (m) => `<span class="cn-btns">${[["view", "eye", "View"], ["print", "print", "Print"], ["pdf", "download", "Download"]].map(([how, icon, word]) => `<button type="button" class="btn small${how === "print" ? "" : " icon"}" data-cn="${esc(m.id)}" data-paper="${how}" title="${word}" aria-label="${word} credit note ${esc(m.memo_no)}">${ic(icon)}${how === "print" ? " Print" : ""}</button>`).join("")}</span>` }],
        rows, onRow: true, empty: "No approved credit memo or return yet." })}</div>`;
    E.bindGrid($("#cnList"), rows, (m) => (location.hash = `creditmemo/${m.id}`));
    $$("[data-cn]", $("#cnList")).forEach((b) => (b.onclick = async () => { b.disabled = true; try { await printCredit(b.dataset.cn); } finally { b.disabled = false; } }));
    E.setRecords(`Credit notes: ${rows.length}`);
  };

  // read again at the moment of printing, with everything on the customer's account. The list must end at the balance the
  // database has: when it does not (a record was saved in between), nothing is printed
  async function printCredit(id) {
    const bad = (e) => E.fail(e, "Could not open the credit note");
    const { data: m, error } = await sb.from("credit_memos").select("*, customers(*)").eq("id", id).maybeSingle();
    if (error || !m) return bad(error || new Error("This record was deleted."));
    if (!isCredit(m)) return E.toast("This credit memo is not approved any more.", true);
    const of = (t, cols = "*") => E.allRows(() => sb.from(t).select(cols).eq("customer_id", m.customer_id).order("created_at").order("id"));
    const [invs, pays, memos, orders, bal] = await Promise.all([of("invoice_balances"), of("payments_received", "*, payment_links(invoice_id, amount, removed_at)"), of("credit_memos"), of("order_letters"),
      sb.from("customer_balances").select("balance_due").eq("customer_id", m.customer_id).maybeSingle()]);
    const err = [invs, pays, memos, orders, bal].find((r) => r.error)?.error; if (err) return bad(err);
    const acc = creditAccount(m, invs.data || [], pays.data || [], memos.data || [], orders.data || []);
    if (!bal.data || Math.abs(num(bal.data.balance_due) - acc.balance) > 0.009 || Math.abs(acc.shown - acc.balance) > 0.009) return bad(new Error("The list does not match the balance of this customer. Try again."));
    await E.loadSignatures().catch(() => {});
    E.openPreview(`Credit Note ${m.memo_no}`, creditPages(m, acc), { customerId: m.customer_id, recId: m.id, trx: m.id, date: creditDay(m) });
  }

  // Only what is still to pay (Emon 2026-12-31): each open invoice with the payments and credits that went to it; a fully paid invoice
  // is left out. What went to which invoice is the database's own rule (invoice_balances): first what was linked to the invoice, then
  // the money without an invoice pays the oldest first. So one invoice at most is paid in part by that money, with its newest part.
  function creditAccount(m, invs, pays, memos, orders) {
    const c = m.customers || {}, day = (iso) => (iso ? E.isoDay(new Date(iso)) : ""), cts = (v) => Math.round(num(v) * 100), byId = new Map(invs.map((i) => [i.id, i]));
    // an old record without its day of approval still counts in the balance: it takes the day it was made
    const lines = E.txnsOf(invs, pays, memos.map((x) => ({ ...x, approved_at: x.approved_at || `${x.memo_date}T00:00:00` })), orders.map((o) => ({ ...o, applied_at: o.applied_at || o.created_at })), { ...c, application_date: c.application_date || day(c.created_at) });
    const balance = lines.reduce((t, x) => t + cts(x.debit) - cts(x.credit), 0);
    const count = (b, p) => [num(b) && E.many(num(b), "box"), num(p) && `${qtyText(p)} pcs`].filter(Boolean).join(" · ");
    const goods = (x) => (x.is_return ? E.memo.retLines(x) : [{ pcs: x.qty }]).reduce((t, l) => t + num(l.pcs), 0);
    const kind = (x) => (x.memo?.is_return ? "RETURN" : x.desc);
    const minus = (x, used) => ({ date: x.date, ref: x.ref, desc: kind(x), plus: 0, minus: used, me: !!x.memo && x.memo.id === m.id,
      more: [x.memo && count(0, goods(x.memo)), used < cts(x.credit) && `part of ${peso(x.credit)}`].filter(Boolean).join(" · ") });
    // what went to each invoice by its link, and the money that has no invoice (oldest first)
    const linked = new Map(invs.map((i) => [i.id, []])), free = [];
    lines.filter((x) => x.credit).forEach((x) => {
      const to = x.pay ? (x.pay.payment_links || []).filter((l) => !l.removed_at && linked.has(l.invoice_id)) : x.memo && linked.has(x.memo.invoice_id) ? [{ invoice_id: x.memo.invoice_id, amount: x.credit }] : [];
      to.forEach((l) => linked.get(l.invoice_id).push({ x, used: cts(l.amount) }));
      const left = cts(x.credit) - to.reduce((t, l) => t + cts(l.amount), 0);
      if (left > 0) free.push({ x, left });
    });
    // more than an invoice needed: the rest is money without an invoice too
    invs.forEach((i) => { const l = linked.get(i.id), over = l.reduce((t, y) => t + y.used, 0) - cts(i.total_amount); if (over > 0) free.push({ x: { ...l.at(-1).x, credit: over / 100, memo: null, desc: "PAYMENT RECEIVED" }, left: over }); });
    free.sort((a, b) => a.x.date.localeCompare(b.x.date));
    const newest = (need) => { // the newest part of that money
      const out = [];
      while (need > 0 && free.length) { const f = free.at(-1), used = Math.min(need, f.left); out.unshift(minus(f.x, used)); need -= used; f.left -= used; if (!f.left) free.pop(); }
      if (need > 0) out.push({ date: "", ref: "", desc: "OTHER PAYMENTS", plus: 0, minus: need, more: "" });
      return out;
    };
    const groups = [], open = invs.filter((i) => cts(i.balance) > 0);
    // the opening balance and the charges that are not paid yet: the newest ones
    let rest = Math.max(0, balance) - open.reduce((t, i) => t + cts(i.balance), 0);
    lines.filter((x) => x.debit && !x.inv).reverse().forEach((x) => {
      if (rest <= 0) return;
      const all = cts(x.debit), left = Math.min(rest, all); rest -= left;
      groups.push({ date: x.date, left, rows: [{ date: x.date, ref: x.ref, desc: x.desc, plus: all, minus: 0, more: "" }, ...newest(all - left)] });
    });
    open.forEach((i) => {
      const x = lines.find((l) => l.inv?.id === i.id), all = cts(i.total_amount), left = cts(i.balance), own = linked.get(i.id).map((l) => minus(l.x, l.used));
      groups.push({ date: x.date, left, rows: [{ date: x.date, ref: x.ref, desc: x.desc, plus: all, minus: 0, more: count(i.total_boxes, i.total_pcs) }, ...[...own, ...newest(all - left - own.reduce((t, l) => t + l.minus, 0))].sort((a, b) => a.date.localeCompare(b.date))] });
    });
    groups.sort((a, b) => a.date.localeCompare(b.date));
    if (balance < 0) groups.push({ left: balance, rows: [{ date: "", ref: "", desc: "OVERPAID", plus: 0, minus: -balance, more: "" }] });
    // this credit note went to an invoice that is paid, or was given back: it still stands on its own paper, without an amount to count
    let aside = null;
    if (!groups.some((g) => g.rows.some((r) => r.me))) {
      const off = E.memo.offBalance(m), no = byId.get(m.invoice_id)?.invoice_no;
      aside = { date: creditDay(m), ref: m.memo_no, desc: m.is_return ? "RETURN" : !off ? "REFUND" : m.requested_action === "discount" ? "DISCOUNT" : "CREDIT MEMO", me: true,
        more: `${peso(m.request_amount)} ${off ? `already used${no ? ` for ${no}` : ""}` : `given back${m.settle_by ? ` by ${E.memo.SETTLE[m.settle_by].toLowerCase()}` : ""}`}` };
    }
    return { groups, aside, balance: balance / 100, shown: groups.reduce((t, g) => g.rows.reduce((n, r) => n + r.plus - r.minus, t), 0) / 100 };
  }

  // the paper: the customer, what is still to pay with everything taken off it, the total. This credit note is the marked line
  function creditPages(m, a) {
    const { box: pbox, cell } = E, name = E.fullName(m.customers), no = m.customers?.account_no, all = a.groups.flatMap((g) => g.rows), pay = (c) => peso(c / 100);
    const signed = (v) => `${v < 0 ? "− " : ""}${peso(Math.abs(v))}`, sum = (k) => all.reduce((t, x) => t + x[k], 0);
    const word = { INVOICE: "INVOICES", "PAYMENT RECEIVED": "PAYMENTS", RETURN: "RETURNS", DISCOUNT: "DISCOUNTS", "CREDIT MEMO": "CREDIT MEMOS", "ADDITIONAL CHARGE": "ADDITIONAL CHARGES", "SETTLEMENT ADJUSTMENT": "SETTLEMENT ADJUSTMENTS" };
    const kinds = new Map();
    all.forEach((x) => { const k = kinds.get(x.desc) || { n: 0, sum: 0 }; k.n++; k.sum += x.plus - x.minus; kinds.set(x.desc, k); });
    const line = (x, cls, left) => `<tr class="${cls}${x.me ? " cn-me" : ""}"><td class="nw">${x.date ? esc(mdy(x.date)) : ""}</td><td class="nw">${esc(x.ref || "")}</td><td><b>${esc(x.desc)}</b>${x.me ? ` <b class="cn-tag">THIS CREDIT NOTE</b>` : ""}${x.more ? `<small>${esc(x.more.toUpperCase())}</small>` : ""}</td><td class="num">${x.plus ? pay(x.plus) : ""}</td><td class="num">${x.minus ? `− ${pay(x.minus)}` : ""}</td><td class="num">${left == null ? "" : `<b>${signed(left / 100)}</b>`}</td></tr>`;
    return [`${E.printHead("CREDIT NOTE", `<img src="${E.pdf417DataUrl("EMONCM|" + m.memo_no)}" alt="" class="ph-bar"><div class="mono">${esc(m.memo_no)}</div>`)}
      <div class="iv-doc cn-doc">
      ${pbox("Customer", `<div class="iv-row cn-who">${cell("Name", name)}${cell("Account No", no)}</div>`)}
      ${pbox(a.balance > 0 ? "Still to Pay" : "Balance", `<table class="ptl cn-led pg-flow"><thead><tr><th>Date</th><th>Number</th><th>What</th><th class="num">Amount</th><th class="num">Taken Off</th><th class="num">Balance</th></tr></thead><tbody>
        ${a.groups.map((g) => g.rows.map((x, i) => line(x, i ? "cn-off" : "", i === g.rows.length - 1 ? g.left : null)).join("")).join("")}${a.aside ? line(a.aside, "", null) : ""}
        <tr class="ptl-tot"><td>TOTAL</td><td></td><td></td><td class="num">${sum("plus") ? pay(sum("plus")) : ""}</td><td class="num">${sum("minus") ? `− ${pay(sum("minus"))}` : ""}</td><td class="num">${signed(a.balance)}</td></tr></tbody></table>`)}
      <div class="iv-last">${pbox("Total", `<div class="iv-sum">${[...kinds].filter(([k]) => k !== "OVERPAID").map(([k, v]) => `<div><span>${esc(word[k] || k)}${v.n > 1 ? ` (${v.n})` : ""}</span><b>${signed(v.sum / 100)}</b></div>`).join("")}
        <div class="bal"><span>${a.balance < 0 ? "Overpaid" : "Balance"}<small>${esc(mdy(E.isoToday()))} · ${esc(E.words(Math.abs(a.balance)))}</small></span><b>PHP ${peso(Math.abs(a.balance))}</b></div></div>`)}
      <div class="inv-sealsig sys-end">${E.sysRecord([["Note No", m.memo_no], ["Customer", name], ["Account No", no]], m.id)}<div class="sys-code"></div>${E.invDirector()}</div></div></div>
      <template class="pg-cont">${E.printHead("CREDIT NOTE", "")}</template>`];
  }
  E._docs = { ...(E._docs || {}), creditPages, creditAccount }; // for the print checks
})();
