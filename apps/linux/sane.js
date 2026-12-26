// Scanning in the Linux app (1.1): SANE, the scanner system of Ubuntu, through its program scanimage (the package
// installs sane-utils, and sane-airscan for printers on the same Wi-Fi or USB without a driver, HP printers too).
// It gives the same answers as the PowerShell script of the Windows app (main.js): onStage gets START, CONNECT,
// SOURCE:FEEDER|GLASS, SCAN, WAIT, SAVE; the answer is OK, DEVICE:<id>|<name> or ERROR:<code>:<text>.
const { spawn } = require("child_process");
const fs = require("fs");

const CANCELLED = "80210064"; // the same code as in Windows
const PROGRAM = process.env.EO_SCANIMAGE || "scanimage";

// What scanimage says when a scan does not work, as the codes of the messages in main.js.
function errorCode(text) {
  if (/out of documents/i.test(text)) return "NO_PAPER";
  if (/feeder jammed/i.test(text)) return "JAMMED";
  if (/cover is open/i.test(text)) return "COVER_OPEN";
  if (/device busy/i.test(text)) return "BUSY";
  if (/denied/i.test(text)) return "NO_ACCESS";
  if (/open of device .* failed|no SANE devices/i.test(text)) return "OFFLINE";
  if (/I\/O/i.test(text)) return "NO_REACH";
  return "FAILED";
}

// The scanners, best way first. The same printer can be listed more than once (its driver and the driverless way).
// Webcams (v4l) are in SANE's list too, but are no scanners.
const RANK = (id) => (/^airscan:/.test(id) ? 0 : /^escl:/.test(id) ? 2 : 1);
function parseDevices(text) {
  const seen = new Set();
  return text.split("\n").map((l) => l.trim().split("\t")).filter((p) => p.length >= 3 && p[0] && !/^v4l:/.test(p[0]))
    .map(([id, vendor, model]) => ({ id, name: `${/^(noname|unknown|\*|escl|airscan|)$/i.test(vendor.trim()) ? "" : vendor.trim() + " "}${model.trim()}`.replace(/[|_]+/g, " ").replace(/\s+/g, " ").trim() || id }))
    .sort((a, b) => RANK(a.id) - RANK(b.id))
    .filter((d) => !seen.has(d.id) && seen.add(d.id));
}

// The choices of one scanner (scanimage -A), so only what this scanner knows is asked of it.
function parseOptions(text) {
  const list = (name) => ((text.match(new RegExp(`^\\s+--${name} ([^\\[\\n]+)`, "m")) || [])[1] || "").trim();
  const max = (o) => Number((text.match(new RegExp(`^\\s+-${o} [\\d.-]+\\.\\.([\\d.]+)mm`, "m")) || [])[1]) || 0;
  const words = (s) => (s ? s.split("|").map((x) => x.trim()).filter(Boolean) : []);
  return { sources: words(list("source")), modes: words(list("mode")), depths: words(list("depth")), resolution: list("resolution"), x: max("x"), y: max("y") };
}
function pickResolution(text, want) {
  const range = text.match(/^([\d.]+)\.\.([\d.]+)/);
  if (range) return Math.min(Number(range[2]), Math.max(Number(range[1]), want));
  const all = text.split("|").map(parseFloat).filter((n) => n > 0).sort((a, b) => a - b);
  return all.find((n) => n >= want) || all.at(-1) || 0;
}
function scanArgs(o, { dpi, grey, source }) {
  const args = [];
  if (source) args.push("--source", source); // first: the other choices can depend on it
  const mode = o.modes.find((m) => (grey ? /gr[ae]y/i : /colou?r/i).test(m)) || o.modes.find((m) => /gr[ae]y|colou?r/i.test(m));
  if (mode) args.push("--mode", mode);
  if (o.depths.includes("8")) args.push("--depth", "8");
  const res = pickResolution(o.resolution, dpi);
  if (res) args.push("--resolution", String(res));
  // the whole glass, at most A4 / Letter (a feeder can offer a much longer page)
  if (o.x && o.y) args.push("-l", "0", "-t", "0", "-x", String(Math.min(o.x, 216)), "-y", String(Math.min(o.y, 297)));
  return args;
}

const known = new Map(); // the choices of a scanner, asked once while the app is open

