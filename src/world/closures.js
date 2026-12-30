// Road closures, drawn (illustrative): where the model puts water on a stretch of road, traffic.js closes it from
// junction to junction, and this draws the closure at each dry end, as the photographs of January 2011 show them: tape strung across the
// road from post to post at waist height (red and white, blue and white, or plain white), a few traffic cones, and in the middle a "ROAD
// CLOSED" board over a "WATER OVER ROAD" one on a weighted stand the tape is tied to, with a flashing amber lamp at each top corner.
// And where shallow water stands over a junction, a long run of police tape from signal post to signal post round it, blue and white squares,
// sagging, as at Edward and Margaret Streets on the morning of 13 January 2011 (`strings`). Which junctions had one is not known: drawn by rule.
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
import { S } from "../sim/solver.js";
import { groundAt, rng, cellAt, W } from "./layout.js";
import { standAt, kerbAt } from "./kerb.js";
import { city } from "./city.js";
import { lineAt, highwater, uPlay } from "./highwater.js";
import { onFar } from "./farview.js";
import { vehicles } from "./vehicles.js";
import { SHAPES } from "./carbody.js";
import { dressMesh, tapeGeometry, coneGeometry, F, CHECKS } from "./dressing.js";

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
  rows = []; at = null; junctions = null; shut = null;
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
// traffic arrives from), and the width to span (kerb to kerb). closed: the model's cells under every closed stretch, a Set.
export function drawClosures(list, closed = null) {
  if (!M) return;
  shut = closed; for (const j of junctions || []) j.tapes = null;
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
// A tape's colour and its pattern over `len` metres: police tape in squares, red and white in slanting bands, or plain.
const finish = (c, len) => [...c, c === PLAIN ? -0.45 : c === BLUE ? CHECKS + len / 0.11 : len / 0.24];
function dress(row) {
  const [x, z, h, width] = row.at, sn = Math.sin(h), cs = Math.cos(h), T = [], C = [], r = rng(Math.round(x * 10) * 73856093 ^ Math.round(z * 10) * 19349663);
  const on = (a, b) => [x + cs * a + sn * b, z - sn * a + cs * b];       // a across the road, b toward arriving traffic
  const reach = (width / 2 + 7) ** 2, cars = vehicles().filter(c => c.parked && (c.x0 - x) ** 2 + (c.z0 - z) ** 2 < reach);
  const which = r(), col = which < 0.45 ? RED : which < 0.8 ? BLUE : PLAIN;
  const strip = (a, b, sag, c = col) => {
    const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], L = Math.hypot(...d), l = Math.hypot(d[0], d[2]) || 1;
    T.push(...a, r(), ...d, 1, 0, WIDE, 0, 0, -d[2] / l, 0, d[0] / l, sag, ...finish(c, L));
  };
  const end = (a, out, len) => {                          // a loose end hanging from a knot
    const q = r() * 6.28, tx = Math.cos(q), tz = Math.sin(q);
    T.push(...a, r(), out[0] * 0.1, -len, out[1] * 0.1, 1, tx * WIDE, 0, tz * WIDE, 0, -tz, 0, tx, -1, ...finish(col, len));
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

// ---- Tape round a junction with water over it ----
// The junctions with signals, from their posts (footpath.json): [{ x, z, corners: [[[x, z] …] …] in order round it, tapes }].
let junctions = null, shut = null, strungFor = null;
function findJunctions() {
  const { footpath, meta } = city.data || {}, by = new Map(), out = [];
  for (const s of footpath?.signals || []) for (let k = 5; k < s.length; k += 5) (by.get(s[k + 3]) || by.set(s[k + 3], new Map()).get(s[k + 3])).set(s[0] + "," + s[1], [s[0] - meta.width / 2, s[1] - meta.height / 2]);
  for (const posts of by.values()) {
    const corners = [];                                   // posts within 7.5 m of each other are one corner
    for (const p of posts.values()) (corners.find(c => c.some(q => Math.hypot(q[0] - p[0], q[1] - p[1]) < 7.5)) || corners[corners.push([]) - 1]).push(p);
    if (corners.length < 3) continue;
    const mid = c => [c.reduce((a, p) => a + p[0], 0) / c.length, c.reduce((a, p) => a + p[1], 0) / c.length], ms = corners.map(mid), [x, z] = mid(ms);
    out.push({ x, z, corners: corners.map((c, i) => [Math.atan2(ms[i][1] - z, ms[i][0] - x), c]).sort((a, b) => a[0] - b[0]).map(q => q[1]), tapes: null });
  }
  return out;
}
const SHALLOW = 0.42;                                    // m: the flood's deepest at a post for someone to have waded there with a roll of tape
const highest = (x, z) => { const la = highwater.ready && uPlay.value >= 0 ? lineAt(uPlay.value, x, z) : null; if (la) return la.level * W.vex - groundAt(x, z); const c = cellAt(x, z); return c < 0 ? 0 : S.h[c]; };
// Its tapes: across each street that is closed there and has no closure of its own at that spot, from post to post; one street of four is
// left open, the deepest, as nobody comes that way.
function strings(j) {
  const r = rng(Math.round(j.x * 10) * 83492791 ^ Math.round(j.z * 10) * 2971215073), T = [], sides = [], n = j.corners.length;
  for (let i = 0; i < n && shut; i++) {
    let best = null;
    for (const a of j.corners[i]) for (const b of j.corners[(i + 1) % n]) {
      const L = Math.hypot(a[0] - b[0], a[1] - b[1]); if (L < 7 || L > 27 || (best && best.L <= L)) continue;
      const on = t => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
      if ([0.35, 0.5, 0.65].every(t => (kerbAt(...on(t)) ?? 1) < -0.3)) best = { a, b, L, m: on(0.5) };
    }
    if (!best) continue;
    const { a, b, m } = best, c = cellAt(...m); if (c < 0 || !shut.has(c) || S.h[c] < 0.01) continue;
    if (highest(...a) > SHALLOW || highest(...b) > SHALLOW || rows.some(q => Math.hypot(q.at[0] - m[0], q.at[1] - m[1]) < 9)) continue;
    const o = Math.hypot(m[0] - j.x, m[1] - j.z) || 1; best.deep = highest(m[0] + (m[0] - j.x) / o * 14, m[1] + (m[1] - j.z) / o * 14);
    sides.push(best);
  }
  if (sides.length > 3) sides.splice(sides.reduce((k, q, i) => q.deep > sides[k].deep ? i : k, 0), 1);
  for (const { a, b, L } of sides) {
    const ux = (b[0] - a[0]) / L, uz = (b[1] - a[1]) / L, A = [a[0] + ux * 0.07, 0, a[1] + uz * 0.07], B = [b[0] - ux * 0.07, 0, b[1] - uz * 0.07];
    A[1] = standAt(a[0], a[1]) + 1.12 + 0.16 * r(); B[1] = standAt(b[0], b[1]) + 1.12 + 0.16 * r();
    const run = (p, q, sag) => { const d = [q[0] - p[0], q[1] - p[1], q[2] - p[2]], l = Math.hypot(d[0], d[2]); T.push(...p, r(), ...d, 1, 0, 0.085, 0, 0, -d[2] / l, 0, d[0] / l, sag, ...finish(BLUE, L)); };
    run(A, B, L * (0.02 + 0.016 * r()));
    if (r() < 0.35) run([A[0], A[1] - 0.4, A[2]], [B[0], B[1] - 0.36, B[2]], L * (0.012 + 0.016 * r()));
    for (const [p, s] of [[A, 1], [B, -1]]) if (r() < 0.75) {    // a loose end at the knot
      const len = 0.25 + r() * 0.6, q = r() * 6.28, tx = Math.cos(q), tz = Math.sin(q);
      T.push(...p, r(), ux * s * 0.08, -len, uz * s * 0.08, 1, tx * 0.085, 0, tz * 0.085, 0, -tz, 0, tx, -1, ...finish(BLUE, len));
    }
  }
  return new Float32Array(T);
}
const fill = (m, list) => { let n = 0; for (const A of list) { const k = A.length / F; if (n + k > m.max) break; m.array.set(A, n * F); n += k; } m.show(n); return n; };
onFar((p, all) => {
  if (!M || all || !group.visible) return;
  const now = highwater.ready ? uPlay.value : -2; if (now !== strungFor) { strungFor = now; for (const j of junctions || []) j.tapes = null; at = null; }   // (another flood, or its highest water has just come in)
  if (at && Math.abs(p.x - at.x) + Math.abs(p.y - at.y) + Math.abs(p.z - at.z) < MOVE) return;
  (at ||= new THREE.Vector3()).copy(p);
  const near = rows.map(q => [Math.hypot(q.at[0] - p.x, p.y - groundAt(q.at[0], q.at[1]), q.at[1] - p.z), q]).filter(q => q[0] < CONE_FAR + MOVE).sort((a, b) => a[0] - b[0]);
  for (const [, q] of near) if (!q.tapes) dress(q);
  junctions ||= findJunctions();
  const round = junctions.filter(j => Math.hypot(j.x - p.x, p.y - groundAt(j.x, j.z), j.z - p.z) < TAPE_FAR + MOVE).map(j => j.tapes ||= strings(j));
  fill(tapes, near.filter(q => q[0] < TAPE_FAR + MOVE).map(q => q[1].tapes).concat(round)); fill(cones, near.map(q => q[1].cones));
});
if (import.meta.env?.DEV) window.__closures = { get rows() { return rows; }, get tapes() { return tapes; }, get cones() { return cones; } };
