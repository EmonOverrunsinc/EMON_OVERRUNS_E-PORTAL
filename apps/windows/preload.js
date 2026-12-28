// EMON OVERRUNS BUSINESS MANAGEMENT SOFTWARE for Windows: what the BMS page may ask of the app. Only scanning; the app itself checks
// that the request comes from the BMS.
// The same file is used by the Linux app (apps/linux), which scans too from 1.1 (SANE). Without EOApp.scan the BMS
// shows no Scan buttons.
const { contextBridge, ipcRenderer } = require("electron");
const WIN = process.platform === "win32";
const SCANS = WIN || process.platform === "linux";

const api = {
  windows: WIN,
  linux: process.platform === "linux",
  // 1.8: the window has no Windows title bar; its buttons sit in the BMS top bar (the page leaves room for them)
  overlay: true,
  menu: () => ipcRenderer.invoke("eo-menu"),
  // 1.9: print at once in the Windows print window (printer, copies, pages can be chosen there)
  // Linux 1.2: straight to the printer, without a window
  print: () => ipcRenderer.invoke("eo-print"),
  // Scan one page with the scanner of this computer (an HP printer and others, through Windows). dialog: true opens
  // the scanner window, where the scanner, colour and size can be chosen. onProgress (1.5) gets { stage, text, pct }
  // while it runs (pct is null while the scanner window is open). Gives back { ok, name, type, data (base64) },
  // { cancelled: true } or { error }.
  scan: !SCANS ? undefined : (opts, onProgress) => {
    const listen = (_e, p) => { if (typeof onProgress === "function") { try { onProgress(p); } catch {} } };
    ipcRenderer.on("eo-scan-progress", listen);
    return ipcRenderer.invoke("eo-scan", { dialog: !!(opts && opts.dialog) })
      .finally(() => ipcRenderer.removeListener("eo-scan-progress", listen));
  },
  // Stops the scan that is running (1.5).
  cancelScan: !SCANS ? undefined : () => ipcRenderer.invoke("eo-scan-cancel"),
};
for (const k of Object.keys(api)) if (api[k] === undefined) delete api[k];
contextBridge.exposeInMainWorld("EOApp", api);
