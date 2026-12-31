// What stops the walker in a street besides building walls (city.js pushOut) and people (people.js keepOffPeople):
// tree trunks and lamp poles (props.js), signal, sign and name-blade posts, bollards, benches, bins and bus shelters
// (footpath.json), the malls' kiosks, planters and café tables (footpath.js plazaSolids), the street kit (kit.js),
// fences, walls and stair handrails (edges.json), the Wheel's legs, the Piazza's stage and the Arbour's blades (southbank.js), bridge piers
// on land (bridges.js, and the named bridges' own: signature/piers.js), the posts and columns of the hand-made
// buildings on the main walks (mainwalk/), those under open roofs (canopies.js), parked and moving cars and buses (vehicles.js, their live poses), and high banks of
// sandbags while they are there (sandbags.js, through bagged.js).
//
// All read-only from those modules. Things are discs [x, z, r], line segments with a half thickness (fences, walls,
// rails) or closed polygons (kiosks, planters, kit), in world metres, put into 10 m buckets once per city (as pushOut
// buckets wall edges). `pushOffSolids(p, r)` moves a circle out of each one it overlaps along the shortest way out, so
// walking into a thing at a slant slides along it. A few dozen tests a frame.
import { S } from "../sim/solver.js";
import { city } from "../world/city.js";
import { standAt } from "../world/kerb.js";
import { obstacles } from "../world/props.js";
import { plazaSolids } from "../world/footpath.js";
import { southbankSolids } from "../world/southbank.js";
import { kitSolids } from "../world/kit.js";
import { landPiers } from "../world/bridges.js";
import { handPiers, pierCount } from "../world/signature/piers.js";
import { handPosts } from "../world/mainwalk/index.js";
import { canopyPosts } from "../world/canopies.js";
import { anzacSolids } from "../world/mainwalk/anzac.js";
import { vehicles } from "../world/vehicles.js";
import { SHAPES } from "../world/carbody.js";
import { bags } from "../world/bagged.js";

const B = 10;
let built = null;                 // the key it was built for
let discs = [], segs = [], polys = [], grid = new Map();

const key = (i, j) => i * 65536 + j;
function add(kind, idx, x0, z0, x1, z1) {
  for (let i = Math.floor(x0 / B); i <= Math.floor(x1 / B); i++)
    for (let j = Math.floor(z0 / B); j <= Math.floor(z1 / B); j++) {
      const k = key(i, j); let b = grid.get(k); if (!b) grid.set(k, b = []); b.push(kind, idx);
    }
}
const disc = (x, z, r) => { discs.push(x, z, r); add(0, discs.length / 3 - 1, x - r, z - r, x + r, z + r); };
const seg = (ax, az, bx, bz, hw) => {
  segs.push(ax, az, bx, bz, hw);
  add(1, segs.length / 5 - 1, Math.min(ax, bx) - hw, Math.min(az, bz) - hw, Math.max(ax, bx) + hw, Math.max(az, bz) + hw);
};
const poly = ring => {                                     // ring: flat [x, z, …] in world metres
  let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
  for (let k = 0; k < ring.length; k += 2) { x0 = Math.min(x0, ring[k]); x1 = Math.max(x1, ring[k]); z0 = Math.min(z0, ring[k + 1]); z1 = Math.max(z1, ring[k + 1]); }
  if (x1 - x0 > 200 || z1 - z0 > 200) return;            // nothing on a street is that big; a stray ring would block a block
  polys.push(ring); add(2, polys.length - 1, x0, z0, x1, z1);
};

