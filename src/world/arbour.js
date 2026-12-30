// The Grand Arbour at South Bank (Denton Corker Marshall, 2000): its steel blades, its yellow ribbon canopy and its bougainvillea, laid
// along OSM's "Grand Arbour" line for southbank.js to draw. Drawing only: the flow model never sees it.
//
// Measured (the State's 2019 LiDAR point cloud, read as cross-sections every 6 to 12 m along the line, written in below as ROWS and
// RIBBON): where each of the two rows of blades stands from the line, how high and how far over the walk they reach, which way their
// tips curl, how thick the creeper is on them; where the ribbon runs, 3 m up, and how wide it is. It has three runs on the river side,
// 40% of the length drawn here, and none in the last 90 m to the Wheel. The bare blades on the river side by the Wheel are the
// survey's own, one by one (but for one it missed, at 956.6). Photographs on Wikimedia Commons (2008 to 2020), three of them with their places, show the same.
// By eye from those photographs: a blade is a flat box, broad across the walk and tapering to a point, in galvanised grey; the
// ribbon is lapped plates; the creeper grows in bands along wires between the blades, magenta to purple with green between.
// A guess: a blade's 58 cm at the foot and 20 cm of thickness; the plates' length, thickness and three tones, and their paler tops; the
// brackets; the first 40 m from the south (under trees in the survey); and which stretch flowers, in which colour.
//
// Close to (nearer and fewer on phones) the creeper is sprays of leaves and bracts (leaves.js's cards) over the garlands drawn for the distance,
// which shrink away where the sprays are.
import * as THREE from "three/webgpu";
import { mergeVertices } from "three/addons/utils/BufferGeometryUtils.js";
import { rng } from "./layout.js";
import { cardGeometry, leafMesh, leaves, packColour, packKind, STRIDE } from "./leaves.js";
import { sendFirst } from "../render/upload.js";

