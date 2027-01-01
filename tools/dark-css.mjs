// 3.99.895: THE DARK MODE (EMON HASAN, 2027-01-01: "Dark and White mode switch"). Used by tools/stamp-files.mjs.
// Makes styles.dark.min.css from the small copy of styles.css: the same rules in the same order, every colour with a dark
// partner. So nothing is written twice: a new colour in styles.css gets its dark one by itself at the next release.
// How: every colour that changes becomes a variable (--d1, --d2 …). On the screen :root gives the dark values. A paper
// (PAPER: invoice, receipt, ID card …) and everything printed get the real values back, so papers are always white.
// What one colour becomes depends on its use: b = behind something, f = words and icons, l = lines and edges.
// public/styles.dark.css holds the few rules written by hand for the dark mode only; they come last.
import postcss from "postcss";

// the papers shown on the screen: they keep their own colours
export const PAPER = [".page", ".insx", ".idc-face", ".idc-pair", ".idc-sheet", ".lf-page", ".do-page"];
// small pictures (a store logo, a medal, a gold badge) keep their own colours, too
const PICTURE = /\.(?:store-logo|tb-gold|pf-mmedal|boss-crown|vip-box)\b/;
// colours with one fixed dark partner: the page itself lies darker than the cards on it
const FIXED = { "--eo-bg": "#0d1420" };

// ---------- colours (OKLCH: lightness as the eye sees it) ----------
const lin = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const gam = (c) => (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055);
function toLch([r, g, b]) {
  [r, g, b] = [r, g, b].map((v) => lin(v / 255));
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b), m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b), s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, Math.hypot(A, B), Math.atan2(B, A)];
}
function toRgb([L, C, h]) {
  for (let c = C; ; c -= 0.005) { // less colour until the screen can show it
    const A = Math.max(c, 0) * Math.cos(h), B = Math.max(c, 0) * Math.sin(h);
    const l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3, m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3, s = (L - 0.0894841775 * A - 1.291485548 * B) ** 3;
    const rgb = [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s];
    if (c <= 0 || rgb.every((v) => v > -0.0005 && v < 1.0005)) return rgb.map((v) => Math.round(255 * gam(Math.min(1, Math.max(0, v)))));
  }
}
const WORDS = { white: [255, 255, 255, 1], black: [0, 0, 0, 1], red: [255, 0, 0, 1] };
function read(t) {
  t = t.toLowerCase();
  if (WORDS[t]) return WORDS[t];
  if (t[0] === "#") { let h = t.slice(1); if (h.length < 6) h = [...h].map((x) => x + x).join(""); const n = h.match(/../g).map((x) => parseInt(x, 16)); return [n[0], n[1], n[2], n.length > 3 ? n[3] / 255 : 1]; }
  const n = t.match(/[\d.]+%?/g).map((x) => (x.endsWith("%") ? parseFloat(x) / 100 : +x));
  return [n[0], n[1], n[2], n[3] ?? 1];
}
const write = (rgb, a) => (a >= 1 ? "#" + rgb.map((v) => v.toString(16).padStart(2, "0")).join("") : `rgba(${rgb.join(",")},${+a.toFixed(3)})`);
const mix = (x, x0, x1, y0, y1) => y0 + (y1 - y0) * Math.min(1, Math.max(0, (x - x0) / (x1 - x0)));
const BLUE = 4.63; // the soft blue in the dark greys

// strong: a colour that is as good on a dark page (a blue button, a gold badge): it stays, and the words on it stay, too
const strong = ([r, g, b, a]) => { const [L, C] = toLch([r, g, b]); return a > 0.5 && (L < 0.66 || C > 0.115); };
export function dark(text, use) {
  const c = read(text), [L, C, h] = toLch(c), a = c[3], grey = C < 0.03;
  const out = (l, ch, hue = h, al = a) => write(toRgb([l, ch, hue]), al);
  if (use === "b") {
    if (a < 0.5 && L > 0.9) return text; // a thin white veil
    if (a < 0.5) return L < 0.45 && grey ? (a < 0.16 ? write([190, 210, 255], a * 1.3) : text) : out(Math.max(L, 0.62), C, h, Math.min(1, a * 1.5)); // a thin shade: light in place of dark
    if (strong(c)) return text;
    if (L > 0.993) return out(0.243, 0.027, BLUE); // white: a card
    return grey ? out(mix(L, 0.985, 0.7, 0.29, 0.43), 0.032, BLUE) : out(mix(L, 0.985, 0.7, 0.3, 0.42), Math.min(0.075, 0.03 + C * 0.6));
  }
  if (use === "f") {
    if (L > 0.74) return text;
    return grey || L < 0.33 ? out(mix(L, 0.15, 0.74, 0.95, 0.68), Math.min(C, 0.02), BLUE) : out(mix(L, 0.33, 0.74, 0.8, 0.76), Math.min(C, 0.125));
  }
  if (a < 0.5 && L < 0.5 && grey) return text; // a shadow
  if (a < 0.5 && L > 0.9) return write([255, 255, 255], a * 0.3);
  return grey || L > 0.8 ? out(mix(L, 1, 0.4, 0.35, 0.56), 0.035, grey ? BLUE : h) : out(mix(L, 0.3, 0.8, 0.6, 0.5), Math.min(C, 0.1));
}

