// 3.99.522: node tools/stamp-files.mjs — run before every release.
// Each script and stylesheet of public/index.html gets ?v=<fingerprint of the file's contents>. The browser keeps a file
// for a year (public/_headers: immutable), so after an update it downloads ONLY the files that changed (usually app.js,
// styles.css and one module) instead of all of them: the portal opens faster after every new version.
// 3.99.672: SMALLER FILES FOR THE PHONE: first every portal script (app.js, modules*.js) and styles.css is made again as a
// small copy without the notes and spaces (app.min.js, styles.min.css …) and index.html loads the small copies.
// The normal files stay the ones to edit; this step must run after every change (npm install once, for terser and
// postcss). The stylesheet only loses its notes and spaces: no rule or value is changed or merged (a merging minifier
// changed the font of some boxes).
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { createHash } from "node:crypto";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { minify } from "terser";
import postcss from "postcss";
import { darkCss } from "./dark-css.mjs";

const pub = join(dirname(fileURLToPath(import.meta.url)), "..", "public");
const file = join(pub, "index.html");
let html = readFileSync(file, "utf8");

// 3.99.898: the version stands in three places; when one was forgotten, every open page kept saying that an update is ready
{
  const app = readFileSync(join(pub, "app.js"), "utf8"), of = (n) => app.match(new RegExp(`const ${n} = "([^"]+)"`))?.[1];
  const all = { VERSION: of("VERSION"), BUILD: of("BUILD"), "version.json": JSON.parse(readFileSync(join(pub, "version.json"), "utf8")).version };
  if (new Set(Object.values(all)).size > 1) { console.error("The version is not the same everywhere:", all); process.exit(1); }
}

