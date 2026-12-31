// The first load (#ldStage, index.html): the whole window while the city gets ready. A still of the opening view
// shows from the first paint; once the city's files are in, a drone flight over the city fades in over it (the
// network is idle by then: the rest of the wait is the graphics card compiling shaders). In the middle one solid card
// (every word on it, never on the moving flight): the title, one sentence, a disc that fills with water beside the
// step under way and roughly how long is left, and on a first visit the question; once nothing is asked, a line about
// the flood that changes every seven seconds. When the city is ready (and a first visitor has said where to
// start) it fades into the live view, which ui/arrival.js has on the same opening view.
//
// The page can be busy for seconds at a time while shaders compile, and anything script draws stops then (the
// percentage, the time left). So the water level is a CSS transition gliding toward the end of the step under way
// over the time that step should take, never past it; the browser keeps playing that, the waves, the ripples and
// the video on its own. The percentage follows the level as drawn.
//
// The bar is weighted by time, not bytes: each step counts for about how long it takes (seconds, measured on a
// desktop in Chrome, December 2026), and moves within itself by what it can measure (bytes as they stream in,
// build steps done, shaders compiled). The time left is the time so far scaled by the share done.
// Outside the first load, fetchTracked still reports progress to its caller (a year's recording, say).
import { front } from "../front/state.js";
import { bootFile, bootVideo, bootVideoEnd } from "../render/boot.js";
import { pickQuality, FORCE_WEBGL, splitWanted, FIREFOX } from "../render/engine.js";
import { FLIGHT, H264, decodeQuery, measureRate, pickFlight } from "./flightpick.js";

const $ = id => document.getElementById(id);

// Uncompressed sizes in public/data/cbd/ (December 2026), used when a response doesn't give its own length.
const SIZE = {
  "meta.json": 4e3, "grid.bin": 672e3, "buildings.json": 407e3, "features.json": 241e3, "drains.json": 298e3,
  "gauge.json": 20e3, "survey.json": 325e3, "kerbmarks.json": 73e3, "footpath.json": 272e3, "roofshapes.bin": 271e3, "decks.json": 26e3, "evenground.bin": 173e3, "roadsides.json": 160e3, "roofplant.json": 43e3, "southbank.json": 33e3, "weather.json": 16e3, "streets.webp": 1.55e6, "places.json": 13e3, "milestones.json": 14e3, "replay-2022.bin": 1.27e6, "replay-2011.bin": 1.79e6, "replay-1974.bin": 3.28e6,
  "replay-2022-sea80.bin": 1.86e6, "replay-2011-sea80.bin": 2.48e6,
};
const CITY = ["meta.json", "grid.bin", "buildings.json", "features.json", "drains.json", "gauge.json", "survey.json", "places.json", "milestones.json", "kerbmarks.json", "footpath.json", "roofshapes.bin", "decks.json", "evenground.bin", "roofplant.json", "weather.json", "southbank.json", "streets.webp"];
const cityBytes = CITY.reduce((s, f) => s + SIZE[f], 0);

// The steps, in order, with the seconds each took (WebGPU, desktop; on a phone or a slow line all of it is slower,
// but in about these shares). "engine" (starting WebGPU) runs beside the files and counts with them.
const STEPS = [
  { id: "files", label: "Fetching the city", w: 1 },
  { id: "build", label: "Building the streets", w: 3.5 },
  { id: "shaders", label: "Preparing the 3D view", w: 14 },
  { id: "flood", label: "Loading the flood", w: 1 },
];
// On a desktop with WebGPU, street level's shaders (world/warmup.js warmStreet: the near things, then the full facade
// and the walk water) are compiled under the stage too, so the live view is smooth from the start and walking in
// doesn't wait. About 34 s on a first visit (Chrome, desktop, 18 Dec 2026), a few on a return (shaders are cached).
// Phones and WebGL 2 still do it after the first view or on demand (ui/panels.js); if WebGPU turns out not to start,
// panels.js marks the step done.
const STREET = { id: "street", label: "Preparing street level", w: 30 };
export const streetInLoad = () => STEPS.includes(STREET);
// The split opening (world/prepare.js) leaves street level for after the stage; its map view takes about 6 s.
const wantStreet = () => !splitWanted() && "gpu" in navigator && pickQuality() !== "low" && !FORCE_WEBGL && !/[?&]nowarm(&|=|$)/.test(location.search);
const parts = new Map();   // part → fraction done
let active = false, shown = 0, t0 = 0, facts = [], factAt = 0, factI = 0, leftShown = 0, ended = false, gone = false;
let glide = { k: -1, at: 0 };   // the level's current transition: the step it heads for, and when it was set
const file = new Map();    // city file → bytes received, and expected