function build() {
  const d = city.data;
  const k = `${S.scene}|${d?.buildings?.length}|${obstacles.length}|${landPiers.length}|${pierCount()}|${handPosts.length}|${canopyPosts.length}|${d?.footpath?.plaza?.length}|${!!d?.edges}|${!!d?.kit}`;
  if (k === built) return;
  built = k; discs = []; segs = []; polys = []; grid = new Map();
  // Trunks and lamp poles are in world metres already; a trunk's radius is its foot (the flare) at least, a fig's as far as its
  // buttress roots reach (as for the people, people.js).
  for (const [x, z, r, roots] of obstacles) disc(x, z, Math.max(0.12, r, roots || 0));
  if (S.scene !== "cbd" || !d?.meta) return;
  const A = anzacSolids(); for (const q of A.discs) disc(...q); for (const q of A.segs) seg(...q);
  const ox = d.meta.width / 2, oz = d.meta.height / 2, F = d.footpath;
  const ring = r => { const out = new Array(r.length); for (let q = 0; q < r.length; q += 2) { out[q] = r[q] - ox; out[q + 1] = r[q + 1] - oz; } return out; };
  if (F) {
    for (const s of F.signals || []) disc(s[0] - ox, s[1] - oz, 0.12);
    for (const s of F.psigns || []) disc(s[0] - ox, s[1] - oz, 0.06);
    for (const s of F.rsigns || []) disc(s[0] - ox, s[1] - oz, 0.06);
    for (const s of F.names || []) disc(s[0] - ox, s[1] - oz, 0.06);
    for (let q = 0; q < (F.bollards || []).length; q += 2) disc(F.bollards[q] - ox, F.bollards[q + 1] - oz, 0.12);
    // Benches (1) as their seat, 1.8 m by 0.6 m along (ux, uy); bins (2) a disc.
    for (const [x, y, ux, uy, kind] of F.furniture || []) {
      if (kind === 2) { disc(x - ox, y - oz, 0.3); continue; }
      const L = Math.hypot(ux, uy) || 1, tx = ux / L, ty = uy / L, nx = -ty, ny = tx;
      const c = (a, b) => [x - ox + tx * a + nx * b, y - oz + ty * a + ny * b];
      poly([...c(-0.95, -0.32), ...c(0.95, -0.32), ...c(0.95, 0.32), ...c(-0.95, 0.32)]);
    }
    // Bus stops: a shelter's glass back and end walls (as footpath.js draws them, footDots in people.js), or the pole.
    for (const [x, y, ux, uy, shelter] of F.stops || []) {
      const h = Math.atan2(ux, uy), cs = Math.cos(h), sn = Math.sin(h);
      const at = (a, c) => [x - ox + a * cs + c * sn, y - oz - a * sn + c * cs];
      if (!shelter) { disc(...at(0, 0.3), 0.06); continue; }
      seg(...at(-1.85, -0.8), ...at(1.85, -0.8), 0.06);   // the back
      seg(...at(-1.85, -0.8), ...at(-1.85, 0.1), 0.06);   // the end
      for (let a = -1.8; a <= 1.85; a += 1.2) disc(...at(a, 0.1), 0.05);   // the posts at the front
    }
    for (const r of plazaSolids(F)) poly(ring(r));
  }
  for (const r of kitSolids()) poly(ring(r));
  // South Bank: only the Wheel's footings, the Piazza's stage and the Arbour's blades (4-cornered); the lagoon and ponds are water you can
  // wade into.
  for (const r of southbankSolids()) if (r.length === 8) poly(ring(r));
  // Fences and walls along their lines; gates that stand open (kind 1) are a gap.
  const E = d.edges;
  if (E) {
    const gates = E.gates || [];
    const inGate = (x, y) => { for (let q = 0; q < gates.length; q += 6) if (gates[q + 4] === 1 && Math.hypot(gates[q] - x, gates[q + 1] - y) < gates[q + 5] / 2 + 0.3) return true; return false; };
    for (const w of E.walls || []) for (let q = 0; q < w.p.length / 3 - 1; q++)
      seg(w.p[3 * q] - ox, w.p[3 * q + 1] - oz, w.p[3 * q + 3] - ox, w.p[3 * q + 4] - oz, Math.max(0.08, w.t / 2));
    for (const f of E.fences || []) for (let q = 0; q < f.p.length / 2 - 1; q++) {
      const x0 = f.p[2 * q], y0 = f.p[2 * q + 1], x1 = f.p[2 * q + 2], y1 = f.p[2 * q + 3];
      if (!inGate((x0 + x1) / 2, (y0 + y1) / 2)) seg(x0 - ox, y0 - oz, x1 - ox, y1 - oz, 0.05);
    }
    // Stair handrails, on the side the data says, the flight turned lower end first as edges.js turns it.
    for (const st of E.steps || []) {
      const sides = st.r === 3 ? [-1, 1] : st.r === 1 ? [1] : st.r === 2 ? [-1] : st.r === 4 ? [0] : [];
      if (!sides.length) continue;
      let P = [];
      for (let q = 0; q < st.p.length; q += 2) P.push([st.p[q] - ox, st.p[q + 1] - oz]);
      if (P.length < 2) continue;
      if (standAt(...P[P.length - 1]) < standAt(...P[0])) P.reverse();
      for (const side of sides) {
        const off = side * (st.w / 2 - 0.08);
        for (let q = 0; q < P.length - 1; q++) {
          const [ax, az] = P[q], [bx, bz] = P[q + 1], L = Math.hypot(bx - ax, bz - az) || 1, nx = -(bz - az) / L * off, nz = (bx - ax) / L * off;
          seg(ax + nx, az + nz, bx + nx, bz + nz, 0.04);
        }
      }
    }
  }
  // Bridge piers on land: boxes along their deck.
  for (const [x, z, a, w, dd] of landPiers) {
    const tx = Math.cos(a), tz = Math.sin(a), nx = -tz, nz = tx, c = (u, v) => [x + tx * u + nx * v, z + tz * u + nz * v];
    poly([...c(-w / 2, -dd / 2), ...c(w / 2, -dd / 2), ...c(w / 2, dd / 2), ...c(-w / 2, dd / 2)]);
  }
  for (const r of handPiers()) poly(r);
  for (const [x, z, r] of handPosts) disc(x, z, r);
  for (const [x, z, r] of canopyPosts) disc(x, z, r);
}

