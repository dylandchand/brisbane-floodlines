// The kerb as a step. The ground is the model's 5 m cells, so road and footpath lay at one height and the kerb was
// a painted line, with the LiDAR's real 15 cm step smeared into a soft ridge beside it. Near the viewer (walking,
// or the map camera within 400 m), a skin of 1 m triangles lies 15 cm over the ground wherever the street layout
// (streets.webp R: distance behind the kerb line) is positive, clipped exactly at the kerb line, with a vertical
// kerb face down to the road. It uses the ground's own material (world-position based), so it is painted the
// same. Kerb ramps (OSM kerb=lowered or flush, and both ends of every marked crossing) slope down to the road.
// The rise fades out between 6 and 11 m behind the kerb, so parks and plazas far from a road keep the ground,
// and toward the skin's edge. `standAt` is the drawn surface a thing stands on: props, the walker and the paint
// use it. Scenery: the model doesn't see the kerb.
import * as THREE from "three/webgpu";
import { textureLoad, ivec2, vec2, uniform, clamp, floor, mix, float } from "three/tsl";
import { S, KIND } from "../sim/solver.js";
import { groundAt, cellAt } from "./layout.js";

export const KERB = 0.15;
const R = 140, MOVE = 30, FAR = 400;      // m: skin half-width, rebuild when the focus moves this far, map range
let F = null;                                // { r, b, W, H, ramps: Map bucket → [x, z, tx, tz] }
// The rise as drawn round the focus, for the water (surface.js): shallow water on the footpath is drawn over the
// raised skin, not under it. One float per 1 m grid point of the skin; uRise = (x, z of point 0, points a side, on).
const N = 2 * R + 1;
const riseTex = new THREE.DataTexture(new Float32Array(N * N), N, N, THREE.RedFormat, THREE.FloatType);
riseTex.magFilter = riseTex.minFilter = THREE.NearestFilter;
riseTex.needsUpdate = true;
const uRise = uniform(new THREE.Vector4(0, 0, N, 0));
// TSL: the footpath's rise (m) at world xz, bilinear between grid points; 0 off the skin or with none built.
export function riseNode(xz) {
  const g = clamp(xz.sub(vec2(uRise.x, uRise.y)), vec2(0), vec2(N - 1)), g0 = floor(g), f = g.sub(g0), g1 = g0.add(1).min(N - 1);
  const ld = q => textureLoad(riseTex, ivec2(q)).x;
  const inside = xz.x.greaterThan(uRise.x).and(xz.y.greaterThan(uRise.y)).and(xz.x.lessThan(uRise.x.add(N - 1))).and(xz.y.lessThan(uRise.y.add(N - 1)));
  return mix(mix(ld(g0), ld(vec2(g1.x, g0.y)), f.x), mix(ld(vec2(g0.x, g1.y)), ld(g1), f.x), f.y).mul(uRise.w).mul(inside.select(float(1), float(0)));
}
let skin = null, face = null, last = null, lastAt = 0, mat = null, matOf = null;

// streets.webp decoded on the main thread (fetchCbd), plus the ramps from footpath.json and features.json.
export function setKerbData(field, footpath, features, meta) {
  F = null;
  if (!field || !meta) return;
  const { width: Wd, height: Hd } = meta, ramps = new Map();
  const add = (lx, ly, tx, tz) => {
    const x = lx - Wd / 2, z = ly - Hd / 2, k = Math.floor(x / 8) * 4096 + Math.floor(z / 8);
    (ramps.get(k) || ramps.set(k, []).get(k)).push([x, z, tx, tz]);
  };
  for (const [lx, ly, ux, uy] of footpath?.ramps || []) add(lx, ly, -uy, ux);
  for (const [lx, ly, dx, dy, k, kind] of features?.crossings || []) {
    if (!kind) continue;
    const L = Math.hypot(dx, dy) || 1, tx = dx / L, ty = dy / L;
    for (const s of [-1, 1]) add(lx - ty * s * k / 2, ly + tx * s * k / 2, tx, ty);
  }
  F = { ...field, W: Wd, H: Hd, ramps };
}

