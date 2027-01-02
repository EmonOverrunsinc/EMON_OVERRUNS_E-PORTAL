/* EMON OVERRUNS — THE EMPLOYEE APPLICATION (3.99.848, needs the database update 344).
   There is ONE application for an employee: a new employee, a renewal or a new card in place of an old one. It goes
   through five steps, and the server says at which step it is and what it waits for:
     1 Apply & Pay · 2 Verify & Capture · 3 Approve · 4 Print Card · 5 Release & Activate
   * #applications       the open applications in the column of their step, and the finished ones
   * #application/<id>   one application: its steps, the one thing to do now, and the photo, signature, ID and requirements
   A photo, a signature or a paper is uploaded or taken here with the camera (a signature is drawn), as the user likes.
   The form of a new employee is in modules2.js, the ID card itself and its steps after printing in modules9.js. */
(() => {
  "use strict";
  const E = window.EO, V = window.EO_VIEWS;
  const { sb, S, esc, peso, mdy, $, $$, isAdmin, ic, busy, fullName, toast, fail } = E;

  const STEPS = [["Pay", "Paid", "wallet"], ["Verify", "Verified", "camera"], ["Approve", "Approved", "idcard"], ["Print", "Printed", "print"], ["Release", "Active", "verified"]];
  const KIND = { new: "NEW EMPLOYEE", renewal: "RENEWAL", reissue: "REAPPLY" };
  const TONE = { wait: "pending", go: "ongoing", ok: "approved", bad: "rejected" };
  const MONTHS = { 3: "3 MONTHS", 6: "6 MONTHS", 12: "1 YEAR", 24: "2 YEARS" };
  const TYPE = { nfc: "NFC CARD", pvc: "PVC CARD", laminated: "LAMINATED CARD" };
  const no344 = (e) => /application_|PGRST202|schema cache/i.test(`${e?.code} ${e?.message}`);
  const NEED = `<div class="empty">Applications are not ready. Server update 344 is missing.</div>`;
  const bad = (error, text) => fail(error, error?.code === "PGRST202" ? "Server update 344 is missing" : text);
  // 3.99.873: the portal says "card", not "proof" (asked by EMON HASAN); the server (SQL 344) still sends its first words
  // 3.99.892: every status in one or two words; "TO ..." is work that waits (asked by EMON HASAN)
  const SAY = { "CHOOSE THE CARD": "CHOOSE CARD", "WAITING FOR PAYMENT": "TO PAY", "READY TO VERIFY": "TO VERIFY", "READY FOR PROOF": "MAKE CARD", "PROOF TO APPROVE": "TO APPROVE",
    "READY TO PRINT": "TO PRINT", "READY TO RELEASE": "TO RELEASE", "READY TO ACTIVATE": "RELEASED" };
  const apps = (args = {}) => Promise.resolve(sb.rpc("application_list", args)).then((r) => (r.error ? { error: r.error, rows: [] } : { rows: (r.data || []).map((a) => ({ ...a, status: SAY[a.status] || a.status })) }), (error) => ({ error, rows: [] }));
  const statusPill = (a) => `<span class="pill ${TONE[a.tone] || "pending"}">${esc(a.status)}</span>`;

  // 3.99.892: the five steps (asked by EMON HASAN: new look and words): what is still to do has the word of the button, what is
  // done has the past word and its day. small: only the line of five (on a list or a profile); note: with "Step 3 of 5" under it
  const stepWord = (a) => (a.tone === "ok" ? "Done" : `Step ${a.step} of 5`);
  const stepBar = (a, small = false, note = false) => {
    const at = a.tone === "ok" ? 6 : a.step, days = [a.bill?.paid_on, a.verified_at, a.proof_at, a.received_at, a.activated_at];
    const bar = `<ol class="ap5${small ? " sm" : ""}${a.tone === "bad" ? " bad" : ""}" aria-label="${stepWord(a)}, ${esc(a.status)}">${STEPS.map(([todo, done, icon], i) => {
      const n = i + 1, s = n < at ? "done" : n === at ? "now" : "", day = s === "done" && days[i] ? manilaDay(days[i]) : "";
      return `<li class="${s}"${s === "now" ? ' aria-current="step"' : ""}>${small ? "" : `<i>${ic(s === "done" ? "check" : s === "now" && a.tone === "bad" ? "x" : icon)}</i><span><b>${s === "done" ? done : todo}</b><small>${s === "now" ? (a.tone === "bad" ? "Stopped" : "Now") : esc(day)}</small></span>`}</li>`; }).join("")}</ol>`;
    return note ? `<span class="ap5-n">${bar}<small>${stepWord(a)}</small></span>` : bar;
  };

  // ---------- upload or camera ----------
  const pickFile = (accept, many = false) => new Promise((done) => {
    const i = document.createElement("input"); i.type = "file"; i.accept = accept; i.multiple = many; i.hidden = true;
    i.onchange = () => { done(Array.from(i.files)); i.remove(); }; i.addEventListener("cancel", () => { done([]); i.remove(); });
    document.body.appendChild(i); i.click();
  });
  const CAM_WHY = { NotAllowedError: "The camera is blocked. Allow it in the browser's settings, or press Upload.", NotFoundError: "No camera was found on this device. Press Upload.", NotReadableError: "Another app is using the camera. Close it, or press Upload." };
  // The live camera. It resolves to the pictures taken (several: a paper of more pages), or an empty list
  function shoot(title, { face = false, many = false } = {}) {
    return new Promise((resolve) => {
      let stream = null, front = face, gone = false; const out = [];
      const m = E.modal(title, `<div class="cam ${face ? "face" : "page"}"><video playsinline muted autoplay></video><img alt="Picture taken" hidden><span class="cam-guide" aria-hidden="true"></span><p class="cam-msg" role="status">Starting the camera</p></div>`, "",
        { cls: "cam-m", onClose: () => { gone = true; stream?.getTracks().forEach((t) => t.stop()); resolve(out); } });
      const box = $(".cam", m.el), vid = $("video", box), pic = $("img", box), msg = $(".cam-msg", box);
      const foot = document.createElement("div"); foot.className = "cam-foot"; box.after(foot);
      const start = async () => {
        stream?.getTracks().forEach((t) => t.stop()); foot.innerHTML = ""; pic.hidden = true; vid.hidden = false; msg.hidden = false; msg.textContent = "Starting the camera";
        try {
          if (!navigator.mediaDevices?.getUserMedia) throw Object.assign(new Error("no camera"), { name: "NotFoundError" });
          const s = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: front ? "user" : "environment" }, width: { ideal: 1920 }, height: { ideal: 1080 } } });
          if (gone) return s.getTracks().forEach((t) => t.stop());
          stream = s; vid.srcObject = s; vid.classList.toggle("mirror", front); await vid.play().catch(() => {});
          msg.hidden = true;
          foot.innerHTML = `<button type="button" class="btn" data-flip>${ic("rotate")} Switch</button><button type="button" class="cam-shot" data-shot aria-label="Take the picture"></button><span class="cam-n">${out.length ? E.many(out.length, "page") : ""}</span>`;
          $("[data-flip]", foot).onclick = () => { front = !front; start(); };
          $("[data-shot]", foot).onclick = snap;
        } catch (e) { if (!gone) msg.textContent = CAM_WHY[e?.name] || "The camera could not start. Press Upload instead."; }
      };
      const snap = () => {
        const w = vid.videoWidth, h = vid.videoHeight; if (!w || !h) return;
        const c = document.createElement("canvas"); c.width = w; c.height = h; c.getContext("2d").drawImage(vid, 0, 0, w, h);
        c.toBlob((b) => {
          if (!b || gone) return;
          const file = new File([b], `Picture_${Date.now()}.jpg`, { type: "image/jpeg" });
          stream?.getTracks().forEach((t) => t.stop());
          if (face) { out.push(file); return m.close(); } // the frame is set next, there it can be taken again
          const url = URL.createObjectURL(b); pic.src = url; pic.hidden = false; vid.hidden = true; pic.onload = () => URL.revokeObjectURL(url);
          foot.innerHTML = `<button type="button" class="btn" data-re>${ic("rotate")} Take Again</button>${many ? `<button type="button" class="btn" data-more>${ic("plus")} Next Page</button>` : ""}<button type="button" class="btn primary" data-use>${ic("check")} Use</button>`;
          $("[data-re]", foot).onclick = start;
          if (many) $("[data-more]", foot).onclick = () => { out.push(file); start(); };
          $("[data-use]", foot).onclick = () => { out.push(file); m.close(); };
        }, "image/jpeg", 0.92);
      };
      start();
    });
  }
  // The picture in the frame of the ID card: move it, make it larger. It resolves to the cut photo, "again" or null
  function framePhoto(file, again) {
    const W = 708, H = 828; // the shape of the photo on the card
    return new Promise((resolve) => {
      let out = null; const url = URL.createObjectURL(file);
      const m = E.modal("Set the Photo", `<div class="fr"><canvas width="${W}" height="${H}" aria-label="The photo as on the ID card"></canvas></div><label class="fr-z">${ic("minus")}<input type="range" min="100" max="300" value="100" aria-label="Size of the photo">${ic("plus")}</label>`,
        `<button type="button" class="btn" data-again>${ic("rotate")} ${esc(again)}</button><button type="button" class="btn primary" data-ok disabled>${ic("check")} Save Photo</button>`,
        { cls: "fr-m", onClose: () => { URL.revokeObjectURL(url); resolve(out); } });
      const c = $("canvas", m.el), g = c.getContext("2d"), z = $("input", m.el), img = new Image(); let x = 0, y = 0, k = 1;
      const draw = () => {
        const s = k * Math.max(W / img.naturalWidth, H / img.naturalHeight), w = img.naturalWidth * s, h = img.naturalHeight * s;
        x = Math.min(0, Math.max(W - w, x)); y = Math.min(0, Math.max(H - h, y));
        g.fillStyle = "#fff"; g.fillRect(0, 0, W, H); g.imageSmoothingQuality = "high"; g.drawImage(img, x, y, w, h);
      };
      const zoom = (v) => { const o = k; k = Math.min(3, Math.max(1, v)); x = W / 2 - (W / 2 - x) * (k / o); y = H / 2 - (H / 2 - y) * (k / o); z.value = String(Math.round(k * 100)); draw(); };
      img.onload = () => { const s = Math.max(W / img.naturalWidth, H / img.naturalHeight); x = (W - img.naturalWidth * s) / 2; y = (H - img.naturalHeight * s) / 3; draw(); $("[data-ok]", m.el).disabled = false; };
      img.onerror = () => { toast("This picture could not be opened. Use a JPG or PNG photo.", true); m.close(); };
      img.src = url;
      z.oninput = () => zoom(z.value / 100);
      let from = null;
      c.onpointerdown = (e) => { from = [e.clientX, e.clientY]; c.setPointerCapture(e.pointerId); };
      c.onpointermove = (e) => { if (!from) return; const r = W / c.getBoundingClientRect().width; x += (e.clientX - from[0]) * r; y += (e.clientY - from[1]) * r; from = [e.clientX, e.clientY]; draw(); };
      c.onpointerup = c.onpointercancel = () => { from = null; };
      c.addEventListener("wheel", (e) => { e.preventDefault(); zoom(k * (e.deltaY < 0 ? 1.06 : 0.94)); }, { passive: false });
      $("[data-again]", m.el).onclick = () => { out = "again"; m.close(); };
      $("[data-ok]", m.el).onclick = () => c.toBlob((b) => { if (b) out = new File([b], "Photo.jpg", { type: "image/jpeg" }); m.close(); }, "image/jpeg", 0.92);
    });
  }
  // the photo of an employee: uploaded or taken now; it is also the photo of the login (Messages and the top bar)
  async function savePhoto(em, file, mark) {
    const path = await E.uploadPhoto("employee", em.id, file, mark); if (!path) return false;
    const { error } = await sb.rpc("set_employee_photo", { p_id: em.id, p_path: path });
    if (error) { fail(error, "Could not save the photo"); return false; }
    if (em.profile_id) await (async () => {
      const small = await E.slimFile(file, "avatar"), to = `${em.profile_id}/Photo_${Date.now()}.${E.extOf(small)}`;
      const put = await sb.storage.from("avatars").upload(to, small, { contentType: small.type });
      if (!put.error) await sb.rpc("set_employee_avatar", { p_employee: em.id, p_path: to });
    })().catch(() => {});
    toast("Photo saved."); return true;
  }
  async function photoBy(how, em, after) {
    for (;;) {
      const [f] = how === "camera" ? await shoot("Take Photo", { face: true }) : await pickFile("image/*");
      if (!f) return;
      const cut = await framePhoto(f, how === "camera" ? "Take Again" : "Another Photo");
      if (cut === "again") continue;
      if (cut && (await savePhoto(em, cut, how === "camera" ? "_captured" : ""))) after?.();
      return;
    }
  }
  // the day a photo or a signature was saved: the storage writes it by itself and nobody can change it
  const manilaDay = (at) => mdy(new Date(at).toLocaleDateString("en-CA", { timeZone: "Asia/Manila" }));
  async function savedOn(path) {
    if (!path) return "";
    const i = path.lastIndexOf("/"), name = path.slice(i + 1);
    try { const { data } = await sb.storage.from("records").list(path.slice(0, i), { search: name, limit: 5 }); return data?.find((f) => f.name === name)?.created_at || ""; } catch { return ""; }
  }
  const saveSign = (em, after) => async (path) => {
    const { error } = await sb.rpc("set_employee_signature", { p_employee: em.id, p_path: path });
    if (error) { fail(error, "Could not save the signature"); return false; }
    toast("Signature saved."); after?.(); return true;
  };
  // the signature written on the screen: with a finger, a pen or the mouse
  function signPad(em, after) {
    const m = E.modal(`Signature · ${fullName(em)}`, `<div class="pad"><canvas aria-label="Sign here"></canvas><span>SIGN HERE</span></div>`,
      `<button type="button" class="btn" data-undo>${ic("back")} Undo</button><button type="button" class="btn" data-clear>${ic("trash")} Clear</button><button type="button" class="btn primary" data-ok disabled>${ic("check")} Save</button>`, { wide: true, cls: "pad-m" });
    const c = $("canvas", m.el), g = c.getContext("2d"), K = 3, r = c.getBoundingClientRect(); let lines = [], cur = null;
    c.width = Math.round(r.width * K); c.height = Math.round(r.height * K);
    const paint = (to, dx = 0, dy = 0) => {
      to.strokeStyle = to.fillStyle = "#0b1a3a"; to.lineWidth = 2.6 * K; to.lineCap = to.lineJoin = "round";
      lines.forEach((l) => {
        to.beginPath();
        if (l.length < 3) { to.arc(l[0][0] - dx, l[0][1] - dy, 1.6 * K, 0, 7); return to.fill(); }
        to.moveTo(l[0][0] - dx, l[0][1] - dy);
        for (let i = 1; i < l.length - 1; i++) to.quadraticCurveTo(l[i][0] - dx, l[i][1] - dy, (l[i][0] + l[i + 1][0]) / 2 - dx, (l[i][1] + l[i + 1][1]) / 2 - dy);
        to.stroke();
      });
    };
    const draw = () => { g.clearRect(0, 0, c.width, c.height); paint(g); $("[data-ok]", m.el).disabled = !lines.length; $(".pad span", m.el).hidden = !!lines.length; };
    const at = (e) => { const b = c.getBoundingClientRect(); return [((e.clientX - b.left) / b.width) * c.width, ((e.clientY - b.top) / b.height) * c.height]; };
    c.onpointerdown = (e) => { e.preventDefault(); c.setPointerCapture(e.pointerId); cur = [at(e)]; lines.push(cur); draw(); };
    c.onpointermove = (e) => { if (!cur) return; (e.getCoalescedEvents?.().length ? e.getCoalescedEvents() : [e]).forEach((p) => cur.push(at(p))); draw(); };
    c.onpointerup = c.onpointercancel = () => { cur = null; };
    $("[data-undo]", m.el).onclick = () => { lines.pop(); draw(); };
    $("[data-clear]", m.el).onclick = () => { lines = []; draw(); };
    $("[data-ok]", m.el).onclick = async (e) => {
      const btn = e.currentTarget, xs = lines.flat().map((p) => p[0]), ys = lines.flat().map((p) => p[1]), pad = 8 * K;
      const x0 = Math.min(...xs) - pad, y0 = Math.min(...ys) - pad, w = Math.max(...xs) + pad - x0, h = Math.max(...ys) + pad - y0;
      if (w < 60 * K) return toast("The signature is too small. Sign again.", true);
      const o = document.createElement("canvas"); o.width = Math.ceil(w); o.height = Math.ceil(h); paint(o.getContext("2d"), x0, y0);
      btn.disabled = true;
      const blob = await new Promise((ok) => o.toBlob(ok, "image/png")), path = `signature/${em.id}/Signature_${Date.now()}_captured.png`;
      const up = await sb.storage.from("records").upload(path, blob, { contentType: "image/png" });
      if (up.error) { btn.disabled = false; return fail(up.error, "Upload failed"); }
      if (await saveSign(em, after)(path)) m.close(); else btn.disabled = false;
    };
  }
  function signBy(how, em, after) {
    if (how === "camera") return signPad(em, after);
    const i = document.createElement("input"); i.type = "file"; i.accept = "image/*"; i.hidden = true; document.body.appendChild(i);
    E.pickSignature(i, em.id, `Signature · ${fullName(em)}`, saveSign(em, after));
    i.addEventListener("change", () => i.remove()); i.addEventListener("cancel", () => i.remove()); i.click();
  }
  const papersBy = (how, title) => (how === "camera" ? shoot(title, { many: true }) : pickFile("image/*,application/pdf", true));
  // on the profile: the same two ways, asked first
  function askWay(what, em, after) {
    const sign = what === "signature";
    const m = E.modal(sign ? "Signature" : "Photo", `<div class="way"><button type="button" class="way-b" data-way="upload">${ic("upload")}<b>Upload</b></button><button type="button" class="way-b" data-way="camera">${ic(sign ? "edit" : "camera")}<b>${sign ? "Sign Here" : "Take Photo"}</b></button></div>`);
    $$("[data-way]", m.el).forEach((b) => (b.onclick = () => { m.close(); (sign ? signBy : photoBy)(b.dataset.way, em, after); }));
  }

  // the ID and the requirements inside the form of a new employee: kept here until the application is submitted
  function paperPicker(host, { title, types = null, list = [] }) {
    host.innerHTML = `<div class="ppk"><div class="ppk-add">${types ? `<select aria-label="Type of requirement">${types.map((t) => `<option>${esc(t)}</option>`).join("")}</select>` : ""}
      <button type="button" class="btn" data-way="upload">${ic("upload")} Upload</button><button type="button" class="btn" data-way="camera">${ic("camera")} Take Photo</button></div><div class="ppk-l"></div></div>`;
    const draw = () => {
      $(".ppk-l", host).innerHTML = list.map((x, i) => `<div class="ppk-i"><span class="ppk-t">${x.url ? `<img src="${x.url}" alt="">` : ic("doc")}</span><b>${esc(x.type || title)}</b><button type="button" class="btn small ico" data-del="${i}" title="Remove" aria-label="Remove ${esc(x.type || title)}">${ic("x")}</button></div>`).join("");
      $$("[data-del]", host).forEach((b) => (b.onclick = () => { const [x] = list.splice(+b.dataset.del, 1); if (x.url) URL.revokeObjectURL(x.url); draw(); }));
    };
    $$("[data-way]", host).forEach((b) => (b.onclick = async () => {
      const type = $("select", host)?.value || "";
      (await papersBy(b.dataset.way, type || title)).forEach((file) => list.push({ file, type, url: /^image\//.test(file.type) ? URL.createObjectURL(file) : "" })); draw();
    }));
    draw();
    return list;
  }
  // the papers of an employee go up with their type in front of the name (as on the profile)
  async function savePapers(em, kind, list) {
    let failed = 0;
    for (const type of new Set(list.map((x) => x.type))) failed += await E.uploadRecords("employee", em.id, kind, list.filter((x) => x.type === type).map((x) => x.file), `${type || em.id_type || "Valid ID"} - ${em.employee_no || fullName(em)}`);
    return failed;
  }

  // ---------- the card type, the months and the bill ----------
  async function startApp(em, opts = {}) {
    const pick = await E.cardChoice(em, { title: "ID Card", go: "Make the Bill", ...opts });
    if (!pick) return null;
    const { data, error } = await sb.rpc("application_start", { p_employee: em.id, p_type: pick.type, p_months: pick.months });
    if (error) { bad(error, "Could not start the application"); return null; }
    return data;
  }

  // 3.99.922 (EMON HASAN): the GCASH or BANK account of an employee (optional; SQL 368): written with the new profile, on the profile
  // or on the application. A withdrawal takes it from here, locked. null: the server has not 368 yet, nothing is shown
  async function payAccounts(id) {
    const { data, error } = await Promise.resolve(sb.rpc("employee_pay_accounts", { p_employee: id })).catch((e) => ({ error: e }));
    return error?.code === "PGRST202" ? null : { gcash: data?.gcash || null, bank: data?.bank || null, error };
  }
  const PAY_BOX = {
    gcash: `<label for="pyGcNo">GCash No<input type="text" id="pyGcNo" inputmode="numeric" maxlength="16" placeholder="09XX XXX XXXX" autocomplete="off"></label><label for="pyGcName">Name on GCash<input type="text" id="pyGcName" maxlength="80" autocomplete="off"></label>`,
    bank: `<label for="pyBank">Bank<input type="text" id="pyBank" maxlength="60" placeholder="e.g. BDO" autocomplete="off"></label><label for="pyBkNo">Bank Account No<input type="text" id="pyBkNo" inputmode="numeric" maxlength="26" autocomplete="off"></label><label for="pyBkName">Name on the Account<input type="text" id="pyBkName" maxlength="80" autocomplete="off"></label>`
  };
  // the written accounts: { list: [what the server takes] } or { bad: [box id, what to enter] }
  function payRead(el) {
    const v = (id) => $("#" + id, el)?.value.trim() || "", dig = (x) => x.replace(/\D/g, ""), list = [];
    if (v("pyGcNo") || v("pyGcName")) {
      const no = dig(v("pyGcNo")).replace(/^63(?=9\d{9}$)/, "0");
      if (!/^09\d{9}$/.test(no)) return { bad: ["pyGcNo", "Enter the GCash number: 11 digits, starting with 09."] };
      if (!v("pyGcName")) return { bad: ["pyGcName", "Enter the name on GCash."] };
      list.push({ p_kind: "gcash", p_number: no, p_holder: v("pyGcName"), p_bank: null });
    }
    if (v("pyBank") || v("pyBkNo") || v("pyBkName")) {
      const no = dig(v("pyBkNo"));
      if (!v("pyBank")) return { bad: ["pyBank", "Enter the bank."] };
      if (!/^\d{6,20}$/.test(no)) return { bad: ["pyBkNo", "Enter the bank account number: 6 to 20 digits."] };
      if (!v("pyBkName")) return { bad: ["pyBkName", "Enter the name on the bank account."] };
      list.push({ p_kind: "bank", p_number: no, p_holder: v("pyBkName"), p_bank: v("pyBank") });
    }
    return { list };
  }
  async function paySave(id, list) { for (const a of list) { const { error } = await sb.rpc("employee_pay_account_save", { p_employee: id, ...a }); if (error) return error; } return null; }
  function payAccountDialog(em, done, kind = "gcash", old = null) {
    const word = kind === "gcash" ? "GCash" : "Bank Account";
    const m = E.modal(`${old ? "Change" : "Add"} ${word}`, `<p class="muted">${esc(fullName(em))}. Withdrawals go to this account.</p><div class="py-g">${PAY_BOX[kind]}</div>`, `<button type="button" class="btn" data-x>Cancel</button><button type="button" class="btn primary" data-ok>${ic("check")} Save</button>`);
    if (old) Object.entries(kind === "gcash" ? { pyGcName: old.holder } : { pyBank: old.bank, pyBkName: old.holder }).forEach(([k, v]) => ($("#" + k, m.el).value = v || ""));
    $("[data-x]", m.el).onclick = m.close;
    $("[data-ok]", m.el).onclick = async (e) => {
      const b = e.currentTarget, r = payRead(m.el);
      if (r.bad || !r.list.length) { toast(r.bad?.[1] || "Enter the account.", true); $("#" + (r.bad?.[0] || (kind === "gcash" ? "pyGcNo" : "pyBank")), m.el).focus(); return; }
      b.disabled = true;
      const error = await paySave(em.id, r.list);
      if (error) { b.disabled = false; return fail(error, "Could not save the account"); }
      m.close(); toast("Saved."); done?.();
    };
  }
  // the two accounts of an employee in a box of the page (el stays hidden while the server has not 368)
  async function payBox(em, el) {
    const p = el && (await payAccounts(em.id)); if (!p || !el.isConnected) return;
    const row = (kind, icon, label, a) => `<div class="py-r">${ic(icon)}<span><small>${label}${a?.bank ? ` · ${esc(a.bank)}` : ""}</small>${a ? `<b>${esc(a.number)}</b><em>${esc(a.holder)}</em>` : `<b class="no">Not added</b>`}</span>${isAdmin() || !a ? `<button type="button" class="btn small" data-py="${kind}">${ic(a ? "edit" : "plus")} ${a ? "Change" : "Add"}</button>` : ""}</div>`;
    el.innerHTML = `<h4>GCash and Bank</h4>${p.error ? `<div class="muted">${esc(E.whyText(p.error))}</div>` : row("gcash", "device", "GCash", p.gcash) + row("bank", "building", "Bank", p.bank)}`; el.hidden = false;
    $$("[data-py]", el).forEach((b) => (b.onclick = () => payAccountDialog(em, () => payBox(em, el), b.dataset.py, p[b.dataset.py])));
  }

  // 3.99.922: RENEWAL in one press: the card works until the new one is made; its application opens (SQL 212)
  async function renewCard(em, card) {
    if (!(await E.confirmBox(`Renew card <b>${esc(E.eoShort(card.card_no))}</b> of <b>${esc(fullName(em))}</b>?<br><br>It works until the new card is ready. Is a detail new? Change it in Edit Profile, before the new card is printed.`, { title: "Renew ID Card", ok: "Renew" }))) return;
    const { error } = await sb.rpc("card_apply", { p_eoid: em.employee_no, p_name: `${em.first_name || ""} ${em.last_name || ""}`.trim(), p_kind: "renewal", p_reason: null, p_details: "", p_changes: null });
    if (error) return fail(error, error.code === "PGRST202" ? "Server update 212 is missing" : "Could not start the renewal");
    const { rows } = await apps({ p_employee: em.id }), a = rows.find((x) => !x.finished);
    location.hash = a ? "application/" + a.id : "applications";
  }

  // ---------- the list ----------
  // 3.99.922: one window for every new application: a new employee, or an employee of the list. The system knows from the
  // card what the employee needs: the first card, a renewal (30 days before the end) or a new card after the old one ended
  async function newApp() {
    const m = E.modal("New Application", `<button type="button" class="na-new" id="naNew">${ic("plus")}<span><b>New Employee</b><small>Fill in the 4 steps</small></span>${ic("next")}</button>
      <h4 class="na-h">Or choose an employee</h4><input type="search" id="raQ" placeholder="Search name or EOID" aria-label="Search employees" autocomplete="off"><div id="raRes">${busy()}</div>`), box = $("#raRes", m.el);
    $("#naNew", m.el).onclick = () => { m.close(); location.hash = "newemployee"; };
    const [em, cd, ap] = await Promise.all([sb.from("employees").select("*").neq("status", "terminated").order("first_name"), sb.from("employee_cards").select("*").order("issued_at", { ascending: false }), apps()]);
    if (!m.el.isConnected) return;
    if (em.error || cd.error) { box.innerHTML = `<div class="empty">${esc(E.whyText(em.error || cd.error))}</div>`; return; }
    const today = E.isoToday(), days = (d) => Math.round((Date.parse(d) - Date.parse(today)) / 864e5);
    // [word, colour, place in the list, what a press does]
    const list = (em.data || []).map((e) => {
      const last = (cd.data || []).find((c) => c.employee_id === e.id && c.ended_note !== "MADE BY MISTAKE · UNDONE"), use = (cd.data || []).find((c) => c.employee_id === e.id && c.status === "active" && c.valid_until >= today), open = ap.rows.find((a) => a.employee_id === e.id && !a.finished);
      const st = /^BLOCKED/.test(e.frozen_note || "") ? ["BLOCKED", "rejected", 5] : e.frozen_at ? ["FROZEN", "rejected", 4] : open ? [open.status, TONE[open.tone] || "pending", 2, "open"]
        : use && days(use.valid_until) <= 30 ? ["RENEW", "pending", 0, "renew"] : use ? ["CARD IN USE", "approved", 3] : [last ? "REAPPLY" : "FIRST CARD", "pending", 1, "start"];
      return { e, last, use, open, st };
    }).sort((a, b) => a.st[2] - b.st[2]);
    const draw = () => {
      const rows = list.filter((x) => E.finds([fullName(x.e), x.e.employee_no, x.last?.card_no], $("#raQ", m.el).value.trim())).slice(0, 60);
      box.innerHTML = rows.length ? `<div class="ap-list">${rows.map((x) => `<button type="button" class="ap-row ra-row" data-i="${list.indexOf(x)}"><span class="ap-who"><b>${esc(fullName(x.e))}</b><small>${esc([E.eoidNo(x.e.employee_no), x.use && `card until ${mdy(x.use.valid_until)}`].filter(Boolean).join(" · ") || "No card yet")}</small></span>${E.pill(x.st[1], x.st[0])}</button>`).join("")}</div>` : `<div class="empty">No employee found.</div>`;
      $$("[data-i]", box).forEach((b) => (b.onclick = async () => {
        const x = list[+b.dataset.i], go = x.st[3]; m.close();
        if (go === "open") { location.hash = "application/" + x.open.id; return; }
        if (go === "renew") return renewCard(x.e, x.use);
        if (go !== "start") { location.hash = "employee/" + x.e.id + "/card"; return; }
        const id = await startApp(x.e, { first: !x.last, lastType: x.last?.card_type || "" }); if (id) location.hash = "application/" + id;
      }));
    };
    $("#raQ", m.el).oninput = draw; draw();
  }
  const faces = (rows) => { const p = [...new Set(rows.map((r) => r.photo_path).filter(Boolean))]; return p.length ? E.signedMap(p).catch(() => new Map()) : Promise.resolve(new Map()); };
  const face = (url, name) => `<span class="ap-pic">${url ? `<img src="${esc(url)}" alt="" loading="lazy">` : `<span>${esc(String(name || "?").split(/\s+/).map((w) => w[0]).filter((_, i, l) => !i || i === l.length - 1).join(""))}</span>`}</span>`;
  // 3.99.922 (EMON HASAN: new design): the open applications stand in the column of their step, so what waits is seen at once; on
  // the phone the steps stand under each other and an empty one is left out. Finished ones are a list; the search looks in all
  V.applications = async () => {
    if (!isAdmin()) { location.hash = "employees"; return; }
    E.shell("applications", "Applications", `${E.empTabs("applications")}<section class="emd-bar"><label class="emd-q">${ic("search")}<input type="search" id="apQ" placeholder="Search name, application or card no" aria-label="Search applications" autocomplete="off"></label>
        <div class="seg" id="apF" role="group" aria-label="Show"><button type="button" class="on" data-f="open">Open</button><button type="button" data-f="done">Finished</button></div>
        <button type="button" class="btn primary" id="apNew">${ic("plus")} New Application</button></section><div id="apRes">${busy()}</div>`);
    $("#apNew").onclick = newApp;
    const here = E.stillHere(), { rows, error } = await apps();
    if (!here()) return;
    if (error) { $("#apRes").innerHTML = no344(error) ? NEED : `<div class="empty">${esc(E.whyText(error))}</div>`; return; }
    const pics = await faces(rows); if (!here()) return;
    const open = rows.filter((a) => !a.finished), done = rows.filter((a) => a.finished);
    let f = "open";
    const card = (a) => `<a class="ab-c ${esc(a.tone)}" href="#application/${esc(a.id)}">${face(pics.get(a.photo_path), a.name)}<span class="ap-who"><b>${esc(a.name)}</b><small>${esc(KIND[a.kind] || "")}</small></span><span class="ab-f">${statusPill(a)}<small>${esc(mdy(a.created_at))}</small></span></a>`;
    const line = (a) => `<a class="ap-row ${esc(a.tone)}" href="#application/${esc(a.id)}">${face(pics.get(a.photo_path), a.name)}
          <span class="ap-who"><b>${esc(a.name)}</b><small>${esc(KIND[a.kind] || "")} · <span class="mono">${esc(a.no)}</span></small></span>${stepBar(a, true, true)}
          <span class="ap-st">${statusPill(a)}<small>${esc(mdy(a.created_at))}</small></span></a>`;
    const draw = () => {
      const q = $("#apQ").value.trim(), list = q ? rows.filter((a) => E.finds([a.name, a.no, a.employee_no, a.card_no, a.position], q)) : f === "open" ? open : done;
      $$("#apF button").forEach((b) => { b.classList.toggle("on", b.dataset.f === f); b.textContent = b.dataset.f === "open" ? `Open ${open.length}` : `Finished ${done.length}`; b.onclick = () => { f = b.dataset.f; $("#apQ").value = ""; draw(); }; });
      $("#apRes").innerHTML = !list.length ? `<div class="empty">${q ? "No application matches." : f === "open" ? "No open application." : "No finished application yet."}</div>`
        : q || f === "done" ? `<div class="ap-list">${list.slice(0, 200).map(line).join("")}</div>`
        : `<div class="ab">${STEPS.map(([l, , i], n) => { const of = open.filter((a) => a.step === n + 1); return `<section class="ab-s${of.length ? "" : " none"}"><h3>${ic(i)} ${l}<b>${of.length}</b></h3>${of.map(card).join("") || `<p>None</p>`}</section>`; }).join("")}</div>`;
      E.setRecords(`Applications: ${list.length}`);
    };
    $("#apQ").oninput = draw; draw();
  };

  // ---------- one application ----------
  // what each status waits for: the title of the box and its line
  const NOW = {
    "FOR REVIEW": ["Review the application", "Print the form and let the employee sign it. Then press Verify."],
    "CHOOSE CARD": ["Choose the card", "The card type and months make the bill."],
    "TO PAY": ["Receive the payment", "Print the bill, then scan its QR code."],
    "BILL EXPIRED": ["The bill has expired", "Give 30 more days or change the card."],
    "PHOTO NEEDED": ["Add the photo", ""], "SIGNATURE NEEDED": ["Add the signature", ""], "ID NEEDED": ["Add the valid ID", ""],
    "TO VERIFY": ["Verify the employee", "Compare the details with the ID, photo and signature."],
    "MAKE CARD": ["Make the card", "You check it before it is printed."],
    "TO APPROVE": ["Approve the card", "Check the name, position, photo and signature."],
    "TO PRINT": ["Print the card", "Send it to the printer."], PRINTING: ["The card is at the printer", "Press Received when the card is in the office."],
    "TO RELEASE": ["Release the card", "Print the paper, let the employee sign it, then add it here."],
    RELEASED: ["Activate the card", "Scan the QR code on the back of the card."],
    ACTIVE: ["The card is active", ""], CANCELLED: ["Application cancelled", ""], REJECTED: ["Application rejected", ""], EXPIRED: ["The card has expired", ""], "ON HOLD": ["The card is on hold", ""], REPLACED: ["A newer card is in use", ""]
  };
  V.application = async (id) => {
    if (!isAdmin()) { location.hash = "employees"; return; }
    E.shell("application", "Application", busy());
    const here = E.stillHere(), { rows, error } = await apps({ p_id: id }), a = rows[0];
    if (!here()) return;
    if (!a) { $("#main").innerHTML = error && no344(error) ? NEED : error ? `<div class="empty">${esc(E.whyText(error))}</div>` : `<div class="empty">Application not found. <a href="#applications">Back</a></div>`; return; }
    const [{ data: em }, files, rq] = await Promise.all([sb.from("employees").select("*").eq("id", a.employee_id).maybeSingle(), E.attachmentsOf("employee", a.employee_id),
      a.request_id ? sb.from("card_reissue_requests").select("*").eq("id", a.request_id).maybeSingle().then((r) => r.data, () => null) : null]);
    if (!here()) return;
    if (!em) { $("#main").innerHTML = `<div class="empty">Employee not found. <a href="#applications">Back</a></div>`; return; }
    // 3.99.887: the page is drawn at once; the photo and the signature come into their boxes when they are in
    const pics = Promise.all([(async () => { const [url, on] = await Promise.all([em.photo_path ? E.signedUrl(em.photo_path, 900).catch(() => "") : "", savedOn(em.photo_path)]); return { url, on, path: em.photo_path }; })(),
      (async () => { const path = await E.empSignPath(em).catch(() => ""), [url, on] = await Promise.all([path ? E.empSignature(em, path).catch(() => "") : "", savedOn(path)]); return { url, on, path }; })()]);
    const again = () => { if (here()) V.application(id); };
    const ids = files.filter((f) => f.kind === "valid_id"), reqs = files.filter((f) => f.kind === "requirement");
    const self = em.profile_id && em.profile_id === S.profile.id, open = !a.finished, edit = open && a.step <= 3; // printed: nothing of the card changes any more
    const [title, say] = NOW[a.status] || [a.status, ""], line = say || a.cancel_note || "";
    const b = a.bill, btn = (act, icon, label, cls = "") => `<button type="button" class="btn ${cls}" data-act="${act}">${ic(icon)} ${label}</button>`;
    const acts = {
      "FOR REVIEW": btn("paper", "print", "Print Form") + btn("reject", "x", "Reject", "danger") + btn("review", "shield", "Verify", "primary"),
      "CHOOSE CARD": btn("card", "idcard", "Choose Card", "primary"),
      "TO PAY": btn("card", "idcard", "Change Card") + (b ? `<a class="btn primary" href="#collection/${esc(b.id)}">${ic("receipt")} Open Bill</a>` : ""),
      "BILL EXPIRED": btn("card", "idcard", "Change Card") + btn("days", "clock", "30 More Days", "primary"),
      "TO VERIFY": btn("verify", "check", "Verify", "primary"),
      "MAKE CARD": btn("proof", "idcard", "Make Card", "primary"),
      "TO APPROVE": `<a class="btn" href="#editemployee/${esc(em.id)}">${ic("edit")} Edit Details</a>` + btn("proofok", "check", "Approve", "primary")
    }[a.status] || "";
    // 3.99.856: the ID and the requirements are uploaded while applying (steps 1 and 2). From the proof on they are not shown
    // here (asked by EMON HASAN); the files stay in the employee's Information tab
    const papers = open && a.step <= 2;
    const way = (what, up, cam, icon) => (edit ? `<div class="cp-b"><button type="button" class="btn small" data-cp="${what}" data-way="upload">${ic("upload")} ${up}</button><button type="button" class="btn small" data-cp="${what}" data-way="camera">${ic(icon)} ${cam}</button></div>` : "");
    const ok = (yes, path = "") => `<em class="cp-ok ${yes ? "yes" : ""}">${yes ? `${ic("check")} ${/_captured\./.test(path) ? "CAPTURED" : "ADDED"}` : "NEEDED"}</em>`;
    const dated = (at) => (at ? `<span class="cp-d">${ic("lock")} ${esc(manilaDay(at))}</span>` : "");
    const fact = (l, v) => (v ? `<div><small>${l}</small><b>${esc(v)}</b></div>` : "");
    const day = (v) => mdy(v);
    // the five steps under each other, each with what happened in it, when and by whom (the history of the application)
    const ev = (l, at, by, html = "") => (at ? `<span>${l ? `<em>${l}</em> ` : ""}${esc(day(at))}${by ? ` · ${esc(by)}` : ""}${html}</span>` : ""), at = a.tone === "ok" ? 6 : a.step;
    const acted = [b ? `<span><a href="#collection/${esc(b.id)}">${b.status === "paid" ? "Receipt" : "Bill"} ${esc(b.no)}</a> · PHP ${peso(b.amount)}</span>${b.status === "paid" ? ev("", b.paid_on) : ev("Pay before", b.pay_by)}` : "", ev("", a.verified_at, a.verified_by), ev("", a.proof_at, a.proof_by),
      ev("Sent to print", a.printing_at) + ev("At the office", a.received_at), ev("Released", a.collected_at) + ev("Activated", a.activated_at, a.activated_by)];
    const line5 = `<ol class="ax-t${a.tone === "bad" ? " bad" : ""}">${STEPS.map(([todo, past, icon], i) => { const n = i + 1, s = n < at ? "done" : n === at ? "now" : "";
      return `<li class="${s}"${s === "now" ? ' aria-current="step"' : ""}><i>${ic(s === "done" ? "check" : s === "now" && a.tone === "bad" ? "x" : icon)}</i><div><b>${s === "done" ? past : todo}</b>${acted[i] || (s === "now" ? `<span>${a.tone === "bad" ? "Stopped" : "Now"}</span>` : "")}</div></li>`; }).join("")}</ol>`;
    $(".band h1").textContent = `Application › ${a.no}`;
    $("#main").innerHTML = `<div class="ax"><section class="ap-head"><div class="ap-top">${face("", a.name)}<div class="ap-who"><small>${esc(KIND[a.kind] || "")}${a.reason && a.kind === "reissue" ? ` · ${esc(a.reason)}` : ""}</small><h2>${esc(a.name)}</h2><span>${esc([a.position, a.office].filter(Boolean).join(" · ").toUpperCase())}</span></div>${statusPill(a)}</div><div class="ax-bar">${stepBar(a, true, true)}</div></section>
      <aside class="ax-side"><article><h4>Steps</h4>${line5}<p class="ax-by">${ev("Applied", a.created_at, a.created_by)}${ev("Cancelled", a.cancelled_at, a.cancelled_by)}</p></article>
        <article><h4>ID Card</h4><div class="ap-facts">${fact("Card", a.card_type ? TYPE[a.card_type] : "")}${fact("Valid For", MONTHS[a.valid_months])}${fact("Card No", a.card_no ? E.eoShort(a.card_no) : "")}${fact("Valid Until", day(a.valid_until))}</div>${a.card_type ? "" : `<p class="muted">Not chosen yet.</p>`}</article>
        <article class="py" id="apPay" hidden></article>
        <article><h4>Details${edit ? `<a href="#editemployee/${esc(em.id)}">${ic("edit")} Edit</a>` : ""}</h4><div class="ap-facts">${fact("Date of Birth", day(em.date_of_birth))}${fact("Phone", em.phone)}${fact("Government ID", em.id_type)}${fact("ID No", em.id_number)}${fact("Blood Group", em.blood_group)}${fact("Date Hired", day(em.date_hired))}${fact("Emergency Contact", em.emergency_name)}${fact("Emergency Phone", em.emergency_phone)}</div></article></aside>
      <div class="ax-main"><section class="ap-now ${esc(a.tone)}"><div class="ap-do"><div>${a.finished ? "" : `<small>STEP ${a.step} OF 5</small>`}<h3>${esc(title)}</h3>${line ? `<p>${esc(line)}</p>` : ""}${a.card_id && a.step === 5 && a.valid_until ? `<p class="ap-lock">${ic("lock")} ${esc(E.eoShort(a.card_no))} · VALID UNTIL ${esc(day(a.valid_until))}</p>` : ""}</div><div class="btnrow">${acts}</div></div>
        ${rq && a.status === "FOR REVIEW" ? E.cardChanges(rq, em) : ""}<div id="apCard"></div></section>
      <section class="cps two">
        <article class="cp"><h4>Photo <span id="cpPhotoOk"></span></h4><div class="cp-v pic" id="cpPhoto"><span class="spin sm"></span></div>${way("photo", "Upload", "Take Photo", "camera")}</article>
        <article class="cp"><h4>Signature <span id="cpSignOk"></span></h4><div class="cp-v" id="cpSign"><span class="spin sm"></span></div>${self ? (edit ? `<div class="cp-b"><a class="btn small" href="#profile">${ic("edit")} Change in My Profile</a></div>` : "") : way("signature", "Upload", "Sign Here", "edit")}</article>
        ${papers ? `<article class="cp"><h4>Valid ID ${ok(ids.length)}</h4><div class="cp-f">${E.filesHtml(ids, "No ID yet.", (f) => dated(f.created_at))}</div>${way("valid_id", "Upload", "Take Photo", "camera")}</article>
        <article class="cp"><h4>Requirements <em class="cp-ok">${reqs.length || ""}</em></h4><div class="cp-f">${E.filesHtml(reqs, "No requirements yet.", (f) => dated(f.created_at))}</div><select id="apType" aria-label="Type of requirement">${E.DOC_TYPES.map((t) => `<option>${esc(t)}</option>`).join("")}</select>${way("requirement", "Upload", "Take Photo", "camera")}</article>` : ""}</section></div></div>
      <div class="btnrow rec-foot"><a class="btn" href="#employee/${esc(em.id)}">${ic("user")} Employee</a><button type="button" class="btn" data-act="paper">${ic("print")} Application Form</button>${open && a.step <= 3 && a.status !== "FOR REVIEW" ? btn("cancel", "x", "Cancel Application", "danger") : ""}${E.closeBtns("#applications")}</div>`;
    if (!self || S.mainDirector) payBox(em, $("#apPay"));
    pics.then(([p, s]) => {
      if (!here() || !$("#cpPhoto")) return;
      for (const [at, x, name, icon] of [["Photo", p, "Photo", "user"], ["Sign", s, "Signature", "edit"]]) {
        $(`#cp${at}Ok`).outerHTML = ok(x.url, x.path || "");
        $(`#cp${at}`).innerHTML = x.url ? `<img src="${esc(x.url)}" alt="${name} of ${esc(a.name)}">${dated(x.on)}` : ic(icon);
      }
      if (p.url) $(".ap-head .ap-pic").outerHTML = face(p.url, a.name);
    });
    E.bindFiles($("#main"));
    // the card itself, from the proof on: its picture and the buttons of the steps after it
    if (a.card_id && (open || a.status === "ACTIVE")) E.idCardTab(em, $("#apCard"), again, { app: a });
    const call = async (el, rpc, args, done, text) => {
      el.disabled = true; const { error: er } = await sb.rpc(rpc, args);
      if (er) { el.disabled = false; return bad(er, text); }
      toast(done); again();
    };
    const start = async (opts) => { if (await startApp(em, { lastType: a.card_type || "", lastMonths: a.valid_months || 0, first: a.kind === "new", ...opts })) again(); };
    const DO = {
      review: () => E.cardDecide(rq, "approve", em, again), reject: () => E.cardDecide(rq, "reject", em, again), card: () => start({}),
      days: (el) => call(el, "application_start", { p_employee: em.id, p_type: a.card_type, p_months: a.valid_months }, `Bill ${b?.no || ""} can be paid for 30 more days.`, "Could not open the bill again"),
      verify: async (el) => {
        const news = em.approval_status === "pending" ? "<br><br>The employee is approved and the login opens." : "";
        if (await E.confirmBox(`The details of <b>${esc(a.name)}</b> match the ID, the photo and the signature?${news}`, { title: "Verify", ok: "Verify" })) call(el, "application_verify", { p_id: id }, "Verified.", "Could not verify");
      },
      proof: async (el) => { await call(el, "application_generate", { p_id: id }, "The card is made. Check both sides.", "Could not make the card"); E.eoidsReady?.(true); },
      proofok: (el) => call(el, "application_proof_ok", { p_id: id }, "Approved. Print the card.", "Could not approve the card"),
      cancel: async (el) => {
        let note = "";
        const yes = await E.confirmBox(`Cancel application <b>${esc(a.no)}</b> of <b>${esc(a.name)}</b>?<label class="ria-full" for="apWhy" style="margin-top:12px">Reason (optional)<textarea id="apWhy" rows="2" maxlength="300"></textarea></label>`,
          { title: "Cancel Application", ok: "Cancel Application", danger: true, validate: (x) => { note = $("#apWhy", x).value.trim(); return true; } });
        if (yes) call(el, "application_cancel", { p_id: id, p_note: note || null }, `Application ${a.no} cancelled.`, "Could not cancel");
      },
      paper: () => (rq ? E.printReissueApp(rq) : E.printEoidApp(em, "", a))
    };
    $$("[data-act]").forEach((x) => (x.onclick = () => DO[x.dataset.act](x)));
    $$("[data-cp]").forEach((x) => (x.onclick = async () => {
      const w = x.dataset.way, k = x.dataset.cp;
      if (k === "photo") return photoBy(w, em, again);
      if (k === "signature") return signBy(w, em, again);
      const type = k === "requirement" ? $("#apType").value : "", got = await papersBy(w, type || "Valid ID");
      if (!got.length) return;
      const n = await savePapers(em, k, got.map((file) => ({ file, type })));
      toast(n ? `${E.many(n, "file")} failed to upload.` : `${type || "Valid ID"} uploaded.`, n > 0); again();
    }));
    E.setRecords(`Application ${a.no}`);
  };

  // the latest application of an employee, on the profile: its steps and the way to it
  // (an open one: at the top; a finished one: in the ID Card tab, so it is shown once)
  async function appStrip(em, el, open = true) {
    const { rows, error } = await apps({ p_employee: em.id }), now = rows.find((x) => !x.finished), a = open ? now : rows[0];
    if (!el.isConnected) return now;
    if (!a || (!open && now)) { el.innerHTML = error && no344(error) ? NEED : ""; return now; }
    el.innerHTML = `<a class="ap-strip ${esc(a.tone)}" href="#application/${esc(a.id)}"><span class="ap-who"><small>APPLICATION <span class="mono">${esc(a.no)}</span></small><b>${esc(a.status)}</b></span>${stepBar(a, true, true)}<span class="btn small primary">Open</span></a>`;
    return now;
  }
  // My Profile: the employee sees the steps of the own open application
  async function myApplication(el) {
    const { data: a } = await sb.rpc("my_application");
    if (a) a.status = SAY[a.status] || a.status; // the same words as the office
    if (!a || a.finished || !el?.isConnected) return;
    el.innerHTML = `<section class="ap-strip ap-mine ${esc(a.tone)}"><span class="ap-who"><small>MY APPLICATION <span class="mono">${esc(a.no)}</span></small><b>${esc(a.status)}</b></span>${stepBar(a)}</section>`;
  }
  // ---------- 3.99.862: BLOCK (SQL 352): a record with the reason, what was done and the proof; the Director's approval applies it ----------
  // The same window and record for every kind of person: { src: "employee", id, name, after }
  const BLOCK_WHY = { employee: [["THEFT", "lock"], ["FRAUD OR FAKE PAPERS", "doc"], ["VIOLENCE OR THREAT", "x"], ["CARD MISUSED", "idcard"], ["LEFT WITHOUT NOTICE", "clock"], ["OTHER", "edit"]],
    customer: [["DID NOT PAY", "wallet"], ["FAKE PAYMENT", "receipt"], ["FRAUD OR FAKE PAPERS", "doc"], ["VIOLENCE OR THREAT", "x"], ["ASKED TO CLOSE", "user"], ["OTHER", "edit"]] };
  // 3.99.863: a customer's block is a CLOSED ACCOUNT on the blacklist (SQL 353): the same record, in its own words
  const BLOCK_SAY = { employee: { title: "Block", act: "Block", lift: "Unblock", card: "CARD", record: "Blocklist Record", liftBy: "UNBLOCKED BY" },
    customer: { title: "Close Account · Blacklist", act: "Close Account", lift: "Make Active Again", card: "ACCOUNT NO", record: "Blacklist Record", liftBy: "MADE ACTIVE AGAIN BY" } };
  const BLOCK_ST = { waiting: ["pending", "WAITING FOR APPROVAL"], applied: ["rejected", "BLOCKED"], rejected: ["draft", "NOT APPROVED"], lifted: ["approved", "UNBLOCKED"] };
  const blockSt = (b) => (b.src === "customer" && { applied: ["closed", "CLOSED"], lifted: ["approved", "ACTIVE AGAIN"] }[b.status]) || BLOCK_ST[b.status] || BLOCK_ST.waiting;
  const no352 = (e) => /block_(file|decide|list)|PGRST202/.test(`${e?.code} ${e?.message}`);
  const blockBad = (error, text) => (error.code === "AUTH_CANCELLED" ? null : no352(error) && error.code === "PGRST202" ? toast("Server update 352 is missing.", true) : fail(error, text));
  function blockWindow({ src = "employee", id, name, after }) {
    const say = BLOCK_SAY[src], m = E.modal(say.title, `<div class="bk-form"><h3>${esc(name)}</h3>
        <div class="ria-reasons" role="radiogroup" aria-label="Reason">${BLOCK_WHY[src].map(([r, i]) => `<label class="ria-r"><input type="radio" name="bkWhy" value="${r}"><span>${ic(i)}<b>${r}</b></span></label>`).join("")}</div>
        <label for="bkText">What happened</label><textarea id="bkText" rows="4" maxlength="2000" placeholder="What was done, when and where"></textarea>
        ${E.fileField("bkFiles", "Proof and Documents", 'multiple accept="image/*,application/pdf"')}</div>`,
      `<button type="button" class="btn" data-x>Back</button><button type="button" class="btn danger" data-ok>${ic("lock")} ${isAdmin() ? say.act : "Send for Approval"}</button>`);
    $("[data-x]", m.el).onclick = m.close;
    $("[data-ok]", m.el).onclick = async (ev) => {
      const why = $("input[name=bkWhy]:checked", m.el)?.value || "", text = $("#bkText", m.el).value.trim(), files = Array.from($("#bkFiles", m.el).files || []), b = ev.currentTarget;
      if (!why) return toast("Choose the reason.", true);
      if (text.length < 10) return toast("Write what happened.", true);
      if (!files.length) return toast("Add the proof.", true);
      b.disabled = true;
      const { data: rec, error } = await sb.rpc("block_file", { p_src: src, p_id: id, p_reason: why, p_details: text });
      if (error) { b.disabled = false; return blockBad(error, "Could not save"); }
      const failed = await E.uploadRecords("block", rec, "proof", files, `PROOF - ${name}`);
      m.close();
      if (failed) toast(`${failed} file${failed === 1 ? "" : "s"} could not be uploaded. Add the proof again.`, true);
      if (isAdmin() && failed < files.length) await blockDecide({ id: rec, src, person: name }, "approve"); else if (!failed) toast("Sent to the Director.");
      after?.();
    };
  }
  // approve (applied at once), reject or unblock. true: saved
  async function blockDecide(b, act) {
    let note = "";
    if (act !== "approve" && !(await E.confirmBox(`${act === "unblock" ? b.src === "customer" ? `Make the account of <b>${esc(b.person)}</b> active again? The record stays.` : `Unblock <b>${esc(b.person)}</b>?${b.src === "employee" ? " The sign in works again. The old card stays cancelled, so the employee must reapply." : ""}` : `Reject the block of <b>${esc(b.person)}</b>?`}<label class="ria-full" for="bkNote" style="margin-top:12px">Reason${act === "unblock" ? "" : " (optional)"}<textarea id="bkNote" rows="2" maxlength="300"></textarea></label>`,
      { title: act === "unblock" ? BLOCK_SAY[b.src].lift : "Reject", ok: act === "unblock" ? BLOCK_SAY[b.src].lift : "Reject", danger: act !== "unblock", validate: (el) => { note = $("#bkNote", el)?.value.trim() || ""; if (act === "unblock" && !note) { toast("Write the reason.", true); return false; } return true; } }))) return false;
    const { data, error } = await sb.rpc("block_decide", { p_id: b.id, p_action: act, p_note: note || null });
    if (error) { blockBad(error, "Not saved"); return false; }
    if (!data?.ok) { toast(data?.why || "Not saved.", true); return !!data?.gone; }
    toast(act === "reject" ? "Not approved." : b.src === "customer" ? `The account of ${b.person} is ${act === "approve" ? "closed" : "active again"}.` : `${b.person} is ${act === "approve" ? "blocked" : "unblocked"}.`);
    E.todoItems?.(true); E.refreshNotifications?.();
    return true;
  }
  const blockLine = (l, who, at, note) => (at ? `<div><small>${l}</small><b>${esc(String(who || "").toUpperCase())}</b><span>${esc(E.dateTime(at))}${note ? ` · ${esc(note)}` : ""}</span></div>` : "");
  async function blockCard(b) {
    const files = await E.attachmentsOf("block", b.id), [tone, label] = blockSt(b), say = BLOCK_SAY[b.src], boss = isAdmin();
    return `<article class="bk ${esc(b.status)}" data-bk="${esc(b.id)}"><header><span class="mono">${esc(b.no)}</span>${E.pill(tone, label)}</header>
      <h4>${esc(b.reason)}</h4><p>${esc(b.details)}</p>${E.filesHtml(files, "No proof yet.")}
      <div class="bk-by">${b.card_no ? `<div><small>${say.card}</small><b class="mono">${esc(b.card_no)}</b></div>` : ""}${blockLine("FILED BY", b.filed_by_name, b.created_at)}${blockLine(b.status === "rejected" ? "REJECTED BY" : "APPROVED BY", b.decided_by_name, b.decided_at, b.decision_note)}${blockLine(say.liftBy, b.lifted_by_name, b.lifted_at, b.lift_note)}</div>
      ${b.status === "waiting" ? `<div class="btnrow">${boss ? `<button type="button" class="btn ok" data-act="approve"${files.length ? "" : " disabled"}>${ic("check")} Approve</button><button type="button" class="btn danger" data-act="reject">${ic("x")} Reject</button>` : ""}<label class="btn">${ic("upload")} Add Proof<input type="file" data-add multiple accept="image/*,application/pdf" data-save-now hidden></label></div>`
        : b.status === "applied" && boss ? `<div class="btnrow"><button type="button" class="btn" data-act="unblock">${ic("rotate")} ${say.lift}</button></div>` : ""}</article>`;
  }
  function blockBind(root, list, after) {
    E.bindFiles(root);
    $$("[data-bk]", root).forEach((el) => {
      const b = list.find((x) => x.id === el.dataset.bk);
      $$("[data-act]", el).forEach((x) => (x.onclick = async () => { x.disabled = true; const ok = await blockDecide(b, x.dataset.act); x.disabled = false; if (ok) after?.(); }));
      if ($("[data-add]", el)) $("[data-add]", el).onchange = async (e) => { const f = Array.from(e.target.files || []); if (f.length && (await E.uploadRecords("block", b.id, "proof", f, `PROOF - ${b.person}`)) < f.length) after?.(); };
    });
  }
  // the records of one person, under the top of the page
  async function blockRecords(id, before, after) {
    const { data } = await Promise.resolve(sb.rpc("block_list", { p_person: id })).catch(() => ({}));
    if (!Array.isArray(data) || !data.length) return;
    const html = (await Promise.all(data.map(blockCard))).join("");
    if (!before?.isConnected) return;
    before.insertAdjacentHTML("afterend", `<section class="window bk-w"><div class="wtitle">${BLOCK_SAY[data[0].src].record}</div><div class="wbody">${html}</div></section>`);
    blockBind(before.nextElementSibling, data, after);
  }
  // one record in a window (Requests)
  async function blockOpen(b, after) {
    const m = E.modal(b.person, `<div class="bk-one">${busy()}</div>`, `<a class="btn" href="#${esc(b.src)}/${esc(b.src_id)}" data-x>Open Profile</a><button type="button" class="btn" data-x>Close</button>`);
    $$("[data-x]", m.el).forEach((x) => x.addEventListener("click", () => m.close()));
    const draw = async () => { $(".bk-one", m.el).innerHTML = await blockCard(b); blockBind($(".bk-one", m.el), [b], async () => {
      const { data } = await sb.rpc("block_list", { p_person: b.src_id }).then((r) => r, () => ({})), now = (data || []).find((x) => x.id === b.id);
      if (now && now.status === "waiting") { b = now; return draw(); }
      m.close(); after?.();
    }); };
    await draw();
  }
  // a record as a row of the Requests list
  const blockRequest = (b) => ({ kind: "block", label: "Block", block: b, id: b.id, no: b.no, at: b.created_at, person: b.person, what: b.reason, details: [["Proof", b.files ? `${b.files} file${b.files === 1 ? "" : "s"}` : "NONE"], ["Filed by", b.filed_by_name]],
    status: b.status, decided_at: b.lifted_at || b.decided_at, decided_by: b.lifted_by_name || b.decided_by_name });
  // the figures at the top of the employee pages: one panel, the same on every page
  const figures = (list) => `<section class="figs">${list.filter(Boolean).map(([l, v, sub, tone, href]) => `<${href ? `a href="${href}"` : "div"} class="fig ${tone || ""}"><small>${l}</small><b>${v}</b><span>${sub || ""}</span></${href ? "a" : "div"}>`).join("")}</section>`;

  Object.assign(E, { blockWindow, blockRecords, blockOpen, blockRequest, applicationList: apps, appStepBar: stepBar, appStrip, myApplication, startApp, renewCard, payAccounts, payAccountDialog, payBox, payRead, paySave, PAY_BOX, askWay, paperPicker, savePapers, figures, appPill: statusPill });
})();
