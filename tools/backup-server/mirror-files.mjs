// EMON OVERRUNS standby server: keeps a copy of every uploaded file (photos, scans, signatures).
//   node mirror-files.mjs download   live Supabase Storage  ->  FILES_DIR/<bucket>/<path>  (only files not there yet)
//   node mirror-files.mjs upload     FILES_DIR              ->  this PC's Supabase Storage (only files it lacks)
// Environment: FILES_DIR, and CLOUD_URL + CLOUD_SERVICE_KEY (download) or LOCAL_URL + LOCAL_SERVICE_KEY (upload).
// Run by standby.sh inside a node container; needs no packages.
import fs from "node:fs";
import path from "node:path";

const mode = process.argv[2];
const FILES = process.env.FILES_DIR || "/files";
const BUCKETS_FILE = path.join(FILES, "buckets.json");

const storage = (url, key) => {
  const H = { apikey: key, Authorization: "Bearer " + key };
  const api = async (p, o = {}) => {
    const res = await fetch(url + "/storage/v1" + p, { ...o, headers: { ...H, ...(o.body && typeof o.body === "string" ? { "Content-Type": "application/json" } : {}), ...(o.headers || {}) } });
    return res;
  };
  const json = async (p, o) => {
    const res = await api(p, o);
    const text = await res.text();
    if (!res.ok) throw new Error(`${p}: ${res.status} ${text.slice(0, 200)}`);
    return text ? JSON.parse(text) : null;
  };
  // every file of a bucket, as "folder/name" paths
  const list = async (bucket) => {
    const out = [];
    const walk = async (prefix) => {
      for (let offset = 0; ; offset += 1000) {
        const rows = await json(`/object/list/${bucket}`, { method: "POST", body: JSON.stringify({ prefix, limit: 1000, offset, sortBy: { column: "name", order: "asc" } }) });
        if (!Array.isArray(rows) || !rows.length) return;
        for (const o of rows) {
          const key = prefix ? `${prefix}/${o.name}` : o.name;
          if (o.id) out.push({ key, size: o.metadata?.size, type: o.metadata?.mimetype });
          else await walk(key); // a folder
        }
        if (rows.length < 1000) return;
      }
    };
    await walk("");
    return out;
  };
  const objUrl = (bucket, key) => `/object/${bucket}/${key.split("/").map(encodeURIComponent).join("/")}`;
  return { api, json, list, objUrl };
};

const local = (bucket, key) => path.join(FILES, bucket, ...key.split("/"));

async function download() {
  const s = storage(process.env.CLOUD_URL, process.env.CLOUD_SERVICE_KEY);
  const buckets = await s.json("/bucket");
  fs.mkdirSync(FILES, { recursive: true });
  fs.writeFileSync(BUCKETS_FILE, JSON.stringify(buckets, null, 1));
  let got = 0, had = 0, failed = 0;
  for (const b of buckets) {
    for (const o of await s.list(b.id)) {
      const dest = local(b.id, o.key);
      if (fs.existsSync(dest) && (o.size == null || fs.statSync(dest).size === o.size)) { had++; continue; }
      const res = await s.api(s.objUrl(b.id, o.key));
      if (!res.ok) { console.log(`  could not download ${b.id}/${o.key}: ${res.status}`); failed++; continue; }
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest + ".part", Buffer.from(await res.arrayBuffer()));
      fs.renameSync(dest + ".part", dest);
      got++;
    }
  }
  console.log(`Files from the live server: ${got} new, ${had} already copied${failed ? `, ${failed} FAILED` : ""} (${buckets.length} buckets)`);
  if (failed) process.exitCode = 2;
}

const mime = (f) => ({ ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".webp": "image/webp", ".gif": "image/gif",
  ".pdf": "application/pdf", ".svg": "image/svg+xml", ".json": "application/json", ".txt": "text/plain" })[path.extname(f).toLowerCase()] || "application/octet-stream";

async function upload() {
  const s = storage(process.env.LOCAL_URL, process.env.LOCAL_SERVICE_KEY);
  if (!fs.existsSync(BUCKETS_FILE)) { console.log("Files: nothing copied yet"); return; }
  const buckets = JSON.parse(fs.readFileSync(BUCKETS_FILE, "utf8"));
  const have = new Set((await s.json("/bucket")).map((b) => b.id));
  let put = 0, had = 0, failed = 0;
  for (const b of buckets) {
    const settings = { id: b.id, name: b.name, public: !!b.public, file_size_limit: b.file_size_limit ?? null, allowed_mime_types: b.allowed_mime_types ?? null };
    if (!have.has(b.id)) await s.json("/bucket", { method: "POST", body: JSON.stringify(settings) });
    else await s.json(`/bucket/${b.id}`, { method: "PUT", body: JSON.stringify(settings) });
    const dir = path.join(FILES, b.id);
    if (!fs.existsSync(dir)) continue;
    const there = new Map((await s.list(b.id)).map((o) => [o.key, o.size]));
    const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? walk(path.join(d, e.name)) : e.name.endsWith(".part") ? [] : [path.join(d, e.name)]);
    for (const f of walk(dir)) {
      const key = path.relative(dir, f).split(path.sep).join("/");
      const size = fs.statSync(f).size;
      if (there.has(key) && (there.get(key) == null || there.get(key) === size)) { had++; continue; }
      const res = await s.api(s.objUrl(b.id, key), { method: "POST", body: fs.readFileSync(f), headers: { "Content-Type": mime(f), "x-upsert": "true" } });
      if (!res.ok) { console.log(`  could not upload ${b.id}/${key}: ${res.status} ${(await res.text()).slice(0, 150)}`); failed++; continue; }
      put++;
    }
  }
  console.log(`Files on the standby: ${put} added, ${had} already there${failed ? `, ${failed} FAILED` : ""}`);
  if (failed) process.exitCode = 2;
}

try {
  if (mode === "download") await download();
  else if (mode === "upload") await upload();
  else { console.error("use: node mirror-files.mjs download|upload"); process.exit(1); }
} catch (e) {
  console.error("Files FAILED: " + e.message);
  process.exit(1);
}