// Distance behind the kerb line (m; negative on the carriageway), bilinear between the 1 m texels as the GPU does.
function kerbDist(x, z) {
  const u = x + F.W / 2 - 0.5, v = z + F.H / 2 - 0.5, i = Math.max(0, Math.min(F.W - 2, Math.floor(u))), j = Math.max(0, Math.min(F.H - 2, Math.floor(v)));
  const fx = Math.max(0, Math.min(1, u - i)), fy = Math.max(0, Math.min(1, v - j)), p = j * F.W + i, r = F.r;
  const a = r[p] + (r[p + 1] - r[p]) * fx, b = r[p + F.W] + (r[p + F.W + 1] - r[p + F.W]) * fx;
  return (a + (b - a) * fy) / 255 * 16 - 4;
}
const ss = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
// How much of the full rise stands at (x, z), d behind the kerb: the fade far from the road, rails, the river,
// and the ramps (a 1.2 m wide flat-bottomed ramp rising over 1.5 m, its sides flared over 0.6 m).
function riseAt(x, z, d) {
  if (d <= 0) return 0;
  const p = Math.floor(z + F.H / 2) * F.W + Math.floor(x + F.W / 2);
  if (!(F.b[p] > 20)) return 0;                                    // railway corridors (and off the tile)
  const c = cellAt(x, z); if (c >= 0 && S.kind[c] === KIND.CHANNEL) return 0;
  let f = 1 - ss(6, 11, d);
  if (d < 1.6) {
    const bx = Math.floor(x / 8), bz = Math.floor(z / 8);
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (const [rx, rz, tx, tz] of F.ramps.get((bx + a) * 4096 + bz + b) || []) {
      const along = Math.abs((x - rx) * tx + (z - rz) * tz), off = Math.hypot(x - rx, z - rz);
      if (off > 3) continue;
      const core = 1 - ss(0.6, 1.2, along);
      f = Math.min(f, 1 - core + core * Math.min(1, d / 1.5));
    }
  }
  return f;
}
// Distance behind the kerb line at a world point (negative on the road), or null without the street layout.
export const kerbAt = (x, z) => (F && S.scene === "cbd" ? kerbDist(x, z) : null);
export const raiseAt = (x, z) => (F && S.scene === "cbd" ? KERB * riseAt(x, z, kerbDist(x, z)) : 0);
export const standAt = (x, z) => groundAt(x, z) + raiseAt(x, z);