// ---------- as surveyed ----------
// Metres along the line from its south end; offsets across it, + toward the river. A section: at, the foot's offset, the crown's offset,
// the crown's height, the way the blade points there (degrees from level, over the walk; 90 straight up), how far its tip turns on
// from that (+ back outward, − over and down), the tip's length, the creeper (0 none … 1 thick). Runs of sections, a row at a time.
const N8 = a => { const o = []; for (let k = 0; k < a.length; k += 8) o.push(a.slice(k, k + 8)); return o; };
const ROWS = [
  [ // the river side
    [0, 2, -.4, 3.8, 15, -30, 1, .5, 54, 2, -.4, 3.9, 15, -30, 1, .6, 78, 1.5, -1.2, 4.2, 10, -40, 1.2, .9, 102, .2, -1.9, 4.5, 10, -60, 1.4, .9, 114, -.3, -2.6, 4.5, 10, -50, 1.3, .9,
      126, .9, -1.3, 4.3, 10, -30, 1, .9, 138, 2, -1.1, 4.7, 10, -30, 1, .9, 162, 2.3, -1.7, 4.7, 10, -30, 1, .9, 174, 1.9, -.9, 4.6, 15, -20, 1, .7, 186, 1.8, -1.6, 5.6, 15, -20, 1, .7,
      198, 1.6, -1.2, 5.4, 15, -20, 1, .9, 210, 1.7, -.6, 6, 15, -20, 1, 1, 222, 4.6, .9, 6.2, 10, -30, 1.2, 1, 234, 4.9, 2, 6, 5, -40, 1.4, 1, 246, 6.9, 3.8, 5.6, 5, -50, 1.5, 1,
      270, 7.5, 4.2, 5.5, 5, -50, 1.5, 1, 282, 7.7, 3.8, 5.6, 5, -50, 1.5, 1, 294, 8.6, 4.3, 5.2, 5, -40, 1.4, 1, 306, 7.5, 3.6, 5, 5, -30, 1.4, .9, 318, 5.7, .9, 4.5, 5, -20, 1.2, .9,
      330, 4.2, .3, 5, 15, -20, 1, .9, 342, 3.2, -1, 5.5, 20, -20, 1, .8, 354, .8, -.5, 6.5, 70, -20, 1.2, .8, 366, 1.3, .5, 6.8, 80, 60, 1.6, .7, 373, 1.7, .4, 6.8, 75, 50, 1.6, .5],
    [385, 4.6, .4, 6.8, 45, -20, 1, .2, 405, 6.2, .3, 6.8, 45, -20, 1, .2],
    [516, 6.2, 2.4, 4.7, 85, 70, 2, .3, 528, 6.2, 2.3, 4.8, 85, 60, 1.9, .3, 540, 5.9, 1.5, 5.4, 60, 30, 1.4, .5, 552, 5, .5, 5.6, 40, 0, 1.1, .5, 564, 4.3, -.8, 5.2, 20, -20, 1, .6,
      576, 4.6, -1.4, 5, 10, -20, 1, .6, 588, 4.8, -1, 4.8, 10, -20, 1, .6, 600, 5.2, 0, 4.4, 10, -20, 1, .6, 612, 5.7, .7, 4.4, 10, -20, 1, .7, 629, 5.1, -.2, 5, 15, -20, 1, .7],
    [632, .6, -1.6, 5.1, 40, -20, 1.2, .6, 654, 0, -1.4, 4.8, 40, -20, 1.2, .6, 666, -.1, -1, 4.9, 45, -20, 1.2, .6, 678, .6, -.7, 5.7, 45, -20, 1.3, .7, 696, .9, -.8, 6.6, 50, -20, 1.4, .7],
    [698, 2.8, .1, 5.2, 10, -40, 1.6, .5, 714, 4.2, .6, 5, 5, -40, 1.8, .6, 726, 3.8, 1.6, 6, 45, 60, 2, .7, 738, 3.7, .6, 5.1, 20, 20, 1.8, .7, 750, 3, -.1, 5.5, 20, 10, 1.5, .6,
      776, 2.9, 0, 5.6, 45, 0, 1.4, .5, 786, 2.2, -.4, 6.1, 70, 40, 2, .6, 798, 2.5, -1.1, 6.1, 40, 0, 1.4, .6, 810, 2.2, -.6, 5.7, 10, -30, 1.3, .6, 822, 2.1, -.7, 5.3, 10, -30, 1.2, .5,
      836, 2, -1.1, 5.3, 15, -20, 1.2, .5, 846, 4.4, .5, 6.1, 40, 30, 1.6, .5, 858, 4.8, 1.5, 5.3, 85, 60, 2.1, .5, 870, 4.3, .3, 4.3, 20, 0, 1, .8, 882, 3.7, .5, 4.1, 15, -10, .9, .8,
      894, 4.6, 1.2, 4.1, 10, -10, .8, 1, 906, 4.9, 1.9, 4.3, 10, 0, .9, 1, 918, 6.2, 1.8, 4.8, 20, 0, 1, 1, 926, 6.5, 1.7, 6, 35, 0, 1.2, .9, 932.6, 6.7, 2.2, 6.5, 60, 30, 1.5, .7],
    [935, 5, 3.3, 5.8, 95, 80, 2.2, 0, 939.2, 5.1, 3.9, 5.8, 95, 75, 2.3, 0, 942.8, 5.3, 4.3, 5.8, 95, 75, 2.3, 0, 946.3, 5.6, 4.7, 5.6, 95, 70, 2.6, 0, 949.8, 6.1, 5.4, 5.8, 95, 100, 2.4, 0,
      953.2, 6.9, 6.4, 5.9, 95, 110, 2.6, 0, 960, 8.7, 8, 6, 95, 110, 2.6, 0],
  ].map(N8),
  [ // the city side
    [83, -5.5, -2.7, 6.8, 5, -150, 3, .8, 102, -5.6, -3, 6.6, 5, -190, 3.4, .9, 114, -6, -3.5, 6.8, 5, -190, 3.4, .9, 126, -5.6, -2.3, 6.8, 5, -170, 3.2, .9, 138, -4.6, -1.6, 6.8, 5, -150, 3, .9, 157, -5.4, -2.4, 6.3, 5, -120, 2.6, .9],
    [191, -4.2, -1.4, 5.3, 10, -40, 1.2, .9, 210, -3.3, -.7, 6.1, 10, -40, 1.2, 1, 222, -2.9, .7, 6.6, 10, -40, 1.4, 1, 234, -3.5, -.6, 6.7, 5, -60, 2, 1, 246, -3.5, -1.4, 6.4, 5, -70, 2.4, 1, 258, -4.2, -1.7, 6.9, 5, -70, 2.4, 1,
      270, -4.9, -2, 6.9, 5, -70, 2.4, 1, 282, -6.2, -3.4, 7.4, 5, -60, 2.8, 1, 294, -5.6, -2.3, 7, 5, -50, 2.6, 1, 306, -5.8, -2.7, 5.6, 5, -20, 2.4, 1, 318, -6.8, -3, 5.1, 5, -30, 2.2, .9, 330, -6.2, -2.3, 5, 10, -20, 1.6, .9, 343, -6, -1.6, 5.6, 15, -20, 1.2, .8],
    [380, -4.6, -1.2, 7, 40, -30, 1, .6, 390, -4.5, -.5, 7, 30, -40, 1.2, .8, 402, -2.4, .2, 7.3, 30, -40, 1.4, .8, 414, -2.2, .4, 7.3, 10, -50, 2.4, .7, 426, -1.1, .5, 6.5, 50, 0, 2.2, .5, 438, -.7, 1.8, 6.2, 35, 0, 2.4, .8,
      450, -.1, 3, 5.2, 35, -5, 1.4, .8, 462, -.4, 3, 5.2, 35, -5, 1.4, .8, 474, -1.6, 1.6, 6, 35, 0, 2.2, .7, 486, -2.8, -.5, 7.4, 40, -40, 1.5, .9, 498, -3.2, -.9, 7.5, 50, -30, 1.4, .9, 510, -2.9, -.2, 7, 65, 0, 1.4, .6,
      522, -2.4, .3, 6.9, 55, -10, 1.7, .4, 533, -2.4, .4, 6.8, 50, -10, 1.7, .4],
    [565, -5.6, -1.6, 5.2, 20, -10, 1, .6, 576, -7.5, -2.6, 4.9, 10, -10, 1, .6, 588, -8.6, -4, 4.6, 10, -10, 1, .5, 598, -8.6, -5, 5.2, 20, -20, 1.2, .5, 606, -7.6, -5, 6.2, 30, -40, 1.6, .5, 614, -6.7, -3, 4.6, 10, -10, 1, .6,
      624, -4.9, -1.2, 5.2, 15, -10, 1, .6, 636, -4.5, -1.7, 5.4, 15, -10, 1.2, .6, 654, -3.7, -1.5, 4.9, 15, -10, 1.2, .6, 666, -4, -1.1, 4.9, 15, -20, 1.2, .6, 678, -3.6, -.9, 5.9, 10, -40, 1.6, .7, 689, -4, -1, 7, 10, -80, 2.4, .7],
    [768, -3.4, -.6, 6.4, 70, 40, 2, .5, 786, -2.9, -1.1, 6.7, 85, 40, 2.2, .5, 798, -3.9, -.3, 5.1, 30, -10, 1, .6, 807, -4.1, -.5, 5, 30, -10, 1, .5],
    [861, -4.4, 0, 4.6, 20, 0, 1, .8, 870, -4.4, .3, 4.2, 15, 0, 1, .9, 882, -3.2, .5, 4.1, 15, 0, .9, .8, 894, -2.7, 1.2, 4.1, 10, 0, .8, 1, 906, -2.3, 1.9, 4.3, 10, 0, .9, .9, 918, -2.7, 1.8, 4.7, 15, 0, 1, .9,
      926, -3.2, .6, 6, 40, -30, 1.2, .9, 932, -3.9, -.5, 6.8, 60, -20, 1.5, .85, 940, -4.5, -1.9, 6.8, 80, 30, 1.8, .85, 948.5, -5.2, -2.2, 6.8, 80, 40, 2.2, .8],
  ].map(N8)];
