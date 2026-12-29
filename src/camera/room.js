// Room to stand in: where a walk lands and which way it faces, so nobody arrives with their nose against a wall.
import { S, KIND } from "../sim/solver.js";
import { cellX, cellZ, gridI, gridJ } from "../world/layout.js";
import { rampCells } from "../world/bridges.js";

const FAR = 40;
const wall = c => { const k = S.kind[c]; return k === KIND.BUILDING || k === KIND.ROOF; };
// Metres from (x, z) along a heading to the first building (or a low bridge ramp, unless you stand on the deck), up to 40.
export function freeRun(x, z, yaw, raised = false) {
  const fx = -Math.sin(yaw), fz = -Math.cos(yaw);
  for (let r = 1; r <= FAR; r++) {
    const i = Math.round(gridI(x + fx * r)), j = Math.round(gridJ(z + fz * r));
    if (i < 0 || j < 0 || i >= S.NX || j >= S.NY) return r;
    const c = j * S.NX + i;
    if (wall(c) || (!raised && rampCells?.[c])) return r;
  }
  return FAR;
}
// The way to face at (x, z): `want`, unless a wall stands close across the middle of that picture; then the most open of 24
// headings, weighed against the turn, with a little for open street behind (the camera comes in from there).
export function openWay(x, z, want, raised = false) {
  const free = a => freeRun(x, z, a, raised);
  const open = a => Math.min(free(a), free(a + 0.2) * 1.2, free(a - 0.2) * 1.2, free(a + 0.42) * 1.8, free(a - 0.42) * 1.8, FAR);
  if (open(want) >= 28) return want;
  let best = want, score = -Infinity;
  for (let n = 0; n < 24; n++) {
    const a = want + n * Math.PI / 12, s = open(a) / FAR + 0.35 * Math.cos(a - want) + 0.15 * Math.min(1, free(a + Math.PI) / 20);
    if (s > score) { score = s; best = a; }
  }
  return best;
}
// A step or two out from the wall, where there is room: the open cell within 9 m, in water of about the same depth and not
// round a corner, that stands farthest from any building.
export function roomy(x, z, ok) {
  const i0 = Math.round(gridI(x)), j0 = Math.round(gridJ(z)), c0 = j0 * S.NX + i0, h0 = S.h[c0] || 0;
  let best = { x, z }, score = -Infinity;
  for (let dj = -2; dj <= 2; dj++) for (let di = -2; di <= 2; di++) {
    const i = i0 + di, j = j0 + dj, c = j * S.NX + i;
    if (di * di + dj * dj > 5 || i < 3 || j < 3 || i >= S.NX - 3 || j >= S.NY - 3 || !ok(c) || Math.abs(S.h[c] - h0) > 0.2) continue;
    if (wall((j0 + Math.round(dj / 2)) * S.NX + i0 + Math.round(di / 2))) continue;
    let near = 3.5;
    for (let b = -3; b <= 3; b++) for (let a = -3; a <= 3; a++) if (wall((j + b) * S.NX + i + a)) near = Math.min(near, Math.hypot(a, b));
    const s = near - 0.35 * Math.hypot(di, dj);
    if (s > score) { score = s; best = di || dj ? { x: cellX(i), z: cellZ(j) } : { x, z }; }
  }
  return best;
}