// ---------- pushing out ----------
// Out of a polygon: inside it, to its nearest edge; outside within r of an edge, away from it.
function outOfPoly(p, r, ring) {
  let inside = false, best = Infinity, bx = 0, bz = 0;
  const n = ring.length / 2;
  for (let a = 0, b = n - 1; a < n; b = a++) {
    const ax = ring[2 * a], az = ring[2 * a + 1], cx = ring[2 * b], cz = ring[2 * b + 1];
    if ((az > p.z) !== (cz > p.z) && p.x < ax + (cx - ax) * (p.z - az) / (cz - az)) inside = !inside;
    const ex = cx - ax, ez = cz - az, L2 = ex * ex + ez * ez || 1e-9;
    const t = Math.max(0, Math.min(1, ((p.x - ax) * ex + (p.z - az) * ez) / L2)), qx = ax + ex * t, qz = az + ez * t;
    const d2 = (p.x - qx) ** 2 + (p.z - qz) ** 2;
    if (d2 < best) { best = d2; bx = qx; bz = qz; }
  }
  const d = Math.sqrt(best);
  if (!inside && d >= r) return false;
  let ux = (p.x - bx) / (d || 1), uz = (p.z - bz) / (d || 1);
  if (inside) { ux = -ux; uz = -uz; }
  if (!d) { ux = 1; uz = 0; }
  p.x = bx + ux * r; p.z = bz + uz * r;
  return true;
}
function outOfDisc(p, r, cx, cz, cr) {
  const dx = p.x - cx, dz = p.z - cz, d = Math.hypot(dx, dz), want = r + cr;
  if (d >= want) return false;
  const ux = d > 1e-6 ? dx / d : 1, uz = d > 1e-6 ? dz / d : 0;
  p.x = cx + ux * want; p.z = cz + uz * want;
  return true;
}
function outOfSeg(p, r, ax, az, bx, bz, hw) {
  const ex = bx - ax, ez = bz - az, L2 = ex * ex + ez * ez || 1e-9;
  const t = Math.max(0, Math.min(1, ((p.x - ax) * ex + (p.z - az) * ez) / L2));
  return outOfDisc(p, r, ax + ex * t, az + ez * t, hw);
}

