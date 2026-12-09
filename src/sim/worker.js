// Simulation worker: owns the authoritative water state and runs the solver off the main thread.
// Messages are handled in order, so a state change always applies before the next tick.
import { S, advance, resetWater, raiseLevee, clearLevees } from "./solver.js";
import { loadSample, loadCbd } from "./terrain.js";
import { applyDem } from "./dem-import.js";

// Solver wall time per tick; advance() never cuts a step short within it. The worker doesn't block drawing,
// so big grids (the CBD) take two frames' worth and the water redraws at about 40 Hz instead of 60.
const budget = () => (S.NX * S.NY > 100000 ? 24 : 12);
let epoch = 0;

// Cell-centred velocity (m/s) from the face flows, for drawing ripples and foam. Shallow cells use a floor
// depth so a film of water doesn't produce absurd speeds.
function velocities() {
  const { NX, NY, h, qx, qy } = S, v = new Float32Array(NX * NY * 2);
  for (let j = 0; j < NY; j++) {
    const rf = j * (NX - 1);
    for (let i = 0; i < NX; i++) {
      const c = j * NX + i, d = h[c];
      if (d < 0.01) continue;
      const fx = (i > 0 ? qx[rf + i - 1] : 0) + (i < NX - 1 ? qx[rf + i] : 0);
      const fy = (j > 0 ? qy[c - NX] : 0) + (j < NY - 1 ? qy[c] : 0);
      const k = 0.5 / Math.max(d, 0.05);
      v[c * 2] = Math.max(-6, Math.min(6, fx * k));
      v[c * 2 + 1] = Math.max(-6, Math.min(6, fy * k));
    }
  }
  return v;
}

self.onmessage = ({ data: m }) => {
  if (m.epoch !== undefined) epoch = m.epoch;
  switch (m.type) {
    case "sample": loadSample(); break;
    case "cbd": loadCbd(m.meta, m.buf, null, m.drains); S.target = m.target; resetWater(); break;
    case "drains": if (S.drains) Object.assign(S.drains, m.v); break;
    case "record": S.record = m.v; resetWater(); break;
    case "dem": applyDem(m.grid); S.target = m.target; resetWater(); break;
    case "target": S.target = m.v; break;
    case "rain": S.rain = m.v; break;
    case "reset": resetWater(); break;
    case "levee": for (const [i, j] of m.cells) raiseLevee(i, j, m.crest); break;
    case "clearLevees": clearLevees(); break;
    case "tick": {
      const done = m.want > 0 ? advance(m.want, budget()) : 0;
      const h = S.h.slice(), vel = velocities(), D = S.drains;
      // The pipes: each node's water level, and what has crossed the network's boundaries so far.
      const drains = D ? { H: D.H.slice(), toRiver: D.toRiver, toSurface: D.toSurface, fromSurface: D.fromSurface } : null;
      self.postMessage({ type: "frame", epoch, h, vel, drains, done, time: S.time, stage: S.stage }, drains ? [h.buffer, vel.buffer, drains.H.buffer] : [h.buffer, vel.buffer]);
      break;
    }
  }
};