// the stylesheet without notes and spaces, every rule and value kept as written
// 3.99.697: a value every phone browser understands (numbers, px/em/rem/%/vh/vw, colours, plain words, rgb()/rgba()/var()).
// A newer value (dvh, clamp(), min(), color-mix() …) may be skipped by an older phone, which then uses the earlier one,
// so an earlier declaration is only left out when the later one is a plain value.
const PLAIN = /^(?:[-\w.#%,\s/"']|(?:rgba?|var|url)\([^()]*\))*(?:\s*!important)?$/;
const NEW_UNIT = /\d(?:dvh|svh|lvh|dvw|svw|lvw|cq[whib]|cqmin|cqmax)\b/;
// 3.99.697: SMALLER STYLESHEET: the same box (exactly the same selector, alone in its rule, in the same @media) often gets
// the same property again further down (a later version changed it). Only the last one ever shows, so the earlier ones
// are left out of the small copy. Nothing else is merged or moved, so the order of the rules stays as written.
const where = (n) => { const c = []; for (let p = n.parent; p && p.type !== "root"; p = p.parent) c.push(p.type === "atrule" ? `@${p.name} ${p.params}` : p.type); return c.join("|"); };
function dropOverridden(root) {
  const seen = new Map(), gone = [];
  const rules = [];
  root.walkRules((r) => { rules.push(r); });
  for (let i = rules.length - 1; i >= 0; i--) { // from the end: the last declaration of a property is the one kept
    const r = rules[i];
    if (r.selectors.length !== 1 || (r.parent && r.parent.type === "rule") || /keyframes/.test(where(r))) continue;
    const key = where(r) + "§" + r.selector.replace(/\s+/g, " ").trim();
    const props = seen.get(key) || new Map();
    const here = new Set();
    r.each((d) => {
      if (d.type !== "decl") return;
      const later = props.get(d.prop);
      if (later && !here.has(d.prop) && (!d.important || later.important) && PLAIN.test(later.value) && !NEW_UNIT.test(later.value)) gone.push(d);
      else if (!later) props.set(d.prop, d);
      here.add(d.prop);
    });
    seen.set(key, props);
  }
  for (const d of gone) { const r = d.parent; d.remove(); if (r && !r.nodes.length) r.remove(); }
  return gone.length;
}

function smallCss(code) {
  const root = postcss.parse(code);
  root.walkComments((c) => c.remove());
  console.log(`stylesheet: ${dropOverridden(root)} replaced declarations left out`);
  const flat = (t) => (/["']/.test(t) ? t.trim() : t.replace(/\s+/g, " ").trim());
  root.walk((n) => {
    n.raws.before = ""; n.raws.after = "";
    if (n.type === "decl") { n.raws.between = ":"; if (n.raws.important) n.raws.important = "!important"; delete n.raws.value; n.value = flat(n.value); }
    if (n.type === "rule") { n.raws.between = ""; n.raws.semicolon = false; n.selector = n.selectors.map(flat).join(","); }
    if (n.type === "atrule") { n.raws.between = ""; n.raws.afterName = n.params ? " " : ""; n.params = flat(n.params); n.raws.semicolon = false; }
  });
  root.raws.after = "";
  return root.toString() + "\n";
}

// 3.99.699: THE PORTAL OPENS FASTER: styles.first.min.css holds only the rules the sign in screen and the dashboard use
// (listed in tools/first-screen-css.txt, made by tools/first-screen-css.cjs), every rule in the same order and as
// written. index.html loads it first; app.js adds the full styles.min.css right after the first screen is drawn and
// then takes the small one away (every other page waits for the full one, so it always looks as before). A rule that is
// not in the list is only missing for the first second; run tools/first-screen-css.cjs again after a bigger change
// to the sign in screen, the menu or the dashboard. Rules for plain tags (html, body, input …), fonts and animations
// are always kept.
const FIRST_LIST = join(dirname(fileURLToPath(import.meta.url)), "first-screen-css.txt");
const cssKey = (r) => where(r) + "§" + r.selector;
function firstCss(small) {
  if (!existsSync(FIRST_LIST)) return small;
  const keep = new Set(readFileSync(FIRST_LIST, "utf8").split("\n").filter(Boolean));
  const root = postcss.parse(small);
  let kept = 0, all = 0;
  root.walkRules((r) => {
    if (/keyframes/.test(where(r))) return;
    all++;
    const plain = !/[.#]/.test(r.selector); // tags, *, :root, [attr] …
    if (plain || keep.has(cssKey(r))) kept++; else r.remove();
  });
  const empty = (n) => n.type === "atrule" && n.nodes && !n.nodes.length;
  for (let again = true; again;) { again = false; root.walkAtRules((a) => { if (empty(a)) { a.remove(); again = true; } }); }
  console.log(`first screen stylesheet: ${kept} of ${all} rules`);
  return root.toString().trim() + "\n";
}

// 1. the small copies
const SMALL = /^(app|modules\d*)\.js$|^styles\.css$/;
const smallName = (p) => p.replace(/\.(js|css)$/, ".min.$1");
const bigName = (p) => p.replace(/\.min\.(js|css)$/, ".$1");
let made = 0, before = 0, after = 0;
for (const m of html.matchAll(/\s(?:src|href)="([\w./-]+\.(?:js|css))(?:\?v=[^"]*)?"/g)) {
  const big = bigName(m[1]);
  if (!SMALL.test(big) || !existsSync(join(pub, big))) continue;
  const code = readFileSync(join(pub, big), "utf8");
  let small;
  if (big.endsWith(".js")) {
    const r = await minify(code, { ecma: 2020, compress: { passes: 1 }, mangle: true, keep_fnames: true, keep_classnames: true, format: { comments: false } });
    small = r.code + "\n";
  } else {
    small = smallCss(code);
    writeFileSync(join(pub, "styles.first.min.css"), firstCss(small));
    // 3.99.895: the same two for the dark mode (public/theme.js puts them in the place of the white ones)
    const night = darkCss(small), hand = smallCss(readFileSync(join(pub, "styles.dark.css"), "utf8"));
    writeFileSync(join(pub, "styles.dark.min.css"), night.head + night.body + hand);
    writeFileSync(join(pub, "styles.dark.first.min.css"), night.head + firstCss(night.body) + hand);
  }
  writeFileSync(join(pub, smallName(big)), small);
  made++; before += code.length; after += small.length;
}
html = html.replace(/(\s(?:src|href)=")([\w./-]+\.(?:js|css))((?:\?v=[^"]*)?")/g, (all, attr, p, rest) => (SMALL.test(bigName(p)) ? `${attr}${smallName(bigName(p))}${rest}` : all));
console.log(`${made} small copies made: ${Math.round(before / 1024)} KB -> ${Math.round(after / 1024)} KB`);

// 2. the fingerprints
let n = 0;
const out = html.replace(/(\s(?:src|href)=")([\w./-]+\.(?:js|css))(?:\?v=[^"]*)?"/g, (all, attr, path) => {
  let body;
  try { body = readFileSync(join(pub, path)); } catch (_) { return all; } // not a file of public/: left as it is
  n++;
  return `${attr}${path}?v=${createHash("sha256").update(body).digest("hex").slice(0, 10)}"`;
});
if (out !== readFileSync(file, "utf8")) writeFileSync(file, out);
console.log(`${n} files stamped`);
