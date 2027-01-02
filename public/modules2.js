/* EMON OVERRUNS — 5 Employee (staff, termination, payslips, job applications, positions, payroll),
   7 Project (application, approval, payments) and 8 Billing (companies → accounts → PHP/BDT payment vouchers). */
(function () {
  "use strict";
  const E = window.EO;
  const { sb, S, C, esc, peso, isoToday, mdy, monthText, $, $$, isAdmin, pill, toast, fail, words, ic, busy, num, fullName, bdt } = E;
  const V = window.EO_VIEWS;
  const tools = (...a) => (E.recordTools ? E.recordTools(...a) : "");
  const bindTools = (root) => E.bindRecordTools && E.bindRecordTools(root);
  // Menu access an employee can be given (Community, Verification and Download Forms are open to everyone).
  // 3.31: Purchase Order has its own menu access (5); no Employee (HR): 11 EO-Office gives Employees, Payroll and Job Applications
  const MODULES = [["customers", "1 Customer"], ["invoices", "2 Invoice"], ["payments", "3 Payment"], ["creditmemos", "4 Credit Memo"], ["purchase", "5 Lot Purchase"], ["projects", "7 Project"], ["billing", "8 Billing"], ["inventory", "10 E-Bill"], ["eooffice", "11 Manila Office"], ["money", "13 See Balances & History"], ["outlets", "14 Stores"], ["manufacturing", "15 Manufacturing"]]; // SQL 270: one Billing (was 8 and 15)
  const accessText = (role, mods) => {
    if (role === "admin") return "Everything (EMON HASAN)";
    if (role === "coadmin") return "Every menu · no approvals";
    const list = [...new Set((mods || []).map((m) => (m === "mbilling" ? "billing" : m)))].map((m) => MODULES.find((x) => x[0] === m)?.[1]).filter(Boolean).join(", ") || "Dashboard and Community";
    return role === "viewer" ? `View only — ${list}` : list;
  };
  async function uploadPhoto(folder, id, raw, mark = "") { // mark: "_captured" = taken with the camera
    if (!raw) return null;
    const file = await E.slimFile(raw, "photo");
    const path = `${folder}/${id}/Photo_${Date.now()}${mark}.${E.extOf(file)}`;
    const up = await sb.storage.from("records").upload(path, file, { contentType: file.type });
    if (up.error) { toast("The photo could not be uploaded.", true); return null; }
    return path;
  }
  const photoBox = (url, fallback) => `<div class="ch-photo">${url ? `<img src="${esc(url)}" alt="">` : `<span>${esc(fallback)}</span>`}</div>`;
  const verifiedBadge = (on) => on ? `<span class="vbadge" title="Verified employee">${ic("check")}</span>` : "";
  // 3.96: the IDs and other documents an employee can have (uploaded on the Documents tab)
  const DOC_TYPES = ["SSS ID", "PhilHealth ID", "TIN ID", "Pag-IBIG ID", "UMID", "NID", "Passport", "BRC (Birth Registration)", "Driver's License", "NBI Clearance", "Police Clearance", "Barangay Clearance", "Birth Certificate", "Contract", "Other"];

  // ======================================================================
  // 5. Employee
  // ======================================================================

  // 3.99.529: the Employees list is the new Employees dashboard (modules18.js); its helpers are shared from here
  Object.assign(E, { uploadPhoto, DOC_TYPES, accessText, verifiedBadge, accessFields: (role, mods) => accessFields(role, mods), readAccess: () => readAccess() });

  const EXP_COLS = ["Company", "Position", "From", "To"];
  const expRow = (r = {}) => `<tr><td><input type="text" class="x1" value="${esc(r.company || "")}"></td><td><input type="text" class="x2" value="${esc(r.position || "")}"></td><td><input type="text" class="x3" value="${esc(r.from || "")}" placeholder="2022"></td><td><input type="text" class="x4" value="${esc(r.to || "")}" placeholder="2024"></td><td><button type="button" class="btn danger" aria-label="Remove row">✕</button></td></tr>`;

  const accessFields = (role, mods) => `
    <label for="emRole">Access Level</label><select id="emRole">
      <option value="staff" ${role === "staff" ? "selected" : ""}>User · chosen menus</option>
      <option value="viewer" ${role === "viewer" ? "selected" : ""}>User (view only) · chosen menus</option>
      <option value="coadmin" ${role === "coadmin" ? "selected" : ""}>Co-Admin · every menu, no approvals</option>
      <option value="admin" ${role === "admin" ? "selected" : ""}>Admin · everything</option></select>
    <span>Menu Access</span><div><div class="acc-tools"><button type="button" class="btn small" data-allmenus="1">All</button><button type="button" class="btn small" data-allmenus="0">None</button></div>
      <div class="checks access">${MODULES.map(([k, l]) => `<label class="acc-chk"><input type="checkbox" name="emMod" value="${k}" ${mods?.includes(k) || (k === "billing" && mods?.includes("mbilling")) ? "checked" : ""}><span>${esc(String(l).replace(/^\d+\s*/, ""))}</span></label>`).join("")}</div>
</div>`;
  document.addEventListener("click", (e) => { // Menu Access: All / None
    const b = e.target.closest?.("[data-allmenus]"); if (b) $$("input[name=emMod]").forEach((x) => (x.checked = b.dataset.allmenus === "1"));
  });
  const readAccess = () => ({ role: $("#emRole").value, modules: $$("input[name=emMod]:checked").map((x) => x.value) });

  // 3.99.922 (EMON HASAN): what every employee record must have. Many functions read it (ID card, salary, login, workplace), so a new
  // employee is not saved without it, and the profile of an older one shows what is still missing
  const MUST_HAVE = [["first_name", "First Name"], ["last_name", "Last Name"], ["date_of_birth", "Date of Birth"], ["gender", "Gender"], ["phone", "Phone"], ["email", "Email"], ["id_type", "ID Type"], ["id_number", "ID No"],
    ["address", "Address"], ["emergency_name", "Emergency Contact"], ["emergency_phone", "Emergency Contact No"], ["position", "Position"], ["date_hired", "Date Hired"], ["monthly_salary", "Monthly Salary"]];
  const missingOf = (em) => MUST_HAVE.filter(([k]) => (k === "monthly_salary" ? !(num(em[k]) > 0) : !String(em[k] ?? "").trim())).map(([, l]) => l);

  // one person, one record: the same email, ID No, or name with the same birthday is the same person; the same phone or name alone is asked
  const sameName = (v) => String(v || "").toUpperCase().replace(/[^A-Z0-9Ñ]/g, ""), sameNo = (v) => String(v || "").replace(/\D/g, "").slice(-10);
  async function samePerson(rec, list) {
    const { data, error } = await list;
    if (error) { fail(error, "Could not check the other employees"); return false; }
    const name = (x) => sameName(x.first_name) + "|" + sameName(x.last_name), by = (f) => (data || []).find(f);
    const hard = [["email", by((x) => rec.email && String(x.email || "").trim().toLowerCase() === rec.email.toLowerCase())],
      ["ID No", by((x) => sameName(rec.id_number).length > 4 && sameName(x.id_number) === sameName(rec.id_number))],
      ["name and date of birth", by((x) => rec.date_of_birth && x.date_of_birth === rec.date_of_birth && name(x) === name(rec))]].find(([, x]) => x);
    if (hard) {
      const [same, x] = hard, m = E.modal("Already an Employee", `<div class="blk bad"><i>${ic("x")}</i><b>${esc(String(x.status || "").toUpperCase())}</b><h3>${esc(fullName(x))}</h3><p>Same <b>${same}</b>. One person has one record.</p><span class="mono">${esc(E.eoidNo(x.employee_no) || "")}</span></div>`,
        `<button type="button" class="btn" data-x>Close</button><a class="btn primary" href="#employee/${esc(x.id)}" data-x>${ic("user")} Open Profile</a>`);
      $$("[data-x]", m.el).forEach((b) => b.addEventListener("click", () => m.close()));
      return false;
    }
    const soft = [["phone", by((x) => sameNo(rec.phone).length > 6 && sameNo(x.phone) === sameNo(rec.phone))], ["name", by((x) => name(x) === name(rec))]].find(([, x]) => x);
    return !soft || E.confirmBox(`<b>${esc(fullName(soft[1]))}</b> ${esc(E.eoidNo(soft[1].employee_no) || "")} has the same ${soft[0]}. Is this another person?`, { title: "Same " + (soft[0] === "name" ? "Name" : "Phone"), ok: "Another Person" });
  }

  // 3.27: one form for New Employee and Edit Employee (the Director edits every detail of an employee).
  // 3.99.922: a new employee in 4 short steps, each checked before the next; what is not needed is folded. Leaving the page keeps it
  const NE_STEPS = [["Person", "user"], ["Address", "home"], ["Work", "t_account_balance_wallet"], ["Papers", "upload"]];
  const NE_MUST = [[["neFirst", "first name"], ["neLast", "last name"], ["neGender", "gender"], ["nePhone", "phone"], ["neEmail", "email"], ["neDob", "date of birth"], ["neIdType", "ID type"], ["neIdNo", "ID No"]],
    [["nePre_street", "street"], ["nePre_city", "city"], ["nePre_province", "province"], ["neEmName", "emergency contact"], ["neEmPhone", "emergency contact no"]],
    [["nePos", "position"], ["neHired", "date hired"], ["neSalary", "monthly salary"]], []];
  let draft = null; // the form left before it was submitted (in memory only, gone when the app closes)
  function employeeForm(em, typed) {
    const ed = !!em, x = em || {}, kept = !ed && !typed && draft?.who === S.profile.id ? draft : null;
    const val = (k, d = "") => esc(x[k] ?? d);
    const linked = ed && !!x.profile_id;
    const F = E.fields, AP = (ed && x.address_parts) || {};
    const preL = F.addrLine(AP.present) || String(x.address || "").trim().toUpperCase(), perL = F.addrLine(AP.permanent) || String(x.permanent_address || "").trim().toUpperCase();
    const sameAddr = !ed || preL === perL;
    const need = new Set(NE_MUST.flat().map(([id]) => id));
    const box = (id, label, v = "", at = "", type = "text") => `<label for="${id}">${label}${need.has(id) ? " *" : ""}<input type="${type}" id="${id}" value="${v}" autocomplete="off" ${at}></label>`;
    const pick = (id, label, list, cur) => `<label for="${id}">${label}${need.has(id) ? " *" : ""}<select id="${id}">${list.map((g) => `<option${g === (cur || "") ? " selected" : ""}>${g}</option>`).join("")}</select></label>`;
    const more = (html) => `<details class="nf-more"${ed ? " open" : ""}><summary>${ic("plus")} More Details <small>optional</small></summary>${html}</details>`;
    const step = (i, html) => `<section class="nf-s" data-s="${i}"${ed || !i ? "" : " hidden"}><h3><i>${ic(NE_STEPS[i][1])}</i>${NE_STEPS[i][0]}</h3>${html}</section>`;
    E.shell(ed ? "editemployee" : "newemployee", ed ? `Edit Employee › ${E.eoidNo(x.employee_no) || fullName(x)}` : "New Employee", `
      <form class="nf${ed ? " ed" : ""}" id="neForm" novalidate>
        ${ed ? "" : `<ol class="nf-bar" aria-label="Steps">${NE_STEPS.map(([l, i], n) => `<li><button type="button" data-go="${n}">${ic(i)}<span>${l}</span></button></li>`).join("")}</ol>`}
        ${kept ? `<div class="nf-kept">${ic("clock")}<span>Your last form is still here.</span><button type="button" class="btn small" id="neClear">Start New</button></div>` : ""}
        ${step(0, `<div class="nf-g">${box("neFirst", "First Name", val("first_name"))}${box("neMid", "Middle Name", val("middle_name"), 'placeholder="Leave empty if none"')}${box("neLast", "Last Name", val("last_name"))}
            ${pick("neGender", "Gender", ["", "Male", "Female"], x.gender)}${box("nePhone", "Phone", val("phone"), 'inputmode="tel"', "tel")}${box("neEmail", linked ? "Email (the login, cannot change)" : "Email (the login)", val("email"), linked ? "disabled" : "", "email")}</div>
          <div class="nf-two"><div><h4>Date of Birth *</h4>${F.dobRoller("neDob", ed ? x.date_of_birth || "" : "")}</div><div><h4>Government ID *</h4>${F.idField("neId", ed ? x.id_type : "", ed ? x.id_number : "")}</div></div>
          ${more(`<div class="nf-g">${pick("neBlood", "Blood Group", ["", "A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-"], x.blood_group)}${box("neBirth", "Birth Place", val("birth_place"))}${box("neRel", "Religion", val("religion"))}
            ${box("neFather", "Father's Name", val("father_name"))}${box("neMother", "Mother's Name", val("mother_name"))}${box("neSpouse", "Wife's / Husband's Name", val("spouse_name"))}</div>`)}`)}
        ${step(1, `<h4>Present Address *</h4>${F.addrBoxes("nePre", AP.present, ed ? x.address : "")}
          <label class="nf-tick"><input type="checkbox" id="neSame"${sameAddr ? " checked" : ""}> Permanent address is the same</label>
          <div id="nePerBox"${sameAddr ? " hidden" : ""}><h4>Permanent Address</h4>${F.addrBoxes("nePer", AP.permanent, ed ? x.permanent_address : "")}</div>
          <h4>Emergency Contact</h4><div class="nf-g">${box("neEmName", "Name", val("emergency_name"))}${box("neEmPhone", "Contact No", val("emergency_phone"), 'inputmode="tel"', "tel")}${box("neEmRel", "Relationship", val("emergency_relation"), 'placeholder="e.g. Mother, Wife, Brother"')}${box("neEmAddr", "Address", val("emergency_address"))}</div>`)}
        ${step(2, `<div class="nf-g">${box("nePos", "Position", val("position"), 'placeholder="e.g. Warehouse Staff"')}${box("neHired", "Date Hired", ed ? val("date_hired") : isoToday(), "", "date")}${box("neSalary", "Monthly Salary", num(x.monthly_salary) ? num(x.monthly_salary) : "", 'min="0" step="0.01" inputmode="decimal"', "number")}
            ${box("neWork", "Assigned Location", val("work_location"), 'maxlength="200" placeholder="e.g. Warehouse · Pasay City"')}</div>
          ${ed ? "" : `<div id="nePay" hidden><h4>GCash or Bank Account <small>optional</small></h4><div class="nf-g">${E.PAY_BOX.gcash}</div><div class="nf-g">${E.PAY_BOX.bank}</div></div><h4>Menus of the Login</h4><div class="nf-acc fields wide">${accessFields("staff", ["customers"])}</div>`}
          ${more(`<div class="nf-g">${box("neHrs", "Duty Hours", val("duty_hours"), 'placeholder="e.g. 9:00 AM - 6:00 PM"')}${box("neSss", "SSS No", val("sss_no"), 'maxlength="20" placeholder="e.g. 34-1234567-8"')}${box("neSssAmt", "SSS Contribution / Month", ed && num(x.sss_amount) ? num(x.sss_amount) : "", 'min="0" step="0.01" inputmode="decimal" placeholder="Taken off each monthly salary"', "number")}</div>
            <h4>Work Experience</h4><div class="grid-scroll"><table class="grid budget"><thead><tr>${EXP_COLS.map((c) => `<th>${c}</th>`).join("")}<th></th></tr></thead><tbody id="neExp">${(ed ? x.experience || [] : kept?.exp || []).map(expRow).join("")}</tbody></table></div>
            <button type="button" class="btn small" id="neExpAdd">${ic("plus")} Add Experience</button>`)}`)}
        ${ed ? "" : step(3, `<h4>Valid ID *</h4><div id="neIds"></div><h4>Requirements</h4><div id="neReqs"></div>`)}
        <div class="nf-foot">${ed ? `<a class="btn" href="#employee/${x.id}">Cancel</a>` : `<a class="btn" href="#applications" id="neOut">Cancel</a><button type="button" class="btn" id="neBack" hidden>${ic("back")} Back</button>`}<span class="grow"></span>
          ${ed ? `<button type="submit" class="btn primary">${ic("check")} Save Changes</button>` : `<button type="button" class="btn primary" id="neNext">Next ${ic("next")}</button><button type="submit" class="btn primary" id="neDone" hidden>${ic("idcard")} Choose ID Card</button>`}</div></form>`);
    // work experience rows (as on the paper job application; 3.29: no education)
    const bindRemove = () => $$("#neExp button").forEach((b) => (b.onclick = () => b.closest("tr").remove()));
    bindRemove();
    // 3.99.541: the address in boxes, the date of birth on a roller, the ID from the list (changed parts only are saved)
    const nf = $("#neForm"), dirty = new Set(), back = typed || kept?.vals;
    if (back) E.formFill(nf, back);
    F.bindAddr(nf, "nePre", () => dirty.add("addr")); F.bindAddr(nf, "nePer", () => dirty.add("addr"));
    F.bindDob(nf, "neDob", () => dirty.add("dob")); F.bindIdField(nf, "neId", () => dirty.add("id"));
    $("#neSame").onchange = (ev) => { $("#nePerBox").hidden = ev.target.checked; dirty.add("addr"); };
    if (back) E.formWake(nf);
    if (typed) toast("Approved. Check the form and add the files again, then continue.");
    $("#neExpAdd").onclick = () => { $("#neExp").insertAdjacentHTML("beforeend", expRow()); bindRemove(); };
    const readExp = () => $$("#neExp tr", nf).map((tr) => ({ company: $(".x1", tr).value.trim(), position: $(".x2", tr).value.trim(), from: $(".x3", tr).value.trim(), to: $(".x4", tr).value.trim() })).filter((r) => r.company || r.position);
    const idFiles = ed ? [] : E.paperPicker($("#neIds"), { title: "Valid ID", list: kept?.ids }), reqFiles = ed ? [] : E.paperPicker($("#neReqs"), { title: "Requirement", types: DOC_TYPES, list: kept?.reqs });
    // ---- the steps of a new employee ----
    let at = 0, sent = false;
    const others = ed ? null : Promise.resolve(sb.from("employees").select("id, first_name, middle_name, last_name, employee_no, phone, email, id_number, date_of_birth, status")).then((r) => r, (error) => ({ error }));
    const mark = (id, bad) => { const f = $("#" + id, nf); (f.closest("label") || f.closest(".dob") || f).classList.toggle("bad", bad); };
    // the first box of a step that is still empty (all of them are marked), or ""
    const gap = (i) => {
      const empty = NE_MUST[i].filter(([id]) => { const v = $("#" + id, nf).value.trim(), no = !v || (id === "neSalary" && !(num(v) > 0)) || (id === "neEmail" && !linked && !/^\S+@\S+\.\S+$/.test(v)); mark(id, no); return no; });
      return empty[0] || "";
    };
    const tell = ([id, label]) => { toast(id === "neEmail" && $("#neEmail").value ? "Enter a valid email. The employee signs in with it." : `Enter the ${label}.`, true); const f = $("#" + id); f.type === "hidden" ? f.closest(".dob").scrollIntoView({ block: "center" }) : f.focus(); };
    nf.addEventListener("input", (e) => e.target.closest(".bad")?.classList.remove("bad"));
    nf.addEventListener("change", (e) => e.target.closest(".bad")?.classList.remove("bad"));
    const person = () => ({ first_name: $("#neFirst").value.trim(), last_name: $("#neLast").value.trim(), email: $("#neEmail").value.trim(), phone: $("#nePhone").value.trim(), date_of_birth: $("#neDob").value, id_number: $("#neIdNo").value.trim() });
    let checked = ""; // the person already asked about
    const pass = async (i) => {
      const g = gap(i); if (g) { tell(g); return false; }
      if (i === 2) { const { bad } = E.payRead(nf); if (bad) { toast(bad[1], true); mark(bad[0], true); $("#" + bad[0]).focus(); return false; } }
      if (i || checked === JSON.stringify(person())) return true;
      const ok = await samePerson(person(), others); if (ok) checked = JSON.stringify(person());
      return ok;
    };
    const show = (i) => {
      at = i;
      $$(".nf-s", nf).forEach((s) => (s.hidden = +s.dataset.s !== i));
      $$(".nf-bar li", nf).forEach((li, n) => { li.className = n < i ? "done" : n === i ? "now" : ""; $("button", li).toggleAttribute("aria-current", n === i); });
      if (i) $(".nf-kept", nf)?.remove();
      $("#neOut").hidden = i > 0; $("#neBack").hidden = !i; $("#neNext").hidden = i === 3; $("#neDone").hidden = i !== 3;
      window.scrollTo({ top: 0 });
    };
    const go = async (to) => { for (let i = at; i < to; i++) if (!(await pass(i))) return i !== at ? show(i) : null; show(to); };
    if (!ed) {
      E.payAccounts("00000000-0000-0000-0000-000000000000").then((p) => { if (p && $("#nePay", nf)) $("#nePay", nf).hidden = false; }); // SQL 368
      show(0);
      $("#neNext").onclick = () => go(at + 1); $("#neBack").onclick = () => show(at - 1);
      $$("[data-go]", nf).forEach((b) => (b.onclick = () => go(+b.dataset.go)));
      if ($("#neClear")) $("#neClear").onclick = () => { draft = null; sent = true; employeeForm(null); };
      const keep = () => { removeEventListener("hashchange", keep); if (sent) return; const vals = E.formRead(nf); draft = ["neFirst", "neLast", "nePhone", "neEmail"].some((k) => vals[k]) ? { who: S.profile?.id, vals, exp: readExp(), ids: idFiles, reqs: reqFiles } : null; };
      addEventListener("hashchange", keep);
    }
    $("#neForm").onsubmit = async (e) => {
      e.preventDefault();
      const v = (id) => $("#" + id).value.trim();
      if (ed) { // an older record may still miss something; the names and the login it must keep
        if (!v("neFirst") || !v("neLast")) return toast("Enter the first and last name.", true);
        if (!linked && !/^\S+@\S+\.\S+$/.test(v("neEmail"))) return tell(["neEmail", "email"]);
      } else {
        if (at < 3) return go(at + 1); // Enter in a box
        for (let i = 0; i < 3; i++) { if (!(await pass(i))) { show(i); return; } }
        if (!idFiles.length) return toast("Add the valid ID.", true);
      }
      const rec = {
        first_name: v("neFirst"), last_name: v("neLast"), position: v("nePos") || null, ...(linked ? {} : { email: v("neEmail") }),
        phone: v("nePhone") || null, date_hired: v("neHired") || null, monthly_salary: num(v("neSalary")),
        emergency_name: v("neEmName") || null, emergency_relation: v("neEmRel") || null, emergency_phone: v("neEmPhone") || null, emergency_address: v("neEmAddr") || null,
        duty_hours: v("neHrs") || null, father_name: v("neFather") || null, mother_name: v("neMother") || null, spouse_name: v("neSpouse") || null,
        birth_place: v("neBirth") || null, gender: v("neGender") || null, religion: v("neRel") || null, blood_group: v("neBlood") || null,
        experience: readExp()
      };
      const mid = v("neMid").toUpperCase(); // 3.99.641: the middle name (SQL 233)
      if (mid !== String((ed ? x.middle_name : "") || "").toUpperCase()) rec.middle_name = mid || null;
      if (!ed || dirty.has("addr")) {
        const pre = F.readAddr(nf, "nePre"), per = $("#neSame").checked ? pre : F.readAddr(nf, "nePer");
        Object.assign(rec, { address: pre.line || null, permanent_address: per.line || null, address_parts: pre.line || per.line ? { present: pre.parts, permanent: per.parts } : null });
      }
      if (!ed || dirty.has("dob")) rec.date_of_birth = $("#neDob").value || null;
      if (!ed || dirty.has("id")) Object.assign(rec, F.readIdField(nf, "neId"));
      // 3.93: the assigned location (sent only when it is written or changed: a server without 092 saves the rest)
      const work = v("neWork");
      if (work !== String((ed ? x.work_location : "") || "")) rec.work_location = work || null;
      // 3.96: the SSS No and the monthly SSS contribution (sent only when written or changed: a server without 094 saves the rest)
      const sss = v("neSss"), sssAmt = num($("#neSssAmt").value);
      if (sss !== String((ed ? x.sss_no : "") || "")) rec.sss_no = sss || null;
      if (sssAmt !== num(ed ? x.sss_amount : 0)) rec.sss_amount = sssAmt;
      E.setBusy(e.target, true, "Saving");
      // 3.99.638: an ACTIVE EOID card is never edited: a change of the details printed on the card needs the Director's
      // password or passkey; then the details are saved, a NEW EOID card is made and the old EOID is cancelled
      let cardNew = null, cardPick = null;
      if (ed) {
        const CARD_F = ["first_name", "last_name", "position", "phone", "blood_group", "date_hired", "emergency_name", "emergency_phone", "emergency_address"];
        const moved = CARD_F.filter((k) => k in rec && String(rec[k] ?? "") !== String(x[k] ?? ""));
        if (moved.length) {
          const { data: act } = await sb.from("employee_cards").select("*").eq("employee_id", x.id).eq("status", "active").limit(1).then((r) => r, () => ({ data: [] }));
          const cur = (act || [])[0];
          if (cur && (cur.stage === "generated" || !cur.stage && !cur.activated_at && cur.card_type)) { /* not printed yet: the proof is made again from the new details */ }
          else if (cur) {
            const go = await E.confirmBox(`<b>${esc(cur.card_no)}</b> is active. Its details cannot be edited.<br><br>Changed: <b>${esc(moved.map((k) => E.fieldLabel?.("employees", k) || k.replace(/_/g, " ")).join(", "))}</b><br><br>After you authorize, the details are saved, <b>${esc(cur.card_no)}</b> is cancelled and an application for a <b>new EOID card</b> opens. You choose its type and months next.`, { title: "Change EOID Details", ok: "Authorize" });
            if (!go || !(await E.directorAuth?.("Change EOID Details"))) { E.setBusy(e.target, false); return; }
            // 3.99.806 (SQL 337): the type and months of the new card (and its bill), before anything is saved
            cardPick = await E.cardChoice({ ...x, ...rec }, { title: "New ID Card", go: "Make the Bill", lastType: cur.card_type || "" });
            if (!cardPick) { E.setBusy(e.target, false); return; }
            cardNew = cur;
          }
        }
      }
      if (ed) {
        const { error } = await sb.rpc("director_edit_employee", { p_id: x.id, p_changes: rec });
        if (error && /middle_name/.test(error.message || "")) { E.setBusy(e.target, false); return toast("Server update 233 is missing.", true); }
        if (error) { E.setBusy(e.target, false); return fail(error, /work_location/.test(error.message || "") ? "Server update 092 is missing" : /director_edit_employee/.test(error.message || "") ? "Server update 037 is missing" : "Could not save the changes"); }
        if (cardNew) {
          // 3.99.658 (SQL 237): the card in use is cancelled first
          const { error: xe } = await sb.rpc("end_employee_card", { p_card: cardNew.id, p_how: "cancelled", p_note: "DETAILS CHANGED" });
          if (xe && !/not in use/i.test(xe.message || "")) { E.setBusy(e.target, false); toast(`Details saved. Card ${cardNew.card_no} could not be cancelled: ${xe.message || "error"}. Cancel it in the ID Card tab.`, true); location.hash = "employee/" + x.id; return; }
          const { data: app, error: ce } = await sb.rpc("application_start", { p_employee: x.id, p_type: cardPick.type, p_months: cardPick.months });
          if (ce) { E.setBusy(e.target, false); toast(`Details saved. The application could not be started: ${E.whyText(ce)}. Start it in the ID Card tab.`, true); location.hash = "employee/" + x.id; return; }
          toast(`Saved. Card ${cardNew.card_no} cancelled, the new application is open.`); location.hash = "application/" + app; return;
        }
        toast(`${x.employee_no} saved.`); location.hash = "employee/" + x.id; return;
      }
      if (!(await E.blacklistOk("employee", rec, e.target))) return E.setBusy(e.target, false); // 3.99.759 (SQL 318)
      // 3.99.848 (SQL 344): the card and its bill are chosen with the application, before anything is saved
      const pick = await E.cardChoice(rec, { title: "ID Card", go: "Submit", first: true });
      if (!pick) return E.setBusy(e.target, false);
      const id = E.uuid();
      let { data, error } = await sb.from("employees").insert({ id, ...rec, ...readAccess(), approval_status: "pending" /* 3.25: EMON HASAN approves it next; then the ID card is generated (3.99.390) */ }).select().single();
      if (error && /middle_name/.test(error.message || "")) { delete rec.middle_name; ({ data, error } = await sb.from("employees").insert({ id, ...rec, ...readAccess(), approval_status: "pending" }).select().single()); }
      if (error && /work_location|sss_|id_type|address_parts/.test(error.message || "")) { delete rec.work_location; delete rec.sss_no; delete rec.sss_amount; delete rec.id_type; delete rec.address_parts; ({ data, error } = await sb.from("employees").insert({ id, ...rec, ...readAccess(), approval_status: "pending" }).select().single()); } // the server has not 092 yet
      if (error) { E.setBusy(e.target, false); return fail(error, /approval_status/.test(error.message || "") ? "Server update 035 is missing" : "Could not save the employee"); }
      sent = true; draft = null;
      const pays = E.payRead(nf).list || [], payErr = pays.length ? await E.paySave(id, pays) : null;
      const f = (await E.savePapers(data, "valid_id", idFiles)) + (await E.savePapers(data, "requirement", reqFiles));
      const { data: app, error: ae } = await sb.rpc("application_start", { p_employee: id, p_type: pick.type, p_months: pick.months });
      if (ae) { fail(ae, ae.code === "PGRST202" ? "Server update 344 is missing" : "The employee is saved, but the bill could not be made"); location.hash = "employee/" + id; return; }
      toast(payErr ? "Application submitted. The GCash or bank account was not saved: add it on this page." : f ? `Application submitted. ${E.many(f, "file")} failed to upload.` : "Application submitted. Next: receive the payment.", f > 0 || !!payErr);
      location.hash = "application/" + app;
    };
  }
  V.newemployee = async (back) => {
    if (!isAdmin()) { location.hash = "employees"; return; }
    const here = E.stillHere(), old = await E.approvedForm(back); // 3.99.759: approved after the blacklist check: the form opens filled in
    if (here()) employeeForm(null, old);
  };
  V.editemployee = async (id) => {
    if (!isAdmin()) { location.hash = "employee/" + id; return; }
    E.shell("editemployee", "Edit Employee", busy());
    const here = E.stillHere();
    const { data: em } = await sb.from("employees").select("*").eq("id", id).maybeSingle();
    if (!here()) return; // 3.35: not drawn over the page the person went to
    if (!em) { $("#main").innerHTML = `<div class="empty">Employee not found. <a href="#employees">Back</a></div>`; return; }
    employeeForm(em);
  };

  // 3.99.234: the Director sets where an employee works: an office, a shop, or NO WORK PLACE (the portal is closed for them).
  // SQL 270: it is posted at once: a notification and a letter in Messages; nothing to accept. A day off is one tap away.
  async function placeDialog(em, done) {
    // 3.99.619: a company does not hire employees: only the offices and the shops
    const { data: shops } = await sb.from("outlets").select("id, code, name, status").neq("status", "closed").order("code").then((r) => r, () => ({ data: [] }));
    const opt = (k, v, t, sub) => `<label class="asg-row"><input type="radio" name="wpTo" value="${k}:${v}"><span><b>${esc(t)}</b><small>${esc(sub)}</small></span></label>`;
    const m = E.modal(`Workplace · ${fullName(em)}`, `<div class="asg-list">${(shops || []).map((o) => opt("outlet", o.id, o.code, o.name && o.name !== o.code ? o.name : "Store")).join("")}${opt("manila", "", "MANILA OFFICE", "Regional office")}${opt("office", "", "EO OFFICE", "Operational office")}${opt("none", "", "NO WORKPLACE", "EMON OVERRUNS ONE is closed for this employee")}</div>`,
      `<button type="button" class="btn" data-off>${ic("clock")} Day Off</button><span class="grow"></span><button type="button" class="btn" data-x>Cancel</button><button type="button" class="btn primary" data-ok>${ic("check")} Assign</button>`);
    $("[data-x]", m.el).onclick = m.close;
    $("[data-off]", m.el).onclick = () => { m.close(); dayOffDialog(em, done); };
    $("[data-ok]", m.el).onclick = async (e) => {
      const v = $("input[name=wpTo]:checked", m.el)?.value; if (!v) return toast("Choose the workplace.", true);
      const [k, to] = v.split(":");
      E.setBusy(e.currentTarget, true);
      const { data, error } = await sb.rpc("employee_place_set", { p_employee: em.id, p_kind: k, p_to: to || null });
      if (error) { E.setBusy($("[data-ok]", m.el), false); return fail(error, /Unknown place|employee_place_set|PGRST202|schema cache/.test(error.message || "") ? "Server update 270 is missing" : "Could not save"); }
      E.refreshNotifications();
      m.close(); toast(k === "none" ? `${fullName(em)} has no workplace now. EMON OVERRUNS ONE is closed for them.` : `${fullName(em)} assigned to ${E.officeText(String(data || "").split(" · ")[0])}. The letter is in Messages.`); done?.();
    };
  }
  // SQL 270, SQL 359: DAY OFF from - until: on these days the login has only Messages, and DAY OFF UNTIL stands in place of
  // the job title; another employee can take the store for the same days. The coming days off are listed, with Remove.
  async function dayOffDialog(em, done) {
    const name = fullName(em);
    const [days, base, emps] = await Promise.all([sb.rpc("staff_days_list", { p_employee: em.id }), sb.from("outlet_staff").select("outlet_id, outlets(code)").eq("employee_id", em.id).limit(1),
      sb.from("employees").select("id, first_name, middle_name, last_name, employee_no, position, status").order("first_name")]);
    if (days.error) return fail(days.error, "Server update 270 is missing");
    const shop = base.data?.[0]?.outlets?.code || "";
    const others = (emps.data || []).filter((x) => x.id !== em.id && !["closed", "suspended", "rejected", "terminated", "inactive"].includes(x.status));
    const today = E.isoToday(), plus = (d, n) => new Date(Date.parse(d + "T00:00:00Z") + n * 864e5).toISOString().slice(0, 10), next = plus(today, 1);
    // the days that follow each other, with the same replacement, are one line
    const rows = [];
    for (const r of days.data || []) {
      const l = rows.find((x) => x.employee_id === r.employee_id && x.cover_id === r.cover_id && x.outlet_code === r.outlet_code && plus(x.until, 1) === r.day);
      if (l) { l.until = r.day; l.ids.push(r.id); } else rows.push({ ...r, until: r.day, ids: [r.id] });
    }
    const span = (a, b) => (a === b ? E.offDay(a) : `${E.offDay(a)} – ${E.offDay(b)}`);
    const m = E.modal(`Day Off · ${name}`, `<div class="fields wide">
        <label for="doDay">From</label><input type="date" id="doDay" min="${today}" max="${plus(today, 90)}" value="${next}">
        <label for="doEnd">Until (Last Day)</label><input type="date" id="doEnd" min="${next}" max="${plus(today, 90)}" value="${next}">
        ${shop ? `<label for="doWho">Who works at ${esc(shop)}</label><select id="doWho"><option value="">No replacement</option>${others.map((x) => `<option value="${esc(x.id)}">${esc(fullName(x))}${x.position ? ` · ${esc(x.position)}` : ""}</option>`).join("")}</select>` : ""}
        <label for="doNote">Note</label><input type="text" id="doNote" maxlength="200" placeholder="Optional"></div>
      <p class="do-say"><b id="doSay"></b></p>
      <p class="muted">Only Messages stay open for ${esc(name)}. Menus and work notifications come back after the last day.${shop ? ` The replacement gets a letter and opens ${esc(shop)} on these days only.` : ""}</p>
      ${rows.length ? `<h4 class="do-h">Coming days</h4><div class="do-list">${rows.map((r) => `<div class="do-row"><span><b>${span(r.day, r.until)}</b><small>${r.employee_id === em.id ? `Day off${r.cover_name ? ` · ${esc(r.cover_name)} works at ${esc(r.outlet_code || "")}` : r.outlet_code ? " · no replacement" : ""}` : `Works at ${esc(r.outlet_code || "")} for ${esc(r.employee_name)}`}</small></span><button type="button" class="btn small ico danger-ico" data-rm="${esc(r.ids.join())}" title="Remove" aria-label="Remove">${ic("x")}</button></div>`).join("")}</div>` : ""}`,
      `<button type="button" class="btn" data-x>Close</button><button type="button" class="btn primary" data-ok>${ic("check")} Save Day Off</button>`);
    $("[data-x]", m.el).onclick = m.close;
    const need359 = (er, t) => (/staff_off_(range|remove)|PGRST202|schema cache/.test(er.message || "") ? "Server update 359 is missing" : t);
    const from = $("#doDay", m.el), last = $("#doEnd", m.el);
    const say = () => { const n = Math.round((Date.parse(last.value) - Date.parse(from.value)) / 864e5) + 1; $("#doSay", m.el).textContent = n > 0 ? `DAY OFF UNTIL ${E.offDay(last.value)} · ${n} DAY${n === 1 ? "" : "S"}` : ""; };
    from.onchange = () => { last.min = from.value || today; if (from.value && last.value < from.value) last.value = from.value; say(); };
    last.onchange = say; say();
    $$("[data-rm]", m.el).forEach((b) => (b.onclick = async () => {
      b.disabled = true;
      const { error } = await sb.rpc("staff_off_remove", { p_ids: b.dataset.rm.split(",") });
      if (error) { b.disabled = false; return fail(error, need359(error, "Could not remove the day off")); }
      await E.loadDaysOff(true); m.close(); toast("Day off removed. The employees are notified."); done?.();
    }));
    $("[data-ok]", m.el).onclick = async (e) => {
      const day = $("#doDay", m.el).value, end = $("#doEnd", m.el).value, who = $("#doWho", m.el)?.value || null, btn = e.currentTarget;
      if (!day || !end) return toast("Choose the days.", true);
      if (end < day) return toast("The last day is before the first day.", true);
      E.setBusy(btn, true);
      const { error } = await sb.rpc("staff_off_range", { p_employee: em.id, p_from: day, p_until: end, p_cover: who, p_note: $("#doNote", m.el).value.trim() || null });
      if (error) { E.setBusy(btn, false); return fail(error, need359(error, "Could not save the day off")); }
      E.refreshNotifications(); await E.loadDaysOff(true);
      m.close(); toast(`${name}: day off ${span(day, end)}.${who ? " The replacement has the letter in Messages." : ""}`); done?.();
    };
  }
  Object.assign(E, { placeDialog, dayOffDialog });
  V.employee = async (id, part) => { // part: the tab it opens on (#employee/<id>/login)
    E.shell("employee", "Employee", busy());
    const main = !!S.mainDirector; // 3.99.635: the Private tab (agreement, GPS, log, documents, private details): EMON HASAN only
    const here = E.stillHere();
    // 3.35: asked two times at most (what needs only the id together, then what needs the employee), and the page is
    // drawn only when everything is in and the page is still open
    const [{ data: em }, att, ps, bal, pays, wdOpen, holds, marks, fixes] = await Promise.all([
      sb.from("employees").select("*").eq("id", id).maybeSingle(),
      E.attachmentsOf("employee", id),
      sb.from("payslips").select("*").eq("employee_id", id).order("pay_date", { ascending: false }),
      readPay(sb.from("payslip_balances").select("*").eq("employee_id", id)),
      readPay(sb.from("salary_payments").select("*").eq("employee_id", id).order("pay_date", { ascending: false }).order("created_at", { ascending: false })),
      readPay(sb.from("salary_withdrawals").select("*").eq("employee_id", id).in("status", ["ready", "hold"]).order("created_at")), readPay(sb.from("salary_holds").select("*").eq("employee_id", id)), readPay(sb.from("salary_marks").select("*").eq("employee_id", id)), readPay(sb.from("salary_fixes").select("*").eq("employee_id", id)),
      E.loadDaysOff(), loadAcc(id)
    ]);
    if (!here()) return;
    if (!em) { $("#main").innerHTML = `<div class="empty">Employee not found. <a href="#employees">Back</a></div>`; return; }
    const photoUrl = em.photo_path ? E.signedUrl(em.photo_path) : Promise.resolve(""); // 3.99.887: the page does not wait for the link of the photo
    const photo = await Promise.race([photoUrl, new Promise((r) => setTimeout(r, 0, ""))]);
    if (!here()) return; // another page was opened while this one loaded
    const slips = withBalance(ps.data || [], bal);
    const verified = em.status === "active" && (!!em.job_application_id || att.some((a) => ["signature", "signed_form", "application"].includes(a.kind)) || !!em.approved_at);
    const canPay = E.canWrite("employees") && em.status !== "terminated";
    const st = salaryTotals(slips, pays.rows), acct = salaryAccount(slips, pays.rows);
    const empApproved = em.approval_status === "approved" && !!em.approved_by_name;
    $(".band h1").textContent = `Employee › ${fullName(em)}`;
    // 3.99.922 (EMON HASAN): EVERYTHING OF ONE EMPLOYEE ON ONE PAGE: the head, then four tiles that say how each part stands and
    // open it: Salary (the account), Profile (every detail, work place, signature, papers), EOID (the ID card and its NFC), Login
    const admin = isAdmin(), gone = em.status === "terminated", self = em.profile_id === S.profile.id;
    const more = [
      admin ? `<button type="button" class="ep-mi" id="emPrint">${ic("print")} Application Form</button>` : "",
      admin && gone ? `<button type="button" class="ep-mi" id="emRehire">${ic("rotate")} Re-hire</button>` : "",
      tools("employees", em, `${em.employee_no} ${fullName(em)}`, { noFix: true, reload: () => V.employee(id), afterDelete: () => (location.hash = "employees") }),
      E.canWrite("employees") && !gone && !self && em.approval_status !== "pending" && !/^BLOCKED/.test(em.frozen_note || "") ? `<button type="button" class="ep-mi bad" id="emBlock">${ic("lock")} Block</button>` : "",
      admin && !gone && !self ? `<button type="button" class="ep-mi bad" id="emTerm">${ic("x")} Terminate</button>` : ""].filter(Boolean).join("");
    const lacks = [...missingOf(em), ...(em.photo_path ? [] : ["Photo"]), ...(att.some((f) => ["valid_id", "requirement"].includes(f.kind)) ? [] : ["Valid ID"])];
    const TABS = [["pay", "wallet", "Account", `PHP ${clean(st.unpaid)}`, stopsOf(em, holds.rows[0]).length ? "On hold" : "Balance", stopsOf(em, holds.rows[0]).length ? "bad" : ""],
      ["over", "user", "Profile", lacks.length ? `${lacks.length} missing` : "Complete", "All details", lacks.length ? "due" : "ok"],
      ...(admin ? [["card", "idcard", "EOID", "", ""], ["login", "key", "Login", "", ""]] : [])];
    const sec = (icon, title, rows) => { const r = rows.filter(([, v]) => v != null && String(v).trim() !== ""); return r.length ? `<section class="emx-sec"><h5>${ic(icon)} ${title}</h5>${E.kvTable(r)}</section>` : ""; };
    const langSel = `<select id="emLang" aria-label="Message language"><option value="en" ${em.msg_lang !== "bn" ? "selected" : ""}>ENGLISH</option><option value="bn" ${em.msg_lang === "bn" ? "selected" : ""}>BANGLA · বাংলা</option></select>`;
    $("#main").innerHTML = `
      ${gone ? `<div class="banner closed">TERMINATED · ${mdy(em.termination_date)}${em.termination_reason ? ` · ${esc(em.termination_reason)}` : ""} · Login stopped</div>` : ""}
      ${em.status === "suspended" ? `<div class="banner warn">SUSPENDED · Login stopped until the employee is active again</div>` : ""}
      ${em.approval_status === "pending" ? `<div class="banner warn">WAITING FOR APPROVAL · ${admin ? "Approved with step 2 of the application." : "EMON HASAN approves it."}</div>` : ""}
      ${em.status === "waiting" && em.approval_status !== "pending" ? `<div class="banner warn">NO LOGIN YET · made at the first sign in with the ID card</div>` : ""}
      <section class="ep-hero st-${esc(em.status)}">
        <div class="ep-top">
          <div class="ep-photo">${photoBox(photo, (em.first_name?.[0] || "") + (em.last_name?.[0] || ""))}${admin ? `<button type="button" class="ep-cam" id="emPhoto" title="Change photo" aria-label="Change photo">${ic("camera")}</button>` : ""}</div>
          <div class="ep-who"><h2>${esc(fullName(em))}${verifiedBadge(verified)}</h2>
            <div class="ep-title">${E.offBadge(em.id) || E.titleHtml(em.role, em.position)}${em.status === "active" && E.offText(em.id) ? "" : em.status === "waiting" ? `<span class="pill pending">WAITING SIGN-UP</span>` : pill(em.status)}</div>
            ${em.employee_no ? `<div class="ep-no">${esc(E.eoidNo(em.employee_no))}</div>` : ""}
            <div class="ep-place" id="emPlace"></div></div>
          <div class="ep-links">
            ${em.phone ? `<a class="ep-link" href="tel:${esc(String(em.phone).replace(/[^\d+]/g, ""))}">${ic("call")}<span>Call</span></a>` : ""}
            ${em.email ? `<a class="ep-link" href="mailto:${esc(em.email)}">${ic("mail")}<span>Email</span></a>` : ""}
            ${em.profile_id && !self && !gone ? `<button type="button" class="ep-link" id="emChat">${ic("chat")}<span>Message</span></button>` : ""}
            ${more ? `<details class="ep-more" id="emMore"><summary class="ep-link">${ic("gear")}<span>Manage</span></summary><div class="ep-pop">${more}</div></details>` : ""}</div>
        </div></section>
      ${admin ? `<div id="emApp" class="ep-app"></div>` : ""}
      <div class="er-tabs" id="emTabs">${TABS.map(([k, icon, t, b, sub, tone], i) => `<button type="button" class="${tone || ""}${i ? "" : " on"}" data-t="${k}">${ic(icon)}<small>${t}</small><b>${b || `<span class="spin sm"></span>`}</b><em>${sub}</em></button>`).join("")}</div>
      <div class="tabpanes ep-panes" id="emPanes">
        <div data-p="pay">
          ${bal.missing && admin ? `<div class="banner warn">Accounts are not ready: server update 063 is missing.</div>` : ""}
          ${salaryBox(em, slips, pays.rows, { stmt: true, open: wdOpen.rows, hold: holds.rows[0], eoid: admin, marks: marks.rows, fixes: fixes.rows, verify: admin && !marks.missing, buttons: `${(blackOf(em) ? admin : canPay && !em.frozen_at && em.status !== "suspended") && !holds.rows[0] && st.unpaid > 0 ? `<button type="button" class="btn primary" id="emPaySal">${ic("wallet")} Withdraw</button>` : ""}${canPay && !blackOf(em) ? `<button type="button" class="btn${st.unpaid > 0 || holds.rows[0] ? "" : " primary"}" id="emIssue">${ic("plus")} Issue Salary</button>` : ""}` })}</div>
        <div data-p="over" hidden>
          <div class="er-full ${lacks.length ? "due" : "ok"}">${ic(lacks.length ? "clock" : "check")}<span><b>${lacks.length ? `${lacks.length} missing` : "Profile Complete"}</b><small>${lacks.length ? esc(lacks.join(" · ")) : "Every needed detail is here."}</small></span>${admin ? `<a class="btn primary" href="#editemployee/${em.id}">${ic("edit")} Edit Profile</a>` : ""}</div>
          <div class="emx">${sec("t_id_card", "Work and Contact", [["Account No", saNo(em)], ["Position", E.offText(em.id) ? "" : em.position], ["Date Hired", mdy(em.date_hired)], ["Duty Hours", em.duty_hours], ["Assigned Location", E.officeText(em.work_location)], ["Phone", em.phone], ["Email", em.email], ["Terminated", em.termination_date ? `${mdy(em.termination_date)} — ${em.termination_reason || ""}` : ""]])}
            ${sec("t_history", "Record", [["Approved By", em.approved_by_name ? `${em.approved_by_name} · ${E.dateTime(em.approved_at)}` : em.approval_status === "pending" ? "WAITING FOR APPROVAL" : ""], ["Created By", em.created_by_name], ["Work Experience", (em.experience || []).map((r) => [r.company, r.position, [r.from, r.to].filter(Boolean).join("–")].filter(Boolean).join(" · ")).join(" | ")]])}</div>
          ${main ? E.vaultBox("Personal Information", `<div class="emx er-priv">${sec("user", "Personal", [["Date of Birth", mdy(em.date_of_birth)], ["Birth Place", em.birth_place], ["Gender", (em.gender || "").toUpperCase()], ["Blood Group", em.blood_group], ["Religion", em.religion], ["ID Type", em.id_type], ["ID No", em.id_number], ["SSS No", em.sss_no], ["SSS Contribution / Month", num(em.sss_amount) ? "PHP " + peso(em.sss_amount) : ""]])}
            ${sec("home", "Address and Family", [["Present Address", em.address], ["Permanent Address", em.permanent_address], ["Father's Name", em.father_name], ["Mother's Name", em.mother_name], ["Wife's / Husband's Name", em.spouse_name], ["Emergency Contact", [em.emergency_name, em.emergency_relation].filter(Boolean).join(" · ")], ["Emergency Contact No", em.emergency_phone], ["Emergency Address", em.emergency_address]])}</div>`) : ""}
          ${admin ? `<section class="wp-card py" id="emPay" hidden></section>` : ""}
          <div class="er-two"><section class="wp-card" id="emWork"><div class="wp-head"><h3>${ic("building")} Workplace</h3>${admin && !gone ? `<button type="button" class="btn small" id="emTransfer">${ic("pin")} Transfer</button>` : ""}</div>
            <div class="wp-now" id="emWorkNow">${busy()}</div><div class="wp-hist" id="emWorkHist"></div></section>
          ${admin ? `<section class="wp-card" id="emSigBox"><div class="wp-head"><h3>${ic("edit")} Signature</h3><div class="btnrow">${self ? `<a class="btn small" href="#profile">${ic("edit")} Change in My Profile</a>` : `<button type="button" class="btn small ok" id="emSigOk" hidden>${ic("check")} Approve</button><button type="button" class="btn small" id="emSig">${ic("edit")} Add Signature</button>`}</div></div>
            <div class="sig-show" id="emSigPic"><span class="spin sm"></span></div></section>` : ""}</div>
          ${main ? `<section class="wp-card er-docs"><div class="wp-head"><h3>${ic("doc")} IDs &amp; Documents</h3></div>
            ${E.filesHtml(att.map((f) => { const t = DOC_TYPES.find((x) => String(f.file_name || "").startsWith(x + " - ")); return t ? { ...f, kind: t.toUpperCase() } : f; }), "No ID or document uploaded yet.")}
            ${admin ? `<div class="fields wide emp-doc-add"><label for="emDocType">Type of Document</label><select id="emDocType">${DOC_TYPES.map((t) => `<option>${esc(t)}</option>`).join("")}</select>
              ${E.fileField("emDoc", "Add ID / Document", 'multiple accept="image/*,application/pdf" data-save-now')}</div>
            <div class="docgrid">${E.docCard({ key: "emp", title: `Employee Details ${em.employee_no}`, sub: "System generated · no signature needed · only EMON HASAN can open it", ownerType: "employee", ownerId: em.id, att, print: () => printProfile(), canUpload: false,
              approved: empApproved ? { name: em.approved_by_name, at: em.approved_at } : null })}</div>` : ""}
            <div id="emAgreeBox"></div>
            <div class="btnrow er-log"><button type="button" class="btn small" id="emLog">${ic("download")} Download Log</button>${E.logBtn("emLogPrint")}</div></section>` : ""}
          ${admin ? `<div class="ep-lang"><span>${ic("chat")} <b>Message language</b></span>${langSel}</div>` : ""}
        </div>
        ${admin ? `<div data-p="card" hidden id="emCard"></div>
        <div data-p="login" hidden id="emLogin"></div>` : ""}
      </div>`;
    if ($("#emChat")) $("#emChat").onclick = () => E.openChat?.(em.profile_id);
    // 3.99.847: the short number of the office phone (free, Linphone)
    if (!gone) E.officeCall?.(em.profile_id, "ep-link", (p) => `<span>${esc(p.number)}</span>`).then((h) => { const box = $(".ep-links"); if (h && here() && box && !$('[href^="sip:"]', box)) box.insertAdjacentHTML("afterbegin", h); });
    // the Manage menu closes when something in it is pressed, or a press lands outside it
    if ($("#emBlock")) $("#emBlock").onclick = () => E.blockWindow({ src: "employee", id: em.id, name: fullName(em), after: () => V.employee(id) });
    E.blockRecords(em.id, $(".ep-hero"), () => V.employee(id)); // 3.99.862: the blocklist record (SQL 352)
    if (gone || em.frozen_at) E.blacklistTries(em.id, $(".ep-hero")); // 3.99.759: the tries to come back (SQL 318)
    const menu = $("#emMore");
    if (menu) {
      const shut = (e) => { if (!menu.isConnected) return document.removeEventListener("click", shut); if (!menu.contains(e.target) || e.target.closest(".ep-mi, .rtools")) menu.open = false; };
      document.addEventListener("click", shut);
    }
    // every agreement the employee signed
    if (main) E.agreementsBox($("#emAgreeBox"), em);
    const emLog = () => [`${em.employee_no || ""} ${fullName(em)}`, [
      { at: em.created_at, what: "EMPLOYEE ADDED", by: em.created_by_name }, { at: em.date_hired, what: "DATE HIRED", eoid: em.employee_no },
      { at: em.approved_at, what: "EMPLOYEE APPROVED", eoid: em.employee_no, by: em.approved_by_name },
      ...slips.map((r) => ({ at: r.created_at || r.pay_date, what: `PAYSLIP${r.payslip_no ? " " + r.payslip_no : ""} · PHP ${peso(r.net_pay ?? r.amount ?? 0)}`, by: r.created_by_name })),
      ...(pays.rows || []).map((r) => ({ at: r.created_at || r.pay_date, what: `SALARY PAID · PHP ${peso(r.amount)}`, by: r.created_by_name })),
      ...(em.termination_date ? [{ at: em.termination_date, what: "TERMINATED", note: em.termination_reason }] : [])]]; // 3.99.269
    if ($("#emLog")) $("#emLog").onclick = () => E.downloadLog(...emLog());
    if ($("#emLogPrint")) $("#emLogPrint").onclick = () => E.printEntries("employee")(...emLog());
    const profileHero = $("#emPlace").closest(".ep-hero");
    sb.rpc("employee_place", { p_employee: em.id }).then(({ data: pl }) => {
      if (!profileHero.isConnected) return;
      const b = $("#emPlace"); if (b && pl) b.innerHTML = E.placeBadge(pl);
      E.profileBadgeMotion(profileHero, em, pl);
      const n = $("#emWorkNow"); if (!n) return;
      n.innerHTML = pl ? `${E.placeBadge(pl, "lg")}<div class="wp-meta">${E.offText(em.id) ? E.offBadge(em.id) : `<span>Position <b>${esc(String(em.position || "—").toUpperCase())}</b></span>`}${pl.address ? `<span>Address <b>${esc(String(pl.address).toUpperCase())}</b></span>` : ""}${pl.kind === "outlet" && pl.id ? `<a class="btn small" href="#outlet/${esc(pl.id)}">${ic("building")} Open Store</a>` : ""}</div>` : `<div class="muted">Not set yet.</div>`;
    }, () => { const n = $("#emWorkNow"); if (n) n.innerHTML = `<div class="muted">Not set yet.</div>`; });
    sb.from("employee_transfers").select("*").eq("employee_id", em.id).order("moved_at", { ascending: false }).limit(50).then(({ data, error }) => { // 3.99.294: TRANSFER HISTORY (SQL 150)
      const h = $("#emWorkHist"); if (!h || error || !data?.length) return;
      data = data.filter((t) => t.to_place); if (!data.length) return; // 3.99.449: a row without a place is not shown (no "undefined")
      const more = data.length - 3; // 3.99.460: the last 3 moves; the rest behind Show all
      h.innerHTML = `<h4>Transfer History</h4><ol class="wp-tl">${data.map((t, i) => `<li class="${i ? "" : "now"}${i > 2 ? " wp-old" : ""}"${i > 2 ? " hidden" : ""}><b>${esc(String(t.to_place || "").split(" · ")[0].toUpperCase())}</b>${t.from_place ? `<small>from ${esc(String(t.from_place).split(" · ")[0].toUpperCase())}</small>` : ""}<small>${t.moved_at ? esc(mdy(t.moved_at)) : ""}${t.moved_by_name ? ` · by ${esc(String(t.moved_by_name).toUpperCase())}` : ""}</small>${i ? "" : `<span class="pill ok">NOW</span>`}</li>`).join("")}</ol>${more > 0 ? `<button type="button" class="linkbtn" id="wpAll">Show all (${data.length})</button>` : ""}`;
      if ($("#wpAll")) $("#wpAll").onclick = (ev) => { h.querySelectorAll(".wp-old").forEach((x) => (x.hidden = false)); ev.currentTarget.remove(); };
    }, () => {});
    if ($("#emTransfer")) $("#emTransfer").onclick = () => placeDialog(em, () => V.employee(id));
    $$("#emTabs button").forEach((t) => (t.onclick = () => { $$("#emTabs button").forEach((x) => x.classList.toggle("on", x === t)); $$("#emPanes > div").forEach((p) => (p.hidden = p.dataset.p !== t.dataset.t)); }));
    // the tiles of the EOID and the login, when they are in
    const tile = (k, b, sub, tone = "") => { const t = $(`#emTabs [data-t="${k}"]`); if (!t || !here()) return; $("b", t).textContent = b; $("em", t).textContent = sub.replace(/\b([A-Z]{3})[A-Z]+(?=\s\d)/g, "$1"); if (tone) t.classList.add(tone); };
    if (admin) Promise.resolve(sb.from("employee_cards").select("status, stage, activated_at, valid_until").eq("employee_id", id).in("status", ["active", "blocked"]).order("issued_at", { ascending: false }).limit(1)).then(({ data }) => {
      const c = data?.[0], until = c?.valid_until ? mdy(c.valid_until) : "", over = until && c.valid_until < isoToday();
      if (em.frozen_at) return tile("card", blackOf(em) ? "Blocked" : "Frozen", until && `Until ${until}`, "bad");
      tile("card", !c ? "No card" : c.status === "blocked" ? "On hold" : over ? "Expired" : c.activated_at || !c.stage ? "Active" : "Not active yet", until ? `${over ? "Since" : "Until"} ${until}` : "ID card and NFC", !c || over || c.status === "blocked" ? "bad" : c.activated_at || !c.stage ? "ok" : "due");
    }, () => tile("card", "Open", "ID card and NFC"));
    if (admin) {
      const box = $("#emLogin"), fill = () => E.loginOf(em, box, () => V.employee(id));
      // the login has the same lock as Settings: it is read only when the tab is opened and the password was given
      $('#emTabs [data-t="login"]').addEventListener("click", async () => { if (box.firstChild) return; box.innerHTML = busy(); if (await E.vaultGate()) return here() && fill(); box.innerHTML = ""; if (here()) $("#emTabs button").click(); });
      if (!em.profile_id) tile("login", "No login yet", "Made at the first sign in", "due");
      else Promise.resolve(sb.from("profiles").select("status, last_seen_at").eq("id", em.profile_id).maybeSingle()).then(({ data: p }) => { const on = p?.status === "active" && em.status === "active" && !em.frozen_at; tile("login", on ? "Active" : "Stopped", p?.last_seen_at ? `Seen ${E.agoText(p.last_seen_at)}` : "Never used", on ? "ok" : "bad"); }, () => tile("login", "Open", "Access and devices"));
    }
    E.keepTab("#emTabs", "employee:" + id, Math.max(0, TABS.findIndex(([k]) => k === part)));
    if (isAdmin() && E.idCardTab) E.idCardTab(em, $("#emCard"), () => V.employee(id)); // 3.21: the ID card (Director only)
    bindSalary($("#emPanes"));
    E.bindFiles($("#main"));
    E.bindDocCards($("#main"), () => V.employee(id));
    bindTools($("#main"));
    if ($("#emIssue")) $("#emIssue").onclick = () => issueDialog(em, (p) => (location.hash = "payslip/" + p.id));
    if ($("#emPaySal")) $("#emPaySal").onclick = () => payDialog({ employee: em }, () => V.employee(id));
    if ($("#emHold")) $("#emHold").onclick = () => releaseHold(em, holds.rows[0], () => V.employee(id));
    $$("#emPanes [data-eoid]").forEach((b) => (b.onclick = () => { $('#emTabs [data-t="card"]').click(); $("#emTabs").scrollIntoView({ block: "start" }); })); // the ID card and its status
    if ($("#emVerify")) $("#emVerify").onclick = () => verifyTrx([...slips.filter((p) => p.status !== "waiting"), ...pays.rows].map((x) => x.id).filter((x) => !marks.rows.some((y) => y.record_id === x)), () => V.employee(id));
    $$("[data-wd]").forEach((b) => (b.onclick = () => openWithdrawal(wdOpen.rows.find((w) => w.id === b.dataset.wd), em, () => V.employee(id))));
    $("#emStmt").onclick = () => salaryStatement(em, slips, acct, st);
    // the photo (it is also the photo on the ID card) and the signature: uploaded or taken here (3.99.848)
    if (!photo) photoUrl.then((url) => { const b = url && here() && $(".ep-photo .ch-photo"); if (b) b.outerHTML = photoBox(url, ""); }, () => {});
    if ($("#emPhoto")) $("#emPhoto").onclick = () => E.askWay("photo", em, () => V.employee(id));
    if (admin) { E.appStrip(em, $("#emApp")); E.payBox(em, $("#emPay")); }
    // 3.99.733: THE SIGNATURE OF AN EMPLOYEE: only here and only by the Director (SQL 207, 281)
    if ($("#emSigPic")) (async () => {
      const sp = em.profile_id ? (await sb.from("profiles").select("signature_path, signature_status").eq("id", em.profile_id).maybeSingle()).data : null;
      const waits = sp?.signature_status === "pending" && !!sp.signature_path && !self;
      const pic = waits || sp?.signature_status === "approved" ? await E.signaturePic(sp.signature_path, fullName(em)) : await E.empSignature(em);
      const el = $("#emSigPic"); if (!el || !here()) return;
      el.innerHTML = pic ? `<img src="${esc(pic)}" alt="Signature">${waits ? pill("pending", "WAITING FOR APPROVAL") : ""}` : `<span class="muted">No signature yet</span>`;
      if (pic && $("#emSig")) $("#emSig").innerHTML = `${ic("edit")} Change Signature`;
      if (waits) {
        const ok = $("#emSigOk"); ok.hidden = false;
        ok.onclick = async () => {
          ok.disabled = true;
          const { error } = await sb.rpc("signature_action", { p_user: em.profile_id, p_action: "approve" });
          if (error) { ok.disabled = false; return fail(error, "Could not approve the signature"); }
          toast("Signature approved."); V.employee(id);
        };
      }
    })().catch(() => { if ($("#emSigPic")) $("#emSigPic").textContent = "The signature could not be loaded."; });
    if ($("#emSig")) $("#emSig").onclick = () => E.askWay("signature", em, () => V.employee(id));
    // 3.0: an employee linked to a login account cannot be deleted (no Delete button)
    if (em.profile_id) $$("[data-rt-del]").forEach((b) => b.remove());
    // 3.99.458: the language of this employee's notices (SQL 190)
    if ($("#emLang")) $("#emLang").onchange = async (e) => {
      const { error } = await sb.rpc("set_employee_msg_lang", { p_employee: em.id, p_lang: e.target.value });
      if (error) return fail(error, /set_employee_msg_lang|function|PGRST202/.test(error.message || "") ? "Server update 190 is missing" : "Could not save the language");
      toast(e.target.value === "bn" ? "Notices will come in BANGLA." : "Notices will come in ENGLISH.");
    };
    // 3.96: an ID or another document: its type goes in front of the file name (e.g. "SSS ID - photo.jpg")
    if ($("#emDoc")) $("#emDoc").onchange = async (e) => {
      const type = $("#emDocType").value, files = Array.from(e.target.files).map((f) => new File([f], `${type} - ${f.name}`, { type: f.type }));
      const here = E.stillHere(), f = await E.uploadRecords("employee", id, "requirement", files);
      toast(f ? `${E.many(f, "file")} failed to upload.` : `${type} uploaded.`, f > 0); if (here()) V.employee(id);
    };
    if ($("#emTerm")) $("#emTerm").onclick = () => {
      const m = E.modal(`Terminate ${fullName(em)}`, `<div class="banner closed">The login stops at once. Salary and records stay.</div>
        <div class="fields wide"><label for="tmDate">Termination Date</label><input type="date" id="tmDate" value="${isoToday()}">
        <label for="tmReason">Reason *</label><textarea id="tmReason" rows="3" placeholder="e.g. End of contract, resignation, misconduct"></textarea></div>`,
        `<button type="button" class="btn" data-x>Cancel</button><button type="button" class="btn primary danger-fill" data-ok>Terminate Employee</button>`);
      $("[data-x]", m.el).onclick = m.close;
      $("[data-ok]", m.el).onclick = async (e) => {
        const reason = $("#tmReason", m.el).value.trim();
        if (!reason) return toast("Enter the reason for termination.", true);
        const btn = e.currentTarget; btn.disabled = true; // 3.35: sent once
        const { error } = await sb.rpc("terminate_employee", { p_id: id, p_date: $("#tmDate", m.el).value || isoToday(), p_reason: reason });
        if (error) { btn.disabled = false; return fail(error, "Could not terminate"); }
        m.close(); toast(`${fullName(em)} terminated.`); V.employee(id);
      };
    };
    if ($("#emRehire")) $("#emRehire").onclick = async () => {
      if (!(await E.confirmBox(`Re-hire <b>${esc(fullName(em))}</b>? The login works again with the same access.`, { ok: "Re-hire" }))) return;
      const { error } = await sb.rpc("rehire_employee", { p_id: id });
      if (error) return fail(error, "Could not re-hire");
      toast(`${fullName(em)} re-hired.`); V.employee(id);
    };
    // 3.93: the Employee Details PDF (the Director only): no signature lines; who approved it and when, the assigned location,
    // the portal access, the ID card, the SSS and the devices the employee signs in on
    async function printProfile() {
      const pid = em.profile_id;
      const [card, devs] = await Promise.all([
        sb.from("employee_cards").select("card_no, issued_at, valid_until, status").eq("employee_id", em.id).order("issued_at", { ascending: false }).limit(1).then((r) => r.data?.[0] || null, () => null),
        pid ? sb.from("user_devices").select("name, status, last_seen").eq("user_id", pid).neq("status", "removed").order("last_seen", { ascending: false }).limit(4).then((r) => r.data || [], () => []) : []]);
      const DEV = { approved: "APPROVED", pending: "WAITING", blocked: "BLOCKED" };
      const c = (k, v, cls) => (v == null || v === "" ? "" : E.cell(k, v, cls)); // only what is known
      E.openPreview(`Employee Details ${E.eoidNo(em.employee_no) || fullName(em).toUpperCase()}`, [`${E.printHead("EMPLOYEE DETAILS", `<img src="${E.pdf417DataUrl(E.eoidNo(em.employee_no) || "EMONEMP|" + em.employee_no)}" alt="" class="ph-bar"><div class="mono">${esc(em.employee_no)}</div>`)}
      ${E.box("Employee", `<div class="pgrid pgrid-code"><div class="pphoto">${photo ? `<img src="${esc(photo)}" alt="">` : "PHOTO"}</div><div class="pgrid2">
        ${c("First Name", em.first_name)}${em.middle_name ? c("Middle Name", em.middle_name) : ""}${c("Last Name", em.last_name)}${c("Position", em.position)}${c("Date Hired", mdy(em.date_hired))}${saNo(em) ? c("Account No", saNo(em)) : ""}
        ${c("Email", em.email)}${c("Phone", em.phone)}${c("Monthly Salary (PHP)", peso(em.monthly_salary))}</div>
        <div class="code-side"><div class="code-here"></div><div class="pgrid2">${c("Employee Status", em.status.toUpperCase(), "span2")}</div></div></div>
        <div class="pgrid2">${c("Present Address", em.address)}${c("Permanent Address", em.permanent_address)}</div>`)}
      ${E.box("Approved and Assigned", `<div class="pgrid2">${c("Approved By", empApproved ? em.approved_by_name : em.approval_status === "pending" ? "WAITING FOR APPROVAL" : "")}${c("Approved On", em.approved_at ? E.dateTime(em.approved_at) : "")}
        ${c("Assigned Location", E.officeText(em.work_location), "span2")}${c("Access Level", E.roleName(em.role).toUpperCase())}${c("Menu Access", accessText(em.role, em.modules))}</div>`)}
      ${E.box("ID and Devices", `<div class="pgrid2">${c("Employee ID Card", card ? [card.card_no, String(card.status || "").toUpperCase()].filter(Boolean).join(" · ") : "NOT ISSUED")}${c("Card Valid Until", card?.valid_until ? mdy(card.valid_until) : "")}
        ${c("SSS No", em.sss_no || "NONE")}${c("SSS Contribution / Month (PHP)", num(em.sss_amount) ? peso(em.sss_amount) : "")}
        ${c("Devices", devs.length ? devs.map((d) => `${d.name || "DEVICE"} (${DEV[d.status] || String(d.status).toUpperCase()}${d.last_seen ? " · last used " + mdy(d.last_seen) : ""})`).join(" · ") : "NO DEVICE YET", "span2")}</div>`)}
      ${E.box("Personal Information", `<div class="pgrid2">${c("Father's Name", em.father_name)}${c("Mother's Name", em.mother_name)}${c("Wife's / Husband's Name", em.spouse_name)}${c("Date of Birth", mdy(em.date_of_birth))}
        ${c("Birth Place", em.birth_place)}${c("BRC / NID / Passport No", em.id_number)}${c("Gender", (em.gender || "").toUpperCase())}${c("Religion", em.religion)}${c("Blood Group", em.blood_group)}${c("Duty Hours", em.duty_hours)}</div>`)}
      ${E.box("Emergency Contact", `<div class="pgrid2">${c("Name", em.emergency_name)}${c("Relationship", em.emergency_relation)}${c("Contact No", em.emergency_phone)}${c("Address", em.emergency_address)}</div>`)}
      ${em.status === "terminated" ? E.box("Termination", `<div class="pgrid2">${c("Date", mdy(em.termination_date))}${c("Reason", em.termination_reason)}</div>`) : ""}
      ${(em.experience || []).length ? E.box("Work Experience", `<table class="ptl"><thead><tr>${EXP_COLS.map((c) => `<th>${c}</th>`).join("")}</tr></thead><tbody>${em.experience.map((r) => `<tr>${[r.company, r.position, r.from, r.to].map((c) => `<td>${esc(c || "")}</td>`).join("")}</tr>`).join("")}</tbody></table>`) : ""}
      ${E.box("Salary", `<div class="pgrid2">${c("Monthly Salary (PHP)", peso(em.monthly_salary))}${c("Salary Credit (PHP)", peso(st.issued))}${c("Salary Debit (PHP)", peso(st.paid))}${c("Account Balance (PHP)", peso(st.unpaid), "hl")}</div>`)}
      <div class="rp-foot"><span>System generated by ${esc(E.APP)} · no signature needed</span><span>${esc(em.employee_no)}</span></div>`], { onePage: true, recId: em.id }); // one A4 page; 3.99.664: CORRECTED after a main change
    }
    if ($("#emPrint")) $("#emPrint").onclick = () => printEoidApp(em); // 3.99.669: the employee's latest details
    E.setRecords(`Employee: ${em.employee_no}`);
  };

  // ---------- payroll (3.55): ISSUE PAYSLIP → the net salary is the employee's UNPAID SALARY → PAY SALARY (the
  // employee's ID card is scanned) → the payment is recorded on the payslip. A payslip made before 3.55 was paid when
  // it was made (it has no issued_at) and stays PAID.
  const PAY_TYPE = { salary: "Salary", advance: "Advance", bonus: "Bonus", other: "Other" };
  // 3.99.913 (EMON HASAN): THE SALARY ACCOUNT LIKE A BANK ACCOUNT. The salary of the month is a SALARY CREDIT in the employee's salary
  // account (the records are the payslips, as before), a salary payment is a WITHDRAWAL, the balance is what is left in the account
  const SLIP_ST = { paid: ["closed", "WITHDRAWN"], partial: ["pending", "PARTLY WITHDRAWN"], unpaid: ["approved", "IN ACCOUNT"], waiting: ["pending", "WAITING FOR REVIEW"] }; // 3.99.883: made by staff, the Director approves it first (SQL 358)
  const slipPill = (r) => pill(...(SLIP_ST[r.status] || SLIP_ST.paid));
  const readPay = (q) => q.then((r) => (r.error ? { rows: [], missing: true } : { rows: r.data || [], missing: false }), () => ({ rows: [], missing: true }));
  const monthOf = (d) => String(d || "").slice(0, 7);
  const nowMonth = () => isoToday().slice(0, 7);
  const deductionsOf = (p) => num(p.advance_deduction) + num(p.other_deductions);
  // the payslips with what was paid and what is left (from payslip_balances; before 063 every payslip is PAID)
  function withBalance(slips, bal) {
    const by = new Map((bal.rows || []).map((b) => [b.id, b]));
    return slips.map((p) => {
      const b = by.get(p.id);
      return { ...p, deductions: deductionsOf(p), paid: b ? num(b.paid) : num(p.net_pay), balance: b ? num(b.balance) : 0, status: b ? (b.waiting ? "waiting" : b.status) : "paid" };
    });
  }
  // the totals of an employee: issued, paid, unpaid; paid and deductions of this month
  function salaryTotals(slips, pays) {
    const m = nowMonth();
    const legacy = slips.filter((p) => !p.issued_at);
    return {
      issued: slips.reduce((t, p) => t + num(p.net_pay), 0),
      paid: slips.reduce((t, p) => t + num(p.paid), 0),
      unpaid: slips.reduce((t, p) => t + num(p.balance), 0),
      paidMonth: pays.filter((p) => monthOf(p.pay_date) === m).reduce((t, p) => t + num(p.amount), 0) + legacy.filter((p) => monthOf(p.pay_date) === m).reduce((t, p) => t + num(p.net_pay), 0),
      dedMonth: slips.filter((p) => monthOf(p.pay_date) === m).reduce((t, p) => t + deductionsOf(p), 0)
    };
  }
  // the salary account: a payslip issued adds its net salary, a salary payment takes it off; the balance is the unpaid salary
  const SLIP_WORD = { advance: "Advance", bonus: "Bonus", other: "Other" }, MONTH3 = /^([A-Z]{3})[A-Z]*/;
  // 3.99.924 (SQL 368, EMON HASAN): the ACCOUNT NO of an employee, 200002701: made by the server, locked for good. Before the file is run: the EOID
  const accNos = new Map(); let accOld = false;
  const loadAcc = async (...ids) => {
    const ask = [...new Set(ids)].filter((x) => x && !accNos.has(x)); if (!ask.length || accOld) return;
    const r = await readPay(sb.from("employee_accounts").select("employee_id, account_no").in("employee_id", ask)); accOld = r.missing; r.rows.forEach((x) => accNos.set(x.employee_id, x.account_no));
  };
  const eoidOf = (em) => E.eoShort(E.eoidNo?.(em?.employee_no) || em?.employee_no || ""), saNo = (em) => accNos.get(em?.id) || (accOld ? eoidOf(em) : "");
  // 3.99.924 (SQL 368): the REFERENCE, one running number for all credits and debits, from 00001 each year: {record id: "2027-00012"}; null: not there yet
  const refKept = new Map(), refNo = (v) => String(v || "").split("-").pop();
  const moneyRefs = async (ids) => {
    const ask = [...new Set(ids)].filter((x) => x && !refKept.has(x));
    if (ask.length) { const { data, error } = await Promise.resolve(sb.rpc("money_refs", { p_ids: ask })).then((r) => r, (e) => ({ error: e })); if (error || !data) return null; Object.entries(data).forEach(([k, v]) => refKept.set(k, v)); }
    return Object.fromEntries(ids.map((x) => [x, refKept.get(x) || ""]));
  };
  // an element with data-mref="record id" gets the REFERENCE; without the server's answer the TRX ID stands there
  const fillRefs = async (root) => {
    const s = $$("[data-mref]", root), m = s.length ? await moneyRefs(s.map((x) => x.dataset.mref)) : {};
    s.forEach((x) => { const v = m?.[x.dataset.mref]; if (v) { x.textContent = refNo(v); x.title = `Reference ${v}`; } else x.dataset.trx = x.dataset.trxof || x.dataset.mref; });
  };
  const refCell = (r) => `<span class="mono" data-mref="${esc(r.id)}"></span>`;
  E.loadAcc = loadAcc; E.saNo = saNo; E.moneyRefs = moneyRefs; E.fillRefs = fillRefs; E.refNo = refNo;
  const day3 = (d) => mdy(d).replace(MONTH3, "$1"); // SEP 30 2026
  // 3.99.916 (SQL 366): a correction: a credit is a salary credit of its own, a debit a payment nobody gets
  const isFix = (p) => p?.pay_type === "other" && /^CORRECTION OF /.test(p.notes || ""), isFixPay = (p) => /CORRECTION$/.test(p?.method || ""), isSys = (x) => x.method === "ID CARD FEE" || isFixPay(x);
  function salaryAccount(slips, pays) {
    const of = new Map(slips.map((p) => [p.id, p]));
    const rows = [];
    slips.forEach((p) => rows.push({ date: p.pay_date, at: p.issued_at || p.created_at || "", ref: p.payslip_no, trx: p.id, id: p.id, slip: p, month: p.period_month,
      what: SLIP_WORD[p.pay_type] || "Salary", plus: num(p.net_pay), minus: p.issued_at ? 0 : num(p.net_pay) }));
    slips.filter(isFix).forEach((p) => (rows.find((r) => r.slip === p).what = "Correction"));
    pays.forEach((p) => rows.push({ date: p.pay_date, at: p.created_at || "", ref: p.payment_no, trx: p.id, id: p.payslip_id, pay: p, month: of.get(p.payslip_id)?.period_month,
      what: isFixPay(p) ? "Correction" : `Withdrawal${p.method ? " · " + p.method : ""}`, plus: 0, minus: num(p.amount) }));
    rows.sort((x, y) => String(x.date).localeCompare(String(y.date)) || String(x.at).localeCompare(String(y.at)));
    let bal = 0;
    rows.forEach((r) => { bal = Math.round((bal + r.plus - r.minus) * 100) / 100; r.balance = bal; });
    return rows;
  }
  const trxCell = (r) => `<span class="mono" data-trx="${esc(r.id)}"></span>`;
  const SLIP_COLS = [
    { label: "Salary No", get: (r) => r.payslip_no }, { label: "Reference", html: refCell }, { label: "Type", get: (r) => PAY_TYPE[r.pay_type] || r.pay_type }, { label: "For Month", line: "title", get: (r) => monthText(r.period_month) },
    { label: "Issued", phone: false, get: (r) => mdy(r.pay_date) }, { label: "Deductions", key: "deductions", num: true, phone: false, get: (r) => peso(r.deductions) },
    { label: "Net Salary", key: "net_pay", num: true, line: "amount", get: (r) => peso(r.net_pay) }, { label: "Withdrawn", key: "paid", num: true, phone: false, get: (r) => peso(r.paid) },
    { label: "Due", key: "balance", num: true, get: (r) => peso(r.balance) }, { label: "Status", html: slipPill }
  ];
  const sum = (rows, k) => peso(rows.reduce((t, r) => t + num(r[k]), 0));
  const slipGrid = (rows, empty, cols = SLIP_COLS) => E.grid({ cols, rows, onRow: true, foot: { deductions: sum(rows, "deductions"), net_pay: sum(rows, "net_pay"), paid: sum(rows, "paid"), balance: sum(rows, "balance") }, empty });
  const payCols = (slips) => {
    const no = new Map(slips.map((p) => [p.id, p.payslip_no]));
    return [{ label: "Withdrawal No", get: (r) => r.payment_no }, { label: "Date", line: "title", get: (r) => mdy(r.pay_date) }, { label: "Reference", html: refCell }, { label: "Salary No", phone: false, get: (r) => no.get(r.payslip_id) || r.payslips?.payslip_no || "" },
      { label: "Amount", key: "amount", num: true, get: (r) => peso(r.amount) }, { label: "Method", get: (r) => r.method || "" },
      { label: "ID Card Verified", phone: false, get: (r) => (r.card_no ? `✔ ${r.card_no}` : "") }, { label: "Released By", phone: false, get: (r) => r.created_by_name || "" }];
  };
  const payGrid = (rows, slips, empty, extra = [], edit = (c) => c) => E.grid({ cols: [...extra.filter((c) => c.label), ...payCols(slips).map(edit).filter(Boolean), ...extra.filter((c) => !c.label)], rows, onRow: true, foot: { amount: sum(rows, "amount") }, empty });
  // 3.99.912: THE SALARY AS AN ACCOUNT (EMON HASAN). 3.99.913: the salary is the CREDIT, a withdrawal the DEBIT, the balance is what is
  // left in the account. One box for the employee page (with buttons) and My Profile, newest first. His wish for a line: "NOVEMBER 15,500":
  // the month at the left and the amount at the right, large; what it was, its day, its TRX ID and the balance are small (on a computer in columns)
  const ACCT_SHOW = 15;
  const clean = (n) => peso(n).replace(/\.00$/, ""); // 15,500
  const acctRow = (r, view) => {
    const [mon, day, year] = day3(r.date).split(/\s+/), [name, of] = monthText(r.month || r.date).split(" "), fix = r.pay ? isFixPay(r.pay) : isFix(r.slip), word = fix ? "" : SLIP_WORD[r.slip?.pay_type], wait = r.slip?.status === "waiting";
    const left = num(r.slip?.balance), in_ = !r.pay;
    const small = view === "slips" ? (wait ? "waiting" : r.slip?.held ? "on hold" : left > 0 ? `${clean(left)} due` : "withdrawn") : view === "unpaid" ? (wait ? "waiting" : r.slip?.held ? "on hold" : `of ${clean(r.plus)}`) : view === "pays" ? "" : `<i>Balance </i>${clean(r.balance)}`;
    return `<a class="sa-r ${in_ ? "in" : "out"}" href="#payslip/${esc(r.id)}${r.pay ? `/${esc(r.trx)}` : ""}"><b class="sa-f">${esc(name)} <u>${esc(of || "")}</u>${word ? `<em>${esc(word)}</em>` : ""}</b>
      <span class="sa-s"><span class="sa-w">${r.ok ? `<q title="Verified">${ic("check")}</q>` : ""}${fix ? "Correction" : in_ ? "Salary Credit" : `<s${String(r.pay.method || "").length > 6 ? ' class="l"' : ""}>Withdrawal${r.pay.method ? " · " : ""}</s>${esc(r.pay.method || "")}`}</span><span class="sa-dt">${esc(`${mon} ${day}`)}<u${year === of ? "" : ` class="k"`}> ${esc(year || "")}</u></span><span class="sa-n mono" data-mref="${esc(r.trx)}" data-ref="${esc(r.ref || "")}"></span></span>
      <span class="sa-a">${in_ ? "+" : "−"} ${clean(view === "unpaid" ? left : in_ ? r.plus : r.minus)}</span><span class="sa-b">${small}</span></a>`;
  };
  function accountList(list, empty, view) {
    if (!list.length) return `<div class="grid-wrap"><div class="empty">${empty}</div></div>`;
    return `<div class="sa-list" data-v="${view}"><div class="sa-h" aria-hidden="true"><span>Month</span><span>Details</span><span>Date</span><span>Reference</span><span>Amount</span><span>${{ slips: "Due", unpaid: "Salary", pays: "" }[view] ?? "Balance"}</span></div>${list.map((r, i) => { const h = acctRow(r, view); return i >= ACCT_SHOW ? h.replace("<a class", "<a hidden class") : h; }).join("")}
      ${list.length > ACCT_SHOW ? `<div class="grid-foot"><button type="button" class="btn small" data-saall>Show All ${list.length}</button></div>` : ""}</div>`;
  }
  // the TRX ID of every line (SQL 317); without the server's answer the number of the record stands there
  const acctTrx = (box) => fillRefs(box).then(() => E.fillTrx(box)).catch(() => $$("[data-ref]", box).forEach((x) => { if (!x.textContent) x.textContent = x.dataset.ref; }));
  // why no money goes out now: [the word, since when]. A salary issued meanwhile is kept and shown ON HOLD until it is lifted (EMON HASAN)
  const blackOf = (em) => /^BLOCKED/.test(em.frozen_note || "") || em.status === "terminated"; // on the blacklist: no new salary; the Director withdraws what is left, once, in full
  // 3.99.917: [word, since when, what it means, kind, by]. A frozen EOID holds the account by itself and opens it with the unfreeze (the
  // server reads frozen_at each time). An account is not held by hand any more (EMON HASAN); one that was before can still be released here
  const stopsOf = (em, hold) => [
    blackOf(em) ? ["Blacklisted", em.frozen_at || "", "", "black"] : em.frozen_at ? ["EOID Frozen", em.frozen_at, "The account is on hold. It opens by itself when the EOID is unfrozen.", "eoid"] : em.status === "suspended" ? ["Suspended", "", "No withdrawal until the employee is active again.", ""] : null,
    hold ? [`On Hold · ${hold.reason}`, hold.held_at, "No withdrawal. A new salary is kept on hold.", "hand", hold.held_by_name || ""] : null].filter(Boolean);
  const salaryBox = (em, slips, pays, { buttons = "", stmt = false, open = [], hold = null, eoid = false, marks = [], fixes = [], verify = false } = {}) => {
    const stops = stopsOf(em, hold), stop = stops[0], held = (p) => !blackOf(em) && num(p.balance) > 0 && !!p.issued_at && stops.some((x) => x[1] && new Date(p.issued_at) >= new Date(x[1])), aside = open.filter((w) => w.status === "ready").reduce((t, w) => t + num(w.amount), 0);
    slips = slips.map((p) => (held(p) ? { ...p, held: true } : p));
    const st = salaryTotals(slips, pays);
    const acct = salaryAccount(slips, pays).reverse(), okIds = new Set(marks.map((x) => x.record_id)), toTake = fixes.filter((x) => x.kind === "debit").reduce((t, x) => t + num(x.amount) - num(x.taken), 0);
    acct.forEach((r) => (r.ok = okIds.has(r.trx)));
    const credit = acct.filter((r) => r.slip);
    return `<section class="sal sa"><div class="sal-top"><div><small>Account${saNo(em) ? ` · <b class="sal-no">${esc(saNo(em))}</b>` : ""}</small><b>PHP ${peso(st.unpaid)}</b><span>Account Balance${aside ? ` · PHP ${peso(aside)} pending` : stop && st.unpaid > 0 ? (blackOf(em) ? " · withdraw the full amount to close" : " · on hold") : st.unpaid > 0 ? "" : slips.length ? " · everything is withdrawn" : " · no salary yet"}</span></div>${buttons ? `<div class="sal-b">${buttons}</div>` : ""}</div></section>
      ${stops.map(([word, at, means, kind, by]) => `<div class="sal-stop ${kind}">${ic("lock")}<span><b>${esc(word)}</b><small>${at ? `Since ${esc(mdy(E.dayOf(at)))}${by ? ` by ${esc(by)}` : ""}. ` : ""}${kind === "black" ? (st.unpaid > 0 ? "No new salary. Only the Director withdraws the full amount, one time." : "No new salary. The account is closed at 0.") : means}</small></span>${eoid && kind === "eoid" ? `<button type="button" class="btn small" data-eoid>Open EOID</button>` : eoid && kind === "hand" ? `<button type="button" class="btn small" id="emHold">Release</button>` : ""}</div>`).join("")}
      ${toTake > 0 ? `<div class="sal-stop">${ic("wallet")}<span><b>PHP ${peso(toTake)} to deduct</b>. It goes off the next salary.</span></div>` : ""}
      ${open.map((w) => { const t = w.status === "hold" ? ["hold", "On hold", (w.checks.find((x) => !x.ok) || {}).text] : ["", "Pending", "Ready to pay"]; return `<${stmt ? `button type="button" data-wd="${esc(w.id)}"` : "div"} class="sal-wd ${t[0]}">${ic(w.status === "hold" ? "lock" : "wallet")}<span><b>${t[1]} · PHP ${peso(w.amount)}</b><small>${esc(t[2] || "")}</small></span>${stmt ? ic("next") : ""}</${stmt ? "button" : "div"}>`; }).join("")}
      <div class="btnrow ep-payrow"><div class="seg" data-saf>${[["all", "All"], ["slips", "Credit"], ["pays", "Debit"], ["unpaid", "Due"]].map(([k, t], i) => `<button type="button" class="${i ? "" : "on"}" data-f="${k}">${t}</button>`).join("")}</div>
        ${stmt ? `<button type="button" class="btn" id="emStmt">${ic("print")} Account Statement</button>` : ""}${verify && acct.some((r) => !r.ok && r.slip?.status !== "waiting") ? `<button type="button" class="btn" id="emVerify">${ic("check")} Verify All</button>` : ""}</div>
      ${[["all", acct, "No salary yet."], ["slips", credit, "No salary yet."], ["pays", acct.filter((r) => r.pay), "No withdrawals yet."], ["unpaid", credit.filter((r) => num(r.slip.balance) > 0), "Nothing is due."]].map(([k, list, empty], i) => `<div data-pf="${k}"${i ? " hidden" : ""}>${accountList(list, empty, k)}</div>`).join("")}`;
  };
  function bindSalary(box) {
    acctTrx(box);
    $$("[data-saf] button", box).forEach((b) => (b.onclick = () => { $$("[data-saf] button", box).forEach((x) => x.classList.toggle("on", x === b)); $$("[data-pf]", box).forEach((x) => (x.hidden = x.dataset.pf !== b.dataset.f)); }));
    $$("[data-saall]", box).forEach((b) => (b.onclick = () => { $$(":scope > [hidden]", b.closest(".sa-list")).forEach((x) => (x.hidden = false)); b.parentElement.remove(); }));
  }
  // 3.99.913: THE SALARY STATEMENT LIKE A BANK STATEMENT (EMON HASAN): the three sums first, then every payslip and payment on
  // one line with the month it is for, then what is left of each payslip, and the place where EMON HASAN signs.
  // More than 12 payslips: only the unpaid ones are listed at the end
  async function salaryStatement(em, slips, acct, st) {
    const [refs] = await Promise.all([moneyRefs(acct.map((r) => r.trx)), loadAcc(em.id), E.loadSignatures?.().catch(() => {})]);
    const boss = E.signerBy(E.directorId("EMON HASAN")), head = E.printHead("ACCOUNT STATEMENT");
    const th = (names, from, to = 99) => `<tr>${names.map((n, i) => `<th class="${i >= from && i <= to ? "num" : ""}">${n}</th>`).join("")}</tr>`;
    const td = (v, c = "nw") => `<td class="${c}">${esc(v)}</td>`, amt = (v, c = "") => td(v ? peso(v) : "", `num ${c}`);
    const all = slips.length <= 12, list = (all ? slips : slips.filter((p) => p.balance > 0)).slice().sort((a, b) => String(a.period_month).localeCompare(String(b.period_month)) || String(a.pay_date).localeCompare(String(b.pay_date)));
    const add = (k) => list.reduce((t, p) => t + num(p[k]), 0);
    const word = (p) => (p.status === "waiting" ? "WAITING" : (SLIP_ST[p.status] || SLIP_ST.paid)[1]);
    const months = list.length ? E.box(all ? "Salary By Month (PHP)" : "Salary Due (PHP)", `<table class="ptl ss-by"><thead>${th(["Month", "Salary No", "Status", "Credit", "Debit", "Due"], 3)}</thead><tbody>${list.map((p) => `<tr>${td(monthText(p.period_month) + (SLIP_WORD[p.pay_type] ? ` · ${SLIP_WORD[p.pay_type]}` : ""))}${td(p.payslip_no)}${td(word(p), `nw ${p.balance <= 0 ? "" : p.paid > 0 || p.status === "waiting" ? "ss-p" : "ss-c"}`)}${td(peso(p.net_pay), "num")}${td(peso(p.paid), "num")}${td(peso(p.balance), "num")}</tr>`).join("")}
      <tr class="ptl-tot"><td colspan="3">Total</td>${td(peso(add("net_pay")), "num")}${td(peso(add("paid")), "num")}${td(peso(add("balance")), "num")}</tr></tbody></table>`) : "";
    const sums = [["Credit", st.issued, "ss-c"], ["Debit", st.paid, "ss-d"], ["Account Balance", st.unpaid, "ss-b"]];
    const name = E.eoidNo(em.employee_no) || fullName(em).toUpperCase();
    E.openPreview(`Account Statement ${name}`, E.pagedDoc({
      head, contHead: head,
      top: `${E.box("Account", `<div class="pgrid2">${[["Account Name", fullName(em)], ["Account No", saNo(em)], ["Position", em.position], ["Monthly Salary", `PHP ${peso(em.monthly_salary)}`]].map(([k, v]) => E.cell(k, v)).join("")}</div>`)}
        <div class="ss-sum">${sums.map(([k, v, c]) => `<div class="${c}"><small>${k}</small><b>PHP ${peso(v)}</b></div>`).join("")}</div>`,
      boxTitle: acct.length ? `Transactions · ${day3(acct[0].date)} to ${day3(acct[acct.length - 1].date)}` : "Transactions", thead: th(["Month", "Details", "Date", refs ? "Reference" : "TRX ID", "Credit", "Debit", "Balance"], 4), rows: acct,
      rowHtml: (r) => `<tr class="${r.slip ? "ss-slip" : ""}">${td(monthText(r.month || r.date), "nw ss-m")}${td(r.slip ? "Salary Credit" + (SLIP_WORD[r.slip.pay_type] ? ` · ${SLIP_WORD[r.slip.pay_type]}` : "") : r.what, "ss-w")}${td(day3(r.date))}${refs ? td(refNo(refs[r.trx])) : `<td class="nw" data-trx="${esc(r.trx)}"></td>`}${amt(r.plus, "ss-c")}${amt(r.minus, "ss-d")}${td(peso(r.balance), "num ss-b")}</tr>`,
      totalRow: acct.length ? `<tr class="ptl-tot"><td colspan="4">Total</td>${td(peso(st.issued), "num")}${td(peso(st.paid), "num")}${td(peso(st.unpaid), "num")}</tr>` : `<tr><td colspan="7">No salary yet.</td></tr>`,
      bottom: `${months}<div class="sys-end sr-end"><div></div><div class="sys-code"></div><div class="sr-by"><i></i>${E.stampHtml(boss?.stamp || { name: "EMON HASAN" })}</div></div>`
    }));
  }
  E.slipPill = slipPill; E.withBalance = withBalance; E.salaryBox = salaryBox; E.bindSalary = bindSalary;
  E.readPay = readPay;
  const missingSql = (error, what) => fail(error, /issue_payslip|pay_salary|salary_payments|payslip_balances/.test(error.message || "") ? "Server update 063 is missing" : what);

  // ---------- 3.99.921 (SQL 367): THE DAYS OF A SALARY, counted by the server: worked, no attendance record, day off, not assigned.
  // They are only shown, no amount is changed. Without SQL 367 nothing is shown
  const DAY_ST = { worked: "Worked", norecord: "No Record", off: "Day Off", none: "Not Assigned" };
  const DAY_BY = { door: "Open or Closed pressed", sales: "Daily Sales recorded", delivery: "Delivery", location: "At the workplace" };
  const daysOf = (ids) => (ids.length ? sb.rpc("salary_days_of", { p_slips: ids }).then((r) => (r.error ? {} : r.data || {}), () => ({})) : Promise.resolve({}));
  const daysText = (x) => `${x.counted} of ${x.of}`;
  const daysUntil = (x) => (x.full ? "" : x.days.length ? `Counted until ${mdy(x.until)}` : "No days yet");
  function daysBox(x, open = false) {
    const first = new Date(x.month + "T00:00:00Z").getUTCDay(), by = new Map(x.days.map((y) => [Number(y.d.slice(8)), y]));
    const cells = Array.from({ length: x.of }, (_, i) => { const y = by.get(i + 1); return `<i class="${y ? "d-" + y.s : ""}"${y ? ` title="${esc([mdy(y.d), DAY_ST[y.s], DAY_BY[y.by], y.off && "on a day off"].filter(Boolean).join(" · "))}"` : ""}>${i + 1}</i>`; });
    return `<div class="sd"><div class="sd-top"><span><b>Days Of Record Found</b><small>${esc([monthText(x.month), daysUntil(x), x.offwork ? `${x.offwork} worked on a day off` : ""].filter(Boolean).join(" · "))}</small></span><strong>${x.counted}<small> of ${x.of}</small></strong></div>
      <div class="sd-n">${Object.entries(DAY_ST).map(([k, t]) => `<div class="d-${k}"><b>${x[k]}</b><small>${t}</small></div>`).join("")}</div>
      ${x.days.length ? `<details${open ? " open" : ""}><summary>Each Day</summary><div class="sd-cal">${["S", "M", "T", "W", "T", "F", "S"].map((d) => `<em>${d}</em>`).join("")}${"<span></span>".repeat(first)}${cells.join("")}</div></details>` : ""}
      ${x.norecord ? `<p>No Record: a workplace was assigned, but there is no attendance record. These days are counted.</p>` : ""}</div>`;
  }
  // ISSUE PAYSLIP: the employee (chosen here when it is not given), the month, earnings less deductions = NET SALARY
  async function issueDialog(em, onDone, old = null) { // old: this salary is edited, before it is verified (3.99.916)
    let list = [];
    if (!em) {
      const { data } = await sb.from("employees").select("*").neq("status", "terminated").order("employee_no");
      list = (data || []).filter((e) => e.approval_status !== "pending");
      if (!list.length) return toast("No employees found.", true);
    }
    const money = (id, label, show, val = 0) => `<div class="fpair" data-for="${show}"><label for="${id}">${label}</label><input type="number" id="${id}" min="0" step="0.01" inputmode="decimal" placeholder="0.00" value="${val || ""}"></div>`;
    const m = E.modal(old ? `Edit ${old.payslip_no}` : em ? `Issue Salary — ${fullName(em)} (${em.employee_no})` : "Issue Salary", `
      <div class="seg" id="psType">${Object.entries(PAY_TYPE).map(([k, l], i) => `<button type="button" data-t="${k}" class="${i ? "" : "on"}">${l}</button>`).join("")}</div>
      <div class="formgrid pay-form">
        <div class="fields wide">
          ${em ? "" : `<label for="psEmp">Employee *</label><select id="psEmp"><option value="">— Choose the employee —</option>${list.map((e) => `<option value="${e.id}">${esc(fullName(e))} · ${esc(e.employee_no || "")}${e.position ? " · " + esc(e.position) : ""}</option>`).join("")}</select>`}
          <label for="psPeriod">For Month *</label><select id="psPeriod"></select>
          <div id="psDays" aria-live="polite"></div>
          <label for="psDate">Issue Date</label><input type="date" id="psDate" value="${isoToday()}">
          <label for="psNotes">Notes</label><input type="text" id="psNotes" maxlength="500">
        </div>
        <div class="fields wide">
          <span class="sec-k">EARNINGS</span><span></span>
          ${money("psBasic", "Basic Pay", "salary other", num(em?.monthly_salary))}
          ${money("psAllow", "Allowances", "salary")}
          ${money("psOt", "Overtime Pay", "salary")}
          ${money("psBonus", "Bonus", "salary bonus")}
          ${money("psAdv", "Advance Amount", "advance")}
          <span class="sec-k" data-for-k="salary other">DEDUCTIONS</span><span data-for-k="salary other"></span>
          ${money("psSss", "Less: SSS Contribution", "salary", num(em?.sss_amount))}
          ${money("psOther", "Less: Other Deductions", "salary other")}
          <div class="fpair" data-for="salary other"><label for="psDedNote">Deduction Reason</label><input type="text" id="psDedNote" maxlength="200" placeholder="e.g. 2 days absent, late, damage"></div>
          <div class="ps-adv" id="psAdvBox" hidden></div>
        </div>
      </div>
      ${old ? `<label class="wd-l" for="psWhy">Reason *</label><input type="text" id="psWhy" maxlength="200" autocomplete="off">` : ""}
      <div class="netbox"><span>NET SALARY</span><b id="psNet">PHP 0.00</b><small id="psWords"></small></div>
      `,
      `<button type="button" class="btn" data-x>Cancel</button><button type="button" class="btn primary" data-save>${ic("check")} ${old ? "Save Changes" : "Issue Salary"}</button>`, { wide: true });
    const d = m.el;
    let type = "salary";
    const emp = () => em || list.find((e) => e.id === $("#psEmp", d).value);
    const val = (id) => { const el = $("#" + id, d); return el && !el.closest(".fpair").hidden ? num(el.value) : 0; };
    // 3.99.924: THE ADVANCE COMES OFF BY ITSELF (SQL 368, EMON HASAN): what was given for this month or before, the oldest first; locked, nobody
    // types it. More than the salary: the rest comes off the next one. The server counts it again when the salary is saved
    let adv = { list: [], fixed: null }, advFor = "";
    const drawAdv = (gross) => {
      const box = $("#psAdvBox", d), k = $("#psPeriod", d).value; let left = Math.max(0, gross), all = 0;
      const rows = type !== "salary" || !k ? [] : adv.fixed != null ? [{ month: "", amount: num(adv.fixed), off: Math.min(left, num(adv.fixed)) }] : adv.list.filter((x) => String(x.month).slice(0, 7) <= k).map((x) => { const off = Math.min(left, num(x.amount)); left -= off; return { ...x, off }; });
      rows.forEach((x) => (all += x.off)); const rest = rows.reduce((t, x) => t + num(x.amount) - x.off, 0);
      box.hidden = !rows.length;
      box.innerHTML = rows.length ? `<b class="ps-adv-h">${ic("lock")} Advance</b><div><span>Salary</span><b class="in">PHP ${peso(Math.max(0, gross))}</b></div>${rows.map((x) => `<div><span>${x.month ? `Advance of ${esc(monthText(x.month))}<small>Given ${esc(day3(x.day))}</small>` : "Advance"}</span><b>− PHP ${peso(x.off)}</b></div>`).join("")}${rest > 0 ? `<small>PHP ${peso(rest)} comes off the next salary.</small>` : ""}` : "";
      return all;
    };
    const loadAdv = async () => {
      const id = emp()?.id || ""; if (!id || id === advFor) return;
      advFor = id; adv = { list: [], fixed: null };
      const { data } = await Promise.resolve(sb.rpc("salary_advances", { p_employee: id, p_salary: old?.id || null })).then((r) => r, () => ({}));
      if (advFor === id && data) { adv = data; calc(); }
    };
    const calc = () => {
      const net = val("psBasic") + val("psAllow") + val("psOt") + val("psBonus") + val("psAdv") - val("psSss") - val("psOther") - drawAdv(val("psBasic") + val("psAllow") + val("psOt") + val("psBonus") - val("psSss") - val("psOther"));
      $("#psNet", d).textContent = "PHP " + peso(net);
      $("#psNet", d).classList.toggle("neg", net < 0);
      $("#psWords", d).textContent = words(Math.max(0, net));
      return net;
    };
    // the days of that month, right under it and before the amount (3.99.930, EMON HASAN: only where the salary is issued, not in a withdrawal)
    let dayKey = "";
    const showDays = async () => {
      const box = $("#psDays", d), e = emp(), ym = $("#psPeriod", d).value, key = type === "salary" && e && ym ? `${e.id} ${ym}` : "";
      if (key === dayKey) return;
      dayKey = key; box.innerHTML = key ? `<p class="wd-next">Counting the days</p>` : "";
      if (!key) return;
      const { data } = await sb.rpc("salary_days_month", { p_employee: e.id, p_month: ym + "-01" }).then((r) => r, () => ({}));
      if (key === dayKey) box.innerHTML = data ? daysBox(data) : "";
    };
    const setType = (t) => {
      type = t;
      $$("#psType button", d).forEach((b) => b.classList.toggle("on", b.dataset.t === t));
      $$(".fpair", d).forEach((p) => (p.hidden = !p.dataset.for.split(" ").includes(t)));
      $$("[data-for-k]", d).forEach((p) => (p.hidden = !p.dataset.forK.split(" ").includes(t)));
      $("label[for=psBasic]", d).textContent = t === "other" ? "Amount" : "Basic Pay";
      if (t === "salary" && !num($("#psBasic", d).value)) $("#psBasic", d).value = num(emp()?.monthly_salary) || "";
      if (t === "other") $("#psBasic", d).value = "";
      drawMonths(); calc(); showDays();
    };
    // 3.99.919: ONE SALARY FOR ONE MONTH (EMON HASAN): a month whose salary is issued is marked and can't be chosen (the server refuses it
    // too); a bonus, an advance or another amount can be for any month. The list: next month and the 24 months before it
    let issued = new Map(), askedFor = "";
    const drawMonths = () => {
      const was = $("#psPeriod", d).value, own = old ? String(old.period_month).slice(0, 7) : "", [y, n] = nowMonth().split("-").map(Number), months = [];
      for (let i = 1; i >= -24; i--) months.push(new Date(Date.UTC(y, n - 1 + i, 1)).toISOString().slice(0, 7));
      if (own && !months.includes(own)) months.push(own);
      const taken = (k) => type === "salary" && issued.has(k) && k !== own;
      $("#psPeriod", d).innerHTML = `<option value="">Choose the month</option>${months.map((k) => `<option value="${k}"${taken(k) ? " disabled" : ""}>${esc(monthText(k + "-01"))}${taken(k) ? " · Already Issued" : ""}</option>`).join("")}`;
      const want = [was, own, nowMonth()].find((k) => k && months.includes(k)); $("#psPeriod", d).value = want && !taken(want) ? want : "";
    };
    const loadMonths = async () => {
      const id = emp()?.id || ""; if (!id || id === askedFor) return;
      askedFor = id; issued = new Map(); drawMonths();
      const { data } = await Promise.resolve(sb.from("payslips").select("period_month, payslip_no").eq("employee_id", id).eq("pay_type", "salary")).then((x) => x, () => ({}));
      if (askedFor !== id) return;
      issued = new Map((data || []).map((x) => [String(x.period_month).slice(0, 7), x.payslip_no])); drawMonths(); showDays();
    };
    $$("#psType button", d).forEach((b) => (b.onclick = () => setType(b.dataset.t)));
    $$("input", d).forEach((i) => (i.oninput = calc));
    if ($("#psEmp", d)) $("#psEmp", d).onchange = () => { if (type === "salary") $("#psBasic", d).value = num(emp()?.monthly_salary) || ""; $("#psSss", d).value = num(emp()?.sss_amount) || ""; calc(); loadMonths(); loadAdv(); showDays(); };
    $("#psPeriod", d).addEventListener("change", () => { calc(); showDays(); });
    setType(old?.pay_type || "salary"); loadMonths(); loadAdv();
    if (old) {
      const set = (k, v) => { $("#" + k, d).value = v ?? ""; };
      set("psPeriod", String(old.period_month).slice(0, 7)); set("psDate", old.pay_date); set("psNotes", old.notes); set("psDedNote", old.deduction_note);
      for (const [k, v] of [["psBasic", old.basic_pay], ["psAllow", old.allowances], ["psOt", old.overtime_pay], ["psBonus", old.bonus], ["psAdv", old.advance_amount], ["psSss", old.sss_deduction], ["psOther", num(old.other_deductions) - num(old.sss_deduction)]]) set(k, num(v) || "");
      calc(); showDays();
    }
    $("[data-x]", d).onclick = m.close;
    $("[data-save]", d).onclick = async () => {
      const e = emp();
      if (!e) return toast("Choose the employee.", true);
      if (!$("#psPeriod", d).value) return toast("Choose the month.", true);
      const net = calc();
      if (net < 0 || (net <= 0 && $("#psAdvBox", d).hidden)) return toast("The net salary must be more than zero.", true);
      const why = old ? $("#psWhy", d).value.trim() : ""; if (old && why.length < 3) return toast("Write why it is changed.", true);
      const btn = $("[data-save]", d); btn.disabled = true;
      const { data, error } = await sb.rpc(old ? "salary_edit_credit" : "issue_payslip", { ...(old ? { p_id: old.id, p_reason: why } : {}), p_data: {
        employee_id: e.id, pay_type: type, period_month: $("#psPeriod", d).value + "-01", pay_date: $("#psDate", d).value || isoToday(),
        basic_pay: val("psBasic"), allowances: val("psAllow"), overtime_pay: val("psOt"), bonus: val("psBonus"), advance_amount: val("psAdv"),
        other_deductions: val("psOther"), sss_deduction: val("psSss"), deduction_note: val("psOther") ? $("#psDedNote", d).value.trim() : "", notes: $("#psNotes", d).value.trim() } });
      btn.disabled = false;
      if (error) return missingSql(error, old ? "Could not change the salary" : "Could not issue the salary");
      m.close();
      toast(old ? "Saved." : isAdmin() ? `PHP ${peso(data.net_pay)} is in the account of ${fullName(e)}.` : "Sent to the Director. It can be withdrawn after the approval.");
      onDone(data);
    };
  }

  // WITHDRAW (3.99.913, EMON HASAN: like a bank): 1 the employee, the amount and the way (cash, GCash, bank) and the scan of the
  // employee's ID card (only the card of that employee is accepted), 2 a last look with the balance before and after,
  // 3 WITHDRAWAL SUCCESSFUL with the details and the withdrawal slip to sign. Each amount is saved on its payslip (pay_salary)
  const WAYS = [["Cash", "Cash"], ["GCash", "GCash"], ["Bank Transfer", "Bank"]];
  const wayName = (w) => (WAYS.find((x) => x[0].toUpperCase() === String(w || "").toUpperCase()) || [0, w])[1];
  const fail364 = (error, what) => fail(error, /salary_(withdraw|eoid|account_hold)/.test(error.message || "") && /find|exist/i.test(error.message) ? "Server update 364 is missing" : what);
  const wdList = (list) => `<dl class="wd-list">${list.filter((x) => x && x[1]).map(([k, v, c]) => `<div${c ? ` class="${c}"` : ""}><dt>${esc(k)}</dt><dd>${c === "trx" ? v : esc(v)}</dd></div>`).join("")}</dl>`;
  // 3.99.914 (SQL 364): the checks of a withdrawal, shown one after the other like in a bank. They are made by the server in one step;
  // the screen only shows them. checks: a promise of [[what, ok, text], ...]; the answer: did all pass
  const WD_CHECKS = { eoid: "EOID Verification", money: "Account Balance", records: "Account Records", clear: "Duplicate Check", stop: "Account Status" };
  async function wdLoading(box, title, names, checks) {
    const wait = (ms) => new Promise((r) => setTimeout(r, ms)), step = matchMedia("(prefers-reduced-motion: reduce)").matches ? 60 : 480;
    box.innerHTML = `<div class="wd-load" role="status"><div class="wd-spin"><span></span></div><b>${esc(title)}</b><ol>${names.map((n) => `<li><i></i><span>${esc(n)}</span></li>`).join("")}</ol></div>`;
    const li = $$("li", box); li[0].className = "now";
    const [list] = await Promise.all([checks, wait(step)]);
    for (let k = 0; k < li.length; k++) {
      li[k].className = "now"; await wait(k ? step : 0);
      const [, ok, text] = list[k] || [0, true, ""];
      li[k].className = ok ? "ok" : "no"; li[k].firstElementChild.innerHTML = ic(ok ? "check" : "x");
      if (!ok && text) li[k].lastElementChild.insertAdjacentHTML("beforeend", `<small>${esc(text)}</small>`);
    }
    const good = list.every((x) => x[1]); $(".wd-load", box).classList.add(good ? "good" : "bad");
    await wait(step); return good;
  }
  E.bankChecks = wdLoading; // also for the other accounts: E.bankChecks(box, "Checking", ["Account Balance", ...], promise of [[key, ok, text], ...])
  // 3.99.924 (SQL 368, EMON HASAN): the GCash or bank account of the employee, saved in the profile (modules22: E.payAccounts, E.payAccountDialog).
  // A withdrawal to GCash or a bank goes there only: it is shown and locked. {gcash, bank}; null: SQL 368 is not there yet
  const savedTo = async (id) => { if (E.payAccounts) return E.payAccounts(id).catch(() => null); const { data, error } = await Promise.resolve(sb.rpc("employee_pay_accounts", { p_employee: id })).then((x) => x, (e) => ({ error: e })); return error ? null : data; };
  const toKind = (way) => (/GCASH/i.test(way) ? "gcash" : /BANK|TRANSFER/i.test(way) ? "bank" : ""), toName = (way) => (toKind(way) === "gcash" ? "GCash" : "Bank");
  const toLine = (a) => (a ? [a.bank, a.number].filter(Boolean).join(" ") : "");
  const sentTo = async (w) => { if (!w || !toKind(w.method)) return null; const { data } = await Promise.resolve(sb.rpc("salary_withdrawal_accounts", { p_ids: [w.id] })).then((x) => x, () => ({})); return data?.[w.id] || null; };
  const toBox = (way, a) => `<b class="ps-adv-h">${ic("lock")} ${toName(way)} Account</b>${[["Bank", a.bank], ["Account Name", a.holder], [toKind(way) === "gcash" ? "GCash Number" : "Account Number", a.number]].filter((x) => x[1]).map(([k, v]) => `<div><span>${k}</span><b class="in">${esc(v)}</b></div>`).join("")}`;
  // the receipt of the money (the GCash or bank screenshot, a photo of the cash receipt) next to the signed slip: both are kept with the salary
  const isRcpt = (a) => / Receipt$/.test(String(a.file_name || ""));
  const wdFiles = (att, no) => { const all = att.filter((a) => a.kind === "receipt" && String(a.file_name || "").startsWith(no + " ")); return { slip: all.filter((a) => !isRcpt(a)), rcpt: all.filter(isRcpt) }; };
  const rcptCard = (slip, no, att) => { const has = att.length; return E.docCard({ key: "rp:" + no, title: "Receipt", sub: "Upload the receipt of the payment.", ownerType: "payslip", ownerId: slip, kind: "receipt", att, fileName: `${no} Receipt`, copyName: "Receipt", canUpload: E.canWrite("employees"), uploadLabel: "Upload", final: true, upOnly: !has }); };
  const slipCard = (slip, no, att, print, upOnly = false) => E.docCard({ key: "rc:" + no, title: "Withdrawal Slip", sub: "Signature needed. Print it, then upload the signed slip.", upOnly, ownerType: "payslip", ownerId: slip, kind: "receipt", att, fileName: `${no} Signed Copy`, print, canUpload: E.canWrite("employees"), uploadLabel: "Upload", final: true });
  const wdNos = (w) => (w.parts || []).map((x) => x.no);
  async function printSlip(w, em, ref = "", state = "") {
    await Promise.all([E.loadSignatures?.().catch(() => {}), ...[400, 700].map((x) => document.fonts?.load(`${x} 10pt "Courier Prime"`).catch(() => {}))]);
    const to = await sentTo(w);
    E.openPreview(`Withdrawal Slip ${wdNos(w).join(", ")}`, [slipPage(w, em, to, ref, state)], { date: w.pay_date, locked: true, size: "a5l", trx: w.id });
  }
  // one withdrawal: READY (print, sign, pay), ON HOLD (the reason; the Director releases), PAID (the details and the signed slip), CANCELLED
  function drawWithdrawal(w, em, body, foot, close, onDone) {
    const bad = (w.checks || []).filter((x) => !x.ok), redraw = (x) => drawWithdrawal(x, em, body, foot, close, onDone), write = E.canWrite("employees");
    const top = { ready: ["", "check", "Ready To Pay"], hold: [" hold", "lock", "On Hold"], paid: [" ok", "check", "Withdrawal Successful"], cancelled: [" hold", "x", "Cancelled"] }[w.status];
    const cash = w.method === "CASH";
    body.innerHTML = `<div class="wd-amt${top[0]}"><i>${ic(top[1])}</i><small>${top[2]}</small><b>PHP ${peso(w.amount)}</b></div>
      ${w.status === "hold" ? `<ul class="wd-why">${bad.map((x) => `<li>${ic("x")}<span>${esc(x.text)}</span></li>`).join("")}</ul>` : ""}
      ${wdList([w.status === "paid" && ["Reference", refCell(w), "trx"], ["TRX ID", trxCell(w), "trx"], ["Withdrawal No", wdNos(w).map(esc).join("<br>"), "trx"], ["Account Name", fullName(em)], ["Account No", saNo(em)], ["Method", [wayName(w.method), w.reference_no].filter(Boolean).join(" · ")], !cash && [w.status === "paid" ? "Sent To" : "Send To", `<span data-to>…</span>`, "trx"], ["Date", mdy(w.pay_date)],
        w.released_by_name && ["Released By", `${w.released_by_name} · ${w.release_note}`], w.status !== "hold" && w.status !== "cancelled" && ["Balance After", `PHP ${peso(num(w.balance_before) - num(w.amount))}`, "tot"]])}
      ${w.status === "ready" ? `<ol class="wd-do"><li>Print the slip and write the EOID on it by hand. The employee signs it.</li><li>${cash ? "Give the money, then press Paid." : `Send the money to the ${toName(w.method)} account above, then press Transferred.`}</li><li>Upload the receipt and the signed slip.</li></ol>
        ${cash ? "" : `<label class="wd-l" for="wdRef">${esc(wayName(w.method))} Transfer No *</label><input type="text" id="wdRef" maxlength="60" autocomplete="off">`}` : ""}
      ${w.status === "hold" && isAdmin() ? `<label class="wd-l" for="wdNote">Release Reason</label><input type="text" id="wdNote" maxlength="200" autocomplete="off">` : w.status === "hold" ? `<p class="wd-next">The Director decides. No money is given now.</p>` : ""}
      ${w.status === "paid" && w.parts?.[0] ? `<div class="wd-files" data-files>${busy()}</div>` : ""}`;
    const b = (k, t, c = "", i = "") => `<button type="button" class="btn${c}" data-w="${k}">${i ? ic(i) + " " : ""}${t}</button>`;
    foot.innerHTML = w.status === "ready" ? (write ? b("cancel", "Cancel Withdrawal", " danger") + b("slip", "Print Slip", "", "print") + b("pay", cash ? "Paid" : "Transferred", " primary", "check") : b("end", "Close"))
      : w.status === "hold" ? (write ? b("cancel", "Cancel Withdrawal", " danger") : "") + b("end", "Close") + (isAdmin() ? b("free", "Release", " primary", "check") : "")
      : w.status === "paid" ? b("end", "Done", " primary", "check") : b("end", "Close");
    foot.classList.add("wd-foot");
    fillRefs(body).then(() => E.fillTrx(body)).catch(() => {});
    if (!cash) sentTo(w).then((x) => { const e = $("[data-to]", body); if (!e) return; if (x) e.innerHTML = `${esc(toLine(x))}<br>${esc(x.holder)}`; else e.closest("div").remove(); });
    const files = async () => {
      const x = w.parts[0], f = wdFiles(await E.attachmentsOf("payslip", x.slip), x.no), at = $("[data-files]", body); if (!at) return;
      at.innerHTML = rcptCard(x.slip, x.no, f.rcpt) + slipCard(x.slip, x.no, f.slip, () => printSlip(w, em)); E.bindDocCards(at, files);
    };
    if (w.status === "paid" && w.parts?.[0]) files();
    const on = (k, fn) => { const x = $(`[data-w="${k}"]`, foot); if (x) x.onclick = async () => { const all = $$("button", foot); all.forEach((y) => (y.disabled = true)); try { await fn(); } finally { all.forEach((y) => (y.disabled = false)); } }; };
    const call = async (fn, args, what) => { const { data, error } = await sb.rpc(fn, args); if (error) { fail364(error, what); return null; } return data; };
    on("end", () => { close(); onDone(w); });
    on("slip", () => printSlip(w, em));
    on("cancel", async () => {
      if (!(await E.confirmBox(`Cancel this withdrawal of <b>PHP ${esc(peso(w.amount))}</b>?<br><br>The money stays in the account.`, { ok: "Cancel Withdrawal", danger: true }))) return;
      const x = await call("salary_withdraw_cancel", { p_id: w.id, p_note: null }, "Could not cancel it"); if (x) { toast("Withdrawal cancelled."); close(); onDone(x); }
    });
    on("free", async () => {
      const note = $("#wdNote", body).value.trim(); if (note.length < 3) return toast("Write why it is released.", true);
      const x = await call("salary_withdraw_release", { p_id: w.id, p_note: note }, "Could not release it"); if (x) redraw(x);
    });
    on("pay", async () => {
      const ref = $("#wdRef", body)?.value.trim() || ""; if (!cash && !ref) return toast("Enter the transfer no.", true);
      const kept = [...body.childNodes]; let err = null, x = null;
      const names = ["EOID Verification", "Account Status", "Payment"];
      const ok = await wdLoading(body, "Paying", names, sb.rpc("salary_withdraw_pay", { p_id: w.id, p_signed: true, p_ref: ref }).then((r) => r, (e) => ({ error: e })).then(({ data, error }) => {
        err = error; x = data; const t = error ? error.message || "" : "", first = /EOID/.test(t);
        return [[0, !first, t], [0, !error ? data.status === "paid" : !first, (data?.checks || []).find((c) => c.key === "stop" && !c.ok)?.text || ""], [0, !error && data.status === "paid", first ? "" : t]];
      }));
      if (x) { if (ok) window.EO.sound?.("ok"); return redraw(x); }
      body.replaceChildren(...kept); fail364(err, "Could not save the payment");
    });
  }
  function openWithdrawal(w, em, onDone) {
    const m = E.modal("Withdraw Salary", `<div data-wb></div>`, `<span></span>`, { wide: true }), foot = $(".wfoot", m.el);
    drawWithdrawal(w, em, $("[data-wb]", m.el), foot, m.close, onDone);
  }
  async function payDialog(pre, onDone) {
    const [emps, bal, opens] = await Promise.all([sb.from("employees").select("*").order("employee_no"),
      readPay(sb.from("payslip_balances").select("*").neq("status", "paid").order("period_month")), readPay(sb.from("salary_withdrawals").select("*").in("status", ["ready", "hold"]))]);
    if (bal.missing) return toast("Server update 063 is missing.", true);
    if (opens.missing) return toast("Server update 364 is missing.", true);
    const open = bal.rows.filter((p) => !p.waiting); // 3.99.883: a salary that waits for the Director is not withdrawn
    const aside = new Map(); opens.rows.filter((w) => w.status === "ready").forEach((w) => w.parts.forEach((x) => aside.set(x.slip, (aside.get(x.slip) || 0) + num(x.amount))));
    const freeOf = (p) => num(p.balance) - (aside.get(p.id) || 0);
    const owe = new Map(); open.forEach((p) => owe.set(p.employee_id, (owe.get(p.employee_id) || 0) + freeOf(p)));
    const list = (emps.data || []).filter((e) => owe.has(e.id));
    if (!list.length) return bal.rows.length ? toast("Wait: the Director approves the salary first.") : toast("The accounts are empty. Issue the salary first.", true);
    const admin = isAdmin();
    let to = null, toOf = ""; // the saved GCash and bank account of the chosen employee (null: SQL 368 is not there)
    const toNow = () => to?.[toKind(way)], toOk = () => !toKind(way) || to === null || !!toNow();
    let way = WAYS[0][0], who = null, asked = 0; // who: the EOID checked live
    const m = E.modal("Withdraw Salary", `<div data-st="1">
      <div class="formgrid"><div class="fields wide">
        <label for="paEmp">From Account *</label><select id="paEmp"><option value="">— Choose the employee —</option>${list.map((e) => `<option value="${e.id}" ${pre?.employee?.id === e.id ? "selected" : ""}>${esc(fullName(e))} · PHP ${peso(owe.get(e.id))}</option>`).join("")}</select>
      </div></div>
      <div id="paSlips" class="pa-due"></div>
      <div class="formgrid"><div class="fields wide">
        <label for="paAmt">Amount *</label><input type="number" id="paAmt" min="0" step="0.01" inputmode="decimal" placeholder="0.00">
        <label>Method</label><div class="seg" id="paWay">${WAYS.map(([v, t], i) => `<button type="button" data-v="${v}" class="${i ? "" : "on"}">${t}</button>`).join("")}</div>
        <div id="paTo" class="ps-adv" aria-live="polite" hidden></div>
        <label for="paDate">Date</label><input type="date" id="paDate" value="${isoToday()}" max="${isoToday()}">
        <label for="paNotes">Notes</label><input type="text" id="paNotes" maxlength="200">
      </div></div>
      <fieldset class="opt pa-card"><legend>${admin ? "EOID or ID Card *" : "Scan the ID Card *"}</legend>
        <div class="pa-find"><input type="text" id="paCode" placeholder="${admin ? "Type the EOID" : "Scan with the USB scanner here"}" aria-label="EOID" autocomplete="off" autocapitalize="characters" spellcheck="false"><button type="button" class="btn" id="paFind">${ic("search")} Check</button><button type="button" class="btn" id="paScan">${ic("scan")} Scan</button></div>
        <div id="paCard" aria-live="polite"></div></fieldset></div>
      <div data-st="2" hidden></div>`,
      `<button type="button" class="btn" data-x>Cancel</button><button type="button" class="btn primary" data-save disabled>Next ${ic("next")}</button>`, { wide: true });
    const d = m.el, el = $("#paCard", d);
    const emp = () => list.find((e) => e.id === $("#paEmp", d).value), due = () => owe.get(emp()?.id) || 0;
    const openOf = () => opens.rows.find((w) => w.employee_id === emp()?.id);
    const whoOk = () => !!who?.found && who.employee_id === emp()?.id && (admin ? who.state === "VALID" || who.closing : who.state === "VALID" && who.scanned);
    const ready = () => { $("[data-save]", d).disabled = !(emp() && due() > 0 && !openOf() && whoOk() && toOk()); };
    const note = (t, c = "") => { el.innerHTML = `<div class="pa-res ${c}">${t}</div>`; };
    const showWho = () => {
      const e = emp();
      if (!who) note(admin ? "Type the EOID or scan the back of the ID card. Without a valid EOID there is no withdrawal." : "Scan the back of the ID card. Without a valid EOID there is no withdrawal.");
      else if (!who.found) note("✖ This EOID was not found.", "bad");
      else {
        const mine = !e || who.employee_id === e.id, ok = mine && (who.state === "VALID" || (admin && who.closing)), last = ok && who.closing;
        el.innerHTML = `<div class="pa-who${ok && !last ? "" : " bad"}"><div class="pa-ph"><span>${esc(String(who.name || "").split(" ").filter(Boolean).map((x) => x[0]).filter((x, i, a) => !i || i === a.length - 1).join(""))}</span></div>
          <div class="pa-wt"><b>${esc(who.name)}</b><span>${esc(who.position || "")}</span><span class="mono">${esc(E.eoShort(who.eoid))}</span></div><strong class="pa-v">${ic(last ? "lock" : ok ? "check" : "x")} ${esc(!mine ? "NOT THIS ACCOUNT" : last ? "BLACKLISTED" : who.state)}</strong>
          <div class="pa-sg"><small>Signature</small><div></div></div>
          <div class="pa-live">${last ? "Blacklisted. The full amount is withdrawn one time, by the Director." : ok ? `Checked live ${esc(E.dateTime(new Date().toISOString()))}` : mine ? "No withdrawal. The salary can still be issued." : `This is the EOID of ${esc(who.name)}. Choose that account, or check the EOID.`}</div></div>`;
        const x = (emps.data || []).find((y) => y.id === who.employee_id), at = asked;
        if (x?.photo_path) E.signedUrl(x.photo_path, 600).then((u) => { const b = $(".pa-ph", el); if (u && b && at === asked) b.innerHTML = `<img src="${esc(u)}" alt="Photo of ${esc(who.name)}">`; }, () => {});
        if (x) Promise.resolve(E.empSignature?.(x)).catch(() => "").then((u) => { const b = $(".pa-sg > div", el); if (b && at === asked) b.innerHTML = u ? `<img src="${esc(u)}" alt="Signature of ${esc(who.name)}">` : `<em>No signature yet</em>`; });
      }
      ready();
    };
    const drawTo = () => {
      const box = $("#paTo", d), k = toKind(way), e = emp(), a = toNow(); ready();
      box.hidden = !k || !e || to === null; if (box.hidden) return;
      box.innerHTML = a ? toBox(way, a) : `<b class="ps-adv-h">${ic("lock")} ${toName(way)} Account</b><div><span>No ${toName(way) === "GCash" ? "GCash" : "bank"} account is saved.</span><button type="button" class="btn small" data-addto>${ic("plus")} Add</button></div>`;
      const add = $("[data-addto]", box); if (add) add.onclick = () => { if (E.payAccountDialog) E.payAccountDialog(e, () => loadTo(), k); else { m.close(); location.hash = "employee/" + e.id; } };
    };
    const loadTo = async () => { const e = emp(), id = e?.id || ""; toOf = id; to = null; drawTo(); if (!id) return; const x = await savedTo(id); if (toOf !== id) return; to = x; drawTo(); };
    const check = async (code) => {
      code = String(code || "").trim(); if (!code) { who = null; asked++; return showWho(); }
      const at = ++asked; who = null; ready(); note(`${busy("Checking the EOID")}`);
      const { data, error } = await sb.rpc("salary_eoid", { p_code: code }).then((r) => r, (e) => ({ error: e }));
      if (at !== asked) return;
      if (error) { note("✖ Cannot check right now. Try again.", "bad"); return fail364(error, "Could not check the EOID"); }
      who = { ...data, code }; if (who.found && /\|/.test(code)) $("#paCode", d).value = E.eoShort(who.eoid); // the code of the card is not shown
      showWho();
    };
    const drawSlips = () => {
      const e = emp(), w = openOf();
      $("#paSlips", d).innerHTML = e ? `<div class="pa-total"><small>${aside.size && w?.status === "ready" ? "Can Be Withdrawn" : "Account Balance"}</small><b>PHP ${peso(due())}</b></div>${w ? `<div class="pa-res bad pa-openw"><span>A withdrawal of PHP ${peso(w.amount)} is ${w.status === "hold" ? "on hold" : "not paid yet"}.</span><button type="button" class="btn small" data-openw>Open</button></div>` : ""}<div id="paSplit" class="pa-split"></div>` : "";
      if ($("[data-openw]", d)) $("[data-openw]", d).onclick = () => { m.close(); openWithdrawal(w, e, onDone); };
      $("#paAmt", d).value = e ? due() : ""; $("#paAmt", d).readOnly = !!e && blackOf(e); // blacklisted: the full amount only
      amount(); showWho();
    };
    const amount = () => { const x = $("#paSplit", d); if (x) x.innerHTML = num($("#paAmt", d).value) > due() + 0.001 ? `<b class="neg">Only PHP ${peso(due())} can be withdrawn.</b>` : ""; };
    $("#paEmp", d).onchange = () => { drawSlips(); loadTo(); }; $("#paAmt", d).oninput = amount;
    const code = $("#paCode", d); let soon = 0;
    $("#paScan", d).onclick = () => E.scanDialog((t) => { code.value = ""; check(t); }, { title: "Scan ID Card", hint: "Point the camera at the QR code on the back of the ID card." });
    $("#paFind", d).onclick = () => check(code.value);
    code.oninput = () => { clearTimeout(soon); who = null; asked++; ready(); el.innerHTML = ""; if (/^(EOID)?[-\s]?20\d\d[-\s]?\d{2,}$/i.test(code.value.trim())) soon = setTimeout(() => check(code.value), 700); };
    code.onkeydown = (ev) => { if (ev.key === "Enter") { ev.preventDefault(); clearTimeout(soon); check(code.value); } };
    let step = 1;
    $$("#paWay button", d).forEach((b) => (b.onclick = () => { way = b.dataset.v; drawTo(); $$("#paWay button", d).forEach((x) => x.classList.toggle("on", x === b)); }));
    drawSlips(); loadTo();
    const save = $("[data-save]", d), back = $("[data-x]", d), two = $("[data-st='2']", d), foot = save.parentElement;
    const go = (n) => { step = n; $("[data-st='1']", d).hidden = n !== 1; two.hidden = n === 1; back.textContent = n === 1 ? "Cancel" : "Back"; save.hidden = false; save.innerHTML = n === 1 ? `Next ${ic("next")}` : `${ic("check")} Withdraw Now`; };
    back.onclick = () => (step === 2 ? go(1) : m.close());
    save.onclick = async () => {
      const e = emp(), amt = Math.round(num($("#paAmt", d).value) * 100) / 100, total = due();
      if (!(amt > 0)) return toast("Enter the amount.", true);
      if (amt > total + 0.001) return toast(`Only PHP ${peso(total)} can be withdrawn.`, true);
      if (!whoOk()) return toast("Check the EOID first.", true);
      if (!toOk()) return toast(`Add the ${toName(way) === "GCash" ? "GCash" : "bank"} account first.`, true);
      const date = $("#paDate", d).value || isoToday();
      if (step === 1) {
        two.innerHTML = `<div class="wd-amt"><small>Withdraw</small><b>PHP ${peso(amt)}</b></div>${wdList([["Account Name", fullName(e)], ["Account No", saNo(e)], ["EOID", `${who.closing ? "BLACKLISTED" : who.state} · ${who.scanned ? "card scanned" : "checked"}`], ["Method", wayName(way)], toKind(way) && toNow() && ["Send To", `${esc(toLine(toNow()))}<br>${esc(toNow().holder)}`, "trx"], ["Date", mdy(date)], ["Account Balance", `PHP ${peso(total)}`], ["Balance After", `PHP ${peso(total - amt)}`, "tot"]])}`;
        return go(2);
      }
      save.hidden = true; back.disabled = true;
      let w = null, err = null;
      await wdLoading(two, "Checking the withdrawal", Object.values(WD_CHECKS), sb.rpc("salary_withdraw", { p_employee: e.id, p_amount: amt, p_date: date, p_method: way, p_notes: $("#paNotes", d).value.trim(), p_eoid: who.code }).then((r) => r, (x) => ({ error: x })).then(({ data, error }) => {
        err = error; w = data;
        return error ? [[0, false, error.message]] : Object.keys(WD_CHECKS).map((k) => { const c = data.checks.find((x) => x.key === k) || { ok: true }; return [k, c.ok, c.text]; });
      }));
      back.disabled = false;
      if (err) { go(1); return fail364(err, "No withdrawal was made"); }
      drawWithdrawal(w, e, two, foot, m.close, onDone);
    };
  }
  // ---------- 3.99.916 (SQL 366): VERIFIED locks a transaction for everybody; before it the Director edits, after it a correction ----------
  async function verifyTrx(ids, onDone, unsigned = false) {
    if (!(await E.confirmBox(`<b>${ids.length > 1 ? `Verify ${ids.length} transactions?` : "Verify this transaction?"}</b><br><br>After this nobody can edit or delete ${ids.length > 1 ? "them" : "it"}, you too. A mistake is fixed with a new credit or debit.${unsigned ? "<br><br>The signed slip is not uploaded yet." : ""}`, { ok: "Verify" }))) return;
    const { error } = await sb.rpc("salary_verify", { p_ids: ids });
    if (error) return fail366(error, "Could not verify it");
    toast("Verified and locked."); onDone();
  }
  const fail366 = (error, what) => fail(error, /salary_(verify|edit|correct)/.test(error.message || "") && /find|exist/i.test(error.message) ? "Server update 366 is missing" : what);
  function editWithdrawal(x, w, onDone) {
    const was = String(w?.method || x.method || "").toUpperCase(); let way = (WAYS.find((y) => y[0].toUpperCase() === was) || (/BANK|TRANSFER/.test(was) ? WAYS[2] : WAYS[0]))[0];
    const m = E.modal(`Edit Withdrawal ${x.payment_no}`, `<div data-f><div class="formgrid"><div class="fields wide">
        <label for="ewAmt">Amount *</label><input type="number" id="ewAmt" min="0" step="0.01" inputmode="decimal" value="${num(w?.amount ?? x.amount)}">
        <label>Method</label><div class="seg" id="ewWay">${WAYS.map(([v, t]) => `<button type="button" data-v="${v}" class="${v === way ? "on" : ""}">${t}</button>`).join("")}</div>
        <label for="ewRef">GCash or Bank Transfer No</label><input type="text" id="ewRef" maxlength="60" autocomplete="off" value="${esc(x.reference_no || "")}">
        <label for="ewDate">Date</label><input type="date" id="ewDate" value="${esc(x.pay_date)}" max="${isoToday()}">
        <label for="ewNotes">Notes</label><input type="text" id="ewNotes" maxlength="200" value="${esc(w ? w.notes || "" : x.notes || "")}">
        <label for="ewWhy">Reason *</label><input type="text" id="ewWhy" maxlength="200" autocomplete="off"></div></div>
        <p class="wd-next">The checks run again. With another amount the employee signs a new slip.</p></div><div data-l hidden></div>`,
      `<button type="button" class="btn" data-x>Cancel</button><button type="button" class="btn primary" data-save>${ic("check")} Save Changes</button>`, { wide: true });
    const d = m.el, ref = () => { $("#ewRef", d).disabled = way === "Cash"; };
    $$("#ewWay button", d).forEach((b) => (b.onclick = () => { way = b.dataset.v; $$("#ewWay button", d).forEach((y) => y.classList.toggle("on", y === b)); ref(); })); ref();
    $("[data-x]", d).onclick = m.close;
    $("[data-save]", d).onclick = async () => {
      const amt = num($("#ewAmt", d).value), why = $("#ewWhy", d).value.trim();
      if (!(amt > 0)) return toast("Enter the amount.", true);
      if (way !== "Cash" && !$("#ewRef", d).value.trim()) return toast("Enter the transfer no.", true);
      if (why.length < 3) return toast("Write why it is changed.", true);
      const form = $("[data-f]", d), load = $("[data-l]", d), bs = $$(".wfoot button", d); form.hidden = true; load.hidden = false; bs.forEach((b) => (b.disabled = true));
      let err = null, slip = null;
      const ok = await wdLoading(load, "Checking the change", ["EOID Verification", "Account Status", "Account Balance", "Account Records"], sb.rpc("salary_edit_debit", { p_id: x.id, p_amount: amt, p_date: $("#ewDate", d).value || isoToday(), p_method: way, p_ref: $("#ewRef", d).value.trim(), p_notes: $("#ewNotes", d).value.trim(), p_reason: why }).then((r) => r, (e) => ({ error: e })).then(({ data, error }) => {
        err = error; slip = data; const t = error ? error.message || "" : "", at = !error ? 9 : /EOID/.test(t) ? 0 : /can be withdrawn/.test(t) ? 2 : /hold|froz|block|blacklist|employee is/i.test(t) ? 1 : 3;
        return [0, 1, 2, 3].map((i) => [i, i < at, i === at ? t : ""]);
      }));
      if (ok) { m.close(); toast("Saved."); return onDone(slip); }
      form.hidden = false; load.hidden = true; bs.forEach((b) => (b.disabled = false)); fail366(err, "Could not change the withdrawal");
    };
  }
  function correctTrx(x, no, debitOf, onDone) {
    const m = E.modal(`Correction of ${no}`, `<div class="seg" id="ctKind"><button type="button" class="on" data-k="debit">Debit −</button><button type="button" data-k="credit">Credit +</button></div><p class="wd-next" id="ctSay"></p>
      <label class="wd-l" for="ctAmt">Amount *</label><input type="number" id="ctAmt" min="0" step="0.01" inputmode="decimal" placeholder="0.00"><label class="wd-l" for="ctWhy">Reason *</label><input type="text" id="ctWhy" maxlength="200" autocomplete="off">`,
      `<button type="button" class="btn" data-x>Cancel</button><button type="button" class="btn primary" data-save>${ic("check")} Save Correction</button>`);
    const d = m.el; let kind = "debit";
    const say = () => { $("#ctSay", d).textContent = kind === "debit" ? `${debitOf ? "The employee got more than written." : "The salary was too much."} The amount goes off the account. What is not there goes off the next salary.` : `${debitOf ? "The employee got less than written." : "The salary was too small."} The amount goes into the account.`; };
    $$("#ctKind button", d).forEach((b) => (b.onclick = () => { kind = b.dataset.k; $$("#ctKind button", d).forEach((y) => y.classList.toggle("on", y === b)); say(); })); say();
    $("[data-x]", d).onclick = m.close;
    $("[data-save]", d).onclick = async (ev) => {
      const amt = num($("#ctAmt", d).value), why = $("#ctWhy", d).value.trim(), b = ev.currentTarget;
      if (!(amt > 0)) return toast("Enter the amount.", true);
      if (why.length < 3) return toast("Write what was wrong.", true);
      b.disabled = true; const { data, error } = await sb.rpc("salary_correct", { p_of: x.id, p_kind: kind, p_amount: amt, p_reason: why }); b.disabled = false;
      if (error) return fail366(error, "Could not save the correction");
      const later = kind === "debit" ? num(data.amount) - num(data.taken) : 0;
      m.close(); toast(later > 0 ? `Saved. PHP ${peso(later)} goes off the next salary.` : "Correction saved."); onDone();
    };
  }
  // an account held by hand before 3.99.918 is released; a new hold is made by freezing the EOID
  async function releaseHold(em, hold, onDone) {
    if (!(await E.confirmBox(`<b>Release the account of ${esc(fullName(em))}?</b><br><br>On hold: ${esc(hold.reason)}`, { ok: "Release" }))) return;
    const { error } = await sb.rpc("salary_account_hold", { p_employee: em.id, p_hold: false, p_reason: "" });
    if (error) return fail364(error, "Could not release it");
    toast("Account released."); onDone();
  }
  // the whole salary account of an employee, for the balance before and after a withdrawal
  async function accountOf(id) {
    const [a, b] = await Promise.all([sb.from("payslips").select("*").eq("employee_id", id), readPay(sb.from("salary_payments").select("*").eq("employee_id", id))]);
    return { slips: a.data || [], rows: salaryAccount(a.data || [], b.rows) };
  }

  // 3.99.523: THE PAYSLIP IN THE COLLECTION VOUCHER STYLE (updated): one half-page copy laid out like an official receipt: the
  // company and the PAID / UNPAID stamp, PAYSLIP and the month, the details in 2 columns with the QR, earnings and deductions
  // side by side, NOTHING FOLLOWS, the net salary in words and in figures, paid / unpaid, who prepared it and the barcode.
  // slipTwo: EMPLOYEE COPY and OFFICE COPY on one Letter page (8.5 × 11 in, 3.99.841), with no cut line: the same in the print and the PDF.
  // 3.99.935: VALIDATION (EMON HASAN), the same box on the withdrawal slip and the salary credit: what the system has of this transaction
  const timeOf = (at) => (/T|:/.test(at || "") ? esc(E.dateTime(at).replace(mdy(at), "").trim()) : "");
  const validBox = (rows, cls = "") => `<div class="wv${cls}"><b class="wv-h">VALIDATION</b><dl>${rows.filter((x) => x[1]).map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join("")}</dl></div>`;
  function slipVoucher(p, pays, ref = "", state = "") {
    const em = p.employees || {}, legacy = !p.issued_at;
    const title = { advance: "ADVANCE CREDIT", bonus: "BONUS CREDIT" }[p.pay_type] || "SALARY CREDIT";
    const allEarn = [["Basic Pay", p.basic_pay], ["Allowances", p.allowances], ["Overtime Pay", p.overtime_pay], ["Bonus", p.bonus], ["Advance Given", p.advance_amount]];
    const sss = num(p.sss_deduction), sssNo = p.sss_no || em.sss_no || "";
    const allDed = [["Advance Deduction", p.advance_deduction], ["SSS Contribution", sss], [`Other Deductions${p.deduction_note ? " (" + p.deduction_note + ")" : ""}`, num(p.other_deductions) - sss]];
    // Both sides get the same number of lines (0.00 where nothing was paid or taken), so the two totals stand on one line with no gap.
    const has = (x) => num(x[1]) > 0, lines = Math.max(1, allEarn.filter(has).length, allDed.filter(has).length);
    const fill = (all) => { let free = lines - all.filter(has).length; return all.filter((x) => has(x) || free-- > 0); };
    const earn = fill(allEarn), ded = lines > 1 || allDed.some(has) ? fill(allDed) : [];
    const gross = earn.reduce((s, x) => s + num(x[1]), 0), less = ded.reduce((s, x) => s + num(x[1]), 0);
    const st = legacy || p.status === "paid" ? ["paid", "WITHDRAWN", legacy ? mdy(p.pay_date) : "IN FULL"] : p.status === "partial" ? ["paid", "IN ACCOUNT", `PHP ${peso(p.balance)} DUE`] : p.status === "waiting" ? ["unpaid", "WAITING", "NOT APPROVED YET"] : ["paid", "IN ACCOUNT", `PHP ${peso(p.balance)}`];
    // Two full columns of 4, the long values at the left. The month is in the title already: a line here only without an SSS number.
    const fields = [["Salary No", p.payslip_no], [legacy ? "Pay Date" : "Issue Date", mdy(p.pay_date)], ["Employee", fullName(em)], ["Employee No", em.employee_no],
      ["Position", String(em.position || "").toUpperCase()], sssNo ? ["SSS No", sssNo] : ["For Month", monthText(p.period_month)], ["Issued By", p.created_by_name], saNo(em) ? ["Account No", saNo(em)] : ["TRX ID", "", "", p.id]];
    const f = (x) => `<span>${esc(x[0])}</span><b class="${x[2] || ""}"${x[3] ? ` data-trx="${esc(x[3])}"` : ""}>${esc(x[1] || "—")}</b>`;
    const rows = (list, none) => (list.length ? list.map(([k, v]) => `<tr><td>${esc(k)}</td><td class="num">${peso(v)}</td></tr>`).join("") : `<tr><td>${none}</td><td class="num">0.00</td></tr>`) + "<tr><td>&nbsp;</td><td></td></tr>".repeat(lines - Math.max(1, list.length));
    const last = (pays || []).slice(-1)[0];
    const prep = E.stampOf ? E.stampOf(p.created_by, p.created_by_name || "") : { name: p.created_by_name || "" };
    return `<div class="cvr psv${lines + (p.notes ? 1 : 0) > 3 ? " long" : ""}">
      <div class="cvr-head"><div class="cvr-co">${E.logoHtml("cvr-logo")}<div><b>${esc(C.company.name)}</b><small class="tag">${esc(C.company.tagline || "")}</small>
        <small>${esc(C.company.address.join(", "))} · ${esc(C.company.email)}${E.siteText()}</small></div></div>
        <div class="cvr-stamp ink-stamp ${st[0]}"><b>${st[0] === "paid" ? `<svg class="st-ck" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12.5l5 5L20 6.5" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"/></svg>` : ""}${st[1]}</b><small>${esc(st[2])}</small></div></div>
      <div class="cvr-title">${esc(title)}</div><div class="cvr-sub">${["advance", "bonus"].includes(p.pay_type) ? "" : "SALARY "}FOR ${esc(monthText(p.period_month))}</div>
      <div class="cvr-dash"></div>
      <div class="cvr-main"><div class="cvr-f two">${fields.map(f).join("")}</div>
        <div class="cvr-qr"><img src="${E.qrDataUrl("EMONPS|" + p.payslip_no)}" alt="Salary QR code"><small>${esc(p.payslip_no)}</small></div></div>
      <div class="cvr-dot"></div>
      <div class="psv-cols"><table class="cvr-tbl"><thead><tr><th>EARNINGS</th><th class="num">PHP</th></tr></thead><tbody>${rows(earn, "None")}<tr class="sub"><td>TOTAL EARNINGS</td><td class="num">${peso(gross)}</td></tr></tbody></table>
        <table class="cvr-tbl"><thead><tr><th>DEDUCTIONS</th><th class="num">PHP</th></tr></thead><tbody>${rows(ded, "None")}<tr class="sub"><td>TOTAL DEDUCTIONS</td><td class="num">${peso(less)}</td></tr></tbody></table></div>
      ${p.days ? `<div class="psv-paid psv-days"><span>DAYS OF RECORD FOUND <b>${daysText(p.days).toUpperCase()}</b></span><span>WORKED <b>${p.days.worked}</b></span>${p.days.norecord ? `<span>NO RECORD <b>${p.days.norecord}</b></span>` : ""}<span>DAY OFF <b>${p.days.off}</b></span>${p.days.none ? `<span>NOT ASSIGNED <b>${p.days.none}</b></span>` : ""}${p.days.full ? "" : `<span>UNTIL <b>${esc(mdy(p.days.until))}</b></span>`}</div>` : ""}
      <div class="cvr-nf">************************ NOTHING FOLLOWS ************************</div>
      <div class="cvr-bottom"><div class="cvr-words">${esc(words(p.net_pay))}</div><div class="cvr-total"><span>${["advance", "bonus"].includes(p.pay_type) ? "AMOUNT" : "NET SALARY"}: PHP</span><b>${peso(p.net_pay)}</b></div></div>
      ${legacy ? "" : `<div class="psv-paid"><span>WITHDRAWN <b>PHP ${peso(p.paid)}</b></span><span>DUE <b>PHP ${peso(p.balance)}</b></span>${last ? `<span>LAST WITHDRAWAL <b>${esc(last.payment_no)} · ${esc(mdy(last.pay_date))}${last.card_no ? " · ID ✔" : ""}</b></span>` : ""}</div>`}
      ${p.notes ? `<div class="psv-note">NOTES: ${esc(p.notes)}</div>` : ""}
      ${validBox([["TRX ID", trxCell(p)], ["Reference", esc(ref)], ["Status", state], ["Date", esc(mdy(p.issued_at || p.pay_date))], ["Time", timeOf(p.issued_at)], ["Amount", `PHP ${peso(p.net_pay)}`]], " wv3")}
      <div class="cvr-sign"><!-- 3.99.841: nothing of the employee here: the payslip is issued before the payment (EMON HASAN) --><div class="cvr-bar"><img src="${E.pdf417DataUrl("EMONPS|" + p.payslip_no)}" alt="Salary barcode"><small>${esc(p.payslip_no)}</small></div><div><i></i><b>${prep?.name ? E.stampHtml(prep) : esc(p.created_by_name || "")}</b><small>PREPARED BY</small></div></div>
      <div class="cvr-foot"><div class="cvr-note">Scan the code to check this paper.<br>Printed ${esc(E.dateTime(new Date().toISOString()))}${S.profile?.full_name ? ` by ${esc(S.profile.full_name)}` : ""}</div><i class="cvr-wd"></i></div>
    </div>`;
  }
  const slipTwo = (p, pays, ref, state) => `<div class="cv2 ps2">${["EMPLOYEE COPY", "OFFICE COPY"].map((c) => `<div class="cv2-half"><span class="cv2-tag">${c}</span>${slipVoucher(p, pays, ref, state)}</div>`).join("")}</div>`;
  // THE WITHDRAWAL SLIP of one salary payment (3.99.913, before: Salary Payment Receipt), A5. No signature is printed (3.99.844):
  // an empty place above both names, for the signature by hand or the seal (EMON HASAN). acct: the whole account (accountOf);
  // the balance before and after is the one of the Account Statement, also when the slip is printed again later
  function receiptPage(p, x, acct = [], ref = "", state = "") {
    const em = p.employees, line = acct.find((r) => r.pay?.id === x.id);
    const who = E.stampOf ? E.stampOf(x.created_by, x.created_by_name || "") : { name: x.created_by_name || "" }, c = E.cell;
    const notes = String(x.notes || "").replace(/(^| · )Paid by the Director without the ID card\.?$/i, ""); // said by the proof line
    // both names at the foot: one line each, in the same size, as large as the longer one allows
    const nm = Math.min(9, Math.floor(2500 / Math.max(fullName(em).length, String(who.name || "").length, 1)) / 10);
    const fix = isFixPay(x), title = fix ? "CORRECTION SLIP" : isSys(x) ? "ID CARD FEE SLIP" : "WITHDRAWAL SLIP";
    return `${E.printHead(title, `<img src="${E.pdf417DataUrl(`EMONPS|${p.payslip_no}|${x.payment_no}`)}" alt="" class="ph-bar"><div class="mono">${esc(x.payment_no)}</div>`)}
      ${E.box("Account", `<div class="pgrid2">${c("Account Name", fullName(em), "hl")}${c("Account No", saNo(em))}</div>
        <div class="prow3">${ref ? c("Reference", ref) : c("Position", em.position)}${c("Withdrawal No", x.payment_no)}${c("Date", mdy(x.pay_date))}</div>
        <div class="prow3">${c("Method", [x.method, x.reference_no].filter(Boolean).join(" · "))}${c("Salary Month", monthText(p.period_month))}${line ? c("Balance Before (PHP)", peso(line.balance + line.minus)) : c("Salary No", p.payslip_no)}</div>`)}
      <div class="net-print"><span>${isSys(x) ? "AMOUNT DEDUCTED" : "AMOUNT WITHDRAWN"}</span><b>PHP ${peso(x.amount)}</b></div>
      <div class="sr-words">${esc(words(x.amount))}</div>
      ${line ? `<div class="sr-left"><span>BALANCE AFTER</span><b>PHP ${peso(line.balance)}</b></div>` : ""}
      ${notes ? `<div class="sr-note">${esc(notes)}</div>` : ""}
      ${validBox([["TRX ID", trxCell(x)], ["Date", esc(mdy(x.created_at || x.pay_date))], ["EOID", isSys(x) ? "" : x.card_no ? "VALID" : "NOT SCANNED"], ["Time", timeOf(x.created_at)], ["Amount", `PHP ${peso(x.amount)}`], ["Status", state]])}
      <div class="sys-end sr-end" style="--nm:${nm}pt"><div class="sr-to"><i></i>${E.stampHtml({ name: fullName(em), eoid: em.employee_no })}<small>${isSys(x) ? "EMPLOYEE" : "RECEIVED BY"}</small></div><div class="sys-code"></div>
        <div class="sr-by"><i></i>${E.stampHtml({ ...who, eoid: who.eoid || "\u00a0" })}<small>${isSys(x) ? "PREPARED BY" : "RELEASED BY"}</small></div></div>`;
  }
  // 3.99.914: THE WITHDRAWAL SLIP OF SQL 364 (A5), printed BEFORE the money is given. The EOID is never printed on it: the Director writes
  // it by hand in its empty place. VALIDATION: what the server checked, in the typewriter letters of the portal's validation. The
  // employee signs, gets the money, and the signed slip is uploaded. 3.99.917: EOID only VALID, no line of the checks, and how it is paid
  // (CASH, GCASH, BANK) large under the barcode in place of the hidden name (his marks)
  function slipPage(w, em, to = null, ref = "", state = "") {
    const c = E.cell, who = E.stampOf ? E.stampOf(w.created_by, w.created_by_name || "") : { name: w.created_by_name || "" }, nos = wdNos(w), left = num(w.balance_before) - num(w.amount);
    const nm = Math.min(9, Math.floor(2500 / Math.max(fullName(em).length, String(who.name || "").length, 1)) / 10), months = (w.parts || []).map((x) => monthText(x.month).replace(MONTH3, (w.parts.length > 1 ? "$1" : "$&")));
    return `${E.printHead("WITHDRAWAL SLIP", `<img src="${E.pdf417DataUrl(`EMONPS|${nos[0]}|${nos[0]}`)}" alt="" class="ph-bar"><div class="mono">${esc(nos[0])}</div>`)}
      ${E.box("Account", `<div class="pgrid2">${c("Account Name", fullName(em), "hl")}<div class="pcell wv-eoid"><div class="pl">EOID (write by hand)</div><div class="wv-line"></div></div></div>
        <div class="prow3">${c("Withdrawal No", nos.map((x, i) => (i ? x.split("-").pop() : x)).join(", "))}${c("Date", mdy(w.pay_date))}${c("Method", [to?.bank || w.method, String(to?.number || "").replace(/[ -]/g, (x) => (x === " " ? "\u00a0" : "\u2011")) || w.reference_no].filter(Boolean).join(" · "))}</div>
        <div class="prow3">${c("Salary Month", months.join(", "))}${c("Balance Before (PHP)", peso(w.balance_before))}${c("Balance After (PHP)", peso(left))}</div>`)}
      <div class="net-print"><span>AMOUNT TO WITHDRAW</span><b>PHP ${peso(w.amount)}</b></div>
      <div class="sr-words">${esc(words(w.amount))}</div>
      ${validBox([["TRX ID", trxCell(w)], ["Date", esc(mdy(w.created_at))], ["EOID", /Blacklisted/.test((w.checks.find((x) => x.key === "eoid") || {}).text || "") ? "CLOSING" : "VALID"], ["Time", timeOf(w.created_at)], ["Amount", `PHP ${peso(w.amount)}`], ["By", esc(w.created_by_name || "")], ["Reference", esc(ref)], ["Status", state]])}
      <div class="sys-end sr-end" style="--nm:${nm}pt"><div class="sr-to"><i></i>${E.stampHtml({ name: fullName(em), eoid: "\u00a0" })}<small>RECEIVED BY</small></div><div class="sys-code"><b class="wv-way">${esc(wayName(w.method).toUpperCase())}</b></div>
        <div class="sr-by"><i></i>${E.stampHtml({ ...who, eoid: who.eoid || "\u00a0" })}<small>RELEASED BY</small></div></div>`;
  }
  // 3.99.919: ONE TRANSACTION LIKE IN A BANK APP (EMON HASAN): the amount, its kind and status on top; how the amount came; the details;
  // who issued it; the signed document; the withdrawals. Edit, Correction and Delete are together behind More. payId: the same page
  // for one withdrawal of that salary (#payslip/<salary>/<withdrawal>)
  V.payslip = async (id, payId = "") => {
    E.shell("payslip", payId ? "Withdrawal" : "Salary Credit", busy());
    $(".band")?.classList.add("tx-band");
    const here = E.stillHere();
    const [{ data: p0 }, att, bal, pays] = await Promise.all([sb.from("payslips").select("*, employees(*)").eq("id", id).maybeSingle(), E.attachmentsOf("payslip", id),
      readPay(sb.from("payslip_balances").select("*").eq("id", id)), readPay(sb.from("salary_payments").select("*").eq("payslip_id", id).order("pay_date").order("created_at"))]);
    if (!here()) return; // 3.35: not drawn over the page the person went to
    if (!p0) { $("#main").innerHTML = `<div class="empty">Salary not found. <a href="#profile">Back</a></div>`; return; }
    const p = { ...withBalance([p0], bal)[0], employees: p0.employees };
    E.loadSigners?.([p0.created_by, ...((pays?.rows || pays?.data || []).map((x) => x.created_by))]); // 3.99.168: their signatures, for the prints
    p.days = (await daysOf([id]))[id]; // 3.99.921: also on the printed salary credit
    const em = p.employees || {}; // (a payslip whose employee is gone still opens)
    const [acct, wds, cuts] = em.id ? await Promise.all([accountOf(em.id).then((a) => a.rows), !pays.rows.length ? [] : readPay(sb.from("salary_withdrawals").select("*").eq("employee_id", em.id).eq("status", "paid")).then((r) => r.rows),
      p0.pay_type === "advance" || num(p0.advance_deduction) > 0 ? readPay(sb.from("salary_advance_cuts").select("*").eq(p0.pay_type === "advance" ? "advance_id" : "salary_id", p0.id).order("made_at")).then((r) => r.rows) : [], loadAcc(em.id)]) : [[], [], []];
    const cutOf = new Map((acct.length && cuts.length ? acct.filter((r) => r.slip).map((r) => [r.slip.id, r.slip]) : []));
    const wdOf = (x) => wds.find((w) => w.parts.some((y) => y.payment === x.id)); // one slip for all the payments of one withdrawal; it is kept with its first salary
    const [marks, edits] = p0.issued_at && em.id ? await Promise.all([readPay(sb.from("salary_marks").select("*").eq("employee_id", em.id)), E.hasModule("employees") ? readPay(sb.from("salary_edits").select("*").eq("employee_id", em.id).order("edited_at")) : { rows: [] }]) : [{ rows: [], missing: true }, { rows: [] }];
    const refs = await moneyRefs([p.id, ...pays.rows.map((x) => x.id)]);
    if (!here()) return;
    const markOf = (x) => marks.rows.find((y) => y.record_id === x.id);
    const editsOf = edits.rows.filter((y) => y.record_id === p.id || pays.rows.some((x) => x.id === y.record_id || wdOf(x)?.id === y.record_id)), sumOf = (y) => (Array.isArray(y) ? y.reduce((t, z) => t + num(z.amount), 0) : num(y.net_pay));
    // 3.67: an employee's OWN payslip shows its amounts (screen and print) also without "13 See Balances & History"
    if (S.hideMoney && em?.profile_id && em.profile_id === S.profile?.id) {
      S.hideMoney = false;
      addEventListener("hashchange", () => { S.hideMoney = !!S.hideMoneyBase; }, { once: true });
    }
    const hr = E.hasModule("employees");
    const signedOf = (x) => wdFiles(att, x.payment_no).slip, rcptOf = (x) => wdFiles(att, x.payment_no).rcpt;
    const pay = payId ? pays.rows.find((x) => x.id === payId) : null, mark = markOf(pay || p);
    const other = (x) => { const w = wdOf(x); return w && w.parts[0].slip !== p.id ? w : null; };
    const sss = num(p.sss_deduction), plus = [[isFix(p) ? "Correction" : p.pay_type === "other" ? "Amount" : "Basic Pay", p.basic_pay], ["Allowances", p.allowances], ["Overtime Pay", p.overtime_pay], ["Bonus", p.bonus], ["Advance", p.advance_amount]].filter((x) => num(x[1]) > 0),
      less = [["Advance Deduction", num(p.advance_deduction) - cuts.reduce((t, x) => t + num(x.amount), 0) * (p.pay_type === "salary" ? 1 : 0)], ["SSS Contribution", sss], [`Other Deductions${p.deduction_note ? ` (${p.deduction_note})` : ""}`, num(p.other_deductions) - sss]].filter((x) => num(x[1]) > 0);
    // a card of lines: [the word, what stands there (html), class]
    const kv = (rows) => `<dl class="tx-kv">${rows.filter((x) => x && x[1]).map(([k, v, c]) => `<div${c ? ` class="${c}"` : ""}><dt>${esc(k)}</dt><dd>${v}</dd></div>`).join("")}</dl>`;
    const card = (title, html) => `<section class="tx-card"><h3>${title}</h3>${html}</section>`, php = (v) => `PHP ${peso(v)}`;
    const trxLine = (x) => `<span class="trx-line"><b class="mono" data-trx="${esc(x)}"></b><button type="button" class="trx-copy" aria-label="Copy the TRX ID">${ic("copy")}</button></span>`;
    const refLine = (x) => (refs?.[x] ? `<b class="tx-ref">${esc(refNo(refs[x]))}</b> <small>${esc(refs[x].split("-")[0])}</small>` : "");
    const account = [["Account Name", hr ? `<a href="#employee/${esc(em.id)}">${esc(fullName(em))}</a>` : esc(fullName(em))], ["Account No", esc(saNo(em))], ["Position", esc(em.position || "")]];
    const edited = editsOf.filter((y) => (pay ? y.record_id === pay.id || y.record_id === wdOf(pay)?.id : y.record_id === p.id));
    const byCard = (title, who, at) => card(title, kv([["Name", esc(who || "")], ["Date", esc(mdy(at))], ["Time", /T|:/.test(at || "") ? esc(E.dateTime(at).replace(mdy(at), "").trim()) : ""],
      ...(mark ? [["Verified By", esc(mark.verified_by_name || "")], ["Verified On", esc(mdy(mark.verified_at))]] : [])])
      + edited.map((y) => `<p class="tx-note"><b>Changed from ${php(sumOf(y.before))} to ${php(sumOf(y.after))}</b>${esc([y.reason, y.edited_by_name, E.dateTime(y.edited_at)].filter(Boolean).join(" · "))}</p>`).join(""));
    const mayFix = isAdmin() && !marks.missing && !!p.issued_at && p.status !== "waiting", key = (pay || p).id, sys = pay && isSys(pay);
    const top = (sign, amount, kind, sub, pills, btns) => `<section class="tx-top ${sign === "−" ? "out" : "in"}"><span class="tx-ic">${ic(sign === "−" ? "wallet" : "plus")}</span><div class="tx-amt"><small>${esc(kind)}</small><b>${sign} ${php(amount)}</b><span>${sub}</span></div>
      <div class="tx-st">${pills}${mark ? `<span class="tx-ok">${ic("check")} Verified</span>` : ""}</div>${btns ? `<div class="tx-do">${btns}</div>` : ""}</section>`;
    const verifyBtn = mayFix && !mark ? `<button type="button" class="btn" data-verify="${esc(key)}">${ic("check")} Verify</button>` : "";
    const more = (btns) => (btns.trim() ? `<details class="tx-more"><summary>More</summary><div class="btnrow">${btns}</div>${mayFix && !mark ? `<p>It can be edited until it is verified.</p>` : ""}</details>` : "");
    const line = pay && acct.find((y) => y.trx === pay.id), wd = pay && wdOf(pay), to = await sentTo(wd);
    if (!here()) return;
    const KIND = { salary: "Salary Credit", advance: "Advance", bonus: "Bonus", other: "Other Credit" };
    $(".band h1").textContent = pay ? `Withdrawal › ${E.eoShort(pay.payment_no)}` : `Salary Credit › ${p.payslip_no}`;
    // 3.99.935 (EMON HASAN): the document of this one transaction is printed from the top. After the signed paper is uploaded only that one opens
    const mayUp = E.canWrite("employees"), refText = refs?.[key] ? refNo(refs[key]) : "", state = mark ? "VERIFIED" : pay ? "PAID" : p.status === "waiting" ? "WAITING" : "ISSUED";
    const printDoc = !pay ? () => E.openPreview(`Salary Credit ${p.payslip_no}`, [slipTwo(p, pays.rows, refText, state)], { bare: true, date: p.pay_date, trx: p.id, size: "letter" })
      : wd ? () => printSlip(wd, em, refText, state)
      : async () => { await Promise.all([400, 700].map((x) => document.fonts?.load(`${x} 10pt "Courier Prime"`).catch(() => {}))); E.openPreview(`Withdrawal ${pay.payment_no}`, [receiptPage(p, pay, acct, refText, state)], { date: pay.pay_date, locked: true, size: "a5l", trx: pay.id }); };
    const docBtn = (k, signed) => `<button type="button" class="btn primary" ${signed ? `data-dc-view="${esc(k)}">${ic("eye")} Signed Copy` : `data-dc-print="${esc(k)}" data-paper="print">${ic("print")} Print`}</button>`;
    E.paper(pay ? `rc:${pay.payment_no}` : "slip", printDoc);
    const main = pay ? `
      ${top("−", pay.amount, isFixPay(pay) ? "Correction" : pay.method === "ID CARD FEE" ? "ID Card Fee" : "Withdrawal", esc(mdy(pay.pay_date)), E.pill("approved", "PAID"), (other(pay) ? `<a class="btn primary" href="#payslip/${esc(wd.parts[0].slip)}/${esc(wd.parts[0].payment)}">${ic("doc")} Open Slip</a>` : docBtn(`rc:${pay.payment_no}`, signedOf(pay).length)) + verifyBtn)}
      <div class="tx-cols"><div>
        ${card("Breakdown", kv([line ? ["Balance Before", php(line.balance + line.minus)] : null, [isFixPay(pay) ? "Correction" : "Withdrawal", `− ${php(pay.amount)}`, "less"], line ? ["Balance After", php(line.balance), "sum"] : null,
          ["Salary Month", `<a href="#payslip/${esc(p.id)}">${esc(monthText(p.period_month))}</a>`]])
          + (wd && wd.parts.length > 1 ? `<p class="tx-note"><b>One withdrawal of ${php(wd.amount)}</b>${wd.parts.map((y) => `<a href="#payslip/${esc(y.slip)}/${esc(y.payment)}">${esc(monthText(y.month))} · ${php(y.amount)}</a>`).join("")}</p>` : ""))}
        ${card("Details", kv([["Reference", refLine(pay.id)], ["TRX ID", trxLine(pay.id)], ["Withdrawal No", esc(pay.payment_no)], ["Date", esc(mdy(pay.pay_date))], ["Method", esc(wayName(pay.method) || "")], ["Sent To", to ? `${esc(toLine(to))}<br>${esc(to.holder)}` : ""], [isFixPay(pay) ? "Correction Of" : `${wayName(pay.method) || "Cash"} Transfer No`, esc(pay.reference_no || "")], ...account,
          ["EOID Checked", pay.card_no ? `✔ ${esc(pay.card_no)}` : ""], ["Notes", esc(pay.notes || "")]]))}
      </div><div>
        ${byCard("Released By", pay.created_by_name, pay.created_at)}
        ${sys || other(pay) || !(mayUp || rcptOf(pay).length) ? "" : card("Receipt", rcptCard(p.id, pay.payment_no, rcptOf(pay)))}
        ${sys || !(mayUp || signedOf(pay).length || other(pay)) ? "" : card("Signed Document", other(pay) ? `<p class="tx-note">The slip is kept with the first part of this withdrawal.</p><a class="btn" href="#payslip/${esc(wd.parts[0].slip)}/${esc(wd.parts[0].payment)}">${ic("doc")} Open ${esc(wd.parts[0].no)}</a>`
          : slipCard(p.id, pay.payment_no, signedOf(pay), printDoc, true))}
        ${more(mayFix ? (mark ? (sys ? "" : `<button type="button" class="btn" data-fixof="${esc(pay.id)}">${ic("edit")} Correction</button>`) : (sys ? "" : `<button type="button" class="btn" data-editof="${esc(pay.id)}">${ic("edit")} Edit</button>`) + (isFixPay(pay) ? "" : `<button type="button" class="btn danger" data-spdel="${esc(pay.id)}">${ic("trash")} Delete</button>`)) : isAdmin() && !mark && !isFixPay(pay) ? `<button type="button" class="btn danger" data-spdel="${esc(pay.id)}">${ic("trash")} Delete</button>` : "")}
      </div></div>` : `
      ${top("+", p.net_pay, isFix(p) ? "Correction" : KIND[p.pay_type] || "Salary Credit", esc(monthText(p.period_month)), slipPill(p), docBtn("slip", att.some((a) => a.kind === "signed_form")) + verifyBtn)}
      ${p.issued_at && p.status === "waiting" ? `<div class="banner warn">WAITING FOR REVIEW · ${isAdmin() ? `<a href="#requests"><b>Approve it in Requests</b></a>` : "it can be withdrawn after the Director approves it"}</div>` : ""}
      <div class="tx-cols"><div>
        ${card("Breakdown", kv([...plus.map(([k, v]) => [k, php(v)]), ...(p.pay_type === "salary" ? cuts.map((x) => { const a = cutOf.get(x.advance_id); return [`Advance${a ? ` of ${monthText(a.period_month)}` : ""}`, `<a href="#payslip/${esc(x.advance_id)}">− ${php(x.amount)}${ic("next")}</a>`, "less link"]; }) : []), ...less.map(([k, v]) => [k, `− ${php(v)}`, "less"]), ["Net Salary", php(p.net_pay), "sum"]]))}
        ${p.days ? card("Days Of Record Found", daysBox(p.days, true)) : ""}
        ${p.pay_type === "advance" && p.issued_at ? card("Advance Deduction", kv([...cuts.map((x) => { const a = cutOf.get(x.salary_id); return [x.salary_id ? (a ? monthText(a.period_month) : "Salary") : "Settled Before", x.salary_id ? `<a href="#payslip/${esc(x.salary_id)}">${php(x.amount)}${ic("next")}</a>` : php(x.amount), "link"]; }),
          ["Advance Due", php(Math.max(0, num(p.net_pay) - cuts.reduce((t, x) => t + num(x.amount), 0))), cuts.length ? "sum" : "first"]]) + (num(p.net_pay) > cuts.reduce((t, x) => t + num(x.amount), 0) ? `<p class="tx-note">It comes off the next salary by itself.</p>` : "")) : ""}
        ${p.issued_at ? card("Withdrawals", (pays.rows.length ? `<div class="tx-list">${pays.rows.map((x) => `<a href="#payslip/${esc(p.id)}/${esc(x.id)}"><span><b>${esc(isFixPay(x) ? "Correction" : x.method === "ID CARD FEE" ? "ID Card Fee" : wayName(x.method) || "Withdrawal")}</b><small>${esc(day3(x.pay_date))} · ${esc(x.payment_no)}</small></span><span class="tx-r"><b>− ${clean(x.amount)}</b><small>${[rcptOf(x).length ? "Receipt" : "", signedOf(x).length ? "Signed" : "", markOf(x) ? "Verified" : ""].filter(Boolean).join(" · ")}</small></span>${ic("next")}</a>`).join("")}</div>` : "")
          + kv([["Withdrawn", php(p.paid), pays.rows.length ? "" : "first"], ["Due", php(p.balance), "sum"], acct.length ? ["Account Balance", php(acct[acct.length - 1].balance)] : null])) : ""}
      </div><div>
        ${card("Details", kv([["Reference", refLine(p.id)], ["TRX ID", trxLine(p.id)], ["Salary No", esc(p.payslip_no)], ["For Month", esc(monthText(p.period_month))], [p.issued_at ? "Issue Date" : "Pay Date", esc(mdy(p.pay_date))], ...account, ["Notes", esc(p.notes || "")]]))}
        ${byCard("Issued By", p.created_by_name, p.issued_at || p.pay_date)}
        ${!mayUp && !att.some((a) => a.kind === "signed_form") ? "" : card("Signed Document", E.docCard({ key: "slip", upOnly: true, title: "Salary Credit", sub: "Signature needed. Print it, then upload the signed paper.", ownerType: "payslip", ownerId: p.id, att, print: printDoc, canUpload: E.canWrite("employees"), uploadLabel: "Upload", final: true }))}
        ${more((mayFix ? (mark ? `<button type="button" class="btn" data-fixof="${esc(p.id)}">${ic("edit")} Correction</button>` : `<button type="button" class="btn" data-editof="${esc(p.id)}">${ic("edit")} Edit</button>`) : "")
          + (hr && !mark && !pays.rows.some(markOf) ? tools("payslips", p0, `Salary ${p.payslip_no}`, { noFix: mayFix, reload: () => V.payslip(id), afterDelete: () => (location.hash = "employee/" + em.id) }) : ""))}
      </div></div>`;
    $("#main").innerHTML = `<div class="tx">${main}</div>`;
    const again = (to) => (to && to !== id ? (location.hash = "payslip/" + to) : V.payslip(id, payId)), trxOf = (k) => pays.rows.find((x) => x.id === k);
    $$("[data-verify]").forEach((b) => (b.onclick = (ev) => { ev.stopPropagation(); const x = trxOf(b.dataset.verify); verifyTrx([b.dataset.verify], again, !!x && !isSys(x) && !other(x) && !signedOf(x).length); }));
    $$("[data-editof]").forEach((b) => (b.onclick = (ev) => { ev.stopPropagation(); const x = trxOf(b.dataset.editof); if (x) editWithdrawal(x, wdOf(x), again); else issueDialog(em, () => again(), p0); }));
    $$("[data-fixof]").forEach((b) => (b.onclick = (ev) => { ev.stopPropagation(); const x = trxOf(b.dataset.fixof); correctTrx(x || p, x ? x.payment_no : p.payslip_no, !!x, () => again()); }));
    // 3.58: only the Director deletes a salary payment (the payslip is unpaid again by that amount)
    $$("[data-spdel]").forEach((b) => (b.onclick = async (ev) => {
      ev.stopPropagation();
      const x = pays.rows.find((r) => r.id === b.dataset.spdel);
      if (!(await E.confirmBox(`Delete withdrawal <b>${esc(x.payment_no)}</b> (PHP ${esc(peso(x.amount))})?<br><br>PHP ${esc(peso(x.amount))} goes back into the account.`, { ok: "Delete", danger: true }))) return;
      const { error } = await sb.rpc("delete_salary_payment", { p_id: x.id });
      if (error) return fail(error, /delete_salary_payment/.test(error.message || "") ? "Server updates 062 to 067 are missing" : "Could not delete the withdrawal");
      toast(`Withdrawal ${x.payment_no} deleted.`); if (payId) location.replace("#payslip/" + id); else V.payslip(id);
    }));
    E.bindDocCards($("#main"), () => V.payslip(id, payId));
    bindTools($("#main"));
    E.fillTrx($("#main")).catch(() => {});
    E.setRecords(pay ? `Withdrawal: ${E.eoShort(pay.payment_no)}` : `Salary: ${p.payslip_no}`);
  };

  V.payroll = async () => {
    E.shell("payroll", "Payroll", `${(E.empTabs || E.eoTabs)("payroll")}
      <div id="prTiles">${busy()}</div>
      <section class="emd-bar pr-bar"><label class="pr-month" for="prMonth">${ic("clock")}<input type="month" id="prMonth" aria-label="Month" value="${nowMonth()}"></label><span class="grow"></span>${E.canWrite("employees") ? `<button type="button" class="btn primary" id="prIssue">${ic("plus")} Issue Salary</button><button type="button" class="btn" id="prPay">${ic("wallet")} Withdraw</button>` : ""}<button type="button" class="btn" id="prPrint">${ic("print")} Print Payroll</button></section>
      <div id="prNote"></div>
      <div class="tabs" id="prF">${[["prActive", "Employees"], ["prPays", "Withdrawals"], ["prRes", "Salary Credits"]].map(([k, l], n) => `<button type="button" data-f="${k}" class="${n ? "" : "on"}">${l}</button>`).join("")}</div>
      <div id="prActive">${busy()}</div><div id="prPays" hidden></div><div id="prRes" hidden></div>`);
    let rows = [], staff = [], payRows = [], missing = false;
    const fresh = E.loadGuard();
    const load = async () => {
      const ok = fresh(); // 3.35: the month chosen last wins (the screen and Print Payroll show the same month)
      $("#prActive").innerHTML = busy();
      const ym = $("#prMonth").value, m = ym + "-01";
      const nm = (() => { const [y, n] = ym.split("-").map(Number); return n === 12 ? `${y + 1}-01-01` : `${y}-${String(n + 1).padStart(2, "0")}-01`; })();
      const [{ data, error }, act, bal, pays, allSlips] = await Promise.all([
        sb.from("payslips").select("*, employees(first_name,middle_name,last_name,employee_no,position)").eq("period_month", m).order("pay_date"),
        sb.from("employees").select("*").neq("status", "terminated").order("employee_no"),
        readPay(sb.from("payslip_balances").select("*")),
        readPay(sb.from("salary_payments").select("*, payslips(payslip_no), employees(first_name,middle_name,last_name,employee_no)").gte("pay_date", m).lt("pay_date", nm).order("pay_date").order("created_at")),
        sb.from("payslips").select("id, employee_id, pay_type, period_month, pay_date, net_pay, advance_deduction, other_deductions, issued_at").gte("pay_date", m).lt("pay_date", nm)]);
      if (!ok()) return;
      if (error) return fail(error, "Could not load payroll");
      missing = bal.missing;
      rows = withBalance(data || [], bal); payRows = pays.rows;
      const owe = new Map(); bal.rows.forEach((b) => owe.set(b.employee_id, (owe.get(b.employee_id) || 0) + num(b.balance)));
      const paidBy = new Map(); payRows.forEach((x) => paidBy.set(x.employee_id, (paidBy.get(x.employee_id) || 0) + num(x.amount)));
      const legacyPaid = (allSlips.data || []).filter((x) => !x.issued_at);
      legacyPaid.forEach((x) => paidBy.set(x.employee_id, (paidBy.get(x.employee_id) || 0) + num(x.net_pay)));
      const salBy = new Map(rows.filter((r) => r.pay_type === "salary").map((r) => [r.employee_id, r]));
      staff = (act.data || []).filter((e) => e.approval_status !== "pending").map((e) => {
        const s = salBy.get(e.id);
        return { ...e, slip: s, slip_no: s?.payslip_no || "", net: s ? num(s.net_pay) : 0, paidM: paidBy.get(e.id) || 0, unpaid: owe.get(e.id) || 0 };
      });
      const paidMonth = payRows.reduce((t, x) => t + num(x.amount), 0) + legacyPaid.reduce((t, x) => t + num(x.net_pay), 0);
      const dedMonth = (allSlips.data || []).reduce((t, x) => t + deductionsOf(x), 0);
      const unpaid = bal.rows.reduce((t, b) => t + num(b.balance), 0);
      const no = staff.length - salBy.size;
      $("#prTiles").innerHTML = E.figures([["Salary Issued", `${salBy.size} of ${staff.length}`, no > 0 ? `${no} to issue` : "all issued", no > 0 ? "warn" : ""],
        ["Withdrawn", `PHP ${peso(paidMonth)}`, E.many(payRows.length + legacyPaid.length, "withdrawal")], ["Deductions", `PHP ${peso(dedMonth)}`, "this month"],
        ["In The Accounts", `PHP ${peso(unpaid)}`, "all employees"]]);
      $("#prNote").innerHTML = missing && isAdmin() ? `<div class="banner warn">Accounts are not ready: server update 063 is missing.</div>` : "";
      // 3.99.659: the name first and the EOID next; on a phone the payslip no and the net salary stay in the payslip
      $("#prActive").innerHTML = E.grid({ cols: [{ label: "Name", get: (r) => fullName(r) }, { label: "EOID", get: (r) => E.eoidNo(r.employee_no) || "—" }, { label: "Position", phone: false, get: E.posOf },
        { label: "Monthly Salary", key: "monthly_salary", num: true, phone: false, get: (r) => peso(r.monthly_salary) }, { label: "Salary No", phone: false, get: (r) => r.slip_no || "—" },
        { label: "Credit", key: "net", num: true, get: (r) => (r.slip ? peso(r.net) : "—") }, { label: "Debit", key: "paidM", num: true, get: (r) => peso(r.paidM) },
        { label: "Balance", key: "unpaid", num: true, line: "amount", get: (r) => peso(r.unpaid) }, { label: "Status", html: (r) => (r.slip ? slipPill(r.slip) : pill("pending", "NOT ISSUED")) }],
        rows: staff, onRow: true, foot: { monthly_salary: sum(staff, "monthly_salary"), net: sum(staff, "net"), paidM: sum(staff, "paidM"), unpaid: sum(staff, "unpaid") }, empty: "No employees." });
      E.bindGrid($("#prActive"), staff, (r) => (location.hash = "employee/" + r.id));
      $("#prPays").innerHTML = payGrid(payRows, [], `No withdrawals in ${monthText(m)}.`, [{ label: "Employee", line: "title", get: (r) => fullName(r.employees || {}) }]);
      E.bindGrid($("#prPays"), payRows, (r) => (location.hash = `payslip/${r.payslip_id}/${r.id}`));
      const cols = [SLIP_COLS[0], { label: "Employee", line: "title", get: (r) => fullName(r.employees || {}) }, { label: "Employee No", phone: false, get: (r) => r.employees?.employee_no || "" }, ...SLIP_COLS.slice(1)];
      $("#prRes").innerHTML = slipGrid(rows, `No salary issued for ${monthText(m)}.`, cols);
      E.bindGrid($("#prRes"), rows, (r) => (location.hash = "payslip/" + r.id));
      fillRefs($("#prF").parentElement).then(() => E.fillTrx($("#prF").parentElement)).catch(() => {});
      E.setRecords(`Salaries: ${rows.length}`);
    };
    $("#prMonth").onchange = load;
    $$("#prF button").forEach((b) => (b.onclick = () => $$("#prF button").forEach((x) => { x.classList.toggle("on", x === b); $("#" + x.dataset.f).hidden = x !== b; })));
    if ($("#prIssue")) $("#prIssue").onclick = () => issueDialog(null, () => load());
    if ($("#prPay")) $("#prPay").onclick = () => payDialog(null, () => load());
    $("#prPrint").onclick = () => {
      const m = $("#prMonth").value + "-01";
      E.openPreview(`Payroll ${monthText(m)}`, E.listingPages({
        title: "Payroll Listing", range: `For the month of ${monthText(m)}`,
        cols: [{ label: "Employee", html: (r) => `${esc(fullName(r.employees || {}))}<small>${esc([r.payslip_no, PAY_TYPE[r.pay_type]].filter(Boolean).join(" · "))}</small>` },
          { label: "Deductions", num: true, get: (r) => peso(r.deductions) }, { label: "Net Salary", num: true, get: (r) => peso(r.net_pay) }, { label: "Withdrawn", num: true, get: (r) => peso(r.paid) },
          { label: "Due", num: true, get: (r) => peso(r.balance) }, { label: "Status", nw: 1, get: (r) => (SLIP_ST[r.status] || SLIP_ST.paid)[1] }],
        rows, summary: { title: "Summary (PHP)", rows: [["Net Salary", sum(rows, "net_pay")], ["Deductions", sum(rows, "deductions")], ["Withdrawn", sum(rows, "paid")]], total: ["Due", sum(rows, "balance")] }
      }));
    };
    load();
  };

  // ---------- job applications ----------


  // The printed job application (laid out like the company's paper template), on one A4 page: the application
  // number, name, phone and email sit under the company name, beside the QR code and the photo.
  const jaApproved = (a) => a.status === "approved" && !!a.approved_by_name;
  function jobAppPage(a, photoUrl) {
    // 3.24: a.blank = the empty form to fill in by hand (no number, no QR, empty rows to write in)
    const exp = a.blank ? Array(2).fill({}) : Array.isArray(a.experience) ? a.experience : [];
    // 3.99.612: on a filled form a Phone or Email row with no data is left out (no empty line); the blank form keeps its lines
    const c = (k, v, cls) => (a.blank || (v != null && v !== "") ? E.cell(k, v, cls) : "");
    const idRow = (label, v) => (v || a.blank ? `<div><span>${label}</span><b>${esc(v || "")}</b></div>` : "");
    const row4 = (cells) => `<tr>${cells.map((c) => `<td>${esc(c || "")}</td>`).join("")}</tr>`;
    // 3.99.587: the EOID APPLICATION FORM has the papers' blue header (logo, company, title, the application no with its
    // barcode); the name, phone, email and the photo under it
    const head = a.form_title && E.printHead ? `${E.printHead(a.form_title, a.application_no ? `<div class="soa-no"><small>APPLICATION NO</small><b class="mono">${esc(a.application_no)}</b>${a.created_at ? `<small>${esc(E.mdy(a.created_at))}</small>` : ""}</div><img src="${E.pdf417DataUrl("EMONJA|" + a.application_no)}" alt="" class="ph-bar"><div class="mono">${esc(a.application_no)}</div>` : "").replace('class="ph ph2"', 'class="ph ph2 ph-noline"')}
      <div class="ja-under"><div class="ja-ids"><div><span>Name</span><b>${esc(a.full_name)}</b></div>${idRow("Phone", a.phone)}${idRow("Email", a.email)}
        ${a.status === "approved" ? `<div class="ja-appr">${esc(["APPROVED", a.approval_no, E.mdy(a.approved_at)].filter(Boolean).join(" · "))}</div>` : ""}</div>
        <div class="ja-photo">${photoUrl ? `<img src="${esc(photoUrl)}" alt="">` : "PHOTO"}</div></div>` : "";
    return `${head || `<div class="ja-head">
        <div class="ja-main">
          <div class="ja-left">${E.logoHtml("ph-logo")}<div><div class="ph-co">${esc(C.company.name)}</div><div class="ph-addr">${esc(C.company.address.join(", "))}<br>${esc(C.company.email)}${E.siteText()}</div></div></div>
          <div class="ja-ids"><div><span>${a.blank ? "Employee No" : "Application No"}</span><b>${esc(a.application_no || "")}</b></div><div><span>Name</span><b>${esc(a.full_name)}</b></div>
            ${idRow("Phone", a.phone)}${idRow("Email", a.email)}
            ${a.status === "approved" ? `<div class="ja-appr">${esc(["APPROVED", a.approval_no, E.mdy(a.approved_at)].filter(Boolean).join(" · "))}</div>` : ""}</div></div>
        ${a.blank || !a.application_no ? "" : `<div class="ja-qr"><img class="ja-bar" src="${E.pdf417DataUrl("EMONJA|" + a.application_no)}" alt=""></div>`}
        <div class="ja-photo">${photoUrl ? `<img src="${esc(photoUrl)}" alt="">` : "PHOTO"}</div></div>
      <div class="ph-title">${a.blank ? "EMPLOYEE REGISTRATION APPLICATION" : "JOB APPLICATION FORM"}</div>`}
      ${E.box("Address Details", `<div class="pgrid2">${c("Present Address", a.present_address)}${c("Permanent Address", a.permanent_address)}
        ${c("Emergency Contact", [a.emergency_name, a.emergency_relation && `(${a.emergency_relation})`].filter(Boolean).join(" "))}${c("Emergency Contact No · Address", [a.emergency_phone, a.emergency_address].filter(Boolean).join(" · "))}</div>`)}
      ${E.box("Personal Information", `<div class="pgrid2">${c("Full Name", a.full_name, "hl")}${c("Father's Name", a.father_name)}${c("Mother's Name", a.mother_name)}${c("Wife's / Husband's Name", a.spouse_name)}
        ${c("Date of Birth", E.mdy(a.date_of_birth))}${c("Birth Place", a.birth_place)}${c("BRC / NID / Passport No", a.id_number)}${c("Gender", (a.gender || "").toUpperCase())}
        ${c("Religion", a.religion)}${c("Blood Group", a.blood_group)}</div>`)}
      ${E.box("Work Experience", `<table class="${a.blank ? "rp ja-tbl" : "ptl"}"><thead><tr>${EXP_COLS.map((c) => `<th>${c}</th>`).join("")}</tr></thead><tbody>
        ${exp.length ? exp.map((r) => row4([r.company, r.position, r.from, r.to])).join("") : `<tr><td colspan="4">No previous experience</td></tr>`}</tbody></table>`)}
      ${E.box("Position Applied For", `<div class="pgrid2">${c("Position", a.position_title, "hl")}${c("Company", a.company_name, "hl")}${c("Monthly Salary (PHP)", a.apply_salary != null ? peso(a.apply_salary) : "")}${c("Duty Hours", a.apply_duty_hours)}
        ${c("Joining Date", E.mdy(a.apply_joining_date))}${c("EOID Card Valid", "3 MONTHS FROM ISSUE · FIRST CARD")}</div>`)}
      ${E.box("Declaration", `<p class="pdecl" style="padding:4px 6px;margin:0">I hereby declare that all the information given above is true and correct to the best of my knowledge. If any information is found to be false, my application or employment may be cancelled.</p>`)}
      ${E.sigs("Applicant's Signature / Date", "Authorized Signature / Date")}
      ${a.blank || !a.application_no ? "" : `<div class="doc-qr"><img src="${E.qrDataUrl("EMONJA|" + a.application_no)}" alt="QR code"><small>${esc(a.application_no)}</small></div>`}`;
  }
  // 3.99.669: the EOID APPLICATION FORM, printed like the released paper: ALWAYS the employee's LATEST details (the
  // employee record; the job application gives only its number, date and approval), only the details that have data
  // (no empty box, no empty line), the EOID card's details, the employee's signature and the Director's stamp
  const has = (v) => v != null && String(v).trim() !== "";
  function eoaGrid(cols, rows) { // rows: [label, value, "w" (a whole row) | "hl"]; the last cell of a row fills the row
    const r = rows.filter(([, v]) => has(v)), out = []; let pos = 0;
    const grow = () => { const last = out[out.length - 1]; if (last && pos) last.span += cols - pos; pos = 0; };
    r.forEach(([k, v, c = ""]) => { if (c === "w") { grow(); out.push({ k, v, c, span: cols }); return; } out.push({ k, v, c, span: 1 }); pos = (pos + 1) % cols; });
    grow();
    return out.length ? `<div class="eoa-kv" style="--c:${cols}">${out.map((x) => `<div class="eoa-f ${x.c}"${x.span > 1 ? ` style="grid-column:span ${x.span}"` : ""}><small>${esc(x.k)}</small><b>${esc(x.v)}</b></div>`).join("")}</div>` : "";
  }
  const eoaSec = (title, body) => (body ? `<section class="eoa-sec"><h4>${esc(title)}</h4>${body}</section>` : "");
  // the days the EOID card is valid: from its issue date to its valid-until date (as printed beside it)
  const validDays = (c) => { const a = c?.issued_at ? E.dayOf(c.issued_at) : "", b = String(c?.valid_until || "").slice(0, 10);
    const d = a && b ? Math.round((Date.parse(b) - Date.parse(a)) / 864e5) : NaN; return d > 0 ? `${d} DAYS` : ""; };
  const CARD_ST = { active: "ACTIVE", replaced: "REPLACED", revoked: "ENDED", blocked: "ON HOLD", blacklisted: "BLACKLISTED", cancelled: "CANCELLED" };
  function eoidAppPage(em, a, card, appNo, photo) {
    const up = (v) => String(v ?? "").trim().toUpperCase(), nm = up(fullName(em));
    const ok = a?.status === "approved" || em.approval_status === "approved";
    const byAt = (a?.status === "approved" && a.approved_at) || em.approved_at || null;
    const same = has(em.permanent_address) && up(em.permanent_address) === up(em.address);
    const exp = (Array.isArray(em.experience) && em.experience.length ? em.experience : Array.isArray(a?.experience) ? a.experience : []).filter((r) => r && [r.company, r.position, r.from, r.to].some(has));
    const chip = (k, v) => (has(v) ? `<div><small>${esc(k)}</small><b>${esc(v)}</b></div>` : "");
    const chips = [chip("EOID No", card?.card_no), chip("Date Hired", mdy(em.date_hired)), chip("Status", up(em.status))].join("");
    const idDoc = [em.id_type, em.id_number].filter(has).join(" · ");
    const head = E.printHead("EMPLOYEE REGISTRATION APPLICATION", appNo ? `<div class="soa-no"><small>APPLICATION NO</small><b class="mono">${esc(appNo)}</b>${a?.created_at ? `<small>${esc(mdy(a.created_at))}</small>` : ""}</div><img src="${E.pdf417DataUrl("EMONJA|" + appNo)}" alt="" class="ph-bar"><div class="mono">${esc(appNo)}</div>` : "").replace('class="ph ph2"', 'class="ph ph2 ph-noline"');
    // 3.99.850: the barcode and the name of the paper stand in the middle under Authorized Signature, across from the QR code, under the signatures
    // 3.99.849: no signature and no stamp is printed on an application: both sign by hand (asked by EMON HASAN)
    // 3.99.697: no Date line beside the applicant's signature (asked by EMON HASAN)
    const sigs = E.sigs(`<b class="eoa-sn">${esc(nm)}</b>Applicant's Signature`, `<b class="eoa-sn">&nbsp;</b>Authorized Signature`).replace('class="psig"', 'class="psig eoa-sigs"');
    return `<div class="eoa">${head}
      <div class="eoa-top"><div class="eoa-photo">${photo ? `<img src="${esc(photo)}" alt="">` : "PHOTO"}</div>
        <div class="eoa-id"><h2>${esc(nm)}</h2><div class="eoa-pos">${esc([up(em.position), up(E.officeText(em.work_location))].filter(Boolean).join(" · "))}</div>
          ${chips ? `<div class="eoa-chips">${chips}</div>` : ""}
          ${ok ? `<div class="eoa-ok">${E.ic("check")} APPROVED${a?.approval_no ? ` · ${esc(a.approval_no)}` : ""}${byAt ? ` · ${esc(up(mdy(byAt)))}` : ""}</div>` : ""}</div>
        ${photo ? `<div class="eoa-ghost"><img src="${esc(photo)}" alt=""><span>${esc(`${E.eoShort(card?.card_no || appNo || nm)} `.repeat(40))}</span></div>` : ""}</div>
      ${card ? eoaSec("EOID Card", eoaGrid(4, [["Issued On", mdy(card.issued_at)], ["Valid Until", mdy(card.valid_until)], ["Valid For", validDays(card), "hl"], ["Card Status", CARD_ST[card.status] || up(card.status)]])) : ""}
      ${eoaSec("Personal Information", eoaGrid(4, [["Date of Birth", mdy(em.date_of_birth)], ["Birth Place", up(em.birth_place)], ["Gender", up(em.gender)], ["Religion", up(em.religion)], ["Blood Group", up(em.blood_group)],
        ["ID Document", up(idDoc)], ["Father's Name", up(em.father_name)], ["Mother's Name", up(em.mother_name)], ["Wife's / Husband's Name", up(em.spouse_name)]]))}
      ${eoaSec("Contact & Address", eoaGrid(2, [["Phone", em.phone], ["Email", em.email], ["Present Address", up(em.address), "w"], ["Permanent Address", same ? "SAME AS PRESENT ADDRESS" : up(em.permanent_address), "w"]]))}
      ${eoaSec("Emergency Contact", eoaGrid(3, [["Name", up(em.emergency_name)], ["Relationship", up(em.emergency_relation)], ["Contact No", em.emergency_phone], ["Address", up(em.emergency_address), "w"]]))}
      ${exp.length ? eoaSec("Work Experience", `<table class="eoa-tbl"><thead><tr>${EXP_COLS.map((c) => `<th>${c}</th>`).join("")}</tr></thead><tbody>${exp.map((r) => `<tr>${[r.company, r.position, r.from, r.to].map((c) => `<td>${esc(up(c))}</td>`).join("")}</tr>`).join("")}</tbody></table>`) : ""}
      ${eoaSec("Employment", eoaGrid(3, [["Position", up(em.position), "hl"], ["Company", up(C.company.name)], ["Assigned Location", up(E.officeText(em.work_location))], ["Monthly Salary (PHP)", num(em.monthly_salary) ? peso(em.monthly_salary) : ""], ["Duty Hours", up(em.duty_hours)], ["Date Hired", mdy(em.date_hired)]]))}
      ${eoaSec("Declaration", `<p class="eoa-decl">I hereby declare that all the information given above is true and correct to the best of my knowledge. If any information is found to be false, my application or employment may be cancelled. I understand that the EOID card belongs to the company and is returned when I leave.</p>`)}
      ${sigs}
      <div class="eoa-end">${appNo ? `<div class="doc-qr"><img src="${E.qrDataUrl("EMONJA|" + appNo)}" alt="QR code"><small>${esc(appNo)}</small></div>` : "<span></span>"}<div class="sys-code"></div></div></div>`;
  }
  async function printEoidApp(emOrId, auto = "", app = null) {
    const em = emOrId && typeof emOrId === "object" ? emOrId : await Promise.resolve(sb.from("employees").select("*").eq("id", emOrId).maybeSingle()).then((r) => r.data, () => null);
    if (!em) return toast("The employee could not be loaded.", true);
    const [a, cards] = await Promise.all([
      em.job_application_id ? Promise.resolve(sb.from("job_applications").select("*").eq("id", em.job_application_id).maybeSingle()).then((r) => r.data, () => null) : null,
      Promise.resolve(sb.from("employee_cards").select("*").eq("employee_id", em.id).order("issued_at", { ascending: true })).then((r) => r.data || [], () => [])]);
    const appNo = app?.no || a?.application_no || cards.find((c) => c.application_no)?.application_no || "";
    const card = [...cards].reverse().find((c) => c.status === "active") || cards[cards.length - 1] || null;
    const photo = em.photo_path ? await E.signedUrl(em.photo_path, 900).catch(() => "") : "";
    E.openPreview(`Employee Application ${appNo || up0(fullName(em))}`, [eoidAppPage(em, a, card, appNo, photo)], { date: app?.created_at || a?.created_at || card?.issued_at, file: appNo || up0(fullName(em)), auto, recId: em.id });
  }
  const up0 = (v) => String(v || "").toUpperCase();
  // 3.24: the empty Employee Job Application Form (Download Forms)
  const printBlankJobApp = () => E.openPreview("Employee Registration Application", [jobAppPage({ blank: true, company_name: C.company.name }, "")], { undated: true });
  async function printJobApp(a, auto = "") { // 3.99.586: auto "pdf": downloads at once; the PDF named by the application no
    const [photo] = await Promise.all([a.photo_path ? E.signedUrl(a.photo_path, 900) : "", E.loadSignatures()]);
    E.openPreview(`${a.form_title ? "EOID Application" : "Job Application"} ${a.application_no || a.full_name || ""}`.trim(), [jobAppPage(a, photo)], { date: a.created_at, file: a.application_no || a.full_name || "", auto });
  }

  V.jobapp = async (id) => {
    E.shell("jobapp", "Job Application", busy());
    const here = E.stillHere();
    const [{ data: a }, att] = await Promise.all([sb.from("job_applications").select("*").eq("id", id).maybeSingle(), E.attachmentsOf("job_application", id)]);
    if (!here()) return; // 3.35: not drawn over the page the person went to
    if (!a) { $("#main").innerHTML = `<div class="empty">Job application not found. <a href="#applications">Back</a></div>`; return; }
    const photo = a.photo_path ? await E.signedUrl(a.photo_path) : "";
    if (!here()) return;
    const signed = att.some((x) => x.kind === "signed_form");
    const exp = Array.isArray(a.experience) ? a.experience : [];
    $(".band h1").textContent = `Job Application › ${a.application_no}`;
    $("#main").innerHTML = `
      ${a.status === "approved" ? `<div class="banner ok">✔ APPROVED ${esc(a.approval_no || "")} on ${mdy(a.approved_at)} by ${esc(a.approved_by_name || "")}${a.employee_id ? ` — <a href="#employee/${a.employee_id}">open employee record</a>` : ""}</div>` : ""}
      ${a.status === "rejected" ? `<div class="banner closed">NOT APPROVED${a.review_note ? " — " + esc(a.review_note) : ""}</div>` : ""}
      <section class="cust-hero st-${esc(a.status)}">${photoBox(photo, E.initials(a.full_name))}
        <div class="ch-main"><div class="ch-name"><h2>${esc(a.full_name)}</h2>${pill(a.status)}</div>
          <div class="ch-sub">${esc(a.position_title)} · ${esc(a.company_name)}</div>
          <div class="ch-ids">${E.idBox("Application No", a.application_no)}${E.idBox("Submitted", mdy(a.created_at))}${E.idBox("Phone", a.phone)}${E.idBox("Email", a.email)}</div></div></section>
      <div class="docgrid">${E.docCard({ key: "ja", title: `Job Application Form ${a.application_no}`, sub: "Print, have the applicant sign it, then upload the signed copy", ownerType: "job_application", ownerId: a.id, att, print: () => printJobApp(a), canUpload: isAdmin(),
        approved: jaApproved(a) ? { name: a.approved_by_name, at: a.approved_at } : null })}</div>
      ${isAdmin() && a.status === "submitted" ? `<fieldset class="opt review"><legend>EMON HASAN's Approval</legend><ol class="steps">
        <li><b>Print</b> · applicant signs</li>
        <li><b>Upload the form signed by the applicant:</b> ${signed ? `<span class="ok-txt">✔ Uploaded.</span>` : `<span class="bad-txt">not uploaded yet</span> — press <b>Upload Signed Copy</b> on the form card.`}</li>
        <li><b>Choose access</b> for the new employee:<div class="fields wide" style="margin-top:6px">${accessFields("staff", ["customers"])}</div></li>
        <li><b>ID card valid:</b> 3 months, 6 months, 1 year or 2 years, chosen when the card is made. A 3-month card is a Temporary Employee ID</li>
        <li><b>Decide:</b><div class="fields wide"><label for="jaNote">Note</label><input type="text" id="jaNote" placeholder="Optional"></div>
          <div class="btnrow"><button type="button" class="btn ok" id="jaApprove" ${signed ? "" : 'disabled title="Upload the signed application form first"'}>Approve — Create Employee</button><button type="button" class="btn danger" id="jaReject">Reject</button></div></li>
      </ol></fieldset>` : ""}
      <div class="cols">
        <div><h3>Personal Info</h3>${E.kvTable([["Present Address", a.present_address], ["Permanent Address", a.permanent_address], ["Father's Name", a.father_name], ["Mother's Name", a.mother_name], ["Wife's / Husband's Name", a.spouse_name], ["Date of Birth", E.mdy(a.date_of_birth)], ["Birth Place", a.birth_place], ["BRC / NID / Passport No", a.id_number], ["Gender", (a.gender || "").toUpperCase()], ["Religion", a.religion], ["Blood Group", a.blood_group],
          ["Emergency Contact", a.emergency_name], ["Relationship", a.emergency_relation], ["Emergency Contact No", a.emergency_phone], ["Emergency Address", a.emergency_address]])}</div>
        <div><h3>Position</h3>${E.kvTable([["Position", a.position_title], ["Company", a.company_name], ["Monthly Salary", a.apply_salary != null ? peso(a.apply_salary) : ""], ["Duty Hours", a.apply_duty_hours], ["Joining Date", E.mdy(a.apply_joining_date)]])}</div>
      </div>
      <h3>Work Experience</h3>${E.grid({ cols: [{ label: "Company", get: (r) => r.company || "" }, { label: "Position", get: (r) => r.position || "" }, { label: "From", get: (r) => r.from || "" }, { label: "To", get: (r) => r.to || "" }], rows: exp, empty: "No previous experience." })}
      <h3>Files</h3>${E.filesHtml(att.filter((x) => x.kind !== "signed_form"), "No requirements uploaded.")}
      <div class="btnrow rec-foot">${tools("job_applications", a, `Job application ${a.application_no}`, { reload: () => V.jobapp(id), afterDelete: () => (location.hash = "applications") })}${E.closeBtns("#applications")}</div>`;
    E.bindFiles($("#main"));
    E.bindDocCards($("#main"), () => V.jobapp(id));
    bindTools($("#main"));
    if ($("#jaApprove")) $("#jaApprove").onclick = async (e) => {
      const acc = readAccess(), btn = e.currentTarget;
      btn.disabled = true; // 3.35: one employee is made, never two
      const { data, error } = await sb.rpc("review_job_application", { p_id: id, p_action: "approve", p_role: acc.role, p_modules: acc.modules, p_note: $("#jaNote").value.trim() || null });
      if (error) { btn.disabled = false; return fail(error, "Could not approve"); }
      toast(`Approved ${data.approval_no}. Saving the ID card PDF…`);
      if (await E.saveApprovedCard(data.employee_id)) toast("ID card PDF saved.");
      V.jobapp(id);
    };
    if ($("#jaReject")) $("#jaReject").onclick = async () => {
      if (!(await E.confirmBox(`Reject the job application of <b>${esc(a.full_name)}</b>? The applicant will be notified.`, { ok: "Reject", danger: true }))) return;
      const { error } = await sb.rpc("review_job_application", { p_id: id, p_action: "reject", p_note: $("#jaNote").value.trim() || null });
      if (error) return fail(error, "Could not reject");
      toast("Application rejected."); V.jobapp(id);
    };
    E.setRecords(`Application: ${a.application_no}`);
  };

  // ======================================================================
  // 7. Project — application with budget, approval, payments against total cost
  // ======================================================================
  const PRJ_COLS = [
    { label: "Project No", get: (r) => r.project_no }, { label: "Title", get: (r) => r.title }, { label: "Location", get: (r) => r.location || "" },
    { label: "Start", get: (r) => mdy(r.start_date) }, { label: "Total Cost", key: "total_cost", num: true, get: (r) => peso(r.total_cost) },
    { label: "Paid", key: "total_paid", num: true, get: (r) => peso(r.total_paid) }, { label: "Remaining", key: "remaining", num: true, get: (r) => peso(r.remaining) },
    { label: "Status", html: (r) => pill(r.status) }
  ];
  // A budget line's qty is optional: empty when it was left out.
  const qtyOf = (l) => (l.qty == null ? "" : Number(l.qty).toLocaleString("en-PH", { maximumFractionDigits: 2 }));
  V.projects = async () => {
    E.shell("projects", "Projects", `${E.eoTabs("projects")}
      <div class="tabs" id="pjTabs"><button type="button" class="on" data-f="approved">Approved</button><button type="button" data-f="pending">Waiting for Approval</button><button type="button" data-f="completed">Completed</button><button type="button" data-f="rejected">Rejected</button><button type="button" data-f="">All</button></div>
      <div class="btnrow act-tiles">${E.canWrite("projects") ? `<a class="btn primary" href="#newproject">${ic("plus")} New Project</a>` : ""}</div><div id="pjRes">${busy()}</div>`);
    const fresh = E.loadGuard();
    const run = async (f) => {
      const ok = fresh(); // 3.35: the tab chosen last wins
      $("#pjRes").innerHTML = busy();
      let q = sb.from("project_balances").select("*").order("created_at", { ascending: false });
      if (f) q = q.eq("status", f);
      const { data, error } = await q;
      if (!ok()) return;
      if (error) return fail(error, "Could not load projects");
      const rows = data || [];
      const sum = (k) => peso(rows.reduce((s, r) => s + num(r[k]), 0));
      $("#pjRes").innerHTML = E.grid({ cols: PRJ_COLS, rows, onRow: true, foot: { total_cost: sum("total_cost"), total_paid: sum("total_paid"), remaining: sum("remaining") }, empty: "No projects here." });
      E.bindGrid($("#pjRes"), rows, (r) => (location.hash = "project/" + r.id));
      E.setRecords(`Projects: ${rows.length}`);
    };
    $$("#pjTabs button").forEach((b) => (b.onclick = () => { $$("#pjTabs button").forEach((x) => x.classList.toggle("on", x === b)); run(b.dataset.f); }));
    run("approved");
  };

  V.newproject = () => {
    if (!E.canWrite("projects")) { location.hash = "projects"; return; }
    E.shell("newproject", "New Project", `
      <form class="window" id="pjForm" novalidate><div class="wtitle">Project Details</div><div class="wbody">
        <fieldset class="opt"><legend>Project</legend><div class="formgrid">
          <div class="fields wide"><label for="pjTitle">Project Title *</label><input type="text" id="pjTitle" required>
            <label for="pjLoc">Location</label><input type="text" id="pjLoc">
            <label for="pjDesc">Description</label><textarea id="pjDesc" rows="3"></textarea></div>
          <div class="fields wide"><label for="pjStart">Start Date</label><input type="date" id="pjStart">
            <label for="pjEnd">Target End Date</label><input type="date" id="pjEnd"></div></div></fieldset>
        <fieldset class="opt"><legend>Budget</legend>
          <div class="grid-scroll"><table class="grid budget"><thead><tr><th>Description *</th><th class="num">Qty (optional)</th><th class="num">Amount *</th><th></th></tr></thead><tbody id="pjLines"></tbody>
          <tfoot><tr><td colspan="2" class="num">Total Project Cost</td><td class="num" id="pjTotal">0.00</td><td></td></tr></tfoot></table></div>
          <div class="btnrow"><button type="button" class="btn" id="pjAdd">+ Add Budget Line</button></div>
          <small id="pjWords"></small></fieldset>
      </div><div class="wfoot"><a class="btn" href="#projects">Cancel</a><button type="submit" class="btn primary">Submit for Approval</button></div></form>`);
    const recalc = () => {
      const t = Math.round($$("#pjLines .a").reduce((s, i) => s + num(i.value), 0) * 100) / 100;
      $("#pjTotal").textContent = peso(t); $("#pjWords").textContent = t ? words(t) : ""; return t;
    };
    const addLine = () => {
      const tr = document.createElement("tr");
      tr.innerHTML = `<td><input type="text" class="d" aria-label="Description"></td><td><input type="number" class="q" min="0" step="0.01" placeholder="Optional" aria-label="Qty (optional)"></td>
        <td><input type="number" class="a" min="0" step="0.01" placeholder="0.00" aria-label="Amount"></td><td><button type="button" class="btn danger" aria-label="Remove line">✕</button></td>`;
      $("#pjLines").appendChild(tr);
      $$("input", tr).forEach((i) => (i.oninput = recalc));
      $("button", tr).onclick = () => { tr.remove(); recalc(); };
    };
    $("#pjAdd").onclick = addLine; addLine(); addLine();
    $("#pjForm").onsubmit = async (e) => {
      e.preventDefault();
      const title = $("#pjTitle").value.trim();
      if (!title) return toast("Enter the project title.", true);
      const all = $$("#pjLines tr").map((tr) => ({ description: $(".d", tr).value.trim(), q: $(".q", tr).value.trim(), amount: num($(".a", tr).value) }));
      const lines = all.filter((l) => l.description || l.q || l.amount);
      if (!lines.length) return toast("Add at least one budget line with its description and amount.", true);
      if (lines.some((l) => !l.description)) return toast("Enter the description of each budget line.", true);
      if (lines.some((l) => !(l.amount > 0))) return toast("Enter the amount of each budget line.", true);
      if (lines.some((l) => l.q !== "" && !(num(l.q) > 0))) return toast("The qty must be more than 0, or leave it empty.", true);
      const total = lines.reduce((s, l) => s + l.amount, 0);
      E.setBusy(e.target, true, "Submitting");
      const { data: pr, error } = await sb.from("projects").insert({ title, location: $("#pjLoc").value.trim() || null, description: $("#pjDesc").value.trim() || null,
        start_date: $("#pjStart").value || null, end_date: $("#pjEnd").value || null, total_cost: Math.round(total * 100) / 100 }).select().single();
      if (error) { E.setBusy(e.target, false); return fail(error, "Could not submit the project"); }
      const { error: e2 } = await sb.from("project_items").insert(lines.map((l) => ({ project_id: pr.id, description: l.description, qty: l.q === "" ? null : num(l.q), amount: l.amount })));
      if (e2) fail(e2, "Project saved, but the budget lines could not be saved");
      toast(`Project ${pr.project_no} submitted.`); location.hash = "project/" + pr.id;
    };
  };

  V.project = async (id) => {
    E.shell("project", "Project", busy());
    const here = E.stillHere();
    // 3.35: the project and its lines, payments and files are asked for at the same time (all need only the id)
    const [{ data: pr }, items, pays, att] = await Promise.all([
      sb.from("project_balances").select("*").eq("id", id).maybeSingle(),
      sb.from("project_items").select("*").eq("project_id", id).order("id"),
      sb.from("project_payments").select("*").eq("project_id", id).order("pay_date"),
      E.attachmentsOf("project", id)]);
    if (!here()) return; // not drawn over the page the person went to
    if (!pr) { $("#main").innerHTML = `<div class="empty">Project not found. <a href="#projects">Back</a></div>`; return; }
    E.loadSigners?.([pr.created_by]); // 3.99.168: the signature of who prepared it, for the print
    const lines = items.data || [], payments = pays.data || [];
    // the receipt of each payment (the newest one), to open it from the list
    const rcpts = payments.length ? (await sb.from("attachments").select("*").eq("owner_type", "project_payment").in("owner_id", payments.map((r) => r.id)).order("created_at")).data || [] : [];
    if (!here()) return;
    const rcptOf = Object.fromEntries(rcpts.map((f) => [f.owner_id, f]));
    const w = E.canWrite("projects");
    // approved by the Director: the project application is printed with the Director's signature
    const signed = ["approved", "completed"].includes(pr.status) && !!pr.approved_by_name;
    const printApp = () => E.openPreview(`Project ${pr.project_no}`, [`${E.printHead("PROJECT APPLICATION", `<img src="${E.pdf417DataUrl("EMONPRJ|" + pr.project_no)}" alt="" class="ph-bar"><div class="mono">${esc(pr.project_no)}</div>`)}
      <div class="iv-doc">${E.box("Project", E.cellRows([["Project Title", pr.title, "w"], ["Location", pr.location], ["Start Date", mdy(pr.start_date)], ["End Date", mdy(pr.end_date)], ["Description", pr.description, "w"]], 3))}
      ${E.box("Project Budget", `<table class="ptl pg-flow"><thead><tr><th>#</th><th>Description</th><th class="num">Qty</th><th class="num">Amount</th></tr></thead><tbody>
        ${lines.map((l, i) => `<tr><td>${i + 1}</td><td>${esc(l.description)}</td><td class="num">${esc(qtyOf(l))}</td><td class="num">${peso(l.amount)}</td></tr>`).join("")}</tbody></table>
        ${E.sumRows([["Total Project Cost", `PHP ${peso(pr.total_cost)}`, "bal", words(pr.total_cost)]])}`)}</div>
      ${E.sigs(`Prepared by: ${esc(pr.created_by_name || "")}${E.eoidOf?.(pr.created_by) ? ` · ${esc(E.eoidOf(pr.created_by))}` : ""}`, signed ? "Approved by" : "Approved by / Date", signed ? E.approvedBy(null, pr.approved_by_name, pr.approved_at) : null, E.signerBy(pr.created_by))}`], { date: pr.created_at });
    $(".band h1").textContent = `Project › ${pr.project_no}`;
    $("#main").innerHTML = `
      <div class="window"><div class="wtitle">${esc(pr.project_no)} — ${esc(pr.title)} ${pill(pr.status)}</div><div class="wbody">
        <div class="formgrid"><div class="fields wide"><span>Location</span><span>${esc(pr.location || "—")}</span><span>Description</span><span>${esc(pr.description || "—")}</span>
          <span>Start / End</span><span>${mdy(pr.start_date) || "—"} → ${mdy(pr.end_date) || "—"}</span></div>
          <div class="fields wide"><span>Submitted By</span><span>${esc(pr.created_by_name || "")}</span><span>Approved By</span><span>${esc(pr.approved_by_name || "—")}${pr.approved_at ? ` · ${mdy(pr.approved_at)}` : ""}</span>
          <span>Note</span><span>${esc(pr.status_note || "")}</span></div></div>
        <div class="tiles"><div class="tile"><div class="k">Project Cost</div><div class="v">PHP ${peso(pr.total_cost)}</div></div>
          <div class="tile ok"><div class="k">Paid</div><div class="v">PHP ${peso(pr.total_paid)}</div></div>
          <div class="tile ${num(pr.remaining) > 0 ? "warn" : "ok"}"><div class="k">Remaining</div><div class="v">PHP ${peso(pr.remaining)}</div></div></div>
        <div class="docgrid">${E.docCard({ key: "prj", title: `Project Application ${pr.project_no}`, sub: "Check it, then EMON HASAN approves it", ownerType: "project", ownerId: pr.id, att, print: printApp, canUpload: false, kind: "approval", copyName: "Approved Document",
          approved: signed ? { name: pr.approved_by_name, at: pr.approved_at } : null })}</div>
        <div><b>Project Budget</b>${E.grid({ cols: [{ label: "Description", get: (r) => r.description }, { label: "Qty", num: true, get: qtyOf }, { label: "Amount", key: "amount", num: true, get: (r) => peso(r.amount) }], rows: lines, foot: { amount: peso(pr.total_cost) } })}</div>
        ${pr.status === "pending" ? `<fieldset class="opt review"><legend>Approval</legend>
          <ol class="steps"><li><b>Check</b> the project application above (Print / Download).</li>
          ${isAdmin() ? `<li><b>Decide:</b> your signature is printed when you approve.<div class="fields wide"><label for="pjNote">Note</label><input type="text" id="pjNote"></div>
            <div class="btnrow"><button type="button" class="btn ok" data-pa="approve">Approve Project</button><button type="button" class="btn danger" data-pa="reject">Reject</button></div></li>` : "<li>Waiting for EMON HASAN to approve.</li>"}</ol></fieldset>` : ""}
        ${pr.status === "approved" && w ? `<form class="opt" id="ppForm" novalidate style="border:1px solid var(--panel-line);background:var(--panel);padding:8px 10px"><b>Record Payment</b>
          <div class="formgrid"><div class="fields wide"><label for="ppDate">Date</label><input type="date" id="ppDate" value="${isoToday()}">
            <label for="ppAmt">Amount *</label><input type="number" id="ppAmt" min="0.01" step="0.01">
            <label for="ppBy">Received By *</label><input type="text" id="ppBy"></div>
          <div class="fields wide"><label for="ppMethod">Method</label><select id="ppMethod"><option>Cash</option><option>Bank Transfer</option><option>Online Transfer</option><option>Cheque</option></select>
            <label for="ppRef">Reference No</label><input type="text" id="ppRef">
            ${E.fileField("ppRcpt", "Receipt", 'accept="image/*,application/pdf"')}</div></div>
          <div class="btnrow"><button class="btn primary" type="submit">Save Payment</button>${isAdmin() ? `<button class="btn" type="button" data-pa="complete">Mark Project Completed</button>` : ""}</div></form>` : ""}
        <div><b>Payments</b>${E.grid({ cols: [{ label: "Payment No", get: (r) => r.payment_no }, { label: "Date", get: (r) => mdy(r.pay_date) }, { label: "Received By", get: (r) => r.received_by }, { label: "Method", get: (r) => r.method || "" }, { label: "Reference No", get: (r) => r.reference_no || "" }, { label: "Amount", key: "amount", num: true, get: (r) => peso(r.amount) }, { label: "Recorded By", get: (r) => r.created_by_name || "" },
          { label: "Receipt", html: (r) => rcptOf[r.id] ? `<button type="button" class="btn small" data-open="${esc(rcptOf[r.id].storage_path)}" data-mime="${esc(rcptOf[r.id].mime || "")}" data-name="${esc(rcptOf[r.id].file_name)}">${ic("eye")} View</button>` : "—" },
          { label: "", html: (r) => tools("project_payments", r, `Project payment ${r.payment_no}`, { reload: () => V.project(id) }) }], rows: payments, foot: { amount: peso(pr.total_paid) }, empty: pr.status === "approved" ? "No payments yet." : "Payments can be recorded after the project is approved." })}</div>
        <div><b>Other Files</b>${E.filesHtml(att.filter((a) => a.kind !== "approval"), "No other files.")}</div>
      </div><div class="wfoot rec-foot">${tools("projects", pr, `Project ${pr.project_no}`, { reload: () => V.project(id), afterDelete: () => (location.hash = "projects") })}<button type="button" class="btn" id="pjStmt">${ic("print")} Print Payment Record</button>${E.closeBtns("#projects")}</div></div>`;
    E.bindFiles($("#main"));
    E.bindDocCards($("#main"), () => V.project(id));
    bindTools($("#main"));
    $$("[data-pa]").forEach((b) => (b.onclick = async () => {
      b.disabled = true; // 3.36: one decision at a time
      const r = await sb.rpc("project_action", { p_id: id, p_action: b.dataset.pa, p_note: $("#pjNote")?.value.trim() || null });
      if (r.error) { b.disabled = false; return fail(r.error, "Could not update the project"); }
      toast(`${pr.project_no} is now ${r.data.status.toUpperCase()}.`); V.project(id);
    }));
    if ($("#ppForm")) $("#ppForm").onsubmit = async (e) => {
      e.preventDefault();
      const amt = num($("#ppAmt").value), by = $("#ppBy").value.trim();
      if (amt <= 0) return toast("Enter the amount.", true);
      if (!by) return toast("Enter who received the payment.", true);
      if (amt > num(pr.remaining)) toast(`Note: this is more than the remaining PHP ${peso(pr.remaining)}.`, true);
      E.setBusy(e.target, true, "Saving");
      const { data: p, error } = await sb.from("project_payments").insert({ project_id: id, pay_date: $("#ppDate").value || isoToday(), amount: amt, received_by: by, method: $("#ppMethod").value, reference_no: $("#ppRef").value.trim() || null }).select().single();
      if (error) { E.setBusy(e.target, false); return fail(error, "Could not save the payment"); }
      const f = await E.uploadRecords("project_payment", p.id, "receipt", E.filesOf("ppRcpt"));
      toast(`Payment ${p.payment_no} saved. Remaining: PHP ${peso(num(pr.remaining) - amt)}${f ? ". The receipt failed to upload." : ""}`, f > 0); V.project(id);
    };
    $("#pjStmt").onclick = () => E.openPreview(`Project Payment Record ${pr.project_no}`, E.listingPages({
      title: "Project Payment Record", range: `${pr.project_no} · ${pr.title}`,
      cols: [{ label: "Payment No", get: (r) => r.payment_no }, { label: "Date", get: (r) => mdy(r.pay_date) }, { label: "Received By", get: (r) => r.received_by }, { label: "Method", get: (r) => r.method || "" }, { label: "Reference No", get: (r) => r.reference_no || "" }, { label: "Amount", num: true, get: (r) => peso(r.amount) }],
      rows: payments,
      summary: { title: "Project Summary (PHP)", cols: ["Item", "", "Amount"], rows: [["Total Project Cost", "", peso(pr.total_cost)], ["Total Paid", `${payments.length} payment${payments.length === 1 ? "" : "s"}`, peso(pr.total_paid)]], total: ["Remaining", "", peso(pr.remaining)] },
      details: [["Status", pr.status.toUpperCase()], ["Approved By", pr.approved_by_name || "—"]]
    }));
    E.setRecords(`Project: ${pr.project_no}`);
  };

  // ======================================================================
  // 8. Billing — companies, their accounts and payment vouchers. Each company is paid in PHP, in BDT, or in
  // both (PHP × rate = BDT), and all of its records show only that currency.
  // ======================================================================
  const RATE_KEY = "eoLastRate";
  const lastRate = () => { try { return localStorage.getItem(RATE_KEY) || ""; } catch (_) { return ""; } };
  const CUR = { PHP: "PHP", BDT: "BDT", BOTH: "PHP, BDT" };
  const curOf = (c) => (c && CUR[c.currency] ? c.currency : "BOTH");
  const showPhp = (cur) => cur !== "BDT";
  const showBdt = (cur) => cur !== "PHP";
  const money = (n) => (n == null ? "—" : peso(n));
  const rateText = (r) => (r == null ? "—" : Number(r).toFixed(4));
  // A voucher's main amount: taka when it has a BDT amount, otherwise pesos.
  const amountText = (v) => (v.amount_bdt != null ? bdt(v.amount_bdt) : `PHP ${peso(v.amount_php)}`);
  const amountWords = (v) => (v.amount_bdt != null ? words(v.amount_bdt, "TAKA") : words(v.amount_php));
  const voucherCols = (cur) => [
    { label: "Voucher No", get: (r) => r.voucher_no }, { label: "Date", get: (r) => mdy(r.pay_date) },
    { label: "Account", get: (r) => r.pay_accounts ? `${r.pay_accounts.account_name}${r.pay_accounts.account_number ? " · " + r.pay_accounts.account_number : ""}` : "—" },
    ...(showPhp(cur) ? [{ label: "Amount (PHP)", key: "amount_php", num: true, get: (r) => money(r.amount_php) }] : []),
    ...(cur === "BOTH" ? [{ label: "Rate", num: true, get: (r) => rateText(r.exchange_rate) }] : []),
    ...(showBdt(cur) ? [{ label: "Amount (BDT)", key: "amount_bdt", num: true, html: (r) => `<b class="bdt">${money(r.amount_bdt)}</b>` }] : [])
  ];
  const ym = (iso) => String(iso).slice(0, 7);

  // SQL 270: ONE BILLING, in the Manila Office: every company (MODINA FASHION too; its own menu item opens its page)
  const isModina = (c) => c?.e_bills ?? /MODINA/i.test(c?.name || "");
  const markMenu = (k) => $$("#drawer a").forEach((a) => a.classList.toggle("active", a.getAttribute("href") === "#" + k));
  V.modina = async () => {
    E.shell("modina", "Modina Fashion", busy());
    if (!E.canOpen("billing")) { location.replace("#inventory"); return; } // e-bills only
    const here = E.stillHere();
    const { data, error } = await sb.from("pay_companies").select("*").order("name");
    if (!here()) return;
    if (error) return fail(error, "Could not load the company");
    const list = (data || []).filter(isModina);
    if (list.length === 1) { location.replace("#paycompany/" + list[0].id); return; }
    $("#main").innerHTML = list.length ? `<div class="reg-cards">${list.map((c) => `<a class="reg-card" href="#paycompany/${esc(c.id)}"><span class="reg-ic">${ic("building")}</span><div><b>${esc(c.name)}</b><small>${esc(c.address || "Payments, vouchers and e-bills")}</small></div><span class="reg-go">${ic("next")}</span></a>`).join("")}</div>`
      : `<div class="empty">MODINA FASHION is not in Billing yet. <a href="#billing">Open Billing</a></div>`;
  };
  V.billing = async () => {
    const w = E.canWrite("billing");
    E.shell("billing", "Billing", `${E.eoTabs("billing")}
      <div class="tiles" id="blTiles">${["Companies", "Total Paid (PHP)", "Total Paid (BDT)", "This Month (BDT)"].map((k) => `<div class="tile"><div class="k">${k}</div><div class="v"><span class="spin sm"></span></div></div>`).join("")}</div>
      <div class="btnrow act-tiles">${w ? `<a class="btn primary" href="#newvoucher">${ic("plus")} New Payment</a><a class="btn" href="#newpaycompany">${ic("plus")} Add Company</a>` : ""}${isAdmin() ? `<a class="btn" href="#boxsheet">${ic("box")} Box Sheet</a>` : ""}</div>
      <div id="blRes">${busy()}</div>`);
    const here = E.stillHere();
    // 3.99.127: the vouchers too: this month's (PAID / NOT PAID YET) and the last voucher of each company
    const ym = E.isoToday().slice(0, 7);
    const [{ data, error }, vq] = await Promise.all([sb.from("pay_company_totals").select("*").order("name"),
      E.allRows(() => sb.from("pay_vouchers").select("company_id, voucher_no, pay_date, created_at").order("pay_date", { ascending: false }).order("created_at", { ascending: false }).order("voucher_no"))]);
    if (!here()) return; // 3.35: another page was opened while the list loaded
    const lastV = new Map(), monthN = new Map();
    for (const v of vq.data || []) {
      if (!lastV.has(v.company_id)) lastV.set(v.company_id, v);
      if (String(v.pay_date || "").slice(0, 7) === ym) monthN.set(v.company_id, (monthN.get(v.company_id) || 0) + 1);
    }
    if (error) return fail(error, "Could not load billing");
    const rows = data || [];
    const sum = (k) => rows.reduce((s, r) => s + num(r[k]), 0);
    const tiles = [["", rows.length], ["", "PHP " + peso(sum("total_php"))], ["ok", bdt(sum("total_bdt"))], ["ok", bdt(sum("month_bdt"))]];
    $$("#blTiles .tile").forEach((t, i) => { t.className = "tile " + tiles[i][0]; $(".v", t).textContent = tiles[i][1]; });
    rows.forEach((r, i) => { r._no = i + 1; r._last = lastV.get(r.id); r._month = monthN.get(r.id) || 0; });
    $("#blRes").innerHTML = E.grid({ cols: [
      { label: "No.", num: true, get: (r) => r._no },
      { label: "Company", get: (r) => r.name }, { label: "Status", html: (r) => pill(r.status || "active") },
      { label: "Currency", get: (r) => CUR[curOf(r)] }, { label: "Accounts", num: true, get: (r) => r.accounts_count }, { label: "Vouchers", num: true, get: (r) => r.vouchers_count },
      { label: "This Month", html: (r) => (r.status === "suspended" ? "—" : r._month ? pill("paid", `PAID · ${r._month} VOUCHER${r._month === 1 ? "" : "S"}`) : pill("unpaid", "NOT PAID YET")) },
      { label: "Last Voucher", html: (r) => (r._last ? `<b class="mono nw">${esc(r._last.voucher_no || "")}</b><br><small>${esc(mdy(r._last.pay_date))}</small>` : "—") }],
      rows, onRow: true, empty: "No companies yet. Press Add Company." }); // 3.99.128: no amount columns (the totals are in the tiles)
    E.bindGrid($("#blRes"), rows, (r) => (location.hash = "paycompany/" + r.id));
    E.setRecords(`Companies: ${rows.length}`);
  };

  // Two tick boxes: tick PHP, BDT or both.
  const curChoice = (name, on = "BOTH") => `<div class="subj-grid">${["PHP", "BDT"].map((k) => `<label class="subj"><input type="checkbox" name="${name}" value="${k}" ${on === k || on === "BOTH" ? "checked" : ""}><span>${k}</span></label>`).join("")}</div>
    `;
  const curPicked = (name) => { const on = [...document.querySelectorAll(`input[name=${name}]:checked`)].map((i) => i.value); return on.length === 2 ? "BOTH" : on[0] || ""; };
  V.newpaycompany = () => {
    if (!E.canWrite("billing")) { location.hash = "billing"; return; }
    E.shell("newpaycompany", "New Company", `
      <form class="window" id="pcForm" novalidate><div class="wtitle">Company</div><div class="wbody">
        <div class="formgrid"><div class="fields wide">
          <label for="pcName">Company Name *</label><input type="text" id="pcName" required placeholder="e.g. Modina Apparels Pvt Ltd">
          <input type="hidden" id="pcPerson" value="">
          <label for="pcContact">Phone / Email</label><input type="text" id="pcContact" placeholder="e.g. 01711000000">
          <label for="pcAddr">Address</label><input type="text" id="pcAddr" placeholder="e.g. Gulshan 1, Dhaka, Bangladesh">
          <label for="pcNotes">Notes</label><input type="text" id="pcNotes"></div>
          <div class="fields wide"><label for="pcPhoto">Profile Photo</label><input type="file" id="pcPhoto" accept="image/*"><span></span><div id="pcPrev" class="rcpt-prev">No photo chosen</div></div></div>
        <fieldset class="opt"><legend>Currency</legend>${curChoice("pcCur")}</fieldset>
        <fieldset class="opt"><legend>First Account</legend><div class="formgrid">
          <div class="fields wide"><label for="paName">Account Name</label><input type="text" id="paName"><label for="paNo">Account Number</label><input type="text" id="paNo"></div>
          <div class="fields wide"><label for="paBank">Bank Name</label><input type="text" id="paBank"><label for="paBranch">Branch</label><input type="text" id="paBranch"></div></div></fieldset>
      </div><div class="wfoot"><a class="btn" href="#billing">Cancel</a><button type="submit" class="btn primary">Save Company</button></div></form>`);
    $("#pcPhoto").onchange = (e) => {
      const f = e.target.files[0];
      $("#pcPrev").innerHTML = f ? `<img src="${URL.createObjectURL(f)}" alt="Photo preview">` : "No photo chosen";
    };
    $("#pcForm").onsubmit = async (e) => {
      e.preventDefault();
      const v = (i) => $("#" + i).value.trim();
      if (!v("pcName")) return toast("Enter the company name.", true);
      const currency = curPicked("pcCur");
      if (!currency) return toast("Tick PHP, BDT or both.", true);
      E.setBusy(e.target, true, "Saving");
      const id = E.uuid();
      const photo_path = await uploadPhoto("pay_company", id, $("#pcPhoto").files[0]);
      const { data: co, error } = await sb.from("pay_companies").insert({ id, name: v("pcName"), contact_person: v("pcPerson") || null, contact: v("pcContact") || null,
        address: v("pcAddr") || null, notes: v("pcNotes") || null, currency, photo_path, office: "manila" }).select().single();
      if (error) { E.setBusy(e.target, false); return fail(error, "Could not save the company"); }
      if (v("paName")) {
        const { error: e2 } = await sb.from("pay_accounts").insert({ company_id: co.id, account_name: v("paName"), account_number: v("paNo") || null, bank_name: v("paBank") || null, branch_name: v("paBranch") || null });
        if (e2) fail(e2, "Company saved, but the account could not be saved");
      }
      toast(`${co.name} added.`); location.hash = "paycompany/" + co.id;
    };
  };

  V.paycompany = async (id) => {
    E.shell("paycompany", "Company", busy());
    const here = E.stillHere();
    const [co, accs, vs, ebs, stf, oq] = await Promise.all([
      sb.from("pay_company_totals").select("*").eq("id", id).maybeSingle(),
      sb.from("pay_accounts").select("*").eq("company_id", id).order("account_name"),
      sb.from("pay_vouchers").select("*, pay_accounts(account_name,account_number,bank_name,branch_name)").eq("company_id", id).order("pay_date", { ascending: false }).order("voucher_no", { ascending: false }),
      // 3.99.131: the company's e-bills: bill amount, shipping bill, total, net sales, profit
      E.canOpen("inventory") || E.canOpen("ebill") ? sb.from("stock_bill_totals").select("id, bill_no, batch_no, total_boxes, total_cost, release_bdt, shipping_cost, bill_total, net_sales, total_expenses, profit, status, shipment_date").eq("company_id", id).order("created_at", { ascending: false }).then((r) => r, () => ({ data: [] })) : { data: [] },
      // 3.99.142: the employees assigned to this company (114)
      { error: true }, // 3.99.619: a company has no employees
      sb.from("pay_companies").select("*").eq("id", id).maybeSingle().then((r) => r, () => ({ data: null })) // MODINA FASHION: its own menu item
    ]);
    const c = co.data;
    const photo = c?.photo_path ? await E.signedUrl(c.photo_path) : "";
    if (!here()) return; // another page was opened while this one loaded
    if (!c) { $("#main").innerHTML = `<div class="empty">Company not found. <a href="#billing">Back</a></div>`; return; }
    const ebills = ebs?.data || [], staffOn = !stf?.error && !!E.staffHtml, staff = stf?.data || [];
    const accounts = accs.data || [], vouchers = vs.data || [];
    const w = E.canWrite("billing");
    if (isModina(oq?.data || c)) markMenu("modina");
    const suspended = c.status === "suspended";
    const cur = curOf(c);
    const months = [...new Set(vouchers.map((v) => ym(v.pay_date)))].sort().reverse().map((m) => {
      const list = vouchers.filter((v) => ym(v.pay_date) === m);
      return { month: m + "-01", count: list.length, php: list.reduce((s, v) => s + num(v.amount_php), 0), bdt: list.reduce((s, v) => s + num(v.amount_bdt), 0), list };
    });
    const accTotals = new Map(); vouchers.forEach((v) => { const t = accTotals.get(v.account_id) || [0, 0]; t[0] += num(v.amount_php); t[1] += num(v.amount_bdt); accTotals.set(v.account_id, t); });
    const tiles = [
      // 3.22: the profile shows this month's payments only (no all-time total)
      ...(showPhp(cur) ? [["", "This Month (PHP)", "PHP " + peso(c.month_php)]] : []), ...(showBdt(cur) ? [["ok", "This Month (BDT)", bdt(c.month_bdt)]] : [])];
    $(".band h1").textContent = `Billing › ${c.name}`;
    $("#main").innerHTML = `
      ${suspended ? `<div class="banner warn">⚠ SUSPENDED. No new payments until the company is active again.${c.status_note ? " " + esc(c.status_note) : ""}</div>` : ""}
      <section class="cust-hero">${photoBox(photo, E.initials(c.name))}
        <div class="ch-main"><div class="ch-name"><h2>${esc(c.name)}</h2>${pill(c.status || "active")}</div>
          <div class="ch-sub">${esc([c.address || c.country, c.contact].filter(Boolean).join(" · ") || "—")}</div>
          <div class="ch-ids">${E.idBox("Currency", CUR[cur])}${E.idBox("Accounts", String(accounts.length))}${E.idBox("Vouchers", String(vouchers.length))}${E.idBox("Last Paid", mdy(c.last_paid))}${E.idBox("Added By", c.created_by_name)}</div>

          ${w ? `<div class="btnrow"><label class="btn small" for="pcPhoto">${ic("camera")} ${photo ? "Change Photo" : "Add Photo"}</label><input type="file" id="pcPhoto" accept="image/*" hidden></div>` : ""}</div></section>
      <div class="tiles">${tiles.map(([k, l, v]) => `<div class="tile ${k}"><div class="k">${l}</div><div class="v">${v}</div></div>`).join("")}</div>
      <div class="actionbar">${w && !suspended ? `<a class="btn primary" href="#newvoucher/${c.id}">${ic("plus")} New Payment</a>` : ""}<button type="button" class="btn" id="pcRecord">${ic("download")} Download Payment Record</button>${S.mainDirector ? `<button type="button" class="btn" id="pcLog">${ic("download")} Download Log</button>${E.logBtn("pcLogPrint")}` : ""}
        <span class="grow"></span>${tools("pay_companies", c, c.name, { reload: () => V.paycompany(id), afterDelete: () => (location.hash = "billing") })}</div>
      <div class="tabs" id="pcTabs"><button type="button" class="on" data-t="0">Payment Vouchers (${vouchers.length})</button><button type="button" data-t="1">Monthly Records (${months.length})</button><button type="button" data-t="2">Accounts (${accounts.length})</button>${ebills.length ? `<button type="button" data-t="3">E-Bills (${ebills.length})</button>` : ""}${staffOn ? `<button type="button" data-t="4">Employees (${staff.length})</button>` : ""}</div>
      <div class="tabpanes" id="pcPanes">
        <div data-p="0"><div id="pcVouchers">${E.grid({ cols: voucherCols(cur), rows: vouchers, onRow: true, foot: { amount_php: peso(c.total_php), amount_bdt: `<b class="bdt">${peso(c.total_bdt)}</b>` }, empty: "No payments yet." })}</div></div>
        <div data-p="1" hidden><div id="pcMonths">${E.grid({ cols: [{ label: "Month", get: (r) => monthText(r.month) }, { label: "Vouchers", num: true, get: (r) => r.count },
          ...(showPhp(cur) ? [{ label: "Total (PHP)", num: true, get: (r) => peso(r.php) }] : []), ...(showBdt(cur) ? [{ label: "Total (BDT)", num: true, html: (r) => `<b class="bdt">${peso(r.bdt)}</b>` }] : []),
          { label: "", html: () => `<span class="btn">${ic("download")} Download</span>` }], rows: months, onRow: true, empty: "No payments yet." })}</div></div>
        <div data-p="2" hidden>
          ${w ? `<form class="opt inline-form" id="paForm" novalidate><b>Add Account</b><div class="formgrid">
            <div class="fields wide"><label for="paName">Account Name *</label><input type="text" id="paName"><label for="paNo">Account Number</label><input type="text" id="paNo"></div>
            <div class="fields wide"><label for="paBank">Bank Name</label><input type="text" id="paBank"><label for="paBranch">Branch</label><input type="text" id="paBranch"></div></div>
            <div class="btnrow"><button type="submit" class="btn primary">Save Account</button></div></form>` : ""}
          <div id="pcAccs">${E.grid({ cols: [{ label: "Account Name", get: (r) => r.account_name }, { label: "Account Number", get: (r) => r.account_number || "" }, { label: "Bank", get: (r) => r.bank_name || "" }, { label: "Branch", get: (r) => r.branch_name || "" },
            ...(showPhp(cur) ? [{ label: "Paid (PHP)", num: true, get: (r) => peso((accTotals.get(r.id) || [0, 0])[0]) }] : []),
            ...(showBdt(cur) ? [{ label: "Paid (BDT)", num: true, html: (r) => `<b class="bdt">${peso((accTotals.get(r.id) || [0, 0])[1])}</b>` }] : []),
            { label: "", html: (r) => tools("pay_accounts", r, `${r.account_name} (${c.name})`, { reload: () => V.paycompany(id) }) }], rows: accounts, empty: "No accounts yet." })}</div>
        </div>
        ${ebills.length ? `<div data-p="3" hidden><div id="pcEbills">${E.grid({ cols: [{ label: "E-Bill", get: (r) => r.bill_no }, { label: "Batch No", get: (r) => r.batch_no || "" }, { label: "Boxes", num: true, get: (r) => r.total_boxes ?? "" },
          { label: "Bill Amount (BDT)", key: "a", num: true, get: (r) => peso(r.total_cost) }, { label: "Shipping Bill (BDT)", key: "s", num: true, get: (r) => peso(num(r.release_bdt) + num(r.shipping_cost)) },
          { label: "Total (BDT)", key: "t", num: true, html: (r) => `<b class="bdt">${peso(r.bill_total)}</b>` }, { label: "Net Sales (BDT)", key: "n", num: true, get: (r) => peso(r.net_sales) },
          { label: "Profit / Loss", num: true, html: (r) => (r.status === "paid" && r.profit != null ? `<b class="${num(r.profit) < 0 ? "loss" : "gain"}">${num(r.profit) < 0 ? "−" : ""}${peso(Math.abs(num(r.profit)))}</b>` : `<small class="muted">After PAID</small>`) },
          { label: "Status", html: (r) => E.ebillPill(r.status) }], rows: ebills, onRow: true,
          foot: { a: peso(ebills.reduce((t, r) => t + num(r.total_cost), 0)), s: peso(ebills.reduce((t, r) => t + num(r.release_bdt) + num(r.shipping_cost), 0)), t: `<b class="bdt">${peso(ebills.reduce((t, r) => t + num(r.bill_total), 0))}</b>`, n: peso(ebills.reduce((t, r) => t + num(r.net_sales), 0)) } })}</div></div>` : ""}
        ${staffOn ? `<div data-p="4" hidden><div class="pc-staff" id="pcStaff">${E.staffHtml(staff)}</div></div>` : ""}
      </div>`;
    if ($("#pcStaff")) E.bindStaff($("#pcStaff"), "company", { id: c.id, label: c.name }, staff);
    if ($("#pcEbills")) E.bindGrid($("#pcEbills"), ebills, (r) => (location.hash = "stockbill/" + r.id));
    $$("#pcTabs button").forEach((t) => (t.onclick = () => { $$("#pcTabs button").forEach((x) => x.classList.toggle("on", x === t)); $$("#pcPanes > div").forEach((p) => (p.hidden = p.dataset.p !== t.dataset.t)); }));
    E.keepTab("#pcTabs", "paycompany:" + id);
    E.bindGrid($("#pcVouchers"), vouchers, (r) => (location.hash = "voucher/" + r.id));
    E.bindGrid($("#pcMonths"), months, (r) => printRecord(c, r.list, `For the month of ${monthText(r.month)}`));
    bindTools($("#main"));
    const pcLog = () => [c.name || "COMPANY", [ // 3.99.269
      { at: c.created_at, what: "COMPANY ADDED", by: c.created_by_name },
      ...(vs.data || []).map((r) => ({ at: r.created_at || r.pay_date, what: `PAYMENT ${r.voucher_no || ""} · ${r.currency || ""} ${peso(r.amount)}`, by: r.created_by_name, note: r.status ? String(r.status).toUpperCase() : "" }))]];
    if ($("#pcLog")) $("#pcLog").onclick = () => E.downloadLog(...pcLog());
    if ($("#pcLogPrint")) $("#pcLogPrint").onclick = () => E.printEntries("company")(...pcLog());
    $("#pcRecord").onclick = () => printRecord(c, vouchers, "All payments");
    if ($("#pcPhoto")) $("#pcPhoto").onchange = async (e) => {
      const f = e.target.files[0]; if (!f) return;
      const path = await uploadPhoto("pay_company", id, f); if (!path) return;
      const { error } = await sb.rpc("set_company_photo", { p_id: id, p_path: path });
      if (error) return fail(error, "Could not save the photo");
      toast("Photo saved."); V.paycompany(id);
    };
    if ($("#paForm")) $("#paForm").onsubmit = async (e) => {
      e.preventDefault();
      const v = (i) => $("#" + i).value.trim();
      if (!v("paName")) return toast("Enter the account name.", true);
      E.setBusy(e.target, true, "Saving"); // 3.36: saved once
      const { error } = await sb.from("pay_accounts").insert({ company_id: id, account_name: v("paName"), account_number: v("paNo") || null, bank_name: v("paBank") || null, branch_name: v("paBranch") || null });
      if (error) { E.setBusy(e.target, false); return fail(error, "Could not save the account"); }
      toast(`Account ${v("paName")} added.`); V.paycompany(id);
    };
    E.setRecords(`Vouchers: ${vouchers.length}`);
  };
  // Payment record (all, or one month) in the company's currency.
  function printRecord(c, list, range) {
    const cur = curOf(c);
    const rows = list.slice().sort((a, b) => String(a.pay_date).localeCompare(String(b.pay_date)) || String(a.voucher_no).localeCompare(String(b.voucher_no)));
    const byMonth = new Map(); rows.forEach((v) => { const t = byMonth.get(ym(v.pay_date)) || [0, 0, 0]; t[0]++; t[1] += num(v.amount_php); t[2] += num(v.amount_bdt); byMonth.set(ym(v.pay_date), t); });
    const pick = (php, tk) => [...(showPhp(cur) ? [peso(php)] : []), ...(showBdt(cur) ? [peso(tk)] : [])];
    E.openPreview(`Payment Record ${c.name}`, E.listingPages({
      title: "Payment Record", range: `${c.name} · ${range}`,
      cols: [{ label: "Voucher No", get: (r) => r.voucher_no }, { label: "Date", get: (r) => mdy(r.pay_date) }, { label: "Account", get: (r) => r.pay_accounts ? `${r.pay_accounts.account_name} ${r.pay_accounts.account_number || ""}` : "" },
        ...(showPhp(cur) ? [{ label: "PHP", num: true, get: (r) => money(r.amount_php) }] : []), ...(cur === "BOTH" ? [{ label: "Rate", num: true, get: (r) => rateText(r.exchange_rate) }] : []),
        ...(showBdt(cur) ? [{ label: "BDT", num: true, html: (r) => `<b>${money(r.amount_bdt)}</b>` }] : [])],
      rows,
      summary: { title: "Monthly Totals", cols: ["Month", "Vouchers", ...(showPhp(cur) ? ["PHP"] : []), ...(showBdt(cur) ? ["BDT"] : [])],
        rows: [...byMonth].map(([m, t]) => [monthText(m + "-01"), String(t[0]), ...pick(t[1], t[2])]),
        total: ["Total", String(rows.length), ...pick(rows.reduce((s, v) => s + num(v.amount_php), 0), rows.reduce((s, v) => s + num(v.amount_bdt), 0))] },
      details: [["Currency", CUR[cur]]]
    }));
  }

  V.newvoucher = async (companyId) => {
    E.shell("newvoucher", "New Payment Voucher", busy());
    const here = E.stillHere();
    if (!E.canWrite("billing")) { location.hash = "billing"; return; }
    const { data: cos, error } = await sb.from("pay_companies").select("*").order("name");
    if (!here()) return; // 3.35: not drawn over the page the person went to
    if (error) return fail(error, "Could not load companies");
    if (!(cos || []).length) { $("#main").innerHTML = `<div class="empty">Add a company first. <a class="btn primary" href="#newpaycompany">Add Company</a></div>`; return; }
    $("#main").innerHTML = `
      <form class="window" id="nvForm" novalidate><div class="wtitle">Payment Voucher</div><div class="wbody">
        <div class="summary-box"><div class="fields wide"><span>Voucher No</span><b>Given on save</b><span>Issued By</span><b>${esc(S.profile.full_name || "")}</b></div></div>
        <fieldset class="opt"><legend>Paid To</legend><div class="fields wide">
          <label for="nvCo">Company *</label><select id="nvCo"><option value="">— Choose company —</option>${cos.map((c) => c.status === "suspended" ? `<option value="${c.id}" disabled>${esc(c.name)} (SUSPENDED)</option>` : `<option value="${c.id}" ${c.id === companyId ? "selected" : ""}>${esc(c.name)} — ${esc(CUR[curOf(c)])}</option>`).join("")}</select>
          <label for="nvAcc">Account *</label><select id="nvAcc"><option value="">— Choose the company first —</option></select></div></fieldset>
        <fieldset class="opt"><legend>Amount</legend><div class="formgrid">
          <div class="fields wide">
            <label for="nvDate">Payment Date</label><input type="date" id="nvDate" value="${isoToday()}">
            <label for="nvPhp" class="nv-php">Amount (PHP) *</label><input type="number" id="nvPhp" class="nv-php" min="0.01" step="0.01" placeholder="e.g. 200">
            <label for="nvRate" class="nv-rate">Exchange Rate *</label><input type="number" id="nvRate" class="nv-rate" min="0.0001" step="0.0001" value="${esc(lastRate())}" placeholder="BDT per 1 PHP, e.g. 2.05">
            <label for="nvTaka" class="nv-bdt">Amount (BDT) *</label><input type="number" id="nvTaka" class="nv-bdt" min="0.01" step="0.01" placeholder="e.g. 5000">
          </div>
          <div class="bdt-calc"><small id="nvCalcK">Amount in BDT (automatic)</small><b id="nvBdt">BDT 0.00</b><span id="nvFormula">PHP × rate = BDT</span><small id="nvWords"></small></div></div></fieldset>
        <fieldset class="opt"><legend>Details</legend><div class="fields wide">
          <label for="nvMethod">Method</label><select id="nvMethod"><option>Bank Transfer</option><option>Cash</option><option>Online Transfer</option><option>Deposit</option></select>
          <label for="nvRef">Reference No</label><input type="text" id="nvRef" placeholder="Optional">
          <label for="nvNotes">Notes</label><input type="text" id="nvNotes">
          <label for="nvRcpt">Receipt</label><input type="file" id="nvRcpt" accept="image/*,application/pdf">
          <span></span><div id="nvPrev" class="rcpt-prev">No receipt chosen</div></div></fieldset>
      </div><div class="wfoot"><a class="btn" href="#billing">Cancel</a><button type="submit" class="btn primary">Save &amp; Create Voucher</button></div></form>`;
    const curNow = () => curOf(cos.find((c) => c.id === $("#nvCo").value));
    const freshAcc = E.loadGuard();
    const loadAcc = async () => {
      const ok = freshAcc(); // 3.35: only the accounts of the company chosen last (never another company's account)
      const sel = $("#nvAcc"), co = $("#nvCo").value;
      if (!co) { sel.innerHTML = `<option value="">— Choose the company first —</option>`; return; }
      sel.innerHTML = `<option value="">Loading…</option>`;
      const { data } = await sb.from("pay_accounts").select("*").eq("company_id", co).order("account_name");
      if (!ok()) return;
      const list = data || [];
      sel.innerHTML = list.length ? list.map((a) => `<option value="${a.id}">${esc(a.account_name)}${a.account_number ? " · " + esc(a.account_number) : ""}${a.bank_name ? " · " + esc(a.bank_name) : ""}</option>`).join("")
        : `<option value="">— No account yet —</option>`;
    };
    // The amount fields follow the company's currency.
    const calc = () => {
      const cur = curNow();
      if (cur === "PHP") {
        const p = num($("#nvPhp").value);
        $("#nvCalcK").textContent = "Amount (PHP)"; $("#nvBdt").textContent = "PHP " + peso(p); $("#nvFormula").textContent = "Paid in Philippine Peso"; $("#nvWords").textContent = p ? words(p) : "";
      } else if (cur === "BDT") {
        const b = num($("#nvTaka").value);
        $("#nvCalcK").textContent = "Amount (BDT)"; $("#nvBdt").textContent = bdt(b); $("#nvFormula").textContent = "Paid in Bangladeshi Taka"; $("#nvWords").textContent = b ? words(b, "TAKA") : "";
      } else {
        const php = num($("#nvPhp").value), rate = num($("#nvRate").value);
        const b = Math.round(php * rate * 100) / 100;
        $("#nvCalcK").textContent = "Amount in BDT (automatic)"; $("#nvBdt").textContent = bdt(b);
        $("#nvFormula").textContent = php && rate ? `${peso(php)} × ${rate} = ${peso(b)}` : "PHP × rate = BDT";
        $("#nvWords").textContent = b ? words(b, "TAKA") : "";
      }
    };
    const mode = () => {
      const cur = curNow();
      $$(".nv-php").forEach((x) => (x.hidden = cur === "BDT"));
      $$(".nv-rate").forEach((x) => (x.hidden = cur !== "BOTH"));
      $$(".nv-bdt").forEach((x) => (x.hidden = cur !== "BDT"));
      calc();
    };
    $("#nvCo").onchange = () => { loadAcc(); mode(); }; loadAcc(); mode();
    ["nvPhp", "nvRate", "nvTaka"].forEach((i) => ($("#" + i).oninput = calc));
    $("#nvRcpt").onchange = (e) => {
      const f = e.target.files[0];
      $("#nvPrev").innerHTML = !f ? "No receipt chosen" : /^image\//.test(f.type) ? `<img src="${URL.createObjectURL(f)}" alt="Receipt preview">` : esc(f.name);
    };
    $("#nvForm").onsubmit = async (e) => {
      e.preventDefault();
      const co = $("#nvCo").value, acc = $("#nvAcc").value, cur = curNow();
      const php = num($("#nvPhp").value), rate = num($("#nvRate").value), taka = num($("#nvTaka").value);
      if (!co) return toast("Choose the company.", true);
      if (!acc) return toast("Choose the account (add one in the company profile if the list is empty).", true);
      if (cur !== "BDT" && php <= 0) return toast("Enter the amount in PHP.", true);
      if (cur === "BOTH" && rate <= 0) return toast("Enter the exchange rate.", true);
      if (cur === "BDT" && taka <= 0) return toast("Enter the amount in BDT.", true);
      E.setBusy(e.target, true, "Saving");
      const amounts = cur === "PHP" ? { amount_php: php } : cur === "BDT" ? { amount_bdt: taka } : { amount_php: php, exchange_rate: rate };
      const { data: v, error: err } = await sb.from("pay_vouchers").insert({ company_id: co, account_id: acc, pay_date: $("#nvDate").value || isoToday(), ...amounts,
        method: $("#nvMethod").value, reference_no: $("#nvRef").value.trim() || null, notes: $("#nvNotes").value.trim() || null }).select().single();
      if (err) { E.setBusy(e.target, false); return fail(err, "Could not save the payment"); }
      if (cur === "BOTH") { try { localStorage.setItem(RATE_KEY, String(rate)); } catch (_) {} }
      const f = await E.uploadRecords("pay_voucher", v.id, "receipt", E.filesOf("nvRcpt"));
      toast(`Voucher ${v.voucher_no} created — ${amountText(v)}.${f ? " The receipt failed to upload." : ""}`, f > 0);
      location.hash = "voucher/" + v.id;
    };
    E.setRecords("New payment voucher");
  };

  // The voucher: PDF417 barcode, the amount in the company's currency (BDT a little bigger), receipt photo
  // fitted in its box. System-generated: no signature line.
  function voucherPage(v, receiptUrl) {
    const a = v.pay_accounts || {}, co = v.pay_companies || {};
    return `${E.printHead("PAYMENT VOUCHER", `<img src="${E.pdf417DataUrl("EMONBD|" + v.voucher_no)}" alt="" class="ph-bar"><div class="mono">${esc(v.voucher_no)}</div>`)}
      <div class="iv-doc">
      ${E.box("Paid To", E.cellRows([["Company", co.name, "w"], ["Account Name", a.account_name], ["Account Number", a.account_number], ["Bank / Branch", [a.bank_name, a.branch_name].filter(Boolean).join(" · ")], ["Address", co.address || co.country]]))}
      ${E.box("Payment", E.cellRows([["Voucher No", v.voucher_no], ["Date", E.mdy(v.pay_date)], ["Issued By", v.created_by_name], ["Method", v.method], ["Reference No", v.reference_no], ["For E-Bill", v.stock_bills?.bill_no], ["Notes", v.notes, "w"]], 3))}
      ${E.box("Amount", E.sumRows([[v.amount_bdt != null ? "Philippine Peso" : "", v.amount_php != null ? `PHP ${peso(v.amount_php)}` : ""], ["Exchange Rate (BDT for 1 PHP)", v.exchange_rate != null ? `× ${rateText(v.exchange_rate)}` : ""],
        ["Amount Paid", v.amount_bdt != null ? `BDT ${peso(v.amount_bdt)}` : `PHP ${peso(v.amount_php)}`, "bal", amountWords(v)]].filter(([k]) => k)))}
      ${receiptUrl ? `<div class="pbox v-rcpt"><div class="pbox-h">Receipt</div><div class="v-rcpt-in"><img src="${esc(receiptUrl)}" alt="Receipt"></div></div>` : ""}</div>
      <div class="soa-sys">This is a system-generated voucher. No signature is required.</div>
      <div class="rp-foot"><span>Scan the barcode in the ${esc(E.APP)} app to verify this voucher.</span><span>${esc(v.voucher_no)}</span></div>`;
  }
  // 3.48: the account a payment went to: one of the company's accounts, or a new one added here
  async function voucherAccount(v, reload) {
    const { data: accs, error: e0 } = await sb.from("pay_accounts").select("*").eq("company_id", v.company_id).order("account_name");
    if (e0) return fail(e0, "Could not read the accounts");
    const label = (a) => [a.account_name, a.account_number, a.bank_name].filter(Boolean).join(" · ");
    const m = E.modal(`Account — ${v.voucher_no}`, `<div class="fields wide">
        <label for="vaSel">Account</label><select id="vaSel"><option value="">— No account —</option>${(accs || []).map((a) => `<option value="${a.id}" ${a.id === v.account_id ? "selected" : ""}>${esc(label(a))}</option>`).join("")}<option value="new">＋ Add a new account…</option></select></div>
      <div class="fields wide" id="vaNew" hidden style="margin-top:8px">
        <label for="vaName">Account Name *</label><input type="text" id="vaName" maxlength="120" placeholder="e.g. SUMON">
        <label for="vaNo">Account Number</label><input type="text" id="vaNo" maxlength="60" placeholder="e.g. 0123456789">
        <label for="vaBank">Bank</label><input type="text" id="vaBank" maxlength="80" placeholder="e.g. bKash, BRAC BANK">
        <label for="vaBranch">Branch</label><input type="text" id="vaBranch" maxlength="80"></div>`,
      `<button type="button" class="btn" data-x>Cancel</button><button type="button" class="btn primary" data-ok>Save</button>`);
    const sel = $("#vaSel", m.el);
    sel.onchange = () => { $("#vaNew", m.el).hidden = sel.value !== "new"; if (sel.value === "new") $("#vaName", m.el).focus(); };
    $("[data-x]", m.el).onclick = m.close;
    $("[data-ok]", m.el).onclick = async (e) => {
      let acc = sel.value || null;
      const val = (k) => $(k, m.el).value.trim();
      if (acc === "new" && !val("#vaName")) return toast("Enter the account name.", true);
      e.target.disabled = true;
      if (acc === "new") {
        const { data: na, error: e1 } = await sb.from("pay_accounts").insert({ company_id: v.company_id, account_name: val("#vaName"), account_number: val("#vaNo") || null, bank_name: val("#vaBank") || null, branch_name: val("#vaBranch") || null }).select("id").single();
        if (e1) { e.target.disabled = false; return fail(e1, "Could not add the account"); }
        acc = na.id;
      }
      const { error } = await sb.rpc("set_voucher_account", { p_voucher: v.id, p_account: acc });
      if (error) { e.target.disabled = false; return fail(error, /set_voucher_account/.test(error.message || "") ? "Server update 059 is missing" : "Could not save the account"); }
      m.close(); toast("Account saved."); reload();
    };
  }
  V.voucher = async (id) => {
    E.shell("voucher", "Payment Voucher", busy());
    const here = E.stillHere();
    const [{ data: v }, att] = await Promise.all([
      sb.from("pay_vouchers").select("*, pay_companies(*), pay_accounts(account_name,account_number,bank_name,branch_name), stock_bills(id,bill_no)").eq("id", id).maybeSingle(),
      E.attachmentsOf("pay_voucher", id)]);
    if (!here()) return; // 3.35: not drawn over the page the person went to
    if (!v) { $("#main").innerHTML = `<div class="empty">Voucher not found. <a href="#billing">Back</a></div>`; return; }
    const rcpt = att.find((a) => a.kind === "receipt" && E.isImage(a));
    const print = async () => E.openPreview(`Voucher ${v.voucher_no}`, [voucherPage(v, rcpt ? await E.signedUrl(rcpt.storage_path, 1800) : "")], { date: v.pay_date });
    const a = v.pay_accounts || {};
    $(".band h1").textContent = `Payment Voucher › ${v.voucher_no}`;
    $("#main").innerHTML = `<div class="window"><div class="wtitle">${esc(v.voucher_no)} · ${esc(v.pay_companies?.name || "")}</div><div class="wbody">
      <div class="formgrid"><div class="fields wide">
        <span>Paid To</span><span><a href="#paycompany/${v.company_id}"><b>${esc(v.pay_companies?.name || "")}</b></a></span>
        <span>Account</span><span>${esc([a.account_name, a.account_number, a.bank_name, a.branch_name].filter(Boolean).join(" · ") || "—")}${E.canWrite("billing") ? ` ${v.account_id ? `<button type="button" class="btn small ico" id="vAcc" title="Change account" aria-label="Change account">${ic("edit")}</button>` : `<button type="button" class="btn small" id="vAcc">${ic("plus")} Add Account</button>`}` : ""}</span>
        <span>Date</span><span>${mdy(v.pay_date)}</span>
        <span>Method</span><span>${esc(v.method || "—")}${v.reference_no ? " · Ref " + esc(v.reference_no) : ""}</span><span>Issued By</span><span>${esc(v.created_by_name || "")}</span>
        ${v.stock_bills ? `<span>For E-Bill</span><span>${E.canOpen("stockbill") ? `<a href="#stockbill/${v.stock_bills.id}"><b>${esc(v.stock_bills.bill_no)}</b></a>` : `<b>${esc(v.stock_bills.bill_no)}</b>`}</span>` : ""}</div>
        <div class="amt-panel">${v.amount_php != null ? `<div class="${v.amount_bdt == null ? "hl" : ""}"><small>Amount (PHP)</small><b>PHP ${peso(v.amount_php)}</b></div>` : ""}
          ${v.exchange_rate != null ? `<div><small>Exchange Rate</small><b>× ${rateText(v.exchange_rate)}</b></div>` : ""}
          ${v.amount_bdt != null ? `<div class="hl"><small>Amount (BDT)</small><b>${bdt(v.amount_bdt)}</b></div>` : ""}<small class="muted">${esc(amountWords(v))}</small></div></div>
      <div class="docgrid">${E.docCard({ key: "pv", title: `Payment Voucher ${v.voucher_no}`, sub: `${amountText(v)} · ${mdy(v.pay_date)}`, ownerType: "pay_voucher", ownerId: v.id, att, print, canUpload: E.canWrite("billing"), uploadLabel: "Upload Copy", copyName: "Copy" })}</div>
      <div><b>Receipt</b>${E.filesHtml(att.filter((x) => x.kind !== "signed_form"), "No receipt uploaded.")}
        ${E.canWrite("billing") ? `<div class="fields wide" style="margin-top:6px">${E.fileField("vAddRcpt", "Add Receipt", 'accept="image/*,application/pdf" data-save-now')}</div>` : ""}</div>
      </div>
      <div class="wfoot rec-foot">${tools("pay_vouchers", v, `Voucher ${v.voucher_no}`, { reload: () => V.voucher(id), afterDelete: () => (location.hash = "paycompany/" + v.company_id) })}${E.closeBtns(`#paycompany/${v.company_id}`)}</div></div>`;
    E.bindFiles($("#main"));
    E.bindDocCards($("#main"), () => V.voucher(id));
    bindTools($("#main"));
    if ($("#vAddRcpt")) $("#vAddRcpt").onchange = async (e) => { const here = E.stillHere(), f = await E.uploadRecords("pay_voucher", id, "receipt", Array.from(e.target.files)); toast(f ? "Upload failed." : "Receipt uploaded.", f > 0); if (here()) V.voucher(id); };
    if ($("#vAcc")) $("#vAcc").onclick = () => voucherAccount(v, () => V.voucher(id));
    E.setRecords(`Voucher: ${v.voucher_no}`);
  };

  Object.assign(E, { printJobApp, printBlankJobApp, printEoidApp,});
})();
