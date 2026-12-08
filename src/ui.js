// Page controls and readouts: presets, sliders, playback, tools, probe and sparkline, DEM drop zone.
import { S, resetWater, raiseLevee, clearLevees, summary } from "./solver.js";
import { loadSample, PRESETS, SAMPLE_NOTE } from "./terrain.js";
import { readDem, resample, applyDem } from "./dem-import.js";
import * as view from "./view.js";

const $ = id => document.getElementById(id);

// Page state that is not model state.
export const app = {
  playing: true, speed: 300, rate: 0,
  probe: { i: 110, j: 116 }, samples: [], lastSample: 0,
  tool: "look", preset: 1, paintQueue: null, lastPaint: null,
};

const SAMPLE_EVERY = 60, SAMPLE_COUNT = 180;   // sparkline: one sample a simulated minute, three hours wide
const probeDepth = () => S.h[app.probe.j * S.NX + app.probe.i];

// ---------- probe ----------
function resetSamples() { app.samples = []; app.lastSample = S.time; }

export function sampleProbe() {
  if (S.time - app.lastSample > SAMPLE_EVERY * SAMPLE_COUNT) app.lastSample = S.time - SAMPLE_EVERY;
  while (S.time - app.lastSample >= SAMPLE_EVERY) {
    app.samples.push(probeDepth());
    if (app.samples.length > SAMPLE_COUNT) app.samples.shift();
    app.lastSample += SAMPLE_EVERY;
  }
}

// Sample: start at the house whose door sits lowest. DEM: start at the centre.
function findProbe() {
  if (!S.proc) { app.probe = { i: S.NX >> 1, j: S.NY >> 1 }; return; }
  let best = null;
  for (const hs of S.houses) if (!best || S.z[hs.ring[0]] < S.z[best.ring[0]]) best = hs;
  if (best) { const c = best.ring[0]; app.probe = { i: c % S.NX, j: (c / S.NX) | 0 }; }
}

const spark = $("spark");
function drawSpark() {
  const w = spark.clientWidth, h = spark.clientHeight;
  if (!w) return;
  const r = devicePixelRatio || 1;
  spark.width = w * r; spark.height = h * r;
  const x = spark.getContext("2d");
  x.scale(r, r);
  const ink = getComputedStyle(document.body).color;
  x.strokeStyle = ink; x.globalAlpha = 0.25;
  x.beginPath(); x.moveTo(0, h - 1); x.lineTo(w, h - 1); x.stroke();
  x.globalAlpha = 1;
  if (app.samples.length < 2) return;
  const mx = Math.max(0.5, ...app.samples);
  x.strokeStyle = "#d6127e"; x.lineWidth = 2;
  x.beginPath();
  app.samples.forEach((s, k) => { const px = k / (SAMPLE_COUNT - 1) * w, py = h - 2 - (s / mx) * (h - 6); k ? x.lineTo(px, py) : x.moveTo(px, py); });
  x.stroke();
  x.fillStyle = ink; x.font = "12px Overpass,sans-serif"; x.textAlign = "right";
  x.fillText(mx.toFixed(1) + " m", w, 11);
}

// ---------- readouts ----------
const fmtT = t => { const m = Math.floor(t / 60); return Math.floor(m / 60) + ":" + String(m % 60).padStart(2, "0"); };

export function readouts() {
  const r = summary();
  $("fArea").textContent = r.wetHa.toFixed(1) + " ha";
  $("fDeep").textContent = r.deepest.toFixed(2) + " m";
  if (r.housesTotal) { $("fHouse").textContent = r.housesWet + " of " + r.housesTotal; $("fHouseL").textContent = "houses with water at the door"; }
  else { $("fHouse").textContent = "–"; $("fHouseL").textContent = "no houses in a bare-earth DEM"; }
  $("clk").textContent = fmtT(S.time);
  $("rate").textContent = app.playing ? (app.rate > 0 ? Math.round(app.rate) + "× real time" : "starting") : "paused";
  $("lvlO").textContent = S.target.toFixed(1) + " m AHD";
  $("stageO").textContent = S.stage.toFixed(2) + " m AHD";
  $("pDepth").textContent = probeDepth().toFixed(2) + " m";
  view.updateHouses();
  drawSpark();
}

// ---------- controls ----------
function drawPresets() {
  $("presets").innerHTML = PRESETS.map((p, k) => `<button class="chip" data-k="${k}" aria-pressed="${k === app.preset}">${p.n}</button>`).join("");
  $("presetNote").textContent = app.preset >= 0 ? PRESETS[app.preset].note : "Custom levels.";
}
function setLvl(v) { const lv = $("lvl"); lv.value = v; S.target = +lv.value; }   // the slider clamps to its range
function setRain(v) { S.rain = v / 3.6e6; $("rain").value = v; $("rainO").textContent = v + " mm/h"; }

function reset() {
  resetWater();
  resetSamples();
  view.updateWater();
  view.placePin(app.probe);
  readouts();
}

const HINT = { look: "Drag to orbit, scroll or pinch to zoom", levee: "Drag across the ground to build a levee", probe: "Tap anywhere to move the depth probe" };

function pressOnly(group, btn) { for (const x of group.children) x.setAttribute("aria-pressed", x === btn); }

