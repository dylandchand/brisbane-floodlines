// Shared layout helpers for the world layer: grid ↔ world coordinates, ground height, field sampling,
// seeded randomness, and where each house faces. Reads the solver mirror S; never writes it.
import { S, KIND } from "../sim/solver.js";
import { HOUSE_H, WALL } from "../sim/terrain.js";

export const W = { vex: 1 };               // vertical exaggeration for terrain and water (objects keep true size)

export const cellX = i => (i - (S.NX - 1) / 2) * S.DX;
export const cellZ = j => (j - (S.NY - 1) / 2) * S.DX;
export const gridI = x => x / S.DX + (S.NX - 1) / 2;
export const gridJ = z => z / S.DX + (S.NY - 1) / 2;
export const tileSpan = () => Math.max(S.NX, S.NY) * S.DX;
// Inside the drawn tile (cell centres span ±cellX(NX−1)), at least m metres in from its edge.
export const inTile = (x, z, m = 0) => Math.abs(x) <= (S.NX - 1) / 2 * S.DX - m && Math.abs(z) <= (S.NY - 1) / 2 * S.DX - m;

// Ground as drawn: house and building cells sit at ground level (the model's raised block becomes a drawn
// house or building).
export const groundCell = c => { const k = S.kind[c]; return k === KIND.ROOF ? S.z[c] - HOUSE_H : k === KIND.BUILDING ? S.z[c] - WALL : S.z[c]; };

const clampI = v => Math.max(0, Math.min(S.NX - 1, v));
const clampJ = v => Math.max(0, Math.min(S.NY - 1, v));

// Bilinear sample of any per-cell function at a world position.
export function sampleCells(x, z, f) {
  const gi = gridI(x), gj = gridJ(z);
  const i0 = clampI(Math.floor(gi)), j0 = clampJ(Math.floor(gj)), i1 = clampI(i0 + 1), j1 = clampJ(j0 + 1);
  const fx = Math.max(0, Math.min(1, gi - i0)), fy = Math.max(0, Math.min(1, gj - j0));
  const a = f(j0 * S.NX + i0), b = f(j0 * S.NX + i1), c = f(j1 * S.NX + i0), d = f(j1 * S.NX + i1);
  return (a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + d * fx) * fy;
}
// Places where the model's 5 m cells smear a wall into a slope and the drawing puts it right (mainwalk/anzac.js): { x0, z0, x1, z1, stand(x, z),
// mesh(x, z) }, heights as drawn or null for the model's ground. `stand`: what one stands on there; `mesh`: the drawn ground's own height.
export const fixes = [];
// Footpaths evened out for the drawing (evenground.bin, tools/cbd/evenground.mjs): metres each cell's drawn ground stands off the
// model's: freely where no recording ever brings water, and along shopfronts where one does. `groundCell` stays the model's: the water's level, the
// figures and the flood lines read it.
let even = null;
export async function setEvenGround(buf) {
  even = null; if (!buf) return;
  let u = new Uint8Array(buf); if (u[0] === 0x1f && u[1] === 0x8b) u = new Uint8Array(await new Response(new Blob([u]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer());
  const q = new Int8Array(u.buffer), f = new Float32Array(q.length); for (let c = 0; c < q.length; c++) f[c] = q[c] / 50;
  even = f;
}
// sampleCells written out for the evened ground, the same sums in the same order: asked for a few hundred thousand times while the city is
// built, behind the loading card.
function ground(x, z) {
  const NX = S.NX, NY = S.NY, e = even;
  if (S.scene !== "cbd" || e === null || e.length !== NX * NY) return sampleCells(x, z, groundCell) * W.vex;
  const gi = x / S.DX + (NX - 1) / 2, gj = z / S.DX + (NY - 1) / 2;
  const i0 = clampI(Math.floor(gi)), j0 = clampJ(Math.floor(gj)), i1 = clampI(i0 + 1), j1 = clampJ(j0 + 1);
  const fx = Math.max(0, Math.min(1, gi - i0)), fy = Math.max(0, Math.min(1, gj - j0)), p = j0 * NX + i0, q = j0 * NX + i1, r = j1 * NX + i0, s = j1 * NX + i1;
  const a = groundCell(p) + e[p], b = groundCell(q) + e[q], c = groundCell(r) + e[r], d = groundCell(s) + e[s];
  return ((a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + d * fx) * fy) * W.vex;
}
// The same per cell, or null: the drawn water's depth is measured from the drawn ground (water/field.js).
export const evenCells = () => (S.scene === "cbd" && even?.length === S.NX * S.NY ? even : null);
// How far the drawn ground was moved at a point, m (0 where it is the model's).
export const evenAt = (x, z) => (S.scene === "cbd" && even?.length === S.NX * S.NY && fixed(x, z, "stand") == null ? sampleCells(x, z, c => even[c]) * W.vex : 0);
const fixed = (x, z, k) => { if (S.scene === "cbd") for (const f of fixes) if (x > f.x0 && x < f.x1 && z > f.z0 && z < f.z1) return f[k](x, z); return null; };
export const groundAt = (x, z) => fixed(x, z, "stand") ?? ground(x, z);
export const meshGround = (x, z) => fixed(x, z, "mesh") ?? ground(x, z);
// How steep the ground one stands on is there (rise over run, over 2 m). The model's 5 m cells smear a cliff's foot over the path before it:
// past STEEP nobody stands and nothing is set down.
export const STEEP = 0.34;
export const slopeAt = (x, z) => Math.hypot(groundAt(x + 1, z) - groundAt(x - 1, z), groundAt(x, z + 1) - groundAt(x, z - 1)) / 2;
export const kindAt = (x, z, k) => sampleCells(x, z, c => (S.kind[c] === k ? 1 : 0));
export const cellAt = (x, z) => {
  const i = Math.round(gridI(x)), j = Math.round(gridJ(z));
  return i >= 0 && j >= 0 && i < S.NX && j < S.NY ? j * S.NX + i : -1;
};

// Small, fast, seeded random generator (mulberry32).
export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export const pickFrom = (r, list) => list[Math.floor(r() * list.length) % list.length];

// For each house: centre, the street it faces, and how far its front yard runs before the footpath.
export function houseLots() {
  if (S.scene === "cbd") return [];          // CBD buildings are drawn by city.js, not as procedural houses
  const dirs = [[0, -1], [0, 1], [-1, 0], [1, 0]];
  return S.houses.map((hs, k) => {
    const x = cellX(hs.i), z = cellZ(hs.j);
    let best = null;
    for (const [dx, dz] of dirs) {
      for (let d = 6; d < 60; d += 1) {
        if (kindAt(x + dx * d, z + dz * d, KIND.ROAD) > 0.35) { if (!best || d < best.d) best = { dx, dz, d }; break; }
      }
    }
    best ||= { dx: 0, dz: 1, d: 18 };
    let base = Infinity;                       // floor sits on the lowest ground under the footprint
    for (const c of hs.cells) base = Math.min(base, groundCell(c));
    return { k, hs, x, z, fx: best.dx, fz: best.dz, front: best.d, base, r: rng(9001 + k * 7919) };
  });
}
