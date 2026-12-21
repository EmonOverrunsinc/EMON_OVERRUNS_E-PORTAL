// Loads the portal's own browser files (public/*.js) into a small sandbox so the tests run the real money code, not a copy.
// The rest of the portal (the database, the screen) is replaced by harmless stand-ins: nothing is sent anywhere.
import { readFileSync } from "node:fs";
import vm from "node:vm";

const PUBLIC = new URL("../public/", import.meta.url);
const pad = (n) => String(n).padStart(2, "0");
const isoDay = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

// The same helpers app.js gives the modules (copied from app.js: num, isoDay, termsDue, fullName).
function helpers(clock) {
  const num = (v) => Number(v || 0);
  const termsDue = (iso, terms) => {
    if (!iso || !terms) return "";
    if (terms === "COD" || terms === "CASH ON DELIVERY" || terms === "PAID") return iso;
    const m = /^(\d{1,3}) DAYS$/.exec(terms);
    if (!m) return "";
    const d = new Date(iso + "T00:00:00"); d.setDate(d.getDate() + Number(m[1])); return isoDay(d);
  };
  const noop = () => "";
  const real = {
    S: { profile: {}, session: { user: {} } }, C: { company: { name: "TEST COMPANY", address: ["TEST ADDRESS"], email: "test@example.com" } },
    num, isoDay, isoToday: () => clock.today, termsDue,
    esc: (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])),
    peso: (n) => Number(n || 0).toFixed(2), mdy: (iso) => String(iso || ""), monthText: (iso) => String(iso || "").slice(0, 7),
    fullName: (r) => [r?.first_name, r?.last_name].filter(Boolean).join(" ").trim(), words: (n) => `WORDS ${Number(n).toFixed(2)}`,
    isAdmin: () => false, isStaff: () => false, uidText: String,
  };
  // anything else the modules take from the portal is a stand-in that does nothing
  return new Proxy(real, { get: (t, k) => (k in t ? t[k] : (t[k] = noop)) });
}

// files: the public/*.js files to load, in order. extra: { file: "code to run at the end of that file, inside it" }, to reach
// a function the file keeps to itself.
export function loadPortal(files, { today = "2026-12-19", extra = {} } = {}) {
  const clock = { today };
  const E = helpers(clock);
  const window = { EO: E, EO_VIEWS: {} };
  // fetch never reaches the network: it answers "not found"
  const fetch = () => Promise.resolve({ ok: false, blob: () => Promise.resolve(null), json: () => Promise.resolve(null) });
  // the page (document, storage …): a stand-in that takes every call and does nothing
  const blank = () => new Proxy(function () {}, { get: (t, k) => (k === Symbol.toPrimitive ? () => "" : k === "then" ? undefined : blank()), apply: () => blank(), construct: () => blank() });
  const ctx = vm.createContext({ window, console, URL, Intl, crypto: globalThis.crypto, setTimeout, clearTimeout, setInterval: () => 0, fetch,
    document: blank(), localStorage: blank(), sessionStorage: blank(), location: {}, navigator: {}, FileReader: blank(), Image: blank() });
  for (const f of files) {
    let src = readFileSync(new URL(f, PUBLIC), "utf8");
    if (extra[f]) {
      const end = src.lastIndexOf("})();");
      if (end < 0) throw new Error(`${f}: the end of the file was not found`);
      src = src.slice(0, end) + `\n;${extra[f]}\n` + src.slice(end);
    }
    vm.runInContext(src, ctx, { filename: f });
  }
  return { E, setToday: (d) => { clock.today = d; } };
}
