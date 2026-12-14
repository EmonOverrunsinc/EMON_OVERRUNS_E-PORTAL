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
  // CUSTOMER AGREEMENT (customers, by Public ID + Private PIN). Each has its own version and record.
  // the current version comes from the server (company_settings.legal_version, 078) so the screen and the server rule
  // always ask for the same one; a new version = everyone agrees again
  let REL = "3.72 · NOVEMBER 02 2026";
  let synced = null;
  const syncVersion = () => (synced ||= sb.from("company_settings").select("legal_version").eq("id", 1).maybeSingle()
    .then(({ data, error }) => { if (!error && data?.legal_version) REL = data.legal_version; }, () => {}));
  syncVersion();
  const isCurrent = (v) => String(v || "").endsWith(" " + REL);
  const TYPES = { portal: "PORTAL TERMS OF USE", employee: "EMPLOYEE AGREEMENT", customer: "CUSTOMER AGREEMENT" };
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
  const WHO = { portal: "every person who signs in", employee: "every employee of " + co(), customer: "every customer of " + co() + " and its authorized persons" };
  const SUMMARY = {
    portal: () => SECTIONS()[0][1],
    employee: () => `<div class="lg-warn"><ul class="lg-keys">
      <li><b>CHECK BEFORE YOU SUBMIT:</b> a wrong record is your responsibility.</li>
      <li><b>CONFIDENTIAL:</b> leaking data is a crime, plus dismissal and damages.</li>
      <li><b>YOUR DIGITAL SIGNATURE</b> and every action with your login are your signature.</li>
      <li><b>LOCATION:</b> recorded while the portal is open; only the Director sees it.</li></ul></div>`,
    customer: () => `<div class="lg-warn"><ul class="lg-keys">
      <li><b>TRUE INFORMATION</b> only.</li>
      <li><b>YOUR RECORDS ARE ORIGINALS:</b> orders, invoices, payments and statements.</li>
      <li><b>MISTAKE?</b> Tell the office within 7 days.</li>
      <li><b>PAY ON TIME:</b> not paying allows legal action.</li></ul></div>` };
  const about = (t) => `<ul><li>The EMON OVERRUNS E-PORTAL belongs to <b>${esc(co())}</b>, ${esc(addr())}, managed by <b>EMON HASAN</b> (${esc(C.company.email)}).</li>
      <li>This <b>${esc(TYPES[t])}</b> binds ${esc(WHO[t])}. Ticking <b>"I have read all and I agree"</b> and pressing <b>Submit</b> accepts all of it.</li></ul>`;
  const PIN = () => `<ul><li>Your <b>Public ID</b> (QR) and <b>Private PIN</b> open your account. <b>Keep the PIN secret.</b></li>
      <li>Everything done with them is <b>your act</b>.</li>
      <li>Lost papers or PIN known by others? <b>Tell the office at once.</b> 5 wrong PINs lock it for 15 minutes.</li></ul>`;
  const ESIGN_CUST = () => `<ul><li>Under the <b>E-Commerce Act (RA 8792)</b>, your signatures on forms, orders and receipts, and every confirmation with your Public ID and PIN, are <b>binding like your handwritten signature</b>.</li></ul>`;
  function sectionsFor(t) {
    const x = Object.fromEntries(SECTIONS().map(([h, b]) => [h.replace(/^\d+\.\s*/, ""), b]));
    const k = (name) => [name, x[name]];
    const list = {
      portal: [["ABOUT THE PORTAL AND THESE TERMS", about(t)], k("TERMS OF USE"), k("DATA PRIVACY NOTICE AND CONSENT (REPUBLIC ACT No. 10173)"), k("CONFIDENTIALITY AND NON-DISCLOSURE"),
        k("ELECTRONIC SIGNATURE CONSENT"), k("RECORDS MADE IN THE PORTAL, CHARGES AND PAYMENT"), k("THE INFORMATION YOU GIVE IS TRUE"), k("LOCATION"), k("RECORD OF YOUR ACCEPTANCE"), k("CHANGES AND GOVERNING LAW")],
      employee: [["ABOUT THE PORTAL AND THIS AGREEMENT", about(t)], ["RESPONSIBILITY FOR WHAT YOU RECORD", x["FOR EMPLOYEES AND STAFF: RESPONSIBILITY FOR WHAT YOU RECORD"]],
        k("CONFIDENTIALITY AND NON-DISCLOSURE"), k("ELECTRONIC SIGNATURE CONSENT"), k("THE INFORMATION YOU GIVE IS TRUE"), k("LOCATION"),
        k("RECORD OF YOUR ACCEPTANCE"), k("CHANGES AND GOVERNING LAW")],
      customer: [["ABOUT THE PORTAL AND THIS AGREEMENT", about(t)], k("THE INFORMATION YOU GIVE IS TRUE"), ["YOUR ACCOUNT RECORDS, CHARGES AND PAYMENT", x["RECORDS MADE IN THE PORTAL, CHARGES AND PAYMENT"]],
        ["YOUR PUBLIC ID AND PRIVATE PIN", PIN()], k("DATA PRIVACY NOTICE AND CONSENT (REPUBLIC ACT No. 10173)"), ["ELECTRONIC SIGNATURE CONSENT", ESIGN_CUST()],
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
      <div class="vf-sub"><b>${esc(TYPES[t])} · ACCEPTED ON ${esc(E.dateTime(data.accepted_at))}</b></div>
      <table class="vf-fields"><tbody><tr><th>Acceptance No</th><td>${esc(data.ref_no)}</td></tr><tr><th>Agreement</th><td>${esc(TYPES[t])}</td></tr>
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

  // ---------- Legal Terms page (menu OTHER) ----------
  V.legal = async () => {
    E.shell("legal", "Legal Terms", `<div id="lgRes">${busy()}</div>`);
    const here = E.stillHere();
    await syncVersion();
    const [acc, profs, rej] = await Promise.all([
      E.allRows(() => sb.from("legal_acceptances").select("*").order("accepted_at", { ascending: false }), 1000, 2000),
      isAdmin() ? sb.from("profiles").select("id, full_name, email, role, status").order("full_name") : Promise.resolve({ data: [] }),
      isAdmin() ? sb.from("legal_rejections").select("*").order("rejected_at", { ascending: false }).limit(500).then((r) => r, () => ({ data: [] })) : Promise.resolve({ data: [] })]);
    if (!here() || !$("#lgRes")) return;
    if (acc.error) { $("#lgRes").innerHTML = `<div class="empty">The server needs update 3.69 first (073_legal_terms.sql).</div>`; return; }
    const rows = (acc.data || []).filter((r) => isCurrent(r.terms_version)); // 3.73: only the latest version shows (the older ones stay kept on the server)
    // 3.73.4: one line per person — the latest; a rejection shows only when the person has not agreed after it
    const who = (r) => r.user_id || r.customer_id || r.id;
    const agreedAt = new Map(); rows.forEach((r) => { const k = who(r) + "|" + r.terms_version; if (!agreedAt.has(k)) agreedAt.set(k, r.accepted_at); });
    const seenRej = new Set();
    const rejected = (rej.data || []).filter((r) => isCurrent(r.terms_version) && !(agreedAt.get(who(r) + "|" + r.terms_version) > r.rejected_at) && !seenRej.has(who(r)) && seenRej.add(who(r)));
    if (!isAdmin()) {
      const needs = needsOf(S.profile);
      $("#lgRes").innerHTML = needs.map((t) => {
        const mine = rows.find((r) => r.terms_version === VER(t));
        return `<fieldset class="opt"><legend>${esc(TYPES[t])}</legend>${mine ? `<div class="banner ok">✅ You accepted it on <b>${esc(E.dateTime(mine.accepted_at))}</b> · ${esc(mine.ref_no || "")}</div>` : `<div class="banner warn">Not accepted yet.</div>`}
          <div class="btnrow"><button type="button" class="btn" data-read="${t}">${ic("doc")} Read</button><button type="button" class="btn primary" data-pr="${t}">${ic("print")} Print / Download</button></div></fieldset>`;
      }).join("");
      $$("#lgRes [data-read]").forEach((b) => (b.onclick = () => showTerms(b.dataset.read)));
      $$("#lgRes [data-pr]").forEach((b) => (b.onclick = () => printTerms(rows.find((r) => r.terms_version === VER(b.dataset.pr)) || null, b.dataset.pr)));
      return;
    }
    const has = new Set(rows.map((r) => `${r.user_id}|${r.terms_version}`));
    const missingOf = (p) => needsOf(p).filter((t) => !has.has(`${p.id}|${VER(t)}`));
    const waiting = (profs.data || []).filter((p) => p.status === "active" && missingOf(p).length);
    const done = { size: (profs.data || []).filter((p) => p.status === "active" && !missingOf(p).length).length };
    const custOk = new Set(rows.filter((r) => r.customer_id && r.terms_version === VER("customer")).map((r) => r.customer_id)).size;
    const byWho = new Map(); rows.forEach((r) => { const k = who(r); if (!byWho.has(k)) byWho.set(k, []); byWho.get(k).push(r); });
    const people = [...byWho.values()].map((all) => ({ ...all[0], all, kinds: all.map((r) => TYPES[typeOf(r.terms_version)]).reverse().join(" + ") }));
    const printAll = async (p) => { const all = p.all.slice().reverse(), prs = await Promise.all(all.map(proofOf)); E.openPreview(`${p.kinds} ${p.full_name || ""}`, all.flatMap((r, i) => pages(r, undefined, prs[i])), { locked: true }); };
    const draw = () => {
      const q = ($("#lgQ")?.value || "").trim().toLowerCase();
      const list = people.filter((r) => !q || [...r.all.map((x) => x.ref_no), r.full_name, r.email, r.ip_address, r.device, r.role, r.kinds].some((x) => String(x || "").toLowerCase().includes(q)));
      $("#lgList").innerHTML = E.grid({ cols: [
        { label: "Acceptance No", get: (r) => r.ref_no || "" }, { label: "Name", get: (r) => r.full_name || "" }, { label: "Email", get: (r) => r.email || "" },
        { label: "Role", get: (r) => E.roleName(r.role) }, { label: "Agreement", get: (r) => r.kinds },
        { label: "Accepted On", get: (r) => E.dateTime(r.accepted_at) }, { label: "IP Address", get: (r) => r.ip_address || "" },
        { label: "Location", get: (r) => (r.location?.status === "allowed" ? "✔ FOUND" : "") },
        { label: "Device", get: (r) => String(r.device || "").split(" · ").slice(0, 3).join(" · ") }], rows: list, onRow: true, empty: "No acceptance matches." });
      E.bindGrid($("#lgList"), list, printAll);
    };
    $("#lgRes").innerHTML = `<div class="tiles"><div class="tile"><span class="tile-ic">${ic("shield")}</span><div class="k">Accepted</div><div class="v">${done.size}</div><small>portal + employee agreements</small></div>
        <div class="tile"><span class="tile-ic">${ic("clock")}</span><div class="k">Not Accepted</div><div class="v">${waiting.length}</div><small>active logins</small></div>
        <div class="tile"><span class="tile-ic">${ic("check")}</span><div class="k">Customers</div><div class="v">${custOk}</div><small>customer agreement</small></div>
        <div class="tile"><span class="tile-ic">${ic("doc")}</span><div class="k">People Agreed</div><div class="v">${people.length}</div></div></div>
      <div class="btnrow">${Object.entries(TYPES).map(([t, n]) => `<button type="button" class="btn" data-pt="${t}">${ic("print")} ${esc(n)}</button>`).join("")}</div>
      <div class="btnrow"><input type="search" id="lgQ" placeholder="Find by name, email, acceptance no, agreement, IP or device" style="flex:1;min-width:200px"></div>
      <div id="lgList"></div>
      ${waiting.length ? `<h3 class="sec">Not Yet Accepted</h3><p class="muted">They see the agreements the next time they sign in; the portal opens for them only after they submit.</p>
        <table class="grid"><thead><tr><th>Name</th><th>Email</th><th>Role</th><th>Still to Accept</th></tr></thead><tbody>${waiting.map((p) => `<tr><td>${esc(p.full_name || "")}</td><td>${esc(p.email || "")}</td><td>${esc(E.roleName(p.role))}</td><td>${esc(missingOf(p).map((t) => TYPES[t]).join(", "))}</td></tr>`).join("")}</tbody></table>` : ""}`;
    if (rejected.length) $("#lgRes").insertAdjacentHTML("beforeend", `<h3 class="sec">Rejected (${rejected.length})</h3><p class="muted">They were signed out at once and cannot use the portal until they agree.</p>
      <table class="grid"><thead><tr><th>Date / Time</th><th>Name</th><th>Email</th><th>Role</th><th>Agreement</th><th>IP Address</th><th>Device</th></tr></thead><tbody>${rejected.map((r) => `<tr><td>${esc(E.dateTime(r.rejected_at))}</td><td>${esc(r.full_name || "")}</td><td>${esc(r.email || "")}</td><td>${esc(E.roleName(r.role))}</td><td>${esc(TYPES[typeOf(r.terms_version)])}</td><td>${esc(r.ip_address || "")}</td><td>${esc(String(r.device || "").split(" · ").slice(0, 3).join(" · "))}</td></tr>`).join("")}</tbody></table>`);
    $$("#lgRes [data-pt]").forEach((b) => (b.onclick = () => printTerms(null, b.dataset.pt)));
    $("#lgQ").oninput = draw;
    draw();
  };

  // ---------- 3.69: CUSTOMER SIGN IN: scan the Public ID QR, type the Private PIN; agree; VERIFIED ----------
  const CUST_KEY = /EO[0-9A-F]{40}/i;
  function renderCustLogin(scanned = "") {
    let pub = "";
    E.authFrame("Customer Sign In", `<form class="wbody login-form" id="cuForm" novalidate>
      ${E.brandBlock()}
      <div class="cl-scan"><button type="button" class="btn big primary" id="cuCam">${ic("camera")} Scan My Public ID</button>
        <div class="cl-read" id="cuRead" hidden></div></div>
      <div id="cuStep" hidden>
        <label class="fl" for="cuPin">Private PIN</label>
        <input type="password" id="cuPin" autocomplete="off" autocapitalize="characters" spellcheck="false" maxlength="20" placeholder="XXXX-XXXX-XXXX" inputmode="text">
        <button class="btn primary big" type="submit">Sign In</button></div>
      
      <div class="login-links"><button type="button" class="linkbtn" id="cuBack">Back to Sign In</button></div></form>`);
    const take = (t) => {
      const m = String(t || "").match(CUST_KEY);
      if (!m) return toast("This is not an EMON OVERRUNS customer Public ID. Scan the QR code of your Public ID.", true);
      pub = m[0].toUpperCase();
      const r = $("#cuRead"); r.hidden = false; r.innerHTML = `${ic("check")} Public ID ${esc(pub.slice(0, 6))}…${esc(pub.slice(-4))}`;
      $("#cuStep").hidden = false; $("#cuPin").focus();
    };
    $("#cuCam").onclick = () => E.scanDialog(take, { title: "Scan Your Public ID", hint: "Hold the QR code of your Public ID in front of the camera." });
    if (scanned) take(scanned); // 3.90: already scanned on Sign In
    $("#cuBack").onclick = () => E.route();
    $("#cuForm").onsubmit = async (e) => {
      e.preventDefault();
      const pin = $("#cuPin").value.trim();
      if (!pub) return toast("Please scan your Public ID first.", true);
      if (!pin) { toast("Please enter your Private PIN.", true); return $("#cuPin").focus(); }
      E.setBusy(e.target, true, "Signing in");
      await syncVersion();
      const { data, error } = await sb.rpc("customer_portal", { p_public: pub, p_pin: pin, p_version: VER("customer") });
      E.setBusy(e.target, false);
      if (error) return fail(error, "Could not sign in");
      if (!data?.ok) { $("#cuPin").value = ""; $("#cuPin").focus(); return toast(data?.error || "Wrong Public ID or Private PIN.", true); }
      const open = (d) => custHome(d, () => E.route(), { pub, pin });
      if (data.agreed) return open(data);
      show({ type: "customer", who: `${data.name} (${data.account_no || ""})`, onOut: () => renderCustLogin(),
        onReject: (dev) => sb.rpc("customer_reject_terms", { p_public: pub, p_pin: pin, p_version: VER("customer"), p_device: dev }),
        onSubmit: async (hash, dev, extra = {}) => {
          const base = { p_public: pub, p_pin: pin, p_version: VER("customer"), p_hash: hash, p_device: dev };
          let r = await sb.rpc("customer_accept_terms", { ...base, p_details: extra.details || null, p_location: extra.location || null, p_signature: extra.signature || null });
          if (r.error && /function|schema cache|PGRST202/i.test(r.error.message + (r.error.code || ""))) r = await sb.rpc("customer_accept_terms", base); // the server has not 076 yet
          return r.error ? { ok: false, error: r.error.message } : r.data; },
        after: (r) => open({ ...data, agreed: r }) });
    };
  }
  function custHome(d, out, key = {}) {
    const peso = (n) => Number(n || 0).toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    // 3.74: no agreement button once agreed (it shows only once); the history and the SOA instead
    E.authFrame("My Account", `<div class="wbody login-form cust-home">
      ${E.brandBlock()}<h3 class="cust-name${Number(d.credit_limit) >= 1000000 ? " vip-customer-name" : ""}">${esc(d.name)}<small>${esc([d.business_name, d.account_no].filter(Boolean).join(" · "))}</small></h3>
      <div class="cust-ver ${d.agreed ? "ok" : ""}">${d.agreed ? "✅ <b>VERIFIED</b>" : "<b>NOT VERIFIED</b>"}</div>
      <table class="grid cust-tbl"><tbody>
        <tr><th>Account No</th><td>${esc(d.account_no || "")}</td></tr><tr><th>Account Status</th><td>${E.pill(d.status)}</td></tr>
        <tr><th>Customer Since</th><td>${esc(E.mdy(d.opened) || "")}</td></tr>
        ${d.credit_limit != null ? `<tr><th>Credit Limit</th><td>PHP ${peso(d.credit_limit)}</td></tr>` : ""}
        ${d.balance_due != null ? `<tr><th>Balance Due</th><td><b>PHP ${peso(d.balance_due)}</b></td></tr>` : ""}</tbody></table>
      <div id="chHist" class="cust-hist">${busy()}</div>
      
      <div class="btnrow"><button type="button" class="btn primary" id="chOut">Sign Out</button></div></div>`);
    $("#chOut").onclick = out;
    if (key.pub && key.pin && d.agreed) custHistory(key);
    else if ($("#chHist")) $("#chHist").innerHTML = "";
  }
  // 3.88: the tracking of a customer's order: where it is now, and every step with its date and time
  const C_TRACK = { sorting: "SORTING", preparing: "PREPARING", assigned: "ASSIGNED FOR DELIVERY", out_for_delivery: "OUT FOR DELIVERY" };
  function custSteps(o) {
    const t = o.tracking || [], last = (k) => [...t].reverse().find((x) => x.step === k);
    return [["ORDER CREATED", o.order_date], ["CONFIRMED", o.approved_at], ...Object.keys(C_TRACK).map((k) => [C_TRACK[k], last(k)?.at, k === "assigned" ? last(k)?.employee : ""]),
      ["DELIVERED", o.delivered_at], ["COMPLETED", o.completed_at], ...(o.proof_photos ? [["PROOF OF DELIVERY", null, `${o.proof_photos} photo(s)`, true]] : [])];
  }
  function custTrack(o) {
    if (o.status === "cancelled") return { pill: ["rejected", "CANCELLED"], at: null };
    const done = custSteps(o).filter((x) => x[1]);
    const lastDone = done.reduce((m, x) => (!m || String(x[1]) >= String(m[1]) ? x : m), null);
    return { pill: [o.status === "completed" ? "applied" : o.status === "pending" ? "pending" : "approved", lastDone ? lastDone[0] : "ORDER CREATED"], at: lastDone?.[1] || null };
  }
  function custTrackShow(o) {
    if (!o) return;
    // 3.98: the same tracking as in the office: the newest on top, with the car plate no of the delivery
    const SAY = { sorting: "Order is being sorted", preparing: "Order is being prepared", assigned: "Delivery person assigned", out_for_delivery: "Order is out for delivery" };
    const ev = [], add = (at, t, lines = [], cls = "") => { if (at) ev.push({ at, t, lines, cls }); };
    add(o.created_at || o.order_date, "Order created");
    add(o.approved_at, "Order confirmed");
    if (Number(o.boxes_added) > 0) add(o.boxes_at, "Box serials added", [`${Number(o.boxes_added)} of ${Number(o.total_boxes || 0)} box(es)`]);
    for (const t of o.tracking || []) add(t.at, SAY[t.step] || String(t.step || "").toUpperCase(), [t.employee ? `Delivery person: ${esc(t.employee)}` : ""]);
    add(o.delivered_at, "Order has been delivered", [o.proof_photos ? `Proof of delivery: ${Number(o.proof_photos)} photo(s) on record` : "", o.plate_no ? `License Plate Number: <b>${esc(o.plate_no)}</b>` : "", o.vehicle_type ? `Type of Car: <b>${esc(o.vehicle_type)}</b>` : ""]);
    if (o.completed_at && (!o.delivered_at || Math.abs(new Date(o.completed_at) - new Date(o.delivered_at)) > 120000)) add(o.completed_at, "Order completed");
    const next = o.status === "pending" ? "Waiting for approval" : o.status === "approved" && !o.delivered_at ? "On the way: sorting, then delivery" : "";
    const body = E.orderTimeline ? `<section class="trk">${E.orderTimeline(ev, next)}</section>` : "";
    const m = E.modal(`Tracking — ${o.order_no}`, body, `<button type="button" class="btn" data-x>Close</button>`);
    $("[data-x]", m.el).onclick = m.close;
  }
  // 3.74: the customer's orders, invoices, payments and the SOA (current month first; earlier months to choose)
  async function custHistory(key) {
    const box = $("#chHist");
    const { data, error } = await sb.rpc("customer_history", { p_public: key.pub, p_pin: key.pin });
    if (!box || !box.isConnected) return;
    if (error || !data?.ok) { box.innerHTML = /customer_history|schema cache|PGRST202/.test(error?.message || "") ? "" : `<div class="banner warn">${esc(data?.error || error?.message || "Could not load your history.")}</div>`; return; }
    const peso = (n) => Number(n || 0).toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const soa = E.custSoa ? E.custSoa(data) : null;
    const tbl = (title, head, rows, empty) => `<h4 class="cust-h">${esc(title)}</h4>${rows.length ? `<div class="tblwrap"><table class="grid cust-list"><thead><tr>${head.map((h, i) => `<th${i >= head.length - 1 ? ' class="num"' : ""}>${esc(h)}</th>`).join("")}</tr></thead><tbody>${rows.join("")}</tbody></table></div>` : `<div class="muted small">${esc(empty)}</div>`}`;
    const cur = soa?.months[0];
    box.innerHTML = `${soa ? `<div class="cust-soa"><div><small>STATEMENT OF ACCOUNT</small><b>${esc(soa.monthText(cur).toUpperCase())} (TO DATE)</b><span>${esc(soa.period(cur).no)}</span></div>
        <button type="button" class="btn primary" id="chSoa">${ic("download")} Download SOA</button></div>
        ${soa.months.length > 1 ? `<div class="btnrow"><select id="chSoaM">${soa.months.map((m, i) => `<option value="${m}">${esc(soa.monthText(m).toUpperCase())}${i ? "" : " (TO DATE)"}</option>`).join("")}</select><button type="button" class="btn" id="chSoaOld">${ic("print")} Other Month</button></div>` : ""}` : ""}
      ${tbl("MY ORDERS", ["Order No", "Date", "Status", "Boxes", "Amount"], (data.orders || []).slice(0, 30).map((o, oi) => `<tr class="click" data-co="${oi}"><td>${esc(o.order_no || "")}</td><td>${esc(E.mdy(o.order_date))}</td><td>${E.pill(...custTrack(o).pill)}<br><small>${esc(custTrack(o).at ? E.dateTime(custTrack(o).at) : "")}</small></td><td>${esc(String(o.total_boxes || 0))}</td><td class="num">${peso(o.total_amount)}</td></tr>`), "No orders yet.")}
      ${tbl("MY INVOICES", ["Invoice No", "Date", "Status", "Balance", "Amount"], (data.invoices || []).slice(0, 30).map((i) => `<tr><td>${esc(E.insOfInvoice?.(i) ? `COVERAGE ${E.insOfInvoice(i)}` : i.invoice_no || "")}</td><td>${esc(E.mdy(i.invoice_date))}</td><td>${E.pill(i.pay_status || "")}</td><td>${peso(i.balance)}</td><td class="num">${peso(i.total_amount)}</td></tr>`), "No invoices yet.")}
      ${tbl("MY PAYMENTS", ["Receipt No", "Date", "Amount"], (data.payments || []).slice(0, 30).map((p) => `<tr><td>${esc(p.receipt_no || "")}</td><td>${esc(E.mdy(p.paid_date))}</td><td class="num">${peso(p.amount)}</td></tr>`), "No payments yet.")}`;
    $$("[data-co]", box).forEach((tr) => (tr.onclick = () => custTrackShow((data.orders || [])[Number(tr.dataset.co)]))); // 3.88: the tracking
    if ($("#chSoa")) $("#chSoa").onclick = () => soa.print(cur);
    if ($("#chSoaOld")) $("#chSoaOld").onclick = () => soa.print($("#chSoaM").value);
  }
  // VERIFIED on the customer profile (staff)
  async function custVerified(el, customerId) {
    if (!el) return;
    const { data, error } = await sb.rpc("customer_legal", { p_customer: customerId });
    if (error || !el.isConnected) return;
    if (data && isAdmin()) {
      el.innerHTML = `<button type="button" class="ver-badge" title="Open the customer's signed agreement (PDF) · ${esc(E.dateTime(data.accepted_at))} · ${esc(data.ref_no || "")}">${ic("check")} VERIFIED</button>`;
      el.firstChild.onclick = async () => { const { data: a } = await sb.from("legal_acceptances").select("*").eq("customer_id", customerId).order("accepted_at", { ascending: false }).limit(1).maybeSingle(); if (a) printTerms(a); };
      return;
    }
    el.innerHTML = data ? `<span class="ver-badge" title="Agreed to all the legal terms on ${esc(E.dateTime(data.accepted_at))} · ${esc(data.ref_no || "")}">${ic("check")} VERIFIED</span>` : `<span class="ver-badge no" title="The customer has not signed in and agreed to the legal terms yet">NOT VERIFIED</span>`;
  }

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
  async function locationGate() {
    if (!S.session || !S.profile?.role || S.profile.role === "admin" || locOn || $(".loc-ov")) return; // 3.99.494: every employee login (staff, co-admin, view only)
    const l = await getLocation(); sendLoc(l);
    if (!locTimer) locTimer = setInterval(async () => { if (document.visibilityState !== "visible" || !S.session) return; const x = await getLocation(); sendLoc(x); if (x.status !== "allowed") locWin(); }, 5 * 60 * 1000);
    if (l.status === "allowed") { locOn = true; return; }
    locWin();
  }
  function locWin() {
    if ($(".loc-ov")) return; locOn = false;
    const ov = document.createElement("div"); ov.className = "legal-ov loc-ov";
    ov.innerHTML = `<div class="legal-win loc-win" role="dialog" aria-modal="true" aria-labelledby="locT"><div class="loc-ic">${ic("pin")}</div><b id="locT">Allow Location</b>
      <p>Location must be ON to use the portal (Terms · Location).</p>
      <ol><li>Phone or iPad: <b>Settings › Privacy › Location</b> › your browser › <b>Allow</b></li><li>Browser: tap the <b>lock icon</b> beside the address › <b>Location › Allow</b></li></ol>
      <div class="btnrow"><button type="button" class="btn primary" id="locTry">${ic("check")} Try Again</button><button type="button" class="btn" id="locOut">${ic("x")} Sign Out</button></div></div>`;
    document.body.appendChild(ov);
    $("#locTry", ov).onclick = async (e) => { const b = e.currentTarget; b.disabled = true; const l = await getLocation(); b.disabled = false; sendLoc(l);
      if (l.status === "allowed") { locOn = true; ov.remove(); toast("Location access allowed. Thank you."); } else toast("Location is still off.", true); };
    $("#locOut", ov).onclick = async () => { ov.remove(); await sb.auth.signOut({ scope: "local" }); location.reload(); };
  }
  Object.assign(E, { locationGate, legalGate, legalWarm, showTerms, printTerms, legalVerify, renderCustLogin, custVerified, legalVersion: () => VER("portal") });
})();
