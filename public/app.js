/* EMON OVERRUNS — single-page app on Supabase (version 1.1).
   Core: shared helpers, barcodes, sign-in (email or username, email codes), top bar, animated slide menu, router.
   Business screens live in modules.js to modules4.js and register themselves in window.EO_VIEWS. */
(function () {
  "use strict";

  const C = window.EMON_CONFIG;
  const APP = "EMON OVERRUNS ONE";
  const VERSION = "3.99.934"; // shown in the menu (3.79: kept with BUILD)
  // 2.9: in the Windows app 1.8 the window buttons sit in the top bar (no Windows title bar): leave room and let the bar move the window
  if (window.EOApp && window.EOApp.overlay) document.documentElement.classList.add("eo-overlay");
  const BUILD = "3.99.934"; // the same in version.json (index.html: ?v= is each file's fingerprint, tools/stamp-files.mjs)
  window.EO = window.EO || {};
  // 3.36: a save sent twice in a moment (a button pressed twice, Enter and a click together) reaches the server once:
  // the same request (address and content) sent again while the first is on its way gets the answer of the first; a
  // record saved straight to a table also up to 1.5 seconds after it was saved (a server function is asked again once
  // it has answered: it may only read, like Check & Verify). Reading (GET) and file uploads always go to the server.
  const sent = new Map();
  // 3.80: this device's own ID (kept in the browser). It goes with every request to the records and files (in the
  // x-client-info header the portal already sends), so the server gives a login's data only to its approved devices.
  let DEVICE = "";
  try { DEVICE = localStorage.getItem("eo.device") || ""; } catch { /* no site data: a new ID */ }
  if (!/^[A-Za-z0-9-]{16,64}$/.test(DEVICE)) {
    const b = crypto.getRandomValues(new Uint8Array(16));
    DEVICE = "d" + Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
    try { localStorage.setItem("eo.device", DEVICE); } catch { /* kept for this visit only */ }
  }
  window.EO.deviceId = DEVICE;
  // 3.99.742: the country and city of this visit (from the website, never from the GPS) go with it, for the login record
  let PLACE = "";
  const placeRead = fetch("/api/where", { cache: "no-store" }).then((r) => (r.ok ? r.json() : {})).then((w) => {
    if (!/^[A-Z][A-Z0-9]$/.test(w?.country || "")) return;
    const city = [w.region, w.city].filter((x, i, a) => x && a.indexOf(x) === i).join(" ").normalize("NFD").replace(/\p{M}/gu, "").replace(/[^A-Za-z0-9]+/g, ".").replace(/^\.+|\.+$/g, "").slice(0, 80);
    PLACE = w.country + (city ? "-" + city : "");
  }).catch(() => {});
  window.EO.placeReady = Promise.race([placeRead, new Promise((r) => setTimeout(r, 1500))]);
  function withDevice(input, init) {
    if (!/\/(rest|storage)\/v1\//.test(String(input?.url || input))) return init;
    const h = new Headers(init.headers || undefined), info = h.get("x-client-info");
    if (!info || info.includes("eo-device/")) return init;
    h.set("x-client-info", `${info} eo-device/${DEVICE}${PLACE ? ` eo-place/${PLACE}` : ""}`);
    return { ...init, headers: h };
  }
  // 3.99.672: the same read asked twice at the same time (two parts of a page) goes to the server once; both get the answer
  const reading = new Map();
  function readOnce(input, init, method) {
    if (init.signal) return fetch(input, init);
    const early = init.headers?.get?.("x-eo-ahead"); // 3.99.928: asked before its page is open (askAhead)
    if (early) { const h = new Headers(init.headers); h.delete("x-eo-ahead"); init = { ...init, headers: h }; }
    const url = String(input?.url || input), key = `${method} ${url} ${[...new Headers(init.headers || undefined)].join("|")}`;
    if (!early) {
      noteAsk(url, init);
      const a = ahead.get(key);
      ahead.delete(key); // used one time
      if (a && Date.now() - a.at < 5000) return a.answer.then((r) => (r.ok ? r : fetch(input, init)), () => fetch(input, init));
    }
    let answer = reading.get(key);
    if (!answer) {
      answer = fetch(input, init);
      reading.set(key, answer);
      const drop = () => reading.delete(key);
      answer.then(drop, drop);
    }
    if (early) ahead.set(key, { at: Date.now(), answer: answer.then((r) => r.clone()) });
    return answer.then((r) => r.clone());
  }
  // 3.99.928: THE LIST IS ALREADY COMING WHEN THE FINGER GOES UP. What a list page asks first is remembered on this device (the
  // addresses only, never an answer); when its link is touched, or the mouse rests on it, the same is asked at once, and the page
  // takes that answer. An answer is used one time, within 5 seconds, by the same sign-in; a save in between throws it away.
  const ahead = new Map(), ASKS = "eo.asks";
  const AHEAD = new Set(["customers", "invoices", "payments", "custorders", "creditmemos", "billing", "inventory", "purchase", "projects", "qctests", "cvouchers", "outlets", "soldboxes", "insurance", "stock"]);
  let asks = {}, asking = null, lastAhead = "", lastAheadAt = 0;
  try { asks = JSON.parse(localStorage.getItem(ASKS) || "{}") || {}; } catch { /* no site data */ }
  const justOpened = () => asking && Date.now() - asking.at < 1500;
  function noteAsk(url, init) {
    if (!asking?.list || !justOpened() || !url.includes("/rest/v1/") || url.includes("/rpc/") || url.length > 500 || /[0-9a-f]{8}-[0-9a-f]{4}-/i.test(url)) return; // no address with a record in it
    const h = new Headers(init.headers || undefined), keep = {};
    ["accept", "accept-profile", "range", "range-unit", "prefer"].forEach((k) => { if (h.has(k)) keep[k] = h.get(k); });
    if (asking.list.length < 8) asking.list.push([url.slice(url.indexOf("/rest/v1/")), keep]);
  }
  function pageOpens(page) {
    const mine = asking = { at: Date.now(), list: AHEAD.has(page) ? [] : null };
    if (mine.list) setTimeout(() => {
      if (!mine.list.length || JSON.stringify(asks[page]) === JSON.stringify(mine.list)) return;
      asks[page] = mine.list;
      try { localStorage.setItem(ASKS, JSON.stringify(asks)); } catch { /* kept for this visit only */ }
    }, 1600);
  }
  function askAhead(page) {
    if (!Array.isArray(asks[page]) || !AHEAD.has(page) || !S.session || navigator.connection?.saveData || (lastAhead === page && Date.now() - lastAheadAt < 4000)) return;
    lastAhead = page; lastAheadAt = Date.now();
    for (const [path, headers] of asks[page]) Promise.resolve(sb.rest.fetch(C.supabaseUrl + path, { method: "GET", headers: { ...Object.fromEntries(new Headers(sb.rest.headers)), ...headers, "x-eo-ahead": "1" } })).catch(() => {});
  }
  const linkPage = (e) => { const h = e.target.closest?.('a[href^="#"]')?.getAttribute("href").slice(1); return h && h !== location.hash.slice(1) ? h : ""; };
  document.addEventListener("pointerdown", (e) => { if (!e.button) askAhead(linkPage(e)); }, { passive: true });
  let rest = 0;
  document.addEventListener("pointerover", (e) => { clearTimeout(rest); const p = e.pointerType === "mouse" && linkPage(e); if (p) rest = setTimeout(askAhead, 90, p); }, { passive: true });
  function sendOnce(input, init = {}) {
    init = withDevice(input, init);
    const method = String(init.method || "GET").toUpperCase();
    if (method === "GET" || method === "HEAD") return readOnce(input, init, method);
    if (!justOpened()) ahead.clear();
    if (typeof init.body !== "string") return fetch(input, init);
    const url = String(input?.url || input), key = `${method} ${url} ${init.body}`;
    let answer = sent.get(key);
    if (!answer) {
      // 3.99.630: a different write to the same address (on, off, on again): the kept answers there are forgotten
      for (const k of sent.keys()) if (k.startsWith(`${method} ${url} `)) sent.delete(k);
      answer = fetch(input, init);
      sent.set(key, answer);
      const hold = url.includes("/rest/v1/rpc/") ? 0 : 1500;
      answer.then((r) => setTimeout(() => sent.delete(key), r.ok ? hold : 0), () => sent.delete(key));
    }
    return answer.then((r) => r.clone());
  }
  // 3.89: the sign in lasts only while the app (or the browser tab) is open: closing it signs out, so every new start asks
  // to sign in. The sign in that was kept before (in the browser for good) is taken away.
  try { localStorage.removeItem(`sb-${new URL(C.supabaseUrl).hostname.split(".")[0]}-auth-token`); } catch { /* no site data */ }
  // 3.99.735: in the Android app (3.4) the sign-in is kept by the app (in its memory only, so closing the app still signs
  // out): the main window, the chat bubble and Reply in a message alert share one sign-in (no second sign-in in the bubble)
  const AND = window.EOAndroid;
  const appAuth = (() => { try { return typeof AND?.authGet === "function" && typeof AND?.authSet === "function"; } catch { return false; } })();
  const authStore = appAuth
    ? { getItem: (k) => AND.authGet(k) ?? null, setItem: (k, v) => AND.authSet(k, String(v)), removeItem: (k) => AND.authRemove(k) }
    : (() => { try { sessionStorage.setItem("eo-t", "1"); sessionStorage.removeItem("eo-t"); return sessionStorage; } catch { return undefined; } })();
  // 3.99.735: inside the chat bubble (Android 3.4) only Messages opens: every conversation, nothing else of the portal
  const BUBBLE = (() => { try { return Boolean(AND?.inBubble?.()); } catch { return false; } })();
  window.EO.bubble = BUBBLE;
  if (BUBBLE) document.documentElement.classList.add("eo-bubble");
  const sb = window.supabase.createClient(C.supabaseUrl, C.supabaseKey, { global: { fetch: sendOnce }, auth: { storage: authStore, persistSession: true, experimental: { passkey: true } } }); // 3.99.75: passkeys
  try { if (appAuth) AND.api?.(C.supabaseUrl, C.supabaseKey, DEVICE); } catch (_) { /* older app */ } // 3.99.735: for Reply in the alert
  const app = document.getElementById("app");
  const S = { session: null, profile: null, lastResult: [] };
  // 3.99.699: THE PORTAL OPENS FASTER: the phone first reads only the small stylesheet of the sign in screen and the
  // dashboard (styles.first.min.css, index.html), so the first screen shows about a second sooner on a phone. The full
  // stylesheet (already downloading: rel=preload) is added right after the first screen is drawn, after the small one,
  // and then the small one is taken away: every page then looks exactly as before. Any other page, a window or a message
  // waits for (or starts) the full stylesheet first, so nothing is ever shown half styled.
  const cssFirst = document.getElementById("cssFirst");
  let cssStarted = !cssFirst, cssReady = null;
  const fullCss = new Promise((resolve) => { cssReady = resolve; if (cssStarted) resolve(); });
  function loadFullCss() {
    if (cssStarted) return fullCss;
    cssStarted = true;
    const pre = document.getElementById("cssFull"), l = document.createElement("link");
    let over = false;
    const old = [...document.querySelectorAll("link.eo-css")]; // 3.99.895: the white or the dark one (theme.js)
    const done = (ok) => { if (over) return; over = true; if (ok) old.forEach((x) => x.remove()); cssReady(); };
    l.rel = "stylesheet"; l.className = "eo-css";
    l.href = pre ? pre.href : "styles.min.css";
    l.onload = () => done(true);
    l.onerror = () => done(false); // the small one stays: the page still opens
    (old[old.length - 1] || document.head.lastElementChild).after(l); // after the small one: the full stylesheet decides, as before
    setTimeout(() => done(false), 10000); // a very slow connection: the page opens anyway
    return fullCss;
  }
  // 3.99.871: HALF OF THE PROGRAM COMES AFTER THE FIRST SCREEN. index.html starts only the files the sign in screen and the
  // dashboard use; the other sections (link class="later") download and start, one after another in the same order as
  // before, right after the first screen is drawn (at once when the portal is opened on another page). Every other page waits for them (allReady). A file that did
  // not come (the internet stopped) is asked again when the next page is opened.
  let restRun = null;
  const restLeft = () => [...document.querySelectorAll("link.later")];
  function loadRest() {
    return restRun ||= Promise.all(restLeft().map((l) => new Promise((resolve) => {
      const s = document.createElement("script");
      s.async = false; // in their own order
      s.onload = () => { l.remove(); resolve(true); };
      s.onerror = () => { s.remove(); resolve(false); };
      s.src = l.href;
      document.head.appendChild(s);
    }))).then((all) => { restRun = null; return all.every(Boolean); });
  }
  if (!/^#?(dashboard.*)?$/.test(location.hash)) loadRest();
  const allReady = async () => { // the full stylesheet and every section
    const css = loadFullCss();
    if (restLeft().length && !(await loadRest())) await loadRest(); // once more
    await css;
    return !restLeft().length;
  };

  // ---------- helpers ----------
  const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  // 3.63: amounts are hidden (•••••) on the screens and prints of a staff login without "13 See Balances & History"
  // 3.99.569: one number writer made once (toLocaleString made a new one for every amount: slow on a long list); the same writing
  const MONEY_FMT = new Intl.NumberFormat("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const QTY_FMT = new Intl.NumberFormat("en-PH", { maximumFractionDigits: 2 });
  const peso = (n) => (S.hideMoney ? "•••••" : MONEY_FMT.format(Number(n || 0)));
  const pad = (n) => String(n).padStart(2, "0");
  // 2.9: small helpers shared by every section (they were written again in each file)
  const num = (v) => Number(v || 0);
  // 3.85: a customer's middle name is in the name (FIRST MIDDLE LAST)
  // 3.99.71: the customer's middle name everywhere (FIRST MIDDLE LAST): a record read without it (a list read from a view)
  // takes it from MIDDLE, the middle names of the customers read once after sign-in
  const MIDDLE = new Map();
  // 3.99.702: the employees' middle names too (a list of employees read without it: store staff, the Daily Sales Report …)
  const middleOf = (r) => (r?.middle_name !== undefined ? r.middle_name : r?.first_name && r?.last_name ? MIDDLE.get(r.customer_id) || MIDDLE.get(r.employee_id) || MIDDLE.get(r.id) || "" : "");
  const fullName = (r) => [r?.first_name, middleOf(r), r?.last_name].filter(Boolean).join(" ").trim();
  // 3.99.161: a long name made short for the lists (one line): FIRST M. LAST - the middle name as its initial; still long,
  // the words of the surname before its last one as initials too (DELA CRUZ SANTOS: D. C. SANTOS). Profiles and prints keep the full name.
  // 3.99.367: the main customer rank is the original lifetime net rank, fixed at each Monday. A separate current-week RPC supplies only
  // the #1 profile watermark. The ranks are kept for 2 minutes, so a page and its list make one call.
  const MEDAL = '<svg viewBox="0 0 24 24" aria-hidden="true"><path class="rk-rib" d="M6.6 1.8h4l2.1 5.6-2.6 2.4zM17.4 1.8h-4l-2.1 5.6 2.6 2.4z"/><circle class="rk-coin" cx="12" cy="15.2" r="6.8"/><path class="rk-star" d="m12 11 1.27 2.58 2.85.41-2.06 2.01.49 2.83L12 17.5l-2.55 1.34.49-2.83L7.88 14l2.85-.41z"/></svg>';
  // 3.99.185: the rank as a ROUND number (1 to 10 in their colours): lists, cards, the rank window and the status chip
  // 3.99.194: the rank under a profile picture / store logo: #1, #2 … (1 to 10 in their colours)
  // Customer ranks 1–5 are gold, 6–10 silver and 11–15 bronze. With no customer marker, a shop keeps its place colour.
  const customerRankBand = (k) => k <= 5 ? "gold" : k <= 10 ? "silver" : k <= 15 ? "bronze" : "";
  const rkCls = (k, customerMarker) => (customerMarker !== undefined ? (customerRankBand(k) ? `tier-${customerRankBand(k)}` : "rkx") : k <= 10 ? `rk${Math.min(k, 6)}` : "rkx");
  const rankTip = (k, customerMarker) => (customerMarker !== undefined && customerRankBand(k) ? ` · ${customerRankBand(k).toUpperCase()} RANK` : "");
  const rankTag = (k, customerMarker, animate = customerMarker === undefined && Number(k) <= 3) => { k = Number(k); return k >= 1 ? `<span class="rk-no rk-tag ${rkCls(k, customerMarker)}${animate ? " rk-live" : ""}" title="Rank ${k}${rankTip(k, customerMarker)}">#${k}</span>` : ""; };
  const rankNo = (k, cls = "", customerMarker) => { k = Number(k); return k >= 1 ? `<span class="rk-no ${rkCls(k, customerMarker)}${cls ? " " + cls : ""}" title="Rank ${k}${rankTip(k, customerMarker)}">${k}</span>` : ""; };
  const rankMemo = new Map();
  const rankList = (key, call) => {
    const hit = rankMemo.get(key);
    if (hit && Date.now() - hit.t < 120000) return hit.p;
    const p = Promise.resolve().then(call).then(({ data, error }) => new Map(error ? [] : (data || []).map((r) => [r.outlet_id || r.customer_id, r]))).catch(() => new Map());
    rankMemo.set(key, { t: Date.now(), p });
    return p;
  };
  const outletRanks = (month) => rankList(`o${month}`, () => sb.rpc("outlet_ranks", { p_month: month }));
  // 3.99.226: the shops' rank of THIS WEEK (Monday to Sunday); a new rank every Monday
  const outletWeekRanks = () => rankList("ow", () => sb.rpc("outlet_week_ranks").then((r) => (r.error ? sb.rpc("outlet_ranks", { p_month: isoToday().slice(0, 7) }) : r)));
  // 3.99.180: ACHIEVEMENTS (SQL 126): the medals (gold, silver, bronze)
  const MEDAL_NAME = ["", "GOLD", "SILVER", "BRONZE"];
  const medalHtml = (k) => `<span class="medal md${k}" title="${MEDAL_NAME[k] || ""} medal">${MEDAL}</span>`;
  // 3.99.200: THE ACHIEVED TAB of a shop (kind "outlet") or a customer ("customer"): the medals counted, every medal line by
  // line (numbered) and, for a customer, the PRIZE POOL of the year (gold 10,000 · silver 6,000 · bronze 3,000 each)
  const PRIZE = [0, 10000, 6000, 3000], MKEY = ["", "gold", "silver", "bronze"];
  const amt = (v) => MONEY_FMT.format(Number(v || 0));
  const achHtml = (a, kind) => {
    if (!a) return `<div class="empty">No achievement yet.</div>`;
    const shop = kind === "outlet", list = a.medals || [];
    const pool = shop ? "" : (() => {
      const y = a.year || new Date().getFullYear(), lines = [1, 2, 3].map((k) => [k, num(a[`${MKEY[k]}_y`])]), tot = lines.reduce((s, [k, n]) => s + n * PRIZE[k], 0);
      return `<div class="prize-pool"><div class="pp-h">${ic("crown")} PRIZE POOL ${y}</div>
        ${lines.map(([k, n]) => `<div class="pp-row md${k}">${medalHtml(k)}<span class="pp-n">${MEDAL_NAME[k]}</span><span class="pp-x">${n} × PHP ${amt(PRIZE[k])}</span><b>PHP ${amt(n * PRIZE[k])}</b></div>`).join("")}
        <div class="pp-tot"><span>TOTAL PRIZE ${y}</span><b>PHP ${amt(tot)}</b></div>
        ${(() => { const u = [1, 2, 3].reduce((s, k) => s + num(a[`${MKEY[k]}_u`]) * PRIZE[k], 0);
          return u > 0 ? `<div class="pp-redeem"><div><small>TO REDEEM</small><b>PHP ${amt(u)}</b></div>${isAdmin() ? `<button type="button" class="btn primary" data-redeem="${esc(String(u))}">${ic("check")} Redeem to Account</button>` : ""}</div>`
            : `<div class="pp-redeem done"><small>ALL PRIZES CLAIMED ✔</small></div>`; })()}</div>`;
    })();
    return `<div class="ach-head">
        <div class="ach-stars"><b>MEDALS ACHIEVED</b><small>${num(a.gold) + num(a.silver) + num(a.bronze)} in all</small></div>
        ${shop ? `<div class="ach-count">${[1, 2, 3].map((k) => `<div class="ach-c md${k}">${medalHtml(k)}<b>${num(a[MKEY[k]])}</b><small>${MEDAL_NAME[k]}</small></div>`).join("")}</div>` : ""}</div>
      ${list.length ? `<div class="ach-list">${list.map((x, n) => `<div class="ach-row md${x.rank}${x.claimed ? " claimed" : ""}"><span class="ach-no">${n + 1}</span>${medalHtml(x.rank)}<div><b>${MEDAL_NAME[x.rank]} MEDAL · ${shop ? (x.monthly ? `#${x.rank} OF THE MONTH` : `#${x.rank} OF THE DAY`) : esc(weekOf(x.period))}</b><small>${x.monthly ? `${esc(monthText(String(x.period).slice(0, 7)))}${x.given ? ` · given ${esc(mdy(x.given))}` : ""}` : `Date of activity: ${esc(mdy(x.period))}`}</small></div><span class="ach-end">${x.amount != null ? `<em>PHP ${peso(x.amount)}</em>` : ""}${x.claimed ? `<span class="ach-claim" title="${esc(x.ref || "")}">CLAIMED ✔</span>` : ""}</span></div>`).join("")}</div>` : `<div class="empty">No medal yet.</div>`}
      ${pool}
`;
  };
  // 3.99.323: the small medal row under a customer's photo: gold, silver and bronze with their counts
  const medalMini = (a) => { const won = a ? [1, 2, 3].filter((k) => num(a[MKEY[k]]) > 0) : [];
    return won.length ? `<div class="md-mini" aria-label="Medals won">${won.map((k) => `<span class="mm md${k}" title="${MEDAL_NAME[k]} · ${num(a[MKEY[k]])} won">${medalHtml(k)}<b>${num(a[MKEY[k]])}</b></span>`).join("")}</div>` : ""; };
  // 3.99.204: WEEK 2 OF NOVEMBER (the week a medal is for); the Redeem button of a customer's Achieved tab
  const weekOf = (p) => { const d = new Date(`${String(p).slice(0, 10)}T00:00:00`); return `WEEK ${Math.ceil(d.getDate() / 7)} OF ${MON[d.getMonth()]}`; };
  const bindAch = (el, customerId, reload) => el?.querySelectorAll("[data-redeem]").forEach((b) => (b.onclick = async () => {
    if (!(await confirmBox(`Redeem the medal prizes <b>PHP ${amt(b.dataset.redeem)}</b> to this customer's account? It is taken off the balance, and the medals are marked <b>CLAIMED</b>.`, { title: "Redeem to Account", ok: "Redeem" }))) return;
    b.disabled = true;
    const { data, error } = await sb.rpc("redeem_medal_prizes", { p_customer: customerId });
    if (error) { b.disabled = false; return fail(error, /redeem_medal|schema cache|PGRST202/.test(error.message || "") ? "Server update 131 is missing" : "Could not redeem"); }
    toast(`PHP ${amt(data?.amount)} taken off the balance (${data?.order_no || ""}).`); reload?.();
  }));
  // 3.99.208: the medal rules, shown once in the customer's Info tab (not under the medals)
  const medalRules = () => `<table class="mr-tab"><thead><tr><th>Medal</th><th>Weekly minimum</th><th>Prize</th></tr></thead><tbody>
    ${[[1, "GOLD", "100,000", "10,000"], [2, "SILVER", "60,000", "6,000"], [3, "BRONZE", "25,000", "3,000"]].map(([k, n, m, p]) => `<tr><td><span class="mr-dot ${MKEY[k]}"></span>#${k} ${n}</td><td>PHP ${m}</td><td>PHP ${p}</td></tr>`).join("")}</tbody></table>
    <p class="mr-small">Week: Monday to Sunday</p>`;
  const achievements = (kind, id) => Promise.resolve().then(() => sb.rpc("sales_achievements", { p_kind: kind, p_owner: id })).then((r) => (r.error ? null : r.data)).catch(() => null);
  // 3.99.386: VIP = a customer with a credit limit of PHP 1,000,000 or more: the gold animated badge near the name (back again)
  const vipBox = (limit) => (num(limit) >= 1000000 ? `<span class="vip-box" title="VIP · credit limit PHP ${peso(limit)}">${ic("crown")}<b>VIP</b></span>` : "");
  const customerRanks = () => rankList("c-all", () => sb.rpc("customer_ranks"));
  const shortName = (r, max = 22) => {
    const full = fullName(r);
    if (full.length <= max) return full;
    const ini = (w) => String(w || "").split(/\s+/).filter(Boolean).map((x) => x[0] + ".");
    const first = String(r?.first_name || "").trim(), mid = ini(middleOf(r)), lw = String(r?.last_name || "").trim().split(/\s+/).filter(Boolean);
    const a = [first, ...mid, ...lw].join(" ");
    return a.length <= max || lw.length < 2 ? a : [first, ...mid, ...ini(lw.slice(0, -1).join(" ")), lw[lw.length - 1]].join(" ");
  };
  async function loadMiddleNames() {
    try {
      // 3.99.702: every login (a customer reads their own; the staff the customers and employees they may see)
      const [cs, es] = await Promise.all([
        allRows(() => sb.from("customers").select("id, middle_name").not("middle_name", "is", null).order("id")).catch(() => ({})),
        allRows(() => sb.from("employees").select("id, middle_name").not("middle_name", "is", null).order("id")).catch(() => ({}))]);
      MIDDLE.clear(); for (const c of [...(cs?.data || []), ...(es?.data || [])]) if (c.middle_name) MIDDLE.set(c.id, c.middle_name);
    } catch (_) {}
  }
  const qtyText = (n) => QTY_FMT.format(Number(n || 0));
  const bdt = (n) => `BDT ${peso(n)}`;
  const verifyUrl = (code) => `${location.origin}${location.pathname}#verify/${encodeURIComponent(code)}`;
  const isoDay = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const isoToday = () => isoDay(new Date());
  const dayOf = (t) => (t ? isoDay(new Date(t)) : ""); // the day of a saved time, where the user is (the server saves in UTC: before 8 AM in Manila that is the day before)
  const monthDay = (m) => { const [y, mo] = String(m).split("-").map(Number), end = `${y}-${String(mo).padStart(2, "0")}-${new Date(y, mo, 0).getDate()}`; return end < isoToday() ? end : isoToday(); }; // the date of a monthly paper
  // Every date shows as MONTH DD YYYY in capitals (AUGUST 01 2026, OCTOBER 09 2026); with the time: OCTOBER 09 2026
  // 3:15 PM. The parts are joined with no-break spaces, so a date is never split over two lines.
  // A saved time (2026-10-05T17:30:00+00:00) shows the day it was where the user is, not the server's UTC day.
  const MON = ["JANUARY", "FEBRUARY", "MARCH", "APRIL", "MAY", "JUNE", "JULY", "AUGUST", "SEPTEMBER", "OCTOBER", "NOVEMBER", "DECEMBER"];
  const mdy = (iso) => {
    if (!iso) return "";
    let s = String(iso);
    if (/^\d{4}-\d\d-\d\d[T ]\d\d:\d\d/.test(s)) { const t = new Date(s.replace(" ", "T").replace(/([+-]\d\d)$/, "$1:00")); if (!isNaN(t)) s = isoDay(t); }
    const [y, m, d] = s.slice(0, 10).split("-");
    return MON[Number(m) - 1] && d ? `${MON[Number(m) - 1]}\u00a0${d}\u00a0${y}` : s;
  };
  // 3.50: every amount / number box shows its thousands as it is typed (50,000 · 100,000.50). The box becomes a text box;
  // reading it (el.value) still gives the plain number (50000), so every form saves as before.
  const valueProp = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value");
  const commaNum = (v) => {
    let s = String(v ?? "").replace(/[^\d.-]/g, "");
    const neg = s.startsWith("-"); s = s.replace(/-/g, "");
    const dot = s.indexOf("."), int = (dot < 0 ? s : s.slice(0, dot)).replace(/^0+(?=\d)/, ""), dec = dot < 0 ? null : s.slice(dot + 1).replace(/\./g, "");
    if (!int && dec === null) return neg ? "-" : "";
    return (neg ? "-" : "") + (int || "0").replace(/\B(?=(\d{3})+(?!\d))/g, ",") + (dec === null ? "" : "." + dec);
  };
  function commaBox(el) {
    if (el.dataset.comma) return;
    el.dataset.comma = "1";
    const dec = (el.getAttribute("step") || "1") !== "1";
    el.type = "text"; el.inputMode = dec ? "decimal" : "numeric"; el.autocomplete = "off";
    Object.defineProperty(el, "value", { configurable: true,
      get() { return valueProp.get.call(this).replace(/,/g, ""); },
      set(v) { valueProp.set.call(this, commaNum(v)); } });
    valueProp.set.call(el, commaNum(valueProp.get.call(el)));
    el.addEventListener("input", () => {
      const shown = valueProp.get.call(el), at = el.selectionStart ?? shown.length;
      const keep = shown.slice(0, at).replace(/[^\d.-]/g, "").length, out = commaNum(shown);
      if (out === shown) return;
      valueProp.set.call(el, out);
      let pos = 0, seen = 0;
      while (pos < out.length && seen < keep) { if (/[\d.-]/.test(out[pos])) seen++; pos++; }
      try { el.setSelectionRange(pos, pos); } catch { /* not focused */ }
    });
  }
  const commaAll = (root) => root.querySelectorAll?.('input[type="number"]').forEach(commaBox);
  new MutationObserver((ms) => ms.forEach((m) => m.addedNodes.forEach((n) => {
    if (n.nodeType !== 1) return;
    if (n.matches?.('input[type="number"]')) commaBox(n); else commaAll(n);
  }))).observe(document.documentElement, { childList: true, subtree: true });
  // every profile head carries a fine line (microtext) with EMON OVERRUNS and the record's own ID number (the first number
  // box of the head: account no, order no, employee no …); no hologram, no sticker
  // 3.99.198: the record's number: the head's title when it is a number (an order: OR-202608-0004), else the first "… No" box
  const headId = (h) => {
    const t = (el) => String(el?.textContent || "").trim().replace(/\s+/g, " ");
    const title = t(h.querySelector("h2"));
    if (/^[A-Z]{1,6}(?:-[A-Z0-9]+){1,4}$/.test(title)) return title.slice(0, 22);
    const box = [...h.querySelectorAll(".idbox")].find((b) => /\bNO\b/i.test(t(b.querySelector("small")))) || h.querySelector(".idbox");
    return t(box?.querySelector("b")).slice(0, 22);
  };
  const addSticker = (root) => root.querySelectorAll?.("#main .cust-hero:not(.has-auth)").forEach((h) => {
    const id = headId(h);
    h.classList.add("has-auth"); // 3.99.235: no round sticker on the profile heads (the microtext stays)
    h.dataset.micro = Array.from({ length: 10 }, () => (id ? `EMON OVERRUNS · ${id}` : "EMON OVERRUNS")).join(" · ");
  });
  new MutationObserver((ms) => { for (const m of ms) for (const n of m.addedNodes) if (n.nodeType === 1) { if (n.matches?.("#main .cust-hero")) addSticker(n.parentNode); else if (n.querySelector?.(".cust-hero")) addSticker(n); } })
    .observe(document.documentElement, { childList: true, subtree: true });
  // 3.99.175: a login that may not see the money (no "13 See Balances & History"): every box that would only show ••••• is
  // hidden completely (the tiles, the shop boxes, the profile money boxes), not shown empty
  const MONEY_BOX = ".tile, .os-kpi, .ol-kpi, .rec-tile, .mv-tile, .soa-tile, .blx-tile, .ol-card-n > div, #main .cust-hero .idbox, .due-card";
  const hideMasked = (root) => {
    if (!S.hideMoney || !root?.querySelectorAll) return;
    const list = [...(root.matches?.(MONEY_BOX) ? [root] : []), ...root.querySelectorAll(MONEY_BOX)];
    for (const el of list) {
      const v = el.querySelector("b, .v");
      if (v && /•{3,}/.test(v.textContent) && !/[0-9]/.test(v.textContent.replace(/•/g, ""))) el.classList.add("money-hidden");
    }
  };
  new MutationObserver((ms) => { if (!S.hideMoney) return; for (const m of ms) for (const n of m.addedNodes) { if (n.nodeType === 1) hideMasked(n); else if (n.nodeType === 3) { const box = n.parentElement?.closest(MONEY_BOX); if (box) hideMasked(box); } } })
    .observe(document.documentElement, { childList: true, subtree: true });
  // 3.99.723: THE EYE: on the Director's Customers, Invoices and Payments pages (the lists, one record, the search) every
  // amount shows as ••••• until the eye button beside the title is pressed and the passkey or login password is given. Then
  // they stay shown until sign out (or until the eye is pressed again). Only the words on the screen are covered: the
  // records, the sums and the papers (Print, Download) keep the real amounts. Other logins see what they saw before.
  const EYE_PAGES = new Set(["customers", "customer", "collectarea", "blacklist", "invoices", "invoice", "payments", "payment", "find", "analysis", "creditnotes", "budget", "officeledger", "manufacturing", "mfglot", "storestock", "companyaccount"]);
  const EYE_KEY = "eoAmounts"; // the login that opened the amounts, kept for this tab like the sign in itself
  let eyeFor = ""; try { eyeFor = sessionStorage.getItem(EYE_KEY) || ""; } catch (_) { /* no site data */ }
  const eyeSet = (id) => { forgetPages(); eyeFor = id; try { sessionStorage.setItem(EYE_KEY, id); } catch (_) { /* no site data */ } };
  const eyeOpen = () => !!eyeFor && eyeFor === S.session?.user?.id;
  const eyeCovers = () => isAdmin() && !eyeOpen() && EYE_PAGES.has(location.hash.slice(1).split("/")[0]);
  const AMOUNT = /(^|[^\d.,])-?\d[\d,]*\.\d{2}(?!\d|\.\d)/g; // an amount as peso() writes it: 1,234.00
  const IN_WORDS = /\b(PESOS|TAKA) [A-Z][A-Z ,&-]*(\d\d\/100 )?ONLY\b/g; // the same amount in words
  const coverText = (v) => v.replace(AMOUNT, "$1•••••").replace(IN_WORDS, "$1 •••••");
  const covered = new WeakMap(); // the cover (or the box with a covered tip) -> the real words
  function coverAmounts(root) {
    const tw = document.createTreeWalker(root, NodeFilter.SHOW_TEXT), list = root.nodeType === 3 ? [root] : [];
    while (tw.nextNode()) list.push(tw.currentNode);
    for (const t of list) {
      const real = t.nodeValue, shown = coverText(real);
      if (shown === real || t.parentElement?.closest("textarea, script, style")) continue;
      const c = document.createElement("eo-amount"); // its own tag: no style of the page is meant for it
      c.textContent = shown; covered.set(c, real); t.replaceWith(c);
    }
    if (root.nodeType !== 1) return;
    for (const el of [root, ...root.querySelectorAll("[title], [aria-label]")]) for (const a of ["title", "aria-label"]) {
      const real = el.getAttribute(a), shown = real && coverText(real);
      if (!real || shown === real) continue;
      covered.set(el, { ...covered.get(el), [a]: real }); el.setAttribute(a, shown); el.dataset.amountTip = "1";
    }
  }
  function uncoverAmounts() {
    $$("eo-amount").forEach((c) => c.replaceWith(covered.get(c) ?? c.textContent));
    $$("[data-amount-tip]").forEach((el) => { for (const [a, v] of Object.entries(covered.get(el) || {})) el.setAttribute(a, v); el.removeAttribute("data-amount-tip"); });
  }
  // runs before the page is painted, so an amount is never seen for a moment
  new MutationObserver((ms) => {
    if (!eyeCovers()) return;
    for (const m of ms) for (const n of m.addedNodes) {
      if (!n.isConnected || (n.nodeType !== 1 && n.nodeType !== 3)) continue;
      if ((n.nodeType === 1 ? n : n.parentElement)?.closest("#main, .modal")) coverAmounts(n);
      else if (n.nodeType === 1) n.querySelectorAll("#main, .modal").forEach(coverAmounts);
    }
  }).observe(document.documentElement, { childList: true, subtree: true });
  // 3.99.815: MARKS IN PLACE OF :has(). A details box without any input is .ro, the row of a sold box is .bx-sold-row. The
  // styles asked this with :has() for every child, so one small change anywhere made the browser style the whole page again.
  const markBox = (f) => f.classList.toggle("ro", !f.querySelector("input, select, textarea"));
  function markIn(n) {
    if (n.matches(".fields")) markBox(n);
    n.querySelectorAll(".fields").forEach(markBox);
    (n.matches(".home-hero") ? [n] : n.querySelectorAll("#main > .home-hero")).forEach((h) => h.parentElement.classList.add("home-pg"));
    n.querySelectorAll("#fbGrid .pill.bx-sold").forEach((p) => p.closest("tr")?.classList.add("bx-sold-row"));
  }
  new MutationObserver((ms) => {
    const seen = new Set();
    for (const m of ms) {
      const f = m.target.closest?.(".fields");
      if (f) seen.add(f);
      for (const n of m.addedNodes) if (n.nodeType === 1 && n.isConnected) { markIn(n); if (n.closest("#fbGrid")) markIn(n.closest("#fbGrid").parentElement); }
    }
    seen.forEach(markBox);
  }).observe(document.documentElement, { childList: true, subtree: true });
  const eyeInner = () => `${ic("eye")}<span>${eyeOpen() ? "Hide Amounts" : "Show Amounts"}</span>`;
  const eyeBtn = (key) => (isAdmin() && EYE_PAGES.has(key) ? `<button type="button" class="btn small amt-eye${eyeOpen() ? "" : " shut"}" id="amtEye" aria-label="${eyeOpen() ? "Hide" : "Show"} amounts">${eyeInner()}</button>` : "");
  document.addEventListener("click", async (e) => {
    const b = e.target.closest?.("#amtEye"); if (!b || b.disabled) return;
    const id = S.session?.user?.id;
    if (eyeOpen()) { eyeSet(""); $$("#main, .modal").forEach(coverAmounts); }
    else {
      b.disabled = true;
      const ok = await vaultGate({ always: true, title: "Show Amounts", card: true, say: `${window.EOApp?.linux ? "Put your ID card on the card reader" : "Use your passkey"} or enter your <b>login password</b> to show the amounts.` });
      b.disabled = false;
      if (!ok || !id || S.session?.user?.id !== id) return;
      eyeSet(id); uncoverAmounts();
    }
    const now = $("#amtEye"); if (now) { now.classList.toggle("shut", !eyeOpen()); now.setAttribute("aria-label", `${eyeOpen() ? "Hide" : "Show"} amounts`); now.innerHTML = eyeInner(); }
  });
  // 3.36: a month as OCTOBER 2026 (from 2026-10 or any date in it), in every section
  const monthOf = (d) => String(d || "").slice(0, 7);
  const monthText = (d) => { const [y, m] = monthOf(d).split("-"); return MON[Number(m) - 1] ? `${MON[Number(m) - 1]} ${y}` : ""; };
  const stamp = (d = new Date()) => `${mdy(isoDay(d))} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  const dateTime = (iso) => { if (!iso) return ""; const d = new Date(iso), h = d.getHours(); return `${mdy(isoDay(d))} ${h % 12 || 12}:${pad(d.getMinutes())} ${h < 12 ? "AM" : "PM"}`; };
  // Dates the database writes as "20 Jun 2026" (record verification) show as JUNE 20 2026 too.
  const fixDates = (v) => String(v ?? "").replace(/^\d{4}-\d{2}-\d{2}$/, (d) => mdy(d)).replace(/\b(\d{1,2}) (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) (\d{4})\b/g,
    (_, d, m, y) => `${MON.find((x) => x.startsWith(m.toUpperCase()))}\u00a0${pad(d)}\u00a0${y}`);
  // The website (config.js): its name for printed headers, and a link for the screens anyone can see.
  const siteName = () => String(C.company.website || "").replace(/^https?:\/\//, "").replace(/\/$/, "");
  const siteText = () => (siteName() ? ` · ${esc(siteName())}` : "");
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
  const isAdmin = () => S.profile?.role === "admin";
  const isStaff = () => ["admin", "coadmin", "staff"].includes(S.profile?.role); // 3.99.440: + CO-ADMIN
  const isCoAdmin = () => S.profile?.role === "coadmin";
  const meId = () => S.session?.user?.id;
  // a "label | value" table; a row [label, value, html] shows html as it is instead of the value; an empty value shows —
  const kvTable = (rows) => `<div class="grid-wrap"><table class="grid kv-table"><tbody>${rows.map(([k, v, html]) => `<tr><th scope="row">${esc(k)}</th><td>${html || esc(v || "—")}</td></tr>`).join("")}</tbody></table></div>`;
  // 2.4: the Terms of Payment of an invoice, and its due date (none for other terms)
  // 3.84: CASH ON DELIVERY is written COD (an old record with CASH ON DELIVERY counts the same)
  const TERMS = ["PAID", "COD", "7 DAYS", "15 DAYS", "30 DAYS", "45 DAYS", "60 DAYS", "90 DAYS"];
  const termsDue = (iso, terms) => {
    if (!iso || !terms) return "";
    if (terms === "COD" || terms === "CASH ON DELIVERY" || terms === "PAID") return iso; // 3.99.114: PAID is due at once
    const m = /^(\d{1,3}) DAYS$/.exec(terms);
    if (!m) return "";
    const d = new Date(iso + "T00:00:00"); d.setDate(d.getDate() + Number(m[1])); return isoDay(d);
  };
  // 2.4: an invoice that is partly paid shows PARTIAL PAYMENT
  const PILL_LABEL = { partial: "PARTIAL" }; // 3.99.210: was PARTIAL PAYMENT
  const pill = (s, label) => `<span class="pill ${esc(s)}">${esc(label || PILL_LABEL[s] || String(s || "").replace(/_/g, " ").toUpperCase())}</span>`;
  // The steps of an e-bill: 1 SHIP, 2 RELEASED, 3 SALES, 4 PAID (saved as shipped, released, sold, paid; an e-bill
  // marked "arrived" before Update 2.0 is still at SHIP).
  const EBILL_STEP = { shipped: "SHIP", arrived: "SHIP", released: "RELEASED", sold: "SOLD", paid: "PAID" };
  const ebillStep = (s) => EBILL_STEP[s] || String(s || "").toUpperCase();
  const ebillPill = (s) => pill(s, ebillStep(s));
  // The top role is called Director in the portal (stored as "admin"); everyone else is shown with their job position.
  const roleName = (r) => ({ admin: "Admin", coadmin: "Co-Admin", staff: "User", viewer: "User" })[r] || r || ""; // 3.99.440: ADMIN · CO-ADMIN · USER
  const personTitle = (role, position) => role === "admin" ? position || "Operational Director" : position || roleName(role); // 3.99.232: the Director's own Position first
  // 3.99.253: the level of a position: 2 silver (manager, officer, director, head, accountant), 3 bronze (supervisor, lead,
  // in-charge, coordinator, cashier), else plain
  const titleTier = (pos) => { const p = String(pos || "").toLowerCase();
    return /director|manager|officer|head|accountant|chief|admin/.test(p) ? "staff-silver" : /supervisor|lead|in[- ]?charge|coordinator|cashier|team/.test(p) ? "staff-bronze" : "staff-plain"; };
  const titleHtml = (role, position, assigned = false) => { // 3.99.255: the title as a badge like VIP: gold (the Director), silver, bronze, plain
    const t = esc(String(position || (role === "admin" ? "Operational Director" : roleName(role)) || "").toUpperCase());
    const k = role === "admin" ? "gold" : ({ "staff-silver": "silver", "staff-bronze": "bronze" })[titleTier(position)] || "plain";
    return `<span class="tbadge tb-${k}${assigned ? " assigned-profile-badge" : ""}">${k === "gold" ? ic("crown") : ""}<b>${t}</b></span>`; };
  // SQL 359: DAY OFF UNTIL 3 JAN 2027 stands in place of the job title of everyone who is off today, on every page (the
  // printed papers keep the position). The list is asked again every 2 minutes, behind the page.
  const offDay = (d) => { const [y, m, n] = String(d).slice(0, 10).split("-").map(Number); return `${n} ${["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"][m - 1]} ${y}`; };
  let offAt = 0, offAsk = null;
  function loadDaysOff(again) {
    if (!again && offAsk && Date.now() - offAt < 120000) return offAsk;
    offAt = Date.now();
    return (offAsk = Promise.resolve(sb.rpc("days_off_now")).then(({ data, error }) => { if (!error) S.daysOff = new Map((data || []).map((r) => [r.employee_id, r.until])); }, () => {}));
  }
  const offText = (empId) => { const d = empId && ((S.dayOff && empId === S.empId && S.dayOff.until) || S.daysOff?.get(empId)); return d ? `DAY OFF UNTIL ${offDay(d)}` : ""; };
  const offBadge = (empId) => { const t = offText(empId); return t ? `<span class="tbadge tb-off">${ic("clock")}<b>${t}</b></span>` : ""; };
  const posOf = (em) => offText(em?.id) || em?.position || "";
  // 3.99.234: where someone works: the shop (its logo, code and name), a company, or the EO OFFICE; and since when
  const officeText = (t) => String(t || "").replace(/REGIONAL OFFICE (MANILA|DHAKA)/gi, "MANILA OFFICE"); // 3.99.436; SQL 270: one office
  const placeBadge = (pl, cls = "") => {
    if (!pl || !pl.kind) return "";
    const logo = pl.kind === "outlet" && pl.outlet && window.EO.storeLogo ? window.EO.storeLogo(pl.outlet, "wp-logo") : `<span class="wp-ic">${ic(pl.kind === "office" ? "warehouse" : "building")}</span>`;
    const since = pl.since ? `<small>SINCE ${esc(mdy(String(pl.since).slice(0, 10)))}</small>` : "";
    pl = { ...pl, code: officeText(pl.code), name: officeText(pl.name) };
    return `<span class="wp-badge wp-${esc(pl.kind)} ${cls}">${logo}<span><b>${esc(String(pl.code || "").toUpperCase())}</b>${pl.name && pl.name !== pl.code ? `<em>${esc(String(pl.name).toUpperCase())}</em>` : ""}${since}</span></span>`;
  };
  // 3.99.269: DOWNLOAD LOG of a customer, an employee or a company: "2026-11-23T04:21:30Z  WHAT · BY · NOTE"
  function downloadLog(title, entries) {
    // 3.99.270: Manila time: "2026-10-01 01:30 P.M"
    const iso = (t) => { const d = new Date(t); if (isNaN(d)) return String(t || "");
      const m = new Date(d.toLocaleString("en-US", { timeZone: "Asia/Manila" })), h = m.getHours(), p2 = (n) => String(n).padStart(2, "0");
      return `${m.getFullYear()}-${p2(m.getMonth() + 1)}-${p2(m.getDate())} ${p2(h % 12 || 12)}:${p2(m.getMinutes())} ${h < 12 ? "A.M" : "P.M"}`; };
    const rows = (entries || []).filter((e) => e && e.at).sort((a, b) => String(a.at).localeCompare(String(b.at)))
      .map((e) => `${iso(e.at)}   ${[e.what + (e.eoid ? ` ${eoShort(e.eoid).replace(/-/g, "")}` : ""), e.by, e.note].filter((x) => x != null && String(x).trim() !== "").join(" · ")}`);
    const text = [`${APP} · LOG · ${title}`, `Downloaded ${iso(new Date())} by ${S.profile?.full_name || ""}`, "", ...rows, "", `${many(rows.length, "line")}`].join("\n");
    const name = `LOG-${eoShort(title).replace(/[^A-Za-z0-9-]+/g, "-").replace(/^-|-$/g, "")}.txt`;
    window.EO.ledgerSave(`Log · ${title}`, "txt", rows.length, [], () => downloadFile(name, new Blob(["\ufeff" + eoShort(text).replace(/\n/g, "\r\n")], { type: "text/plain;charset=utf-8" }))); // 3.99.725: the .txt itself, opens in Notepad
  }
  // 3.99.720: a download is the file itself (a PDF opens with one tap), no longer inside a ZIP
  async function downloadFile(name, original) {
    const url = URL.createObjectURL(original), save = document.createElement("a");
    save.href = url;
    save.download = name;
    save.dataset.ready = "1";
    document.body.appendChild(save);
    save.click();
    save.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }
  document.addEventListener("click", async (event) => {
    const link = event.target.closest?.("a[download]");
    if (!link || link.dataset.ready === "1" || !/\.(pdf|txt|csv|docx?|xlsx?)$/i.test(link.getAttribute("download") || "")) return;
    event.preventDefault();
    const originalName = link.getAttribute("download") || "Document";
    const url = link.href;
    try {
      link.setAttribute("aria-busy", "true");
      const response = await fetch(url);
      if (!response.ok) throw new Error("Download unavailable");
      await downloadFile(originalName, await response.blob());
    } catch (error) {
      toast(`Could not download the file: ${error.message || error}`, true);
    } finally {
      link.removeAttribute("aria-busy");
    }
  });
  // 3.99.227: the Director's name with a gold crown on top
  const bossName = (name, role) => role === "admin" ? `<span class="boss-name"><span class="boss-crown" aria-hidden="true">${ic("crown")}</span>${esc(name)}</span>` : esc(name);
  // Seen in the last 3 minutes = active now.
  const online = (ts) => !!ts && Date.now() - new Date(ts).getTime() < 3 * 60 * 1000;
  function timeAgo(iso) {
    if (!iso) return "";
    const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
    if (s < 60) return "just now";
    if (s < 3600) return `${Math.floor(s / 60)} min ago`;
    if (s < 86400) return `${Math.floor(s / 3600)} hr ago`;
    if (s < 7 * 86400) return `${Math.floor(s / 86400)} day${s < 2 * 86400 ? "" : "s"} ago`;
    return mdy(iso);
  }
  // 3.99.163: while a page loads: soft shining rows; 3.99.834: white cards shaped like the records (styles.css, .loading.sk).
  // "Loading" is written only on a whole page (.sk-page); a page with several lists does not say it again and again
  const busy = (text = "Loading") => `<div class="loading sk" role="status" aria-label="${esc(text)}"><span class="sk-t${text === "Loading" ? " sk-q" : ""}"><span class="spin sm"></span>${esc(text)}</span><span class="sk-k"><i></i><i></i><i></i><i></i></span><i class="sk-b"></i><i class="sk-b"></i><i class="sk-b"></i><i class="sk-b sk-w"></i><i class="sk-b sk-w"></i></div>`;

  // 3.99.623: the app never zooms as a whole page (like an installed app); the document viewer has its own zoom
  ["gesturestart", "gesturechange"].forEach((k) => document.addEventListener(k, (e) => e.preventDefault(), { passive: false }));
  // 3.99.672: no blocking touch handler on the whole page (it made every scroll wait for the app): the page never pinch-zooms
  // by the style rule html { touch-action: pan-x pan-y } and the viewport setting, so scrolling stays smooth
  // 3.99.622: Google Material Symbols (Rounded, Apache 2.0), stored here: no download, sharp at any size
  const ICONS = {
    // 3.99.895: white and dark mode
    sun: '<path d="M480-360q50 0 85-35t35-85q0-50-35-85t-85-35q-50 0-85 35t-35 85q0 50 35 85t85 35Zm0 80q-83 0-141.5-58.5T280-480q0-83 58.5-141.5T480-680q83 0 141.5 58.5T680-480q0 83-58.5 141.5T480-280ZM200-440H40v-80h160v80Zm720 0H760v-80h160v80ZM440-760v-160h80v160h-80Zm0 720v-160h80v160h-80ZM256-650l-101-97 57-59 96 100-52 56Zm492 496-97-101 53-55 101 97-57 59Zm-98-550 97-101 59 57-100 96-56-52ZM154-212l101-97 55 53-97 101-59-57Z"/>',
    moon: '<path d="M480-120q-150 0-255-105T120-480q0-150 105-255t255-105q14 0 27.5 1t26.5 3q-41 29-65.5 75.5T444-660q0 90 63 153t153 63q55 0 101-24.5t75-65.5q2 13 3 26.5t1 27.5q0 150-105 255T480-120Zm0-80q88 0 158-48.5T740-375q-20 5-40 8t-40 3q-123 0-209.5-86.5T364-660q0-20 3-40t8-40q-78 32-126.5 102T200-480q0 116 82 198t198 82Z"/>',
    // 3.99.656: Google Material Symbols (rounded) for the tab tiles: each tab its own icon
    t_account_balance_wallet: '<path d="M180-233v53-600 547Zm0 113q-24.75 0-42.37-17.63Q120-155.25 120-180v-600q0-24.75 17.63-42.38Q155.25-840 180-840h600q24.75 0 42.38 17.62Q840-804.75 840-780v134h-60v-134H180v600h600v-133h60v133q0 24.75-17.62 42.37Q804.75-120 780-120H180Zm358-173q-30.52 0-52.26-21.44Q464-335.89 464-366v-227q0-30.11 21.74-51.56Q507.48-666 538-666h270q30.53 0 52.26 21.44Q882-623.11 882-593v227q0 30.11-21.74 51.56Q838.53-293 808-293H538Zm284-60v-253H524v253h298Zm-124.5-81.96Q716-453.92 716-481q0-26.25-19-44.63Q678-544 652-544t-45 18.37q-19 18.38-19 44.63 0 27.08 18.74 46.04Q625.47-416 652.24-416q26.76 0 45.26-18.96Z"/>',
    t_account_box: '<path d="M180-217q60-56 136-90.5T480-342q88 0 164 34.5T780-217v-563H180v563Zm400-244q40-40 40-98t-40-98q-40-40-98-40t-98 40q-40 40-40 98t40 98q40 40 98 40t98-40ZM180-120q-24 0-42-18t-18-42v-600q0-24 18-42t42-18h600q24 0 42 18t18 42v600q0 24-18 42t-42 18H180Zm43-60h513q-62-53-125.5-77.5T480-282q-67 0-130.5 24.5T223-180Zm204-324q-23-23-23-55t23-55q23-23 55-23t55 23q23 23 23 55t-23 55q-23 23-55 23t-55-23Zm53 5Z"/>',
    t_assignment_return: '<path d="M448-450h152q12.75 0 21.38-8.68 8.62-8.67 8.62-21.5 0-12.82-8.62-21.32-8.63-8.5-21.38-8.5H448l53-53q9-9 9-21.1 0-12.1-9-20.9-9-9-21.5-9t-21.5 9L353-501q-9 9-9 21t9 21l105 105q9 9 21.5 8.5T501-355q9-9 9-21.5t-9-21.5l-53-52ZM180-120q-24.75 0-42.37-17.63Q120-155.25 120-180v-600q0-24.75 17.63-42.38Q155.25-840 180-840h205q5-35 32-57.5t63-22.5q36 0 63 22.5t32 57.5h205q24.75 0 42.38 17.62Q840-804.75 840-780v600q0 24.75-17.62 42.37Q804.75-120 780-120H180Zm0-60h600v-600H180v600Zm324.5-627.5Q515-818 515-832t-10.5-24.5Q494-867 480-867t-24.5 10.5Q445-846 445-832t10.5 24.5Q466-797 480-797t24.5-10.5ZM180-180v-600 600Z"/>',
    t_bar_chart: '<path d="M690-160q-12.75 0-21.37-8.63Q660-177.25 660-190v-220q0-12.75 8.63-21.38Q677.25-440 690-440h80q12.75 0 21.38 8.62Q800-422.75 800-410v220q0 12.75-8.62 21.37Q782.75-160 770-160h-80Zm-250 0q-12.75 0-21.37-8.63Q410-177.25 410-190v-580q0-12.75 8.63-21.38Q427.25-800 440-800h80q12.75 0 21.38 8.62Q550-782.75 550-770v580q0 12.75-8.62 21.37Q532.75-160 520-160h-80Zm-250 0q-12.75 0-21.37-8.63Q160-177.25 160-190v-380q0-12.75 8.63-21.38Q177.25-600 190-600h80q12.75 0 21.38 8.62Q300-582.75 300-570v380q0 12.75-8.62 21.37Q282.75-160 270-160h-80Z"/>',
    t_block: '<path d="M324-111.5Q251-143 197-197t-85.5-127Q80-397 80-480t31.5-156Q143-709 197-763t127-85.5Q397-880 480-880t156 31.5Q709-817 763-763t85.5 127Q880-563 880-480t-31.5 156Q817-251 763-197t-127 85.5Q563-80 480-80t-156-31.5ZM480-140q61.01 0 117.51-20.5Q654-181 699-220L220-699q-38 46-59 102.17T140-480q0 142.37 98.81 241.19Q337.63-140 480-140Zm259-121q37-45 59-101.49 22-56.5 22-117.51 0-142.38-98.81-241.19T480-820q-60.66 0-116.83 21T261-739l478 478ZM480-480Z"/>',
    t_calendar_month: '<path d="M180-80q-24 0-42-18t-18-42v-620q0-24 18-42t42-18h65v-28q0-13.6 9-22.8 9-9.2 23.02-9.2t23.5 9.2Q310-861.6 310-848v28h340v-28q0-13.6 9-22.8 9-9.2 23.02-9.2t23.5 9.2Q715-861.6 715-848v28h65q24 0 42 18t18 42v620q0 24-18 42t-42 18H180Zm0-60h600v-430H180v430Zm0-490h600v-130H180v130Zm0 0v-130 130Zm300 230q-17 0-28.5-11.5T440-440q0-17 11.5-28.5T480-480q17 0 28.5 11.5T520-440q0 17-11.5 28.5T480-400Zm-188.5-11.5Q280-423 280-440t11.5-28.5Q303-480 320-480t28.5 11.5Q360-457 360-440t-11.5 28.5Q337-400 320-400t-28.5-11.5ZM640-400q-17 0-28.5-11.5T600-440q0-17 11.5-28.5T640-480q17 0 28.5 11.5T680-440q0 17-11.5 28.5T640-400ZM480-240q-17 0-28.5-11.5T440-280q0-17 11.5-28.5T480-320q17 0 28.5 11.5T520-280q0 17-11.5 28.5T480-240Zm-188.5-11.5Q280-263 280-280t11.5-28.5Q303-320 320-320t28.5 11.5Q360-297 360-280t-11.5 28.5Q337-240 320-240t-28.5-11.5ZM640-240q-17 0-28.5-11.5T600-280q0-17 11.5-28.5T640-320q17 0 28.5 11.5T680-280q0 17-11.5 28.5T640-240Z"/>',
    t_campaign: '<path d="M850-450h-90q-12.75 0-21.37-8.68-8.63-8.67-8.63-21.5 0-12.82 8.63-21.32 8.62-8.5 21.37-8.5h90q12.75 0 21.38 8.68 8.62 8.67 8.62 21.5 0 12.82-8.62 21.32-8.63 8.5-21.38 8.5ZM677-274q8-10 19.83-12 11.82-2 22.17 6l73 54q10 8 12 19.83 2 11.82-6 22.17-8 10-19.83 12-11.82 2-22.17-6l-73-54q-10-8-12-19.83-2-11.82 6-22.17Zm115-460-70 53q-10.35 8-22.17 6Q688-677 680-687q-8-10-6-22t12-20l70-53q10.35-8 22.17-6Q790-786 798-776q8 10 6 22t-12 20ZM210-360h-70q-24.75 0-42.37-17.63Q80-395.25 80-420v-120q0-24.75 17.63-42.38Q115.25-600 140-600h180l155-93q15-9 30-.06 15 8.93 15 26.06v374q0 17.13-15 26.06-15 8.94-30-.06l-155-93h-50v130q0 12.75-8.68 21.37-8.67 8.63-21.5 8.63-12.82 0-21.32-8.63-8.5-8.62-8.5-21.37v-130Zm250 14v-268l-124 74H140v120h196l124 74Zm100 0v-268q27 24 43.5 58.5T620-480q0 41-16.5 75.5T560-346ZM300-480Z"/>',
    t_cancel: '<path d="m480-438 129 129q9 9 21 9t21-9q9-9 9-21t-9-21L522-480l129-129q9-9 9-21t-9-21q-9-9-21-9t-21 9L480-522 351-651q-9-9-21-9t-21 9q-9 9-9 21t9 21l129 129-129 129q-9 9-9 21t9 21q9 9 21 9t21-9l129-129Zm0 358q-82 0-155-31.5t-127.5-86Q143-252 111.5-325T80-480q0-83 31.5-156t86-127Q252-817 325-848.5T480-880q83 0 156 31.5T763-763q54 54 85.5 127T880-480q0 82-31.5 155T763-197.5q-54 54.5-127 86T480-80Zm0-60q142 0 241-99.5T820-480q0-142-99-241t-241-99q-141 0-240.5 99T140-480q0 141 99.5 240.5T480-140Zm0-340Z"/>',
    t_check_circle: '<path d="m421-389-98-98q-9-9-22-9t-23 10q-9 9-9 22t9 22l122 123q9 9 21 9t21-9l239-239q10-10 10-23t-10-23q-10-9-23.5-8.5T635-603L421-389Zm59 309q-82 0-155-31.5t-127.5-86Q143-252 111.5-325T80-480q0-83 31.5-156t86-127Q252-817 325-848.5T480-880q83 0 156 31.5T763-763q54 54 85.5 127T880-480q0 82-31.5 155T763-197.5q-54 54.5-127 86T480-80Zm0-60q142 0 241-99.5T820-480q0-142-99-241t-241-99q-141 0-240.5 99T140-480q0 141 99.5 240.5T480-140Zm0-340Z"/>',
    t_confirmation_number: '<path d="M140-160q-24.75 0-42.37-17.63Q80-195.25 80-220v-132q0-10.19 5.5-17.59Q91-377 100-380q31-11 48.5-39.5t17.5-60q0-31.5-17.5-60.5T100-580q-9-3-14.5-10.41Q80-597.81 80-608v-132q0-24.75 17.63-42.38Q115.25-800 140-800h680q24.75 0 42.38 17.62Q880-764.75 880-740v132q0 10.19-5.5 17.59Q869-583 860-580q-31 11-48.5 40T794-479.5q0 31.5 17.5 60T860-380q9 3 14.5 10.41 5.5 7.4 5.5 17.59v132q0 24.75-17.62 42.37Q844.75-160 820-160H140Zm0-60h680v-109q-38-26-62-65t-24-86q0-47 24-86t62-65v-109H140v109q39 26 62.5 65t23.5 86q0 47-23.5 86T140-329v109Zm340-63q12 0 21-9t9-21q0-12-9-21t-21-9q-12 0-21 9t-9 21q0 12 9 21t21 9Zm0-167q12 0 21-9t9-21q0-12-9-21t-21-9q-12 0-21 9t-9 21q0 12 9 21t21 9Zm0-167q12 0 21-9t9-21q0-12-9-21t-21-9q-12 0-21 9t-9 21q0 12 9 21t21 9Zm0 137Z"/>',
    t_credit_score: '<path d="M140-640h680v-100H140v100ZM80-740q0-24 18-42t42-18h680q24 0 42 18t18 42v209q0 12.75-8.62 21.37Q862.75-501 850-501H140v281h203q12.75 0 21.38 8.68 8.62 8.67 8.62 21.5 0 12.82-8.62 21.32-8.63 8.5-21.38 8.5H140q-24 0-42-18t-18-42v-520Zm60 0v520-120 89-489ZM598-92q-5 0-10.5-2t-10.5-7L449-229q-9-9-8.5-21.5t9.71-21.89q8.45-8.61 21.12-8.61 12.67 0 21.67 9l105 106 218-218q9.07-9 21.53-8.5Q850-392 859-383q8.25 9 8.63 21 .37 12-8.63 21L619-101q-5 5-10.09 7T598-92Z"/>',
    t_delete: '<path d="M261-120q-24.75 0-42.37-17.63Q201-155.25 201-180v-570h-11q-12.75 0-21.37-8.68-8.63-8.67-8.63-21.5 0-12.82 8.63-21.32 8.62-8.5 21.37-8.5h158q0-13 8.63-21.5 8.62-8.5 21.37-8.5h204q12.75 0 21.38 8.62Q612-822.75 612-810h158q12.75 0 21.38 8.68 8.62 8.67 8.62 21.5 0 12.82-8.62 21.32-8.63 8.5-21.38 8.5h-11v570q0 24.75-17.62 42.37Q723.75-120 699-120H261Zm438-630H261v570h438v-570ZM418.5-274.63q8.5-8.62 8.5-21.37v-339q0-12.75-8.68-21.38-8.67-8.62-21.5-8.62-12.82 0-21.32 8.62-8.5 8.63-8.5 21.38v339q0 12.75 8.68 21.37 8.67 8.63 21.5 8.63 12.82 0 21.32-8.63Zm166 0q8.5-8.62 8.5-21.37v-339q0-12.75-8.68-21.38-8.67-8.62-21.5-8.62-12.82 0-21.32 8.62-8.5 8.63-8.5 21.38v339q0 12.75 8.68 21.37 8.67 8.63 21.5 8.63 12.82 0 21.32-8.63ZM261-750v570-570Z"/>',
    t_description: '<path d="M349-250h262q12.75 0 21.38-8.68 8.62-8.67 8.62-21.5 0-12.82-8.62-21.32-8.63-8.5-21.38-8.5H349q-12.75 0-21.37 8.68-8.63 8.67-8.63 21.5 0 12.82 8.63 21.32 8.62 8.5 21.37 8.5Zm0-170h262q12.75 0 21.38-8.68 8.62-8.67 8.62-21.5 0-12.82-8.62-21.32-8.63-8.5-21.38-8.5H349q-12.75 0-21.37 8.68-8.63 8.67-8.63 21.5 0 12.82 8.63 21.32 8.62 8.5 21.37 8.5ZM220-80q-24 0-42-18t-18-42v-680q0-24 18-42t42-18h336q12.44 0 23.72 5T599-862l183 183q8 8 13 19.28 5 11.28 5 23.72v496q0 24-18 42t-42 18H220Zm331-584v-156H220v680h520v-494H581q-12.75 0-21.37-8.63Q551-651.25 551-664ZM220-820v186-186 680-680Z"/>',
    t_door_open: '<path d="M461.5-458.68q8.5-8.67 8.5-21.5 0-12.82-8.68-21.32-8.67-8.5-21.5-8.5-12.82 0-21.32 8.68-8.5 8.67-8.5 21.5 0 12.82 8.68 21.32 8.67 8.5 21.5 8.5 12.82 0 21.32-8.68ZM260-120v-60l280-49v-466q0-14-7.5-24.5T512-732l-252-39v-59l266 46q32 5 53 29.9t21 58.1v466q0 21.66-14.18 38.46Q571.64-174.73 550-171l-290 51Zm0-60h440v-590H260v-1 591Zm-110 60q-12.75 0-21.37-8.68-8.63-8.67-8.63-21.5 0-12.82 8.63-21.32 8.62-8.5 21.37-8.5h50v-590q0-24.75 17.63-42.38Q235.25-830 260-830h440q24.75 0 42.38 17.62Q760-794.75 760-770v590h50q12.75 0 21.38 8.68 8.62 8.67 8.62 21.5 0 12.82-8.62 21.32-8.63 8.5-21.38 8.5H150Z"/>',
    t_edit_note: '<path d="M190-410q-12.75 0-21.37-8.68-8.63-8.67-8.63-21.5 0-12.82 8.63-21.32 8.62-8.5 21.37-8.5h240q12.75 0 21.38 8.68 8.62 8.67 8.62 21.5 0 12.82-8.62 21.32-8.63 8.5-21.38 8.5H190Zm0-165q-12.75 0-21.37-8.68-8.63-8.67-8.63-21.5 0-12.82 8.63-21.32 8.62-8.5 21.37-8.5h410q12.75 0 21.38 8.68 8.62 8.67 8.62 21.5 0 12.82-8.62 21.32-8.63 8.5-21.38 8.5H190Zm0-165q-12.75 0-21.37-8.68-8.63-8.67-8.63-21.5 0-12.82 8.63-21.32 8.62-8.5 21.37-8.5h410q12.75 0 21.38 8.68 8.62 8.67 8.62 21.5 0 12.82-8.62 21.32-8.63 8.5-21.38 8.5H190Zm330 550v-81q0-5.57 2-10.78 2-5.22 7-10.22l211.61-210.77q9.11-9.12 20.25-13.18Q772-520 783-520q12 0 23 4.5t20 13.5l37 37q9 9 13 20t4 22q0 11-4.5 22.5t-13.58 20.62L652-169q-5 5-10.22 7-5.21 2-10.78 2h-81q-12.75 0-21.37-8.63Q520-177.25 520-190Zm300-233-37-37 37 37ZM580-220h38l121-122-18-19-19-18-122 121v38Zm141-141-19-18 37 37-18-19Z"/>',
    t_event_busy: '<path d="m480-318-78 79q-9 9-21 9t-21-9q-9-9-9-21.5t9-21.5l78-78-79-78q-9-9-9-21t9-21q9-9 21.5-9t21.5 9l78 78 78-79q9-9 21-9t21 9q9 9 9 21.5t-9 21.5l-78 78 79 78q9 9 9 21t-9 21q-9 9-21.5 9t-21.5-9l-78-78ZM180-80q-24 0-42-18t-18-42v-620q0-24 18-42t42-18h65v-28q0-13.6 9-22.8 9-9.2 23.02-9.2t23.5 9.2Q310-861.6 310-848v28h340v-28q0-13.6 9-22.8 9-9.2 23.02-9.2t23.5 9.2Q715-861.6 715-848v28h65q24 0 42 18t18 42v620q0 24-18 42t-42 18H180Zm0-60h600v-430H180v430Zm0-490h600v-130H180v130Zm0 0v-130 130Z"/>',
    t_folder: '<path d="M140-160q-24 0-42-18.5T80-220v-520q0-23 18-41.5t42-18.5h256q12.44 0 23.72 5t19.37 13.09L481-740h339q23 0 41.5 18.5T880-680v460q0 23-18.5 41.5T820-160H140Zm0-60h680v-460H456l-60-60H140v520Zm0 0v-520 520Z"/>',
    t_format_list_bulleted: '<path d="M407-198q-12.75 0-21.37-8.68-8.63-8.67-8.63-21.5 0-12.82 8.63-21.32 8.62-8.5 21.37-8.5h403q12.75 0 21.38 8.68 8.62 8.67 8.62 21.5 0 12.82-8.62 21.32-8.63 8.5-21.38 8.5H407Zm0-252q-12.75 0-21.37-8.68-8.63-8.67-8.63-21.5 0-12.82 8.63-21.32 8.62-8.5 21.37-8.5h403q12.75 0 21.38 8.68 8.62 8.67 8.62 21.5 0 12.82-8.62 21.32-8.63 8.5-21.38 8.5H407Zm0-253q-12.75 0-21.37-8.68-8.63-8.67-8.63-21.5 0-12.82 8.63-21.32 8.62-8.5 21.37-8.5h403q12.75 0 21.38 8.68 8.62 8.67 8.62 21.5 0 12.82-8.62 21.32-8.63 8.5-21.38 8.5H407ZM189-161q-28.05 0-48.02-19Q121-199 121-227.5t19.5-48q19.5-19.5 48-19.5t47.5 19.98q19 19.97 19 48.02 0 27.23-19.39 46.61Q216.23-161 189-161Zm0-252q-28.05 0-48.02-19.5Q121-452 121-480t19.98-47.5Q160.95-547 189-547q27.23 0 46.61 19.5Q255-508 255-480t-19.39 47.5Q216.23-413 189-413Zm-48.5-272.5Q121-705 121-733t19.5-47.5Q160-800 188-800t47.5 19.5Q255-761 255-733t-19.5 47.5Q216-666 188-666t-47.5-19.5Z"/>',
    t_group: '<path d="M38-254q0-35 18-63.5t50-42.5q73-32 131.5-46T358-420q62 0 120 14t131 46q32 14 50.5 42.5T678-254v34q0 25-17.5 42.5T618-160H98q-25 0-42.5-17.5T38-220v-34Zm824 94H724q5-15 9.5-29.5T738-220v-34q0-63-29-101.5T622-420q69 8 130 22t99 34q33 19 52 47t19 63v34q0 25-17.5 42.5T862-160ZM250-523q-42-42-42-108t42-108q42-42 108-42t108 42q42 42 42 108t-42 108q-42 42-108 42t-108-42Zm426 0q-42 42-108 42-11 0-24.5-1.5T519-488q24-25 36.5-61.5T568-631q0-45-12.5-79.5T519-774q11-3 24.5-5t24.5-2q66 0 108 42t42 108q0 66-42 108ZM98-220h520v-34q0-16-9.5-31T585-306q-72-32-121-43t-106-11q-57 0-106.5 11T130-306q-14 6-23 21t-9 31v34Zm324.5-346.5Q448-592 448-631t-25.5-64.5Q397-721 358-721t-64.5 25.5Q268-670 268-631t25.5 64.5Q319-541 358-541t64.5-25.5ZM358-220Zm0-411Z"/>',
    t_history: '<path d="M477-120q-142 0-243.5-95.5T121-451q-1-12 7.5-21t21.5-9q12 0 20.5 8.5T181-451q11 115 95 193t201 78q127 0 215-89t88-216q0-124-89-209.5T477-780q-68 0-127.5 31T246-667h75q13 0 21.5 8.5T351-637q0 13-8.5 21.5T321-607H172q-13 0-21.5-8.5T142-637v-148q0-13 8.5-21.5T172-815q13 0 21.5 8.5T202-785v76q52-61 123.5-96T477-840q75 0 141 28t115.5 76.5Q783-687 811.5-622T840-482q0 75-28.5 141t-78 115Q684-177 618-148.5T477-120Zm34-374 115 113q9 9 9 21.5t-9 21.5q-9 9-21 9t-21-9L460-460q-5-5-7-10.5t-2-11.5v-171q0-13 8.5-21.5T481-683q13 0 21.5 8.5T511-653v159Z"/>',
    t_hourglass_top: '<path d="M308-140h344v-127q0-72-50-121.5T480-438q-72 0-122 49.5T308-267v127ZM190-80q-13 0-21.5-8.5T160-110q0-13 8.5-21.5T190-140h58v-127q0-71 40-129t106-84q-66-27-106-85t-40-129v-126h-58q-13 0-21.5-8.5T160-850q0-13 8.5-21.5T190-880h580q13 0 21.5 8.5T800-850q0 13-8.5 21.5T770-820h-58v126q0 71-40 129t-106 85q66 26 106 84t40 129v127h58q13 0 21.5 8.5T800-110q0 13-8.5 21.5T770-80H190Z"/>',
    t_id_card: '<path d="M730-450q12.75 0 21.38-8.68 8.62-8.67 8.62-21.5 0-12.82-8.62-21.32-8.63-8.5-21.38-8.5H610q-12.75 0-21.37 8.68-8.63 8.67-8.63 21.5 0 12.82 8.63 21.32 8.62 8.5 21.37 8.5h120Zm0-120q12.75 0 21.38-8.68 8.62-8.67 8.62-21.5 0-12.82-8.62-21.32-8.63-8.5-21.38-8.5H610q-12.75 0-21.37 8.68-8.63 8.67-8.63 21.5 0 12.82 8.63 21.32 8.62 8.5 21.37 8.5h120ZM360-434q-38 0-66.64 6.5Q264.73-421 243-407q-20 11-31 28.13-11 17.14-11 36.87 0 9.43 6.68 15.71Q214.35-320 224-320h272q9.65 0 16.32-6.52Q519-333.03 519-343q0-17.69-10.5-34.35Q498-394 478-407q-22-14-51-20.5t-67-6.5Zm51.5-81.42q21.5-21.42 21.5-51.5t-21.42-51.58q-21.42-21.5-51.5-21.5t-51.58 21.42q-21.5 21.42-21.5 51.5t21.42 51.58q21.42 21.5 51.5 21.5t51.58-21.42ZM140-160q-24 0-42-18t-18-42v-520q0-24 18-42t42-18h680q24 0 42 18t18 42v520q0 24-18 42t-42 18H140Zm0-60h680v-520H140v520Zm0 0v-520 520Z"/>',
    t_info: '<path d="M504.5-288.63q8.5-8.62 8.5-21.37v-180q0-12.75-8.68-21.38-8.67-8.62-21.5-8.62-12.82 0-21.32 8.62-8.5 8.63-8.5 21.38v180q0 12.75 8.68 21.37 8.67 8.63 21.5 8.63 12.82 0 21.32-8.63Zm-1-314.57q9.5-9.2 9.5-22.8 0-14.45-9.48-24.22-9.48-9.78-23.5-9.78t-23.52 9.78Q447-640.45 447-626q0 13.6 9.48 22.8 9.48 9.2 23.5 9.2t23.52-9.2ZM480.27-80q-82.74 0-155.5-31.5Q252-143 197.5-197.5t-86-127.34Q80-397.68 80-480.5t31.5-155.66Q143-709 197.5-763t127.34-85.5Q397.68-880 480.5-880t155.66 31.5Q709-817 763-763t85.5 127Q880-563 880-480.27q0 82.74-31.5 155.5Q817-252 763-197.68q-54 54.31-127 86Q563-80 480.27-80Zm.23-60Q622-140 721-239.5t99-241Q820-622 721.19-721T480-820q-141 0-240.5 98.81T140-480q0 141 99.5 240.5t241 99.5Zm-.5-340Z"/>',
    t_inventory_2: '<path d="M180-80q-24.75 0-42.37-17.63Q120-115.25 120-140v-483q-17-6-28.5-21.39T80-680v-140q0-24.75 17.63-42.38Q115.25-880 140-880h680q24.75 0 42.38 17.62Q880-844.75 880-820v140q0 20.22-11.5 35.61T840-623v483q0 24.75-17.62 42.37Q804.75-80 780-80H180Zm0-540v480h600v-480H180Zm-40-60h680v-140H140v140Zm250 260h180q12.75 0 21.38-8.68 8.62-8.67 8.62-21.5 0-12.82-8.62-21.32-8.63-8.5-21.38-8.5H390q-12.75 0-21.37 8.68-8.63 8.67-8.63 21.5 0 12.82 8.63 21.32 8.62 8.5 21.37 8.5Zm90 40Z"/>',
    t_key: '<path d="M232-432q-20-20-20-48t20-48q20-20 48-20t48 20q20 20 20 48t-20 48q-20 20-48 20t-48-20Zm48 192q-100 0-170-70T40-480q0-100 70-170t170-70q72 0 126 34t85 103h344q6 0 11 2t10 7l82 82q5 5 7 10.5t2 11.5q0 6-2.5 11t-7.5 10L812-334q-4 4-9 6t-10 2q-5 0-9.5-1t-9.5-4l-69-50-70 51q-4 3-8.5 4t-9.5 1q-5 0-9.5-1.5T599-331l-57-46h-51q-25 60-78.5 98.5T280-240Zm0-60q58 0 107-38.5t63-98.5h114l54 45q-1 0 0 0h.5-.5l88-63 82 62h-.5.5l85-79 .5.5-.5-.5h.5-.5l-51-51H450q-12-56-60-96.5T280-660q-75 0-127.5 52.5T100-480q0 75 52.5 127.5T280-300Z"/>',
    t_list_alt: '<path d="M321-295q9-9 9-21t-9-21q-9-9-21-9t-21 9q-9 9-9 21t9 21q9 9 21 9t21-9Zm0-164q9-9 9-21t-9-21q-9-9-21-9t-21 9q-9 9-9 21t9 21q9 9 21 9t21-9Zm0-164q9-9 9-21t-9-21q-9-9-21-9t-21 9q-9 9-9 21t9 21q9 9 21 9t21-9Zm141 337h184q12.75 0 21.38-8.68 8.62-8.67 8.62-21.5 0-12.82-8.62-21.32-8.63-8.5-21.38-8.5H462q-12.75 0-21.37 8.68-8.63 8.67-8.63 21.5 0 12.82 8.63 21.32 8.62 8.5 21.37 8.5Zm0-164h184q12.75 0 21.38-8.68 8.62-8.67 8.62-21.5 0-12.82-8.62-21.32-8.63-8.5-21.38-8.5H462q-12.75 0-21.37 8.68-8.63 8.67-8.63 21.5 0 12.82 8.63 21.32 8.62 8.5 21.37 8.5Zm0-164h184q12.75 0 21.38-8.68 8.62-8.67 8.62-21.5 0-12.82-8.62-21.32-8.63-8.5-21.38-8.5H462q-12.75 0-21.37 8.68-8.63 8.67-8.63 21.5 0 12.82 8.63 21.32 8.62 8.5 21.37 8.5ZM180-120q-24 0-42-18t-18-42v-600q0-24 18-42t42-18h600q24 0 42 18t18 42v600q0 24-18 42t-42 18H180Zm0-60h600v-600H180v600Zm0-600v600-600Z"/>',
    t_local_shipping: '<path d="M140.5-195.42Q106-229.83 106-279H70q-12.75 0-21.37-8.63Q40-296.25 40-309v-431q0-24 18-42t42-18h519q24.75 0 42.38 17.62Q679-764.75 679-740v107h75q14.25 0 27 6.37 12.75 6.38 21 17.63l112 149q3 3.75 4.5 8.25T920-442v133q0 12.75-8.62 21.37Q902.75-279 890-279h-41q0 49-34.38 83.5t-83.5 34.5q-49.12 0-83.62-34.42Q613-229.83 613-279H342q0 49-34.38 83.5t-83.5 34.5q-49.12 0-83.62-34.42ZM265-238q17-17 17-41t-17-41q-17-17-41-17t-41 17q-17 17-17 41t17 41q17 17 41 17t41-17ZM100-339h22q17-27 43.04-43t58-16q31.96 0 58.46 16.5T325-339h294v-401H100v401Zm672 101q17-17 17-41t-17-41q-17-17-41-17t-41 17q-17 17-17 41t17 41q17 17 41 17t41-17Zm-93-187h186L754-573h-75v148ZM360-540Z"/>',
    t_location_on: '<path d="M480-159q133-121 196.5-219.5T740-552q0-118-75.5-193T480-820q-109 0-184.5 75T220-552q0 75 65 173.5T480-159Zm-21.5 55.5Q448-107 440-115q-42-38-91-87.5T258-309q-42-57-70-119t-28-124q0-150 96.5-239T480-880q127 0 223.5 89T800-552q0 62-28 124t-70 119q-42 57-91 106.5T520-115q-8 8-18.5 11.5T480-100q-11 0-21.5-3.5ZM480-560Zm49.5 49.5Q550-531 550-560t-20.5-49.5Q509-630 480-630t-49.5 20.5Q410-589 410-560t20.5 49.5Q451-490 480-490t49.5-20.5Z"/>',
    t_lock: '<path d="M220-80q-24.75 0-42.37-17.63Q160-115.25 160-140v-434q0-24.75 17.63-42.38Q195.25-634 220-634h70v-96q0-78.85 55.61-134.42Q401.21-920 480.11-920q78.89 0 134.39 55.58Q670-808.85 670-730v96h70q24.75 0 42.38 17.62Q800-598.75 800-574v434q0 24.75-17.62 42.37Q764.75-80 740-80H220Zm0-60h520v-434H220v434Zm314.5-162.03Q557-324.06 557-355q0-30-22.67-54.5t-54.5-24.5q-31.83 0-54.33 24.5t-22.5 55q0 30.5 22.67 52.5t54.5 22q31.83 0 54.33-22.03ZM350-634h260v-96q0-54.17-37.88-92.08-37.88-37.92-92-37.92T388-822.08q-38 37.91-38 92.08v96ZM220-140v-434 434Z"/>',
    t_lock_open: '<path d="M220-80q-24.75 0-42.37-17.63Q160-115.25 160-140v-434q0-24.75 17.63-42.38Q195.25-634 220-634h390v-96q0-54.17-37.92-92.08Q534.17-860 480-860q-47.6 0-83.3 30-35.7 30-44.7 75-2 11-11 18t-20.72 7Q307-730 299-740q-8-10-6-23 11-67 63.5-112T480-920q78.85 0 134.42 55.58Q670-808.85 670-730v96h70q24.75 0 42.38 17.62Q800-598.75 800-574v434q0 24.75-17.62 42.37Q764.75-80 740-80H220Zm0-60h520v-434H220v434Zm314.5-162.03Q557-324.06 557-355q0-30-22.67-54.5t-54.5-24.5q-31.83 0-54.33 24.5t-22.5 55q0 30.5 22.67 52.5t54.5 22q31.83 0 54.33-22.03ZM220-140v-434 434Z"/>',
    t_mark_email_unread: '<path d="M140-160q-24 0-42-18t-18-42v-520q0-24 18-42t42-18h399q12.75 0 21.38 9 8.62 9 7.62 22-1 12-9.34 20.5-8.33 8.5-20.66 8.5H140v520h680v-325q0-12.75 8.68-21.38 8.67-8.62 21.5-8.62 12.82 0 21.32 8.62 8.5 8.63 8.5 21.38v325q0 24-18 42t-42 18H140Zm0-580v520-520Zm340 218 137-89q10-7 19.38-3.85Q645.75-611.7 651-604q5 8 4.5 17.5T644-570l-148 97q-7.5 5-15.75 5T464-473L140-681v-59l340 218Zm202-160.12q-32-32.12-32-78T682.12-838q32.12-32 78-32T838-837.88q32 32.12 32 78T837.88-682q-32.12 32-78 32T682-682.12Z"/>',
    t_money_off: '<path d="M444-752v-58q0-13 8.5-21.5T474-840q13 0 21.5 8.5T504-810v57q35 4 64 22.5t49 47.5q8 11 5.5 23.5T609-639q-11 8-23.5 5.5T565-647q-15-23-39-35.5T475-695q-20 0-40 5.5T398-672q-10 8-21.5 5.5T357-679q-8-10-6-21.5t12-19.5q18-13 38.5-21t42.5-11ZM785-78 614-248q-22 21-50.5 31T504-205v55q0 13-8.5 21.5T474-120q-13 0-21.5-8.5T444-150v-56q-49-7-84-36t-54-72q-5-12 .5-23.5T324-354q12-5 24 .5t17 17.5q17 37 45.5 55t69.5 18q26 0 50.5-6.5T570-292L78-784q-9-9-9-21.5t9-21.5q9-9 21.5-9t21.5 9l707 707q9 9 9 21t-9 21q-9 9-21.5 9T785-78Z"/>',
    t_note_alt: '<path d="M180-120q-24.75 0-42.37-17.63Q120-155.25 120-180v-600q0-24.75 17.63-42.38Q155.25-840 180-840h205q5-35 32-57.5t63-22.5q36 0 63 22.5t32 57.5h205q24.75 0 42.38 17.62Q840-804.75 840-780v600q0 24.75-17.62 42.37Q804.75-120 780-120H180Zm0-60h600v-600H180v600Zm324.5-627.5Q515-818 515-832t-10.5-24.5Q494-867 480-867t-24.5 10.5Q445-846 445-832t10.5 24.5Q466-797 480-797t24.5-10.5ZM180-180v-600 600Zm121-109h33.13q5.52 0 10.69-2 5.18-2 10.18-7l246-246-59-61-247 247q-5 5-7 10.16-2 5.15-2 10.65v33.69q0 5.5 4.5 10T301-289Zm318-273 39-39q7-7 7.5-15.5T658-633l-29-28q-8-8-16-7.5t-15 7.5l-38 38 59 61Z"/>',
    t_notifications_active: '<path d="M190-200q-13 0-21.5-8.5T160-230q0-13 8.5-21.5T190-260h50v-304q0-84 49.5-150.5T420-798v-22q0-25 17.5-42.5T480-880q25 0 42.5 17.5T540-820v22q81 17 130.5 83.5T720-564v304h50q13 0 21.5 8.5T800-230q0 13-8.5 21.5T770-200H190Zm290-302Zm0 422q-33 0-56.5-23.5T400-160h160q0 33-23.5 56.5T480-80ZM300-260h360v-304q0-75-52.5-127.5T480-744q-75 0-127.5 52.5T300-564v304ZM150-566q-13 0-21.5-9t-7.5-22q6-71 38-132t83-106q10-9 22.5-8.5T285-832q8 11 5.5 23.5T278-787q-40 36-65 84t-31 105q-2 14-10.5 23t-21.5 9Zm660 0q-13 0-21.5-9T778-598q-6-57-31-105t-65-84q-10-9-12.5-21.5T675-832q8-11 20.5-11.5T718-835q51 45 83 106t38 132q1 13-7.5 22t-21.5 9Z"/>',
    t_outbox: '<path d="m453-611-58 58q-9 9-21 9t-21.39-9q-8.61-9-8.61-21.5t9-21.5l109-110q5-5 10.13-7 5.14-2 11-2 5.87 0 10.87 2 5 2 10 7l110 110q9 9 9 21t-8.61 21q-9.39 9-21.89 9t-21.5-9l-58-57v159q0 12.75-8.68 21.37-8.67 8.63-21.5 8.63-12.82 0-21.32-8.63-8.5-8.62-8.5-21.37v-159ZM180-120q-24 0-42-18t-18-42v-600q0-24 18-42t42-18h600q24 0 42 18t18 42v600q0 24-18 42t-42 18H180Zm0-60h600v-136H634q-26 40-67.5 61.5T480-233q-45 0-86.5-21.5T326-316H180v136Zm300.02-113q34.98 0 64.48-17.5Q574-328 591-359q7-10 18.5-13.5T633-376h147v-404H180v404h147q12 0 23.5 3.5T369-359q17 31 46.52 48.5 29.51 17.5 64.5 17.5ZM180-180h600-600Z"/>',
    t_payments: '<path d="M540-420q-50 0-85-35t-35-85q0-50 35-85t85-35q50 0 85 35t35 85q0 50-35 85t-85 35ZM220-280q-24.75 0-42.37-17.63Q160-315.25 160-340v-400q0-24.75 17.63-42.38Q195.25-800 220-800h640q24.75 0 42.38 17.62Q920-764.75 920-740v400q0 24.75-17.62 42.37Q884.75-280 860-280H220Zm100-60h440q0-42 29-71t71-29v-200q-42 0-71-29t-29-71H320q0 42-29 71t-71 29v200q42 0 71 29t29 71Zm450 180H100q-24.75 0-42.37-17.63Q40-195.25 40-220v-430q0-12.75 8.68-21.38 8.67-8.62 21.5-8.62 12.82 0 21.32 8.62 8.5 8.63 8.5 21.38v430h670q12.75 0 21.38 8.68 8.62 8.67 8.62 21.5 0 12.82-8.62 21.32-8.63 8.5-21.38 8.5ZM220-340v-400 400Z"/>',
    t_person: '<path d="M372-523q-42-42-42-108t42-108q42-42 108-42t108 42q42 42 42 108t-42 108q-42 42-108 42t-108-42ZM160-220v-34q0-38 19-65t49-41q67-30 128.5-45T480-420q62 0 123 15.5T731-360q31 14 50 41t19 65v34q0 25-17.5 42.5T740-160H220q-25 0-42.5-17.5T160-220Zm60 0h520v-34q0-16-9.5-30.5T707-306q-64-31-117-42.5T480-360q-57 0-111 11.5T252-306q-14 7-23 21.5t-9 30.5v34Zm324.5-346.5Q570-592 570-631t-25.5-64.5Q519-721 480-721t-64.5 25.5Q390-670 390-631t25.5 64.5Q441-541 480-541t64.5-25.5ZM480-631Zm0 411Z"/>',
    t_pie_chart: '<path d="M510-510h309q-11-122-98.5-211.5T510-819v309Zm-60 369v-678q-131 11-220.5 109T140-480q0 132 89.5 230T450-141Zm60 0q123-8 210.5-97.5T819-450H510v309Zm-30-339Zm0 400q-83 0-156-31.5T197-197q-54-54-85.5-127T80-480q0-83 31.5-156T197-763q54-54 127-85.5T480-880q83 0 156 31.5T763-763q54 54 85.5 127T880-480q0 83-31.5 156T763-197q-54 54-127 85.5T480-80Z"/>',
    t_receipt: '<path d="M120-99v-762q0-5 4.5-7t8.5 2l36 36q5 5 11 5t11-5l38-38q5-5 11-5t11 5l38 38q5 5 11 5t11-5l38-38q5-5 11-5t11 5l38 38q5 5 11 5t11-5l38-38q5-5 11-5t11 5l38 38q5 5 11 5t11-5l38-38q5-5 11-5t11 5l38 38q5 5 11 5t11-5l38-38q5-5 11-5t11 5l38 38q5 5 11 5t11-5l36-36q4-4 8.5-2t4.5 7v762q0 5-4.5 7t-8.5-2l-36-36q-5-5-11-5t-11 5l-38 38q-5 5-11 5t-11-5l-38-38q-5-5-11-5t-11 5l-38 38q-5 5-11 5t-11-5l-38-38q-5-5-11-5t-11 5l-38 38q-5 5-11 5t-11-5l-38-38q-5-5-11-5t-11 5l-38 38q-5 5-11 5t-11-5l-38-38q-5-5-11-5t-11 5l-38 38q-5 5-11 5t-11-5l-38-38q-5-5-11-5t-11 5l-36 36q-4 4-8.5 2t-4.5-7Zm147-197h430q13 0 21.5-8.5T727-326q0-13-8.5-21.5T697-356H267q-13 0-21.5 8.5T237-326q0 13 8.5 21.5T267-296Zm0-154h430q13 0 21.5-8.5T727-480q0-13-8.5-21.5T697-510H267q-13 0-21.5 8.5T237-480q0 13 8.5 21.5T267-450Zm0-155h430q13 0 21.5-8.5T727-635q0-13-8.5-21.5T697-665H267q-13 0-21.5 8.5T237-635q0 13 8.5 21.5T267-605Zm-87 423h600v-596H180v596Zm0-596v596-596Z"/>',
    t_receipt_long: '<path d="M222-80q-43.75 0-74.37-30.63Q117-141.25 117-185v-95q0-12.75 8.63-21.38Q134.25-310 147-310h97v-552q0-5.25 4.5-7.13Q253-871 257-867l36 36q4.64 5 10.82 5 6.18 0 11.18-5l38-38q4.64-5 10.82-5 6.18 0 11.18 5l37 38q4.64 5 10.82 5 6.18 0 11.18-5l38-38q4.64-5 10.82-5 6.18 0 11.18 5l38 38q4.64 5 10.82 5 6.18 0 11.18-5l38-38q4.64-5 10.82-5 6.18 0 11.18 5l38 38q4.64 5 10.82 5 6.18 0 11.18-5l38-38q4.64-5 10.82-5 6.18 0 11.18 5l38 38q4.64 5 10.82 5 6.18 0 11.18-5l36-36q4-4 8.5-2.13 4.5 1.88 4.5 7.13v677q0 43.75-30.62 74.37Q781.75-80 738-80H222Zm516-60q20 0 32.5-12.5T783-185v-595H304v470h359q12.75 0 21.38 8.62Q693-292.75 693-280v94.85q0 20.15 12.5 32.65T738-140ZM387-682h180q12.75 0 21.38 8.68 8.62 8.67 8.62 21.5 0 12.82-8.62 21.32-8.63 8.5-21.38 8.5H387q-12.75 0-21.37-8.68-8.63-8.67-8.63-21.5 0-12.82 8.63-21.32 8.62-8.5 21.37-8.5Zm0 134h180q12.75 0 21.38 8.68 8.62 8.67 8.62 21.5 0 12.82-8.62 21.32-8.63 8.5-21.38 8.5H387q-12.75 0-21.37-8.68-8.63-8.67-8.63-21.5 0-12.82 8.63-21.32 8.62-8.5 21.37-8.5Zm303-74q-12 0-21-9t-9-21q0-12 9-21t21-9q12 0 21 9t9 21q0 12-9 21t-21 9Zm0 129q-12 0-21-9t-9-21q0-12 9-21t21-9q12 0 21 9t9 21q0 12-9 21t-21 9ZM221-140h412v-110H177v65q0 20 12.65 32.5T221-140Zm-44 0v-110 110Z"/>',
    t_reply: '<path d="m236-494 142 142q9 9 8.5 21t-9.5 21q-9 9-21.5 9t-21.5-9L141-503q-9-9-9-21t9-21l194-194q9-9 21.5-9t21.5 9q9 9 9 21.5t-9 21.5L236-554h406q85 0 141.5 56.5T840-356v126q0 13-8.5 21.5T810-200q-13 0-21.5-8.5T780-230v-126q0-60-39-99t-99-39H236Z"/>',
    t_request_page: '<path d="M450-280v25q0 6 4.5 10.5T465-240h30q6 0 10.5-4.5T510-255v-25h60q12.75 0 21.38-8.63Q600-297.25 600-310v-130q0-12.75-8.62-21.38Q582.75-470 570-470H420v-70h150q12.75 0 21.38-8.68 8.62-8.67 8.62-21.5 0-12.82-8.62-21.32-8.63-8.5-21.38-8.5h-60v-25q0-6-4.5-10.5T495-640h-30q-6 0-10.5 4.5T450-625v25h-60q-12.75 0-21.37 8.62Q360-582.75 360-570v130q0 12.75 8.63 21.37Q377.25-410 390-410h150v70H390q-12.75 0-21.37 8.68-8.63 8.67-8.63 21.5 0 12.82 8.63 21.32 8.62 8.5 21.37 8.5h60ZM220-80q-24 0-42-18t-18-42v-680q0-24 18-42t42-18h316q12.44 0 23.72 5T579-862l203 203q8 8 13 19.28 5 11.28 5 23.72v476q0 24-18 42t-42 18H220Zm0-60h520v-474L534-820H220v680Zm0 0v-680 680Z"/>',
    t_sell: '<path d="M863-404 557-97q-9 8.5-20.25 12.75T514.25-80Q503-80 492-84.5T472-97L98-472q-8-8-13-18.96-5-10.95-5-23.04v-306q0-24.75 17.63-42.38Q115.25-880 140-880h307q12.07 0 23.39 4.87Q481.7-870.25 490-862l373 373q9.39 9 13.7 20.25 4.3 11.25 4.3 22.5t-4.5 22.75Q872-412 863-404ZM516-138l306-307-375-375H140v304l376 378ZM245-664q21 0 36.5-15.5T297-716q0-21-15.5-36.5T245-768q-21 0-36.5 15.5T193-716q0 21 15.5 36.5T245-664Zm236 185Z"/>',
    t_shopping_bag: '<path d="M220-80q-24 0-42-18t-18-42v-520q0-24 18-42t42-18h110v-10q0-63 43.5-106.5T480-880q63 0 106.5 43.5T630-730v10h110q24 0 42 18t18 42v520q0 24-18 42t-42 18H220Zm0-60h520v-520H630v90q0 12.75-8.68 21.37-8.67 8.63-21.5 8.63-12.82 0-21.32-8.63-8.5-8.62-8.5-21.37v-90H390v90q0 12.75-8.68 21.37-8.67 8.63-21.5 8.63-12.82 0-21.32-8.63-8.5-8.62-8.5-21.37v-90H220v520Zm170-580h180v-10q0-38-26-64t-64-26q-38 0-64 26t-26 64v10ZM220-140v-520 520Z"/>',
    t_shopping_cart: '<path d="M236-102.21q-21-21.21-21-51T236.21-204q21.21-21 51-21T338-203.79q21 21.21 21 51T337.79-102q-21.21 21-51 21T236-102.21Zm400 0q-21-21.21-21-51T636.21-204q21.21-21 51-21T738-203.79q21 21.21 21 51T737.79-102q-21.21 21-51 21T636-102.21ZM235-741l110 228h288l125-228H235Zm-30-60h589.07q22.97 0 34.95 21 11.98 21-.02 42L694-495q-11 19-28.56 30.5T627-453H324l-56 104h461q12.75 0 21.38 8.68 8.62 8.67 8.62 21.5 0 12.82-8.62 21.32-8.63 8.5-21.38 8.5H277q-42 0-60.5-28t.5-63l64-118-152-322H81q-12.75 0-21.37-8.68-8.63-8.67-8.63-21.5 0-12.82 8.63-21.32Q68.25-880 81-880h68q9 0 16.2 4.43 7.2 4.44 10.8 12.57l29 62Zm140 288h288-288Z"/>',
    t_summarize: '<path d="M330-630q9-9 9-21t-9-21q-9-9-21-9t-21 9q-9 9-9 21t9 21q9 9 21 9t21-9Zm0 171q9-9 9-21t-9-21q-9-9-21-9t-21 9q-9 9-9 21t9 21q9 9 21 9t21-9Zm0 171q9-9 9-21t-9-21q-9-9-21-9t-21 9q-9 9-9 21t9 21q9 9 21 9t21-9ZM180-120q-24 0-42-18t-18-42v-600q0-24 18-42t42-18h437q12.44 0 23.72 5T660-822l162 162q8 8 13 19.28 5 11.28 5 23.72v437q0 24-18 42t-42 18H180Zm0-60h600v-429H639q-12.75 0-21.37-8.63Q609-626.25 609-639v-141H180v600Zm0-600v171.43V-780v600-600Z"/>',
    t_task_alt: '<path d="M480-80q-85 0-158-30.5T195-195q-54-54-84.5-127T80-480q0-84 30.5-157T195-764q54-54 127-85t158-31q60 0 117 17.5T704-811q11 7 13.5 19t-5.5 22q-8 10-20 11t-23-6q-42-27-90-41t-99-14q-145 0-242.5 97.5T140-480q0 145 97.5 242.5T480-140q145 0 242.5-97.5T820-480q0-19-1.5-37t-5.5-35q-2-13 4-24t18-13q13-3 24 4.5t13 20.5q4 20 6 41t2 43q0 85-31 158t-85 127q-54 54-127 84.5T480-80Zm-59-309 392-392q9-9 22-9t23 9q10 10 10 23t-10 23L442-319q-9 9-21 9t-21-9L278-442q-9-9-8.5-22.5T279-487q9-9 22.5-9t22.5 9l97 98Z"/>',
    t_thumb_down: '<path d="M105-328q-24 0-42-18t-18-42v-81.84q0-7.16-1.5-14.66T45-499l126-290q8.88-21.25 29.59-36.13Q221.31-840 244-840h444v512L463-90q-13.6 14-32.19 16.5Q412.23-71 395-81q-17-10-25.5-27.5t-4.2-36.5L404-328H105Zm523-25v-427H231L105-481v93h373l-53 249 203-214Zm193-487q24.75 0 42.38 17.62Q881-804.75 881-780v392q0 24.75-17.62 42.37Q845.75-328 821-328H688v-60h133v-392H688v-60h133Zm-193 60v427-427Z"/>',
    t_trophy: '<path d="M450-180v-148q-54-11-96-46.5T296-463q-74-8-125-60t-51-125v-44q0-24.75 17.63-42.38Q155.25-752 180-752h104v-28q0-24.75 17.63-42.38Q319.25-840 344-840h272q24.75 0 42.38 17.62Q676-804.75 676-780v28h104q24.75 0 42.38 17.62Q840-716.75 840-692v44q0 73-51 125t-125 60q-16 53-58 88.5T510-328v148h122q12.75 0 21.38 8.68 8.62 8.67 8.62 21.5 0 12.82-8.62 21.32-8.63 8.5-21.38 8.5H328q-12.75 0-21.37-8.68-8.63-8.67-8.63-21.5 0-12.82 8.63-21.32 8.62-8.5 21.37-8.5h122ZM284-526v-166H180v44q0 45 29.5 78.5T284-526Zm292.5 101.04Q616-464.92 616-522v-258H344v258q0 57.08 39.74 97.04Q423.47-385 480.24-385q56.76 0 96.26-39.96ZM676-526q45-10 74.5-43.5T780-648v-44H676v166Zm-196-57Z"/>',
    gear: '<path d="M421-80q-14 0-25-9t-13-23l-15-94q-19-7-40-19t-37-25l-86 40q-14 6-28 1.5T155-226L97-330q-8-13-4.5-27t15.5-23l80-59q-2-9-2.5-20.5T185-480q0-9 .5-20.5T188-521l-80-59q-12-9-15.5-23t4.5-27l58-104q8-13 22-17.5t28 1.5l86 40q16-13 37-25t40-18l15-95q2-14 13-23t25-9h118q14 0 25 9t13 23l15 94q19 7 40.5 18.5T669-710l86-40q14-6 27.5-1.5T804-734l59 104q8 13 4.5 27.5T852-580l-80 57q2 10 2.5 21.5t.5 21.5q0 10-.5 21t-2.5 21l80 58q12 8 15.5 22.5T863-330l-58 104q-8 13-22 17.5t-28-1.5l-86-40q-16 13-36.5 25.5T592-206l-15 94q-2 14-13 23t-25 9H421Zm15-60h88l14-112q33-8 62.5-25t53.5-41l106 46 40-72-94-69q4-17 6.5-33.5T715-480q0-17-2-33.5t-7-33.5l94-69-40-72-106 46q-23-26-52-43.5T538-708l-14-112h-88l-14 112q-34 7-63.5 24T306-642l-106-46-40 72 94 69q-4 17-6.5 33.5T245-480q0 17 2.5 33.5T254-413l-94 69 40 72 106-46q24 24 53.5 41t62.5 25l14 112Zm44-210q54 0 92-38t38-92q0-54-38-92t-92-38q-54 0-92 38t-38 92q0 54 38 92t92 38Zm0-130Z"/>',
    menu: '<path d="M150-240q-12.75 0-21.37-8.68-8.63-8.67-8.63-21.5 0-12.82 8.63-21.32 8.62-8.5 21.37-8.5h660q12.75 0 21.38 8.68 8.62 8.67 8.62 21.5 0 12.82-8.62 21.32-8.63 8.5-21.38 8.5H150Zm0-210q-12.75 0-21.37-8.68-8.63-8.67-8.63-21.5 0-12.82 8.63-21.32 8.62-8.5 21.37-8.5h660q12.75 0 21.38 8.68 8.62 8.67 8.62 21.5 0 12.82-8.62 21.32-8.63 8.5-21.38 8.5H150Zm0-210q-12.75 0-21.37-8.68-8.63-8.67-8.63-21.5 0-12.82 8.63-21.32 8.62-8.5 21.37-8.5h660q12.75 0 21.38 8.68 8.62 8.67 8.62 21.5 0 12.82-8.62 21.32-8.63 8.5-21.38 8.5H150Z"/>',
    factory: '<path d="M140-80q-24.75 0-42.37-17.63Q80-115.25 80-140v-381q0-18.38 10-33.69Q100-570 117-577l201-85q15-6 28.5 2.25T360-635v35l159-64q15-6 28 3.07 13 9.06 13 24.93v76h320v420q0 24.75-17.62 42.37Q844.75-80 820-80H140Zm0-60h680v-359.8H500V-592l-200 80v-79l-160 71v380Zm310-100h60v-160h-60v160Zm-160 0h60v-160h-60v160Zm320 0h60v-160h-60v160Zm270-320H700l37-294q2-11 10.03-18.5 8.02-7.5 18.97-7.5h48q10.95 0 18.97 7.5Q841-865 843-854l37 294Z"/>',
    warehouse: '<path d="M480-776 140-640v460h120v-260q0-24.75 17.63-42.38Q295.25-500 320-500h320q24.75 0 42.38 17.62Q700-464.75 700-440v260h120v-460L480-776ZM80-180v-459q0-18.85 10.5-33.92Q101-688 118-695l340-136q11-5 22-5t22 5l340 136q17 7 27.5 22.08Q880-657.85 880-639v459q0 24.75-17.62 42.37Q844.75-120 820-120H640v-320H320v320H140q-24.75 0-42.37-17.63Q80-155.25 80-180Zm290 60v-60h60v60h-60Zm80-120v-60h60v60h-60Zm80 120v-60h60v60h-60ZM320-500h320-320Z"/>',
    search: '<path d="M378-329q-108.16 0-183.08-75Q120-479 120-585t75-181q75-75 181.5-75t181 75Q632-691 632-584.85 632-542 618-502q-14 40-42 75l242 240q9 8.56 9 21.78T818-143q-9 9-22.22 9-13.22 0-21.78-9L533-384q-30 26-69.96 40.5Q423.08-329 378-329Zm-1-60q81.25 0 138.13-57.5Q572-504 572-585t-56.87-138.5Q458.25-781 377-781q-82.08 0-139.54 57.5Q180-666 180-585t57.46 138.5Q294.92-389 377-389Z"/>',
    fingerprint: '<path d="M481-779q108 0 203.5 46T843-601q3 5 2.5 8t-3.5 6q-3 3-7.5 3t-8.5-5q-59-82-150.5-126T481-759q-103 0-193 44.5T138-589q-4 5-7.5 6t-7.5-1q-4-2-4-6.5t2-8.5q62-86 157-133t203-47Zm0 96q136 0 233.5 90T812-371q0 46-34 78t-82 32q-49 0-84-32t-35-78q0-39-28.5-65T481-462q-39 0-68 26t-29 65q0 104 63 173.5T604-100q6 2 7.5 5t.5 7q-1 5-4 7t-8 0q-103-26-169.5-103T364-371q0-47 34.5-79t82.5-32q48 0 82.5 32t34.5 79q0 38 29.5 64t68.5 26q38 0 66.5-26t28.5-64q0-123-91.5-206T481-660q-127 0-218.5 83T171-371q0 24 5.5 62.5T200-221q2 5 0 7.5t-5 4.5q-4 2-8.5 1t-6.5-6q-13-38-20.5-77.5T152-371q0-129 98-220.5T481-683Zm0-197q65 0 127.5 16T728-819q5 2 5.5 6t-1.5 7q-2 3-5.5 5t-8.5 0q-55-27-115-42.5T481-859q-62 0-121 14.5T247-801q-5 2-7.5.5T235-805q-2-2-2-6t3-6q57-31 119.5-47T481-880Zm0 298q92 0 158.5 61T706-371q0 5-2.5 7.5T696-361q-5 0-8-2.5t-3-7.5q0-81-60.5-136T481-562q-83 0-142.5 55T279-371q0 85 29.5 145T396-106q4 4 3.5 7.5T396-92q-2 2-6.5 3.5T381-92q-58-60-90.5-126T258-371q0-89 65.5-150T481-582Zm-1 200q5 0 7.5 3t2.5 8q0 81 59.5 133.5T687-185q8 0 19-1t24-3q5-1 8 1.5t4 5.5q1 4-.5 7t-6.5 4q-18 5-31.5 5.5t-16.5.5q-88 0-152.5-58.5T470-371q0-5 2.5-8t7.5-3Z"/>',
    nfc: '<path d="M690-240q12.75 0 21.38-8.63Q720-257.25 720-270v-420q0-12.75-8.62-21.38Q702.75-720 690-720H510q-26 0-43 17t-17 43v128q-15 8.56-22.5 21.78T420-480q0 26 17 43t43 17q26 0 43-17t17-43q0-17.35-8-30.18Q524-523 510-532v-128h150v360H300v-360h83q12.75 0 21.38-8.68 8.62-8.67 8.62-21.5 0-12.82-8.62-21.32-8.63-8.5-21.38-8.5H270q-12.75 0-21.37 8.62Q240-702.75 240-690v420q0 12.75 8.63 21.37Q257.25-240 270-240h420ZM180-120q-24 0-42-18t-18-42v-600q0-24 18-42t42-18h600q24 0 42 18t18 42v600q0 24-18 42t-42 18H180Zm0-60h600v-600H180v600Zm0-600v600-600Z"/>',
    scan: '<path d="M109.82-707Q97-707 88.5-715.63 80-724.25 80-737v-113q0-12.75 8.63-21.38Q97.25-880 110-880h113q12.75 0 21.38 8.68 8.62 8.67 8.62 21.5 0 12.82-8.62 21.32-8.63 8.5-21.38 8.5h-83v83q0 12.75-8.68 21.37-8.67 8.63-21.5 8.63ZM110-80q-12.75 0-21.37-8.63Q80-97.25 80-110v-113q0-12.75 8.68-21.38 8.67-8.62 21.5-8.62 12.82 0 21.32 8.62 8.5 8.63 8.5 21.38v83h83q12.75 0 21.38 8.68 8.62 8.67 8.62 21.5 0 12.82-8.62 21.32Q235.75-80 223-80H110Zm627 0q-12.75 0-21.37-8.68-8.63-8.67-8.63-21.5 0-12.82 8.63-21.32 8.62-8.5 21.37-8.5h83v-83q0-12.75 8.68-21.38 8.67-8.62 21.5-8.62 12.82 0 21.32 8.62 8.5 8.63 8.5 21.38v113q0 12.75-8.62 21.37Q862.75-80 850-80H737Zm91.5-635.63Q820-724.25 820-737v-83h-83q-12.75 0-21.37-8.68-8.63-8.67-8.63-21.5 0-12.82 8.63-21.32 8.62-8.5 21.37-8.5h113q12.75 0 21.38 8.62Q880-862.75 880-850v113q0 12.75-8.68 21.37-8.67 8.63-21.5 8.63-12.82 0-21.32-8.63ZM708-188v-63h63v63h-63Zm0-126v-63h63v63h-63Zm-63 63v-63h63v63h-63Zm-63 63v-63h63v63h-63Zm-63-63v-63h63v63h-63Zm126-126v-63h63v63h-63Zm-63 63v-63h63v63h-63Zm-63-63v-63h63v63h-63Zm30-143q-12.75 0-21.37-8.63Q519-537.25 519-550v-192q0-12.75 8.63-21.38Q536.25-772 549-772h192q12.75 0 21.38 8.62Q771-754.75 771-742v192q0 12.75-8.62 21.37Q753.75-520 741-520H549ZM218-188q-12.75 0-21.37-8.63Q188-205.25 188-218v-192q0-12.75 8.63-21.38Q205.25-440 218-440h192q12.75 0 21.38 8.62Q440-422.75 440-410v192q0 12.75-8.62 21.37Q422.75-188 410-188H218Zm0-332q-12.75 0-21.37-8.63Q188-537.25 188-550v-192q0-12.75 8.63-21.38Q205.25-772 218-772h192q12.75 0 21.38 8.62Q440-754.75 440-742v192q0 12.75-8.62 21.37Q422.75-520 410-520H218Zm20 282h152v-152H238v152Zm0-332h152v-152H238v152Zm331 0h152v-152H569v152Z"/>',
    qr: '<path d="M120-540v-270q0-12.75 8.63-21.38Q137.25-840 150-840h270q12.75 0 21.38 8.62Q450-822.75 450-810v270q0 12.75-8.62 21.37Q432.75-510 420-510H150q-12.75 0-21.37-8.63Q120-527.25 120-540Zm60-30h210v-210H180v210Zm-60 420v-270q0-12.75 8.63-21.38Q137.25-450 150-450h270q12.75 0 21.38 8.62Q450-432.75 450-420v270q0 12.75-8.62 21.37Q432.75-120 420-120H150q-12.75 0-21.37-8.63Q120-137.25 120-150Zm60-30h210v-210H180v210Zm330-360v-270q0-12.75 8.63-21.38Q527.25-840 540-840h270q12.75 0 21.38 8.62Q840-822.75 840-810v270q0 12.75-8.62 21.37Q822.75-510 810-510H540q-12.75 0-21.37-8.63Q510-527.25 510-540Zm60-30h210v-210H570v210Zm188 450v-82h82v82h-82ZM510-367v-83h82v83h-82Zm82 82v-82h83v82h-83Zm-82 83v-83h82v83h-82Zm82 82v-82h83v82h-83Zm83-82v-83h83v83h-83Zm0-165v-83h83v83h-83Zm83 82v-82h82v82h-82Z"/>',
    bell: '<path d="M190-200q-12.75 0-21.37-8.68-8.63-8.67-8.63-21.5 0-12.82 8.63-21.32 8.62-8.5 21.37-8.5h50v-304q0-84 49.5-150.5T420-798v-22q0-25 17.5-42.5T480-880q25 0 42.5 17.5T540-820v22q81 17 130.5 83.5T720-564v304h50q12.75 0 21.38 8.68 8.62 8.67 8.62 21.5 0 12.82-8.62 21.32-8.63 8.5-21.38 8.5H190Zm290-302Zm0 422q-33 0-56.5-23.5T400-160h160q0 33-23.5 56.5T480-80ZM300-260h360v-304q0-75-52.5-127.5T480-744q-75 0-127.5 52.5T300-564v304Z"/>',
    chat: '<path d="M240-240 131-131q-14 14-32.5 6.34Q80-132.31 80-152v-668q0-24 18-42t42-18h680q24 0 42 18t18 42v520q0 24-18 42t-42 18H240Zm-26-60h606v-520H140v600l74-80Zm-74 0v-520 520Zm130-99h253q12.75 0 21.38-8.68 8.62-8.67 8.62-21.5 0-12.82-8.62-21.32-8.63-8.5-21.38-8.5H270q-12.75 0-21.37 8.68-8.63 8.67-8.63 21.5 0 12.82 8.63 21.32 8.62 8.5 21.37 8.5Zm0-130h420q12.75 0 21.38-8.68 8.62-8.67 8.62-21.5 0-12.82-8.62-21.32-8.63-8.5-21.38-8.5H270q-12.75 0-21.37 8.68-8.63 8.67-8.63 21.5 0 12.82 8.63 21.32 8.62 8.5 21.37 8.5Zm0-130h420q12.75 0 21.38-8.68 8.62-8.67 8.62-21.5 0-12.82-8.62-21.32-8.63-8.5-21.38-8.5H270q-12.75 0-21.37 8.68-8.63 8.67-8.63 21.5 0 12.82 8.63 21.32 8.62 8.5 21.37 8.5Z"/>',
    shield: '<path d="m439-433-79-79q-9-9-22-9t-22 9q-9 9-9 21.83 0 12.84 9 22.17l99 100q9 9 21 9t21-9l186-186q9-9.07 9-21.53 0-12.47-8.5-20.47-8.5-8-21.5-7.5t-21 8.5L439-433Zm31.12 348q-4.56-1-9.12-3-139-47-220-168.5t-81-266.61V-719q0-19.26 10.88-34.66Q181.75-769.07 199-776l260-97q11-4 21-4t21 4l260 97q17.25 6.93 28.13 22.34Q800-738.26 800-719v195.89Q800-378 719-256.5T499-88q-4.56 2-9.12 3T480-84q-5.32 0-9.88-1Zm9.88-58q115-38 187.5-143.5T740-523v-196l-260-98-260 98v196q0 131 72.5 236.5T480-143Zm0-337Z"/>',
    idcard: '<path d="M232-247h239v-14q0-18-9-32t-23-19q-32-11-50-14.5t-35-3.5q-19 0-40.5 4.5T265-312q-15 5-24 19t-9 32v14Zm361-67h120q11 0 18-7t7-18q0-11-7-18t-18-7H593q-11 0-18 7t-7 18q0 11 7 18t18 7Zm-200.5-65.5Q408-395 408-418t-15.5-38.5Q377-472 354-472t-38.5 15.5Q300-441 300-418t15.5 38.5Q331-364 354-364t38.5-15.5ZM593-427h120q11 0 18-7t7-18q0-11-7-18t-18-7H593q-11 0-18 7t-7 18q0 11 7 18t18 7ZM140-80q-24 0-42-18t-18-42v-480q0-24 18-42t42-18h250v-140q0-24 18-42t42-18h60q24 0 42 18t18 42v140h250q24 0 42 18t18 42v480q0 24-18 42t-42 18H140Zm0-60h680v-480H570v30q0 28-18 44t-42 16h-60q-24 0-42-16t-18-44v-30H140v480Zm310-450h60v-230h-60v230Zm30 210Z"/>',
    check: '<path d="m378-332 363-363q9-9 21.5-9t21.5 9q9 9 9 21.5t-9 21.5L399-267q-9 9-21 9t-21-9L175-449q-9-9-8.5-21.5T176-492q9-9 21.5-9t21.5 9l159 160Z"/>',
    camera: '<path d="M479.5-267q72.5 0 121.5-49t49-121.5q0-72.5-49-121T479.5-607q-72.5 0-121 48.5t-48.5 121q0 72.5 48.5 121.5t121 49Zm0-60q-47.5 0-78.5-31.5t-31-79q0-47.5 31-78.5t78.5-31q47.5 0 79 31t31.5 78.5q0 47.5-31.5 79t-79 31.5ZM140-120q-24 0-42-18t-18-42v-513q0-23 18-41.5t42-18.5h147l55-66q8-11 20-16t26-5h184q14 0 26 5t20 16l55 66h147q23 0 41.5 18.5T880-693v513q0 24-18.5 42T820-120H140Zm0-60h680v-513H645l-73-87H388l-73 87H140v513Zm340-257Z"/>',
    image: '<path d="M180-120q-24 0-42-18t-18-42v-600q0-24 18-42t42-18h600q24 0 42 18t18 42v600q0 24-18 42t-42 18H180Zm0-60h600v-600H180v600Zm0 0v-600 600Zm86-97h429q8.5 0 12.75-8t-.75-16L590-457q-5-6-12-6t-12 6L446-302l-81-111q-5-6-12-6t-12 6l-86 112q-6 8-1.75 16t12.75 8Z"/>',
    clip: '<path d="M728-326q0 103-72.18 174.5-72.17 71.5-175 71.5Q378-80 305.5-151.5T233-326v-380q0-72.5 51.5-123.25T408-880q72 0 123.5 50.75T583-706v360q0 42-30 72t-72.5 30q-42.5 0-72.5-29.67-30-29.68-30-72.33v-340q0-12.75 8.68-21.38 8.67-8.62 21.5-8.62 12.82 0 21.32 8.62 8.5 8.63 8.5 21.38v340q0 17 12.5 29.5t30.64 12.5q18.14 0 30-12.5T523-346v-360q0-48-33.5-81t-81.71-33q-48.21 0-81.5 33.06T293-706v380q0 78 54.97 132T481-140q77.92 0 132.46-54Q668-248 668-326v-360q0-12.75 8.68-21.38 8.67-8.62 21.5-8.62 12.82 0 21.32 8.62 8.5 8.63 8.5 21.38v360Z"/>',
    send: '<path d="M814-452 162-178q-15 6-28.5-2.5T120-205v-550q0-16 13.5-24.5T162-782l652 274q18 8 18 28t-18 28ZM180-253l544-227-544-230v168l242 62-242 60v167Zm0 0v-457 457Z"/>',
    doc: '<path d="M349-250h262q12.75 0 21.38-8.68 8.62-8.67 8.62-21.5 0-12.82-8.62-21.32-8.63-8.5-21.38-8.5H349q-12.75 0-21.37 8.68-8.63 8.67-8.63 21.5 0 12.82 8.63 21.32 8.62 8.5 21.37 8.5Zm0-170h262q12.75 0 21.38-8.68 8.62-8.67 8.62-21.5 0-12.82-8.62-21.32-8.63-8.5-21.38-8.5H349q-12.75 0-21.37 8.68-8.63 8.67-8.63 21.5 0 12.82 8.63 21.32 8.62 8.5 21.37 8.5ZM220-80q-24 0-42-18t-18-42v-680q0-24 18-42t42-18h336q12.44 0 23.72 5T599-862l183 183q8 8 13 19.28 5 11.28 5 23.72v496q0 24-18 42t-42 18H220Zm331-584v-156H220v680h520v-494H581q-12.75 0-21.37-8.63Q551-651.25 551-664ZM220-820v186-186 680-680Z"/>',
    print: '<path d="M302-120q-24.75 0-42.37-17.63Q242-155.25 242-180v-116H140q-24.75 0-42.37-17.63Q80-331.25 80-356v-186q0-45.05 30.5-75.53Q141-648 186-648h588q45.05 0 75.53 30.47Q880-587.05 880-542v186q0 24.75-17.62 42.37Q844.75-296 820-296H718v116q0 24.75-17.62 42.37Q682.75-120 658-120H302ZM140-356h102v-16q0-24.75 17.63-42.38Q277.25-432 302-432h356q24.75 0 42.38 17.62Q718-396.75 718-372v16h102v-186.21Q820-562 806.78-575q-13.23-13-32.78-13H186q-19.55 0-32.77 13.22Q140-561.55 140-542v186Zm518-292v-132H302v132h-60v-132q0-24.75 17.63-42.38Q277.25-840 302-840h356q24.75 0 42.38 17.62Q718-804.75 718-780v132h-60Zm81 155q12 0 21-9t9-21q0-12-9-21t-21-9q-12 0-21 9t-9 21q0 12 9 21t21 9Zm-81 313v-192H302v192h356ZM140-588h680-680Z"/>',
    upload: '<path d="M220-160q-24 0-42-18t-18-42v-113q0-12.75 8.68-21.38 8.67-8.62 21.5-8.62 12.82 0 21.32 8.62 8.5 8.63 8.5 21.38v113h520v-113q0-12.75 8.68-21.38 8.67-8.62 21.5-8.62 12.82 0 21.32 8.62 8.5 8.63 8.5 21.38v113q0 24-18 42t-42 18H220Zm230-524-99 99q-8.8 9-20.9 8.5-12.1-.5-21.49-9.5-8.61-9-8.61-21.5t9-21.5l150-150q5-5 10.13-7 5.14-2 11-2 5.87 0 10.87 2 5 2 10 7l151 151q9 9 9 21t-8.61 21q-9.39 9-21.89 9t-21.5-9l-99-98v341q0 12.75-8.68 21.37-8.67 8.63-21.5 8.63-12.82 0-21.32-8.63-8.5-8.62-8.5-21.37v-341Z"/>',
    download: '<path d="M469-327q-5-2-10-7L308-485q-9-9.27-8.5-21.64.5-12.36 9.11-21.36 9.39-9 21.89-9t21.5 9l98 99v-341q0-12.75 8.68-21.38 8.67-8.62 21.5-8.62 12.82 0 21.32 8.62 8.5 8.63 8.5 21.38v341l99-99q8.8-9 20.9-8.5 12.1.5 21.49 9.5 8.61 9 8.61 21.5t-9 21.5L501-334q-5 5-10.13 7-5.14 2-11 2-5.87 0-10.87-2ZM220-160q-24 0-42-18t-18-42v-113q0-12.75 8.68-21.38 8.67-8.62 21.5-8.62 12.82 0 21.32 8.62 8.5 8.63 8.5 21.38v113h520v-113q0-12.75 8.68-21.38 8.67-8.62 21.5-8.62 12.82 0 21.32 8.62 8.5 8.63 8.5 21.38v113q0 24-18 42t-42 18H220Z"/>',
    eye: '<path d="M600.5-379.62q49.5-49.62 49.5-120.5T600.38-620.5Q550.76-670 479.88-670T359.5-620.38Q310-570.76 310-499.88t49.62 120.38q49.62 49.5 120.5 49.5t120.38-49.62Zm-200-41.12q-32.5-32.73-32.5-79.5 0-46.76 32.74-79.26 32.73-32.5 79.5-32.5 46.76 0 79.26 32.74 32.5 32.73 32.5 79.5 0 46.76-32.74 79.26-32.73 32.5-79.5 32.5-46.76 0-79.26-32.74ZM234.5-276Q124-352 57-470q-4-7.13-6-14.65-2-7.52-2-15.43 0-7.92 2-15.38 2-7.47 6-14.54 67-118 177.5-194T480-800q135 0 245.5 76T903-530q4 7.12 6 14.65 2 7.52 2 15.43 0 7.92-2 15.38-2 7.47-6 14.54-67 118-177.5 194T480-200q-135 0-245.5-76ZM480-500Zm222.5 174.5Q804-391 857-500q-53-109-154.33-174.5Q601.34-740 480.17-740T257.5-674.5Q156-609 102-500q54 109 155.33 174.5Q358.66-260 479.83-260t222.67-65.5Z"/>',
    edit: '<path d="M180-180h44l472-471-44-44-472 471v44Zm-30 60q-13 0-21.5-8.5T120-150v-73q0-12 5-23.5t13-19.5l557-556q8-8 19-12.5t23-4.5q11 0 22 4.5t20 12.5l44 44q9 9 13 20t4 22q0 11-4.5 22.5T823-694L266-138q-8 8-19.5 13t-23.5 5h-73Zm629-617-41-41 41 41Zm-105 64-22-22 44 44-22-22Z"/>',
    trash: '<path d="M261-120q-24.75 0-42.37-17.63Q201-155.25 201-180v-570h-11q-12.75 0-21.37-8.68-8.63-8.67-8.63-21.5 0-12.82 8.63-21.32 8.62-8.5 21.37-8.5h158q0-13 8.63-21.5 8.62-8.5 21.37-8.5h204q12.75 0 21.38 8.62Q612-822.75 612-810h158q12.75 0 21.38 8.68 8.62 8.67 8.62 21.5 0 12.82-8.62 21.32-8.63 8.5-21.38 8.5h-11v570q0 24.75-17.62 42.37Q723.75-120 699-120H261Zm438-630H261v570h438v-570ZM418.5-274.63q8.5-8.62 8.5-21.37v-339q0-12.75-8.68-21.38-8.67-8.62-21.5-8.62-12.82 0-21.32 8.62-8.5 8.63-8.5 21.38v339q0 12.75 8.68 21.37 8.67 8.63 21.5 8.63 12.82 0 21.32-8.63Zm166 0q8.5-8.62 8.5-21.37v-339q0-12.75-8.68-21.38-8.67-8.62-21.5-8.62-12.82 0-21.32 8.62-8.5 8.63-8.5 21.38v339q0 12.75 8.68 21.37 8.67 8.63 21.5 8.63 12.82 0 21.32-8.63ZM261-750v570-570Z"/>',
    x: '<path d="M480-438 270-228q-9 9-21 9t-21-9q-9-9-9-21t9-21l210-210-210-210q-9-9-9-21t9-21q9-9 21-9t21 9l210 210 210-210q9-9 21-9t21 9q9 9 9 21t-9 21L522-480l210 210q9 9 9 21t-9 21q-9 9-21 9t-21-9L480-438Z"/>',
    backspace: '<path d="M336-180 80-480l256-300h544v600H336Zm28-60h456v-480H364L160-480l204 240Zm106-110-40-40 90-90-90-90 40-40 90 90 90-90 40 40-90 90 90 90-40 40-90-90-90 90Z"/>',
    back: '<path d="m406-481 177 177q9 9 8.5 21t-9.5 21q-9 9-21.5 9t-21.5-9L341-460q-5-5-7-10t-2-11q0-6 2-11t7-10l199-199q9-9 21.5-9t21.5 9q9 9 9 21.5t-9 21.5L406-481Z"/>',
    next: '<path d="M530-481 353-658q-9-9-8.5-21t9.5-21q9-9 21.5-9t21.5 9l198 198q5 5 7 10t2 11q0 6-2 11t-7 10L396-261q-9 9-21 8.5t-21-9.5q-9-9-9-21.5t9-21.5l176-176Z"/>',
    user: '<path d="M372-523q-42-42-42-108t42-108q42-42 108-42t108 42q42 42 42 108t-42 108q-42 42-108 42t-108-42ZM160-220v-34q0-38 19-65t49-41q67-30 128.5-45T480-420q62 0 123 15.5T731-360q31 14 50 41t19 65v34q0 25-17.5 42.5T740-160H220q-25 0-42.5-17.5T160-220Zm60 0h520v-34q0-16-9.5-30.5T707-306q-64-31-117-42.5T480-360q-57 0-111 11.5T252-306q-14 7-23 21.5t-9 30.5v34Zm324.5-346.5Q570-592 570-631t-25.5-64.5Q519-721 480-721t-64.5 25.5Q390-670 390-631t25.5 64.5Q441-541 480-541t64.5-25.5ZM480-631Zm0 411Z"/>',
    out: '<path d="M180-120q-24 0-42-18t-18-42v-600q0-24 18-42t42-18h269q12.75 0 21.38 8.68 8.62 8.67 8.62 21.5 0 12.82-8.62 21.32-8.63 8.5-21.38 8.5H180v600h269q12.75 0 21.38 8.68 8.62 8.67 8.62 21.5 0 12.82-8.62 21.32-8.63 8.5-21.38 8.5H180Zm545-330H390q-12.75 0-21.37-8.68-8.63-8.67-8.63-21.5 0-12.82 8.63-21.32 8.62-8.5 21.37-8.5h333l-81-81q-9-9-8.5-21t9.5-21q9-9 21.5-9t21.5 9l133 133q9 9 9 21t-9 21L687-326q-8.8 9-20.9 8.5-12.1-.5-21.49-9.5-8.61-9-8.61-21.5t9-21.5l80-80Z"/>',
    key: '<path d="M232-432q-20-20-20-48t20-48q20-20 48-20t48 20q20 20 20 48t-20 48q-20 20-48 20t-48-20Zm48 192q-100 0-170-70T40-480q0-100 70-170t170-70q72 0 126 34t85 103h344q6 0 11 2t10 7l82 82q5 5 7 10.5t2 11.5q0 6-2.5 11t-7.5 10L812-334q-4 4-9 6t-10 2q-5 0-9.5-1t-9.5-4l-69-50-70 51q-4 3-8.5 4t-9.5 1q-5 0-9.5-1.5T599-331l-57-46h-51q-25 60-78.5 98.5T280-240Zm0-60q58 0 107-38.5t63-98.5h114l54 45q-1 0 0 0h.5-.5l88-63 82 62h-.5.5l85-79 .5.5-.5-.5h.5-.5l-51-51H450q-12-56-60-96.5T280-660q-75 0-127.5 52.5T100-480q0 75 52.5 127.5T280-300Z"/>',
    lock: '<path d="M220-80q-24.75 0-42.37-17.63Q160-115.25 160-140v-434q0-24.75 17.63-42.38Q195.25-634 220-634h70v-96q0-78.85 55.61-134.42Q401.21-920 480.11-920q78.89 0 134.39 55.58Q670-808.85 670-730v96h70q24.75 0 42.38 17.62Q800-598.75 800-574v434q0 24.75-17.62 42.37Q764.75-80 740-80H220Zm0-60h520v-434H220v434Zm314.5-162.03Q557-324.06 557-355q0-30-22.67-54.5t-54.5-24.5q-31.83 0-54.33 24.5t-22.5 55q0 30.5 22.67 52.5t54.5 22q31.83 0 54.33-22.03ZM350-634h260v-96q0-54.17-37.88-92.08-37.88-37.92-92-37.92T388-822.08q-38 37.91-38 92.08v96ZM220-140v-434 434Z"/>',
    copy: '<path d="M300-200q-24 0-42-18t-18-42v-560q0-24 18-42t42-18h440q24 0 42 18t18 42v560q0 24-18 42t-42 18H300Zm0-60h440v-560H300v560ZM180-80q-24 0-42-18t-18-42v-590q0-12.75 8.68-21.38 8.67-8.62 21.5-8.62 12.82 0 21.32 8.62 8.5 8.63 8.5 21.38v590h470q12.75 0 21.38 8.68 8.62 8.67 8.62 21.5 0 12.82-8.62 21.32Q662.75-80 650-80H180Zm120-180v-560 560Z"/>',
    plus: '<path d="M450-450H230q-12.75 0-21.37-8.68-8.63-8.67-8.63-21.5 0-12.82 8.63-21.32 8.62-8.5 21.37-8.5h220v-220q0-12.75 8.68-21.38 8.67-8.62 21.5-8.62 12.82 0 21.32 8.62 8.5 8.63 8.5 21.38v220h220q12.75 0 21.38 8.68 8.62 8.67 8.62 21.5 0 12.82-8.62 21.32-8.63 8.5-21.38 8.5H510v220q0 12.75-8.68 21.37-8.67 8.63-21.5 8.63-12.82 0-21.32-8.63-8.5-8.62-8.5-21.37v-220Z"/>',
    mail: '<path d="M140-160q-24 0-42-18t-18-42v-520q0-24 18-42t42-18h680q24 0 42 18t18 42v520q0 24-18 42t-42 18H140Zm680-525L496-473q-4 2-7.5 3.5T480-468q-5 0-8.5-1.5T464-473L140-685v465h680v-465ZM480-522l336-218H145l335 218ZM140-685v7-39.32.73V-740v23-.91V-678v-7 465-465Z"/>',
    home: '<path d="M220-180h150v-220q0-12.75 8.63-21.38Q387.25-430 400-430h160q12.75 0 21.38 8.62Q590-412.75 590-400v220h150v-390L480-765 220-570v390Zm-60 0v-390q0-14.25 6.38-27 6.37-12.75 17.62-21l260-195q15.68-12 35.84-12Q500-825 516-813l260 195q11.25 8.25 17.63 21 6.37 12.75 6.37 27v390q0 24.75-17.62 42.37Q764.75-120 740-120H560q-12.75 0-21.37-8.63Q530-137.25 530-150v-220H430v220q0 12.75-8.62 21.37Q412.75-120 400-120H220q-24.75 0-42.37-17.63Q160-155.25 160-180Zm320-293Z"/>',
    pin: '<path d="M480-159q133-121 196.5-219.5T740-552q0-118-75.5-193T480-820q-109 0-184.5 75T220-552q0 75 65 173.5T480-159Zm-21.5 55.5Q448-107 440-115q-42-38-91-87.5T258-309q-42-57-70-119t-28-124q0-150 96.5-239T480-880q127 0 223.5 89T800-552q0 62-28 124t-70 119q-42 57-91 106.5T520-115q-8 8-18.5 11.5T480-100q-11 0-21.5-3.5ZM480-560Zm49.5 49.5Q550-531 550-560t-20.5-49.5Q509-630 480-630t-49.5 20.5Q410-589 410-560t20.5 49.5Q451-490 480-490t49.5-20.5Z"/>',
    install: '<path d="M260-40q-24.75 0-42.37-17.63Q200-75.25 200-100v-760q0-24 18-42t42-18h438q24.75 0 42.38 17.62Q758-884.75 758-860v150q18 3 30 16.95 12 13.96 12 31.63V-587q0 19-12 33t-30 17v437q0 24.75-17.62 42.37Q722.75-40 698-40H260Zm0-60h438v-760H260v760Zm0 0v-760 760Zm231-232q5-2 10-7l113-113q9-9 9-21.5t-9-21.5q-9-9-21.5-9t-21.5 9l-61 61v-164q0-12.75-8.68-21.38-8.67-8.62-21.5-8.62-12.82 0-21.32 8.62-8.5 8.63-8.5 21.38v164l-61-61q-9-9-21-8.5t-21 9.5q-9 9-9 21.5t9 21.5l112 112q5 5 10.13 7 5.14 2 11 2 5.87 0 10.87-2Z"/>',
    box: '<path d="M450-154v-309L180-619v309l270 156Zm60 0 270-156v-310L510-463v309Zm-60 69L150-258q-14-8-22-22t-8-30v-340q0-16 8-30t22-22l300-173q14-8 30-8t30 8l300 173q14 8 22 22t8 30v340q0 16-8 30t-22 22L510-85q-14 8-30 8t-30-8Zm194-525 102-59-266-154-102 59 266 154Zm-164 96 104-61-267-154-104 60 267 155Z"/>',
    users: '<path d="M38-254q0-35 18-63.5t50-42.5q73-32 131.5-46T358-420q62 0 120 14t131 46q32 14 50.5 42.5T678-254v34q0 25-17.5 42.5T618-160H98q-25 0-42.5-17.5T38-220v-34Zm824 94H724q5-15 9.5-29.5T738-220v-34q0-63-29-101.5T622-420q69 8 130 22t99 34q33 19 52 47t19 63v34q0 25-17.5 42.5T862-160ZM250-523q-42-42-42-108t42-108q42-42 108-42t108 42q42 42 42 108t-42 108q-42 42-108 42t-108-42Zm426 0q-42 42-108 42-11 0-24.5-1.5T519-488q24-25 36.5-61.5T568-631q0-45-12.5-79.5T519-774q11-3 24.5-5t24.5-2q66 0 108 42t42 108q0 66-42 108ZM98-220h520v-34q0-16-9.5-31T585-306q-72-32-121-43t-106-11q-57 0-106.5 11T130-306q-14 6-23 21t-9 31v34Zm324.5-346.5Q448-592 448-631t-25.5-64.5Q397-721 358-721t-64.5 25.5Q268-670 268-631t25.5 64.5Q319-541 358-541t64.5-25.5ZM358-220Zm0-411Z"/>',
    wallet: '<path d="M180-233v53-600 547Zm0 113q-24.75 0-42.37-17.63Q120-155.25 120-180v-600q0-24.75 17.63-42.38Q155.25-840 180-840h600q24.75 0 42.38 17.62Q840-804.75 840-780v134h-60v-134H180v600h600v-133h60v133q0 24.75-17.62 42.37Q804.75-120 780-120H180Zm358-173q-30.52 0-52.26-21.44Q464-335.89 464-366v-227q0-30.11 21.74-51.56Q507.48-666 538-666h270q30.53 0 52.26 21.44Q882-623.11 882-593v227q0 30.11-21.74 51.56Q838.53-293 808-293H538Zm284-60v-253H524v253h298Zm-124.5-81.96Q716-453.92 716-481q0-26.25-19-44.63Q678-544 652-544t-45 18.37q-19 18.38-19 44.63 0 27.08 18.74 46.04Q625.47-416 652.24-416q26.76 0 45.26-18.96Z"/>',
    receipt: '<path d="M222-80q-43.75 0-74.37-30.63Q117-141.25 117-185v-95q0-12.75 8.63-21.38Q134.25-310 147-310h97v-552q0-5.25 4.5-7.13Q253-871 257-867l36 36q4.64 5 10.82 5 6.18 0 11.18-5l38-38q4.64-5 10.82-5 6.18 0 11.18 5l37 38q4.64 5 10.82 5 6.18 0 11.18-5l38-38q4.64-5 10.82-5 6.18 0 11.18 5l38 38q4.64 5 10.82 5 6.18 0 11.18-5l38-38q4.64-5 10.82-5 6.18 0 11.18 5l38 38q4.64 5 10.82 5 6.18 0 11.18-5l38-38q4.64-5 10.82-5 6.18 0 11.18 5l38 38q4.64 5 10.82 5 6.18 0 11.18-5l36-36q4-4 8.5-2.13 4.5 1.88 4.5 7.13v677q0 43.75-30.62 74.37Q781.75-80 738-80H222Zm516-60q20 0 32.5-12.5T783-185v-595H304v470h359q12.75 0 21.38 8.62Q693-292.75 693-280v94.85q0 20.15 12.5 32.65T738-140ZM387-682h180q12.75 0 21.38 8.68 8.62 8.67 8.62 21.5 0 12.82-8.62 21.32-8.63 8.5-21.38 8.5H387q-12.75 0-21.37-8.68-8.63-8.67-8.63-21.5 0-12.82 8.63-21.32 8.62-8.5 21.37-8.5Zm0 134h180q12.75 0 21.38 8.68 8.62 8.67 8.62 21.5 0 12.82-8.62 21.32-8.63 8.5-21.38 8.5H387q-12.75 0-21.37-8.68-8.63-8.67-8.63-21.5 0-12.82 8.63-21.32 8.62-8.5 21.37-8.5Zm303-74q-12 0-21-9t-9-21q0-12 9-21t21-9q12 0 21 9t9 21q0 12-9 21t-21 9Zm0 129q-12 0-21-9t-9-21q0-12 9-21t21-9q12 0 21 9t9 21q0 12-9 21t-21 9ZM221-140h412v-110H177v65q0 20 12.65 32.5T221-140Zm-44 0v-110 110Z"/>',
    order: '<path d="M180-120q-24.75 0-42.37-17.63Q120-155.25 120-180v-600q0-24.75 17.63-42.38Q155.25-840 180-840h205q5-35 32-57.5t63-22.5q36 0 63 22.5t32 57.5h205q24.75 0 42.38 17.62Q840-804.75 840-780v600q0 24.75-17.62 42.37Q804.75-120 780-120H180Zm0-60h600v-600H180v600Zm130-100h213q12.75 0 21.38-8.68 8.62-8.67 8.62-21.5 0-12.82-8.62-21.32-8.63-8.5-21.38-8.5H310q-12.75 0-21.37 8.68-8.63 8.67-8.63 21.5 0 12.82 8.63 21.32 8.62 8.5 21.37 8.5Zm0-170h340q12.75 0 21.38-8.68 8.62-8.67 8.62-21.5 0-12.82-8.62-21.32-8.63-8.5-21.38-8.5H310q-12.75 0-21.37 8.68-8.63 8.67-8.63 21.5 0 12.82 8.63 21.32 8.62 8.5 21.37 8.5Zm0-170h340q12.75 0 21.38-8.68 8.62-8.67 8.62-21.5 0-12.82-8.62-21.32-8.63-8.5-21.38-8.5H310q-12.75 0-21.37 8.68-8.63 8.67-8.63 21.5 0 12.82 8.63 21.32 8.62 8.5 21.37 8.5Zm194.5-187.5Q515-818 515-832t-10.5-24.5Q494-867 480-867t-24.5 10.5Q445-846 445-832t10.5 24.5Q466-797 480-797t24.5-10.5ZM180-180v-600 600Z"/>',
    tag: '<path d="M863-404 557-97q-9 8.5-20.25 12.75T514.25-80Q503-80 492-84.5T472-97L98-472q-8-8-13-18.96-5-10.95-5-23.04v-306q0-24.75 17.63-42.38Q115.25-880 140-880h307q12.07 0 23.39 4.87Q481.7-870.25 490-862l373 373q9.39 9 13.7 20.25 4.3 11.25 4.3 22.5t-4.5 22.75Q872-412 863-404ZM516-138l306-307-375-375H140v304l376 378ZM245-664q21 0 36.5-15.5T297-716q0-21-15.5-36.5T245-768q-21 0-36.5 15.5T193-716q0 21 15.5 36.5T245-664Zm236 185Z"/>',
    clock: '<path d="M513-492v-171q0-13-8.5-21.5T483-693q-13 0-21.5 8.5T453-663v183q0 6 2 11t6 10l144 149q9 10 22.5 9.5T650-310q9-9 9-22t-9-22L513-492ZM480-80q-82 0-155-31.5t-127.5-86Q143-252 111.5-325T80-480q0-82 31.5-155t86-127.5Q252-817 325-848.5T480-880q82 0 155 31.5t127.5 86Q817-708 848.5-635T880-480q0 82-31.5 155t-86 127.5Q708-143 635-111.5T480-80Zm0-400Zm0 340q140 0 240-100t100-240q0-140-100-240T480-820q-140 0-240 100T140-480q0 140 100 240t240 100Z"/>',
    play: '<path d="M320-200v-560l440 280-440 280Z"/>', // 3.99.724: voice messages
    pause: '<path d="M560-200v-560h160v560H560Zm-320 0v-560h160v560H240Z"/>',
    mic: '<path d="M408-453.92q-29-30.91-29-75.08v-251q0-41.67 29.44-70.83Q437.88-880 479.94-880t71.56 29.17Q581-821.67 581-780v251q0 44.17-29 75.08Q523-423 480-423t-72-30.92ZM480-651Zm-30 501v-106q-96-11-166.5-77.5T202-498q-2-12.85 6.59-21.93 8.6-9.07 21.5-9.07 12.91 0 21.41 9t10.5 22q12 81 74.71 132.5Q399.42-314 479.65-314q81.35 0 143.85-51.5T698-498q2-13 10.68-22 8.67-9 21.5-9 12.82 0 21.32 9.07 8.5 9.08 6.5 21.93-11 97-81 164t-167 78v106q0 12.75-8.68 21.37-8.67 8.63-21.5 8.63-12.82 0-21.32-8.63-8.5-8.62-8.5-21.37Zm59.5-346.5Q521-510 521-529v-251q0-17-11.79-28.5T480-820q-17.42 0-29.21 11.5T439-780v251q0 19 11.5 32.5T480-483q18 0 29.5-13.5Z"/>',
    folder: '<path d="M140-160q-24 0-42-18.5T80-220v-520q0-23 18-41.5t42-18.5h256q12.44 0 23.72 5t19.37 13.09L481-740h339q23 0 41.5 18.5T880-680v460q0 23-18.5 41.5T820-160H140Zm0-60h680v-460H456l-60-60H140v520Zm0 0v-520 520Z"/>',
    building: '<path d="M180-120q-24.75 0-42.37-17.63Q120-155.25 120-180v-435q0-24.75 17.63-42.38Q155.25-675 180-675h105v-105q0-24.75 17.63-42.38Q320.25-840 345-840h270q24.75 0 42.38 17.62Q675-804.75 675-780v270h105q24.75 0 42.38 17.62Q840-474.75 840-450v270q0 24.75-17.62 42.37Q804.75-120 780-120H533v-165H427v165H180Zm0-60h105v-105H180v105Zm0-165h105v-105H180v105Zm0-165h105v-105H180v105Zm165 165h105v-105H345v105Zm0-165h105v-105H345v105Zm0-165h105v-105H345v105Zm165 330h105v-105H510v105Zm0-165h105v-105H510v105Zm0-165h105v-105H510v105Zm165 495h105v-105H675v105Zm0-165h105v-105H675v105Z"/>',
    stamp: '<path d="M220-80q-24.75 0-42.37-17.63Q160-115.25 160-140v-200q0-24 18-42t42-18h520q24 0 42 18t18 42v200q0 24.75-17.62 42.37Q764.75-80 740-80H220Zm50-160h420q21.25 0 35.63-14.32Q740-268.65 740-289.82q0-21.18-14.37-35.68Q711.25-340 690-340H270q-21.25 0-35.62 14.32Q220-311.35 220-290.18q0 21.18 14.38 35.68Q248.75-240 270-240Zm186-194L295-660q-7-10-9.5-21.21-2.5-11.22-.5-22.79 12-76 63-126t132-50q81 0 132 50t63 126q2 11.57-.5 22.79Q672-670 665-660L504-434q-8.67 13-23.83 13Q465-421 456-434Zm24-44 139-202q0-58.33-40.56-99.17Q537.88-820 479.94-820t-98.44 40.83Q341-738.33 341-680l139 202Zm0-171Z"/>',
    plug: '<path d="M442-180h76v-82l142-156v-191H300v191l142 155.7v82.3Zm-60 60v-118L240-394v-215q0-24.75 17.63-42.38Q275.25-669 300-669h72l-30 30v-201h60v171h156v-171h60v201l-30-30h72q24.75 0 42.38 17.62Q720-633.75 720-609v215L578-238v118H382Zm98-275Z"/>', // 3.99.927: internet connected
    unplug: '<path d="M382-120v-118L240-394v-215q0-25 17-42.5t41-17.5l60 60h-58v191l142 155.7v82.3h76v-82l49-54L67-816l42-42 750 750-42 42-207-207-32 35v118H382Zm310-240-32-32v-217H443L342-710v-130h60v171h156v-171h60v201l-30-30h72q24.75 0 42.38 17.62Q720-633.75 720-609v217l-28 32ZM553-499Zm-114 55Z"/>',
    globe: '<path d="M323-111.5Q250-143 196-197t-85-127.5Q80-398 80-482t31-156.5Q142-711 196-765t127-84.5Q396-880 480-880t157 30.5Q710-819 764-765t85 126.5Q880-566 880-482t-31 157.5Q818-251 764-197t-127 85.5Q564-80 480-80t-157-31.5ZM480-138q35-36 58.5-82.5T577-331H384q14 60 37.5 108t58.5 85Zm-85-12q-25-38-43-82t-30-99H172q38 71 88 111.5T395-150Zm171-1q72-23 129.5-69T788-331H639q-13 54-30.5 98T566-151ZM152-391h159q-3-27-3.5-48.5T307-482q0-25 1-44.5t4-43.5H152q-7 24-9.5 43t-2.5 45q0 26 2.5 46.5T152-391Zm221 0h215q4-31 5-50.5t1-40.5q0-20-1-38.5t-5-49.5H373q-4 31-5 49.5t-1 38.5q0 21 1 40.5t5 50.5Zm275 0h160q7-24 9.5-44.5T820-482q0-26-2.5-45t-9.5-43H649q3 35 4 53.5t1 34.5q0 22-1.5 41.5T648-391Zm-10-239h150q-33-69-90.5-115T565-810q25 37 42.5 80T638-630Zm-254 0h194q-11-53-37-102.5T480-820q-32 27-54 71t-42 119Zm-212 0h151q11-54 28-96.5t43-82.5q-75 19-131 64t-91 115Z"/>',
    crown: '<path d="M233-160q-12.75 0-21.37-8.68-8.63-8.67-8.63-21.5 0-12.82 8.63-21.32 8.62-8.5 21.37-8.5h494q12.75 0 21.38 8.68 8.62 8.67 8.62 21.5 0 12.82-8.62 21.32-8.63 8.5-21.38 8.5H233Zm20-144q-21.66 0-38.46-14.46Q197.73-332.93 194-355l-45-283q-5 2-9.5 2.5t-9.5.5q-20.83 0-35.42-14.62Q80-664.24 80-685.12 80-706 94.62-721q14.62-15 35.5-15Q151-736 166-721.13q15 14.88 15 36.13 0 8-2.5 16t-7.5 14l148 66 141-194q-14-6-22.5-18.5T429-830q0-20.83 14.82-35.42 14.83-14.58 36-14.58Q501-880 516-865.42q15 14.59 15 35.42 0 16-8.5 28.5T500-783l141 194 148-66q-5-6-7.5-14t-2.5-16q0-21.25 15-36.13Q809-736 829.5-736t35.5 14.82q15 14.83 15 36 0 21.18-14.87 35.68Q850.25-635 829-635q-5 0-9-1t-9-3l-45 284q-3.6 22.07-19.8 36.54Q730-304 707-304H253Zm0-60h454l32-203-73 33q-20 9-40.5 3T592-554L480-709 368-554q-13 17-33.5 23t-40.5-3l-73-33 32 203Zm227 0Z"/>',
    call: '<path d="M798-120q-125 0-247-54.5T329-329Q229-429 174.5-551T120-798q0-18 12-30t30-12h162q14 0 25 9.5t13 22.5l26 140q2 16-1 27t-11 19l-97 98q20 37 47.5 71.5T387-386q31 31 65 57.5t72 48.5l94-94q9-9 23.5-13.5T670-390l138 28q14 4 23 14.5t9 23.5v162q0 18-12 30t-30 12Z"/>',
    device: '<path d="M260-40q-24.75 0-42.37-17.63Q200-75.25 200-100v-760q0-24 18-42t42-18h438q24.75 0 42.38 17.62Q758-884.75 758-860v150q18 3 30 16.95 12 13.96 12 31.63V-587q0 19-12 33t-30 17v437q0 24.75-17.62 42.37Q722.75-40 698-40H260Zm0-60h438v-760H260v760Zm0 0v-760 760Zm240-629q9-9 9-21t-9-21q-9-9-21-9t-21 9q-9 9-9 21t9 21q9 9 21 9t21-9Z"/>',
    minus: '<path d="M230-450q-12.75 0-21.37-8.68-8.63-8.67-8.63-21.5 0-12.82 8.63-21.32 8.62-8.5 21.37-8.5h500q12.75 0 21.38 8.68 8.62 8.67 8.62 21.5 0 12.82-8.62 21.32-8.63 8.5-21.38 8.5H230Z"/>',
    rotate: '<path d="M804-488q-10 0-18.5-7T775-512q-5-24-14.5-47T737-605q-5-9-4-20t9-19q11-11 25-9.5t22 14.5q16 26 27 54.5t18 60.5q3 14-6 25t-24 11ZM526-116q0-10 7-18.5t17-10.5q23-5 46-14.5t46-23.5q9-5 19.5-4.5T680-179q11 11 9.5 25T675-132q-27 17-55.5 28T562-86q-14 3-25-6t-11-24Zm216-126q-7-7-8-18.5t4-20.5q14-23 23-46t14-47q2-10 10-17t19-7q15 0 23.5 10.5T833-363q-8 32-19 61t-26 55q-8 13-21.5 14.5T742-242ZM401-86q-123-28-201-127t-78-230q0-151 104.5-255.5T482-803h20l-57-57q-9-9-9-22t9-22q9-9 22-9t22 9l110 110q5 5 7 10t2 11q0 6-2 11t-7 10L489-642q-9 9-22 9t-22-9q-9-9-9-22t9-22l57-57h-20q-127 0-213.5 86.5T182-443q0 110 65 190.5T413-146q10 2 17 10.5t7 19.5q0 15-11 24t-25 6Z"/>',
    newtab: '<path d="M180-120q-24 0-42-18t-18-42v-600q0-24 18-42t42-18h249q12.75 0 21.38 8.68 8.62 8.67 8.62 21.5 0 12.82-8.62 21.32-8.63 8.5-21.38 8.5H180v600h600v-249q0-12.75 8.68-21.38 8.67-8.62 21.5-8.62 12.82 0 21.32 8.62 8.5 8.63 8.5 21.38v249q0 24-18 42t-42 18H180Zm600-617L403-360q-9 9-21 8.5t-21-9.5q-9-9-9-21t9-21l377-377H549q-12.75 0-21.37-8.68-8.63-8.67-8.63-21.5 0-12.82 8.63-21.32 8.62-8.5 21.37-8.5h261q12.75 0 21.38 8.62Q840-822.75 840-810v261q0 12.75-8.68 21.37-8.67 8.63-21.5 8.63-12.82 0-21.32-8.63-8.5-8.62-8.5-21.37v-188Z"/>',
    verified: '<path d="m437-433-73-76q-9-10-22-10t-23 9q-10 10-10 23t10 23l97 96q9 9 21 9t21-9l183-182q9-9 9-22t-10-22q-9-8-21.5-7.5T598-593L437-433ZM332-84l-62-106-124-25q-11-2-18.5-12t-5.5-21l14-120-79-92q-8-8-8-20t8-20l79-91-14-120q-2-11 5.5-21t18.5-12l124-25 62-107q6-10 17-14t22 1l109 51 109-51q11-5 22-1.5t17 13.5l63 108 123 25q11 2 18.5 12t5.5 21l-14 120 79 91q8 8 8 20t-8 20l-79 92 14 120q2 11-5.5 21T814-215l-123 25-63 107q-6 10-17 13.5T589-71l-109-51-109 51q-11 5-22 1t-17-14Zm41-55 107-45 110 45 67-100 117-30-12-119 81-92-81-94 12-119-117-28-69-100-108 45-110-45-67 100-117 28 12 119-81 94 81 92-12 121 117 28 70 100Zm107-341Z"/>',
    inbox: '<path d="M450-538v-159q0-13 8.5-21.5T480-727q13 0 21.5 8.5T510-697v159l59-59q5-5 10.5-7t11-2q5.5 0 11.5 2t10 7q9 9 9 21.5t-9 21.5L501-443q-5 5-10 7t-11 2q-6 0-11-2t-10-7L348-554q-4-5-6.5-10.5t-2-11q.5-5.5 3-11.5t6.5-10q9-9 21.5-9t21.5 9l58 59ZM180-120q-24 0-42-18t-18-42v-600q0-24 18-42t42-18h600q24 0 42 18t18 42v600q0 24-18 42t-42 18H180Zm0-60h600v-136H634q-26 40-67.5 61.5T480-233q-45 0-86.5-21.5T326-316H180v136Zm300-113q35 0 64.5-17.5T591-359q7-10 18.5-13.5T633-376h147v-404H180v404h147q12 0 23.5 3.5T369-359q17 31 46.5 48.5T480-293ZM180-180h600-600Z"/>',
    handshake: '<path d="M475-140q5 0 11.5-2.5T497-149l337-338q13-13 19.5-29.5T860-550q0-17-6.5-34T834-614L654-794q-13-13-30-19.5t-34-6.5q-17 0-33.5 6.5T527-794l-18 18 81 82q13 14 23 32.5t10 40.5q0 38-29.5 67T526-525q-25 0-41.5-7.5T454-554l-73-73-181 181q-5 5-7 10.5t-2 11.5q0 13 8.5 21.5T221-394q6 0 11.5-3t9.5-7l117-117q9-9 21-9t21 9q9 9 9 21t-9 21L285-363q-5 5-7 11t-2 12q0 12 9 21t21 9q6 0 11.5-2.5t9.5-6.5l117-117q9-9 21-9t21 9q9 9 9 21t-9 21L370-278q-4 4-6.5 10.5T361-255q0 12 9 21t21 9q6 0 11-2t10-7l117-117q9-9 21-9t21 9q9 9 9 21t-9 21L454-192q-5 5-7 11t-2 11q0 14 8 22t22 8Zm0 60q-33 0-59-24.5T385-165q-34-5-57-28t-28-57q-34-5-56.5-28.5T216-335q-37-5-61-30t-24-60q0-17 6.5-34t19.5-30l182-182q17-17 42-17t42 17l68 68q8 8 17.5 12.5T527-586q13 0 24.5-11.5T563-622q0-6-3.5-13.5T548-651L405-794q-13-13-30-19.5t-34-6.5q-17 0-33.5 6.5T278-794L126-642q-20 20-24.5 48.5T108-539q5 11 0 22.5T92-500q-11 5-23 0t-17-16q-17-45-10-89.5T84-685l151-151q22-22 50-32.5t57-10.5q29 0 56.5 10.5T448-836l18 18 18-18q22-22 50-32.5t57-10.5q29 0 56.5 10.5T697-836l179 179q22 22 33 50t11 57q0 29-11 56.5T876-444L539-107q-13 13-29.5 20T475-80Zm-97-546Z"/>',
    taskalt: '<path d="M480-80q-85 0-158-30.5T195-195q-54-54-84.5-127T80-480q0-84 30.5-157T195-764q54-54 127-85t158-31q60 0 117 17.5T704-811q11 7 13.5 19t-5.5 22q-8 10-20 11t-23-6q-42-27-90-41t-99-14q-145 0-242.5 97.5T140-480q0 145 97.5 242.5T480-140q145 0 242.5-97.5T820-480q0-19-1.5-37t-5.5-35q-2-13 4-24t18-13q13-3 24 4.5t13 20.5q4 20 6 41t2 43q0 85-31 158t-85 127q-54 54-127 84.5T480-80Zm-59-309 392-392q9-9 22-9t23 9q10 10 10 23t-10 23L442-319q-9 9-21 9t-21-9L278-442q-9-9-8.5-22.5T279-487q9-9 22.5-9t22.5 9l97 98Z"/>',
    okc: '<path d="m421-389-98-98q-9-9-22-9t-23 10q-9 9-9 22t9 22l122 123q9 9 21 9t21-9l239-239q10-10 10-23t-10-23q-10-9-23.5-8.5T635-603L421-389Zm59 309q-82 0-155-31.5t-127.5-86Q143-252 111.5-325T80-480q0-83 31.5-156t86-127Q252-817 325-848.5T480-880q83 0 156 31.5T763-763q54 54 85.5 127T880-480q0 82-31.5 155T763-197.5q-54 54.5-127 86T480-80Zm0-60q142 0 241-99.5T820-480q0-142-99-241t-241-99q-141 0-240.5 99T140-480q0 141 99.5 240.5T480-140Zm0-340Z"/>',
    alert: '<path d="M503.5-289.48q9.5-9.48 9.5-23.5t-9.48-23.52q-9.48-9.5-23.5-9.5t-23.52 9.48q-9.5 9.48-9.5 23.5t9.48 23.52q9.48 9.5 23.5 9.5t23.52-9.48Zm1-152.15q8.5-8.62 8.5-21.37v-193q0-12.75-8.68-21.38-8.67-8.62-21.5-8.62-12.82 0-21.32 8.62-8.5 8.63-8.5 21.38v193q0 12.75 8.68 21.37 8.67 8.63 21.5 8.63 12.82 0 21.32-8.63ZM480.27-80q-82.74 0-155.5-31.5Q252-143 197.5-197.5t-86-127.34Q80-397.68 80-480.5t31.5-155.66Q143-709 197.5-763t127.34-85.5Q397.68-880 480.5-880t155.66 31.5Q709-817 763-763t85.5 127Q880-563 880-480.27q0 82.74-31.5 155.5Q817-252 763-197.68q-54 54.31-127 86Q563-80 480.27-80Zm.23-60Q622-140 721-239.5t99-241Q820-622 721.19-721T480-820q-141 0-240.5 98.81T140-480q0 141 99.5 240.5t241 99.5Zm-.5-340Z"/>',
    info: '<path d="M504.5-288.63q8.5-8.62 8.5-21.37v-180q0-12.75-8.68-21.38-8.67-8.62-21.5-8.62-12.82 0-21.32 8.62-8.5 8.63-8.5 21.38v180q0 12.75 8.68 21.37 8.67 8.63 21.5 8.63 12.82 0 21.32-8.63Zm-1-314.57q9.5-9.2 9.5-22.8 0-14.45-9.48-24.22-9.48-9.78-23.5-9.78t-23.52 9.78Q447-640.45 447-626q0 13.6 9.48 22.8 9.48 9.2 23.5 9.2t23.52-9.2ZM480.27-80q-82.74 0-155.5-31.5Q252-143 197.5-197.5t-86-127.34Q80-397.68 80-480.5t31.5-155.66Q143-709 197.5-763t127.34-85.5Q397.68-880 480.5-880t155.66 31.5Q709-817 763-763t85.5 127Q880-563 880-480.27q0 82.74-31.5 155.5Q817-252 763-197.68q-54 54.31-127 86Q563-80 480.27-80Zm.23-60Q622-140 721-239.5t99-241Q820-622 721.19-721T480-820q-141 0-240.5 98.81T140-480q0 141 99.5 240.5t241 99.5Zm-.5-340Z"/>',
  };
  const ic = (name, cls = "") => `<svg class="ic ms ${cls}" data-i="${name}" viewBox="0 -960 960 960" aria-hidden="true">${ICONS[name] || ""}</svg>`;

  // A new message takes the place of the one before, except that an error stays for its time when a message that is
  // not an error comes after it (so "saved" can never hide that something failed); the newer message shows below it.
  // A new error takes the place of every message before it.
  let lastError = 0; // when the last error message showed
  function toast(msg, err) {
    loadFullCss(); // 3.99.699
    if (err) lastError = Date.now();
    $$(".toast").forEach((t) => { if (err || !t.classList.contains("err")) t.remove(); });
    const t = document.createElement("div");
    t.className = "toast" + (err ? " err" : "");
    t.setAttribute("role", err ? "alert" : "status");
    // 3.99.4: at the top of the screen, under the top bar (it was at the bottom, behind the Back button), with a mark
    // (✓ saved, ! a problem); a mark typed in the message itself is not shown twice
    // 3.99.630: Google icons (a green tick: done; a red alert: a problem), and a server's technical error in plain words
    const text = String(msg == null ? "" : msg).replace(/^\s*[✔✓✅✖⚠]\s*/u, "");
    const info = !err && /^(Please|Enter|Choose|Type|Scan|Add|Upload|Paste|Press|Tap|Tick|Fill in|Write|Use|Change|Update the|Check|Wait|Sign in|Uploading|Opening|Saving|Approved .*Saving|Note:)/.test(text); // an instruction or a wait: no "done" tick
    // 3.99.653: a clean white card: a coloured icon (green done · blue info · red problem), a title, the message, and a
    // thin bar that shows how long it stays; a tap closes it
    const ms = err ? 7000 : 3500, kind = err ? "bad" : info ? "inf" : "ok";
    t.classList.add("t2", "t-" + kind);
    t.innerHTML = `<span class="toast-ic${info ? " info" : ""}" aria-hidden="true">${ic(err ? "alert" : info ? "info" : "okc")}</span><span class="toast-tx"><b class="toast-tt">${err ? "Something went wrong" : info ? "Note" : "Done"}</b><span class="toast-msg"></span></span><i class="toast-bar" style="animation-duration:${ms}ms" aria-hidden="true"></i>`;
    $(".toast-msg", t).textContent = err ? plainError(text) : text;
    document.body.insertBefore(t, $(".toast")); // the newest first (and highest on the screen)
    stackToasts();
    const close = () => { if (t.classList.contains("out")) return; t.classList.add("out"); setTimeout(() => { t.remove(); stackToasts(); }, 300); };
    t.addEventListener("click", close);
    setTimeout(close, ms);
  }
  // 3.99.630: what a server or browser error means, in plain words. When a rule matches, the whole technical part
  // is replaced (the portal's own words before it, e.g. "Could not save.", stay)
  const PLAIN = [
    [/\bfailed to fetch\b|\bnetworkerror\b|\bload failed\.?$|\bnetwork request failed\b|err_internet_disconnected/i, "No internet. Check your connection, then try again."],
    [/duplicate key value violates unique constraint/i, "This record already exists."],
    [/violates foreign key constraint/i, "Other records use this one, so it cannot be changed or removed."],
    [/null value in column "?(\w+)"?.*violates not-null constraint/i, (m) => `This field is empty (${m[1].replace(/_/g, " ")}). Fill it in.`],
    [/violates check constraint/i, "A value is not allowed. Check the details, then try again."],
    [/invalid input syntax for type/i, "A value is not written correctly."],
    [/value too long for type/i, "A text is too long."],
    [/numeric field overflow/i, "A number is too large."],
    [/jwt expired|invalid jwt|jwserror|token is expired/i, "Your sign-in has ended. Sign in again."],
    [/canceling statement due to statement timeout/i, "The server did not answer. Try again."],
    [/could not find the function|in the schema cache/i, "Tell EMON HASAN."],
    [/invalid login credentials/i, "Wrong login or password."],
    [/payload too large|exceeded the maximum allowed size|entity too large/i, "The file is too large."],
    [/\[object Object\]/, "Something went wrong. Try again."],
  ];
  function plainError(m) {
    let t = String(m || "Something went wrong. Try again.").replace(/\b(?:TypeError|Error|AuthApiError|AuthRetryableFetchError|PostgrestError|StorageApiError):\s*/g, "")
      .replace(/\b(?:the )?Collection Area\b/gi, "Hold Account")
      // 3.99.873: older messages of the server in the words the portal uses now
      .replace(/\bthe CEO\b/g, "the Director").replace(/\ban insurance\b/g, "a coverage").replace(/\bInsurance\b/g, "Coverage").replace(/\binsurance\b/g, "coverage").replace(/^Approve the proof first/, "Approve the card first"); // 3.99.866: the old name in the messages of a server that ran the first SQL 350
    for (const [re, to] of PLAIN) {
      const x = t.match(re);
      if (!x) continue;
      // the portal's own words before the technical part: up to the last ". " or ": " before it
      const head = t.slice(0, x.index), cut = Math.max(head.lastIndexOf(". "), head.lastIndexOf(": "));
      const pre = cut >= 0 ? head.slice(0, cut).trim() + ". " : "";
      return pre + (typeof to === "function" ? to(x) : to);
    }
    return t.replace(/([^\s.!?)…])\s*$/, "$1.");
  }
  const whyText = (e) => plainError(e?.message || e); // 3.99.756: the same plain words inside a page
  // 3.99.756: the number with the right word: 1 file, 2 files, 3 boxes
  const many = (n, one) => `${qtyText(n)} ${Number(n) === 1 ? one : one + (/(x|s|ch|sh)$/.test(one) ? "es" : "s")}`;
  function stackToasts() {
    let y = document.querySelector(".topbar") ? 70 : 16;
    const ts = $$(".toast"), hs = ts.map((t) => t.offsetHeight); // 3.99.569: all measured first, then placed (one layout, not one per message)
    ts.forEach((t, i) => { t.style.top = `calc(${y}px + env(safe-area-inset-top, 0px))`; y += hs[i] + 8; });
  }
  // 3.29.1: a server that does not answer in time (HTTP 502 / 503 / 504; for sign-up and code emails: the email server)
  // gives no message of its own
  const timedOut = (error) => [502, 503, 504].includes(error?.status);
  // 3.99.498: a save refused by the server's rules (row-level security) says WHY: without an active Digital Signature (the ID card
  // activated at the office) a login may view but not save (SQL 193)
  const refused = (e) => e && (e.code === "42501" || /row-level security|permission denied|^\s*not allowed\.?\s*$/i.test(String(e.message || "")));
  const refusedText = () => (S.profile?.role === "admin" ? "You have no permission for this." : "You can view but not save. Activate your ID card at the office.");
  function fail(error, what) {
    if (error?.code === "AUTH_CANCELLED") return; // 3.99.635: the Director closed the Authorization
    console.error(error);
    // a value used twice: which one (from the server's details, e.g. Key (phone)=(0917…) already exists)
    const dupKey = error?.code === "23505" && /Key \((.+?)\)=\(/.exec(String(error.details || ""));
    if (dupKey) dupKey[1] = dupKey[1].replace(/::\w+/g, "").replace(/\b(?:lower|upper|trim|btrim)\(/gi, "").replace(/[()]/g, "");
    const why = timedOut(error) ? `The server did not answer (HTTP ${error.status}). Try again in a few minutes.` : refused(error) ? refusedText()
      : dupKey ? `This ${dupKey[1].replace(/_/g, " ").replace(/, /g, " and ")} is already used. Use another one.`
      : salaryWords(error?.message) || error?.error_description || (typeof error === "string" ? error : "Something went wrong. Try again.");
    toast(`${what}. ${why}`, true);
  }

  // A dialog window over the page. Returns { el, close }.
  const modalClose = new WeakMap(); // 3.35: a dialog taken away with its page (sign-in) is closed properly (camera off, listener gone)
  const modalPage = new WeakMap(); // 3.99.795: the page a dialog was opened on; it closes when another page opens (the phone's Back)
  window.addEventListener("hashchange", () => $$(".modal:not(.app-update)").forEach((d) => { if (modalPage.has(d) && modalPage.get(d) !== location.hash) modalClose.get(d)?.(); }));
  function modal(title, body, foot = "", { wide = false, onClose, cls = "" } = {}) {
    loadFullCss(); // 3.99.699
    const d = document.createElement("div");
    d.className = "modal " + cls;
    d.innerHTML = `<div class="window${wide ? " wide" : ""}" role="dialog" aria-modal="true" aria-label="${esc(title)}">
      <div class="wtitle"><span>${esc(title)}</span><button type="button" class="wclose" aria-label="Close">${ic("x")}</button></div>
      <div class="wbody">${body}</div>${foot ? `<div class="wfoot">${foot}</div>` : ""}</div>`;
    document.body.appendChild(d);
    let closed = false;
    const onKey = (e) => { if (e.key === "Escape" && d === $$(".modal").pop()) close(); };
    function close() {
      if (closed) return; closed = true;
      document.removeEventListener("keydown", onKey);
      d.classList.add("out");
      setTimeout(() => d.remove(), 180);
      if (onClose) onClose();
    }
    document.addEventListener("keydown", onKey);
    $(".wclose", d).onclick = close;
    d.addEventListener("mousedown", (e) => { if (e.target === d) close(); });
    modalClose.set(d, close); modalPage.set(d, location.hash);
    return { el: d, close };
  }
  function confirmBox(message, { title = "Confirm", ok = "OK", danger = false, validate = null } = {}) {
    return new Promise((resolve) => {
      let answered = false;
      const m = modal(title, `<div class="confirm-msg">${message}</div>`, // 3.59: a div, so a message may hold a block (a warning box)
        `<button type="button" class="btn" data-no>Cancel</button><button type="button" class="btn primary${danger ? " danger-fill" : ""}" data-yes>${esc(ok)}</button>`,
        { onClose: () => { if (!answered) resolve(false); } });
      $("[data-no]", m.el).onclick = () => m.close();
      $("[data-yes]", m.el).onclick = () => { if (validate && !validate(m.el)) return; answered = true; resolve(true); m.close(); };
      $("[data-yes]", m.el).focus();
    });
  }

  // Amount in words, voucher style: "PESOS ONE THOUSAND TWO HUNDRED AND 50/100 ONLY" (unit "TAKA" for BDT).
  function words(amount, unit = "PESOS") {
    if (S.hideMoney) return "•••••";
    const ones = ["", "ONE", "TWO", "THREE", "FOUR", "FIVE", "SIX", "SEVEN", "EIGHT", "NINE", "TEN", "ELEVEN", "TWELVE", "THIRTEEN", "FOURTEEN", "FIFTEEN", "SIXTEEN", "SEVENTEEN", "EIGHTEEN", "NINETEEN"];
    const tens = ["", "", "TWENTY", "THIRTY", "FORTY", "FIFTY", "SIXTY", "SEVENTY", "EIGHTY", "NINETY"];
    const under1000 = (n) => {
      const out = [];
      if (n >= 100) { out.push(ones[Math.floor(n / 100)], "HUNDRED"); n %= 100; }
      if (n >= 20) { out.push(tens[Math.floor(n / 10)] + (n % 10 ? "-" + ones[n % 10] : "")); }
      else if (n > 0) out.push(ones[n]);
      return out.join(" ");
    };
    const total = Math.round(Math.abs(Number(amount || 0)) * 100);
    let whole = Math.floor(total / 100);
    const cents = total % 100;
    if (whole === 0) return `${unit} ZERO${cents ? ` AND ${pad(cents)}/100` : ""} ONLY`;
    const scales = ["", "THOUSAND", "MILLION", "BILLION"];
    const parts = [];
    for (let i = 0; whole > 0; i++, whole = Math.floor(whole / 1000)) {
      const chunk = whole % 1000;
      if (chunk) parts.unshift(under1000(chunk) + (scales[i] ? " " + scales[i] : ""));
    }
    return `${unit} ${parts.join(" ")}${cents ? ` AND ${pad(cents)}/100` : ""} ONLY`;
  }

  // ---------- libraries loaded when needed (2.5) ----------
  // The barcode maker (bwip-js, 1.1 MB) loads once the first page is up and the browser is idle (3.35: no longer with
  // the page, so the first page comes sooner); a print or a barcode wanted before then waits for it. The code reader
  // (ZXing) loads the first time something is scanned or read from a photo without the phone's own barcode reader.
  const LIBS = { bwip: ["vendor/bwip-js-min.js", "bwipjs"], zxing: ["vendor/zxing.min.js", "ZXing"], jsqr: ["vendor/jsqr.js", "jsQR"], // 3.78.3: jsQR reads QR codes well on iPhone
    h2c: ["vendor/html2canvas.min.js", "html2canvas"], jspdf: ["vendor/jspdf.umd.min.js", "jspdf"] }; // 3.99.20: Download PDF
  const libs = {};
  function need(name) {
    const [src, global] = LIBS[name];
    if (window[global]) return Promise.resolve(window[global]);
    return (libs[name] ||= new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = src; s.async = true;
      s.onload = () => (window[global] ? resolve(window[global]) : reject(new Error(`Could not start ${src}.`)));
      s.onerror = () => { delete libs[name]; s.remove(); reject(new Error("Could not load this page. Check your internet, then try again.")); };
      document.head.appendChild(s);
    }));
  }
  const whenIdle = (f) => (window.requestIdleCallback ? requestIdleCallback(f, { timeout: 4000 }) : setTimeout(f, 1500));
  if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
  // 3.99.730: a few seconds after the start, so it never competes with the first page (a print before that loads it at once)
  addEventListener("load", () => setTimeout(() => whenIdle(() => need("bwip").catch(() => {})), 6000), { once: true });

  // ---------- Enter goes to the next box (2.6.2) ----------
  // On a computer, Enter in a box of a form moves to the next box, like a spreadsheet, instead of saving the form;
  // in the last box it saves as before. Boxes with their own Enter (the E-Bill table, search, chat) keep it.
  // 3.99.569: ON WINDOWS every box goes on: the boxes of a form, a popup and the QC test page ([data-enter]), tick boxes
  // and notes too (Shift+Enter: a new line in a note); after the last box Enter goes to the Save button, and Enter there saves.
  // A small form (sign in, search, a message: 1 or 2 boxes) is sent by Enter in its last box, as before.
  const WIN = !!window.EOApp?.windows || /Windows NT/i.test(navigator.userAgent);
  const BOX = "input:not([type=submit]):not([type=button]):not([type=checkbox]):not([type=radio]):not([type=file]), select";
  const WIN_BOX = "input:not([type=submit]):not([type=button]):not([type=reset]):not([type=image]):not([type=file]), select, textarea";
  const canType = (x) => !x.matches(":disabled") && !x.readOnly && x.type !== "hidden" && x.type !== "file" && x.tabIndex >= 0 && x.getClientRects().length > 0;
  function winNext(e, t) {
    if (t.tagName === "TEXTAREA" && e.shiftKey) return; // a new line
    const box = t.closest("form, .modal .window, [data-enter]");
    if (!box || t.closest("[data-own-enter]")) return;
    const radio = (x) => { // one stop for a group of round choices: the one in use, the chosen one or the first
      if (t.type === "radio" && t.name === x.name) return t;
      const q = `input[type=radio][name="${CSS.escape(x.name)}"]`;
      return $(`${q}:checked`, box) || $(q, box);
    };
    const boxes = $$(WIN_BOX, box).filter((x) => canType(x) && (x.type !== "radio" || !x.name || radio(x) === x));
    const i = boxes.indexOf(t);
    if (i < 0) return;
    if (boxes.length < 3 && (i === boxes.length - 1 || t.tagName === "TEXTAREA")) return; // a small form (sign in, search, a message): Enter sends it
    let next = boxes[i + 1];
    if (!next) { // after the last box: the Save button
      const ok = (b) => !b.disabled && b.getClientRects().length > 0;
      next = $$("button[type=submit]", box).find(ok) || $$(".wfoot button.btn.primary", box).find(ok) || $$("button.btn.primary", box).find(ok);
      if (!next) return;
    }
    e.preventDefault();
    next.focus();
    if (next.tagName === "INPUT" && next.select && next.type !== "checkbox" && next.type !== "radio") try { next.select(); } catch (_) {}
  }
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Enter" || e.defaultPrevented || e.ctrlKey || e.altKey || e.metaKey || e.isComposing) return;
    const t = e.target;
    if (!t.matches) return;
    if (WIN) { if (t.matches(WIN_BOX)) winNext(e, t); return; }
    if (e.shiftKey || !t.matches(BOX)) return;
    const form = t.closest("#main form");
    if (!form) return;
    const boxes = $$("input, select, textarea, button[type=submit]", form)
      .filter((x) => !x.disabled && !x.readOnly && x.type !== "hidden" && x.type !== "file" && x.offsetParent !== null);
    const next = boxes[boxes.indexOf(t) + 1];
    if (!next || next.type === "submit") return;
    e.preventDefault();
    next.focus();
    if (next.tagName === "INPUT" && next.select) try { next.select(); } catch (_) {}
  });

  // ---------- PDF417 and QR ----------
  // Before the barcode maker has loaded, a canvas is drawn as soon as it is there, and a picture address is a mark
  // ("bc:pdf417:…" or "bc:qrcode:…") that the print preview turns into the barcode (fillCodes).
  const codeMark = (kind, text) => { need("bwip").catch(() => {}); return `bc:${kind}:${encodeURIComponent(text)}`; };
  function drawPdf417(canvas, text) {
    if (!window.bwipjs) { need("bwip").then(() => drawPdf417(canvas, text), () => {}); return true; }
    try {
      window.bwipjs.toCanvas(canvas, { bcid: "pdf417", text, scale: 2, height: 10, columns: 6, padding: 4, backgroundcolor: "FFFFFF" });
      return true;
    } catch (e) {
      console.error(e);
      return false;
    }
  }
  function pdf417DataUrl(text) {
    if (/^EOID-[\d-]+$/.test(text)) text = eoShort(text); // the barcode reads as the number printed beside it
    if (!window.bwipjs) return codeMark("pdf417", text);
    const c = document.createElement("canvas");
    return drawPdf417(c, text) ? c.toDataURL("image/png") : "";
  }
  // 3.41: every code a box label or a paper can carry: QR, PDF417, Data Matrix, Aztec and the line barcodes (Code 128 …)
  const ZX_FORMATS = ["QR_CODE", "PDF_417", "DATA_MATRIX", "AZTEC", "CODE_128", "CODE_39", "CODE_93", "EAN_13", "EAN_8", "UPC_A", "UPC_E", "ITF", "CODABAR"];
  const zxFormats = (Z) => ZX_FORMATS.map((f) => Z.BarcodeFormat[f]).filter((f) => f !== undefined);
  function decodeCanvas(canvas) { // needs the code reader loaded first: await need("zxing")
    const Z = window.ZXing;
    const hints = new Map([[Z.DecodeHintType.TRY_HARDER, true], [Z.DecodeHintType.POSSIBLE_FORMATS, zxFormats(Z)]]);
    const bmp = new Z.BinaryBitmap(new Z.HybridBinarizer(new Z.HTMLCanvasElementLuminanceSource(canvas)));
    const r = new Z.MultiFormatReader(); r.setHints(hints);
    return r.decode(bmp).getText();
  }
  // 3.99.481: a QR code is made once and kept (the same QR on a page opened again is copied, not made again)
  const QR_KEEP = new Map(), QR_URL = new Map();
  const qrKeep = (m, k, v) => { m.set(k, v); if (m.size > 120) m.delete(m.keys().next().value); return v; };
  function drawQr(canvas, text) {
    if (!window.bwipjs) { need("bwip").then(() => drawQr(canvas, text), () => {}); return true; }
    try {
      const px = QR_KEEP.get(text);
      if (px) { canvas.width = px.width; canvas.height = px.height; canvas.getContext("2d").putImageData(px, 0, 0); return true; }
      window.bwipjs.toCanvas(canvas, { bcid: "qrcode", text, scale: 4, padding: 2, backgroundcolor: "FFFFFF" });
      if (canvas.width && canvas.height) qrKeep(QR_KEEP, text, canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height));
      return true;
    } catch (e) { console.error(e); return false; }
  }
  function qrDataUrl(text) {
    if (!window.bwipjs) return codeMark("qrcode", text);
    if (QR_URL.has(text)) return QR_URL.get(text);
    const c = document.createElement("canvas"); return drawQr(c, text) ? qrKeep(QR_URL, text, c.toDataURL("image/png")) : "";
  }
  const fillCodes = (html) => html.replace(/bc:(pdf417|qrcode):([^"'\s<>]*)/g, (_, kind, t) => (kind === "pdf417" ? pdf417DataUrl : qrDataUrl)(decodeURIComponent(t)));
  // 3.35: the phone's own barcode reader (Chrome on Android and on a Mac) reads a QR code or a PDF417 at once, also a
  // small or dense one; without it (Windows, iPhone) ZXing reads the code. null: there is none.
  let nativeFormats = null;
  async function nativeReader() {
    if (!nativeFormats) {
      const want = ["qr_code", "pdf417", "data_matrix", "aztec", "code_128", "code_39", "code_93", "ean_13", "ean_8", "upc_a", "upc_e", "itf", "codabar"];
      try { nativeFormats = "BarcodeDetector" in window ? (await window.BarcodeDetector.getSupportedFormats()).filter((f) => want.includes(f)) : []; }
      catch (_) { nativeFormats = []; }
    }
    // the phone's reader is used when it reads QR codes and PDF417 (3.41: and every other code it knows too)
    return nativeFormats.includes("qr_code") && nativeFormats.includes("pdf417") ? new window.BarcodeDetector({ formats: nativeFormats }) : null;
  }
  // Try the image as-is and rotated, with a white quiet zone around it.
  async function decodeImageFile(file) {
    const det = await nativeReader();
    if (det) {
      try {
        const bmp = await createImageBitmap(file);
        try { const [code] = await det.detect(bmp); if (code?.rawValue) return code.rawValue; } finally { bmp.close?.(); }
      } catch (_) { /* ZXing tries next */ }
    }
    const [jq] = await Promise.all([need("jsqr").catch(() => null), need("zxing")]);
    const url = URL.createObjectURL(file);
    try {
      const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error("That file is not an image the browser can read.")); i.src = url; });
      const maxSide = 1800;
      const k = Math.min(1, maxSide / Math.max(img.width, img.height));
      const w = Math.round(img.width * k), h = Math.round(img.height * k), m = 20;
      for (const rot of [0, 90, 180, 270]) {
        const c = document.createElement("canvas");
        const side = rot % 180 === 0;
        c.width = (side ? w : h) + m * 2; c.height = (side ? h : w) + m * 2;
        const g = c.getContext("2d");
        g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height);
        g.translate(c.width / 2, c.height / 2); g.rotate((rot * Math.PI) / 180);
        g.drawImage(img, -w / 2, -h / 2, w, h);
        if (jq) { try { const r = jq(g.getImageData(0, 0, c.width, c.height).data, c.width, c.height, { inversionAttempts: "attemptBoth" }); if (r?.data) return r.data; } catch (_) { /* ZXing next */ } }
        try { return decodeCanvas(c); } catch (_) { /* try next orientation */ }
      }
      // 3.99.22: a small PDF417 in a big photo: the middle of the photo at its full size (more pixels for the thin bars)
      if (k < 1) for (const part of [0.6, 0.4]) {
        const cw = Math.round(img.width * part), ch = Math.round(img.height * part), kk = Math.min(1, 2400 / Math.max(cw, ch));
        const c = document.createElement("canvas"); c.width = Math.round(cw * kk) + m * 2; c.height = Math.round(ch * kk) + m * 2;
        const g = c.getContext("2d"); g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height);
        g.drawImage(img, Math.round((img.width - cw) / 2), Math.round((img.height - ch) / 2), cw, ch, m, m, c.width - m * 2, c.height - m * 2);
        try { return decodeCanvas(c); } catch (_) { /* a smaller middle next */ }
      }
      throw new Error("No QR code or barcode found in that image. Try a sharper photo, taken from the front.");
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  // ---------- smaller uploads (2.2.2) ----------
  // Every uploaded or scanned picture is made smaller before it is saved: storage is used less and files open faster,
  // while a printed page stays clear. A photo keeps about 1.2 million pixels, a profile picture about 0.5. It is saved as JPEG on
  // white, or, for a clean PNG scan that JPEG would not make smaller, as a smaller PNG. Other files are kept as they are,
  // and so is a picture that is already small or would not get smaller. A PDF: see slimPdf.
  // 3.99.858: every document (a receipt, a bank slip, an ID, a signed form) is saved in COLOUR, with about 2.4 million pixels:
  // sharp on an A4 page (from 3.99.725 to 3.99.857 it was saved in shades of grey; those files stay grey).
  const SLIM = { doc: 2.4e6, photo: 1.2e6, avatar: 0.5e6, logo: 0.4e6 };
  async function openPdf(data) {
    const lib = await import("./vendor/pdfjs-4.10.38/pdf.min.mjs");
    lib.GlobalWorkerOptions.workerSrc = new URL("./vendor/pdfjs-4.10.38/pdf.worker.min.mjs", document.baseURI).href;
    return lib.getDocument({ data, isEvalSupported: false });
  }
  // 3.99.795: a SCANNED PDF (only pictures of pages) is made smaller, page by page, like a picture. A PDF with real text, a
  // form, a password or a digital signature is never touched: it is small and sharp already, and its signature stays good.
  async function slimPdf(file, doc) {
    if (file.size < 400 * 1024 || file.size > 50 * 1048576) return file;
    let task;
    try {
      const data = await file.arrayBuffer();
      if (/\/ByteRange|\/Encrypt|\/AcroForm/.test(new TextDecoder("latin1").decode(data))) return file;
      task = await openPdf(data);
      const pdf = await task.promise, n = pdf.numPages;
      if (n > 40 || file.size / n < 200 * 1024) return file;
      const pages = [];
      for (let i = 1; i <= n; i++) {
        const page = await pdf.getPage(i);
        if ((await page.getTextContent()).items.some((t) => String(t.str || "").trim())) return file;
        pages.push(page);
      }
      const { jsPDF } = await need("jspdf");
      let out = null;
      for (const page of pages) {
        const one = page.getViewport({ scale: 1 }), vp = page.getViewport({ scale: Math.sqrt((doc ? SLIM.doc : SLIM.photo) / (one.width * one.height)) });
        const c = document.createElement("canvas"); c.width = Math.round(vp.width); c.height = Math.round(vp.height);
        const g = c.getContext("2d");
        g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height);
        await page.render({ canvasContext: g, viewport: vp }).promise;
        const size = [one.width, one.height], way = one.width > one.height ? "landscape" : "portrait";
        if (out) out.addPage(size, way); else out = new jsPDF({ unit: "pt", format: size, orientation: way });
        out.addImage(c.toDataURL("image/jpeg", 0.82), "JPEG", 0, 0, one.width, one.height);
        c.width = c.height = 0; // the memory is free for the next page
      }
      const small = out.output("blob");
      return small.size < file.size * 0.8 ? new File([small], file.name || "File.pdf", { type: "application/pdf", lastModified: Date.now() }) : file;
    } catch (_) {
      return file; // a PDF that cannot be read here is saved as it is
    } finally {
      task?.destroy?.();
    }
  }
  async function slimFile(file, kind = "doc") {
    if (file && /pdf/i.test(file.type || "")) return slimPdf(file, !["photo", "avatar", "logo"].includes(kind));
    if (!file || !/^image\/(jpeg|png|webp|bmp)$/i.test(file.type || "")) return file;
    if (!SLIM[kind]) kind = "doc"; // receipt, color: the older names of a document
    if (file.size < 300 * 1024) return file;
    const url = URL.createObjectURL(file);
    try {
      const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = url; });
      const w = img.naturalWidth, h = img.naturalHeight;
      if (!w || !h) return file;
      const k = Math.min(1, Math.sqrt(SLIM[kind] / (w * h)));
      if (kind !== "doc" && k === 1 && /jpeg/i.test(file.type) && file.size <= 1.5 * 1048576) return file; // small enough already
      const c = document.createElement("canvas");
      c.width = Math.max(1, Math.round(w * k)); c.height = Math.max(1, Math.round(h * k));
      const g = c.getContext("2d");
      if (kind !== "logo") { g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height); } // a logo keeps its clear background
      g.imageSmoothingQuality = "high";
      g.drawImage(img, 0, 0, c.width, c.height);
      const encode = (type, q) => new Promise((res) => c.toBlob(res, type, q));
      let best = kind === "logo" ? null : await encode("image/jpeg", 0.82);
      // a PNG picture (a clean scan) stays a PNG when that file is smaller (3.35: also when it keeps its size)
      if (/png/i.test(file.type)) { const png = await encode("image/png"); if (png && (!best || png.size < best.size)) best = png; }
      if (!best || best.size >= file.size) return file;
      const ext = best.type === "image/png" ? ".png" : ".jpg";
      return new File([best], (file.name || "Picture").replace(/\.[^.]*$/, "") + ext, { type: best.type, lastModified: Date.now() });
    } catch (_) {
      return file; // a picture the browser cannot read is saved as it is
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  // ---------- company header (every page) ----------
  // Built-in company logo (an uploaded logo under Company Logo replaces the built-in one).
  const DEFAULT_LOGO = "brand/logo.jpg?v=4";
  const UI_LOGO = "brand/logo-ui.webp?v=4";
  const smallLogos = new Set(["login-logo", "hero-logo", "drawer-logo", "lg-logo", "cx-logo"]);
  S.logoUrl = DEFAULT_LOGO;
  const publicUrl = (bucket, path) => path ? sb.storage.from(bucket).getPublicUrl(path).data.publicUrl : "";
  async function loadBranding() {
    try {
      const { data } = await sb.from("company_settings").select("logo_path").eq("id", 1).maybeSingle();
      S.logoUrl = data?.logo_path ? publicUrl("branding", data.logo_path) : DEFAULT_LOGO;
    } catch (_) { S.logoUrl = DEFAULT_LOGO; }
    // a page drawn before the logo was known shows it now
    if (S.logoUrl !== DEFAULT_LOGO) $$(`img[src="${DEFAULT_LOGO}"], img[src="${UI_LOGO}"]`).forEach((im) => { if (!im.closest(".boot")) im.src = S.logoUrl; });
  }
  const logoHtml = (cls = "co-logo") => S.logoUrl
    ? `<img class="${cls}" src="${esc(S.logoUrl === DEFAULT_LOGO && smallLogos.has(cls) ? UI_LOGO : S.logoUrl)}" alt="${esc(C.company.name)} logo">`
    : `<span class="${cls} co-logo-fallback" aria-hidden="true">EO</span>`;

  // ---------- new versions ----------
  // version.json (never kept in the browser) names the version on the server. When it is not the version of this page,
  // a bar offers Update now, and the next page change loads the new version (nothing typed is lost that way).
  let newBuild = "";
  const reloadedFor = (v) => { try { if (v) sessionStorage.setItem("eo-build", v); return sessionStorage.getItem("eo-build"); } catch (_) { return ""; } };
  async function checkVersion() {
    try {
      const r = await fetch("version.json?t=" + Date.now(), { cache: "no-store" });
      if (!r.ok) return;
      const v = String((await r.json()).version || "");
      if (!v || v === BUILD || v === newBuild) return;
      newBuild = v;
      // 2.7: the update is offered in the profile menu (a dot on the profile button shows it is there)
      const pop = $("#userPop");
      if (pop && !$("#upUpdate")) { $(".pop-head", pop).insertAdjacentHTML("afterend", updateItem()); bindUpdate(); }
    } catch (_) { /* offline: checked again later */ }
  }
  const updateItem = () => `<button type="button" id="upUpdate" class="up-update">${ic("install")} Update to version ${esc(newBuild)}<small>A new version is ready</small></button>`;
  function bindUpdate() {
    if ($("#tbUser")) $("#tbUser").classList.toggle("has-update", !!newBuild);
    if ($("#upUpdate")) $("#upUpdate").onclick = () => { reloadedFor(newBuild); location.reload(); };
  }
  setTimeout(checkVersion, 4000);
  setInterval(checkVersion, 5 * 60 * 1000);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) checkVersion(); });
  // the next page change loads the new version (once: if the server still sends this one, the bar stays)
  window.addEventListener("hashchange", () => { if (newBuild && reloadedFor() !== newBuild) { reloadedFor(newBuild); location.reload(); } });

  // ---------- sign in, create account, email codes ----------
  // Sign out of this device only; the same account stays signed in on the user's other phones and computers.
  const signOut = () => sb.auth.signOut({ scope: "local" });
  // 3.99.887: a login that was open before on this device asks the questions of the start together with its profile, not one
  // after the other. Only a good answer is used; for any other one the gate asks again by itself.
  const early = { id: "", at: 0, q: {} };
  const wasActive = (id) => { try { const [who, role] = (localStorage.getItem("eo.open") || "").split(" "); return who === id ? role || "staff" : ""; } catch { return ""; } };
  const markActive = (id, role) => { try { if (id) localStorage.setItem("eo.open", `${id} ${role}`); else localStorage.removeItem("eo.open"); } catch { /* private window */ } };
  function askEarly(uid) {
    early.id = uid; early.at = Date.now(); early.q = {};
    const role = wasActive(uid);
    if (!role) return;
    const ask = (name, p) => { early.q[name] = Promise.resolve(p).then((r) => (r.error ? null : r), () => null); };
    ask("legal", sb.rpc("legal_ok"));
    if (role === "admin") ask("main", sb.rpc("is_main_director"));
    else { ask("workday", sb.rpc("my_workday")); if (["staff", "coadmin"].includes(role)) { ask("requests", sb.rpc("my_requests")); ask("budget", sb.rpc("budget_open")); } }
    const dev = window.EO.deviceAsk?.(); if (dev) ask("device", dev);
  }
  // the early answer of one question (used one time, within a minute), or null
  const earlyOf = async (name) => { const q = early.id === S.session?.user.id && Date.now() - early.at < 60000 && early.q[name]; delete early.q[name]; return (q && (await q)) || null; };
  async function loadProfile() {
    S.employee = null; S.empId = ""; S.dayOff = null; S.workday = null; S.daysOff = null; offAt = 0;
    if (!S.session) { S.profile = null; S.hideMoney = false; staffMark(null); return; }
    // 3.99.730: the employee record and the middle names are asked together with the profile, not after it
    const uid = S.session.user.id;
    askEarly(uid);
    const later = Promise.all([
      sb.from("employees").select("id, position, employee_no, status").eq("profile_id", uid).limit(1).maybeSingle().then((r) => r.data, () => null), // 3.99.234: the Director too
      loadMiddleNames() // 3.99.71: the middle names (FIRST MIDDLE LAST everywhere); 3.99.701: for every login
    ]);
    const { data, error } = await sb.from("profiles").select("*").eq("id", uid).maybeSingle();
    if (error) fail(error, "Could not load your profile");
    S.profile = data;
    if (!error) markActive(data?.status === "active" ? uid : "", data?.role);
    // 3.99.522: an active login: the device check and the agreements are asked now, together with the next questions
    // (deviceGate / legalGate use these answers, so the portal opens one or two waits sooner)
    if (data?.status === "active") { window.EO.deviceGate?.()?.catch(() => {}); window.EO.legalWarm?.(); }
    // 2.2: the main Director (one account only) edits a customer's details; the job position shown with the user's
    // name (the Director is shown as Director). 3.0: both asked at the same time.
    // 3.99.747: the requests this employee may approve (SQL 316; Settings > Login & Access)
    const [md, [emp], rq, bo] = await Promise.all([
      data && data.role === "admin" && data.status === "active" ? earlyOf("main").then((r) => r || sb.rpc("is_main_director")).then((r) => r.data, () => false) : false,
      later,
      data && ["staff", "coadmin"].includes(data.role) && data.status === "active" ? earlyOf("requests").then((r) => r || sb.rpc("my_requests")).then((r) => r.data, () => null) : null,
      data && ["staff", "coadmin"].includes(data.role) && data.status === "active" ? earlyOf("budget").then((r) => r || sb.rpc("budget_open")).then((r) => r.data, () => false) : false // 3.99.822: an office employee (SQL 339)
    ]);
    S.requestKinds = Array.isArray(rq?.kinds) ? rq.kinds : [];
    if (data && emp) { S.employee = emp; S.empId = emp.id || ""; }
    S.mainDirector = md === true; S.budgetOpen = bo === true; S.position = (data && emp?.position) || "";
    try { if (data && sessionStorage.getItem("eoAskPasskey") === "1") { sessionStorage.removeItem("eoAskPasskey"); setTimeout(askPasskey, 2500); } } catch (_) {}
    // 3.63: a staff login sees amounts only with "13 See Balances & History"; the screen carries the login's name (against screenshots)
    S.hideMoney = !!data && !["admin", "coadmin"].includes(data.role) && !data.modules?.includes("money");
    S.hideMoneyBase = S.hideMoney;
    staffMark(data);
  }
  // 3.99.743: a much softer mark (asked by EMON HASAN: the many lines made the work hard to read): small and light,
  // with the employee no.
  function staffMark(p) {
    let el = document.getElementById("staffWm");
    if (!p || p.role === "admin") { el?.remove(); return; }
    const t = [p.full_name || p.email || "", S.employee?.employee_no, mdy(isoToday())].filter(Boolean).join(" · ").toUpperCase();
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="460" height="230"><text x="230" y="115" text-anchor="middle" transform="rotate(-20 230 115)" font-family="Arial" font-size="13" font-weight="700" fill="#1d4fb0" fill-opacity=".022">${t.replace(/[&<>"]/g, "")}</text></svg>`;
    if (!el) { el = document.createElement("div"); el.id = "staffWm"; el.setAttribute("aria-hidden", "true"); document.body.appendChild(el); }
    el.style.backgroundImage = `url("data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}")`;
  }
  const authRedirect = () => location.origin + location.pathname;
  function authFrame(title, inner) {
    closePreview();
    window.EO.closeChat?.();
    $$(".modal").forEach((x) => modalClose.get(x)?.());
    $$(".chat-panel, .modal").forEach((x) => x.remove());
    app.innerHTML = `
      <div class="login">
        <div class="login-card window">
          <div class="wtitle">${esc(APP)} — ${esc(title)}</div>
          ${inner}
        </div>
        <div class="login-below"><div class="lb-row"><a href="#contact" class="verify-link contact-link">${ic("mail")} Contact Us</a><a href="#verify" class="verify-link">${ic("shield")} Verify a Record</a></div><small class="legal-links"><a href="/privacy" target="_blank" rel="noopener">Privacy Policy</a> · <a href="/delete-account" target="_blank" rel="noopener">Delete Account</a> · <span>Version ${VERSION}</span></small></div>
      </div>`;
  }
  const brandBlock = () => `<div class="brand">${logoHtml("login-logo")}<div><b>${esc(APP)}</b></div></div>`;
  const pwField = (id, label, auto) => `<label class="fl" for="${id}">${label}</label>
    <div class="pw"><input type="password" id="${id}" autocomplete="${auto}" minlength="${auto === "new-password" ? 8 : 6}" required><button type="button" class="pw-eye" data-eye="${id}" aria-label="Show password">${ic("eye")}</button></div>`;
  // SQL 290: a new password: 8 characters or more and not one of the first a robot tries ("" = good)
  const weakPassword = (p) => {
    const x = String(p || "").toLowerCase();
    if (x.length < 8) return "Use a password of at least 8 characters.";
    if (/^\d+$/.test(x)) return "Use letters too, not only numbers.";
    if (new Set(x).size < 4 || /^(password|passw0rd|qwerty|abcdef|iloveyou|welcome|admin|emon(hasan|overruns)?)[\d!@#$%.]*$/.test(x)) return "This password is too easy to guess. Choose another one.";
    return "";
  };
  function bindEyes(root = document) {
    $$("[data-eye]", root).forEach((b) => (b.onclick = () => { const i = $("#" + b.dataset.eye); i.type = i.type === "password" ? "text" : "password"; b.classList.toggle("on", i.type === "text"); }));
  }
  // Disable a form while it works and show a spinner on its main button.
  function setBusy(form, on, label) {
    $$("button", form).forEach((b) => (b.disabled = on));
    const sub = $("button[type=submit]", form);
    if (!sub) return;
    if (on) { sub.dataset.label = sub.textContent; sub.innerHTML = `<span class="spin sm light"></span> ${esc(label || "Please wait")}`; }
    else if (sub.dataset.label) sub.textContent = sub.dataset.label;
  }
  function cooldown(btn, secs) {
    if (!btn) return;
    const label = btn.dataset.label || btn.textContent;
    btn.dataset.label = label;
    let n = secs;
    btn.disabled = true;
    const tm = setInterval(tick, 1000);
    function tick() {
      if (!document.body.contains(btn)) return clearInterval(tm);
      if (n <= 0) { clearInterval(tm); btn.disabled = false; btn.textContent = label; return; }
      btn.textContent = `${label} (${n--}s)`;
    }
    tick();
  }
  // 3.99.809: THE DASHES OF A NUMBER ARE OPTIONAL (asked by EMON HASAN): EOID20260006, eoid 2026 0006 and EOID-2026-0006 are
  // the same number at Sign In, in every search and in Verification. tests/numbers.test.mjs
  // <numbers>
  const bareNo = (v) => String(v || "").toUpperCase().replace(/[\s-]/g, "");
  // letters, then 5 digits or more; with a space after the letters only when a year follows ("ANA 0917…" is a name and a phone no)
  const isNo = (v) => /^\s*[A-Z]{1,6}(\s*-[\s-]*|\s+(?=20)|(?=\d))\d[\d\s-]*$/i.test(v || "") && /\d{5}$/.test(bareNo(v));
  const NO_YEAR = /^(EOID|PRJ|CR|QC|RI|RES|SB|SSB|EOE|ORDER)$/, NO_MONTH = /^(INV|PAY|CV|INS|PO|OR|CO|CHG|BR|LOT|PP|PS|RN|SE|SP)$/;
  // 3.99.932: AN EOID IS SHOWN WITH FOUR DIGITS AGAIN (EMON HASAN): EOID-2026-0001, as it is saved. From 3.99.903 to 3.99.931 it was
  // shown and printed as EOID-2026-01: that form, typed, scanned or written in a text, is still the same person (eoShort: what is shown,
  // recNo: what is asked; the name eoShort stays because many pages use it).
  const EO_TWO = /\bEOID([-\u2011]?)(20\d\d)\1(?!0+(?!\d))(\d{2,3})(?!\d)/g;
  // 3.99.917: EVERY DOCUMENT NUMBER STARTS WITH THREE LETTERS (EMON HASAN): a withdrawal saved as SP-202701-001 is shown and printed as
  // WDL-202701-001 (a PS- salary already has its PSL- code). The saved numbers stay, so signed papers and their barcodes stay valid
  const SP_NO = /\bSP-(20\d\d(?:0[1-9]|1[0-2])-\d{3,})(?!\d)/g;
  // 3.99.913: the words of the salary account in the notes and answers of the server, which still say payslip
  const salaryWords = (t) => (/payslip|salary paid|left in your salary account/i.test(t || "") ? String(t).replace(/^Payslip (\S+) issued/, "Salary Credit $1 is in your account").replace(/^Salary paid - /, "Salary withdrawal - ").replace(/ \(unpaid until it is paid\)/, "").replace(/ paid on payslip /, " withdrawn from salary ").replace(/ still unpaid\)/, " due)").replace(/(PHP [\d,.]+) left in your salary account/, "Account Balance $1").replace(/ \(paid in full\)/, "").replace(/\bsalary payslip/gi, "salary").replace(/\bpayslip/gi, (w) => (w[0] === "P" ? "Salary" : "salary")) : t || "");
  const eoShort = (v) => { const t = String(v ?? ""); return (t.includes("EOID") ? t.replace(EO_TWO, (_, d, y, n) => `EOID${d}${y}${d}${n.padStart(4, "0")}`) : t).replace(SP_NO, "WDL-$1"); };
  // is this EOID what was typed (b: without dashes)? "01" is only 01, not 0100 to 0199; fewer or more digits: the first part of a number
  const eoidTwo = (v) => bareNo(v).replace(/^(EOID20\d\d)0+(?=\d\d)/, "$1"); // EOID-2026-0001: EOID202601
  const eoidLike = (c, b) => eoidTwo(c).startsWith(b) || (!/^EOID\d{4}(?!00)\d\d$/.test(b) && bareNo(c).startsWith(b));
  // a typed number the way it is saved, with its dashes; anything else (a name, an email, a QR text) stays as it was typed
  function recNo(v) {
    const t = String(v || "").trim(), b = bareNo(t);
    const lt = /^LT(\d{11,})([0-9A-F]{4})$/.exec(b); if (lt && /^LT[\s\dA-F-]+$/i.test(t)) return `LT-${lt[1]}-${lt[2]}`;
    const shop = /^(DSR)?SHOP(\d+)(20\d{6})$/.exec(b); if (shop && isNo(t.replace(/^\s*DSR[\s-]*/i, ""))) return `${shop[1] ? "DSR-" : ""}SHOP${shop[1] ? "" : "-"}${shop[2]}-${shop[3]}`;
    if (!isNo(t)) return t;
    const [, l, d] = /^([A-Z]+)(\d+)$/.exec(b);
    if (l === "EOID" && /^20\d{3,}$/.test(d) && +d.slice(4)) return `EOID-${d.slice(0, 4)}-${String(+d.slice(4)).padStart(4, "0")}`;
    if (l === "WDL" && /^20\d\d(0[1-9]|1[0-2])\d{3,}$/.test(d)) return `SP-${d.slice(0, 6)}-${d.slice(6)}`;
    if (NO_YEAR.test(l) && /^20\d{6,}$/.test(d)) return `${l}-${d.slice(0, 4)}-${d.slice(4)}`;
    if (NO_MONTH.test(l) && /^20\d\d(0[1-9]|1[0-2])\d{3,}$/.test(d)) return `${l}-${d.slice(0, 6)}-${d.slice(6)}`;
    if (l === "A" && /^20\d{9,}$/.test(d)) return `A-${d.slice(0, 4)}-${d.slice(4, 8)}-${d.slice(8)}`;
    if (/^(BD|MN)$/.test(l) && /^20\d{9,}$/.test(d)) return l + d;
    return t;
  }
  // the other ways the same number may be saved (EO- and account numbers have more than one form)
  function noForms(v) {
    if (!isNo(v)) return [];
    const [, l, d] = /^([A-Z]+)(\d+)$/.exec(bareNo(v)), y = d.slice(0, 4), y20 = /^20\d{6,}$/.test(d);
    if (l === "EOID" || (y20 && NO_YEAR.test(l))) return []; // an EOID is saved in one form
    return [...new Set([`${l}-${d}`, ...(y20 ? [`${l}-${y}-${d.slice(4)}`] : []), ...(y20 && d.length > 8 ? [`${l}-${y}-${d.slice(4, 6)}-${d.slice(6)}`, `${l}-${d.slice(0, 6)}-${d.slice(6)}`] : []), l + d])]
      .filter((x) => x !== String(v).trim().toUpperCase());
  }
  // does one of these texts have what was typed? A number matches with or without its dashes
  function finds(texts, typed) {
    const q = String(typed || "").trim().toUpperCase(), b = bareNo(q), number = /\d/.test(b) && b.length >= 4 && /^[A-Z]*\d+$/.test(b);
    if (!q || (!/^EOID\d{5,}$/.test(b) && texts.join(" ").toUpperCase().includes(q))) return true;
    if (/^EOID\d{5,}$/.test(b)) return texts.some((x) => (String(x || "").toUpperCase().match(/EOID-\d{4}-\d+/g) || [eoidNo(x)]).some((c) => c && eoidLike(c, b)));
    return texts.some((x) => { const e = eoidNo(x); return e.includes(q) || (number && [x, e, eoShort(x), eoidTwo(x), eoidTwo(e)].some((y) => bareNo(y).includes(b))); });
  }
  // the same number for an ilike search on the server: % where a dash may be (the answer is checked again with finds)
  const likeNo = (v) => { const m = isNo(v) && /^([A-Z]+)(\d+)$/.exec(bareNo(v)); if (!m) return v; const [, l, d] = m;
    if (l === "EOID") return `EOID%${d.slice(0, 4)}%${d.slice(4).replace(/^0+/, "")}`; // 01 and 0001
    return `${l}%${/^20\d{4,}$/.test(d) ? [d.slice(0, 4), d.slice(4, 6), d.slice(6, 8), d.slice(8)].filter(Boolean).join("%") : d}`; };
  // </numbers>

  // 3.99.75: passkeys: what this device can do, and the words for a passkey problem
  // 3.99.853: not in the Linux app: that computer has no fingerprint reader, the ID card takes its place
  const PK_OK = () => !!(!window.EOApp?.linux && window.PublicKeyCredential && navigator.credentials && sb.auth.signInWithPasskey);
  const pkMem = { get: (k) => { try { return localStorage.getItem(k); } catch (_) { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch (_) {} } };
  function pkWhy(err) {
    const c = String(err?.code || err?.error_code || ""), m = String(err?.message || err || "");
    if (/passkey_disabled/.test(c + m)) return "Passkeys are not turned on yet. EMON HASAN turns them on in Supabase: Authentication › Passkeys.";
    if (/NotAllowed|abort|cancel|timed out/i.test(c + m + (err?.name || ""))) return "";
    if (!window.EOAndroid && /webauthn_verification_failed/.test(c + m)) return "This passkey no longer works. Sign in with your password, then save a new passkey.";
    if (/credential_not_found/.test(c + m)) return "This passkey is not saved for any account. Sign in with your password, then save a new passkey.";
    if (/credential_exists/.test(c + m)) return "This device already has a passkey for your account.";
    if (/email_not_confirmed/.test(c + m)) return "Your email is not confirmed yet.";
    if (/banned/i.test(m)) return "This account is blocked. Contact EMON HASAN.";
    // 3.99.678: the Android app (3.0) signs passkeys as the app, not as the website: Supabase must allow the app too
    const pkInfo = String(window.EOAndroid?.passkeyInfo?.() || "");
    if (/^off/.test(pkInfo)) return `This phone's Android System WebView (${pkInfo.slice(4) || "old"}) cannot make passkeys. Update "Android System WebView" and "Google Play services" in the Play Store, then try again.`;
    if (window.EOAndroid && /NotSupported|not supported|UnknownError/i.test(c + m + (err?.name || ""))) return "Passkeys need a newer Android System WebView. Update \"Android System WebView\" in the Play Store, then try again.";
    if (window.EOAndroid && /verification|SecurityError|rp ?id|origin|apk-key-hash/i.test(c + m + (err?.name || ""))) return "The app is not allowed for passkeys yet. EMON HASAN adds the app in Supabase › Authentication › Passkeys › Relying Party Origins.";
    if (/SecurityError|rp ?id|origin/i.test(c + m + (err?.name || ""))) {
      const rp = (/RP ID "([^"]+)"/i.exec(m) || [])[1];
      if (!/emonoverruns\.online$/.test(location.hostname)) return "Passkeys work only on www.emonoverruns.online. Open that address and try again.";
      return rp && rp !== "emonoverruns.online" ? `Passkeys are not set up yet. In Supabase, the Relying Party ID is "${rp}". EMON HASAN must change it to emonoverruns.online.`
        : "Passkeys are not set up yet. In Supabase › Authentication › Passkeys, add https://" + location.hostname + " to the Relying Party Origins.";
    }
    const why = c || err?.name || ""; // 3.99.678: the reason code helps to find the problem
    return `Passkey did not work${why ? ` (${why})` : ""}. Use your password.`;
  }
  // 3.99.86: ONE passkey request at a time: a second one cancels the first (its PIN window then signs nobody in) and
  // Windows refuses the second. Pressing the button while the page's own request runs joins that request.
  let pkRun = null;
  function pkSignIn(quiet = false, onFail = (w) => toast(w, true)) {
    if (pkRun) { if (!quiet) { pkRun.quiet = false; pkRun.onFail = onFail; } return pkRun.done; }
    const run = (pkRun = { quiet, onFail });
    run.done = (async () => {
      let res;
      // 3.99.95: never waits for ever (a window that never shows ends after 60 s)
      const ac = new AbortController(), timer = setTimeout(() => ac.abort(), 60000);
      try { res = await sb.auth.signInWithPasskey({ options: { signal: ac.signal } }); } catch (e) { res = { error: e }; }
      clearTimeout(timer);
      const { data, error } = res || {};
      if (!error && data?.session) { pkMem.set("eoPasskey", "1"); toast("Signed in with your passkey. Welcome!"); return true; }
      // 3.99.693: a passkey the server no longer accepts: after the password sign-in, offer to save a new one at once
      if (/webauthn_verification_failed|credential_not_found/.test(String(error?.code || error?.error_code || error?.message || ""))) { pkMem.set("eoPasskey", "0"); pkMem.set("eoPasskeyNo", "0"); }
      if (run.quiet) return false;
      // 3.99.81: a pressed button always says why it did not sign in
      const w = error ? pkWhy(error) : "";
      // 3.99.93: short words saying what to do (the technical reason only in the console)
      if (error) console.warn("passkey:", error.name || error.code, error.message);
      run.onFail(w, true);
      return false;
    })().finally(() => { if (pkRun === run) pkRun = null; });
    return run.done;
  }
  // 3.99.617: FINGERPRINT FOR AUTHORIZATION: the Director touches the reader (a passkey check of the same login); the
  // server then takes an empty password for 2 minutes (SQL 226). Another login's passkey signs that login out at once.
  async function fingerprintCheck() {
    if (!PK_OK()) return { why: "This device has no fingerprint sign-in." };
    if (pkRun) return { why: "A fingerprint window is already open." };
    const me = S.session?.user?.id;
    const ac = new AbortController(), timer = setTimeout(() => ac.abort(), 60000);
    let res;
    try { res = await sb.auth.signInWithPasskey({ options: { signal: ac.signal } }); } catch (e) { res = { error: e }; }
    clearTimeout(timer);
    const { data, error } = res || {};
    if (error || !data?.session) { if (error) console.warn("fingerprint:", error.name || error.code, error.message); return { why: (error && pkWhy(error)) || "No fingerprint used. Touch the reader, or type your password." }; }
    if (data.user?.id !== me) { await sb.auth.signOut({ scope: "local" }).catch(() => {}); location.reload(); return { why: "That fingerprint belongs to another login." }; }
    pkMem.set("eoPasskey", "1");
    return { ok: true };
  }
  const fpButton = (id) => (PK_OK() ? `<button type="button" class="btn fp-btn" id="${id}">${ic("key")} Use Fingerprint</button>` : "");
  // 3.99.742 (SQL 320): wrong passwords are counted by the server: after 3 the login is stopped for a while on this device.
  // stopped: the words to show, or "" (also when the server does not answer or has no SQL 320 yet).
  const stoppedFor = (d) => (d?.blocked ? `Too many wrong passwords. Sign in is stopped here for ${d.minutes} minute${d.minutes === 1 ? "" : "s"}. Use your Face ID or fingerprint, or ask EMON HASAN.` : "");
  const askGuard = async (fn, args) => { await window.EO.placeReady; const r = await Promise.race([sb.rpc(fn, args), new Promise((ok) => setTimeout(ok, 8000))]).catch(() => null); return r?.data || null; };
  const within = (ms, work, late) => Promise.race([work, new Promise((r) => setTimeout(() => r(late), ms))]);
  const loginStopped = async (login) => stoppedFor(await askGuard("login_state", { p_login: login }));
  const triesLeft = (d) => (d?.left ? ` ${d.left} ${d.left === 1 ? "try" : "tries"} left.` : "");
  async function wrongPassword(login) {
    const d = await askGuard("login_failed", { p_login: login, p_name: thisDevice() });
    return { stopped: stoppedFor(d), left: triesLeft(d) };
  }
  const thisDevice = () => window.EO.deviceName?.() || "";
  // Face ID / fingerprint just added on this approved device: the server lets it confirm a stopped login later
  const passkeyKnown = () => sb.rpc("passkey_known").then(() => {}, () => {});
  window.EO.passkeyKnown = passkeyKnown;
  // after a password sign-in: save a passkey on this device? (asked again after 30 days when "Not now")
  async function askPasskey() {
    if (!PK_OK() || pkMem.get("eoPasskey") === "1" || Date.now() - Number(pkMem.get("eoPasskeyNo") || 0) < 30 * 864e5) return;
    const m = modal("Save a Passkey?", `<p>Sign in next time with <b>Face ID, your fingerprint or your phone PIN</b>, with no password to type.</p>`,
      `<button type="button" class="btn" data-no>Not Now</button><button type="button" class="btn primary" data-yes>${ic("key")} Save Passkey</button>`);
    $("[data-no]", m.el).onclick = () => { pkMem.set("eoPasskeyNo", String(Date.now())); m.close(); };
    $("[data-yes]", m.el).onclick = async (e) => {
      e.target.disabled = true;
      const { error } = await sb.auth.registerPasskey();
      if (!error || /credential_exists/.test(String(error.code || error.message))) { pkMem.set("eoPasskey", "1"); if (!error) passkeyKnown(); m.close(); return toast("Passkey saved. Next time sign in with Face ID or your fingerprint."); }
      e.target.disabled = false;
      console.warn("passkey save:", error.name || error.code, error.message);
      const w = pkWhy(error); toast(w || "The passkey was not saved. Try again.", true);
    };
  }

  // 3.99.827: the 3 logos under Sign In: bold white lines with a touch of gold (class g) on a blue tile
  const WAY_ART = {
    finger: '<path d="M12 10a2 2 0 0 0-2 2c0 1.02-.1 2.51-.26 4M14 13.12c0 2.38 0 6.38-1 8.88M17.29 21.02c.12-.6.43-2.3.5-3.02M2 12a10 10 0 0 1 18-6M2 16h.01M21.8 16c.2-2 .131-5.354 0-6M5 19.5C5.5 18 6 15 6 12a6 6 0 0 1 .34-2M8.65 22c.21-.66.45-1.32.57-2"/><path class="g" d="M9 6.8a6 6 0 0 1 9 5.2v2"/>',
    idcard: '<rect x="2" y="4.5" width="20" height="15" rx="2.8"/><circle cx="8" cy="10" r="2.1"/><path d="M4.9 16c.4-1.7 1.6-2.6 3.1-2.6s2.7.9 3.1 2.6"/><path class="g" d="M14.5 10h4M14.5 14h4"/>',
    nfc: '<path d="M4.9 8.7a7 7 0 0 1 0 6.6M8.9 6.6a11.5 11.5 0 0 1 0 10.8M12.8 4.5a16 16 0 0 1 0 15"/><path class="g" d="M16.8 2.4a20.5 20.5 0 0 1 0 19.2"/>',
  };
  const wayArt = (k) => `<svg class="lg-art" viewBox="0 0 24 24" aria-hidden="true">${WAY_ART[k]}</svg>`;
  const wayBtn = (id, icon, label, say) => `<button type="button" class="lg-way" id="${id}" title="${say}" aria-label="${say}"><span class="lg-wic">${wayArt(icon)}</span><b>${label}</b></button>`;
  // the EOID of the last sign in on this device is written in already (only the number on the ID card, never the password)
  const lastLogin = () => { try { return localStorage.getItem("eo.login") || ""; } catch (_) { return ""; } };
  const keepLogin = (no) => { try { if (/^EOID-/i.test(no)) localStorage.setItem("eo.login", no.toUpperCase()); } catch (_) { /* typed next time */ } };
  function renderLogin(mode = "signin", preset = "") {
    preset = preset || lastLogin();
    // 3.99.505: no Create Account: a login is made from the employee ID card
    // 3.99.803: the login and password come first; the fingerprint, the ID card (QR) and the NFC chip are small icons below
    // 3.99.505: SIGN IN with the PASSKEY, the employee ID CARD, or the EOID and password (no username, no Create Account):
    // a login is made from the ID card (the first scan makes the password), after the card's steps are done
    authFrame("Sign In", `<form class="wbody login-form" id="lgForm" novalidate>
      ${brandBlock()}
      <label class="fl" for="lgId">EOID</label>
      <input type="text" id="lgId" autocomplete="username" autocapitalize="characters" spellcheck="false" placeholder="EOID-2026-0001" value="${esc(eoShort(preset))}" required>
      ${pwField("lgPass", "Password", "current-password")}
      <button class="btn primary big" type="submit">Sign In</button>
      <div class="login-links"><button type="button" class="linkbtn" id="toForgot">Forgot Password?</button></div>
      <div class="lg-or"><span>or sign in with</span></div>
      <div class="lg-ways">
        ${PK_OK() ? wayBtn("lgPasskey", "finger", "Fingerprint", "Sign in with your fingerprint, Face ID or phone PIN") : ""}
        ${wayBtn("lgScanId", "idcard", "EOID", "Sign in with the QR code of your EOID card")}
        ${nfcKind() ? wayBtn("lgNfc", "nfc", "NFC", "Sign in with the chip of your ID card") : ""}
      </div>
    </form>`);
    bindEyes();
    if (kickNote) showKick();
    if (linkError) {
      $("#lgForm .brand").insertAdjacentHTML("afterend", `<div class="hint err small" id="lgLinkMsg"><b>${esc(linkError)}</b><br>Sign in below. If your email is not confirmed yet, we email you a new code.</div>`);
      linkError = "";
    }
    $(preset ? "#lgPass" : "#lgId").focus();
    $("#toForgot").onclick = () => renderForgot($("#lgId").value.trim());
    if ($("#lgPasskey")) {
      const pkBtn = $("#lgPasskey"), pkIdle = pkBtn.innerHTML;
      // 3.99.86: while the passkey window is open the button says so and waits (pressing again starts nothing new)
      const pkWait = async (p) => {
        pkBtn.innerHTML = `<span class="lg-wic"><span class="spin sm"></span></span><b>Waiting…</b>`;
        // 3.99.169: say where the passkey window is (on a computer it can open behind the browser)
        const desk = window.EOApp?.windows || !/Mobi|Android|iPhone|iPad/i.test(navigator.userAgent);
        lgSay("info", desk ? "<b>A passkey window is open.</b> Use your PIN, fingerprint or phone in the <b>Windows Security</b> window (it can be behind this window)." : "<b>A passkey window is open.</b> Use Face ID, your fingerprint or your PIN.");
        const ok = await p;
        if (ok && pkBtn.isConnected) { pkBtn.innerHTML = `<span class="lg-wic"><span class="spin sm"></span></span><b>Opening…</b>`; lgSay("ok", "<b>✔ Signed in.</b> Opening…"); }
        if (!ok && pkBtn.isConnected) { pkBtn.innerHTML = pkIdle; if ($("#lgProblem")?.classList.contains("info") && /passkey window is open/.test($("#lgProblem").textContent)) $("#lgProblem").remove(); }
      };
      // 3.99.95: no passkey used (none on this device, the window closed): a short grey line, the password form stays
      const pkNone = (w) => (w ? lgFail(w, true) : lgSay("info", "No passkey used. Sign in with your ID card, or your login and password."));
      pkBtn.onclick = () => {
        if (pkRun) return toast(window.EOApp?.windows ? "Enter your PIN in the Windows Security window." : "Use your face, fingerprint or PIN in the passkey window.");
        $("#lgProblem")?.remove(); pkWait(pkSignIn(false, pkNone));
      };
    }
    // 3.90: ONE scan for both: the employee ID card (then the password) or the customer's Public ID (then the Private PIN)
    $("#lgScanId").onclick = () => scanDialog((t) => {
      const v = String(t || "").trim();
      if (CARD_CODE.test(v)) return renderCardLogin(v);
      if (/EO[0-9A-F]{40}/i.test(v)) return toast("Customers cannot sign in. Only employees sign in, with their ID card.", true); // 3.99.640
      toast("This QR code is not an EMON OVERRUNS employee ID card.", true);
    }, { title: "Scan Your EOID Card", hint: "Hold your employee ID card (the QR code on the back) in front of the camera.", photo: false });
    if ($("#lgNfc")) $("#lgNfc").onclick = () => nfcScan((code, chip) => renderCardLogin(code, true, chip), { onNumber: readerCard });
    // 3.99.11: Sign In says why it did not work in a box that stays under the button (and that it worked)
    const lgSay = (cls, html) => {
      $("#lgProblem")?.remove();
      $("#lgForm button[type=submit]")?.insertAdjacentHTML("afterend", `<div class="hint ${cls} small su-problem" id="lgProblem" role="${cls === "err" ? "alert" : "status"}">${html}</div>`);
    };
    // 3.99.93: shown ONCE: in the box under the button (onlyBox), or there and as a note at the top
    const lgFail = (say, server, onlyBox) => { lgSay("err", `<b>${esc(say)}</b>${server && server !== true ? `<br><span class="muted">Server: ${esc(server)}</span>` : ""}`); if (!(onlyBox || server === true)) toast(say, true); };
    // 3.99.851: the card on a USB card reader fills in the EOID; the password is always typed
    const readerCard = async (n) => {
      const form = $("#lgForm");
      if (!form || $("button[type=submit]", form).disabled) return;
      fieldErr("lgId", ""); fieldErr("lgPass", "");
      lgSay("info", `<span class="spin sm"></span> Reading the ID card…`);
      await window.EO.placeReady;
      const { data, error } = await within(30000, sb.rpc("card_by_reader", { p_number: n, p_name: thisDevice() }), { error: { message: "No answer" } });
      if (!form.isConnected) return;
      if (error) {
        console.error(error.message);
        return lgFail(error.code === "PGRST202" ? "The card reader is not ready yet: server update 347 is missing. Type your EOID." : /too many/i.test(error.message || "") ? "Too many tries. Wait 1 minute, then try again." : "The ID card could not be checked. Check your internet, then try again.", "", true);
      }
      if (data?.state !== "ok") {
        $("#lgId").focus();
        return lgFail(data?.state === "many" ? "This reader cannot tell this card from another one. Type your EOID." : "This card is not saved in EMON OVERRUNS ONE. Type your EOID, or use the QR code of the card.", "", true);
      }
      $("#lgId").value = eoShort(data.card_no);
      lgSay("ok", `<b>✔ ${esc(data.card_no)}</b> Type your password.`);
      $("#lgPass").focus(); $("#lgPass").select();
    };
    onReader = (n) => { if ($("#lgForm")) readerCard(n); else onReader = null; };
    $("#lgId").oninput = () => fieldErr("lgId", "");
    $("#lgPass").oninput = () => fieldErr("lgPass", "");
    $("#lgForm").onsubmit = async (e) => {
      e.preventDefault();
      $("#lgProblem")?.remove();
      const form = e.target, id = recNo($("#lgId").value.trim().replace(/^(20\d\d)[- ](\d{1,6})$/, "EOID-$1-$2")), password = $("#lgPass").value;
      if (nfcKind() === "reader" && /^\d{8,10}$/.test(id)) { $("#lgId").value = ""; return readerCard(id); } // a slow card reader
      if (!id) fieldErr("lgId", "Type your EOID.");
      if (!password) fieldErr("lgPass", "Type your password.");
      if (!id || !password) { $(id ? "#lgPass" : "#lgId").focus(); return lgFail("Type your EOID and your password."); }
      if (!id.includes("@") && !/^EO(ID)?-[0-9-]{6,}$/i.test(id)) { fieldErr("lgId", "Type your EOID, like EOID-2026-0001."); $("#lgId").focus(); return lgFail("Type your EOID, like EOID-2026-0001. It is on your ID card."); }
      setBusy(form, true, "Signing in");
      const late = { status: 504, message: "The server did not answer in 30 seconds" };
      let email = id.toLowerCase();
      if (!id.includes("@")) {
        // 3.99.796: the server checks the EOID and the password together (SQL 331) and counts a wrong try itself
        await window.EO.placeReady;
        let { data, error } = await within(30000, sb.rpc("login_check", { p_login: id, p_password: password, p_name: thisDevice() }), { error: late });
        if (error?.code === "PGRST202") { // a server without SQL 331 yet
          ({ data, error } = await within(30000, sb.rpc("login_email", { p_login: id }), { error: late }));
          data = { ok: !!data, email: data };
        }
        if (error) {
          setBusy(form, false); console.error(error.message);
          return /too many/i.test(error.message || "") ? lgFail("Too many tries. Wait 1 minute, then sign in again.") : lgFail("The server did not answer. Check your internet, then press Sign In again.", `${error.message || ""}${error.status ? ` (HTTP ${error.status})` : ""}`);
        }
        if (!data?.ok) {
          setBusy(form, false); $("#lgPass").value = "";
          const stopped = stoppedFor(data);
          if (stopped) return lgFail(stopped, "", true);
          fieldErr("lgPass", "Wrong EOID or password."); $("#lgPass").focus();
          return lgFail(`Wrong EOID or password.${triesLeft(data)} The first time, sign in with your ID card.`);
        }
        email = data.email;
      }
      const stop = await loginStopped(id);
      if (stop) { setBusy(form, false); $("#lgPass").value = ""; return lgFail(stop, "", true); }
      const { error } = await within(30000, sb.auth.signInWithPassword({ email, password }), { error: late });
      if (!error) {
        // the auth listener opens the portal (or the Waiting for Approval page of a new account)
        if (form.isConnected) { $("button[type=submit]", form).innerHTML = `<span class="spin sm light"></span> Opening`; lgSay("ok", "<b>✔ Signed in.</b> Opening…"); }
        keepLogin(id);
        try { sessionStorage.setItem("eoAskPasskey", "1"); } catch (_) {} // 3.99.75: offer a passkey once the portal is open
        return toast("Signed in. Welcome!");
      }
      setBusy(form, false);
      const m = String(error.message || error);
      if (/confirm/i.test(m)) {
        toast("Your email is not confirmed yet. Enter the code we emailed you.", true);
        sb.auth.resend({ type: "signup", email, options: { emailRedirectTo: authRedirect() } }).then(() => {}, () => {});
        return renderCode(email);
      }
      if (/invalid login|invalid credentials/i.test(m)) {
        $("#lgPass").value = ""; fieldErr("lgPass", "Wrong password."); $("#lgPass").focus();
        const w = await wrongPassword(id);
        if (!form.isConnected) return;
        if (w.stopped) return lgFail(w.stopped, "", true);
        return lgFail(`Wrong login or password.${w.left} Check Caps Lock, or press “Forgot Password?”.`);
      }
      const why = timedOut(error) ? "The server did not answer. Check your internet, then press Sign In again."
        : error.status === 429 || /rate limit|too many|security purposes/i.test(m) ? "Too many tries. Wait 5 minutes, then sign in again."
        : /banned/i.test(m) ? "This account is blocked. Contact EMON HASAN."
        : "Could not sign in.";
      lgFail(why, `${m}${error.status ? ` (HTTP ${error.status})` : ""}`);
    };
  }

  // 3.25: sign in with the employee ID card: SCAN the card (camera only: no photo upload, no typed code).
  // 3.28: then the password of the portal account linked to the employee profile and Sign In (no PIN).
  // 3.30: the first scan (no login yet) makes the password right there: no email, no code; after that scan + password.
  const CARD_CODE = /^EMONID\|EOID-\d{4}-\d{4,}\|[0-9A-F]{40}$/i;
  // 3.99.803: NFC SCAN. The chip of the ID card holds a private code (3.99.872: its own, not the QR code's), as a link of the
  // portal, so an iPhone (which has no NFC for web pages) opens it by itself. The chip only says WHO is signing in: the
  // passcode or the password is asked after it, as after the QR code, so a copied chip opens nothing.
  const CARD_LINK = "https://www.emonoverruns.online/#card/";
  const cardLink = (code) => { const [, no, key] = code.toUpperCase().split("|"); return `${CARD_LINK}${no}.${key}`; };
  function chipCode(text) { // the card code in what a chip holds ("" = not our card)
    const t = String(text || "").trim(), m = /#card\/(EOID-\d{4}-\d{4,})\.([0-9A-F]{40})$/i.exec(t);
    return m ? `EMONID|${m[1]}|${m[2]}`.toUpperCase() : CARD_CODE.test(t) ? t.toUpperCase() : "";
  }
  // how this device reads a chip: app (the Android app 3.8), oldapp, web (Chrome on Android), iphone (by itself), other
  // (another Android browser),
  // reader = a computer: a USB card reader, "" = none (iPad)
  function nfcKind() {
    if (window.EOAndroid) return window.EOAndroid.nfcState ? (window.EOAndroid.nfcState() === "none" ? "" : "app") : "oldapp";
    const ua = navigator.userAgent;
    if (/iPhone/.test(ua)) return "iphone";
    if (/Android/.test(ua)) return "NDEFReader" in window ? "web" : "other";
    return /iPad|Mobi/.test(ua) || navigator.maxTouchPoints > 1 && /Macintosh/.test(ua) ? "" : "reader";
  }
  // 3.99.851 (SQL 347): A USB CARD READER on a computer works like a keyboard: it types the number of the card (8 to 10
  // digits) and Enter, in whatever box is open. Nobody types that fast, so the number is caught here and taken out of the
  // box again: in the Password box it would count as a wrong password. onReader: the open Sign In page or NFC window.
  let onReader = null, readerKeys = "", readerAt = 0, readerWait = 0, readerDone = 0;
  document.addEventListener("keydown", (e) => {
    // 3.99.853: also in every password box, where a card is not a password
    if (!(onReader || nfcKind() === "reader" && document.activeElement?.type === "password") || e.ctrlKey || e.altKey || e.metaKey) return;
    const now = e.timeStamp, fast = now - readerAt < 60;
    if (/^\d$/.test(e.key)) {
      clearTimeout(readerWait);
      readerKeys = fast ? readerKeys + e.key : e.key; readerAt = now;
      if (/^\d{8,10}$/.test(readerKeys)) readerWait = setTimeout(readerTake, 150); // a reader without Enter
    } else if (e.key === "Enter" && (now - readerDone < 600 || fast && /^\d{8,10}$/.test(readerKeys))) {
      e.preventDefault(); e.stopPropagation(); readerTake();
    } else { clearTimeout(readerWait); readerKeys = ""; }
  }, true);
  function readerTake() {
    clearTimeout(readerWait);
    const n = readerKeys, box = document.activeElement;
    readerKeys = "";
    if (!n) return;
    readerDone = window.performance.now();
    if (box?.tagName === "INPUT" && box.value.endsWith(n)) box.value = box.value.slice(0, -n.length);
    if (onReader) onReader(n); else toast("Type your password here. The ID card does not work in this window.", true);
  }
  // One NFC window for both: scan (onCode gets the card code) and write (the chip of a new card gets its code)
  function nfcWindow({ title, hint, write = "", onText, onDone, onNumber }) {
    const kind = nfcKind(), stopper = new AbortController(), before = onReader;
    let done = false, asking = false;
    const m = modal(title, `<div class="nfc-view"><span class="nfc-ic">${wayArt("nfc")}</span></div><div class="scan-msg" id="nfMsg" role="status">${esc(hint)}</div>`,
      `<button type="button" class="btn primary" id="nfAgain" hidden>Try Again</button><button type="button" class="btn" data-close>Close</button>`, { cls: "nfc-modal", onClose: () => { done = true; stopper.abort(); if (kind === "reader") onReader = before; if (kind === "app") { window.__eoNfc = null; window.EOAndroid.nfcStop(); } } });
    $("[data-close]", m.el).onclick = m.close;
    const msg = (t, bad) => { const e = $("#nfMsg", m.el); if (!e) return; e.textContent = t; e.classList.toggle("bad", !!bad); m.el.classList.toggle("nfc-off", !!bad); };
    const ok = (fn) => { if (done) return; try { navigator.vibrate?.(60); } catch (_) {} m.close(); fn(); };
    const read = async (t, chip) => { if (done || asking) return; asking = true; const why = await onText(t, ok, chip || ""); asking = false; if (why && !done) msg(why, true); };
    const NOT_READ = "The card was not read. Hold it still on the back of the phone, for 2 seconds.";
    if (kind === "app") {
      window.__eoNfc = (r) => (r?.on ? msg(hint) : r?.off ? msg("NFC is off. Turn it on in the phone's settings, then come back here.", true) : r?.written ? ok(onDone) : r?.error ? msg(write ? `The chip was not written. ${r.error}` : NOT_READ, true) : read(r?.text, r?.id));
      window.EOAndroid.nfcStart(write);
    } else if (kind === "web") {
      const why = (e) => (e?.name === "NotAllowedError" ? "NFC is not allowed. Allow NFC for this website in Chrome, then try again."
        : e?.name === "NotSupportedError" ? (write ? "This card cannot be written: another kind of chip, or it is locked. Use an NTAG213, NTAG215 or NTAG216 card." : "This phone has no NFC. Use the QR code of the ID card.")
        : e?.name === "NotReadableError" ? "NFC is off. Turn it on in the phone's settings, then try again."
        : write ? "The chip was not written. Hold the card still on the back of the phone, and try again." : NOT_READ);
      const nfc = new window.NDEFReader(), again = $("#nfAgain", m.el);
      const fail = (e) => { if (done || e?.name === "AbortError") return; msg(why(e), true); if (write) again.hidden = false; };
      // Chrome stops after one try: Try Again starts the next one
      const put = () => { again.hidden = true; msg(hint); nfc.write({ records: [{ recordType: "url", data: write }] }, { signal: stopper.signal }).then(() => ok(onDone), fail); };
      again.onclick = put;
      if (write) put();
      else {
        nfc.onreadingerror = () => fail();
        nfc.onreading = (e) => read(Array.from(e.message.records, (r) => (r.data ? new TextDecoder().decode(r.data) : "")).find(chipCode) || "", e.serialNumber);
        nfc.scan({ signal: stopper.signal }).catch(fail);
      }
    } else if (kind === "reader" && onNumber) {
      msg("Put your ID card on the USB card reader of this computer.");
      onReader = (n) => ok(() => onNumber(n));
    } else {
      msg({ oldapp: "Update the app first. NFC needs version 3.8.",
        iphone: write ? "An iPhone cannot write the chip. Use an Android phone." : "Hold the ID card at the top of the iPhone, then press the notice that shows. Your sign-in opens by itself.",
        other: "This browser cannot read NFC. Open EMON OVERRUNS ONE in the Android app or in Chrome." }[kind] || "This device has no NFC. Use an Android phone.", kind !== "iphone" || !!write);
    }
  }
  // any: the check of a chip (3.99.849) takes an empty or strange chip too, as ""
  // ask: the server is asked about the chip first (3.99.850): its reason stays in the window, and another card can be held
  const nfcScan = (onCode, { title = "NFC", hint = "Hold your ID card on the back of the phone.", any = false, ask = null, onNumber } = {}) => nfcWindow({ title, hint, onNumber,
    onText: async (t, ok, chip) => { const code = chipCode(t); if (!code && !any) return "This is not an EMON OVERRUNS ID card, or its chip is empty. Use the QR code of the card."; const why = ask ? await ask(chip, code) : ""; if (why) return why; ok(() => onCode(code, chip)); return ""; } });
  // the code comes from the server, a new one for every writing (modules9.js: writeNfc)
  const nfcWrite = (code, onDone) => nfcWindow({ title: "Write NFC", hint: "Hold the card on the back of the phone until it says it is written.", write: cardLink(code), onText: () => "", onDone });
  // the app: a card held on the phone while the app is open (3.8). Signed in: nothing happens, the open page stays.
  window.__eoCard = (link) => { if (!S.session && chipCode(link)) location.hash = link.split("#")[1]; };

  // 3.99.811: THE PASSCODE (SQL 338): 6 dots and our own number keys. Every press beeps, and shakes the phone a little (an
  // iPhone gives a web page no vibration). full(code) is called at the 6th number. The numbers of a keyboard work too.
  function keyBeep(bad) {
    try { navigator.vibrate?.(bad ? [90, 60, 90] : 30); } catch (_) { /* no vibration here */ }
    try {
      beepAudio = beepAudio || new (window.AudioContext || window.webkitAudioContext)();
      if (beepAudio.state === "suspended") beepAudio.resume();
      const o = beepAudio.createOscillator(), g = beepAudio.createGain(), at = beepAudio.currentTime + 0.005, long = bad ? 0.35 : 0.08;
      o.type = bad ? "square" : "sine"; o.frequency.value = bad ? 220 : 1200; o.connect(g); g.connect(beepAudio.destination);
      g.gain.setValueAtTime(0.0001, at); g.gain.exponentialRampToValueAtTime(bad ? 0.08 : 0.25, at + 0.008); g.gain.exponentialRampToValueAtTime(0.0001, at + long);
      o.start(at); o.stop(at + long + 0.02);
    } catch (_) { /* no sound on this device */ }
  }
  function passPad(box, full) {
    let v = "", busy = false;
    const key = (k) => `<button type="button" data-k="${k}">${k}</button>`;
    box.innerHTML = `<div class="pc-dots" role="status">${"<i></i>".repeat(6)}</div>
      <div class="pc-keys">${[1, 2, 3, 4, 5, 6, 7, 8, 9].map(key).join("")}<button type="button" class="pc-clear" data-k="clear" aria-label="Clear all numbers">Clear</button>${key(0)}<button type="button" data-k="del" aria-label="Delete the last number">${ic("backspace")}</button></div>`;
    const dots = $(".pc-dots", box), paint = () => { $$("i", dots).forEach((d, i) => d.classList.toggle("on", i < v.length)); dots.setAttribute("aria-label", `${v.length} of 6 numbers`); };
    const press = async (k) => {
      if (busy) return;
      keyBeep(); dots.classList.remove("bad");
      v = k === "clear" ? "" : k === "del" ? v.slice(0, -1) : v + k; paint();
      if (v.length < 6) return;
      busy = true; box.classList.add("busy");
      const right = await full(v);
      busy = false; box.classList.remove("busy"); v = "";
      if (!box.isConnected) return;
      paint();
      if (right === false) { keyBeep(true); dots.classList.add("bad"); }
    };
    box.onclick = (e) => { const b = e.target.closest("[data-k]"); if (b) press(b.dataset.k); };
    const typed = (e) => {
      if (!box.isConnected) return document.removeEventListener("keydown", typed);
      if (box.closest("[hidden]") || e.ctrlKey || e.metaKey || e.altKey || e.target.matches?.("input, textarea")) return;
      if (/^\d$/.test(e.key) || e.key === "Backspace") { e.preventDefault(); press(e.key === "Backspace" ? "del" : e.key); }
    };
    document.addEventListener("keydown", typed);
    paint();
  }

  let passcodeIn = false; // a passcode sign in comes as TOKEN_REFRESHED: it is still a new sign in (onAuthStateChange)
  // nfc: the code came from the chip: its use and the sign in are recorded with the IP address (SQL 345).
  // chip: the factory number of the chip; the code of a card in another chip is a copy, and it stops here
  function renderCardLogin(scanned = "", nfc = false, chip = "") {
    authFrame("Sign In with EOID Card", `<form class="wbody login-form" id="clForm" novalidate>
      ${brandBlock()}
      <div class="cl-scan">
        <button type="button" class="btn big primary" id="clCam">${ic("camera")} Scan My EOID Card</button>
        <div class="cl-read" id="clRead" hidden></div>
        <div id="clMsg" hidden></div>
      </div>
      <div id="clCode" hidden>
        <b class="pc-title" id="clPcT" role="status">Enter Your Passcode</b>
        <div class="pc-pad" id="clPad"></div>
      </div>
      <div id="clStep" hidden>
        ${pwField("clPass", "Password", "current-password")}
        <button class="btn primary big" type="submit" id="clGo">Sign In</button>
      </div>
      <div id="clNew" hidden>
        ${pwField("clNew1", "Make Your Password", "new-password")}
        ${pwField("clNew2", "Confirm Password", "new-password")}
        <button class="btn primary big" type="submit">Save Password and Sign In</button>
      </div>
      <div class="login-links"><button type="button" class="linkbtn" id="clUsePw" hidden>Use Password</button><button type="button" class="linkbtn" id="clBack">Back to Sign In</button></div>
    </form>`);
    bindEyes();
    let st = null;
    const nfcNote = () => (nfc && scanned ? sb.rpc("card_nfc_used", { p_code: scanned, p_name: thisDevice(), p_chip: chip }).then((x) => x.data, () => "") : "");
    // 3.99.872 (SQL 355): the chip's own code is changed here for the code of the card; an OLD NFC stops
    const nfcOpen = async () => {
      const { data, error } = await sb.rpc("card_nfc_open", { p_code: scanned, p_name: thisDevice(), p_chip: chip }).then((x) => x, () => ({ error: {} }));
      return error ? (error.code === "PGRST202" ? { state: await nfcNote() } : { state: "error" }) : data || {};
    };
    const NFC_NO = { copy: "<b>This is a copy of an ID card.</b> Only the real card works. EMON HASAN was told.", old: "<b>OLD NFC.</b> It does not work any more. Scan the QR code of your ID card, or ask EMON HASAN.",
      unfinished: "<b>The new NFC is not finished.</b> Ask EMON HASAN to check your ID card, or scan its QR code.", error: "The ID card could not be checked. Check your internet connection and try again." };
    const show = (sel, on) => ($(sel).hidden = !on);
    const msg = (cls, html) => { const m = $("#clMsg"); m.className = "hint small " + cls; m.innerHTML = html; m.hidden = !html; };
    const showPad = (on) => { show("#clCode", on); show("#clUsePw", on); padSay(on ? "Enter Your Passcode" : ""); if (on) passPad($("#clPad"), passcode); else $("#clPad").innerHTML = ""; };
    const padSay = (t, bad) => { $("#clPcT").textContent = t; $("#clPcT").classList.toggle("bad", !!bad); };
    const reset = () => { st = null; show("#clRead", false); show("#clCam", true); showPad(false); show("#clStep", false); show("#clNew", false); msg("", ""); };
    const askPassword = (why) => { show("#clCam", true); showPad(false); msg(why ? "warn" : "", esc(why)); show("#clStep", true); $("#clPass").focus(); };
    // the 6 numbers: the server checks them with the card and this device and gives a one-time key for the sign in
    const passcode = async (code) => {
      const { data, error } = await within(30000, sb.rpc("card_passcode", { p_card: st.code, p_code: code, p_name: thisDevice() }), { error: { message: "No answer" } });
      if (!$("#clPad")) return true;
      if (error) { padSay(/too many/i.test(error.message) ? "Too many tries. Wait 1 minute, then try again." : "The server did not answer. Check your internet, then try again.", true); return false; }
      if (data.ok) {
        passcodeIn = true;
        const { error: inErr } = await within(30000, sb.auth.refreshSession({ refresh_token: data.token }), { error: { message: "No answer" } });
        passcodeIn = false;
        if (!inErr) { nfcNote(); return true; } // the auth listener opens the portal
        console.error(inErr.message);
        askPassword("The passcode is right, but the sign in did not open. Use your password.");
        return false;
      }
      if (data.password) { askPassword("Sign in with your password."); return false; }
      const stop = stoppedFor(data);
      if (stop) { showPad(false); msg("err", esc(stop.replace("passwords", "passcodes"))); } else padSay(`Wrong passcode.${triesLeft(data)}`, true);
      return false;
    };
    const take = async (t) => {
      let v = String(t || "").trim();
      reset();
      if (!CARD_CODE.test(v)) { return toast("This is not an EMON OVERRUNS employee ID card. Scan the QR code on the back of your ID card.", true); }
      const r = $("#clRead"); r.hidden = false; r.innerHTML = `<span class="spin sm"></span> Reading the ID card…`;
      await window.EO.placeReady;
      if (nfc && v === scanned) {
        const x = await nfcOpen();
        if (!r.isConnected) return;
        if (NFC_NO[x.state]) { r.hidden = true; return msg("err", NFC_NO[x.state]); }
        v = x.code || v;
      }
      const [{ data, error }, pc] = await Promise.all([sb.rpc("card_state", { p_code: v }), askGuard("card_passcode_state", { p_card: v })]);
      if (!r.isConnected) return;
      if (error || !data) { r.hidden = true; return toast("The ID card could not be checked. Check your internet connection and try again.", true); }
      st = { ...data, code: v };
      const no = esc(v.split("|")[1].toUpperCase()), who = data.name ? ` · ${esc(data.name)}` : "";
      r.innerHTML = `${ic("check")} ID card ${no}${who}`;
      r.classList.toggle("bad", !data.email && data.state !== "set_password");
      if (data.email && pc === "ready") { show("#clCam", false); return showPad(true); }
      if (data.email) { askPassword(pc === "new_device" ? "This device is new for your login. Sign in with your password." : ""); return; } // the card is good: the password, with the keyboard
      if (data.state === "set_password") {
        msg("ok", `<b>Welcome${data.name ? ", " + esc(data.name) : ""}!</b> This is your first sign-in: make your password. Next time, scan your ID card and type this password.`);
        show("#clNew", true); return $("#clNew1").focus();
      }
      if (data.state === "account_exists") return msg("warn", `<b>You already have an account with your email ${esc(data.email_hint || "")}.</b> Sign in with your email and password, and ask EMON HASAN to link it to your employee profile.`);
      const why = { no_account: "The first sign-in with the ID card is not ready: server update 039 is missing. Ask EMON HASAN.", blocked: "Your login is blocked. Ask EMON HASAN.",
        replaced: "This ID card was replaced by a newer card. Use your new ID card.", ended: "This ID card is no longer valid.", inactive: "This ID card is not activated yet. Ask EMON HASAN.", frozen: "Your access is locked. Contact the EMON OVERRUNS Office to unfreeze.", blacklisted: "This ID card is blacklisted.",
        expired: `This ID card expired on ${esc(mdy(data.valid_until))}. Ask EMON HASAN for a new card.`, invalid: "This ID card is not valid." }[data.state] || "This ID card cannot sign in.";
      msg("err", why);
      if (data.state === "invalid") r.hidden = true;
    };
    $("#clBack").onclick = () => renderLogin("signin");
    $("#clUsePw").onclick = () => askPassword("");
    $("#clCam").onclick = () => scanDialog((t) => { nfc = false; take(t); }, { title: "Scan Your EOID Card", hint: "Hold the back of your ID card (the QR code) in front of the camera.", photo: false }); // 3.25: live scan only
    if (scanned) take(scanned); // 3.90: already scanned on Sign In
    $("#clForm").onsubmit = async (e) => {
      e.preventDefault();
      if (!st) return toast("Scan your ID card first.", true);
      if (st.state === "set_password") {
        const p1 = $("#clNew1").value, p2 = $("#clNew2").value;
        if (weakPassword(p1)) { toast(weakPassword(p1), true); return $("#clNew1").focus(); }
        if (p1 !== p2) { toast("The two passwords do not match.", true); return $("#clNew2").focus(); }
        setBusy(e.target, true, "Saving");
        const { data, error } = await sb.rpc("card_set_password", { p_code: st.code, p_password: p1 });
        if (error) { setBusy(e.target, false); return fail(error, "Could not save the password"); }
        const { error: inErr } = await sb.auth.signInWithPassword({ email: data.email, password: p1 });
        if (!inErr) { nfcNote(); return toast("Password saved. Welcome!"); } // the auth listener opens the portal
        setBusy(e.target, false);
        return fail(inErr, "Sign-in failed");
      }
      if (!st.email) return toast($("#clMsg").textContent || "This ID card cannot sign in.", true);
      const password = $("#clPass").value;
      if (!password) { toast("Enter your password.", true); return $("#clPass").focus(); }
      setBusy(e.target, true, "Signing in");
      const stop = await loginStopped(st.email);
      if (stop) { setBusy(e.target, false); $("#clPass").value = ""; return msg("err", esc(stop)); }
      const { error } = await sb.auth.signInWithPassword({ email: st.email, password });
      if (!error) return nfcNote(); // the auth listener opens the portal
      setBusy(e.target, false);
      if (/confirm/i.test(error.message)) { sb.auth.resend({ type: "signup", email: st.email, options: { emailRedirectTo: authRedirect() } }).then(() => {}, () => {}); toast("Your email is not confirmed yet. Enter the code we emailed you.", true); return renderCode(st.email); }
      $("#clPass").value = ""; $("#clPass").focus();
      if (!/invalid login|invalid credentials/i.test(error.message)) return fail(error, "Sign-in failed");
      const w = await wrongPassword(st.email);
      if (w.stopped) return $("#clMsg") && msg("err", esc(w.stopped));
      toast(`Wrong password.${w.left}`, true);
    };
  }

  const authSteps = (on, mid = "Code from email") => `<ol class="su-steps">${["Your details", mid, "Done"].map((t, i) => `<li class="${i < on ? "done" : i === on ? "on" : ""}"><span>${i < on ? "✔" : i + 1}</span>${t}</li>`).join("")}</ol>`;
  // a mistake is shown in red under its own box
  function fieldErr(id, msg) {
    const i = $("#" + id); if (!i) return;
    const after = i.closest(".pw") || i;
    let m = after.nextElementSibling?.classList.contains("f-err") ? after.nextElementSibling : null;
    if (!msg) { i.classList.remove("bad"); m?.remove(); return; }
    i.classList.add("bad");
    if (!m) { m = document.createElement("div"); m.className = "f-err"; m.setAttribute("role", "alert"); after.after(m); }
    m.textContent = msg;
  }

  function renderCode(email) {
    authFrame("Confirm Your Email", `<form class="wbody login-form" id="cdForm" novalidate>
      ${brandBlock()}
      ${authSteps(1)}
      <div class="code-ic">${ic("mail")}</div>
      <p class="center">We sent a 6-digit code to<br><b>${esc(email)}</b></p>
      <label class="fl center" for="cdCode">Enter the code</label>
      <input type="text" id="cdCode" class="otp" inputmode="numeric" autocomplete="one-time-code" maxlength="10" placeholder="••••••" required>
      <button class="btn primary big" type="submit">Confirm</button>
      <div class="login-links"><button type="button" class="linkbtn" id="cdResend">Send Again</button><button type="button" class="linkbtn" id="cdBack">Back to Sign In</button></div>
      <small class="center muted">No email? Check the Spam folder. You can also tap the link inside the email.</small>
    </form>`);
    $("#cdCode").focus();
    // 3.99.7: it confirms by itself once the 6 digits are typed or pasted
    $("#cdCode").oninput = (e) => {
      e.target.value = e.target.value.replace(/\D/g, "");
      const f = $("#cdForm");
      if (e.target.value.length === 6 && !$("button[type=submit]", f).disabled) f.requestSubmit();
    };
    cooldown($("#cdResend"), 60);
    $("#cdResend").onclick = async () => {
      const { error } = await sb.auth.resend({ type: "signup", email, options: { emailRedirectTo: authRedirect() } });
      if (error) return fail(error, "Could not resend the code");
      toast("A new code was sent to " + email);
      cooldown($("#cdResend"), 60);
    };
    $("#cdBack").onclick = () => renderLogin("signin", email);
    $("#cdForm").onsubmit = async (e) => {
      e.preventDefault();
      const token = $("#cdCode").value.trim();
      if (token.length < 6) return toast("Enter the code from the email.", true);
      setBusy(e.target, true, "Checking");
      let { error } = await sb.auth.verifyOtp({ email, token, type: "signup" });
      if (error) ({ error } = await sb.auth.verifyOtp({ email, token, type: "email" }));
      if (error) { setBusy(e.target, false); return fail(/expired|invalid/i.test(error.message) ? "That code is wrong or has expired. Press Send Again." : error, "Could not confirm"); }
      toast("Email confirmed. Welcome to " + APP + "!");
    };
  }

  function renderForgot(preset = "") {
    authFrame("Forgot Password", `<form class="wbody login-form" id="fgForm" novalidate>
      ${brandBlock()}
      <p>Enter the email of your login. We will email you a code to set a new password.</p>
      <label class="fl" for="fgId">Email</label>
      <input type="email" id="fgId" autocapitalize="none" autocomplete="email" spellcheck="false" value="${esc(preset.includes("@") ? preset : "")}" required>
      <button class="btn primary big" type="submit">Send Code</button>
      <div class="login-links"><button type="button" class="linkbtn" id="fgBack">Back to Sign In</button></div>
    </form>`);
    $("#fgId").focus();
    $("#fgBack").onclick = () => renderLogin("signin", $("#fgId").value.trim());
    $("#fgForm").onsubmit = async (e) => {
      e.preventDefault();
      const email = $("#fgId").value.trim().toLowerCase();
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return toast("Enter your email address.", true);
      setBusy(e.target, true, "Sending");
      const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: authRedirect() });
      setBusy(e.target, false);
      if (error) return fail(error, "Could not send the code");
      toast("Code sent to " + email);
      renderReset(email);
    };
  }

  function renderReset(email) {
    authFrame("Set New Password", `<form class="wbody login-form" id="rsForm" novalidate>
      ${brandBlock()}
      <p class="center">We sent a code to <b>${esc(email)}</b>.</p>
      <label class="fl" for="rsCode">Code from the email</label>
      <input type="text" id="rsCode" class="otp" inputmode="numeric" autocomplete="one-time-code" maxlength="10" placeholder="••••••" required>
      ${pwField("rsPass", "New Password", "new-password")}
      ${pwField("rsPass2", "Confirm New Password", "new-password")}
      <button class="btn primary big" type="submit">Save New Password</button>
      <div class="login-links"><button type="button" class="linkbtn" id="rsResend">Send Again</button><button type="button" class="linkbtn" id="rsBack">Back to Sign In</button></div>
    </form>`);
    bindEyes();
    $("#rsCode").focus();
    $("#rsCode").oninput = (e) => (e.target.value = e.target.value.replace(/\D/g, ""));
    cooldown($("#rsResend"), 60);
    $("#rsResend").onclick = async () => {
      const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: authRedirect() });
      if (error) return fail(error, "Could not resend the code");
      toast("A new code was sent to " + email);
      cooldown($("#rsResend"), 60);
    };
    $("#rsBack").onclick = () => renderLogin("signin", email);
    $("#rsForm").onsubmit = async (e) => {
      e.preventDefault();
      const token = $("#rsCode").value.trim(), p1 = $("#rsPass").value, p2 = $("#rsPass2").value;
      if (token.length < 6) return toast("Enter the code from the email.", true);
      if (weakPassword(p1)) return toast(weakPassword(p1), true);
      if (p1 !== p2) return toast("The two passwords do not match.", true);
      setBusy(e.target, true, "Saving");
      S.resetting = true;
      const { error } = await sb.auth.verifyOtp({ email, token, type: "recovery" });
      if (error) { S.resetting = false; setBusy(e.target, false); return fail(/expired|invalid/i.test(error.message) ? "That code is wrong or has expired. Press Send Again." : error, "Could not check the code"); }
      const r = await sb.auth.updateUser({ password: p1 });
      S.resetting = false;
      if (r.error) fail(r.error, "Signed in, but the new password was not saved");
      else toast("Password changed. You are signed in.");
      S.profile = null;
      history.replaceState(null, "", location.pathname + "#dashboard");
      route();
    };
  }

  // Shown after a password-reset email link, and from "Change Password" in the account menu.
  function renderSetPassword(fromEmail) {
    authFrame("Set New Password", `<form class="wbody login-form" id="pwForm" novalidate>
      ${brandBlock()}
      <p class="center">${esc(S.session?.user?.email || "")}</p>
      ${fromEmail ? "" : pwField("pw0", "Old Password", "current-password")}
      ${pwField("pw1", "New Password", "new-password")}
      ${pwField("pw2", "Confirm New Password", "new-password")}
      <button class="btn primary big" type="submit">Save New Password</button>
      ${fromEmail ? "" : `<div class="login-links"><button type="button" class="linkbtn" id="pwCancel">Cancel</button></div>`}
    </form>`);
    bindEyes();
    if ($("#pwCancel")) $("#pwCancel").onclick = () => route();
    $("#pwForm").onsubmit = async (e) => {
      e.preventDefault();
      const p1 = $("#pw1").value, p2 = $("#pw2").value;
      if (weakPassword(p1)) return toast(weakPassword(p1), true);
      if (p1 !== p2) return toast("The two passwords do not match.", true);
      setBusy(e.target, true, "Saving");
      // 3.23: a change from My Profile needs the old password (a reset from the email link does not)
      if (!fromEmail) {
        const old = $("#pw0").value;
        if (!old) { setBusy(e.target, false); toast("Enter your old password.", true); return $("#pw0").focus(); }
        const chk = await sb.auth.signInWithPassword({ email: S.session.user.email, password: old });
        if (chk.error) { setBusy(e.target, false); toast(/invalid login/i.test(chk.error.message) ? "The old password is wrong." : chk.error.message, true); return $("#pw0").focus(); }
      }
      const { error } = await sb.auth.updateUser({ password: p1 });
      setBusy(e.target, false);
      if (error) return fail(error, "Could not save the password");
      toast("Password saved.");
      recovering = false; // 3.35: the email link is used up, so the next page is not this form again
      history.replaceState(null, "", location.pathname + "#dashboard");
      route();
    };
  }

  async function renderDisabled() {
    // 3.99.393: a frozen employee: "Your access is locked" (SQL 172)
    const lock = await Promise.resolve(sb.rpc("my_access_lock")).then((r) => r.data, () => null);
    if (lock?.frozen) {
      authFrame("Access Locked", `<div class="wbody login-form">${brandBlock()}
        <div class="banner closed">${ic("lock")} YOUR ACCESS IS ${lock.blocked ? "BLOCKED" : "LOCKED"}</div>
        <p>${lock.blocked ? "Your ID card is cancelled and you cannot sign in." : `Your access to ${esc(APP)} and your ID card are on hold.`}</p>
        <p><b>Contact the EMON OVERRUNS Office${lock.blocked ? "" : " to unfreeze"}.</b></p>
        <button class="btn big" id="dsOut">Sign Out</button></div>`);
      $("#dsOut").onclick = signOut; return;
    }
    authFrame("Account Disabled", `<div class="wbody login-form">${brandBlock()}
      <div class="banner closed">This account (${esc(S.session.user.email)}) is disabled.</div>
      <p>Contact EMON HASAN of ${esc(C.company.name)} if you think this is a mistake.</p>
      <button class="btn big" id="dsOut">Sign Out</button></div>`);
    $("#dsOut").onclick = signOut;
  }
  function renderPending() {
    authFrame("Waiting for Approval", `<div class="wbody login-form">${brandBlock()}
      <p>Signed in as <b>${esc(S.session.user.email)}</b>. Your account is waiting for approval by EMON HASAN.</p>
      <div class="login-links"><button class="btn" id="pRefresh">Check Again</button><button class="btn" id="pOut">Sign Out</button></div></div>`);
    $("#pRefresh").onclick = async () => { S.profile = null; route(); };
    $("#pOut").onclick = signOut;
  }

  // Simple page frame (company header + slim bar) for applicants and the public verification page.
  // home: where the portal name links to (the public Verification page links back to its search).
  function miniShell(title, body, { home } = {}) {
    const signed = !!S.session;
    closePreview();
    app.innerHTML = `
      <div class="topbar mini">
        ${home ? `<a class="mini-brand" href="${esc(home)}">${ic("shield")} ${esc(APP)}</a>` : `<span class="mini-brand">${ic("shield")} ${esc(APP)}</span>`}
        <div class="tb-right">${signed
          ? `<span class="mini-user">${esc(S.profile?.full_name || S.session.user.email)}</span><button type="button" class="btn light" id="msOut">${ic("out")} Sign Out</button>`
          : `<a class="btn light" href="#dashboard">${ic("user")} Sign In</a>`}</div>
      </div>
      <div class="content mini-content"><div class="band">${home ? backBtn() : ""}<h1>${esc(title)}</h1></div><main id="main">${body}</main>
        ${signed ? `<div class="mini-legal" id="msLegal"><a href="/privacy" target="_blank" rel="noopener">Privacy Policy</a> · <button type="button" class="linkbtn" id="msDel">Request Account Deletion</button></div>` : ""}</div>`;
    if ($("#msOut")) $("#msOut").onclick = signOut;
    bindBack("#dashboard"); // with no page before: the sign-in page (the Verify page's own link is the Verify page)
    if ($("#msDel")) $("#msDel").onclick = async () => {
      const ref = await requestDeletion();
      if (ref) $("#msLegal").innerHTML = `Account deletion requested. Reference No <b class="mono">${esc(ref)}</b> · <a href="/privacy" target="_blank" rel="noopener">Privacy Policy</a>`;
    };
  }
  // 2.4: a Back button on the green band. It goes to the page before, and never leaves the portal: Chrome, Edge and the
  // Android and Windows apps know whether the page before is a page of this site (the Navigation API); other browsers
  // use the pages opened in this visit. With no page before, it goes home.
  const visited = [location.hash];
  let goingBack = false;
  // 3.99.725: was this change of page a real Back (the button, the phone or the browser)? null: this browser does not say
  let wentBack = null, backs = 0, beepAudio = null;
  try {
    history.scrollRestoration = "manual"; // the portal puts the page back by itself (restorePage)
    window.navigation?.addEventListener("navigate", (e) => {
      wentBack = e.navigationType === "traverse" ? e.destination.index < window.navigation.currentEntry.index : false;
    });
  } catch (_) {}
  // three Backs one after another: a beep and a short word, so nobody leaves the work without seeing it
  function countBack(back) {
    if (!back) { backs = 0; return; }
    if (++backs < 3) return;
    backs = 0;
    toast("You pressed Back 3 times.");
    try {
      navigator.vibrate?.(60);
      const A = window.AudioContext || window.webkitAudioContext;
      beepAudio = beepAudio || new A();
      if (beepAudio.state === "suspended") beepAudio.resume();
      for (const t of [0, 0.18]) {
        const o = beepAudio.createOscillator(), g = beepAudio.createGain(), at = beepAudio.currentTime + t + 0.01;
        o.frequency.value = 880; o.connect(g); g.connect(beepAudio.destination);
        g.gain.setValueAtTime(0.0001, at); g.gain.exponentialRampToValueAtTime(0.25, at + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, at + 0.12);
        o.start(at); o.stop(at + 0.13);
      }
    } catch (_) { /* no sound on this device: the words are enough */ }
  }
  window.addEventListener("hashchange", () => {
    if (goingBack) { goingBack = false; return; }
    visited.push(location.hash);
    if (visited.length > 60) visited.shift();
  });
  // 3.52: the Back button floats at the bottom left of the screen (always in reach of the thumb and the mouse), not in the title
  const backBtn = () => `<button type="button" class="band-back" id="bandBack" aria-label="Back" title="Back">${ic("back")}<span>Back</span></button>`;
  function goBack(home) {
    const nav = window.navigation;
    if (nav && "canGoBack" in nav) { if (nav.canGoBack) { history.back(); return; } }
    else {
      visited.pop(); // this page
      while (visited.length && visited[visited.length - 1] === location.hash) visited.pop();
      const before = visited[visited.length - 1];
      if (before) { goingBack = true; location.hash = before; return; }
    }
    location.hash = home || "#dashboard";
  }
  // 3.99.818: the end of a record page: Back = the page before (else the list the record is in), Close = the Dashboard
  const closeBtns = (list) => `<button type="button" class="btn" data-go-back="${esc(list)}">${ic("back")} Back</button><a class="btn" href="#dashboard">Close</a>`;
  document.addEventListener("click", (e) => { const b = e.target.closest?.("[data-go-back]"); if (b) goBack(b.dataset.goBack); });
  // 3.99.180: a + button beside the Back button (Customers, Invoices and Payments lists): it opens a menu that goes straight to
  // New Customer Account, Add Invoice, Add Payment, Add Order, Verification (and All Statements for EMON HASAN)
  function quickAdd() {
    $$("body > .quick-add").forEach((x) => x.remove());
    if (S.dayOff) return; // SQL 359
    const page = location.hash.slice(1);
    const C_ = [canWrite("customers"), "#newcustomer", "New Customer Account", "user"], INV = [canWrite("invoices"), "#newinvoice", "Add Invoice", "receipt"],
      PAY = [canWrite("payments") || canWrite("invoices"), "#newpayment", "Add Payment", "wallet"], ORD = [canWrite("eooffice"), "#newcustorder", "Add Order", "box"];
    // 3.99.182: the Invoices page: invoice and order; Payments: payment; Purchase Orders: order; Customers: all of them
    const items = ({ customers: [C_, INV, PAY, ORD, [true, "#verify", "Verification", "shield"]],
      invoices: [INV, ORD], payments: [PAY], custorders: [ORD] }[page] || []).filter((x) => x[0]);
    // 3.99.877: on the phone the + stands in the middle of the bottom bar on every page; a page without its own + gets them all
    const own = items.length > 0;
    if (!own) { if (!$("#botbar")) return; items.push(...[INV, PAY, C_, ORD, [true, "#verify", "Verification", "shield"]].filter((x) => x[0])); }
    if (items.length === 1) { // one choice: the + goes straight there
      const [, h, l] = items[0];
      document.body.insertAdjacentHTML("beforeend", `<div class="quick-add${own ? "" : " bar-only"}"><a class="qa-plus" href="${h}" aria-label="${esc(l)}" title="${esc(l)}">${ic("plus")}</a></div>`);
    } else document.body.insertAdjacentHTML("beforeend", `<div class="quick-add${own ? "" : " bar-only"}"><div class="qa-menu" id="qaMenu" hidden>${items.map(([, h, l, i]) => `<a href="${h}">${ic(i)}<span>${esc(l)}</span></a>`).join("")}</div>
      <button type="button" class="qa-plus" id="qaPlus" aria-label="Add new" aria-haspopup="true" aria-expanded="false">${ic("plus")}</button></div>`);
    const menu = $("#qaMenu"), plus = $("#qaPlus");
    if (!menu) return;
    const away = (e) => { if (!e.target.closest?.(".quick-add")) show(false); };
    const key = (e) => { if (e.key === "Escape") show(false); };
    const show = (on) => {
      menu.hidden = !on; plus.classList.toggle("on", on); plus.setAttribute("aria-expanded", String(on));
      document[on ? "addEventListener" : "removeEventListener"]("click", away, true);
      document[on ? "addEventListener" : "removeEventListener"]("keydown", key);
    };
    plus.onclick = () => show(menu.hidden);
    $$("a", menu).forEach((a) => a.addEventListener("click", () => show(false)));
  }
  function bindBack(home) {
    quickAdd();
    const button = $("#bandBack");
    if (button) button.onclick = () => goBack(home);
  }
  // 2.4: a signed-in person asks the Director to delete their account. The request arrives in Contact Messages; the
  // Director then deletes the account on Login Accounts. Gives the reference number, or null.
  async function requestDeletion(position) {
    if (!(await confirmBox("Ask EMON HASAN to <b>delete your EMON OVERRUNS ONE account</b>? When it is deleted you cannot sign in any more, and this cannot be undone.", { title: "Delete My Account", ok: "Send Request", danger: true }))) return null;
    const email = S.session.user.email;
    const msg = `ACCOUNT DELETION REQUEST (signed in)\nAccount email: ${email}${S.profile?.username ? `\nUsername: @${S.profile.username}` : ""}\nPosition: ${personTitle(S.profile?.role, position)}`;
    const { data, error } = await sb.rpc("submit_contact_message", { p_name: S.profile?.full_name || email, p_reply_via: "email", p_reply_to: email, p_message: msg });
    if (error) { fail(error, "Could not send the request"); return null; }
    toast("Account deletion request sent.");
    return data;
  }

  // ---------- shell: company header, top bar, slide-out menu ----------
  // 3.99.737: the menu is in groups, like an ERP (g: the heading over the first item of a group)
  const mainItem = (k) => !S.dayOff && (!!S.mainDirector || (["budget", "officeledger"].includes(k) && !!S.budgetOpen));
  // 3.99.860: who works on Hold Account (inside Analysis; the employees open it from their notice or the mark on the customer): Customers and "See Balances & History" (the server checks the same, SQL 350)
  const collects = () => canWrite("customers") && !S.hideMoneyBase;
  const MENU = [
    { k: "dashboard", icon: "home", label: "Dashboard" },
    { k: "analysis", icon: "t_bar_chart", label: "Analysis", main: true }, // 3.99.739: EMON HASAN only (the main Director)
    { k: "companyaccount", icon: "receipt", label: "Company Account", main: true }, // 3.99.925: EMON HASAN only
    { k: "budget", icon: "wallet", label: "Budget", main: true }, // 3.99.777; 3.99.822: the office employees too, to look only
    { k: "stock", icon: "warehouse", label: "Inventory", main: true }, // 3.99.787; 3.99.895: no heading over it
    { k: "customers", icon: "user", label: "Customers", g: "Sales" },
    { k: "invoices", icon: "doc", label: "Invoices", g: "Sales" },
    { k: "payments", icon: "wallet", label: "Payments", g: "Sales" },
    { k: "outlets", icon: "building", label: "Stores", g: "Sales" }, // 3.99.116: the shops
    { k: "employees", icon: "users", label: "Employees", g: "Office" }, // 3.99.529: its own menu and dashboard (was inside Manila Office)
    { k: "eooffice", icon: "shield", label: "Manila Office", g: "Office" } // 3.99.158: was EO-Office
    // 3.99.895: Manufacturing, Office Ledger and Modina Fashion are off the menu (EMON HASAN's red marks, 2027-01-01). The pages, the
    // records and what counts them stay: Manufacturing opens from Inventory, Modina Fashion from Manufacturing and Billing, Office
    // Ledger from Manila Office, the Budget and the dashboard.
  ];
  // 3.2: EO-Office holds QC Test, Collection Voucher, Job Applications, Job Positions, Credit Memo and Project: it opens for anyone who may open one of them
  const EO_MODULES = ["eooffice", "creditmemos", "projects", "billing", "purchase", "inventory", "outlets"]; // SQL 270: with Lot Purchases, Billing and E-Bills
  // Which menu item (module) each page belongs to; pages a user has no access to are blocked.
  const MODULE_OF = {
    customers: "customers", newcustomer: "customers", customer: "customers", reach: "customers", statements: "customers", order: "customers", collectarea: "customers",
    invoices: "invoices", newinvoice: "invoices", invoice: "invoices",
    // 2.9: staff who record invoices also record payments (the server allows both)
    payments: ["payments", "invoices"], newpayment: ["payments", "invoices"], payment: ["payments", "invoices"],
    creditmemos: "creditmemos", newcreditmemo: "creditmemos", creditmemo: "creditmemos",
    employees: "employees", newemployee: "employees", editemployee: "employees", employee: "employees", applications: "employees", application: "employees", jobapp: "employees", payroll: "employees", idcards: "employees", // 3.99.529: payslip has no module (an employee opens their own payslip)
    projects: "projects", newproject: "projects", project: "projects",
    billing: "billing", newpaycompany: "billing", paycompany: "billing", newvoucher: "billing", voucher: "billing", ebill: ["billing", "inventory"],
    modina: ["billing", "inventory"],
    inventory: "inventory", newstockbill: "inventory", stockbill: "inventory",
    manufacturing: "manufacturing", mfglot: "manufacturing", // 3.99.738: its own access "15 Manufacturing"
    outlets: "outlets", outlet: "outlets", storestock: "outlets", storecash: "outlets", salescheck: "outlets", // 3.99.116: its own access "14 Stores"
    eooffice: EO_MODULES, newqc: "eooffice", qc: "eooffice", newcollection: "eooffice", editcollection: "eooffice", collection: "eooffice", officevouchers: "eooffice", qctests: "eooffice", cvouchers: "eooffice",
    purchase: "purchase", newpurchase: "purchase", po: "purchase", editpo: "purchase", // 3.31: its own menu access
    custorders: "eooffice", soldboxes: "eooffice", boxlist: "eooffice", newcustorder: "eooffice", editcustorder: "eooffice", custorder: ["eooffice", "customers"], insurance: "eooffice" // 3.37; 3.72 insurance: Purchase Order (an order opens from the customer's profile too)
  };
  // Admins see everything; everyone else opens the menus on their own list (3.99.796: no list = no menu).
  // 3.31: Employees, Payroll and Job Applications come with EO-Office (there is no Employee (HR) access any more)
  // SQL 270: one Billing for the one office: the old "Manila Billing" access opens it too; an employee who replaces another
  // today has the stores for that day
  // SQL 359: on a day off nothing of the work opens: only the day off page and Messages
  const DAY_OFF_PAGES = ["dashboard", "chat"];
  const hasModule = (m) => { const mine = S.profile?.modules;
    if (S.dayOff) return false;
    return !m || isAdmin() || isCoAdmin() || !!mine && (mine.includes(m === "employees" ? "eooffice" : m) || (m === "billing" && mine.includes("mbilling")) || (m === "outlets" && !!S.workday?.cover)); };
  // 3.96: the statements of account only for those who see the money history (EMON HASAN, or "13 See Balances & History")
  const canOpen = (key) => { if (S.dayOff) return DAY_OFF_PAGES.includes(key); if (key === "statements" && S.hideMoney) return false; const m = MODULE_OF[key]; return Array.isArray(m) ? m.some(hasModule) : hasModule(m); };
  // Staff may add records in the sections they can open; viewers only look.
  const canWrite = (m) => isAdmin() || isCoAdmin() || (isStaff() && hasModule(m));
  const OTHER = [
    ["verify", "Verification", () => true, "shield"],
    ["requests", "Requests", () => isAdmin() || !!S.requestKinds?.length, "check"], // 3.99.745: every request in one list; 3.99.747: an employee sees the own area
    ["changes", "Corrections", () => isAdmin(), "edit"],
    ["contacts", "Website Messages", () => isAdmin(), "mail"],
    ["forms", "Forms", () => true, "download"],
    ["settings", "Settings", () => isAdmin(), "gear"] // 3.99.491: logo, clean unused files
  ];
  const TRADE_PAGES = ["purchase", "newpurchase", "po", "editpo", "billing", "newpaycompany", "paycompany", "newvoucher", "voucher", "inventory", "newstockbill", "stockbill", "ebill"]; // Lot Purchases, Billing, E-Bills: Manila Office
  const ACTIVE_OF = { creditnotes: "analysis", collectarea: "analysis", blacklist: "analysis", mfglot: "manufacturing", storestock: "outlets", storecash: "outlets", salescheck: "outlets", tracking: "settings", privatefiles: "settings", logins: "settings", boxsheet: "eooffice", printreqs: "employees", officevouchers: "eooffice", qctests: "eooffice", cvouchers: "eooffice", employees: "employees", newemployee: "employees", editemployee: "employees", employee: "employees", payroll: "employees", payslip: "employees", creditmemos: "eooffice", newcreditmemo: "eooffice", creditmemo: "eooffice", projects: "eooffice", newproject: "eooffice", project: "eooffice", applications: "employees", application: "employees", idcards: "employees", jobapp: "employees", newqc: "eooffice", qc: "eooffice", newcollection: "eooffice", editcollection: "eooffice", collection: "eooffice", newpurchase: "purchase", po: "purchase", editpo: "purchase", ebill: "inventory", custorders: "eooffice", newcustorder: "eooffice", editcustorder: "eooffice", custorder: "eooffice", insurance: "eooffice", find: "", profile: "", settings: "", boxlist: "eooffice", modina: "modina", ...Object.fromEntries(TRADE_PAGES.map((k) => [k, "eooffice"])) };
  // Older addresses from version 1.0.
  const ALIAS = { users: "employees", userres: "employees", resolutions: "purchase", resolution: "purchase", community: "purchase", orders: "dashboard", neworder: "dashboard", editorder: "dashboard", verification: "verify", supplier: "billing", newsupplier: "billing", search: "dashboard", regional: "eooffice", mbilling: "billing", devices: "logins", newdevice: "profile", legal: "profile", register: "settings", jobapps: "applications", cardapps: "applications", newapplication: "newemployee" };
  const avatarUrl = () => publicUrl("avatars", S.profile?.avatar_path);
  const initials = (name) => String(name || "?").split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join("");
  // 3.99.730: the width is read once and again only when the window changes (reading it in the middle of drawing made
  // the browser lay out the whole page each time)
  let winW = window.innerWidth;
  window.addEventListener("resize", () => { winW = window.innerWidth; }, { passive: true, capture: true });
  const winWidth = () => (winW ||= window.innerWidth);
  const isPhone = () => winWidth() < 900;

  // 3.99.489: the X at the top of the menu closes it (one listener for the whole page, so it works after the menu is drawn again)
  document.addEventListener("click", (e) => { if (e.target.closest?.("#drawerX")) drawerOpen(false); });
  // 3.99.895: WHITE OR DARK MODE: the switch in the profile, under the picture at the top right (theme.js changes the stylesheet and keeps the choice)
  document.addEventListener("click", async (e) => {
    const b = e.target.closest?.(".mode-sw button"); if (!b || !window.EOTheme) return;
    const show = () => $$(".mode-sw button").forEach((x) => x.setAttribute("aria-pressed", String(x.dataset.mode === window.EOTheme.get())));
    await loadFullCss();
    const turn = window.EOTheme.set(b.dataset.mode); show();
    if (!(await turn)) { show(); toast("No internet. Try again.", true); }
  });
  // 3.99.574: THE MENU STAYS AT THE TOP (computer, iPad): the side menu does not scroll away with a long page; it stays
  // under the top bar with its own scrolling. The heights of the top bar and the status bar are given to the styles.
  let frameRo = null;
  function frameVars() {
    const t = $("#topbar"), s = $("#app > .statusbar"), r = document.documentElement.style;
    // 3.99.618: a value is written only when it changed (writing it again made the browser restyle the whole page)
    const put = (k, v) => { if (r.getPropertyValue(k) !== v) r.setProperty(k, v); };
    if (t) put("--tb-h", Math.max(0, Math.round(t.getBoundingClientRect().bottom)) + "px");
    put("--sb-h", s && getComputedStyle(s).position === "fixed" ? Math.round(s.offsetHeight) + "px" : "0px");
  }
  function watchFrame() {
    if (!("ResizeObserver" in window)) return frameVars();
    // the observer measures by itself before the first picture is drawn (3.99.730: not once more in the middle of drawing)
    frameRo?.disconnect();
    frameRo = new ResizeObserver(() => frameVars());
    [$("#topbar"), $("#app > .statusbar")].forEach((el) => el && frameRo.observe(el));
  }
  window.addEventListener("resize", () => { if ($("#topbar")) frameVars(); }, { passive: true });
  function drawerOpen(open) {
    document.body.classList.toggle("drawer-open", open);
    const b = $("#tbMenu"); if (b) b.setAttribute("aria-expanded", String(open));
    if (!isPhone()) try { localStorage.setItem("eoDrawer", open ? "1" : "0"); } catch (_) {}
  }
  // Swipe from the left edge to open the menu; swipe it back to close (phones and tablets).
  let swipeBound = false;
  function bindSwipe() {
    if (swipeBound) return;
    swipeBound = true;
    let sx = 0, sy = 0, dx = 0, mode = "", drag = false;
    const width = () => $("#drawer")?.offsetWidth || 264;
    document.addEventListener("touchstart", (e) => {
      mode = "";
      const dr = $("#drawer");
      if (!dr || !isPhone() || e.touches.length !== 1 || $(".modal, .preview, .chat-panel.open")) return;
      const t = e.touches[0];
      sx = t.clientX; sy = t.clientY; dx = 0; drag = false;
      const open = document.body.classList.contains("drawer-open");
      if (!open && sx <= 26) mode = "open";
      else if (open && (dr.contains(e.target) || e.target.id === "scrim")) mode = "close";
    }, { passive: true });
    document.addEventListener("touchmove", (e) => {
      if (!mode) return;
      const t = e.touches[0];
      dx = t.clientX - sx;
      const dy = t.clientY - sy;
      if (!drag) {
        if (Math.abs(dy) > Math.abs(dx) && Math.abs(dy) > 8) { mode = ""; return; }
        if (Math.abs(dx) < 8) return;
        drag = true;
        document.body.classList.add("drawer-drag");
      }
      const w = width();
      const pos = mode === "open" ? Math.min(0, -w + Math.max(0, dx)) : Math.max(-w, Math.min(0, dx));
      const dr = $("#drawer"), sc = $("#scrim");
      if (dr) dr.style.transform = `translateX(${pos}px)`;
      if (sc) sc.style.opacity = String(Math.max(0, 1 + pos / w));
    }, { passive: true });
    const end = () => {
      const m = mode;
      mode = "";
      if (!m || !drag) return;
      drag = false;
      document.body.classList.remove("drawer-drag");
      const dr = $("#drawer"), sc = $("#scrim");
      if (dr) dr.style.transform = "";
      if (sc) sc.style.opacity = "";
      const w = width();
      drawerOpen(m === "open" ? dx > w * 0.3 : !(-dx > w * 0.3));
    };
    document.addEventListener("touchend", end, { passive: true });
    document.addEventListener("touchcancel", end, { passive: true });
  }

  // 3.35: a page drawn again (after an upload, Approve …) stays where it was read: its old height is held until its new
  // content is in, so the screen does not jump to the top
  function holdHeight(main, h) {
    main.style.minHeight = h + "px";
    const free = () => { mo.disconnect(); clearTimeout(t); requestAnimationFrame(() => (main.style.minHeight = "")); };
    const mo = new MutationObserver(free), t = setTimeout(free, 15000);
    setTimeout(() => mo.observe(main, { childList: true, subtree: true }), 0); // after the page's own "Loading" boxes
  }
  // 3.99.756: A PAGE OPENED BEFORE SHOWS AT ONCE. Every tap used to show the grey loading boxes until the internet answered.
  // Now a list, a store, an invoice or the dashboard that was open in the last 15 minutes comes back at once as it was left,
  // while the new page is drawn unseen with fresh data; then the new one takes its place in one step. The old picture is
  // only to look at: its links and its rows open, nothing else can be pressed. It is kept in the memory of this window only
  // (never saved), for this login only, and never for personal details (customer, employee), forms or the Vault pages.
  const KEEP = new Set(["dashboard", "customers", "invoices", "payments", "outlets", "outlet", "invoice", "payment", "custorders", "creditmemos", "billing", "inventory", "purchase", "eooffice", "employees", "manufacturing", "storestock", "storecash",
    "custorder", "stockbill", "ebill", "po", "projects", "qctests", "cvouchers", "soldboxes", "boxlist", "insurance", "stock", "analysis", "budget", "officeledger", "creditnotes", "companyaccount"]); // 3.99.871
  const kept = new Map(); // "#page" -> { el, at, used }
  const forgetPages = () => kept.clear();
  const waiting = (main) => [...main.querySelectorAll(".loading, .spin")].some((x) => !x.closest("[hidden]"));
  // a filter typed or a tab chosen: that picture comes back only with Back (the page opened new starts without it)
  const usedPage = (e) => { const m = e.target.closest?.("#main"); if (m && (e.type !== "click" || e.target.closest(".tabs button, .seg button, .g-all"))) m.dataset.used = "1"; };
  ["input", "change", "click"].forEach((t) => document.addEventListener(t, usedPage, { capture: true, passive: true }));
  function keepPage(content) {
    const h = app.dataset.page || "";
    if (content.querySelector(":scope > .was") || !KEEP.has(h.slice(1).split("/")[0] || "dashboard")) return; // still an old picture: the one in kept stays
    const main = content.querySelector(":scope > #main");
    kept.delete(h);
    if (!main?.firstElementChild || waiting(main) || main.querySelector(".hint.err")) return;
    kept.set(h, { el: main, at: Date.now(), used: !!main.dataset.used });
    if (kept.size > 12) kept.delete(kept.keys().next().value);
  }
  // puts the old picture under the new page (the new #main stays first, so the page's own code finds its own parts)
  function showKept(content, samePage) {
    const k = kept.get(location.hash), main = content.querySelector(":scope > #main");
    if (!k || !main || Date.now() - k.at > 15 * 60000 || (k.used && !samePage && navDir !== "back") || !waiting(main)) return false;
    if (!k.el.classList.contains("was")) {
      k.el.classList.add("was");
      k.el.setAttribute("aria-hidden", "true");
      k.el.querySelectorAll("[id]").forEach((x) => { x.classList.add("was-" + x.id); x.removeAttribute("id"); });
      const stop = (e) => { if (!e.target.closest?.('a[href^="#"], tr.click') || e.target.closest("button, input, select, textarea, label")) { e.preventDefault(); e.stopPropagation(); } };
      ["click", "mousedown", "submit", "change", "input", "keydown"].forEach((t) => k.el.addEventListener(t, stop, true));
    }
    k.el.style.minHeight = "";
    main.after(k.el);
    content.classList.add("has-was");
    let end = 0, slow = 0;
    const mo = new MutationObserver(() => { if (!main.isConnected || !waiting(main)) done(); });
    const done = () => {
      mo.disconnect(); clearTimeout(end); clearTimeout(slow);
      if (!main.isConnected) return; // another page is open by now
      k.el.remove();
      content.classList.remove("has-was", "was-slow");
    };
    mo.observe(main, { childList: true, subtree: true, attributes: true, attributeFilter: ["hidden"] });
    end = setTimeout(done, 8000);
    slow = setTimeout(() => { if (main.isConnected) content.classList.add("was-slow"); }, 700); // slow internet: a small wheel
    return true;
  }
  // 3.99.815: false while the page stands at the top (asking the browser for it lays out the whole new page at once)
  let scrolled = false;
  window.addEventListener("scroll", () => { scrolled = window.scrollY > 0; }, { passive: true });
  // 3.99.834: AFTER LOADING, THE PAGE COMES IN SMOOTHLY (asked by EMON HASAN). When a loading box is replaced by the real
  // content, that content rises a little into its place and becomes clear, all of it at once in a quarter second: nothing
  // waits for the movement, so no page opens later than before. Only opacity and position move (no layout, no painting).
  // Not for a page kept from before (it is already on the screen), nor for the same page drawn again after a change.
  const calm = window.matchMedia?.("(prefers-reduced-motion: reduce)");
  const LOADER = ".loading, .boot";
  const hadLoader = (n) => n.nodeType === 1 && (n.matches(LOADER) || !!n.querySelector(LOADER));
  // a page that shows only its loading box (alone in #main, or in the page's one box) gets the number cards too
  const wholePage = (root) => {
    const main = $("#main", root), box = main?.childElementCount === 1 && main.firstElementChild;
    if (!box) return;
    if (box.matches(".loading")) main.classList.add("sk-page");
    else if (box.childElementCount === 1 && box.firstElementChild.matches(".loading")) box.classList.add("sk-page");
  };
  function comeIn(target, added) {
    if (target.matches(".cv-msgs")) return target.animate?.({ opacity: [0.15, 1] }, 260); // a conversation opens at its end
    const show = [...added].filter((n) => n.nodeType === 1 && n.isConnected && !n.matches(".loading, script, style"));
    show.slice(0, 8).forEach((el, i) => el.animate?.(
      target === app ? { opacity: [0, 1] } : { opacity: [0.15, 1], translate: [`0 ${10 + i * 4}px`, "0 0"] },
      { duration: 260, easing: "cubic-bezier(.2,.8,.2,1)" }));
  }
  new MutationObserver((ms) => {
    if (calm?.matches || document.hidden) return;
    let jobs = null;
    for (const m of ms) {
      const t = m.target;
      if (!m.removedNodes.length || t.nodeType !== 1 || t.classList.contains("content")) continue; // .content: another page opens
      const number = t.matches(".tile .v") && [...m.removedNodes].some((n) => n.nodeType === 1 && n.matches(".spin"));
      if (!number && ![...m.removedNodes].some(hadLoader)) continue;
      const page = t.closest(".content");
      if (page && (page.classList.contains("has-was") || page.dataset.again)) continue;
      jobs ||= new Map();
      jobs.set(t, number ? null : m.addedNodes);
    }
    jobs?.forEach((added, t) => (added ? comeIn(t, added) : t.animate?.({ opacity: [0.15, 1] }, 260)));
  }).observe(document.body, { childList: true, subtree: true });
  // 3.99.871: the filters and the sections slide sideways on the phone: the open one is brought into sight
  const PHONE = window.matchMedia?.("(max-width: 600px)");
  const showOpenTab = () => { if (PHONE?.matches) requestAnimationFrame(() => {
    const rows = $$("#main .reg-nav, #main .tabs.tt-tabs").map((r) => [r, r.querySelector(":scope > .on")]).filter(([, on]) => on).map(([r, on]) => [r, on.offsetLeft + on.offsetWidth / 2 - r.clientWidth / 2]);
    rows.forEach(([r, x]) => { r.scrollLeft = x; });
  }); };
  // 3.99.877: THE BAR AT THE BOTTOM OF THE PHONE: Home, the two pages the person uses most, the + and the Menu
  // 3.99.891: Office on the left (EMON HASAN: "Below left side invoice change to office"), Stores on the right; without that menu the next one
  const botItems = (items) => {
    const first = (ks, not) => items.find((m) => m.k === ks.find((k) => k !== not && items.some((x) => x.k === k)));
    const left = first(["eooffice", "invoices", "customers", "payments", "employees", "outlets"]);
    return [left, first(["outlets", "invoices", "customers", "payments", "employees"], left?.k)].filter(Boolean);
  };
  function botBar(items) {
    if (S.dayOff) return `<nav class="botbar bb-off" id="botbar" aria-label="Main pages">
        <a href="#dashboard">${ic("home")}<span>Home</span></a><button type="button" id="bbChat">${ic("chat")}<span>Messages</span></button>
        <button type="button" id="bbMenu" aria-controls="drawer">${ic("menu")}<span>Menu</span></button>
      </nav>`;
    const two = botItems(items).map((m) => `<a href="#${m.k}">${ic(m.icon)}<span>${m.k === "eooffice" ? "Office" : esc(m.label)}</span></a>`);
    return `<nav class="botbar" id="botbar" aria-label="Main pages">
        <a href="#dashboard">${ic("home")}<span>Home</span></a>${two[0] || "<i></i>"}<i></i>${two[1] || "<i></i>"}
        <button type="button" id="bbMenu" aria-controls="drawer">${ic("menu")}<span>Menu</span></button>
      </nav>`;
  }
  function markBar(cur) {
    $$("#botbar a").forEach((a) => { const on = a.getAttribute("href") === "#" + cur; a.classList.toggle("on", on); if (on) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current"); });
  }
  // while something is typed on a phone the bar goes away, so it does not stand on the keyboard
  const typesIn = (e) => isPhone() && e.target.matches?.("input:not([type=checkbox], [type=radio], [type=file], [type=button], [type=submit]), textarea");
  // 3.99.885: Safari does not say it when a box that was typed in goes away with its page (the password at the sign in), so the
  // mark stayed and the menu was gone: every new focus sets it again, and styles.css asks for a real focus, too
  document.addEventListener("focusin", (e) => document.body.classList.toggle("typing", !!typesIn(e)));
  document.addEventListener("focusout", () => document.body.classList.remove("typing"));
  function shell(key, title, body) {
    const cur = ACTIVE_OF[key] ?? (Array.isArray(MODULE_OF[key]) ? MODULE_OF[key][0] : MODULE_OF[key]) ?? key;
    const off = S.dayOff;
    const items = MENU.filter((m) => off ? m.k === "dashboard" : m.main ? mainItem(m.k) : m.k === "dashboard" || (m.k === "modina" ? canOpen("modina") : m.k === "eooffice" ? EO_MODULES.filter((x) => isStaff() || !["eooffice", "purchase"].includes(x)).some(hasModule) : hasModule(m.k)));
    const main = items.map((m, i) => `${m.g && m.g !== items[i - 1]?.g ? `<div class="drawer-sep">${m.g}</div>` : ""}<a href="#${m.k}" style="--i:${i}" class="${m.k === cur ? "active" : ""}"><span class="num">${ic(m.icon)}</span><span class="lbl">${esc(m.label)}</span></a>`).join("");
    const other = off ? `<a href="#chat" id="dwChat" style="--i:1"><span class="num">${ic("chat")}</span><span class="lbl">Messages</span></a>` : OTHER.filter((o) => o[2]()).map(([k, label, , icon], j) => `<a href="#${k}" style="--i:${items.length + j + 1}" class="sub ${k === cur ? "active" : ""}"><span class="num">${ic(icon)}</span><span class="lbl">${esc(label)}</span></a>`).join("");
    const av = avatarUrl();
    const who = S.profile.full_name || S.session.user.email;
    const currency = ["inventory", "newstockbill", "stockbill", "ebill"].includes(key) ? "BDT" : "PHP";
    // 3.36: no "?" on any page; the dashboard has no title (its greeting stands in its place)
    const over = (MENU.find((m) => m.k === cur) || {}).label || APP; // 3.99.191 · 3.99.209: same section as the menu (a payment shows PAYMENTS)
    const bandHtml = key === "dashboard" ? "" : `<div class="band">${backBtn()}<h1${over.toLowerCase() === title.toLowerCase() ? "" : ` data-over="${esc(over.toUpperCase())}"`}>${esc(title)}</h1>${eyeBtn(key)}${TRX_KEYS.has(key) && location.hash.includes("/") ? `<div class="trx-line trx-wait" data-id="" aria-hidden="true"><span class="trx-pill"><small>TRX ID</small><b class="mono">&nbsp;</b><span class="trx-copy"></span></span></div>` : ""}</div>`;
    const mainHtml = `<main id="main">${body}</main>${pageFoot()}`; // 3.99.213: no Hint boxes
    // 2.7.2: moving between pages keeps the top bar and the side menu in place (no flash); only the page itself is
    // swapped, with a soft fade. The whole frame is drawn again only when the menu or the person changes.
    const frame = [S.session.user.id, off?.until || "", who, av, newBuild, items.map((m) => m.k).join(","), OTHER.filter((o) => o[2]()).map((o) => o[0]).join(",")].join("|");
    const content = $(".layout > .content", app);
    const samePage = app.dataset.page === location.hash;
    const sameFrame = content && app.dataset.frame === frame;
    if (sameFrame) keepPage(content); else forgetPages();
    app.dataset.page = location.hash;
    // 3.99.569: the page marks only (the page movement has no frames since 2.9): no forced layout of the new page any more
    const slideIn = (el) => { if (!el || samePage) return; el.classList.add("page-in"); el.classList.toggle("nav-back", navDir === "back"); };
    if (sameFrame) {
      $$("#drawer a").forEach((a) => a.classList.toggle("active", a.getAttribute("href") === "#" + cur));
      markBar(cur);
      $$(".pop").forEach((p) => (p.hidden = true));
      if ($("#tbSpin")) $("#tbSpin").hidden = true;
      if ($("#tbQ") && document.activeElement !== $("#tbQ")) $("#tbQ").value = "";
      const sb2 = $$(".statusbar > span", app);
      if (sb2[1]) sb2[1].textContent = "Records: –";
      if (sb2[2]) sb2[2].textContent = "Currency: " + currency;
      const oldH = samePage ? $("#main", content)?.offsetHeight || 0 : 0;
      content.innerHTML = bandHtml + mainHtml;
      if (samePage) content.dataset.again = "1"; else delete content.dataset.again;
      wholePage(content);
      content.classList.remove("has-was", "was-slow");
      const old = showKept(content, samePage);
      if (oldH && !old) holdHeight($("#main", content), oldH);
      slideIn(content);
      const top = (old && navDir === "back" && pageMemo.get(location.hash)?.y) || 0;
      if (!samePage && (top || scrolled)) window.scrollTo({ top });
      bindBack("#dashboard");
      refreshBadges();
      showOpenTab();
      return;
    }
    app.dataset.frame = frame;
    app.innerHTML = `
      <div class="topbar" id="topbar">
        <button type="button" class="iconbtn burger" id="tbMenu" aria-label="Menu" aria-controls="drawer" aria-expanded="false"><span></span><span></span><span></span></button>
        <form class="tb-search" id="tbSearch" role="search"${off ? ' style="visibility:hidden"' : ""}>
          <span class="tb-sic">${ic("search")}</span>
          <input type="search" id="tbQ" placeholder="Search" aria-label="Search records" autocomplete="off">
          <span class="spin sm" id="tbSpin" hidden></span>
          <button type="button" class="scanbtn" id="tbScan" aria-label="Scan a QR code or barcode" title="Scan a QR code or barcode">${ic("scan")}<span>Scan</span></button>
          <div class="tb-hits" id="tbHits" role="listbox" aria-label="Results" hidden></div>
        </form>
        <div class="tb-right">
          <button type="button" class="iconbtn" id="tbChat" aria-label="Messages" title="Messages">${ic("chat")}<span class="badge" id="tbChatBadge" hidden>0</span></button>
          <button type="button" class="iconbtn" id="tbBell"${off ? " hidden" : ""} aria-label="Notifications" title="Notifications" aria-haspopup="true">${ic("bell")}<span class="badge" id="tbBadge" hidden>0</span></button>
          <button type="button" class="avatar-btn" id="tbUser" aria-haspopup="true" aria-label="Your account">
            ${av ? `<img src="${esc(av)}" alt="">` : `<span>${esc(initials(who))}</span>`}
          </button>
        </div>
        <div class="pop" id="mailPop" hidden><div class="pop-head">Notifications</div><div id="mailList">${busy()}</div></div>
        <div class="pop" id="userPop" hidden>
          <div class="pop-head${S.employee?.status === "active" ? " assigned-person" : ""}"><span class="assigned-profile-name">${esc(S.profile.full_name || "")}</span><small>${esc(S.session.user.email)} · ${off ? offBadge(S.empId) : titleHtml(S.profile.role, S.position, S.employee?.status === "active")}</small></div>
          <div class="mode-sw" role="group" aria-label="White or dark mode">${[["white", "sun", "White"], ["dark", "moon", "Dark"]].map(([m, i, t]) => `<button type="button" data-mode="${m}" aria-pressed="${window.EOTheme?.get() === m}">${ic(i)}<span>${t}</span></button>`).join("")}</div>
          ${off ? "" : `<a href="#profile">${ic("user")} My Profile</a>`}
          <button type="button" id="chPw">${ic("key")} Change Password</button>
          ${window.EOApp?.menu ? `<button type="button" id="upAppMenu">${ic("box")} App Menu (scanner, about)</button>` : ""}
          ${newBuild ? updateItem() : ""}
          ${isAdmin() ? `<a href="#settings">${ic("gear")} Settings</a>` : ""}
          <button type="button" id="signOut">${ic("out")} Sign Out</button>
        </div>
      </div>
      <div class="layout">
        <nav class="drawer" id="drawer" aria-label="Main menu">
          <div class="drawer-head">${logoHtml("drawer-logo")}<div><b>${esc(APP)}</b><small>V ${VERSION}</small></div>
            <button type="button" class="drawer-x" id="drawerX" aria-label="Close the menu" title="Close the menu">${ic("x")}</button></div>
          ${main}
          ${off ? "" : `<div class="drawer-sep" style="--i:${items.length}">Other</div>`}
          ${other}
        </nav>
        <div class="scrim" id="scrim"></div>
        <div class="content">${bandHtml}${mainHtml}</div>
      </div>
      <div class="statusbar"><span>User: ${esc(who)}</span><span id="sbRecords">Records: –</span><span>Currency: ${currency}</span></div>
      ${botBar(items)}`;
    markBar(cur);
    wholePage(app);
    showOpenTab();
    slideIn($(".layout > .content", app));
    let saved = null; try { saved = localStorage.getItem("eoDrawer"); } catch (_) {}
    document.body.classList.add("no-anim");
    drawerOpen(isPhone() ? false : saved !== "0");
    requestAnimationFrame(() => requestAnimationFrame(() => document.body.classList.remove("no-anim")));
    watchFrame();
    bindSwipe();
    bindBack("#dashboard");
    $("#tbMenu").onclick = () => drawerOpen(!document.body.classList.contains("drawer-open"));
    $("#bbMenu").onclick = () => drawerOpen(!document.body.classList.contains("drawer-open"));
    $("#scrim").onclick = () => drawerOpen(false);
    $$("#drawer a").forEach((a) => (a.onclick = () => { if (isPhone()) drawerOpen(false); }));
    if (off) $$("#dwChat, #bbChat").forEach((b) => (b.onclick = (e) => { e.preventDefault(); if (isPhone()) drawerOpen(false); $("#tbChat").click(); }));
    $("#signOut").onclick = signOut;
    $("#chPw").onclick = () => renderSetPassword(false);
    if ($("#upAppMenu")) $("#upAppMenu").onclick = () => { $$(".pop").forEach((p) => (p.hidden = true)); window.EOApp.menu().catch(() => {}); };
    bindUpdate();
    $("#tbSearch").onsubmit = async (e) => {
      e.preventDefault();
      let q = $("#tbQ").value.trim();
      if (!q) return;
      // 3.99.407: a new document code (INV / ACK / COV / CLN / RPT-2026-0001) is searched by its record's number
      // 3.99.438: a UID (12 digits, with or without spaces, "UID" before it or not) opens that customer or employee (SQL 183)
      if (/^\s*(uid)?[\s:-]*\d{4}[\s-]?\d{4}[\s-]?\d{4}\s*$/i.test(q)) {
        const { data: hit } = await Promise.resolve(sb.rpc("uid_find", { p_q: q })).then((r) => r, () => ({ data: null }));
        if (hit?.id) { location.hash = hit.kind === "customer" ? `customer/${hit.id}` : `employee/${hit.id}`; return; }
      }
      if (/^(INV|ACK|COV|CLN|RPT|CSH|ORD|BUY|PVC|PSL|QCT|SOA|PRJ)[-\s]?\d{4}[-\s]?\d{4,}$/i.test(q)) { const { data: old } = await Promise.resolve(sb.rpc("doc_code_old", { p_code: q })).then((r) => r, () => ({ data: null })); if (old) q = old; }
      $("#tbSpin").hidden = false;
      const h = "find/" + encodeURIComponent(q);
      if (location.hash.slice(1) === h) route(); else location.hash = h;
    };
    bindQuickFind();
    $("#tbScan").onclick = () => scanDialog((text) => openScanned(text));
    $("#tbChat").onclick = () => { if (window.EO.openChat) window.EO.openChat(); else toast("Messages are not available at the moment.", true); };
    const toggle = (id) => { const el = $(id); const show = el.hidden; $$(".pop").forEach((p) => (p.hidden = true)); el.hidden = !show; if (show && id === "#mailPop") loadMail(); };
    $("#tbBell").onclick = (e) => { e.stopPropagation(); toggle("#mailPop"); };
    $("#tbUser").onclick = (e) => { e.stopPropagation(); toggle("#userPop"); };
    document.onclick = (e) => { if (!e.target.closest(".pop")) $$(".pop").forEach((p) => (p.hidden = true)); };
    refreshBadges();
  }

  // 3.99.720: RESULTS WHILE TYPING: the pages of the menu at once, and the records (customers, invoices, receipts, employees,
  // orders, stores) a moment after the last letter. Arrow keys and Enter choose; Enter alone searches everything as before.
  function bindQuickFind() {
    const q = $("#tbQ"), box = $("#tbHits"); if (!q || !box) return;
    let timer = 0, turn = 0, at = -1;
    const seen = new Map(); // what was found for the words typed in the last minute
    const hide = () => { clearTimeout(timer); turn++; box.hidden = true; at = -1; };
    const pagesFor = (t) => [...MENU.filter((m) => !m.main || mainItem(m.k)).map((m) => [m.k, m.label, m.icon]), ...OTHER.filter((o) => o[2]()).map((o) => [o[0], o[1], o[3]])]
      .filter(([k, l]) => l.toLowerCase().split(/\s+/).some((x) => x.startsWith(t)) && canOpen(k)).slice(0, 3)
      .map(([k, l, i]) => ({ kind: "Page", icon: i, title: l, sub: "", href: k }));
    const draw = (t, rows, busyNow) => {
      const list = [...pagesFor(t.toLowerCase()), ...rows];
      at = -1;
      box.innerHTML = list.map((r) => `<a role="option" href="#${esc(r.href)}"><span class="th-ic">${ic(r.icon)}</span><span class="th-m"><b>${esc(r.title)}</b>${r.sub ? `<small>${esc(r.sub)}</small>` : ""}</span><em>${esc(r.kind)}</em></a>`).join("")
        + (busyNow ? `<div class="th-wait"><span class="spin sm"></span> Searching</div>` : `<button type="submit" class="th-all">${ic("search")} ${list.length ? "See all results" : "Search everything"} for “${esc(t)}”</button>`);
      box.hidden = false;
    };
    q.addEventListener("input", () => {
      const t = q.value.trim(); clearTimeout(timer); const my = ++turn;
      if (t.length < 2) { box.hidden = true; return; }
      const old = seen.get(t.toLowerCase());
      if (old && Date.now() - old.at < 60000) return draw(t, old.rows, false);
      draw(t, [], true);
      timer = setTimeout(async () => {
        const rows = await Promise.resolve(window.EO.quickFind?.(t)).then((r) => r || [], () => []);
        if (my !== turn || !box.isConnected) return; // more was typed
        seen.set(t.toLowerCase(), { at: Date.now(), rows }); draw(t, rows, false);
      }, 220);
    });
    q.addEventListener("keydown", (e) => {
      if (box.hidden) return;
      const all = $$("a", box);
      if (e.key === "Escape") { hide(); return; }
      if ((e.key === "ArrowDown" || e.key === "ArrowUp") && all.length) {
        e.preventDefault(); at = (at + (e.key === "ArrowDown" ? 1 : at < 0 ? 0 : -1) + all.length) % all.length;
        all.forEach((a, i) => a.classList.toggle("on", i === at)); all[at].scrollIntoView({ block: "nearest" });
      } else if (e.key === "Enter" && at >= 0) { e.preventDefault(); all[at].click(); }
    });
    box.addEventListener("click", (e) => { if (e.target.closest("a")) { q.blur(); hide(); } });
    $("#tbSearch").addEventListener("submit", hide);
    $("#tbSearch").addEventListener("focusout", (e) => { if (!e.relatedTarget || !$("#tbSearch")?.contains(e.relatedTarget)) setTimeout(() => { if (!$("#tbSearch")?.contains(document.activeElement)) hide(); }, 180); });
  }

  // Notification (bell) and unread message (chat) counters; fetched at most every 15 seconds.
  const badgeState = { at: 0, refreshId: 0, notes: 0, msgs: 0 };
  function paintBadges() {
    const set = (id, n) => { const b = $(id); if (!b) return; b.hidden = !n; b.textContent = n > 99 ? "99+" : String(n || 0); };
    set("#tbBadge", badgeState.notes);
    set("#tbChatBadge", badgeState.msgs);
  }
  async function refreshBadges(force) {
    paintBadges();
    if (!force && Date.now() - badgeState.at < 15000) return;
    badgeState.at = Date.now();
    const refreshId = ++badgeState.refreshId;
    const [n, m] = await Promise.all([
      S.dayOff ? { count: 0 } : sb.from("notifications").select("id", { count: "exact", head: true }).eq("is_read", false).or("link.is.null,link.not.like.chat/*"), // 3.99.334: chat messages are on the Messenger icon
      sb.rpc("unread_messages_count")
    ]);
    if (refreshId !== badgeState.refreshId) return;
    const before = badgeState.notes, beforeMsgs = badgeState.msgs;
    badgeState.notes = n.error ? 0 : n.count || 0;
    if (!m.error) badgeState.msgs = Number(m.data || 0);
    paintBadges();
    if (!n.error && !S.dayOff && (badgeState.lastId == null || badgeState.notes > before)) pushNew().catch(() => {});
    if (!m.error && badgeState.msgSeen && badgeState.msgs > beforeMsgs) pushAlert({ id: "m" + Date.now(), title: badgeState.msgs === 1 ? "New message" : `${badgeState.msgs} new messages`, body: "Open Messages to read", link: "__chat" }); // 3.99.334
    if (!m.error) badgeState.msgSeen = true;
  }
  // 3.99.330: PUSH: a new notification pops up in the portal at once (a transfer, an approval, a message …), and as a
  // phone / computer alert when the portal is in the background and alerts are allowed
  async function pushNew() {
    const { data } = await sb.from("notifications").select("id, title, body, link, created_at").eq("is_read", false).or("link.is.null,link.not.like.chat/*").order("id", { ascending: false }).limit(5);
    const rows = data || [];
    if (badgeState.lastId == null) { badgeState.lastId = rows[0]?.id || 0; return; } // the first look after sign-in: no pop-up for the old ones
    const fresh = rows.filter((x) => x.id > badgeState.lastId);
    if (!fresh.length) return;
    badgeState.lastId = fresh[0].id;
    fresh.reverse().forEach(pushAlert);
  }
  function pushAlert(n) {
    let box = $("#pushBox"); if (!box) { box = document.createElement("div"); box.id = "pushBox"; box.className = "push-box"; document.body.appendChild(box); }
    const el = document.createElement("div"); el.className = "push-alert"; el.setAttribute("role", "status");
    el.innerHTML = `<span class="pa-ic">${ic("bell")}</span><div class="pa-t"><b>${esc(salaryWords(n.title))}</b>${n.body ? `<span>${esc(salaryWords(n.body))}</span>` : ""}</div><button type="button" class="pa-x" aria-label="Close">${ic("x")}</button>`;
    const go = () => { if (n.link === "__chat") { el.remove(); window.EO.openChat?.(); return; } markNotificationsRead(n.id); el.remove();
      const chat = /^chat\/([0-9a-f-]{36})$/i.exec(n.link || ""); if (chat && window.EO.openChat) window.EO.openChat(chat[1]); else if (n.link) location.hash = n.link; };
    el.onclick = (e) => { if (e.target.closest(".pa-x")) { el.remove(); return; } go(); };
    box.prepend(el); setTimeout(() => el.classList.add("in"), 20); setTimeout(() => el.remove(), isPhone() ? 6000 : 9000);
    [...box.children].slice(isPhone() ? 1 : 3).forEach((x) => x.remove()); // 3.99.928: five at once covered the phone; all of them stay under the bell
    try { if ("Notification" in window && Notification.permission === "granted" && document.visibilityState !== "visible") { const sn = new Notification(salaryWords(n.title) || "EMON OVERRUNS ONE", { body: eoShort(salaryWords(n.body)), icon: "brand/icon-192.png", tag: "eo-" + n.id }); sn.onclick = () => { window.focus(); go(); sn.close(); }; } } catch (_) {}
  }
  // 3.99.729: A NEW ANDROID APP FOR OLDER APPS. Apps before 3.3 cannot update themselves, but they show this portal:
  // when GitHub has a newer signed app (release android-v<version> with its .apk), a window offers it every time the
  // app opens. Update Now opens the .apk link; the old app sends links outside the portal to the phone's browser,
  // which downloads it and offers Install (Android always asks the person to tap Install). From 3.3 on the app asks by
  // itself, so this window never shows there. GitHub is asked at most every 6 hours (kept on the phone).
  const appNum = (v) => String(v || "").split(".").map((x) => parseInt(x, 10) || 0);
  const appNewer = (a, b) => { const x = appNum(a), y = appNum(b); for (let i = 0; i < Math.max(x.length, y.length); i++) { if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); } return false; };
  async function androidAppOffer() {
    const A = window.EOAndroid;
    if (!A) return;
    let mine = "";
    try { mine = String(A.version?.() || "3.0"); } catch (e) { mine = "3.0"; }
    if (!appNewer("3.3", mine)) return; // 3.3 and newer update themselves
    let rel = null;
    try { rel = JSON.parse(localStorage.getItem("eo-android-rel") || "null"); } catch (e) {}
    if (!rel || Date.now() - (rel.at || 0) > 6 * 3600e3) {
      try {
        const r = await fetch("https://api.github.com/repos/EmonOverrunsinc/EMON_OVERRUNS_E-PORTAL/releases?per_page=40", { headers: { Accept: "application/vnd.github+json" } });
        if (!r.ok) return;
        let best = null;
        for (const x of await r.json()) {
          const m = /^android-v(\d+(?:\.\d+)*)$/.exec(x.tag_name || ""), apk = (x.assets || []).find((f) => /\.apk$/i.test(f.name) && !/unsigned/i.test(f.name));
          if (m && apk && !x.draft && !x.prerelease && (!best || appNewer(m[1], best.version))) best = { version: m[1], url: apk.browser_download_url, mb: Math.round((apk.size || 0) / 1048576) };
        }
        rel = { at: Date.now(), ...(best || {}) };
        localStorage.setItem("eo-android-rel", JSON.stringify(rel));
      } catch (e) { return; }
    }
    if (!rel?.version || !rel.url || !appNewer(rel.version, mine) || !/^https:\/\/github\.com\/EmonOverrunsinc\//.test(rel.url)) return;
    if ($(".modal.app-update")) return;
    const m = modal("New EMON OVERRUNS ONE App", `<div class="confirm-msg"><p><b>Version ${esc(rel.version)} of the EMON OVERRUNS ONE app is ready</b> (this phone has ${esc(mine)}).</p>
        <p>Tap <b>Update Now</b>: the phone downloads it${rel.mb ? ` (about ${rel.mb} MB)` : ""} and shows <b>Install</b>. Tap Install.</p>
        <p class="muted small">From this version on, the app updates itself.</p></div>`,
      `<button type="button" class="btn" data-later>Later</button><button type="button" class="btn primary" data-now>${ic("download")} Update Now</button>`, { cls: "app-update" });
    $("[data-later]", m.el).onclick = m.close;
    $("[data-now]", m.el).onclick = () => { m.close(); toast("Downloading the new app… When it finishes, tap it and press Install."); location.href = rel.url; };
  }
  if (window.EOAndroid) setTimeout(() => androidAppOffer().catch(() => {}), 3500);
  let pushUser = null;
  let registrationTask = null;
  let registrationUser = null;
  // 3.99.679: the Android app (3.1) has its own phone alerts (Firebase): it answers like Notification.permission
  const appPush = () => !!window.EOAndroid?.pushState;
  const notifyPerm = () => appPush() ? window.EOAndroid.pushState() : ("Notification" in window ? Notification.permission : "default");
  const askNotify = () => !appPush() ? Notification.requestPermission() : new Promise((done) => {
    const t = setTimeout(() => done(window.EOAndroid.pushState()), 60000);
    window.__eoPush = (st) => { clearTimeout(t); done(st); }; window.EOAndroid.askPush(); });
  // 3.99.687: an Android phone gets its alerts only from the portal app (no Chrome alerts): the portal in a phone browser
  // does not ask, and a browser alert address saved before is removed
  const androidWeb = () => !appPush() && !window.EOAndroid && /Android/i.test(navigator.userAgent);
  const supportsPush = () => appPush() ? window.EOAndroid.pushState() !== "off" : !androidWeb() && "Notification" in window && "serviceWorker" in navigator && "PushManager" in window;
  let webPushDropped = false, autoConnectAt = 0;
  async function dropWebPush() {
    if (webPushDropped || !("serviceWorker" in navigator)) return; webPushDropped = true;
    const reg = await navigator.serviceWorker.getRegistration(); const sub = await reg?.pushManager?.getSubscription();
    if (!sub) return;
    await sb.rpc("push_unsubscribe", { p_endpoint: sub.endpoint }).then(() => {}, () => {});
    await sub.unsubscribe().catch(() => {});
  }
  function alertBar() {
    let message, action;
    if (!supportsPush()) {
      const apple = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
      if (androidWeb()) return ""; // alerts come from the portal app
      message = appPush() ? "Phone alerts are not set up yet. EMON HASAN finishes the setup." : apple ? "To get alerts, add EMON OVERRUNS ONE to your Home Screen, then open it there." : "This browser cannot get alerts. Use Chrome or the Android app.";
    } else if (notifyPerm() === "denied") {
      message = "To get alerts, allow notifications for EMON OVERRUNS ONE in your phone or browser settings.";
    } else if (notifyPerm() === "granted" && pushUser === meId()) {
      return "";
    } else {
      // 3.99.692: alerts already allowed but this device not connected yet (the phone's address came late): connect it by
      // itself (at most every 30 seconds), the bar goes away when it is done
      if (notifyPerm() === "granted" && Date.now() - autoConnectAt > 30000) { autoConnectAt = Date.now(); setTimeout(() => pushSubscribe().catch(() => {}), 0); }
      message = "Get alerts when EMON OVERRUNS ONE is closed.";
      action = notifyPerm() === "granted" ? "Connect This Phone" : "Turn On Alerts";
    }
    return `<div class="al-bar${action ? "" : " off"}">${ic("bell")}<span>${message}</span>${action ? `<button type="button" class="btn small primary" data-allow-alerts>${action}</button>` : ""}</div>`;
  }
  function refreshAlertBars() {
    document.querySelectorAll(".al-bar").forEach((bar) => { bar.outerHTML = alertBar(); });
  }
  const b64u = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  const fromB64u = (t) => Uint8Array.from(atob(String(t).replace(/-/g, "+").replace(/_/g, "/") + "===".slice((String(t).length + 3) % 4)), (c) => c.charCodeAt(0));
  async function registerPush(user) {
    if (appPush()) { // 3.99.679: the Android app: its Firebase alert address
      // 3.99.691: right after Allow, Firebase needs a few seconds to make the phone's alert address: wait for it
      let token = window.EOAndroid.pushToken();
      if (!token) window.EOAndroid.pushRetry?.(); // app 3.2: asks Firebase again
      for (let i = 0; !token && i < 40; i++) { await new Promise((ok) => setTimeout(ok, 500)); token = window.EOAndroid.pushToken(); }
      // 3.99.696: the reason from the app (3.2) when Firebase gave no address
      if (!token) { const why = String(window.EOAndroid.pushError?.() || ""); throw new Error(why ? `Firebase gave this phone no alert address (${why}).` : window.EOAndroid.pushError ? "Firebase gave this phone no alert address yet." : "The phone alert address is not ready. Update the EMON OVERRUNS ONE app to 3.2."); }
      const saved = await sb.rpc("push_subscribe", { p_endpoint: "fcm:" + token });
      if (saved.error) throw new Error("The database did not save this phone (" + (saved.error.message || saved.error.code || "error") + ").");
      if (meId() === user) pushUser = user;
      return;
    }
    let { data: pub, error } = await sb.rpc("push_public_key");
    if (error) throw error;
    if (!pub && isAdmin()) {
      const kp = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
      const jwk = await crypto.subtle.exportKey("jwk", kp.privateKey), raw = await crypto.subtle.exportKey("raw", kp.publicKey);
      const setup = await sb.rpc("push_setup", { p_public: b64u(raw), p_private: jwk });
      if (setup.error) throw setup.error;
      pub = setup.data;
    }
    if (!pub) throw new Error("The Director must turn on alerts first.");
    await navigator.serviceWorker.register("sw.js");
    const reg = await navigator.serviceWorker.ready;
    let sub = await reg.pushManager.getSubscription();
    if (sub?.options.applicationServerKey && b64u(sub.options.applicationServerKey) !== pub) {
      await sub.unsubscribe();
      sub = null;
    }
    if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: fromB64u(pub) });
    if (meId() !== user) return;
    const saved = await sb.rpc("push_subscribe", { p_endpoint: sub.endpoint });
    if (saved.error) throw saved.error;
    if (meId() === user) pushUser = user;
  }
  function pushSubscribe() {
    const user = meId();
    if (user && androidWeb()) return dropWebPush().catch(() => {});
    if (!user || !supportsPush() || notifyPerm() !== "granted") return Promise.resolve();
    if (registrationTask && user === registrationUser) return registrationTask;
    registrationUser = user;
    registrationTask = registerPush(user).finally(() => {
      if (registrationUser === user) registrationTask = null;
      refreshAlertBars();
    });
    return registrationTask;
  }
  window.__eoPushToken = () => { pushSubscribe().catch(() => {}); };
  document.addEventListener("click", async (e) => {
    const b = e.target.closest?.("[data-allow-alerts]");
    if (!b || b.disabled) return;
    b.disabled = true;
    try {
      const permission = notifyPerm() === "granted" ? "granted" : await askNotify();
      if (permission === "granted") {
        await pushSubscribe();
        if (pushUser && pushUser === meId()) toast("Alerts are on for this device.");
      } else {
        toast("Allow notifications to get alerts.", true);
      }
    } catch (err) {
      if (pushUser && pushUser === meId()) toast("Alerts are on for this device."); // connected meanwhile (the app sends its address when ready)
      else toast(appPush() && err?.message ? `Could not connect this phone: ${err.message}` : "Could not turn on alerts. Tap Turn On Alerts again.", true);
    } finally { refreshAlertBars(); }
  });
  const refreshBadge = () => refreshBadges(true);
  const notificationInbox = (history, days = null) =>
    sb.rpc("notification_inbox", days == null ? { p_history: history } : { p_history: history, p_days: days }, { get: true });

  async function refreshNotifications() {
    document.dispatchEvent(new Event("portal-notifications-changed"));
    await Promise.all([refreshBadge(), $("#mailPop:not([hidden])") ? loadMail() : null]);
  }

  async function markNotificationsRead(id) {
    let query = sb.from("notifications").update({ is_read: true }).eq("is_read", false);
    if (id != null) query = query.eq("id", id);
    else query = query.or("link.is.null,link.not.like.chat/*");
    const { error } = await query;
    if (error) return fail(error, "Could not mark as read");
    await refreshNotifications();
  }

  // 3.99.226: who sent a notification: the portal (✔) or a person (the Director ✔ in gold)
  const noteFrom = (n) => {
    const sys = !n.sender_name || n.sender_role === "system", boss = n.sender_role === "admin";
    return `<span class="mail-from${sys ? " sys" : ""}">${sys ? "EMON OVERRUNS ONE" : boss ? bossName(n.sender_name, "admin") : esc(n.sender_name)}${sys || boss ? ` <i class="vf" title="Verified">${ic("check")}</i>` : ""}${boss ? ` ${titleHtml("admin", S.profile?.role === "admin" ? S.position : "")}` : ""}</span>`;
  };
  const declineLabels = { device: "Block", closure: "Refuse", customer: "Cancel Order", purchase: "Cancel" };
  const savedNote = (n) => /^\d+$/.test(String(n.id));
  function notificationActions(n) {
    if (!n.request) return n.done_at ? '<span class="done-mark">✓ DONE</span>' : "";
    const { kind } = n.request;
    const reject = declineLabels[kind] || "Reject";
    return `<button type="button" class="btn small ok" data-note-action="approve" data-note-id="${esc(n.id)}">${ic("check")} Approve</button>`
      + `<button type="button" class="btn small" data-note-action="reject" data-note-id="${esc(n.id)}">${ic("x")} ${reject}</button>`;
  }

  function bindNotificationActions(box, rows) {
    const notes = new Map(rows.map((n) => [String(n.id), n]));
    $$("[data-note-action]", box).forEach((button) => (button.onclick = async () => {
      const n = notes.get(button.dataset.noteId);
      const { kind, id, revision } = n.request;
      const action = button.dataset.noteAction;
      const controls = $$("[data-note-action]", button.parentElement);
      controls.forEach((control) => (control.disabled = true));
      try {
        let reason = null;
        if (action === "reject") {
          const label = declineLabels[kind] || "Reject";
          const askReason = kind === "insurance";
          if (!(await confirmBox(`${label}: <b>${esc(n.title)}</b>?${askReason ? '<label>Reason<textarea id="noteRejectReason" required></textarea></label>' : ""}`, {
            title: "Notification", ok: label,
            validate: askReason ? (el) => {
              const input = $("#noteRejectReason", el);
              reason = input.value.trim();
              input.setCustomValidity(reason ? "" : "Enter a reason.");
              if (!input.reportValidity()) return false;
              return true;
            } : null
          }))) return;
        }
        const { data, error } = await sb.rpc("notification_decide", {
          p_kind: kind, p_id: id, p_revision: revision, p_action: action, p_note: reason
        });
        if (error && /VERIFY FIRST/.test(error.message || "")) location.hash = "requests"; // 3.99.745: the printed paper must match first
        else if (error) fail(error, "Could not decide the request");
        else if (data === "resolved") toast("This request is no longer pending.");
        else toast(action === "approve" ? "Approved." : "Done.");
        await refreshNotifications();
      } finally {
        controls.forEach((control) => (control.disabled = false));
      }
    }));
  }

  let mailLoad = 0;
  async function loadMail() {
    const load = ++mailLoad;
    const box = $("#mailList"); if (!box) return;
    const { data, error } = await notificationInbox(300, 30);
    if (load !== mailLoad || !box.isConnected) return;
    if (error) { box.innerHTML = '<div class="empty">Notifications could not be loaded.</div>'; return; }
    const { rows } = data;
    if (!rows.length) { box.innerHTML = '<div class="empty">No notifications yet.</div>'; return; }
    const unread = rows.filter((n) => !n.is_read).length;
    box.innerHTML = `${alertBar()}<div class="mail-top"><span>${unread ? `${unread} unread` : "All read"}</span><button type="button" class="btn small" id="mailAllRead"${unread ? "" : " disabled"}>${ic("check")} Mark All as Read</button></div>`
      + rows.map((n) => {
        const content = `${noteFrom(n)}<b>${esc(salaryWords(n.title))}</b><span>${esc(salaryWords(n.body))}</span><small>${esc(timeAgo(n.created_at))}</small>`;
        const item = n.link || savedNote(n) ? `<a class="mail-item ${n.is_read ? "" : "unread"}" href="#${esc(n.link || "dashboard")}"${savedNote(n) ? ` data-note-read="${esc(n.id)}"` : ""}>${content}</a>`
          : `<div class="mail-item ${n.is_read ? "" : "unread"}">${content}</div>`;
        const actions = notificationActions(n);
        return `<div class="mail-wrap">${item}${actions ? `<div class="mail-act">${actions}</div>` : ""}</div>`;
      }).join("");
    bindNotificationActions(box, rows);
    $$("[data-note-read]", box).forEach((a) => (a.onclick = () => markNotificationsRead(a.dataset.noteRead)));
    $("#mailAllRead").onclick = () => markNotificationsRead();
  }

  // Presence ("active now" in Messages) and badge refresh while signed in.
  let timers = [];
  function startTimers() {
    if (timers.length) return;
    const beat = () => { if (S.session && document.visibilityState === "visible") sb.rpc("touch_presence").then(() => {}, () => {}); };
    beat();
    pushSubscribe().catch(() => {});
    timers = [
      setInterval(beat, 60000),
      setInterval(() => { if (S.session && document.visibilityState === "visible") {
        refreshBadges(true);
        window.EO.workdayGate?.(); // SQL 359: a day off starts and ends while the page is open too (asked every 2 minutes)
        if ($("#mailPop:not([hidden])")) loadMail();
      } }, 30000)
    ];
  }
  function stopTimers() { timers.forEach(clearInterval); timers = []; }

  // Scanner: camera (QR or PDF417) or a photo of the code.
  // 3.27: the camera is started here, the back camera first and else any camera (some phones refuse the back camera
  // setting). When it cannot start, the dialog says why, with Try Again and Open Camera (a picture of the code taken
  // with the phone's camera app).
  const CAM_BLOCKED = "The camera is blocked for this website. Tap the icon left of the web address → Permissions → Camera → Allow (on Android also check Settings → Apps → Chrome → Permissions → Camera), then press Try Again.";
  const CAM_BUSY = "The camera is busy or could not start. Close other apps that use the camera, then press Try Again.";
  const CAMERA_PROBLEM = { NotAllowedError: CAM_BLOCKED, SecurityError: CAM_BLOCKED, NotReadableError: CAM_BUSY, AbortError: CAM_BUSY, NotFoundError: "No camera was found on this device.", OverconstrainedError: "No camera was found on this device." };
  // 3.27.2: the QR is on the back of the card, so the back camera is wanted. When the phone gives the front camera,
  // each back camera of the phone (main, wide, zoom) is tried by name; the front camera comes back only when none starts.
  const getCam = (video) => navigator.mediaDevices.getUserMedia({ video, audio: false });
  const isFront = (track) => track.getSettings?.().facingMode === "user" || /front|selfie/i.test(track.label);
  const cameras = async () => (await navigator.mediaDevices.enumerateDevices()).filter((c) => c.kind === "videoinput");
  // 3.35: a sharp picture (asked for; a phone gives 640 × 480 otherwise, too little for a dense PDF417): full HD for the
  // phone's own barcode reader, HD for ZXing (a bigger picture would make each try slower)
  const CAM_SIZE = { hd: { width: { ideal: 1920 }, height: { ideal: 1080 } }, sd: { width: { ideal: 1280 }, height: { ideal: 720 } } };
  async function openCamera(deviceId, size = {}) {
    if (deviceId) return getCam({ deviceId: { exact: deviceId }, ...size }); // Switch Camera
    let stream, last;
    for (const video of [{ facingMode: { ideal: "environment" }, ...size }, true]) {
      try { stream = await getCam(video); break; }
      catch (e) { last = e; if (CAMERA_PROBLEM[e.name] === CAM_BLOCKED) break; } // blocked: another camera will not help
    }
    if (!stream) throw last;
    if (!isFront(stream.getVideoTracks()[0])) return stream;
    const backs = (await cameras()).filter((c) => /back|rear|environment/i.test(c.label));
    if (!backs.length) return stream; // only a front camera (a laptop)
    stream.getTracks().forEach((t) => t.stop()); // a phone opens one camera at a time
    await new Promise((ok) => setTimeout(ok, 400));
    for (const c of backs) { try { return await getCam({ deviceId: { exact: c.deviceId }, ...size }); } catch (_) { /* the next back camera */ } }
    stream = await getCam(true);
    stream.backFailed = true;
    return stream;
  }
  // 3.37 keep: the camera stays open and every new code is given at once (the boxes of an order, one after another); what
  // onText gives back shows under the picture, and a code read before is not given again. onClose: when the scanner closes.
  function scanDialog(onText, { title = "Scan QR Code / Barcode", hint = "Point the camera at the QR code or barcode.", photo = true, keep = false, onClose = null } = {}) {
    let reader = null, stream = null, run = 0, done = false;
    const seen = new Set();
    // 3.35: one camera at a time: Try Again, Switch Camera and Close first stop the camera in use (also one still starting)
    const stop = () => {
      run++;
      try { reader?.reset(); } catch (_) {}
      reader = null;
      stream?.getTracks().forEach((t) => t.stop());
      stream = null;
    };
    const m = modal(title, `<div class="scan-view"><video id="scVideo" playsinline muted autoplay></video><div class="scan-frame"><i></i></div></div>
      <div id="scMsg" class="scan-msg">${esc(hint)}</div>`,
      `${photo ? `<label class="btn" for="scImg">${ic("image")} Use a Photo</label>` : ""}<input type="file" id="scImg" accept="image/*" hidden>
      <button type="button" class="btn" id="scSwitch" hidden>Switch Camera</button><button type="button" class="btn" id="scRetry" hidden>Try Again</button><label class="btn primary" for="scCap" id="scCapL" hidden>${ic("camera")} Open Camera</label><input type="file" id="scCap" accept="image/*" capture="environment" hidden>
      <button type="button" class="btn" data-close>Close</button>`,
      { cls: "scan-modal", onClose: () => { stop(); if (onClose) onClose(); } });
    const d = m.el;
    const msg = (t) => { const el = $("#scMsg", d); if (el) el.textContent = t; };
    const finish = (text) => {
      if (done) return;
      if (!keep) { done = true; m.close(); onText(text); return; }
      if (seen.has(text)) return;
      seen.add(text);
      try { navigator.vibrate?.(60); } catch (_) {}
      Promise.resolve(onText(text)).then((note) => { if (note && d.isConnected) msg(note); }, (e) => { if (d.isConnected) msg(e?.message || String(e)); });
    };
    $("[data-close]", d).onclick = m.close;
    $("#scImg", d).onchange = $("#scCap", d).onchange = async (e) => {
      const f = e.target.files[0]; if (!f) return;
      msg("Reading the photo…");
      try { finish(await decodeImageFile(f)); }
      catch (err) { msg(err.message); }
      e.target.value = "";
    };
    const noCamera = (e) => {
      if (done || !d.isConnected) return;
      d.classList.add("nocam"); $("#scRetry", d).hidden = $("#scCapL", d).hidden = false;
      msg(`${CAMERA_PROBLEM[e?.name] || "The camera could not start."} Or press Open Camera to take a picture of the code.${e?.name ? ` (${e.name})` : ""}`);
    };
    let cams = [], current = "";
    const start = async (deviceId) => {
      stop(); // the camera in use is closed first
      const my = run, live = () => my === run && !done && d.isConnected;
      d.classList.remove("nocam", "front"); $("#scRetry", d).hidden = true; msg(hint);
      if (!navigator.mediaDevices?.getUserMedia) return noCamera(null);
      const det = await nativeReader();
      const lib = det ? null : need("zxing"); // ZXing loads while the camera starts
      lib?.catch(() => {});
      const jql = det ? null : need("jsqr").catch(() => null); // 3.78.3: and jsQR (QR codes on iPhone)
      let s;
      try { s = await openCamera(deviceId, CAM_SIZE.hd); } // 3.99.22: full HD also on iPad / iPhone (the thin bars of a PDF417 need it)
      catch (e) { if (live()) noCamera(e); return; }
      if (!live()) return s.getTracks().forEach((t) => t.stop()); // closed, or started again, while the camera started
      stream = s;
      const track = s.getVideoTracks()[0];
      current = track.getSettings?.().deviceId || "";
      try { const cap = track.getCapabilities?.() || {}; if (cap.focusMode?.includes("continuous")) track.applyConstraints({ advanced: [{ focusMode: "continuous" }] }).catch(() => {}); } catch (_) {} // sharp at a short distance
      d.classList.toggle("front", isFront(track)); // the front camera is shown like a mirror
      if (!det) { $("#scCapL", d).hidden = false; $("#scCapL", d).innerHTML = `${ic("camera")} Take Photo`; msg(`${hint} A long barcode (PDF417): hold closer, about 15 cm, so it fills the box, or press Take Photo.`); }
      if (s.backFailed) { $("#scCapL", d).hidden = false; msg("The front camera is on. Press Switch Camera for the back camera."); }
      cameras().then((list) => { if (live()) { cams = list; $("#scSwitch", d).hidden = cams.length < 2; } }, () => {});
      const video = $("#scVideo", d);
      if (det) {
        video.srcObject = s;
        video.play().catch(() => {});
        const look = async () => {
          if (!live()) return;
          if (video.readyState >= 2) {
            try { const [code] = await det.detect(video); if (code?.rawValue && live()) { finish(code.rawValue); if (!keep) return; } }
            catch (_) { /* the next picture */ }
          }
          setTimeout(look, 80);
        };
        return look();
      }
      let Z;
      try { Z = await lib; } catch (err) { if (live()) msg(err.message); return; }
      if (!live()) return;
      reader = new Z.BrowserMultiFormatReader(new Map([[Z.DecodeHintType.POSSIBLE_FORMATS, zxFormats(Z)], [Z.DecodeHintType.TRY_HARDER, true]]));
      reader.decodeFromStream(s, video, (res) => { if (res && live()) finish(res.getText()); }).catch((e) => { if (live()) noCamera(e); });
      // 3.78.3: jsQR looks at the same picture several times a second (ZXing alone often misses a QR code on iPhone)
      const jsQR = await jql;
      if (!jsQR || !live()) return;
      const cv = document.createElement("canvas"), g = cv.getContext("2d", { willReadFrequently: true });
      // 3.99.22: every other look, the middle of the picture at the camera's full size goes to a PDF417 reader alone
      // (faster than trying every kind of code; a PDF417 is wide and its bars thin)
      const pc = document.createElement("canvas"), pg = pc.getContext("2d", { willReadFrequently: true });
      const p417 = new Z.PDF417Reader(), pHints = new Map([[Z.DecodeHintType.TRY_HARDER, true]]);
      let tick = 0;
      const readPdf417 = (vw, vh) => {
        const cw = Math.round(vw * 0.9), ch = Math.round(vh * 0.6);
        pc.width = cw; pc.height = ch;
        pg.drawImage(video, Math.round((vw - cw) / 2), Math.round((vh - ch) / 2), cw, ch, 0, 0, cw, ch);
        for (const Bin of [Z.HybridBinarizer, Z.GlobalHistogramBinarizer]) {
          try { return p417.decode(new Z.BinaryBitmap(new Bin(new Z.HTMLCanvasElementLuminanceSource(pc))), pHints).getText(); } catch (_) { /* not this way */ }
        }
        return "";
      };
      const scan = () => {
        if (!live()) return;
        const vw = video.videoWidth, vh = video.videoHeight;
        if (video.readyState >= 2 && vw && vh && ++tick % 2 === 0) {
          try { const t = readPdf417(vw, vh); if (t && live()) { finish(t); if (!keep) return; } } catch (_) { /* the next picture */ }
        }
        if (video.readyState >= 2 && vw && vh) {
          const k = Math.min(1, 960 / Math.max(vw, vh));
          cv.width = Math.round(vw * k); cv.height = Math.round(vh * k);
          try {
            g.drawImage(video, 0, 0, cv.width, cv.height);
            const r = jsQR(g.getImageData(0, 0, cv.width, cv.height).data, cv.width, cv.height, { inversionAttempts: "attemptBoth" });
            if (r?.data && live()) { finish(r.data); if (!keep) return; }
          } catch (_) { /* the next picture */ }
        }
        setTimeout(scan, 150);
      };
      scan();
    };
    $("#scRetry", d).onclick = () => start();
    $("#scSwitch", d).onclick = () => { const i = cams.findIndex((c) => c.deviceId === current); start(cams[(i + 1) % cams.length]?.deviceId); };
    start();
  }
  // Customer QR: the customer's Public ID key, like a crypto wallet address (EO + 40 letters and numbers).
  // Older customer QR codes read EMONCUST|<public id>|<account no>.
  // Document barcodes (EMONINV|…, EMONPAY|…, EMONBD|…, EMONORDER|…) and verification links open the Verification page.
  const isCustKey = (t) => /^EO[0-9a-f]{40}$/i.test(String(t || "").trim());
  async function openScanned(text) {
    const t = String(text || "").trim();
    if (!t) return;
    // 3.39: an order paper (the secret code in its barcode, or its QR code) opens its Complete Delivery page, for anyone
    const dv = window.EO.deliveryHashOf?.(t);
    if (dv) { location.hash = dv; return true; }
    if (/#verify\//i.test(t)) { location.hash = "verify/" + encodeURIComponent(t.replace(/^.*#verify\//i, "")); return; }
    // 3.21: an employee ID card: whose it is and whether it is valid (its private code never goes into the address bar)
    if (/^EMONID\|/i.test(t)) { window.EO.showCardCheck?.(t); return true; }
    // 3.99.451: a customer's UID QR (EMONUID|12 digits) opens that customer (or employee) for the office
    const uq = /^EMONUID\|(\d{12})$/i.exec(t);
    if (uq) {
      const { data: hit } = await Promise.resolve(sb.rpc("uid_find", { p_q: uq[1] })).then((r) => r, () => ({ data: null }));
      if (hit?.id) { location.hash = hit.kind === "customer" ? `customer/${hit.id}` : `employee/${hit.id}`; return true; }
      toast("This UID is not found.", true); return true;
    }
    const key = isCustKey(t);
    if (key || t.startsWith("EMONCUST|")) {
      const q = sb.from("customers").select("id");
      const { data } = await (key ? q.ilike("public_id", t) : q.eq("account_no", t.split("|")[2] || "")).maybeSingle();
      if (data && canOpen("customer")) { location.hash = "customer/" + data.id; return; }
      if (key) { location.hash = "verify/" + encodeURIComponent(t); return; }
    }
    // 3.37: a purchase order's barcode opens that order (3.38.1: OR-202610-0001; CO- on the orders printed before)
    const co = /^EMONCO\|((?:CO|OR|PO)-\d{6}-\d+)/i.exec(t);
    if (co && canOpen("custorder")) { location.hash = "custorder/" + co[1].toUpperCase(); return true; }
    // 3.99.56: the PDF417 of a box (the box search print) opens that box
    const bx = /^EMONBOX\|(.{1,60})$/i.exec(t);
    if (bx && isStaff()) { location.hash = "find/" + encodeURIComponent(bx[1].trim()); return true; }
    // 3.99.137: an e-bill's PDF417 opens that e-bill
    const eb = /^EMONEB\|(.{1,60})$/i.exec(t);
    if (eb && canOpen("stockbill")) {
      const { data } = await sb.from("stock_bills").select("id").eq("bill_no", eb[1].trim()).maybeSingle();
      if (data) { location.hash = "stockbill/" + data.id; return true; }
    }
    // 3.1: a QC form barcode opens that QC form
    const qc = /^EMONQCK?\|(QC-\d{4}-\d+)/i.exec(t);
    if (qc && canOpen("qc")) {
      const { data } = await sb.from("qc_tests").select("id").eq("qc_no", qc[1].toUpperCase()).maybeSingle();
      if (!data) { toast("No QC form found for that code.", true); return false; }
      location.hash = "qc/" + data.id;
      return true;
    }
    // 3.94: the QR code or the barcode of a collection voucher opens that voucher
    const cvm = /^EMONCV\|(CV-\d{6}-\d+)/i.exec(t);
    if (cvm && isStaff() && canOpen("collection")) {
      const { data } = await sb.from("collection_vouchers").select("id").eq("cv_no", cvm[1].toUpperCase()).maybeSingle();
      if (!data) { toast("No collection voucher found for that code.", true); return false; }
      location.hash = "collection/" + data.id;
      return true;
    }
    if (cvm) { location.hash = "verify/" + cvm[1].toUpperCase(); return; } // 3.95: anyone else: the Verification page (never the key)
    // 3.99.545: the office: a paper's barcode (invoice, receipt, return, coverage, PO, payslip, project, employee) opens that paper
    const dm = /^EMON(INV|PAY|CM|INS|PO|PS|PRJ|EMP)\|([^|]{1,60})/i.exec(t);
    const DOC_SCAN = { INV: ["customer_invoices", "invoice_no", "invoice"], PAY: ["payments_received", "receipt_no", "payment"], CM: ["credit_memos", "memo_no", "creditmemo"],
      INS: ["order_insurance", "ins_no", "insurance"], PO: ["purchase_orders", "po_no", "po"], PS: ["payslips", "payslip_no", "payslip"], PRJ: ["projects", "project_no", "project"], EMP: ["employees", "employee_no", "employee"] };
    if (dm && isStaff()) {
      const [tb, col, route] = DOC_SCAN[dm[1].toUpperCase()];
      if (canOpen(route)) {
        const { data } = await Promise.resolve(sb.from(tb).select("id").eq(col, dm[2].trim()).limit(1).maybeSingle()).then((r) => r, () => ({ data: null }));
        if (data) { location.hash = `${route}/${data.id}`; return true; }
      }
    }
    const ja = /^EMONJA\|(.{1,40})$/i.exec(t); // 3.99.849: the paper of an employee application opens it (Director); all others: Verification
    if (ja && isAdmin()) {
      const { rows } = (await window.EO.applicationList?.()) || {}, a = rows?.find((x) => x.no === ja[1].trim().toUpperCase());
      if (a) { location.hash = "application/" + a.id; return; }
    }
    if (/^EMON[A-Z]*\|/.test(t)) { location.hash = "verify/" + encodeURIComponent(t); return; }
    // 3.99.60: a box sticker (the serial no with QTY, STYLE, BATCH … in its code) opens that box, not a search of all its words
    if (isStaff() && window.EO.readLabel && /\s|[|;,]/.test(t)) {
      const sn = window.EO.readLabel(t).serial_no;
      if (sn && sn.length >= 5 && /\d/.test(sn)) { location.hash = "find/" + encodeURIComponent(sn); return true; }
    }
    location.hash = "find/" + encodeURIComponent(t);
  }
  // 3.99.179: the PAGE FOOTER of every page: TOTAL DATA FOUND (the list's count), the server, the location and the rights
  const pageFoot = () => `<footer class="page-foot">
    <div class="pf-copy">ALL RIGHTS RESERVED BY ${esc(C.company.name)} <span class="nw">© 2023–${new Date().getFullYear()}</span></div></footer>`;
  const setRecords = (txt) => {
    const e = $("#sbRecords"); if (e) e.textContent = txt;
    const t = $("#pgTotal"), n = /:\s*(\d+)\s*$/.exec(String(txt || ""));
    if (t) { t.hidden = !n; if (n) t.querySelector("b").textContent = Number(n[1]).toLocaleString("en-US"); }
  };

  // ---------- grid ----------
  // 3.99.877: A RECORD OF A LIST ON THE PHONE IS ONE LINE: a mark, the name, its number and date under it, and at the right
  // the amount with its status. Made from the columns of the list; the other columns stand in small words under the name.
  // A list with a button or a box to fill in in its rows keeps the card.
  const NAME_COL = /^(name|full name|customer|customer name|company|employee|store|shop|supplier|person|title|project|item|product)$/i;
  const MONEY_COL = [/^amount/i, /^(grand )?total( amount)?$/i, /balance/i, /amount|salary|price|sales|due$|total/i];
  const DAY_COL = /date|^day$|^time$|^when$/i, NO_COL = /^(rank|no\.?|#)?$/i, NOTHING = /^(—|–|-|0|0\.00)$/;
  const LONG_MONTH = /\b(JAN|FEB|MAR|APR|JUN|JUL|AUG|SEP|OCT|NOV|DEC)(?:UARY|RUARY|CH|IL|E|Y|UST|TEMBER|OBER|EMBER)(?=(?: |&nbsp;|\u00a0)\d)/g; // DECEMBER 30 2026 is DEC 30 2026 in a line
  const bare = (h) => String(h ?? "").replace(/<[^>]*>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();
  function phoneLine(cols) {
    const label = (c) => c.label || "", shown = (c) => c.phone !== false;
    let name = cols.findIndex((c) => c.line === "title");
    if (name < 0) name = cols.findIndex((c) => NAME_COL.test(label(c)));
    if (name < 0) name = cols.findIndex((c) => !c.num && shown(c) && !NO_COL.test(label(c)));
    if (name < 0) return null;
    let money = cols.findIndex((c) => c.line === "amount"); // 3.99.879: a list says it itself: { line: "title" } and { line: "amount" }
    if (money < 0) for (const re of MONEY_COL) { money = cols.findIndex((c) => c.num && re.test(label(c))); if (money >= 0) break; }
    const state = cols.findIndex((c, j) => j !== name && /status$/i.test(label(c)));
    const person = /^(name|full name|customer|customer name|employee|person)$/i.test(label(cols[name]));
    const named = name, first = cols.findIndex((c) => !c.num && shown(c) && !NO_COL.test(label(c)));
    return (cells) => {
      name = NOTHING.test(bare(cells[named])) || !bare(cells[named]) ? first : named; // no name written: the number of the record is the title
      const title = bare(cells[name]);
      if (!title || cells.some((h) => /<(button|input|select|textarea|img|canvas)\b/i.test(h))) return "";
      const words = [[], []];
      cols.forEach((c, j) => {
        const v = bare(cells[j]), l = label(c);
        if ([name, money, state].includes(j) || !shown(c) || !v || NOTHING.test(v)) return;
        const small = c.num || NO_COL.test(l), withName = small || (!DAY_COL.test(l) && /^\d{1,4}$/.test(v));
        words[small ? 1 : 0].push(`<span>${withName ? `${esc(l)} ` : ""}${cells[j].replace(/<br\s*\/?>/gi, " ").replace(LONG_MONTH, (m, a) => a)}</span>`);
      });
      const letters = initials(title.replace(/[^\p{L}\s]/gu, " "));
      return `<td class="pl"><span class="pl-av" aria-hidden="true">${person && name === named && letters !== "?" ? esc(letters) : ic("doc")}</span>
        <span class="pl-m"><span class="pl-t">${cells[name]}</span>${words.map((w) => (w.length ? `<span class="pl-s">${w.join("")}</span>` : "")).join("")}</span>
        ${money >= 0 || state >= 0 ? `<span class="pl-r">${money >= 0 ? `<b>${cells[money]}</b>` : ""}${state >= 0 ? cells[state] : ""}</span>` : ""}</td>`;
    };
  }
  // 3.99.771: EMON HASAN selects records in any list and saves them (modules3.js): the rows of the newest lists are kept for it
  const gridKept = new Map(); let gridNo = 0;
  function grid({ cols, rows, onRow, rowCls, pick, foot, group, empty = "No records match these options.", limit = 15, latest = "start" }) {
    if (!rows.length) return `<div class="grid-wrap"><div class="empty">${esc(empty)}</div></div>`;
    // 3.83: a column can be left out on a phone (phone: false) or let its words go on 2 lines there (wrap: true)
    const cls = (c) => [c.num ? "num" : "", c.phone === false ? "no-phone" : "", c.pad === false ? "no-pad" : "", c.wrap ? "wrap" : ""].filter(Boolean).join(" ");
    const head = cols.map((c) => `<th class="${cls(c)}" scope="col">${esc(c.label)}</th>`).join("");
    // 3.99.179: only the latest 15 rows are shown (latest "end": the last 15 of a list in the oldest-first order); the others
    // stay in the page (hidden) for "Show All", and the search bar at the top finds any of them
    const cap = !group && limit > 0 && rows.length > limit;
    const hide = (i) => cap && (latest === "end" ? i < rows.length - limit : i >= limit);
    // 3.99.622: each cell carries its column's name: on a phone a row is shown as a card ("LABEL ··· value")
    const lab = (c) => (c.label ? ` data-label="${esc(c.label)}"` : "");
    const line = onRow && isPhone() ? phoneLine(cols) : null;
    const short = onRow && winWidth() <= 1194; // 3.99.928: DEC 30 2026 in the lists of an iPad, so the last columns are in view
    const rowHtml = (r, i) => {
      const cells = cols.map((c) => (c.html ? c.html(r) : esc(c.get(r)))).map((h) => (short ? String(h ?? "").replace(LONG_MONTH, (m, a) => a) : h));
      const one = line ? line(cells) : "";
      return `<tr class="${onRow ? "click" : ""}${one ? " has-line" : ""}${rowCls ? ` ${rowCls(r)}` : ""}${hide(i) ? " g-more" : ""}" data-i="${i}"${hide(i) ? " hidden" : ""}>${cols.map((c, k) => `<td class="${cls(c)}"${lab(c)}>${cells[k]}</td>`).join("")}${one}</tr>`;
    };
    let bodyHtml = "";
    if (group) {
      const groups = new Map();
      rows.forEach((r, i) => { const g = group(r); if (!groups.has(g)) groups.set(g, []); groups.get(g).push([r, i]); });
      for (const [g, list] of groups) {
        bodyHtml += `<tr class="g-group"><td colspan="${cols.length}" style="background:var(--grid-head);font-weight:bold">${esc(g)} (${list.length})</td></tr>`;
        bodyHtml += list.map(([r, i]) => rowHtml(r, i)).join("");
      }
    } else bodyHtml = rows.map(rowHtml).join("");
    // 3.99.633: record lists (a row opens a record) show no grand total; item tables keep their TOTAL line
    const footHtml = foot && !onRow ? `<tfoot><tr>${cols.map((c) => `<td class="${cls(c)}"${lab(c)}>${foot[c.key] ?? ""}</td>`).join("")}</tr></tfoot>` : "";
    const canPick = S.mainDirector && (onRow || pick) && !location.hash.startsWith("#dashboard");
    if (canPick) { gridKept.set(++gridNo, { cols, rows }); if (gridKept.size > 40) gridKept.delete(gridKept.keys().next().value); }
    return `<div class="grid-wrap"${canPick ? ` data-g="${gridNo}"` : ""}>${canPick ? `<div class="g-pick"><button type="button" class="btn small" data-pick>${ic("check")} Select</button></div>` : ""}
      <div class="grid-scroll"><table class="grid cards"><thead><tr>${head}</tr></thead><tbody>${bodyHtml}</tbody>${footHtml}</table></div>
      ${cap ? `<div class="grid-foot g-cap"><button type="button" class="btn small g-all">Show All ${rows.length}</button></div>` : ""}</div>`;
  }
  document.addEventListener("click", (e) => {
    const b = e.target.closest?.(".g-all");
    if (!b) return;
    const w = b.closest(".grid-wrap");
    const box = b.closest("[id]"), main = b.closest("#main"); // remembered for Back
    if (box && main && box !== main) main.dataset.all = [...new Set([...(main.dataset.all || "").split(" ").filter(Boolean), box.id])].join(" ");
    w?.querySelectorAll("tr.g-more").forEach((tr) => { tr.hidden = false; tr.classList.remove("g-more"); });
    b.parentElement.remove();
  });
  // 3.81: EVERY table of the portal that is a little wider than its place is zoomed out to fit (all columns seen, the
  // same order): the lists, the stock bill, the customer's own history and the tables in a window. Down to 72% on an
  // iPad / phone (80% on a computer); one still too wide says so: "swipe sideways" and a shadow at the edge with more.
  // A table to type in (boxes in it) keeps its size.
  const FIT = ".grid-scroll, .sbt-wrap, .tblwrap, .co-wrap";
  // 3.99.569: a table fitted before and not changed since (same place, rows, words and width) is not measured again
  // (the fit ran again after every change on the page, each time with up to 6 layouts per wide table)
  const fitted = new WeakMap();
  const fitKey = (box, t, floor) => `${floor}|${box.clientWidth}|${box.scrollWidth}|${t.rows.length}|${t.textContent.length}`;
  function fitTable(box, t, floor) {
    if (!box || !t || t.querySelector("input, select, textarea")) return;
    if (fitted.get(t) === fitKey(box, t, floor)) return;
    fitTableNow(box, t, floor);
    fitted.set(t, fitKey(box, t, floor));
  }
  function fitTableNow(box, t, floor) {
    if (t.style.zoom) t.style.zoom = "";
    const sw = box.scrollWidth, cw = box.clientWidth;
    // 3.99.4: a table that fits with only a little more zoom gets it (the Payment list on an iPad: no column cut off);
    // one that would need much more keeps the usual zoom and is swiped sideways
    // 3.99.5: the fit is checked again after it is set (an iPad does not make small text as narrow as the zoom says, so
    // the last column was still cut off): up to 4 times a little smaller, until nothing is cut off
    if (sw > cw + 4 && cw > 0) {
      const low = floor - 0.14;
      let z = Math.floor((cw / sw) * 1000) / 1000;
      if (z < low) t.style.zoom = floor;
      else {
        t.style.zoom = z;
        for (let i = 0; i < 4 && box.scrollWidth > box.clientWidth + 1; i++) {
          z = Math.floor(z * (box.clientWidth / box.scrollWidth) * 1000) / 1000 - 0.004;
          if (z < low) { z = floor; t.style.zoom = z; break; }
          t.style.zoom = z;
        }
      }
    }
    (box.classList.contains("grid-scroll") ? box.parentElement : box)?.classList.toggle("wide", box.scrollWidth > box.clientWidth + 4);
  }
  // 3.91.1: the blocks of details of one page (one under the other on an iPad) get the same label width, so all the
  // values start on one straight line (each block sized its labels by its own longest one)
  // 3.99.815: only when its words or its width changed (it ran after every change on the page, with a new layout each time)
  const fitFor = new WeakMap();
  const sameFit = (el, key) => { const k = `${document.fonts?.status}|${key}`; if (fitFor.get(el) === k) return true; fitFor.set(el, k); return false; };
  const alignFields = () => $$(".formgrid").forEach((g) => {
    const fs = [...g.children].filter((x) => x.classList.contains("fields"));
    if (fs.length && sameFit(g, `${g.clientWidth}|${fs.map((f) => f.textContent.length + (f.hidden ? "h" : "") + f.children.length)}`)) return;
    if (g.style.getPropertyValue("--lab")) g.style.removeProperty("--lab");
    if (fs.length < 2) return;
    const tracks = fs.map((f) => getComputedStyle(f).gridTemplateColumns.split(" ")).filter((t) => t.length === 2);
    const w = Math.max(0, ...tracks.map((t) => parseFloat(t[0]) || 0));
    if (w > 0 && w < g.clientWidth * 0.5) g.style.setProperty("--lab", Math.ceil(w) + "px");
  });
  // 3.99.17: the value of a small box (a profile's Contact Person, Last Paid ...; an invoice's Total, Due Date) stays on
  // ONE line: its writing gets smaller until it fits (down to 12 px); a profile box whose value is still too long gets
  // twice the width (a long name); only then does it go on 2 lines at a space
  const shrink = (b, min) => {
    const room = b.clientWidth;
    let fs = parseFloat(getComputedStyle(b).fontSize);
    for (let i = 0; i < 6 && room && b.scrollWidth > room + 0.5 && fs > min; i++) { fs = Math.max(min, Math.floor(fs * (room / b.scrollWidth) * 10) / 10 - 0.2); b.style.fontSize = fs + "px"; }
    return !room || b.scrollWidth <= room + 0.5;
  };
  // 3.99.481: all boxes reset first, then measured together, then sized together (one layout, not one per box);
  // only a box still too long after that is fitted one by one
  const fitBoxes = () => {
    const bs = $$("#main .idbox > b, #main .rec-tile > b");
    if (!bs.length) return;
    const main = $("#main");
    if (sameFit(main, `${main.clientWidth}|${bs.length}|${bs.map((b) => b.textContent + (b.offsetParent ? "" : "h")).join("|")}`)) return;
    bs.forEach((b) => { b.parentElement.classList.remove("ib-wide"); b.style.fontSize = ""; b.style.whiteSpace = "nowrap"; });
    const over = bs.map((b) => [b, b.clientWidth, b.scrollWidth]).filter(([, room, sw]) => room && sw > room + 0.5).map(([b, room, sw]) => [b, room, sw, parseFloat(getComputedStyle(b).fontSize)]);
    over.forEach(([b, room, sw, fs]) => { b.style.fontSize = Math.max(12, Math.floor(fs * (room / sw) * 10) / 10 - 0.2) + "px"; });
    over.filter(([b]) => b.scrollWidth > b.clientWidth + 0.5).forEach(([b]) => {
      const box = b.parentElement;
      if (shrink(b, 12)) return;
      if (box.classList.contains("idbox") && box.parentElement?.matches(".ch-ids")) { box.classList.add("ib-wide"); b.style.fontSize = ""; if (shrink(b, 12)) return; }
      if (!shrink(b, 11)) b.style.whiteSpace = "normal";
    });
  };
  // 3.99.207: a profile name fits ONE line (smaller writing, down to 15 px); only a very long name goes on 2 lines
  const fitNames = () => $$("#main .cust-hero .ch-name h2").forEach((h) => {
    if (sameFit(h, `${h.parentElement.clientWidth}|${h.textContent}`)) return;
    h.style.fontSize = ""; h.style.whiteSpace = "nowrap";
    if (!shrink(h, 15)) h.style.whiteSpace = "normal";
  });
  // 3.99.18: a record number or a word with a hyphen (MS-202611001, INV-202611-0001, E-Bill) is never broken at its hyphen
  // (MS- / 202611001): it is kept whole on one line (only the words on the page are wrapped, nothing else changes)
  const CODE_RE = /[A-Za-z0-9#]+(?:-[A-Za-z0-9#]+)+/g;
  const noBreakCodes = () => [document.getElementById("main"), document.querySelector(".band h1")].forEach((main) => { // 3.99.209: the page title too
    if (!main) return;
    const tw = document.createTreeWalker(main, NodeFilter.SHOW_TEXT, { acceptNode: (t) => (t.nodeValue.includes("-") && !t.parentElement?.closest(".nw, script, style, textarea, select, option, svg, [contenteditable]") ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT) });
    const todo = [];
    while (tw.nextNode()) todo.push(tw.currentNode);
    // 3.99.815: all the reading first, then all the writing (one by one, the browser laid out the page again at every code)
    const work = [];
    for (const t of todo) {
      const parts = [];
      let m;
      CODE_RE.lastIndex = 0;
      while ((m = CODE_RE.exec(t.nodeValue))) { if (m[0].length > 28) continue; parts.push([m.index, m[0]]); }
      if (parts.length) work.push([t, parts, /flex|grid/.test(getComputedStyle(t.parentElement).display)]);
    }
    for (const [t, parts, boxes] of work) {
      const txt = t.nodeValue;
      let at = 0;
      const frag = document.createDocumentFragment();
      for (const [i, code] of parts) {
        if (i > at) frag.append(txt.slice(at, i));
        const sp = document.createElement("span"); sp.className = "nw"; sp.textContent = code; frag.append(sp);
        at = i + code.length;
      }
      if (at < txt.length) frag.append(txt.slice(at));
      // 3.99.720: in a row of boxes (flex) every piece would become its own box with a gap: the whole text stays in one
      if (boxes && frag.childNodes.length > 1) { const one = document.createElement("span"); one.append(frag); t.replaceWith(one); continue; }
      t.replaceWith(frag);
    }
  });
  // 3.99.216: TRX ID: the server ID of the record (its row in the server's table), under the title of every transaction page
  const TRX_KEYS = new Set(["invoice", "payment", "creditmemo", "custorder", "order", "insurance", "collection", "voucher", "po", "stockbill", "payslip", "project", "qc"]);
  const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  let trxSet = { id: "", at: "" };
  const setTrx = (id) => { trxSet = { id: UUID_RE.test(String(id || "")) ? String(id) : "", at: location.hash }; markTrx(); };
  // the TRX ID of the transaction page open now ("" on other pages)
  const trxNow = () => { const [key, one, two] = location.hash.slice(1).split("/"), arg = key === "payslip" && two ? two : one; return !TRX_KEYS.has(key) ? "" : UUID_RE.test(arg || "") ? arg : trxSet.at === location.hash ? trxSet.id : ""; };
  // 3.99.758: the server ID itself is never shown: a record has a short random TRX ID (like E97359865, before SQL 335
  // like 7KM4Q-X9TRB) that only the server can turn back into the record. docTrx(ids): {id: TRX ID}; docTrx(): a new one for a paper without a record
  const trxKept = new Map();
  const docTrx = async (ids) => {
    if (!ids) { const { data, error } = await sb.rpc("doc_trx"); if (error || !data?.new) throw error || new Error("No TRX ID"); return data.new; }
    const all = [...new Set(ids.map((x) => String(x).toLowerCase()))], ask = all.filter((x) => !trxKept.has(x));
    for (let i = 0; i < ask.length; i += 200) { // the server takes 200 at once
      const { data, error } = await sb.rpc("doc_trx", { p_ids: ask.slice(i, i + 200) });
      if (error || !data) throw error || new Error("No TRX ID");
      Object.entries(data).forEach(([k, v]) => trxKept.set(k, v));
    }
    return Object.fromEntries(all.map((x) => [x, trxKept.get(x) || ""]));
  };
  // an element with data-trx="record id" gets that record's TRX ID (data-say: the words before it)
  const putTrx = (spots, m) => spots.forEach((s) => { const c = m[s.dataset.trx.toLowerCase()]; s.textContent = c ? (s.dataset.say || "") + c : ""; });
  const fillTrx = async (root) => { const s = $$("[data-trx]", root); if (s.length) putTrx(s, await docTrx(s.map((x) => x.dataset.trx))); };
  const TRX_CODE = /^(?:TRX\s*(?:ID)?\s*)?([2-9A-HJ-NP-Z]{5})([\s-]?)([2-9A-HJ-NP-Z]{5})$/i;
  const TRX_NEW = /^(?:TRX\s*(?:ID)?\s*)?(E)[\s-]?(?!2\s?0)(\d{4})[\s-]?(\d{4})$/i; // never 20 after the E: a box serial no (E20260667)
  // the TRX ID in what was typed or scanned ("" when it is something else: ten letters in a row are a name)
  const trxTyped = (t) => { const s = TRX_NEW.exec(String(t || "").trim()); if (s) return (s[1] + s[2] + s[3]).toUpperCase(); const m = TRX_CODE.exec(String(t || "").trim()); return m && (m[2] === "-" || /^TRX/i.test(t.trim()) || /\d/.test(m[1] + m[3])) ? `${m[1]}-${m[3]}`.toUpperCase() : ""; };
  const markTrx = () => {
    const h = document.querySelector(".band h1"); if (!h) return;
    const id = trxNow();
    const el = document.querySelector(".band .trx-line");
    if (el && el.dataset.id === id) return;
    el?.remove();
    if (!id) return;
    const code = trxKept.get(id.toLowerCase()) || "";
    h.insertAdjacentHTML("afterend", `<div class="trx-line${code ? "" : " trx-wait"}" data-id="${esc(id)}"><span class="trx-pill"><small>TRX ID</small><b class="mono">${esc(code || "E00000000")}</b><button type="button" class="trx-copy" aria-label="Copy the TRX ID">${ic("copy")}</button></span></div>`);
    drawRecMarks();
    Promise.resolve(sb.rpc("doc_version", { p_id: id })).then(({ data }) => setRecMark(id, "fix", !!data?.corrected_at), () => {});
    if (!code) docTrx([id]).then((m) => { const l = document.querySelector(".band .trx-line"), c = m[id.toLowerCase()]; if (c && l?.dataset.id === id) { l.querySelector("b").textContent = c; l.classList.remove("trx-wait"); } }, () => {});
  };
  document.addEventListener("click", (e) => {
    const b = e.target.closest?.(".trx-copy"); if (!b) return;
    navigator.clipboard?.writeText(b.closest(".trx-line")?.querySelector("b")?.textContent || "").then(() => toast("TRX ID copied."), () => {});
  });
  // 3.99.928: the title of a record has two parts ("Invoice › INV-202612-0001"): on the phone its kind stands small above its number
  const markTitle = () => {
    const h = document.querySelector(".band h1"), t = h?.childElementCount ? "" : h?.textContent || "", at = t.indexOf(" › ");
    if (at > 0) h.innerHTML = `<span class="h-k">${esc(t.slice(0, at))}<i> › </i></span><span class="h-n">${esc(t.slice(at + 3))}</span>`;
  };
  const markWide = () => {
    markTitle();
    markTrx();
    alignFields();
    noBreakCodes();
    fitBoxes();
    fitNames();
    const floor = winWidth() <= 1194 ? 0.72 : 0.8;
    $$(FIT).forEach((s) => fitTable(s, s.querySelector("table"), floor));
    // 3.85.2: also the tables made by hand in a list box (purchase order items, order lines, return items, gate passes …)
    $$(".grid-wrap > table, .modal .wbody table, .cust-hist table").forEach((t) => { if (!t.closest(FIT)) fitTable(t.parentElement, t, floor); });
  };
  // 3.99.621: the buttons of a profile page (customer, employee, order ...) are big tiles on the page, like the shop page
  // (styles.css: .actionbar and .btnrow.act-tiles); nothing is hidden in an "Actions" list any more
  // the open tab is always in view in the row of tabs (one line that slides sideways)
  document.addEventListener("click", (e) => { 
    const t = e.target.closest(".tabs button"), r = t?.closest(".tabs");
    if (r && r.scrollWidth > r.clientWidth + 1) r.scrollTo({ left: t.offsetLeft - r.offsetLeft + t.offsetWidth / 2 - r.clientWidth / 2, behavior: "smooth" }); // 3.99.928: the row only, never the page (a purchase order opened half way down)
  });
  // 3.99.519: a big amount in a small tile gets a smaller font (on a phone it is never cut with "…")
  const fitTiles = () => {
    for (const v of $$("#main .tile .v")) {
      if (!v.offsetParent) continue;
      const key = v.textContent + "|" + v.clientWidth;
      if (v.dataset.fit === key && v.scrollWidth <= v.clientWidth + 1) continue; // 3.99.522: still too wide (late font, late layout): fitted again
      v.style.fontSize = "";
      let fs = parseFloat(getComputedStyle(v).fontSize);
      const min = Math.max(11, fs * 0.55);
      while (v.scrollWidth > v.clientWidth + 1 && fs > min) { fs -= 1; v.style.fontSize = fs + "px"; }
      v.dataset.fit = key;
    }
  };
  let wideT = 0, fitT = 0;
  const wideSoon = () => { clearTimeout(wideT); wideT = setTimeout(() => { markWide(); fitTiles(); }, 150); clearTimeout(fitT); fitT = setTimeout(fitTiles, 900); };
  document.fonts?.ready.then(() => fitTiles());
  new MutationObserver(wideSoon).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["hidden", "open"] });
  window.addEventListener("resize", wideSoon);
  document.addEventListener("click", wideSoon, true); // a tab opened (shown by its class)
  function bindGrid(container, rows, onRow) {
    if (!onRow || !container) return; // 3.64: a part of the page this login does not get
    $$("tbody tr.click", container).forEach((tr) => {
      tr.tabIndex = 0;
      const go = () => onRow(rows[Number(tr.dataset.i)]);
      tr.onclick = (e) => { if (!e.target.closest("button, a, input, select, label")) go(); };
      tr.onkeydown = (e) => { if (e.key === "Enter") go(); };
    });
  }

  // ---------- the open tab of a record page stays open when the page is drawn again ----------
  // A record page (customer, employee, billing company, e-bill) is drawn again after an upload or a change: the tab
  // that was open (Files, Documents …) opens again, so the new file is in view at once. Another record, or the same
  // record opened again later, starts on its first tab.
  const OPEN_TAB = { key: "", i: 0 };

  // ---------- 3.99.653: every tab bar of the portal as icon tiles (like the store Records window) ----------
  // Each tab gets a Google icon over its words; a count "(n)" becomes a small gold badge. Runs again by itself when a
  // page, a window or a tab's words change (a MutationObserver, once per frame).
  const TAB_IC = [
    [/^all\b/i, "t_format_list_bulleted"],
    [/unpaid/i, "t_money_off"],
    [/partial/i, "t_pie_chart"],
    [/overdue/i, "t_event_busy"],
    [/follow/i, "t_notifications_active"],
    [/^on hold/i, "t_block"], [/monitoring/i, "shield"], [/^report\b/i, "t_summarize"], // 3.99.860
    [/waiting|pending|request/i, "t_hourglass_top"],
    [/approved by month|monthly record/i, "t_calendar_month"],
    [/approved/i, "t_check_circle"],
    [/completed|done/i, "t_task_alt"],
    [/reject/i, "t_thumb_down"],
    [/cancel/i, "t_cancel"],
    [/blocked/i, "t_block"],
    [/removed/i, "t_delete"],
    [/change log|history/i, "t_history"],
    [/monthly soa|statement/i, "t_summarize"],
    [/payment voucher/i, "t_confirmation_number"],
    [/payslip/i, "t_request_page"],
    [/salary/i, "t_account_balance_wallet"],
    [/credit memo/i, "t_note_alt"],
    [/invoice/i, "t_receipt_long"],
    [/^paid\b|fully paid/i, "t_credit_score"],
    [/payment/i, "t_payments"],
    [/cash out/i, "t_outbox"],
    [/expense/i, "t_shopping_bag"],
    [/e-bill|^bill\b/i, "t_receipt"],
    [/sales report/i, "t_bar_chart"],
    [/released/i, "t_lock_open"],
    [/notice/i, "t_campaign"],
    [/^ship\b/i, "t_local_shipping"],
    [/^sold\b/i, "t_sell"],
    [/order line/i, "t_list_alt"],
    [/purchase order|order/i, "t_shopping_cart"],
    [/delivery/i, "t_local_shipping"],
    [/tracking|location/i, "t_location_on"],
    [/return/i, "t_assignment_return"],
    [/box/i, "t_inventory_2"],
    [/document|file/i, "t_folder"],
    [/private/i, "t_lock"],
    [/access/i, "t_key"],
    [/id card/i, "t_id_card"],
    [/achiev/i, "t_trophy"],
    [/employee/i, "t_group"],
    [/account/i, "t_account_box"],
    [/personal/i, "t_person"],
    [/detail/i, "t_info"],
    [/^new\b/i, "t_mark_email_unread"],
    [/replied/i, "t_reply"],
    [/draft/i, "t_edit_note"],
    [/void/i, "t_block"]];
  const tabIcon = (t) => (TAB_IC.find(([re]) => re.test(String(t).trim())) || [0, "t_description"])[1];
  function tileTabs() {
    document.querySelectorAll(".tabs:not(.rec-tabs)").forEach((bar) => {
      if (!bar.classList.contains("tt-tabs")) bar.classList.add("tt-tabs");
      if (bar.parentElement?.id === "main" && bar === bar.parentElement.firstElementChild) bar.parentElement.classList.add("top-tabs"); // 3.99.877: the filters stand in the blue top on the phone
      for (const b of bar.children) {
        if (b.tagName !== "BUTTON") continue;
        b.querySelectorAll("[data-n]").forEach((s) => { const m = /^\s*\((\d+)\)\s*$/.exec(s.textContent); if (m) { s.textContent = m[1]; s.classList.add("tt-n"); } s.classList.toggle("tt-zero", /^\s*0?\s*$/.test(s.textContent)); });
        if (b.querySelector(":scope > svg.ic")) continue;
        for (const n of [...b.childNodes]) {
          if (n.nodeType !== 3 || !n.textContent.trim()) { if (n.nodeType === 3) n.remove(); continue; }
          const m = /^(.*?)\s*\((\d+)\)\s*$/.exec(n.textContent.trim());
          const sp = document.createElement("span"); sp.className = "tt-l"; sp.textContent = m ? m[1] : n.textContent.trim();
          n.replaceWith(sp);
          if (m && m[2] !== "0") { const em = document.createElement("em"); em.className = "tt-n"; em.textContent = m[2]; sp.after(em); }
        }
        b.insertAdjacentHTML("afterbegin", ic(tabIcon((b.querySelector(".tt-l") || b).textContent))); // the words only (not the count)
      }
    });
  }
  { let q = 0; const run = () => { q = 0; tileTabs(); };
    // 3.99.795: new tabs become tiles at once, before they are seen (one frame later the whole page jumped down)
    new MutationObserver(() => { if (document.querySelector(".tabs:not(.rec-tabs, .tt-tabs)")) tileTabs(); else if (!q) q = requestAnimationFrame(run); }).observe(document.documentElement, { childList: true, subtree: true, characterData: true }); }
  function keepTab(sel, key, first = 0) { // 3.99.548: first: the tab a record opens on (a purchase order: Tracking)
    const btns = $$(sel + " button");
    if (OPEN_TAB.key !== key) { OPEN_TAB.key = key; OPEN_TAB.i = first; }
    btns.forEach((b, i) => b.addEventListener("click", () => { if (OPEN_TAB.key === key) OPEN_TAB.i = i; }));
    const b = btns[OPEN_TAB.i];
    if (OPEN_TAB.i && b && !b.hidden && !b.classList.contains("on")) b.click();
  }
  addEventListener("hashchange", () => { OPEN_TAB.key = ""; });
  // For work that ends later (an upload, a page that loads): true while the person is still on the same page, so the
  // page is drawn only then (not over the page they went to). 3.35: the same page opened again (the menu pressed again)
  // counts as a new page, so the older drawing of it stops.
  let navs = 0; // counted by the router
  const stillHere = () => { const h = location.hash, n = navs; return () => location.hash === h && navs === n; };
  // 3.35: for a list that loads again (a filter, a tab, a search): only the reply of its newest load is used, and only
  // while its page is open; an older, slower reply is dropped. const fresh = loadGuard(); … const ok = fresh(); await …; if (!ok()) return;
  function loadGuard() {
    const here = stillHere();
    let n = 0;
    return () => { const me = ++n; return () => me === n && here(); };
  }
  // 3.35: every row of a list, also past the 1000 rows the server sends at once (the list is asked for in parts).
  // make() builds the query again for each part; it must be ordered by something unique (an id last).
  // max: stop after that many rows (3.99.630: a list that asked .limit(3000) got only the server's 1000 rows a page)
  async function allRows(make, part = 1000, max = Infinity) {
    const rows = [];
    for (let from = 0; ; from += part) {
      const { data, error } = await make().range(from, Math.min(from + part, max) - 1);
      if (error) return { data: rows, error };
      rows.push(...(data || []));
      if (!data || data.length < part || rows.length >= max) return { data: rows, error: null };
    }
  }

  // ---------- scanning (the portal apps for Windows and Linux) ----------
  // 3.99.843: the Linux app (1.1) scans too; it has no scanner window, the page is scanned at once.
  // In the Windows app every document upload gets a Scan button: it opens the Windows scanner window, where the scanner
  // of the computer (an HP printer and others) is chosen and Scan is pressed (2.2). A circle shows the scan, with
  // Cancel; when the page is in, the circle turns green with ✔. Where the upload saves at once (a signed copy, Files, a requirement on a profile …) the page is
  // saved at once and the screen shows it. In a form that is saved with its Submit button, the scanned pages are listed
  // under the upload with Preview and Delete, and are saved with the form. Photos, barcode pictures and chat files have
  // no Scan.
  const SCAN_SKIP = new Set(["scImg", "vfImg", "cvFile", "cvoFile"]);
  const SCAN_IMAGES = new Set(["sgFile", "mpSig"]); // signatures on paper are scanned too
  const scanFits = (inp) => !SCAN_SKIP.has(inp.id) && (!inp.accept || /pdf/.test(inp.accept) || SCAN_IMAGES.has(inp.id));
  // An upload marked data-save-now saves the file at once (data-save-now="preview": a preview opens first, as for a
  // signature); any other upload keeps the pages for its form, which saves them with its Submit button.
  const savesAtOnce = (inp) => inp.hasAttribute("data-save-now");
  let justSaved = null; // { el, id, hash, at }: the screen drawn again after a scanned page was saved shows ✔ Saved
  const RING = 2 * Math.PI * 17;
  const pagesText = (n) => `✔ ${n > 1 ? `${n} pages scanned` : "Scanned"} · saved with the form`;
  const kb = (n) => n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`;
  function addScanButtons(root) {
    if (!window.EOApp?.scan || !root?.querySelectorAll) return;
    for (const inp of root.querySelectorAll('input[type="file"]:not([data-scan])')) {
      inp.dataset.scan = "1";
      if (!scanFits(inp)) continue;
      const wrap = document.createElement("span");
      wrap.className = "scan-wrap" + (inp.hidden ? " for-hidden" : "");
      wrap.innerHTML = `<button type="button" class="btn scan-btn" title="${window.EOApp.linux ? "Scans the page with the scanner of this computer" : "Opens the Windows scanner window: choose the scanner, then press Scan there"}">${ic("doc")} Scan</button>
        <span class="scan-prog" role="progressbar" aria-label="Scan" aria-valuemin="0" aria-valuemax="100" hidden>
          <span class="ring"><svg viewBox="0 0 40 40" aria-hidden="true"><circle class="rb" cx="20" cy="20" r="17"/><circle class="rf" cx="20" cy="20" r="17"
            stroke-dasharray="${RING.toFixed(2)}" stroke-dashoffset="${RING.toFixed(2)}"/></svg><b class="rp">0%</b><span class="rc">${ic("check")}</span></span>
          <span class="st"></span>${window.EOApp.cancelScan ? `<button type="button" class="btn small scan-cancel">${ic("x")} Cancel</button>` : ""}</span>
        <span class="scan-ok" role="status" hidden></span>
        <span class="scan-pages" hidden></span>`;
      inp.replaceWith(wrap);
      wrap.prepend(inp);
      const ui = scanUi(inp, wrap);
      inp._eoUi = ui;
      $(".scan-btn", wrap).onclick = () => scanInto(inp, ui);
      // the same upload on the screen drawn again after its scanned page was saved (and no error came meanwhile)
      if (justSaved && justSaved.el !== inp && inp.id && justSaved.id === inp.id && justSaved.hash === location.hash && Date.now() - justSaved.at < 60000) {
        const ok = lastError < justSaved.at;
        justSaved = null;
        if (ok) ui.done("✔ Saved");
      }
      const cancel = $(".scan-cancel", wrap);
      if (cancel) cancel.onclick = () => { cancel.disabled = true; $(".st", wrap).textContent = "Cancelling…"; window.EOApp.cancelScan().catch(() => {}); };
      // a file chosen the usual way is added to the scanned pages (a single upload takes the chosen file instead)
      inp.addEventListener("change", () => {
        if (inp._eoScan || savesAtOnce(inp)) return;
        if (!inp.multiple) { ui.pages = ui.pages.filter((f) => [...inp.files].includes(f)); ui.render(); return; }
        const picked = [...inp.files], keep = ui.pages.filter((f) => !picked.includes(f));
        if (keep.length) ui.setFiles([...picked, ...keep]);
        ui.render();
      });
      inp.form?.addEventListener("reset", () => setTimeout(() => { ui.pages = []; ui.render(); }));
    }
  }
  const SCAN_UIS = new Set(); // the scan uploads with pictures of scanned pages, freed when they leave the screen
  function freeScanPictures() {
    for (const ui of SCAN_UIS) if (!ui.wrap.isConnected) { ui.free(); SCAN_UIS.delete(ui); }
  }
  function scanUi(inp, wrap) {
    const prog = $(".scan-prog", wrap), rf = $(".rf", wrap), rp = $(".rp", wrap), st = $(".st", wrap), ok = $(".scan-ok", wrap), list = $(".scan-pages", wrap);
    const urls = new Map();
    const ui = {
      pages: [], busy: false, pct: 0, wrap,
      free() { for (const u of urls.values()) URL.revokeObjectURL(u); urls.clear(); },
      // pct null: the scanner window is open (the circle turns without a number)
      show(pct, text) {
        prog.hidden = false; prog.classList.remove("done"); ok.hidden = true;
        const cancel = $(".scan-cancel", wrap);
        if (cancel && !cancel.disabled) cancel.hidden = false;
        if (pct === null || pct === undefined) { prog.classList.add("wait"); rp.textContent = ""; prog.removeAttribute("aria-valuenow"); }
        else {
          prog.classList.remove("wait");
          ui.pct = Math.max(ui.pct, Math.min(99, Math.round(pct)));
          rf.style.strokeDashoffset = (RING * (1 - ui.pct / 100)).toFixed(2);
          rp.textContent = ui.pct + "%"; prog.setAttribute("aria-valuenow", ui.pct);
        }
        if (text) st.textContent = text;
      },
      done(text) {
        prog.classList.remove("wait"); prog.classList.add("done");
        rf.style.strokeDashoffset = "0"; rp.textContent = "100%"; prog.setAttribute("aria-valuenow", 100);
        st.textContent = "";
        const cancel = $(".scan-cancel", wrap);
        if (cancel) cancel.hidden = true;
        ok.textContent = text; ok.hidden = false;
        clearTimeout(ui.fade);
        ui.fade = setTimeout(() => { if (prog.classList.contains("done")) { prog.hidden = true; prog.classList.remove("done"); ui.pct = 0; } }, 2500);
      },
      reset() {
        clearTimeout(ui.fade);
        prog.hidden = true; prog.classList.remove("wait", "done"); ui.pct = 0;
        rf.style.strokeDashoffset = RING.toFixed(2);
        const cancel = $(".scan-cancel", wrap);
        if (cancel) { cancel.disabled = false; cancel.hidden = false; }
      },
      setFiles(files) {
        const dt = new DataTransfer();
        files.forEach((f) => dt.items.add(f));
        inp._eoScan = true; inp.files = dt.files; inp._eoScan = false;
      },
      // the scanned pages kept for the form, each with Preview and Delete
      render() {
        for (const [f, u] of urls) if (!ui.pages.includes(f)) { URL.revokeObjectURL(u); urls.delete(f); }
        list.hidden = !ui.pages.length;
        if (ui.pages.length) SCAN_UIS.add(ui);
        list.innerHTML = ui.pages.map((f, i) => {
          if (!urls.has(f)) urls.set(f, URL.createObjectURL(f));
          return `<span class="scan-page"><img src="${esc(urls.get(f))}" alt=""><span class="sp-name">${ui.pages.length > 1 ? `Page ${i + 1}` : "Scanned page"}<small>${esc(kb(f.size))}</small></span>
            <button type="button" class="btn small" data-sp-view="${i}">${ic("eye")} Preview</button><button type="button" class="btn small danger" data-sp-del="${i}">${ic("trash")} Delete</button></span>`;
        }).join("");
        $$("[data-sp-view]", list).forEach((b) => (b.onclick = () => preview(ui.pages[Number(b.dataset.spView)])));
        $$("[data-sp-del]", list).forEach((b) => (b.onclick = () => remove(ui.pages[Number(b.dataset.spDel)])));
        if (!ui.pages.length) { if (!ui.busy) ui.reset(); ok.hidden = true; }
        else if (!ui.busy) { ok.textContent = pagesText(ui.pages.length); ok.hidden = false; }
      },
    };
    function preview(f) {
      if (!f) return;
      const n = ui.pages.indexOf(f) + 1;
      const m = modal(ui.pages.length > 1 ? `Scanned Page ${n}` : "Scanned Page", `<div class="viewer-body"><img src="${esc(urls.get(f) || "")}" alt="Scanned page"></div>`,
        `<button type="button" class="btn danger" data-del>${ic("trash")} Delete</button><button type="button" class="btn primary" data-x>Close</button>`, { wide: true, cls: "viewer" });
      $("[data-x]", m.el).onclick = m.close;
      $("[data-del]", m.el).onclick = async () => { m.close(); await remove(f); };
    }
    async function remove(f) {
      if (!f || !await confirmBox("Delete this scanned page? It will not be saved.", { title: "Delete Scanned Page", ok: "Delete", danger: true })) return;
      ui.pages = ui.pages.filter((x) => x !== f);
      ui.setFiles([...inp.files].filter((x) => x !== f));
      fireChange(inp);
      ui.render();
      toast("Scanned page deleted.");
    }
    return ui;
  }
  // Waits until the upload has been saved and its screen drawn again (the upload is then no longer on the page), at
  // most `ms`.
  const untilGone = (el, ms) => new Promise((resolve) => {
    const t0 = Date.now(), t = setInterval(() => { if (!el.isConnected || Date.now() - t0 > ms) { clearInterval(t); resolve(!el.isConnected); } }, 150);
  });
  const fireChange = (inp) => { inp._eoScan = true; try { inp.dispatchEvent(new Event("change", { bubbles: true })); } finally { inp._eoScan = false; } };
  async function scanInto(inp, ui) {
    if (ui.busy) return;
    ui.busy = true;
    const wrap = inp.parentNode, btn = $(".scan-btn", wrap), hash = location.hash;
    delete wrap.dataset.abandoned;
    wrap.classList.add("scanning");
    btn.disabled = true;
    ui.pct = 0;
    // 2.2: Scan always opens the Windows scanner window (the scanner is chosen there and its Scan button is pressed);
    // the circle turns while the window is open, and the page is saved by itself when it comes back.
    const first = window.EOApp.linux ? "Starting the scanner" : "Opening the scanner window";
    const onProgress = (p) => ui.show(p && typeof p.pct === "number" && p.stage !== "START" ? p.pct : null, p?.stage === "START" ? first : p?.text);
    ui.show(null, first);
    try {
      const r = await window.EOApp.scan({ dialog: true }, onProgress);
      if (r?.cancelled) { ui.reset(); if (!r.quiet) toast("Scan cancelled."); return; }
      if (!r?.ok) { ui.reset(); toast(r?.error || "The scan did not work.", true); return; }
      // 3.0: the scanned page is turned into a file by the browser itself (no per-character loop on megabytes)
      const bytes = await (await fetch(`data:${r.type || "image/jpeg"};base64,${r.data}`)).blob();
      const file = new File([bytes], r.name || `Scan_${Date.now()}.jpg`, { type: r.type || "image/jpeg" });
      if (wrap.dataset.abandoned) return toast("The scanned page was left out (the form was saved without it).", true);
      if (!inp.isConnected && location.hash === hash && inp.id) {
        // the same screen was drawn again during the scan (another upload was saved): the page goes to the new upload
        const again = await redrawn(inp.id, hash);
        if (again) { ui.busy = false; return await deliver(again, again._eoUi, file); }
      }
      if (!inp.isConnected || location.hash !== hash) return toast("The page was scanned, but this screen was closed. Open it again and scan the page there.", true);
      await deliver(inp, ui, file);
    } catch (e) {
      ui.reset();
      toast("The scan did not work: " + (e?.message || e), true);
    } finally {
      ui.busy = false;
      wrap.classList.remove("scanning");
      if (btn.isConnected) btn.disabled = false;
    }
  }
  // The upload with this id once the screen has been drawn again (at most 8 seconds).
  const redrawn = (id, hash) => new Promise((resolve) => {
    const t0 = Date.now(), t = setInterval(() => {
      const el = document.getElementById(id);
      if (el && el._eoUi && location.hash === hash) { clearInterval(t); resolve(el); }
      else if (Date.now() - t0 > 8000 || location.hash !== hash) { clearInterval(t); resolve(null); }
    }, 150);
  });
  // The scanned page into its upload: saved at once, a signature preview, or kept for the form.
  async function deliver(inp, ui, file) {
    const wrap = inp.parentNode, hash = location.hash, btn = $(".scan-btn", wrap);
    ui.busy = true;
    btn.disabled = true; // no second page into this upload while this one is saved
    try {
      if (inp.dataset.saveNow === "preview") {
        // a signature: its preview opens, where it is saved
        ui.setFiles([file]); ui.done("✔ Scanned");
        fireChange(inp);
      } else if (savesAtOnce(inp)) {
        // saved at once: the circle waits for the save; the screen drawn again shows the new file and ✔ Saved
        ui.setFiles([file]);
        ui.show(97, "Saving the page");
        $(".scan-cancel", wrap)?.setAttribute("hidden", "");
        justSaved = { el: inp, id: inp.id, hash, at: Date.now() };
        fireChange(inp);
        if (!await untilGone(inp, 60000)) { if (justSaved?.el === inp) justSaved = null; ui.done("✔ Scanned"); }
      } else {
        ui.pages = inp.multiple ? [...ui.pages, file] : [file];
        ui.setFiles(inp.multiple ? [...inp.files, file] : [file]);
        ui.done(pagesText(ui.pages.length));
        ui.render();
        fireChange(inp);
      }
    } finally {
      ui.busy = false;
      if (btn.isConnected) btn.disabled = false;
    }
  }
  // A form or a dialog is not saved while one of its pages is still being scanned (the page would be left out). With
  // the app for Windows 1.4 (no Cancel) the person may save without that page.
  async function scanGuard(e, area, again) {
    const w = area?.querySelector?.(".scan-wrap.scanning");
    if (!w) return;
    e.preventDefault(); e.stopImmediatePropagation();
    if (window.EOApp?.cancelScan) return toast("Wait until the scan is done, then save.", true);
    if (await confirmBox("A page is still being scanned. Save without that page?", { title: "Scan", ok: "Save Without It" })) {
      w.dataset.abandoned = "1"; w.classList.remove("scanning");
      again();
    }
  }
  document.addEventListener("submit", (e) => scanGuard(e, e.target, () => e.target.requestSubmit()), true);
  // 3.20: what is typed is written in CAPITAL letters (as on the printed documents), except where the exact letters matter:
  // e-mail, web links, user names, passwords and one-time codes (or a field marked data-case="keep")
  const KEEP_AUTO = ["username", "email", "url", "one-time-code", "current-password", "new-password"];
  const keepCase = (el) => el.dataset.case === "keep" || el.getAttribute("autocapitalize") === "none" || ["email", "url"].includes(el.inputMode)
    || KEEP_AUTO.some((k) => (el.getAttribute("autocomplete") || "").split(/\s+/).includes(k));
  const toCaps = (el) => {
    if (!(el instanceof HTMLTextAreaElement || (el instanceof HTMLInputElement && ["text", "search"].includes(el.type))) || keepCase(el)) return;
    const up = el.value.toUpperCase(); if (up === el.value) return;
    const s = el.selectionStart, f = el.selectionEnd; el.value = up;
    try { if (s != null) el.setSelectionRange(s, f); } catch { /* not every field keeps a cursor */ }
  };
  document.addEventListener("input", (e) => { if (!e.isComposing) toCaps(e.target); }, true);
  document.addEventListener("compositionend", (e) => toCaps(e.target), true);
  document.addEventListener("click", (e) => {
    const b = e.target.closest?.("[data-ok], button[type=submit]");
    if (!b || (b.type === "submit" && b.form)) return; // a form's own Submit is checked when the form is sent
    scanGuard(e, b.closest(".modal, form, .window"), () => b.click());
  }, true);
  if (window.EOApp?.scan) {
    new MutationObserver((list) => {
      for (const m of list) for (const n of m.addedNodes) if (n.nodeType === 1) addScanButtons(n.matches('input[type="file"]') ? n.parentNode : n);
      if (SCAN_UIS.size) freeScanPictures();
    })
      .observe(document.body, { childList: true, subtree: true });
    addScanButtons(document.body);
  }


  // 3.99.434: CANDLE CHART for the dashboards: one bar per day (or month), green on / above the average, red below, grey
  // when nothing was recorded; a gold dashed line at the average; the value shows when a bar is tapped
  // 3.99.435: the UID of a customer (C-UID …) or an employee (E-UID …): a box that copies it when tapped (SQL 183)
  // 3.99.438: a plain UID: 12 digits, shown as one number (no letters, no dashes, no spaces)
  const uidText = (u) => { const d = String(u || "").replace(/\D/g, "").slice(-12); return d.length === 12 ? d : ""; }; // 3.99.439: one number, no spaces
  const uidBox = (u) => (uidText(u) ? `<button type="button" class="idbox uidbox" data-copyuid="${esc(String(u).replace(/\D/g, "").slice(-12))}" title="Copy UID" aria-label="Copy UID ${esc(uidText(u))}"><small>UID ${ic("copy")}</small><b class="mono">${esc(uidText(u))}</b></button>` : "");
  document.addEventListener("click", (e) => {
    const b = e.target.closest?.("[data-copyuid]"); if (!b) return;
    navigator.clipboard?.writeText(b.dataset.copyuid).then(() => toast(`UID ${uidText(b.dataset.copyuid)} copied.`), () => toast(uidText(b.dataset.copyuid)));
  });
  // 3.99.506: round axis numbers for the charts: from lo to hi in about n steps of 1, 2, 2.5 or 5 × 10^k
  function niceTicks(lo, hi, n = 5) {
    if (hi === lo) hi = lo + 1;
    const raw = (hi - lo) / n, mag = 10 ** Math.floor(Math.log10(raw)), step = [1, 2, 2.5, 5, 10].map((f) => f * mag).find((s) => s >= raw);
    const bot = Math.floor(lo / step) * step, top = Math.ceil(hi / step) * step, ticks = [];
    for (let v = top; v >= bot - step / 2; v -= step) ticks.push(Math.abs(v) < step / 1e6 ? 0 : v);
    return { ticks, top, bot };
  }
  const kNum = (n) => { const a = Math.abs(n), sg = n < 0 ? "−" : ""; return (a >= 1e6 ? `${sg}${+(a / 1e6).toFixed(2)}M` : a >= 1e3 ? `${sg}${+(a / 1e3).toFixed(1)}K` : `${sg}${Math.round(a)}`); };
  // 3.99.527: LIVE CANDLES: a sales report saved on any phone or computer redraws every open page that shows a candle
  // chart, so its bars and the AVERAGE line show the new data at once (no refresh). A ping only (no data) on a Realtime
  // broadcast channel; a page busy with a form, a pop-up or a print waits until it is free; a hidden tab redraws when seen.
  let liveCh = null, liveT = 0, livePending = false;
  const liveBusy = () => !!document.querySelector(".modal, .preview") || /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName || "");
  function liveRedraw() {
    clearTimeout(liveT);
    liveT = setTimeout(async () => {
      if (!document.querySelector("#main .cdl")) { livePending = false; return; }
      if (document.hidden || liveBusy()) { livePending = true; return; }
      livePending = false;
      const y = window.scrollY; await route(); window.scrollTo(0, y);
    }, 900);
  }
  function liveStart() {
    if (liveCh || !S.session || typeof sb.channel !== "function") return;
    try { liveCh = sb.channel("eo-live-sales").on("broadcast", { event: "sales" }, liveRedraw).subscribe(); } catch (_) { liveCh = null; }
  }
  const salesSaved = () => { liveStart(); try { liveCh?.send({ type: "broadcast", event: "sales", payload: { at: Date.now() } }); } catch (_) { /* the page itself redraws */ } };
  document.addEventListener("visibilitychange", () => { if (!document.hidden && livePending) liveRedraw(); });
  document.addEventListener("focusout", () => { if (livePending) setTimeout(() => { if (livePending && !liveBusy()) liveRedraw(); }, 400); });
  new MutationObserver(() => { if (livePending && !liveBusy()) liveRedraw(); }).observe(document.body, { childList: true });
  function candles(vals, { labels = [], title = "", sub = "", empty = [], tips = [] } = {}) { // 3.99.448: the month total in the head; a tap on a day shows that day (tips: each store's part)
    liveStart();
    // 3.99.528: a day without data is left out: the bars fit the days that have data (no empty bar)
    if (empty.some(Boolean)) { const keep = vals.map((_, i) => i).filter((i) => !empty[i]); vals = keep.map((i) => vals[i]); labels = keep.map((i) => labels[i]); tips = keep.map((i) => tips[i]); empty = []; }
    const rec = vals.filter((v, i) => !empty[i]), avg = rec.length ? rec.reduce((a, b) => a + b, 0) / rec.length : 0;
    const top = Math.max(1, ...vals) * 1.22, pct = (v) => Math.max(0, Math.min(100, (v / top) * 100));
    // 3.99.522: one decimal up to 100K (15.6K, not 16K), so a bar and the average never look the same and coloured differently
    const k = (v) => (v >= 1e6 ? `${(v / 1e6).toFixed(v >= 1e7 ? 0 : 1)}M` : v >= 1e3 ? `${(v / 1e3).toFixed(v >= 1e5 ? 0 : 1)}K` : `${Math.round(v)}`).replace(/\.0([KM])$/, "$1");
    const many = vals.length > 16, unit = labels.some((l) => /^[A-Z]+ \d{4}$/.test(String(l))) ? "month" : "day";
    // 3.99.522: THE AVERAGE LINE, CLEAR: drawn at the right height (it was too high), in blue with its amount on the line;
    // the key says what green and red mean
    return `<div class="cdl"><div class="cdl-h"><b>${esc(title)}</b>${sub ? `<small>${esc(sub)}</small>` : ""}<span class="cdl-key"><span><i class="up"></i>Above average</span><span><i class="dn"></i>Below average</span><span class="cdl-avgtag">Average PHP ${peso(avg)} / ${unit}</span></span><span class="cdl-tot">Total PHP ${peso(vals.reduce((a, b) => a + b, 0))}</span></div>
      <div class="cdl-plot${many ? " many" : vals.length > 7 ? " mid" : ""}" style="--avg:${(pct(avg) / 100).toFixed(4)}">${vals.map((v, i) => `<button type="button" class="cdl-c ${empty[i] ? "na" : v >= avg ? "up" : "dn"}" data-tip="${esc(tips[i] || "")}" aria-label="${esc(labels[i] || "")}: PHP ${peso(v)}"><span style="height:${empty[i] ? 2 : Math.max(2, pct(v))}%">${empty[i] || !v ? "" : `<strong>${k(v)}</strong>`}</span><em>${esc(String(labels[i] || "").split(" ").pop())}</em></button>`).join("")}<i class="cdl-avg"><b><small>AVG</small>${k(avg)}</b></i></div><div class="cdl-tip" aria-live="polite">Tap a day to see its sales</div></div>`;
  }
  // tap a day: its date and amount (and each store's part) under the chart
  document.addEventListener("click", (ev) => {
    const c = ev.target.closest?.(".cdl-c"); if (!c) return;
    const box = c.closest(".cdl"), tip = box?.querySelector(".cdl-tip"); if (!tip) return;
    box.querySelectorAll(".cdl-c.sel").forEach((x) => x.classList.remove("sel")); c.classList.add("sel");
    tip.innerHTML = `<b>${esc(c.getAttribute("aria-label") || "")}</b>${c.dataset.tip ? `<span>${esc(c.dataset.tip)}</span>` : ""}`;
  });
  // ---------- report preview window ----------
  // size: "" (A4 portrait), "landscape" (A4 landscape), "a5l" (A5 landscape slip) or "letter" (US Letter portrait, 3.99.423).
  // Download: each page of the preview becomes a page of an original-resolution PDF (A4; A5 or A4 across), but
  // without the web address, date and page number that an iPad (Safari) prints at the bottom of every web page. A page
  // longer than one sheet goes on to the next sheet (cut at a white line between rows). The PDF downloads directly.
  // Keep the straight security lines as PDF text so magnifying an issued card preserves each letter.
  function drawCardMicrotext(pdf, page, mmPerPixel, left, top, sheetHeight, ar = false) {
    const bounds = page.getBoundingClientRect();
    for (const frame of page.querySelectorAll(".idc-pframe")) {
      const outer = frame.getBoundingClientRect();
      const photo = frame.closest(".idc-face").querySelector(".idc-photo").getBoundingClientRect();
      const x = left + (outer.left - bounds.left) * mmPerPixel, y = top + (outer.top - bounds.top) * mmPerPixel;
      const width = outer.width * mmPerPixel, height = outer.height * mmPerPixel;
      const insetX = (photo.left - outer.left) * mmPerPixel, insetY = (photo.top - outer.top) * mmPerPixel;
      pdf.setFillColor("#ffffff");
      pdf.rect(x, y, width, insetY, "F");
      pdf.rect(x, y + height - insetY, width, insetY, "F");
      pdf.rect(x, y + insetY, insetX, height - 2 * insetY, "F");
      pdf.rect(x + width - insetX, y + insetY, insetX, height - 2 * insetY, "F");
      pdf.setDrawColor("#c9a227");
      pdf.setLineWidth(.18);
      pdf.rect(x + .12, y + .12, width - .24, height - .24, "S"); // 3.99.517: square corners (no corner cut)
    }
    // 3.99.509: the photo frame words: each side centred at its own spot, at the font's own spacing (never squeezed)
    for (const text of page.querySelectorAll(".idc-pframe text")) {
      const value = text.textContent, m = text.getScreenCTM(); if (!value || !m) continue;
      const cx = Number(text.dataset.cx ?? text.getAttribute("x")), cy = Number(text.dataset.cy ?? text.getAttribute("y")), ang = Number(text.dataset.ang || 0); // 3.99.514: the word's own centre
      const sx = m.a * cx + m.c * cy + m.e, sy = m.b * cx + m.d * cy + m.f; // the centre on the screen (a rotation keeps it)
      const scale = Math.hypot(m.a, m.b) || Math.hypot(m.c, m.d), sizeMm = Number(text.getAttribute("font-size")) * scale * mmPerPixel;
      pdf.setFont(ar && ARIMO_OK.test(value) ? "Arimo" : "helvetica", "normal"); pdf.setFontSize(sizeMm * 72 / 25.4); pdf.setTextColor(text.getAttribute("fill") || "#1d4fb0"); // 3.99.572: plain letters
      const tw = pdf.getTextWidth(value), r = ang * Math.PI / 180, dx = Math.cos(r), dy = Math.sin(r);
      const X = left + (sx - bounds.left) * mmPerPixel, Y = top + (sy - bounds.top) * mmPerPixel, off = sizeMm * 0.35;
      const bx = X - dx * tw / 2 - dy * off, by = Y - dy * tw / 2 + dx * off; // the start of the baseline
      if (by < 0 || by >= sheetHeight) continue;
      pdf.text(value, bx, by, { angle: -ang });
    }
  }
  // 3.99.562: the card's words go into the PDF as REAL TEXT, each line at the place, size, colour and spacing the page gave
  // it (the page picture leaves those words out). On an iPad the picture's letters came out with uneven gaps ("Pro perty",
  // "EM ON"); real text keeps every letter evenly spaced on every phone and computer, and sharp when the card is magnified.
  // Left to the picture: turned or upright words (the ghost photo's EOID, the sticker's side edges),
  // the SVG words (seal ring, COPY wave) and what drawCardMicrotext draws (the photo frame).
  const CARD_TEXT_SKIP = "svg, .idc-pframe, .idc-ghost"; // 3.99.565: the foot address is real text too
  function cardTextRuns(card) {
    const runs = [], walk = document.createTreeWalker(card, NodeFilter.SHOW_TEXT);
    for (let n, i = 0; (n = walk.nextNode()); i++) {
      const el = n.parentElement, a = n.data.search(/\S/), z = n.data.trimEnd().length;
      if (a < 0 || !el || el.closest(CARD_TEXT_SKIP)) continue;
      const cs = getComputedStyle(el), col = cs.color.match(/[\d.]+/g)?.map(Number) || [0, 0, 0];
      if (cs.visibility !== "visible" || cs.writingMode !== "horizontal-tb" || col[3] === 0) continue;
      let scale = 1, alpha = 1, flat = true;
      for (let e = el; e && e !== card.parentElement; e = e.parentElement) {
        const st = e === el ? cs : getComputedStyle(e);
        alpha *= Number(st.opacity);
        if (st.transform !== "none") { const m = new DOMMatrix(st.transform); if (Math.abs(m.b) > 1e-3 || Math.abs(m.c) > 1e-3) { flat = false; break; } scale *= m.a; }
      }
      if (!flat || alpha < 0.02) continue;
      const box = (from, to) => { const rg = document.createRange(); rg.setStart(n, from); rg.setEnd(n, to); return rg.getClientRects(); };
      // its lines: one, or (a wrapped address) the words grouped by the line they are on
      let lines = box(a, z).length === 1 ? [[a, z]] : [];
      if (!lines.length) for (const m of n.data.slice(0, z).matchAll(/\S+/g)) {
        const t = box(m.index, m.index + m[0].length), last = lines[lines.length - 1];
        if (t.length !== 1) { lines = []; break; }
        if (last && Math.abs(last[2] - t[0].top) < 1) last[1] = m.index + m[0].length; else lines.push([m.index, m.index + m[0].length, t[0].top]);
      }
      const raw = n.data.slice(a, z).replace(/\s+/g, " "), parts = [];
      for (const [from, to] of lines) {
        const r = box(from, to), q = r[0];
        if (r.length !== 1 || !q.width) { parts.length = 0; break; }
        const cx = q.left + q.width / 2, cy = q.top + q.height / 2;
        let seen = true; // a word moved out of sight (clipped by its box) is not written
        for (let e = el; seen && e && e !== card; e = e.parentElement) {
          if (getComputedStyle(e).overflow === "visible") continue;
          const b = e.getBoundingClientRect(); seen = cx >= b.left && cx <= b.right && cy >= b.top && cy <= b.bottom;
        }
        const t = n.data.slice(from, to).replace(/\s+/g, " ");
        if (seen) parts.push({ i, raw, text: cs.textTransform === "uppercase" ? t.toUpperCase() : t, q, cs, col, scale, alpha });
      }
      if (parts.length && parts.length === lines.length) runs.push(...parts); // all its lines, or none (the picture keeps it)
    }
    return runs;
  }
  // in the page picture's copy: the same words made see-through (the copy is checked word for word first)
  function hideCardText(doc, card, runs) {
    const want = new Map(runs.map((r) => [r.i, r.raw])), found = [];
    const walk = doc.createTreeWalker(card, NodeFilter.SHOW_TEXT, { acceptNode: (n) => (n.parentElement?.closest("html2canvaspseudoelement") ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT) });
    for (let n, i = 0; (n = walk.nextNode()); i++) if (want.has(i)) found.push([n, want.get(i)]);
    if (found.length !== want.size || found.some(([n, raw]) => n.data.replace(/\s+/g, " ").trim() !== raw)) return false;
    for (const [n] of found) {
      const t = doc.createElement("eo-t"); t.style.cssText = "color:transparent!important;text-shadow:none!important";
      n.replaceWith(t); t.appendChild(n);
    }
    return true;
  }
  // 3.99.584: THE CARD'S FONT INSIDE THE PDF. Without it a phone's PDF viewer puts its own letters in the places of
  // Helvetica's (EO ID, E M PLOYEE: uneven gaps). Arimo (the card's own font, free licence) goes inside the PDF, so the
  // words look the same in every viewer. Loaded once; if it cannot load, Helvetica is used as before.
  let arimoTtf = null;
  const arimoFiles = () => arimoTtf || (arimoTtf = Promise.all(["regular", "bold"].map((w) => fetch(`vendor/fonts/arimo-${w}.ttf`).then((r) => { if (!r.ok) throw new Error("font"); return r.arrayBuffer(); })
    .then((b) => { const u = new Uint8Array(b); let t = ""; for (let i = 0; i < u.length; i += 0x8000) t += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000)); return btoa(t); })))
    .catch(() => { arimoTtf = null; return null; }));
  function embedArimo(pdf, files) {
    if (pdf.__eoArimo || !files) return !!pdf.__eoArimo;
    try { pdf.addFileToVFS("arimo-regular.ttf", files[0]); pdf.addFont("arimo-regular.ttf", "Arimo", "normal"); pdf.addFileToVFS("arimo-bold.ttf", files[1]); pdf.addFont("arimo-bold.ttf", "Arimo", "bold"); pdf.__eoArimo = true; } catch (_) { return false; }
    return true;
  }
  const ARIMO_OK = /^[\x20-\x7E\u00A0-\u00FF\u2013\u2014\u2018\u2019\u201C\u201D\u2022\u2026\u20AC\u2122]*$/; // the letters in the bundled Arimo
  function drawCardText(pdf, page, runs, mmPerPixel, left, top, sheetHeight, arimo = false) {
    const bounds = page.getBoundingClientRect();
    for (const { text, q, cs, col, scale, alpha } of runs) {
      const mono = /courier|mono/i.test(cs.fontFamily), bold = Number(cs.fontWeight) >= 600, italic = cs.fontStyle !== "normal";
      const [asc, desc] = mono ? [0.833, 0.3] : [0.905, 0.212]; // Arimo / Arial / Helvetica; Courier
      const fs = parseFloat(cs.fontSize) * scale, ls = (parseFloat(cs.letterSpacing) || 0) * scale; // on the page, in px
      const y = top + (q.top + (q.height - (asc + desc) * fs) / 2 + asc * fs - bounds.top) * mmPerPixel; // the baseline
      if (y < 0 || y >= sheetHeight) continue;
      if (!mono && arimo && !italic && ARIMO_OK.test(text)) pdf.setFont("Arimo", bold ? "bold" : "normal");
      else pdf.setFont(mono ? "courier" : "helvetica", bold ? (italic ? "bolditalic" : "bold") : italic ? "italic" : "normal");
      pdf.setFontSize(fs * mmPerPixel * 72 / 25.4);
      pdf.setTextColor(col[0], col[1], col[2]);
      const count = [...text].length, c = ls * mmPerPixel, w = pdf.getTextWidth(text) + c * (count - 1);
      const span = (q.width - ls) * mmPerPixel; // the line on the page, from its first letter to its last
      const hs = count > 1 ? Math.min(1.2, Math.max(0.8, span / w)) : 1;
      const x = left + (q.left - bounds.left) * mmPerPixel + (count > 1 ? 0 : (span - w) / 2);
      if (alpha < 0.99) pdf.setGState(new pdf.GState({ opacity: alpha }));
      pdf.text(text, x, y, { charSpace: c, horizontalScale: hs });
      if (alpha < 0.99) pdf.setGState(new pdf.GState({ opacity: 1 }));
    }
  }
  // 3.99.522: every PDF made by the portal is LOCKED: it opens and prints, but cannot be changed, copied or filled in
  // (a random owner password that nobody knows), and it carries the company, the title and the TRX ID in its properties
  const pdfLock = () => ({ userPassword: "", ownerPassword: Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join(""), userPermissions: ["print"] });
  // 3.99.612: a page picture with NO transparency (white under it): jsPDF puts it in the PDF as it is, instead of
  // unpacking and packing every pixel again in JavaScript (that froze the screen for seconds on a phone)
  function opaqueCut(src, x, y, w, h) {
    const c = document.createElement("canvas"); c.width = w; c.height = h;
    const g = c.getContext("2d", { alpha: false }); g.fillStyle = "#fff"; g.fillRect(0, 0, w, h);
    g.drawImage(src, x, y, w, h, 0, 0, w, h);
    return c;
  }
  const pngBytes = (c) => new Promise((resolve, reject) => c.toBlob((b) => (b ? resolve(b) : reject(new Error("Page image unavailable"))), "image/png")).then(async (b) => new Uint8Array(await b.arrayBuffer()));
  async function renderPdf(desk, meta = {}) {
    const [h2c, lib] = await Promise.all([need("h2c"), need("jspdf")]);
    await Promise.all([document.fonts?.ready, ...$$("img", desk).map((im) => im.decode().catch(() => {}))]);
    let pdf = null;
    for (const pg of $$(".page", desk)) {
      const [w, h] = pg.matches(".a4l,.landscape") ? [297, 210] : pg.classList.contains("letter") ? [215.9, 279.4] : pg.classList.contains("a5l") ? [210, 148] : [210, 297];
      // Cap the pixel count for mobile canvas limits while preserving fine print.
      const scale = Math.min(4, Math.sqrt(15000000 / (pg.offsetWidth * pg.offsetHeight)));
      const card = pg.querySelector(".idc-pair.print");
      // 3.99.516: the ID card's words are drawn with the bundled Arimo font (the same on every phone and computer), loaded
      // first, and letter by letter at the places the page gave them, so the words never run together (no lost spaces)
      const arimo = (doc) => Promise.all(["400 10px Arimo", "700 10px Arimo"].map((f) => doc.fonts?.load(f).catch(() => {})));
      if (card) await arimo(document);
      let words = card ? cardTextRuns(card) : []; // 3.99.562: the card's words, written as real text after the picture
      const canvas = await h2c(pg, { scale, useCORS: true, backgroundColor: "#ffffff", logging: false,
        // 3.99.720: only this page is copied (not the open screen with its lists nor the other pages): much faster on a phone
        ignoreElements: (el) => (el.parentNode === document.body && !el.contains(pg)) || (el !== pg && el.classList?.contains("page")),
        onclone: async (doc, clone) => {
          for (const el of clone.querySelectorAll(":scope > .pg-edge[data-words]")) if (edgeWords(el)) el.style.backgroundImage = "none"; // 3.99.565: written as real text
          if (!card) return;
          for (const text of clone.querySelectorAll(".idc-pframe")) text.style.visibility = "hidden";
          if (words.length && !hideCardText(doc, clone.querySelector(".idc-pair.print"), words)) words = []; // the copy differs: the picture keeps its words
          await arimo(doc);
          const view = doc.defaultView;
          for (const el of clone.querySelectorAll(".idc-pair *")) {
            const ls = view.getComputedStyle(el).letterSpacing;
            if (ls === "normal" || ls === "0px") el.style.letterSpacing = "0.01px";
          }
        } });
      // 3.99.605: THE ID CARD PDF IS CARD SIZE: 2 pages of 54 x 86 mm (page 1 the front, page 2 the back), no A4 sheet
      const faces = card ? [...card.querySelectorAll(":scope > .idc-face")] : [];
      if (faces.length) {
        if (!pdf) pdf = new lib.jsPDF({ orientation: "portrait", unit: "mm", format: [54, 86], compress: true, encryption: pdfLock() });
        const pb = pg.getBoundingClientRect(), px = canvas.width / pb.width, ar = words.length ? embedArimo(pdf, await arimoFiles()) : false; // a saved card (pictures only): no font
        for (let f = 0; f < faces.length; f++) {
          const fb = faces[f].getBoundingClientRect(), part = opaqueCut(canvas, Math.round((fb.left - pb.left) * px), Math.round((fb.top - pb.top) * px), Math.round(fb.width * px), Math.round(fb.height * px));
          if (pdf.__eoUsed) pdf.addPage([54, 86], "portrait");
          pdf.__eoUsed = true;
          pdf.addImage(await pngBytes(part), "PNG", 0, 0, 54, 86, undefined, "FAST");
          const mm = 54 / fb.width, inFace = (r) => { const x = r.q.left + r.q.width / 2, y = r.q.top + r.q.height / 2; return x >= fb.left && x <= fb.right && y >= fb.top && y <= fb.bottom; };
          drawCardText(pdf, faces[f], words.filter(inFace), mm, 0, 0, 86, ar);
          drawCardMicrotext(pdf, faces[f], mm, 0, 0, 86, ar);
          part.width = part.height = 0;
        }
        canvas.width = canvas.height = 0;
        continue;
      }
      const cw = canvas.width, perSheet = Math.round((cw * h) / w);
      // where each sheet ends: a white line a little above the sheet's end (not through a row of writing)
      const g = canvas.getContext("2d"), cuts = [0];
      while (canvas.height - cuts[cuts.length - 1] > perSheet * 1.02) {
        let cut = cuts[cuts.length - 1] + perSheet;
        for (let y = cut, stop = cut - Math.round(perSheet * 0.12); y > stop; y -= 2) {
          const row = g.getImageData(0, y, cw, 1).data;
          let white = true;
          for (let i = 0; i < row.length; i += 16) if (row[i] < 245 || row[i + 1] < 245 || row[i + 2] < 245) { white = false; break; }
          if (white) { cut = y; break; }
        }
        cuts.push(cut);
      }
      cuts.push(canvas.height);
      for (let i = 0; i + 1 < cuts.length; i++) {
        const ph = cuts[i + 1] - cuts[i];
        const part = opaqueCut(canvas, 0, cuts[i], cw, ph);
        const k = Math.min(w / cw, h / ph);
        // 3.99.768: an A5 paper (the Invoice, the Receipt) is an A5 landscape page in the PDF; every other sheet is A4
        const [sw, sh] = w > h && w === 297 ? [297, 210] : w === 215.9 ? [215.9, 279.4] : h === 148 && !pg.matches(".has-rc") ? [210, 148] : [210, 297]; // 3.99.423: Letter stays Letter
        if (!pdf) { pdf = new lib.jsPDF({ orientation: sw > sh ? "landscape" : "portrait", unit: "mm", format: [sw, sh], compress: true, encryption: pdfLock() }); pdf.__eoUsed = true; }
        else if (!pg.matches(".rc")) pdf.addPage([sw, sh], sw > sh ? "landscape" : "portrait");
        pdf.addImage(await pngBytes(part), "PNG", (w - cw * k) / 2, pg.matches(".rc") ? 148.5 : 0, cw * k, ph * k, undefined, "FAST");
        const ar = (card || pg.querySelector(":scope > .pg-edge[data-words]")) && embedArimo(pdf, await arimoFiles()); // 3.99.584: one font inside the PDF
        if (card) drawCardText(pdf, pg, words, k * cw / pg.getBoundingClientRect().width, (w - cw * k) / 2, -cuts[i] * k, ph * k, ar);
        if (card) drawCardMicrotext(pdf, pg, k * cw / pg.getBoundingClientRect().width, (w - cw * k) / 2, -cuts[i] * k, ph * k, ar);
        drawEdgeText(pdf, pg, k * cw / pg.getBoundingClientRect().width, (w - cw * k) / 2, -cuts[i] * k, ph * k, ar);
        part.width = part.height = 0;
      }
      canvas.width = canvas.height = 0;
    }
    if (!pdf) throw new Error("there is no page");
    pdf.setProperties({ title: String(meta.title || document.title || C.company.name), subject: meta.trx ? `TRX ID ${String(meta.trx).toUpperCase()}` : `${C.company.name} official document`,
      author: C.company.name, creator: APP, keywords: `${C.company.name}, official, verify at ${siteName() || "emonoverruns.online"}/verify` });
    return pdf.output("blob");
  }
  async function savePdf(pv, desk, title, btn, file = "") { // 3.99.527: file: the PDF's own name (e.g. the voucher no CV-202612-006)
    if (btn.disabled) return;
    const label = btn.innerHTML;
    btn.disabled = true; btn.innerHTML = `<span class="spin sm"></span> Preparing PDF…`;
    // 3.99.386: a loading pop-up while the PDF is made; "Downloaded" when it is done
    const pop = workPop("Preparing your document", title);
    let ok = false;
    const capture = desk.cloneNode(true);
    capture.removeAttribute("id");
    capture.classList.add("pdf-capture");
    capture.setAttribute("aria-hidden", "true");
    capture.style.cssText = "position:fixed;left:-10000px;top:0;width:297mm;max-width:none;overflow:visible;zoom:1;pointer-events:none";
    pv.appendChild(capture);
    try {
      const originals = $$("canvas", desk), copies = $$("canvas", capture);
      copies.forEach((canvas, i) => { canvas.width = originals[i].width; canvas.height = originals[i].height; canvas.getContext("2d").drawImage(originals[i], 0, 0); });
      const blob = await renderPdf(capture, { title, trx: capture.querySelector(".ph-trx b, .pg-trx .tx b")?.textContent || "" });
      const nos = [...new Set(String(file || title).match(OLD_NO) || [])]; // the file has the number that is on the paper
      const now = nos.length ? await Promise.resolve(sb.rpc("doc_codes_for", { p_numbers: nos })).then((r) => new Map((r.data || []).map((x) => [x.old_no, x.code])), () => new Map()) : new Map();
      const name = (String(file || title).replace(OLD_NO, (x) => now.get(x) || x).replace(/[\\/:*?"<>|·•–—]+/g, "-").replace(/\s+/g, " ").trim() || "Document") + ".pdf";
      await downloadFile(name, blob); ok = true;
    } catch (e) {
      console.error(e);
      toast(`Could not make the PDF: ${e.message || e}. Use Print instead.`, true);
    } finally {
      capture.remove();
      btn.disabled = false; btn.innerHTML = label;
      if (ok) { pop.classList.add("done"); pop.querySelector("b").textContent = "Downloaded"; setTimeout(() => pop.remove(), 1400); } else pop.remove();
    }
    return ok;
  }
  // the document's own number, from its title (Invoice INV-202611-0001: INV-202611-0001)
  const docId = (t) => (String(t || "").toUpperCase().match(/\b[A-Z]{1,6}(?:-[A-Z0-9]+){1,4}\b/) || [""])[0];
  // 3.99.776: the waves in the letterhead, more lines, from edge to edge of the box, under the words. Clear light colors, not
  // see-through ones: a black laser printer turns a pale tint into loose dots
  const headWave = () => {
    const waves = Array.from({ length: 18 }, (_, k) => {
      let d = "";
      for (let x = 0; x <= 700; x += 7) d += `${x ? " L" : "M"}${x} ${(43 + (k - 8.5) * 3.4 + Math.sin((x / 116.7) * 2 * Math.PI + k * 0.24) * 11).toFixed(1)}`;
      return `<path d="${d}" stroke="${k % 2 ? "#d9c48f" : "#a9bbe2"}" stroke-width=".45" fill="none"/>`;
    }).join("");
    return `<img class="ph-wave" alt="" aria-hidden="true" src="data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="700" height="86" viewBox="0 0 700 86" preserveAspectRatio="none">${waves}</svg>`)}">`;
  };
  // 3.99.522: THE MICROTEXT LINES of every paper: down the left edge (blue, read upwards) and the right edge (gold, read
  // downwards), in the white margin where they never cover a word: EMON OVERRUNS · the paper's number ·
  // the customer's public ID · VERIFY AT the website. Tiny (about 1.1 mm), readable with a magnifier, very little ink.
  // 3.99.564: each edge line is drawn for its OWN length (fitEdges, once the pages are made): whole words from the top to the
  // bottom, evenly spaced (no gap in the middle, no word cut at the end); the tile below is only the first look
  // 3.99.565: the places of the words along the line (the screen picture and the PDF's real text use the same ones)
  const EDGE_FS = 4.8; // 3.99.668: 1.25 mm letters (a drawing unit is 0.26 mm), a little smaller than 3.99.657's 1.45 mm
  const edgeLayout = (words, H) => {
    const fs = EDGE_FS, gap = 9, len = (w) => w.length * fs * 0.86, list = []; // 3.99.668: the letters' own width and a clear space after every letter and word (never squeezed)
    let used = 0;
    for (let i = 0; ; i++) {
      const w = words[i % words.length], tl = len(w);
      if (used + (list.length ? gap : 0) + tl > H - 8) {
        const short = words.find((x) => used + gap + len(x) <= H - 8); // the end: a shorter word that still fits
        if (short && list.length) { list.push(short); used += gap + len(short); }
        break;
      }
      used += (list.length ? gap : 0) + tl; list.push(w);
    }
    const g = list.length > 1 ? gap + (H - 8 - used) / (list.length - 1) : gap; // the space left shared by every gap
    const out = [];
    let x = 4;
    list.forEach((w, i) => {
      const tl = len(w);
      out.push({ t: w, x, tl });
      x += tl + g;
      if (i < list.length - 1) out.push({ t: "·", x: x - g / 2 - 1, tl: 0 });
    });
    return out;
  };
  const edgeSvg = (words, fill, op, up, H) => {
    const out = edgeLayout(words, H).map((o) => `<text x="${o.x.toFixed(1)}" y="0" font-family="Arial" font-weight="700" font-size="${EDGE_FS}"${o.tl ? ` textLength="${o.tl.toFixed(1)}" lengthAdjust="spacing"` : ""} fill="${fill}" fill-opacity="${op}">${esc(o.t)}</text>`).join("");
    const t = up ? `<g transform="translate(7 ${H.toFixed(1)}) rotate(-90)">${out}</g>` : `<g transform="translate(3 0) rotate(90)">${out}</g>`;
    return `url('data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="10" height="${H.toFixed(1)}" viewBox="0 0 10 ${H.toFixed(1)}" preserveAspectRatio="none">${t}</svg>`)}')`;
  };
  // 3.99.565: in the PDF the edge words are REAL TEXT (sharp on the printed paper, not a soft picture), at the same places
  const edgeWords = (el) => { try { const w = JSON.parse(el.dataset.words || "[]"); return Array.isArray(w) && w.length ? w : null; } catch { return null; } };
  function drawEdgeText(pdf, page, mmPerPixel, left, top, sheetHeight, ar = false) {
    const bounds = page.getBoundingClientRect();
    for (const el of page.querySelectorAll(":scope > .pg-edge[data-words]")) {
      const words = edgeWords(el), r = el.getBoundingClientRect(), H = (el.offsetHeight * 25.4) / 96 / 0.26;
      if (!words || !(H > 20) || !r.width) continue;
      const [fill, , up] = EDGE_LOOK[el.classList.contains("l") ? "l" : "r"];
      const ux = (r.width / 10) * mmPerPixel, uy = (r.height / H) * mmPerPixel;
      const x0 = left + (r.left - bounds.left) * mmPerPixel, y0 = top + (r.top - bounds.top) * mmPerPixel;
      pdf.setFont(ar && ARIMO_OK.test(words.join(" ")) ? "Arimo" : "helvetica", "bold"); pdf.setFontSize((EDGE_FS * ux * 72) / 25.4); pdf.setTextColor(fill); // 3.99.584: the embedded font
      for (const o of edgeLayout(words, H)) {
        // the left line reads from the bottom up, the right line from the top down (as on the screen)
        const bx = x0 + (up ? 7 : 3) * ux, by = y0 + (up ? H - o.x : o.x) * uy, end = by + (up ? -1 : 1) * (o.tl || 2) * uy;
        if (Math.min(by, end) < 0 || Math.max(by, end) > sheetHeight) continue; // on this sheet only
        const opt = { angle: up ? 90 : -90 };
        if (o.tl) { const nat = pdf.getTextWidth(o.t), want = o.tl * uy; if (want > nat && o.t.length > 1) opt.charSpace = (want - nat) / (o.t.length - 1); else opt.horizontalScale = want / nat; } // 3.99.668: a space between the letters
        pdf.text(o.t, bx, by, opt);
      }
    }
  }
  const EDGE_LOOK = { l: ["#4a69b0", "1", true], r: ["#8a6d2c", "1", false] }; // 3.99.668: smaller letters in a clear mid blue / mid gold (3.99.657's very light tints printed as loose dots: the words could not be read)
  const secEdge = (id, ident = "") => {
    const site = (siteName() || "emonoverruns.online").toUpperCase();
    const words = ["EMON OVERRUNS", ...(id ? [id] : []), ...(ident ? [ident] : []), `VERIFY AT ${site}`];
    const div = (k) => `<div class="pg-edge ${k}" aria-hidden="true" data-words="${esc(JSON.stringify(words))}" style="background-image:${edgeSvg(words, ...EDGE_LOOK[k], 470)}"></div>`;
    return div("l") + div("r");
  };
  // 10 drawing units are the line's 2.6 mm width; its length comes from the page (a page's size in CSS px: 96 to the inch)
  // 3.99.782: on a paper that does not fill its page the lines end just under the last row, not down the empty part
  const EDGE_SKIP = ".pg-edge, .pg-trx, .pg-num, .pg-name, .pg-web, .pg-view";
  function endEdges(pg) {
    const box = pg.getBoundingClientRect(), k = box.height / pg.offsetHeight || 1;
    let end = Math.max(0, ...[...pg.children, ...$$(".eo-stamp", pg)].filter((el) => !el.matches(EDGE_SKIP)).map((el) => (el.getBoundingClientRect().bottom - box.top) / k)) + 8;
    // the hidden name of a paper with no barcode, then the TRX ID of a page with no letterhead: they come up under the last row too
    for (const el of $$(":scope > .pg-name.one > img.own, :scope > .pg-trx", pg).sort((a, b) => b.matches("img") - a.matches("img"))) {
      if (!el.offsetHeight || (el.matches(".pg-trx") && !el.textContent.trim()) || end + 6 >= el.offsetTop) continue;
      el.style.bottom = "auto"; el.style.top = `${Math.round(end + 6)}px`; end += 10 + el.offsetHeight;
    }
    for (const el of $$(":scope > .pg-edge", pg)) if (end > el.offsetTop && end < el.offsetTop + el.offsetHeight) { el.style.height = `${Math.round(end - el.offsetTop)}px`; el.style.bottom = "auto"; }
  }
  function fitEdges(desk) {
    $$(".page:not(.bare)", desk).forEach(endEdges);
    for (const el of $$(".page > .pg-edge[data-words]", desk)) {
      const k = el.classList.contains("l") ? "l" : "r", H = (el.offsetHeight * 25.4) / 96 / 0.26;
      let words; try { words = JSON.parse(el.dataset.words); } catch { continue; }
      if (!(H > 20) || !words?.length) continue;
      el.style.backgroundImage = edgeSvg(words, ...EDGE_LOOK[k], H);
      el.style.backgroundSize = "100% 100%"; el.style.backgroundRepeat = "no-repeat";
    }
  }
  // 3.99.522: HIGH SECURITY ON THE SCREEN. Over every page of a preview lies a faint VIEW ONLY line with the name of who is
  // looking and the time (a photo of the screen shows who took it). Screen only: never printed (styles.css) and never in the
  // PDF (data-html2canvas-ignore). The words of a paper cannot be selected or copied, its pictures cannot be dragged or saved.
  const viewMark = () => {
    const who = String(S.profile?.full_name || "").toUpperCase(), when = dateTime(new Date().toISOString());
    const one = (x, y) => `<text x="${x}" y="${y}" text-anchor="middle" transform="rotate(-24 ${x} ${y})" font-family="Arial" font-weight="700" font-size="10" fill="#1d4fb0" fill-opacity=".08" letter-spacing=".5"><tspan x="${x}">${esc(`VIEW ONLY · ${C.company.name}`)}</tspan><tspan x="${x}" dy="13">${esc(who ? `${who} · ${when}` : when)}</tspan></text>`;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="540" height="280">${one(135, 75)}${one(405, 215)}</svg>`; // wide enough: no word cut at the edges
    return `<div class="pg-view" data-html2canvas-ignore="true" aria-hidden="true" style="background-image:url('data:image/svg+xml,${encodeURIComponent(svg)}')"></div>`;
  };
  const editable = (t) => t?.closest?.("input, textarea, select, [contenteditable='true']");
  const onPaper = (t) => !!t?.closest?.(".preview .pv-desk") && !editable(t);
  ["copy", "cut", "contextmenu", "dragstart", "selectstart"].forEach((ev) => document.addEventListener(ev, (e) => { if (onPaper(e.target)) e.preventDefault(); }));
  document.addEventListener("keydown", (e) => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey || !$(".preview .pv-desk") || editable(e.target)) return;
    const k = e.key.toLowerCase();
    if (k === "c" || k === "x" || k === "a" || k === "s" || k === "u") { e.preventDefault(); toast("This paper is protected. Use Print or Download."); }
  });
  // 3.99.199: A CUSTOMER'S PAPER (opts.customerId): the customer's Public Identification is in the security line; with HIDE
  // IDENTITY the real name on the paper is replaced by the Public Identification (only on the printed / downloaded paper)
  const docCust = new Map();
  const loadDocCust = (id) => Promise.resolve().then(() => sb.from("customers").select("id, first_name, middle_name, last_name, no_middle_name, public_ident, hide_identity").eq("id", id).maybeSingle())
    .then((r) => (r.error ? null : r.data), () => null).then((v) => { docCust.set(id, v); setTimeout(() => docCust.delete(id), 60000); return v; });
  const hideNames = (pages, c) => {
    if (!c?.hide_identity || !c.public_ident) return pages;
    const forms = [...new Set([fullName(c), shortName(c, 60), `${c.first_name || ""} ${c.last_name || ""}`.trim()].filter((x) => x && x.length > 3).map((x) => esc(x)))]
      .sort((a, b) => b.length - a.length).map((x) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+"));
    if (!forms.length) return pages;
    const re = new RegExp(forms.join("|"), "gi");
    return pages.map((p) => String(p).replace(re, esc(c.public_ident)));
  };
  // 3.99.403: DOCUMENT CODES (SQL 174): on a paper the old number of an invoice, payment, coverage, collection or credit memo
  // is shown as its new code (INV / ACK / COV / CLN / RPT-2026-0001). The barcodes and QR codes keep the old number.
  const OLD_NO = /\b(?:INV-\d{6}-\d{3,6}|PAY-\d{6}-\d{3,6}|A-\d{4}-\d{4}-\d{3,6}|INS-\d{6}-\d{3,6}|CV-\d{6}-\d{3,6}|EOC-\d{9,12}|PO-\d{6}-\d{3,6}|LOT-\d{6}-\d{3,6}|(?:BD|MN)\d{11,14}|PS-\d{6}-\d{3,6}|QC-\d{4}-\d{4,6}|SOA-\d{6}-[A-Z]{1,4}-?\d{6,12}|PRJ-\d{4}-\d{3,6})\b/g; // 3.99.414: all papers (SQL 176)
  async function documentCodes(root) {
    if (!root) return;
    const nodes = [], found = new Set(), walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) { const n = walker.currentNode, m = n.nodeValue.match(OLD_NO); if (m && !n.parentElement?.closest("script, style")) { nodes.push(n); m.forEach((x) => found.add(x)); } }
    if (!found.size) return;
    const { data, error } = await Promise.resolve(sb.rpc("doc_codes_for", { p_numbers: [...found].slice(0, 300) })).then((r) => r, () => ({ error: true }));
    if (error || !data?.length) return;
    const map = new Map(data.map((r) => [r.old_no, r.code]));
    nodes.forEach((n) => { n.nodeValue = n.nodeValue.replace(OLD_NO, (x) => map.get(x) || x); });
  }
  // 3.99.407: the screens and lists show the new codes too: every number shown in the portal is swapped as it appears
  const codeKnown = new Map(), codeAsk = new Set(); let codeT = 0, codeBusy = false;
  const swapCodes = (root) => {
    if (!root || !S.session) return;
    const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    while (w.nextNode()) {
      const n = w.currentNode, v = n.nodeValue;
      if (!v || v.length > 4000 || !OLD_NO.test(v)) { OLD_NO.lastIndex = 0; continue; }
      OLD_NO.lastIndex = 0;
      if (n.parentElement?.closest("script, style, textarea, [contenteditable]")) continue;
      let hit = false;
      const nv = v.replace(OLD_NO, (x) => { const c = codeKnown.get(x); if (c) { hit = true; return c; } if (c === undefined) codeAsk.add(x); return x; });
      if (hit) n.nodeValue = nv;
    }
    if (codeAsk.size && !codeBusy) {
      const ask = [...codeAsk].slice(0, 300); codeBusy = true;
      ask.forEach((x) => codeAsk.delete(x));
      Promise.resolve(sb.rpc("doc_codes_for", { p_numbers: ask })).then(({ data, error }) => {
        ask.forEach((x) => codeKnown.set(x, null)); // asked: not in the register (yet)
        if (!error) (data || []).forEach((r) => codeKnown.set(r.old_no, r.code));
      }, () => ask.forEach((x) => codeKnown.set(x, null))).finally(() => { codeBusy = false; swapCodes(document.body); });
    }
  };
  new MutationObserver(() => { clearTimeout(codeT); codeT = setTimeout(() => swapCodes(document.body), 120); }).observe(document.body, { childList: true, subtree: true });
  // 3.99.553: THE EOID IS THE MAIN NUMBER OF AN EMPLOYEE (the ID card no, EOID-2026-0001). On every page an employee no
  // (EO-20260601) is shown as that employee's EOID, or nothing when the employee has no card yet, and "Employee No" reads
  // "EOID" (the papers do the same in documentCards). The employee no stays in the database, the search and the barcodes.
  const EMP_NO = /\bEO-\d{8}\b/g, EMP_LABEL = /^employee (id|no|number)( no)?\.?$/i; // only the employee labels (a customer's "ID No" stays)
  const eoidKnown = new Map(), eoidAsk = new Set(); let eoidBusy = false, eoidLoad = null, eoidFor = "";
  const eoidNo = (no) => { const v = String(no || "").trim().toUpperCase(); return /^EOID-/.test(v) ? v : eoidKnown.get(v) || ""; };
  const eoidAnswer = (nums, data) => {
    (data || []).forEach((r) => { if (r.employee_no) eoidKnown.set(String(r.employee_no).toUpperCase(), r.card_no || ""); });
    nums.forEach((x) => { if (!eoidKnown.has(x)) eoidKnown.set(x, ""); });
  };
  // 3.99.809: the employee numbers behind an EOID (typed with or without its dashes, or only its first part)
  const eoidEmployees = async (t) => { const b = bareNo(t); if (!/^EOID\d+$/.test(b)) return []; await eoidsReady(); return [...eoidKnown].filter(([, c]) => c && eoidLike(c, b)).map(([n]) => n); };
  // every employee's EOID, once per sign-in (a new card: eoidsReady(true))
  function eoidsReady(again = false) {
    if (!S.session) return Promise.resolve();
    if (again || eoidFor !== S.session.user.id) { eoidFor = S.session.user.id; eoidLoad = null; eoidKnown.clear(); }
    return (eoidLoad ||= (async () => {
      const { data: ems } = await Promise.resolve(sb.from("employees").select("employee_no")).then((r) => r, () => ({ data: [] }));
      const nums = [...new Set((ems || []).map((e) => String(e.employee_no || "").toUpperCase()).filter((x) => /^EO-\d{8}$/.test(x)))];
      if (!nums.length) return;
      const { data, error } = await Promise.resolve(sb.rpc("document_people", { p_numbers: nums, p_profiles: [] })).then((r) => r, () => ({ error: true }));
      if (!error) eoidAnswer(nums, data);
    })().catch(() => {}).then(() => swapEoids(document.body)));
  }
  // 3.99.903: every EOID on a page or a paper with its full number (not in what a person is writing)
  const shortEoids = (root) => {
    if (!/EOID|\bSP-20/.test(root.textContent)) return;
    const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    while (w.nextNode()) {
      const n = w.currentNode, v = n.nodeValue, s = eoShort(v);
      if (s !== v && !n.parentElement?.closest("script, style, textarea, [contenteditable]")) n.nodeValue = s;
    }
  };
  const swapEoids = (root) => {
    if (!root) return;
    shortEoids(root);
    if (!S.session) return;
    const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    while (w.nextNode()) {
      const n = w.currentNode, v = n.nodeValue;
      if (!v || v.length > 4000) continue;
      const t = v.trim(), label = EMP_LABEL.test(t), num = !label && EMP_NO.test(v); EMP_NO.lastIndex = 0;
      if (!label && !num) continue;
      if (n.parentElement?.closest("script, style, textarea, [contenteditable], [data-eo-raw], .pv-desk, .preview")) continue;
      if (label) { n.nodeValue = v.replace(t, "EOID"); continue; }
      let hit = false, nv = v.replace(EMP_NO, (x) => { if (eoidKnown.has(x)) { hit = true; return eoShort(eoidKnown.get(x)); } eoidAsk.add(x); return x; });
      if (!hit) continue;
      nv = nv.replace(/\(\s*\)/g, "").replace(/(\s*·\s*){2,}/g, " · ");
      if (/^\s*EO-\d{8}/.test(v)) nv = nv.replace(/^\s*·\s*/, "");
      if (/EO-\d{8}\s*$/.test(v)) nv = nv.replace(/\s*·\s*$/, "");
      n.nodeValue = nv;
    }
    if (!root.closest?.(".preview, .pv-desk")) fitStamps(root); // the ID card and My Stamp on the screen
    if (eoidAsk.size && !eoidBusy) {
      const ask = [...eoidAsk].slice(0, 300); eoidBusy = true; ask.forEach((x) => eoidAsk.delete(x));
      Promise.resolve(sb.rpc("document_people", { p_numbers: ask, p_profiles: [] })).then(({ data, error }) => eoidAnswer(ask, error ? [] : data), () => eoidAnswer(ask, []))
        .finally(() => { eoidBusy = false; swapEoids(document.body); });
    }
  };
  // at once, as each part of a page is drawn (before it shows), when the EOIDs are known
  new MutationObserver((ms) => {
    for (const m of ms) for (const x of m.addedNodes) { const el = x.nodeType === 1 ? x : x.parentElement; if (el && el.isConnected) swapEoids(el); }
  }).observe(document.body, { childList: true, subtree: true });
  // 3.99.905: THE NAME STAMP: the EOID (and the date) under a name starts and ends exactly where the name does (EMON HASAN): first its
  // letters a little smaller or larger, then the space between them; a very short name is made a little wider. Measured in the
  // letters' own sizes, so it is the same on the screen, the print, the PDF and the ID card
  let stampPen = null;
  function fitStamps(root) {
    if (!root?.querySelectorAll) return;
    const all = $$(".eo-stamp:not(.vst)", root); if (root.matches(".eo-stamp:not(.vst)")) all.push(root);
    const put = (el, css) => Object.entries(css).forEach(([k, v]) => el.style.setProperty(k, v, "important"));
    for (const st of all) {
      const b = st.querySelector(":scope > b"), lines = $$(":scope > i, :scope > small", st).filter((x) => x.textContent.trim());
      if (!b || !lines.length) continue;
      [b, ...lines].forEach((el) => ["font-size", "letter-spacing", "margin-left", "margin-right"].forEach((k) => el.style.removeProperty(k)));
      stampPen ||= document.createElement("canvas").getContext("2d");
      // in parts of the letter size: the width of the words without space, the empty edge at the left and the right, the gaps
      const look = (el) => {
        const c = getComputedStyle(el), t = el.textContent.trim().toUpperCase();
        stampPen.font = `${c.fontStyle} ${c.fontWeight} 100px ${c.fontFamily}`;
        const m = stampPen.measureText(t), size = parseFloat(c.fontSize);
        return { size, n: t.length - 1, w: m.width / 100, l: -m.actualBoundingBoxLeft / 100, r: (m.width - m.actualBoundingBoxRight) / 100, gap: (parseFloat(c.letterSpacing) || 0) / size };
      };
      const ink = (o, gap) => o.w - o.l - o.r + gap * o.n, edges = (o, gap) => ({ "letter-spacing": `${gap.toFixed(4)}em`, "margin-left": `${(-o.l).toFixed(4)}em`, "margin-right": `${(-o.r - gap).toFixed(4)}em` });
      const nm = look(b), base = parseFloat(getComputedStyle(st).fontSize); if (!nm.size || !base || nm.n < 1) continue;
      const rows = lines.map((el) => ({ el, o: look(el) })).filter((x) => x.o.n > 0);
      const least = nm.size * 0.56, wide = Math.max(ink(nm, nm.gap) * nm.size, ...rows.map((x) => ink(x.o, 0) * least));
      put(b, edges(nm, (wide / nm.size - ink(nm, 0)) / nm.n));
      const eoid = rows.some((x) => /^EOID/i.test(x.el.textContent.trim()));
      rows.forEach(({ el, o }) => {
        if (!eoid && wide > ink(o, 0.3) * nm.size * 0.8) return put(el, { "font-size": `${((nm.size * 0.8) / base).toFixed(4)}em`, ...edges(o, 0.06) }); // only a date under a long name: not pulled apart
        let size = Math.min(nm.size * 0.8, Math.max(least, wide / ink(o, 0.06)));
        if (wide / size - ink(o, 0) > 0.25 * o.n) size = nm.size * 0.95; // a long name: larger letters, less space between
        put(el, { "font-size": `${(size / base).toFixed(4)}em`, ...edges(o, (wide / size - ink(o, 0)) / o.n) });
      });
    }
  }
  async function documentCards(root, issuedOn) {
    if (root) await cardNumbers(root, issuedOn);
    fitStamps(root);
  }
  async function cardNumbers(root, issuedOn) {
    shortEoids(root);
    const pattern = /\bEO-\d{7,}\b/g;
    const nodes = [], numbers = new Set();
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const node = walker.currentNode, value = node.nodeValue;
      if (node.parentElement?.closest(".idc-front, [data-eo-raw]")) continue; // 3.99.526: [data-eo-raw] keeps the EMPLOYEE NO as written
      const found = value.match(pattern);
      if (found) {
        found.forEach(n => numbers.add(n));
        nodes.push({ node, value });
        node.nodeValue = value.replace(pattern, "");
      }
      if (/^(employee (id|no|number)( no)?|id no)\.?$/i.test(value.trim())) node.nodeValue = "EOID";
    }
    if (!numbers.size) return;
    const { data, error } = await sb.rpc("document_people", { p_numbers: [...numbers], p_profiles: [] });
    if (error) { toast("The card details could not be loaded. Check your internet connection.", true); return; }
    const byNumber = new Map((data || []).map(row => [row.employee_no, row]));
    const localDay = stamp => new Date(stamp).toLocaleDateString("en-CA", { timeZone: "Asia/Manila" });
    for (const { node, value } of nodes) {
      node.nodeValue = value.replace(pattern, n => eoShort(byNumber.get(n)?.card_no));
      const stamp = node.parentElement?.closest(".eo-stamp");
      if (!stamp) continue;
      const person = byNumber.get(value.trim());
      const printedDate = stamp.querySelector(".st-date")?.textContent;
      const parsed = printedDate && Date.parse(printedDate);
      const day = issuedOn || (Number.isFinite(parsed) ? isoDay(new Date(parsed)) : "");
      const holdsPost = person?.posts?.some(([start, end]) => day
        ? localDay(start) <= day && (!end || localDay(end) > day)
        : !end);
      if (person?.is_director || holdsPost) stamp.classList.add("st-boss");
    }
  }

  // Measure at the paper's physical width. Move intact boxes first, then split a long table between rows.
  // 3.99.413: a paper only a little too long for one sheet (up to about 30% over) is shrunk evenly to fit ONE page: it still
  // starts at the top, the space left stays at the bottom; longer papers (lists, statements) go on to more pages as before
  // 3.99.573: EVERY PAPER KEEPS A LITTLE SPACE FREE AT ITS FOOT (about 1 cm). A printer can make the words a little longer
  // than the screen does (its own font sizes): with no space left, the last part (the signing, the QR code) went alone to a
  // second sheet. A paper that runs into that space is made a little smaller (one page), a long one goes on a page sooner.
  const PAGE_SPARE = 30;
  // the height the paper's words need (not its smallest height on the screen)
  function pageNeed(pg) {
    const s = pg.style, v = s.getPropertyValue("min-height"), p = s.getPropertyPriority("min-height");
    s.setProperty("min-height", "0px", "important");
    const h = pg.scrollHeight;
    if (v) s.setProperty("min-height", v, p); else s.removeProperty("min-height");
    return h;
  }
  function fitOnePage(pg, height) {
    if (pg.classList.contains("bare") || pg.querySelector(":scope > .pg-fit")) return;
    // 3.99.570: a paper that must stay ONE page ([data-one-page]: the Daily Sales Report) is made as small as it needs
    // (down to 40%), however long the day was; any other paper only a little (to 70%), else it goes on to a second page
    const one = !!pg.querySelector("[data-one-page]"), least = one ? 0.4 : 0.7;
    const over = pageNeed(pg);
    if (over <= height - PAGE_SPARE + 2 || over > height * (one ? 2.4 : 1.32)) return;
    const css = getComputedStyle(pg), avail = height - parseFloat(css.paddingTop) - Math.max(34, parseFloat(css.paddingBottom)) - 12 - PAGE_SPARE;
    const kids = [...pg.childNodes].filter((n) => !(n.nodeType === 1 && getComputedStyle(n).position === "absolute"));
    const box = document.createElement("div"); box.className = "pg-fit";
    kids.forEach((k) => box.appendChild(k)); pg.prepend(box);
    let f = Math.min(1, avail / box.offsetHeight), used = 1;
    for (let t = 0; t < (one ? 10 : 6) && f > least; t++) {
      box.style.cssText = `width:${100 / f}%;transform:scale(${f});transform-origin:top left;margin-bottom:0`; used = f;
      const h = box.offsetHeight; box.style.marginBottom = `${-(1 - f) * h}px`;
      if (h * f <= avail + 1) break;
      f = Math.min(f - 0.01, avail / h);
    }
    if (pg.scrollHeight > height + 2) { kids.forEach((k) => pg.insertBefore(k, box)); box.remove(); return; } // still too long: back as it was, split as before
    box.style.setProperty("--fit", String(used)); // 3.99.567: the print shrinks it by zoom (a scale is not seen by the page breaks)
    // 3.99.573: a zoom lays the words out a little longer than a scale (thin lines stay 1 pixel): the print's zoom is tried
    // here first and made a little smaller until the paper fits
    const shown = box.style.cssText;
    let z = Math.floor(used * 10000) / 10000;
    box.style.cssText = `zoom:${z}`;
    for (let t = 0; t < 12 && z > least - 0.1 && pageNeed(pg) > height - 12; t++) { z = Math.floor((z - 0.01) * 10000) / 10000; box.style.zoom = String(z); }
    box.style.cssText = shown;
    printZoom(box, z);
  }
  // 3.99.573: THE PRINT SHRINKS THE PAPER TOO. The browser's real print does not use a zoom given as a variable
  // (zoom: var(--fit)): the paper printed full size and its last part went to a second sheet (the Daily Sales Report, the
  // Delivery Sheet, All Details ...). Each size gets its own print rule with the number written in it, which the print uses.
  const fitSizes = new Set();
  function printZoom(box, f) {
    const v = String(Math.floor(f * 10000) / 10000); // rounded down: never bigger than on the screen
    box.dataset.fit = v;
    if (fitSizes.has(v)) return;
    fitSizes.add(v);
    let st = document.getElementById("pgFitPrint");
    if (!st) { st = document.createElement("style"); st.id = "pgFitPrint"; document.head.appendChild(st); }
    st.textContent += `@media print { .page > .pg-fit[data-fit="${v}"] { zoom: ${v} !important; } }\n`;
  }
  // 3.99.571: just before Print / Download PDF every paper is measured again (3.99.573: all, not only the one-page ones):
  // one that grew after it was made (a picture, a name or a mark that came late) is made small again, so it still fits its page
  function refitOnePage(desk) {
    if (matchMedia("print").matches) return; // measured as on the screen only (in the print's own layout the sizes differ)
    const zoom = desk.style.zoom; desk.style.zoom = 1;
    try {
      for (const pg of $$(".page", desk)) {
        if (pg.matches(".bare,.a4l,.a5l,.landscape,.letter")) continue;
        const height = pg.getBoundingClientRect().width * 297 / 210;
        if (pageNeed(pg) <= height - PAGE_SPARE + 2) continue;
        const box = pg.querySelector(":scope > .pg-fit");
        if (box) { [...box.childNodes].forEach((k) => pg.insertBefore(k, box)); box.remove(); }
        fitOnePage(pg, height);
      }
    } finally { desk.style.zoom = zoom; }
  }
  window.addEventListener("beforeprint", () => { const d = document.getElementById("pvDesk"); if (d) refitOnePage(d); }); // Ctrl+P too
  function paginatePaper(desk) {
    const zoom = desk.style.zoom;
    desk.style.zoom = 1;
    try {
      for (const first of $$(".page", desk)) {
        { const sh = first.getBoundingClientRect(), land = first.matches(".a4l,.landscape");
          fitOnePage(first, sh.width * (first.matches(".a5l") ? 148 / 210 : land ? 210 / 297 : first.matches(".letter") ? 279.4 / 215.9 : 297 / 210)); }
        let pg = first;
        while (pg) {
          const sheet = pg.getBoundingClientRect(), landscape = pg.matches(".a4l,.landscape");
          const height = sheet.width * (pg.matches(".a5l") ? 148 / 210 : landscape ? 210 / 297 : pg.matches(".letter") ? 279.4 / 215.9 : 297 / 210);
          const spare = pg.matches(".bare") ? 0 : PAGE_SPARE; // 3.99.573: the space kept free at the foot
          if ((spare ? pageNeed(pg) : pg.scrollHeight) <= height - spare + 2) break;
          // 3.99.694: TWO-COLUMN TEXT (the agreements): whole parts go on to the next page until this page fits, so each page
          // is full (a cut inside the columns left pages half empty, or the head alone on the first page)
          const cols = pg.querySelector(":scope > .lg-cols");
          if (cols && cols.children.length > 1) {
            const fits = () => pageNeed(pg) <= height - spare + 2;
            const fixed = [...pg.children].filter((el) => getComputedStyle(el).position === "absolute");
            fixed.forEach((el) => el.remove());
            const rest = []; for (let n = cols.nextSibling; n; n = n.nextSibling) rest.push(n);
            rest.forEach((n) => n.remove());
            const more = cols.cloneNode(false); more.classList.add("lg-next"); // its first part is not the summary
            while (!fits() && cols.children.length > 1) more.prepend(cols.lastElementChild);
            if (fits()) {
              if (!more.children.length) { rest.forEach((n) => pg.appendChild(n)); if (!fits()) rest.forEach((n) => n.remove()); }
              const next = pg.cloneNode(false);
              if (more.children.length) next.appendChild(more);
              rest.filter((n) => !n.parentNode).forEach((n) => next.appendChild(n));
              fixed.forEach((el) => { pg.appendChild(el); if (el.matches(".pg-trx,.pg-num,.pg-name,.pg-edge,.pg-web,.pg-view")) next.appendChild(el.cloneNode(true)); });
              if (next.childNodes.length > fixed.length) { pg.after(next); pg = next; }
              continue;
            }
            [...more.children].forEach((k) => cols.appendChild(k)); rest.forEach((n) => pg.appendChild(n)); fixed.forEach((el) => pg.appendChild(el)); // one part too long: cut as before
          }
          const css = getComputedStyle(pg);
          const top = pg.eoBody?.isConnected ? pg.eoBody.getBoundingClientRect().top : sheet.top + parseFloat(css.paddingTop); // a next page: under its letterhead
          const bottom = sheet.top + height - Math.max(34, parseFloat(css.paddingBottom)) - 20 - spare;
          const furniture = [...pg.children].filter(el => getComputedStyle(el).position === "absolute");
          const blocks = [...pg.querySelectorAll("div, table, tr, .pbox, .box, .soa-sec, .soa-info, .soa-tiles, .dsr-sign, .sign-off, .psig, figure, fieldset, section, p, img, h2, h3, h4, .ph2, .inv-sealsig")];
          const flow = pg.querySelector("table.pg-flow"); // 3.99.549: a flowing list is split between its lines, never moved whole
          const cut = blocks.find(el => {
            // 3.99.818: .soa-flow (the Store Statement): a long table fills this page and goes on to the next, never moved whole
            if (el.matches(".soa-flow, .soa-flow > table, .soa-doc")) return false;
            if (el.closest(".soa-flow > table > tfoot")) return el.getBoundingClientRect().bottom > bottom;
            if (el.closest("thead,tfoot") || furniture.some(f => f.contains(el))) return false;
            if (flow && el !== flow && (el.contains(flow) || el === flow)) return false;
            if (flow && el === flow) return false;
            const r = el.getBoundingClientRect();
            return r.height > 0 && r.top > top + 2 && r.bottom > bottom && (r.top >= bottom || r.height <= bottom - top);
          });
          if (!cut) break;
          let start = cut;
          const part = cut.closest(".soa-flow");
          if (part) { // at least 3 lines under the title; the total never goes alone
            const rows = [...part.querySelectorAll(":scope > table > tbody > tr")], at = cut.closest("tfoot") ? Math.max(0, rows.length - 2) : rows.indexOf(cut.closest("tr"));
            start = at < 3 ? part : rows[at];
          }
          // A heading and the first row belong on the same sheet.
          else if (cut.matches("tr") && !cut.previousElementSibling) start = cut.closest("table") || cut;
          // 3.99.549: a flowing list: at least 2 lines stay together; the bottom (total, signatures) never goes alone to a page:
          // the last lines of the list go with it
          if (flow) {
            const rows = [...flow.tBodies[0]?.rows || []];
            if (cut.matches("tr") && flow.contains(cut) && rows.indexOf(cut) < 2) start = flow;
            else if (!flow.contains(cut) && (flow.compareDocumentPosition(cut) & Node.DOCUMENT_POSITION_FOLLOWING) && rows.length >= 7) start = rows[rows.length - 4];
          }
          // the total line of a list never goes alone: the last two lines go with it
          if (start.matches("tr.ptl-tot") && [...start.parentNode.children].indexOf(start) > 4) start = start.previousElementSibling.previousElementSibling;
          if (start.matches("table") && start.parentElement?.matches(".pbox") && start.previousElementSibling?.matches(".pbox-h")) start = start.parentElement;
          if (start.matches("table") && start.parentElement.matches(".soa-sec")) {
            if (start === cut || cut === start.tBodies[0]?.rows[0]) start = start.parentElement;
          }
          if (start.previousElementSibling?.matches("h2,h3,h4")) start = start.previousElementSibling;
          if (start.getBoundingClientRect().top <= top + 2) break;
          const before = document.createRange();
          before.selectNodeContents(pg);
          before.setEndBefore(start);
          if (!before.toString().trim() && !before.cloneContents().querySelector("img,svg,canvas")) break;
          const table = start.matches("tr") ? start.closest("table") : null;
          const head = table?.tHead?.cloneNode(true);
          const columns = table?.querySelector(":scope > colgroup")?.cloneNode(true);
          const sectionTitle = table?.closest(".soa-sec")?.querySelector(":scope > h4")?.cloneNode(true);
          const boxTitle = table?.closest(".pbox")?.querySelector(":scope > .pbox-h")?.cloneNode(true); // 3.99.549: BOXES on the next page too
          const next = pg.cloneNode(false);
          furniture.forEach(el => el.remove());
          const range = document.createRange();
          range.setStartBefore(start);
          range.setEnd(pg, pg.childNodes.length);
          next.appendChild(range.extractContents());
          if (head) {
            const continued = next.querySelector("table");
            if (continued && !continued.tHead) {
              continued.prepend(head);
              if (columns) continued.prepend(columns);
              if (sectionTitle) continued.before(sectionTitle);
              const cbox = continued.closest(".pbox");
              if (boxTitle && cbox && !cbox.querySelector(":scope > .pbox-h")) cbox.prepend(boxTitle);
            }
          }
          const cont = next.querySelector("template.pg-cont"); // 3.99.549: the short head of the next pages
          if (cont) { next.prepend(cont.content.cloneNode(true)); next.eoBody = next.children[cont.content.childElementCount]; }
          furniture.forEach(el => {
            pg.appendChild(el);
            if (el.matches(".pg-trx,.pg-num,.pg-name,.pg-edge,.pg-web,.pg-view")) next.appendChild(el.cloneNode(true));
          });
          pg.after(next);
          pg = next;
        }
      }
      const sheets = $$(".page:not(.rc)", desk); // .rc: the lower half of the sheet before it
      sheets.forEach((pg, i) => {
        if (sheets.length < 2 || pg.classList.contains("bare")) return;
        let label = pg.querySelector(":scope > .pg-num");
        if (!label) { label = document.createElement("div"); label.className = "pg-num"; pg.appendChild(label); }
        label.textContent = `PAGE ${i + 1} OF ${sheets.length}`;
      });
      return sheets.length;
    } finally {
      desk.style.zoom = zoom;
    }
  }

  // 3.99.510: the 2-column boxes of a paper: each box's place (left, right or the whole row) is counted with the wide
  // boxes (span2) too, so the middle line never breaks and a lone last box fills its row (CSS alone counted it wrong)
  function gridPlaces(root) {
    root.querySelectorAll(".page .pgrid2").forEach((g) => {
      const kids = [...g.children]; let col = 0;
      kids.forEach((c, i) => {
        c.classList.toggle("g-l", false); c.classList.toggle("g-r", false); c.classList.toggle("g-w", false);
        if (c.classList.contains("span2")) { if (col === 1) { kids[i - 1].classList.toggle("g-l", false); kids[i - 1].classList.toggle("g-w", true); } c.classList.toggle("g-w", true); col = 0; return; }
        if (col === 0 && i === kids.length - 1) { c.classList.toggle("g-w", true); return; }
        c.classList.toggle(col === 0 ? "g-l" : "g-r", true); col = 1 - col;
      });
    });
  }
  // 3.99.555: A FULLY LOCKED PAPER (opts.locked): no one can change it, not even the Director (an issued ID card, an
  // approved lot purchase, a cash voucher ...). A small round padlock logo (no word) sits on the paper's top line: on the header's
  // top border, on a marked place ([data-lock-slot]) or, with no header, in the top corner. An editable paper has none.
  // 3.99.664: CORRECTED: a main detail of the record was changed after it was made (not only a date, a reference or a note).
  // 3.99.788: the lock stands small on the line of the TRX ID, left of it, on every page (EMON HASAN); CORRECTED stands left of
  // the title (3.99.771), on a page without a letterhead in its top corner. A voucher and a QC card have both in their own title.
  const LOCK_SVG = `<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="10.5" width="14" height="10" rx="2.2"/><path d="M8.2 10.5V7.6a3.8 3.8 0 0 1 7.6 0v2.9"/></svg>`;
  const LOCK_SAYS = "Locked: no one can change this record", FIX_SAYS = "A main detail of this record was changed after it was made";
  const PAPER_MARK = {
    lock: `<span class="pg-lock" role="img" aria-label="Locked document" title="${LOCK_SAYS}">${LOCK_SVG}</span>`, // the logo only, no word
    fix: `<span class="pg-corr" title="${FIX_SAYS}">CORRECTED</span>` };
  // the line under the letterhead: the TRX ID
  const headLine = (h) => h.querySelector(":scope > .ph-trx") || h.appendChild(Object.assign(document.createElement("div"), { className: "ph-trx", innerHTML: `<span class="ph-tx"></span>` }));
  // the marks' place in the letterhead: the empty space left of the title. With too little room there (a long title beside
  // a number) they stand under the title
  function headMarks(h, put) {
    const title = h.querySelector(".ph-title"), left = h.querySelector(":scope > .ph-left");
    let mk = h.querySelector(".ph-mk");
    if (!mk) (title || h).appendChild(mk = Object.assign(document.createElement("div"), { className: "ph-mk" }));
    put(mk);
    if (!title || !left) return;
    const text = document.createRange(); text.selectNodeContents(left);
    mk.classList.remove("under");
    mk.classList.toggle("under", mk.getBoundingClientRect().left < text.getBoundingClientRect().right + 8);
  }
  function markPapers(desk, kind) {
    const cls = kind === "lock" ? ".pg-lock" : ".pg-corr";
    const put = (box) => box.insertAdjacentHTML(kind === "lock" ? "afterbegin" : "beforeend", PAPER_MARK[kind]);
    $$(".page:not(.rc)", desk).forEach((pg) => {
      if (pg.querySelector(cls) || (kind === "lock" && pg.querySelector(".idc-pair, .idc-saved"))) return; // 3.99.608: no lock logo on the ID card (54 x 86 mm)
      const heads = $$(".ph2", pg), own = pg.querySelectorAll(".cvr-sub, [data-lock-slot]");
      if (heads.length) return heads.forEach((h) => (kind === "lock" ? put(headLine(h)) : headMarks(h, put)));
      if (own.length) return own.forEach((s) => {
        if (!s.matches(".cvr-sub")) return put(s);
        if (!s.nextElementSibling?.matches(".cvr-mk")) s.insertAdjacentHTML("afterend", `<div class="cvr-mk"></div>`);
        put(s.nextElementSibling);
      });
      const foot = kind === "lock" && pg.querySelector(":scope > .pg-trx");
      if (foot) return put(foot);
      if (!pg.querySelector(":scope > .pg-mk-solo")) pg.insertAdjacentHTML("beforeend", `<div class="pg-mk-solo"></div>`);
      put(pg.querySelector(":scope > .pg-mk-solo"));
    });
  }
  // the same two marks on the screens, with their word
  const recMark = (kind, why = "") => `<span class="rec-mk ${kind}" title="${esc(why || (kind === "lock" ? LOCK_SAYS : FIX_SAYS))}">${ic(kind === "lock" ? "lock" : "edit")}${kind === "lock" ? "LOCKED" : "CORRECTED"}</span>`;
  // on a record's page they stand after its TRX ID. The page says when its record is locked; CORRECTED is asked by itself
  const recMarks = new Map();
  function drawRecMarks() {
    const l = document.querySelector(".band .trx-line[data-id]"), m = l && recMarks.get(l.dataset.id);
    l?.querySelectorAll(".rec-mk").forEach((x) => x.remove());
    if (m) l.insertAdjacentHTML("beforeend", (m.lock ? recMark("lock", m.lock) : "") + (m.fix ? recMark("fix") : ""));
  }
  const setRecMark = (id, kind, v) => { if (recMarks.size > 200) recMarks.clear(); recMarks.set(id, { ...recMarks.get(id), [kind]: v }); drawRecMarks(); };
  const recordLock = (id, why) => setRecMark(id, "lock", why || "");
  // 3.99.576: THE DIRECTOR'S SIGNING PLACE on every paper. With the signature picture printed: AUTHORIZED SIGNATURE over it
  // and the picture in one fixed size. 3.99.579: a plain line (signed by hand) has no words over it.
  const SIGN_BLOCK = ".sig-on, .rem-sign, .inv-dir, .dc-sign, .ol-auth";
  function signNotes(desk) {
    $$(".page:not(.bare) .eo-stamp.st-boss", desk).forEach((st) => {
      const blk = st.closest(SIGN_BLOCK) || st.parentElement;
      if (!blk || blk.dataset.sn || blk.querySelector(".sn-auth")) return;
      blk.dataset.sn = "1";
      const pic = blk.querySelector('img[alt="Signature"], img.esig, img.rem-sig');
      if (pic) {
        if (!pic.getAttribute("src")) return;
        pic.classList.add("sig-fix"); // 3.99.597: no AUTHORIZED SIGNATURE words over it
        return;
      }
    });
  }
  // 3.99.591: the signature line over a stamp on the papers. 3.99.593: NO LINE AT ALL over a stamp (the name, its EOID and
  // the signature only); the line is hidden but its space to sign by hand stays. A signing place with no stamp keeps its line.
  const LINE_OF = ".line, .rem-line, .dc-line, :scope > i";
  function nameLines(desk) {
    $$(".page:not(.bare) .eo-stamp:not(.vst)", desk).forEach((st) => {
      if (st.classList.contains("nl") || st.closest(".idc-sign")) return;
      const nm = st.querySelector(":scope > b"); if (!nm) return;
      const blk = st.closest(SIGN_BLOCK + ", .cv3-dir, .idcol-boss, .sign-off") || st.parentElement; if (!blk) return;
      const line = [...blk.querySelectorAll(LINE_OF)].filter((el) => !el.contains(st) && (el.compareDocumentPosition(st) & Node.DOCUMENT_POSITION_FOLLOWING)).pop();
      if (!line) return;
      const cs = getComputedStyle(line), side = parseFloat(cs.borderTopWidth) ? "Top" : parseFloat(cs.borderBottomWidth) ? "Bottom" : "";
      if (!side || cs.display === "none") return;
      line.classList.add("nl-off"); st.classList.add("nl");
    });
  }
  // 3.99.876: THE PAPER IS ALWAYS SHOWN FIRST (EMON HASAN): Print, Download and View all open the paper on the screen; its own
  // Print and Download buttons do the rest, and the one that was pressed is the blue one. The last button pressed says what is wanted; data-paper
  // ("print", "pdf" or "view") says it in the button itself, and data-press presses the paper's own button for it.
  let paperWant = null;
  document.addEventListener("click", (e) => {
    if (!e.isTrusted) return;
    const b = e.target.closest?.("button, a, [role=button]");
    if (!b || b.closest(".preview")) { if (!b) paperWant = null; return; }
    const icon = b.querySelector('svg[data-i="print"], svg[data-i="download"]')?.dataset.i;
    const how = b.dataset.paper || (icon && !/^\s*(open|view)\b/i.test(b.textContent) ? (icon === "print" ? "print" : "pdf") : "");
    paperWant = how ? { how, at: Date.now() } : null;
    if (b.dataset.press) { e.preventDefault(); document.getElementById(b.dataset.press)?.click(); }
  }, true);
  const wantedPaper = () => { const w = paperWant; paperWant = null; return w && w.how !== "view" && Date.now() - w.at < 60000 ? w.how : ""; };
  // the three buttons of a paper: View, Print, Download (id: the button whose onclick opens the paper)
  const paperBtns = (id, label = "Print", cls = "primary") => `<span class="paper-btns"><button type="button" class="btn ${cls}" id="${id}">${ic("print")} ${esc(label)}</button><button type="button" class="btn ico" data-paper="pdf" data-press="${id}" title="Download PDF" aria-label="Download PDF">${ic("download")}</button><button type="button" class="btn ico" data-paper="view" data-press="${id}" title="View" aria-label="View">${ic("eye")}</button></span>`;
  function workPop(text, title) { // the small "Preparing" window
    const pop = document.createElement("div"); pop.className = "dl-pop"; pop.setAttribute("role", "status");
    pop.innerHTML = `<div class="dl-card"><span class="dl-ring"><i></i></span><b>${text}</b><small>${esc(title)}</small><span class="dl-bar"><i></i></span></div>`;
    document.body.appendChild(pop); requestAnimationFrame(() => pop.classList.add("in"));
    return pop;
  }
  // 3.99.768: a word hidden in fine lines, like on a certificate: each line steps up by half a space where a letter stands.
  // Sizes in mm; drawn once for each word
  const namePics = new Map();
  function hiddenWord(word, max = 130, CAP = 5.8) {
    const key = `${word}|${CAP}`, MIN = max < 70 ? 2.8 : 3.4;
    if (namePics.has(key) && (namePics.get(key).W <= max || CAP <= MIN)) return namePics.get(key);
    const PX = 12, GAP = CAP < 5 ? 0.4 : 0.5, LINES = Math.ceil((CAP + 2.2) / GAP), SIDE = CAP < 5 ? 3 : 5; // a long name: smaller letters, the lines as strong
    const cv = document.createElement("canvas"), g = cv.getContext("2d", { willReadFrequently: true });
    const font = `700 ${(CAP / 0.72) * PX}px Arial, Helvetica, sans-serif`, letters = [...word];
    g.font = font;
    const wide = letters.map((c) => g.measureText(c).width + 0.8 * PX), W = Math.ceil(wide.reduce((a, b) => a + b, 0) / PX + SIDE * 2), H = GAP * LINES;
    if (W > max && CAP > MIN) return hiddenWord(word, max, +Math.max(MIN, Math.min(CAP - 0.4, (CAP * max) / W)).toFixed(1));
    cv.width = W * PX; cv.height = H * PX;
    g.font = font;
    let x = SIDE * PX;
    letters.forEach((c, i) => { g.fillText(c, x, ((H + CAP) / 2) * PX); x += wide[i]; });
    const dots = g.getImageData(0, 0, cv.width, cv.height).data;
    let all = "", inside = "";
    for (let n = 0; n < LINES; n++) {
      const y = +((n + 0.75) * GAP).toFixed(2), up = +(y - GAP / 2).toFixed(2), row = Math.floor(y * PX) * cv.width, end = ((n * 7) % 5) * 0.7; // uneven ends: no box is seen
      all += `M${end.toFixed(1)} ${y}`;
      for (let i = 0, from = -1; i < cv.width; i++) {
        const ink = dots[(row + i) * 4 + 3] > 127;
        if (ink && from < 0) from = i;
        if (!ink && from >= 0) {
          const a = from / PX, b = i / PX, r = Math.min(0.12, (b - a) / 2), top = `${(a + r).toFixed(2)} ${up}L${(b - r).toFixed(2)} ${up}`;
          all += `L${(a - r).toFixed(2)} ${y}L${top}L${(b + r).toFixed(2)} ${y}`;
          inside += `M${top}`;
          from = -1;
        }
      }
      all += `H${(W - end).toFixed(1)}`;
    }
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}mm" height="${H}mm" viewBox="0 0 ${W} ${H}"><g fill="none" stroke="#8ea6d8"><path stroke-width=".1" d="${all}"/><path stroke="#5f7dc4" stroke-width=".2" d="${inside}"/></g></svg>`;
    const pic = { src: `data:image/svg+xml,${encodeURIComponent(svg)}`, W, H };
    namePics.set(key, pic);
    return pic;
  }

  // 3.99.789: the agreements: the hidden name on the line of the date, and on the next pages at the same place with the
  // number at the left (EMON HASAN); done after the pages are made
  function nameOnTop(desk, word, no) {
    const [first, ...next] = $$(".page", desk), top = first?.querySelector(".inv-top"); if (!top || !word) return;
    const full = top.getBoundingClientRect().width, mm = 178, left = top.querySelector("span"), date = document.createRange();
    date.selectNode(top.lastChild);
    const wide = (x) => (x ? (x.getBoundingClientRect().width / full) * mm : 0), end = wide(date);
    const w = hiddenWord(word, Math.min(90, mm - wide(left) - end - 8)), pic = `<img src="${w.src}" alt="" style="width:${w.W}mm;height:${w.H}mm">`;
    if (!left) top.insertAdjacentHTML("afterbegin", "<span></span>");
    top.querySelector("span").insertAdjacentHTML("afterend", pic);
    top.classList.add("named");
    next.forEach((p) => p.insertAdjacentHTML("beforeend", `<div class="inv-top named next"><span>${esc(no || "")}</span>${pic}<i style="width:${end.toFixed(1)}mm"></i></div>`));
  }
  // 3.99.793: CERTIFIED TRUE COPY (EMON HASAN): the original paper as it always prints, with the red words at the top, the day it was
  // certified as the red date at the right (the paper's own date stays in its data, else in the certification) and, above
  // EMON HASAN, the words of the certification and an empty line: EMON HASAN signs it by hand after printing
  // cert = { date, name, stamp, app }
  function certify(desk, cert) {
    const mark = `<b class="cc-mark">CERTIFIED TRUE COPY</b>`; let own = "";
    $$(".inv-top", desk).forEach((top) => {
      const d = top.lastChild, was = d.textContent.trim(); d.remove();
      if (was && was !== cert.date && ![was, was.replace(/^(\w{3})\w* (\d+) /, "$1-$2-")].some((x) => desk.textContent.replace(/\u2011/g, "-").toUpperCase().includes(x.toUpperCase()))) own = was;
      top.classList.add("cc-top"); top.insertAdjacentHTML("beforeend", `${mark}${esc(cert.date)}`);
    });
    const pg = $$(".page:not(.rc)", desk).pop(), halves = $$(".cv2-half", pg);
    // the words, an empty line to sign by hand, and the ONE name: the EMON HASAN the paper has already, or a new one at the right
    const words = `<p>I hereby certify that this is a true copy of the original record kept by ${esc(cert.app)}.${/no signature (is )?required/i.test(pg.textContent) ? " The signature is for this true copy." : ""}${own ? ` Date of the original: ${esc(own)}.` : ""}</p><div class="cc-line"></div>`;
    (halves.length ? halves : [pg]).forEach((part) => {
      const has = $$(".eo-stamp:not(.vst)", part).filter((x) => x.querySelector("b")?.textContent.trim() === cert.name).pop(), sign = part.querySelector(".cvr-sign");
      if (has) {
        const box = has.parentElement.matches("b") ? has.parentElement.parentElement : has.parentElement;
        box.classList.add("cc-own"); (has.parentElement === box ? has : has.parentElement).insertAdjacentHTML("beforebegin", `<div class="cc">${words}</div>`);
        return;
      }
      const row = part.querySelector(".sys-end.two, .sr-end") || sign, html = `<div class="cc">${words}${cert.stamp}</div>`;
      if (row) { row.insertAdjacentHTML("beforeend", html); return; }
      // a paper without a signing row: at the right, as high as the free place there goes
      const page = pg.getBoundingClientRect(), css = getComputedStyle(pg), right = page.right - parseFloat(css.paddingRight), left = right - page.width * 36 / 210, range = document.createRange();
      let free = page.top;
      $$("*", pg).forEach((el) => {
        if (el.closest(".pg-edge, .pg-trx, .pg-name, .pg-view, .pg-num") || getComputedStyle(el).position === "absolute") return;
        const text = [...el.childNodes].filter((n) => n.nodeType === 3 && n.textContent.trim());
        const boxes = el.matches("img, svg, canvas, table, .pbox") ? [el.getBoundingClientRect()] : text.map((n) => { range.selectNodeContents(n); return range.getBoundingClientRect(); });
        boxes.forEach((r) => { if (r.right > left) free = Math.max(free, r.bottom); });
      });
      pg.insertAdjacentHTML("beforeend", html.replace('"cc"', '"cc at-right"'));
      const cc = pg.lastElementChild; cc.style.marginTop = "0px";
      cc.style.marginTop = `${Math.round(free + page.width * 4 / 210 - cc.getBoundingClientRect().top)}px`;
    });
    // a paper that is not divided into pages by itself (the coverage certificate, two copies on a sheet) is made smaller when it needs it
    const mm = pg.getBoundingClientRect().width / (pg.matches(".letter") ? 215.9 : 210), css = getComputedStyle(pg), most = (pg.matches(".letter") ? 279.4 : 297) * mm;
    if (!pg.matches(".bare") || pg.scrollHeight <= most + 2) return;
    const box = document.createElement("div"); box.className = "pg-fit";
    [...pg.childNodes].filter((n) => !(n.nodeType === 1 && getComputedStyle(n).position === "absolute")).forEach((n) => box.appendChild(n)); pg.prepend(box);
    const room = most - parseFloat(css.paddingTop) - parseFloat(css.paddingBottom);
    let f = Math.min(1, room / box.scrollHeight);
    for (let t = 0; t < 6; t++) {
      box.style.cssText = `width:${100 / f}%;transform:scale(${f});transform-origin:top left`;
      const h = box.scrollHeight; box.style.marginBottom = `${-(1 - f) * h}px`;
      if (h * f <= room + 1) break;
      f = Math.min(f - 0.01, room / h);
    }
    box.style.setProperty("--fit", String(f));
  }
  function openPreview(title, pages, opts = {}) {
    title = eoShort(title); // the name of the file too
    if (opts.topLeft) opts = { ...opts, topLeft: eoShort(opts.topLeft) };
    if (S.certNext) { opts = { ...opts, cert: S.certNext }; S.certNext = ""; }
    if (!("auto" in opts) || !opts.auto) opts = { ...opts, auto: wantedPaper() };
    const trx = Object.hasOwn(opts, "trx") ? opts.trx : trxNow(); // 3.99.220: the TRX ID on every page of a transaction's paper
    pages = pages.map((p) => String(p).replace(/>(\s|&nbsp;)*[—–-](\s|&nbsp;)*</g, "><")); // 3.99.228: nothing written: nothing printed
    // the barcodes are drawn first: a print made while the barcode maker was still loading opens when it is there
    if (!window.bwipjs) { need("bwip").then(() => openPreview(title, pages, opts), (e) => toast(e.message, true)); return; }
    if (opts.customerId && !docCust.has(opts.customerId)) { loadDocCust(opts.customerId).then(() => openPreview(title, pages, opts)); return; }
    const dc = opts.customerId ? docCust.get(opts.customerId) : null;
    pages = hideNames(pages.map(fillCodes), dc);
    const { landscape = false, size = "", bare = false } = opts; // bare: only the page itself (no date, no website footer, no page number)
    closePreview();
    const cls = size ? " " + size : landscape ? " landscape" : "";
    const view = viewMark(); // 3.99.522
    const edges = secEdge(opts.secId || docId(title), dc?.public_ident || ""); // 3.99.522: the microtext lines
    // 3.99.200: no "Date Printed / Printed by" line on the papers (the paper shows who PREPARED it, with the EOID)
    const dated = () => "";
    S.docTitle = document.title;
    if (opts.cert) title = `Certified True Copy ${title}`;
    document.title = title; // "Save as PDF" uses this as the file name
    const pv = document.createElement("div");
    pv.className = "preview";
    const wantPdf = /^(pdf|download)$/.test(opts.auto || "");
    Promise.all([need("h2c"), need("jspdf")]).catch(() => {}); // ready before Download is pressed
    pv.innerHTML = `
      <div class="pv-title">Preview — ${esc(title).replace(/-/g, "\u2011")}${opts.locked ? recMark("lock") : ""}</div>
      <div class="pv-tools">
        <button type="button" class="btn${wantPdf ? "" : " primary"}" id="pvPrint">${ic("print")} Print</button>
        <button type="button" class="btn${wantPdf ? " primary" : ""}" id="pvPdf">${ic("download")} Download PDF</button>
        <label for="pvZoom">Zoom</label>
        <select id="pvZoom" style="width:auto"><option value="fit">Fit</option><option>50</option><option>75</option><option selected>100</option><option>125</option><option>150</option></select>
        <button type="button" class="btn" id="pvClose">Close</button>
      </div>
      <div class="pv-desk" id="pvDesk">${pages.map((p, i) => (bare ? `<div class="page${cls} bare">${p}${view}</div>` : `<div class="page${cls}">${dated(p)}${p}${pages.length > 1 ? `<div class="pg-num">PAGE ${i + 1} OF ${pages.length}</div>` : ""}${edges}${view}</div>`)).join("")}</div>
      <div class="statusbar"><span id="pvCur">Current Page No: 1</span><span id="pvTotal">Total pages: ${pages.length}</span><span id="pvZf">Zoom Factor: 100%</span></div>`;
    // 3.99.774: lower: the lower half of the A4 sheet under an A5 paper (the uploaded receipt of a payment)
    if (opts.lower) { const top = $(".page", pv); top.classList.add("has-rc"); top.insertAdjacentHTML("afterend", `<div class="page a5l bare rc">${fillCodes(opts.lower)}${view}</div>`); }
    gridPlaces(pv);
    // 3.99.591: a bare paper (the QC stickers) has nothing written at its bottom: no TRX ID and no page number (the rest of the sheet is used)
    $$(".page:not(.bare)", pv).forEach((page) => page.insertAdjacentHTML("beforeend", `<div class="pg-trx"><span class="tx"></span></div>`));
    // 3.99.758: the TRX ID stands on the lower line of the letterhead; a page without a letterhead has it at its bottom.
    // A TRX ID that is already on the line of the date (a request, SQL 315) is not written again at the bottom
    let trxText = trx && !UUID_RE.test(trx) ? trx.toUpperCase() : "";
    // opts.pageTrx: the record of each page, when one print holds the papers of several records (two withdrawal slips)
    const pageTrx = (page) => trxKept.get(String(opts.pageTrx?.[$$(".page", pv).indexOf(page)] || "").toLowerCase()) || trxText;
    const drawTrx = () => $$(".page:not(.bare)", pv).forEach((page) => { const own = pageTrx(page);
      const heads = own && !(trx && !UUID_RE.test(trx)) ? $$(".ph2", page) : [];
      // opts.headNo: [name, number]: the paper's own number on the same line
      const line = [opts.headNo?.[1] ? `${esc(opts.headNo[0])} <b>${esc(opts.headNo[1])}</b>` : "", heads.length ? `TRX ID <b>${esc(own)}</b>` : ""].filter(Boolean).join(" · ");
      if (line) $$(".ph2", page).forEach((h) => { headLine(h).lastElementChild.innerHTML = line; });
      const tx = page.querySelector(":scope > .pg-trx > .tx");
      const up = own && $$(".inv-top > span, .pcell .pv", page).some((x) => x.textContent.includes(own));
      if (tx) tx.innerHTML = [own && !heads.length && !up ? `TRX ID <b>${esc(own)}</b>` : ""].join("");
    });
    drawTrx();
    // 3.99.768: the paper's own name hidden in fine lines (hiddenWord): little ink, fast to print. Not on the ID card and the stickers
    let paperName = "";
    const paperDate = opts.undated ? "" : mdy(opts.date || isoToday()); // a paper without its own date: the day it is made
    $$(".page", pv).forEach((page) => {
      if (page.querySelector(".idc-face, .idc-saved, .qc-card, .vd, .slog") && !page.querySelector(".idcol")) return;
      const t = !page.matches(".rc") && page.querySelector(".ph-title, .cvr-title, .ps-title, h1, h2");
      paperName = (t && t.firstChild?.textContent || paperName || title || "").split(/ [(—·]| \S*\d/)[0].trim().toUpperCase() || paperName;
      paperName = paperName.replace(/\s*\bSIGNED COPY\b.*/, ""); // 3.99.816: a printed upload shows only its number
      const pic = (w, cls = "", max = 130) => { const p = hiddenWord(w, max); return `<img class="${cls}" src="${p.src}" alt="" style="width:${p.W}mm;height:${p.H}mm">`; };
      if (page.matches(".rc")) { if (paperName) page.insertAdjacentHTML("beforeend", `<div class="rc-word" aria-hidden="true">${pic(paperName)}</div>`); return; } // over the uploaded receipt, turned with it
      // 3.99.778: every paper like the Invoice: the waves inside its letterhead, its date in red above it, and its own name
      // once, under its barcode (the barcode takes it along below) or at its foot
      const heads = $$(".cvr-head", page); // two copies on one sheet: each has its own
      if (!heads.length) heads.push(...[page.querySelector(".ph2, .ja-head, .cv3-head")].filter(Boolean));
      heads.forEach((h) => {
        (h.querySelector(".ja-left") || h).insertAdjacentHTML("afterbegin", headWave());
        // 3.99.786: the framed number at the right of a letterhead stands plain at the top left, on the line of the date (as UID and BOXES);
        // what else the frame said is on the paper itself. The barcode and an empty place to write stay
        let topLeft = opts.topLeft || "";
        const nums = paperDate && !topLeft && !h.querySelector(".sb-heads") && h.querySelector(".ph-right .soa-no, .ph-right .sb-no, .ph-right > .mono:not(.ph-bar + .mono)");
        const no = nums && (nums.matches(".mono") ? nums : nums.querySelector("b.mono") || nums.querySelector("b"));
        if (no) {
          const name = no.previousElementSibling?.matches("small") ? no.previousElementSibling.textContent.trim() : "", value = no.textContent.trim();
          topLeft = ((/^\d/.test(value) || name === "TRX ID") && name ? `${name} ${value}` : value).toUpperCase();
          const side = nums.closest(".ph-right"); nums.remove(); if (!side.textContent.trim() && !side.querySelector("img")) side.remove();
        }
        const line = paperDate ? `<div class="inv-top">${topLeft ? `<span>${esc(topLeft)}</span>` : ""}${esc(opts.topText || paperDate)}</div>` : "";
        (h.closest(".cvr") || h).insertAdjacentHTML("beforebegin", line);
        // the next pages of a long paper: the same letterhead, with its waves, its number and its date
        $$("template.pg-cont", page).forEach((t) => { const n = t.content.querySelector(".ph2"); n?.insertAdjacentHTML("afterbegin", headWave()); t.innerHTML = line + t.innerHTML; });
      });
      if (!paperName || opts.nameTop) return;
      const row = page.querySelector(".sys-code"), feet = $$(".cvr-foot > :is(.cvr-bar, .cvr-wd)", page);
      if (row) row.insertAdjacentHTML("beforeend", pic(paperName, "sys-word", page.matches(".a5l") ? 84 : 56));
      else if (feet.length) feet.forEach((f) => f.insertAdjacentHTML("beforebegin", pic(paperName, "cvr-word", 62)));
      else page.insertAdjacentHTML("beforeend", `<div class="pg-name one" aria-hidden="true">${pic(paperName, "own")}</div>`);
    });
    const trxSpots = $$("[data-trx]", pv); // other records named on the paper (the activities of a day)
    // 3.99.426: a record's paper: its VERSION (2, 3 ... after a change) next to the TRX ID, and every Print / Download
    // written in the print log (SQL 179). 3.99.664: a MAJOR change (not only a date, reference or note) after the record
    // was made: a small CORRECTED mark at the top of the paper, before it can be printed (SQL 238)
    const isUuid = (x) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(x || ""));
    const recId = isUuid(opts.recId) ? opts.recId : isUuid(opts.trx) ? opts.trx : ""; // 3.99.431: recId: the record of a paper whose TRX ID is its own
    const verP = recId ? Promise.resolve(sb.rpc("doc_version", { p_id: recId })).then(({ data, error }) => (error ? null : data), () => null) : Promise.resolve(null);
    const ready = Promise.all([
      verP.then((d) => { if (d?.corrected_at && pv.isConnected) markPapers($("#pvDesk", pv), "fix"); }),
      documentCards($("#pvDesk", pv), opts.issuedOn),
      documentCodes($("#pvDesk", pv)),
      (bare && !trxSpots.length) || (trxText && !trxSpots.length) ? null : (async () => {
        const ids = [...(UUID_RE.test(trx || "") ? [trx] : []), ...(opts.pageTrx || []), ...trxSpots.map((s) => s.dataset.trx)];
        const [m, made] = await Promise.all([ids.length ? docTrx(ids) : {}, trx || bare ? "" : docTrx()]);
        trxText = made || m[String(trx || "").toLowerCase()] || trxText;
        putTrx(trxSpots, m);
        drawTrx();
      })().catch(() => toast("The TRX ID cannot be made. Check the internet. If it stays, server update 317 is missing.", true)),
      // 3.99.782: the number of a VALID Digital Signature (SQL 203) stands only in the record of the Invoice and the Receipt and
      // on the store reports; no small line at the bottom of the other papers (asked by EMON HASAN)
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(opts.recId || trx || "")) && !bare
        ? Promise.resolve(sb.rpc("esign_check", { p_id: String(opts.recId || trx) })).then(({ data }) => {
            if (!(data?.signed && data.state === "VALID")) return;
            $$(".page", pv).forEach((page) => {
              // 3.99.754: on the sales reports of a store only a tiny line under the Director's name (EMON HASAN)
              if (page.matches(".dsr-page")) { page.querySelector(".dsr-close .dc-sign")?.insertAdjacentHTML("beforeend", `<span class="dc-es">SIGNATURE ID ${esc(String(data.serial || ""))}</span>`); return; }
              // 3.99.776: on the Invoice and the Receipt a line of the record, above Verify
              const ver = page.querySelector(".sys-rec > .sr-ver");
              if (ver) ver.insertAdjacentHTML("beforebegin", `<span>Signature ID</span><span>${esc(String(data.serial || ""))}</span>`);
            });
          }, () => {})
        : null
    ]);
    const printButtons = [$("#pvPrint",pv), $("#pvPdf",pv)];
    printButtons.forEach(b => { b.disabled = true; });
    Promise.all([ready, document.fonts?.ready, ...$$("img", pv).map(im => im.decode().catch(() => {}))]).then(() => {
      if (!pv.isConnected) return;
      if (opts.cert) certify($("#pvDesk", pv), opts.cert);
      fitStamps($("#pvDesk", pv));
      const count = paginatePaper($("#pvDesk", pv));
      if (opts.cert) $$(".page:not(.rc)", pv).forEach((p) => { // the next pages of a long paper have the mark too
        const m = !p.querySelector(".cc-mark") && $(".cc-mark", pv)?.cloneNode(true); if (m) { m.classList.add("alone"); p.appendChild(m); } });
      if (opts.nameTop) nameOnTop($("#pvDesk", pv), paperName, opts.secId);
      drawTrx(); // the pages just made have no letterhead
      $("#pvTotal", pv).textContent = "Total pages: " + count;
      signNotes($("#pvDesk", pv));
      nameLines($("#pvDesk", pv)); // 3.99.591
    }).catch(() => toast("Document details could not be loaded.",true)).finally(() => {
      // 3.99.778: the paper's own TRX ID runs in its edge lines: a page copied into another paper carries the wrong one
      if (trxText) $$(".page > .pg-edge[data-words]", pv).forEach((el) => { const w = edgeWords(el), own = pageTrx(el.parentElement); if (w && !w.includes(own)) { w.splice(1, 0, own); el.dataset.words = JSON.stringify(w); } });
      if (pv.isConnected) fitEdges($("#pvDesk", pv)); // 3.99.564: each edge line drawn for its page's length
      if (opts.locked && pv.isConnected) markPapers($("#pvDesk", pv), "lock"); // 3.99.555: after the pages are made (every page)
      printButtons.forEach(b => { b.disabled = false; });
    });
    document.body.appendChild(pv);
    const logPrint = (how) => { if (recId) Promise.resolve(sb.rpc("doc_printed", { p_id: recId, p_title: title, p_how: how })).then(() => {}, () => {}); };
    // 3.99.782: the paper's barcode (PDF417) with its number and the hidden name goes from the head into the middle of the
    // signing row (QR code or signature · barcode · EMON HASAN), or right under the last line of a paper without that row.
    // What else the head box held (e.g. the boxes of an order) stays in the head.
    $$(".page:not(.bare)", $("#pvDesk", pv)).forEach((pg) => {
      const r = pg.querySelector(".ph2 .ph-right"), img = r?.querySelector("img.ph-bar"); if (!img) return;
      const cap = img.nextElementSibling && img.nextElementSibling.classList.contains("mono") ? img.nextElementSibling : null;
      const box = document.createElement("div"); box.className = "pg-code";
      if (cap) { const t = document.createElement("span"); t.textContent = cap.textContent; box.appendChild(t); cap.parentNode.removeChild(cap); }
      const spot = pg.querySelector(".code-here"); // Employee Details: the barcode in the EMPLOYEE box, the hidden name alone under the last box
      const row = $$(".psig, .ol-sign", pg).pop();
      const own = !spot && !pg.querySelector(".sys-code") && pg.querySelector(":scope > .pg-name.one");
      const alone = own && row && hiddenWord(paperName, 62).W > 62; // a long name: in one line under the signing row
      if (own && !alone) {
        own.remove();
        const w = hiddenWord(paperName, row ? 62 : 120);
        box.insertAdjacentHTML("afterbegin", `<img class="own" src="${w.src}" alt="" style="width:${w.W}mm;height:${w.H}mm">`);
      }
      box.appendChild(img);
      if (row && own) {
        row.classList.add("has-code");
        if (row.children.length < 2) row.prepend(document.createElement("div"));
        row.insertBefore(box, row.lastElementChild);
      } else (spot || pg.querySelector(".sys-code") || pg).appendChild(box); // 3.99.768: on the Invoice and the Receipt beside the record
      if (!r.textContent.trim() && !r.querySelector("img, canvas, svg")) r.parentNode.removeChild(r);
    });
    // 3.0: no watermark (company seal) on printed pages
    document.body.classList.toggle("print-a5l", size === "a5l");
    // 3.99.423: a Letter paper (the Collection Voucher) prints on Letter (8.5 × 11 in)
    document.getElementById("pvLetter")?.remove();
    if (size === "letter") { const st = document.createElement("style"); st.id = "pvLetter"; st.textContent = "@media print { @page { size: 8.5in 11in; margin: 0; } }"; document.head.appendChild(st); }
    const desk = $("#pvDesk", pv);
    // 3.99.677: Print on the shown paper opens the print window at once (Windows app 1.9: the Windows print window; Android app 3.0: the
    // Android print window); no PDF viewer or browser in between
    const printNow = async () => {
      logPrint("print"); refitOnePage(desk);
      if (!window.EOApp?.print) { window.print(); return; }
      const r = await window.EOApp.print().catch((e) => ({ error: String(e) }));
      if (r?.error) window.print();
    };
    $("#pvPrint", pv).onclick = printNow;
    $("#pvPdf", pv).onclick = (e) => { logPrint("download"); refitOnePage(desk); savePdf(pv, desk, title, e.currentTarget, opts.file); };
    $("#pvClose", pv).onclick = closePreview;
    // 3.29: every document keeps its A4 layout; on a screen narrower than the page (a phone), Fit shows the whole A4
    // page as it prints. The print itself is always 100%.
    const zoomTo = (v) => {
      let k = v / 100;
      if (v === "fit") { desk.style.zoom = ""; k = Math.min(1, (pv.clientWidth - 32) / ($(".page", desk)?.offsetWidth || 794)); }
      desk.style.zoom = k; $("#pvZf", pv).textContent = `Zoom Factor: ${Math.round(k * 100)}%`;
    };
    const zs = $("#pvZoom", pv);
    if (($(".page", desk)?.offsetWidth || 0) > pv.clientWidth - 32) zs.value = "fit";
    zs.onchange = () => zoomTo(zs.value);
    zoomTo(zs.value);
    pvFit = () => { if (zs.value === "fit") zoomTo("fit"); };
    window.addEventListener("resize", pvFit);
    desk.onscroll = () => {
      const pg = $$(".page:not(.rc)", desk); let cur = 1;
      pg.forEach((p, i) => { if (p.offsetTop - desk.scrollTop < desk.clientHeight / 2) cur = i + 1; });
      $("#pvCur", pv).textContent = `Current Page No: ${cur}`;
    };
    document.addEventListener("keydown", escClose);
  }
  function escClose(e) { if (e.key === "Escape" && !$(".modal")) closePreview(); }
  let pvFit = null; // the open preview fits its page to the screen again when the phone is turned
  function closePreview() {
    const open = $$(".preview");
    if (!open.length) return;
    open.forEach((p) => p.remove());
    document.removeEventListener("keydown", escClose);
    if (pvFit) { window.removeEventListener("resize", pvFit); pvFit = null; }
    document.body.classList.remove("print-a5l");
    document.getElementById("pvLetter")?.remove();
    document.title = S.docTitle || APP;
  }

  // A list on paper with the letterhead of every paper: whose list, the lines (as many as fit on each page), the summary.
  // details: [label, value] pairs under the name of the list.
  function listingPages({ title, range, cols, rows, summary, details, sign = "" }) {
    const E = window.EO;
    const th = (c, num) => `<th class="${num ? "num" : ""}">${esc(c)}</th>`, td = (v, i) => `<td class="${i ? "num" : ""}">${esc(v)}</td>`;
    const name = title.toUpperCase();
    if (rows.length) cols = cols.filter((c) => c.html || rows.some((r) => String(c.get(r) ?? "").trim())); // no empty column
    return E.pagedDoc({
      head: E.printHead(name), contHead: E.printHead(name),
      top: details ? E.box(range, `<div class="pgrid2">${details.map(([k, v]) => E.cell(k, v)).join("")}</div>`) : "",
      boxTitle: details ? title : range, thead: `<tr>${cols.map((c) => th(c.label, c.num)).join("")}</tr>`, rows,
      rowHtml: (r) => `<tr>${cols.map((c) => `<td class="${[c.num && "num", c.nw && "nw"].filter(Boolean).join(" ")}">${c.html ? c.html(r) : esc(c.get(r))}</td>`).join("")}</tr>`,
      totalRow: rows.length ? "" : `<tr><td colspan="${cols.length}">No records.</td></tr>`,
      bottom: summary ? E.box(summary.title, `<table class="ptl">${summary.cols ? `<thead><tr>${summary.cols.map((c, i) => th(c, i)).join("")}</tr></thead>` : ""}
        <tbody>${summary.rows.map((r) => `<tr>${r.map(td).join("")}</tr>`).join("")}<tr class="ptl-tot">${summary.total.map(td).join("")}</tr></tbody></table>`) + sign : sign });
  }

  // ---------- 3.99.792: THE PRINT BUTTON OF A LOG (EMON HASAN) ----------
  // Like the log of a server, black on plain A4: "2026-12-25 06:15:11,258 INFO [person] table.action: words; name = value".
  // The words and values are the saved ones. One log on one line, the letters as large as the lines allow; many long lines:
  // the sheet is turned; a line still too long goes on below itself. Nothing is cut off.
  const logBtn = (id) => (S.mainDirector ? `<button type="button" class="btn small log-print" id="${id}">Print ${ic("print")}</button>` : "");
  // the saved time in Manila; a date saved without a time stays a date
  const logTime = (t) => { if (/^\d{4}-\d{2}-\d{2}$/.test(t)) return t; const d = new Date(t); return isNaN(d) ? String(t || "") : new Date(+d + 288e5).toISOString().slice(0, 23).replace("T", " ").replace(".", ","); };
  const LOG_FONT = 'Consolas, Menlo, "Roboto Mono", "DejaVu Sans Mono", "Liberation Mono", "Courier New", monospace';
  // lineOf(row): { at, warn, by, area, say, vals: { name: value } }
  function printLog(title, sub, rows, lineOf) {
    if (!S.mainDirector) return;
    if (!rows.length) return toast("There is no log to print.", true);
    const one = (t) => eoShort(t).replace(/\s+/g, " ").trim(), has = (v) => v != null && one(v) !== "";
    const logs = rows.map(lineOf).sort((a, b) => new Date(a.at) - new Date(b.at)).map((l) => one(`${logTime(l.at)} ${l.warn ? "WARN" : "INFO"} ${has(l.by) ? `[${one(l.by)}] ` : ""}${l.area}: ${[l.say, ...Object.entries(l.vals || {}).map(([k, v]) => (has(v) ? `${k} = ${one(v)}` : ""))].filter(has).join("; ")}`));
    const pen = document.createElement("canvas").getContext("2d"); pen.font = `100px ${LOG_FONT}`;
    const mmOf = (t, pt) => (pen.measureText(t).width / 100) * pt * 0.3528;
    const fit = (land) => (pt) => { const wide = land ? 279 : 194, room = Math.floor(wide / mmOf("0", pt)); return { land, pt, wide, room, long: logs.filter((t) => t.length > room).length }; };
    const up = [7.5, 7, 6.5, 6].map(fit(false)), turned = [7.5, 7, 6.5, 6].map(fit(true)), few = (x) => x.long <= logs.length * 0.1;
    const p = up.find((x) => !x.long) || (few(up[3]) ? up[3] : turned.find((x) => !x.long) || turned.find(few) || turned[3]);
    const high = +(p.pt * 0.3528 * 1.22).toFixed(2), most = Math.floor((p.land ? 189 : 272) / high);
    const cut = (t) => { const out = []; let pad = "";
      while (pad.length + t.length > p.room) { const n = p.room - pad.length, at = t.lastIndexOf(" ", n), k = at > n * 0.6 ? at : n; out.push(pad + t.slice(0, k)); t = t.slice(k).trimStart(); pad = "    "; }
      return [...out, pad + t]; };
    const pages = [[]];
    logs.map(cut).forEach((ls) => { if (pages[pages.length - 1].length + ls.length > most && pages[pages.length - 1].length) pages.push([]); pages[pages.length - 1].push(...ls); });
    const html = (t) => { const w = mmOf(t, p.pt); return w > p.wide + 0.5 ? `<div><i style="transform:scaleX(${(p.wide / w).toFixed(3)})">${esc(t)}</i></div>` : `<div>${esc(t)}</div>`; }; // letters wider than the others (another alphabet)
    openPreview(`${title} ${isoToday()}`, pages.map((x, i) => `<div class="slog" style="font-size:${p.pt}pt;line-height:${high}mm"><div class="slog-t"><span>${esc([C.company.name, title, sub, many(rows.length, "log")].filter(Boolean).join(" · "))}</span><span>${i + 1}/${pages.length}</span></div>${x.map(html).join("")}</div>`),
      { bare: true, trx: "", auto: "print", ...(p.land ? { size: "a4l" } : {}) });
  }
  // the log of a customer, an employee or a company: the same lines as its Download Log
  const printEntries = (kind) => (title, entries) => printLog("System Log", title, (entries || []).filter((e) => e && e.at), (e) => ({ at: e.at, by: e.by, area: kind, say: [e.what, e.eoid].filter(Boolean).join(" "), vals: { note: e.note } }));

  // ---------- Download forms ----------
  // 3.53: every form - the portal's own and the uploaded ones - shows as the same card. The Director hides or shows
  // each one; a hidden form is seen only by the Director (061_form_visible.sql).
  async function viewForms() {
    const admin = isAdmin();
    const BUILT = [
      { key: "sigform", title: "SIGNATURE FORM", note: "Employee signs 3 times · for documents and EOID card · A4", // 3.99.671
        act: paperBtns("fmSgPrint"), run: () => window.EO.printSignatureForm2() },
      { key: "retform", title: "RETURN RECORD FORM", note: "Returned boxes and items · fill by hand · A4",
        act: paperBtns("fmRtPrint"), run: () => window.EO.printReturnForm2() },
      { key: "jobapp", title: "EMPLOYEE REGISTRATION APPLICATION", note: "New employee · fill by hand · A4",
        act: paperBtns("fmJaPrint"), run: () => window.EO.printBlankJobApp() },
      { key: "qc", title: "QC TEST FORM", note: "QC check by hand · A4",
        act: paperBtns("fmQcPrint"), run: () => window.EO.printBlankQc() }
    ];
    shell("forms", "Forms", `
      ${admin ? `<form class="options" id="fmForm"><fieldset class="opt" style="flex:1 1 100%"><legend>Upload New Form</legend>
        <div class="formgrid"><div class="fields wide">
          <label for="fmTitle">Title</label><input type="text" id="fmTitle" required placeholder="e.g. Leave Application Form">
          <label for="fmCat">Category</label><input type="text" id="fmCat" list="fmCats" value="General">
        </div><div class="fields wide"><label for="fmFile">File</label><input type="file" id="fmFile" required></div></div>
        <datalist id="fmCats"><option>General</option><option>HR</option><option>Accounts</option><option>Sales</option><option>Purchasing</option></datalist>
        <div class="btnrow"><button class="btn primary" type="submit">Upload Form</button></div></fieldset></form>` : ""}
      <div id="fmList">${busy()}</div>`);
    const card = (key, title, note, act, off) => `<div class="doccard${off ? " fm-off" : ""}" data-fm="${esc(key)}"><div class="dc-ic">${ic("doc")}</div>
      <div class="dc-main">${off ? `<span class="dc-tag">Hidden · only you see it</span>` : ""}<b>${esc(title)}</b><small>${note}</small></div>
      <div class="dc-act">${act}${admin ? `<button type="button" class="btn" data-vis="${esc(key)}" data-show="${off ? "1" : ""}">${ic("eye")} ${off ? "Show" : "Hide"}</button>` : ""}</div></div>`;
    const box = (title, cards) => cards.length ? `<div class="window fm-box"><div class="wtitle">${esc(title)}</div><div class="wbody">${cards.join("")}</div></div>` : "";
    const fresh = loadGuard();
    const load = async () => {
      const ok = fresh();
      const [f, st] = await Promise.all([sb.from("forms").select("*").order("category").order("title"),
        sb.from("company_settings").select("hidden_forms").eq("id", 1).maybeSingle()]);
      if (!ok()) return;
      if (f.error) return fail(f.error, "Could not load forms");
      const hidden = new Set((!st.error && st.data?.hidden_forms) || []); // before 061_form_visible.sql nothing is hidden
      const rows = f.data || [];
      const built = BUILT.filter((x) => admin || !hidden.has(x.key));
      const seen = (r) => /\.(pdf|png|jpe?g|gif|webp|bmp)$/i.test(r.storage_path || ""); // a Word or Excel file can only be downloaded
      const cats = [...new Set(rows.map((r) => r.category || "General"))];
      $("#fmList").innerHTML = (box("Forms of EMON OVERRUNS", built.map((x) => card(x.key, x.title, x.note, x.act, hidden.has(x.key))))
        + cats.map((c) => box(`${c} Forms`, rows.filter((r) => (r.category || "General") === c).map((r) => card(r.id, r.title,
          `${esc(r.file_name)} · ${Number(r.downloads || 0).toLocaleString("en-US")} download${r.downloads === 1 ? "" : "s"} · Uploaded ${esc(mdy(r.created_at))}`,
          `${seen(r) ? `<button type="button" class="btn primary" data-vw="${r.id}">${ic("eye")} View</button>` : ""}<button type="button" class="btn${seen(r) ? "" : " primary"}" data-dl="${r.id}">${ic("download")} Download</button>${admin ? `<button type="button" class="btn danger" data-rm="${r.id}">${ic("trash")} Remove</button>` : ""}`,
          r.visible === false)))).join(""))
        || `<div class="grid-wrap"><div class="empty">No forms have been posted yet.</div></div>`;
      built.forEach((x) => { const fm = $(`[data-fm="${x.key}"]`); $(".paper-btns .btn", fm).onclick = x.run; });
      $$("[data-vw]").forEach((b) => (b.onclick = () => { const f = rows.find((r) => r.id === b.dataset.vw); window.EO.viewFile({ bucket: "forms", storage_path: f.storage_path, file_name: f.file_name }); }));
      $$("[data-dl]").forEach((b) => (b.onclick = async () => {
        const f = rows.find((r) => r.id === b.dataset.dl);
        const { data: s, error: e2 } = await sb.storage.from("forms").createSignedUrl(f.storage_path, 120, { download: f.file_name });
        if (e2) return fail(e2, "Could not prepare the download");
        sb.rpc("count_form_download", { p_id: f.id }).then(() => {}, () => {});
        const a = document.createElement("a"); a.href = s.signedUrl; a.rel = "noopener"; document.body.appendChild(a); a.click(); a.remove();
        setTimeout(load, 800);
      }));
      $$("[data-rm]").forEach((b) => (b.onclick = async () => {
        const f = rows.find((r) => r.id === b.dataset.rm);
        if (!(await confirmBox(`Remove the form <b>${esc(f.title)}</b>?`, { ok: "Remove", danger: true }))) return;
        await sb.storage.from("forms").remove([f.storage_path]);
        const { error: e2 } = await sb.from("forms").delete().eq("id", f.id);
        if (e2) return fail(e2, "Could not remove the form");
        toast(`Removed ${f.title}.`); load();
      }));
      $$("[data-vis]").forEach((b) => (b.onclick = async () => {
        const show = !!b.dataset.show;
        b.disabled = true;
        const { error: e2 } = await sb.rpc("set_form_visible", { p_key: b.dataset.vis, p_visible: show });
        b.disabled = false;
        if (e2) return fail(e2, /set_form_visible/.test(e2.message || "") ? "Server update 061 is missing" : "Could not change the form");
        toast(show ? "The form is shown to everyone again." : "The form is hidden. Only you see it now."); load();
      }));
      setRecords(`Forms: ${built.length + rows.length}`);
    };
    if ($("#fmForm")) $("#fmForm").onsubmit = async (e) => {
      e.preventDefault();
      const title = $("#fmTitle").value.trim(), category = $("#fmCat").value.trim() || "General";
      if (!title || !$("#fmFile").files[0]) return toast("Enter a title and choose a file.", true);
      setBusy(e.target, true, "Uploading"); // 3.35: before the picture is made smaller, so a second press cannot upload it twice
      try {
        const file = await slimFile($("#fmFile").files[0]);
        const path = `${Date.now()}_${file.name.replace(/[^\w.\-]+/g, "_")}`;
        const up = await sb.storage.from("forms").upload(path, file, { contentType: file.type || "application/octet-stream" });
        if (up.error) return fail(up.error, "Upload failed");
        const { error } = await sb.from("forms").insert({ title, category, storage_path: path, file_name: file.name });
        if (error) { sb.storage.from("forms").remove([path]).catch(() => {}); return fail(error, "Could not save the form"); }
        toast(`Uploaded ${title}.`); e.target.reset(); load();
      } finally { setBusy(e.target, false); }
    };
    load();
  }

  // ---------- router ----------
  const BUILTIN = { forms: viewForms };
  // 2.9: each page is remembered as it was left (scroll, what was typed or chosen, the open tab). Back slides the page
  // in from the left (iOS) and puts it back as it was; a new page slides in from the right.
  let navDir = "fwd", shownHash = null;
  const trail = [], pageMemo = new Map();
  const NO_RESTORE = new Set(["tbQ"]);
  function memoPage() {
    const main = $("#main");
    if (!shownHash || !main) return;
    const fields = {}, tabs = {};
    // 3.0: a form that saves a record (#new…, #edit…) is not filled in again on Back: it could be saved twice
    const isForm = /^#(new|edit)/.test(shownHash);
    $$("input[id], select[id], textarea[id]", isForm ? document.createElement("div") : main).forEach((el) => {
      if (["file", "password", "hidden", "button", "submit"].includes(el.type) || NO_RESTORE.has(el.id) || el.disabled) return;
      fields[el.id] = el.type === "checkbox" || el.type === "radio" ? el.checked : el.value;
    });
    $$(".tabs[id], .seg[id]", main).forEach((t) => { const i = $$("button", t).findIndex((b) => b.classList.contains("on")); if (i >= 0) tabs[t.id] = i; });
    pageMemo.set(shownHash, { y: window.scrollY, fields, tabs, all: main.dataset.all ? main.dataset.all.split(" ") : [], open: $$("details[id][open]:not(.ep-more)", main).map((d) => d.id) });
    if (pageMemo.size > 40) pageMemo.delete(pageMemo.keys().next().value);
  }
  function restorePage(h) {
    const m = pageMemo.get(h);
    if (!m) return;
    for (const [id, v] of Object.entries(m.fields)) {
      const el = document.getElementById(id);
      if (!el || !el.closest("#main")) continue;
      if (typeof v === "boolean") { if (el.checked !== v) { el.checked = v; el.dispatchEvent(new Event("change", { bubbles: true })); } }
      else if (el.value !== v && (el.tagName === "SELECT" ? [...el.options].some((o) => o.value === v) : true)) {
        el.value = v; el.dispatchEvent(new Event("input", { bubbles: true })); el.dispatchEvent(new Event("change", { bubbles: true }));
      }
    }
    for (const [id, i] of Object.entries(m.tabs)) { const b = $$(`#${CSS.escape(id)} button`)[i]; if (b && !b.classList.contains("on") && !b.hidden && !b.disabled) b.click(); }
    for (const id of m.open) { const d = document.getElementById(id); if (d) d.open = true; }
    // the list may still be loading: wait until the page is long enough (up to 10 seconds; the person's own scroll or
    // press ends it), open the lists that were on Show All, then go back to where it was
    let tries = 0, stop = false;
    if (!m.y && !m.all.length) return; // it was left at the top: nothing to go back to
    const all = new Set(m.all), n = navs, mine = ["wheel", "touchstart", "pointerdown", "keydown"];
    const halt = () => { stop = true; mine.forEach((k) => removeEventListener(k, halt)); };
    mine.forEach((k) => addEventListener(k, halt, { passive: true }));
    const go = () => {
      if (stop || location.hash !== h || navs !== n) return halt();
      if ($(".content.has-was")) return setTimeout(go, 50); // 3.99.751: the page itself is not in yet
      all.forEach((id) => { const b = $(`#${CSS.escape(id)} .g-all`); if (b) { all.delete(id); b.click(); } });
      const ready = document.documentElement.scrollHeight - innerHeight >= m.y - 4;
      if (ready || tries++ > 100) { window.scrollTo(0, m.y); halt(); } else setTimeout(go, 100);
    };
    requestAnimationFrame(go);
  }
  const modulesReady = new Promise((resolve) => {
    if (document.readyState === "complete") resolve();
    else document.addEventListener("DOMContentLoaded", resolve, { once: true });
  });
  // 3.99.466: DIGITAL SIGNATURE (SQL 193): a record page shows who signed it and whether it is still exactly as signed;
  // an employee without an active Digital Signature sees VIEW ONLY
  const ESIGN_T = { customer: "customers", invoice: "customer_invoices", payment: "payments_received", creditmemo: "credit_memos", custorder: "customer_orders",
    collection: "collection_vouchers", employee: "employees", payslip: "payslips", stockbill: "stock_bills", voucher: "pay_vouchers", project: "projects", po: "purchase_orders" };
  let esignMe = null;
  async function esignAfterPage(h) {
    const [key, id, part] = h.slice(1).split("/");
    if (S.profile && S.profile.role !== "admin" && isStaff()) {
      if (esignMe === null) esignMe = await Promise.resolve(sb.rpc("esign_ok")).then((r) => (r.error ? true : !!r.data), () => true);
      if (!esignMe && !S.dayOff && !$("#esView")) $("#main")?.insertAdjacentHTML("afterbegin", `<div class="es-view" id="esView">${ic("lock")}<b>VIEW ONLY</b><span>Activate your ID card at the office.</span></div>`);
    }
    const t = ESIGN_T[key]; if (!t || !id || (key === "payslip" && part) || !isStaff()) return;
    const { data, error } = await Promise.resolve(sb.rpc("esign_verify", { p_table: t, p_id: decodeURIComponent(id) })).then((r) => r, () => ({ error: true }));
    if (error || !data?.signed || (location.hash || "") !== h || $("#esSig")) return;
    const ok = data.state === "VALID";
    // 3.99.493: one small line, like the mark on the papers: SIGNATURE ID VERIFIED · number · who · date
    const word = ok ? "SIGNATURE ID VERIFIED" : data.state === "CHANGED" ? "SIGNATURE ID · CHANGED AFTER SIGNING" : "SIGNATURE ID · INVALID";
    const chip = `<div class="es-chip ${ok ? "ok" : "warn"}" id="esSig" title="${esc(`${String(data.by || "").toUpperCase()} · ${data.serial || ""} · ${mdy(data.at)} · ${many(data.count, "signature")}`)}">${ic(ok ? "check" : "x")}<b>${word}</b><span>${esc(data.serial || "")} · ${esc(String(data.by || "").toUpperCase())} · ${esc(mdy(data.at))}</span></div>`;
    const hero = $("#main .cust-hero, #main .os-hero, #main .ep-hero"); if (hero) hero.insertAdjacentHTML("afterend", chip); else $("#main")?.insertAdjacentHTML("afterbegin", chip);
  }
  async function route() {
    await modulesReady;
    const navigation = ++navs;
    const h = location.hash || "#dashboard";
    const back = trail.length > 1 && trail[trail.length - 2] === h;
    if (h !== shownHash) { memoPage(); if (shownHash) countBack(wentBack ?? back); }
    if (back) trail.pop(); else if (trail[trail.length - 1] !== h) { trail.push(h); if (trail.length > 60) trail.shift(); }
    navDir = back ? "back" : "fwd";
    pageOpens(h.slice(1));
    await routePage();
    if (!cssStarted || restLeft().length) requestAnimationFrame(() => setTimeout(() => { loadFullCss(); loadRest(); }, 0)); // 3.99.699: right after the first screen is drawn
    if (navigation !== navs || (location.hash || "#dashboard") !== h) return;
    esignAfterPage(h);
    const again = shownHash === h;
    shownHash = h;
    if (back && !again) restorePage(h);
  }
  // 3.99.494: THE VAULT: Settings and the sensitive tools open only with the Director's 6-digit PIN (checked on the server,
  // SQL 204). The first time the PIN is created; then it is asked again after 10 minutes. Before 204 is run: open as before.
  const VAULT_KEYS = new Set(["settings", "logins", "printreqs", "tracking", "privatefiles"]);
  let vaultUntil = 0;
  // 3.99.578: ONE PASSWORD: Settings, private details and the Authorization open with the LOGIN PASSWORD (no PIN; SQL 221).
  // Before 221 is run the old 6-digit PIN window is used.
  // 3.99.723: always: ask even when it was opened in the last 10 minutes, and stay shut when the server does not answer
  // 3.99.853 (SQL 348): card: in the Linux app the own ID card on the USB card reader opens it too (Show Amounts only)
  async function vaultGate({ always = false, card = false, title = "Enter Your Password", say = "Enter your <b>login password</b> to open it." } = {}) {
    if (!always && Date.now() < vaultUntil) return true;
    const { data: st, error } = await Promise.resolve(sb.rpc("vault_state")).then((r) => r, () => ({ error: true }));
    if (error && always) { toast("Could not check your password. Check the connection and try again.", true); return false; }
    if (error) return true;
    if (st?.password) return new Promise((resolve) => {
      let ok = false;
      const m = modal(title, `<div class="vp"><span class="vp-ic">${ic("lock")}</span>
          <p>${say}</p>
          <input type="password" autocomplete="current-password" id="vpA" class="vp-in vp-pw" placeholder="Login password" aria-label="Login password">
          ${fpButton("vpFp")}${card && window.EOApp?.linux ? `<button type="button" class="btn fp-btn" id="vpNfc">${ic("nfc")} Scan NFC Card</button>` : ""}
          <div id="vpMsg" class="vp-msg" role="status"></div></div>`,
        `<button type="button" class="btn" id="vpNo">Cancel</button><button type="button" class="btn primary" id="vpGo">${ic("check")} Open</button>`,
        { onClose: () => { onReader = null; if (!ok) resolve(false); }, cls: "vp-modal" });
      const msg = (t) => { $("#vpMsg", m.el).textContent = t; };
      if ($("#vpNfc", m.el)) {
        // the card can be put on the reader at once; the button shows where
        const scanned = async (n) => {
          const b = $("#vpNfc", m.el); if (!b || b.disabled) return;
          b.disabled = true; msg("Checking the card…");
          const { data, error: e2 } = await Promise.resolve(sb.rpc("card_show_amounts", { p_number: n, p_name: thisDevice() })).then((r) => r, (x) => ({ error: x }));
          b.disabled = false;
          if (!m.el.isConnected) return;
          if (e2) return msg(e2.code === "PGRST202" ? "Server update 348 is missing. Type your password." : "Could not check the card. Try again.");
          if (!data?.ok) return msg(data?.why || "This is not your ID card.");
          ok = true; m.close(); resolve(true); // only this window: Settings still asks for the password
        };
        onReader = scanned;
        $("#vpNfc", m.el).onclick = () => nfcScan(() => {}, { title: "Show Amounts", onNumber: scanned });
      }
      // 3.99.617: or the fingerprint
      if ($("#vpFp", m.el)) $("#vpFp", m.el).onclick = async () => {
        const b = $("#vpFp", m.el); b.disabled = true; msg("Touch the fingerprint reader…");
        const f = await fingerprintCheck();
        if (!f.ok) { b.disabled = false; return msg(f.why); }
        const { data, error: e2 } = await sb.rpc("vault_open", { p_pin: "" });
        b.disabled = false;
        if (e2) return msg("Could not check. Try again.");
        if (!data?.ok) return msg(/Wrong password/.test(data?.why || "") ? "Type your password." : data?.why || "Not confirmed.");
        ok = true; vaultUntil = Date.now() + 10 * 60 * 1000; m.close(); resolve(true);
      };
      setTimeout(() => $("#vpA", m.el)?.focus(), 60);
      $("#vpNo", m.el).onclick = () => m.close();
      const go = async () => {
        const a = $("#vpA", m.el).value;
        if (!a) return msg("Type your login password.");
        const btn = $("#vpGo", m.el); btn.disabled = true; msg("Checking…");
        const { data, error: e2 } = await sb.rpc("vault_open", { p_pin: a });
        btn.disabled = false;
        if (e2) return msg("Could not check the password. Try again.");
        if (!data?.ok) { $("#vpA", m.el).value = ""; return msg(data?.why || "Wrong password."); }
        ok = true; vaultUntil = Date.now() + 10 * 60 * 1000; m.close(); resolve(true);
      };
      $("#vpGo", m.el).onclick = go;
      m.el.addEventListener("keydown", (e) => { if (e.key === "Enter") go(); });
    });
    const first = !st?.set;
    return new Promise((resolve) => {
      let ok = false;
      const pin = (id, ph) => `<input type="password" inputmode="numeric" pattern="[0-9]*" maxlength="6" autocomplete="off" id="${id}" class="vp-in" placeholder="${ph}" aria-label="${ph}">`;
      const m = modal(first ? "Create Your PIN" : "Enter Your PIN", `<div class="vp">
          <span class="vp-ic">${ic("lock")}</span>
          <p>${first ? "Choose a <b>6-digit PIN</b>. One PIN for Settings, private details and Authorization." : "Enter your <b>6-digit PIN</b>."}</p>
          ${pin("vpA", first ? "New PIN" : "PIN")}${first ? pin("vpB", "Same PIN again") : ""}
          <div id="vpMsg" class="vp-msg" role="status"></div></div>`,
        `<button type="button" class="btn" id="vpNo">Cancel</button><button type="button" class="btn primary" id="vpGo">${ic("check")} ${first ? "Create PIN" : "Open"}</button>`,
        { onClose: () => { if (!ok) resolve(false); }, cls: "vp-modal" });
      const msg = (t) => { $("#vpMsg", m.el).textContent = t; };
      setTimeout(() => $("#vpA", m.el)?.focus(), 60);
      $("#vpNo", m.el).onclick = () => m.close();
      const go = async () => {
        const a = $("#vpA", m.el).value.trim(), b = first ? $("#vpB", m.el).value.trim() : a;
        if (!/^\d{6}$/.test(a)) return msg("The PIN is 6 digits.");
        if (first && a !== b) return msg("The two PINs are not the same.");
        const btn = $("#vpGo", m.el); btn.disabled = true; msg("Checking…");
        if (first) {
          const { error: e1 } = await sb.rpc("vault_set", { p_pin: a, p_old: null });
          btn.disabled = false;
          if (e1) return msg(String(e1.message || "Could not save the PIN."));
          toast("Settings PIN created.");
        } else {
          const { data, error: e2 } = await sb.rpc("vault_open", { p_pin: a });
          btn.disabled = false;
          if (e2) return msg("Could not check the PIN. Try again.");
          if (!data?.ok) {
            $("#vpA", m.el).value = "";
            return msg(data?.reason === "locked" ? `Locked after 5 wrong tries. Try again after ${new Date(data.until).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}.` : `Wrong PIN. ${data?.left ?? ""} tries left.`);
          }
        }
        ok = true; vaultUntil = Date.now() + 10 * 60 * 1000; m.close(); resolve(true);
      };
      $("#vpGo", m.el).onclick = go;
      m.el.addEventListener("keydown", (e) => { if (e.key === "Enter") go(); });
    });
  }
  // 3.99.504: PRIVATE DETAILS behind the same PIN (the Director): employee personal data and customer bio data show a lock
  // until the PIN is entered (then open for 10 minutes, like Settings). Other logins see the details as before.
  function vaultBox(title, html) {
    if (!isAdmin() || Date.now() < vaultUntil) return html;
    return `<div class="vault-box"><template>${html}</template><span class="vp-ic">${ic("lock")}</span><div><b>${esc(title)}</b><small>Locked · enter your password to see</small></div>
      <button type="button" class="btn small primary" data-vault>${ic("key")} Show</button></div>`;
  }
  const vaultOpened = () => { vaultUntil = Date.now() + 10 * 60 * 1000; }; // 3.99.507: the same PIN given for a Director Authorization
  document.addEventListener("click", async (e) => {
    if (!e.target.closest?.(".vault-box [data-vault]") || !(await vaultGate())) return;
    $$(".vault-box").forEach((x) => x.replaceWith(x.querySelector("template").content.cloneNode(true)));
  });
  async function routePage() {
    justSaved = null; // a page drawn by the router (Remove, a correction, another page) is not the save's redraw
    takeLinkError();
    closePreview();
    $$(".pop").forEach((p) => (p.hidden = true));
    const [rawKey, id, extra] = (location.hash.slice(1) || "dashboard").split("/");
    // 3.99.803: the link in the chip of an ID card: the private code leaves the address bar at once
    if (rawKey === "card") {
      const code = chipCode(location.hash);
      history.replaceState(null, "", location.pathname + "#dashboard");
      if (!S.session) {
        stopTimers();
        if (!cssStarted) await loadFullCss();
        if (code) return renderCardLogin(code, true, window.EOAndroid?.nfcChip?.() || ""); // this link is only in a chip
      }
      return routePage();
    }
    if (ALIAS[rawKey]) { location.replace("#" + ALIAS[rawKey]); return; }
    const key = rawKey || "dashboard";
    let arg = id;
    try { if (id) arg = decodeURIComponent(id); } catch { /* A pasted link may contain a literal percent sign. */ }
    const V = window.EO_VIEWS || {};
    // 3.99.699: only the sign in screen and the dashboard are drawn with the small first stylesheet
    // 3.99.871: any other page also waits for the sections that come after the first screen
    if ((S.session ? key !== "dashboard" || recovering || linkError : ["verify", "delivery", "contact"].includes(key)) && !(await allReady()) && key !== "dashboard") {
      toast("A part of the portal did not load. Check the internet and open the page again.", true);
      if (!V[key] && !BUILTIN[key] && S.session) { location.replace("#dashboard"); return; }
    }
    if (!S.session) {
      stopTimers();
      forgetPages();
      window.EO.closeChat?.();
      $$(".chat-panel").forEach((x) => x.remove());
      if (key === "verify" && V.verify) return V.verify(arg);
      if (key === "delivery" && V.delivery) return V.delivery(arg, extra); // 3.39: Complete Delivery by the order paper, no login
      if (key === "contact" && V.contact) return V.contact();
      if (key === "signup") return renderLogin("signin");
      return renderLogin();
    }
    if (recovering) { recovering = false; return renderSetPassword(true); }
    if (linkError) { toast(linkError + " You are already signed in."); linkError = ""; }
    if (!S.profile) await loadProfile();
    if (S.profile?.status !== "active") await allReady(); // 3.99.699: the applicant / waiting pages
    if (!S.profile) {
      authFrame("Sign In", `<div class="wbody login-form">${brandBlock()}<p>Your profile could not be loaded. Check your internet connection and try again.</p>
        <div class="login-links"><button class="btn" id="npRetry">Try Again</button><button class="btn" id="npOut">Sign Out</button></div></div>`);
      $("#npRetry").onclick = route; $("#npOut").onclick = signOut;
      return;
    }
    if (S.profile.status === "disabled") return renderDisabled();
    eoidsReady(); // 3.99.553
    // 3.80: a new device waits for approval first (nothing of the portal opens on it)
    if (window.EO.deviceGate && !(await window.EO.deviceGate())) { closePreview(); stopTimers(); $$(".chat-panel, #drawer").forEach((x) => x.remove()); app.innerHTML = `<div class="legal-bg"></div>`; return; }
    // SQL 270: a day off, or no work place: nothing of the portal opens on that day (the server gives no data either)
    if (window.EO.workdayGate && !(await window.EO.workdayGate())) { closePreview(); stopTimers(); $$(".chat-panel, #drawer").forEach((x) => x.remove()); app.innerHTML = `<div class="legal-bg"></div>`; return; }
    // 3.70: nothing of the portal opens until this login has agreed (Reject signs them out)
    if (window.EO.legalGate && !(await window.EO.legalGate())) { closePreview(); stopTimers(); $$(".chat-panel, #drawer").forEach((x) => x.remove()); app.innerHTML = `<div class="legal-bg"></div>`; return; }
    kickOthers(); // 3.99.630: one device at a time
    loadDaysOff(); // SQL 359: DAY OFF UNTIL in place of the job title
    if (!S.dayOff) window.EO.locationGate?.(); // 3.99.469: employees: location ON (SQL 194)
    if (S.profile.status !== "active") {
      if (key === "verify" && V.verify) return V.verify(arg);
      if (key === "delivery" && V.delivery) return V.delivery(arg, extra);
      if (key === "contact" && V.contact) return V.contact();
      return V.applicant ? V.applicant(key, arg) : renderPending();
    }
    startTimers();
    // 3.99.735: the chat bubble shows only Messages (the person's conversations); any other page opens in the main window
    if (BUBBLE) {
      if (key !== "chat" && key !== "dashboard") { try { AND.openMain?.(location.hash); } catch (_) { /* older app */ } }
      closePreview(); $("#drawer")?.remove();
      app.innerHTML = `<div class="legal-bg"></div>`;
      window.EO.openChat?.(key === "chat" ? arg : undefined);
      return;
    }
    if (key === "chat") {
      const dashboard = V.dashboard ? V.dashboard() : shell("dashboard", "Dashboard", "");
      Promise.resolve(dashboard).then(() => window.EO.openChat?.(arg)); // 3.99.735: #chat/<person> opens that chat
      return dashboard;
    }
    if (!canOpen(key)) { location.replace("#dashboard"); return; } // 3.31: no red message (for example a page left open by the person before)
    if (VAULT_KEYS.has(key) && isAdmin() && !(await vaultGate())) { location.replace("#dashboard"); return; } // 3.99.494
    const view = V[key] || BUILTIN[key];
    if (view) return view(arg, extra);
    return V.dashboard ? V.dashboard() : shell("dashboard", "Dashboard", "");
  }
  navigator.serviceWorker?.addEventListener("message", (event) => {
    if (event.data?.type !== "open-messages") return;
    if (S.session && S.profile?.status === "active" && $("#tbChat")) window.EO.openChat();
    else location.hash = "chat";
  });
  window.addEventListener("hashchange", route);

  // Supabase calls must not run inside the auth callback itself, so routing is deferred a tick.
  let booted = false;
  // A reset-email link arrives as #access_token=…&type=recovery; remember it before supabase-js clears the hash.
  let recovering = /type=recovery/.test(location.hash);
  // An email link that has expired or was already used arrives as #error=…&error_code=otp_expired&error_description=…;
  // keep the reason for the Sign In page and take it out of the address bar.
  let linkError = "";
  function takeLinkError() {
    const h = new URLSearchParams(location.hash.slice(1)), q = new URLSearchParams(location.search);
    const code = h.get("error_code") || q.get("error_code") || "", text = h.get("error_description") || q.get("error_description") || "";
    if (!code && !text) return;
    history.replaceState(null, "", location.pathname);
    linkError = /expired/i.test(code + " " + text) ? "This email link has expired or was already used." : `This email link did not work: ${text || code}.`;
  }
  takeLinkError();
  // 3.99.630: ONE DEVICE AT A TIME. A new sign in (password, ID card, fingerprint, email code) ends every other
  // session of the same login on the server; the old device finds out within 30 seconds (or as soon as it is opened)
  // and goes back to the Sign In page with the reason. Opening the portal again on the same device keeps its session.
  const sidOf = (s) => { try { return JSON.parse(atob(String(s?.access_token || "").split(".")[1].replace(/-/g, "+").replace(/_/g, "/"))).session_id || ""; } catch (_) { return ""; } };
  // 3.99.635: EVERY APPROVAL IS AN AUTHORIZATION: a Director's Approve asks for the login password or the fingerprint
  // first (no approval by pressing a button only). Cancelled: nothing is sent.
  const rpcRaw = sb.rpc.bind(sb);
  const approving = (name, a) => !!a && (name === "approve_employee" || name === "application_verify" || (name === "block_decide" && a.p_action === "unblock") || a.p_ok === true || a.p_action === "approve");
  sb.rpc = (name, args, opts) => {
    const auth = window.EO?.directorAuth;
    if (!auth || !approving(name, args) || !["admin", "coadmin"].includes(S.profile?.role)) return rpcRaw(name, args, opts);
    return (async () => { const a = await auth("Approve"); return a ? rpcRaw(name, ["request_decide", "blacklist_decide", "block_decide"].includes(name) ? { ...args, p_pin: a.pin || "" } : args, opts) : { data: null, error: { message: "Authorization cancelled.", code: "AUTH_CANCELLED" } }; })();
  };
  const SID_KEY = "eoSid";
  function showKick() { if (!kickNote) return; $("#lgForm .brand")?.insertAdjacentHTML("afterend", `<div class="hint err small" id="lgKick"><b>${esc(kickNote)}</b></div>`); kickNote = ""; }
  let kickNote = "", aliveAt = 0;
  // called when this device is let in (after the device check and the agreements); a reload while it waits for approval
  // keeps the pending sign out
  const KICK_KEY = "eoKickOthers";
  const store = (k, v) => { try { if (v) localStorage.setItem(k, v); else localStorage.removeItem(k); } catch (_) { /* private mode */ } };
  const stored = (k) => { try { return localStorage.getItem(k) || ""; } catch (_) { return ""; } };
  // the pending sign out is kept for this tab only (the sign in itself lives in this tab, so the two are lost together)
  const kickGet = () => { try { return sessionStorage.getItem(KICK_KEY) || ""; } catch (_) { return ""; } };
  const kickSet = (v) => { try { if (v) sessionStorage.setItem(KICK_KEY, v); else sessionStorage.removeItem(KICK_KEY); } catch (_) { /* private mode */ } };
  const kickOthers = () => {
    const k = kickGet();
    if (!k || S.session?.user?.id !== k) return; // kept by login (not by session), so a second sign in meanwhile does not lose it
    sb.auth.signOut({ scope: "others" }).then((r) => { if (!r?.error) kickSet(""); }, () => {});
  };
  // every sign out started on this device is remembered, so a sign out that came from the server is told apart
  let localOutAt = 0;
  const signOutRaw = sb.auth.signOut.bind(sb.auth);
  sb.auth.signOut = (o) => { if (!o || o.scope !== "others") localOutAt = Date.now(); return signOutRaw(o); };
  // the reason the server ended this session: a newer sign in of the same login in this browser (another tab or window), on
  // another device, or the session was ended (e.g. the device was removed)
  let mySid = "";
  const kickedWhy = () => (stored(SID_KEY) && mySid && stored(SID_KEY) !== mySid
    ? "Signed out: your account is open in another window."
    : "Signed out: your account was opened on another device. Sign in again to use it here.");
  async function aliveCheck(force) {
    if (!S.session || document.hidden || (!force && Date.now() - aliveAt < 25000)) return;
    const t0 = aliveAt = Date.now();
    const { error } = await sb.auth.getUser().catch((e) => ({ error: e }));
    if (!error || localOutAt >= t0) return; // fine, or this device signed out by itself meanwhile
    // the server no longer has this session: the same login was signed in on another device
    if (error.name === "AuthSessionMissingError" || error.code === "session_not_found" || /session.*(not found|does not exist)/i.test(error.message || "")) {
      kickNote = kickedWhy();
      if (stored(SID_KEY)) await signOutRaw({ scope: "local" }).catch(() => {});
      setTimeout(() => { if ($("#lgForm .brand") && !$("#lgKick")) showKick(); }, 300); // the Sign In page may be open already
    }
  }
  setInterval(() => aliveCheck(false), 30000);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) aliveCheck(true); });
  window.addEventListener("focus", () => aliveCheck(false));
  sb.auth.onAuthStateChange((event, session) => {
    const changedUser = (session?.user?.id || null) !== (S.session?.user?.id || null);
    const sid = sidOf(session);
    if (event === "SIGNED_OUT" && S.session && Date.now() - localOutAt > 5000 && !kickNote) kickNote = kickedWhy(); // before mySid changes
    if (sid) mySid = sid;
    if (sid) {
      const had = stored(SID_KEY); store(SID_KEY, sid);
      // a NEW sign in (nobody was signed in here, or another login): the other devices are signed out once this one is let
      // in. A check of the password or the fingerprint while already signed in is not a new sign in. A new device waiting
      // for approval does not sign out the approved one: EMON HASAN approves his own new device from it.
      if ((event === "SIGNED_IN" || event === "PASSWORD_RECOVERY" || passcodeIn) && sid !== had && (!S.session || changedUser)) { kickNote = ""; kickSet(session.user.id); }
    }
    S.session = session;
    if (!session) eyeSet(""); // 3.99.723: signed out: the amounts are hidden again
    if (S.resetting) return; // the reset-code form finishes and routes itself
    if (event === "PASSWORD_RECOVERY") { booted = true; S.profile = null; setTimeout(() => renderSetPassword(true), 0); return; }
    // 3.0: the first page does not wait more than a moment for the company logo (it is set as soon as it comes)
    if (!booted) { booted = true; S.profile = null; setTimeout(() => { loadBranding(); route(); }, 0); return; }
    if (changedUser) { pushUser = null; S.profile = null; S.deviceOk = null; $$(".dev-ov").forEach((x) => x.remove()); badgeState.at = 0; pageMemo.clear(); trail.length = 0; stopTimers(); setTimeout(route, 0); }
  });

  // 3.66: every date box shows the portal's date (JUNE 30 2026; a month box: JUNE 2026), not the phone's own format
  // (30/06/2026). The box stays the phone's / computer's own date picker; only what it shows is written over it.
  const valDesc = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value");
  function dateBox(inp) {
    if (inp.dataset.dx || !inp.parentNode) return;
    inp.dataset.dx = "1";
    const wrap = document.createElement("span");
    wrap.className = "dx";
    inp.parentNode.insertBefore(wrap, inp);
    wrap.appendChild(inp);
    const show = document.createElement("span");
    show.className = "dx-show"; show.setAttribute("aria-hidden", "true");
    wrap.appendChild(show);
    const paint = () => {
      const v = valDesc.get.call(inp);
      show.textContent = v ? (inp.type === "month" ? monthText(v + "-01") : mdy(v)) : (inp.type === "month" ? "Choose the month" : "Choose a date");
      wrap.classList.toggle("dx-none", !v);
    };
    // a value set by the portal (not typed) shows too
    Object.defineProperty(inp, "value", { configurable: true, get() { return valDesc.get.call(this); }, set(v) { valDesc.set.call(this, v); paint(); } });
    inp.addEventListener("input", paint); inp.addEventListener("change", paint);
    paint();
  }
  const dateBoxes = (root) => root.querySelectorAll?.('input[type="date"]:not([data-dx]), input[type="month"]:not([data-dx])').forEach(dateBox);
  new MutationObserver((ms) => { for (const m of ms) for (const n of m.addedNodes) if (n.nodeType === 1) { if (n.matches?.('input[type="date"], input[type="month"]')) dateBox(n); else dateBoxes(n); } })
    .observe(document.documentElement, { childList: true, subtree: true });
  dateBoxes(document);

  // exposed for testing barcode round-trips
  window.EMON = { drawPdf417, drawQr, decodeCanvas, decodeImageFile, words, need };
  // shared with modules.js to modules4.js
  // 3.89: NOT USED FOR 5 MINUTES = SIGNED OUT (a login, or a customer on its page). 30 seconds before, a warning shows; a tap,
  // a key, a scroll keeps the sign in. Back to the app after 5 minutes away: signed out at once.
  const IDLE_MIN = window.EO_IDLE_MIN || 5, IDLE_MS = IDLE_MIN * 60000, WARN_MS = Math.min(30000, IDLE_MS / 2);
  let lastUse = Date.now(), idleWarn = null;
  const used = () => { lastUse = Date.now(); if (idleWarn) { idleWarn.remove(); idleWarn = null; } };
  ["pointerdown", "keydown", "wheel", "touchstart", "scroll", "input", "mousemove"].forEach((ev) => window.addEventListener(ev, used, { capture: true, passive: true }));
  function idleTick() {
    const cust = !S.session && $("#chOut");
    if (!S.session && !cust) { lastUse = Date.now(); return; } // nobody signed in
    const idle = Date.now() - lastUse;
    if (idle >= IDLE_MS) {
      used();
      closePreview(); $$(".modal, .legal-ov").forEach((m) => m.remove());
      if (cust) cust.click(); else signOut();
      setTimeout(() => toast(`Signed out: not used for ${IDLE_MIN} minutes. Sign in again.`, true), 400);
      return;
    }
    if (idle >= IDLE_MS - WARN_MS) {
      if (!idleWarn) { idleWarn = document.createElement("div"); idleWarn.className = "idle-warn"; idleWarn.setAttribute("role", "alert"); document.body.appendChild(idleWarn); }
      idleWarn.innerHTML = `${ic("clock")}<span>Not used for ${IDLE_MIN} minutes: you are signed out in <b>${Math.ceil((IDLE_MS - idle) / 1000)}</b> seconds. <u>Tap anywhere to stay signed in.</u></span>`;
    }
  }
  setInterval(idleTick, 1000);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) idleTick(); });
  window.addEventListener("pageshow", idleTick);

  Object.assign(window.EO, { earlyOf, monthDay, gridKept, downloadFile, recMark, recordLock, candles, salesSaved, uidBox, uidText, officeText,
    notificationInbox, notificationActions, bindNotificationActions, markNotificationsRead, alertBar, refreshNotifications,
    renderLogin, // 3.74.1: the order paper's page opens the sign in and comes back to the same page
    APP, VERSION, sb, S, C, esc, peso, num, fullName, qtyText, bdt, verifyUrl, isoToday, isoDay, dayOf, mdy, monthOf, monthText, stamp, dateTime, fixDates, timeAgo, online, $, $$,
    isAdmin, isStaff, meId, kvTable, pill, ebillStep, ebillPill, toast, fail, words, busy, ic, modal, confirmBox, setBusy,
    paperBtns, hiddenWord, shell, miniShell, grid, bindGrid, hasModule, shortName, rankNo, rankTag, outletRanks, outletWeekRanks, titleHtml, offDay, offText, offBadge, posOf, loadDaysOff, customerRanks, achHtml, medalMini, bindAch, achievements, medalRules, vipBox, setTrx, trxTyped, fillTrx, recNo, noForms, bareNo, isNo, finds, likeNo, eoidEmployees, canOpen, canWrite, setRecords, openPreview, listingPages, siteText,
    vaultGate, eyeOpen, needLib: need, pkOk: PK_OK, pkWhy, pkMem, fingerprintCheck, fpButton, pdf417DataUrl, drawQr, qrDataUrl, decodeImageFile, slimFile, openPdf, scanDialog, nfcKind, nfcWrite, nfcScan, passPad, openScanned, isCustKey, keepTab, tabIcon, stillHere, loadGuard, allRows,
    refused, refusedText, whyText, many, closeBtns, collects, vaultBox, vaultOpened, niceTicks, kNum, renderPdf, documentCards, roleName, personTitle, placeBadge, downloadLog, logBtn, logTime, printLog, printEntries, publicUrl, logoHtml, eoidNo, eoShort, salaryWords, eoidsReady, loadBranding, loadProfile, refreshBadge, initials, route,
    requestDeletion, TERMS, termsDue, changePassword: () => renderSetPassword(false),
    // 3.99.694: Settings › Phone Alerts › Connect this phone: connects the app now and says why when it cannot
    pushCheck: async () => {
      const app = appPush(); let st = notifyPerm();
      if (app && st === "default") st = await askNotify();
      const tok = app ? !!window.EOAndroid.pushToken() : null;
      if (st !== "granted") return { ok: false, app, st, tok, why: st === "off" ? "The app has no Firebase setup yet. Close the app fully and open it again." : "Notifications are not allowed for the app. Allow them in the phone's Settings › Apps › EMON OVERRUNS ONE › Notifications." };
      try { await registerPush(meId()); refreshAlertBars(); return { ok: true, app, st, tok: app ? !!window.EOAndroid.pushToken() : null }; }
      catch (e) { return { ok: false, app, st, tok, why: String(e?.message || e || "Unknown error") }; }
    }
  });
})();
