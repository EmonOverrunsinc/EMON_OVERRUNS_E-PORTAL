/* EMON OVERRUNS - 3.99.116: OUTLETS (the shops: SHOP-1, SHOP-2 …)
   Outlets (menu) lists the shops with today's sales, this month's net sales and the balance; the totals of all shops are
   on top (and on the Dashboard). A shop's profile: address, opening / closing hours, monthly rental and its due day, the
   employees assigned to it, its own customer account (orders, invoices and payments like a customer; every payment of
   that account is taken off the shop's cash out), the DAILY SALES with the cash breakdown (cash, GCash, Maya, bank, card,
   other) and a photo of the sales report, the EXPENSES (rental, supplier, bills, salary, other) and the BALANCE:
   net sales − expenses − payments, for the month and in all. The monthly statement (SOA) prints as a ledger.
   109_outlets.sql must be run first. */
(() => {
  const E = window.EO;
  const V = (window.EO_VIEWS = window.EO_VIEWS || {});
  const { sb, S, esc, $, $$, isAdmin, toast, fail, ic, busy, peso, num, mdy } = E;

  const PAY = [["cash", "Cash"], ["gcash", "GCash"]];
  const nonCash = (r) => Math.max(0, num(r?.total) - num(r?.cash)); // 3.99.257: GCash etc.: already out of the shop (cash out) // 3.99.117: only Cash and GCash (the server keeps the other columns at 0)
  // 3.99.380: the "paid to / note" of an expense, clean: no repeat of its type, no system restore notes; capitals
  const payNote = (r) => {
    const k = String(KIND[r.kind] || r.kind || "").toUpperCase(), skip = (t) => { const u = String(t || "").trim().toUpperCase(); return !u || u === k || u === "EXPENSES" || /PAPER (SALES )?REPORT|RESTORED FROM/.test(u); };
    const out = [r.bill ? `${r.bill} ${r.bill_no} · ${netState(r).text}` : "", r.payee, r.note].filter((t) => !skip(t)).map((t) => String(t).trim().toUpperCase());
    return out.join(" · ") || "—";
  };
  const KIND = { daily: "Daily Operation Cost", rent: "Monthly Rental", supplier: "Supplier Payment", bills: "Bills / Utilities", salary: "Salary", other: "Other Expense", deposit: "Bank Deposit", cashout: "Cash Out" };
  const USE = ["rent", "supplier", "bills", "salary", "other", "deposit"]; // 3.99.221: paid from the cash taken out (Net Balance)
  const missing = (e) => /outlet|does not exist|schema cache|PGRST20[25]|42P01/.test(`${e?.message || ""} ${e?.code || ""}`);
  const needSql = `<div class="empty">Stores are not ready: server update 109 is missing.</div>`;
  const today = () => E.isoToday();
  const monthNow = () => today().slice(0, 7);
  const monthEnd = (m) => { const [y, mo] = m.split("-").map(Number); return `${m}-${String(new Date(y, mo, 0).getDate()).padStart(2, "0")}`; };
  const canEdit = () => E.canWrite("outlets");
  const pcs = (n) => Math.round(num(n)).toLocaleString("en-US"); // 3.99.644: the pcs sold (optional)
  const sum = (list, f) => list.reduce((s, r) => s + num(typeof f === "function" ? f(r) : r[f]), 0);
  const isoNow = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Manila" });
  const me = () => String(S.profile?.full_name || "").toUpperCase();
  // 3.99.162: the opening / closing hours are chosen on a time wheel (HH:MM) and shown the same everywhere: 7:00 AM
  const to24 = (v) => {
    const t = String(v || "").toUpperCase().replace(/\./g, "").trim(), mm = /^(\d{1,2})(?::(\d{2}))?\s*(AM|PM)?$/.exec(t);
    if (!mm) return "";
    let h = Number(mm[1]); const mi = Number(mm[2] || 0), ap = mm[3];
    if (ap === "PM" && h < 12) h += 12; if (ap === "AM" && h === 12) h = 0;
    return h > 23 || mi > 59 ? "" : `${String(h).padStart(2, "0")}:${String(mi).padStart(2, "0")}`;
  };
  const hourText = (v) => { const t = to24(v); if (!t) return String(v || "").trim(); const [h, mi] = t.split(":").map(Number); return `${h % 12 || 12}:${String(mi).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`; };
  const hoursOf = (o) => (o.opens || o.closes ? `${hourText(o.opens) || "—"} – ${hourText(o.closes) || "—"}` : "");
  // 3.99.177: the shop's Branch ID is made by the server (EO- and 8 random digits, 124); before that update: from its code
  const bidText = (o) => shopId(o).replace(/^EO-/, ""); // 3.99.184: the Branch ID shown without "EO-"
  const shopId = (o) => { if (o?.branch_id) return o.branch_id; const c = String(o?.code || "").toUpperCase().replace(/[^A-Z0-9]/g, ""), m = /^(.*?)(\d+)$/.exec(c); return `EO-${m ? m[1] + m[2].padStart(2, "0") : c}`; };
  E.shopId = shopId;
  // 3.99.176: the STORE LOGO of a shop (made by itself): the company logo in a blue & gold ring with the branch code on top and
  // the branch (the last words of the address) at the bottom
  // the branch: the place words of the address ("NOVALICHES CITY QUEZON CITY" -> "NOVALICHES QUEZON CITY")
  const branchOf = (o) => {
    let w = String(o?.address || "").toUpperCase().replace(/[^A-Z0-9 ]/g, " ").split(/\s+/).filter(Boolean)
      .filter((x) => !/^(AVE|AVENUE|ST|STREET|RD|ROAD|BLVD|NO|BLDG|BRGY)$/.test(x));
    w = w.filter((x, k) => x !== "CITY" || k === w.lastIndexOf("CITY"));
    return (w.length > 3 ? w.slice(-3) : w).join(" ") || String(o?.code || "");
  };
  let logoN = 0;
  function storeLogo(o, cls = "") {
    const k = `sl${++logoN}`, top = "EMON OVERRUNS RETAIL STORE", bot = [String(o.code || "").toUpperCase(), bidText(o)].filter(Boolean).join(" · "); // 3.99.235 · 3.99.328: code + branch code only (fits at every size)
    const fit = (t, max) => Math.min(t.length * 5.1, max).toFixed(1);
    return `<span class="store-logo ${cls}" aria-label="${esc(top)} · ${esc(bot)}"><svg viewBox="0 0 120 120" aria-hidden="true">
      <defs><path id="${k}t" d="M18.7 75 A44 44 0 1 1 101.3 75"/><path id="${k}b" d="M11.7 68.5 A49 49 0 0 0 108.3 68.5"/></defs>
      <circle cx="60" cy="60" r="58" class="sl-out"/><circle cx="60" cy="60" r="56" class="sl-gold"/><circle cx="60" cy="60" r="33" class="sl-in"/>
      ${[30.5, 27, 23.5, 20, 16.5].map((r, n) => `<path fill="none" id="${k}m${n}" d="M${60 - r} 60 a${r} ${r} 0 1 1 ${2 * r} 0 a${r} ${r} 0 1 1 ${-2 * r} 0"/><text class="sl-micro"><textPath href="#${k}m${n}" textLength="${(2 * Math.PI * r - 1).toFixed(1)}" lengthAdjust="spacingAndGlyphs">${esc(`${String(o.code || "").toUpperCase()} · EMON OVERRUNS · ${bidText(o)} · `.repeat(4))}</textPath></text>`).join("")}
      <text class="sl-t"><textPath href="#${k}t" startOffset="50%" text-anchor="middle" textLength="${fit(top, 160)}" lengthAdjust="spacingAndGlyphs">${esc(top)}</textPath></text>
      <text class="sl-b"><textPath href="#${k}b" startOffset="50%" text-anchor="middle" textLength="${fit(bot, 118)}" lengthAdjust="spacingAndGlyphs">${esc(bot)}</textPath></text></svg><img class="sl-img" src="brand/logo-clear.png?v=4" alt=""></span>`;
  }
  E.storeLogo = storeLogo;
  // 3.99.223: the round seal on a shop card: rings of microtext (company, shop, branch ID, branch) and the shop's own logo
  let sealN = 0;
  const cardSeal = (o) => {
    const k = `cs${++sealN}`, idNo = bidText(o);
    const ring = (r, txt, n) => `<path id="${k}r${r}" d="M150 ${150 - r} a${r} ${r} 0 1 1 -0.01 0"/><text><textPath href="#${k}r${r}" textLength="${(2 * Math.PI * r).toFixed(1)}" lengthAdjust="spacing">${esc(Array.from({ length: n }, () => txt).join(" · "))}</textPath></text>`;
    const line = (cls) => `<span class="ol-top-micro ${cls}">${Array.from({ length: 10 }, () => `<i>EMON OVERRUNS</i><i>${esc(idNo)}</i><i>${esc(o.code)}</i>`).join("")}</span>`;
    return `${line("t")}${line("b")}<span class="ol-card-seal" aria-hidden="true"><svg viewBox="0 0 300 300"><g fill="none">${ring(142, `EMON OVERRUNS · ${o.code} · ${o.name || ""}`, 3)}${ring(121, `${idNo} · ${o.code} · EMON OVERRUNS`, 3)}${ring(100, `${branchOf(o)} BRANCH · ${o.code}`, 3)}${ring(80, `${idNo} · EMON OVERRUNS · ${o.code}`, 2)}${ring(61, `${o.code} · ${idNo}`, 2)}${ring(43, `EMON OVERRUNS`, 2)}</g>
      <text class="seal-no" x="150" y="148" text-anchor="middle">${esc(idNo)}</text><text class="seal-sub" x="150" y="164" text-anchor="middle">${esc(o.code)}</text></svg></span>`;
  };
  // the next branch code: SHOP-1, SHOP-2, SHOP-3 … (the highest number + 1)
  const nextCode = (list) => `SHOP-${Math.max(0, ...list.map((x) => Number((/(\d+)$/.exec(String(x.code || "")) || [])[1] || 0))) + 1}`;
  const empName = (e) => [e?.first_name, e?.middle_name, e?.last_name].filter(Boolean).join(" ").toUpperCase();
  const empty = (t) => `<div class="ol-empty">${t}</div>`; // 3.99.153: for every part of the page (the employee list too)
  // the rental of a month: paid (a rental expense in the month) or its due date
  // 3.99.193: the rent is PAID only when the month's rent payments reach the monthly rent; until then: the amount still unpaid
  const MON3 = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
  const dDay = (iso) => { const v = String(iso || "").slice(0, 10).split("-"); return v.length === 3 ? `${MON3[Number(v[1]) - 1] || ""}-${v[2]}-${v[0]}` : ""; }; // NOV-11-2026
  // 3.99.221: the rent tag: PAID NOV-11-2026 · UNPAID PHP 10,000.00 · DUE NOV-25-2026 PHP 70,000.00 · OVERDUE NOV-10-2026 PHP 70,000.00
  const rentPill = (rs) => rs.k === "paid" ? `<span class="pill ol-rent paid"><small>PAID</small><b>${dDay(rs.last)}</b></span>`
    : rs.k === "overdue" ? `<span class="pill ol-rent overdue"><small>OVERDUE · ${dDay(rs.due)}</small><b>PHP ${peso(rs.left)}</b></span>`
    : rs.k === "unpaid" ? `<span class="pill ol-rent ${rs.paidAmt > 0 ? "pending" : "due"}"><small>${rs.paidAmt > 0 ? "UNPAID" : `DUE · ${dDay(rs.due)}`}</small><b>PHP ${peso(rs.left)}</b></span>` : "";
  const rentLine = (rs) => rs.k === "paid" ? `PAID ${dDay(rs.last)}${rs.next ? ` · NEXT RENT ${dDay(rs.next)}` : ""}` : rs.k === "overdue" ? `OVERDUE PHP ${peso(rs.left)} · ${dDay(rs.due)}`
    : rs.k === "unpaid" ? (rs.paidAmt > 0 ? `UNPAID PHP ${peso(rs.left)}` : `DUE PHP ${peso(rs.left)} · ${dDay(rs.due)}`) : "";
  const rentState = (o, exps, m, before = 0) => { // before: the rent paid in the month before
    const rents = exps.filter((x) => x.kind === "rent"), paidAmt = rents.reduce((s, x) => s + num(x.amount), 0), rent = num(o.monthly_rent);
    const last = rents.map((x) => x.exp_date).sort().pop();
    // 3.99.731: once paid, the next rent date (next month's due day)
    const nextDue = () => { const [y, mo] = m.split("-").map(Number), nm = mo === 12 ? `${y + 1}-01` : `${y}-${String(mo + 1).padStart(2, "0")}`;
      return `${nm}-${String(Math.min(Number(o.rent_day) || 1, Number(monthEnd(nm).slice(8)))).padStart(2, "0")}`; };
    if (rents.length && (!rent || paidAmt >= rent - 0.005)) return { k: "paid", label: `PAID ${mdy(last)}`, short: "RENT PAID", left: 0, last, paidAmt, rent, next: rent ? nextDue() : "" };
    if (!rent) return { k: "none", label: "NO RENTAL", short: "", left: 0 };
    const day = Math.min(Number(o.rent_day) || 1, Number(monthEnd(m).slice(8)));
    const due = `${m}-${String(day).padStart(2, "0")}`, left = rent - paidAmt, part = rents.length > 0;
    // 3.99.926: the month before is paid: this month's rent opens on its date (the server keeps the same rule, SQL 373)
    const wait = m === monthNow() && !part && before >= rent - 0.005 && due > today();
    return due < today() ? { k: "overdue", label: `DUE ${mdy(due)} · OVERDUE`, short: part ? "RENT PARTLY PAID" : "RENT OVERDUE", left, paidAmt, rent, due }
      : { k: "unpaid", label: `DUE ${mdy(due)}`, short: part ? "RENT PARTLY PAID" : "RENT NOT PAID", left, paidAmt, rent, due, wait, next: wait ? due : "" };
  };
  const rentBefore = (id) => { const d = new Date(`${monthNow()}-01T00:00:00Z`); d.setUTCMonth(d.getUTCMonth() - 1);
    return sb.from("outlet_expenses").select("amount").eq("outlet_id", id).eq("kind", "rent").gte("exp_date", d.toISOString().slice(0, 10)).lt("exp_date", `${monthNow()}-01`).then((r) => (r.data || []).reduce((t, x) => t + num(x.amount), 0), () => 0); };
  // 3.99.882: THE INTERNET BILL (SQL 360), of a store and of the office: paid for a number of days (30), counted from the day it
  // was paid: paid DEC 31 2026 -> JAN 30 2027. The last bill counts. 3.99.926 (SQL 373): CONNECTED until that day, yellow from
  // 2 days before; it can be paid again on the day itself; after it DISCONNECTED. Before the day a second payment is locked.
  const NET_DAYS = 30;
  const expOf = (day, days) => { const d = new Date(`${String(day).slice(0, 10)}T00:00:00Z`); if (isNaN(d) || !(days > 0)) return ""; d.setUTCDate(d.getUTCDate() + Number(days)); return d.toISOString().slice(0, 10); };
  const words3 = (iso) => dDay(iso).replace(/-/g, " "); // JAN 30 2027
  const netState = (r, conn = null) => { // k: the colour; say: CONNECTED / DISCONNECTED; pay: it can be paid now
    if (!r) return conn ? { k: "overdue", exp: "", say: "DISCONNECTED", text: "NOT PAID", pay: true, icon: "unplug" } : { k: "none", exp: "", say: "", text: "", pay: true, icon: "unplug" };
    const exp = expOf(r.exp_date, r.valid_days), left = Math.round((Date.parse(exp) - Date.parse(today())) / 864e5), off = left < 0;
    return { k: off ? "overdue" : left <= 2 ? "unpaid" : "paid", exp, say: off ? "DISCONNECTED" : "CONNECTED", text: left === 0 ? "EXPIRES TODAY" : `${off ? "EXPIRED" : "EXPIRES"} ${words3(exp)}`, pay: left <= 0, icon: off ? "unplug" : "plug" };
  };
  const netPill = (r, conn) => { const n = netState(r, conn); return n.k === "none" ? "" : `<span class="pill ol-rent ${n.k === "unpaid" ? "due" : n.k}"><small>${ic(n.icon)} ${n.say}</small><b>${n.text}</b></span>`; };
  // the connection (SQL 373) that is used now, and its own bills; "was": what was paid on the connection before it
  const netNow = (conns, bills) => {
    const conn = conns?.[0] || null, mine = (bills || []).filter((b) => !conn || Date.parse(b.created_at) >= Date.parse(conn.created_at));
    const last = mine[0];
    return { conn: conn || (last ? { account_no: last.bill_no, service: last.bill_name || last.payee || last.paid_to || "INTERNET", old: true } : null), last, state: netState(last, conn) };
  };
  const netConns = (id) => { let q = sb.from("net_connections").select("*").is("ended_at", null); if (id !== undefined) q = id ? q.eq("outlet_id", id) : q.is("outlet_id", null);
    return q.limit(500).then((r) => (r.error ? null : r.data || []), () => null); }; // null = SQL 373 is not on the server yet
  // ADD CONNECTION: the Account No and the service, filled in once; every payment and receipt shows them
  function netConnForm(place, outlet, conn = null, done = () => E.route()) {
    const fix = conn?.id ? conn : null;
    const m = E.modal(`${esc(place)} · ${fix ? "Edit Connection" : "Add Connection"}`, `<div class="formgrid ol-form">
        <div><label for="ncNo">Account No *</label><input type="text" id="ncNo" maxlength="40" value="${esc(fix?.account_no || "")}"></div>
        <div><label for="ncWho">Service *</label><input type="text" id="ncWho" maxlength="60" placeholder="SMART HOME WIFI" value="${esc(fix?.service || "")}"></div>
      </div>`, `<button type="button" class="btn" data-x>Cancel</button><button type="button" class="btn primary" id="ncSave">${ic("check")} Save</button>`);
    $("[data-x]", m.el).onclick = () => m.close();
    $("#ncSave", m.el).onclick = async (e) => {
      const btn = e.currentTarget, no = $("#ncNo", m.el).value.trim(), who = $("#ncWho", m.el).value.trim();
      if (!no) { $("#ncNo", m.el).focus(); return toast("Enter the Account No.", true); }
      if (!who) { $("#ncWho", m.el).focus(); return toast("Enter the service.", true); }
      btn.disabled = true;
      const r = await sb.rpc("net_connection_save", { p_outlet: outlet, p_id: fix?.id || null, p_account_no: no, p_service: who });
      if (r.error) { btn.disabled = false; return fail(r.error, /PGRST202|schema cache/.test(`${r.error.code} ${r.error.message}`) ? "Server update 373 is missing" : "Could not save"); }
      m.close(); toast(fix ? "Connection saved." : "Connection added. Pay the bill to connect."); done();
    };
  }
  // the connection in the payment form: locked, it is changed only in Edit Connection
  const netBox = (c) => `<div class="span2 net-box">${ic("plug")}<div><small>Service</small><b>${esc(c.service)}</b></div><div><small>Account No</small><b class="mono">${esc(c.account_no)}</b></div></div>`;
  const netDays = (v) => `<div><label for="nbDays">Days Paid *</label><input id="nbDays" type="number" min="1" max="366" step="1" inputmode="numeric" value="${esc(v || NET_DAYS)}"></div>`;
  // the window of the connection: what is paid, the lock, and Pay Bill when its day has come
  function netWindow(place, outlet, now, { rows = [], pay, edit, receipt, canConn = true, done, money = (v) => `PHP ${peso(v)}` } = {}) {
    const { conn, last, state: n } = now, row = (k, v) => (v ? `<tr><td>${k}</td><td>${v}</td></tr>` : "");
    const m = E.modal(`${esc(place)} · Internet`, `<div class="net-top r-${n.k}">${ic(n.icon)}<div><b>${n.say}</b><span>${n.text}</span></div></div>
        <table class="grid"><tbody>${row("Service", `<b>${esc(conn.service)}</b>`)}${row("Account No", `<b class="mono">${esc(conn.account_no)}</b>`)}${last ? row("Paid", `${esc(mdy(last.exp_date))} · ${E.many(last.valid_days, "day")}`) + row("Amount", money(last.amount)) : ""}</tbody></table>
        ${n.pay ? "" : `<p class="net-lock">${ic("lock")} Paid. Pay again on ${words3(n.exp)}.</p>`}
        ${rows.length > (last ? 1 : 0) ? `<div class="ol-sub">Payments</div><table class="os-t net-t"><thead><tr><th>PAID</th><th>ACCOUNT NO</th><th>UNTIL</th><th class="num">AMOUNT</th></tr></thead><tbody>${rows.map((x, i) => `<tr data-nr="${i}" tabindex="0"><td>${esc(mdy(x.exp_date))}</td><td>${esc(x.bill_no)}</td><td>${words3(netState(x).exp)}</td><td class="num">${money(x.amount).replace("PHP ", "")}</td></tr>`).join("")}</tbody></table>` : ""}
        ${canConn && !conn.old ? `<div class="net-links"><button type="button" class="linkbtn" id="ncFix">Edit Connection</button><button type="button" class="linkbtn" id="ncNew">New Connection</button></div>` : ""}`,
      `<button type="button" class="btn" data-x>Close</button>${last && edit ? `<button type="button" class="btn" id="nbFix">${ic("edit")} Edit Bill</button>` : ""}${last ? `<button type="button" class="btn${n.pay ? "" : " primary"}" id="nbRec">${ic("print")} Receipt</button>` : ""}${n.pay && pay ? `<button type="button" class="btn primary" id="nbPay">${ic("receipt")} Pay Bill</button>` : ""}`);
    const on = (sel, f) => { const b = $(sel, m.el); if (b) b.onclick = () => { m.close(); f(); }; };
    on("[data-x]", () => {}); on("#nbFix", () => edit(last)); on("#nbRec", () => receipt(last)); on("#nbPay", () => pay());
    on("#ncFix", () => netConnForm(place, outlet, conn, done));
    on("#ncNew", async () => { if (await E.confirmBox(`<b>${esc(conn.service)} · ${esc(conn.account_no)}</b> ends, and its payments stay in the records. The new connection has its own bill.`, { title: "New Connection", ok: "Continue" })) netConnForm(place, outlet, null, done); });
    $$("[data-nr]", m.el).forEach((tr) => (tr.onclick = tr.onkeydown = (e) => { if (e.type === "keydown" && e.key !== "Enter") return; m.close(); receipt(rows[+tr.dataset.nr]); }));
  }
  // the receipt of a paid bill or rent (A5): x = { title, file, for: [[label, value]…], rows: [[label, value]…], id, date, amount, by }
  async function billReceipt(x) {
    const [refs] = await Promise.all([E.moneyRefs?.([x.id]), E.loadSignatures?.()?.catch?.(() => {})]);
    const c = E.cell, cells = [...x.rows, ["Date Paid", mdy(x.date)], ["Reference", String(refs?.[x.id] || "").split("-").pop()], ["TRX ID", "\u2026"]].filter(([, v]) => v), rows3 = [];
    for (let i = 0, n; i < cells.length; i += n) { n = [2, 4].includes(cells.length - i) ? 2 : 3; rows3.push(cells.slice(i, i + n)); } // never one cell alone
    const by = E.stampOf ? E.stampOf(x.by_id, x.by || "") : { name: x.by || "" };
    const page = `${E.printHead(x.title, `<img src="${E.pdf417DataUrl(x.code)}" alt="" class="ph-bar">`)}
      ${E.box("Payment", `<div class="pgrid2">${x.for.map(([k, v], i) => c(k, v, i ? "" : "hl")).join("")}</div>
        ${rows3.map((r) => `<div class="${r.length === 2 ? "pgrid2" : "prow3"}">${r.map(([k, v]) => c(k, v)).join("")}</div>`).join("")}`.replace("\u2026", `<span data-trx="${esc(x.id)}"></span>`))}
      <div class="net-print"><span>AMOUNT PAID</span><b>PHP ${peso(x.amount)}</b></div>
      <div class="sr-words">${esc(E.words(x.amount))}</div>
      ${x.note ? `<div class="sr-note">${esc(x.note)}</div>` : ""}
      <div class="sys-end sr-end"><div class="sr-to"></div><div class="sys-code"></div><div class="sr-by"><i></i>${E.stampHtml({ ...by, eoid: by.eoid || "\u00a0" })}<small>PAID BY</small></div></div>`;
    E.openPreview(x.file, [page], { date: x.date, locked: true, size: "a5l", trx: x.id });
  }
  const netReceipt = (place, b, conn) => billReceipt({ title: "INTERNET RECEIPT", file: `Internet Receipt ${place.code} ${b.exp_date}`, code: `EMONNET|${place.code}|${b.exp_date}`, id: b.id, date: b.exp_date, amount: b.amount, by: b.created_by_name, by_id: b.created_by, note: b.note,
    for: [["Service", b.bill_name || (conn && conn.account_no === b.bill_no ? conn.service : "") || b.payee || b.paid_to || "INTERNET"], ["Account No", b.bill_no]],
    rows: [[place.office ? "Office" : "Store", place.name], ["Days Paid", `${b.valid_days} DAYS`], [netState(b).exp < today() ? "Expired" : "Expires", words3(netState(b).exp)], ["Expense No", b.exp_no]] });
  // the number, the days and the day it expires: the same fields in the store's and the office's form
  const netFields = (r) => `<div><label for="nbNo">Account No *</label><input type="text" id="nbNo" maxlength="40" value="${esc(r?.bill_no || "")}"></div>
        <div><label for="nbDays">Days Paid *</label><input id="nbDays" type="number" min="1" max="366" step="1" inputmode="numeric" value="${esc(r?.valid_days || NET_DAYS)}"></div>`;
  const netExp = (root, dateSel) => { // the EXP line follows the date and the days
    const draw = () => { const x = expOf($(dateSel, root).value, Number($("#nbDays", root).value)); $("#nbExp", root).textContent = x ? words3(x) : "—"; };
    $(dateSel, root).addEventListener("input", draw); $("#nbDays", root).addEventListener("input", draw); draw();
  };
  const netRead = (root, conn = null) => { // {bill_no, valid_days}, or null with a message
    const no = conn ? conn.account_no : $("#nbNo", root).value.trim().toUpperCase(), days = $("#nbDays", root).value.trim();
    if (!no) { $("#nbNo", root).focus(); toast("Enter the Account No.", true); return null; }
    if (!/^\d{1,3}$/.test(days) || Number(days) < 1 || Number(days) > 366) { $("#nbDays", root).focus(); toast("Check the days paid (1 to 366).", true); return null; }
    return { bill_no: no, valid_days: Number(days) };
  };
  E.net = { DAYS: NET_DAYS, state: netState, fields: netFields, exp: netExp, read: netRead, now: netNow, conns: netConns, connForm: netConnForm, box: netBox, days: netDays, window: netWindow, receipt: netReceipt };
  // the internet bills of a store (or of every store), the newest first; null = SQL 360 is not on the server yet
  const netBills = (id) => { let q = sb.from("outlet_expenses").select("*").eq("bill", "internet"); if (id) q = q.eq("outlet_id", id);
    return q.order("exp_date", { ascending: false }).order("created_at", { ascending: false }).limit(id ? 24 : 500).then((r) => (r.error ? null : r.data || []), () => null); };

  // 3.99.193: THE STORE NOW (Manila time): open, lunch break (1 to 2 PM) or closed, and how long until the next change
  const minOf = (t) => { const v = to24(t); if (!v) return null; const [h, mi] = v.split(":").map(Number); return h * 60 + mi; };
  const dur = (m) => { m = Math.max(0, Math.round(m)); const h = Math.floor(m / 60), mi = m % 60; return h ? `${h} Hr${mi ? ` ${mi} Min` : ""}` : `${mi} Min`; };
  const storeNow = (o) => {
    if (o._closed) return { k: "closed", word: "CLOSED", t: "Non-working day · opens tomorrow", sales: "" };
    const op = minOf(o._today?.opens || o.opens), cl = minOf(o._today?.closes || o.closes); // 3.99.204: today's hours first
    if (op == null || cl == null || cl <= op) return null;
    const d = new Date(new Date().toLocaleString("en-US", { timeZone: "Asia/Manila" })), now = d.getHours() * 60 + d.getMinutes();
    const ls = 13 * 60, le = 14 * 60, lunch = op < ls && cl > le, sales = cl - op - (lunch ? 60 : 0);
    let k, t;
    if (now < op) [k, t] = ["closed", `Opens in ${dur(op - now)}`];
    else if (lunch && now < ls) [k, t] = ["open", `Lunch in ${dur(ls - now)}`];
    else if (lunch && now < le) [k, t] = ["lunch", `Back in ${dur(le - now)}`];
    else if (now < cl) [k, t] = ["open", `Closes in ${dur(cl - now)}`];
    else [k, t] = ["closed", `Opens in ${dur((minOf(o.opens) ?? op) + 1440 - now)}`]; // tomorrow: the normal opening
    return { k, word: { open: "OPEN", lunch: "LUNCH BREAK", closed: "CLOSED" }[k], t, sales: dur(sales) };
  };
  const todayText = (o) => `${hourText(o._today?.opens || o.opens) || "—"} – ${hourText(o._today?.closes || o.closes) || "—"}`;
  // 3.99.708: no OPEN / CLOSED mark on the store (the Director): only today's opening and closing time
  const cardLive = () => "";
  // 3.99.449: THE STORE NOW in one chip that changes by itself: OPEN · Lunch in 33 Min → LUNCH BREAK · Back in 20 Min → OPEN ·
  // Closes in 1 Hr → CLOSED · Opens in …; under it today's hours (marked when changed for today)
  const nowHtml = (o) => (storeNow(o) ? `<small>${ic("clock")} Today ${esc(todayText(o))}</small>` : "");

  // ---------- 3.99.705: THE STORE DOOR: OPEN NOW, then CLOSED NOW, then locked for the day ----------
  // The employee assigned to the shop presses OPEN NOW when the shop opens: the time is saved as today's opening (today's
  // hours, SQL 131 / 136). Then CLOSED NOW (asks first) saves the closing time and both buttons are locked until tomorrow.
  // The Director sees the state; he can undo a wrong press (Reset Today). Replaces the Today's Hours window.
  const OPEN_MARK = "OPENED NOW", CLOSE_MARK = "CLOSED NOW";
  const doorOf = (o) => {
    const t = o._today, n = String(t?.note || "");
    if (t?.closes && n.includes(CLOSE_MARK)) return "closed";
    if (t?.opens && (n.includes(OPEN_MARK) || n.includes(CLOSE_MARK))) return "open";
    return "new";
  };
  const hmNow = () => new Date().toLocaleTimeString("en-GB", { timeZone: "Asia/Manila", hour: "2-digit", minute: "2-digit", hour12: false });
  let audio = null;
  const tone = () => { try { const A = window.AudioContext || window.webkitAudioContext; if (!A) return null; audio = audio || new A(); if (audio.state === "suspended") audio.resume(); return audio; } catch (_) { return null; } };
  // the press: the click of a heavy switch (a short tick and a low thump) and a short buzz on a phone
  const doorClick = () => {
    try { navigator.vibrate?.(25); } catch (_) {}
    const c = tone(); if (!c) return;
    try {
      const t0 = c.currentTime + 0.005, n = Math.floor(c.sampleRate * 0.025), buf = c.createBuffer(1, n, c.sampleRate), d = buf.getChannelData(0);
      for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / n) ** 4;
      const src = c.createBufferSource(), bp = c.createBiquadFilter(), g = c.createGain();
      src.buffer = buf; bp.type = "bandpass"; bp.frequency.value = 2600; g.gain.value = 0.6;
      src.connect(bp); bp.connect(g); g.connect(c.destination); src.start(t0);
      const th = c.createOscillator(), tg = c.createGain();
      th.type = "sine"; th.frequency.setValueAtTime(150, t0); th.frequency.exponentialRampToValueAtTime(55, t0 + 0.12);
      tg.gain.setValueAtTime(0.55, t0); tg.gain.exponentialRampToValueAtTime(0.001, t0 + 0.14);
      th.connect(tg); tg.connect(c.destination); th.start(t0); th.stop(t0 + 0.15);
    } catch (_) {}
  };
  // saved: a shop bell, three notes up (open) or down (closed)
  const doorBell = (kind) => {
    const c = tone(); if (!c) return;
    try {
      (kind === "open" ? [1046.5, 1318.5, 1568] : [784, 659.3, 523.3]).forEach((f, i) => {
        const o = c.createOscillator(), g = c.createGain(), s = c.currentTime + 0.02 + i * 0.12;
        o.type = "triangle"; o.frequency.value = f;
        g.gain.setValueAtTime(0.0001, s); g.gain.exponentialRampToValueAtTime(0.25, s + 0.012); g.gain.exponentialRampToValueAtTime(0.0001, s + 0.7);
        o.connect(g); g.connect(c.destination); o.start(s); o.stop(s + 0.72);
      });
    } catch (_) {}
  };
  // 3.99.714: the door is a small button like SOA and Others, shown to the shop's employee ONLY at the shop (inside the shop's
  // circle on the map, Settings > Locations > Mark Places). OPEN NOW and CLOSED NOW both ask first. The server checks the place
  // again and saves the time (SQL 252, outlet_door_press). A line under the buttons shows today's times.
  // 3.99.757: after OPEN_UNTIL (Manila time) OPEN NOW is gone: a shop not opened by then offers only CLOSED NOW, and
  // the regular opening time counts for the day (SQL 324). Change the hour here and in SQL 324 (private.door_open_until).
  const OPEN_UNTIL = "17:00";
  const late = () => hmNow() >= OPEN_UNTIL;
  const doorTile = (o) => {
    const s = doorOf(o);
    if (s === "closed") return "";
    return s === "open" || late()
      ? `<button type="button" class="os-tile door-tile shut" id="osDoorBtn" data-door="close" hidden>${ic("x")}<span>Closed Now</span></button>`
      : `<button type="button" class="os-tile door-tile go" id="osDoorBtn" data-door="open" hidden>${ic("check")}<span>Open Now</span></button>`;
  };
  const doorLine = (o, can) => {
    const s = doorOf(o), t = o._today || {}, by = t.set_by_name ? ` · ${esc(String(t.set_by_name).toUpperCase())}` : "";
    const reset = isAdmin() && s !== "new" ? ` <button type="button" class="linkbtn" id="osDoorReset">Reset today</button>` : "";
    // not pressed: the shop's regular hours count for the day (opened but not closed: the regular closing time)
    const reg = (v) => esc(hourText(v) || "—");
    const times = s === "closed" ? `Today: ${t.opens ? `opened <b>${esc(hourText(t.opens))}</b>` : `regular opening <b>${reg(o.opens)}</b>`} · closed <b>${esc(hourText(t.closes))}</b>${by}`
      : s === "open" ? `Today: opened <b>${esc(hourText(t.opens))}</b>${by} · regular closing <b>${reg(o.closes)}</b>`
      : hoursOf(o) ? `Today: regular hours <b>${reg(o.opens)} – ${reg(o.closes)}</b>` : "";
    return `<p class="os-doorline">${ic("clock")}<span>${times}<span id="osDoorHint">${can && s !== "closed" ? "Checking your location…" : ""}</span>${reset}</span></p>`;
  };
  const distM = (a, b) => { const r = Math.PI / 180, x = Math.sin(((b.lat - a.lat) * r) / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(((b.lng - a.lng) * r) / 2) ** 2; return 2 * 6371000 * Math.asin(Math.sqrt(x)); };
  const kmText = (m) => (m >= 1000 ? `${(m / 1000).toFixed(1)} km` : `${Math.round(m)} m`);
  const where = () => new Promise((ok, no) => {
    if (!navigator.geolocation) return no(new Error("This phone cannot share its location."));
    navigator.geolocation.getCurrentPosition((g) => ok({ lat: g.coords.latitude, lng: g.coords.longitude, acc: g.coords.accuracy }),
      () => no(new Error("Turn on the location of this phone for EMON OVERRUNS ONE.")), { enableHighAccuracy: true, timeout: 15000, maximumAge: 20000 });
  });
  // the employee's door on the store page: find the shop's point, then show the button only inside its circle
  const bindDoor = (o, can, after) => {
    const btn = $("#osDoorBtn"), hint = () => $("#osDoorHint");
    const say = (h) => { const el = hint(); if (el) el.innerHTML = h; };
    if (isAdmin() && $("#osDoorReset")) $("#osDoorReset").onclick = async () => {
      if (!(await E.confirmBox(`Reset today's opening and closing time of <b>${esc(o.code)}</b>? The employee can press OPEN NOW again.`, { title: "Reset Today", ok: "Reset" }))) return;
      const { error } = await sb.rpc("outlet_clear_today", { p_outlet: o.id });
      if (error) return fail(error, "Could not reset");
      toast("Today reset."); after();
    };
    if (!can || !btn) return;
    let pin = null, timer = 0;
    const check = async () => {
      if (!btn.isConnected) { clearInterval(timer); return; }
      if (btn.dataset.door === "open" && late()) { // the page was open past the hour: OPEN NOW turns into CLOSED NOW
        btn.dataset.door = "close"; btn.className = "os-tile door-tile shut"; btn.innerHTML = `${ic("x")}<span>Closed Now</span>`;
      }
      try {
        const me = await where(), d = distM(me, pin), near = d <= pin.radius_m + Math.min(Math.max(me.acc || 0, 0), 100);
        btn.hidden = !near;
        say(near ? "" : `${ic("pin")} You are ${kmText(d)} from the store. <b>${btn.dataset.door === "open" ? "Open Now" : "Closed Now"}</b> shows at the store. <button type="button" class="linkbtn" id="osDoorAgain">Check Again</button>`);
      } catch (er) { btn.hidden = true; say(`${esc(er.message)} <button type="button" class="linkbtn" id="osDoorAgain">Check Again</button>`); }
      if ($("#osDoorAgain")) $("#osDoorAgain").onclick = () => { say("Checking your location…"); check(); };
    };
    Promise.resolve(sb.rpc("outlet_door_pin", { p_outlet: o.id })).then(({ data, error }) => {
      if (error) return say(/outlet_door_pin|PGRST202|schema cache|function/i.test(`${error.code} ${error.message}`) ? "OPEN NOW is not ready: server updates 252 and 324 are missing." : esc(E.whyText(error)));
      pin = Array.isArray(data) ? data[0] : data;
      if (!pin) return say("The store is not marked on the map yet. EMON HASAN marks it in Settings > Locations > Mark Places.");
      check(); timer = setInterval(check, 60000);
    }, () => say("Could not check the store's location."));
    btn.onpointerdown = doorClick;
    btn.onclick = async () => {
      if (btn.disabled) return;
      const open = btn.dataset.door === "open", t = hourText(hmNow());
      const ok = await E.confirmBox(open
        ? `Are you sure you want to open <b>${esc(o.code)}</b> now?<br><br>Today's opening time <b>${esc(t)}</b> is saved.`
        : `Are you sure you want to close <b>${esc(o.code)}</b> now?<br><br>Today's closing time <b>${esc(t)}</b> is saved and both buttons are locked until tomorrow.${doorOf(o) === "new" ? `<br><br>OPEN NOW was not pressed today, so the regular opening time <b>${esc(hourText(o.opens) || "—")}</b> counts.` : ""}`,
        { title: open ? "Open the Store" : "Close the Store", ok: open ? "Yes, Open Now" : "Yes, Close Now", danger: !open });
      if (!ok) return;
      btn.disabled = true; btn.classList.add("is-busy");
      let me; try { me = await where(); } catch (er) { btn.disabled = false; btn.classList.remove("is-busy"); return toast(er.message, true); }
      const { data, error } = await sb.rpc("outlet_door_press", { p_outlet: o.id, p_kind: open ? "open" : "close", p_lat: me.lat, p_lng: me.lng, p_accuracy: me.acc });
      if (error) { btn.disabled = false; btn.classList.remove("is-busy"); return fail(error, "Could not save the time"); }
      doorBell(open ? "open" : "close");
      const saved = hourText(open ? data?.opens : data?.closes) || t;
      toast(open ? `${o.code} · opening time ${saved} saved` : `${o.code} · closing time ${saved} saved`);
      setTimeout(after, 450);
    };
  };

  // SQL 270: THE OFFICE DOOR on the Manila Office page: OPEN shows only near the office (its point on Locations > Mark Places),
  // once a day for each person. The time, the date and the place are kept and shown on Locations.
  E.officeDoor = async (el) => {
    if (!el) return;
    const { data: d, error } = await Promise.resolve(sb.rpc("office_door")).then((r) => r, (e) => ({ error: e }));
    if (error || !d?.mine || !el.isConnected) return;
    const time = (at) => new Date(at).toLocaleTimeString("en-US", { timeZone: "Asia/Manila", hour: "numeric", minute: "2-digit" });
    const draw = (cls, icon, html, btn = "") => { el.className = `off-door ${cls}`; el.innerHTML = `<span class="oh-ic">${ic(icon)}</span><div class="oh-m"><small>OFFICE</small><b>${html}</b></div>${btn}`; el.hidden = false; };
    if (d.opened_at) return draw("on", "check", `Opened today at ${esc(time(d.opened_at))}`);
    if (!d.pin) { if (isAdmin()) draw("", "pin", `The office is not on the map yet. <a href="#tracking/map">Mark it</a>`); return; }
    let timer = 0;
    const check = async () => {
      if (!el.isConnected) return clearInterval(timer);
      try {
        const me = await where(), far = distM(me, d.pin);
        if (!el.isConnected) return;
        if (far > d.pin.radius_m + Math.min(Math.max(me.acc || 0, 0), 100)) { el.hidden = true; return; }
      } catch (_) { el.hidden = true; return; }
      if ($("#offOpen", el)) { el.hidden = false; return; }
      draw("near", "pin", "You are at the office", `<button type="button" class="btn ok off-open" id="offOpen">${ic("check")} Open</button>`);
      $("#offOpen", el).onpointerdown = doorClick;
      $("#offOpen", el).onclick = async (e) => {
        const b = e.currentTarget;
        if (!(await E.confirmBox(`Open the office now?<br><br>The time <b>${esc(hourText(hmNow()))}</b> and your location are saved.`, { title: "Open the Office", ok: "Yes, Open" }))) return;
        E.setBusy(b, true);
        let me; try { me = await where(); } catch (er) { E.setBusy(b, false); return toast(er.message, true); }
        const { data: at, error: er } = await sb.rpc("office_open_press", { p_lat: me.lat, p_lng: me.lng, p_accuracy: me.acc });
        if (er) { E.setBusy(b, false); return fail(er, "Could not open the office"); }
        clearInterval(timer); doorBell("open"); toast("Office opened. The time and place are saved.");
        draw("on", "check", `Opened today at ${esc(time(at || new Date()))}`);
      };
    };
    check(); timer = setInterval(check, 60000);
  };

  // ---------- 3.99.705: closed stores are hidden from the list (their records stay) ----------
  // A store is closed when its Status is Closed, or by itself: from the 6th of a month, no sales in that month (with sales
  // before). It shows CLOSED from the last day of its last month with sales; a new sale brings it back.
  const AUTO_CLOSE = true;
  const goneSince = (o, last, salesThisMonth) => {
    if (o.status === "closed") return { since: last || "" };
    if (!AUTO_CLOSE || salesThisMonth || !last || last >= `${monthNow()}-01` || Number(today().slice(8, 10)) < 6) return null;
    return { since: monthEnd(last.slice(0, 7)) };
  };

  // the money of the shops for a month (and today): sales, expenses and the payments of the shop's customer account (3.99.642)
  async function monthMoney(outlets, m) {
    const ids = outlets.map((o) => o.id), custs = outlets.map((o) => o.customer_id).filter(Boolean);
    if (!ids.length) return { sales: [], exps: [], pays: [] };
    const [s, x, p] = await Promise.all([
      E.allRows(() => sb.from("outlet_sales").select("outlet_id, sale_date, total, cash").in("outlet_id", ids).gte("sale_date", `${m}-01`).lte("sale_date", monthEnd(m)).order("id")),
      E.allRows(() => sb.from("outlet_expenses").select("outlet_id, exp_date, kind, amount").in("outlet_id", ids).gte("exp_date", `${m}-01`).lte("exp_date", monthEnd(m)).order("id")),
      custs.length ? E.allRows(() => sb.from("payments_received").select("customer_id, paid_date, amount").in("customer_id", custs).gte("paid_date", `${m}-01`).lte("paid_date", monthEnd(m)).order("id")) : { data: [] }]);
    if (s.error || x.error) throw s.error || x.error;
    return { sales: s.data || [], exps: x.data || [], pays: p.error ? [] : p.data || [] };
  }
  function monthTotals(sales, exps, pays) {
    const net = sum(sales, "total"), paid = sum(pays, "amount");
    const operation = sum(exps.filter((r) => r.kind === "daily"), "amount");
    const otherCosts = sum(exps.filter((r) => USE.includes(r.kind)), "amount");
    const withdrawals = sum(exps.filter((r) => r.kind === "cashout"), "amount");
    const cash = withdrawals + sales.reduce((total, sale) => total + nonCash(sale), 0);
    return { net, paid, cash, op: operation, out: sum(exps, "amount") - withdrawals,
      drawer: net - operation - cash, pool: cash - otherCosts - paid, used: otherCosts + paid };
  }
  const shopMoney = (o, money) => {
    const sales = money.sales.filter((r) => r.outlet_id === o.id);
    const exps = money.exps.filter((r) => r.outlet_id === o.id);
    const pays = acctPays(o, money.pays);
    return { ...monthTotals(sales, exps, pays), exps, hasActivity: Boolean(sales.length || exps.length || pays.length),
      today: sum(sales.filter((r) => r.sale_date === today()), "total"),
      todayOut: sum(exps.filter((r) => r.exp_date === today() && r.kind === "daily"), "amount") };
  };

  // 3.99.642: the payments of the shop's customer account, from the day the shop was made (paid from its cash out)
  const acctPays = (o, pays) => (o.customer_id ? pays.filter((r) => r.customer_id === o.customer_id && r.paid_date >= E.dayOf(o.created_at)) : []);
  async function statementMonths(outlet, mine) {
    const id = outlet.id;
    const visible = (query) => mine ? query.eq("created_by", E.meId()) : query;
    const results = await Promise.all([
      E.allRows(() => visible(sb.from("outlet_sales").select("sale_date").eq("outlet_id", id)).order("sale_date")),
      E.allRows(() => visible(sb.from("outlet_expenses").select("exp_date").eq("outlet_id", id)).order("exp_date").order("id")),
      !mine && outlet.customer_id ? E.allRows(() => sb.from("payments_received").select("paid_date").eq("customer_id", outlet.customer_id)
        .gte("paid_date", E.dayOf(outlet.created_at)).order("paid_date").order("id")) : { data: [] }
    ]);
    if (results.some((result) => result.error)) return null;
    return [...new Set(results.flatMap(({ data }) => (data || []).map((row) => String(row.sale_date || row.exp_date || row.paid_date || "").slice(0, 7)).filter(Boolean)))].sort().reverse();
  }

  // ---------- the Dashboard box: all the shops ----------
  E.outletsBox = async (holder, opt = {}) => {
    const gone = () => holder?.closest(".box")?.remove();
    if (!holder || !E.hasModule("outlets") || (S.hideMoney && !isAdmin())) return gone(); // 3.99.175: no money: no box
    const { data: outlets, error } = await sb.from("outlets").select("*").eq("status", "active").order("code");
    if (error || !outlets?.length) return gone();
    let mm; try { mm = await monthMoney(outlets, monthNow()); } catch (_) { return gone(); }
    // 3.99.530: YESTERDAY'S SALES on each shop (on the 1st of a month, yesterday is read from last month)
    const yd = (() => { const d = new Date(today() + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() - 1); return d.toISOString().slice(0, 10); })();
    const ySales = yd.slice(0, 7) === monthNow() ? mm.sales : await Promise.resolve(sb.from("outlet_sales").select("outlet_id, total, sale_date").eq("sale_date", yd)).then((r) => r.data || [], () => []);
    if (!holder.isConnected) return;
    const rows = outlets.map((o) => ({ o, ...shopMoney(o, mm), yday: sum(ySales.filter((x) => x.outlet_id === o.id && x.sale_date === yd), "total") }));
    const T = (f) => rows.reduce((s, r) => s + f(r), 0);
    holder.innerHTML = `<div class="ol-dash">
      <div class="ol-kpis k4">${kpi("Today's Net Sales", T((r) => r.today))}${kpi("Today's Expenses", T((r) => r.todayOut))}${kpi("Today's Net", T((r) => r.today - r.todayOut))}${kpi("Net Balance", T((r) => r.pool), "bal")}</div>
      ${rows.map((r) => `<a class="ol-row" href="#outlet/${esc(r.o.id)}"><b>${esc(r.o.code)}<span class="ol-rk" data-oid="${esc(r.o.id)}"></span></b><span>${esc(r.o.name !== r.o.code ? r.o.name : r.o.address || "")}</span><em class="ol-dd"><i class="${r.yday ? "" : "no"}">YESTERDAY <b>PHP ${peso(r.yday)}</b></i>${r.today ? `<i>TODAY <b>PHP ${peso(r.today)}</b></i>` : ""}</em><small class="${r.pool < 0 ? "neg" : ""}">Net Balance PHP ${peso(r.pool)}</small>${opt.account && isAdmin() ? `<small class="ol-stk" data-sid="${esc(r.o.id)}" hidden></small>` : ""}</a>`).join("")}</div>`;
    rankCards(holder, monthNow());
    const custs = outlets.map((o) => o.customer_id).filter(Boolean); // 3.99.642: what each shop's customer account owes
    if (opt.account && isAdmin() && custs.length) Promise.resolve(sb.from("customer_balances").select("customer_id, balance_due").in("customer_id", custs)).then(({ data }) => {
      const due = new Map((data || []).map((x) => [x.customer_id, num(x.balance_due)]));
      holder.querySelectorAll(".ol-stk").forEach((el) => { const o = outlets.find((x) => x.id === el.dataset.sid); if (!o?.customer_id || !due.has(o.customer_id)) return;
        const v = due.get(o.customer_id); el.innerHTML = `${ic("user")} ACCOUNT TO PAY <b class="${v < 0 ? "neg" : ""}">PHP ${peso(v)}</b>`; el.hidden = false; });
    }, () => {});
  };
  // 3.99.178: the month's rank (Top 10 by net sales) on each shop
  const rankCards = (holder) => (E.outletWeekRanks || E.outletRanks)(monthNow()).then((rk) => holder?.querySelectorAll(".ol-rk").forEach((el) => {
    const r = rk.get(el.dataset.oid);
    if (r) el.innerHTML = E.rankTag(r.rank); // 3.99.201: #1, #2 (not a round number)
  }));
  // 3.99.578: STORES SALES TREND, A PLAIN BUSINESS CHART (no crypto candles): one bar a day for all the stores together,
  // each store's part in its colour, from zero; the dark line is the 7-day average (the trend). On top, in big words: is the
  // business UP or DOWN against the same number of days before, with both totals. Tap a day: its sales, the change against
  // the sales day before, the 7-day average and each store's part. A day without a sales report is left out.
  const SHOP_COL = ["#4a78cc", "#e8c56b", "#7fbfae", "#b7a0dc", "#eba98c", "#aab1bc"]; // soft colours (no red / green: those mean up / down)
  const storeFlow = async (el, shops, span = 30) => {
    if (!el) return;
    if (!shops.length) { el.hidden = true; return; }
    const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    const [y, mo, dd] = today().split("-").map(Number), back = span + 6; // 6 days more: the first 7-day average
    const all = Array.from({ length: back }, (_, i) => iso(new Date(y, mo - 1, dd - back + 1 + i))), from = all[back - span];
    const { data } = await Promise.resolve(sb.from("outlet_sales").select("outlet_id, sale_date, total").in("outlet_id", shops.map((o) => o.id)).gte("sale_date", all[0]).lte("sale_date", all[back - 1])).then((r) => r, () => ({ data: [] }));
    if (!el.isConnected) return;
    const val = new Map(), has = new Set();
    (data || []).forEach((r) => { const d = String(r.sale_date).slice(0, 10), key = `${r.outlet_id}|${d}`; val.set(key, (val.get(key) || 0) + num(r.total)); has.add(d); });
    const dayTot = (d) => shops.reduce((t, o) => t + (val.get(`${o.id}|${d}`) || 0), 0);
    const rec = all.filter((d) => has.has(d)), tot = rec.map(dayTot), st = rec.findIndex((d) => d >= from);
    const cs = st < 0 ? [] : rec.slice(st).map((d, j) => {
      const i = st + j, w = tot.slice(Math.max(0, i - 6), i + 1);
      return { d, c: tot[i], o: i ? tot[i - 1] : null, ma: w.reduce((a, b) => a + b, 0) / w.length, parts: shops.map((s) => val.get(`${s.id}|${d}`) || 0) };
    });
    const tf = `<div class="cx-tf">${[30, 60, 90].map((n) => `<button type="button" data-n="${n}"${n === span ? ' class="on"' : ""}>${n} Days</button>`).join("")}</div>`;
    const top = `<div class="cx-top"><div class="cx-pair">${E.logoHtml("cx-logo")}<div><h3>Emon Overruns Retail Store</h3><small>DAILY SALES · ALL STORES</small></div></div>${tf}</div>`;
    const bind = () => $$(".cx-tf button", el).forEach((b) => (b.onclick = () => { if (+b.dataset.n !== span) storeFlow(el, shops, +b.dataset.n); }));
    if (!cs.some((x) => x.c)) { el.innerHTML = `${top}<div class="cx-empty">No sales in the last ${span} days.</div>`; bind(); return; }
    const n = cs.length, sty = getComputedStyle(el), ph = el.clientWidth < 560;
    const W = Math.max(270, Math.min(1100, Math.round(el.clientWidth - parseFloat(sty.paddingLeft) - parseFloat(sty.paddingRight)) || 640));
    const L = ph ? 38 : 46, R = 6, T = 10, HM = ph ? 190 : 250, H = T + HM + 22;
    const pw = W - L - R, cw = pw / n, X = (i) => L + cw * (i + 0.5), bw = Math.max(1.6, Math.min(22, cw * 0.7)), f1 = (v) => v.toFixed(1);
    const sc = E.niceTicks(0, Math.max(1, ...cs.map((x) => Math.max(x.c, x.ma))) * 1.08, ph ? 4 : 5), Y = (v) => T + HM * (1 - (v - sc.bot) / (sc.top - sc.bot)), k = E.kNum;
    const md = (d) => new Date(`${d}T00:00:00`).toLocaleDateString("en-US", { month: "short", day: "numeric" });
    const step = Math.max(1, Math.ceil(n / (ph ? 4 : 7))), xs = cs.map((_, i) => i).filter((i) => i % step === 0 && n - 1 - i >= step * 0.6).concat(n - 1);
    const grid = sc.ticks.filter((v) => v >= sc.bot && v <= sc.top).map((v) => `<line x1="${L}" x2="${W - R}" y1="${f1(Y(v))}" y2="${f1(Y(v))}" class="cx-grid${v ? "" : " zero"}"/><text x="${L - 6}" y="${f1(Y(v) + 3.5)}" text-anchor="end" class="cx-ax">${k(v)}</text>`).join("")
      + xs.map((i) => `<text x="${f1(i === n - 1 ? Math.min(X(i), W - R) : X(i))}" y="${H - 6}" text-anchor="${i === n - 1 && X(i) > W - R - 24 ? "end" : "middle"}" class="cx-ax">${md(cs[i].d)}</text>`).join("");
    const bars = cs.map((x, i) => { let acc = 0; return x.parts.map((v, si) => { if (!v) return ""; const y1 = Y(acc + v), y2 = Y(acc); acc += v;
      return `<rect x="${f1(X(i) - bw / 2)}" y="${f1(y1)}" width="${f1(bw)}" height="${f1(Math.max(0.8, y2 - y1))}" fill="${SHOP_COL[si % SHOP_COL.length]}" class="cx-bar"/>`; }).join(""); }).join("");
    const ma = `<polyline points="${cs.map((x, i) => `${f1(X(i))},${f1(Y(x.ma))}`).join(" ")}" class="cx-ma-halo"/><polyline points="${cs.map((x, i) => `${f1(X(i))},${f1(Y(x.ma))}`).join(" ")}" class="cx-ma"/>`;
    const hits = cs.map((_, i) => `<rect x="${f1(L + cw * i)}" y="${T}" width="${f1(cw)}" height="${HM}" class="cx-hit" data-i="${i}"/>`).join("");
    const cv = cs.map((x) => x.c), sum = cv.reduce((a, b) => a + b, 0), hiI = cv.indexOf(Math.max(...cv)), loI = cv.indexOf(Math.min(...cv));
    const sgn = (v) => (v > 0 ? "+" : v < 0 ? "−" : "");
    const stat = (t, v, s = "") => `<div><small>${t}</small><b>PHP ${peso(v)}</b>${s ? `<i>${esc(s)}</i>` : ""}</div>`;
    el.innerHTML = `${top}
      <div class="cx-stats">${stat(`TOTAL · ${span} DAYS`, sum)}${stat("DAILY AVERAGE", sum / n, `${E.many(n, "day")} with sales`)}${stat("BEST DAY", cv[hiI], mdy(cs[hiI].d))}${stat("LOWEST DAY", cv[loI], mdy(cs[loI].d))}</div>
      <div class="cx-keys">${shops.map((o, si) => `<span><i style="background:${SHOP_COL[si % SHOP_COL.length]}"></i>${esc(o.code)} <b>PHP ${peso(cs.reduce((t, x) => t + x.parts[si], 0))}</b></span>`).join("")}<span><i class="ln"></i>7-day average (trend)</span></div>
      <svg class="cx-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="Daily sales of all the stores, last ${span} days">${grid}<rect class="cx-sel" x="0" y="${T}" width="${f1(cw)}" height="${HM}" visibility="hidden"/>${bars}${ma}${hits}</svg>
      <div class="cx-ohlc" id="cxOhlc"></div>`;
    const show = (i) => {
      const x = cs[i], c = x.o == null ? null : x.c - x.o, p = x.o ? (c / x.o) * 100 : 0, cl = c == null || c >= 0 ? "up" : "dn";
      $("#cxOhlc", el).innerHTML = `<b class="cx-d">${esc(new Date(`${x.d}T00:00:00`).toLocaleDateString("en-US", { weekday: "short" }).toUpperCase())} · ${esc(mdy(x.d))}</b>
        <span><small>SALES</small><em>PHP ${peso(x.c)}</em></span>${c == null ? "" : `<span><small>VS SALES DAY BEFORE</small><em class="${cl}">${c >= 0 ? "▲" : "▼"} ${peso(Math.abs(c))}${x.o ? ` (${sgn(p)}${Math.abs(p).toFixed(1)}%)` : ""}</em></span>`}<span><small>7-DAY AVERAGE</small><em class="ma">PHP ${peso(x.ma)}</em></span>
        <div class="cx-split">${shops.map((o, si) => `<span><i style="background:${SHOP_COL[si % SHOP_COL.length]}"></i>${esc(o.code)} PHP ${peso(x.parts[si])}</span>`).join("")}</div>`;
      const sel = $(".cx-sel", el); sel.setAttribute("x", f1(L + cw * i)); sel.setAttribute("visibility", "visible");
    };
    $$(".cx-hit", el).forEach((r) => { r.onclick = () => show(+r.dataset.i); r.onpointerenter = (ev) => { if (ev.pointerType === "mouse") show(+r.dataset.i); }; });
    bind(); show(n - 1);
  };
  // 3.99.536: the same chart on the Dashboard, for the Director only (all the active stores)
  E.storeFlowBox = async (el) => {
    if (!el || !isAdmin() || !E.hasModule("outlets")) return el?.remove();
    const { data } = await sb.from("outlets").select("*").eq("status", "active").order("code");
    if (!el.isConnected) return;
    if (!data?.length) return el.remove();
    storeFlow(el, data).catch(() => el.remove());
  };
  // 3.99.434: the candle chart of the month's daily sales (days up to today in this month)
  const dayCandles = (sales, m, title, stores = []) => {
    const dim = new Date(+m.slice(0, 4), +m.slice(5, 7), 0).getDate(), n = m === monthNow() ? Math.min(dim, +today().slice(8, 10)) : dim;
    const key = (i) => `${m}-${String(i).padStart(2, "0")}`, mon = new Date(+m.slice(0, 4), +m.slice(5, 7) - 1, 1).toLocaleDateString("en-US", { month: "short" });
    const vals = [], empty = [], labels = [];
    const tips = [], codes = new Map(stores.map((o) => [o.id, o.code]));
    for (let i = 1; i <= n; i++) { const r = sales.filter((x) => x.sale_date === key(i)); vals.push(sum(r, "total")); empty.push(!r.length); labels.push(`${mon} ${i}`);
      const ids = [...new Set(r.map((x) => x.outlet_id))]; // 3.99.448: a day of more than one store: each store's part
      tips.push(ids.length > 1 ? ids.map((id) => `${codes.get(id) || "Store"} PHP ${peso(sum(r.filter((x) => x.outlet_id === id), "total"))}`).join(" + ") : ""); }
    return vals.some((v) => v > 0) ? E.candles(vals, { labels, empty, tips, title, sub: E.monthText(m) }) : "";
  };
  // 3.99.437: each store's net sales this month, side by side (green on / above the stores' average, red below)
  const storeBars = (act, m) => {
    if (act.length < 1) return "";
    const top = Math.max(1, ...act.map((r) => r.net)), avg = act.reduce((s, r) => s + r.net, 0) / act.length;
    return `<div class="cdl stb"><div class="cdl-h"><b>Store Sales</b><small>${esc(E.monthText(m))}</small><span class="cdl-key"><span><i class="up"></i>Above</span><span><i class="dn"></i>Below</span></span></div>
      ${[...act].sort((a, b) => b.net - a.net).map((r) => `<a class="stb-row" href="#outlet/${esc(r.o.id)}"><b>${esc(r.o.code)}</b><span class="stb-bar"><i class="${r.net >= avg ? "up" : "dn"}" style="width:${Math.max(2, (r.net / top) * 100)}%"></i></span><em>PHP ${peso(r.net)}</em><small>Today PHP ${peso(r.today)}</small></a>`).join("")}
      ${act.length > 1 ? `<div class="stb-row stb-tot"><b>TOTAL</b><span></span><em>PHP ${peso(act.reduce((s, r) => s + r.net, 0))}</em><small>Today PHP ${peso(act.reduce((s, r) => s + r.today, 0))}</small></div>` : ""}</div>`;
  };
  const kpi = (k, v, cls = "") => `<div class="ol-kpi ${cls}${num(v) < 0 ? " neg" : ""}"><small>${esc(k)}</small><b>PHP ${peso(v)}</b></div>`;

  // ---------- Outlets: the list of the shops ----------
  V.outlets = async () => {
    E.shell("outlets", "Stores", `<div id="olBody">${busy()}</div>`);
    const here = E.stillHere();
    const { data: outlets, error } = await sb.from("outlets").select("*").order("code");
    if (!here()) return;
    if (error) { $("#olBody").innerHTML = missing(error) ? needSql : `<div class="empty">${esc(E.whyText(error))}</div>`; return; }
    const m = monthNow(), netAsk = Promise.all([netBills(), netConns()]), cashAsk = isAdmin() ? sb.rpc("store_cash_list").then((r) => r.data || [], () => []) : []; // 3.99.917
    let mm = { sales: [], exps: [], pays: [] }, mmOk = true;
    // 3.99.705: the last sales day of each shop: a shop with no sales after the end of a month is hidden as CLOSED
    // 3.99.751: asked together with the month's money, not after it (one wait less)
    const lastDays = Promise.all(outlets.map((o) => Promise.resolve(sb.from("outlet_sales").select("sale_date").eq("outlet_id", o.id).order("sale_date", { ascending: false }).limit(1))
      .then((r) => [o.id, String(r.data?.[0]?.sale_date || "").slice(0, 10)], () => [o.id, ""])));
    try { mm = await monthMoney(outlets, m); } catch (e) { mmOk = false; console.warn(e); }
    const lastSale = new Map(await lastDays), [netAll, connAll] = await netAsk, netOf = (id) => netNow((connAll || []).filter((c) => c.outlet_id === id), (netAll || []).filter((b) => b.outlet_id === id)), onHand = new Map((await cashAsk).filter((r) => r.start_day).map((r) => [r.id, num(r.balance)]));
    if (!here()) return;
    const all = outlets.map((o) => { const x = { o, ...shopMoney(o, mm) }; if (onHand.has(o.id)) x.drawer = onHand.get(o.id); x.gone = goneSince(o, lastSale.get(o.id), !mmOk || mm.sales.some((s) => s.outlet_id === o.id)); return x; });
    const rows = all.filter((r) => !r.gone), gone = all.filter((r) => r.gone);
    const act = rows.filter((r) => r.o.status === "active");
    const card = (r) => {
      const rs = rentState(r.o, r.exps, m), off = !!r.gone, live = false; // 3.99.708: no OPEN / CLOSED chip
      return `<a class="ol-card${off ? " closed" : ""}" href="#outlet/${esc(r.o.id)}"><div class="ol-card-micro" aria-hidden="true">${Array.from({ length: 6 }, () => `<span>EMON OVERRUNS</span><span>${esc(bidText(r.o))}</span><span>${esc(r.o.code)}</span>`).join("")}</div>
          <div class="ol-card-top">${cardSeal(r.o)}<div class="ol-card-h">${storeLogo(r.o)}<div><div class="ol-code-row"><b class="ol-code">${esc(r.o.code)}</b><span class="ol-rk" data-oid="${esc(r.o.id)}"></span></div><small class="ol-bid">${esc(bidText(r.o))}</small><span>${esc(r.o.name !== r.o.code ? r.o.name : "")}</span></div></div>
          <div class="ol-card-s">${off ? E.pill("closed", `CLOSED${r.gone.since ? ` · ${dDay(r.gone.since)}` : ""}`) : rentPill(rs) + ((n) => netPill(n.last, n.conn))(netOf(r.o.id))}</div>
          ${r.o.address ? `<div class="ol-card-a">${ic("pin")} ${esc(r.o.address)}</div>` : ""}
          ${hoursOf(r.o) && !off ? `<div class="ol-card-t">${ic("clock")}<span class="ol-hours" data-oid="${esc(r.o.id)}">${esc(hoursOf(r.o))}</span>${live ? `<span class="ol-live st-${live.k}" data-oid="${esc(r.o.id)}">${cardLive(r.o)}</span>` : ""}</div>` : ""}
          </div>
          <div class="ol-card-n"${r.hasActivity ? "" : " hidden"}><div><small>Today</small><b>PHP ${peso(r.today)}</b></div><div><small>Net Sales</small><b>PHP ${peso(r.net)}</b></div><div><small>Expenses</small><b>PHP ${peso(r.op)}</b></div>
            <div><small>Cash Out</small><b>PHP ${peso(r.cash)}</b></div><div><small>Cash Balance</small><b>PHP ${peso(r.drawer)}</b></div><div class="bal${r.pool < 0 ? " neg" : ""}"><small>Net Balance</small><b>PHP ${peso(r.pool)}</b></div></div></a>`;
    };
    $("#olBody").innerHTML = `
      <!-- 3.99.650: no money boxes at the top of the Stores page -->
      ${S.hideMoney && !isAdmin() ? "" : `${isAdmin() ? `<section class="box cx" id="olFlow"><h3>Emon Overruns Retail Store</h3>${busy()}</section>` : ""}${storeBars(act, m)}`}
      ${isAdmin() ? `<nav class="os-tiles" aria-label="Store actions"><button type="button" class="os-tile main" id="olNew">${ic("plus")}<span>Add Store</span></button><a class="os-tile" href="#storestock">${ic("box")}<span>Stock and Accounts</span></a><a class="os-tile" href="#storecash">${ic("wallet")}<span>Cash Accounts</span></a>${E.S.mainDirector ? `<a class="os-tile" href="#salescheck">${ic("check")}<span>Verify Sales</span></a>` : ""}</nav>` : ""}
      <div class="ol-cards">${rows.length ? rows.map(card).join("") : `<div class="empty">${isAdmin() ? (gone.length ? "Every store is closed. See <b>Closed Stores</b> below." : "No store yet. Press <b>Add Store</b>: it gets SHOP-1.") : gone.length ? "Your store is closed." : "No store is assigned to you yet. EMON HASAN assigns you on the store's page."}</div>`}</div>
      ${gone.length ? `<details class="ol-gone"><summary>${ic("lock")} Closed Stores <em>${gone.length}</em><small>Hidden · records kept</small></summary><div class="ol-cards">${gone.map(card).join("")}</div></details>` : ""}`;
    rankCards($("#olBody"), m);
    if (isAdmin()) storeFlow($("#olFlow"), act.map((r) => r.o)).catch(() => {}); // 3.99.500 · 3.99.536: the Director only
    sb.from("outlet_day_hours").select("*").eq("day", today()).then(({ data }) => (data || []).forEach((h) => { // 3.99.204: today's hours
      const o = outlets.find((x) => x.id === h.outlet_id); if (!o) return;
      o._today = h;
      const hs = document.querySelector(`#olBody .ol-hours[data-oid="${h.outlet_id}"]`), lv = document.querySelector(`#olBody .ol-live[data-oid="${h.outlet_id}"]`);
      if (hs) hs.innerHTML = `Today ${esc(todayText(o))}`; // 3.99.226: no "changed" word
      const s2 = storeNow(o); if (lv && s2) { lv.className = `ol-live st-${s2.k}`; lv.innerHTML = cardLive(o); }
    }), () => {});
    // 3.99.202: the store now on each card, counting by itself (every 30 seconds while the list is open)
    const tick = setInterval(() => {
      const els = $$("#olBody .ol-live");
      if (!els.length) { clearInterval(tick); return; }
      els.forEach((el) => { const o = outlets.find((x) => x.id === el.dataset.oid), s = o && storeNow(o); if (s) { el.className = `ol-live st-${s.k}`; el.innerHTML = cardLive(o); } });
    }, 30000);
    sb.from("outlet_closures").select("outlet_id").eq("day", today()).eq("status", "approved").then(({ data }) => (data || []).forEach((c) => {
      const h = document.querySelector(`#olBody .ol-card[href="#outlet/${c.outlet_id}"] .ol-card-h`);
      if (h && !h.querySelector(".nwd-pill")) h.insertAdjacentHTML("beforeend", `<span class="nwd-pill">${E.pill("overdue", "CLOSED TODAY")}</span>`);
      const o = outlets.find((x) => x.id === c.outlet_id), lv = document.querySelector(`#olBody .ol-live[data-oid="${c.outlet_id}"]`);
      if (o) o._closed = true;
      if (o && lv) { lv.className = "ol-live st-closed"; lv.innerHTML = cardLive(o); }
    }), () => {});
    if ($("#olNew")) $("#olNew").onclick = () => editOutlet(null, outlets.length, nextCode(outlets));
    E.setRecords(`Stores: ${rows.length}${gone.length ? ` · ${gone.length} closed` : ""}`);
  };

  // ---------- add or change a shop ----------
  async function editOutlet(o, count = 0, code = "") {
    const v = (k, d = "") => esc(o?.[k] ?? d);
    const m = E.modal(o ? `${o.code} · Edit Store Details` : `Add Store · ${code || `SHOP-${count + 1}`}`, `<div class="formgrid ol-form shop-details-form">
        ${o?.branch_id ? `<div class="span2"><label>Branch ID</label><input value="${esc(String(o.branch_id).replace(/^EO-/, ""))}" readonly class="ro" title="Made by the system, never changed"></div>` : ""}
        <div><label for="olCode">Branch Code</label><input id="olCode" maxlength="30" value="${esc(o ? o.code : code || `SHOP-${count + 1}`)}" readonly class="ro" title="Given by the system"></div>
        <div><label for="olName">Store Name *</label><input id="olName" maxlength="120" value="${v("name", "RETAIL OUTLET")}" required></div>
        <div class="span2"><label for="olAddr">Address</label><input id="olAddr" maxlength="300" value="${v("address")}"></div>
        <div class="span2"><label for="olMap">Google Maps Location <button type="button" class="linkbtn" id="olMapTry">Check on Google Maps</button></label><input id="olMap" maxlength="1000" data-case="keep" placeholder="Paste the Google Maps link of the store" value="${v("map_url")}"></div>
        <div><label for="olOpen">Opens at</label><input id="olOpen" type="time" step="300" value="${esc(to24(o?.opens) || (o ? "" : "09:00"))}"></div>
        <div><label for="olClose">Closes at</label><input id="olClose" type="time" step="300" value="${esc(to24(o?.closes) || (o ? "" : "21:00"))}"></div>
        <div><label for="olRent">Monthly Rental</label><input id="olRent" type="number" min="0" step="0.01" value="${v("monthly_rent", "0")}"></div>
        <div><label for="olDay">Rent due day (1–31)</label><input id="olDay" type="number" min="1" max="31" value="${v("rent_day")}"></div>
        <div class="span2"><label for="olNote">Notes</label><textarea id="olNote" rows="2" maxlength="1000">${v("notes")}</textarea></div>
        ${o ? "" : `<div class="span2"><label for="olLease">Contract of Lease (photos of its pages or a PDF; the pages are saved as one document)</label><input id="olLease" type="file" accept="image/*,application/pdf" multiple></div>`}
      </div>`, `<button type="button" class="btn" data-x>Cancel</button><button type="button" class="btn primary" id="olSave">${ic("check")} Save</button>`, { wide: true });
    $("[data-x]", m.el).onclick = () => m.close();
    if ($("#olMapTry", m.el)) $("#olMapTry", m.el).onclick = () => { const u = $("#olMap", m.el).value.trim(), ad = $("#olAddr", m.el).value.trim(); window.open(u || `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(ad || "")}`, "_blank", "noopener"); };
    $("#olSave", m.el).onclick = async (e) => {
      const row = { code: $("#olCode", m.el).value.trim().toUpperCase(), name: $("#olName", m.el).value.trim().toUpperCase(), address: $("#olAddr", m.el).value.trim().toUpperCase() || null,
        opens: hourText($("#olOpen", m.el).value) || null, closes: hourText($("#olClose", m.el).value) || null, monthly_rent: num($("#olRent", m.el).value),
        rent_day: Number($("#olDay", m.el).value) || null, notes: $("#olNote", m.el).value.trim() || null }; // 3.99.714: no Open / Closed option (a store without sales is hidden by itself)
      const mapUrl = $("#olMap", m.el)?.value.trim() || null;
      if (mapUrl && !/^https:\/\/([a-z0-9-]+\.)*(google\.[a-z.]+|goo\.gl|maps\.app\.goo\.gl)\//i.test(mapUrl)) return toast("Paste a Google Maps link (https://maps.google.com/… or https://maps.app.goo.gl/…).", true);
      if (mapUrl || o?.map_url) row.map_url = mapUrl;
      if (!row.code || !row.name) return toast("Enter the store name.", true);
      if (!$("#olRent", m.el).reportValidity() || !$("#olDay", m.el).reportValidity()) return;
      e.target.disabled = true;
      let r = o ? await sb.from("outlets").update(row).eq("id", o.id).select().single() : await sb.from("outlets").insert(row).select().single();
      if (r.error && "map_url" in row && /map_url|schema cache|PGRST204/i.test(r.error.message || "")) { // the map needs SQL 137: the rest is saved
        delete row.map_url; toast("Saved without the map link: server update 137 is missing.", true);
        r = o ? await sb.from("outlets").update(row).eq("id", o.id).select().single() : await sb.from("outlets").insert(row).select().single();
      }
      e.target.disabled = false;
      if (r.error) return fail(r.error, /duplicate|unique/i.test(r.error.message) ? `The code ${row.code} is already used.` : "Could not save the store");
      const lease = o ? [] : Array.from($("#olLease", m.el)?.files || []);
      // 3.99.649: a new store starts with no Store Account: the Director chooses it (Store Account window)
      m.close(); toast(o ? "Store saved." : `${row.code} added. Choose its Store Account on the store page.`);
      if (lease.length) await saveLease(r.data, lease);
      location.hash = "outlet/" + r.data.id; if (o) E.route();
    };
  }

  // ---------- a shop's profile ----------
  // 3.99.224: leaving the page closes an open INFO sheet
  window.addEventListener("hashchange", () => { document.querySelectorAll("body > .os-info").forEach((x) => x.remove()); document.body.classList.remove("os-info-open"); });
  V.outlet = async (id, month) => {
    E.shell("outlets", "Stores", `<div id="olBody">${busy()}</div>`);
    const here = E.stillHere();
    // 3.99.619: an employee sees only the LAST 7 DAYS of the shop (no other month, no monthly statement)
    const week = !isAdmin(), since = week ? E.isoDay(new Date(Date.now() - 6 * 864e5)) : "";
    const m = !week && /^\d{4}-\d{2}$/.test(month || "") ? month : monthNow();
    const first = week ? `${since.slice(0, 7)}-01` : `${m}-01`, last = week ? today() : monthEnd(m);
    // everything that needs only the store's id is asked together with the store
    const byId = Promise.all([
      sb.from("outlet_staff").select(STAFF_SEL).eq("outlet_id", id).then((r) => r.data || []),
      sb.from("outlet_sales").select("*").eq("outlet_id", id).gte("sale_date", first).lte("sale_date", last).order("sale_date", { ascending: false }).then((r) => r.data || []),
      sb.from("outlet_expenses").select("*").eq("outlet_id", id).gte("exp_date", first).lte("exp_date", last).order("exp_date", { ascending: false }).then((r) => r.data || []),
      sb.from("outlet_closures").select("*").eq("outlet_id", id).gte("day", first < today() ? first : today()).order("day").limit(120).then((r) => (r.error ? null : r.data || []), () => null),
      sb.from("outlet_day_hours").select("*").eq("outlet_id", id).eq("day", today()).maybeSingle().then((r) => (r.error ? undefined : r.data), () => undefined),
      E.attachmentsOf("outlet", id).catch(() => []), // 3.99.119: the shop's documents
      // 3.99.747: an employee changes a saved report by a request (SQL 316); null = that update is not on the server yet
      sb.from("sale_edits").select("sale_id, request_no").eq("status", "waiting").eq("outlet_id", id).then((r) => (r.error ? null : r.data || []), () => null),
      Promise.all([netBills(id), isAdmin() ? netConns(id) : [], isAdmin() ? rentBefore(id) : 0]), // 3.99.882, 3.99.926
      // 3.99.917: the Cash Account of the store (SQL 365); null = not for this login, or not on the server yet
      isAdmin() ? sb.rpc("store_cash_list").then((r) => (r.data || []).find((x) => x.id === id) || null, () => null) : null,
      // the cash each month starts with, from the Cash Account: Cash Balance goes on from the month before
      Promise.all([...new Set([first.slice(0, 7), m])].map((x) => sb.rpc("store_cash_open", { p_outlet: id, p_month: `${x}-01` }).then((r) => [x, r.data || null], () => [x, null])))]);
    byId.catch(() => {}); // the page can close before it is read
    // 3.99.871: the checks and the files of the days are asked as soon as the days are in, not after the monthly statement
    const inWin = (d) => !week || d >= since;
    const ofDays = byId.then(([, sales, exps]) => {
      const sl = sales.filter((r) => inWin(r.sale_date)).map((r) => r.id), all = [...sl, ...exps.filter((r) => inWin(r.exp_date)).map((r) => r.id)];
      return Promise.all([
        sl.length ? sb.from("sales_checks").select("sale_id, status, reason").in("sale_id", sl).then((r) => (r.error ? [] : r.data || []), () => []) : [],
        all.length ? sb.from("attachments").select("*").in("owner_type", ["outlet_sales", "outlet_expense"]).in("owner_id", all).order("created_at", { ascending: false }).then((r) => r.data || []) : []]);
    });
    ofDays.catch(() => {});
    const { data: o, error } = await sb.from("outlets").select("*").eq("id", id).maybeSingle();
    if (!here()) return;
    if (error || !o) { $("#olBody").innerHTML = error && missing(error) ? needSql : `<div class="empty">This store was not found. <a href="#outlets">Back to Stores</a></div>`; return; }
    const mine = !!S.hideMoney && !isAdmin();
    const [[st, sales, exps, clos, dayH, docs, asks, [nets, conns, rentWas], cashAcc, opens], soaMonths, payRows, cust] = await Promise.all([
      byId,
      week ? [] : statementMonths(o, mine),
      o.customer_id && !mine ? sb.from("payments_received").select("id, receipt_no, paid_date, amount, customer_id").eq("customer_id", o.customer_id).gte("paid_date", first).lte("paid_date", last).order("paid_date", { ascending: false }).then((r) => r.data || [], () => []) : [],
      o.customer_id && !mine ? sb.from("customers").select("id, first_name, middle_name, last_name, account_no").eq("id", o.customer_id).maybeSingle().then((r) => r.data, () => null) : null]);
    if (!here()) return;
    const pays = acctPays(o, payRows); // 3.99.642: the payments of the shop's customer account
    o._closed = (clos || []).some((c) => c.day === today() && c.status === "approved"); // 3.99.196: an approved non-working day
    o._today = dayH || null; o._dayHoursOk = dayH !== undefined; // 3.99.204: today's hours (late open / early close)
    // 3.99.175: an employee without "13 See Balances & History": only the sales and expenses he or she recorded (with their
    // amounts); no totals, balance, customer account or monthly statement
    if (mine) { const me = E.meId(); sales.splice(0, sales.length, ...sales.filter((r) => r.created_by === me)); exps.splice(0, exps.length, ...exps.filter((r) => r.created_by === me)); }
    const sales7 = sales.filter((r) => inWin(r.sale_date)), exps7 = exps.filter((r) => inWin(r.exp_date)), pays7 = pays.filter((r) => inWin(r.paid_date));
    const peso = mine ? (n) => Number(n || 0).toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : E.peso;
    const [checks, files] = await ofDays;
    if (!here()) return;
    const openOf = new Map(mine ? [] : opens), open = openOf.get(m) || null;
    const { net, out, paid, cash, drawer: drawerM, pool, op: opCost, used: usedM } = monthTotals(sales7, exps7, pays7);
    const hasActivity = Boolean(sales7.length || exps7.length || pays7.length);
    const rs = mine || week ? { k: "none" } : rentState(o, exps.filter((r) => r.exp_date.startsWith(m)), m, rentWas), edit = canEdit();
    const inet = netNow(conns, nets), ns = inet.state; // 3.99.927: the connection and its last bill
    const byPay = PAY.map(([k, l]) => [l, sum(sales7, k)]).filter(([, v]) => v > 0);
    const period = week ? "Last 7 Days" : E.monthText(m), inP = week ? "in the last 7 days" : "this month";
    const filesOf = (oid) => files.filter((f) => f.owner_id === oid);
    const photoBtn = (oid) => filesOf(oid).length ? `<button type="button" class="btn small" data-files="${esc(oid)}" title="View uploaded image" aria-label="View uploaded image">${ic("eye")} View</button>` : "";
    const del = () => ""; // 3.99.262: no delete on the shop's records (the Director edits them; the paper says CORRECTED: 3.99.664, a main change only)

    // 3.99.153: the shop page in a new layout: the head, 4 boxes, the buttons, and tabs (Daily Sales · Expenses & Cash Out ·
    // Employees · Documents). Daily Sales is a day by day table: sales, the day's expenses, cash out, cash left.
    // 3.99.744: VERIFIED / WAITING / REJECTED on the day's sales; a rejected report is corrected by the store once more
    const checkOf = new Map((checks || []).map((c) => [c.sale_id, c]));
    const checkMark = (r) => { const c = r && checkOf.get(r.id); return c ? `<span class="sc-st">${checkPill(c)}${c.status === "rejected" && c.reason ? `<small>${esc(c.reason)}</small>` : ""}</span>` : ""; };
    const asking = (r) => asks?.find((a) => a.sale_id === r?.id);
    const askMark = (r) => (r && asking(r) ? `<span class="sc-st">${E.pill("pending", "EDIT WAITING")}</span>` : "");
    const canAsk = (r) => (asks ? edit && !asking(r) : checkOf.get(r.id)?.status === "rejected");
    const tools = (tbl, r) => `<span class="ol-tools">${photoBtn(r.id)}${tbl === "outlet_sales" ? (isAdmin() || canAsk(r) ? `<button type="button" class="btn small" data-esale="${esc(r.id)}" title="Edit sales" aria-label="Edit sales">${ic("edit")}${isAdmin() ? "" : " Edit"}</button>` : "") : isAdmin() && !/^COL-\d/.test(r.note || "") ? `<button type="button" class="btn small" data-eexp="${esc(r.id)}" title="${isAdmin() ? "Edit" : "Correct (one time)"}">${ic("edit")}</button>` : ""}${del(tbl, r.id)}</span>`;
    const dayOf = (d, k) => sum(exps.filter((x) => x.exp_date === d && x.kind === k), "amount");
    // 3.99.220: CASH BALANCE goes on to the next day: the cash left of yesterday + today's sales − the daily operation cost − the cash out
    const days = [...new Set([first.slice(0, 7), m])].flatMap((mm) => chainDays(sales.filter((r) => r.sale_date.startsWith(mm)), exps.filter((r) => r.exp_date.startsWith(mm)), openOf.get(mm)))
      .filter((x) => inWin(x.dt)).reverse().map((x) => ({ ...x, d: x.dt }));
    const prevOf = (date) => prevLeft(sales, exps, date, openOf.get(date.slice(0, 7)));
    const cashNow = days[0]?.dt.startsWith(m) ? days[0].left : open ? num(open.amount) : days[0]?.left ?? 0;
    const drawer = open ? cashNow : drawerM; // 3.99.917: with the cash of the month before
    const dEx = sum(days, "ex"), dCo = sum(days, "co");
    const pc = (v) => (num(v) ? peso(v) : "");
    const narrow = matchMedia("(max-width: 640px)").matches; // 3.99.298: a phone: the row's buttons under ⋯
    const salesTab = days.length ? `<div class="grid-scroll"><table class="os-t os-days"><thead><tr><th>DATE</th><th class="num os-prev">YESTERDAY CASH</th><th class="num"><span class="d-l">TOTAL SALES</span><span class="d-s">SALES</span></th><th class="num">EXPENSES</th><th class="num">CASH OUT</th><th class="num">CASH BALANCE</th><th></th></tr></thead><tbody>
        ${days.map((x) => `<tr class="os-day" data-dayrow="${esc(x.d)}"><td${num(x.prev) ? ` title="+ PHP ${peso(x.prev)} from yesterday"` : ""}><b class="d-l">${esc(mdy(x.d))}</b><b class="d-s">${esc(new Date(x.d + "T00:00:00").toLocaleDateString("en-US", { month: "short", day: "2-digit" }).toUpperCase())}</b>${checkMark(x.r)}${askMark(x.r)}</td><td class="num os-prev">${pc(x.prev)}</td><td class="num" data-label="Sales"><b class="os-in">${peso(x.t)}</b>${x.r?.pcs_sold != null ? `<small class="os-pcs">${pcs(x.r.pcs_sold)} pcs</small>` : ""}</td><td class="num" data-label="Expenses">${peso(x.ex)}</td><td class="num" data-label="Cash out">${peso(x.co)}</td><td class="num" data-label="Cash Balance"><b class="${x.left < 0 ? "os-neg" : ""}">${peso(x.left)}</b></td><td class="os-actc"><details class="os-act${isAdmin() ? "" : " two"}"${narrow && isAdmin() ? "" : " open"}><summary aria-label="Actions">⋯</summary><span class="ol-tools"><button type="button" class="btn small" data-day="${esc(x.d)}" title="Day Report">${ic("print")}</button>${x.r ? tools("outlet_sales", x.r) : isAdmin() ? `<button type="button" class="btn small" data-addsale="${esc(x.d)}" title="Add this day's sales">${ic("plus")} Sales</button>` : ""}${isAdmin() ? `<button type="button" class="btn small danger" data-delday="${esc(x.d)}" title="Delete this day">${ic("trash")}</button>` : ""}</span></details></td></tr>`).join("")}</tbody>
        <tfoot><tr><td>TOTAL</td><td class="os-prev"></td><td class="num" data-label="Sales">${peso(net)}</td><td class="num" data-label="Expenses">${peso(dEx)}</td><td class="num" data-label="Cash out">${peso(dCo)}</td><td class="num" data-label="Cash Balance">${peso(cashNow)}</td><td></td></tr></tfoot></table></div>`
      : empty(`No sales recorded ${inP}.`);
    const xps = exps7.filter((r) => r.kind !== "cashout"), cos = exps7.filter((r) => r.kind === "cashout");
    const expTab = xps.length ? `<div class="grid-scroll"><table class="os-t"><thead><tr><th>DATE</th><th>TYPE</th><th>PAID TO / NOTE</th><th class="num">AMOUNT</th><th></th></tr></thead><tbody>
        ${xps.map((r) => `<tr><td><b>${esc(mdy(r.exp_date))}</b></td><td><span class="os-kind k-${esc(r.kind)}">${esc(KIND[r.kind] || r.kind)}</span></td><td>${esc(payNote(r))}</td><td class="num"><b>${peso(r.amount)}</b></td><td>${tools("outlet_expenses", r)}</td></tr>`).join("")}</tbody>
        <tfoot><tr><td colspan="3">TOTAL EXPENSES</td><td class="num">${peso(out)}</td><td></td></tr></tfoot></table></div>`
      : empty(`No expense ${inP}.`);
    const cashTab = cash > 0 ? `<div class="grid-scroll"><table class="os-t"><thead><tr><th>DATE</th><th>CASH OUT TO</th><th>NOTE</th><th class="num">AMOUNT</th><th></th></tr></thead><tbody>
        ${sales7.filter((r) => nonCash(r) > 0).map((r) => `<tr class="os-gc"><td><b>${esc(mdy(r.sale_date))}</b></td><td><b>GCash</b></td><td>—</td><td class="num"><b class="os-co">${peso(nonCash(r))}</b></td><td></td></tr>`).join("")}
        ${cos.map((r) => `<tr><td><b>${esc(mdy(r.exp_date))}</b></td><td><b>${esc(r.payee || "—")}</b></td><td>${esc(r.note || "")}</td><td class="num"><b class="os-co">${peso(r.amount)}</b></td><td>${tools("outlet_expenses", r)}</td></tr>`).join("")}</tbody>
        <tfoot><tr><td colspan="3">TOTAL CASH OUT</td><td class="num">${peso(cash)}</td><td></td></tr></tfoot></table></div>`
      : empty(`No cash out ${inP}.`);
    const docTab = `${docs.length ? E.filesHtml(docs) : empty(`No document yet.${isAdmin() ? " Add the <b>Contract of Lease</b>." : ""}`)}
      ${isAdmin() ? `<div class="btnrow"><button type="button" class="btn small primary" id="olLeaseBtn">${ic("doc")} Contract of Lease</button><label class="btn small" for="olDocUp">${ic("upload")} Upload</label><input type="file" id="olDocUp" accept="image/*,application/pdf" multiple hidden></div>` : ""}
      ${o.notes ? `<div class="ol-sub">Notes</div><p class="ol-notes">${esc(o.notes)}</p>` : ""}`;
    const box = (cls, k, v, sub = "") => `<div class="os-kpi ${cls}"><small>${k}</small><b>PHP ${peso(v)}</b>${sub ? `<span>${sub}</span>` : ""}</div>`;
    const monthLink = (target, icon, label) => target
      ? `<a href="#outlet/${esc(id)}/${esc(target)}" aria-label="${label}, ${esc(E.monthText(target))}">${ic(icon)}</a>`
      : '<span aria-hidden="true"></span>';
    const previous = soaMonths?.find((value) => value < m);
    const next = soaMonths?.filter((value) => value > m).pop();
    const soaTab = mine || week ? "" : soaMonths?.length ? `<div class="soa-list">${soaMonths.map((x) => `<button type="button" class="ol-li soa-li" data-soa="${esc(x)}">${ic("print")}<div class="ol-li-m"><b class="mono">SOA-${esc(o.code)}-${esc(x.replace("-", ""))}</b><small>${esc(E.monthText(x))}${x === monthNow() ? " · to date" : ""}</small></div><em>Print</em></button>`).join("")}</div>` : empty(soaMonths ? "No monthly statements yet." : "Statement history could not be loaded. Refresh to try again.");
    const tabs = [["Expenses", xps.length, expTab], ["Cash Out", cos.length, cashTab], ["Employees", st.length, staffHtml(st, o)], ["Achieved", 0, `<div id="osAchTab" data-oid="${esc(o.id)}">${busy()}</div>`], ["Documents", docs.length, docTab]]; // 3.99.705: the SOA has its own button
    const act = (bid, icon, label, cls = "") => `<button type="button" class="os-tile${cls}" id="${bid}">${ic(icon)}<span>${label}</span></button>`;
    // 3.99.705: a clean set of buttons: no Add Expense (the day's operation cost is on the daily sales), Bank Deposit, Pay
    // Rent or Today's Hours (the employee's OPEN NOW / CLOSED NOW). Records is now Others; the SOA has its own button.
    const canDoor = !isAdmin() && E.hasModule("outlets") && st.some((x) => x.employees?.profile_id === E.meId());
    const doorOk = o.status !== "closed" && !o._closed && o._dayHoursOk;
    const boss = isAdmin(), tiles = [
      doorOk && canDoor ? doorTile(o) : "", // 3.99.714: OPEN NOW / CLOSED NOW, only at the shop
      edit ? act("olSale", "plus", "Add Daily Sales", " main") : "",
      cashAcc ? act("olCashAcc", "wallet", `Cash Account <small>${cashAcc.start_day ? `PHP ${peso(cashAcc.balance)}` : "Start"}</small>`) : "",
      edit && !cashAcc?.start_day ? act("olCash", "wallet", "Cash Out") : "", // 3.99.917: the Director collects in the Cash Account
      mine || week ? "" : act("olSoa", "print", `SOA${soaMonths?.length ? ` <small>${soaMonths.length} month${soaMonths.length === 1 ? "" : "s"}</small>` : ""}`),
      mine || week || !hasActivity ? "" : act("olMrep", "print", "Sales Report &amp; PNL"), // 3.99.432; 3.99.704: PNL
      !mine && (boss || E.hasModule("customers")) ? act("olAcct", "user", "Store Account") : "", // 3.99.642: the shop's own customer account
      boss || (edit && st.some((x) => x.employees?.profile_id === E.meId())) ? act("olCount", "box", "Stock Count") : "", // 3.99.740
      // 3.99.709: Pay Rent is back for the Director only, while this month's rent is not fully paid
      boss && !rs.wait && (rs.k === "unpaid" || rs.k === "overdue") ? act("olPayRent", "receipt", `Pay Rent <small>PHP ${peso(rs.left)}</small>`) : "",
      boss && (rs.wait || (rs.k === "paid" && rs.next)) ? act("olNextRent", "lock", `Next Rent <small>${dDay(rs.next)}</small>`, " is-info") : "", // 3.99.731
      boss && nets && o.status !== "closed" ? act("olNet", ns.icon, inet.conn ? `Internet <small class="nb${ns.k === "overdue" ? " os-neg" : ""}">${ns.say}</small>` : "Add Connection", ns.k === "paid" ? " is-info" : "") : "", // 3.99.882
      boss || edit ? act("olNwd", "clock", "Non-Working Days") : "",
      act("olInfo", "folder", "Others"),
      boss ? act("olEdit", "edit", "Edit Store") : ""].join("");
    const door = doorOk && (boss || canDoor) ? doorLine(o, canDoor) : "";
    $("#olBody").innerHTML = `
      <section class="os-hero">
        <div class="os-hero-top"><div class="os-logo-col">${storeLogo(o, "big")}<span class="os-rk" id="osRank" data-oid="${esc(o.id)}" data-m="${esc(m)}" hidden></span></div>
          <div class="os-hero-m"><div class="os-code-row"><span class="os-code">${esc(o.code)}</span></div><h2>${esc(o.name)}</h2>${o.address ? `<p>${ic("pin")} ${esc(o.address)}</p>` : ""}</div></div>
        <div class="os-chips"><span class="os-bid">${ic("lock")} Branch ID ${esc(bidText(o))}</span>
          ${rs.k === "none" ? "" : `<span class="r-${rs.k}">${rs.k === "paid" ? ic("check") + " " : ""}<span>${rentLine(rs).split(" · ").map((t) => `<span class="nb">${esc(t)}</span>`).join(" · ")}</span></span>`}${ns.k === "none" || o.status === "closed" ? "" : `<span class="r-${ns.k}">${ic(ns.icon)} <span><span class="nb">${ns.say}</span> · <span class="nb">${ns.text}</span></span></span>`}${o.status === "closed" ? `<span class="r-overdue">CLOSED</span>` : ""}</div>
        <div class="os-side"><div class="os-month">${week ? `<span aria-hidden="true"></span><b>${esc(period)}</b><span aria-hidden="true"></span>` : `${monthLink(previous, "back", "Previous recorded month")}<b>${esc(E.monthText(m))}</b>${monthLink(next, "next", "Next recorded month")}`}</div>
          ${storeNow(o) && o.status !== "closed" ? `<div class="os-now st-hours" id="osLive">${nowHtml(o)}</div>` : ""}</div>
      </section>
      ${o._closed ? `<div class="banner warn os-nwd">${ic("clock")} <span><b>TODAY IS A NON-WORKING DAY</b> · the store opens again tomorrow.</span></div>` : ""}
      ${mine ? `<div class="banner info os-mine">${ic("shield")} Your records only</div>` : ""}
      <nav class="os-tiles" aria-label="Store actions">${tiles}</nav>${door}
      <div class="os-kpis"${mine || !hasActivity ? " hidden" : ""}>${box("in", "Net Sales", net, byPay.map(([l, v]) => `${esc(l)} PHP ${peso(v)}`).join(" · "))}${box("out", "Expenses", opCost, "Daily operation cost")}${box("co", "Cash Out", cash, `${E.many(cos.length, "time")}`)}${box("left", "Cash Balance", drawer, open ? "In the store" : week ? "Last 7 days" : "This month")}
        <div class="os-kpi bal${pool < 0 ? " neg" : ""}"><small>Net Balance</small><b>PHP ${peso(pool)}</b><span>Used ${inP} PHP ${peso(usedM)} (rent · bank · bills · account payments)</span></div></div>
      ${mine || week || !sales.length ? "" : `<section class="os-cdl">${dayCandles(sales, m, `${o.code} · Sales Flow`)}</section>`}
      <section class="os-daily" id="osDaily"><div class="os-daily-h"><b>Daily Sales · ${esc(period)}</b>${mine || week || !hasActivity ? "" : `<button type="button" class="btn small" id="olSoa2">${ic("print")} Print</button>`}</div>${salesTab}</section>
      <section class="os-info rec-v2" id="osInfo" hidden><div class="os-info-head"><div class="rec-h">${storeLogo(o, "wp-logo")}<div><b>Others</b><small>${esc(o.code)}${o.name && o.name !== o.code ? ` · ${esc(o.name)}` : ""}</small></div></div><button type="button" class="btn small ico rec-x" id="osInfoClose" title="Close" aria-label="Close">${ic("x")}</button></div>
        <div class="tabs os-tabs rec-tabs" id="osTabs">${tabs.map(([t, n], k) => `<button type="button" class="${k ? "" : "on"}" data-t="${k}">${ic(E.tabIcon ? E.tabIcon(t) : "doc")}<span>${esc(t)}</span>${n ? `<em>${n}</em>` : ""}</button>`).join("")}</div>
        <div class="tabpanes os-panes" id="osPanes">${tabs.map(([, , html], k) => `<div data-p="${k}" class="os-pane"${k ? " hidden" : ""}>${html}</div>`).join("")}</div></section>`;
    if ($("#olAcct")) $("#olAcct").onclick = () => shopAccount(o); // 3.99.642
    if ($("#olCount")) $("#olCount").onclick = () => stockCount(o);
    $$("#osTabs button").forEach((t) => (t.onclick = () => { $$("#osTabs button").forEach((x) => x.classList.toggle("on", x === t)); $$("#osPanes > div").forEach((q) => (q.hidden = q.dataset.p !== t.dataset.t)); }));
    E.keepTab("#osTabs", "outlet:" + id);
    if ($("#olEdit")) $("#olEdit").onclick = () => editOutlet(o);
    if ($("#olLeaseBtn")) $("#olLeaseBtn").onclick = () => leaseForm(o);
    if ($("#olDocUp")) $("#olDocUp").onchange = async (e) => {
      const f = await E.uploadRecords("outlet", o.id, "other", Array.from(e.target.files || []));
      toast(f ? `${E.many(f, "file")} could not be uploaded.` : "Document saved.", !!f); E.route();
    };
    E.bindFiles($("#olBody"));
    // 3.99.636: the date starts on the first day with no sales after the last one recorded (e.g. yesterday not filled yet), else today
    const nextDay = () => { const t = today(), last = sales.reduce((x, r) => (r.sale_date > x ? r.sale_date : x), "");
      if (!last || last >= t) return t; const d = new Date(`${last}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + 1); return d.toISOString().slice(0, 10); };
    if ($("#olSale")) $("#olSale").onclick = () => saleForm(o, null, sales, prevOf, exps, m === monthNow() ? nextDay() : first);
    $$("[data-delday]").forEach((b) => (b.onclick = async (e) => { // 3.99.289: the Director deletes the whole day (SQL 148)
      e.stopPropagation(); const d = b.dataset.delday;
      if (!(await E.confirmBox(`Delete <b>${esc(mdy(d))}</b>?<br><br>Its sales, daily operation cost and cash out are all deleted. This cannot be undone.`, { title: "Delete Day", ok: "Delete", danger: true }))) return;
      const { data: n, error } = await sb.rpc("outlet_day_delete", { p_outlet: o.id, p_date: d });
      if (error) return fail(error);
      toast(`${mdy(d)} deleted (${E.many(n || 0, "record")}).`); E.route();
    }));
    $$("[data-addsale]").forEach((b) => (b.onclick = (e) => { e.stopPropagation(); saleForm(o, null, sales, prevOf, exps, b.dataset.addsale); })); // 3.99.288: a day without its sales
    $$("[data-esale]").forEach((b) => (b.onclick = () => saleForm(o, sales.find((r) => r.id === b.dataset.esale), sales, prevOf, exps, undefined, !isAdmin() && !!asks)));
    // 3.99.224: INFO: expenses, cash out, employees, achieved, documents and every month's SOA
    // the sheet goes to the top of the page while it is open (the page's slide-in would keep it under the top bar)
    const info = $("#osInfo"), home = info?.parentElement, infoClose = () => { info.hidden = true; document.body.classList.remove("os-info-open"); if (home?.isConnected) home.appendChild(info); else info.remove(); };
    if ($("#olInfo")) $("#olInfo").onclick = () => { document.body.appendChild(info); info.hidden = false; document.body.classList.add("os-info-open"); info.scrollTop = 0; };
    if ($("#osInfoClose")) $("#osInfoClose").onclick = infoClose;
    // 3.99.705: SOA: every month's statement in one window (this month prints here, another month opens that month first)
    const printNow = () => printSoa(o, m, { sales, exps, pays, net, out, cash, paid, cust, op: opCost, used: usedM, pool, drawer, staff: st, open });
    if ($("#olSoa")) $("#olSoa").onclick = () => {
      const md = E.modal(`${o.code} · SOA · Monthly Statements`, soaTab, `<button type="button" class="btn" data-x>Close</button>`);
      $("[data-x]", md.el).onclick = () => md.close();
      $$("[data-soa]", md.el).forEach((b) => (b.onclick = () => {
        const x = b.dataset.soa; md.close();
        if (x === m) { printNow(); return; }
        try { sessionStorage.setItem("eoSoaPrint", `${id}:${x}`); } catch (_) {}
        location.hash = `outlet/${id}/${x}`;
      }));
    };
    if ($("#olSoa2")) $("#olSoa2").onclick = printNow;
    if (door) bindDoor(o, canDoor, () => V.outlet(o.id, month));
    if ($("#olCashAcc")) $("#olCashAcc").onclick = () => (location.hash = `storecash/${o.id}`);
    if ($("#olCash")) $("#olCash").onclick = () => expenseForm(o, null, "cashout", m === monthNow() ? { amount: cashNow > 0 ? cashNow.toFixed(2) : "", cashNow } : { date: first });
    $$("[data-eexp]").forEach((b) => (b.onclick = () => {
      const expense = exps.find((r) => r.id === b.dataset.eexp);
      if (!expense) return;
      const d = expense.exp_date;
      const sale = sales.find((r) => r.sale_date === d);
      const suggested = expense.kind === "cashout" && sale
        ? num(sale.cash) - dayOf(d, "daily") - (dayOf(d, "cashout") - num(expense.amount))
        : null;
      if (info && !info.hidden) infoClose();
      if (expense.bill) return internetForm(o, expense);
      expenseForm(o, expense, "", { suggested });
    }));
    bindStaff($("#olBody"), "outlet", { id: o.id, label: o.code }, st);
    // the store status counts by itself (every 30 seconds while this page is open)
    const live = setInterval(() => { const el = $("#osLive"), s = storeNow(o); if (!el || !s) { clearInterval(live); return; } el.className = "os-now st-hours"; el.innerHTML = nowHtml(o); }, 30000);
    (E.outletWeekRanks || E.outletRanks)(m).then((rk) => { // 3.99.226: the rank of THIS WEEK (Monday to Sunday) under the store logo
      const el = $("#osRank"), r = rk.get(o.id);
      if (!r || !el || el.dataset.oid !== o.id) return;
      el.innerHTML = E.rankTag(r.rank); el.title = `Rank ${r.rank} of ${r.shops} stores · this week (Monday to Sunday)`; el.hidden = false;
    });
    E.achievements("outlet", o.id).then((a) => { const p = $("#osAchTab"); if (p && p.dataset.oid === o.id) p.innerHTML = E.achHtml(a, "outlet"); });
    $$("[data-del]").forEach((b) => (b.onclick = async () => {
      const [tbl, rid] = b.dataset.del.split(":");
      if (!(await E.confirmBox("Remove this record? This cannot be undone.", { title: "Remove", ok: "Remove", danger: true }))) return;
      const r = await sb.from(tbl).delete().eq("id", rid);
      if (r.error) return fail(r.error, "Could not remove"); toast("Removed."); E.route();
    }));
    $$("[data-files]").forEach((b) => (b.onclick = () => {
      const list = filesOf(b.dataset.files);
      const mm = E.modal("Files", `<div id="olFiles">${E.filesHtml(list)}</div>`, `<button type="button" class="btn" data-x>Close</button>`);
      $("[data-x]", mm.el).onclick = () => mm.close(); E.bindFiles(mm.el);
    }));
    sales.forEach((r) => E.paper(`dsr:${r.sale_date}`, () => printDay(o, r.sale_date, sales, exps, mine, prevOf(r.sale_date), st)));
    $$("[data-day]").forEach((b) => (b.onclick = (e) => { e.stopPropagation(); printDay(o, b.dataset.day, sales, exps, mine, prevOf(b.dataset.day), st); }));
    $$("[data-dayrow]").forEach((tr) => (tr.onclick = (e) => { if (!e.target.closest("button, a, label, details")) printDay(o, tr.dataset.dayrow, sales, exps, mine, prevOf(tr.dataset.dayrow), st); })); // 3.99.221: press a day: its report
    if ($("#olNwd")) $("#olNwd").onclick = () => nwdForm(o, clos, m);
    if ($("#olNextRent")) $("#olNextRent").onclick = () => rentWindow(o, rs, exps.filter((r) => r.kind === "rent" && r.exp_date.startsWith(m)));
    if ($("#olPayRent")) $("#olPayRent").onclick = () => expenseForm(o, null, "", { kind: "rent", amount: rs.left.toFixed(2), payee: "Landlord", date: m < monthNow() ? monthEnd(m) : "", note: `Rent ${E.monthText(m)}${rs.paidAmt > 0 ? " (the rest)" : ""}` });
    if ($("#olNet")) $("#olNet").onclick = () => internetWindow(o, inet, nets, conns);
    if ($("#olMrep")) $("#olMrep").onclick = () => monthReports(o, m, sales, exps); // 3.99.432
    E.setRecords(`Store: ${o.code}`);
    document.body.classList.remove("os-info-open");
    let want = ""; try { want = sessionStorage.getItem("eoSoaPrint") || ""; } catch (_) {}
    if (want === `${id}:${m}`) { try { sessionStorage.setItem("eoSoaPrint", ""); } catch (_) {} setTimeout(printNow, 200); }
  };

  // 3.99.220: the days of a month in order, each with the cash left of the day before (prev) and its own cash left
  // open (3.99.917): { from, amount } of the Cash Account: the cash in the store before the day "from"
  function chainDays(sales, exps, open = null) {
    const dayOf = (d, k) => sum(exps.filter((x) => x.exp_date === d && x.kind === k), "amount");
    let prev = 0, wait = open;
    return [...new Set([...sales.map((r) => r.sale_date), ...exps.filter((x) => x.kind === "daily" || x.kind === "cashout").map((x) => x.exp_date)])].sort()
      .map((dt) => { if (wait && dt >= wait.from) { prev = num(wait.amount); wait = null; } const r = sales.find((x) => x.sale_date === dt), t = num(r?.total), ex = dayOf(dt, "daily"), co = dayOf(dt, "cashout") + nonCash(r), x = { dt, r, t, ex, co, prev, left: prev + t - ex - co }; prev = x.left; return x; });
  }
  const prevLeft = (sales, exps, date, open = null) => {
    const month = date.slice(0, 7);
    const before = chainDays(sales.filter((r) => r.sale_date.startsWith(month)), exps.filter((r) => r.exp_date.startsWith(month)), open)
      .filter((day) => day.dt < date);
    return open && date >= open.from && !(before.at(-1)?.dt >= open.from) ? num(open.amount) : before.at(-1)?.left ?? 0;
  };

  // ---------- daily sales: the cash breakdown and the report photo ----------
  function saleForm(o, row, existing, prevOf = () => 0, exps = [], day = "", ask = false) {
    const m = E.modal(`${o.code} · ${row ? "Edit Daily Sales" : "Add Daily Sales"}`, `<div class="formgrid ol-form sales-entry-form">
        <div class="span2"><label for="osDate">Sales date</label><input id="osDate" type="date" required value="${esc(row?.sale_date || day || today())}" aria-describedby="osDateHelp">
          ${row ? "" : `<div class="os-qd" role="group" aria-label="Quick date"><button type="button" class="btn small" data-qd="0">Today</button><button type="button" class="btn small" data-qd="1">Yesterday</button></div>`}
          <small id="osDateHelp">${row ? "Expenses and cash outs stay on their own dates." : "Choose the date the sales were made."}</small><small class="os-taken" id="osTaken" hidden></small></div>
        <p class="span2 hint err" id="osSaveError" role="alert" hidden></p>
        <div><label for="osNet">Total Net Sales *</label><input id="osNet" class="os-amt os-net" type="number" min="0" step="0.01" inputmode="decimal" value="${row && num(row.total) ? esc(row.total) : ""}" placeholder="0.00"></div>
        <div><label for="os_gcash">GCash</label><input id="os_gcash" class="os-amt" type="number" min="0" step="0.01" inputmode="decimal" value="${row && num(row.gcash) ? esc(row.gcash) : ""}" placeholder="0.00"></div>
        <div${row ? " hidden" : ""}><label for="os_cash">${ic("lock")} Cash</label><input id="os_cash" class="locked" type="number" readonly tabindex="-1" value="${row ? esc(num(row.cash)) : ""}" placeholder="0.00"></div>

        ${row ? "" : `<div class="span2"><label for="osExp">Daily Operation</label><input id="osExp" class="os-amt" type="number" min="0" step="0.01" inputmode="decimal" placeholder="0.00"></div>
        <section class="span2 os-drawer" aria-label="Cash in the drawer">
          <div class="os-dr-row"><span>${ic("lock")} Cash at opening <small>left from yesterday</small></span><b id="osPrev">PHP 0.00</b></div>
          <div class="os-dr-row"><span>Cash sales today</span><b id="osDrCash">PHP 0.00</b></div>
          <div class="os-dr-row minus" id="osDrExpRow" hidden><span>Expenses and cash out today</span><b id="osDrExp">− PHP 0.00</b></div>
          <div class="os-dr-row main" role="status"><span>Cash in the drawer</span><b id="osDrShould">PHP 0.00</b></div></section>
        <div><label for="osOut">Cash Out <button type="button" class="linkbtn os-all" id="osAll">All</button></label><input id="osOut" class="os-amt" type="number" min="0" step="0.01" inputmode="decimal" placeholder="0.00"></div>
        <div><label for="osOutN">${ic("lock")} Cash Out To <button type="button" class="linkbtn" id="osOutEdit" hidden>✎ Change</button></label><input id="osOutN" maxlength="120" value="EMON HASAN" readonly class="locked"></div>
        <div class="span2 ol-left"><span>Cash Balance</span><b id="osLeft">PHP 0.00</b></div>`}
        <div class="span2 os-pcs-f"><label for="osPcs">Quantity <small>(optional)</small></label><input id="osPcs" type="number" min="0" max="1000000" step="1" inputmode="numeric" value="${row?.pcs_sold != null ? esc(row.pcs_sold) : ""}" placeholder="0"></div>
        ${row && nonCash(row) > 0 ? `<label class="span2 os-all-cash"><input type="checkbox" id="osAllCash"> Record the full sales amount as cash</label>` : ""}
        ${ask ? `<div class="span2"><label for="osWhy">Why is it changed? *</label><input id="osWhy" type="text" maxlength="300" autocomplete="off"></div>` : ""}
        ${ask ? "" : `<div class="span2"><label for="osPic">Sales Report Paper <small>(optional)</small></label><input id="osPic" type="file" accept="image/*,application/pdf" multiple></div>`}<!-- 3.99.843: open, with its Scan button in the apps -->
        <details class="span2 os-more"${row?.note ? " open" : ""}><summary>More · note</summary>
        <div><label for="osNote">Note</label><input id="osNote" maxlength="500" value="${esc(row?.note || "")}"></div></details>
      </div>`, `<button type="button" class="btn" data-x>Cancel</button><button type="button" class="btn primary" id="osSave">${ic("check")} ${ask ? "Confirm" : "Save"}</button>`, { wide: true });
    const legacyKeys = ["maya", "bank", "card", "other"];
    const legacyOther = legacyKeys.reduce((sum, key) => sum + num(row?.[key]), 0);
    const allCash = $("#osAllCash", m.el);
    const gcash = $("#os_gcash", m.el);
    const otherPayments = () => allCash?.checked ? 0 : legacyOther;
    const gcashAmount = () => allCash?.checked ? 0 : val("os_gcash");
    const total = () => val("os_cash") + gcashAmount() + otherPayments();
    const val = (id) => num($("#" + id, m.el)?.value);
    // 3.99.220: the cash left of the day before is added by itself (locked); the day's expenses and cash out already saved count too
    const dateNow = () => $("#osDate", m.el).value || today();
    const dayX = (k) => sum(exps.filter((x) => x.exp_date === dateNow() && x.kind === k), "amount");
    const prev = () => num(prevOf(dateNow()));
    const avail = () => prev() + num($("#os_cash", m.el)?.value) - dayX("daily") - dayX("cashout") - val("osExp"); // 3.99.257: GCash is not in the shop
    const show = () => {
      const net = num($("#osNet", m.el).value), gc = gcashAmount(); // 3.99.337: Cash = Net Sales − GCash (locked)
      $("#os_cash", m.el).value = (Math.max(0, net - gc - otherPayments())).toFixed(2);
      $("#os_gcash", m.el).classList.toggle("bad", gc + otherPayments() > net + 0.004);
      if ($("#osPrev", m.el)) $("#osPrev", m.el).textContent = `PHP ${peso(prev())}`;
      if ($("#osOutEdit", m.el)) $("#osOutEdit", m.el).hidden = !(val("osOut") > 0); // 3.99.338
      // 3.99.675: CASH IN THE DRAWER is worked out by itself: opening cash + cash sales − expenses and cash out (no counting)
      if ($("#osDrShould", m.el)) {
        const P = (v) => `PHP ${peso(v)}`, spent = dayX("daily") + dayX("cashout") + val("osExp"), now = avail();
        $("#osDrCash", m.el).textContent = P(num($("#os_cash", m.el).value));
        $("#osDrExpRow", m.el).hidden = !(spent > 0); $("#osDrExp", m.el).textContent = `− ${P(spent)}`;
        $("#osDrShould", m.el).textContent = P(now); $("#osDrShould", m.el).classList.toggle("neg", now < 0);
      }
      if ($("#osLeft", m.el)) { const left = avail() - val("osOut"); $("#osLeft", m.el).textContent = `PHP ${peso(left)}`; $("#osLeft", m.el).classList.toggle("neg", left < 0); }
    };
    if (allCash) allCash.onchange = () => { gcash.disabled = allCash.checked; show(); };
    $$(".os-amt", m.el).forEach((i) => (i.oninput = show)); show();
    if ($("#osOutEdit", m.el)) $("#osOutEdit", m.el).onclick = () => { const i = $("#osOutN", m.el); i.readOnly = false; i.classList.remove("locked"); i.select(); i.focus(); };
    if ($("#osAll", m.el)) $("#osAll", m.el).onclick = () => { $("#osOut", m.el).value = Math.max(0, avail()).toFixed(2); show(); };
    $("[data-x]", m.el).onclick = () => m.close();
    const errorBox = $("#osSaveError", m.el);
    const showError = (message) => { errorBox.textContent = message; errorBox.hidden = false; };
    const dateField = $("#osDate", m.el);
    // 3.99.442: FASTER ENTRY: the cursor starts in Net Sales; Enter goes to the next box and saves at the last one; Today /
    // Yesterday in one tap; a date that already has a report is told at once
    const taken = () => { const t = $("#osTaken", m.el); if (!t) return; const has = existing.some((x) => x.sale_date === dateField.value && x.id !== row?.id);
      t.hidden = !has; t.textContent = has ? `${mdy(dateField.value)} already has a sales report.` : ""; };
    $$("[data-qd]", m.el).forEach((b) => (b.onclick = () => { const d = new Date(`${today()}T00:00:00`); d.setDate(d.getDate() - Number(b.dataset.qd));
      dateField.value = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; errorBox.hidden = true; taken(); show(); $("#osNet", m.el)?.focus(); }));
    const order = ["osNet", "os_gcash", "osExp", "osOut"].map((id) => $("#" + id, m.el)).filter(Boolean);
    order.forEach((inp, i) => inp.addEventListener("keydown", (ev) => { if (ev.key !== "Enter") return; ev.preventDefault();
      const nx = order[i + 1]; if (nx) { nx.focus(); nx.select?.(); } else $("#osSave", m.el)?.click(); }));
    setTimeout(() => { if (!row) $("#osNet", m.el)?.focus(); }, 250);
    taken();
    dateField.onchange = () => { errorBox.hidden = true; taken(); show(); };
    $("#osSave", m.el).onclick = async (e) => {
      const button = e.currentTarget, date = dateField.value;
      errorBox.hidden = true;
      if (!dateField.reportValidity()) return;
      if (!$("#osNet", m.el).reportValidity() || !$("#os_gcash", m.el).reportValidity()) return;
      if (!total()) return showError("Enter the total net sales.");
      if (gcashAmount() + otherPayments() > val("osNet") + 0.004) return showError("Non-cash payments cannot exceed total net sales.");
      const occupied = `${mdy(date)} already has a sales report. Edit that report, or move it to its correct date first.`;
      if (existing.some((sale) => sale.sale_date === date && sale.id !== row?.id)) return showError(occupied);
      const data = { outlet_id: o.id, sale_date: date, note: $("#osNote", m.el).value.trim() || null };
      if (!row) data.created_by_name = me();
      data.cash = val("os_cash");
      data.gcash = gcashAmount();
      if (allCash?.checked) legacyKeys.forEach((key) => { data[key] = 0; });
      const pv = $("#osPcs", m.el)?.value.trim() || ""; // 3.99.644: the pcs sold, optional
      if (pv !== "" || row?.pcs_sold != null) data.pcs_sold = pv === "" ? null : Math.round(num(pv));
      if (ask) {
        const why = $("#osWhy", m.el).value.trim();
        if (why.length < 3) { showError("Write why it is changed."); return $("#osWhy", m.el).focus(); }
        return verifyEdit(o, row, data, why, () => { m.close(); E.route(); });
      }
      button.disabled = true;
      const put = () => (row
        ? sb.from("outlet_sales").update(data).eq("id", row.id).eq("sale_date", row.sale_date).select().maybeSingle()
        : sb.from("outlet_sales").insert(data).select().single());
      let r = await put();
      if (r.error && "pcs_sold" in data && /pcs_sold|PGRST204|schema cache/i.test(r.error.message || "")) { delete data.pcs_sold; r = await put(); } // no pcs column: saved without it
      if (r.error || !r.data) {
        button.disabled = false;
        return showError(r.error?.code === "23505" ? occupied : r.error && E.refused?.(r.error) ? `Not saved: ${E.refusedText()}` : r.error ? "Could not save the sales report. Check your connection and try again." : "This report was changed, or you may not edit it. Open it again.");
      }
      // 3.99.140: the day's expenses and the cash taken out, saved with the sales
      const outs = row ? [] : [["daily", val("osExp"), null, "DAILY OPERATION COST"], ["cashout", val("osOut"), $("#osOutN", m.el).value.trim().toUpperCase() || null, null]].filter((x) => x[1] > 0);
      let bad = null;
      for (const [kind, amount, payee, note] of outs) {
        const x = await sb.from("outlet_expenses").insert({ outlet_id: o.id, exp_date: date, kind, amount, payee, note, created_by_name: me() });
        if (x.error) { bad = x.error; console.warn(x.error.message); }
      }
      const pics = Array.from($("#osPic", m.el).files || []);
      const failed = pics.length ? await E.uploadRecords("outlet_sales", r.data.id, "sales_report", pics) : 0;
      m.close();
      E.salesSaved?.(); // 3.99.527: every other open page with a candle chart redraws (the new average)
      const why = bad ? (bad.code === "23514" || /kind_check/.test(bad.message || "") ? "server update 113 is missing; add them later with Expense / Bill" : bad.message || "try again with Expense / Bill") : "";
      toast(bad ? `Sales saved, but the expenses / cash out were NOT saved: ${why}.` : failed ? `Sales saved; ${E.many(failed, "photo")} could not be uploaded.` : `Sales saved: PHP ${peso(r.data.total)}${outs.length ? ` · out PHP ${peso(outs.reduce((t, x) => t + x[1], 0))}` : ""}.`, !!(bad || failed));
      const destination = `#outlet/${o.id}/${date.slice(0, 7)}`;
      const currentMonth = location.hash.split("/")[2] || monthNow();
      if (date.slice(0, 7) !== currentMonth) location.hash = destination;
      else E.route();
    };
  }

  // 3.99.747: a store employee's change of a saved report goes to the office (SQL 316): with the scan of the QR code on the
  // back of the own ID card, or as a request without the scan when the phone has no camera
  function verifyEdit(o, row, data, why, after) {
    const m = E.modal("Verify It Is You", `<div class="ev"><span class="ev-ic">${ic("shield")}</span><b>Scan your QR</b><p>It is on the back of your own ID card. The office then approves the change of ${esc(o.code)} · ${esc(mdy(row.sale_date))}.</p>
        <button type="button" class="btn primary" data-scan>${ic("camera")} Scan My ID Card</button><button type="button" class="btn" data-plain>No camera? Send Request</button><p class="hint err" role="alert" hidden></p></div>`);
    const err = $(".err", m.el), both = $$("[data-scan],[data-plain]", m.el);
    const send = async (card) => {
      err.hidden = true; both.forEach((b) => (b.disabled = true));
      const { data: r, error } = await sb.rpc("sale_edit_request", { p_sale: row.id, p_data: data, p_reason: why, p_card: card });
      both.forEach((b) => (b.disabled = false));
      if (error || !r?.ok) { err.textContent = error ? (error.code === "P0001" ? error.message : E.refused?.(error) ? E.refusedText() : "Could not send it. Check your connection and try again.") : r?.why || "Not sent."; err.hidden = false; return; }
      m.close(); toast(`${card ? "ID verified. " : ""}Request ${r.no} is sent to the office.`); after();
    };
    $("[data-scan]", m.el).onclick = () => E.scanDialog((t) => send(String(t || "").trim()), { title: "Scan Your ID Card", hint: "Hold the back of your ID card (the QR code) in front of the camera.", photo: false });
    $("[data-plain]", m.el).onclick = () => send(null);
  }

  // ---------- an expense, bill, supplier payment or the rental ----------
  E.storeExpense = (...a) => expenseForm(...a);
  function expenseForm(o, row = null, kind = "", pre = null) {
    if (row && !isAdmin()) return toast("Only the Director (EMON HASAN) edits an expense.", true); // 3.99.155
    const v = (k) => esc(row?.[k] ?? "");
    const isCash = (row?.kind || kind) === "cashout"; // 3.99.157: Cash Out has its own simple form
    const kinds = Object.entries(KIND).filter(([k]) => k !== "cashout");
    const m = E.modal(`${o.code} · ${isCash ? (row ? "Edit Cash Out" : "Cash Out") : row ? "Edit Expense" : "Expense / Bill"}`, `<div class="formgrid ol-form">
        <div><label for="oxDate">Date *</label><input id="oxDate" type="date" value="${row ? v("exp_date") : esc(pre?.date || today())}"></div>
        ${isCash ? `<input type="hidden" id="oxKind" value="cashout">${!row && pre?.cashNow != null ? `<div class="span2 ol-prev">${ic("wallet")} Cash in the Store <b>PHP ${peso(pre.cashNow)}</b><small>less than all: the rest goes on to the next day</small></div>` : ""}<div><label for="oxAmt">Amount *</label>${row && pre?.suggested > 0 ? `<button type="button" class="linkbtn" id="oxSuggest">Use that day’s remaining sales cash (PHP ${peso(pre.suggested)})</button>` : ""}<input id="oxAmt" type="number" min="0.01" step="0.01" inputmode="decimal" value="${v("amount")}"></div>
        <div class="span2"><label for="oxPayee">Cash Out To *</label><input id="oxPayee" maxlength="120" placeholder="e.g. EMON HASAN / bank deposit" value="${v("payee")}"></div>`
        : `<div><label for="oxKind">Type *</label><select id="oxKind">${kinds.map(([k, l]) => `<option value="${k}"${row?.kind === k ? " selected" : ""}>${esc(l)}</option>`).join("")}</select></div>
        <div><label for="oxPayee">Paid To</label><input id="oxPayee" maxlength="120" placeholder="Supplier / landlord / company" value="${v("payee")}"></div>
        <div><label for="oxAmt">Amount *</label><input id="oxAmt" type="number" min="0.01" step="0.01" inputmode="decimal" value="${v("amount")}"></div>`}
        <div class="span2"><label for="oxNote">Note</label><input id="oxNote" maxlength="500" value="${v("note")}"></div>
        <div class="span2"><label for="oxPic">${row ? "Add Receipt Photo" : "Receipt Photo"}</label><input id="oxPic" type="file" accept="image/*,application/pdf" multiple></div>
      </div>`, `<button type="button" class="btn" data-x>Cancel</button><button type="button" class="btn primary" id="oxSave">${ic("check")} Save</button>`, { wide: true });
    if (pre && !row) { // 3.99.204: Pay Rent: the type, the amount still unpaid, the landlord and a note
      const set = (sel, v) => { const x = m.el.querySelector(sel); if (x && v != null) x.value = v; };
      set("#oxKind", pre.kind); set("#oxAmt", pre.amount); set("#oxPayee", pre.payee); set("#oxNote", pre.note);
    }
    const suggestion = $("#oxSuggest", m.el);
    if (suggestion) {
      suggestion.onclick = () => { $("#oxAmt", m.el).value = pre.suggested.toFixed(2); };
      $("#oxDate", m.el).addEventListener("change", (e) => { suggestion.hidden = e.target.value !== row.exp_date; });
    }
    if (!isCash) $("#oxKind", m.el).onchange = (e) => { if (e.target.value === "rent" && !$("#oxAmt", m.el).value && num(o.monthly_rent)) $("#oxAmt", m.el).value = num(o.monthly_rent).toFixed(2); };
    $("[data-x]", m.el).onclick = () => m.close();
    $("#oxSave", m.el).onclick = async (e) => {
      const data = { outlet_id: o.id, exp_date: $("#oxDate", m.el).value, kind: $("#oxKind", m.el).value, payee: $("#oxPayee", m.el).value.trim().toUpperCase() || null,
        amount: num($("#oxAmt", m.el).value), note: $("#oxNote", m.el).value.trim() || null, ...(row ? {} : { created_by_name: me() }) };
      if (!data.exp_date) return toast("Choose the date.", true);
      if (!(data.amount > 0)) return toast("Enter the amount.", true);
      if (isCash && !data.payee) return toast("Enter who took the cash (Cash Out To).", true);
      e.target.disabled = true;
      const once = !!row; // 3.99.285: a change goes through the Director's safe edit (every field)
      const r = once ? await sb.rpc("outlet_expense_edit", { p_id: row.id, p_date: data.exp_date, p_kind: data.kind, p_payee: data.payee, p_amount: data.amount, p_note: data.note })
        : row ? await sb.from("outlet_expenses").update(data).eq("id", row.id).select().single() : await sb.from("outlet_expenses").insert(data).select().single();
      if (r.error) { e.target.disabled = false; return fail(r.error, /kind_check|23514/.test(`${r.error.code} ${r.error.message}`) ? "Bank Deposit is not ready: server update 135 is missing" : /outlet_expense_edit|PGRST202|schema cache/.test(r.error.message || "") ? "Server update 147 is missing" : "Could not save"); }
      const pics = Array.from($("#oxPic", m.el).files || []);
      const failed = pics.length ? await E.uploadRecords("outlet_expense", once ? row.id : r.data.id, "receipt", pics) : 0;
      m.close(); toast(failed ? `Saved; ${E.many(failed, "photo")} could not be uploaded.` : `${KIND[data.kind]} ${row ? "changed" : "saved"}: PHP ${peso(data.amount)}.`, !!failed); E.route();
    };
  }

  // ---------- 3.99.882, 3.99.927: the internet of a store (SQL 360, 373): the connection, and its bill ----------
  const placeOf = (o) => ({ code: o.code, name: o.name && o.name !== o.code ? `${o.code} · ${o.name}` : o.code });
  function internetWindow(o, now, list, conns) {
    if (!now.conn) return conns ? netConnForm(o.code, o.id) : internetForm(o); // conns null: SQL 373 is not on the server yet
    netWindow(o.code, o.id, now, { rows: list || [], pay: () => internetForm(o, null, conns ? now : { last: now.last }), edit: isAdmin() ? (b) => internetForm(o, b) : null, receipt: (b) => netReceipt(placeOf(o), b, now.conn) });
  }
  function internetForm(o, row = null, now = null) {
    if (row && !isAdmin()) return toast("Only the Director (EMON HASAN) edits an expense.", true);
    const x = row || now?.last, conn = row ? null : now?.conn;
    const m = E.modal(`${o.code} · ${row ? "Edit Internet Bill" : "Pay Internet Bill"}`, `<div class="formgrid ol-form">
        ${conn ? netBox(conn) : netFields(x)}
        <div><label for="nbDate">Date Paid *</label><input id="nbDate" type="date" max="${today()}" value="${esc(row?.exp_date || today())}"></div>
        ${conn ? netDays(x?.valid_days) : ""}
        <div${conn ? ' class="span2"' : ""}><label for="nbAmt">Amount *</label><input id="nbAmt" type="number" min="0.01" step="0.01" inputmode="decimal" value="${esc(x?.amount ?? "")}"></div>
        <div class="span2 ol-prev">${ic("plug")} Connected Until <b id="nbExp"></b></div>
        ${conn ? "" : `<div class="span2"><label for="nbWho">Paid To</label><input type="text" id="nbWho" maxlength="120" value="${esc(x?.payee || "")}"></div>`}
        <div class="span2"><label for="nbNote">Note</label><input type="text" id="nbNote" maxlength="300" value="${esc(row?.note || "")}"></div>
        <div class="span2"><label for="nbPic">${row ? "Add Receipt Photo" : "Receipt Photo"}</label><input id="nbPic" type="file" accept="image/*,application/pdf" multiple></div>
      </div>`, `<button type="button" class="btn" data-x>Cancel</button><button type="button" class="btn primary" id="nbSave">${ic("check")} ${row ? "Save" : "Pay Bill"}</button>`, { wide: true });
    netExp(m.el, "#nbDate");
    $("[data-x]", m.el).onclick = () => m.close();
    $("#nbSave", m.el).onclick = async (e) => {
      const btn = e.currentTarget, bill = netRead(m.el, conn); if (!bill) return;
      const date = $("#nbDate", m.el).value, amount = num($("#nbAmt", m.el).value), payee = (conn ? conn.service : $("#nbWho", m.el).value.trim().toUpperCase()) || null, note = $("#nbNote", m.el).value.trim() || null;
      if (!date) return toast("Choose the date.", true);
      if (!(amount > 0)) return toast("Enter the amount.", true);
      btn.disabled = true;
      const r = row ? await sb.rpc("outlet_bill_edit", { p_id: row.id, p_date: date, p_payee: payee, p_amount: amount, p_note: note, p_bill_no: bill.bill_no, p_days: bill.valid_days })
        : await sb.from("outlet_expenses").insert({ outlet_id: o.id, exp_date: date, kind: "bills", payee, amount, note, created_by_name: me(), bill: "internet", ...bill }).select().single();
      if (r.error) { btn.disabled = false; return fail(r.error, /PGRST20[24]|schema cache/.test(`${r.error.code} ${r.error.message}`) ? "Server update 360 is missing" : "Could not save"); }
      const pics = Array.from($("#nbPic", m.el).files || []), failed = pics.length ? await E.uploadRecords("outlet_expense", row ? row.id : r.data.id, "receipt", pics) : 0;
      const n = netState({ exp_date: date, ...bill });
      m.close(); toast(failed ? `Saved; ${E.many(failed, "photo")} could not be uploaded.` : `${n.say}: ${n.text}.`, !!failed); E.route();
      if (!row) netReceipt(placeOf(o), r.data, conn);
    };
  }
  // 3.99.926: the paid rent: locked until the next rent date
  function rentWindow(o, rs, rents) {
    const m = E.modal(`${o.code} · Rent`, `<div class="net-top r-paid">${ic("lock")}<div><b>PAID</b><span>NEXT RENT ${words3(rs.next)}</span></div></div>
        <table class="grid"><tbody><tr><td>Monthly Rent</td><td><b>PHP ${peso(rs.rent)}</b></td></tr>${rents.map((r) => `<tr><td>Paid</td><td>${esc(mdy(r.exp_date))} · PHP ${peso(r.amount)}</td></tr>`).join("")}</tbody></table>
        <p class="net-lock">${ic("lock")} Paid. Pay again on ${words3(rs.next)}.</p>`,
      `<button type="button" class="btn" data-x>Close</button>${rents.length ? `<button type="button" class="btn primary" id="rtRec">${ic("print")} Receipt</button>` : ""}`);
    $("[data-x]", m.el).onclick = () => m.close();
    if ($("#rtRec", m.el)) $("#rtRec", m.el).onclick = () => { m.close(); const r = rents[0];
      billReceipt({ title: "RENT RECEIPT", file: `Rent Receipt ${o.code} ${r.exp_date}`, code: `EMONRENT|${o.code}|${r.exp_date}`, id: r.id, date: r.exp_date, amount: r.amount, by: r.created_by_name, by_id: r.created_by, note: /^rent \S+ \d{4}$/i.test(r.note || "") ? "" : r.note,
        for: [["Store", placeOf(o).name], ["Paid To", r.payee || "LANDLORD"]], rows: [["For Month", E.monthText(r.exp_date.slice(0, 7))], ["Next Rent", words3(rs.next)]] }); };
  }

  // ---------- the Contract of Lease: its pages saved as ONE document ----------
  // photos of the pages (or scanned pages) become one PDF, a page each; a PDF is kept as it is
  async function pagesToPdf(images, name) {
    const lib = await E.needLib("jspdf");
    const pdf = new lib.jsPDF({ unit: "mm", format: "a4", compress: true });
    for (let i = 0; i < images.length; i++) {
      const url = URL.createObjectURL(images[i]);
      try {
        const img = await new Promise((ok, no) => { const im = new Image(); im.onload = () => ok(im); im.onerror = no; im.src = url; });
        const k = Math.min(1, 1800 / Math.max(img.naturalWidth, img.naturalHeight));
        const c = document.createElement("canvas"); c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
        const g = c.getContext("2d"); g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height); g.drawImage(img, 0, 0, c.width, c.height);
        if (i) pdf.addPage("a4", "portrait");
        const pw = 210, ph = 297, m = 6, s = Math.min((pw - 2 * m) / c.width, (ph - 2 * m) / c.height);
        pdf.addImage(c.toDataURL("image/jpeg", 0.85), "JPEG", (pw - c.width * s) / 2, (ph - c.height * s) / 2, c.width * s, c.height * s, undefined, "FAST");
      } finally { URL.revokeObjectURL(url); }
    }
    return new File([pdf.output("blob")], `${name}.pdf`, { type: "application/pdf" });
  }
  async function saveLease(o, files) {
    const imgs = files.filter((f) => /^image\//.test(f.type)), pdfs = files.filter((f) => f.type === "application/pdf");
    const list = [...pdfs];
    try { if (imgs.length) list.unshift(await pagesToPdf(imgs, `${o.code} Contract of Lease`)); }
    catch (e) { console.error(e); return toast("The pages could not be joined into one document. Try again.", true); }
    const failed = await E.uploadRecords("outlet", o.id, "contract", list);
    toast(failed ? "The Contract of Lease could not be saved. Try again." : `Contract of Lease saved${imgs.length > 1 ? ` (${imgs.length} pages in one document)` : ""}.`, !!failed);
    E.route();
  }
  function leaseForm(o) {
    const pages = [];
    const m = E.modal(`${o.code} · Contract of Lease`, `<p class="muted" style="margin-top:0">All pages · one document</p>
        <div class="btnrow"><label class="btn" for="lfAdd">${ic("image")} Add Pages</label><input id="lfAdd" type="file" accept="image/*,application/pdf" multiple hidden>
          <label class="btn" for="lfCam">${ic("camera")} Take Photo</label><input id="lfCam" type="file" accept="image/*" capture="environment" hidden>
          ${window.EOApp?.scan ? `<button type="button" class="btn" id="lfScan">${ic("scan")} Scan Page</button>` : ""}</div>
        <div class="lf-pages" id="lfPages"></div>`,
      `<button type="button" class="btn" data-x>Cancel</button><button type="button" class="btn primary" id="lfSave" disabled>${ic("check")} Save as One Document</button>`, { wide: true });
    const draw = () => {
      $("#lfPages", m.el).innerHTML = pages.length ? pages.map((f, i) => `<div class="lf-page">${/^image\//.test(f.type) ? `<img src="${f._url || (f._url = URL.createObjectURL(f))}" alt="Page ${i + 1}">` : `<span class="lf-pdf">${ic("doc")} PDF</span>`}
        <small>Page ${i + 1}</small><button type="button" class="btn small danger" data-rmp="${i}" title="Remove">${ic("x")}</button></div>`).join("") : `<div class="empty small">No page yet.</div>`;
      $$("[data-rmp]", m.el).forEach((b) => (b.onclick = () => { pages.splice(Number(b.dataset.rmp), 1); draw(); }));
      $("#lfSave", m.el).disabled = !pages.length;
    };
    const add = (e) => { pages.push(...Array.from(e.target.files || [])); e.target.value = ""; draw(); };
    $("#lfAdd", m.el).onchange = add; $("#lfCam", m.el).onchange = add;
    if ($("#lfScan", m.el)) $("#lfScan", m.el).onclick = async (e) => {
      e.target.disabled = true;
      try {
        const r = await window.EOApp.scan({ dialog: true });
        if (r?.ok) { const blob = await (await fetch(`data:${r.type || "image/jpeg"};base64,${r.data}`)).blob(); pages.push(new File([blob], r.name || `Scan_${Date.now()}.jpg`, { type: r.type || "image/jpeg" })); draw(); }
        else if (!r?.cancelled) toast(r?.error || "The scan did not work.", true);
      } finally { e.target.disabled = false; }
    };
    $("[data-x]", m.el).onclick = () => m.close();
    $("#lfSave", m.el).onclick = async (e) => { e.target.disabled = true; e.target.innerHTML = `<span class="spin sm light"></span> Saving…`; const list = pages.slice(); m.close(); await saveLease(o, list); };
    draw();
  }

  // ---------- 3.99.142: assigned employees (a shop, or a company in Billing): assign, transfer, remove ----------
  // The employee gets a notification each time (the server sends it: 114_staff_assign_notify.sql).
  const STAFF = { outlet: { tbl: "outlet_staff", col: "outlet_id" }, company: { tbl: "pay_company_staff", col: "company_id" } };
  const STAFF_SEL = "employee_id, employees(id, first_name, middle_name, last_name, employee_no, position, profile_id)"; // 3.99.702: + middle name
  const need114 = (er, word) => (new RegExp(word).test((er && er.message) || "") ? "Server update 114 is missing" : null);
  function staffHtml(st, outlet) {
    return `${st.length ? st.map((x) => `<div class="ol-emp"><a class="assigned-work-person" href="#employee/${esc(x.employee_id)}">${outlet ? storeLogo(outlet, "wp-logo") : `<span class="wp-ic">${ic("building")}</span>`}<span><b>${esc(empName(x.employees))}${x.role ? ` <span class="st-role ${x.role === "authorizer" ? "auth" : ""}">${x.role === "authorizer" ? "AUTHORIZER" : "EMPLOYEE"}</span>` : ""}</b><small>${esc([x.employees?.employee_no, E.posOf(x.employees)].filter(Boolean).join(" · "))}</small></span></a>${isAdmin() ? `<span class="ol-emp-btns">${x.role ? `<button type="button" class="btn small" data-strole="${esc(x.employee_id)}" data-to="${x.role === "authorizer" ? "employee" : "authorizer"}">${x.role === "authorizer" ? "Make Employee" : "Make Authorizer"}</button>` : ""}${outlet ? `<button type="button" class="btn small" data-stoff="${esc(x.employee_id)}">${ic("clock")} Day Off</button>` : ""}<button type="button" class="btn small ico" data-stmove="${esc(x.employee_id)}" title="Change Workplace" aria-label="Change Workplace">${ic("next")}</button><button type="button" class="btn small ico danger-ico" data-stdel="${esc(x.employee_id)}" title="Remove" aria-label="Remove">${ic("x")}</button></span>` : ""}</div>`).join("") : empty("No employee assigned.")}
      ${outlet ? `<div class="do-list" data-offs="${esc(outlet.id)}" hidden></div>` : ""}
      ${isAdmin() ? `<div class="btnrow"><button type="button" class="btn small" data-stadd>${ic("plus")} Assign Employee</button></div>` : ""}`;
  }
  function bindStaff(root, kind, place, st) {
    const k = STAFF[kind];
    $$("[data-stadd]", root).forEach((b) => (b.onclick = () => assignForm(kind, place, st.map((x) => x.employee_id))));
    $$("[data-stoff]", root).forEach((b) => (b.onclick = () => E.dayOffDialog(st.find((x) => x.employee_id === b.dataset.stoff)?.employees, () => E.route())));
    // SQL 270: the shop's coming days off, and who works there on that day
    $$("[data-offs]", root).forEach((el) => Promise.resolve(sb.rpc("staff_days_list", { p_outlet: el.dataset.offs })).then(({ data }) => {
      if (!data?.length || !el.isConnected) return;
      el.innerHTML = data.map((r) => `<div class="do-row"><span><b>${esc(mdy(r.day))} · ${esc(r.employee_name)}</b><small>Day off · ${r.cover_name ? `${esc(r.cover_name)} works here` : "no replacement"}</small></span></div>`).join("");
      el.hidden = false;
    }, () => {}));
    $$("[data-stdel]", root).forEach((b) => (b.onclick = async () => {
      if (!(await E.confirmBox(`Remove this employee from ${esc(place.label)}?<br><br>EMON OVERRUNS ONE is closed for them until you assign a new one.`, { title: "Assigned Employee", ok: "Remove" }))) return;
      const r = await sb.from(k.tbl).delete().eq(k.col, place.id).eq("employee_id", b.dataset.stdel);
      if (r.error) return fail(r.error, "Could not remove");
      toast("Removed. The employee has been notified."); E.route();
    }));
    $$("[data-stmove]", root).forEach((b) => (b.onclick = () => E.placeDialog(st.find((x) => x.employee_id === b.dataset.stmove)?.employees, () => E.route())));
    $$("[data-strole]", root).forEach((b) => (b.onclick = async () => { // 3.99.326: a company's AUTHORIZER or EMPLOYEE (SQL 152)
      const { error } = await sb.rpc("company_staff_role", { p_company: place.id, p_employee: b.dataset.strole, p_role: b.dataset.to });
      if (error) return fail(error, /company_staff_role|PGRST202|schema cache/.test(error.message || "") ? "Server update 152 is missing" : "Could not change");
      toast(b.dataset.to === "authorizer" ? "Now an AUTHORIZER of the company." : "Now an EMPLOYEE of the company."); E.route();
    }));
  }
  async function assignForm(kind, place, have) {
    const { data, error } = await sb.from("employees").select("id, first_name, last_name, employee_no, position, status").order("first_name");
    if (error) return fail(error, "Could not load the employees");
    const list = (data || []).filter((x) => !have.includes(x.id) && !["closed", "suspended", "rejected", "terminated"].includes(x.status));
    if (!list.length) return toast("No eligible employees are available.");
    const m = E.modal(`${place.label} · Assign Employee`, `<label for="oaEmp">Employee</label><select id="oaEmp">${list.map((x) => `<option value="${esc(x.id)}">${esc(empName(x))}${x.employee_no ? ` · ${esc(x.employee_no)}` : ""}${x.position ? ` · ${esc(x.position)}` : ""}</option>`).join("")}</select>
      <small class="muted">Replaces the old workplace.</small>`,
      `<button type="button" class="btn" data-x>Cancel</button><button type="button" class="btn primary" id="oaSave">${ic("check")} Assign</button>`);
    $("[data-x]", m.el).onclick = () => m.close();
    $("#oaSave", m.el).onclick = async (e) => {
      e.target.disabled = true;
      const r = await sb.rpc("employee_place_set", { p_kind: kind, p_to: place.id, p_employee: $("#oaEmp", m.el).value });
      if (r.error) { e.target.disabled = false; return fail(r.error, need114(r.error, "pay_company_staff") || "Could not assign"); }
      m.close(); toast("Employee assigned. The letter is in Messages."); E.route();
    };
  }
  E.staffHtml = staffHtml; E.bindStaff = bindStaff; E.STAFF_SEL = STAFF_SEL;
  // ---------- 3.99.727: THE MONTHLY SALES REPORT and PNL of a shop: a NEW clean design on the company document design ----------
  // (the letterhead of every EMON OVERRUNS paper: E.printHead). Two portrait A4 pages: the SALES REPORT and the PNL. No
  // Prepared by / signature block (the Director crossed it out). 3.99.432 to 3.99.726: four pages with coloured cards.
  // From the shop's daily sales and expenses of the month. Gross profit = 50% of sales (the cost of goods is estimated).
  // Expenses: the rent (the monthly rent, or what was paid if more), salaries, bills, daily operation and other costs of
  // the month (not supplier payments, cash out or bank deposits). This month: the days up to today. Only the days with a
  // sales report are shown and counted.
  function monthReports(o, m, sales, exps) {
    const [yy, mm] = m.split("-").map(Number), dim = new Date(yy, mm, 0).getDate();
    const isNow = m === monthNow(), N = isNow ? Math.min(dim, Number(today().slice(8, 10))) : dim;
    const monName = new Date(yy, mm - 1, 1).toLocaleDateString("en-US", { month: "long" }), mon = monName.slice(0, 3);
    const dayKey = (i) => `${m}-${String(i).padStart(2, "0")}`;
    const daySales = Array.from({ length: N }, (_, i) => sum(sales.filter((r) => r.sale_date === dayKey(i + 1)), "total"));
    const rIdx = daySales.map((_, i) => i).filter((i) => sales.some((r) => r.sale_date === dayKey(i + 1))); // the recorded days
    const nRec = rIdx.length;
    if (!nRec) return toast(`No sales recorded in ${E.monthText(m)}.`, true);
    const recVals = rIdx.map((i) => daySales[i]), total = recVals.reduce((a, b) => a + b, 0), avg = total / nRec;
    const hi = Math.max(...recVals), lo = Math.min(...recVals), near = (a, b) => Math.abs(a - b) < 0.005; // of the recorded days only
    const daysOf = (v) => rIdx.filter((i) => near(daySales[i], v)).map((i) => `${mon} ${i + 1}`).join(", ");
    const P = (n) => { const t = "PHP " + Math.abs(n).toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 }); return n < -0.004 ? `(${t})` : t; };
    const A = (n) => { const t = Math.abs(n).toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 }); return n < -0.004 ? `(${t})` : t; }; // a table amount; (…) = loss
    const kind = (k) => sum(exps.filter((x) => x.kind === k), "amount");
    const rentSet = num(o.monthly_rent), rentPaid = kind("rent"), rent = Math.max(rentSet, rentPaid);
    const expRows = [["Rent", rent], ["Salaries", kind("salary")], ["Bills (electricity, water, internet)", kind("bills")], ["Daily operation", kind("daily")], ["Other costs", kind("other")]].filter(([, v]) => v > 0);
    const MARGIN = 0.5, pct = "50%", Tcost = expRows.reduce((a, [, v]) => a + v, 0), DAILY = Tcost / nRec;
    const gp = daySales.map((v) => v * MARGIN), net = gp.map((g) => g - DAILY);
    const Tgp = total * MARGIN, Tcogs = total - Tgp, Tnet = Tgp - Tcost, breakeven = DAILY / MARGIN, gap = breakeven - avg;
    const profDays = rIdx.filter((i) => net[i] >= -0.004).length, above = rIdx.filter((i) => daySales[i] >= avg - 0.004).length;
    const code = String(o.code || "").toUpperCase(), name = String(o.name || "").toUpperCase();
    const loc = String(o.address || "").split(",").slice(-2).join(",").trim() || o.address || "";
    const period = `${monName} ${yy}${isNow ? ` (1 – ${N})` : ""}`;
    // the company letterhead; on the right the shop and the month
    const head = (title) => E.printHead(title, `<div class="soa-no"><small>Store</small><b class="mono">${esc(code)}</b><small>${esc(period)}</small></div>`);
    const info = `<div class="pn-info"><span><small>Store</small><b>${esc(name && name !== code ? `${code} · ${name}` : code)}</b></span>${loc ? `<span><small>Location</small><b>${esc(loc)}</b></span>` : ""}<span><small>Period</small><b>${esc(`${mon} 1 – ${N}, ${yy}`)}</b></span><span><small>Days recorded</small><b>${nRec} of ${N}</b></span></div>`;
    const figs = (list) => `<div class="pn-figs">${list.map(([l, v, sub, cls]) => `<div><small>${esc(l)}</small><b${cls ? ` class="${cls}"` : ""}>${esc(v)}</b><span>${esc(sub || "")}</span></div>`).join("")}</div>`;
    const sec = (title, note, body) => `<div class="soa-sec pn-sec"><h4>${esc(title)}${note ? ` <small>${esc(note)}</small>` : ""}</h4>${body}</div>`;
    const INK = "#1d4fb0", SOFT = "#b8c7e6", AXIS = "#e3e8f1", MUTED = "#6b7891", GOLD = "#e2b33c";
    const niceStep = (span) => [100, 200, 500, 1000, 2000, 2500, 5000, 10000, 20000, 50000, 100000, 200000, 500000].find((st) => span / st <= 6) || 1e6;
    const kk = (v) => (Math.abs(v) >= 1e6 ? `${(v / 1e6).toFixed(1)}M` : Math.abs(v) >= 1e3 ? `${(v / 1e3).toFixed(1)}K` : `${Math.round(v)}`).replace(/\.0([KM])$/, "$1");
    // THE DAILY SALES CHART: one bar a recorded day (dark: on or above the average, light: below), the average as a gold
    // dashed line; only the highest and the lowest day carry their amount
    const chart = () => {
      const Wc = 1000, Hc = 280, L = 54, R = 70, T = 18, B = 26, cw = Wc - L - R, ch = Hc - T - B;
      const st = niceStep(Math.max(hi, 1)), vmax = st * Math.max(1, Math.ceil(hi * 1.08 / st)), Y = (v) => T + ch - (ch * v) / vmax;
      let g = "";
      for (let v = 0; v <= vmax + 0.1; v += st) g += `<line x1="${L}" x2="${L + cw}" y1="${Y(v)}" y2="${Y(v)}" stroke="${v ? AXIS : "#c9d1df"}" stroke-width="1"/><text x="${L - 8}" y="${Y(v) + 4}" text-anchor="end" font-size="11" fill="${MUTED}">${kk(v)}</text>`;
      const slot = cw / nRec, bw = Math.min(slot * 0.6, 34);
      let lab = "", hiDone = false, loDone = false;
      rIdx.forEach((i, j) => {
        const v = daySales[i], x = L + j * slot + (slot - bw) / 2, h = Math.max(Y(0) - Y(v), 0.8);
        g += `<rect x="${x}" y="${Y(0) - h}" width="${bw}" height="${h}" rx="1.5" fill="${v >= avg - 0.004 ? INK : SOFT}"/>`;
        if (nRec <= 16 || j % 2 === 0 || j === nRec - 1) g += `<text x="${x + bw / 2}" y="${T + ch + 16}" text-anchor="middle" font-size="10.5" fill="${MUTED}">${i + 1}</text>`;
        const isHi = !hiDone && near(v, hi), isLo = !isHi && !loDone && near(v, lo) && nRec > 1;
        if (isHi) hiDone = true; if (isLo) loDone = true;
        if (isHi || isLo) lab += `<text x="${x + bw / 2}" y="${Y(v) - 5}" text-anchor="middle" font-size="11" font-weight="700" fill="${isHi ? INK : MUTED}" stroke="#fff" stroke-width="3" paint-order="stroke">${kk(v)}</text>`;
      });
      const ay = Y(avg);
      g += `<line x1="${L}" x2="${L + cw}" y1="${ay}" y2="${ay}" stroke="${GOLD}" stroke-width="2" stroke-dasharray="6 4"/><text x="${L + cw + 6}" y="${ay - 3}" font-size="9.5" fill="${MUTED}">AVERAGE</text><text x="${L + cw + 6}" y="${ay + 10}" font-size="11" font-weight="700" fill="#1e2329">${kk(avg)}</text>`;
      return `<svg class="pn-chart" viewBox="0 0 ${Wc} ${Hc}" role="img" aria-label="Daily sales of ${esc(monName)}">${g}${lab}</svg>`;
    };
    const half = Math.ceil(nRec / 2), cols2 = (fn) => `<div class="pn-two">${fn(rIdx.slice(0, half), false)}${fn(rIdx.slice(half), true)}</div>`;
    const sTable = (idx, last) => `<table class="pn-t"><thead><tr><th>Date</th><th class="r">Sales (PHP)</th></tr></thead><tbody>${idx.map((i) => `<tr><td>${mon} ${i + 1}</td><td class="r">${A(daySales[i])}</td></tr>`).join("")}</tbody>${last ? `<tfoot><tr><td>TOTAL</td><td class="r">${A(total)}</td></tr></tfoot>` : ""}</table>`;
    const page1 = `<div class="soa-doc pn-doc">${head("SALES REPORT")}${info}
      ${figs([["Total sales", P(total)], ["Average per day", P(avg)], ["Highest day", P(hi), daysOf(hi)], ["Lowest day", P(lo), daysOf(lo)]])}
      ${sec("Daily Sales", `${above} of ${nRec} days on or above the average`, chart())}
      ${sec("Sales by Day", "PHP", cols2(sTable))}</div>`;
    const plRows = [["Sales", total, "b"], [`Less: Cost of goods sold (${pct}, estimated)`, -Tcogs], ["Gross profit", Tgp, "sub"], ...expRows.map(([n, v]) => [n, -v, "in"]), ["Total operating expenses", -Tcost, "sub"], [Tnet < -0.004 ? "NET LOSS" : "NET PROFIT", Tnet, "net"]];
    const pTable = (idx, last) => `<table class="pn-t"><thead><tr><th>Date</th><th class="r">Sales</th><th class="r">Gross profit</th><th class="r">Net</th></tr></thead><tbody>${idx.map((i) => `<tr><td>${mon} ${i + 1}</td><td class="r">${A(daySales[i])}</td><td class="r">${A(gp[i])}</td><td class="r ${net[i] < -0.004 ? "neg" : "pos"}">${A(net[i])}</td></tr>`).join("")}</tbody>${last ? `<tfoot><tr><td>TOTAL</td><td class="r">${A(total)}</td><td class="r">${A(Tgp)}</td><td class="r">${A(Tnet)}</td></tr></tfoot>` : ""}</table>`;
    const rentNote = rentPaid > rentSet + 0.004 ? `the rent paid, PHP ${A(rentPaid)}` : rentSet > 0 ? `the monthly rent, PHP ${A(rentSet)}${rentPaid + 0.004 < rentSet ? ` (PHP ${A(rentPaid)} paid so far)` : ""}` : "";
    const page2 = `<div class="soa-doc pn-doc">${head("PNL")}${info}
      ${figs([["Sales", P(total)], [`Gross profit (${pct})`, P(Tgp)], ["Expenses", P(Tcost)], [Tnet < -0.004 ? "Net loss" : "Net profit", P(Tnet), "", Tnet < -0.004 ? "neg" : "pos"]])}
      <div class="pn-pl">${sec("PNL Statement", "PHP", `<table class="pn-t pn-st"><tbody>${plRows.map(([l, v, c]) => `<tr${c ? ` class="${c}"` : ""}><td>${esc(l)}</td><td class="r${c === "net" ? (v < -0.004 ? " neg" : " pos") : ""}">${A(v)}</td></tr>`).join("")}</tbody></table>`)}
        ${sec("Break-even", "", `<dl class="pn-be"><dt>Average sales per day</dt><dd>${P(avg)}</dd><dt>Break-even sales per day</dt><dd>${P(breakeven)}</dd>
          <dt>${gap > 0.004 ? "Short by" : "Above by"}</dt><dd class="${gap > 0.004 ? "neg" : "pos"}">${P(Math.abs(gap))}</dd><dt>Days at or above break-even</dt><dd>${profDays} of ${nRec}</dd></dl>`)}</div>
      ${sec("PNL by Day", "PHP", cols2(pTable))}
      <p class="pn-note">Gross profit is ${pct} of sales (the cost of goods is estimated). Expenses are the costs recorded in ${esc(monName)}${rentNote ? `, with ${esc(rentNote)}` : ""}; supplier payments, cash out and bank deposits are not expenses here. Net per day = gross profit − PHP ${A(DAILY)} (the expenses ÷ ${nRec} days with sales). Brackets = loss.</p></div>`;
    E.openPreview(`Sales Report and PNL ${o.code} ${E.monthText(m)}`, [page1, page2], { date: E.monthDay(m) });
  }
  E.shopMonthReports = monthReports; // 3.99.727: for the render check (tools)
  // ---------- the monthly statement (SOA): a ledger of the month ----------
  // 3.99.175: the DAILY SALES REPORT of one shop for ONE day: the sales (cash, GCash), the day's expenses and cash out, the cash
  // left, who recorded it, and the signatures. Report No DSR-<shop>-<date>.
  // 3.99.196: NON-WORKING DAYS (SQL 128): the days ahead (approved, waiting, not approved) and a calendar to ask for new ones
  function nwdForm(o, clos, m) {
    if (clos === null) { toast("Server update 128 is missing.", true); return; }
    const t = today(), up = clos.filter((c) => c.day >= t);
    const ST = { approved: ["paid", "APPROVED"], pending: ["pending", "WAITING"], rejected: ["overdue", "NOT APPROVED"] };
    const rows = up.map((c) => `<div class="nwd-row"><div><b>${esc(mdy(c.day))}</b><small>${esc([c.reason, c.requested_by_name ? `asked by ${c.requested_by_name}` : ""].filter(Boolean).join(" · "))}</small></div>${E.pill(ST[c.status][0], ST[c.status][1])}
      <span class="nwd-act">${isAdmin() && c.status === "pending" ? `<button type="button" class="btn small ok" data-nok="${esc(c.id)}">Approve</button><button type="button" class="btn small" data-nno="${esc(c.id)}">Refuse</button>` : ""}${isAdmin() || (c.status === "pending" && c.requested_by === E.meId()) ? `<button type="button" class="btn small danger" data-ndel="${esc(c.id)}" aria-label="Take back" title="Take back">${ic("x")}</button>` : ""}</span></div>`).join("");
    const md = E.modal(`${o.code} · Non-Working Days`, `
      <div class="nwd-list">${rows || `<div class="empty">No non-working day ahead.</div>`}</div>
      <div class="formgrid ol-form nwd-form"><div class="span2 ol-sub">Ask for Non-Working Days</div>
        <div><label for="nwdFrom">From *</label><input type="date" id="nwdFrom" min="${t}" value="${t}"></div>
        <div><label for="nwdTo">To</label><input type="date" id="nwdTo" min="${t}" value="${t}"></div>
        <div class="span2"><label for="nwdWhy">Reason</label><input id="nwdWhy" maxlength="300" placeholder="Holiday, inventory, repair …"></div>
        <p class="span2 muted" style="margin:0">${isAdmin() ? "Approved at once. The employees are told." : "EMON HASAN approves the days."}</p></div>`,
      `<button type="button" class="btn" data-x>Close</button><button type="button" class="btn primary" id="nwdGo">${ic("check")} Submit</button>`);
    const el = md.el, reload = () => { md.close(); V.outlet(o.id, m); };
    el.querySelector("[data-x]").onclick = md.close;
    el.querySelector("#nwdFrom").onchange = (e) => { const to = el.querySelector("#nwdTo"); to.min = e.target.value; if (to.value < e.target.value) to.value = e.target.value; };
    el.querySelector("#nwdGo").onclick = async (e) => {
      const a = el.querySelector("#nwdFrom").value, b = el.querySelector("#nwdTo").value || a, btn = e.currentTarget;
      if (!a) return toast("Choose the day.", true);
      const days = [];
      for (let d = new Date(`${a}T00:00:00`); E.isoDay(d) <= b && days.length < 32; d.setDate(d.getDate() + 1)) days.push(E.isoDay(d));
      if (days.length > 31) return toast("At most 31 days at a time.", true);
      btn.disabled = true;
      const { data, error } = await sb.rpc("outlet_closure_request", { p_outlet: o.id, p_days: days, p_reason: el.querySelector("#nwdWhy").value });
      if (error) { btn.disabled = false; return fail(error, "Could not submit"); }
      toast(data ? (isAdmin() ? `${E.many(data, "non-working day")} saved.` : `${E.many(data, "day")} sent for approval.`) : "These days were already asked.");
      reload();
    };
    el.querySelectorAll("[data-nok],[data-nno]").forEach((b) => (b.onclick = async () => {
      const { error } = await sb.rpc("outlet_closure_decide", { p_id: b.dataset.nok || b.dataset.nno, p_ok: !!b.dataset.nok });
      if (error) return fail(error, "Could not save");
      E.refreshNotifications();
      toast(b.dataset.nok ? "Approved: the store is closed on that day." : "Not approved: the store stays open."); reload();
    }));
    el.querySelectorAll("[data-ndel]").forEach((b) => (b.onclick = async () => {
      if (!(await E.confirmBox("Take this non-working day back? The store will be open on that day.", { title: "Non-Working Day", ok: "Take Back", danger: true }))) return;
      const { error } = await sb.rpc("outlet_closure_cancel", { p_id: b.dataset.ndel });
      if (error) return fail(error, "Could not take it back");
      E.refreshNotifications();
      toast("Undone."); reload();
    }));
  }
  // 3.99.219: the sales reports end with ISSUED BY (the name only) and APPROVED BY: a signature line, the name, the
  // position and the EOID of EMON HASAN. No boxes.
  const BOSS = "EMON HASAN";
  // The assigned Director's personnel number is resolved to the issued EOID before printing.
  const bossStamp = id => {
    const data = E.stampOf?.(id, BOSS, "", true);
    return { ...data, name: BOSS, eoid: data?.eoid || "EO-20260601", boss: true };
  };
  const loadBoss = async (more = []) => { await E.loadSignatures?.().catch(() => {}); const id = E.directorId?.(BOSS); await E.loadSigners?.([id, ...more].filter(Boolean)).catch(() => {}); return id; };
  const dsrNo = (o, d) => `${String(o.code || "").toUpperCase()}-${String(d || "").replace(/-/g, "")}`; // 3.99.375: SHOP-1-20261119 (SQL 165)
  // 3.99.813: VERIFIED in the light fine lines of the papers' hidden names, only above the name of EMON HASAN, who signs over it:
  // the Daily Sales Report and the Store Statement, no paper without his name (his wish).
  // A month is VERIFIED when he verified each of its reports; the days before Verify Sales began (314) were never asked and
  // count as they do in the office's books, but a month with no verified report has no mark
  const verifiedMark = () => { const v = E.hiddenWord("VERIFIED", 62); return `<img class="dsr-hand" src="${v.src}" alt="" style="width:${v.W}mm;height:${v.H}mm">`; };
  async function monthVerified(sales) {
    if (!sales.length) return false;
    const [c, first] = await Promise.all([sb.from("sales_checks").select("sale_id, status").in("sale_id", sales.map((r) => r.id)),
      sb.from("sales_checks").select("requested_at").order("requested_at").limit(1)]).catch(() => [{ error: true }, {}]);
    if (c.error || first.error || !first.data?.length) return false;
    const ok = new Set((c.data || []).filter((x) => x.status === "verified").map((x) => x.sale_id)), asked = new Set((c.data || []).map((x) => x.sale_id)), start = E.isoDay(new Date(first.data[0].requested_at));
    return ok.size > 0 && sales.every((r) => ok.has(r.id) || (!asked.has(r.id) && r.sale_date < start));
  }
  // Report sign-off: keep the report PDF417 in the header and repeat it below the Director's stamp.
  // The lower verification block reads vertically: sales record number, PDF417, then TRX ID.
  const dsrSign = (bossId, when, stamp = "", reportCode = "", trx = "", received = {}, verified = false) => {
    // 3.99.801: a verified report: VERIFIED in the light fine lines of the paper's hidden name, where EMON HASAN signs by hand over it
    const mark = verified ? verifiedMark() : "";
    const boss = E.stampHtml?.(bossStamp(bossId)) || `<b>${esc(BOSS)}</b>`;
    const ack = received.total ? `<div class="dsr-ack"><b>ACKNOWLEDGMENT OF RECEIPT</b><p>I acknowledge and confirm that I received <strong>Cash PHP ${esc(received.cash)}</strong> and <strong>GCash PHP ${esc(received.gcash)}</strong>, for a total amount of <strong class="ack-total">PHP ${esc(received.total)}</strong>, for this sales report dated <strong>${esc(when)}</strong>.</p></div>` : "";
    // 3.99.374: one clean close: the acknowledgment; the cash plate | the signing line and the Director's stamp; then
    // a full-width strip: sales record no · PDF417 · TRX ID (nothing overlaps the bars)
    return `<div class="dsr-close">${ack}<div class="dc-row"><div class="dc-stamp">${stamp}</div><div class="dc-sign"><small>RECEIVED AND ACKNOWLEDGED BY</small><div class="dc-line">${mark}</div>${boss}</div></div>${reportCode && trx ? `<div class="dc-verify"><div class="dc-l"><small>SALES RECORD NO</small><b>${esc(String(reportCode.serial || ""))}</b></div><img src="${esc(reportCode.image || reportCode)}" alt="Sales record barcode"><div class="dc-r"><small>TRX ID</small><b data-trx="${esc(trx)}"></b></div></div>` : ""}</div>`;
  };
  // 3.99.311: the shop papers: the store logo in place of the company logo; EMON OVERRUNS, then the shop and its branch
  // code, then the shop's address
  const storeHead = (o) => $$(".preview .page .ph2").forEach((h) => {
    if (h.classList.contains("ph-shop3")) return;
    h.classList.add("ph-shop3");
    const ring = h.querySelector(".ph-logo-ring"); if (ring) ring.outerHTML = storeLogo(o, "ph-store");
    const tg = h.querySelector(".ph-tag"); if (tg) tg.textContent = `${String(o.code || "").toUpperCase()} · BRANCH ${bidText(o)}`;
    const ad = h.querySelector(".ph-addr"); if (ad) ad.textContent = String(o.address || "").toUpperCase();
  });
  // 3.99.309: dates on the shop papers read NOV-11-2026
  const shopDate = (d) => { const t = String(d || "").slice(0, 10); if (!/^\d{4}-\d{2}-\d{2}$/.test(t)) return mdy(d); const x = new Date(t + "T00:00:00");
    return `${x.toLocaleDateString("en-US", { month: "short" }).toUpperCase()}-${String(x.getDate()).padStart(2, "0")}-${x.getFullYear()}`; };
  // 3.99.578: LAST 30 DAYS on the sales papers, A PLAIN BUSINESS BAR CHART (no candles): a blue bar a day with sales (from
  // zero), the gold 7-day average line (the trend) and the amounts on the right; the head says UP or DOWN against the 30
  // days before. Only the days with sales, side by side (no empty days).
  async function last30(o, end) {
    const e = String(end || today()).slice(0, 10), [y, mo, d] = e.split("-").map(Number);
    const all = Array.from({ length: 66 }, (_, i) => { const x = new Date(y, mo - 1, d - 65 + i); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}-${String(x.getDate()).padStart(2, "0")}`; }), days = all.slice(36);
    const { data } = await Promise.resolve(sb.from("outlet_sales").select("sale_date, total").eq("outlet_id", o.id).gte("sale_date", all[0]).lte("sale_date", e)).then((r) => r, () => ({ data: [] }));
    const by = new Map(); (data || []).forEach((r) => { const k = String(r.sale_date).slice(0, 10); by.set(k, (by.get(k) || 0) + num(r.total)); });
    const on = days.map((k) => by.get(k) || 0).filter((v) => v > 0);
    if (!on.length) return "";
    const total = on.reduce((a, b) => a + b, 0), avg = total / on.length, before = all.slice(6, 36).map((k) => by.get(k) || 0).filter((v) => v > 0);
    const prev = before.length * 2 >= on.length ? before.reduce((a, b) => a + b, 0) : 0; // compared only when those days have sales too
    const rec = all.filter((k) => by.get(k) > 0), tv = rec.map((k) => by.get(k));
    const shown = days.filter((k) => by.get(k) > 0);
    const cs = shown.map((k) => { const i = rec.indexOf(k), w = tv.slice(Math.max(0, i - 6), i + 1); return { c: tv[i], ma: w.reduce((a, b) => a + b, 0) / w.length }; });
    const W = 860, H = 120, top = 8, R = 42, bw = (W - R) / Math.max(shown.length, 12), X = (i) => i * bw + bw / 2, f1 = (v) => v.toFixed(1);
    const sc = E.niceTicks(0, Math.max(1, ...cs.map((x) => Math.max(x.c, x.ma))) * 1.08, 3), y0 = (v) => top + (H - top) * (1 - (v - sc.bot) / (sc.top - sc.bot)), cw = Math.max(3, Math.min(18, bw * 0.66));
    const grid = sc.ticks.filter((v) => v >= sc.bot && v <= sc.top).map((v) => `<line x1="0" x2="${W - R}" y1="${f1(y0(v))}" y2="${f1(y0(v))}" stroke="#e3e9f4" stroke-width="1"/><text x="${W - R + 5}" y="${f1(y0(v) + 3)}">${E.kNum(v)}</text>`).join("");
    const bars = cs.map((x, i) => `<rect x="${f1(X(i) - cw / 2)}" y="${f1(y0(x.c))}" width="${f1(cw)}" height="${f1(Math.max(1, y0(0) - y0(x.c)))}" rx="1" fill="#7f9fdc"/>`).join("");
    const ma = `<polyline points="${cs.map((x, i) => `${f1(X(i))},${f1(y0(x.ma))}`).join(" ")}" fill="none" stroke="#b8860b" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"/>`;
    const MON = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
    const lab = shown.map((k, i) => `<text x="${f1(X(i))}" y="${H + 13}" text-anchor="middle">${!i || k.slice(5, 7) !== shown[i - 1].slice(5, 7) ? MON[+k.slice(5, 7) - 1] + " " : ""}${+k.slice(8)}</text>`).join("");
    const pc = prev ? ((total - prev) / prev) * 100 : 0, trend = prev ? ` · <b class="${total >= prev ? "s30-up" : "s30-dn"}">${total >= prev ? "▲ UP" : "▼ DOWN"} ${Math.abs(pc).toFixed(1)}% vs 30 days before</b>` : "";
    return `<div class="soa-sec s30"><h4>Last 30 Days <span>${esc(shopDate(days[0]))} – ${esc(shopDate(e))} · Total PHP ${peso(total)} · Average PHP ${peso(avg)} · ${on.length} sales days${trend}</span></h4>
      <svg class="s30-svg" viewBox="0 -4 ${W} ${H + 20}" role="img" aria-label="Daily sales of the last 30 days">${grid}
        <line x1="0" x2="${W - R}" y1="${H}" y2="${H}" stroke="#c9d3e6" stroke-width="1"/>${bars}${ma}${lab}</svg></div>`;
  }
  async function printDay(o, date, sales, exps, mine, prev = 0, staff = []) {
    const mdy = shopDate; // 3.99.309
    if (!window.bwipjs) await E.needLib("bwip").catch(() => {}); // 3.99.754: else the first paper after opening the app lost its layout
    const r = sales.find((x) => x.sale_date === date) || {}, day = exps.filter((x) => x.exp_date === date);
    // 3.99.229: the sales record before this day (the cash left came from it)
    const dayBefore = () => sb.from("outlet_sales").select("id, sale_date, created_at").eq("outlet_id", o.id).lt("sale_date", date).order("sale_date", { ascending: false }).limit(1)
      .then(({ data }) => (data || []).find((x) => x.sale_date < date) || null, () => null);
    // 3.99.754: EMON HASAN verified this report (SQL 314; a report changed after that waits again and has no stamp)
    const verified = () => (r.id ? sb.from("sales_checks").select("status, decided_at, decided_by").eq("sale_id", r.id).maybeSingle().then(({ data }) => (data?.status === "verified" ? data : null), () => null) : null);
    // 3.99.385: the store manager of THAT day (who worked at this shop on that date, from the transfer history; SQL 167),
    // the one who recorded the day first; before 167 is run: the shop's staff of today
    const dayStaff = await Promise.resolve(sb.rpc("outlet_day_staff", { p_outlet: o.id, p_day: date })).then((x) => (x.error ? null : x.data || []), () => null);
    const onDuty = dayStaff || (staff || []).map((x) => x.employees).filter(Boolean);
    const resp = onDuty[0] || null;
    const [bossId, dh, before, ok] = await Promise.all([loadBoss([r.created_by, resp?.profile_id]), sb.from("outlet_day_hours").select("*").eq("outlet_id", o.id).eq("day", date).maybeSingle().then((r) => r.data, () => null), dayBefore(), verified()]);
    // 3.99.756: Activities show WHO by the EOID, not the name (an employee without an ID card yet: the employee no)
    await Promise.all([E.eoidsReady?.(), E.loadSigners?.([ok?.decided_by, ...day.map((x) => x.created_by)].filter(Boolean)).catch(() => {})]);
    const eoidBy = (id, name) => { const n = String(name || "").trim().toUpperCase(), who = onDuty.find((e) => E.fullName(e).toUpperCase() === n);
      const no = E.eoidOf?.(id) || (n === BOSS ? bossStamp(bossId).eoid : who?.employee_no) || ""; return E.eoidNo?.(no) || no; };
    const xp = day.filter((x) => x.kind === "daily"), co = day.filter((x) => x.kind === "cashout");
    const fmt = (n) => Number(n || 0).toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const P = mine ? fmt : peso, tot = num(r.total), ex = sum(xp, "amount"), gc = nonCash(r), paidOut = sum(co, "amount");
    const cashAfterCost = num(prev) + num(r.cash) - ex;
    const left = cashAfterCost - paidOut;
    const no = dsrNo(o, date);
    const reportCode = E.pdf417DataUrl(no);
    // 3.99.571: no chart on the Daily Sales Report (the Director: it must fit one page)
    const row = (k, v, cls = "") => `<tr class="${cls}"><td>${k}</td><td class="num">${v}</td></tr>`;
    // 3.99.754: the box shows the saved amounts of the cash drawer and the time the system saved them; no title, no PENDING or VERIFIED
    const savedAt = [r, ...xp, ...co].flatMap((x) => [x.created_at, x.updated_at]).filter(Boolean).map((x) => new Date(x)).sort((a, b) => b - a)[0];
    const drawer = (cls, k, v) => `<em class="${cls}"><i>${k}</i><u>PHP ${P(v)}</u></em>`;
    const cashBox = !r.id ? "" : `<div class="dsr-cash"><span class="eo-stamp vst${left < 0 ? " bad" : ""}"><span class="st-rows">${drawer("", "OPENING CASH", num(prev))}${drawer("", "CASH SALES", num(r.cash))}${drawer("st-less", "EXPENSES", ex)}${drawer("st-less", "CASH OUT", paidOut)}${drawer("st-sum", left < 0 ? "CASH SHORT" : "CASH BALANCE", left)}</span>${savedAt ? `<small>${esc(mdy(E.isoDay(savedAt)))} · ${esc(savedAt.toLocaleTimeString("en-US", { timeZone: "Asia/Manila", hour: "numeric", minute: "2-digit", second: "2-digit" }))}</small>` : ""}</span></div>`;
    const list = (title, rows, cols) => `<div class="soa-sec"><h4>${title}</h4>${rows.length ? `<table class="soa-t"><thead><tr>${cols.map(([l, n]) => `<th${n ? ' class="num"' : ""}>${l}</th>`).join("")}</tr></thead><tbody>${rows.join("")}</tbody></table>` : `<div class="soa-none">None this day.</div>`}</div>`;
    const page = `<div class="soa-doc" data-one-page>${E.printHead("DAILY SALES REPORT", `<div class="soa-no"><small>Sales Record No</small><b class="mono">${esc(no)}</b><small>BRANCH ${esc(bidText(o))}</small><small>${esc(mdy(date))}</small></div>`)}
      <div class="soa-info"><div><small>Store</small><b>${esc(o.code)}${o.name !== o.code ? ` · ${esc(o.name)}` : ""}</b></div><div><small>Date</small><b>${esc(mdy(date))}</b></div>
        <div class="w2"><small>Address</small><b>${esc(o.address || "—")}</b></div><div><small>Opening Hours</small><b>${esc(hoursOf(o) || "—")}</b></div>
        ${resp ? `<div class="dsr-resp"><small>Store Manager</small><b>${esc(E.fullName(resp).toUpperCase())}${resp.employee_no ? `<i>${esc(resp.employee_no)}</i>` : ""}</b></div>` : ""}
        <div class="dsr-resp ${resp ? "w2" : "w1"}"><small>Report Submitted By</small><b>${esc(BOSS)}${(() => { const e = bossStamp(bossId).eoid; return e ? `<i>${esc(e)}</i>` : ""; })()}</b></div>
        ${r.note ? `<div class="w3"><small>Note</small><b>${esc(r.note)}</b></div>` : ""}</div>
      <div class="soa-tiles t4">${[["Net Sales", tot, "in"], ["GCash", gc, "pay"], ["Cash", num(r.cash), "in"], ["From Yesterday", prev, "pay"], ["Expenses", ex, "out"], ["Cash After Cost", cashAfterCost, "pay"], ["Cash Out", paidOut, "co"], ["Cash Balance", left, `bal${left < 0 ? " neg" : ""}`]].map(([k, v, c]) => `<div class="soa-tile ${c}"><small>${k}</small><b>PHP ${P(v)}</b></div>`).join("")}</div>
      <div class="soa-sec"><h4>Sales</h4><table class="soa-t"><tbody>${PAY.map(([k, l]) => row(l, P(r[k]))).join("")}${row("<b>TOTAL NET SALES</b>", `<b>${P(tot)}</b>`, "tot")}${r.pcs_sold != null ? row("Quantity", `${pcs(r.pcs_sold)} PCS`) : ""}</tbody></table></div>
      ${list("Expenses", xp.map((x) => `<tr><td>DAILY OPERATION COST</td><td class="num"><b>${P(x.amount)}</b></td></tr>`), [["Description"], ["Amount", 1]])}
      ${list("Cash Out", co.map((x) => `<tr><td>${esc(x.payee || "—")}</td><td class="num"><b>${P(x.amount)}</b></td></tr>`), [["Cash Out To"], ["Amount", 1]])}
      <div class="soa-sec"><h4>I Received</h4><table class="soa-t"><tbody>
        ${row("GCash received", P(gc))}${row("Cash received", P(paidOut))}${row("<b>Total received</b>", `<b>${P(gc + paidOut)}</b>`, "tot")}
        ${row("Cash Balance", P(left))}
      </tbody></table></div>
      ${(() => { // 3.99.226: every activity of the day, each with its TRX ID; the employees on duty
        // 3.99.801: NAME, EOID, DATE TIME, AMOUNT, ACTIVITY, TRX ID; only here the full record ID, not the short TRX ID (both asked by EMON HASAN)
        const tm = (at) => (at ? `${mdy(E.isoDay(new Date(at)))} ${new Date(at).toLocaleTimeString("en-US", { timeZone: "Asia/Manila", hour: "numeric", minute: "2-digit" })}` : "—");
        const who = (id, name) => { const n = String(name || "").trim().toUpperCase(), e = id && onDuty.find((x) => x.profile_id === id); return { by: e ? E.fullName(e) : n, no: eoidBy(id, n) }; };
        const acts = [
          ...(r.id && prev > 0.004 && before ? [{ at: r.created_at, what: `Cash balance from ${mdy(before.sale_date)} added`, amt: prev, by: "SYSTEM", id: before.id }] : []),
          ...(r.id ? [{ at: r.created_at, what: "Sales recorded", amt: tot, ...who(r.created_by, r.created_by_name), id: r.id }] : []),
          ...(r.id && r.updated_at && String(r.updated_at).slice(0, 16) !== String(r.created_at).slice(0, 16) ? [{ at: r.updated_at, what: "Sales changed", amt: tot, id: r.id }] : []),
          ...xp.map((x) => ({ at: x.created_at, what: "Daily operation cost", amt: x.amount, ...who(x.created_by, x.created_by_name), id: x.id })),
          ...co.map((x) => ({ at: x.created_at, what: `Cash out to ${x.payee || "—"}`, amt: x.amount, ...who(x.created_by, x.created_by_name), id: x.id })),
          ...(dh ? [{ at: dh.updated_at, what: `Hours of the day · ${dh.opens || "—"} – ${dh.closes || "—"}${dh.note ? ` · ${dh.note}` : ""}`, ...who("", dh.set_by_name) }] : []),
          ...(ok ? [{ at: ok.decided_at, what: "Sales report verified", amt: tot, ...who(ok.decided_by, BOSS), id: r.id }] : [])
        ].sort((a, b) => String(a.at || "").localeCompare(String(b.at || "")));
        const duty = onDuty;
        return `${acts.length ? `<div class="soa-sec dsr-acts"><h4>Activities</h4><table class="soa-t"><thead><tr><th>Name</th><th>EOID</th><th>Date Time</th><th class="num">Amount</th><th>Activity</th><th>TRX ID</th></tr></thead><tbody>
          ${acts.map((a) => `<tr><td>${esc(String(a.by || "—").toUpperCase())}</td><td data-eo-raw>${esc(a.no || "—")}</td><td>${esc(tm(a.at))}</td><td class="num">${a.amt == null ? "" : P(a.amt)}</td><td>${esc(a.what)}</td><td class="dsr-trx">${esc(String(a.id || "").toUpperCase())}</td></tr>`).join("")}</tbody></table></div>` : ""}
          ${duty.length > 1 ? `<div class="soa-sec dsr-duty"><h4>Employees on Duty</h4>${duty.length ? `<div class="dsr-names">${duty.map((e) => `<span><b>${esc(E.fullName(e).toUpperCase())}</b>${e.employee_no ? ` · ${esc(e.employee_no)}` : ""}${e.position ? ` · ${esc(String(e.position).toUpperCase())}` : ""}</span>`).join("")}</div>` : `<div class="soa-none">No employee assigned.</div>`}</div>` : ""}`;
      })()}
      ${dsrSign(bossId, mdy(date), cashBox, { image: reportCode, serial: no }, r.id, { cash: P(paidOut), gcash: P(gc), total: P(gc + paidOut) }, !!ok)}</div>`;
    E.openPreview(`Daily Sales Report ${o.code} ${mdy(date)}`, [page], { trx: r.id, issuedOn: date, date });
    // Keep the header barcode; the single report TRX ID sits below the lower barcode under the Director stamp.
    storeHead(o);
    // 3.99.303: the report no barcode goes up into the head, under DAILY SALES REPORT
    $$(".preview .page").forEach((pg) => {
      pg.classList.add("dsr-page");
      if (r.id) pg.querySelector(":scope > .pg-trx")?.remove(); // the single TRX ID is beside the PDF417 below the Director's stamp
      const t = ok && pg.querySelector(".ph2 .ph-mid > .ph-title, .ph2 .ph-mid > .ph-tw > .ph-title");
      if (!t) return;
      if (!t.parentElement.matches(".ph-tw")) { const w = document.createElement("span"); w.className = "ph-tw"; t.replaceWith(w); w.append(t); }
      t.insertAdjacentHTML("afterend", `<span class="dsr-ok" title="Verified by ${esc(BOSS)}"><b><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12.5l5 5L20 6.5" fill="none" stroke="currentColor" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round"/></svg>VERIFIED</b><small>${esc(mdy(E.isoDay(new Date(ok.decided_at))))}</small></span>`);
    });
  }

  // ======================================================================
  // 3.99.642: THE SHOP'S OWN CUSTOMER ACCOUNT (SQL 234). The system makes it with the shop and locks it to the shop. Here:
  // what the shop has to pay, its unpaid invoices, purchase orders and payments, and the buttons of the account.
  // ======================================================================
  // 3.99.646: the Director chooses the store's own account (SQL 235); after that it is locked for good
  function chooseStoreAccount(o) {
    const m = E.modal(`${o.code} · Choose Store Account`, `<div class="sa-pick"><p class="hint">Choose an approved customer account. ${ic("lock")} <b>After you save, nobody can change it.</b></p><div id="saPick"></div></div>`,
      `<button type="button" class="btn" data-x>Cancel</button><button type="button" class="btn primary" id="saSet" disabled>${ic("lock")} Save and Lock</button>`, { wide: true });
    $("[data-x]", m.el).onclick = () => m.close();
    let cust = null;
    E.customerPicker($("#saPick", m.el), { statuses: ["active"], onPick: (c) => { cust = c; $("#saSet", m.el).disabled = !c; } });
    $("#saSet", m.el).onclick = async (e) => {
      if (!cust) return;
      if (!(await E.confirmBox(`Make <b>${esc(E.fullName(cust))}</b> (${esc(cust.account_no || "")}) the Store Account of <b>${esc(o.code)}</b>?<br><br>It can never be changed.`, { title: "Save and Lock", ok: "Save and Lock" }))) return;
      // 3.99.647: the Director's password or passkey first
      if (!E.directorAuth || !(await E.directorAuth(`Lock the Store Account of ${o.code}`))) return;
      E.setBusy(e.target, true, "Saving");
      const { error } = await sb.rpc("shop_account_set", { p_outlet: o.id, p_customer: cust.id });
      if (error) { E.setBusy(e.target, false); return toast(/shop_account_set|PGRST202|schema cache/i.test(error.message || "") ? "Server update 235 is missing." : error.message || "Could not save.", true); }
      m.close(); toast(`${E.fullName(cust)} is now the Store Account of ${o.code} (locked).`); o.customer_id = cust.id; E.route();
    };
  }
  // ---------- 3.99.744: VERIFY SALES (314): only VERIFIED store sales go to the office's books (EMON HASAN) ----------
  const checkPill = (c) => (c.status === "verified" ? E.pill("verified", "VERIFIED") : c.status === "rejected" ? E.pill("rejected", "REJECTED") : E.pill("pending", "WAITING"));
  V.salescheck = async () => {
    if (!E.S.mainDirector) { location.hash = "outlets"; return; }
    E.shell("salescheck", "Verify Sales", `<div id="scBody">${busy()}</div>`);
    const here = E.stillHere();
    const { data, error } = await sb.rpc("sales_check_list");
    if (!here()) return;
    if (error || !data) { $("#scBody").innerHTML = !error || /sales_check|PGRST202/i.test(`${error.code} ${error.message}`) ? `<div class="empty">Verify Sales is not ready: server update 314 is missing.</div>` : `<div class="empty">${esc(E.whyText(error))}</div>`; return; }
    const wait = data.waiting || [], done = data.done || [], P = (v) => `PHP ${peso(v)}`;
    const line = (k, v, cls = "") => `<div class="${cls}"><span>${k}</span><b>${v}</b></div>`;
    const card = (r) => `<article class="sc-card" data-id="${esc(r.id)}">
        <header><a href="#outlet/${esc(r.outlet_id)}/${esc(r.day.slice(0, 7))}"><b>${esc(r.code)}</b>${r.name && r.name !== r.code ? ` <span>${esc(r.name)}</span>` : ""}</a><time>${esc(mdy(r.day))}</time></header>
        <div class="sc-total"><small>Total Sales</small><b>${P(r.total)}</b>${r.changed ? E.pill("partial", "CHANGED") : ""}</div>
        <div class="sc-lines">${line("Cash", P(r.cash))}${line("GCash", P(r.gcash))}${num(r.other) ? line("Other", P(r.other)) : ""}${line("Expenses", P(r.expenses))}${line("Cash out", P(r.cashout))}${r.pcs != null ? line("Quantity", pcs(r.pcs)) : ""}
          ${r.changed && r.office != null ? line("In the office books now", P(r.office), "old") : ""}</div>
        <p class="sc-by">${r.by_name ? `Recorded by ${esc(r.by_name)}` : ""}${r.note ? `<br>${esc(r.note)}` : ""}</p>
        <footer><button type="button" class="btn sc-ok" data-ok="${esc(r.id)}">${ic("check")} VERIFIED</button><button type="button" class="btn sc-no" data-no="${esc(r.id)}">${ic("x")} REJECTED</button></footer></article>`;
    // the last email is named only when it was not sent (3.99.750)
    const mail = data.mail, mailText = mail && mail.result && mail.result !== "sent" ? ` The last email was not sent (${E.dateTime(mail.at)}).` : "";
    const late = new Date().toLocaleTimeString("en-GB", { timeZone: "Asia/Manila", hour12: false }) >= "23:30";
    $("#scBody").innerHTML = `${data.missing ? `<div class="banner warn">${ic("info")} <span>No sales report for ${esc(mdy(data.last_day))}: <b>${esc(data.missing)}</b></span></div>` : ""}
      ${wait.length ? `<div class="sc-top"><div><small>${wait.length} report${wait.length === 1 ? "" : "s"} waiting</small><b>${P(sum(wait, "total"))}</b></div>${wait.length > 1 ? `<button type="button" class="btn sc-ok" id="scAll">${ic("check")} VERIFY ALL</button>` : ""}</div><div class="sc-cards">${wait.map(card).join("")}</div>`
        : `<div class="empty">Nothing to verify. The next request comes ${late ? "tomorrow" : "today"} at 11:30 PM.</div>`}
      <section class="box"><h3>Last 31 Days</h3><div class="in" id="scDone"></div></section>
      <p class="sc-mail">${ic("mail")} <span>No answer after 1 hour: you get a message and an email.${esc(mailText)}</span></p>`;
    $("#scDone").innerHTML = E.grid({ cols: [{ label: "Store", html: (r) => `<b>${esc(r.code)}</b><br><small>${esc(mdy(r.day))}</small>` }, { label: "Sales (PHP)", num: true, get: (r) => peso(r.total) },
      { label: "Status", html: (r) => `${checkPill(r)}${r.reason ? `<br><small>${esc(r.reason)}</small>` : ""}` }], rows: done, onRow: true, empty: "No answers yet." });
    E.bindGrid($("#scDone"), done, (r) => (location.hash = `outlet/${r.outlet_id}/${r.day.slice(0, 7)}`));
    const send = async (rows, ok, reason, btn) => {
      btn.disabled = true;
      const r = await sb.rpc("sales_check_decide", { p_rows: rows.map((x) => ({ id: x.id, total: x.total })), p_ok: ok, p_reason: reason });
      btn.disabled = false;
      if (r.error) return fail(r.error, "Not saved");
      E.todoItems?.(true);
      toast(ok ? `Verified: ${P(sum(rows, "total"))} is in the office books.` : `Rejected. ${rows[0].code} is asked to correct it.`);
      if (here()) E.route();
      return true;
    };
    const of = (id) => wait.find((x) => x.id === id);
    $$("[data-ok]", $("#scBody")).forEach((b) => (b.onclick = () => send([of(b.dataset.ok)], true, null, b)));
    $$("[data-no]", $("#scBody")).forEach((b) => (b.onclick = () => {
      const r = of(b.dataset.no);
      const m = E.modal(`${r.code} · Reject`, `<div class="sc-why"><label for="scWhy">Why is it rejected? *</label><input type="text" id="scWhy" maxlength="300" placeholder="Example: the cash is not correct"></div>`,
        `<button type="button" class="btn" data-x>Cancel</button><button type="button" class="btn danger" id="scNo">${ic("x")} REJECTED</button>`);
      $("[data-x]", m.el).onclick = () => m.close();
      $("#scNo", m.el).onclick = async (e) => { const why = $("#scWhy", m.el).value.trim(); if (!why) return toast("Write why it is rejected.", true); if (await send([r], false, why, e.currentTarget)) m.close(); };
    }));
    if ($("#scAll")) $("#scAll").onclick = async (e) => { const b = e.currentTarget;
      if (await E.confirmBox(`Verify all <b>${wait.length}</b> reports, <b>${P(sum(wait, "total"))}</b>?`, { title: "Verify All", ok: "VERIFIED" })) send(wait, true, null, b); };
    E.setRecords(`Waiting: ${wait.length}`);
  };

  // ---------- 3.99.740: STORE STOCK (311): last count + invoiced to the Store Account - returned - sold = pcs now ----------
  const NEED311 = `<div class="empty">Store stock is not ready: server update 311 is missing.</div>`;
  const no311 = (e) => /store_stock|store_count|PGRST202/i.test(`${e?.code} ${e?.message}`);
  const pcsText = (n) => `${pcs(n)} pc${Math.abs(num(n)) === 1 ? "" : "s"}`;
  const diffPill = (d) => (d == null ? "" : num(d) === 0 ? E.pill("paid", "MATCHED") : num(d) < 0 ? E.pill("overdue", `SHORT ${pcs(-d)}`) : E.pill("partial", `OVER ${pcs(d)}`));

  // every store in one table: its pcs and its account (the Director)
  V.storestock = async () => {
    if (!isAdmin()) { location.hash = "outlets"; return; }
    E.shell("storestock", "Stock and Accounts", `<div id="skBody">${busy()}</div>`);
    const here = E.stillHere();
    const { data, error } = await sb.rpc("store_stock");
    if (!here()) return;
    if (error || !data) { $("#skBody").innerHTML = !error || no311(error) ? NEED311 : `<div class="empty">${esc(E.whyText(error))}</div>`; return; }
    const ids = data.map((r) => r.customer_id).filter(Boolean);
    const bal = ids.length ? await sb.from("customer_balances").select("customer_id, balance_due").in("customer_id", ids) : { data: [] };
    if (!here()) return;
    const due = new Map((bal.data || []).map((b) => [b.customer_id, num(b.balance_due)]));
    const rows = data.filter((r) => r.status !== "closed" || num(r.now) !== 0 || Math.abs(due.get(r.customer_id) || 0) > 0.004);
    const counted = rows.filter((r) => r.day), first = rows.length - counted.length;
    const noPcs = sum(counted, "days_no_pcs"), noInv = sum(counted, "invoices_no_pcs"), toPay = sum(rows, (r) => Math.max(0, due.get(r.customer_id) || 0));
    const warn = [first ? `${first} store${first === 1 ? " has" : "s have"} no count yet. Open the store and press <b>Stock Count</b>.` : "",
      noPcs ? `${noPcs} sales day${noPcs === 1 ? " has" : "s have"} no <b>Quantity</b>, so the pcs now can be too high.` : "",
      noInv ? `${noInv} store invoice${noInv === 1 ? " has" : "s have"} no pcs.` : ""].filter(Boolean);
    $("#skBody").innerHTML = `<div class="sa-kpis sk-kpis"><div class="sa-k"><small>Pcs in the Stores</small><b>${pcs(sum(counted, "now"))}</b></div><div class="sa-k${toPay > 0.004 ? " warn" : ""}"><small>Stores Still to Pay</small><b>${bal.error ? "—" : `PHP ${peso(toPay)}`}</b></div></div>
      ${warn.length ? `<div class="banner warn">${ic("info")} <span>${warn.join("<br>")}</span></div>` : ""}<div id="skRes"></div>`;
    $("#skRes").innerHTML = E.grid({ cols: [{ label: "Store", html: (r) => `<b>${esc(r.code)}</b>${r.name && r.name !== r.code ? `<br><small>${esc(r.name)}</small>` : ""}` },
      { label: "Pcs Now", num: true, html: (r) => (r.day ? `<b>${pcs(r.now)}</b>` : "—") },
      { label: "Last Count", html: (r) => (r.day ? `${pcsText(r.counted)}<br><small>${esc(mdy(r.day))}</small>` : E.pill("pending", "NOT COUNTED")) },
      { label: "Came In", num: true, get: (r) => (r.day ? pcs(r.in) : "—") }, { label: "Returned", num: true, get: (r) => (r.day ? pcs(r.returned) : "—") }, { label: "Sold", num: true, get: (r) => (r.day ? pcs(r.sold) : "—") },
      { label: "At Last Count", html: (r) => diffPill(r.diff) || "—" },
      { label: "To Pay (PHP)", num: true, get: (r) => (!r.customer_id ? "No account" : due.has(r.customer_id) ? peso(due.get(r.customer_id)) : "—") }], rows, onRow: true, empty: "No store yet." });
    E.bindGrid($("#skRes"), rows, (r) => (location.hash = "outlet/" + r.id));
    E.setRecords(`Stores: ${rows.length}`);
  };

  // count one store at the end of a day; the employee does not see the system's number, the Director does
  async function stockCount(o) {
    const m = E.modal(`${o.code} · Stock Count`, `<div class="sa-body">
        <div class="formgrid ol-form"><div><label for="skDay">Counted at the end of</label><input type="date" id="skDay" value="${today()}" max="${today()}"></div>
          <div><label for="skPcs">Pcs counted *</label><input type="number" id="skPcs" min="0" step="1" inputmode="numeric" placeholder="0"></div>
          <div class="span2"><label for="skNote">Note</label><input type="text" id="skNote" maxlength="300"></div></div>
        <section class="sa-sec"><h4>Counts</h4><div id="skList">${busy()}</div></section></div>`,
      `<button type="button" class="btn" data-x>Close</button><button type="button" class="btn primary" id="skSave">${ic("check")} Save Count</button>`, { wide: true });
    $("[data-x]", m.el).onclick = () => m.close();
    const list = async () => {
      const { data, error } = await sb.rpc("store_counts_of", { p_outlet: o.id }), el = $("#skList", m.el);
      if (!el) return;
      if (error || !data) { el.innerHTML = !error || no311(error) ? NEED311 : `<div class="empty">${esc(E.whyText(error))}</div>`; return; }
      el.innerHTML = data.map((c) => `<div class="ol-li"><div class="ol-li-m"><b>${pcsText(c.pcs)}</b><small>${esc(mdy(c.day))} · ${esc(c.by || "")}${c.system != null ? ` · system ${pcs(c.system)}` : ""}${c.note ? ` · ${esc(c.note)}` : ""}</small></div>${c.system != null ? diffPill(num(c.pcs) - num(c.system)) : ""}${isAdmin() ? `<button type="button" class="btn small" data-skundo="${esc(c.id)}">Take Back</button>` : ""}</div>`).join("") || empty("No count yet. The first count is the start of the stock.");
      $$("[data-skundo]", el).forEach((b) => (b.onclick = async () => {
        const c = data.find((x) => x.id === b.dataset.skundo);
        if (!(await E.confirmBox(`Take back the count of <b>${esc(mdy(c.day))}</b> (${pcsText(c.pcs)})?`, { title: "Take Back", ok: "Take Back", danger: true }))) return;
        b.disabled = true;
        const r = await sb.rpc("store_count_undo", { p_id: c.id });
        if (r.error) { b.disabled = false; return fail(r.error, "Could not take it back"); }
        toast("Count taken back."); list();
      }));
    };
    $("#skSave", m.el).onclick = async (e) => {
      const v = $("#skPcs", m.el).value.trim(), btn = e.currentTarget;
      if (!/^\d+$/.test(v)) return toast("Enter the pcs counted (a whole number).", true);
      btn.disabled = true;
      const { error } = await sb.rpc("store_count_save", { p_outlet: o.id, p_day: $("#skDay", m.el).value || null, p_pcs: Number(v), p_note: $("#skNote", m.el).value });
      btn.disabled = false;
      if (error) return fail(error, "Could not save");
      $("#skPcs", m.el).value = $("#skNote", m.el).value = ""; toast("Count saved."); list();
    };
    list();
  }

  async function shopAccount(o) {
    const m = E.modal(`${o.code} · Store Account`, `<div class="sa-body">${busy()}</div>`, `<button type="button" class="btn" data-x>Close</button>`, { wide: true });
    $("[data-x]", m.el).onclick = () => m.close();
    const el = $(".sa-body", m.el), cid = o.customer_id;
    if (!cid) {
      el.innerHTML = `<div class="sa-none">${ic("user")}<b>This store has no Store Account yet.</b><small>${isAdmin() ? "Choose the customer account of this store. After you save, it is locked." : "The Director chooses it."}</small>
        ${isAdmin() ? `<button type="button" class="btn primary" data-sachoose>${ic("user")} Choose Store Account</button>` : ""}</div>`;
      if ($("[data-sachoose]", el)) $("[data-sachoose]", el).onclick = () => { m.close(); chooseStoreAccount(o); };
      return;
    }
    const [c, bal, invs, ords, pays, blank] = await Promise.all([
      sb.from("customers").select("id, first_name, middle_name, last_name, account_no, status").eq("id", cid).maybeSingle().then((r) => r.data, () => null),
      sb.from("customer_balances").select("*").eq("customer_id", cid).maybeSingle().then((r) => r.data || {}, () => ({})),
      sb.from("invoice_balances").select("id, invoice_no, invoice_date, due_date, total_amount, balance").eq("customer_id", cid).order("invoice_date", { ascending: false }).limit(100).then((r) => r.data || [], () => []),
      E.customerOrdersOf ? E.customerOrdersOf(cid).then((r) => r || [], () => []) : [],
      sb.from("payments_received").select("id, receipt_no, paid_date, amount").eq("customer_id", cid).order("paid_date", { ascending: false }).limit(30).then((r) => r.data || [], () => []),
      isAdmin() ? Promise.resolve(sb.rpc("shop_account_is_blank", { p_customer: cid })).then((r) => r.data === true, () => false) : false]);
    if (!el.isConnected) return;
    if (!c) { el.innerHTML = empty("The customer account could not be read. Check your connection and try again."); return; }
    const due = num(bal.balance_due), open = invs.filter((r) => num(r.balance) > 0.004), active = c.status === "active";
    const li = (href, no, sub, amt, cls = "") => `<a class="ol-li link" href="${href}"><div class="ol-li-m"><b class="mono">${esc(no)}</b><small>${sub}</small></div><em class="ol-amt ${cls}">PHP ${peso(amt)}</em></a>`;
    const sec = (t, n, html, none) => `<section class="sa-sec"><h4>${t}${n ? ` <em>${n}</em>` : ""}</h4>${html || empty(none)}</section>`;
    const go = (href, icon, label, main = "") => `<a class="os-tile${main}" href="${href}">${ic(icon)}<span>${label}</span></a>`;
    el.innerHTML = `<a class="sa-head" href="#customer/${esc(c.id)}">${ic("user")}<div><b>${esc(E.fullName(c))}</b><small class="mono">${esc(c.account_no || "")}</small></div><span class="sa-lock">${ic("lock")} Store Account</span></a>
      <div class="sa-kpis"><div class="sa-k ${due > 0.004 ? "warn" : due < -0.004 ? "credit" : "ok"}"><small>To Pay</small><b>PHP ${peso(due)}</b></div><div class="sa-k"><small>Invoiced</small><b>PHP ${peso(bal.total_invoiced)}</b></div><div class="sa-k"><small>Paid</small><b>PHP ${peso(bal.total_paid)}</b></div></div>
      <nav class="os-tiles sa-tiles" aria-label="Account actions">
        ${active && E.canWrite("invoices") ? go(`#newinvoice/${c.id}`, "receipt", "Add Invoice", " main") : ""}
        ${["active", "suspended"].includes(c.status) && (E.canWrite("payments") || E.canWrite("invoices")) ? go(`#newpayment/${c.id}`, "wallet", "Record Payment") : ""}
        ${active && E.canWrite("eooffice") && E.customerOrdersOf ? go(`#newcustorder/${c.id}`, "box", "Purchase Order") : ""}
        ${go(`#customer/${c.id}`, "folder", "Open Account")}</nav>
      ${sec("Unpaid Invoices", open.length, open.map((r) => li(`#invoice/${esc(r.id)}`, r.invoice_no, `${esc(mdy(r.invoice_date))} · due ${esc(mdy(r.due_date))}`, r.balance, "out")).join(""), "No unpaid invoice.")}
      ${sec("Purchase Orders", ords.length, ords.slice(0, 20).map((r) => `<a class="ol-li link" href="#custorder/${esc(r.id)}"><div class="ol-li-m"><b class="mono">${esc(r.order_no || "")}</b><small>${esc(mdy(r.order_date))} · ${esc(String(r.status || "").toUpperCase())}</small></div><em class="ol-amt">PHP ${peso(r.total_amount)}</em></a>`).join(""), "No purchase order.")}
      ${sec("Payments", pays.length, pays.map((r) => li(`#payment/${esc(r.id)}`, r.receipt_no, esc(mdy(r.paid_date)), r.amount, "in")).join(""), "No payment yet.")}
      ${sec("All Invoices", invs.length, invs.slice(0, 30).map((r) => li(`#invoice/${esc(r.id)}`, r.invoice_no, `${esc(mdy(r.invoice_date))}${num(r.balance) > 0.004 ? ` · balance PHP ${peso(r.balance)}` : " · PAID"}`, r.total_amount)).join(""), "No invoice yet.")}`;
    if (blank) { // 3.99.646: still the empty account the system made: the Director can choose another, once
      el.insertAdjacentHTML("afterbegin", `<div class="sa-choose">${ic("lock")}<span>Not locked yet. Use this account or choose your own.</span><button type="button" class="btn small primary" data-sachoose>${ic("user")} Choose My Own Account</button></div>`);
      $("[data-sachoose]", el).onclick = () => { m.close(); chooseStoreAccount(o); };
    }
    $$("a", el).forEach((x) => x.addEventListener("click", () => m.close()));
  }

  // 3.99.164: the STORE STATEMENT in a document layout: the company head, the shop, 5 summary boxes, the daily sales,
  // the expenses, the cash out and the account payments (each a table with its total), and the signatures. A long month
  // goes on to the next page (the table head is repeated there).
  async function printSoa(o, m, d) {
    const mdy = shopDate; // 3.99.309
    const resp = ((d.staff || []).map((x) => x.employees).filter(Boolean))[0] || null; // 3.99.282: the store's own employee signs, not who prints
    const bossId = await loadBoss([resp?.profile_id].filter(Boolean));
    const days = chainDays(d.sales, d.exps, d.open); // 3.99.220: the cash left goes on to the next day
    const xps = d.exps.filter((r) => r.kind !== "cashout").sort((a, b) => (a.exp_date < b.exp_date ? -1 : 1));
    const cos = d.exps.filter((r) => r.kind === "cashout").sort((a, b) => (a.exp_date < b.exp_date ? -1 : 1));
    const P = (v) => peso(v), Z = (v) => (num(v) ? peso(v) : "");
    const soaNo = `SOA-${o.code}-${m.replace("-", "")}`;
    const sdate = (x) => String(mdy(x) || "").replace(/^([A-Za-z]{3})[A-Za-z]*/, "$1");
    // the blocks of the statement, each with its height in "rows" (to fill the pages)
    const blocks = [];
    const head = `${E.printHead("STORE STATEMENT", `<div class="soa-no"><small>Statement No</small><b class="mono">${esc(soaNo)}</b><small>${esc(E.monthText(m))}</small></div>`)}`;
    const info = `<div class="soa-info">
        <div><small>Store</small><b>${esc(o.code)}${o.name !== o.code ? ` · ${esc(o.name)}` : ""}</b></div>
        <div><small>Period</small><b>${esc(E.monthText(m))}</b></div>
        <div class="w2"><small>Address</small><b>${esc(o.address || "—")}</b></div>
        <div><small>Opening Hours</small><b>${esc(hoursOf(o) || "—")}</b></div>
        <div><small>Monthly Rental</small><b>PHP ${P(o.monthly_rent)}</b></div>
        ${resp ? `<div class="w2 dsr-resp"><small>Store Manager</small><b>${esc(E.fullName(resp).toUpperCase())}${resp.employee_no ? `<i>${esc(resp.employee_no)}</i>` : ""}</b></div>` : ""}
        <div class="w2 dsr-resp"><small>Report Submitted By</small><b>${esc(BOSS)}${(() => { const e = bossStamp(bossId).eoid; return e ? `<i>${esc(e)}</i>` : ""; })()}</b></div>
        ${d.cust ? `<div class="w2"><small>Store Account</small><b>${esc(E.fullName(d.cust))} · ${esc(d.cust.account_no || "")}</b></div>` : ""}</div>`; // 3.99.305 // 3.99.642: the shop's account
    const tile = (k, v, cls = "") => `<div class="soa-tile ${cls}"><small>${k}</small><b>PHP ${P(v)}</b></div>`;
    // 3.99.818: two rows of four boxes: the total Cash and the total GCash first, as easy to see as the sales (EMON HASAN)
    const now = m === monthNow(), qty = d.sales.some((r) => r.pcs_sold != null) ? pcs(d.sales.reduce((t, r) => t + num(r.pcs_sold), 0)) : "";
    const tiles = `<div class="soa-tiles t4">${PAY.map(([k, l]) => tile(`Total ${esc(l)}`, sum(d.sales, k))).join("")}${tile("Net Sales", d.net, "in")}${tile("Expenses", d.op ?? d.out, "out")}
      ${tile("Cash Out", d.cash || 0, "co")}${tile(now ? "Cash Balance to Date" : "Closing Cash Balance", d.drawer, "pay")}${tile(now ? "Net Balance to Date" : "Closing Net Balance", d.pool, `bal${d.pool < 0 ? " neg" : ""}`)}
      <div class="soa-tile"><small>Sales Days${qty ? " · Quantity" : ""}</small><b>${d.sales.length}${qty ? ` · ${qty}` : ""}</b></div></div>`;
    blocks.push(head + info + tiles + await last30(o, m === monthNow() ? today() : monthEnd(m)).catch(() => ""));
    // a table: its title, its head, its rows (split over pages) and its total
    const table = (title, cols, rows, foot, cls = "") => {
      const th = `<tr>${cols.map(([l, n]) => `<th${n ? ' class="num"' : ""}>${l}</th>`).join("")}</tr>`;
      if (!rows.length) { blocks.push(`<div class="soa-sec"><h4>${title}</h4><div class="soa-none">None this month.</div></div>`); return; }
      blocks.push(`<div class="soa-sec soa-flow${cls ? ` ${cls}` : ""}"><h4>${title}</h4><table class="soa-t"><thead>${th}</thead><tbody>${rows.join("")}</tbody><tfoot>${foot}</tfoot></table></div>`);
    };
    // 3.99.917: the cash the store had at the start of the month (Cash Account)
    const openRow = d.open && num(d.open.amount) ? [`<tr><td colspan="${PAY.length + 4}">${d.open.from.endsWith("-01") ? "FROM THE MONTH BEFORE" : `CASH IN THE STORE · ${esc(sdate(d.open.from))}`}</td><td class="num"><b>${P(d.open.amount)}</b></td></tr>`] : [];
    table("Daily Sales", [["Date"], ...PAY.map(([, l]) => [l, 1]), ["Total Sales", 1], ["Expenses", 1], ["Cash Out", 1], ["Cash Balance", 1]],
      openRow.concat(days.map((x) => `<tr><td>${esc(sdate(x.dt))}</td>${PAY.map(([k]) => `<td class="num">${Z(x.r?.[k])}</td>`).join("")}<td class="num"><b>${Z(x.t)}</b></td><td class="num">${Z(x.ex)}</td><td class="num">${Z(x.co)}</td><td class="num"><b>${P(x.left)}</b></td></tr>`)),
      `<tr><td>TOTAL</td>${PAY.map(([k]) => `<td class="num">${P(sum(d.sales, k))}</td>`).join("")}<td class="num">${P(d.net)}</td><td class="num">${P(sum(days, "ex"))}</td><td class="num">${P(sum(days, "co"))}</td><td class="num">${P(d.drawer)}</td></tr>`);
    table("Expenses &amp; Bills", [["Date"], ["Type"], ["Paid To / Note"], ["Amount", 1]],
      xps.map((r) => `<tr><td>${esc(sdate(r.exp_date))}</td><td>${esc(String(KIND[r.kind] || r.kind || "").toUpperCase())}</td><td>${esc(payNote(r))}</td><td class="num"><b>${P(r.amount)}</b></td></tr>`),
      `<tr><td colspan="3">TOTAL EXPENSES</td><td class="num">${P(d.out)}</td></tr>`);
    // 3.99.752: the Cash Out section and its total stand out a little (soft gold); the Note column only when a note is written
    // 3.99.818: GCash and Cash in their own columns, each with its total; the GCash of a day stands on the line of that day
    const coRows = [...new Set([...d.sales.filter((r) => nonCash(r) > 0).map((r) => r.sale_date), ...cos.map((r) => r.exp_date)])].sort().flatMap((dt) => {
      const gc = d.sales.filter((r) => r.sale_date === dt).reduce((t, r) => t + nonCash(r), 0), list = cos.filter((r) => r.exp_date === dt);
      return (list.length ? list : [null]).map((r, i) => ({ dt, gc: i ? 0 : gc, cash: num(r?.amount), note: r?.note, to: [!i && gc ? "GCash" : "", r ? r.payee || "—" : ""].filter(Boolean).join(", ") }));
    });
    const coNote = (r) => (r.note && !/PAPER (SALES )?REPORT|RESTORED FROM/i.test(r.note) ? String(r.note).toUpperCase() : "");
    const noted = coRows.some(coNote);
    table("Cash Out", [["Date"], ["Cash Out To"], ...(noted ? [["Note"]] : []), ["GCash", 1], ["Cash", 1], ["Total", 1]],
      coRows.map((r) => `<tr><td>${esc(sdate(r.dt))}</td><td>${esc(r.to.toUpperCase())}</td>${noted ? `<td>${esc(coNote(r))}</td>` : ""}<td class="num">${Z(r.gc)}</td><td class="num">${Z(r.cash)}</td><td class="num"><b>${P(r.gc + r.cash)}</b></td></tr>`),
      `<tr><td colspan="${noted ? 3 : 2}">TOTAL CASH OUT</td><td class="num">${P(sum(coRows, "gc"))}</td><td class="num">${P(sum(coRows, "cash"))}</td><td class="num">${P(d.cash || 0)}</td></tr>`, "soa-co");
    if (d.cust) table("Account Payments", [["Receipt No"], ["Date"], ["Amount", 1]], // 3.99.642: paid to the shop's customer account
      [...(d.pays || [])].sort((a, b) => (a.paid_date < b.paid_date ? -1 : 1)).map((r) => `<tr><td class="mono">${esc(r.receipt_no || "")}</td><td>${esc(sdate(r.paid_date))}</td><td class="num"><b>${P(r.amount)}</b></td></tr>`),
      `<tr><td colspan="2">TOTAL ACCOUNT PAYMENTS</td><td class="num">${P(d.paid)}</td></tr>`);
    // the signatures
    blocks.push(dsrSign(bossId, mdy(isoNow()), "", "", "", {}, await monthVerified(d.sales))); // no Store Responsible signature; the tiles show the sums
    const html = [`<div class="soa-doc">${blocks.join("")}</div>`];
    // 3.99.752: the first print after opening the portal: the preview waited for the barcode maker, so the shop's logo, the
    // short rows and the signature place below were missed (company logo, 4 pages in place of 3)
    await E.needLib("bwip").catch(() => {});
    E.openPreview(`Store Statement ${o.code} ${E.monthText(m)}`, html, { trx: null, date: E.monthDay(m) });
    storeHead(o);
    $$(".preview .page").forEach((pg) => pg.classList.add("dsr-page")); // 3.99.374: the same clean close as the daily report; no barcode in the letterhead
  }
})();