// The ribbon: at, its two edges' offsets, its height. It hangs inside the river row but for 632 to 696 and the last
// run, outside it, and rises away from the row that carries it: 5 cm in a metre toward the walk inside, 8 cm toward the river outside.
const RIBBON = [[230, 1.7, 4.4, 3, 246, 2.6, 5.5, 2.8, 258, 2.6, 5.2, 2.7, 270, 3, 6.2, 2.7, 282, 2.6, 5.9, 2.65, 294, 2.4, 5.4, 2.9, 306, 1.9, 5.3, 2.9, 318, .4, 4.3, 3, 330, -1, 2, 3, 338, -1.3, 1.2, 3],
  [566, 0, 1.6, 3, 570, 0, 2, 3, 582, -.8, 2.3, 3.2, 594, -.4, 2.5, 3.2, 606, .4, 4, 3.3, 618, .5, 3.9, 3.2, 630, 0, 3.4, 3.2, 642, .3, 3, 3.05, 654, 0, 2.9, 3.05, 666, -.2, 2.9, 3.1, 678, .3, 3.1, 3.1, 690, .7, 3.1, 3.1,
    702, -.8, 1.8, 3, 714, 0, 3.1, 3.1, 726, 0, 3.4, 3.1, 738, -.5, 2.3, 3.1, 750, -.9, 2.2, 3.1, 762, 0, 2.4, 3.1, 768, .6, 2.2, 3.1],
  [790, .6, 1.8, 3.05, 798, .9, 3.5, 3.1, 804, 1.6, 4.3, 3.05, 810, 2.1, 4.9, 3, 822, 2.1, 4.9, 3, 834, 2, 4.5, 3, 846, 3, 4.5, 3.1, 858, 3.3, 4.4, 3, 868, 3.4, 4, 3]]
  .map(a => { const o = []; for (let k = 0; k < a.length; k += 4) o.push(a.slice(k, k + 4)); return o; });
// Where the blades stand along it: 4 m apart from the south, a little closer from 886, and the survey's own by the Wheel.
const POSTS = [];
for (let s = 2; s < 884; s += 4) POSTS.push(s);
for (let s = 886; s < 934; s += 3.65) POSTS.push(s);
POSTS.push(935.6, 939.2, 942.8, 946.3, 949.8, 953.2, 956.6, 960);

