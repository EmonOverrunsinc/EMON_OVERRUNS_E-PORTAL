// 3.99.335: the website (static files of public/) + /api/push: sends a WEB PUSH alert to the phones / computers of a
// person when a notification is saved (the database calls this; see supabase/154_web_push.sql). The push has no
// content (no encryption needed): the phone shows "EMON OVERRUNS BMS · You have a new notification".
// Only the push services of the browsers are called; the VAPID key comes with the call from the database.
// 3.99.679: the Android app (3.1) gets its alerts through Firebase Cloud Messaging: the database sends the app's alert
// addresses (tokens) and the Firebase service account; the alert shows the notification's title and text.

const PUSH_HOSTS = [/\.googleapis\.com$/, /\.push\.services\.mozilla\.com$/, /^web\.push\.apple\.com$/, /\.notify\.windows\.com$/, /\.push\.apple\.com$/];
const b64u = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const fromB64u = (s) => Uint8Array.from(atob(String(s).replace(/-/g, "+").replace(/_/g, "/") + "===".slice((String(s).length + 3) % 4)), (c) => c.charCodeAt(0));
const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json" } });

async function vapidHeader(jwk, endpoint) {
  const key = await crypto.subtle.importKey("jwk", { kty: "EC", crv: "P-256", x: jwk.x, y: jwk.y, d: jwk.d, ext: true }, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const enc = (o) => b64u(new TextEncoder().encode(JSON.stringify(o)));
  const unsigned = `${enc({ typ: "JWT", alg: "ES256" })}.${enc({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: "https://www.emonoverruns.online" })}`;
  const sig = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, new TextEncoder().encode(unsigned));
  const pub = new Uint8Array(65); pub[0] = 4; pub.set(fromB64u(jwk.x), 1); pub.set(fromB64u(jwk.y), 33);
  return `vapid t=${unsigned}.${b64u(sig)}, k=${b64u(pub)}`;
}

// Google sign-in for Firebase (OAuth 2 with the service account), kept for 50 minutes
let gTok = { email: "", token: "", until: 0 };
async function googleToken(sa) {
  if (gTok.email === sa.client_email && gTok.until > Date.now()) return gTok.token;
  const der = Uint8Array.from(atob(String(sa.private_key).replace(/-----[^-]+-----/g, "").replace(/\s+/g, "")), (c) => c.charCodeAt(0));
  const key = await crypto.subtle.importKey("pkcs8", der, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
  const enc = (o) => b64u(new TextEncoder().encode(JSON.stringify(o))), now = Math.floor(Date.now() / 1000);
  const unsigned = `${enc({ alg: "RS256", typ: "JWT" })}.${enc({ iss: sa.client_email, scope: "https://www.googleapis.com/auth/firebase.messaging", aud: "https://oauth2.googleapis.com/token", iat: now, exp: now + 3600 })}`;
  const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(unsigned));
  const r = await fetch("https://oauth2.googleapis.com/token", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
    body: `grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer&assertion=${unsigned}.${b64u(sig)}` });
  const j = await r.json().catch(() => ({}));
  if (!j.access_token) throw new Error("google sign-in failed");
  gTok = { email: sa.client_email, token: j.access_token, until: Date.now() + 50 * 60 * 1000 };
  return gTok.token;
}

async function sendFcm(fcm) {
  const sa = fcm && fcm.sa, tokens = Array.isArray(fcm && fcm.tokens) ? fcm.tokens.slice(0, 10) : [];
  if (!sa || !sa.private_key || !sa.client_email || !/^[a-z0-9-]{4,40}$/.test(String(sa.project_id || "")) || !tokens.length) return [];
  let auth; try { auth = await googleToken(sa); } catch (e) { return [{ fcm: "all", status: "sign-in failed" }]; }
  const link = String(fcm.link || "").slice(0, 200), title = String(fcm.title || "").slice(0, 120), text = String(fcm.body || "").slice(0, 300), out = [];
  for (const token of tokens) {
    try {
      const r = await fetch(`https://fcm.googleapis.com/v1/projects/${sa.project_id}/messages:send`, { method: "POST",
        headers: { Authorization: `Bearer ${auth}`, "content-type": "application/json" },
        body: JSON.stringify({ message: { token: String(token), data: { link, title, body: text }, android: { priority: "HIGH", ttl: "86400s" } } }) });
      out.push({ fcm: String(token).slice(0, 12), status: r.status + (r.ok ? "" : " " + String((await r.json().catch(() => ({}))).error?.status || "")) });
    } catch (e) { out.push({ fcm: String(token).slice(0, 12), status: "error" }); }
  }
  return out;
}

// 3.99.691: only the portal's own Firebase project can be used here (an outsider cannot send alerts through this
// address with another project), and a call is at most 64 KB
let appCfg = { at: 0, project: "" };
async function ownProject() {
  if (Date.now() - appCfg.at < 10 * 60 * 1000) return appCfg.project;
  try {
    const r = await fetch(`${SB}/rest/v1/rpc/app_push_config`, { method: "POST", headers: { apikey: SB_KEY, Authorization: `Bearer ${SB_KEY}`, "content-type": "application/json" }, body: "{}" });
    const j = r.ok ? await r.json() : null;
    appCfg = { at: Date.now(), project: String((j && j.projectId) || "") };
  } catch (_) { appCfg = { at: Date.now() - 9 * 60 * 1000, project: "" }; } // try again in a minute
  return appCfg.project;
}

