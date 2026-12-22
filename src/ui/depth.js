// One scale for how deep water is, and one line for what that depth means for a person, used everywhere a depth
// is shown: the building card (inspect.js), the walk's depth card (walkhud.js), the hover tag (explain.js), the
// marker's note (note.js), the simple view's key (mode.js) and the flood story (story.js).
//
// The words are for a standing adult 1.7 m tall, the one drawn on the building card (depthfig.js), so the words and the
// drawing agree: water is over their head from 1.7 m. The meaning follows the Australian Rainfall and Runoff flood hazard classes
// (Smith et al. 2014, ARR 2019 Book 6 ch. 7): from depth D (m), velocity V (m/s) and D×V, H1 to H6. Shallower
// than ARR's car limit, the line uses the RACV's figure that a small car can float in about 15 cm of moving water,
// and about 30 cm most cars. The street's parked cars float deeper (0.6 m and up, vehicles.js): that is still water.

import { flow } from "../sim/client.js";

// [upper limit, words]
const WORDS = [[0.02, "dry"], [0.15, "ankle deep"], [0.35, "shin deep"], [0.5, "knee deep"], [0.8, "thigh deep"], [1.1, "waist deep"], [1.4, "chest deep"], [1.5, "neck deep"], [1.7, "head deep"], [Infinity, "over an adult's head"]];
export const depthWords = d => WORDS.find(([lim]) => d < lim)[1];
export const cap = s => s[0].toUpperCase() + s.slice(1);

// [D, V, D×V limits, class, colour] (ARR 2019 Table 6.7.4)
const HAZARD = [
  [0.3, 2, 0.3, "H1", "#5f7f5a"],
  [0.5, 2, 0.6, "H2", "#a7832b"],
  [1.2, 2, 0.6, "H3", "#c4612a"],
  [2, 2, 1, "H4", "#b3352b"],
  [4, 4, 4, "H5", "#80202a"],
  [Infinity, Infinity, Infinity, "H6", "#4a1024"],
];
const LINE = {
  H1: "Never drive into it: moving water this deep can float a small car.",
  H2: "Unsafe for small vehicles: about 30 cm of moving water can carry most cars away.",
  H3: "Unsafe for children, older people and any vehicle.",
  H4: "Unsafe for anyone on foot and for any vehicle.",
  H5: "Unsafe for everyone; buildings need special design to stand in it.",
  H6: "Unsafe for everyone; buildings can fail.",
};
const SHALLOW = "Shallow, but floodwater hides kerbs, holes and open drains.";

// What depth d (m) moving at v (m/s) means: { cls: "H2", line, colour }, or null when dry.
export function hazard(d, v = 0) {
  if (d < 0.02) return null;
  const h = HAZARD.find(([D, V, DV]) => d <= D && v <= V && d * v <= DV);
  return { cls: h[3], colour: h[4], line: h[3] === "H1" && d < 0.15 ? SHALLOW : LINE[h[3]] };
}
// Just the line ("" when dry).
export const meaning = (d, v = 0) => hazard(d, v)?.line || "";

// The model's speed of the water in cell c (m/s), drawn from the recording or the live run; 0 if not known.
export function speedAt(c) {
  const v = flow.vel;
  return v && v.length > 2 * c + 1 ? Math.hypot(v[2 * c], v[2 * c + 1]) : 0;
}