function wireControls() {
  $("presets").addEventListener("click", e => {
    const b = e.target.closest(".chip"); if (!b) return;
    app.preset = +b.dataset.k;
    const p = PRESETS[app.preset];
    if (S.proc) setLvl(p.lvl);
    setRain(p.rain); drawPresets(); readouts();
  });
  $("lvl").addEventListener("input", e => { S.target = +e.target.value; app.preset = -1; drawPresets(); readouts(); });
  $("rain").addEventListener("input", e => { setRain(+e.target.value); app.preset = -1; drawPresets(); });
  $("play").addEventListener("click", () => { app.playing = !app.playing; $("play").textContent = app.playing ? "Pause" : "Play"; readouts(); });
  $("speed").addEventListener("click", e => { const b = e.target.closest("button"); if (!b) return; app.speed = +b.dataset.s; pressOnly($("speed"), b); });
  $("reset").addEventListener("click", reset);
  $("clrLev").addEventListener("click", () => { if (clearLevees()) { view.paintTerrain(); view.updateWater(); } });
  $("crest").addEventListener("input", e => { $("crestO").textContent = (+e.target.value).toFixed(1) + " m AHD"; });
  $("vex").addEventListener("input", e => { const v = +e.target.value; $("vexO").textContent = v + "×"; view.setVex(v, app.probe); });
  $("tools").addEventListener("click", e => {
    const b = e.target.closest("button"); if (!b) return;
    app.tool = b.dataset.t; pressOnly($("tools"), b);
    view.setOrbit(app.tool !== "levee");
    $("hint").textContent = HINT[app.tool];
  });

  // Levee painting and probe placement on the 3D view.
  const cv = view.canvas();
  let down = null, painting = false;
  cv.addEventListener("pointerdown", e => {
    down = { x: e.clientX, y: e.clientY };
    if (app.tool === "levee") { painting = true; app.lastPaint = null; cv.setPointerCapture(e.pointerId); app.paintQueue = e; }
  });
  cv.addEventListener("pointermove", e => { if (painting) app.paintQueue = e; });
  cv.addEventListener("pointerup", e => {
    painting = false;
    if (app.tool === "probe" && down && Math.hypot(e.clientX - down.x, e.clientY - down.y) < 6) {
      const at = view.cellAt(e);
      if (at) { app.probe = at; resetSamples(); view.placePin(at); readouts(); }
    }
    down = null;
  });
}

// Called once per frame: extend the levee stroke to the latest pointer position. Cells between this
// frame's point and the last one are filled in, so a fast drag still leaves an unbroken wall.
export function applyPaint() {
  if (!app.paintQueue) return;
  const at = view.cellAt(app.paintQueue);
  app.paintQueue = null;
  if (!at) return;
  const from = app.lastPaint || at, crest = +$("crest").value;
  const n = Math.max(Math.abs(at.i - from.i), Math.abs(at.j - from.j), 1);
  let changed = false;
  for (let k = 0; k <= n; k++) {
    const i = Math.round(from.i + (at.i - from.i) * k / n), j = Math.round(from.j + (at.j - from.j) * k / n);
    if (raiseLevee(i, j, crest)) changed = true;
  }
  app.lastPaint = at;
  if (changed) view.paintTerrain();
}

// ---------- DEM import ----------
const status = t => { $("status").textContent = t; };

async function loadFile(f) {
  try {
    status("Reading " + f.name + "…");
    const g = resample(await readDem(f, status));
    const edgeMin = applyDem(g);
    const lv = $("lvl");
    lv.min = Math.floor(g.min); lv.max = Math.ceil(g.min + (g.max - g.min) * 0.7); lv.step = 0.1;
    setLvl(Math.round((edgeMin + 0.5) * 10) / 10); setRain(0);
    app.preset = -1; drawPresets();
    resetWater(); findProbe(); resetSamples(); view.build(app.probe); readouts();
    $("terrainNote").textContent = `Your terrain: ${f.name}, ${(g.NX * g.DX / 1000).toFixed(2)} × ${(g.NY * g.DX / 1000).toFixed(2)} km at ${g.DX.toFixed(1)} m cells, ${g.min.toFixed(1)}–${g.max.toFixed(1)} m.`;
    status("Loaded. Raise the water level or add rain.");
    setTimeout(() => status(""), 5000);
    $("view").scrollIntoView({ behavior: "smooth", block: "center" });
  } catch (err) {
    status("Couldn't load that file: " + err.message + ".");
  }
}

function showSample() {
  loadSample();
  const lv = $("lvl"); lv.min = 0; lv.max = 7;
  app.preset = 1; setLvl(3.9); setRain(30); drawPresets();
  findProbe(); resetSamples(); view.build(app.probe); readouts();
  $("terrainNote").textContent = SAMPLE_NOTE;
}

function wireDrop() {
  $("file").addEventListener("change", e => { const f = e.target.files[0]; if (f) loadFile(f); });
  const drop = $("drop");
  drop.addEventListener("dragover", e => { e.preventDefault(); drop.classList.add("over"); });
  drop.addEventListener("dragleave", () => drop.classList.remove("over"));
  drop.addEventListener("drop", e => { e.preventDefault(); drop.classList.remove("over"); const f = e.dataTransfer.files[0]; if (f) loadFile(f); });
  $("backSample").addEventListener("click", () => { showSample(); $("view").scrollIntoView({ behavior: "smooth", block: "center" }); });
}

export function initUI() {
  $("crestO").textContent = "6.0 m AHD";
  $("vexO").textContent = "3×";
  $("terrainNote").textContent = SAMPLE_NOTE;
  wireControls();
  wireDrop();
  showSample();
}
