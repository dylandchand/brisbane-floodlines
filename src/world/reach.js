// Another flood's reach, set beside the one playing: the land that flood had wet (over 5 cm) by a moment its caller
// chooses (ui/beside.js: as far before or after its own peak as the flood playing is from its peak), drawn as a
// purple line with a faint tint on the land inside. The river counts as inside,
// so the line traces the flood's landward edge and not the riverbank. extentOverlay (extent.js) calls
// reachOverlay before Council's outline, so every ground and water material carries it, under the ink line.
import { uniform, abs, smoothstep, fwidth, mix, color } from "three/tsl";
import { S, KIND } from "../sim/solver.js";
import { setMark } from "./marks.js";

export const REACH_COLOUR = "#6b3fa0";
export const uReach = uniform(0);                 // 1 while a reach is shown
let mask = null;                                  // mask: Uint8Array(N), 1 inside the reach shown (river included)
let shown = "";

// inside(c): is land cell c inside the reach (the river always is), or null to hide; key names the flood ("2011").
export function setReach(inside, key = "") {
  mask = null;
  if (inside) {
    mask = new Uint8Array(S.NX * S.NY);
    for (let c = 0; c < mask.length; c++) mask[c] = S.kind[c] === KIND.CHANNEL || inside(c) ? 1 : 0;
  }
  uReach.value = mask ? 1 : 0;
  shown = mask ? key : "";
  const m = mask;
  setMark(2, m ? c => m[c] : null);
}
// The flood whose reach is shown ("2011"), or "".
export const reachKey = () => shown;

// Is cell c (land) inside the reach shown?
export const inReach = c => !!mask?.[c] && S.kind[c] !== KIND.CHANNEL;

// Mix the reach into a colour node at world position p: { col, line } (line, for a see-through material's opacity).
// tx: the marks at that position (marks.js).
export function reachOverlay(col, tx) {
  const m = tx.z;
  // A line about 3 px wide whatever the zoom, with a pale halo, as Council's outline but purple.
  const w = fwidth(m).add(0.002), d = abs(m.sub(0.5));
  const line = smoothstep(w.mul(0.9), w.mul(1.7), d).oneMinus().mul(uReach);
  const halo = smoothstep(w.mul(1.7), w.mul(3.2), d).oneMinus().mul(uReach).sub(line).max(0);
  const inside = smoothstep(0.45, 0.55, m).mul(smoothstep(0.5, 0.9, tx.w)).mul(uReach);
  const ink = color(REACH_COLOUR);
  let out = mix(col, ink, inside.mul(0.1));
  out = mix(out, color("#fbfbf2"), halo.mul(0.5));
  out = mix(out, ink, line.mul(0.95));
  return { col: out, line: line.add(halo.mul(0.5)) };
}