async function push(request) {
  if (Number(request.headers.get("content-length") || 0) > 65536) return json({ error: "too big" }, 413);
  let body; try { const raw = await request.text(); if (raw.length > 65536) return json({ error: "too big" }, 413); body = JSON.parse(raw); } catch (_) { return json({ error: "bad body" }, 400); }
  let why = body && body.fcm ? "app:asked" : "app:none-from-db";
  if (body && body.fcm) {
    const own = await ownProject(), f = body.fcm, sa = f.sa || {};
    why = `app:asked tokens=${Array.isArray(f.tokens) ? f.tokens.length : "x"} key=${sa.private_key ? 1 : 0} mail=${sa.client_email ? 1 : 0} same=${own === String(sa.project_id || "") ? 1 : own ? 0 : "?"}`;
    if (own && String(sa.project_id || "") !== own) delete body.fcm;
  }
  const jwk = body && body.jwk, list = jwk && Array.isArray(body.endpoints) ? body.endpoints.slice(0, 20) : [];
  if ((!jwk || !jwk.d || !jwk.x || !jwk.y || !list.length) && !(body && body.fcm)) return json({ error: "nothing to send" }, 400);
  const out = [];
  for (const ep of list) {
    let host = ""; try { host = new URL(ep).hostname; } catch (_) { out.push({ ep, status: "bad" }); continue; }
    if (!PUSH_HOSTS.some((r) => r.test(host))) { out.push({ ep, status: "not a push service" }); continue; }
    try {
      const r = await fetch(ep, { method: "POST", headers: { Authorization: await vapidHeader(jwk, ep), TTL: "86400", Urgency: "high", "Content-Length": "0" } });
      out.push({ ep, status: r.status });
    } catch (e) { out.push({ ep, status: "error" }); }
  }
  out.push(...await sendFcm(body.fcm));
  // 3.99.692: a short log line for checking alerts (only the result codes, no addresses or keys)
  console.log("push", why, JSON.stringify(out.map((o) => (o.fcm ? "app:" : "web:") + o.status)));
  return json({ sent: out });
}

// 3.99.744: ONE EMAIL TO THE DIRECTOR (supabase/314_sales_check.sql). The call carries only a secret key; who gets the email
// and its words come from the database, once for each key, so nobody can send an email through this address.
const MAIL_FROM = { email: "erp@emonoverruns.online", name: "EMON OVERRUNS BMS" };
const rpc = (name, args) => fetch(`${SB}/rest/v1/rpc/${name}`, { method: "POST", headers: { apikey: SB_KEY, Authorization: `Bearer ${SB_KEY}`, "content-type": "application/json" }, body: JSON.stringify(args) });
async function mail(request, env) {
  if (Number(request.headers.get("content-length") || 0) > 1024) return json({ error: "too big" }, 413);
  let key = ""; try { const raw = await request.text(); if (raw.length <= 1024) key = String(JSON.parse(raw).key || ""); } catch (_) { /* no key */ }
  if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(key)) return json({ error: "bad key" }, 400);
  let m = null; try { const r = await rpc("take_mail", { p_key: key }); m = r.ok ? await r.json() : null; } catch (_) { /* below */ }
  if (!m || !m.to) return json({ error: "nothing to send" }, 404);
  let result = "sent";
  try { if (!env.EMAIL) throw new Error("not set up"); await env.EMAIL.send({ from: MAIL_FROM, to: m.to, subject: m.subject, text: m.text }); }
  catch (e) { result = String(e.code || "not sent").slice(0, 80); }
  try { await rpc("mail_result", { p_key: key, p_result: result }); } catch (_) { /* the email itself is what counts */ }
  console.log("mail", result);
  return json({ result }, result === "sent" ? 200 : 502);
}

// 3.99.680: the public Firebase details of the Android app (saved by the Director in Settings › Phone Alerts)
const SB = "https://cvmqjerbbejvmzypbawi.supabase.co", SB_KEY = "sb_publishable_z7RMQOs1KiLuiAfOJvqFxA_k793EDQO"; // public (as public/config.js)
async function appPush() {
  try {
    const r = await fetch(`${SB}/rest/v1/rpc/app_push_config`, { method: "POST", headers: { apikey: SB_KEY, Authorization: `Bearer ${SB_KEY}`, "content-type": "application/json" }, body: "{}" });
    const j = r.ok ? await r.json() : null;
    if (!j || !j.appId) return json({ error: "not set up" }, 404);
    return new Response(JSON.stringify({ apiKey: j.apiKey, appId: j.appId, projectId: j.projectId, senderId: j.senderId }), { headers: { "content-type": "application/json", "cache-control": "no-store" } });
  } catch (e) { return json({ error: "not available" }, 503); }
}

// 3.99.742: where this visit comes from (country, region, city, as Cloudflare sees it), for the login record
const where = (cf) => new Response(JSON.stringify({ country: cf?.country || "", region: cf?.region || "", city: cf?.city || "" }), { headers: { "content-type": "application/json", "cache-control": "no-store" } });

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/api/push") return request.method === "POST" ? push(request) : json({ ok: true });
    if (url.pathname === "/api/mail") return request.method === "POST" ? mail(request, env) : json({ ok: true });
    if (url.pathname === "/app-push.json") return appPush(); // 3.99.680: the Android app's Firebase details
    if (url.pathname === "/api/where") return where(request.cf);
    // the papers print the address in capitals: EMONOVERRUNS.ONLINE/VERIFY opens the same page
    if (/^\/verify\/?$/i.test(url.pathname) && !url.pathname.startsWith("/verify")) return Response.redirect(`${url.origin}/verify${url.search}`, 301);
    return env.ASSETS.fetch(request);
  }
};
