/* EMON OVERRUNS ERP SYSTEM — BOX SHEET (3.99.725), in Billing. For the Director only.
   Every box of the business in one list: SERIAL NO, product, brand, CTN, style, qty, batch, price, arrival, WORK PLACE (the
   shop, office or warehouse where the box is) and its status. Boxes come in three ways: ADD BOX (typed here), READ SHEET
   (the Google Sheet, shared as "Anyone with the link can view") and a CSV file. A box scanned on a purchase order takes its
   details from this list (on the server). Add Box and the work place need the database update 280.
   (Until 3.99.725 this was a part of EVA AI. The AI and its chat are removed.) */
(() => {
  "use strict";
  const E = window.EO, V = window.EO_VIEWS;
  const { sb, S, esc, peso, isoToday, mdy, $, $$, toast, fail, ic, busy, num, qtyText, isAdmin } = E;

  // ---------- boxes (the box database read from the sheet) ----------
  // 3.99.741: the status of a box, by itself: PREPARED (no date yet) > SHIPPED (it has a date of ship) > WAREHOUSE (it has a
  // released or arrival date) > ON ORDER (on a purchase order) > SOLD (invoiced, or sold in the sheet). The same rule is in
  // the view box_book (SQL 312). Old sheets without a date column: SHIPPED / WAREHOUSE as before.
  const BOX_STATE = { prepared: "PREPARED", shipped: "SHIPPED", stock: "WAREHOUSE", order: "ON ORDER", sold: "SOLD" };
  const BOX_PILL = { prepared: "bx-prep", sold: "bx-sold", order: "bx-order", shipped: "bx-ship", stock: "bx-stock" };
  function boxKey(b, o, sale, dates) {
    if (sale || o?.status === "completed" || num(b?.price) > 0 || b?.sold_date || b?.sheet_invoice) return "sold"; // (3.99.39: a DATE SOLD or INVOICE NO in the sheet too)
    if (o && o.status !== "cancelled") return "order";
    if (!b || b.release_date || b.arrival_date) return "stock";
    if (b.ship_date) return "shipped";
    if (b.added_at || dates === "ship") return "prepared";
    return dates ? "shipped" : "stock";
  }
  // which dates the boxes have: "ship" (dates of ship), true (only dates of arrival) or false (none)
  let HAS_ARR = null;
  const hasArrival = async () => {
    if (HAS_ARR && Date.now() - HAS_ARR.at < 60000) return HAS_ARR.v;
    const any = (k) => sb.from("box_stock").select("serial_no").not(k, "is", null).limit(1).then((x) => !!x.data?.length, () => false);
    const [ship, arr] = await Promise.all([any("ship_date"), any("arrival_date")]);
    HAS_ARR = { at: Date.now(), v: ship ? "ship" : arr }; return HAS_ARR.v;
  };
  E.boxStatus = { key: boxKey, label: BOX_STATE, pill: (k) => E.pill(BOX_PILL[k], BOX_STATE[k]), hasArrival };

  // ======================================================================
  // The box database: READ SHEET (Google Sheet, columns A to G) or a CSV file; the old rows are replaced
  // ======================================================================
  const NOT_SHARED = "The sheet could not be read. In Google Sheets press Share → General access → \"Anyone with the link\" (Viewer), then press Read Sheet again.";
  const sheetIdOf = (url) => (/\/spreadsheets\/d\/([a-zA-Z0-9_-]{20,})/.exec(url || "") || /^\s*([a-zA-Z0-9_-]{30,})\s*$/.exec(url || "") || [])[1] || "";
  const cellText = (c) => {
    if (c == null || c.v == null) return "";
    const d = typeof c.v === "string" && /^Date\((\d+),(\d+),(\d+)/.exec(c.v); // a date cell (month 0 to 11)
    if (d) return `${d[1]}-${String(+d[2] + 1).padStart(2, "0")}-${String(+d[3]).padStart(2, "0")}`;
    return (typeof c.v === "number" ? String(Number.isInteger(c.v) ? c.v : +c.v.toFixed(4)) : String(c.v)).trim();
  };
  // the rows of the sheet (JSONP: works from the browser without a key, for a sheet anyone with the link can view)
  function readSheet(url, tab) {
    const id = sheetIdOf(url);
    if (!id) return Promise.reject(new Error("This is not a Google Sheet link. Copy the link from the address bar of the sheet."));
    const cb = "__boxSheet" + Date.now();
    const gid = (/[#&?]gid=(\d+)/.exec(url) || [])[1];
    const qs = new URLSearchParams({ tqx: `out:json;responseHandler:${cb}`, headers: "0" }); // 3.99.38: every column (A to H was cut at G)
    if (tab) qs.set("sheet", tab); else if (gid) qs.set("gid", gid);
    return new Promise((ok, bad) => {
      const s = document.createElement("script");
      const done = (fn, v) => { clearTimeout(timer); try { delete window[cb]; } catch (_) { window[cb] = undefined; } s.remove(); fn(v); };
      const timer = setTimeout(() => done(bad, new Error(NOT_SHARED)), 25000);
      window[cb] = (resp) => {
        if (!resp || resp.status === "error") return done(bad, new Error((resp?.errors || []).map((x) => x.detailed_message || x.message).filter(Boolean).join(" ") || NOT_SHARED));
        done(ok, (resp.table?.rows || []).map((r) => (r.c || []).map(cellText)));
      };
      s.onerror = () => done(bad, new Error(NOT_SHARED));
      // a sheet not shared answers with Google's sign-in page, not with the rows: the answer is never called
      s.onload = () => setTimeout(() => { if (window[cb]) done(bad, new Error(NOT_SHARED)); }, 1500);
      s.src = `https://docs.google.com/spreadsheets/d/${id}/gviz/tq?${qs}`;
      document.head.appendChild(s);
    });
  }
  // 3.99.39: the sheet as CSV (every cell exactly as it shows: a column with dates and typed dates is read whole; the
  // quick way below drops the cells of the other kind). The tab is the one open in the link (#gid=…), else the first tab.
  async function readSheetCsv(url) {
    const id = sheetIdOf(url), gid = (/[#&?]gid=(\d+)/.exec(url) || [])[1] || "0";
    const r = await fetch(`https://docs.google.com/spreadsheets/d/${id}/export?format=csv&gid=${gid}`, { credentials: "omit" });
    const t = r.ok ? await r.text() : "";
    if (!t || /^\s*<(!doctype|html)/i.test(t)) throw new Error(NOT_SHARED);
    return readCsv(t);
  }
  // a CSV file (Google Sheets: File → Download → CSV): its columns A to G
  function readCsv(text) {
    const out = []; let row = [], cell = "", q = false;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (q) { if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += ch; }
      else if (ch === '"') q = true;
      else if (ch === ",") { row.push(cell); cell = ""; }
      else if (ch === "\n" || ch === "\r") { if (ch === "\r" && text[i + 1] === "\n") i++; row.push(cell); out.push(row); row = []; cell = ""; }
      else cell += ch;
    }
    if (cell || row.length) { row.push(cell); out.push(row); }
    return out.map((r) => r.map((x) => x.trim())); // 3.99.38: every column
  }
  // 3.99.38: the columns are found by their TITLES in the top row (any order); a sheet without titles is read as
  // A serial no, B product, C brand, D CTN, E style, F qty, G batch, H price. Every other titled column is kept (extra).
  const COL_RE = { serial_no: /serial|^s\.?\s*n\.?o?$|box\s*no/, product: /product|item|article|description/, brand: /brand/, ctn: /ctn|carton/, style: /style|(product|item)\s*code/,
    qty: /qty|pcs|quantity|pieces/, batch: /batch|lot/, price: /price|rate/, arrival: /arriv|received\s*date|date\s*in\b/,
    work_place: /work\s*place|location/, ship: /^(?!.*(company|code|name|area|address)).*ship/, released: /releas/, sold_on: /sold|sale\s*date|date\s*of\s*sale/, invoice: /invoice|inv\.?\s*no/ };
  // a date written in the sheet → yyyy-mm-dd ("" when it is not a date)
  const MON = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, agu: 8, agt: 8, sep: 9, oct: 10, okt: 10, nov: 11, dec: 12 }; // (Agust, Okt as typed)
  function sheetDate(t) {
    t = String(t || "").trim(); if (!t) return "";
    const iso = (y, m, d) => (y >= 2000 && y <= 2100 && m >= 1 && m <= 12 && d >= 1 && d <= 31 ? `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}` : "");
    let m;
    if ((m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/.exec(t))) return iso(+m[1], +m[2], +m[3]);
    if ((m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})/.exec(t))) { const y = +m[3] < 100 ? 2000 + +m[3] : +m[3]; return +m[1] > 12 ? iso(y, +m[2], +m[1]) : iso(y, +m[1], +m[2]); } // month first (11/02/2026), day first when over 12
    if ((m = /^(\d{1,2})[\s-]*([a-z]{3})[a-z]*[\s,-]*(\d{4})/i.exec(t))) return iso(+m[3], MON[m[2].toLowerCase()] || 0, +m[1]);
    if ((m = /^([a-z]{3})[a-z]*[\s-]*(\d{1,2})[\s,-]*(\d{4})/i.exec(t))) return iso(+m[3], MON[m[1].toLowerCase()] || 0, +m[2]);
    return "";
  }
  function boxesOf(table_) {
    const num1 = (v) => (String(v || "").replace(/,/g, "").match(/\d+(\.\d+)?/) || [""])[0];
    const top = table_.slice(0, 5).findIndex((r) => r.some((x) => COL_RE.serial_no.test(String(x || "").trim().toLowerCase())));
    // no titles: A serial no, B product, C brand, D CTN, E style, F qty, G batch, H price, J company, K date of arrival
    let at = { serial_no: 0, product: 1, brand: 2, ctn: 3, style: 4, qty: 5, batch: 6, price: 7, arrival: 10 }, extraCols = [["COMPANY", 9]], body = table_;
    if (top >= 0) {
      const heads = table_[top].map((x) => String(x || "").trim()), used = new Set();
      at = {};
      for (const [k, re] of Object.entries(COL_RE)) { const i = heads.findIndex((h, j) => !used.has(j) && h && re.test(h.toLowerCase())); if (i >= 0) { at[k] = i; used.add(i); } }
      extraCols = heads.map((h, j) => [h, j]).filter(([h, j]) => h && !used.has(j)).slice(0, 20);
      body = table_.slice(top + 1);
    }
    const get = (r, k) => (at[k] == null ? "" : String(r[at[k]] ?? "").trim());
    return body.filter((r) => /\d/.test(get(r, "serial_no")) && !/^serial/i.test(get(r, "serial_no"))).map((r) => {
      const extra = {};
      for (const [h, j] of extraCols) { const v = String(r[j] ?? "").trim(); if (v && v !== "-" && !(h === "COMPANY" && !/[A-Z]/i.test(v))) extra[h.slice(0, 40).toUpperCase()] = v.slice(0, 120); }
      return { serial_no: get(r, "serial_no"), product: get(r, "product"), brand: get(r, "brand"), ctn: get(r, "ctn"), style: get(r, "style"), qty: num1(get(r, "qty")), batch: get(r, "batch"),
        price: num1(get(r, "price")), arrival: sheetDate(get(r, "arrival")), ship: sheetDate(get(r, "ship")), released: sheetDate(get(r, "released")),
        sold_on: sheetDate(get(r, "sold_on")), invoice: get(r, "invoice").slice(0, 40), work_place: get(r, "work_place").slice(0, 80), extra };
    });
  }
  // 3.99.52: many sheets in one box database: ONE box per serial no (a duplicate is saved once); a later sheet updates
  // the box, an empty cell never erases a value
  const serialKey = (v) => String(v || "").trim().replace(/\s+/g, " ").toUpperCase();
  function mergeBoxes(lists) {
    const m = new Map(); let dup = 0;
    for (const list of lists) for (const b of list) {
      const k = serialKey(b.serial_no); if (!k) continue;
      const old = m.get(k);
      if (!old) { m.set(k, { ...b, serial_no: k, extra: { ...(b.extra || {}) } }); continue; }
      dup++;
      for (const [f, v] of Object.entries(b)) if (f !== "extra" && f !== "serial_no" && String(v ?? "").trim() !== "") old[f] = v;
      for (const [f, v] of Object.entries(b.extra || {})) if (String(v ?? "").trim()) old.extra[f] = v;
    }
    return { boxes: [...m.values()], dup };
  }
  // a box of the database in the form the sheet gives (to keep it when a CSV file adds boxes)
  const fromDb = (b) => ({ serial_no: b.serial_no, product: b.product || "", brand: b.brand || "", ctn: b.ctn || "", style: b.style || "", qty: num(b.qty) ? String(b.qty) : "", batch: b.batch || "",
    price: b.price != null ? String(b.price) : "", arrival: b.arrival_date || "", ship: b.ship_date || "", released: b.release_date || "", sold_on: b.sold_date || "", invoice: b.sheet_invoice || "", work_place: b.work_place || "", extra: b.extra || {} });
  const sheetLinks = (t) => [...new Set(String(t || "").split(/[\s,]+/).map((x) => x.trim()).filter((x) => sheetIdOf(x)))].slice(0, 20);
  // every sheet must be read; else nothing is changed (no box is lost)
  async function readSheets(urls, tab, step = () => {}) {
    const lists = [];
    for (const [i, url] of urls.entries()) {
      step(`Reading sheet ${i + 1} of ${urls.length}…`);
      try { lists.push(boxesOf(await readSheetCsv(url).catch(() => readSheet(url, tab)))); }
      catch (err) { throw new Error(`Sheet ${i + 1} could not be read, so nothing was changed. ${err.message || ""}`); }
    }
    return mergeBoxes(lists);
  }
  // 3.99.741: the sheet is read again by itself when this page opens and the last read is older than 30 minutes. When the
  // sheet suddenly has a lot fewer boxes, nothing is changed: the Director looks and presses Read Sheet.
  async function autoRead() {
    const { data } = await sb.from("ai_settings").select("key, value").in("key", ["box_sheet", "box_sheet_read"]);
    const of = (k) => (data || []).find((x) => x.key === k)?.value || {}, cfg = of("box_sheet"), last = of("box_sheet_read");
    const urls = cfg.urls || (cfg.url ? [cfg.url] : []);
    if (!urls.length || !last.read_at || Date.now() - new Date(last.read_at) < 18e5) return "";
    const { boxes } = await readSheets(urls, cfg.tab || "DATABASE");
    const { count } = await sb.from("box_stock").select("serial_no", { count: "exact", head: true }).is("added_at", null);
    if (boxes.length < (count || 0) * 0.9) return `The Google Sheet has ${qtyText(boxes.length)} boxes but ${qtyText(count)} are saved, so nothing was changed. Check the sheet, then press Read Sheet.`;
    await saveBoxes(boxes, `Google Sheets (${urls.length}), by itself`);
    return "ok";
  }
  async function saveBoxes(boxes, source) {
    if (!boxes.length) throw new Error("No boxes found: column A must have the serial no (for example U20261240).");
    const { data, error } = await sb.rpc("replace_box_stock", { p_rows: boxes, p_source: source });
    if (error) throw error;
    HAS_ARR = null;
    return data;
  }

  // ======================================================================
  // The page: Billing › Box Sheet
  // ======================================================================
  const PAGE = 50;
  const noSetup = (e) => /ai_settings|box_stock|schema cache|PGRST20/.test(`${e?.code || ""} ${e?.message || ""}`);
  const need280 = (e) => (/box_save|box_remove|PGRST202|schema cache/.test(`${e?.code || ""} ${e?.message || ""}`) ? "Run the database update 280 first" : "Could not save the box");
  // the work places to choose from: the offices and the shops (any other place can be typed)
  const places = async () => {
    const { data } = await sb.from("outlets").select("code, name, status").order("code").then((r) => r, () => ({ data: [] }));
    return ["EO OFFICE", "MANILA OFFICE", "WAREHOUSE", ...(data || []).filter((o) => o.status !== "closed").map((o) => String(o.code || "").toUpperCase())].filter(Boolean);
  };

  // 3.99.742: AN OPEN BOX: which orders took its pcs, the total, and what is left
  async function sharesOf(b) {
    const { data, error } = await sb.from("customer_order_boxes").select("pcs, created_at, customer_orders(id, order_no, status, customers(first_name, middle_name, last_name))").eq("serial_no", b.serial_no).order("created_at");
    if (error) return `<p class="muted">${esc(error.message)}</p>`;
    const rows = (data || []).filter((x) => x.customer_orders && x.customer_orders.status !== "cancelled");
    return `<div class="bxl-sh"><div class="bxl-sh-h">${ic("box")} <b>Open Box</b><span>${qtyText(b.qty)} pcs in the box</span></div>
      ${rows.map((x) => { const o = x.customer_orders, c = o.customers || {}; return `<div><a href="#custorder/${esc(o.id)}">${esc(o.order_no)}</a><span>${esc([c.first_name, c.middle_name, c.last_name].filter(Boolean).join(" ").toUpperCase())}</span>${E.boxStatus.pill(o.status === "completed" ? "sold" : "order")}<b>${qtyText(x.pcs)}</b></div>`; }).join("")}
      <div class="t"><span>Total on orders</span><b>${qtyText(b.pcs_out)}</b></div><div class="t left"><span>Ready to sell</span><b>${qtyText(b.pcs_left)}</b></div></div>`;
  }

  // ADD BOX, or the details of a box of the list (b)
  async function boxDialog(b, done) {
    const v = (k) => esc(String(b?.[k] ?? "")), list = await places();
    const m = E.modal(b ? `Box ${b.serial_no}` : "Add Box", `${b?.record_no ? `<div class="bxl-rec"><div><small>${ic("lock")} Record No</small><b class="mono">${esc(b.record_no)}</b></div><div><small>Status</small>${b.is_open ? E.openBoxPill(b.pcs_left) : E.boxStatus.pill(b._st)}</div>
        ${b.order_no && !b.shared ? `<div><small>Purchase Order</small><a href="#custorder/${esc(b.order_id)}" data-go>${esc(b.order_no)}</a></div>` : ""}${b.invoice_no && !b.shared ? `<div><small>Invoice</small><b>${esc(b.invoice_no)}</b></div>` : ""}
        ${b.ship_date ? `<div><small>Date of Ship</small><b>${esc(mdy(b.ship_date))}</b></div>` : ""}${b.release_date ? `<div><small>Released Date</small><b>${esc(mdy(b.release_date))}</b></div>` : ""}${b.company ? `<div><small>Company</small><b>${esc(b.company)}</b></div>` : ""}${b.company_code ? `<div><small>Code</small><b>${esc(b.company_code)}</b></div>` : ""}${b.area ? `<div><small>Area</small><b>${esc(b.area)}</b></div>` : ""}</div>` : ""}${b?.shared ? `<div id="bxShares">${busy()}</div>` : ""}<div class="formgrid"><div class="fields wide">
        <label for="bxSer">Serial No *</label><input type="text" id="bxSer" maxlength="60" autocomplete="off" value="${v("serial_no")}" placeholder="e.g. U20261240" ${b ? "disabled" : ""}>
        <label for="bxPlace">Work Place</label><input type="text" id="bxPlace" maxlength="80" list="bxPlaces" autocomplete="off" value="${v("work_place")}" placeholder="Choose or type, e.g. SHOP-1"><datalist id="bxPlaces">${list.map((x) => `<option value="${esc(x)}">`).join("")}</datalist>
        <label for="bxProd">Product</label><input type="text" id="bxProd" maxlength="120" value="${v("product")}">
        <label for="bxBrand">Brand</label><input type="text" id="bxBrand" maxlength="80" value="${v("brand")}">
        <label for="bxQty">Qty (pcs)</label><input type="number" id="bxQty" min="0" step="1" inputmode="numeric" value="${b ? num(b.qty) : ""}"></div>
      <div class="fields wide">
        <label for="bxCtn">CTN</label><input type="text" id="bxCtn" maxlength="30" value="${v("ctn")}">
        <label for="bxStyle">Style</label><input type="text" id="bxStyle" maxlength="30" value="${v("style")}">
        <label for="bxBatch">Batch</label><input type="text" id="bxBatch" maxlength="40" value="${v("batch")}">
        <label for="bxPrice">Price per pc (makes it SOLD)</label><input type="number" id="bxPrice" min="0" step="0.01" inputmode="decimal" value="${b?.price != null ? num(b.price) : ""}">
        <label for="bxArr">Date of Arrival</label><input type="date" id="bxArr" value="${v("arrival_date")}"></div></div>
      ${b && !b.added_at ? `<small class="muted">This box comes from the Google Sheet. The next Read Sheet takes its details from the sheet again; the work place stays.</small>` : ""}`,
      `${b?.added_at ? `<button type="button" class="btn danger" data-del>${ic("trash")} Remove</button>` : ""}<button type="button" class="btn" data-x>Cancel</button><button type="button" class="btn primary" data-ok>${ic("check")} ${b ? "Save" : "Add Box"}</button>`, { wide: true });
    const at = (id) => $("#" + id, m.el).value.trim();
    $("[data-x]", m.el).onclick = m.close;
    if ($("[data-go]", m.el)) $("[data-go]", m.el).addEventListener("click", () => m.close());
    if (b?.shared) sharesOf(b).then((h) => { const el = $("#bxShares", m.el); if (!el) return; el.innerHTML = h; $$("a", el).forEach((a) => a.addEventListener("click", () => m.close())); });
    if ($("[data-del]", m.el)) $("[data-del]", m.el).onclick = async () => {
      if (!(await E.confirmBox(`Remove box <b>${esc(b.serial_no)}</b> from the box sheet?`, { title: "Remove Box", ok: "Remove", danger: true }))) return;
      const { error } = await sb.rpc("box_remove", { p_serial: b.serial_no });
      if (error) return fail(error, need280(error));
      m.close(); toast(`Box ${b.serial_no} removed.`); done();
    };
    $("[data-ok]", m.el).onclick = async (e) => {
      if (!at("bxSer")) { $("#bxSer", m.el).focus(); return toast("Please enter the serial no.", true); }
      const btn = e.currentTarget; btn.disabled = true;
      const { data, error } = await sb.rpc("box_save", { p_new: !b, p_box: { serial_no: at("bxSer"), work_place: at("bxPlace"), product: at("bxProd"), brand: at("bxBrand"), qty: at("bxQty"),
        ctn: at("bxCtn"), style: at("bxStyle"), batch: at("bxBatch"), price: at("bxPrice"), arrival: at("bxArr") } });
      if (error) { btn.disabled = false; return fail(error, need280(error)); }
      m.close(); toast(`Box ${data?.serial_no || at("bxSer")} saved.`); done();
    };
    if (!b) $("#bxSer", m.el).focus();
  }

  V.boxsheet = async () => {
    if (!isAdmin()) { location.hash = "dashboard"; return; }
    E.shell("boxsheet", "Billing › Box Sheet", `
      <div class="bxs-top"><label class="emd-q">${ic("search")}<input type="search" id="bxQ" placeholder="Record no, serial no, product, batch" aria-label="Search boxes" autocomplete="off"></label>
        <button type="button" class="btn primary" id="bxAdd">${ic("plus")} Add Box</button></div>
      <div class="banner warn" id="bxWarn" hidden></div>
      <div class="seg bxl-seg" id="bxSeg"><button type="button" data-m="batches">Batches</button><button type="button" data-m="boxes">All Boxes</button></div>
      <p class="bxl-at" id="bxAt" hidden></p><div class="seg bxl-seg" id="bxStates" hidden></div>
      <p class="muted bxs-n" id="bxN" role="status"></p><div id="bxRes">${busy("Loading boxes")}</div><div class="btnrow bxs-pages" id="bxPages"></div>
      <details class="bxs-src"><summary>${ic("download")} Google Sheet and CSV</summary><div id="bxSrc">${busy()}</div></details>`);
    const here = E.stillHere(), fresh = E.loadGuard();
    let page = 0, q = "", st = "", batch = "", mode = "batches", book = true; // book: SQL 312 is there
    const KEYS = Object.keys(BOX_STATE), LEDGER = { prepared: "prepared", shipped: "shipped", stock: "stock", order: "on_order", sold: "sold" };
    const no312 = (e) => /box_book|box_batch_book|schema cache|PGRST20|42P01/.test(`${e?.code || ""} ${e?.message || ""}`);
    const words = () => q.replace(/[%_,()\\"]/g, " ").trim();
    const pages = (total) => {
      const last = Math.max(0, Math.ceil(total / PAGE) - 1);
      $("#bxPages").innerHTML = last ? `<button type="button" class="btn small" id="bxPrev" ${page ? "" : "disabled"}>${ic("back")} Previous</button><span class="muted">Page ${page + 1} of ${last + 1}</span><button type="button" class="btn small" id="bxNext" ${page < last ? "" : "disabled"}>Next ${ic("next")}</button>` : "";
      if (last) { $("#bxPrev").onclick = () => { page--; load(); }; $("#bxNext").onclick = () => { page++; load(); }; }
    };
    const top = () => {
      $$("#bxSeg button").forEach((b) => b.classList.toggle("on", b.dataset.m === mode));
      $("#bxSeg").hidden = !book; $("#bxAt").hidden = !batch;
      if (batch) { $("#bxAt").innerHTML = `Batch <b>${esc(batch)}</b> <button type="button" class="btn small" id="bxOff">${ic("x")} All Batches</button>`; $("#bxOff").onclick = () => { batch = ""; mode = "batches"; page = 0; load(); }; }
    };
    // every batch: its boxes, its record numbers, where the boxes are, and the shipment of the sheet
    async function batches(ok) {
      let ask = sb.from("box_batch_book").select("*", { count: "exact" });
      if (words()) ask = ask.or(["batch", "company", "company_code", "area", "first_no"].map((k) => `${k}.ilike."%${words()}%"`).join(","));
      const { data, error, count } = await ask.order("ship_date", { ascending: false, nullsFirst: true }).order("batch").range(page * PAGE, page * PAGE + PAGE - 1);
      if (!ok()) return;
      if (error && no312(error)) { book = false; mode = "boxes"; return load(); }
      if (error) { $("#bxRes").innerHTML = `<div class="empty">${esc(error.message)}</div>`; return; }
      const rows = data || [], total = count || 0;
      $("#bxN").textContent = `${qtyText(total)} batch${total === 1 ? "" : "es"}`;
      $("#bxRes").innerHTML = E.grid({ cols: [{ label: "Batch", html: (r) => `<b>${esc(r.batch)}</b>` }, { label: "Record No", html: (r) => (r.first_no ? `<b class="mono nw">${esc(r.first_no)}</b>${r.last_no !== r.first_no ? `<br><small class="mono nw">to ${esc(r.last_no)}</small>` : ""}` : "—") },
        { label: "Boxes", num: true, html: (r) => `<b>${qtyText(r.boxes)}</b>` }, { label: "Pcs", num: true, get: (r) => qtyText(r.pcs) },
        { label: "Date of Ship", get: (r) => (r.ship_date ? mdy(r.ship_date) : "—") }, { label: "Released", get: (r) => (r.release_date ? mdy(r.release_date) : "—") },
        { label: "Company", wrap: true, get: (r) => r.company || "—" }, { label: "Code", get: (r) => r.company_code || "—" }, { label: "Area", get: (r) => r.area || "—" },
        { label: "Status", wrap: true, html: (r) => `<span class="bxl-st">${KEYS.filter((k) => r[LEDGER[k]] > 0).map((k) => E.pill(BOX_PILL[k], `${BOX_STATE[k]} ${qtyText(r[LEDGER[k]])}`)).join("")}${r.open_boxes ? `<span class="pill bx-open">${ic("box")} OPEN BOX ${qtyText(r.open_boxes)}</span>` : ""}</span>` }],
        rows, onRow: true, limit: 0, empty: words() ? "No batch matches the search." : "No batch yet. Press Add Box, or read your Google Sheet below." });
      E.bindGrid($("#bxRes"), rows, (r) => { batch = r.batch; mode = "boxes"; st = ""; q = $("#bxQ").value = ""; page = 0; load(); });
      pages(total); E.setRecords(`Batches: ${qtyText(total)}`);
    }
    async function load() {
      const ok = fresh(); top();
      $("#bxStates").hidden = mode === "batches" || !book;
      if (mode === "batches") return batches(ok);
      $("#bxStates").innerHTML = ["", ...KEYS, ...(E.openBoxOn ? ["open"] : [])].map((k) => `<button type="button" class="${st === k ? "on" : ""}" data-s="${k}">${k === "open" ? "OPEN BOX" : k ? BOX_STATE[k] : "ALL"}</button>`).join("");
      $$("#bxStates button").forEach((b) => (b.onclick = () => { st = b.dataset.s; page = 0; load(); }));
      let ask = sb.from(book ? "box_book" : "box_stock").select("*", { count: "exact" });
      const w = words();
      if (w) ask = ask.or(["serial_no", "product", "brand", "batch", ...(book ? ["record_no"] : [])].map((k) => `${k}.ilike."%${w}%"`).join(","));
      if (batch) ask = ask.ilike("batch", batch.replace(/[%_\\]/g, "\\$&"));
      if (st && book) ask = st === "open" ? ask.eq("is_open", true) : ask.eq("state", st);
      const { data, error, count } = await ask.order("serial_no").range(page * PAGE, page * PAGE + PAGE - 1);
      if (!ok()) return;
      if (error) { $("#bxRes").innerHTML = `<div class="empty">${noSetup(error) ? "The box sheet needs the database updates <b>050 and 099</b>." : esc(error.message)}</div>`; $("#bxPages").innerHTML = ""; return; }
      const rows = data || [], total = count || 0;
      if (book) rows.forEach((r) => { r._st = r.state; });
      else { // before SQL 312: the status of each box of this page is worked out here
        const ser = rows.map((r) => r.serial_no);
        const [on, sd, ha] = await Promise.all([
          ser.length ? sb.from("customer_order_boxes").select("serial_no, customer_orders(order_no, status)").in("serial_no", ser).then((r) => r.data || [], () => []) : [],
          ser.length ? sb.from("box_sales").select("serial_no, invoice_no").in("serial_no", ser).then((r) => r.data || [], () => []) : [], hasArrival()]);
        if (!ok()) return;
        const ord = new Map(on.filter((x) => x.customer_orders && x.customer_orders.status !== "cancelled").map((x) => [x.serial_no, x.customer_orders])), sold = new Map(sd.map((x) => [x.serial_no, x]));
        rows.forEach((r) => { r._st = boxKey(r, ord.get(r.serial_no), sold.get(r.serial_no), ha); });
      }
      $("#bxN").textContent = `${qtyText(total)} box${total === 1 ? "" : "es"}${w ? " found" : ""}`;
      $("#bxRes").innerHTML = E.grid({ cols: [...(book ? [{ label: "Record No", html: (r) => (r.record_no ? `<b class="mono nw">${esc(r.record_no)}</b>` : "—") }] : []), { label: "Serial No", html: (r) => `<b class="mono">${esc(r.serial_no)}</b>` },
        { label: "Status", html: (r) => (r.is_open ? E.openBoxPill(r.pcs_left) : E.boxStatus.pill(r._st)) }, ...(book ? [{ label: "Purchase Order", get: (r) => r.order_no || r.invoice_no || "—" }] : []),
        { label: "Product", get: (r) => [r.product, r.brand && r.brand !== "-" ? r.brand : ""].filter(Boolean).join(" · ") }, { label: "CTN", get: (r) => r.ctn || "" },
        { label: "Style", get: (r) => r.style || "" }, { label: "Qty", num: true, get: (r) => qtyText(r.qty) }, ...(batch ? [] : [{ label: "Batch", get: (r) => r.batch || "" }]),
        { label: "Work Place", get: (r) => r.work_place || "—" }, { label: "Price", num: true, get: (r) => (num(r.price) ? peso(r.price) : "") }],
        rows, onRow: true, limit: 0, empty: w || st || batch ? "No box matches." : "No boxes yet. Press Add Box, or read your Google Sheet below." });
      E.bindGrid($("#bxRes"), rows, (r) => boxDialog(r, load));
      pages(total); E.setRecords(`Boxes: ${qtyText(total)}`);
    }
    $$("#bxSeg button").forEach((b) => (b.onclick = () => { mode = b.dataset.m; batch = st = ""; page = 0; load(); }));
    let t;
    $("#bxQ").addEventListener("input", (e) => { const v = e.target.value; clearTimeout(t); t = setTimeout(() => { if (v === q || !here()) return; q = v; page = 0; load(); }, 250); });
    $("#bxAdd").onclick = () => boxDialog(null, load);
    const src = () => sheetSection($("#bxSrc"), load).catch((err) => { if ($("#bxSrc")) $("#bxSrc").innerHTML = `<div class="empty">${esc(err.message)}</div>`; });
    src();
    await E.openBoxes([]); // 3.99.742: is SQL 313 there
    if (!here()) return;
    await load();
    const said = await autoRead().catch((err) => err.message || "The Google Sheet could not be read.");
    if (!said || !here()) return;
    if (said === "ok") { HAS_ARR = null; src(); load(); } else { $("#bxWarn").hidden = false; $("#bxWarn").innerHTML = `${ic("info")} <span>${esc(said)}</span>`; }
  };

  // GOOGLE SHEET AND CSV: read the sheet, a CSV file, the cost of one box, and the list with the status to download
  async function sheetSection(el, changed) {
    const [set, read, cnt] = await Promise.all([sb.from("ai_settings").select("*").in("key", ["box_sheet", "box_sheet_read", "box_cost"]),
      sb.from("ai_settings").select("value").eq("key", "box_sheet_read").maybeSingle(), sb.from("box_stock").select("serial_no", { count: "exact", head: true })]);
    if (set.error || cnt.error) { const e = set.error || cnt.error; el.innerHTML = `<div class="empty">${/ai_settings|box_stock|schema cache|PGRST20/.test(e.message || "") ? "The box database needs the database updates <b>050 and 099</b>. Run it in the Supabase SQL Editor." : esc(e.message)}</div>`; return; }
    const cfg = (set.data || []).find((x) => x.key === "box_sheet")?.value || {}, last = read.data?.value || null;
    const cost = num((set.data || []).find((x) => x.key === "box_cost")?.value?.amount) || 3200; // 3.99.52
    el.innerHTML = `
      <div class="fields wide bxs-sheet"><label for="bsUrl">Google Sheet Links (one per line: every sheet, or every tab, is read)</label>
        <textarea id="bsUrl" rows="3" data-case="keep" placeholder="https://docs.google.com/spreadsheets/d/…&#10;https://docs.google.com/spreadsheets/d/…">${esc((cfg.urls || (cfg.url ? [cfg.url] : [])).join("\n"))}</textarea>
        <label for="bsTab">Sheet (tab) Name</label><input type="text" id="bsTab" maxlength="60" data-case="keep" value="${esc(cfg.tab || "DATABASE")}">
        <label for="bsCost">Cost per Box</label><input type="number" id="bsCost" min="0" step="0.01" inputmode="decimal" value="${esc(String(cost))}"></div>
      <div class="btnrow"><button type="button" class="btn primary" id="bsRead">${ic("download")} Read Sheet</button>
        <label class="btn" for="bsCsv">${ic("upload")} Read a CSV File</label><button type="button" class="btn" id="bsOut">${ic("download")} Download with Status</button><input type="file" id="bsCsv" accept=".csv,text/csv" hidden><span class="muted" id="bsStep"></span></div>
      <p class="muted">${qtyText(cnt.count || 0)} boxes · ${last ? `last read ${esc(E.dateTime(last.read_at))}` : "not read yet"}</p>
      <small class="muted">Sheet access: Anyone with the link (Viewer)</small>`;
    const step = (t) => { if ($("#bsStep")) $("#bsStep").textContent = t; };
    const done = (n, msg) => { HAS_ARR = null; toast(msg || `${qtyText(n)} boxes saved.`); sheetSection(el, changed); changed(); };
    // 3.99.52: the cost of one box (the box search shows the total cost: cost × boxes)
    $("#bsCost").onchange = async () => {
      const v = Math.round(num($("#bsCost").value) * 100) / 100;
      if (!(v > 0)) return toast("Please enter the cost of one box.", true);
      const { error } = await sb.from("ai_settings").upsert({ key: "box_cost", value: { amount: v }, updated_by_name: S.profile?.full_name || null, updated_at: new Date().toISOString() });
      if (error) return fail(error, "Could not save the cost");
      toast(`Cost per box saved: PHP ${peso(v)}`);
    };
    $("#bsRead").onclick = async (e) => {
      const urls = sheetLinks($("#bsUrl").value), tab = $("#bsTab").value.trim();
      if (!urls.length) return toast("Please paste the link of your Google Sheet first.", true);
      e.target.disabled = true;
      try {
        await sb.from("ai_settings").upsert({ key: "box_sheet", value: { url: urls[0], urls, tab }, updated_by_name: S.profile?.full_name || null, updated_at: new Date().toISOString() });
        const { boxes, dup } = await readSheets(urls, tab, step);
        step(`Saving ${qtyText(boxes.length)} boxes…`);
        const n = await saveBoxes(boxes, `Google Sheets (${urls.length})`);
        done(n, `${qtyText(n)} boxes saved from ${urls.length} sheet${urls.length === 1 ? "" : "s"}.${dup ? ` ${qtyText(dup)} duplicate${dup === 1 ? "" : "s"} saved once.` : ""}`);
      } catch (err) { e.target.disabled = false; step(""); fail(err, "Could not read the sheet"); }
    };
    // 3.99.38: the box database with the STATUS of each box, to copy back into the Google Sheet (or open in Excel)
    $("#bsOut").onclick = async (e) => {
      e.target.disabled = true; step("Making the file…");
      try {
        const [st, on, sd, arr] = await Promise.all([E.allRows(() => sb.from("box_stock").select("*").order("serial_no")),
          E.allRows(() => sb.from("customer_order_boxes").select("serial_no, customer_orders(order_no, status)").order("id")), E.allRows(() => sb.from("box_sales").select("serial_no, invoice_no").order("serial_no")), hasArrival()]);
        if (st.error) throw st.error;
        const open = await E.openBoxes((st.data || []).map((b) => b.serial_no));
        const ord = new Map(), sold = new Map();
        for (const x of on.data || []) if (x.customer_orders && x.customer_orders.status !== "cancelled") ord.set(x.serial_no, x.customer_orders);
        for (const x of sd.data || []) sold.set(x.serial_no, x);
        const ex = [...new Set((st.data || []).flatMap((b) => Object.keys(b.extra || {})))];
        const cell = (v) => { const t = String(v ?? ""); return /[",\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; };
        const head = ["SERIAL NO", "PRODUCT", "BRAND", "CTN", "STYLE", "QTY", "BATCH", "PRICE", "DATE OF ARRIVAL", "WORK PLACE", ...ex, "STATUS", "ORDER NO", "INVOICE NO"];
        const lines = [head, ...(st.data || []).map((b) => { const o = ord.get(b.serial_no), s0 = sold.get(b.serial_no);
          return [b.serial_no, b.product, b.brand, b.ctn, b.style, b.qty, b.batch, num(b.price) ? num(b.price).toFixed(2) : "", b.arrival_date || "", b.work_place || "", ...ex.map((k) => b.extra?.[k] || ""),
            open.get(b.serial_no)?.is_open ? `OPEN BOX ${open.get(b.serial_no).pcs_left} PCS LEFT` : BOX_STATE[open.get(b.serial_no)?.state || boxKey(b, o, s0, arr)], o?.order_no || "", s0?.invoice_no || ""]; })];
        const blob = new Blob(["\ufeff" + lines.map((l) => l.map(cell).join(",")).join("\r\n")], { type: "text/csv;charset=utf-8" });
        const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = `Box-Database-Status-${isoToday()}.csv`; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 60000);
        step("");
      } catch (err) { step(""); fail(err, "Could not make the file"); }
      e.target.disabled = false;
    };
    $("#bsCsv").onchange = async (e) => {
      const f = e.target.files[0]; e.target.value = "";
      if (!f) return;
      step("Reading the file…");
      try {
        // 3.99.52: the file ADDS and UPDATES boxes; the boxes already saved stay (a duplicate is saved once)
        const csv = boxesOf(readCsv(await f.text()));
        if (!csv.length) throw new Error("No boxes found in the file (the serial no column is empty).");
        const have = await E.allRows(() => sb.from("box_stock").select("*").order("serial_no"));
        if (have.error) throw have.error;
        const { boxes, dup } = mergeBoxes([(have.data || []).map(fromDb), csv]);
        step(`Saving ${qtyText(boxes.length)} boxes…`);
        const n = await saveBoxes(boxes, `CSV ${f.name}`);
        done(n, `${qtyText(csv.length)} boxes read from the file · ${qtyText(n)} boxes in the database.${dup ? ` ${qtyText(dup)} duplicate${dup === 1 ? "" : "s"} saved once.` : ""}`);
      }
      catch (err) { step(""); fail(err, "Could not read the file"); }
    };
  }
})();
