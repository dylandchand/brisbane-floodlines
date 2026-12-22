// How far it is to whatever stands round the walker: building walls, fences, posts, trunks, kiosks, piers. A square of 96 m in
// 50 cm cells, written again a few milliseconds a frame once the walker has gone 10 m from its middle. What floats is kept off
// things by it and gathers against them (drift.js), and foam runs along the walls (obstacles.js). Cars move, so they aren't in it (drift.js asks vehicles.js).
// It reads the city as drawn; the model's own walls are its 5 m building cells.
import { S } from "../sim/solver.js";
import { city } from "../world/city.js";
import { solidsWithin } from "../camera/solids.js";

export const N = 192, RES = 0.5, SPAN = N * RES, FAR = 3;     // FAR: m; nothing is told apart beyond it
const STEP = 10, BUDGET = 1.2;                                // m gone before the next, ms a frame spent on it
let now = new Float32Array(N * N), next = new Float32Array(N * N), inside = new Uint8Array(N * N);
let walls = new Float32Array(N * N), wallsNext = new Float32Array(N * N);   // the same without posts and trunks (what foam lines run along)
let x0 = NaN, z0 = NaN, key = "", job = null, rings = null, ringsOf = null;
export const nearCorner = { turn: 0 };                        // how many squares have been written

// Building outlines in world metres with their boxes, once per city.
function outlines() {
  const B = city.data?.buildings || null;
  if (ringsOf === B) return rings;
  ringsOf = B; rings = [];
  if (B && city.data.meta) {
    const ox = city.data.meta.width / 2, oz = city.data.meta.height / 2;
    for (const b of B) {
      if (b.open) continue;
      let a0 = Infinity, b0 = Infinity, a1 = -Infinity, b1 = -Infinity;
      const list = b.rings.map(r => { const q = new Float32Array(r.length); for (let k = 0; k < r.length; k += 2) { q[k] = r[k] - ox; q[k + 1] = r[k + 1] - oz; a0 = Math.min(a0, q[k]); a1 = Math.max(a1, q[k]); b0 = Math.min(b0, q[k + 1]); b1 = Math.max(b1, q[k + 1]); } return q; });
      rings.push({ list, a0, b0, a1, b1 });
    }
  }
  return rings;
}
function line(ax, az, bx, bz, hw, X, Z) {
  const reach = FAR + hw, i0 = Math.max(0, Math.floor((Math.min(ax, bx) - reach - X) / RES)), i1 = Math.min(N - 1, Math.ceil((Math.max(ax, bx) + reach - X) / RES));
  const j0 = Math.max(0, Math.floor((Math.min(az, bz) - reach - Z) / RES)), j1 = Math.min(N - 1, Math.ceil((Math.max(az, bz) + reach - Z) / RES));
  const ex = bx - ax, ez = bz - az, L = ex * ex + ez * ez || 1e-9;
  for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
    const px = X + (i + 0.5) * RES - ax, pz = Z + (j + 0.5) * RES - az, t = Math.max(0, Math.min(1, (px * ex + pz * ez) / L)), dx = px - ex * t, dz = pz - ez * t;
    const d = Math.sqrt(dx * dx + dz * dz) - hw, k = j * N + i;
    if (d < next[k]) next[k] = d;
  }
}
// The cells whose middle lies inside the rings (even and odd crossings, so courtyards stay open).
const xs = [];
function fill(list, b0, b1, X, Z) {
  for (let j = Math.max(0, Math.floor((b0 - Z) / RES)); j <= Math.min(N - 1, Math.ceil((b1 - Z) / RES)); j++) {
    const z = Z + (j + 0.5) * RES; xs.length = 0;
    for (const r of list) for (let k = 0, m = r.length - 2; k < r.length; m = k, k += 2) if ((r[k + 1] > z) !== (r[m + 1] > z)) xs.push(r[k] + (r[m] - r[k]) * (z - r[k + 1]) / (r[m + 1] - r[k + 1]));
    xs.sort((a, b) => a - b);
    for (let q = 0; q + 1 < xs.length; q += 2) for (let i = Math.max(0, Math.ceil((xs[q] - X) / RES - 0.5)); i <= Math.min(N - 1, Math.floor((xs[q + 1] - X) / RES - 0.5)); i++) inside[j * N + i] = 1;
  }
}
const edges = (r, X, Z) => { for (let k = 0, m = r.length - 2; k < r.length; m = k, k += 2) line(r[m], r[m + 1], r[k], r[k + 1], 0, X, Z); };
function* write(X, Z) {
  next.fill(FAR); inside.fill(0);
  const X1 = X + SPAN, Z1 = Z + SPAN;
  for (const b of outlines()) {
    if (b.a1 < X - FAR || b.a0 > X1 + FAR || b.b1 < Z - FAR || b.b0 > Z1 + FAR) continue;
    fill(b.list, b.b0, b.b1, X, Z);
    for (const r of b.list) edges(r, X, Z);
    yield;
  }
  const { discs, segs, polys } = solidsWithin(X - 1, Z - 1, X1 + 1, Z1 + 1);
  for (let k = 0; k < segs.length; k += 5) { line(segs[k], segs[k + 1], segs[k + 2], segs[k + 3], segs[k + 4], X, Z); if (k % 50 === 0) yield; }
  for (const r of polys) { let b0 = Infinity, b1 = -Infinity; for (let k = 1; k < r.length; k += 2) { b0 = Math.min(b0, r[k]); b1 = Math.max(b1, r[k]); } fill([r], b0, b1, X, Z); edges(r, X, Z); yield; }
  wallsNext.set(next); yield;
  for (let k = 0; k < discs.length; k += 3) { line(discs[k], discs[k + 1], discs[k], discs[k + 1], discs[k + 2], X, Z); if (k % 60 === 0) yield; }
  for (let k = 0; k < N * N; k++) if (inside[k]) { next[k] = -Math.abs(next[k]); wallsNext[k] = -Math.abs(wallsNext[k]); }
}

