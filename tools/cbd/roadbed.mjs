// Roads a car could drive on, for the drawing only: public/data/cbd/evenground.bin, how far the drawn ground stands off the
// model's, every 2.5 m; and roadsides.json, the walls, barriers and guard rails that stand where the level changes beside a road (world/ledges.js).
// Run: npm run cbd:even (evenground.mjs first, for the footpaths, then this).
//
// The model's ground is the mean of the 1 m survey over 5 m cells. Where a street runs beside a cutting, a retaining wall or a raised
// garden, the wall's height is smeared over the road: Turbot Street climbed 8 m up its own cutting and its kerb went up and down in
// waves. And the survey itself is uneven where the drawn road is wider than the gap it runs through. So a road is laid here as one is
// built:
//   along     one smooth line for each road, from the survey down its middle, shared where roads meet (LINE)
//   across    nearly level: the survey's own lean, never more than LEAN
//   footpath  level with its kerb plus 2 cm a metre (evenground.mjs's rule), as far as the survey says the footpath goes, and always for the
//             first two metres (STRIP): whatever bank or landing the survey saw there, one can walk beside a road, and a wall stands behind
//   behind    the survey at 1 m, so that a wall or a bank stands where it really stands, not across the street
//   tunnels   where a road, the busway or a track goes into a hill: level up to a front with an opening, and in behind it (mouths.mjs)
// Only where what is drawn now is off by more than a road could be (OFF); everywhere else the ground stays as it was, to the centimetre.
//
// Where a recording ever brings water the drawn water is measured from this ground, so there it may move only where the water's drawn edge
// stays (evenground.mjs's test: 2 m on average in a 40 m square, 5 m anywhere, at the worst of each flood and at 14:30 on 12 January 2011).
// The model's own ground (grid.bin) is never touched.
// Format: gzip of Int16[(2 NX − 1) × (2 NY − 1)], centimetres, a point at every cell's middle and halfway between.
import fs from "node:fs"; import zlib from "node:zlib"; import sharp from "sharp";
import { AREA, NX, NY } from "./area.mjs"; import { dem, RAW } from "./lidar.mjs"; import { DEPTH } from "../../src/sim/replay.js"; import { signed, moments, moved } from "./evenground.mjs"; import { carryOn } from "../../src/world/approaches.js"; import { densify } from "../../src/world/deckline.js"; import { findMouths, inside, DEEP, WING, LID, BEAM } from "./mouths.mjs"; import { frames, off as offRamp, layRamps } from "./ramps.mjs";
const OUT = new URL("../../public/data/cbd/", import.meta.url), read = f => fs.readFileSync(new URL(f, OUT));
const DX = AREA.DX, W = AREA.W, H = AREA.H, N = NX * NY, MX = 2 * NX - 1, MY = 2 * NY - 1, M = MX * MY, KIND = { CHANNEL: 1, BUILDING: 5 };
const LEAN = 0.06, OFF = [0.12, 0.3], STRIP = [1.8, 3], STEP = 2, t0 = Date.now(), log = (...a) => console.log(((Date.now() - t0) / 1000).toFixed(1).padStart(6) + " s ", ...a);
const ss = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); }, med = v => { const s = [...v].sort((a, b) => a - b); return s[s.length >> 1]; };

// ---------- what there is ----------
const g = read("grid.bin"), z = Float32Array.from(new Int16Array(g.buffer.slice(g.byteOffset, g.byteOffset + 2 * N)), v => v / 100), kind = g.subarray(2 * N, 3 * N);
const e5 = zlib.gunzipSync(fs.readFileSync(new URL("even-5m.bin", RAW))), even = Float32Array.from(new Int8Array(e5.buffer, e5.byteOffset, N), v => v / 50);
const F = JSON.parse(read("features.json")); const decks = JSON.parse(read("decks.json")); carryOn(F, decks);      // (roads that are up on a deck: approaches.mjs)
const { data: st, info } = await sharp(read("streets.webp")).raw().toBuffer({ resolveWithObject: true });
const kerb = (x, y) => st[(Math.max(0, Math.min(H - 1, Math.floor(y))) * W + Math.max(0, Math.min(W - 1, Math.floor(x)))) * info.channels] / 255 * 16 - 4;
const rail = (x, y) => st[(Math.max(0, Math.min(H - 1, Math.floor(y))) * W + Math.max(0, Math.min(W - 1, Math.floor(x)))) * info.channels + 2] <= 20;
const cells = (f, x, y) => {                                              // bilinear between the cells' middles (local metres)
  const a = Math.max(0, Math.min(NX - 1.0001, x / DX - 0.5)), b = Math.max(0, Math.min(NY - 1.0001, y / DX - 0.5)), i = Math.floor(a), j = Math.floor(b), u = a - i, v = b - j, c = j * NX + i;
  return (f(c) * (1 - u) + f(c + 1) * u) * (1 - v) + (f(c + NX) * (1 - u) + f(c + NX + 1) * u) * v;
};
const drawn = (x, y) => cells(c => z[c] + even[c], x, y);
// The survey at 1 m, patched as build.mjs does (pits from 2014); where its mean over a cell isn't the model's ground (a deck taken out, a
// junction laid by hand, a building's floor), the model's.
const s1 = dem(2019);
{
  const old = dem(2014); for (let p = 0; p < s1.length; p++) if (s1[p] < old[p] - 2 || s1[p] !== s1[p]) s1[p] = old[p];
  let n = 0;
  for (let j = 0; j < NY; j++) for (let i = 0; i < NX; i++) {
    let s = 0, k = 0; for (let b = 0; b < DX; b++) for (let a = 0; a < DX; a++) { const v = s1[(j * DX + b) * W + i * DX + a]; if (v === v) { s += v; k++; } }
    if (k > 20 && Math.abs(s / k - z[j * NX + i]) < 0.25) continue;
    n++; for (let b = 0; b < DX; b++) for (let a = 0; a < DX; a++) s1[(j * DX + b) * W + i * DX + a] = NaN;
  }
  log(`survey: ${n} of ${N} cells aren't the model's ground and keep it`);
}
const survey = (x, y) => { const v = s1[Math.max(0, Math.min(H - 1, Math.floor(y))) * W + Math.max(0, Math.min(W - 1, Math.floor(x)))]; return v === v ? v : cells(c => z[c], x, y); };
const around = (x, y, r = 1) => { let s = 0, n = 0; for (let b = -r; b <= r; b++) for (let a = -r; a <= r; a++) { s += survey(x + a, y + b); n++; } return s / n; };
// How far from water that any recording ever brings, in cells.
const away = new Float32Array(N).fill(9), high = new Float32Array(N).fill(-99);   // (and how high the highest of it stands there, m AHD)
{
  const wet = new Uint8Array(N), s = read("spots.bin"), len = s.readUInt32LE(4), head = JSON.parse(s.subarray(8, 8 + len));
  for (const k of head.keys) { const r = zlib.gunzipSync(s.subarray(8 + len + k.at, 8 + len + k.at + k.len)); for (let c = 0; c < N; c++) if (DEPTH[r[c]] > 0) { wet[c] = 1; high[c] = Math.max(high[c], z[c] + DEPTH[r[c]]); } }
  for (let c = 0; c < N; c++) if (kind[c] === KIND.CHANNEL) wet[c] = 1;
  for (let j = 0; j < NY; j++) for (let i = 0; i < NX; i++) if (wet[j * NX + i]) for (let b = -5; b <= 5; b++) for (let a = -5; a <= 5; a++) { const p = i + a, q = j + b; if (p >= 0 && q >= 0 && p < NX && q < NY) away[q * NX + p] = Math.min(away[q * NX + p], Math.hypot(a, b)); }
  const own = high.slice(); for (let j = 0; j < NY; j++) for (let i = 0; i < NX; i++) for (let b = -4; b <= 4; b++) for (let a = -4; a <= 4; a++) { const p = i + a, q = j + b; if (p >= 0 && q >= 0 && p < NX && q < NY) high[j * NX + i] = Math.max(high[j * NX + i], own[q * NX + p]); }
}
// How free the ground is to move at a place: wholly 20 m from any water that ever came, or a metre and a half above the highest of it near by.
const free = (x, y, a, b) => Math.max(ss(1.5, 4, cells(c => away[c], x, y)), ss(0.8, 1.5, Math.min(a, b) - high[Math.max(0, Math.min(NY - 1, Math.floor(y / DX))) * NX + Math.max(0, Math.min(NX - 1, Math.floor(x / DX)))]));

