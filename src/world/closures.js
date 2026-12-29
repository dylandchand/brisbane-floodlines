// Road closures, drawn (illustrative): where the model puts water on a stretch of road, traffic.js closes it from
// junction to junction, and this draws the closure at each dry end, as the photographs of January 2011 show them: tape strung across the
// road from post to post at waist height (red and white, blue and white, or plain white), a few traffic cones, and in the middle a "ROAD
// CLOSED" board over a "WATER OVER ROAD" one on a weighted stand the tape is tied to, with a flashing amber lamp at each top corner.
// Decorative: the model never sees them. Real closures are set by Council and police, often well before water reaches a road.
//
// Until 29 Dec 2026 a row of water-filled barriers stood across the road instead. Not one of some thirty pictures of the flooded centre has
// them: they come by truck, for roadworks, and a street closed as the water arrives is taped off. So they are gone. The boards and
// their lamps are kept, though no picture shows a lamp: from the map they are what says a street is closed.
import * as THREE from "three/webgpu";
import { vec3, time, sin, step, float } from "three/tsl";
import { uNight } from "../render/sky.js";
import { quality } from "../render/engine.js";
import { solidsWithin } from "../camera/solids.js";
import { groundAt, rng } from "./layout.js";
import { standAt } from "./kerb.js";
import { onFar } from "./farview.js";
import { vehicles } from "./vehicles.js";
import { SHAPES } from "./carbody.js";
import { dressMesh, tapeGeometry, coneGeometry, F } from "./dressing.js";

const MAX_ROWS = 160, MAX_TAPES = 320, MAX_CONES = 400, MAX_LEGS = MAX_ROWS * 6;
const TAPE_FAR = 130, CONE_FAR = 260, MOVE = 12;         // m from the viewer: how far tape and cones are drawn, how far to move before choosing again
let group = null, M = null, tapes = null, cones = null;

export function buildClosures(scene) {
  if (group) { tapes.drop(); cones.drop(); scene.remove(group); group.traverse(o => { o.geometry?.dispose(); o.material?.dispose?.(); o.material?.map?.dispose(); }); group = null; }
  group = new THREE.Group(); group.visible = false;
  const low = quality === "low";
  const std = o => new THREE.MeshStandardNodeMaterial({ roughness: 0.6, metalness: 0, ...o });
  const box = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0);
  const mk = (geo, mat, n, shadow = true) => {
    const m = new THREE.InstancedMesh(geo, mat, n); m.count = 0;
    m.castShadow = shadow && !low; m.receiveShadow = true; group.add(m); return m;
  };
  // The boards: plain words (they say the same everywhere), white with a red border; under it black on yellow. Grey behind.
  const cv = document.createElement("canvas"); cv.width = 512; cv.height = 384;
  const g = cv.getContext("2d"), word = (t, y, px) => { g.font = `bold ${px}px Arial, Helvetica, sans-serif`; g.fillText(t, 256, y); };
  g.fillStyle = "#c8102e"; g.fillRect(0, 0, 512, 256);
  g.fillStyle = "#f4f4ef"; g.fillRect(16, 16, 480, 224);
  g.fillStyle = "#111"; g.textAlign = "center"; g.textBaseline = "middle";
  word("ROAD", 78, 106); word("CLOSED", 184, 106);
  g.fillStyle = "#6f7274"; g.fillRect(0, 256, 512, 10);
  g.fillStyle = "#111"; g.fillRect(0, 266, 512, 118); g.fillStyle = "#f5c518"; g.fillRect(8, 274, 496, 102);
  g.fillStyle = "#111"; word("WATER OVER ROAD", 326, 50);
  const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4;
  const lamp = new THREE.MeshBasicNodeMaterial({ color: 0xffffff });
  const blink = step(float(0), sin(time.mul(5.5)));                       // about once a second
  lamp.colorNode = vec3(1, 0.55, 0.08).mul(blink.mul(uNight.mul(2.5).add(1.6)).add(0.12));
  M = {
    face: mk(new THREE.PlaneGeometry(1.4, 1.05).translate(0, 0.525, 0.021), std({ map: tex, roughness: 0.5 }), MAX_ROWS, false),
    back: mk(box, std({ color: 0x8a8d8f, metalness: 0.4 }), MAX_ROWS),
    leg: mk(box, std({ color: 0x2a2c2e }), MAX_LEGS),
    lamp: mk(new THREE.CylinderGeometry(0.075, 0.09, 0.13, 10).translate(0, 0.07, 0), lamp, MAX_ROWS * 2, false),
  };
  tapes = dressMesh(group, tapeGeometry(), MAX_TAPES, "closure tape", false);
  cones = dressMesh(group, coneGeometry(), MAX_CONES, "closure cones");
  rows = []; at = null;
  scene.add(group);
}

let hidden = false;
export const showClosures = on => { if (group) group.visible = on && !hidden; };
export const hideClosures = on => { hidden = on; };   // film mode: a shot without them