export const loading = () => active;
// The stage is still over the map (fading counts): the weather of the day waits for it to go (main.js), since the
// flight and the opening view behind it are clear skies, and rolls in over the live map after.
export const stageShowing = () => !!$("ldStage");

// A first visit asks where to start while the city loads: the question sits at the foot of the card. Called again when
// it is answered (ui/mode.js), which lets a finished load fade in.
export function placeLoader() {
  const w = $("welcome"), st = $("ldStage");
  if (!st) return;
  if (!w.hidden && w.parentElement !== $("ldSlot")) { $("ldSlot").append(w); w.querySelector(".choice.main")?.focus({ preventScroll: true }); }
  st.classList.toggle("asking", !w.hidden);
  if (ended && w.hidden) leave();
}
// Picked before the city is ready: the question goes, and a line says what happens next.
const NEXT = { story: "The story starts when the city is ready.", simple: "The flood starts when the city is ready.", full: "The model opens when the city is ready.", walk: "You'll be on the street when the city is ready.", moment: "That place opens when the city is ready.", find: "The list of places opens when the city is ready." };
export function pickedEarly(view) {
  if (active && $("ldNext")) $("ldNext").textContent = NEXT[view] || "";
}
// The flood the first view will show, for the last step's name and the line under the bar.
export function loadingFlood(name, year) {
  STEPS.find(s => s.id === "flood").label = `Loading the ${name} flood`;
  facts = FACTS[year] || FACTS[2022];
  factI = 0; factAt = 0;
  if (active) drawSteps();
}
// Plain statements about the floods and the model, true to the record (CLAUDE.md, the drawer).
const COMMON = [
  "Pink roofs mark buildings with water at the door.",
  "The model takes the river level recorded at the gauge and works out, on 5 m squares, where the water spreads through the streets.",
  "The ground is the State's 2019 LiDAR survey; the buildings come from OpenStreetMap and the same LiDAR.",
];
const FACTS = {
  2022: ["On 28 February 2022 the river rose to 3.85 m above sea level at the City gauge, around 9 am.", "The 2011 flood reached 4.46 m there, and 1974's 5.45 m.", ...COMMON],
  2011: ["On 13 January 2011 the river peaked at 4.46 m above sea level at the City gauge.", "The 2022 flood reached 3.85 m there, and 1974's 5.45 m.", ...COMMON],
  1974: ["In late January 1974 the river reached 5.45 m above sea level in the city, the highest of the three floods here.", "The 2011 flood reached 4.46 m, and 2022's 3.85 m.", ...COMMON],
};

export function startLoading() {
  active = true; t0 = performance.now(); leftShown = 0;
  // (Firefox: 26 and 17 s; the light tier, phones and computers without WebGPU: about 9. Measured December 2026.)
  const w = splitWanted() ? 6 : pickQuality() === "low" ? 9 : FIREFOX ? 26 : 0;
  if (w) STEPS.find(s => s.id === "shaders").w = w;
  if (FIREFOX) STREET.w = 17;
  if (wantStreet() && !STEPS.includes(STREET)) STEPS.push(STREET);
  placeLoader();
  document.body.classList.add("loading");   // the panel waits under the stage until there is something to show
  for (const s of STEPS) parts.set(s.id, 0);
  parts.set("engine", 0);
  if (!facts.length) facts = FACTS[2011];
  drawSteps();
  $("ldPause").addEventListener("click", togglePause);
  requestAnimationFrame(draw);
}
// Mark parts done (the old interface: a label is no longer needed, the steps name themselves).
export function stage(_text, done) {
  if (!active || !done) return;
  for (const k of [].concat(done)) partProgress(k, 1);
}
export function partProgress(id, f) {
  if (!active) return;
  parts.set(id, Math.max(parts.get(id) || 0, Math.min(1, f)));
  if (id === "files" && f >= 1) startFlight();   // the city's files are in: the network is free for the video
}

// Share done, by time weights; the engine counts as a sixth of the files' step.
function done() {
  let w = 0, d = 0;
  for (const s of STEPS) {
    const f = s.id === "files" ? (parts.get("files") * 5 + parts.get("engine")) / 6 : parts.get(s.id);
    w += s.w; d += s.w * f;
  }
  return w ? d / w : 0;
}

