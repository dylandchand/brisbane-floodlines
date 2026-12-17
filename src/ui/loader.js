// The loading card: what the first view waits for, as four named steps that tick off, one bar, roughly how long is
// left, and a line about the flood being loaded. Behind it a still of the opening view (#still) shows at once, and
// fades into the live 3D view when it is ready (ui/arrival.js lands the camera on the same view).
//
// The bar is weighted by time, not bytes: each step counts for about how long it takes (seconds, measured on a
// desktop in Chrome, December 2026), and moves within itself by what it can measure (bytes as they stream in,
// build steps done, shaders compiled). The time left is the time so far scaled by the share done.
// Outside the first load, fetchTracked still reports progress to its caller (a year's recording, say).
import { bootFile } from "../render/boot.js";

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
const parts = new Map();   // part → fraction done
let active = false, shown = 0, t0 = 0, facts = [], factAt = 0, factI = 0, leftShown = 0;
const file = new Map();    // city file → bytes received, and expected

export const loading = () => active;

// The card sits in the welcome card while that is up (a first visit), otherwise on the map.
export function placeLoader() {
  const w = $("welcome");
  (w.hidden ? document.querySelector(".hud") : w.querySelector(".welcome-card")).append($("loader"));
}

// The flood the first view will show, for the last step's name and the line under the bar.
export function loadingFlood(name, year) {
  STEPS[3].label = `Loading the ${name} flood`;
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
  placeLoader();
  document.body.classList.add("loading");   // the panel waits, dimmed, until there is something to show
  for (const s of STEPS) parts.set(s.id, 0);
  parts.set("engine", 0);
  if (!facts.length) facts = FACTS[2022];
  drawSteps();
  $("loader").hidden = false;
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

// The whole first load is ready: fill the bar, fade the card and the still out.
export function finishLoading() {
  if (!active) return;
  for (const k of parts.keys()) parts.set(k, 1);
  active = false;
  document.body.classList.remove("loading");
  draw();
  $("loader").classList.add("done");
  setTimeout(() => { $("loader").hidden = true; }, 600);
  $("still")?.classList.add("gone");
  setTimeout(() => $("still")?.remove(), 1200);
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
  const want = done();
  shown += (want - shown) * 0.2;                       // ease, so parts arriving in bursts still read as motion
  if (!active) shown = 1;
  $("loadBar").style.transform = `scaleX(${shown.toFixed(3)})`;
  $("loader").setAttribute("aria-valuenow", String(Math.round(shown * 100)));
  // Steps: redrawn when one changes state.
  const key = STEPS.map(s => (parts.get(s.id) >= 1 ? "1" : "0")).join("");
  if (key !== draw.key) { draw.key = key; drawSteps(); }
  // Time left: the time so far scaled by the share done, once there is something to go on; eased, and counting
  // down by itself between updates, so it reads as a clock rather than a jumpy guess.
  const el = (performance.now() - t0) / 1000, dt = Math.min(0.1, ((t || 0) - (draw.t || t || 0)) / 1000);
  draw.t = t;
  let left = "";
  if (active && want > 0.05 && el > 2) {
    const est = el / want - el;
    leftShown = leftShown ? Math.max(0, leftShown - dt) + (est - leftShown) * Math.min(1, dt * 0.8) : est;
    const s = leftShown;
    left = s < 2.5 ? "almost ready" : `about ${s < 12 ? Math.round(s) : Math.round(s / 5) * 5} s left`;
  }
  $("loadLeft").textContent = left;
  // The line under the bar changes every seven seconds.
  if (facts.length && (!factAt || (t || 0) - factAt > 7000)) {
    factAt = t || 1;
    $("loadFact").textContent = facts[factI++ % facts.length];
  }
  if (active) requestAnimationFrame(draw);
}

// After the first view, street level's shaders compile (world/warmup.js); a small card says so while it runs,
// since the page can pause for a moment on each.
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
