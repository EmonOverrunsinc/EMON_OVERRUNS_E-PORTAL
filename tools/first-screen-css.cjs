// 3.99.699: THE FIRST SCREEN'S STYLESHEET — node tools/first-screen-css.cjs   (then: node tools/stamp-files.mjs)
// Writes tools/first-screen-css.txt: the rules of styles.min.css that the first screen really uses, found by opening
// the portal in a headless Chrome (tools/lib/pretend-portal.cjs, no real database): the sign in screen, and the
// dashboard of every login type, on a phone and on a computer, with empty lists and with a few rows, menu closed and
// open. tools/stamp-files.mjs then makes styles.first.min.css from this list (index.html loads it first; app.js adds the
// full stylesheet right after the first screen is drawn). Run it again after a bigger change to the sign in screen,
// the top bar, the menu or the dashboard. Needs Playwright once: npm install --no-save playwright && npx playwright install chromium
const fs = require("node:fs");
const path = require("node:path");
const postcss = require("postcss");
const { openPortal, ROOT } = require("./lib/pretend-portal.cjs");

const OUT = path.join(__dirname, "first-screen-css.txt");
const SHEET = "styles.min.css";
const where = (n) => { const c = []; for (let p = n.parent; p && p.type !== "root"; p = p.parent) c.push(p.type === "atrule" ? `@${p.name} ${p.params}` : p.type); return c.join("|"); };

(async () => {
  const text = fs.readFileSync(path.join(ROOT, SHEET), "utf8");
  const rules = [];
  postcss.parse(text).walkRules((r) => { if (!/keyframes/.test(where(r))) rules.push({ at: r.source.start.offset, key: where(r) + "§" + r.selector }); });
  const used = new Set();
  const roles = ["", "admin", "coadmin", "staff", "customer", "viewer", "authorizer"];
  for (const role of roles) for (const width of [390, 1280]) for (const rows of role ? [0, 5] : [0]) {
    const { page, close, url } = await openPortal({ role, rows, width, height: width < 600 ? 844 : 900, before: async (p) => {
      // the page is opened with the full stylesheet only, so every rule the first screen uses is seen
      await p.route(/\/index\.html/, async (r) => {
        const res = await r.fetch();
        const html = (await res.text())
          .replace(/<link rel="stylesheet" href="styles\.first\.min\.css[^>]*>/, "")
          .replace(/<link rel="preload" as="style"[^>]* href="(styles\.min\.css[^"]*)" id="cssFull">/, '<link rel="stylesheet" href="$1">');
        r.fulfill({ response: res, body: html });
      });
    } });
    await page.coverage.startCSSCoverage({ resetOnNavigation: false });
    await page.goto(url + "#dashboard");
    await page.waitForTimeout(4500);
    if (role) {
      await page.evaluate(() => document.getElementById("tbMenu")?.click());
      await page.waitForTimeout(600);
      await page.evaluate(() => document.getElementById("tbMenu")?.click());
      await page.waitForTimeout(300);
    }
    for (const c of await page.coverage.stopCSSCoverage()) {
      if (!c.url.includes(SHEET)) continue;
      for (const r of c.ranges) for (const x of rules) if (x.at >= r.start && x.at < r.end) used.add(x.key);
    }
    console.log(`${role || "sign in"} ${width}px ${rows} rows: ${used.size} rules so far`);
    await close();
  }
  fs.writeFileSync(OUT, [...used].sort().join("\n") + "\n");
  console.log(`${used.size} of ${rules.length} rules written to tools/first-screen-css.txt`);
})();
