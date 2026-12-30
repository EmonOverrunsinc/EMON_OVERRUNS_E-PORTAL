// 3.99.699: THE PORTAL ON A PRETEND SERVER (used by tools/check-portals.cjs and tools/first-screen-css.cjs).
// Serves public/ on this computer and opens it in a headless Chrome that is signed in as the login type given. Every
// call to the database is answered here with made-up rows (nothing is sent anywhere, no real record is read).
// Needs Playwright once: npm install --no-save playwright && npx playwright install chromium
const { chromium } = require("playwright");
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const zlib = require("node:zlib");

const ROOT = path.join(__dirname, "..", "..", "public");
const CONFIG = fs.readFileSync(path.join(ROOT, "config.js"), "utf8");
const REF = (CONFIG.match(/https:\/\/([a-z0-9]+)\.supabase\.co/) || [])[1] || "x";
const TYPES = { ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".html": "text/html", ".json": "application/json", ".png": "image/png", ".webp": "image/webp", ".svg": "image/svg+xml", ".webmanifest": "application/json", ".woff2": "font/woff2" };

// the same rule for scripts and addresses as the real website (public/_headers), so what it would block is blocked here too
const CSP = (fs.readFileSync(path.join(ROOT, "_headers"), "utf8").match(/^ {2}Content-Security-Policy: (.+)$/m) || [])[1] || "";

// the real website sends its text files compressed: a loading time measured here is then the real one
const ZIP = /\.(js|css|html|json|svg)$/, packed = new Map();
const zipped = (f, d) => { const k = f + d.length; if (!packed.has(k)) packed.set(k, zlib.brotliCompressSync(d, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 5 } })); return packed.get(k); };

function serve(port, csp) {
  const server = http.createServer((q, r) => {
    let p = decodeURIComponent(q.url.split("?")[0]);
    if (p === "/") p = "/index.html";
    const f = path.join(ROOT, path.normalize(p));
    if (!f.startsWith(ROOT)) { r.writeHead(403); return r.end(); }
    fs.readFile(f, (e, d) => { if (e) { r.writeHead(404); return r.end(); } r.writeHead(200, { "content-security-policy": csp, "content-type": TYPES[path.extname(f)] || "application/octet-stream", ...(ZIP.test(f) ? { "content-encoding": "br" } : {}) }); r.end(ZIP.test(f) ? zipped(f, d) : d); });
  });
  return new Promise((ok) => server.listen(port, () => ok(server)));
}

const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const UID = "11111111-1111-4111-8111-111111111111";
const EVERY_MENU = ["customers", "invoices", "payments", "creditmemos", "purchase", "projects", "billing", "inventory", "eooffice", "outlets", "manufacturing", "employees", "money"];
const SHORT = /outlet|pay_companies|company_settings|positions|regions/; // lists that stay short in real life
function row(table, i) {
  const day = new Date(Date.UTC(2026, 11, 1) - i * 864e5);
  return { id: `a${String(i).padStart(7, "0")}-1111-4111-8111-111111111111`, created_at: day.toISOString(), updated_at: day.toISOString(), name: `${table} ${i}`, full_name: `Person ${i}`, first_name: "Ana", middle_name: "Mea", last_name: "Cruz", status: "active", amount: 1000 * i, total: 1500 * i, balance: 500 * i, qty: i, quantity: i, date: day.toISOString().slice(0, 10), invoice_date: day.toISOString().slice(0, 10), invoice_no: `INV-${i}`, notes: "note", position: "Staff", employee_no: `E${i}`, role: "staff", modules: [], items: [], lines: [],
    account_no: `A-${i}`, public_ident: `P-${i}`, code: `SHOP-${i}`, branch: "PASAY", receipt_no: `OR-${i}`, memo_no: `CM-${i}`, order_no: `PO-${i}`, voucher_no: `MN-${i}`, slip_no: `PS-${i}`, project_no: `PR-${i}`, app_no: `AP-${i}`, card_no: `EOID-${i}`,
    bill_no: `MF-${i}`, cv_no: `CV-${i}`, qc_no: `QC-${i}`, ins_no: `COV-${i}`, po_no: `LP-${i}`, serial_no: `A202600${i}`, sale_date: day.toISOString().slice(0, 10), exp_date: day.toISOString().slice(0, 10), paid_date: day.toISOString().slice(0, 10), kind: "rent",
    customers: { id: UID, first_name: "Ana", middle_name: "Mea", last_name: "Cruz", account_no: `A-${i}`, status: "active" } };
}