// ---------- a line for each road ----------
// Points every 2 m, one shared where roads meet. Each asks for the survey's middle value round it; the line through them bends as little as
// it can (a road's gradient changes slowly), and what stands far off the line (a wall, a kerb island, a van) loses its say.
const P = [], key = new Map(), segs = [], roads = [];
const point = (x, y, shared) => { const k = shared && `${x.toFixed(1)},${y.toFixed(1)}`; if (k && key.has(k)) return key.get(k); const i = P.length; P.push({ x, y, to: [] }); if (k) key.set(k, i); return i; };
const meet = new Set(); { const seen = new Set(); for (const r of F.roads) for (let i = 0; i < r.p.length; i += 2) { const k = `${r.p[i].toFixed(1)},${r.p[i + 1].toFixed(1)}`; if (seen.has(k)) meet.add(k); seen.add(k); } }
F.roads.forEach((r, ri) => { if (r.p[0] < -5000) return;                   // (all of it up on a deck)
  const p = r.p, line = []; const half = Math.max(1.5, (r.k || r.w || 6) / 2);
  for (let i = 0; i + 1 < p.length; i += 2) {
    const k = `${p[i].toFixed(1)},${p[i + 1].toFixed(1)}`, end = i === 0 || i + 3 >= p.length; line.push(point(p[i], p[i + 1], end || meet.has(k)));
    if (i + 3 < p.length) { const l = Math.hypot(p[i + 2] - p[i], p[i + 3] - p[i + 1]), n = Math.max(1, Math.round(l / STEP)); for (let q = 1; q < n; q++) line.push(point(p[i] + (p[i + 2] - p[i]) * q / n, p[i + 1] + (p[i + 3] - p[i + 1]) * q / n)); }
  }
  roads.push({ line, half, ri });
});
for (const r of roads) for (let i = 0; i < r.line.length; i++) {
  const a = P[r.line[Math.max(0, i - 1)]], b = P[r.line[Math.min(r.line.length - 1, i + 1)]], l = Math.hypot(b.x - a.x, b.y - a.y) || 1, q = P[r.line[i]], ux = (b.x - a.x) / l, uy = (b.y - a.y) / l;
  if (!q.u || r.half > q.half) { q.u = [ux, uy]; q.half = r.half; }
}
for (const q of P) {
  q.in = q.x > 3 && q.y > 3 && q.x < W - 3 && q.y < H - 3; if (!q.in) { q.want = drawn(Math.max(3, Math.min(W - 3, q.x)), Math.max(3, Math.min(H - 3, q.y))); q.w = 0.02; q.lean = 0; continue; }
  const v = [], w = Math.min(2, q.half - 0.5); for (let s = -w; s <= w; s += 0.5) for (const t of [-1, 0, 1]) v.push(survey(q.x - q.u[1] * s + q.u[0] * t, q.y + q.u[0] * s + q.u[1] * t));
  q.want = med(v); q.w = 1;
  // Its lean: the middle slope between pairs of points either side, on the carriageway.
  const L = []; for (let s = 1; s <= Math.min(q.half - 0.7, 7); s += 0.5) { const x0 = q.x + q.u[1] * s, y0 = q.y - q.u[0] * s, x1 = q.x - q.u[1] * s, y1 = q.y + q.u[0] * s; if (kerb(x0, y0) < -0.6 && kerb(x1, y1) < -0.6) L.push((survey(x1, y1) - survey(x0, y0)) / (2 * s)); }
  q.lean = L.length ? Math.max(-LEAN, Math.min(LEAN, med(L))) : 0;
}
// Bends: every three points in a row; and across a meeting, each road's end with the road that goes on most nearly straight.
const bend = [], into = new Map();
for (const r of roads) {
  const l = r.line; for (let i = 1; i + 1 < l.length; i++) bend.push([l[i - 1], l[i], l[i + 1]]);
  for (const [a, b] of [[l[0], l[1]], [l.at(-1), l.at(-2)]]) (into.get(a) || into.set(a, []).get(a)).push(b);
}
for (const r of roads) for (let i = 1; i + 1 < r.line.length; i++) if (into.has(r.line[i])) into.get(r.line[i]).push(r.line[i - 1], r.line[i + 1]);
for (const [c, l] of into) for (let i = 0; i < l.length; i++) { let best = -0.7, k = -1; for (let j = 0; j < l.length; j++) if (j !== i) { const a = P[l[i]], b = P[l[j]], m = P[c], d = ((a.x - m.x) * (b.x - m.x) + (a.y - m.y) * (b.y - m.y)) / (Math.hypot(a.x - m.x, a.y - m.y) * Math.hypot(b.x - m.x, b.y - m.y) || 1); if (d < best) { best = d; k = j; } } if (k > i) bend.push([l[i], c, l[k]]); }
// Least squares by conjugate gradients, reweighted: LINE is how stiff a road is (m² of bend against m² of miss).
const LINE = 60, h = Float64Array.from(P, q => q.want), lean = Float64Array.from(P, q => q.lean);
function solve(x, want, w, stiff) {
  const n = x.length, B = bend.map(([a, b, c]) => { const da = Math.hypot(P[a].x - P[b].x, P[a].y - P[b].y) || 1, dc = Math.hypot(P[c].x - P[b].x, P[c].y - P[b].y) || 1, m = (da + dc) / 2; return [a, b, c, STEP / da * STEP / m, STEP / dc * STEP / m]; });
  const A = v => { const o = new Float64Array(n); for (let i = 0; i < n; i++) o[i] = w[i] * v[i]; for (const [a, b, c, p, q] of B) { const d = stiff * (p * (v[a] - v[b]) + q * (v[c] - v[b])); o[a] += p * d; o[c] += q * d; o[b] -= (p + q) * d; } return o; };
  const b = new Float64Array(n); for (let i = 0; i < n; i++) b[i] = w[i] * want[i];
  let r = A(x).map((v, i) => b[i] - v), p = r.slice(), rr = r.reduce((s, v) => s + v * v, 0);
  for (let it = 0; it < 600 && rr > 1e-7; it++) { const q = A(p), a = rr / p.reduce((s, v, i) => s + v * q[i], 0); let r2 = 0; for (let i = 0; i < n; i++) { x[i] += a * p[i]; r[i] -= a * q[i]; r2 += r[i] * r[i]; } const k = r2 / rr; rr = r2; for (let i = 0; i < n; i++) p[i] = r[i] + k * p[i]; }
  return x;
}
for (let it = 0; it < 8; it++) solve(h, P.map(q => q.want), P.map((q, i) => q.w / (1 + ((q.want - h[i]) / (it < 3 ? 0.5 : 0.15)) ** 2)), LINE);
solve(lean, P.map(q => q.lean), P.map(() => 1), 25);
{ const o = P.map((q, i) => Math.abs(q.want - h[i])).sort((a, b) => a - b); log(`lines: ${roads.length} roads, ${P.length} points; the survey's middle lies ${(o[o.length >> 1] * 100).toFixed(1)} cm off them (half), ${(o[Math.floor(o.length * 0.95)] * 100).toFixed(0)} cm (95 in 100), ${o.at(-1).toFixed(1)} m at worst`); }