// A run's section at s (null outside it).
function at(run, s, slack = 0) {
  const n = run.length - 1;
  if (s < run[0][0] - slack || s > run[n][0] + slack) return null;
  let k = 0; while (k < n - 1 && s > run[k + 1][0]) k++;
  const a = run[k], b = run[k + 1], t = Math.max(0, Math.min(1, (s - a[0]) / (b[0] - a[0])));
  return a.map((v, i) => v + (b[i] - v) * t);
}
// A blade's middle line from foot to tip: [offset, height, along it, toward the tip (offset, height)], up in a curve to the crown (m1
// pieces), then the tip, turning on evenly (a piece every `fine` degrees).
function curve([, F, C, H, lean, turn, tip], m1, fine) {
  const d = Math.sign(C - F) || 1, a = lean * Math.PI / 180, wide = Math.abs(C - F), k = 0.5 * wide * Math.abs(Math.cos(a)) + 0.35 * H * Math.sin(a), out = [];
  const X = [F, F, C - d * Math.cos(a) * k, C], Y = [0, H * 0.52, H - Math.sin(a) * k, H];
  const bez = (p, t) => { const u = 1 - t; return u * u * u * p[0] + 3 * u * u * t * p[1] + 3 * u * t * t * p[2] + t * t * t * p[3]; };
  for (let i = 0; i <= m1; i++) out.push([bez(X, i / m1), bez(Y, i / m1)]);
  const m2 = Math.max(2, Math.ceil(Math.abs(turn) / fine)); let [o, h] = out[m1];
  for (let i = 0; i < m2; i++) { const q = a + turn * Math.PI / 180 * (i + 0.5) / m2; o += d * Math.cos(q) * tip / m2; h += Math.sin(q) * tip / m2; out.push([o, h]); }
  let l = 0;
  out.forEach((p, i) => { if (i) l += Math.hypot(p[0] - out[i - 1][0], p[1] - out[i - 1][1]); p[2] = l; });
  out.forEach((p, i) => { const q = out[Math.min(out.length - 1, i + 1)], r = out[Math.max(0, i - 1)], L = Math.hypot(q[0] - r[0], q[1] - r[1]) || 1; p[3] = (q[0] - r[0]) / L; p[4] = (q[1] - r[1]) / L; });
  return out;
}
// The point along a blade's line at length l.
function along(path, l) { let k = 1; while (k < path.length - 1 && path[k][2] < l) k++; const a = path[k - 1], b = path[k], t = Math.max(0, Math.min(1, (l - a[2]) / (b[2] - a[2] || 1))); return a.map((v, i) => v + (b[i] - v) * t); }

// How far either side of the line the walk goes at s, [city side, river side] (southbank.js's ribbon draws it): between the two rows'
// feet, or inside the one row there is, 3.4 to 6.5 m wide.
export function walkSides(s) {
  let l = 0, r = 0; for (const d of [-6, -3, 0, 3, 6]) { const [a, b] = between(s + d); l += a / 5; r += b / 5; }   // (eased, where a row starts or stops)
  return [l, r];
}
function between(s) {
  const foot = row => { for (const run of row) { const v = at(run, s, 1.5); if (v) return v[1]; } return null; };
  const r = foot(ROWS[0]), l = foot(ROWS[1]);
  let a = l == null ? (r == null ? -2.2 : Math.min(-2.2, r - 4.8)) : l + 0.25, b = r == null ? Math.max(2.2, a + 4.4) : r - 0.25;
  if (b - a > 6.5) a = b - 6.5;
  if (b - a < 3.4) { const m = (a + b) / 2; a = m - 1.7; b = m + 1.7; }
  return [-a, b];
}

