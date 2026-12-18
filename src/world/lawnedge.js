// Grass standing at the edges of the CBD's lawns, near the viewer. The ground draws a lawn as a flat painted shape
// (ground.js, from the land cover map's lawn edge); at eye level that read as paint on the paving. This stands tufts
// of blades along every lawn edge within RANGE m of the viewer (thickest just inside the edge, a few leaning over
// the paving). Drawn only, from the same map the ground reads
// (public/data/cbd/landcover.webp, decoded once on the CPU: R the lawn's edge as a distance, G the soil under the
// grass, which thins the tufts under trees).
//
// One instanced mesh (a tuft of seven blades; no shadows cast), rebuilt as the viewer moves, a few milliseconds a
// frame (a job, as the kerb skin is), and sent only as far as filled. Not on phones. Each tuft stands on the ground
// as drawn: the terrain mesh's own triangles (2 vertices a cell), plus the kerb skin's rise near a street.
import { canvas2d } from "../render/canvas2d.js";
import * as THREE from "three/webgpu";
import { S } from "../sim/solver.js";
import { W, sampleCells, groundCell } from "./layout.js";
import { raiseAt } from "./kerb.js";
import { quality, isLite } from "../render/engine.js";
import { sendFirst } from "../render/upload.js";
import { uRainWet } from "../water/field.js";
import { positionWorld, positionGeometry, vec3, color, mix, smoothstep, mx_noise_float, mx_fractal_noise_float } from "three/tsl";

const RANGE = 22, MOVE = 6, MAX = 14000, BUDGET = 3;   // m round the viewer, m moved before a rebuild, tufts, ms a frame
let mesh = null, field = null, loading = null, last = null, job = null, stage = null;

// landcover.webp, decoded: R and G per 1 m texel (north up, the tile's box).
async function loadField(url) {
  const buf = await (await fetch(url)).arrayBuffer();
  const bmp = await createImageBitmap(new Blob([buf], { type: "image/webp" }), { colorSpaceConversion: "none", premultiplyAlpha: "none" });
  const cv = canvas2d(bmp.width, bmp.height), cx = cv.getContext("2d", { willReadFrequently: true });
  cx.drawImage(bmp, 0, 0);
  const px = cx.getImageData(0, 0, bmp.width, bmp.height).data, n = bmp.width * bmp.height, r = new Uint8Array(n), g = new Uint8Array(n);
  for (let k = 0; k < n; k++) { r[k] = px[4 * k]; g[k] = px[4 * k + 1]; }
  const w = bmp.width, h = bmp.height;
  bmp.close();
  return { r, g, w, h };
}

// Nine blades, 12–18 mm wide at the foot, close together and nearly upright, 0.5–1 of the tuft's height; 1 unit
// tall. (Splayed blades read as stars scattered over the lawn.)
function tuftGeometry() {
  const P = [], N = [], r = (k => () => (k = (k * 16807) % 2147483647) / 2147483647)(91);
  for (let b = 0; b < 9; b++) {
    const a = (b / 9) * Math.PI * 2 + r() * 0.6, d = 0.004 + r() * 0.014, x = Math.cos(a) * d, z = Math.sin(a) * d;
    const w = 0.006 + r() * 0.003, H = 0.5 + r() * 0.5, lean = 0.06 + r() * 0.16, tx = x + Math.cos(a) * lean * H, tz = z + Math.sin(a) * lean * H;
    const px = -Math.sin(a) * w, pz = Math.cos(a) * w;
    P.push(x - px, 0, z - pz, x + px, 0, z + pz, tx, H, tz);
    for (let k = 0; k < 3; k++) N.push(0, 1, 0);       // lit as the lawn under it is
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(P, 3));
  g.setAttribute("normal", new THREE.Float32BufferAttribute(N, 3));
  return g;
}