// ---------- the road's surface, and what stands beside it ----------
// At a place: the lines near it, the nearest road counting most (at a junction they run into one another).
const B8 = new Map(); for (const r of roads) for (let i = 0; i + 1 < r.line.length; i++) { const a = P[r.line[i]], b = P[r.line[i + 1]], k = Math.floor((a.x + b.x) / 32) * 1000 + Math.floor((a.y + b.y) / 32); (B8.get(k) || B8.set(k, []).get(k)).push([r.line[i], r.line[i + 1], r.half, r.ri]); }
export function roadAt(x, y, reach = 22) {
  const near = new Map(), R = Math.ceil(reach / 16), ci = Math.floor(x / 16), cj = Math.floor(y / 16);
  for (let a = -R; a <= R; a++) for (let b = -R; b <= R; b++) for (const [i, j, half, ri] of B8.get((ci + a) * 1000 + cj + b) || []) {
    const p = P[i], q = P[j], ex = q.x - p.x, ey = q.y - p.y, l2 = ex * ex + ey * ey || 1e-9, t = Math.max(0, Math.min(1, ((x - p.x) * ex + (y - p.y) * ey) / l2)), dx = x - p.x - ex * t, dy = y - p.y - ey * t, d = Math.hypot(dx, dy);
    if (d > reach) continue; const o = near.get(ri); if (o && o.d <= d) continue;
    const l = Math.sqrt(l2), side = (dy * ex - dx * ey) / l, off = Math.max(-half, Math.min(half, side));
    near.set(ri, { d, half, ri, h: h[i] * (1 - t) + h[j] * t + (lean[i] * (1 - t) + lean[j] * t) * off });
  }
  if (!near.size) return null;
  // (By how far past its own edge: beside a wide road and a narrow lane, a place belongs to the one it lies on.)
  let s = 0, w = 0, best = null; for (const o of near.values()) { o.e = o.d <= o.half ? o.d / o.half : 1 + (o.d - o.half) / 2; if (!best || o.e < best.e) best = o; }
  // Two roads at different levels could both have it: the survey says which one it is.
  { const v = survey(x, y); let m = Math.abs(best.h - v); if (m > 0.8) for (const o of near.values()) if (o.e < best.e + 0.7 && Math.abs(o.h - v) < m - 0.5) { m = Math.abs(o.h - v); best = o; } }
  // A road at another level, a ramp beside the street it left or a street over its own cutting, has no say here: there is a wall between them.
  for (const o of near.values()) { const k = (1 - ss(0.4, 1, Math.abs(o.h - best.h))) / (0.3 + Math.max(0, o.e - (best.e > 1 ? best.e - 1 : 0))) ** 4; s += k * o.h; w += k; }
  let gap = 99; for (const o of near.values()) if (o !== best && Math.abs(o.h - best.h) > 0.7) gap = Math.min(gap, o.d - o.half + best.d - best.half);            // (how wide the ground is to the next road at another level)
  return { h: s / w, d: best.d, half: best.half, ri: best.ri, gap };
}
// Has the road a footpath? Not the expressway and the busway (the kerb beside their lanes came up as rubble), nor a strip between two roads too narrow for one, nor where the kerb is another road's (one up on a deck, left out here).
const paved = (r, d, x, y) => r.gap > 2.5 && r.d < r.half + d + 2.5 && !["motorway", "trunk", "busway"].includes(F.roads[r.ri].c) && !mouths.some(m => { const [u, v] = inside(m, x, y); return u > -16 && u < LID && Math.abs(v) < m.o.at(-1)[1] + WING + 2; });
let mouths = findMouths({ ground: survey, way: roadAt, solid: () => false, width: W, height: H }).list;
const out = new Float32Array(M), nodeX = a => a * DX / 2 + DX / 2, target = new Float32Array(M).fill(NaN), wrong = new Float32Array(M), share = new Float32Array(M), loose = new Float32Array(M);
for (let b = 0; b < MY; b++) for (let a = 0; a < MX; a++) {
  const o = b * MX + a, x = nodeX(a), y = nodeX(b); out[o] = cells(c => even[c], x, y);
  const d = kerb(x, y); if (d > 11.5 || rail(x, y)) continue;
  const r = roadAt(x, y); if (!r) continue;
  const here = drawn(x, y);
  if (d < 0.6 && r.d < r.half + 3) target[o] = r.h;
  else {
    // Behind the kerb: the footpath as far as the survey goes along with it, then the survey.
    const f = r.h + 0.02 * Math.max(0, d), v = around(x, y), off = Math.abs(v - f), real = ss(0.7, 1.4, off) * (paved(r, d, x, y) ? ss(...STRIP, d) : 1); target[o] = f * (1 - real) + v * real;
  }
  loose[o] = free(x, y, here, target[o]); share[o] = (1 - ss(8, 11.5, d)) * Math.max(loose[o], 1 - ss(3, 6, d));                      // (where water comes, no more than the footpath)
  wrong[o] = Math.abs(target[o] - here) * (d < 3 ? 1 : 0);
}
// Only near places that are off: the worst within 7.5 m decides, so that a mend has soft edges.
const R = 5, base = out.slice(), pull = new Float32Array(M);
for (let b = 0; b < MY; b++) for (let a = 0; a < MX; a++) {
  const o = b * MX + a; if (target[o] !== target[o] || share[o] <= 0) continue;
  let w = 0; for (let j = -R; j <= R; j++) for (let i = -R; i <= R; i++) { const p = a + i, q = b + j; if (p < 0 || q < 0 || p >= MX || q >= MY) continue; const v = wrong[q * MX + p] * (1 - ss(2, R + 0.5, Math.hypot(i, j)) * 0.8); if (v > w) w = v; }
  pull[o] = share[o] * ss(...OFF, w); if (pull[o] > 0) target[o] -= cells(c => z[c], nodeX(a), nodeX(b));
}
// Where water comes: only so far as its drawn edge stays. Each place that fails goes back to the ground as it was.
const MEAN = 2, MOST = 5, TILE = 8, grant = new Float32Array(N).fill(1), rounds = await moments();
const settle = () => { for (let o = 0; o < M; o++) if (pull[o] > 0) { const x = nodeX(o % MX), y = nodeX((o / MX) | 0), k = pull[o] * Math.max(loose[o], cells(c => grant[c], x, y)); out[o] = base[o] * (1 - k) + target[o] * k; } };
const wets = new Uint8Array(N); for (let c = 0; c < N; c++) { const o = 2 * ((c / NX) | 0) * MX + 2 * (c % NX); if (loose[o] < 1 && pull[o] > 0) wets[c] = 1; }
// (Under a measured bridge the edge can't be seen from the map and the survey can't see the ground: there it may move two cells and more. On the
// carriageway it may move by the width of a road: the 5 m cells had put the foot of the wall beside it halfway across, and the flood with it.)
const UNDER = 12, ACROSS = 8, roofed = new Uint8Array(N); F.bridges.forEach((b, i) => { if (!decks.ways[i]) return; const q = densify(b.pts), r = b.w / 2 + 4; q.xs.forEach((x, k) => { for (let v = -r; v <= r; v += 2.5) for (let u = -r; u <= r; u += 2.5) { const p = Math.floor((x + u) / DX), s = Math.floor((q.ys[k] + v) / DX); if (p >= 0 && s >= 0 && p < NX && s < NY) roofed[s * NX + p] = 1; } }); });
const hidden = ([x, y, m], foot = 0) => (m <= UNDER && roofed[Math.floor(y / DX) * NX + Math.floor(x / DX)]) || (m <= ACROSS && kerb(x, y) < foot);
const before = rounds.map(({ h }) => signed(h, z)), level = () => Float32Array.from(z, (v, c) => v + out[2 * ((c / NX) | 0) * MX + 2 * (c % NX)]);
settle();
for (let it = 0; it < 40; it++) {
  const G = level(); let bad = 0;
  rounds.forEach(({ h }, k) => {
    const T = new Map(); for (const e of moved(before[k], signed(h, G), wets)) { if (hidden(e, 1)) e[2] = 0; const t = Math.floor(e[0] / DX / TILE) * 1000 + Math.floor(e[1] / DX / TILE); (T.get(t) || T.set(t, []).get(t)).push(e); }
    for (const l of T.values()) {
      const mean = l.reduce((a, e) => a + e[2], 0) / l.length, worst = Math.max(...l.map(e => e[2])); if (mean <= MEAN && worst <= MOST) continue; const lim = worst > MOST ? MOST : MEAN;
      for (const [x, y, m] of l) if (m > lim) { const i = Math.floor(x / DX), j = Math.floor(y / DX); for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) { const c = (j + b) * NX + i + a; if (wets[c] && grant[c] > 0) { grant[c] = 0; bad++; } } }
    }
  });
  settle(); log(`where water comes, round ${it + 1}: ${bad} cells back to the ground as it was`); if (!bad) break;
}
let n = 0, most = 0; for (let o = 0; o < M; o++) if (pull[o] > 0 && Math.abs(out[o] - base[o]) > 0.005) { n++; most = Math.max(most, Math.abs(out[o])); }
// ---------- walls and barriers where the level changes ----------
// Nobody mapped most of them, but no road is built without: where the survey steps up or down within 2.5 m of a road's edge or its footpath's
// back there is a retaining wall, and where it steps down from one that is used there is something to stop a car or a person. Looked for along
// both sides of every road; not where a building or a bridge stands already. A mapped wall gives way to the one found here (world/ledges.js).
//   walls  { p: [x, y, foot, top, w, a, b, c, ...], s, r }: a point every 2 m or so; s +1 when the low side lies to the right of the line's direction; w: how
//          far in from the wall the high side is laid level with its top (the ground's points are 2.5 m apart, too far for an edge: under that
//          strip they are taken down to the foot, so that the low side is level right up to the wall); a, b, c: the strip's height a third in, two thirds in, at its end; r: 1 a concrete parapet, 2 a railing on top
//   rails  { p: [x, y, ...] }: guard rails along a bank that falls away
// Local metres: the Kangaroo Point cliffs and Howard Smith Wharves'. TALL: what is higher than that behind a wall is a slope above it.
const CLIFFS = [[1560, 1400, 1800, 2100], [1690, 440, 2000, 830]], TALL = 4.5;
const SHARP = 0.9, inB = new Uint8Array(W * H), stands = new Uint8Array(W * H), deck = new Uint8Array(W * H), taken = new Uint8Array(W * H), low = new Float32Array(W * H).fill(999);
const THICK = 1.4;                          // (a deck as bridges.js draws it)
{
  const disc = (A, x, y, r, v) => { const R = Math.ceil(r); for (let b = -R; b <= R; b++) for (let a = -R; a <= R; a++) if (a * a + b * b <= r * r) { const X = Math.floor(x + a), Y = Math.floor(y + b); if (X >= 0 && Y >= 0 && X < W && Y < H) A[Y * W + X] |= v; } };
  const along = (p, st, f) => { for (let i = 0; i + st + 1 < p.length; i += st) { const l = Math.hypot(p[i + st] - p[i], p[i + st + 1] - p[i + 1]); for (let t = 0; t <= l; t += 0.7) f(p[i] + (p[i + st] - p[i]) * t / (l || 1), p[i + 1] + (p[i + st + 1] - p[i + 1]) * t / (l || 1)); } };
  for (const b of JSON.parse(read("buildings.json"))) { const r = b.rings[0]; if (b.open || b.mh > 2.5) continue; let y0 = 1e9, y1 = -1e9; for (let i = 1; i < r.length; i += 2) { y0 = Math.min(y0, r[i]); y1 = Math.max(y1, r[i]); }
    for (let y = Math.max(0, Math.floor(y0)); y <= Math.min(H - 1, y1); y++) { const X = []; for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) if ((r[i + 1] > y + 0.5) !== (r[j + 1] > y + 0.5)) X.push(r[i] + (r[j] - r[i]) * (y + 0.5 - r[i + 1]) / (r[j + 1] - r[i + 1])); X.sort((a, b) => a - b); for (let k = 0; k + 1 < X.length; k += 2) for (let x = Math.max(0, Math.round(X[k])); x < Math.min(W, X[k + 1]); x++) inB[y * W + x] = 1; } }
  const E = JSON.parse(read("edges.json")); for (const w of E.walls || []) along(w.p, 3, (x, y) => disc(stands, x, y, 2.5, w.k === 2 ? 1 : 2)); for (const f of E.fences || []) along(f.p, 2, (x, y) => disc(stands, x, y, 2, 2));
  for (const b of F.bridges) along(b.pts, 2, (x, y) => disc(deck, x, y, b.w / 2 + 1.5, 1));
  // The lowest deck over each metre (measured ones; −1: a deck nobody measured), m AHD.
  F.bridges.forEach((b, i) => { const q = densify(b.pts), v = decks.ways[i], r = Math.ceil(b.w / 2 + 1.5), some = v && v.filter(e => e != null).length >= v.length / 3; q.xs.forEach((x, k) => { let j = 0; if (some) while (v[k - j] == null && v[k + j] == null) j++;                     // (a gap: the nearest height, as bridges.js fills it)
    const h = some ? (v[k - j] ?? v[k + j]) / 100 : -1; for (let s = -r - 2; s <= r + 2; s++) for (let t = -r - 2; t <= r + 2; t++) { const X = Math.floor(x + t), Y = Math.floor(q.ys[k] + s); if (X >= 0 && Y >= 0 && X < W && Y < H) low[Y * W + X] = Math.min(low[Y * W + X], h); } }); });
}
// The ground as it should be, by the metre: the road's own surface on the carriageway, the survey off it (a road that runs through a hill in the
// survey, as at Countess Street, has its walls where the hill starts).
const meant = new Float32Array(W * H).fill(NaN);
const wanted = (x, y) => {
  const X = Math.max(0, Math.min(W - 1, Math.floor(x))), Y = Math.max(0, Math.min(H - 1, Math.floor(y))), c = Y * W + X; if (meant[c] === meant[c]) return meant[c];
  const px = X + 0.5, py = Y + 0.5, d = kerb(px, py), r = d < 11.5 && !rail(px, py) ? roadAt(px, py) : null; let v = survey(px, py);
  if (r && d < 0.6 && r.d < r.half + 3) v = r.h; else if (r) { const f = r.h + 0.02 * Math.max(0, d), real = ss(0.7, 1.4, Math.abs(v - f)) * (paved(r, d, px, py) ? ss(...STRIP, d) : 1); v = f * (1 - real) + v * real; }
  return (meant[c] = v);
};
const on = (A, x, y, v = 255) => (A[Math.max(0, Math.min(H - 1, Math.floor(y))) * W + Math.max(0, Math.min(W - 1, Math.floor(x)))] & v) !== 0;
const runs = [];
for (const r of roads) for (const side of [1, -1]) {
  let run = null, gap = 0; const end = () => { if (run && run.length >= 4) runs.push({ pts: run, up: run.up, sharp: run.sharp, ri: r.ri, side }); run = null; };
  for (let i = 0; i < r.line.length; i++) {
    const q = P[r.line[i]], a = P[r.line[Math.max(0, i - 1)]], b = P[r.line[Math.min(r.line.length - 1, i + 1)]], l = Math.hypot(b.x - a.x, b.y - a.y) || 1, nx = -(b.y - a.y) / l * side, ny = (b.x - a.x) / l * side; let hit = null;
    if (q.in) {
      const f = s => h[r.line[i]] + 0.02 * Math.max(0, s - r.half), off = s => wanted(q.x + nx * s, q.y + ny * s) - f(s);
      for (let s = Math.min(1.5, r.half - 1); s < r.half + 8; s += 0.5) {                                 // (from near the middle: a road drawn wider than its cutting has its wall inside its edge)
        const o0 = off(s); if (Math.abs(o0) > 0.6) break;
        const o1 = off(s + 2.5); if (Math.abs(o1) < SHARP) continue;
        let all = o1; for (let t = 3; t <= 5; t += 0.5) { const o = off(s + t); if (o * o1 > 0 && Math.abs(o) > Math.abs(all)) all = o; }
        let e = s; while (e < s + 2.5 && Math.abs(off(e)) < 0.5 * Math.abs(o1)) e += 0.25;
        const x = q.x + nx * e, y = q.y + ny * e; const over = on(deck, x, y) ? low[Math.floor(y) * W + Math.floor(x)] - THICK : 999, under = over < 900 && over - f(e) > 2.5 && o1 > 0;      // (a road that passes under a bridge has the wall that carries it, up to the deck's underside)
        if (!(x > 4 && y > 4 && x < W - 4 && y < H - 4) || (on(deck, x, y) && !under) || on(inB, x, y) || on(inB, x + nx * 1.5, y + ny * 1.5) || (rail(x, y) && !under && o1 < 2)) break;                               // (a bank up to the railway is held by a wall)
        const sharp = Math.abs(o1) > 0.65 * Math.abs(all) || Math.abs(o1) > 1.4; if (!sharp && (o1 > 0 || Math.abs(all) < 1.5)) break;                         // (a bank up is a bank)
        if (o1 > 0 && CLIFFS.some(c => x > c[0] && y > c[1] && x < c[2] && y < c[3])) break;                    // (rock, not a wall)
        if (!sharp && on(stands, x, y, 3)) break;                                                       // (something is there already; a wall gives way to ours)
        // It holds up another road close behind it: its top is that road's level (the survey's metre on the wall's own face is somewhere between).
        const upper = o1 > 0 && !under ? [2.5, 4, 5.5].map(t => kerb(x + nx * t, y + ny * t) < 0 ? roadAt(x + nx * t, y + ny * t) : null).find(v => v && v.ri !== r.ri && v.h - f(e) > 0.65 * o1) : null;
        hit = { x, y, e, nx, ny, f: f(e), g: upper ? upper.h : Math.min(under ? over + 0.05 : 999, f(e) + (sharp ? Math.max(-9, Math.min(under || rail(x, y) ? 9 : TALL, Math.abs(all) < 1.6 * Math.abs(o1) ? all : o1)) : all)), up: o1 > 0, sharp }; break;
      }
    }
    if (hit && run && run.up === hit.up && run.sharp === hit.sharp && Math.abs(hit.e - run.at(-1).e) < 3) { run.push(hit); gap = 0; }
    else if (hit) { end(); run = [hit]; run.up = hit.up; run.sharp = hit.sharp; gap = 0; }
    else if (run && ++gap > 4) end();
  }
  end();
}
// Where people and cars go through: another road, a mapped path or flight of steps, a driveway, the way out of a building's main door. A wall stops there.
const ways = new Map(), way = (x0, y0, x1, y1, w, steps) => { const e = [x0, y0, x1, y1, w, steps]; for (let i = Math.floor((Math.min(x0, x1) - 3) / 16); i <= Math.floor((Math.max(x0, x1) + 3) / 16); i++) for (let j = Math.floor((Math.min(y0, y1) - 3) / 16); j <= Math.floor((Math.max(y0, y1) + 3) / 16); j++) { const k = i * 1000 + j; (ways.get(k) || ways.set(k, []).get(k)).push(e); } };
for (const r of roads) for (let i = 0; i + 1 < r.line.length; i++) { const a = P[r.line[i]], b = P[r.line[i + 1]]; way(a.x, a.y, b.x, b.y, r.half + 0.3, true); }
for (const p of F.walks) for (let i = 0; i + 3 < p.length; i += 2) way(p[i], p[i + 1], p[i + 2], p[i + 3], 1.6, false);
for (const st of JSON.parse(read("edges.json")).steps || []) for (let i = 0; i + 3 < st.p.length; i += 2) way(st.p[i], st.p[i + 1], st.p[i + 2], st.p[i + 3], st.w / 2 + 0.5, true);
{ const c = JSON.parse(read("kerbside.json")).cross; for (let i = 0; i + 4 < c.length; i += 5) way(c[i] - c[i + 2] * 9, c[i + 1] - c[i + 3] * 9, c[i] + c[i + 2] * 9, c[i + 1] + c[i + 3] * 9, c[i + 4] + 0.5, true); }
for (const b of JSON.parse(read("buildings.json"))) if (b.door) { const [x, y, nx, ny] = b.door; way(x, y, x + nx * 5, y + ny * 5, 1.6, true); }
const through = (p, q) => {                                                // does something cross the wall from p to q, or just beside it?
  for (const [x0, y0, x1, y1, w, sure] of ways.get(Math.floor(p.x / 16) * 1000 + Math.floor(p.y / 16)) || []) {
    if (!sure && Math.abs(p.g - p.f) > 2.5) continue;                       // (a path mapped over a wall that high runs above it or below it)
    const l = Math.hypot(q.x - p.x, q.y - p.y) || 1, ux = (q.x - p.x) / l, uy = (q.y - p.y) / l, d0 = (x0 - p.x) * uy - (y0 - p.y) * ux, d1 = (x1 - p.x) * uy - (y1 - p.y) * ux; if (d0 * d1 > 0) continue;
    const t = d0 / (d0 - d1 || 1e-9), a = (x0 + (x1 - x0) * t - p.x) * ux + (y0 + (y1 - y0) * t - p.y) * uy; if (a > -w && a < w) return true;
  } return false;
};
// Does a road run between two points of a wall? That is the way in, and no wall stands across it.
const roadBetween = (p, q) => { const o = (ax, ay, bx, by, cx, cy) => (bx - ax) * (cy - ay) - (by - ay) * (cx - ax) > 0; return F.roads.some(r => { for (let k = 0; k + 3 < r.p.length; k += 2) { const [a, b, c, d] = r.p.slice(k, k + 4); if (o(p.x, p.y, q.x, q.y, a, b) !== o(p.x, p.y, q.x, q.y, c, d) && o(a, b, c, d, p.x, p.y) !== o(a, b, c, d, q.x, q.y)) return true; } return false; }); };
// Straightened (the survey's edge wanders by its own metre), and one wall where two roads see the same one: the longer run keeps it.
const walls = [], rails = []; let cut = 0;
for (const r of runs.sort((a, b) => b.pts.length - a.pts.length)) {
  const n = r.pts.length, es = r.pts.map(p => p.e), smooth = (v, k) => { const w = v.slice(Math.max(0, k - 2), k + 3); return w.reduce((a, b) => a + b, 0) / w.length; }, mid = es.map((_, k) => med(es.slice(Math.max(0, k - 2), k + 3)));
  const pts = r.pts.map((p, k) => { const d = smooth(mid, k) - p.e; return { ...p, x: p.x + p.nx * d, y: p.y + p.ny * d, f: smooth(r.pts.map(q => q.f), k), g: smooth(r.pts.map(q => q.g), k) }; });
  const keep = pts.map((p, k) => !on(taken, p.x, p.y) && !(r.sharp && through(p, pts[k + 1] || { x: 2 * p.x - pts[k - 1].x, y: 2 * p.y - pts[k - 1].y }))); let part = [];
  const done = () => {
    { let last = null; part = part.filter(p => { const go = !last || ((p.x - last.x) * p.ny - (p.y - last.y) * p.nx) * r.side > 0.4; if (go) last = p; return go; }); }       // (on the inside of a tight bend the line would fold back on itself)
    // (and no corner turns back by more than a right angle: the strip behind it would stand out over the road as a slab)
    for (let k = 1; k + 1 < part.length; k++) { const a = part[k - 1], b = part[k], c = part[k + 1]; if ((b.x - a.x) * (c.x - b.x) + (b.y - a.y) * (c.y - b.y) < 0) { part.splice(k, 1); k = Math.max(0, k - 2); } }
    if (part.length >= 4) {
      for (const p of part) for (let b = -3; b <= 3; b++) for (let a = -3; a <= 3; a++) if (a * a + b * b <= 10) taken[Math.max(0, Math.min(H - 1, Math.floor(p.y + b))) * W + Math.max(0, Math.min(W - 1, Math.floor(p.x + a)))] = 1;
      if (r.sharp) walls.push({ pts: part, up: r.up, s: r.side * (r.up ? -1 : 1) }); else rails.push({ p: part.flatMap(p => [+p.x.toFixed(1), +p.y.toFixed(1)]) });
    } part = [];
  };
  for (let k = 0; k < n; k++) if (keep[k]) { if (part.length && r.sharp && roadBetween(part.at(-1), pts[k])) { cut++; done(); } part.push(pts[k]); } else { cut++; done(); }
  done();
}
// Two walls that hold the same step and end within a few metres of each other are one: a mapped road ends there, the wall doesn't. (The ground
// between them stood up as a hump.) Not where a road runs between the two: that is the way in.
for (let again = true, n = walls.length; again;) {
  again = false;
  for (const a of walls) for (const b of walls) {
    if (again || a === b || a.up !== b.up) continue;
    for (const [ra, rb] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {                                          // (either may run the other way)
      const A = ra ? a.pts.slice().reverse() : a.pts, B = rb ? b.pts.slice().reverse() : b.pts, p = A.at(-1), q = B[0], d = Math.hypot(q.x - p.x, q.y - p.y);
      if (d > 7 || Math.abs(p.f - q.f) > 1.2 || Math.abs(p.g - q.g) > 1.2 || p.nx * q.nx + p.ny * q.ny < 0.8 || (ra ? -a.s : a.s) !== (rb ? -b.s : b.s)) continue;
      const o = A.findLast(v => Math.hypot(v.x - p.x, v.y - p.y) > 3), o2 = B.find(v => Math.hypot(v.x - q.x, v.y - q.y) > 3), on_ = (a, b, c, e) => (b.x - a.x) * (e.x - c.x) + (b.y - a.y) * (e.y - c.y) > 0.8 * Math.hypot(b.x - a.x, b.y - a.y) * Math.hypot(e.x - c.x, e.y - c.y);
      if (!o || !o2 || !on_(o, p, p, q) || !on_(p, q, q, o2) || through(p, q) || roadBetween(p, q)) continue;                   // (straight on, with no way through)
      a.pts = [...A, ...B]; a.s = ra ? -a.s : a.s; walls.splice(walls.indexOf(b), 1); again = true; break;
    }
    if (again) break;
  }
  if (!again) log(`walls joined end to end: ${n - walls.length}`);
}
// A tunnel's front stands across its road: the walls end at it, and none stands in the way in.
// (Its dark room ends short of a building's cellar, and where a flood comes: the water there is drawn up to the hill it ends at, 5 m in.)
mouths = mouths.filter(m => {
  const e = m.o.at(-1)[1], at = (u, v) => [m.x + m.d[0] * u + m.t[0] * v, m.y + m.d[1] * u + m.t[1] * v], built = u => [-1, -0.5, 0, 0.5, 1].some(v => on(inB, ...at(u, v * e)));
  m.deep = DEEP; for (let u = 0; u <= DEEP + 1; u += 0.5) if (built(u)) { m.deep = u - 0.7; break; }
  const c = Math.floor(at(-3, 0)[1] / DX) * NX + Math.floor(at(-3, 0)[0] / DX); if (high[c] > m.foot) m.deep = Math.min(m.deep, 4.5);
  // (A footbridge that ends in the hill above it: the room's roof stays under its deck.)
  for (let u = 0; u <= m.deep; u++) for (let v = -e; v <= e; v++) { const [x, y] = at(u, v), L = low[Math.floor(y) * W + Math.floor(x)] - THICK - 0.1 - m.foot; if (L > 3 && L < m.clear) m.clear = L; }
  return m.deep >= 1.8;
});
{
  const was = walls.length, gone = (x, y) => mouths.some(m => { const [u, v] = inside(m, x, y), e = m.o.at(-1)[1], a = Math.abs(v); return (u > -0.5 && u < LID + 2 && a < e + WING + 1) || (u > -9 && u <= -0.5 && a < e - 0.2); });
  const across = (p, q) => mouths.some(m => { const [u, v] = inside(m, p.x, p.y), [u1, v1] = inside(m, q.x, q.y); return u > -12 && u <= -0.5 && Math.abs(v) < m.o.at(-1)[1] + 3 && Math.abs(v1 - v) > 1.5 * Math.abs(u1 - u); });      // (one that stands across the way in)
  for (const w of walls.splice(0)) { let part = []; const done = () => { if (part.length > 1) walls.push({ ...w, pts: part }); part = []; }; w.pts.forEach((p, k) => gone(p.x, p.y) || across(p, w.pts[k + 1] || w.pts[k - 1]) ? done() : part.push(p)); done(); }
  for (const r of rails.splice(0)) { const p = []; for (let k = 0; k < r.p.length; k += 2) if (!gone(r.p[k], r.p[k + 1])) p.push(r.p[k], r.p[k + 1]); if (p.length > 3) rails.push({ ...r, p }); }
  log(`tunnel mouths: ${mouths.length}; walls cut at them: ${was} are ${walls.length} now`);
}
// Nor round a car park's ramp, which has walls of its own (ramps.mjs); one in a bank takes over only its own line, and the wall goes on from its end.
{
  const R = frames(W, H), onLine = (r, x, y) => { const [s, v] = r.of(x, y), P = [...r.L, ...r.R.slice().reverse()]; return ![P[0], P.at(-1)].some(p => Math.hypot(p[0] - s, p[1] - v) < 0.4) && P.some((p, k) => { const q = P[k + 1]; if (!q) return false; const a = q[0] - p[0], b = q[1] - p[1], t = Math.max(0, Math.min(1, ((s - p[0]) * a + (v - p[1]) * b) / (a * a + b * b))); return Math.hypot(p[0] + a * t - s, p[1] + b * t - v) < 2.5; }); }, by = (x, y) => R.some(r => r.bank ? onLine(r, x, y) : offRamp(r, x, y) < 2.5), was = [walls.length, rails.length];
  for (const w of walls.splice(0)) { let part = []; const done = () => { if (part.length > 1) walls.push({ ...w, pts: part }); part = []; }; for (const p of w.pts) by(p.x, p.y) ? done() : part.push(p); done(); }
  for (const r of rails.splice(0)) { let p = []; const done = () => { if (p.length > 3) rails.push({ ...r, p }); p = []; }; for (let k = 0; k < r.p.length; k += 2) by(r.p[k], r.p[k + 1]) ? done() : p.push(r.p[k], r.p[k + 1]); done(); }
  log(`car park ramps: ${R.length}; walls and rails cut at them: ${was.join(" and ")} are ${walls.length} and ${rails.length} now`);
}
// Under each wall's high side the ground's points go down to its foot, wherever a square reaches over to the low side.
const surface = (x, y) => { const i = Math.max(0, Math.min(MX - 1.0001, (x - DX / 2) / DX * 2)), j = Math.max(0, Math.min(MY - 1.0001, (y - DX / 2) / DX * 2)), a = i | 0, b = j | 0, u = i - a, v = j - b, o = b * MX + a; return cells(c => z[c], x, y) + (out[o] * (1 - u) + out[o + 1] * u) * (1 - v) + (out[o + MX] * (1 - u) + out[o + MX + 1] * u) * v; };
const high_ = new Map(), asWas = out.slice(); let took = 0;
// (Where water comes a wall is cut free too: the flood stops at the wall instead of on a slope in front
// of it. The same test of the water's edge says where not.)
const waterAt = (x, y, h) => { const i = Math.floor(x / DX), j = Math.floor(y / DX); let v = -99; for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) { const c = (j + b) * NX + i + a; if (h[c] > 0.005) v = Math.max(v, z[c] + h[c]); } return v; };
const agrees = ([x, y, m, was], h) => {                                      // the survey's own metre says so: dry where the water no longer reaches, wet where it now ends
  if (m > UNDER) return false; const v = waterAt(x, y, h);
  return v > -99 && (was ? survey(x, y) > v : survey(x, y) < v);
};
const cutFree = w => {
  const P2 = w.pts, inward = w.up ? 1 : -1; w.above = P2.every(p => free(p.x, p.y, Math.min(p.f, p.g), Math.min(p.f, p.g)) >= 1); w.dry = !w.not; w.high = P2.map(p => [0, 1, 2, 3, 4, 5, 6, 7, 8].map(u => surface(p.x + p.nx * inward * u, p.y + p.ny * inward * u)));
  if (!w.dry) return;
  const near = new Map();                                                   // point of the ground → [m on the high side (− the low), the foot there]
  for (let k = 0; k + 1 < P2.length; k++) { const p = P2[k], q = P2[k + 1], ex = q.x - p.x, ey = q.y - p.y, l2 = ex * ex + ey * ey || 1e-9; const a0 = Math.floor((Math.min(p.x, q.x) - 7) / 2.5), a1 = Math.ceil((Math.max(p.x, q.x) + 5) / 2.5), b0 = Math.floor((Math.min(p.y, q.y) - 7) / 2.5), b1 = Math.ceil((Math.max(p.y, q.y) + 5) / 2.5);
    for (let b = b0; b <= b1; b++) for (let a = a0; a <= a1; a++) { if (a < 0 || b < 0 || a >= MX || b >= MY) continue; const x = nodeX(a), y = nodeX(b), t = ((x - p.x) * ex + (y - p.y) * ey) / l2; if (t < -0.3 || t > 1.3) continue; const tt = Math.max(0, Math.min(1, t)), dx = x - p.x - ex * tt, dy = y - p.y - ey * tt, d = Math.hypot(dx, dy); if (d > 5.5) continue; const u = (dx * p.nx + dy * p.ny) * inward > 0 ? d : -d, o = b * MX + a, c = near.get(o); if (!c || Math.abs(c[0]) > d) near.set(o, [u, w.up ? p.f + (q.f - p.f) * tt : p.g + (q.g - p.g) * tt]); } }
  const low = new Set(); for (const [o, [u]] of near) if (u <= 0) for (const s of [0, -1]) for (const t of [0, -1]) { const c = o + s + t * MX, four = [c, c + 1, c + MX, c + MX + 1]; for (const v of four) { const n = near.get(v); if (n && n[0] > 0) low.add(v); } }
  for (const o of low) { const x = nodeX(o % MX), y = nodeX((o / MX) | 0), foot = near.get(o)[1] - cells(c => z[c], x, y) - 0.02; high_.set(o, Math.min(high_.get(o) ?? 1e9, foot)); }
  for (const [o, [u, foot]] of near) if (u <= 0 && u > -2.6 && !high_.has(o)) { const x = nodeX(o % MX), y = nodeX((o / MX) | 0), v = foot - cells(c => z[c], x, y); if (Math.abs(out[o] - v) > 0.1 && Math.abs(out[o] - v) < 9) out[o] += (v - out[o]) * (1 - ss(1.2, 2.6, -u)); }
};
for (let it = 0; it < 6; it++) {
  out.set(asWas); high_.clear(); took = 0; walls.forEach(cutFree); for (const [o, v] of high_) if (v < out[o]) { out[o] = v; took++; }
  const wetWalls = walls.filter(w => w.dry && !w.above); if (!wetWalls.length) break;
  const on5 = new Uint8Array(N); for (const w of wetWalls) for (const p of w.pts) for (let b = -2; b <= 2; b++) for (let a = -2; a <= 2; a++) { const i = Math.floor(p.x / DX) + a, j = Math.floor(p.y / DX) + b; if (i > 3 && j > 3 && i < NX - 4 && j < NY - 4) on5[j * NX + i] = 1; }
  const G0 = Float32Array.from(z, (v, c) => v + asWas[2 * ((c / NX) | 0) * MX + 2 * (c % NX)]), G1 = level(); let bad = 0;
  // (The strip behind each wall, by the metre: water under it isn't seen.)
  const lid = new Map(); for (const w of wetWalls) for (let k = 0; k + 1 < w.pts.length; k++) for (let t = 0; t < 1; t += 0.2) for (let u = 0; u <= 8; u += 0.5) {
    const p = w.pts[k], q = w.pts[k + 1], i = w.up ? u : -u, x = Math.floor(p.x + (q.x - p.x) * t + p.nx * i), y = Math.floor(p.y + (q.y - p.y) * t + p.ny * i), v = Math.max(w.high[k][Math.round(u)], u <= 2 ? Math.max(p.f, p.g) : -99), m = y * W + x; if (!(lid.get(m) > v)) lid.set(m, v); }
  rounds.forEach(({ h }) => {
    const T = new Map(); for (const e of moved(signed(h, G0), signed(h, G1), on5, (x, y) => { const t = lid.get(y * W + x); return t !== undefined && t > waterAt(x, y, h); })) { if (hidden(e, 3) || agrees(e, h)) e[2] = 0; const t = Math.floor(e[0] / DX / TILE) * 1000 + Math.floor(e[1] / DX / TILE); (T.get(t) || T.set(t, []).get(t)).push(e); }
    for (const l of T.values()) { const mean = l.reduce((a, e) => a + e[2], 0) / l.length, worst = Math.max(...l.map(e => e[2])); if ((mean <= MEAN || l.length < 20) && worst <= MOST) continue; const lim = worst > MOST ? MOST : MEAN;       // (a few metres of edge have no mean)
      for (const [x, y, m] of l) if (m > lim) for (const w of wetWalls) if (!w.not && w.pts.some(p => Math.hypot(p.x - x, p.y - y) < 14)) { w.not = true; bad++; } }
  });
  log(`walls where water comes: ${wetWalls.length} cut free, ${bad} of them move its edge too far and go back`); if (!bad) break;
}
// How far in the high side has to be laid: to where the ground is back at the height it had.
const lay = w => {
  const inward = w.up ? 1 : -1, p = [], top_ = q => Math.max(q.f, q.g), off = (q, u) => [q.x + q.nx * inward * u, q.y + q.ny * inward * u];
  // Another step down within the strip: only where two points running see it, each over a metre and a half (the survey's metre or two on the wall's own face is no step).
  // It has to have been up first: a wall whose face leans takes the survey a few metres to climb.
  const step = w.pts.map(q => { let v = 1; while (v < 4 && wanted(...off(q, v)) < top_(q) - 0.8) v += 0.5; if (v >= 4) v = 1; for (; v <= 7.5; v += 0.5) if ([0, 0.5, 1, 1.5].every(e => wanted(...off(q, v + e)) < top_(q) - 0.8)) return v; return 0; });
  w.pts.forEach((q, k) => {
    const foot = Math.min(q.f, q.g), top = Math.max(q.f, q.g), at = u => [q.x + q.nx * inward * u, q.y + q.ny * inward * u], high = u => { const a = Math.min(7, Math.floor(u)); return w.high[k][a] * (1 - u + a) + w.high[k][a + 1] * (u - a); };
    let u = 0, end = top, ends = false;
    if (w.dry) {
      for (u = 8; u > 1; u--) if (Math.abs(surface(...at(u - 1)) - w.high[k][u - 1]) > 0.05) break;
      const v = step[k] && (step[k - 1] || step[k + 1]) ? step[k] : 0; if (v && v <= u) { u = Math.max(0.5, v - 0.5); ends = true; }     // (the strip ends at that step, level)
      if (!ends) end = surface(...at(u));
    }
    const row = s => Math.max(top + (end - top) * s, ends ? -99 : high(u * s) + 0.02);
    p.push(+q.x.toFixed(1), +q.y.toFixed(1), +foot.toFixed(2), +top.toFixed(2), u, +row(1 / 3).toFixed(2), +row(2 / 3).toFixed(2), +end.toFixed(2));
  });
  const m = w.pts[w.pts.length >> 1], d = kerb(m.x + m.nx * inward * 1.2, m.y + m.ny * inward * 1.2);
  return { s: w.s, r: d < 0.6 ? 1 : 2, p };
};
let rows = walls.map(lay);
// No road may sink for a wall's sake: every road is walked over once more, strips and all, and where it lies more than 30 cm under what it was
// laid to, the points taken down round it go back up (the wall then has a little earth against its foot there).
const COLS = 8, strip = (sq, x, y) => {
  let best = -99; for (const [a, b, n0, n1] of sq.get((x >> 3) * 1000 + (y >> 3)) || []) {
    const ex = b[0] - a[0], ey = b[1] - a[1], t = ((x - a[0]) * ex + (y - a[1]) * ey) / (ex * ex + ey * ey || 1); if (t < -0.02 || t > 1.02) continue;
    const nx = n0[0] + (n1[0] - n0[0]) * t, ny = n0[1] + (n1[1] - n0[1]) * t, u = ((x - a[0] - ex * t) * nx + (y - a[1] - ey * t) * ny) / ((a[4] + (b[4] - a[4]) * t) || 1); if (u < -0.05 || u > 1.02) continue;
    const r = Math.max(0, Math.min(2, Math.floor(u * 3))), v = Math.max(0, Math.min(1, u * 3 - r)), H4 = c => [c[3], c[5], c[6], c[7]], ha = H4(a), hb = H4(b), A = ha[r] + (ha[r + 1] - ha[r]) * v, B = hb[r] + (hb[r + 1] - hb[r]) * v; best = Math.max(best, A + (B - A) * t);
  } return best;
};
const squaresOf = rows => { const sq = new Map(); for (const w of rows) { const n = w.p.length / COLS, at = k => w.p.slice(COLS * k, COLS * k + COLS), N = k => { const a = at(Math.max(0, k - 1)), b = at(Math.min(n - 1, k + 1)), l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return [(b[1] - a[1]) / l * w.s, -(b[0] - a[0]) / l * w.s]; };
  for (let k = 0; k + 1 < n; k++) { const a = at(k), b = at(k + 1); if (a[4] <= 0 && b[4] <= 0) continue; const e = [a, b, N(k), N(k + 1)], X = [a[0], b[0], a[0] + e[2][0] * a[4], b[0] + e[3][0] * b[4]], Y = [a[1], b[1], a[1] + e[2][1] * a[4], b[1] + e[3][1] * b[4]];
    for (let i = Math.floor(Math.min(...X)) >> 3; i <= Math.floor(Math.max(...X)) >> 3; i++) for (let j = Math.floor(Math.min(...Y)) >> 3; j <= Math.floor(Math.max(...Y)) >> 3; j++) { const q = i * 1000 + j; (sq.get(q) || sq.set(q, []).get(q)).push(e); } } } return sq; };