// ---------- laying it out ----------
// line: flat [x, y, …] in local metres; gy(x, y) the ground's height; wx, wz local to world; free(x, y) whether a blade may stand there.
// Gives the blades (one geometry a stretch: position, normal, color, glow, as southbank.js's solid pieces), the ribbon's plates in three
// tones ([tone, tops, the rest], unindexed) and the creeper's garlands [x, y, z, half length, half height, half depth, turn, purple 0–1,
// flowers 0–1], from the south to the Wheel; feet: each blade's corners on the ground, for what stops the walker.
export function layArbour({ line, gy, wx, wz, free, low }) {
  const seg = []; let len = 0;
  for (let i = 0; i + 3 < line.length; i += 2) { const dx = line[i + 2] - line[i], dy = line[i + 3] - line[i + 1], L = Math.hypot(dx, dy); if (L < 1e-6) continue; seg.push([len, line[i], line[i + 1], dx / L, dy / L, L]); len += L; }
  const point = s => { let k = 0; while (k < seg.length - 1 && s > seg[k + 1][0]) k++; const [s0, x, y, tx, ty, L] = seg[k], u = Math.max(0, Math.min(L, s - s0)); return [x + tx * u, y + ty * u]; };
  // At s: the point, and the way along (smoothed over 5 m, so the line's corners don't turn neighbours into each other).
  const frame = s => { const [x, y] = point(s), a = point(s - 2.5), b = point(s + 2.5), L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return [x, y, (b[0] - a[0]) / L, (b[1] - a[1]) / L]; };
  const r = rng(6203), smooth = (seed, step) => { const q = rng(seed), v = Array.from({ length: Math.ceil(len / step) + 3 }, () => q()); return s => { const u = s / step, k = Math.floor(u), t = u - k, e = t * t * (3 - 2 * t); return v[k] + (v[k + 1] - v[k]) * e; }; };

  // The blades. A ring of a box at every point of the curve, each side with corners of its own.
  const STRETCH = 240, parts = [], feet = [], steel = new THREE.Color("#a2a9ac");
  const part = s => (parts[Math.min(3, Math.floor(s / STRETCH))] ||= { pos: [], nor: [], col: [], idx: [] });
  const quad = (P, a, b, c, d, n, k) => { const at = P.pos.length / 3; for (const v of [a, b, c, d]) P.pos.push(...v), P.nor.push(...n), P.col.push(steel.r * k, steel.g * k, steel.b * k); P.idx.push(at, at + 2, at + 1, at, at + 3, at + 2); };
  const m1 = low ? 5 : 10, fine = low ? 42 : 24;
  for (const s of POSTS) for (const row of ROWS) for (const run of row) {
    const sec = at(run, s, 0.7); if (!sec) continue;
    const [x, y, tx, ty] = frame(s), nx = -ty, ny = tx, fx = x + nx * sec[1], fy = y + ny * sec[1];
    if (!free(fx, fy)) continue;
    feet.push([[1, 1], [-1, 1], [-1, -1], [1, -1]].flatMap(([i, j]) => [fx + nx * 0.29 * i + tx * 0.1 * j, fy + ny * 0.29 * i + ty * 0.1 * j]));
    sec[3] *= 0.97 + r() * 0.06; sec[5] += (r() - 0.5) * 14;             // no two quite alike
    const base = gy(x, y), sink = Math.min(0, gy(fx, fy) - base) - 0.25, path = curve(sec, m1, fine), all = path[path.length - 1][2], P = part(s), tone = 0.94 + r() * 0.12;
    path[0][1] = sink;
    const n0 = P.pos.length / 3;
    path.forEach(([o, h, l, dv, dh]) => {
      const u = l / all, w = (0.05 + 0.53 * (1 - Math.pow(u, 1.3))) / 2, t = (0.07 + 0.13 * (1 - u)) / 2, k = tone * (h < 1 ? 0.8 + 0.2 * Math.max(0, h) : 1);
      // across the blade (in the plane of its curve) and through it (along the walk)
      const ax = -dh * nx, ay = dv, az = -dh * ny, cx = wx(x + nx * o), cy = base + h, cz = wz(y + ny * o);
      const p = (i, j) => [cx + ax * w * i + tx * t * j, cy + ay * w * i, cz + az * w * i + ty * t * j];
      for (const [i, j, i2, j2, n] of [[1, -1, 1, 1, [ax, ay, az]], [1, 1, -1, 1, [tx, 0, ty]], [-1, 1, -1, -1, [-ax, -ay, -az]], [-1, -1, 1, -1, [-tx, 0, -ty]]]) for (const v of [p(i, j), p(i2, j2)]) { P.pos.push(...v); P.nor.push(...n); P.col.push(steel.r * k, steel.g * k, steel.b * k); }
    });
    for (let q = 0; q + 1 < path.length; q++) for (let f = 0; f < 4; f++) { const a = n0 + q * 8 + f * 2; P.idx.push(a, a + 9, a + 1, a, a + 8, a + 9); }
    // A bracket from the blade to the ribbon it carries.
    if (row === ROWS[0]) for (const rib of RIBBON) {
      const v = at(rib, s); if (!v) continue;
      const h = v[3] - 0.12; let k = 1; while (k < path.length - 1 && path[k][1] < h) k++;
      const o = path[k - 1][0] + (path[k][0] - path[k - 1][0]) * (h - path[k - 1][1]) / (path[k][1] - path[k - 1][1]), to = o > v[2] ? v[1] + 0.4 : o < v[1] ? v[2] - 0.4 : (v[1] + v[2]) / 2;
      const e = (off, up, side) => [wx(x + nx * off) + tx * side, base + h + up, wz(y + ny * off) + ty * side], sg = Math.sign(to - o) || 1;
      quad(P, e(o, -0.07, -0.05 * sg), e(to, -0.04, -0.05 * sg), e(to, -0.04, 0.05 * sg), e(o, -0.07, 0.05 * sg), [0, -1, 0], 0.9);
      quad(P, e(o, -0.07, 0.05 * sg), e(to, -0.04, 0.05 * sg), e(to, 0.05, 0.05 * sg), e(o, 0.07, 0.05 * sg), [tx * sg, 0, ty * sg], 0.9);
      quad(P, e(o, 0.07, -0.05 * sg), e(to, 0.05, -0.05 * sg), e(to, -0.04, -0.05 * sg), e(o, -0.07, -0.05 * sg), [-tx * sg, 0, -ty * sg], 0.9);
    }
  }
  const blades = parts.filter(Boolean).map(P => {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(P.pos, 3)); g.setAttribute("normal", new THREE.Float32BufferAttribute(P.nor, 3));
    g.setAttribute("color", new THREE.Float32BufferAttribute(P.col, 3)); g.setAttribute("glow", new THREE.BufferAttribute(new Float32Array(P.pos.length / 3), 1)); g.setIndex(P.idx);
    return g;
  });

  // The ribbon: plates 1.4 m long, each lying a little lower at one end, over the next.
  const THICK = 0.07, tilt = s => s > 780 ? 0.08 : -0.05 + 0.13 * Math.max(0, Math.min(1, (s - 628) / 10, (700 - s) / 10));
  const TONES = [0.93, 1, 1.07], tops = TONES.map(() => []), rest = TONES.map(() => []), q_ = rng(6211), tri = (to, a, b, c) => to.push(...a, ...b, ...c);
  for (const rib of RIBBON) {
    const s0 = rib[0][0], n = Math.round((rib[rib.length - 1][0] - s0) / 1.4), step = (rib[rib.length - 1][0] - s0) / n;
    for (let k = 0; k < n; k++) {
      const tone = (q_() * 3) | 0;
      const end = (s, up) => { const [, a, b, h] = at(rib, s, 1), [x, y, tx, ty] = frame(s), g = gy(x, y), k = tilt(s), p = (o, z) => [wx(x - ty * o), g + h + z + k * (o - (a + b) / 2), wz(y + tx * o)]; return [p(a, up), p(b, up), p(a, up + THICK), p(b, up + THICK)]; };
      const A = end(s0 + k * step - 0.05, 0.05), B = end(s0 + (k + 1) * step, 0);
      // (Each side wound to face away from the plate's middle.)
      const mid = [0, 1, 2].map(i => (A[0][i] + A[3][i] + B[0][i] + B[3][i]) / 4), u = new THREE.Vector3(), v = new THREE.Vector3();
      const box = (to, a, b, c, d) => {
        u.set(c[0] - a[0], c[1] - a[1], c[2] - a[2]).cross(v.set(d[0] - b[0], d[1] - b[1], d[2] - b[2]));
        if (u.x * (a[0] + c[0] - 2 * mid[0]) + u.y * (a[1] + c[1] - 2 * mid[1]) + u.z * (a[2] + c[2] - 2 * mid[2]) < 0) [b, d] = [d, b];
        tri(to, a, b, c); tri(to, a, c, d);
      };
      box(tops[tone], A[2], B[2], B[3], A[3]); box(rest[tone], A[0], A[1], B[1], B[0]);
      box(rest[tone], A[0], A[2], A[3], A[1]); box(rest[tone], B[0], B[1], B[3], B[2]); box(rest[tone], A[0], B[0], B[2], A[2]); box(rest[tone], A[1], A[3], B[3], B[1]);
    }
  }
  const sheet = p => { const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.Float32BufferAttribute(p, 3)); g.computeVertexNormals(); return g; };

  // The creeper: garlands along the wires, about 0.9 m apart up the blades, thickest over the walk, thinner where the survey found less,
  // with gaps; and a thick green growth up from the ground at some blades' feet. Flowers come and go along it, a plant every few metres.
  const garlands = [], flower = [smooth(311, 8), smooth(312, 8)], hue = [smooth(411, 15), smooth(412, 15)], thick = [smooth(511, 6), smooth(512, 6)], STEP = low ? 3.6 : 2, WIRE = low ? 1 : 0.92, big = low ? 1.25 : 1;
  ROWS.forEach((row, w) => row.forEach(run => {
    const from = run[0][0], to = run[run.length - 1][0];
    for (let s = from; s <= to; s += STEP) {
      const sec = at(run, s); if (!sec || sec[7] <= 0) continue;
      const path = curve(sec, 6, 40), crown = path[6][2], top = crown + (sec[5] < 0 ? Math.min(sec[6], 1.4) * 0.6 : 0);
      for (let l = 2.4, j = 0; l <= top; l += WIRE, j++) {
        const keep = r(), s1 = Math.max(from, Math.min(to, s + (r() - 0.5) * 1.4)), a = r(), b = r(), c = r();
        if (keep > sec[7] * (0.3 + 0.8 * thick[w](s + j * 37 % 60)) * (0.5 + 0.65 * l / top)) continue;
        const [o, h, , dv, dh] = along(path, low ? Math.min(top, l + (b - 0.5) * 0.7) : l), [x, y, tx, ty] = frame(s1), inw = Math.sign(sec[2] - sec[1]) || 1;
        // outward from the walk, off the wire (phones: up and down a little too, or the bare garlands stack like shelves)
        let ux = dh, uy = -dv; if (-ux * inw + uy < 0) { ux = -ux; uy = -uy; }
        const off = o + ux * (0.04 + 0.18 * a), up = h + uy * (0.04 + 0.18 * a), px = x - ty * off, py = y + tx * off;
        if (!free(px, py)) continue;
        const deep = 0.42 + 0.2 * b, thin = 0.24 + 0.1 * c, high = Math.abs(dh) * deep + Math.abs(dv) * thin, broad = Math.abs(dv) * deep + Math.abs(dh) * thin, u = l / top;
        garlands.push([wx(px), gy(x, y) + up, wz(py), (1 + 0.45 * a) * big, high * big, broad * big, Math.atan2(-ty, tx) + (c - 0.5) * 0.8, hue[w](s1), Math.max(0.02, Math.min(0.88, (flower[w](s1) * 1.1 - 0.05) * (0.2 + 0.95 * u)))]);
      }
    }
    for (const s of POSTS) {
      const sec = at(run, s), k = r(), a = r(), b = r(); if (!sec || k > sec[7] * 0.4) continue;
      const [x, y, tx, ty] = frame(s + 0.3), out = Math.sign(sec[1] - sec[2]) || 1;
      for (const [h, hi, wide] of [[0.9, 1.1, 0.5], [2.4, 1, 0.42]]) {
        const o = sec[1] + out * (0.34 + 0.1 * a) + (h > 2 ? -out * 0.18 : 0), px = x - ty * o, py = y + tx * o; if (!free(px, py)) continue;
        garlands.push([wx(px), gy(px, py) + h, wz(py), wide + 0.25 * b, hi, 0.4, Math.atan2(-ty, tx), hue[w](s), h > 2 ? 0.25 : 0.05]);
      }
    }
  }));
  return { blades, feet, ribbon: TONES.map((k, i) => [k, sheet(tops[i]), sheet(rest[i])]), garlands: garlands.sort((a, b) => b[2] - a[2]) };
}

