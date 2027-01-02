/* EMON OVERRUNS — HOLD ACCOUNT, inside Analysis (3.99.860, SQL 350; named Collection Area before 3.99.866).
   Every account with an overdue invoice is here by itself, and only here it is followed up (not on the customer's page any more):
   * NEW NOTICE (3.99.906, SQL 363): the own passcode first, then a new notice with its own ref no: the message and the paper.
     COPY MESSAGE, Email and Print only show the last notice again and add nothing.
   * FOLLOW UP: call or send the message, then write what the customer said and what was done. The account comes back by itself
     on the next follow-up day, again and again, until nothing is overdue.
   * ON HOLD: after 3 follow-ups without a payment (or at once by EMON HASAN) nothing new can be recorded.
   * RETURN: when it is paid, the return is asked on a printed paper, signed by hand and approved by EMON HASAN in Requests.
   * UNDER MONITORING: active again, but strictly inside the credit limit; more needs a second signed paper.
   For EMON HASAN and the employees with Customers and "See Balances & History". The rules are on the server. */
(() => {
  "use strict";
  const E = window.EO, V = window.EO_VIEWS;
  const { sb, esc, peso, mdy, $, $$, ic, busy, num } = E;

  const ANS_IC = { no_answer: "call", promised: "handshake", more_time: "clock", says_paid: "wallet", refused: "alert" };
  const ANSWER = { no_answer: "No answer", promised: "Promised to pay", more_time: "Asks for more time", says_paid: "Says it is paid", refused: "Refuses or has a problem" };
  const STEP = { hold: "ON HOLD", monitoring: "Returned · Under monitoring", end: "Monitoring ended", request: "Request made", rejected: "Request rejected", approved: "Request approved" };
  const php = (v) => `PHP ${peso(v)}`;
  const daysLate = (n) => `${n} day${n === 1 ? "" : "s"} late`;
  const at = (t) => { const d = new Date(t); return `${mdy(E.isoDay(d))} · ${d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}`; };
  const marks = (r) => `${r.status && r.status !== "active" ? E.pill(r.status) : ""}${E.markPill(r.state)}`;
  const promise = (r) => (r.promise_date ? `${r.promise_amount ? `${php(r.promise_amount)} ` : ""}on ${mdy(r.promise_date)}` : "");
  const notReady = (error) => { const old = !error || /PGRST202|schema cache|does not exist/i.test(`${error.code} ${error.message}`);
    return `<div class="empty">${old ? "Hold Account is not ready: server update 350 is missing." : esc(E.whyText(error))}</div>`; };
  const due = (r, day) => num(r.overdue) > 0 && r.next_on && r.next_on <= day;

  // the three follow-ups before HOLD, as three small steps
  const tries = (r) => (r.state ? "" : `<i class="ho-try" role="img" aria-label="${num(r.tries)} of 3 follow-ups without a payment">${[1, 2, 3].map((n) => `<i${num(r.tries) >= n ? ' class="on"' : ""}></i>`).join("")}</i>`);
  const face = (name) => `<span class="pl-av" aria-hidden="true">${esc(E.initials(name))}</span>`;

  // ---------- the list ----------
  V.collectarea = async (id) => {
    if (!E.collects()) { location.hash = "dashboard"; return; }
    if (id) return account(id);
    E.shell("collectarea", "Hold Account", `<div id="caBody">${busy()}</div>`);
    const here = E.stillHere();
    const { data: d, error } = await sb.rpc("collection_list");
    if (!here()) return;
    if (error || !d) { $("#caBody").innerHTML = notReady(error); return; }
    const all = d.rows || [], reports = d.reports || [];
    const late = all.filter((r) => num(r.overdue) > 0), today = late.filter((r) => due(r, d.day)), hold = all.filter((r) => r.state === "hold"), watch = all.filter((r) => r.state === "monitoring");
    const sum = (l) => l.reduce((t, r) => t + num(r.overdue), 0);
    const TABS = [["today", "Follow Up Today", today], ["late", "All Overdue", late], ["hold", "On Hold", hold], ["watch", "Under Monitoring", watch], ["report", "Report", reports]];
    const paid = reports.reduce((t, r) => t + num(r.paid), 0);
    $("#caBody").innerHTML = `<section class="ho-sum"><div><small>Overdue</small><b>${php(sum(late))}</b><span>${E.many(late.length, "account")}</span></div><div><small>Paid After Follow-up</small><b>${php(paid)}</b><span>last 60 days</span></div></section>
      <div class="tabs" id="caTabs">${TABS.map(([k, l, rows]) => `<button type="button" data-k="${k}">${l}${k === "report" ? "" : ` (${rows.length})`}</button>`).join("")}</div><div id="caRes"></div>`;
    const next = (r) => (!num(r.overdue) ? (r.state === "hold" ? (r.request ? "Paid · return requested" : "Paid · request the return") : r.request ? "Request waiting" : "Nothing overdue")
      : [r.answer ? `${ANSWER[r.answer]}${r.promise_date ? ` ${promise(r)}` : ""}` : "Not followed up yet", due(r, d.day) ? "" : `Next ${mdy(r.next_on)}`].filter(Boolean).join(" · "));
    const row = (r) => `<a class="ho-row" href="#collectarea/${esc(r.id)}">${face(r.name)}<span class="ho-who"><b>${esc(r.name)}</b><small>${esc(next(r))}</small>${num(r.overdue) ? tries(r) : ""}</span>
      <span class="ho-amt">${num(r.overdue) ? `<b>${php(r.overdue)}</b><small class="ho-late${r.days > 30 ? " bad" : ""}">${daysLate(r.days)}</small>` : ""}${marks(r) ? `<span class="ca-marks">${marks(r)}</span>` : ""}</span></a>`;
    const EMPTY = { today: "Nobody to follow up today.", late: "Nothing is overdue.", hold: "No account is on hold.", watch: "No account is under monitoring." };
    const show = (k) => {
      $$("#caTabs button").forEach((b) => b.classList.toggle("on", b.dataset.k === k));
      const rows = TABS.find((t) => t[0] === k)[2];
      if (k === "report") {
        const cols = [{ label: "Date", get: (r) => mdy(E.isoDay(new Date(r.at))) }, { label: "Customer", wrap: true, get: (r) => r.name }, { label: "Answer", wrap: true, get: (r) => `${ANSWER[r.answer]}${r.promise_date ? ` ${promise(r)}` : ""}` },
          { label: "Customer Said", wrap: true, get: (r) => r.said || "" }, { label: "What Was Done", wrap: true, get: (r) => r.done || "" }, { label: "By", wrap: true, get: (r) => r.by_name || "" }, { label: "Paid After", num: true, get: (r) => (num(r.paid) ? peso(r.paid) : "") }];
        $("#caRes").innerHTML = `<p class="an-sub">Follow-ups of the last 60 days</p>${E.grid({ cols, rows, onRow: true, empty: "No follow-up yet." })}`;
        E.bindGrid($("#caRes"), rows, (r) => (location.hash = "collectarea/" + r.id));
      } else $("#caRes").innerHTML = rows.length ? `${rows.length > 8 ? `<input type="search" class="ho-find" id="caFind" placeholder="Search name or account no" aria-label="Search name or account no">` : ""}<section class="ho-list">${rows.map(row).join("")}</section>` : `<div class="empty">${EMPTY[k]}</div>`;
      const find = $("#caFind");
      if (find) find.oninput = () => { const t = find.value.trim().toUpperCase(), bare = t.replace(/-/g, ""); $$("#caRes .ho-row").forEach((el, i) => (el.hidden = !!t && !`${rows[i].name}`.toUpperCase().includes(t) && !(bare && String(rows[i].account || "").toUpperCase().replace(/-/g, "").includes(bare)))); };
      E.setRecords(k === "report" ? `Follow-ups: ${rows.length}` : `Accounts: ${rows.length}`);
    };
    $$("[data-k]", $("#caBody")).forEach((b) => (b.onclick = () => show(b.dataset.k)));
    show("today");
  };

  // ---------- one account ----------
  async function account(id) {
    E.shell("collectarea", "Hold Account", `<div id="caBody">${busy()}</div>`);
    const here = E.stillHere();
    const [{ data: d, error }, c, invs, pays, sent] = await Promise.all([sb.rpc("collection_account", { p_customer: id }), E.getCustomer(id),
      sb.from("invoice_balances").select("*").eq("customer_id", id).order("invoice_date", { ascending: false }), sb.from("payments_received").select("*").eq("customer_id", id).order("paid_date", { ascending: false }).order("created_at", { ascending: false }).limit(1),
      Promise.resolve(sb.rpc("notice_find", { p_ref: null, p_customer: id })).catch(() => ({}))]);
    if (!here()) return;
    if (error || !d || !c) { $("#caBody").innerHTML = c || error ? notReady(error) : `<div class="empty">Customer not found. <a href="#collectarea">Back to Hold Account</a></div>`; return; }
    const r = d.row || {}, log = d.log || [], reqs = d.requests || [], waiting = reqs.find((q) => q.status === "waiting"), late = num(r.overdue) > 0, now = due(r, d.day), name = E.fullName(c);
    const open = reqs.find((q) => q.kind === "limit" && q.status === "approved" && !q.used_at && q.open_until >= d.day);
    const g = E.notices.group(c, invs.data, pays.data), limit = num(c.credit_limit), used = num(d.balance) + num(d.orders);
    const reload = () => { E.accountMarks(true); if (here()) account(id); };
    // one line that says what to do now
    const step = waiting ? ["wait", `${waiting.request_no} waits for EMON HASAN. Print it, have it signed and bring it to the office.`]
      : r.state === "hold" && !late ? ["ok", "Paid. Request the return of this account."]
        : now ? ["go", r.state === "hold" ? "Follow up today. This account is under collection until it is paid." : num(r.tries) ? `Follow up today. ${num(r.tries)} of 3 follow-ups done without a payment.` : "Follow up today."]
          : late ? ["wait", `Next follow-up on ${mdy(r.next_on)}.`] : r.state === "monitoring" ? ["ok", "Nothing is overdue. The credit limit is strict."] : ["ok", "Nothing is overdue on this account."];
    const act = [r.state === "hold" && !late && !waiting ? `<button type="button" class="btn primary" id="caReturn">${ic("stamp")} Request Return</button>` : "",
      r.state === "monitoring" && !waiting ? `<button type="button" class="btn" id="caLimit">${ic("stamp")} Over the Limit Request</button>` : "",
      waiting ? `<button type="button" class="btn primary" id="caPrint">${ic("print")} Print Request</button>` : ""].join("");
    const boss = [d.boss && late && r.state !== "hold" ? `<button type="button" class="btn danger" id="caHold">${ic("lock")} Put on Hold</button>` : "",
      d.boss && r.state === "monitoring" ? `<button type="button" class="btn" id="caEnd">${ic("check")} End Monitoring</button>` : ""].join("");
    const tel = String(c.phone || "").replace(/[^\d+]/g, ""), fb = E.fbUrl(c.facebook_link), ways = [tel ? `<a href="tel:${esc(tel)}">${ic("call")}<span>Call</span></a>` : "",
      fb ? `<a href="${esc(fb)}" target="_blank" rel="noopener noreferrer">${ic("chat")}<span>Facebook</span></a>` : "", c.email ? `<button type="button" id="caMail">${ic("mail")}<span>Email</span></button>` : "",
      `<a href="#customer/${esc(id)}">${ic("user")}<span>Profile</span></a>`].filter(Boolean);
    const open3 = [...g.inv, ...g.notYet], n3 = Math.min(3, num(r.tries)), fact = (l, v, cls = "") => `<div${cls ? ` class="${cls}"` : ""}><small>${l}</small><b>${v}</b></div>`;
    $("#caBody").innerHTML = `
      <section class="ho-card ho-top"><div class="ho-id">${face(name)}<div><h2>${esc(name)}</h2><span class="mono">${esc(c.account_no || "")}</span></div><div class="ca-marks">${E.pill(c.status)}${E.markPill(r.state)}</div></div>
        <nav class="ho-ways" aria-label="Contact">${ways.join("")}</nav></section>
      <div class="ca-step ${step[0]}">${ic(step[0] === "ok" ? "check" : "clock")}<span>${esc(step[1])}</span>${act}
        ${late && !r.state ? `<ol class="ho-steps" aria-label="Follow-ups without a payment">${[1, 2, 3].map((k) => `<li class="${n3 >= k ? "on" : n3 + 1 === k ? "now" : ""}"><i></i><small>Follow-up ${k}</small></li>`).join("")}<li><i></i><small>On Hold</small></li></ol>` : ""}</div>
      <div class="ho-cols${late ? "" : " one"}"><div>
      ${g.head ? `<section class="ho-card ho-due"><small>Total Due</small><b class="ho-big">${php(g.total)}</b>
        <div class="ho-facts">${fact("Overdue", php(g.late), g.late > 0.004 ? "bad" : "")}${fact("Not Yet Due", php(g.soon))}${fact("Days Late", g.days || "0", g.days > 30 ? "bad" : "")}${fact("Last Payment", g.last ? `${php(g.last.amount)}<em>${esc(mdy(g.last.paid_date))}</em>` : "None")}</div></section>
      <section class="ho-card" id="caNote"></section>` : ""}
      ${r.state === "monitoring" ? `<section class="ho-card"><h3>Credit Limit</h3><div class="ho-facts">${fact("Limit", limit ? php(limit) : "NOT SET")}${fact("Balance and Open Orders", php(used))}${fact("Can Still Buy", php(Math.max(0, limit - used)))}${open ? fact("Approved Over the Limit", `${php(open.amount)}<em>until ${mdy(open.open_until)}</em>`) : ""}</div></section>` : ""}
      ${open3.length ? `<section class="ho-card ho-o3"><h3>Unpaid Invoices <span class="an-n">${open3.length}</span></h3><div class="ho-inv">${open3.map((i) => { const n = i.due_date && i.due_date < d.day ? Math.round((Date.parse(d.day) - Date.parse(i.due_date)) / 864e5) : 0; return `<a href="#invoice/${esc(i.id)}"><span><b class="mono">${esc(i.invoice_no)}</b><small>Due ${esc(mdy(i.due_date))}</small></span><span><b>${php(i.balance)}</b><small class="ho-late${n > 30 ? " bad" : n ? "" : " no"}">${n ? daysLate(n) : "not yet due"}</small></span></a>`; }).join("")}</div></section>` : ""}
      <section class="ho-card ho-o3"><h3>History <span class="an-n">${log.length}</span></h3>${log.length ? `<ol class="ca-log">${log.map((k) => `<li class="${esc(k.kind)}"><header><b>${esc(k.kind === "answer" ? ANSWER[k.answer] || "" : STEP[k.kind] || "")}${k.promise_date ? ` ${esc(promise(k))}` : ""}</b><small>${esc(at(k.at))} · ${esc(k.by_name || "")}</small></header>
        ${k.said ? `<p><small>Customer said</small>${esc(k.said)}</p>` : ""}${k.done ? `<p>${k.kind === "answer" ? "<small>Done</small>" : ""}${esc(k.done)}</p>` : ""}${k.kind === "answer" ? `<p class="ca-was">Overdue ${php(k.overdue)} · next follow-up ${esc(mdy(k.next_on))}</p>` : ""}</li>`).join("")}</ol>` : `<p class="muted">No follow-up yet.</p>`}</section>
      </div><div>${late ? `<section class="ho-card ho-o2"><h3>After the Follow-up</h3><form id="caForm" novalidate><div class="ho-ans" role="radiogroup" aria-label="The customer's answer">${Object.entries(ANSWER).map(([k, l]) => `<label><input type="radio" name="caA" value="${k}"><span>${ic(ANS_IC[k])}${l}</span></label>`).join("")}</div>
        <div id="caProm" hidden><div class="ca-two"><label>Will Pay On *<input type="date" id="caDate" min="${esc(d.day)}"></label><label>Amount<input type="number" id="caAmt" min="0" step="0.01" inputmode="decimal"></label></div>
          <div class="ho-quick" data-q="day">${[[1, "Tomorrow"], [3, "3 Days"], [7, "7 Days"], [15, "15 Days"]].map(([n, l]) => `<button type="button" data-n="${n}">${l}</button>`).join("")}</div></div>
        <label class="ca-f"><span id="caSaidL">What the Customer Said *</span><textarea id="caSaid" rows="2" maxlength="500"></textarea></label>
        <label class="ca-f" for="caDone">What You Did *</label><div class="ho-quick" data-q="did">${["Called", "Sent the message", "Visited"].map((t) => `<button type="button">${t}</button>`).join("")}</div><textarea id="caDone" class="ho-ta" rows="2" maxlength="500"></textarea>
        <button type="submit" class="btn primary ho-save" id="caSave">${ic("check")} Save Follow-up</button></form></section>` : ""}</div></div>
      ${boss ? `<div class="ho-boss">${boss}</div>` : ""}
      <div class="actionbar rec-foot"><span class="grow"></span>${E.closeBtns("#collectarea")}</div>`;
    notices(c, g, sent?.data || [], here);
    const on = (sel, f) => { const b = $(sel); if (b) b.onclick = f; };
    on("#caPrint", (e) => printRequest(waiting, c, e.currentTarget));
    on("#caReturn", () => ask(c, "return", reload)); on("#caLimit", () => ask(c, "limit", reload));
    on("#caHold", () => decide(id, name, "hold", reload)); on("#caEnd", () => decide(id, name, "end", reload));
    if (!late) return;
    const picked = () => $("input[name=caA]:checked", $("#caForm"))?.value;
    $(".ho-ans", $("#caForm")).onchange = () => { $("#caProm").hidden = picked() !== "promised"; $("#caSaidL").textContent = `What the Customer Said${picked() === "no_answer" ? "" : " *"}`; };
    $("[data-q=day]", $("#caForm")).onclick = (e) => { const n = e.target.closest("button")?.dataset.n; if (n) { const t = new Date(`${d.day}T12:00:00`); t.setDate(t.getDate() + Number(n)); $("#caDate").value = E.isoDay(t); $("#caDate").dispatchEvent(new Event("change", { bubbles: true })); } };
    $("[data-q=did]", $("#caForm")).onclick = (e) => { const t = e.target.closest("button")?.textContent.toUpperCase(), x = $("#caDone"), v = x.value.trim(); if (t && !v.toUpperCase().includes(t)) x.value = v ? `${v}, ${t}` : t; };
    $("#caForm").onsubmit = async (e) => {
      e.preventDefault();
      const a = picked(), said = $("#caSaid").value.trim(), done = $("#caDone").value.trim();
      if (!a) return E.toast("Choose the customer's answer.", true);
      if (a === "promised" && !$("#caDate").value) { $("#caDate").focus(); return E.toast("Choose the day the customer will pay.", true); }
      if (a !== "no_answer" && !said) { $("#caSaid").focus(); return E.toast("Write what the customer said.", true); }
      if (!done) { $("#caDone").focus(); return E.toast("Write what you did.", true); }
      const btn = $("#caSave"); btn.disabled = true;
      const { data, error: bad } = await sb.rpc("collection_save", { p_customer: id, p_data: { answer: a, said, done, promise_date: a === "promised" ? $("#caDate").value : null, promise_amount: a === "promised" ? $("#caAmt").value || null : null } });
      if (bad) { btn.disabled = false; return E.fail(bad, "Could not save"); }
      E.toast(`Saved. Next follow-up on ${mdy(data?.next_on)}.`); reload();
    };
  }

  // ---------- the notices: NEW NOTICE makes one (the own passcode first); the other buttons only show the last one again ----------
  function notices(c, g, list, here) {
    const el = $("#caNote"); if (!el) return;
    // a record made before 3.99.906 has no invoice dates
    const full = (n) => ({ ...n, invoices: (n.invoices || []).map((r) => ({ ...r, invoice_date: r.invoice_date || [...g.inv, ...g.notYet].find((x) => x.id === r.id)?.invoice_date })) });
    const last = list[0] && full(list[0]), old = last && Math.abs(num(last.total) - g.total) > 0.004;
    el.innerHTML = `<h3>Payment Notice</h3>${last ? `<button type="button" class="ho-last" id="caAll"><span><b class="mono">${esc(last.ref_no)}</b><small>${esc(E.notices.at(last.created_at))} · ${esc(String(last.sent_by_name || "").toUpperCase())}</small></span><em aria-label="Notices: ${list.length}">${list.length}</em>${ic("next")}</button>` : `<p class="muted">No notice yet.</p>`}
      ${old ? `<p class="ho-old">${ic("info")} The balance changed. Make a new notice.</p>` : ""}
      <div class="ho-btns"><button type="button" class="btn" id="caCopy"${last ? "" : " disabled"}>${ic("copy")} Copy Message</button><button type="button" class="btn primary" id="caNew">${ic("plus")} New Notice</button></div>`;
    $("#caCopy").onclick = () => messageBox(c, last);
    if ($("#caAll")) $("#caAll").onclick = () => { const m = E.modal("Notices", `<div class="ntc-list">${list.map(E.noticeRecordHtml).join("")}</div>`, `<button type="button" class="btn primary" data-x>Close</button>`); $("[data-x]", m.el).onclick = () => m.close(); };
    if ($("#caMail")) $("#caMail").onclick = () => {
      if (!last) return E.toast("Make a New Notice first.", true);
      location.href = `mailto:${encodeURIComponent(String(c.email).trim())}?subject=${encodeURIComponent(`Payment Notice ${last.ref_no} · ${window.EMON_CONFIG.company.name}`)}&body=${encodeURIComponent(E.notices.text(c, last))}`;
    };
    $("#caNew").onclick = async (e) => {
      const b = e.currentTarget; b.disabled = true;
      const done = await E.verifyMe("New Notice", async (code, pin) => {
        const a = await sb.rpc("notice_new", { p_customer: c.id, p_total: g.total, p_overdue: g.late, p_invoices: E.notices.lines(g), p_code: code, p_pin: pin });
        return a.error && /PGRST202|schema cache/i.test(`${a.error.code} ${a.error.message}`) ? { error: { message: "Server update 363 is missing." } } : a;
      });
      b.disabled = false;
      if (!done?.notice || !here()) return;
      notices(c, g, [{ customer_name: E.fullName(c), account_no: c.account_no, ...done.notice }, ...list], here);
      E.toast(`Notice ${done.notice.ref_no} made.`); messageBox(c, done.notice);
    };
  }
  // the message of one notice: copy it or print the paper
  function messageBox(c, n) {
    const t = E.notices.text(c, n), m = E.modal(`Notice ${n.ref_no}`, `<pre class="fu-prev">${esc(t)}</pre>`,
      `<button type="button" class="btn" data-x>Close</button><button type="button" class="btn" data-p>${ic("print")} Print</button><button type="button" class="btn primary" data-c>${ic("copy")} Copy Message</button>`);
    $("[data-x]", m.el).onclick = () => m.close();
    $("[data-p]", m.el).onclick = () => { m.close(); E.notices.paper(c, n); };
    $("[data-c]", m.el).onclick = async () => {
      try { await navigator.clipboard.writeText(t); m.close(); E.toast("Message copied."); }
      catch (_) { const p = $(".fu-prev", m.el); if (p) p.outerHTML = `<textarea class="fu-msg" rows="12" readonly>${esc(t)}</textarea>`; $(".fu-msg", m.el).select(); E.toast("Select the message and copy it.", true); }
    };
  }

  // a small window with a reason (and an amount); save answers an error or nothing
  function reasonBox(title, text, ok, save, amount = false, danger = false) {
    const m = E.modal(title, `<p class="muted">${text}</p>${amount ? `<label class="ca-f">Amount of the new invoice or order *<input type="number" id="caRA" min="0" step="0.01" inputmode="decimal"></label>` : ""}<label class="ca-f">Reason *<textarea id="caRR" rows="3" maxlength="300"></textarea></label>`,
      `<button type="button" class="btn" data-x>Cancel</button><button type="button" class="btn ${danger ? "danger" : "primary"}" data-ok>${ic("check")} ${ok}</button>`);
    $("[data-x]", m.el).onclick = m.close;
    $("[data-ok]", m.el).onclick = async (e) => {
      const a = num($("#caRA", m.el)?.value), t = $("#caRR", m.el).value.trim();
      if (amount && a <= 0) { $("#caRA", m.el).focus(); return E.toast("Enter the amount.", true); }
      if (t.length < 3) { $("#caRR", m.el).focus(); return E.toast("Write the reason.", true); }
      const btn = e.currentTarget; btn.disabled = true;
      const error = await save(t, a);
      if (error) { btn.disabled = false; return E.fail(error, "Could not save"); }
      m.close();
    };
  }
  const decide = (id, name, state, after) => reasonBox(state === "hold" ? "Put on Hold" : "End Monitoring",
    `<b>${esc(name)}</b><br>${state === "hold" ? "No new invoice or purchase order until it is paid and you approve the return." : "This becomes a normal account again."}`, state === "hold" ? "Put on Hold" : "End Monitoring", async (t) => {
      const { error } = await sb.rpc("collection_set", { p_customer: id, p_state: state, p_note: t });
      if (!error) { E.toast(state === "hold" ? "The account is on hold." : "The monitoring ended."); after(); }
      return error;
    }, false, state === "hold");
  const ask = (c, kind, after) => reasonBox(kind === "return" ? "Request Return" : "Over the Limit Request", `<b>${esc(E.fullName(c))}</b><br>The paper is printed next, signed by hand and approved by EMON HASAN.`, "Make Request", async (t, a) => {
    const { error } = await sb.rpc("account_request", { p_customer: c.id, p_kind: kind, p_amount: kind === "limit" ? a : null, p_reason: t });
    if (!error) { E.toast("Request made. Print it for the signatures."); after(); }
    return error;
  }, kind === "limit");

  // ---------- the paper of a request: signed by hand; its TRX ID is typed by EMON HASAN to approve (Requests) ----------
  function requestPage(q, c, trx = "") {
    const back = q.kind === "return", name = E.fullName(c).toUpperCase(), limit = num(q.credit_limit), over = num(q.balance) + num(q.amount) - limit, cell = E.cell;
    return `${E.printHead(back ? "ACCOUNT RETURN REQUEST" : "OVER CREDIT LIMIT REQUEST", `<div class="soa-no rem-no"><small>REQUEST NO</small><b class="mono">${esc(q.request_no)}</b></div>`)}
      ${E.box("Customer", `<div class="pgrid2">${cell("Full Name", name, "hl")}${cell("Account No", c.account_no)}${cell("Phone", c.phone)}${cell("Business Name", c.business_name)}${cell("Address", c.address, "span2")}</div>`)}
      ${E.box("Account", `<div class="pgrid2">${cell("Status", back ? "ON HOLD · UNDER COLLECTION" : "ACTIVE · UNDER MONITORING", "hl")}${cell("Credit Limit", limit ? php(limit) : "NOT SET")}${cell("Balance Due", php(q.balance))}${back ? cell("Overdue", php(0)) : cell("New Invoice or Order", php(q.amount), "hl")}
        ${back ? "" : `${cell("Balance After", php(num(q.balance) + num(q.amount)))}${cell("Over the Limit By", php(Math.max(0, over)))}`}</div>`)}
      ${E.box("Request", `<div class="pgrid2">${cell("Request", back ? "RETURN THE ACCOUNT TO ACTIVE, UNDER MONITORING" : "APPROVE ONE INVOICE OR ORDER OVER THE CREDIT LIMIT", "span2")}${cell("Reason", String(q.reason || "").toUpperCase(), "span2")}${cell("Requested By", q.requested_by_name)}${cell("TRX ID", trx || `ON THE COPY OF ${q.requested_by_name || "THE REQUESTER"}`)}</div>`)}
      ${E.box("Conditions", `<ol class="ca-terms">${(back ? ["The account stays under monitoring after its return.", "New invoices and orders are allowed only inside the credit limit. Anything over it needs a new signed request.", "If an invoice becomes overdue again and is not paid, the account goes back on hold."]
        : ["This approval is for one invoice or order only, up to the amount written above.", "It is valid for 14 days after the approval.", "The account stays under monitoring."]).map((t) => `<li>${t}</li>`).join("")}</ol>`)}
      <div class="ca-sig">${E.sigs(back ? "Customer's Signature" : "Requested By", "EMON HASAN · Managing Director")}</div>`;
  }
  async function printRequest(q, c, btn) {
    btn.disabled = true;
    // the TRX ID is given only to the person who made the request (SQL 315)
    const [code] = await Promise.all([Promise.resolve(sb.rpc("request_paper", { p_kind: `acct_${q.kind}`, p_id: q.id })).catch((e) => ({ error: e })), E.needLib("bwip").catch(() => {})]);
    btn.disabled = false;
    if (code.error) return E.fail(code.error, "The paper could not be made");
    const trx = code.data || "";
    E.openPreview(`${q.kind === "return" ? "Account Return Request" : "Over Credit Limit Request"} ${q.request_no}`, [requestPage(q, c, trx)], { trx: trx || `is on the copy of ${q.requested_by_name || "the person who asked"}`, recId: q.id, date: q.created_at, file: q.request_no });
  }

  // Hold Account on the Analysis page (EMON HASAN): the counts, each opens the area
  E.collectionCard = async (el) => {
    const { data: d } = await Promise.resolve(sb.rpc("collection_list")).catch(() => ({}));
    if (!el?.isConnected || !d) return;
    const all = d.rows || [], late = all.filter((r) => num(r.overdue) > 0), n = (l, label) => `<span><b>${l.length}</b><small>${label}</small></span>`;
    el.innerHTML = `<a class="box an-box ca-card" href="#collectarea"><h3>Hold Account</h3><div class="in">${n(late.filter((r) => due(r, d.day)), "follow up today")}${n(all.filter((r) => r.state === "hold"), "on hold")}${n(all.filter((r) => r.state === "monitoring"), "under monitoring")}${n(all.filter((r) => r.request), "requests waiting")}${ic("next")}</div></a>`;
  };
  E._docs = { ...(E._docs || {}), accountRequestPage: requestPage };
})();
