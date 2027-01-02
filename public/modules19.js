/* EMON OVERRUNS — EMPLOYEE LOCATION, MAP POINTS and PRIVATE FILES (3.99.540). Settings (the Director, behind the
   login password). Needs the database update 211 (place_pins, attendance_month, location_address_set).
   * #tracking            every employee: the work place and TODAY in working hours (AT WORK / NOT IN AREA / OFF DUTY), a map of all the work places
   * #tracking/<id>       one employee: the work place and its full address, the map (locked: zoom in / out only), the last
                          location with its full address and IP, and the location log (3.99.545: no attendance calendar)
   * #tracking/day/<day>  OPEN / CLOSE of a day: who pressed it, when, and the exact place on the map (day by day)
   * #tracking/logins/<day>  LOGIN HISTORY of a day (SQL 320): every login of everybody, EMON HASAN too; a press shows it on the map
   * #tracking/map        the MAP POINTS: every shop, company and office marked on the map (a point each)
   * #privatefiles        every file an employee, an applicant or a customer uploaded and the photos, with its own search
                          (these files are never shown by the search at the top) */
(function () {
  "use strict";
  const E = window.EO, V = window.EO_VIEWS;
  const { sb, esc, mdy, $, $$, isAdmin, toast, fail, ic, busy, fullName } = E;
  const safe = (q) => Promise.resolve(q).then((r) => (r && !r.error ? r.data || [] : []), () => []);
  const need211 = (er) => /place_pins|attendance_month|location_address_set|place_pin|PGRST20[25]|schema cache|does not exist/i.test(String(er?.message || er || ""));
  const SQL211 = `<div class="empty">Server update 211 is missing.</div>`;
  const up = (t) => String(t || "").toUpperCase();
  const dist = (a, b) => { const R = 6371000, r = (x) => (x * Math.PI) / 180, dLa = r(b.lat - a.lat), dLo = r(b.lng - a.lng);
    return 2 * R * Math.asin(Math.sqrt(Math.sin(dLa / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(dLo / 2) ** 2)); };
  const initials = (n) => String(n || "?").split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join("").toUpperCase();
  const offName = E.officeText;

  // ---------- the map (Leaflet, loaded once when a map is shown) ----------
  let leafP = null;
  const leaflet = () => leafP || (leafP = new Promise((ok, no) => {
    if (window.L) return ok(window.L);
    const css = document.createElement("link"); css.rel = "stylesheet"; css.href = "vendor/leaflet/leaflet.css"; document.head.appendChild(css);
    const s = document.createElement("script"); s.src = "vendor/leaflet/leaflet.js"; s.onload = () => ok(window.L); s.onerror = () => { leafP = null; no(new Error("The map could not load.")); };
    document.head.appendChild(s);
  }));
  // a map (street map); locked = no moving, zoom in / out only
  async function makeMap(el, { lock = true, center = [14.5378, 121.0014], zoom = 15 } = {}) {
    const L = await leaflet();
    if (!el.isConnected) return null;
    const z = lock ? "center" : true;
    const map = L.map(el, { dragging: !lock, touchZoom: z, scrollWheelZoom: z, doubleClickZoom: z, boxZoom: false, keyboard: !lock, tap: false, zoomControl: true, attributionControl: true }).setView(center, zoom);
    // 3.99.579: the plain street map only (no satellite)
    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", { maxNativeZoom: 19, maxZoom: 20 }).addTo(map);
    map.attributionControl.setPrefix(false).addAttribution("Map © OpenStreetMap");
    setTimeout(() => map.invalidateSize(), 60);
    return { L, map };
  }
  // 3.99.579: every point in view with room around (one point: a close street view); redone when the map box changes size
  function fitAll(L, map, pts, max = 17) {
    if (!pts.length) return;
    const go = () => { map.invalidateSize(); if (pts.length === 1) map.setView(pts[0], Math.min(max, 16)); else map.fitBounds(L.latLngBounds(pts), { padding: [46, 46], maxZoom: max }); };
    go(); setTimeout(go, 250);
  }
  // two work places close together: the second name goes above its point, so the names never cover each other
  function spread(map, marks) {
    const run = () => { const seen = [];
      marks.forEach((mk) => { const el = mk.getElement()?.querySelector(".trk-pin"); if (!el) return;
        const pt = map.latLngToContainerPoint(mk.getLatLng()), near = seen.some((q) => Math.abs(q.x - pt.x) < 90 && Math.abs(q.y - pt.y) < 40);
        el.classList.toggle("lbl-up", near); seen.push(pt); }); };
    map.on("zoomend moveend", run); setTimeout(run, 300); run();
  }
  const pinIcon = (L, kind, label, cls = "") => L.divIcon({ className: "", iconSize: [0, 0], html: `<div class="trk-pin ${esc(kind)} ${cls}"><span>${ic(kind === "office" ? "warehouse" : "building")}</span><b>${esc(label)}</b></div>` });
  const meIcon = (L, label, cls = "") => L.divIcon({ className: "", iconSize: [0, 0], html: `<div class="trk-me ${cls}"><i></i>${label ? `<b>${esc(label)}</b>` : ""}</div>` });

  // ---------- the full address of a point (OpenStreetMap Nominatim: one look-up a second, kept) ----------
  const geoCache = new Map(); let geoQ = Promise.resolve();
  const partsOf = (a = {}) => ({
    street: [a.house_number, a.road || a.pedestrian || a.footway].filter(Boolean).join(" "),
    brgy: a.quarter || a.suburb || a.neighbourhood || a.village || a.hamlet || "",
    city: a.city || a.town || a.municipality || a.city_district || "",
    province: a.state || a.province || a.region || a.county || "",
    zip: a.postcode || "", country: a.country || "" });
  const lineOf = (p) => up([p.street, p.brgy, p.city, p.province, p.zip, p.country].filter(Boolean).join(", "));
  function geocode(lat, lng) {
    const k = `${(+lat).toFixed(5)},${(+lng).toFixed(5)}`;
    if (geoCache.has(k)) return geoCache.get(k);
    const p = (geoQ = geoQ.then(() => new Promise((r) => setTimeout(r, 1100))).then(async () => {
      try {
        const r = await fetch(`https://nominatim.openstreetmap.org/reverse?format=jsonv2&addressdetails=1&zoom=18&lat=${lat}&lon=${lng}`, { headers: { "Accept-Language": "en" } });
        const j = await r.json(), parts = partsOf(j.address || {});
        return { parts, line: lineOf(parts) || up(j.display_name || "") };
      } catch (_) { return { parts: {}, line: "" }; }
    }));
    geoCache.set(k, p);
    return p;
  }
  async function search(q) {
    const r = await fetch(`https://nominatim.openstreetmap.org/search?format=jsonv2&addressdetails=1&limit=6&countrycodes=ph,bd&q=${encodeURIComponent(q)}`, { headers: { "Accept-Language": "en" } });
    return (await r.json()).map((x) => ({ lat: +x.lat, lng: +x.lon, line: lineOf(partsOf(x.address || {})) || up(x.display_name) }));
  }
  const addrBoxes = (p = {}) => `<div class="trk-addr">${[["Street", p.street], ["Barangay", p.brgy], ["City", p.city], ["Province", p.province], ["ZIP Code", p.zip], ["Country", p.country]]
    .map(([l, v]) => `<div><small>${l}</small><b>${esc(up(v) || "—")}</b></div>`).join("")}</div>`;

  // ---------- the places (shops, companies, offices) and their map points ----------
  async function places() {
    const from = new Date(Date.now() - 16 * 864e5).toISOString().slice(0, 10);
    const [outs, pins, over, office] = await Promise.all([safe(sb.from("outlets").select("*").eq("status", "active").order("code")), sb.from("place_pins").select("*"),
      safe(sb.from("outlet_day_hours").select("outlet_id, day, opens, closes").gte("day", from)), officeHours()]); // 3.99.579: stores and offices only (no companies)
    if (pins.error) throw pins.error;
    const pin = new Map((pins.data || []).map((p) => [p.key, p]));
    const list = [...outs.map((o) => ({ kind: "outlet", ref: o.id, name: o.code, sub: o.name !== o.code ? o.name : "", address: o.address })),
      { kind: "office", ref: null, name: "REGIONAL OFFICE MANILA", sub: "", address: "" }];
    list.forEach((p) => { p.key = `${p.kind}:${p.ref || up(p.name)}`; p.pin = pin.get(p.key) || null; });
    const H = { outlets: new Map(outs.map((o) => [o.id, o])), over: new Map(over.map((h) => [`${h.outlet_id}|${String(h.day).slice(0, 10)}`, h])), office };
    return { list, pins: pins.data || [], H };
  }
  const pinOfPlace = (pl, pins) => (!pl || pl.kind === "company" ? null : pins.find((p) => p.key === `${pl.kind}:${pl.id || up(pl.name)}`) || null);
  // ---------- 3.99.581: WORKING HOURS: only the locations in working hours count ----------
  // a store: its opening / closing time (today's changed hours first); an office: its office hours (office page). 30 minutes before
  // opening and after closing count too. Outside that time nothing is checked (OFF DUTY, never "away").
  const GRACE = 30, STORE_HRS = ["9:00 AM", "10:00 PM"];
  const minOf = (v) => { const t = String(v || "").toUpperCase().replace(/\./g, "").trim(), m = /^(\d{1,2})(?::(\d{2}))?\s*(AM|PM)?$/.exec(t); if (!m) return null;
    let h = +m[1]; const mi = +(m[2] || 0); if (m[3] === "PM" && h < 12) h += 12; if (m[3] === "AM" && h === 12) h = 0; return h > 23 || mi > 59 ? null : h * 60 + mi; };
  const TZ = "Asia/Manila"; // SQL 270: every place is in Manila
  const localOf = (at, tz) => { const g = {}; new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
    .formatToParts(new Date(at)).forEach((x) => (g[x.type] = x.value)); return { day: `${g.year}-${g.month}-${g.day}`, min: (+g.hour % 24) * 60 + +g.minute }; };
  const clock = (m) => `${Math.floor(m / 60) % 12 || 12}:${String(m % 60).padStart(2, "0")} ${Math.floor(m / 60) % 24 < 12 ? "AM" : "PM"}`;
  function hoursOn(pl, day, H) {
    let op, cl;
    if (pl?.kind === "outlet") { const o = H.outlets.get(pl.id), ov = H.over.get(`${pl.id}|${day}`); op = minOf(ov?.opens || o?.opens); cl = minOf(ov?.closes || o?.closes); }
    else if (pl) { const oh = H.office || {}; op = minOf(oh.opens); cl = minOf(oh.closes); } // 3.99.583: the office hours set on the office page
    if (op == null || cl == null) [op, cl] = (pl?.kind === "outlet" ? STORE_HRS : DEF_OFFICE).map(minOf);
    return { op, cl };
  }
  const within = (min, h) => (h.cl > h.op ? min >= h.op - GRACE && min <= h.cl + GRACE : min >= h.op - GRACE || min <= h.cl + GRACE);
  const onDuty = (l, pl, H) => { if (l.status !== "allowed" || l.lat == null) return false; const t = localOf(l.at, TZ); return within(t.min, hoursOn(pl, t.day, H)); };
  const near = (l, pin) => dist(l, pin) <= pin.radius_m + Math.min(+l.accuracy_m || 0, 100);
  // today: AT WORK (found near the work place in working hours) · NOT IN AREA · NOT SEEN YET · OFF DUTY (outside working hours)
  // working hours in this phone's / computer's time
  const hrsText = (day, h) => `${showAt(day, h.op)} – ${showAt(day, h.cl)}`;
  function today(locs, pl, pin, H) {
    if (!pl) return { k: "none", t: "NO WORKPLACE" };
    if (!pin) return { k: "nopin", t: "NO MAP POINT" };
    const tz = TZ, now = localOf(new Date(), tz), h = hoursOn(pl, now.day, H), hrs = hrsText(now.day, h);
    const pts = locs.filter((l) => onDuty(l, pl, H) && localOf(l.at, tz).day === now.day);
    const inA = pts.filter((l) => near(l, pin)).sort((a, b) => String(a.at).localeCompare(String(b.at)));
    if (inA.length) return { k: "ok", t: "AT WORK", hrs, first: inA[0].at, last: inA[inA.length - 1].at };
    if (pts.length) return { k: "away", t: "NOT IN AREA", hrs };
    return within(now.min, h) ? { k: "none", t: "NOT SEEN YET", hrs } : { k: "offduty", t: "OFF DUTY", hrs };
  }
  // ---------- 3.99.583: OFFICE HOURS, kept in the office's own time and shown in the time of this phone / computer ----------
  const TZ_MIN = 480, DEF_OFFICE = ["08:00", "18:00"]; // Manila: minutes from UTC
  const sameTz = () => new Date().getTimezoneOffset() === -TZ_MIN;
  // a time of a place (that day, minutes after midnight there) in this phone's / computer's time
  const showAt = (day, min) => { const [y, m, d] = day.split("-").map(Number); return new Date(Date.UTC(y, m - 1, d) + (min - TZ_MIN) * 6e4).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }); };
  const timeAt = (at) => new Date(at).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
  // 3.99.603: the LAST LOCATION of an employee: the newest point with a place on the map, and when (date and time)
  const seenAt = (at) => `${new Date(at).toLocaleDateString("en-US", { month: "short", day: "2-digit", year: "numeric" }).replace(",", "").toUpperCase()} · ${timeAt(at)}`;
  const lastPoint = (ls) => (ls || []).find((l) => l.lat != null && l.lng != null) || null;
  const shortName = (e) => up([e.first_name, (e.last_name || "").slice(0, 1) + (e.last_name ? "." : "")].filter(Boolean).join(" "));
  let offP = null;
  const officeHours = () => offP || (offP = Promise.resolve(sb.from("office_hours").select("*")).then((r) => r.data || [], () => []).then((rows) => {
    const [opens, closes] = DEF_OFFICE; return rows.find((h) => h.office === "MANILA") || { office: "MANILA", opens, closes, dflt: true }; }));
  const openNow = (min, op, cl) => (cl > op ? min >= op && min < cl : min >= op || min < cl);
  // the office page: OFFICE HOURS (in my time; the office's own time under it when it is not the same), the time there
  // now and OPEN / CLOSED; the Director changes them (in the office's own time)
  E.officeHoursBox = async (el) => {
    if (!el) return;
    const draw = async () => {
      const h = await officeHours(); if (!el.isConnected) return;
      const now = localOf(new Date(), TZ), op = minOf(h.opens), cl = minOf(h.closes), on = openNow(now.min, op, cl), same = sameTz();
      // 3.99.622: one tidy row: clock, the hours, the time there now (OPEN / CLOSED), a small Edit button
      const nowT = new Date().toLocaleTimeString("en-US", { timeZone: TZ, hour: "numeric", minute: "2-digit" });
      el.innerHTML = `<span class="oh-ic">${ic("clock")}</span>
        <div class="oh-m"><small>OFFICE HOURS</small><b>${esc(showAt(now.day, op))} – ${esc(showAt(now.day, cl))}</b>
          ${same ? "" : `<em>MANILA TIME ${esc(clock(op))} – ${esc(clock(cl))}</em>`}</div>
        ${isAdmin() ? `<button type="button" class="btn small ico oh-edit" data-oh title="Edit hours" aria-label="Edit office hours">${ic("edit")}</button>` : ""}
        <div class="oh-now ${on ? "on" : ""}"><i></i><span>NOW IN MANILA <b>${esc(nowT)}</b></span><em>${on ? "OPEN" : "CLOSED"}</em></div>`;
      el.hidden = false;
      const b = $("[data-oh]", el); if (b) b.onclick = () => edit(h);
    };
    const edit = (h) => {
      const m = E.modal(`Office Hours · MANILA OFFICE`, `<div class="fields"><p class="muted" style="margin:0 0 6px">Manila time</p>
          <label for="ohO">Opens</label><input type="time" id="ohO" value="${esc(h.opens)}"><label for="ohC">Closes</label><input type="time" id="ohC" value="${esc(h.closes)}"></div>`,
        `<button type="button" class="btn" data-x>Cancel</button><button type="button" class="btn primary" data-s>${ic("check")} Save Hours</button>`);
      $("[data-x]", m.el).onclick = () => m.close();
      $("[data-s]", m.el).onclick = async (ev) => {
        const sv = ev.currentTarget; sv.disabled = true;
        const { error } = await sb.rpc("office_hours_set", { p_office: "MANILA", p_opens: $("#ohO", m.el).value, p_closes: $("#ohC", m.el).value });
        sv.disabled = false;
        if (error) return fail(error, /office_hours|schema cache|PGRST20[25]/i.test(error.message || "") ? "Server update 222 is missing" : "Could not save the hours");
        offP = null; m.close(); toast("Office hours saved."); draw();
      };
    };
    await draw();
    const t = setInterval(() => (el.isConnected ? draw() : clearInterval(t)), 60000);
  };
  const chip = (c) => `<span class="trk-chip ${c.k}">${c.k === "ok" ? ic("check") : ""}${esc(c.t)}</span>`;

  const nav = (on) => `<nav class="subnav reg-nav trk-nav" aria-label="Location sections">${[["tracking", "pin", "Locations"], ["tracking/logins", "lock", "Login History"], ["tracking/day", "clock", "Opening Times"], ["tracking/map", "building", "Mark Places"], ["privatefiles", "lock", "Private Files"]]
    .map(([k, i, l]) => `<a href="#${k}" class="${k === on ? "on" : ""}">${ic(i)} ${l}</a>`).join("")}<a href="#settings" class="trk-back">${ic("gear")} Settings</a></nav>`;

  V.tracking = async (arg, extra) => {
    if (!E.S.mainDirector) /* 3.99.635: EMON HASAN only */ { location.hash = "dashboard"; return; }
    if (arg === "map") return mapPoints();
    if (arg === "day") return dayPresses(extra);
    if (arg === "logins") return loginDays(extra);
    if (arg) return person(arg);
    return people();
  };

  // ======================================================================
  // EVERY EMPLOYEE: the map of all the places with each employee's last location, then a card per employee
  // ======================================================================
  async function people() {
    E.shell("settings", "Locations", `${nav("tracking")}<section class="box trk-box"><div class="trk-map trk-home" id="tkMap"></div><div class="trk-places" id="tkPlaces"></div><div class="trk-maptools"><button type="button" class="btn small" id="tkMe">${ic("pin")} My Location</button><span class="muted" id="tkMeTxt"></span></div></section>
      <div class="trk-search"><span>${ic("search")}</span><input type="search" id="tkQ" placeholder="Search employee, place, IP" aria-label="Search employees"></div><div id="tkList">${busy()}</div>`);
    const here = E.stillHere();
    let P; try { P = await places(); } catch (er) { if (!here()) return; $("#tkList").innerHTML = need211(er) ? SQL211 : `<div class="empty">${esc(er.message || er)}</div>`; $("#tkMap").parentNode.hidden = true; return; }
    const emps = (await safe(sb.from("employees").select("id, first_name, last_name, employee_no, position, photo_path, profile_id, status").order("first_name"))).filter((e) => e.status !== "terminated");
    const [locs, plc, photos] = await Promise.all([safe(E.allRows(() => sb.from("employee_locations").select("id, profile_id, at, lat, lng, accuracy_m, status, device, ip_address").order("at", { ascending: false }), 1000, 3000)),
      Promise.all(emps.map((e) => Promise.resolve(sb.rpc("employee_place", { p_employee: e.id })).then((r) => r.data || null, () => null))),
      E.signedMap(emps.map((e) => e.photo_path).filter(Boolean)).catch(() => new Map())]);
    if (!here()) return;
    const byP = new Map(); locs.forEach((l) => { if (!byP.has(l.profile_id)) byP.set(l.profile_id, []); byP.get(l.profile_id).push(l); });
    const rows = emps.map((e, i) => { const pl = plc[i], pin = pinOfPlace(pl, P.pins), mine = byP.get(e.profile_id) || [];
      return { e, pl, pin, pt: mine[0] || null, last: lastPoint(mine), c: today(mine, pl, pin, P.H), photo: e.photo_path ? photos.get(e.photo_path) : "" }; })
      .filter((r) => r.pl?.kind !== "company"); // 3.99.583: a company is a vendor, not our work place: not shown
    const tmOf = (r, at) => timeAt(at);
    const draw = () => {
      const q = up($("#tkQ").value.trim());
      const list = rows.filter((r) => E.finds([fullName(r.e), r.e.employee_no, r.pl?.name, r.pl?.code, r.pt?.ip_address], q));
      $("#tkList").innerHTML = list.length ? `<div class="trk-cards">${list.map((r) => `<a class="trk-card" href="#tracking/${esc(r.e.id)}">
          <span class="trk-ph">${r.photo ? `<img src="${esc(r.photo)}" alt="">` : esc(initials(fullName(r.e)))}</span>
          <span class="trk-cb"><b>${esc(up(fullName(r.e)))}</b><small>${esc(r.e.employee_no || "")}${E.posOf(r.e) ? ` · ${esc(up(E.posOf(r.e)))}` : ""}</small>
            <span class="trk-pl">${ic(r.pl?.kind === "office" ? "warehouse" : "building")} ${esc(up(offName(r.pl?.code || r.pl?.name)) || "NO WORKPLACE")}</span>
            <span class="trk-row">${chip(r.c)}<em>${r.c.first ? `IN AREA ${esc(tmOf(r, r.c.first))}${r.c.last !== r.c.first ? ` – ${esc(tmOf(r, r.c.last))}` : ""}` : r.c.hrs ? `HOURS ${esc(r.c.hrs)}` : ""}</em></span>
            <span class="trk-seen">${ic("pin")} ${r.last ? `LAST LOCATION ${esc(seenAt(r.last.at))}` : "NO LOCATION YET"}</span></span>${ic("next")}</a>`).join("")}</div>`
        : `<div class="empty">No employee matches.</div>`;
      E.setRecords?.(`Employees: ${list.length}`);
    };
    $("#tkQ").oninput = draw; draw();
    // the map: every place with its circle, every employee's last location
    const mm = await makeMap($("#tkMap"), { lock: false }).catch(() => null);
    if (!mm) { $("#tkMap").innerHTML = `<div class="empty">The map could not load.</div>`; return; }
    const { L, map } = mm, pts = [], marks = [], marked = P.list.filter((p) => p.pin);
    marked.forEach((p) => { const ll = [p.pin.lat, p.pin.lng]; pts.push(ll);
      marks.push(L.marker(ll, { icon: pinIcon(L, p.kind, offName(p.name)), zIndexOffset: 500 }).addTo(map)); });
    const ppl = rows.filter((r) => r.last);
    ppl.forEach((r) => { const ll = [r.last.lat, r.last.lng]; pts.push(ll);
      const m = L.marker(ll, { icon: meIcon(L, shortName(r.e), r.c.k === "ok" ? "ok" : r.c.k === "away" ? "away" : "") , zIndexOffset: 800 }).addTo(map);
      m.bindPopup(`<div class="trk-pop"><b>${esc(up(fullName(r.e)))}</b><small>${esc(seenAt(r.last.at))}${r.last.accuracy_m ? ` · within ${esc(String(r.last.accuracy_m))} m` : ""}</small><span class="trk-pop-a">Finding the address…</span><a href="#tracking/${esc(r.e.id)}">Open</a></div>`);
      m.on("popupopen", (ev) => geocode(ll[0], ll[1]).then((g) => { const a = ev.popup.getElement()?.querySelector(".trk-pop-a"); if (a) a.textContent = g.line || `${ll[0].toFixed(5)}, ${ll[1].toFixed(5)}`; })); });
    fitAll(L, map, pts); spread(map, marks);
    // 3.99.579: every work place under the map (with its people): a tap shows it on the map; "All" fits them all again
    const many = (p) => rows.filter((r) => r.pin && r.pin.key === p.pin.key).length, atWork = (p) => rows.filter((r) => r.pin && r.pin.key === p.pin.key && r.c.k === "ok").length;
    $("#tkPlaces").innerHTML = marked.length || ppl.length ? `<button type="button" class="trk-place on" data-all>${ic("pin")} All <b>${marked.length + ppl.length}</b></button>${ppl.length ? `<button type="button" class="trk-place ppl" data-ppl>${ic("user")} Employees <b>${ppl.length}</b></button>` : ""}${marked.map((p, i) => `<button type="button" class="trk-place ${p.kind}" data-p="${i}">${ic(p.kind === "office" ? "warehouse" : "building")} ${esc(up(offName(p.name)))} <b>${atWork(p)}/${many(p)}</b></button>`).join("")}`
      : `<span class="muted">No workplace is marked yet. <a href="#tracking/map">Mark them on Mark Places</a></span>`;
    $$("#tkPlaces button").forEach((b) => (b.onclick = () => { $$("#tkPlaces button").forEach((x) => x.classList.toggle("on", x === b));
      if (b.dataset.all != null) fitAll(L, map, pts); else if (b.dataset.ppl != null) fitAll(L, map, ppl.map((r) => [r.last.lat, r.last.lng])); else { const p = marked[+b.dataset.p]; map.setView([p.pin.lat, p.pin.lng], 17); } }));
    $("#tkMe").onclick = () => myLocation(L, map, $("#tkMeTxt"));
  }
  function myLocation(L, map, txt) {
    if (!navigator.geolocation) return toast("This device cannot share its location.", true);
    txt.textContent = "Finding you…";
    navigator.geolocation.getCurrentPosition((p) => {
      const ll = [p.coords.latitude, p.coords.longitude];
      L.marker(ll, { icon: meIcon(L, "YOU", "you") }).addTo(map); map.setView(ll, Math.max(map.getZoom(), 17));
      txt.textContent = `Within ${Math.round(p.coords.accuracy)} m`;
      geocode(ll[0], ll[1]).then((g) => { if (g.line) txt.textContent = `${g.line} · within ${Math.round(p.coords.accuracy)} m`; });
    }, () => { txt.textContent = "Location not allowed on this device."; }, { enableHighAccuracy: true, timeout: 15000 });
  }

  // ======================================================================
  // SQL 270: OPEN / CLOSE, DAY BY DAY: who pressed Open (the office) and Open / Closed Now (the stores), when and exactly where
  // ======================================================================
  // a page of one day (page: tracking/day or tracking/logins): the day before, the day, the next day, the map and the list
  function dayPage(page, day, more = "") {
    const now = localOf(new Date(), TZ).day; // the day in Manila
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day || "") || day > now) day = now;
    const step = (n) => new Date(Date.parse(day + "T00:00:00Z") + n * 864e5).toISOString().slice(0, 10);
    const word = day === now ? "TODAY" : step(1) === now ? "YESTERDAY" : new Date(day + "T00:00:00Z").toLocaleDateString("en-US", { timeZone: "UTC", weekday: "long" }).toUpperCase();
    E.shell("settings", "Locations", `${nav(page)}
      <div class="tkd-nav"><a class="btn" href="#${page}/${step(-1)}" aria-label="The day before">${ic("back")}</a>
        <label class="tkd-day"><small>${esc(word)}</small><b>${esc(mdy(day))}</b><input type="date" id="tkdDay" value="${day}" max="${now}" aria-label="Choose the day"></label>
        <a class="btn${day === now ? " off" : ""}" ${day === now ? 'aria-disabled="true"' : `href="#${page}/${step(1)}"`} aria-label="The next day">${ic("next")}</a></div>${more}
      <section class="box trk-box" id="tkdBox" hidden><div class="trk-map" id="tkdMap"></div></section><div id="tkdList">${busy()}</div>`);
    $("#tkdDay").onchange = (e) => { if (e.target.value) location.hash = `${page}/${e.target.value}`; };
    return { day, next: step(1) };
  }
  async function dayPresses(arg) {
    const { day } = dayPage("tracking/day", arg, `<div class="btnrow log-row">${E.logBtn("tkdPrint")}</div>`), here = E.stillHere();
    const [{ data, error }, pins] = await Promise.all([sb.from("place_checks").select("*").eq("day", day).order("at"), safe(sb.from("place_pins").select("*"))]);
    if (!here()) return;
    if (error) { $("#tkdList").innerHTML = /place_checks|does not exist|schema cache|PGRST205/i.test(`${error.message} ${error.code}`) ? `<div class="empty">Server update 270 is missing.</div>` : `<div class="empty">${esc(E.whyText(error))}</div>`; return; }
    const rows = data || [], at = (r) => new Date(r.at).toLocaleTimeString("en-US", { timeZone: TZ, hour: "numeric", minute: "2-digit" });
    E.setRecords?.(`Presses: ${rows.length}`);
    $("#tkdPrint").onclick = () => E.printLog("Opening Times", mdy(day), rows, (r) => ({ at: r.at, by: r.person_name, area: `place_checks.${r.action}`, say: r.place_name, vals: { lat: r.lat, lng: r.lng, accuracy_m: r.accuracy_m, distance_m: r.distance_m } }));
    $("#tkdList").innerHTML = rows.length ? `<div class="tkd-list">${rows.map((r, i) => `<button type="button" class="tkd-row ${r.action}" data-i="${i}"><span class="tkd-n">${i + 1}</span>
        <span class="tkd-m"><b>${esc(r.person_name)}</b><small>${esc(up(r.place_name))}${r.distance_m != null ? ` · ${esc(String(r.distance_m))} m from its point` : ""}</small><em data-ad="${i}">Finding the address…</em></span>
        <span class="tkd-t"><b>${esc(at(r))}</b><small>${r.action === "open" ? "OPEN" : "CLOSED"}</small></span></button>`).join("")}</div>`
      : `<div class="empty">No one pressed Open or Closed on this day.</div>`;
    if (!rows.length) return;
    rows.forEach((r, i) => geocode(r.lat, r.lng).then((g) => { const el = $(`[data-ad="${i}"]`); if (here() && el) el.textContent = g.line || `${r.lat.toFixed(5)}, ${r.lng.toFixed(5)}`; }));
    $("#tkdBox").hidden = false;
    const mm = await makeMap($("#tkdMap"), { lock: false }).catch(() => null);
    if (!mm) { if (here()) $("#tkdMap").innerHTML = `<div class="empty">The map could not load.</div>`; return; }
    const { L, map } = mm, used = new Set(rows.map((r) => r.place_key));
    pins.filter((p) => used.has(p.key)).forEach((p) => { L.circle([p.lat, p.lng], { radius: p.radius_m, color: "#1d4fb0", weight: 1, fillOpacity: 0.08 }).addTo(map); L.marker([p.lat, p.lng], { icon: pinIcon(L, p.kind, offName(p.name)) }).addTo(map); });
    rows.forEach((r, i) => L.marker([r.lat, r.lng], { icon: meIcon(L, `${i + 1} · ${r.person_name.split(" ")[0]} ${at(r)}`, r.action === "open" ? "ok" : "away"), zIndexOffset: 800 }).addTo(map));
    fitAll(L, map, rows.map((r) => [r.lat, r.lng]));
    $$("#tkdList [data-i]").forEach((b) => (b.onclick = () => { const r = rows[+b.dataset.i]; map.setView([r.lat, r.lng], 18); $("#tkdBox").scrollIntoView({ behavior: "smooth", block: "start" }); }));
  }

  // ======================================================================
  // SQL 320: LOGIN HISTORY, DAY BY DAY: every login of everybody (EMON HASAN too) and where it was. The exact place is the
  // phone's GPS point of that moment; without one the city of the IP address is shown as a wide circle: about there, not exact.
  // ======================================================================
  const cityCache = new Map();
  function cityPoint(country, place) {
    const k = `${country}|${place}`;
    if (!cityCache.has(k)) cityCache.set(k, (geoQ = geoQ.then(() => new Promise((r) => setTimeout(r, 1100))).then(async () => {
      try { const r = await fetch(`https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&countrycodes=${encodeURIComponent(country.toLowerCase())}&q=${encodeURIComponent(place)}`, { headers: { "Accept-Language": "en" } });
        const x = (await r.json())[0]; return x ? { lat: +x.lat, lng: +x.lon, about: true } : null; } catch (_) { return null; }
    })));
    return cityCache.get(k);
  }
  async function loginDays(arg) {
    const { day, next } = dayPage("tracking/logins", arg, `<div class="trk-search"><span>${ic("search")}</span><input type="search" id="tkdQ" placeholder="Search name, IP, place, device" aria-label="Search logins"></div><div class="wh-bar" id="whBar"><button type="button" class="btn" id="whOpen">${ic("lock")} Open Work History</button><small class="muted">Hours used and records saved</small></div><div class="btnrow log-row">${E.logBtn("tkdPrint")}</div>`), here = E.stillHere();
    const from = new Date(`${day}T00:00:00+08:00`), to = new Date(`${next}T00:00:00+08:00`), wide = (t, m) => new Date(+t + m * 6e4).toISOString();
    const [lg, gps] = await Promise.all([E.allRows(() => sb.from("login_log").select("*").neq("event", "started").gte("at", from.toISOString()).lt("at", to.toISOString()).order("id", { ascending: false }), 1000, 2000),
      safe(E.allRows(() => sb.from("employee_locations").select("id, profile_id, at, lat, lng, accuracy_m, ip_address").eq("status", "allowed").gte("at", wide(from, -5)).lt("at", wide(to, 15)).order("at"), 1000, 5000))]);
    if (!here()) return;
    if (lg.error) { $("#tkdList").innerHTML = `<div class="empty">Server update 320 is missing.</div>`; return; }
    // the GPS point of a login: the nearest one of the person from 2 minutes before to 10 after; never for a stopped or a
    // wrong one (the person's own phone is somewhere else); EMON HASAN has more devices: only from the same IP address
    const pointOf = (x) => { if (x.suspicious || !x.user_id) return null;
      return gps.filter((g) => g.lat != null && g.profile_id === x.user_id && (x.user_id !== E.S.profile.id || g.ip_address === x.ip)).map((g) => ({ g, d: new Date(g.at) - new Date(x.at) }))
        .filter((o) => o.d > -12e4 && o.d < 6e5).sort((a, b) => (b.g.ip_address === x.ip) - (a.g.ip_address === x.ip) || Math.abs(a.d) - Math.abs(b.d))[0]?.g || null; }; // SQL 322: a person can have more devices: the one with the same IP first
    const rows = (lg.data || []).map((x) => ({ x, pt: pointOf(x) })), at = (x) => new Date(x.at).toLocaleTimeString("en-US", { timeZone: TZ, hour: "numeric", minute: "2-digit" });
    const cityOf = (x) => [x.place, x.country].filter(Boolean).join(", ");
    // SQL 321: the secret work history of the day: the hours, the pages and the records of each login
    let work = null;
    const hrs = (s) => (s < 60 ? "UNDER 1 MIN" : `${s >= 3600 ? `${Math.floor(s / 3600)} HR ` : ""}${Math.floor((s % 3600) / 60)} MIN`), many = (n, w) => `${n} ${w}${n === 1 ? "" : "S"}`;
    const actsOf = (t) => work.acts.filter((a) => a.session === t.session && a.user === t.user), recs = (t) => many(actsOf(t).reduce((n, a) => n + a.n, 0), "RECORD");
    const workLine = (x) => {
      const t = work && x.event === "signed_in" && work.times.find((w) => w.session === x.session_id);
      return t ? `<span class="wh-line">${ic("clock")} ${hrs(t.seconds)} IN USE · ${recs(t)}</span>` : "";
    };
    const workWin = (t) => {
      const acts = actsOf(t), pages = Object.entries(t.pages || {}).sort((a, b) => b[1] - a[1]), nice = (k) => up(String(k).replace(/_/g, " "));
      const m = E.modal(`Work History · ${t.name || ""}`, `<div class="wh-top"><span><small>IN USE</small><b>${hrs(t.seconds)}</b></span><span><small>FROM</small><b>${esc(at({ at: t.from }))}</b></span><span><small>TO</small><b>${esc(at({ at: t.to }))}</b></span></div>
        ${pages.length ? `<h4 class="doc-h">Pages Opened</h4><div class="wh-pages">${pages.map(([k, n]) => `<span>${esc(nice(k))} <b>${esc(String(n))}</b></span>`).join("")}</div>` : ""}
        <h4 class="doc-h">Records</h4><div class="lr-list">${acts.length ? acts.map((a) => `<div class="lr-row ${a.action === "deleted" ? "bad" : ""}"><b>${a.ref ? `<span class="wh-ref">${esc(a.ref)}</span> ` : ""}${esc(nice(a.tbl))} ${esc(up(a.action))}</b><time>${esc(at(a))}</time>${a.n > 1 ? `<span>${a.n} RECORDS TOGETHER</span>` : a.label ? `<span>${esc(a.label)}</span>` : ""}${a.fields ? `<small>CHANGED: ${esc(nice(a.fields))}</small>` : ""}</div>`).join("") : `<div class="empty">No record saved or changed.</div>`}</div>`,
        `<span class="muted small">Only EMON HASAN sees this.</span><span class="grow"></span>${acts.length ? E.logBtn("whPrint") : ""}<button type="button" class="btn" data-x>Close</button>`, { wide: true });
      $("[data-x]", m.el).onclick = () => m.close();
      if ($("#whPrint", m.el)) $("#whPrint", m.el).onclick = () => E.printLog("Work History", mdy(day), acts, (a) => ({ at: a.at, by: t.name, area: `${a.tbl}.${a.action}`, say: [a.ref && `REFERENCE ${a.ref}`, a.label].filter(Boolean).join(" · "), vals: { records: a.n, fields: a.fields } }));
    };
    const drawWork = () => {
      $("#whBar").innerHTML = `<div class="wh-list">${work.times.length ? work.times.map((t, i) => `<button type="button" class="wh-card" data-w="${i}"><b>${esc(t.name || "")}</b><span>${hrs(t.seconds)} IN USE</span><small>${esc(at({ at: t.from }))} – ${esc(at({ at: t.to }))} · ${recs(t)}</small></button>`).join("") : `<div class="empty">No work on this day.</div>`}</div>`;
      $$("#whBar [data-w]").forEach((b) => (b.onclick = () => workWin(work.times[+b.dataset.w])));
    };
    $("#whOpen").onclick = async (e) => {
      const b = e.currentTarget, ask = () => sb.rpc("work_day", { p_day: day });
      b.disabled = true;
      let r = await ask();
      if (r.data?.locked && (await E.vaultGate({ always: true, title: "Open Work History", say: "Use your passkey or enter your <b>login password</b>." }))) r = await ask();
      if (!here()) return;
      b.disabled = false;
      if (r.error) return toast(/work_day|PGRST202/.test(`${r.error.message} ${r.error.code}`) ? "Server update 321 is missing." : r.error.message, true);
      if (!r.data || r.data.locked) return;
      work = r.data; drawWork(); draw();
    };
    const found = () => { const q = up($("#tkdQ").value.trim()); return rows.map((r, i) => ({ ...r, i })).filter(({ x }) => !q || up([x.person, x.ip, cityOf(x), x.device_name].join(" ")).includes(q)); };
    const print = $("#tkdPrint"); print.onclick = () => E.printLogins(found().map((r) => r.x), [mdy(day), $("#tkdQ").value.trim()].filter(Boolean).join(" · "));
    const draw = () => {
      const list = found();
      E.setRecords?.(`Logins: ${list.length}`);
      $("#tkdList").innerHTML = list.length ? `<div class="tkd-list">${list.map(({ x, pt, i }) => `<button type="button" class="tkd-row ${x.suspicious ? "close" : "open"}" data-i="${i}"><span class="tkd-n">${ic(pt ? "pin" : "globe")}</span>
          <span class="tkd-m"><b>${esc(x.person || "UNKNOWN LOGIN")}</b><small>${[x.note, x.device_name, x.ip && `IP ${x.ip}`].filter(Boolean).map(esc).join(" · ")}</small>${workLine(x)}<em>${pt ? "EXACT PLACE FROM GPS" : cityOf(x) ? `ABOUT ${esc(cityOf(x))} (FROM THE IP)` : "PLACE NOT KNOWN"}</em></span>
          <span class="tkd-t"><b>${esc(at(x))}</b><small>${esc(E.loginEvents[x.event] || x.event)}</small></span></button>`).join("")}</div>`
        : `<div class="empty">${rows.length ? "No login matches." : "No login on this day."}</div>`;
      $$("#tkdList [data-i]").forEach((b) => (b.onclick = () => pick(b, rows[+b.dataset.i])));
    };
    let mapP = null, last = null;
    const pick = async (b, r) => {
      $$("#tkdList .on").forEach((o) => o.classList.remove("on")); b.classList.add("on"); last = r;
      const em = $("em", b), pt = r.pt || (r.x.country && r.x.place ? await cityPoint(r.x.country, r.x.place) : null);
      if (!here() || last !== r) return;
      if (!pt) return toast("The place of this login is not known.", true);
      $("#tkdBox").hidden = false;
      const mm = await (mapP ||= makeMap($("#tkdMap"), { lock: false }).catch(() => (mapP = null)));
      if (!mm || !here() || last !== r) return mm ? null : toast("The map could not load.", true);
      const { L, map } = mm; map.invalidateSize(); mm.layer?.remove(); mm.layer = L.layerGroup().addTo(map);
      L.circle([pt.lat, pt.lng], { radius: pt.about ? 5000 : Math.max(+pt.accuracy_m || 0, 10), color: r.x.suspicious ? "#c8102e" : "#1d4fb0", weight: 1, fillOpacity: 0.1 }).addTo(mm.layer);
      L.marker([pt.lat, pt.lng], { icon: meIcon(L, `${String(r.x.person || "?").split(" ")[0]} ${at(r.x)}${pt.about ? " · ABOUT HERE" : ""}`, r.x.suspicious ? "away" : "ok"), zIndexOffset: 800 }).addTo(mm.layer);
      map.setView([pt.lat, pt.lng], pt.about ? 11 : 17);
      $("#tkdBox").scrollIntoView({ behavior: "smooth", block: "start" });
      if (!pt.about) { const g = await geocode(pt.lat, pt.lng); if (em.isConnected) em.textContent = `${g.line || `${pt.lat.toFixed(5)}, ${pt.lng.toFixed(5)}`} · WITHIN ${pt.accuracy_m || 0} M`; }
    };
    $("#tkdQ").oninput = draw; draw();
  }

  // ======================================================================
  // ONE EMPLOYEE: work place, map, last location, location log (3.99.545: no attendance)
  // ======================================================================
  async function person(id) {
    E.shell("settings", "Locations", `${nav("")}<div id="tpBody">${busy()}</div>`);
    const here = E.stillHere();
    const { data: e } = await sb.from("employees").select("*").eq("id", id).maybeSingle().then((r) => r, () => ({ data: null }));
    if (!here()) return;
    if (!e) { $("#tpBody").innerHTML = `<div class="empty">Employee not found.</div>`; return; }
    let P; try { P = await places(); } catch (er) { if (!here()) return; $("#tpBody").innerHTML = need211(er) ? SQL211 : `<div class="empty">${esc(er.message || er)}</div>`; return; }
    const [pl, locs, photo] = await Promise.all([Promise.resolve(sb.rpc("employee_place", { p_employee: e.id })).then((r) => r.data || null, () => null),
      e.profile_id ? safe(sb.from("employee_locations").select("id, at, lat, lng, accuracy_m, status").eq("profile_id", e.profile_id).order("at", { ascending: false }).limit(400)) : [],
      e.photo_path ? E.signedMap([e.photo_path]).then((m) => m.get(e.photo_path) || "", () => "") : ""]);
    if (!here()) return;
    const pin = pinOfPlace(pl, P.pins), c = today(locs, pl, pin, P.H), tz = TZ;
    const name = up(fullName(e)), tm = timeAt;
    // 3.99.581: the working-hours check of each day (only the locations in working hours count; the rest is not looked at)
    const days = new Map();
    if (pl && pin) locs.filter((l) => onDuty(l, pl, P.H)).forEach((l) => { const d = localOf(l.at, tz).day; if (!days.has(d)) days.set(d, []); days.get(d).push(l); });
    const dayRows = [...days.entries()].slice(0, 14).map(([d, ls]) => { const h = hoursOn(pl, d, P.H), inA = ls.filter((l) => near(l, pin)).sort((a, b) => String(a.at).localeCompare(String(b.at)));
      return `<li class="${inA.length ? "ok" : "away"}"><small>${esc(mdy(d))}</small><span>${chip(inA.length ? { k: "ok", t: "AT WORK" } : { k: "away", t: "NOT IN AREA" })}</span><b>${inA.length ? `In the area ${esc(tm(inA[0].at))}${inA.length > 1 ? ` – ${esc(tm(inA[inA.length - 1].at))}` : ""}` : "Not seen near the workplace"}</b><em>HOURS ${esc(hrsText(d, h))}</em></li>`; });
    $("#tpBody").innerHTML = `
      <section class="box trk-head"><span class="trk-ph lg">${photo ? `<img src="${esc(photo)}" alt="">` : esc(initials(name))}</span>
        <div><h2>${esc(name)}</h2><small>${esc(e.employee_no || "")}${E.posOf(e) ? ` · ${esc(up(E.posOf(e)))}` : ""}</small><div class="trk-row">${chip(c)}${c.hrs ? `<em>WORKING HOURS ${esc(c.hrs)}</em>` : ""}</div></div>
        <a class="btn small" href="#employee/${esc(e.id)}">${ic("user")} Open Employee</a></section>
      <div class="trk-grid">
        <section class="box trk-wp"><h3>${ic("building")} Workplace</h3>
          ${pl ? `${E.placeBadge(pl, "lg")}<div class="trk-line"><small>FULL ADDRESS</small><b id="tpWpAddr">${esc(up(pin?.address || pl.address || "")) || "—"}</b></div><div id="tpWpParts"></div>
            ${pin ? "" : `<div class="trk-warn">${ic("pin")} This place is not marked on the map yet. <a href="#tracking/map">Mark it</a></div>`}`
            : `<div class="muted">No workplace set. Set it on the employee's page.</div>`}</section>
        <section class="box trk-last"><h3>${ic("clock")} Today</h3>
          <div class="trk-today ${esc(c.k)}">${chip(c)}<p>${{ ok: "Found in the workplace area during working hours.", away: "Seen during working hours, but not near the workplace.", none: "Working hours now. No location from the phone yet.", offduty: "Outside working hours. Nothing to check.", nopin: "Mark the workplace on Mark Places first.", }[c.k] || ""}</p></div>
          <div class="trk-kv"><span><small>WORKING HOURS</small><b>${esc(c.hrs || "—")}</b></span><span><small>IN THE AREA</small><b>${c.first ? `${esc(tm(c.first))}${c.last !== c.first ? ` – ${esc(tm(c.last))}` : ""}` : "—"}</b></span></div>
          <p class="muted trk-how">Checked from 30 minutes before opening to 30 minutes after closing.</p></section>
      </div>
      <section class="box trk-box"><div class="trk-lastloc" id="tpLast"><small>LAST LOCATION</small><b>No location from the phone yet.</b></div><div class="trk-map lg" id="tpMap"></div><div class="trk-maptools"><span class="trk-key"><i class="pl"></i>Workplace</span><span class="trk-key"><i class="me"></i>Last location</span><button type="button" class="btn small" id="tpMe">${ic("pin")} My Location</button><span class="muted" id="tpMeTxt"></span></div></section>
      <section class="box trk-hrs"><h3>${ic("clock")} Working Hours Check</h3>${dayRows.length ? `<ol class="trk-log">${dayRows.join("")}</ol>` : `<div class="muted">No location in working hours yet.</div>`}</section>`;
    if (pin) geocode(pin.lat, pin.lng).then((g) => { const b = $("#tpWpParts"); if (!b) return; b.innerHTML = addrBoxes(g.parts); if (!pin.address && g.line) $("#tpWpAddr").textContent = g.line; });
    // the map: the work place only
    const mm = await makeMap($("#tpMap"), { lock: false, center: pin ? [pin.lat, pin.lng] : undefined, zoom: 17 }).catch(() => null);
    if (!mm) { $("#tpMap").innerHTML = `<div class="empty">The map could not load.</div>`; return; }
    const { L, map } = mm;
    const lp = lastPoint(locs), fit = [];
    if (pin) { L.marker([pin.lat, pin.lng], { icon: pinIcon(L, pl.kind, offName(pl.code || pl.name)) }).addTo(map); fit.push([pin.lat, pin.lng]); }
    if (lp) { // 3.99.603: where the employee was last
      fit.push([lp.lat, lp.lng]);
      L.marker([lp.lat, lp.lng], { icon: meIcon(L, shortName(e), c.k === "ok" ? "ok" : c.k === "away" ? "away" : ""), zIndexOffset: 800 }).addTo(map);
      const box = $("#tpLast"); if (box) { box.innerHTML = `<small>LAST LOCATION · ${esc(seenAt(lp.at))}${lp.accuracy_m ? ` · within ${esc(String(lp.accuracy_m))} m` : ""}</small><b>Finding the address…</b>`;
        geocode(lp.lat, lp.lng).then((g) => { const b = $("#tpLast b"); if (b) b.textContent = g.line || `${lp.lat.toFixed(5)}, ${lp.lng.toFixed(5)}`; }); }
    }
    if (fit.length) fitAll(L, map, fit);
    $("#tpMe").onclick = () => myLocation(L, map, $("#tpMeTxt"));
  }

  // ======================================================================
  // MAP POINTS: mark every shop, company and office on the map
  // ======================================================================
  async function mapPoints() {
    E.shell("settings", "Mark Places", `${nav("tracking/map")}<section class="box trk-box"><div class="trk-map" id="mpMap"></div></section><div id="mpList">${busy()}</div>`);
    const here = E.stillHere();
    let P; try { P = await places(); } catch (er) { if (!here()) return; $("#mpList").innerHTML = need211(er) ? SQL211 : `<div class="empty">${esc(er.message || er)}</div>`; $("#mpMap").parentNode.hidden = true; return; }
    if (!here()) return;
    const set = P.list.filter((p) => p.pin).length;
    const KIND = { outlet: "STORE", company: "COMPANY", office: "OFFICE" };
    $("#mpList").innerHTML = `<div class="trk-sum"><span class="ok"><b>${set}</b>MARKED</span><span class="nopin"><b>${P.list.length - set}</b>NOT MARKED</span></div>
      <div class="mp-list">${P.list.map((p, i) => `<article class="mp-row${p.pin ? " on" : ""}"><span class="mp-ic ${p.kind}">${ic(p.kind === "office" ? "warehouse" : "building")}</span>
        <div><b>${esc(up(offName(p.name)))}</b><small>${KIND[p.kind]}${p.sub ? ` · ${esc(up(p.sub))}` : ""}</small><em>${p.pin ? esc(up(p.pin.address || "")) || `${p.pin.lat.toFixed(5)}, ${p.pin.lng.toFixed(5)}` : esc(up(p.address || "")) || "Not marked on the map yet"}</em>
          ${p.pin ? `<small class="mp-by">${esc(p.pin.set_by_name || "")} · ${esc(mdy(p.pin.set_at))}</small>` : ""}</div>
        <button type="button" class="btn small${p.pin ? "" : " primary"}" data-i="${i}">${ic("pin")} ${p.pin ? "Move" : "Mark on Map"}</button></article>`).join("")}</div>`;
    $$("#mpList [data-i]").forEach((b) => (b.onclick = () => pinModal(P.list[+b.dataset.i])));
    const mm = await makeMap($("#mpMap"), { lock: false, zoom: 12 }).catch(() => null);
    if (!mm) return;
    const { L, map } = mm, pts = [];
    const marks = P.list.filter((p) => p.pin).map((p) => { const ll = [p.pin.lat, p.pin.lng]; pts.push(ll);
      return L.marker(ll, { icon: pinIcon(L, p.kind, offName(p.name)) }).addTo(map).on("click", () => pinModal(p)); });
    fitAll(L, map, pts); spread(map, marks);
  }
  // mark / move a place: search an address, use my location, or tap the map; drag the point; the circle in metres
  async function pinModal(p) {
    const cur = p.pin;
    const m = E.modal(`${cur ? "Move" : "Mark"} · ${up(offName(p.name))}`, `<div class="mp-modal">
        <div class="mp-find"><input type="search" id="pmQ" placeholder="Search an address or a place" aria-label="Search an address" value="${esc(cur ? "" : up(p.address || ""))}"><button type="button" class="btn" id="pmGo">${ic("search")} Search</button><button type="button" class="btn" id="pmMe">${ic("pin")} My Location</button></div>
        <div id="pmRes" class="mp-res"></div>
        <div class="trk-map mp-map" id="pmMap"></div>
        <p class="muted mp-tip">Tap the map to put the point, or drag the point.</p>
        <div class="fields wide"><label for="pmA">Full Address</label><textarea id="pmA" rows="2" maxlength="400">${esc(cur?.address || "")}</textarea></div><div id="pmParts"></div></div>`,
      `${cur ? `<button type="button" class="btn danger" id="pmDel">${ic("trash")} Remove Point</button>` : ""}<button type="button" class="btn" id="pmNo">Cancel</button><button type="button" class="btn primary" id="pmSave">${ic("check")} Save Point</button>`, { wide: true, cls: "mp-dlg" });
    const el = m.el;
    $("#pmNo", el).onclick = () => m.close();
    const mm = await makeMap($("#pmMap", el), { lock: false, center: cur ? [cur.lat, cur.lng] : [14.5378, 121.0014], zoom: cur ? 18 : 13 }).catch(() => null);
    if (!mm) { $("#pmMap", el).innerHTML = `<div class="empty">The map could not load.</div>`; return; }
    const { L, map } = mm;
    let pt = cur ? { lat: cur.lat, lng: cur.lng } : null, mk = null;
    const rad = () => cur?.radius_m || 150; // 3.99.579: no area to set (the match keeps the saved distance, 150 m when new)
    const place = (ll, fly = true, findAddr = true) => {
      pt = { lat: ll.lat, lng: ll.lng };
      if (!mk) { mk = L.marker([pt.lat, pt.lng], { draggable: true, icon: pinIcon(L, p.kind, offName(p.name), "drag") }).addTo(map); mk.on("dragend", () => place(mk.getLatLng(), false)); } else mk.setLatLng([pt.lat, pt.lng]);
      if (fly) map.setView([pt.lat, pt.lng], Math.max(map.getZoom(), 17));
      if (findAddr) geocode(pt.lat, pt.lng).then((g) => { if (!el.isConnected) return; if (g.line) $("#pmA", el).value = g.line; $("#pmParts", el).innerHTML = addrBoxes(g.parts); });
    };
    if (pt) place(pt, false, !cur.address);
    if (cur?.address) geocode(cur.lat, cur.lng).then((g) => { if (el.isConnected) $("#pmParts", el).innerHTML = addrBoxes(g.parts); });
    map.on("click", (ev) => place(ev.latlng, false));
    const go = async () => {
      const q = $("#pmQ", el).value.trim(); if (!q) return;
      $("#pmRes", el).innerHTML = `<span class="muted"><span class="spin sm"></span> Searching</span>`;
      try {
        const res = await search(q);
        $("#pmRes", el).innerHTML = res.length ? res.map((r, i) => `<button type="button" class="mp-hit" data-h="${i}">${ic("pin")} ${esc(r.line)}</button>`).join("") : `<span class="muted">Not found. Try a shorter address, or tap the map.</span>`;
        $$("[data-h]", el).forEach((b) => (b.onclick = () => { const r = res[+b.dataset.h]; $("#pmRes", el).innerHTML = ""; place(r); }));
      } catch (_) { $("#pmRes", el).innerHTML = `<span class="muted">The search did not answer. Tap the map instead.</span>`; }
    };
    $("#pmGo", el).onclick = go; $("#pmQ", el).onkeydown = (ev) => { if (ev.key === "Enter") { ev.preventDefault(); go(); } };
    $("#pmMe", el).onclick = () => {
      if (!navigator.geolocation) return toast("This device cannot share its location.", true);
      navigator.geolocation.getCurrentPosition((g) => place({ lat: g.coords.latitude, lng: g.coords.longitude }), () => toast("Location access is not allowed on this device.", true), { enableHighAccuracy: true, timeout: 15000 });
    };
    $("#pmSave", el).onclick = async (ev) => {
      if (!pt) return toast("Tap the map to put the point first.", true);
      const sv = ev.currentTarget; sv.disabled = true;
      const { error } = await sb.rpc("place_pin_set", { p_kind: p.kind, p_ref: p.ref, p_name: p.name, p_lat: pt.lat, p_lng: pt.lng, p_radius: rad(), p_address: $("#pmA", el).value.trim() });
      sv.disabled = false;
      if (error) return fail(error, need211(error) ? "Server update 211 is missing" : "Could not save the point");
      m.close(); toast(`${up(offName(p.name))} marked on the map.`); mapPoints();
    };
    if ($("#pmDel", el)) $("#pmDel", el).onclick = async () => {
      const ok = await E.confirmBox(`Remove the map point of <b>${esc(up(offName(p.name)))}</b>? Its people show NO MAP POINT until it is marked again.`, { title: "Remove Point", ok: "Remove", danger: true });
      if (!ok) return;
      const { error } = await sb.rpc("place_pin_delete", { p_key: p.key });
      if (error) return fail(error, "Could not remove the point");
      m.close(); toast("Map point removed."); mapPoints();
    };
  }

  // ======================================================================
  // PRIVATE FILES: every file an employee, an applicant or a customer uploaded, and the photos (sensitive: only here)
  // ======================================================================
  const OWN = { employee: "EMPLOYEE", job_application: "APPLICANT", customer: "CUSTOMER" };
  const KINDS = { photo: "PHOTO", requirement: "REQUIREMENT / ID", signed_form: "SIGNED COPY", application: "APPLICATION FORM", signature: "SIGNATURE", other: "OTHER", contract: "CONTRACT", proof: "PROOF" };
  V.privatefiles = async () => {
    if (!E.S.mainDirector) /* 3.99.635: EMON HASAN only */ { location.hash = "dashboard"; return; }
    let f = "";
    E.shell("settings", "Private Files", `${nav("privatefiles")}
      <section class="pf-top"><div class="trk-search"><span>${ic("search")}</span><input type="search" id="pfQ" placeholder="Search name, ID, file" aria-label="Search the private files" autocomplete="off"></div>
        <div class="seg" id="pfF" role="group" aria-label="Show">${[["", "All"], ["employee", "Employees"], ["job_application", "Applicants"], ["customer", "Customers"]].map(([k, l]) => `<button type="button" data-f="${k}" class="${k === f ? "on" : ""}">${l}</button>`).join("")}</div>
        <p class="pf-note">${ic("lock")} Private · not shown in any other search</p></section><div id="pfList">${busy()}</div>`);
    const here = E.stillHere();
    const [files, emps, apps, custs] = await Promise.all([safe(E.allRows(() => sb.from("attachments").select("id, owner_type, owner_id, kind, storage_path, file_name, mime, size, created_at").in("owner_type", Object.keys(OWN)).order("created_at", { ascending: false }), 1000, 3000)),
      safe(sb.from("employees").select("id, first_name, last_name, employee_no, photo_path, signature_path")), safe(sb.from("job_applications").select("id, application_no, full_name, photo_path")),
      safe(sb.from("customers").select("id, account_no, first_name, middle_name, last_name, business_name, photo_path"))]);
    if (!here()) return;
    const who = new Map();
    emps.forEach((e) => who.set(`employee:${e.id}`, { type: "employee", name: up(fullName(e)), no: e.employee_no || "", files: [] }));
    apps.forEach((a) => who.set(`job_application:${a.id}`, { type: "job_application", name: up(a.full_name), no: a.application_no || "", files: [] }));
    custs.forEach((c) => who.set(`customer:${c.id}`, { type: "customer", name: up([c.first_name, c.middle_name, c.last_name].filter(Boolean).join(" ")), no: [c.account_no, c.business_name].filter(Boolean).join(" · "), files: [] }));
    const add = (k, x) => { const w = who.get(k); if (w) w.files.push(x); };
    files.forEach((x) => add(`${x.owner_type}:${x.owner_id}`, x));
    emps.forEach((e) => { if (e.photo_path) add(`employee:${e.id}`, { kind: "photo", storage_path: e.photo_path, file_name: "Profile Photo", mime: "image/jpeg" });
      if (e.signature_path) add(`employee:${e.id}`, { kind: "signature", storage_path: e.signature_path, file_name: "Signature", mime: "image/png" }); });
    apps.forEach((a) => a.photo_path && add(`job_application:${a.id}`, { kind: "photo", storage_path: a.photo_path, file_name: "Photo", mime: "image/jpeg" }));
    custs.forEach((c) => c.photo_path && add(`customer:${c.id}`, { kind: "photo", storage_path: c.photo_path, file_name: "Photo", mime: "image/jpeg" }));
    const people = [...who.values()].filter((w) => w.files.length).sort((a, b) => a.name.localeCompare(b.name));
    const draw = () => {
      const q = up($("#pfQ").value.trim());
      const list = people.filter((w) => (!f || w.type === f) && E.finds([w.name, w.no, ...w.files.map((x) => `${x.file_name} ${KINDS[x.kind] || x.kind}`)], q));
      const n = list.reduce((s, w) => s + w.files.length, 0);
      $("#pfList").innerHTML = list.length ? `<div class="pf-count">${list.length} PEOPLE · ${n} FILES</div><div class="pf-list">${list.map((w, wi) => `<article class="pf-card"><div class="pf-h"><span class="pf-t ${w.type}">${OWN[w.type]}</span><div><b>${esc(w.name)}</b><small>${esc(w.no)}</small></div><em>${w.files.length}</em></div>
          <ul>${w.files.map((x, xi) => `<li><span class="pf-k">${esc(KINDS[x.kind] || up(x.kind))}</span><span class="pf-n">${esc(x.file_name || "")}</span>${x.created_at ? `<small>${esc(mdy(x.created_at))}</small>` : "<small></small>"}<button type="button" class="btn small" data-v="${wi}:${xi}">${ic("eye")} View</button></li>`).join("")}</ul></article>`).join("")}</div>`
        : `<div class="empty">No file matches.</div>`;
      $$("#pfList [data-v]").forEach((b) => (b.onclick = () => { const [wi, xi] = b.dataset.v.split(":").map(Number); E.viewFile(list[wi].files[xi]); }));
      E.setRecords?.(`Private files: ${n}`);
    };
    $("#pfQ").oninput = draw;
    $$("#pfF button").forEach((b) => (b.onclick = () => { f = b.dataset.f; $$("#pfF button").forEach((x) => x.classList.toggle("on", x === b)); draw(); }));
    draw();
  };
})();
