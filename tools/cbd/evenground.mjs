// Even footpaths, for the drawing only: data-raw/cbd/even-5m.bin, how far the drawn ground stands off the model's
// at each 5 m cell, which roadbed.mjs takes on into public/data/cbd/evenground.bin with the roads. Run: npm run cbd:even (after cbd:build, cbd:streets and the recordings).
//
// The model's ground is the mean of the 1 m survey over 5 m cells. Where a planter, a raised forecourt a few metres wide or a
// piece of building the survey kept as ground runs beside a street at a slant, the cells catch it by turns, and the footpath
// rises and falls every 8 m or so. A real footpath follows its kerb: here each cell between the kerb and the shopfronts goes to
// the height of the road at the nearest kerb plus a fall of 2 cm a metre, unless it stands so far off that it is a real change of
// level (a terrace, a bank, a wall), which stays.
//
// Freely where no recording ever brings water, with a margin; where one does, only along buildings' fronts and only where the drawn
// water's edge stays within a cell of the model's (below: it prints how far it moves, and the places left bumpy for it). The model's
// own ground (grid.bin) is never touched, and the figures, scores and flood lines read that.
// Format: gzip of Int8[NX × NY], steps of 2 cm.
import fs from "node:fs"; import zlib from "node:zlib"; import sharp from "sharp";
import { AREA, NX, NY } from "./area.mjs"; import { DEPTH, openReplay } from "../../src/sim/replay.js";
const OUT = new URL("../../public/data/cbd/", import.meta.url), read = f => fs.readFileSync(new URL(f, OUT)), DX = AREA.DX, W = AREA.W, H = AREA.H, N = NX * NY;
const KIND = { GROUND: 0, CHANNEL: 1, ROAD: 2, BUILDING: 5, PARK: 6 };
const g = read("grid.bin"), z = Float32Array.from(new Int16Array(g.buffer.slice(g.byteOffset, g.byteOffset + 2 * N)), v => v / 100), kind = g.subarray(2 * N, 3 * N);
const ss = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

// The street map (streets.webp, 1 m): R the distance behind the kerb (−4 … 12 m), B over 20 off the railways.
const { data: st, info } = await sharp(read("streets.webp")).raw().toBuffer({ resolveWithObject: true });
const px = (x, y) => (Math.max(0, Math.min(H - 1, Math.floor(y))) * W + Math.max(0, Math.min(W - 1, Math.floor(x)))) * info.channels;
const kerb = (x, y) => st[px(x, y)] / 255 * 16 - 4, rail = (x, y) => st[px(x, y) + 2] <= 20;
const at = (x, y) => {                                                     // the model's ground, as drawn (local metres)
  const a = x / DX - 0.5, b = y / DX - 0.5, i = Math.max(0, Math.min(NX - 2, Math.floor(a))), j = Math.max(0, Math.min(NY - 2, Math.floor(b))), u = Math.max(0, Math.min(1, a - i)), v = Math.max(0, Math.min(1, b - j)), c = j * NX + i;
  return (z[c] * (1 - u) + z[c + 1] * u) * (1 - v) + (z[c + NX] * (1 - u) + z[c + NX + 1] * u) * v;
};

// The deepest water any recording brings to each cell, and how far (cells) each lies from any it reaches.
const wet = new Float32Array(N);
{
  const s = read("spots.bin"), len = s.readUInt32LE(4), head = JSON.parse(s.subarray(8, 8 + len));
  for (const k of head.keys) { const r = zlib.gunzipSync(s.subarray(8 + len + k.at, 8 + len + k.at + k.len)); for (let c = 0; c < N; c++) wet[c] = Math.max(wet[c], DEPTH[r[c]]); }
  for (let c = 0; c < N; c++) if (kind[c] === KIND.CHANNEL) wet[c] = Math.max(wet[c], 1);
}
const away = new Float32Array(N).fill(9);
for (let j = 0; j < NY; j++) for (let i = 0; i < NX; i++) for (let b = -5; b <= 5; b++) for (let a = -5; a <= 5; a++) { const p = i + a, q = j + b; if (p >= 0 && q >= 0 && p < NX && q < NY && wet[q * NX + p] > 0) away[j * NX + i] = Math.min(away[j * NX + i], Math.hypot(a, b)); }
export const dryShare = c => ss(1.5, 4, away[c]);                           // 0 within 7.5 m of water that ever came, 1 from 20 m

