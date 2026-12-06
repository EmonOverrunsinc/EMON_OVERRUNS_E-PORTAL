// 3.99.522: node tools/stamp-files.mjs — run before every release.
// Each script and stylesheet of public/index.html gets ?v=<fingerprint of the file's contents>. The browser keeps a file
// for a year (public/_headers: immutable), so after an update it downloads ONLY the files that changed (usually app.js,
// styles.css and one module) instead of all of them: the portal opens faster after every new version.
import { readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const pub = join(dirname(fileURLToPath(import.meta.url)), "..", "public");
const file = join(pub, "index.html");
const html = readFileSync(file, "utf8");
let n = 0;
const out = html.replace(/(\s(?:src|href)=")([\w./-]+\.(?:js|css))(?:\?v=[^"]*)?"/g, (all, attr, path) => {
  let body;
  try { body = readFileSync(join(pub, path)); } catch (_) { return all; } // not a file of public/: left as it is
  n++;
  return `${attr}${path}?v=${createHash("sha256").update(body).digest("hex").slice(0, 10)}"`;
});
if (out !== html) writeFileSync(file, out);
console.log(`${n} files stamped${out === html ? " (no change)" : ""}`);