// A garland a metre from its middle to each end and to its rim: three bunches of leaves run together along it, each knocked out of shape,
// with sprigs standing out of them, so it is leafy at its edge and never a ball: about 85 triangles, or 95 on phones, which have no sprays to cover it.
export function garlandGeometry(seed, sprigs = 16) {
  const r = rng(seed), balls = [[-0.56, 0.05, 0.08, 0.5], [0.02, -0.04, -0.08, 0.6], [0.58, 0.06, 0.06, 0.48]], pos = [], nor = [], n = new THREE.Vector3(), t = new THREE.Vector3(), b = new THREE.Vector3();
  const inside = (x, y, z, me) => balls.some((o, i) => i !== me && ((x - o[0]) / o[3]) ** 2 + ((y - o[1]) / o[3] / 1.45) ** 2 + ((z - o[2]) / o[3] / 1.45) ** 2 < 0.8);
  // (Lit from the garland's own middle line outward.)
  const lit = (x, y, z) => { n.set(x * 0.45, y + 0.12, z).normalize(); nor.push(n.x, n.y, n.z); };
  balls.forEach(([cx, cy, cz, R], me) => {
    const g = new THREE.IcosahedronGeometry(1, 0); g.deleteAttribute("normal"); g.deleteAttribute("uv");
    const w = mergeVertices(g, 1e-3), p = w.attributes.position, v = [], turn = r() * 6.28;
    for (let i = 0; i < p.count; i++) { n.fromBufferAttribute(p, i).applyAxisAngle(t.set(1, 0, 0), turn).applyAxisAngle(t.set(0, 1, 0), turn * 1.7); const k = R * (0.78 + r() * 0.5); v.push([cx + n.x * k, cy + n.y * k * 1.45, cz + n.z * k * 1.45]); }
    const I = w.index.array;
    for (let i = 0; i < I.length; i += 3) { const T = [v[I[i]], v[I[i + 1]], v[I[i + 2]]]; if (T.every(q => inside(...q, me))) continue; for (const q of T) { pos.push(...q); lit(...q); } }
    g.dispose(); w.dispose();
  });
  for (let k = 0; k < sprigs; k++) {
    const me = k % 3, [cx, cy, cz, R] = balls[me], a = r() * 6.28, h = r() * 1.6 - 0.8, w = Math.sqrt(1 - h * h);
    n.set(h, Math.cos(a) * w, Math.sin(a) * w); const at = [cx + n.x * R * 0.9, cy + n.y * R * 1.3, cz + n.z * R * 1.3]; if (inside(...at, me)) continue;
    t.set(1, 0.3 * (r() - 0.5), 0.3 * (r() - 0.5)).multiplyScalar(r() < 0.5 ? -1 : 1).addScaledVector(n, 0.9).normalize(); b.crossVectors(n, t).normalize();
    const L = (0.34 + r() * 0.3) * (sprigs > 16 ? 0.8 : 1), W = L * (0.24 + r() * 0.14), A = at.map((v, i) => v - b.getComponent(i) * W), B = at.map((v, i) => v + b.getComponent(i) * W), T = at.map((v, i) => v + t.getComponent(i) * L);
    for (const q of [A, B, T, B, A, T]) { pos.push(...q); lit(...at); }
  }
  const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
  return g;
}

