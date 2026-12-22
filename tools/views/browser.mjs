// A test browser that takes turns with the others on this machine's graphics card.
//
// Several sessions work on this site at once, each in its own worktree, and all of them open it in headless Chrome. Two
// at a time is what the card holds comfortably; more run it out of memory and make every timing meaningless. So open()
// waits for one of SLOTS places (files in the system's temp folder, freed when their process ends), and with
// `quiet: true` it waits until it is alone, and keeps others out until it closes: use that for timings only, and keep
// it under a minute.
//
//   import { open, sleep } from "../../tools/views/browser.mjs";
//   const p = await open({ url: "http://localhost:5173/?novideo#flood=2022&at=2022-02-28T09:20", phone: false });
//   await p.ready();                 // the loading screen has gone
//   await p.ev("document.title");    // run something in the page (awaited, returned by value)
//   await p.shot("out.jpg"); console.log(p.errors()); await p.close();
//
// Chrome's path: CHROME in the environment, else the usual places. `ws` comes in with wrangler.
import { spawn } from "node:child_process"; import fs from "node:fs"; import os from "node:os"; import path from "node:path";
import WebSocket from "ws";

const SLOTS = 2, DIR = path.join(os.tmpdir(), "floodlines-browsers");
export const sleep = ms => new Promise(r => setTimeout(r, ms));
const alive = pid => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === "EPERM"; } };
const file = n => path.join(DIR, n);
// Who holds place n: null when free (a place left by a process that has ended is cleared).
function holder(n) {
  let pid; try { pid = +fs.readFileSync(file(n), "utf8"); } catch { return null; }
  if (pid && alive(pid)) return pid;
  try { if (!pid && Date.now() - fs.statSync(file(n)).mtimeMs < 2000) return -1; fs.unlinkSync(file(n)); } catch {}   // being written just now
  return null;
}
const grab = n => { try { fs.writeFileSync(file(n), String(process.pid), { flag: "wx" }); return true; } catch { return false; } };
const places = Array.from({ length: SLOTS }, (_, i) => "place" + i);

// Wait for a turn; returns the function that gives it back.
export async function turn({ quiet = false } = {}) {
  fs.mkdirSync(DIR, { recursive: true });
  const mine = [], free = () => { for (const n of mine.splice(0)) try { fs.unlinkSync(file(n)); } catch {} };
  process.once("exit", free);
  for (let said = false; ; said = true) {
    if (quiet) {                                                   // ask for quiet first, so newcomers hold back, then wait for the rest to finish
      if (!mine.includes("quiet") && !holder("quiet") && grab("quiet")) mine.push("quiet");
      if (mine.includes("quiet") && places.every(n => !holder(n))) return free;
    } else if (!holder("quiet")) for (const n of places) if (!holder(n) && grab(n)) {
      mine.push(n); if (!holder("quiet")) return free;
      free(); break;
    }
    if (!said) console.error("waiting for a turn on the graphics card…");
    await sleep(700 + Math.random() * 600);
  }
}

const CHROME = [process.env.CHROME, "C:/Program Files/Google/Chrome/Application/chrome.exe", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome"].find(f => f && fs.existsSync(f));

export async function open({ url, phone = false, w = 1440, h = 900, quiet = false, before = "" }) {
  if (phone) { w = 375; h = 812; }
  const done = await turn({ quiet });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "floodlines-chrome-"));
  const ch = spawn(CHROME, ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${dir}`, "--no-first-run", "--no-default-browser-check", "--enable-unsafe-webgpu", "--mute-audio", `--window-size=${w},${h}`, "about:blank"], { stdio: "ignore" });
  let closed = false;
  const kill = () => { try { ch.kill(); } catch {} };
  process.once("exit", kill);
  const wait = new Map(), said = []; let id = 0, ws;
  const send = (method, params = {}) => new Promise(r => { wait.set(++id, r); ws.send(JSON.stringify({ id, method, params })); });
  const close = async () => {
    if (closed) return; closed = true;
    try { await Promise.race([send("Browser.close"), sleep(2500)]); } catch {}
    await sleep(600); kill(); done();
    for (let i = 0; i < 6; i++) { try { fs.rmSync(dir, { recursive: true, force: true }); break; } catch { await sleep(400); } }
  };
  try {
    let port; for (let i = 0; i < 80 && !port; i++) { await sleep(200); try { port = +fs.readFileSync(path.join(dir, "DevToolsActivePort"), "utf8").split("\n")[0]; } catch {} }
    const tabs = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
    ws = new WebSocket(tabs.find(t => t.type === "page").webSocketDebuggerUrl, { maxPayload: 1e9 });
    await new Promise((r, x) => { ws.once("open", r); ws.once("error", x); });
  } catch (e) { await close(); throw e; }
  ws.on("message", m => {
    const d = JSON.parse(m);
    if (d.id) { wait.get(d.id)?.(d.result ?? d); wait.delete(d.id); }
    if (d.method === "Runtime.consoleAPICalled" && /error|warning/.test(d.params.type)) said.push(d.params.type + ": " + d.params.args.map(a => a.value ?? a.description).join(" ").slice(0, 500));
    if (d.method === "Runtime.exceptionThrown") said.push("uncaught: " + (d.params.exceptionDetails.exception?.description || d.params.exceptionDetails.text).slice(0, 500));
  });
  const ev = async s => { const r = await send("Runtime.evaluate", { expression: s, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error("in the page: " + (r.exceptionDetails.exception?.description || r.exceptionDetails.text)); return r.result?.value; };
  await send("Runtime.enable"); await send("Page.enable");
  await send("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: phone ? 2 : 1, mobile: phone, screenWidth: w, screenHeight: h });
  if (phone) {
    await send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
    await send("Emulation.setUserAgentOverride", { userAgent: "Mozilla/5.0 (Linux; Android 15; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Mobile Safari/537.36", platform: "Linux armv8l" });
  }
  if (before) await send("Page.addScriptToEvaluateOnNewDocument", { source: before });
  await send("Page.navigate", { url });
  const until = async (js, seconds = 60) => { for (const t = Date.now(); Date.now() - t < seconds * 1000; await sleep(150)) if (await Promise.race([ev(js).catch(() => false), sleep(15000)]) === true) return true; return false; };
  return {
    send, ev, until, close, w, h,
    ready: (seconds = 90) => until("!!window.__boot?.done && !document.getElementById('ldStage')", seconds),
    mouse: (type, x, y, o = {}) => send("Input.dispatchMouseEvent", { type, x, y, button: "left", buttons: type === "mouseReleased" ? 0 : 1, clickCount: 1, ...o }),
    shot: async f => { const s = await send("Page.captureScreenshot", { format: "jpeg", quality: 86 }); fs.mkdirSync(path.dirname(path.resolve(f)), { recursive: true }); fs.writeFileSync(f, Buffer.from(s.data, "base64")); },
    // Console errors and warnings, once each, without the ones that mean nothing here.
    errors: () => [...new Set(said)].filter(e => !/non-indexed|favicon/i.test(e)),
  };
}
