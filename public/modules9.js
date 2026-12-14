/* EMON OVERRUNS E-PORTAL — 3.21 Employee ID Card.
   The card is 54 × 86 mm (3.99.605), front and back. Copy-resistant printing: fine-line guilloche waves, a security
   rosette behind the photo, microtext lines, a ghost photo and a dot background
   that may show COPY on a photocopy. The front carries a PDF417 barcode of the employee no (it opens Verify a Record).
   The back carries the emergency contact, a QR with the private card code (the employee signs in by scanning it and
   typing the password of the portal account, 3.28) and the signature of the Director who issued the card over the company name, address and email.
   Here: the card itself, the Director's ID Card tab (print / download, new card), the card in My Profile
   and the check of a scanned card. 3.23: on the screen the card shows DRAFT ONLY; the print is clean. The sign-in with the card is on the sign-in page (app.js). */
(function () {
  "use strict";
  const E = window.EO;
  const { sb, C, esc, mdy, $, $$, isAdmin, toast, fail, ic, busy, fullName } = E;
  const W = 54, H = 86; // 3.99.605: 54 x 86 mm
  // 3.99.243: the company stamp of the card: the round EMON OVERRUNS logo stamp (navy ink, the yellow shirt), clear background

  let uid = 0;

  // ---------- the security background (SVG in mm) ----------
  const n2 = (x) => x.toFixed(2);
  // fine sine lines across the card; two families of different colours cross each other
  function waves(color, y0, y1, lines, amp, len, phase, width = 0.07) {
    let d = "";
    for (let i = 0; i < lines; i++) {
      const base = y0 + ((y1 - y0) * i) / Math.max(1, lines - 1), ph = phase + i * 0.42;
      for (let x = -1, first = true; x <= W + 1; x += 0.8, first = false) d += `${first ? "M" : "L"}${n2(x)} ${n2(base + amp * Math.sin((x / len) * 2 * Math.PI + ph))}`;
    }
    return `<path d="${d}" fill="none" stroke="${color}" stroke-width="${width}"/>`;
  }
  // a rosette: closed curves r = R + a·sin(kθ + φ), turned a little each
  function rosette(cx, cy, R, a, k, curves, color, width = 0.06) {
    let d = "";
    for (let j = 0; j < curves; j++) {
      const ph = (j * 2 * Math.PI) / curves;
      for (let s = 0; s <= 180; s++) {
        const t = (s / 180) * 2 * Math.PI, r = R + a * Math.sin(k * t + ph);
        d += `${s ? "L" : "M"}${n2(cx + r * Math.cos(t))} ${n2(cy + r * Math.sin(t))}`;
      }
      d += "Z";
    }
    return `<path d="${d}" fill="none" stroke="${color}" stroke-width="${width}"/>`;
  }
  // The background tint is made of fine dots; inside the word COPY the dots are bigger and fewer, with the same tone.
  // A copier keeps the big dots and drops the fine ones, so COPY may appear on a photocopy.
  function copyTint(k, color) {
    const words = [];
    for (let y = 12; y < H; y += 17) for (let x = -6 + ((y / 17) % 2) * 13; x < W; x += 26) words.push(`<text x="${x}" y="${y}">COPY</text>`);
    const txt = `<g font-family="Arial, sans-serif" font-weight="900" font-size="9" transform="rotate(-28 27 43)">${words.join("")}</g>`;
    return `<defs>
        <pattern id="pf${k}" width="0.32" height="0.32" patternUnits="userSpaceOnUse"><circle cx="0.16" cy="0.16" r="0.085" fill="${color}"/></pattern>
        <pattern id="pc${k}" width="0.64" height="0.64" patternUnits="userSpaceOnUse"><circle cx="0.32" cy="0.32" r="0.17" fill="${color}"/></pattern>
        <mask id="mw${k}"><rect width="${W}" height="${H}" fill="#000"/><g fill="#fff">${txt}</g></mask>
        <mask id="mb${k}"><rect width="${W}" height="${H}" fill="#fff"/><g fill="#000">${txt}</g></mask>
        <linearGradient id="rb${k}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#e3f1ff"/><stop offset=".45" stop-color="#fdf3ff"/><stop offset=".75" stop-color="#fffbe8"/><stop offset="1" stop-color="#e8fff4"/></linearGradient>
      </defs>
      <rect width="${W}" height="${H}" fill="url(#rb${k})"/>
      <rect width="${W}" height="${H}" fill="url(#pf${k})" mask="url(#mb${k})" opacity=".55"/>
      <rect width="${W}" height="${H}" fill="url(#pc${k})" mask="url(#mw${k})" opacity=".55"/>`;
  }
  const MICRO = "EMON OVERRUNS · "; // 3.23: tiny company name in the blue foot (anti-copy microtext)
  const micro = (n) => esc(MICRO.repeat(n));
  // 3.99.563: the blue foot's microtext carries the office address (front and back)
  // 3.99.565: the office address in the foot, on ONE line, white and bold, so it reads on the printed card
  const FOOT = `<span class="idc-addr"><span>IGNACIO STREET ZONE 10 PASAY CITY METRO MANILA 1302</span></span>`;
  const bg = (k, front) => `<svg class="idc-bg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true">
      ${copyTint(k, "#b9c9e6")}
      ${waves("#8fb0e6", 20, 82, 16, 1.6, 19, 0.3)}${waves("#e3a3c8", 22, 84, 14, 1.2, 13, 2.1, 0.06)}
      ${front ? rosette(27, 32.8, 15.5, 2.3, 9, 14, "#7fa2e0") + rosette(27, 32.8, 11.2, 1.3, 13, 10, "#d9a441", 0.05) : rosette(27, 43, 20, 2, 11, 12, "#9fbbe9")}
      ${edgeWave("#c9a227")}
    </svg>`;
  const band = (k) => `<svg class="idc-bandbg" viewBox="0 0 ${W} 15" preserveAspectRatio="none" aria-hidden="true">
      <defs><linearGradient id="bd${k}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#1d4fb0"/><stop offset=".6" stop-color="#1d4fb0"/><stop offset="1" stop-color="#2f6fd6"/></linearGradient></defs>
      <rect width="${W}" height="15" fill="url(#bd${k})"/>
      <g opacity=".22">${waves("#ffffff", 1, 14, 8, 0.9, 11, 0.8, 0.06)}</g></svg>`;

  // 3.99.122: a wavy gold guilloche line round the card (1.3 mm in), and a microtext frame round the photo
  function edgeWave(color, inset = 1.3, amp = 0.35, step = 2.6) {
    const pts = [], x0 = inset, y0 = inset, x1 = W - inset, y1 = H - inset;
    const run = (ax, ay, bx, by, nx, ny) => { const len = Math.hypot(bx - ax, by - ay), n = Math.max(2, Math.round(len / 0.5));
      for (let i = 0; i <= n; i++) { const t = i / n, w = amp * Math.sin((t * len / step) * 2 * Math.PI); pts.push(`${n2(ax + (bx - ax) * t + nx * w)} ${n2(ay + (by - ay) * t + ny * w)}`); } };
    run(x0, y0, x1, y0, 0, 1); run(x1, y0, x1, y1, -1, 0); run(x1, y1, x0, y1, 0, -1); run(x0, y1, x0, y0, 1, 0);
    return `<path d="M${pts.join("L")}Z" fill="none" stroke="${color}" stroke-width=".12"/><path d="M${pts.join("L")}Z" fill="none" stroke="#1f4fa3" stroke-width=".05" transform="translate(.35 .35)" opacity=".7"/>`;
  }
  // 3.99.514: the photo frame: each side FILLED from corner to corner with whole words (EMON OVERRUNS · the EOID card no),
  // spaced evenly (the letters never squeezed), no dots in the corners. Every word is centred on its own spot (no
  // dominant-baseline: the same on every phone), so the words never touch the gold line or the photo.
  const AW = { " ": 278, "·": 333, "-": 333, ".": 278, A: 722, B: 722, C: 722, D: 722, E: 667, F: 611, G: 778, H: 722, I: 278, J: 556, K: 722, L: 611, M: 833,
    N: 722, O: 778, P: 667, Q: 778, R: 722, S: 667, T: 611, U: 722, V: 667, W: 944, X: 667, Y: 667, Z: 611 }; // Arial Bold widths (per 1000)
  const textW = (t, fs) => [...t].reduce((s, ch) => s + (AW[ch] ?? (/[0-9]/.test(ch) ? 556 : 667)), 0) * fs / 1000;
  function photoFrame(k, words) {
    // 3.99.518: drawn 10 times bigger inside (1 unit = 0.1 mm): a phone's own Print spreads the letters of very small words
    const w = 268, h = 308, fs = 8, band = 7.55, inset = 17.5, minGap = 4.5; // 3.99.572: 0.8 mm plain letters (heavy bold 0.7 mm filled in on paper) // band: the words in the middle between the gold line and the photo line
    const cycle = words.flatMap((x) => [String(x).toUpperCase(), "·"]);
    const tokens = (len) => {
      let best = [cycle[0]];
      for (let n = 1; n < 40; n++) {
        const t = Array.from({ length: n }, (_, i) => cycle[i % cycle.length]);
        if (t[t.length - 1] === "·") continue;
        const sum = t.reduce((s, x) => s + textW(x, fs), 0);
        if (sum + (t.length - 1) * minGap > len) break;
        best = t;
      }
      return best;
    };
    // the words of one side: from (x0, y0) along (dx, dy), each word turned by ang
    const printed = []; // 3.99.518: the same words for the phone's own Print (see .idc-pwords)
    const side = (x0, y0, dx, dy, len, ang) => {
      const t = tokens(len), ws = t.map((x) => textW(x, fs)), gap = t.length > 1 ? (len - ws.reduce((a, b) => a + b, 0)) / (t.length - 1) : 0;
      let at = t.length > 1 ? 0 : (len - ws[0]) / 2;
      return t.map((x, i) => {
        const c = at + ws[i] / 2, cx = x0 + dx * c, cy = y0 + dy * c; at += ws[i] + gap;
        printed.push(`<span style="left:${n2(cx)}mm;top:${n2(cy)}mm;transform:translate(-50%,-50%)${ang ? ` rotate(${ang}deg)` : ""};color:${x === "·" ? "#c9a227" : "#1d4fb0"}">${esc(x)}</span>`);
        return `<text x="${n2(cx)}" y="${n2(cy + fs * 0.35)}" text-anchor="middle"${ang ? ` transform="rotate(${ang} ${n2(cx)} ${n2(cy)})"` : ""} data-ang="${ang}" data-cx="${n2(cx)}" data-cy="${n2(cy)}" font-family="Arial, Helvetica, sans-serif" font-size="${fs}" font-weight="400" fill="${x === "·" ? "#c9a227" : "#1d4fb0"}">${esc(x)}</text>`;
      }).join("");
    };
    const lx = w - 2 * inset, ly = h - 2 * inset;
    return `<svg class="idc-pframe" viewBox="0 0 ${w} ${h}" aria-hidden="true" data-k="${k}" text-rendering="geometricPrecision">
      <rect x="1.2" y="1.2" width="${w - 2.4}" height="${h - 2.4}" fill="#fff" stroke="#c9a227" stroke-width="1.8"/>
      ${side(inset, band, 1, 0, lx, 0)}${side(inset, h - band, 1, 0, lx, 0)}${side(w - band, inset, 0, 1, ly, 90)}${side(band, h - inset, 0, -1, ly, -90)}</svg>
      <div class="idc-pwords" aria-hidden="true"><div>${printed.join("")}</div></div>`;
  }

  // ---------- the card ----------
  const nameSize = (n) => (n.length <= 16 ? 3.8 : n.length <= 22 ? 3.2 : n.length <= 30 ? 2.7 : 2.3);
  const val = (v) => (v ? esc(v) : "&nbsp;");
  // d: { em, card, photo, holderSig, dirSig, blood, appNo, qr }  (qr: a picture; empty on the screen)
  // 3.99.559: EMPLOYEE IDENTIFICATION CARD spread to the exact width of the company name (first letter to last letter)
  const SUB_FIT = `<small class="fit" aria-label="EMPLOYEE IDENTIFICATION CARD">${[..."EMPLOYEE IDENTIFICATION CARD"].map((c) => (c === " " ? `<i class="sp"></i>` : `<i>${c}</i>`)).join("")}</small>`;
  function front(d) {
    const k = ++uid, name = fullName(d.em).toUpperCase();
    return `<div class="idc-face idc-front">${bg(k, true)}
      <div class="idc-top">${band(k)}${E.logoHtml("idc-logo")}<div class="idc-co"><b>${esc(C.company.name)}</b>${SUB_FIT}</div></div>
      <div class="idc-gold"></div>
      ${photoFrame(k, [C.company.name, d.card?.card_no || d.em.employee_no])}
      <div class="idc-photo">${d.photo ? `<img class="idc-pic" src="${esc(d.photo)}" alt="">` : `<span>PHOTO</span>`}</div>
      ${d.photo ? `<div class="idc-ghost"><img src="${esc(d.photo)}" alt=""><span>${esc(`${d.card.card_no} `.repeat(14))}</span></div>` : ""}
      <div class="idc-name" style="font-size:${nameSize(name)}mm">${esc(name)}</div>
      <div class="idc-pos"><span>${esc((d.em.position || "EMPLOYEE").toUpperCase())}</span></div>
      <div class="idc-rows"><div><small>EOID NO</small><b>${esc(d.card.card_no)}</b></div>
        <div><small>VALID UNTIL</small><b>${esc(mdy(d.card.valid_until))}</b></div></div>
      <div class="idc-bar"><img src="${esc(E.pdf417DataUrl(String(d.card?.card_no || E.eoidNo(d.em.employee_no) || d.em.employee_no).toUpperCase()))}" alt="PDF417 barcode"></div>
      <div class="idc-hsig">${d.holderSig ? `<img src="${esc(d.holderSig)}" alt="">` : ""}<i></i><small>HOLDER'S SIGNATURE</small></div>
      <div class="idc-foot">${FOOT}<b>${esc(d.serial || d.card.card_no)}</b></div>
    </div>`;
  }
  // 3.99.558: the card back's top right (beside the emergency name and contact no): a fine wave ribbon in blue and gold with
  // a light COPY · COPY in it, like the stickers; it fades in from the left and stays behind the writing
  // 3.99.602: no longer on the card back (the Director asked; the hidden COPY in the background stays)
  const copyWave = (k) => {
    let w = "";
    for (let i = 0; i < 14; i++) {
      let d = "";
      for (let x = 0; x <= 260; x += 4) d += `${x ? "L" : "M"}${x},${(70 + Math.sin(x / 30 + i * .22) * (22 + i * 1.6) + Math.sin(x / 9 + i * .5) * 1.5).toFixed(1)}`;
      w += `<path d="${d}" stroke="${i % 4 === 3 ? "#b8901e" : "#1d4fb0"}"/>`;
    }
    const id = "idcw" + k;
    return `<svg class="idc-cwave" viewBox="0 0 260 140" preserveAspectRatio="none" aria-hidden="true"><defs><linearGradient id="${id}g" x1="0" x2="1"><stop offset="0" stop-color="#fff" stop-opacity="0"/><stop offset=".3" stop-color="#fff"/><stop offset="1" stop-color="#fff"/></linearGradient>
      <mask id="${id}"><rect width="260" height="140" fill="url(#${id}g)"/></mask></defs><g mask="url(#${id})"><g fill="none" stroke-width=".55" opacity=".42">${w}</g>
      <g fill="#1d4fb0" opacity=".14" font-family="Arial Black, Arial, sans-serif" font-size="30" font-weight="900"><text x="95" y="60" text-anchor="middle">COPY</text><text x="200" y="106" text-anchor="middle">COPY</text></g></g></svg>`;
  };
  // 3.99.558: the card back carries the SAME security sticker as the papers again (the old template), at its old small size
  // (3.99.563: back to it, after 3.99.560-562 made it wider): the ghost photo with the EOID beside it; square corners, no COPY
  function oldSticker(d) {
    const em = d.em, ref = d.card.card_no; // 3.99.565: the holder's EOID (not the UID); the gold strip: only the digital signature no (EOES) of who approved
    const by = E.eoidNo?.(E.eoidOf?.(d.card.issued_by) || E.eoidOf?.(E.directorId?.("EMON HASAN"))) || "";
    // 3.99.566: the gold strip: the DATE THE STICKER WAS ISSUED (left; the card's issue date before SQL 219) and the digital signature no (right)
    const at = d.stickerAt || d.card.issued_at, issued = at ? `ISSUED ${mdy(at).toUpperCase().replace(/^([A-Z]{3})[A-Z]*/, "$1")}` : "";
    return `${d.photo ? `<div class="idc-ghost b2"><img src="${esc(d.photo)}" alt=""><span>${esc(`${d.card.card_no} `.repeat(14))}</span></div>` : ""}
      <div class="idc-miniseal">${E.secSeal ? E.secSeal(ref, { code: d.seal || "", trx: d.card.id || "", by, copy: false, micro: [issued, d.esign || ""].filter(Boolean), lines: [fullName(em).toUpperCase(), (em.position || "EMPLOYEE").toUpperCase()] }) : ""}</div>`;
  }
  const eoidStamp = (s) => ({ ...s, eoid: E.eoidNo ? E.eoidNo(s.eoid) : s.eoid }); // 3.99.553: the stamp shows the EOID
  function back(d) {
    const k = ++uid, em = d.em, site = String(C.company.website || "").replace(/^https?:\/\//, "").replace(/\/$/, "");
    const row = (l, v, cls = "") => `<div class="idc-er ${cls}"><small>${l}</small><b>${val(v)}</b></div>`;
    return `<div class="idc-face idc-back">${bg(k, false)}
      <div class="idc-bhead">${band(k)}<span>IN CASE OF EMERGENCY, PLEASE NOTIFY</span></div><div class="idc-gold b"></div>
      <div class="idc-emg">${row("NAME", em.emergency_name)}${row("CONTACT NO", em.emergency_phone)}${row("ADDRESS", em.emergency_address, "two")}</div>
      <div class="idc-qrrow"><div class="idc-qr">${d.qr ? `<img src="${esc(d.qr)}" alt="QR code">` : `<span>${ic("key")}<br>QR CODE<br>ON THE<br>PRINTED CARD</span>`}</div>
        <div class="idc-qrtxt"><b class="idc-scan">SCAN TO SIGN IN</b>
          <small>CARD NO</small><b class="mono">${esc(d.card.card_no)}</b><small>ISSUED</small><b>${esc(mdy(d.card.issued_at))}</b>
          <small>VALID UNTIL</small><b>${esc(mdy(d.card.valid_until))}</b>${d.appNo ? `<small>APPLICATION NO</small><b class="mono">${esc(d.appNo)}</b>` : ""}</div></div>
      <div class="idc-sign"><div class="idc-sigpic">${d.dirSig ? `<img src="${esc(d.dirSig)}" alt="">` : ""}</div><i></i>
        ${E.stampHtml ? E.stampHtml(E.stampOf ? eoidStamp(E.stampOf(d.card.issued_by, d.dirName || "", d.dirTitle === "REGIONAL DIRECTOR" ? "" : d.dirTitle || "", true)) : { name: d.dirName || "", pos: d.dirTitle || "" }) : `<b>${esc(d.dirName || "")}</b><small class="idc-dtitle">${esc(d.dirTitle || "REGIONAL DIRECTOR")}</small>`}</div>
      <p class="idc-note">Property of ${esc(C.company.name)} · not transferable · if found, please return it.<br><b>Verify this card: ${esc(site || "emonoverruns.online")}/verify</b></p>
      <div class="idc-bsec fit">${oldSticker(d)}</div>
      <div class="idc-foot">${FOOT}<b>${esc(d.serial || d.card.card_no)}</b></div>
    </div>`;
  }
  // The print: front and back side by side, dotted lines to cut. 3.99.522: at the top of the A4 paper, no corner marks
  const sheet = (d) => `<div class="idc-sheet"><div class="idc-pair print">${front(d)}<div class="idc-fold"></div>${back(d)}</div></div>`;

  // 3.99.599: the Director's signature on the card in BLACK ink (the red one or the uploaded one): the paper clear, every line black
  const INKS = new Map();
  async function blackInk(src) {
    if (!src) return "";
    if (INKS.has(src)) return INKS.get(src);
    let out = src;
    try {
      const img = await new Promise((ok, bad) => { const i = new Image(); i.onload = () => ok(i); i.onerror = bad; i.src = src; });
      const c = document.createElement("canvas"); c.width = img.naturalWidth; c.height = img.naturalHeight;
      const x = c.getContext("2d", { willReadFrequently: true }); x.drawImage(img, 0, 0);
      const d = x.getImageData(0, 0, c.width, c.height), px = d.data;
      for (let i = 0; i < px.length; i += 4) {
        const mn = Math.min(px[i], px[i + 1], px[i + 2]), a = px[i + 3] * Math.max(0, Math.min(1, (235 - mn) / 60));
        px[i] = px[i + 1] = px[i + 2] = 17; px[i + 3] = a; // near-white paper: clear; the ink: black
      }
      x.putImageData(d, 0, 0); out = c.toDataURL("image/png");
    } catch { /* keep the picture as it is */ }
    INKS.set(src, out); return out;
  }
  // Everything the card shows: the photo, the holder's signature, the signature of the Director who issued it, the blood type.
  async function cardData(em, card) {
    const [photo, prof, app, , dirEmp, esign] = await Promise.all([
      em.photo_path ? E.signedUrl(em.photo_path, 3600) : "",
      em.profile_id ? sb.from("profiles").select("signature_path, signature_status").eq("id", em.profile_id).maybeSingle() : { data: null },
      em.job_application_id ? sb.from("job_applications").select("blood_group, application_no").eq("id", em.job_application_id).maybeSingle() : { data: null },
      Promise.all([E.loadSignatures(), card.issued_by ? E.loadSigners?.([card.issued_by]) : null]), // 3.99.240: and the issuer's name, position, EOID
      // 3.99.124: the title of the Director who approved (issued) the card, for its back
      card.issued_by ? sb.from("employees").select("position").eq("profile_id", card.issued_by).maybeSingle().then((r) => r.data, () => null) : null,
      // 3.99.565: the DIGITAL SIGNATURE (Digital Signature no, EOES-…) of who approved the card: the first signature of the card record
      card.id ? Promise.resolve(sb.from("esign_log").select("serial").eq("table_name", "employee_cards").eq("record_id", String(card.id)).order("at", { ascending: true }).limit(1)).then((r) => r.data?.[0]?.serial || "", () => "") : ""
    ]);
    const sigPath = prof.data?.signature_status === "approved" ? prof.data.signature_path : em.signature_path; // 3.99.505: or the one the Director added (SQL 207)
    // 3.99.508: the ID card shows the signatures EXACTLY as uploaded (the holder's and the Director's), never the red one
    const sig = sigPath ? (await E.uploadedSignature(sigPath)) || (await E.signaturePic(sigPath, `${em.first_name || ""} ${em.last_name || ""}`)) : "";
    const dirRaw = card.issued_by || card.issued_by_name ? await E.directorSignatureRaw(card.issued_by, card.issued_by_name).catch(() => "") : "";
    const dirPic = await blackInk(dirRaw || E.approvedBy(card.issued_by, card.issued_by_name, card.issued_at)?.pic || ""); // 3.99.599
    return { em, card, photo, holderSig: sig, dirSig: dirPic, blood: app.data?.blood_group || em.blood_group || "", appNo: card.application_no || app.data?.application_no || "",
      esign: String(esign || "").toUpperCase(), dirName: String(card.issued_by_name || "").toUpperCase(), dirTitle: String(dirEmp?.position || "REGIONAL DIRECTOR").toUpperCase() };
  }

  // ---------- the Director's ID Card tab on the employee profile ----------
  // relayout (3.99.550): a final card file made again in the NEW LAYOUT, with the same card data (card no, issued, valid until,
  // the QR code and the seal: both stay the same, so the printed card keeps working)
  async function storeIssuedCard(employeeId, fresh = false, relayout = false) {
    const { data: employee, error: empError } = await sb.from("employees").select("*").eq("id", employeeId).single();
    if (empError) throw empError;
    const { data: card, error: cardError } = await sb.from("employee_cards").select("*").eq("employee_id", employeeId).eq("status", "active").single();
    if (cardError) throw cardError;
    const bucket = sb.storage.from("eoid-originals"), path = card.card_no + ".pdf";
    const { data: files, error: listError } = await bucket.list("", { search: path });
    if (listError) throw listError;
    // 3.99.606: the card file is saved ONCE and is FINAL from then on (new data: a reissue, a new card)
    const saved = files.some(file => file.name === path);
    if (saved && !relayout) return; // 3.99.606: a saved card file is FINAL (locked); 3.99.611: made once more only with the Director's current signature
    await E.needLib("bwip");
    const data = await cardData(employee, card);
    if (employee.photo_path && !data.photo) throw new Error("Employee photo unavailable");
    const { data: code, error } = await sb.rpc("employee_card_code", { p_card: card.id });
    if (error || !code) throw error || new Error("Card code unavailable");
    const qr = E.qrDataUrl(code);
    if (!qr) throw new Error("Card QR unavailable");
    const [seal] = await Promise.all([E.sealCode("idcard", card.card_no), E.eoidsReady?.()]); // 3.99.553: and the EOIDs (the stamp)
    const desk = document.createElement("div");
    desk.className = "pv-desk";
    desk.style.cssText = "position:fixed;top:0;left:-320mm;width:210mm;pointer-events:none";
    desk.setAttribute("aria-hidden", "true");
    desk.innerHTML = `<div class="page bare">${sheet({ ...data, seal, serial: E.sealSerial?.("idcard", card.card_no) || "", stickerAt: E.sealDate?.("idcard", card.card_no) || "", qr })}</div>`; // 3.99.511: no TRX ID on the ID card
    document.body.appendChild(desk);
    try {
      await E.documentCards(desk, card.issued_at);
      await Promise.all(Array.from(desk.querySelectorAll("img[src]"), image => image.decode()));
      E.fitSealLines?.(desk); // 3.99.577: a long name on the sticker fits
      const file = await E.renderPdf(desk);
      const { error: uploadError } = await bucket.upload(path, file, { contentType: "application/pdf", upsert: saved });
      if (uploadError && String(uploadError.statusCode) !== "409" && uploadError.error !== "Duplicate") throw uploadError;
    } finally {
      desk.remove();
    }
  }

  const pendingSaves = new Map();
  const queuePrefix = () => "eoPendingCardPdf:" + E.S.profile.id + ":";
  function saveApprovedCard(employeeId) {
    const key = queuePrefix() + employeeId;
    if (pendingSaves.has(key)) return pendingSaves.get(key);
    try { localStorage.setItem(key, "1"); } catch {}
    const job = storeIssuedCard(employeeId).then(() => {
      try { localStorage.removeItem(key); } catch {}
      return true;
    }).catch(err => {
      const missingBucket = /bucket not found/i.test(err.message || "");
      toast(missingBucket ? "ID card PDF storage is not set up. Run supabase/eoid_original_pdfs.sql, then reopen the dashboard." : "ID card PDF pending: " + (err.message || "Storage unavailable") + ". Reopen the dashboard to retry.", true);
      return false;
    }).finally(() => pendingSaves.delete(key));
    pendingSaves.set(key, job);
    return job;
  }

  // 3.99.550: THE NEW CARD LAYOUT for the cards already released: a saved card file older than this layout is made again by
  // itself (the Director on the portal), with all its data kept: the EOID card no, the dates, the QR code, the seal, the Director
  // 3.99.577: every card made again once more (the latest employee data, the Director's new signature, no fee); and from now
  // on a card file older than the Director's signature (a new signature uploaded) is made again by itself too
  // 3.99.606: SAVED ID CARDS ARE LOCKED (FINAL): no automatic remake when the portal opens or when a card is opened
  // 3.99.611: THE DIRECTOR'S CURRENT SIGNATURE ON ALL ID CARDS: every active card saved before SIGN_AT is made ONE more time
  // (the same card no, QR, dates and seal; card size 54 x 86 mm), quietly with no message, then it is locked again
  // 3.99.612: A NEW SIGNATURE UPLOADED BY THE DIRECTOR goes on all active cards by itself: a card file older than the
  // signature (its upload time is in its file name, Signature_<time>.png) is made once more, quietly, then locked again
  const SIGN_AT = Date.parse("2026-12-12T07:00:00Z");
  let resignRun = null, resignAgain = false;
  function resignCards() {
    if (!isAdmin()) return null;
    if (resignRun) { resignAgain = true; return resignRun; } // a signature saved while cards are being made: one more round after
    resignRun = (async () => {
      const list = (await E.loadSignatures?.(true).catch(() => [])) || []; // the signature uploaded last
      const boss = list.find((d) => String(d.full_name || "").trim().toUpperCase() === "EMON HASAN");
      const cut = Math.max(SIGN_AT, Number(/Signature_(\d{12,})/.exec(boss?.signature_path || "")?.[1]) || 0);
      const { data: files, error } = await sb.storage.from("eoid-originals").list("", { limit: 1000 });
      if (error) return;
      const old = (files || []).filter((f) => /\.pdf$/i.test(f.name) && Date.parse(f.updated_at || f.created_at || "") < cut).map((f) => f.name.replace(/\.pdf$/i, ""));
      if (!old.length) return;
      const { data: cards } = await sb.from("employee_cards").select("employee_id, card_no").in("card_no", old).eq("status", "active");
      if (!(cards || []).length) return;
      for (const c of cards) {
        if (!isAdmin()) return;
        await storeIssuedCard(c.employee_id, true, true).catch((e) => console.warn("card signature:", c.card_no, e?.message || e));
      }
    })().finally(() => { resignRun = null; if (resignAgain) { resignAgain = false; resignCards(); } });
    return resignRun;
  }
  async function retryCardPdfs() {
    if (!isAdmin()) return;
    setTimeout(() => resignCards(), 4000); // after the dashboard is drawn
    const prefix = queuePrefix();
    let keys;
    try { keys = Object.keys(localStorage).filter(key => key.startsWith(prefix)); } catch { return; }
    for (const key of keys) {
      if (!isAdmin() || prefix !== queuePrefix()) return;
      await saveApprovedCard(key.slice(prefix.length));
    }
  }

  const STATE = { active: "ACTIVE", replaced: "REPLACED", revoked: "ENDED", blocked: "BLOCKED", blacklisted: "BLACKLISTED", cancelled: "CANCELLED" };
  // 3.99.390: THE ID CARD STEPS (SQL 170): generated → waiting for printing → arrived office → received office
  // (the employee is told to collect it) → collected (signed record uploaded) → active (the Director). Older cards: activate directly.
  const STEPS = [["generated", "GENERATED"], ["waiting_print", "WAITING FOR PRINTING"], ["arrived", "ARRIVED OFFICE"], ["received", "RECEIVED OFFICE"], ["collected", "COLLECTED"], ["active", "ACTIVE"]];
  const stepOf = (c) => c ? (c.stage || (c.activated_at ? "active" : "old")) : "";
  // 3.99.450: THE ID CARD JOURNEY, step by step, from the job application to the employee's own PIN (done: green with the
  // date; the next step: gold with NEXT)
  const JSTEPS = [["sub", "APPLICATION"], ["appr", "APPROVED"], ["ready", "PHOTO & SIGNATURE"], ["generated", "GENERATED"], ["waiting_print", "PRINTING"],
    ["arrived", "ARRIVED OFFICE"], ["received", "RECEIVED OFFICE"], ["collected", "COLLECTED"], ["active", "ACTIVE"]]; // 3.99.578: no PIN step (one login password)
  const JICON = { sub: "doc", appr: "verified", ready: "camera", generated: "idcard", waiting_print: "print", arrived: "building", received: "inbox", collected: "handshake", active: "taskalt" };
  const shortDay = (iso) => { const [, m, d] = String(iso || "").slice(0, 10).split("-"); return m ? `${["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"][+m - 1]} ${+d}` : ""; };
  function journeyHtml({ sub, appr, ready, card, pin }) {
    const at = stepOf(card), k = !card ? -1 : at === "old" ? 4 : STEPS.findIndex(([v]) => v === at), log = Array.isArray(card?.steps) ? card.steps : [];
    const when = { sub: sub?.at, appr: appr?.at, pin: pin?.set ? pin.set_at : null }, done = { sub: !!sub, appr: !!appr, ready: !!card || !!ready, pin: !!pin?.set };
    STEPS.forEach(([v], i) => { done[v] = k >= i; const e = log.filter((x) => x.step === v).pop(); if (e) when[v] = e.at; });
    if (card && !when.generated) when.generated = card.issued_at;
    const next = JSTEPS.findIndex(([v]) => !done[v]), n = JSTEPS.filter(([v]) => done[v]).length, pc = Math.round(n * 100 / JSTEPS.length);
    // 3.99.627: a progress bar and a timeline: each step with its own icon, done = green with the date, the next step = gold
    return `<div class="idj-prog"><div><small>${next >= 0 ? "NEXT STEP" : "ALL DONE"}</small><b>${next >= 0 ? esc(JSTEPS[next][1]) : "CARD ACTIVE"}</b></div><span><b>${pc}%</b><small>${n} of ${JSTEPS.length} done</small></span>
      <i style="--p:${pc}%"></i></div>
      <ol class="idj">${JSTEPS.map(([v, l], i) => `<li class="${done[v] ? "done" : i === next ? "next" : ""}"><span class="idj-dot">${ic(done[v] ? "check" : JICON[v] || "doc")}</span><b>${l}</b>
      <small>${done[v] && when[v] ? esc(shortDay(when[v])) : done[v] ? "DONE" : v === "pin" && pin?.one_time ? "ONE-TIME PIN GIVEN" : i === next ? "NEXT" : "WAITING"}</small></li>`).join("")}</ol>`;
  }
  // 3.99.460: the card's SYSTEM LOG, small, newest first: every step with when and who
  const pinStateOf = (empId) => Promise.resolve(sb.rpc("employee_pin_state", { p_employee: empId })).then((r) => (r.error ? null : r.data), () => null);
  // the job application page: where the new employee's ID card is
  async function cardJourneyBox(a, el) {
    if (!el || !isAdmin()) return;
    let em = null, card = null, sig = null, pin = null;
    if (a.employee_id) {
      const [e, c] = await Promise.all([sb.from("employees").select("*").eq("id", a.employee_id).maybeSingle(),
        sb.from("employee_cards").select("*").eq("employee_id", a.employee_id).eq("status", "active").maybeSingle()]);
      em = e.data; card = c.data;
      if (em?.profile_id) sig = (await sb.from("profiles").select("signature_status").eq("id", em.profile_id).maybeSingle()).data;
      pin = await pinStateOf(a.employee_id);
    }
    if (!el.isConnected) return;
    const ready = !!(em && em.photo_path && (sig?.signature_status === "approved" || em.signature_path));
    el.innerHTML = `<section class="idj-box"><div class="idj-h"><h3>${ic("user")} Identification Card</h3>${em ? `<a class="btn small" href="#employee/${esc(em.id)}">Open ID Card</a>` : ""}</div>
      ${journeyHtml({ sub: { at: a.created_at }, appr: a.status === "approved" ? { at: a.approved_at } : null, ready, card, pin })}</section>`;
  }
  // the paper the employee signs when the card is handed over: all the card data, a coded QR, front and back
  async function collectionRecord(em, card, d) {
    const seal = E.sealCode ? await E.sealCode("idcard", card.card_no).catch(() => "") : "";
    const qr = E.qrDataUrl(`EMONIDC|${card.card_no}|${seal || card.id.replace(/-/g, "").slice(0, 16).toUpperCase()}`);
    const nm = fullName(em).toUpperCase(), cell = (k, v, mono) => `<th>${k}</th><td${mono ? ' class="mono"' : ""}>${esc(v || "—")}</td>`,
      pairRows = (cs) => { const r = []; for (let i = 0; i < cs.length; i += 2) r.push(`<tr>${cs[i]}${cs[i + 1] || "<th></th><td></td>"}</tr>`); return r.join(""); }; // 3.99.400: label | value | label | value, lined up
    // 3.99.393: the application, the fee receipt and the card's step
    const [app] = await Promise.all([ // 3.99.577: no ID card fee
      em.job_application_id ? sb.from("job_applications").select("application_no, created_at").eq("id", em.job_application_id).maybeSingle().then((r) => r.data, () => null) : null]);
    const stepName = (STEPS.find(([v]) => v === stepOf(card)) || [, "NOT ACTIVATED"])[1];
    // 3.99.402: the Director's own blue name stamp (name, EOID, date) under Released By, as on the shop papers
    await E.loadSignatures?.().catch(() => {}); const did = E.directorId?.("EMON HASAN"); await E.loadSigners?.([did].filter(Boolean)).catch(() => {});
    const bs = E.stampOf?.(did, "EMON HASAN", "", true) || {};
    const boss = E.stampHtml?.({ ...bs, name: "EMON HASAN", eoid: bs.eoid || "EO-20260601", boss: true, date: mdy(card.collected_at || E.isoToday()).toUpperCase() }) || `<b>EMON HASAN</b>`;
    // 3.99.394: a one-time TEMPORARY PIN for the employee, printed on this paper (SQL 173)
    const page = `<div class="idcol">${E.printHead ? E.printHead("EMPLOYEE IDENTIFICATION CARD", `<div class="soa-no"><small>CARD NO</small><b class="mono">${esc(card.card_no)}</b><small>${esc(mdy(E.isoToday()).toUpperCase())}</small></div>`).replace('<i class="ph-gl"></i>', '<i class="ph-gl"></i><div class="ph-sub">COLLECTION · PHYSICAL CARD</div>') : `<h2>COLLECTION · EMPLOYEE IDENTIFICATION CARD</h2>`}
      <div class="idcol-top"><table class="idcol-t"><tbody>
        ${pairRows([cell("APPLICATION NO", card.application_no || app?.application_no || d.appNo, 1), cell("APPLICATION DATE", mdy(app?.created_at || em.created_at).toUpperCase()), cell("NAME", nm), cell("POSITION", String(em.position || "").toUpperCase()), cell("CARD NO", card.card_no, 1), cell("ISSUED", mdy(card.issued_at).toUpperCase()), cell("VALID UNTIL", mdy(card.valid_until).toUpperCase()), cell("RECEIVED AT OFFICE", card.received_at ? mdy(card.received_at).toUpperCase() : "—"), cell("STATUS", stepName)])}</tbody></table>
        <div class="idcol-qr">${qr ? `<img src="${qr}" alt="">` : ""}<small>SCAN TO VERIFY</small></div></div>
      <div class="idcol-cards">${front(d)}${back(d)}</div>
      <div class="idcol-terms"><h4>IMPORTANT</h4><ol>
        <li>THIS CARD IS THE PROPERTY OF EMON OVERRUNS. IT IS FOR THE NAMED EMPLOYEE ONLY AND MUST NOT BE LENT OR COPIED.</li>
        <li>A LOST OR STOLEN CARD MUST BE REPORTED AT ONCE SO IT CAN BE BLOCKED.</li>
        <li>THE CARD IS RETURNED TO THE OFFICE WHEN THE EMPLOYMENT ENDS.</li>
        <li>EMON OVERRUNS MAY FREEZE, BLACKLIST OR CANCEL THIS CARD AT ANY TIME IF ANY COMPANY RULE IS NOT FOLLOWED.</li>
        <li>MISUSE, COPYING OR LENDING OF THE CARD MAY LEAD TO DISCIPLINARY ACTION.</li></ol></div>
      <div class="idcol-stampbox"><div class="idcol-agree"><b>☑ I HAVE READ AND I AGREE</b><span>I, ${esc(nm)}, have read and agree to all the rules above, and I received my Employee ID card ${esc(card.card_no)} in good condition.</span></div><div class="idcol-rstamp"><b><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12.5l5 5L20 6.5" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"/></svg>RELEASED</b><small>${esc(E.shopDate ? E.shopDate(card.collected_at || E.isoToday()) : mdy(card.collected_at || E.isoToday()).toUpperCase())}</small><i>EMON OVERRUNS OFFICE</i></div></div>
      <div class="idcol-sign"><div><div class="sl"></div><small>RECEIVED BY · SIGNATURE</small></div>
        <div><div class="sl"></div><small class="idcol-by">ISSUED BY</small><div class="idcol-boss">${boss}</div></div></div></div>`;
    E.openPreview(`ID CARD COLLECTION ${nm} ${card.card_no}`, [page], { trx: card.id, locked: true }); // 3.99.555: locked
  }
  // 3.99.471: ID CARD REISSUE APPLICATION; 3.99.529: the EOID CARD APPLICATION (renewal / reissue, with the employee's details,
  // Next · Next · Submit) is in modules18.js (E.cardApply); this name stays for the pages that call it
  const reissueForm = (after, kind = "reissue") => E.cardApply?.({ kind, after });
  const eoidOf = (em) => ({ eoid: em.employee_no || "", name: `${em.first_name || ""} ${em.last_name || ""}`.trim().toUpperCase() });
  // 3.99.527: AFTER SUBMIT: the application no, and the form to DOWNLOAD (PDF) or PRINT, to sign and give to the office
  function appSubmitted(refNo, row, kind = row?.kind || "reissue") {
    const d = E.modal("Application Submitted", `<div class="ria-done"><span class="ria-done-ic">${ic("check")}</span>
        <small>${kind === "renewal" ? "RENEWAL" : "REISSUE"} · APPLICATION NO</small><b class="mono">${esc(refNo || "")}</b>
        <p>Submitted. ${kind === "renewal" ? "Your card works until the new card is ready." : "The card is on hold until the Director decides."}<br>Download or print the <b>application form</b>, sign it, and give it to the office.</p></div>`,
      `<button type="button" class="btn" data-x>Close</button>${row ? `<button type="button" class="btn" id="riDl">${ic("download")} Download Form</button><button type="button" class="btn primary" id="riPr">${ic("print")} Print Form</button>` : ""}`, { cls: "ria-done-m" });
    $("[data-x]", d.el).onclick = () => d.close();
    if (!row) return;
    $("#riDl", d.el).onclick = () => { d.close(); printReissueApp(row, "download"); };
    $("#riPr", d.el).onclick = () => { d.close(); printReissueApp(row, "print"); };
  }
  // the employee's signature: the approved one on the profile, else the one on the employee record (3.99.527)
  async function empSignature(em) {
    const p = em?.profile_id ? await sb.from("profiles").select("signature_path, signature_status").eq("id", em.profile_id).maybeSingle().then((x) => x.data, () => null) : null;
    const path = p?.signature_status === "approved" ? p.signature_path : em?.signature_path;
    return path ? (await E.uploadedSignature?.(path).catch(() => "")) || "" : "";
  }
  // 3.99.523: the printed EMPLOYEE ID CARD APPLICATION FORM (one A4, laid out like the job application form): the employee,
  // the current card, the reason, the fee, the declaration and the two signatures (the Director's stamp once approved)
  function reissueAppPage(r, em, card, photo, sig = "") {
    const nm = fullName(em).toUpperCase(), pos = String(em.position || "").toUpperCase();
    const ok = ["approved", "done"].includes(r.status), sign = ok && r.decided_by_name ? E.approvedBy(null, r.decided_by_name, r.decided_at) : null;
    const rn = r.kind === "renewal"; // 3.99.529: a RENEWAL (the card works until the new card) or a REISSUE (the card on hold)
    const st = { pending: rn ? "FOR THE DIRECTOR'S REVIEW" : "FOR THE DIRECTOR'S REVIEW · CARD ON HOLD", approved: "APPROVED · NEW CARD TO BE MADE", done: "APPROVED · NEW CARD MADE", rejected: "NOT APPROVED" }[r.status] || String(r.status || "").toUpperCase();
    // the details the employee changed on the form (saved when approved): the new value of each
    const ch = r.changes && typeof r.changes === "object" ? r.changes : null;
    const chCells = !ch ? [] : [["phone", "Phone"], ["address", "Present Address"], ["permanent_address", "Permanent Address"], ["date_of_birth", "Date of Birth"], ["birth_place", "Birth Place"],
      ["gender", "Gender"], ["religion", "Religion"], ["blood_group", "Blood Group"], ["father_name", "Father's Name"], ["mother_name", "Mother's Name"], ["spouse_name", "Wife's / Husband's Name"],
      ["id_type", "ID Type"], ["id_number", "ID Number"], ["emergency_name", "Emergency Contact"], ["emergency_relation", "Relationship"], ["emergency_phone", "Emergency Contact No"], ["emergency_address", "Emergency Address"]]
      .filter(([k]) => k in ch).map(([k, l]) => [l, k === "date_of_birth" ? mdy(ch[k]) : String(ch[k] ?? "").toUpperCase() || "— (CLEARED)", /address/.test(k)]);
    return `<div class="ja-head ria-paper">
        <div class="ja-main">
          <div class="ja-left">${E.logoHtml("ph-logo")}<div><div class="ph-co">${esc(C.company.name)}</div><div class="ph-addr">${esc(C.company.address.join(", "))}<br>${esc(C.company.email)}${E.siteText()}</div></div></div>
          <div class="ja-ids"><div><span>Application No</span><b class="mono">${esc(r.ref_no || "")}</b></div><div><span>Name</span><b>${esc(nm)}</b></div>
            <div><span>Employee No</span><b class="mono">${esc(em.employee_no || "")}</b></div><div><span>Position</span><b>${esc(pos)}</b></div>
            ${ok ? `<div class="ja-appr">( APPROVED ) ${esc(mdy(r.decided_at))}</div>` : ""}</div></div>
        <div class="ja-pcol"><div class="ja-photo">${photo ? `<img src="${esc(photo)}" alt="">` : "PHOTO"}</div>
          <div class="ja-sig">${sig ? `<img src="${esc(sig)}" alt="">` : ""}</div><small>SIGNATURE</small></div></div>
      <div class="ph-title">EMPLOYEE ID CARD APPLICATION FORM</div>
      ${E.box("Employee Details", `<div class="pgrid2">${E.cell("Full Name", nm, "hl")}${E.cell("Employee No", em.employee_no)}${E.cell("Position", pos)}${E.cell("Date Hired", mdy(em.date_hired))}
        ${E.cell("Phone", em.phone)}${E.cell("Email", em.email)}</div>`)}
      ${E.box("Current ID Card", `<div class="pgrid2">${E.cell("Card No", card?.card_no)}${E.cell("Card Status", r.status === "pending" && !rn ? "ON HOLD" : String(STATE[card?.status] || card?.status || "").toUpperCase())}
        ${E.cell("Issued", mdy(card?.issued_at))}${E.cell("Valid Until", mdy(card?.valid_until))}</div>`)}
      ${E.box("Application", `<div class="pgrid2">${E.cell("Application Type", rn ? "RENEWAL OF THE EOID CARD" : "NEW ID CARD · REISSUE")}${E.cell(rn ? "Renewal" : "Reason", rn ? `VALID UNTIL ${mdy(card?.valid_until).toUpperCase()}` : r.reason, "hl")}
        ${E.cell("Date Filed", mdy(r.filed_at))}${E.cell("Filed By", r.filed_by_name)}${E.cell("Details", r.details, "span2")}${E.cell("Status", st, "span2")}
        ${r.decision_note ? E.cell("Director's Note", r.decision_note, "span2") : ""}</div>`)}
      ${chCells.length ? E.box(r.applied_at ? "Details Changed · Saved" : "Details Changed · New Details", `<div class="pgrid2">${chCells.map(([l, v, wide]) => E.cell(l, v, wide ? "span2" : "")).join("")}</div>`) : ""}
      ${E.box("Declaration", `<p class="pdecl" style="padding:4px 6px;margin:0">I hereby declare that all the information given above is true and correct. ${rn ? "I understand that my current ID card works until the new card is ready and is replaced by it" : "I understand that my current ID card is on hold and is revoked when this application is approved"}, and that a lost card found must be returned to the office.</p>`)}
      ${E.sigs("Applicant's Signature / Date", sign ? "Authorized Signature" : `Authorized Signature (${esc(C.company.name)}) / Date`, sign)}`;
  }
  async function printReissueApp(r, auto = "") {
    const [em, card] = await Promise.all([
      sb.from("employees").select("*").eq("id", r.employee_id).maybeSingle().then((x) => x.data, () => null),
      r.card_id ? sb.from("employee_cards").select("card_no, issued_at, valid_until, status").eq("id", r.card_id).maybeSingle().then((x) => x.data, () => null) : null]);
    if (!em) return toast("The employee could not be loaded.", true);
    const [photo, sig] = await Promise.all([em.photo_path ? E.signedUrl(em.photo_path, 900).catch(() => "") : "", empSignature(em), E.loadSignatures?.().catch(() => {})]);
    // 3.99.527: the PDF is named by the application no (e.g. 2026EOE12001, 3.99.565)
    E.openPreview(`ID Card Application ${r.ref_no} ${fullName(em).toUpperCase()}`, [reissueAppPage(r, em, card, photo, sig)], { trx: r.id, file: r.ref_no, auto, locked: ["approved", "done", "rejected"].includes(r.status) });
  }
  const RI_ST = [["sub", "SUBMITTED"], ["hold", "CARD ON HOLD"], ["review", "DIRECTOR REVIEW"], ["appr", "APPROVED"], ["new", "NEW CARD"]];
  const RN_ST = [["sub", "SUBMITTED"], ["review", "DIRECTOR REVIEW"], ["appr", "APPROVED"], ["new", "NEW CARD"]]; // 3.99.529: a renewal: the card is not on hold
  function reissueTrack(r, em) {
    if (!r) return "";
    const rn = r.kind === "renewal", L = rn ? RN_ST : RI_ST, rej = r.status === "rejected";
    const k = r.status === "approved" ? L.length - 1 : r.status === "done" ? L.length : L.length - 3;
    return `<div class="ri-track${rej ? " rej" : ""}${rn ? " rn" : ""}"><div class="ri-th"><b>${ic(rn ? "clock" : "user")} ${rn ? "Renewal" : "Reissue"} ${esc(r.ref_no || "")}</b><span>${rn ? "RENEWAL OF THE EOID CARD" : esc(r.reason)}${r.details ? ` · ${esc(r.details)}` : ""} · ${esc(mdy(String(r.filed_at).slice(0, 10)))}</span>
        <button type="button" class="btn small" data-riprint>${ic("print")} Application Form</button></div>
      ${rej ? `<div class="ri-res bad">${ic("x")} NOT APPROVED${r.decision_note ? ` · ${esc(r.decision_note)}` : ""}${rn ? "" : " · the card works again"}</div>`
        : `<ol class="ri-steps" style="grid-template-columns:repeat(${L.length},minmax(0,1fr))">${L.map(([, l], i) => `<li class="${i < k ? "done" : i === k ? "now" : ""}"><i>${i < k ? ic("check") : i + 1}</i><b>${l}</b></li>`).join("")}</ol>`}
      ${em && E.cardChanges ? E.cardChanges(r, em) : ""}</div>`;
  }
  async function idCardTab(em, el, reload) {
    if (!isAdmin() || !el) return;
    if (em.approval_status === "pending") { el.innerHTML = `<div class="empty">Approve the employee first.</div>`; return; }
    el.innerHTML = busy("Loading the ID card");
    const [cards, prof] = await Promise.all([sb.from("employee_cards").select("*").eq("employee_id", em.id).order("issued_at", { ascending: false }),
      em.profile_id ? sb.from("profiles").select("signature_status").eq("id", em.profile_id).maybeSingle() : Promise.resolve({ data: null })]);
    if (cards.error) { el.innerHTML = `<div class="hint err">The ID cards could not be loaded. ${/employee_cards/.test(cards.error.message || "") ? "Run the database update <b>032_employee_id.sql</b> first." : esc(cards.error.message)}</div>`; return; }
    const list = cards.data || [], card = list.find((c) => c.status === "active"), at = stepOf(card);
    const ri = await sb.from("card_reissue_requests").select("*").eq("employee_id", em.id).order("filed_at", { ascending: false }).limit(1).then((r) => (r.data || [])[0] || null, () => null);
    const riOpen = ri && ri.status === "pending", riApproved = ri && ri.status === "approved";
    const mayGenerate = !card && (!list.length || riApproved || list.every((c) => c.valid_until < E.isoToday()));
    if (card) saveApprovedCard(em.id);
    await E.needLib("bwip").catch(() => {});
    const [d, pin] = await Promise.all([card ? cardData(em, card) : null, pinStateOf(em.id)]); // 3.99.577: no ID card fee
    if (!el.isConnected) return;
    const expired = card && card.valid_until < E.isoToday();
    // 3.99.529: RENEWAL opens 1 month before the valid until date; an approved renewal opens Generate New ID (the card works till then)
    const left = card?.valid_until ? Math.round((Date.parse(card.valid_until + "T00:00:00Z") - Date.parse(E.isoToday() + "T00:00:00Z")) / 86400000) : null;
    const renewOpen = !!card && left != null && left <= 30 && !riOpen && !riApproved && em.status !== "terminated";
    const remake = !!card && riApproved && em.status !== "terminated";
    // what Generate New ID needs: a photo, an approved signature, the name and the position
    // 3.99.505: no login needed: the signature of the login, or the one the Director adds here (SQL 207)
    const hasSig = prof.data?.signature_status === "approved" || !!em.signature_path;
    const need = [[!!em.photo_path, "Photo"], [hasSig, "Signature"], [!!(em.first_name && em.last_name), "Name"], [!!em.position, "Position"]];
    const ready = need.every(([ok]) => ok);
    // 3.99.506: Upload Photo and Upload Signature right here (no login needed)
    const upBtn = { Photo: (ok) => `<label class="btn small${ok ? "" : " primary"}" for="idcPhoto">${ic("camera")} ${ok ? "Change" : "Upload Photo"}</label><input type="file" id="idcPhoto" accept="image/*" hidden>`,
      Signature: (ok) => `<label class="btn small${ok ? "" : " primary"}" for="idcSig">${ic("upload")} ${ok ? "Change" : "Upload Signature"}</label><input type="file" id="idcSig" accept="image/*" hidden>` };
    const pill = !card ? "" : expired ? `<span class="pill rejected">EXPIRED</span>` : at === "active" ? `<span class="pill approved">ACTIVE</span>` : `<span class="pill pending">NOT ACTIVE</span>`;
    const act = (id, label, icon, cls = "") => `<button type="button" class="btn ${cls}" id="${id}">${ic(icon)} ${label}</button>`;
    // RELEASE prints the release paper; after it, Scan or Upload the signed paper (1 to 3 pages). 3.99.577: the ID card is free (no fee)
    const relKey = `eo-rel-${card?.id || ""}`;
    const released = (() => { try { return localStorage.getItem(relKey) === "1"; } catch (_) { return false; } })();
    const relBtns = `${act("idfRecord", "Release", "print", released ? "" : "primary")}${released ? `<label class="btn primary" for="idfScan">${ic("camera")} Scan</label><input type="file" id="idfScan" accept="image/*" capture="environment" multiple hidden>
        <label class="btn" for="idfUp">${ic("upload")} Upload</label><input type="file" id="idfUp" accept="image/*,application/pdf" multiple hidden>` : ""}`;
    const stepBtns = !card ? "" : {
      generated: `${act("idfPrint", "Send to Printing", "send", "primary")}${list.some((c) => c.status === "replaced") && !card.print_count ? act("idfUndo", "Undo New ID", "x") : ""}`,
      waiting_print: act("idfArrived", "Arrived Office", "check", "primary"),
      arrived: act("idfReceived", "Received Office", "check", "primary"),
      received: relBtns,
      collected: act("idfActivate", "Scan Card & Activate", "check", "primary"),
      old: relBtns }[at] || "";
    const relText = released ? "Scan or upload the signed paper · 1 to 3 pages" : "Release the card";
    const riName = ri?.kind === "renewal" ? "Renewal" : "Reissue";
    const nextText = riOpen ? `${riName} ${ri.ref_no} · ${ri.kind === "renewal" ? "renew the EOID card" : ri.reason} · review it` : remake ? `${riName} ${ri.ref_no} APPROVED · generate the new ID card` : renewOpen && (at === "active" || at === "old") ? `EOID card ${left < 0 ? `expired ${-left} day${left === -1 ? "" : "s"} ago` : `ends in ${left} day${left === 1 ? "" : "s"}`} · renew it` : !card ? (!mayGenerate ? "" : riApproved ? `Reissue ${ri.ref_no} APPROVED · generate the new ID card` : ready ? "Generate the ID card" : "Add the photo and the signature, then generate the ID card")
      : { generated: "Send the card to printing", waiting_print: "Mark when the printed card arrives", arrived: "Mark the card received at the office",
        received: relText, collected: "Scan the back of the card to activate it", old: relText }[at] || "";
    const nextBtns = riOpen ? `${act("riOk", "Approve", "check", "primary")}${act("riNo", "Reject", "x")}` : remake ? (ready ? `<button type="button" class="btn primary" id="idcNew2">${ic("plus")} Generate New ID</button>` : "")
      : renewOpen && (at === "active" || at === "old") ? act("riRenew2", "Renew EOID Card", "clock", "primary") : !card ? (em.status !== "terminated" && ready && mayGenerate ? `<button type="button" class="btn primary" id="idcNew2">${ic("plus")} Generate New ID</button>` : "")
      : stepBtns;
    const journey = `${journeyHtml({ sub: { at: em.created_at }, appr: em.approval_status !== "pending" ? { at: em.approved_at || em.created_at } : null, ready, card, pin })}
      ${nextText ? `<div class="idj-next"><div><small>NEXT STEP</small><b>${esc(nextText)}</b></div><div class="btnrow">${nextBtns}</div></div>` : ""}`;
    el.innerHTML = `${ri && ri.status !== "done" ? reissueTrack(ri, em) : ""}${journey}${em.frozen_at ? `<div class="idf-frozen">${ic("lock")}<div><b>ACCESS FROZEN</b><small>Since ${esc(mdy(em.frozen_at))}${em.frozen_by_name ? ` · by ${esc(em.frozen_by_name)}` : ""}${em.frozen_note ? ` · ${esc(em.frozen_note)}` : ""}. The card does not work and the employee cannot sign in.</small></div></div>` : ""}<div class="idc-panel">
        ${card ? "" : `<div class="empty">${em.status === "terminated" ? "No active ID card: the employee is terminated." : "No ID card yet."}</div>`}
        <div class="idc-side">
          ${card ? E.kvTable([
            ["Card No", "", `<b class="mono">${esc(card.card_no)}</b> ${pill}`],
            ["Valid Until", mdy(card.valid_until)]]) : ""}
          ${!card && em.status !== "terminated" ? `<ul class="idf-need">${need.map(([ok, l]) => `<li class="${ok ? "ok" : "no"}">${ic(ok ? "check" : "x")} <span>${l}</span>${upBtn[l] ? upBtn[l](ok) : ""}</li>`).join("")}</ul>` : ""}
          <div class="btnrow">
            ${card ? act("idcPrint", at === "generated" ? "Print File (ZIP)" : "Print / Download ID Card", "lock") : ""}
            ${em.status !== "terminated" && ((!card && mayGenerate) || expired || remake) ? `<button type="button" class="btn${card && !remake ? "" : " primary"}" id="idcNew"${!ready ? " disabled" : ""}>${ic("plus")} Generate New ID</button>` : ""}
            ${renewOpen && !(at === "active" || at === "old") ? act("riRenew", "Renew", "clock") : ""}
            ${card && !riOpen && !riApproved && em.status !== "terminated" ? act("riApply", "Reissue", "plus") : ""}
            ${card && em.status !== "terminated" && em.profile_id !== E.S.profile.id ? (em.frozen_at ? `<button type="button" class="btn ok" id="idcUnfreeze">${ic("check")} Unfreeze Card</button>` : `<button type="button" class="btn danger" id="idcFreeze">${ic("lock")} Freeze Card</button>`) : ""}
            ${card ? `<button type="button" class="btn danger" id="idcBlack">${ic("x")} Blacklist Card</button>` : ""}
          </div>
        </div></div>
      ${list.length ? `<h4>Card History</h4>${E.grid({ cols: [{ label: "Card No", get: (r) => r.card_no }, { label: "Issued", get: (r) => mdy(r.issued_at) }, { label: "Issued By", get: (r) => r.issued_by_name || "" },
        { label: "Valid Until", get: (r) => mdy(r.valid_until) }, { label: "Step", get: (r) => (r.status !== "active" ? "" : (STEPS.find(([v]) => v === stepOf(r)) || [, "NOT ACTIVATED"])[1]) },
        { label: "Status", get: (r) => STATE[r.status] || r.status.toUpperCase() }, { label: "Ended", get: (r) => (r.ended_at ? mdy(r.ended_at) : "") }], rows: list })}` : ""}`;
    const again = () => idCardTab(em, el, reload);
    if ($("#idcNew2", el)) $("#idcNew2", el).onclick = () => $("#idcNew", el)?.click();
    const apply = (kind) => E.cardApply?.({ kind, ...eoidOf(em), after: again }); // 3.99.529: opens with the employee's details
    if ($("#riApply", el)) $("#riApply", el).onclick = () => apply("reissue");
    ["#riRenew", "#riRenew2"].forEach((b) => { if ($(b, el)) $(b, el).onclick = () => apply("renewal"); });
    if (ri && $("[data-riprint]", el)) $("[data-riprint]", el).onclick = () => printReissueApp(ri); // 3.99.523
    const decide = (a) => E.cardDecide?.(ri, a, em, again); // 3.99.529: the changed details are saved on approval
    if ($("#riOk", el)) $("#riOk", el).onclick = () => decide("approve");
    if ($("#riNo", el)) $("#riNo", el).onclick = () => decide("reject");
    // 3.99.470: a new card made by mistake: back to the earlier card, ACTIVE (SQL 195)
    if ($("#idfUndo", el)) $("#idfUndo", el).onclick = async () => {
      if (!(await E.confirmBox(`Undo new card <b>${esc(card.card_no)}</b>? The earlier card comes back <b>ACTIVE</b>.`, { title: "Undo New ID", ok: "Undo" }))) return;
      const { data: r, error } = await sb.rpc("restore_previous_card", { p_employee: em.id });
      if (error) return fail(error, /restore_previous_card|function|PGRST202/.test(error.message || "") ? "Run the database update 195 first" : "Could not undo");
      toast(`Card ${r.card_no} is ACTIVE again.`); again();
    };
    // 3.99.450: a new ONE-TIME PIN for the employee (first PIN or a forgotten PIN): shown once, given by hand
    if ($("#idfOtp", el)) $("#idfOtp", el).onclick = async () => {
      if (!(await E.confirmBox(`Make a new one-time PIN for <b>${esc(fullName(em))}</b>?<br><br>Their PIN stops working until they type the one-time PIN and choose a new PIN.`, { title: "One-Time PIN", ok: "Make PIN" }))) return;
      const { data, error } = await sb.rpc("card_temp_pin", { p_card: card.id });
      if (error) return fail(error, "Could not make the one-time PIN");
      const m = E.modal("One-Time PIN", `<div class="otp-show"><small>ONE-TIME PIN FOR ${esc(fullName(em).toUpperCase())}</small><b class="mono">${esc(String(data || ""))}</b>
        <p>Give it by hand. After sign-in ${esc(em.first_name || "the employee")} types it once and chooses a new 4-number PIN. It is shown only now.</p></div>`, `<button type="button" class="btn primary" data-x>Done</button>`);
      $("[data-x]", m.el).onclick = () => { m.close(); again(); };
    };
    const step = async (rpc, args, okText, ask) => {
      if (ask && !(await E.confirmBox(ask, { title: "ID Card" }))) return;
      const { error } = await sb.rpc(rpc, args);
      if (error) return fail(error, /function|schema cache|PGRST202/.test(error.message || "") ? "Run the database update 170 first" : "Could not save this step");
      toast(okText); again();
    };
    // 3.99.577: the ID card is free: no fee is taken (SQL 220)
    if ($("#idfPrint", el)) $("#idfPrint", el).onclick = async () => {
      if (!(await E.confirmBox(`Send card <b>${esc(card.card_no)}</b> to printing?`, { title: "Send to Printing", ok: "Send to Printing" }))) return;
      const { error } = await sb.rpc("card_send_printing", { p_card: card.id, p_fee: "auto" });
      if (error) return fail(error, "Could not send the card to printing");
      toast("Sent to printing.");
      again();
    };
    if ($("#idfArrived", el)) $("#idfArrived", el).onclick = async () => { // 3.99.515: the last copy of the card file (with the latest data), then it is final
      if (!(await E.confirmBox(`Mark card <b>${esc(card.card_no)}</b> ARRIVED at the office?<br><br>From now on the card cannot change. New data needs a reissue (a new card).`, { title: "ID Card", ok: "Arrived" }))) return;
      try { await storeIssuedCard(em.id, true); } catch (e) { return fail(e, "Could not save the card file"); }
      step("card_arrived", { p_card: card.id }, "Card arrived at the office. The card is final now.");
    };
    if ($("#idfReceived", el)) $("#idfReceived", el).onclick = () => step("card_received_office", { p_card: card.id }, `Received. ${esc(fullName(em))} is told to collect the card at the office.`,
      `The office received card <b>${esc(card.card_no)}</b>?<br><br>${esc(fullName(em))} gets a notification: <b>Please collect your Employee ID at the EMON OVERRUNS Office.</b>`);
    if ($("#idfRecord", el)) $("#idfRecord", el).onclick = async () => {
      await collectionRecord(em, card, d);
      try { localStorage.setItem(relKey, "1"); } catch (_) {}
      const wait = setInterval(() => { if (!document.querySelector(".pv-desk, .preview-back, #pvWrap")) { clearInterval(wait); if (el.isConnected) again(); } }, 600); // back on the ID card page: Scan / Upload
    };
    const upSigned = async (e) => {
      const files = Array.from(e.target.files || []); if (!files.length) return;
      if (files.length > 3) toast("Only the first 3 pages are saved.", true);
      const failed = await E.uploadRecords("employee", em.id, "id_collection", files.slice(0, 3));
      if (failed) return toast("The record could not be uploaded.", true);
      const { data: att } = await sb.from("attachments").select("id").eq("owner_type", "employee").eq("owner_id", em.id).eq("kind", "id_collection").order("created_at", { ascending: false }).limit(1).maybeSingle();
      if (!att) return toast("The record could not be found after upload.", true);
      step("card_collected", { p_card: card.id, p_attachment: att.id }, "Signed paper saved. Scan the card to activate it.");
    };
    if ($("#idfUp", el)) $("#idfUp", el).onchange = upSigned;
    if ($("#idfScan", el)) $("#idfScan", el).onchange = upSigned;
    // 3.99.458: ACTIVATE needs the card in hand: scan the QR on the back of the printed card; the server checks it is this card (SQL 190)
    if ($("#idfActivate", el)) $("#idfActivate", el).onclick = () => {
      toast(`Scan the QR code on the back of card ${card.card_no}.`);
      E.scanDialog(async (t) => {
        const code = String(t || "").trim();
        if (!/^EMONID\|EOID-/i.test(code)) return toast("This is not an EMON OVERRUNS ID card QR code. Scan the back of the card.", true);
        if (code.split("|")[1]?.toUpperCase() !== String(card.card_no).toUpperCase()) return toast(`This is card ${code.split("|")[1]}, not ${card.card_no}. Scan the right card.`, true);
        const { error } = await sb.rpc("activate_employee_card", { p_card: card.id, p_fee: card.fee_method ? null : "auto", p_code: code });
        if (error) return fail(error, /p_code|function|PGRST202/.test(error.message || "") ? "Run the database update 190 first" : "Could not activate the card");
        toast(`Card ${card.card_no} matched and is ACTIVE.`); again();
      });
    };
    if ($("#idcPrint", el)) $("#idcPrint", el).onclick = async () => {
      // 3.99.391: printing / downloading needs the Director's ID card (scanned) and PIN
      const auth = await directorAuth(`Print / download ID card ${card.card_no}`); if (!auth) return;
      const { data: res, error } = await sb.rpc("card_print_code", { p_card: card.id, p_code: auth.code, p_pin: auth.pin });
      if (error) return fail(error, "Could not print the ID card");
      if (!res?.ok) return toast(res?.why || "Not authorized.", true);
      // 3.99.515: the print preview opens AT ONCE. Before ARRIVED OFFICE: the card with the current data (the saved file is
      // made again in the background). From ARRIVED OFFICE on: the saved card file itself, exactly as it is (final).
      const title = `${fullName(em).toUpperCase()} ${card.card_no}`; // 3.99.275: the file is named NAME EOID
      if (["generated", "waiting_print"].includes(at)) {
        const [seal] = await Promise.all([E.sealCode ? E.sealCode("idcard", card.card_no) : "", E.eoidsReady?.()]); // 3.99.123: the card's unique seal no
        E.openPreview(title, [sheet({ ...d, seal, serial: E.sealSerial?.("idcard", card.card_no) || "", stickerAt: E.sealDate?.("idcard", card.card_no) || "", qr: E.qrDataUrl(res.code) })], { bare: true, trx: "", locked: true });
        storeIssuedCard(em.id, true).catch(() => {});
      } else {
        const { data: file } = await sb.storage.from("eoid-originals").download(card.card_no + ".pdf");
        if (!file) return toast("The saved ID card file is not found. Apply for a reissue.", true);
        const sides = await savedSides(file).catch(() => null);
        const face = (u, k) => `<div class="idc-face idc-flat"><img src="${u}" alt="ID card ${esc(card.card_no)} ${k}"></div>`;
        if (sides) { E.openPreview(title, [`<div class="idc-sheet"><div class="idc-pair print">${face(sides[0], "front")}<div class="idc-fold"></div>${face(sides[1], "back")}</div></div>`], { bare: true, trx: "", locked: true }); again(); return; }
        const pic = await pagePng(file).catch(() => "");
        if (!pic) return toast("The saved ID card file could not be opened.", true);
        E.openPreview(title, [`<div class="idc-saved"><img src="${pic}" alt="ID card ${esc(card.card_no)}"></div>`], { bare: true, trx: "", locked: true });
      }
      again();
    };
    if ($("#idcBlock", el)) $("#idcBlock", el).onclick = async () => {
      if (!(await E.confirmBox(`Block ID card <b>${esc(card.card_no)}</b> of <b>${esc(fullName(em))}</b>?<br><br>It stops signing in at once and shows <b>BLOCKED</b> when scanned. Then press <b>Generate New ID</b> for a new card.`, { title: "Block Card", ok: "Block Card", danger: true }))) return;
      const { error } = await sb.rpc("block_employee_card", { p_card: card.id });
      if (error) return fail(error, /function|schema cache|PGRST202/.test(error.message || "") ? "Run the database update 111 first" : "Could not block the card");
      toast(`Card ${card.card_no} blocked.`); again();
    };
    // 3.99.393: freeze (all on hold, no sign-in), unfreeze, blacklist, cancel (SQL 172)
    const why = (title, text, okLabel) => new Promise((resolve) => {
      let done = false;
      const m = E.modal(title, `<p style="margin-top:0">${text}</p><label for="idcWhy">Reason (optional)</label><input id="idcWhy" type="text" maxlength="200">`,
        `<button type="button" class="btn" data-x>Back</button><button type="button" class="btn danger" id="idcWhyOk">${okLabel}</button>`, { onClose: () => { if (!done) resolve(null); } });
      $("[data-x]", m.el).onclick = () => { done = true; m.close(); resolve(null); };
      $("#idcWhyOk", m.el).onclick = () => { done = true; const v = $("#idcWhy", m.el).value.trim(); m.close(); resolve(v || ""); };
    });
    const run = async (rpc, args, okText) => { const { error } = await sb.rpc(rpc, args); if (error) return fail(error, /function|schema cache|PGRST202/.test(error.message || "") ? "Run the database update 172 first" : "Could not save"); toast(okText); reload ? reload() : again(); };
    if ($("#idcFreeze", el)) $("#idcFreeze", el).onclick = async () => { const n = await why("Freeze Access", `Freeze <b>${esc(fullName(em))}</b>?<br><br>Everything is put on hold: the ID card stops and the employee is signed out and cannot sign in, until you press Unfreeze.`, "Freeze"); if (n === null) return; run("freeze_employee", { p_employee: em.id, p_note: n }, `${fullName(em)} is frozen.`); };
    if ($("#idcUnfreeze", el)) $("#idcUnfreeze", el).onclick = async () => { if (!(await E.confirmBox(`Unfreeze <b>${esc(fullName(em))}</b>? The employee can sign in again.`, { title: "Unfreeze Access", ok: "Unfreeze" }))) return; run("unfreeze_employee", { p_employee: em.id }, `${fullName(em)} is unfrozen.`); };
    if ($("#idcBlack", el)) $("#idcBlack", el).onclick = async () => { const n = await why("Blacklist Card", `Blacklist card <b>${esc(card.card_no)}</b>? It can never be used again.`, "Blacklist"); if (n === null) return; run("end_employee_card", { p_card: card.id, p_how: "blacklisted", p_note: n }, `Card ${card.card_no} blacklisted.`); };
    if ($("#idcCancel", el)) $("#idcCancel", el).onclick = async () => { const n = await why("Cancel Card", `Cancel card <b>${esc(card.card_no)}</b>? It stops at once.`, "Cancel Card"); if (n === null) return; run("end_employee_card", { p_card: card.id, p_how: "cancelled", p_note: n }, `Card ${card.card_no} cancelled.`); };
    // 3.99.505: the employee's signature, added by the Director before any login (approved at once, SQL 207)
    if ($("#idcSig", el)) E.pickSignature($("#idcSig", el), em.id, `Signature — ${fullName(em)}`, async (path) => {
      const { error } = await sb.rpc("set_employee_signature", { p_employee: em.id, p_path: path });
      if (error) { fail(error, /set_employee_signature|schema cache|PGRST202/.test(error.message || "") ? "Run the database update 207 first" : "Could not save the signature"); return false; }
      em.signature_path = path; toast("Signature saved."); reload ? reload() : again(); return true;
    });
    if ($("#idcPhoto", el)) $("#idcPhoto", el).onchange = async (e) => {
      const raw = e.target.files[0]; e.target.value = ""; if (!raw) return;
      toast("Uploading the photo…");
      const f = await E.slimFile(raw, "photo"), path = `employee/${em.id}/Photo_${Date.now()}.${E.extOf(f)}`;
      const up = await sb.storage.from("records").upload(path, f, { contentType: f.type });
      if (up.error) return fail(up.error, "The photo could not be uploaded");
      const { error } = await sb.rpc("set_employee_photo", { p_id: em.id, p_path: path });
      if (error) return fail(error, "Could not save the photo");
      em.photo_path = path; toast("Photo saved."); reload ? reload() : again();
    };
    if ($("#idcNew", el)) $("#idcNew", el).onclick = async () => {
      if (!ready) return toast(`Needed first: ${need.filter(([ok]) => !ok).map(([, l]) => l).join(", ")}.`, true);
      // 3.99.457: how long the card is valid is chosen here, before the card; after it is made the dates are locked (SQL 189)
      const months = await new Promise((done) => {
        let ok = false;
        const md = E.modal("Generate New ID", `<p style="margin-top:0">${card ? `Generate a new ID card for <b>${esc(fullName(em))}</b>? Card <b>${esc(card.card_no)}</b> stops working at once.` : `Generate the ID card for <b>${esc(fullName(em))}</b>?`} The card shows the employee's details as they are now.</p>
          <div class="fields wide"><label for="idcVal">ID Card Valid</label><select id="idcVal"><option value="6" selected>6 months</option><option value="12">12 months</option></select></div>`,
          `<button type="button" class="btn" data-x>Cancel</button><button type="button" class="btn primary" id="idcGo">${ic("plus")} Generate New ID</button>`, { onClose: () => { if (!ok) done(null); } });
        if (em.card_valid_months) $("#idcVal", md.el).value = String(em.card_valid_months === 12 ? 12 : 6);
        $("[data-x]", md.el).onclick = () => md.close();
        $("#idcGo", md.el).onclick = () => { ok = true; const v = Number($("#idcVal", md.el).value) || 6; md.close(); done(v); };
      });
      if (!months) return;
      let { data, error } = await sb.rpc("issue_employee_card", { p_employee: em.id, p_months: months });
      if (error && /p_months|function|PGRST202/.test(error.message || "")) ({ data, error } = await sb.rpc("issue_employee_card", { p_employee: em.id })); // before SQL 189
      if (error) return fail(error, "Could not generate the ID card");
      toast(`ID card ${data.card_no} generated. Next: Send to Printing.`); E.eoidsReady?.(true); again(); // 3.99.553: the new EOID
    };
  }

  // ---------- the employee's ID card in My Profile (3.28: signs in with the card and the account password, no PIN) ----------
  async function cardInfoBox(el, employee, sec) {
    if (!el) return;
    const pinEl = sec || el; // 3.99.523: My Profile puts them in Account & Security
    setTimeout(() => pinBox(pinEl).then(() => esignBox(pinEl)), 0); // 3.99.391 / 3.99.450: the PIN; 3.99.466: the Digital Signature
    el.innerHTML = `<fieldset class="opt"><legend>My ID Card</legend><div class="own-id-page" aria-live="polite">Loading card…</div></fieldset>`;
    const box = el.querySelector(".own-id-page");
    // 3.99.471: my application: the status at every stage; 3.99.529: 1 MONTH BEFORE THE VALID UNTIL DATE the RENEWAL opens here
    // by itself (Renew EOID Card), and Report Lost · Reissue for a lost, damaged or stolen card (SQL 212)
    if (employee?.id) Promise.all([sb.from("card_reissue_requests").select("*").eq("employee_id", employee.id).order("filed_at", { ascending: false }).limit(1).then((x) => x, () => ({ data: [] })),
      Promise.resolve(sb.rpc("my_card_renewal")).then((x) => (x.error ? null : x.data), () => null)]).then(([{ data: rs }, rn]) => {
      const fs = el.querySelector("fieldset"); if (!fs) return; const r = (rs || [])[0];
      const open = r && ["pending", "approved"].includes(r.status), me = { eoid: rn?.employee_no || employee.employee_no || "", name: rn?.name || eoidOf(employee).name };
      const due = !open && rn?.card_no && rn.renewal_open, n = Number(rn?.days_left);
      fs.insertAdjacentHTML("beforeend", `<div class="ri-mine">${r && r.status !== "done" ? reissueTrack(r) : ""}
        ${due ? `<div class="cap-due"><span class="cap-ki">${ic("clock")}</span><div><b>${n < 0 ? "YOUR EOID CARD HAS EXPIRED" : `YOUR EOID CARD ENDS IN ${n} DAY${n === 1 ? "" : "S"}`}</b><small>${esc(rn.card_no)} · VALID UNTIL ${esc(mdy(rn.valid_until).toUpperCase())} · renew it now</small></div>
          <button type="button" class="btn primary" id="riRenewMe">${ic("clock")} Renew EOID Card</button></div>` : ""}
        ${open ? "" : `<div class="btnrow"><button type="button" class="btn" id="riMine">${ic("plus")} Report Lost · Reissue</button></div>`}</div>`);
      const again = () => cardInfoBox(el, employee, sec);
      const b = fs.querySelector("#riMine"); if (b) b.onclick = () => E.cardApply?.({ kind: "reissue", ...me, after: again });
      const rb = fs.querySelector("#riRenewMe"); if (rb) rb.onclick = () => E.cardApply?.({ kind: "renewal", ...me, after: again });
      const pr = fs.querySelector("[data-riprint]"); if (pr && r) pr.onclick = () => printReissueApp(r); // 3.99.523
    }, () => {});
    const { data: card, error } = await sb.rpc("my_id_card");
    if (!box.isConnected) return;
    if (error || !card?.card_no) {
      box.textContent = error ? "Your card could not be loaded." : "No active ID card.";
      return;
    }
    // 3.99.390: the card's step: collect it at the office, or wait for the activation
    const st = card.stage || "active";
    if (st !== "active") el.querySelector("fieldset").insertAdjacentHTML("afterbegin", `<div class="idf-mine ${st === "received" ? "go" : ""}">${ic(st === "received" ? "building" : "clock")}<div><b>${st === "received" ? "Please collect your Employee ID at the EMON OVERRUNS Office." : st === "collected" ? "Your Employee ID is waiting for the Director's activation." : st === "old" ? "Your Employee ID is not activated yet. Ask the Director." : "Your new Employee ID is being prepared."}</b><small>${esc(card.card_no)} · it works once it is ACTIVE</small></div></div>`);
    const name = card.card_no + ".pdf";
    const { data: file } = await sb.storage.from("eoid-originals").download(name);
    if (!box.isConnected) return;
    if (!file) { box.innerHTML = `<small class="muted">The card file is not ready yet.</small>`; return; }
    // 3.99.476: no card picture on the profile, only the Download ID Card button (the Director's PIN is needed)
    box.innerHTML = `<div class="btnrow"><button type="button" class="btn primary" data-dl>${ic("lock")} Download ID Card</button></div>`;
    const btn = box;
    btn.querySelector("[data-dl]").onclick = async () => {
      const ok = await directorAuth(`Download ID card ${card.card_no}`);
      if (!ok) return;
      const png = await cardPng(file, 1600).catch(() => "");
      if (!png) { toast("The card could not be made.", "error"); return; }
      const a = document.createElement("a"); a.href = png; a.download = `${card.card_no}.png`; document.body.appendChild(a); a.click(); a.remove();
      toast("ID card downloaded.");
    };
  }

  // 3.99.391: the Director's authorization PIN (to print / download ID cards), set or changed in My Profile
  // 3.99.466: MY DIGITAL SIGNATURE: the serial no, valid date and how many records it signed (SQL 193)
  async function esignBox(el) {
    if (!el?.isConnected || el.querySelector(".es-box")) return;
    const { data, error } = await Promise.resolve(sb.rpc("my_esign")).then((r) => r, () => ({ error: true }));
    if (error || !el.isConnected) return;
    el.insertAdjacentHTML("beforeend", `<section class="pin-box es-box"><span class="pin-ic">${ic("check")}</span><div class="pin-m"><b>Digital Signature</b>
      ${data?.serial ? `<small class="mono">${esc(data.serial)} · valid until ${esc(mdy(data.valid_until))} · ${Number(data.signed || 0)} records signed</small>` : `<small>Issued when your ID card is activated.</small>`}
      <span class="pill ${data?.active ? "approved" : "pending"}">${data?.active ? "ACTIVE" : "NOT ACTIVE · VIEW ONLY"}</span></div></section>`);
  }
  async function pinBox(el) {
    if (!el?.isConnected || el.querySelector(".pin-box")) return;
    if (isAdmin()) { // 3.99.507: ONE PIN: the Settings PIN also authorizes (SQL 208)
      el.insertAdjacentHTML("beforeend", `<section class="pin-box"><span class="pin-ic">${ic("lock")}</span><div class="pin-m"><b>Your PIN</b>
        <small>One 6-digit PIN for Settings, private details and Authorization.</small></div><div class="pin-act"><a class="btn" href="#settings">${ic("key")} Change PIN</a></div></section>`);
      return;
    }
    const [{ data: set }, { data: st }] = await Promise.all([sb.rpc("my_pin_set").then((r) => r, () => ({ data: null })), Promise.resolve(sb.rpc("my_pin_state")).then((r) => r, () => ({ data: null }))]);
    if (!el.isConnected || set === null) return;
    // 3.99.450: a ONE-TIME PIN first (from the Director, on the release paper), then your own PIN; a change needs the old PIN (SQL 185)
    const oneTime = !!st?.must_change, has = set && !oneTime;
    const word = oneTime ? ["pending", "ONE-TIME PIN GIVEN"] : has ? ["approved", "PIN SET"] : ["pending", "NO PIN YET"];
    const btn = oneTime ? `<button type="button" class="btn primary" data-pin="otp">${ic("key")} Enter One-Time PIN</button>`
      : has ? `<button type="button" class="btn" data-pin="change">${ic("key")} Change PIN</button>`
      : isAdmin() ? `<button type="button" class="btn primary" data-pin="set">${ic("key")} Set PIN</button>` : `<span class="muted">Ask the Director for a one-time PIN.</span>`;
    el.insertAdjacentHTML("beforeend", `<section class="pin-box"><span class="pin-ic">${ic("lock")}</span><div class="pin-m"><b>Authorization PIN</b>
      <small>Printing or downloading any ID card needs your ID card (scanned) and this PIN.</small><span class="pill ${word[0]}">${word[1]}</span></div><div class="pin-act">${btn}</div></section>`);
    const redo = () => { el.querySelector(".pin-box")?.remove(); pinBox(el); };
    const b = el.querySelector("[data-pin]"); if (!b) return;
    b.onclick = () => {
      if (b.dataset.pin === "otp") return openTempPin(st, redo);
      const change = b.dataset.pin === "change";
      const m = E.modal(change ? "Change PIN" : "Set PIN", `${change ? `<label for="pn0">Old PIN</label><input id="pn0" type="password" inputmode="numeric" maxlength="4" autocomplete="current-password">` : ""}
        <label for="pn1">New PIN (4 numbers)</label><input id="pn1" type="password" inputmode="numeric" maxlength="4" autocomplete="new-password">
        <label for="pn2">New PIN again</label><input id="pn2" type="password" inputmode="numeric" maxlength="4" autocomplete="new-password"><div id="pnMsg" class="muted" role="status"></div>`,
        `<button type="button" class="btn" data-x>Cancel</button><button type="button" class="btn primary" id="pnOk">${ic("check")} Save PIN</button>`);
      $("[data-x]", m.el).onclick = () => m.close();
      $("#pnOk", m.el).onclick = async () => {
        const o = change ? $("#pn0", m.el).value.trim() : "", a = $("#pn1", m.el).value.trim(), c = $("#pn2", m.el).value.trim(), say = (t) => ($("#pnMsg", m.el).textContent = t);
        if (change && !/^[0-9]{4}$/.test(o)) return say("Type your old 4-number PIN.");
        if (!/^[0-9]{4}$/.test(a)) return say("The new PIN is 4 numbers.");
        if (a !== c) return say("The two new PINs are not the same.");
        const r = change ? await sb.rpc("change_card_pin", { p_old: o, p_new: a }) : await sb.rpc("set_card_pin", { p_pin: a });
        if (r.error) return say(/function|schema cache|PGRST202/.test(r.error.message || "") ? "Run the database update 185 first." : r.error.message || "Could not save the PIN.");
        if (change && !r.data?.ok) return say(r.data?.why || "Could not save the PIN.");
        m.close(); toast(change ? "PIN changed." : "PIN saved."); redo();
      };
    };
  }

  // 3.99.394: after sign-in, a temporary PIN must be changed: a window opens by itself (SQL 173)
  let pinAsked = false;
  async function tempPinCheck() {
    return; // 3.99.578: no PIN (one login password)
    if (pinAsked) return; pinAsked = true;
    const { data: st } = await Promise.resolve(sb.rpc("my_pin_state")).then((r) => r, () => ({ data: null }));
    if (!st?.must_change) return;
    openTempPin(st);
  }
  function openTempPin(st, after) {
    const m = E.modal("Set Your New PIN", `<p style="margin-top:0">Your ID card <b class="mono">${esc(st.card_no || "")}</b> has a <b>temporary PIN</b> (on your collection paper). Type it, then choose your own 4-number PIN.</p>
      <label for="tpOld">Temporary PIN</label><input id="tpOld" type="password" inputmode="numeric" maxlength="4" autocomplete="one-time-code">
      <label for="tpNew">New PIN</label><input id="tpNew" type="password" inputmode="numeric" maxlength="4" autocomplete="new-password">
      <label for="tpNew2">New PIN again</label><input id="tpNew2" type="password" inputmode="numeric" maxlength="4" autocomplete="new-password">
      <div id="tpMsg" class="muted" role="status"></div>`,
      `<button type="button" class="btn" data-x>Later</button><button type="button" class="btn primary" id="tpOk">${ic("check")} Save New PIN</button>`);
    $("[data-x]", m.el).onclick = () => m.close();
    $("#tpOk", m.el).onclick = async () => {
      const o = $("#tpOld", m.el).value.trim(), a = $("#tpNew", m.el).value.trim(), b = $("#tpNew2", m.el).value.trim(), say = (t) => ($("#tpMsg", m.el).textContent = t);
      if (!/^[0-9]{4}$/.test(o)) return say("Type the 4-number temporary PIN.");
      if (!/^[0-9]{4}$/.test(a)) return say("The new PIN is 4 numbers.");
      if (a !== b) return say("The two new PINs are not the same.");
      const { data, error } = await sb.rpc("change_temp_pin", { p_temp: o, p_new: a });
      if (error) return say(error.message || "Could not save the PIN.");
      if (!data?.ok) return say(data?.why || "Could not save the PIN.");
      m.close();
      const done = E.modal("PIN Setup Successful", `<div class="pin-ok">${ic("check")}<b>PIN setup has been successful.</b>
        <table class="pin-ok-t"><tr><th>EOID</th><td class="mono">${esc(data.card_no || "—")}</td></tr><tr><th>TRX ID</th><td class="mono">${esc(String(data.trx || "").toUpperCase())}</td></tr></table>
        <small>For more information, please email <a href="mailto:emonoverruns@gmail.com">emonoverruns@gmail.com</a></small></div>`, `<button type="button" class="btn primary" data-x>OK</button>`);
      $("[data-x]", done.el).onclick = () => done.close();
      after?.();
    };
  }

  // 3.99.605: a card-size file (2 pages of 54 x 86 mm): the pages side by side, a little white between them
  async function sideCanvases(doc, perSide) { // each page (front, back) as a picture, or null for an old A4 sheet
    const first = await doc.getPage(1), base = first.getViewport({ scale: 1 });
    if (doc.numPages < 2 || base.width > 220) return null;
    const pics = [];
    for (let i = 1; i <= 2; i++) {
      const page = i === 1 ? first : await doc.getPage(i), vp = page.getViewport({ scale: perSide / base.width });
      const c = document.createElement("canvas"); c.width = Math.ceil(vp.width); c.height = Math.ceil(vp.height);
      await page.render({ canvasContext: c.getContext("2d"), viewport: vp }).promise; pics.push(c);
    }
    return pics;
  }
  async function sidesPng(doc, wantWidth) {
    const pics = await sideCanvases(doc, wantWidth / 2.15); if (!pics) return "";
    const w = pics[0].width, gap = Math.round(w * 0.15), out = document.createElement("canvas");
    out.width = w * 2 + gap; out.height = pics[0].height;
    const g = out.getContext("2d"); g.fillStyle = "#ffffff"; g.fillRect(0, 0, out.width, out.height);
    pics.forEach((c, i) => { g.drawImage(c, i * (w + gap), 0); c.width = c.height = 0; });
    return out.toDataURL("image/png");
  }
  // 3.99.607: the saved card-size file in the preview: the two sides as two real cards (54 x 86 mm), so Print and Download
  // give the card size too. null: an old A4 file (shown as before).
  async function savedSides(file) {
    const renderer = await import("./vendor/pdfjs-4.10.38/pdf.min.mjs");
    renderer.GlobalWorkerOptions.workerSrc = new URL("./vendor/pdfjs-4.10.38/pdf.worker.min.mjs", document.baseURI).href;
    const task = renderer.getDocument({ data: await file.arrayBuffer(), isEvalSupported: false });
    try {
      const doc = await task.promise, pics = (await sideCanvases(doc, 1276)) || (await a4Sides(doc)); // 600 dpi
      return pics ? pics.map((c) => { const u = c.toDataURL("image/png"); c.width = c.height = 0; return u; }) : null;
    } finally { task.destroy(); }
  }
  // 3.99.609: an OLD saved file (an A4 sheet with the two sides side by side): the front and the back cut out of the sheet
  // exactly as they are (the locked file is not changed), each a card of its own. null if the two sides are not found.
  async function a4Sides(doc) {
    const page = await doc.getPage(1), base = page.getViewport({ scale: 1 }), vp = page.getViewport({ scale: 3000 / base.width });
    const c = document.createElement("canvas"); c.width = Math.ceil(vp.width); c.height = Math.ceil(vp.height);
    await page.render({ canvasContext: c.getContext("2d"), viewport: vp }).promise;
    try {
      const W = c.width, H = c.height, px = c.getContext("2d", { willReadFrequently: true }).getImageData(0, 0, W, H).data;
      const ink = (i) => px[i] < 248 || px[i + 1] < 248 || px[i + 2] < 248;
      const rows = new Array(H).fill(0);
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x += 3) if (ink((y * W + x) * 4)) rows[y] += 3;
      const rMin = W * 0.18, y0 = rows.findIndex((n) => n > rMin), y1 = H - 1 - [...rows].reverse().findIndex((n) => n > rMin);
      if (y0 < 0 || y1 - y0 < H * 0.2) return null;
      const cols = new Array(W).fill(0), cMin = (y1 - y0) * 0.5;
      for (let y = y0; y <= y1; y += 2) for (let x = 0; x < W; x++) if (ink((y * W + x) * 4)) cols[x] += 2;
      const x0 = cols.findIndex((n) => n > cMin), x1 = W - 1 - [...cols].reverse().findIndex((n) => n > cMin);
      if (x0 < 0 || x1 <= x0) return null;
      // the white strip between the two sides (the widest one near the middle); none: the two sides touch (cut in the middle)
      let best = [0, 0], run = -1, mid0 = x0 + (x1 - x0) * 0.3, mid1 = x0 + (x1 - x0) * 0.7;
      for (let x = Math.round(mid0); x <= mid1 + 1; x++) {
        const white = x <= mid1 && cols[x] < (y1 - y0) * 0.1;
        if (white && run < 0) run = x;
        if (!white && run >= 0) { if (x - run > best[1] - best[0]) best = [run, x]; run = -1; }
      }
      const halves = best[1] - best[0] > 3 ? [[x0, best[0] - 1], [best[1], x1]] : [[x0, Math.round((x0 + x1) / 2) - 1], [Math.round((x0 + x1) / 2), x1]];
      const fw = Math.min(...halves.map(([a, z]) => z - a + 1)), fh = y1 - y0 + 1;
      if (fh / fw < 1.4 || fh / fw > 1.8) return null; // not a card shape
      return halves.map(([a]) => {
        const o = document.createElement("canvas"); o.width = fw; o.height = Math.round(fw * 86 / 54);
        o.getContext("2d").drawImage(c, a, y0, fw, fh, 0, 0, o.width, o.height); // 54 x 85.6 mm drawn on 54 x 86 mm
        return o;
      });
    } finally { c.width = c.height = 0; }
  }
  // 3.99.391: the saved card PDF as a PNG of the two card sides (no white page, no crop marks, no TRX line)
  async function pagePng(file) {
    const renderer = await import("./vendor/pdfjs-4.10.38/pdf.min.mjs");
    renderer.GlobalWorkerOptions.workerSrc = new URL("./vendor/pdfjs-4.10.38/pdf.worker.min.mjs", document.baseURI).href;
    const task = renderer.getDocument({ data: await file.arrayBuffer(), isEvalSupported: false });
    try {
      const doc = await task.promise, both = await sidesPng(doc, 2480); if (both) return both;
      const page = await doc.getPage(1), base = page.getViewport({ scale: 1 }), viewport = page.getViewport({ scale: 2480 / base.width });
      const canvas = document.createElement("canvas"); canvas.width = Math.ceil(viewport.width); canvas.height = Math.ceil(viewport.height);
      await page.render({ canvasContext: canvas.getContext("2d"), viewport }).promise;
      return canvas.toDataURL("image/png");
    } finally { task.destroy(); }
  }
  async function cardPng(file, wantWidth = 900) {
    const renderer = await import("./vendor/pdfjs-4.10.38/pdf.min.mjs");
    renderer.GlobalWorkerOptions.workerSrc = new URL("./vendor/pdfjs-4.10.38/pdf.worker.min.mjs", document.baseURI).href;
    const task = renderer.getDocument({ data: await file.arrayBuffer(), isEvalSupported: false });
    try {
      const doc = await task.promise, both = await sidesPng(doc, Math.max(1600, wantWidth)); if (both) return both;
      const page = await doc.getPage(1), base = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: Math.min(1800 / Math.max(base.width, base.height), Math.max(1, wantWidth / base.width)) });
      const canvas = document.createElement("canvas"); canvas.width = Math.ceil(viewport.width); canvas.height = Math.ceil(viewport.height);
      await page.render({ canvasContext: canvas.getContext("2d"), viewport }).promise;
      const g = canvas.getContext("2d"), W = canvas.width, H = canvas.height, px = g.getImageData(0, 0, W, H).data;
      const ink = (i) => px[i] < 242 || px[i + 1] < 242 || px[i + 2] < 242;
      const rows = new Array(H).fill(0), cols = new Array(W).fill(0);
      for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 2) if (ink((y * W + x) * 4)) { rows[y] += 2; cols[x] += 1; }
      const rMin = W * 0.18, cMin = H * 0.06;
      let y0 = rows.findIndex((n) => n > rMin), y1 = H - 1 - [...rows].reverse().findIndex((n) => n > rMin);
      let x0 = cols.findIndex((n) => n > cMin), x1 = W - 1 - [...cols].reverse().findIndex((n) => n > cMin);
      if (y0 < 0 || x0 < 0 || y1 <= y0 || x1 <= x0) { y0 = 0; x0 = 0; y1 = H - 1; x1 = W - 1; }
      const out = document.createElement("canvas"); out.width = x1 - x0 + 1; out.height = y1 - y0 + 1;
      out.getContext("2d").drawImage(canvas, x0, y0, out.width, out.height, 0, 0, out.width, out.height);
      return out.toDataURL("image/png");
    } finally { await task.destroy(); }
  }

  // 3.99.578: the Authorization uses the LOGIN PASSWORD (no PIN; SQL 221). 3.99.507: THE DIRECTOR'S AUTHORIZATION with ONE PIN: the Director's 6-digit Settings PIN (SQL 208). The Director signed in:
  // the PIN alone; someone else's login: the Director's ID card (scanned) and that PIN. Gives { code, pin } or null.
  function directorAuth(what) {
    const me = isAdmin();
    return new Promise((resolve) => {
      let code = "", done = false;
      // 3.99.512: the word is AUTHORIZATION only; after the card scan the card holder's name shows
      const m = E.modal("Authorization", `<div class="vp"><span class="vp-ic">${ic("lock")}</span>
        <p>${esc(what)}.<br>${me ? "Enter your <b>login password</b>." : "Scan the Director's ID card and type the Director's <b>login password</b>."}</p>
        ${me ? "" : `<div class="btnrow"><button type="button" class="btn" id="daScan">${ic("camera")} Scan ID Card</button><span id="daCard" class="muted">No card scanned</span></div>`}
        <input id="daPin" class="vp-in vp-pw" type="password" autocomplete="${me ? "current-password" : "off"}" placeholder="Login password" aria-label="Login password">
        ${me ? E.fpButton?.("daFp") || "" : ""}
        <div id="daMsg" class="vp-msg" role="status"></div></div>`,
        `<button type="button" class="btn" data-x>Cancel</button><button type="button" class="btn primary" id="daOk">${ic("check")} Authorize</button>`, { onClose: () => { if (!done) resolve(null); }, cls: "vp-modal" });
      const end = (v) => { done = true; m.close(); resolve(v); };
      const say = (t) => ($("#daMsg", m.el).textContent = t);
      setTimeout(() => $("#daPin", m.el)?.focus(), 60);
      $("[data-x]", m.el).onclick = () => end(null);
      if ($("#daScan", m.el)) $("#daScan", m.el).onclick = () => E.scanDialog(async (t) => {
        code = String(t || "").trim(); const out = $("#daCard", m.el);
        if (!/^EMONID\|EOID-/i.test(code)) { out.textContent = "Not an ID card QR"; code = ""; return; }
        out.textContent = `Card ${code.split("|")[1]} · checking…`;
        const { data: cd } = await sb.rpc("check_employee_card", { p_code: code }).then((r) => r, () => ({ data: null }));
        out.innerHTML = cd?.found ? `<b>${esc(String(cd.name || "").toUpperCase())}</b> · ${esc(cd.card_no || code.split("|")[1])}${cd.state && cd.state !== "VALID" ? ` · <b class="bad">${esc(cd.state)}</b>` : ""}` : `Card ${esc(code.split("|")[1])}`;
        $("#daPin", m.el).focus();
      }, { title: "Scan ID Card", hint: "Hold the back of the ID card (the QR code) in front of the camera.", photo: false });
      // 3.99.617: the Director's FINGERPRINT instead of the password (the server takes it for 2 minutes)
      if ($("#daFp", m.el)) $("#daFp", m.el).onclick = async () => {
        const b = $("#daFp", m.el); b.disabled = true; say("Touch the fingerprint reader…");
        const f = await E.fingerprintCheck();
        b.disabled = false;
        if (!f.ok) return say(f.why);
        go(true);
      };
      const go = async (fp = false) => {
        const pin = fp === true ? "" : $("#daPin", m.el).value;
        if (!me && !code) return say("Scan the ID card first.");
        if (!pin && fp !== true) return say("Type the login password.");
        $("#daOk", m.el).disabled = true; say("Checking…");
        const { data, error } = await sb.rpc("director_authorize", { p_code: me ? "" : code, p_pin: pin });
        $("#daOk", m.el).disabled = false;
        if (error) { say(""); return fail(error, /function|schema cache|PGRST202/.test(error.message || "") ? "Run the database update 208 first" : "Could not check the authorization"); }
        if (!data?.ok) { say(fp === true && /Wrong password/.test(data?.why || "") ? "Run the database update 226 first, or type your password." : data?.why || "Not authorized."); $("#daPin", m.el).value = ""; return; }
        if (me) E.vaultOpened?.(); // the same PIN: Settings stays open for 10 minutes too
        // 3.99.512: AUTHORIZED with the person's name, then the window closes
        $(".vp", m.el).innerHTML = `<div class="da-ok">${ic("check")}<b>AUTHORIZED</b><span>${esc(String(data.name || "").toUpperCase())}</span><em class="mono" id="daEoid">${esc(data.card_no || "")}</em></div>`;
        if (!data.card_no && E.S.empId) Promise.resolve(sb.from("employee_cards").select("card_no").eq("employee_id", E.S.empId).eq("status", "active").order("issued_at", { ascending: false }).limit(1).maybeSingle())
          .then(({ data: c }) => { const x = $("#daEoid", m.el); if (x && c?.card_no) x.textContent = c.card_no; }, () => {});
        $("#daOk", m.el).hidden = true; done = true;
        resolve({ code: me ? "" : code, pin }); // 3.99.515: the next step opens at once (no waiting)
        setTimeout(() => m.close(), 1500);
      };
      $("#daOk", m.el).onclick = () => go();
      m.el.addEventListener("keydown", (e) => { if (e.key === "Enter") go(); });
    });
  }
  // ---------- a scanned card (anyone): who it belongs to and whether it is valid ----------
  async function cardCheck(code) {
    const { data, error } = await sb.rpc("check_employee_card", { p_code: code });
    if (error) return { html: `<div class="vf-bad"><div class="vf-seal">!</div><div class="vf-title">CANNOT CHECK RIGHT NOW</div><div class="vf-sub">${esc(error.message)}</div></div>` };
    if (!data?.found) return { html: `<div class="vf-bad"><div class="vf-seal">✖</div><div class="vf-title">NOT A VALID ID CARD</div><div class="vf-sub">This card is not an ${esc(C.company.name)} employee ID card. It may be fake or damaged.</div></div>` };
    const ok = data.state === "VALID";
    // 3.99.586: ANTI-FORGERY: a staff member checking a card sees the holder's PHOTO from the records (a copied QR on a
    // fake card shows the real holder's face and name, not the person holding the fake card)
    const photo = data.employee_id ? await Promise.resolve(sb.from("employees").select("photo_path").eq("id", data.employee_id).maybeSingle())
      .then((r) => (r.data?.photo_path ? E.signedUrl(r.data.photo_path, 600) : ""), () => "").catch(() => "") : "";
    return { data, html: `<div class="${ok ? "vf-ok" : "vf-bad"}"><div class="vf-seal">${ok ? ic("check") : "✖"}</div>
      <div class="vf-title">EMPLOYEE ID CARD · ${esc(data.state)}</div><div class="vf-sub">${ok ? `VERIFIED BY ${esc(C.company.name)}` : data.state === "REPLACED" ? "This card was replaced by a newer card." : data.state === "BLOCKED" ? "This card is BLOCKED (lost or stolen). Do not accept it." : data.state === "EXPIRED" ? "This card has expired." : "This card is no longer valid."}</div>
      ${photo ? `<div class="vf-photo"><img src="${esc(photo)}" alt="Photo on record"><small>PHOTO ON RECORD</small></div>` : ""}
      <table class="vf-fields"><tbody>${[["Name", data.name], ["Position", data.position], ["EOID", data.card_no], ["Issued", mdy(data.issued_at)], ["Valid Until", mdy(data.valid_until)]]
        .map(([k, v]) => `<tr><th>${esc(k)}</th><td>${esc(v || "—")}</td></tr>`).join("")}</tbody></table>
      <p class="vf-match">${ic("shield")} The NAME, the EOID${photo ? " and the PHOTO" : ""} on the card must be the same as here. If one is different, the card is FAKE: do not accept it.</p>
      <div class="vf-when">Checked ${esc(E.dateTime(new Date().toISOString()))}</div></div>` };
  }
  // from a scan inside the portal: a window with the result (the code itself is never put in the address bar)
  async function showCardCheck(code) {
    const r = await cardCheck(code);
    const open = r.data?.employee_id && E.canOpen?.("employee");
    const m = E.modal("Employee ID Card", `<div class="vf-card-check">${r.html}</div>`,
      `${open ? `<button type="button" class="btn primary" data-open>${ic("eye")} Open Employee</button>` : ""}<button type="button" class="btn" data-x>Close</button>`);
    $("[data-x]", m.el).onclick = m.close;
    if (open) $("[data-open]", m.el).onclick = () => { m.close(); location.hash = "employee/" + r.data.employee_id; };
  }

  Object.assign(E, { appSubmitted, cardJourneyBox, saveApprovedCard, retryCardPdfs, idCardTab, cardInfoBox, cardCheck, showCardCheck, idCardSheet: sheet, idCollection: collectionRecord, cardBlackInk: blackInk, savedCardSides: savedSides, resignCards, directorAuth, tempPinCheck, esignBox, reissueForm, printReissueApp }); // idCardSheet: for the print checks
})();
