// "How deep did it get here?", answered once for the building card (ui/inspect.js) and its share picture
// (ui/sharecard.js), so the two can't differ: the large number, its words, what it is the depth of, and the three
// real floods' bars.
//
// The number is the flood on screen's deepest water over `cells` (a spot, or a building's ring: the worst of them, so "at the deepest point along its walls") in its
// whole recording (spots.bin). Where no recording plays (the live model, the sample suburb, or before spots.bin is in)
// it is the deepest so far, and says so.
import { S, houseWet } from "../sim/solver.js";
import { sim } from "../sim/client.js";
import { SCENARIOS } from "../sim/terrain.js";
import { app } from "./panels.js";
import { peakAt } from "./scorecard.js";
import { spotFlood, hasSpots } from "./spots.js";
import { depthWords, speedAt, cap } from "./depth.js";

export const WET = 0.05;    // m: water has reached here
export const STEP = 0.15;   // m: over the doorstep, where a building counts as wet
export const REAL = ["2022", "2011", "1974"];
export const m2 = x => x.toFixed(2) + " m";

// The key of the recording playing ("2022", "2022-sea80"), or "" for the live model.
export const playingKey = () => (sim.recording && app.replay ? String(app.replayKey) : "");

// The water over `cells` in the model as it stands: now, the deepest so far, and how fast it moves (m/s).
export function waterNow(cells) {
  let now = 0, peak = 0, fast = 0;
  for (const c of cells) {
    now = Math.max(now, S.h[c]); peak = Math.max(peak, peakAt(c) ?? S.h[c]);
    if (S.h[c] > 0.02) fast = Math.max(fast, speedAt(c));
  }
  return { now, peak, fast };
}

// hs: the building, or null for a spot. Returns { depth (m), so (true: only the deepest so far), big, words, what,
// key, rows (the three floods, or [] where there are none) }.
export function answer(cells, hs) {
  const key = playingKey(), f = key ? spotFlood(key, cells) : null, sc = SCENARIOS.find(s => s.key === key);
  const depth = f ? f.peak : waterNow(cells).peak, so = !f;
  const flood = sc ? `if ${sc.year} came again with the sea ${sc.rise} m higher` : key ? `in the ${key} flood` : S.scene === "cbd" ? "in this run of the live model" : "in this flood";
  const wet = depth >= WET;
  const rows = S.scene === "cbd" && hasSpots() ? REAL.map(y => ({ label: y, d: spotFlood(y, cells)?.peak ?? null, on: y === key })) : [];
  return {
    depth, so, key, rows,
    big: wet ? m2(depth) : so ? "Dry so far" : "Stayed dry",
    words: wet ? cap(depthWords(depth)) + (hs && depth < STEP ? ", below the step" : "") : "",
    what: hs ? (wet ? `at the deepest point along its walls${so ? " so far" : ""}, ${flood}` : `all along its walls, ${flood}`)
      : wet ? `here, at its deepest${so ? " so far" : ""} ${flood}` : `here, ${flood}`,
  };
}

// The water now, in a few words: "0.91 m, waist deep".
export function nowWords(cells, hs) {
  const { now } = waterNow(cells);
  if (now < WET) return "dry";
  return `${m2(now)}, ${depthWords(now)}${hs && !houseWet(hs) ? ", not over the step" : ""}`;
}
