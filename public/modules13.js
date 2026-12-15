/* EMON OVERRUNS E-PORTAL — 3.69: LEGAL TERMS, DATA PRIVACY, CONFIDENTIALITY AND ELECTRONIC SIGNATURE CONSENT.
   After signing in, every login reads the terms, ticks "I have read all and I agree" and presses Submit. The server keeps
   each acceptance for good (073_legal_terms.sql): who, the version and SHA-256 fingerprint of the exact text, date and
   time, device and IP address. Legal Terms (menu OTHER): EMON HASAN sees and finds every acceptance and who has not
   accepted yet, and prints any of them; every other login sees the terms and their own acceptance. */
(function () {
  "use strict";
  const E = window.EO, V = (window.EO_VIEWS = window.EO_VIEWS || {});
  const { sb, S, C, esc, mdy, $, $$, isAdmin, toast, fail, ic, busy } = E;

  // 3 agreements: PORTAL TERMS OF USE (every login), EMPLOYEE AGREEMENT (employees and staff, besides the portal terms) and
  // (3.99.640: the CUSTOMER AGREEMENT is closed: customers do not sign in.) Each has its own version and record.
  // the current version comes from the server (company_settings.legal_version, 078) so the screen and the server rule
  // always ask for the same one; a new version = everyone agrees again
  let REL = "3.72 · NOVEMBER 02 2026";
  let synced = null;
  const syncVersion = () => (synced ||= sb.from("company_settings").select("legal_version").eq("id", 1).maybeSingle()
    .then(({ data, error }) => { if (!error && data?.legal_version) REL = data.legal_version; }, () => {}));
  syncVersion();
  const isCurrent = (v) => String(v || "").endsWith(" " + REL);
  const TYPES = { portal: "PORTAL TERMS OF USE", employee: "EMPLOYEE AGREEMENT" }; // 3.99.640: no customer agreement (customers do not sign in)
  const NAME = (t) => TYPES[t] || "CUSTOMER AGREEMENT (CLOSED)";
  const VER = (t) => `${t.toUpperCase()} ${REL}`;
  const typeOf = (v) => (/^EMPLOYEE /.test(v || "") ? "employee" : /^CUSTOMER /.test(v || "") ? "customer" : "portal");
  const needsOf = (p) => (["staff", "coadmin"].includes(p?.role) ? ["portal", "employee"] : ["portal"]);
  const co = () => C.company.name;
  const addr = () => C.company.address.join(", ");

  // ---------- the terms (one text: what is shown, printed and fingerprinted) ----------
  // 3.99.469: THE TERMS, SHORT AND PLAIN (key words in bold); a new version (SQL 194) = everyone agrees again
  const SECTIONS = () => [
    ["SUMMARY", `<div class="lg-warn"><ul class="lg-keys">
      <li><b>CONFIDENTIAL:</b> all data in this portal belongs to ${esc(co())}. Do not share, copy, photo or screenshot it.</li>
      <li><b>LEAKING DATA IS A CRIME</b> (Data Privacy Act, Cybercrime Act): jail, fines, dismissal and damages.</li>
      <li><b>YOUR DIGITAL SIGNATURE</b> and every button you press with your login are your signature.</li>
      <li><b>RECORDS ARE ORIGINALS:</b> invoices, payments and all portal records are valid documents.</li>
      <li><b>MISTAKE?</b> Tell the office within <b>7 days</b>. <b>Not paying</b> allows legal action.</li>
      <li><b>LOCATION:</b> employees' location is recorded while the portal is open.</li></ul></div>`],
    ["1. ABOUT THE PORTAL AND THESE TERMS", `<ul>
      <li>The EMON OVERRUNS E-PORTAL (website and apps) belongs to <b>${esc(co())}</b>, ${esc(addr())}.</li>
      <li>Managed by <b>EMON HASAN</b>, Managing Director and Data Protection Officer (${esc(C.company.email)}).</li>
      <li>Ticking <b>"I have read all and I agree"</b> and pressing <b>Submit</b> means you accept all of these terms.</li></ul>`],
    ["2. TERMS OF USE", `<ul>
      <li>Use the portal <b>only for your work</b> and only the menus given to you.</li>
      <li>Your <b>login, password, PIN and ID card are personal</b>. Never share them. Everything done with your login is your act.</li>
      <li>Every action is <b>recorded</b>: who, what, when, device, IP address and location.</li>
      <li><b>Forbidden:</b> opening menus not given to you, breaking the security, bulk copying, photos or screenshots, sending data outside.</li>
      <li>${esc(co())} may <b>stop any login at any time</b>.</li></ul>`],
    ["3. DATA PRIVACY NOTICE AND CONSENT (REPUBLIC ACT No. 10173)", `<ul>
      <li><b>We keep:</b> names, contacts, IDs, photos, signatures, payroll, accounts, orders, payments, device, IP address and location.</li>
      <li><b>Why:</b> to run the business, pay salaries, deliver, collect, keep the portal secure and follow the law.</li>
      <li><b>Where:</b> secure encrypted cloud servers. Kept as long as the business and the law need.</li>
      <li><b>Your rights:</b> to know, see, correct, object and complain to the National Privacy Commission. Write to ${esc(C.company.email)}.</li></ul>`],
    ["4. CONFIDENTIALITY AND NON-DISCLOSURE", `<ul>
      <li><b>Everything in the portal is confidential:</b> customers, balances, prices, stock, payroll, employees and documents.</li>
      <li><b>Never</b> leak, share, copy, photo, screenshot, forward or sell it — <b>during and after</b> your work.</li>
      <li><b>Punishable by law:</b> Data Privacy Act of 2012 (up to 6 years in jail, up to PHP 5,000,000 fine), Cybercrime Prevention Act of 2012, Revised Penal Code.</li>
      <li>A breach is a <b>just cause for dismissal</b> and you pay all damages.</li>
      <li>Report a leak, wrong access, lost phone or lost ID card <b>within 24 hours</b>.</li></ul>`],
    ["5. ELECTRONIC SIGNATURE CONSENT", `<ul>
      <li>Under the <b>E-Commerce Act (RA 8792)</b>, an electronic signature is as valid as a handwritten one.</li>
      <li>Your <b>approved signature, your Digital Signature and every Submit, Save or Approve</b> with your login are your signature.</li>
      <li>Every portal document with your name is <b>binding</b>, and you will not deny it.</li></ul>`],
    ["6. RECORDS MADE IN THE PORTAL, CHARGES AND PAYMENT", `<ul>
      <li>Every portal record — invoices, payments, charges, statements, vouchers, payroll — is an <b>official original record</b>, also when printed or downloaded.</li>
      <li>The <b>balance shown is the amount owed</b>.</li>
      <li><b>Mistake?</b> Contact the office <b>within 7 days</b> (${esc(C.company.email)}). After 7 days the record is taken as correct.</li>
      <li><b>Not paid on time:</b> deliveries stop, the account can be closed, and <b>legal action</b> can be taken (civil case, small claims, BP 22 for bounced checks, estafa).</li>
      <li>These records can be used as <b>evidence</b> in any office or court.</li></ul>`],
    ["7. THE INFORMATION YOU GIVE IS TRUE", `<ul>
      <li>All information and documents you give are <b>true, correct and complete</b>.</li>
      <li>Tell the office <b>at once</b> when your address, phone or details change.</li>
      <li><b>False information</b> can close your account and may be punishable by law.</li></ul>`],
    ["8. FOR EMPLOYEES AND STAFF: RESPONSIBILITY FOR WHAT YOU RECORD", `<ul>
      <li><b>Check every record before you submit.</b> Submitting means it is true, correct and complete.</li>
      <li>A <b>wrong, missing or misleading record is your responsibility</b>: loss, discipline and legal action where the law allows.</li>
      <li>Every record keeps your name, Digital Signature, time, device and IP address. <b>You cannot deny it.</b></li>
      <li>Found a mistake? <b>Report it and ask for a correction.</b> Never hide or delete a record.</li></ul>`],
    ["9. LOCATION", `<ul>
      <li><b>Employees must allow location</b> on every device used for the portal.</li>
      <li>The location is <b>recorded while the portal is open</b> (when you sign in and every few minutes).</li>
      <li><b>Only the Director</b> can see it, to check work and security.</li>
      <li>If location is off, the portal asks again <b>every time</b> until it is allowed.</li></ul>`],
    ["10. RECORD OF YOUR ACCEPTANCE", `<ul>
      <li>When you press <b>Submit</b>, the server keeps for good: your name, date and time, IP address, device, location and the fingerprint (SHA-256) of this exact text, with an acceptance no (LT-…).</li>
      <li><b>Nobody can change or delete it.</b> It is proof that you read and agreed.</li></ul>`],
    ["11. CHANGES AND GOVERNING LAW", `<ul>
      <li>A <b>new version must be agreed again</b>.</li>
      <li>Philippine law applies; courts of <b>Pasay City</b>.</li></ul>`]
  ];
  const WHO = { portal: "every person who signs in", employee: "every employee of " + co() };
  const SUMMARY = {
    portal: () => SECTIONS()[0][1],
    employee: () => `<div class="lg-warn"><ul class="lg-keys">
      <li><b>CHECK BEFORE YOU SUBMIT:</b> a wrong record is your responsibility.</li>
      <li><b>CONFIDENTIAL:</b> leaking data is a crime, plus dismissal and damages.</li>
      <li><b>YOUR DIGITAL SIGNATURE</b> and every action with your login are your signature.</li>
      <li><b>LOCATION:</b> recorded while the portal is open; only the Director sees it.</li></ul></div>` };
  const about = (t) => `<ul><li>The EMON OVERRUNS E-PORTAL belongs to <b>${esc(co())}</b>, ${esc(addr())}, managed by <b>EMON HASAN</b> (${esc(C.company.email)}).</li>
      <li>This <b>${esc(TYPES[t])}</b> binds ${esc(WHO[t])}. Ticking <b>"I have read all and I agree"</b> and pressing <b>Submit</b> accepts all of it.</li></ul>`;
  function sectionsFor(t) {
    const x = Object.fromEntries(SECTIONS().map(([h, b]) => [h.replace(/^\d+\.\s*/, ""), b]));
    const k = (name) => [name, x[name]];
    const list = {
      portal: [["ABOUT THE PORTAL AND THESE TERMS", about(t)], k("TERMS OF USE"), k("DATA PRIVACY NOTICE AND CONSENT (REPUBLIC ACT No. 10173)"), k("CONFIDENTIALITY AND NON-DISCLOSURE"),
        k("ELECTRONIC SIGNATURE CONSENT"), k("RECORDS MADE IN THE PORTAL, CHARGES AND PAYMENT"), k("THE INFORMATION YOU GIVE IS TRUE"), k("LOCATION"), k("RECORD OF YOUR ACCEPTANCE"), k("CHANGES AND GOVERNING LAW")],
      employee: [["ABOUT THE PORTAL AND THIS AGREEMENT", about(t)], ["RESPONSIBILITY FOR WHAT YOU RECORD", x["FOR EMPLOYEES AND STAFF: RESPONSIBILITY FOR WHAT YOU RECORD"]],
        k("CONFIDENTIALITY AND NON-DISCLOSURE"), k("ELECTRONIC SIGNATURE CONSENT"), k("THE INFORMATION YOU GIVE IS TRUE"), k("LOCATION"),
        k("RECORD OF YOUR ACCEPTANCE"), k("CHANGES AND GOVERNING LAW")] }[t];
    return [["SUMMARY", SUMMARY[t]()], ...list.map(([h, b], i) => [`${i + 1}. ${h}`, b])];
  }
  const termsHtml = (t = "portal") => sectionsFor(t).map(([h, b]) => `<section class="lg-sec"><h4>${esc(h)}</h4>${b}</section>`).join("");
  const plain = (t = "portal") => { const d = document.createElement("div"); d.innerHTML = `${VER(t)}\n${termsHtml(t)}`; return d.textContent.replace(/\s+/g, " ").trim(); };
  async function sha256(text) {
    if (window.crypto?.subtle) {
      const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
      return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
    }
    // no secure context (very old browser): a plain 64-hex fingerprint of the text so the record still names the text
    let h = [0x811c9dc5, 0x01000193, 0x9e3779b9, 0x85ebca6b, 0xc2b2ae35, 0x27d4eb2f, 0x165667b1, 0xd3a2646c];
    for (let i = 0; i < text.length; i++) h = h.map((x, k) => Math.imul(x ^ text.charCodeAt(i), 16777619 + k * 2) >>> 0);
    return h.map((x) => x.toString(16).padStart(8, "0")).join("");
  }
  const device = () => {
    const ua = navigator.userAgent || "";
    const os = /Android/i.test(ua) ? "Android" : /iPhone|iPad/i.test(ua) ? "iPhone/iPad" : /Windows/i.test(ua) ? "Windows" : /Mac OS/i.test(ua) ? "Mac" : /Linux/i.test(ua) ? "Linux" : "Other";
    const br = /Edg\//.test(ua) ? "Edge" : /Chrome\//.test(ua) ? "Chrome" : /Firefox\//.test(ua) ? "Firefox" : /Safari\//.test(ua) ? "Safari" : "Browser";
    const app = /Electron/i.test(ua) ? " · Windows app" : /; wv\)/.test(ua) ? " · Android app" : "";
    return `${os} · ${br}${app} · screen ${screen.width}x${screen.height} · ${ua}`.slice(0, 400);
  };

  // 3.71: what the device can tell (kept with the agreement)
  const deviceDetails = () => {
    const ua = navigator.userAgent || "";
    let tz = ""; try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone || ""; } catch (_) {}
    return { device: device().split(" · ").slice(0, 3).join(" · "), screen: `${screen.width}x${screen.height}`, time_zone: tz, language: navigator.language || "",
      platform: navigator.userAgentData?.platform || navigator.platform || "", touch: (navigator.maxTouchPoints || 0) > 0, cpu_cores: navigator.hardwareConcurrency || null,
      local_time: new Date().toString().slice(0, 60), user_agent: ua.slice(0, 300) };
  };
  // the location, when the phone or computer allows it (asks the person); never blocks for long
  const getLocation = () => new Promise((resolve) => {
    if (!navigator.geolocation) return resolve({ status: "not available on this device" });
    let done = false; const end = (v) => { if (!done) { done = true; resolve(v); } };
    setTimeout(() => end({ status: "no answer from the device" }), 9000);
    navigator.geolocation.getCurrentPosition(
      (p) => end({ status: "allowed", lat: +p.coords.latitude.toFixed(6), lng: +p.coords.longitude.toFixed(6), accuracy_m: Math.round(p.coords.accuracy || 0), at: new Date(p.timestamp || Date.now()).toISOString() }),
      (e) => end({ status: e && e.code === 1 ? "not allowed by the person" : "not available" }), { enableHighAccuracy: true, timeout: 8000, maximumAge: 60000 });
  });
  const locText = (l) => (!l ? "—" : l.status === "allowed" ? `${l.lat}, ${l.lng} (within ${l.accuracy_m} m) · maps.google.com/?q=${l.lat},${l.lng}` : String(l.status || "—").toUpperCase());
  // ---------- the print: the terms, and the acceptance when there is one ----------
  // 3.99.523: THE PROOF THAT THE PERSON AGREED (pr = proofOf(acc)): the record of the server, the check that this printed text
  // is the very text agreed (SHA-256), the person's signature and stamp with the date, and a QR anyone can scan to see
  // the acceptance on the server (SQL 210). The text alone (no person) is printed as a SPECIMEN, never as an acceptance.
  function pages(acc, t = "portal", pr = null) {
    if (acc) t = typeOf(acc.terms_version);
    const head = E.printHead(TYPES[t], acc ? `<div class="mono">${esc(acc.ref_no || "")}</div>` : `<div class="mono">${esc("VERSION " + VER(t))}</div><b class="lg-spec">SPECIMEN · NOT SIGNED</b>`);
    const secs = sectionsFor(t);
    const d = acc?.details || {};
    const accBox = acc ? `<div class="lg-print"><section class="lg-sec lg-acc"><h4>AGREEMENT RECORD</h4><table class="ol-grid"><tbody>
        ${[["Acceptance No", acc.ref_no], ["Agreement", TYPES[t]], ["Version", acc.terms_version], ["Name", acc.full_name], ["Role", acc.role === "admin" ? "Managing Director (full access)" : acc.role === "staff" ? "Employee (staff)" : acc.role],
          ["Email", acc.email || d.email], ["Username", d.username], ["Employee No", d.employee_no], ["Position", d.position], ["Account No", d.account_no], ["Application No", d.application_no],
          ["Business Name", d.business_name], ["Phone", d.phone], ["Public ID", d.public_id], ["Login ID", d.login_id || acc.user_id], ["Customer ID", d.customer_id || acc.customer_id],
          ["Agreed On (Date and Time)", `${E.dateTime(acc.accepted_at)} (Philippine time)`], ["Agreed", "YES — \"I have read all and I agree\" ticked and submitted"],
          ["Text Check", pr?.match ? "MATCHES: THIS PRINTED TEXT IS EXACTLY THE TEXT AGREED (SAME SHA-256 FINGERPRINT)" : ""],
          ["Location", acc.location?.status === "allowed" ? locText(acc.location) : ""], ["IP Address", acc.ip_address || "—"], ["Device", d.device || String(acc.device || "").split(" · ").slice(0, 3).join(" · ")],
          ["Screen · Language · Time Zone", [d.screen, d.language, d.time_zone].filter(Boolean).join(" · ")], ["Device Local Time", d.local_time], ["Browser", d.user_agent || acc.device],
          ["Text Fingerprint (SHA-256)", acc.terms_hash]].filter(([, v]) => v != null && v !== "").reduce((rows, [k, v]) => {
            const cell = `<th>${esc(String(k).toUpperCase())}</th><td${String(v).length > 34 ? ' colspan="3"' : ""}>${esc(String(v).toUpperCase())}</td>`, last = rows[rows.length - 1];
            if (String(v).length <= 34 && last && last.n === 1) { last.h += cell; last.n = 2; } else rows.push({ h: cell, n: String(v).length > 34 ? 2 : 1 });
            return rows; }, []).map((r) => `<tr>${r.h}${r.n === 1 ? "<th></th><td></td>" : ""}</tr>`).join("")}
      </tbody></table>
      <p class="pdecl">THIS RECORD WAS MADE BY THE EMON OVERRUNS E-PORTAL SERVER WHEN THE PERSON ABOVE PRESSED SUBMIT. IT CANNOT BE CHANGED OR DELETED. IT IS AN ELECTRONIC DOCUMENT AND AN ELECTRONIC SIGNATURE UNDER REPUBLIC ACT NO. 8792.</p>
      <div class="lg-proof"><div class="lgp-sig">${pr?.pic ? `<img src="${esc(pr.pic)}" alt="Signature">` : ""}<i></i><b>${esc(String(acc.full_name || "").toUpperCase())}</b><small>SIGNED ELECTRONICALLY · ${esc(E.dateTime(acc.accepted_at))}</small></div>
        <div class="lgp-stamp">${E.stampHtml ? E.stampHtml({ name: acc.full_name || "", eoid: d.employee_no || d.account_no || "", date: mdy(acc.accepted_at).toUpperCase() }) : ""}</div>
        <div class="lgp-qr"><img src="${E.qrDataUrl("EMONLT|" + acc.ref_no)}" alt="Verify QR"><small class="mono">${esc(acc.ref_no || "")}</small><small>SCAN TO VERIFY</small></div></div></section></div>`
      : `<p class="lg-specnote">SPECIMEN: THE TEXT ONLY, NOT AN ACCEPTANCE. EACH PERSON'S SIGNED COPY CARRIES THE AGREEMENT RECORD (NAME, DATE AND TIME, IP ADDRESS, DEVICE, LOCATION, TEXT FINGERPRINT), THE DIGITAL SIGNATURE AND A QR TO VERIFY.</p>`;
    // 3.99.523: ONE PAGE WHEN IT FITS: the terms in two columns, the summary across the top; never a half empty page
    // (before, every page held only two parts); a long one goes on to the next page by itself
    return [`${head}<div class="lg-print lg-cols">${secs.map(([h, b]) => `<section class="lg-sec"><h4>${esc(h)}</h4>${b}</section>`).join("")}</div>${accBox}`];
  }
  // the proof for the print: does the text of today match the fingerprint agreed (same version only), and the person's signature
  async function proofOf(acc) {
    if (!acc) return null;
    const t = typeOf(acc.terms_version);
    const [h, pic] = await Promise.all([isCurrent(acc.terms_version) ? sha256(plain(t)).catch(() => "") : "",
      acc.user_id && E.loadSigners ? E.loadSigners([acc.user_id]).then(() => E.sigPicOf?.(acc.user_id) || "", () => "") : ""]);
    return { match: !!h && h === acc.terms_hash, pic };
  }
  const printTerms = async (acc, t = "portal") => E.openPreview(acc ? `${TYPES[typeOf(acc.terms_version)]} ${acc.ref_no} ${acc.full_name || ""}` : `${TYPES[t]} ${REL}`, pages(acc, t, await proofOf(acc)), { locked: !!acc });
  // 3.99.523: the Verification page: an LT- acceptance no (or the QR of a signed agreement): found or not, few details (SQL 210)
  async function legalVerify(code) {
    const { data, error } = await sb.rpc("legal_verify", { p_ref: code }).then((r) => r, (e) => ({ error: e }));
    if (error) return null;
    if (!data?.found) return `<div class="vf-bad"><div class="vf-seal">✖</div><div class="vf-title">NOT FOUND</div><div class="vf-sub">No agreement was accepted with the no <b>${esc(String(code).toUpperCase())}</b>. The paper may be a copy: contact us.</div></div>`;
    const t = typeOf(data.terms_version);
    return `<div class="vf-ok vf-cv"><div class="vf-seal">${ic("check")}</div><div class="vf-title">AGREED</div>
      <div class="vf-sub"><b>${esc(NAME(t))} · ACCEPTED ON ${esc(E.dateTime(data.accepted_at))}</b></div>
      <table class="vf-fields"><tbody><tr><th>Acceptance No</th><td>${esc(data.ref_no)}</td></tr><tr><th>Agreement</th><td>${esc(NAME(t))}</td></tr>
        <tr><th>Version</th><td>${esc(data.terms_version)}</td></tr><tr><th>Accepted By</th><td>${esc(data.name || "")}</td></tr>
        <tr><th>Accepted On</th><td>${esc(E.dateTime(data.accepted_at))}</td></tr><tr><th>Text Fingerprint</th><td class="mono">${esc(data.hash)}…</td></tr></tbody></table>
      <small class="vf-checked">Kept on the server for good · cannot be changed or deleted · checked ${esc(E.dateTime(new Date().toISOString()))} · ${esc(E.APP)}</small></div>`;
  }

  // ---------- the popup after signing in ----------
  let checking = null, warm = null;
  // 3.99.522: the agreements of this login are asked for together with the device check (one wait less when the portal opens)
  const askAgreed = (p) => syncVersion().then(() => sb.from("legal_acceptances").select("terms_version").eq("user_id", p.id).in("terms_version", needsOf(p).map(VER)));
  const legalWarm = () => { if (S.profile && S.legalOk !== S.profile.id) warm = { id: S.profile.id, at: Date.now(), q: askAgreed(S.profile) }; };
  // 3.70: true when this login has agreed to everything it needs; false while an agreement is waiting (the portal is not
  // drawn behind it: nothing can be used until they agree; Reject signs them out)
  async function legalGate() {
    if (!S.session || !S.profile) return false;
    if (S.legalOk === S.profile.id) return true;
    if ($(".legal-ov")) return false;
    if (checking) return checking;
    checking = (async () => {
      const early = warm && warm.id === S.profile.id && Date.now() - warm.at < 60000 ? warm.q : null;
      warm = null;
      await syncVersion();
      const needs = needsOf(S.profile);
      const { data, error } = await (early || askAgreed(S.profile));
      if (error) { if (/legal_acceptances|does not exist|schema cache|42P01|PGRST20/.test(error.message + (error.code || ""))) { S.legalOk = S.profile.id; return true; } return false; } // the server has not 073 yet
      const have = new Set((data || []).map((r) => r.terms_version));
      let missing = needs.filter((t) => !have.has(VER(t)));
      // the portal terms agreed on the Create Account form (kept with the account): the record is made now, without asking again
      const meta = S.session.user?.user_metadata || {};
      if (missing.includes("portal") && meta.legal_agreed === VER("portal")) {
        const r = await sb.rpc("accept_legal_terms", { p_version: VER("portal"), p_hash: await sha256(plain("portal")), p_device: `${device()} · agreed on the Create Account form ${meta.legal_agreed_at || ""}`.slice(0, 400) });
        if (!r.error) missing = missing.filter((t) => t !== "portal");
      }
      if (!missing.length) { S.legalOk = S.profile.id; return true; }
      show({ type: missing[0], step: needs.length > 1 ? `${needs.indexOf(missing[0]) + 1} of ${needs.length}` : "" });
      return false;
    })().finally(() => { checking = null; });
    return checking;
  }
  function show(opts = {}) {
    const who = opts.who || S.profile?.full_name || S.profile?.email || "";
    const t = opts.type || "portal";
    const ov = document.createElement("div");
    ov.className = "legal-ov";
    ov.innerHTML = `<div class="legal-win" role="dialog" aria-modal="true" aria-labelledby="lgTitle">
      <div class="legal-head">${E.logoHtml("lg-logo")}<div><b id="lgTitle">${esc(TYPES[t])}${opts.step ? ` <span class="lg-step">${esc(opts.step)}</span>` : ""}</b><small>${esc(co())} E-PORTAL · Version ${esc(VER(t))}</small></div></div>
      <div class="legal-body" id="lgBody" tabindex="0">${termsHtml(t)}<p class="lg-end">— END OF THE ${esc(TYPES[t])} —</p></div>
      <div class="legal-foot">
        <label class="lg-agree"><input type="checkbox" id="lgAgree"> <span><b>I have read all and I agree</b> to all of this ${esc(TYPES[t])}.</span></label>
        <small class="muted">${ic("shield")} Kept as proof: date and time, IP address, device and location.</small>
        <div class="btnrow"><button type="button" class="btn" id="lgPrint">${ic("print")} Print / Download</button><button type="button" class="btn danger" id="lgOut">${ic("x")} Reject</button>
          <button type="button" class="btn primary" id="lgSubmit" disabled>${ic("check")} Submit</button></div>
        <small class="muted">Signed in as ${esc(who)}. ${opts.onSubmit ? "Your account opens only after you agree." : "The portal opens only after you agree."} <b>Reject</b> signs you out; the agreement shows again at your next sign in. <b class="lg-strict">Not agreed in <span class="lg-timer">3:00</span> = signed out.</b></small></div></div>`;
    document.body.appendChild(ov);
    // 3.75.1: STRICT: not agreed within 3 minutes = signed out (a login only; a customer goes back to its sign in)
    const LIMIT = window.EO_LEGAL_LIMIT || 180; // (a test can make it shorter)
    let left = LIMIT;
    const tick = setInterval(async () => {
      if (!ov.isConnected) return clearInterval(tick);
      left--;
      const t = $(".lg-timer", ov); if (t) t.textContent = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`;
      if (left > 0) return;
      clearInterval(tick); ov.remove();
      if (opts.onSubmit) { toast("Not agreed in time. Sign in again to agree.", true); return opts.onOut?.(); }
      S.legalOk = null;
      await sb.auth.signOut({ scope: "local" });
      toast("Not agreed in time: you are signed out. You can use the portal only after you agree.", true);
    }, 1000);
    // the Submit button is always visible: grey until "I agree" is ticked (and the employee signs), then blue
    const ready = () => {
      const btn = $("#lgSubmit", ov), off = !$("#lgAgree", ov).checked;
      btn.disabled = off;
      btn.style.cssText = off ? "background:#8fa1c4;border-color:#8fa1c4;color:#fff;opacity:1;cursor:not-allowed" : "background:#1d4fb0;border-color:#1d4fb0;color:#fff;opacity:1";
      btn.title = off ? "Tick \"I have read all and I agree\" first" : "";
    };
    ready();
    $("#lgAgree", ov).onchange = (e) => {
      ready();
    };
    $("#lgOut", ov).onclick = async () => {
      if (!(await E.confirmBox(`<b>Reject the ${esc(TYPES[t])}?</b><br><br>You will be signed out now. You cannot use the portal until you agree. The rejection is recorded.`, { title: "Reject", ok: "Reject and Sign Out", danger: true }))) return;
      ov.remove();
      if (opts.onReject) { await Promise.resolve(opts.onReject(device())).catch(() => {}); toast("Rejected. You are signed out."); return opts.onOut?.(); }
      await sb.rpc("reject_legal_terms", { p_version: VER(t), p_device: device() }).then(() => {}, () => {});
      S.legalOk = null;
      await sb.auth.signOut({ scope: "local" });
      toast("Rejected. You are signed out. You can use the portal only after you agree.");
    };
    $("#lgPrint", ov).onclick = () => {
      ov.hidden = true; printTerms(null, t);
      const timer = setInterval(() => { if (!$(".preview")) { clearInterval(timer); ov.hidden = false; } }, 400);
    };
    $("#lgSubmit", ov).onclick = async (e) => {
      if (!$("#lgAgree", ov).checked) return;
      const btn = e.currentTarget; btn.disabled = true;
      const busyTxt = btn.innerHTML; btn.innerHTML = `<span class="spin sm"></span> Saving…`;
      const extra = { details: deviceDetails(), location: await getLocation(), signature: null }; // 3.73.3: no signature on the agreements
      btn.innerHTML = busyTxt;
      if (opts.onSubmit) { // a customer (Public ID + Private PIN, no login)
        const r = await opts.onSubmit(await sha256(plain(t)), device(), extra);
        if (!r?.ok) { ready(); return toast(r?.error || "Could not record your agreement.", true); }
        ov.classList.add("out"); setTimeout(() => ov.remove(), 220);
        toast(`Thank you. Your agreement ${r.ref_no || ""} is recorded. Your account is VERIFIED.`);
        return opts.after?.(r);
      }
      const base = { p_version: VER(t), p_hash: await sha256(plain(t)), p_device: device() };
      let { data, error } = await sb.rpc("accept_legal_terms", { ...base, p_details: extra.details, p_location: extra.location, p_signature: extra.signature });
      if (error && /function|schema cache|PGRST202/i.test(error.message + (error.code || ""))) ({ data, error } = await sb.rpc("accept_legal_terms", base)); // the server has not 076 yet
      if (error) { ready(); return fail(error, "Could not record your agreement"); }
      ov.classList.add("out"); setTimeout(() => { ov.remove(); E.route(); }, 220); // the next agreement, if there is one; else the portal opens
      toast(`Thank you. Your ${TYPES[t]} ${data?.ref_no || ""} is recorded.`);
    };
  }

  // ---------- Legal Terms page ----------
  // 3.99.640: REDESIGNED: the agreements as two cards (read · print), then the people as short rows (tap = their signed
  // copy); who is still waiting and who rejected under it. No customer agreement any more (customers do not sign in).
  const SHORT = { portal: "Portal Terms", employee: "Employee Agreement" };
  const FOR = { portal: "Every login", employee: "Employees and staff" };
  const initials = (n) => String(n || "?").trim().split(/\s+/).slice(0, 2).map((w) => w[0] || "").join("").toUpperCase() || "?";
  const chips = (list, cls = "") => `<span class="lgx-chips">${list.map((t) => `<i class="${cls}">${esc(SHORT[t] || t)}</i>`).join("")}</span>`;
  V.legal = async () => {
    E.shell("legal", "Legal Terms", `<div id="lgRes" class="lgx">${busy()}</div>`);
    const here = E.stillHere();
    await syncVersion();
    const [acc, profs, rej] = await Promise.all([
      E.allRows(() => sb.from("legal_acceptances").select("*").order("accepted_at", { ascending: false }), 1000, 2000),
      isAdmin() ? sb.from("profiles").select("id, full_name, email, role, status").order("full_name") : Promise.resolve({ data: [] }),
      isAdmin() ? sb.from("legal_rejections").select("*").order("rejected_at", { ascending: false }).limit(500).then((r) => r, () => ({ data: [] })) : Promise.resolve({ data: [] })]);
    if (!here() || !$("#lgRes")) return;
    if (acc.error) { $("#lgRes").innerHTML = `<div class="empty">Run the database update 073_legal_terms.sql first.</div>`; return; }
    // only the current version, and only the logins' agreements (no customer agreement)
    const staffRow = (r) => !r.customer_id && typeOf(r.terms_version) !== "customer";
    const rows = (acc.data || []).filter((r) => isCurrent(r.terms_version) && staffRow(r));
    const docCard = (t, mine) => `<article class="lgx-doc"><span class="lgx-doc-ic">${ic(t === "portal" ? "shield" : "handshake")}</span>
        <div class="lgx-doc-m"><b>${esc(TYPES[t])}</b><small>${esc(FOR[t])} · Version ${esc(REL)}</small>
          ${mine === undefined ? "" : mine ? `<span class="lgx-ok">${ic("check")} Agreed ${esc(mdy(mine.accepted_at))} · ${esc(mine.ref_no || "")}</span>` : `<span class="lgx-no">${ic("clock")} Not agreed yet</span>`}</div>
        <div class="lgx-doc-t"><button type="button" class="btn small" data-read="${t}" title="Read" aria-label="Read ${esc(TYPES[t])}">${ic("eye")}</button>
          <button type="button" class="btn small" data-pr="${t}" title="Print" aria-label="Print ${esc(TYPES[t])}">${ic("print")}</button></div></article>`;
    const bindDocs = (mineOf) => {
      $$("#lgRes [data-read]").forEach((b) => (b.onclick = () => showTerms(b.dataset.read)));
      $$("#lgRes [data-pr]").forEach((b) => (b.onclick = () => printTerms(mineOf(b.dataset.pr) || null, b.dataset.pr)));
    };
    if (!isAdmin()) { // an employee: their own agreements
      const needs = needsOf(S.profile), mineOf = (t) => rows.find((r) => r.user_id === S.profile.id && r.terms_version === VER(t));
      $("#lgRes").innerHTML = `<p class="lgx-lead">The agreements you accepted. Tap Print for your signed copy.</p><div class="lgx-docs">${needs.map((t) => docCard(t, mineOf(t) || null)).join("")}</div>`;
      bindDocs(mineOf);
      return;
    }
    const who = (r) => r.user_id || r.id;
    const agreedAt = new Map(); rows.forEach((r) => { const k = who(r) + "|" + r.terms_version; if (!agreedAt.has(k)) agreedAt.set(k, r.accepted_at); });
    const seenRej = new Set();
    const rejected = (rej.data || []).filter((r) => isCurrent(r.terms_version) && staffRow(r) && !(agreedAt.get(who(r) + "|" + r.terms_version) > r.rejected_at) && !seenRej.has(who(r)) && seenRej.add(who(r)));
    const has = new Set(rows.map((r) => `${r.user_id}|${r.terms_version}`));
    const missingOf = (p) => needsOf(p).filter((t) => !has.has(`${p.id}|${VER(t)}`));
    const active = (profs.data || []).filter((p) => p.status === "active" && p.role !== "customer");
    const waiting = active.filter((p) => missingOf(p).length), agreed = active.length - waiting.length;
    const byWho = new Map(); rows.forEach((r) => { const k = who(r); if (!byWho.has(k)) byWho.set(k, []); byWho.get(k).push(r); });
    const order = (all) => all.slice().sort((a, b) => Object.keys(TYPES).indexOf(typeOf(a.terms_version)) - Object.keys(TYPES).indexOf(typeOf(b.terms_version)));
    const people = [...byWho.values()].map((all) => ({ ...all[0], all: order(all) }));
    const printAll = async (p) => { const prs = await Promise.all(p.all.map(proofOf)); E.openPreview(`${p.all.map((r) => TYPES[typeOf(r.terms_version)]).join(" + ")} ${p.full_name || ""}`, p.all.flatMap((r, i) => pages(r, undefined, prs[i])), { locked: true }); };
    const kpi = (k, v, icon, cls = "") => `<div class="lgx-k ${cls}"><span>${ic(icon)}</span><b>${v}</b><small>${k}</small></div>`;
    $("#lgRes").innerHTML = `<div class="lgx-kpis">${kpi("Agreed", agreed, "check", "ok")}${kpi("Waiting", waiting.length, "clock", waiting.length ? "warn" : "")}${kpi("Rejected", rejected.length, "x", rejected.length ? "bad" : "")}</div>
      <div class="ol-sub">The Agreements</div><div class="lgx-docs">${Object.keys(TYPES).map((t) => docCard(t)).join("")}</div>
      <div class="ol-sub">Agreed <span class="lgx-n">${people.length}</span></div>
      <input type="search" id="lgQ" class="lgx-q" placeholder="Search name, email or LT no" aria-label="Search the agreements">
      <div id="lgList" class="lgx-list"></div>
      ${waiting.length ? `<div class="ol-sub">Waiting <span class="lgx-n">${waiting.length}</span></div><p class="lgx-lead">They must agree at their next sign in before the portal opens.</p>
        <div class="lgx-list">${waiting.map((p) => `<div class="lgx-row off"><span class="lgx-av">${esc(initials(p.full_name))}</span><span class="lgx-m"><b>${esc(String(p.full_name || p.email || "").toUpperCase())}</b><small>${esc(E.roleName(p.role))}${p.email ? " · " + esc(p.email) : ""}</small>${chips(missingOf(p), "w")}</span></div>`).join("")}</div>` : ""}
      ${rejected.length ? `<div class="ol-sub">Rejected <span class="lgx-n">${rejected.length}</span></div><p class="lgx-lead">Signed out at once. They cannot use the portal until they agree.</p>
        <div class="lgx-list">${rejected.map((r) => `<div class="lgx-row off"><span class="lgx-av bad">${esc(initials(r.full_name))}</span><span class="lgx-m"><b>${esc(String(r.full_name || r.email || "").toUpperCase())}</b><small>${esc(E.dateTime(r.rejected_at))}${r.ip_address ? " · IP " + esc(r.ip_address) : ""}</small>${chips([typeOf(r.terms_version)], "b")}</span></div>`).join("")}</div>` : ""}`;
    bindDocs(() => null);
    const draw = () => {
      const q = ($("#lgQ")?.value || "").trim().toLowerCase();
      const list = people.filter((r) => !q || [...r.all.map((x) => x.ref_no), r.full_name, r.email, r.ip_address, r.device, r.role].some((x) => String(x || "").toLowerCase().includes(q)));
      $("#lgList").innerHTML = list.length ? list.map((p) => `<button type="button" class="lgx-row" data-p="${people.indexOf(p)}"><span class="lgx-av">${esc(initials(p.full_name))}</span>
          <span class="lgx-m"><b>${esc(String(p.full_name || p.email || "").toUpperCase())}</b><small>${esc(E.roleName(p.role))}${p.location?.status === "allowed" ? " · location ✔" : ""}</small>${chips(p.all.map((r) => typeOf(r.terms_version)))}</span>
          <span class="lgx-r"><small class="mono">${esc(p.all[0].ref_no || "")}</small><small>${esc(mdy(p.accepted_at))}</small>${ic("print")}</span></button>`).join("") : `<div class="empty">${q ? "No agreement matches." : "No one has agreed yet."}</div>`;
      $$("#lgList [data-p]").forEach((b) => (b.onclick = () => printAll(people[Number(b.dataset.p)])));
    };
    $("#lgQ").oninput = draw;
    draw();
    E.setRecords?.(`Agreed: ${people.length}`);
  };

  // the terms in a window (the Create Account form, before signing in)
  const showTerms = (t = "portal") => {
    if (typeof t !== "string") t = "portal";
    const m = E.modal(TYPES[t], `<div class="legal-body page-like">${termsHtml(t)}</div>`, `<button type="button" class="btn primary" data-x>Close</button>`, { wide: true });
    $("[data-x]", m.el).onclick = m.close;
  };
  // 3.99.469: EMPLOYEE LOCATION (SQL 194): recorded when the portal opens and every 5 minutes while it is open; location off =
  // a window that stays until it is allowed (Co-Admin and User; the Director is not asked)
  let locTimer = null, locOn = false;
  const sendLoc = (l) => Promise.resolve(sb.rpc("record_location", { p_lat: l.lat ?? null, p_lng: l.lng ?? null, p_accuracy: l.accuracy_m ?? null,
    p_status: l.status === "allowed" ? "allowed" : "off", p_device: device().split(" · ").slice(0, 3).join(" · ") })).then(() => {}, () => {});
  // 3.99.663: THE LOCATION NOTICE (Google Play): before the phone asks for the location the first time, the employee reads
  // what is collected, when and why; Continue = then the phone asks; Sign Out = nothing is collected
  const locKey = () => `eo-loc-notice-${S.profile?.id || ""}`;
  const locNotice = () => new Promise((resolve) => {
    const ov = document.createElement("div"); ov.className = "legal-ov loc-ov";
    ov.innerHTML = `<div class="legal-win loc-win" role="dialog" aria-modal="true" aria-labelledby="locNT"><div class="loc-ic">${ic("pin")}</div><b id="locNT">Location Notice</b>
      <p>EMON OVERRUNS E-Portal collects your <b>location</b> when you open the E-Portal and <b>every 5 minutes while it is open on the screen</b>, to confirm where staff work and to keep your account safe.</p>
      <p>It is <b>not</b> collected when the E-Portal is closed. Only the Director can see it. Employee accounts need location ON to use the E-Portal.</p>
      <a class="loc-pp" href="/privacy" target="_blank" rel="noopener">Privacy Policy</a>
      <div class="btnrow"><button type="button" class="btn primary" id="locGo">${ic("check")} Continue</button><button type="button" class="btn" id="locNo">${ic("x")} Sign Out</button></div></div>`;
    document.body.appendChild(ov);
    $("#locGo", ov).onclick = () => { try { localStorage.setItem(locKey(), "1"); } catch (_) {} ov.remove(); resolve(true); };
    $("#locNo", ov).onclick = () => { ov.remove(); resolve(false); };
  });
  async function locationGate() {
    if (!S.session || !S.profile?.role || S.profile.role === "admin" || locOn || $(".loc-ov")) return; // 3.99.494: every employee login (staff, co-admin, view only)
    let seen = false; try { seen = localStorage.getItem(locKey()) === "1"; } catch (_) {}
    if (!seen) {
      let granted = false; try { granted = (await navigator.permissions?.query({ name: "geolocation" }))?.state === "granted"; } catch (_) {}
      if (!granted && !(await locNotice())) { await sb.auth.signOut({ scope: "local" }); location.reload(); return; }
    }
    const l = await getLocation(); sendLoc(l);
    if (!locTimer) locTimer = setInterval(async () => { if (document.visibilityState !== "visible" || !S.session) return; const x = await getLocation(); sendLoc(x); if (x.status !== "allowed") locWin(); }, 5 * 60 * 1000);
    if (l.status === "allowed") { locOn = true; return; }
    locWin();
  }
  function locWin() {
    if ($(".loc-ov")) return; locOn = false;
    const ov = document.createElement("div"); ov.className = "legal-ov loc-ov";
    ov.innerHTML = `<div class="legal-win loc-win" role="dialog" aria-modal="true" aria-labelledby="locT"><div class="loc-ic">${ic("pin")}</div><b id="locT">Allow Location</b>
      <p>Location must be ON to use the portal. It is collected while the E-Portal is open, to confirm where staff work (Terms · Location).</p>
      <ol><li>Phone or iPad: <b>Settings › Privacy › Location</b> › your browser › <b>Allow</b></li><li>Browser: tap the <b>lock icon</b> beside the address › <b>Location › Allow</b></li></ol>
      <div class="btnrow"><button type="button" class="btn primary" id="locTry">${ic("check")} Try Again</button><button type="button" class="btn" id="locOut">${ic("x")} Sign Out</button></div></div>`;
    document.body.appendChild(ov);
    $("#locTry", ov).onclick = async (e) => { const b = e.currentTarget; b.disabled = true; const l = await getLocation(); b.disabled = false; sendLoc(l);
      if (l.status === "allowed") { locOn = true; ov.remove(); toast("Location access allowed. Thank you."); } else toast("Location is still off.", true); };
    $("#locOut", ov).onclick = async () => { ov.remove(); await sb.auth.signOut({ scope: "local" }); location.reload(); };
  }
  Object.assign(E, { locationGate, legalGate, legalWarm, showTerms, printTerms, legalVerify, legalVersion: () => VER("portal") });
})();
