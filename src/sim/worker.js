// Simulation worker: owns the authoritative water state and runs the solver off the main thread.
// Messages are handled in order, so a state change always applies before the next tick.
import { S, advance, resetWater, raiseLevee, clearLevees, cellVelocities, loadState, budget as waterBudget, startBudget } from "./solver.js";
import { loadSample, loadCbd } from "./terrain.js";
import { applyDem } from "./dem-import.js";

// Solver wall time per tick; advance() never cuts a step short within it. The worker doesn't block drawing,
// so big grids (the CBD) take two frames' worth and the water redraws at about 40 Hz instead of 60.
const budget = () => (S.NX * S.NY > 100000 ? 24 : 12);
let epoch = 0;

self.onmessage = ({ data: m }) => {
  if (m.epoch !== undefined) epoch = m.epoch;
  switch (m.type) {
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
      const done = m.want > 0 ? advance(m.want, budget()) : 0;
      const h = S.h.slice(), vel = cellVelocities(), D = S.drains;
      // The pipes: each node's water level, and what has crossed the network's boundaries so far.
      const drains = D ? { H: D.H.slice(), toRiver: D.toRiver, toSurface: D.toSurface, fromSurface: D.fromSurface } : null;
      self.postMessage({ type: "frame", epoch, h, vel, drains, water: waterBudget(), done, time: S.time, stage: S.stage }, drains ? [h.buffer, vel.buffer, drains.H.buffer] : [h.buffer, vel.buffer]);
      break;
    }
  }
};
