/* EMON OVERRUNS ERP SYSTEM — MANUFACTURING (3.99.738, needs the database update 310).
   The work of MODINA FASHION on every lot, in one line: BUY (the approved lot purchase) > RECEIVED in the warehouse >
   COMPLETED > BOXED > SHIPPED (with its e-bill). Each step is typed once, in pcs and boxes; the server refuses more pcs
   than the step before has.
   * #manufacturing      the lots in work, what waits at each step (tap a step: only its lots) and what is left to pay
   * #mfglot/<lot id>    one lot: its steps, the cost of one piece, its e-bills with the boxes arrived and sold, the entries
   The lot itself is written in Lot Purchases and its bill in E-Bills: nothing is typed twice. */
(() => {
  "use strict";
  const E = window.EO, V = window.EO_VIEWS;
  const { sb, esc, peso, mdy, $, $$, isAdmin, ic, busy, num, qtyText, toast, fail, bdt } = E;

  const needSql = (er) => /mfg_|PGRST202|schema cache/i.test(`${er?.code} ${er?.message}`);
  const NEED = `<div class="empty">Manufacturing needs the database update <b>310</b>.</div>`;
  const many = (n, one, more = one + "s") => `${qtyText(n)} ${num(n) === 1 ? one : more}`;
  const good = (l) => num(l.received) - num(l.rejected);
  // what waits at each step of a lot
  const STEPS = [
    { k: "buy", icon: "t_shopping_cart", label: "To receive", pcs: (l) => (l.step === "done" ? 0 : Math.max(0, num(l.bought) - num(l.received))) },
    { k: "warehouse", icon: "warehouse", label: "In the warehouse", pcs: (l) => (l.step === "done" ? 0 : good(l) - num(l.completed)) },
    { k: "completed", icon: "check", label: "Completed", pcs: (l) => (l.step === "done" ? 0 : num(l.completed) - num(l.boxed)) },
    { k: "ready", icon: "box", label: "Ready to ship", pcs: (l) => (l.step === "done" ? 0 : num(l.boxed) - num(l.shipped)), boxes: (l) => (l.step === "done" ? 0 : num(l.boxes) - num(l.shipped_boxes)) },
    { k: "shipped", icon: "t_local_shipping", label: "Shipped", pcs: (l) => num(l.shipped), boxes: (l) => num(l.shipped_boxes) }
  ];
  const stepPill = (l) => (l.step === "done" ? E.pill("paid", "FINISHED") : l.step === "buy" ? E.pill("pending", num(l.received) ? "PART RECEIVED" : "TO RECEIVE")
    : l.step === "ready" ? E.pill("shipped", "READY TO SHIP") : l.step === "completed" ? E.pill("active", "COMPLETED") : E.pill("partial", "IN THE WAREHOUSE"));
  const line = (l) => { const t = Math.max(num(l.bought), num(l.received), 1), p = (num(l.shipped) + num(l.rejected)) / t * 100; return `<span class="mf-bar" title="${esc(qtyText(l.shipped))} of ${esc(qtyText(l.bought))} pcs shipped"><i style="width:${Math.min(100, p).toFixed(1)}%"></i></span>`; };

  // ---------- the lots ----------
  V.manufacturing = async () => {
    E.shell("manufacturing", "Manufacturing", `<div id="mfBody">${busy()}</div>`);
    const here = E.stillHere();
    let all = false, at = "";
    // THE ACCOUNT OF THE MANUFACTURING COMPANY: all its e-bills minus every payment made to it in BDT (a voucher counts also
    // when no e-bill is named on it)
    const account = async () => {
      const co = await sb.from("pay_company_totals").select("id, name, total_bdt").ilike("name", "%MODINA%");
      if (co.error || !co.data?.length) return null;
      const eb = await E.allRows(() => sb.from("stock_bill_totals").select("id, total_cost, release_bdt, shipping_cost").in("company_id", co.data.map((c) => c.id)).order("id"));
      return eb.error ? null : { cost: (eb.data || []).reduce((t, b) => t + num(b.total_cost) + num(b.release_bdt) + num(b.shipping_cost), 0), paid: co.data.reduce((t, c) => t + num(c.total_bdt), 0) };
    };
    const money = E.canOpen("billing") && E.canOpen("inventory") ? account().catch(() => null) : null;
    async function load() {
      const { data, error } = await sb.rpc("mfg_lots", { p_all: all });
      if (!here()) return;
      if (error || !data) { $("#mfBody").innerHTML = !error || needSql(error) ? NEED : `<div class="empty">${esc(error.message)}</div>`; return; }
      const link = (key, icon, label) => (E.canOpen(key) ? `<a class="btn" href="#${key}">${ic(icon)} ${label}</a>` : "");
      $("#mfBody").innerHTML = `
        <div class="mf-flow" id="mfFlow">${STEPS.map((s) => { const n = data.filter((l) => s.pcs(l) > 0), p = n.reduce((t, l) => t + s.pcs(l), 0), b = s.boxes ? n.reduce((t, l) => t + s.boxes(l), 0) : 0;
          return `<button type="button" data-k="${s.k}" aria-pressed="${at === s.k}">${ic(s.icon)}<small>${s.label}</small><b>${s.boxes ? many(b, "box", "boxes") : `${qtyText(p)} pcs`}</b><em>${s.boxes ? `${qtyText(p)} pcs · ` : ""}${many(n.length, "lot")}</em></button>`; }).join("")}</div>
        <div class="btnrow act-tiles">${E.canOpen("newpurchase") ? `<a class="btn primary" href="#newpurchase">${ic("plus")} New Lot Purchase</a>` : ""}${link("purchase", "t_shopping_cart", "Lot Purchases")}${link("inventory", "receipt", "E-Bills")}${isAdmin() ? link("boxsheet", "box", "Box Sheet") : ""}</div>
        <div id="mfPay"></div><div id="mfRes"></div>
        <div class="btnrow"><button type="button" class="btn small" id="mfAll">${all ? "Show the Lots in Work Only" : "Show Older Lots Too"}</button></div>`;
      const show = () => {
        const s = STEPS.find((x) => x.k === at), rows = s ? data.filter((l) => s.pcs(l) > 0) : data;
        $$("#mfFlow button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.k === at)));
        $("#mfRes").innerHTML = E.grid({ cols: [{ label: "Lot No", html: (r) => `<b class="mono nw">${esc(r.lot_no)}</b>` }, { label: "Lot", get: (r) => r.name }, { label: "Bought", num: true, get: (r) => qtyText(r.bought) },
          { label: "Received", num: true, get: (r) => qtyText(r.received) }, { label: "Completed", num: true, get: (r) => qtyText(r.completed) }, { label: "Boxes", num: true, get: (r) => qtyText(r.boxes) },
          { label: "Shipped", num: true, html: (r) => `${qtyText(r.shipped)}${line(r)}` }, { label: "Cost per Pc (BDT)", num: true, get: (r) => (r.cost_pc == null ? "—" : peso(r.cost_pc)) }, { label: "Status", html: stepPill }],
          rows, onRow: true, empty: s ? "No lot waits at this step." : "No approved lots yet. Press New Lot Purchase; after EMON HASAN approves it, it comes here." });
        E.bindGrid($("#mfRes"), rows, (r) => (location.hash = "mfglot/" + r.id));
        E.setRecords(`Lots: ${rows.length}`);
      };
      $$("#mfFlow button").forEach((b) => (b.onclick = () => { at = at === b.dataset.k ? "" : b.dataset.k; show(); }));
      $("#mfAll").onclick = () => { all = !all; load(); };
      show();
      const m = await money;
      if (!here() || !m || !$("#mfPay")) return;
      const left = m.cost - m.paid;
      $("#mfPay").innerHTML = `<a class="mf-pay" href="#modina"><strong>MODINA FASHION</strong><span><small>E-Bills</small><b>${bdt(m.cost)}</b></span><span><small>Paid</small><b>${bdt(m.paid)}</b></span><span class="${left > 0.004 ? "due" : ""}"><small>${left < -0.004 ? "Paid in advance" : "Left to pay"}</small><b>${bdt(Math.abs(left))}</b></span></a>`;
    }
    await load();
  };

  // ---------- one lot ----------
  const KIND = { received: "Received", rejected: "Rejected", completed: "Completed", boxed: "Boxed", shipped: "Shipped", cost: "Cost", closed: "Finished" };
  const COSTS = ["LABOR", "PACKING MATERIALS", "TRANSPORT", "OTHER"];

  V.mfglot = async (id) => {
    E.shell("mfglot", "Lot", busy());
    const here = E.stillHere();
    const { data: l, error } = await sb.rpc("mfg_lot", { p_id: id });
    if (!here()) return;
    if (error || !l) { $("#main").innerHTML = error ? (needSql(error) ? NEED : `<div class="empty">${esc(error.message)}</div>`) : `<div class="empty">Lot not found. <a href="#manufacturing">Back to Manufacturing</a></div>`; return; }
    $(".band h1").textContent = `${l.lot_no} · ${l.name}`;
    const closed = l.entries.some((e) => e.kind === "closed"), w = E.canWrite("manufacturing") && !closed;
    const left = { received: Math.max(0, num(l.bought) - num(l.received)), completed: good(l) - num(l.completed), boxed: num(l.completed) - num(l.boxed), shipped: num(l.boxed) - num(l.shipped) };
    left.rejected = left.completed;
    const next = left.shipped > 0 ? "shipped" : left.boxed > 0 ? "boxed" : left.completed > 0 ? "completed" : "received";
    const btn = (k, icon, label, on = true) => (on ? `<button type="button" class="btn${k === next ? " primary" : ""}" data-do="${k}">${ic(icon)} ${label}</button>` : "");
    const flow = [["Bought", l.bought, ""], ["Received", l.received, num(l.rejected) ? `${qtyText(l.rejected)} rejected` : ""], ["Completed", l.completed, ""], ["Boxed", l.boxed, many(l.boxes, "box", "boxes")], ["Shipped", l.shipped, many(l.shipped_boxes, "box", "boxes")]];
    const share = (v) => (num(l.bought) ? Math.min(100, (num(v) / num(l.bought)) * 100) : 0);
    const price = num(l.bought) ? (num(l.price) / num(l.bought)) * num(l.received) : 0;
    const costs = l.entries.filter((e) => e.kind === "cost");
    const byCost = [...new Set(costs.map((e) => e.label))].map((k) => [k, costs.filter((e) => e.label === k).reduce((t, e) => t + num(e.amount), 0)]);
    const what = (e) => (e.kind === "cost" ? esc(e.label) : e.kind === "closed" ? "Lot finished" : `${qtyText(e.pcs)} pcs${e.boxes ? ` · ${many(e.boxes, "box", "boxes")}` : ""}`) + (e.bill_no ? ` · E-Bill ${esc(e.batch || e.bill_no)}` : "") + (e.note ? `<br><small>${esc(e.note)}</small>` : "");
    $("#main").innerHTML = `
      <ol class="mf-steps">${flow.map(([k, v, s]) => `<li class="${num(v) > 0 ? "on" : ""}"><small>${k}</small><b>${qtyText(v)}</b><em>${s || "&nbsp;"}</em><i><u style="width:${share(v).toFixed(1)}%"></u></i></li>`).join("")}</ol>
      ${w ? `<div class="btnrow act-tiles">${btn("received", "warehouse", "Receive")}${btn("completed", "check", "Complete", left.completed > 0)}${btn("rejected", "x", "Reject", left.completed > 0)}${btn("boxed", "box", "Pack Boxes", left.boxed > 0)}${btn("shipped", "t_local_shipping", "Ship", left.shipped > 0)}${btn("cost", "wallet", "Add Cost")}${btn("closed", "lock", "Finish Lot", isAdmin() && l.step !== "done" && num(l.received) > 0)}</div>` : ""}
      ${closed ? `<div class="banner ok">${ic("check")} This lot is finished.</div>` : ""}
      <div class="mf-two">
        <section class="box"><h3>Cost of one piece</h3><div class="in mf-cost">
          <p>Price of the ${qtyText(l.received)} pcs received<span>${bdt(price)}</span></p>${byCost.map(([k, v]) => `<p>${esc(k)}<span>${bdt(v)}</span></p>`).join("")}
          <p>Good pcs<span>${qtyText(good(l))}</span></p><p class="tot">Cost per piece<b>${l.cost_pc == null ? "—" : bdt(l.cost_pc)}</b></p></div></section>
        <section class="box"><h3>The lot${E.canOpen("po") ? `<a href="#po/${esc(l.id)}" class="box-link">Lot Purchase ${ic("next")}</a>` : ""}</h3><div class="in mf-cost">
          <p>Bought<span>${mdy(l.date)}</span></p>${(l.items || []).map((x) => `<p>${esc([x.item, x.brand].filter(Boolean).join(" · "))}<span>${qtyText(x.qty)} pcs</span></p>`).join("")}</div></section>
      </div>
      ${l.bills.length ? `<section class="box"><h3>E-Bills of this lot</h3><div class="mf-grid" id="mfBills">${E.grid({ cols: [{ label: "E-Bill", html: (b) => `<b class="mono nw">${esc(b.batch || b.bill_no)}</b>` }, { label: "Ship Date", get: (b) => mdy(b.ship_date) || "—" }, { label: "Boxes", num: true, get: (b) => qtyText(b.boxes) },
        { label: "Arrived", num: true, get: (b) => qtyText(b.arrived) }, { label: "Sold", num: true, get: (b) => qtyText(b.sold) }, { label: "Status", html: (b) => E.ebillPill(b.status) }], rows: l.bills, onRow: E.canOpen("stockbill"), limit: 0 })}</div></section>` : ""}
      <section class="box"><h3>Entries</h3><div class="mf-grid" id="mfLog">${E.grid({ cols: [{ label: "Date", get: (e) => mdy(e.day) }, { label: "Step", html: (e) => `<b>${KIND[e.kind]}</b>` }, { label: "Details", html: what, wrap: true }, { label: "Amount (BDT)", num: true, get: (e) => (e.kind === "cost" ? peso(e.amount) : "") },
        { label: "By", get: (e) => e.by || "" }, ...(E.canWrite("manufacturing") ? [{ label: "", html: (e) => (e.kind === "shipped" && !e.bill_no ? `<button type="button" class="btn small" data-bill="${esc(e.id)}">Add E-Bill</button> ` : "") + (isAdmin() ? `<button type="button" class="btn small" data-undo="${esc(e.id)}">Take Back</button>` : "") }] : [])], rows: l.entries, empty: "Nothing recorded yet. Press Receive when the pcs are in the warehouse." })}</div></section>`;
    if (l.bills.length && E.canOpen("stockbill")) E.bindGrid($("#mfBills"), l.bills, (b) => (location.hash = "stockbill/" + b.id));
    E.setRecords(`Entries: ${l.entries.length}`);
    $$("[data-do]").forEach((b) => (b.onclick = () => entry(l, b.dataset.do, left, () => V.mfglot(id))));
    $$("[data-bill]").forEach((b) => (b.onclick = () => addBill(l, b.dataset.bill, () => V.mfglot(id))));
    $$("[data-undo]").forEach((b) => (b.onclick = async () => {
      const e = l.entries.find((x) => x.id === b.dataset.undo);
      if (!(await E.confirmBox(`Take back this entry?<br><b>${KIND[e.kind]}</b> · ${mdy(e.day)} · ${what(e)}`, { ok: "Take Back", danger: true }))) return;
      b.disabled = true;
      const r = await sb.rpc("mfg_undo", { p_entry: e.id });
      if (r.error) { b.disabled = false; return fail(r.error, "Could not take it back"); }
      toast("Entry taken back."); V.mfglot(id);
    }));
  };

  const billSelect = (l) => `<div><label for="mfBill">E-Bill</label><select id="mfBill"><option value="">Not made yet</option>${l.choose.map((b) => `<option value="${esc(b.id)}">${esc([b.batch, b.bill_no].filter(Boolean).join(" · "))}${b.boxes ? ` · ${many(b.boxes, "box", "boxes")}` : ""}</option>`).join("")}</select></div>`;
  // the e-bill is often made after the boxes left: it is put on the shipment later
  function addBill(l, entryId, done) {
    const m = E.modal(`E-Bill · ${l.lot_no}`, `<div class="formgrid ol-form">${billSelect(l)}</div>`, `<button type="button" class="btn" data-x>Cancel</button><button type="button" class="btn primary" id="mfSave">${ic("check")} Save</button>`);
    $("[data-x]", m.el).onclick = m.close;
    $("#mfSave", m.el).onclick = async (e) => {
      const bill = $("#mfBill", m.el).value, btn = e.currentTarget;
      if (!bill) return toast("Please choose the e-bill.", true);
      btn.disabled = true;
      const { error } = await sb.rpc("mfg_bill", { p_entry: entryId, p_bill: bill });
      if (error) { btn.disabled = false; return fail(error, "Could not save"); }
      m.close(); toast("E-bill saved."); done();
    };
  }

  // one entry: the pcs left at the step stand in the box already
  async function entry(l, kind, left, done) {
    if (kind === "closed") {
      if (!(await E.confirmBox(`Finish lot <b>${esc(l.lot_no)}</b>? Nothing more can be recorded on it. You can take this back later.`, { title: "Finish Lot", ok: "Finish" }))) return;
      const { error } = await sb.rpc("mfg_save", { p_lot: l.id, p_kind: "closed", p_data: {} });
      if (error) return fail(error, "Could not finish the lot");
      toast("Lot finished."); return done();
    }
    const cost = kind === "cost", box = kind === "boxed" || kind === "shipped", TITLE = { received: "Receive", completed: "Complete", rejected: "Reject", boxed: "Pack Boxes", shipped: "Ship", cost: "Add Cost" };
    const m = E.modal(`${TITLE[kind]} · ${l.lot_no}`, `<div class="formgrid ol-form">
      <div><label for="mfDay">Date</label><input type="date" id="mfDay" value="${E.isoToday()}" max="${E.isoToday()}"></div>
      ${cost ? `<div><label for="mfLab">Cost for *</label><select id="mfLab">${COSTS.map((c) => `<option>${c}</option>`).join("")}</select></div>
        <div><label for="mfAmt">Amount (BDT) *</label><input type="number" id="mfAmt" min="0.01" step="0.01" inputmode="decimal"></div>`
      : `<div><label for="mfPcs">Pcs *</label><input type="number" id="mfPcs" min="1" step="1" inputmode="numeric" value="${left[kind] > 0 && kind !== "rejected" ? left[kind] : ""}"></div>
        ${box ? `<div><label for="mfBox">Boxes *</label><input type="number" id="mfBox" min="1" step="1" inputmode="numeric" value="${kind === "shipped" ? num(l.boxes) - num(l.shipped_boxes) || "" : ""}"></div>` : ""}
        ${kind === "shipped" ? billSelect(l) : ""}`}
      <div class="span2"><label for="mfNote">Note</label><input type="text" id="mfNote" maxlength="300"></div></div>`,
    `<button type="button" class="btn" data-x>Cancel</button><button type="button" class="btn primary" id="mfSave">${ic("check")} Save</button>`);
    const v = (i) => $("#" + i, m.el)?.value.trim() || "";
    $("[data-x]", m.el).onclick = m.close;
    (cost ? $("#mfAmt", m.el) : box ? $("#mfBox", m.el) : $("#mfPcs", m.el)).focus();
    $("#mfSave", m.el).onclick = async (e) => {
      if (cost ? !(num(v("mfAmt")) > 0) : !/^\d+$/.test(v("mfPcs")) || !+v("mfPcs")) return toast(cost ? "Please enter the amount." : "Please enter the pcs (a whole number).", true);
      if (box && (!/^\d+$/.test(v("mfBox")) || !+v("mfBox"))) return toast("Please enter the number of boxes.", true);
      const btn = e.currentTarget; btn.disabled = true;
      const { error } = await sb.rpc("mfg_save", { p_lot: l.id, p_kind: kind, p_data: { day: v("mfDay"), pcs: v("mfPcs"), boxes: v("mfBox"), amount: v("mfAmt"), label: v("mfLab"), bill: v("mfBill"), note: v("mfNote") } });
      if (error) { btn.disabled = false; return fail(error, "Could not save"); }
      m.close(); toast(`${KIND[kind]} saved.`); done();
    };
  }
})();