// The road beside a point behind the kerb: its height at the nearest kerb, from a plane through the carriageway within 12 m of it,
// the near squares counting most and those off the plane (another road's deck, a ramp's side) counted out. Null without enough road.
function roadAt(x, y) {
  const d = kerb(x, y); let gx = kerb(x + 1.5, y) - kerb(x - 1.5, y), gy = kerb(x, y + 1.5) - kerb(x, y - 1.5); const l = Math.hypot(gx, gy); if (l < 0.6) return null; gx /= l; gy /= l;
  let kx = x, ky = y; for (let k = 0; k < 3; k++) { const e = kerb(kx, ky); kx -= gx * e; ky -= gy * e; }                 // the foot on the kerb line
  if (Math.abs(kerb(kx, ky)) > 1.2) return null;
  const P = [];
  for (let b = -12; b <= 12; b++) for (let a = -12; a <= 12; a++) { const r = Math.hypot(a, b); if (r > 12 || kerb(kx + a, ky + b) > -1.2) continue; P.push([a, b, at(kx + a, ky + b), Math.exp(-r * r / 60)]); }
  if (P.length < 25) return null;
  let q = null;
  for (let it = 0; it < 6; it++) {                                         // least squares, reweighted by how far off each lies
    const M = [0, 0, 0, 0, 0, 0], V = [0, 0, 0];
    for (const [a, b, h, w0] of P) { const w = q ? w0 / (1 + ((h - q[0] - q[1] * a - q[2] * b) / 0.1) ** 2) : w0; M[0] += w; M[1] += w * a; M[2] += w * b; M[3] += w * a * a; M[4] += w * a * b; M[5] += w * b * b; V[0] += w * h; V[1] += w * a * h; V[2] += w * b * h; }
    const [m, sa, sb, aa, ab, bb] = M, e = 0.02 * m, A = [[m, sa, sb], [sa, aa + e * 25, ab], [sb, ab, bb + e * 25]];                // (a little stiffness: a short stretch of road can't tilt it)
    const det = B => B[0][0] * (B[1][1] * B[2][2] - B[1][2] * B[2][1]) - B[0][1] * (B[1][0] * B[2][2] - B[1][2] * B[2][0]) + B[0][2] * (B[1][0] * B[2][1] - B[1][1] * B[2][0]), D = det(A); if (Math.abs(D) < 1e-9) return null;
    q = [0, 1, 2].map(k => det(A.map((r, i) => r.map((v, j) => (j === k ? V[i] : v)))) / D);
  }
  if (Math.hypot(q[1], q[2]) > 0.2) return null;                           // no street is that steep: a ramp's side or a wall
  return { d, y: q[0] };
}

