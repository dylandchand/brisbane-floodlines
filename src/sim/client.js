// Main-thread side of the simulation. The worker holds the authoritative water depths; this thread keeps a
// mirror of the same solver state (terrain, kinds, houses, levees) by running the same deterministic edits,
// and swaps in the worker's depths each frame. View, collision and readouts all read the mirror `S`.
import { S, resetWater, raiseLevee, clearLevees, fillChannels, loadState } from "./solver.js";
import { fillPipes } from "./drains.js";
import { DEPTH, VEL_STEP } from "./replay.js";
import { loadSample, loadCbd } from "./terrain.js";
import { applyDem } from "./dem-import.js";

const worker = new Worker(new URL("./worker.js", import.meta.url), { type: "module" });

let epoch = 0, inFlight = false, owed = 0, frameHandler = () => {};
// A worker that throws, or fails to start, stops the live model; the page is told once (onError) and stops asking
// for ticks until a new scene is loaded. Recordings play on the main thread and carry on.
let failed = false, errorHandler = () => {};
function fail(msg) {
  inFlight = false;
  if (failed) return;
  failed = true;
  errorHandler(msg);
}
const LOADS = new Set(["sample", "cbd", "dem"]);

// Drawing-only fields from the worker (not model state): cell-centred velocity in m/s, interleaved u, v.
export const flow = { vel: new Float32Array(0) };

// Any change that invalidates water already in flight bumps the epoch; stale frames are dropped.
function send(msg, bump = false) {
  if (bump) epoch++;
  if (LOADS.has(msg.type)) failed = false;
  worker.postMessage({ ...msg, epoch });
}

// The GPU solver (gpu.js) runs in the worker wherever WebGPU is there (?cpu keeps the CPU solver); the worker
// falls back to the CPU when the GPU can't be had or is lost. `solver` says which ran the last tick.
let solver = "cpu";
if (!new URLSearchParams(globalThis.location?.search || "").has("cpu")) worker.postMessage({ type: "gpu", on: true });

worker.onmessage = ({ data: m }) => {
  if (m.type === "gpu") { console.info(m.on ? "Flood model: WebGPU compute" : "Flood model: WebGPU compute unavailable, CPU"); return; }
  if (m.type === "error") { if (m.epoch !== epoch) { inFlight = false; tick(0); return; } fail(`the worker failed on "${m.during}": ${m.message}`); return; }
  if (m.type !== "frame") return;
  solver = m.solver;
  inFlight = false;
  if (m.epoch !== epoch) { tick(0); return; }
  S.h = m.h; S.time = m.time; S.stage = m.stage; S.slope = m.slope ?? null; flow.vel = m.vel;
  if (m.drains && S.drains?.nn === m.drains.H.length) Object.assign(S.drains, m.drains);
  S.water = m.water;
  if (dry) keepDry();
  frameHandler(m.done);
};

worker.onerror = e => { e.preventDefault?.(); console.error("Flood model: the worker could not run", e.message); fail(e.message || "the worker could not run"); };
worker.onmessageerror = () => fail("a message from the worker could not be read");

// Ask for `want` simulated seconds. Only one request is in flight; time owed meanwhile is batched.
// While a recording plays, the worker sits idle and the player advances instead.
function tick(want) {
  if (rec) { playTick(want); return; }
  if (failed) return;
  owed += want;
  if (inFlight) return;
  inFlight = true;
  worker.postMessage({ type: "tick", want: owed, epoch });
  owed = 0;
}

// ---------- recorded runs (replay.js) ----------
// The player fills the same mirror fields a worker frame does (S.h, S.time, S.stage, flow.vel, the drain
// levels and totals), interpolating linearly between the two recorded frames around the playback time, and
// holds the river cells from the recorded stage as the model does. Everything that draws or reads the water
// works unchanged.
let rec = null, pt = 0, ph = null, pv = null, peakK = -1, peak = null;
// Part of a recording that can't be decoded stops playback where it is; the page is told once per recording.
const told = new WeakSet();
function recordingFailed(r, e) {
  if (told.has(r)) return;
  told.add(r);
  console.error("Flood recording: a part of it could not be read", e);
  errorHandler(String(e?.message || e), "recording");
}
const lerp = (a, b, f) => a + (b - a) * f;

