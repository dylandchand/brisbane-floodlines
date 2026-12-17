// The loading card: one bar for everything the first view needs, with a plain name for the step it is on.
// Files report their bytes as they arrive (fetchTracked); steps that aren't downloads (starting the 3D view,
// building the city) count as a fixed share. The card leaves once the first flood is ready to play.
// Outside the first load, fetchTracked still reports progress to its caller (a year's recording, say).

const $ = id => document.getElementById(id);

// Roughly what each part costs, in bytes or the time-equivalent, so the bar moves evenly. File sizes are the
// uncompressed sizes in public/data/cbd/ (December 2026); the bar only uses them when a response doesn't say.
const SIZE = {
  "meta.json": 4e3, "grid.bin": 672e3, "buildings.json": 386e3, "features.json": 234e3, "drains.json": 298e3,
  "gauge.json": 20e3, "survey.json": 287e3, "kerbmarks.json": 72e3, "footpath.json": 181e3, "roofshapes.bin": 272e3, "decks.json": 23e3, "roofplant.json": 43e3, "southbank.json": 31e3, "streets.webp": 1.55e6, "places.json": 13e3, "milestones.json": 14e3, "replay-2022.bin": 1.27e6, "replay-2011.bin": 1.79e6, "replay-1974.bin": 3.28e6,
  "replay-2022-sea80.bin": 1.86e6, "replay-2011-sea80.bin": 2.48e6,
};
const CITY = ["meta.json", "grid.bin", "buildings.json", "features.json", "drains.json", "gauge.json", "survey.json", "places.json", "milestones.json", "kerbmarks.json", "footpath.json", "roofshapes.bin", "decks.json", "roofplant.json", "southbank.json", "streets.webp"];
const parts = new Map();   // name → { w: weight, f: fraction done }
let active = false, shown = 0, label = "";

export const loading = () => active;

// The bar sits in the welcome card while that is up (a first visit), otherwise on the map.
export function placeLoader() {
  const w = $("welcome");
  (w.hidden ? document.querySelector(".hud") : w.querySelector(".welcome-card")).append($("loader"));
}

export function startLoading(text) {
  active = true;
  placeLoader();
  document.body.classList.add("loading");   // the panel waits, dimmed, until there is something to show
  // Everything the first view waits for, set out now so the bar never runs backwards as parts start.
  parts.set("engine", { w: 4e5, f: 0 });     // starting WebGPU
  for (const f of CITY) parts.set(f, { w: SIZE[f], f: 0 });
  parts.set("build", { w: 6e5, f: 0 });      // building the city's meshes and compiling its shaders
  parts.set("flood", { w: SIZE["replay-2022.bin"], f: 0 });
  stage(text);
  $("loader").hidden = false;
  requestAnimationFrame(draw);
}

export function stage(text, done) {
  if (!active) return;
  if (done) for (const k of [].concat(done)) mark(k, 1);
  label = text;
}

function mark(name, f, w) {
  if (!active) return;
  const p = parts.get(name) || { w: w || SIZE[name] || 2e5, f: 0 };
  if (w) p.w = w;
  p.f = Math.max(p.f, Math.min(1, f));
  parts.set(name, p);
}

// The whole first load is ready: fill the bar and fade the card out.
export function finishLoading() {
  if (!active) return;
  for (const p of parts.values()) p.f = 1;
  label = "Ready";
  active = false;
  document.body.classList.remove("loading");
  draw();
  $("loader").classList.add("done");
  setTimeout(() => { $("loader").hidden = true; }, 600);
}

function draw() {
  let w = 0, d = 0;
  for (const p of parts.values()) { w += p.w; d += p.w * p.f; }
  const want = w ? d / w : 0;
  shown += (want - shown) * 0.25;                       // ease, so bytes arriving in bursts still read as motion
  if (!active) shown = 1;
  $("loadBar").style.transform = `scaleX(${shown.toFixed(3)})`;
  $("loadT").textContent = label;
  $("loader").setAttribute("aria-valuenow", String(Math.round(shown * 100)));
  if (active) requestAnimationFrame(draw);
}

// Fetch a file and read it as it streams in, reporting the share received. `part` names it in the loading bar
// (and picks its expected size); `onFrac` hears the same share.
export async function fetchTracked(url, part, onFrac) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${part}: ${r.status}`);
  // A compressed response's length is the compressed size, while the stream yields the bytes after inflating.
  const len = !r.headers.get("content-encoding") && +r.headers.get("content-length");
  const total = len || SIZE[part] || 2e5, key = part.startsWith("replay") ? "flood" : part;   // a recording fills the "flood" share
  mark(key, 0, total);
  if (!r.body) { const b = await r.arrayBuffer(); mark(key, 1); onFrac?.(1); return b; }
  const reader = r.body.getReader(), chunks = [];
  let got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value); got += value.length;
    const f = Math.min(0.99, got / total);
    mark(key, f); onFrac?.(f);
  }
  const out = new Uint8Array(got);
  let o = 0;
  for (const c of chunks) { out.set(c, o); o += c.length; }
  mark(key, 1); onFrac?.(1);
  return out.buffer;
}