// The whole first load is ready: fill the gauge, then fade into the live view (once a first visitor has answered).
export function finishLoading() {
  if (!active) return;
  for (const k of parts.keys()) parts.set(k, 1);
  active = false; ended = true;
  document.body.classList.remove("loading");
  $("ldStage").setAttribute("aria-busy", "false");
  $("ldStage").classList.add("ready");   // the disc shows a tick, and the story glows if the question is up
  $("ldNext").textContent = "";
  setLevel(1, 0.5);
  draw();
  placeLoader();
}

// Fade out. The flight's first and last seconds hold on the opening view, the view the live map opens on (the
// film-mode films loaderLoop and loaderLoopPortrait, branch claude/film-mode: 26.2 s, held 0–0.8 s and 24.2–26.2 s):
// inside a hold the fade starts at once; up to four seconds before the last one it waits for it; otherwise it fades
// from wherever the flight is. A shared link opens on its own view, so it doesn't wait.
const HOLD = 2, WAIT = 4;   // seconds of the opening view at the flight's end; the longest it waits for them
function leave() {
  if (gone) return;
  const v = $("ldVideo");
  if (v.classList.contains("on") && !v.paused && v.duration) {
    const rest = v.duration - v.currentTime;
    if (rest > HOLD && rest < HOLD + WAIT && !location.hash.includes("view=")) { gone = true; setTimeout(() => { gone = false; fade(); }, (rest - HOLD + 0.15) * 1000); return; }
  }
  fade();
}
function fade() {
  if (gone) return;
  gone = true;
  const st = $("ldStage");
  bootVideoEnd($("ldVideo"));
  st.classList.add("gone");
  setTimeout(() => {
    const v = $("ldVideo");
    v.pause(); v.removeAttribute("src"); v.load();
    if (flightUrl) URL.revokeObjectURL(flightUrl);
    st.remove();
  }, 1500);
}

// The drone flight: fetched whole once the city's files are in, and played from memory (the site's host doesn't
// answer the byte-range requests Safari needs to play a video straight from a URL). Which clip (size, codec, or none)
// is ui/flightpick.js's rule: the window's size in device pixels, the line's speed measured on the city's files, and
// whether the browser decodes AV1 or 1440p smoothly. If the clip won't fetch or play, one more try with a lighter
// one; then the still stays (iPhones in Low Power Mode refuse to play any). ?boot prints the choice and why.
let flightUrl = null, flightAsked = false;
// While the clip is being set up (its file is in, its first frame not yet on screen). Setting a video up takes several
// turns of the page's main thread, and the first load builds the city in long steps with one short turn between them,
// so on a phone each turn waited a whole step: 4.4 s from the file arriving to its first frame with the script slowed
// 4x (19 Dec 2026). panels.js waits on this between building steps (up to 1.5 s), which brings the video in at once.
let starting = null;
export const flightStarting = () => starting;
const xfers = [];   // the city's downloads: url, bytes, and when the body started and ended (ms)
async function startFlight() {
  if (flightAsked || gone) return;
  flightAsked = true;
  const q = new URLSearchParams(location.search), c = navigator.connection;
  const flags = { noVideo: q.has("novideo") || front.chose, reducedMotion: matchMedia("(prefers-reduced-motion: reduce)").matches,
    force: q.get("video") || (q.has("sdvideo") ? "sd" : null) };
  const conn = c ? { saveData: c.saveData, effectiveType: c.effectiveType, downlink: c.downlink } : null;
  let pick = pickFlight({ view: { w: innerWidth, h: innerHeight, dpr: devicePixelRatio || 1 }, conn, flags });
  if (pick.try.length) {
    // Ask about decoding only for the clips it might choose (the first pass assumed H.264 fine and left AV1 out).
    const decode = await decodeChecks(innerHeight > innerWidth * 1.1 ? "tall" : "wide");
    pick = pickFlight({ view: { w: innerWidth, h: innerHeight, dpr: devicePixelRatio || 1 }, mbps: lineRate(), conn, decode, flags });
  }
  if (q.has("boot")) console.info(`Loading flight: ${pick.why.join("; ")}`);
  for (const e of pick.try) {
    if (gone) return;
    try {
      const r = await fetch(e.file, { priority: "low" });
      if (!r.ok || !/video/.test(r.headers.get("content-type") || "")) throw new Error(`${e.file}: ${r.status}`);
      const blob = await r.blob();
      if (gone) return;
      bootFile("flight", blob.size);
      flightUrl = URL.createObjectURL(blob);
      const v = $("ldVideo");
      v.src = flightUrl;
      bootFile("flight: src set", 0);
      starting = new Promise(res => {
        if (v.requestVideoFrameCallback) v.requestVideoFrameCallback(() => { bootFile("flight: first frame", 0); res(); });
        else v.addEventListener("playing", res, { once: true });
        v.addEventListener("error", res, { once: true });
      });
      try { await v.play(); } finally { starting = null; }
      bootVideo(v);
      v.classList.add("on"); $("ldPause").hidden = false;
      return;
    } catch (err) {
      if (flightUrl) { URL.revokeObjectURL(flightUrl); flightUrl = null; }
      if (q.has("boot")) console.info(`Loading flight: ${e.file} failed (${err?.message || err})`);
      if (err?.name === "NotAllowedError") return;   // the browser won't play any (Low Power Mode): not the clip's fault
    }
  }
}
// The browser's answers on decoding each clip of this shape (empty without navigator.mediaCapabilities).
async function decodeChecks(shape) {
  const out = {}, mc = navigator.mediaCapabilities;
  if (!mc?.decodingInfo) return out;
  await Promise.all(FLIGHT.filter(e => e.shape === shape && (e.codec !== H264 || e.tier === "qhd")).map(async e => {
    try { out[e.file] = await mc.decodingInfo(decodeQuery(e)); } catch { /* not asked: as if unknown */ }
  }));
  return out;
}
// Mbit/s over the city's downloads that came over the network, or null (all cached: a return visit). Where the
// browser gives resource timing with transfer sizes, those decide: a body from the cache transfers nothing, and a
// 304 only its headers, so a file counts when at least half its body crossed the line, and the transfer time is
// from its first byte to its last. Elsewhere our own times of reading each body, less those under 50 ms (the JSON
// comes compressed and is counted inflated there, so that reads a little fast).
function lineRate() {
  const list = xfers.map(x => {
    const t = performance.getEntriesByName(x.url, "resource").at(-1);
    if (t && t.transferSize != null && t.encodedBodySize > 0)
      return t.transferSize >= t.encodedBodySize / 2 ? { bytes: t.transferSize, start: t.responseStart, end: t.responseEnd } : null;
    return x;
  }).filter(Boolean);
  return measureRate(list);
}
function togglePause() {
  const v = $("ldVideo"), b = $("ldPause");
  if (v.paused) { v.play().catch(() => {}); b.textContent = "Pause the video"; }
  else { v.pause(); b.textContent = "Play the video"; }
}