// ---------- the skin and the kerb face, rebuilt round the focus ----------
function build(scene, cx, cz) {
  drop(scene);
  const ci = Math.round(cx + F.W / 2 - 0.5), cj = Math.round(cz + F.H / 2 - 0.5), n = 2 * R + 1;
  const X = new Float32Array(n * n), Z = new Float32Array(n * n), D = new Float32Array(n * n), Y = new Float32Array(n * n), G = new Float32Array(n * n);
  const E = new Float32Array(n * n), DR = new Float32Array(n * n);
  for (let b = 0; b < n; b++) for (let a = 0; a < n; a++) {
    const i = ci - R + a, j = cj - R + b, k = b * n + a, x = i + 0.5 - F.W / 2, z = j + 0.5 - F.H / 2;
    X[k] = x; Z[k] = z;
    if (i < 0 || j < 0 || i >= F.W || j >= F.H) { D[k] = -1; continue; }
    const d = F.r[j * F.W + i] / 255 * 16 - 4, edge = 1 - ss(R - 30, R - 2, Math.max(Math.abs(a - R), Math.abs(b - R)));
    D[k] = d < 10.8 ? d : 10.8 - d;                             // inside where 0 < d < 10.8
    G[k] = groundAt(x, z); E[k] = edge; DR[k] = d;
    Y[k] = G[k] + KERB * riseAt(x, z, d) * edge;
  }
  const rd = riseTex.image.data;
  for (let k = 0; k < n * n; k++) rd[k] = D[k] > 0 ? Y[k] - G[k] : 0;
  riseTex.needsUpdate = true;
  uRise.value.set(X[0], Z[0], n, 1);
  const top = [], wall = [];
  const v = k => [X[k], Y[k], Z[k], D[k], G[k], E[k], DR[k]];
  // A point on the cut: on the kerb line it takes the full rise there (the step), not a blend of its neighbours'
  // heights, which made the footpath slope up over its first metre; on the far cut it has none left.
  const lerp = (p, q) => {
    const t = p[3] / (p[3] - q[3]), c = p.map((s, m) => s + (q[m] - s) * t);
    c[3] = 0; c[4] = groundAt(c[0], c[2]);
    c[1] = c[4] + KERB * riseAt(c[0], c[2], c[6] < 5 ? 1e-3 : 10.8) * c[5];
    return c;
  };
  const tri = (p, q, r) => {
    const ins = [p, q, r].map(w => w[3] > 0);
    if (!ins[0] && !ins[1] && !ins[2]) return;
    if (ins[0] && ins[1] && ins[2]) { top.push(p, q, r); return; }
    // Clip at the contour; it is the kerb line where d crosses 0 near the road (not the far fade at 10.8).
    const poly = [], cut = [];
    for (let m = 0; m < 3; m++) {
      const s = [p, q, r][m], e = [p, q, r][(m + 1) % 3], si = ins[m], ei = ins[(m + 1) % 3];
      if (si) poly.push(s);
      if (si !== ei) { const c = lerp(s, e); poly.push(c); cut.push(c); }
    }
    for (let m = 1; m + 1 < poly.length; m++) top.push(poly[0], poly[m], poly[m + 1]);
    // A face where the cut stands up (the far cut at 10.8 m has no rise left, so it gets none).
    if (cut.length === 2 && (cut[0][1] - cut[0][4] > 0.01 || cut[1][1] - cut[1][4] > 0.01)) wall.push(cut[0], cut[1]);
  };
  for (let b = 0; b < n - 1; b++) for (let a = 0; a < n - 1; a++) {
    const k = b * n + a;
    if (D[k] <= 0 && D[k + 1] <= 0 && D[k + n] <= 0 && D[k + n + 1] <= 0) continue;
    const p = v(k), q = v(k + 1), r = v(k + n), s = v(k + n + 1);
    tri(p, r, q); tri(q, r, s);
  }
  if (!top.length) return;
  // Smooth normals from the ground's slope (over 2 m, near the ground mesh's own 2.5 m spacing), so the skin
  // shades as the ground beside it does (per-triangle normals showed every 1 m triangle as a facet).
  const pos = new Float32Array(top.length * 3), nor = new Float32Array(top.length * 3), x0 = X[0], z0 = Z[0];
  const at = (a, b) => G[Math.max(0, Math.min(n - 1, b)) * n + Math.max(0, Math.min(n - 1, a))];
  top.forEach((w, m) => {
    pos[3 * m] = w[0]; pos[3 * m + 1] = w[1]; pos[3 * m + 2] = w[2];
    const a = Math.round(w[0] - x0), b = Math.round(w[2] - z0);           // nearest grid point; slope over ±1 m
    const gx = (at(a + 1, b) - at(a - 1, b)) / 2, gz = (at(a, b + 1) - at(a, b - 1)) / 2, l = Math.hypot(gx, 1, gz);
    nor[3 * m] = -gx / l; nor[3 * m + 1] = 1 / l; nor[3 * m + 2] = -gz / l;
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  g.setAttribute("normal", new THREE.BufferAttribute(nor, 3));
  skin = new THREE.Mesh(g, mat);
  skin.receiveShadow = true;
  scene.add(skin);
  if (wall.length) {
    const wp = [];
    for (let m = 0; m < wall.length; m += 2) {
      const [a, b] = [wall[m], wall[m + 1]], ga = a[4] - 0.04, gb = b[4] - 0.04;
      wp.push(a[0], a[1], a[2], a[0], ga, a[2], b[0], b[1], b[2], b[0], b[1], b[2], a[0], ga, a[2], b[0], gb, b[2]);
    }
    const fg = new THREE.BufferGeometry();
    fg.setAttribute("position", new THREE.Float32BufferAttribute(wp, 3));
    fg.computeVertexNormals();
    face = new THREE.Mesh(fg, faceMat ||= new THREE.MeshStandardNodeMaterial({ color: 0xbbb6aa, roughness: 0.9, side: THREE.DoubleSide }));
    face.receiveShadow = true;
    scene.add(face);
  }
}
let faceMat = null;
function drop(scene) {
  uRise.value.w = 0;
  for (const m of [skin, face]) if (m) { scene.remove(m); m.geometry.dispose(); }
  skin = face = null;
}

// Every frame: focus (x, z) or null; ground, the ground mesh (its material is shared, with a depth offset so
// the skin wins where its rise fades to nothing).
export function updateKerb(scene, ground, focus) {
  if (!F || S.scene !== "cbd" || !ground || !focus) { if (skin || face) drop(scene); last = null; return; }
  if (matOf !== ground.material) {
    mat?.dispose(); matOf = ground.material;
    mat = ground.material.clone();
    mat.polygonOffset = true; mat.polygonOffsetFactor = -1; mat.polygonOffsetUnits = -4;
    if (skin) skin.material = mat;
  }
  const now = performance.now();
  if (last && Math.hypot(focus.x - last.x, focus.z - last.z) < MOVE) return;
  if (last && now - lastAt < 500) return;
  last = { x: focus.x, z: focus.z }; lastAt = now;
  build(scene, focus.x, focus.z);
}
export function resetKerb(scene) { drop(scene); last = null; }
export const KERB_RANGE = FAR;
