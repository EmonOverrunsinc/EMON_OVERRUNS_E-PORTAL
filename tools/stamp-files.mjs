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

const pub = join(dirname(fileURLToPath(import.meta.url)), "..", "public");
const file = join(pub, "index.html");
let html = readFileSync(file, "utf8");

// the stylesheet without notes and spaces, every rule and value kept as written
function smallCss(code) {
  const root = postcss.parse(code);
  root.walkComments((c) => c.remove());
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
