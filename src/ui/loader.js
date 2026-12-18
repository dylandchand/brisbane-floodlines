// The first load (#ldStage, index.html): the whole window while the city gets ready. A still of the opening view
// shows from the first paint; once the city's files are in, a drone flight over the city fades in over it (the
// network is idle by then: the rest of the wait is the graphics card compiling shaders). In the middle the title,
// a gauge that fills with water, the step under way and roughly how long is left, the four steps, and a line about
// the flood that changes every seven seconds. When the city is ready (and a first visitor has said how to look) it
// fades into the live view, which ui/arrival.js has on the same opening view.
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
import { bootFile } from "../render/boot.js";
import { pickQuality } from "../render/engine.js";

const $ = id => document.getElementById(id);

// Uncompressed sizes in public/data/cbd/ (December 2026), used when a response doesn't give its own length.
const SIZE = {
  "meta.json": 4e3, "grid.bin": 672e3, "buildings.json": 407e3, "features.json": 241e3, "drains.json": 298e3,
  "gauge.json": 20e3, "survey.json": 325e3, "kerbmarks.json": 73e3, "footpath.json": 272e3, "roofshapes.bin": 271e3, "decks.json": 23e3, "roofplant.json": 43e3, "southbank.json": 33e3, "weather.json": 16e3, "streets.webp": 1.55e6, "places.json": 13e3, "milestones.json": 14e3, "replay-2022.bin": 1.27e6, "replay-2011.bin": 1.79e6, "replay-1974.bin": 3.28e6,
  "replay-2022-sea80.bin": 1.86e6, "replay-2011-sea80.bin": 2.48e6,
};
const CITY = ["meta.json", "grid.bin", "buildings.json", "features.json", "drains.json", "gauge.json", "survey.json", "places.json", "milestones.json", "kerbmarks.json", "footpath.json", "roofshapes.bin", "decks.json", "roofplant.json", "weather.json", "southbank.json", "streets.webp"];
const cityBytes = CITY.reduce((s, f) => s + SIZE[f], 0);

// The steps, in order, with the seconds each took (WebGPU, desktop; on a phone or a slow line all of it is slower,
// but in about these shares). "engine" (starting WebGPU) runs beside the files and counts with them.
const STEPS = [
  { id: "files", label: "Fetching the city", w: 1 },
  { id: "build", label: "Building the streets", w: 3.5 },
  { id: "shaders", label: "Preparing the 3D view", w: 14, note: "slower on a first visit" },
  { id: "flood", label: "Loading the flood", w: 1 },
];
// On a desktop with WebGPU, street level's shaders (world/warmup.js warmStreet: the near things, then the full facade
// and the walk water) are compiled under the stage too, so the live view is smooth from the start and walking in
// doesn't wait. About 34 s on a first visit (Chrome, desktop, 18 Dec 2026), a few on a return (shaders are cached).
// Phones and WebGL 2 still do it after the first view or on demand (ui/panels.js); if WebGPU turns out not to start,
// panels.js marks the step done.
const STREET = { id: "street", label: "Preparing street level", w: 30, note: "for walking and close-up views" };
export const streetInLoad = () => STEPS.includes(STREET);
const wantStreet = () => "gpu" in navigator && pickQuality() !== "low" && !/[?&](webgl|nowarm)(&|=|$)/.test(location.search);
const parts = new Map();   // part → fraction done
let active = false, shown = 0, t0 = 0, facts = [], factAt = 0, factI = 0, leftShown = 0, ended = false, gone = false;
let glide = { k: -1, at: 0 };   // the level's current transition: the step it heads for, and when it was set
const file = new Map();    // city file → bytes received, and expected

export const loading = () => active;
// The stage is still over the map (fading counts): the weather of the day waits for it to go (main.js), since the
// flight and the opening view behind it are clear skies, and rolls in over the live map after.
export const stageShowing = () => !!$("ldStage");

// A first visit asks how to look while the city loads: the question sits under the gauge. Called again when it is
// answered (ui/mode.js), which lets a finished load fade in.
export function placeLoader() {
  const w = $("welcome"), st = $("ldStage");
  if (!st) return;
  if (!w.hidden && w.parentElement !== $("ldSlot")) { $("ldSlot").append(w); w.querySelector(".choice.main")?.focus({ preventScroll: true }); }
  st.classList.toggle("asking", !w.hidden);
  if (ended && w.hidden) leave();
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
  if (wantStreet() && !STEPS.includes(STREET)) STEPS.push(STREET);
  placeLoader();
  document.body.classList.add("loading");   // the panel waits under the stage until there is something to show
  for (const s of STEPS) parts.set(s.id, 0);
  parts.set("engine", 0);
  if (!facts.length) facts = FACTS[2022];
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
  setLevel(1, 0.5);
  draw();
  placeLoader();
}

// Fade out. The flight's first and last seconds hold on the opening view, the view the live map opens on (the
// film-mode films loaderLoop and loaderLoopPortrait, branch claude/film-mode: 18.2 s, held 0–0.8 s and 16.2–18.2 s):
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
  st.classList.add("gone");
  setTimeout(() => {
    const v = $("ldVideo");
    v.pause(); v.removeAttribute("src"); v.load();
    if (flightUrl) URL.revokeObjectURL(flightUrl);
    st.remove();
  }, 1500);
}