// ---------- the stylesheet ----------
const COLOUR = /#(?:[0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3,4})\b|rgba?\([\d\s.,%/]+\)|(?<![\w-])(?:white|black|red)(?![\w-])/gi;
const useOf = (p) => (/^(background|background-color|background-image)$/.test(p) ? "b" : /^(color|fill|stroke|-webkit-text-fill-color|caret-color|text-decoration-color)$/.test(p) ? "f" : /^(border|outline)|^(box-shadow|scrollbar-color|column-rule)$/.test(p) ? "l" : "");
const outsideUrl = (v, fn) => v.split(/(url\((?:"[^"]*"|'[^']*'|[^)]*)\))/).map((x, i) => (i % 2 ? x : fn(x))).join("");

export function darkCss(small) {
  const root = postcss.parse(small), vars = new Map(), own = new Set();
  const screen = (n) => { for (let p = n.parent; p; p = p.parent) if (p.type === "atrule" && /\bprint\b/.test(p.params) && !/not print/.test(p.params)) return false; return true; };
  root.walkDecls(/^--/, (d) => { if (outsideUrl(d.value, (x) => x).match(COLOUR)) own.add(d.prop); });
  for (let more = true; more;) { more = false; root.walkDecls(/^--/, (d) => { if (!own.has(d.prop) && [...d.value.matchAll(/var\((--[\w-]+)/g)].some((m) => own.has(m[1]))) { own.add(d.prop); more = true; } }); }
  const first = {}; root.walkDecls(/^--/, (d) => { if (own.has(d.prop) && d.parent.selector === ":root") first[d.prop] = d.value; });
  root.walkDecls(/^--/, (d) => { if (own.has(d.prop)) first[d.prop] ??= d.value; });
  const swap = (v, use, fixed) => outsideUrl(v, (x) => x
    .replace(COLOUR, (t) => { const to = fixed || dark(t, use); if (to.toLowerCase() === t.toLowerCase()) return t; const k = t.toLowerCase() + use + (fixed || ""); if (!vars.has(k)) vars.set(k, { name: `--d${vars.size + 1}`, light: t, dark: to }); return `var(${vars.get(k).name})`; })
    .replace(/var\((--[\w-]+)/g, (t, n) => (own.has(n) && use !== "x" ? `var(${n}-${use}` : t)));
  // a box with a strong colour of its own keeps the words and the edge written for it
  const real = (v, n = 0) => (n > 4 ? v : v.replace(/var\((--[\w-]+)(?:,[^()]*)?\)/g, (t, k) => (first[k] ? real(first[k], n + 1) : t)));
  const keeps = (r) => { const bg = r.nodes.filter((d) => d.type === "decl" && /^background(-color|-image)?$/.test(d.prop)).pop(); if (!bg) return false;
    const c = outsideUrl(real(bg.value), (x) => x).replace(/url\([^)]*\)/g, "").match(COLOUR); return !!c && c.every((t) => strong(read(t))); };
  root.walkRules((r) => {
    if (!screen(r)) return;
    const pic = r.selectors.every((s) => PICTURE.test(s)), keep = pic || keeps(r);
    for (const d of [...r.nodes]) {
      if (d.type !== "decl") continue;
      if (d.prop.startsWith("--")) {
        if (!own.has(d.prop)) continue;
        for (const u of ["b", "f", "l"]) d.cloneBefore({ prop: `${d.prop}-${u}`, value: swap(d.value, u, r.selector === ":root" && u === "b" ? FIXED[d.prop] : "") });
        const c = real(d.value).match(COLOUR); // the name itself, for a style written in a page: light = behind, dark = words
        d.value = swap(d.value, c && toLch(read(c[0]))[0] > 0.75 ? "b" : "f");
        continue;
      }
      let u = useOf(d.prop);
      if (d.prop === "stroke" && /^#[0-9a-f]+$/i.test(d.value)) { const [L, C] = toLch(read(d.value)); if (L > 0.74 && L < 0.99 && C < 0.03) u = "l"; } // the thin lines of a chart
      if (u && !(keep && (pic || u !== "b"))) d.value = swap(d.value, u); // kept words: also their variable stays as written …
      else if (u) d.value = d.value.replace(/var\((--[\w-]+)/g, (t, n) => (own.has(n) ? `var(${n}-x` : t)); // … with the real colour
    }
  });
  // the real colours of the variables (…-x), for the words on a strong colour
  const real0 = postcss.parse(small);
  const at = []; real0.walkRules((r) => at.push(r)); let i = 0;
  root.walkRules((r) => { const o = at[i++]; o.each((d) => { if (d.type === "decl" && own.has(d.prop)) r.append({ prop: `${d.prop}-x`, value: d.value.replace(/var\((--[\w-]+)/g, (t, n) => (own.has(n) ? `var(${n}-x` : t)) }); }); });
  root.walk((n) => { n.raws.before = ""; n.raws.after = ""; if (n.type === "decl") n.raws.between = ":"; if (n.type === "rule") { n.raws.between = ""; n.raws.semicolon = false; } });
  const list = [...vars.values()], light = list.map((v) => `${v.name}:${v.light}`).join(";"), night = list.map((v) => `${v.name}:${v.dark}`).join(";");
  // a paper also gets the portal's own names again, as the boxes around it give them (a value is worked out where it is
  // written: on :root or on .modal it would be the dark one)
  const isOwn = (p) => own.has(p) || own.has(p.replace(/-[bflx]$/, "")), papers = PAPER.join(","), again = [];
  root.walkRules((r) => { if (!screen(r) || /::|eo-stamp/.test(r.selector) || PAPER.some((p) => r.selectors.some((s) => s.includes(p)))) return;
    const d = r.nodes.filter((x) => x.type === "decl" && isOwn(x.prop)).map((x) => `${x.prop}:${x.value}`);
    if (d.length) again.push(`${r.selector === ":root" ? `:is(${papers})` : `:is(${r.selector}) :is(${papers})`}{${d.join(";")}}`); });
  console.log(`dark stylesheet: ${list.length} colours with a dark partner`);
  return { head: `:root{${light}}@media screen{:root{color-scheme:dark;${night}}${papers}{color-scheme:light;${light}}${again.join("")}}`, body: root.toString() };
}
