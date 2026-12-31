// Automatic update of the Windows app (1.6.0).
// Each new version is published by GitHub Actions as a release of this repository, with the Setup program
// and windows-update.json ({ version, file, url, size, sha256 }). The app reads that file at start and every 4 hours;
// when a newer version is there, it downloads the Setup program in the background, checks its size and SHA-256, and
// then asks "Restart now" or "Later". Later installs it when the app is closed. The Setup runs silently (/S) and
// opens the app again (/RELAUNCH).
// Linux (1.0 of the Linux app): the .deb is published as linux-v<version>, and linux-update.json is also kept in the
// release linux-latest (the "latest" release belongs to Windows). The app does not install it by itself: it offers
// Download, which opens the .deb in the browser, and Ubuntu installs it over the old version.
const { app, dialog, net, shell } = require("electron");
const path = require("path");
const fs = require("fs");
const crypto = require("crypto");
const { spawn } = require("child_process");
const { Readable } = require("stream");
const { pipeline } = require("stream/promises");

// The repository's first name: GitHub sends it on to EMON_OVERRUNS_E-PORTAL. The installed Windows apps (1.9 and
// older) accept a Setup program only from this exact address, so the update list keeps writing it this way
// (.github/workflows/windows-app.yml and linux-app.yml, UPDATE_REPO).
const REPO = "https://github.com/EmonOverrunsinc/EMON-OVERRUNS/releases";
const LINUX = process.platform === "linux";
const MANIFEST = LINUX ? `${REPO}/download/linux-latest/linux-update.json` : `${REPO}/latest/download/windows-update.json`;
const FILE = LINUX ? /^emon-overruns-e-portal_\d+\.\d+\.\d+_amd64\.deb$/ : /^EMON-OVERRUNS-E-Portal-Setup-\d+\.\d+\.\d+\.exe$/;
const TAG = LINUX ? "linux-v" : "windows-v";
const EVERY = 4 * 60 * 60 * 1000;

let ready = null;     // { version, file } of a checked Setup program waiting to be installed
let busy = false;
let asked = "";       // the version already offered in this run (asked once; Later = install on close)
let opts = { window: () => null, icon: undefined, log: () => {} };

const newer = (a, b) => {
  const x = String(a).split(".").map(Number), y = String(b).split(".").map(Number);
  for (let i = 0; i < 3; i++) { if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); }
  return false;
};
const folder = () => path.join(app.getPath("userData"), "updates");

async function sha256(file) {
  const h = crypto.createHash("sha256");
  await pipeline(fs.createReadStream(file), h);
  return h.digest("hex");
}

async function readManifest() {
  const res = await net.fetch(`${MANIFEST}?t=${Date.now()}`, { cache: "no-store" });
  if (res.status === 404) return null; // no release for this system yet
  if (!res.ok) throw new Error(`update list: HTTP ${res.status}`);
  const m = await res.json();
  if (!/^\d+\.\d+\.\d+$/.test(m.version || "")) throw new Error("update list: no version");
  if (!FILE.test(m.file || "")) throw new Error("update list: bad file name");
  // the Setup program (or the .deb) comes only from this repository's releases
  if (m.url !== `${REPO}/download/${TAG}${m.version}/${m.file}`) throw new Error("update list: bad address");
  if (!/^[0-9a-f]{64}$/.test(m.sha256 || "") || !(m.size > 1e6)) throw new Error("update list: no check sum");
  return m;
}

async function download(m) {
  fs.mkdirSync(folder(), { recursive: true });
  const file = path.join(folder(), m.file);
  if (fs.existsSync(file) && fs.statSync(file).size === m.size && (await sha256(file)) === m.sha256) return file;
  // old downloads go
  for (const f of fs.readdirSync(folder())) fs.rmSync(path.join(folder(), f), { force: true });
  const part = file + ".part";
  const res = await net.fetch(m.url, { cache: "no-store" });
  if (!res.ok || !res.body) throw new Error(`download: HTTP ${res.status}`);
  await pipeline(Readable.fromWeb(res.body), fs.createWriteStream(part));
  const size = fs.statSync(part).size, sum = await sha256(part);
  if (size !== m.size || sum !== m.sha256) { fs.rmSync(part, { force: true }); throw new Error("download: the check sum does not match"); }
  fs.renameSync(part, file);
  return file;
}