// The drone flight: fetched whole once the city's files are in, and played from memory (the site's host doesn't
// answer the byte-range requests Safari needs to play a video straight from a URL). Not with reduced motion, a data
// saver or a slow line, nor with ?novideo; if the browser won't play it (iPhones in Low Power Mode), the still stays.
// Two sizes: full HD (1920 × 1080, 1080 × 1920; about 1.8× the bytes) where the small one would be stretched over the
// window and the line is fast (or the browser doesn't say: Safari and Firefox have no navigator.connection), else
// 1280 × 720 and 720 × 1280.
let flightUrl = null, flightAsked = false;
const FLIGHT = { wide: "loader/flight-wide.mp4", tall: "loader/flight-tall.mp4", wideHD: "loader/flight-wide-hd.mp4", tallHD: "loader/flight-tall-hd.mp4" };
async function startFlight() {
  if (flightAsked || gone) return;
  flightAsked = true;
  const c = navigator.connection;
  if (matchMedia("(prefers-reduced-motion: reduce)").matches || c?.saveData || /2g/.test(c?.effectiveType || "")
    || new URLSearchParams(location.search).has("novideo")) return;
  try {
    const tall = innerHeight > innerWidth * 1.1, dpr = devicePixelRatio || 1;
    // How much the small clip would be stretched to cover the window (it is drawn with object-fit: cover).
    const stretch = Math.max(innerWidth * dpr / (tall ? 720 : 1280), innerHeight * dpr / (tall ? 1280 : 720));
    const big = stretch > 1.1, fast = !c || (c.effectiveType === "4g" && (c.downlink ?? 10) >= 5);
    const hd = big && fast && !new URLSearchParams(location.search).has("sdvideo");
    const r = await fetch(tall ? (hd ? FLIGHT.tallHD : FLIGHT.tall) : (hd ? FLIGHT.wideHD : FLIGHT.wide), { priority: "low" });
    if (!r.ok || !/video/.test(r.headers.get("content-type") || "")) return;
    const blob = await r.blob();
    if (gone) return;
    bootFile("flight", blob.size);
    flightUrl = URL.createObjectURL(blob);
    const v = $("ldVideo");
    v.addEventListener("playing", () => { v.classList.add("on"); $("ldPause").hidden = false; }, { once: true });
    v.src = flightUrl;
    await v.play();
  } catch { /* no video: the still stays */ }
}
function togglePause() {
  const v = $("ldVideo"), b = $("ldPause");
  if (v.paused) { v.play().catch(() => {}); b.textContent = "Pause the video"; }
  else { v.pause(); b.textContent = "Play the video"; }
}

// The water level: a CSS transition toward a share done, over secs (the browser plays it even while the page is busy).
function setLevel(f, secs) {
  const el = $("loadLevel");
  el.style.transition = `transform ${Math.max(0, secs).toFixed(2)}s linear`;
  el.style.transform = `translateY(${((1 - f) * 104).toFixed(2)}%)`;
}
// The level as drawn now, 0–1.
function levelNow() {
  const el = $("loadLevel"), m = getComputedStyle(el).transform, h = el.offsetHeight || 1;
  const ty = m && m !== "none" ? parseFloat(m.split(",")[5]) : h * 1.04;
  return Math.min(1, Math.max(0, 1 - ty / h / 1.04));
}

function drawSteps() {
  const ol = $("loadSteps"), now = STEPS.find(s => parts.get(s.id) < 1);
  ol.replaceChildren(...STEPS.map(s => {
    const li = document.createElement("li"), f = parts.get(s.id) || 0;
    li.className = f >= 1 ? "ok" : s === now ? "now" : "";
    li.textContent = s.label;
    if (s === now && s.note) { const n = document.createElement("small"); n.textContent = s.note; li.append(n); }
    return li;
  }));
  $("loadT").textContent = now ? now.label : "Ready";
}

function draw(t) {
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
  } else if (!active) left = $("welcome").hidden ? "" : "The city is ready: pick how to look";
  $("loadLeft").textContent = left;
  // The line at the foot changes every seven seconds, fading out and in.
  if (facts.length && (!factAt || (t || 0) - factAt > 7000)) {
    factAt = t || 1;
    const p = $("loadFact");
    if (!p.textContent) p.textContent = facts[factI++ % facts.length];
    else { p.classList.add("out"); setTimeout(() => { p.textContent = facts[factI++ % facts.length]; p.classList.remove("out"); }, 600); }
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
  $("detailBar").style.transform = `scaleX(${Math.max(0.02, f).toFixed(3)})`;
  $("detailN").textContent = `${Math.round(f * 100)}%`;
}

// Fetch a file and read it as it streams in, reporting the share received. `part` names it (and picks its expected
// size); the city's files fill the "files" step together, a recording the "flood" step. `onFrac` hears the share.
export async function fetchTracked(url, part, onFrac) {
  const r = await fetch(url);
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
  return out.buffer;
}
