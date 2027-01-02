/* EMON OVERRUNS — THE BLACKLIST: CUSTOMERS (3.99.863, SQL 353) AND EMPLOYEES (3.99.914, SQL 364), inside Analysis.
   * An account is closed only by a blacklist record (BL no): the reason, what they did and the proof. The approval of
     EMON HASAN closes it at once, and only EMON HASAN makes it active again. The record is never deleted.
   * A closed account leaves the normal profile: whoever opens it sees its blacklist record. It still takes payments.
   The window, the record and its buttons are the ones of the employees (E.blockWindow, E.blockRecords in modules22.js). */
(() => {
  "use strict";
  const E = window.EO, V = window.EO_VIEWS;
  const { sb, esc, peso, mdy, $, $$, ic, busy, num } = E;
  const php = (v) => `PHP ${peso(v)}`, dayOf = (t) => (t ? mdy(E.isoDay(new Date(t))) : "");
  const read = () => Promise.resolve(sb.rpc("blacklist_customers")).then((r) => r, (error) => ({ error }));

  // ---------- the area ----------
  V.blacklist = async () => {
    if (!E.S.mainDirector) { location.hash = "dashboard"; return; }
    E.shell("blacklist", "Blacklist", `<div id="blBody">${busy()}</div>`);
    const here = E.stillHere(), [{ data, error }, staff] = await Promise.all([read(), Promise.resolve(sb.rpc("blacklist_employees")).then((r) => r.data, () => null)]); // the employees: SQL 364
    if (!here()) return;
    if (error || !data) {
      const old = !error || /PGRST202|schema cache|does not exist/i.test(`${error.code} ${error.message}`);
      $("#blBody").innerHTML = `<div class="empty">${old ? "The blacklist is not ready: server update 353 is missing." : esc(E.whyText(error))}</div>`;
      return;
    }
    // an employee with money left in the salary account stands under Salary Not Closed until the Director withdrew it
    let who = "customer";
    const emp = () => who === "employee", left = (r) => num(r.balance) > 0.004, of = (s) => (emp() ? staff : data).filter((r) => (!emp() ? r.status === s : s === "open" ? r.status === "applied" && left(r) : r.status === s && !(s === "applied" && left(r))));
    let TABS = [["applied", "Blacklisted", "No account is on the blacklist."], ["waiting", "Waiting for Approval", "Nothing is waiting."], ["lifted", "Active Again", "No account was made active again."]];
    const CUST = TABS, STAFF = [["applied", "Blacklisted", "No employee is on the blacklist."], ["open", "Salary Not Closed", "Every salary account is at 0."], ["waiting", "Waiting for Approval", "Nothing is waiting."], ["lifted", "Active Again", "No employee was made active again."]];
    $("#blBody").innerHTML = `${Array.isArray(staff) ? `<div class="seg bl-who" id="blWho"><button type="button" class="on" data-w="customer">Customers</button><button type="button" data-w="employee">Employees</button></div>` : ""}<input type="search" id="blQ" class="rq-q" placeholder="Search name, number or BL no" aria-label="Search the blacklist">
      <div class="tabs" id="blTabs"></div><div id="blRes"></div>`;
    let tab = of("waiting").length && !of("applied").length ? "waiting" : "applied";
    const row = (r) => `<a class="an-row ca-row" href="#${who}/${esc(r.id)}"><span><b>${esc(r.name)}</b><small><span class="mono">${esc(r.no || E.eoShort(r.account))}</span> · ${esc(r.reason)}</small>${num(r.tries) ? `<small class="bl-try">Tried to open a new account${num(r.tries) > 1 ? ` ${num(r.tries)} times` : ""}</small>` : ""}</span>
      <span class="an-r">${num(r.balance) > 0.004 ? `<b>${php(r.balance)}</b>` : ""}<small>${esc(dayOf(r.at) || "No date")}</small></span></a>`;
    const show = () => {
      $$("#blTabs button").forEach((b) => b.classList.toggle("on", b.dataset.k === tab));
      const t = $("#blQ").value.trim(), rows = of(tab).filter((r) => t.split(/\s+/).every((w) => !w || E.finds([r.name, r.account, r.no], w)));
      const owed = rows.reduce((s, r) => s + Math.max(0, num(r.balance)), 0);
      $("#blRes").innerHTML = rows.length ? `${["applied", "open"].includes(tab) && owed ? `<p class="an-sub ca-sum">${emp() ? "Still in the salary accounts" : "Still unpaid"} <b>${php(owed)}</b></p>` : ""}<section class="box an-box an-follow"><div class="in">${rows.map(row).join("")}</div></section>`
        : `<div class="empty">${t ? "Nothing found." : TABS.find((x) => x[0] === tab)[2]}</div>`;
      E.setRecords(`${emp() ? "Employees" : "Accounts"}: ${rows.length}`);
    };
    $("#blQ").oninput = show;
    const tabs = () => {
      $("#blTabs").innerHTML = TABS.map(([k, l]) => `<button type="button" data-k="${k}">${l} (${of(k).length})</button>`).join("");
      $$("#blTabs button").forEach((b) => (b.onclick = () => { tab = b.dataset.k; show(); }));
      show();
    };
    $$("#blWho button").forEach((b) => (b.onclick = () => {
      who = b.dataset.w; TABS = emp() ? STAFF : CUST; tab = (TABS.find(([k]) => k !== "lifted" && of(k).length) || ["applied"])[0];
      $$("#blWho button").forEach((x) => x.classList.toggle("on", x === b)); tabs();
    }));
    tabs();
  };

  // ---------- a closed account: its record in place of the profile. false: no record (a store account never used) ----------
  E.closedCustomer = async (c, ctx, here) => {
    const { data } = await Promise.resolve(sb.rpc("block_list", { p_person: c.id })).catch(() => ({}));
    if (!here()) return true;
    const rec = (Array.isArray(data) ? data : []).find((b) => b.status === "applied");
    if (!rec) return false;
    const main = !!E.S.mainDirector, bal = num(ctx.b.balance_due), owes = bal > 0.004, name = E.fullName(c);
    const cell = (l, v, mono) => (v ? `<div><small>${l}</small><b${mono ? ` class="mono"` : ""}>${esc(v)}</b></div>` : "");
    const pay = owes && (E.canWrite("payments") || E.canWrite("invoices")) ? `<a class="btn primary" href="#newpayment/${esc(c.id)}">${ic("plus")} Record Payment</a>` : "";
    E.shell(main ? "blacklist" : "customer", `Blacklist › ${name}`, `
      <section class="bl-head"><div class="bl-top"><div><small>BLACKLIST NO</small><b class="mono">${esc(rec.no)}</b></div>${E.pill("closed")}</div>
        <h2>${esc(name)}</h2>
        <div class="bl-ids">${cell("ACCOUNT NO", c.account_no, true)}${cell("CLOSED ON", dayOf(rec.decided_at))}${cell("OPENED", mdy(c.application_date))}${cell("PHONE", c.phone)}</div></section>
      ${E.S.hideMoney ? "" : `<p class="ca-step ${owes ? "go" : "ok"}">${ic(owes ? "wallet" : "check")}<span>${owes ? `Balance due ${php(bal)}` : "Nothing is due."}</span>${pay}</p>`}
      <span id="blRec"></span>
      <div class="actionbar rec-foot bl-foot"><button type="button" class="btn" id="blPaper">${ic("print")} Papers</button>${E.isAdmin() ? `<a class="btn" href="#customer/${esc(c.id)}/full">${ic("user")} Full Profile</a>` : ""}<span class="grow"></span>${E.closeBtns(main ? "#blacklist" : "#customers")}</div>`);
    const mark = $("#blRec");
    $("#blPaper").onclick = () => E.customerRequest(c, { ...ctx, record: rec });
    E.setRecords(`Account: ${c.account_no || ""}`);
    await E.blockRecords(c.id, mark, () => V.customer(c.id));
    if (here()) E.blacklistTries(c.id, mark.nextElementSibling);
    return true;
  };

  // ---------- on the Analysis page ----------
  E.blacklistCard = async (el) => {
    const { data } = await read();
    if (!el?.isConnected || !Array.isArray(data)) return;
    const on = data.filter((r) => r.status === "applied"), n = (v, label) => `<span><b>${v}</b><small>${label}</small></span>`;
    el.innerHTML = `<a class="box an-box ca-card" href="#blacklist"><h3>Blacklist</h3><div class="in">${n(on.length, "blacklisted")}${n(data.filter((r) => r.status === "waiting").length, "waiting for approval")}${n(on.filter((r) => num(r.balance) > 0.004).length, "still unpaid")}${ic("next")}</div></a>`;
  };
})();