// Show playback time t if its frames are decoded (returns false, and starts decoding, if not).
function showAt(t) {
  const { step, frames: F, chunk } = rec.header, x = Math.max(0, Math.min(t / step, F - 1));
  const k = Math.floor(x), k2 = Math.min(F - 1, k + 1), f = x - k, a = rec.frame(k), b = rec.frame(k2);
  rec.prefetch(k + chunk);
  if (!a || !b) return false;
  const H = rec.header, cells = rec.cells, N = cells.length;
  S.time = t; S.stage = lerp(H.stage[k], H.stage[k2], f);
  S.slope = H.up ? [lerp(H.up[k], H.up[k2], f), lerp(H.down[k], H.down[k2], f)] : null;   // recordings made since 13 Dec 2026
  S.h = ph;
  fillChannels();                                   // river cells from the stage, along the slope
  for (let i = 0; i < N; i++) {
    const c = cells[i];
    ph[c] = lerp(DEPTH[a.d[i]], DEPTH[b.d[i]], f);
    pv[2 * c] = lerp(a.u[i], b.u[i], f) * VEL_STEP; pv[2 * c + 1] = lerp(a.v[i], b.v[i], f) * VEL_STEP;
  }
  flow.vel = pv;
  const D = S.drains;
  if (D && D.nn === H.nn) {
    for (let n = 0; n < D.nn; n++) D.H[n] = lerp(a.H[n], b.H[n], f) / 100;
    D.toRiver = lerp(H.toRiver[k], H.toRiver[k2], f); D.toSurface = lerp(H.toSurface[k], H.toSurface[k2], f);
    D.fromSurface = lerp(H.fromSurface[k], H.fromSurface[k2], f);
  }
  // The land's water budget since the recording began (solver.js budget()), from the recorder's figures.
  if (H.land) {
    const net = i => H.fromSurface[i] - H.toSurface[i], drains = lerp(net(k), net(k2), f) - net(0);
    S.water = { river: lerp(H.river[k], H.river[k2], f), rain: 0, drains, created: 0,
      stored: lerp(H.land[k], H.land[k2], f) - H.land[0], error: lerp(H.error[k], H.error[k2], f) };
  } else S.water = null;
  if (dry) keepDry();
  return true;
}

// ---------- a normal day ("See it dry", ui/dry.js) ----------
// While on, the mirror shows the city on an ordinary day: the river at a high tide of NORMAL m at the City gauge, held
// along the river's own slope rule (solver.js riverLevel: no slope at that stage, no what-if rise), the land empty,
// nothing moving, the pipes filled from the outlets to the tide (drains.js fillPipes). What the frame really holds is
// kept aside, and anything that writes a frame meanwhile (a worker frame in flight, a seek, a new flood) writes into
// that and the normal day is put back over it, so letting go shows exactly the frame that is current then. Drawing
// only: the worker and the recording never see it, and a hand-over to the live model (goLive) ends it first.
export const NORMAL = 1.0;
let dry = null, dryH = null, dryV = null;
const DRAIN_KEYS = ["toRiver", "toSurface", "fromSurface"];
function keepDry() {
  const D = S.drains;
  if (S.h !== dryH) {                               // a new real frame: keep it aside
    dry = { h: S.h, vel: flow.vel, stage: S.stage, slope: S.slope, rise: S.rise, water: S.water,
      drains: D ? { H: D.H.slice(), V: D.V.slice(), ...Object.fromEntries(DRAIN_KEYS.map(k => [k, D[k]])) } : null };
  }
  const n = S.NX * S.NY;
  if (dryH?.length !== n) { dryH = new Float32Array(n); dryV = new Float32Array(2 * n); }
  dryH.fill(0);
  S.h = dryH; S.stage = NORMAL; S.slope = null; S.rise = 0;
  fillChannels();
  flow.vel = dryV;
  if (D) { D.V.fill(0); for (let i = 0; i < D.nn; i++) D.H[i] = D.floor[i]; fillPipes(D, S); for (const k of DRAIN_KEYS) D[k] = 0; }
}
function letDry(on) {
  if (!on === !dry) return false;
  if (on) { keepDry(); return true; }
  const k = dry; dry = null;
  if (S.h === dryH) {
    S.h = k.h; flow.vel = k.vel; S.stage = k.stage; S.slope = k.slope; S.rise = k.rise; S.water = k.water;
    const D = S.drains;
    if (D && k.drains && D.nn === k.drains.H.length) { D.H.set(k.drains.H); D.V.set(k.drains.V); for (const key of DRAIN_KEYS) D[key] = k.drains[key]; }
  }
  return true;
}
function playTick(want) {
  const t = Math.min(rec.duration, pt + want);
  if (!showAt(t)) {                                 // still decoding: hold the last frame, don't advance
    const k = Math.min(rec.header.frames - 1, Math.floor(t / rec.header.step)), e = rec.failure(k) || rec.failure(k + 1);
    if (e) recordingFailed(rec, e);
    return;
  }
  const done = t - pt; pt = t;
  frameHandler(done);
}

