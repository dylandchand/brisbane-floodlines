// The unsure edge: land that floods in some of the uncertainty runs and stays dry in others (tools/cbd/spread.mjs,
// ranges.bin: per flood the lowest and highest deepest water per cell over the runs). Drawn as orange dots over
// the ground and the water for the recording playing, when the switch is on; 2022 and 2011 only (1974 and the
// what-ifs weren't re-run). It is the reach over the whole flood, so it doesn't change as the flood plays.
// extentOverlay (extent.js) calls doubtOverlay, so every ground and water material carries it.
import { smoothstep, fwidth, fract, mix, color, length } from "three/tsl";
import { S, KIND } from "../sim/solver.js";
import { setMark } from "./marks.js";

const KEYS = ["2022", "2011"];
const WET = 0.05;                                 // m: wet, as the scores and spots.bin count it
let shown = "", fringe = null;       // fringe: per key, Uint8Array(N) of 1 on unsure land

// lo, hi: Uint8 depth codes per cell; depth(code) turns one into metres.
export function setDoubt(list, depth) {
  fringe = {};
  for (const r of list || []) {
    if (!KEYS.includes(r.key)) continue;
    const f = new Uint8Array(r.lo.length);
    for (let c = 0; c < f.length; c++)
      f[c] = depth(r.lo[c]) < WET && depth(r.hi[c]) >= WET && S.kind[c] !== KIND.CHANNEL ? 1 : 0;
    fringe[r.key] = f;
  }
  draw();
}

// Show the band for recording `key` ("2022", "2011"; anything else hides it).
export function showDoubt(key) {
  const k = KEYS.includes(key) ? key : "";
  if (k !== shown) { shown = k; draw(); }
}
function draw() { const f = fringe?.[shown]; setMark(1, f ? c => f[c] : null); }

// Is cell c on the unsure edge of flood `key`?
export const unsureAt = (key, c) => !!fringe?.[key]?.[c];

// Dots 3 m across every 9 m on the unsure land; from afar, where they would alias, an even orange tint.
// t: the marks at p (marks.js).
export function doubtOverlay(col, p, t) {
  const m = t.y;
  const inside = smoothstep(0.3, 0.55, m);
  const g = p.xz.div(9), fg = fwidth(g.x).max(fwidth(g.y));
  const r = length(fract(g).sub(0.5)), far = smoothstep(0.12, 0.3, fg);
  const dotm = smoothstep(fg.mul(-1).add(0.17), fg.add(0.17), r).oneMinus().mul(far.oneMinus());   // falling edge as oneMinus: WGSL smoothstep needs lo < hi
  return mix(col, color("#e07b12"), inside.mul(dotm.mul(0.85).add(far.mul(0.45)).add(0.1)));
}
