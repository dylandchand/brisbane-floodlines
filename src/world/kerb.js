// The kerb as a step. The ground is the model's 5 m cells, so road and footpath lay at one height and the kerb was
// a painted line, with the LiDAR's real 15 cm step smeared into a soft ridge beside it. Near the viewer (walking,
// or the map camera within 400 m), a skin of 1 m triangles lies 15 cm over the ground wherever the street layout
// (streets.webp R: distance behind the kerb line) is positive, clipped exactly at the kerb line, with a vertical
// kerb face down to the road. It uses the ground's own material (world-position based), so it is painted the
// same. Kerb ramps (OSM kerb=lowered or flush, and both ends of every marked crossing) slope down to the road, and so
// do driveway crossovers (kerbside.json: where driveways and car park entrances cross the kerb), wider and shorter.
// The rise fades out between 6 and 11 m behind the kerb, so parks and plazas far from a road keep the ground,
// and toward the skin's edge. `standAt` is the drawn surface a thing stands on: props, the walker and the paint
// use it. Scenery: the model doesn't see the kerb.
import * as THREE from "three/webgpu";
import { textureLoad, ivec2, vec2, uniform, clamp, floor, mix, float, smoothstep } from "three/tsl";
import { S, KIND } from "../sim/solver.js";
import { W, groundAt, skinGround, cellAt, ledges, inRamp, outOfRamp } from "./layout.js";
import { sendFirst } from "../render/upload.js";
import { MIRROR_SKIP } from "../render/engine.js";
import { depthAt } from "../water/field.js";
import { wantWear } from "./wearmaps.js";
import { kerbFace } from "./roadpaint.js";

export const KERB = 0.15;
const SPAN = 0.8;                          // m of height across one metre: more is a wall, not a footpath
const R = 140, MOVE = 30, FAR = 400;      // m: skin half-width, rebuild when the focus moves this far, map range
let F = null;                                // { r, b, W, H, ramps: Map bucket → [x, z, tx, tz] }
// The rise as drawn round the focus, for the water (surface.js): shallow water on the footpath is drawn over the
// raised skin, not under it. Per 1 m grid point of the skin: R the rise; on the road within REACH m of the kerb, R the rise of
// the footpath beside it and G, B the way there (m, to a point STAND m behind the kerb). uRise = (x, z of point 0, points a side, on).
// The road's part is because the water lifts only at its own corners, 2.5 m apart: with none lifted on the road side, its
// triangles sloped down across the footpath's edge and dipped under the skin, and a puddle there was cut off in straight,
// jagged edges. Lifted only where the footpath there is wet, or water in the channel would climb the kerb.
const N = 2 * R + 1, REACH = 3.8, STAND = 1.2;
const riseTex = new THREE.DataTexture(new Float32Array(N * N * 4), N, N, THREE.RGBAFormat, THREE.FloatType);
riseTex.magFilter = riseTex.minFilter = THREE.NearestFilter;
riseTex.needsUpdate = true;
const uRise = uniform(new THREE.Vector4(0, 0, N, 0));
// TSL: the footpath's rise (m) at world xz, bilinear between grid points; 0 off the skin or with none built.
export function riseNode(xz) {
  const g = clamp(xz.sub(vec2(uRise.x, uRise.y)), vec2(0), vec2(N - 1)), g0 = floor(g), f = g.sub(g0), g1 = g0.add(1).min(N - 1);
  const to = textureLoad(riseTex, ivec2(clamp(floor(g.add(0.5)), vec2(0), vec2(N - 1)))).yz, off = to.dot(to).greaterThan(1e-4);
  const ld = q => textureLoad(riseTex, ivec2(q)).x, wet = off.select(smoothstep(0.0, 0.02, depthAt(xz.add(to))), float(1));
  const inside = xz.x.greaterThan(uRise.x).and(xz.y.greaterThan(uRise.y)).and(xz.x.lessThan(uRise.x.add(N - 1))).and(xz.y.lessThan(uRise.y.add(N - 1)));
  return mix(mix(ld(g0), ld(vec2(g1.x, g0.y)), f.x), mix(ld(vec2(g0.x, g1.y)), ld(g1), f.x), f.y).mul(wet).mul(uRise.w).mul(inside.select(float(1), float(0)));
}
let skin = null, face = null, last = null, lastAt = 0, mat = null, matOf = null;

