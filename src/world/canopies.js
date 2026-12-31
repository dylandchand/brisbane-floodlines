// Posts under the open roofs. OpenStreetMap maps a bus station's, a jetty's or a park's roof as an outline with a height and says
// nothing of what holds it up, so each was a slab in the air. Steel posts are put under those that stand on the ground, a guess: at the
// outline's corners and between them, half a metre in (further apart round a station's long roofs, or they make a forest), or behind the kerb where the roof reaches over a road; none on a road, against or
// inside a building (which may well carry the roof), in a doorway or under the tallest, whose heights are less sure. City.js draws them in the city's own mesh; the walker and the people go round them.
import * as THREE from "three/webgpu";
import { groundAt } from "./layout.js";
import { kerbAt } from "./kerb.js";
import { inFlat } from "./shopwalls.js";
import { edgeOf } from "./indoors.js";

export const canopyPosts = [];                   // [x, z, r] in world metres
const SLAB = 0.6, IN = 0.5, GAP = 7, WIDE = 13, LONG = 120, TALLEST = 14.5, LOWEST = 2, SIDES = 8;

// Places along a ring moved IN metres inward (local metres): every real corner, and evenly between them.
function along(ring) {
  const P = []; for (let i = 0; i < ring.length; i += 2) if (!P.length || Math.hypot(ring[i] - P.at(-1)[0], ring[i + 1] - P.at(-1)[1]) > 0.05) P.push([ring[i], ring[i + 1]]);
  if (P.length > 1 && Math.hypot(P[0][0] - P.at(-1)[0], P[0][1] - P.at(-1)[1]) < 0.05) P.pop();
  const n = P.length; if (n < 3) return [];
  const dir = (a, b) => { const L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return [(b[0] - a[0]) / L, (b[1] - a[1]) / L]; };
  const gap = P.reduce((s, p, i) => s + Math.hypot(p[0] - P[(i + 1) % n][0], p[1] - P[(i + 1) % n][1]), 0) > LONG ? WIDE : GAP;
  const at = P.map((p, i) => {
    const u = dir(P[(i + n - 1) % n], p), v = dir(p, P[(i + 1) % n]), turn = Math.abs(Math.atan2(u[0] * v[1] - u[1] * v[0], u[0] * v[0] + u[1] * v[1]));
    return { p, corner: turn > 0.6, u, v };
  });
  // Runs from corner to corner, cut into even lengths of at most `gap`.
  const first = at.findIndex(q => q.corner), start = Math.max(0, first), out = [], walk = [];
  for (let i = 0; i <= n; i++) walk.push(at[(start + i) % n]);
  const put = (x, y, [tx, ty], [sx, sy]) => {      // inward along both edges' normals, whichever side is inside
    for (const s of [1, -1]) { const X = x + s * IN * (-ty - (sx === tx && sy === ty ? 0 : sy)), Y = y + s * IN * (tx + (sx === tx && sy === ty ? 0 : sx)); if (inFlat(X, Y, ring)) { const L = Math.hypot(X - x, Y - y) || 1; out.push([X, Y, (X - x) / L, (Y - y) / L]); return; } }
  };
  let from = 0;
  for (let i = 1; i <= n; i++) if (i === n || walk[i].corner) {
    let L = 0; for (let k = from; k < i; k++) L += Math.hypot(walk[k + 1].p[0] - walk[k].p[0], walk[k + 1].p[1] - walk[k].p[1]);
    if (walk[from].corner || from === 0) put(...walk[from].p, walk[from].u, walk[from].v);
    const parts = Math.ceil(L / gap), each = L / parts; let done = 0, next = each;
    for (let k = from; k < i; k++) {
      const a = walk[k].p, b = walk[k + 1].p, l = Math.hypot(b[0] - a[0], b[1] - a[1]);
      while (next < done + l - 1e-6 && next < L - each / 2) { const t = (next - done) / l, d = dir(a, b); put(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, d, d); next += each; }
      done += l;
    }
    from = i;
  }
  return out;
}

// The posts under open roof b, of all the buildings `bs` (local metres; ox, oz to world): [{ x, z, r, y0, y1 }].
export function postsUnder(b, bs, { ox, oz, vex }) {
  if (!b.open || b.hidden || b.h > TALLEST) return [];
  const y1 = b.base * vex + b.h - SLAB + 0.05, r = b.h > 7 ? 0.16 : 0.1, out = [];
  let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9;
  for (const q of b.rings.slice(0, b.n || 1)) for (let i = 0; i < q.length; i += 2) { x0 = Math.min(x0, q[i]); x1 = Math.max(x1, q[i]); z0 = Math.min(z0, q[i + 1]); z1 = Math.max(z1, q[i + 1]); }
  const near = bs.filter(u => !u.open && !u.hidden && (u.mh || 0) < 2 && u.rings[0].some((v, i, a) => i % 2 === 0 && v > x0 - 40 && v < x1 + 40 && a[i + 1] > z0 - 40 && a[i + 1] < z1 + 40));
  for (const ring of b.rings.slice(0, b.n || 1)) for (const [px, py, ix, iy] of along(ring)) {
    // Where the roof reaches out over a road, the post stands back behind the kerb, at most 4 m in.
    let lx = px, ly = py, x, z, k; for (let s = 0; s <= 4; s += 0.5) { lx = px + ix * s; ly = py + iy * s; x = lx - ox; z = ly - oz; k = kerbAt(x, z); if (k === null || k >= 0.35) break; }
    const y0 = groundAt(x, z); if ((k !== null && k < 0.35) || !inFlat(lx, ly, ring)) continue;
    if (y1 - y0 < LOWEST || out.some(p => Math.hypot(p.x - x, p.z - z) < 2.2)) continue;
    if (near.some(u => u.rings.slice(0, u.n || 1).some(q => inFlat(lx, ly, q) || edgeOf(lx, ly, q) < 0.8) || (u.door && Math.hypot(u.door[0] - lx, u.door[1] - ly) < 1.8))) continue;
    out.push({ x, z, r, y0: y0 - 0.3, y1 });
  }
  return out;
}

// Those posts as one geometry (position, normal, colour), for the city's mesh.
export function postGeometry(posts, col) {
  const pos = [], nor = [], c = [];
  for (const { x, z, r, y0, y1 } of posts) for (let i = 0; i < SIDES; i++) {
    const a = i / SIDES * 2 * Math.PI, b = (i + 1) / SIDES * 2 * Math.PI, A = [Math.cos(a), Math.sin(a)], B = [Math.cos(b), Math.sin(b)];
    for (const [[u, v], y] of [[A, y0], [A, y1], [B, y1], [A, y0], [B, y1], [B, y0]]) { pos.push(x + u * r, y, z + v * r); nor.push(u, 0, v); c.push(col.r, col.g, col.b); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3)); g.setAttribute("color", new THREE.Float32BufferAttribute(c, 3));
  return g;
}
