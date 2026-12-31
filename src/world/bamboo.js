// The Bamboo Grove in the City Botanic Gardens: two stands either side of a straight path, whose canes lean in and close over it. Their
// outlines are OpenStreetMap's (ways 482488291 and 482488292). The 2019 LiDAR has the canopy 16 to 22 m up and shut over the path, with 5
// to 8 m clear under it; photographs on Wikimedia Commons (looked at only) from 2011 to 2021 show green and straw-coloured canes as
// thick as an arm, bare below and leafy above on the path's side, leafy nearly to the ground on the outer sides, over fallen leaves.
// Where each clump stands inside the outlines is made up. trees.js draws them (form "bamboo"), props.js plants them.
import { rng } from "./layout.js";

// World metres (x east, z south of the tile's middle), thinned to corners more than half a metre off the line between their neighbours.
const EAST = [[404.2, 418.3], [390, 339.2], [393, 339.4], [396.8, 343.1], [399.7, 349.2], [399.7, 351.8], [397, 358.4], [397.6, 360.9], [402.5, 365.6], [409, 370.4], [414.4, 375], [421, 377.5],
  [427.5, 379.5], [431.9, 382.5], [432.4, 385.2], [428.2, 390.9], [427.2, 393.3], [429.6, 395.9], [435.4, 398.8], [437.3, 402.3], [436.7, 407.5], [437.2, 408.8]];
const WEST = [[385.3, 339.4], [400.2, 429.5], [394.8, 430.5], [391.3, 432.5], [388.2, 436.9], [384.1, 435.9], [379.3, 436.2], [372, 440.6], [365.8, 441], [355.8, 430.4], [350.5, 427.6], [349.6, 425],
  [352.4, 422], [357.8, 421.2], [370.9, 422.8], [377.9, 422.1], [379.3, 416.7], [377.3, 411.2], [371.1, 403.1], [370.3, 399.2], [367, 394.4], [368.2, 391.9], [372.8, 387.1], [373.4, 380.6],
  [372.7, 374.9], [376.9, 367.1], [378.6, 362.5], [379.2, 352]];
// The path between them, end to end.
const PATH = [387.6, 339.2, 402.2, 424], PL = Math.hypot(PATH[2] - PATH[0], PATH[3] - PATH[1]), PX = (PATH[2] - PATH[0]) / PL, PZ = (PATH[3] - PATH[1]) / PL;
const across = (x, z) => (x - PATH[0]) * -PZ + (z - PATH[1]) * PX, down = (x, z) => (x - PATH[0]) * PX + (z - PATH[1]) * PZ;

const within = (P, x, z) => { let c = false; for (let i = 0, j = P.length - 1; i < P.length; j = i++) if ((P[i][1] > z) !== (P[j][1] > z) && x < (P[j][0] - P[i][0]) * (z - P[i][1]) / (P[j][1] - P[i][1]) + P[i][0]) c = !c; return c; };
// The nearest point of an outline: its distance, and the way out to it.
function edge(P, x, z) {
  let best = [Infinity, 0, 0];
  for (let i = 0, j = P.length - 1; i < P.length; j = i++) {
    const ax = P[j][0], az = P[j][1], dx = P[i][0] - ax, dz = P[i][1] - az, t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz)));
    const ex = ax + dx * t - x, ez = az + dz * t - z, d = Math.hypot(ex, ez); if (d < best[0]) best = [d, ex / (d || 1), ez / (d || 1)];
  }
  return best;
}
// Among the bamboo, or on the path between: no other tree stands there (three of the photo's crowns had their trunks in the path).
export const inGrove = (x, z) => x > 345 && x < 442 && z > 335 && z < 445 && (within(EAST, x, z) || within(WEST, x, z) || (Math.abs(across(x, z)) < 3.2 && down(x, z) > -1 && down(x, z) < PL + 6));

// Every clump: { x, z, face: the way its open side looks (0, 0 deep inside), kind: "path" | "edge" | "inner" }. busy(x, z): something stands there.
export function groveClumps(busy = () => false) {
  const r = rng(5077), out = [], free = (x, z, d) => out.every(c => (c.x - x) ** 2 + (c.z - z) ** 2 > d * d) && !busy(x, z);
  for (const P of [EAST, WEST]) {
    // Round the outline, a clump's own half width inside it: close beside the path, wider apart elsewhere.
    let carry = 0;
    for (let i = 0, j = P.length - 1; i < P.length; j = i++) {
      const dx = P[i][0] - P[j][0], dz = P[i][1] - P[j][1], L = Math.hypot(dx, dz);
      for (let s = carry; s < L; s += 0.4) {
        carry = s + 0.4 - L;
        const ex = P[j][0] + dx / L * s, ez = P[j][1] + dz / L * s, near = Math.abs(across(ex, ez)) < 4 && down(ex, ez) > -2 && down(ex, ez) < PL + 8, gap = near ? 2.3 : 3.1;
        const side = within(P, ex - dz / L * 0.1, ez + dx / L * 0.1) ? 1 : -1, deep = (near ? 1.0 : 1.3) + r() * 0.5;
        const x = ex - dz / L * deep * side, z = ez + dx / L * deep * side;
        if (!within(P, x, z) || edge(P, x, z)[0] < 0.9 || !free(x, z, gap + r() * 0.5)) continue;
        out.push({ x, z, face: [dz / L * side, -dx / L * side], kind: near ? "path" : "edge" });
      }
    }
    // Then what is left inside.
    for (let z = 336; z < 444; z += 3.7) for (let x = 346; x < 440; x += 3.7) {
      const px = x + r() * 2.6, pz = z + r() * 2.6; if (!within(P, px, pz) || edge(P, px, pz)[0] < 2.6 || !free(px, pz, 3.4)) continue;
      out.push({ x: px, z: pz, face: [0, 0], kind: "inner" });
    }
  }
  return out;
}