const Q = new THREE.Quaternion(), UP = new THREE.Vector3(0, 1, 0), P = new THREE.Vector3(), S3 = new THREE.Vector3(), X = new THREE.Matrix4();
const put = (m, k, x, y, z, h, sx = 1, sy = 1, sz = 1) => m.setMatrixAt(k, X.compose(P.set(x, y, z), Q.setFromAxisAngle(UP, h), S3.set(sx, sy, sz)));

// Is a parked car standing there? (A cone would be set beside it, and the tape tied off short of it.)
function carAt(x, z, cars, pad = 0.3) {
  for (const c of cars) {
    const s = SHAPES[c.shape], fx = Math.sin(c.h0), fz = Math.cos(c.h0), dx = x - c.x0, dz = z - c.z0;
    if (Math.abs(dx * fx + dz * fz) < s.L / 2 + pad && Math.abs(dx * fz - dz * fx) < s.W / 2 + pad) return true;
  }
  return false;
}

// Every closure: { at: [x, z, h, width], tapes, cones } (the last two worked out when the viewer first comes near), and how many legs are drawn.
let rows = [], legs = 0, at = null;

// list: [x, z, h, width]: the row's middle in world metres, heading h facing away from the closed road (the way
// traffic arrives from), and the width to span (kerb to kerb).
export function drawClosures(list) {
  if (!M) return;
  const n = { face: 0, leg: 0, lamp: 0 };
  rows = list.slice(0, MAX_ROWS).map(q => ({ at: q, tapes: null, cones: null })); at = null;
  for (const [x, z, h] of list.slice(0, MAX_ROWS)) {
    const cs = Math.cos(h), sn = Math.sin(h), ax = cs, az = -sn;     // across the road (local x), facing (sin h, cos h)
    // The boards 1.2 m in front of the row's middle, their faces toward arriving traffic, on two posts with a foot each.
    const bx = x + sn * 1.2, bz = z + cs * 1.2, y = groundAt(bx, bz), k = n.face++;
    put(M.face, k, bx, y + 0.5, bz, h);
    put(M.back, k, bx - sn * 0.01, y + 0.49, bz - cs * 0.01, h, 1.42, 1.07, 0.03);
    for (const s of [-0.5, 0.5]) {
      put(M.leg, n.leg++, bx + ax * s - sn * 0.045, y, bz + az * s - cs * 0.045, h, 0.05, 1.58, 0.05);
      put(M.leg, n.leg++, bx + ax * s, y, bz + az * s, h, 0.09, 0.06, 0.85);
      put(M.lamp, n.lamp++, bx + ax * s * 1.12 - sn * 0.02, y + 1.56, bz + az * s * 1.12 - cs * 0.02, h);
    }
  }
  M.face.count = M.back.count = n.face; M.leg.count = legs = n.leg; M.lamp.count = n.lamp;
  for (const m of Object.values(M)) { m.instanceMatrix.needsUpdate = true; m.boundingSphere = null; }
}

