// Simulation worker: owns the authoritative water state and runs the solver off the main thread.
// Messages are handled in order, so a state change always applies before the next tick.
import { S, advance, resetWater, raiseLevee, clearLevees } from "./solver.js";
import { loadSample } from "./terrain.js";
import { applyDem } from "./dem-import.js";

const FRAME_BUDGET_MS = 12;   // solver wall time per tick; advance() never cuts a step short within it
let epoch = 0;

self.onmessage = ({ data: m }) => {
  if (m.epoch !== undefined) epoch = m.epoch;
  switch (m.type) {
    case "sample": loadSample(); break;
    case "dem": applyDem(m.grid); S.target = m.target; resetWater(); break;
    case "target": S.target = m.v; break;
    case "rain": S.rain = m.v; break;
    case "reset": resetWater(); break;
    case "levee": for (const [i, j] of m.cells) raiseLevee(i, j, m.crest); break;
    case "clearLevees": clearLevees(); break;
    case "tick": {
      const done = m.want > 0 ? advance(m.want, FRAME_BUDGET_MS) : 0;
      const h = S.h.slice();
      self.postMessage({ type: "frame", epoch, h, done, time: S.time, stage: S.stage }, [h.buffer]);
      break;
    }
  }
};
