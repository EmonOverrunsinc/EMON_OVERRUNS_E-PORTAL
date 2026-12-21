// 3.99.698: CHECK EVERY PORTAL SCREEN — node tools/check-portals.cjs [login type] [rows per list]
// Opens public/ in a headless Chrome with a pretend server (no real database, nothing is sent anywhere), signs in as the
// login type given (admin, coadmin, staff, customer, viewer, authorizer; default admin) and opens every screen of the
// portal one after another. It reports:
//   - any script error a screen shows (a broken screen), with the screen's name
//   - the screens that keep the phone busy longest (long tasks, in milliseconds on this computer)
// Each list the pretend server answers has the number of rows given (default 0: empty lists; 800 tests big lists).
// The rows are made up, so a screen may look odd, but it must never break.
// Needs Playwright once: npm install --no-save playwright && npx playwright install chromium
// Run it before a release, together with tools/stamp-files.mjs.
const { chromium } = require("playwright");
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..", "public");
const ROLE = process.argv[2] || "admin";
const ROWS = Number(process.argv[3] || 0);
const PORT = 8123;
const C = fs.readFileSync(path.join(ROOT, "config.js"), "utf8");
const REF = (C.match(/https:\/\/([a-z0-9]+)\.supabase\.co/) || [])[1] || "x";

const TYPES = { ".js": "text/javascript", ".css": "text/css", ".html": "text/html", ".json": "application/json", ".png": "image/png", ".svg": "image/svg+xml", ".webmanifest": "application/json", ".woff2": "font/woff2" };
const server = http.createServer((q, r) => {
  let p = decodeURIComponent(q.url.split("?")[0]);
  if (p === "/") p = "/index.html";
  const f = path.join(ROOT, path.normalize(p));
  if (!f.startsWith(ROOT)) { r.writeHead(403); return r.end(); }
  fs.readFile(f, (e, d) => { if (e) { r.writeHead(404); return r.end(); } r.writeHead(200, { "content-type": TYPES[path.extname(f)] || "application/octet-stream" }); r.end(d); });
});

const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const UID = "11111111-1111-4111-8111-111111111111";
const token = `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ sub: UID, exp: 4102444800, role: "authenticated", aud: "authenticated", email: "check@example.test" })}.x`;
const user = { id: UID, aud: "authenticated", role: "authenticated", email: "check@example.test", app_metadata: {}, user_metadata: {}, created_at: "2026-01-01T00:00:00Z" };
const session = { access_token: token, refresh_token: "r", token_type: "bearer", expires_in: 3600, expires_at: 4102444800, user };
const profile = { id: UID, role: ROLE, status: "active", full_name: "Check User", email: "check@example.test", modules: ["admin", "coadmin"].includes(ROLE) ? null : ["money"], created_at: "2026-01-01T00:00:00Z" };
const SMALL = /outlet|pay_companies|company_settings|positions|regions/; // lists that stay short in real life
function row(table, i) {
  const day = new Date(Date.UTC(2026, 11, 1) - i * 864e5);
  return { id: `a${String(i).padStart(7, "0")}-1111-4111-8111-111111111111`, created_at: day.toISOString(), updated_at: day.toISOString(), name: `${table} ${i}`, full_name: `Person ${i}`, first_name: "Ana", last_name: "Cruz", status: "active", amount: 1000 * i, total: 1500 * i, balance: 500 * i, qty: i, quantity: i, date: day.toISOString().slice(0, 10), invoice_date: day.toISOString().slice(0, 10), invoice_no: `INV-${i}`, notes: "note", position: "Staff", employee_no: `E${i}`, role: "staff", modules: [], items: [], lines: [] };
}

(async () => {
  await new Promise((ok) => server.listen(PORT, ok));
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  await ctx.route(/supabase\.co/, (route) => {
    const u = route.request().url(), accept = route.request().headers().accept || "";
    const name = u.replace(/\?.*/, "").replace(/.*supabase\.co/, "");
    const json = (status, body) => route.fulfill({ status, contentType: "application/json", headers: { "content-range": "0-0/0" }, body: JSON.stringify(body) });
    // the device check and the agreements answer "not on this server yet", so the portal opens straight away
    if (/rpc\/device_check|legal_acceptances/.test(u)) return json(404, { code: u.includes("/rpc/") ? "PGRST202" : "42P01", message: "does not exist" });
    if (u.includes("/auth/v1/user")) return json(200, user);
    if (u.includes("/auth/v1/")) return json(200, session);
    if (u.includes("/rest/v1/profiles")) return json(200, accept.includes("vnd.pgrst.object") ? profile : [profile]);
    if (u.includes("/rest/v1/rpc/")) return json(200, null);
    if (accept.includes("vnd.pgrst.object")) return json(406, { code: "PGRST116", message: "no rows" });
    const table = name.split("/").pop();
    return json(200, Array.from({ length: SMALL.test(table) ? Math.min(ROWS, 12) : ROWS }, (_, i) => row(table, i + 1)));
  });
  await ctx.route((url) => !url.href.startsWith(`http://localhost:${PORT}`) && !url.hostname.endsWith("supabase.co"), (r) => r.fulfill({ status: 204, body: "" }));
  await ctx.addInitScript(([k, s]) => {
    try { sessionStorage.setItem(k, s); } catch (_) {}
    window.__busy = 0;
    new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__busy += e.duration; }).observe({ type: "longtask", buffered: true });
  }, [`sb-${REF}-auth-token`, JSON.stringify(session)]);

  const page = await ctx.newPage();
  const errors = [];
  let screen = "start";
  page.on("pageerror", (e) => errors.push([screen, String(e.stack || e).split("\n").slice(0, 3).join(" | ")]));
  page.on("console", (m) => { if (m.type() === "error" && !/status of 40[46]/.test(m.text())) errors.push([screen, m.text().slice(0, 300)]); });
  page.on("dialog", (d) => d.dismiss());
  await page.goto(`http://localhost:${PORT}/index.html#dashboard`);
  await page.waitForTimeout(4000);
  const screens = await page.evaluate(() => Object.keys(window.EO_VIEWS || {}));
  const busy = [];
  for (const key of screens) {
    screen = key;
    let last = Date.now();
    const seen = () => { last = Date.now(); };
    page.on("request", seen);
    const start = Date.now();
    await page.evaluate((k) => { window.__busy = 0; location.hash = k; }, key);
    await page.waitForTimeout(200);
    while (Date.now() - last < 500 && Date.now() - start < 30000) await page.waitForTimeout(100);
    page.off("request", seen);
    busy.push([key, Math.round(await page.evaluate(() => window.__busy))]);
  }
  console.log(`${ROLE}, ${ROWS} rows per list: ${screens.length} screens opened, ${errors.length} script errors`);
  for (const [s, e] of errors) console.log(`  ERROR on #${s}: ${e}`);
  console.log("Busiest screens (ms):", busy.sort((a, b) => b[1] - a[1]).slice(0, 8).map(([k, ms]) => `#${k} ${ms}`).join(", "));
  await browser.close();
  server.close();
  process.exit(errors.length ? 1 : 0);
})();