// The water level: a CSS transition toward a share done, over secs (the browser plays it even while the page is busy).
// What it shows now is worked out from the same straight line, not read back from the page: asking the browser made it lay
// the whole page out in every frame of the loading (0.15 s in all, four times that on a slow processor).
const level = { from: 0, to: 0, at: 0, secs: 0 };
function setLevel(f, secs) {
  const el = $("loadLevel");
  Object.assign(level, { from: levelNow(), to: f, at: performance.now() / 1000, secs: Math.max(0, secs) });
  el.style.transition = `transform ${level.secs.toFixed(2)}s linear`;
  el.style.transform = `translateY(${((1 - f) * 104).toFixed(2)}%)`;
}
// The level as drawn now, 0–1.
function levelNow() {
  const t = level.secs ? Math.min(1, (performance.now() / 1000 - level.at) / level.secs) : 1;
  return level.from + (level.to - level.from) * t;
}

// The step under way, in words (the card names only that one; the bar and the time left say how far along).
function drawSteps() {
  const now = STEPS.find(s => parts.get(s.id) < 1);
  $("loadT").textContent = now ? now.label : "The city is ready";
}

function draw(t) {
  // The stage is removed 1.5 s into its fade. A frame asked for while the page was hidden only runs once it is shown
  // again, by which time the stage may be gone: then there is nothing left to draw.
  if (!$("ldStage")) return;
  const want = done(), el = (performance.now() - t0) / 1000;
  // The level glides toward the end of the step under way (a hair short of it), over the time that step should
  // still take at the pace so far; set again when the step changes, or every second.
  const ends = []; let acc = 0; const total = STEPS.reduce((a, s) => a + s.w, 0);
  for (const s of STEPS) { acc += s.w; ends.push(acc / total); }
  const k = Math.max(0, ends.findIndex(e => want < e - 1e-6));
  if (active && (k !== glide.k || el - glide.at > 1)) {
    const pace = want > 0.03 && el > 1 ? el / want : 25;               // seconds for the whole load
    const goal = ends[k] - 0.015;
    if (goal > levelNow()) setLevel(goal, Math.max(0.4, (goal - want) * pace * 1.15));
    glide = { k, at: el };
  }
  const drawn = active ? Math.max(shown, Math.min(levelNow(), want + 0.12)) : 1;   // never far ahead of the work
  shown = drawn;
  $("loadPct").textContent = `${Math.round(shown * 100)}%`;
  $("loader").setAttribute("aria-valuenow", String(Math.round(shown * 100)));
  // Steps: redrawn when one changes state.
  const key = STEPS.map(s => (parts.get(s.id) >= 1 ? "1" : "0")).join("");
  if (key !== draw.key) { draw.key = key; drawSteps(); }
  // Time left: the time so far scaled by the share done, once there is something to go on; eased, and counting
  // down by itself between updates, so it reads as a clock rather than a jumpy guess.
  const dt = Math.min(0.1, ((t || 0) - (draw.t || t || 0)) / 1000);
  draw.t = t;
  let left = "";
  if (active && want > 0.05 && el > 2) {
    const est = el / want - el;
    leftShown = leftShown ? Math.max(0, leftShown - dt) + (est - leftShown) * Math.min(1, dt * 0.8) : est;
    const s = leftShown;
    left = s < 2.5 ? "almost ready" : `about ${s < 12 ? Math.round(s) : Math.round(s / 5) * 5} s left`;
  }
  $("loadLeft").textContent = left;
  // The line at the foot changes every seven seconds, fading out and in.
  if (facts.length && (!factAt || (t || 0) - factAt > 7000)) {
    factAt = t || 1;
    const p = $("loadFact");
    const next = () => facts[factI++ % facts.length].replace(/(\d) (m|km|s)\b/g, "$1\u00a0$2");   // a number keeps its unit
    if (!p.textContent) p.textContent = next();
    else { p.classList.add("out"); setTimeout(() => { if (!p.isConnected) return; p.textContent = next(); p.classList.remove("out"); }, 600); }
  }
  if (active || !gone) requestAnimationFrame(draw);
}

