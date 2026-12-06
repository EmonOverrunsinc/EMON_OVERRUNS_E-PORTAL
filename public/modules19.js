/* EMON OVERRUNS E-PORTAL — LOCATION & ATTENDANCE, MAP POINTS and PRIVATE FILES (3.99.540). Settings (the Director, behind the
   6-digit PIN). Needs the database update 211 (place_pins, attendance_month, location_address_set).
   * #tracking            every employee: the work place, the last location, MATCHED / AWAY, the IP, a map of all the places
   * #tracking/<id>       one employee: the work place and its full address, the map (locked: zoom in / out only), the last
                          location with its full address and IP, the ATTENDANCE CALENDAR of the month (VERIFIED when the
                          location or the IP matched the work place that day) with a download, and the location log
   * #tracking/map        the MAP POINTS: every shop, company and office marked on the map (point + circle)
   * #privatefiles        every file an employee, an applicant or a customer uploaded and the photos, with its own search
                          (these files are never shown by the search at the top) */
(function () {
  "use strict";
  const E = window.EO, V = window.EO_VIEWS;
  const { sb, esc, mdy, $, $$, isAdmin, toast, fail, ic, busy, fullName } = E;
  const safe = (q) => Promise.resolve(q).then((r) => (r && !r.error ? r.data || [] : []), () => []);
  const need211 = (er) => /place_pins|attendance_month|location_address_set|place_pin|PGRST20[25]|schema cache|does not exist/i.test(String(er?.message || er || ""));
  const SQL211 = `<div class="empty">Run the database update <b>211</b> first (it is on your Copy page). Then open this page again.</div>`;
  const up = (t) => String(t || "").toUpperCase();
  const ago = (iso) => { if (!iso) return ""; const m = Math.round((Date.now() - new Date(iso)) / 60000); return m < 1 ? "JUST NOW" : m < 60 ? `${m} MIN AGO` : m < 1440 ? `${Math.round(m / 60)} HR AGO` : `${Math.round(m / 1440)} DAY${m < 2880 ? "" : "S"} AGO`; };
  const dist = (a, b) => { const R = 6371000, r = (x) => (x * Math.PI) / 180, dLa = r(b.lat - a.lat), dLo = r(b.lng - a.lng);
    return 2 * R * Math.asin(Math.sqrt(Math.sin(dLa / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(dLo / 2) ** 2)); };
  const mText = (m) => (m == null ? "" : m < 1000 ? `${Math.round(m)} M` : `${(m / 1000).toFixed(m < 10000 ? 1 : 0)} KM`);
  const initials = (n) => String(n || "?").split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join("").toUpperCase();
  const offName = (t) => String(t || "").replace(/^REGIONAL OFFICE (MANILA|DHAKA)$/i, "$1 OFFICE");

  // ---------- the map (Leaflet, loaded once when a map is shown) ----------
  let leafP = null;
  const leaflet = () => leafP || (leafP = new Promise((ok, no) => {
    if (window.L) return ok(window.L);
    const css = document.createElement("link"); css.rel = "stylesheet"; css.href = "vendor/leaflet/leaflet.css"; document.head.appendChild(css);
    const s = document.createElement("script"); s.src = "vendor/leaflet/leaflet.js"; s.onload = () => ok(window.L); s.onerror = () => { leafP = null; no(new Error("The map could not load.")); };
    document.head.appendChild(s);
  }));
  // a map: SATELLITE (with the street and place names) or STREET MAP; locked = no moving, zoom in / out only
  async function makeMap(el, { lock = true, center = [14.5378, 121.0014], zoom = 15 } = {}) {
    const L = await leaflet();
    if (!el.isConnected) return null;
    const z = lock ? "center" : true;
    const map = L.map(el, { dragging: !lock, touchZoom: z, scrollWheelZoom: z, doubleClickZoom: z, boxZoom: false, keyboard: !lock, tap: false, zoomControl: true, attributionControl: true }).setView(center, zoom);
    const esri = (p) => L.tileLayer(`https://server.arcgisonline.com/ArcGIS/rest/services/${p}/MapServer/tile/{z}/{y}/{x}`, { maxNativeZoom: 18, maxZoom: 20 });
    const sat = L.layerGroup([esri("World_Imagery"), esri("Reference/World_Boundaries_and_Places"), esri("Reference/World_Transportation")]);
    const street = L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", { maxNativeZoom: 19, maxZoom: 20 });
    map.attributionControl.setPrefix(false).addAttribution("Imagery © Esri · Map © OpenStreetMap");
    sat.addTo(map);
    const Ctl = L.Control.extend({ onAdd() {
      const d = L.DomUtil.create("div", "trk-layer");
      d.innerHTML = `<button type="button" class="on" data-l="sat">Satellite</button><button type="button" data-l="map">Map</button>`;
      L.DomEvent.disableClickPropagation(d);
      d.querySelectorAll("button").forEach((b) => (b.onclick = () => {
        d.querySelectorAll("button").forEach((x) => x.classList.toggle("on", x === b));
        if (b.dataset.l === "sat") { map.removeLayer(street); sat.addTo(map); } else { map.removeLayer(sat); street.addTo(map); }
      }));
      return d; } });
    new Ctl({ position: "topright" }).addTo(map);
    setTimeout(() => map.invalidateSize(), 60);
    return { L, map };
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
    const [outs, cos, pins] = await Promise.all([safe(sb.from("outlets").select("*").eq("status", "active").order("code")),
      safe(sb.from("pay_companies").select("*").order("name")), sb.from("place_pins").select("*")]);
    if (pins.error) throw pins.error;
    const pin = new Map((pins.data || []).map((p) => [p.key, p]));
    const list = [...outs.map((o) => ({ kind: "outlet", ref: o.id, name: o.code, sub: o.name !== o.code ? o.name : "", address: o.address })),
      ...cos.filter((c) => !/closed|inactive|terminated/i.test(c.status || "")).map((c) => ({ kind: "company", ref: c.id, name: c.name, sub: c.office || "", address: c.address })),
      { kind: "office", ref: null, name: "REGIONAL OFFICE MANILA", sub: "", address: "" }, { kind: "office", ref: null, name: "REGIONAL OFFICE DHAKA", sub: "", address: "" }];
    list.forEach((p) => { p.key = `${p.kind}:${p.ref || up(p.name)}`; p.pin = pin.get(p.key) || null; });
    return { list, pins: pins.data || [] };
  }
  const pinOfPlace = (pl, pins) => (!pl ? null : pins.find((p) => p.key === `${pl.kind}:${pl.id || up(pl.name)}`) || null);
  // the location check of a point against the work place: MATCHED (inside the circle) / AWAY (and how far)
  const check = (pt, pin) => {
    if (!pin) return { k: "nopin", t: "NO MAP POINT" };
    if (!pt) return { k: "none", t: "NO LOCATION" };
    if (pt.status !== "allowed" || pt.lat == null) return { k: "off", t: "LOCATION OFF" };
    const m = dist(pt, pin), ok = m <= pin.radius_m + Math.min(+pt.accuracy_m || 0, 100);
    return { k: ok ? "ok" : "away", t: ok ? "MATCHED" : `AWAY · ${mText(m)}`, m };
  };
  const chip = (c) => `<span class="trk-chip ${c.k}">${c.k === "ok" ? ic("check") : ""}${esc(c.t)}</span>`;

  const nav = (on) => `<nav class="subnav reg-nav trk-nav" aria-label="Location sections">${[["tracking", "users", "Location & Attendance"], ["tracking/map", "pin", "Map Points"], ["privatefiles", "lock", "Private Files"]]
    .map(([k, i, l]) => `<a href="#${k}" class="${k === on ? "on" : ""}">${ic(i)} ${l}</a>`).join("")}<a href="#settings" class="trk-back">${ic("gear")} Settings</a></nav>`;

  V.tracking = async (arg) => {
    if (!isAdmin()) { location.hash = "dashboard"; return; }
    if (arg === "map") return mapPoints();
    if (arg) return person(arg);
    return people();
  };

  // ======================================================================
  // EVERY EMPLOYEE: the map of all the places with each employee's last location, then a card per employee
  // ======================================================================
  async function people() {
    E.shell("settings", "Location & Attendance", `${nav("tracking")}<section class="box trk-box"><div class="trk-map" id="tkMap"></div><div class="trk-maptools"><button type="button" class="btn small" id="tkMe">${ic("pin")} My Location</button><span class="muted" id="tkMeTxt"></span></div></section>
      <div class="trk-search"><span>${ic("search")}</span><input type="search" id="tkQ" placeholder="Search employee, place, IP" aria-label="Search employees"></div><div id="tkList">${busy()}</div>`);
    const here = E.stillHere();
    let P; try { P = await places(); } catch (er) { if (!here()) return; $("#tkList").innerHTML = need211(er) ? SQL211 : `<div class="empty">${esc(er.message || er)}</div>`; $("#tkMap").parentNode.hidden = true; return; }
    const emps = (await safe(sb.from("employees").select("id, first_name, last_name, employee_no, position, photo_path, profile_id, status").order("first_name"))).filter((e) => e.status !== "terminated");
    const [locs, plc, photos] = await Promise.all([safe(sb.from("employee_locations").select("id, profile_id, at, lat, lng, accuracy_m, status, device, ip_address").order("at", { ascending: false }).limit(3000)),
      Promise.all(emps.map((e) => Promise.resolve(sb.rpc("employee_place", { p_employee: e.id })).then((r) => r.data || null, () => null))),
      E.signedMap(emps.map((e) => e.photo_path).filter(Boolean)).catch(() => new Map())]);
    if (!here()) return;
    const last = new Map(); locs.forEach((l) => { if (!last.has(l.profile_id)) last.set(l.profile_id, l); });
    const lastGps = new Map(); locs.forEach((l) => { if (l.status === "allowed" && l.lat != null && !lastGps.has(l.profile_id)) lastGps.set(l.profile_id, l); });
    const rows = emps.map((e, i) => { const pl = plc[i], pin = pinOfPlace(pl, P.pins), pt = last.get(e.profile_id) || null;
      return { e, pl, pin, pt, gps: lastGps.get(e.profile_id) || null, c: check(pt, pin), photo: e.photo_path ? photos.get(e.photo_path) : "" }; });
    const draw = () => {
      const q = up($("#tkQ").value.trim());
      const list = rows.filter((r) => !q || up([fullName(r.e), r.e.employee_no, r.pl?.name, r.pl?.code, r.pt?.ip_address].join(" ")).includes(q));
      $("#tkList").innerHTML = list.length ? `<div class="trk-cards">${list.map((r) => `<a class="trk-card" href="#tracking/${esc(r.e.id)}">
          <span class="trk-ph">${r.photo ? `<img src="${esc(r.photo)}" alt="">` : esc(initials(fullName(r.e)))}</span>
          <span class="trk-cb"><b>${esc(up(fullName(r.e)))}</b><small>${esc(r.e.employee_no || "")}${r.e.position ? ` · ${esc(up(r.e.position))}` : ""}</small>
            <span class="trk-pl">${ic(r.pl?.kind === "office" ? "warehouse" : "building")} ${esc(up(offName(r.pl?.code || r.pl?.name)) || "NO WORK PLACE")}</span>
            <span class="trk-row">${chip(r.c)}<em>${esc(r.pt ? ago(r.pt.at) : "")}</em></span>
            ${r.pt?.ip_address ? `<span class="trk-ip">${ic("globe")} IP ${esc(r.pt.ip_address)}</span>` : ""}</span>${ic("next")}</a>`).join("")}</div>`
        : `<div class="empty">No employee matches.</div>`;
      E.setRecords?.(`Employees: ${list.length}`);
    };
    $("#tkQ").oninput = draw; draw();
    // the map: every place with its circle, every employee's last location
    const mm = await makeMap($("#tkMap"), { lock: true }).catch(() => null);
    if (!mm) { $("#tkMap").innerHTML = `<div class="empty">The map could not load.</div>`; return; }
    const { L, map } = mm, pts = [];
    P.list.filter((p) => p.pin).forEach((p) => { const ll = [p.pin.lat, p.pin.lng]; pts.push(ll);
      L.circle(ll, { radius: p.pin.radius_m, color: "#1d4fb0", weight: 2, fillColor: "#1d4fb0", fillOpacity: 0.12 }).addTo(map);
      L.marker(ll, { icon: pinIcon(L, p.kind, offName(p.name)) }).addTo(map); });
    rows.filter((r) => r.gps).forEach((r) => { const ll = [r.gps.lat, r.gps.lng]; pts.push(ll);
      L.marker(ll, { icon: meIcon(L, up(r.e.first_name).split(" ")[0], check(r.gps, r.pin).k === "ok" ? "ok" : "away") }).addTo(map)
        .on("click", () => (location.hash = "tracking/" + r.e.id)); });
    if (pts.length) map.fitBounds(L.latLngBounds(pts).pad(0.25), { maxZoom: 17 });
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
  // ONE EMPLOYEE: work place, map, last location, attendance calendar, location log
  // ======================================================================
  async function person(id) {
    E.shell("settings", "Location & Attendance", `${nav("")}<div id="tpBody">${busy()}</div>`);
    const here = E.stillHere();
    const { data: e } = await sb.from("employees").select("*").eq("id", id).maybeSingle().then((r) => r, () => ({ data: null }));
    if (!here()) return;
    if (!e) { $("#tpBody").innerHTML = `<div class="empty">Employee not found.</div>`; return; }
    let P; try { P = await places(); } catch (er) { if (!here()) return; $("#tpBody").innerHTML = need211(er) ? SQL211 : `<div class="empty">${esc(er.message || er)}</div>`; return; }
    const [pl, locs, photo] = await Promise.all([Promise.resolve(sb.rpc("employee_place", { p_employee: e.id })).then((r) => r.data || null, () => null),
      e.profile_id ? safe(sb.from("employee_locations").select("*").eq("profile_id", e.profile_id).order("at", { ascending: false }).limit(200)) : [],
      e.photo_path ? E.signedMap([e.photo_path]).then((m) => m.get(e.photo_path) || "", () => "") : ""]);
    if (!here()) return;
    const pin = pinOfPlace(pl, P.pins), pt = locs[0] || null, gps = locs.find((l) => l.status === "allowed" && l.lat != null) || null, c = check(pt, pin);
    const name = up(fullName(e));
    $("#tpBody").innerHTML = `
      <section class="box trk-head"><span class="trk-ph lg">${photo ? `<img src="${esc(photo)}" alt="">` : esc(initials(name))}</span>
        <div><h2>${esc(name)}</h2><small>${esc(e.employee_no || "")}${e.position ? ` · ${esc(up(e.position))}` : ""}</small><div class="trk-row">${chip(c)}${pt ? `<em>LAST SEEN ${esc(ago(pt.at))}</em>` : ""}</div></div>
        <a class="btn small" href="#employee/${esc(e.id)}">${ic("user")} Open Employee</a></section>
      <div class="trk-grid">
        <section class="box trk-wp"><h3>${ic("building")} Work Place</h3>
          ${pl ? `${E.placeBadge(pl, "lg")}<div class="trk-line"><small>FULL ADDRESS</small><b id="tpWpAddr">${esc(up(pin?.address || pl.address || "")) || "—"}</b></div><div id="tpWpParts"></div>
            ${pin ? `<div class="trk-line"><small>MAP POINT</small><b>${pin.lat.toFixed(6)}, ${pin.lng.toFixed(6)} · CIRCLE ${pin.radius_m} M</b></div>` : `<div class="trk-warn">${ic("pin")} This place is not marked on the map yet. <a href="#tracking/map">Mark it</a></div>`}`
            : `<div class="muted">No work place set. Set it on the employee's page.</div>`}</section>
        <section class="box trk-last"><h3>${ic("pin")} Last Location</h3>
          ${gps ? `<div class="trk-line"><small>WHEN</small><b>${esc(E.dateTime(gps.at))} · ${esc(ago(gps.at))}</b></div>
            <div class="trk-line"><small>FULL ADDRESS</small><b id="tpLastAddr">${esc(up(gps.address || "")) || "Finding the address…"}</b></div><div id="tpLastParts"></div>
            <div class="trk-kv"><span><small>DISTANCE</small><b>${pin ? esc(mText(dist(gps, pin))) : "—"}</b></span><span><small>ACCURACY</small><b>${Number(gps.accuracy_m || 0)} M</b></span>
              <span><small>IP ADDRESS</small><b>${esc(gps.ip_address || "—")}</b></span><span><small>DEVICE</small><b>${esc(up(gps.device || "—"))}</b></span></div>
            ${pt && pt !== gps && pt.status !== "allowed" ? `<div class="trk-warn">${ic("x")} LOCATION OFF since ${esc(E.dateTime(pt.at))}${pt.ip_address ? ` · IP ${esc(pt.ip_address)}` : ""}</div>` : ""}`
            : `<div class="muted">No location yet.${pt?.ip_address ? ` Last IP <b>${esc(pt.ip_address)}</b> (${esc(ago(pt.at))}).` : ""}</div>`}</section>
      </div>
      <section class="box trk-box"><div class="trk-map lg" id="tpMap"></div><div class="trk-maptools"><span class="trk-key"><i class="pl"></i>Work place · circle ${pin ? pin.radius_m + " m" : ""}</span><span class="trk-key"><i class="me"></i>Last location</span><button type="button" class="btn small" id="tpMe">${ic("pin")} My Location</button><span class="muted" id="tpMeTxt"></span></div></section>
      <section class="box trk-cal" id="tpCal">${busy()}</section>
      <section class="box"><h3>${ic("clock")} Location Log</h3><div id="tpLog"></div></section>`;
    // addresses: the work place (from its map point) and the last location (found once, then saved)
    if (pin) geocode(pin.lat, pin.lng).then((g) => { const b = $("#tpWpParts"); if (!b) return; b.innerHTML = addrBoxes(g.parts); if (!pin.address && g.line) $("#tpWpAddr").textContent = g.line; });
    if (gps) geocode(gps.lat, gps.lng).then((g) => { const b = $("#tpLastParts"); if (!b) return; b.innerHTML = addrBoxes(g.parts);
      if (!gps.address && g.line) { $("#tpLastAddr").textContent = g.line; gps.address = g.line; sb.rpc("location_address_set", { p_id: gps.id, p_address: g.line }).then(() => {}, () => {}); } });
    // the location log (the newest 60; the addresses of the first 12 found and saved)
    const logRow = (l) => { const k = l.status === "allowed" && l.lat != null ? check(l, pin) : { k: "off", t: "LOCATION OFF" };
      return `<li class="${k.k}"><small>${esc(E.dateTime(l.at))}</small><span>${chip(k)}</span><b data-loc="${l.id}">${esc(up(l.address || "")) || (l.lat != null ? `${(+l.lat).toFixed(5)}, ${(+l.lng).toFixed(5)}` : "—")}</b><em>${l.ip_address ? `IP ${esc(l.ip_address)}` : ""}${l.device ? ` · ${esc(up(l.device))}` : ""}</em></li>`; };
    $("#tpLog").innerHTML = locs.length ? `<ol class="trk-log">${locs.slice(0, 60).map(logRow).join("")}</ol>` : `<div class="muted">No location yet.</div>`;
    locs.slice(0, 60).filter((l) => !l.address && l.status === "allowed" && l.lat != null).slice(0, 12).forEach((l) => geocode(l.lat, l.lng).then((g) => {
      if (!g.line) return; const b = document.querySelector(`[data-loc="${l.id}"]`); if (b) b.textContent = g.line;
      l.address = g.line; sb.rpc("location_address_set", { p_id: l.id, p_address: g.line }).then(() => {}, () => {}); }));
    calendar(e, $("#tpCal"), E.isoToday().slice(0, 7));
    // the map: the work place's circle and the last location
    const mm = await makeMap($("#tpMap"), { lock: true, center: pin ? [pin.lat, pin.lng] : gps ? [gps.lat, gps.lng] : undefined, zoom: 17 }).catch(() => null);
    if (!mm) { $("#tpMap").innerHTML = `<div class="empty">The map could not load.</div>`; return; }
    const { L, map } = mm, pts = [];
    if (pin) { const ll = [pin.lat, pin.lng]; pts.push(ll); L.circle(ll, { radius: pin.radius_m, color: c.k === "ok" ? "#1b7a3d" : "#1d4fb0", weight: 2, fillOpacity: 0.14 }).addTo(map); L.marker(ll, { icon: pinIcon(L, pl.kind, offName(pl.code || pl.name)) }).addTo(map); }
    if (gps) { const ll = [gps.lat, gps.lng]; pts.push(ll); L.circle(ll, { radius: Math.min(+gps.accuracy_m || 0, 300), color: "#d9a400", weight: 1, fillOpacity: 0.1 }).addTo(map);
      L.marker(ll, { icon: meIcon(L, up(e.first_name).split(" ")[0], check(gps, pin).k === "ok" ? "ok" : "away") }).addTo(map);
      if (pin) L.polyline([[pin.lat, pin.lng], ll], { color: "#d9a400", weight: 2, dashArray: "5 5" }).addTo(map); }
    if (pts.length > 1) map.fitBounds(L.latLngBounds(pts).pad(0.35), { maxZoom: 18 });
    $("#tpMe").onclick = () => myLocation(L, map, $("#tpMeTxt"));
  }

  // ---------- THE ATTENDANCE CALENDAR of a month (attendance_month, SQL 211) ----------
  const ST = { verified: ["VERIFIED", "ok"], away: ["AWAY", "away"], off: ["LOCATION OFF", "off"], none: ["NOT FOUND", "none"], no_pin: ["NO MAP POINT", "nopin"] };
  async function calendar(e, box, month) {
    if (!box) return;
    box.innerHTML = busy();
    const { data, error } = await sb.rpc("attendance_month", { p_employee: e.id, p_month: `${month}-01` }).then((r) => r, (er) => ({ error: er }));
    if (!box.isConnected) return;
    if (error) { box.innerHTML = need211(error) ? SQL211 : `<div class="empty">${esc(error.message || "Could not read the attendance.")}</div>`; return; }
    const days = data?.days || [], by = new Map(days.map((d) => [String(d.day).slice(0, 10), d]));
    const [y, m] = month.split("-").map(Number), first = new Date(y, m - 1, 1), dim = new Date(y, m, 0).getDate(), lead = first.getDay();
    const mName = first.toLocaleDateString("en-US", { month: "long", year: "numeric" }).toUpperCase();
    const shift = (n) => { const d = new Date(y, m - 1 + n, 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`; };
    const count = (k) => days.filter((d) => d.status === k).length;
    const iso = (i) => `${month}-${String(i).padStart(2, "0")}`, today = E.isoToday();
    const time = (t) => (t ? new Date(t).toLocaleTimeString("en-US", { timeZone: "Asia/Manila", hour: "numeric", minute: "2-digit" }) : "");
    box.innerHTML = `<div class="trk-cal-h"><h3>${ic("clock")} Attendance</h3><div class="trk-mon"><button type="button" class="btn small" data-m="-1" aria-label="Previous month">${ic("back")}</button><b>${esc(mName)}</b><button type="button" class="btn small" data-m="1" aria-label="Next month"${month >= today.slice(0, 7) ? " disabled" : ""}>${ic("next")}</button></div>
        <div class="trk-dl"><button type="button" class="btn small primary" id="tcXls">${ic("download")} Excel</button></div></div>
      <div class="trk-sum"><span class="ok"><b>${count("verified")}</b>VERIFIED</span><span class="away"><b>${count("away")}</b>AWAY</span><span class="off"><b>${count("off")}</b>LOCATION OFF</span><span class="none"><b>${count("none")}</b>NOT FOUND</span>${count("no_pin") ? `<span class="nopin"><b>${count("no_pin")}</b>NO MAP POINT</span>` : ""}</div>
      <div class="trk-days">${["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"].map((d) => `<i>${d}</i>`).join("")}${"<span></span>".repeat(lead)}
        ${Array.from({ length: dim }, (_, i) => { const k = iso(i + 1), d = by.get(k), s = d ? ST[d.status] || ST.none : null;
          return `<button type="button" class="trk-day ${s ? s[1] : "fut"}${k === today ? " today" : ""}" data-d="${k}"${d ? "" : " disabled"}><b>${i + 1}</b>${s ? `<small>${s[1] === "ok" ? ic("check") : ""}${esc(s[0] === "VERIFIED" ? (d.by === "ip" ? "IP" : "GPS") : ({ away: "AWAY", off: "OFF", nopin: "NO PIN" })[s[1]] || "—")}</small>` : ""}</button>`; }).join("")}</div>
      <div class="trk-dayinfo" id="tcInfo"><span class="muted">Tap a day to see its details.</span></div>
      <p class="trk-note">VERIFIED: that day the location (GPS) was inside the work place circle, or the IP address was one seen inside it. Used for the salary.</p>`;
    $$("[data-m]", box).forEach((b) => (b.onclick = () => calendar(e, box, shift(+b.dataset.m))));
    $$(".trk-day[data-d]", box).forEach((b) => (b.onclick = () => {
      const d = by.get(b.dataset.d); if (!d) return;
      $$(".trk-day.sel", box).forEach((x) => x.classList.remove("sel")); b.classList.add("sel");
      const s = ST[d.status] || ST.none;
      $("#tcInfo", box).innerHTML = `<b class="trk-chip ${s[1]}">${s[1] === "ok" ? ic("check") : ""}${esc(s[0])}${d.by ? ` · BY ${esc(up(d.by))}` : ""}</b><b>${esc(mdy(b.dataset.d))}</b>
        <span><small>PLACE</small>${esc(up(offName(d.place)) || "—")}</span><span><small>FIRST SEEN</small>${esc(time(d.first_at) || "—")}</span><span><small>LAST SEEN</small>${esc(time(d.last_at) || "—")}</span>
        <span><small>VERIFIED AT</small>${esc(time(d.verified_at) || "—")}</span><span><small>NEAREST</small>${d.near_m != null ? esc(mText(+d.near_m)) : "—"}</span><span><small>POINTS</small>${Number(d.points || 0)}${d.off ? ` · ${Number(d.off)} OFF` : ""}</span><span><small>IP</small>${esc(d.ip || "—")}</span>`;
    }));
    $("#tcXls", box).onclick = async (ev) => {
      const btn = ev.currentTarget; btn.disabled = true;
      try {
        const rows = [["DATE", "DAY", "STATUS", "VERIFIED BY", "FIRST SEEN", "LAST SEEN", "VERIFIED AT", "NEAREST (M)", "PLACE", "IP ADDRESS"],
          ...days.map((d) => { const k = String(d.day).slice(0, 10), s = ST[d.status] || ST.none; return [mdy(k), new Date(k + "T00:00:00").toLocaleDateString("en-US", { weekday: "short" }).toUpperCase(), s[0], up(d.by || ""), time(d.first_at), time(d.last_at), time(d.verified_at), d.near_m == null ? "" : Number(d.near_m), up(offName(d.place)), d.ip || ""]; }),
          [], ["VERIFIED DAYS", count("verified")], ["AWAY", count("away")], ["LOCATION OFF", count("off")], ["NOT FOUND", count("none")]];
        const blob = await E.xlsxBlob([{ name: `Attendance ${month}`, rows }]);
        const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = `ATTENDANCE ${up(fullName(e))} ${mName}.xlsx`; document.body.appendChild(a); a.click();
        setTimeout(() => { URL.revokeObjectURL(a.href); a.parentNode?.removeChild(a); }, 4000);
        toast("Attendance downloaded.");
      } catch (er) { fail(er, "Could not make the Excel file"); }
      btn.disabled = false;
    };
  }

  // ======================================================================
  // MAP POINTS: mark every shop, company and office on the map
  // ======================================================================
  async function mapPoints() {
    E.shell("settings", "Map Points", `${nav("tracking/map")}<section class="box trk-box"><div class="trk-map" id="mpMap"></div></section><div id="mpList">${busy()}</div>`);
    const here = E.stillHere();
    let P; try { P = await places(); } catch (er) { if (!here()) return; $("#mpList").innerHTML = need211(er) ? SQL211 : `<div class="empty">${esc(er.message || er)}</div>`; $("#mpMap").parentNode.hidden = true; return; }
    if (!here()) return;
    const set = P.list.filter((p) => p.pin).length;
    const KIND = { outlet: "STORE", company: "COMPANY", office: "OFFICE" };
    $("#mpList").innerHTML = `<div class="trk-sum"><span class="ok"><b>${set}</b>MARKED</span><span class="nopin"><b>${P.list.length - set}</b>NOT MARKED</span></div>
      <div class="mp-list">${P.list.map((p, i) => `<article class="mp-row${p.pin ? " on" : ""}"><span class="mp-ic ${p.kind}">${ic(p.kind === "office" ? "warehouse" : "building")}</span>
        <div><b>${esc(up(offName(p.name)))}</b><small>${KIND[p.kind]}${p.sub ? ` · ${esc(up(p.sub))}` : ""}</small><em>${p.pin ? esc(up(p.pin.address || "")) || `${p.pin.lat.toFixed(5)}, ${p.pin.lng.toFixed(5)}` : esc(up(p.address || "")) || "Not marked on the map yet"}</em>
          ${p.pin ? `<small class="mp-by">CIRCLE ${p.pin.radius_m} M · ${esc(p.pin.set_by_name || "")} · ${esc(mdy(String(p.pin.set_at).slice(0, 10)))}</small>` : ""}</div>
        <button type="button" class="btn small${p.pin ? "" : " primary"}" data-i="${i}">${ic("pin")} ${p.pin ? "Move" : "Mark on Map"}</button></article>`).join("")}</div>`;
    $$("#mpList [data-i]").forEach((b) => (b.onclick = () => pinModal(P.list[+b.dataset.i])));
    const mm = await makeMap($("#mpMap"), { lock: true, zoom: 12 }).catch(() => null);
    if (!mm) return;
    const { L, map } = mm, pts = [];
    P.list.filter((p) => p.pin).forEach((p) => { const ll = [p.pin.lat, p.pin.lng]; pts.push(ll);
      L.circle(ll, { radius: p.pin.radius_m, color: "#1d4fb0", weight: 2, fillOpacity: 0.12 }).addTo(map);
      L.marker(ll, { icon: pinIcon(L, p.kind, offName(p.name)) }).addTo(map).on("click", () => pinModal(p)); });
    if (pts.length) map.fitBounds(L.latLngBounds(pts).pad(0.3), { maxZoom: 17 });
  }
  // mark / move a place: search an address, use my location, or tap the map; drag the point; the circle in metres
  async function pinModal(p) {
    const cur = p.pin;
    const m = E.modal(`${cur ? "Move" : "Mark"} · ${up(offName(p.name))}`, `<div class="mp-modal">
        <div class="mp-find"><input type="search" id="pmQ" placeholder="Search an address or a place" aria-label="Search an address" value="${esc(cur ? "" : up(p.address || ""))}"><button type="button" class="btn" id="pmGo">${ic("search")} Search</button><button type="button" class="btn" id="pmMe">${ic("pin")} My Location</button></div>
        <div id="pmRes" class="mp-res"></div>
        <div class="trk-map mp-map" id="pmMap"></div>
        <p class="muted mp-tip">Tap the map to put the point, or drag the point. The circle is the work place area.</p>
        <div class="fields wide"><label for="pmR">Circle <b id="pmRv">${cur?.radius_m || 150} m</b></label><input type="range" id="pmR" min="20" max="1000" step="10" value="${cur?.radius_m || 150}">
          <label for="pmA">Full Address</label><textarea id="pmA" rows="2" maxlength="400">${esc(cur?.address || "")}</textarea></div><div id="pmParts"></div></div>`,
      `${cur ? `<button type="button" class="btn danger" id="pmDel">${ic("trash")} Remove Point</button>` : ""}<button type="button" class="btn" id="pmNo">Cancel</button><button type="button" class="btn primary" id="pmSave">${ic("check")} Save Point</button>`, { wide: true, cls: "mp-dlg" });
    const el = m.el;
    $("#pmNo", el).onclick = () => m.close();
    const mm = await makeMap($("#pmMap", el), { lock: false, center: cur ? [cur.lat, cur.lng] : [14.5378, 121.0014], zoom: cur ? 18 : 13 }).catch(() => null);
    if (!mm) { $("#pmMap", el).innerHTML = `<div class="empty">The map could not load.</div>`; return; }
    const { L, map } = mm;
    let pt = cur ? { lat: cur.lat, lng: cur.lng } : null, mk = null, circ = null;
    const rad = () => +$("#pmR", el).value;
    const place = (ll, fly = true, findAddr = true) => {
      pt = { lat: ll.lat, lng: ll.lng };
      if (!mk) { mk = L.marker([pt.lat, pt.lng], { draggable: true, icon: pinIcon(L, p.kind, offName(p.name), "drag") }).addTo(map); mk.on("dragend", () => place(mk.getLatLng(), false)); } else mk.setLatLng([pt.lat, pt.lng]);
      if (!circ) circ = L.circle([pt.lat, pt.lng], { radius: rad(), color: "#1d4fb0", weight: 2, fillOpacity: 0.14 }).addTo(map); else circ.setLatLng([pt.lat, pt.lng]);
      if (fly) map.setView([pt.lat, pt.lng], Math.max(map.getZoom(), 17));
      if (findAddr) geocode(pt.lat, pt.lng).then((g) => { if (!el.isConnected) return; if (g.line) $("#pmA", el).value = g.line; $("#pmParts", el).innerHTML = addrBoxes(g.parts); });
    };
    if (pt) place(pt, false, !cur.address);
    if (cur?.address) geocode(cur.lat, cur.lng).then((g) => { if (el.isConnected) $("#pmParts", el).innerHTML = addrBoxes(g.parts); });
    map.on("click", (ev) => place(ev.latlng, false));
    $("#pmR", el).oninput = () => { $("#pmRv", el).textContent = `${rad()} m`; circ?.setRadius(rad()); };
    const go = async () => {
      const q = $("#pmQ", el).value.trim(); if (!q) return;
      $("#pmRes", el).innerHTML = `<span class="muted">Searching…</span>`;
      try {
        const res = await search(q);
        $("#pmRes", el).innerHTML = res.length ? res.map((r, i) => `<button type="button" class="mp-hit" data-h="${i}">${ic("pin")} ${esc(r.line)}</button>`).join("") : `<span class="muted">Not found. Try a shorter address, or tap the map.</span>`;
        $$("[data-h]", el).forEach((b) => (b.onclick = () => { const r = res[+b.dataset.h]; $("#pmRes", el).innerHTML = ""; place(r); }));
      } catch (_) { $("#pmRes", el).innerHTML = `<span class="muted">The search did not answer. Tap the map instead.</span>`; }
    };
    $("#pmGo", el).onclick = go; $("#pmQ", el).onkeydown = (ev) => { if (ev.key === "Enter") { ev.preventDefault(); go(); } };
    $("#pmMe", el).onclick = () => {
      if (!navigator.geolocation) return toast("This device cannot share its location.", true);
      navigator.geolocation.getCurrentPosition((g) => place({ lat: g.coords.latitude, lng: g.coords.longitude }), () => toast("Location not allowed on this device.", true), { enableHighAccuracy: true, timeout: 15000 });
    };
    $("#pmSave", el).onclick = async (ev) => {
      if (!pt) return toast("Tap the map to put the point first.", true);
      const sv = ev.currentTarget; sv.disabled = true;
      const { error } = await sb.rpc("place_pin_set", { p_kind: p.kind, p_ref: p.ref, p_name: p.name, p_lat: pt.lat, p_lng: pt.lng, p_radius: rad(), p_address: $("#pmA", el).value.trim() });
      sv.disabled = false;
      if (error) return fail(error, need211(error) ? "Run the database update 211 first" : "Could not save the point");
      m.close(); toast(`${up(offName(p.name))} marked on the map.`); mapPoints();
    };
    if ($("#pmDel", el)) $("#pmDel", el).onclick = async () => {
      const ok = await E.confirmBox(`Remove the map point of <b>${esc(up(offName(p.name)))}</b>? Its attendance shows NO MAP POINT until it is marked again.`, { title: "Remove Point", ok: "Remove", danger: true });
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
    if (!isAdmin()) { location.hash = "dashboard"; return; }
    let f = "";
    E.shell("settings", "Private Files", `${nav("privatefiles")}
      <section class="pf-top"><div class="trk-search"><span>${ic("search")}</span><input type="search" id="pfQ" placeholder="Search name, ID, file" aria-label="Search the private files" autocomplete="off"></div>
        <div class="seg" id="pfF" role="group" aria-label="Show">${[["", "All"], ["employee", "Employees"], ["job_application", "Applicants"], ["customer", "Customers"]].map(([k, l]) => `<button type="button" data-f="${k}" class="${k === f ? "on" : ""}">${l}</button>`).join("")}</div>
        <p class="pf-note">${ic("lock")} Sensitive area. These files are not shown in any other search.</p></section><div id="pfList">${busy()}</div>`);
    const here = E.stillHere();
    const [files, emps, apps, custs] = await Promise.all([safe(sb.from("attachments").select("id, owner_type, owner_id, kind, storage_path, file_name, mime, size, created_at").in("owner_type", Object.keys(OWN)).order("created_at", { ascending: false }).limit(3000)),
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
      const list = people.filter((w) => (!f || w.type === f) && (!q || up([w.name, w.no, ...w.files.map((x) => `${x.file_name} ${KINDS[x.kind] || x.kind}`)].join(" ")).includes(q)));
      const n = list.reduce((s, w) => s + w.files.length, 0);
      $("#pfList").innerHTML = list.length ? `<div class="pf-count">${list.length} PEOPLE · ${n} FILES</div><div class="pf-list">${list.map((w, wi) => `<article class="pf-card"><div class="pf-h"><span class="pf-t ${w.type}">${OWN[w.type]}</span><div><b>${esc(w.name)}</b><small>${esc(w.no)}</small></div><em>${w.files.length}</em></div>
          <ul>${w.files.map((x, xi) => `<li><span class="pf-k">${esc(KINDS[x.kind] || up(x.kind))}</span><span class="pf-n">${esc(x.file_name || "")}</span>${x.created_at ? `<small>${esc(mdy(String(x.created_at).slice(0, 10)))}</small>` : "<small></small>"}<button type="button" class="btn small" data-v="${wi}:${xi}">${ic("eye")} View</button></li>`).join("")}</ul></article>`).join("")}</div>`
        : `<div class="empty">No file matches.</div>`;
      $$("#pfList [data-v]").forEach((b) => (b.onclick = () => { const [wi, xi] = b.dataset.v.split(":").map(Number); E.viewFile(list[wi].files[xi]); }));
      E.setRecords?.(`Private files: ${n}`);
    };
    $("#pfQ").oninput = draw;
    $$("#pfF button").forEach((b) => (b.onclick = () => { f = b.dataset.f; $$("#pfF button").forEach((x) => x.classList.toggle("on", x === b)); draw(); }));
    draw();
  };
})();