// ---- Tape and cones ----
const RED = [0.62, 0.02, 0.03], BLUE = [0.012, 0.06, 0.33], PLAIN = [0.8, 0.8, 0.78], WIDE = 0.075;
function dress(row) {
  const [x, z, h, width] = row.at, sn = Math.sin(h), cs = Math.cos(h), T = [], C = [], r = rng(Math.round(x * 10) * 73856093 ^ Math.round(z * 10) * 19349663);
  const on = (a, b) => [x + cs * a + sn * b, z - sn * a + cs * b];       // a across the road, b toward arriving traffic
  const reach = (width / 2 + 7) ** 2, cars = vehicles().filter(c => c.parked && (c.x0 - x) ** 2 + (c.z0 - z) ** 2 < reach);
  const which = r(), col = which < 0.45 ? RED : which < 0.8 ? BLUE : PLAIN;
  const strip = (a, b, sag, c = col) => {
    const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], L = Math.hypot(...d), l = Math.hypot(d[0], d[2]) || 1;
    T.push(...a, r(), ...d, 1, 0, WIDE, 0, 0, -d[2] / l, 0, d[0] / l, sag, ...c, c === PLAIN ? -0.45 : L / 0.24);
  };
  const end = (a, out, len) => {                          // a loose end hanging from a knot
    const q = r() * 6.28, tx = Math.cos(q), tz = Math.sin(q);
    T.push(...a, r(), out[0] * 0.1, -len, out[1] * 0.1, 1, tx * WIDE, 0, tz * WIDE, 0, -tz, 0, tx, -1, ...col, col === PLAIN ? -0.45 : len / 0.24);
  };
  const low = r() < 0.55, y0 = 0.98 + r() * 0.08;
  for (const s of [-1, 1]) {
    // From the board's stand to the nearest post, pole or trunk behind the kerb; failing that, to a stand of its own on the footpath.
    const [lx, lz] = on(s * 0.5, 1.13), leg = groundAt(lx, lz), [ex, ez] = on(s * (width / 2 + 1.5), 0), near = solidsWithin(ex - 6, ez - 6, ex + 6, ez + 6).discs;
    let post = null, best = Infinity;
    for (let q = 0; q < near.length; q += 3) {
      const rad = near[q + 2]; if (rad > 0.6 || rad === 0.3) continue;   // (0.3: bins)
      const dx = near[q] - x, dz = near[q + 1] - z, a = s * (dx * cs - dz * sn) - width / 2, b = dx * sn + dz * cs, cost = Math.max(0, a) + 1.4 * Math.abs(b - 0.6);
      if (a < -0.2 || a > 5.5 || Math.abs(b) > 4 || cost >= best) continue;
      best = cost; post = [near[q], near[q + 1], rad];
    }
    if (!post) { const [px, pz] = on(s * (width / 2 + 0.45), 0.3); post = [px, pz, 0.025, true]; }
    // Short of a parked car, if one is in the way.
    const dx = post[0] - lx, dz = post[1] - lz, D = Math.hypot(dx, dz) || 1;
    for (let d = 0.5; d < D; d += 0.25) if (cars.length && carAt(lx + dx / D * d, lz + dz / D * d, cars, 0.12)) { post = d > 1.4 ? [lx + dx / D * (d - 0.35), lz + dz / D * (d - 0.35), 0.025, true] : null; break; }
    if (!post) continue;
    const g = standAt(post[0], post[1]), ux = (lx - post[0]) / D, uz = (lz - post[1]) / D, px = post[0] + ux * (post[2] + 0.01), pz = post[1] + uz * (post[2] + 0.01), L = Math.hypot(px - lx, pz - lz);
    if (post[3] && legs + 2 <= MAX_LEGS) {
      put(M.leg, legs++, post[0], g, post[1], h, 0.045, 1.16, 0.045); put(M.leg, legs++, post[0], g, post[1], h, 0.42, 0.05, 0.42);
      M.leg.count = legs; M.leg.instanceMatrix.needsUpdate = true; M.leg.boundingSphere = null;
    }
    const tie = g + y0 + r() * 0.08;
    strip([px, tie, pz], [lx, leg + y0, lz], L * (0.018 + 0.022 * r()));
    if (low) strip([px, tie - 0.42 - r() * 0.08, pz], [lx, leg + y0 - 0.45, lz], L * (0.02 + 0.035 * r()));
    end([px, tie, pz], [ux, uz], 0.3 + r() * 0.45);
    if (r() < 0.5) end([lx + sn * -0.03, leg + y0, lz + cs * -0.03], [-ux, -uz], 0.2 + r() * 0.3);
  }
  // Cones across the road each side of the board, not quite in line; now and then one has gone over.
  for (const s of [-1, 1]) for (let a = 1.5 + r() * 0.4; a < width / 2 - 0.25; a += 2.2 + r() * 0.9) {
    const [px, pz] = on(s * a, 0.15 + r() * 0.5); if (carAt(px, pz, cars)) continue;
    const y = groundAt(px, pz), q = r() * 6.28, c = Math.cos(q), d = Math.sin(q);
    if (r() < 0.05) C.push(px, y + 0.16, pz, 0, c * 0.2, 0.98, d * 0.2, 1, c * 0.98, -0.2, d * 0.98, 0, 0.98 * d, 0, -0.98 * c, 0, 1, 1, 1, -0.6);
    else C.push(px, y, pz, 0, c, 0, -d, 1, 0, 1, 0, 0, d, 0, c, 0, 1, 1, 1, -0.6);
  }
  row.tapes = new Float32Array(T); row.cones = new Float32Array(C);
}
const fill = (m, list) => { let n = 0; for (const A of list) { const k = A.length / F; if (n + k > m.max) break; m.array.set(A, n * F); n += k; } m.show(n); return n; };
onFar((p, all) => {
  if (!M || all || !group.visible) return;
  if (at && Math.abs(p.x - at.x) + Math.abs(p.y - at.y) + Math.abs(p.z - at.z) < MOVE) return;
  (at ||= new THREE.Vector3()).copy(p);
  const near = rows.map(q => [Math.hypot(q.at[0] - p.x, p.y - groundAt(q.at[0], q.at[1]), q.at[1] - p.z), q]).filter(q => q[0] < CONE_FAR + MOVE).sort((a, b) => a[0] - b[0]);
  for (const [, q] of near) if (!q.tapes) dress(q);
  fill(tapes, near.filter(q => q[0] < TAPE_FAR + MOVE).map(q => q[1].tapes)); fill(cones, near.map(q => q[1].cones));
});
if (import.meta.env?.DEV) window.__closures = { get rows() { return rows; }, get tapes() { return tapes; }, get cones() { return cones; } };