// Where street level's shaders compile after the first view (phones; WebGL 2 on demand: world/warmup.js), a small
// card says so while it runs, since the page can pause for a moment on each.
let detailT = 0;
export function showDetail(f) {
  const c = $("detail");
  if (f >= 1) { if (!c.hidden) { c.classList.add("done"); clearTimeout(detailT); detailT = setTimeout(() => { c.hidden = true; c.classList.remove("done"); }, 600); } return; }
  c.hidden = false; c.classList.remove("done");
  // Walking (the split opening adds detail while you walk): top left, just under the depth card.
  const g = document.body.classList.contains("walking") ? $("gauge")?.getBoundingClientRect() : null;
  Object.assign(c.style, g?.height ? { left: g.left + "px", top: g.bottom + 8 + "px", bottom: "auto", transform: "none" } : { left: "", top: "", bottom: "", transform: "" });
  $("detailBar").style.transform = `scaleX(${Math.max(0.02, f).toFixed(3)})`;
  $("detailN").textContent = `${Math.round(f * 100)}%`;
}

// Fetch a file and read it as it streams in, reporting the share received. `part` names it (and picks its expected
// size); the city's files fill the "files" step together, a recording the "flood" step. `onFrac` hears the share.
export async function fetchTracked(url, part, onFrac) {
  const r = await fetch(url), t1 = performance.now();
  if (!r.ok) throw new Error(`${part}: ${r.status}`);
  // A compressed response's length is the compressed size, while the stream yields the bytes after inflating.
  const len = !r.headers.get("content-encoding") && +r.headers.get("content-length");
  const total = len || SIZE[part] || 2e5, isCity = CITY.includes(part), key = part.startsWith("replay") ? "flood" : part;
  const mark = f => {
    if (isCity) { file.set(part, f); let got = 0; for (const n of CITY) got += (file.get(n) || 0) * SIZE[n]; partProgress("files", got / cityBytes); }
    else partProgress(key, f);
  };
  mark(0);
  if (!r.body) { const b = await r.arrayBuffer(); mark(1); onFrac?.(1); return b; }
  const reader = r.body.getReader(), chunks = [];
  let got = 0;
  for (;;) {
    const { done: end, value } = await reader.read();
    if (end) break;
    chunks.push(value); got += value.length;
    const f = Math.min(0.99, got / total);
    mark(f); onFrac?.(f);
  }
  const out = new Uint8Array(got);
  let o = 0;
  for (const c of chunks) { out.set(c, o); o += c.length; }
  mark(1); onFrac?.(1);
  bootFile(part, got);
  if (isCity) xfers.push({ url: new URL(url, location.href).href, bytes: got, start: t1, end: performance.now() });
  return out.buffer;
}