// The footpath's fall, m a metre; how far off the kerb's level a change of level starts to be real, and is. A dip gets more: beside a kerb
// it is a stairwell or a pit (Anzac Square's subway stairs under Adelaide Street), a hole with smeared sides on a 5 m grid.
export const FALL = 0.02, REAL = [0.9, 1.6], DIP = [1.7, 2.4];
const want = new Float32Array(N), why = {};
const no = k => { why[k] = (why[k] || 0) + 1; };
const near = (i, j, r, f) => { for (let b = -r; b <= r; b++) for (let a = -r; a <= r; a++) { const p = i + a, q = j + b; if (p >= 0 && q >= 0 && p < NX && q < NY && f(q * NX + p)) return true; } return false; };
for (let j = 3; j < NY - 3; j++) for (let i = 3; i < NX - 3; i++) {
  const c = j * NX + i, x = (i + 0.5) * DX, y = (j + 0.5) * DX, d = kerb(x, y), b = kind[c] === KIND.BUILDING;
  if (kind[c] === KIND.CHANNEL || d <= 0 || d > 11.5 || rail(x, y)) continue;
  // Full weight on the footpath itself; as far as the wall where one stands close behind; into the wall's own cells, whose ground
  // the slope at the shopfront's foot comes from.
  const front = b || near(i, j, 1, k => kind[k] === KIND.BUILDING), w = b ? 1 - ss(9, 11.5, d) : front ? 1 - ss(8, 11, d) : kind[c] === KIND.PARK ? 1 - ss(2, 5, d) : 1 - ss(4, 8, d);
  if (w <= 0) continue;
  const r = roadAt(x, y); if (!r) { no("no road beside"); continue; }
  const off = r.y + FALL * d - z[c]; want[c] = off * w * (1 - (off > 0 ? ss(...DIP, off) : ss(...REAL, -off)));
}
// Laid by hand, where a street's edge is too broken for the rule: [corners, height at x, y], metres from the tile's middle.
// Roma Street under the Turbot Street viaduct: the survey has flat paving at 11 m between the kerb and the abutment, with the tops of a
// driveway's walls and a dip beside a pier in it.
const HAND = [
  [[-352, -525, -325, -525, -319, -511, -318, -505, -324, -499, -334, -498.5, -346, -504, -353, -507], (x, y) => 10.93 + 0.015 * Math.max(0, -500 - y)],
];
const inside = (g, x, y) => { let a = false; for (let k = 0, m = g.length - 2; k < g.length; m = k, k += 2) if ((g[k + 1] > y) !== (g[m + 1] > y) && x < g[k] + (g[m] - g[k]) * (y - g[k + 1]) / (g[m + 1] - g[k + 1])) a = !a; return a; };
for (const [g, h] of HAND) for (let c = 0; c < N; c++) { const x = (c % NX + 0.5) * DX - W / 2, y = (((c / NX) | 0) + 0.5) * DX - H / 2; if (inside(g, x, y)) want[c] = h(x, y) - z[c]; }
export { want, z, kind, wet, away, NX as nx, NY as ny, at };

