/* EMON OVERRUNS — business modules:
   Dashboard, 1 Customer (profile, statement of account), 2 Invoice, 3 Payment, 4 Credit Memo,
   global search, My Profile and Company Logo. Uses helpers shared by app.js through window.EO. */
(function () {
  "use strict";
  const E = window.EO;
  const { sb, S, C, esc, peso, isoToday, isoDay, mdy, monthText, stamp, $, $$, isAdmin, isStaff, pill, toast, fail, words, ic, busy, num, fullName, qtyText } = E;
  const V = (window.EO_VIEWS = window.EO_VIEWS || {});

  const METHOD = { cash: "Cash", bank_transfer: "Bank Transfer", online_transfer: "Online Transfer", deposit: "Bank Deposit" };
  const DEFECT = { fabric_damage: "Fabric Damage (Tears, Holes)", color_issue: "Color Issue", wrong_box: "Wrong Box Delivered", wrong_bundle: "Wrong Bundle", other: "Other" };
  const ACTION = { replacement: "Replacement / Exchange", refund: "Full Refund Transfer", credit: "Credit", discount: "Discount" };
  // 3.19: how the money goes back to the customer. Only an ACCOUNT CREDIT is taken off the balance (credit_memos.off_balance);
  // BANK TRANSFER and CASH are handed back like a refund. Old memos (no choice saved) are account credit.
  const SETTLE = { account_credit: "Account Credit", bank_transfer: "Bank Transfer", cash: "Cash" };
  const settleOf = (m) => (m.requested_action === "replacement" ? null : m.settle_by || (m.requested_action === "refund" ? null : "account_credit"));
  const offBalance = (m) => ["credit", "discount"].includes(m.requested_action) && (m.settle_by || "account_credit") === "account_credit";
  // The customer's QR code is the Public ID key itself, like a crypto wallet address.
  const custQr = (c) => (c.uid ? `EMONUID|${String(c.uid).replace(/\D/g, "")}` : c.public_id || c.account_no); // 3.99.451: the QR holds the UID (SQL 183)
  const cleanQ = (q) => String(q || "").replace(/[,%()*\\]/g, " ").trim();
  const myName = () => S.profile.full_name || S.session.user.email;
  // randomUUID needs a secure context; fall back to getRandomValues elsewhere.
  const uuid = () => (crypto.randomUUID ? crypto.randomUUID()
    : "10000000-1000-4000-8000-100000000000".replace(/[018]/g, (d) => (d ^ (crypto.getRandomValues(new Uint8Array(1))[0] & (15 >> (d / 4)))).toString(16)));
  // Edit / Delete (Director) buttons and the corrections box (modules3.js).
  const tools = (...a) => (E.recordTools ? E.recordTools(...a) : "");
  const bindTools = (root) => E.bindRecordTools && E.bindRecordTools(root);

  // ---------- files (records bucket + attachments table) ----------
  // Uploaded files are renamed automatically from the record number and what they are,
  // e.g. "INV-202610-0001 Signed Copy" — no file extension is shown.
  const OWNER_NO = {
    customer: ["customers", "account_no"], invoice: ["customer_invoices", "invoice_no"], payment: ["payments_received", "receipt_no"],
    credit_memo: ["credit_memos", "memo_no"], employee: ["employees", "employee_no"], resolution: ["resolutions", "resolution_no"],
    project: ["projects", "project_no"], project_payment: ["project_payments", "payment_no"],
    supplier: ["suppliers", "supplier_no"], supplier_payment: ["supplier_payments", "payment_no"], statement: ["statements", "statement_no"],
    job_application: ["job_applications", "application_no"], payslip: ["payslips", "payslip_no"], order_letter: ["order_letters", "order_no"],
    pay_company: ["pay_companies", "name"], pay_account: ["pay_accounts", "account_name"], pay_voucher: ["pay_vouchers", "voucher_no"],
    stock_bill: ["stock_bills", "bill_no"],
    outlet: ["outlets", "code"], outlet_sales: ["outlet_sales", "sale_date"], outlet_expense: ["outlet_expenses", "exp_date"], office_expense: ["office_expenses", "exp_no"] // 3.99.116
  };
  async function ownerNo(ownerType, ownerId) {
    // a sales report line's file: the e-bill number and the receipt number, e.g. "MF-2026-0001 PN-55"
    if (ownerType === "stock_bill_entry") {
      const { data } = await sb.from("stock_bill_entries").select("receipt_no, stock_bills(bill_no)").eq("id", ownerId).maybeSingle();
      return [data?.stock_bills?.bill_no, data?.receipt_no].filter(Boolean).join(" ");
    }
    const m = OWNER_NO[ownerType];
    if (!m) return "";
    const { data } = await sb.from(m[0]).select(m[1]).eq("id", ownerId).maybeSingle();
    return data?.[m[1]] || "";
  }
  const extOf = (f) => { const m = /\.([a-z0-9]{1,5})$/i.exec(f.name || ""); return m ? m[1].toLowerCase() : (f.type || "").split("/")[1] || "bin"; };
  const slug = (t) => String(t).replace(/[^\w\-]+/g, "_");
  const KIND = {
    photo: "Profile Photo", requirement: "Requirement", signed_form: "Signed Copy", receipt: "Payment Receipt", delivery_receipt: "Delivery Receipt",
    purchase_order: "Lot Purchase", proof: "Proof", application: "Application Form", signature: "Signature Form", report: "Report", approval: "Approved Document", other: "Other", valid_id: "Valid ID",
    bill: "E-Bill Copy", shipping_bill: "Shipping Fee Receipt", sales_report: "Sales Report", contract: "Contract of Lease"
  };
  async function autoName(ownerType, ownerId, kind, extraIndex = 0) {
    const [no, existing] = await Promise.all([
      ownerNo(ownerType, ownerId),
      sb.from("attachments").select("id", { count: "exact", head: true }).eq("owner_type", ownerType).eq("owner_id", ownerId).eq("kind", kind)
    ]);
    const n = (existing.count || 0) + extraIndex + 1;
    const label = kind === "signed_form" ? (["customer", "job_application"].includes(ownerType) ? "Signed Application Form" : "Signed Copy") : (KIND[kind] || "File");
    return `${no ? no + " " : ""}${label}${n > 1 ? " " + n : ""}`;
  }
  // Returns the number of files that could not be saved (3.35: a file that fails in any way counts; it never stops the rest).
  // 3.62: the names are given first, then up to 3 files go up at once; a bar at the bottom shows how far the upload is.
  const upBar = (() => {
    let el = null, hideT = 0;
    return {
      show(done, total, what) {
        clearTimeout(hideT);
        if (!el) { el = document.createElement("div"); el.className = "up-prog"; el.setAttribute("role", "status"); document.body.appendChild(el); }
        el.innerHTML = `<span class="up-ic">${ic("upload")}</span><div class="up-txt"><b>${done < total ? `Uploading ${Math.min(done + 1, total)} of ${total}` : `Uploaded ${total} file${total === 1 ? "" : "s"}`}</b><small>${esc(what || "")}</small><i class="up-bar"><i style="width:${Math.round((done / total) * 100)}%"></i></i></div>`;
        el.classList.toggle("done", done >= total);
        requestAnimationFrame(() => el && el.classList.add("on"));
      },
      hide(ms = 1400) { clearTimeout(hideT); hideT = setTimeout(() => { if (el) { el.classList.remove("on"); const e0 = el; el = null; setTimeout(() => e0.remove(), 400); } }, ms); }
    };
  })();
  async function uploadRecords(ownerType, ownerId, kind, files, name = "") { // name: the file's own name (else made from the record)
    let failed = 0, done = 0;
    const list = [];
    for (const raw of files) { if (raw.size > 50 * 1024 * 1024) { failed++; toast("A file larger than 50 MB was skipped.", true); } else list.push(raw); }
    if (!list.length) return failed;
    upBar.show(0, list.length, "Getting the files ready…");
    // the names in order (FILE, FILE 2, FILE 3 …) before anything goes up
    const names = [];
    for (let i = 0; i < list.length; i++) names.push(name ? `${name}${i ? ` ${i + 1}` : ""}` : await autoName(ownerType, ownerId, kind, i).catch(() => `File ${Date.now()}_${i}`));
    const one = async (raw, i) => {
      try {
        const f = await E.slimFile(raw); // 2.2.2: a smaller picture, still clear in print; every document in colour
        const path = `${ownerType}/${ownerId}/${slug(names[i])}_${Date.now()}_${i}.${extOf(f)}`;
        const up = await sb.storage.from("records").upload(path, f, { contentType: f.type || "application/octet-stream" });
        if (up.error) { failed++; console.error(up.error); return; }
        const ins = await sb.from("attachments").insert({ owner_type: ownerType, owner_id: ownerId, kind, storage_path: path, file_name: names[i], mime: f.type, size: f.size });
        if (ins.error) { failed++; console.error(ins.error); sb.storage.from("records").remove([path]).catch(() => {}); }
      } catch (e) { failed++; console.error(e); }
      finally { done++; upBar.show(done, list.length, names[i]); }
    };
    let next = 0;
    await Promise.all(Array.from({ length: Math.min(3, list.length) }, async () => { while (next < list.length) { const i = next++; await one(list[i], i); } }));
    upBar.hide(failed ? 300 : 1400);
    return failed;
  }
  async function signedUrl(path, secs = 600, bucket = "records") {
    const { data, error } = await sb.storage.from(bucket).createSignedUrl(path, secs);
    if (error) { console.error(error); return ""; }
    return data.signedUrl;
  }
  async function attachmentsOf(ownerType, ownerId) {
    const { data } = await sb.from("attachments").select("*").eq("owner_type", ownerType).eq("owner_id", ownerId).order("created_at", { ascending: false });
    // 2.7.3: a paper copy update that waits for the Director is kept apart (att.pending) until it is approved
    const all = data || [], att = all.filter((a) => !a.pending);
    att.pending = all.filter((a) => a.pending);
    return att;
  }
  // A wrong upload can be removed in its first 24 hours, by the person who uploaded it or the Director. After that every
  // file is kept (3.99.863, SQL 353). The removal is written in the record's history.
  const canRemove = (f) => !!f && Date.now() - new Date(f.created_at).getTime() < 864e5 && (isAdmin() || (S.profile?.status === "active" && f.uploaded_by === S.profile?.id));
  const rmBtn = (f) => canRemove(f) ? `<button type="button" class="btn danger small ico" data-rm="${esc(f.id)}" data-path="${esc(f.storage_path)}" data-name="${esc(f.file_name)}" title="Remove" aria-label="Remove ${esc(f.file_name)}">${ic("trash")}</button>` : "";
  async function removeFile(b) {
    const ok = await E.confirmBox(`Remove <b>${esc(b.dataset.name)}</b>? You can upload the correct file again afterwards.`, { title: "Remove File", ok: "Remove", danger: true });
    if (!ok) return;
    const { data: path, error } = await sb.rpc("remove_attachment", { p_id: b.dataset.rm });
    if (error) return fail(error, "Could not remove the file");
    const rm = await sb.storage.from("records").remove([path || b.dataset.path]);
    if (rm.error) console.error(rm.error);
    toast("File removed. You can upload the correct file now.");
    E.route();
  }
  // 3.99.622: each file a row with a small picture (or its type), the whole row opens it; Remove stays apart
  function filesHtml(list, empty = "No files uploaded.", more = null) { // more(f): a line under the name
    if (!list.length) return `<div class="empty small">${esc(empty)}</div>`;
    return `<div class="filelist">${list.map((f) => `<div class="file"><button type="button" class="f-open" data-open="${esc(f.storage_path)}" data-mime="${esc(f.mime || "")}" data-name="${esc(f.file_name)}" aria-label="View ${esc(f.file_name)}">
      <span class="f-th${isImage(f) ? " pic" : ""}" data-th="${isImage(f) ? esc(f.storage_path) : ""}">${ic(isImage(f) ? "image" : "doc")}</span>
      <span class="f-t"><span class="kind">${esc(KIND[f.kind] || f.kind)}</span><span class="fname">${esc(f.file_name)}</span>${more ? more(f) : ""}</span>${ic("eye")}</button>
      ${canRemove(f) ? `<span class="fbtns">${rmBtn(f)}</span>` : ""}</div>`).join("")}</div>`;
  }
  const THUMBS = new Map();
  async function fillThumbs(root) {
    const els = $$("[data-th]", root).filter((x) => x.dataset.th);
    const need = [...new Set(els.map((x) => x.dataset.th).filter((p) => !THUMBS.has(p)))];
    if (need.length) {
      const r = await Promise.resolve(sb.storage.from("records").createSignedUrls(need, 900)).catch(() => null);
      (r?.data || []).forEach((x) => { if (x.signedUrl && x.path) THUMBS.set(x.path, x.signedUrl); });
    }
    els.forEach((x) => { const u = THUMBS.get(x.dataset.th); if (u && !x.querySelector("img")) { const i = new Image(); i.alt = ""; i.loading = "lazy"; i.decoding = "async"; i.onload = () => x.classList.add("on"); i.src = u; x.appendChild(i); } });
  }
  function bindFiles(root) {
    const btns = $$("[data-open]", root);
    const seen = new Map(); // one entry per file (a page may hold the same list twice)
    btns.forEach((b) => { if (!seen.has(b.dataset.open)) seen.set(b.dataset.open, { storage_path: b.dataset.open, mime: b.dataset.mime, file_name: b.dataset.name }); });
    const list = [...seen.values()];
    btns.forEach((b) => (b.onclick = () => viewFile(seen.get(b.dataset.open), list)));
    $$("[data-rm]", root).forEach((b) => (b.onclick = () => removeFile(b)));
    fillThumbs(root);
  }
  const isImage = (f) => /^image\//.test(f.mime || "") || /\.(png|jpe?g|gif|webp|heic|bmp)$/i.test(f.storage_path || "");
  // In-page preview of an uploaded file (image or PDF).
  // 3.99.622: easy to see with few taps: the picture fits the screen, pinch or double tap to zoom; a PDF is drawn as clear
  // pages here (a phone shows a PDF frame blank); with more files: swipe or the arrows for the next one; icon buttons
  // only: the file is shown only, with no Open, Download or Print (a signed paper of which only a true copy is printed)
  async function viewFile(f, list = null, only = false) {
    if (!f) return;
    list = list && list.length > 1 ? list : [f];
    let at = Math.max(0, list.findIndex((x) => x.storage_path === f.storage_path));
    const btn = (attr, icon, label, cls = "") => `<button type="button" class="btn small ico ${cls}" ${attr} title="${label}" aria-label="${label}">${ic(icon)}</button>`;
    const m = E.modal(f.file_name || "File", `<div class="viewer-body vw2" id="vwBody"></div>`,
      `<div class="vw-bar">${list.length > 1 ? `<div class="vw-nav">${btn("data-prev", "back", "Previous file")}<b id="vwN"></b>${btn("data-next", "next", "Next file")}</div>` : ""}
        <div class="vw-tools">${btn('data-z="-"', "minus", "Zoom out")}<b id="vwPct">Fit</b>${btn('data-z="+"', "plus", "Zoom in")}${btn("data-rot", "rotate", "Rotate", "vw-rot")}</div>
        <div class="vw-act"${only ? " hidden" : ""}><a class="btn small ico" id="vwOpen" target="_blank" rel="noopener" title="Open in a new tab" aria-label="Open in a new tab">${ic("newtab")}</a><a class="btn small ico" id="vwDl" rel="noopener" title="Download" aria-label="Download">${ic("download")}</a>${btn("data-print", "print", "Print")}</div></div>`,
      { wide: true, cls: "viewer" });
    const body = $("#vwBody", m.el), pct = $("#vwPct", m.el), title = $(".wtitle span", m.el);
    let cur = null, zs = 1, rot = 0, isPdf = false, url = "", pdfTask = null, seq = 0;
    const target = () => $("#vwImg, #vwPdf", body);
    const fitW = () => { const t = target(); if (!t) return 0; if (t.id === "vwPdf") return body.clientWidth - 16;
      return Math.min(body.clientWidth - 16, (body.clientHeight - 16) * (t.naturalWidth / Math.max(1, t.naturalHeight))); };
    const draw = () => {
      const t = target(); if (!t) return;
      zs = Math.max(1, Math.min(5, zs));
      t.classList.toggle("zoomed", zs > 1.01); body.classList.toggle("zm", zs > 1.01 || t.id === "vwPdf");
      t.style.width = zs > 1.01 || t.id === "vwPdf" ? `${Math.round(fitW() * zs)}px` : "";
      t.style.transform = rot ? `rotate(${rot}deg)` : "";
      pct.textContent = zs > 1.01 ? `${Math.round(zs * 100)}%` : "Fit";
    };
    const zoomAt = (nz, cx, cy) => { // keep the point under the fingers in place
      const r = body.getBoundingClientRect(), px = body.scrollLeft + cx - r.left, py = body.scrollTop + cy - r.top, k = Math.max(1, Math.min(5, nz)) / zs;
      zs = nz; draw(); body.scrollLeft = px * k - (cx - r.left); body.scrollTop = py * k - (cy - r.top);
    };
    async function pdfPages(my) {
      const box = $("#vwPdf", body);
      try {
        const data = await (await fetch(url)).arrayBuffer(); if (my !== seq) return;
        pdfTask = await E.openPdf(data);
        const doc = await pdfTask.promise; box.innerHTML = "";
        const w = Math.min(2400, Math.max(900, (body.clientWidth || 800) * (window.devicePixelRatio || 1) * 1.6));
        for (let n = 1; n <= Math.min(doc.numPages, 60); n++) {
          if (my !== seq) return;
          const page = await doc.getPage(n), vp = page.getViewport({ scale: w / page.getViewport({ scale: 1 }).width });
          const c = document.createElement("canvas"); c.width = Math.ceil(vp.width); c.height = Math.ceil(vp.height);
          box.appendChild(c);
          await page.render({ canvasContext: c.getContext("2d"), viewport: vp }).promise;
        }
      } catch (e) { console.error(e); if (my === seq) box.innerHTML = `<iframe src="${esc(url)}" title="PDF"></iframe>`; }
    }
    async function load(i) {
      const my = ++seq; at = (i + list.length) % list.length; cur = list[at]; zs = 1; rot = 0;
      if (pdfTask) { pdfTask.destroy?.(); pdfTask = null; }
      title.textContent = cur.file_name || "File";
      if ($("#vwN", m.el)) $("#vwN", m.el).textContent = `${at + 1} / ${list.length}`;
      body.innerHTML = `<div class="spin"></div>`;
      const ext = (/\.[a-z0-9]{2,5}$/i.exec(cur.storage_path || "") || [""])[0];
      const [u, dl] = await Promise.all([
        signedUrl(cur.storage_path, 900, cur.bucket),
        sb.storage.from(cur.bucket || "records").createSignedUrl(cur.storage_path, 900, { download: (cur.file_name || "file") + ext }).then((r) => r.data?.signedUrl || "", () => "")]);
      if (my !== seq) return;
      url = u;
      if (!url) { body.innerHTML = `<div class="empty">The file could not be opened.</div>`; return; }
      isPdf = /pdf/.test(cur.mime || "") || /\.pdf$/i.test(cur.storage_path || "");
      const img = isImage(cur);
      $("#vwOpen", m.el).href = url; $("#vwDl", m.el).href = dl || url;
      $("[data-print]", m.el).hidden = only || !(img || isPdf);
      $(".vw-tools", m.el).hidden = !(img || isPdf); $(".vw-rot", m.el).hidden = !img;
      body.innerHTML = img ? `<img id="vwImg" src="${esc(url)}" alt="${esc(cur.file_name || "")}" draggable="false">`
        : isPdf ? `<div id="vwPdf" class="vw-pdf"><div class="spin"></div></div>` : `<div class="empty">This file type cannot be shown here. Press ${ic("download")} to save it.</div>`;
      if (img) $("#vwImg", body).onload = draw;
      if (isPdf) { draw(); pdfPages(my); }
      draw();
    }
    $$("[data-z]", m.el).forEach((b) => (b.onclick = () => { zs = b.dataset.z === "+" ? zs * 1.5 : zs / 1.5; if (zs < 1.05) zs = 1; draw(); }));
    pct.onclick = () => { zs = 1; draw(); };
    $("[data-rot]", m.el).onclick = () => { rot = (rot + 90) % 360; draw(); };
    if ($("[data-prev]", m.el)) { $("[data-prev]", m.el).onclick = () => load(at - 1); $("[data-next]", m.el).onclick = () => load(at + 1); }
    // double tap / double click: zoom in there, again: back to fit
    let lastTap = 0;
    body.addEventListener("dblclick", (e) => { if (!target()) return; zoomAt(zs > 1.01 ? 1 : 2.5, e.clientX, e.clientY); });
    // two fingers: pinch zoom (only here: the page itself never zooms); one finger on the fitted picture: swipe for the
    // next / previous file. Touch events, so the browser cannot take the pinch away.
    let pinch = null, swipe = null;
    const gap = (t) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
    body.addEventListener("touchstart", (e) => {
      if (e.touches.length === 2) { pinch = { d: gap(e.touches), z: zs }; swipe = null; }
      else if (e.touches.length === 1 && zs <= 1.01) swipe = { x: e.touches[0].clientX, y: e.touches[0].clientY, t: Date.now() };
    }, { passive: true });
    body.addEventListener("touchmove", (e) => {
      if (!pinch || e.touches.length !== 2) return;
      e.preventDefault();
      zoomAt(pinch.z * gap(e.touches) / Math.max(1, pinch.d), (e.touches[0].clientX + e.touches[1].clientX) / 2, (e.touches[0].clientY + e.touches[1].clientY) / 2);
    }, { passive: false });
    body.addEventListener("touchend", (e) => {
      if (swipe && list.length > 1 && !pinch && !e.touches.length) { const c = e.changedTouches[0], dx = c.clientX - swipe.x, dy = c.clientY - swipe.y;
        if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5 && Date.now() - swipe.t < 700) { swipe = null; return load(at + (dx < 0 ? 1 : -1)); } }
      if (e.touches.length < 2) pinch = null; if (!e.touches.length) swipe = null;
    });
    // a mouse: drag sideways for the next file is not needed (arrows and the keyboard); the wheel with Ctrl zooms
    body.addEventListener("wheel", (e) => { if (!e.ctrlKey || !target()) return; e.preventDefault(); zoomAt(zs * (e.deltaY < 0 ? 1.15 : 1 / 1.15), e.clientX, e.clientY); }, { passive: false });
    body.addEventListener("touchend", (e) => { if (e.touches.length) return; const t = Date.now(); if (t - lastTap < 280 && target()) { e.preventDefault(); const c = e.changedTouches[0]; zoomAt(zs > 1.01 ? 1 : 2.5, c.clientX, c.clientY); lastTap = 0; } else lastTap = t; });
    const onKey = (e) => { if (!m.el.isConnected) return document.removeEventListener("keydown", onKey);
      if (e.key === "ArrowRight" && list.length > 1) load(at + 1); else if (e.key === "ArrowLeft" && list.length > 1) load(at - 1); };
    document.addEventListener("keydown", onKey);
    $("[data-print]", m.el).onclick = async (e) => {
      if (isPdf) return window.open(url, "_blank", "noopener");
      const b = e.currentTarget; b.disabled = true;
      try { // the picture as data, so the print preview (and its PDF) can draw it
        const blob = await (await fetch(url)).blob();
        const data = await new Promise((ok, bad) => { const r = new FileReader(); r.onload = () => ok(String(r.result)); r.onerror = bad; r.readAsDataURL(blob); });
        E.openPreview(cur.file_name || "Picture", [`<div class="vw-print"><img src="${esc(data)}" alt=""></div>`], { bare: true });
      } catch (_) { toast("The picture could not be prepared for printing. Press Download, then print it.", true); }
      b.disabled = false;
    };
    $(".wclose", m.el).addEventListener("click", () => { seq++; if (pdfTask) pdfTask.destroy?.(); });
    await load(at);
  }
  const latestSigned = (att, kind = "signed_form") => att.filter((a) => a.kind === kind).sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))[0];

  // ---------- signatures ----------
  // Everyone can upload their signature (My Profile): the Director's counts at once, anyone else's after the Director
  // approves it (User). A document the Director approves prints the Director's approved signature by itself.
  const SIG = { list: null, at: 0, wait: null, pics: new Map() };
  // A stored signature as a picture (a data URL, kept), so a print can show it at once.
  // 3.99.575: EMON HASAN's signature is the one uploaded in My Profile, printed in red ink (it can be changed any time).
  // 3.99.730: there is no fixed picture on the website any more: anyone could download it.
  const REDS = new Map();
  async function signaturePic(path, who = "") {
    const boss = isBoss(who) || (path && BOSS_PATHS.has(path));
    const pic = await plainPic(path);
    if (!boss || !pic) return pic;
    if (!REDS.has(path)) REDS.set(path, await redInk(pic));
    return REDS.get(path) || pic;
  }
  // a signature picture in the Director's red ink: the dark lines become red, the paper stays clear
  async function redInk(src) {
    try {
      const img = await new Promise((ok, bad) => { const i = new Image(); i.onload = () => ok(i); i.onerror = bad; i.src = src; });
      const c = document.createElement("canvas"); c.width = img.naturalWidth; c.height = img.naturalHeight;
      const g = c.getContext("2d"); g.drawImage(img, 0, 0);
      const d = g.getImageData(0, 0, c.width, c.height), px = d.data;
      for (let i = 0; i < px.length; i += 4) {
        const lum = 0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2];
        px[i + 3] = Math.round(px[i + 3] * Math.min(1, Math.max(0, (230 - lum) / 150)));
        px[i] = 227; px[i + 1] = 4; px[i + 2] = 4;
      }
      g.putImageData(d, 0, 0);
      return c.toDataURL("image/png");
    } catch { return ""; }
  }
  async function plainPic(path) {
    if (!path) return "";
    if (!SIG.pics.has(path)) {
      let pic = "";
      try {
        const u = await signedUrl(path, 300);
        const blob = u ? await (await fetch(u)).blob() : null;
        if (blob) pic = await new Promise((ok) => { const r = new FileReader(); r.onload = () => ok(String(r.result)); r.onerror = () => ok(""); r.readAsDataURL(blob); });
      } catch { pic = ""; }
      if (!/^data:image\//.test(pic)) return "";
      SIG.pics.set(path, pic);
    }
    return SIG.pics.get(path);
  }
  // 3.99.508: the signature EXACTLY as it was uploaded (the ID card): never the red signature in its place
  const RAWSIG = new Map();
  function uploadedSignature(path) {
    if (!path) return Promise.resolve("");
    if (!RAWSIG.has(path)) RAWSIG.set(path, (async () => {
      try {
        const u = await signedUrl(path, 300), blob = u ? await (await fetch(u)).blob() : null;
        const pic = blob ? await new Promise((ok) => { const r = new FileReader(); r.onload = () => ok(String(r.result)); r.onerror = () => ok(""); r.readAsDataURL(blob); }) : "";
        if (/^data:image\//.test(pic)) return pic;
      } catch { /* not loaded */ }
      RAWSIG.delete(path); return "";
    })());
    return RAWSIG.get(path);
  }
  // a Director's uploaded signature (by id or name), exactly as uploaded
  async function directorSignatureRaw(id, name) {
    await loadSignatures();
    const x = (SIG.list || []).find((d) => (id ? d.id === id : d.full_name === name));
    return x?.signature_path ? uploadedSignature(x.signature_path) : "";
  }
  // 3.99.482: EMON HASAN's own signature in red (from My Profile) stands wherever the Director's signature goes
  const BOSS_NAME = "EMON HASAN", BOSS_PATHS = new Set();
  let bossSign = ""; // the red signature printed now
  const isBoss = (name) => String(name || "").trim().toUpperCase() === BOSS_NAME;
  const bossPicOf = (id) => { const st = id && STAMPS.get(id); return bossSign && st && st.boss && isBoss(st.name) ? bossSign : ""; };
  // The Directors' approved signatures, loaded before a print (again after 5 minutes, or at once with force).
  // Two papers at the same time wait for the same answer, so none is made before the signature is there.
  async function loadSignatures(force = false) {
    if (!S.session || S.profile?.status !== "active") return [];
    if (SIG.wait && !force) return SIG.wait;
    if (!force && SIG.list && Date.now() - SIG.at < 5 * 60e3) return SIG.list;
    const run = readSignatures().finally(() => { if (SIG.wait === run) SIG.wait = null; });
    return (SIG.wait = run);
  }
  async function readSignatures() {
    const { data, error } = await sb.rpc("director_signatures");
    if (error) return SIG.list || []; // 3.35: not kept for 5 minutes, so the next print asks again
    SIG.list = data || []; SIG.at = Date.now();
    SIG.list.forEach((d) => { if (isBoss(d.full_name) && d.signature_path) BOSS_PATHS.add(d.signature_path); });
    await Promise.all([...SIG.list.map((x) => signaturePic(x.signature_path)), loadSigners(SIG.list.map((x) => x.id))]);
    const boss = SIG.list.find((d) => isBoss(d.full_name));
    bossSign = (boss?.signature_path && (await signaturePic(boss.signature_path, BOSS_NAME))) || "";
    if (boss?.signature_path && !bossSign) SIG.at = 0; // the picture did not come (weak internet): the next print asks again
    return SIG.list;
  }
  // 3.99.229: every employee has a STAMP, made by the system: name · position · EOID, in blue ink. The papers carry the
  // stamp of who prepared or approved them; a signature picture only goes on the ID card.
  // Loaded before a print. Needs 138_people_stamp.sql (before it: name and EOID only).
  const SIGNERS = new Set(), STAMPS = new Map(), SIGPICS = new Map();
  async function loadSigners(ids) {
    const want = [...new Set((ids || []).filter((x) => x && !SIGNERS.has(x)))];
    if (!want.length || !S.session) return;
    const put = (x) => { want.forEach((w) => SIGNERS.add(w)); if (x.employee_no) EOIDS.set(x.id, x.employee_no); STAMPS.set(x.id, { name: x.full_name || "", pos: x.position || (x.role && x.role !== "admin" ? E.personTitle?.(x.role) || "" : ""), eoid: x.employee_no || "", boss: x.role === "admin" }); }; // 3.99.241: the Director: only the employee profile's position
    // 3.99.232: an employee who issues a paper also signs it: their approved signature picture stands on the line
    const pics = sb.rpc("signatures_of", { p_ids: want }).then(async ({ data: sg }) => { await Promise.all((sg || []).map(async (x) => SIGPICS.set(x.id, await signaturePic(x.signature_path)))); }, () => {});
    const { data, error } = await sb.rpc("people_stamp", { p_ids: want }).then((r) => r, () => ({ error: true }));
    if (!error) { want.forEach((w) => SIGNERS.add(w)); (data || []).forEach(put); return pics; }
    await Promise.all([pics, sb.rpc("people_eoid", { p_ids: want }).then(({ data: ppl }) => (ppl || []).forEach(put), () => {})]);
  }
  const EOIDS = new Map(), eoidOf = (id) => (id && EOIDS.get(id)) || "";
  const stampOf = (id, name = "", pos = "", boss = false) => { const s = (id && STAMPS.get(id)) || {}; return { name: s.name || name, pos: s.pos || pos, eoid: s.eoid || eoidOf(id), boss: s.boss || boss }; };
  // 3.99.242: on papers the stamp is the name, the position (from the employee profile) and the EOID (no crown, no mark)
  const stampHtml = (s, cls = "") => (s && s.name ? `<span class="eo-stamp${s.boss ? " st-boss" : ""}${cls ? " " + cls : ""}"><b>${esc(String(s.name).toUpperCase())}</b>${s.eoid ? `<i>${esc(s.eoid)}</i>` : ""}${s.date ? `<small class="st-date">${esc(s.date)}</small>` : ""}</span>` : "");
  // on a paper: the blue words of who signs, under the line (never the signature picture; they sign by hand after printing)
  const sigMark = (sign) => (sign ? stampHtml(sign.stamp || (sign.name ? { name: sign.name } : null)) : "");
  // 3.99.219: the id of a Director by name (from the Directors' signatures list), e.g. to print EMON HASAN's EOID
  const directorId = (name) => ((SIG.list || []).find((d) => String(d.full_name || "").trim().toUpperCase() === String(name || "").trim().toUpperCase()) || {}).id || "";
  // the stamp rules: a paper the Director issues or approves: the Director's stamp only; a paper an employee issues: the
  // employee's stamp and the employee's signature
  const signerBy = (id) => { const s = id && STAMPS.get(id); return s && s.name ? { name: "", at: null, pic: bossPicOf(id) || SIGPICS.get(id) || "", stamp: stampOf(id) } : null; };
  const sigPicOf = (id) => bossPicOf(id) || (id && SIGPICS.get(id)) || "";
  // The approval of a document by the Director, for its print: the name, the date and the signature picture (empty
  // until the Director's signature is uploaded). id: the Director's id; without it the name is used.
  function approvedBy(id, name, at) {
    if (!id && !name) return null;
    const x = (SIG.list || []).find((d) => (id ? d.id === id : d.full_name === name)), nm = name || x?.full_name || "";
    const own = isBoss(nm) && bossSign ? bossSign : "";
    return { name: nm, at, pic: own || (x ? SIG.pics.get(x.signature_path) || "" : ""), dir: true, stamp: stampOf(id || x?.id, nm, "", true) };
  }
  // A photo of a signature made ready to print: the paper made clear, the edges cut off, at most 900 × 320.
  async function cleanSignature(file) {
    const url = URL.createObjectURL(file);
    try {
      const img = await new Promise((ok, bad) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => bad(new Error("This picture could not be read. Use a JPG or PNG photo.")); i.src = url; });
      const k = Math.min(1, 1600 / Math.max(img.naturalWidth, img.naturalHeight));
      const w = Math.max(1, Math.round(img.naturalWidth * k)), h = Math.max(1, Math.round(img.naturalHeight * k));
      const cv = document.createElement("canvas"); cv.width = w; cv.height = h;
      const cx = cv.getContext("2d", { willReadFrequently: true }); cx.drawImage(img, 0, 0, w, h);
      const d = cx.getImageData(0, 0, w, h), px = d.data, n = w * h, lum = new Float32Array(n);
      for (let i = 0; i < n; i++) lum[i] = (px[i * 4] * 299 + px[i * 4 + 1] * 587 + px[i * 4 + 2] * 114) / 1000;
      // the paper: a light value most of the picture has; ink is clearly darker than the paper
      const paper = Array.from(lum).sort((a, b) => a - b)[Math.floor(n * 0.6)];
      let x0 = w, y0 = h, x1 = -1, y1 = -1;
      for (let i = 0; i < n; i++) {
        const a = Math.max(0, Math.min(1, (paper - 25 - lum[i]) / 70));
        px[i * 4 + 3] = Math.round(a * 255);
        if (a > 0.35) { const x = i % w, y = (i / w) | 0; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
      }
      if (x1 < 0 || (x1 - x0) < 20 || (y1 - y0) < 8) throw new Error("No signature was found in this picture. Sign on white paper with dark ink and take a clear photo.");
      cx.putImageData(d, 0, 0);
      const pad = 10; x0 = Math.max(0, x0 - pad); y0 = Math.max(0, y0 - pad); x1 = Math.min(w - 1, x1 + pad); y1 = Math.min(h - 1, y1 + pad);
      const cw = x1 - x0 + 1, ch = y1 - y0 + 1, f = Math.min(1, 900 / cw, 320 / ch);
      const out = document.createElement("canvas"); out.width = Math.round(cw * f); out.height = Math.round(ch * f);
      out.getContext("2d").drawImage(cv, x0, y0, cw, ch, 0, 0, out.width, out.height);
      return await new Promise((ok) => out.toBlob(ok, "image/png"));
    } finally { URL.revokeObjectURL(url); }
  }

  // ---------- document cards ----------
  // One card per printable document. Until a signed copy is uploaded the card prints the system form;
  // once the signed copy is uploaded it replaces the form (the system form can no longer be printed here).
  // final (3.99.844, EMON HASAN: the payslip and the salary receipt): once the signed copy is there, no Scan, Upload or Replace, and the
  // original is not printed again: only a CERTIFIED TRUE COPY, on the Verification page (3.99.845). A wrong file is removed first.
  // fileName: the upload's name. row: only the buttons, for the row of a table.
  // kind: which upload counts as the signed copy ("approval" for an approved project document).
  // approved ({ name, at }): the Director approved the document. Its print carries the Director's signature, so there is
  // no signed copy to upload; a copy uploaded before the approval can still be opened.
  const DC = new Map();
  // Print, and round buttons for Download and View
  const paperAct = (key, printLabel = "Print") => `<button type="button" class="btn primary" data-dc-print="${esc(key)}" data-paper="print">${ic("print")} ${esc(printLabel)}</button><button type="button" class="btn ico" data-dc-print="${esc(key)}" data-paper="pdf" title="Download PDF" aria-label="Download PDF">${ic("download")}</button><button type="button" class="btn ico" data-dc-print="${esc(key)}" data-paper="view" title="View" aria-label="View">${ic("eye")}</button>`;
  function docCard({ key, title, sub = "", ownerType, ownerId, att, print, canUpload = isStaff(), printLabel = "Print", kind = "signed_form", uploadLabel = "Upload Signed Copy", copyName = "Signed copy", approved = null, tag = "", uploadKind = "", final = false, fileName = "", row = false, upOnly = false }) {
    const tg = tag ? `<span class="dc-tag">${esc(tag)}</span>` : "";
    DC.set(key, { att, print, kind: uploadKind || kind, copyName, plain: !!uploadKind, final, fileName }); // uploadKind: the upload goes with the system paper, it does not replace it
    const signed = latestSigned(att, kind);
    // 3.98: an approved document needs no upload; 3.99.726: the same card as every other paper, with who approved it
    if (approved) return `<div class="doccard signed">
      <div class="dc-ic">${ic("doc")}<span class="dc-ok">${ic("check")}</span></div>
      <div class="dc-main">${tg}<b>${esc(title)}</b><small>Approved${approved.name ? ` by ${esc(approved.name)}` : ""}${approved.at ? ` · ${mdy(approved.at)}` : ""}</small></div>
      <div class="dc-act">${paperAct(key)}${signed ? `<button type="button" class="btn" data-dc-view="${esc(key)}">${ic("eye")} ${esc(copyName)}</button>` : ""}</div></div>`;
    const upId = `dcUp_${key.replace(/\W/g, "_")}`;
    const mayUpload = signed ? isAdmin() && !final : canUpload;
    const act = `
        ${signed ? `<button type="button" class="btn primary" data-dc-view="${esc(key)}">${ic("eye")} View</button>${rmBtn(signed)}`
          : row ? `<button type="button" class="btn primary" data-dc-print="${esc(key)}">${ic("print")} ${esc(printLabel)}</button>` : upOnly ? "" : paperAct(key, printLabel)}
        ${mayUpload ? `<label class="btn${upOnly ? " primary" : ""}" for="${upId}">${ic("upload")} ${signed ? "Replace" : esc(uploadLabel)}</label>
          <input type="file" id="${upId}" hidden accept="image/*,application/pdf" data-save-now data-dc-up="${esc(key)}" data-owner="${esc(ownerType)}" data-id="${esc(ownerId)}">` : ""}`;
    if (row) return `<span class="dc-row">${act}</span>`;
    return `<div class="doccard${signed ? " signed" : ""}">
      <div class="dc-ic">${ic("doc")}${signed ? `<span class="dc-ok">${ic("check")}</span>` : ""}</div>
      <div class="dc-main">${tg}<b>${esc(title)}</b><small>${signed ? `${esc(copyName)} · uploaded ${mdy(signed.created_at)}` : esc(sub || "Print · Sign · Upload")}</small></div>
      <div class="dc-act">${act}
      </div></div>`;
  }
  // 2.6: a card for a paper copy (scanned or uploaded): View / Replace / Remove, or Add when there is none yet
  // kinds: the kinds of upload shown here (the newest one); a new upload is saved as kind.
  function copyCard({ key, title, sub = "", ownerType, ownerId, att, kind, kinds = [kind], canUpload = isStaff(), addLabel = "Upload", tag = "" }) {
    const shown = att.filter((a) => kinds.includes(a.kind));
    const f = [...shown].sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))[0];
    // 2.7.3: with a copy on file, a new scan or upload is an Update; an employee's Update waits for the Director
    const wait = (att.pending || []).filter((a) => kinds.includes(a.kind))[0];
    DC.set(key, { att: shown.map((a) => ({ ...a, kind })), kind, copyName: title, plain: true, update: !!f, wait });
    const upId = `dcUp_${key.replace(/\W/g, "_")}`;
    const mayUpdate = canUpload && !(wait && !isAdmin());
    // 3.35: in the Windows app Scan stands next to it, so a copy on file has Scan and Upload File (not two buttons named Update)
    const upText = f ? (window.EOApp?.scan ? "Upload File" : "Update") : addLabel;
    return `<div class="doccard${f ? " signed" : ""}">
      <div class="dc-ic">${ic("doc")}${f ? `<span class="dc-ok">${ic("check")}</span>` : ""}</div>
      <div class="dc-main">${tag ? `<span class="dc-tag">${esc(tag)}</span>` : ""}<b>${esc(title)}</b><small>${f ? `On file · uploaded ${mdy(f.created_at)}` : esc(sub || "Nothing uploaded yet")}</small>
        ${wait ? `<small class="dc-wait">${ic("clock")} Update waiting for EMON HASAN's approval · sent ${mdy(wait.created_at)}</small>` : ""}</div>
      <div class="dc-act">${f ? `<button type="button" class="btn primary" data-dc-view="${esc(key)}">${ic("eye")} View</button>${rmBtn(f)}` : ""}
        ${wait ? `<button type="button" class="btn" data-dc-viewp="${esc(key)}">${ic("eye")} View Update</button>
          ${isAdmin() ? `<button type="button" class="btn ok" data-dc-ok="${esc(wait.id)}">${ic("check")} Approve</button><button type="button" class="btn danger" data-dc-no="${esc(wait.id)}">${ic("x")} Reject</button>` : ""}` : ""}
        ${mayUpdate ? `<label class="btn${f ? "" : " primary"}" for="${upId}">${ic("upload")} ${esc(upText)}</label>
          <input type="file" id="${upId}" hidden accept="image/*,application/pdf" data-save-now data-dc-up="${esc(key)}" data-owner="${esc(ownerType)}" data-id="${esc(ownerId)}">` : ""}
      </div></div>`;
  }
  // 3.99.790: the print of a paper by its key: set by the record's page, used by the CERTIFIED TRUE COPY of Verify
  const paper = (key, print) => (print ? DC.set(key, { att: [], print }) : DC.get(key)?.print);
  const forgetPaper = (key) => DC.delete(key);
  function bindDocCards(root, reload) {
    // the Director's signature is loaded first, so an approved document prints with it
    $$("[data-dc-print]", root).forEach((b) => (b.onclick = async () => { b.disabled = true; try { await loadSignatures().catch(() => {}); await DC.get(b.dataset.dcPrint)?.print(); } finally { b.disabled = false; } }));
    $$("[data-dc-view]", root).forEach((b) => (b.onclick = () => { const d = DC.get(b.dataset.dcView); if (d) viewFile(latestSigned(d.att, d.kind), null, d.final); }));
    $$("[data-dc-up]", root).forEach((inp) => (inp.onchange = async (e) => {
      const files = Array.from(e.target.files).slice(0, 1);
      if (!files.length) return;
      const here = E.stillHere();
      const card = inp.closest(".doccard, .dc-row");
      card.classList.add("uploading");
      const say = `<span class="spin sm"></span> Uploading…`;
      if (card.matches(".dc-row")) card.insertAdjacentHTML("beforeend", `<small>${say}</small>`); else $(".dc-main small", card).innerHTML = say;
      const d = DC.get(inp.dataset.dcUp);
      const f = await uploadRecords(inp.dataset.owner, inp.dataset.id, d?.kind || "signed_form", files, d?.fileName);
      toast(f ? "Upload failed." : d?.plain && d.update && !isAdmin() ? "Update sent to EMON HASAN for approval." : d?.plain ? `${d.copyName} saved.` : `${d?.copyName || "Signed copy"} uploaded. It now replaces the system copy.`, f > 0);
      if (here()) reload();
    }));
    $$("[data-rm]", root).forEach((b) => (b.onclick = () => removeFile(b)));
    $$("[data-dc-viewp]", root).forEach((b) => (b.onclick = () => { const d = DC.get(b.dataset.dcViewp); if (d?.wait) viewFile(d.wait); }));
    const decide = async (b, ok) => {
      if (!ok && !(await E.confirmBox("Reject this new upload? It is deleted and the upload on file stays.", { title: "Reject Update", ok: "Reject", danger: true }))) return;
      b.disabled = true;
      const { data: path, error } = await sb.rpc("decide_attachment", { p_id: ok ? b.dataset.dcOk : b.dataset.dcNo, p_ok: ok });
      if (error) { b.disabled = false; return fail(error, "Could not decide the update"); }
      if (path) sb.storage.from("records").remove([path]).catch(() => {});
      toast(ok ? "Update approved: it is now the copy on file." : "Update rejected."); reload();
    };
    $$("[data-dc-ok]", root).forEach((b) => (b.onclick = () => decide(b, true)));
    $$("[data-dc-no]", root).forEach((b) => (b.onclick = () => decide(b, false)));
  }

  const fileField = (id, label, opts = "") => `<label for="${id}">${label}</label><input type="file" id="${id}" ${opts}>`;
  const filesOf = (id) => Array.from(($("#" + id) || {}).files || []);

  // 3.99.860 (SQL 350): ON HOLD (under collection, nothing new is recorded) and UNDER MONITORING (the credit limit is strict) beside
  // the customer's name. Kept for one minute; before the server update nothing is marked
  let marksKept = null;
  const accountMarks = (force) => {
    if (!isStaff()) return Promise.resolve({});
    if (force || !marksKept || Date.now() - marksKept.at > 60000) marksKept = { at: Date.now(), p: Promise.resolve(sb.rpc("account_marks")).then((r) => r.data || {}, () => ({})) };
    return marksKept.p;
  };
  const markPill = (state) => (state === "hold" ? pill("hold", "ON HOLD") : state === "monitoring" ? pill("monitoring", "UNDER MONITORING") : "");

  // ---------- customer picker ----------
  // statuses: which account statuses may be chosen.
  function customerPicker(holder, { statuses, onPick, preset }) {
    holder.innerHTML = `<div class="picker">
      <div class="picker-row"><input type="search" class="pk-q" placeholder="Type name or account number" aria-label="Find customer">
      <button type="button" class="btn pk-scan">${ic("scan")} Scan QR</button></div>
      <div class="pk-list" hidden></div><div class="pk-chosen"></div></div>`;
    const q = $(".pk-q", holder), list = $(".pk-list", holder), chosen = $(".pk-chosen", holder);
    let timer = null;
    const choose = (c) => {
      list.hidden = true; q.value = fullName(c); // 2.9: the chosen name stays in the box
      chosen.innerHTML = `<div class="chosen"><b class="${num(c.credit_limit) >= 1000000 ? "vip-customer-name" : ""}">${esc(fullName(c))}</b> <span class="mono">${esc(c.account_no)}</span> ${pill(c.status)} <span class="pk-mark"></span>
        ${c.business_name ? `<small>${esc(c.business_name)}</small>` : ""}</div>`;
      const el = $(".pk-mark", chosen); // 3.99.860: ON HOLD or UNDER MONITORING
      accountMarks().then((m) => { if (el.isConnected) el.innerHTML = `${markPill(m[c.id])}${m[c.id] === "hold" && String(statuses) === "active" ? " <small>Under collection: nothing new can be recorded.</small>" : ""}`; });
      onPick(c);
    };
    const search = async () => {
      const t = cleanQ(q.value);
      if (t.length < 2) { list.hidden = true; return; }
      list.hidden = false;
      list.innerHTML = busy("Searching");
      // 2.9: every typed word (its first 2-3 letters are enough) must start a word of the name, account no, business
      // or phone; first-name matches come first, then last-name matches, then the rest
      const words2 = E.isNo(t) ? [t] : t.toLowerCase().split(/\s+/).filter(Boolean);
      const w = E.likeNo(words2.slice().sort((a, b) => b.length - a.length)[0]);
      let qq = sb.from("customers").select("*").or(`first_name.ilike.%${w}%,last_name.ilike.%${w}%,account_no.ilike.%${w}%,business_name.ilike.%${w}%,phone.ilike.%${w}%`).limit(60);
      if (statuses) qq = qq.in("status", statuses);
      const { data } = await qq;
      if (cleanQ(q.value) !== t) return; // newer typing is already searching
      const starts = (txt, x) => String(txt || "").toLowerCase().split(/[\s\-.,/]+/).some((y) => y.startsWith(x));
      const rank = (c) => (starts(c.first_name, words2[0]) ? 0 : starts(c.last_name, words2[0]) ? 1 : 2);
      const rows = (data || []).filter((c) => words2.every((x) => starts(`${fullName(c)} ${c.business_name || ""}`, x) || E.finds([c.account_no, c.phone], x)))
        .sort((a, b) => rank(a) - rank(b) || fullName(a).localeCompare(fullName(b))).slice(0, 20);
      list.innerHTML = rows.length ? rows.map((c, i) => `<button type="button" data-i="${i}"><b class="${num(c.credit_limit) >= 1000000 ? "vip-customer-name" : ""}">${esc(fullName(c))}</b> <span class="mono">${esc(c.account_no)}</span> ${pill(c.status)}</button>`).join("")
        : `<div class="empty">No ${statuses ? statuses.join(" / ") + " " : ""}customer matches.</div>`;
      $$("button", list).forEach((b) => (b.onclick = () => choose(rows[Number(b.dataset.i)])));
    };
    q.oninput = () => { clearTimeout(timer); timer = setTimeout(search, 250); };
    $(".pk-scan", holder).onclick = () => E.scanDialog(async (text) => {
      const s = String(text).trim(), q = sb.from("customers").select("*");
      const r = await (E.isCustKey(s) ? q.ilike("public_id", s) : q.eq("account_no", s.startsWith("EMONCUST|") ? s.split("|")[2] || "" : s)).maybeSingle();
      const c = r.data;
      if (!c) return toast("No customer found for that code.", true);
      if (statuses && !statuses.includes(c.status)) return toast(`${fullName(c)}'s account is ${c.status.toUpperCase()} and cannot be used here.`, true);
      choose(c);
    });
    if (preset) choose(preset);
  }
  async function getCustomer(id) {
    if (!id) return null;
    const { data } = await sb.from("customers").select("*").eq("id", id).maybeSingle();
    return data;
  }

  // ---------- the customer check (one person, one account) ----------
  // A Facebook link (facebook.com, m.facebook.com, fb.com …); only these open as a link.
  const FB_LINK = /^(https?:\/\/)?((www|m|web|mbasic|touch|mobile)\.)?(facebook\.com|fb\.com|fb\.me)\/\S+$/i;
  // 3.99.781: the saved Facebook link as an address that opens, or "" when it is not a Facebook link
  E.fbUrl = (u) => (u && FB_LINK.test(u) ? (/^https?:\/\//i.test(u) ? u : "https://" + u) : "");
  const fbLinkHtml = (u) => (u && FB_LINK.test(u) ? `<a href="${esc(/^https?:\/\//i.test(u) ? u : "https://" + u)}" target="_blank" rel="noopener noreferrer">${esc(u)}</a>` : "");
  // 3.36: the same person check also asks for the phone number (database update 044); an older database is asked without it
  async function personMatches(args) {
    const r = await sb.rpc("customer_person_check", args);
    if (r.error?.code !== "PGRST202") return r;
    const older = { ...args }; delete older.p_phone;
    return sb.rpc("customer_person_check", older);
  }
  // Why a match stops the application (the database says the same when the form is sent).
  const blockReason = (r) => `This person cannot open an account: ${/Facebook link/.test(r.matched_on || "")
    ? `the same Facebook link is on account ${r.account_no || ""} (${String(r.status || "").toUpperCase()})`
    : `account ${r.account_no || ""} has the same ${r.matched_on} (${String(r.status || "").toUpperCase()})`}.`;
  // The accounts that may be the same person: BLOCKED (the same Facebook link, the same name with the same phone (SQL 353),
  // or the same name or Facebook name as a CLOSED account), or only similar (the same name, Facebook name or phone as an open account; 3.36: the phone).
  function personCheckHtml(rows) {
    if (!rows.length) return "";
    const first = rows.find((r) => r.blocked);
    const head = first && first.status === "closed" ? `<div class="addr-msg bad">✖ BLACKLIST · same ${esc(first.matched_on)} as closed account ${esc(first.account_no || "")}. The Director reviews it after you press Verify.</div>`
      : first ? `<div class="addr-msg bad">✖ BLOCKED — ${esc(blockReason(first))}</div>`
      : `<div class="addr-msg warn">⚠ ${E.many(rows.length, "similar account")} · check</div>`;
    return head + E.grid({ cols: [{ label: "Account No", get: (r) => r.account_no || "" }, { label: "Name", get: fullName }, { label: "Facebook Name", get: (r) => r.facebook_name || "" },
      { label: "Status", html: (r) => pill(r.status) }, { label: "Same", get: (r) => r.matched_on || "" },
      { label: "Check", html: (r) => (r.blocked ? `<b class="bad-txt">BLOCKED</b>` : "Similar") }], rows });
  }

  // ---------- 3.99.759: THE BLACKLIST CHECK (SQL 318): before a new customer or employee is saved ----------
  // the typed form (no files, no password), kept with the request: it opens filled in after the approval
  const boxKey = (x) => x.id || (x.type === "checkbox" ? x.name + "=" + x.value : x.name); // ticks that share a name (Menu Access) are kept one by one
  const formRead = (f) => Object.fromEntries($$("input, select, textarea", f).filter((x) => (x.id || x.name) && !["file", "password"].includes(x.type) && (x.type !== "radio" || x.checked))
    .map((x) => [x.type === "radio" ? "@" + x.name : boxKey(x), x.type === "checkbox" ? x.checked : x.value]).filter(([, v]) => v !== ""));
  const formFill = (f, form) => Object.entries(form || {}).forEach(([k, v]) => {
    const x = k[0] === "@" ? $$("input[type=radio]", f).find((r) => r.name === k.slice(1) && r.value === v) : $$("input, select, textarea", f).find((r) => boxKey(r) === k);
    if (!x || x.type === "file") return;
    if (typeof v === "boolean" || k[0] === "@") x.checked = !!v; else x.value = v;
  });
  const formWake = (f) => $$("select, input[type=checkbox], input[type=radio]:checked", f).forEach((x) => x.dispatchEvent(new Event("change")));
  const approvedForm = (id) => (/^[0-9a-f-]{36}$/i.test(id || "") ? Promise.resolve(sb.rpc("blacklist_form", { p_id: id })).then((r) => r.data || null, () => null) : null);
  // the answer (true before SQL 318): go on and save. false: stopped, and the reason is on the screen
  async function blacklistOk(kind, data, form) {
    const clean = Object.fromEntries(Object.entries(data).filter(([, v]) => typeof v === "string" && v.trim()));
    const { data: r, error } = await Promise.resolve(sb.rpc("blacklist_check", { p_kind: kind, p_data: clean, p_form: formRead(form) })).catch((e) => ({ error: e }));
    if (error) { if (error.code === "PGRST202") return true; fail(error, "The blacklist could not be checked"); return false; } // before SQL 318: as before
    if (r?.ok) return r;
    if (r?.double) { // 3.99.863 (SQL 353): the same person has an open account
      const d = E.modal("Duplicate Account", `<div class="blk bad"><i>${ic("x")}</i><b>BLOCKED</b><h3>${esc(r.name || "")}</h3><p>This person already has an account: same <b>${esc(r.same || "details")}</b>.</p><span class="mono">${esc(r.no || "")}</span> ${pill(r.status)}</div>`, `<button type="button" class="btn" data-x>Close</button>`);
      $("[data-x]", d.el).onclick = d.close;
      return false;
    }
    const no = r.status === "refused", boss = isAdmin();
    const m = E.modal("Blacklist Check", `<div class="blk ${no || r.sure ? "bad" : "wait"}"><i>${ic(no || r.sure ? "x" : "clock")}</i><b>${no ? "NOT APPROVED" : r.sure ? "BLOCKED" : "WAIT FOR REVIEW"}</b>
        <h3>${esc(r.name || "")}</h3><p>${no ? "The Director did not approve this person." : `Same <b>${esc(r.same || "details")}</b> as a person on the blacklist.`}</p>
        <p class="blk-s">${no ? "" : boss ? "Nothing is saved yet. Approve this person in Requests first." : "Nothing is saved yet. The Director reviews it, and you get a message."}</p><span class="mono">${esc(r.no || "")}</span></div>`,
      `<button type="button" class="btn" data-x>Close</button>${boss ? `<a class="btn primary" href="#requests" data-x>${ic("shield")} Open Requests</a>` : ""}`);
    $$("[data-x]", m.el).forEach((b) => b.addEventListener("click", () => m.close()));
    return false;
  }
  // on the profile of a blacklisted person: every try to make a new account (the Director only)
  async function blacklistTries(id, before) {
    if (!isAdmin() || !before) return;
    const { data } = await Promise.resolve(sb.rpc("blacklist_list", { p_person: id })).catch(() => ({}));
    if (!Array.isArray(data) || !data.length || !before.isConnected) return;
    before.insertAdjacentHTML("afterend", `<section class="window blk-t"><div class="wtitle">Tries to open a new account · ${data.length}</div><div class="wbody">${data.map((t) => `<div class="blk-r"><div><b>${esc(t.person)}</b><small>${esc(t.what)} · <span class="mono">${esc(t.no)}</span> · ${esc(E.dateTime(t.at))}</small>
      <small>${esc((t.details || []).filter(([k, v]) => v && ["Phone", "Tried by", "Tries"].includes(k)).map(([k, v]) => `${k}: ${v}`).join(" · "))}</small></div>${t.status === "waiting" ? pill("pending", "WAIT FOR REVIEW") : t.status === "rejected" ? pill("rejected", "NOT APPROVED") : pill("approved", "APPROVED")}${t.link ? `<a class="btn small" href="#${esc(t.link)}">Open</a>` : t.status === "waiting" ? `<a class="btn small" href="#requests">Review</a>` : ""}</div>`).join("")}</div></section>`);
  }

  // ---------- Edit Customer (the main Director, 2.2) ----------
  // Every detail of a customer in one form, saved at once; like an approved correction it keeps no old details, only one line naming the details and who edited them (2.9). Not here:
  // the account number, application number and Public ID (on printed papers and QR codes), the status (its own steps)
  // and the photo (Change Photo). A new opening balance or opening date (the application date) also updates the
  // monthly statements: after Save everything is updated at once.
  function editCustomer(c, reload) {
    if (!S.mainDirector) return toast("Only EMON HASAN can edit a customer's details.", true);
    const v = (x) => esc(x ?? "");
    const day = (x) => String(x || "").slice(0, 10);
    const yes = (on, name, a, b) => `<div class="checks"><label><input type="radio" name="${name}" value="no" ${on ? "" : "checked"}> ${a}</label><label><input type="radio" name="${name}" value="yes" ${on ? "checked" : ""}> ${b}</label></div>`;
    const m = E.modal(`Edit Customer — ${fullName(c)}`, `
      <fieldset class="opt"><legend>Personal Details</legend><div class="fields wide">
        <label for="ecFirst">First Name *</label><input type="text" id="ecFirst" value="${v(c.first_name)}" autocomplete="off">
        <label for="ecMiddle" class="mid-row"${c.no_middle_name ? " hidden" : ""}>Middle Name</label><input type="text" id="ecMiddle" class="mid-row"${c.no_middle_name ? " hidden" : ""} autocomplete="off" value="${v(c.middle_name)}">
        <span></span><div class="checks"><label><input type="checkbox" id="ecNoMid"${c.no_middle_name ? " checked" : ""}> I don't have a middle name</label></div>
        <label for="ecLast">Last Name *</label><input type="text" id="ecLast" value="${v(c.last_name)}" autocomplete="off">
        <label for="ecPhone">Phone Number</label><input type="tel" id="ecPhone" value="${v(c.phone)}">
        <label for="ecEmail">Email Address</label><input type="email" id="ecEmail" value="${v(c.email)}">
      </div></fieldset>
      <div id="ecCheck" class="person-check" aria-live="polite"></div>
      <fieldset class="opt"><legend>Full Address</legend><div class="fields wide">
        <label for="ecAddr">Address *</label><input type="text" id="ecAddr" value="${v(c.address)}">
      </div></fieldset>
      <fieldset class="opt"><legend>Account</legend><div class="fields wide">
        <label for="ecDate">Opening Date *</label><input type="date" id="ecDate" value="${day(c.application_date)}" max="${isoToday()}">
        <label for="ecCredit">Credit Limit</label><input type="number" id="ecCredit" min="0" step="0.01" inputmode="decimal" value="${c.credit_limit ?? ""}" placeholder="None">
        <label for="ecOpen">Opening Balance</label><input type="number" id="ecOpen" min="0" step="0.01" inputmode="decimal" value="${Number(c.opening_balance) ? c.opening_balance : ""}" placeholder="None">
      </div></fieldset>
      <fieldset class="opt"><legend>Business</legend><div class="fields wide">
        <label for="ecStart">Business Start Date</label><input type="date" id="ecStart" value="${day(c.business_start_date)}">
        <label for="ecBiz">Business Name</label><input type="text" id="ecBiz" value="${v(c.business_name)}">
      </div></fieldset>
      <fieldset class="opt"><legend>Facebook</legend><div class="fields wide">
        <label for="ecFb">Facebook Name</label><input type="text" id="ecFb" value="${v(c.facebook_name)}">
        <label for="ecFbLink">Facebook Account Link</label><input type="url" id="ecFbLink" inputmode="url" autocomplete="off" value="${v(c.facebook_link)}" placeholder="https://www.facebook.com/…">
        <span>Additional Facebook Account?</span>${yes(c.has_extra_facebook, "ecFbx", "No", "Yes")}
        <label for="ecFb2" class="ec-fb2">Additional Facebook Name</label><input type="text" id="ecFb2" class="ec-fb2" value="${v(c.extra_facebook_name)}">
        <span>Facebook Account</span>${yes(c.facebook_verified, "ecFbv", "Not Verified", "Verified")}
      </div></fieldset>`,
      `<button type="button" class="btn" data-x>Cancel</button><button type="button" class="btn primary" data-ok>${ic("check")} Save</button>`, { wide: true, cls: "edit-customer" });
    const el = m.el, val = (id) => $("#" + id, el).value.trim();
    const radio = (name) => $(`input[name=${name}]:checked`, el)?.value;
    const extra = () => { const on = radio("ecFbx") === "yes"; $$(".ec-fb2", el).forEach((x) => (x.hidden = !on)); };
    extra();
    $$("input[name=ecFbx]", el).forEach((r) => (r.onchange = () => { extra(); check(); }));
    // the same person check as a new application (this account itself left out)
    let timer = null, seq = 0;
    const check = async () => {
      const my = ++seq;
      const first = val("ecFirst"), last = val("ecLast"), fb = val("ecFb"), link = val("ecFbLink"), fb2 = radio("ecFbx") === "yes" ? val("ecFb2") : "", phone = val("ecPhone");
      if (!(first && last) && !fb && !fb2 && !link && !phone) return ($("#ecCheck", el).innerHTML = "");
      const { data, error } = await personMatches({ p_first: first, p_last: last, p_fb_name: fb || null, p_fb_extra: fb2 || null, p_fb_link: link || null, p_phone: phone || null });
      if (my !== seq || !el.isConnected) return;
      $("#ecCheck", el).innerHTML = personCheckHtml(error ? [] : (data || []).filter((r) => r.id !== c.id));
    };
    ["ecFirst", "ecLast", "ecPhone", "ecFb", "ecFb2", "ecFbLink"].forEach((k) => $("#" + k, el).addEventListener("input", () => { clearTimeout(timer); timer = setTimeout(check, 400); }));
    check();
    $("#ecNoMid", el).onchange = (e) => $$(".mid-row", el).forEach((x) => (x.hidden = e.target.checked)); // 3.85: no middle name: the box goes away
    $("[data-x]", el).onclick = m.close;
    $("[data-ok]", el).onclick = async () => {
      const num = (id) => (val(id) === "" ? null : Number(val(id)));
      const now = {
        first_name: val("ecFirst"), last_name: val("ecLast"), middle_name: $("#ecNoMid", el).checked ? null : val("ecMiddle") || null, no_middle_name: $("#ecNoMid", el).checked, phone: val("ecPhone") || null, email: val("ecEmail") || null,
        address: val("ecAddr"), application_date: val("ecDate") || null, // 3.80: no location check (the address only)
        credit_limit: num("ecCredit"), opening_balance: num("ecOpen") ?? 0, business_start_date: val("ecStart") || null,
        business_name: val("ecBiz") || null, facebook_name: val("ecFb") || null, facebook_link: val("ecFbLink") || null,
        has_extra_facebook: radio("ecFbx") === "yes", extra_facebook_name: radio("ecFbx") === "yes" ? val("ecFb2") || null : null,
        facebook_verified: radio("ecFbv") === "yes" };
      if (!now.first_name || !now.last_name) return toast("Enter the first name and the last name.", true);
      if (!now.address) return toast("Enter the address.", true);
      if (!now.application_date) return toast("Enter the opening date.", true);
      if (now.application_date > isoToday()) return toast("The opening date cannot be after today.", true);
      if ((now.credit_limit ?? 0) < 0 || now.opening_balance < 0 || Number.isNaN(now.credit_limit) || Number.isNaN(now.opening_balance)) return toast("An amount cannot be below 0.", true);
      if (now.facebook_link && !FB_LINK.test(now.facebook_link)) return toast("Enter the Facebook account link, for example https://www.facebook.com/name — or leave it empty.", true);
      // only what changed is sent
      const same = (k) => {
        const a = c[k], b = now[k];
        if (["credit_limit", "opening_balance"].includes(k)) return (a == null || a === "" ? null : Number(a)) === (b == null ? null : Number(b)) || (k === "opening_balance" && !Number(a) && !Number(b));
        if (["application_date", "business_start_date"].includes(k)) return String(a || "").slice(0, 10) === String(b || "");
        if (typeof b === "boolean") return !!a === b;
        return String(a ?? "") === String(b ?? "");
      };
      const changes = Object.fromEntries(Object.keys(now).filter((k) => !same(k)).map((k) => [k, now[k]]));
      if (!Object.keys(changes).length) return toast("No changes were made.", true);
      const btn = $("[data-ok]", el); btn.disabled = true;
      const { data, error } = await sb.rpc("director_edit_customer", { p_id: c.id, p_changes: changes });
      btn.disabled = false;
      if (error) return fail(error, "Could not save");
      m.close();
      const n = (data?.changed || []).length, st = data?.statements || 0;
      toast(`Saved. ${n} detail${n === 1 ? "" : "s"} changed${st ? ` and ${st} SOA${st === 1 ? "" : "s"} updated` : ""}.`);
      if (reload) await reload();
    };
  }

  // ---------- print helpers ----------
  // 3.79: the company document design on every printed document: a navy band with the logo, the company, its tag line
  // and address, the document TITLE on the right with a gold line, the codes (barcode / QR) in a white box; a gold rule
  function printHead(title, rightHtml = "") {
    return `<div class="ph ph2">
      <div class="ph-left"><span class="ph-logo-ring">${E.logoHtml("ph-logo")}</span><div><div class="ph-co">${esc(C.company.name)}</div>
        ${C.company.tagline ? `<div class="ph-tag">${esc(C.company.tagline)}</div>` : ""}
        <div class="ph-addr">${esc(C.company.letterhead || C.company.address.join(", "))}<br>${esc(C.company.email)}${E.siteText()}</div></div></div>
      <div class="ph-mid${String(title).length > 16 ? " long" : ""}"><div class="ph-title">${esc(title)}</div><i class="ph-gl"></i></div>
      ${rightHtml ? `<div class="ph-right">${rightHtml}</div>` : ""}</div><div class="ph2-gold"></div>`;
  }
  const val = (v) => (v === "" || v == null ? "&nbsp;" : esc(v)); // an empty value keeps its line on paper
  // on paper a value is in capitals (styles.css); an email or a link stays as it is written
  const cell = (label, value, cls = "") => `<div class="pcell ${cls}"><div class="pl">${esc(label)}</div><div class="pv${/@|:\/\/|www\./.test(value) ? " lc" : ""}">${val(value)}</div></div>`;
  const filled = (list) => list.filter((x) => x && x[1] != null && x[1] !== "");
  // the blank QC form: a thin section title and "Label : value" lines
  const cxSec = (title) => `<div class="cx-sec">${esc(title)}</div>`;
  const cxKv = (pairs, cls = "") => `<div class="cx-kv ${cls}">${pairs.map(([k, v, c = ""]) => `<div class="cx-r ${c}"><span>${esc(k)}</span><i>:</i><b>${val(v)}</b></div>`).join("")}</div>`;
  // cells side by side, n in a row, only those with a value: [label, value, class]; the class "w" has a row of its own
  const cellRows = (list, n = 2) => {
    const out = [], add = (r) => r.length && out.push(r); let row = [];
    filled(list).forEach((x) => { if (x[2] === "w") { add(row); out.push([x]); row = []; } else if (row.push(x) === n) { out.push(row); row = []; } });
    add(row);
    return out.map((r) => `<div class="iv-row" style="grid-template-columns:repeat(${r.length},1fr)">${r.map((x) => cell(...x)).join("")}</div>`).join("");
  };
  const cellGrid = (list) => `<div class="pgrid2">${filled(list).map((x) => cell(...x)).join("")}</div>`;
  // amounts one under another: [name, amount, class]; the class "bal" is the coloured total
  const sumRows = (list) => `<div class="iv-sum">${filled(list).map(([k, v, cls = "", more = ""]) => `<div class="${cls}"><span>${esc(k)}${more ? `<small>${esc(more)}</small>` : ""}</span><b>${esc(v)}</b></div>`).join("")}</div>`;
  const box = (title, inner) => `<div class="pbox"><div class="pbox-h">${esc(title)}</div>${inner}</div>`;

  // Two signature lines. sign (approvedBy): the Director approved the document, so the Director's blue stamp stands
  // on the right line, with the name and the date under it.
  // 3.99.669: "… / Date" had its own small Date line beside the signature. 3.99.700: NO DATE LINE beside any signature
  // on any printed document (asked by EMON HASAN): the "/ Date" words are left out and only the signature line stays.
  const SIG_DATE = /\s*(?:&nbsp;\s*)*\/\s*(?:&nbsp;\s*)*date\s*$/i;
  const sigCol = (label, sign) => {
    const mark = sigMark(sign);
    label = String(label).replace(SIG_DATE, "");
    // sign.esig: the person's own signature picture over the line (e.g. the applicant's), no stamp
    if (!mark && sign?.esig) return `<div class="sig-on"><img class="esig" src="${esc(sign.esig)}" alt="Signature"><div class="line"></div>${label}</div>`;
    // 3.99.262: the date goes inside the stamp; no "Approved by" words under it
    if (mark) return `<div class="sig-on">${sign.pic && !sign.dir ? `<img class="esig" src="${esc(sign.pic)}" alt="Signature">` : ""}<div class="line"></div>${sigMark({ ...sign, stamp: { ...(sign.stamp || { name: sign.name }), date: sign.at ? mdy(sign.at) : "" } })}</div>`;
    return sign ? `<div class="sig-on"><div class="line"></div>${label}${sign.name ? `: <b class="nw">${esc(sign.name)}</b>` : ""}${sign.at ? ` &nbsp;·&nbsp; <span class="nw">${esc(mdy(sign.at))}</span>` : ""}</div>`
      : `<div><div class="line"></div>${label}</div>`;
  };
  const sigs = (left, right, sign = null, leftSign = null) => `<div class="psig">${left === null ? "<div></div>" : sigCol(left, leftSign)}${sigCol(right, sign)}</div>`; // left null: only the right one

  // ======================================================================
  // Dashboard
  // ======================================================================
  // 3.36: a clean business dashboard without a page title: the greeting, what waits for the Director (only what has
  // something), the key numbers (each opens its list), the quick actions and the latest records
  // 3.99.233: the orders I deliver (assigned to me): each opens its Complete Delivery page only
  async function myDeliveries() {
    const { data, error } = await sb.rpc("my_deliveries").then((r) => r, () => ({ error: true }));
    const el = $("#dDlv"); if (!el || error || !(data || []).length) return;
    el.innerHTML = `<h3>${ic("box")} Delivery <span class="dlv-n">${data.length}</span></h3><div class="dlv-list">${data.map((d) => `<a class="dlv-row" href="#delivery/${encodeURIComponent(d.order_no)}/${encodeURIComponent(d.delivery_code || "")}">
      <span><b class="mono">${esc(d.order_no)}</b><small>${esc(String(d.customer || "").toUpperCase())} · ${d.boxes} BOX${d.boxes === 1 ? "" : "ES"}</small></span>
      ${d.submitted ? pill("pending", "SUBMITTED") : d.status === "pending" ? pill("pending", "WAITING APPROVAL") : `<span class="btn ok small">${ic("check")} Deliver</span>`}</a>`).join("")}</div>`;
    el.hidden = false;
  }
  // SQL 359: THE DAY OFF PAGE: who, until when, a few details and Messages; nothing of the work
  function dayOffPage() {
    const d = S.dayOff, day = (x) => E.offDay(x), av = E.publicUrl("avatars", S.profile.avatar_path);
    const row = (icon, k, v, id) => `<div class="do-fact"${v ? "" : " hidden"}>${ic(icon)}<span><small>${k}</small><b${id ? ` id="${id}"` : ""}>${esc(v || "")}</b></span></div>`;
    E.shell("dashboard", "Dashboard", `<section class="do-page">
      <div class="do-top"><div class="do-pic">${av ? `<img src="${esc(av)}" alt="Your photo">` : `<span>${esc(E.initials(myName()))}</span>`}</div>
        <h2>${esc(myName())}</h2>${E.offBadge(S.empId) || `<span class="tbadge tb-off">${ic("clock")}<b>DAY OFF UNTIL ${day(d.until)}</b></span>`}
        <p>Enjoy your rest. You work again on <b>${day(d.back)}</b>.</p></div>
      <button type="button" class="btn primary do-msg" id="doChat">${ic("chat")} Messages</button>
      <div class="do-facts">${row("clock", "Day Off", d.from === d.until ? day(d.until) : `${day(d.from)} – ${day(d.until)}`)}${row("okc", "Back to Work", day(d.back))}
        ${row("idcard", "EOID", "", "doEoid")}${row("mail", "Email", S.session.user.email)}${row("device", "Phone", "", "doPhone")}</div></section>`);
    $("#doChat").onclick = () => E.openChat?.();
    E.setRecords("Day off");
    const put = (id, v) => { const b = $(id); if (b && v) { b.textContent = v; b.closest(".do-fact").hidden = false; } };
    sb.from("employees").select("phone").eq("profile_id", S.profile.id).limit(1).maybeSingle().then(({ data }) => put("#doPhone", data?.phone), () => {});
    // 3.99.887: read from the own card: the list of all numbers is closed on a day off, so the line was empty
    if (S.empId) sb.from("employee_cards").select("card_no").eq("employee_id", S.empId).eq("status", "active").limit(1).maybeSingle().then(({ data }) => put("#doEoid", data?.card_no), () => {});
  }
  V.dashboard = async () => {
    if (S.dayOff) return dayOffPage();
    E.retryCardPdfs?.();
    const H = E.hasModule, here = E.stillHere();
    const quick = [
      [E.canWrite("customers"), "#newcustomer", "New Customer", "user", "blue"],
      [E.canWrite("invoices"), "#newinvoice", "New Invoice", "doc", "indigo"],
      [E.canWrite("payments") || E.canWrite("invoices"), "#newpayment", "New Payment", "wallet", "green"],
      [E.canWrite("creditmemos"), "#newcreditmemo", "New Credit Memo", "tag", "orange"],
      [E.canWrite("billing"), "#newvoucher", "New Payment Voucher", "receipt", "teal"],
      [isStaff() && H("purchase"), "#newpurchase", "New Lot Purchase", "order", "pink"],
      [E.canWrite("eooffice"), "#newcustorder", "New Purchase Order", "box", "purple"],
      [true, "#verify", "Verification", "shield", "gray"],
      [S.deviceInfo?.trusted, "", "New Device QR", "qr", "blue"] // the code and QR code that open the person's other device
    ].filter((q) => q[0]);
    // 3.99.743: MY WORK for the employees: first on the page, big buttons with one plain line under each
    const mine = isAdmin() ? null : [
      [!!S.requestKinds?.length, "#requests", "Requests", "check", "Approve or reject"], // 3.99.747
      [E.canOpen("outlets"), "#outlets", "Stores", "building", "Sales, stock and records"],
      [E.canWrite("invoices"), "#newinvoice", "New Invoice", "doc", "Record a sale"],
      [E.canWrite("payments") || E.canWrite("invoices"), "#newpayment", "New Payment", "wallet", "Record money received"],
      [E.canWrite("customers"), "#newcustomer", "New Customer", "user", "Open an account"],
      [E.canWrite("eooffice"), "#newcustorder", "New Purchase Order", "order", "A customer's boxes"],
      [H("eooffice"), "#eooffice", "Manila Office", "box", "All office pages"],
      [S.budgetOpen && E.canWrite("eooffice"), "#officeledger", "Office Ledger", "receipt", "Write an office expense"],
      [E.canWrite("creditmemos"), "#newcreditmemo", "New Credit Memo", "tag", "Lower a balance"],
      [E.canWrite("billing"), "#newvoucher", "New Payment Voucher", "receipt", "Pay a bill"],
      [isStaff() && H("purchase"), "#newpurchase", "New Lot Purchase", "order", "Buy a new lot"],
      [true, "#verify", "Verification", "shield", "Check a paper or a code"],
      [true, "#profile", "My Profile", "users", "My details and password"],
      [S.deviceInfo?.trusted, "", "New Device QR", "qr", "Open my other device"]
    ].filter((q) => q[0]);
    const now = new Date(), today = `${now.toLocaleDateString("en-US", { weekday: "long" })}, ${mdy(isoToday())}`;
    // 2.7: a greeting by the time of day (Manila time, as every date in the portal)
    const hr = now.getHours(), greet = hr < 12 ? "Good morning" : hr < 18 ? "Good afternoon" : "Good evening";
    const first = String(myName() || "").trim().replace(/\s+/g, " "); // 3.99.251: the full name on the dashboard
    // the key numbers: [name, icon, the list it opens, the line under the number]
    const tiles = [["Customers", "users", "customers", ""], ["Applications", "order", "customers", ""],
      ["Unpaid", "wallet", "invoices", ""], ["Collected", "check", "payments", ""]];
    const tile = ([k, icon, page, sub]) => {
      const tag = E.canOpen(page) ? "a" : "div";
      return `<${tag} class="tile"${tag === "a" ? ` href="#${page}"` : ""}><div class="tile-top"><span class="k">${k}</span><span class="tile-ic">${ic(icon)}</span></div>
        <div class="v"><span class="spin sm"></span></div><div class="s">${esc(sub)}</div></${tag}>`;
    };
    const box = (id, title, page, attrs = "") => `<div class="box"${attrs}><h3>${title}${page && E.canOpen(page) ? `<a href="#${page}" class="box-link">View All ${ic("next")}</a>` : ""}</h3><div class="in" id="${id}">${busy()}</div></div>`;
    const qa = (q, cls, more = "") => { // a page, or without an address: the New Device QR button
      const inner = `<span class="qa-ic">${ic(q[3])}</span><span class="qa-l">${esc(q[2])}${more}</span>`;
      return q[1] ? `<a class="qa${cls}" href="${q[1]}">${inner}</a>` : `<button type="button" class="qa${cls}" id="dNewDev">${inner}</button>`;
    };
    E.shell("dashboard", "Dashboard", `
      <section class="hero home-hero${!mine && H("customers") ? " money" : ""}">${E.logoHtml("hero-logo")}<div>
        <p class="hero-date">${esc(today)}</p>
        <h2>${esc(greet)}${first ? `, ${esc(first.toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase()))}` : ""}</h2>
        <p class="welcome"><b>${E.titleHtml(S.profile.role, S.position)}</b></p><div id="dPlace" class="ch-place"></div></div>
        ${!mine && H("customers") ? `<div class="hero-big"><small>Collected in ${esc(now.toLocaleDateString("en-US", { month: "long" }))}</small><strong id="dBig">PHP –</strong><p id="dBigS">&nbsp;</p><div class="hb-bar"><i id="dBar"></i></div></div>` : ""}</section>
      ${H("outlets") ? `<section class="nwd-notice" id="dClosed" hidden></section>` : ""}
      ${isAdmin() ? `<section class="todo" id="dTodo" hidden></section>` : ""}
      <section class="box my-dlv" id="dDlv" hidden></section>
      ${mine ? `<h3 class="home-h">My Work</h3>
      <div class="quick my-work">${mine.map((q) => qa(q, "", `<small>${esc(q[4])}</small>`)).join("")}</div>` : ""}
      ${H("customers") ? `<div class="tiles" id="dTiles">${tiles.map(tile).join("")}</div>` : ""}
      ${mine ? "" : `<h3 class="home-h">Quick Actions</h3>
      <div class="quick">${quick.map((q) => qa(q, ` qa-${q[4]}`)).join("")}</div>`}
      ${H("outlets") && isAdmin() ? `<section class="box cx" id="dFlow"><h3>Emon Overruns Retail Store</h3>${busy()}</section>` : ""}
      ${H("outlets") ? `<div class="box ol-dash-box"><h3>${ic("building")} Retail Stores<a href="#outlets" class="box-link">View All ${ic("next")}</a></h3><div class="in" id="dOutlets">${busy()}</div></div>` : ""}
      <div class="dash-grid">
        ${H("invoices") ? box("dInv", "Recent Invoices", "invoices") : ""}
        ${H("payments") ? box("dPay", "Recent Collections", "payments") : ""}
        ${H("customers") ? box("dApps", "Pending Applications", "", ` id="dAppsBox" hidden`) : ""}
        ${isStaff() && H("purchase") ? box("dComm", "Lot Purchases", "purchase") : ""}
      </div>`);
    if ($("#dNewDev")) $("#dNewDev").onclick = (e) => E.addDevice(e.currentTarget);
    myDeliveries();

    if (S.empId) {
      const placeBox = $("#dPlace"), employee = S.employee;
      sb.rpc("my_place").then(({ data: place }) => {
        if (!placeBox?.isConnected) return;
        if (place) placeBox.innerHTML = E.placeBadge(place, "sm");
        return E.profileBadgeMotion(placeBox.parentElement, employee, place);
      }).catch(() => {});
    }
    E.outletsBox?.($("#dOutlets")); // 3.99.116: the shops' sales on the Dashboard
    E.storeFlowBox?.($("#dFlow")); // 3.99.536: the stores' daily candles, the Director only
    // 3.99.196: a shop with an approved non-working day today: everyone of that shop sees it here
    if ($("#dClosed")) sb.from("outlet_closures").select("outlet_id, outlets(code, name)").eq("day", isoToday()).eq("status", "approved").then(({ data, error }) => {
      const el = $("#dClosed");
      if (error || !data?.length || !el) return;
      const one = data.length === 1;
      el.innerHTML = `<span class="nwd-ic">${ic("clock")}</span><div><b>Closed today</b><p>${data.map((c) => `<a href="#outlet/${esc(c.outlet_id)}">${esc(c.outlets?.code || "Shop")}${c.outlets?.name && c.outlets.name !== c.outlets.code ? ` · ${esc(c.outlets.name)}` : ""}</a>`).join(", ")} <span>· ${one ? "opens" : "open"} again tomorrow</span></p>${isAdmin() ? "" : `<small>For questions, please call Sir Emon Hasan.</small>`}</div>`;
      el.hidden = false;
    }, () => {});
    const ym = isoToday().slice(0, 7);
    let soaDone = false; try { soaDone = sessionStorage.getItem("eoSoa") === ym; } catch (_) {}
    if (!soaDone) sb.rpc("generate_statements", {}).then(({ error }) => { if (!error) { try { sessionStorage.setItem("eoSoa", ym); } catch (_) {} } }, () => {});
    loadCommunityBox();
    if (isAdmin()) loadTodo();
    if (!H("customers") && !H("invoices") && !H("payments")) { E.setRecords("Welcome"); return; }
    const nextMonth = (m) => { const [y, n] = m.split("-").map(Number); return n === 12 ? `${y + 1}-01-01` : `${y}-${String(n + 1).padStart(2, "0")}-01`; };
    // 2.5: only what the dashboard shows is loaded (the 8 newest invoices and payments, this month's payment amounts)
    // 3.0: the customers waiting (a short list) and the number of active customers are asked for: not 1000 rows
    // 3.35: the numbers count every row (the applications waiting are counted; the balances and this month's payments
    // are added up from all rows, also past 1000)
    const [cust, bal, inv, pay, month, activeN, waitN] = await Promise.all([
      sb.from("customers").select("id,first_name,middle_name,last_name,account_no,application_no,status,application_date,business_name").in("status", ["pending", "verified"]).order("created_at", { ascending: false }).limit(8),
      // 3.95: this month's invoices still unpaid (not the whole balance of every customer)
      E.allRows(() => sb.from("invoice_balances").select("id,balance").gte("invoice_date", ym + "-01").lt("invoice_date", nextMonth(ym)).gt("balance", 0).order("id")),
      sb.from("invoice_balances").select("id,customer_id,invoice_no,first_name,last_name,balance,pay_status,due_date").order("invoice_date", { ascending: false }).order("invoice_no", { ascending: false }).limit(8),
      sb.from("payments_received").select("id,receipt_no,amount,paid_date,customers(first_name,middle_name,last_name)").order("created_at", { ascending: false }).limit(8),
      E.allRows(() => sb.from("payments_received").select("id,amount").gte("paid_date", ym + "-01").lt("paid_date", nextMonth(ym)).order("id")),
      sb.from("customers").select("id", { count: "exact", head: true }).eq("status", "active"),
      sb.from("customers").select("id", { count: "exact", head: true }).in("status", ["pending", "verified"])
    ]);
    if (!here()) return;
    const sources = [activeN, waitN, bal, month];
    if ([...sources, cust, inv, pay].some((result) => result.error)) {
      $("#main").insertAdjacentHTML("afterbegin", '<div class="hint err" role="status">Some of this page did not load. <button type="button" class="linkbtn" id="retryDashboard">Try Again</button></div>');
      $("#retryDashboard").onclick = () => E.route();
    }
    const cs = cust.data || [];
    const unpaidRows = bal.data || [], due = unpaidRows.reduce((s, b) => s + Math.max(0, num(b.balance)), 0);
    const pays = pay.data || [];
    const monthPaid = (month.data || []).reduce((s, p) => s + num(p.amount), 0);
    const waiting = cs.filter((c) => ["pending", "verified"].includes(c.status)), waitCount = waitN.count ?? waiting.length;
    const vals = [["ok", activeN.count || 0], [waitCount ? "warn" : "", waitCount], [due > 0 ? "warn" : "ok", "PHP " + peso(due)], ["ok", "PHP " + peso(monthPaid)]];
    $$("#dTiles .tile").forEach((tile, i) => {
      if (sources[i].error) {
        $(".v", tile).textContent = "—";
        $(".s", tile).textContent = "Unavailable";
      } else {
        tile.className = "tile " + vals[i][0];
        $(".v", tile).textContent = vals[i][1];
      }
    });
    if ($("#dBig") && !month.error) { // 3.99.877: the money of this month, big at the top of the phone
      $("#dBig").textContent = "PHP " + peso(monthPaid);
      if (!bal.error) { $("#dBigS").textContent = `PHP ${peso(due)} still unpaid`; $("#dBar").style.width = (monthPaid + due > 0 ? Math.round((monthPaid / (monthPaid + due)) * 100) : 0) + "%"; }
    }
    const ut = $$("#dTiles .tile")[2]; // 3.95: how many of this month's invoices are unpaid
    if (!bal.error && ut && $(".s", ut)) $(".s", ut).textContent = `${unpaidRows.length} unpaid invoice${unpaidRows.length === 1 ? "" : "s"} from ${now.toLocaleDateString("en-US", { month: "long" })}`;
    if ($("#dApps") && waiting.length) { // shown only when an application waits
      $("#dAppsBox").hidden = false;
      $("#dApps").innerHTML = E.grid({ cols: [
        { label: "Application / Name", html: (r) => `<b>${esc(r.application_no || "")}</b><br><small>${esc(fullName(r))}</small>` },
        { label: "Date", get: (r) => mdy(r.application_date) }, { label: "Status", html: (r) => pill(r.status) }],
        rows: waiting, onRow: true });
      E.bindGrid($("#dApps"), waiting, (r) => (location.hash = "customer/" + r.id));
    } else $("#dAppsBox")?.remove(); // 3.38: none waits: the hidden box goes, with its loading sign
    if ($("#dInv")) {
      // 2.4.3: the newest invoices with their status (PAID / PARTIAL PAYMENT / UNPAID); three columns, so the status
      // shows on a phone too: the invoice (with the customer under it), what is still due, and the status
      const rows = inv.data || [];
      $("#dInv").innerHTML = E.grid({ cols: [
        { label: "Invoice / Customer", html: (r) => `<b>${esc(r.invoice_no)}</b><br><small>${esc(fullName({ ...r, id: r.customer_id }))}</small>` },
        { label: "Balance", num: true, get: (r) => peso(r.balance) },
        { label: "Status", html: payPill }],
        rows, onRow: true, empty: inv.error ? "Invoices could not be loaded." : "No invoices yet." });
      E.bindGrid($("#dInv"), rows, (r) => (location.hash = "invoice/" + r.id));
    }
    if ($("#dPay")) {
      const rp = pays;
      $("#dPay").innerHTML = E.grid({ cols: [
        // 3.99.82: the receipt with the customer under it (like Latest Invoices), so the 3 columns fit the box
        { label: "Receipt / Customer", html: (r) => `<b>${esc(r.receipt_no)}</b><br><small>${esc(fullName(r.customers || {}))}</small>` },
        { label: "Amount", num: true, get: (r) => peso(r.amount) }, { label: "Date", get: (r) => mdy(r.paid_date) }],
        rows: rp, onRow: true, empty: pay.error ? "Payments could not be loaded." : "No payments yet." });
      E.bindGrid($("#dPay"), rp, (r) => (location.hash = "payment/" + r.id));
    }
    E.setRecords(`Customers: ${activeN.error ? "—" : activeN.count || 0}`);
  };
  // 3.0: Lot Purchases on the dashboard: the ones waiting for review, then this month's approved lots with their
  // quantity and average price.
  async function loadCommunityBox() {
    const el0 = $("#dComm"); if (!el0) return;
    const { data, error } = await sb.from("purchase_orders").select("id, po_no, lot_name, status, total_qty, total_amount, po_date, pending_update").order("created_at", { ascending: false }).limit(300);
    const el = $("#dComm"); if (!el) return;
    if (error) { el.innerHTML = `<div class="empty small">Lot Purchases are not ready: server update 023 is missing.</div>`; return; }
    const rows = data || [], m = isoToday().slice(0, 7);
    const wait = rows.filter((p) => ["pending", "negotiation"].includes(p.status) || p.pending_update);
    const appr = rows.filter((p) => p.status === "approved" && String(p.po_date).slice(0, 7) === m);
    const q = appr.reduce((s, p) => s + num(p.total_qty), 0), a = appr.reduce((s, p) => s + num(p.total_amount), 0);
    const line = (p) => `<a class="po-rv" href="#po/${p.id}"><b>${esc(p.po_no)}</b><span>${esc(p.lot_name)} · ${Number(p.total_qty).toLocaleString("en-PH")} pcs · avg BDT ${peso(num(p.total_qty) ? num(p.total_amount) / num(p.total_qty) : 0)}</span>${pill(p.status === "approved" ? "approved" : "pending", p.status === "negotiation" ? "NEGOTIATION" : p.pending_update ? "UPDATE" : p.status.toUpperCase())}</a>`;
    el.innerHTML = `${wait.length ? `<div class="po-dh">${isAdmin() ? "Waiting for your review" : "Lot purchase requests"} (${wait.length})</div>${wait.slice(0, 4).map(line).join("")}` : ""}
      <div class="po-dh">Approved this month · ${appr.length} lot${appr.length === 1 ? "" : "s"} · ${q.toLocaleString("en-PH")} pcs · average BDT ${peso(q ? a / q : 0)}</div>
      ${appr.length ? appr.slice(0, 5).map(line).join("") : `<div class="empty small">No approved lot purchases this month. <a href="#newpurchase">New Lot Purchase</a></div>`}`;
  }
  // Admin to-do: everything waiting for a decision. 3.36: only what has something shows (1 Customer application,
  // 2 Corrections …); with nothing waiting the box stays hidden. Each line is [count, label, link].
  // 3.99.694: the 13 counts are asked at most every 20 seconds (each page opened asked them again: a slower page on a phone)
  let todoKept = null;
  function todoItems(force) {
    if (!force && todoKept && Date.now() - todoKept.at < 20000) return todoKept.p;
    const p = todoFetch(); todoKept = { at: Date.now(), p }; p.catch(() => { todoKept = null; });
    return p;
  }
  async function todoFetch() {
    const cnt = (q) => q.then((r) => (r.error ? 0 : r.count || 0), () => 0);
    const head = { count: "exact", head: true };
    // 3.60: no payslip reminder here (the Payroll page shows the employees without the month's payslip)
    const [apps, jobs, changes, memos, contacts, copies, pos, cords, prints, dlv, insr, devs, nwd, salesWait, cardReqs, devReqs, asked, blackl, acctReqs, blocks] = await Promise.all([
      cnt(sb.from("customers").select("id", head).in("status", ["pending", "verified"])),
      isAdmin() && E.applicationList ? E.applicationList().then((r) => r.rows.filter((a) => a.tone === "wait" && a.status !== "FOR REVIEW").length) : 0, // 3.99.848 (SQL 344): what waits for the office; a review is on Requests
      cnt(sb.from("change_requests").select("id", head).eq("status", "pending")),
      cnt(sb.from("credit_memos").select("id", head).eq("status", "pending")),
      cnt(sb.from("contact_messages").select("id", head).eq("status", "new")),
      sb.from("attachments").select("owner_type, owner_id").eq("pending", true).order("created_at").limit(50).then((r) => r.data || [], () => []),
      cnt(sb.from("purchase_orders").select("id", head).eq("status", "pending")),
      cnt(sb.from("customer_orders").select("id", head).eq("status", "pending")),
      cnt(sb.from("print_requests").select("id", head).eq("status", "pending")),
      // 3.74.1: deliveries submitted by the order paper wait for EMON HASAN (approved: COMPLETED and the invoice is made)
      sb.from("customer_orders").select("id", { count: "exact" }).eq("status", "approved").not("delivery_request_at", "is", null).order("delivery_request_at").limit(1).then((r) => (r.error ? { n: 0 } : { n: r.count || 0, id: r.data?.[0]?.id }), () => ({ n: 0 })),
      cnt(sb.from("order_insurance").select("id", head).eq("status", "review")),
      cnt(sb.from("user_devices").select("id", head).eq("status", "pending").not("held", "is", null)), // SQL 322: only a stopped device waits for EMON HASAN here
      cnt(sb.from("outlet_closures").select("id", head).eq("status", "pending")), // 3.99.196: a non-working day asked by a shop
      S.mainDirector ? cnt(sb.from("sales_checks").select("id", head).eq("status", "waiting")) : 0, // 3.99.744: the stores' sales to verify
      cnt(sb.from("card_reissue_requests").select("id", head).eq("status", "pending")), // 3.99.745
      cnt(sb.from("device_requests").select("id", head).eq("status", "waiting")), // SQL 322
      sb.rpc("my_requests").then((r) => (r.error ? null : r.data), () => null), // 3.99.747: only what comes to him, not what an employee decides (SQL 316)
      isAdmin() ? sb.rpc("blacklist_waiting").then((r) => (r.error ? 0 : r.data || 0), () => 0) : 0, // 3.99.759 (SQL 318)
      S.mainDirector ? sb.rpc("account_requests_waiting").then((r) => (r.error ? 0 : r.data || 0), () => 0) : 0, // 3.99.860 (SQL 350)
      isAdmin() ? sb.rpc("block_list").then((r) => (r.data || []).filter((b) => b.status === "waiting").length, () => 0) : 0 // 3.99.862 (SQL 352)
    ]);
    const mine = (k, n) => (asked?.kinds?.includes(k) ? asked.waiting?.[k] || 0 : n); // 3.99.883: before SQL 358 the counts stay as they were
    const at = (h) => (isAdmin() ? h : "#requests");
    return [[asked?.waiting?.salary || 0, "Salary", "#requests"], [mine("sale_check", salesWait), "Store sales report", at("#salescheck")], [cardReqs, "Employee application to review", "#requests"], [devReqs, "Trusted device request", "#requests"], [blackl, "Blacklist check", "#requests"], [acctReqs, "Customer account request", "#requests"], [blocks, "Block request", "#requests"], [apps, "Customer application", "#customers"], [jobs, "Employee application", "#applications"], [changes, "Correction", "#changes"], [memos, "Credit memo", "#creditmemos"],
      [mine("contact", contacts), "Website message", at("#contacts")], [pos, "Lot purchase", "#purchase"], [mine("customer", cords), "Purchase order", at("#custorders")], [mine("print", prints), "Print request", "#printreqs"], [mine("sale_edit", 0), "Store sales edit", "#requests"], [mine("edit", 0), "Voucher change", "#requests"],
      [mine("delivery", dlv.n), "Delivery approval", !isAdmin() ? "#requests" : dlv.id ? `#custorder/${dlv.id}` : "#custorders"], [mine("insurance", insr), "Coverage payment", at("#insurance")], [devs, "Stopped login", "#logins"], [mine("closure", nwd), "Non-working day request", "#outlets"], [mine("upload", copies.length), "New upload", !isAdmin() ? "#requests" : copies.length ? `#${copies[0].owner_type}/${copies[0].owner_id}` : ""]].filter(([n]) => n > 0);
  }
  E.todoItems = todoItems;

  // 3.65: an employee's print / download of an invoice, a payment or a statement of account needs EMON HASAN's approval;
  // approved, it prints once (with the amounts) within 24 hours. EMON HASAN prints at any time.
  async function gatePrint(kind, recordId, label, run) {
    if (isAdmin()) return run();
    const used = await sb.rpc("use_print", { p_kind: kind, p_record: recordId });
    if (used.error) { console.warn("print approval needs 069_print_approval.sql", used.error.message); return run(); } // before the update: as before
    if (used.data === true) {
      const hid = S.hideMoney; S.hideMoney = false;
      try { await run(); } finally { S.hideMoney = hid; }
      return;
    }
    const { data: wait } = await sb.from("print_requests").select("id").eq("requested_by", E.meId()).eq("kind", kind).eq("record_id", recordId).eq("status", "pending").limit(1);
    if (wait?.length) return toast(`${label}: your print request waits for EMON HASAN's approval.`);
    const r = await sb.rpc("request_print", { p_kind: kind, p_record: recordId, p_label: label });
    if (r.error) return fail(r.error, "Could not send the request");
    toast(`Print request sent to EMON HASAN. When approved, you can print ${label} once within 24 hours.`); // 3.99.635: no extra question
  }
  E.gatePrint = gatePrint;
  // EMON HASAN's Print Requests page
  V.printreqs = async () => {
    if (!isAdmin()) { location.hash = "dashboard"; return; }
    E.shell("printreqs", "Print Requests", `${E.empTabs("printreqs")}<div id="prqRes">${busy()}</div>`);
    const here = E.stillHere();
    const { data, error } = await sb.from("print_requests").select("*").order("created_at", { ascending: false }).limit(300);
    if (!here()) return;
    if (error) { $("#prqRes").innerHTML = `<div class="empty">Server update 069 is missing.</div>`; return; }
    const ST = { pending: ["pending", "WAITING"], approved: ["approved", "APPROVED"], used: ["active", "PRINTED"], rejected: ["rejected", "NOT APPROVED"] };
    const rows = data || [];
    const line = (r) => { const wait = r.status === "pending";
      return `<article class="prq${wait ? " wait" : ""}"><span class="prq-i">${ic("print")}</span><div><b>${esc(r.label)}</b><small>${esc(r.requested_by_name || "")} · ${esc(E.dateTime(r.created_at))}</small></div>
        ${wait ? `<div class="btnrow"><button type="button" class="btn small ok" data-prq="${r.id}" data-ok="1">${ic("check")} Approve</button><button type="button" class="btn small danger" data-prq="${r.id}" data-ok="0">${ic("x")} Reject</button></div>`
          : `<div class="prq-s">${pill(...(ST[r.status] || ["pending", r.status]))}${r.decided_by_name ? `<small>${esc(r.decided_by_name)}</small>` : ""}</div>`}</article>`; };
    const n = (s) => rows.filter((r) => r.status === s).length;
    $("#prqRes").innerHTML = `${E.figures([["Waiting", n("pending"), "for your answer", n("pending") ? "warn" : ""], ["Approved", n("approved"), "not printed yet"], ["Printed", n("used"), ""], ["Not Approved", n("rejected"), ""]])}
      ${rows.length ? `<div class="prqs">${[...rows].sort((a, b) => (b.status === "pending") - (a.status === "pending")).slice(0, 100).map(line).join("")}</div>` : `<div class="empty">No print request yet.</div>`}`;
    $$("[data-prq]").forEach((b) => (b.onclick = async () => {
      b.disabled = true;
      const r = await sb.rpc("decide_print", { p_id: b.dataset.prq, p_ok: b.dataset.ok === "1" });
      if (r.error) { b.disabled = false; return fail(r.error, "Could not decide"); }
      toast(b.dataset.ok === "1" ? "Approved: the employee can print it once." : "Not approved."); V.printreqs();
    }));
    E.setRecords(`Print requests: ${rows.length}`);
  };
  async function loadTodo() {
    const items = await todoItems();
    const el = $("#dTodo"); if (!el) return;
    el.hidden = !items.length;
    el.innerHTML = items.length ? `<div class="todo-h">${ic("bell")} Waiting for you <b>${items.reduce((s, [n]) => s + n, 0)}</b></div>
      <div class="todo-list">${items.map(([n, label, href]) => `<a class="todo-chip" href="${href}"><b>${n}</b><span class="todo-l">${esc(label)}${n === 1 ? "" : "s"}</span>${ic("next")}</a>`).join("")}</div>` : "";
  }

  // ======================================================================
  // 1. Customer
  // ======================================================================
  // 3.99.642: the customer accounts that belong to a shop (made by the system, locked to the shop): customer id → shop
  E.shopAccounts = () => Promise.resolve(sb.from("outlets").select("id, code, name, status, customer_id").not("customer_id", "is", null))
    .then((r) => new Map((r.error ? [] : r.data || []).map((o) => [o.customer_id, o])), () => new Map());
  V.customers = async () => {
    E.shell("customers", "Customers", `
      <form id="cuForm" class="find-row" role="search"><input type="search" id="cuQ" placeholder="Name, account no, business or phone" aria-label="Search customers"><button type="submit" class="btn primary" id="cuGo">${ic("search")} Search</button></form>
      <div class="btnrow act-tiles cu-acts">${E.canWrite("customers") ? `<a class="btn" href="#newcustomer">${ic("plus")} New Customer</a><a class="btn" href="#reach">${ic("chat")} Reach Customers</a>` : ""}<button type="button" class="btn" id="cuShops" aria-pressed="false">${ic("lock")} Store Accounts</button>${isStaff() ? `<button type="button" class="btn" id="cuTop">${ic("crown")} Rank</button>` : ""}
</div>
      <div id="cuRes">${busy("Searching")}</div>`);
    const fresh = E.loadGuard();
    const run = async () => {
      const ok = fresh(); // 3.35: a newer search wins over a slower older one
      $("#cuRes").innerHTML = busy("Searching");
      const t = cleanQ($("#cuQ").value), st = "";
      let q = sb.from("customers").select("*").order("created_at", { ascending: false }).limit(1000);
      if (st) q = q.eq("status", st);
      if (t) { const w = E.isNo(t) ? E.likeNo(t) : t.split(/\s+/)[0]; q = q.or(`first_name.ilike.%${w}%,last_name.ilike.%${w}%,account_no.ilike.%${w}%,business_name.ilike.%${w}%,phone.ilike.%${w}%,public_id.ilike.%${w}%,public_ident.ilike.%${w}%`); }
      const [{ data, error }, bal, rk, shops, marks] = await Promise.all([q, E.allRows(() => sb.from("customer_balances").select("customer_id,balance_due").order("customer_id")), E.customerRanks(), E.shopAccounts(), accountMarks()]);
      if (!ok()) return;
      if (error) return fail(error, "Could not load customers");
      const bm = new Map((bal.data || []).map((b) => [b.customer_id, b]));
      const ws = E.isNo(t) ? [t] : t.toLowerCase().split(/\s+/).filter(Boolean);
      const onlyShops = $("#cuShops")?.getAttribute("aria-pressed") === "true"; // 3.99.642: the shops' own accounts
      const rows = (data || []).map((c) => ({ ...c, _shop: shops.get(c.id) || null }))
        .filter((c) => (!onlyShops || c._shop) && ws.every((x) => E.finds([fullName(c), c.account_no, c.business_name, c.phone, c.public_id, c.public_ident, c._shop?.code], x)))
        .map((c) => ({ ...c, due: num(bm.get(c.id)?.balance_due) }));
      // 3.99.159: in the order of the account no (its date and running number: AB-202606001 first)
      const acctNo = (c) => Number(String(c.account_no || "").replace(/\D/g, "")) || 9e12;
      rows.sort((a, b) => acctNo(a) - acctNo(b));
      // 2.9: names that start with what was typed come first (first name, then last name)
      if (ws.length) { const st0 = (v) => String(v || "").toLowerCase().startsWith(ws[0]); const rk = (c) => (st0(c.first_name) ? 0 : st0(c.last_name) ? 1 : 2); rows.sort((a, b) => rk(a) - rk(b)); }
      // 3.99.367: no search: every eligible customer keeps the original lifetime net rank; only the Top 10 badges animate.
      else { const rnk = (c) => rk.get(c.id)?.rank ?? 1e9; rows.sort((a, b) => rnk(a) - rnk(b)); }
      rows.forEach((r, i) => (r._no = i + 1));
      $("#cuRes").innerHTML = E.grid({ cols: [
        { label: ws.length ? "No." : "Rank", num: true, get: (r) => r._no, html: (r) => { const x = !ws.length && rk.get(r.id); return x ? E.rankNo(x.rank, x.rank <= 10 ? "customer-rank-live" : "", x.tier || null) : String(r._no); } },
        { label: "Account No", get: (r) => r.account_no }, { label: "Name", get: (r) => E.fullName(r), html: (r) => `<span class="${num(r.credit_limit) >= 1000000 ? "vip-customer-name" : ""}">${esc(E.fullName(r))}</span>${r._shop ? ` <span class="cu-shop" title="The customer account of the store ${esc(r._shop.code)} (locked)">${ic("lock")} ${esc(r._shop.code)}</span>` : ""}` }, // VIP is shown by the name colour/motion only; CLOSED appears once in Status
        { label: "Phone", phone: false, get: (r) => r.phone || "" }, // 3.83: a phone shows Account No, Name, Status and Balance Due
        { label: "Status", html: (r) => (r.status === "active" && markPill(marks[r.id])) || pill(r.status) },
        { label: "Balance Due", key: "due", num: true, get: (r) => peso(r.due), html: (r) => (r.status === "closed" && num(r.due) > 0.004 ? `<b class="due-red">${esc(peso(r.due))}</b>` : esc(peso(r.due))) }], // 3.99.528: a closed account's balance in red
        rows, onRow: true, rowCls: (r) => (r.status === "closed" ? "cu-closed" : ""), foot: { due: peso(rows.reduce((s, r) => s + r.due, 0)) }, empty: "No customers found." });
      E.bindGrid($("#cuRes"), rows, (r) => (location.hash = "customer/" + r.id));
      E.setRecords(`Customers: ${rows.length}`);
    };
    $("#cuForm").onsubmit = (e) => { e.preventDefault(); run(); };
    if ($("#cuTop")) $("#cuTop").onclick = topCustomers;
    $("#cuShops").onclick = (e) => { const b = e.currentTarget, on = b.getAttribute("aria-pressed") !== "true"; b.setAttribute("aria-pressed", String(on)); b.classList.toggle("on", on); run(); };
    run();
  };

  V.newcustomer = async (back) => {
    if (!E.canWrite("customers")) { toast("Only EMON HASAN and employees with Customer access can open customer accounts.", true); location.hash = "customers"; return; }
    E.shell("newcustomer", "New Customer", `
      <form class="window" id="ncForm" novalidate>
        <div class="wtitle">Account Application</div>
        <div class="wbody">
          <div class="summary-box"><div class="fields wide">
            <span>Application No</span><b id="ncAppNo">Assigned on submit</b>
            <span>Account No (Customer ID)</span><b id="ncAcctNo">Type the name to see it</b>
            <span>Application Date</span><b>${mdy(isoToday())}</b>
            <span>Issued By</span><b>${esc(myName())}</b></div></div>
          <fieldset class="opt"><legend>Personal Details</legend><div class="formgrid">
            <div class="fields wide">
              <label for="ncFirst">First Name *</label><input type="text" id="ncFirst" required autocomplete="given-name">
              <label for="ncMiddle" class="mid-row">Middle Name *</label><input type="text" id="ncMiddle" class="mid-row" autocomplete="additional-name">
              <span></span><div class="checks"><label><input type="checkbox" id="ncNoMid"> I don't have a middle name</label></div>
              <label for="ncLast">Last Name *</label><input type="text" id="ncLast" required autocomplete="family-name">
              <label for="ncPhone">Phone Number *</label><input type="tel" id="ncPhone" required placeholder="09xxxxxxxxx">
              <label for="ncEmail">Email Address</label><input type="email" id="ncEmail">
            </div>
            <div class="fields wide">
              <label for="ncPhoto">Profile Photo</label><input type="file" id="ncPhoto" accept="image/*">
              <span></span><div id="ncPhotoPrev" class="photo-prev">No photo</div>
            </div></div></fieldset>
          <div id="ncCheck" class="person-check" aria-live="polite"></div>
          <fieldset class="opt"><legend>Full Address</legend>
            <div class="fields wide"><label for="ncAddr">Address *</label><input type="text" id="ncAddr" required placeholder="House no, street, barangay, city, province">
            </div></fieldset>
          <fieldset class="opt"><legend>Account</legend><div class="fields wide">
            <label for="ncCredit">Credit Limit</label><input type="number" id="ncCredit" min="0" step="0.01" inputmode="decimal" placeholder="Optional">
            <label for="ncOpen">Opening Balance</label><input type="number" id="ncOpen" min="0" step="0.01" inputmode="decimal" placeholder="Optional — leave empty if none">
          </div></fieldset>
          <fieldset class="opt"><legend>Business</legend><div class="fields wide">
            <label for="ncStart">Business Start Date</label><input type="date" id="ncStart">
            <label for="ncBiz">Business Name</label><input type="text" id="ncBiz">
          </div></fieldset>
          <fieldset class="opt"><legend>Facebook</legend><div class="fields wide">
            <label for="ncFb">Facebook Name</label><input type="text" id="ncFb">
            <label for="ncFbLink">Facebook Account Link</label><input type="url" id="ncFbLink" inputmode="url" autocomplete="off" placeholder="https://www.facebook.com/…">
            <span>Additional Facebook Account?</span><div class="checks"><label><input type="radio" name="ncFbx" value="no" checked> No</label><label><input type="radio" name="ncFbx" value="yes"> Yes</label></div>
            <label for="ncFb2" class="fb2" hidden>Additional Facebook Name</label><input type="text" id="ncFb2" class="fb2" hidden>
            <span>Facebook Account</span><div class="checks"><label><input type="radio" name="ncFbv" value="no" checked> Not Verified</label><label><input type="radio" name="ncFbv" value="yes"> Verified</label></div>
          </div><small>Facebook: optional · one account per person</small></fieldset>
          <fieldset class="opt"><legend>Requirements</legend>
            <div class="fields wide">${fileField("ncReq", "Upload Requirements", 'multiple accept="image/*,application/pdf"')}</div>
            <small>Valid ID · permit · proof of address</small></fieldset>
        </div>
        <div class="wfoot"><div id="ncVer" class="nc-ver" aria-live="polite"></div><button type="button" class="btn" id="ncCancel">Cancel</button><button type="button" class="btn primary" id="ncVerify">${ic("shield")} Verify</button><button type="submit" class="btn" id="ncSubmit" disabled>Submit Application</button></div>
      </form>`);
    // Preview of the account number and application number (the final numbers are given on submit).
    let pvTimer = null, pvSeq = 0;
    const preview = async () => {
      if (!$("#ncFirst")) return; // the form was submitted or left
      const my = ++pvSeq;
      const { data } = await sb.rpc("preview_customer_numbers", { p_first: $("#ncFirst").value.trim(), p_last: $("#ncLast").value.trim() });
      if (my !== pvSeq || !data || !$("#ncAcctNo")) return;
      $("#ncAppNo").textContent = `${data.application_no} (preview)`;
      $("#ncAcctNo").textContent = $("#ncFirst").value.trim() || $("#ncLast").value.trim() ? `${data.account_no} (given when approved)` : "Type the name to see it";
    };
    ["ncFirst", "ncLast"].forEach((k) => ($("#" + k).oninput = () => { clearTimeout(pvTimer); pvTimer = setTimeout(preview, 300); }));
    preview();
    // The customer check while the name and Facebook are typed: the same person cannot open a second account.
    let ckTimer = null, ckSeq = 0, blockedWhy = "";
    const personCheck = async () => {
      const my = ++ckSeq;
      const first = $("#ncFirst")?.value.trim() || "", last = $("#ncLast")?.value.trim() || "", fb = $("#ncFb")?.value.trim() || "", link = $("#ncFbLink")?.value.trim() || "";
      const fb2 = $("input[name=ncFbx]:checked")?.value === "yes" ? $("#ncFb2").value.trim() : "", phone = $("#ncPhone")?.value.trim() || "";
      if (!(first && last) && !fb && !fb2 && !link && !phone) { blockedWhy = ""; if ($("#ncCheck")) $("#ncCheck").innerHTML = ""; return; }
      const { data, error } = await personMatches({ p_first: first, p_last: last, p_fb_name: fb || null, p_fb_extra: fb2 || null, p_fb_link: link || null, p_phone: phone || null });
      if (my !== ckSeq || !$("#ncCheck")) return;
      const rows = error ? [] : data || []; // a failed check is made again by the database when the form is sent
      const open = rows.find((r) => r.blocked && r.status !== "closed"); // a closed account: the blacklist check decides (SQL 318)
      blockedWhy = open ? blockReason(open) : "";
      $("#ncCheck").innerHTML = personCheckHtml(rows);
    };
    ["ncFirst", "ncLast", "ncPhone", "ncFb", "ncFb2", "ncFbLink"].forEach((k) => $("#" + k).addEventListener("input", () => { clearTimeout(ckTimer); ckTimer = setTimeout(personCheck, 400); }));
    $("#ncNoMid").onchange = (e) => { $$(".mid-row").forEach((x) => (x.hidden = e.target.checked)); if (!e.target.checked) $("#ncMiddle").focus(); }; // 3.85: no middle name: the box goes away
    $$("input[name=ncFbx]").forEach((r) => r.addEventListener("change", () => { clearTimeout(ckTimer); ckTimer = setTimeout(personCheck, 100); }));
    $$("input[name=ncFbx]").forEach((r) => (r.onchange = () => $$(".fb2").forEach((x) => (x.hidden = r.value !== "yes" || !r.checked))));
    let photoUrl = "";
    $("#ncPhoto").onchange = (e) => {
      const f = e.target.files[0];
      if (photoUrl) URL.revokeObjectURL(photoUrl); // the photo picked before is let go
      photoUrl = f ? URL.createObjectURL(f) : "";
      $("#ncPhotoPrev").innerHTML = f ? `<img src="${photoUrl}" alt="Profile photo preview">` : "No photo";
    };
    $("#ncCancel").onclick = () => (location.hash = "customers");
    // 3.99.863: first VERIFY (this person against all records, SQL 353), then Submit. Another name, phone, email or
    // Facebook after it needs a new check.
    const v = (id) => $("#" + id).value.trim(), extraFb = () => $("input[name=ncFbx]:checked").value === "yes";
    const who = () => ({ first_name: v("ncFirst"), middle_name: $("#ncNoMid").checked ? "" : v("ncMiddle"), last_name: v("ncLast"), phone: v("ncPhone"), email: v("ncEmail"), facebook_name: v("ncFb"), facebook_link: v("ncFbLink"), extra_facebook_name: extraFb() ? v("ncFb2") : "" });
    let verified = "";
    const ready = (r) => {
      verified = r ? JSON.stringify(who()) : "";
      $("#ncSubmit").disabled = !r; $("#ncSubmit").classList.toggle("primary", !!r); $("#ncVerify").hidden = !!r;
      $("#ncVer").innerHTML = r ? `<span class="nc-ok">${ic("check")} <b>VERIFIED</b>${r.check ? ` <span class="mono">${esc(r.check)}</span>` : ""}</span>` : "";
    };
    const changed = () => { if (verified && verified !== JSON.stringify(who())) ready(null); };
    $("#ncForm").addEventListener("input", changed); $("#ncForm").addEventListener("change", changed);
    $("#ncVerify").onclick = async (e) => {
      if (!filled()) return;
      const b = e.currentTarget, was = JSON.stringify(who()); b.disabled = true;
      const r = await blacklistOk("customer", who(), $("#ncForm"));
      b.disabled = false;
      if (r && $("#ncVer") && was === JSON.stringify(who())) ready(r === true ? {} : r);
    };
    const filled = () => {
      if (!v("ncFirst") || !v("ncLast")) return toast("Enter the first and last name.", true);
      if (!$("#ncNoMid").checked && !v("ncMiddle")) { toast("Enter the middle name, or tick \"I don't have a middle name\".", true); return $("#ncMiddle").focus(); }
      if (!v("ncPhone")) return toast("Enter the phone number.", true);
      if (!v("ncAddr")) return toast("Enter the full address.", true);
      if (v("ncFbLink") && !FB_LINK.test(v("ncFbLink"))) return toast("Enter the Facebook account link, for example https://www.facebook.com/name — or leave it empty.", true);
      if (blockedWhy) return toast(blockedWhy, true);
      if (num(v("ncCredit")) < 0 || num(v("ncOpen")) < 0) return toast("The credit limit and opening balance cannot be negative.", true);
      if (extraFb() && !v("ncFb2")) return toast("Enter the additional Facebook name, or choose No.", true);
      return true;
    };
    $("#ncForm").onsubmit = async (e) => {
      e.preventDefault();
      clearTimeout(pvTimer);
      if (!filled()) return;
      if (!verified) return toast("Press Verify first.", true);
      const noMid = $("#ncNoMid").checked, extra = extraFb();
      E.setBusy(e.target, true, "Submitting");
      let c;
      try {
        const id = uuid();
        let photo_path = null;
        const photo = await E.slimFile($("#ncPhoto").files[0], "photo");
        if (photo) {
          photo_path = `customer/${id}/Profile_Photo_${Date.now()}.${extOf(photo)}`;
          const up = await sb.storage.from("records").upload(photo_path, photo, { contentType: photo.type });
          if (up.error) { photo_path = null; toast("The photo could not be uploaded; the application is saved without it.", true); }
        }
        const row = {
          id, first_name: v("ncFirst"), middle_name: noMid ? null : v("ncMiddle"), no_middle_name: noMid, last_name: v("ncLast"), photo_path, address: v("ncAddr"),
          location_check: "no_need", address_verified: false, // 3.80: no location check (the address only)
          credit_limit: v("ncCredit") ? num(v("ncCredit")) : null, opening_balance: num(v("ncOpen")) || 0,
          business_start_date: v("ncStart") || null, business_name: v("ncBiz") || null,
          facebook_name: v("ncFb") || null, facebook_link: v("ncFbLink") || null, has_extra_facebook: extra, extra_facebook_name: extra ? v("ncFb2") : null,
          facebook_verified: $("input[name=ncFbv]:checked").value === "yes", phone: v("ncPhone"), email: v("ncEmail") || null
        };
        let ins = await sb.from("customers").insert(row).select().single();
        // the server has not 089 yet: saved without the middle name
        if (ins.error && /middle_name/.test(ins.error.message || "")) { delete row.middle_name; delete row.no_middle_name; ins = await sb.from("customers").insert(row).select().single(); }
        if (ins.error) { E.setBusy(e.target, false); if (/VERIFY FIRST|DUPLICATE/.test(ins.error.message || "")) ready(null); return fail(ins.error, "Could not submit the application"); }
        c = ins.data;
        if (photo_path) await sb.from("attachments").insert({ owner_type: "customer", owner_id: c.id, kind: "photo", storage_path: photo_path, file_name: `${c.account_no || c.application_no} Profile Photo`, mime: photo.type, size: photo.size });
      } catch (err) { E.setBusy(e.target, false); return fail(err, "Could not submit the application"); } // 3.35: the form never stays disabled
      const failed = await uploadRecords("customer", c.id, "requirement", filesOf("ncReq"));
      if (failed) toast(`${E.many(failed, "requirement file")} failed to upload. You can add them from the profile.`, true);
      location.hash = `customer/${c.id}/submitted`;
    };
    const f = $("#ncForm"), old = await approvedForm(back);
    if (old && f.isConnected) { formFill(f, old); formWake(f); preview(); personCheck(); toast("Approved. Check the form, add the photo and files again, then verify and submit."); }
  };

  // 3.80: no location check on a customer (the address only)
  function applicationPage(c, photoUrl, reqs) {
    const qr = E.qrDataUrl(custQr(c));
    const bar = E.pdf417DataUrl(c.application_no);
    // 3.2: no photo box; the customer's QR code with the public key stands in that place (left of the customer details)
    return `${printHead("CUSTOMER ACCOUNT APPLICATION", `<img src="${bar}" alt="Application number barcode" class="ph-bar"><div class="mono">${esc(c.application_no)}</div>`)}
      ${cellRows([["Application No", c.application_no], ["Account No", c.account_no], ["UID", E.uidText(c.uid)], ["Application Date", mdy(c.application_date)]], 4)}
      ${box("Customer Information", `<div class="pgrid">
        <div class="pphoto pqr"><img src="${qr}" alt="Customer UID QR code"><div class="mono key">${c.uid ? `UID ${esc(E.uidText(c.uid))}` : esc(c.public_id)}</div></div>
        ${cellGrid([["First Name", c.first_name], ["Middle Name", c.middle_name], ["Last Name", c.last_name], ["Phone Number", c.phone],
          ["Email Address", c.email, c.middle_name ? "span2" : ""], ["Delivery Address", c.address, "span2"]])}</div>`)}
      ${box("Requirements Submitted", `<div class="pv preq">${reqs.length ? reqs.map((r) => `<div><span class="ok-mark">✔</span> ${esc(r.file_name)}</div>`).join("") : "None uploaded yet"}</div>`)}
      ${box("For Office Use", cellGrid([["Issued By", c.issued_by_name], ["Status", c.status], ["Credit Limit (PHP)", c.credit_limit != null ? peso(c.credit_limit) : ""], ["Opening Balance (PHP)", peso(c.opening_balance)]]))}
      <p class="pdecl">I certify that the information above is true and correct, and I agree to the terms of ${esc(C.company.name)}.</p>
      ${sigs("Customer Signature over Printed Name &nbsp; / &nbsp; Date", "Approved by (Signature) &nbsp; / &nbsp; Date")}
      <div class="rp-foot"><span>Submit this signed form to the ${esc(C.company.name)} office.</span><span>${esc(c.application_no)}</span></div>`;
  }
  // An approved account (active, suspended or closed).
  const isApprovedAccount = (c) => ["active", "suspended", "closed"].includes(c.status);
  async function printApplication(c) {
    const att = await attachmentsOf("customer", c.id), reqs = att.filter((a) => a.kind === "requirement");
    // 3.80: an approved account prints the CUSTOMER DETAILS (one page, no signature lines); the signatures are collected
    // only on the application form, before the approval
    if (isApprovedAccount(c)) return E.openPreview(`Customer Details ${c.account_no || c.application_no}`, [await detailsPage(c, att, reqs)], { onePage: true, customerId: c.id, recId: c.id });
    E.openPreview(`Application ${c.application_no}`, [applicationPage(c, null, reqs)], { customerId: c.id, date: c.created_at });
  }

  // 3.80 Customer Details: the approved account's record, made by the portal; no signatures (they are on the application form)
  async function detailsPage(c, att, reqs) {
    // 3.99.454: the FIRST PURCHASE: the customer's first invoice (its date and number), found by the system
    const [ev, firstR] = await Promise.all([sb.from("customer_events").select("action, actor_name, created_at").eq("customer_id", c.id).in("action", ["approve"]).order("created_at", { ascending: false }),
      sb.from("customer_invoices").select("invoice_no, invoice_date").eq("customer_id", c.id).order("invoice_date", { ascending: true }).order("created_at", { ascending: true }).limit(1).then((r) => r, () => ({ data: [] }))]);
    const apr = (ev.data || []).find((x) => x.action === "approve"), first = (firstR.data || [])[0];
    // who approved: the approval log first, else the account's reviewer (the profile), else who issued the account
    const aprBy = apr?.actor_name || (c.reviewed_by ? (await sb.from("profiles").select("full_name").eq("id", c.reviewed_by).maybeSingle().then((r) => r.data?.full_name, () => "")) : "") || c.issued_by_name || "";
    const paper = att.filter((a) => a.kind === "signed_form" || a.kind === "application").sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))[0];
    const no = c.account_no || c.application_no;
    return `${printHead("CUSTOMER DETAILS", `<img src="${E.pdf417DataUrl(no)}" alt="Account number barcode" class="ph-bar"><div class="mono">${esc(no)}</div>`)}
      ${cellRows([["Account No", c.account_no], ["UID", E.uidText(c.uid)], ["Application No", c.application_no], ["Opening Date", mdy(c.application_date)]], 4)}
      ${box("Customer Information", `<div class="pgrid">
        <div class="pphoto pqr"><img src="${E.qrDataUrl(custQr(c))}" alt="Customer UID QR code"><div class="mono key">${c.uid ? `UID ${esc(E.uidText(c.uid))}` : esc(c.public_id)}</div></div>
        ${cellGrid([["First Name", c.first_name], ["Middle Name", c.middle_name], ["Last Name", c.last_name], ["Phone Number", c.phone],
          ["Email Address", c.email, c.middle_name ? "span2" : ""], ["Business Name", c.business_name, "span2"], ["Delivery Address", c.address, "span2"]])}</div>`)}
      ${box("Account", cellGrid([["Status", c.status], ["Issued By", c.issued_by_name], ["Credit Limit (PHP)", c.credit_limit != null ? peso(c.credit_limit) : ""], ["Opening Balance (PHP)", peso(c.opening_balance)],
        ["First Purchase", first ? `${mdy(first.invoice_date)} · ${first.invoice_no || ""}` : "No purchase yet", "span2"]]))}
      ${box("Business & Social", cellGrid([["Business Start Date", mdy(c.business_start_date)], ["Public Identification", c.public_ident], ["Facebook Name", c.facebook_name],
        ["Additional Facebook", c.has_extra_facebook ? c.extra_facebook_name || "YES" : "NO"], ["Facebook Account Link", c.facebook_link, "span2"]]))}
      ${box("Approved", cellGrid([["Approved By", aprBy], ["Approved On", E.dateTime(apr?.created_at || c.reviewed_at)], ["Record Date", mdy(c.created_at)], ["Signed Application Form", paper ? `On file · uploaded ${mdy(paper.created_at)}` : "Not on file"]]))}
      ${box("Requirements Submitted", `<div class="pv preq">${reqs.length ? reqs.map((r) => `<div><span class="ok-mark">✔</span> ${esc(r.file_name)}</div>`).join("") : "None uploaded"}</div>`)}
      <div class="rp-foot"><span>System generated by ${esc(E.APP)} · no signature needed · scan the QR code to check it</span><span>${esc(no)}</span></div>`;
  }

  // 3.99.321: a closed account: the action no (EO-…), the date it was closed and the blacklist no
  const closeNo = (c) => { const note = String(c.status_note || ""); return (note.match(/\b[A-Z]{2,4}-\d{4}-\d{2}-\d{2,6}\b/) || note.match(/\b[A-Z]{2,4}-[0-9A-Z]+-[0-9A-Z-]{3,}\b/) || [])[0] || ""; };
  // the day the account was closed (its closing order, else the CLOSE event, else the last change)
  const closedAt = (c, orders = [], evs = []) => {
    const no = closeNo(c), l = no ? (orders || []).find((x) => x.order_no === no) : null;
    const e = [...(evs || [])].reverse().find((x) => /clos/i.test(`${x.action} ${x.note || ""}`));
    return l?.applied_at || l?.approved_at || l?.created_at || e?.created_at || c.updated_at || "";
  };
  function closedInfo(c, orders = [], evs = []) {
    const no = closeNo(c), at = closedAt(c, orders, evs);
    const bl = no ? no.replace(/^[A-Z]{2,4}-/, "BL-") : `BL-${String(c.account_no || "").replace(/^[A-Z]+-/, "")}`;
    return `<div class="ch-band-closed"><b>CLOSED ACCOUNT</b>${no && !no.startsWith("BL-") ? `<span>${esc(no)}</span>` : ""}${at ? `<span>CLOSED ${esc(mdy(at))}</span>` : ""}<span>BLACKLIST NO ${esc(bl)}</span></div>`;
  }
  // Suspended / closed accounts are marked for everyone who opens them.
  function statusBanner(c, orders = [], evs = []) {
    if (c.status === "closed") return ""; // 3.99.321: shown in the red band of the head instead
    if (c.status === "suspended") { // 3.99.220: SUSPENDED · the action no (EO-…) · the date
      const note = String(c.status_note || ""), no = (note.match(/\b[A-Z]{2,4}-\d{4}-\d{2}-\d{2,6}\b/) || note.match(/\b[A-Z]{2,4}-[0-9A-Z]+-[0-9A-Z-]{3,}\b/) || [])[0] || "";
      const l = no ? (orders || []).find((x) => x.order_no === no) : null;
      const e = [...(evs || [])].reverse().find((x) => /suspend|restrict/i.test(`${x.action} ${x.note || ""}`));
      const at = l?.applied_at || l?.approved_at || l?.created_at || e?.created_at || "";
      return `<div class="banner warn sus-b">⚠ <b>SUSPENDED</b>${no ? ` · <span class="mono">${esc(no)}</span>` : ""}${at ? ` · ${esc(mdy(at))}` : ""}${!no && note ? ` · ${esc(note)}` : ""}</div>`;
    }
    if (c.status === "rejected") return `<div class="banner closed">REJECTED APPLICATION${c.status_note ? " — " + esc(c.status_note) : ""}</div>`;
    return "";
  }
  // Record numbers and codes in a typewriter font; names, dates and amounts in the normal font.
  // a code (an account no, KG-202611030) is in the code font; a count (49) is not (3.99.17)
  const idBox = (label, value) => { const v = String(value || ""); return `<div class="idbox"><small>${esc(label)}</small><b class="${/^[A-Z0-9][A-Z0-9-]*\d[A-Z0-9-]*$/i.test(v) && (/[A-Z]/i.test(v) || v.length >= 6) ? "mono" : ""}">${esc(value || "—")}</b></div>`; };

  V.customer = async (id, extra) => {
    // 3.35: drawn again after a change (Approve, an upload …) only while this customer's page is still open, never over
    // the page the person went to while the change was saved
    const [rk, rid] = location.hash.slice(1).split("/");
    if (rk !== "customer" || decodeURIComponent(rid || "") !== String(id)) return;
    E.shell("customer", "Customer", busy());
    const here = E.stillHere();
    // 3.0: the customer and everything on the page are asked for at the same time (all need only the id)
    const [c, att, bal, invs, pays, memos, ev, ords, shops, marks] = await Promise.all([
      getCustomer(id),
      attachmentsOf("customer", id),
      sb.from("customer_balances").select("*").eq("customer_id", id).maybeSingle(),
      sb.from("invoice_balances").select("*").eq("customer_id", id).order("invoice_date", { ascending: false }).order("created_at", { ascending: false }),
      sb.from("payments_received").select("*, payment_links(invoice_id, amount, removed_at)").eq("customer_id", id).order("paid_date", { ascending: false }).order("created_at", { ascending: false }),
      sb.from("credit_memos").select("*").eq("customer_id", id).order("memo_date", { ascending: false }).order("created_at", { ascending: false }),
      sb.from("customer_events").select("*").eq("customer_id", id).order("created_at"),
      sb.from("order_letters").select("*").eq("customer_id", id).order("created_at", { ascending: false }),
      E.shopAccounts(), accountMarks()
    ]);
    if (!here()) return; // another page was opened while this one loaded
    if (!c) { $("#main").innerHTML = `<div class="empty">Customer not found. <a href="#customers">Back to Customers</a></div>`; return; }
    if (extra === "submitted") return renderSubmitted(c);
    // 3.99.863: a closed account shows its blacklist record in place of the profile; the full profile opens from there (the Director)
    if (c.status === "closed" && isStaff() && !(extra === "full" && isAdmin()) && await E.closedCustomer(c, { b: bal.data || {}, invs: invs.data || [], orders: ords.data || [] }, here)) return;
    if (!here()) return;
    const b = bal.data || { total_invoiced: 0, total_paid: 0, total_credits: 0, balance_due: 0, total_charges: 0, total_settlement: 0 };
    if (!here()) return;
    const signed = att.filter((a) => a.kind === "signed_form" || a.kind === "application");
    const orders = ords.data || [];
    const mark = marks[c.id], held = mark === "hold"; // 3.99.860
    const canInvoice = c.status === "active" && !held && E.canWrite("invoices");
    // 3.99.528: A CLOSED ACCOUNT makes nothing new (no invoice, credit memo, order or request): it takes only payments, and
    // only until its balance is paid
    const closed = c.status === "closed";
    const fu = S.hideMoney || !isStaff() ? { html: "", bind: () => {} } : E.followCard(c, invs.data, pays.data); // 3.99.682; 3.99.683: it replaces the Balance Due card
    const canPay = (closed ? num(b.balance_due) > 0.004 : ["active", "suspended"].includes(c.status)) && (E.canWrite("payments") || E.canWrite("invoices"));
    const canMemo = ["active", "suspended"].includes(c.status) && E.canWrite("creditmemos");
    const DID = { approve: "APPROVED", reject: "REJECTED", verify: "VERIFIED" }; // 3.99.884: the log says what was done, not the button
    const history = [
      ...(ev.data || []).map((r) => ({ src: "event", id: r.id, at: r.created_at, action: E.gateEventLabel?.(r) || DID[r.action] || String(r.action || "").toUpperCase(), by: r.actor_name || "", note: r.note || "" })),
    ].sort((x, y) => String(y.at).localeCompare(String(x.at))); // 3.22: newest first; no change records
    const overdue = (invs.data || []).filter(isOverdue).sort((x, y) => String(x.due_date).localeCompare(String(y.due_date)));
    const rets = [], cms = [];
    for (const m of memos.data || []) (m.is_return ? rets : cms).push(m);
    const tabs = ["Details", "Statement", `Invoices (${(invs.data || []).length})`, `Payments (${(pays.data || []).length})`, `Credit Memos (${cms.length})`, `Documents (${att.length})`, "History", `Overdue (${overdue.length})`, `Returns (${rets.length})`, ""]; // 9: no tab any more (the numbers of the others stay)
    const showOrders = isStaff() && !!E.customerOrdersOf; // 3.37: the customer's orders (tab 10)
    if (showOrders) tabs.push("Purchase Orders");
    const boss = isAdmin(); // 3.99.220: INFO only for the Director: the personal information, documents, medals history and forms
    const achAt = isStaff() && !boss ? tabs.push("Achieved") - 1 : -1; // 3.99.180/200: medals and the prize pool (staff)
    const infoAt = boss ? tabs.push("Personal Details") - 1 : -1;
    // 3.99.925: the account opens first: every invoice and payment with the balance after it (not before the account is approved)
    const acAt = isStaff() && !S.hideMoney && !["pending", "verified", "rejected"].includes(c.status) ? tabs.push("Account") - 1 : -1, top = acAt < 0 ? 0 : acAt;
    const order = tabs.map((t, i) => i).sort((x, y) => (y === acAt) - (x === acAt) || x - y);
    E._cuLog = { title: `${c.account_no || c.application_no || ""} ${fullName(c)}`, entries: () => [
      ...history.map((r) => ({ at: r.at, what: r.action, by: r.by, note: r.note })),
      ...(invs.data || []).map((r) => ({ at: r.created_at || r.invoice_date, what: `INVOICE ${r.invoice_no} · PHP ${peso(r.total_amount)}`, by: r.created_by_name })),
      ...(pays.data || []).map((r) => ({ at: r.created_at || r.paid_date, what: `PAYMENT ${r.receipt_no} · PHP ${peso(r.amount)}`, by: r.created_by_name }))] };
    const histHtml = `${S.mainDirector ? `<div class="btnrow log-row"><button type="button" class="btn small" id="cuLog">${ic("download")} Download Log</button>${E.logBtn("cuLogPrint")}</div>` : ""}<div class="hist-fit">` + E.grid({ cols: [{ label: "Date / Time", get: (r) => stamp(new Date(r.at)) }, { label: "Action", get: (r) => r.action }, { label: "By", html: (r) => (/^E-?PORTAL$/i.test(String(r.by || "").trim()) || !r.by ? `<span class="mail-from sys">${esc(C.company.name)} <i class="vf" title="Verified">${ic("check")}</i></span>` : esc(r.by)) }, { label: "Note", get: (r) => r.note },
          /* 3.99.386: history is kept permanently: no delete button (SQL 168) */], rows: history }) + `</div>`;
    const docsHtml = `${filesHtml(att.map((a) => a.kind === "signed_form" ? { ...a, kind: "application" } : a), "No documents yet.")}${isStaff() && c.status !== "closed" ? `<div class="fields wide" style="margin-top:8px">${fileField("pfAdd", "Add Requirement", "multiple data-save-now")}</div>` : ""}`;
    $(".band h1").textContent = `Customer › ${fullName(c)}`;
    const shop = shops.get(c.id); // 3.99.642: the account of a shop
    $("#main").innerHTML = `
      ${shop ? `<a class="cu-shopbar" href="#outlet/${esc(shop.id)}">${ic("lock")}<div><b>STORE ACCOUNT · ${esc(shop.code)}${shop.name && shop.name !== shop.code ? ` · ${esc(shop.name)}` : ""}</b><small>Locked to the store. Open the store</small></div>${ic("next")}</a>` : ""}
      ${statusBanner(c, orders, ev.data || [])}
      <section class="cust-hero st-${esc(c.status)}">${c.status === "closed" ? closedInfo(c, orders, ev.data || []) : ""}${isApprovedAccount(c) && isStaff() && c.status !== "closed" ? `<div class="ch-band-tag"><span id="pfStanding"></span><span class="ch-medals" id="pfMedals"></span></div>` : ""}
        <div class="ch-pic ch-pic-qr"><div class="ch-photo ch-qrbox"><canvas id="pfQr" aria-label="Customer QR code"></canvas></div>
          <div class="ch-qrid">${E.vipBox(c.credit_limit)}<b class="mono key" id="pfKey" title="Public Identification">${esc(c.public_ident || "—")}</b><button type="button" class="linkbtn" id="pfCopy">${ic("copy")} Copy</button></div>${isApprovedAccount(c) && isStaff() ? `<div class="ch-tags"></div>` : ""}</div>
        <div class="ch-main">
          <div class="ch-name"><h2 class="${num(c.credit_limit) >= 1000000 ? "vip-customer-name" : ""}">${esc(fullName(c))}</h2>${pill(c.status)}${mark ? (E.collects() ? `<a class="mark-a" href="#collectarea/${esc(c.id)}">${markPill(mark)}</a>` : markPill(mark)) : ""}${isStaff() ? `<span class="pf-rank" id="pfRank" data-cid="${esc(c.id)}" hidden></span><span class="pf-mmedal" id="pfMonthMedal" data-cid="${esc(c.id)}" hidden></span>` : ""}${c.hide_identity ? `<span class="hid-chip" title="Printed and downloaded papers show ${esc(c.public_ident || "")} instead of the name">${ic("lock")} IDENTITY HIDDEN</span>` : ""}</div>
          <div class="ch-sub">${c.email ? `<span class="ch-mail">${esc(c.email)}</span>` : ""}</div>
          <div class="ch-ids">
            ${idBox("Account No", c.account_no)}${E.uidBox(c.uid)}${idBox("Application No", c.application_no)}${idBox("Opened", mdy(c.application_date))}${c.credit_limit != null ? idBox("Credit Limit", "PHP " + peso(c.credit_limit)) : ""}
          </div>
        </div>
      </section>
      ${acAt >= 0 && !closed ? custBalance(c, b, invs.data || [], pays.data || []) : ""}
      ${(fu.html || acAt >= 0) && !closed ? "" : `<div class="due-card ${closed && num(b.balance_due) > 0.004 ? "closed" : num(b.balance_due) > 0 ? "warn" : num(b.balance_due) < 0 ? "credit" : "ok"}"><div><div class="k">Balance Due</div><div class="v">PHP ${peso(b.balance_due)}</div></div>
        <small>${closed ? (num(b.balance_due) > 0.004 ? "CLOSED ACCOUNT · only payments are taken until this balance is paid" : "CLOSED ACCOUNT · nothing is due · nothing more can be recorded") : num(b.balance_due) > 0 ? "Amount the customer still owes" : num(b.balance_due) < 0 ? `Overpaid · PHP ${peso(-num(b.balance_due))} is ready for the customer's next invoice (used automatically)` : "Nothing due · fully paid"} · see Details for the full summary</small></div>`}
      ${acAt >= 0 || closed ? "" : fu.html}
      <div class="actionbar">
        ${canInvoice ? `<a class="btn primary" href="#newinvoice/${c.id}">${ic("plus")} Record Invoice</a>` : ""}
        ${isStaff() && c.phone && (!fu.html || closed) ? `<a class="btn" href="tel:${esc(String(c.phone).replace(/[^\d+]/g, ""))}">${ic("call")} Call</a>` : ""}
        ${canPay ? `<a class="btn" href="#newpayment/${c.id}">${ic("plus")} Record Payment</a>` : ""}
        ${canMemo ? `<a class="btn" href="#newcreditmemo/${c.id}">${ic("plus")} Credit Memo</a>` : ""}
        ${c.status === "active" && !held && E.canWrite("eooffice") && E.customerOrdersOf ? `<a class="btn" href="#newcustorder/${c.id}">${ic("box")} Purchase Order</a>` : ""}
        ${isApprovedAccount(c) && isStaff() && !closed ? `<button type="button" class="btn" id="pfRequest">${ic("stamp")} Request</button>` : ""}
        ${E.canWrite("customers") ? `<button type="button" class="btn${c.hide_identity ? " ok" : ""}" id="pfHide">${ic("lock")} ${c.hide_identity ? "Identity Hidden on Papers" : "Hide Identity on Papers"}</button>` : ""}
        <span class="grow"></span>
        ${tools("customers", c, `${c.account_no || c.application_no} ${fullName(c)}`, { reload: () => V.customer(c.id), afterDelete: () => (location.hash = "customers"), noFix: isApprovedAccount(c) && (!isStaff() || c.status === "closed") })}
      </div>
      ${isApprovedAccount(c) && isStaff() ? E.requestsHtml(c, orders) : ""}
      <div class="docgrid">${signed.length && !att.pending.some((a) => ["signed_form", "application"].includes(a.kind)) ? "" : copyCard({ key: "appcopy", title: "Customer Application Form", tag: "Upload", sub: "Signed form", ownerType: "customer", ownerId: c.id, att, kind: "signed_form", kinds: ["signed_form", "application"], canUpload: isStaff() && c.status !== "closed" })}</div>
      ${isAdmin() && ["pending", "verified"].includes(c.status) ? reviewPanel(c, signed, att.length) : ""}
      <div class="tabs" id="pfTabs">${order.map((i) => [tabs[i], i]).map(([t, i]) => !t ? "" : `<button type="button" class="${i === top ? "on" : ""}" data-t="${i}"${(boss && (i === 5 || i === 6)) ? " hidden" : ""}>${esc(t)}</button>`).join("")}</div>
      <div class="tabpanes">
        ${acAt >= 0 ? `<div data-p="${acAt}" id="pfAcct">${custAccountHtml(c, b, invs.data || [], pays.data || [], memos.data || [], orders)}</div>` : ""}
        <div data-p="0"${acAt >= 0 ? " hidden" : ""}>${detailsTable(c, b)}</div>
        <div data-p="1" hidden id="pfSoa">${busy("Loading statements")}</div>
        <div data-p="2" hidden>${E.grid({ cols: INV_COLS.filter((x) => x.label !== "Customer" && x.label !== "Account No"), rows: invs.data || [], onRow: true, empty: "No invoices yet." })}</div>
        <div data-p="3" hidden>${E.grid({ cols: PAY_COLS.filter((x) => x.label !== "Customer" && x.label !== "Account No"), rows: pays.data || [], onRow: true, empty: "No payments yet." })}</div>
        <div data-p="4" hidden>${cms.length ? `<div class="btnrow"><button type="button" class="btn small" data-hprint="cm">${ic("print")} Print</button></div>` : ""}${E.grid({ cols: CM_HIST, rows: cms, onRow: true, empty: "No credit memos." })}</div>
        <div data-p="5" hidden>${boss ? "" : docsHtml}</div>
        <div data-p="7" hidden>${overdue.length ? `<div class="btnrow"><button type="button" class="btn small" data-hprint="od">${ic("print")} Print</button></div>` : ""}${E.grid({ cols: OD_HIST, rows: overdue, onRow: true, empty: "No overdue invoice." })}</div>
        <div data-p="8" hidden>${rets.length ? `<div class="btnrow"><button type="button" class="btn small" data-hprint="rt">${ic("print")} Print</button></div>` : ""}${E.grid({ cols: RET_HIST, rows: rets, onRow: true, empty: "No returns." })}</div>
        ${showOrders ? `<div data-p="10" hidden id="pfOrders">${busy()}</div>` : ""}
        ${achAt >= 0 ? `<div data-p="${achAt}" hidden id="pfAchTab" data-cid="${esc(c.id)}">${busy()}</div>` : ""}
        ${boss ? `<div data-p="${infoAt}" hidden class="pf-info">
          <div class="info-sec"><h4>${ic("user")} Personal Information</h4>${E.vaultBox("Personal Information", bioTable(c))}</div>
          <div class="docgrid">${docCard({ key: "app", title: isApprovedAccount(c) ? "Customer Details" : "Customer Application Form", tag: "System Generated",
        sub: isApprovedAccount(c) ? `${c.account_no || c.application_no} · System`: `${c.application_no} · Print · Sign`, ownerType: "customer", ownerId: c.id, att, kind: "__system", canUpload: false, print: () => printApplication(c),
        approved: isApprovedAccount(c) ? (() => { const a = [...(ev.data || [])].reverse().find((x) => x.action === "approve"); return { name: a?.actor_name || "", at: a?.created_at || c.reviewed_at }; })() : null })}</div>
          ${signed.length ? `<div class="info-sec"><h4>${ic("doc")} Customer Application Form · signed</h4>${filesHtml(signed, "")}</div>` : ""}
          <div class="info-sec"><h4>${ic("folder")} Documents (${att.length})</h4>${docsHtml}</div>
          <div class="info-sec"><h4>${ic("crown")} Achieved History</h4><div id="pfAchTab" data-cid="${esc(c.id)}">${busy()}</div>${E.medalRules()}</div>
          <div class="info-sec"><h4>${ic("clock")} History</h4>${histHtml}</div>
          <div class="info-sec" id="pfFree" hidden></div>
        </div>` : ""}
        <div data-p="6" hidden>${boss ? "" : histHtml}</div>
      </div>`;
    E.drawQr($("#pfQr"), custQr(c));
    fu.bind();
    if ($("#pfAcct")) E.bindMoney($("#pfAcct"));
    // Change or remove the profile photo. The new photo is kept in Files; the old one leaves Files (and, for the
    // Director, is deleted from storage too).
    const dropOld = (old) => { if (old && isAdmin()) sb.storage.from("records").remove([old]).catch(() => {}); };
    if ($("#pfPhotoFile")) $("#pfPhotoFile").onchange = async (e) => {
      if (!e.target.files[0]) return;
      if (!/^image\//.test(e.target.files[0].type)) return toast("Choose a photo (an image file).", true);
      const f = await E.slimFile(e.target.files[0], "photo");
      const path = `customer/${c.id}/Profile_Photo_${Date.now()}.${extOf(f)}`;
      const up = await sb.storage.from("records").upload(path, f, { contentType: f.type });
      if (up.error) return fail(up.error, "The photo could not be uploaded");
      const { error } = await sb.rpc("set_customer_photo", { p_id: c.id, p_path: path });
      if (error) return fail(error, "Could not save the photo");
      await sb.from("attachments").insert({ owner_type: "customer", owner_id: c.id, kind: "photo", storage_path: path, file_name: `${c.account_no || c.application_no} Profile Photo`, mime: f.type, size: f.size });
      dropOld(c.photo_path);
      toast("Photo saved."); V.customer(c.id);
    };
    if ($("#pfPhotoDel")) $("#pfPhotoDel").onclick = async () => {
      if (!(await E.confirmBox(`Remove the photo of <b>${esc(fullName(c))}</b>? The profile will show no photo.`, { ok: "Remove Photo", danger: true }))) return;
      const { error } = await sb.rpc("set_customer_photo", { p_id: c.id, p_path: null });
      if (error) return fail(error, "Could not remove the photo");
      dropOld(c.photo_path);
      toast("Photo removed."); V.customer(c.id);
    };
    if ($("#pfHide")) $("#pfHide").onclick = async () => { // 3.99.199: HIDE IDENTITY on the printed / downloaded papers
      const on = !c.hide_identity;
      if (!(await E.confirmBox(on ? `Hide the real name on this customer's printed and downloaded papers? They will show the Public Identification <b>${esc(c.public_ident || "")}</b> instead. The screens stay the same.` : "Show the real name on this customer's papers again?", { title: on ? "Hide Identity on Papers" : "Show Identity on Papers", ok: on ? "Hide Identity" : "Show Identity" }))) return;
      const { error } = await sb.rpc("customer_hide_identity", { p_customer: c.id, p_on: on });
      if (error) return fail(error, /customer_hide_identity|schema cache|PGRST202/.test(error.message || "") ? "Server update 129 is missing" : "Could not save");
      toast(on ? "Identity hidden on papers." : "Identity shown on papers."); V.customer(c.id);
    };
    $("#pfCopy").onclick = async () => {
      try { await navigator.clipboard.writeText(c.public_ident || ""); toast("Public Identification copied."); }
      catch (_) { getSelection().selectAllChildren($("#pfKey")); toast("Press Ctrl+C (or tap Copy on a phone) to copy the selected Public Identification."); }
    };
    $$("#pfTabs button").forEach((t) => (t.onclick = () => {
      $$("#pfTabs button").forEach((x) => x.classList.toggle("on", x === t));
      $$(".tabpanes > div").forEach((p) => (p.hidden = p.dataset.p !== t.dataset.t));
    }));
    // 3.64: a staff login without "13 See Balances & History" sees no purchase history (statements, invoices, payments, memos, overdue, returns)
    if (S.hideMoney) {
      [1, 2, 3, 4, 7, 8].forEach((i) => { $(`#pfTabs [data-t="${i}"]`)?.remove(); $(`.tabpanes [data-p="${i}"]`)?.remove(); });
      $("#pfTabs")?.insertAdjacentHTML("beforebegin", `<div class="banner info">${ic("shield")} Balance: EMON HASAN only</div>`);
    }
    E.keepTab("#pfTabs", "customer:" + c.id);
    if (showOrders) E.customerOrdersOf(c.id).then((rows) => {
      const el = $("#pfOrders"); if (!el || !here()) return;
      if (!rows) { el.innerHTML = `<div class="empty">Purchase orders are not ready: server updates 041 to 046 are missing.</div>`; return; }
      el.innerHTML = E.customerOrdersHtml(rows, c.id);
      E.bindGrid(el, rows, (o) => (location.hash = "custorder/" + o.id));
      const t = $('#pfTabs button[data-t="10"]'); if (t) t.textContent = `Purchase Orders (${rows.length})`;
    });
    E.bindGrid($('[data-p="2"]'), invs.data || [], (r) => (location.hash = "invoice/" + r.id));
    E.bindGrid($('[data-p="3"]'), pays.data || [], (r) => (location.hash = "payment/" + r.id));
    // payments with money not yet linked to an invoice, and the credit (overpaid) that is ready for other invoices
    sb.from("payment_available").select("receipt_no, available").eq("customer_id", c.id).gt("available", 0.004).then(({ data, error }) => {
      const el = $("#pfFree"); if (!el || error || !data?.length) return;
      el.hidden = false;
      const sum = data.reduce((t, r) => t + num(r.available), 0);
      el.innerHTML = `<h4>${ic("wallet")} Unlinked Payments</h4><div class="pay-free"><b>PHP ${peso(sum)}</b> · ${data.length} payment${data.length === 1 ? "" : "s"} (${data.slice(0, 6).map((r) => esc(r.receipt_no || "")).join(", ")}${data.length > 6 ? " …" : ""})${num(b.balance_due) < 0 ? ` · Overpaid credit <b>PHP ${peso(-num(b.balance_due))}</b>` : ""}</div>`;
    }, () => {});
    E.bindGrid($('[data-p="4"]'), cms, (r) => (location.hash = "creditmemo/" + r.id));
    E.bindGrid($('[data-p="7"]'), overdue, (r) => (location.hash = "invoice/" + r.id));
    E.bindGrid($('[data-p="8"]'), rets, (r) => (location.hash = "creditmemo/" + r.id));
    // 3.13: print the Overdue, Returns or Credit Memo history of this customer
    $$("[data-hprint]").forEach((b) => (b.onclick = () => {
      const k = b.dataset.hprint, set = { od: ["Overdue Invoices", OD_HIST, overdue], rt: ["Return History", RET_HIST, rets], cm: ["Credit Memo History", CM_HIST, cms] }[k];
      const total = k === "od" ? set[2].reduce((t, r) => t + num(r.balance), 0) : set[2].reduce((t, r) => t + num(r.request_amount), 0);
      E.openPreview(`${set[0]} ${c.account_no || ""}`, E.listingPages({ title: set[0], range: `${fullName(c)} · Account No ${c.account_no || ""}`,
        cols: set[1].filter((x) => !x.html).concat(set[1].filter((x) => x.html).map((x) => ({ label: x.label, get: x.text }))), rows: set[2],
        summary: { title: "Summary", cols: ["", "Count", k === "od" ? "Balance Overdue" : "Total Amount"], rows: [], total: ["Total", String(set[2].length), peso(total)] } }), { customerId: c.id });
    }));
    if (!$("#pfSoa")) { /* 3.64: no statements for this login */ }
    else if (!["pending", "verified", "rejected"].includes(c.status)) renderSoaTab(c, invs.data || [], pays.data || [], memos.data || [], orders, ev.data || []);
    else $("#pfSoa").innerHTML = `<div class="empty">Statements start after the account is approved.</div>`;
    bindFiles($("#main"));
    bindDocCards($("#main"), () => V.customer(c.id));
    bindTools($("#main"));
    const gctx = { b, invs: invs.data || [], pays: pays.data || [], memos: memos.data || [], orders };
    if ($("#pfRequest")) $("#pfRequest").onclick = () => E.customerRequest(c, gctx);
    E.bindRequests(c, orders);
    E.standingBadge($("#pfStanding"), c, gctx);
    if (isStaff()) E.blockRecords?.(c.id, $(".cust-hero"), () => V.customer(c.id)); // SQL 353: waiting, or an account that is active again
    if ($("#pfRank")) E.customerRanks().then((rk) => { // original lifetime net rank, fixed at Monday; only the Top 10 badge animates
      const el = $("#pfRank"), r = rk.get(c.id);
      if (!r || !el || el.dataset.cid !== c.id) return;
      el.innerHTML = E.rankTag(r.rank, r.tier || null, r.rank <= 10); el.title = `Rank ${r.rank} · lifetime net sales up to Monday ${mdy(r.as_of)}`; el.hidden = false;
    });
    // 3.99.389: the RANK of last month (#1 gold, #2 silver, #3 bronze) stays beside the name for the whole next month (SQL 169)
    if ($("#pfMonthMedal")) Promise.resolve(sb.rpc("customer_month_ranks")).then(({ data }) => {
      const el = $("#pfMonthMedal"), m = (data || []).find((x) => x.customer_id === c.id);
      if (!el || !m || el.dataset.cid !== c.id) return;
      const mon = new Date(`${String(m.month).slice(0, 10)}T00:00:00`).toLocaleDateString("en-US", { month: "long", year: "numeric" }).toUpperCase();
      el.className = `pf-mmedal md${m.rank}`; el.innerHTML = `${ic("crown")}<b>#${m.rank} OF ${esc(mon)}</b>`;
      el.title = `Rank #${m.rank} customer of ${mon} (${["", "gold", "silver", "bronze"][m.rank]})`; el.hidden = false;
    }, () => {});
    if ($("#pfAchTab") || $("#pfMedals")) E.achievements("customer", c.id).then((a) => {
      const m = $("#pfMedals"); if (m && a) m.innerHTML = E.medalMini(a); // only medal types actually won, beside the account standing
      const p = $("#pfAchTab"); if (p && p.dataset.cid === c.id) { p.innerHTML = E.achHtml(a, "customer"); E.bindAch(p, c.id, () => V.customer(c.id)); } });
    if ($("#pvShow")) $("#pvShow").onclick = () => { const el = $("#pvCode"); const hidden = el.textContent.startsWith("•"); el.textContent = hidden ? el.dataset.code || "(none)" : "••••••••"; $("#pvShow").textContent = hidden ? "Hide" : "Show"; };
    if ($("#pfAdd")) $("#pfAdd").onchange = async (e) => { const here = E.stillHere(), f = await uploadRecords("customer", c.id, "requirement", Array.from(e.target.files)); toast(f ? `${E.many(f, "file")} failed to upload.` : "Uploaded.", f > 0); if (here()) V.customer(c.id); };
    if (isAdmin() && ["pending", "verified"].includes(c.status)) bindReview(c);
    E.setRecords(c.account_no ? `Account: ${c.account_no}` : `Application: ${c.application_no}`);
  };

  // 2.7: the account amounts are listed here; the profile shows only the Balance Due
  // 3.99.367: original customer ranking: every active customer with positive lifetime net sales, fixed each Monday.
  // 3.99.375: the ranking in three kinds: ALL TIME (lifetime, fixed at Monday), THIS WEEK and THIS MONTH (SQL 166)
  async function topCustomers() {
    const m = E.modal("Customer Ranking", `<div class="rk-tabs" role="tablist"><button type="button" class="on" data-rk="all">All Time</button><button type="button" data-rk="month">This Month</button></div><div id="rkBoard">${busy()}</div>`, `<button type="button" class="btn" data-x>Close</button>`);
    m.el.querySelector("[data-x]").onclick = m.close;
    const names = new Map();
    const show = async (kind) => {
      const box = m.el.querySelector("#rkBoard"); if (!box) return;
      box.innerHTML = busy();
      let list = [], note = "";
      if (kind === "all") {
        const rk = await E.customerRanks(); list = [...rk.values()].sort((a, b) => a.rank - b.rank);
        note = list.length ? `Lifetime net purchases up to Monday ${mdy(list[0].as_of)}` : "";
      } else {
        const { data, error } = await sb.rpc("customer_period_ranks", { p_kind: kind });
        if (error) { box.innerHTML = `<div class="empty">Server update 166 is missing.</div>`; return; }
        list = data || [];
        note = list.length ? `${kind === "week" ? "This week" : "This month"}: ${mdy(list[0].period_start)} to ${mdy(list[0].period_end)}` : "";
      }
      const need = list.map((r) => r.customer_id).filter((id) => !names.has(id));
      if (need.length) { const { data } = await sb.from("customers").select("id, first_name, middle_name, last_name, account_no, business_name").in("id", need); (data || []).forEach((c) => names.set(c.id, c)); }
      if (!m.el.isConnected) return;
      box.innerHTML = list.length ? `<p class="rank-note">${ic("clock")} ${esc(note)}</p>
        <div class="rank-board">${list.map((r) => { const c = names.get(r.customer_id) || {};
          return `<a class="rank-row rr${Math.min(r.rank, 6)}" href="#customer/${esc(r.customer_id)}">${E.rankNo(r.rank, `lg${r.rank <= 10 ? " customer-rank-live" : ""}`, r.tier || null)}<div><b>${esc(fullName(c) || "—")}</b><small>${esc([c.account_no, c.business_name].filter(Boolean).join(" · "))}</small></div>${r.net != null ? `<em>PHP ${peso(r.net)}</em>` : ""}</a>`; }).join("")}</div>`
        : `<div class="empty">No customer has net purchases ${kind === "week" ? "this week" : kind === "month" ? "this month" : "yet"}.</div>`;
      box.querySelectorAll("a").forEach((a) => a.addEventListener("click", () => m.close()));
    };
    m.el.querySelectorAll("[data-rk]").forEach((b) => (b.onclick = () => { m.el.querySelectorAll("[data-rk]").forEach((x) => x.classList.toggle("on", x === b)); show(b.dataset.rk); }));
    show("all");
  }


  // The details of a customer application as [label, text, html] rows, for the Details tab and the Director's Review (3.35)
  const appRows = (c) => ({
    phone: ["Phone", c.phone], email: ["Email", c.email], address: ["Full Address", c.address],
    credit: ["Credit Limit", c.credit_limit != null ? "PHP " + peso(c.credit_limit) : ""], opening: ["Opening Balance", "PHP " + peso(c.opening_balance)],
    business: ["Business Name", c.business_name], start: ["Business Start Date", mdy(c.business_start_date)],
    fb: ["Facebook Name", c.facebook_name], fbLink: ["Facebook Account Link", c.facebook_link, fbLinkHtml(c.facebook_link)],
    fbExtra: ["Additional Facebook", c.has_extra_facebook ? "Yes — " + (c.extra_facebook_name || "") : "No"], issued: ["Issued By", c.issued_by_name]
  });
  // 3.99.269: the customer's Download Log (history, invoices, payments)
  document.addEventListener("click", (e) => {
    const b = e.target.closest?.("#cuLog, #cuLogPrint"); if (!b || !E._cuLog) return;
    (b.id === "cuLog" ? E.downloadLog : E.printEntries("customer"))(E._cuLog.title, E._cuLog.entries());
  });
  function detailsTable(c, b = null) {
    const st = b ? num(b.total_settlement) : 0;
    const money = b ? [["Total Invoiced", "PHP " + peso(b.total_invoiced)], ["Additional Charge", "PHP " + peso(b.total_charges)],
      ["Settlement Adjustment", `${st < 0 ? "− " : st > 0 ? "+ " : ""}PHP ${peso(Math.abs(st))}`], ["Total Paid", "PHP " + peso(b.total_paid)],
      ["Credits / Discounts", "PHP " + peso(b.total_credits)], ["Balance Due", "PHP " + peso(b.balance_due)]] : [];
    const a = appRows(c);
    const rows = [ // 3.99.220: the account figures only (the personal information is in the Director's Info tab)
      ["Full Name", fullName(c).toUpperCase()], ["Account No", c.account_no], ...(c.uid ? [["UID", E.uidText(c.uid)]] : []), a.credit, a.opening, ...money, // 3.99.262: the full name first
      [["pending", "verified", "rejected"].includes(c.status) ? "Application Date" : "Opening Date", mdy(c.application_date)], ["Account Status", c.status.toUpperCase()], ["Status Note", c.status_note]
    ];
    return E.kvTable(rows);
  }
  // 3.99.220: all the bio data of the customer (Director's Info tab)
  function bioTable(c) {
    const a = appRows(c);
    return E.kvTable([
      ["Account No", c.account_no], ["Application No", c.application_no], ["Public Identification", c.public_ident],
      ["First Name", c.first_name], ...(c.middle_name ? [["Middle Name", c.middle_name]] : []), ["Last Name", c.last_name],
      a.phone, a.email, a.address, a.business, a.start, a.fb, a.fbLink, a.fbExtra,
      ["Application Date", mdy(c.application_date)], a.issued, ["Account Status", c.status.toUpperCase()]
    ]);
  }

  // 3.34: the Director sees all the data of the application, checks the records (verification), then approves or rejects.
  // The signed paper form is not needed to approve; it can still be scanned or uploaded on the Signed Paper Copy card.
  function reviewPanel(c, signed, nDocs) {
    const a = appRows(c);
    const facts = [["Name", fullName(c)], a.phone, a.email, a.address, a.business, a.start, a.fb, a.fbLink, a.fbExtra, a.credit, a.opening,
      ["Application Date", mdy(c.application_date)], a.issued];
    const verified = c.status === "verified";
    return `<fieldset class="opt review"><legend>APPLICATION DETAILS — ${esc(c.application_no)}</legend>
      <ol class="steps">
        <li><b>What the customer wrote</b><span class="rv-say">Everything on the application form.</span>
          <div class="rv-facts">${facts.map(([k, v, html]) => `<div><small>${esc(k)}</small><b>${html || esc(v || "—")}</b></div>`).join("")}</div>
          ${nDocs ? `<button type="button" class="btn small" id="rvDocs">${ic("doc")} Documents (${nDocs})</button>` : ""}</li>
        <li><b>Check records</b><span class="rv-say">Same name · Facebook · phone</span>
          <div class="btnrow"><button type="button" class="btn primary" id="rvCheck">Check &amp; Verify</button>
          <button type="button" class="btn" id="rvFb">${c.facebook_verified ? "Mark Facebook NOT verified" : "Mark Facebook verified"}</button>
</div><div id="rvResult">${verified ? `<div class="addr-msg ok">✔ Already verified.</div>` : ""}</div></li>
        <li><b>Decide</b><span class="rv-say">Approve to open the account, or reject the application.</span>
          <div class="fields wide"><label for="rvNote">Note</label><input type="text" id="rvNote" placeholder="Optional note (shown in history)"></div>
          <div class="btnrow"><button type="button" class="btn ok" id="rvApprove"${verified ? "" : ' disabled title="Press Check &amp; Verify first"'}>Approve — Activate Account</button>
          <button type="button" class="btn danger" id="rvReject">Reject</button><small class="muted" id="rvFirst"${verified ? " hidden" : ""}>Press <b>Check &amp; Verify</b> first.</small></div>
          <small class="muted">Signed form: ${signed.length ? "On file" : "Optional"}</small></li>
      </ol></fieldset>`;
  }
  function bindReview(c) {
    // 3.35: Approve opens once the application is verified, and closes again when the check finds a BLOCKED person
    const approveOpen = (on, why = "Press <b>Check &amp; Verify</b> first.") => {
      const ap = $("#rvApprove"), first = $("#rvFirst");
      if (ap) { ap.disabled = !on; if (on) ap.removeAttribute("title"); else ap.title = why.replace(/<[^>]+>/g, "").replace(/&amp;/g, "&"); }
      if (first) { first.hidden = on; first.innerHTML = why; }
    };
    // true when the application is verified (verified now, or before)
    const verify = async () => {
      if (c.status !== "verified") {
        const r = await sb.rpc("customer_action", { p_id: c.id, p_action: "verify", p_note: null });
        if (r.error) { fail(r.error, "Could not verify"); return false; }
        c.status = "verified"; toast("Verified.");
        // the status at the top shows VERIFIED at once
        $(".cust-hero")?.classList.replace("st-pending", "st-verified");
        const p = $(".cust-hero .ch-name .pill"); if (p) p.outerHTML = pill("verified");
      }
      approveOpen(true);
      return true;
    };
    $("#rvCheck").onclick = async () => {
      const out = $("#rvResult"), btn = $("#rvCheck");
      btn.disabled = true; // 3.35: one check at a time
      out.innerHTML = busy("Checking records");
      try {
        const { data, error } = await sb.rpc("customer_duplicates", { p_id: c.id });
        if (error) { out.innerHTML = ""; return fail(error, "Could not check records"); }
        if (!data.length) {
          out.innerHTML = busy("Verifying");
          out.innerHTML = (await verify()) ? `<div class="addr-msg ok">✔ VERIFIED. No other record is the same.</div>` : "";
        } else if (data.some((r) => r.blocked)) {
          out.innerHTML = personCheckHtml(data);
          E.bindGrid(out, data, (r) => (location.hash = "customer/" + r.id));
          approveOpen(false, "BLOCKED: this person cannot open an account (see the check above).");
        } else {
          out.innerHTML = `<div class="addr-msg warn">⚠ ${E.many(data.length, "similar account")} · check:</div>` +
            E.grid({ cols: [{ label: "Account No", get: (r) => r.account_no }, { label: "Name", get: fullName }, { label: "Phone", get: (r) => r.phone || "" }, { label: "Status", html: (r) => pill(r.status) }, { label: "Matched On", get: (r) => (r.matched_on || "").replace(/\b\w/g, (x) => x.toUpperCase()) }], rows: data, onRow: true })
            + `<div class="btnrow"><button type="button" class="btn" id="rvAnyway">Not the same person — Verify anyway</button></div>`;
          E.bindGrid(out, data, (r) => (location.hash = "customer/" + r.id));
          $("#rvAnyway").onclick = async (e) => {
            e.currentTarget.disabled = true;
            if (await verify()) { $("#rvAnyway")?.closest(".btnrow").remove(); out.insertAdjacentHTML("beforeend", `<div class="addr-msg ok">✔ Verified by EMON HASAN.</div>`); }
            else if ($("#rvAnyway")) $("#rvAnyway").disabled = false;
          };
        }
      } finally { btn.disabled = false; }
    };
    $("#rvFb").onclick = async () => {
      const r = await sb.rpc("customer_action", { p_id: c.id, p_action: c.facebook_verified ? "facebook_unverified" : "facebook_verified", p_note: null });
      if (r.error) return fail(r.error, "Could not update"); V.customer(c.id);
    };
    if ($("#rvDocs")) $("#rvDocs").onclick = () => { const t = $('#pfTabs button[data-t="5"]'); if (t) { t.click(); t.scrollIntoView({ block: "center" }); } }; // tab 5: Documents
    const act = async (a) => {
      const btns = [$("#rvApprove"), $("#rvReject")], was = btns.map((b) => b.disabled);
      btns.forEach((b) => (b.disabled = true)); // 3.35: one decision at a time
      const r = await sb.rpc("customer_action", { p_id: c.id, p_action: a, p_note: $("#rvNote").value.trim() || null });
      if (r.error) { btns.forEach((b, i) => (b.disabled = was[i])); return fail(r.error, "Could not update the account"); }
      toast(a === "approve" ? `Approved. ${r.data?.account_no || c.account_no || "The account"} is now ACTIVE.` : "Application rejected.");
      V.customer(c.id);
    };
    $("#rvApprove").onclick = () => act("approve");
    $("#rvReject").onclick = async () => { if (await E.confirmBox(`Reject the application of <b>${esc(fullName(c))}</b>?`, { ok: "Reject", danger: true })) act("reject"); };
  }

  function renderSubmitted(c) {
    $(".band h1").textContent = "Application Submitted";
    $("#main").innerHTML = `<div class="window submitted">
      <div class="wtitle">✔ Submitted. Waiting for review.</div>
      <div class="wbody"><div class="sub-grid">
        <div class="fields wide">
          <span>Account Name</span><b>${esc(fullName(c))}</b>
          <span>Account No</span><b class="mono big">${c.account_no ? esc(c.account_no) : "Given when EMON HASAN approves"}</b>
          <span>Application No</span><b class="mono">${esc(c.application_no)}</b>
          <span>Application Date</span><b>${mdy(c.application_date)}</b>
          <span>Public ID</span><b class="mono key">${esc(c.public_id)}</b>
          <span>Issued By</span><b>${esc(c.issued_by_name || "")}</b>
          <span>Status</span><span>${pill(c.status)}</span>
        </div>
        <div class="sub-qr"><canvas id="subQr"></canvas><small>Scan to open this account</small></div></div>
      </div>
      <div class="wfoot">${E.paperBtns("subPrint", "Print Application")}<a class="btn" href="#customer/${c.id}">Open Customer Profile</a><a class="btn" href="#newcustomer">New Customer</a></div></div>`;
    E.drawQr($("#subQr"), custQr(c));
    $("#subPrint").onclick = () => printApplication(c);
  }

  // ======================================================================
  // Statement of Account (SOA)
  // ======================================================================
  const insOfInvoice = (i) => { const n = String(i?.po_number || "").trim().toUpperCase(); return /^INS-\d{6}-\d+$/.test(n) ? n : ""; };
  E.insOfInvoice = insOfInvoice;
  const monthStart = (iso) => String(iso).slice(0, 7) + "-01";
  const nextMonth = (iso) => { const d = new Date(monthStart(iso) + "T00:00:00"); d.setMonth(d.getMonth() + 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-01`; };
  const dayBefore = (iso) => { const d = new Date(iso + "T00:00:00"); d.setDate(d.getDate() - 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
  // Same rules as the database: invoices, approved Additional Charge orders and Settlement Adjustments that add
  // (on the day they were carried out) debit; payments, approved credit/discount memos (on approval date) and
  // Settlement Adjustments that take money off credit. Each line is named in short business words in capitals (2.2):
  // a sale is its INVOICE (the invoice number), a payment is PAYMENT RECEIVED, a memo is CREDIT MEMO or DISCOUNT.
  // 3.80.1: an insurance added to the customer's account (its bill carries the insurance no INS-YYYYMM-NNN) is COVERAGE
  function txnsOf(invs, pays, memos, orders = [], cust = null) {
    const t = [];
    if (num(cust?.opening_balance) > 0) t.push({ date: cust.application_date, ref: cust.account_no, desc: "OPENING BALANCE", debit: num(cust.opening_balance), credit: 0 });
    invs.forEach((i) => { const ins = insOfInvoice(i); t.push({ date: i.invoice_date, ref: ins || i.invoice_no, desc: ins ? "COVERAGE" : "INVOICE", debit: num(i.total_amount), credit: 0, inv: i }); });
    orders.filter((o) => ["charge", "settlement"].includes(o.subject_type) && o.status === "applied" && o.applied_at).forEach((o) => {
      const off = o.subject_type === "settlement" && o.adjust_type === "reduce";
      t.push({ date: isoDay(new Date(o.applied_at)), ref: o.order_no, desc: o.subject_type === "charge" ? "ADDITIONAL CHARGE" : "SETTLEMENT ADJUSTMENT", debit: off ? 0 : num(o.amount), credit: off ? num(o.amount) : 0, ord: o });
    });
    pays.forEach((p) => t.push({ date: p.paid_date, ref: p.receipt_no, desc: "PAYMENT RECEIVED", debit: 0, credit: num(p.amount), pay: p }));
    memos.filter((m) => ["approved", "paid"].includes(m.status) && offBalance(m) && m.approved_at)
      .forEach((m) => t.push({ date: isoDay(new Date(m.approved_at)), ref: m.memo_no, desc: m.is_return ? `RETURN${m.po_number ? " · " + m.po_number : ""}` : m.requested_action === "discount" ? "DISCOUNT" : "CREDIT MEMO", debit: 0, credit: num(m.request_amount), memo: m }));
    return t.sort((a, b) => a.date.localeCompare(b.date) || (b.debit - a.debit));
  }
  // 3.99.925: THE ACCOUNT OF A CUSTOMER LIKE A BANK ACCOUNT (EMON HASAN): an invoice is the CREDIT (+), a payment the DEBIT (−), the
  // balance is what the customer still owes. The same records and the same sum as the statement, so nothing is saved or changed here
  function custAccount(c, invs, pays, memos, orders) {
    let bal = 0;
    return txnsOf(invs, pays, memos, orders, c).map((x) => { bal = Math.round((bal + x.debit - x.credit) * 100) / 100; return { ...x, plus: x.debit, minus: x.credit, balance: bal }; });
  }
  const CA_WORD = { "INVOICE": "Invoice", "COVERAGE": "Coverage", "OPENING BALANCE": "Opening Balance", "ADDITIONAL CHARGE": "Additional Charge", "SETTLEMENT ADJUSTMENT": "Settlement", "PAYMENT RECEIVED": "Payment", "DISCOUNT": "Discount", "CREDIT MEMO": "Credit Memo" };
  const caLine = (x) => ({ name: CA_WORD[x.desc] || "Return", what: [x.ref, x.pay && METHOD[x.pay.method]].filter(Boolean).join(" · "), date: x.date, plus: x.plus, minus: x.minus, balance: x.balance,
    trx: (x.inv || x.pay || x.memo || x.ord)?.id || "", href: x.inv ? `invoice/${x.inv.id}` : x.pay ? `payment/${x.pay.id}` : x.memo ? `creditmemo/${x.memo.id}` : x.ord ? `order/${x.ord.id}` : "" });
  // one list for every money account (customer, company): newest first, the first 15 lines and Show All. The amounts keep their
  // .00, so the eye (Hide Amounts) covers them
  E.moneyList = (rows, empty, last = "Balance") => (!rows.length ? `<div class="grid-wrap"><div class="empty">${esc(empty)}</div></div>` : `<div class="sa-list sa-money"><div class="sa-h" aria-hidden="true"><span>Transaction</span><span>Details</span><span>Date</span><span>Reference</span><span>Amount</span><span>${last}</span></div>${rows.map((r, i) => {
    const [mon, day, year] = mdy(r.date).split(/[\s-]+/), tag = r.href ? "a" : "div", in_ = num(r.plus) > 0;
    return `<${tag} class="sa-r ${r.start ? "" : in_ ? "in" : "out"}"${r.href ? ` href="#${esc(r.href)}"` : ""}${i >= 15 ? " hidden" : ""}><b class="sa-f">${esc(r.name)}${r.tag || ""}</b>
      <span class="sa-s"><span class="sa-w">${esc(r.what || "")}</span><span class="sa-dt">${esc(`${mon.slice(0, 3)} ${day}`)}<u class="k"> ${esc(year || "")}</u></span><span class="sa-n mono"${r.trx ? ` data-mref="${esc(r.trx)}" data-trxof="${esc(r.trx)}"` : ""}></span></span>
      <span class="sa-a">${r.start ? "" : `${in_ ? "+" : "−"} ${peso(num(r.plus) || num(r.minus))}`}</span><span class="sa-b">${r.small ?? `<i>Balance </i>${r.balance < 0 ? "−" : ""}${peso(Math.abs(r.balance))}`}</span></${tag}>`; }).join("")}
    ${rows.length > 15 ? `<div class="grid-foot"><button type="button" class="btn small" data-saall>Show All ${rows.length}</button></div>` : ""}</div>`);
  // the All / Credit / Debit / Due buttons over the lists. lists: [key, word, rows, what an empty list says, the last column]
  E.moneyTabs = (lists, extra = "") => `<div class="btnrow ep-payrow"><div class="seg" data-saf>${lists.map(([k, t], i) => `<button type="button" class="${i ? "" : "on"}" data-f="${k}">${t}</button>`).join("")}</div>${extra}</div>
    ${lists.map(([k, , rows, empty, last], i) => `<div data-pf="${k}"${i ? " hidden" : ""}>${E.moneyList(rows, empty, last)}</div>`).join("")}`;
  E.bindMoney = (box) => {
    // the REFERENCE of every line (SQL 368, 372); a line without one shows its TRX ID
    Promise.resolve(E.fillRefs?.(box)).catch(() => {}).then(() => E.fillTrx(box)).catch(() => {});
    $$("[data-saf] button", box).forEach((b) => (b.onclick = () => { $$("[data-saf] button", box).forEach((x) => x.classList.toggle("on", x === b)); $$("[data-pf]", box).forEach((x) => (x.hidden = x.dataset.pf !== b.dataset.f)); }));
    $$("[data-saall]", box).forEach((b) => (b.onclick = () => { $$(":scope > [hidden]", b.closest(".sa-list")).forEach((x) => (x.hidden = false)); b.parentElement.remove(); }));
  };
  // the balance at the top of the page: what is overdue and the last payment stand under it
  function custBalance(c, b, invs, pays) {
    const g = fuGroup(c, invs, pays), due = num(b.balance_due);
    const say = [g.late > 0.004 ? `<em>PHP ${peso(g.late)} overdue</em>` : "", due < -0.004 ? "paid too much, kept for the next invoice" : due > 0.004 ? "" : "nothing is due", g.last ? `last payment ${esc(mdy(g.last.paid_date))}` : ""].filter(Boolean).join(" · ");
    return `<section class="sal sa sa-cust"><div class="sal-top"><div><small>Account · ${esc(c.account_no || "")}</small><b>${due < 0 ? "−" : ""}PHP ${peso(Math.abs(due))}</b><span>Balance${say ? ` · ${say}` : ""}</span></div></div></section>`;
  }
  function custAccountHtml(c, b, invs, pays, memos, orders) {
    const acct = custAccount(c, invs, pays, memos, orders), end = acct.length ? acct[acct.length - 1].balance : 0, due = new Map(invs.filter((r) => r.pay_status !== "paid" && num(r.balance) > 0.004).map((r) => [r.id, r]));
    const tag = (x) => { const r = x.inv && due.get(x.inv.id); return r ? `<em class="${isOverdue(r) ? "late" : ""}">${isOverdue(r) ? "Overdue" : r.pay_status === "partial" ? "Part Paid" : "Due"}</em>` : ""; };
    const all = acct.map((x) => ({ ...caLine(x), tag: tag(x) })).reverse();
    const open = acct.filter((x) => x.inv && due.has(x.inv.id)).map((x) => { const r = due.get(x.inv.id); return { ...caLine(x), tag: tag(x), what: `${x.ref} · due ${mdy(r.due_date).replace(/^([A-Z]{3})[A-Z]*/, "$1")}`, plus: num(r.balance), small: `of ${peso(r.total_amount)}` }; });
    return `${Math.abs(end - num(b.balance_due)) > 0.004 ? `<div class="banner warn">These lines make PHP ${peso(end)}, but the saved balance is PHP ${peso(b.balance_due)}. Tell EMON HASAN.</div>` : ""}
      ${E.moneyTabs([["all", "All", all, "No transaction yet."], ["in", "Credit", all.filter((r) => r.plus > 0), "No invoice yet."], ["out", "Debit", all.filter((r) => r.minus > 0), "No payment yet."], ["due", "Due", open, "Nothing is due.", "Invoice"]])}`;
  }
  // The first SOA of an account is the month the account was opened (its application date): entries dated before it
  // (old receipts and purchases recorded later) are in that first SOA, which starts from zero. No SOA is made for the
  // months before (2.2).
  const openMonth = (c) => monthStart(c?.application_date || isoToday());
  const coveredFrom = (c, start, txns) => (monthStart(start) === openMonth(c) ? [start, ...txns.map((x) => x.date)].sort()[0] : start);
  const before = (txns, d) => txns.filter((x) => x.date < d).reduce((s, x) => s + x.debit - x.credit, 0);
  const within = (txns, a, b) => txns.filter((x) => x.date >= a && x.date <= b);

  // Copies attached to the SOA: each invoice's uploaded copy and each payment's receipt for the month.
  async function monthCopies(invoices, payments) {
    const out = [];
    const pick = async (ownerType, rows, kinds, label, noOf, amtKey) => {
      if (!rows.length) return;
      const { data } = await sb.from("attachments").select("*").eq("owner_type", ownerType).in("kind", kinds).in("owner_id", rows.map((r) => r.id)).order("created_at", { ascending: false });
      for (const r of rows) {
        const list = (data || []).filter((a) => a.owner_id === r.id);
        const a = kinds.map((k) => list.find((x) => x.kind === k)).find(Boolean);
        if (!a) continue;
        const img = isImage(a);
        out.push({ label, no: noOf(r), amount: r[amtKey], date: r.invoice_date || r.paid_date, url: img ? await signedUrl(a.storage_path, 1800) : "", pdf: !img });
      }
    };
    await pick("invoice", invoices, ["signed_form"], "INVOICE", (r) => r.invoice_no, "total_amount");
    out.forEach((x) => { const i = invoices.find((r) => r.invoice_no === x.no && x.label === "INVOICE"), ins = insOfInvoice(i); if (ins) { x.label = "COVERAGE"; x.no = ins; } });
    await pick("payment", payments, ["signed_form", "receipt"], "RECEIPT", (r) => r.receipt_no, "amount");
    return out.sort((a, b) => String(a.date).localeCompare(String(b.date)));
  }
  const copiesSummary = (copies) => (copies.length ? `${copies.length} DOCUMENT${copies.length === 1 ? "" : "S"} ATTACHED` : "");

  // Statement numbers are made by the system: SOA-YYYYMM-<account no> for a month (the same number the monthly
  // statement gets on the 1st), SOA-YYYYMMDD-<account no> for a print of all transactions up to that day.
  const soaNo = (iso, c, day = false) => `SOA-${String(iso).slice(0, day ? 10 : 7).replace(/-/g, "")}-${c.account_no}`;
  // Bank-statement layout: customer name left, statement and account numbers right, running balance, then
  // attached invoice and receipt copies. System-generated: no signature lines.
  // 3.99.782: on the line above the letterhead: the UID at the left, the month of the statement in red at the right (no day)
  const soaTop = (c, start, end) => ({ customerId: c.id, topLeft: c.uid ? `UID ${E.uidText(c.uid)}` : "",
    topText: [...new Set([monthText(start), monthText(end)])].filter(Boolean).map((m) => m.replace(/ \d{4}$/, "")).join(" - ").toUpperCase() }); // no year (it stands in PERIOD COVERED)
  function soaPages(c, p, txns, images) {
    let bal = p.opening;
    const rows = txns.map((x) => { bal += x.debit - x.credit; return { ...x, bal }; });
    const deb = txns.reduce((s, x) => s + x.debit, 0), cre = txns.reduce((s, x) => s + x.credit, 0);
    const closing = p.closing ?? (p.opening + deb - cre);
    const head = `${printHead("STATEMENT OF ACCOUNT")}
      <div class="soa-top"><div class="soa-cust"><b>${esc(fullName(c).toUpperCase())}</b><br>ACCOUNT NO : ${esc(c.account_no)}</div>
        <div class="soa-acct"><span>Statement No :</span><b>${esc(p.no || "—")}</b>
          <span>Period Covered :</span><b>${mdy(p.from || p.start)} - ${mdy(p.end)}</b></div></div>`;
    const page1 = `${head}
      <table class="soa-table"><thead><tr><th>DATE</th><th>REFERENCE NO.</th><th>TRANSACTION DESCRIPTION</th><th class="num">DEBIT</th><th class="num">CREDIT</th><th class="num">BALANCE</th></tr></thead>
      <tbody><tr><td>${mdy(p.from || p.start)}</td><td></td><td>BEGINNING BALANCE</td><td></td><td></td><td class="num">${peso(p.opening)}</td></tr>
        ${rows.map((x) => `<tr><td>${mdy(x.date)}</td><td>${esc(x.ref)}</td><td>${esc(x.desc)}</td><td class="num">${x.debit ? peso(x.debit) : ""}</td><td class="num">${x.credit ? peso(x.credit) : ""}</td><td class="num">${peso(x.bal)}</td></tr>`).join("")}
        <tr class="soa-end"><td>${mdy(p.end)}</td><td></td><td>ENDING BALANCE</td><td></td><td></td><td class="num">${peso(closing)}</td></tr>
        <tr class="soa-total"><td><b>TOTAL</b></td><td>${rows.length} TRANSACTION${rows.length === 1 ? "" : "S"}</td><td>${esc(copiesSummary(images))}</td><td class="num">${peso(deb)}</td><td class="num">${peso(cre)}</td><td></td></tr></tbody></table>
      <div class="soa-due${closing > 0.004 ? " owed" : ""}"><span>AMOUNT DUE</span><b>PHP ${peso(closing)}</b><small>${esc(closing < 0 ? `OVERPAID — ${words(-closing)}` : words(closing))}</small></div>
      <div class="soa-sys">SYSTEM-GENERATED STATEMENT. NO SIGNATURE REQUIRED.</div>
      <div class="soa-thanks">THANK YOU FOR YOUR BUSINESS.</div>`;
    const pages = [page1];
    for (let i = 0; i < images.length; i += 4) {
      const chunk = images.slice(i, i + 4);
      pages.push(`<div class="soa-pg">Page ${pages.length + 1}</div><div class="ph-title" style="text-align:left">ATTACHED DOCUMENTS — ${esc(monthText(p.start))}</div>
        <div class="soa-imgs">${chunk.map((im) => `<figure>${im.url ? `<img src="${esc(im.url)}" alt="${esc(im.label)} ${esc(im.no)}">` : `<div class="soa-pdf">${esc(im.label)} ${esc(im.no)} — COPY ON FILE (PDF)</div>`}
          <figcaption>ACCOUNT NO. ${esc(c.account_no)} &nbsp;·&nbsp; ${esc(im.label)} ${esc(im.no)} &nbsp;·&nbsp; PHP ${peso(im.amount)}</figcaption></figure>`).join("")}</div>`);
    }
    return pages;
  }

  async function printSoa(c, p, allTxns, allInvs) {
    const from = p.from || coveredFrom(c, p.start, allTxns);
    const txns = within(allTxns, from, p.end);
    const invs = allInvs.filter((i) => i.invoice_date >= from && i.invoice_date <= p.end);
    const pays = txns.filter((x) => x.pay).map((x) => x.pay);
    const images = await monthCopies(invs, pays);
    E.openPreview(`SOA ${p.no || monthText(p.start)}`, soaPages(c, { ...p, from }, txns, images), soaTop(c, from, p.end));
  }

  // One SOA a month, from the month the account was opened to this month (the first one also has the entries dated
  // before it). A month's saved statement is used when there is one; this month runs to date.
  async function renderSoaTab(c, invs, pays, memos, orders, evs = []) {
    const box = $("#pfSoa"); if (!box) return;
    const { data } = await sb.from("statements").select("*").eq("customer_id", c.id).order("period_start");
    if (!box.isConnected) return; // another page was opened while the statements loaded
    const txns = txnsOf(invs, pays, memos, orders, c);
    const cm = monthStart(isoToday()), open = openMonth(c);
    const saved = new Map((data || []).filter((s) => s.period_start >= open).map((s) => [s.period_start, s]));
    const rows = [];
    // 3.99.528: a CLOSED account: after the month it was closed, only a month with a payment gets its SOA (the others are skipped)
    const shut = c.status === "closed" && closedAt(c, orders, evs) ? monthStart(isoDay(new Date(closedAt(c, orders, evs)))) : null;
    const paidIn = (m) => txns.some((x) => x.pay && x.date >= m && x.date < nextMonth(m));
    for (let m = open; m <= cm; m = nextMonth(m)) {
      if (shut && m > shut && !paidIn(m)) continue;
      const s = saved.get(m), from = coveredFrom(c, m, txns);
      if (s) { rows.push({ start: s.period_start, from, end: s.period_end, opening: num(s.opening_balance), closing: num(s.closing_balance), no: s.statement_no, debit: num(s.total_debit), credit: num(s.total_credit) }); continue; }
      const end = m === cm ? isoToday() : dayBefore(nextMonth(m));
      const t = within(txns, from, end), opening = m === open ? 0 : before(txns, m);
      const debit = t.reduce((x, y) => x + y.debit, 0), credit = t.reduce((x, y) => x + y.credit, 0);
      rows.push({ start: m, from, end, opening, debit, credit, closing: opening + debit - credit, no: soaNo(m, c), live: m === cm });
    }
    rows.reverse();
    rows.forEach((r) => paper(`soa:${r.no}`, () => printSoa(c, r, txns, invs)));
    box.innerHTML = `<div class="btnrow"><button type="button" class="btn" id="soaAll">${ic("print")} Print All Transactions</button></div>
      ${E.grid({ cols: [
        { label: "Period", get: (r) => (r.live ? `${monthText(r.start)} (to date)` : monthText(r.start)).toUpperCase() }, { label: "Statement No", get: (r) => r.no },
        { label: "Opening", num: true, get: (r) => peso(r.opening) }, { label: "Debit", num: true, get: (r) => peso(r.debit) },
        { label: "Credit", num: true, get: (r) => peso(r.credit) }, { label: "Closing", num: true, get: (r) => peso(r.closing) },
        { label: "", html: () => `<span class="btn">Print SOA</span>` }], rows, onRow: true })}
      `;
    E.bindGrid(box, rows, (r) => gatePrint("soa", c.id, `SOA ${r.no || monthText(r.start)} · ${fullName(c)}`, () => printSoa(c, r, txns, invs)));
    $("#soaAll", box).onclick = () => gatePrint("soa", c.id, `All Transactions · ${fullName(c)}`, () => {
      const start = txns.length ? monthStart(txns[0].date) : monthStart(c.application_date);
      E.openPreview(`All Transactions ${c.account_no}`, soaPages(c, { start, end: isoToday(), opening: 0, no: soaNo(isoToday(), c, true) }, within(txns, start, isoToday()), []), soaTop(c, start, isoToday()));
    });
  }

  // 3.99.220: no All Statements page: each customer's SOA is on the profile
  V.statements = () => { location.hash = "customers"; };

  // ======================================================================
  // 2. Invoice
  // ======================================================================
  // 3.13: an invoice not fully paid after its due date is OVERDUE (what is paid comes from invoice_balances: a payment not
  // linked to an invoice pays the oldest invoices first by itself)
  const isOverdue = (r) => r.pay_status !== "paid" && num(r.balance) > 0.004 && r.due_date && r.due_date < isoToday();
  const daysOver = (r) => Math.max(0, Math.floor((new Date(isoToday() + "T00:00:00") - new Date(r.due_date + "T00:00:00")) / 86400000));
  const payPill = (r) => `${pill(r.pay_status)}${isOverdue(r) ? ` ${pill("overdue")}` : ""}`;
  const INV_COLS = [
    // 3.90.2: an invoice of a coverage shows the coverage logo (the shield), not the word
    { label: "Invoice No", get: (r) => r.invoice_no, html: (r) => `${esc(r.invoice_no)}${insOfInvoice(r) ? ` <span class="cov-ic" title="Coverage ${esc(insOfInvoice(r))}" aria-label="Coverage">${ic("shield")}</span>` : ""}` }, { label: "Date", get: (r) => mdy(r.invoice_date) },
    { label: "Terms", pad: false, get: (r) => r.payment_terms || "" }, { label: "Due Date", get: (r) => mdy(r.due_date) },
    { label: "Account No", pad: false, get: (r) => r.account_no }, { label: "Customer", get: (r) => E.fullName(r) },
    { label: "Boxes", num: true, get: (r) => qtyText(r.total_boxes) }, { label: "Pcs", num: true, get: (r) => qtyText(r.total_pcs) },
    { label: "Amount", key: "total_amount", num: true, get: (r) => peso(r.total_amount) },
    { label: "Returned", key: "amount_returned", num: true, get: (r) => (num(r.amount_returned) ? peso(r.amount_returned) : "") },
    { label: "Paid", key: "amount_paid", num: true, get: (r) => peso(r.amount_paid) },
    { label: "Balance", key: "balance", num: true, get: (r) => peso(r.balance) },
    { label: "Status", html: payPill }
  ];
  // 2.4.3: the tabs are All, Unpaid, Partial Payment and Paid. What is paid comes from the database (invoice_balances): everything paid to the customer's account pays the oldest
  // invoices first (payments are never for one invoice).
  const INV_TABS = [["", "All"], ["unpaid", "Unpaid"], ["partial", "Partial"], ["overdue", "Overdue"], ["paid", "Paid"]];
  const invPick = (all, f) => (f === "overdue" ? all.filter(isOverdue) : f ? all.filter((r) => r.pay_status === f) : all);
  V.invoices = async () => {
    E.shell("invoices", "Invoices", `
      <div class="tabs" id="ivTabs">${INV_TABS.map(([f, l], i) => `<button type="button" class="${i ? "" : "on"}" data-f="${f}">${l} <span data-n="${f}"></span></button>`).join("")}</div>
      <div id="ivRes">${busy()}</div>`);
    const here = E.stillHere();
    // 3.35: every invoice (also past the 1000 rows the server sends at once), so the tabs and the totals count them all
    const { data, error } = await E.allRows(() => sb.from("invoice_balances").select("*").order("invoice_date", { ascending: false }).order("created_at", { ascending: false }).order("id"));
    if (!here()) return; // another page was opened while the invoices loaded
    if (error) return fail(error, "Could not load invoices");
    // 3.64: a staff login without "13 See Balances & History" sees only the invoices it recorded
    const all = S.hideMoney ? (data || []).filter((r) => r.created_by === E.meId()) : data || [];
    if (S.hideMoney) $("#ivRes").insertAdjacentHTML("beforebegin", `<div class="banner info">${ic("shield")} Your invoices only</div>`);
    $$("#ivTabs [data-n]").forEach((x) => (x.textContent = `(${invPick(all, x.dataset.n).length})`));
    const run = (f) => {
      const rows = invPick(all, f);
      const sum = (k) => peso(rows.reduce((s, r) => s + num(r[k]), 0));
      $("#ivRes").innerHTML = E.grid({ cols: INV_COLS, rows, onRow: true, foot: { total_amount: sum("total_amount"), amount_returned: sum("amount_returned"), amount_paid: sum("amount_paid"), balance: sum("balance") }, empty: "No invoices here." });
      E.bindGrid($("#ivRes"), rows, (r) => (location.hash = "invoice/" + r.id));
      E.setRecords(`Invoices: ${rows.length}`);
    };
    $$("#ivTabs button").forEach((b) => (b.onclick = () => { $$("#ivTabs button").forEach((x) => x.classList.toggle("on", x === b)); run(b.dataset.f); }));
    run("");
  };

  // 3.99.682: what a customer owes now (overdue and not yet due) and the last payment, on the customer's page. Following up is
  // only in Hold Account (modules23.js, 3.99.860)
  function fuGroup(c, invs, pays) {
    const open = (invs || []).filter((r) => r.pay_status !== "paid" && num(r.balance) > 0.004).sort((a, b) => String(a.due_date || "9").localeCompare(String(b.due_date || "9")));
    const inv = open.filter(isOverdue), notYet = open.filter((r) => !isOverdue(r));
    const late = inv.reduce((s, r) => s + num(r.balance), 0), soon = notYet.reduce((s, r) => s + num(r.balance), 0);
    return { id: c.id, c, inv, notYet, late, soon, total: late + soon, head: open[0], last: (pays || [])[0], days: inv.length ? Math.max(...inv.map(daysOver)) : 0 };
  }
  E.followCard = (c, invs, pays) => {
    const g = fuGroup(c, invs, pays);
    if (!g.head) return { html: "", bind: () => {} };
    const band = g.days > 60 ? "bad" : g.days > 30 ? "warn" : g.days ? "ok" : "soon";
    // 3.99.686: clean card: the total due, the overdue split and the last payment
    const html = `<section class="fu-card fu-${band}" aria-label="Payment follow-up">
      <div class="fu-top"><div class="fu-csum"><small>TOTAL DUE</small><b>PHP ${peso(g.total)}</b></div>
        ${g.late > 0.004 ? `<span class="fu-tag">${g.soon > 0.004 ? "Partly overdue" : "Overdue"}</span>` : `<span class="fu-tag soon">Not yet due</span>`}</div>
      ${g.late > 0.004 && g.soon > 0.004 ? `<div class="fu-split"><span>Overdue <b>PHP ${peso(g.late)}</b></span><span>Not yet due <b>PHP ${peso(g.soon)}</b></span></div>` : ""}
      <div class="fu-last"><small>Last payment</small><b>${g.last ? `${esc(mdy(g.last.paid_date))} · PHP ${peso(g.last.amount)}` : "None"}</b></div></section>`;
    return { html, bind: () => {} };
  };
  // a notice keeps what it said: the message and the paper are always made from its record (who, when, amounts, invoices)
  const noticeLines = (g) => [...g.inv, ...g.notYet].map((r) => ({ id: r.id, invoice_no: r.invoice_no, invoice_date: r.invoice_date, due_date: r.due_date, balance: num(r.balance), days_late: isOverdue(r) ? daysOver(r) : 0 }));
  const noticeOf = (n) => { const all = n.invoices || [], inv = all.filter((r) => r.days_late > 0), notYet = all.filter((r) => !(r.days_late > 0)); return { inv, notYet, late: num(n.overdue), total: num(n.total), soon: notYet.reduce((t, r) => t + num(r.balance), 0) }; };
  const NOTICE_KIND = { notice: "PAYMENT NOTICE", message: "REMINDER MESSAGE", email: "REMINDER · EMAIL" };
  const atText = (at) => `${mdy(isoDay(new Date(at)))} · ${new Date(at).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}`;
  // one notice record: the ref no, the type, when, who sent it, the customer, the amounts and the invoices
  E.noticeRecordHtml = (n) => `<section class="ntc-rec"><div class="ntc-h"><span class="ntc-ic">${ic(n.kind === "email" ? "mail" : n.kind === "message" ? "copy" : "print")}</span><div><small>${esc(NOTICE_KIND[n.kind] || "NOTICE")}</small><b class="mono">${esc(n.ref_no)}</b></div></div>
    ${E.kvTable([["Date & Time", atText(n.created_at)], ["Sent By", String(n.sent_by_name || "—").toUpperCase()],
      ["Customer", "", `<a href="#customer/${esc(n.customer_id)}">${esc(String(n.customer_name || "").toUpperCase())}</a>`], ["Account No", n.account_no || ""],
      ["Total Amount Due", `PHP ${peso(n.total)}`], ["Overdue", `PHP ${peso(n.overdue)}`],
      ["Invoices", "", (n.invoices || []).map((r) => `<a class="mono" href="#invoice/${esc(r.id)}">${esc(r.invoice_no)}</a> · due ${esc(mdy(r.due_date))}${r.days_late ? ` · ${r.days_late} days late` : ""} · PHP ${peso(r.balance)}`).join("<br>") || "—"]])}</section>`;
  // 3.99.702: the customer's FULL name (FIRST MIDDLE LAST) on the PAYMENT NOTICE and its message (it left the middle name out)
  const noticeName = (c) => fullName(c).toUpperCase();
  // 3.99.462: the message to send the customer, the same as the PAYMENT NOTICE paper
  function noticeText(c, n) {
    const g = noticeOf(n), late = (r) => ` · ${r.days_late} day${r.days_late === 1 ? "" : "s"} late`;
    const line = (r) => `• ${r.invoice_no} · due ${mdy(r.due_date)}${r.days_late > 0 ? late(r) : ""} · PHP ${peso(r.balance)}`;
    return [`Good day ${noticeName(c)},`, "",
      ...(g.inv.length ? [`This is ${C.company.name}. Our records show that the invoice${g.inv.length === 1 ? "" : "s"} below ${g.inv.length === 1 ? "is" : "are"} past due:`, "", ...g.inv.map(line), ""] : [`This is ${C.company.name}. A friendly reminder of the open invoice${g.notYet.length === 1 ? "" : "s"} on your account:`, "", ...g.notYet.map(line), ""]),
      ...(g.inv.length && g.soon > 0.004 ? [`OVERDUE: PHP ${peso(g.late)}`, "", "Not yet due:", ...g.notYet.map(line), ""] : []),
      `TOTAL AMOUNT DUE: PHP ${peso(g.total)}`, `Account No: ${c.account_no || ""}${c.uid ? ` · UID ${E.uidText(c.uid)}` : ""}`, `Notice Ref No: ${n.ref_no}`, "",
      "Please pay as soon as you can. If you have already paid, please send us the payment details.", "",
      "Thank you.", C.company.name].join("\n");
  }
  // the PAYMENT NOTICE paper: the overdue invoices, the total, a short polite note. It is signed by the person who made it
  async function noticePaper(c, n) {
    const by = n.sent_by || S.profile.id, mine = by === S.profile.id, g = noticeOf(n), day = isoDay(new Date(n.created_at));
    await Promise.all([E.loadSignatures().catch(() => {}), loadSigners([by]).catch(() => {})]);
    const row = (r) => `<tr><td>${esc(r.invoice_no)}</td><td>${r.invoice_date ? esc(mdy(r.invoice_date)) : ""}</td><td>${esc(mdy(r.due_date))}</td><td class="num">${r.days_late > 0 ? r.days_late : "Not yet due"}</td><td class="num">${peso(r.balance)}</td></tr>`;
    const page = `${printHead("PAYMENT NOTICE", `<div class="soa-no rem-no"><small>DATE</small><b>${esc(mdy(day))}</b><small>NOTICE REF NO</small><b class="mono">${esc(n.ref_no)}</b></div>`)}
      <div class="rem-to"><small>TO</small><b>${esc(noticeName(c))}</b><span class="mono">ACCOUNT NO ${esc(c.account_no || "")}${c.uid ? ` · UID ${esc(E.uidText(c.uid))}` : ""}</span></div>
      <p class="rem-p">Dear Customer,</p>
      <p class="rem-p">Our records show that ${!g.inv.length ? "the invoices below are open on your account" : g.soon > 0.004 ? `PHP ${peso(g.late)} of your account is past its due date` : "the invoices below are past their due date"}. ${g.soon > 0.004 ? "Your total balance" : "The total amount due"} is <b class="rem-amt">PHP ${peso(g.total)}</b> (${esc(E.words(g.total, "PESOS"))}). Please pay as soon as you can. If you have already paid, please send us the payment details.</p>
      <table class="soa-t rem-t"><thead><tr><th>Invoice No</th><th>Invoice Date</th><th>Due Date</th><th class="num">Days Late</th><th class="num">Balance (PHP)</th></tr></thead>
        <tbody>${[...g.inv, ...g.notYet].map(row).join("")}</tbody>
        <tfoot><tr><td colspan="4">${g.soon > 0.004 ? "TOTAL BALANCE" : "TOTAL AMOUNT DUE"}</td><td class="num">${peso(g.total)}</td></tr></tfoot></table>
      <p class="rem-p">Thank you for your business.</p>
      <div class="rem-sign">${sigPicOf(by) ? `<img class="rem-sig" src="${sigPicOf(by)}" alt="Signature">` : ""}<div class="rem-st">${stampHtml({ ...stampOf(by, mine ? S.profile.full_name || "" : n.sent_by_name || "", mine ? E.personTitle?.(S.profile.role) || "" : "", mine && isAdmin()), date: mdy(day) })}</div></div>`;
    E.openPreview(`Payment Notice ${c.account_no || ""}`, [page], { customerId: c.id, date: n.created_at, file: n.ref_no });
  }
  E.notices = { group: fuGroup, lines: noticeLines, text: noticeText, paper: noticePaper, at: atText };
  V.newinvoice = async (custId) => {
    if (!E.canWrite("invoices")) { toast("Only EMON HASAN and employees with Invoice access can record invoices.", true); location.hash = "invoices"; return; }
    E.shell("newinvoice", "New Invoice", `
      <form class="window" id="niForm" novalidate>
        <div class="wtitle">Invoice Details</div>
        <div class="wbody">
          <fieldset class="opt"><legend>Customer</legend><div id="niCust"></div><div id="niCredit"></div></fieldset>
          <fieldset class="opt"><legend>Invoice</legend><div class="formgrid">
            <div class="fields wide">
              <label for="niDate">Invoice Date</label><input type="date" id="niDate" value="${isoToday()}" max="${isoToday()}">
              <span>Invoice No</span><small>Given on submit</small>
            </div>
            <div class="fields wide">
              <label for="niBox">Total Boxes</label><input type="number" id="niBox" min="0" step="1" value="0">
              <label for="niPcs">Total Pcs</label><input type="number" id="niPcs" min="0" step="1" value="0">
              <label for="niAmt">Total Amount *</label><input type="number" id="niAmt" min="0" step="0.01" required>
            </div></div>
            <div class="summary-box" style="margin-top:6px"><span id="niWords">PESOS ZERO ONLY</span></div></fieldset>
          <fieldset class="opt"><legend>Terms of Payment</legend><div class="fields wide">
            <label for="niTerms">Terms of Payment *</label><select id="niTerms" required><option value="">— Choose the terms —</option>${E.TERMS.map((t) => `<option>${t}</option>`).join("")}<option value="OTHER">OTHER (type the terms)</option></select>
            <label for="niTermsX" class="nitx" hidden>Other Terms *</label><input type="text" id="niTermsX" class="nitx" maxlength="60" placeholder="e.g. 2 POST-DATED CHECKS" hidden>
            <span>Due Date</span><b id="niDue">—</b></div>
</fieldset>
          <fieldset class="opt"><legend>Purchase Order</legend><div class="fields wide">
            <label for="niPo">Order No</label><input type="text" id="niPo" maxlength="60" placeholder="e.g. PO-202611-0001"></div></fieldset>
          <fieldset class="opt"><legend>Documents</legend><div class="fields wide">
            ${fileField("niInvF", "Upload Invoice Copy", 'accept="image/*,application/pdf"')}
            ${fileField("niDr", "Delivery Receipt", 'multiple accept="image/*,application/pdf"')}</div></fieldset>
        </div>
        <div class="wfoot"><button type="button" class="btn" id="niCancel">Cancel</button><button type="submit" class="btn primary">Submit Invoice</button></div>
      </form>`);
    let cust = null;
    const showCredit = async (c) => {
      const el = $("#niCredit"); if (!el) return;
      el.innerHTML = "";
      const { data } = await sb.from("customer_balances").select("balance_due").eq("customer_id", c.id).maybeSingle();
      if (cust?.id !== c.id || !el.isConnected) return;
      if (data && num(data.balance_due) < 0) el.innerHTML = `<div class="credit-note">${fullName(c)} has overpaid: <b>PHP ${peso(-num(data.balance_due))}</b> is ready for this invoice. It is used automatically.</div>`;
    };
    customerPicker($("#niCust"), { statuses: ["active"], onPick: (c) => { cust = c; showCredit(c); }, preset: (await getCustomer(custId)) || undefined });
    if (cust && cust.status !== "active") { toast(`${fullName(cust)}'s account is ${cust.status.toUpperCase()} — invoices are blocked.`, true); cust = null; $("#niCust .pk-chosen").innerHTML = ""; }
    $("#niAmt").oninput = () => ($("#niWords").textContent = words($("#niAmt").value));
    // the terms chosen (OTHER: the terms typed, in capitals) and the due date that follows
    const terms = () => ($("#niTerms").value === "OTHER" ? $("#niTermsX").value.trim().replace(/\s+/g, " ").toUpperCase() : $("#niTerms").value);
    const showDue = () => {
      $$(".nitx").forEach((x) => (x.hidden = $("#niTerms").value !== "OTHER"));
      const due = E.termsDue($("#niDate").value || isoToday(), terms());
      $("#niDue").textContent = due ? mdy(due) : $("#niTerms").value ? "— (see the terms)" : "—";
    };
    $("#niTerms").onchange = showDue; $("#niTermsX").oninput = showDue; $("#niDate").addEventListener("change", showDue);
    $("#niCancel").onclick = () => history.back();
    $("#niForm").onsubmit = async (e) => {
      e.preventDefault();
      if (!cust) return toast("Choose an ACTIVE customer first.", true);
      const amt = num($("#niAmt").value);
      if (!$("#niAmt").value || amt < 0) return toast("Enter the total amount.", true);
      const t = terms();
      if (!t) return toast($("#niTerms").value === "OTHER" ? "Type the terms of payment." : "Choose the terms of payment.", true);
      E.setBusy(e.target, true, "Saving");
      const row = {
        customer_id: cust.id, invoice_date: $("#niDate").value || isoToday(), purchase_date: $("#niDate").value || isoToday(),
        po_number: $("#niPo").value.trim().toUpperCase() || null,
        total_boxes: Math.max(0, Math.floor(num($("#niBox").value))),
        total_pcs: Math.max(0, Math.floor(num($("#niPcs").value))), total_amount: amt, payment_terms: t
      };
      let { data: inv, error } = await sb.from("customer_invoices").insert(row).select().single();
      // before database update 2.4 (017_play_store.sql) the server has no terms of payment: the invoice is saved without them
      let noTerms = false;
      if (error && error.code === "PGRST204" && /payment_terms/.test(error.message || "")) {
        delete row.payment_terms; noTerms = true;
        ({ data: inv, error } = await sb.from("customer_invoices").insert(row).select().single());
      }
      if (error) { E.setBusy(e.target, false); return fail(error, "Could not record the invoice"); }
      let failed = 0;
      failed += await uploadRecords("invoice", inv.id, "signed_form", filesOf("niInvF"));
      failed += await uploadRecords("invoice", inv.id, "delivery_receipt", filesOf("niDr"));
      toast(`Invoice ${inv.invoice_no} recorded for ${fullName(cust)}.${noTerms ? " The Terms of Payment were not saved. Add them with Edit." : ""}${failed ? ` ${E.many(failed, "file")} failed to upload.` : ""}`, failed > 0 || noTerms);
      location.hash = "invoice/" + inv.id;
    };
  };

  V.invoice = async (id) => {
    E.shell("invoice", "Invoice", busy());
    const here = E.stillHere();
    // 2.9: everything the page needs is asked for at once. Returns (2.8, update 020) and payment links (update 022) are
    // empty lists on a database without those updates.
    let [ib, att, rt, lk, ins, ord] = await Promise.all([
      sb.from("invoice_balances").select("*").eq("id", id).maybeSingle(),
      attachmentsOf("invoice", id),
      sb.from("credit_memos").select("*").eq("invoice_id", id).order("memo_date"),
      sb.from("payment_links").select("*, payments_received(receipt_no, paid_date, amount)").eq("invoice_id", id).order("linked_at"),
      E.insForInvoice ? E.insForInvoice(id).catch(() => null) : null, // 3.73.4: the order's insurance coverage (information)
      invOrder(id) // 3.99.141: the linked order's items
    ]);
    if (!here()) return;
    const inv = ib.data;
    if (!inv) { $("#main").innerHTML = `<div class="empty">Invoice not found. <a href="#invoices">Back to Invoices</a></div>`; return; }
    // an older invoice without the order's link: the order is found by its Order No
    if (!ord && orderNos(inv.po_number).length) { ord = await invOrder(null, inv.po_number, inv.customer_id); if (!here()) return; }
    const rets = (rt.data || []).filter((m) => m.is_return);
    // 3.14: what was taken off this invoice: approved returns and credit / discount memos of this invoice
    const deds = (rt.data || []).filter((m) => ["approved", "paid"].includes(m.status) && offBalance(m));
    const linksOn = !lk.error, links = lk.data || [], active = links.filter((l) => !l.removed_at);
    const canReturn = E.canWrite("invoices") || E.canWrite("creditmemos");
    const canLink = linksOn && (E.canWrite("payments") || E.canWrite("invoices"));
    const returned = num(inv.amount_returned), bal = num(inv.balance);
    // what the invoice still needs from linked payments (other payments pay it only through the oldest-first order)
    const need = num(inv.total_amount) - returned - active.reduce((s, l) => s + num(l.amount), 0);
    $(".band h1").textContent = `Invoice › ${inv.invoice_no}`;
    $("#main").innerHTML = `<div class="window"><div class="wtitle">${esc(inv.invoice_no)} ${payPill(inv)}<span id="invInsMini"></span></div><div class="wbody">
      <div class="rec-tiles"><div class="rec-tile"><small>Total Amount</small><b>PHP ${peso(inv.total_amount)}</b></div>
        <div class="rec-tile ok"><small>Paid</small><b>PHP ${peso(inv.amount_paid)}</b></div>
        <div class="rec-tile ${bal > 0 ? "warn" : "ok"}"><small>Balance</small><b>PHP ${peso(bal)}</b></div>
        <div class="rec-tile sm"><small>Due Date</small><b>${mdy(inv.due_date).replace(/\u00a0(\d{4})$/, " $1") || "—"}</b></div></div>
      <div class="formgrid"><div class="fields wide">
        <span>Customer</span><span><a href="#customer/${inv.customer_id}"><b>${esc(fullName(inv))}</b>${inv.account_no ? ` (${esc(inv.account_no)})` : ""}</a> ${inv.customer_status !== "active" ? pill(inv.customer_status) : ""}</span>
        <span>Invoice Date</span><span>${mdy(inv.invoice_date)}</span>
        <span>Order No</span><span>${/^(CO|OR|PO)-\d{6}-\d+$/.test(inv.po_number || "") && E.canOpen("custorder") ? `<a href="#custorder/${esc(inv.po_number)}">${esc(inv.po_number)}</a> <small class="muted">Purchase Order</small>` : esc(inv.po_number || "—")}</span>
        <span>Terms of Payment</span><span>${esc(inv.payment_terms || "—")}</span><span>Due Date</span><span>${mdy(inv.due_date) || "—"}</span>
        <span>Recorded By</span><span>${esc(inv.created_by_name || "")}</span></div>
      <div class="fields wide"><span>Total Boxes</span><b>${qtyText(inv.total_boxes)}</b><span>Total Pcs</span><b>${qtyText(inv.total_pcs)}</b>
        ${returned > 0 ? `<span>Returned</span><b>− PHP ${peso(returned)}</b>` : ""}
        <span>Payment Status</span><span>${payPill(inv)}${isOverdue(inv) ? ` <small class="muted">${E.many(daysOver(inv), "day")} overdue</small>` : ""}${bal < 0 ? ` <small class="muted">overpaid PHP ${peso(-bal)}</small>` : ""}</span></div></div>
      ${ord ? `<div class="linked-pays"><div class="lp-head"><b>Purchase Order</b></div><div class="iv-facts">${[...orderFacts(ord), ...(ord.note ? [["Note", ord.note]] : [])].map(([k, v]) => `<div><small>${esc(k)}</small><b>${esc(v)}</b></div>`).join("")}</div>${orderItems(ord, false)}</div>` : ""}
${bal < 0 ? `<small class="muted">Overpaid</small>` : ""}
      ${retList(rets, canReturn, returned)}
      <div class="linked-pays"><div class="lp-head"><b>Linked Payments</b>${canLink && need > 0.004 ? `<button type="button" class="btn small" id="ivLink">${ic("plus")} Link a Payment</button>` : ""}</div>
        ${!linksOn ? `<div class="empty small">Linking payments is not ready: server update 022 is missing.</div>`
          // 3.22: an unlinked payment leaves no trace on the invoice
          : active.length ? active.map((l) => `<div class="lp-row"><a href="#payment/${l.payment_id}"><b>${esc(l.payments_received?.receipt_no || "")}</b></a>
            <span>Paid ${mdy(l.payments_received?.paid_date)} · PHP ${peso(l.payments_received?.amount)}<small>Linked ${esc(E.dateTime(l.linked_at))}${l.linked_by_name ? ` by ${esc(l.linked_by_name)}` : ""}</small></span>
            <b>PHP ${peso(l.amount)}</b>${canLink ? `<button type="button" class="linkbtn" data-unlink="${l.id}">Unlink</button>` : `<span class="pill active">LINKED</span>`}</div>`).join("")
          : `<div class="empty small">No payment is linked to this invoice.</div>`}
        ${linksOn && active.length ? `<div class="lp-sum"><span>Linked to this invoice</span><b>PHP ${peso(active.reduce((s, l) => s + num(l.amount), 0))}</b>${need > 0.004 ? `<span>Still needed from a payment</span><b>PHP ${peso(need)}</b>` : ""}</div>` : ""}</div>
      ${ins && E.insBox ? E.insBox(ins) : ""}
      <div class="docgrid">${docCard({ key: "inv", title: `Invoice ${inv.invoice_no}`, tag: "System Generated", sub: `Made by EMON OVERRUNS ONE · PHP ${peso(inv.total_amount)} · ${mdy(inv.invoice_date)}${deds.length ? ` · CORRECTED: PHP ${peso(num(inv.total_amount) - deds.reduce((t, m) => t + num(m.request_amount), 0))}` : ""}`, ownerType: "invoice", ownerId: inv.id, att, kind: "__system", canUpload: false, print: () => gatePrint("invoice", inv.id, `Invoice ${inv.invoice_no}`, async () => { await loadSignatures(); E.openPreview(`Invoice ${inv.invoice_no}`, [invoicePage(inv, active, deds, ins, ord)], { customerId: inv.customer_id, recId: inv.id, date: inv.invoice_date }); }) })}
        ${(att.pending || []).some((a) => a.kind === "signed_form") ? copyCard({ key: "invcopy", title: `Invoice ${inv.invoice_no}`, tag: "Upload", ownerType: "invoice", ownerId: inv.id, att, kind: "signed_form", canUpload: false }) : ""}</div>
      <div><b>Other Files</b>${filesHtml(att, "No other files.")}</div>
      </div>
      <div class="wfoot rec-foot">${tools("customer_invoices", inv, `Invoice ${inv.invoice_no}`, { reload: () => V.invoice(id), afterDelete: () => (location.hash = "invoices") })}
        ${(E.canWrite("payments") || E.canWrite("invoices")) && ["active", "suspended", "closed"].includes(inv.customer_status) ? `<a class="btn" href="#newpayment/${inv.customer_id}">${ic("wallet")} Record Payment</a>` : ""}
        ${E.closeBtns("#invoices")}</div></div>`;
    if (ins && E.insMini) E.insMini($("#invInsMini"), { invoiceId: inv.id, invoiceDue: inv.due_date }); // 3.78.2: COVERED · due date · claims until
    bindFiles($("#main"));
    bindDocCards($("#main"), () => V.invoice(id));
    bindTools($("#main"));
    // 2.9: record a return with up to 20 item lines (item, description, boxes, pcs, amount) and their totals. RETURN OF
    // ITEMS waits for the warehouse (NOT RECEIVED until it is marked RECEIVED); PRICE LESS, DAMAGE and OTHERS bring no
    // goods back. The amount is taken off this invoice (the Director's at once, an employee's after approval).
    // 3.99.667: FROM THE INVOICE'S BOX LIST: the boxes of the invoice's order (serial no, items, pcs x the line's price) are
    // listed to tick; a box already in an earlier return shows RETURNED and cannot be ticked. Without boxes, the order's
    // lines are listed; without an order, the items are typed by hand. Items by hand can be added to any return.
    if ($("#ivReturn")) $("#ivReturn").onclick = async (ev) => {
      const btn = ev.currentTarget; btn.disabled = true;
      const live = rets.filter((r) => r.status !== "rejected");
      const left = num(inv.total_amount) - live.reduce((a, r) => a + num(r.request_amount), 0);
      const up = (v) => String(v || "").toUpperCase().replace(/^\s*(CODE|LOT)\s*/, "").replace(/[^A-Z0-9]/g, "");
      const back = new Set(live.flatMap((r) => retLines(r).flatMap((l) => String(l.item || "").split(/[\s,;]+/))).map(up).filter(Boolean));
      const bx = ord?.id ? await sb.from("customer_order_boxes").select("*").eq("order_id", ord.id).order("created_at").order("id").then((r) => (r.error ? [] : r.data || []), () => []) : [];
      btn.disabled = false;
      if (!here()) return;
      const oLines = ord?.lines || [], tag = (t, v) => (!v ? "" : new RegExp(`^${t}\\b`, "i").test(String(v)) ? String(v) : `${t} ${v}`);
      const lineOf = (b) => oLines.find((x) => (!up(x.lot) || up(x.lot) === up(b.batch_no)) && (!up(x.code) || up(x.code) === up(b.code)));
      const boxes = bx.filter((b) => b.serial_no), isBox = !!boxes.length;
      const src = isBox
        ? boxes.map((b) => { const pr = num(lineOf(b)?.price), pcs = num(b.pcs);
          return { item: b.serial_no, desc: b.items || lineOf(b)?.product || "", sub: [b.brand, tag("CODE", b.code), tag("LOT", b.batch_no), tag("CTN", b.ctn)].filter(Boolean).join(" · "),
            key: `${up(b.code)}|${up(b.batch_no)}|${b.items || ""}`, boxes: 1, pcs, price: pr, amount: +(pcs * pr).toFixed(2), done: back.has(up(b.serial_no)) }; })
        : oLines.filter((l) => num(l.qty) || num(l.amount)).map((l) => ({ item: [tag("CODE", l.code), tag("LOT", l.lot)].filter(Boolean).join(" · ") || l.product || "Item",
          desc: l.product || "", sub: "", boxes: num(l.boxes), pcs: num(l.qty), price: num(l.price), amount: num(l.amount), done: false }));
      // each item by hand is a small card (no sideways table on a phone): item / serial no and description, then boxes,
      // pcs and amount side by side; the kind is a tile with its icon and what it means
      const line = () => `<div class="rt-line rt2-line"><div class="rt2-lh"><b class="rt2-no">ITEM</b><button type="button" class="linkbtn del rtX" aria-label="Remove item">${ic("x")}</button></div>
        <div class="rt2-g"><label class="rt2-f w2"><span>Item / Serial No</span><input type="text" class="rtI" maxlength="60" placeholder="e.g. G2026034G"></label>
          <label class="rt2-f w2"><span>Description</span><input type="text" class="rtD" maxlength="80" placeholder="e.g. Ladies short pant"></label>
          <label class="rt2-f"><span>Boxes</span><input type="number" class="rtB" min="0" step="1" inputmode="numeric" placeholder="0"></label>
          <label class="rt2-f"><span>Pcs</span><input type="number" class="rtP" min="0" step="1" inputmode="numeric" placeholder="0"></label>
          <label class="rt2-f"><span>Amount</span><input type="number" class="rtA" min="0" step="0.01" inputmode="decimal" placeholder="0.00"></label></div></div>`;
      const row = (x, i) => `<div class="rt3-row${x.done ? " done" : ""}" data-i="${i}" data-q="${esc(`${x.item} ${x.desc} ${x.sub}`.toUpperCase())}">
        <label class="rt3-pick"><input type="checkbox" class="rt3-ck"${x.done ? " disabled" : ""}><span class="rt3-tick">${ic("check")}</span>
          <span class="rt3-body"><b>${esc(x.item)}</b>${x.desc ? `<small>${esc(x.desc)}</small>` : ""}${x.sub ? `<small>${esc(x.sub)}</small>` : ""}</span>
          <span class="rt3-qty">${x.done ? `<span class="pill">RETURNED</span>` : `<b>${qtyText(x.pcs)} pcs</b><small>${x.amount ? `PHP ${peso(x.amount)}` : "no price"}</small>`}</span></label>
        ${x.done ? "" : `<div class="rt3-edit${isBox ? "" : " c3"}">${isBox ? "" : `<label><span>Boxes</span><input type="number" class="rt3-b" min="0" step="1" inputmode="numeric" value="${x.boxes || ""}"></label>`}
          <label><span>Pcs</span><input type="number" class="rt3-p" min="0" step="1" inputmode="numeric" value="${x.pcs || ""}"></label>
          <label><span>Amount</span><input type="number" class="rt3-a" min="0" step="0.01" inputmode="decimal" value="${x.amount ? x.amount.toFixed(2) : ""}"></label></div>`}</div>`;
      const free = src.filter((x) => !x.done).length;
      const m = E.modal(`Record Return — ${inv.invoice_no}`, `<form id="rtForm" class="rt2-form" novalidate>
          <div class="rt2-lbl">Kind of Return</div>
          <div class="rt2-kinds" id="rtKind">${Object.entries(RET_KIND).map(([k, v], i) => `<label class="rt2-kind k-${k}"><input type="radio" name="rtK" value="${k}" ${i ? "" : "checked"}><span>${ic(RET_IC[k])}<b>${esc(v)}</b><small>${esc(RET_SUB[k])}</small></span></label>`).join("")}</div>
          <div class="rt2-date"><label for="rtDate">Return Date</label><input type="date" id="rtDate" value="${isoToday()}"></div>
          ${src.length ? `<div class="rt2-lbl">${isBox ? "Boxes of this invoice" : "Items of this invoice"} <small id="rtSel"></small></div>
            <div class="rt3-tools">${src.length > 5 ? `<input type="search" id="rtFind" placeholder="${isBox ? "Find serial no or item" : "Find item"}" autocomplete="off">` : ""}${free ? `<button type="button" class="btn small" id="rtAll">Select All</button>` : ""}</div>
            <div class="rt3-list" id="rtSrc">${src.map(row).join("")}</div>`
            : `<div class="rt3-none">${ic("info")}<span>This invoice has no box list. Add the items by hand.</span></div>`}
          <div class="rt2-lbl">${src.length ? "Other Items <small>by hand · optional</small>" : "Items <small>up to 20</small>"}</div>
          <div class="rt2-lines" id="rtLines">${src.length ? "" : line()}</div>
          <button type="button" class="rt2-add" id="rtAdd">${ic("plus")} ${src.length ? "Add Item by Hand" : "Add Item"}</button>
          <div class="rt2-tot"><span><small>Boxes</small><b id="rtTB">0</b></span><span><small>Pcs</small><b id="rtTP">0</b></span><span><small>Items Amount</small><b>PHP <i id="rtTA">0.00</i></b></span></div>
          <div class="rt2-money"><label for="rtAmt">Return Amount *</label><div class="rt2-peso"><span>PHP</span><input type="number" id="rtAmt" min="0.01" step="0.01" inputmode="decimal" placeholder="0.00"></div>
            <small>Up to PHP ${peso(left)} · taken off this invoice</small>
            <label for="rtNote">Note</label><input type="text" id="rtNote" maxlength="300" placeholder="Optional, e.g. refund 14,000 given"></div>
        </form><div class="rt2-hint">${ic("info")}<span id="rtHint"></span></div>`,
        `<button type="button" class="btn" id="rtCancel">Cancel</button><button type="button" class="btn primary" id="rtSave">${ic("check")} Save Return</button>`, { wide: true });
      const typed = () => $$("#rtLines .rt-line", m.el).map((tr) => ({ item: $(".rtI", tr).value.trim(), desc: $(".rtD", tr).value.trim(),
        boxes: Math.max(0, Math.round(num($(".rtB", tr).value))), pcs: Math.max(0, Math.round(num($(".rtP", tr).value))), amount: Math.max(0, num($(".rtA", tr).value)) }))
        .filter((l) => l.item || l.desc || l.pcs || l.boxes || l.amount);
      // the boxes ticked: one line each; more than fit in 20 lines: one line for each product (its serial nos together)
      const picked = () => {
        const p = $$("#rtSrc .rt3-row.on", m.el).map((r) => { const x = src[Number(r.dataset.i)];
          return { key: x.key, item: x.item, desc: x.desc, boxes: isBox ? 1 : Math.max(0, Math.round(num($(".rt3-b", r)?.value))), pcs: Math.max(0, Math.round(num($(".rt3-p", r).value))), amount: Math.max(0, num($(".rt3-a", r).value)) }; });
        if (!isBox || p.length + typed().length <= 20) return p.map(({ key, ...l }) => l);
        const g = new Map();
        p.forEach((l) => { const t = g.get(l.key) || { item: [], desc: l.desc, boxes: 0, pcs: 0, amount: 0 }; t.item.push(l.item); t.boxes += l.boxes; t.pcs += l.pcs; t.amount += l.amount; g.set(l.key, t); });
        return [...g.values()].map((t) => ({ ...t, item: t.item.join(", "), amount: +t.amount.toFixed(2) }));
      };
      const lines = () => [...picked(), ...typed()];
      const kind = () => $("input[name=rtK]:checked", m.el)?.value || "return";
      let amtTyped = false;
      const sum = () => {
        const ls = lines(), tb = ls.reduce((s2, l) => s2 + l.boxes, 0), tp = ls.reduce((s2, l) => s2 + l.pcs, 0), ta = ls.reduce((s2, l) => s2 + l.amount, 0);
        $("#rtTB", m.el).textContent = tb; $("#rtTP", m.el).textContent = tp; $("#rtTA", m.el).textContent = peso(ta);
        if (!amtTyped) $("#rtAmt", m.el).value = ta > 0 ? ta.toFixed(2) : "";
        const all = $$("#rtLines .rt-line", m.el);
        all.forEach((tr, i) => { $(".rt2-no", tr).textContent = `ITEM ${i + 1}`; });
        $("#rtAdd", m.el).disabled = all.length >= 20;
        const on = $$("#rtSrc .rt3-row.on", m.el).length;
        if ($("#rtSel", m.el)) $("#rtSel", m.el).textContent = `${on} of ${src.length} selected${src.length - free ? ` · ${src.length - free} returned before` : ""}`;
        if ($("#rtAll", m.el)) $("#rtAll", m.el).textContent = on && on === $$("#rtSrc .rt3-row:not(.done):not([hidden])", m.el).length ? "Clear" : "Select All";
        $("#rtHint", m.el).textContent = `${kind() === "return" ? "The items come back; the warehouse marks them received." : "No items come back."} The amount is taken off this invoice and the balance${isAdmin() ? "." : " after EMON HASAN approves it."}`;
      };
      $$("#rtSrc .rt3-row", m.el).forEach((r) => {
        const x = src[Number(r.dataset.i)], ck = $(".rt3-ck", r);
        if (!ck || ck.disabled) return;
        ck.onchange = () => { r.classList.toggle("on", ck.checked); sum(); };
        if ($(".rt3-p", r)) $(".rt3-p", r).oninput = () => { if (x.price > 0) $(".rt3-a", r).value = (Math.max(0, Math.round(num($(".rt3-p", r).value))) * x.price).toFixed(2); sum(); };
        $$(".rt3-a, .rt3-b", r).forEach((i) => (i.oninput = sum));
      });
      if ($("#rtFind", m.el)) $("#rtFind", m.el).oninput = () => {
        const q = $("#rtFind", m.el).value.trim().toUpperCase();
        $$("#rtSrc .rt3-row", m.el).forEach((r) => (r.hidden = !E.finds([r.dataset.q], q)));
        sum();
      };
      if ($("#rtAll", m.el)) $("#rtAll", m.el).onclick = () => {
        const vis = $$("#rtSrc .rt3-row:not(.done):not([hidden])", m.el), on = vis.length && vis.every((r) => r.classList.contains("on"));
        vis.forEach((r) => { $(".rt3-ck", r).checked = !on; r.classList.toggle("on", !on); });
        sum();
      };
      const bindLines = () => $$("#rtLines .rt-line", m.el).forEach((tr) => {
        $$("input", tr).forEach((x) => (x.oninput = sum));
        $(".rtX", tr).onclick = () => { if (src.length || $$("#rtLines .rt-line", m.el).length > 1) tr.remove(); else $$("input", tr).forEach((x) => (x.value = "")); sum(); };
      });
      $("#rtAdd", m.el).onclick = () => { if ($$("#rtLines .rt-line", m.el).length >= 20) return; $("#rtLines", m.el).insertAdjacentHTML("beforeend", line()); bindLines(); sum(); $("#rtLines .rt-line:last-child .rtI", m.el).focus(); };
      $("#rtAmt", m.el).oninput = () => (amtTyped = true);
      $$("input[name=rtK]", m.el).forEach((r) => (r.onchange = sum));
      bindLines(); sum();
      $("#rtCancel", m.el).onclick = m.close;
      $("#rtSave", m.el).onclick = async () => {
        const ls = lines(), amt = num($("#rtAmt", m.el).value);
        if (!ls.length) return toast(src.length ? "Choose the boxes returned, or add an item by hand." : "Enter the items returned.", true);
        if (typed().some((l) => !l.item && !l.desc)) return toast("Enter the item or description on every item by hand.", true);
        if (ls.length > 20) return toast("A return has up to 20 lines. Record the rest in a second return.", true);
        if (!(amt > 0)) return toast("Enter the return amount.", true);
        if (amt > left + 0.001) return toast(`The return cannot be more than PHP ${peso(left)}.`, true);
        const b = $("#rtSave", m.el); b.disabled = true;
        const items = ls.map((l) => l.item || l.desc).join(", ");
        const { error } = await sb.rpc("record_return", { p_invoice: inv.id, p_amount: amt, p_date: $("#rtDate", m.el).value || null, p_items: items.slice(0, 300),
          p_qty: ls.reduce((s2, l) => s2 + l.pcs, 0), p_note: $("#rtNote", m.el).value.trim() || null, p_lines: ls, p_kind: kind(), p_boxes: ls.reduce((s2, l) => s2 + l.boxes, 0) });
        if (error) { b.disabled = false; return fail(error, /record_return|p_lines/.test(error.message || "") ? "Server update 022 is missing" : "Could not save the return"); }
        m.close(); toast(isAdmin() ? "Return saved and taken off the invoice." : "Return saved. It waits for EMON HASAN's approval."); V.invoice(id);
      };
      setTimeout(() => ($("#rtFind", m.el) || $(".rtI", m.el))?.focus(), 50);
    };
    // 3.99.667: opened from Credit Memos › Record Return (the invoice no was typed there): the return window opens at once
    if (E._returnFor === id) { E._returnFor = null; $("#ivReturn")?.click(); }
    // 2.9: unlink one link (its amount is available again; 3.22: it leaves the list)
    $$("[data-unlink]").forEach((b) => (b.onclick = async () => {
      const l = links.find((x) => x.id === b.dataset.unlink);
      if (!l || !(await E.confirmBox(`Unlink receipt <b>${esc(l.payments_received?.receipt_no || "")}</b> (PHP ${peso(l.amount)}) from ${esc(inv.invoice_no)}? The amount becomes available to link again.`, { ok: "Unlink" }))) return;
      b.disabled = true;
      const { error } = await sb.rpc("unlink_payment", { p_link: l.id });
      if (error) { b.disabled = false; return fail(error, "Could not unlink the payment"); }
      toast("Payment unlinked. Its amount is available again."); V.invoice(id);
    }));
    // 2.9: link a payment of this customer that still has an amount available; only what the invoice needs is taken
    if ($("#ivLink")) $("#ivLink").onclick = async () => {
      const { data: av, error } = await sb.from("payment_available").select("*").eq("customer_id", inv.customer_id).gt("available", 0).order("paid_date");
      if (error) return fail(error, "Could not load the payments");
      const opts = av || [];
      const m = E.modal(`Link a Payment — ${inv.invoice_no}`, opts.length
        ? `<p class="muted" style="margin-top:0">Needs <b>PHP ${peso(need)}</b></p>
          <div class="pay-free">All payments of this customer with money left (any date): ${opts.length} · <b>PHP ${peso(opts.reduce((t, r) => t + num(r.available), 0))}</b> ready for invoices.</div>
          <div class="lp-pick">${opts.map((p) => `<div class="lp-opt" data-pay="${p.id}"><b>${esc(p.receipt_no || "")}</b><span>${mdy(p.paid_date)}</span><b>PHP ${peso(p.amount)}</b>
            <small>Available to link: <b>PHP ${peso(p.available)}</b>${num(p.linked) > 0 ? ` (PHP ${peso(p.linked)} already linked to other invoices)` : ""}</small>
            <div class="lp-amt"><label for="lpA${p.id}">Amount to link</label><input type="number" id="lpA${p.id}" min="0.01" step="0.01" inputmode="decimal" value="${Math.min(num(p.available), need).toFixed(2)}">
              <button type="button" class="btn small primary" data-go="${p.id}">${ic("check")} Link</button></div></div>`).join("")}</div>`
        : `<div class="empty">No payment to link</div>`);
      $$("[data-go]", m.el).forEach((b) => (b.onclick = async () => {
        const p = opts.find((x) => x.id === b.dataset.go), amt = num($(`#lpA${p.id}`, m.el).value);
        if (!(amt > 0)) return toast("Enter the amount to link.", true);
        if (amt > num(p.available) + 0.004) return toast(`Only PHP ${peso(p.available)} of ${p.receipt_no} is available.`, true);
        if (amt > need + 0.004) return toast(`This invoice needs only PHP ${peso(need)}.`, true);
        b.disabled = true;
        const { error: e2 } = await sb.rpc("link_payment", { p_payment: p.id, p_invoice: inv.id, p_amount: amt });
        if (e2) { b.disabled = false; return fail(e2, /link_payment|payment_links/.test(e2.message || "") ? "Server update 022 is missing" : "Could not link the payment"); }
        m.close(); toast(`PHP ${peso(amt)} of ${p.receipt_no} linked to this invoice.`); V.invoice(id);
      }));
    };
    E.setRecords(`Invoice: ${inv.invoice_no}`);
  };
  // The invoice print. links: the payments linked to it (2.9), listed with the amount each one paid.
  // 3.99.141: the purchase order an invoice was made from (its items show on the invoice page and the printed invoice)
  // The order numbers an invoice's Order No can mean: typed with or without dashes; OR- numbers were renamed PO- (SQL 133)
  const orderNos = (v) => {
    const m = String(v || "").trim().toUpperCase().match(/^(CO|OR|PO)[-\s]?(\d{6})[-\s]?(\d+)$/);
    return m ? [...new Set([m[1], m[1] === "OR" ? "PO" : m[1]])].map((k) => `${k}-${m[2]}-${m[3]}`) : [];
  };
  // custId: an order found by its number only must be the order of the invoice's own customer
  async function invOrder(invId, orderNo, custId) {
    try {
      let q = sb.from("customer_orders").select("*").neq("status", "cancelled");
      q = invId ? q.eq("invoice_id", invId) : q.in("order_no", orderNos(orderNo)).eq("customer_id", custId);
      const { data } = await q.order("created_at", { ascending: false }).limit(1);
      const o = (data || [])[0];
      if (!o || !(o.lines || []).length) return null;
      // 3.99.549: BOXES of each line: the boxes found with the line's batch no and code (the line's own count when it has one)
      if (o.lines.some((l) => !num(l.boxes))) {
        const { data: bx } = await sb.from("customer_order_boxes").select("code, batch_no, serial_no").eq("order_id", o.id).then((r) => r, () => ({ data: [] }));
        const up = (v) => String(v || "").trim().toUpperCase(), used = new Set();
        o.lines = o.lines.map((l) => {
          if (num(l.boxes)) return l;
          const n = (bx || []).filter((b, i) => !used.has(i) && b.serial_no && (!up(l.lot) || up(b.batch_no) === up(l.lot)) && (!up(l.code) || up(b.code) === up(l.code)) && used.add(i)).length;
          return n ? { ...l, boxes: n } : l;
        });
      }
      return o;
    } catch { return null; }
  }
  // What the invoice tells of its purchase order, besides the items (only what the order has)
  const orderFacts = (o) => [["Order No", o.order_no], ["Order Date", mdy(o.order_date)], ["Batch No", o.reference], ["Terms of Payment", o.payment_terms],
    ["Delivered", o.delivered_at && E.dateTime(o.delivered_at)], ["Car", [o.vehicle_type, o.plate_no].filter(Boolean).join(" · ")]].filter(([, v]) => v);
  function orderItems(o, print) {
    const cols = o.extra_columns || [], has = (k) => (o.lines || []).some((l) => l[k]);
    const code = has("code"), lot = has("lot"), boxes = num(o.total_boxes) || has("boxes");
    return `${print ? "" : `<div class="grid-wrap co-wrap">`}<table class="${print ? "ptl pg-flow" : "grid co-lines"}"><thead><tr><th>#</th><th>Product</th>${code ? "<th>Code</th>" : ""}${lot ? `<th class="nw">Lot No.</th>` : ""}${cols.map((x) => `<th class="nw">${esc(x)}</th>`).join("")}${boxes ? `<th class="num">Boxes</th>` : ""}<th class="num">Pcs</th><th class="num">Price</th><th class="num">Amount</th></tr></thead>
      <tbody>${(o.lines || []).map((l, i) => `<tr><td>${i + 1}</td><td>${esc(l.product || "")}</td>${code ? `<td class="nw">${esc(l.code || "")}</td>` : ""}${lot ? `<td class="nw">${esc(l.lot || "")}</td>` : ""}
        ${cols.map((x) => `<td${String(l.extra?.[x] || "").length < 13 ? ' class="nw"' : ""}>${esc(l.extra?.[x] || "")}</td>`).join("")}${boxes ? `<td class="num">${l.boxes ? qtyText(l.boxes) : ""}</td>` : ""}<td class="num">${qtyText(l.qty)}</td><td class="num">${peso(l.price)}</td><td class="num">${peso(l.amount)}</td></tr>`).join("")}
      <tr class="ptl-tot"><td></td><td colspan="${1 + (code ? 1 : 0) + (lot ? 1 : 0) + cols.length}"><b>TOTAL</b></td>${boxes ? `<td class="num"><b>${qtyText(o.total_boxes)}</b></td>` : ""}<td class="num"><b>${qtyText(o.total_pcs)}</b></td><td></td><td class="num"><b>${peso(o.total_amount)}</b></td></tr></tbody></table>${print ? "" : "</div>"}`;
  }

  // 3.99.143: the invoice is signed like the ID card back: the Director's signature, EMON HASAN, OPERATIONAL DIRECTOR (all black)
  function invDirector() {
    const d = (SIG.list || []).find((x) => /EMON\s+HASAN/i.test(x.full_name || "")) || (SIG.list || [])[0];
    const pic = d ? SIG.pics.get(d.signature_path) || "" : "";
    void pic; // 3.99.235: a paper the Director issues carries the Director's stamp only
    return `<div class="inv-dir"><div class="inv-dir-sig"></div><div class="line"></div>${stampHtml(stampOf(d?.id, "EMON HASAN", "", true))}</div>`;
  }
  // 3.99.768: SYSTEMS RECORD: what the sticker showed, as plain text on the invoice and the receipt (no sticker: EMON HASAN)
  function sysRecord(rows, id, code = "") { // code: a TRX ID that is known already
    const all = [...rows, ["Printed", E.dateTime(new Date().toISOString())], ["Printed By", S.profile?.full_name]].filter(([, v]) => v);
    return `<div class="sys-rec">${all.map(([k, v]) => `<span>${esc(k)}</span><span>${esc(String(v).toUpperCase())}</span>`).join("")}<span>TRX ID</span>${code ? `<span>${esc(code)}</span>` : `<span data-trx="${esc(id || "")}"></span>`}
      <span class="sr-ver">Verify</span><span>${esc((E.siteName?.() || "emonoverruns.online").toLowerCase())}</span></div>`;
  }
  // The A4 invoice: who is billed and the invoice, the purchase order with its items (when the invoice has one), then the
  // payments at the left and the amounts at the right, down to the balance
  function invoicePage(inv, links = [], deds = [], ins = null, ord = null) {
    const bal = num(inv.balance), back = num(inv.amount_returned);
    const off = deds.reduce((t, m) => t + num(m.request_amount), 0), corrected = Math.max(0, num(inv.total_amount) - off);
    const kind = (m) => (m.is_return ? "RETURN" : m.requested_action === "discount" ? "DISCOUNT" : "CREDIT MEMO");
    const same = ord && num(ord.total_boxes) === num(inv.total_boxes) && num(ord.total_pcs) === num(inv.total_pcs);
    const status = ({ paid: "PAID", partial: "PARTIAL", unpaid: "UNPAID" }[inv.pay_status] || String(inv.pay_status || "").toUpperCase()) + (isOverdue(inv) ? ` · OVERDUE ${daysOver(inv)} DAY${daysOver(inv) === 1 ? "" : "S"}` : "") + (bal < 0 ? " (OVERPAID)" : "");
    // 3.14: a return or credit memo taken off this invoice: the invoice shows what was taken off and the corrected amount
    // each line with its type and date: the invoice, every discount or return, then the new amount (EMON HASAN, December 28 2026)
    const dayOf = (m) => m.approved_at || m.memo_date, last = deds.reduce((d, m) => (!d || new Date(dayOf(m)) > new Date(d) ? dayOf(m) : d), null);
    const line = (what, type, date, amount, bold) => `<tr${bold ? ` class="iv-b"` : ""}><td>${what}</td><td>${type}</td><td>${esc(mdy(date))}</td><td class="num">${amount}</td></tr>`;
    const fix = deds.length ? box("Corrected Invoice", `<table class="ptl iv-fix"><tbody>
        ${line("INVOICE AMOUNT", "INVOICE", inv.invoice_date, peso(inv.total_amount), true)}
        ${deds.map((m) => line(esc(m.memo_no || ""), kind(m), dayOf(m), `− ${peso(m.request_amount)}`)).join("")}
        ${line("NEW INVOICE AMOUNT", "CORRECTION", last, peso(corrected), true)}</tbody></table>`) : "";
    const sum = (k, v, cls = "") => `<div class="${cls}"><span>${k}</span><b>${v}</b></div>`;
    return `${printHead("INVOICE", `<img src="${E.pdf417DataUrl("EMONINV|" + inv.invoice_no)}" alt="" class="ph-bar"><div class="mono">${esc(inv.invoice_no)}</div>`)}
      <div class="iv-doc${(ord?.lines || []).length > 14 ? " many" : ""}"><div class="iv-two">
        ${box("Billed To", `<div class="iv-who"><b>${esc(fullName(inv))}</b></div>${cellRows([["Account No", inv.account_no]], 1)}`)}
        ${box("Invoice", cellRows([["Invoice No", inv.invoice_no], ["Invoice Date", mdy(inv.invoice_date)], ["Terms of Payment", inv.payment_terms], ["Due Date", mdy(inv.due_date)]], 2))}</div>
      ${ord ? `${box("Purchase Order", cellRows(orderFacts(ord), orderFacts(ord).length === 4 ? 2 : 3) + (ord.note ? cellRows([["Note", ord.note]], 1) : ""))}${box("Order List", orderItems(ord, true))}` : ""}
      ${same ? "" : box("Quantity", cellRows([...(inv.po_number && !ord ? [["Order No", inv.po_number]] : []), ["Total Boxes", qtyText(inv.total_boxes)], ["Total Pcs", qtyText(inv.total_pcs)]], 3))}
      ${fix}
      ${ins && E.insPrintBox ? E.insPrintBox(ins) : ""}
      <div class="iv-last"><div class="iv-two iv-end">
        ${box("Payment", `${cellRows([["Payment Status", status]], 1)}${links.length ? `<table class="ptl"><thead><tr><th>Receipt No</th><th>Date Paid</th><th class="num">Amount</th></tr></thead><tbody>
          ${links.map((l) => `<tr><td>${esc(l.payments_received?.receipt_no || "")}</td><td>${mdy(l.payments_received?.paid_date)}</td><td class="num">${peso(l.amount)}</td></tr>`).join("")}</tbody></table>` : ""}
          <div class="pcell"><div class="pl">${deds.length ? "New Amount in Words" : "Amount in Words"}</div><div class="pv">${esc(words(deds.length ? corrected : inv.total_amount))}</div></div>`)}
        ${box("Amount (PHP)", `<div class="iv-sum">${sum("Total Amount", peso(inv.total_amount))}${back > 0 ? sum(!deds.length || deds.every((m) => m.is_return) ? "Returned" : deds.every((m) => kind(m) === "DISCOUNT") ? "Discount" : "Less", `− ${peso(back)}`) : ""}${sum("Paid", num(inv.amount_paid) > 0 ? `− ${peso(inv.amount_paid)}` : peso(0))}${sum("Balance", peso(bal), "bal")}</div>`)}</div>
      <div class="inv-sealsig sys-end">${sysRecord([["Invoice No", inv.invoice_no], ["Customer", fullName(inv)], ["Account No", inv.account_no]], inv.id)}<div class="sys-code"></div>${invDirector()}</div></div></div>
      <template class="pg-cont">${printHead("INVOICE", "")}</template>`;
  }

  // ======================================================================
  // 3. Payment
  // ======================================================================
  const PAY_COLS = [
    { label: "Receipt No", get: (r) => r.receipt_no }, { label: "Date Paid", get: (r) => mdy(r.paid_date) },
    // 3.99.5: every column shows on an iPad (a long name goes on 2 lines); a phone shows the main columns only
    { label: "Account No", phone: false, get: (r) => r.customers?.account_no || "" }, { label: "Customer", get: (r) => E.fullName(r.customers || {}) },
    { label: "Method", phone: false, get: (r) => METHOD[r.method] || r.method }, { label: "Reference", phone: false, get: (r) => r.reference_no || "" },
    { label: "Amount", key: "amount", num: true, get: (r) => peso(r.amount) }, { label: "Verified By", phone: false, wrap: true, get: (r) => r.created_by_name || "" }
  ];
  V.payments = async () => {
    E.shell("payments", "Payments", `
      <div id="pyRes">${busy()}</div>`);
    const here = E.stillHere();
    // 3.35: every payment (also past the 1000 rows the server sends at once), so the total counts them all
    const { data, error } = await E.allRows(() => sb.from("payments_received").select("*, customers(first_name,middle_name,last_name,account_no)").order("created_at", { ascending: false }).order("id"));
    if (!here()) return;
    if (error) return fail(error, "Could not load payments");
    // 3.64: a staff login without "13 See Balances & History" sees only the payments it recorded
    const rows = S.hideMoney ? (data || []).filter((r) => r.created_by === E.meId()) : data || [];
    if (S.hideMoney) $("#pyRes").insertAdjacentHTML("beforebegin", `<div class="banner info">${ic("shield")} Your payments only</div>`);
    $("#pyRes").innerHTML = E.grid({ cols: PAY_COLS, rows, onRow: true, foot: { amount: peso(rows.reduce((s, r) => s + num(r.amount), 0)) }, empty: "No payments yet." });
    E.bindGrid($("#pyRes"), rows, (r) => (location.hash = "payment/" + r.id));
    E.setRecords(`Payments: ${rows.length}`);
  };

  V.newpayment = async (custId) => {
    if (!(E.canWrite("payments") || E.canWrite("invoices"))) { toast("Only EMON HASAN and employees with Payment access can record payments.", true); location.hash = "payments"; return; }
    E.shell("newpayment", "New Payment", `
      <form class="window" id="npForm" novalidate>
        <div class="wtitle">Payment Details</div>
        <div class="wbody">
          <fieldset class="opt"><legend>Customer</legend><div id="npCust"></div><div class="np-due" id="npDue" hidden></div></fieldset>
          <fieldset class="opt"><legend>Payment</legend><div class="formgrid">
            <div class="fields wide">
              <label for="npAmt">Amount *</label><input type="number" id="npAmt" min="0.01" step="0.01" required>
              <label for="npMethod">Payment Method</label><select id="npMethod">${Object.entries(METHOD).map(([k, v]) => `<option value="${k}">${v}</option>`).join("")}</select>
              <label for="npDate">Date Paid</label><input type="date" id="npDate" value="${isoToday()}">
              <span>For</span><span>Customer's account · oldest invoice first</span>
            </div>
            <div class="fields wide">
              <label for="npBank" class="npb">Bank Name</label><input type="text" id="npBank" class="npb" placeholder="e.g. BDO, BPI, GCash">
              <label for="npAcct" class="npb">Deposit Account</label><input type="text" id="npAcct" class="npb" placeholder="Account the money went to">
              <label for="npRef" class="npb">Reference No</label><input type="text" id="npRef" class="npb" placeholder="Optional">
              <span>Verified By</span><b>${esc(myName())}</b>
            </div></div>
            <div class="summary-box" style="margin-top:6px"><span id="npWords">PESOS ZERO ONLY</span></div></fieldset>
          <fieldset class="opt"><legend>Documents</legend><div class="fields wide">
            ${fileField("npRcpt", "Receipt / Deposit Slip", 'multiple accept="image/*,application/pdf"')}
</div></fieldset>
          <fieldset class="opt"><legend>Notes</legend><input type="text" id="npNotes" placeholder="Optional"></fieldset>
        </div>
        <div class="wfoot"><button type="button" class="btn" id="npCancel">Cancel</button><button type="submit" class="btn primary">Submit Payment</button></div>
      </form>`);
    let cust = null;
    // 3.96: the customer's TOTAL TO PAY (shown to everyone; staff without "See Balances" see no invoice or payment history)
    const showDue = async (c) => {
      const box = $("#npDue"); if (!box) return;
      const { data, error } = await sb.rpc("account_due", { p_customer: c.id });
      if (cust !== c || !$("#npDue")) return;
      const due = error || !data ? null : Number(data.balance_due || 0);
      c._due = due; // 3.99.528: a closed account takes payments only up to what it still owes
      box.hidden = due == null;
      if (due != null) box.innerHTML = `<span>TOTAL TO PAY</span><b>PHP ${due.toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</b>${c.status === "closed" ? `<small class="np-closed">${ic("lock")} CLOSED ACCOUNT · ${due > 0.004 ? "only payments, up to this balance" : "fully paid · nothing more can be recorded"}</small>` : ""}`;
      box.classList.toggle("closed", c.status === "closed");
    };
    customerPicker($("#npCust"), { statuses: ["active", "suspended", "closed"], onPick: (c) => { cust = c; showDue(c); }, preset: (await getCustomer(custId)) || undefined });
    const methodUi = () => { const m = $("#npMethod").value; $$(".npb").forEach((x) => (x.hidden = m === "cash")); };
    // 3.51: the usual account of each way of paying is filled in by itself (it can still be changed)
    const PAY_TO = { bank_transfer: ["EAST WEST BANK", "EMON HASAN"], online_transfer: ["GCASH", "EMN H."] };
    const auto = new Set(Object.values(PAY_TO).flat());
    $("#npMethod").onchange = () => {
      const to = PAY_TO[$("#npMethod").value];
      [["#npBank", 0], ["#npAcct", 1]].forEach(([id, i]) => { const x = $(id); if (!x.value.trim() || auto.has(x.value.trim())) x.value = to ? to[i] : ""; });
      methodUi();
    };
    methodUi();
    $("#npAmt").oninput = () => ($("#npWords").textContent = words($("#npAmt").value));
    $("#npCancel").onclick = () => history.back();
    $("#npForm").onsubmit = async (e) => {
      e.preventDefault();
      if (!cust) return toast("Choose the customer first.", true);
      const amt = num($("#npAmt").value);
      if (amt <= 0) return toast("Enter the amount received.", true);
      if (cust.status === "closed" && cust._due != null) { // 3.99.528
        if (cust._due <= 0.004) return toast("This account is CLOSED and fully paid. Nothing more can be recorded.", true);
        if (amt > cust._due + 0.004) return toast(`This account is CLOSED: it takes only up to its balance due, PHP ${peso(cust._due)}.`, true);
      }
      const m = $("#npMethod").value;
      E.setBusy(e.target, true, "Saving");
      const { data: p, error } = await sb.from("payments_received").insert({
        customer_id: cust.id, amount: amt, method: m, paid_date: $("#npDate").value || isoToday(),
        bank_name: m === "cash" ? null : $("#npBank").value.trim() || null, bank_account: m === "cash" ? null : $("#npAcct").value.trim() || null,
        reference_no: m === "cash" ? null : $("#npRef").value.trim() || null, notes: $("#npNotes").value.trim() || null
      }).select().single();
      if (error) { E.setBusy(e.target, false); return fail(error, "Could not record the payment"); }
      let failed = await uploadRecords("payment", p.id, "receipt", filesOf("npRcpt"));
      if (failed) toast(`${E.many(failed, "file")} failed to upload.`, true);
      location.hash = `payment/${p.id}/done`;
    };
  };

  // 3.99.774: the uploaded receipts of a payment, for the lower half of the Acknowledgment Receipt's A4 sheet: each one whole,
  // as large as fits (a picture, or the pages of a PDF); at most 6. A tall one is turned to the left, so it lies landscape;
  // under it (on the right of the sheet, turned the same way): the name, the TRX ID and the barcode, the values only
  const isPdfFile = (f) => /pdf/.test(f.mime || "") || /\.pdf$/i.test(f.storage_path || "");
  async function receiptHalf(files, p) {
    const pics = [], W = 175, H = 138, GAP = 4, MAX = 6;
    let more = false, bad = false;
    const keep = (w, h, draw) => {
      const sheet = (cw, ch) => { const c = document.createElement("canvas"); c.width = Math.round(cw); c.height = Math.round(ch);
        const g = c.getContext("2d", { alpha: false }); g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height); return [g, c]; };
      const [g, c] = sheet(w, h);
      return Promise.resolve(draw(g, c)).then(() => {
        if (h <= w) return pics.push({ src: c.toDataURL("image/jpeg", 0.92), r: w / h });
        const [tg, tc] = sheet(h, w);
        tg.translate(0, tc.height); tg.rotate(-Math.PI / 2); tg.drawImage(c, 0, 0);
        return pics.push({ src: tc.toDataURL("image/jpeg", 0.92), r: h / w });
      });
    };
    for (const f of files) {
      try {
        const { data, error } = await sb.storage.from("records").download(f.storage_path);
        if (error) throw error;
        if (isPdfFile(f)) {
          const task = await E.openPdf(await data.arrayBuffer());
          try {
            const doc = await task.promise;
            for (let n = 1; n <= doc.numPages; n++) {
              if (pics.length >= MAX) { more = true; break; }
              const page = await doc.getPage(n), one = page.getViewport({ scale: 1 }), viewport = page.getViewport({ scale: 1800 / Math.max(one.width, one.height) });
              await keep(viewport.width, viewport.height, (canvasContext) => page.render({ canvasContext, viewport }).promise);
            }
          } finally { task.destroy(); }
        } else {
          if (pics.length >= MAX) { more = true; continue; }
          const b = await createImageBitmap(data, { imageOrientation: "from-image" }), k = Math.min(1, 1800 / Math.max(b.width, b.height));
          await keep(b.width * k, b.height * k, (g, c) => g.drawImage(b, 0, 0, c.width, c.height));
          b.close();
        }
      } catch (e) { console.error(e); bad = true; }
    }
    if (bad) toast("An uploaded receipt could not be opened, so it is not on this paper.", true);
    else if (more) toast(`Only the first ${MAX} uploaded receipts are on this paper.`);
    if (!pics.length) return "";
    // the number of columns that shows them largest
    const sized = (cols) => {
      const rows = Math.ceil(pics.length / cols), w = (W - GAP * (cols - 1)) / cols, h = (H - GAP * (rows - 1)) / rows;
      return pics.map((x) => { const pw = Math.min(w, h * x.r); return { ...x, w: pw, h: pw / x.r }; });
    };
    const area = (l) => l.reduce((t, x) => t + x.w * x.h, 0);
    let cols = 1, best = sized(1);
    for (let n = 2; n <= pics.length; n++) { const l = sized(n); if (area(l) > area(best)) { cols = n; best = l; } }
    return `<div class="rc-pics" style="grid-template-columns:repeat(${cols},auto)">${best.map((x) => `<img src="${x.src}" alt="Uploaded receipt" style="width:${x.w.toFixed(2)}mm;height:${x.h.toFixed(2)}mm">`).join("")}</div>
      <div class="rc-side"><div><b>${esc(fullName(p.customers))}</b><span data-trx="${esc(p.id)}"></span></div><img src="${E.pdf417DataUrl("EMONPAY|" + p.receipt_no)}" alt=""></div>`;
  }
  V.payment = async (id, extra) => {
    E.shell("payment", "Payment", busy());
    const here = E.stillHere();
    // 2.9: the invoices this payment is linked to (update 022), and what is still available to link
    // 3.35: the payment, its files and its links are asked for at the same time (all need only the id)
    const [{ data: p }, att, lk] = await Promise.all([
      sb.from("payments_received").select("*, customers(*)").eq("id", id).maybeSingle(),
      attachmentsOf("payment", id),
      sb.from("payment_links").select("*, customer_invoices(invoice_no)").eq("payment_id", id).is("removed_at", null).order("linked_at")]);
    if (!here()) return; // another page was opened while this one loaded
    if (!p) { $("#main").innerHTML = `<div class="empty">Payment not found. <a href="#payments">Back to Payments</a></div>`; return; }
    const receipts = att.filter((a) => ["receipt", "signed_form"].includes(a.kind) && (isImage(a) || isPdfFile(a))).reverse(); // the oldest first
    const links = lk.data || [], linked = links.reduce((s, l) => s + num(l.amount), 0);
    $(".band h1").textContent = `Payment › ${p.receipt_no}`;
    $("#main").innerHTML = `
      ${extra === "done" ? `<div class="banner ok">✔ Payment recorded. Receipt No <b>${esc(p.receipt_no)}</b>. Added to ${esc(fullName(p.customers))}'s account.</div>` : ""}
      <div class="window"><div class="wtitle">${esc(p.receipt_no)}</div><div class="wbody">
      <div class="formgrid"><div class="fields wide">
        <span>Customer</span><span><a href="#customer/${p.customer_id}"><b>${esc(fullName(p.customers))}</b> (${esc(p.customers.account_no)})</a> ${p.customers.status !== "active" ? pill(p.customers.status) : ""}</span>
        <span>Amount</span><b>PHP ${peso(p.amount)}</b><span>In Words</span><span>${esc(words(p.amount))}</span>
        <span>Date Paid</span><span>${mdy(p.paid_date)}</span></div>
      <div class="fields wide"><span>Method</span><span>${esc(METHOD[p.method])}</span><span>Bank</span><span>${esc(p.bank_name || "—")}</span>
        <span>Deposit Account</span><span>${esc(p.bank_account || "—")}</span><span>Reference No</span><span>${esc(p.reference_no || "—")}</span>
        <span>Description</span><span>PAYMENT RECEIVED</span>
        <span>Verified By</span><span>${esc(p.created_by_name || "")}</span></div></div>
      ${lk.error ? "" : `<div class="linked-pays"><div class="lp-head"><b>Linked to Invoices</b></div>
        ${links.length ? links.map((l) => `<div class="lp-row"><a href="#invoice/${l.invoice_id}"><b>${esc(l.customer_invoices?.invoice_no || "")}</b></a><span>Linked ${esc(E.dateTime(l.linked_at))}${l.linked_by_name ? ` by ${esc(l.linked_by_name)}` : ""}</span><b>PHP ${peso(l.amount)}</b><span class="pill active">LINKED</span></div>`).join("")
          : `<div class="empty small">Not linked</div>`}
        <div class="lp-sum"><span>Available to link</span><b>PHP ${peso(num(p.amount) - linked)}</b></div></div>`}
      <div class="docgrid">${docCard({ key: "ack", title: `Acknowledgment Receipt ${p.receipt_no}`, sub: `PHP ${peso(p.amount)} · ${mdy(p.paid_date)}`, ownerType: "payment", ownerId: p.id, att, kind: "__system", uploadKind: "receipt", canUpload: isStaff() && !receipts.length, print: () => gatePrint("payment", p.id, `Payment ${p.receipt_no}`, async () => E.openPreview(`Acknowledgment ${p.receipt_no}`, [ackPage(p)], { customerId: p.customer_id, recId: p.id, date: p.paid_date, size: "a5l", lower: await receiptHalf(receipts, p) })), uploadLabel: "Upload Receipt", copyName: "Receipt" })}</div>
      <div><b>Uploaded Receipts &amp; Files</b>${filesHtml(att, "No receipts uploaded.")}</div>
      </div>
      <div class="wfoot rec-foot">${tools("payments_received", p, `Receipt ${p.receipt_no}`, { reload: () => V.payment(id), afterDelete: () => (location.hash = "payments") })}${E.closeBtns("#payments")}</div></div>`;
    bindFiles($("#main"));
    bindDocCards($("#main"), () => V.payment(id));
    bindTools($("#main"));
    E.setRecords(`Receipt: ${p.receipt_no}`);
  };
  // System-generated: no signature lines.
  function ackPage(p) {
    const c = p.customers;
    return `${printHead("ACKNOWLEDGMENT RECEIPT", `<img src="${E.pdf417DataUrl("EMONPAY|" + p.receipt_no)}" alt="" class="ph-bar"><div class="mono">${esc(p.receipt_no)}</div>`)}
      ${box("Received From", cellRows([["Customer Name", fullName(c)], ["Account No", c.account_no], ["Date Paid", mdy(p.paid_date)], ["Received & Verified By", p.created_by_name]]))}
      ${box("Payment Received", `${cellRows([["Method", METHOD[p.method]], ["Reference No", p.reference_no], ["Bank", p.bank_name], ["Deposit Account", p.bank_account]])}${sumRows([["Amount", `PHP ${peso(p.amount)}`, "bal", words(p.amount)]])}`)}
      <p class="pdecl">${esc(C.company.name)} received the payment above. Receipt No ${esc(p.receipt_no)}.</p>
      <div class="sys-end two">${sysRecord([["Receipt No", p.receipt_no], ["Customer", fullName(c)], ["Account No", c.account_no]], p.id)}<div class="sys-code"></div></div>
      <div class="soa-sys">This is a system-generated receipt. No signature is required.</div>`; // 3.99.113: the note under the seal
  }

  // ======================================================================
  // 4. Credit Memo (customer complaint)
  // ======================================================================
  // 2.9: the kinds of return (RETURN OF ITEMS brings goods back to the warehouse)
  const RET_KIND = { return: "Return of Items", price_less: "Price Less", damage: "Damage", other: "Others" };
  const WAREHOUSE = { not_received: "NOT RECEIVED", received: "RECEIVED AT WAREHOUSE" };
  // 3.99.666: RETURNS, a cleaner look: each kind has its icon and a short line saying what it means
  const RET_IC = { return: "t_assignment_return", price_less: "t_money_off", damage: "alert", other: "t_edit_note" };
  const RET_SUB = { return: "Items come back", price_less: "Lower price · no items back", damage: "Damaged · no items back", other: "Other reason · no items back" };
  const retKind = (m) => (RET_KIND[m.return_kind] ? m.return_kind : "return");
  const retCount = (m) => {
    const ls = retLines(m), n = ls.length, bx = ls.reduce((t, l) => t + num(l.boxes), 0), pc = ls.reduce((t, l) => t + num(l.pcs), 0);
    return [`${n} item${n === 1 ? "" : "s"}`, bx ? `${bx} box${bx === 1 ? "" : "es"}` : "", pc ? `${pc} pcs` : ""].filter(Boolean).join(" · ");
  };
  const retPills = (r) => `${r.status === "pending" ? `<span class="pill pending">WAITING FOR APPROVAL</span>` : r.status === "rejected" ? pill("rejected") : `<span class="pill active">TAKEN OFF</span>`}${
    r.warehouse_status ? `<span class="pill ${r.warehouse_status === "received" ? "active" : "pending"}">${WAREHOUSE[r.warehouse_status] || ""}</span>` : ""}`;
  // the invoice's returns: one card each (icon, number, kind and date, items, amount, status), then what was taken off
  function retList(rets, canReturn, returned) {
    const waiting = rets.filter((r) => r.status === "pending").reduce((t, r) => t + num(r.request_amount), 0);
    const sum = `${returned > 0 ? `<span>Taken off this invoice</span><b>− PHP ${peso(returned)}</b>` : ""}${waiting > 0 ? `<span>Waiting for approval</span><b>PHP ${peso(waiting)}</b>` : ""}`;
    return `<div class="linked-pays rt2" id="ivRets"><div class="lp-head"><b>Returns${rets.length ? ` <span class="rt2-cnt">${rets.length}</span>` : ""}</b>${
      canReturn ? `<button type="button" class="btn small" id="ivReturn">${ic("t_assignment_return")} Record Return</button>` : ""}</div>
      ${rets.length ? `<div class="rt2-list">${rets.map((r) => { const k = retKind(r);
        return `<a class="rt2-card k-${k}${r.status === "rejected" ? " off" : ""}" href="#creditmemo/${r.id}"><span class="rt2-ic">${ic(RET_IC[k])}</span>
          <span class="rt2-main"><span class="rt2-top"><b>${esc(r.memo_no || "")}</b><span class="rt2-amt">− PHP ${peso(r.request_amount)}</span></span>
            <small>${esc(RET_KIND[k])} · ${mdy(r.memo_date)}</small><small>${esc(retCount(r))}</small></span><span class="rt2-st">${retPills(r)}</span></a>`; }).join("")}</div>${sum ? `<div class="lp-sum">${sum}</div>` : ""}`
        : `<div class="rt2-empty">${ic("t_assignment_return")}<span>No returns on this invoice.</span></div>`}</div>`;
  }
  // a return's own page: the kind, amount and status at the top, the details, then the items and the warehouse step
  function returnView(m) {
    const k = retKind(m), c = m.customers || {};
    const st = m.status === "pending" ? "WAITING FOR APPROVAL" : m.status === "rejected" ? "REJECTED" : m.status === "paid" ? "SETTLED" : "TAKEN OFF THE INVOICE";
    return `<div class="rt2-hero k-${k}"><span class="rt2-ic">${ic(RET_IC[k])}</span><div class="rt2-main"><small>${esc(RET_KIND[k].toUpperCase())}</small><b>− PHP ${peso(m.request_amount)}</b><span>${esc(retCount(m))}</span></div>
        <div class="rt2-st">${retPills(m)}</div></div>
      <div class="formgrid"><div class="fields wide">
        <span>Customer</span><span><a href="#customer/${m.customer_id}"><b>${esc(fullName(c))}</b>${c.account_no ? ` (${esc(c.account_no)})` : ""}</a> ${c.status && c.status !== "active" ? pill(c.status) : ""}</span>
        <span>Invoice</span><span>${m.invoice_id ? `<a href="#invoice/${m.invoice_id}"><b>${esc(m.po_number || "Invoice")}</b></a>` : esc(m.po_number || "—")}</span>
        <span>Return Date</span><span>${mdy(m.memo_date)}</span>
        <span>Kind of Return</span><span>${esc(RET_KIND[k])} <small class="muted">${esc(RET_SUB[k])}</small></span></div>
      <div class="fields wide">
        <span>Status</span><span>${st}${m.status_note ? ` · ${esc(m.status_note)}` : ""}</span>
        <span>Recorded By</span><span>${esc(m.created_by_name || "—")}${m.created_at ? ` <small class="muted">${esc(E.dateTime(m.created_at))}</small>` : ""}</span>
        <span>Approved By</span><span>${m.approved_by_name && m.status !== "pending" ? `${esc(m.approved_by_name)}${m.approved_at ? ` <small class="muted">${mdy(m.approved_at)}</small>` : ""}` : "—"}</span>
        ${m.inspection_notes ? `<span>Note</span><span>${esc(m.inspection_notes)}</span>` : ""}</div></div>
      ${returnBox(m)}`;
  }
  const MEMO_COLS = [
    { label: "Report No", get: (r) => r.memo_no }, { label: "Date", get: (r) => mdy(r.memo_date) },
    { label: "Customer", get: (r) => E.fullName(r.customers || {}) }, { label: "Article", get: (r) => r.article || "" },
    { label: "Defect", get: (r) => (r.is_return ? "Return" : DEFECT[r.defect_category] || "") }, { label: "Request", get: (r) => (r.is_return ? `Return · ${r.po_number || ""}` : ACTION[r.requested_action] || "") },
    { label: "Amount", key: "request_amount", num: true, get: (r) => peso(r.request_amount) }, { label: "Status", html: (r) => pill(r.status) }
  ];
  // 3.13: the customer's Overdue, Returns and Credit Memo histories (screen and print); text: the status in words for the print
  const memoState = (m) => (m.status === "pending" ? "WAITING FOR APPROVAL" : m.status === "rejected" ? "REJECTED" : m.status === "paid" ? "PAID" : "APPROVED");
  const MEMO_STATUS_COL = { label: "Status", html: (r) => pill(r.status === "pending" ? "pending" : r.status === "rejected" ? "rejected" : "approved", memoState(r)), text: memoState };
  const OD_HIST = [{ label: "Invoice No", get: (r) => r.invoice_no }, { label: "Invoice Date", get: (r) => mdy(r.invoice_date) }, { label: "Due Date", get: (r) => mdy(r.due_date) },
    { label: "Days Overdue", num: true, get: (r) => String(daysOver(r)) }, { label: "Amount", num: true, get: (r) => peso(r.total_amount) }, { label: "Balance", num: true, get: (r) => peso(r.balance) }];
  const RET_HIST = [{ label: "Date", get: (r) => mdy(r.memo_date) }, { label: "Return No", get: (r) => r.memo_no }, { label: "Invoice No", get: (r) => r.po_number || "" },
    { label: "Qty Box", num: true, get: (r) => String(retLines(r).reduce((t, l) => t + num(l.boxes), 0)) }, { label: "Total Amount", num: true, get: (r) => peso(r.request_amount) },
    MEMO_STATUS_COL];
  const CM_HIST = [{ label: "Date", get: (r) => mdy(r.memo_date) }, { label: "Report No", get: (r) => r.memo_no }, { label: "Request", get: (r) => ACTION[r.requested_action] || "" },
    { label: "Invoice No", get: (r) => r.po_number || "" }, { label: "Amount", num: true, get: (r) => peso(r.request_amount) },
    MEMO_STATUS_COL];
  V.creditmemos = async () => {
    E.shell("creditmemos", "Credit Memos", `${E.eoTabs("creditmemos")}
      <div class="btnrow act-tiles">${E.canWrite("creditmemos") ? `<a class="btn primary" href="#newcreditmemo">${ic("plus")} New Credit Memo</a>` : ""}${
        E.canWrite("invoices") || E.canWrite("creditmemos") ? `<button type="button" class="btn" id="cmReturn">${ic("t_assignment_return")} Record Return</button>` : ""}</div><div id="cmRes">${busy()}</div>`);
    if ($("#cmReturn")) $("#cmReturn").onclick = returnByInvoice;
    const here = E.stillHere();
    const { data, error } = await E.allRows(() => sb.from("credit_memos").select("*, customers(first_name,middle_name,last_name,account_no)").order("created_at", { ascending: false }).order("id"));
    if (!here()) return;
    if (error) return fail(error, "Could not load credit memos");
    const rows = data || [];
    $("#cmRes").innerHTML = E.grid({ cols: MEMO_COLS, rows, onRow: true, foot: { request_amount: peso(rows.reduce((s, r) => s + num(r.request_amount), 0)) }, empty: "No credit memos yet." });
    E.bindGrid($("#cmRes"), rows, (r) => (location.hash = "creditmemo/" + r.id));
    E.setRecords(`Credit memos: ${rows.length}`);
  };

  // 3.99.667: RECORD RETURN BY INVOICE NO: type the invoice no (or a part of it), pick the invoice, and its page opens with
  // the Record Return window and the invoice's box list
  function returnByInvoice() {
    const m = E.modal("Record Return", `<form id="rbForm" class="rb-form" novalidate><label for="rbNo">Invoice No</label>
        <div class="rb-find"><input type="search" id="rbNo" placeholder="e.g. CU-2026-0123" autocomplete="off" autocapitalize="characters"><button type="submit" class="btn primary">${ic("search")} Find</button></div></form>
      <div id="rbRes" class="rb-res"><p class="muted">Type the invoice no, then pick the invoice to see its boxes.</p></div>`);
    const go = (inv) => { m.close(); E._returnFor = inv.id; if (location.hash === "#invoice/" + inv.id) V.invoice(inv.id); else location.hash = "invoice/" + inv.id; };
    $("#rbForm", m.el).onsubmit = async (e) => {
      e.preventDefault();
      const q = cleanQ($("#rbNo", m.el).value).toUpperCase();
      if (!q) return toast("Type the invoice no.", true);
      $("#rbRes", m.el).innerHTML = busy();
      const { data, error } = await sb.from("invoice_balances").select("*")
        .ilike("invoice_no", `%${E.likeNo(q)}%`).order("invoice_date", { ascending: false }).limit(10);
      if (error) { $("#rbRes", m.el).innerHTML = ""; return fail(error, "Could not find the invoice"); }
      const rows = (data || []).filter((r) => E.finds([r.invoice_no], q)), exact = rows.find((r) => E.bareNo(r.invoice_no) === E.bareNo(q));
      if (exact) return go(exact);
      $("#rbRes", m.el).innerHTML = rows.length ? rows.map((r, i) => `<button type="button" class="rb-pick" data-i="${i}"><b>${esc(r.invoice_no)}</b><span>${esc(fullName(r) || r.customer_name || "")}</span>
          <small>${mdy(r.invoice_date)} · PHP ${peso(r.total_amount)}</small></button>`).join("") : `<div class="empty small">No invoice found for "${esc(q)}".</div>`;
      $$("[data-i]", $("#rbRes", m.el)).forEach((b) => (b.onclick = () => go(rows[Number(b.dataset.i)])));
    };
    setTimeout(() => $("#rbNo", m.el)?.focus(), 50);
  }

  V.newcreditmemo = async (custId) => {
    if (!E.canWrite("creditmemos")) { toast("Only EMON HASAN and employees with Credit Memo access can create credit memos.", true); location.hash = "creditmemos"; return; }
    E.shell("newcreditmemo", "New Credit Memo", `
      <form class="window" id="cmForm" novalidate>
        <div class="wtitle">Customer Complaint</div>
        <div class="wbody">
          <fieldset class="opt"><legend>Customer</legend><div id="cmCust"></div>
            <div class="fields wide" style="margin-top:6px">
              <label for="cmPay">Payment Reference</label><input type="text" id="cmPay" list="cmPays" placeholder="e.g. A-2026-0701-001 12,000 RECEIVED"><datalist id="cmPays"></datalist>
              <label for="cmPo">Purchase Order</label><input type="text" id="cmPo">
              <label for="cmDate">Report Date</label><input type="date" id="cmDate" value="${isoToday()}">
            </div></fieldset>
          <fieldset class="opt"><legend>Order Details</legend><div class="formgrid">
            <div class="fields wide">
              <label for="cmArt">Garment Description / Article</label><input type="text" id="cmArt" placeholder="e.g. LADIES SHORT PANT">
              <label for="cmBrand">Brand</label><input type="text" id="cmBrand">
              <label for="cmStyle">Style</label><input type="text" id="cmStyle">
            </div>
            <div class="fields wide">
              <label for="cmBatch">Batch Number</label><input type="text" id="cmBatch">
              <label for="cmQty">Qty</label><input type="number" id="cmQty" min="0" step="1" value="0">
              <label for="cmPDate">Purchase Date</label><input type="date" id="cmPDate">
            </div></div></fieldset>
          <fieldset class="opt"><legend>Box Serial Nos (max ${SN_MAX})</legend>
            <div class="sn-grid">${Array.from({ length: SN_MAX }, (_, i) => `<label><small>Box ${i + 1}</small><input type="text" class="cm-sn" maxlength="40" aria-label="Serial No of box ${i + 1}"></label>`).join("")}</div></fieldset>
          <fieldset class="opt"><legend>Defects &amp; Request</legend><div class="formgrid">
            <div><b>Defect Category</b>${Object.entries(DEFECT).map(([k, v], i) => `<label class="rline"><input type="radio" name="cmDef" value="${k}" ${i ? "" : "checked"}> ${v}</label>`).join("")}
              <div class="fields wide"><label for="cmDefD">Details</label><input type="text" id="cmDefD" placeholder="e.g. DOMINANT 60% GREEN"></div></div>
            <div><b>Requested Action</b>${Object.entries(ACTION).map(([k, v]) => `<label class="rline"><input type="radio" name="cmAct" value="${k}" ${k === "discount" ? "checked" : ""}> ${v}</label>`).join("")}
              <div class="fields wide"><label for="cmRate">Rate</label><input type="number" id="cmRate" min="0" step="0.01" value="0">
              <label for="cmAmt">Requested Amount</label><input type="number" id="cmAmt" min="0" step="0.01" value="0"></div>
              <small id="cmCalc"></small>
              <div id="cmSettle"><b>Settle By</b>${Object.entries(SETTLE).map(([k, v]) => `<label class="rline"><input type="radio" name="cmSet" value="${k}" ${k === "account_credit" ? "checked" : ""}> ${v}</label>`).join("")}
                <small id="cmSetNote"></small></div></div></div></fieldset>
          <fieldset class="opt"><legend>Warehouse Check</legend><div class="fields wide">
            <label for="cmAssign">Assigned By</label><input type="text" id="cmAssign" value="${esc(myName())}">
            <label for="cmNotes">Inspection Notes</label><textarea id="cmNotes" rows="3" placeholder="e.g. PROOF OF VIDEO 60% GREEN SUBMITTED"></textarea>
            <label for="cmFactory">Factory Status</label><textarea id="cmFactory" rows="2" placeholder="e.g. PENDING REVIEW FACTORY — MODINA FASHION"></textarea>
            ${fileField("cmProof", "Proof (photos / video)", 'multiple accept="image/*,video/*,application/pdf"')}</div></fieldset>
        </div>
        <div class="wfoot"><button type="button" class="btn" id="cmCancel">Cancel</button><button type="submit" class="btn primary">Submit for Approval</button></div>
      </form>`);
    let cust = null;
    const freshPays = E.loadGuard();
    const loadPays = async () => {
      const ok = freshPays(); // 3.35: only the receipts of the customer chosen last
      const dl = $("#cmPays"); dl.innerHTML = ""; if (!cust) return;
      const { data } = await sb.from("payments_received").select("receipt_no,amount").eq("customer_id", cust.id).order("paid_date", { ascending: false }).limit(20);
      if (!ok()) return;
      dl.innerHTML = (data || []).map((p) => `<option value="${esc(p.receipt_no)} ${esc(peso(p.amount))} RECEIVED">`).join("");
    };
    customerPicker($("#cmCust"), { statuses: ["active", "suspended"], onPick: (c) => { cust = c; loadPays(); }, preset: (await getCustomer(custId)) || undefined });
    const calc = () => {
      const q = num($("#cmQty").value), r = num($("#cmRate").value);
      if (r > 0) { $("#cmAmt").value = (q * r).toFixed(2); $("#cmCalc").textContent = `${q} × PHP ${peso(r)} = PHP ${peso(q * r)}`; } else $("#cmCalc").textContent = "";
    };
    $("#cmQty").oninput = calc; $("#cmRate").oninput = calc;
    // Settle By: none for a replacement; a refund is always handed back (no account credit)
    const settleUi = () => {
      const act = $("input[name=cmAct]:checked").value, acc = $("input[name=cmSet][value=account_credit]");
      $("#cmSettle").hidden = act === "replacement";
      acc.closest("label").hidden = act === "refund";
      if (act === "refund" && acc.checked) $("input[name=cmSet][value=bank_transfer]").checked = true;
      const set = $("input[name=cmSet]:checked").value;
      $("#cmSetNote").textContent = set === "account_credit" ? "Off the balance after approval" : `Given back by ${SETTLE[set].toLowerCase()} · balance same`;
    };
    $$("input[name=cmAct], input[name=cmSet]").forEach((x) => (x.onchange = settleUi)); settleUi();
    $("#cmCancel").onclick = () => history.back();
    $("#cmForm").onsubmit = async (e) => {
      e.preventDefault();
      if (!cust) return toast("Choose the customer first.", true);
      const v = (id) => $("#" + id).value.trim();
      E.setBusy(e.target, true, "Submitting");
      const { data: m, error } = await sb.from("credit_memos").insert({
        customer_id: cust.id, memo_date: v("cmDate") || isoToday(), payment_ref: v("cmPay") || null, po_number: v("cmPo") || null,
        article: v("cmArt") || null, brand: v("cmBrand") || null, style: v("cmStyle") || null, batch_no: v("cmBatch") || null, serial_no: $$(".cm-sn").map((x) => x.value.trim().replace(/,/g, " ")).filter(Boolean).join(", ") || null,
        qty: Math.max(0, Math.floor(num(v("cmQty")))), purchase_date: v("cmPDate") || null,
        defect_category: $("input[name=cmDef]:checked").value, defect_detail: v("cmDefD") || null,
        requested_action: $("input[name=cmAct]:checked").value, rate: num(v("cmRate")), request_amount: num(v("cmAmt")),
        settle_by: $("#cmSettle").hidden ? null : $("input[name=cmSet]:checked").value,
        assigned_by: v("cmAssign") || null, inspection_notes: v("cmNotes") || null, factory_status: v("cmFactory") || null
      }).select().single();
      if (error) { E.setBusy(e.target, false); return fail(error, "Could not save the credit memo"); }
      const failed = await uploadRecords("credit_memo", m.id, "proof", filesOf("cmProof"));
      toast(`Credit memo ${m.memo_no} submitted for approval.${failed ? ` ${E.many(failed, "file")} failed to upload.` : ""}`, failed > 0);
      location.hash = "creditmemo/" + m.id;
    };
  };

  V.creditmemo = async (id) => {
    E.shell("creditmemo", "Credit Memo", busy());
    const here = E.stillHere();
    const [{ data: m }, att] = await Promise.all([sb.from("credit_memos").select("*, customers(*)").eq("id", id).maybeSingle(), attachmentsOf("credit_memo", id)]);
    if (!here()) return; // another page was opened while this one loaded
    if (!m) { $("#main").innerHTML = `<div class="empty">Credit memo not found. <a href="#creditmemos">Back to Credit Memos</a></div>`; return; }
    $(".band h1").textContent = `${m.is_return ? "Return" : "Credit Memo"} › ${m.memo_no}`;
    $("#main").innerHTML = `<div class="window"><div class="wtitle">${esc(m.memo_no)} ${pill(m.status)}</div><div class="wbody">
      ${m.is_return ? returnView(m) : `<div class="formgrid"><div class="fields wide">
        <span>Customer</span><span><a href="#customer/${m.customer_id}"><b>${esc(fullName(m.customers))}</b> (${esc(m.customers.account_no)})</a> ${m.customers.status !== "active" ? pill(m.customers.status) : ""}</span>
        <span>Payment Reference</span><span>${esc(m.payment_ref || "—")}</span><span>Purchase Order</span><span>${esc(m.po_number || "—")}</span>
        <span>Article</span><span>${esc(m.article || "—")}</span><span>Brand / Style</span><span>${esc([m.brand, m.style].filter(Boolean).join(" / ") || "—")}</span>
        <span>Batch / Serial</span><span>${esc([m.batch_no, m.serial_no].filter(Boolean).join(" / ") || "—")}</span>
        <span>Qty</span><span>${m.qty}</span><span>Purchase Date</span><span>${mdy(m.purchase_date) || "—"}</span></div>
      <div class="fields wide">
        <span>Defect</span><span>${esc(DEFECT[m.defect_category])}${m.defect_detail ? " — " + esc(m.defect_detail) : ""}</span>
        <span>Request</span><span>${m.is_return ? `Return of invoice ${m.invoice_id ? `<a href="#invoice/${m.invoice_id}">${esc(m.po_number || "")}</a>` : esc(m.po_number || "")}` : esc(ACTION[m.requested_action])}${m.rate > 0 ? ` (PHP ${peso(m.rate)} / pc)` : ""}</span>
        <span>Requested Amount</span><b>PHP ${peso(m.request_amount)}</b>
        ${settleOf(m) ? `<span>Settle By</span><span><b>${esc(SETTLE[settleOf(m)].toUpperCase())}</b> · ${offBalance(m) ? "taken off the customer's balance" : "given back to the customer; the balance does not change"}</span>` : ""}
        <span>Assigned By</span><span>${esc(m.assigned_by || "—")}</span><span>Inspection Notes</span><span>${esc(m.inspection_notes || "")}</span>
        <span>Factory Status</span><span>${esc(m.factory_status || "—")}</span>
        <span>Approved By</span><span>${esc(m.approved_by_name || "—")}${m.approved_at ? ` · ${mdy(m.approved_at)}` : ""}</span>
        <span>Paid / Settled</span><span>${m.paid_at ? `${esc(m.paid_by_name || "")} ${mdy(m.paid_at)}` : "—"}</span></div></div>`}
      <div class="docgrid">${docCard({ key: "memo", title: `${m.is_return ? "Return" : "Credit Memo"} ${m.memo_no}`, tag: m.is_return ? "System Generated" : undefined, sub: `PHP ${peso(m.request_amount)} · ${mdy(m.memo_date)}`, ownerType: "credit_memo", ownerId: m.id, att, print: () => E.openPreview(`${m.is_return ? "Return" : "Credit Memo"} ${m.memo_no}`, m.is_return ? returnPage(m) : [memoPage(m)], { customerId: m.customer_id, recId: m.id, date: m.memo_date }),
        approved: memoApproved(m) ? { name: m.approved_by_name, at: m.approved_at } : null })}</div>
      <div><b>Proof</b>${filesHtml(att.filter((a) => a.kind !== "signed_form"), "No proof uploaded.")}</div>
      ${isAdmin() && ["pending", "approved"].includes(m.status) ? `<fieldset class="opt review"><legend>EMON HASAN's Decision</legend>
        <div class="fields wide"><label for="cmNote">Note</label><input type="text" id="cmNote"></div>
        <div class="btnrow">${m.status === "pending" ? `<button type="button" class="btn ok" data-a="approve">Approve</button><button type="button" class="btn danger" data-a="reject">Reject</button>` : `<button type="button" class="btn ok" data-a="paid">Mark as PAID / Settled</button>`}</div></fieldset>` : ""}
      </div><div class="wfoot rec-foot">${tools("credit_memos", m, `${m.is_return ? "Return" : "Credit Memo"} ${m.memo_no}`, { reload: () => V.creditmemo(id), afterDelete: () => (location.hash = m.is_return && m.invoice_id ? "invoice/" + m.invoice_id : "creditmemos") })}${E.closeBtns(m.is_return && m.invoice_id ? `#invoice/${m.invoice_id}` : "#creditmemos")}</div></div>`;
    bindFiles($("#main"));
    bindDocCards($("#main"), () => V.creditmemo(id));
    bindTools($("#main"));
    if ($("#rtRecv")) $("#rtRecv").onclick = async (e) => {
      if (!(await E.confirmBox(`Mark the items of <b>${esc(m.memo_no)}</b> as RECEIVED at the warehouse?`, { ok: "Received" }))) return;
      e.target.disabled = true;
      const { error } = await sb.rpc("return_received", { p_memo: m.id });
      if (error) { e.target.disabled = false; return fail(error, "Could not mark the return received"); }
      toast("Return received at the warehouse."); V.creditmemo(m.id);
    };
    $$("[data-a]").forEach((b) => (b.onclick = async () => {
      b.disabled = true;
      const r = await sb.rpc("credit_memo_action", { p_id: m.id, p_action: b.dataset.a, p_note: $("#cmNote").value.trim() || null });
      if (r.error) { b.disabled = false; return fail(r.error, "Could not update the credit memo"); }
      toast(`${m.memo_no} updated.`); V.creditmemo(m.id);
    }));
    E.setRecords(`${m.is_return ? "Return" : "Credit memo"}: ${m.memo_no}`);
  };
  // 2.9: a return's items (up to 20 lines) with totals, and the warehouse status (RETURN OF ITEMS only).
  const retLines = (m) => (Array.isArray(m.return_lines) && m.return_lines.length ? m.return_lines
    : [{ item: m.serial_no || "", desc: "", boxes: m.return_boxes || 0, pcs: m.qty || 0, amount: num(m.request_amount) }]);
  function returnBox(m) {
    const ls = retLines(m), can = (E.canWrite("invoices") || E.canWrite("creditmemos")) && m.warehouse_status === "not_received" && m.status !== "rejected";
    const tb = ls.reduce((s2, l) => s2 + num(l.boxes), 0), tp = ls.reduce((s2, l) => s2 + num(l.pcs), 0), got = m.warehouse_status === "received";
    return `<div class="linked-pays rt2"><div class="lp-head"><b>Returned Items <span class="rt2-cnt">${ls.length}</span></b></div>
      <div class="rt2-items">${ls.map((l, i) => `<div class="rt2-it"><span class="rt2-n">${i + 1}</span><span class="rt2-main"><b>${esc(l.item || l.desc || "—")}</b>${l.item && l.desc ? `<small>${esc(l.desc)}</small>` : ""}</span>
        <span class="rt2-q">${num(l.boxes) ? `${num(l.boxes)} box${num(l.boxes) === 1 ? "" : "es"} · ` : ""}${num(l.pcs)} pcs</span><b class="rt2-a">PHP ${peso(l.amount)}</b></div>`).join("")}</div>
      <div class="rt2-total"><span>TOTAL</span><span class="rt2-q">${tb ? `${tb} box${tb === 1 ? "" : "es"} · ` : ""}${tp} pcs</span><b>− PHP ${peso(m.request_amount)}</b></div>
      ${m.warehouse_status ? `<div class="rt2-wh${got ? " done" : ""}"><span class="on">${ic("check")} Recorded</span><i></i><span${got ? ` class="on"` : ""}>${ic("warehouse")} Received at Warehouse</span></div>
        ${got ? `<small class="muted">Received ${esc(E.dateTime(m.warehouse_at))}${m.warehouse_by_name ? ` by ${esc(m.warehouse_by_name)}` : ""}.</small>` : ""}`
        : `<div class="rt2-nogoods">${ic("info")}<span>No goods come back for this kind of return.</span></div>`}
      ${can ? `<div class="btnrow"><button type="button" class="btn ok" id="rtRecv">${ic("check")} Mark Received at Warehouse</button></div>` : ""}</div>`;
  }
  // The return's own printed form (system generated, in the company form style).
  function returnPage(m) {
    const c = m.customers, ls = retLines(m), sign = memoApproved(m) ? approvedBy(m.approved_by, m.approved_by_name, m.approved_at) : null;
    const wh = m.warehouse_status ? WAREHOUSE[m.warehouse_status] || String(m.warehouse_status).toUpperCase() : "NO GOODS RETURNED";
    const sum = (k) => ls.reduce((s2, l) => s2 + num(l[k]), 0);
    return E.pagedDoc({
      head: printHead("RETURN", `<img src="${E.pdf417DataUrl("EMONCM|" + m.memo_no)}" alt="" class="ph-bar"><div class="mono">${esc(m.memo_no)}</div>`),
      contHead: printHead("RETURN", ""),
      top: `${box("Customer", cellRows([["Customer Name", fullName(c)], ["Account No", c.account_no], ["Invoice No", m.po_number], ["Return Date", mdy(m.memo_date)]]))}
        ${box("Return", cellRows([["Kind of Return", RET_KIND[m.return_kind] || "Return of Items"], ["Status", { pending: "WAITING FOR APPROVAL", approved: "APPROVED · TAKEN OFF THE INVOICE", paid: "APPROVED · SETTLED", rejected: "NOT APPROVED" }[m.status] || m.status],
          ["Warehouse", wh + (m.warehouse_status === "received" && m.warehouse_at ? ` · ${mdy(m.warehouse_at)}` : "")], ["Recorded By", m.created_by_name]]))}`,
      boxTitle: "Returned Items", thead: `<tr><th>#</th><th>Item / Serial No</th><th>Description</th><th class="num">Boxes</th><th class="num">Pcs</th><th class="num">Amount</th></tr>`,
      rows: ls, rowHtml: (l, i) => `<tr><td>${i + 1}</td><td>${esc(l.item || "")}</td><td>${esc(l.desc || "")}</td><td class="num">${num(l.boxes)}</td><td class="num">${num(l.pcs)}</td><td class="num">${peso(l.amount)}</td></tr>`,
      totalRow: `<tr class="ptl-tot"><td colspan="3">TOTAL RETURNS</td><td class="num">${sum("boxes")} ${Number(sum("boxes")) === 1 ? "BOX" : "BOXES"}</td><td class="num">${sum("pcs")} PCS</td><td class="num">${peso(m.request_amount)}</td></tr>`,
      bottom: `${box("Amount", `${cellRows([["Note", m.inspection_notes]])}${sumRows([["Return Amount", `PHP ${peso(m.request_amount)}`, "bal", words(m.request_amount)]])}`)}
        <p class="pdecl">${memoApproved(m) ? "The" : "Once approved, the"} amount is taken off invoice ${esc(m.po_number || "")} and the customer's balance.</p>
        ${sigs("Received by (Warehouse) &nbsp; / &nbsp; Date", sign ? "Approved by" : "Approved by (Signature) &nbsp; / &nbsp; Date", sign)}`,
      caps: { single: 12, first: 14, next: 26, last: 12 }
    });
  }
  // A credit memo the Director approved is printed with the Director's signature on "Approval Signature".
  const memoApproved = (m) => ["approved", "paid"].includes(m.status) && !!(m.approved_by || m.approved_by_name);
  // 3.18: the serial numbers of the issue boxes (up to SN_MAX) are kept in serial_no, separated by commas
  const SN_MAX = 20;
  const serialsOf = (m) => String(m.serial_no || "").split(/\s*,\s*/).filter(Boolean);
  function memoPage(m) {
    const c = m.customers;
    const sign = memoApproved(m) ? approvedBy(m.approved_by, m.approved_by_name, m.approved_at) : null;
    const sns = serialsOf(m), set = settleOf(m);
    const defect = DEFECT[m.defect_category] || m.defect_category, ask = ACTION[m.requested_action] || m.requested_action;
    // the warehouse check: what was written; a memo still waiting keeps the empty places to write by hand
    const check = [["Assigned By", m.assigned_by], ["Status", m.factory_status], ["Inspection Notes", m.inspection_notes, "w"]];
    const empty = m.status === "pending" && !m.factory_status && !m.inspection_notes;
    return `${printHead("CREDIT MEMO", `<img src="${E.pdf417DataUrl("EMONCM|" + m.memo_no)}" alt="" class="ph-bar"><div class="mono">${esc(m.memo_no)}</div>`)}
      <div class="iv-doc">
      ${box("Customer", cellRows([["Customer Name", fullName(c), "w"], ["Account No", c.account_no], ["Invoice / Order No", m.po_number], ["Payment Reference", m.payment_ref], ["Purchase Date", mdy(m.purchase_date)], ["Memo Date", mdy(m.memo_date)], ["Memo No", m.memo_no]], 3))}
      ${box("Goods", cellRows([["Article", m.article], ["Brand", m.brand], ["Style", m.style], ["Batch No", m.batch_no], ["Pcs", m.qty], ["Boxes", sns.length || ""], [sns.length > 1 ? "Serial Nos" : "Serial No", sns.join(" · "), "w"]], 3))}
      ${box("Complaint", cellRows([["Defect", [defect, m.defect_detail].filter(Boolean).join(": ")], ["Customer Request", `${ask}${m.requested_action === "discount" && m.rate > 0 ? ` · PHP ${peso(m.rate)} per pc` : ""}`], ["Settle By", set && SETTLE[set]]], 3))}
      ${box("Credit", sumRows([["Credit Amount", `PHP ${peso(m.request_amount)}`, "bal", `${m.rate > 0 ? `${qtyText(m.qty)} pcs × ${peso(m.rate)} · ` : ""}${words(m.request_amount)}`]]))}
      ${box("Warehouse Check", cellRows(empty ? check.map(([k, v, cls]) => [k, v || "\u00a0", cls]) : check))}
      ${set ? `<p class="pdecl">${offBalance(m) ? "The credit amount is taken off the customer's balance." : `The credit amount is given back by ${esc(SETTLE[set].toLowerCase())}. The balance does not change.`}</p>` : ""}
      ${sigs("Customer Signature", "Approved By", sign)}</div>`;
  }

  // ======================================================================
  // Global search (top bar)
  // ======================================================================
  // 3.99.35: the box database (the Google Sheet) in the top search: a box SERIAL NO shows only that box; a BATCH NO shows
  // every box of that batch. 3.99.39: a summary on top (sold boxes, total amount sold, shipping, released, arrival and
  // sold dates, company) and a clean table; the print shows only the invoice no and the date sold of each sold box
  // 3.99.742: the OPEN BOXES (SQL 313) of these serial nos: a box shared by two or more orders, with the pcs that are left
  // 3.99.871: sharedBoxes can be asked before the boxes of a page are known, so the page waits one time less
  E.sharedBoxes = () => E.allRows(() => sb.from("box_shares").select("serial_no").order("serial_no")).then((r) => { E.openBoxOn = !r.error; return new Set((r.data || []).map((x) => x.serial_no)); }, () => { E.openBoxOn = false; return new Set(); });
  E.openBoxes = async (serials, shared = E.sharedBoxes()) => {
    const sh = await shared;
    const want = [...new Set(serials)].filter((x) => sh.has(x)), out = new Map();
    for (let i = 0; i < want.length; i += 150) {
      const { data } = await sb.from("box_book").select("serial_no, qty, state, is_open, pcs_out, pcs_left").eq("shared", true).in("serial_no", want.slice(i, i + 150)).then((r) => r, () => ({ data: [] }));
      (data || []).forEach((x) => out.set(x.serial_no, x));
    }
    return out;
  };
  E.openBoxPill = (left) => `<span class="pill bx-open">${ic("box")} OPEN BOX${left == null ? "" : ` · ${qtyText(left)} PCS LEFT`}</span>`;
  async function findBoxes(t, here) {
    let key = t.toUpperCase().replace(/\s+/g, " ").slice(0, 60);
    const batchOf = (k) => E.allRows(() => sb.from("box_stock").select("*").eq("batch", k).order("serial_no")).then((r) => r.data || [], () => []);
    const typed = key, batchP = batchOf(key); // 3.99.720: asked together with the serial no
    const one = await sb.from("box_stock").select("*").eq("serial_no", key).limit(1).then((r) => r, () => ({ error: true }));
    if (one.error) return false; // no box database (or no access): the normal search
    let boxes = one.data || [], kind = "serial";
    // 3.99.60: a serial no inside a longer text (a box sticker's whole code, or words typed with it)
    if (!boxes.length && /[\s|;,]/.test(key)) {
      const toks = [...new Set(key.split(/[\s|;,]+/).filter((x) => x.length >= 5 && /\d/.test(x)))].slice(0, 10);
      if (toks.length) boxes = (await sb.from("box_stock").select("*").in("serial_no", toks).limit(1).then((r) => r.data || [], () => []));
      if (boxes.length) key = boxes[0].serial_no;
    }
    // 3.99.116: the serial no typed without its letter(s): 2026001 finds A2026001 (and B2026001… when there are more)
    if (!boxes.length && /^\d{4,}$/.test(key)) {
      boxes = (await sb.from("box_stock").select("*").ilike("serial_no", `%${key}`).order("serial_no").limit(200).then((r) => r.data || [], () => []))
        .filter((b) => String(b.serial_no).toUpperCase().replace(/^[A-Z]+-?/, "") === key);
      if (boxes.length === 1) key = boxes[0].serial_no; else if (boxes.length) kind = "match";
    }
    if (!boxes.length) { boxes = await (key === typed ? batchP : batchOf(key)); kind = "batch"; }
    // 3.99.175: typed without (or with another) dash or space: QQ13 finds QQ-13, QQ 13 and QQ13; A-2026001 finds A2026001
    const m2 = /^([A-Z]+)[\s-]*(\d[\d\s-]*)$/.exec(key);
    if (!boxes.length && m2) {
      const L = m2[1], D = m2[2].replace(/[\s-]/g, ""), forms = [...new Set([L + D, `${L}-${D}`, `${L} ${D}`])];
      const byBatch = (await E.allRows(() => sb.from("box_stock").select("*").in("batch", forms).order("serial_no"))).data || [];
      if (byBatch.length) { boxes = byBatch; key = byBatch[0].batch; kind = "batch"; }
      else { const bySer = (await sb.from("box_stock").select("*").in("serial_no", forms).limit(1).then((r) => r.data || [], () => [])); if (bySer.length) { boxes = bySer; key = bySer[0].serial_no; kind = "serial"; } }
    }
    if (!boxes.length || !here()) return false;
    // where each box is: on an order, sold (invoiced) or in stock
    const parts = [];
    for (let i = 0; i < boxes.length; i += 150) parts.push(boxes.slice(i, i + 150).map((b) => b.serial_no));
    const BX = E.boxStatus;
    // 3.99.52: the cost of one box (Billing › Box Sheet; PHP 3,200 when not set)
    const [arr, costRow] = await Promise.all([BX ? BX.hasArrival() : false, sb.from("ai_settings").select("value").eq("key", "box_cost").maybeSingle().then((r) => r.data, () => null)]);
    const boxCost = num(costRow?.value?.amount) || 3200;
    const got = await Promise.all(parts.map((ch) => Promise.all([
      sb.from("customer_order_boxes").select("serial_no, customer_orders(id, order_no, status)").in("serial_no", ch).then((r) => r.data || [], () => []),
      sb.from("box_sales").select("serial_no, invoice_id, invoice_no, price, total, sold_at").in("serial_no", ch).then((r) => r.data || [], () => [])])));
    const open = await E.openBoxes(boxes.map((b) => b.serial_no));
    if (!here()) return false;
    const onOrder = new Map(), sold = new Map();
    for (const [on, sd] of got) {
      for (const x of on) if (x.customer_orders && x.customer_orders.status !== "cancelled") onOrder.set(x.serial_no, x.customer_orders);
      for (const x of sd) { const had = sold.get(x.serial_no); sold.set(x.serial_no, had ? { ...x, total: num(had.total) + num(x.total) } : x); }
    }
    const rows = boxes.map((b) => {
      const o = onOrder.get(b.serial_no), sl = sold.get(b.serial_no);
      const op = open.get(b.serial_no), st = op ? op.state : BX ? BX.key(b, o, sl, arr) : sl || o?.status === "completed" ? "sold" : o ? "order" : "stock";
      const price = num(sl?.price) || num(b.price);
      return { ...b, st, open: op?.is_open ? op : null, order: o, sale: sl, price, amount: op ? num(sl?.total) : st === "sold" ? num(sl?.total) || price * num(b.qty) : 0,
        invoice: sl?.invoice_no || b.sheet_invoice || "", soldOn: sl?.sold_at ? E.dayOf(sl.sold_at) : b.sold_date || "" };
    });
    const LBL = { prepared: "PREPARED", sold: "SOLD", order: "ON ORDER", shipped: "SHIPPED", stock: "WAREHOUSE" };
    const stPill = (k) => (BX ? BX.pill(k) : pill(k, LBL[k]));
    const sum = (list, f) => list.reduce((s, r) => s + num(f(r)), 0);
    const of = (k) => rows.filter((r) => r.st === k);
    const pcs = sum(rows, (r) => r.qty), soldRows = of("sold"), soldAmt = sum(soldRows, (r) => r.amount);
    const totalCost = boxCost * rows.length, costLbl = "Total Cost"; // 3.99.52: cost per box × boxes
    // 3.99.42: the average price per pc of the boxes that have a price (each box counted by its pcs)
    const priced = rows.filter((r) => r.price > 0), pricedPcs = sum(priced, (r) => r.qty);
    const avgPrice = pricedPcs ? sum(priced, (r) => r.price * num(r.qty)) / pricedPcs : 0;
    const MON = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
    const day = (d) => { const [y, m, dd] = String(d || "").split("-"); return y && m ? `${MON[+m - 1]} ${dd} ${y}` : ""; };
    // the first date of the boxes
    const span = (f) => { const ds = rows.map(f).filter(Boolean).sort(); return ds.length ? day(ds[0]) : ""; }; // 3.99.44: one date (the first), no range
    const words = (f) => { const v = [...new Set(rows.map(f).filter(Boolean))]; return v.length > 3 ? `${v.slice(0, 3).join(", ")} +${v.length - 3}` : v.join(", "); };
    const ex = [...new Set(rows.flatMap((r) => Object.keys(r.extra || {})))];
    const coName = (r) => [r.extra?.COMPANY, r.extra?.SUPPLIER].find((v) => /[A-Z]/i.test(v || "")) || ""; // 3.99.74: a number is never a company
    const company = words(coName);
    const exTable = ex.filter((k) => !["COMPANY", "SUPPLIER"].includes(k)); // company is in the summary
    const title = kind === "serial" ? key : kind === "match" ? `Boxes ${key}` : `Batch ${key}`; // 3.99.102: the PDF of a box is named by its serial no
    // the details of the search (screen and print): only those the sheet has
    // 3.99.565: the count of the styles (not "1, 2, 3 +15") and of the sold boxes (in place of "CTN No 1, 2, 3 +55")
    const nStyle = new Set(rows.map((r) => (r.style && r.style !== "-" ? String(r.style).trim() : "")).filter(Boolean)).size;
    const facts = [[kind === "batch" ? "Batch No" : "Serial No", key, "hl"], ["Product", words((r) => r.product)], ["Brand", words((r) => (r.brand && r.brand !== "-" ? r.brand : ""))], ["Total Style", nStyle ? qtyText(nStyle) : ""], ["Total Sold Box", qtyText(soldRows.length)], ["Company", company],
      ["Shipping Date", span((r) => r.ship_date)], ["Released Date", span((r) => r.release_date)], ["Arrival Date", span((r) => r.arrival_date)], ["Date Sold", span((r) => (r.st === "sold" ? r.soldOn : ""))]]
      .filter(([, v], i) => i === 0 || v);
    const counts = [["Boxes", qtyText(rows.length)], ["Pcs", qtyText(pcs)], ["Sold Boxes", qtyText(soldRows.length), "ok"],
      ["Warehouse", qtyText(of("stock").length), "bad"], ...(avgPrice ? [["Avg Price", peso(avgPrice)]] : []), ["Total Cost", `PHP ${peso(totalCost)}`, "cost"], ["On Order", qtyText(of("order").length)], ...(arr ? [["Shipped", qtyText(of("shipped").length)]] : []), ...(of("prepared").length ? [["Prepared", qtyText(of("prepared").length)]] : [])];
    const cols = [{ label: "#", num: true, get: (r) => String(rows.indexOf(r) + 1) }, { label: "Serial No", key: "serial", html: (r) => `<b class="mono nw">${esc(r.serial_no)}</b>` },
      { label: "Product", wrap: true, get: (r) => [r.product, r.brand && r.brand !== "-" ? r.brand : ""].filter(Boolean).join(" · ") }, { label: "CTN No", get: (r) => r.ctn || "" }, { label: "Style No", get: (r) => (r.style && r.style !== "-" ? r.style : "") }, // 3.99.506
      { label: "Pcs", key: "pcs", num: true, get: (r) => qtyText(r.qty) }, { label: "Price", key: "price", num: true, get: (r) => (r.price ? peso(r.price) : "") },
      { label: "Amount", key: "amount", num: true, get: (r) => (r.amount ? peso(r.amount) : "") },
      { label: "Status", html: (r) => (r.open ? E.openBoxPill(r.open.pcs_left) : stPill(r.st)) },
      { label: "Invoice No", html: (r) => (r.sale?.invoice_id ? `<a class="nw" href="#invoice/${esc(r.sale.invoice_id)}">${esc(r.invoice)}</a>` : r.order && r.st !== "sold" ? `<a class="nw" href="#custorder/${esc(r.order.id)}">${esc(r.order.order_no)}</a>` : `<span class="nw">${esc(r.invoice)}</span>`) },
      { label: "Date Sold", get: (r) => (r.st === "sold" ? day(r.soldOn) : "") }, { label: "Arrival", phone: false, get: (r) => day(r.arrival_date) },
      ...exTable.map((k) => ({ label: k, phone: false, get: (r) => r.extra?.[k] || "" }))];
    // 3.99.43: ONE box (a serial no): its own clean card, no counts and no table (screen and print)
    if (kind === "serial") {
      const r = rows[0];
      // 3.99.56: ONE box: a PDF417 of its serial no, its TRACKING (shipped, released, arrived, on order, sold, returned),
      // its details and a SUGGESTED price (the average price, by pcs, of the boxes of the same product + brand in the sheet)
      const ser = String(r.serial_no || "").replace(/[%_,()*\\]/g, "");
      const pr = String(r.product || ""), br = r.brand && r.brand !== "-" ? String(r.brand) : "";
      const [rets, same] = await Promise.all([
        sb.from("credit_memos").select("id, memo_no, memo_date, status, is_return, qty, serial_no").ilike("serial_no", `%${ser}%`).order("memo_date", { ascending: false }).limit(20)
          .then((x) => (x.data || []).filter((m) => String(m.serial_no || "").toUpperCase().split(/[^A-Z0-9-]+/).includes(String(r.serial_no || "").toUpperCase())), () => []), // the exact serial no only
        pr ? sb.from("box_stock").select("serial_no, brand, qty, price").eq("product", pr).gt("price", 0).limit(1000).then((x) => x.data || [], () => []) : []]);
      if (!here()) return true;
      const avgOf = (l) => { const q = l.reduce((a, x) => a + (num(x.qty) || 1), 0); return q ? l.reduce((a, x) => a + num(x.price) * (num(x.qty) || 1), 0) / q : 0; };
      const others = same.filter((x) => x.serial_no !== r.serial_no), sameBrand = others.filter((x) => String(x.brand || "") === br);
      const sugFrom = sameBrand.length ? sameBrand : others, suggest = Math.round(avgOf(sugFrom) * 100) / 100;
      const ret = rets.find((m) => m.is_return);
      const sold1 = r.st === "sold";
      // the tracking: every step up to the last one with data is done (a step with no date shows —)
      const steps = [["Shipped", [day(r.ship_date)]], ["Released", [day(r.release_date)]], ["Arrived", [day(r.arrival_date)]],
        ["On Order", [r.order ? r.order.order_no : ""]], ["Sold", sold1 ? [day(r.soldOn), r.invoice].filter(Boolean).concat(r.soldOn || r.invoice ? [] : ["✔"]) : []],
        ...(ret ? [["Returned", [day(ret.memo_date), ret.memo_no]]] : [])].map(([k, v]) => [k, v.filter(Boolean)]);
      let lastDone = -1; steps.forEach(([, v], i) => { if (v.length) lastDone = i; });
      if (lastDone < 0 && r.st === "stock") lastDone = 2; // in stock: it has arrived
      const track = `<div class="bxtrack">${steps.map(([k, v], i) => `<div class="bt${i <= lastDone ? " done" : ""}${i === lastDone ? " now bt-" + k.split(" ")[0].toLowerCase() : ""}"><i></i><b>${esc(k.toUpperCase())}</b><small>${v.length ? v.map((x) => `<span class="${/^[A-Z]{3} \d{2} \d{4}$/.test(x) ? "dt" : "nw"}">${esc(x)}</span>`).join("<br>") : i <= lastDone ? "—" : ""}</small></div>`).join("")}</div>`;
      const det = [["Product", pr], ["Brand", br], ["Batch No", r.batch], ["CTN No", r.ctn], ["Style No", r.style && r.style !== "-" ? r.style : ""], ["Pcs", qtyText(r.qty)], ["Pcs Left", r.open ? qtyText(r.open.pcs_left) : ""],
        ["Company", coName(r)], ["Cost per Box", peso(boxCost)],
        // 3.99.118: a sold box: what is left after the cost of the box; a box not sold: when it arrived
        ["Net Sales", sold1 && r.amount ? peso(r.amount - boxCost) : ""], ["Arrived Date", sold1 ? "" : day(r.arrival_date) || "—"],
        ["Price", r.price ? peso(r.price) : ""], ["Amount", r.amount ? peso(r.amount) : ""],
        ["Suggested Price", !r.price && suggest ? peso(suggest) : ""], ["Invoice No", sold1 ? r.invoice : ""], ["Order No", r.order?.order_no || ""], ["Return", ret ? `${ret.memo_no || ""} · ${String(ret.status || "").toUpperCase()}` : ""],
        ].filter(([, v]) => v); // 3.99.72: no other sheet columns
      const link = (k, v) => (k === "Invoice No" && r.sale?.invoice_id ? `<a class="nw" href="#invoice/${esc(r.sale.invoice_id)}">${esc(v)}</a>` : k === "Order No" && r.order ? `<a class="nw" href="#custorder/${esc(r.order.id)}">${esc(v)}</a>`
        : k === "Return" && ret ? `<a class="nw" href="#creditmemo/${esc(ret.id)}">${esc(v)}</a>` : esc(v));
      const big = r.amount > 0 ? ["Amount Sold", `PHP ${peso(r.amount)}`] : ["Pcs", qtyText(r.qty)]; // 3.99.62: the suggested price is no amount
      E.shell("find", `Search: ${t}`, "");
      $("#main").innerHTML = `<div class="bxr bx1">
        <div class="bxr-head bx1-${r.st}"><div>${ic("box")} <span>Box</span> <b class="mono nw">${esc(r.serial_no)}</b> ${r.open ? E.openBoxPill(r.open.pcs_left) : stPill(r.st)}</div>
          <div class="bxr-amt${big[0] === "Suggested Price" ? " sug" : ""}"><small>${big[0]}</small><b>${big[1]}</b></div></div>
        <div class="bx1-card"><small>Tracking</small>${track}</div>
        <div class="bxr-facts">${det.map(([k, v, n]) => `<div><small>${esc(k)}</small><b>${link(k, v)}</b>${n ? `<em>${esc(n)}</em>` : ""}</div>`).join("")}</div>
        <div class="btnrow">${E.paperBtns("fbPrint")}
          <a class="btn" href="#find/${encodeURIComponent(t)}" id="fbAll">${ic("search")} Search All Records</a></div></div>`;
      $("#fbAll").onclick = (e) => { e.preventDefault(); findAll = t; V.find(t); };
      // 3.99.59: the print like the screen: cards, with security marks against copies (fine wave lines in the background,
      // microtext lines with the serial no, the PDF417)
      $("#fbPrint").onclick = async () => {
        const trx = await sb.rpc("box_trx", { p_serial: r.serial_no }).then((x) => x.data || "", () => ""); // 3.99.814: SQL 332
        const money = r.price ? [["Price", peso(r.price)], [sold1 ? "Amount Sold" : "Amount", peso(r.amount || r.price * num(r.qty))]]
          : []; // 3.99.62: the suggested price is only a card (a guide, no amount counted)
        const cards = det.filter(([k]) => !["Pcs", "Price", "Amount", "Batch No", "Suggested Price"].includes(k)); // 3.99.103
        const micro = `EMON OVERRUNS · ${r.serial_no} · `.repeat(24); // 3.99.70: no BX- number, no ORIGINAL
        E.openPreview(title, [`${printHead("SEARCH RESULT", `<img src="${E.pdf417DataUrl("EMONBOX|" + r.serial_no)}" alt="" class="ph-bar"><div class="mono">${esc(r.serial_no)}</div>`)}
          <div class="bxsec">
          <div class="bxsec-micro">${esc(micro)}</div>
          <div class="bx1-band bxp1-${r.st}"><div><small>Serial No</small><b>${esc(r.serial_no)}</b></div><div><small>Status</small><b>${r.open ? "OPEN BOX" : LBL[r.st]}</b></div><div><small>Batch No</small><b>${esc(r.batch || "—")}</b></div><div><small>Pcs</small><b>${qtyText(r.qty)}</b></div></div>
          ${money.length ? `<div class="bxp-sum money"><div><small>${esc(money[0][0])}</small><b>${money[0][1]}</b></div><div class="amt${sold1 ? "" : " sug"}"><small>${esc(money[1][0])}</small><b>${money[1][1]}</b></div></div>` : ""}
          ${E.box("Tracking", track)}
          <div class="bxcards"><div class="bxtrx">${sysRecord([["Serial No", r.serial_no]], "", trx)}</div>
            ${cards.map(([k, v, n]) => `<div><small>${esc(k)}</small><b>${esc(v)}</b>${n ? `<em>${esc(n)}</em>` : ""}</div>`).join("")}</div>
          <div class="bxsec-micro">${esc(micro)}</div></div>`], { bare: true }); // 3.99.72: no Date Printed box, no page number
      };
      E.setRecords("Boxes: 1");
      return true;
    }
    E.shell("find", `Search: ${t}`, "");
    $("#main").innerHTML = `<div class="bxr">
      <div class="bxr-head"><div>${ic("box")} <span>${kind === "serial" ? "Box" : kind === "match" ? "Boxes" : "Batch"}</span> <b class="mono nw">${esc(key)}</b></div>
        <div class="bxr-amt"><small>Total Amount Sold</small><b>PHP ${peso(soldAmt)}</b></div></div>
      <div class="bxr-counts">${counts.map(([k, v, c]) => `<div class="${c || ""}"><small>${esc(k)}</small><b>${esc(v)}</b></div>`).join("")}</div>
      ${facts.length > 1 ? `<div class="bxr-facts">${facts.slice(1).filter(([k]) => !["Product", "Brand"].includes(k)).map(([k, v]) => `<div><small>${esc(k)}</small><b>${/ – /.test(v) ? v.split(" – ").map((x) => `<span class="nw">${esc(x)}</span>`).join(" – ") : esc(v)}</b></div>`).join("")}</div>` : ""}
      <div class="btnrow">${E.paperBtns("fbPrint")}
        <a class="btn" href="#find/${encodeURIComponent(t)}" id="fbAll">${ic("search")} Search All Records</a></div>
      <div id="fbGrid"></div></div>`;
    $("#fbGrid").innerHTML = E.grid({ cols, rows, empty: "No box.", foot: { serial: `<b>TOTAL · ${qtyText(rows.length)} BOX${rows.length === 1 ? "" : "ES"}</b>`, pcs: `<b>${qtyText(pcs)}</b>`,
      price: avgPrice ? `<b class="nw">AVG ${peso(avgPrice)}</b>` : "", amount: `<b>${peso(soldAmt)}</b>` } });
    $("#fbAll").onclick = (e) => { e.preventDefault(); findAll = t; V.find(t); };
    // 3.99.45: the print of a batch: the counts, the money, the details (batch, company, dates), the BOXES (no empty price
    // columns) and, when boxes are sold, a SOLD BOXES table with the price, amount, invoice no and date sold
    $("#fbPrint").onclick = () => {
      // 3.99.48: one SUMMARY box in the style of the Details box: the counts in row 1, the money in row 2
      const sc = (k, v, c = "", span = 1) => `<div class="pcell bxs ${c}"${span > 1 ? ` style="grid-column: span ${span}"` : ""}><div class="pl">${esc(k)}</div><div class="pv">${esc(v)}</div></div>`;
      // 3.99.51: On Order and Shipped only when some boxes are
      const row2 = [...(of("order").length ? [["On Order", qtyText(of("order").length)]] : []), ...(arr && of("shipped").length ? [["Shipped", qtyText(of("shipped").length)]] : []), ...(avgPrice ? [["Average Price", peso(avgPrice)]] : [])];
      const sumHtml = E.box("Summary", `<div class="pgrid4 bxsum">${sc("Boxes", qtyText(rows.length))}${sc("Pcs", qtyText(pcs))}${sc("Sold Boxes", qtyText(soldRows.length), "ok")}${sc("In Stock", qtyText(of("stock").length), "bad")}
        ${row2.map(([k, v]) => sc(k, v)).join("")}${sc(costLbl, peso(totalCost), "cost")}${sc("Total Amount Sold", peso(soldAmt), "amt", 4 - ((row2.length + 1) % 4))}</div>`);
      const det = facts.filter(([k]) => !["Product", "Brand", "Date Sold"].includes(k));
      const head = printHead("SEARCH RESULT", `<div class="mono">${esc(key)}</div>`), cont = head; // 3.99.47: every page has the same short header
      const soldHead = `<tr><th class="num">#</th><th>Serial No</th><th>Product</th><th class="num">Pcs</th><th class="num">Price</th><th class="num">Amount</th><th>Invoice No</th><th>Date Sold</th></tr>`;
      const soldRow = (r, i) => `<tr><td class="num">${i + 1}</td><td class="nw">${esc(r.serial_no)}</td><td>${esc(r.product || "")}</td><td class="num">${qtyText(r.qty)}</td><td class="num">${r.price ? peso(r.price) : ""}</td>
        <td class="num">${r.amount ? peso(r.amount) : ""}</td><td class="nw">${esc(r.invoice)}</td><td class="nw">${esc(day(r.soldOn))}</td></tr>`;
      const soldTot = `<tr class="ptl-tot"><td colspan="3">TOTAL · ${qtyText(soldRows.length)} SOLD</td><td class="num">${qtyText(sum(soldRows, (r) => r.qty))}</td><td class="num nw">${avgPrice ? `AVG ${peso(avgPrice)}` : ""}</td><td class="num">${peso(soldAmt)}</td><td colspan="2"></td></tr>`;
      const few = soldRows.length && soldRows.length <= 8; // a short sold list goes under the boxes
      const soldBox = few ? E.box("Sold Boxes", `<table class="ptl"><thead>${soldHead}</thead><tbody>${soldRows.map(soldRow).join("")}${soldTot}</tbody></table>`) : "";
      const room = few ? soldRows.length + 4 : 0;
      let pages = E.pagedDoc({ head, contHead: cont, top: sumHtml + E.box("Details", `<div class="pgrid2">${det.map(([k, v, c]) => E.cell(k, v, c || "")).join("")}</div>`),
        boxTitle: "Boxes", thead: `<tr><th class="num">#</th><th>Serial No</th><th>Product</th><th>CTN No</th><th>Style No</th><th class="num">Pcs</th><th>Status</th></tr>`,
        rows, rowHtml: (r, i) => `<tr${r.st === "sold" ? ' class="bxrow-sold"' : ""}><td class="num">${i + 1}</td><td class="nw">${esc(r.serial_no)}</td><td>${esc([r.product, r.brand && r.brand !== "-" ? r.brand : ""].filter(Boolean).join(" · "))}</td><td class="nw">${esc(r.ctn || "")}</td><td class="nw">${esc(r.style && r.style !== "-" ? r.style : "")}</td>
          <td class="num">${qtyText(r.qty)}</td><td class="bxp-${r.st} nw">${LBL[r.st]}</td></tr>`,
        totalRow: `<tr class="ptl-tot"><td colspan="5">TOTAL · ${qtyText(rows.length)} BOX${rows.length === 1 ? "" : "ES"}</td><td class="num">${qtyText(pcs)}</td><td></td></tr>`,
        bottom: soldBox, caps: { single: 22 - room, first: 26, next: 34, last: 32 - room } });
      if (soldRows.length > 8) pages = pages.concat(E.pagedDoc({ head, contHead: head,
        top: "", boxTitle: "Sold Boxes", thead: soldHead, rows: soldRows, rowHtml: soldRow, totalRow: soldTot, bottom: "", caps: { single: 34, first: 34, next: 36, last: 36 } }));
      E.openPreview(title, pages);
    };
    E.setRecords(`Boxes: ${rows.length}`);
    return true;
  }
  let findAll = ""; // "Search all records" after a box result: the normal search of the same words

  // 3.99.220: a TRX ID (the server ID of a record) typed or pasted in the search opens that record
  const TRX_TABLES = [["customers", "customer"], ["customer_invoices", "invoice"], ["payments_received", "payment"], ["customer_orders", "custorder"], ["credit_memos", "creditmemo"], ["order_letters", "order"],
    ["order_insurance", "insurance"], ["collection_vouchers", "collection"], ["pay_vouchers", "voucher"], ["purchase_orders", "po"], ["stock_bills", "stockbill"], ["payslips", "payslip"], ["salary_payments", "payslip", "payslip_id"], ["salary_withdrawals", "employee", "employee_id"],
    ["projects", "project"], ["qc_tests", "qc"], ["employees", "employee"], ["outlet_sales", "outlet", "outlet_id"], ["outlet_expenses", "outlet", "outlet_id"], ["outlets", "outlet"]];
  async function findTrx(id) {
    const hits = await Promise.all(TRX_TABLES.map(([t, route, via]) => sb.from(t).select(via ? `id, ${via}` : "id").eq("id", id).maybeSingle()
      .then(({ data }) => (data ? `${route}/${via ? data[via] : data.id}${t === "salary_payments" ? `/${data.id}` : ""}` : ""), () => "")));
    return hits.find(Boolean) || "";
  }
  const DOC_KIND = { INV: ["Invoice", "invoice/"], ACK: ["Payment Received", "payment/"], COV: ["Coverage", "insurance/"], CLN: ["Collection Voucher", "collection/"],
    RPT: ["Credit Memo", "creditmemo/"], CSH: ["Cash Voucher", "cvouchers"], ORD: ["Purchase Order", "custorder/"], BUY: ["Lot Purchase", "po/"],
    PVC: ["Payment Voucher", "voucher/"], PSL: ["Salary Credit", "payslip/"], QCT: ["QC Test", "qc/"], SOA: ["Statement of Account", "statements"], PRJ: ["Project", "project/"] };
  // 3.99.720: the first records for the words typed so far (the list under the search bar): few columns, no amounts
  E.quickFind = async (q) => {
    const t = cleanQ(q), one = E.isNo(t), w = one ? E.likeNo(t) : t.split(/\s+/)[0]; if (!w || w.length < 2) return [];
    const H = E.hasModule, ws = one ? [t] : t.toLowerCase().split(/\s+/), ems = H("employees") ? await E.eoidEmployees(t) : [];
    const nm = (c) => (c ? String(fullName(c)).toUpperCase() : "");
    const get = (on, table, cols, cond, map, more = (x) => x) => (on ? Promise.resolve(more(sb.from(table).select(cols).or(cond)).limit(12)).then((r) => (r.data || []).map(map), () => []) : []);
    const like = (...cols) => cols.map((c) => `${c}.ilike.%${w}%`).join(",");
    const got = await Promise.all([
      get(H("customers"), "customers", "id, first_name, middle_name, last_name, account_no, business_name, phone, public_ident", like("first_name", "last_name", "account_no", "public_ident", "business_name", "phone"),
        (r) => ({ kind: "Customer", icon: "user", title: nm(r), sub: [r.account_no, r.business_name].filter(Boolean).join(" · "), all: `${r.phone || ""} ${r.public_ident || ""}`, href: "customer/" + r.id }), (x) => x.neq("status", "closed")),
      get(H("invoices"), "customer_invoices", "id, invoice_no, po_number, invoice_date, customers(first_name, middle_name, last_name)", like("invoice_no", "po_number"),
        (r) => ({ kind: "Invoice", all: r.po_number || "", icon: "doc", title: r.invoice_no, sub: [nm(r.customers), mdy(r.invoice_date)].filter(Boolean).join(" · "), any: !one, href: "invoice/" + r.id }), (x) => x.order("invoice_date", { ascending: false })),
      get(H("payments"), "payments_received", "id, receipt_no, paid_date, reference_no, customers(first_name, middle_name, last_name)", like("receipt_no", "reference_no"),
        (r) => ({ kind: "Payment", icon: "wallet", title: r.receipt_no, sub: [nm(r.customers), mdy(r.paid_date)].filter(Boolean).join(" · "), all: r.reference_no || "", any: !one, href: "payment/" + r.id }), (x) => x.order("paid_date", { ascending: false })),
      get(H("employees"), "employees", "id, first_name, middle_name, last_name, employee_no, position", like("first_name", "last_name", "employee_no") + (ems.length ? `,employee_no.in.(${ems.slice(0, 12).join(",")})` : ""),
        (r) => ({ kind: "Employee", icon: "users", title: nm(r), sub: [r.employee_no, E.posOf(r)].filter(Boolean).join(" · "), href: "employee/" + r.id })),
      get(E.canOpen?.("custorder"), "customer_orders", "id, order_no, order_date, customers(first_name, middle_name, last_name)", like("order_no"),
        (r) => ({ kind: "Order", icon: "box", title: r.order_no, sub: [nm(r.customers), mdy(r.order_date)].filter(Boolean).join(" · "), any: !one, href: "custorder/" + r.id }), (x) => x.order("order_date", { ascending: false })),
      get(H("outlets"), "outlets", "id, name, code", like("name", "code"), (r) => ({ kind: "Store", icon: "building", title: r.name || r.code, sub: r.code || "", href: "outlet/" + r.id }))
    ]);
    // every word typed must be in the record; at most 4 of a kind and 9 in all
    return got.map((l) => l.filter((r) => r.title && (r.any || ws.every((x) => E.finds([r.title, ...r.sub.split(" · "), r.all], x)))).slice(0, 4)).flat().slice(0, 9);
  };
  const findRecords = async (t) => {
    const one = E.isNo(t), w = one ? E.likeNo(t) : t.split(/\s+/)[0];
    const H = E.hasModule, none = Promise.resolve({ data: [] });
    const ems = H("employees") ? await E.eoidEmployees(t) : []; // 3.99.797: an EOID finds its employee
    const got = await Promise.all([
      H("customers") ? sb.from("customers").select("*").neq("status", "closed").or(`first_name.ilike.%${w}%,last_name.ilike.%${w}%,account_no.ilike.%${w}%,public_id.ilike.%${w}%,public_ident.ilike.%${w}%,business_name.ilike.%${w}%,phone.ilike.%${w}%`).limit(100) : none,
      H("invoices") ? sb.from("invoice_balances").select("*").neq("customer_status", "closed").or(`invoice_no.ilike.%${w}%,po_number.ilike.%${w}%`).limit(50) : none,
      H("payments") ? sb.from("payments_received").select("*, customers(first_name,middle_name,last_name,account_no,status)").or(`receipt_no.ilike.%${w}%,reference_no.ilike.%${w}%`).limit(50) : none,
      H("billing") ? sb.from("pay_vouchers").select("*, pay_companies(name)").or(`voucher_no.ilike.%${w}%,reference_no.ilike.%${w}%,purpose.ilike.%${w}%`).limit(30) : none,
      H("employees") ? sb.from("employees").select("*").or(`first_name.ilike.%${w}%,last_name.ilike.%${w}%,employee_no.ilike.%${w}%,email.ilike.%${w}%${ems.length ? `,employee_no.in.(${ems.slice(0, 30).join(",")})` : ""}`).limit(30) : none,
      isStaff() && H("eooffice") ? sb.from("qc_tests").select("*").or(`qc_no.ilike.%${w}%,serial_no.ilike.%${w}%,item.ilike.%${w}%,brand.ilike.%${w}%,batch.ilike.%${w}%`).limit(30) : none,
      isStaff() && H("eooffice") ? sb.from("collection_vouchers").select("*").or(`cv_no.ilike.%${w}%,received_from.ilike.%${w}%,reference_no.ilike.%${w}%`).limit(30) : none,
      H("customers") ? sb.from("customers").select("id, application_no, application_date, first_name, middle_name, last_name, account_no, status, created_at").ilike("application_no", `%${w}%`).limit(30) : none, // 3.99.294: applications by number
      H("employees") ? sb.from("job_applications").select("id, application_no, full_name, position_title, company_name, status, created_at, approved_at, approval_no, employee_id").or(`application_no.ilike.%${w}%,full_name.ilike.%${w}%`).limit(30) : none,
      isAdmin() && E.applicationList ? E.applicationList().then((r) => ({ data: r.rows })) : none // 3.99.848 (SQL 344)
    ]);
    // a number: only the records that really have it (with or without its dashes)
    return one ? got.map((r) => ({ ...r, data: (r.data || []).filter((x) => E.finds(Object.values(x).filter((v) => typeof v === "string"), t)) })) : got;
  };
  V.find = async (q) => {
    const t = cleanQ(q);
    E.shell("find", `Search: ${t}`, `<div id="fdRes">${busy("Searching")}</div>`);
    const here = E.stillHere(); // 3.35: an older, slower search never replaces a newer one
    const tq = $("#tbQ"); if (tq) tq.value = t;
    const done = () => { const sp = $("#tbSpin"); if (sp) sp.hidden = true; };
    if (!t) { done(); $("#fdRes").innerHTML = `<div class="empty">Type something in the search bar.</div>`; return; }
    const sp = $("#tbSpin"); if (sp) sp.hidden = false;
    const H = E.hasModule;
    if (/^EMONQCK?\|/i.test(t) && (await E.openScanned(t)) !== false) { done(); return; }
    if ((/^(NOTICE|NTC)-/i.test(t) || /^EO\d{11,}$/i.test(t)) && isStaff()) { // 3.99.687: a NOTICE ref no shows when, who and to which customer it was sent (SQL 242)
      const { data: nt } = await Promise.resolve(sb.rpc("notice_find", { p_ref: t.replace(/^NTC-/i, "NOTICE-"), p_customer: null })).then((r) => r, () => ({ data: null }));
      if (!here()) return;
      if (nt?.length) { done(); $("#main").innerHTML = `<div class="find-sum">${ic("search")} ${nt.length} notice${nt.length === 1 ? "" : "s"} found for “${esc(t)}”</div><div class="ntc-list">${nt.map(E.noticeRecordHtml).join("")}</div>`; E.setRecords(`Notices: ${nt.length}`); return; }
    }
    const trx = (t.replace(/^TRX\s*(ID)?\s*/i, "").match(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i) || [])[0];
    const short = !trx && isStaff() ? E.trxTyped(t) : ""; // 3.99.758: the short TRX ID of the papers (SQL 317)
    if (short) {
      const { data: f } = await Promise.resolve(sb.rpc("trx_find", { p_code: short })).then((r) => r, () => ({ data: null })); if (!here()) return;
      const hit = f?.id ? await findTrx(f.id) : ""; if (!here()) return; if (hit) { done(); location.replace("#" + hit); return; }
      if (f?.paper?.ref) { done(); location.replace("#find/" + encodeURIComponent(f.paper.ref)); return; } // 3.99.814: a box, an ID card, a QC test (SQL 332)
    }
    // 3.99.924 (SQL 368): a REFERENCE (00012: the newest year; 2026-00012; REF 12345) opens that credit or debit; an Account No (200002701) its employee
    const rf = /^(?:REF(?:ERENCE)?[\s-]*)?(?:(20\d\d)[\s-])?(0\d{4}|\d{5,6})$/i.exec(t), isRef = rf && (rf[2][0] === "0" || rf[1] || /^REF/i.test(t));
    if (isRef && isStaff()) {
      const { data: m } = await Promise.resolve(sb.rpc("money_ref_find", { p_no: +rf[2], p_year: rf[1] ? +rf[1] : null })).then((r) => r, () => ({})); if (!here()) return;
      const hit = m?.length ? (await findTrx(m[0].id)) || (await E.findMove?.(m[0].id)) || "" : ""; if (!here()) return; if (hit) { done(); location.replace("#" + hit); return; }
    }
    if (/^20000\d{4,}$/.test(t.replace(/[\s-]/g, "")) && H("employees")) {
      const { data: a } = await Promise.resolve(sb.from("employee_accounts").select("employee_id").eq("account_no", t.replace(/[\s-]/g, "")).maybeSingle()).then((r) => r, () => ({})); if (!here()) return; if (a) { done(); location.replace("#employee/" + a.employee_id); return; }
    }
    if (trx) { const hit = await findTrx(trx.toLowerCase()); if (!here()) return; if (hit) { done(); location.replace("#" + hit); return; } }
    const wd = H("employees") && /^SP-\d{6}-\d+$/.test(E.recNo(t)) && await Promise.resolve(sb.from("salary_payments").select("id, payslip_id").eq("payment_no", E.recNo(t)).maybeSingle()).then((r) => r.data, () => null); // 3.99.917: a withdrawal (WDL-) opens its salary
    if (!here()) return; if (wd) { done(); location.replace(`#payslip/${wd.payslip_id}/${wd.id}`); return; }
    const om = /^(?:CO|OR|PO)-(\d{6}-\d+)$/i.exec(E.recNo(t)); // 3.99.545: a purchase order no opens that order
    if (om && E.canOpen?.("custorder")) {
      const { data: o } = await Promise.resolve(sb.from("customer_orders").select("id").in("order_no", ["PO-", "OR-", "CO-"].map((p) => p + om[1])).limit(1).maybeSingle()).then((r) => r, () => ({ data: null }));
      if (!here()) return;
      if (o) { done(); location.replace("#custorder/" + o.id); return; }
    }
    const appNo = /^EO-\d{4}(-\d*)?$/i.test(t); // 3.99.294: an application number is never a box
    // 3.99.416: a paper's code in any form (CLN-4827-26001, cln482726001) or its number alone (26001) finds the papers first (SQL 178)
    const dcP = isStaff() && /\d/.test(t) && t.length <= 20 ? Promise.resolve(sb.rpc("doc_code_search", { p_q: t })).then((r) => (r.error ? [] : r.data || []), () => []) : Promise.resolve([]);
    // 3.99.720: all the lists are asked for at the same time as the paper codes and the boxes (they were asked one after another)
    const recP = findRecords(t);
    const dcFirst = await dcP;
    // 3.99.545: ONE paper found by its code or number: open it (no list); the Back button goes to the page before the search
    if (findAll !== t && dcFirst.length === 1) { const k = DOC_KIND[dcFirst[0].kind]; if (k && here()) { done(); location.replace("#" + (k[1].endsWith("/") ? k[1] + dcFirst[0].record_id : k[1])); return; } }
    if (findAll === t) findAll = ""; else if (!appNo && !dcFirst.length && isStaff() && (await findBoxes(t, here))) { done(); return; } // 3.99.35: a box serial no or batch no // a QC form code opens that form (if there is none, the search goes on) // a typed or pasted QC form code opens the (locked) QC form
    // 3.99.415: the number alone (2026-0001, 20260001, 0001) or a full code finds the papers by their document code (SQL 177)
    const [cs, iv, py, vo, em, qc, cv, r7, r8, ea] = await recP;
    const [ca, ja] = [r7, r8].map((x) => x || { data: [] });
    if (!here()) return; // another search or page came after this one
    done();
    const ws = E.isNo(t) ? [t] : t.toLowerCase().split(/\s+/);
    const custs = (cs.data || []).filter((c) => ws.every((x) => E.finds([fullName(c), c.account_no, c.public_id, c.public_ident, c.business_name, c.phone], x)));
    const pays = (py.data || []).filter((p) => p.customers?.status !== "closed");
    const sections = [];
    const dcs = await dcP;
    if (dcs.length) sections.push(["Documents", dcs, [{ label: "Code", html: (r) => `<b class="mono">${esc(r.code)}</b>` }, { label: "Paper", get: (r) => (DOC_KIND[r.kind] || [r.kind])[0] }, { label: "Date", get: (r) => mdy(r.doc_date) }],
      (r) => { const k = DOC_KIND[r.kind]; return k ? (k[1].endsWith("/") ? k[1] + r.record_id : k[1]) : ""; }]);
    if (H("customers")) sections.push(["Customers", custs, [{ label: "Account No", get: (r) => r.account_no }, { label: "Name", get: fullName }, { label: "Public ID", get: (r) => r.public_ident || "" }, { label: "Business", get: (r) => r.business_name || "" }, { label: "Phone", get: (r) => r.phone || "" }, { label: "Status", html: (r) => pill(r.status) }], (r) => "customer/" + r.id]);
    // 3.99.294: APPLICATIONS: the number, whose, and where it is now (status and position)
    const CU_NOW = { pending: "WAITING FOR APPROVAL", active: "APPROVED · ACCOUNT OPEN", suspended: "APPROVED · SUSPENDED", closed: "CLOSED", rejected: "NOT APPROVED" };
    const JA_NOW = { submitted: "WAITING FOR REVIEW", approved: "APPROVED · HIRED", rejected: "NOT APPROVED" };
    const eas = (ea?.data || []).filter((a) => E.finds([a.no, a.name], t)), eaNos = new Set(eas.map((a) => a.no));
    const apps = [...(ca.data || []).map((r) => ({ id: r.id, no: r.application_no, kind: "CUSTOMER", name: fullName(r), at: r.application_date || r.created_at, st: r.status, now: CU_NOW[r.status] || String(r.status || "").toUpperCase(), pos: r.account_no ? `ACCOUNT ${r.account_no}` : "—", link: "customer/" + r.id })),
      ...eas.map((a) => ({ id: a.id, no: a.no, kind: "EMPLOYEE", name: a.name, at: a.created_at, st: { ok: "approved", bad: "rejected", go: "ongoing" }[a.tone] || "pending", now: a.status, pos: `STEP ${a.step} OF 5`, link: "application/" + a.id })),
      ...(ja.data || []).filter((r) => !eaNos.has(r.application_no)).map((r) => ({ id: r.id, no: r.application_no, kind: "EMPLOYEE", name: String(r.full_name || "").toUpperCase(), at: r.created_at, st: r.status === "submitted" ? "pending" : r.status, now: JA_NOW[r.status] || String(r.status || "").toUpperCase(), pos: `${String(r.position_title || "").toUpperCase()}${r.company_name ? " · " + String(r.company_name).toUpperCase() : ""}`, link: r.employee_id ? "employee/" + r.employee_id : "jobapp/" + r.id }))].filter((a) => a.no);
    if (apps.length) sections.push(["Applications", apps, [{ label: "Application No", html: (r) => `<b class="mono">${esc(r.no)}</b>` }, { label: "Type", get: (r) => r.kind }, { label: "Name", get: (r) => r.name },
      { label: "Applied", get: (r) => mdy(r.at) }, { label: "Current Status", html: (r) => pill(r.st, r.now) }, { label: "Now", get: (r) => r.pos }], (r) => r.link]);
    if (H("invoices")) sections.push(["Invoices", iv.data || [], INV_COLS, (r) => "invoice/" + r.id]);
    if (H("payments")) sections.push(["Payments", pays, PAY_COLS, (r) => "payment/" + r.id]);
    if ((vo.data || []).length) sections.push(["Payment Vouchers", vo.data, [{ label: "Voucher No", get: (r) => r.voucher_no }, { label: "Company", get: (r) => r.pay_companies?.name || "" }, { label: "Date", get: (r) => mdy(r.pay_date) }, { label: "PHP", num: true, get: (r) => r.amount_php == null ? "—" : peso(r.amount_php) }, { label: "BDT", num: true, get: (r) => r.amount_bdt == null ? "—" : peso(r.amount_bdt) }], (r) => "voucher/" + r.id]);
    if ((em.data || []).length) sections.push(["Employees", em.data, [{ label: "Employee No", get: (r) => r.employee_no }, { label: "Name", get: fullName }, { label: "Position", get: E.posOf }, { label: "Status", html: (r) => pill(r.status) }], (r) => "employee/" + r.id]);
    if ((qc.data || []).length) sections.push(["QC Forms", qc.data, [{ label: "QC No", get: (r) => r.qc_no }, { label: "Serial No", get: (r) => r.serial_no || "" }, { label: "Item", get: (r) => r.item || "" }, { label: "Brand", get: (r) => r.brand || "" },
      { label: "Batch", get: (r) => r.batch || "" }, { label: "Score", num: true, get: (r) => (r.score == null ? "—" : `${r.score} / 100`) }, { label: "Result", get: (r) => E.qcVerdict?.(r.score) || "" }], (r) => "qc/" + r.id]);
    if ((cv.data || []).length) sections.push(["Collection Vouchers", cv.data, [{ label: "Voucher No", get: (r) => r.cv_no }, { label: "Date", get: (r) => mdy(r.cv_date) }, { label: "Received From", get: (r) => r.received_from },
      { label: "Amount", num: true, get: (r) => peso(r.amount) }], (r) => "collection/" + r.id]);
    // 3.99.545: the search is one record's exact number (invoice, receipt, voucher, account, employee, QC, application no):
    // open that record straight away (no list)
    const T = E.bareNo(E.recNo(t)), eq = (v) => v != null && E.bareNo(v) === T;
    const exact = [...(iv.data || []).filter((r) => eq(r.invoice_no)).map((r) => "invoice/" + r.id), ...pays.filter((r) => eq(r.receipt_no)).map((r) => "payment/" + r.id),
      ...(vo.data || []).filter((r) => eq(r.voucher_no)).map((r) => "voucher/" + r.id), ...custs.filter((r) => eq(r.account_no) || eq(r.public_ident)).map((r) => "customer/" + r.id),
      ...(em.data || []).filter((r) => eq(r.employee_no) || eq(E.eoidNo(r.employee_no))).map((r) => "employee/" + r.id), ...(qc.data || []).filter((r) => eq(r.qc_no)).map((r) => "qc/" + r.id),
      ...(cv.data || []).filter((r) => eq(r.cv_no)).map((r) => "collection/" + r.id), ...apps.filter((r) => eq(r.no)).map((r) => r.link)];
    if (new Set(exact).size === 1) { location.replace("#" + exact[0]); return; }
    const total = sections.reduce((s, x) => s + x[1].length, 0);
    $("#main").innerHTML = `<div class="find-sum">${total ? `${ic("search")} ${E.many(total, "record")} found for “${esc(t)}”` : `${ic("search")} Nothing found for “${esc(t)}”. Try a different spelling, or <a href="#verify/${encodeURIComponent(t)}">verify it as a record number</a>.`}</div>`
      + sections.map(([title, rows], i) => `<h3>${esc(title)} (${rows.length})</h3><div id="fd${i}"></div>`).join("");
    sections.forEach(([, rows, cols, link], i) => {
      $("#fd" + i).innerHTML = E.grid({ cols, rows, onRow: true, empty: "No matches." });
      E.bindGrid($("#fd" + i), rows, (r) => (location.hash = link(r)));
    });
    E.setRecords(`Found: ${total}`);
  };

  // ======================================================================
  // Signatures: a person's status, and the blank SIGNATURE form (Download Forms)
  // ======================================================================
  const SIG_STATUS = { approved: "APPROVED", pending: "WAITING FOR THE DIRECTOR'S APPROVAL", rejected: "NOT APPROVED" };
  const sigPill = (st) => pill(st === "approved" ? "approved" : st === "rejected" ? "rejected" : "pending", st === "pending" ? "WAITING FOR APPROVAL" : SIG_STATUS[st] || "");
  // 3.99.671: the blank forms in the portal's paper design (Download Forms), filled in by hand
  // SIGNATURE: the employee signs 3 times; the office chooses one for the portal and the EOID card
  const fmBlank = (rows) => `<div class="pgrid2 fm-blank">${rows.map(([k, c]) => cell(k, "", c || "")).join("")}</div>`;
  const fmBoss = (word = "") => `<div class="fm-boss"><div class="fm-bx"></div><b>EMON HASAN</b>${word ? `<small>${esc(word)}</small>` : ""}</div>`;
  function signatureForm2() {
    return `<div class="fm2 fm-sig">${printHead("SIGNATURE").replace('<i class="ph-gl"></i>', '<i class="ph-gl"></i><div class="fm-sub">FOR DOCUMENTS AND EOID CARD</div>')}
      ${box("Employee", fmBlank([["Full Name"], ["EOID No"], ["Position"], ["Store / Office"]]))}
      ${box("Signature", `<p class="fm-note">Sign <b>3 times</b>, the same way you sign every document. The office keeps the clearest one for <b>documents and your EOID card</b>.</p>
        <div class="fm-sigs"><div></div><div></div><div></div></div>`)}
      ${box("My Agreement", `<div class="fm-agree"><p>I, the employee named above, agree that:</p><ol>
        <li>The 3 signatures above are <b>my own true signature</b>.</li>
        <li>${esc(C.company.name)} may scan them and <b>use my signature on its documents and records and on my EOID card</b>.</li>
        <li><b>My signature in the app is valid as my handwritten signature.</b> Every document, record and ID card that carries it is signed by me and binds me, the same as a paper I signed by hand (Electronic Commerce Act, RA 8792).</li>
        <li>Every <b>Submit, Save or Approve</b> I do with my login is also my signature. <b>I will not deny it.</b></li>
        <li>My signature is kept safe and used <b>only for company work</b> (Data Privacy Act, RA 10173). If my signature changes, I will fill in a new form.</li></ol>
        <div class="fm-ok"><i></i>I HAVE READ THIS FORM AND I AGREE</div><div class="fm-sl"><div class="line"></div>Employee's signature over printed name</div></div>`)}
      ${box("For Office Use", `<div class="fm-office"><div class="fm-pick">Signature chosen:<i></i>1<i></i>2<i></i>3</div>${fmBoss()}</div>`)}</div>`;
  }
  // RETURN RECORD: the boxes / items a customer returns, written by hand; checked by the office, approved by EMON HASAN
  // 3.99.701: 20 lines (was 14) on one A4 page; the last column is ACTUAL PCS (was Condition), the pieces counted on arrival
  function returnForm2() {
    const rows = Array.from({ length: 20 }, (_, i) => `<tr><td>${i + 1}</td><td></td><td></td><td></td><td></td></tr>`).join("");
    return `<div class="fm2 fm-ret">${printHead("RETURN RECORD")}
      ${box("Customer", fmBlank([["Customer Name"], ["Account No"], ["Invoice No"], ["Return Date"]]))}
      ${box("Returned Items", `<table class="rp fm-rt"><colgroup><col style="width:9mm"><col style="width:36mm"><col><col style="width:24mm"><col style="width:26mm"></colgroup>
        <thead><tr><th>No</th><th>Box / Serial No</th><th>Style / Description</th><th class="num">Pcs</th><th class="num">Actual Pcs</th></tr></thead><tbody>${rows}</tbody>
        <tfoot><tr><td colspan="3">TOTAL BOXES</td><td class="v"></td><td class="v"></td></tr><tr><td colspan="3">TOTAL PCS</td><td class="v"></td><td class="v"></td></tr></tfoot></table>`)}
      ${box("Remarks", `<div class="fm-rem"></div>`)}
      <div class="fm-signs"><div class="fm-sl"><div class="line"></div>Received and checked by</div>${fmBoss("APPROVED")}</div></div>`;
  }
  const printSignatureForm2 = () => E.openPreview("Signature Form", [signatureForm2()], { undated: true });
  const printReturnForm2 = () => E.openPreview("Return Record Form", [returnForm2()], { undated: true });
  // Choose a signature photo: it is cleaned (white paper removed) and shown before it is saved. save(path) stores it.
  function pickSignature(input, userId, title, save) {
    input.onchange = async (e) => {
      const f = e.target.files[0]; e.target.value = "";
      if (!f) return;
      if (f.size > 15 * 1024 * 1024) return toast("Choose a photo under 15 MB.", true);
      let blob;
      try { blob = await cleanSignature(f); } catch (err) { return toast(err.message || "This picture could not be used.", true); }
      const url = URL.createObjectURL(blob);
      const m = E.modal(title, `<div class="sig-check"><img src="${url}" alt="Signature"></div><p class="muted">This is how the signature will be printed. The white paper is taken away.</p>`,
        `<button type="button" class="btn" data-x>Cancel</button><button type="button" class="btn primary" data-ok>${ic("check")} Save Signature</button>`);
      const done = () => { URL.revokeObjectURL(url); m.close(); };
      $("[data-x]", m.el).onclick = done;
      $("[data-ok]", m.el).onclick = async () => {
        const b = $("[data-ok]", m.el); b.disabled = true;
        const path = `signature/${userId}/Signature_${Date.now()}.png`;
        const up = await sb.storage.from("records").upload(path, blob, { contentType: "image/png" });
        if (up.error) { b.disabled = false; return fail(up.error, "Upload failed"); }
        const ok = await save(path);
        if (ok) done(); else b.disabled = false;
      };
    };
  }



  // ======================================================================
  // My Profile (photo, username, employee record, payslip history) and Company Logo
  // ======================================================================
  E.profileBadgeMotion = async (root, employee, place) => {
    const badge = root?.querySelector(".tbadge");
    if (!badge || !employee || employee.status !== "active") return;
    if (place === undefined) {
      const result = await sb.rpc("employee_place", { p_employee: employee.id });
      place = result.data;
    }
    let animate = !!place?.kind;
    if (!animate && employee.employee_no) {
      const result = await sb.rpc("document_people", { p_numbers: [employee.employee_no], p_profiles: [] });
      animate = (result.data || []).some(person => person.posts?.some(([, end]) => end === null));
    }
    root.classList.toggle("assigned-person", animate);
    root.querySelectorAll(".tbadge").forEach((item) => item.classList.toggle("assigned-profile-badge", animate));
  };
  V.profile = async () => {
    const av = E.publicUrl("avatars", S.profile.avatar_path);
    E.shell("profile", "My Profile", busy());
    const here = E.stillHere();
    // the signature's status may have changed since sign-in (the Director adds it)
    // 3.35: asked two at a time (what needs nothing from the other together), and drawn only while the page is open
    const [{ data: fresh }, { data: emp }] = await Promise.all([
      sb.from("profiles").select("signature_path, signature_status, signature_at, signature_approved_by, signature_approved_by_name, signature_approved_at, signature_note").eq("id", S.profile.id).maybeSingle(),
      sb.from("employees").select("*").eq("profile_id", S.profile.id).maybeSingle()
    ]);
    if (fresh) Object.assign(S.profile, fresh);
    const sp = S.profile;
    const [myPic, slips0, myBal, myPays, myOpen, myMarks, myFixes] = await Promise.all([
      signaturePic(sp.signature_path, sp.full_name),
      emp ? Promise.all([sb.from("payslips").select("*").eq("employee_id", emp.id).order("pay_date", { ascending: false }), E.loadAcc(emp.id)]).then(([r]) => r.data || []) : [],
      emp ? E.readPay(sb.from("payslip_balances").select("*").eq("employee_id", emp.id)) : { rows: [] },
      emp ? E.readPay(sb.from("salary_payments").select("*").eq("employee_id", emp.id).order("pay_date", { ascending: false })) : { rows: [] },
      emp ? E.readPay(sb.from("salary_withdrawals").select("*").eq("employee_id", emp.id).eq("status", "ready")) : { rows: [] },
      ...(emp ? ["salary_marks", "salary_fixes"].map((t) => E.readPay(sb.from(t).select("*").eq("employee_id", emp.id))) : [{ rows: [] }, { rows: [] }])
    ]);
    if (!here()) return;
    const slips = E.withBalance(slips0, myBal);
    // 3.67: an employee always sees their OWN salary, unpaid salary and payslips (also without "13 See Balances & History")
    const hid = S.hideMoney; S.hideMoney = false;
    // 3.99.523: MY PROFILE REDESIGNED: the same blue header as the employee page, then the boxes in clear groups
    // (3.99.913: My Salary Account first, with all its transactions, then Account & Security · Signature & Stamp), every box the same card style
    $("#main").innerHTML = `
      <section class="cust-hero me-hero st-active">
        <div class="ch-pic"><div class="ch-photo">${av ? `<img src="${esc(av)}" alt="Your photo">` : `<span>${esc(E.initials(myName()))}</span>`}</div>${isAdmin() ? `
          <label class="btn small ico" for="mpFile" title="Change photo" aria-label="Change photo">${ic("camera")}</label><input type="file" id="mpFile" accept="image/*" hidden>` : ""}</div>
        <div class="ch-main"><div class="ch-name"><h2>${esc(myName())}</h2></div>
          <div class="ch-sub">${E.titleHtml(S.profile.role, emp?.position)}<span class="ch-mail">${esc(S.session.user.email)}</span></div>
          ${emp ? `<div class="ch-ids">${idBox("Employee No", emp.employee_no)}${idBox("Position", emp.position)}${idBox("Date Hired", mdy(emp.date_hired))}${idBox("Monthly Salary", peso(emp.monthly_salary))}</div>` : ""}
        </div>
      </section>
      ${emp ? `<div id="mpApp"></div><section class="wp-card py" id="mpPay" hidden></section>` : ""}
      ${emp ? `<h3 class="me-h">${ic("wallet")} My Account</h3><div id="mpSal">${E.salaryBox(emp, slips, myPays.rows, { open: myOpen.rows, marks: myMarks.rows, fixes: myFixes.rows })}</div>` : ""}
      <h3 class="me-h">${ic("shield")} Account &amp; Security</h3>
      <div class="me-grid" id="mpSec">
        <section class="me-tile"><span class="pin-ic">${ic("key")}</span><div class="pin-m"><b>Password</b><small>Change the password you sign in with.</small></div><div class="pin-act"><button type="button" class="btn" id="mpPw">${ic("key")} Change Password</button></div></section>
        <section class="me-tile" id="mpCode" hidden></section>
        <section class="me-tile" id="mpOtp" hidden></section>
      </div>
      <div class="me-grid me-two"><div id="mpPk" hidden></div></div>
      <h3 class="me-h" id="mpDevH" hidden>${ic("device")} My Devices</h3><div class="me-dev" id="mpDev" hidden></div>
      ${isAdmin() ? "" : `<h3 class="me-h">${ic("handshake")} My Agreements</h3><div id="mpAgr"></div>`}
      <h3 class="me-h">${ic("edit")} Signature &amp; Stamp</h3>
      <div class="me-grid me-two me-sig">
      <fieldset class="opt stampset"><legend>My Stamp</legend><div class="stamp-show">${stampHtml({ name: S.profile.full_name || "", pos: E.personTitle?.(S.profile.role, emp?.position) || "", eoid: emp?.employee_no || "", boss: isAdmin() })}</div></fieldset>
      <fieldset class="opt sigset" id="mpSigBox"><legend>My Signature</legend>
        ${myPic ? `<div class="sig-show"><small class="sn-auth">AUTHORIZED SIGNATURE</small><img src="${esc(myPic)}" alt="My signature"></div><div class="sig-st">${sigPill(sp.signature_status)}${sp.signature_status === "approved" && sp.signature_approved_by_name ? ` <small>by ${esc(sp.signature_approved_by_name)} on ${mdy(sp.signature_approved_at)}</small>` : ""}</div>` : `<p><b>No signature yet.</b></p>`}
        ${isAdmin() ? `<div class="btnrow"><label class="btn primary" for="mpSig">${ic("upload")} ${myPic ? "Change Signature" : "Upload Signature"}</label><input type="file" id="mpSig" accept="image/*" hidden data-save-now="preview">
          ${sp.signature_path ? `<button type="button" class="btn danger" id="mpSigRm">${ic("trash")} Remove</button>` : ""}</div>` : `<small class="muted">Only EMON HASAN changes your photo and signature.</small>`}
      </fieldset></div>
      ${isAdmin() ? "" : `<fieldset class="opt" id="mpDelBox"><legend>Delete My Account</legend>
        <p>Ask EMON HASAN to delete your EMON OVERRUNS ONE account. Your login, name, photo, signature and messages are deleted.
          Business records the law requires us to keep (such as invoices, receipts and payslips) stay, shown as <b>Deleted User</b>.
          <a href="/delete-account" target="_blank" rel="noopener">More about deleting an account</a> · <a href="/privacy" target="_blank" rel="noopener">Privacy Policy</a></p>
        <div class="btnrow"><button type="button" class="btn danger" id="mpDel">${ic("trash")} Request Account Deletion</button></div>
        <div id="mpDelDone"></div></fieldset>`}`;
    E.profileBadgeMotion($(".me-hero"), emp);
    if (emp) { E.myApplication?.($("#mpApp")); E.payBox?.(emp, $("#mpPay")); }
    E.documentCards?.($(".stamp-show"));
    S.hideMoney = hid;
    if (emp) E.bindSalary($("#mpSal"));
    if (emp) setTimeout(() => E.esignBox?.($("#mpSec")), 0); // 3.99.578: no My ID Card and no PIN on the profile; the Digital Signature stays in Account & Security
    $("#mpPw").onclick = () => E.changePassword();
    E.otpBox?.(); E.passcodeBox?.(); if (emp) E.myNfcCard?.($("#mpCode"));
    E.agreementsBox?.($("#mpAgr"), { profile_id: S.profile.id, role: S.profile.role });
    // 2.4: the request goes to the Director's Contact Messages, who then deletes the account on Login Accounts
    if ($("#mpDel")) $("#mpDel").onclick = async () => {
      $("#mpDel").disabled = true;
      const ref = await E.requestDeletion(emp?.position);
      if (!ref) { $("#mpDel").disabled = false; return; }
      $("#mpDelDone").innerHTML = `<div class="hint ok">Sent · Ref <b class="mono">${esc(ref)}</b> · within 30 days</div>`;
    };
    const saveSig = async (path) => {
      const r = await sb.rpc("set_my_signature", { p_path: path });
      if (r.error) { fail(r.error, "Could not save the signature"); return false; }
      await loadSignatures(true); E.resignCards?.(); // 3.99.612: the new signature goes on all active ID cards
      toast("Signature saved. It is printed on the documents you approve and on all ID cards.");
      V.profile(); return true;
    };
    // 3.99.733: only the Director changes a photo or signature: his own here, an employee's on the employee profile (SQL 281)
    if ($("#mpSig")) pickSignature($("#mpSig"), sp.id, "My Signature", saveSig);
    if ($("#mpSigRm")) $("#mpSigRm").onclick = async () => {
      if (!(await E.confirmBox("Remove your signature? It is no longer printed on documents.", { ok: "Remove", danger: true }))) return;
      const r = await sb.rpc("set_my_signature", { p_path: null });
      if (r.error) return fail(r.error, "Could not remove the signature");
      await loadSignatures(true);
      toast("Signature removed."); V.profile();
    };
    if ($("#mpFile")) $("#mpFile").onchange = async (e) => {
      if (!e.target.files[0]) return;
      const f = await E.slimFile(e.target.files[0], "avatar"); // 2.2.2: a large phone photo is made small first
      if (f.size > 5 * 1024 * 1024) return toast("Choose a photo under 5 MB.", true);
      const path = `${S.session.user.id}/Photo_${Date.now()}.${extOf(f)}`;
      const up = await sb.storage.from("avatars").upload(path, f, { contentType: f.type });
      if (up.error) return fail(up.error, "Upload failed");
      const r = await sb.rpc("set_my_avatar", { p_path: path });
      if (r.error) return fail(r.error, "Could not save the photo");
      S.profile.avatar_path = path; toast("Photo saved."); V.profile();
    };
    E.setRecords(emp ? `Employee: ${emp.employee_no}` : "My Profile");
    passkeyBox(); // 3.99.75
    E.devicesBox?.(); // SQL 322
  };
  // 3.99.75: My Profile › Passkeys: the passkeys of this login (sign in with Face ID / fingerprint), add one, remove one
  async function passkeyBox() {
    if (!E.pkOk?.() || !sb.auth.passkey || !$("#main")) return;
    const host = $("#mpPk"); // 3.99.523: beside My Devices
    if (host) { host.hidden = false; host.innerHTML = `<fieldset class="opt pk-card" id="pkBox"><legend>Fingerprint Sign-in</legend><div id="pkBody">${busy()}</div></fieldset>`; }
    else $("#main").insertAdjacentHTML("beforeend", `<div class="window" id="pkBox"><div class="wtitle">${ic("key")} Passkeys</div><div class="wbody" id="pkBody">${busy()}</div></div>`);
    const draw = async () => {
      const { data, error } = await sb.auth.passkey.list().then((r) => r, (e) => ({ error: e }));
      if (!$("#pkBody")) return;
      const w = error ? E.pkWhy(error) : "";
      const list = data || [];
      $("#pkBody").innerHTML = `<p class="muted" style="margin-top:0">Face ID · fingerprint · phone screen lock</p>
        ${w ? `<div class="empty">${esc(w)}</div>` : list.length ? `<div class="pk-list">${list.map((k) => `<div class="pk-row"><span>${ic("key")} <b>${esc(k.friendly_name || "Passkey")}</b><small>saved ${esc(E.dateTime(k.created_at))}${k.last_used_at ? ` · last used ${esc(E.dateTime(k.last_used_at))}` : ""}</small></span>
          <button type="button" class="btn small danger" data-pkdel="${esc(k.id)}">Remove</button></div>`).join("")}</div>` : `<div class="empty">No passkey yet.</div>`}
        <div class="btnrow"><button type="button" class="btn primary" id="pkAdd">${ic("plus")} Add My Fingerprint on This Device</button></div>`;
      $("#pkAdd").onclick = async (e) => {
        e.target.disabled = true;
        const r = await sb.auth.registerPasskey();
        if (r.error) { e.target.disabled = false; const x = E.pkWhy(r.error); console.warn("passkey save:", r.error.name || r.error.code, r.error.message); return toast(x || "The passkey was not saved. Try again.", true); }
        E.pkMem.set("eoPasskey", "1"); E.passkeyKnown(); toast("Passkey saved."); draw();
      };
      $$("[data-pkdel]").forEach((b) => (b.onclick = async () => {
        if (!(await E.confirmBox("Remove this passkey? You can still sign in with your password.", { title: "Remove Passkey", ok: "Remove", danger: true }))) return;
        const r = await sb.auth.passkey.delete({ passkeyId: b.dataset.pkdel });
        if (r.error) return toast(E.pkWhy(r.error) || "Could not remove it.", true);
        toast("Passkey removed."); draw();
      }));
    };
    draw();
  }
  V.settings = () => {
    if (!isAdmin()) { location.hash = "dashboard"; return; }
    // 3.99.492: SETTINGS holds the sensitive Director tools: logins, devices, the logo, the file clean-up.
    // The box sheet is in Billing, the print requests are in Employees, the terms and agreements in the employee profile.
    const tool = (href, icon, label) => `<a class="set-tool" href="#${href}"><span class="set-ic">${ic(icon)}</span><b>${label}</b>${ic("next")}</a>`;
    E.shell("settings", "Settings", `<div class="window"><div class="wtitle">Director Tools</div><div class="wbody set-tools">
        ${tool("logins", "key", "Login & Access")}<button type="button" class="set-tool" id="stPhones"><span class="set-ic">${ic("call")}</span><b>Office Phones</b>${ic("next")}</button>${S.mainDirector ? tool("tracking/logins", "lock", "Login History") + tool("tracking", "pin", "Locations") : ""}</div></div>
      <div class="window"><div class="wtitle">Company Logo</div><div class="wbody">
      <div class="profile-photo logo">${E.logoHtml("hero-logo")}</div>
      <div class="fields wide"><label for="lgFile">Upload Logo</label><input type="file" id="lgFile" accept="image/*"></div>
      <small>PNG · transparent</small></div></div>
      <div class="window"><div class="wtitle">Phone Alerts · Android App</div><div class="wbody">
        <p class="muted" style="margin-top:0" id="faState" role="status">Checking…</p>
        <div class="fields wide"><label for="faApp">1 · App file (google-services.json)</label><input type="file" id="faApp"></div>
        <div class="fields wide"><label for="faKey">2 · Firebase key (service account .json)</label><input type="file" id="faKey"></div>
        <small>Firebase › Project settings. The key stays in the database only.</small></div></div>
      <div class="window"><div class="wtitle">Clean Unused Files</div><div class="wbody">
        <p class="muted" style="margin-top:0">Old signatures and photos replaced by a newer one</p>
        <button type="button" class="btn" id="cuGo">${ic("search")} Check</button><div id="cuMsg" class="muted" role="status" style="margin-top:8px"></div></div></div>`);
    $("#stPhones").onclick = () => E.openPhones(); // 3.99.847
    // 3.99.680: PHONE ALERTS of the Android app: the Director picks the two Firebase files here (SQL 241); nothing to paste
    const faShow = async () => {
      const el = $("#faState"); if (!el) return;
      const { data, error } = await sb.rpc("fcm_status");
      if (error) { el.textContent = "Run SQL 241 first (Copy page)."; return; }
      const d = data || {};
      el.innerHTML = `App file: <b>${d.app ? esc(d.app) + " ✓" : "not added"}</b> · Key: <b>${d.key ? esc(d.key) + " ✓" : "not added"}</b> · Phones connected: <b>${Number(d.devices) || 0}</b>`
        + (d.app && d.key ? "<br>Phone alerts are on. Each user opens the app and taps Turn On Alerts once." : "")
        + (window.EOAndroid ? `<br><button type="button" class="btn small primary" id="faThis" style="margin-top:8px">${ic("bell")} Connect This Phone</button><span id="faThisMsg" class="muted" role="status" style="display:block;margin-top:6px"></span>` : "");
      if ($("#faThis")) $("#faThis").onclick = async (ev) => { // 3.99.694: connects this phone now, or says why not
        const bt = ev.currentTarget, out = $("#faThisMsg"); bt.disabled = true; out.textContent = "Connecting… (up to 20 seconds)";
        const r = await E.pushCheck(); bt.disabled = false;
        out.textContent = r.ok ? "This phone is connected. A test alert comes with the next notification." : `Not connected: ${r.why} (alerts: ${r.st}, phone address: ${r.tok ? "ready" : "not ready"})`;
        if (r.ok) setTimeout(faShow, 800);
      };
    };
    const faRead = (input) => new Promise((ok, bad) => { const f = input.files?.[0]; if (!f) return ok(null);
      if (f.size > 100000) return bad(new Error("This file is too big for a Firebase file."));
      f.text().then((t) => { try { ok(JSON.parse(t)); } catch (_) { bad(new Error("This file is not a .json file.")); } }, bad); });
    const faSave = (input, make) => async () => {
      try {
        const j = await faRead(input); if (!j) return;
        const args = make(j);
        const { error } = await sb.rpc("fcm_setup", args);
        if (error) throw error;
        toast("Saved. Phone alerts are being set up.");
      } catch (e) { toast(e.message || "Could not save the file.", true); }
      input.value = ""; faShow();
    };
    if ($("#faApp")) {
      $("#faApp").onchange = faSave($("#faApp"), (j) => {
        const c = (j.client || []).find((x) => x?.client_info?.android_client_info?.package_name === "com.emonoverruns.eportal") || (j.client || [])[0];
        const app = { apiKey: c?.api_key?.[0]?.current_key, appId: c?.client_info?.mobilesdk_app_id, projectId: j.project_info?.project_id, senderId: j.project_info?.project_number };
        if (!app.apiKey || !app.appId || !app.projectId || !app.senderId) throw new Error("This is not the google-services.json file. In Firebase › Project settings, download google-services.json.");
        return { p_app: app, p_key: null };
      });
      $("#faKey").onchange = faSave($("#faKey"), (j) => {
        if (j.type !== "service_account" || !j.private_key) throw new Error("This is not the Firebase key. In Firebase › Project settings › Service accounts, press Generate new private key.");
        return { p_app: null, p_key: j };
      });
      faShow();
    }
    // 3.99.488: the replaced signatures and photos no record uses (SQL 202): listed, then deleted after the Director confirms
    $("#cuGo").onclick = async (e) => {
      const btn = e.currentTarget, msg = $("#cuMsg");
      btn.disabled = true; msg.textContent = "Checking…";
      const { data, error } = await sb.rpc("unused_files");
      btn.disabled = false;
      if (error) { msg.textContent = ""; return fail(error, "Could not check"); }
      const list = data || [], size = list.reduce((t, f) => t + Number(f.size || 0), 0);
      const mb = (size / 1048576).toFixed(1) + " MB";
      if (!list.length) { msg.textContent = "Nothing to clean."; return; }
      msg.textContent = `${E.many(list.length, "file")} · ${mb}`;
      if (!(await E.confirmBox(`<b>Delete ${E.many(list.length, "unused file")} (${mb})?</b><br><br>Old signatures and photos that were replaced by a newer one. No record uses them. This cannot be undone.`, { title: "Clean Unused Files", ok: "Delete", danger: true }))) return;
      btn.disabled = true; msg.textContent = "Deleting…";
      let done = 0;
      for (const bucket of [...new Set(list.map((f) => f.bucket))]) {
        const names = list.filter((f) => f.bucket === bucket).map((f) => f.name);
        for (let i = 0; i < names.length; i += 50) {
          const { data: gone, error: e2 } = await sb.storage.from(bucket).remove(names.slice(i, i + 50));
          if (e2) { btn.disabled = false; msg.textContent = `${done} deleted`; return fail(e2, "Could not delete all files"); }
          done += (gone || []).length;
        }
      }
      btn.disabled = false; msg.textContent = `${E.many(done, "file")} deleted · ${mb} free.`;
      toast(`${E.many(done, "unused file")} deleted.`);
    };
    $("#lgFile").onchange = async (e) => {
      if (!e.target.files[0]) return;
      const f = await E.slimFile(e.target.files[0], "logo"); // 3.99.795: it is on every page
      const path = `Logo_${Date.now()}.${extOf(f)}`;
      const up = await sb.storage.from("branding").upload(path, f, { contentType: f.type });
      if (up.error) return fail(up.error, "Upload failed");
      const r = await sb.from("company_settings").update({ logo_path: path, updated_at: new Date().toISOString() }).eq("id", 1);
      if (r.error) return fail(r.error, "Could not save the logo");
      await E.loadBranding(); toast("Logo saved."); V.settings();
    };
  };
  // shared with modules2.js and modules3.js
  Object.assign(E, { cellRows, cellGrid, sumRows, orderItems,
    extOf, viewFile, uploadRecords, signedUrl, attachmentsOf, filesHtml, bindFiles, fileField, filesOf, isImage,
    docCard, bindDocCards, paper, forgetPaper, customerPicker, accountMarks, markPill, getCustomer, fullName, printHead, box, cell, sysRecord, sigs, sigCol, cxSec, cxKv, uuid, idBox,
    blacklistOk, blacklistTries, approvedForm, formRead, formFill, formWake, loadSignatures, approvedBy, signaturePic, printSignatureForm2, printReturnForm2, uploadedSignature, directorSignatureRaw, loadSigners, signerBy, eoidOf, stampOf, stampHtml, sigMark, sigPicOf, directorId, pickSignature, sigPill, editCustomer,
    invDirector, txnsOf, memo: { ACTION, DEFECT, SETTLE, RET_KIND, settleOf, offBalance, memoApproved, serialsOf, retLines } // 3.99.864: for the Credit Notes page (modules20.js)
  });
  E._docs = { ...(E._docs || {}), invoicePage, ackPage, soaPages, memoPage, detailsPage, applicationPage, txnsOf, custAccount }; // 3.79: the document pages (for the print checks)
})();