// The lawn's colour (ground.js's, from the world position), darker at the foot and paler, yellower at the tips.
function tuftMaterial() {
  const m = new THREE.MeshStandardNodeMaterial({ roughness: 0.85, metalness: 0, side: THREE.DoubleSide });
  const p = positionWorld;
  const broad = mx_fractal_noise_float(p.xz.mul(0.03), 3).mul(0.5).add(0.5);
  const patch = mx_noise_float(p.xz.mul(0.007)).mul(0.5).add(0.5);
  let col = mix(color("#4d7431"), color("#7a9443"), broad);
  col = mix(col, color("#a89c5c"), smoothstep(0.45, 0.85, patch).mul(0.55));
  const t = positionGeometry.y;   // 0 at the foot, about 1 at the tip (positionLocal is after instancing)
  // A little darker than the lawn's flat colour (blades shade each other), and darker again in the rain, as the
  // lawn under them is (field.js uRainWet: no texture read).
  m.colorNode = col.mul(mix(vec3(0.62, 0.66, 0.6), vec3(0.92, 0.94, 0.85), smoothstep(0, 1, t))).mul(uRainWet.mul(0.2).oneMinus());
  return m;
}

export function buildLawnEdge(scene) {
  if (mesh) { scene.remove(mesh); mesh.geometry.dispose(); mesh.material.dispose(); mesh = null; }
  last = null; job = null;
  if (S.scene !== "cbd" || quality === "low") return;
  mesh = new THREE.InstancedMesh(tuftGeometry(), tuftMaterial(), MAX);
  // One tuft of no size until the first build, so the shader warm-up has something to compile.
  mesh.setMatrixAt(0, new THREE.Matrix4().makeScale(0, 0, 0));
  mesh.count = 1;
  mesh.frustumCulled = false; mesh.castShadow = false; mesh.receiveShadow = true;
  mesh.name = "lawn edges";
  scene.add(mesh);
  loading ||= loadField(import.meta.env.BASE_URL + "data/cbd/landcover.webp").then(f => (field = f)).catch(e => { console.warn("lawn edges not loaded:", e); loading = null; });
}

// The ground's height as its mesh draws it: vertices at half-cell spacing, each at the bilinear cells there, split
// into triangles from (a + 1, b) to (a, b + 1) (ground.js), plus the kerb skin's rise.
function meshHeight(x, z, cache) {
  const h = S.DX / 2, gx = x / h + (S.NX - 1), gz = z / h + (S.NY - 1);
  const a = Math.floor(gx), b = Math.floor(gz), u = gx - a, v = gz - b;
  const at = (i, j) => { const k = i * 4096 + j; let y = cache.get(k); if (y === undefined) { y = sampleCells((i - (S.NX - 1)) * h, (j - (S.NY - 1)) * h, groundCell) * W.vex; cache.set(k, y); } return y; };
  const y = u + v < 1 ? at(a, b) + u * (at(a + 1, b) - at(a, b)) + v * (at(a, b + 1) - at(a, b))
    : at(a + 1, b + 1) + (1 - u) * (at(a, b + 1) - at(a + 1, b + 1)) + (1 - v) * (at(a + 1, b) - at(a + 1, b + 1));
  return y + raiseAt(x, z);
}

