// Walls of two buildings that lie in the same plane and face the same way: a building mapped twice, or a tower standing flush
// with its own podium. Drawn at one depth they show through each other as a fine hatching, and two shopfronts mix. One of the two
// keeps its place and the other is set back a few centimetres, where the first hides it: the one with the mapped shops stays, then
// one with shopfronts, then the lower (the podium). Where one is wholly covered by the other, up to NEAR in front of it or behind, it
// isn't drawn at all up to the other's top, or it would hide the other's shops and leave their frames standing out of it.
// Drawing only: the walker, the outlines and the model know nothing of it.
import { inFlat } from "./shopwalls.js";

const BACK = 0.04, SAME = 0.03, NEAR = 0.35, CELL = 12;
// The outline's own edges (wallRuns joins those nearly in line, whose planes differ by centimetres).
function edges(b) {
  const out = [];
  for (const ring of b.rings.slice(0, b.n || 1)) for (let i = 0, m = ring.length; i < m; i += 2) {
    const ax = ring[i], ay = ring[i + 1], bx = ring[(i + 2) % m], by = ring[(i + 3) % m], L = Math.hypot(bx - ax, by - ay);
    if (L < 0.3) continue;
    let nx = (by - ay) / L, ny = -(bx - ax) / L;
    if (inFlat((ax + bx) / 2 + nx * 0.05, (ay + by) / 2 + ny * 0.05, ring)) { nx = -nx; ny = -ny; }
    out.push({ ax, ay, bx, by, nx, ny, L });
  }
  return out;
}
let sets = new Map();                                    // building → its walls to change: { nx, nz, c, u0, u1, back, lift }
export const twinState = () => ({ buildings: sets.size, walls: [...sets.values()].reduce((s, l) => s + l.length, 0) });