// Starts the silent Setup, which waits for the app to close, installs and opens the app again.
function install(relaunch) {
  if (!ready || process.platform !== "win32") return false;
  const args = ["/S"];
  if (relaunch) args.push("/RELAUNCH");
  try {
    spawn(ready.file, args, { detached: true, stdio: "ignore", windowsHide: true }).unref();
    opts.log(`update: installing ${ready.version}`);
    ready = null;
    return true;
  } catch (err) {
    opts.log(`update: could not start the Setup: ${err.message}`);
    return false;
  }
}

// Linux: the new .deb opens in the browser; Ubuntu (App Center or Software Install) installs it over this version.
async function offerLinux(m) {
  if (asked === m.version) return;
  asked = m.version;
  const w = opts.window();
  const box = {
    type: "info", title: "Update", icon: opts.icon, buttons: ["Download", "Later"], defaultId: 0, cancelId: 1,
    message: `A new version of EMON OVERRUNS ONE is ready: ${m.version}`,
    detail: `You have version ${app.getVersion()}.\n\nDownload opens ${m.file} in your browser. Open the downloaded file and press Install, then start EMON OVERRUNS ONE again.`,
  };
  const r = w ? await dialog.showMessageBox(w, box) : await dialog.showMessageBox(box);
  if (r.response === 0) shell.openExternal(m.url).catch(() => {});
}

async function offer() {
  if (!ready || asked === ready.version) return;
  asked = ready.version;
  const w = opts.window();
  const box = {
    type: "info", title: "Update", icon: opts.icon, buttons: ["Restart now", "Later"], defaultId: 0, cancelId: 1,
    message: `A new version of EMON OVERRUNS ONE is ready: ${ready.version}`,
    detail: `You have version ${app.getVersion()}.\n\nRestart now to update (about 30 seconds), or choose Later: the update is installed when you close EMON OVERRUNS ONE.`,
  };
  const r = w ? await dialog.showMessageBox(w, box) : await dialog.showMessageBox(box);
  if (r.response === 0 && install(true)) app.quit();
}

async function check(byHand) {
  if (busy) { if (byHand) note("EMON OVERRUNS ONE is already checking for a new version."); return; }
  busy = true;
  try {
    const m = await readManifest();
    if (!m || !newer(m.version, app.getVersion())) {
      if (byHand) note(`EMON OVERRUNS ONE is up to date (version ${app.getVersion()}).`);
      return;
    }
    if (LINUX) {
      if (byHand) asked = "";
      return await offerLinux(m);
    }
    if (!ready || ready.version !== m.version) {
      opts.log(`update: downloading ${m.version}`);
      ready = { version: m.version, file: await download(m) };
      opts.log(`update: ${m.version} ready`);
    }
    if (byHand) asked = "";
    await offer();
  } catch (err) {
    opts.log(`update: ${err.message}`);
    if (byHand) note("The check for a new version did not work. Please check the internet and try again.", err.message);
  } finally {
    busy = false;
  }
}

function note(message, detail) {
  const w = opts.window();
  const box = { type: "info", title: "Update", icon: opts.icon, message, detail };
  return w ? dialog.showMessageBox(w, box) : dialog.showMessageBox(box);
}

function start(o) {
  opts = { ...opts, ...o };
  if (!app.isPackaged || (process.platform !== "win32" && !LINUX)) return;
  setTimeout(() => check(false), 15000);
  setInterval(() => check(false), EVERY);
  if (LINUX) return;
  // "Later": the update is installed when the portal is closed (it opens again only when asked)
  app.on("will-quit", () => { if (ready) install(false); });
}

module.exports = { start, check: () => check(true), newer };
