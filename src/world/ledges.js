// Walls where one road runs above another, or beside a cutting (roadsides.json, tools/cbd/roadbed.mjs). The ground's points are 2.5 m apart,
// so it can't stand up straight: a wall came out as a slope, with teeth where it ran at a slant. So along each wall the ground's points are
// taken down to its foot (evenground.bin), the wall's own face stands there (edges.js draws it), and the high side is a strip of ground laid
// level with its top, in the ground's own material, as far in as the ground was taken down. `groundAt` (layout.js) gives the strip's height,
// so the walker, the cars, the paint and the trees stand on it. The walls are worked out from the ground's shape, not surveyed.
// A car park's ramp (`ramps`, tools/cbd/ramps.mjs) brings its own: the ground beside it as strips, its floor as one more that the ground's mesh
// leaves to edges.js, its walls and its front.
// A tunnel's front (`mouths`) is one more such wall, with its openings and the dark room behind them (edges.js: mouthGeometry), and the hill laid over it.
import * as THREE from "three/webgpu";
import { S } from "../sim/solver.js";
import { W, ledges } from "./layout.js";
import { MIRROR_SKIP } from "../render/engine.js";

const EDGE = 0.18;                       // m the strip reaches past the wall's line, under its coping
const COLS = 8;                          // numbers a point: x, y, foot, top, width in, and the strip's height a third in, two thirds in, at its end
let strips = null, mesh = null;          // strips: [{ a, b, q }], a and b points of a wall ({ x, z, w, nx, nz, h: four heights }), q the corners; and by 8 m squares
const key = (i, j) => i * 4096 + j, SQ = 512, squares = new Array(SQ * SQ).fill(null);   // (8 m squares, 2 km either way: asked at every look at the ground, so a plain list)

