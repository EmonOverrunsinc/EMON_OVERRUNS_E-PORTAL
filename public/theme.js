// 3.99.895: WHITE OR DARK MODE (EMON HASAN, 2027-01-01). The switch is in the profile (app.js). Each device keeps its
// own choice; without one it is white. This small file runs before the page is drawn, so a dark portal never flashes white.
// Dark mode is another stylesheet in the same place (tools/dark-css.mjs makes it); papers and printing stay white in it.
(() => {
  "use strict";
  const KEY = "eo.theme", root = document.documentElement, by = (id) => document.getElementById(id);
  const FILES = { white: [by("cssFirst").href, by("cssFull").href], dark: [by("darkFirst").href, by("darkFull").href] };
  let now = "white";
  try { if (localStorage.getItem(KEY) === "dark") now = "dark"; } catch (_) { /* no site data: white */ }
  const mark = () => {
    root.dataset.theme = now;
    const bar = document.querySelector("meta[name=theme-color]");
    if (bar) bar.content = now === "dark" ? "#16294f" : "#1d4fb0";
    try { window.EOAndroid?.darkMode?.(now === "dark"); } catch (_) { /* the Android app before 3.21 */ }
  };
  // the stylesheet of this mode in the place of the one that is there; the old one stays until the new one is in
  let turn = 0;
  const load = (href, id) => new Promise((done) => {
    const mine = ++turn, old = [...document.querySelectorAll("link.eo-css")], l = document.createElement("link");
    l.rel = "stylesheet"; l.className = "eo-css"; l.href = href;
    l.onload = () => { if (id) l.id = id; if (mine === turn) old.forEach((x) => x.remove()); else l.remove(); done(mine === turn ? true : null); };
    l.onerror = () => { l.remove(); done(mine === turn ? false : null); };
    (old[old.length - 1] || document.head.lastElementChild).after(l);
  });
  by("cssFirst").className = "eo-css";
  mark();
  if (now === "dark") {
    root.style.background = "#0d1420";
    root.style.visibility = "hidden"; // until the dark stylesheet is in (a moment: it is kept on the device)
    const show = () => { root.style.visibility = ""; };
    by("cssFull").href = FILES.dark[1];
    load(FILES.dark[0], "cssFirst").then(show);
    setTimeout(show, 4000);
  }
  window.EOTheme = {
    get: () => now,
    async set(mode) { // app.js calls it after the full stylesheet is in
      if (mode === now) return true;
      const was = now; now = mode; mark();
      const ok = await load(FILES[mode][1]);
      if (ok === null) return true; // pressed again meanwhile: the last press decides
      if (!ok) { now = was; mark(); return false; } // no internet: it stays as it was
      root.style.background = now === "dark" ? "#0d1420" : "";
      try { localStorage.setItem(KEY, now); } catch (_) { /* for this visit only */ }
      return true;
    }
  };
})();
