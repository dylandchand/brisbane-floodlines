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
//
// Also the planted beds along some lawn edges (the rule, and the mulch under them, are grounddetail.js's: bedAt):
// low shrubs and groundcover in rows in each bed, within BED.far m of the camera (the mulch is drawn no further),
// a second instanced mesh with its own job, rebuilt after the camera moves 12 m. Where a bed runs along a lawn,
// the tufts follow the grass's edge on the bed's inner side.
import { canvas2d } from "../render/canvas2d.js";
import * as THREE from "three/webgpu";
import { S } from "../sim/solver.js";
import { W, sampleCells, groundCell } from "./layout.js";
import { raiseAt } from "./kerb.js";
import { quality, isLite } from "../render/engine.js";
import { sendFirst } from "../render/upload.js";
import { uRainWet } from "../water/field.js";
import { positionWorld, positionLocal, positionGeometry, float, normalWorld, transformNormalToView, normalize, vec3, color, mix, smoothstep, mx_noise_float, mx_fractal_noise_float } from "three/tsl";
import { camera } from "../render/engine.js";
import { BED, bedAt } from "./grounddetail.js";
import { lowSway } from "./wind.js";

const RANGE = 22, MOVE = 6, MAX = 14000, BUDGET = 3;   // m round the viewer, m moved before a rebuild, tufts, ms a frame
let mesh = null, field = null, loading = null, last = null, job = null, stage = null;
const SHRUBS = 9000, BED_MOVE = 12;              // shrubs at most, m the camera moves before the beds are rebuilt
let beds = null, bedLast = null, bedJob = null, bedStage = null, bedColStage = null;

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
  // The wind (wind.js): blades bend downwind by height, with waves running over the lawn. (Tufts cast no shadow.)
  m.positionNode = positionLocal.add(lowSway(t, float(0.09), 1));
  return m;
}

// A shrub: a lumpy dome 1 unit across and about 1 tall, its base at 0 (scaled per shrub; groundcover is a squat one).
function shrubGeometry() {
  const g = new THREE.IcosahedronGeometry(0.5, 1), pos = g.attributes.position, v = new THREE.Vector3();
  const r = (k => () => (k = (k * 16807) % 2147483647) / 2147483647)(57);
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    const k = 0.86 + 0.22 * r();                     // lumps
    v.multiplyScalar(k);
    v.y = v.y < 0 ? v.y * 0.25 : v.y * 1.6;          // a flat underside, a rounded top
    pos.setXYZ(i, v.x, v.y + 0.12, v.z);
  }
  g.computeVertexNormals();
  return g;
}
// Leaves: the shrub's colour, mottled lighter and darker over a hand's breadth, the surface broken up in the normal so
// it reads as foliage, not a ball.
function shrubMaterial() {
  const m = new THREE.MeshStandardNodeMaterial({ roughness: 0.9, metalness: 0 });
  const q = positionWorld;
  const n1 = mx_noise_float(q.mul(6.3)), n2 = mx_noise_float(q.mul(6.3).add(19.7));
  // (three multiplies the instance's colour in itself.)
  m.colorNode = vec3(n1.mul(0.22).add(mx_noise_float(q.mul(17)).mul(0.14)).add(1)).mul(uRainWet.mul(0.2).oneMinus());
  m.normalNode = transformNormalToView(normalize(normalWorld.add(vec3(n1, n2.mul(0.5), n2).mul(0.7))));
  // The wind (wind.js): the top of the shrub moves a little, its foot stays (its shadow moves with it).
  m.positionNode = positionLocal.add(lowSway(positionGeometry.y.clamp(0, 1), float(0.45), 0.5));
  return m;
}

