// Simulation worker: owns the authoritative water state and runs the solver off the main thread.
// Messages are handled in order, so a state change always applies before the next tick; a tick on the GPU
// awaits its read-back, so messages queue behind it.
// With the GPU solver on (the page's ?gpu, gpu.js), ticks run there whenever the scene allows it (no pipes),
// and on the CPU otherwise. S on the CPU is always current between ticks: the GPU's state is read back after
// every batch, and anything that changes S on the CPU (an edit, a reset, a stretch on the CPU) marks the GPU
// copy stale, so the next GPU tick uploads it first.
import { S, advance, resetWater, raiseLevee, clearLevees, cellVelocities, loadState, budget as waterBudget, startBudget } from "./solver.js";
import { createGpuSolver, gpuEligible } from "./gpu.js";
import { loadSample, loadCbd } from "./terrain.js";
import { applyDem } from "./dem-import.js";

// Solver wall time per tick; advance() never cuts a step short within it. The worker doesn't block drawing,
// so big grids (the CBD) take two frames' worth and the water redraws at about 40 Hz instead of 60.
const budget = () => (S.NX * S.NY > 100000 ? 24 : 12);
let epoch = 0;

// The GPU solver, when asked for and available. The most steps a tick may take (`cap`) adapts to the same
// wall-time budget: it grows while a batch's round trip fits and shrinks when it doesn't. (Dividing the round
// trip by the steps would count the read-back's fixed delay as a cost per step, and the batches spiralled down
// to a step or two a tick.)
let gpu = null, stale = true, dtEst = 1, cap = 100;
async function gpuAdvance(want) {
  if (stale) { gpu.upload(); stale = false; }
  S.debt += want;
  if (S.debt <= 0) return 0;
  const t0 = S.time, w0 = performance.now();
  const n = Math.max(1, Math.min(Math.ceil(S.debt / dtEst), Math.floor(cap)));
  gpu.run(n);
  dtEst = await gpu.read();
  const ms = performance.now() - w0;
  if (ms > budget()) cap = Math.max(10, Math.min(cap, n) * 0.8);
  else if (n >= Math.floor(cap)) cap = Math.min(20000, cap * 1.25);
  const done = S.time - t0;
  S.debt -= done;
  if (S.debt > 0) S.debt = 0;                        // the backlog is dropped, as advance() does
  return done;
}

let queue = Promise.resolve();
self.onmessage = ({ data: m }) => { queue = queue.then(() => handle(m), () => handle(m)); };

async function handle(m) {
  if (m.epoch !== undefined) epoch = m.epoch;
  if (m.type !== "tick" && m.type !== "target" && m.type !== "rain" && m.type !== "drains") stale = true;
  switch (m.type) {
    case "gpu":
      if (m.on && !gpu) try { gpu = await createGpuSolver(); } catch (e) { gpu = null; }
      if (!m.on && gpu) { gpu.destroy(); gpu = null; }
      self.postMessage({ type: "gpu", on: !!gpu });
      break;
    case "sample": loadSample(); startBudget(); break;
    case "cbd": loadCbd(m.meta, m.buf, null, m.drains); S.target = m.target; resetWater(); break;
    case "drains": if (S.drains) Object.assign(S.drains, m.v); break;
    case "record": S.record = m.v; S.rise = m.v?.rise || 0; resetWater(); break;
    case "state": S.record = m.record; S.rise = m.record?.rise || 0; loadState(m); break;
    case "dem": applyDem(m.grid); S.target = m.target; resetWater(); break;
    case "target": S.target = m.v; break;
    case "rain": S.rain = m.v; break;
    case "reset": resetWater(); break;
    case "levee": for (const [i, j] of m.cells) raiseLevee(i, j, m.crest); break;
    case "clearLevees": clearLevees(); break;
    case "tick": {
      const onGpu = !!gpu && !gpu.lost && gpuEligible();
      let done = 0;
      if (m.want > 0) {
        if (onGpu) done = await gpuAdvance(m.want);
        else { done = advance(m.want, budget()); stale = true; }
      }
      const h = S.h.slice(), vel = cellVelocities(), D = S.drains;
      // The pipes: each node's water level, and what has crossed the network's boundaries so far.
      const drains = D ? { H: D.H.slice(), toRiver: D.toRiver, toSurface: D.toSurface, fromSurface: D.fromSurface } : null;
      self.postMessage({ type: "frame", epoch, h, vel, drains, water: waterBudget(), solver: onGpu ? "gpu" : "cpu", done, time: S.time, stage: S.stage }, drains ? [h.buffer, vel.buffer, drains.H.buffer] : [h.buffer, vel.buffer]);
      break;
    }
  }
}