// mode "scan": one page into `file`, with the scanner deviceId / deviceName (or the first one that answers when none
// was chosen). mode "list": out gives the scanners as an array. Gives back { out, cancel } like powershell() in main.js.
function sane({ mode, file, dpi, grey, deviceId, deviceName, chosen }, { timeout = 180000, onStage, log = () => {} } = {}) {
  let child = null, stopped = "", used = null;
  const stop = (why) => {
    if (stopped) return;
    stopped = why;
    const c = child;
    if (!c) return;
    c.kill("SIGINT"); // scanimage lets the scanner finish its move first
    setTimeout(() => { if (c.exitCode === null && c.signalCode === null) c.kill("SIGKILL"); }, 5000).unref();
  };
  const timer = setTimeout(() => stop("ERROR:TIMEOUT"), timeout);
  const run = (args) => new Promise((resolve, reject) => {
    if (stopped) return reject(new Error("stopped"));
    log(`scanimage ${args.join(" ")}`);
    let out = "", err = "";
    child = spawn(PROGRAM, args, { env: { ...process.env, LC_ALL: "C.UTF-8", LANGUAGE: "C" }, stdio: ["ignore", "pipe", "pipe"] });
    child.stdout.setEncoding("utf8").on("data", (d) => { out += d; });
    child.stderr.setEncoding("utf8").on("data", (d) => { err = (err + d).slice(-4000); });
    child.on("error", (e) => reject(Object.assign(e, { code: "NO_START" })));
    child.on("exit", () => { if (stopped) { child = null; reject(new Error("stopped")); } });
    child.on("close", (code, signal) => {
      child = null;
      if (stopped) return reject(new Error("stopped"));
      if (code !== 0) log(`scanimage ended with ${code ?? signal}: ${err.trim()}`);
      resolve({ code: code ?? -1, out, err: err.trim() });
    });
  });
  const stage = (s) => { log(`STAGE:${s}`); if (onStage) onStage(s); };
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const list = async () => {
    const r = await run(["-f", "%d\t%v\t%m\t%t%n"]);
    const all = parseDevices(r.out);
    log(`scanners: ${all.map((d) => `${d.id} (${d.name})`).join(", ") || "none"}`);
    return all;
  };

  // one page from this source; busy and warming up are tried again, 3 times
  const page = async (dev, args) => {
    for (let n = 1; ; n++) {
      stage("SCAN");
      const r = await run(["-d", dev.id, ...args, "--format=jpeg", "-o", file]);
      let size = 0;
      try { size = fs.statSync(file).size; } catch {}
      if (!r.code && size) return "";
      const code = r.code ? errorCode(r.err) : "STOPPED";
      if (code !== "BUSY" || n > 3) return code;
      stage("WAIT");
      await wait(5000);
    }
  };
  const scanWith = async (dev) => {
    let o = known.get(dev.id);
    if (!o) {
      const r = await run(["-d", dev.id, "-A"]);
      if (r.code) return errorCode(r.err);
      o = parseOptions(r.out);
      known.set(dev.id, o);
    }
    // the feeder first when the scanner has one: without paper in it, the glass is used
    const feeder = o.sources.find((s) => /adf|feeder/i.test(s) && !/duplex|both|back/i.test(s));
    const glass = o.sources.find((s) => /flatbed|glass|platen/i.test(s)) || "";
    if (feeder) {
      stage("SOURCE:FEEDER");
      const code = await page(dev, scanArgs(o, { dpi, grey, source: feeder }));
      if (code !== "NO_PAPER" || !glass) return code;
    }
    stage("SOURCE:GLASS");
    return page(dev, scanArgs(o, { dpi, grey, source: glass }));
  };

  const work = async () => {
    stage("START");
    if (mode === "list") return list();
    const GONE = ["OFFLINE", "NO_REACH"];
    let code = "NO_SCANNER";
    stage("CONNECT");
    if (deviceId) {
      used = { id: deviceId, name: deviceName };
      code = await scanWith(used);
      if (!GONE.includes(code)) return code;
      known.delete(deviceId);
    }
    // The scanner's address can change (another USB port, a new start of the printer): it is looked up again by its
    // name. A scanner the person chose is never replaced by another one, which could scan someone else's page.
    stage("CONNECT");
    let all = await list();
    if (chosen && deviceId) all = all.filter((d) => d.name === deviceName);
    for (const dev of all) {
      used = dev;
      code = await scanWith(dev);
      if (![...GONE, "NO_ACCESS", "FAILED"].includes(code)) return code;
      known.delete(dev.id);
    }
    return code;
  };
  const out = work().then((r) => (Array.isArray(r) ? r : r ? `ERROR:${r}:` : "OK"))
    .catch((e) => stopped || `ERROR:${e.code === "NO_START" ? "NO_START" : "FAILED"}:${e.message}`)
    .then((r) => { clearTimeout(timer); if (!Array.isArray(r)) log(`answer ${r}`); return r; });
  return { out, cancel: () => stop(`ERROR:${CANCELLED}:cancelled`), used: () => used };
}

module.exports = { sane, parseDevices, parseOptions, scanArgs, errorCode };
