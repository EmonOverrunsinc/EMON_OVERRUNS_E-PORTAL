/* EMON OVERRUNS — EMPLOYEES (3.99.529): the Employees menu with its own dashboard (no longer inside Manila Office),
   the ID Cards page, the form fields shared by the employee forms, and the EOID CARD APPLICATION (renewal / reissue) that
   opens with the employee's details filled in. The ID card design and the employees' records stay as they are. */
(function () {
  "use strict";
  const E = window.EO, V = window.EO_VIEWS;
  const { sb, S, C, esc, peso, mdy, $, $$, isAdmin, pill, toast, fail, ic, busy, num, fullName } = E;
  const verifiedBadge = (on) => (E.verifiedBadge ? E.verifiedBadge(on) : "");
  const accessText = (role, mods) => (E.accessText ? E.accessText(role, mods) : "");

  // ======================================================================
  // 3.99.529: FORM FIELDS SHARED BY THE EMPLOYEE FORMS (New / Edit Employee, the EOID card application)
  // * the ID: the Philippine ID list, or OTHERS (a box to type the ID's name), and the ID no
  // * the address in boxes (street, barangay, city, province, ZIP, country), shown in one line on every paper
  // * the date of birth on a roller (month · day · year) with the age
  // ======================================================================
  const PH_IDS = ["PHILSYS NATIONAL ID (PHILID / EPHILID)", "UMID", "SSS ID", "GSIS ID", "TIN ID", "PHILHEALTH ID", "PAG-IBIG ID", "PASSPORT", "DRIVER'S LICENSE", "PRC ID",
    "POSTAL ID", "VOTER'S ID / CERTIFICATION", "SENIOR CITIZEN ID", "PWD ID", "NBI CLEARANCE", "POLICE CLEARANCE", "BARANGAY ID / CLEARANCE", "OWWA / OFW ID", "SEAMAN'S BOOK",
    "ACR I-CARD", "PSA BIRTH CERTIFICATE", "SCHOOL / STUDENT ID", "COMPANY ID"];
  const idField = (p, type, no) => {
    const t = String(type || "").trim().toUpperCase(), other = !!t && !PH_IDS.includes(t);
    return `<div class="phid"><label for="${p}Type">ID Type<select id="${p}Type"><option value="">— Choose the ID —</option>${PH_IDS.map((x) => `<option${x === t ? " selected" : ""}>${esc(x)}</option>`).join("")}
        <option value="__other"${other ? " selected" : ""}>OTHERS (TYPE THE ID)</option></select></label>
      <label for="${p}Other" class="phid-other"${other ? "" : " hidden"}>Other ID<input id="${p}Other" type="text" maxlength="80" value="${other ? esc(t) : ""}" placeholder="The name of the ID"></label>
      <label for="${p}No">ID No<input id="${p}No" type="text" maxlength="60" value="${esc(no || "")}" placeholder="As written on the ID" autocomplete="off"></label></div>`;
  };
  const bindIdField = (root, p, onChange) => {
    const s = $(`#${p}Type`, root); if (!s) return;
    s.addEventListener("change", () => { const o = $(`#${p}Other`, root).closest("label"); o.hidden = s.value !== "__other"; if (!o.hidden) $(`#${p}Other`, root).focus(); onChange?.(); });
    [$(`#${p}Other`, root), $(`#${p}No`, root)].forEach((x) => x.addEventListener("input", () => onChange?.()));
  };
  const readIdField = (root, p) => {
    const s = $(`#${p}Type`, root)?.value || "";
    return { id_type: (s === "__other" ? $(`#${p}Other`, root).value.trim().toUpperCase() : s) || null, id_number: $(`#${p}No`, root)?.value.trim() || null };
  };
  const ADDR = [["street", "House No · Street", "e.g. 12 Ignacio St"], ["barangay", "Barangay", "e.g. Barangay 76"], ["city", "City / Municipality", "e.g. Pasay City"],
    ["province", "Province", "e.g. Metro Manila"], ["zip", "ZIP Code", "e.g. 1300"], ["country", "Country", "e.g. Philippines"]];
  const ADDR_MAIN = ["street", "barangay", "city", "province"];
  // the address in one line: STREET, BARANGAY, CITY, PROVINCE ZIP, COUNTRY (empty when only the country is written)
  const addrLine = (a) => {
    a = a || {};
    if (![...ADDR_MAIN, "zip"].some((k) => String(a[k] || "").trim())) return "";
    return [a.street, a.barangay, a.city, [a.province, a.zip].filter((x) => String(x || "").trim()).join(" "), a.country].map((x) => String(x || "").trim()).filter(Boolean).join(", ").toUpperCase();
  };
  // parts saved before, else the old one-line address in the first box (nothing is lost); a new address starts with the country
  const addrBoxes = (p, parts, text) => {
    const a = parts && Object.keys(parts).length ? parts : text ? { street: text } : { country: "Philippines" };
    return `<div class="addrb" data-addr="${p}"><div class="addrb-g">${ADDR.map(([k, l, ph]) => `<label for="${p}_${k}" class="addrb-${k}">${l}<input id="${p}_${k}" type="text"
        maxlength="${k === "street" ? 160 : k === "zip" ? 10 : 80}" value="${esc(a[k] || "")}" placeholder="${esc(ph)}"${k === "zip" ? ' inputmode="numeric"' : ""} autocomplete="off"></label>`).join("")}</div>
      <div class="addrb-line"><small>${ic("pin")} IN ONE LINE</small><b id="${p}_line">—</b><em class="addrb-ok">${ic("check")} COMPLETE</em></div></div>`;
  };
  const readAddr = (root, p) => { const a = {}; ADDR.forEach(([k]) => { const v = $(`#${p}_${k}`, root)?.value.trim(); if (v) a[k] = v; }); const line = addrLine(a); return { parts: line ? a : {}, line }; };
  const bindAddr = (root, p, onChange) => {
    const box = $(`[data-addr="${p}"]`, root); if (!box) return;
    const up = () => { const r = readAddr(root, p); $(`#${p}_line`, root).textContent = r.line || "—"; box.classList.toggle("ok", ADDR_MAIN.every((k) => r.parts[k])); };
    box.addEventListener("input", () => { up(); onChange?.(); }); up();
  };
  const setAddr = (root, p, parts) => { ADDR.forEach(([k]) => { const x = $(`#${p}_${k}`, root); if (x) x.value = parts?.[k] || ""; }); $(`[data-addr="${p}"]`, root)?.dispatchEvent(new Event("input")); };
  // the age on a given day (Manila date)
  const ageOf = (iso) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(iso || "")) return null;
    const [y, m, d] = iso.split("-").map(Number), [ty, tm, td] = E.isoToday().split("-").map(Number);
    return ty - y - (tm < m || (tm === m && td < d) ? 1 : 0);
  };
  const MON3 = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
  const dobRoller = (id, value) => {
    const top = Number(E.isoToday().slice(0, 4)) - 15, years = []; for (let y = top; y >= 1930; y--) years.push([y, String(y)]);
    const [vy, vm, vd] = String(value || "").split("-").map(Number);
    const wheel = (k, list, cur, label) => `<div class="dob-w" data-k="${k}" tabindex="0" role="listbox" aria-label="${label}"><div class="dob-pad"></div>${list.map(([v, t]) => `<div class="dob-i${v === cur ? " on" : ""}" data-v="${v}" role="option" aria-selected="${v === cur}">${t}</div>`).join("")}<div class="dob-pad"></div></div>`;
    return `<div class="dob" data-dob="${id}"><input type="hidden" id="${id}" value="${esc(value || "")}">
      <div class="dob-wheels"><i class="dob-band" aria-hidden="true"></i>${wheel("m", MON3.map((t, i) => [i + 1, t]), vm, "Month")}${wheel("d", Array.from({ length: 31 }, (_, i) => [i + 1, String(i + 1).padStart(2, "0")]), vd, "Day")}${wheel("y", years, vy, "Year")}</div>
      <div class="dob-out"><b id="${id}Txt">—</b><span class="dob-age" id="${id}Age"></span><button type="button" class="btn small" data-dobclear>Clear</button></div></div>`;
  };
  const bindDob = (root, id, onChange) => {
    const box = $(`[data-dob="${id}"]`, root); if (!box) return;
    const inp = $(`#${id}`, box), H = 36, W = {};
    $$(".dob-w", box).forEach((w) => (W[w.dataset.k] = w));
    let touched = !!inp.value, ready = false;
    const items = (k) => $$(".dob-i", W[k]);
    const at = (k) => { const L = items(k), i = Math.max(0, Math.min(L.length - 1, Math.round(W[k].scrollTop / H))); return { i, v: Number(L[i].dataset.v), L }; };
    const go = (k, v, smooth) => { const i = Math.max(0, items(k).findIndex((x) => Number(x.dataset.v) === v)); W[k].scrollTo({ top: i * H, behavior: smooth ? "smooth" : "auto" }); };
    const paint = () => {
      if (!ready) return;
      const m = at("m"), d = at("d"), y = at("y");
      [m, d, y].forEach((x) => x.L.forEach((el, j) => { el.classList.toggle("on", j === x.i); el.setAttribute("aria-selected", String(j === x.i)); }));
      const last = new Date(y.v, m.v, 0).getDate();
      if (d.v > last) { go("d", last, true); return; } // 31 FEB → 28 / 29 FEB
      const iso = touched ? `${y.v}-${String(m.v).padStart(2, "0")}-${String(d.v).padStart(2, "0")}` : "";
      box.classList.toggle("set", !!iso);
      if (inp.value !== iso) { inp.value = iso; onChange?.(); }
      $(`#${id}Txt`, box).textContent = iso ? mdy(iso) : "Turn the wheels to choose";
      const a = ageOf(iso); $(`#${id}Age`, box).textContent = a != null ? `AGE ${a}` : "";
    };
    let t;
    Object.values(W).forEach((w) => {
      const mine = () => { touched = true; };
      ["pointerdown", "wheel", "touchstart"].forEach((ev) => w.addEventListener(ev, mine, { passive: true }));
      w.addEventListener("scroll", () => { clearTimeout(t); t = setTimeout(paint, 80); }, { passive: true });
      w.addEventListener("click", (e) => { const it = e.target.closest(".dob-i"); if (it) { touched = true; go(w.dataset.k, Number(it.dataset.v), true); } });
      w.addEventListener("keydown", (e) => {
        if (!["ArrowUp", "ArrowDown"].includes(e.key)) return;
        e.preventDefault(); touched = true; const x = at(w.dataset.k), n = x.L[Math.max(0, Math.min(x.L.length - 1, x.i + (e.key === "ArrowDown" ? 1 : -1)))];
        go(w.dataset.k, Number(n.dataset.v), true);
      });
    });
    $("[data-dobclear]", box).onclick = () => { touched = false; paint(); };
    // the wheels are placed when the roller can be seen (a step of a form may be hidden first)
    const [vy, vm, vd] = String(inp.value || "").split("-").map(Number);
    const place = () => { go("m", vm || 1); go("d", vd || 1); go("y", vy || 1995); ready = true; requestAnimationFrame(paint); };
    if (box.offsetHeight) place();
    else { const ro = new ResizeObserver(() => { if (box.offsetHeight) { ro.disconnect(); place(); } }); ro.observe(box); }
  };
  const fields = { PH_IDS, idField, bindIdField, readIdField, addrBoxes, readAddr, bindAddr, setAddr, addrLine, ageOf, dobRoller, bindDob };


  // 3.99.529: EMPLOYEES HAS ITS OWN MENU (no longer inside Manila Office): Employees (the dashboard and every employee),
  // Applications (3.99.848: the one application of every employee, modules22.js), ID Cards, Payroll and Print Requests
  const EMP_TABS = [["employees", "t_group", "Employees"], ["applications", "t_description", "Applications", () => isAdmin()], ["idcards", "t_id_card", "ID Cards", () => isAdmin()],
    ["payroll", "t_account_balance_wallet", "Payroll"], ["printreqs", "print", "Print Requests", () => isAdmin()]]; // 3.99.733: from the Download Log, which is gone
  // 3.99.659: the sections as icon tiles in one row
  const empTabList = () => EMP_TABS.filter((x) => !x[3] || x[3]());
  const empTabs = (on) => `<nav class="subnav reg-nav emp-nav emp-nav2${empTabList().length > 4 ? " five" : ""}" aria-label="Employee sections">${empTabList()
    .map(([k, icon, l]) => `<a href="#${k}" class="${k === on ? "on" : ""}" ${k === on ? 'aria-current="page"' : ""}>${ic(icon)}<span>${l}</span></a>`).join("")}</nav>`;
  const safe = (p) => Promise.resolve(p).then((r) => (r && !r.error ? r.data || [] : []), () => []);
  const daysTo = (d) => (d ? Math.round((Date.parse(d + "T00:00:00Z") - Date.parse(E.isoToday() + "T00:00:00Z")) / 86400000) : null);
  // the employee's EOID card in one chip: no card · on hold · expired · renew (30 days) · valid
  const cardChip = (c, app) => {
    if (app) return `<span class="emc-app ${esc(app.tone)}">${E.appStepBar(app, true)}<b>${esc(app.status)}</b></span>`;
    if (!c) return `<span class="emc-chip none">${ic("idcard")} NO ID CARD</span>`;
    if (c.status === "blocked") return `<span class="emc-chip bad">${ic("lock")} CARD ON HOLD</span>`;
    const n = daysTo(c.valid_until);
    if (n != null && n < 0) return `<span class="emc-chip bad">${ic("x")} CARD EXPIRED</span>`;
    if (n != null && n <= 30) return `<span class="emc-chip due">${ic("clock")} RENEW IN ${n} DAY${n === 1 ? "" : "S"}</span>`;
    return `<span class="emc-chip ok">${ic("check")} VALID UNTIL ${esc(mdy(c.valid_until).replace(/^(\w{3})\w*\s+\d+\s+/, "$1 "))}</span>`;
  };
  const stPill = (r) => (r.approval_status === "pending" ? `<span class="pill pending">WAITING FOR APPROVAL</span>` : r.status === "waiting" ? `<span class="pill pending">WAITING SIGN-UP</span>` : pill(r.status));
  const initialsOf = (r) => `${String(r.first_name || "?")[0] || ""}${String(r.last_name || "")[0] || ""}`.toUpperCase();

  V.employees = async () => {
    const pref = (() => { try { return JSON.parse(localStorage.getItem("eoEmpView") || "{}"); } catch (_) { return {}; } })();
    let f = pref.f || "current", view = pref.v || "cards", sort = pref.s || "name", q = "";
    E.shell("employees", "Employees", `${empTabs("employees")}
      <div id="emdKpis">${busy()}</div>
      ${isAdmin() ? `<section class="emd-attn" id="emdAttn" hidden></section>` : ""}
      <section class="emd-bar">
        <label class="emd-q">${ic("search")}<input type="search" id="emdQ" placeholder="Search name, EOID, position, place" aria-label="Search employees" autocomplete="off"></label>
        <div class="seg" id="emdF" role="group" aria-label="Show">${[["current", "Current"], ["terminated", "Terminated"], ["all", "All"]].map(([k, l]) => `<button type="button" data-f="${k}" class="${k === f ? "on" : ""}">${l}</button>`).join("")}</div>
        <select id="emdSort" aria-label="Sort">${[["name", "Name A–Z"], ["new", "Newest first"], ["pos", "Position"], ["card", "ID Card"]].map(([k, l]) => `<option value="${k}"${k === sort ? " selected" : ""}>${l}</option>`).join("")}</select>
        <div class="seg emd-view" id="emdV" role="group" aria-label="View"><button type="button" data-v="cards" class="${view === "cards" ? "on" : ""}" aria-label="Cards">${ic("users")}</button><button type="button" data-v="list" class="${view === "list" ? "on" : ""}" aria-label="List">${ic("menu")}</button></div>
      </section>
      <div id="emRes">${busy()}</div>`);
    const here = E.stillHere();
    const [emps, att, cards, apps, bal] = await Promise.all([
      Promise.resolve(sb.from("employees").select("*").order("created_at", { ascending: false })).then((r) => r, (e) => ({ error: e })),
      safe(sb.from("attachments").select("owner_id, kind").eq("owner_type", "employee").in("kind", ["signature", "signed_form", "application"])),
      isAdmin() ? safe(sb.from("employee_cards").select("employee_id, card_no, status, valid_until, issued_at").order("issued_at", { ascending: false })) : [],
      isAdmin() ? E.applicationList().then((r) => r.rows.filter((a) => !a.finished)) : [],
      S.hideMoney ? [] : safe(sb.from("payslip_balances").select("employee_id, balance").neq("status", "paid")), E.loadDaysOff()]);
    if (!here()) return;
    if (emps.error) return fail(emps.error, "Could not load employees");
    const docs = new Set(att.map((a) => a.owner_id));
    const cardOf = new Map(); cards.filter((c) => ["active", "blocked"].includes(c.status)).forEach((c) => { if (!cardOf.has(c.employee_id)) cardOf.set(c.employee_id, c); });
    const appOf = new Map(apps.map((a) => [a.employee_id, a]));
    const owe = new Map(); bal.forEach((b) => owe.set(b.employee_id, (owe.get(b.employee_id) || 0) + num(b.balance)));
    const all = (emps.data || []).map((r) => ({ ...r, verified: r.status === "active" && r.approval_status !== "pending" && (!!r.job_application_id || !!r.approved_at || docs.has(r.id)), card: cardOf.get(r.id), app: appOf.get(r.id) }));
    const live = all.filter((r) => r.status !== "terminated");
    const active = all.filter((r) => r.status === "active" && r.approval_status !== "pending");
    const unpaid = bal.reduce((s, b) => s + num(b.balance), 0), act = apps.filter((a) => a.tone === "wait");
    const due = live.filter((r) => r.card && r.card.status === "active" && daysTo(r.card.valid_until) <= 30);
    $("#emdKpis").innerHTML = E.figures([["Active Employees", active.length, `${live.length} on the list`],
      isAdmin() && ["Applications", apps.length, act.length ? `${act.length} to do` : "none to do", act.length ? "warn" : "", "#applications"],
      isAdmin() && ["ID Cards", cardOf.size, due.length ? `${due.length} to renew` : "none to renew", due.length ? "warn" : "", "#idcards"],
      !S.hideMoney && ["Monthly Payroll", `PHP ${peso(active.reduce((s, r) => s + num(r.monthly_salary), 0))}`, "active employees", "", "#payroll"],
      !S.hideMoney && ["Salary Accounts", `PHP ${peso(unpaid)}`, unpaid > 0 ? "balance of all employees" : "everything is withdrawn", "", "#payroll"]]);
    // TO DO (the Director): the applications that wait for the office, the cards to renew
    const todo = [...act.map((a) => [`#application/${a.id}`, "doc", a.name, a.status]),
      ...due.filter((r) => !r.app).map((r) => { const n = daysTo(r.card.valid_until); return [`#employee/${r.id}`, "clock", fullName(r), n < 0 ? "CARD EXPIRED" : `CARD ENDS IN ${n} DAY${n === 1 ? "" : "S"}`]; })];
    if ($("#emdAttn") && todo.length) {
      $("#emdAttn").hidden = false;
      $("#emdAttn").innerHTML = `<h3>${ic("bell")} To Do <span class="emd-n">${todo.length}</span></h3><ul>${todo.slice(0, 8).map(([h, icon, t, b]) => `<li><a href="${h}">${ic(icon)}<span>${esc(t)}</span><b>${b}</b></a></li>`).join("")}</ul>`;
    }
    const paths = all.map((r) => r.photo_path).filter(Boolean);
    const urls = paths.length ? await E.signedMap(paths).catch(() => new Map()) : new Map();
    if (!here()) return;
    const stNow = (r) => (r.status === "active" && E.offText(r.id) ? E.pill("pending", "DAY OFF") : stPill(r)); // SQL 359
    const save = () => { try { localStorage.setItem("eoEmpView", JSON.stringify({ f, v: view, s: sort })); } catch (_) {} };
    const run = () => {
      const w = q.trim().toLowerCase();
      let rows = f === "current" ? live : f === "terminated" ? all.filter((r) => r.status === "terminated") : all;
      if (w) rows = rows.filter((r) => E.finds([fullName(r), r.employee_no, r.position, E.offText(r.id), r.work_location, r.email, r.card?.card_no], w));
      const cmp = { name: (a, b) => fullName(a).localeCompare(fullName(b)), new: (a, b) => String(b.created_at).localeCompare(String(a.created_at)),
        pos: (a, b) => String(a.position || "").localeCompare(String(b.position || "")) || fullName(a).localeCompare(fullName(b)),
        card: (a, b) => (daysTo(a.card?.valid_until) ?? 99999) - (daysTo(b.card?.valid_until) ?? 99999) }[sort];
      rows = [...rows].sort(cmp);
      E.setRecords(`Employees: ${rows.length}`);
      if (!rows.length) { $("#emRes").innerHTML = `<div class="empty">${w ? "No employee matches the search." : f === "terminated" ? "No terminated employees." : "No employees yet."}</div>`; return; }
      if (view === "list") {
        $("#emRes").innerHTML = E.grid({ cols: [
          { label: "EOID", get: (r) => r.employee_no }, { label: "Name", html: (r) => `${esc(fullName(r))} ${verifiedBadge(r.verified)}` }, { label: "Position", get: E.posOf },
          { label: "Workplace", get: (r) => E.officeText ? E.officeText(r.work_location) : r.work_location || "" }, { label: "Access", get: (r) => accessText(r.role, r.modules) },
          ...(S.hideMoney ? [] : [{ label: "Salary", num: true, get: (r) => peso(r.monthly_salary) }, { label: "Balance", num: true, get: (r) => peso(owe.get(r.id) || 0) }]),
          ...(isAdmin() ? [{ label: "ID Card", html: (r) => cardChip(r.card, r.app) }] : []), { label: "Status", html: stNow }], rows, onRow: true, limit: 50 });
        E.bindGrid($("#emRes"), rows, (r) => (location.hash = "employee/" + r.id));
        return;
      }
      $("#emRes").innerHTML = `<div class="emc-grid">${rows.map((r, i) => { const u = urls.get(r.photo_path);
        return `<a class="emc${r.status === "terminated" ? " off" : ""}" href="#employee/${r.id}" style="--i:${Math.min(i, 12)}">
          <div class="emc-top"><div class="emc-pic">${u ? `<img src="${esc(u)}" alt="" loading="lazy">` : `<span>${esc(initialsOf(r))}</span>`}</div>
            <div class="emc-id"><b>${esc(fullName(r))}${verifiedBadge(r.verified)}</b><small>${esc([E.posOf(r) || "No position", r.work_location && (E.officeText ? E.officeText(r.work_location) : r.work_location)].filter(Boolean).join(" · "))}</small><span class="mono">${esc(E.eoidNo?.(r.employee_no) || r.employee_no || "")}</span></div></div>
          <div class="emc-chips">${r.app && r.approval_status === "pending" || r.status === "active" && r.approval_status !== "pending" && isAdmin() && !E.offText(r.id) ? "" : stNow(r)}${isAdmin() ? cardChip(r.card, r.app) : ""}${S.hideMoney ? "" : `<span class="emc-bal${owe.get(r.id) > 0 ? " due" : ""}"><small>Balance</small>${peso(owe.get(r.id) || 0)}</span>`}</div></a>`; }).join("")}</div>`;
    };
    // a photo that cannot be loaded: the initials instead
    $("#emRes").addEventListener("error", (e) => { const img = e.target; if (img.tagName !== "IMG" || !img.closest(".emc-pic")) return;
      const a = img.closest(".emc"), r = all.find((x) => a && a.getAttribute("href") === `#employee/${x.id}`); img.outerHTML = `<span>${esc(r ? initialsOf(r) : "")}</span>`; }, true);
    let t;
    $("#emdQ").addEventListener("input", (e) => { q = e.target.value; clearTimeout(t); t = setTimeout(run, 120); });
    $$("#emdF button").forEach((b) => (b.onclick = () => { f = b.dataset.f; $$("#emdF button").forEach((x) => x.classList.toggle("on", x === b)); save(); run(); }));
    $$("#emdV button").forEach((b) => (b.onclick = () => { view = b.dataset.v; $$("#emdV button").forEach((x) => x.classList.toggle("on", x === b)); save(); run(); }));
    $("#emdSort").onchange = (e) => { sort = e.target.value; save(); run(); };
    run();
  };

  // 3.99.529: ID CARDS (the Director): the card applications waiting (renewal / reissue, with the details the employee changed)
  // and every employee's EOID card: valid, to renew (30 days), expired, on hold
  V.idcards = async () => {
    if (!isAdmin()) { location.hash = "employees"; return; }
    let f = "all";
    E.shell("idcards", "ID Cards", `${empTabs("idcards")}<div id="icFig">${busy()}</div>
      <section class="emd-bar"><label class="emd-q">${ic("search")}<input type="search" id="icQ" placeholder="Search name or card no" aria-label="Search ID cards" autocomplete="off"></label></section>
      <div class="tabs" id="icF" aria-label="Show">${[["all", "In Use"], ["due", "To Renew"], ["expired", "Expired"], ["hold", "On Hold"], ["old", "Old IDs"], ["nfc", "NFC"]].map(([k, l]) => `<button type="button" data-f="${k}" class="${k === f ? "on" : ""}">${l}</button>`).join("")}</div>
      <div id="icRes">${busy()}</div>`);
    const here = E.stillHere();
    const [cards, apps, emps] = await Promise.all([safe(sb.from("employee_cards").select("id, employee_id, card_no, status, valid_until, issued_at, issued_by_name, ended_at, ended_note").order("issued_at", { ascending: false })),
      E.applicationList().then((r) => r.rows.filter((a) => !a.finished)), safe(sb.from("employees").select("*"))]);
    if (!here()) return;
    const emOf = new Map(emps.map((r) => [r.id, r])), appOf = new Map(apps.map((a) => [a.employee_id, a]));
    const photoPaths = [...new Set(emps.map((r) => r.photo_path).filter(Boolean))];
    const pics = photoPaths.length ? await E.signedMap(photoPaths).catch(() => new Map()) : new Map();
    if (!here()) return;
    $("#icRes").addEventListener("error", (e) => { const img = e.target; if (img.tagName === "IMG" && img.closest(".icl-pic")) img.outerHTML = "<span></span>"; }, true);
    // 3.99.872 (SQL 355): every employee with the NFC of the ID card in use. The ones to write stand first, so the Director
    // writes them one after the other on the phone. 3.99.875 (SQL 357): a written one has its date, its status and Revoke
    let nfcRows = null;
    const drawNfc = async (fresh) => {
      if (fresh || !nfcRows) {
        const { data, error } = await sb.rpc("nfc_cards");
        if (!here() || f !== "nfc") return;
        if (error) { $("#icRes").innerHTML = `<div class="hint err">${error.code === "PGRST202" ? "Server update 355 is missing." : esc(E.whyText(error))}</div>`; return; }
        nfcRows = data || [];
      }
      const has = (r) => !!r.card_id && (!r.card_type || r.card_type === "nfc"), done = (r) => E.nfcDone(r.chip);
      const nfc = nfcRows.filter(has), left = nfc.filter((r) => !done(r)).length, phone = E.canWriteChip(), q = $("#icQ").value.trim();
      $("#icFig").innerHTML = E.figures([["NFC Written", nfc.length - left, `of ${nfc.length} NFC cards`], ["To Write", left, phone ? "" : "with the Android phone", left ? "warn" : ""], ["Card Without NFC", nfcRows.filter((r) => r.card_id && !has(r)).length, ""], ["No ID Card", nfcRows.filter((r) => !r.card_id).length, ""]]);
      const rank = (r) => (!r.card_id ? 3 : !has(r) ? 2 : done(r) ? 1 : 0), rows = nfcRows.filter((r) => !q || E.finds([r.full_name, r.card_no], q)).sort((a, b) => rank(a) - rank(b));
      const word = (r) => (rank(r) === 3 ? ["none", "NO ID CARD"] : rank(r) === 2 ? ["none", "CARD WITHOUT NFC"] : r.chip.unfinished ? ["bad", "NOT FINISHED"] : r.chip.state === "revoked" ? ["bad", "NFC REVOKED"] : !r.chip.state ? ["none", "NOT WRITTEN YET"] : ["ok", "VERIFIED"]);
      $("#icRes").innerHTML = rows.length ? `<div class="nfl">${rows.map((r, i) => { const [cls, t] = word(r), em = emOf.get(r.employee_id) || {}, u = pics.get(em.photo_path), at = has(r) && !r.chip.unfinished && r.chip.state && (done(r) && r.chip.written_at || r.chip.at), day = at ? (done(r) ? "WRITTEN " : "") + mdy(new Date(at).toLocaleDateString("en-CA", { timeZone: "Asia/Manila" })) : "";
        return `<div class="nfl-r"><a href="#employee/${esc(r.employee_id)}"><span class="icl-pic">${u ? `<img src="${esc(u)}" alt="" loading="lazy">` : `<span>${esc(initialsOf(em))}</span>`}</span><span class="icl-id"><b>${esc(r.full_name)}</b><em class="mono">${esc(r.card_no || "")}</em></span></a>
          <span class="nfl-s ${cls}"><b>${t}</b>${day ? `<small>${esc(day)}</small>` : ""}</span>${!has(r) ? "" : done(r) ? `<button type="button" class="btn small danger" data-nfcoff="${i}">${ic("x")} Revoke</button>` : phone ? `<button type="button" class="btn small primary" data-nfc="${i}">${ic("nfc")} ${E.writeWord(r.chip)}</button>` : ""}</div>`; }).join("")}</div>` : `<div class="empty">No employee matches.</div>`;
      $$("#icRes [data-nfc]").forEach((b) => (b.onclick = () => { const r = rows[+b.dataset.nfc]; E.writeNfc({ id: r.card_id, card_no: r.card_no }, () => drawNfc(true)); }));
      $$("#icRes [data-nfcoff]").forEach((b) => (b.onclick = () => { const r = rows[+b.dataset.nfcoff]; E.revokeNfc({ id: r.card_id, card_no: r.card_no }, r.full_name, () => drawNfc(true)); }));
      E.setRecords(`NFC cards: ${nfc.length}`);
    };
    const draw = () => {
      if (f === "nfc") { if (!nfcRows) $("#icRes").innerHTML = busy(); return drawNfc(); }
      const latest = new Map(); cards.forEach((c) => { if (!latest.has(c.employee_id)) latest.set(c.employee_id, c); });
      const withEm = (c) => ({ ...c, em: emOf.get(c.employee_id) || {}, left: daysTo(c.valid_until) });
      let rows = [...latest.values()].map((c) => ({ ...c, em: emOf.get(c.employee_id) || {}, left: daysTo(c.valid_until) }));
      const live = rows.filter((c) => c.status === "active"), ends = live.filter((c) => c.left >= 0 && c.left <= 30).length, over = live.filter((c) => c.left < 0).length, held = rows.filter((c) => c.status === "blocked").length;
      $("#icFig").innerHTML = E.figures([["Valid Cards", live.length - over, `${rows.length} employees with a card`], ["To Renew", ends, "within 30 days", ends ? "warn" : ""], ["Expired", over, "", over ? "bad" : ""], ["On Hold", held, "", held ? "bad" : ""]]);
      const q = $("#icQ").value.trim();
      // 3.99.879: OLD IDS: every card that is no longer in use (replaced, cancelled, revoked), the last one first
      if (f === "old") rows = cards.filter((c) => !["active", "blocked"].includes(c.status) && c.ended_note !== "MADE BY MISTAKE · UNDONE").map(withEm);
      if (q) rows = rows.filter((c) => E.finds([fullName(c.em), c.card_no, c.em.employee_no, c.em.position], q));
      rows = rows.filter((c) => (f === "old" ? true : f === "all" ? ["active", "blocked"].includes(c.status) : f === "due" ? c.status === "active" && c.left >= 0 && c.left <= 30 : f === "expired" ? c.left < 0 && c.status === "active" : c.status === "blocked"));
      if (f !== "old") rows.sort((a, b) => (a.left ?? 99999) - (b.left ?? 99999));
      // 3.99.659: a card per employee: the photo, the card no, the state and how much of the valid time is used
      const tone = (c) => (c.status === "blocked" || (c.status === "active" && c.left < 0) ? "bad" : c.status !== "active" ? "off" : c.left <= 30 ? "due" : "ok");
      const leftTxt = (c) => (c.left == null ? "" : c.left < 0 ? `Expired ${-c.left} day${c.left === -1 ? "" : "s"} ago` : c.left === 0 ? "Ends today" : `${c.left} day${c.left === 1 ? "" : "s"} left`);
      $("#icRes").innerHTML = rows.length ? `<div class="icl">${rows.map((c, i) => { const u = pics.get(c.em.photo_path);
        return `<a class="icl-c ${tone(c)}" href="#employee/${c.employee_id}" style="--i:${Math.min(i, 12)}">
          <div class="icl-top"><span class="icl-pic">${u ? `<img src="${esc(u)}" alt="" loading="lazy">` : `<span>${esc(initialsOf(c.em))}</span>`}</span>
            <span class="icl-id"><b>${esc(fullName(c.em) || "—")}</b><em class="mono">${esc(c.card_no)}</em><small>${esc(`${mdy(c.issued_at)} to ${mdy(f === "old" && c.ended_at && E.dayOf(c.ended_at) < c.valid_until ? c.ended_at : c.valid_until)}`)}</small></span></div>
          <div class="icl-chip">${f === "old" ? "" : cardChip(c, appOf.get(c.employee_id))}${f === "old" ? `<span class="emc-chip none">${esc(String(c.status).toUpperCase())}</span>` : ""}${f === "old" || appOf.has(c.employee_id) ? "" : `<em class="icl-left">${esc(leftTxt(c))}</em>`}</div>
</a>`; }).join("")}</div>`
        : `<div class="empty">${f === "old" && !q ? "No old IDs." : "No card matches."}</div>`;
      E.setRecords(`ID cards: ${rows.length}`);
    };
    $$("#icF button").forEach((b) => (b.onclick = () => { f = b.dataset.f; $$("#icF button").forEach((x) => x.classList.toggle("on", x === b)); draw(); }));
    $("#icQ").oninput = draw; draw();
  };


  // ======================================================================
  // 3.99.529: THE EOID CARD APPLICATION (SQL 212), laid out like the job application: 1 Verify · 2 Details · 3 Reason ·
  // 4 Submit. RENEWAL opens 1 month before the card's valid until date (the card works until the new card is ready);
  // 3.99.862 (SQL 352): no reissue: a lost, damaged or stolen card is cancelled first, then Reapply. Part 2 shows the details on
  // file: the employee changes only what is new (marked CHANGED). The Director approves: the changed details are saved
  // and the application goes on.
  // ======================================================================
  const CA_TEXT = [["middle_name", "Middle Name"], ["phone", "Phone"], ["birth_place", "Birth Place"], ["religion", "Religion"], ["father_name", "Father's Name"], ["mother_name", "Mother's Name"],
    ["spouse_name", "Wife's / Husband's Name"], ["emergency_name", "Emergency Contact"], ["emergency_relation", "Relationship"], ["emergency_phone", "Emergency Contact No"],
    ["emergency_address", "Emergency Address"]];
  const CA_LABEL = { ...Object.fromEntries(CA_TEXT), gender: "Gender", blood_group: "Blood Group", date_of_birth: "Date of Birth", id_type: "ID Type", id_number: "ID No",
    address: "Present Address", permanent_address: "Permanent Address" };
  const CA_ORDER = ["middle_name", "phone", "address", "permanent_address", "date_of_birth", "birth_place", "gender", "religion", "blood_group", "father_name", "mother_name", "spouse_name",
    "id_type", "id_number", "emergency_name", "emergency_relation", "emergency_phone", "emergency_address"];
  const kindName = (k) => (k === "renewal" ? "RENEWAL" : "REISSUE");
  const daysText = (n) => (n == null ? "" : n < 0 ? `EXPIRED ${-n} DAY${n === -1 ? "" : "S"} AGO` : n === 0 ? "ENDS TODAY" : `ENDS IN ${n} DAY${n === 1 ? "" : "S"}`);
  const minus30 = (iso) => { const d = new Date(iso + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() - 30); return d.toISOString().slice(0, 10); };

  // the details of an application: what it changes, old → new (once approved: SAVED)
  function cardChanges(r, em = {}) {
    const ch = r && r.changes && typeof r.changes === "object" ? r.changes : null;
    if (!ch) return "";
    const show = (k, v) => (k === "date_of_birth" ? (v ? mdy(v) : "") : String(v ?? "").trim());
    const rows = CA_ORDER.filter((k) => k in ch).map((k) => [CA_LABEL[k] || k, show(k, em[k]), show(k, ch[k])]);
    if (!rows.length) return "";
    const saved = !!r.applied_at;
    return `<div class="cap-diff${saved ? " saved" : ""}"><small>${saved ? `${ic("check")} APPROVED · DETAILS SAVED` : `${ic("edit")} DETAILS TO CHANGE · ${rows.length}`}</small>
      <table><tbody>${rows.map(([l, o, n]) => `<tr><th>${esc(l)}</th>${saved ? "" : `<td class="o">${esc(o || "—")}</td><td class="ar" aria-label="to">→</td>`}<td class="n">${esc(n || "— (CLEARED)")}</td></tr>`).join("")}</tbody></table></div>`;
  }

  // the Director's decision: approve (the details are saved; the application goes on) or reject (with an optional note)
  async function cardDecide(r, act, em, after) {
    const nm = em ? fullName(em) : "", rn = r.kind === "renewal";
    // 3.99.745: Approve = the printed paper must match first (SQL 315)
    if (act === "approve") return requestCheck({ kind: "card", id: r.id, no: r.ref_no, person: nm, what: `ID card ${r.kind || "reissue"}`, ask: CARD_ASK }, after);
    let note = "";
    const ok = await E.confirmBox(`Reject ${kindName(r.kind)} <b>${esc(r.ref_no || "")}</b>${nm ? ` of <b>${esc(nm)}</b>` : ""}? ${rn ? "Nothing changes." : "The card works again."}
          <label class="ria-full" for="cdNote" style="margin-top:12px">Reason (optional)<textarea id="cdNote" rows="2" maxlength="300"></textarea></label>`,
        { title: "Reject Application", ok: "Reject", danger: true, validate: (el) => { note = $("#cdNote", el)?.value.trim() || ""; return true; } });
    if (!ok) return false;
    const { error } = await sb.rpc("reissue_decide", { p_id: r.id, p_action: act, p_note: note || null });
    if (error) { fail(error, "Could not save the decision"); return false; }
    toast(rn ? "Renewal not approved." : "Not approved. The card works again.");
    after?.();
    return true;
  }

  function cardApply({ eoid = "", name = "", after } = {}) {
    const F = fields;
    let look = null, k = "", step = 0, base = null;
    const m = E.modal("Employee Application", `<div class="ria cap">
        <div class="ria-head"><span class="ria-ic">${ic("idcard")}</span><div><b>EMPLOYEE APPLICATION</b><small>Renewal · ${esc(C.company.name)}</small></div></div>
        <ol class="ria-steps cap-steps">${["Verify", "Details", "Renewal", "Submit"].map((l, i) => `<li class="${i ? "" : "now"}"><i>${i + 1}</i><b>${l}</b></li>`).join("")}</ol>
        <section class="ria-sec" data-s="0"><h4><i>1</i> Verify the Employee</h4>
          <div class="ria-two"><label for="caEoid">EOID<input id="caEoid" type="text" maxlength="30" placeholder="EO-2026… or EOID-2026-…" autocomplete="off" value="${esc(E.eoShort(eoid))}"></label>
            <label for="caName">Full Name<input id="caName" type="text" maxlength="80" placeholder="As on the ID card" autocomplete="off" value="${esc(name)}"></label></div>
          <div class="btnrow"><button type="button" class="btn primary" id="caFind">${ic("search")} Verify</button></div><div id="caFound"></div>
          <div class="cap-kinds" id="caKinds" hidden role="radiogroup" aria-label="Application">
            <button type="button" class="cap-k" data-k="renewal" role="radio" aria-checked="false"><span class="cap-ki">${ic("clock")}</span><b>RENEWAL</b><small id="caRnTxt"></small></button></div></section>
        <section class="ria-sec" data-s="1" hidden><h4><i>2</i> Your Details <span class="cap-cnt" id="caCnt" hidden></span></h4>
          <p class="cap-note">${ic("check")} <span>These are the details on file. <b>Change only what is new</b> · a changed detail is marked and the Director checks it.</span></p><div id="caDet"></div></section>
        <section class="ria-sec" data-s="2" hidden><h4><i>3</i> <span>Renewal of the EOID Card</span></h4><div id="caRs"></div>
          <label for="caNote" class="ria-full">Details<textarea id="caNote" rows="2" maxlength="300" placeholder="Anything the Director should know (optional)"></textarea></label></section>
        <section class="ria-sec" data-s="3" hidden><h4><i>4</i> Review and Submit</h4><div id="caRev"></div>
          <label class="ria-decl"><input type="checkbox" id="caDecl"><span id="caDeclT"></span></label></section></div>`,
      `<button type="button" class="btn" id="caBack">Cancel</button><span class="grow"></span><button type="button" class="btn primary" id="caNext" disabled>Next ${ic("next")}</button>`, { wide: true, cls: "cap-m" });
    const el = m.el;
    // a click beside the form does not close it (nothing typed is lost); Cancel or X closes it
    el.addEventListener("mousedown", (e) => { if (e.target === el) e.stopImmediatePropagation(); }, true);
    // ---- part 2: the details on file, in the form's boxes ----
    const tx = (key, label, v, full) => `<label for="ca_${key}"${full ? ' class="ria-full"' : ""}>${label}<input id="ca_${key}" data-f="${key}" type="text" maxlength="${/address/.test(key) ? 300 : 120}" value="${esc(v || "")}" autocomplete="off"></label>`;
    const sel = (key, label, list, v) => `<label for="ca_${key}">${label}<select id="ca_${key}" data-f="${key}"><option value="">—</option>${[...new Set([...list, ...(v && !list.includes(v) ? [v] : [])])].map((x) => `<option${x === v ? " selected" : ""}>${esc(x)}</option>`).join("")}</select></label>`;
    const read = () => {
      const box = $("#caDet", el), v = {};
      $$("[data-f]", box).forEach((x) => (v[x.dataset.f] = x.value.trim()));
      const id = F.readIdField(box, "caId"); v.id_type = id.id_type || ""; v.id_number = id.id_number || "";
      v.date_of_birth = $("#caDob", box)?.value || "";
      const pre = F.readAddr(box, "caPre"), per = $("#caSame", box)?.checked ? pre : F.readAddr(box, "caPer");
      v.address = pre.line; v.permanent_address = per.line; v._pre = pre.parts; v._per = per.parts;
      return v;
    };
    const changedKeys = () => { if (!base) return []; const v = read(); return CA_ORDER.filter((key) => (v[key] || "") !== (base[key] || "")); };
    const mark = () => {
      const box = $("#caDet", el); if (!box || !base) return;
      const ch = new Set(changedKeys());
      $$("[data-f]", box).forEach((x) => x.closest("label").classList.toggle("chg", ch.has(x.dataset.f)));
      $(".phid", box)?.classList.toggle("chg", ch.has("id_type") || ch.has("id_number"));
      $(".dob", box)?.classList.toggle("chg", ch.has("date_of_birth"));
      $('[data-addr="caPre"]', box)?.classList.toggle("chg", ch.has("address"));
      $('[data-addr="caPer"]', box)?.classList.toggle("chg", ch.has("permanent_address"));
      const n = $("#caCnt", el); n.hidden = !ch.size; n.textContent = `${ch.size} CHANGED`;
    };
    const buildDetails = () => {
      const D = look.details || {}, ap = D.address_parts || {}, box = $("#caDet", el);
      const preLine = F.addrLine(ap.present) || String(D.address || "").trim().toUpperCase(), perLine = F.addrLine(ap.permanent) || String(D.permanent_address || "").trim().toUpperCase();
      const same = !!preLine && preLine === perLine;
      box.innerHTML = `
        <div class="cap-g"><h5>${ic("device")} Contact</h5><div class="ria-two">${tx("phone", "Phone", D.phone)}
          <label for="caMail">Email (login)<input id="caMail" type="text" value="${esc(D.email || "")}" readonly tabindex="-1"></label></div></div>
        <div class="cap-g"><h5>${ic("pin")} Present Address</h5>${F.addrBoxes("caPre", ap.present, D.address)}</div>
        <div class="cap-g"><h5>${ic("home")} Permanent Address</h5><label class="cap-same"><input type="checkbox" id="caSame"${same ? " checked" : ""}> Same as the present address</label>
          <div id="caPerBox"${same ? " hidden" : ""}>${F.addrBoxes("caPer", ap.permanent, D.permanent_address)}</div></div>
        <div class="cap-g"><h5>${ic("user")} Personal</h5><div class="cap-dob"><span class="cap-l">Date of Birth</span>${F.dobRoller("caDob", D.date_of_birth || "")}</div>
          <div class="ria-two">${"middle_name" in D ? tx("middle_name", "Middle Name", D.middle_name) : ""}${tx("birth_place", "Birth Place", D.birth_place)}${sel("gender", "Gender", ["Male", "Female"], D.gender || "")}${tx("religion", "Religion", D.religion)}
          ${sel("blood_group", "Blood Group", ["A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-"], D.blood_group || "")}</div></div>
        <div class="cap-g"><h5>${ic("users")} Family</h5><div class="ria-two">${tx("father_name", "Father's Name", D.father_name)}${tx("mother_name", "Mother's Name", D.mother_name)}${tx("spouse_name", "Wife's / Husband's Name", D.spouse_name)}</div></div>
        <div class="cap-g"><h5>${ic("idcard")} Government ID</h5>${F.idField("caId", D.id_type, D.id_number)}</div>
        <div class="cap-g"><h5>${ic("bell")} Emergency Contact</h5><div class="ria-two">${tx("emergency_name", "Name", D.emergency_name)}${tx("emergency_relation", "Relationship", D.emergency_relation)}${tx("emergency_phone", "Contact No", D.emergency_phone)}</div>
          ${tx("emergency_address", "Address", D.emergency_address, true)}</div>`;
      base = read(); // what is on file, read through the same boxes (only a real change is marked)
      F.bindAddr(box, "caPre", mark); F.bindAddr(box, "caPer", mark); F.bindIdField(box, "caId", mark); F.bindDob(box, "caDob", mark);
      $("#caSame", box).onchange = (e) => { $("#caPerBox", box).hidden = e.target.checked; mark(); };
      box.addEventListener("input", mark); box.addEventListener("change", mark);
    };
    // ---- part 3: the renewal ----
    const buildReason = () => {
      $("#caRs", el).innerHTML = `<div class="cap-rn"><span class="cap-ki">${ic("clock")}</span><div><b>EOID CARD ${esc(look.card_no || "")}</b><small>VALID UNTIL ${esc(mdy(look.valid_until).toUpperCase())} · ${esc(daysText(look.days_left))}</small>
            <p>Your card works until the new card is ready.</p></div></div>`;
    };
    // ---- part 4: what is sent, to check once more ----
    const changes = () => {
      const v = read(), keys = changedKeys(), out = {};
      keys.forEach((key) => { if (!/address$/.test(key) || key === "emergency_address") out[key] = v[key] || null; });
      // an address changed: its line, and the boxes of both addresses (the boxes are saved together)
      if (keys.includes("address")) out.address = v.address || null;
      if (keys.includes("permanent_address")) out.permanent_address = v.permanent_address || null;
      if ("address" in out || "permanent_address" in out) out.address_parts = { present: v._pre, permanent: v._per };
      return out;
    };
    const buildReview = () => {
      const ch = changes(), em = { ...(look.details || {}) }, n = changedKeys().length;
      const cell = (l, b, s = "") => `<div><small>${l}</small><b>${esc(b || "—")}</b>${s ? `<span>${esc(s)}</span>` : ""}</div>`;
      $("#caRev", el).innerHTML = `<div class="cap-rev">${cell("APPLICATION", `${kindName(k)} EOID CARD`)}${cell("EMPLOYEE", look.name, [look.employee_no, String(look.position || "").toUpperCase()].filter(Boolean).join(" · "))}
          ${cell("CURRENT CARD", look.card_no, look.valid_until ? `VALID UNTIL ${mdy(look.valid_until).toUpperCase()}` : "")}${cell("RENEWAL", daysText(look.days_left), $("#caNote", el).value.trim())}</div>
        ${n ? cardChanges({ changes: ch }, em) : `<p class="cap-none">${ic("check")} No detail changed · the new card shows the details on file.</p>`}`;
      $("#caDeclT", el).innerHTML = `I declare that all the information above is <b>true and correct</b>. My current card works until the new card is ready.`;
    };
    // ---- the steps ----
    const allowed = (kk) => !!look?.found && !look.pending && kk === "renewal" && !!look.renewal_open;
    const okAt = (s) => (s === 0 ? allowed(k) : s === 3 ? $("#caDecl", el).checked : true);
    function paint() {
      $$(".cap-steps li", el).forEach((li, i) => { li.classList.toggle("done", i < step); li.classList.toggle("now", i === step); });
      $$("[data-s]", el).forEach((s) => (s.hidden = Number(s.dataset.s) !== step));
      $("#caBack", el).innerHTML = step ? `${ic("back")} Back` : "Cancel";
      const nx = $("#caNext", el);
      nx.innerHTML = step === 3 ? `${ic("check")} Submit Application` : `Next ${ic("next")}`;
      nx.disabled = !okAt(step);
    }
    const go = (s) => {
      if (s === 1 && !base) buildDetails();
      if (s === 2) buildReason();
      if (s === 3) buildReview();
      step = s; paint();
      $(".wbody", el)?.scrollTo?.({ top: 0, behavior: "smooth" });
    };
    const pick = (kk) => {
      if (!allowed(kk)) return;
      if (kk !== k) { k = kk; $("#caNote", el).value = ""; }
      $$(".cap-k", el).forEach((b) => { b.classList.toggle("on", b.dataset.k === k); b.setAttribute("aria-checked", String(b.dataset.k === k)); });
      paint();
    };
    $$(".cap-k", el).forEach((b) => (b.onclick = () => pick(b.dataset.k)));
    $("#caDecl", el).onchange = paint;
    $("#caBack", el).onclick = () => (step ? go(step - 1) : m.close());
    const verify = async () => {
      const e1 = E.recNo($("#caEoid", el).value), n1 = $("#caName", el).value.trim();
      if (!e1 || !n1) return toast("Enter the EOID and the full name.", true);
      $("#caFind", el).disabled = true;
      const { data, error } = await sb.rpc("reissue_lookup", { p_eoid: e1, p_name: n1 });
      $("#caFind", el).disabled = false;
      if (error) return fail(error, /reissue_lookup|function|PGRST202/.test(error.message || "") ? "Server update 212 is missing" : "Could not verify");
      look = data?.found ? { ...data, eoid: e1, nm: n1 } : null; base = null; k = "";
      $("#caFound", el).innerHTML = !look ? `<div class="ri-res bad">${ic("x")} Not found. The EOID and the name must match.</div>`
        : `<div class="ri-res ${look.pending ? "bad" : "ok"}">${ic(look.pending ? "clock" : "check")}<div><b>${esc(look.name)}</b><span>${esc(look.employee_no || "")} · ${esc(String(look.position || "").toUpperCase())}</span>
            <span>${look.card_no ? `Card ${esc(look.card_no)} · ${esc(String(look.card_status || "").toUpperCase())}${look.valid_until ? ` · valid until ${esc(mdy(look.valid_until))}` : ""}` : "No EOID card yet"}</span>${look.pending ? `<em>An application is already open.</em>` : ""}</div></div>`;
      $("#caKinds", el).hidden = !look || look.pending;
      if (look && !look.pending) {
        $("#caRnTxt", el).textContent = !look.card_no ? "No card yet" : look.renewal_open ? daysText(look.days_left) : look.valid_until ? `Opens ${mdy(minus30(look.valid_until))}` : "No valid until date";
        $$(".cap-k", el).forEach((b) => { b.disabled = !allowed(b.dataset.k); b.classList.remove("on"); b.setAttribute("aria-checked", "false"); });
        pick("renewal");
      }
      paint();
    };
    $("#caFind", el).onclick = verify;
    [$("#caEoid", el), $("#caName", el)].forEach((x) => x.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); verify(); } }));
    $("#caNext", el).onclick = async (e) => {
      if (!okAt(step)) return;
      if (step < 3) return go(step + 1);
      const btn = e.currentTarget; btn.disabled = true;
      const ch = changes();
      const { data, error } = await sb.rpc("card_apply", { p_eoid: look.eoid, p_name: look.nm, p_kind: k, p_reason: null,
        p_details: $("#caNote", el).value.trim(), p_changes: Object.keys(ch).length ? ch : null });
      if (error) { btn.disabled = false; return fail(error, /card_apply|function|PGRST202/.test(error.message || "") ? "Server update 212 is missing" : "Could not submit"); }
      m.close(); after?.();
      const { data: row } = await sb.from("card_reissue_requests").select("*").eq("ref_no", data.ref_no).maybeSingle().then((r) => r, () => ({ data: null }));
      E.appSubmitted?.(data.ref_no, row, k);
    };
    paint();
    if (eoid && name) verify(); else setTimeout(() => $("#caEoid", el)?.focus(), 60);
  }

  // ======================================================================
  // 3.99.745: REQUESTS (SQL 315): every request in one list. A request with a printed form: the TRX ID and the name typed
  // from the paper must match on the server, then Approve (login password or fingerprint). The TRX ID is never shown here.
  // ======================================================================
  const CARD_ASK = [{ key: "name", label: "Applicant's full name" }];
  const no315 = (e) => /request_(list|verify|decide)|PGRST202/.test(`${e?.code} ${e?.message}`);
  const NEW_KINDS = ["salary", "customer", "delivery", "insurance"]; // the record opens next to the answer
  const KIND_NAME = { device: "Device", closure: "Store", customer: "Order", purchase: "Lot Purchase", insurance: "Coverage", edit: "Voucher change", correction: "Correction", print: "Print", job: "Job", sale_edit: "Store sales edit", acct_return: "Account", acct_limit: "Account", block: "Block" };
  function requestCheck(r, after) {
    return new Promise((resolve) => {
      let done = false;
      const m = E.modal("Verify the Request", `<div class="rq"><header><small>${esc(r.what || "")}</small><b>${esc(r.person || "")}</b>${r.no ? `<span class="mono">${esc(r.no)}</span>` : ""}</header><div class="rq-body" aria-live="polite"></div></div>`,
        "", { onClose: () => resolve(done) });
      const body = $(".rq-body", m.el), foot = document.createElement("footer"); foot.className = "rq-foot btnrow"; body.after(foot);
      const draw = (html, buttons) => { body.innerHTML = html; foot.innerHTML = buttons; };
      const typed = {};
      const form = (why = "", locked = false) => {
        draw(`${why ? `<p class="rq-bad" role="alert">${ic("x")} ${esc(why)}</p>` : `<p class="rq-hint">Take the signed paper and type what is printed on it.</p>`}
          <label for="rqTrx">TRX ID<input id="rqTrx" class="mono" type="text" maxlength="14" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="E97359865" value="${esc(typed.trx || "")}"></label>
          ${(r.ask || []).map((a) => `<label for="rq_${esc(a.key)}">${esc(a.label)}<input id="rq_${esc(a.key)}" data-k="${esc(a.key)}" type="text" maxlength="120" autocomplete="off" value="${esc(typed[a.key] || "")}"></label>`).join("")}`,
        `<button type="button" class="btn danger" data-no>${ic("x")} Reject</button><span class="grow"></span><button type="button" class="btn primary" data-go${locked ? " disabled" : ""}>${ic("shield")} Verify</button>`);
        $("[data-no]", foot).onclick = reject; $("[data-go]", foot).onclick = verify;
        $$("input", body).forEach((x) => (x.onkeydown = (e) => { if (e.key === "Enter" && !$("[data-go]", foot).disabled) verify(); }));
        if (!locked) ($$("input", body).find((x) => !x.value) || $("#rqTrx", body)).focus();
      };
      const verify = async () => {
        typed.trx = $("#rqTrx", body).value.trim(); $$("[data-k]", body).forEach((x) => (typed[x.dataset.k] = x.value.trim()));
        const empty = $$("input", body).find((x) => !x.value.trim());
        if (empty) { toast("Fill in every box.", true); return empty.focus(); }
        draw(`<div class="rq-run"><i class="rq-ring"></i><b>Checking the paper</b></div>`, "");
        const { trx, ...data } = typed;
        const [res] = await Promise.all([sb.rpc("request_verify", { p_kind: r.kind, p_id: r.id, p_trx: trx, p_data: data }), new Promise((ok) => setTimeout(ok, 900))]);
        if (!m.el.isConnected) return;
        if (res.error) { form(); return no315(res.error) ? toast("Server update 315 is missing.", true) : fail(res.error, "Could not verify"); }
        if (res.data?.gone) { toast(res.data.why, true); done = true; m.close(); return after?.(); }
        if (!res.data?.ok) return form(res.data?.why || "Not matched.", !!res.data?.locked);
        matched(res.data.details || []);
      };
      const matched = (rows) => {
        draw(`<div class="rq-run ok"><i class="rq-ring">${ic("check")}</i><b>MATCHED</b></div>
          <table class="vf-fields"><tbody>${rows.filter(([, v]) => v != null && v !== "" && v !== 0).map(([k, v]) => `<tr><th>${esc(k)}</th><td>${esc(v)}</td></tr>`).join("")}</tbody></table>
          ${r.kind === "card" ? `<p class="rq-hint">${/renewal/i.test(r.what || "") ? "The card now works until the new card is made." : "Approve <b>revokes the old card</b> for good."} Next: choose the card in the application.</p>` : ""}`,
        `<button type="button" class="btn danger" data-no>${ic("x")} Reject</button><span class="grow"></span><button type="button" class="btn ok" data-ok>${ic("check")} Approve</button>`);
        $("[data-no]", foot).onclick = reject;
        $("[data-ok]", foot).onclick = (e) => decide("approve", null, e.currentTarget);
      };
      const reject = async () => {
        let note = "";
        if (await E.confirmBox(`Reject this request of <b>${esc(r.person || "")}</b>?<label class="ria-full" for="rqNote" style="margin-top:12px">Reason (optional)<textarea id="rqNote" rows="2" maxlength="300"></textarea></label>`,
          { title: "Reject Request", ok: "Reject", danger: true, validate: (el) => { note = $("#rqNote", el)?.value.trim() || ""; return true; } })) decide("reject", note || null, $("[data-no]", foot));
      };
      const decide = async (act, note, btn) => {
        if (btn) btn.disabled = true;
        const { data, error } = await sb.rpc("request_decide", { p_kind: r.kind, p_id: r.id, p_action: act, p_note: note });
        if (btn) btn.disabled = false;
        if (error) return no315(error) ? toast("Server update 315 is missing.", true) : fail(error, "Not saved");
        if (!data?.ok && !data?.gone) { toast(data?.why || "Not saved.", true); return data?.verify ? form() : null; }
        toast(data.gone ? data.why : act === "approve" ? "Approved." : "Rejected.", !!data.gone);
        done = true; m.close(); E.todoItems?.(true); E.refreshNotifications?.(); after?.();
      };
      form();
    });
  }
  // 3.99.747: a request without a paper is answered here, by the Director or by the employee who has its area (SQL 316)
  // 3.99.883: six more kinds and the salary (SQL 358)
  const MUST = ["sale_check", "insurance"], yes = (r) => ({ contact: "Replied", sale_check: "Verify" })[r.kind] || "Approve"; // MUST: a reject needs its reason
  async function answer(r, ok, btn, after) {
    let note = "";
    const rows = (r.details || []).filter(([, v]) => v).map(([k, v]) => `<tr><th>${esc(k)}</th><td>${esc(v)}</td></tr>`).join("");
    if (!(await E.confirmBox(`<b>${esc(r.what || "")}</b><br>${esc(r.person || "")}${rows ? `<table class="vf-fields"><tbody>${rows}</tbody></table>` : ""}${ok || !["sale_edit", "edit", "blacklist", "salary", "customer", ...MUST].includes(r.kind) ? "" : `<label class="ria-full" for="rqNote" style="margin-top:12px">Reason${MUST.includes(r.kind) ? " *" : " (optional)"}<textarea id="rqNote" rows="2" maxlength="300"></textarea></label>`}`,
      { title: ok ? (yes(r) === "Approve" ? "Approve Request" : yes(r)) : "Reject Request", ok: ok ? yes(r) : "Reject", danger: !ok, validate: (el) => { note = $("#rqNote", el)?.value.trim() || ""; if (!ok && MUST.includes(r.kind) && !note) { toast("Write the reason.", true); return false; } return true; } }))) return;
    btn.disabled = true;
    const bl = r.kind === "blacklist", { data, error } = await sb.rpc(bl ? "blacklist_decide" : "request_answer", { ...(bl ? {} : { p_kind: r.kind }), ...(r.kind === "sale_check" ? { p_seen: r.what } : {}), p_id: r.id, p_ok: ok, p_note: note || null });
    btn.disabled = false;
    if (error) return fail(error, "Not saved");
    if (bl && !data?.ok && !data?.gone) return toast(data?.why || "Not saved.", true);
    if (bl && data.open) { toast("Approved."); E.todoItems?.(true); location.hash = data.open; return; }
    toast(data === "resolved" || data?.gone ? "This request is no longer waiting." : ok ? { contact: "Marked as replied.", sale_check: "Verified." }[r.kind] || "Approved." : "Rejected.");
    E.todoItems?.(true); E.refreshNotifications?.(); after();
  }
  V.requests = async () => {
    if (!isAdmin() && !E.S.requestKinds?.length) { location.hash = "dashboard"; return; }
    E.shell("requests", "Requests", `<input type="search" id="rqQ" class="rq-q" placeholder="Search name, application no or request" aria-label="Search requests"><div id="rqRes">${busy()}</div>`);
    const here = E.stillHere();
    const more = (fn) => (isAdmin() ? Promise.resolve(sb.rpc(fn)).then((r) => r.data || [], () => []) : []);
    const [{ data, error }, black, blocks] = await Promise.all([sb.rpc("request_list"), more("blacklist_list"), more("block_list")]); // SQL 318, 352
    if (!here()) return;
    if (error || !Array.isArray(data)) { $("#rqRes").innerHTML = !error || no315(error) ? `<div class="empty">Requests is not ready: server update 315 is missing.</div>` : `<div class="empty">${esc(E.whyText(error))}</div>`; return; }
    const wait = (r) => r.status === "waiting", when = (r) => String(r.at || "");
    const all = data.concat(black, blocks.map(E.blockRequest)).sort((a, b) => wait(b) - wait(a) || when(b).localeCompare(when(a)));
    const st = (r) => (wait(r) ? (r.sure ? E.pill("rejected", "BLOCKED") : "") + E.pill("pending", "WAITING FOR REVIEW") : r.status === "rejected" ? E.pill("rejected", "REJECTED") : E.pill("approved", r.status === "done" ? "DONE" : r.status === "lifted" ? "UNBLOCKED" : "APPROVED"));
    const line = (r) => `<article class="rq-row${wait(r) ? " wait" : ""}"><div class="rq-m"><small>${esc(r.label || KIND_NAME[r.kind] || "Request")}${r.no ? ` · <span class="mono">${esc(r.no)}</span>` : ""}</small><b>${esc(r.person || "")}</b><span>${esc(r.what || "")}</span>${(r.details || []).filter(([, v]) => v).map(([k, v]) => `<span class="rq-d"><small>${esc(k)}</small> ${esc(v)}</span>`).join("")}</div>
        <div class="rq-s">${st(r)}<small>${esc(E.dateTime(wait(r) ? r.at : r.decided_at || r.at))}${!wait(r) && r.decided_by ? ` · ${esc(r.decided_by)}` : ""}</small>${wait(r) && r.paper && !r.printed ? `<small class="rq-np">Paper not printed yet</small>` : ""}</div>
        ${wait(r) && r.paper ? `<button type="button" class="btn primary" data-rq="${all.indexOf(r)}">${ic("shield")} Verify</button>` : r.block ? `<button type="button" class="btn${wait(r) ? " primary" : ""}" data-bl="${all.indexOf(r)}">${wait(r) ? "Review" : "Open"}</button>` : (wait(r) || r.again) && r.answer ? `<div class="rq-yn">${r.file ? `<button type="button" class="btn" data-file="${all.indexOf(r)}">View</button>` : r.link && NEW_KINDS.includes(r.kind) ? `<a class="btn" href="#${esc(r.link)}">Open</a>` : ""}<button type="button" class="btn ok" data-yes="${all.indexOf(r)}">${ic("check")} ${yes(r)}</button>${wait(r) && r.kind !== "contact" ? `<button type="button" class="btn danger" data-nope="${all.indexOf(r)}">${ic("x")} Reject</button>` : ""}</div>` : r.link ? `<a class="btn" href="#${esc(r.link)}">Open</a>` : ""}</article>`;
    const draw = () => {
      const typed = $("#rqQ").value.trim(), q = E.isNo(typed) ? [typed] : typed.split(/\s+/).filter(Boolean);
      const rows = all.filter((r) => { const t = [r.person, r.no, r.what, r.label || KIND_NAME[r.kind]]; return q.every((w) => E.finds(t, w)); });
      $("#rqRes").innerHTML = rows.length ? `<div class="rq-list">${rows.slice(0, 200).map(line).join("")}</div>` : `<div class="empty">${q.length ? "No request matches." : "No requests yet."}</div>`;
      $$("[data-rq]", $("#rqRes")).forEach((b) => (b.onclick = () => requestCheck(all[+b.dataset.rq], () => { if (here()) V.requests(); })));
      const again = () => { if (here()) V.requests(); };
      $$("[data-bl]", $("#rqRes")).forEach((b) => (b.onclick = () => E.blockOpen(all[+b.dataset.bl].block, again)));
      $$("[data-file]", $("#rqRes")).forEach((b) => (b.onclick = () => E.viewFile(all[+b.dataset.file].file)));
      $$("[data-yes]", $("#rqRes")).forEach((b) => (b.onclick = () => answer(all[+b.dataset.yes], true, b, again)));
      $$("[data-nope]", $("#rqRes")).forEach((b) => (b.onclick = () => answer(all[+b.dataset.nope], false, b, again)));
      E.setRecords(`Waiting: ${all.filter(wait).length}`);
    };
    $("#rqQ").oninput = draw; draw();
  };

  Object.assign(E, { fields, empTabs, cardApply, cardChanges, cardDecide, requestCheck });
})();