// The data's walls and rails, put among the mapped ones (edges.json), so that the walker, the people and the drifting things keep clear of
// them, and the strips. → nothing; call before anything is built on the ground, once the ground is in.
export function setRoadsides(R, edges, meta, doors) {
  strips = null; squares.fill(null); ledges.at = null; ledges.mouths = []; ledges.ramps = []; ledges.doors = []; if (!R || !edges || !meta) return;
  const C = doors?.carparks || []; for (let k = 0; k < C.length; k += 5) ledges.doors.push([C[k] - meta.width / 2, C[k + 1] - meta.height / 2, C[k + 2], C[k + 3], C[k + 4] / 2]);
  const ox = meta.width / 2, oz = meta.height / 2; strips = [];
  if (!edges.sided) {                                                       // (the data stays between scenes)
    edges.sided = true; edges.walls ||= []; edges.fences ||= [];
    // A mapped retaining wall or guard rail gives way where one of these stands for the same step: its line is a few metres out, its height a guess at the drop.
    const near = new Set(); for (const w of [...R.walls, ...(R.mouths || []), ...(R.ramps || []).flatMap(r => r.strips)]) for (let k = 0; k + COLS < w.p.length; k += COLS) for (let t = 0; t < 1; t += 0.25) { const x = w.p[k] + (w.p[k + COLS] - w.p[k]) * t, z = w.p[k + 1] + (w.p[k + COLS + 1] - w.p[k + 1]) * t; for (let a = -3; a <= 3; a++) for (let b = -3; b <= 3; b++) if (a * a + b * b <= 9) near.add(key(Math.floor(x) + a, Math.floor(z) + b)); }
    edges.walls = edges.walls.flatMap(w => {
      if (w.k !== 2 && w.k !== 4) return [w];
      const parts = []; let p = [];
      for (let k = 0; k < w.p.length; k += 3) if (near.has(key(Math.floor(w.p[k]), Math.floor(w.p[k + 1])))) { if (p.length > 3) parts.push(p); p = []; } else p.push(w.p[k], w.p[k + 1], w.p[k + 2]);
      if (p.length === w.p.length) return [w]; if (p.length > 3) parts.push(p); return parts.map(q => ({ ...w, p: q }));
    });
    // None of them, nor a mapped fence, goes on through a tunnel's front or the hill laid over its opening.
    const held = (x, z, deep) => (R.mouths || []).some(m => { const u = (x - m.x) * m.d[0] + (z - m.y) * m.d[1], v = (z - m.y) * m.d[0] - (x - m.x) * m.d[1]; return u > -1.5 && u < deep && Math.abs(v) < Math.hypot(m.p.at(-COLS) - m.p[0], m.p.at(1 - COLS) - m.p[1]) / 2 - 0.3; }) || (R.ramps || []).some(r => rampOff(r, x, z) < 0.4);
    const clear = (p, st, deep) => { const o = []; let q = []; for (let k = 0; k <= p.length; k += st) if (k < p.length && !held(p[k], p[k + 1], deep)) q.push(...p.slice(k, k + st)); else { if (q.length > st) o.push(q); q = []; } return o; };
    edges.walls = edges.walls.flatMap(w => clear(w.p, 3, w.k === 2 || w.k === 4 ? 15 : 4).map(p => ({ ...w, p })));
    edges.fences = edges.fences.flatMap(f => f.y ? [f] : clear(f.p, 2, 4).map(p => ({ ...f, p })));
    for (const w of R.walls) {
      const p = [], q = [], line = [], y = []; let most = 0;
      for (let k = 0; k < w.p.length; k += COLS) { const [x, z, foot, top] = w.p.slice(k, k + 4); most = Math.max(most, top - foot); p.push(x, z, top - foot); q.push(foot, top); line.push(x, z); y.push(top + 0.1); }
      edges.walls.push({ k: 2, t: 0.36, m: most > 2.6 ? 2 : 1, s: w.s, p, q, up: w.r === 1 ? 0.85 : 0.1 });
      if (w.r === 2) edges.fences.push({ s: 1, h: 1.1, p: line, y });
    }
    for (const m of R.mouths || []) {
      const p = [], line = [], y = []; for (let k = 0; k < m.p.length; k += COLS) { const [x, z, foot, top] = m.p.slice(k, k + 4); p.push(x, z, top - foot); if (top - m.foot > 1.2) { line.push(x, z); y.push(top + 0.24); } }
      edges.walls.push({ k: 5, t: 0.5, m: 1, s: 1, p, mouth: m }); if (line.length > 2) edges.fences.push({ s: 1, h: 1.1, p: line, y });
    }
    for (const r of R.ramps || []) {
      for (const w of r.walls) {
        const p = [], q = [], line = [], y = []; for (let k = 0; k < w.p.length; k += 4) { const [x, z, foot, top] = w.p.slice(k, k + 4); p.push(x, z, top - foot); q.push(foot, top); line.push(x, z); y.push(top + 0.16); }
        edges.walls.push({ k: 2, t: 0.4, m: 1, s: w.s, p, q, up: 0.16 });      // (over twice EDGE thick: the strip's edge stays inside it)
        if (w.rail) edges.fences.push({ s: 1, h: 1, p: line, y });
      }
      const [dx, dz] = r.d, e = r.e + 0.15, up = r.house ? 0 : 1; edges.walls.push({ k: 6, t: 0.4, m: 1, s: 1, ramp: r, p: [r.x + dz * e, r.y - dx * e, r.brow - r.foot + up, r.x - dz * e, r.y + dx * e, r.brow - r.foot + up] });
    }
    edges.ramps = R.ramps || [];
    for (const r of R.rails) { const p = []; for (let k = 0; k < r.p.length; k += 2) p.push(r.p[k], r.p[k + 1], 0.75); edges.walls.push({ k: 4, t: 0.08, m: 1, s: 1, p }); }
  }
  for (const w of [...R.walls, ...(R.mouths || []).map(m => ({ p: m.p, s: 1 }))]) {
    const n = w.p.length / COLS, at = k => { const v = w.p.slice(COLS * k, COLS * k + COLS); return { x: v[0] - ox, z: v[1] - oz, w: v[4], h: [v[3], v[5], v[6], v[7]] }; }, P = Array.from({ length: n }, (_, k) => at(k));
    // In from the wall, at each point: square to the line there. s +1 has the low side on its right, which is +n (z south).
    P.forEach((p, k) => { const a = P[Math.max(0, k - 1)], b = P[Math.min(n - 1, k + 1)], l = Math.hypot(b.x - a.x, b.z - a.z) || 1; p.nx = (b.z - a.z) / l * w.s; p.nz = -(b.x - a.x) / l * w.s; });
    for (let k = 0; k + 1 < n; k++) { const a = P[k], b = P[k + 1]; if (a.w <= 0 && b.w <= 0) continue; strips.push({ a, b }); }
  }
  for (const r of R.ramps || []) {
    for (const w of r.strips) { const P = []; for (let k = 0; k < w.p.length; k += COLS) { const v = w.p.slice(k, k + COLS); P.push({ x: v[0] - ox, z: v[1] - oz, w: v[4], h: [v[3], v[5], v[6], v[7]] }); }
      P.forEach((p, k) => { const a = P[Math.max(0, k - 1)], b = P[Math.min(P.length - 1, k + 1)], l = Math.hypot(b.x - a.x, b.z - a.z) || 1; p.nx = (b.z - a.z) / l * w.s; p.nz = -(b.x - a.x) / l * w.s; }); for (let k = 0; k + 1 < P.length; k++) strips.push({ a: P[k], b: P[k + 1] }); }
    // (The floor: from its left edge across to its right.)
    const [dx, dz] = r.d, P = []; for (let k = 0; k < r.floor.length; k += 4) { const [u, a, m, b] = r.floor.slice(k, k + 4); P.push({ x: r.x - ox + dx * u + dz * r.e, z: r.y - oz + dz * u - dx * r.e, w: 2 * r.e, nx: -dz, nz: dx, h: [a, a + (m - a) * 2 / 3, m + (b - m) / 3, b] }); }
    for (let k = 0; k + 1 < P.length; k++) strips.push({ a: P[k], b: P[k + 1], own: r.floor[4 * k] > -r.len - 0.01 });      // (the level street before it stays the ground's)
  }
  for (const s of strips) {
    const X = [], Z = []; for (const p of [s.a, s.b]) for (const u of [-EDGE, p.w]) { X.push(p.x + p.nx * u); Z.push(p.z + p.nz * u); }
    s.q = [0, 2, 3, 1].flatMap(k => [X[k], Z[k]]);                          // outer a, outer b, inner b, inner a
    for (let i = Math.floor(Math.min(...X) / 8); i <= Math.floor(Math.max(...X) / 8); i++) for (let j = Math.floor(Math.min(...Z) / 8); j <= Math.floor(Math.max(...Z) / 8); j++) if (Math.abs(i) < SQ / 2 && Math.abs(j) < SQ / 2) (squares[(i + SQ / 2) * SQ + j + SQ / 2] ||= []).push(s);
  }
  ledges.ramps = (R.ramps || []).map(r => ({ ...r, x: r.x - ox, z: r.y - oz, bank: !r.floor.length }));
  ledges.at = stripAt; ledges.mouths = (R.mouths || []).map(({ x, y, d, p, o, foot }) => ({ x, y, d, f: foot, o: o.at(-1)[1], e: Math.hypot(p.at(-COLS) - p[0], p.at(1 - COLS) - p[1]) / 2 }));
}
// How far a mapped place (local metres) lies outside a ramp's cut, m; negative inside.
export const rampOff = (r, x, y) => { const dx = x - r.x, dy = y - r.y, u = dx * r.d[0] + dy * r.d[1], a = Math.max(u - 0.3, -r.len - u), b = Math.abs(dy * r.d[0] - dx * r.d[1]) - r.e; return a > 0 && b > 0 ? Math.hypot(a, b) : Math.max(a, b); };
// What the maps have standing in a ramp's cut is left out, before anything is built: benches and planters, pits and covers. (A parking sign steps aside:
// other lists count the posts. Trees: props.js.)
export function clearRamps(R, footpath, pits, doors, kit) {
  // (Nor does a café put its tables in front of an entrance in a wall.)
  const C = doors?.carparks || [], before = (x, y) => { for (let k = 0; k < C.length; k += 5) { const dx = x - C[k], dy = y - C[k + 1], u = dx * C[k + 2] + dy * C[k + 3]; if (u > -1 && u < 9 && Math.abs(dy * C[k + 2] - dx * C[k + 3]) < C[k + 4] / 2 + 1.5) return true; } return false; };
  if (footpath?.plaza) footpath.plaza = footpath.plaza.filter(q => !before(q[1], q[2])); if (footpath?.furniture) footpath.furniture = footpath.furniture.filter(q => !before(q[0], q[1]));
  const ramps = (R?.ramps || []).filter(r => r.floor.length), in_ = (x, y) => ramps.some(r => rampOff(r, x, y) < 0.3), keep = (v, n) => { const o = []; for (let k = 0; k + n <= v.length; k += n) if (!in_(v[k], v[k + 1])) o.push(...v.slice(k, k + n)); return o; };
  if (!ramps.length) return; if (footpath?.plaza) footpath.plaza = footpath.plaza.filter(q => !ramps.some(r => rampOff(r, q[1], q[2]) < 1.7)); if (pits?.kerb) pits.kerb = keep(pits.kerb, 8); if (pits?.field) pits.field = keep(pits.field, 7);
  if (kit?.items) { const o = []; for (let k = 0; k < kit.items.length; k += 5) if (!ramps.some(r => rampOff(r, kit.items[k + 1], kit.items[k + 2]) < 0.9)) o.push(...kit.items.slice(k, k + 5)); kit.items = o; }
  for (const s of footpath?.psigns || []) for (const r of ramps) if (rampOff(r, s[0], s[1]) < 0.3) { const v = (s[1] - r.y) * r.d[0] - (s[0] - r.x) * r.d[1], by = (v < 0 ? -1 : 1) * (r.e + 0.7) - v; s[0] -= r.d[1] * by; s[1] += r.d[0] * by; }
}
// The highest strip over a place, m as drawn, or null.
function stripAt(x, z) {
  if (S.scene !== "cbd") return null;
  const i = Math.floor(x / 8) + SQ / 2, j = Math.floor(z / 8) + SQ / 2; if (i < 0 || j < 0 || i >= SQ || j >= SQ) return null;
  const l = squares[i * SQ + j]; if (l === null) return null;
  let best = null;
  for (const s of l) {
    const { a, b, q } = s; let on = true, side = 0;
    for (let k = 0, m = 6; k < 8; m = k, k += 2) { const c = (q[k] - q[m]) * (z - q[m + 1]) - (q[k + 1] - q[m + 1]) * (x - q[m]); if (Math.abs(c) < 1e-6) continue; if (side && c > 0 !== side > 0) { on = false; break; } side = c; }
    if (!on) continue;
    const ex = b.x - a.x, ez = b.z - a.z, t = Math.max(0, Math.min(1, ((x - a.x) * ex + (z - a.z) * ez) / (ex * ex + ez * ez || 1))), nx = a.nx + (b.nx - a.nx) * t, nz = a.nz + (b.nz - a.nz) * t, w = a.w + (b.w - a.w) * t;
    const u = Math.max(0, Math.min(1, ((x - a.x - ex * t) * nx + (z - a.z - ez * t) * nz) / (w || 1))), r = Math.min(2, Math.floor(u * 3)), v = u * 3 - r, ha = a.h[r] + (a.h[r + 1] - a.h[r]) * v, hb = b.h[r] + (b.h[r + 1] - b.h[r]) * v;
    const y = ha + (hb - ha) * t; if (best === null || y > best) best = y;
  }
  return best === null ? null : best * W.vex;
}
// The strips as one mesh, in the ground's material (`ground`: the whole ground's mesh, whose material is swapped as its maps come in).
export function buildLedges(scene, ground) {
  if (mesh) { scene.remove(mesh); mesh.geometry.dispose(); mesh = null; }
  if (S.scene !== "cbd" || !strips?.length) return;
  const pos = [], ROWS = 3, v = W.vex;
  for (const s of strips) {
    if (s.own) continue;
    const { a, b, q } = s, row = r => { const u = r / ROWS, h0 = a.h[r] * v, h1 = b.h[r] * v; return [[q[0] + (q[6] - q[0]) * u, h0, q[1] + (q[7] - q[1]) * u], [q[2] + (q[4] - q[2]) * u, h1, q[3] + (q[5] - q[3]) * u]]; };
    for (let r = 0; r < ROWS; r++) {
      const [A, B] = row(r), [D, C] = row(r + 1), up = (C[0] - A[0]) * (B[2] - A[2]) - (B[0] - A[0]) * (C[2] - A[2]);
      up < 0 ? pos.push(...A, ...C, ...B, ...A, ...D, ...C) : pos.push(...A, ...B, ...C, ...A, ...C, ...D);   // (facing up)
    }
  }
  const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); g.computeVertexNormals();
  mesh = new THREE.Mesh(g); mesh.name = "ledges"; mesh.receiveShadow = true; mesh.layers.set(MIRROR_SKIP);
  Object.defineProperty(mesh, "material", { get: () => ground.material, set() {}, configurable: true });
  scene.add(mesh);
}