export const sim = {
  // A recording can be showing before the page hands over its handler (the first one is fetched early and may be
  // ready before main.js gets here): give the handler that frame, or a paused first view never reaches it.
  onFrame(fn) { frameHandler = fn; if (rec && ph && S.h === ph) fn(0); },
  onError(fn) { errorHandler = fn; },
  tick,
  loadSample() { loadSample(); send({ type: "sample" }, true); tick(0); },
  loadCbd(meta, buf, buildings, target, drains = null) {
    loadCbd(meta, buf, buildings, drains); S.target = target; resetWater();
    const copy = buf.slice(0);
    epoch++; failed = false;
    worker.postMessage({ type: "cbd", meta, buf: copy, target, drains, epoch }, [copy]);
    tick(0);
  },
  loadDem(grid, target) {
    const copy = { ...grid, z: Float32Array.from(grid.z) };
    applyDem(grid); S.target = target; resetWater();
    send({ type: "dem", grid: copy, target }, true); tick(0);
  },
  setTarget(v) { S.target = v; send({ type: "target", v }); },
  setRain(v) { S.rain = v; send({ type: "rain", v }); },
  // Stormwater network switches: { on, valves } (either may be left out).
  setDrains(v) { if (S.drains) Object.assign(S.drains, v); send({ type: "drains", v }); },
  reset() { resetWater(); send({ type: "reset" }, true); tick(0); },
  // Follow a gauge record ({ levels, step, t0 } from gaugeReplay), or null for the target; resets the water.
  setRecord(r) {
    S.record = r; S.rise = r?.rise || 0; resetWater();
    send({ type: "record", v: r && { levels: Float32Array.from(r.levels), step: r.step, t0: r.t0, rise: r.rise || 0 } }, true); tick(0);
  },
  // Play a recording (openReplay's result) from time t; the worker stops being ticked until stopPlay().
  async play(r, t = 0) {
    rec = r; pt = Math.max(0, Math.min(t, r.duration)); peakK = -1;
    S.rise = r.header.rise || 0;                    // a what-if's river stands higher along its slope
    const n = S.NX * S.NY;
    ph = new Float32Array(n); pv = new Float32Array(2 * n); peak = new Float32Array(n);
    epoch++;                                        // drop any worker frame in flight
    await r.ready(Math.floor(pt / r.header.step));
    await r.ready(Math.min(r.header.frames - 1, Math.floor(pt / r.header.step) + 1));
    if (rec !== r) return;
    if (showAt(pt)) frameHandler(0);
  },
  stopPlay() { rec = null; ph = pv = peak = null; S.rise = 0; },
  // Hand the recording's current moment to the live model, which carries on from there following the gauge
  // record r (gaugeReplay), so an edit (a levee, rain, the drains) takes effect mid-flood.
  goLive(r) {
    if (!rec) return;
    letDry(false);
    const h = S.h.slice(), D = S.drains, time = pt;
    const drains = D ? { H: D.H.slice(), toRiver: D.toRiver, toSurface: D.toSurface, fromSurface: D.fromSurface } : null;
    rec = null; ph = pv = peak = null;
    S.record = r; S.rise = r?.rise || 0; loadState({ h, time, drains });
    send({ type: "state", h: h.slice(), time, drains, record: r && { levels: Float32Array.from(r.levels), step: r.step, t0: r.t0, rise: r.rise || 0 } }, true);
    tick(0);
  },
  get recording() { return rec; },
  // A normal day instead of the flood (see letDry); returns whether it changed. `dry` says whether it shows.
  setDry: letDry,
  get dry() { return !!dry; },
  // Which solver ran the last tick: "gpu", "cpu", or "recording" while one plays.
  get solver() { return rec ? "recording" : solver; },
  get playTime() { return pt; },
  get atEnd() { return !!rec && pt >= rec.duration; },
  // Jump to playback time t (waits for its frames).
  async seek(t) {
    const r = rec; if (!r) return;
    const T = Math.max(0, Math.min(t, r.duration)), k = Math.floor(T / r.header.step);
    pt = T;
    if (!showAt(T)) {
      try { await r.ready(k); await r.ready(Math.min(r.header.frames - 1, k + 1)); }
      catch (e) { if (rec === r) recordingFailed(r, e); return; }
      if (rec !== r || pt !== T || !showAt(T)) return;
    }
    told.delete(r);                                 // it reads again: a later failure is worth saying
    frameHandler(0);
  },
  // Deepest water each cell has seen up to the playback time (m, full grid), from the recorded frames and the
  // water shown now; null when no recording plays or its frames are still decoding.
  recordedPeak() {
    if (!rec) return null;
    const k = Math.min(rec.header.frames - 1, Math.floor(pt / rec.header.step));
    if (k !== peakK) {
      const p = rec.peakTo(k); if (!p) return null;
      peak.fill(0);
      const cells = rec.cells;
      for (let i = 0; i < cells.length; i++) peak[cells[i]] = DEPTH[p[i]];
      peakK = k;
    }
    return peak;
  },
  levee(cells, crest) {
    let changed = false;
    for (const [i, j] of cells) if (raiseLevee(i, j, crest)) changed = true;
    if (changed) send({ type: "levee", cells, crest });
    return changed;
  },
  clearLevees() { const r = clearLevees(); if (r) send({ type: "clearLevees" }); return r; },
};