// attack: every text of every record is a piece of HTML that starts a script (window.__hacked) if a screen forgets to clean it
const EVIL = `"'><img src=x onerror="window.__hacked=(window.__hacked||0)+1">`;
const evil = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, typeof v === "string" && !/^(id|status|role|modules)$|_at$|date/.test(k) ? EVIL + v : v]));

// full (3.99.753): record pages show a made-up record, an employee has every menu and an active signature, the Director's
// password check is not on this server: so the pages behind them are checked too
// role: admin, coadmin, staff, customer, viewer, authorizer, or "" for nobody signed in (the sign in screen)
async function openPortal({ role = "admin", rows = 0, width = 1280, height = 900, port = 8123, attack = false, full = false, before } = {}) {
  const server = await serve(port, attack ? "" : CSP);
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width, height }, isMobile: width < 600, hasTouch: width < 600 });
  const token = `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ sub: UID, exp: 4102444800, role: "authenticated", aud: "authenticated", email: "check@example.test" })}.x`;
  const user = { id: UID, aud: "authenticated", role: "authenticated", email: "check@example.test", app_metadata: {}, user_metadata: {}, created_at: "2026-01-01T00:00:00Z" };
  const session = { access_token: token, refresh_token: "r", token_type: "bearer", expires_in: 3600, expires_at: 4102444800, user };
  const profile = { id: UID, role, status: "active", full_name: "Check User", email: "check@example.test", modules: ["admin", "coadmin"].includes(role) ? null : full ? EVERY_MENU : ["money"], created_at: "2026-01-01T00:00:00Z" };
  await ctx.route(/supabase\.co/, (route) => {
    const u = route.request().url(), accept = route.request().headers().accept || "";
    const json = (status, body) => route.fulfill({ status, contentType: "application/json", headers: { "content-range": "0-0/0" }, body: JSON.stringify(body) });
    // the device check and the agreements answer "not on this server yet", so the portal opens straight away
    if (/rpc\/device_check|legal_acceptances/.test(u)) return json(404, { code: u.includes("/rpc/") ? "PGRST202" : "42P01", message: "does not exist" });
    if (u.includes("/auth/v1/user")) return role ? json(200, user) : json(401, { message: "not signed in" });
    if (u.includes("/auth/v1/")) return role ? json(200, session) : json(400, { message: "not signed in" });
    if (u.includes("/rest/v1/profiles")) return json(200, accept.includes("vnd.pgrst.object") ? profile : [profile]);
    if (full && u.includes("/rpc/vault_state")) return json(404, { code: "PGRST202", message: "does not exist" });
    if (full && /rpc\/(is_main_director|esign_ok)/.test(u)) return json(200, true);
    if (u.includes("/rest/v1/rpc/")) return json(200, null);
    if (full && (accept.includes("vnd.pgrst.object") || /[?&]id=eq\./.test(u))) { const one = row(u.replace(/\?.*/, "").split("/").pop(), 1); const got = attack ? evil(one) : one; return json(200, accept.includes("vnd.pgrst.object") ? got : [got]); }
    if (accept.includes("vnd.pgrst.object")) return json(406, { code: "PGRST116", message: "no rows" });
    const table = u.replace(/\?.*/, "").split("/").pop();
    return json(200, Array.from({ length: SHORT.test(table) ? Math.min(rows, 12) : rows }, (_, i) => (attack ? evil(row(table, i + 1)) : row(table, i + 1))));
  });
  await ctx.route((url) => !url.href.startsWith(`http://localhost:${port}`) && !url.hostname.endsWith("supabase.co"), (r) => r.fulfill({ status: 204, body: "" }));
  await ctx.addInitScript(([k, s]) => {
    try { if (s) sessionStorage.setItem(k, s); } catch (_) {}
    window.__busy = 0;
    try { new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__busy += e.duration; }).observe({ type: "longtask", buffered: true }); } catch (_) {}
  }, [`sb-${REF}-auth-token`, role ? JSON.stringify(session) : ""]);
  const page = await ctx.newPage();
  page.on("dialog", (d) => d.dismiss());
  if (before) await before(page, ctx);
  const close = async () => { await browser.close(); server.close(); };
  return { browser, ctx, page, close, url: `http://localhost:${port}/index.html` };
}

module.exports = { openPortal, ROOT };