// top(k): the height its walls are drawn to. fixed(k): drawn by hand elsewhere at its mapped outline, so it can't move. Also marks the
// shopfronts hidden behind another building's wall (`behind`): no frames, signs or light of their own (shopdetail.js, shopfronts.js).
export function findTwins(buildings, runs, { ox, oz, top, fixed }) {
  const grid = new Map(), all = [];
  buildings.forEach((b, k) => {
    if (b.hidden || b.open) return;
    for (const { ax, ay, bx, by, nx, ny: nz, L } of edges(b)) {
      const p = [ax - ox, ay - oz], q = [bx - ox, by - oz], mx = (p[0] + q[0]) / 2, mz = (p[1] + q[1]) / 2, ua = -nz * p[0] + nx * p[1], ub = -nz * q[0] + nx * q[1];
      const run = runs.get(k)?.find(r => { const u = -r.nz * mx + r.nx * mz; return r.nx * nx + r.nz * nz > 0.99 && Math.abs(r.nx * mx + r.nz * mz - r.c) < 0.7 && u > r.u0 && u < r.u1; });
      const e = { k, p, q, nx, nz, c: nx * p[0] + nz * p[1], u0: Math.min(ua, ub), u1: Math.max(ua, ub), L, lo: b.base + (b.mh || 0), hi: top(k), run, by: new Map(), back: 0, lift: -1e9 };
      e.rank = fixed(k) ? 9 : run?.cells.some(c => c.name) ? 2 : run ? 1 : 0;
      all.push(e);
      const seen = new Set();
      for (let t = 0; t <= L + CELL; t += CELL / 2) {
        const s = Math.min(1, t / L), key = Math.floor((p[0] + (q[0] - p[0]) * s) / CELL) + "," + Math.floor((p[1] + (q[1] - p[1]) * s) / CELL);
        if (!seen.has(key)) { seen.add(key); (grid.get(key) || grid.set(key, []).get(key)).push(e); }
      }
    }
  });
  // What each edge b has of other buildings' walls on it, by building: the stretches, measured along b (each edge by its own direction:
  // a degree's turn is metres of u this far from the middle), and how far off its plane.
  for (const list of grid.values()) for (const a of list) for (const b of list) {
    if (a.k === b.k || a.nx * b.nx + a.nz * b.nz < 0.999 || b.by.get(a.k)?.some(x => x.a === a)) continue;
    if (Math.min(a.hi, b.hi) - Math.max(a.lo, b.lo) < 0.3) continue;
    const u = v => -b.nz * v[0] + b.nx * v[1], off = v => v[0] * b.nx + v[1] * b.nz - b.c, s0 = u(a.p), s1 = u(a.q), lo = Math.max(b.u0, Math.min(s0, s1)), hi = Math.min(b.u1, Math.max(s0, s1));
    if (hi - lo < 0.1) continue;
    const at = s => off(a.p) + (off(a.q) - off(a.p)) * (s - s0) / (s1 - s0), d = Math.max(Math.abs(at(lo)), Math.abs(at(hi)));
    if (d < NEAR) (b.by.get(a.k) || b.by.set(a.k, []).get(a.k)).push({ a, lo, hi, d });
  }
  const covered = (e, k) => { const l = e.by.get(k) || []; let to = -1e9, sum = 0; for (const { lo, hi } of [...l].sort((x, y) => x.lo - y.lo)) { if (hi > to) { sum += hi - Math.max(lo, to); to = hi; } } return sum > 0.97 * e.L; };
  const over = (a, b) => a.rank !== b.rank ? a.rank > b.rank : a.hi !== b.hi ? a.hi < b.hi : a.k < b.k;
  sets = new Map();
  for (const b of all) if (b.rank < 9) for (const [k, list] of b.by) {
    const whole = covered(b, k) && list.every(({ a }) => a.lo <= b.lo + 0.5);
    let back = false, gone = true, hi = 1e9;
    for (const { a, lo, hi: to, d } of list) {
      // a stays and b gives way: by their order, or, off each other's plane, because only b is wholly covered.
      const yields = d <= SAME ? over(a, b) : whole && (over(a, b) || !covered(a, b.k));
      if (!yields) { gone = false; continue; }
      if (a.rank === 9) gone = false;                    // how much of its outline is drawn isn't known here
      if (d <= SAME) back = true;
      hi = Math.min(hi, a.hi);
      if (a.lo <= b.lo + 0.5 && a.hi > b.lo + 4 && b.run) for (const c of b.run.cells) { const m = (c.c0 + c.c1) / 2, r = b.run, s = -b.nz * (-r.nz * m + r.nx * r.c) + b.nx * (r.nx * m + r.nz * r.c); if (s > lo && s < to) c.behind = true; }
    }
    if (back) b.back = Math.min(3 * BACK, b.back + BACK);
    if (whole && gone) b.lift = Math.max(b.lift, hi - 0.05);
  }
  for (const e of all) if (e.back || e.lift > e.lo) (sets.get(e.k) || sets.set(e.k, []).get(e.k)).push(e);
}

// How high building k's wall at a point is hidden by another's (−Infinity where it isn't): its bands and fins start above that.
export function hiddenTo(k, nx, nz, x, z) {
  const u = -nz * x + nx * z, e = sets.get(k)?.find(e => e.nx * nx + e.nz * nz > 0.999 && Math.abs(x * e.nx + z * e.nz - e.c) < 0.05 && u > e.u0 && u < e.u1);
  return e ? e.lift : -Infinity;
}

// Building k's walls (and the parapet on them) set back, and gone where another covers them: what lies under `lift` folds up to it.
export function setBack(k, g) {
  const list = sets.get(k); if (!list) return;
  const P = g.attributes.position.array, N = g.attributes.normal.array;
  for (let v = 0; v < P.length; v += 3) {
    if (Math.abs(N[v + 1]) > 0.5) continue;
    const x = P[v], z = P[v + 2];
    for (const e of list) {
      if (N[v] * e.nx + N[v + 2] * e.nz < 0.999 || Math.abs(x * e.nx + z * e.nz - e.c) > 0.02) continue;
      const u = -e.nz * x + e.nx * z; if (u < e.u0 - 0.05 || u > e.u1 + 0.05) continue;
      P[v] = x - e.nx * e.back; P[v + 2] = z - e.nz * e.back; if (P[v + 1] < e.lift) P[v + 1] = e.lift; break;
    }
  }
}