// ---------- close to: sprays ----------
// Within NEAR metres, every second one past HALF, where the garlands are coming back under them (every spray to 92 m cost 0.36 ms a frame).
// Phones have them closer in and fewer (`?sprays=0` for none), over garlands that keep more of their size (southbank.js).
const PC = { near: 66, half: 36, cap: 4200, move: 9 }, PHONE = { near: 34, half: 17, cap: 1300, move: 5 };
let T = PC;
export const SPRAYS = !(typeof location !== "undefined" && /[?&]sprays=0/.test(location.search));   // (phones only)
// Leaves, and the bracts from magenta to purple; now and then a paler, older one.
const GREEN = ["#2f5223", "#3d6a2c", "#4c7335", "#5f8439", "#7c9742"], MAGENTA = new THREE.Color("#c02a86"), PURPLE = new THREE.Color("#982d9a"), OLD = new THREE.Color("#dd9fd0");
let mesh = null, R = null, N = 0, last = null;

export function buildArbour(group, garlands, low = false) {
  T = low ? PHONE : PC;
  last = null; N = 0; mesh = R = null; if (!garlands.length) return;
  // (Plain numbers into one array: the city is waiting behind the loading card.)
  const r = rng(5107), c = new THREE.Color(), greens = GREEN.map(h => packColour(c.set(h))), kind = packKind(0), many = a => Math.round(3.6 + a * 2.8);
  for (const g of garlands) N += many(g[3]);
  R = new Float32Array(N * STRIDE);
  let o = 0;
  for (const [x, y, z, a, high, broad, turn, purple, flowers] of garlands) {
    const k = many(a), cx = Math.cos(turn), sx = -Math.sin(turn), size = Math.max(1, Math.round((broad + 0.42) * 20)) * 1000 + Math.max(1, Math.round((high + 0.36) * 20));
    for (let i = 0; i < k; i++) {
      // Strung along it, scattered over its height and depth.
      const u = ((i + r()) / k * 2 - 1) * a * 0.95, v = (r() - 0.42) * high * 1.5, w = (r() - 0.5) * broad * 1.5, px = x + cx * u - sx * w, py = y + v, pz = z + sx * u + cx * w;
      const pink = r() < flowers * (v > 0 ? 1.2 : 0.75), tone = 0.85 + r() * 0.45, old = r();
      R[o] = px; R[o + 1] = py; R[o + 2] = pz; R[o + 3] = r() * 6.28; R[o + 4] = 0.44 + r() * 0.24; R[o + 5] = 0.3 + r() * 0.16;
      R[o + 6] = pink ? packColour(c.copy(MAGENTA).lerp(PURPLE, Math.max(0, Math.min(1, purple + (r() - 0.5) * 0.35))).lerp(OLD, old < 0.14 ? 0.45 : 0).multiplyScalar(tone * 1.1)) : greens[(r() * r() * 1.15 * greens.length) | 0] ?? greens[4]; R[o + 7] = kind;
      R[o + 8] = x + cx * u; R[o + 9] = y; R[o + 10] = z + sx * u; R[o + 11] = size; R[o + 12] = px; R[o + 13] = py - 0.3; R[o + 14] = pz; R[o + 15] = 10 + 0.4;
      o += STRIDE;
    }
  }
  mesh = leafMesh(cardGeometry(83, 16, 16, 0.52), leaves(), Math.min(N, T.cap)); mesh.name = "arbour leaves";
  mesh.geometry.instanceCount = 1; mesh.visible = false; group.add(mesh);   // (one, so the warm-up has something to compile; seen only from near, so that is street level's, prepare.js)
}
// Once a frame: the sprays within reach, picked again when the viewer has moved.
export function updateArbour(eye) {
  if (!mesh || last && Math.hypot(eye.x - last.x, eye.z - last.z) < T.move && Math.abs(eye.y - last.y) < 20) return;
  last = { x: eye.x, y: eye.y, z: eye.z };
  const D = mesh.userData.records, cap = D.array.length / STRIDE; let n = 0;
  if (eye.y < 140) for (let k = 0; k < N && n < cap; k++) { const o = k * STRIDE, d2 = (R[o] - eye.x) ** 2 + (R[o + 1] - eye.y) ** 2 + (R[o + 2] - eye.z) ** 2; if (d2 < T.near * T.near && (!(k & 1) || d2 < T.half * T.half)) { D.array.set(R.subarray(o, o + STRIDE), n * STRIDE); n++; } }
  mesh.geometry.instanceCount = n; mesh.visible = n > 0; if (n) sendFirst(D, n);
}
// For checks from the console.
export const arbourState = () => ({ mesh, sprays: mesh?.visible ? mesh.geometry.instanceCount : 0, of: N });
