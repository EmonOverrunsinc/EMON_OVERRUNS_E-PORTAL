/* EMON OVERRUNS — 3.69: LEGAL TERMS, DATA PRIVACY, CONFIDENTIALITY AND ELECTRONIC SIGNATURE CONSENT.
   After signing in, every login reads the terms, ticks "I have read all and I agree" and presses Submit. The server keeps
   each acceptance for good (073_legal_terms.sql): who, the version and SHA-256 fingerprint of the exact text, date and
   time, device and IP address. The agreements of a person are in the employee's profile (Information) and on My Profile. */
(function () {
  "use strict";
  const E = window.EO;
  const { sb, S, C, esc, mdy, $, $$, isAdmin, toast, fail, ic } = E;

  // 3.99.793: ONE USER AGREEMENT for every login (from version 5 on, SQL 329). Before it there were two: PORTAL TERMS OF USE
  // (every login) and EMPLOYEE AGREEMENT (employees and staff); the ones already agreed keep their own text, record and paper.
  // (3.99.640: the CUSTOMER AGREEMENT is closed: customers do not sign in.)
  // the current version comes from the server (company_settings.legal_version, 078) so the screen and the server rule
  // always ask for the same one; a new version = everyone agrees again
  let REL = "3.72 · NOVEMBER 02 2026";
  let synced = null;
  const syncVersion = () => (synced ||= sb.from("company_settings").select("legal_version").eq("id", 1).maybeSingle()
    .then(({ data, error }) => { if (!error && data?.legal_version) REL = data.legal_version; }, () => {}));
  syncVersion();
  const TYPES = { user: "USER AGREEMENT", portal: "PORTAL TERMS OF USE", employee: "EMPLOYEE AGREEMENT" }; // 3.99.640: no customer agreement (customers do not sign in)
  const NAME = (t) => TYPES[t] || "CUSTOMER AGREEMENT (CLOSED)";
  const VER = (t) => `${t.toUpperCase()} ${REL}`;
  const one = () => parseInt(REL, 10) >= 5; // SQL 329 is there: the one USER AGREEMENT
  const typeOf = (v) => (/^USER /.test(v || "") ? "user" : /^EMPLOYEE /.test(v || "") ? "employee" : /^CUSTOMER /.test(v || "") ? "customer" : "portal");
  const needsOf = (p) => (one() ? ["user"] : ["staff", "coadmin"].includes(p?.role) ? ["portal", "employee"] : ["portal"]);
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
      <li>The EMON OVERRUNS ERP SYSTEM (website and apps) belongs to <b>${esc(co())}</b>, ${esc(addr())}.</li>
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
  // 3.99.793: THE USER AGREEMENT: every point of the Portal Terms of Use and of the Employee Agreement, each one time.
  // Write ERP SYSTEM here, never the name of today: named() below changes it. After it is live this text never changes: another text = a new version, and everyone agrees again.
  const USER_SECTIONS = () => [
    ["ABOUT THIS AGREEMENT", `<ul>
      <li>The EMON OVERRUNS ERP SYSTEM (website and apps) belongs to <b>${esc(co())}</b>, ${esc(addr())}.</li>
      <li>It is managed by <b>EMON HASAN</b>, Managing Director and Data Protection Officer (${esc(C.company.email)}).</li>
      <li>This <b>USER AGREEMENT</b> binds <b>every person who signs in</b>. It takes the place of the Portal Terms of Use and the Employee Agreement.</li>
      <li>Ticking <b>"I have read all and I agree"</b>, typing your full name and pressing <b>Submit</b> means you accept all of it.</li></ul>`],
    ["USE OF THE ERP SYSTEM", `<ul>
      <li>Use it <b>only for your work</b> and only the menus given to you.</li>
      <li>Your <b>login, password, PIN and ID card are personal</b>. Never share them. Everything done with your login is your act.</li>
      <li>Every action is <b>recorded</b>: who, what, when, device, IP address and location.</li>
      <li><b>Forbidden:</b> opening menus not given to you, breaking the security, bulk copying, photos or screenshots, sending data outside.</li>
      <li>${esc(co())} may <b>stop any login at any time</b>.</li></ul>`],
    ["RESPONSIBILITY FOR WHAT YOU RECORD", `<ul>
      <li><b>Check every record before you submit.</b> Submitting means it is true, correct and complete.</li>
      <li>A <b>wrong, missing or misleading record is your responsibility</b>: loss, discipline and legal action where the law allows.</li>
      <li>Every record keeps your name, Digital Signature, time, device and IP address. <b>You cannot deny it.</b></li>
      <li>Found a mistake? <b>Report it and ask for a correction.</b> Never hide or delete a record.</li></ul>`],
    ["CONFIDENTIALITY", `<ul>
      <li><b>Everything in the ERP System is confidential</b> and belongs to ${esc(co())}: customers, balances, prices, stock, payroll, employees and documents.</li>
      <li><b>Never</b> leak, share, copy, photo, screenshot, forward or sell it, <b>during and after</b> your work.</li>
      <li><b>Leaking data is a crime:</b> Data Privacy Act of 2012 (up to 6 years in jail, up to PHP 5,000,000 fine), Cybercrime Prevention Act of 2012, Revised Penal Code.</li>
      <li>A breach is a <b>just cause for dismissal</b> and you pay all damages.</li>
      <li>Report a leak, wrong access, lost phone or lost ID card <b>within 24 hours</b>.</li></ul>`],
    ["DATA PRIVACY AND CONSENT (REPUBLIC ACT No. 10173)", `<ul>
      <li><b>We keep:</b> names, contacts, IDs, photos, signatures, payroll, accounts, orders, payments, device, IP address and location.</li>
      <li><b>Why:</b> to run the business, pay salaries, deliver, collect, keep the ERP System secure and follow the law.</li>
      <li><b>Where:</b> secure encrypted cloud servers. Kept as long as the business and the law need.</li>
      <li><b>Your rights:</b> to know, see, correct, object and complain to the National Privacy Commission. Write to ${esc(C.company.email)}.</li></ul>`],
    ["LOCATION", `<ul>
      <li><b>Employees must allow location</b> on every device used for the ERP System.</li>
      <li>It is <b>recorded while the ERP System is open</b> (when you sign in and every few minutes).</li>
      <li><b>Only the Director</b> can see it, to check work and security.</li>
      <li>If location is off, the ERP System asks again <b>every time</b> until it is allowed.</li></ul>`],
    ["ELECTRONIC SIGNATURE (REPUBLIC ACT No. 8792)", `<ul>
      <li>Under the <b>E-Commerce Act</b>, an electronic signature is as valid as a handwritten one.</li>
      <li>Your <b>approved signature, your Digital Signature and every Submit, Save or Approve</b> with your login are your signature.</li>
      <li>Every document of the ERP System with your name is <b>binding</b>, and you will not deny it.</li></ul>`],
    ["RECORDS, CHARGES AND PAYMENT", `<ul>
      <li>Every record of the ERP System (invoices, payments, charges, statements, vouchers, payroll) is an <b>official original record</b>, also when printed or downloaded.</li>
      <li>The <b>balance shown is the amount owed</b>.</li>
      <li><b>Mistake?</b> Contact the office <b>within 7 days</b> (${esc(C.company.email)}). After 7 days the record is taken as correct.</li>
      <li><b>Not paid on time:</b> deliveries stop, the account can be closed, and <b>legal action</b> can be taken (civil case, small claims, BP 22 for bounced checks, estafa).</li>
      <li>These records can be used as <b>evidence</b> in any office or court.</li></ul>`],
    ["THE INFORMATION YOU GIVE IS TRUE", `<ul>
      <li>All information and documents you give are <b>true, correct and complete</b>.</li>
      <li>Tell the office <b>at once</b> when your address, phone or details change.</li>
      <li><b>False information</b> can close your account and may be punishable by law.</li></ul>`],
    ["RECORD OF YOUR AGREEMENT", `<ul>
      <li>When you press <b>Submit</b>, the server keeps for good: your full name and the name you typed, employee number, position, mobile, email, address, date hired, store or office and photo;</li>
      <li>the time you signed in, opened this agreement and submitted it, and that you read it to the end;</li>
      <li>your device, if it is your trusted device, browser, screen, IP address and location; and the fingerprint (SHA-256) of this exact text, with its own number.</li>
      <li><b>Why:</b> it is the proof that you, and nobody else, read and agreed. <b>Nobody can change or delete it.</b></li>
      <li>ID numbers, bank details and passwords are not part of this record. You can see and print it on My Profile.</li></ul>`],
    ["CHANGES AND LAW", `<ul>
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
  const about = (t) => `<ul><li>The EMON OVERRUNS ERP SYSTEM belongs to <b>${esc(co())}</b>, ${esc(addr())}, managed by <b>EMON HASAN</b> (${esc(C.company.email)}).</li>
      <li>This <b>${esc(TYPES[t])}</b> binds ${esc(WHO[t])}. Ticking <b>"I have read all and I agree"</b> and pressing <b>Submit</b> accepts all of it.</li></ul>`;
  // THE NAME IN THE AGREEMENTS. An agreement keeps the text it was signed with, so its fingerprint and its paper stay exactly as
  // agreed. The texts above are written with the name of 3.99.736 (ERP SYSTEM) and must stay so: named() puts the name of today
  // (only EMON OVERRUNS), or for a signed one the name of its day: old = "bms" (BUSINESS MANAGEMENT SOFTWARE, 3.99.810 to 3.99.867), "erp" or "portal" (E-PORTAL, before 3.99.736)
  const OLD_NAMES = ["bms", "erp", "portal"];
  const named = (html, old) => (old === "erp" ? html : old === "portal" ? html.replaceAll("EMON OVERRUNS ERP SYSTEM", "EMON OVERRUNS E-PORTAL")
    : old === "bms" ? html.replaceAll("EMON OVERRUNS ERP SYSTEM (website and apps)", "EMON OVERRUNS BUSINESS MANAGEMENT SOFTWARE (BMS, website and apps)").replaceAll("EMON OVERRUNS ERP SYSTEM", "EMON OVERRUNS BUSINESS MANAGEMENT SOFTWARE (BMS)").replace(/ERP S(YSTEM|ystem)/g, "BMS")
    : html.replaceAll("The EMON OVERRUNS ERP SYSTEM (website and apps) belongs", "The EMON OVERRUNS website and apps belong").replaceAll("The EMON OVERRUNS ERP SYSTEM belongs", "The EMON OVERRUNS website and apps belong").replace(/ERP S(YSTEM|ystem)/g, "system"));
  function sectionsFor(t, old = "") {
    if (t === "user") return USER_SECTIONS().map(([h, b], i) => [`${i + 1}. ${named(h, old)}`, named(b, old)]);
    const x = Object.fromEntries(SECTIONS().map(([h, b]) => [h.replace(/^\d+\.\s*/, ""), b]));
    const k = (name) => [name, x[name]];
    const list = {
      portal: [["ABOUT THE PORTAL AND THESE TERMS", about(t)], k("TERMS OF USE"), k("DATA PRIVACY NOTICE AND CONSENT (REPUBLIC ACT No. 10173)"), k("CONFIDENTIALITY AND NON-DISCLOSURE"),
        k("ELECTRONIC SIGNATURE CONSENT"), k("RECORDS MADE IN THE PORTAL, CHARGES AND PAYMENT"), k("THE INFORMATION YOU GIVE IS TRUE"), k("LOCATION"), k("RECORD OF YOUR ACCEPTANCE"), k("CHANGES AND GOVERNING LAW")],
      employee: [["ABOUT THE PORTAL AND THIS AGREEMENT", about(t)], ["RESPONSIBILITY FOR WHAT YOU RECORD", x["FOR EMPLOYEES AND STAFF: RESPONSIBILITY FOR WHAT YOU RECORD"]],
        k("CONFIDENTIALITY AND NON-DISCLOSURE"), k("ELECTRONIC SIGNATURE CONSENT"), k("THE INFORMATION YOU GIVE IS TRUE"), k("LOCATION"),
        k("RECORD OF YOUR ACCEPTANCE"), k("CHANGES AND GOVERNING LAW")] }[t];
    return [["SUMMARY", SUMMARY[t]()], ...list.map(([h, b], i) => [`${i + 1}. ${h}`, named(b, old)])];
  }
  const termsHtml = (t = "portal", old = "") => sectionsFor(t, old).map(([h, b]) => `<section class="lg-sec"><h4>${esc(h)}</h4>${b}</section>`).join("");
  const plain = (t = "portal", old = "", ver = VER(t)) => { const d = document.createElement("div"); d.innerHTML = `${ver}\n${termsHtml(t, old)}`; return d.textContent.replace(/\s+/g, " ").trim(); };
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
  // is the very text agreed (SHA-256), what the person did (the tick and Submit, with the date), and a QR anyone can scan to see
  // the acceptance on the server (SQL 210). The text alone (no person) is printed as a SPECIMEN, never as an acceptance.
  // 3.99.789: the number shown is the running one of the system (202600001, SQL 328); the QR code keeps the LT- number of the
  // record, which nobody can guess. Without SQL 328 the LT- number is shown as before
  const noOf = (acc) => acc?.no || acc?.ref_no || "";
  const withNo = async (rows) => {
    const ids = rows.filter((r) => r?.id && !r.no).map((r) => r.id);
    const m = ids.length ? await sb.rpc("legal_no", { p_ids: ids }).then((r) => r.data, () => null) : null;
    rows.forEach((r) => { if (r && m?.[r.id]) r.no = m[r.id]; });
  };
  const textCheck = (pr) => (pr?.match ? "MATCHES: THIS PRINTED TEXT IS EXACTLY THE TEXT AGREED (SAME SHA-256 FINGERPRINT)" : "THE TEXT AGREED THAT DAY HAD OTHER WORDS THAN THIS PRINT. THE FINGERPRINT BELOW IS THE ONE OF THE TEXT AGREED");
  const specimen = (t) => `<p class="lg-specnote">SPECIMEN OF ${esc(VER(t))}: THE TEXT ONLY, NOT AN ACCEPTANCE. EACH PERSON'S SIGNED COPY CARRIES THE AGREEMENT RECORD (NAME, DATE AND TIME, IP ADDRESS, DEVICE, LOCATION, TEXT FINGERPRINT), THE TICK AND SUBMIT, AND A QR TO VERIFY.</p>`;
  // 3.99.793: the record of the USER AGREEMENT: one item on each line; what was not known when the person agreed says NOT GIVEN
  const tick = (acc, t) => `<div class="lgp-tick"><i>${ic("check")}</i><span><b>I have read all and I agree</b> to all of this ${esc(TYPES[t])}.</span></div>`;
  function userRecord(acc, pr) {
    const d = acc.details || {}, when = (v) => (v ? `${E.dateTime(v)} (Philippine time)` : "");
    const rows = [["Agreement No", noOf(acc)], ["Version", acc.terms_version], ["Full Name", acc.full_name], ["EOID", d.employee_no], ["Position", d.position], ["Mobile", d.phone], ["Email", acc.email],
      ["Address", d.address], ["Date Hired", d.date_hired ? mdy(d.date_hired) : ""], ["Store or Office", d.work_place], ["Photo", d.photo_path ? "KEPT WITH THIS RECORD" : ""], ["Login ID", acc.user_id],
      ["Signed In", when(d.signed_in_at)], ["Agreement Opened", when(d.opened_at)], ["Read to the End", d.read_to_end ? "YES" : ""], ["Name Typed", d.typed_name], ["Agreed", "YES: \"I have read all and I agree\" ticked"], ["Submitted", when(acc.accepted_at)],
      ["Location", acc.location?.status === "allowed" ? locText(acc.location) : ""], ["Place", d.place], ["IP Address", acc.ip_address], ["Device", d.device_name || d.device], ["Trusted Device", d.trusted == null ? "" : d.trusted ? "YES" : "NO"],
      ["Screen, Language, Time Zone", [d.screen, d.language, d.time_zone].filter(Boolean).join(" · ")], ["Time on the Device", d.local_time], ["Browser", d.user_agent], ["Text Check", textCheck(pr)], ["Text Fingerprint (SHA-256)", acc.terms_hash]];
    return `<div class="lg-print"><section class="lg-sec lg-acc lg-lines"><h4>AGREEMENT RECORD</h4><table class="ol-grid"><tbody>${rows.map(([k, v]) => `<tr><th>${esc(k)}</th><td>${esc(String(v || "NOT GIVEN").toUpperCase())}</td></tr>`).join("")}</tbody></table>
      <p class="pdecl">THIS RECORD WAS MADE BY THE EMON OVERRUNS SERVER WHEN THE PERSON ABOVE PRESSED SUBMIT. IT CANNOT BE CHANGED OR DELETED. IT IS AN ELECTRONIC DOCUMENT AND AN ELECTRONIC SIGNATURE UNDER REPUBLIC ACT NO. 8792.</p>
      <div class="lg-proof ${pr?.photo ? "has-ph" : ""}">${pr?.photo ? `<img class="lgp-ph" src="${esc(pr.photo)}" alt="Photo">` : ""}<div class="lgp-did">${tick(acc, "user")}<span class="lgp-btn">${ic("check")} Submit</span>
          <p><b>${esc(String(acc.full_name || "").toUpperCase())}</b>${[d.employee_no, E.dateTime(acc.accepted_at)].filter(Boolean).map((x) => `<span>${esc(x)}</span>`).join("")}</p></div>
        <div class="lgp-qr"><img src="${E.qrDataUrl("EMONLT|" + acc.ref_no)}" alt="Verify QR"><small class="mono">${esc(noOf(acc))}</small><small>SCAN TO VERIFY</small></div></div></section></div>`;
  }
  function pages(acc, t = "portal", pr = null) {
    if (acc) t = typeOf(acc.terms_version);
    const head = E.printHead(TYPES[t], acc ? `<div class="mono">${esc(noOf(acc))}</div>` : `<div class="mono">SPECIMEN · NOT SIGNED</div>`);
    const secs = sectionsFor(t, pr?.old);
    if (t === "user") return [`${head}<div class="lg-print lg-cols lg-one">${secs.map(([h, b]) => `<section class="lg-sec"><h4>${esc(h)}</h4>${b}</section>`).join("")}</div>${acc ? "" : specimen(t)}`, ...(acc ? [userRecord(acc, pr)] : [])]; // the text, then the record on its own page
    const d = acc?.details || {};
    const accBox = acc ? `<div class="lg-print"><section class="lg-sec lg-acc"><h4>AGREEMENT RECORD</h4><table class="ol-grid"><tbody>
        ${[["Acceptance No", noOf(acc)], ["Agreement", TYPES[t]], ["Version", acc.terms_version], ["Name", acc.full_name], ["Role", acc.role === "admin" ? "Managing Director (full access)" : acc.role === "staff" ? "Employee (staff)" : acc.role],
          ["Email", acc.email || d.email], ["Username", d.username], ["Employee No", d.employee_no], ["Position", d.position], ["Account No", d.account_no], ["Application No", d.application_no],
          ["Business Name", d.business_name], ["Phone", d.phone], ["Public ID", d.public_id], ["Login ID", d.login_id || acc.user_id], ["Customer ID", d.customer_id || acc.customer_id],
          ["Agreed On (Date and Time)", `${E.dateTime(acc.accepted_at)} (Philippine time)`], ["Agreed", "YES — \"I have read all and I agree\" ticked and submitted"],
          ["Text Check", textCheck(pr)],
          ["Location", acc.location?.status === "allowed" ? locText(acc.location) : ""], ["IP Address", acc.ip_address || "—"], ["Device", d.device || String(acc.device || "").split(" · ").slice(0, 3).join(" · ")],
          ["Screen · Language · Time Zone", [d.screen, d.language, d.time_zone].filter(Boolean).join(" · ")], ["Device Local Time", d.local_time], ["Browser", d.user_agent || acc.device],
          ["Text Fingerprint (SHA-256)", acc.terms_hash]].filter(([, v]) => v != null && v !== "").reduce((rows, [k, v]) => {
            const cell = `<th>${esc(String(k).toUpperCase())}</th><td${String(v).length > 34 ? ' colspan="3"' : ""}>${esc(String(v).toUpperCase())}</td>`, last = rows[rows.length - 1];
            if (String(v).length <= 34 && last && last.n === 1) { last.h += cell; last.n = 2; } else rows.push({ h: cell, n: String(v).length > 34 ? 2 : 1 });
            return rows; }, []).map((r) => `<tr>${r.h}${r.n === 1 ? "<th></th><td></td>" : ""}</tr>`).join("")}
      </tbody></table>
      <p class="pdecl">THIS RECORD WAS MADE BY THE EMON OVERRUNS SERVER WHEN THE PERSON ABOVE PRESSED SUBMIT. IT CANNOT BE CHANGED OR DELETED. IT IS AN ELECTRONIC DOCUMENT AND AN ELECTRONIC SIGNATURE UNDER REPUBLIC ACT NO. 8792.</p>
      <div class="lg-proof"><div class="lgp-did">${tick(acc, t)}
          ${/agreed on the Create Account form/.test(acc.device || "") ? "" : `<span class="lgp-btn">${ic("check")} Submit</span>`}
          <p><b>${esc(String(acc.full_name || "").toUpperCase())}</b>${[d.employee_no, E.dateTime(acc.accepted_at)].filter(Boolean).map((x) => `<span>${esc(x)}</span>`).join("")}</p></div>
        <div class="lgp-qr"><img src="${E.qrDataUrl("EMONLT|" + acc.ref_no)}" alt="Verify QR"><small class="mono">${esc(noOf(acc))}</small><small>SCAN TO VERIFY</small></div></div></section></div>`
      : specimen(t);
    // 3.99.523: ONE PAGE WHEN IT FITS: the terms in two columns, the summary across the top; never a half empty page
    // (before, every page held only two parts); a long one goes on to the next page by itself
    return [`${head}<div class="lg-print lg-cols">${secs.map(([h, b]) => `<section class="lg-sec"><h4>${esc(h)}</h4>${b}</section>`).join("")}</div>${accBox}`];
  }
  // the proof for the print: is the printed text, with the version the person agreed to, the very text agreed (same fingerprint)
  async function proofOf(acc) {
    if (!acc) return null;
    const t = typeOf(acc.terms_version);
    const print = (old) => sha256(plain(t, old, acc.terms_version)).catch(() => "");
    const [h, olds, photo] = await Promise.all([print(""), Promise.all(OLD_NAMES.map(print)), t === "user" && acc.details?.photo_path ? Promise.resolve(E.signedUrl(acc.details.photo_path)).then((u) => new Promise((ok) => { if (!u) return ok(""); const i = new Image(); i.onload = () => ok(u); i.onerror = () => ok(""); i.src = u; })).catch(() => "") : ""]); // a photo that does not load is left out
    const now = !!h && h === acc.terms_hash, old = now ? "" : OLD_NAMES[olds.findIndex((x) => x && x === acc.terms_hash)] || "";
    return { match: now || !!old, old, photo };
  }
  const printTerms = async (acc, t = "portal") => {
    const [proof] = await Promise.all([proofOf(acc), withNo([acc])]);
    E.openPreview(acc ? `${TYPES[typeOf(acc.terms_version)]} ${noOf(acc)} ${acc.full_name || ""}` : `${TYPES[t]} ${REL}`, pages(acc, t, proof), { locked: !!acc, secId: noOf(acc), nameTop: true, ...(acc ? { date: acc.accepted_at } : {}) });
  };
  // 3.99.523: the Verification page: an LT- acceptance no (or the QR of a signed agreement): found or not, few details (SQL 210)
  // 3.99.789: a running number typed by hand (SQL 328): the staff see the agreement; everyone else is asked to scan the QR code
  async function legalVerify(code) {
    const typed = /^\d+$/.test(code);
    const { data, error } = await sb.rpc(typed ? "legal_find" : "legal_verify", typed ? { p_no: code } : { p_ref: code }).then((r) => r, (e) => ({ error: e }));
    if (error || (typed && !data?.found && !data?.scan)) return null; // not an agreement: searched as any other number
    if (data?.scan) return `<div class="vf-bad"><div class="vf-seal">${ic("qr")}</div><div class="vf-title">SCAN THE QR CODE</div><div class="vf-sub">To check an agreement, scan the QR code on its paper.</div></div>`;
    if (!data?.found) return `<div class="vf-bad"><div class="vf-seal">✖</div><div class="vf-title">NOT FOUND</div><div class="vf-sub">No agreement was accepted with the no <b>${esc(String(code).toUpperCase())}</b>. The paper may be a copy: contact us.</div></div>`;
    const t = typeOf(data.terms_version);
    return `<div class="vf-ok vf-cv"><div class="vf-seal">${ic("check")}</div><div class="vf-title">AGREED</div>
      <div class="vf-sub"><b>${esc(NAME(t))} · ACCEPTED ON ${esc(E.dateTime(data.accepted_at))}</b></div>
      <table class="vf-fields"><tbody><tr><th>Acceptance No</th><td>${esc(noOf(data))}</td></tr><tr><th>Agreement</th><td>${esc(NAME(t))}</td></tr>
        <tr><th>Version</th><td>${esc(data.terms_version)}</td></tr><tr><th>Accepted By</th><td>${esc(data.name || "")}</td></tr>
        <tr><th>Accepted On</th><td>${esc(E.dateTime(data.accepted_at))}</td></tr><tr><th>Text Fingerprint</th><td class="mono">${esc(data.hash)}…</td></tr></tbody></table>
      <small class="vf-checked">Kept on the server for good · cannot be changed or deleted · checked ${esc(E.dateTime(new Date().toISOString()))} · ${esc(E.APP)}</small></div>`;
  }

  // ---------- the popup after signing in ----------
  let checking = null, warm = null;
  // 3.99.522: the agreements of this login are asked for together with the device check (one wait less when the portal opens)
  // 3.99.799: the server says first if this login may go on: it has agreed, or the agreement is not asked for now (SQL 334)
  const askAgreed = async (p) => ((await E.earlyOf("legal"))?.data === true || (await sb.rpc("legal_ok").then((r) => r.data === true, () => false))) ? { ok: true } : syncVersion().then(() => sb.from("legal_acceptances").select("terms_version").eq("user_id", p.id).in("terms_version", needsOf(p).map(VER)));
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
      const { ok, data, error } = await (early || askAgreed(S.profile));
      if (ok) { S.legalOk = S.profile.id; return true; }
      const needs = needsOf(S.profile);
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
  // a typed name is compared by its letters only, as on the server
  const letters = (x) => String(x || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase().replace(/[\s\p{P}]/gu, "");
  // 3.99.793: no option to refuse: the person agrees, or signs out (nothing opens and the server gives no data until then)
  function show(opts = {}) {
    const who = opts.who || S.profile?.full_name || S.profile?.email || "";
    const t = opts.type || "portal", user = t === "user";
    let name = who, read = !user;
    if (user) sb.rpc("legal_open").then(({ data }) => { if (data?.name) { name = data.name; const b = $("#lgWho", ov); if (b) b.textContent = name; ready(); } }, () => {}); // the server writes down when it was opened
    const ov = document.createElement("div");
    ov.className = "legal-ov";
    ov.innerHTML = `<div class="legal-win" role="dialog" aria-modal="true" aria-labelledby="lgTitle">
      <div class="legal-head">${E.logoHtml("lg-logo")}<div><b id="lgTitle">${esc(TYPES[t])}${opts.step ? ` <span class="lg-step">${esc(opts.step)}</span>` : ""}</b><small>${esc(co())} · Version ${esc(VER(t))}</small></div></div>
      <div class="legal-body" id="lgBody" tabindex="0">${termsHtml(t)}<p class="lg-end">— END OF THE ${esc(TYPES[t])} —</p></div>
      <div class="legal-foot">
        ${user ? `<div class="lg-name"><label for="lgName">Type your full name: <b id="lgWho">${esc(who)}</b></label><input type="text" id="lgName" maxlength="160" autocomplete="off" autocapitalize="characters" spellcheck="false"></div>` : ""}
        <label class="lg-agree"><input type="checkbox" id="lgAgree" ${user ? "disabled" : ""}> <span><b>I have read all and I agree</b> to all of this ${esc(TYPES[t])}.</span></label>
        <small class="muted" id="lgHint">${user ? "Read to the end first." : `${ic("shield")} Kept as proof: date and time, IP address, device and location.`}</small>
        <div class="btnrow">${E.paperBtns("lgPrint", "Print", "")}<button type="button" class="btn" id="lgOut">${ic("out")} Sign Out</button>
          <button type="button" class="btn primary" id="lgSubmit" disabled>${ic("check")} Submit</button></div>
        <small class="muted">Signed in as ${esc(who)}. ${opts.onSubmit ? "Your account opens only after you agree." : "The app opens only after you agree."} <b class="lg-strict">Not agreed in <span class="lg-timer">${user ? "10:00" : "3:00"}</span> = signed out.</b></small></div></div>`;
    document.body.appendChild(ov);
    // 3.75.1: STRICT: not agreed within 3 minutes = signed out (a login only; a customer goes back to its sign in)
    const LIMIT = window.EO_LEGAL_LIMIT || (user ? 600 : 180); // (a test can make it shorter)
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
      const btn = $("#lgSubmit", ov), named = !user || (letters($("#lgName", ov).value) && [name, who].some((x) => letters(x) === letters($("#lgName", ov).value))), off = !$("#lgAgree", ov).checked || !named;
      if (user) $("#lgHint", ov).textContent = !read ? "Read to the end first." : off ? "Type your full name and tick the box." : "Kept as proof: your details, time, device, IP address and location.";
      btn.disabled = off;
      btn.style.cssText = off ? "background:#8fa1c4;border-color:#8fa1c4;color:#fff;opacity:1;cursor:not-allowed" : "background:#1d4fb0;border-color:#1d4fb0;color:#fff;opacity:1";
      btn.title = off ? "Tick \"I have read all and I agree\" first" : "";
    };
    if (user) {
      const body = $("#lgBody", ov), end = () => { if (read || body.scrollTop + body.clientHeight < body.scrollHeight - 24) return; read = true; $("#lgAgree", ov).disabled = false; ready(); };
      body.addEventListener("scroll", end, { passive: true }); requestAnimationFrame(end); $("#lgName", ov).oninput = ready;
    }
    ready();
    $("#lgAgree", ov).onchange = (e) => {
      ready();
    };
    $("#lgOut", ov).onclick = async () => {
      ov.remove();
      if (opts.onSubmit) return opts.onOut?.();
      S.legalOk = null;
      await sb.auth.signOut({ scope: "local" });
    };
    $("#lgPrint", ov).onclick = () => {
      ov.hidden = true; printTerms(null, t);
      const timer = setInterval(() => { if (!$(".preview")) { clearInterval(timer); ov.hidden = false; } }, 400);
    };
    $("#lgSubmit", ov).onclick = async (e) => {
      if ($("#lgSubmit", ov).disabled || !$("#lgAgree", ov).checked) return;
      const btn = e.currentTarget; btn.disabled = true;
      const busyTxt = btn.innerHTML; btn.innerHTML = `<span class="spin sm"></span> Saving…`;
      const extra = { details: { ...deviceDetails(), ...(user ? { typed_name: $("#lgName", ov).value.trim(), read_to_end: read } : {}) }, location: await getLocation(), signature: null }; // 3.73.3: no signature on the agreements
      btn.innerHTML = busyTxt;
      if (opts.onSubmit) { // a customer (Public ID + Private PIN, no login)
        const r = await opts.onSubmit(await sha256(plain(t)), device(), extra);
        if (!r?.ok) { ready(); return toast(r?.error || "Could not record your agreement.", true); }
        ov.classList.add("out"); setTimeout(() => ov.remove(), 220);
        toast(`Thank you. Your agreement is recorded. Your account is VERIFIED.`);
        return opts.after?.(r);
      }
      const base = { p_version: VER(t), p_hash: await sha256(plain(t)), p_device: device() };
      let { data, error } = await sb.rpc("accept_legal_terms", { ...base, p_details: extra.details, p_location: extra.location, p_signature: extra.signature });
      if (error && /function|schema cache|PGRST202/i.test(error.message + (error.code || ""))) ({ data, error } = await sb.rpc("accept_legal_terms", base)); // the server has not 076 yet
      if (error) { ready(); return fail(error, "Could not record your agreement"); }
      ov.classList.add("out"); setTimeout(() => { ov.remove(); E.route(); }, 220); // the next agreement, if there is one; else the portal opens
      if (data) await withNo([data]);
      toast(`Thank you. Your ${TYPES[t]} ${noOf(data)} is recorded.`);
    };
  }

  const FOR = { user: "Every login", portal: "Every login", employee: "Employees and staff" };
  // SQL 270: THE AGREEMENTS OF ONE PERSON: in the employee's profile (Information) and on My Profile; there is no page of
  // everyone's agreements any more. em: { profile_id, role }
  async function agreementsBox(el, em) {
    if (!el) return;
    const pid = em?.profile_id;
    if (!pid) { el.innerHTML = `<div class="muted">No login yet, so no agreement was signed.</div>`; return; }
    await syncVersion();
    const [acc, rej, set] = await Promise.all([sb.from("legal_acceptances").select("*").eq("user_id", pid).order("accepted_at", { ascending: false }),
      isAdmin() ? sb.from("legal_rejections").select("terms_version, rejected_at").eq("user_id", pid).order("rejected_at", { ascending: false }).limit(20).then((r) => r, () => ({ data: [] })) : { data: [] },
      sb.from("company_settings").select("legal_paused").eq("id", 1).maybeSingle().then((r) => r, () => ({}))]);
    if (!el.isConnected) return;
    if (acc.error) { el.innerHTML = `<div class="empty">The agreements could not be loaded.</div>`; return; }
    await withNo(acc.data);
    if (!el.isConnected) return;
    const of = (list, t) => (list || []).find((r) => r.terms_version === VER(t));
    const types = needsOf(em), before = one() ? acc.data.filter((r) => typeOf(r.terms_version) !== "user" || r.terms_version !== VER("user")) : []; // the older ones, with their own text
    el.innerHTML = `<div class="lgx-docs">${types.map((t) => {
      const mine = of(acc.data, t), no = mine ? null : of(rej.data, t);
      return `<article class="lgx-doc"><span class="lgx-doc-ic">${ic(t === "employee" ? "handshake" : "shield")}</span>
        <div class="lgx-doc-m"><b>${esc(TYPES[t])}</b><small>${esc(FOR[t])} · Version ${esc(REL)}</small>
          ${mine ? `<span class="lgx-ok">${ic("check")} Agreed ${esc(mdy(mine.accepted_at))} · ${esc(noOf(mine))}</span>` : `<span class="lgx-no">${ic(no ? "x" : "clock")} ${no ? `Rejected ${esc(mdy(no.rejected_at))}` : set.data?.legal_paused ? "Not needed now" : "Not agreed yet"}</span>`}</div>
        <div class="lgx-doc-t"><button type="button" class="btn small" data-read="${t}" title="Read" aria-label="Read ${esc(TYPES[t])}">${ic("eye")}</button>
          <button type="button" class="btn small" data-pr="${t}" title="Print" aria-label="Print ${esc(TYPES[t])}">${ic("print")}</button></div></article>`; }).join("")}${before.map((r, i) => `<article class="lgx-doc"><span class="lgx-doc-ic">${ic("clock")}</span>
        <div class="lgx-doc-m"><b>${esc(NAME(typeOf(r.terms_version)))}</b><small>Before · Version ${esc(String(r.terms_version).replace(/^\S+ /, ""))}</small><span class="lgx-ok">${ic("check")} Agreed ${esc(mdy(r.accepted_at))} · ${esc(noOf(r))}</span></div>
        <div class="lgx-doc-t"><button type="button" class="btn small" data-old="${i}" title="Print" aria-label="Print the older agreement">${ic("print")}</button></div></article>`).join("")}</div>`;
    $$("[data-old]", el).forEach((b) => (b.onclick = () => printTerms(before[+b.dataset.old])));
    $$("[data-read]", el).forEach((b) => (b.onclick = () => showTerms(b.dataset.read)));
    $$("[data-pr]", el).forEach((b) => (b.onclick = () => printTerms(of(acc.data, b.dataset.pr) || null, b.dataset.pr)));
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
  // 3.99.663: THE LOCATION NOTICE (Google Play): before the phone asks for the location the first time, the employee reads
  // what is collected, when and why; Continue = then the phone asks; Sign Out = nothing is collected
  const locKey = () => `eo-loc-notice-${S.profile?.id || ""}`;
  const locNotice = () => new Promise((resolve) => {
    const ov = document.createElement("div"); ov.className = "legal-ov loc-ov";
    ov.innerHTML = `<div class="legal-win loc-win" role="dialog" aria-modal="true" aria-labelledby="locNT"><div class="loc-ic">${ic("pin")}</div><b id="locNT">Location Notice</b>
      <p>EMON OVERRUNS collects your <b>location</b> when you open the app and <b>every 5 minutes while it is open on the screen</b>, to confirm where staff work and to keep your account safe.</p>
      <p>It is <b>not</b> collected when the app is closed. Only the Director can see it. Employee accounts need location ON to use the app.</p>
      <a class="loc-pp" href="/privacy" target="_blank" rel="noopener">Privacy Policy</a>
      <div class="btnrow"><button type="button" class="btn primary" id="locGo">${ic("check")} Continue</button><button type="button" class="btn" id="locNo">${ic("x")} Sign Out</button></div></div>`;
    document.body.appendChild(ov);
    $("#locGo", ov).onclick = () => { try { localStorage.setItem(locKey(), "1"); } catch (_) {} ov.remove(); resolve(true); };
    $("#locNo", ov).onclick = () => { ov.remove(); resolve(false); };
  });
  // 3.99.742: EMON HASAN's own place is recorded too (Login History), when the portal opens and every 5 minutes while it is on
  // the screen; it never closes the portal when the location is off
  let ownTimer = null;
  function ownLocation() {
    if (ownTimer) return;
    const go = async () => { if (document.visibilityState === "visible" && S.session && !S.dayOff) { const l = await getLocation(); if (l.status === "allowed") sendLoc(l); } };
    ownTimer = setInterval(go, 5 * 60 * 1000); go();
  }
  async function locationGate() {
    if (S.session && S.mainDirector) return ownLocation();
    if (!S.session || !S.profile?.role || S.profile.role === "admin" || locOn || $(".loc-ov")) return; // 3.99.494: every employee login (staff, co-admin, view only)
    let seen = false; try { seen = localStorage.getItem(locKey()) === "1"; } catch (_) {}
    if (!seen) {
      let granted = false; try { granted = (await navigator.permissions?.query({ name: "geolocation" }))?.state === "granted"; } catch (_) {}
      if (!granted && !(await locNotice())) { await sb.auth.signOut({ scope: "local" }); location.reload(); return; }
    }
    const l = await getLocation(); sendLoc(l);
    if (!locTimer) locTimer = setInterval(async () => { if (document.visibilityState !== "visible" || !S.session || S.dayOff) return; const x = await getLocation(); sendLoc(x); if (x.status !== "allowed") locWin(); }, 5 * 60 * 1000);
    if (l.status === "allowed") { locOn = true; return; }
    locWin();
  }
  function locWin() {
    if ($(".loc-ov")) return; locOn = false;
    const ov = document.createElement("div"); ov.className = "legal-ov loc-ov";
    ov.innerHTML = `<div class="legal-win loc-win" role="dialog" aria-modal="true" aria-labelledby="locT"><div class="loc-ic">${ic("pin")}</div><b id="locT">Allow Location</b>
      <p>Location must be ON to use the portal. It is collected while the app is open, to confirm where staff work (Agreement · Location).</p>
      <ol><li>Phone or iPad: <b>Settings › Privacy › Location</b> › your browser › <b>Allow</b></li><li>Browser: tap the <b>lock icon</b> beside the address › <b>Location › Allow</b></li></ol>
      <div class="btnrow"><button type="button" class="btn primary" id="locTry">${ic("check")} Try Again</button><button type="button" class="btn" id="locOut">${ic("x")} Sign Out</button></div></div>`;
    document.body.appendChild(ov);
    $("#locTry", ov).onclick = async (e) => { const b = e.currentTarget; b.disabled = true; const l = await getLocation(); b.disabled = false; sendLoc(l);
      if (l.status === "allowed") { locOn = true; ov.remove(); toast("Location access allowed. Thank you."); } else toast("Location is still off.", true); };
    $("#locOut", ov).onclick = async () => { ov.remove(); await sb.auth.signOut({ scope: "local" }); location.reload(); };
  }
  Object.assign(E, { agreementsBox, locationGate, legalGate, legalWarm, printTerms, legalVerify });
})();
