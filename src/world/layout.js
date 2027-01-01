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
// The drawn ground where the model's 5 m cells can't hold the street's shape (evenground.bin): how far it stands off the model's, metres, at
// every cell's middle and halfway between (2.5 m on the CBD). Footpaths evened out (tools/cbd/evenground.mjs), roads laid as roads are built
// (roadbed.mjs): freely where no recording ever brings water, and where one does only as far as the water's drawn edge stays. `groundCell` stays the
// model's: the water's level, the figures and the flood lines read it.
let even = null, fine = null;                                              // (each cell's own; the finer points)
export async function setEvenGround(buf) {
  even = fine = null; if (!buf) return;
  let u = new Uint8Array(buf); if (u[0] === 0x1f && u[1] === 0x8b) u = new Uint8Array(await new Response(new Blob([u]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer());
  const q = new Int16Array(u.buffer), f = new Float32Array(q.length); for (let c = 0; c < q.length; c++) f[c] = q[c] / 100;
  fine = f;
}
// (Ready once the grid it belongs to is in.)
const laid = () => {
  if (fine === null || S.scene !== "cbd") return false;
  if (even !== null && even.length === S.NX * S.NY) return true;
  const NX = S.NX, NY = S.NY, mx = 2 * NX - 1; if (fine.length !== mx * (2 * NY - 1)) return false;
  { even = new Float32Array(NX * NY); for (let j = 0, c = 0; j < NY; j++) for (let i = 0; i < NX; i++, c++) even[c] = fine[2 * j * mx + 2 * i]; }
  return true;
};
function offset(gi, gj) {
  const mx = 2 * S.NX - 1, my = 2 * S.NY - 1, a = Math.max(0, Math.min(mx - 1, gi * 2)), b = Math.max(0, Math.min(my - 1, gj * 2)), i = Math.min(mx - 2, Math.floor(a)), j = Math.min(my - 2, Math.floor(b)), u = a - i, v = b - j, o = j * mx + i;
  return (fine[o] * (1 - u) + fine[o + 1] * u) * (1 - v) + (fine[o + mx] * (1 - u) + fine[o + mx + 1] * u) * v;
}
// sampleCells and offset written out, the same sums in the same order: asked for a few hundred thousand times while the city is built, behind
// the loading card.
function ground(x, z) {
  if (!laid()) return sampleCells(x, z, groundCell) * W.vex;
  const NX = S.NX, NY = S.NY, e = fine, gi = x / S.DX + (NX - 1) / 2, gj = z / S.DX + (NY - 1) / 2;
  const i0 = clampI(Math.floor(gi)), j0 = clampJ(Math.floor(gj)), i1 = i0 + 1 < NX ? i0 + 1 : NX - 1, j1 = j0 + 1 < NY ? j0 + 1 : NY - 1;
  const fx = Math.max(0, Math.min(1, gi - i0)), fy = Math.max(0, Math.min(1, gj - j0));
  const h = (groundCell(j0 * NX + i0) * (1 - fx) + groundCell(j0 * NX + i1) * fx) * (1 - fy) + (groundCell(j1 * NX + i0) * (1 - fx) + groundCell(j1 * NX + i1) * fx) * fy;
  const mx = 2 * NX - 1, my = 2 * NY - 1, a = Math.max(0, Math.min(mx - 1, gi * 2)), b = Math.max(0, Math.min(my - 1, gj * 2)), i = Math.min(mx - 2, Math.floor(a)), j = Math.min(my - 2, Math.floor(b)), u = a - i, v = b - j, o = j * mx + i;
  return (h + ((e[o] * (1 - u) + e[o + 1] * u) * (1 - v) + (e[o + mx] * (1 - u) + e[o + mx + 1] * u) * v)) * W.vex;
}
// Per cell, or null: the drawn water's depth is measured from the drawn ground (water/field.js).
export const evenCells = () => (laid() ? even : null);
// The high side of a wall beside a road, laid level with its top (world/ledges.js): `at(x, z)` is its height as drawn, or null.
// `mouths`: the tunnels' fronts there ([{ x, y, d, e, o, f }], local metres: the middle, the way in, half its width, half its openings' and their floor).
// `ramps`: the ramps down into car parks (roadsides.json `ramps`), world metres; `inRamp`: how far a place lies outside the nearest one's cut
// and the level lead before it, m (negative inside; 99: none near).
// `doors`: the car park entrances in walls [x, z, nx, nz, half width]; `byEntrance`: a place straight in front of one.
export const ledges = { at: null, mouths: [], ramps: [], doors: [] };
export const byEntrance = (x, z, out = 7, side = 0.8) => ledges.doors.some(d => { const dx = x - d[0], dz = z - d[1], u = dx * d[2] + dz * d[3]; return u > -1 && u < out && Math.abs(dz * d[2] - dx * d[3]) < d[4] + side; });
export function inRamp(x, z, lead = 3) {
  let best = 99;
  for (const r of ledges.ramps) {
    const dx = x - r.x, dz = z - r.z; if (r.bank || Math.abs(dx) > 45 || Math.abs(dz) > 45) continue;
    const u = dx * r.d[0] + dz * r.d[1], v = Math.abs(dz * r.d[0] - dx * r.d[1]), a = Math.max(u - 0.15, -r.len - lead - u), b = v - r.e, o = a > 0 && b > 0 ? Math.hypot(a, b) : Math.max(a, b); if (o < best) best = o;
  }
  return best;
}
// For a place in a ramp, the nearest one just outside it: the street as it goes on there, for what is cut at the ramp's edge (kerb.js).
export function outOfRamp(x, z, lead = 3) {
  for (const r of ledges.ramps) {
    const dx = x - r.x, dz = z - r.z; if (r.bank || Math.abs(dx) > 45 || Math.abs(dz) > 45) continue;
    let u = dx * r.d[0] + dz * r.d[1], v = dz * r.d[0] - dx * r.d[1]; const by = [0.15 - u, u + r.len + lead, r.e - v, r.e + v], k = by.indexOf(Math.min(...by)); if (by[k] < -0.06) continue;
    if (k === 0) u = 0.23; else if (k === 1) u = -r.len - lead - 0.08; else v = k === 2 ? r.e + 0.08 : -r.e - 0.08;
    return [r.x + r.d[0] * u - r.d[1] * v, r.z + r.d[1] * u + r.d[0] * v];
  }
  return [x, z];
}
const raised = (x, z, g) => { const y = ledges.at?.(x, z); return y != null && y > g ? y : g; };
// How far the drawn ground was moved at a point, m (0 where it is the model's).
export const evenAt = (x, z) => { if (!laid() || fixed(x, z, "stand") != null) return 0; const g = ground(x, z), y = raised(x, z, g); return offset(gridI(x), gridJ(z)) * W.vex + y - g; };
const fixed = (x, z, k) => { if (S.scene === "cbd") for (const f of fixes) if (x > f.x0 && x < f.x1 && z > f.z0 && z < f.z1) return f[k](x, z); return null; };
export const groundAt = (x, z) => fixed(x, z, "stand") ?? raised(x, z, ground(x, z));
export const meshGround = (x, z) => fixed(x, z, "mesh") ?? ground(x, z);
export const skinGround = (x, z) => fixed(x, z, "mesh") ?? raised(x, z, ground(x, z));   // (the ground's mesh and the walls' high sides: what the raised footpath lies on)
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
