// The worker for a "Try it" run: one whole flood with one thing changed (wholeflood.js), on the graphics card where
// WebGPU is there, else on the CPU. It has its own copy of the model, so the page's live model (worker.js) and the
// water on screen are untouched, and the page ends a run by ending the worker (tryrun.js).
// In:  { files: { meta, grid, drains, event, valves }, change, cpu }.
// Out: { type: "start", solver, frames }, then a "frame" per 10 minutes of flood, coded as the recordings are
//      (replay.js): the cells wet for the first time, then depth and velocity codes over every cell so far; then "done".
import { S, cellVelocities, budget } from "./solver.js";
import { depthCode, velCode, WET_MIN } from "./replay.js";
import { setupFlood, runFlood, EVERY } from "./wholeflood.js";
import { createGpuSolver } from "./gpu.js";

self.onmessage = async ({ data: { files, change, cpu } }) => {
  let gpu = null;
  if (!cpu) try { gpu = await createGpuSolver(); } catch { /* no WebGPU here */ }
  try { await run(files, change, gpu); }
  catch (e) {
    if (!gpu) { self.postMessage({ type: "error", message: String(e?.message || e) }); return; }
    // The card failed part of the way (a driver reset, a phone reclaiming memory): start over without it.
    console.warn("Try it: the graphics card failed, starting again on the CPU", e);
    try { gpu.destroy(); } catch { /* already gone */ }
    try { await run(files, change, null); } catch (e2) { self.postMessage({ type: "error", message: String(e2?.message || e2) }); }
  }
};

async function run(files, change, gpu) {
  const r = setupFlood(files, change), N = S.NX * S.NY, D = S.drains;
  const held = new Uint8Array(N); for (const c of S.held) held[c] = 1;
  const seen = new Uint8Array(N); let cells = new Uint32Array(4096), n = 0;
  self.postMessage({ type: "start", solver: gpu ? "gpu" : "cpu", frames: Math.ceil(r.end / EVERY) + 1 });
  const res = await runFlood({ end: r.end, gpu, onFrame() {
    const h = S.h, from = n;
    for (let c = 0; c < N; c++) if (h[c] > WET_MIN && !seen[c] && !held[c]) {
      seen[c] = 1;
      if (n === cells.length) { const more = new Uint32Array(2 * n); more.set(cells); cells = more; }
      cells[n++] = c;
    }
    const vel = cellVelocities(), d = new Uint8Array(n), u = new Int8Array(n), v = new Int8Array(n), H = new Int16Array(D.nn);
    for (let i = 0; i < n; i++) { const c = cells[i]; if ((d[i] = depthCode(h[c]))) { u[i] = velCode(vel[2 * c]); v[i] = velCode(vel[2 * c + 1]); } }
    for (let k = 0; k < D.nn; k++) H[k] = Math.max(-32768, Math.min(32767, Math.round(D.H[k] * 100)));
    const fresh = cells.slice(from, n), b = gpu ? budget() : null;   // the CPU's quick step keeps no water budget
    self.postMessage({ type: "frame", time: S.time, stage: S.stage, fresh, d, u, v, H, toRiver: D.toRiver, toSurface: D.toSurface, fromSurface: D.fromSurface,
      made: b ? b.created : 0, error: b ? b.error : 0 }, [fresh.buffer, d.buffer, u.buffer, v.buffer, H.buffer]);
  } });
  self.postMessage({ type: "done", steps: res.steps, ms: res.ms, solver: res.solver });
}
