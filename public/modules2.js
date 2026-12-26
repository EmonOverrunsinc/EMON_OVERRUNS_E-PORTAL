/* EMON OVERRUNS BUSINESS MANAGEMENT SOFTWARE — 5 Employee (staff, termination, payslips, job applications, positions, payroll),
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
  async function uploadPhoto(folder, id, raw) {
    if (!raw) return null;
    const file = await E.slimFile(raw, "photo");
    const path = `${folder}/${id}/Photo_${Date.now()}.${E.extOf(file)}`;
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
  Object.assign(E, { accessText, verifiedBadge, accessFields: (role, mods) => accessFields(role, mods), readAccess: () => readAccess() });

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

  // 3.27: one form for New Employee and Edit Employee (the Director edits every detail of an employee)
  function employeeForm(em, typed) {
    const ed = !!em, x = em || {};
    const val = (k, d = "") => esc(x[k] ?? d);
    const opt = (list, cur) => list.map((g) => `<option${g === (cur || "") ? " selected" : ""}>${g}</option>`).join("");
    const linked = ed && !!x.profile_id;
    const F = E.fields, AP = (ed && x.address_parts) || {};
    const preL = F.addrLine(AP.present) || String(x.address || "").trim().toUpperCase(), perL = F.addrLine(AP.permanent) || String(x.permanent_address || "").trim().toUpperCase();
    const sameAddr = !ed || preL === perL;
    E.shell(ed ? "editemployee" : "newemployee", ed ? `Edit Employee › ${x.employee_no}` : "New Employee", `
      <form class="window" id="neForm" novalidate><div class="wtitle">Employee Details</div><div class="wbody">
        <div class="summary-box"><div class="fields wide"><span>EOID</span><b>${ed ? esc(E.eoidNo(x.employee_no) || "Given with the ID card") : "Given with the ID card"}</b><span>${ed ? "Edited By" : "Created By"}</span><b>${esc(S.profile.full_name || "")}</b></div></div>
        <fieldset class="opt"><legend>Personal Details</legend><div class="formgrid">
          <div class="fields wide">
            <label for="neFirst">First Name *</label><input type="text" id="neFirst" required value="${val("first_name")}">
            <label for="neMid">Middle Name</label><input type="text" id="neMid" placeholder="Leave empty if none" value="${val("middle_name")}">
            <label for="neLast">Last Name *</label><input type="text" id="neLast" required value="${val("last_name")}">
            <label for="nePos">Position</label><input type="text" id="nePos" placeholder="e.g. Warehouse Staff" value="${val("position")}">
            <label for="neHired">Date Hired</label><input type="date" id="neHired" value="${ed ? val("date_hired") : isoToday()}">
            <label for="neSalary">Monthly Salary</label><input type="number" id="neSalary" min="0" step="0.01" value="${val("monthly_salary", "0")}">
          </div>
          <div class="fields wide">
            <label for="neEmail">Email (login) *</label><input type="email" id="neEmail" required value="${val("email")}" ${linked ? "disabled" : ""}>
            <label for="nePhone">Phone</label><input type="tel" id="nePhone" value="${val("phone")}">
            <label for="neSss">SSS No</label><input type="text" id="neSss" maxlength="20" placeholder="e.g. 34-1234567-8 (leave empty if none)" value="${val("sss_no")}">
            <label for="neSssAmt">SSS Contribution / Month</label><input type="number" id="neSssAmt" min="0" step="0.01" inputmode="decimal" placeholder="taken off each salary payslip" value="${ed && num(x.sss_amount) ? num(x.sss_amount) : ""}">
            <label for="neWork">Assigned Location</label><input type="text" id="neWork" maxlength="200" placeholder="Where the employee works, e.g. Warehouse · Pasay City" value="${val("work_location")}">
            <label for="neHrs">Duty Hours</label><input type="text" id="neHrs" placeholder="e.g. 9:00 AM - 6:00 PM" value="${val("duty_hours")}">
            ${ed ? "" : `<label for="nePhoto">Photo</label><input type="file" id="nePhoto" accept="image/*">`}
          </div></div>${linked ? `<small class="muted">The email is the login and stays the same.</small>` : ""}</fieldset>
        <fieldset class="opt"><legend>Family</legend><div class="formgrid">
          <div class="fields wide">
            <label for="neFather">Father's Name</label><input type="text" id="neFather" value="${val("father_name")}">
            <label for="neMother">Mother's Name</label><input type="text" id="neMother" value="${val("mother_name")}">
            <label for="neSpouse">Wife's / Husband's Name</label><input type="text" id="neSpouse" value="${val("spouse_name")}">
            <label for="neBirth">Birth Place</label><input type="text" id="neBirth" value="${val("birth_place")}">
          </div>
          <div class="fields wide">
            <label for="neGender">Gender</label><select id="neGender">${opt(["", "Male", "Female"], x.gender)}</select>
            <label for="neRel">Religion</label><input type="text" id="neRel" value="${val("religion")}">
            <label for="neBlood">Blood Group</label><select id="neBlood">${opt(["", "A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-"], x.blood_group)}</select>
          </div></div>
          <div class="ne-blocks"><div class="cap-g"><h5>${ic("user")} Date of Birth</h5>${F.dobRoller("neDob", ed ? x.date_of_birth || "" : "")}</div>
            <div class="cap-g"><h5>${ic("idcard")} Government ID</h5>${F.idField("neId", ed ? x.id_type : "", ed ? x.id_number : "")}</div></div></fieldset>
        <fieldset class="opt"><legend>Address</legend><div class="ne-blocks ne-addr">
          <div class="cap-g"><h5>${ic("pin")} Present Address</h5>${F.addrBoxes("nePre", AP.present, ed ? x.address : "")}</div>
          <div class="cap-g"><h5>${ic("home")} Permanent Address</h5><label class="cap-same"><input type="checkbox" id="neSame"${sameAddr ? " checked" : ""}> Same as the present address</label>
            <div id="nePerBox"${sameAddr ? " hidden" : ""}>${F.addrBoxes("nePer", AP.permanent, ed ? x.permanent_address : "")}</div></div></div></fieldset>
        <fieldset class="opt"><legend>Work Experience</legend>
          <div class="grid-scroll"><table class="grid budget"><thead><tr>${EXP_COLS.map((c) => `<th>${c}</th>`).join("")}<th></th></tr></thead><tbody id="neExp">${(ed ? x.experience || [] : []).map(expRow).join("")}</tbody></table></div>
          <div class="btnrow"><button type="button" class="btn" id="neExpAdd">+ Add Experience</button></div></fieldset>
        <fieldset class="opt"><legend>Emergency Contact</legend><div class="formgrid">
          <div class="fields wide">
            <label for="neEmName">Name</label><input type="text" id="neEmName" value="${val("emergency_name")}">
            <label for="neEmRel">Relationship</label><input type="text" id="neEmRel" placeholder="e.g. Mother, Wife, Brother" value="${val("emergency_relation")}">
          </div>
          <div class="fields wide">
            <label for="neEmPhone">Contact No</label><input type="tel" id="neEmPhone" value="${val("emergency_phone")}">
            <label for="neEmAddr">Address</label><input type="text" id="neEmAddr" value="${val("emergency_address")}">
          </div></div></fieldset>
        ${ed ? "" : `<fieldset class="opt"><legend>Documents</legend><div class="fields wide">
          ${E.fileField("neApp", "Application Form", 'multiple accept="image/*,application/pdf"')}
          ${E.fileField("neSig", "Signature Form", 'accept="image/*,application/pdf"')}
          </div></fieldset>
        <fieldset class="opt"><legend>Access</legend><div class="fields wide">${accessFields("staff", ["customers"])}</div></fieldset>`}
      </div><div class="wfoot"><a class="btn" href="#${ed ? "employee/" + x.id : "employees"}">Cancel</a><button type="submit" class="btn primary">${ed ? "Save Changes" : "Save Employee"}</button></div></form>`);
    // work experience rows (as on the paper job application; 3.29: no education)
    const bindRemove = () => $$("#neExp button").forEach((b) => (b.onclick = () => b.closest("tr").remove()));
    bindRemove();
    // 3.99.541: the address in boxes, the date of birth on a roller, the ID from the list (changed parts only are saved)
    const nf = $("#neForm"), dirty = new Set();
    if (typed) E.formFill(nf, typed);
    F.bindAddr(nf, "nePre", () => dirty.add("addr")); F.bindAddr(nf, "nePer", () => dirty.add("addr"));
    F.bindDob(nf, "neDob", () => dirty.add("dob")); F.bindIdField(nf, "neId", () => dirty.add("id"));
    $("#neSame").onchange = (ev) => { $("#nePerBox").hidden = ev.target.checked; dirty.add("addr"); };
    if (typed) { E.formWake(nf); toast("Approved. Check the form, add the photo and files again, then save."); }
    $("#neExpAdd").onclick = () => { $("#neExp").insertAdjacentHTML("beforeend", expRow()); bindRemove(); };
    $("#neForm").onsubmit = async (e) => {
      e.preventDefault();
      const v = (id) => $("#" + id).value.trim();
      if (!v("neFirst") || !v("neLast")) return toast("Please enter the first and last name.", true);
      if (!linked && !/^\S+@\S+\.\S+$/.test(v("neEmail"))) return toast("Please enter a valid email. The employee signs in with it.", true);
      const rec = {
        first_name: v("neFirst"), last_name: v("neLast"), position: v("nePos") || null, ...(linked ? {} : { email: v("neEmail") }),
        phone: v("nePhone") || null, date_hired: v("neHired") || null, monthly_salary: num(v("neSalary")),
        emergency_name: v("neEmName") || null, emergency_relation: v("neEmRel") || null, emergency_phone: v("neEmPhone") || null, emergency_address: v("neEmAddr") || null,
        duty_hours: v("neHrs") || null, father_name: v("neFather") || null, mother_name: v("neMother") || null, spouse_name: v("neSpouse") || null,
        birth_place: v("neBirth") || null, gender: v("neGender") || null, religion: v("neRel") || null, blood_group: v("neBlood") || null,
        experience: $$("#neExp tr").map((tr) => ({ company: $(".x1", tr).value.trim(), position: $(".x2", tr).value.trim(), from: $(".x3", tr).value.trim(), to: $(".x4", tr).value.trim() })).filter((r) => r.company || r.position)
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
          if (cur) {
            const go = await E.confirmBox(`<b>${esc(cur.card_no)}</b> is active. Its details cannot be edited.<br><br>Changed: <b>${esc(moved.map((k) => E.fieldLabel?.("employees", k) || k.replace(/_/g, " ")).join(", "))}</b><br><br>After you authorize, the details are saved, <b>${esc(cur.card_no)}</b> is cancelled and a <b>new EOID card</b> is made. You choose its type and months next.`, { title: "Change EOID Details", ok: "Authorize" });
            if (!go || !(await E.directorAuth?.("Change EOID Details"))) { E.setBusy(e.target, false); return; }
            // 3.99.806 (SQL 337): the type and months of the new card (and its bill), before anything is saved
            cardPick = await E.cardChoice({ ...x, ...rec }, { title: "New EOID Card", lastType: cur.card_type || "" });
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
          const { data: nc, error: ce } = await sb.rpc("issue_employee_card", { p_employee: x.id, p_months: cardPick.months, p_type: cardPick.type });
          if (ce) { E.setBusy(e.target, false); toast(`Details saved. The new EOID card could not be made: ${ce.message || "error"}. Make it in the ID Card tab.`, true); location.hash = "employee/" + x.id; return; }
          toast(`Saved. New EOID card ${nc?.card_no || ""} made · ${cardNew.card_no} cancelled.`); location.hash = "employee/" + x.id; return;
        }
        toast(`${x.employee_no} saved.`); location.hash = "employee/" + x.id; return;
      }
      if (!(await E.blacklistOk("employee", rec, e.target))) return E.setBusy(e.target, false); // 3.99.759 (SQL 318)
      const id = E.uuid();
      const photo_path = await uploadPhoto("employee", id, $("#nePhoto").files[0]);
      let { data, error } = await sb.from("employees").insert({ id, ...rec, photo_path, ...readAccess(), approval_status: "pending" /* 3.25: EMON HASAN approves it next; then the ID card is generated (3.99.390) */ }).select().single();
      if (error && /middle_name/.test(error.message || "")) { delete rec.middle_name; ({ data, error } = await sb.from("employees").insert({ id, ...rec, photo_path, ...readAccess(), approval_status: "pending" }).select().single()); }
      if (error && /work_location|sss_|id_type|address_parts/.test(error.message || "")) { delete rec.work_location; delete rec.sss_no; delete rec.sss_amount; delete rec.id_type; delete rec.address_parts; ({ data, error } = await sb.from("employees").insert({ id, ...rec, photo_path, ...readAccess(), approval_status: "pending" }).select().single()); } // the server has not 092 yet
      if (error) { E.setBusy(e.target, false); return fail(error, /approval_status/.test(error.message || "") ? "Server update 035 is missing" : "Could not save the employee"); }
      let f = await E.uploadRecords("employee", id, "application", E.filesOf("neApp"));
      f += await E.uploadRecords("employee", id, "signature", E.filesOf("neSig"));
      toast(`Submitted ${data.employee_no}: waiting for approval.${f ? ` ${E.many(f, "file")} failed to upload.` : ""}`, f > 0);
      location.hash = "employee/" + id;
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
    const m = E.modal(`Workplace · ${fullName(em)}`, `<div class="asg-list">${(shops || []).map((o) => opt("outlet", o.id, o.code, o.name && o.name !== o.code ? o.name : "Store")).join("")}${opt("manila", "", "MANILA OFFICE", "Regional office")}${opt("office", "", "EO OFFICE", "Operational office")}${opt("none", "", "NO WORK PLACE", "The portal is closed for this employee")}</div>`,
      `<button type="button" class="btn" data-off>${ic("clock")} Day Off</button><span class="grow"></span><button type="button" class="btn" data-x>Cancel</button><button type="button" class="btn primary" data-ok>${ic("check")} Assign</button>`);
    $("[data-x]", m.el).onclick = m.close;
    $("[data-off]", m.el).onclick = () => { m.close(); dayOffDialog(em, done); };
    $("[data-ok]", m.el).onclick = async (e) => {
      const v = $("input[name=wpTo]:checked", m.el)?.value; if (!v) return toast("Please select the workplace.", true);
      const [k, to] = v.split(":");
      E.setBusy(e.currentTarget, true);
      const { data, error } = await sb.rpc("employee_place_set", { p_employee: em.id, p_kind: k, p_to: to || null });
      if (error) { E.setBusy($("[data-ok]", m.el), false); return fail(error, /Unknown place|employee_place_set|PGRST202|schema cache/.test(error.message || "") ? "Server update 270 is missing" : "Could not save"); }
      E.refreshNotifications();
      m.close(); toast(k === "none" ? `${fullName(em)} has no work place now. The portal is closed for them.` : `${fullName(em)} assigned to ${E.officeText(String(data || "").split(" · ")[0])}. The letter is in Messages.`); done?.();
    };
  }
  // SQL 270: DAY OFF: the employee does not work on that day (the portal is closed for them that day); another employee can
  // take the shop for the day. Every coming day off is listed, with Remove.
  async function dayOffDialog(em, done) {
    const name = fullName(em);
    const [days, base, emps] = await Promise.all([sb.rpc("staff_days_list", { p_employee: em.id }), sb.from("outlet_staff").select("outlet_id, outlets(code)").eq("employee_id", em.id).limit(1),
      sb.from("employees").select("id, first_name, middle_name, last_name, employee_no, position, status").order("first_name")]);
    if (days.error) return fail(days.error, "Server update 270 is missing");
    const shop = base.data?.[0]?.outlets?.code || "";
    const others = (emps.data || []).filter((x) => x.id !== em.id && !["closed", "suspended", "rejected", "terminated", "inactive"].includes(x.status));
    const today = E.isoToday(), next = new Date(Date.parse(today + "T00:00:00Z") + 864e5).toISOString().slice(0, 10), rows = days.data || [];
    const m = E.modal(`Day Off · ${name}`, `<div class="fields wide">
        <label for="doDay">Day</label><input type="date" id="doDay" min="${today}" value="${next}">
        ${shop ? `<label for="doWho">Who works at ${esc(shop)}</label><select id="doWho"><option value="">No replacement</option>${others.map((x) => `<option value="${esc(x.id)}">${esc(fullName(x))}${x.position ? ` · ${esc(x.position)}` : ""}</option>`).join("")}</select>` : ""}
        <label for="doNote">Note</label><input type="text" id="doNote" maxlength="200" placeholder="Optional"></div>
      <p class="muted">On that day the portal is closed for ${esc(name)}.${shop ? ` The replacement gets a letter and opens ${esc(shop)} for that day only.` : ""}</p>
      ${rows.length ? `<h4 class="do-h">Coming days</h4><div class="do-list">${rows.map((r) => `<div class="do-row"><span><b>${esc(mdy(r.day))}</b><small>${r.employee_id === em.id ? `Day off${r.cover_name ? ` · ${esc(r.cover_name)} works at ${esc(r.outlet_code || "")}` : r.outlet_code ? " · no replacement" : ""}` : `Works at ${esc(r.outlet_code || "")} for ${esc(r.employee_name)}`}</small></span><button type="button" class="btn small ico danger-ico" data-rm="${esc(r.id)}" title="Remove" aria-label="Remove">${ic("x")}</button></div>`).join("")}</div>` : ""}`,
      `<button type="button" class="btn" data-x>Close</button><button type="button" class="btn primary" data-ok>${ic("check")} Save Day Off</button>`);
    $("[data-x]", m.el).onclick = m.close;
    $$("[data-rm]", m.el).forEach((b) => (b.onclick = async () => {
      b.disabled = true;
      const { error } = await sb.rpc("staff_off_clear", { p_id: b.dataset.rm });
      if (error) { b.disabled = false; return fail(error, "Could not remove the day off"); }
      m.close(); toast("Day off removed. The employees are notified."); done?.();
    }));
    $("[data-ok]", m.el).onclick = async (e) => {
      const day = $("#doDay", m.el).value, who = $("#doWho", m.el)?.value || null, btn = e.currentTarget;
      if (!day) return toast("Please choose the day.", true);
      E.setBusy(btn, true);
      const { error } = await sb.rpc("staff_off_set", { p_employee: em.id, p_day: day, p_cover: who, p_note: $("#doNote", m.el).value.trim() || null });
      if (error) { E.setBusy(btn, false); return fail(error, "Could not save the day off"); }
      E.refreshNotifications();
      m.close(); toast(`${name} is off on ${mdy(day)}.${who ? " The replacement has the letter in Messages." : ""}`); done?.();
    };
  }
  Object.assign(E, { placeDialog, dayOffDialog });
  V.employee = async (id) => {
    E.shell("employee", "Employee", busy());
    const main = !!S.mainDirector; // 3.99.635: the Private tab (agreement, GPS, log, documents, private details): EMON HASAN only
    const here = E.stillHere();
    // 3.35: asked two times at most (what needs only the id together, then what needs the employee), and the page is
    // drawn only when everything is in and the page is still open
    const [{ data: em }, att, ps, bal, pays] = await Promise.all([
      sb.from("employees").select("*").eq("id", id).maybeSingle(),
      E.attachmentsOf("employee", id),
      sb.from("payslips").select("*").eq("employee_id", id).order("pay_date", { ascending: false }),
      readPay(sb.from("payslip_balances").select("*").eq("employee_id", id)),
      readPay(sb.from("salary_payments").select("*").eq("employee_id", id).order("pay_date", { ascending: false }).order("created_at", { ascending: false }))
    ]);
    if (!here()) return;
    if (!em) { $("#main").innerHTML = `<div class="empty">Employee not found. <a href="#employees">Back</a></div>`; return; }
    const photo = em.photo_path ? await E.signedUrl(em.photo_path) : "";
    if (!here()) return; // another page was opened while this one loaded
    const slips = withBalance(ps.data || [], bal);
    const verified = em.status === "active" && (!!em.job_application_id || att.some((a) => ["signature", "signed_form", "application"].includes(a.kind)));
    const canPay = E.canWrite("employees") && em.status !== "terminated";
    const st = salaryTotals(slips, pays.rows), acct = salaryAccount(slips, pays.rows);
    const empApproved = em.approval_status === "approved" && !!em.approved_by_name;
    $(".band h1").textContent = `Employee › ${fullName(em)}`;
    // 3.99.725: THE NEW EMPLOYEE PROFILE: one card (photo, name, title, workplace, call, email, message), the daily buttons and a
    // Manage menu, then the tabs: Overview, Salary, Information (EMON HASAN only), ID Card
    const admin = isAdmin(), gone = em.status === "terminated", self = em.profile_id === S.profile.id;
    const fact = (icon, k, v) => (v ? `<div class="ep-fact">${ic(icon)}<span><small>${k}</small><b>${esc(String(v).replace(/\u00a0/g, " "))}</b></span></div>` : "");
    const more = [
      admin ? `<a class="ep-mi" href="#editemployee/${em.id}">${ic("edit")} Edit Employee</a>` : "",
      admin ? `<button type="button" class="ep-mi" id="emPrint">${ic("print")} EOID Application Form</button>` : "",
      admin && gone ? `<button type="button" class="ep-mi" id="emRehire">${ic("rotate")} Re-hire</button>` : "",
      tools("employees", em, `${em.employee_no} ${fullName(em)}`, { noFix: true, reload: () => V.employee(id), afterDelete: () => (location.hash = "employees") }),
      admin && !gone && !self ? `<button type="button" class="ep-mi bad" id="emTerm">${ic("x")} Terminate</button>` : ""].filter(Boolean).join("");
    const TABS = [["over", "user", "Overview"], ["pay", "wallet", "Salary"], ...(main ? [["info", "lock", "Private Details"]] : []), ...(admin ? [["card", "idcard", "ID Card"]] : [])];
    const sec = (icon, title, rows) => { const r = rows.filter(([, v]) => v != null && String(v).trim() !== ""); return r.length ? `<section class="emx-sec"><h5>${ic(icon)} ${title}</h5>${E.kvTable(r)}</section>` : ""; };
    const langSel = `<select id="emLang" aria-label="Message language"><option value="en" ${em.msg_lang !== "bn" ? "selected" : ""}>ENGLISH</option><option value="bn" ${em.msg_lang === "bn" ? "selected" : ""}>BANGLA · বাংলা</option></select>`;
    $("#main").innerHTML = `
      ${gone ? `<div class="banner closed">TERMINATED · ${mdy(em.termination_date)}${em.termination_reason ? ` · ${esc(em.termination_reason)}` : ""} · Login disabled</div>` : ""}
      ${em.status === "suspended" ? `<div class="banner warn">SUSPENDED · Login blocked until the employee is reactivated</div>` : ""}
      ${em.approval_status === "pending" ? `<div class="banner warn">WAITING FOR APPROVAL · ${admin ? "Check the details, then press <b>Approve Employee</b>." : "EMON HASAN approves it."}</div>` : ""}
      ${em.status === "waiting" && em.approval_status !== "pending" ? `<div class="banner warn">NO LOGIN YET · made at the first sign in with the ID card</div>` : ""}
      <section class="ep-hero st-${esc(em.status)}">
        <div class="ep-cover"></div>
        <div class="ep-top">
          <div class="ep-photo">${photoBox(photo, (em.first_name?.[0] || "") + (em.last_name?.[0] || ""))}${admin ? `<label class="ep-cam" for="emPhoto" title="Change photo" aria-label="Change photo">${ic("camera")}</label><input type="file" id="emPhoto" accept="image/*" hidden>` : ""}</div>
          <div class="ep-who"><h2>${esc(fullName(em))}${verifiedBadge(verified)}</h2>
            <div class="ep-title">${E.titleHtml(em.role, em.position)}${em.status === "waiting" ? `<span class="pill pending">WAITING SIGN-UP</span>` : pill(em.status)}</div>
            <div class="ep-place" id="emPlace"></div></div>
          <div class="ep-links">
            ${em.phone ? `<a class="ep-link" href="tel:${esc(String(em.phone).replace(/[^\d+]/g, ""))}">${ic("call")}<span>Call</span></a>` : ""}
            ${em.email ? `<a class="ep-link" href="mailto:${esc(em.email)}">${ic("mail")}<span>Email</span></a>` : ""}
            ${em.profile_id && !self && !gone ? `<button type="button" class="ep-link" id="emChat">${ic("chat")}<span>Message</span></button>` : ""}</div>
        </div>
        <div class="ep-facts">${fact("idcard", "EOID", E.eoidNo(em.employee_no) || "With the ID card")}${fact("clock", "Duty Hours", em.duty_hours)}${fact("okc", "Date Hired", mdy(em.date_hired))}${fact("device", "Phone", em.phone)}${fact("mail", "Email", em.email)}</div>
        <div class="ep-acts">
          ${admin && em.approval_status === "pending" ? `<button type="button" class="btn ok" id="emApprove">${ic("check")} Approve Employee</button>` : ""}
          ${canPay ? `<button type="button" class="btn primary" id="emIssue">${ic("plus")} Issue Payslip</button>` : ""}
          ${canPay && st.unpaid > 0 ? `<button type="button" class="btn ok" id="emPaySal">${ic("wallet")} Pay Salary</button>` : ""}
          ${more ? `<details class="ep-more" id="emMore"><summary class="btn">${ic("gear")} Manage</summary><div class="ep-pop">${more}</div></details>` : ""}
        </div></section>
      <div class="tabs rec-tabs ep-tabs" id="emTabs">${TABS.map(([k, icon, t], i) => `<button type="button" class="${i ? "" : "on"}" data-t="${k}">${ic(icon)}<span>${t}</span></button>`).join("")}</div>
      <div class="tabpanes ep-panes" id="emPanes">
        <div data-p="over">
          <section class="wp-card" id="emWork"><div class="wp-head"><h3>${ic("building")} Workplace</h3>${admin && !gone ? `<button type="button" class="btn small primary" id="emTransfer">${ic("pin")} Transfer</button>` : ""}</div>
            <div class="wp-now" id="emWorkNow">${busy()}</div><div class="wp-hist" id="emWorkHist"></div></section>
          <div class="emx">${sec("t_id_card", "Job", [["Position", em.position], ["Access Level", E.roleName(em.role).toUpperCase()], ["Assigned Location", E.officeText(em.work_location)], ["UID", E.uidText(em.uid)], ["Terminated", em.termination_date ? `${mdy(em.termination_date)} — ${em.termination_reason || ""}` : ""]])}
            ${sec("t_history", "Record", [["Approved By", em.approved_by_name ? `${em.approved_by_name} · ${E.dateTime(em.approved_at)}` : em.approval_status === "pending" ? "WAITING FOR APPROVAL" : ""], ["Created By", em.created_by_name], ["Work Experience", (em.experience || []).map((r) => [r.company, r.position, [r.from, r.to].filter(Boolean).join("–")].filter(Boolean).join(" · ")).join(" | ")]])}</div>
          ${admin ? `<section class="wp-card" id="emSigBox"><div class="wp-head"><h3>${ic("edit")} Signature</h3><div class="btnrow">${self ? `<a class="btn small" href="#profile">${ic("edit")} Change in My Profile</a>` : `<button type="button" class="btn small ok" id="emSigOk" hidden>${ic("check")} Approve</button><label class="btn small primary" for="emSig" id="emSigL">${ic("upload")} Upload Signature</label><input type="file" id="emSig" accept="image/*" hidden data-save-now="preview">`}</div></div>
            <div class="sig-show" id="emSigPic"><span class="spin sm"></span></div></section>` : ""}
          ${admin ? `<div class="ep-lang"><span>${ic("chat")} <b>Message language</b></span>${langSel}</div>` : ""}
        </div>
        <div data-p="pay" hidden>
          ${salaryTiles(em, st)}
          ${bal.missing && admin ? `<div class="banner warn">Payslips are not ready: server update 063 is missing.</div>` : ""}
          <div class="btnrow ep-payrow"><div class="seg" id="emAcctF">${[["unpaid", "Unpaid"], ["slips", `Payslips (${slips.length})`], ["pays", `Payments (${pays.rows.length})`], ["all", "All"]].map(([k, t], i) => `<button type="button" class="${i ? "" : "on"}" data-f="${k}">${t}</button>`).join("")}</div>
            <button type="button" class="btn" id="emStmt">${ic("print")} Salary Statement</button></div>
          <div id="emAcctU" data-pf="unpaid">${unpaidGrid(slips)}</div>
          <div id="emSlips" data-pf="slips" hidden>${slipGrid(slips, "No payslips issued yet. Press Issue Payslip.")}</div>
          <div id="emPays" data-pf="pays" hidden>${payGrid(pays.rows, slips, "No salary paid yet.")}</div>
          <div id="emAcctA" data-pf="all" hidden>${accountGrid(acct)}</div></div>
        ${main ? `<div data-p="info" hidden>
          <div class="emp-priv-h">${ic("lock")} <b>Private Details</b> · only EMON HASAN can see this</div>
          <div class="ep-tools"><a class="ep-tool" href="#tracking/${esc(em.id)}">${ic("pin")}<b>Locations</b></a>
            <button type="button" class="ep-tool" id="emAgree">${ic("handshake")}<b>Agreement</b></button>
            ${em.profile_id ? `<button type="button" class="ep-tool" id="emLogins">${ic("lock")}<b>Login History</b></button>` : ""}
            <button type="button" class="ep-tool" id="emLog">${ic("download")}<b>Download Log</b></button>${E.logBtn("emLogPrint")}</div>
          <div id="emAgreeBox"></div>
          ${admin ? `<div class="docgrid">${E.docCard({ key: "emp", title: `Employee Details ${em.employee_no}`, sub: "System generated · no signature needed · only EMON HASAN can open it", ownerType: "employee", ownerId: em.id, att, print: () => printProfile(), canUpload: false,
            approved: empApproved ? { name: em.approved_by_name, at: em.approved_at } : null })}</div>` : ""}
          <h4 class="doc-h">IDs &amp; Documents</h4>
          ${E.filesHtml(att.map((f) => { const t = DOC_TYPES.find((x) => String(f.file_name || "").startsWith(x + " - ")); return t ? { ...f, kind: t.toUpperCase() } : f; }), "No ID or document uploaded yet.")}
          ${admin ? `<div class="fields wide emp-doc-add"><label for="emDocType">Type of Document</label><select id="emDocType">${DOC_TYPES.map((t) => `<option>${esc(t)}</option>`).join("")}</select>
            ${E.fileField("emDoc", "Add ID / Document", 'multiple accept="image/*,application/pdf" data-save-now')}</div>` : ""}
          <h4 class="doc-h">Personal Information</h4>${E.vaultBox("Personal Information", E.kvTable([["Present Address", em.address], ["Permanent Address", em.permanent_address], ["SSS No", em.sss_no], ["SSS Contribution / Month", num(em.sss_amount) ? "PHP " + peso(em.sss_amount) : ""], ["BRC / NID / Passport No", em.id_number],
          ["Date of Birth", mdy(em.date_of_birth)], ["Birth Place", em.birth_place], ["Gender", (em.gender || "").toUpperCase()], ["Religion", em.religion], ["Blood Group", em.blood_group],
          ["Father's Name", em.father_name], ["Mother's Name", em.mother_name], ["Wife's / Husband's Name", em.spouse_name],
          ["Emergency Contact", em.emergency_name], ["Relationship", em.emergency_relation], ["Emergency Contact No", em.emergency_phone], ["Emergency Address", em.emergency_address]]))}
        </div>` : ""}
        ${admin ? `<div data-p="card" hidden id="emCard"></div>` : ""}
      </div>`;
    if ($("#emChat")) $("#emChat").onclick = () => E.openChat?.(em.profile_id);
    // 3.99.847: the short number of the office phone (free, Linphone)
    if (!gone) E.officeCall?.(em.profile_id, "ep-link", (p) => `<span>${esc(p.number)}</span>`).then((h) => { const box = $(".ep-links"); if (h && here() && box && !$('[href^="sip:"]', box)) box.insertAdjacentHTML("afterbegin", h); });
    // the Manage menu closes when something in it is pressed, or a press lands outside it
    if (gone || em.frozen_at) E.blacklistTries(em.id, $(".ep-hero")); // 3.99.759: the tries to come back (SQL 318)
    const menu = $("#emMore");
    if (menu) {
      const shut = (e) => { if (!menu.isConnected) return document.removeEventListener("click", shut); if (!menu.contains(e.target) || e.target.closest(".ep-mi, .rtools")) menu.open = false; };
      document.addEventListener("click", shut);
    }
    // every agreement the employee signed (when the agreements list is there); otherwise the button opens the latest one
    if (main && E.agreementsBox) { $("#emAgree").remove(); E.agreementsBox($("#emAgreeBox"), em); }
    // 3.99.234: where the employee works (a badge); the Director moves the employee; the Director's own login link
    // 3.99.635: the employee's signed agreement (the latest), EMON HASAN only
    if ($("#emAgree")) $("#emAgree").onclick = async () => {
      if (!em.profile_id) return toast("This employee has no login, so no agreement was signed.", true);
      const { data: a } = await sb.from("legal_acceptances").select("*").eq("user_id", em.profile_id).order("accepted_at", { ascending: false }).limit(1).maybeSingle();
      if (!a) return toast("No signed agreement yet.", true);
      E.printTerms?.(a);
    };
    if ($("#emLogins")) $("#emLogins").onclick = () => E.loginRecord(em.profile_id, fullName(em)); // SQL 320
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
      n.innerHTML = pl ? `${E.placeBadge(pl, "lg")}<div class="wp-meta"><span>Position <b>${esc(String(em.position || "—").toUpperCase())}</b></span>${pl.address ? `<span>Address <b>${esc(String(pl.address).toUpperCase())}</b></span>` : ""}${pl.kind === "outlet" && pl.id ? `<a class="btn small" href="#outlet/${esc(pl.id)}">${ic("building")} Open Store</a>` : ""}</div>` : `<div class="muted">Not set yet.</div>`;
    }, () => { const n = $("#emWorkNow"); if (n) n.innerHTML = `<div class="muted">Not set yet.</div>`; });
    sb.from("employee_transfers").select("*").eq("employee_id", em.id).order("moved_at", { ascending: false }).limit(50).then(({ data, error }) => { // 3.99.294: TRANSFER HISTORY (SQL 150)
      const h = $("#emWorkHist"); if (!h || error || !data?.length) return;
      data = data.filter((t) => t.to_place); if (!data.length) return; // 3.99.449: a row without a place is not shown (no "undefined")
      const more = data.length - 3; // 3.99.460: the last 3 moves; the rest behind Show all
      h.innerHTML = `<h4>Transfer History</h4><ol class="wp-tl">${data.map((t, i) => `<li class="${i ? "" : "now"}${i > 2 ? " wp-old" : ""}"${i > 2 ? " hidden" : ""}><b>${esc(String(t.to_place || "").split(" · ")[0].toUpperCase())}</b>${t.from_place ? `<small>from ${esc(String(t.from_place).split(" · ")[0].toUpperCase())}</small>` : ""}<small>${t.moved_at ? esc(mdy(String(t.moved_at).slice(0, 10))) : ""}${t.moved_by_name ? ` · by ${esc(String(t.moved_by_name).toUpperCase())}` : ""}</small>${i ? "" : `<span class="pill ok">NOW</span>`}</li>`).join("")}</ol>${more > 0 ? `<button type="button" class="linkbtn" id="wpAll">Show all (${data.length})</button>` : ""}`;
      if ($("#wpAll")) $("#wpAll").onclick = (ev) => { h.querySelectorAll(".wp-old").forEach((x) => (x.hidden = false)); ev.currentTarget.remove(); };
    }, () => {});
    if ($("#emTransfer")) $("#emTransfer").onclick = () => placeDialog(em, () => V.employee(id));
    $$("#emTabs button").forEach((t) => (t.onclick = () => { $$("#emTabs button").forEach((x) => x.classList.toggle("on", x === t)); $$("#emPanes > div").forEach((p) => (p.hidden = p.dataset.p !== t.dataset.t)); }));
    E.keepTab("#emTabs", "employee:" + id);
    if (isAdmin() && E.idCardTab) E.idCardTab(em, $("#emCard"), () => V.employee(id)); // 3.21: the ID card (Director only)
    E.bindGrid($("#emSlips"), slips, (r) => (location.hash = "payslip/" + r.id));
    E.bindGrid($("#emPays"), pays.rows, (r) => (location.hash = "payslip/" + r.payslip_id));
    E.bindFiles($("#main"));
    E.bindDocCards($("#main"), () => V.employee(id));
    bindTools($("#main"));
    if ($("#emIssue")) $("#emIssue").onclick = () => issueDialog(em, (p) => (location.hash = "payslip/" + p.id));
    if ($("#emPaySal")) $("#emPaySal").onclick = () => payDialog({ employee: em }, () => V.employee(id));
    $("#emStmt").onclick = () => salaryStatement(em, acct, st);
    // 3.58: the salary shows what is unpaid first; Payslips, Payments, and All (both with the running balance)
    $$("#emAcctF button").forEach((b) => (b.onclick = () => { $$("#emAcctF button").forEach((x) => x.classList.toggle("on", x === b)); $$("#emPanes [data-pf]").forEach((x) => (x.hidden = x.dataset.pf !== b.dataset.f)); }));
    E.bindGrid($("#emAcctU"), slips.filter((p) => num(p.balance) > 0), (r) => (location.hash = "payslip/" + r.id));
    // 3.25: the Director approves a new employee: the login opens (the ID card is generated after, 3.99.390)
    if ($("#emApprove")) $("#emApprove").onclick = async () => {
      if (!(await E.confirmBox(`Approve <b>${esc(fullName(em))}</b> (${esc(em.employee_no)}) with the access <b>${esc(accessText(em.role, em.modules))}</b>?<br><br>The login opens. Then generate the ID card in the <b>ID Card</b> tab.`, { ok: "Approve Employee" }))) return;
      const { data, error } = await sb.rpc("approve_employee", { p_id: id });
      if (error) return fail(error, "Could not approve the employee");
      toast(`${data.employee_no} approved. Next: ID Card tab → Generate New ID.`);
      V.employee(id);
    };
    // 3.23: the Director adds or changes the employee photo (it is also the photo on the ID card)
    if ($("#emPhoto")) $("#emPhoto").onchange = async (e) => {
      const f = e.target.files[0]; if (!f) return;
      const path = await uploadPhoto("employee", id, f); if (!path) return;
      const { error } = await sb.rpc("set_employee_photo", { p_id: id, p_path: path });
      if (error) return fail(error, /set_employee_photo/.test(error.message || "") ? "Server update 033 is missing" : "Could not save the photo");
      // the same photo in the login (Messages and the top bar), SQL 281
      if (em.profile_id) await (async () => {
        const small = await E.slimFile(f, "avatar"), to = `${em.profile_id}/Photo_${Date.now()}.${E.extOf(small)}`;
        const put = await sb.storage.from("avatars").upload(to, small, { contentType: small.type });
        if (!put.error) await sb.rpc("set_employee_avatar", { p_employee: id, p_path: to });
      })().catch(() => {});
      toast("Photo saved successfully."); V.employee(id);
    };
    // 3.99.733: THE SIGNATURE OF AN EMPLOYEE: only here and only by the Director (SQL 207, 281)
    if ($("#emSigPic")) (async () => {
      const sp = em.profile_id ? (await sb.from("profiles").select("signature_path, signature_status").eq("id", em.profile_id).maybeSingle()).data : null;
      const waits = sp?.signature_status === "pending" && !!sp.signature_path && !self;
      const pic = waits || sp?.signature_status === "approved" ? await E.signaturePic(sp.signature_path, fullName(em)) : await E.empSignature(em);
      const el = $("#emSigPic"); if (!el || !here()) return;
      el.innerHTML = pic ? `<img src="${esc(pic)}" alt="Signature">${waits ? pill("pending", "WAITING FOR APPROVAL") : ""}` : `<span class="muted">No signature yet</span>`;
      if (pic && $("#emSigL")) $("#emSigL").innerHTML = `${ic("upload")} Change Signature`;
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
    if ($("#emSig")) E.pickSignature($("#emSig"), id, `Signature · ${fullName(em)}`, async (path) => {
      const { error } = await sb.rpc("set_employee_signature", { p_employee: id, p_path: path });
      if (error) { fail(error, "Could not save the signature"); return false; }
      toast("Signature saved successfully."); V.employee(id); return true;
    });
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
      const m = E.modal(`Terminate ${fullName(em)}`, `<div class="banner closed">The employee's login will be disabled immediately. Payslips and records are kept.</div>
        <div class="fields wide"><label for="tmDate">Termination Date</label><input type="date" id="tmDate" value="${isoToday()}">
        <label for="tmReason">Reason *</label><textarea id="tmReason" rows="3" placeholder="e.g. End of contract, resignation, misconduct"></textarea></div>`,
        `<button type="button" class="btn" data-x>Cancel</button><button type="button" class="btn primary danger-fill" data-ok>Terminate Employee</button>`);
      $("[data-x]", m.el).onclick = m.close;
      $("[data-ok]", m.el).onclick = async (e) => {
        const reason = $("#tmReason", m.el).value.trim();
        if (!reason) return toast("Please enter the reason for termination.", true);
        const btn = e.currentTarget; btn.disabled = true; // 3.35: sent once
        const { error } = await sb.rpc("terminate_employee", { p_id: id, p_date: $("#tmDate", m.el).value || isoToday(), p_reason: reason });
        if (error) { btn.disabled = false; return fail(error, "Could not terminate"); }
        m.close(); toast(`${fullName(em)} terminated.`); V.employee(id);
      };
    };
    if ($("#emRehire")) $("#emRehire").onclick = async () => {
      if (!(await E.confirmBox(`Re-hire <b>${esc(fullName(em))}</b>? Their login will be enabled again with the same access.`, { ok: "Re-hire" }))) return;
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
      E.openPreview(`Employee Details ${E.eoidNo(em.employee_no) || fullName(em).toUpperCase()}`, [`${E.printHead("EMPLOYEE DETAILS", `<img src="${E.pdf417DataUrl(E.eoidNo(em.employee_no) || "EMONEMP|" + em.employee_no)}" alt="" class="ph-bar"><div class="mono">${esc(em.employee_no)}</div>`)}
      ${E.box("Employee", `<div class="pgrid pgrid-code"><div class="pphoto">${photo ? `<img src="${esc(photo)}" alt="">` : "PHOTO"}</div><div class="pgrid2">
        ${E.cell("First Name", em.first_name)}${em.middle_name ? E.cell("Middle Name", em.middle_name) : ""}${E.cell("Last Name", em.last_name)}${E.cell("Position", em.position)}${E.cell("Date Hired", mdy(em.date_hired))}${em.uid ? E.cell("UID", E.uidText(em.uid)) : ""}
        ${E.cell("Email", em.email)}${E.cell("Phone", em.phone)}${E.cell("Monthly Salary (PHP)", peso(em.monthly_salary))}</div>
        <div class="code-side"><div class="code-here"></div><div class="pgrid2">${E.cell("Employee Status", em.status.toUpperCase(), "span2")}</div></div></div>
        <div class="pgrid2">${E.cell("Present Address", em.address)}${E.cell("Permanent Address", em.permanent_address)}</div>`)}
      ${E.box("Approval and Assignment", `<div class="pgrid2">${E.cell("Approved By", empApproved ? em.approved_by_name : em.approval_status === "pending" ? "WAITING FOR APPROVAL" : "—")}${E.cell("Approval Date", em.approved_at ? E.dateTime(em.approved_at) : "")}
        ${E.cell("Assigned Location", E.officeText(em.work_location), "span2")}${E.cell("Access Level", E.roleName(em.role).toUpperCase())}${E.cell("Menu Access", accessText(em.role, em.modules))}</div>`)}
      ${E.box("ID and Devices", `<div class="pgrid2">${E.cell("Employee ID Card", card ? [card.card_no, String(card.status || "").toUpperCase()].filter(Boolean).join(" · ") : "NOT ISSUED")}${E.cell("Card Valid Until", card?.valid_until ? mdy(card.valid_until) : "")}
        ${E.cell("SSS No", em.sss_no || "NONE")}${E.cell("SSS Contribution / Month (PHP)", num(em.sss_amount) ? peso(em.sss_amount) : "")}
        ${E.cell("Devices", devs.length ? devs.map((d) => `${d.name || "DEVICE"} (${DEV[d.status] || String(d.status).toUpperCase()}${d.last_seen ? " · last used " + mdy(d.last_seen) : ""})`).join(" · ") : "NO DEVICE YET", "span2")}</div>`)}
      ${E.box("Personal Information", `<div class="pgrid2">${E.cell("Father's Name", em.father_name)}${E.cell("Mother's Name", em.mother_name)}${E.cell("Wife's / Husband's Name", em.spouse_name)}${E.cell("Date of Birth", mdy(em.date_of_birth))}
        ${E.cell("Birth Place", em.birth_place)}${E.cell("BRC / NID / Passport No", em.id_number)}${E.cell("Gender", (em.gender || "").toUpperCase())}${E.cell("Religion", em.religion)}${E.cell("Blood Group", em.blood_group)}${E.cell("Duty Hours", em.duty_hours)}</div>`)}
      ${E.box("Emergency Contact", `<div class="pgrid2">${E.cell("Name", em.emergency_name)}${E.cell("Relationship", em.emergency_relation)}${E.cell("Contact No", em.emergency_phone)}${E.cell("Address", em.emergency_address)}</div>`)}
      ${em.status === "terminated" ? E.box("Termination", `<div class="pgrid2">${E.cell("Date", mdy(em.termination_date))}${E.cell("Reason", em.termination_reason)}</div>`) : ""}
      ${(em.experience || []).length ? E.box("Work Experience", `<table class="rp ja-tbl"><thead><tr>${EXP_COLS.map((c) => `<th>${c}</th>`).join("")}</tr></thead><tbody>${em.experience.map((r) => `<tr>${[r.company, r.position, r.from, r.to].map((c) => `<td>${esc(c || "")}</td>`).join("")}</tr>`).join("")}</tbody></table>`) : ""}
      ${E.box("Salary", `<div class="pgrid2">${E.cell("Monthly Salary (PHP)", peso(em.monthly_salary))}${E.cell("Payslips Issued (PHP)", peso(st.issued))}${E.cell("Salary Paid (PHP)", peso(st.paid))}${E.cell("Unpaid Salary (PHP)", peso(st.unpaid), "hl")}</div>`)}
      <div class="rp-foot"><span>System generated by the ${esc(E.APP)} · no signature needed</span><span>${esc(em.employee_no)}</span></div>`], { onePage: true, recId: em.id }); // one A4 page; 3.99.664: CORRECTED after a main change
    }
    void printProfile;
    if ($("#emPrint")) $("#emPrint").onclick = () => printEoidApp(em); // 3.99.669: the employee's latest details
    E.setRecords(`Employee: ${em.employee_no}`);
  };

  // ---------- payroll (3.55): ISSUE PAYSLIP → the net salary is the employee's UNPAID SALARY → PAY SALARY (the
  // employee's ID card is scanned) → the payment is recorded on the payslip. A payslip made before 3.55 was paid when
  // it was made (it has no issued_at) and stays PAID.
  const PAY_TYPE = { salary: "Salary", advance: "Advance", bonus: "Bonus", other: "Other" };
  const SLIP_ST = { paid: ["approved", "PAID"], partial: ["pending", "PART PAID"], unpaid: ["rejected", "UNPAID"] };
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
      return { ...p, deductions: deductionsOf(p), paid: b ? num(b.paid) : num(p.net_pay), balance: b ? num(b.balance) : 0, status: b ? b.status : "paid" };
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
  function salaryAccount(slips, pays) {
    const no = new Map(slips.map((p) => [p.id, p.payslip_no]));
    const rows = [];
    slips.forEach((p) => rows.push({ date: p.pay_date, at: p.issued_at || p.created_at || "", ref: p.payslip_no, id: p.id,
      desc: `${PAY_TYPE[p.pay_type] || p.pay_type || "Salary"} payslip · ${monthText(p.period_month)}${p.issued_at ? "" : " (paid when made)"}`, plus: num(p.net_pay), minus: p.issued_at ? 0 : num(p.net_pay) }));
    pays.forEach((p) => rows.push({ date: p.pay_date, at: p.created_at || "", ref: p.payment_no, id: p.payslip_id,
      desc: `Salary paid · payslip ${no.get(p.payslip_id) || ""}${p.method ? " · " + p.method : ""}`, plus: 0, minus: num(p.amount) }));
    rows.sort((x, y) => String(x.date).localeCompare(String(y.date)) || String(x.at).localeCompare(String(y.at)));
    let bal = 0;
    rows.forEach((r) => { bal += r.plus - r.minus; r.balance = bal; });
    return rows;
  }
  const ACCT_COLS = [{ label: "Date", get: (r) => mdy(r.date) }, { label: "Ref No", get: (r) => r.ref }, { label: "Description", get: (r) => r.desc },
    { label: "Payslip", key: "plus", num: true, get: (r) => (r.plus ? peso(r.plus) : "") }, { label: "Paid", key: "minus", num: true, get: (r) => (r.minus ? peso(r.minus) : "") },
    { label: "Unpaid Salary", num: true, get: (r) => peso(r.balance) }];
  // 3.58: only what is still to pay: the unpaid payslips with their unpaid amount
  const unpaidGrid = (slips) => {
    const rows = slips.filter((p) => num(p.balance) > 0);
    if (!rows.length) return `<div class="banner ok">✔ No unpaid salary. Every payslip is paid.</div>`;
    return `<div class="banner warn">UNPAID SALARY: <b>PHP ${peso(rows.reduce((t, p) => t + num(p.balance), 0))}</b> on ${rows.length} payslip${rows.length === 1 ? "" : "s"}</div>`
      + E.grid({ cols: [SLIP_COLS[0], SLIP_COLS[2], { label: "Net Salary", key: "net_pay", num: true, get: (r) => peso(r.net_pay) }, { label: "Paid", key: "paid", num: true, get: (r) => peso(r.paid) },
        { label: "Unpaid", key: "balance", num: true, get: (r) => peso(r.balance) }, { label: "Status", html: slipPill }],
        rows, onRow: true, foot: { net_pay: sum(rows, "net_pay"), paid: sum(rows, "paid"), balance: sum(rows, "balance") } });
  };
  const accountGrid = (acct) => E.grid({ cols: ACCT_COLS, rows: acct.slice().reverse(), foot: { plus: peso(acct.reduce((t, r) => t + r.plus, 0)), minus: peso(acct.reduce((t, r) => t + r.minus, 0)) }, empty: "No payslips yet. Press Issue Payslip." });
  const SLIP_COLS = [
    { label: "Payslip No", get: (r) => r.payslip_no }, { label: "Type", get: (r) => PAY_TYPE[r.pay_type] || r.pay_type }, { label: "For Month", get: (r) => monthText(r.period_month) },
    { label: "Issued", get: (r) => mdy(r.pay_date) }, { label: "Deductions", key: "deductions", num: true, get: (r) => peso(r.deductions) },
    { label: "Net Salary", key: "net_pay", num: true, get: (r) => peso(r.net_pay) }, { label: "Paid", key: "paid", num: true, get: (r) => peso(r.paid) },
    { label: "Unpaid", key: "balance", num: true, get: (r) => peso(r.balance) }, { label: "Status", html: slipPill }
  ];
  const sum = (rows, k) => peso(rows.reduce((t, r) => t + num(r[k]), 0));
  const slipGrid = (rows, empty, cols = SLIP_COLS) => E.grid({ cols, rows, onRow: true, foot: { deductions: sum(rows, "deductions"), net_pay: sum(rows, "net_pay"), paid: sum(rows, "paid"), balance: sum(rows, "balance") }, empty });
  const payCols = (slips) => {
    const no = new Map(slips.map((p) => [p.id, p.payslip_no]));
    return [{ label: "Payment No", get: (r) => r.payment_no }, { label: "Pay Date", get: (r) => mdy(r.pay_date) }, { label: "Payslip No", get: (r) => no.get(r.payslip_id) || r.payslips?.payslip_no || "" },
      { label: "Amount", key: "amount", num: true, get: (r) => peso(r.amount) }, { label: "Method", get: (r) => r.method || "" },
      { label: "ID Card Verified", get: (r) => (r.card_no ? `✔ ${r.card_no}` : "") }, { label: "Paid By", get: (r) => r.created_by_name || "" }];
  };
  const payGrid = (rows, slips, empty, extra = [], edit = (c) => c) => E.grid({ cols: [...extra, ...payCols(slips).map(edit).filter(Boolean)], rows, onRow: true, foot: { amount: sum(rows, "amount") }, empty });
  // the top of the employee page: this month's estimated salary, the unpaid salary, paid and deductions this month
  const salaryTiles = (em, st) => `<div class="tiles sal-tiles">
      <div class="tile"><div class="k">Salary</div><div class="v">PHP ${peso(em.monthly_salary)}</div><div class="s">${esc(monthText(nowMonth() + "-01"))}</div></div>
      <div class="tile ${st.unpaid > 0 ? "bad" : "ok"}"><div class="k">Unpaid</div><div class="v">PHP ${peso(st.unpaid)}</div><div class="s">Not paid yet</div></div>
      <div class="tile ok"><div class="k">Paid</div><div class="v">PHP ${peso(st.paidMonth)}</div><div class="s">This month</div></div>
      <div class="tile ${st.dedMonth > 0 ? "warn" : ""}"><div class="k">Deductions</div><div class="v">PHP ${peso(st.dedMonth)}</div><div class="s">This month</div></div></div>`;
  // 3.99.841: every line on one row (short words, the numbers never broken) and the place where EMON HASAN signs
  async function salaryStatement(em, acct, st) {
    await E.loadSignatures?.().catch(() => {});
    const boss = E.signerBy(E.directorId("EMON HASAN"));
    const cols = ACCT_COLS.map((c, i) => (i === 2 ? { ...c, get: (r) => r.desc.replace(/^Salary paid · payslip /, "Paid · ").replace(" payslip · ", " · ") } : { ...c, nw: true }));
    E.openPreview(`Salary Statement ${E.eoidNo(em.employee_no) || fullName(em).toUpperCase()}`, E.listingPages({
      title: "Salary Statement", range: "Employee",
      cols, rows: acct, sign: `<div class="sys-end sr-end"><div></div><div class="sys-code"></div><div class="sr-by"><i></i>${E.stampHtml(boss?.stamp || { name: "EMON HASAN" })}</div></div>`,
      summary: { title: "Summary (PHP)", rows: [["Payslips Issued", peso(st.issued)], ["Salary Paid", peso(st.paid)]], total: ["Unpaid Salary:", peso(st.unpaid)] },
      details: [["Employee Name", fullName(em)], ["EOID", em.employee_no], ["Position", em.position], ["Monthly Salary", `PHP ${peso(em.monthly_salary)}`]]
    }));
  }
  E.slipPill = slipPill; E.withBalance = withBalance; E.salaryTotals = salaryTotals; E.salaryAccount = salaryAccount; E.accountGrid = accountGrid;
  E.slipGrid = slipGrid; E.payGrid = payGrid; E.readPay = readPay; E.salaryTiles = salaryTiles;
  const missingSql = (error, what) => fail(error, /issue_payslip|pay_salary|salary_payments|payslip_balances/.test(error.message || "") ? "Server update 063 is missing" : what);

  // ISSUE PAYSLIP: the employee (chosen here when it is not given), the month, earnings less deductions = NET SALARY
  async function issueDialog(em, onDone) {
    let list = [];
    if (!em) {
      const { data } = await sb.from("employees").select("*").neq("status", "terminated").order("employee_no");
      list = (data || []).filter((e) => e.approval_status !== "pending");
      if (!list.length) return toast("No employees found.", true);
    }
    const money = (id, label, show, val = 0) => `<div class="fpair" data-for="${show}"><label for="${id}">${label}</label><input type="number" id="${id}" min="0" step="0.01" inputmode="decimal" placeholder="0.00" value="${val || ""}"></div>`;
    const m = E.modal(em ? `Issue Payslip — ${fullName(em)} (${em.employee_no})` : "Issue Payslip", `
      <div class="seg" id="psType">${Object.entries(PAY_TYPE).map(([k, l], i) => `<button type="button" data-t="${k}" class="${i ? "" : "on"}">${l}</button>`).join("")}</div>
      <div class="formgrid pay-form">
        <div class="fields wide">
          ${em ? "" : `<label for="psEmp">Employee *</label><select id="psEmp"><option value="">— Choose the employee —</option>${list.map((e) => `<option value="${e.id}">${esc(fullName(e))} · ${esc(e.employee_no || "")}${e.position ? " · " + esc(e.position) : ""}</option>`).join("")}</select>`}
          <label for="psPeriod">For Month</label><input type="month" id="psPeriod" value="${nowMonth()}">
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
          ${money("psAdvDed", "Less: Advance Deduction", "salary")}
          ${money("psSss", "Less: SSS Contribution", "salary", num(em?.sss_amount))}
          ${money("psOther", "Less: Other Deductions", "salary other")}
          <div class="fpair" data-for="salary other"><label for="psDedNote">Deduction Reason</label><input type="text" id="psDedNote" maxlength="200" placeholder="e.g. 2 days absent, late, damage"></div>
        </div>
      </div>
      <div class="netbox"><span>NET SALARY</span><b id="psNet">PHP 0.00</b><small id="psWords"></small></div>
      `,
      `<button type="button" class="btn" data-x>Cancel</button><button type="button" class="btn primary" data-save>${ic("check")} Issue Payslip</button>`, { wide: true });
    const d = m.el;
    let type = "salary";
    const emp = () => em || list.find((e) => e.id === $("#psEmp", d).value);
    const val = (id) => { const el = $("#" + id, d); return el && !el.closest(".fpair").hidden ? num(el.value) : 0; };
    const calc = () => {
      const net = val("psBasic") + val("psAllow") + val("psOt") + val("psBonus") + val("psAdv") - val("psAdvDed") - val("psSss") - val("psOther");
      $("#psNet", d).textContent = "PHP " + peso(net);
      $("#psNet", d).classList.toggle("neg", net < 0);
      $("#psWords", d).textContent = words(Math.max(0, net));
      return net;
    };
    const setType = (t) => {
      type = t;
      $$("#psType button", d).forEach((b) => b.classList.toggle("on", b.dataset.t === t));
      $$(".fpair", d).forEach((p) => (p.hidden = !p.dataset.for.split(" ").includes(t)));
      $$("[data-for-k]", d).forEach((p) => (p.hidden = !p.dataset.forK.split(" ").includes(t)));
      $("label[for=psBasic]", d).textContent = t === "other" ? "Amount" : "Basic Pay";
      if (t === "salary" && !num($("#psBasic", d).value)) $("#psBasic", d).value = num(emp()?.monthly_salary) || "";
      if (t === "other") $("#psBasic", d).value = "";
      calc();
    };
    $$("#psType button", d).forEach((b) => (b.onclick = () => setType(b.dataset.t)));
    $$("input", d).forEach((i) => (i.oninput = calc));
    if ($("#psEmp", d)) $("#psEmp", d).onchange = () => { if (type === "salary") $("#psBasic", d).value = num(emp()?.monthly_salary) || ""; $("#psSss", d).value = num(emp()?.sss_amount) || ""; calc(); };
    setType("salary");
    $("[data-x]", d).onclick = m.close;
    $("[data-save]", d).onclick = async () => {
      const e = emp();
      if (!e) return toast("Please select the employee.", true);
      const net = calc();
      if (net <= 0) return toast("The net salary must be more than zero.", true);
      const btn = $("[data-save]", d); btn.disabled = true;
      const { data, error } = await sb.rpc("issue_payslip", { p_data: {
        employee_id: e.id, pay_type: type, period_month: ($("#psPeriod", d).value || nowMonth()) + "-01", pay_date: $("#psDate", d).value || isoToday(),
        basic_pay: val("psBasic"), allowances: val("psAllow"), overtime_pay: val("psOt"), bonus: val("psBonus"), advance_amount: val("psAdv"),
        advance_deduction: val("psAdvDed"), other_deductions: val("psOther"), sss_deduction: val("psSss"), deduction_note: val("psOther") ? $("#psDedNote", d).value.trim() : "", notes: $("#psNotes", d).value.trim() } });
      btn.disabled = false;
      if (error) return missingSql(error, "Could not issue the payslip");
      m.close();
      toast(`Payslip ${data.payslip_no} issued: PHP ${peso(data.net_pay)} added to ${fullName(e)}'s unpaid salary.`);
      onDone(data);
    };
  }

  // PAY SALARY: the employee, the date, the payslip (payslip no) and the amount; the employee's ID card is scanned
  // (only the card of that employee is accepted), then the payment is recorded on the payslip
  async function payDialog(pre, onDone) {
    const [emps, bal] = await Promise.all([sb.from("employees").select("*").order("employee_no"),
      readPay(sb.from("payslip_balances").select("*").neq("status", "paid").order("period_month"))]);
    if (bal.missing) return toast("Server update 063 is missing.", true);
    const open = bal.rows;
    const owe = new Map(); open.forEach((p) => owe.set(p.employee_id, (owe.get(p.employee_id) || 0) + num(p.balance)));
    const list = (emps.data || []).filter((e) => owe.has(e.id));
    if (!list.length) return toast("No unpaid payslips. Issue a payslip first.", true);
    let card = null; // the checked card
    const m = E.modal("Pay Salary", `
      <div class="formgrid"><div class="fields wide">
        <label for="paEmp">Employee *</label><select id="paEmp"><option value="">— Choose the employee —</option>${list.map((e) => `<option value="${e.id}" ${pre?.employee?.id === e.id ? "selected" : ""}>${esc(fullName(e))} · ${esc(e.employee_no || "")} · unpaid PHP ${peso(owe.get(e.id))}</option>`).join("")}</select>
        <label for="paDate">Pay Date</label><input type="date" id="paDate" value="${isoToday()}" max="${isoToday()}">
      </div></div>
      <div id="paSlips" class="pa-due"><p class="muted">Choose the employee.</p></div>
      <div class="formgrid"><div class="fields wide">
        <label for="paAmt">Amount to Pay *</label><input type="number" id="paAmt" min="0" step="0.01" inputmode="decimal" placeholder="0.00">
        <label for="paMethod">Method</label><select id="paMethod"><option>Cash</option><option>Bank Transfer</option><option>GCash</option><option>Online Transfer</option></select>
        <label for="paRef">Reference No</label><input type="text" id="paRef" maxlength="60">
        <label for="paNotes">Notes</label><input type="text" id="paNotes" maxlength="300">
      </div></div>
      <fieldset class="opt pa-card"><legend>Scan the employee's ID card${E.isAdmin() ? " (not needed for the Director)" : " *"}</legend>
        <div class="btnrow"><button type="button" class="btn primary" id="paScan">${ic("scan")} Scan ID Card</button>
          <input type="text" id="paCode" placeholder="or scan with the USB scanner here" autocomplete="off" spellcheck="false" style="flex:1 1 220px"></div>
        <div id="paCard" class="pa-res muted">Not verified yet.</div></fieldset>`,
      `<button type="button" class="btn" data-x>Cancel</button><button type="button" class="btn ok" data-save disabled>${ic("check")} Submit Payment</button>`, { wide: true });
    const d = m.el;
    const emp = () => list.find((e) => e.id === $("#paEmp", d).value);
    // 3.99.638: no payslip list: one total unpaid; the money pays the OLDEST payslip first, then the next
    const mine = () => { const e = emp(); return e ? open.filter((p) => p.employee_id === e.id && num(p.balance) > 0).sort((a, b) => String(a.period_month).localeCompare(String(b.period_month)) || String(a.created_at || "").localeCompare(String(b.created_at || ""))) : []; };
    const due = () => mine().reduce((t, p) => t + num(p.balance), 0);
    const split = (amt) => { const out = []; let left = Math.round(amt * 100) / 100;
      for (const p of mine()) { if (left <= 0.004) break; const take = Math.min(left, num(p.balance)); out.push([p, Math.round(take * 100) / 100]); left = Math.round((left - take) * 100) / 100; }
      return out; };
    // 3.99.76: the Director may pay without the card (a card scanned must still be the employee's valid card)
    const cardOk = () => (card ? card.employee_id === emp()?.id && card.state === "VALID" : E.isAdmin());
    const ready = () => { $("[data-save]", d).disabled = !(emp() && due() > 0 && cardOk()); };
    const showCard = () => {
      const el = $("#paCard", d), e = emp();
      if (!card) { el.className = "pa-res muted"; el.textContent = E.isAdmin() ? "Director: you can pay without scanning the card." : "Not verified yet."; }
      else if (!card.found) { el.className = "pa-res bad"; el.textContent = "✖ This is not a valid EMON OVERRUNS ID card."; }
      else if (e && card.employee_id !== e.id) { el.className = "pa-res bad"; el.textContent = `✖ This is the card of ${card.name} (${card.card_no}), not of ${fullName(e).toUpperCase()}.`; }
      else if (card.state !== "VALID") { el.className = "pa-res bad"; el.textContent = `✖ ${card.card_no}: ${card.state}. Use the employee's new card.`; }
      else { el.className = "pa-res ok"; el.textContent = `✔ ID card verified — ${card.card_no} · ${card.name}${card.position ? " · " + card.position : ""}`; }
      ready();
    };
    const drawSplit = () => {
      const el = $("#paSplit", d); if (!el) return;
      const amt = num($("#paAmt", d).value), parts = amt > 0 ? split(amt) : [];
      el.innerHTML = parts.length ? parts.map(([p, x]) => `<span>${esc(monthText(p.period_month))} <b>PHP ${peso(x)}</b>${x >= num(p.balance) - 0.004 ? " · paid in full" : ""}</span>`).join("") : "";
    };
    const drawSlips = () => {
      const e = emp(), n = mine().length;
      $("#paSlips", d).innerHTML = !e ? `<p class="muted">Choose the employee.</p>` : `<div class="pa-total"><small>Total unpaid salary</small><b>PHP ${peso(due())}</b><span>${n === 1 ? "1 payslip" : `${n} payslips · the oldest is paid first`}</span></div><div id="paSplit" class="pa-split"></div>`;
      $("#paAmt", d).value = e ? num(due()) : "";
      drawSplit(); showCard();
    };
    const check = async (code) => {
      code = String(code || "").trim(); if (!code) return;
      const { data, error } = await sb.rpc("check_employee_card", { p_code: code });
      card = error ? { found: false } : { ...data, code };
      showCard();
    };
    $("#paEmp", d).onchange = drawSlips;
    $("#paAmt", d).oninput = drawSplit;
    $("#paScan", d).onclick = () => E.scanDialog((t) => { $("#paCode", d).value = t; check(t); }, { title: "Scan ID Card", hint: "Point the camera at the QR code on the ID card." });
    $("#paCode", d).onchange = () => check($("#paCode", d).value);
    $("#paCode", d).onkeydown = (ev) => { if (ev.key === "Enter") { ev.preventDefault(); check($("#paCode", d).value); } };
    drawSlips();
    $("[data-x]", d).onclick = m.close;
    $("[data-save]", d).onclick = async () => {
      const amt = num($("#paAmt", d).value), total = due();
      if (!(amt > 0)) return toast("Please enter the amount to pay.", true);
      if (amt > total + 0.001) return toast(`Only PHP ${peso(total)} is unpaid.`, true);
      const btn = $("[data-save]", d); btn.disabled = true;
      const args = { p_date: $("#paDate", d).value || isoToday(), p_method: $("#paMethod", d).value, p_ref: $("#paRef", d).value.trim(), p_notes: $("#paNotes", d).value.trim(), p_card: card?.code || "" };
      let data = null; const done = [];
      for (const [p, x] of split(amt)) {
        const r = await sb.rpc("pay_salary", { p_payslip: p.id, p_amount: x, ...args });
        if (r.error) { btn.disabled = false; if (done.length) { m.close(); toast(`PHP ${peso(done.reduce((t, y) => t + y, 0))} paid. The rest could not be recorded.`, true); onDone(data); return; } return missingSql(r.error, "Could not record the payment"); }
        data = r.data; done.push(x);
      }
      m.close();
      toast(`Salary paid: PHP ${peso(amt)}${done.length > 1 ? ` on ${done.length} payslips (oldest first)` : ""}.`);
      onDone(data);
    };
  }

  // 3.99.523: THE PAYSLIP IN THE COLLECTION VOUCHER STYLE (updated): one half-page copy laid out like an official receipt: the
  // company and the PAID / UNPAID stamp, PAYSLIP and the month, the details in 2 columns with the QR, earnings and deductions
  // side by side, NOTHING FOLLOWS, the net salary in words and in figures, paid / unpaid, who prepared it and the barcode.
  // slipTwo: EMPLOYEE COPY and OFFICE COPY on one Letter page (8.5 × 11 in, 3.99.841), with no cut line: the same in the print and the PDF.
  function slipVoucher(p, pays) {
    const em = p.employees || {}, legacy = !p.issued_at;
    const title = { salary: "PAYSLIP", advance: "SALARY ADVANCE PAYSLIP", bonus: "BONUS PAYSLIP", other: "PAYSLIP" }[p.pay_type] || "PAYSLIP";
    const allEarn = [["Basic Pay", p.basic_pay], ["Allowances", p.allowances], ["Overtime Pay", p.overtime_pay], ["Bonus", p.bonus], ["Advance Given", p.advance_amount]];
    const sss = num(p.sss_deduction), sssNo = p.sss_no || em.sss_no || "";
    const allDed = [["Advance Deduction", p.advance_deduction], ["SSS Contribution", sss], [`Other Deductions${p.deduction_note ? " (" + p.deduction_note + ")" : ""}`, num(p.other_deductions) - sss]];
    // Both sides get the same number of lines (0.00 where nothing was paid or taken), so the two totals stand on one line with no gap.
    const has = (x) => num(x[1]) > 0, lines = Math.max(1, allEarn.filter(has).length, allDed.filter(has).length);
    const fill = (all) => { let free = lines - all.filter(has).length; return all.filter((x) => has(x) || free-- > 0); };
    const earn = fill(allEarn), ded = lines > 1 || allDed.some(has) ? fill(allDed) : [];
    const gross = earn.reduce((s, x) => s + num(x[1]), 0), less = ded.reduce((s, x) => s + num(x[1]), 0);
    const st = legacy || p.status === "paid" ? ["paid", "PAID", legacy ? mdy(p.pay_date) : "IN FULL"] : p.status === "partial" ? ["unpaid", "PART PAID", `PHP ${peso(p.balance)} UNPAID`] : ["unpaid", "UNPAID", `PHP ${peso(p.balance)}`];
    // Two full columns of 4, the long values at the left. The month is in the title already: a line here only without an SSS number.
    const fields = [["Payslip No", p.payslip_no], [legacy ? "Pay Date" : "Issue Date", mdy(p.pay_date)], ["Employee", fullName(em)], ["Employee No", em.employee_no],
      ["Position", String(em.position || "").toUpperCase()], sssNo ? ["SSS No", sssNo] : ["For Month", monthText(p.period_month)], ["Issued By", p.created_by_name], ["Status", (SLIP_ST[p.status] || SLIP_ST.paid)[1], "st-" + st[0]]];
    const f = (x) => `<span>${esc(x[0])}</span><b class="${x[2] || ""}">${esc(x[1] || "—")}</b>`;
    const rows = (list, none) => (list.length ? list.map(([k, v]) => `<tr><td>${esc(k)}</td><td class="num">${peso(v)}</td></tr>`).join("") : `<tr><td>${none}</td><td class="num">0.00</td></tr>`) + "<tr><td>&nbsp;</td><td></td></tr>".repeat(lines - Math.max(1, list.length));
    const last = (pays || []).slice(-1)[0];
    const prep = E.stampOf ? E.stampOf(p.created_by, p.created_by_name || "") : { name: p.created_by_name || "" };
    return `<div class="cvr psv${lines + (p.notes ? 1 : 0) > 3 ? " long" : ""}">
      <div class="cvr-head"><div class="cvr-co">${E.logoHtml("cvr-logo")}<div><b>${esc(C.company.name)}</b><small class="tag">${esc(C.company.tagline || "")}</small>
        <small>${esc(C.company.address.join(", "))} · ${esc(C.company.email)}${E.siteText()}</small></div></div>
        <div class="cvr-stamp ink-stamp ${st[0]}"><b>${st[0] === "paid" ? `<svg class="st-ck" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12.5l5 5L20 6.5" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"/></svg>` : ""}${st[1]}</b><small>${esc(st[2])}</small></div></div>
      <div class="cvr-title">${esc(title)}</div><div class="cvr-sub">SALARY FOR ${esc(monthText(p.period_month))}</div>
      <div class="cvr-dash"></div>
      <div class="cvr-main"><div class="cvr-f two">${fields.map(f).join("")}</div>
        <div class="cvr-qr"><img src="${E.qrDataUrl("EMONPS|" + p.payslip_no)}" alt="Payslip QR code"><small>${esc(p.payslip_no)}</small></div></div>
      <div class="cvr-dot"></div>
      <div class="psv-cols"><table class="cvr-tbl"><thead><tr><th>EARNINGS</th><th class="num">PHP</th></tr></thead><tbody>${rows(earn, "None")}<tr class="sub"><td>TOTAL EARNINGS</td><td class="num">${peso(gross)}</td></tr></tbody></table>
        <table class="cvr-tbl"><thead><tr><th>DEDUCTIONS</th><th class="num">PHP</th></tr></thead><tbody>${rows(ded, "None")}<tr class="sub"><td>TOTAL DEDUCTIONS</td><td class="num">${peso(less)}</td></tr></tbody></table></div>
      <div class="cvr-nf">************************ NOTHING FOLLOWS ************************</div>
      <div class="cvr-bottom"><div class="cvr-words">${esc(words(p.net_pay))}</div><div class="cvr-total"><span>NET SALARY: PHP</span><b>${peso(p.net_pay)}</b></div></div>
      ${legacy ? "" : `<div class="psv-paid"><span>PAID <b>PHP ${peso(p.paid)}</b></span><span>UNPAID <b>PHP ${peso(p.balance)}</b></span>${last ? `<span>LAST PAYMENT <b>${esc(last.payment_no)} · ${esc(mdy(last.pay_date))}${last.card_no ? " · ID ✔" : ""}</b></span>` : ""}</div>`}
      ${p.notes ? `<div class="psv-note">NOTES: ${esc(p.notes)}</div>` : ""}
      <div class="cvr-sign"><!-- 3.99.841: nothing of the employee here: the payslip is issued before the payment (EMON HASAN) --><div class="cvr-bar"><img src="${E.pdf417DataUrl("EMONPS|" + p.payslip_no)}" alt="Payslip barcode"><small>${esc(p.payslip_no)}</small></div><div><i></i><b>${prep?.name ? E.stampHtml(prep) : esc(p.created_by_name || "")}</b><small>PREPARED BY</small></div></div>
      <div class="cvr-foot"><div class="cvr-note">Scan the code to check this payslip.<br>Printed ${esc(E.dateTime(new Date().toISOString()))}${S.profile?.full_name ? ` by ${esc(S.profile.full_name)}` : ""}</div><i class="cvr-wd"></i></div>
    </div>`;
  }
  const slipTwo = (p, pays) => `<div class="cv2 ps2">${["EMPLOYEE COPY", "OFFICE COPY"].map((c) => `<div class="cv2-half"><span class="cv2-tag">${c}</span>${slipVoucher(p, pays)}</div>`).join("")}</div>`;
  // the receipt of one salary payment, A5 like the customer's receipt. 3.99.844: no signature is printed: an empty place above
  // the name of the person who paid, for the signature by hand or the seal (EMON HASAN)
  // (left: what stayed unpaid after this payment, also when the receipt is printed again after later payments)
  function receiptPage(p, x, pays = []) {
    const em = p.employees, later = pays.filter((y) => String(y.created_at || "") > String(x.created_at || ""));
    const left = num(p.balance) + later.reduce((t, y) => t + num(y.amount), 0);
    const who = E.stampOf ? E.stampOf(x.created_by, x.created_by_name || "") : { name: x.created_by_name || "" }, c = E.cell;
    const notes = String(x.notes || "").replace(/(^| · )Paid by the Director without the ID card\.?$/i, ""); // said by the proof line
    // both names at the foot: one line each, in the same size, as large as the longer one allows
    const nm = Math.min(9, Math.floor(2500 / Math.max(fullName(em).length, String(who.name || "").length, 1)) / 10);
    return `${E.printHead("SALARY PAYMENT RECEIPT", `<img src="${E.pdf417DataUrl(`EMONPS|${p.payslip_no}|${x.payment_no}`)}" alt="" class="ph-bar"><div class="mono">${esc(x.payment_no)}</div>`)}
      ${E.box("Payment", `<div class="pgrid2">${c("Employee Name", fullName(em), "hl")}${c("EOID", em.employee_no)}</div>
        <div class="prow3">${c("Payslip No", p.payslip_no)}${c("For Month", monthText(p.period_month))}${c("Pay Date", mdy(x.pay_date))}</div>
        <div class="prow3">${c("Method", x.method)}${x.reference_no ? c("Reference No", x.reference_no) : c("Receipt No", x.payment_no)}${c("Unpaid After This Payment (PHP)", peso(left))}</div>`)}
      <div class="net-print"><span>AMOUNT PAID</span><b>PHP ${peso(x.amount)}</b></div>
      <div class="sr-words">${esc(words(x.amount))}</div>
      ${x.method === "ID CARD FEE" ? "" : `<div class="sr-proof${x.card_no ? "" : " no"}">${x.card_no ? esc(["✔ ID CARD VERIFIED", x.card_no, x.created_at && E.dateTime(x.created_at)].filter(Boolean).join(" · ")) : "ID CARD NOT SCANNED"}</div>`}
      ${notes ? `<div class="sr-note">${esc(notes)}</div>` : ""}
      <div class="sys-end sr-end" style="--nm:${nm}pt"><div class="sr-to"><i></i>${E.stampHtml({ name: fullName(em), eoid: em.employee_no })}<small>RECEIVED BY</small></div><div class="sys-code"></div>
        <div class="sr-by"><i></i>${E.stampHtml({ ...who, eoid: who.eoid || "\u00a0" })}<small>PAID BY</small></div></div>`;
  }
  V.payslip = async (id) => {
    E.shell("payslip", "Payslip", busy());
    const here = E.stillHere();
    const [{ data: p0 }, att, bal, pays] = await Promise.all([sb.from("payslips").select("*, employees(*)").eq("id", id).maybeSingle(), E.attachmentsOf("payslip", id),
      readPay(sb.from("payslip_balances").select("*").eq("id", id)), readPay(sb.from("salary_payments").select("*").eq("payslip_id", id).order("pay_date").order("created_at"))]);
    if (!here()) return; // 3.35: not drawn over the page the person went to
    if (!p0) { $("#main").innerHTML = `<div class="empty">Payslip not found. <a href="#profile">Back</a></div>`; return; }
    const p = { ...withBalance([p0], bal)[0], employees: p0.employees };
    E.loadSigners?.([p0.created_by, ...((pays?.rows || pays?.data || []).map((x) => x.created_by))]); // 3.99.168: their signatures, for the prints
    const em = p.employees || {}; // (a payslip whose employee is gone still opens)
    // 3.67: an employee's OWN payslip shows its amounts (screen and print) also without "13 See Balances & History"
    if (S.hideMoney && em?.profile_id && em.profile_id === S.profile?.id) {
      S.hideMoney = false;
      addEventListener("hashchange", () => { S.hideMoney = !!S.hideMoneyBase; }, { once: true });
    }
    const hr = E.hasModule("employees");
    const canPay = E.canWrite("employees") && p.balance > 0;
    const signedOf = (x) => att.filter((a) => a.kind === "receipt" && String(a.file_name || "").startsWith(x.payment_no + " "));
    // 3.99.845: each payment's receipt in its own row: print it, sign it, scan or upload it (kept with the payslip, under the payment no); then only View
    const receiptBtns = (x) => E.docCard({ key: "rc:" + x.id, title: `Receipt ${x.payment_no}`, sub: `PHP ${peso(x.amount)} · ${mdy(x.pay_date)}`, ownerType: "payslip", ownerId: p.id, kind: "receipt",
      att: signedOf(x), fileName: `${x.payment_no} Signed Copy`,
      print: () => E.openPreview(`Salary Payment ${x.payment_no}`, [receiptPage(p, x, pays.rows)], { date: x.pay_date, locked: true, size: "a5l" }), canUpload: E.canWrite("employees"), uploadLabel: "Upload", final: true, row: true });
    // under each payment no: is the employee's signed receipt here (EMON HASAN: they sign each time they collect)
    const payCol = (c) => (c.label === "Payslip No" ? null : c.label === "Payment No" ? { ...c, html: (x) => `<div class="sp-no">${esc(x.payment_no)}${x.method === "ID CARD FEE" ? "" : signedOf(x).length ? E.pill("approved", "SIGNED") : E.pill("pending", "NOT SIGNED YET")}</div>` } : c);
    const sss = num(p.sss_deduction), lines = [["Basic Pay", p.basic_pay], ["Allowances", p.allowances], ["Overtime Pay", p.overtime_pay], ["Bonus", p.bonus], ["Advance Given", p.advance_amount],
      ["Less: Advance Deduction", p.advance_deduction], ["Less: SSS Contribution", sss], [`Less: Other Deductions${p.deduction_note ? ` (${p.deduction_note})` : ""}`, num(p.other_deductions) - sss]].filter((x) => num(x[1]) > 0);
    $(".band h1").textContent = `Payslip › ${p.payslip_no}`;
    $("#main").innerHTML = `
      ${p.issued_at ? `<div class="banner ${p.status === "paid" ? "ok" : "warn"}">${p.status === "paid" ? `✔ PAID IN FULL — PHP ${peso(p.paid)}` : p.status === "partial" ? `PART PAID — PHP ${peso(p.paid)} paid, <b>PHP ${peso(p.balance)} unpaid</b>` : `UNPAID — <b>PHP ${peso(p.balance)}</b> is the employee's unpaid salary`}</div>` : ""}
      <div class="window"><div class="wtitle">${esc(p.payslip_no)} · ${esc(PAY_TYPE[p.pay_type])} ${slipPill(p)}</div><div class="wbody">
      <div class="formgrid"><div class="fields wide"><span>Employee</span><span>${hr ? `<a href="#employee/${em.id}"><b>${esc(fullName(em))}</b></a>` : `<b>${esc(fullName(em))}</b>`} (${esc(em.employee_no)})</span>
        <span>Position</span><span>${esc(em.position || "—")}</span><span>For Month</span><span>${esc(monthText(p.period_month))}</span><span>${p.issued_at ? "Issue Date" : "Pay Date"}</span><span>${mdy(p.pay_date)}</span>
        <span>Issued By</span><span>${esc(p.created_by_name || "—")}</span>${p.notes ? `<span>Notes</span><span>${esc(p.notes)}</span>` : ""}</div>
        <div class="fields wide">${lines.map(([k, v]) => `<span>${esc(k)}</span><span>PHP ${peso(v)}</span>`).join("")}
        <span>Net Salary</span><b class="big">PHP ${peso(p.net_pay)}</b><span>Paid</span><span>PHP ${peso(p.paid)}</span><span>Unpaid</span><b>PHP ${peso(p.balance)}</b></div></div>
      <div class="docgrid one">${E.docCard({ key: "slip", title: `Payslip ${p.payslip_no}`, sub: `Net PHP ${peso(p.net_pay)} · ${monthText(p.period_month)}`, ownerType: "payslip", ownerId: p.id, att, print: () => E.openPreview(`Payslip ${p.payslip_no}`, [slipTwo(p, pays.rows)], { bare: true, date: p.pay_date, trx: p.id, size: "letter" }), canUpload: E.canWrite("employees"), uploadLabel: "Upload", final: true })}</div>
      ${canPay ? `<div class="btnrow"><button type="button" class="btn ok" id="psPay">${ic("wallet")} Pay Salary</button></div>` : ""}
      ${p.issued_at ? `<h3 class="sec-h">Salary Paid</h3><div id="psPays">${payGrid(pays.rows, [p], "Not paid yet.", [{ label: "", html: (x) => `<div class="sp-act">${receiptBtns(x)}${isAdmin() ? `<button type="button" class="btn danger" data-spdel="${x.id}">${ic("trash")} Delete</button>` : ""}</div>` }], payCol)}</div>` : ""}
      </div><div class="wfoot rec-foot">${hr ? tools("payslips", p0, `Payslip ${p.payslip_no}`, { reload: () => V.payslip(id), afterDelete: () => (location.hash = "employee/" + em.id) }) : ""}
        ${E.closeBtns(hr ? "#employee/" + em.id : "#profile")}</div></div>`;
    if ($("#psPay")) $("#psPay").onclick = () => payDialog({ employee: em, payslip: p.id }, () => V.payslip(id));
    // 3.58: only the Director deletes a salary payment (the payslip is unpaid again by that amount)
    $$("[data-spdel]").forEach((b) => (b.onclick = async (ev) => {
      ev.stopPropagation();
      const x = pays.rows.find((r) => r.id === b.dataset.spdel);
      if (!(await E.confirmBox(`Delete salary payment <b>${esc(x.payment_no)}</b> (PHP ${esc(peso(x.amount))})?<br><br>Payslip ${esc(p.payslip_no)} is unpaid again by PHP ${esc(peso(x.amount))}.`, { ok: "Delete", danger: true }))) return;
      const { error } = await sb.rpc("delete_salary_payment", { p_id: x.id });
      if (error) return fail(error, /delete_salary_payment/.test(error.message || "") ? "Server updates 062 to 067 are missing" : "Could not delete the payment");
      toast(`Salary payment ${x.payment_no} deleted.`); V.payslip(id);
    }));
    E.bindDocCards($("#main"), () => V.payslip(id));
    bindTools($("#main"));
    E.setRecords(`Payslip: ${p.payslip_no}`);
  };

  V.payroll = async () => {
    E.shell("payroll", "Payroll", `${(E.empTabs || E.eoTabs)("payroll")}
      <div class="options"><fieldset class="opt"><legend>Month</legend><div class="fields"><label for="prMonth">For Month</label><input type="month" id="prMonth" value="${nowMonth()}"></div></fieldset></div>
      <div class="btnrow act-tiles">${E.canWrite("employees") ? `<button type="button" class="btn primary" id="prIssue">${ic("plus")} Issue Payslip</button><button type="button" class="btn ok" id="prPay">${ic("wallet")} Pay Salary</button>` : ""}<button type="button" class="btn" id="prPrint">${ic("print")} Print Payroll</button></div>
      <div id="prNote"></div>
      <div class="tiles" id="prTiles"></div>
      <h3 class="sec-h">Employees</h3><div id="prActive">${busy()}</div>
      <h3 class="sec-h">Paid This Month</h3><div id="prPays">${busy()}</div>
      <h3 class="sec-h">Payslips</h3><div id="prRes">${busy()}</div>`);
    let rows = [], staff = [], payRows = [], missing = false;
    const fresh = E.loadGuard();
    const load = async () => {
      const ok = fresh(); // 3.35: the month chosen last wins (the screen and Print Payroll show the same month)
      $("#prRes").innerHTML = busy();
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
      $("#prTiles").innerHTML = `<div class="tile ok"><div class="k">Paid · ${esc(monthText(m))}</div><div class="v">PHP ${peso(paidMonth)}</div><div class="s">${E.many(payRows.length + legacyPaid.length, "payment")}</div></div>
        <div class="tile ${dedMonth > 0 ? "warn" : ""}"><div class="k">Deductions · ${esc(monthText(m))}</div><div class="v">PHP ${peso(dedMonth)}</div><div class="s">On payslips</div></div>
        <div class="tile ${unpaid > 0 ? "bad" : "ok"}"><div class="k">Unpaid</div><div class="v">PHP ${peso(unpaid)}</div><div class="s">All months</div></div>
        <div class="tile"><div class="k">Salary Payslips · ${esc(monthText(m))}</div><div class="v">${salBy.size} of ${staff.length}</div><div class="s">Employees with the month's payslip</div></div>`;
      const notIn = staff.filter((e) => !e.slip).length;
      $("#prNote").innerHTML = missing ? (isAdmin() ? `<div class="banner warn">Payslips are not ready: server update 063 is missing.</div>` : "")
        : notIn ? `<div class="banner warn">${notIn} employee${notIn === 1 ? "" : "s"}: no salary payslip for ${esc(monthText(m))} yet. Press <b>Issue Payslip</b>.</div>`
        : staff.length ? `<div class="banner ok">✔ Every employee has the salary payslip of ${esc(monthText(m))}.</div>` : "";
      // 3.99.659: the name first and the EOID next; on a phone the payslip no and the net salary stay in the payslip
      $("#prActive").innerHTML = E.grid({ cols: [{ label: "Name", get: (r) => fullName(r) }, { label: "EOID", get: (r) => E.eoidNo(r.employee_no) || "—" }, { label: "Position", get: (r) => r.position || "" },
        { label: "Estimated Salary", key: "monthly_salary", num: true, get: (r) => peso(r.monthly_salary) }, { label: "Payslip", phone: false, get: (r) => r.slip_no || "—" },
        { label: "Net Salary", key: "net", num: true, phone: false, get: (r) => (r.slip ? peso(r.net) : "—") }, { label: "Paid This Month", key: "paidM", num: true, get: (r) => peso(r.paidM) },
        { label: "Unpaid Salary", key: "unpaid", num: true, get: (r) => peso(r.unpaid) }, { label: "Status", html: (r) => (r.slip ? slipPill(r.slip) : pill("pending", "NO PAYSLIP")) }],
        rows: staff, onRow: true, foot: { monthly_salary: sum(staff, "monthly_salary"), net: sum(staff, "net"), paidM: sum(staff, "paidM"), unpaid: sum(staff, "unpaid") }, empty: "No employees." });
      E.bindGrid($("#prActive"), staff, (r) => (location.hash = "employee/" + r.id));
      $("#prPays").innerHTML = payGrid(payRows, [], `No salary paid in ${monthText(m)}.`, [{ label: "Employee", get: (r) => fullName(r.employees || {}) }]);
      E.bindGrid($("#prPays"), payRows, (r) => (location.hash = "payslip/" + r.payslip_id));
      const cols = [SLIP_COLS[0], { label: "Employee", get: (r) => fullName(r.employees || {}) }, { label: "Employee No", get: (r) => r.employees?.employee_no || "" }, ...SLIP_COLS.slice(1)];
      $("#prRes").innerHTML = slipGrid(rows, `No payslips for ${monthText(m)}.`, cols);
      E.bindGrid($("#prRes"), rows, (r) => (location.hash = "payslip/" + r.id));
      E.setRecords(`Payslips: ${rows.length}`);
    };
    $("#prMonth").onchange = load;
    if ($("#prIssue")) $("#prIssue").onclick = () => issueDialog(null, () => load());
    if ($("#prPay")) $("#prPay").onclick = () => payDialog(null, () => load());
    $("#prPrint").onclick = () => {
      const m = $("#prMonth").value + "-01";
      E.openPreview(`Payroll ${monthText(m)}`, E.listingPages({
        title: "Payroll Listing", range: `For the month of ${monthText(m)}`,
        cols: [{ label: "Payslip No", get: (r) => r.payslip_no }, { label: "Employee", get: (r) => fullName(r.employees || {}) }, { label: "Type", get: (r) => PAY_TYPE[r.pay_type] },
          { label: "Deductions", num: true, get: (r) => peso(r.deductions) }, { label: "Net Salary", num: true, get: (r) => peso(r.net_pay) }, { label: "Paid", num: true, get: (r) => peso(r.paid) },
          { label: "Unpaid", num: true, get: (r) => peso(r.balance) }, { label: "Status", get: (r) => (SLIP_ST[r.status] || SLIP_ST.paid)[1] }],
        rows, summary: { title: "Summary (PHP)", cols: ["", "Amount"], rows: [["Net Salary", sum(rows, "net_pay")], ["Deductions", sum(rows, "deductions")], ["Paid", sum(rows, "paid")]], total: ["Unpaid:", sum(rows, "balance")] }
      }));
    };
    load();
  };

  // ---------- job positions ----------
  V.positions = async () => {
    E.shell("positions", "Job Positions", `${(E.empTabs || E.eoTabs)("positions")}
      ${isAdmin() ? `<form class="window" id="poForm" novalidate style="margin-bottom:10px"><div class="wtitle">New Job Position</div><div class="wbody"><div class="formgrid">
        <div class="fields wide"><label for="poTitle">Position Title *</label><input type="text" id="poTitle" placeholder="e.g. Warehouse Supervisor">
          <label for="poCo">Company Name</label><input type="text" id="poCo" value="${esc(C.company.name)}">
          <label for="poCode">Company Code</label><input type="text" id="poCode" value="EO" maxlength="4" placeholder="2–4 letters, first part of the Application No"></div>
        <div class="fields wide"><label for="poSal">Monthly Salary</label><input type="number" id="poSal" min="0" step="0.01" value="0">
          <label for="poHrs">Duty Hours</label><input type="text" id="poHrs" placeholder="e.g. 12 HOURS DAILY">
          <label for="poDesc">Description</label><input type="text" id="poDesc"></div></div></div>
        <div class="wfoot"><button type="submit" class="btn primary">Add Position</button></div></form>` : ""}
      <div id="poRes">${busy()}</div>`);
    const fresh = E.loadGuard();
    const load = async () => {
      const ok = fresh();
      const [{ data, error }, apps] = await Promise.all([sb.from("job_positions").select("*").order("is_open", { ascending: false }).order("title"), sb.from("job_applications").select("position_id")]);
      if (!ok()) return;
      if (error) return fail(error, "Could not load positions");
      const count = new Map(); (apps.data || []).forEach((a) => count.set(a.position_id, (count.get(a.position_id) || 0) + 1));
      const rows = data || [];
      $("#poRes").innerHTML = E.grid({ cols: [
        { label: "Position", get: (r) => r.title }, { label: "Company", get: (r) => r.company_name }, { label: "Code", get: (r) => r.company_code },
        { label: "Monthly Salary", num: true, get: (r) => peso(r.monthly_salary) }, { label: "Duty Hours", get: (r) => r.duty_hours || "" },
        { label: "Applications", num: true, get: (r) => count.get(r.id) || 0 }, { label: "Status", html: (r) => r.is_open ? `<span class="pill active">OPEN</span>` : `<span class="pill closed">CLOSED</span>` },
        { label: "", html: (r) => isAdmin() ? `<button type="button" class="btn" data-open="${r.id}" data-v="${r.is_open ? 0 : 1}">${r.is_open ? "Close" : "Re-open"}</button> ${tools("job_positions", r, `Job position ${r.title}`, { reload: load })}` : "" }],
        rows, empty: "No job positions yet." });
      bindTools($("#poRes"));
      $$("[data-open]", $("#poRes")).forEach((b) => (b.onclick = async () => {
        const { error: e2 } = await sb.rpc("set_position_open", { p_id: b.dataset.open, p_open: b.dataset.v === "1" });
        if (e2) return fail(e2, "Could not update"); load();
      }));
      E.setRecords(`Positions: ${rows.length}`);
    };
    if ($("#poForm")) $("#poForm").onsubmit = async (e) => {
      e.preventDefault();
      const v = (i) => $("#" + i).value.trim();
      if (!v("poTitle")) return toast("Please enter the position title.", true);
      E.setBusy(e.target, true, "Adding"); // 3.35: added once
      const { error } = await sb.from("job_positions").insert({ title: v("poTitle"), company_name: v("poCo") || C.company.name, company_code: v("poCode") || "EO", monthly_salary: num(v("poSal")), duty_hours: v("poHrs") || null, description: v("poDesc") || null });
      E.setBusy(e.target, false);
      if (error) return fail(error, "Could not add the position");
      toast(`Position ${v("poTitle")} added.`); e.target.reset(); $("#poCo").value = C.company.name; $("#poCode").value = "EO"; load();
    };
    load();
  };

  // ---------- job applications ----------
  const JA_COLS = [
    { label: "Application No", get: (r) => r.application_no }, { label: "Date", get: (r) => mdy(r.created_at) }, { label: "Applicant", get: (r) => r.full_name },
    { label: "Position", get: (r) => r.position_title }, { label: "Company", get: (r) => r.company_name }, { label: "Phone", get: (r) => r.phone || "" },
    { label: "Status", html: (r) => pill(r.status) }, { label: "Approval No", get: (r) => r.approval_no || "" }
  ];
  V.jobapps = async () => {
    E.shell("jobapps", "Job Applications", `${(E.empTabs || E.eoTabs)("jobapps")}
      <div class="tabs" id="jaF"><button type="button" class="on" data-f="submitted">Waiting for Review</button><button type="button" data-f="approved">Approved</button><button type="button" data-f="rejected">Rejected</button><button type="button" data-f="">All</button></div>
      <div id="jaRes">${busy()}</div>`);
    const fresh = E.loadGuard();
    const run = async (f) => {
      const ok = fresh(); // 3.35: the tab chosen last wins
      $("#jaRes").innerHTML = busy();
      let q = sb.from("job_applications").select("*").order("created_at", { ascending: false });
      if (f) q = q.eq("status", f);
      const { data, error } = await q;
      if (!ok()) return;
      if (error) return fail(error, "Could not load job applications");
      const rows = data || [];
      $("#jaRes").innerHTML = E.grid({ cols: JA_COLS, rows, onRow: true, empty: f === "submitted" ? "No applications waiting." : "No applications here." });
      E.bindGrid($("#jaRes"), rows, (r) => (location.hash = "jobapp/" + r.id));
      E.setRecords(`Applications: ${rows.length}`);
    };
    $$("#jaF button").forEach((b) => (b.onclick = () => { $$("#jaF button").forEach((x) => x.classList.toggle("on", x === b)); run(b.dataset.f); }));
    run("submitted");
  };

  // The printed job application (laid out like the company's paper template), on one A4 page: the application
  // number, name, phone and email sit under the company name, beside the QR code and the photo.
  // An approved job application is printed with the Director's signature (no signed copy by the Director).
  const jaApproved = (a) => a.status === "approved" && !!a.approved_by_name;
  function jobAppPage(a, photoUrl) {
    const sign = jaApproved(a) ? E.approvedBy(null, a.approved_by_name, a.approved_at) : null;
    // 3.24: a.blank = the empty form to fill in by hand (no number, no QR, empty rows to write in)
    const exp = a.blank ? Array(2).fill({}) : Array.isArray(a.experience) ? a.experience : [];
    // 3.99.612: on a filled form a Phone or Email row with no data is left out (no empty line); the blank form keeps its lines
    const idRow = (label, v) => (v || a.blank ? `<div><span>${label}</span><b>${esc(v || "")}</b></div>` : "");
    const row4 = (cells) => `<tr>${cells.map((c) => `<td>${esc(c || "")}</td>`).join("")}</tr>`;
    // 3.99.587: the EOID APPLICATION FORM has the papers' blue header (logo, company, title, the application no with its
    // barcode); the name, phone, email and the photo under it
    const head = a.form_title && E.printHead ? `${E.printHead(a.form_title, a.application_no ? `<div class="soa-no"><small>APPLICATION NO</small><b class="mono">${esc(a.application_no)}</b>${a.created_at ? `<small>${esc(E.mdy(a.created_at))}</small>` : ""}</div><img src="${E.pdf417DataUrl("EMONJA|" + a.application_no)}" alt="" class="ph-bar"><div class="mono">${esc(a.application_no)}</div>` : "").replace('class="ph ph2"', 'class="ph ph2 ph-noline"')}
      <div class="ja-under"><div class="ja-ids"><div><span>Name</span><b>${esc(a.full_name)}</b></div>${idRow("Phone", a.phone)}${idRow("Email", a.email)}
        ${a.status === "approved" ? `<div class="ja-appr">( APPROVED ) ${esc(a.approval_no || "")} ${esc(E.mdy(a.approved_at))}</div>` : ""}</div>
        <div class="ja-photo">${photoUrl ? `<img src="${esc(photoUrl)}" alt="">` : "PHOTO"}</div></div>` : "";
    return `${head || `<div class="ja-head">
        <div class="ja-main">
          <div class="ja-left">${E.logoHtml("ph-logo")}<div><div class="ph-co">${esc(C.company.name)}</div><div class="ph-addr">${esc(C.company.address.join(", "))}<br>${esc(C.company.email)}${E.siteText()}</div></div></div>
          <div class="ja-ids"><div><span>${a.blank ? "Employee No" : "Application No"}</span><b>${esc(a.application_no || "")}</b></div><div><span>Name</span><b>${esc(a.full_name)}</b></div>
            ${idRow("Phone", a.phone)}${idRow("Email", a.email)}
            ${a.status === "approved" ? `<div class="ja-appr">( APPROVED ) ${esc(a.approval_no || "")} ${esc(E.mdy(a.approved_at))}</div>` : ""}</div></div>
        ${a.blank || !a.application_no ? "" : `<div class="ja-qr"><img class="ja-bar" src="${E.pdf417DataUrl("EMONJA|" + a.application_no)}" alt=""></div>`}
        <div class="ja-photo">${photoUrl ? `<img src="${esc(photoUrl)}" alt="">` : "PHOTO"}</div></div>
      <div class="ph-title">${a.blank ? "EMPLOYEE JOB APPLICATION FORM" : "JOB APPLICATION FORM"}</div>`}
      ${E.box("Address Details", `<div class="pgrid2">${E.cell("Present Address", a.present_address)}${E.cell("Permanent Address", a.permanent_address)}
        ${E.cell("Emergency Contact", [a.emergency_name, a.emergency_relation && `(${a.emergency_relation})`].filter(Boolean).join(" "))}${E.cell("Emergency Contact No · Address", [a.emergency_phone, a.emergency_address].filter(Boolean).join(" · "))}</div>`)}
      ${E.box("Personal Information", `<div class="pgrid2">${E.cell("Full Name", a.full_name, "hl")}${E.cell("Father's Name", a.father_name)}${E.cell("Mother's Name", a.mother_name)}${E.cell("Wife's / Husband's Name", a.spouse_name)}
        ${E.cell("Date of Birth", E.mdy(a.date_of_birth))}${E.cell("Birth Place", a.birth_place)}${E.cell("BRC / NID / Passport No", a.id_number)}${E.cell("Gender", (a.gender || "").toUpperCase())}
        ${E.cell("Religion", a.religion)}${E.cell("Blood Group", a.blood_group)}</div>`)}
      ${E.box("Work Experience", `<table class="rp ja-tbl"><thead><tr>${EXP_COLS.map((c) => `<th>${c}</th>`).join("")}</tr></thead><tbody>
        ${exp.length ? exp.map((r) => row4([r.company, r.position, r.from, r.to])).join("") : `<tr><td colspan="4">No previous experience</td></tr>`}</tbody></table>`)}
      ${E.box("Position Applied For", `<div class="pgrid2">${E.cell("Position", a.position_title, "hl")}${E.cell("Company", a.company_name, "hl")}${E.cell("Monthly Salary (PHP)", a.apply_salary != null ? peso(a.apply_salary) : "")}${E.cell("Duty Hours", a.apply_duty_hours)}
        ${E.cell("Joining Date", E.mdy(a.apply_joining_date))}${E.cell("EOID Card Valid", "3 MONTHS FROM ISSUE · FIRST CARD")}</div>`)}
      ${E.box("Declaration", `<p class="pdecl" style="padding:4px 6px;margin:0">I hereby declare that all the information given above is true and correct to the best of my knowledge. If any information is found to be false, my application or employment may be cancelled.</p>`)}
      ${E.sigs("Applicant's Signature / Date", sign ? "Authorized Signature" : `Authorized Signature (${esc(C.company.name)}) / Date`, sign)}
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
  const validDays = (c) => { const a = String(c?.issued_at || "").slice(0, 10), b = String(c?.valid_until || "").slice(0, 10);
    const d = a && b ? Math.round((Date.parse(b) - Date.parse(a)) / 864e5) : NaN; return d > 0 ? `${d} DAYS` : ""; };
  const CARD_ST = { active: "ACTIVE", replaced: "REPLACED", revoked: "ENDED", blocked: "ON HOLD", blacklisted: "BLACKLISTED", cancelled: "CANCELLED" };
  function eoidAppPage(em, a, card, appNo, photo, sig) {
    const up = (v) => String(v ?? "").trim().toUpperCase(), nm = up(fullName(em));
    const ok = a?.status === "approved" || em.approval_status === "approved";
    const byName = (a?.status === "approved" && a.approved_by_name) || em.approved_by_name || "", byAt = (a?.status === "approved" && a.approved_at) || em.approved_at || null;
    const ap = ok && byName ? E.approvedBy(null, byName, byAt) : null, sign = ap ? { ...ap, dir: !ap.pic } : null; // 3.99.670: the Director's own signature over the stamp
    const same = has(em.permanent_address) && up(em.permanent_address) === up(em.address);
    const exp = (Array.isArray(em.experience) && em.experience.length ? em.experience : Array.isArray(a?.experience) ? a.experience : []).filter((r) => r && [r.company, r.position, r.from, r.to].some(has));
    const chip = (k, v) => (has(v) ? `<div><small>${esc(k)}</small><b>${esc(v)}</b></div>` : "");
    const chips = [chip("EOID No", card?.card_no), chip("Date Hired", mdy(em.date_hired)), chip("Status", up(em.status))].join("");
    const idDoc = [em.id_type, em.id_number].filter(has).join(" · ");
    const head = E.printHead("EOID APPLICATION FORM", appNo ? `<div class="soa-no"><small>APPLICATION NO</small><b class="mono">${esc(appNo)}</b>${a?.created_at ? `<small>${esc(mdy(a.created_at))}</small>` : ""}</div><img src="${E.pdf417DataUrl("EMONJA|" + appNo)}" alt="" class="ph-bar"><div class="mono">${esc(appNo)}</div>` : "").replace('class="ph ph2"', 'class="ph ph2 ph-noline"');
    // 3.99.697: no Date line beside the applicant's signature (asked by EMON HASAN)
    const sigs = E.sigs(`<b class="eoa-sn">${esc(nm)}</b>Applicant's Signature`, sign ? "Authorized Signature" : `Authorized Signature (${esc(C.company.name)}) / Date`, sign, sig ? { esig: sig } : null).replace('class="psig"', 'class="psig eoa-sigs"');
    return `<div class="eoa">${head}
      <div class="eoa-top"><div class="eoa-photo">${photo ? `<img src="${esc(photo)}" alt="">` : "PHOTO"}</div>
        <div class="eoa-id"><h2>${esc(nm)}</h2><div class="eoa-pos">${esc([up(em.position), up(E.officeText(em.work_location))].filter(Boolean).join(" · "))}</div>
          ${chips ? `<div class="eoa-chips">${chips}</div>` : ""}
          ${ok ? `<div class="eoa-ok">${E.ic("check")} APPROVED${a?.approval_no ? ` · ${esc(a.approval_no)}` : ""}${byAt ? ` · ${esc(up(mdy(byAt)))}` : ""}</div>` : ""}</div>
        ${photo ? `<div class="eoa-ghost"><img src="${esc(photo)}" alt=""><span>${esc(`${card?.card_no || appNo || nm} `.repeat(40))}</span></div>` : ""}</div>
      ${card ? eoaSec("EOID Card", eoaGrid(4, [["Issued On", mdy(card.issued_at)], ["Valid Until", mdy(card.valid_until)], ["Valid For", validDays(card), "hl"], ["Card Status", CARD_ST[card.status] || up(card.status)]])) : ""}
      ${eoaSec("Personal Information", eoaGrid(3, [["Date of Birth", mdy(em.date_of_birth)], ["Birth Place", up(em.birth_place)], ["Gender", up(em.gender)], ["Religion", up(em.religion)], ["Blood Group", up(em.blood_group)],
        ["ID Document", up(idDoc)], ["Father's Name", up(em.father_name)], ["Mother's Name", up(em.mother_name)], ["Wife's / Husband's Name", up(em.spouse_name)]]))}
      ${eoaSec("Contact & Address", eoaGrid(2, [["Phone", em.phone], ["Email", em.email], ["Present Address", up(em.address), "w"], ["Permanent Address", same ? "SAME AS PRESENT ADDRESS" : up(em.permanent_address), "w"]]))}
      ${eoaSec("Emergency Contact", eoaGrid(3, [["Name", up(em.emergency_name)], ["Relationship", up(em.emergency_relation)], ["Contact No", em.emergency_phone], ["Address", up(em.emergency_address), "w"]]))}
      ${exp.length ? eoaSec("Work Experience", `<table class="eoa-tbl"><thead><tr>${EXP_COLS.map((c) => `<th>${c}</th>`).join("")}</tr></thead><tbody>${exp.map((r) => `<tr>${[r.company, r.position, r.from, r.to].map((c) => `<td>${esc(up(c))}</td>`).join("")}</tr>`).join("")}</tbody></table>`) : ""}
      ${eoaSec("Employment", eoaGrid(3, [["Position", up(em.position), "hl"], ["Company", up(C.company.name)], ["Assigned Location", up(E.officeText(em.work_location))], ["Monthly Salary (PHP)", num(em.monthly_salary) ? peso(em.monthly_salary) : ""], ["Duty Hours", up(em.duty_hours)], ["Date Hired", mdy(em.date_hired)]]))}
      ${eoaSec("Declaration", `<p class="eoa-decl">I hereby declare that all the information given above is true and correct to the best of my knowledge. If any information is found to be false, my application or employment may be cancelled. I understand that the EOID card belongs to the company and is returned when I leave.</p>`)}
      ${sigs}
      ${appNo ? `<div class="doc-qr"><img src="${E.qrDataUrl("EMONJA|" + appNo)}" alt="QR code"><small>${esc(appNo)}</small></div>` : ""}</div>`;
  }
  async function printEoidApp(emOrId, auto = "") {
    const em = emOrId && typeof emOrId === "object" ? emOrId : await Promise.resolve(sb.from("employees").select("*").eq("id", emOrId).maybeSingle()).then((r) => r.data, () => null);
    if (!em) return toast("The employee could not be loaded.", true);
    const [a, cards] = await Promise.all([
      em.job_application_id ? Promise.resolve(sb.from("job_applications").select("*").eq("id", em.job_application_id).maybeSingle()).then((r) => r.data, () => null) : null,
      Promise.resolve(sb.from("employee_cards").select("*").eq("employee_id", em.id).order("issued_at", { ascending: true })).then((r) => r.data || [], () => [])]);
    const appNo = a?.application_no || cards.find((c) => c.application_no)?.application_no || "";
    const card = [...cards].reverse().find((c) => c.status === "active") || cards[cards.length - 1] || null;
    const [photo, sig] = await Promise.all([em.photo_path ? E.signedUrl(em.photo_path, 900).catch(() => "") : "", E.empSignature ? E.empSignature(em).catch(() => "") : "", E.loadSignatures?.().catch(() => {})]);
    E.openPreview(`EOID Application ${appNo || up0(fullName(em))}`, [eoidAppPage(em, a, card, appNo, photo, sig)], { date: a?.created_at || card?.issued_at, file: appNo || up0(fullName(em)), auto, recId: em.id });
  }
  const up0 = (v) => String(v || "").toUpperCase();
  // 3.24: the empty Employee Job Application Form (Download Forms)
  const printBlankJobApp = () => E.openPreview("Employee Job Application Form", [jobAppPage({ blank: true, company_name: C.company.name }, "")], { undated: true });
  async function printJobApp(a, auto = "") { // 3.99.586: auto "pdf": downloads at once; the PDF named by the application no
    const [photo] = await Promise.all([a.photo_path ? E.signedUrl(a.photo_path, 900) : "", E.loadSignatures()]);
    E.openPreview(`${a.form_title ? "EOID Application" : "Job Application"} ${a.application_no || a.full_name || ""}`.trim(), [jobAppPage(a, photo)], { date: a.created_at, file: a.application_no || a.full_name || "", auto });
  }

  V.jobapp = async (id) => {
    E.shell("jobapp", "Job Application", busy());
    const here = E.stillHere();
    const [{ data: a }, att] = await Promise.all([sb.from("job_applications").select("*").eq("id", id).maybeSingle(), E.attachmentsOf("job_application", id)]);
    if (!here()) return; // 3.35: not drawn over the page the person went to
    if (!a) { $("#main").innerHTML = `<div class="empty">Job application not found. <a href="#jobapps">Back</a></div>`; return; }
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
      ${isAdmin() ? `<div id="jaCard"></div>` : ""}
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
      <div class="btnrow rec-foot">${tools("job_applications", a, `Job application ${a.application_no}`, { reload: () => V.jobapp(id), afterDelete: () => (location.hash = "jobapps") })}${E.closeBtns("#jobapps")}</div>`;
    E.cardJourneyBox?.(a, $("#jaCard")); // 3.99.450: the new employee's ID card, step by step
    E.bindFiles($("#main"));
    E.bindDocCards($("#main"), () => V.jobapp(id));
    bindTools($("#main"));
    if ($("#jaApprove")) $("#jaApprove").onclick = async (e) => {
      const acc = readAccess(), btn = e.currentTarget;
      btn.disabled = true; // 3.35: one employee is made, never two
      const { data, error } = await sb.rpc("review_job_application", { p_id: id, p_action: "approve", p_role: acc.role, p_modules: acc.modules, p_note: $("#jaNote").value.trim() || null });
      if (error) { btn.disabled = false; return fail(error, "Could not approve"); }
      toast(`Approved ${data.approval_no}. Saving the ID card PDF…`);
      if (await E.saveApprovedCard(data.employee_id)) toast("ID card PDF saved successfully.");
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
      if (!title) return toast("Please enter the project title.", true);
      const all = $$("#pjLines tr").map((tr) => ({ description: $(".d", tr).value.trim(), q: $(".q", tr).value.trim(), amount: num($(".a", tr).value) }));
      const lines = all.filter((l) => l.description || l.q || l.amount);
      if (!lines.length) return toast("Please add at least one budget line with its description and amount.", true);
      if (lines.some((l) => !l.description)) return toast("Please enter the description of each budget line.", true);
      if (lines.some((l) => !(l.amount > 0))) return toast("Please enter the amount of each budget line.", true);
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
      ${E.box("Project", `<div class="pgrid2">${E.cell("Project Title", pr.title, "span2")}${E.cell("Location", pr.location)}${E.cell("Start / End", [mdy(pr.start_date), mdy(pr.end_date)].filter(Boolean).join(" → "))}${E.cell("Description", pr.description, "span2")}</div>`)}
      ${E.box("Project Budget", `<table class="rp"><thead><tr><th>Description</th><th class="num">Qty</th><th class="num">Amount</th></tr></thead><tbody>
        ${lines.map((l) => `<tr><td>${esc(l.description)}</td><td class="num">${esc(qtyOf(l))}</td><td class="num">${peso(l.amount)}</td></tr>`).join("")}
        <tr class="grand"><td colspan="2" class="num">TOTAL PROJECT COST</td><td class="num">${peso(pr.total_cost)}</td></tr></tbody></table>
        <div class="pcell"><div class="pl">Amount in Words</div><div class="pv words">${esc(words(pr.total_cost))}</div></div>`)}
      ${E.sigs(`Prepared by: ${esc(pr.created_by_name || "")}${E.eoidOf?.(pr.created_by) ? ` · ${esc(E.eoidOf(pr.created_by))}` : ""}`, signed ? "Approved by" : "Approved by / Date", signed ? E.approvedBy(null, pr.approved_by_name, pr.approved_at) : null, E.signerBy(pr.created_by))}`], { date: pr.created_at });
    $(".band h1").textContent = `Project › ${pr.project_no}`;
    $("#main").innerHTML = `
      <div class="window"><div class="wtitle">${esc(pr.project_no)} — ${esc(pr.title)} ${pill(pr.status)}</div><div class="wbody">
        <div class="formgrid"><div class="fields wide"><span>Location</span><span>${esc(pr.location || "—")}</span><span>Description</span><span>${esc(pr.description || "—")}</span>
          <span>Start / End</span><span>${mdy(pr.start_date) || "—"} → ${mdy(pr.end_date) || "—"}</span></div>
          <div class="fields wide"><span>Submitted By</span><span>${esc(pr.created_by_name || "")}</span><span>Approved By</span><span>${esc(pr.approved_by_name || "—")} ${pr.approved_at ? mdy(pr.approved_at) : ""}</span>
          <span>Note</span><span>${esc(pr.status_note || "")}</span></div></div>
        <div class="tiles"><div class="tile"><div class="k">Project Cost</div><div class="v">PHP ${peso(pr.total_cost)}</div></div>
          <div class="tile ok"><div class="k">Paid</div><div class="v">PHP ${peso(pr.total_paid)}</div></div>
          <div class="tile ${num(pr.remaining) > 0 ? "warn" : "ok"}"><div class="k">Remaining</div><div class="v">PHP ${peso(pr.remaining)}</div></div></div>
        <div class="docgrid">${E.docCard({ key: "prj", title: `Project Application ${pr.project_no}`, sub: "Check it, then EMON HASAN approves it in the portal", ownerType: "project", ownerId: pr.id, att, print: printApp, canUpload: false, kind: "approval", copyName: "Approved Document",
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
      if (amt <= 0) return toast("Please enter the amount.", true);
      if (!by) return toast("Please enter who received the payment.", true);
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
      summary: { title: "Project Summary (PHP)", cols: ["Item", "", "Amount"], rows: [["Total Project Cost", "", peso(pr.total_cost)], ["Total Paid", `${payments.length} payment${payments.length === 1 ? "" : "s"}`, peso(pr.total_paid)]], total: ["Remaining:", "", peso(pr.remaining)] },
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
      if (!v("pcName")) return toast("Please enter the company name.", true);
      const currency = curPicked("pcCur");
      if (!currency) return toast("Please tick PHP, BDT or both.", true);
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
      ${suspended ? `<div class="banner warn">⚠ SUSPENDED — new payments are blocked until the company is reactivated by an approved order.${c.status_note ? " " + esc(c.status_note) : ""}</div>` : ""}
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
      toast("Photo saved successfully."); V.paycompany(id);
    };
    if ($("#paForm")) $("#paForm").onsubmit = async (e) => {
      e.preventDefault();
      const v = (i) => $("#" + i).value.trim();
      if (!v("paName")) return toast("Please enter the account name.", true);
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
        total: ["Total:", String(rows.length), ...pick(rows.reduce((s, v) => s + num(v.amount_php), 0), rows.reduce((s, v) => s + num(v.amount_bdt), 0))] },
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
      if (!co) return toast("Please select the company.", true);
      if (!acc) return toast("Please select the account (add one in the company profile if the list is empty).", true);
      if (cur !== "BDT" && php <= 0) return toast("Please enter the amount in PHP.", true);
      if (cur === "BOTH" && rate <= 0) return toast("Please enter the exchange rate.", true);
      if (cur === "BDT" && taka <= 0) return toast("Please enter the amount in BDT.", true);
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
      <div class="vno-row"><span>Voucher No: <b>${esc(v.voucher_no)}</b></span><span>Issued By: <b>${esc(v.created_by_name || "")}</b></span><span>Date: <b>${esc(E.mdy(v.pay_date))}</b></span></div>
      ${E.box("Paid To", `<div class="pgrid2">${E.cell("Company", co.name, "hl")}${E.cell("Account Name", a.account_name)}${E.cell("Account Number", a.account_number)}
        ${E.cell("Bank / Branch", [a.bank_name, a.branch_name].filter(Boolean).join(" — "))}${E.cell("Address", co.address || co.country)}</div>`)}
      ${E.box("Payment", `<div class="prow3">${E.cell("Method", v.method)}${E.cell("Reference No", v.reference_no)}</div>
        ${v.stock_bills ? E.cell("For E-Bill", v.stock_bills.bill_no, "hl") : ""}
        <table class="rp v-amt"><tbody>
          ${v.amount_php != null ? `<tr class="${v.amount_bdt == null ? "v-bdt" : ""}"><td>Amount (Philippine Peso)</td><td class="num">PHP ${peso(v.amount_php)}</td></tr>` : ""}
          ${v.exchange_rate != null ? `<tr><td>Exchange Rate (BDT per 1 PHP)</td><td class="num">× ${rateText(v.exchange_rate)}</td></tr>` : ""}
          ${v.amount_bdt != null ? `<tr class="v-bdt"><td>Amount (Bangladeshi Taka)</td><td class="num">BDT ${peso(v.amount_bdt)}</td></tr>` : ""}</tbody></table>
        <div class="pcell"><div class="pl">Amount in Words</div><div class="pv words">${esc(amountWords(v))}</div></div>`)}
      ${receiptUrl ? `<div class="pbox v-rcpt"><div class="pbox-h">Receipt</div><div class="v-rcpt-in"><img src="${esc(receiptUrl)}" alt="Receipt"></div></div>` : ""}
      ${v.notes ? `<p class="pdecl"><b>Notes:</b> ${esc(v.notes)}</p>` : ""}
      <div class="soa-sys">This is a system-generated voucher. No signature is required.</div>
      <div class="rp-foot"><span>Scan the barcode in the ${esc(E.APP)} to verify this voucher.</span><span>${esc(v.voucher_no)}</span></div>`;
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
      if (acc === "new" && !val("#vaName")) return toast("Please enter the account name.", true);
      e.target.disabled = true;
      if (acc === "new") {
        const { data: na, error: e1 } = await sb.from("pay_accounts").insert({ company_id: v.company_id, account_name: val("#vaName"), account_number: val("#vaNo") || null, bank_name: val("#vaBank") || null, branch_name: val("#vaBranch") || null }).select("id").single();
        if (e1) { e.target.disabled = false; return fail(e1, "Could not add the account"); }
        acc = na.id;
      }
      const { error } = await sb.rpc("set_voucher_account", { p_voucher: v.id, p_account: acc });
      if (error) { e.target.disabled = false; return fail(error, /set_voucher_account/.test(error.message || "") ? "Server update 059 is missing" : "Could not save the account"); }
      m.close(); toast("Account saved successfully."); reload();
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
