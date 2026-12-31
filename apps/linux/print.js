// Printing in the Linux app (1.2): PRINT sends the paper straight to the printer, without the print window. The page is
// made into a PDF with its own paper size (A4, A4 landscape or Letter) and given to lp, the print program of Ubuntu.
const { spawn } = require("child_process");

const LP = process.env.EO_LP || "lp", LPSTAT = process.env.EO_LPSTAT || "lpstat";

// Runs a program; its words are always English, so they can be read here.
function run(program, args, { input, timeout = 30000 } = {}) {
  return new Promise((resolve) => {
    let out = "", err = "";
    const child = spawn(program, args, { env: { ...process.env, LC_ALL: "C" }, stdio: ["pipe", "pipe", "pipe"] });
    const timer = setTimeout(() => { err += "no answer"; child.kill(); }, timeout);
    child.stdout.on("data", (d) => { out += d; });
    child.stderr.on("data", (d) => { err += d; });
    child.stdin.on("error", () => {}); // the program ended before it read everything: its exit code says why
    child.on("error", (e) => { clearTimeout(timer); resolve({ code: -1, out, err: e.message }); });
    child.on("close", (code) => { clearTimeout(timer); resolve({ code: code === null ? -1 : code, out, err: err.trim() }); });
    child.stdin.end(input);
  });
}

// The printers of this computer, and the default one (Settings › Printers of Ubuntu).
async function printers() {
  const [all, def] = await Promise.all([run(LPSTAT, ["-e"]), run(LPSTAT, ["-d"])]);
  return {
    names: all.code === 0 ? all.out.split("\n").map((l) => l.trim()).filter(Boolean) : [],
    main: (def.out.match(/^system default destination: (\S+)/m) || [])[1] || "",
  };
}

// The paper for lp, from the size of the first page of the PDF (points): Letter for the Collection Voucher, else A4.
function paperOf(pdf) {
  const m = pdf.toString("latin1").match(/\/MediaBox\s*\[\s*[\d.]+\s+[\d.]+\s+([\d.]+)\s+([\d.]+)/);
  const long = m ? Math.max(Number(m[1]), Number(m[2])) : 0;
  return Math.abs(long - 792) < 4 ? "Letter" : "A4";
}

// Prints the page at once. chosen: the printer of App Menu › Printer; empty: the default printer of Ubuntu.
// Gives back { ok, printer, paused } or { error }.
async function printDirect(wc, chosen) {
  const { names, main } = await printers();
  const printer = names.includes(chosen) ? chosen : main;
  if (!printer) return { error: "no default printer" };
  const pdf = await wc.printToPDF({ printBackground: true, preferCSSPageSize: true, pageSize: "A4", margins: { top: 0, bottom: 0, left: 0, right: 0 } });
  // the paper is already in its right size: never made smaller to fit
  const r = await run(LP, ["-d", printer, "-t", "EMON OVERRUNS ONE", "-o", `media=${paperOf(pdf)}`, "-o", "print-scaling=none"], { input: pdf });
  if (r.code !== 0) return { error: r.err || `lp ended with ${r.code}` };
  const state = await run(LPSTAT, ["-p", printer], { timeout: 5000 });
  return { ok: true, printer, paused: /\bdisabled since\b/.test(state.out) };
}

module.exports = { printDirect, printers, paperOf };
