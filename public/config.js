// 3.99.716: no script is written inside the pages any more (public/_headers lets only the portal's own files run, so a
// script that somebody manages to put into a record cannot start). The address without www opens the one with www.
if (location.hostname === "emonoverruns.online" && !/^\/(delete-account|privacy)/.test(location.pathname)) location.replace("https://www.emonoverruns.online" + location.pathname + location.search + location.hash);
// Supabase connection. The publishable key is safe to ship in a browser;
// row-level security in the database decides what each user can see.
window.EMON_CONFIG = {
  // 2.2.1: the Supabase project EMON OVERRUNS in Singapore (ap-southeast-1), organization EMON HASAN
  supabaseUrl: "https://cvmqjerbbejvmzypbawi.supabase.co",
  supabaseKey: "sb_publishable_z7RMQOs1KiLuiAfOJvqFxA_k793EDQO",
  company: {
    name: "EMON OVERRUNS",
    // 2.2: the address is the city only, and no phone number is shown anywhere (screens, prints and PDFs)
    address: ["Pasay City, Metro Manila"],
    // 3.79: the tag line on the letterhead of the printed documents (3.80: no street address on documents, the city only)
    tagline: "Factory Branded Overruns | Est. 2023",
    email: "emonoverruns@gmail.com",
    director: "Emon Hasan, Managing Director",
    // every printed page carries a small QR of the website: scanning it opens this address
    website: "https://emonoverruns.online"
  }
};

// 3.99.706: STANDBY SERVER (tools/backup-server). EMON OVERRUNS keeps a full copy of the portal on its own Ubuntu PC.
// When the live server stops answering for 15 minutes, that PC switches itself on and says so at
// https://standby.emonoverruns.online/standby-status. The portal asks every minute; while the standby is on, the portal
// (and the apps, which open this site) save to the PC instead, with a banner. The PC is the only judge, so staff are never
// split between two servers. Only www.emonoverruns.online does this (not the PC's own copy, previews or localhost).
(function () {
  var C = window.EMON_CONFIG, HOST = "https://standby.emonoverruns.online", KEY = "eo-standby";
  if (location.hostname !== "www.emonoverruns.online") return;
  var was = null;
  try { was = JSON.parse(localStorage.getItem(KEY) || "null"); } catch (e) { was = null; }
  if (was && was.key) { C.supabaseUrl = HOST; C.supabaseKey = was.key; C.standby = was; }
  function check() {
    var ctl = window.AbortController ? new AbortController() : null;
    if (ctl) setTimeout(function () { ctl.abort(); }, 8000);
    fetch(HOST + "/standby-status", { cache: "no-store", signal: ctl ? ctl.signal : undefined })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (s) {
        if (!s) return; // the PC is off or has no internet: stay where we are
        var on = !!(s.active && typeof s.key === "string" && /^[\w.-]{20,}$/.test(s.key));
        try { if (on) localStorage.setItem(KEY, JSON.stringify({ key: s.key, since: s.since || "", copy: s.copy || "" })); else localStorage.removeItem(KEY); } catch (e) { /* private mode */ }
        if (on !== !!was || (on && was && was.key !== s.key)) location.reload();
      })
      .catch(function () { /* not reachable: stay where we are */ });
  }
  check();
  setInterval(check, 60000);
  if (!C.standby) return;
  // 3.99.712: the portal's own bottom line (User · Records · Currency) turns orange and says STANDBY SERVER, so nothing
  // covers it and no space is added. Screens without that line (sign in) get the same slim line on their own.
  var text = "STANDBY SERVER" + (C.standby.copy ? " \u00b7 DATA FROM " + C.standby.copy : "");
  function banner() {
    document.documentElement.classList.add("eo-standby");
    var st = document.createElement("style");
    st.textContent = "html.eo-standby .statusbar{background:#b45309!important;border-top:0!important;-webkit-backdrop-filter:none;backdrop-filter:none}" +
      "html.eo-standby .statusbar>span{display:none!important}" +
      "html.eo-standby .statusbar::after{content:" + JSON.stringify(text) + ";grid-column:1/-1;color:#fff;font:600 11px/18px system-ui,sans-serif;letter-spacing:.04em;text-align:center;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}" +
      "#eoStandby{position:fixed;left:0;right:0;bottom:0;z-index:2147483000;background:#b45309;color:#fff;font:600 10px/14px system-ui,sans-serif;letter-spacing:.04em;text-align:center;padding:0 8px env(safe-area-inset-bottom,0px);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;pointer-events:none}" +
      "html.eo-standby:has(.statusbar) #eoStandby{display:none}";
    document.head.appendChild(st);
    var b = document.createElement("div");
    b.id = "eoStandby";
    b.setAttribute("role", "status");
    b.textContent = text;
    document.body.appendChild(b);
  }
  if (document.body) banner(); else document.addEventListener("DOMContentLoaded", banner);
})();