// A job that fills `out` (16 floats a tuft, matrices) round (fx, fz), yielding when over budget.
function* build(fx, fz, out) {
  const F = field, ox = F.w / 2, oz = F.h / 2, cache = new Map();
  // The lawn's edge distance (m, negative on the lawn) and soil share, bilinear between texel centres.
  const sample = (x, z) => {
    const gx = x + ox - 0.5, gz = z + oz - 0.5, i = Math.floor(gx), j = Math.floor(gz), u = gx - i, v = gz - j;
    if (i < 0 || j < 0 || i >= F.w - 1 || j >= F.h - 1) return null;
    const q = j * F.w + i, R = F.r, G = F.g;
    const l = (R[q] * (1 - u) + R[q + 1] * u) * (1 - v) + (R[q + F.w] * (1 - u) + R[q + F.w + 1] * u) * v;
    const s = (G[q] * (1 - u) + G[q + 1] * u) * (1 - v) + (G[q + F.w] * (1 - u) + G[q + F.w + 1] * u) * v;
    return [l / 255 * 4 - 2, s / 255];
  };
  // A seeded hash per 0.12 m cell, so a tuft stands in the same place whenever it is rebuilt.
  const hash = (i, j, k) => { let x = Math.imul(i, 73856093) ^ Math.imul(j, 19349663) ^ Math.imul(k, 83492791); x = Math.imul(x ^ (x >>> 13), 1274126177); return ((x ^ (x >>> 16)) >>> 0) / 4294967296; };
  const STEP = 0.12, M = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), p = new THREE.Vector3(), s = new THREE.Vector3();
  let n = 0, t0 = performance.now();
  for (let tz = Math.floor(fz - RANGE); tz <= fz + RANGE; tz++) {
    for (let tx = Math.floor(fx - RANGE); tx <= fx + RANGE; tx++) {
      const dc = Math.hypot(tx + 0.5 - fx, tz + 0.5 - fz); if (dc > RANGE + 0.8) continue;
      const c = sample(tx + 0.5, tz + 0.5); if (!c) continue;
      // Texels near an edge hold tufts. (Tufts scattered over the open lawn read as weeds: the ground's own grass
      // detail carries it there.)
      if (!(c[0] > -1.2 && c[0] < 0.8)) continue;
      for (let b = 0; b < 8; b++) for (let a = 0; a < 8; a++) {
        const ci = Math.floor((tx + a / 8) / STEP), cj = Math.floor((tz + b / 8) / STEP);
        const x = tx + (a + hash(ci, cj, 1)) / 8, z = tz + (b + hash(ci, cj, 2)) / 8, d = Math.hypot(x - fx, z - fz);
        if (d > RANGE) continue;
        const e = sample(x, z); if (!e) continue;
        const [dl, soil] = e;
        // Thick in the 0.35 m inside the edge, a few blades over the paving (to 6 cm out), thinning out over the next
        // half metre in, and thinner where the ground is soil and litter under trees.
        let pr = dl > 0.06 ? 0 : dl > -0.35 ? 0.9 : 0.9 * (1 - smooth(-0.35, -0.9, dl));
        pr *= 1 - 0.85 * smooth(0.25, 0.75, soil);
        if (hash(ci, cj, 3) >= pr) continue;
        // Shorter far off (gone at RANGE), taller at the edge where the mower misses; leaning a little out of the lawn.
        const hgt = (0.06 + 0.06 * hash(ci, cj, 4)) * (dl > -0.35 ? 1 : 0.7) * (1 - smooth(RANGE - 5, RANGE, d));
        if (hgt < 0.008) continue;
        q.setFromAxisAngle(up, hash(ci, cj, 5) * Math.PI * 2);
        p.set(x, meshHeight(x, z, cache) - 0.005, z); s.set(1, hgt, 1);
        M.compose(p, q, s).toArray(out, n * 16);
        if (++n >= MAX) return n;
      }
      if (performance.now() - t0 > BUDGET) { yield; t0 = performance.now(); }
    }
  }
  return n;
}
const smooth = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

// Each frame from world/index.js: focus is the viewer's ground point while walking or close over the ground (null
// otherwise: the tufts stay as they are, too small to see from the map); settled false while the camera moves fast
// (no new build starts then); sync finishes a build at once (the shader warm-up).
export function updateLawnEdge(focus, settled = true, sync = false) {
  if (!mesh || !field) return;
  mesh.visible = !isLite();                        // the lite level: no tufts
  if (!mesh.visible && !sync) return;
  if (job) {
    const t0 = performance.now();
    let r;
    do { r = job.it.next(); } while (!r.done && (sync || performance.now() - t0 < BUDGET));
    if (!r.done) return;
    const n = r.value || 0, arr = mesh.instanceMatrix.array;
    arr.set(job.out.subarray(0, n * 16));
    mesh.count = Math.max(1, n);
    if (!n) mesh.setMatrixAt(0, new THREE.Matrix4().makeScale(0, 0, 0));
    sendFirst(mesh.instanceMatrix, Math.max(1, n));
    last = job.at; job = null;
    return;
  }
  if (!focus || (!settled && !sync)) return;
  if (last && Math.hypot(focus.x - last.x, focus.z - last.z) < MOVE) return;
  const at = { x: focus.x, z: focus.z }, out = (stage ||= new Float32Array(MAX * 16));
  job = { at, out, it: build(at.x, at.z, out) };
  if (sync) updateLawnEdge(focus, settled, true);
}
export const lawnEdgeState = () => ({ tufts: mesh?.count ?? 0, at: last, building: !!job });
