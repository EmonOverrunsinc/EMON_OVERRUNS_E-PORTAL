/* EMON OVERRUNS BUSINESS MANAGEMENT SOFTWARE — HOLD ACCOUNT, inside Analysis (3.99.860, SQL 350; named Collection Area before 3.99.866).
   Every account with an overdue invoice is here by itself, and only here it is followed up (not on the customer's page any more):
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

  const ANSWER = { no_answer: "No answer", promised: "Promised to pay", more_time: "Asks for more time", says_paid: "Says it is paid", refused: "Refuses or has a problem" };
  const STEP = { hold: "ON HOLD", monitoring: "Returned · Under monitoring", end: "Monitoring ended", request: "Request made", rejected: "Request rejected", approved: "Request approved" };
  const php = (v) => `PHP ${peso(v)}`;
  const daysLate = (n) => `${n} day${n === 1 ? "" : "s"} late`;
  const at = (t) => { const d = new Date(t); return `${mdy(E.isoDay(d))} · ${d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}`; };
  const box = (title, html, cls = "") => `<section class="box an-box ${cls}"><h3>${title}</h3><div class="in">${html}</div></section>`;
  const marks = (r) => `${r.status && r.status !== "active" ? E.pill(r.status) : ""}${E.markPill(r.state)}`;
  const promise = (r) => (r.promise_date ? `${r.promise_amount ? `${php(r.promise_amount)} ` : ""}on ${mdy(r.promise_date)}` : "");
  const notReady = (error) => { const old = !error || /PGRST202|schema cache|does not exist/i.test(`${error.code} ${error.message}`);
    return `<div class="empty">${old ? "Hold Account is not ready: server update 350 is missing." : esc(E.whyText(error))}</div>`; };
  const due = (r, day) => num(r.overdue) > 0 && r.next_on && r.next_on <= day;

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
    $("#caBody").innerHTML = `<div class="tabs" id="caTabs">${TABS.map(([k, l, rows]) => `<button type="button" data-k="${k}">${l}${k === "report" ? "" : ` (${rows.length})`}</button>`).join("")}</div><div id="caRes"></div>`;
    const next = (r) => (!num(r.overdue) ? (r.state === "hold" ? (r.request ? "Paid · return requested" : "Paid · request the return") : r.request ? "Request waiting" : "Nothing overdue")
      : [r.answer ? `${ANSWER[r.answer]}${r.promise_date ? ` ${promise(r)}` : ""}` : "Not followed up yet", due(r, d.day) ? "" : `Next ${mdy(r.next_on)}`].filter(Boolean).join(" · "));
    const row = (r) => `<a class="an-row ca-row" href="#collectarea/${esc(r.id)}"><span><b>${esc(r.name)}</b><small>${esc(next(r))}</small></span>
      <span class="an-r">${num(r.overdue) ? `<b>${php(r.overdue)}</b><small>${daysLate(r.days)}</small>` : ""}${marks(r) ? `<span class="ca-marks">${marks(r)}</span>` : ""}</span></a>`;
    const EMPTY = { today: "Nobody to follow up today.", late: "Nothing is overdue.", hold: "No account is on hold.", watch: "No account is under monitoring." };
    const show = (k) => {
      $$("#caTabs button").forEach((b) => b.classList.toggle("on", b.dataset.k === k));
      const rows = TABS.find((t) => t[0] === k)[2];
      if (k === "report") {
        const cols = [{ label: "Date", get: (r) => mdy(E.isoDay(new Date(r.at))) }, { label: "Customer", wrap: true, get: (r) => r.name }, { label: "Answer", wrap: true, get: (r) => `${ANSWER[r.answer]}${r.promise_date ? ` ${promise(r)}` : ""}` },
          { label: "Customer Said", wrap: true, get: (r) => r.said || "" }, { label: "What Was Done", wrap: true, get: (r) => r.done || "" }, { label: "By", wrap: true, get: (r) => r.by_name || "" }, { label: "Paid After", num: true, get: (r) => (num(r.paid) ? peso(r.paid) : "") }];
        $("#caRes").innerHTML = `<p class="an-sub">Follow-ups of the last 60 days</p>${E.grid({ cols, rows, onRow: true, empty: "No follow-up yet." })}`;
        E.bindGrid($("#caRes"), rows, (r) => (location.hash = "collectarea/" + r.id));
      } else $("#caRes").innerHTML = rows.length ? `${sum(rows) ? `<p class="an-sub ca-sum">Overdue <b>${php(sum(rows))}</b></p>` : ""}<section class="box an-box an-follow"><div class="in">${rows.map(row).join("")}</div></section>` : `<div class="empty">${EMPTY[k]}</div>`;
      E.setRecords(k === "report" ? `Follow-ups: ${rows.length}` : `Accounts: ${rows.length}`);
    };
    $$("[data-k]", $("#caBody")).forEach((b) => (b.onclick = () => show(b.dataset.k)));
    show("today");
  };

  // ---------- one account ----------
  async function account(id) {
    E.shell("collectarea", "Hold Account", `<div id="caBody">${busy()}</div>`);
    const here = E.stillHere();
    const [{ data: d, error }, c, invs, pays] = await Promise.all([sb.rpc("collection_account", { p_customer: id }), E.getCustomer(id),
      sb.from("invoice_balances").select("*").eq("customer_id", id).order("invoice_date", { ascending: false }), sb.from("payments_received").select("*").eq("customer_id", id).order("paid_date", { ascending: false }).order("created_at", { ascending: false }).limit(1)]);
    if (!here()) return;
    if (error || !d || !c) { $("#caBody").innerHTML = c || error ? notReady(error) : `<div class="empty">Customer not found. <a href="#collectarea">Back to Hold Account</a></div>`; return; }
    const r = d.row || {}, log = d.log || [], reqs = d.requests || [], waiting = reqs.find((q) => q.status === "waiting"), late = num(r.overdue) > 0, now = due(r, d.day), name = E.fullName(c);
    const open = reqs.find((q) => q.kind === "limit" && q.status === "approved" && !q.used_at && q.open_until >= d.day);
    const fu = E.followCard(c, invs.data, pays.data, true), limit = num(c.credit_limit), used = num(d.balance) + num(d.orders);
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
    $("#caBody").innerHTML = `
      <section class="ca-head"><div><h2>${esc(name)}</h2><span class="mono">${esc(c.account_no || "")}</span></div><div class="ca-marks">${E.pill(c.status)}${E.markPill(r.state)}</div></section>
      <p class="ca-step ${step[0]}">${ic(step[0] === "ok" ? "check" : "clock")}<span>${esc(step[1])}</span>${act}</p>
      ${fu.html}
      ${r.state === "monitoring" ? `<section class="ca-limit"><p><span>Credit limit</span><b>${limit ? php(limit) : "NOT SET"}</b></p><p><span>Balance and open orders</span><b>${php(used)}</b></p><p><span>Can still buy</span><b>${php(Math.max(0, limit - used))}</b></p>${open ? `<p><span>Approved over the limit, until ${mdy(open.open_until)}</span><b>${php(open.amount)}</b></p>` : ""}</section>` : ""}
      ${late ? box("After the follow-up", `<form id="caForm" novalidate><div class="checks rc-ans" role="radiogroup" aria-label="The customer's answer">${Object.entries(ANSWER).map(([k, l]) => `<label><input type="radio" name="caA" value="${k}"> ${l}</label>`).join("")}</div>
        <div class="ca-two" id="caProm" hidden><label>Will pay on *<input type="date" id="caDate" min="${esc(d.day)}"></label><label>Amount<input type="number" id="caAmt" min="0" step="0.01" inputmode="decimal"></label></div>
        <div class="ca-two"><label><span id="caSaidL">What the customer said *</span><textarea id="caSaid" rows="3" maxlength="500"></textarea></label><label>What you did *<textarea id="caDone" rows="3" maxlength="500"></textarea></label></div>
        <button type="submit" class="btn primary" id="caSave">${ic("check")} Save Follow-up</button></form>`) : ""}
      ${box(`History <span class="an-n">${log.length}</span>`, log.length ? `<ol class="ca-log">${log.map((k) => `<li class="${esc(k.kind)}"><header><b>${esc(k.kind === "answer" ? ANSWER[k.answer] || "" : STEP[k.kind] || "")}${k.promise_date ? ` ${esc(promise(k))}` : ""}</b><small>${esc(at(k.at))} · ${esc(k.by_name || "")}</small></header>
        ${k.said ? `<p><small>Customer said</small>${esc(k.said)}</p>` : ""}${k.done ? `<p>${k.kind === "answer" ? "<small>Done</small>" : ""}${esc(k.done)}</p>` : ""}${k.kind === "answer" ? `<p class="ca-was">Overdue ${php(k.overdue)} · next follow-up ${esc(mdy(k.next_on))}</p>` : ""}</li>`).join("")}</ol>` : `<p class="muted">No follow-up yet.</p>`)}
      <div class="actionbar rec-foot"><a class="btn" href="#customer/${esc(id)}">${ic("user")} Profile</a>${boss}<span class="grow"></span>${E.closeBtns("#collectarea")}</div>`;
    fu.bind();
    const on = (sel, f) => { const b = $(sel); if (b) b.onclick = f; };
    on("#caPrint", (e) => printRequest(waiting, c, e.currentTarget));
    on("#caReturn", () => ask(c, "return", reload)); on("#caLimit", () => ask(c, "limit", reload));
    on("#caHold", () => decide(id, name, "hold", reload)); on("#caEnd", () => decide(id, name, "end", reload));
    if (!late) return;
    const picked = () => $("input[name=caA]:checked", $("#caForm"))?.value;
    $(".rc-ans", $("#caForm")).onchange = () => { $("#caProm").hidden = picked() !== "promised"; $("#caSaidL").textContent = `What the customer said${picked() === "no_answer" ? "" : " *"}`; };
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