export function buildLawnEdge(scene) {
  if (mesh) { scene.remove(mesh); mesh.geometry.dispose(); mesh.material.dispose(); mesh = null; }
  if (beds) { scene.remove(beds); beds.geometry.dispose(); beds.material.dispose(); beds = null; }
  last = null; job = null; bedLast = null; bedJob = null;
  if (S.scene !== "cbd" || quality === "low") return;
  beds = new THREE.InstancedMesh(shrubGeometry(), shrubMaterial(), SHRUBS);
  beds.setMatrixAt(0, new THREE.Matrix4().makeScale(0, 0, 0));
  beds.setColorAt(0, new THREE.Color(0x44602f));
  beds.count = 1;
  beds.frustumCulled = false; beds.castShadow = true; beds.receiveShadow = true;
  beds.name = "bed shrubs";
  scene.add(beds);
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
      c[0] += bedAt(tx + 0.5, tz + 0.5);           // a bed along the edge: the grass ends at its inner side
      // Texels near an edge hold tufts. (Tufts scattered over the open lawn read as weeds: the ground's own grass
      // detail carries it there.)
      if (!(c[0] > -1.2 && c[0] < 0.8)) continue;
      for (let b = 0; b < 8; b++) for (let a = 0; a < 8; a++) {
        const ci = Math.floor((tx + a / 8) / STEP), cj = Math.floor((tz + b / 8) / STEP);
        const x = tx + (a + hash(ci, cj, 1)) / 8, z = tz + (b + hash(ci, cj, 2)) / 8, d = Math.hypot(x - fx, z - fz);
        if (d > RANGE) continue;
        const e = sample(x, z); if (!e) continue;
        const soil = e[1], dl = e[0] + bedAt(x, z);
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
// A job that fills `out` (matrices) and `cols` (colours) with the shrubs of the beds within BED.far m of the camera
// at (cx, cy, cz): rows about 0.55 m apart in the strip between the bed's edges, a step in from each; shrubs and,
// about a third of them, low groundcover; most green, a few in flower.
const GREENS = ["#3d5a2b", "#4b6a33", "#5a7638", "#33502a", "#66784a", "#47643a", "#58693c"].map(c => new THREE.Color(c));
const FLOWERS = ["#a8336c", "#b23a30", "#c4a23c", "#d6d3c4", "#6e4f8c"].map(c => new THREE.Color(c));
function* buildBeds(cx, cy, cz, out, cols) {
  const F = field, ox = F.w / 2, oz = F.h / 2, cache = new Map(), R = BED.far;
  const at = (x, z) => {
    const gx = x + ox - 0.5, gz = z + oz - 0.5, i = Math.floor(gx), j = Math.floor(gz), u = gx - i, v = gz - j;
    if (i < 0 || j < 0 || i >= F.w - 1 || j >= F.h - 1) return null;
    const q = j * F.w + i, A = F.r;
    return ((A[q] * (1 - u) + A[q + 1] * u) * (1 - v) + (A[q + F.w] * (1 - u) + A[q + F.w + 1] * u) * v) / 255 * 4 - 2;
  };
  const hash = (i, j, k) => { let x = Math.imul(i, 2246822519) ^ Math.imul(j, 3266489917) ^ Math.imul(k, 668265263); x = Math.imul(x ^ (x >>> 15), 2654435761); return ((x ^ (x >>> 13)) >>> 0) / 4294967296; };
  const M = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), p = new THREE.Vector3(), s = new THREE.Vector3(), c = new THREE.Color();
  const STEP = 0.55;
  let n = 0, t0 = performance.now();
  for (let tz = Math.floor(cz - R); tz <= cz + R; tz++) {
    for (let tx = Math.floor(cx - R); tx <= cx + R; tx++) {
      if (Math.hypot(tx + 0.5 - cx, tz + 0.5 - cz) > R + 1) continue;
      const d0 = at(tx + 0.5, tz + 0.5); if (d0 === null || d0 > 0.8 || d0 < -2.2) continue;
      const bw = bedAt(tx + 0.5, tz + 0.5); if (!bw) continue;
      for (let b = 0; b < 2; b++) for (let a = 0; a < 2; a++) {
        const ci = Math.floor((tx + a / 2) / STEP * 2), cj = Math.floor((tz + b / 2) / STEP * 2);
        const x = tx + (a + 0.15 + 0.7 * hash(ci, cj, 1)) / 2, z = tz + (b + 0.15 + 0.7 * hash(ci, cj, 2)) / 2;
        const w = bedAt(x, z); if (!w) continue;
        const dl = at(x, z); if (dl === null || dl > -0.12 || dl < -w + 0.15) continue;
        if (hash(ci, cj, 3) > 0.8) continue;
        const y = meshHeight(x, z, cache);
        if (Math.hypot(x - cx, y - cy, z - cz) > R) continue;
        const low = hash(ci, cj, 4) < 0.35, r = (low ? 0.32 : 0.22) + 0.26 * hash(ci, cj, 5);
        const h = low ? 0.1 + 0.08 * hash(ci, cj, 6) : 0.25 + 0.4 * hash(ci, cj, 6);
        q.setFromAxisAngle(up, hash(ci, cj, 7) * Math.PI * 2);
        p.set(x, y - 0.04, z); s.set(r * 2, h, r * 2 * (0.8 + 0.4 * hash(ci, cj, 8)));
        M.compose(p, q, s).toArray(out, n * 16);
        // Each bed (its 9 m square) has its own two or three plants; a few beds in flower.
        const bi = Math.floor(x / BED.cell), bj = Math.floor(z / BED.cell), pick = hash(bi, bj, 9 + (hash(ci, cj, 10) < 0.5 ? 0 : 1) + (low ? 2 : 0));
        c.copy(GREENS[Math.floor(pick * GREENS.length)]);
        if (!low && hash(bi, bj, 13) < 0.3) c.lerp(FLOWERS[Math.floor(hash(bi, bj, 14) * FLOWERS.length)], 0.45);
        c.multiplyScalar(0.9 + 0.2 * hash(ci, cj, 11));
        cols[n * 3] = c.r; cols[n * 3 + 1] = c.g; cols[n * 3 + 2] = c.b;
        if (++n >= SHRUBS) return n;
      }
      if (performance.now() - t0 > BUDGET) { yield; t0 = performance.now(); }
    }
  }
  return n;
}
function updateBeds(sync) {
  if (bedJob) {
    const t0 = performance.now();
    let r;
    do { r = bedJob.it.next(); } while (!r.done && (sync || performance.now() - t0 < BUDGET));
    if (!r.done) return;
    const n = r.value || 0;
    beds.instanceMatrix.array.set(bedJob.out.subarray(0, n * 16));
    beds.instanceColor.array.set(bedJob.cols.subarray(0, n * 3));
    beds.count = Math.max(1, n);
    if (!n) beds.setMatrixAt(0, new THREE.Matrix4().makeScale(0, 0, 0));
    sendFirst(beds.instanceMatrix, Math.max(1, n));
    sendFirst(beds.instanceColor, Math.max(1, n));
    bedLast = bedJob.at; bedJob = null;
    return;
  }
  const c = camera.position;
  // None to build while the camera is higher above the ground than the beds are drawn; keep what there is.
  if (c.y - (sampleCells(c.x, c.z, groundCell) * W.vex) > BED.far) return;
  if (bedLast && Math.hypot(c.x - bedLast.x, c.y - bedLast.y, c.z - bedLast.z) < BED_MOVE) return;
  const at = { x: c.x, y: c.y, z: c.z };
  bedJob = { at, out: (bedStage ||= new Float32Array(SHRUBS * 16)), cols: (bedColStage ||= new Float32Array(SHRUBS * 3)), it: buildBeds(at.x, at.y, at.z, bedStage, bedColStage) };
  if (sync) updateBeds(true);
}
const smooth = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

// Each frame from world/index.js: focus is the viewer's ground point while walking or close over the ground (null
// otherwise: the tufts stay as they are, too small to see from the map); settled false while the camera moves fast
// (no new build starts then); sync finishes a build at once (the shader warm-up).
export function updateLawnEdge(focus, settled = true, sync = false) {
  if (!mesh || !field) return;
  if (beds && (bedJob || settled || sync)) updateBeds(sync);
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
export const lawnEdgeState = () => ({ tufts: mesh?.count ?? 0, at: last, building: !!job, shrubs: beds?.count ?? 0, bedsAt: bedLast, bedsBuilding: !!bedJob });