// ---------- where floodwater comes ----------
// There the drawn ground may leave the model's only on the footpath along a building's front (no lawns or beds), only where the bumps show, and only where
// the drawn water's edge hardly moves: at the worst of 2022, 2011 and 1974 and at 14:30 on 12 January 2011 (where the story stands in
// the street), by no more than 2 m on average within a 40 m square and nowhere by more than 5 m, a cell. Each place that fails goes back
// to the model's ground. Eagle Street by the Riverside Centre is evened whole: it was looked at and chosen (23 Dec 2026).
const MEAN = 2, MOST = 5, CHOSEN = [335, -485, 445, -385], TILE = 8;
export const signed = (h, G) => {                                                 // the drawn depth, + under water, as src/water/field.js has it
  const D = new Float32Array(N).fill(-1.5);
  for (let c = 0; c < N; c++) {
    if (h[c] > 0.005) { D[c] = z[c] + h[c] - G[c]; continue; }
    const i = c % NX, j = (c / NX) | 0; let e = -1e9;
    for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) { const p = i + a, q = j + b, n = q * NX + p; if (p >= 0 && q >= 0 && p < NX && q < NY && h[n] > 0.005) e = Math.max(e, z[n] + h[n]); }
    if (e > -1e8) D[c] = Math.max(-1.5, G[c] === z[c] || e > z[c] ? Math.min(-0.02, e - z[c]) : e - G[c]);
  }
  return D;
};
export async function moments() {
  const s = read("spots.bin"), len = s.readUInt32LE(4), head = JSON.parse(s.subarray(8, 8 + len)), out = [];
  for (const k of head.keys) { if (!/^\d{4}$/.test(k.key)) continue; const r = zlib.gunzipSync(s.subarray(8 + len + k.at, 8 + len + k.at + k.len)); out.push({ name: `${k.key} at its highest`, h: Float32Array.from({ length: N }, (_, c) => DEPTH[r[c]]) }); }
  const f = read("replay-2011.bin"), r = await openReplay(f.buffer.slice(f.byteOffset, f.byteOffset + f.length), async b => new Uint8Array(zlib.gunzipSync(b))), k = Math.round((Date.parse("2011-01-12T14:30:00+10:00") - r.header.clock0) / 1000 / r.header.step); await r.ready(k);
  const d = r.frame(k).d, h = new Float32Array(N); r.cells.forEach((c, i) => { h[c] = DEPTH[d[i]]; }); out.push({ name: "14:30, 12 January 2011", h });
  return out;
}
// How far the drawn water's edge moves, a point each metre of it, both ways round (a new pool counts by how far it lies from old water's
// edge, a lost one likewise): [x, y, m, was it the old edge] in local metres, only near the cells in `on`.
// `covered(x, y)`: water there in D1 lies under something drawn over it, so it isn't seen.
export function moved(D0, D1, on, covered = null) {
  const near_ = new Uint8Array(N); for (let c = 0; c < N; c++) if (on[c]) for (let b = -3; b <= 3; b++) for (let a = -3; a <= 3; a++) near_[c + b * NX + a] = 1;
  const V = new Map(), look = (D, x, y) => { const a = (x + 0.5) / DX - 0.5, b = (y + 0.5) / DX - 0.5, i = Math.floor(a), j = Math.floor(b), u = a - i, v = b - j, c = j * NX + i; return (D[c] * (1 - u) + D[c + 1] * u) * (1 - v) + (D[c + NX] * (1 - u) + D[c + NX + 1] * u) * v > 0 ? 1 : 0; };
  for (let c = 0; c < N; c++) if (near_[c] && kind[c] !== KIND.BUILDING) { const X = (c % NX) * DX, Y = ((c / NX) | 0) * DX; for (let b = 0; b < DX; b++) for (let a = 0; a < DX; a++) V.set((Y + b) * W + X + a, look(D0, X + a, Y + b) + 2 * (covered?.(X + a, Y + b) ? 0 : look(D1, X + a, Y + b))); }
  const edge = bit => { const o = new Set(); for (const [p, v] of V) if (v & bit) for (const q of [p - 1, p + 1, p - W, p + W]) { const n = V.get(q); if (n !== undefined && !(n & bit)) { o.add(p); break; } } return o; };
  const E0 = edge(1), E1 = edge(2), out = [];
  for (const [A, B, was] of [[E1, E0, false], [E0, E1, true]]) for (const p of A) { let m = 20; if (B.has(p)) m = 0; else for (let r = 1; r < m; r++) for (let a = -r; a <= r; a++) for (const q of [p + a - r * W, p + a + r * W, p - r + a * W, p + r + a * W]) if (B.has(q)) m = Math.min(m, Math.hypot(a, r)); out.push([p % W, Math.floor(p / W), m, was]); }
  return out;
}
export async function floodedShare(log = () => {}) {
  const share = new Float32Array(N), cand = new Uint8Array(N), chosen = new Uint8Array(N), M = await moments();
  // (Not where a fifth of the cell is lawn or garden bed on OpenStreetMap, off the street map's footpaths. Not from landcover.webp, whose lawns
  // are partly read off the State's photo: that is for non-commercial use only, and this file goes out under OpenStreetMap's licence.)
  const { osmLawn } = await import("./greens.mjs"), { readOsm } = await import("./osm.mjs"), grass = osmLawn(readOsm(new URL("../../data-raw/cbd/osm.xml", import.meta.url)));
  const lawn = (i, j) => { let n = 0; for (let b = 0; b < DX; b++) for (let a = 0; a < DX; a++) { const x = i * DX + a, y = j * DX + b; if (grass[y * W + x] && st[px(x, y) + 1] / 255 * 8 - 4 >= 0) n++; } return n >= DX * DX / 5; };
  for (let c = 0; c < N; c++) {
    const i = c % NX, j = (c / NX) | 0, x = (i + 0.5) * DX - W / 2, y = (j + 0.5) * DX - H / 2;
    if (Math.abs(want[c]) < 0.02 || dryShare(c) === 1) continue;
    if (x > CHOSEN[0] && x < CHOSEN[2] && y > CHOSEN[1] && y < CHOSEN[3]) { chosen[c] = 1; share[c] = 1; continue; }
    if (kind[c] !== KIND.PARK && !lawn(i, j) && near(i, j, 2, k => kind[k] === KIND.BUILDING)) cand[c] = 1;
  }
  // Only where the ground waves: within two cells of one that stands 10 cm or more off the plane that best fits the footpath round it (5 x 5
  // cells). One that only slopes up from its kerb or down to it, the same all along, looks right and stays.
  const all = cand.slice(), wave = c => {
    const P = []; let mx = 0, my = 0, mv = 0; for (let b = -2; b <= 2; b++) for (let a = -2; a <= 2; a++) { const k = c + b * NX + a; if (all[k]) { P.push([a, b, z[k]]); mx += a; my += b; mv += z[k]; } }
    const n = P.length; if (n < 6) return false; mx /= n; my /= n; mv /= n; let xx = 1e-6, yy = 1e-6, xy = 0, xv = 0, yv = 0; for (const [a, b, v] of P) { xx += (a - mx) ** 2; yy += (b - my) ** 2; xy += (a - mx) * (b - my); xv += (a - mx) * (v - mv); yv += (b - my) * (v - mv); }
    const d = xx * yy - xy * xy || 1e-6, p = (xv * yy - yv * xy) / d, q = (yv * xx - xv * xy) / d; return Math.abs(z[c] - (mv - p * mx - q * my)) > 0.1;
  };
  const waves = Uint8Array.from(all, (v, c) => (v && wave(c) ? 1 : 0)); for (let c = 0; c < N; c++) if (cand[c] && !near(c % NX, (c / NX) | 0, 2, k => waves[k])) cand[c] = 0;
  const seen = new Uint8Array(N); let flat = 0;
  for (let c0 = 0; c0 < N; c0++) if (cand[c0] && !seen[c0]) { const Q = [c0]; seen[c0] = 1; for (let k = 0; k < Q.length; k++) for (const o of [1, -1, NX, -NX, NX + 1, NX - 1, 1 - NX, -1 - NX]) { const n = Q[k] + o; if (cand[n] && !seen[n]) { seen[n] = 1; Q.push(n); } } if (Q.filter(c => Math.abs(want[c]) > 0.12).length < 3 || !Q.some(c => Math.abs(want[c]) > 0.2)) { flat++; for (const c of Q) cand[c] = 0; } }
  const first = cand.slice(), ground = () => { for (let c = 0; c < N; c++) if (cand[c]) { let k = 1; for (const o of [1, -1, NX, -NX]) if (first[c + o] && !cand[c + o]) k = 0.5; share[c] = k; } else if (!chosen[c]) share[c] = 0; return Float32Array.from(z, (v, c) => { const s = Math.max(dryShare(c), share[c]), q = Math.round(want[c] * s * 50) / 50; return q ? v + q : v; }); };
  for (let it = 0; it < 40; it++) {
    const G = ground(), on = cand; let bad = 0;
    for (const { name, h } of M) {
      const T = new Map(); for (const e of moved(signed(h, z), signed(h, G), on)) { const t = Math.floor(e[0] / DX / TILE) * 1000 + Math.floor(e[1] / DX / TILE); (T.get(t) || T.set(t, []).get(t)).push(e); }
      for (const l of T.values()) { const mean = l.reduce((a, e) => a + e[2], 0) / l.length, worst = Math.max(...l.map(e => e[2])); if (mean <= MEAN && worst <= MOST) continue; const lim = worst > MOST ? MOST : MEAN; for (const [x, y, m] of l) if (m > lim) { const i = Math.floor(x / DX), j = Math.floor(y / DX); for (let b = -2; b <= 2; b++) for (let a = -2; a <= 2; a++) { const c = (j + b) * NX + i + a; if (cand[c]) { cand[c] = 0; bad++; } } } }
    }
    log(`round ${it + 1}: ${bad} cells back to the model's ground`); if (!bad) break;
  }
  const G = ground(); return { share, first, cand, chosen, G, M, flat };
}
if (process.argv[1]?.endsWith("evenground.mjs")) {
  const { share, first, cand, chosen, G, M, flat } = await floodedShare(console.log), out = new Int8Array(N); let n = 0, m = 0;
  for (let c = 0; c < N; c++) { const v = Math.max(-127, Math.min(127, Math.round(want[c] * Math.max(dryShare(c), share[c]) * 50))); out[c] = v; if (v) n++; if (Math.abs(v) >= 8) m++; }
  const buf = zlib.gzipSync(out, { level: 9 }); fs.writeFileSync(new URL("../../data-raw/cbd/even-5m.bin", import.meta.url), buf);
  console.log(`even-5m.bin: ${n} cells moved, ${m} by 16 cm or more, ${(buf.length / 1024).toFixed(1)} KB`, why);
  // What it comes to where water comes.
  const say = (t, on) => {
    const v = []; for (let c = 0; c < N; c++) if (on[c] && kind[c] !== KIND.BUILDING && out[c]) v.push(Math.abs(out[c]) / 50); v.sort((a, b) => a - b);
    console.log(`${t}: ${v.length} open cells (${(v.length * 25 / 1e4).toFixed(2)} ha), mean ${(v.reduce((a, b) => a + b, 0) / v.length).toFixed(2)} m, most ${v.at(-1)?.toFixed(2)}, over 15 cm ${v.filter(a => a > 0.15).length}`);
    for (const { name, h } of M) { const e = moved(signed(h, z), signed(h, G), on).map(e => e[2]).sort((a, b) => a - b); if (e.length) console.log(`  ${name}: ${e.length / 2 | 0} m of edge, ${e.filter(a => a >= 1).length / 2 | 0} m of it moves 1 m or more; mean ${(e.reduce((a, b) => a + b, 0) / e.length).toFixed(2)} m, most ${e.at(-1).toFixed(1)}`); }
  };
  say("Eagle Street", chosen); say("elsewhere", cand);
  // The places left as they are although their bumps show.
  const left = [], seen = new Uint8Array(N), S = JSON.parse(read("places.json")).streets, street = (x, y) => { let b = null; for (const s of S) for (let k = 0; k + 3 < s.p.length; k += 2) { const dx = s.p[k + 2] - s.p[k], dy = s.p[k + 3] - s.p[k + 1], t = Math.max(0, Math.min(1, ((x - s.p[k]) * dx + (y - s.p[k + 1]) * dy) / (dx * dx + dy * dy || 1))), d = Math.hypot(x - s.p[k] - dx * t, y - s.p[k + 1] - dy * t); if (!b || d < b[0]) b = [d, s.n]; } return b[1]; };
  for (let c0 = 0; c0 < N; c0++) if (first[c0] && !cand[c0] && !seen[c0]) { const Q = [c0]; seen[c0] = 1; for (let k = 0; k < Q.length; k++) for (let b = -2; b <= 2; b++) for (let a = -2; a <= 2; a++) { const n = Q[k] + b * NX + a; if (first[n] && !cand[n] && !seen[n]) { seen[n] = 1; Q.push(n); } } const w = Math.max(...Q.map(c => Math.abs(want[c]))); if (w < 0.2) continue; const x = Q.reduce((a, c) => a + (c % NX + 0.5) * DX, 0) / Q.length, y = Q.reduce((a, c) => a + (((c / NX) | 0) + 0.5) * DX, 0) / Q.length; left.push([w, `${street(x, y)} (${(x - W / 2).toFixed(0)}, ${(y - H / 2).toFixed(0)}) ${Q.length} cells, bumps to ${w.toFixed(2)} m`]); }
  left.sort((a, b) => b[0] - a[0]); console.log(`left on the model's ground, ${left.length} places (${flat} stretches had no bumps to speak of):\n  ` + left.map(l => l[1]).join("\n  "));
}
