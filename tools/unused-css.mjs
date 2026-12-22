// node tools/unused-css.mjs          lists the rules of public/styles.css that no page can use
// node tools/unused-css.mjs --write  takes them out of public/styles.css (run tools/stamp-files.mjs after it)
// A rule is unused when it needs a class or an id whose name stands nowhere in the scripts and pages of public/.
// Names put together in the code count as used: st-${status} or "st-" + status keeps every name that starts with st-,
// and ${kind}-tile keeps every name that ends with -tile. In doubt a rule stays.
import { readFileSync, writeFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import postcss from "postcss";

const pub = join(dirname(fileURLToPath(import.meta.url)), "..", "public");
const read = (f) => readFileSync(join(pub, f), "utf8");
const code = readdirSync(pub).filter((f) => /\.(js|html)$/.test(f) && !/\.min\.js$/.test(f)).map(read).join("\n")
  + read("vendor/leaflet/leaflet.js");

const words = new Set(code.match(/[\w-]+/g));
const starts = new Set(), ends = new Set();
for (const m of code.matchAll(/([A-Za-z][\w-]*)\$\{/g)) starts.add(m[1]);                 // st-${...}
for (const m of code.matchAll(/([A-Za-z][\w-]*)["'`]\s*\+/g)) starts.add(m[1]);           // "st-" + ...
for (const m of code.matchAll(/([A-Za-z][\w-]*)["'`]\s*\.concat/g)) starts.add(m[1]);
for (const m of code.matchAll(/\}([\w-]*[A-Za-z][\w-]*)/g)) ends.add(m[1]);               // ${...}-tile
for (const m of code.matchAll(/\+\s*["'`]([\w-]*[A-Za-z][\w-]*)/g)) ends.add(m[1]);       // ... + "-tile"
// a one letter start such as b${n} would keep half of the file: it only keeps that letter with a number
const startList = [...starts], endList = [...ends].filter((e) => /^[-_]/.test(e));
const used = (name) => words.has(name)
  || startList.some((s) => (s.length > 2 || /[-_]$/.test(s) ? name.startsWith(s) : new RegExp(`^${s}\\d+$`).test(name)))
  || endList.some((e) => name.endsWith(e));

// the class and id names a selector needs (names inside :not() are not needed; one of a :is() list is enough)
function needs(sel) {
  let s = sel.replace(/\[[^\]]*\]/g, "").replace(/"[^"]*"|'[^']*'/g, "");
  for (let was = ""; was !== s;) { was = s; s = s.replace(/:not\([^()]*\)/g, ""); }
  const lists = [];
  for (let was = ""; was !== s;) {
    was = s;
    s = s.replace(/:(?:is|where|has|matches|-webkit-any)\(([^()]*)\)/g, (_, l) => { lists.push(l); return ""; });
  }
  return { all: names(s), any: lists.map((l) => l.split(",").map(names)) };
}
const names = (s) => [...s.matchAll(/[.#](-?[A-Za-z_][\w-]*)/g)].map((m) => m[1]);
function dead(sel) {
  const n = needs(sel);
  return n.all.some((x) => !used(x)) || n.any.some((l) => l.every((one) => one.some((x) => !used(x))));
}
// a comma inside :is( , ) does not split the selector
const split = (s) => postcss.list.comma(s);

const css = read("styles.css"), root = postcss.parse(css);
let rules = 0, parts = 0; const gone = new Map();
root.walkRules((r) => {
  if (r.parent.type === "atrule" && /keyframes/.test(r.parent.name)) return;
  const all = split(r.selector), keep = all.filter((s) => !dead(s));
  if (keep.length === all.length) return;
  for (const s of all) if (!keep.includes(s)) { const n = needs(s); [...n.all, ...n.any.flat(2)].filter((x) => !used(x)).forEach((x) => gone.set(x, (gone.get(x) || 0) + 1)); }
  parts += all.length - keep.length;
  if (keep.length) { r.selector = keep.join(", "); return; }
  rules++;
  // the note right above a rule that goes away goes with it, when it stands for that rule alone
  const before = r.prev(), next = r.next();
  if (before?.type === "comment" && (!next || next.type === "comment")) before.remove();
  r.remove();
});
let more = true;
while (more) { more = false; root.walkAtRules((a) => { if (a.nodes && !a.nodes.some((n) => n.type !== "comment") && !/font-face|page/.test(a.name)) { a.remove(); more = true; } }); }
// animations nobody starts any more
const text = root.toString() + code;
root.walkAtRules(/keyframes/, (a) => { if (text.split(new RegExp(`(?<![\\w-])${a.params}(?![\\w-])`)).length <= 2) { gone.set("@" + a.params, 1); a.remove(); } });
const out = root.toString();
console.log(`${rules} unused rules and ${parts} unused selectors, ${Math.round((css.length - out.length) / 1024)} of ${Math.round(css.length / 1024)} KB`);
if (process.argv.includes("--write")) writeFileSync(join(pub, "styles.css"), out);
else console.log([...gone].sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k} ${n}`).join("\n"));
