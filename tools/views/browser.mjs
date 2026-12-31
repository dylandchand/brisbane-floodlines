// A test browser that takes turns with the others on this machine's graphics card.
//
// Several sessions work on this site at once, each in its own worktree, and all of them open it in headless Chrome. Too
// many run the card out of memory and make every timing meaningless. So open() queues, first come first served, for one
// of the places (files in the system's temp folder, freed when their process ends): two, and a third while the card has
// ROOM to spare. With `quiet: true` it waits its turn like the rest, then until it is alone, and keeps others out until
// it closes: use that for timings only, and keep it under a minute. A browser left open is closed after `limit` seconds.
// The wait can be long when many sessions are busy, so ask for several views in one run rather than one run a view.
//
//   import { open, sleep } from "../../tools/views/browser.mjs";
//   const p = await open({ url: "http://localhost:5173/?novideo#flood=2022&at=2022-02-28T09:20", phone: false });
//   await p.ready();                 // the loading screen has gone
//   await p.ev("document.title");    // run something in the page (awaited, returned by value)
//   await p.shot("out.jpg"); console.log(p.errors()); await p.close();
//
// Chrome's path: CHROME in the environment, else the usual places. `ws` comes in with wrangler.
import { spawn, execFileSync } from "node:child_process"; import fs from "node:fs"; import os from "node:os"; import path from "node:path";
import WebSocket from "ws";

const DIR = path.join(os.tmpdir(), "floodlines-browsers"), QUEUE = path.join(DIR, "queue"), PLACES = ["place0", "place1", "place2"];
const ROOM = 6000, STALE = 30000;   // MB of the card's memory free before a third browser opens; ms without a sign of life before a ticket is dropped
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
const drop = f => { try { fs.unlinkSync(f); } catch {} };
function room() {
  try { return +execFileSync("nvidia-smi", ["--query-gpu=memory.free", "--format=csv,noheader,nounits"], { stdio: ["ignore", "pipe", "ignore"], timeout: 3000 }).toString().split("\n")[0] > ROOM; } catch { return false; }
}
// The tickets waiting, oldest first: "<time>-<pid>-<n>", kept fresh while its process waits.
function line() {
  return fs.readdirSync(QUEUE).filter(t => {
    const p = path.join(QUEUE, t), pid = +t.split("-")[1];
    try { if (alive(pid) && Date.now() - fs.statSync(p).mtimeMs < STALE) return true; } catch { return false; }
    drop(p); return false;
  }).sort();
}

// Whether another program has a browser open beside this one's: what is timed then says nothing about the site.
export const others = () => [...PLACES, "quiet"].some(n => { const h = holder(n); return h && h !== process.pid; });

// Wait for a turn; returns the function that gives it back.
let tickets = 0;
export async function turn({ quiet = false } = {}) {
  fs.mkdirSync(QUEUE, { recursive: true });
  const name = [String(Date.now()).padStart(15, "0"), process.pid, tickets++].join("-"), ticket = path.join(QUEUE, name), mine = [];
  fs.writeFileSync(ticket, quiet ? "quiet" : "");
  const free = () => { process.off("exit", free); drop(ticket); for (const n of mine.splice(0)) drop(file(n)); };
  process.once("exit", free);
  for (let said = 0; ; ) {
    const now = new Date(); try { fs.utimesSync(ticket, now, now); } catch { fs.writeFileSync(ticket, quiet ? "quiet" : ""); }
    const ahead = line().indexOf(name);
    if (ahead === 0) {
      if (quiet) {                                                 // first in line: keep newcomers out, then wait for the rest to finish
        if (!mine.length && !holder("quiet") && grab("quiet")) mine.push("quiet");
        if (mine.length && PLACES.every(n => !holder(n))) { drop(ticket); return free; }
      } else if (!holder("quiet")) {
        const busy = PLACES.filter(holder).length, n = busy < 2 || (busy === 2 && room()) ? PLACES.find(n => !holder(n) && grab(n)) : null;
        if (n) { mine.push(n); await sleep(busy === 2 ? 4000 : 0); drop(ticket); return free; }   // a third browser: let it fill the card before the next one measures the room
      }
    }
    if (Date.now() - said > 60000) { said = Date.now(); console.error(ahead > 0 ? `waiting for the graphics card: ${ahead} ahead` : "waiting for the graphics card: next in line"); }
    await sleep(500 + Math.random() * 400);
  }
}

const CHROME = [process.env.CHROME, "C:/Program Files/Google/Chrome/Application/chrome.exe", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome"].find(f => f && fs.existsSync(f));

// (flags: more of Chrome's own switches, as "--disable-frame-rate-limit" and "--disable-gpu-vsync" to see how fast frames could come.)
export async function open({ url, phone = false, w = 1440, h = 900, quiet = false, before = "", limit = 300, flags = [] }) {
  if (phone) [w, h] = phone === "side" ? [812, 375] : [375, 812];      // ("side": held sideways)
  const done = await turn({ quiet });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "floodlines-chrome-"));
  const ch = spawn(CHROME, ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${dir}`, "--no-first-run", "--no-default-browser-check", "--enable-unsafe-webgpu", "--mute-audio", ...flags, `--window-size=${w},${h}`, "about:blank"], { stdio: "ignore" });
  let closed = false;
  const kill = () => { try { ch.kill(); } catch {} };
  process.once("exit", kill);
  const wait = new Map(), said = []; let id = 0, ws;
  const late = setTimeout(() => { console.error(`this test browser was open for ${limit} s: closing it so others get a turn`); close(); }, limit * 1000);
  const send = (method, params = {}) => new Promise((r, x) => { if (ws.readyState !== 1) return x(new Error("the test browser is closed")); wait.set(++id, [r, x]); ws.send(JSON.stringify({ id, method, params })); });
  const close = async () => {
    if (closed) return; closed = true; clearTimeout(late);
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
  // (A question still open when the browser goes is refused: left waiting, a script hung for good, and the queue behind it.)
  ws.on("close", () => { for (const [, x] of wait.values()) x(new Error("the test browser was closed")); wait.clear(); });
  ws.on("message", m => {
    const d = JSON.parse(m);
    if (d.id) { wait.get(d.id)?.[0](d.result ?? d); wait.delete(d.id); }
    if (d.method === "Runtime.consoleAPICalled" && /error|warning/.test(d.params.type)) said.push(d.params.type + ": " + d.params.args.map(a => a.value ?? a.description).join(" ").slice(0, 500));
    if (d.method === "Runtime.exceptionThrown") said.push("uncaught: " + (d.params.exceptionDetails.exception?.description || d.params.exceptionDetails.text).slice(0, 500));
  });
  const ev = async s => { const r = await send("Runtime.evaluate", { expression: s, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error("in the page: " + (r.exceptionDetails.exception?.description || r.exceptionDetails.text)); return r.result?.value; };
  await send("Runtime.enable"); await send("Page.enable");
  await send("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: phone ? 2 : 1, mobile: !!phone, screenWidth: w, screenHeight: h });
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
