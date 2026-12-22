// A whole flood run as fast as the machine can, with one thing changed ("Try it", ui/tryit.js): the same scene, river
// record, start and frame times as the recordings (tools/cbd/run-record.mjs), so its answer can be set beside theirs.
// Pure: no DOM, no fetching. It runs in a worker of its own (flood-worker.js) with its own S, so the page's live
// model never sees it; tests/gpu/tryit.html runs it in a page.
import { S, stepDt, resetWater, KIND } from "./solver.js";
import { wetStepper } from "./wetstep.js";
import { loadCbd, gaugeReplay } from "./terrain.js";

export const EVERY = 600;                    // s of flood between frames, as the recordings

// The gauge record with the flood's peak `by` metres higher or lower: every reading above the level the run starts at
// is stretched (or squeezed) away from it, so the flood starts from the same river, rises over the same hours and
// peaks at the same moment. The river's slope follows the new level (S.profile), as a bigger or smaller flood's would.
export function reshapePeak(r, by) {
  if (!by) return r;
  const base = r.levels[Math.round(r.t0 / r.step)], k = (r.peakLevel + by - base) / (r.peakLevel - base);
  return { ...r, levels: Float32Array.from(r.levels, v => (v > base ? base + (v - base) * k : v)), peakLevel: r.peakLevel + by };
}

// change: { wall: { cells: [cell…], height } or null (metres above the ground each stands on), valves: true (shut),
// false (open) or null (as the flood had them), peak: metres on the river's peak }
// Loads the scene into S, ready to step. event: the flood from gauge.json; valves: the preset's.
export function setupFlood({ meta, grid, drains, event, valves }, change = {}) {
  loadCbd(meta, grid.slice(0), null, drains);
  const r = reshapePeak(gaugeReplay(event), change.peak || 0);
  S.drains.valves = change.valves ?? valves;
  S.target = r.peakLevel; S.rain = 0; S.record = r; S.rise = 0;
  if (change.wall) buildWall(change.wall);
  resetWater(); S.hmax = 1;
  return r;
}

// The wall on the grid: each cell of its line raised `height` above its own ground. The line is made edge-connected
// (wallLine), so water can't slip between two cells that touch only at a corner.
export function buildWall({ cells, height }) {
  const { z, z0, kind, NX, NY } = S;
  S.levKind ||= new Uint8Array(NX * NY);
  for (const c of cells) {
    if (kind[c] === KIND.CHANNEL || kind[c] === KIND.BUILDING || kind[c] === KIND.LEVEE) continue;
    S.levKind[c] = kind[c]; z[c] = z0[c] + height; kind[c] = KIND.LEVEE;
  }
}

// Runs the scene in S to `end` (s), calling onFrame() with S at each frame time. gpu: createGpuSolver()'s, or null for
// the CPU. `slice`: how long one batch may take (ms), so the page's own drawing gets its turn on the same card.
// stop(): true to give up. Returns { steps, ms, solver }.
export async function runFlood({ end, onFrame, gpu = null, slice = 14, stop = () => false, breathe = null }) {
  const t0 = performance.now();
  let steps = 0, at = 0;
  const cpu = gpu ? null : wetStepper();         // the CPU solver, worked only where there is water
  const frame = () => { if (S.time >= at) { cpu?.settle(); onFrame(); at += EVERY; } };
  frame();
  if (gpu) {
    gpu.upload();
    // Batches of `cap` steps, two on the card at a time so it never waits for the script, sized so each takes about
    // `slice` ms. The water is read back only at the frame times.
    let dt = stepDt(), cap = 40, last = 0;
    const busy = [];
    const landed = async () => {
      const { n, at } = busy.shift(); await n.done;
      const now = performance.now(), ms = now - Math.max(at, last); last = now;
      if (gpu.lost) throw new Error("the graphics card stopped");
      if (ms > slice) cap = Math.max(4, Math.min(cap, n.steps) * 0.85); else if (n.steps >= Math.floor(cap)) cap = Math.min(4000, cap * 1.15);
    };
    while (S.time < end && !stop()) {
      let left = Math.max(1, Math.ceil((Math.min(at, end) - S.time) / dt));
      while (left > 0 && !stop()) {
        const n = Math.min(left, Math.floor(cap));
        gpu.run(n); left -= n; steps += n;
        busy.push({ n: { steps: n, done: gpu.device.queue.onSubmittedWorkDone() }, at: performance.now() });
        if (busy.length > 1) await landed();
      }
      while (busy.length) await landed();
      dt = await gpu.read();
      frame();
    }
  } else {
    let w = performance.now();
    while (S.time < end && !stop()) {
      cpu.step(stepDt()); steps++;
      frame();
      if (breathe && performance.now() - w > 200) { await breathe(); w = performance.now(); }   // hear a "stop"
    }
  }
  return { steps, ms: performance.now() - t0, solver: gpu ? "gpu" : "cpu" };
}

// ---------- the answer ----------
// A building is wet when any open cell round it stands deeper than DOOR (solver.js houseWet). The recordings keep
// depths as codes (replay.js), so a run's deepest water is coded the same way before the two are compared.
export const DOOR = 0.15;
// Two runs of the same flood on different machines (the recording's double-precision run, a graphics card's single
// precision) end a few millimetres apart. A building counts as changed only when its deepest water moved by more than
// CLOSE as well as crossing DOOR; the others are "too close to call" (n in `close`).
export const CLOSE = 0.03;
// Deepest water at each building's door (m) from a run's deepest water per cell, in depth codes.
export const doorDepths = (houses, codes, DEPTH) => Float32Array.from(houses, h => { let m = 0; for (const c of h.ring) if (codes[c] > m) m = codes[c]; return DEPTH[m]; });
export function compareDoors(real, now) {
  const out = { real: 0, now: 0, dry: [], wet: [], less: [], more: [], close: [] };
  for (let k = 0; k < real.length; k++) {
    const a = real[k] > DOOR, b = now[k] > DOOR, d = now[k] - real[k];
    if (a) out.real++; if (b) out.now++;
    if (a !== b) (Math.abs(d) <= CLOSE ? out.close : b ? out.wet : out.dry).push(k);
    else if (a && Math.abs(d) >= 0.1) (d < 0 ? out.less : out.more).push(k);   // still wet, by at least 10 cm less or more
  }
  return out;
}
