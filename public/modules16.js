/* EMON OVERRUNS - 3.80: DEVICE LOGIN (A NEW DEVICE WAITS FOR APPROVAL)
   The device a login uses is registered automatically (the first device, and every device already in use for the first
   days after the update). A sign in on a NEW device waits on "NEW DEVICE - WAITING FOR APPROVAL" until EMON HASAN approves
   it on Settings > Login & Access (EMON HASAN's own new device: from his other device). The server gives a login's data only
   to its approved device (085_devices.sql). SQL 322: each person has ONE trusted device; it opens the other ones with a code
   or a QR code, for 1 month. The trusted one is approved by EMON HASAN on a printed request. */
(() => {
  const E = window.EO;
  const V = (window.EO_VIEWS = window.EO_VIEWS || {});
  const { sb, S, C, esc, $, $$, isAdmin, toast, fail, ic, busy } = E;

  const ST = { approved: ["approved", "APPROVED"], pending: ["pending", "WAITING FOR APPROVAL"], blocked: ["rejected", "BLOCKED"], removed: ["closed", "REMOVED"] };
  const pill = (s) => E.pill(...(ST[s] || ST.removed));
  const missing = (e) => /device_check|device_decide|user_devices|does not exist|schema cache|PGRST202|PGRST205|42883|42P01/.test(`${e?.message || ""} ${e?.code || ""}`);

  // the device's name, from the browser: e.g. IPAD · SAFARI (HOME SCREEN APP)
  function deviceName() {
    const ua = navigator.userAgent || "";
    const ipad = /iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
    const os = ipad ? "iPad" : /iPhone/.test(ua) ? "iPhone" : /Android/.test(ua) ? (/Mobile/.test(ua) ? "Android Phone" : "Android Tablet")
      : /Windows/.test(ua) ? "Windows PC" : /CrOS/.test(ua) ? "Chromebook" : /Mac OS X|Macintosh/.test(ua) ? "Mac" : /Linux/.test(ua) ? "Linux PC" : "Device";
    const br = window.EOApp || window.EOAndroid ? "EMON OVERRUNS ONE App" : /EdgA?\/|EdgiOS/.test(ua) ? "Edge" : /SamsungBrowser/.test(ua) ? "Samsung Internet" : /CriOS|Chrome\//.test(ua) ? "Chrome"
      : /FxiOS|Firefox\//.test(ua) ? "Firefox" : /Safari\//.test(ua) ? "Safari" : "Browser";
    let app = false;
    try { app = matchMedia("(display-mode: standalone)").matches || navigator.standalone === true; } catch { /* old browser */ }
    return `${os} · ${br}${app && !window.EOApp && !window.EOAndroid ? " (Home Screen App)" : ""}`.toUpperCase();
  }

  // ---------- the gate after signing in (before the agreements) ----------
  let checking = null, poll = null;
  const deviceAsk = async () => { await E.placeReady; return sb.rpc("device_check", { p_device: E.deviceId, p_name: deviceName() }); };
  async function deviceGate() {
    if (!S.session || !S.profile) return false;
    if (S.profile.status !== "active") return true; // applicants: no company data
    // checked again every 5 minutes while in use (a device removed or blocked meanwhile shows the gate)
    if (S.deviceOk === S.profile.id && Date.now() - (S.deviceAt || 0) < 300000) return true;
    if ($(".dev-ov")) return false;
    // 3.99.694: a device approved before is checked again IN THE BACKGROUND (the page opens at once; a removed or blocked
    // device still gets the gate when the answer comes)
    const before = S.deviceOk === S.profile.id;
    if (checking) return before || checking;
    checking = (async () => {
      const first = await E.earlyOf("device"); // 3.99.887: asked together with the profile
      const { data, error } = first?.data?.status === "approved" ? first : await deviceAsk();
      if (error) {
        if (missing(error)) { S.deviceOk = S.profile.id; S.deviceAt = Date.now() + 864e5; return true; } // the server has not 085 yet
        if (S.deviceOk === S.profile.id) return true; // a re-check that failed (e.g. no internet): the page stays
        show({ error: error.message });
        return false;
      }
      if (data?.status === "approved") { S.deviceOk = S.profile.id; S.deviceAt = Date.now(); S.deviceInfo = data; setTimeout(lookForAsks, 1500); return true; }
      S.deviceOk = null;
      const h = await sb.rpc("device_hold"); // SQL 320: why it is stopped, and if the person can open it here
      // SQL 322: the trusted device is asked at once (no answer from the server: it has not 322 yet, the page is as before)
      const a = data?.status === "pending" && !h.data?.why ? await sb.rpc("device_ask", { p_send: true }) : {};
      show({ ...data, hold: h.data || {}, ask: a.data || null });
      return false;
    })().finally(() => { checking = null; });
    return before || checking;
  }
  // SQL 320: the words of the reasons the server writes
  const reason = (w) => { const c = /^NEW COUNTRY ([A-Z0-9]{2})$/.exec(w || ""); return c ? `a new country (${countryName(c[1])})` : /TOR/.test(w || "") ? "a hidden network" : String(w || "").toLowerCase(); };
  const countryName = (c) => { try { return new Intl.DisplayNames(["en"], { type: "region" }).of(c) || c; } catch { return c; } };
  // SQL 333: the code of the person's authenticator app, or a recovery code: a stopped login or a new device only
  function otpStep(ov, hold, opened) {
    const box = $("#dvOtp", ov);
    if (!box) return;
    let words = false; // a recovery code is asked instead
    const say = (t, bad) => { const el = $("#dvOtpSay", ov); el.textContent = t || ""; el.classList.toggle("bad", !!bad); };
    const draw = () => {
      box.innerHTML = `<form id="dvOtpF"><label class="fl" for="dvOtpIn">${words ? "Recovery code" : "Code from your authenticator app"}</label>
          <input type="text" id="dvOtpIn" class="otp${words ? " otp-rec" : ""}" ${words ? `autocapitalize="characters" autocomplete="off" maxlength="12" placeholder="XXXXX-XXXXX"` : `inputmode="numeric" autocomplete="one-time-code" maxlength="6" placeholder="••••••"`}>
          <button type="submit" class="btn primary">${ic("check")} Confirm</button></form>
        <button type="button" class="linkbtn" id="dvOtpRec">${words ? "Use the App Code" : "I Lost My App: Use a Recovery Code"}</button><p class="dev-say" id="dvOtpSay" role="status"></p>`;
      $("#dvOtpRec", ov).onclick = () => { words = !words; draw(); $("#dvOtpIn", ov).focus(); };
      $("#dvOtpF", ov).onsubmit = async (e) => {
        e.preventDefault();
        const code = $("#dvOtpIn", ov).value.replace(/[^A-Za-z0-9]/g, ""), b = $("button", e.target);
        if (code.length !== (words ? 10 : 6)) return say(words ? "Type the 10 letters and numbers of one recovery code." : "Type the 6 numbers your app shows now.", true);
        b.disabled = true;
        const { data, error } = await sb.rpc("device_otp", { p_code: code });
        if (data?.status === "approved") return opened();
        if (!ov.isConnected) return;
        b.disabled = false; $("#dvOtpIn", ov).value = "";
        if (data?.face) { hold.onFace?.(); $("#dvOtpF", ov).hidden = $("#dvOtpRec", ov).hidden = true; }
        say(error?.message || data?.error || "Not confirmed.", true);
      };
    };
    draw();
  }
  // the confirm step: Face ID or fingerprint, or a code sent to the email; after 3 failed tries only Face ID
  function confirmStep(ov, hold, opened) {
    const box = $("#dvConfirm", ov), email = S.session?.user?.email || "";
    if (!box) return;
    let sent = 0, face = !!hold.face;
    const canFace = E.pkOk();
    const say = (t, bad) => { const el = $("#dvSay", ov); el.textContent = t || ""; el.classList.toggle("bad", !!bad); };
    const confirm = async () => {
      const { data, error } = await sb.rpc("device_confirm");
      if (data?.status === "approved") { opened(); return true; }
      if (data?.face && !face) { face = true; draw(); return false; }
      say(error?.message || data?.error || "Not confirmed.", true);
      return false;
    };
    hold.onFace = () => { face = true; draw(); };
    const draw = () => {
      if (face && $("#dvOtp", ov)) { $("#dvOtp", ov).hidden = true; $("#dvOtp + .dev-or", ov).hidden = true; }
      box.innerHTML = `${canFace ? `<button type="button" class="btn ${hold.otp && !face ? "" : "primary"}" id="dvFace">${ic("key")} Face ID or Fingerprint</button>` : ""}
        ${face ? "" : `<button type="button" class="btn ${hold.otp || (canFace && hold.passkey) ? "" : "primary"}" id="dvMail">${ic("mail")} Email Me a Code</button>
        <form id="dvForm" hidden><label class="fl" for="dvCode">Code from the email</label><input type="text" id="dvCode" class="otp" inputmode="numeric" autocomplete="one-time-code" maxlength="10" placeholder="••••••">
          <button type="submit" class="btn primary">Confirm</button></form>`}
        <p class="dev-say" id="dvSay" role="status"></p>`;
      if (face) say(canFace && hold.passkey ? "3 tries failed. Now only your Face ID or fingerprint opens it, or EMON HASAN." : "3 tries failed. Ask EMON HASAN to open it, or wait 1 hour.", true);
      const f = $("#dvFace", ov), mail = $("#dvMail", ov), form = $("#dvForm", ov);
      if (f) f.onclick = async () => {
        f.disabled = true; say("Use your face, fingerprint or PIN in the window.");
        const r = await E.fingerprintCheck();
        if (!ov.isConnected) return;
        if (r.ok) await confirm(); else say(r.why, true);
        f.disabled = false;
      };
      if (mail) mail.onclick = async () => {
        mail.disabled = true;
        const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: location.origin });
        if (error) { mail.disabled = false; return say(/rate|seconds|too many/i.test(error.message) ? "Wait 1 minute, then press it again." : error.message, true); }
        sent++; form.hidden = false; $("#dvCode", ov).focus(); say(`We sent a code to ${email}. Look in Spam too.`);
        if (sent < 3) setTimeout(() => { if (mail.isConnected) { mail.disabled = false; mail.innerHTML = `${ic("mail")} Send Again`; } }, 60000);
      };
      if (form) form.onsubmit = async (e) => {
        e.preventDefault();
        const token = $("#dvCode", ov).value.replace(/\D/g, ""), b = $("button", form);
        if (token.length < 6) return say("Type the code from the email.", true);
        b.disabled = true;
        S.resetting = true; // the page stays while the code signs in again
        const { error } = await sb.auth.verifyOtp({ email, token, type: "recovery" });
        S.resetting = false;
        if (!ov.isConnected) return;
        await confirm(); // a wrong code too: the server counts the tries
        if (error && !face && ov.isConnected) say("That code is wrong or too old. Send a new one.", true);
        if (b.isConnected) b.disabled = false;
      };
    };
    draw();
  }
  // ---------- SQL 322: THE NEW DEVICE: the code or the QR code of the trusted device, or a request for a new trusted device ----------
  const mmss = (s) => `${Math.floor(s / 3600) ? `${Math.floor(s / 3600)}:${String(Math.floor((s % 3600) / 60)).padStart(2, "0")}` : Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
  // counts down on el every second; done() at 0; it stops when the window closes
  function countdown(el, seconds, text, done) {
    const end = Date.now() + seconds * 1000;
    const tick = () => { const left = Math.max(0, Math.ceil((end - Date.now()) / 1000)); if (!el.isConnected) return clearInterval(t); el.textContent = text(mmss(left)); if (!left) { clearInterval(t); done?.(); } };
    const t = setInterval(tick, 1000); tick();
    return () => clearInterval(t);
  }
  function askStep(ov, first, opened) {
    const box = $("#dvAsk", ov);
    let a = first, stopCount = null;
    const say = (t, bad) => { const el = $("#dvAskSay", ov); if (!el) return; el.textContent = t || ""; el.classList.toggle("bad", !!bad); };
    const use = async (code) => {
      const { data, error } = await sb.rpc("device_use", { p_code: code });
      if (data?.status === "approved") { opened(); return; }
      say(error?.message || data?.error || "That code did not work.", true);
    };
    const wait = () => {
      const b = $("#dvResend", ov); if (!b) return;
      stopCount?.();
      if (a.wait > 0) { b.disabled = true; stopCount = countdown(b, a.wait, (t) => `Ask again in ${t}`, () => { b.disabled = false; b.textContent = "Ask Again"; }); }
      else { b.disabled = false; b.textContent = "Ask Again"; }
    };
    box.innerHTML = `<form id="dvUse"><label class="fl" for="dvPin">Code from your trusted device</label><input type="text" id="dvPin" class="otp" inputmode="numeric" autocomplete="one-time-code" maxlength="6" placeholder="••••••">
        <button type="submit" class="btn primary">${ic("check")} Open This Device</button></form>
      <div class="dev-or"><span>or</span></div>
      <button type="button" class="btn" id="dvScan">${ic("qr")} Scan the QR Code</button>
      <p class="dev-say" id="dvAskSay" role="status"></p>
      <button type="button" class="btn small" id="dvResend">Ask Again</button>`;
    wait();
    $("#dvUse", ov).onsubmit = async (e) => {
      e.preventDefault();
      const code = $("#dvPin", ov).value.replace(/\D/g, ""), b = $("button", e.target);
      if (code.length !== 6) return say("Type the 6 numbers from your trusted device.", true);
      b.disabled = true; await use(code); if (b.isConnected) b.disabled = false;
    };
    $("#dvScan", ov).onclick = () => E.scanDialog((text) => (/^EODEV:/.test(text) ? use(text) : say("That is not the QR code of your trusted device.", true)), { title: "Scan the QR Code", hint: "Point the camera at the QR code on your trusted device." });
    $("#dvResend", ov).onclick = async (e) => {
      e.currentTarget.disabled = true;
      const { data, error } = await sb.rpc("device_ask", { p_send: true });
      if (error) { say(error.message, true); return wait(); }
      a = data; wait(); say("Asked again. Press YES on your trusted device.");
    };
    return async () => { // the answer of the trusted device
      const { data } = await sb.rpc("device_ask", { p_send: false });
      if (data?.answer === "yes" && a.answer !== "yes" && ov.isConnected) say("Your trusted device said YES. Type its code now.");
      if (data) { a = { ...data, wait: a.wait }; }
    };
  }
  const REASONS = ["First trusted device", "Trusted device is lost", "Trusted device is broken", "I changed my device"];
  // the request for a trusted device: filled in on that device, printed, and given to EMON HASAN
  function requestForm(after) {
    const m = E.modal("Device Registration", `<p class="muted">Fill in, print, sign, and give it to EMON HASAN.</p>
      <form class="fields wide" id="trF"><label>This Device</label><b class="tr-dev">${esc(deviceName())}</b>
        <label for="trModel">Brand and Model</label><input type="text" id="trModel" maxlength="80" placeholder="SAMSUNG GALAXY A15" required>
        <label for="trSerial">Serial Number</label><input type="text" id="trSerial" maxlength="60" placeholder="Settings > About, or on the box" required>
        <label for="trPhone">Your Phone Number</label><input type="tel" id="trPhone" maxlength="40" placeholder="09XX XXX XXXX" required>
        <label for="trWhy">Reason</label><select id="trWhy">${REASONS.map((r) => `<option>${esc(r)}</option>`).join("")}</select></form>
      <p class="muted small">After approval, your old trusted device is signed out.</p>`,
      `<button type="button" class="btn" data-x>Cancel</button><button type="button" class="btn primary" id="trGo">${ic("print")} Send and Print</button>`);
    $("[data-x]", m.el).onclick = () => m.close();
    const go = async () => {
      if (!$("#trF", m.el).reportValidity()) return;
      const btn = $("#trGo", m.el); btn.disabled = true;
      const { data, error } = await sb.rpc("device_request", { p_data: { model: $("#trModel", m.el).value, serial: $("#trSerial", m.el).value, phone: $("#trPhone", m.el).value, reason: $("#trWhy", m.el).value,
        browser: (navigator.userAgent || "").slice(0, 300), screen: `${screen.width}x${screen.height}` } });
      if (error) { btn.disabled = false; return fail(error, "Could not send the request"); }
      m.close(); toast("Request sent. It is waiting for review."); requestPaper(data); after?.(data);
    };
    $("#trGo", m.el).onclick = go;
    $("#trF", m.el).onsubmit = (e) => { e.preventDefault(); go(); };
  }
  // 3.99.793: DEVICE REGISTRATION: the person, the device and the agreement record, one item on each line, and an empty
  // line: the employee signs it by hand. q: the person's own request (its TRX ID is on the paper); without it the paper of a
  // device that is trusted already (id: EMON HASAN prints it for anyone). SQL 329 gives the data only on a device that is open
  async function requestPaper(q, id = null) {
    const { data, error } = await sb.rpc("device_paper", { p_device: id }).then((r) => r, (e) => ({ error: e }));
    if (!data && !q) return fail(error, "Could not open the paper");
    const p = data?.person || { full_name: q.full_name, employee_no: q.employee_no, phone: q.data?.phone }, v = data?.device || {}, r = q || data?.request || {}, d = r.data || {}, a = data?.agreement, waits = !v.trusted || r.status === "waiting";
    const line = (k, x) => `<tr><th>${esc(k)}</th><td>${esc(String(x || "NOT GIVEN").toUpperCase())}</td></tr>`, sec = (h, rows) => `<div class="soa-sec"><h4>${h}</h4><table class="tr-tab">${rows.map(([k, x]) => line(k, x)).join("")}</table></div>`;
    // where the person is assigned: the store with its address, or the office
    const assigned = p.work_place && [...new Set([E.officeText(p.work_place), p.work_address || (/OFFICE/i.test(p.work_place) ? [].concat(C.company.address).join(", ") : "")].filter(Boolean))].join(", ");
    const place = (x) => [x?.place, x?.country].filter(Boolean).join(", "), l = a?.location;
    E.openPreview(`Device Registration ${p.full_name}`, [`${E.printHead("DEVICE REGISTRATION", q?.trx ? `<div class="soa-no"><small>TRX ID</small><b class="mono">${esc(q.trx)}</b></div>` : "")}
      ${sec("Employee", data ? [["Full Name", p.full_name], ["EOID", p.employee_no], ["Position", p.position], ["Mobile", p.phone || d.phone], ["Email", p.email], ["Address", p.address], ["Date Hired", p.date_hired && E.mdy(p.date_hired)], ["Assigned Address", assigned]]
        : [["Full Name", p.full_name], ["EOID", p.employee_no], ["Mobile", p.phone]])}
      ${sec("Device", [["Device", r.device_name || v.name], ["Brand and Model", d.model], ["Serial Number", d.serial], ["Browser", d.browser], ["Screen", d.screen], ["IP Address", r.ip || v.ip], ["Place", place(r) || place(v)],
        ...(r.asked_at ? [["Asked On", fmt(r.asked_at)], ["Reason", d.reason]] : []), ...(waits ? [["Status", "WAITING FOR REVIEW"]] : [["Added On", fmt(v.decided_at || v.first_seen)], ["Approved By", v.decided_by_name || v.how]])])}
      ${data ? sec("Agreement Record", a ? [["Agreement No", a.no], ["Version", a.terms_version], ["Name Typed", a.typed_name], ["Agreed On", fmt(a.accepted_at)], ["Device", a.device], ["IP Address", a.ip], ["Location", l?.status === "allowed" ? `${l.lat}, ${l.lng} (within ${l.accuracy_m} m)` : ""]] : [["Agreement", "NOT AGREED YET"]]) : ""}
      <p class="tr-note">This is my one trusted device. It is mine, it has a screen lock, and I tell the office at once if it is lost. What is done with it and my login is my act. The data above is true.</p>
      <div class="tr-sign one"><div><i></i><b>${esc(p.full_name)}</b><small>SIGNATURE OVER FULL NAME</small></div></div>`], { date: r.asked_at || v.decided_at || v.first_seen, trx: q?.trx || "", headNo: ["DEVICE REGISTRATION NO", v.no] });
  }
  // ---------- SQL 322: THE TRUSTED DEVICE: "Are you signing in on a new device?", then the code and the QR code ----------
  function codeWin(c, title) {
    const m = E.modal(title, `<div class="dc-win" id="dcW"></div>`, `<button type="button" class="btn" id="dcNew">New Code</button><span class="grow"></span><button type="button" class="btn primary" data-x>Done</button>`, { cls: "dc-modal" });
    const draw = (x) => {
      $("#dcW", m.el).innerHTML = `<p>Type or scan this on the new device.</p><b class="dc-code">${esc(x.code.slice(0, 3))} ${esc(x.code.slice(3))}</b><canvas class="dc-qr" aria-label="QR code for the new device"></canvas><span class="dc-time"></span><small class="muted">Works one time. Never share it.</small>`;
      E.drawQr($(".dc-qr", m.el), x.qr);
      const t = $(".dc-time", m.el);
      countdown(t, x.seconds, (s) => `Works for ${s}`, () => { $("#dcW", m.el).classList.add("off"); t.textContent = "This code has ended. Press New Code."; });
      $("#dcW", m.el).classList.remove("off");
    };
    $("[data-x]", m.el).onclick = () => { m.close(); if (location.hash === "#profile") devicesBox(); };
    $("#dcNew", m.el).onclick = async (e) => {
      const b = e.currentTarget; b.disabled = true;
      const { data, error } = await sb.rpc("device_code"); b.disabled = false;
      if (error) return fail(error, "Could not make a code"); draw(data);
    };
    draw(c);
  }
  // the trusted device opens another device: My Devices > Add a Device, and New Device QR on the dashboard
  async function addDevice(b) {
    b.disabled = true; const r = await sb.rpc("device_code"); b.disabled = false;
    if (r.error) return fail(r.error, "Could not make a code");
    codeWin(r.data, "Add a Device");
  }
  E.addDevice = addDevice;
  const asked = new Set(); // a question closed without an answer is not shown again on this page
  let lookAt = 0;
  async function lookForAsks() {
    if (!S.deviceInfo?.trusted || S.deviceOk !== S.profile?.id || document.hidden || $(".dev-ov") || Date.now() - lookAt < 5000) return;
    lookAt = Date.now();
    const { data } = await sb.rpc("device_asks");
    const q = (data || []).find((x) => !asked.has(x.id));
    if (q && !$(".dev-ov")) askWin(q);
  }
  function askWin(q) {
    const ov = document.createElement("div");
    ov.className = "dev-ov ask-ov";
    ov.innerHTML = `<div class="legal-win dev-win" role="alertdialog" aria-modal="true" aria-labelledby="aqT">
      <div class="legal-head">${E.logoHtml("lg-logo")}<div><b id="aqT">ARE YOU SIGNING IN ON A NEW DEVICE?</b><small>${esc(E.APP)} · Trusted Device</small></div></div>
      <div class="dev-body"><div class="dev-ic">${ic("device")}</div><div class="dev-name"><small>NEW DEVICE</small><b>${esc(q.name || "UNKNOWN DEVICE")}</b></div>
        <p>${[[q.place, q.country].filter(Boolean).join(", "), q.ip && `IP ${q.ip}`, fmt(q.at)].filter(Boolean).map(esc).join(" · ")}</p>
        <small class="muted">Not you? Press NO: the device is blocked.</small></div>
      <div class="legal-foot"><div class="btnrow ask-btns"><button type="button" class="btn danger" id="aqNo">${ic("x")} No, Block It</button><button type="button" class="btn primary" id="aqYes">${ic("check")} Yes, It Is Me</button></div></div></div>`;
    document.body.appendChild(ov);
    const answer = async (yes) => {
      $$("button", ov).forEach((b) => (b.disabled = true));
      const { data, error } = await sb.rpc("device_answer", { p_id: q.id, p_yes: yes });
      if (error) { $$("button", ov).forEach((b) => (b.disabled = false)); return fail(error, "Could not answer"); }
      asked.add(q.id); ov.remove(); E.refreshNotifications?.();
      if (data?.old) return toast("Too late. Ask again on the new device.");
      if (yes) return codeWin(data, "New Device Code");
      toast("Blocked. EMON HASAN is told now.");
      if (await E.confirmBox("Somebody knows your password. Change it now?", { title: "Change Password", ok: "Change Password" })) E.changePassword();
    };
    $("#aqNo", ov).onclick = () => answer(false);
    $("#aqYes", ov).onclick = () => answer(true);
  }
  document.addEventListener("portal-notifications-changed", () => lookForAsks());
  document.addEventListener("visibilitychange", () => lookForAsks());
  addEventListener("hashchange", () => lookForAsks());
  setInterval(lookForAsks, 20000);

  // ---------- SQL 322: MY PROFILE > MY DEVICES ----------
  const DS = { approved: ["approved", "ACTIVE"], expired: ["pending", "EXPIRED"], pending: ["pending", "WAITING"], stopped: ["rejected", "STOPPED"], blocked: ["rejected", "BLOCKED"] };
  async function devicesBox() {
    const box = $("#mpDev"); if (!box) return;
    const { data, error } = await sb.rpc("my_devices");
    if (!box.isConnected) return;
    if (error || !data) { box.hidden = true; if ($("#mpDevH")) $("#mpDevH").hidden = true; return; } // before SQL 322
    if ($("#mpDevH")) $("#mpDevH").hidden = false;
    const q = data.request;
    box.hidden = false;
    box.innerHTML = `<div class="md-list">${data.devices.map((d) => `<div class="dev-row ${d.trusted ? "md-trust" : ""}">${ic(d.trusted ? "shield" : "device")}<div><b>${esc(d.name || "UNKNOWN DEVICE")}</b>
        <small>${d.trusted ? E.pill("approved", "TRUSTED") : ""}${d.trusted && d.status === "approved" ? "" : pill2(d.status)}${d.here ? ` <span class="pill active">THIS DEVICE</span>` : ""} last used ${esc(ago(d.last))}${d.trusted ? " · no end" : d.ends ? ` · ${d.status === "expired" ? "ended" : "until"} ${esc(E.mdy(String(d.ends).slice(0, 10)))}` : ""}</small></div>
        ${d.trusted && d.status === "approved" ? `<button type="button" class="btn small ico" data-mp="${esc(d.id)}" title="Print the registration" aria-label="Print the registration">${ic("print")}</button>` : ""}${d.here ? "" : `<button type="button" class="btn small ico" data-md="${esc(d.id)}" title="Remove" aria-label="Remove ${esc(d.name || "device")}">${ic("trash")}</button>`}</div>`).join("")}</div>
      ${q ? `<div class="la-wait">${ic("clock")}<span><b>TRUSTED DEVICE REQUEST</b> ${esc(q.device_name)}<small>WAITING FOR REVIEW · ${esc(fmt(q.asked_at))}</small></span><button type="button" class="btn small" id="mdPrint">${ic("print")} Print</button></div>` : ""}
      <div class="btnrow">${data.trusted_here ? `<button type="button" class="btn primary" id="mdAdd">${ic("plus")} Add a Device</button>` : data.list ? `<button type="button" class="btn" id="mdTrust">${ic("shield")} Make This My Trusted Device</button>` : ""}</div>
      <small class="muted">Your trusted device opens your other devices, for 1 month each.</small>`;
    if ($("#mdAdd")) $("#mdAdd").onclick = (e) => addDevice(e.currentTarget);
    if ($("#mdTrust")) $("#mdTrust").onclick = () => requestForm(devicesBox);
    if ($("#mdPrint")) $("#mdPrint").onclick = () => requestPaper(q);
    $$("[data-mp]", box).forEach((b) => (b.onclick = () => requestPaper(null, b.dataset.mp)));
    $$("[data-md]", box).forEach((b) => (b.onclick = async () => {
      if (!(await E.confirmBox("Remove this device? It is signed out and must be opened again.", { ok: "Remove", danger: true }))) return;
      const r = await sb.rpc("device_decide", { p_id: b.dataset.md, p_action: "remove" });
      if (r.error) return fail(r.error, "Could not remove it");
      toast("Device removed."); devicesBox();
    }));
  }
  // ---------- SQL 333: MY PROFILE > AUTHENTICATOR APP (the 6-digit code; asked only at a stopped login or on a new device) ----------
  // the login password or the fingerprint, given to the server together with what is asked: run(password) > { ok, why, ... }
  const withPassword = (title, say, button, run) => new Promise((resolve) => {
    let out = null;
    const m = E.modal(title, `<form class="vp" id="opF"><span class="vp-ic">${ic("lock")}</span><p>${say}</p>
        <input type="password" autocomplete="current-password" id="opIn" class="vp-in vp-pw" placeholder="Login password" aria-label="Login password">
        ${E.fpButton("opFp")}<div id="opMsg" class="vp-msg" role="status"></div></form>`,
      `<button type="button" class="btn" data-x>Cancel</button><button type="submit" form="opF" class="btn primary" id="opGo">${ic("check")} ${button}</button>`, { cls: "vp-modal", onClose: () => resolve(out) });
    const msg = (t) => { $("#opMsg", m.el).textContent = t; };
    const send = async (pin) => {
      $("#opGo", m.el).disabled = true; msg("");
      const { data, error } = await run(pin);
      if (!m.el.isConnected) return;
      $("#opGo", m.el).disabled = false; $("#opIn", m.el).value = "";
      if (error || !data?.ok) return msg(error?.message || data?.why || "Not confirmed.");
      out = data; m.close();
    };
    $("[data-x]", m.el).onclick = () => m.close();
    $("#opF", m.el).onsubmit = (e) => { e.preventDefault(); const a = $("#opIn", m.el).value; if (a) send(a); else msg("Type your login password."); };
    const fp = $("#opFp", m.el);
    if (fp) fp.onclick = async () => { fp.disabled = true; msg("Touch the fingerprint reader…"); const f = await E.fingerprintCheck(); fp.disabled = false; if (f.ok) send(""); else msg(f.why); };
    setTimeout(() => $("#opIn", m.el)?.focus(), 60);
  });
  // 3.99.906 (SQL 363): WHO ARE YOU: the own 6-digit passcode, or without one the login password or the fingerprint. The server
  // checks it together with what is asked: run(passcode or null, password) > { data: { ok, why }, error }
  E.verifyMe = async (title, run) => {
    const byPassword = () => withPassword(title, "Enter your <b>login password</b>.", "Verify", (pin) => run(null, pin));
    const st = await Promise.resolve(sb.rpc("passcode_state")).then((r) => r.data, () => null);
    if (!st?.on) return byPassword();
    const how = await new Promise((resolve) => {
      let out = null;
      const m = E.modal(title, `<div class="pc-pad me-pad"><p class="me-say" role="status">Enter Your Passcode</p><div class="pc-box"></div></div>`,
        `<button type="button" class="btn" data-x>Cancel</button><button type="button" class="btn" data-pw>${ic("key")} Use Password</button>`, { cls: "vp-modal", onClose: () => resolve(out) });
      const say = (t, bad) => { const p = $(".me-say", m.el); if (p) { p.textContent = t; p.classList.toggle("bad", !!bad); } };
      $("[data-x]", m.el).onclick = () => m.close();
      $("[data-pw]", m.el).onclick = () => { out = "password"; m.close(); };
      E.passPad($(".pc-box", m.el), async (code) => {
        say("Checking…");
        const { data, error } = await Promise.resolve(run(code, null)).catch((e) => ({ error: e }));
        if (!m.el.isConnected) { if (data?.ok) out = data; return true; }
        if (data?.ok) { out = data; m.close(); return true; }
        if (data?.password) { toast(data.why, true); out = "password"; m.close(); return false; }
        say(error ? E.whyText(error) : data?.why || "Not confirmed.", true);
        return false;
      });
    });
    return how === "password" ? byPassword() : how;
  };
  const copy = (text, done) => navigator.clipboard?.writeText(text).then(() => toast(done), () => toast("Could not copy. Write it down.", true));
  function codesWin(codes) {
    const m = E.modal("Recovery Codes", `<div class="otp-win"><p>Lost your phone? One of these codes opens your login. Each works <b>one time</b>. Keep them away from your phone. They are shown only now.</p>
        <ul class="otp-codes">${codes.map((c) => `<li>${esc(c)}</li>`).join("")}</ul></div>`,
      `<button type="button" class="btn" id="ocCopy">${ic("copy")} Copy</button><span class="grow"></span><button type="button" class="btn primary" data-x>I Saved Them</button>`, { cls: "dc-modal", onClose: () => otpBox() });
    $("#ocCopy", m.el).onclick = () => copy(codes.join("\n"), "Recovery codes copied.");
    $("[data-x]", m.el).onclick = () => m.close();
  }
  async function otpLink() {
    const k = await withPassword("Link Authenticator App", "Enter your <b>login password</b>.", "Next", (p) => sb.rpc("otp_start", { p_pin: p }));
    if (!k) return;
    const phone = !window.EOAndroid && !window.EOApp && matchMedia("(pointer: coarse)").matches; // the app is on this same phone: opened by a link
    const m = E.modal("Link Authenticator App", `<div class="otp-win"><p><b>1.</b> Open <b>Google Authenticator</b> or <b>Microsoft Authenticator</b>, press <b>+</b> and scan this.</p>
        <canvas class="dc-qr" aria-label="QR code for the authenticator app"></canvas>
        ${phone ? `<a class="btn" href="${esc(k.uri)}">${ic("key")} Open in My Authenticator App</a>` : ""}
        <div class="otp-key"><small>Or type this key in the app</small><b>${esc(k.key.match(/.{1,4}/g).join(" "))}</b><button type="button" class="btn small ico" id="olCopy" title="Copy the key" aria-label="Copy the key">${ic("copy")}</button></div>
        <form id="olF"><label for="olIn"><b>2.</b> Type the 6-digit code the app shows.</label><input type="text" id="olIn" class="otp" inputmode="numeric" autocomplete="one-time-code" maxlength="6" placeholder="••••••"></form>
        <div class="vp-msg" id="olMsg" role="status"></div></div>`,
      `<button type="button" class="btn" data-x>Cancel</button><button type="submit" form="olF" class="btn primary" id="olGo">${ic("check")} Link</button>`, { cls: "dc-modal" });
    E.drawQr($(".dc-qr", m.el), k.uri);
    $("#olCopy", m.el).onclick = () => copy(k.key, "Key copied.");
    $("[data-x]", m.el).onclick = () => m.close();
    $("#olF", m.el).onsubmit = async (e) => {
      e.preventDefault();
      const code = $("#olIn", m.el).value.replace(/\D/g, ""), msg = (t) => { $("#olMsg", m.el).textContent = t; };
      if (code.length !== 6) return msg("Type the 6 numbers the app shows now.");
      $("#olGo", m.el).disabled = true;
      const { data, error } = await sb.rpc("otp_link", { p_code: code });
      $("#olGo", m.el).disabled = false;
      if (error || !data?.ok) { $("#olIn", m.el).value = ""; return msg(error?.message || data?.why || "Not linked. Try again."); }
      m.close(); toast("Authenticator app linked."); codesWin(data.codes);
    };
  }
  async function otpBox() {
    const box = $("#mpOtp"); if (!box) return;
    const { data, error } = await sb.rpc("otp_state");
    if (!box.isConnected) return;
    box.hidden = !!error || !data; // before SQL 333
    if (box.hidden) return;
    box.innerHTML = `<span class="pin-ic">${ic("shield")}</span><div class="pin-m"><b>Authenticator App ${data.on ? E.pill("approved", "ON") : E.pill("closed", "OFF")}</b>
        <small>${data.on ? `Linked ${esc(fmt(data.since))} · ${esc(E.many(data.codes, "recovery code"))} left` : "A 6-digit code from your phone. Asked only when a login is suspicious or on a new device. Use it to get back in by yourself."}</small></div>
      <div class="pin-act">${data.on ? `<button type="button" class="btn" id="moCodes">${ic("key")} New Recovery Codes</button><button type="button" class="btn" id="moNew">${ic("device")} Change App</button><button type="button" class="btn danger" id="moOff">${ic("trash")} Remove</button>`
        : `<button type="button" class="btn primary" id="moNew">${ic("plus")} Link App</button>`}</div>`;
    $("#moNew").onclick = otpLink;
    if ($("#moCodes")) $("#moCodes").onclick = async () => { const r = await withPassword("New Recovery Codes", "Your old recovery codes stop working.", "Make New Codes", (p) => sb.rpc("otp_codes", { p_pin: p })); if (r) codesWin(r.codes); };
    if ($("#moOff")) $("#moOff").onclick = async () => { if (await withPassword("Remove Authenticator App", "A suspicious login then asks for your Face ID or an email code only.", "Remove", (p) => sb.rpc("otp_remove", { p_pin: p }))) { toast("Authenticator app removed."); otpBox(); } };
  }
  // ---------- SQL 338: MY PROFILE > PASSCODE (6 numbers, asked after the ID card is scanned) ----------
  const easy = (c) => /^(\d)\1{5}$|^(\d\d)\2\2$|^(\d{3})\3$/.test(c) || "01234567890123".includes(c) || "98765432109876".includes(c);
  function passcodeSet(say = "") {
    let first = "";
    const m = E.modal("Passcode", `<div class="pc-win"><b class="pc-title" id="pcT">Choose 6 Numbers</b><div class="pc-pad" id="pcPad"></div><div class="vp-msg" id="pcMsg" role="status">${esc(say)}</div></div>`,
      `<button type="button" class="btn" data-x>Cancel</button>`, { cls: "vp-modal" });
    const step = (t, why) => { $("#pcT", m.el).textContent = t; $("#pcMsg", m.el).textContent = why; };
    $("[data-x]", m.el).onclick = () => m.close();
    E.passPad($("#pcPad", m.el), async (c) => {
      if (!first) {
        if (easy(c)) { step("Choose 6 Numbers", "This passcode is too easy to guess. Choose another one."); return false; }
        first = c; step("Type It Again", ""); return true;
      }
      if (c !== first) { first = ""; step("Choose 6 Numbers", "The two passcodes were not the same. Start again."); return false; }
      m.close();
      const r = await withPassword("Save Passcode", "Enter your <b>login password</b>.", "Save", async (p) => { const a = await sb.rpc("passcode_set", { p_code: c, p_pin: p }); return a.data?.weak ? { data: { ...a.data, ok: true } } : a; });
      if (r?.weak) passcodeSet(r.why);
      else if (r) { toast("Passcode saved."); passcodeBox(); }
      return true;
    });
  }
  async function passcodeBox() {
    const box = $("#mpCode"); if (!box) return;
    const { data, error } = await sb.rpc("passcode_state");
    if (!box.isConnected) return;
    box.hidden = !!error || !data; // before SQL 338
    if (box.hidden) return;
    box.innerHTML = `<span class="pin-ic">${ic("lock")}</span><div class="pin-m"><b>Passcode ${data.on ? E.pill("approved", "ON") : E.pill("closed", "OFF")}</b>
        <small>${data.on ? `Set ${esc(fmt(data.since))} · asked after your ID card is scanned.` : "6 numbers, asked after your ID card is scanned, in place of your password."}</small></div>
      <div class="pin-act"><button type="button" class="btn ${data.on ? "" : "primary"}" id="pcNew">${ic("key")} ${data.on ? "Change" : "Set Passcode"}</button>${data.on ? `<button type="button" class="btn danger" id="pcOff">${ic("trash")} Remove</button>` : ""}</div>`;
    $("#pcNew").onclick = () => passcodeSet();
    if ($("#pcOff")) $("#pcOff").onclick = async () => {
      if (!(await E.confirmBox("Remove your passcode? Your password is then asked after your ID card is scanned.", { ok: "Remove", danger: true }))) return;
      const r = await sb.rpc("passcode_remove");
      if (r.error) return fail(r.error, "Could not remove it");
      toast("Passcode removed."); passcodeBox();
    };
  }
  const pill2 = (s) => E.pill(...(DS[s] || ["closed", "REMOVED"]));

  function show(d) {
    clearInterval(poll);
    const ask = d.ask && d.status === "pending" ? d.ask : null, open322 = !!ask?.trusted, need322 = !!ask && !ask.trusted && ask.list;
    const hold = d.hold || {}, self = !!hold.self && d.status === "pending", otp = !!hold.otp && !hold.face && d.status === "pending", stopped = /^STOPPED: /.test(hold.how || "") && !hold.why ? hold.how.slice(9) : "";
    const blocked = d.status === "blocked", admin = !!d.admin, old = d.status === "removed"; // old: another device took its place
    const ov = document.createElement("div");
    ov.className = "dev-ov";
    ov.innerHTML = `<div class="legal-win dev-win" role="dialog" aria-modal="true" aria-labelledby="dvTitle">
      <div class="legal-head">${E.logoHtml("lg-logo")}<div><b id="dvTitle">${d.error ? "THIS DEVICE COULD NOT BE CHECKED" : blocked ? "THIS DEVICE IS BLOCKED" : hold.why ? "LOGIN STOPPED — CONFIRM IT IS YOU" : old ? "YOU USE ANOTHER DEVICE NOW" : open322 ? "NEW DEVICE: USE YOUR TRUSTED DEVICE" : need322 ? "NEW DEVICE: ASK FOR A TRUSTED DEVICE" : "NEW DEVICE — WAITING FOR APPROVAL"}</b><small>${esc(E.APP)} · Device Login</small></div></div>
      <div class="dev-body">
        <div class="dev-ic ${blocked || d.error ? "bad" : ""}">${ic(blocked ? "x" : d.error ? "globe" : "device")}</div>
        <div class="dev-name"><small>THIS DEVICE</small><b>${esc(d.name || deviceName())}</b></div>
        ${d.error ? `<p>${esc(d.error)}</p><p>Check the internet connection and press <b>Check Again</b>.</p>`
          : blocked ? `<p>${stopped ? `This device was stopped: <b>${esc(reason(stopped))}</b>.` : "EMON HASAN blocked this device."} It cannot open EMON OVERRUNS ONE. Use your approved device, or ask EMON HASAN.</p>`
          : old ? `<p>Your new trusted device was approved, so this one is signed out.</p><p>To use this device again, sign out and sign in here. Your trusted device opens it.</p>`
          : hold.why ? `<p>This login came from <b>${esc(reason(hold.why))}</b>. Confirm it is you to open EMON OVERRUNS ONE.</p><p>Not you? Sign out, then change your password.</p>`
          : open322 ? `<p>${hold.how === "EXPIRED AFTER 1 MONTH" ? "The month of this device has ended. " : ""}We asked your trusted device <b>${esc(ask.trusted)}</b>. Press <b>YES</b> there. Then type its code here, or scan its QR code.</p><div class="dev-confirm" id="dvAsk"></div>`
          : need322 ? (ask.request ? `<p>Your request is <b>WAITING FOR REVIEW</b>. Give the printed paper to EMON HASAN.</p>` : `<p>You have <b>no trusted device</b>. Ask for one with a printed request.</p>`)
          : `<p>You signed in on a <b>new device</b>. It must be approved first.</p>
             <p>${admin ? "Approve it from your <b>other device</b> in <b>Settings &gt; Login &amp; Access</b>" + (self ? ", or confirm here that it is you." : ". It opens here by itself.") : "<b>EMON HASAN</b> is told now. It opens here after approval."}</p>`}
        ${otp ? `${ask ? `<div class="dev-or"><span>or use your own app</span></div>` : ""}<div class="dev-confirm" id="dvOtp"></div>` : ""}
        ${self ? `${ask || otp ? `<div class="dev-or"><span>or</span></div>` : ""}<div class="dev-confirm" id="dvConfirm"></div>` : ""}
        ${ask?.list && (open322 || need322) ? `<div class="btnrow dev-req">${ask.request ? `<button type="button" class="btn" id="dvPaper">${ic("print")} Print My Request</button>` : ""}<button type="button" class="btn ${need322 && !ask.request ? "primary" : "small"}" id="dvReq">${open322 ? "I Do Not Have My Trusted Device" : ask.request ? "Fill It In Again" : "Ask for a Trusted Device"}</button></div>` : ""}
        <small class="muted">Signed in as ${esc(S.profile?.full_name || S.profile?.email || "")}.</small>
      </div>
      <div class="legal-foot"><div class="btnrow"><button type="button" class="btn" id="dvOut">${ic("out")} Sign Out</button>
        ${blocked || old ? "" : `<button type="button" class="btn ${self ? "" : "primary"}" id="dvAgain">${ic("check")} Check Again</button>`}</div></div></div>`;
    document.body.appendChild(ov);
    const close = () => { clearInterval(poll); ov.remove(); };
    const open = (data) => { close(); S.deviceOk = S.profile?.id; S.deviceAt = Date.now(); S.deviceInfo = data; toast("This device is approved."); S.profile = null; E.route(); }; // read again: the server gives the names only now
    otpStep(ov, hold, () => open({ status: "approved" }));
    if (self) confirmStep(ov, hold, () => open({ status: "approved" }));
    const seen = open322 ? askStep(ov, ask, () => open({ status: "approved" })) : null;
    if ($("#dvPaper", ov)) $("#dvPaper", ov).onclick = () => requestPaper(ask.request);
    if ($("#dvReq", ov)) $("#dvReq", ov).onclick = () => requestForm((q) => { close(); show({ ...d, ask: { ...ask, request: q } }); });
    const again = async (quiet) => {
      const btn = $("#dvAgain", ov);
      if (btn) btn.disabled = true;
      const { data, error } = await sb.rpc("device_check", { p_device: E.deviceId, p_name: deviceName() });
      if (btn) btn.disabled = false;
      if (!ov.isConnected) return;
      if (!error && data?.status === "approved") return open(data);
      if (!error && data?.status === "blocked" && !blocked) { close(); show(data); return; }
      if (quiet && seen) seen();
      if (!quiet) toast(error ? error.message : "Not approved yet. Please wait.", !!error);
    };
    $("#dvOut", ov).onclick = async () => { close(); S.deviceOk = null; await sb.auth.signOut({ scope: "local" }); };
    if ($("#dvAgain", ov)) $("#dvAgain", ov).onclick = () => again(false);
    if (!blocked && !old) poll = setInterval(() => (ov.isConnected && !document.hidden ? again(true) : null), open322 ? 6000 : 15000);
  }

  // ---------- SQL 270: DAY OFF: a day off or no work place = the portal stays closed (asked again every 2 minutes) ----------
  let dayAsk = null;
  async function workdayGate() {
    if (!S.profile || S.profile.status !== "active" || isAdmin()) return true;
    if ($(".day-ov")) return false;
    if (S.workday?.who === S.profile.id && Date.now() - S.workday.at < 120000) return true;
    const before = S.workday?.who === S.profile.id;
    dayAsk ||= (async () => {
      const { data, error } = (!before && (await E.earlyOf("workday"))) || await sb.rpc("my_workday");
      if (error) { // before SQL 270, or no internet: the server still checks every record
        S.workday = { ok: true, who: S.profile?.id, at: missing(error) || /my_workday/.test(error.message || "") ? Date.now() + 864e5 : Date.now() };
        return true;
      }
      const cover = data?.cover?.outlet_id, was = S.workday?.cover?.outlet_id;
      // SQL 359: a day off: the day off page and Messages stay open, nothing else
      const off = data?.ok === false && data.reason === "off" && data.off?.until ? data.off : null, wasOff = S.dayOff?.until;
      if (off) {
        S.dayOff = off; S.workday = { ok: false, who: S.profile?.id, at: Date.now() };
        if (before && wasOff !== off.until) { E.closePreview?.(); $$(".modal, .loc-ov").forEach((x) => x.remove()); setTimeout(() => E.route(), 0); }
        return true;
      }
      S.dayOff = null;
      if (data?.ok === false) { S.workday = null; showDayOff(data.reason); if (before) setTimeout(() => E.route(), 0); return false; } // already open: the page behind is cleared
      S.workday = { ...data, who: S.profile?.id, at: Date.now() };
      if (before && (cover !== was || wasOff)) setTimeout(() => E.route(), 0); // the shop of the day changed while the portal is open
      return true;
    })().finally(() => { dayAsk = null; });
    return before || dayAsk;
  }
  function showDayOff(reason) {
    const off = reason === "off", ov = document.createElement("div");
    ov.className = "dev-ov day-ov";
    ov.innerHTML = `<div class="legal-win dev-win" role="dialog" aria-modal="true" aria-labelledby="dayT">
      <div class="legal-head">${E.logoHtml("lg-logo")}<div><b id="dayT">${off ? "DAY OFF TODAY" : "NO WORKPLACE"}</b><small>${esc(E.APP)}</small></div></div>
      <div class="dev-body"><div class="dev-ic">${ic(off ? "clock" : "building")}</div>
        <p>${off ? "You do not work today. EMON OVERRUNS ONE opens again on your next work day." : "You have no workplace now. EMON OVERRUNS ONE opens when EMON HASAN assigns you to one."}</p>
        <small class="muted">Signed in as ${esc(S.profile?.full_name || S.profile?.email || "")}.</small></div>
      <div class="legal-foot"><div class="btnrow"><button type="button" class="btn" id="dayOut">${ic("out")} Sign Out</button><button type="button" class="btn primary" id="dayAgain">${ic("check")} Check Again</button></div></div></div>`;
    document.body.appendChild(ov);
    $("#dayOut", ov).onclick = async () => { ov.remove(); await sb.auth.signOut({ scope: "local" }); };
    $("#dayAgain", ov).onclick = async (e) => {
      const b = e.currentTarget; b.disabled = true;
      const { data } = await sb.rpc("my_workday"); b.disabled = false;
      if (data?.ok) { ov.remove(); E.route(); } else toast(off ? "Today is still your day off." : "No workplace yet.");
    };
  }

  // ---------- SQL 270: SETTINGS > LOGIN & ACCESS: one page for the login, the menu access and the device of each person ----------
  // (it was three: Logins, Devices, and the Access tab of the employee). #logins/<employee or login id> opens one person.
  const fmt = (t) => (t ? E.dateTime(t) : "");
  const ago = (t) => { if (!t) return "never"; const m = Math.round((Date.now() - new Date(t)) / 60000); return m < 2 ? "now" : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} hr ago` : E.mdy(String(t).slice(0, 10)); };
  const nameOf = (x) => String((x.emp && E.fullName(x.emp)) || x.p?.full_name || x.p?.email || "").toUpperCase();
  // SQL 320: THE LOGIN RECORD: every sign in, wrong password and block, with the IP address, the place and the device. It is
  // only read here: the server lets nobody change or delete it, and there is no download.
  const EV = { started: "RECORD STARTED", signed_in: "SIGNED IN", new_ip: "NEW IP ADDRESS", wrong_password: "WRONG PASSWORD", blocked: "BLOCKED", opened: "OPENED", closed: "DEVICE CLOSED", not_confirmed: "NOT CONFIRMED", history_opened: "WORK HISTORY OPENED",
    device_asked: "ASKED THE TRUSTED DEVICE", device_yes: "SAID YES TO A NEW DEVICE", device_no: "SAID NO TO A NEW DEVICE", device_code_wrong: "WRONG DEVICE CODE", trust_asked: "TRUSTED DEVICE REQUEST", trusted: "TRUSTED DEVICE",
    otp_on: "AUTHENTICATOR APP LINKED", otp_off: "AUTHENTICATOR APP REMOVED", otp_codes: "NEW RECOVERY CODES", passcode_on: "PASSCODE SAVED", passcode_off: "PASSCODE REMOVED",
    nfc_used: "NFC CARD USED", nfc_login: "SIGNED IN WITH NFC", nfc_match: "NFC MATCH OK", nfc_authorized: "AUTHORIZED WITH NFC", nfc_revoked: "NFC REVOKED", nfc_unknown: "UNKNOWN NFC CARD", nfc_copy: "COPIED NFC CARD", nfc_written: "NEW NFC WRITTEN", nfc_old: "OLD NFC REFUSED" };
  E.loginEvents = EV;
  const dayOf = (t) => new Date(+new Date(t) + 288e5).toISOString().slice(0, 10); // the day in Manila
  const logRow = (x, who) => `<a class="lr-row ${x.suspicious ? "bad" : ""}" href="#tracking/logins/${dayOf(x.at)}" title="Show this day on the map"><b>${esc(EV[x.event] || x.event)}</b><time>${esc(fmt(x.at))}</time>
    ${who ? `<span class="lr-who">${esc(x.person || "UNKNOWN LOGIN")}</span>` : ""}${x.note ? `<span>${esc(x.note)}</span>` : ""}
    <small>${[x.device_name, [x.place, x.country].filter(Boolean).join(", "), x.ip && `IP ${x.ip}`].filter(Boolean).map(esc).join(" · ")}</small></a>`;
  // 3.99.792: the login record on paper, as it is saved; without the keys of the device and of the login
  E.printLogins = (rows, sub) => E.printLog("Login History", sub, rows, (x) => ({ at: x.at, warn: x.suspicious, by: x.person || "unknown login", area: `login_log.${x.event}`, say: x.note, vals: { device: x.device_name, place: [x.place, x.country].filter(Boolean).join(", "), ip: x.ip } }));
  E.loginRecord = (userId, name) => {
    const m = E.modal(`Login History${name ? ` · ${name}` : ""}`, `<div class="seg" id="lrF"><button type="button" class="on" data-f="">All</button><button type="button" data-f="1">Suspicious</button><button type="button" data-f="nfc">NFC</button></div><div class="btnrow log-row">${E.logBtn("lrPrint")}</div>
      <div class="lr-list" id="lrList">${busy()}</div><button type="button" class="btn" id="lrMore" hidden>Show More</button>`, `<span class="muted small">Nobody can change or delete this record.</span><span class="grow"></span><button type="button" class="btn" data-x>Close</button>`, { wide: true });
    let rows = [], f = "", run = 0;
    const load = async (more) => {
      const mine = ++run, last = more && rows[rows.length - 1];
      let q = sb.from("login_log").select("*").order("id", { ascending: false }).limit(50);
      if (userId) q = q.eq("user_id", userId);
      if (f === "nfc") q = q.like("event", "nfc%"); else if (f) q = q.eq("suspicious", true);
      if (last) q = q.lt("id", last.id);
      const { data, error } = await q;
      if (mine !== run || !m.el.isConnected) return;
      if (error) { $("#lrList", m.el).innerHTML = `<div class="empty">The login record is not on the server yet (SQL 320).</div>`; return; }
      rows = more ? rows.concat(data) : data;
      $("#lrList", m.el).innerHTML = rows.length ? rows.map((x) => logRow(x, !userId)).join("") : `<div class="empty">Nothing here yet.</div>`;
      $$("#lrList a", m.el).forEach((a) => (a.onclick = () => m.close()));
      $("#lrMore", m.el).hidden = data.length < 50;
    };
    $("[data-x]", m.el).onclick = () => m.close();
    $("#lrMore", m.el).onclick = () => load(true);
    if ($("#lrPrint", m.el)) $("#lrPrint", m.el).onclick = () => E.printLogins(rows, [name, { 1: "Suspicious", nfc: "NFC" }[f]].filter(Boolean).join(" · "));
    $$("[data-f]", m.el).forEach((b) => (b.onclick = () => { $$("[data-f]", m.el).forEach((x) => x.classList.toggle("on", x === b)); f = b.dataset.f; load(); }));
    load();
  };
  // the blocks of now and the sign ins made outside the portal (EMON HASAN only)
  async function drawWatch(here, again) {
    const { data, error } = await sb.rpc("login_watch");
    if (error || !data || !here()) return;
    $("#laWatch").innerHTML = `<div class="btnrow"><button type="button" class="btn" id="laLog">${ic("lock")} Login History</button></div>
      ${(data.blocks || []).map((b) => `<div class="la-wait lr-block">${ic("x")}<span><b>BLOCKED</b> ${esc(b.why)}<small>${[b.person || "UNKNOWN LOGIN", b.device, b.place, b.ip && `IP ${b.ip}`, `until ${fmt(b.until)}`].filter(Boolean).map(esc).join(" · ")}</small></span>
        <button type="button" class="btn small" data-open="${esc(b.id)}">Open</button></div>`).join("")}
      ${(data.outside || []).map((o) => `<div class="la-wait lr-block">${ic("x")}<span><b>SIGNED IN OUTSIDE THE APP</b> ${esc(o.person || "")}<small>${esc(fmt(o.at))}${o.ip ? ` · IP ${esc(o.ip)}` : ""} · it saw no records. Change this person's password.</small></span></div>`).join("")}`;
    $("#laLog").onclick = () => E.loginRecord();
    $$("#laWatch [data-open]").forEach((b) => (b.onclick = async () => {
      if (!(await E.confirmBox("Open this block? Do it only if you know who it was.", { ok: "Open" }))) return;
      const r = await sb.rpc("login_unblock", { p_id: +b.dataset.open });
      if (r.error) return fail(r.error, "Could not open it");
      toast("Block opened."); again();
    }));
  }
  V.logins = async (openId) => {
    if (!isAdmin()) { location.hash = "dashboard"; return; }
    E.shell("logins", "Login & Access", `<div id="laSet"></div><div id="laWatch"></div><input type="search" id="laQ" class="lgx-q" placeholder="Search name, email or EOID" aria-label="Search"><div id="laRes">${busy()}</div>`);
    const here = E.stillHere();
    const [pr, em, dv, set, hd] = await Promise.all([sb.from("profiles").select("*").order("full_name"), sb.from("employees").select("*").order("first_name"),
      E.allRows(() => sb.from("user_devices_list").select("*").neq("status", "removed").order("last_seen", { ascending: false }).order("id"), 1000, 2000),
      sb.from("company_settings").select("device_approval").eq("id", 1).maybeSingle(),
      sb.from("user_devices").select("id,held").not("held", "is", null)]); // SQL 320: the devices stopped by the system
    if (!here()) return;
    if (pr.error || em.error) return fail(pr.error || em.error, "Could not load the logins");
    const empOf = new Map((em.data || []).filter((e) => e.profile_id).map((e) => [e.profile_id, e]));
    const people = [...(pr.data || []).filter((p) => p.full_name !== "Deleted User" || p.email).map((p) => ({ p, emp: empOf.get(p.id), dev: (dv.data || []).filter((d) => d.user_id === p.id) })),
      ...(em.data || []).filter((e) => !e.profile_id && e.status !== "terminated").map((emp) => ({ emp, dev: [] }))];
    const free = people.filter((x) => x.p && !x.emp && x.p.status !== "disabled").map((x) => x.p);
    const held = new Map((hd.data || []).map((d) => [d.id, d.held]));
    const forMe = (d) => d.status === "pending" && (!d.waits_for || held.has(d.id)); // SQL 322: the others are opened from the person's trusted device, or with a printed request
    const waits = (x) => x.dev.some(forMe) || x.p?.status === "pending";
    people.sort((a, b) => waits(b) - waits(a) || nameOf(a).localeCompare(nameOf(b)));
    if (set.data?.device_approval === false) { // it shows only while the approval is off
      $("#laSet").innerHTML = `<div class="dev-set off">${ic("x")}<div><b>NEW DEVICE APPROVAL: OFF</b><small>Any device can sign in with the password only</small></div><span class="grow"></span><button type="button" class="btn ok" id="laOn">${ic("check")} Turn On</button></div>`;
      $("#laOn").onclick = async () => { const { error } = await sb.rpc("device_settings", { p_on: true, p_end_grace: true }); if (error) return fail(error, "Could not turn it on"); toast("New devices need your approval now."); V.logins(); };
    }
    const again = () => V.logins();
    drawWatch(here, again);
    const row = (x, i) => {
      const role = x.p?.role || x.emp?.role, live = x.dev.find((d) => d.status === "approved" && d.trusted) || x.dev.find((d) => d.status === "approved"), wait = x.dev.filter(forMe), off = x.p?.status === "disabled" || x.emp?.status === "inactive";
      const st = !x.p ? E.pill("closed", "NO LOGIN YET") : x.p.status === "pending" ? E.pill("pending", "WAITING") : off ? E.pill("rejected", "BLOCKED") : E.pill("approved", "ACTIVE");
      return `<div class="dv-card st-${waits(x) ? "pending" : off ? "blocked" : x.p ? "approved" : "removed"}" data-i="${i}" tabindex="0" role="button">
        <span class="dv-ic">${ic(role === "admin" ? "crown" : "user")}</span>
        <div class="dv-m"><b>${esc(nameOf(x))}</b><span>${esc(E.offText(x.emp?.id) || E.personTitle(role, x.emp?.position))} · ${esc(E.roleName(role).toUpperCase())}</span>
          <small>${x.p ? `${ic("device")} ${live ? `${esc(live.name || "DEVICE")} · ${esc(ago(live.last_seen))}` : "No device yet"}` : "The login is made at the first sign in"}</small></div>
        <div class="dv-act">${st}</div></div>
        ${wait.map((d) => `<div class="la-wait">${ic("device")}<span><b>${held.get(d.id) ? `STOPPED: ${esc(reason(held.get(d.id)).toUpperCase())}` : "NEW DEVICE"}</b> ${esc(d.name || "UNKNOWN DEVICE")}${d.ip_address ? ` · IP ${esc(d.ip_address)}` : ""}</span>
          <button type="button" class="btn small ok" data-dq="approve" data-id="${esc(d.id)}">${ic("check")} Approve</button><button type="button" class="btn small danger" data-dq="block" data-id="${esc(d.id)}">${ic("x")} Block</button></div>`).join("")}`;
    };
    const open = (x) => (x.emp ? (location.hash = `employee/${x.emp.id}/login`) : person(x, free, again)); // one place for each employee
    const draw = () => {
      const q = $("#laQ").value.trim().toLowerCase();
      const list = people.filter((x) => E.finds([nameOf(x), x.p?.email, x.p?.username, x.emp?.employee_no, x.emp?.position], q));
      $("#laRes").innerHTML = list.length ? `<div class="dv-list">${list.map((x) => row(x, people.indexOf(x))).join("")}</div>` : `<div class="empty">No one matches.</div>`;
      $$("#laRes .dv-card").forEach((c) => { const go = () => open(people[+c.dataset.i]); c.onclick = go; c.onkeydown = (e) => { if (e.key === "Enter") go(); }; });
      $$("#laRes [data-dq]").forEach((b) => (b.onclick = () => decide(b, b.dataset.id, b.dataset.dq, again)));
      E.setRecords?.(`People: ${list.length}`);
    };
    $("#laQ").oninput = draw; draw();
    const one = openId && people.find((x) => x.p?.id === openId || x.emp?.id === openId);
    if (one) open(one);
  };
  async function decide(btn, id, action, after) {
    if (action !== "approve" && !(await E.confirmBox(action === "block" ? "Block this device? It cannot open EMON OVERRUNS ONE until you approve it." : "Remove this device? It is signed out and must be opened again.", { ok: action === "block" ? "Block" : "Remove", danger: true }))) return;
    btn.disabled = true;
    const { error } = await sb.rpc("device_decide", { p_id: id, p_action: action });
    btn.disabled = false;
    if (error) return fail(error, "Could not change the device");
    E.refreshNotifications();
    toast(action === "approve" ? "Device approved. It opens by itself." : action === "block" ? "Device blocked." : "Device removed."); after();
  }
  // 3.99.922: the login of an employee is a tab of the employee page (modules2.js); a login without an employee opens in a window
  E.loginOf = async (emp, el, after) => {
    const pid = emp.profile_id;
    const [pr, dv, free] = await Promise.all([pid ? sb.from("profiles").select("*").eq("id", pid).maybeSingle() : { data: null }, pid ? sb.from("user_devices_list").select("*").eq("user_id", pid).neq("status", "removed").order("last_seen", { ascending: false }) : { data: [] },
      pid ? [] : freeLogins()]);
    if (!el.isConnected) return;
    if (pr.error) { el.innerHTML = `<div class="empty">${esc(E.whyText(pr.error))}</div>`; return; }
    person({ p: pr.data, emp, dev: dv.data || [] }, free, after, el);
  };
  // the logins no employee has yet
  async function freeLogins() {
    const [pr, em] = await Promise.all([sb.from("profiles").select("id, full_name, email, status").neq("status", "disabled").order("full_name"), sb.from("employees").select("profile_id").not("profile_id", "is", null)]);
    const used = new Set((em.data || []).map((e) => e.profile_id));
    return (pr.data || []).filter((p) => !used.has(p.id) && (p.full_name !== "Deleted User" || p.email));
  }
  // one person: the login, the access, the device. tab: the box on the employee page; without it a window
  function person({ p, emp, dev }, free, after, tab = null) {
    const self = p?.id === S.profile.id, role = emp?.role || p?.role || "staff", canStatus = emp ? ["active", "inactive"].includes(emp.status) : !!p;
    const live = emp ? emp.status === "active" : p?.status === "active";
    const html = `
      ${p ? `<p class="la-mail">${ic("mail")} <b>${esc(p.email || "")}</b>${p.username ? ` · @${esc(p.username)}` : ""} · last seen ${esc(ago(p.last_seen_at))}</p>` : `<div class="banner warn">NO LOGIN YET · made at the first sign in</div>`}
      ${self ? `<p class="muted">This is your own login: full access.</p>` : `<fieldset class="opt"><legend>Access</legend><div class="fields wide">
        ${canStatus ? `<label for="laSt">Login</label><select id="laSt"><option value="1" ${live ? "selected" : ""}>Active: can sign in</option><option value="0" ${live ? "" : "selected"}>Blocked: cannot sign in</option></select>` : ""}
        ${emp ? E.accessFields(emp.role, emp.modules || []) : E.accessFields(role, p.status === "active" ? p.modules : p.modules || [])}</div></fieldset>`}
      <div id="laReq"></div>
      ${p ? `<fieldset class="opt"><legend>Device</legend>${dev.length ? dev.map((d) => `<div class="dev-row">${ic("device")}<div><b>${esc(d.name || "UNKNOWN DEVICE")}${d.device_id === E.deviceId ? ` <span class="pill approved">THIS DEVICE</span>` : ""}</b>
          <small>${d.trusted ? `${E.pill("approved", "TRUSTED")} ` : ""}${d.waits_for ? E.pill("pending", d.waits_for === "person" ? "WAITS FOR THE TRUSTED DEVICE" : "NEEDS A PRINTED REQUEST") : pill(d.status)}${!d.trusted && d.expires_at && d.status === "approved" ? ` · until ${esc(E.mdy(d.expires_at))}` : ""} · last used ${esc(ago(d.last_seen))}${d.ip_address ? ` · IP ${esc(d.ip_address)}` : ""} · first ${esc(fmt(d.first_seen))}</small></div>
          ${d.trusted && S.mainDirector ? `<button type="button" class="btn small ico" data-reg="${esc(d.id)}" title="Print the registration" aria-label="Print the registration">${ic("print")}</button>` : ""}${d.device_id === E.deviceId ? "" : `<span class="btnrow">${d.status !== "approved" && !d.waits_for ? `<button type="button" class="btn small ok" data-d="approve" data-id="${esc(d.id)}">Approve</button>` : ""}${d.status !== "blocked" ? `<button type="button" class="btn small" data-d="block" data-id="${esc(d.id)}">Block</button>` : ""}<button type="button" class="btn small ico" data-d="remove" data-id="${esc(d.id)}" title="Remove" aria-label="Remove">${ic("trash")}</button></span>`}</div>`).join("") : `<p class="muted">No device yet.</p>`}
        <div class="btnrow"><button type="button" class="btn small" id="laLr">${ic("lock")} Login History</button>${emp && S.mainDirector ? `<a class="btn small" href="#tracking/${esc(emp.id)}">${ic("pin")} Locations</a>` : ""}</div>
        <small class="muted">One trusted device for each person.</small></fieldset>${self ? "" : `<div id="laOtp"></div>`}` : ""}
      ${emp && !p ? `<fieldset class="opt"><legend>Link a Login Account</legend>${free.length ? `<div class="fields wide"><label for="laLink">Login Account</label><select id="laLink"><option value="">Choose the login account</option>${free.map((x) => `<option value="${esc(x.id)}">${esc(x.full_name || "")} · ${esc(x.email || "")}</option>`).join("")}</select></div>
        <div class="btnrow"><button type="button" class="btn" id="laLinkGo">${ic("key")} Link</button></div>` : `<p class="muted">No free login account.</p>`}</fieldset>` : ""}`, foot = `${p && !self ? `<button type="button" class="btn danger" id="laDel">${ic("trash")} Delete Login</button>` : ""}<span class="grow"></span>
       ${tab ? "" : `<button type="button" class="btn" data-x>Close</button>`}${self && !S.mainDirector ? "" : `<button type="button" class="btn primary" id="laSave"${self ? " hidden" : ""}>${ic("check")} Save</button>`}`;
    const m = tab ? { el: tab, close() {} } : E.modal(`Login & Access · ${nameOf({ p, emp })}`, html, foot, { wide: true });
    if (tab) tab.innerHTML = `<div class="la-tab">${html}<div class="btnrow la-foot">${foot}</div></div>`;
    const on = (s, f) => { const el = $(s, m.el); if (el) el.onclick = f; }, done = () => { m.close(); after(); };
    on("[data-x]", () => m.close());
    on("#laLr", () => E.loginRecord(p.id, nameOf({ p, emp })));
    $$("[data-reg]", m.el).forEach((b) => (b.onclick = () => requestPaper(null, b.dataset.reg)));
    $$("[data-d]", m.el).forEach((b) => (b.onclick = () => decide(b, b.dataset.id, b.dataset.d, done)));
    // SQL 333: the person lost the phone with the authenticator app: only EMON HASAN removes it
    if (p && !self && S.mainDirector) sb.rpc("otp_state", { p_user: p.id }).then(({ data }) => {
      const box = $("#laOtp", m.el); if (!data || !box) return;
      box.innerHTML = `<fieldset class="opt"><legend>Authenticator App</legend>${data.on ? `<div class="dev-row">${ic("shield")}<div><b>LINKED</b><small>${esc(fmt(data.since))} · ${esc(E.many(data.codes, "recovery code"))} left</small></div><button type="button" class="btn small danger" id="laOtpX">${ic("trash")} Remove</button></div>` : `<p class="muted">Not linked. The person links it in My Profile.</p>`}</fieldset>`;
      on("#laOtpX", async () => { if (await withPassword("Remove Authenticator App", `<b>${esc(nameOf({ p, emp }))}</b> lost the phone? The person links a new app in My Profile.`, "Remove", (x) => sb.rpc("otp_remove", { p_pin: x, p_user: p.id }))) { toast("Authenticator app removed."); done(); } });
    }, () => {});
    // 3.99.747: the requests this person approves (SQL 316): an employee has one area at a time; EMON HASAN chooses his own
    let reqOn = false;
    if (p && S.mainDirector && (self || ["staff", "coadmin"].includes(role))) sb.rpc("request_access_get", { p_profile: p.id }).then(({ data, error }) => {
      const box = $("#laReq", m.el); if (error || !data?.areas || !box) return;
      reqOn = true;
      const has = new Set(data.kinds || []);
      const ticks = (a) => a.kinds.map((k) => `<label class="la-tick"><input type="checkbox" data-kind="${esc(k.kind)}" ${has.has(k.kind) ? "checked" : ""}> ${esc(k.label)}</label>`).join("");
      box.innerHTML = `<fieldset class="opt"><legend>${self ? "Requests That Come to Me" : "Approve Requests"}</legend>${self
        ? `${data.areas.map((a) => `<b class="la-area">${esc(a.label)}</b>${ticks(a)}`).join("")}<small class="muted">Ticked: it comes to you too. Not ticked: only when no employee with it is at work.</small>`
        : `<div class="fields wide"><label for="laArea">Area</label><select id="laArea"><option value="">None: no requests</option>${data.areas.map((a) => `<option value="${esc(a.area)}" ${a.area === data.area ? "selected" : ""}>${esc(a.label)}</option>`).join("")}</select></div><div id="laTicks"></div>`}</fieldset>`;
      if (self) { $("#laSave", m.el).hidden = false; return; }
      const area = $("#laArea", m.el), draw = () => {
        const a = data.areas.find((x) => x.area === area.value), t = $("#laTicks", m.el);
        t.innerHTML = a ? `<label class="la-tick full"><input type="checkbox" id="laFull"> Full access: every request of this area</label>${ticks(a)}<small class="muted">These requests go to this employee. Never their own request.${a.area === "orders" ? " Orders, deliveries and coverage need the menu <b>Manila Office</b>. Uploads need <b>Customer</b>." : ""}</small>` : "";
        if (!a) return;
        const full = $("#laFull", m.el), all = $$("[data-kind]", t), sync = () => (full.checked = all.every((x) => x.checked));
        full.onchange = () => all.forEach((x) => (x.checked = full.checked)); all.forEach((x) => (x.onchange = sync)); sync();
      };
      area.onchange = () => { has.clear(); draw(); }; draw();
    }, () => {});
    const saveReq = () => (reqOn ? sb.rpc("request_access_set", { p_profile: p.id, p_area: $("#laArea", m.el)?.value || null, p_kinds: $$("#laReq [data-kind]:checked", m.el).map((x) => x.dataset.kind) }) : { error: null });
    on("#laSave", async (e) => {
      const btn = e.currentTarget, active = $("#laSt", m.el)?.value !== "0"; E.setBusy(btn, true);
      // 3.99.883: a tick without its menu would do nothing (SQL 358)
      const ticked = self || !reqOn ? [] : $$("#laReq [data-kind]:checked", m.el).map((x) => x.dataset.kind), menus = E.readAccess?.() || {};
      const need = menus.role === "coadmin" ? "" : ticked.some((k) => ["customer", "delivery", "insurance"].includes(k)) && !menus.modules?.includes("eooffice") ? "Manila Office" : ticked.includes("upload") && !menus.modules?.includes("customers") ? "Customer" : "";
      if (need) { E.setBusy(btn, false); return toast(`Tick the menu ${need} too.`, true); }
      const q = await saveReq();
      if (q.error || self) { E.setBusy(btn, false); if (q.error) return fail(q.error, "Could not save"); toast("Saved."); return done(); }
      const acc = E.readAccess();
      let r;
      if (emp) {
        r = await sb.rpc("set_employee_access", { p_id: emp.id, p_role: acc.role, p_modules: acc.modules, p_status: canStatus ? (active ? "active" : "inactive") : null });
      } else r = await sb.from("profiles").update({ role: acc.role, modules: acc.modules, status: active ? "active" : p.status === "pending" ? "pending" : "disabled" }).eq("id", p.id);
      if (r.error) { E.setBusy(btn, false); return fail(r.error, "Could not save"); }
      toast("Saved."); done();
    });
    on("#laLinkGo", async () => {
      const x = free.find((f) => f.id === $("#laLink", m.el).value); if (!x) return toast("Choose the login account.", true);
      if (!(await E.confirmBox(`Link <b>${esc(E.fullName(emp))}</b> to the login account <b>${esc(x.full_name || "")}</b> (${esc(x.email || "")})?<br><br>This is done once: the link cannot be removed.`, { ok: "Link Account" }))) return;
      const { error } = await sb.rpc("link_employee_account", { p_employee: emp.id, p_profile: x.id });
      if (error) return fail(error, "Could not link the account");
      toast("Login account linked."); done();
    });
    // 2.4: delete an account (when the person asks for it: Request Account Deletion arrives in Contact Messages)
    on("#laDel", async () => {
      if (!(await E.confirmBox(`Delete the account of <b>${esc(p.full_name || p.email)}</b>?<br><br>Their login, name, photo, signature and messages are deleted. Records the business keeps (invoices, receipts, payslips, order letters) stay and show <b>Deleted User</b>. This cannot be undone.`, { title: "Delete Account", ok: "Delete Account", danger: true }))) return;
      const { data, error } = await sb.rpc("delete_user_account", { p_id: p.id });
      if (error) return fail(error, "Could not delete the account");
      if (data?.avatars?.length) await sb.storage.from("avatars").remove(data.avatars); // the stored files of the account
      if (data?.records?.length) await sb.storage.from("records").remove(data.records);
      toast(data?.result === "deleted" ? "Account deleted." : "Account deleted. The records the business keeps now show Deleted User."); done();
    });
  }

  // ---------- SQL 321: the time in use: a short sign to the server every 5 minutes, only while the person works on it ----------
  // (on the screen and touched); the server measures the time. The pages opened go with it. Nothing typed is sent.
  let useAt = 0, touched = true, useOff = false;
  const pagesSeen = [], pageKey = () => (location.hash.slice(1) || "dashboard").split("/")[0].toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 30);
  const usePing = async () => {
    if (useOff || !S.session || !S.profile || S.deviceOk !== S.profile.id) return;
    const pages = pagesSeen.splice(0, 40); useAt = Date.now(); touched = false;
    const { error } = await sb.rpc("use_ping", { p_pages: pages });
    if (error && /use_ping|PGRST202|42883|schema cache/.test(`${error.message || ""} ${error.code || ""}`)) useOff = true; // before SQL 321
  };
  ["pointerdown", "keydown", "wheel", "touchmove"].forEach((ev) => addEventListener(ev, () => { touched = true; }, { passive: true, capture: true }));
  addEventListener("hashchange", () => { if (pagesSeen.length < 40) pagesSeen.push(pageKey()); });
  pagesSeen.push(pageKey());
  setInterval(() => { if (!document.hidden && touched && Date.now() - useAt >= (useAt ? 5 * 60000 : 0)) usePing(); }, 10000);
  document.addEventListener("visibilitychange", () => { if (document.hidden && useAt && Date.now() - useAt > 20000) usePing(); }); // the end of the visit

  Object.assign(E, { agoText: ago, deviceGate, deviceAsk, workdayGate, deviceName, devicesBox, otpBox, passcodeBox });
})();