// Each frame, at the walker. Returns whether there is a square to read. A first one, or one somewhere else, is finished at once.
export function updateNearmap(x, z) {
  const k = S.scene + "|" + (city.data?.buildings?.length ?? 0);
  if (k !== key) { key = k; x0 = NaN; job = null; }
  if (!job && !(Math.hypot(x - x0 - SPAN / 2, z - z0 - SPAN / 2) < STEP)) {
    const X = Math.round((x - SPAN / 2) / RES) * RES, Z = Math.round((z - SPAN / 2) / RES) * RES;
    job = { X, Z, steps: write(X, Z) };
  }
  if (job) {
    const t = performance.now(), all = !(Math.hypot(x - x0 - SPAN / 2, z - z0 - SPAN / 2) < STEP * 2);
    if (all && Math.hypot(x - job.X - SPAN / 2, z - job.Z - SPAN / 2) > STEP) { job = null; return updateNearmap(x, z); }   // gone from there before it was done
    while (all || performance.now() - t < BUDGET) if (job.steps.next().done) { [now, next] = [next, now]; [walls, wallsNext] = [wallsNext, walls]; x0 = job.X; z0 = job.Z; nearCorner.turn++; job = null; break; }
  }
  return x0 === x0;
}
// How far to the nearest thing at world x, z (m, less than 0 inside it, FAR at most), and which way is away from it.
export const hit = { d: FAR, x: 0, z: 0 };
export function nearest(x, z, wallsOnly = false) {
  const u = (x - x0) / RES - 0.5, v = (z - z0) / RES - 0.5, i = Math.floor(u), j = Math.floor(v);
  if (!(i >= 0 && j >= 0 && i < N - 1 && j < N - 1)) { hit.d = FAR; hit.x = hit.z = 0; return FAR; }
  const m = wallsOnly ? walls : now, f = u - i, g = v - j, k = j * N + i, a = m[k], b = m[k + 1], c = m[k + N], d = m[k + N + 1];
  hit.d = (a * (1 - f) + b * f) * (1 - g) + (c * (1 - f) + d * f) * g;
  hit.x = (b - a) * (1 - g) + (d - c) * g; hit.z = (c - a) * (1 - f) + (d - b) * f;
  const L = Math.sqrt(hit.x * hit.x + hit.z * hit.z) || 1; hit.x /= L; hit.z /= L;
  return hit.d;
}