const sunk = [], pits = [];                                              // (nor may a footpath past a wall's end, where no strip lies over it)
for (let round = 0; round < 4; round++) {
  const sq = squaresOf(rows), back = new Set(); sunk.length = 0; pits.length = 0;
  const wasAt = (x, y) => { const i = Math.max(0, Math.min(MX - 1.0001, (x - DX / 2) / DX * 2)), j = Math.max(0, Math.min(MY - 1.0001, (y - DX / 2) / DX * 2)), a = i | 0, b = j | 0, u = i - a, v = j - b, o = b * MX + a; return cells(c => z[c], x, y) + (asWas[o] * (1 - u) + asWas[o + 1] * u) * (1 - v) + (asWas[o + MX] * (1 - u) + asWas[o + MX + 1] * u) * v; };
  // (Not a point that would come up through a lower road beside it, or that road's footpath, nor one that the middle of some wall stands on.)
  const lifts = o => { const X = nodeX(o % MX), Y = nodeX((o / MX) | 0), top = cells(c => z[c], X, Y) + asWas[o];
    for (const w of walls) { if (!w.dry || Math.hypot(w.pts[0].x - X, w.pts[0].y - Y) > w.pts.length * 2.5 + 6) continue; const a = w.pts, sc = w.up ? 1 : -1; for (let k = 1; k + 2 < a.length; k++) { const ex = a[k + 1].x - a[k].x, ey = a[k + 1].y - a[k].y, t = ((X - a[k].x) * ex + (Y - a[k].y) * ey) / (ex * ex + ey * ey || 1), u = ((X - a[k].x - ex * t) * a[k].nx + (Y - a[k].y - ey * t) * a[k].ny) * sc; if (t >= 0 && t <= 1 && u > -1 && u < 3.2) return true; } }
    for (let b = -2; b <= 2; b++) for (let a = -2; a <= 2; a++) { const x = X + a, y = Y + b; if (kerb(x, y) > 2) continue; const r = roadAt(x, y); if (r && r.h < top - 0.6 && surface(x, y) < r.h + 0.4) return true; } return false; };
  walls.forEach(w => { if (!w.dry) return; const inward = w.up ? 1 : -1; for (const [q, n] of [[w.pts[0], w.pts[1]], [w.pts.at(-1), w.pts.at(-2)]]) {
    if (!n) continue; const l = Math.hypot(q.x - n.x, q.y - n.y) || 1, tx = (q.x - n.x) / l, ty = (q.y - n.y) / l;
    for (let t = 0.25; t < 4; t += 0.5) for (let u = 0.25; u < 5; u += 0.5) { const x = q.x + tx * t + q.nx * inward * u, y = q.y + ty * t + q.ny * inward * u, d = kerb(x, y); if (!(x > 5 && y > 5 && x < W - 5 && y < H - 5) || d < 0 || d > 5 || on(inB, x, y)) continue;
      const lies = Math.max(surface(x, y), strip(sq, x, y)), up = Math.min(wasAt(x, y), around(x, y)), r = roadAt(x, y); if (!r || up - lies < 0.5 || Math.abs(up - r.h) > 0.6) continue;     // (only where the street is the high side: a hill's own wall would get a heap at its end)
      const i0 = Math.floor((x - DX / 2) / DX * 2), j0 = Math.floor((y - DX / 2) / DX * 2); for (const o of [j0 * MX + i0, j0 * MX + i0 + 1, (j0 + 1) * MX + i0, (j0 + 1) * MX + i0 + 1]) if (out[o] < asWas[o] - 0.02 && !lifts(o)) back.add(o); pits.push([x, y]); } } });
  for (const r of roads) for (let i = 0; i < r.line.length; i++) {
    const q = P[r.line[i]]; if (!q.in) continue; const a = P[r.line[Math.max(0, i - 1)]], b = P[r.line[Math.min(r.line.length - 1, i + 1)]], l = Math.hypot(b.x - a.x, b.y - a.y) || 1, nx = -(b.y - a.y) / l, ny = (b.x - a.x) / l;
    for (let v = 0; v < 2; v += 0.5) for (let s = -Math.floor(r.half - 0.3); s <= r.half - 0.3; s += 0.5) { const x = q.x + nx * s + ny * v, y = q.y + ny * s - nx * v; if (!(x > 5 && y > 5 && x < W - 5 && y < H - 5) || kerb(x, y) > -0.3) continue;
      const i0 = Math.floor((x - DX / 2) / DX * 2), j0 = Math.floor((y - DX / 2) / DX * 2), down = [j0 * MX + i0, j0 * MX + i0 + 1, (j0 + 1) * MX + i0, (j0 + 1) * MX + i0 + 1].filter(o => out[o] < asWas[o] - 0.02); if (!down.length) continue;
      const g = Math.max(surface(x, y), strip(sq, x, y)), want = roadAt(x, y)?.h ?? h[r.line[i]]; if (want - g < 0.3) continue;
      for (const o of down) back.add(o); sunk.push([x, y, want - g]); } }
  if (!back.size) break; log(`roads that sank behind a wall, round ${round + 1}: ${sunk.length} places half a metre apart, and ${pits.length} of footpath past a wall's end, ${back.size} points put back`);
  for (const o of back) { out[o] = asWas[o]; if (high_.delete(o)) took--; } rows = walls.map(lay);
}
// A thin ridge left on a footpath between two strips that were both taken down (at a wall's end on Parkland Boulevard it stood as a heap taller
// than a person): it comes down with them, to the higher of the two. (Not one
// that lies under a wall's own strip, where it can't be seen.)
{
  let ridges = 0; const sq = squaresOf(rows), was = out.slice(), top = o => was[o] + cells(c => z[c], nodeX(o % MX), nodeX((o / MX) | 0)), down = o => was[o] < -0.25;
  for (let b = 2; b < MY - 2; b++) for (let a = 2; a < MX - 2; a++) {
    const o = b * MX + a, X = nodeX(a), Y = nodeX(b), k = kerb(X, Y); if (k < 0.3 || k > 8 || on(inB, X, Y)) continue;
    for (const d of [1, MX]) { if (!down(o - d) || !down(o + d)) continue; const t = top(o), l = top(o - d), r = top(o + d), to = Math.max(l, r); if (t - to < 0.8 || Math.abs(l - r) > 0.8 || free(X, Y, t, to) < 1 || strip(sq, X, Y) > t - 0.3) continue; out[o] += to - t; ridges++; if (process.env.SHOW) log("ridge", X - W / 2, Y - H / 2, t.toFixed(1), to.toFixed(1)); break; }
  }
  if (ridges) rows = walls.map(lay);
  log(`ridges left between two lowered strips of footpath: ${ridges} points taken down`);
}
{ const len = l => Math.round(l.reduce((a, w) => a + w.pts.length * 2, 0)); log(`walls: ${walls.length} (${len(walls)} m), ${walls.filter(w => w.above).length} of them above any flood and ${walls.filter(w => w.dry && !w.above).length} more cut free where water comes; ${rails.length} guard rails (${Math.round(rails.reduce((a, r) => a + r.p.length, 0))} m); ${took} points of the ground taken down behind them`); }
// The tunnels' fronts. The ground's points go down to the road's level in front of each opening and as deep in as the dark room behind it; the hill
// is laid over that as a strip, like the one behind a wall, at the height it had (and never under the room's roof).
//   mouths  { x, y, d, foot, grade, clear, o, p }: the front's middle, the way in, the road's height there and how it goes on (m a metre), the headroom,
//           the openings along it (m from the middle, to the right of the way in), and the front's points as a wall's are (p, above)
const fronts = [];
{
  const was = out.slice(), old = (x, y) => { const i = Math.max(0, Math.min(MX - 1.0001, (x - DX / 2) / DX * 2)), j = Math.max(0, Math.min(MY - 1.0001, (y - DX / 2) / DX * 2)), a = i | 0, b = j | 0, u = i - a, v = j - b, o = b * MX + a; return cells(c => z[c], x, y) + (asWas[o] * (1 - u) + asWas[o + 1] * u) * (1 - v) + (asWas[o + MX] * (1 - u) + asWas[o + MX + 1] * u) * v; };
  let dug = 0;
  for (const m of mouths) {
    // The hill laid over reaches as far as the ground is dug under it, one point more (RIM past the room): any less, and a wedge of the dig shows in the
    // road above. Not at a side with no hill, nor out into a road (the railing stands on the front), nor on the railway, whose fronts are close together.
    // It lies as high as the ground does between its own points too: a road is crowned, and a straight slab left slivers of the dig above it.
    const e = m.o.at(-1)[1], RIM = 7.2, lid = m.deep + RIM, roof = u => m.foot + m.grade * Math.max(0, u) + m.clear + 0.45, R = lid + e + RIM, p = [],
      side = [-1, 1].map(o => { const v = o * (e + WING), X = m.x + m.t[0] * v + m.d[0] * lid / 3, Y = m.y + m.t[1] * v + m.d[1] * lid / 3; return e + (!m.rail && old(X, Y) - m.foot > 2.5 && kerb(m.x + m.t[0] * o * (e + RIM), m.y + m.t[1] * o * (e + RIM)) > 0 ? RIM : WING); });
    const n = Math.ceil((side[0] + side[1]) / 2.5); for (let k = 0; k <= n; k++) {
      const v = -side[0] + (side[0] + side[1]) * k / n, X = m.x + m.t[0] * v, Y = m.y + m.t[1] * v, over = Math.abs(v) < e + 1.5, lie = u => Math.max(old(X + m.d[0] * u, Y + m.d[1] * u), over && u <= m.deep + 0.5 ? roof(u) : -99), a = lie(lid / 3), top = Math.max(a, over ? m.foot + m.clear + BEAM : -99);
      let b = lie(lid * 2 / 3); const c = lie(lid), b0 = b; for (let q = 1; q < 10; q++) { const t = q / 10, u = lid * (1 + 2 * t) / 3, h = t < 0.5 ? a + (b - a) * 2 * t : b + (c - b) * (2 * t - 1), w = t < 0.5 ? 2 * t : 2 - 2 * t, low = Math.max(...[-1.2, 0, 1.2].map(g => old(X + m.d[0] * u + m.t[0] * g, Y + m.d[1] * u + m.t[1] * g))) + 0.01 - h; if (low > 0) b = Math.min(b0 + 0.25, b + low / w); }
      p.push(X, Y, Math.min(m.foot, old(X - m.d[0] * 0.5, Y - m.d[1] * 0.5)), top, lid, a, b, c);
    }
    // (One level line along its top, as concrete is poured, falling only where the hill falls away.)
    const most = med(p.filter((_, q) => q % COLS === 3)); for (let q = 3; q < p.length; q += COLS) if (Math.abs(p[q] - most) < 0.9) p[q] = Math.max(most, p[q + 2]);
    fronts.push({ x: +m.x.toFixed(1), y: +m.y.toFixed(1), d: m.d.map(v => +v.toFixed(3)), foot: +m.foot.toFixed(2), grade: +m.grade.toFixed(3), clear: +m.clear.toFixed(1), deep: +m.deep.toFixed(1), rail: m.rail ? 1 : 0, o: m.o.map(a => a.map(v => +v.toFixed(1))), p: p.map(v => +v.toFixed(2)) });
    for (let b = Math.floor((m.y - R) / 2.5); b <= (m.y + R) / 2.5; b++) for (let a = Math.floor((m.x - R) / 2.5); a <= (m.x + R) / 2.5; a++) {
      if (a < 0 || b < 0 || a >= MX || b >= MY) continue; const x = nodeX(a), y = nodeX(b), [u, v] = inside(m, x, y), far = Math.abs(v), o = b * MX + a; if (u < -9 || u > m.deep + 2.6 || far > e + (u < 0 ? 1.3 : 2.7)) continue;
      const want = m.foot + m.grade * u - (u < 0 ? 0.01 : 0.3) - cells(c => z[c], x, y), k = ss(-9, -5, u), v1 = out[o] + (want - out[o]) * k; out[o] = far > e ? Math.min(out[o], v1) : v1; if (Math.abs(out[o] - was[o]) > 0.005) dug++;
    }
  }
  // A point just past those can still hold up a corner of ground that pokes through the room's side: it goes down too, and only it. (Not
  // at the back, where it is black, and where the hill laid over would be left with a slit behind it.)
  let more = 0; const top = o => out[o] + cells(c => z[c], nodeX(o % MX), nodeX((o / MX) | 0));
  for (const m of mouths) for (let round = 0, found = true; found && round < 6; round++) {
    found = false;
    for (const [v0, v1] of m.o) for (let u = 0.25; u < m.deep - 1.5 && !found; u += 0.25) for (let k = 0, c = Math.ceil((v1 - v0) / 0.25); k <= c; k++) {
      const v = v0 + 0.05 + (v1 - v0 - 0.1) * k / c;
      const x = m.x + m.d[0] * u + m.t[0] * v, y = m.y + m.d[1] * u + m.t[1] * v, a = (x - nodeX(0)) / 2.5, b = (y - nodeX(0)) / 2.5, i = Math.floor(a), j = Math.floor(b), s = a - i, t = b - j, o = j * MX + i, T = s + t <= 1 ? [[o, 1 - s - t], [o + 1, s], [o + MX, t]] : [[o + MX + 1, s + t - 1], [o + MX, 1 - s], [o + 1, 1 - t]];
      if (T.reduce((h, [n, w]) => h + top(n) * w, 0) < m.foot + m.grade * u) continue;
      const n = T.reduce((p, q) => top(q[0]) > top(p[0]) ? q : p)[0], [nu] = inside(m, nodeX(n % MX), nodeX((n / MX) | 0)), want = m.foot + m.grade * nu - 0.3; if (top(n) <= want + 0.01) continue;
      out[n] += want - top(n); more++; found = true; break;
    }
  }
  log(`tunnel mouths: ${dug} points of the ground moved for them, and ${more} whose ground poked through a side`);
}
// Where a road goes out onto a bridge with the land metres below, the ground fell away just short of the deck and showed as a brown, toothed
// seam across the road: it goes on under the deck's first metres, out of sight, as an abutment does.
{
  let held = 0, ends = 0; const at = new Map(); for (const r of F.roads) for (const k of [0, r.p.length - 2]) at.set(`${Math.round(r.p[k])},${Math.round(r.p[k + 1])}`, 1);
  F.bridges.forEach((b, i) => { const v = decks.ways[i]; if (!v || b.kind !== "road") return; const p = b.pts, n = p.length, q = densify(p);
    for (const e of [0, 1]) { const x0 = p[e ? n - 2 : 0], y0 = p[e ? n - 1 : 1], k0 = e ? q.xs.length - 1 : 0, k1 = e ? k0 - 1 : 1; if (v[k0] == null) continue; let meets = false; for (let a = -2; a <= 2; a++) for (let c = -2; c <= 2; c++) if (at.has(`${Math.round(x0) + a},${Math.round(y0) + c}`)) meets = true; if (!meets) continue;
      const l = Math.hypot(q.xs[k1] - x0, q.ys[k1] - y0) || 1, ux = (q.xs[k1] - x0) / l, uy = (q.ys[k1] - y0) / l, top = surface(x0 - ux * 2.5, y0 - uy * 2.5); if (Math.abs(top - v[k0] / 100) > 1.2) continue;   // (the street really is up at the deck there)
      let m = 0; const todo = [], u0 = o => (nodeX(o % MX) - x0) * ux + (nodeX((o / MX) | 0) - y0) * uy > 0.3; for (let c = Math.floor(y0 / 2.5) - 4; c <= y0 / 2.5 + 4; c++) for (let a = Math.floor(x0 / 2.5) - 4; a <= x0 / 2.5 + 4; a++) { if (a < 0 || c < 0 || a >= MX || c >= MY) continue; const X = nodeX(a), Y = nodeX(c), u = (X - x0) * ux + (Y - y0) * uy, s = Math.abs((Y - y0) * ux - (X - x0) * uy), o = c * MX + a; if (u < -2.6 || u > 6 || s > b.w / 2 + (u > 0.3 ? 2.6 : 0.3)) continue;
        const over = Math.min(...[[0, 0], [1.5, 0], [-1.5, 0], [0, 1.5], [0, -1.5]].map(([i, j]) => low[Math.floor(Y + j) * W + Math.floor(X + i)])); if (u >= 0 && Math.abs(over - v[k0] / 100) > 1.5) continue;     // (another deck, lower down, or none)
        const want = u < 0 ? Math.min(top, v[k0] / 100) - 0.02 : Math.min(top, over) - 0.55, g = cells(w => z[w], X, Y); if (free(X, Y, g, want) < 1) continue; if (s > b.w / 2 + 0.3) { if (g + out[o] > want) todo.push([o, want - g]); continue; } if (g + out[o] < want - 1) m++; todo.push([o, want - g]); }
      if (m) { for (const [o, t] of todo) if (u0(o) || out[o] < t) out[o] = t; held += m; ends++; } } });
  log(`bridge ends with the land far below: ${ends}, ${held} points of the ground go on under the deck`);
}
// The ramps into car parks, last: nothing else may move the ground there any more.
const ramps = layRamps({ out, MX, MY, node: nodeX, cell: (x, y) => cells(c => z[c], x, y), survey, kerb, built: (x, y) => on(inB, x, y), kept: (x, y) => rows.reduce((d, w) => { for (let k = 0; k < w.p.length; k += 8) d = Math.min(d, Math.hypot(w.p[k] - x, w.p[k + 1] - y)); return d; }, 99), W, H, log });
export { rows, rails, walls, fronts, ramps };
if (process.argv[1]?.endsWith("roadbed.mjs")) {
  const sides = JSON.stringify({ sources: "State of Queensland LiDAR 2019 (CC BY 4.0); © OpenStreetMap contributors (ODbL 1.0). Walls and rails worked out from the ground's shape, not surveyed", walls: rows, rails, mouths: fronts, ramps });
  fs.writeFileSync(process.env.ROADBED_OUT ? new URL("file:///" + process.env.ROADBED_OUT.replaceAll("\\", "/").replace(/[^/]+$/, "roadsides.json")) : new URL("roadsides.json", OUT), sides); log(`roadsides.json: ${(sides.length / 1024).toFixed(0)} KB`);
  const buf = zlib.gzipSync(Buffer.from(Int16Array.from(out, v => Math.round(v * 100)).buffer), { level: 9 });
  fs.writeFileSync(process.env.ROADBED_OUT ? new URL("file:///" + process.env.ROADBED_OUT.replaceAll("\\", "/")) : new URL("evenground.bin", OUT), buf);
  log(`evenground.bin: ${n} points moved for the roads (${(n * DX * DX / 4 / 1e4).toFixed(1)} ha), ${most.toFixed(1)} m at most, ${(buf.length / 1024).toFixed(0)} KB`);
}
export { roads, P, h as line, lean, survey, around, kerb, F as features };
// For looking into one place (local metres).
export const at = (x, y) => ({ kerb: kerb(x, y), survey: survey(x, y), was: drawn(x, y), now: cells(c => z[c], x, y) + (() => { const a = Math.max(0, Math.min(MX - 1.0001, (x - DX / 2) / DX * 2)), b = Math.max(0, Math.min(MY - 1.0001, (y - DX / 2) / DX * 2)), i = a | 0, j = b | 0, u = a - i, v = b - j, o = j * MX + i; return (out[o] * (1 - u) + out[o + 1] * u) * (1 - v) + (out[o + MX] * (1 - u) + out[o + MX + 1] * u) * v; })(), road: roadAt(x, y), dry: free(x, y, drawn(x, y), roadAt(x, y)?.h ?? 99), rail: rail(x, y) });
