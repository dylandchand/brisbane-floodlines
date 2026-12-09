// Main-thread side of the simulation. The worker holds the authoritative water depths; this thread keeps a
// mirror of the same solver state (terrain, kinds, houses, levees) by running the same deterministic edits,
// and swaps in the worker's depths each frame. View, collision and readouts all read the mirror `S`.
import { S, resetWater, raiseLevee, clearLevees } from "./solver.js";
import { loadSample, loadCbd } from "./terrain.js";
import { applyDem } from "./dem-import.js";

const worker = new Worker(new URL("./worker.js", import.meta.url), { type: "module" });

let epoch = 0, inFlight = false, owed = 0, frameHandler = () => {};

// Drawing-only fields from the worker (not model state): cell-centred velocity in m/s, interleaved u, v.
export const flow = { vel: new Float32Array(0) };

// Any change that invalidates water already in flight bumps the epoch; stale frames are dropped.
function send(msg, bump = false) {
  if (bump) epoch++;
  worker.postMessage({ ...msg, epoch });
}

worker.onmessage = ({ data: m }) => {
  if (m.type !== "frame") return;
  inFlight = false;
  if (m.epoch !== epoch) { tick(0); return; }
  S.h = m.h; S.time = m.time; S.stage = m.stage; flow.vel = m.vel;
  if (m.drains && S.drains?.nn === m.drains.H.length) Object.assign(S.drains, m.drains);
  frameHandler(m.done);
};

// Ask for `want` simulated seconds. Only one request is in flight; time owed meanwhile is batched.
function tick(want) {
  owed += want;
  if (inFlight) return;
  inFlight = true;
  worker.postMessage({ type: "tick", want: owed, epoch });
  owed = 0;
}

export const sim = {
  onFrame(fn) { frameHandler = fn; },
  tick,
  loadSample() { loadSample(); send({ type: "sample" }, true); tick(0); },
  loadCbd(meta, buf, buildings, target, drains = null) {
    loadCbd(meta, buf, buildings, drains); S.target = target; resetWater();
    const copy = buf.slice(0);
    epoch++;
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
    S.record = r; resetWater();
    send({ type: "record", v: r && { levels: Float32Array.from(r.levels), step: r.step, t0: r.t0 } }, true); tick(0);
  },
  levee(cells, crest) {
    let changed = false;
    for (const [i, j] of cells) if (raiseLevee(i, j, crest)) changed = true;
    if (changed) send({ type: "levee", cells, crest });
    return changed;
  },
  clearLevees() { const r = clearLevees(); if (r) send({ type: "clearLevees" }); return r; },
};
