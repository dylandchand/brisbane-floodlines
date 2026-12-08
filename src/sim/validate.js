// Checks against Brisbane City Council's mapped flood extents on the CBD tile. Pure: reads S, no DOM.
import { S, KIND } from "./solver.js";

// "Bathtub" fill: every open cell lower than `level` that connects to the river through open cells (4-way).
// The simplest possible flood map, and the baseline the dynamic model has to beat.
export function bathtub(level) {
  const { NX, NY, kind } = S, n = NX * NY, ground = c => S.z0[c], wet = new Uint8Array(n), stack = [];
  for (let c = 0; c < n; c++) if (kind[c] === KIND.CHANNEL) { wet[c] = 1; stack.push(c); }
  while (stack.length) {
    const c = stack.pop(), i = c % NX, j = (c / NX) | 0;
    for (const e of [i > 0 ? c - 1 : -1, i < NX - 1 ? c + 1 : -1, j > 0 ? c - NX : -1, j < NY - 1 ? c + NX : -1])
      if (e >= 0 && !wet[e] && kind[e] !== KIND.BUILDING && ground(e) < level) { wet[e] = 1; stack.push(e); }
  }
  return wet;
}
