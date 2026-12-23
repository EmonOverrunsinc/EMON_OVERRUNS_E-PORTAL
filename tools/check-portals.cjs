// 3.99.698: CHECK EVERY PORTAL SCREEN — node tools/check-portals.cjs [login type] [rows per list] [attack] [full]
// Opens public/ in a headless Chrome with a pretend server (tools/lib/pretend-portal.cjs: no real database, nothing is
// sent anywhere), signs in as the login type given (admin, coadmin, staff, customer, viewer, authorizer; default admin)
// and opens every screen of the portal one after another. It reports:
//   - any script error a screen shows (a broken screen), with the screen's name
//   - the screens that keep the phone busy longest (long tasks, in milliseconds on this computer)
// Each list the pretend server answers has the number of rows given (default 0: empty lists; 800 tests big lists).
// The rows are made up, so a screen may look odd, but it must never break.
// With the word attack (3.99.716) every text of every record holds a small script, as a hacker would type it in a name or
// a note; a screen that lets it run is reported.
// With the word full (3.99.753) every record page is opened with a made-up record, too (#customer/<id>, #invoice/<id> ...),
// and an employee has every menu.
// Needs Playwright once: npm install --no-save playwright && npx playwright install chromium
// Run it before a release, together with tools/stamp-files.mjs.
const { openPortal } = require("./lib/pretend-portal.cjs");

const ROLE = process.argv[2] || "admin";
const ROWS = Number(process.argv[3] || 0);
const ATTACK = process.argv.includes("attack");
const FULL = process.argv.includes("full");

(async () => {
  const errors = [];
  let screen = "start";
  const { page, close, url } = await openPortal({ role: ROLE, rows: ROWS, attack: ATTACK, full: FULL, port: Number(process.env.PORT || 8123), before: (p) => {
    p.on("pageerror", (e) => errors.push([screen, String(e.stack || e).split("\n").slice(0, 3).join(" | ")]));
    p.on("console", (m) => { if (m.type() === "error" && !/status of 40[146]/.test(m.text()) && !(ATTACK && /Failed to load resource/.test(m.text()))) errors.push([screen, m.text().slice(0, 300)]); });
  } });
  await page.goto(url + "#dashboard");
  await page.waitForTimeout(4000);
  const keys = await page.evaluate(() => Object.keys(window.EO_VIEWS || {}));
  const screens = FULL ? keys.flatMap((k) => (/s$|^new|dashboard|^find$/.test(k) ? [k] : [k, `${k}/a0000001-1111-4111-8111-111111111111`])) : keys;
  const busy = [], bare = [];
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
    if (ATTACK && (await page.evaluate(() => { const n = (window.__hacked || 0) + document.querySelectorAll('img[src="x"]').length; window.__hacked = 0; return n; }))) errors.push([key, "a script inside a record was started here"]);
    busy.push([key, Math.round(await page.evaluate(() => window.__busy))]);
    // 3.99.699: a screen must be drawn with the full stylesheet (styles.first.min.css alone is only for the first screen)
    if (await page.evaluate(() => !!document.getElementById("cssFirst"))) bare.push(key);
  }
  console.log(`${ROLE}, ${ROWS} rows per list: ${screens.length} screens opened, ${errors.length} script errors`);
  for (const [s, e] of errors) console.log(`  ERROR on #${s}: ${e}`);
  if (bare.length) console.log(`  ERROR: shown without the full stylesheet: ${bare.map((k) => "#" + k).join(" ")}`);
  console.log("Busiest screens (ms):", busy.sort((a, b) => b[1] - a[1]).slice(0, 8).map(([k, ms]) => `#${k} ${ms}`).join(", "));
  await close();
  process.exit(errors.length || bare.length ? 1 : 0);
})();
