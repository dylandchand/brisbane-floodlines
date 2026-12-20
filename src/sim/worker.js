// Simulation worker: owns the authoritative water state and runs the solver off the main thread.
// Messages are handled in order, so a state change always applies before the next tick; a tick on the GPU
// awaits its read-back, so messages queue behind it.
// The GPU solver (gpu.js) is on unless the page has ?cpu or WebGPU can't be had; ticks run there whenever the
// scene allows it, and on the CPU otherwise. S on the CPU is always current between ticks: the GPU's state is
// read back after every batch, and anything that changes S on the CPU (an edit, a reset, a stretch on the CPU)
// marks the GPU copy stale, so the next GPU tick uploads it first. A GPU that fails or is lost hands over to
// the CPU for good.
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

// A message that throws is reported to the page rather than dropped: a tick that posts no frame would leave the
// page waiting for it for good (client.js inFlight), with the model stopped and nothing said.
let queue = Promise.resolve();
self.onmessage = ({ data: m }) => {
  queue = queue.then(() => handle(m)).catch(e => {
    console.error(`Flood model: the worker failed on "${m.type}"`, e);
    self.postMessage({ type: "error", during: m.type, epoch: m.epoch ?? epoch, message: String(e?.message || e) });
  });
};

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
      if (gpu?.lost) { gpu = null; stale = true; }
      const onGpu = !!gpu && gpuEligible();
      let done = 0;
      let ran = onGpu;
      if (m.want > 0 && onGpu) {
        // A GPU that fails or is lost mid-run (a driver reset, a phone reclaiming memory) leaves S as the last
        // batch read it back: the CPU carries on from there, and the GPU isn't tried again.
        try { done = await gpuAdvance(m.want); }
        catch (e) {
          console.warn("Flood model: the GPU failed, carrying on on the CPU", e);
          try { gpu.destroy(); } catch {}
          gpu = null; stale = true; ran = false; S.debt = 0;           // gpuAdvance had already taken this tick's time on
        }
      }
      if (m.want > 0 && !ran) { done = advance(m.want, budget()); stale = true; }
      const h = S.h.slice(), vel = cellVelocities(), D = S.drains;
      // The pipes: each node's water level, and what has crossed the network's boundaries so far.
      const drains = D ? { H: D.H.slice(), toRiver: D.toRiver, toSurface: D.toSurface, fromSurface: D.fromSurface } : null;
      self.postMessage({ type: "frame", epoch, h, vel, drains, water: waterBudget(), solver: ran ? "gpu" : "cpu", done, time: S.time, stage: S.stage, slope: S.slope }, drains ? [h.buffer, vel.buffer, drains.H.buffer] : [h.buffer, vel.buffer]);
      break;
    }
  }
}
