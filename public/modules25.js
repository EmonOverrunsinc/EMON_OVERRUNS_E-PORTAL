/* EMON OVERRUNS: THE CASH ACCOUNT OF EVERY STORE (3.99.917, SQL 365), like a bank account. Only the Director.
   * Cash on hand = the cash in the store: what came in with the daily sales (no GCash) less the daily cost and the cash taken out.
   * #storecash: every store with its cash on hand and the days with no sales report. #storecash/<store>/<month>: one account.
   * COLLECT: amount and way, a last look, the checks of the server (store_cash_collect), then SUCCESSFUL with the slip to sign,
     or ON HOLD with the reason. A mistake is corrected by a new transaction that points to the first one.
   The records are the store's own: a collection is saved as a Cash Out of the store page (and a Bank Deposit). */
(() => {
  "use strict";
  const E = window.EO, V = window.EO_VIEWS;
  const { sb, S, esc, peso, mdy, $, $$, ic, busy, num, isAdmin, toast, fail, words } = E;
  const php = (v) => `PHP ${peso(v)}`, clean = (n) => peso(n).replace(/\.00$/, "");
  const old = (e) => /PGRST202|schema cache|does not exist/i.test(`${e?.code} ${e?.message}`);
  const needSql = `<div class="empty">Cash Accounts are not ready: server update 365 is missing.</div>`;
  const newId = () => crypto.randomUUID();
  const md = (d) => new Date(`${d}T00:00:00`).toLocaleDateString("en-US", { month: "short", day: "2-digit" }).toUpperCase();
  const days = (n) => `${n} ${n === 1 ? "day" : "days"}`;
  const WAY = { cash: "Cash Collected", bank: "Bank Deposit" };
  const back = (list) => list.filter((x) => x && x[1]).map(([k, v, c]) => `<div${c === "tot" ? ` class="tot"` : ""}><dt>${esc(k)}</dt><dd>${c === "html" ? v : esc(v)}</dd></div>`).join("");
  const lines = (list) => `<dl class="cac-dl">${back(list)}</dl>`;

  V.storecash = (id, month) => (!isAdmin() ? (location.hash = "outlets") : id ? account(id, month) : all());

  // 3.99.924 (SQL 368, EMON HASAN): a collection, deposit or correction has the REFERENCE of all credits and debits; the other lines and the time before the file: the TRX ID
  const refAt = (l) => (l.move ? `data-mref="${esc(l.move.id)}" data-trxof="${esc(l.id)}"` : `data-trx="${esc(l.id)}"`);
  const fill = (root) => Promise.resolve(E.fillRefs?.(root)).then(() => E.fillTrx(root)).catch(() => {});
  E.findMove = async (id) => { const { data } = await sb.from("store_cash_moves").select("outlet_id, day").eq("id", id).maybeSingle(); return data ? `storecash/${data.outlet_id}/${data.day.slice(0, 7)}` : ""; }; // the search of a REFERENCE

  // ---------- every store ----------
  async function all() {
    E.shell("storecash", "Cash Accounts", `<div id="ccBody">${busy()}</div>`);
    const here = E.stillHere(), { data, error } = await sb.rpc("store_cash_list");
    if (!here()) return;
    if (error || !data) { $("#ccBody").innerHTML = !error || old(error) ? needSql : `<div class="empty">${esc(E.whyText(error))}</div>`; return; }
    // a closed store stays in the list while cash is still in it
    const rows = data.filter((r) => r.status !== "closed" || (r.start_day && Math.abs(num(r.balance)) > 0.004)), on = rows.filter((r) => r.start_day);
    const total = on.reduce((t, r) => t + num(r.balance), 0), miss = on.reduce((t, r) => t + num(r.missing), 0);
    const line = (r) => { const held = r.held || num(r.on_hold);
      return `<a class="cac-r cac-s" href="#storecash/${esc(r.id)}"><b class="cac-f">${esc(r.code)}${held ? ` ${E.pill("rejected", "ON HOLD")}` : ""}</b>
        <span class="cac-d">${!r.start_day ? "Not started yet" : [num(r.missing) ? `<em>${days(r.missing)} with no sales report</em>` : "Every day reported", r.last_day ? `last cash out ${esc(md(r.last_day))}` : "no cash out yet"].map((x) => `<span>${x}</span>`).join("")}</span>
        <span class="cac-a${r.start_day && num(r.balance) < 0 ? " neg" : ""}">${r.start_day ? clean(r.balance) : "Start"}</span></a>`; };
    $("#ccBody").innerHTML = `<section class="sal cac"><div class="sal-top"><div><small>Cash on Hand in the Stores</small><b>${php(total)}</b><span>${on.length ? "to collect or deposit" : "no account is started yet"}</span></div></div>
        <div class="sal-f"><div><small>Stores</small><b>${on.length} of ${rows.length}</b><span>accounts started</span></div><div class="${miss ? "cac-warn" : ""}"><small>No Sales Report</small><b>${days(miss)}</b><span>${miss ? "this cash is not counted" : "every day is reported"}</span></div></div></section>
      ${rows.length ? `<div class="cac-list">${rows.map(line).join("")}</div>` : `<div class="empty">No store yet.</div>`}`;
    E.setRecords(`Stores: ${rows.length}`);
  }

  // ---------- one account ----------
  const nextM = (m, n) => { const [y, k] = m.split("-").map(Number), d = new Date(Date.UTC(y, k - 1 + n, 1)); return d.toISOString().slice(0, 7); };
  async function account(id, month) {
    const now = E.isoToday().slice(0, 7), m = /^\d{4}-\d{2}$/.test(month || "") && month <= now ? month : now;
    E.shell("storecash", "Cash Account", `<div id="ccBody">${busy()}</div>`);
    const here = E.stillHere(), { data: a, error } = await sb.rpc("store_cash_of", { p_outlet: id, p_month: `${m}-01` });
    if (!here()) return;
    if (error || !a?.store) { $("#ccBody").innerHTML = error && old(error) ? needSql : `<div class="empty">${error ? esc(E.whyText(error)) : `This store was not found. <a href="#storecash">Back</a>`}</div>`; return; }
    const o = a.store, again = () => V.storecash(id, month);
    if (!a.start) {
      $("#ccBody").innerHTML = `<section class="sal cac"><div class="sal-top"><div><small>${esc(o.code)} · Cash Account</small><b>Not Started</b><span>${a.first_day ? `by the saved records since ${esc(mdy(a.first_day))}: ${php(a.balance)}` : "no sales are saved yet"}</span></div>
        <div class="sal-b"><a class="btn" href="#outlet/${esc(id)}">${ic("home")} Open Store</a><button type="button" class="btn primary" id="ccStart">${ic("plus")} Start Account</button></div></div></section>
        <div class="empty">Count the cash in the store once. From that day the system adds the cash sales and takes off what goes out.</div>`;
      $("#ccStart").onclick = () => startForm(a, again);
      E.setRecords(`Store: ${o.code}`);
      return;
    }
    const moves = a.lines.filter((l) => l.move), ids = moves.map((l) => l.id);
    const att = ids.length ? await sb.from("attachments").select("*").eq("owner_type", "outlet_expense").in("owner_id", ids).order("created_at", { ascending: false }).then((r) => r.data || [], () => []) : [];
    if (!here()) return;
    const filesOf = (l) => att.filter((f) => f.owner_id === l.id);
    // the running balance, and the days with no report at their place
    let bal = num(a.opening);
    const rows = a.lines.map((l) => ({ ...l, bal: (bal = Math.round((bal + num(l.amount)) * 100) / 100) }));
    const cameIn = rows.filter((l) => l.kind === "sale").reduce((t, l) => t + num(l.amount), 0), cost = rows.filter((l) => l.kind === "daily").reduce((t, l) => t - num(l.amount), 0), out = rows.filter((l) => l.kind === "cashout").reduce((t, l) => t - num(l.amount), 0);
    const miss = a.missing.filter((d) => d >= a.from && d <= a.to);
    const list = [...rows, ...miss.map((d) => ({ miss: true, day: d }))].sort((x, y) => (x.day === y.day ? 0 : x.day < y.day ? 1 : -1) || 0);
    // newest first: inside one day the last line first
    const byDay = new Map(); list.forEach((l) => byDay.set(l.day, [...(byDay.get(l.day) || []), l]));
    const show = [...byDay.values()].flatMap((g) => g.reverse());
    const name = (l) => (l.kind === "sale" ? "Cash Sales" : l.kind === "daily" ? "Daily Cost" : l.move?.kind === "fix" ? "Correction" : l.move ? WAY[l.move.way] : "Cash Out");
    const marks = (l) => [l.kind === "sale" && l.check ? { verified: E.pill("paid", "VERIFIED"), waiting: E.pill("pending", "NOT VERIFIED"), rejected: E.pill("rejected", "REJECTED") }[l.check] : "", l.move?.kind === "collect" ? (filesOf(l).length ? E.pill("paid", "SIGNED") : E.pill("pending", "NO SIGNED SLIP")) : "",
      l.fixed != null || (l.changed && l.kind !== "cashout") ? E.pill("pending", "CORRECTED") : ""].filter(Boolean).join(" ");
    const row = (l, i) => (l.miss ? `<a class="cac-r miss" href="#outlet/${esc(id)}/${esc(l.day.slice(0, 7))}"><b class="cac-f">${esc(md(l.day))}</b><span class="cac-d"><em>No sales report</em></span><span class="cac-a">—</span><span class="cac-b"></span></a>`
      : `<button type="button" class="cac-r ${num(l.amount) > 0 ? "in" : "out"}" data-i="${i}"><b class="cac-f">${esc(md(l.day))}</b><span class="cac-d"><span>${name(l)}${l.move?.kind === "fix" ? ` · ${esc(String(l.note || "").replace(/^COL-\S+ · /, "").replace(/^BANK DEPOSIT · /, "").replace(/^CORRECTION OF /, ""))}` : l.kind === "cashout" && l.who ? ` · ${esc(l.who)}` : ""}</span>${marks(l)}</span><span class="cac-t mono" ${refAt(l)}></span>
        <span class="cac-a">${num(l.amount) > 0 ? "+" : "−"} ${clean(Math.abs(num(l.amount)))}</span><span class="cac-b"><i>Balance </i>${clean(l.bal)}</span></button>`);
    const prevM = m > a.start.day.slice(0, 7) ? nextM(m, -1) : "", next = m < now ? nextM(m, 1) : "";
    const go = (x, icon, t) => (x ? `<a href="#storecash/${esc(id)}/${x}" aria-label="${t}">${ic(icon)}</a>` : `<span aria-hidden="true"></span>`);
    const holds = a.holds.map((h) => `<div class="cac-hold"><div><b>${E.pill("rejected", "ON HOLD")} ${php(h.amount)}</b><small>${esc([WAY[h.way], h.person, mdy(h.day)].join(" · "))}</small>${h.checks.filter((c) => !c.ok).map((c) => `<p>${esc(c.say)}</p>`).join("")}</div>
      <div class="btnrow"><button type="button" class="btn" data-hno="${esc(h.id)}">Cancel</button><button type="button" class="btn primary" data-hok="${esc(h.id)}">${ic("check")} Release</button></div></div>`).join("");
    $("#ccBody").innerHTML = `<section class="sal cac"><div class="sal-top"><div><small>${esc(o.code)} · Cash on Hand</small><b${num(a.balance) < 0 ? ` class="neg"` : ""}>${php(a.balance)}</b><span>${a.held ? `on hold: ${esc(a.held_why)}` : num(a.balance) > 0 ? "in the store, to collect or deposit" : num(a.balance) < 0 ? "more went out than came in: check the records" : "everything is collected"}</span></div>
        <div class="sal-b"><a class="btn" href="#outlet/${esc(id)}">${ic("home")} Open Store</a><button type="button" class="btn" id="ccHold">${ic("lock")} ${a.held ? "Open Account" : "Hold"}</button>${num(a.balance) > 0 ? `<button type="button" class="btn primary" id="ccTake">${ic("wallet")} Collect</button>` : ""}</div></div>
        <div class="sal-f"><div class="in"><small>Cash Sales</small><b>${php(cameIn)}</b><span>${esc(E.monthText(m))}</span></div><div class="out"><small>Daily Cost</small><b>${php(cost)}</b><span>paid in the store</span></div><div class="out"><small>Cash Out</small><b>${php(out)}</b><span>collected or deposited</span></div></div></section>
      ${a.missing.length ? `<div class="banner warn">${ic("info")} <span><b>${days(a.missing.length)} with no sales report.</b> This cash is not counted yet: ${a.missing.slice(0, 6).map((d) => esc(md(d))).join(", ")}${a.missing.length > 6 ? ` and ${a.missing.length - 6} more` : ""}.</span></div>` : ""}
      ${holds}
      <div class="cac-m">${go(prevM, "back", "Month before")}<b>${esc(E.monthText(m))}</b>${go(next, "next", "Next month")}</div>
      <div class="cac-list"><div class="cac-h" aria-hidden="true"><span>Date</span><span>Details</span><span>Reference</span><span>Amount</span><span>Balance</span></div>${show.map((l) => (l.miss ? row(l) : row(l, rows.indexOf(rows.find((x) => x.id === l.id))))).join("")}
        <div class="cac-r open"><b class="cac-f">${esc(md(a.from))}</b><span class="cac-d">${a.from === a.start.day ? "Start of the account" : "From the month before"}</span><span class="cac-a"></span><span class="cac-b"><i>Balance </i>${clean(a.opening)}</span></div></div>
      ${!moves.length && !a.holds.length && a.from === a.start.day ? `<div class="btnrow cac-end"><button type="button" class="btn small" id="ccStart">${ic("edit")} Change Start</button></div>` : ""}`;
    fill($("#ccBody"));
    E.setRecords(`Transactions: ${rows.length}`);
    if ($("#ccStart")) $("#ccStart").onclick = () => startForm(a, again);
    if ($("#ccTake")) $("#ccTake").onclick = () => collect(a, again);
    $("#ccHold").onclick = () => hold(a, again);
    $$("[data-i]", $("#ccBody")).forEach((b) => (b.onclick = () => detail(a, rows[Number(b.dataset.i)], filesOf(rows[Number(b.dataset.i)]), name, again)));
    const answer = async (b, ok) => {
      const h = a.holds.find((x) => x.id === (b.dataset.hok || b.dataset.hno));
      if (!(await E.confirmBox(ok ? `Release <b>${php(h.amount)}</b>? The balance is checked again.` : `Cancel this transaction of <b>${php(h.amount)}</b>? Nothing is taken from the store.`, { title: ok ? "Release" : "Cancel Transaction", ok: ok ? "Release" : "Cancel Transaction", danger: !ok }))) return;
      b.disabled = true;
      const r = await sb.rpc("store_cash_release", { p_id: h.id, p_ok: ok });
      if (r.error) { b.disabled = false; return fail(r.error, "Could not save"); }
      if (ok && r.data.status === "hold") toast(`Still on hold. ${r.data.checks.filter((c) => !c.ok && c.k !== "clear").map((c) => c.say).join(" ")}`, true); else toast(ok ? `${php(h.amount)} collected.` : "Transaction cancelled.");
      again();
    };
    $$("[data-hok]").forEach((b) => (b.onclick = () => answer(b, true))); $$("[data-hno]").forEach((b) => (b.onclick = () => answer(b, false)));
  }

  // ---------- the start: the cash that was in the store before the sales of that day ----------
  function startForm(a, done) {
    const m = E.modal(`${a.store.code} · Start Cash Account`, `<div class="formgrid"><div class="fields wide">
        <label for="csDay">First Day *</label><input type="date" id="csDay" value="${esc(a.start?.day || E.isoToday())}" max="${esc(E.isoToday())}">
        <label for="csAmt">Cash in the Store *</label><input type="number" id="csAmt" min="0" step="0.01" inputmode="decimal" placeholder="0.00" value="${a.start ? num(a.start.amount) : ""}"></div></div>
      <p class="cac-note">The cash in the store when it opened on that day, before the sales of the day.</p>`, `<button type="button" class="btn" data-x>Cancel</button><button type="button" class="btn primary" data-ok>${ic("check")} Save</button>`);
    $("[data-x]", m.el).onclick = () => m.close();
    $("[data-ok]", m.el).onclick = async (e) => {
      const v = $("#csAmt", m.el).value.trim(), b = e.currentTarget;
      if (!$("#csDay", m.el).value) return toast("Choose the date.", true);
      if (v === "" || num(v) < 0) return toast("Enter the cash in the store. Enter 0 when it was empty.", true);
      b.disabled = true;
      const r = await sb.rpc("store_cash_start", { p_outlet: a.store.id, p_day: $("#csDay", m.el).value, p_amount: num(v) });
      b.disabled = false;
      if (r.error) return fail(r.error, "Could not save");
      m.close(); toast(`Cash on hand now: ${php(r.data)}.`); done();
    };
  }
  async function hold(a, done) {
    const on = !a.held, id = a.store.id;
    const ok = await E.confirmBox(on ? `No cash can be collected while the account is on hold. The sales still go in.<div class="fields wide cac-why"><label for="chWhy">Reason *</label><input type="text" id="chWhy" maxlength="300"></div>` : `Open the Cash Account of <b>${esc(a.store.code)}</b> again?`,
      { title: on ? "Hold Account" : "Open Account", ok: on ? "Hold" : "Open", danger: on, validate: (el) => { const i = $("#chWhy", el); if (!i) return true; a._why = i.value.trim(); if (!a._why) toast("Enter the reason.", true); return !!a._why; } });
    if (!ok) return;
    const r = await sb.rpc("store_cash_hold", { p_outlet: id, p_held: on, p_why: on ? a._why : null });
    if (r.error) return fail(r.error, "Could not save");
    toast(on ? "The account is on hold." : "The account is open."); done();
  }

  // ---------- COLLECT, like a bank ----------
  const CHECKS = [["balance", "Cash in the account"], ["records", "All records counted"], ["clear", "Clearance"], ["open", "Account open"]];
  // the answer of the server comes at once for all checks; they are shown one after the other
  async function showChecks(box, ask) {
    box.innerHTML = `<div class="cac-load"><i class="cac-spin"></i><b>Checking the transaction</b></div><ul class="cac-chk">${CHECKS.map(([k, t]) => `<li data-k="${k}"><i></i><span><b>${t}</b></span></li>`).join("")}</ul>`;
    const wait = (ms) => new Promise((r) => setTimeout(r, ms)), res = await ask;
    if (res.error || res.data?.status === "changed") return res;
    for (const [k] of CHECKS) {
      const li = $(`[data-k="${k}"]`, box), c = (res.data.checks || []).find((x) => x.k === k) || { ok: true };
      if (!li) return res; // the window was closed
      li.className = "now"; await wait(420);
      li.className = !c.ok ? "no" : c.warn ? "warn" : "ok"; $("i", li).innerHTML = ic(!c.ok ? "x" : c.warn ? "info" : "check");
      if (c.say) $("span", li).insertAdjacentHTML("beforeend", `<small>${esc(c.say)}</small>`);
    }
    await wait(350);
    return res;
  }
  function collect(a, done) {
    const o = a.store, total = num(a.balance), me = String(S.profile?.full_name || "").toUpperCase(), key = newId();
    const m = E.modal(`${o.code} · Collect Cash`, `<div data-st="1"><div class="cac-big"><small>Cash on Hand</small><b>${php(total)}</b></div>
        <div class="formgrid"><div class="fields wide"><label for="ccAmt">Amount *</label><input type="number" id="ccAmt" min="0.01" step="0.01" inputmode="decimal" value="${total.toFixed(2)}">
        <label>To</label><div class="seg" id="ccWay"><button type="button" data-v="cash" class="on">Collect</button><button type="button" data-v="bank">Bank Deposit</button></div>
        <label for="ccWho" id="ccWhoL">Collected By *</label><input type="text" id="ccWho" maxlength="120" value="${esc(me)}">
        <label for="ccRef" data-bank hidden>Bank Transfer No</label><input type="text" id="ccRef" data-bank hidden maxlength="80">
        <label for="ccDay">Date</label><input type="date" id="ccDay" value="${esc(E.isoToday())}" min="${esc(a.start.day)}" max="${esc(E.isoToday())}">
        <label for="ccNote">Note</label><input type="text" id="ccNote" maxlength="300"></div></div></div><div data-st="2" hidden></div>`,
      `<button type="button" class="btn" data-x>Cancel</button><button type="button" class="btn primary" data-ok>Next ${ic("next")}</button>`, { wide: true });
    const d = m.el, one = $("[data-st='1']", d), two = $("[data-st='2']", d), x = $("[data-x]", d), ok = $("[data-ok]", d);
    let way = "cash", step = 1, ended = false;
    $$("#ccWay button", d).forEach((b) => (b.onclick = () => { way = b.dataset.v; $$("#ccWay button", d).forEach((y) => y.classList.toggle("on", y === b)); $$("[data-bank]", d).forEach((y) => (y.hidden = way !== "bank"));
      $("#ccWhoL", d).textContent = way === "bank" ? "Bank *" : "Collected By *"; const w = $("#ccWho", d); if (way === "bank" && w.value === me) w.value = ""; if (way === "cash" && !w.value) w.value = me; w.placeholder = way === "bank" ? "Example: BDO 1234" : ""; }));
    const go = (n) => { step = n; one.hidden = n !== 1; two.hidden = n === 1; x.textContent = n === 1 ? "Cancel" : "Back"; ok.innerHTML = n === 1 ? `Next ${ic("next")}` : `${ic("check")} ${way === "bank" ? "Deposit Now" : "Collect Now"}`; };
    x.onclick = () => (step === 2 ? go(1) : m.close());
    ok.onclick = async () => {
      const amt = Math.round(num($("#ccAmt", d).value) * 100) / 100, who = $("#ccWho", d).value.trim().toUpperCase(), day = $("#ccDay", d).value, ref = way === "bank" ? $("#ccRef", d).value.trim() : "", note = $("#ccNote", d).value.trim();
      if (!(amt > 0)) return toast("Enter the amount.", true);
      if (!who) return toast(way === "bank" ? "Enter the bank." : "Enter who gets the cash.", true);
      if (!day) return toast("Choose the date.", true);
      const info = [["From the cash account of", o.name && o.name !== o.code ? `${o.code} · ${o.name}` : o.code], [way === "bank" ? "Bank" : "Collected By", who], ["Bank Transfer No", ref], ["Date", mdy(day)]];
      if (step === 1) {
        two.innerHTML = `<div class="cac-big"><small>${WAY[way]}</small><b>${php(amt)}</b></div>${lines([...info, ["Cash on hand now", php(total)], ["Cash on hand after", php(total - amt), "tot"]])}`;
        return go(2);
      }
      if (ended) return; ended = true;
      const foot = ok.parentElement; foot.hidden = true;
      const r = await showChecks(two, sb.rpc("store_cash_collect", { p_id: key, p_outlet: o.id, p_day: day, p_amount: amt, p_way: way, p_person: who, p_ref: ref, p_note: note, p_seen: total }));
      if (r.error) { ended = false; foot.hidden = false; go(1); return fail(r.error, "Could not save"); }
      if (r.data.status === "changed") { m.close(); toast(`A record came in. Cash on hand is now ${php(r.data.balance)}. Check it and collect again.`, true); return done(); }
      if (!d.isConnected) return done();
      const t = r.data; foot.hidden = false;
      if (t.status === "hold") {
        two.innerHTML = `<div class="cac-big no"><i>${ic("lock")}</i><small>Transaction On Hold</small><b>${php(t.amount)}</b></div>${lines([["Transaction No", t.no], ...info])}${t.checks.filter((c) => !c.ok).map((c) => `<p class="cac-no">${esc(c.say)}</p>`).join("")}<p class="cac-note">Nothing was taken from the account. Release or cancel it in the Cash Account.</p>`;
        foot.innerHTML = `<button type="button" class="btn primary" data-end>Done</button>`;
      } else {
        two.innerHTML = `<div class="cac-big ok"><i>${ic("check")}</i><small>${way === "bank" ? "Deposit" : "Collection"} Successful</small><b>${php(t.amount)}</b></div>${lines([["Reference", `<span class="mono" data-mref="${esc(t.id)}" data-trxof="${esc(t.expense_id)}"></span>`, "html"], ["TRX ID", `<span class="mono" data-trx="${esc(t.expense_id)}"></span>`, "html"], ["Transaction No", t.no], ...info, ["Cash on hand", php(t.after_amount), "tot"]])}${t.checks.filter((c) => c.warn).map((c) => `<p class="cac-note">${esc(c.say)}</p>`).join("")}<p class="cac-note">Print the slip. The store and the person who gets the cash sign it. Then upload it as proof.</p>`;
        fill(two);
        foot.innerHTML = `<button type="button" class="btn" data-end>Done</button>${upBtn}<button type="button" class="btn primary" data-slip>${ic("print")} ${way === "bank" ? "Deposit" : "Collection"} Slip</button>`;
        bindProof(foot, a, t, () => { m.close(); done(); });
      }
      $("[data-end]", foot).onclick = () => { m.close(); done(); };
      step = 3;
    };
  }
  const upBtn = `<label class="btn">${ic("upload")} Upload Signed Slip<input type="file" accept="image/*,application/pdf" multiple hidden data-up></label>`;
  function bindProof(foot, a, t, after) {
    $("[data-slip]", foot).onclick = async (e) => { const b = e.currentTarget; b.disabled = true; try { await slip(a.store, t); } finally { b.disabled = false; } };
    if ($("[data-up]", foot)) $("[data-up]", foot).onchange = async (e) => {
      const files = Array.from(e.target.files || []); if (!files.length) return;
      const f = await E.uploadRecords("outlet_expense", t.expense_id, "receipt", files, `${t.no} signed`);
      toast(f ? `${E.many(f, "file")} could not be uploaded.` : "Signed slip saved.", !!f); after();
    };
  }

  // ---------- one transaction ----------
  async function detail(a, l, files, name, done) {
    const v = l.move, o = a.store, sale = l.kind === "sale", cashout = l.kind === "cashout", right = -num(l.amount) + num(l.fixed);
    const canFix = cashout && v?.kind !== "fix" && !a.held, edit = cashout && !l.locked;
    const m = E.modal(name(l), `<div class="cac-big ${num(l.amount) > 0 ? "ok" : ""}"><small>${esc(mdy(l.day))}</small><b>${num(l.amount) > 0 ? "+" : "−"} ${php(Math.abs(num(l.amount)))}</b></div>
      ${lines([v && ["Reference", `<span class="mono" ${refAt(l)}></span>`, "html"], ["TRX ID", `<span class="mono" data-trx="${esc(l.id)}"></span>`, "html"], ["Transaction No", v?.no], [v?.way === "bank" ? "Bank" : "Cash Out To", cashout ? l.who : ""], ["Bank Transfer No", v?.ref], ["Note", String(l.note || "").split(" · ").filter((x) => x !== v?.no && x !== v?.ref && x !== "BANK DEPOSIT").join(" · ")], ["Saved By", l.by], ["Saved On", E.dateTime(l.at)],
        ["Right amount after the correction", l.fixed != null ? php(right) : ""], ["Cash on hand before", v ? php(v.before) : ""], ["Cash on hand after", v ? php(v.after) : ""], ["Balance", v ? "" : php(l.bal), "tot"]])}
      ${files.length ? `<div class="cac-files">${E.filesHtml(files)}</div>` : ""}`,
      `<button type="button" class="btn" data-x>Close</button>${sale || l.kind === "daily" ? `<a class="btn primary" href="#outlet/${esc(o.id)}/${esc(l.day.slice(0, 7))}">${ic("home")} Open Store</a>` : ""}${edit ? `<button type="button" class="btn" data-edit>${ic("edit")} Edit</button>` : canFix ? `<button type="button" class="btn" data-fix>${ic("edit")} Correct</button>` : ""}${v?.kind === "collect" ? `${files.length ? "" : upBtn}<button type="button" class="btn primary" data-slip>${ic("print")} Slip</button>` : ""}`, { wide: true });
    fill(m.el); E.bindFiles(m.el);
    $("[data-x]", m.el).onclick = () => m.close();
    if (v?.kind === "collect") bindProof(m.el, o && a, { ...v, expense_id: l.id, amount: -num(l.amount), day: l.day, person: l.who, note: "", before_amount: v.before, after_amount: v.after, created_by_name: l.by }, () => { m.close(); done(); });
    if ($("[data-edit]", m.el)) $("[data-edit]", m.el).onclick = async () => { const { data } = await sb.from("outlet_expenses").select("*").eq("id", l.id).maybeSingle(); m.close(); if (data) E.storeExpense(o, data); };
    if ($("[data-fix]", m.el)) $("[data-fix]", m.el).onclick = () => { m.close(); fix(a, l, right, name(l), done); };
  }
  // a mistake: the right amount; the difference goes in or out as a new transaction
  function fix(a, l, cur, what, done) {
    const key = newId(), m = E.modal(`Correct ${what}`, `<div class="cac-big"><small>Saved Amount</small><b>${php(cur)}</b></div><div class="formgrid"><div class="fields wide"><label for="cfAmt">Right Amount *</label><input type="number" id="cfAmt" min="0" step="0.01" inputmode="decimal" placeholder="0.00"><label for="cfWhy">Reason *</label><input type="text" id="cfWhy" maxlength="200"></div></div><p class="cac-note" id="cfSay">The saved transaction stays. The difference is saved as a new one.</p>`,
      `<button type="button" class="btn" data-x>Cancel</button><button type="button" class="btn primary" data-ok>${ic("check")} Save Correction</button>`);
    const amt = $("#cfAmt", m.el), say = $("#cfSay", m.el), first = say.textContent;
    amt.oninput = () => { const x = amt.value === "" ? 0 : num(amt.value) - cur; say.textContent = Math.abs(x) < 0.005 ? first : x > 0 ? `${php(x)} more goes out of the store's cash.` : `${php(-x)} goes back into the store's cash.`; };
    $("[data-x]", m.el).onclick = () => m.close();
    $("[data-ok]", m.el).onclick = async (e) => {
      const b = e.currentTarget;
      if (amt.value === "" || num(amt.value) < 0) return toast("Enter the right amount.", true);
      if (!$("#cfWhy", m.el).value.trim()) return toast("Enter the reason.", true);
      b.disabled = true;
      const r = await sb.rpc("store_cash_fix", { p_id: key, p_expense: l.id, p_right: num(amt.value), p_why: $("#cfWhy", m.el).value });
      b.disabled = false;
      if (r.error) return fail(r.error, "Could not save");
      m.close(); toast(`Corrected. Cash on hand: ${php(r.data.after_amount)}.`); done();
    };
  }

  // ---------- THE SLIP (A5): the store gives the cash, the other one gets it; both sign by hand ----------
  async function slip(o, t) {
    const [{ data: st }, refs] = await Promise.all([sb.from("outlet_staff").select("employees(*)").eq("outlet_id", o.id), E.moneyRefs?.([t.id]), E.loadSignatures?.()?.catch?.(() => {})]);
    const c = E.cell, bank = t.way === "bank", staff = (st || []).map((x) => x.employees).find(Boolean), from = staff ? { name: E.fullName(staff), eoid: staff.employee_no } : { name: `${o.code} STAFF` };
    const to = bank ? { name: String(t.created_by_name || "EMON HASAN") } : { name: t.person }, nm = Math.min(9, Math.floor(2500 / Math.max(from.name.length, to.name.length, 1)) / 10);
    const page = `${E.printHead(bank ? "BANK DEPOSIT SLIP" : "COLLECTION SLIP", `<img src="${E.pdf417DataUrl(`EMONCOL|${o.code}|${t.no}`)}" alt="" class="ph-bar"><div class="mono">${esc(t.no)}</div>`)}
      ${E.box("Store Cash Account", `<div class="pgrid2">${c("Store", o.name && o.name !== o.code ? `${o.code} · ${o.name}` : o.code, "hl")}${c(bank ? "Bank" : "Collected By", t.person)}</div>
        <div class="prow3">${c("TRX ID", "\u2026").replace("\u2026", `<span data-trx="${esc(t.expense_id)}"></span>`)}${refs?.[t.id] ? c("Reference", refs[t.id].split("-").pop()) : c("Transaction No", t.no)}${c("Date", mdy(t.day))}</div>
        <div class="prow3">${c("Method", bank ? "Bank Deposit" : "Cash")}${bank && t.ref ? c("Bank Transfer No", t.ref) : c("Branch ID", String(o.branch_id || "").replace(/^EO-/, "") || "—")}${c("Cash Before (PHP)", peso(t.before_amount))}</div>`)}
      <div class="net-print"><span>${bank ? "AMOUNT DEPOSITED" : "AMOUNT COLLECTED"}</span><b>${php(t.amount)}</b></div>
      <div class="sr-words">${esc(words(t.amount))}</div>
      <div class="cac-left"><span>CASH LEFT IN THE STORE</span><b>${php(t.after_amount)}</b></div>
      ${t.note ? `<div class="sr-note">${esc(t.note)}</div>` : ""}
      <div class="sys-end sr-end" style="--nm:${nm}pt"><div class="sr-to"><i></i>${E.stampHtml({ ...from, eoid: from.eoid || "\u00a0" })}<small>GIVEN BY</small></div><div class="sys-code"></div>
        <div class="sr-by"><i></i>${E.stampHtml({ ...to, eoid: "\u00a0" })}<small>${bank ? "DEPOSITED BY" : "RECEIVED BY"}</small></div></div>`;
    E.openPreview(`${bank ? "Bank Deposit" : "Collection"} ${t.no}`, [page], { date: t.day, locked: true, size: "a5l", trx: t.expense_id });
  }
})();