// streets.webp decoded on the main thread (fetchCbd), plus the ramps from footpath.json and features.json.
export function setKerbData(field, footpath, features, meta, kerbside) {
  F = null;
  if (!field || !meta) return;
  const { width: Wd, height: Hd } = meta, ramps = new Map();
  // A ramp: centre on the kerb line, (tx, tz) along the kerb, its flat bottom hw either side of the centre, rising
  // to the footpath over `run` m behind the kerb.
  const add = (lx, ly, tx, tz, hw = 0.6, run = 1.5) => {
    const x = lx - Wd / 2, z = ly - Hd / 2, k = Math.floor(x / 8) * 4096 + Math.floor(z / 8);
    (ramps.get(k) || ramps.set(k, []).get(k)).push([x, z, tx, tz, hw, run]);
  };
  const X = kerbside?.cross || [];
  for (let i = 0; i < X.length; i += 5) add(X[i], X[i + 1], X[i + 2], X[i + 3], X[i + 4], 0.9);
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
// and the ramps (a kerb ramp 1.2 m wide and flat-bottomed, rising over 1.5 m, its sides flared over 0.6 m; driveway
// crossovers as wide as the driveway, rising over 0.9 m).
function riseAt(x, z, d) {
  if (d <= 0) return 0;
  const p = Math.floor(z + F.H / 2) * F.W + Math.floor(x + F.W / 2);
  if (!(F.b[p] > 20)) return 0;                                    // railway corridors (and off the tile)
  if (ledges.ramps.length && inRamp(x, z) < 0) return 0;            // a car park's ramp has its own floor
  const c = cellAt(x, z); if (c >= 0 && S.kind[c] === KIND.CHANNEL) return 0;
  let f = 1 - ss(6, 11, d);
  if (d < 1.6) {
    const bx = Math.floor(x / 8), bz = Math.floor(z / 8);
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (const [rx, rz, tx, tz, hw, run] of F.ramps.get((bx + a) * 4096 + bz + b) || []) {
      const along = Math.abs((x - rx) * tx + (z - rz) * tz), off = Math.hypot(x - rx, z - rz);
      if (off > hw + 2.4) continue;
      const core = 1 - ss(hw, hw + 0.6, along);
      f = Math.min(f, 1 - core + core * Math.min(1, d / run));
    }
  }
  return f;
}
// Distance behind the kerb line at a world point (negative on the road), or null without the street layout.
export const kerbAt = (x, z) => (F && S.scene === "cbd" ? kerbDist(x, z) : null);
export const raiseAt = (x, z) => (F && S.scene === "cbd" ? KERB * riseAt(x, z, kerbDist(x, z)) : 0);
export const standAt = (x, z) => groundAt(x, z) + raiseAt(x, z);

// ---------- the skin and the kerb face, rebuilt round the focus ----------
// A rebuild is about 40 ms of work (79k grid points, then clipping 160k triangles at the kerb line), so it runs as a
// job a few milliseconds a frame (BUDGET) while the old skin stays drawn, and swaps in when done. The skin and face
// are one mesh each for good, their buffers reused and sent only as far as they are filled; a new mesh and new GPU
// buffers every 30 m made the frame that first drew them stall too.
const BUDGET = 4;                               // ms of kerb building a frame
let job = null, deadline = 0;
const over = () => performance.now() > deadline;
// Growable vertex lists for the job: top (positions, normals), and the kerb face (positions).
let TP = new Float32Array(1 << 19), TN = new Float32Array(1 << 19), WP = new Float32Array(1 << 15);
const growT = need => { if (need <= TP.length) return; const a = new Float32Array(need * 2), b = new Float32Array(need * 2); a.set(TP); b.set(TN); TP = a; TN = b; };
const growW = need => { if (need <= WP.length) return; const a = new Float32Array(need * 2); a.set(WP); WP = a; };
let grid = null;                                // scratch per grid point, reused

function* buildJob(cx, cz) {
  const ci = Math.round(cx + F.W / 2 - 0.5), cj = Math.round(cz + F.H / 2 - 0.5), n = 2 * R + 1;
  grid ||= { X: new Float32Array(n * n), Z: new Float32Array(n * n), D: new Float32Array(n * n), Y: new Float32Array(n * n), G: new Float32Array(n * n), E: new Float32Array(n * n), DR: new Float32Array(n * n), L: new Uint8Array(n * n) };
  const { X, Z, D, Y, G, E, DR, L } = grid, near = ledges.ramps.some(r => Math.hypot(r.x - cx, r.z - cz) < R * 1.5 + 40);
  for (let b = 0; b < n; b++) {
    for (let a = 0; a < n; a++) {
      const i = ci - R + a, j = cj - R + b, k = b * n + a, x = i + 0.5 - F.W / 2, z = j + 0.5 - F.H / 2;
      X[k] = x; Z[k] = z;
      if (i < 0 || j < 0 || i >= F.W || j >= F.H) { D[k] = -1; E[k] = 0; DR[k] = -4; continue; }
      const d = F.r[j * F.W + i] / 255 * 16 - 4, edge = 1 - ss(R - 30, R - 2, Math.max(Math.abs(a - R), Math.abs(b - R)));
      D[k] = d < 10.8 ? d : 10.8 - d;                             // inside where 0 < d < 10.8
      const cut = near ? inRamp(x, z) : 9; D[k] = Math.min(D[k], cut);      // (it stops at a car park's ramp, at the height it has beside it)
      const up = ledges.at?.(x, z), [gx, gz] = cut < 0 && cut > -2 ? outOfRamp(x, z) : [x, z]; G[k] = skinGround(gx, gz); L[k] = up == null ? 0 : 1; E[k] = edge; DR[k] = d;
      Y[k] = G[k] + KERB * riseAt(gx, gz, d) * edge;
    }
    if (over()) yield;
  }
  const rise = new Float32Array(n * n * 4);
  for (let b = 0, k = 0; b < n; b++) {
    for (let a = 0; a < n; a++, k++) {
      if (D[k] > 0) { rise[4 * k] = Y[k] - G[k]; continue; }
      if (DR[k] <= -REACH || DR[k] > 0 || E[k] <= 0 || !a || !b || a > n - 2 || b > n - 2) continue;
      const gx = DR[k + 1] - DR[k - 1], gz = DR[k + n] - DR[k - n], l = Math.hypot(gx, gz); if (l < 0.4) continue;
      const m = (STAND - DR[k]) / l, dx = gx * m, dz = gz * m, d = kerbDist(X[k] + dx, Z[k] + dz);
      rise[4 * k] = KERB * riseAt(X[k] + dx, Z[k] + dz, d) * E[k]; rise[4 * k + 1] = dx; rise[4 * k + 2] = dz;
    }
    if (over()) yield;
  }
  const x0 = X[0], z0 = Z[0];
  let tv = 0, wv = 0;
  // Smooth normals from the ground's slope (over 2 m, near the ground mesh's own 2.5 m spacing), so the skin
  // shades as the ground beside it does (per-triangle normals showed every 1 m triangle as a facet).
  const at = (a, b) => G[Math.max(0, Math.min(n - 1, b)) * n + Math.max(0, Math.min(n - 1, a))];
  const walls = L.includes(1), beside = (a, b, g) => { const h = at(a, b); return walls && Math.abs(h - g) > SPAN * W.vex ? g : h; };      // (the slope stops at a wall: read across it, the paving there took the look of a steep bank)
  const put = (x, y, z, a, b) => {                               // a, b: the grid point the normal comes from
    const o = 3 * tv++, g = at(a, b);
    TP[o] = x; TP[o + 1] = y; TP[o + 2] = z;
    const gx = (beside(a + 1, b, g) - beside(a - 1, b, g)) / 2, gz = (beside(a, b + 1, g) - beside(a, b - 1, g)) / 2, l = Math.hypot(gx, 1, gz);
    TN[o] = -gx / l; TN[o + 1] = 1 / l; TN[o + 2] = -gz / l;
  };
  const putK = k => put(X[k], Y[k], Z[k], k % n, (k / n) | 0);
  const putW = w => put(w[0], w[1], w[2], Math.round(w[0] - x0), Math.round(w[2] - z0));
  const v = k => [X[k], Y[k], Z[k], D[k], G[k], E[k], DR[k]];
  // A point on the cut: on the kerb line it takes the full rise there (the step), not a blend of its neighbours'
  // heights, which made the footpath slope up over its first metre; on the far cut it has none left.
  const lerp = (p, q) => {
    const t = p[3] / (p[3] - q[3]), c = p.map((s, m) => s + (q[m] - s) * t);
    c[3] = 0; c[7] = near && inRamp(c[0], c[2]) < 0.3; const [x, z] = c[7] ? outOfRamp(c[0], c[2]) : [c[0], c[2]]; c[0] = x; c[2] = z; c[4] = skinGround(x, z);
    c[1] = c[4] + KERB * riseAt(x, z, c[7] ? c[6] : c[6] < 5 ? 1e-3 : 10.8) * c[5];
    return c;
  };
  // The kerb face down to 4 cm below the road, two triangles per cut, normals as computeVertexNormals gave them.
  const wall = (a, b) => {
    growW(3 * (wv + 6));
    const ga = a[4] - 0.04, gb = b[4] - 0.04;
    WP.set([a[0], a[1], a[2], a[0], ga, a[2], b[0], b[1], b[2], b[0], b[1], b[2], a[0], ga, a[2], b[0], gb, b[2]], wv * 3);
    wv += 6;
  };
  const tri = (ka, kb, kc) => {
    const ia = D[ka] > 0, ib = D[kb] > 0, ic = D[kc] > 0;
    if (!ia && !ib && !ic) return;
    // (Over a wall beside a road, ledges.js, the footpath stops: the lower one runs in under the wall, level, so no bare ground shows at its foot.)
    if (L[ka] + L[kb] + L[kc] > 0 && Math.max(G[ka], G[kb], G[kc]) - Math.min(G[ka], G[kb], G[kc]) > SPAN * W.vex) {
      const t = [ka, kb, kc], lo = t.filter(k => !L[k]); if (!ia || !ib || !ic || !lo.length || Math.max(...lo.map(k => G[k])) > Math.min(...t.filter(k => L[k]).map(k => G[k]))) return;
      const y = lo.reduce((s, k) => s + Y[k], 0) / lo.length; growT(3 * (tv + 3)); for (const k of t) put(X[k], L[k] ? y : Y[k], Z[k], lo[0] % n, (lo[0] / n) | 0); return;
    }
    if (ia && ib && ic) { growT(3 * (tv + 3)); putK(ka); putK(kb); putK(kc); return; }
    // Clip at the contour; it is the kerb line where d crosses 0 near the road (not the far fade at 10.8).
    const P = [v(ka), v(kb), v(kc)], ins = [ia, ib, ic], poly = [], cut = [];
    for (let m = 0; m < 3; m++) {
      const s = P[m], e = P[(m + 1) % 3], si = ins[m], ei = ins[(m + 1) % 3];
      if (si) poly.push(s);
      if (si !== ei) { const c = lerp(s, e); poly.push(c); cut.push(c); }
    }
    growT(3 * (tv + 3 * poly.length));
    for (let m = 1; m + 1 < poly.length; m++) { putW(poly[0]); putW(poly[m]); putW(poly[m + 1]); }
    // A face where the cut stands up (the far cut at 10.8 m has no rise left, so it gets none).
    if (cut.length === 2 && !(cut[0][7] && cut[1][7]) && (cut[0][1] - cut[0][4] > 0.01 || cut[1][1] - cut[1][4] > 0.01)) wall(cut[0], cut[1]);
  };
  for (let b = 0; b < n - 1; b++) {
    for (let a = 0; a < n - 1; a++) {
      const k = b * n + a;
      if (D[k] <= 0 && D[k + 1] <= 0 && D[k + n] <= 0 && D[k + n + 1] <= 0) continue;
      tri(k, k + n, k + 1); tri(k + 1, k + n, k + n + 1);
    }
    if (over()) yield;
  }
  return { tv, wv, rise, x0, z0, n, cx, cz };
}

// One mesh each, made on first use; a buffer too small is replaced by one a quarter bigger than needed.
let faceMat = null;
const sphere = new THREE.Sphere();
function holder(m, cap, normals) {
  const g = m?.geometry;
  if (g && g.attributes.position.count >= cap) return g;
  const c = Math.ceil(cap * 1.25), ng = new THREE.BufferGeometry();
  ng.setAttribute("position", new THREE.BufferAttribute(new Float32Array(c * 3), 3));
  ng.setAttribute("normal", new THREE.BufferAttribute(new Float32Array(c * 3), 3));
  if (m) { m.geometry.dispose(); m.geometry = ng; }
  return ng;
}
function place(scene, o) {
  if (!o.tv) { drop(); return; }
  const r = Math.SQRT2 * R + 5;
  sphere.center.set(o.cx, 0, o.cz); sphere.radius = r + 200;     // generous in height: the skin follows the ground
  if (!skin) { skin = new THREE.Mesh(holder(null, o.tv), mat); skin.receiveShadow = true; skin.name = "kerb skin"; skin.layers.set(MIRROR_SKIP); scene.add(skin); }
  const g = holder(skin, o.tv);
  g.attributes.position.array.set(TP.subarray(0, 3 * o.tv)); g.attributes.normal.array.set(TN.subarray(0, 3 * o.tv));
  sendFirst(g.attributes.position, o.tv); sendFirst(g.attributes.normal, o.tv);
  g.setDrawRange(0, o.tv); g.boundingSphere = sphere.clone();
  skin.visible = true;
  if (o.wv) {
    if (!face) { face = new THREE.Mesh(holder(null, o.wv), faceMat ||= kerbFace()); face.receiveShadow = true; face.name = "kerb face"; face.layers.set(MIRROR_SKIP); scene.add(face); }
    const fg = holder(face, o.wv), P = fg.attributes.position.array, N = fg.attributes.normal.array;
    P.set(WP.subarray(0, 3 * o.wv));
    for (let t = 0; t < o.wv; t += 3) {                           // flat normals, as computeVertexNormals: (C − B) × (A − B)
      const A = 3 * t, B = A + 3, C = A + 6;
      const ux = P[C] - P[B], uy = P[C + 1] - P[B + 1], uz = P[C + 2] - P[B + 2], vx = P[A] - P[B], vy = P[A + 1] - P[B + 1], vz = P[A + 2] - P[B + 2];
      let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx; const l = Math.hypot(nx, ny, nz) || 1;
      nx /= l; ny /= l; nz /= l;
      for (let q = A; q <= C; q += 3) { N[q] = nx; N[q + 1] = ny; N[q + 2] = nz; }
    }
    sendFirst(fg.attributes.position, o.wv); sendFirst(fg.attributes.normal, o.wv);
    fg.setDrawRange(0, o.wv); fg.boundingSphere = sphere.clone();
    face.visible = true;
  } else if (face) face.visible = false;
  riseTex.image.data.set(o.rise); riseTex.needsUpdate = true;
  uRise.value.set(o.x0, o.z0, o.n, 1);
}
function drop() {
  uRise.value.w = 0;
  if (skin) skin.visible = false;
  if (face) face.visible = false;
}

// Every frame: focus (x, z) or null; ground, the ground mesh (its material is shared, with a depth offset so
// the skin wins where its rise fades to nothing). `settled` false (the camera moving fast) starts no new build:
// one is started once it settles. `sync` finishes any build at once (the shader warm-up).
export function updateKerb(scene, ground, focus, settled = true, sync = false) {
  if (!F || S.scene !== "cbd" || !ground || !focus) { drop(); last = null; job = null; return; }
  if (!sync) wantWear();
  if (matOf !== ground.material) {
    mat?.dispose(); matOf = ground.material;
    mat = ground.material.clone();
    mat.polygonOffset = true; mat.polygonOffsetFactor = -1; mat.polygonOffsetUnits = -4;
    if (skin) skin.material = mat;
  }
  const now = performance.now();
  // A build for a place the focus has left (a flight) isn't worth finishing.
  if (job && Math.hypot(focus.x - job.cx, focus.z - job.cz) > 2 * MOVE) { job = null; last = null; }
  if (!job && (settled || sync) && (!last || (Math.hypot(focus.x - last.x, focus.z - last.z) >= MOVE && now - lastAt >= 500))) {
    last = { x: focus.x, z: focus.z }; lastAt = now;
    job = { it: buildJob(focus.x, focus.z), cx: focus.x, cz: focus.z };
  }
  if (!job) return;
  deadline = sync ? Infinity : now + BUDGET;
  const r = job.it.next();
  if (r.done) { job = null; place(scene, r.value); }
}
export function resetKerb() { drop(); last = null; job = null; }
export const KERB_RANGE = FAR;