// Cars and buses as their body's box (a little rounded), where they are now; gone ones (state 1, or traffic off
// the road) and ones on a deck above or below you don't count.
function outOfCars(p, r, feet) {
  let hit = false;
  for (const car of vehicles()) {
    if (car.state === 1 || car.move?.off) continue;
    const s = SHAPES[car.shape]; if (!s) continue;
    const dx = p.x - car.x, dz = p.z - car.z, reach = s.L / 2 + r + 0.5;
    if (dx * dx + dz * dz > reach * reach) continue;
    if (feet != null && car.y != null && Math.abs(car.y - feet) > 2) continue;
    const fx = Math.sin(car.h), fz = Math.cos(car.h);
    let a = dx * fx + dz * fz, c = -dx * fz + dz * fx;        // along the car, across it (right is +)
    const ea = s.L / 2 + r, ec = s.W / 2 + r;
    if (Math.abs(a) >= ea || Math.abs(c) >= ec) continue;
    if (ea - Math.abs(a) < ec - Math.abs(c)) a = Math.sign(a || 1) * ea; else c = Math.sign(c || 1) * ec;
    p.x = car.x + a * fx - c * fz; p.z = car.z + a * fz + c * fx;
    hit = true;
  }
  return hit;
}

// Moves p ({ x, z }, world metres) out of everything solid within reach; returns how many it touched. raised: on a
// deck (camera/decks.js), where the street's things are below you and only cars (on decks too) count.
export function pushOffSolids(p, r, feet = null, raised = false) {
  build();
  let hits = 0;
  if (raised) { for (let pass = 0; pass < 2 && outOfCars(p, r, feet); pass++) hits++; return hits; }
  for (let pass = 0; pass < 2; pass++) {
    const i0 = Math.floor((p.x - r) / B), i1 = Math.floor((p.x + r) / B), j0 = Math.floor((p.z - r) / B), j1 = Math.floor((p.z + r) / B);
    let moved = false;
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
      const b = grid.get(key(i, j)); if (!b) continue;
      for (let q = 0; q < b.length; q += 2) {
        const n = b[q + 1];
        const hit = b[q] === 0 ? outOfDisc(p, r, discs[3 * n], discs[3 * n + 1], discs[3 * n + 2])
          : b[q] === 1 ? outOfSeg(p, r, segs[5 * n], segs[5 * n + 1], segs[5 * n + 2], segs[5 * n + 3], segs[5 * n + 4])
          : outOfPoly(p, r, polys[n]);
        if (hit) { hits++; moved = true; }
      }
    }
    if (outOfCars(p, r, feet)) { hits++; moved = true; }
    if (bags.keepOff(p, r)) { hits++; moved = true; }
    if (!moved) break;
  }
  return hits;
}

// For console checks: how many of each, and what stands within d metres of a point.
export const solidsState = () => { build(); return { discs: discs.length / 3, segments: segs.length / 5, polygons: polys.length, buckets: grid.size }; };
export function solidsNear(x, z, d = 3) {
  build();
  const out = [];
  for (let q = 0; q < discs.length; q += 3) if (Math.hypot(discs[q] - x, discs[q + 1] - z) < d) out.push(["disc", discs[q], discs[q + 1], discs[q + 2]]);
  return out;
}
// Everything standing in a box of world metres, in the lists' own form: discs [x, z, r …], segments [x, z, x, z, half thickness …]
// and polygons. Not cars (water/nearmap.js).
export function solidsWithin(x0, z0, x1, z1) {
  build();
  const seen = [new Set(), new Set(), new Set()], out = { discs: [], segs: [], polys: [] };
  for (let i = Math.floor(x0 / B); i <= Math.floor(x1 / B); i++) for (let j = Math.floor(z0 / B); j <= Math.floor(z1 / B); j++) {
    const b = grid.get(key(i, j)); if (!b) continue;
    for (let q = 0; q < b.length; q += 2) {
      const n = b[q + 1]; if (seen[b[q]].has(n)) continue;
      seen[b[q]].add(n);
      if (b[q] === 0) out.discs.push(discs[3 * n], discs[3 * n + 1], discs[3 * n + 2]);
      else if (b[q] === 1) out.segs.push(segs[5 * n], segs[5 * n + 1], segs[5 * n + 2], segs[5 * n + 3], segs[5 * n + 4]);
      else out.polys.push(polys[n]);
    }
  }
  return out;
}
