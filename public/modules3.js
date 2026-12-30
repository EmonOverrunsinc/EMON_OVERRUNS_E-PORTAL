/* EMON OVERRUNS — job applicant portal, Verification (public),
   Messages (chat), Corrections, and the Edit / Delete (Director) tools used on every record
   (saved records are never edited; only the Director deletes, permanently). */
(function () {
  "use strict";
  const E = window.EO;
  const { sb, S, C, esc, peso, mdy, $, $$, isAdmin, meId, pill, toast, fail, ic, busy, num } = E;
  const V = window.EO_VIEWS;

  async function signedMap(paths) {
    const list = [...new Set(paths.filter(Boolean))];
    if (!list.length) return new Map();
    const { data } = await sb.storage.from("records").createSignedUrls(list, 3600);
    return new Map((data || []).filter((x) => x.signedUrl).map((x) => [x.path, x.signedUrl]));
  }
  function lightbox(url, name = "") {
    const m = E.modal(name || "Photo", `<div class="viewer-body"><img src="${esc(url)}" alt="${esc(name)}"></div>`,
      `<a class="btn" href="${esc(url)}" target="_blank" rel="noopener">${ic("download")} Open / Download</a><button type="button" class="btn primary" data-x>Close</button>`, { wide: true, cls: "viewer" });
    $("[data-x]", m.el).onclick = m.close;
  }
  const avatarOf = (c) => c.avatar_path ? `<img src="${esc(E.publicUrl("avatars", c.avatar_path))}" alt="">` : `<span>${esc(E.initials(c.full_name))}</span>`;

  // ======================================================================
  // Records: Edit on every record for the Director (staff: Request Correction, approved by the Director).
  // Only the Director deletes a record, and then it is gone for good.
  // ======================================================================
  const F = (k, label, type = "text", opts) => ({ k, label, type, opts });
  const METHODS = [["cash", "Cash"], ["bank_transfer", "Bank Transfer"], ["online_transfer", "Online Transfer"], ["deposit", "Bank Deposit"]];
  // Details that can be corrected — must match editable_columns() in the database. Amounts, transaction dates and
  // record numbers are never corrected: a wrong money record is deleted by the Director and recorded again.
  const FIELDS = {
    customers: [F("first_name", "First Name"), F("last_name", "Last Name"), F("phone", "Phone"), F("email", "Email", "email"), F("address", "Full Address"), F("business_name", "Business Name"), F("business_start_date", "Business Start Date", "date"), F("facebook_name", "Facebook Name"), F("facebook_link", "Facebook Account Link", "url"), F("has_extra_facebook", "Has Additional Facebook Account", "bool"), F("extra_facebook_name", "Additional Facebook Name"), F("facebook_verified", "Facebook Verified", "bool"), F("credit_limit", "Credit Limit", "money")],
    customer_invoices: [F("invoice_date", "Invoice Date", "date"), F("total_amount", "Total Amount", "money"), F("payment_terms", "Terms of Payment", "terms"), F("total_boxes", "Total Boxes", "int"), F("total_pcs", "Total Pcs", "int"),
      F("po_number", "Order No")], // 2.6: every detail of an invoice; 2.6.1: PO Number only; 3.39: named Order No (OR-…)
    payments_received: [F("method", "Method", "select", METHODS), F("bank_name", "Bank Name"), F("bank_account", "Deposit Account"), F("reference_no", "Reference No"), F("notes", "Notes")],
    credit_memos: [F("payment_ref", "Payment Reference"), F("po_number", "Purchase Order"), F("article", "Article"), F("brand", "Brand"), F("style", "Style"), F("batch_no", "Batch No"), F("serial_no", "Serial No"), F("purchase_date", "Purchase Date", "date"),
      F("defect_category", "Defect Category", "select", [["fabric_damage", "Fabric Damage"], ["color_issue", "Color Issue"], ["wrong_box", "Wrong Box Delivered"], ["wrong_bundle", "Wrong Bundle"], ["other", "Other"]]), F("defect_detail", "Defect Details"),
      F("assigned_by", "Assigned By"), F("inspection_notes", "Inspection Notes", "textarea"), F("factory_status", "Factory Status", "textarea")],
    // 3.26: every detail of the employee (as on the paper job application)
    employees: [F("first_name", "First Name"), F("last_name", "Last Name"), F("position", "Position"), F("phone", "Phone"), F("address", "Present Address"), F("permanent_address", "Permanent Address"),
      F("date_hired", "Date Hired", "date"), F("monthly_salary", "Monthly Salary", "money"), F("duty_hours", "Duty Hours"),
      F("father_name", "Father's Name"), F("mother_name", "Mother's Name"), F("spouse_name", "Wife's / Husband's Name"), F("date_of_birth", "Date of Birth", "date"), F("birth_place", "Birth Place"),
      F("id_number", "BRC / NID / Passport No"), F("gender", "Gender", "select", [["Male", "Male"], ["Female", "Female"]]), F("religion", "Religion"),
      F("blood_group", "Blood Group", "select", ["A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-"].map((g) => [g, g])),
      F("emergency_name", "Emergency Contact Name"), F("emergency_relation", "Emergency Contact Relationship"), F("emergency_phone", "Emergency Contact No"), F("emergency_address", "Emergency Contact Address")],
    payslips: [F("method", "Method"), F("reference_no", "Reference No"), F("notes", "Notes")],
    projects: [F("title", "Title"), F("description", "Description", "textarea"), F("location", "Location"), F("start_date", "Start Date", "date"), F("end_date", "End Date", "date")],
    project_payments: [F("received_by", "Received By"), F("method", "Method"), F("reference_no", "Reference No"), F("notes", "Notes")],
    pay_companies: [F("name", "Company Name"), F("contact", "Phone / Email"), F("address", "Address"), F("currency", "Currency", "select", [["PHP", "PHP"], ["BDT", "BDT"], ["BOTH", "PHP, BDT"]]), F("notes", "Notes")],
    pay_accounts: [F("account_name", "Account Name"), F("account_number", "Account Number"), F("bank_name", "Bank Name"), F("branch_name", "Branch"), F("notes", "Notes")],
    pay_vouchers: [F("method", "Method"), F("reference_no", "Reference No"), F("notes", "Notes")],
    job_applications: [F("full_name", "Full Name"), F("phone", "Phone"), F("email", "Email", "email"), F("present_address", "Present Address"), F("permanent_address", "Permanent Address"), F("father_name", "Father's Name"), F("mother_name", "Mother's Name"), F("spouse_name", "Wife's / Husband's Name"), F("date_of_birth", "Date of Birth", "date"), F("birth_place", "Birth Place"), F("id_number", "BRC / NID / Passport No"), F("gender", "Gender"), F("religion", "Religion"), F("blood_group", "Blood Group"), F("apply_salary", "Expected Monthly Salary", "money"), F("apply_duty_hours", "Duty Hours"), F("apply_joining_date", "Joining Date", "date"),
      F("emergency_name", "Emergency Contact Name"), F("emergency_relation", "Emergency Contact Relationship"), F("emergency_phone", "Emergency Contact No"), F("emergency_address", "Emergency Contact Address")],
    stock_bills: [F("supplier_bill_no", "Bill No"), F("batch_no", "Batch No"), F("shipment_no", "System Record No"), F("shipment_date", "Shipment Date", "date"), F("total_boxes", "Total Boxes", "int"), F("notes", "Notes"),
      F("shipping_company", "Shipping Company"), F("shipping_company_code", "Shipping Company Code")]
  };
  // Money records: their amounts and dates are not corrected (the Director deletes a wrong one and it is recorded again).
  const MONEY = ["customer_invoices", "payments_received", "credit_memos", "payslips", "pay_vouchers", "project_payments", "order_letters", "stock_bills", "stock_bill_entries"];
  // Customer accounts are never deleted (closed or suspended instead).
  // Records the Director can delete — must match deletable_table() in the database.
  // 3.99.863 (SQL 353): only an entry with an amount can be deleted (typed wrong; its copy stays in the ledger). People, companies and papers are kept
  const DELETABLE = ["customer_invoices", "payments_received", "credit_memos", "payslips", "project_payments", "pay_vouchers", "stock_bills", "stock_bill_entries"];
  const TABLE_NAME = { customers: "Customer", customer_invoices: "Invoice", payments_received: "Payment", credit_memos: "Credit Memo", employees: "Employee", payslips: "Payslip", projects: "Project", project_payments: "Project Payment", pay_companies: "Billing Company", pay_accounts: "Billing Account", pay_vouchers: "Payment Voucher", job_applications: "Job Application", order_letters: "Order Letter", stock_bills: "E-Bill", stock_bill_entries: "Sales Report Line", office_expenses: "Office Expense" };
  const ROUTE_OF = { customers: "customer", customer_invoices: "invoice", payments_received: "payment", credit_memos: "creditmemo", employees: "employee", payslips: "payslip", projects: "project", pay_companies: "paycompany", pay_vouchers: "voucher", job_applications: "jobapp", order_letters: "order", stock_bills: "stockbill" };
  // What can be changed on an order waiting for approval (see update_pending_order in the database).
  const ORDER_FIELDS = { subject: "Subject", details: "Details", resolution: "Resolution / Terms", order_date: "Order Date", amount: "Amount", first_due_date: "Due Date",
    installments: "Installments", installment_amount: "Installment Amount", installment_every: "Pay", closure_reason: "Reason for Closure", adjust_type: "Adjustment",
    release_date: "Released Date", price_per_box: "Price per Box (PHP)", exchange_rate: "Exchange Rate", release_php: "Total (PHP)", release_bdt: "Box Fee (BDT)",
    shipping_cost: "Shipping Fee (BDT)", shipping_bill_no: "Shipping Fee Receipt No", amount_bdt: "Amount (BDT)", memo_bill_id: "Pay on E-Bill" };
  const LABEL_MORE = { middle_name: "Middle Name", no_middle_name: "No Middle Name", application_date: "Opening Date", opening_balance: "Opening Balance" }; // 3.99.654
  const fieldLabel = (table, k) => (FIELDS[table] || []).find((f) => f.k === k)?.label || (table === "order_letters" && ORDER_FIELDS[k]) || LABEL_MORE[k] || k.replace(/_/g, " ").replace(/\b\w/g, (x) => x.toUpperCase());
  const showVal = (v) => (v === null || v === undefined || v === "" ? "(empty)" : typeof v === "boolean" ? (v ? "Yes" : "No") : typeof v === "object" ? JSON.stringify(v)
    : /^\d{4}-\d\d-\d\d$/.test(v) ? mdy(v) : String(v));
  // names: e-bill numbers by id (the e-bill a memo pays is saved as its id)
  // the details named in an approved or direct edit (2.9: only their names are kept)
  const fieldNames = (table, ch) => Object.keys(ch || {}).map((k) => fieldLabel(table, k)).join(", ");
  const changeList = (table, ch, prev, names) => Object.keys(ch || {}).map((k) => {
    const v = (x) => (k === "memo_bill_id" ? (x ? names?.get(x) || "another e-bill" : "(none)") : showVal(x));
    return `${fieldLabel(table, k)}: ${v(prev?.[k])} → ${v(ch[k])}`;
  }).join("; ");

  function fieldInput(f, v) {
    const id = "ed_" + f.k;
    if (f.type === "bool") return `<span>${esc(f.label)}</span><label class="sw"><input type="checkbox" id="${id}" ${v ? "checked" : ""}> Yes</label>`;
    const lab = `<label for="${id}">${esc(f.label)}</label>`;
    if (f.type === "textarea") return `${lab}<textarea id="${id}" rows="3">${esc(v ?? "")}</textarea>`;
    if (f.type === "select") {
      // 3.35: an empty value (or an old one not in the list) shows as it is, so Save does not change it by itself
      const blank = v == null || v === "", known = f.opts.some(([k]) => k === v);
      const keep = blank ? `<option value="" selected>—</option>` : known ? "" : `<option value="${esc(v)}" selected>${esc(v)}</option>`;
      return `${lab}<select id="${id}">${keep}${f.opts.map(([k, l]) => `<option value="${k}" ${k === v ? "selected" : ""}>${esc(l)}</option>`).join("")}</select>`;
    }
    // 2.4: the Terms of Payment of an invoice: the usual terms, or other terms typed in
    if (f.type === "terms") {
      const other = !!v && !E.TERMS.includes(v);
      return `${lab}<select id="${id}" data-other="${id}_x">
          <option value="">—</option>${E.TERMS.map((t) => `<option ${t === v ? "selected" : ""}>${t}</option>`).join("")}<option value="OTHER" ${other ? "selected" : ""}>OTHER (type the terms)</option></select>
        <label for="${id}_x" ${other ? "" : "hidden"}>Other Terms</label><input type="text" id="${id}_x" maxlength="60" value="${esc(other ? v : "")}" ${other ? "" : "hidden"}>`;
    }
    const t = { date: "date", money: "number", rate: "number", int: "number", email: "email", url: "url" }[f.type] || "text";
    const step = { money: "0.01", rate: "0.0001", int: "1" }[f.type];
    const val = f.type === "date" ? String(v || "").slice(0, 10) : v ?? "";
    return `${lab}<input type="${t}" id="${id}" value="${esc(val)}" ${step ? `step="${step}" min="0"` : ""}>`;
  }
  document.addEventListener("change", (e) => { // OTHER shows the box to type the terms
    const box = e.target.dataset?.other; if (!box) return;
    const root = e.target.parentNode;
    root.querySelector("#" + box).hidden = root.querySelector(`[for=${box}]`).hidden = e.target.value !== "OTHER";
  });
  function readField(f, root) {
    const el = $("#ed_" + f.k, root);
    if (f.type === "bool") return el.checked;
    if (f.type === "terms") {
      const t = el.value === "OTHER" ? $("#ed_" + f.k + "_x", root).value.trim().replace(/\s+/g, " ").toUpperCase() : el.value;
      return t || null;
    }
    const s = el.value.trim();
    if (f.type === "money" || f.type === "rate") return s === "" ? null : Number(s);
    if (f.type === "int") return s === "" ? null : Math.floor(Number(s));
    return s === "" ? null : s;
  }
  const same = (f, a, b) => {
    if (f.type === "money" || f.type === "rate" || f.type === "int") return (a == null || a === "" ? null : Number(a)) === (b == null ? null : Number(b));
    if (f.type === "bool") return !!a === !!b;
    if (f.type === "date") return String(a || "").slice(0, 10) === String(b || "");
    return String(a ?? "") === String(b ?? "");
  };

  // The Director edits a record directly: it takes the new details at once (a customer's: the main Director's only, 2.2).
  // An employee asks for a correction: the Director approves it, and the employee is told who approved it (2.9). No reason
  // is needed; an employee may add a note for the Director. A decided correction keeps no old details: the record shows only which details were changed and by whom.
  const correctsAtOnce = (table) => (table === "customers" ? !!S.mainDirector : isAdmin());
  function correctRecord(table, row, label, reload) {
    const fields = FIELDS[table];
    if (!fields) return toast("This record cannot be corrected.", true);
    const admin = correctsAtOnce(table), boss = "EMON HASAN";
    const m = E.modal(`${admin ? "Edit" : "Request Correction"} — ${label}`, `
      <div class="fields wide edit-grid">${fields.map((f) => fieldInput(f, row[f.k])).join("")}</div>
      ${MONEY.includes(table) && table !== "customer_invoices" ? `<small class="muted">Amounts and dates locked</small>` : ""}
      ${admin ? "" : `<label class="fl" for="edReason">Note for the ${boss} (optional)</label><textarea id="edReason" rows="2" placeholder="Optional"></textarea>`}`,
      `<button type="button" class="btn" data-x>Close</button><button type="button" class="btn primary" data-ok>${admin ? `${ic("check")} Save Changes` : "Send for Approval"}</button>`, { wide: true });
    $("[data-x]", m.el).onclick = m.close;
    $("[data-ok]", m.el).onclick = async () => {
      const changes = {};
      for (const f of fields) { const v = readField(f, m.el); if (!same(f, row[f.k], v)) changes[f.k] = v; }
      if (!Object.keys(changes).length) return toast("No changes were made.", true);
      const reason = admin ? "" : $("#edReason", m.el).value.trim();
      const btn = $("[data-ok]", m.el); btn.disabled = true;
      const { data, error } = await sb.rpc("submit_change_request", { p_table: table, p_id: row.id, p_changes: changes, p_reason: reason, p_label: label });
      if (error) {
        btn.disabled = false;
        return fail(error, /reason/i.test(error.message || "") ? "Server update 022 is missing" : admin ? "Could not save the changes" : "Could not send the correction");
      }
      m.close();
      toast(admin ? "Saved — the record shows the new details." : `Correction ${data.request_no} sent to the ${boss} for approval. You will be told when it is approved.`);
      if (reload) await reload();
    };
  }
  // The Director deletes a record permanently, with its files. Nothing of it is shown afterwards.
  async function deleteRecord(table, row, label, afterDelete) {
    if (!isAdmin() || !DELETABLE.includes(table)) return;
    // A carried-out order letter is also undone (see undo_order in the database).
    const undo = table === "order_letters" && row.status === "applied" && row.stock_bill_id
      ? `<br><br>This also <b>undoes the release</b>: the e-bill goes back to SHIP without its released charge and shipping fee.`
      : table === "order_letters" && row.status === "applied" && row.memo_bill_id
      ? `<br><br>This memo paid <b>BDT ${peso(row.amount_bdt)}</b> on E-Bill ${esc(row.stock_info?.bill_no || "")}, so deleting it also <b>removes that payment</b>: the e-bill's balance goes back up.`
      : table === "order_letters" && row.status === "applied"
      ? `<br><br>This also <b>undoes the order</b>: the status goes back, and its charge or adjustment is removed.` : "";
    if (!(await E.confirmBox(`Delete <b>${esc(label)}</b>? It leaves every list. A copy stays in the ledger for good.${undo}`, { title: "Delete Record", ok: "Delete", danger: true }))) return;
    const { error } = await sb.rpc("delete_record", { p_table: table, p_id: row.id });
    if (error) return fail(error, "Could not delete");
    toast(`${label} deleted.`);
    if (afterDelete) afterDelete();
  }
  const RT = new Map();
  function recordTools(table, row, label, opts = {}) {
    if (!S.profile || !row) return "";
    const admin = isAdmin();
    const fix = !!FIELDS[table] && !opts.noFix, del = admin && DELETABLE.includes(table);
    if (!fix && !del) return "";
    if (RT.size > 2000) RT.delete(RT.keys().next().value); // 3.35: the oldest goes (never the buttons of the page being drawn)
    const id = "rt" + Math.random().toString(36).slice(2, 9);
    RT.set(id, { table, row, label, ...opts });
    const fixLabel = table === "customers" && S.mainDirector ? "Edit Customer" : correctsAtOnce(table) ? "Edit" : "Request Correction";
    return `<span class="rtools" data-rt="${id}">${fix ? `<button type="button" class="btn" data-rt-fix>${ic("edit")} ${fixLabel}</button>` : ""}${del ? `<button type="button" class="btn danger" data-rt-del>${ic("trash")} Delete</button>` : ""}</span>`;
  }
  function bindRecordTools(root = document) {
    $$("[data-rt]", root).forEach((w) => {
      const o = RT.get(w.dataset.rt); if (!o) return;
      const fx = $("[data-rt-fix]", w), dl = $("[data-rt-del]", w);
      if (fx) fx.onclick = (e) => {
        e.stopPropagation();
        if (o.table === "customers" && S.mainDirector && E.editCustomer) E.editCustomer(o.row, o.reload);
        else correctRecord(o.table, o.row, o.label, o.reload);
      };
      if (dl) dl.onclick = (e) => { e.stopPropagation(); deleteRecord(o.table, o.row, o.label, o.afterDelete || o.reload); };
    });
  }

  // ======================================================================
  // 3.99.771: SAVE MANY RECORDS: only EMON HASAN. Select in any list, then Excel or PDF. Every download asks the password or
  // passkey and is written down on the server (SQL 319)
  // ======================================================================
  const no319 = (e) => (/ledger_|PGRST202|schema cache/i.test(e?.message || e?.code || "") ? "This needs the database update <b>319</b>." : "");
  async function ledgerSave(what, kind, n, ids, make) {
    if (!S.mainDirector) { toast("Only EMON HASAN can download records.", true); return false; }
    if (!(await E.vaultGate({ always: true, title: "Authorization", say: "Use your passkey or enter your <b>login password</b> to download." }))) return false;
    const { data, error } = await sb.rpc("ledger_download", { p_what: what, p_kind: kind, p_rows: n, p_records: ids });
    if (error) { if (no319(error)) toast("This needs the database update 319.", true); else fail(error, "Could not download"); return false; }
    if (!data?.ok) { toast("Not confirmed. Try again.", true); return false; }
    await make();
    return true;
  }
  const plain = (c, r) => { let t = c.get ? c.get(r) : ""; if (!c.get && c.html) { const d = document.createElement("template"); d.innerHTML = String(c.html(r)).replace(/<br\s*\/?>|<\/small>|<\/b>/gi, " "); t = d.content.textContent; } return String(t ?? "").replace(/\s+/g, " ").trim(); };
  const picked = (w) => $$("input.g-ck:checked", w).map((x) => Number(x.closest("tr").dataset.i));
  const pickBar = (w) => {
    const n = picked(w).length, all = $$("input.g-ck", w).length;
    $(".g-pick", w).innerHTML = `<b>${n} selected</b><button type="button" class="btn small" data-pick-all>${n === all ? "Clear" : `All ${all}`}</button><button type="button" class="btn small" data-pick-off>Cancel</button>
      <button type="button" class="btn small primary" data-pick-save="excel"${n ? "" : " disabled"}>${ic("download")} Excel</button><button type="button" class="btn small primary" data-pick-save="pdf"${n ? "" : " disabled"}>${ic("print")} PDF</button>`;
    $$("tr[data-i]", w).forEach((tr) => tr.classList.toggle("g-on", !!$("input.g-ck", tr)?.checked));
  };
  // 3.99.866: a saved list is named by what it lists (PAYMENT RECORD, INVOICE RECORD), not by the page it is on (CUSTOMER)
  const LIST_NAME = { "Receipt No": "Payment Record", "Payment No": "Payment Record", "Invoice No": "Invoice Record", "Order No": "Purchase Order Record", "Report No": "Credit Memo Record", "Return No": "Return Record", "Payslip No": "Payslip Record" };
  const listName = (cols) => LIST_NAME[cols[cols[0]?.label === "Date" ? 1 : 0]?.label] || ($(".band h1")?.textContent || "Records").replace(/\s*›.*/, "").trim();
  // the list as a paper: as many pages as it needs, the columns of the list
  // 3.99.866: A4 upright like the other papers; a list too wide for it is an A4 page on its side, its words a little smaller if needed,
  // so no column is cut at the edge
  function listPaper(title, cols, rows) {
    const table = (part) => `<table class="soa-t lst-t"><thead><tr>${cols.map((c) => `<th${c.num ? ` class="num"` : ""}>${esc(c.label)}</th>`).join("")}</tr></thead><tbody>${part.map((r) => `<tr>${cols.map((c) => { const t = plain(c, r); return `<td${c.num ? ` class="num"` : t.length > 38 ? ` class="long"` : ""}>${esc(t)}</td>`; }).join("")}</tr>`).join("")}</tbody></table>`;
    const probe = document.createElement("div");
    probe.className = "page lst-probe"; probe.innerHTML = table(rows); document.body.append(probe);
    const wide = probe.firstChild.offsetWidth, mm = probe.offsetWidth / 210; probe.remove();
    const landscape = wide > 182 * mm, fit = landscape ? Math.max(0.6, Math.min(1, (268 * mm) / wide)) : 1, per = landscape ? 24 : 38, pages = [];
    for (let i = 0; i < rows.length; i += per) pages.push(`${E.printHead(esc(title.toUpperCase()), `<div class="mono">${rows.length} RECORD${rows.length === 1 ? "" : "S"}</div>`)}
      <div class="lst-fit"${fit < 1 ? ` style="--fit:${fit.toFixed(3)}"` : ""}>${table(rows.slice(i, i + per))}</div>`);
    E.openPreview(`${title} ${E.isoToday()}`, pages, { landscape });
  }
  // 3.99.792: the saved change as it is: field: "before" > "after"; never the value of a password, PIN or secret key
  const SECRET = /pass(word|code)|(^|_)pin($|_)|secret|token|hash|(^|_)key($|_)/i;
  const savedChange = (r) => { const was = r.previous || {}, now = r.changes || {}, t = (v) => (v == null ? "null" : typeof v === "string" ? `"${v}"` : JSON.stringify(v));
    return [...new Set([...Object.keys(was), ...Object.keys(now)])].map((k) => `${k}: ${SECRET.test(k) ? "not printed" : [k in was && t(was[k]), k in now && t(now[k])].filter(Boolean).join(" > ")}`).join(", "); };
  const nameOf = (d) => d.invoice_no || d.receipt_no || d.memo_no || d.order_no || d.voucher_no || d.bill_no || d.po_no || d.payslip_no || d.payment_no || d.serial_no || d.employee_no || d.account_no || d.exp_no || d.sale_date || d.exp_date || d.name || d.title || "";
  document.addEventListener("click", async (e) => {
    const w = e.target.closest?.(".grid-wrap[data-g]"); if (!w || !S.mainDirector) return;
    const on = w.classList.contains("g-sel"), b = e.target.closest("button");
    if (b?.matches("[data-pick]")) {
      w.classList.add("g-sel");
      $$("tbody tr[data-i]", w).forEach((tr) => tr.cells[0]?.insertAdjacentHTML("afterbegin", `<input type="checkbox" class="g-ck" aria-label="Select this record">`));
      return pickBar(w);
    }
    if (!on) return;
    if (b?.matches("[data-pick-off]")) { w.classList.remove("g-sel"); $$("input.g-ck", w).forEach((x) => x.remove()); $$("tr.g-on", w).forEach((x) => x.classList.remove("g-on")); $(".g-pick", w).innerHTML = `<button type="button" class="btn small" data-pick>${ic("check")} Select</button>`; return; }
    if (b?.matches("[data-pick-all]")) { const all = $$("input.g-ck", w), v = all.some((x) => !x.checked); all.forEach((x) => (x.checked = v)); return pickBar(w); }
    if (b?.matches("[data-pick-save]")) {
      const g = E.gridKept.get(Number(w.dataset.g)); if (!g) return toast("Open this page again, then select.", true);
      const rows = picked(w).map((i) => g.rows[i]).filter(Boolean), cols = g.cols.filter((c) => c.label), title = listName(cols), kind = b.dataset.pickSave;
      return ledgerSave(title, kind, rows.length, rows.map((r) => String(r.id || r.serial_no || plain(cols[0], r))), async () => {
        if (kind === "pdf") return listPaper(title, cols, rows);
        const cell = (c, r) => { const t = plain(c, r); return c.num && /^-?[\d,]+(\.\d+)?$/.test(t) ? Number(t.replace(/,/g, "")) : t; };
        const blob = await E.xlsxBlob([{ name: title.slice(0, 31), rows: [cols.map((c) => c.label), ...rows.map((r) => cols.map((c) => cell(c, r)))] }]);
        await E.downloadFile(`${title.replace(/[^A-Za-z0-9]+/g, "-")}-${E.isoToday()}.xlsx`, blob);
        toast(`${rows.length} record${rows.length === 1 ? "" : "s"} saved.`);
      });
    }
    // while selecting, a tap on a row ticks it and does not open it
    const tr = e.target.closest("tbody tr[data-i]"), ck = tr && $("input.g-ck", tr);
    if (!ck) return;
    if (e.target !== ck) { e.preventDefault(); ck.checked = !ck.checked; }
    e.stopPropagation();
    pickBar(w);
  }, true);

  // ======================================================================
  // Corrections (requests and the log) — the Director only
  // ======================================================================
  V.changes = async () => {
    if (!isAdmin()) { location.hash = "dashboard"; return; }
    E.shell("changes", "Corrections", `
      <div class="tabs" id="crF"><button type="button" class="on" data-f="pending">Waiting for Approval</button><button type="button" data-f="log">Change Log</button>${S.mainDirector ? `<button type="button" data-f="kept">Deleted and Downloads</button>` : ""}</div>
      <div id="crRes">${busy()}</div>`);
    const fresh = E.loadGuard();
    const run = async (f) => {
      const ok = fresh(); // 3.35: the tab chosen last wins
      $("#crRes").innerHTML = busy();
      if (f === "kept") {
        const say = "Use your passkey or enter your <b>login password</b> to open it.";
        let r = await sb.rpc("ledger_book");
        if (r.data?.locked && (await E.vaultGate({ always: true, title: "Deleted and Downloads", say }))) r = await sb.rpc("ledger_book");
        if (!ok()) return;
        if (r.error) { $("#crRes").innerHTML = `<div class="empty">${no319(r.error) || esc(r.error.message)}</div>`; return; }
        if (r.data?.locked) { $("#crRes").innerHTML = `<div class="empty">Not opened.</div>`; return; }
        const gone = r.data.deleted, down = r.data.downloads;
        $("#crRes").innerHTML = `<div class="btnrow log-row">${E.logBtn("lkPrint")}</div><h3 class="sec">Deleted records</h3><div id="lkGone">${E.grid({ cols: [{ label: "Deleted", get: (x) => E.dateTime(x.at) }, { label: "Record", get: (x) => [TABLE_NAME[x.tbl] || x.tbl.replace(/_/g, " ").toUpperCase(), nameOf(x.data)].filter(Boolean).join(" · ") },
            { label: "By", get: (x) => x.by_name || "SYSTEM" }], rows: gone, onRow: true, empty: "Nothing was deleted." })}</div>
          <div class="btnrow log-row">${E.logBtn("ldPrint")}</div><h3 class="sec">Downloads</h3>${E.grid({ cols: [{ label: "Date / Time", get: (x) => E.dateTime(x.at) }, { label: "What", get: (x) => x.what }, { label: "File", get: (x) => x.kind.toUpperCase() }, { label: "Records", num: true, get: (x) => String(x.rows) }], rows: down, empty: "No download yet." })}`;
        if ($("#lkPrint")) $("#lkPrint").onclick = () => E.printLog("Deleted Records", "", gone, (x) => ({ at: x.at, by: x.by_name || "SYSTEM", area: `${x.tbl}.deleted`, say: nameOf(x.data), vals: { id: x.data.id } }));
        if ($("#ldPrint")) $("#ldPrint").onclick = () => E.printLog("Downloads", "", down, (x) => ({ at: x.at, area: `ledger_downloads.${x.kind}`, say: x.what, vals: { rows: x.rows } }));
        E.bindGrid($("#lkGone"), gone, (x) => E.modal("Deleted Record", `<table class="grid"><tbody>${Object.entries(x.data).filter(([k, v]) => v !== null && v !== "" && !/(^|_)id$|_by$|path/.test(k)).map(([k, v]) => `<tr><td>${esc(fieldLabel(x.tbl, k))}</td><td>${esc(showVal(v))}</td></tr>`).join("")}</tbody></table>`, "", { wide: true }));
        return E.setRecords(`Deleted: ${gone.length}`);
      }
      if (f === "log") {
        const { data, error } = await sb.from("record_changes").select("*").order("created_at", { ascending: false }).limit(500);
        if (!ok()) return; // another tab or page was opened meanwhile
        if (error) return fail(error, "Could not load the change log");
        const rows = data || [];
        $("#crRes").innerHTML = `<div class="btnrow log-row">${E.logBtn("clPrint")}</div>` + E.grid({ cols: [
          { label: "Date / Time", get: (r) => E.stamp(new Date(r.created_at)) }, { label: "Record", get: (r) => `${TABLE_NAME[r.target_table] || r.target_table}: ${r.target_label || ""}` },
          { label: "Change", get: (r) => r.action === "file removed" ? `File removed: ${r.previous?.file || ""}` : r.action === "edited" ? `Edited: ${fieldNames(r.target_table, r.changes)}`
            : r.action === "correction approved" ? `Correction approved: ${fieldNames(r.target_table, r.changes)}${r.requested_by_name ? ` (asked by ${r.requested_by_name})` : ""}` : changeList(r.target_table, r.changes, r.previous) },
          { label: "By", get: (r) => r.actor_name || "" }, { label: "Correction No", get: (r) => r.request_no || "" }], rows, empty: "No changes yet." });
        if ($("#clPrint")) $("#clPrint").onclick = () => E.printLog("Change Log", "", rows, (r) => ({ at: r.created_at, by: r.actor_name, area: `${r.target_table}.${String(r.action).replace(/ /g, "_")}`, say: r.target_label, vals: { change: savedChange(r), asked_by: r.requested_by_name, request_no: r.request_no } }));
        return E.setRecords(`Changes: ${rows.length}`);
      }
      // a decided correction is removed (2.2): only the ones waiting are here
      const q = sb.from("change_requests").select("*").eq("status", "pending").order("created_at", { ascending: false }).limit(300);
      const { data, error } = await q;
      if (!ok()) return; // another tab or page was opened meanwhile
      if (error) return fail(error, "Could not load corrections");
      const rows = data || [];
      $("#crRes").innerHTML = rows.length ? rows.map((r) => `<article class="cr-card st-${esc(r.status)}">
          <header><b class="mono">${esc(r.request_no)}</b>${pill(r.status)}<span>${esc(TABLE_NAME[r.target_table] || r.target_table)}: ${ROUTE_OF[r.target_table] ? `<a href="#${ROUTE_OF[r.target_table]}/${r.target_id}">${esc(r.target_label || "open record")}</a>` : esc(r.target_label || "")}</span><small>${esc(E.dateTime(r.created_at))} · by ${esc(r.requested_by_name || "")}</small></header>
          ${r.reason ? `<div class="cr-reason"><b>Note:</b> ${esc(r.reason)}</div>` : ""}
          <table class="grid cr-diff"><thead><tr><th>Field</th><th>Original</th><th>Corrected</th></tr></thead><tbody>
            ${Object.keys(r.changes || {}).map((k) => `<tr><td>${esc(fieldLabel(r.target_table, k))}</td><td class="old">${esc(showVal(r.previous?.[k]))}</td><td class="new">${esc(showVal(r.changes[k]))}</td></tr>`).join("")}</tbody></table>
          ${r.status !== "pending" ? `<div class="cr-done">${r.status === "approved" ? "Approved" : "Rejected"} by ${esc(r.reviewed_by_name || "")} · ${esc(E.dateTime(r.reviewed_at))}${r.review_note ? " — " + esc(r.review_note) : ""}</div>`
            : r.target_table === "customers" && !S.mainDirector ? `<div class="cr-done">Waiting for EMON HASAN</div>`
            : `<div class="cr-act"><input type="text" placeholder="Note (optional)" data-note="${r.id}"><button type="button" class="btn ok" data-cr="${r.id}" data-a="approve">${ic("check")} Approve</button><button type="button" class="btn danger" data-cr="${r.id}" data-a="reject">Reject</button></div>`}
        </article>`).join("") : `<div class="empty">${f === "pending" ? "Nothing waiting for approval." : "Nothing here."}</div>`;
      $$("[data-cr]").forEach((b) => (b.onclick = async () => {
        const note = $(`[data-note="${b.dataset.cr}"]`).value.trim() || null;
        b.disabled = true;
        const { error: e2 } = await sb.rpc("review_change_request", { p_id: b.dataset.cr, p_action: b.dataset.a, p_note: note });
        if (e2) { b.disabled = false; return fail(e2, "Could not update the request"); }
        toast(b.dataset.a === "reject" ? "Rejected. The record stays the same." : "Approved. The record is changed."); run(f); E.refreshBadge();
      }));
      E.setRecords(`Requests: ${rows.length}`);
    };
    $$("#crF button").forEach((b) => (b.onclick = () => { $$("#crF button").forEach((x) => x.classList.toggle("on", x === b)); run(b.dataset.f); }));
    run("pending");
  };

  // ======================================================================
  // 2.9 Join Us (public): the open job positions; Apply → create an account (or sign in) → that position's form
  // ======================================================================
  const APPLY_KEY = "eoApplyPos";
  const keepApply = (id) => { try { id ? sessionStorage.setItem(APPLY_KEY, id) : sessionStorage.removeItem(APPLY_KEY); } catch (_) {} };
  V.careers = async () => {
    E.miniShell("Join Us", busy("Loading open positions"), { home: "#dashboard" });
    const { data, error } = await sb.from("job_positions").select("id, title, company_name, monthly_salary, duty_hours, description").eq("is_open", true).order("title");
    const list = error ? [] : data || [];
    $("#main").innerHTML = `
      <section class="verify-hero join-hero">
        <div class="vh-badge">${ic("users")}</div>
        <h2>Work with ${esc(C.company.name)}</h2>
        <p>${list.length ? "Choose a position, create your free account and apply." : "Thank you for your interest in joining our team."}</p>
      </section>
      ${list.length ? `<h3 class="home-h">Open Positions <span class="muted">(${list.length})</span></h3>
        <div class="pos-grid">${list.map((p) => `<article class="pos-card"><h4>${esc(p.title)}</h4><div class="pos-co">${esc(p.company_name || C.company.name)}</div>
          <div class="pos-meta">${num(p.monthly_salary) ? `<span>PHP ${peso(p.monthly_salary)} / month</span>` : ""}${p.duty_hours ? `<span>${esc(p.duty_hours)}</span>` : ""}</div>
          ${p.description ? `<p>${esc(p.description)}</p>` : "<p></p>"}<button type="button" class="btn primary" data-join="${p.id}">Apply Now</button></article>`).join("")}</div>`
      : `<div class="join-empty"><div class="je-ic">${ic("doc")}</div><h3>No open positions right now</h3>
          <p>New jobs are posted here first. Please check again soon.</p>
          <div class="btnrow center"><a class="btn primary" href="#contact">${ic("mail")} Contact Us</a><a class="btn" href="#dashboard">Back to Sign In</a></div></div>`}`;
    $$("[data-join]").forEach((b) => (b.onclick = () => {
      keepApply(b.dataset.join);
      if (!S.session) { toast("Create your free account to apply. Already have one? Sign in."); location.hash = "signup"; return; }
      location.hash = "dashboard";
    }));
  };

  // ======================================================================
  // Job applicant portal (new sign-ups that are not employees yet)
  // ======================================================================
  let applicantTimer = null;
  V.applicant = async () => {
    E.miniShell("Welcome", busy());
    clearInterval(applicantTimer);
    // Once the application is approved the account becomes active: open the full portal.
    applicantTimer = setInterval(async () => {
      if (!$(".mini-content") || !S.session) return clearInterval(applicantTimer);
      const { data } = await sb.from("profiles").select("status").eq("id", meId()).maybeSingle();
      if (data?.status === "active") { clearInterval(applicantTimer); S.profile = null; toast("Your application was approved. Welcome!"); E.route(); }
    }, 60000);
    const apps = await sb.from("job_applications").select("*").eq("profile_id", meId()).order("created_at", { ascending: false });
    if (apps.error) { $("#main").innerHTML = `<div class="empty">Job applications are not available yet. Please try again later.</div>`; return; }
    const last = (apps.data || [])[0];
    if (last && last.status !== "rejected") { keepApply(""); return applicantStatus(last); }
    // 3.24: no job applications on the portal any more: the Director adds the employee (or links this account)
    keepApply("");
    $(".band h1").textContent = "Welcome";
    // 3.25: an employee profile waiting for the Director's approval
    const mine = await sb.from("employees").select("employee_no, approval_status").eq("profile_id", meId()).maybeSingle();
    const waiting = mine.data?.approval_status === "pending";
    $("#main").innerHTML = waiting ? `<section class="welcome-card"><h2>Welcome, ${esc(S.profile.full_name || "")}!</h2>
      <p>Your employee profile <b>${esc(mine.data.employee_no || "")}</b> is <b>waiting for EMON HASAN's approval</b>. This page opens the portal by itself once it is approved.</p>
      <div class="btnrow"><button type="button" class="btn" id="apCheck">Check Again</button></div></section>` : `<section class="welcome-card"><h2>Welcome, ${esc(S.profile.full_name || "")}!</h2>
      <p>Your account <b>${esc(S.session.user.email)}</b> is ready. To work with ${esc(C.company.name)}, apply at the office.
        EMON HASAN adds you as an employee with this email (or links this account to your employee profile). This page opens the portal by itself once that is done.</p>
      <div class="btnrow"><button type="button" class="btn" id="apCheck">Check Again</button></div></section>`;
    $("#apCheck").onclick = () => { S.profile = null; E.route(); };
  };
  // The photo is added once, right after submitting (or later from the status page if that upload failed).
  async function addApplicationPhoto(app, file) {
    const f = await E.slimFile(file, "avatar");
    const path = `job_application/${app.id}/Photo_${Date.now()}.${E.extOf(f)}`;
    const up = await sb.storage.from("records").upload(path, f, { contentType: f.type });
    if (up.error) return false;
    const { error } = await sb.rpc("set_application_photo", { p_id: app.id, p_path: path });
    if (error) return false;
    app.photo_path = path;
    return true;
  }
  async function applicantStatus(a) {
    $(".band h1").textContent = "My Job Application";
    const att = await E.attachmentsOf("job_application", a.id);
    $("#main").innerHTML = `
      <section class="app-status st-${esc(a.status)}">
        <div class="as-ic">${a.status === "approved" ? ic("check") : ic("doc")}</div>
        <div><h2>${a.status === "approved" ? "Welcome to the Team!" : "Under Review"}</h2>
          <p>${a.status === "approved" ? `Approval No <b>${esc(a.approval_no || "")}</b>. Sign out and sign in again to open the portal.`
            : "Next: download the form, sign it and bring it to the office. The portal opens here after approval."}</p></div></section>
      <div class="ch-ids big-ids">${E.idBox("Application No", a.application_no)}${E.idBox("Position", a.position_title)}${E.idBox("Company", a.company_name)}${E.idBox("Submitted", mdy(a.created_at))}${E.idBox("Status", a.status.toUpperCase())}</div>
      <div class="docgrid">${E.docCard({ key: "myja", title: `Job Application Form ${a.application_no}`, sub: "Download, print and sign", ownerType: "job_application", ownerId: a.id, att, print: () => E.printJobApp(a), canUpload: false, printLabel: "Download / Print Form",
        approved: a.status === "approved" && a.approved_by_name ? { name: a.approved_by_name, at: a.approved_at } : null })}</div>
      <h3>My Requirements</h3>${E.filesHtml(att.filter((x) => x.kind !== "signed_form"), "No requirements uploaded yet.")}
      ${a.status === "submitted" ? `<div class="fields wide" style="margin:8px 0">${E.fileField("asReq", "Add Requirements", 'multiple accept="image/*,application/pdf" data-save-now')}${a.photo_path ? "" : E.fileField("asPhoto", "Add Your Photo", 'accept="image/*"')}</div>
        <div class="btnrow"><button type="button" class="btn" id="asCheck">Check Status</button></div>` : ""}`;
    E.bindFiles($("#main"));
    E.bindDocCards($("#main"), () => applicantStatus(a));
    if ($("#asPhoto")) $("#asPhoto").onchange = async (e) => { const f = e.target.files[0]; if (!f) return; const ok = await addApplicationPhoto(a, f); toast(ok ? "Photo added." : "The photo could not be added.", !ok); applicantStatus(a); };
    if ($("#asCheck")) $("#asCheck").onclick = async () => { S.profile = null; E.route(); };
    if ($("#asReq")) $("#asReq").onchange = async (e) => { const here = E.stillHere(), f = await E.uploadRecords("job_application", a.id, "requirement", Array.from(e.target.files)); toast(f ? `${E.many(f, "file")} failed to upload.` : "Uploaded.", f > 0); if (here()) applicantStatus(a); };
  }


  // ======================================================================
  // Verification — anyone can check a record by number, QR code or barcode
  // ======================================================================
  const OPEN = {
    "Customer Account": ["customers", "account_no", "customer"], Invoice: ["customer_invoices", "invoice_no", "invoice"], "Payment Receipt": ["payments_received", "receipt_no", "payment"],
    "Credit Memo": ["credit_memos", "memo_no", "creditmemo"], "Statement of Account": ["statements", "statement_no", "customer", "customer_id"],
    "Payment Voucher": ["pay_vouchers", "voucher_no", "voucher"], Payslip: ["payslips", "payslip_no", "payslip"], "Job Application": ["job_applications", "application_no", "jobapp"],
    Employee: ["employees", "employee_no", "employee"], Project: ["projects", "project_no", "project"], "Project Payment": ["project_payments", "payment_no", "project", "project_id"],
    "E-Bill": ["stock_bills", "bill_no", "stockbill"], "E-Bill Statistics": ["stock_bills", "bill_no", "stockbill"], "Stock-Bill Statistics": ["stock_bills", "bill_no", "stockbill"]
  };
  // 3.99.790: the original paper of each record, as its page prints it (E.paper); the others have no paper of their own
  const PAPER_OF = { "Customer Account": "app", Invoice: "inv", "Payment Receipt": "ack", "Credit Memo": "memo", "Payment Voucher": "pv", Payslip: "slip",
    "Job Application": "ja", Employee: "emp", Project: "prj", "E-Bill": "sb", "Coverage Certificate": "coverage", "Collection Voucher": "collection", "Salary Payment Receipt": "rc" };
  // 3.99.845: the receipt of one salary payment (SP-…), for those who may see the payment; nobody else is told that it exists
  async function salaryReceipt(no) {
    const { data: x } = await sb.from("salary_payments").select("*, payslips(payslip_no), employees(first_name, middle_name, last_name, employee_no)").eq("payment_no", no).maybeSingle().then((r) => r, () => ({}));
    return x && { found: true, type: "Salary Payment Receipt", number: x.payment_no, status: "paid", fields: [["Receipt No", x.payment_no], ["Payslip No", x.payslips?.payslip_no],
      ["Employee", E.fullName(x.employees || {})], ["EOID", x.employees?.employee_no], ["Pay Date", mdy(x.pay_date)], ["Method", x.method], ["Amount (PHP)", peso(x.amount)], ["Paid By", x.created_by_name]].filter(([, v]) => v) };
  }
  Object.assign(OPEN, { "Coverage Certificate": ["order_insurance", "ins_no", "insurance"], "Collection Voucher": ["collection_vouchers", "cv_no", "collection"],
    "Salary Payment Receipt": ["salary_payments", "payment_no", "payslip", "payslip_id"] });
  // the papers with one total amount: their first numbers and their document codes (payslips are never checked)
  const AMOUNT_NO = /^(?:(?:INV|ACK|PAY|CLN|EOC|CV|RPT|SOA|ORD|PO|PVC)-|(?:BD|MN)\d{8})/;
  V.verify = async (code) => {
    const inside = !!(S.session && S.profile?.status === "active");
    const body = `
      <section class="verify-hero">
        <div class="vh-badge">${ic("shield")}</div>
        <h2>Verify a Record</h2>
        <p>Type · Scan · Verify</p>
        <form id="vfForm" class="vf-form" autocomplete="off">
          <input type="text" id="vfCode" aria-label="Record number" placeholder="e.g. INV-202610-0001 · A-2026-1004-001 · BD20261004001 · EO-2026-10-0001" value="${esc(code || "")}" autocapitalize="characters" spellcheck="false">
          <button type="submit" class="btn primary">${ic("check")} Verify</button>
        </form>
        <div class="btnrow center"><button type="button" class="btn" id="vfScan">${ic("camera")} Scan with Camera</button><label class="btn" for="vfImg">${ic("image")} Upload Photo of Code</label><input type="file" id="vfImg" accept="image/*" hidden></div>
        ${inside ? "" : `<p class="vf-site">${ic("lock")} The only official page is <b>${esc((C.company.website || "").replace(/^https?:\/\//, ""))}/verify</b></p>`}
      </section>
      <div id="vfResult"></div><div id="vfMore"></div>`;
    if (inside) E.shell("verify", "Verification", body); else E.miniShell("Verification", body, { home: "#verify" });
    const run = async (raw) => {
      if ($("#vfMore")) $("#vfMore").innerHTML = "";
      await check(raw);
      more();
    };
    // 3.99.716: under a result: the AMOUNT CHECK (a changed amount on a paper is found without showing the real one) and
    // a button for the next paper
    const more = () => {
      const box = $("#vfMore"), out = $("#vfResult"); if (!box || !out || !$(".verify-hero")?.hidden) return;
      const no = $("#vfCode").value.trim().toUpperCase();
      const withAmount = !inside && !out.querySelector(".vf-bad") && AMOUNT_NO.test(no);
      box.innerHTML = `${withAmount ? `<form class="vf-amt" id="vfAmt" autocomplete="off"><label for="vfAmtIn">${ic("shield")} Is the amount on your paper correct?</label>
          <div><input type="text" inputmode="decimal" id="vfAmtIn" maxlength="18" placeholder="Total written on the paper"><button type="submit" class="btn primary">Check</button></div>
          <p id="vfAmtOut" role="status">Type the total amount of ${esc(no)} exactly as printed.</p></form>` : ""}
        <div class="btnrow center"><button type="button" class="btn" id="vfNext">${ic("search")} Check Another Paper</button></div>`;
      $("#vfNext").onclick = () => { history.replaceState(null, "", "#verify"); V.verify(""); window.scrollTo(0, 0); };
      if ($("#vfAmt")) $("#vfAmt").onsubmit = async (e) => {
        e.preventDefault();
        const say = (cls, html) => { const o = $("#vfAmtOut"); if (o) { o.className = cls; o.innerHTML = html; } };
        const typed = $("#vfAmtIn").value.replace(/[^0-9.]/g, "");
        if (!/^\d+(\.\d{1,2})?$/.test(typed)) return say("bad", "Type the amount in numbers, for example 12,500.00");
        const btn = $("button", e.target); btn.disabled = true;
        const { data, error } = await sb.rpc("verify_amount", { p_no: no, p_amount: Number(typed) }).then((r) => r, (x) => ({ error: x }));
        btn.disabled = false;
        if (error) return say("bad", esc(/Too many/.test(error.message || "") ? error.message : "The amount cannot be checked right now. Please try again later."));
        if (!data?.found) return say("", "This record has no amount to check.");
        say(data.match ? "ok" : "bad", data.match ? `${ic("check")} CORRECT: ${esc(peso(typed))} is the amount on record.`
          : `${ic("x")} NOT THE SAME: ${esc(peso(typed))} is not the amount on record. The paper may have been changed. Do not accept it, and <a href="#contact">contact us</a>.`);
      };
    };
    // 3.99.814: a paper without a record page (SQL 332). Nothing about seals (asked by EMON HASAN), only what it belongs to: an ID
    // card shows the employee, a box what is in it; an invoice, a receipt and a certificate open as their record
    const showPaper = async (d) => {
      if (["invoice", "receipt", "coverage"].includes(d.kind)) { check._paper = true; try { await check(d.ref); } finally { check._paper = false; } return; }
      const html = d.kind === "idcard" ? await cardHolder(d) : `<div class="vf-ok"><div class="vf-seal">${ic("check")}</div><div class="vf-title">RECORD FOUND</div><div class="vf-sub">VERIFIED BY ${esc(C.company.name)}</div>
        ${fieldsTable([[{ box: "Box Serial No", qc: "QC Test" }[d.kind] || "Record", d.ref], ["Product", d.product], ["Brand", d.brand], ["Batch No", d.batch], ["Pcs", d.pcs]])}</div>`;
      const out = $("#vfResult"); if (!out) return;
      $(".verify-hero").hidden = true; window.scrollTo(0, 0); out.innerHTML = html;
    };
    const check = async (raw) => {
      let t = String(raw || "").trim();
      if (!t) return toast("Type a record number or scan its code.", true);
      const dv = E.deliveryHashOf?.(t); // 3.39: an order paper: its Complete Delivery page
      if (dv) { location.hash = dv; return; }
      // 3.99.227: a TRX ID (printed at the bottom of every paper): the record it belongs to, checked like its number
      const trx = (t.replace(/^TRX\s*(ID)?\s*/i, "").match(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i) || [])[0];
      if (trx) {
        $("#vfResult").innerHTML = `<div class="vf-wait">${busy("Checking the TRX ID")}</div>`;
        const { data: no, error: te } = await sb.rpc("verify_trx", { p_id: trx.toLowerCase() }).then((r) => r, (e) => ({ error: e }));
        if (!te && !no) {
          const { data: issued } = await sb.rpc("document_trx_date", { p_id: trx.toLowerCase() });
          if (issued && $("#vfResult")) {
            $("#vfResult").innerHTML = `<div class="vf-title">Document print recorded</div><div class="vf-sub">${esc(E.dateTime(issued))} · TRX ID ${esc(trx.toUpperCase())}</div>`;
            return;
          }
        }
        if (te || !no) {
          const out = $("#vfResult"); if (!out) return;
          out.innerHTML = `<div class="vf-bad"><div class="vf-seal">${te ? "!" : "✖"}</div><div class="vf-title">${te ? "CANNOT CHECK RIGHT NOW" : "NO RECORD FOUND"}</div><div class="vf-sub">${te ? "Please try again in a moment." : `TRX ID ${esc(trx.toUpperCase())} is not a record of ${esc(E.APP)}.`}</div></div>`;
          return;
        }
        t = String(no); E.vfTrx = trx.toUpperCase();
      } else E.vfTrx = "";
      // 3.99.758: the short TRX ID printed on the papers now (SQL 317); when it is not one, the words are searched as usual
      const short = trx ? "" : E.trxTyped(t);
      if (short) {
        $("#vfResult").innerHTML = `<div class="vf-wait">${busy("Checking the TRX ID")}</div>`;
        const { data: hit, error: te } = await sb.rpc("trx_find", { p_code: short }).then((r) => r, () => ({ data: null }));
        if (/too many/i.test(te?.message || "")) { // the paper may be right: it is not said to be wrong
          if ($("#vfResult")) $("#vfResult").innerHTML = `<div class="vf-bad"><div class="vf-seal">!</div><div class="vf-title">CANNOT CHECK RIGHT NOW</div><div class="vf-sub">${esc(te.message)}</div></div>`;
          return;
        }
        if (hit?.found && !hit.no) {
          if ($("#vfResult")) $("#vfResult").innerHTML = `<div class="vf-ok"><div class="vf-seal">${ic("check")}</div><div class="vf-title">GENUINE TRX ID</div><div class="vf-sub">${esc(short)}${hit.issued ? ` · Printed ${esc(E.dateTime(hit.issued))}` : ""}</div></div>`;
          return;
        }
        if (hit?.paper) return showPaper(hit.paper); // SQL 332: an ID card, a box, a QC test
        if (hit?.found) { t = String(hit.no); E.vfTrx = short; }
      }
      t = E.recNo(t); // 3.99.809: typed with or without its dashes
      // 3.21: an employee ID card is checked by its full code; only the card no shows (the code never goes into the address)
      if (/^EMONID\|/i.test(t) && E.cardCheck) {
        $("#vfCode").value = (t.split("|")[1] || "").toUpperCase();
        if (/^verify\/./.test(decodeURIComponent(location.hash.slice(1)))) history.replaceState(null, "", "#verify");
        $("#vfResult").innerHTML = `<div class="vf-wait">${busy("Checking the ID card")}</div>`;
        const r = await E.cardCheck(t);
        if ($("#vfResult")) $("#vfResult").innerHTML = r.html;
        return;
      }
      // the barcode of a salary receipt names its payslip and the payment
      const pay = inside && /^(?:EMONPS\|[^|]+\|)?(SP-\d{6}-\d+)$/i.exec(t), receipt = pay && await salaryReceipt(pay[1].toUpperCase());
      t = receipt ? receipt.number : t.replace(/^(EMONPS\|[^|]+)\|.*$/i, "$1");
      // 3.99.523: a signed agreement (its QR or its LT- acceptance no): accepted or not, few details (SQL 210)
      if (/^EMONLT\|/i.test(t)) t = (t.split("|")[1] || "").toUpperCase();
      if (E.legalVerify && /^LT-\d{11,}-[0-9A-F]{4}$/i.test(t)) {
        $("#vfCode").value = t.toUpperCase();
        if (decodeURIComponent(location.hash.slice(1)) !== "verify/" + t.toUpperCase()) history.replaceState(null, "", "#verify/" + encodeURIComponent(t.toUpperCase()));
        $("#vfResult").innerHTML = `<div class="vf-wait">${busy("Checking the agreement")}</div>`;
        const lt = await E.legalVerify(t);
        if (lt) { if ($("#vfResult")) { $(".verify-hero").hidden = true; window.scrollTo(0, 0); $("#vfResult").innerHTML = lt; } return; }
      }
      // 3.99.789: the running number of a signed agreement (SQL 328)
      if (E.legalVerify && /^20\d{7}$/.test(t)) {
        const lt = await E.legalVerify(t);
        if (lt) { if ($("#vfResult")) $("#vfResult").innerHTML = lt; return; }
      }
      // 3.95: a collection voucher (its barcode, its QR code or its number): a few details and PAID / UNPAID; the key in
      // its QR code never goes into the address
      if (/^EMONCV\|/i.test(t)) t = (t.split("|")[1] || "").toUpperCase();
      if (E.cvVerify && /^CV-\d{6}-\d+$/i.test(t)) {
        $("#vfCode").value = t.toUpperCase();
        if (decodeURIComponent(location.hash.slice(1)) !== "verify/" + t.toUpperCase()) history.replaceState(null, "", "#verify/" + encodeURIComponent(t.toUpperCase()));
        $("#vfResult").innerHTML = `<div class="vf-wait">${busy("Checking the voucher")}</div>`;
        const cv = await E.cvVerify(t);
        if (cv) { if ($("#vfResult")) { $(".verify-hero").hidden = true; window.scrollTo(0, 0); $("#vfResult").innerHTML = cv; certButton(); } return; }
      }
      $("#vfCode").value = t.replace(/^.*#verify\//i, "");
      // 3.99.93: the 16 digits of a security sticker: what it belongs to
      const sealNo = $("#vfCode").value.replace(/[\s-]/g, "");
      if (/^\d{16}$/.test(sealNo)) {
        $("#vfResult").innerHTML = `<div class="vf-wait">${busy("Searching the records")}</div>`;
        const { data: sv, error: se } = await sb.rpc("seal_verify", { p_code: sealNo }).then((r) => r, (e) => ({ error: e }));
        const out = $("#vfResult"); if (!out) return;
        if (se || !sv?.found) {
          out.innerHTML = `<div class="vf-bad"><div class="vf-seal">✖</div><div class="vf-title">${se ? "CANNOT CHECK RIGHT NOW" : "NO RECORD FOUND"}</div>
            <div class="vf-sub">${se ? "Please try again in a moment." : sv?.reason === "check" ? "One of the digits is wrong. Check the 16 digits and try again." : `This number is not in the records of ${esc(E.APP)}. The paper may be a copy: contact us.`}</div></div>`;
          return;
        }
        await showPaper(sv);
        return;
      }
      $("#vfResult").innerHTML = `<div class="vf-wait">${busy("Searching the records")}</div>`;
      // 3.72: an insurance certificate (INS-…) or an order with coverage (OR-…)
      const insHtml = await E.insVerify?.($("#vfCode").value);
      if (insHtml) { if ($("#vfResult")) { $(".verify-hero").hidden = true; $("#vfResult").innerHTML = insHtml; certButton(); } return; }
      let shown = $("#vfCode").value;
      if (decodeURIComponent(location.hash.slice(1)) !== "verify/" + shown) history.replaceState(null, "", "#verify/" + encodeURIComponent(shown));
      // 3.99.403: a new document code (INV / ACK / COV / CLN / RPT-2026-0001) is checked by its record's number
      if (/^(INV|ACK|COV|CLN|RPT|CSH|ORD|BUY|PVC|PSL|QCT|SOA|PRJ)[-\s]?\d{4}[-\s]?\d{4,}$/i.test(t)) { const { data: old } = await Promise.resolve(sb.rpc("doc_code_old", { p_code: t })).then((r) => r, () => ({ data: null })); if (old) t = old; }
      let [{ data, error }] = await Promise.all([receipt ? { data: receipt } : (/^(DSR-[A-Z0-9]+|SHOP-?\d+)-\d{8}$/i.test(t) ? sb.rpc("verify_dsr", { p_code: t }) : sb.rpc("verify_record", { p_code: t })), new Promise((r) => setTimeout(r, 450))]);
      // 3.99.809: not found as typed: the other ways the same number is saved, and the employee of an EOID (staff only)
      if (!error && !data?.found) for (const no of [...E.noForms(t), ...(inside ? await E.eoidEmployees(t) : []).filter((x) => E.bareNo(E.eoidNo(x)) === E.bareNo(t))]) {
        const r = await sb.rpc("verify_record", { p_code: no }).then((x) => x, () => ({}));
        if (r.error) break;
        if (r.data?.found) { data = r.data; if (!/^EOID/.test(E.bareNo(t))) { shown = no; if ($("#vfCode")) $("#vfCode").value = no; } break; }
      }
      const out = $("#vfResult"); if (!out) return;
      if (error) { out.innerHTML = `<div class="vf-bad"><div class="vf-seal">!</div><div class="vf-title">CANNOT CHECK RIGHT NOW</div><div class="vf-sub">${esc(E.whyText(error))}</div></div>`; return; }
      if (!data?.found) {
        // an EOID, a QC no, or the number of a sticker printed before (SQL 332)
        const paper = check._paper ? null : await sb.rpc("paper_check", { p_no: shown }).then((r) => r.data, () => null);
        if (paper?.found) return showPaper(paper);
        out.innerHTML = `<div class="vf-bad"><div class="vf-seal">✖</div><div class="vf-title">NO RECORD FOUND</div>
          <div class="vf-sub">“${esc(shown)}” is not a record of ${esc(E.APP)}. Check the number and try again.</div></div>`;
        return;
      }
      const checked = new Date();
      if (E.vfTrx) setTimeout(() => { const o2 = $("#vfResult"); if (o2 && !o2.querySelector(".vf-trx")) o2.insertAdjacentHTML("afterbegin", `<div class="vf-trx">${ic("check")} TRX ID <b class="mono">${esc(E.vfTrx)}</b> · ${esc(shown)}</div>`); }, 0);
      // A found record shows on its own (no search box above it). Verification in the menu, or the
      // portal name on the public page, opens the search again.
      $(".verify-hero").hidden = true;
      window.scrollTo(0, 0);
      // Anyone can verify and view; only employees signed in to the portal get the VALIDATION.
      out.innerHTML = `<div class="vf-ok">
        <div class="vf-seal">${ic("check")}</div>
        <div class="vf-title">RECORD FOUND</div>
        <div class="vf-sub">VERIFIED BY ${esc(C.company.name)}</div>
        <div class="vf-type">${esc(data.type)} · <b class="mono">${esc(data.number)}</b> ${data.status ? pill(data.status) : ""}</div>
        <table class="vf-fields"><tbody>${(data.fields || []).map(([k, v]) => `<tr class="${/^Net (Profit|Loss)/.test(k) ? "vf-hl" : ""}"><th>${esc(k)}</th><td>${esc(E.fixDates(v))}</td></tr>`).join("")}</tbody></table>
        ${data.limited ? `<div class="vf-limited">${ic("shield")} Details: staff only</div>` : ""}
        <div class="vf-when">Checked ${esc(E.dateTime(checked.toISOString()))}</div>
        ${inside ? `<div class="btnrow center"><button type="button" class="btn primary" id="vfPrint">${ic("print")} Validation</button>${S.mainDirector && (PAPER_OF[data.type] || data.type === "Daily Sales Report") ? `<button type="button" class="btn" id="vfCopy">${ic("shield")} Certified True Copy</button>` : ""}${OPEN[data.type] ? `<button type="button" class="btn" id="vfOpen">${ic("eye")} Open Record</button>` : ""}</div>` : ""}</div>`;
      if ($("#vfPrint")) $("#vfPrint").onclick = async (e) => { const b = e.currentTarget; b.disabled = true; try { await validationPaper(data, checked); } finally { b.disabled = false; } };
      if ($("#vfCopy")) $("#vfCopy").onclick = (e) => certifiedCopy(data.type, data.number, e.currentTarget);
      if ($("#vfOpen")) $("#vfOpen").onclick = async () => {
        const [table, col, route, via] = OPEN[data.type];
        const { data: row } = await sb.from(table).select(via ? `id, ${via}` : "id").eq(col, data.number).maybeSingle();
        if (!row) return toast("You do not have access to open this record.", true);
        location.hash = `${route}/${via ? row[via] : row.id}`;
      };
    };
    $("#vfForm").onsubmit = (e) => { e.preventDefault(); run($("#vfCode").value); };
    $("#vfScan").onclick = () => E.scanDialog((t) => run(t), { title: "Scan to Verify" });
    $("#vfImg").onchange = async (e) => {
      const f = e.target.files[0]; if (!f) return;
      $("#vfResult").innerHTML = `<div class="vf-wait">${busy("Reading the code")}</div>`;
      try { run(await E.decodeImageFile(f)); } catch (err) { $("#vfResult").innerHTML = `<div class="vf-bad"><div class="vf-seal">✖</div><div class="vf-title">CODE NOT READ</div><div class="vf-sub">${esc(err.message)}</div></div>`; }
      e.target.value = "";
    };
    if (code) run(code); else $("#vfCode").focus();
  };
  // 3.99.814: an employee ID card, open to anyone (SQL 332): photo, full name, position, assigned address (the store or the
  // office, never the home address) and start of work. A card that is not valid shows no person.
  const fieldsTable = (rows) => `<table class="vf-fields"><tbody>${rows.filter(([, v]) => v != null && v !== "").map(([k, v]) => `<tr><th>${esc(k)}</th><td>${esc(v)}</td></tr>`).join("")}</tbody></table>`;
  // the photo is asked for as a visitor, so everyone sees the same page (a login may not open employee files)
  async function visitorPhoto(path) {
    try {
      const r = await fetch(`${C.supabaseUrl}/storage/v1/object/sign/records/${path.split("/").map(encodeURIComponent).join("/")}`, { method: "POST",
        headers: { apikey: C.supabaseKey, authorization: `Bearer ${C.supabaseKey}`, "content-type": "application/json" }, body: JSON.stringify({ expiresIn: 600 }) });
      const u = r.ok ? (await r.json()).signedURL : "";
      return u ? `${C.supabaseUrl}/storage/v1${u}` : "";
    } catch (_) { return ""; }
  }
  async function cardHolder({ ref, person: p }) {
    const eoid = ["EOID", ref];
    if (p && p.state !== "VALID") return `<div class="vf-bad"><div class="vf-seal">✖</div><div class="vf-title">ID CARD ${esc(p.state)}</div>
      <div class="vf-sub">Do not accept this card, and contact us.</div>${fieldsTable([eoid])}</div>`;
    const photo = p?.photo ? await visitorPhoto(p.photo) : "";
    const place = p && [...new Set([E.officeText(p.work_place), p.work_address || (!p.work_place || /OFFICE/i.test(p.work_place) ? [].concat(C.company.address).join(", ") : "")].filter(Boolean))].join(", ").toUpperCase();
    return `<div class="vf-ok"><div class="vf-seal">${ic("check")}</div><div class="vf-title">EMPLOYEE</div><div class="vf-sub">VERIFIED BY ${esc(C.company.name)}</div>
      ${photo ? `<div class="vf-photo"><img src="${esc(photo)}" alt="Photo of the employee"></div>` : ""}
      ${fieldsTable(p ? [["Name", p.name], ["Position", String(p.position || "").toUpperCase()], eoid, ["Assigned Address", place === "NO WORK PLACE" ? "" : place], ["Start of Work", p.start_work && mdy(p.start_work)]] : [eoid])}</div>`;
  }
  // 3.99.786: the two papers of the check:
  // VALIDATION (every employee): A5 across, 3.99.788: nothing on it but the data in typewriter letters (asked by EMON HASAN).
  // Its TRX ID is a new one for each print: it says when it was made.
  async function validationPaper(d, when) {
    const at = when.toISOString();
    const [trx] = await Promise.all([sb.rpc("doc_trx").then((r) => r.data?.new || "", () => ""), ...[400, 700].map((w) => document.fonts?.load(`${w} 10pt "Courier Prime"`).catch(() => {}))]);
    // Stored codes in plain words (cash → Cash); empty values and the amount due are left out.
    const plain = (v) => /^[a-z][a-z ]*$/.test(String(v)) ? String(v).replace(/\b[a-z]/g, (x) => x.toUpperCase()) : String(v);
    const fields = (d.fields || []).filter(([k, v]) => v != null && !["", "—", "-"].includes(String(v).trim()) && !/^amount due/i.test(k));
    const idField = fields.find(([, v]) => String(v) === String(d.number));
    const rest = fields.filter((f) => f !== idField);
    const rows = [["Record", d.type], [d.type === "Customer Account" ? "Customer ID" : idField ? idField[0] : "Record No", d.number],
      ...rest.map(([k, v]) => [k, E.fixDates(plain(v))]), ...(d.status && !rest.some(([k]) => /status/i.test(k)) ? [["Status", String(d.status).toUpperCase()]] : []),
      ["Validation No", "V" + at.replace(/\D/g, "").slice(2, 14)], ["Checked", E.dateTime(at)], ...(trx ? [["TRX ID", trx]] : [])];
    if (!trx) toast("The TRX ID cannot be made. Check the internet.", true);
    const page = `<dl class="vd" style="--rows:${Math.ceil(rows.length / 2)}">${rows.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd${k === "Public ID" ? ' class="key"' : ""}>${esc(v)}</dd></div>`).join("")}</dl>`;
    E.openPreview(`Validation ${d.number}`, [page], { size: "a5l", onePage: true, bare: true });
  }
  // CERTIFIED TRUE COPY (EMON HASAN only): 3.99.790: the original paper itself, opened by its own page, with red words and the
  // day it was certified (not for the Statement of Account). Its signature line is empty: he signs it by hand after printing.
  async function certPrint(print) {
    if (!S.mainDirector || !print) return;
    await Promise.all([E.loadSigners?.([meId()])?.catch?.(() => {}), E.loadSignatures?.()?.catch?.(() => {})]);
    const me = E.stampOf?.(meId(), S.profile?.full_name || "");
    S.certNext = { date: mdy(E.isoToday()), name: String(me?.name || "").toUpperCase(), stamp: E.stampHtml?.(me) || "", app: E.APP };
    try { await print(); } finally { setTimeout(() => { S.certNext = ""; }, 15000); }
  }
  async function certifiedCopy(type, no, btn) {
    if (!S.mainDirector) return;
    btn.disabled = true;
    try {
      let key = PAPER_OF[type], hash = "";
      const day = type === "Daily Sales Report" && String(no).match(/^(?:DSR-)?(.+)-(\d{4})(\d\d)(\d\d)$/i);
      if (day) {
        const code = (x) => String(x || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
        const shop = ((await sb.from("outlets").select("id, code")).data || []).find((o) => code(o.code) === code(day[1]));
        key = `dsr:${day[2]}-${day[3]}-${day[4]}`; if (shop) hash = `outlet/${shop.id}/${day[2]}-${day[3]}`;
      } else {
        const [table, col, route, via] = OPEN[type], { data: row } = await sb.from(table).select(via ? `id, ${via}` : "id").eq(col, no).maybeSingle();
        if (row) hash = `${route}/${via ? row[via] : row.id}`;
        if (row && key === "rc") key = `rc:${row.id}`; // a payslip can have more than one receipt
      }
      if (!hash) return toast("The record could not be opened.", true);
      E.forgetPaper(key);
      location.hash = hash;
      for (let t = 0; t < 200 && !E.paper(key); t++) {
        await new Promise((r) => setTimeout(r, 100));
        if (location.hash.slice(1) !== hash) return; // another page was opened meanwhile
      }
      if (!E.paper(key)) return toast("This record has no paper to print.", true);
      await certPrint(E.paper(key));
    } finally { btn.disabled = false; }
  }
  // the button under a found coverage certificate or collection voucher
  function certButton() {
    const box = $("#vfResult [data-cert]"); if (!box || !S.mainDirector) return;
    box.insertAdjacentHTML("beforeend", `<div class="btnrow center"><button type="button" class="btn" id="vfCopy">${ic("shield")} Certified True Copy</button></div>`);
    $("#vfCopy").onclick = (e) => certifiedCopy(box.dataset.cert, box.dataset.no, e.currentTarget);
  }

  // ======================================================================
  // Contact Us (no sign-in needed) and the Director's Contact Messages (2.2)
  // ======================================================================
  const REPLY_VIA = { email: "Email", call: "Phone Call", sms: "SMS / Text", whatsapp: "WhatsApp", viber: "Viber", facebook: "Facebook Messenger" };
  const REPLY_TO = { email: "Your Email Address", call: "Your Mobile Number", sms: "Your Mobile Number", whatsapp: "Your WhatsApp Number",
    viber: "Your Viber Number", facebook: "Your Facebook Name or Profile Link" };
  V.contact = async () => {
    const inside = !!(S.session && S.profile?.status === "active");
    const body = `
      <section class="verify-hero contact-hero">
        <div class="vh-badge">${ic("mail")}</div>
        <h2>Contact Us</h2>

        <form id="ctForm" class="ct-form" novalidate>
          <label class="fl" for="ctName">Your Name *</label><input type="text" id="ctName" maxlength="120" autocomplete="name" required>
          <span class="fl">How Should We Reply? *</span>
          <div class="checks ct-via">${Object.entries(REPLY_VIA).map(([k, l], i) => `<label><input type="radio" name="ctVia" value="${k}" ${i ? "" : "checked"}> ${esc(l)}</label>`).join("")}</div>
          <label class="fl" for="ctTo" id="ctToL">${REPLY_TO.email} *</label><input type="text" id="ctTo" maxlength="200" autocomplete="email" required>
          <label class="fl" for="ctMsg">Message *</label><textarea id="ctMsg" rows="5" maxlength="2000" required></textarea>
          <small class="ct-count" id="ctCount">0 / 2,000</small>
          <input type="text" id="ctWeb" class="ct-hp" tabindex="-1" autocomplete="off" aria-hidden="true">
          <button type="submit" class="btn primary big">${ic("send")} Send Message</button>
        </form>
        <div id="ctDone" hidden></div>
      </section>`;
    if (inside) E.shell("contact", "Contact Us", body); else E.miniShell("Contact Us", body, { home: "#dashboard" });
    const via = () => $("input[name=ctVia]:checked").value;
    const relabel = () => {
      const v = via();
      $("#ctToL").textContent = REPLY_TO[v] + " *";
      $("#ctTo").type = v === "email" ? "email" : v === "facebook" ? "text" : "tel";
      $("#ctTo").autocomplete = v === "email" ? "email" : v === "facebook" ? "off" : "tel";
    };
    $$("input[name=ctVia]").forEach((r) => (r.onchange = relabel));
    $("#ctMsg").oninput = () => ($("#ctCount").textContent = `${$("#ctMsg").value.length.toLocaleString("en-US")} / 2,000`);
    $("#ctName").focus();
    $("#ctForm").onsubmit = async (e) => {
      e.preventDefault();
      const name = $("#ctName").value.trim(), to = $("#ctTo").value.trim(), msg = $("#ctMsg").value.trim(), v = via();
      if (name.length < 2) return toast("Please enter your name.", true);
      if (v === "email" && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(to)) return toast("Please enter your email address.", true);
      if (["call", "sms", "whatsapp", "viber"].includes(v) && !/^[0-9]{7,15}$/.test(to.replace(/[^0-9]/g, ""))) return toast("Please enter your mobile number.", true);
      if (to.length < 3) return toast(`Enter ${REPLY_TO[v].toLowerCase()}.`, true);
      if (msg.length < 2) return toast("Please enter your message.", true);
      E.setBusy(e.target, true, "Sending");
      if ($("#ctWeb").value) { await new Promise((r) => setTimeout(r, 800)); E.setBusy(e.target, false); return; } // a robot filled the hidden box
      const { data: ref, error } = await sb.rpc("submit_contact_message", { p_name: name, p_reply_via: v, p_reply_to: to, p_message: msg });
      E.setBusy(e.target, false);
      if (error) return fail(error, "Could not send the message");
      $("#ctForm").hidden = true;
      const done = $("#ctDone");
      done.hidden = false;
      done.innerHTML = `<div class="ct-ok"><div class="vf-seal">✔</div><div class="vf-title">MESSAGE SENT</div>
        <div class="ct-ref-l">Your Reference No</div><div class="ct-ref mono" id="ctRef">${esc(ref)}</div>
        <p>Thank you, ${esc(name)}. Keep this number. We will reply by <b>${esc(REPLY_VIA[v])}</b> to <b>${esc(to)}</b>.</p>
        <div class="btnrow center"><button type="button" class="btn" id="ctCopy">${ic("copy")} Copy Reference No</button><button type="button" class="btn" id="ctAgain">${ic("mail")} Send Another Message</button>${inside ? "" : `<a class="btn primary" href="#dashboard">${ic("user")} Sign In</a>`}</div></div>`;
      $("#ctCopy").onclick = () => navigator.clipboard?.writeText(ref).then(() => toast("Reference No copied to the clipboard."), () => {});
      $("#ctAgain").onclick = () => V.contact();
      $("h2", done.closest(".contact-hero"))?.scrollIntoView({ block: "start", behavior: "smooth" });
    };
  };

  // Where to reply: a link that opens the email, call, SMS, WhatsApp, Viber or Facebook (Philippine 09… numbers as +63).
  const intl = (to) => { const d = String(to).replace(/[^0-9]/g, ""); return d.startsWith("0") ? "63" + d.slice(1) : d; };
  function replyLink(m) {
    const to = m.reply_to, t = esc(to);
    switch (m.reply_via) {
      case "email": return `<a href="mailto:${esc(encodeURIComponent(to).replace(/%40/g, "@"))}?subject=${esc(encodeURIComponent("Re: " + m.ref_no + " - " + C.company.name))}">${t}</a>`;
      case "call": return `<a href="tel:+${intl(to)}">${t}</a>`;
      case "sms": return `<a href="sms:+${intl(to)}">${t}</a>`;
      case "whatsapp": return `<a href="https://wa.me/${intl(to)}" target="_blank" rel="noopener">${t}</a>`;
      case "viber": return `<a href="viber://chat?number=%2B${intl(to)}">${t}</a>`;
      default: return /^https?:\/\/(www\.|m\.)?(facebook|fb)\.com\//i.test(to) ? `<a href="${esc(to)}" target="_blank" rel="noopener">${t}</a>` : t;
    }
  }
  V.contacts = async () => {
    if (!isAdmin()) { location.hash = "dashboard"; return; }
    E.shell("contacts", "Website Messages", `
      <div class="tabs" id="ctF"><button type="button" class="on" data-f="new">New</button><button type="button" data-f="replied">Replied</button><button type="button" data-f="">All</button></div>
      <div id="ctRes">${busy()}</div>`);
    const fresh = E.loadGuard();
    const run = async (f) => {
      const ok = fresh(); // 3.35: the tab chosen last wins
      $("#ctRes").innerHTML = busy();
      let q = sb.from("contact_messages").select("*").order("created_at", { ascending: false }).limit(500);
      if (f) q = q.eq("status", f);
      const { data, error } = await q;
      if (!ok()) return;
      if (error) return fail(error, "Could not load the messages");
      const rows = data || [];
      $("#ctRes").innerHTML = rows.length ? rows.map((m) => `<article class="cr-card ct-card ${m.status === "replied" ? "st-approved" : ""}">
          <header><b class="mono">${esc(m.ref_no)}</b> ${pill(m.status === "new" ? "pending" : "approved", m.status === "new" ? "NEW" : "REPLIED")} <span class="ct-from">${esc(m.name)}</span>
            <small>${esc(E.dateTime(m.created_at))} · Reply by <b>${esc(REPLY_VIA[m.reply_via] || m.reply_via)}</b>: ${replyLink(m)}</small></header>
          <div class="ct-msg">${esc(m.message)}</div>
          ${m.status === "replied" ? `<div class="cr-done">Replied by ${esc(m.replied_by_name || "")} · ${esc(E.dateTime(m.replied_at))}</div>` : ""}
          <div class="cr-act">${m.status === "new" ? `<button type="button" class="btn ok" data-ct="${m.id}" data-a="replied">${ic("check")} Mark Replied</button>` : `<button type="button" class="btn" data-ct="${m.id}" data-a="new">Mark as New</button>`}
            <button type="button" class="btn danger" data-ct="${m.id}" data-a="delete">${ic("trash")} Delete</button></div>
        </article>`).join("") : `<div class="empty">${f === "new" ? "No new messages." : "No messages."}</div>`;
      $$("[data-ct]").forEach((b) => (b.onclick = async () => {
        const m = rows.find((r) => r.id === b.dataset.ct), a = b.dataset.a;
        if (a === "delete" && !await E.confirmBox(`Delete message <b>${esc(m.ref_no)}</b> from ${esc(m.name)}? It is gone for good.`, { title: "Delete Message", ok: "Delete", danger: true })) return;
        b.disabled = true;
        const { error: e2 } = await sb.rpc("contact_message_action", { p_id: m.id, p_action: a });
        if (e2) { b.disabled = false; return fail(e2, "Could not update the message"); }
        toast(a === "replied" ? `${m.ref_no} marked replied.` : a === "new" ? `${m.ref_no} is new again.` : `${m.ref_no} deleted.`);
        run(f); E.refreshBadge();
      }));
      E.setRecords(`Messages: ${rows.length}`);
    };
    $$("#ctF button").forEach((b) => (b.onclick = () => { $$("#ctF button").forEach((x) => x.classList.toggle("on", x === b)); run(b.dataset.f); }));
    run("new");
  };

  // ======================================================================
  // Messages — chat between admin and employees, with photos and documents
  // ======================================================================
  // 3.99.823: like Messenger: the list shows the last message of each chat, a message shows at once while it is being sent,
  // messages one after another stay together, a like in one tap, and the New Year greeting (NY below).
  const CH = { other: null, contacts: [], msgs: [], last: new Map(), lastKey: "", shown: null, sending: Promise.resolve(), timer: null, tick: 0, busy: false };
  const SYS_NAME = `EMON OVERRUNS<span class="vbadge sm" title="Verified">${ic("check")}</span>`;
  const xmLine = () => (E.festive() ? '<i class="xm-lights" aria-hidden="true"></i>' : "");
  const SYS_LOGO = '<span class="cp-av cp-app"><img src="brand/app-logo.webp" alt=""></span>';
  // ======================================================================
  // 3.99.847: OFFICE PHONES (SQL 343). A Call button opens Linphone with the short number of the person (sip:102@the
  // Ubuntu PC, free, inside the office network), or the phone's own dialler with a normal number (tel:, the SIM of the
  // phone makes the call). The passwords of the phones are only on the Ubuntu PC (tools/phone-system).
  // ======================================================================
  const OP = { at: 0, ask: null };
  E.officePhones = (again) => {
    if (!E.isStaff()) return Promise.resolve(null);
    if (again || !OP.ask || Date.now() - OP.at > 300000) {
      OP.at = Date.now();
      OP.ask = sb.rpc("office_phones").then(({ data, error }) => { if (error) OP.ask = null; return error ? null : data; }, () => { OP.ask = null; return null; });
    }
    return OP.ask;
  };
  const simNo = (n) => String(n || "").replace(/[^\d+]/g, "");
  const sipHref = (o, p) => `sip:${p.number}@${o.address}`;
  // the link of one person's office phone, "" when there is none
  E.officeCall = async (profileId, cls, inner) => {
    const o = profileId && profileId !== meId() ? await E.officePhones() : null;
    const p = o?.address ? (o.phones || []).find((x) => x.profile_id === profileId) : null;
    return p ? `<a class="${cls}" href="${esc(sipHref(o, p))}" title="Office phone ${esc(p.number)}" aria-label="Call office phone ${esc(p.number)}">${ic("call")}${inner ? inner(p) : ""}</a>` : "";
  };
  // the Windows and Ubuntu apps have no Linphone link: say it instead of doing nothing
  document.addEventListener("click", (e) => {
    if (!window.EOApp || !e.target.closest?.('a[href^="sip:"]')) return;
    e.preventDefault(); toast("Open EMON OVERRUNS on your phone to call. Linphone makes the call.", true);
  });

  E.openPhones = async () => {
    const m = E.modal("Phone Calls", busy(), "", { cls: "op-modal" }), body = $(".wbody", m.el);
    const o = await E.officePhones(true), boss = isAdmin(), list = o?.phones || [];
    if (!body.isConnected) return;
    const row = (p) => `<li><span class="op-no">${esc(p.number)}</span><b>${esc(p.name)}</b>${p.profile_id === meId() ? '<small>Your number</small>' : o.address ? `<a class="btn small primary" href="${esc(sipHref(o, p))}" aria-label="Call ${esc(p.name)}">${ic("call")} Call</a>` : ""}</li>`;
    body.innerHTML = `
      <section class="op-sec"><h4>Office phones</h4>
        ${!o ? `<p class="muted">${boss ? "Run SQL 343 first." : "Not ready yet."}</p>` : `
        ${o.address ? "" : `<p class="op-note">${boss ? "Press Edit and write the address of the Ubuntu PC. The Call buttons then appear." : "Not ready yet."}</p>`}
        <ul class="op-list">${list.map(row).join("") || '<li><small>No numbers yet.</small></li>'}</ul>
        <p class="muted">Free. Linphone must be open on both phones, on the office WiFi.</p>
        ${boss ? `<button type="button" class="btn small" id="opEdit">${ic("edit")} Edit</button>` : ""}`}</section>
      <section class="op-sec"><h4>Any other number</h4>
        <form class="op-dial" id="opDial"><input type="tel" id="opNum" inputmode="tel" placeholder="0917 123 4567" aria-label="Phone number" autocomplete="off"><button type="submit" class="btn primary">${ic("call")} Call</button></form>
        <p class="muted">The SIM of your phone makes the call.</p></section>`;
    if ($("#opEdit", body)) $("#opEdit", body).onclick = () => { m.close(); editPhones(o); };
    $("#opDial", body).onsubmit = (e) => {
      e.preventDefault();
      const n = simNo($("#opNum", body).value);
      if (!/^\+?\d{3,15}$/.test(n)) return toast("Type the phone number first.", true);
      location.href = "tel:" + n;
    };
  };

  // the Director: the address of the Ubuntu PC, and who has which number
  async function editPhones(o) {
    const { data } = await sb.rpc("chat_contacts");
    const people = [{ id: meId(), full_name: S.profile.full_name }, ...(data || []).filter((c) => c.role !== "viewer")];
    const m = E.modal("Edit Office Phones", `
      <div class="fields wide"><label for="opAddr">Address of the Ubuntu PC</label><input type="text" id="opAddr" inputmode="decimal" placeholder="192.168.1.200" autocomplete="off" value="${esc(o.address)}"></div>
      <small>It is the Domain shown by: sudo emon-phone cards</small>
      <div class="op-rows"></div><button type="button" class="btn small" id="opAdd">${ic("plus")} Add Number</button>
      <p class="muted">A new number must also be made on the Ubuntu PC: sudo emon-phone add 104 NAME</p>`,
      `<button type="button" class="btn" data-x>Cancel</button><button type="button" class="btn primary" id="opSave">${ic("check")} Save</button>`, { cls: "op-modal" });
    const rows = $(".op-rows", m.el);
    const add = (p) => {
      const d = document.createElement("div"); d.className = "op-row";
      d.innerHTML = `<input type="text" class="op-n" inputmode="numeric" maxlength="3" aria-label="Number" placeholder="104" value="${esc(p.number || "")}">
        <input type="text" class="op-t" maxlength="60" aria-label="Name" placeholder="Name" value="${esc(p.name || "")}">
        <select class="op-p" aria-label="Employee"><option value="">A place, not a person</option>${people.map((c) => `<option value="${esc(c.id)}"${c.id === p.profile_id ? " selected" : ""}>${esc(c.full_name || "")}</option>`).join("")}</select>
        <button type="button" class="op-x" aria-label="Remove this number">${ic("trash")}</button>`;
      $(".op-x", d).onclick = () => d.remove();
      $(".op-p", d).onchange = (e) => { const t = $(".op-t", d); if (e.target.value && !t.value.trim()) t.value = e.target.selectedOptions[0].textContent; };
      rows.append(d); return d;
    };
    (o.phones || []).forEach(add);
    $("#opAdd", m.el).onclick = () => {
      const used = $$(".op-n", rows).map((x) => Number(x.value)); let n = 101; while (used.includes(n)) n++;
      $(".op-t", add({ number: n })).focus();
    };
    $("[data-x]", m.el).onclick = m.close;
    $("#opSave", m.el).onclick = async (e) => {
      const b = e.currentTarget; b.disabled = true;
      const { error } = await sb.rpc("office_phones_save", { p_address: $("#opAddr", m.el).value.trim(),
        p_phones: $$(".op-row", rows).map((d) => ({ number: $(".op-n", d).value.trim(), name: $(".op-t", d).value, profile_id: $(".op-p", d).value })) });
      b.disabled = false;
      if (error) return fail(error, "Could not save the office phones");
      m.close(); toast("Office phones saved."); E.openPhones();
    };
  }

  const markingRead = new Set();
  let contactsLoad = 0;
  function openChat(withId) {
    clearTimeout(CH.closing);
    $(".chat-panel:not(.open)")?.remove();
    let p = $(".chat-panel");
    if (!p) {
      p = document.createElement("div");
      p.className = `chat-panel${nySeason() ? " ny" : ""}${E.festive() ? " xm" : ""}`;
      p.setAttribute("role", "dialog");
      p.setAttribute("aria-label", "Messages");
      const xm = E.festive(); // 3.99.836: the lights, the badge and the fireworks of the Dashboard also on the list
      p.innerHTML = `<div class="cp-body"><aside class="cp-list${xm ? " xm" : ""}">${xm.replace(/<span class="xm-badge">.*$/, "")}<div class="cp-head"><div class="cp-title">Messages</div>${E.isStaff() ? `<button type="button" class="cp-call" aria-label="Phone calls" title="Phone calls">${ic("call")}</button>` : ""}<button type="button" class="cp-x" aria-label="Close messages">${ic("x")}</button></div>
          ${xm.match(/<span class="xm-badge">.*$/)?.[0] || ""}${E.alertBar?.() || ""}<input type="search" class="cp-q" placeholder="Search people" aria-label="Search people"><div class="cp-contacts">${busy()}</div></aside>
          <section class="cp-conv"><div class="cp-empty">${ic("chat")}<p>Select a conversation.</p></div></section></div>`;
      document.body.appendChild(p);
      $(".cp-x", p).onclick = closeChat;
      if ($(".cp-call", p)) $(".cp-call", p).onclick = E.openPhones;
      $(".cp-q", p).oninput = () => renderContacts();
      bubbleOffer(p);
    }
    document.addEventListener("keydown", chatKey);
    requestAnimationFrame(() => {
      p.classList.add("open");
      loadContacts().then(() => { if (withId) openConversation(withId); });
    });
    clearInterval(CH.timer);
    CH.timer = setInterval(pollChat, 4000);
  }
  // 3.99.724: CHAT BUBBLES in the Android app (3.3, Android 11+): new messages can float as a circle over other apps,
  // like Messenger. Android asks the person once ("All conversations can bubble"); this bar opens that setting.
  // Inside the circle's small window the chat cannot be closed (Android closes the circle).
  function bubbleOffer(p) {
    const A = window.EOAndroid;
    let st = "", inside = false;
    try { st = String(A?.bubbles?.() || ""); inside = Boolean(A?.inBubble?.()); } catch (e) {}
    p.classList.toggle("in-bubble", inside);
    if (st !== "off" || inside || localStorage.getItem("eo-bubble-offer") === "no") return;
    const bar = document.createElement("div");
    bar.className = "cp-bubble";
    bar.innerHTML = `<span class="cp-bubble-c">${ic("chat")}</span><span><b>Chat bubbles</b><small>New messages float on your screen as a circle, like Messenger.</small></span>
      <button type="button" class="btn small primary cp-bubble-on">Turn on</button><button type="button" class="cp-bubble-x" aria-label="Not now">${ic("x")}</button>`;
    $(".cp-head", p).after(bar);
    $(".cp-bubble-on", bar).onclick = () => { toast("Choose \u201cAll conversations can bubble\u201d, then come back."); try { A.openBubbles(); } catch (e) {} bar.remove(); };
    $(".cp-bubble-x", bar).onclick = () => { localStorage.setItem("eo-bubble-offer", "no"); bar.remove(); };
  }
  // phone: from a chat back to the list
  function backToList() {
    stopVoice(true); stopPlaying();
    CH.other = null; CH.msgs = [];
    $(".chat-panel")?.classList.remove("in-conv");
    $(".chat-panel .cp-conv").innerHTML = "";
    renderContacts(); loadContacts();
  }
  V.chat = async (id) => { location.replace("#dashboard"); setTimeout(() => openChat(id), 0); }; // 3.99.290: #chat/<person> opens that chat
  // 3.99.869: another page opened from the menu beside Messages: Messages closes, it stayed open over that page before
  window.addEventListener("hashchange", (e) => { if ($(".chat-panel.open") && !/#chat\b/.test(e.oldURL) && !/#chat\b/.test(e.newURL)) closeChat(); });
  function chatKey(e) { if (e.key === "Escape" && !$(".modal") && $(".chat-panel.open")) closeChat(); }
  function closeChat() {
    const p = $(".chat-panel"); if (!p) return;
    $(".ny-show")?.remove();
    if (E.bubble && E.S.session) return; // 3.99.735: in the chat bubble Messages stays open (Android closes the bubble)
    clearInterval(CH.timer); CH.timer = null; CH.other = null;
    stopVoice(true); stopPlaying(); // 3.99.724
    CH.contacts = []; CH.msgs = []; CH.last.clear(); CH.lastKey = ""; CH.sysUnread = 0; contactsLoad++;
    p.classList.remove("open");
    document.removeEventListener("keydown", chatKey);
    CH.closing = setTimeout(() => p.remove(), 320);
    if (E.S.session) E.refreshBadge();
  }
  async function loadContacts() {
    const load = ++contactsLoad;
    const { data, error } = await sb.rpc("chat_contacts");
    const box = $(".chat-panel.open .cp-contacts"); if (!box || load !== contactsLoad) return;
    if (error) {
      if (!CH.contacts.length) {
        box.innerHTML = '<div class="empty small">Couldn’t load contacts. <button type="button" class="linkbtn">Try again</button></div>';
        box.querySelector("button").onclick = loadContacts;
        box.renderedContacts = null;
      }
      return;
    }
    CH.contacts = data || [];
    headState(CH.contacts.find((c) => c.id === CH.other));
    renderContacts();
    await loadLast();
    if (CH.other !== "__portal") await loadPortalChat();
  }
  // the last message of each chat; asked again only when a time or an unread count of the list changed
  async function loadLast() {
    const key = CH.contacts.map((c) => c.id + c.last_at + c.unread).join(), me = meId();
    if (key === CH.lastKey) return;
    const { data, error } = await sb.from("messages").select("sender_id, recipient_id, body, file_mime, created_at").or(`sender_id.eq.${me},recipient_id.eq.${me}`).order("created_at", { ascending: false }).limit(300);
    if (error || !$(".chat-panel.open")) return;
    CH.lastKey = key;
    CH.last.clear();
    for (const m of data || []) { const o = m.sender_id === me ? m.recipient_id : m.sender_id; if (!CH.last.has(o)) CH.last.set(o, m); }
    renderContacts();
  }
  // the name to call a person by: the first name of three letters or more (not MD, JR)
  const callName = (c) => { const w = String(c.full_name || "").split(/\s+/); return w.find((x) => x.length > 2) || w[0]; };
  function lastWords(c) {
    const m = CH.last.get(c.id); if (!m) return "";
    const t = m.file_mime ? (/^image\//.test(m.file_mime) ? "Photo" : /^audio\//.test(m.file_mime) ? "Voice message" : "Document") : String(m.body || "").replace(/\s+/g, " ").slice(0, 90);
    return (m.sender_id === meId() ? "You: " : "") + t;
  }
  // 3.99.625: the time of the last message, short like a phone's chat list: 1:05 PM · Yesterday · Mon · Nov 19 · Nov 19, 2025
  const chatWhen = (iso) => {
    const d = new Date(iso); if (isNaN(d)) return "";
    const day = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime(), now = new Date(), diff = Math.round((day(now) - day(d)) / 864e5);
    if (diff <= 0) return d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
    if (diff === 1) return "Yesterday";
    if (diff < 7) return d.toLocaleDateString("en-US", { weekday: "short" });
    return d.toLocaleDateString("en-US", d.getFullYear() === now.getFullYear() ? { month: "short", day: "numeric" } : { month: "short", day: "numeric", year: "numeric" });
  };
  // 3.99.840: the Android app's chat circles show each person's photo: the app is told the photo addresses (public avatars)
  let facesSent = "";
  function appFaces() {
    const A = window.EOAndroid;
    try { if (typeof A?.faces !== "function") return; } catch (e) { return; }
    const m = {}; for (const c of CH.contacts || []) if (c.id && c.avatar_path) m[c.id] = E.publicUrl("avatars", c.avatar_path);
    const s = JSON.stringify(m); if (s === facesSent || s === "{}") return; facesSent = s;
    try { A.faces(s); } catch (e) { /* older app */ }
  }
  function renderContacts() {
    const box = $(".cp-contacts"); if (!box) return;
    appFaces();
    const q = ($(".cp-q")?.value || "").trim().toLowerCase();
    const list = CH.contacts.filter((c) => !q || `${c.full_name} ${c.job_position}`.toLowerCase().includes(q));
    const tick = (c) => (c.verified ? `<span class="vbadge sm" title="Verified">${ic("check")}</span>` : "");
    const now = q ? [] : list.filter((c) => E.online(c.last_seen_at));
    const strip = now.length ? `<div class="cp-now">${now.map((c) => `<button type="button" data-c="${c.id}" aria-label="${esc(c.full_name || "")}, active now"><span class="cp-av">${avatarOf(c)}<i class="dot on"></i></span><span>${esc(callName(c))}</span></button>`).join("")}</div>` : "";
    const people = list.map((c) => {
      const said = lastWords(c);
      return `<button type="button" class="cp-contact ${c.id === CH.other ? "on" : ""} ${c.unread ? "new" : ""}" data-c="${c.id}">
        <span class="cp-av">${avatarOf(c)}<i class="dot ${E.online(c.last_seen_at) ? "on" : ""}"></i></span>
        <span class="cp-who"><b>${esc(c.full_name || "")}${tick(c)}</b><small><span class="cp-last">${esc(said || c.job_position || "")}</span>${c.last_at ? `<span class="cp-time" title="${esc(E.dateTime ? E.dateTime(c.last_at) : c.last_at)}">· ${esc(chatWhen(c.last_at))}</span>` : ""}</small></span>
        ${c.unread ? `<span class="badge" aria-label="${c.unread} new">${c.unread}</span>` : ""}</button>`;
    }).join("");
    const portal = !q || "emon overruns bms business management software erp system e-portal notifications".includes(q) ? `<button type="button" class="cp-contact cp-sys ${CH.other === "__portal" ? "on" : ""} ${CH.sysUnread ? "new" : ""}" data-c="__portal">
        ${SYS_LOGO}<span class="cp-who"><b>${SYS_NAME}</b><small>Notifications</small></span>
        ${CH.sysUnread ? `<span class="badge">${CH.sysUnread}</span>` : ""}</button>` : "";
    const html = strip + portal + people || '<div class="empty small">No matching contacts.</div>';
    if (html === box.renderedContacts) return;
    box.renderedContacts = html;
    box.innerHTML = html;
    $$("[data-c]", box).forEach((b) => (b.onclick = () => openConversation(b.dataset.c)));
  }
  // 3.99.291: every notification also comes as a message from EMON OVERRUNS (read only; press Open to go there)
  async function openPortalChat() {
    const p = $(".chat-panel"); if (!p) return;
    CH.other = "__portal"; CH.msgs = []; CH.sysLast = "";
    p.classList.add("in-conv");
    renderContacts();
    $(".cp-conv", p).innerHTML = `<div class="cv-head${xmLine() ? " xm" : ""}">${xmLine()}<button type="button" class="cv-back" aria-label="Back to the list">${ic("back")}</button>${SYS_LOGO}
        <div><b>${SYS_NAME}</b><small>Notifications</small></div></div>
      <div class="cv-msgs" id="cvMsgs">${busy()}</div><div class="cv-compose cv-sys-foot">${ic("lock")} Only EMON OVERRUNS can post here.</div>`;
    $(".cv-back", p).onclick = backToList;
    await loadPortalChat();
    // 3.99.428: no Mark read button: opening this chat marks its notifications read (the new ones stay marked a moment)
    setTimeout(() => { if (CH.other === "__portal" && CH.sysUnread) E.markNotificationsRead(); }, 1500);
  }

  let portalLoad = 0;
  async function loadPortalChat() {
    const panel = $(".chat-panel.open");
    if (!panel) return;
    const load = ++portalLoad;
    const inPortal = CH.other === "__portal";
    const { data, error } = await E.notificationInbox(inPortal ? 150 : -1);
    if (load !== portalLoad || !panel.classList.contains("open")) return;
    if (error || !data) {
      const box = inPortal && CH.other === "__portal" && $("#cvMsgs", panel);
      if (box) box.innerHTML = '<div class="cp-empty small">Notifications could not be loaded.</div>';
      CH.sysLast = null;
      return;
    }
    if (CH.sysUnread !== data.pending) {
      CH.sysUnread = data.pending;
      renderContacts();
    }
    if (!inPortal || CH.other !== "__portal") return;

    const rows = data.rows.reverse();
    const snapshot = JSON.stringify(rows);
    if (snapshot === CH.sysLast) return;
    CH.sysLast = snapshot;
    const box = $("#cvMsgs", panel); if (!box) return;
    const atBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 32;
    const scroll = box.scrollTop;
    let lastDay = "";
    box.innerHTML = rows.length ? rows.map((n) => {
      const day = new Date(n.created_at).toDateString(), sep = day !== lastDay ? `<div class="cv-day">${esc(E.mdy(n.created_at))}</div>` : "";
      lastDay = day;
      return `${sep}<div class="cv-msg them cv-note ${n.is_read ? "" : "new"}"><div class="cv-text"><b>${esc(n.title || "")}</b>${n.body ? `<br>${esc(n.body)}` : ""}</div>
        <div class="cv-acts">${n.link ? `<button type="button" class="btn small cv-open" data-go="${esc(n.link)}" data-nid="${n.is_read ? "" : esc(n.id)}">Open</button>` : ""}${E.notificationActions(n)}</div>
        <small>${esc(new Date(n.created_at).toLocaleTimeString("en-PH", { hour: "numeric", minute: "2-digit" }))}${n.sender_name && n.sender_role !== "system" ? ` · ${esc(String(n.sender_name).toUpperCase())}` : ""}</small></div>`;
    }).join("") : '<div class="cp-empty small"><p>No notifications yet.</p></div>';
    $$("[data-go]", box).forEach((b) => (b.onclick = () => {
      if (b.dataset.nid) E.markNotificationsRead(b.dataset.nid);
      if (E.bubble) { try { window.EOAndroid.openMain(b.dataset.go); } catch (e) {} return; } // 3.99.735: opens in the main window
      closeChat();
      location.hash = b.dataset.go;
    }));
    E.bindNotificationActions(box, rows);
    box.scrollTop = atBottom ? box.scrollHeight : scroll;
  }

  document.addEventListener("portal-notifications-changed", loadPortalChat);

  async function openConversation(otherId) {
    if (otherId === "__portal") return openPortalChat();
    const p = $(".chat-panel"); if (!p) return;
    const c = CH.contacts.find((x) => x.id === otherId);
    if (!c) return toast("That person is not available for messages.", true);
    stopVoice(true); stopPlaying();
    CH.other = otherId; CH.msgs = []; CH.shown = null;
    p.classList.add("in-conv");
    renderContacts();
    $(".cp-conv", p).innerHTML = `<div class="cv-head${xmLine() ? " xm" : ""}">${xmLine()}<button type="button" class="cv-back" aria-label="Back to the list">${ic("back")}</button><span class="cp-av">${avatarOf(c)}<i class="dot"></i></span>
        <div><b>${esc(c.full_name || "")}${c.verified ? `<span class="vbadge sm" title="Verified">${ic("check")}</span>` : ""}</b><small id="cvOn"></small></div></div>
      <div class="cv-msgs" id="cvMsgs">${busy()}</div><div id="nyOffer"></div>
      <form class="cv-compose" id="cvForm"><label class="cv-attach" title="Send a photo or document" for="cvFile">${ic("clip")}</label>
        <input type="file" id="cvFile" hidden multiple accept="image/*,application/pdf,.doc,.docx,.xls,.xlsx,.csv,.txt">
        <input type="text" id="cvText" data-case="keep" placeholder="Message" autocomplete="off" aria-label="Message">
        <div class="cv-rec" aria-live="polite"><button type="button" class="cv-rec-x" title="Cancel the voice message" aria-label="Cancel the voice message">${ic("trash")}</button><i class="cv-rec-dot"></i><b class="cv-rec-t">0:00</b><span class="cv-rec-l">Recording… tap Send</span></div>
        <button type="button" class="cv-mic" title="Record a voice message" aria-label="Record a voice message">${ic("mic")}</button>
        <button type="button" class="cv-like" title="Send a like" aria-label="Send a like">👍</button>
        <button type="submit" class="cv-send" aria-label="Send">${ic("send")}</button></form>`;
    $(".cv-back", p).onclick = backToList;
    headState(c);
    E.officeCall(c.id, "cv-call").then((h) => { if (h && CH.other === c.id && !$(".cv-call", p)) $(".cv-head", p)?.insertAdjacentHTML("beforeend", h); }); // 3.99.847
    $("#cvText").oninput = (e) => $("#cvForm").classList.toggle("has", Boolean(e.target.value.trim()));
    $$("#cvForm .cv-send, #cvForm .cv-like").forEach((b) => (b.onmousedown = (e) => e.preventDefault())); // the keyboard stays open
    $("#cvForm .cv-like").onclick = () => sendText("👍");
    $("#cvForm").onsubmit = (e) => { e.preventDefault(); if (REC.mr) stopVoice(false); else sendMessage(); };
    $("#cvForm .cv-mic").onclick = startVoice; // 3.99.724: voice messages
    $("#cvForm .cv-rec-x").onclick = () => stopVoice(true);
    $("#cvFile").onchange = async (e) => { const fs = Array.from(e.target.files || []).slice(0, 10); e.target.value = ""; for (const f of fs) { if (CH.other !== otherId || !e.target.isConnected) break; await sendMessage(f); } }; // 3.99.325: up to 10 at once
    await loadMessages(true);
    if (CH.other === otherId && matchMedia("(pointer: fine)").matches) $("#cvText")?.focus();
  }
  function headState(c) {
    const s = $("#cvOn"); if (!s || !c) return;
    const on = E.online(c.last_seen_at);
    s.innerHTML = `${c.job_position ? `${esc(c.job_position)} · ` : ""}${on ? '<span class="on-txt">Active now</span>' : c.last_seen_at ? `Active ${esc(E.timeAgo(c.last_seen_at))}` : "Offline"}`;
    $(".cv-head .dot")?.classList.toggle("on", on);
  }
  async function loadMessages(full) {
    const other = CH.other, me = meId();
    if (!other) return;
    const thread = $("#cvMsgs");
    if (!thread) return;
    const last = CH.msgs.filter((m) => !m.wait).pop(); // the server's own times only (a phone's clock can be wrong)
    const incremental = !full && Boolean(last);
    let q = sb.from("messages").select("*").or(`and(sender_id.eq.${me},recipient_id.eq.${other}),and(sender_id.eq.${other},recipient_id.eq.${me})`).order("created_at", { ascending: incremental });
    // 3.35: the last 2 minutes are asked again, so a message sent at the same moment as the last one shown (saved a
    // moment earlier, but stored a moment later) still comes; each message shows once, in time order
    if (incremental) q = q.gt("created_at", new Date(new Date(last.created_at).getTime() - 120000).toISOString());
    else q = q.gte("created_at", new Date(Date.now() - 30 * 864e5).toISOString()).limit(300);
    const { data, error } = await q;
    if (other !== CH.other || !thread.isConnected) return;
    if (error) {
      const box = $("#cvMsgs");
      if (box && !CH.msgs.length) box.innerHTML = '<div class="cp-empty small">Messages could not be loaded. Reconnecting…</div>';
      return;
    }
    const fresh = (data || []).filter((m) => !CH.msgs.some((x) => x.id === m.id && !x.wait));
    if (full || fresh.length || (!last && !$("#cvMsgs .cp-empty p"))) {
      // 3.99.839 (EMON HASAN): a greeting not seen before opens with the celebration over the whole screen, and the chat shows
      // after it. One time only: a greeting already seen (read_at) or already played here opens the chat at once
      const wish = fresh.filter((m) => isWish(m.body) && m.sender_id === other && !m.read_at && !wished.has(m.id)).pop();
      if (wish) { fresh.forEach((m) => { if (isWish(m.body)) wished.add(m.id); }); nyShow(wish); }
      const came = new Set(fresh.map((m) => m.id));
      CH.msgs = (full ? data || [] : CH.msgs.filter((m) => !came.has(m.id)).concat(fresh)).sort(inOrder);
      await renderMessages();
    }
    if (other !== CH.other || markingRead.has(other)) return;
    const unread = CH.msgs.filter((m) => m.sender_id === other && !m.read_at);
    if (!unread.length && !CH.contacts.find((c) => c.id === other)?.unread) return;
    markingRead.add(other);
    try {
      const { error: readError } = await sb.rpc("mark_messages_read", { p_other: other });
      if (readError) return;
      const readAt = new Date().toISOString();
      unread.forEach((m) => { m.read_at = readAt; });
      try { window.EOAndroid?.chatRead?.(other); } catch (e) {} // 3.99.724: the app's chat alert for this person goes
      const contact = CH.contacts.find((c) => c.id === other);
      if (contact?.unread) { contact.unread = 0; renderContacts(); }
      await E.refreshBadge();
    } finally {
      markingRead.delete(other);
    }
  }
  const inOrder = (a, b) => (a.wait ? 1 : 0) - (b.wait ? 1 : 0) || new Date(a.created_at) - new Date(b.created_at);
  const clock = (iso) => new Date(iso).toLocaleTimeString("en-PH", { hour: "numeric", minute: "2-digit" });
  // under my newest message: Sending, Sent, or Not sent; under the newest one the other person saw: their small picture
  function markOf(m) {
    if (m.wait === "failed") return `<button type="button" class="cv-mark" data-again="${esc(m.id)}">Not sent. Tap to send again</button>`;
    const mine = CH.msgs.filter((x) => x.sender_id === meId()), seen = mine.filter((x) => x.read_at).pop(), c = CH.contacts.find((x) => x.id === CH.other);
    if (m === seen) return `<span class="cv-mark cv-seen" title="Seen ${esc(clock(m.read_at))}">Seen <span class="cp-av">${c ? avatarOf(c) : ""}</span></span>`;
    return m === mine[mine.length - 1] ? `<span class="cv-mark">${m.wait ? "Sending" : "Sent"}</span>` : "";
  }
  // 3.35: the address of each file in the chat is kept for 50 minutes (it is valid for an hour), so a new message does
  // not load every photo again; the chat stays where it was read unless the newest message was in view
  const chatUrls = new Map(); // path → { url, at }
  async function renderMessages(toEnd) {
    const box = $("#cvMsgs");
    if (!box) return;
    const old = Date.now() - 50 * 60e3;
    const want = [...new Set(CH.msgs.map((m) => m.file_path).filter((p) => p && !(chatUrls.get(p)?.at > old)))];
    if (want.length) (await signedMap(want)).forEach((url, p) => chatUrls.set(p, { url, at: Date.now() }));
    if (!box.isConnected) return;
    const atEnd = !box.querySelector(".cv-msg") || box.scrollHeight - box.scrollTop - box.clientHeight < 120;
    const me = meId();
    const who = CH.contacts.find((c) => c.id === CH.other), day = (m) => new Date(m.created_at).toDateString();
    const near = (a, b) => a && b && a.sender_id === b.sender_id && day(a) === day(b) && Math.abs(new Date(b.created_at) - new Date(a.created_at)) < 5 * 60e3;
    const before = CH.shown; // what stood here already: only a message that comes now moves in
    box.innerHTML = CH.msgs.length ? CH.msgs.map((m, i) => {
      const prev = CH.msgs[i - 1], next = CH.msgs[i + 1], mine = m.sender_id === me;
      const newDay = !prev || day(prev) !== day(m);
      const sep = newDay || new Date(m.created_at) - new Date(prev.created_at) > 30 * 60e3 ? `<div class="cv-day">${newDay ? `${esc(day(m) === new Date().toDateString() ? "Today" : E.mdy(m.created_at))}, ` : ""}${esc(clock(m.created_at))}</div>` : "";
      const u = m.file_path ? chatUrls.get(m.file_path)?.url || "" : "";
      const isImg = /^image\//.test(m.file_mime || ""), wish = !m.file_path && isWish(m.body);
      const file = m.file_path && /^audio\//.test(m.file_mime || "") ? voiceBubble(m, u) : m.file_path ? (isImg && u ? `<button type="button" class="cv-img" data-img="${esc(u)}"><img src="${esc(u)}" alt="${esc(m.file_name || "Photo")}" loading="lazy"></button>`
        : `<a class="cv-file" href="${esc(u || "#")}" target="_blank" rel="noopener" download="${esc(m.file_name || "file")}">${ic("doc")} ${esc(m.file_name || "Document")}</a>`) : "";
      const look = (isImg && u && !m.body) || wish ? " bare" : m.body && !file && BIG.test(m.body) ? " big" : "";
      const first = Boolean(sep) || !near(prev, m), last = !near(m, next);
      return `${sep}<div class="cv-line ${mine ? "me" : "them"}${first ? " first" : ""}${last ? " last" : ""}${m.wait ? " wait" : ""}${before && !before.has(m.id) ? " cv-new" : ""}" data-mid="${esc(m.id)}">
        ${!mine && last && who ? `<span class="cp-av" aria-hidden="true">${avatarOf(who)}</span>` : ""}<div class="cv-msg${look}">${file}${wish ? wishCard(m.body) : m.body ? `<div class="cv-text">${esc(m.body)}</div>` : ""}</div>
        <div class="cv-info"><span>${esc(clock(m.created_at))}</span>${mine && !m.wait ? `<button type="button" class="cv-del" data-del="${esc(m.id)}" aria-label="Delete this message">${ic("trash")} Delete</button>` : ""}</div>${mine ? markOf(m) : ""}</div>`;
    }).join("") : `<div class="cp-empty">${who ? `<span class="cp-av">${avatarOf(who)}</span><b>${esc(who.full_name || "")}</b>` : ""}<p>No messages yet. Say hello!</p></div>`;
    if (CH.upTo && CH.upTo === CH.other) box.insertAdjacentHTML("beforeend", '<span class="cv-mark">Sending the file…</span>');
    CH.shown = new Set(CH.msgs.map((m) => m.id));
    nyOffer();
    $$(".ny-card", box).forEach((b) => (b.onclick = () => nyShow(CH.msgs.find((m) => m.id === b.closest(".cv-line").dataset.mid))));
    $$("[data-again]", box).forEach((b) => (b.onclick = () => { const m = CH.msgs.find((x) => x.id === b.dataset.again); if (m) { m.wait = "sending"; renderMessages(); postText(m); } }));
    $$("[data-img]", box).forEach((b) => (b.onclick = () => lightbox(b.dataset.img)));
    $$(".cv-voice", box).forEach((v) => (v.onclick = (e) => { e.stopPropagation(); if (e.target.closest(".cv-play")) playVoice(v); else if (e.target.closest(".cv-bar")) seekVoice(v, e); }));
    voiceUi();
    // a tap on a message shows its time, and Delete under my own
    $$(".cv-msg", box).forEach((m) => (m.onclick = (e) => { if (e.target.closest("[data-img], a, .cv-voice")) return; const l = m.parentElement, on = !l.classList.contains("sel"); $$(".cv-line.sel", box).forEach((x) => x.classList.remove("sel")); l.classList.toggle("sel", on); if (on && l === box.lastElementChild) box.scrollTop = box.scrollHeight; }));
    $$("[data-del]", box).forEach((b) => (b.onclick = async (e) => { // 3.99.325: delete my own message (SQL 151)
      e.stopPropagation();
      if (!(await E.confirmBox("Delete this message? It is removed for both of you.", { title: "Delete Message", ok: "Delete", danger: true }))) return;
      const { data: path, error } = await sb.rpc("message_delete", { p_id: b.dataset.del });
      if (error) return fail(error, /message_delete|PGRST202|schema cache/.test(error.message || "") ? "Server update 151 is missing" : "Could not delete");
      if (path) sb.storage.from("records").remove([path]).catch(() => {});
      CH.msgs = CH.msgs.filter((x) => x.id !== b.dataset.del); renderMessages();
    }));
    if (atEnd || toEnd) {
      box.scrollTop = box.scrollHeight;
      // a photo gets its height when it arrives: the newest message stays in view, unless the person scrolled up meanwhile
      let top = box.scrollTop;
      $$(".cv-img img", box).forEach((im) => (im.onload = () => { if (Math.abs(box.scrollTop - top) < 60) { box.scrollTop = box.scrollHeight; top = box.scrollTop; } }));
    }
  }

  // ======================================================================
  // 3.99.823: HAPPY NEW YEAR 2027 (EMON HASAN). Until the end of January 1, 2027 (Manila) every chat offers the greeting:
  // one tap sends it, and the celebration fills the screen here, and on the other person's screen when the chat is opened there. It is a normal
  // message (an older app shows its words), so nothing is needed in the database. A tap on a greeting plays it again.
  // ======================================================================
  const WISH = "🎆 Happy New Year 2027! Good health, happiness and success to you and your family.";
  const isWish = (t) => /^🎆 Happy New Year 2027!/.test(t || "");
  const nySeason = () => Date.now() < Date.parse("2027-01-02T00:00:00+08:00");
  const wished = new Set(); // greetings already played here
  const wishCard = (t) => `<button type="button" class="ny-card" aria-label="${esc(t)} Play it again"><span>Happy New Year</span><b>2027</b><small>${esc(t.replace(/^.*?2027!\s*/, ""))}</small></button>`;
  function nyOffer() {
    const at = $("#nyOffer"), c = CH.contacts.find((x) => x.id === CH.other); if (!at || !c) return;
    const no = (localStorage.getItem("eo-ny27-no") || "").split(","), me = meId();
    if (!nySeason() || no.includes(c.id) || CH.msgs.some((m) => m.sender_id === me && isWish(m.body))) { at.innerHTML = ""; return; }
    if (at.firstChild) return;
    at.innerHTML = `<div class="ny-offer"><span><b>Happy New Year <em>2027</em></b><small>Greet ${esc(callName(c))} with fireworks</small></span>
      <button type="button" class="ny-go">Send</button><button type="button" class="ny-no" aria-label="Not now">${ic("x")}</button></div>`;
    $(".ny-go", at).onclick = () => { at.innerHTML = ""; wished.add(sendText(WISH)); nyShow(); };
    $(".ny-no", at).onclick = () => { localStorage.setItem("eo-ny27-no", [...no, c.id].filter(Boolean).join(",")); at.innerHTML = ""; };
  }
  // the celebration over the whole screen, about 6 seconds, then the chat; a tap ends it. m = the greeting (none: sent now).
  // A phone set to less movement shows it as a still picture.
  function nyShow(m) {
    if (!$(".chat-panel.open")) return;
    $(".ny-show")?.remove();
    const c = CH.contacts.find((x) => x.id === CH.other), mine = !m || m.sender_id === meId(), still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const el = document.createElement("div");
    el.className = "ny-show";
    el.innerHTML = `<canvas></canvas><i class="xm-lights" aria-hidden="true"></i><div role="status"><span>Happy New Year</span><b>2027</b><p>${esc(WISH.replace(/^.*?2027!\s*/, ""))}</p>${c ? `<small>${mine ? "To" : "From"} <strong>${esc(c.full_name || "")}</strong></small>` : ""}</div>`;
    document.body.appendChild(el);
    let over = false;
    const end = () => { if (over) return; over = true; el.classList.add("out"); setTimeout(() => el.remove(), 500); };
    el.onclick = end;
    setTimeout(end, 6000);
    const cv = $("canvas", el), g = cv.getContext("2d"), W = el.clientWidth, H = el.clientHeight, k = Math.min(2, window.devicePixelRatio || 1);
    cv.width = W * k; cv.height = H * k; g.scale(k, k); g.lineCap = "round"; g.lineWidth = 2.5;
    const colors = ["#ffd45c", "#ff7d8e", "#6ea2ff", "#7be3a4", "#ffffff"], R = Math.min(W, H) * 0.4;
    // each firework: when it bursts (seconds), where, its colour and its sparks (direction and reach)
    const shots = [[0.5, 0.25, 0.22], [0.95, 0.76, 0.17], [1.5, 0.5, 0.12], [1.95, 0.16, 0.74], [2.3, 0.84, 0.7], [2.8, 0.3, 0.17], [3.15, 0.72, 0.24], [3.5, 0.5, 0.84], [3.9, 0.2, 0.2], [4.2, 0.8, 0.16], [4.5, 0.18, 0.8], [4.8, 0.82, 0.78]].map(([t, x, y], i) => ({
      t, x: x * W, y: y * H, c: colors[i % colors.length], sparks: Array.from({ length: 34 }, (_, n) => ({ a: (n / 34) * Math.PI * 2, r: R * (n % 2 ? 0.62 : 1) * (0.88 + Math.random() * 0.24) })) }));
    // confetti: small papers that fall and turn, all through it
    const bits = Array.from({ length: 70 }, (_, i) => ({ x: Math.random() * W, y: -20 - Math.random() * H * 1.1, v: H * (0.2 + Math.random() * 0.16), s: 5 + Math.random() * 5, w: Math.random() * 6, c: colors[i % colors.length] }));
    const t0 = window.performance.now();
    (function draw(now) {
      if (!el.isConnected) return;
      const t = still ? 2.6 : (now - t0) / 1000;
      g.clearRect(0, 0, W, H);
      for (const b of bits) {
        const y = b.y + b.v * t;
        if (y < -20 || y > H) continue;
        g.globalAlpha = 0.85; g.fillStyle = b.c;
        g.fillRect(b.x + Math.sin(t * 1.6 + b.w) * 14, y, b.s * Math.abs(Math.cos(t * 4 + b.w)) + 1, b.s * 1.4);
      }
      for (const s of shots) {
        const up = t - s.t + 0.45, d = (t - s.t) / 1.5;
        g.strokeStyle = s.c;
        if (up > 0 && d < 0) { // the rocket
          const p = up / 0.45, y = H + (s.y - H) * (1 - (1 - p) ** 2);
          g.globalAlpha = 0.9; g.beginPath(); g.moveTo(s.x, y); g.lineTo(s.x, y + 18); g.stroke();
        } else if (d >= 0 && d < 1) {
          const out = 1 - (1 - d) ** 3, tail = 1 - (1 - Math.max(0, d - 0.1)) ** 3, fall = 46 * d * d;
          g.globalAlpha = 1 - d * d; g.beginPath();
          for (const p of s.sparks) { const x = Math.cos(p.a) * p.r, y = Math.sin(p.a) * p.r; g.moveTo(s.x + x * tail, s.y + y * tail + fall); g.lineTo(s.x + x * out, s.y + y * out + fall); }
          g.stroke();
        }
      }
      if (!still) requestAnimationFrame(draw);
    })(t0);
  }

  // one emoji to three alone: shown big, without a bubble
  const BIG = /^(?:\p{Extended_Pictographic}[\u{1F3FB}-\u{1F3FF}\uFE0F]*(?:\u200D\p{Extended_Pictographic}\uFE0F?)*\s?){1,3}$/u;
  // a written message shows at once and is saved behind it, one after another in the order they were written. Its id is made
  // here, so sending again after a lost answer can never save it twice.
  function sendText(text) {
    const other = CH.other, body = String(text || "").trim();
    if (!other || other === "__portal" || !body || !$("#cvMsgs")) return;
    const m = { id: E.uuid(), sender_id: meId(), recipient_id: other, body, created_at: new Date().toISOString(), read_at: null, wait: "sending" };
    CH.msgs.push(m);
    renderMessages(true);
    postText(m);
    return m.id;
  }
  function postText(m) {
    CH.sending = CH.sending.then(async () => {
      let data = null, error = null;
      try { ({ data, error } = await sb.from("messages").insert({ id: m.id, recipient_id: m.recipient_id, body: m.body }).select().single()); } catch (e) { error = e; }
      const here = CH.other === m.recipient_id;
      if (error && error.code !== "23505") { m.wait = "failed"; if (here) renderMessages(); return fail(error, "Could not send the message"); }
      const i = CH.msgs.indexOf(m);
      if (i >= 0) { CH.msgs[i] = data || { ...m, wait: "" }; CH.msgs.sort(inOrder); }
      if (here) await renderMessages();
      loadContacts();
    }).catch((e) => console.error(e));
  }
  async function sendMessage(file) {
    const other = CH.other, input = $("#cvText"); if (!other || !input) return;
    if (!file) { const body = input.value; input.value = ""; $("#cvForm").classList.remove("has"); return sendText(body); }
    if (CH.busy) return;
    CH.busy = true; CH.upTo = other;
    renderMessages(true);
    try {
      if (file.size > 25 * 1024 * 1024) return toast("This file is too big. Files up to 25 MB can be sent.", true);
      const f = /^audio\//.test(file.type) ? file : await E.slimFile(file, "photo");
      const path = `chat/${E.uuid()}/${f.name.replace(/[^\w.\-]+/g, "_")}`;
      const up = await sb.storage.from("records").upload(path, f, { contentType: f.type || "application/octet-stream" });
      if (up.error) return fail(up.error, "Could not send the file");
      const { error } = await sb.from("messages").insert({ recipient_id: other, file_path: path, file_name: file.name, file_mime: f.type || "application/octet-stream" });
      if (error) return fail(error, "Could not send the message");
      if (CH.other !== other || !input.isConnected) return;
      CH.upTo = null;
      await loadMessages(false);
      const box = $("#cvMsgs"); if (box) box.scrollTop = box.scrollHeight; // a message just sent is always in view
    } catch (error) {
      fail(error, "Could not send the message");
    } finally {
      CH.busy = false;
      if (CH.upTo) { CH.upTo = null; renderMessages(); }
    }
  }
  // ======================================================================
  // 3.99.724: VOICE MESSAGES. Tap the microphone, speak, then tap Send (the bin cancels). Up to 2 minutes; at 2:00 it
  // is sent by itself. The recording is a file in the chat like a photo (records/chat/...), so nothing new is needed
  // in the database; SQL 251 only makes the phone alert say "Voice message". It plays with the ▶ button in the chat,
  // and keeps playing when a new message comes in.
  // ======================================================================
  const VOICE_MAX = 120;
  const REC = { mr: null, chunks: [], t0: 0, timer: null, stream: null, cancel: false, other: null, starting: false };
  const voiceType = () => ["audio/webm;codecs=opus", "audio/mp4", "audio/ogg;codecs=opus", "audio/webm", "audio/aac"].find((t) => window.MediaRecorder?.isTypeSupported?.(t)) || "";
  const mmss = (sec) => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, "0")}`;
  async function startVoice() {
    if (REC.mr || REC.starting || CH.busy) return;
    if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) return toast("This browser cannot record voice. Update the browser, or use the EMON OVERRUNS app.", true);
    const other = CH.other;
    REC.starting = true;
    let stream;
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } }); }
    catch (e) { return toast(/NotAllowed|Permission|Security/i.test(e?.name || "") ? "Allow the microphone for EMON OVERRUNS (in the browser or phone settings) to send voice messages." : "The microphone could not start. Is another app using it?", true); }
    finally { REC.starting = false; }
    const form = $("#cvForm");
    if (!form || CH.other !== other) { stream.getTracks().forEach((t) => t.stop()); return; }
    let mr;
    try { const type = voiceType(); mr = new MediaRecorder(stream, type ? { mimeType: type, audioBitsPerSecond: 32000 } : undefined); }
    catch (e) { stream.getTracks().forEach((t) => t.stop()); return toast("This browser cannot record voice.", true); }
    stopPlaying();
    Object.assign(REC, { mr, chunks: [], t0: Date.now(), stream, cancel: false, other });
    mr.ondataavailable = (e) => { if (e.data?.size) REC.chunks.push(e.data); };
    mr.onstop = finishVoice;
    mr.start(1000);
    form.classList.add("rec");
    const t = $(".cv-rec-t", form);
    REC.timer = setInterval(() => {
      const sec = (Date.now() - REC.t0) / 1000;
      if (t.isConnected) t.textContent = mmss(sec);
      if (sec >= VOICE_MAX) stopVoice(false);
    }, 250);
  }
  // cancel = true: the recording is thrown away
  function stopVoice(cancel) {
    if (!REC.mr) return;
    REC.cancel = cancel;
    clearInterval(REC.timer);
    try { if (REC.mr.state !== "inactive") REC.mr.stop(); else finishVoice(); } catch (e) { finishVoice(); }
  }
  async function finishVoice() {
    const { mr, chunks, t0, stream, cancel, other } = REC;
    if (!mr) return;
    Object.assign(REC, { mr: null, chunks: [], stream: null });
    clearInterval(REC.timer);
    stream?.getTracks().forEach((t) => t.stop());
    $("#cvForm")?.classList.remove("rec");
    const tEl = $("#cvForm .cv-rec-t"); if (tEl) tEl.textContent = "0:00";
    if (cancel) return;
    const sec = Math.min(VOICE_MAX, Math.round((Date.now() - t0) / 1000));
    if (sec < 1 || !chunks.length) return toast("The voice message was too short. Tap the microphone and speak, then tap Send.", true);
    if (CH.other !== other) return;
    const type = (mr.mimeType || chunks[0].type || "audio/webm").split(";")[0];
    const ext = /mp4|aac|m4a/.test(type) ? "m4a" : /ogg/.test(type) ? "ogg" : "webm";
    const file = new File([new Blob(chunks, { type })], `Voice message (${mmss(sec)}).${ext}`, { type });
    await sendMessage(file);
  }
  // the bubble: ▶, a bar, the length (the length is in the file's name, as some phones do not tell it)
  function voiceBubble(m, url) {
    const k = /\((\d+):(\d\d)\)/.exec(m.file_name || ""), sec = k ? +k[1] * 60 + +k[2] : 0;
    return `<div class="cv-voice" data-voice="${esc(m.id)}" data-src="${esc(url)}" data-sec="${sec}"><button type="button" class="cv-play" aria-label="Play the voice message">${ic("play")}</button>
      <span class="cv-bar" aria-hidden="true"><i></i></span><span class="cv-dur">${sec ? mmss(sec) : ic("mic")}</span></div>`;
  }
  const VO = { a: null, mid: null };
  function stopPlaying() { if (VO.a) { VO.a.pause(); VO.a.src = ""; } VO.a = null; VO.mid = null; voiceUi(); }
  function voiceLen(v) { const d = VO.a && isFinite(VO.a.duration) && VO.a.duration > 0 ? VO.a.duration : 0; return d || +v.dataset.sec || 0; }
  function voiceUi() {
    $$("#cvMsgs .cv-voice").forEach((v) => {
      const mine = VO.a && v.dataset.voice === VO.mid, on = mine && !VO.a.paused, len = voiceLen(v);
      v.classList.toggle("on", Boolean(on));
      const b = $(".cv-play", v); if (b.dataset.on !== String(Boolean(on))) { b.dataset.on = String(Boolean(on)); b.innerHTML = ic(on ? "pause" : "play"); b.setAttribute("aria-label", on ? "Pause" : "Play the voice message"); }
      const at = mine ? VO.a.currentTime : 0;
      $(".cv-bar i", v).style.width = `${len ? Math.min(100, (at / len) * 100) : 0}%`;
      if (len) $(".cv-dur", v).textContent = mine && at > 0 ? mmss(at) : mmss(len);
    });
  }
  function playVoice(v) {
    if (REC.mr) return;
    if (VO.a && VO.mid === v.dataset.voice) { if (VO.a.paused) VO.a.play().catch(() => {}); else VO.a.pause(); return voiceUi(); }
    if (!v.dataset.src) return toast("The voice message is still loading. Try again in a moment.", true);
    stopPlaying();
    const a = new Audio(v.dataset.src);
    VO.a = a; VO.mid = v.dataset.voice;
    a.ontimeupdate = a.onplay = a.onpause = a.onloadedmetadata = voiceUi;
    a.onended = () => { if (VO.a === a) { a.currentTime = 0; a.pause(); } voiceUi(); };
    a.onerror = () => { if (VO.a !== a) return; stopPlaying(); toast("This voice message could not be played on this device.", true); };
    a.play().catch(() => {});
    voiceUi();
  }
  function seekVoice(v, e) {
    if (!VO.a || VO.mid !== v.dataset.voice) return playVoice(v);
    const r = $(".cv-bar", v).getBoundingClientRect(), len = voiceLen(v);
    if (len && r.width) { VO.a.currentTime = Math.max(0, Math.min(len - 0.1, ((e.clientX - r.left) / r.width) * len)); voiceUi(); }
  }
  // 3.31: "Seen" shows by itself when the other person reads a message (not only after opening the chat again)
  async function refreshSeen() {
    const other = CH.other, me = meId(), ids = CH.msgs.filter((m) => m.sender_id === me && !m.read_at && !m.wait).map((m) => m.id);
    if (!ids.length) return;
    const { data } = await sb.from("messages").select("id, read_at").in("id", ids).not("read_at", "is", null);
    if (!data?.length || other !== CH.other) return;
    data.forEach((r) => { const m = CH.msgs.find((x) => x.id === r.id); if (m) m.read_at = r.read_at; });
    await renderMessages();
  }
  async function pollChat() {
    if (!$(".chat-panel") || document.visibilityState !== "visible") return;
    CH.tick++;
    if (CH.other === "__portal") await loadPortalChat();
    else if (CH.other) { await loadMessages(false); await refreshSeen(); }
    if (CH.tick % 4 === 0) loadContacts();
  }

  Object.assign(E, { ledgerSave, showVal, recordTools, bindRecordTools, correctRecord, fieldLabel, openChat, closeChat, signedMap, lightbox });
})();
