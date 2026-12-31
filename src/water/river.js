// The Brisbane River's current, drawn. The model holds the river at a level along a slope and doesn't model its
// own flow (faces between held cells carry none: "Bank leak" in CLAUDE.md), so on the map it lay as one still
// sheet, though in flood it ran at 2–3 m/s and carried logs, pontoons and pieces of the Riverwalk. Everything here
// is drawn for the look, from three things the model does know: where the river is (its held cells), its
// centreline (meta.river, from OSM), and its level and slope at each moment (S.stage, S.profile).
//   speed     Manning's formula, v = R^(2/3) √S / n, for the made-up 9.8 m bed plus the stage, n 0.035, the slope
//             the river profile gives at that stage (the mean of its rise upstream and fall downstream). About
//             2.5 m/s at 2022's peak, 2.9 at 2011's and 3.3 at 1974's; at a high tide the profile is flat and the
//             current all but still (0.12 m/s is kept so the water isn't frozen).
//   across    faster in the middle, slowing over the 60 m nearest each bank (where the bed shelves), faster on the
//             outside of bends, and slow with eddies on the inside just past each point (from the centreline's
//             curvature, lagged 150 m downstream).
//   piers     a wake trails behind every pier standing in the river (bridges.js `riverPiers`), with boils.
// Two textures at 2.5 m over the tile, built on the CPU once per world:
//   A (RGBA16F)  s along the smoothed centreline, downstream positive (as a multiple of 32 m plus the rest, so
//                half floats keep it to 2 cm and bilinear filtering stays exact), n across it (m), lee (0–1)
//   B (RGBA8)    speed share (0 … 1.25, ×0.8), wake (0–1), flow direction x and z (×0.5 + 0.5)
// The water material reads them through `riverAt(p)`; the floating debris (below) reads the same values on the CPU, but for one: the
// river's cells are 5 m squares, and where a flood covers the bank their edge showed as teeth between the river's colour and the
// flood's. So the drawn speed share goes by a smoothed distance to the bank, and dies away over the 10 m outside it.
import * as THREE from "three/webgpu";
import { texture, vec2, uniform, normalize, smoothstep } from "three/tsl";
import { S, KIND } from "../sim/solver.js";
import { W, rng } from "../world/layout.js";
import { city } from "../world/city.js";
import { riverPiers } from "../world/bridges.js";
import { quality, params, camera } from "../render/engine.js";
import { fieldTex } from "./field.js";
import { KINDS, KIND_OF, NO_DEBRIS, put, readyFlotsam, tintsOf, uAbove } from "./flotsam.js";
import { whole } from "../world/pace.js";

export const RES = 2.5;                            // texel, m
export const NO_RIVER = params.has("noriver");     // ?noriver: the river as before (for comparing costs)
export const uRiverV = uniform(0);                 // m/s, the drawn current where the speed share is 1
export const uRiverOn = uniform(0);
const uBox = uniform(new THREE.Vector4(0, 0, 1, 1));  // origin x, z (world) and the textures' width, height (m)
const half = v => THREE.DataUtils.toHalfFloat(v);
function dummies() {
  const a = new THREE.DataTexture(new Uint16Array(4), 1, 1, THREE.RGBAFormat, THREE.HalfFloatType);
  const b = new THREE.DataTexture(new Uint8Array(4), 1, 1, THREE.RGBAFormat, THREE.UnsignedByteType);
  a.needsUpdate = b.needsUpdate = true;
  return [a, b];
}
let [texA, texB] = dummies();
export let R = null;                               // the CPU copy: { TW, TH, ox, oz, s, n, k, dx, dz, lee, sMin, sMax, wet }

// TSL: the drawn river at world xz `p` (a vec2): { s, n, k (speed share), wake, lee, dir (unit xz), on (0 off the river) }.
export function riverAt(p) {
  const uv = vec2(p.x.sub(uBox.x).div(uBox.z), p.y.sub(uBox.y).div(uBox.w));
  const a = texture(texA, uv), b = texture(texB, uv);
  const k = b.x.mul(1.25);
  return { s: a.x.add(a.y), n: a.z, lee: a.w, k, wake: b.y, dir: normalize(b.zw.mul(2).sub(1).add(vec2(1e-4, 0))),
    on: smoothstep(0.02, 0.1, b.x).mul(uRiverOn) };
}

// ---------- build ----------
function smoothLine(pts) {
  let p = [];
  for (let k = 0; k < pts.length; k += 2) p.push([pts[k], pts[k + 1]]);
  for (let it = 0; it < 5; it++) {                 // Chaikin's corner cutting: bends become arcs wider than the river
    const q = [p[0]];
    for (let k = 0; k < p.length - 1; k++) {
      const [ax, ay] = p[k], [bx, by] = p[k + 1];
      q.push([ax * 0.75 + bx * 0.25, ay * 0.75 + by * 0.25], [ax * 0.25 + bx * 0.75, ay * 0.25 + by * 0.75]);
    }
    q.push(p[p.length - 1]); p = q;
  }
  // resample every 5 m, with arc length, unit tangent and signed curvature (turning toward the left normal)
  const out = [];
  let acc = 0, carry = 0;
  for (let k = 0; k < p.length - 1; k++) {
    const [ax, ay] = p[k], [bx, by] = p[k + 1], L = Math.hypot(bx - ax, by - ay);
    for (let t = carry; t < L; t += 5) out.push({ x: ax + (bx - ax) * t / L, y: ay + (by - ay) * t / L, s: acc + t });
    acc += L; carry = (carry - L) % 5; if (carry < 0) carry += 5;
  }
  for (let k = 0; k < out.length; k++) {
    const a = out[Math.max(0, k - 1)], b = out[Math.min(out.length - 1, k + 1)], L = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    out[k].tx = (b.x - a.x) / L; out[k].ty = (b.y - a.y) / L;
  }
  const kap = out.map((o, k) => {
    const a = out[Math.max(0, k - 4)], b = out[Math.min(out.length - 1, k + 4)];
    const d = Math.atan2(a.tx * b.ty - a.ty * b.tx, a.tx * b.tx + a.ty * b.ty);
    return d / Math.max(5, b.s - a.s);
  });
  const avg = (k, r) => { let s = 0, c = 0; for (let j = Math.max(0, k - r); j <= Math.min(out.length - 1, k + r); j++) { s += kap[j]; c++; } return s / c; };
  for (let k = 0; k < out.length; k++) { out[k].kap = avg(k, 20); out[k].lag = avg(Math.max(0, k - 30), 20); }   // ±100 m; 150 m upstream
  return out;
}

// Exact Euclidean distance transform (Felzenszwalb and Huttenlocher), squared, in texels.
function edt(f, W_, H_) {
  const INF = 1e20, out = new Float32Array(W_ * H_), g = new Float32Array(Math.max(W_, H_)), d = new Float32Array(Math.max(W_, H_));
  const v = new Int32Array(Math.max(W_, H_)), z = new Float32Array(Math.max(W_, H_) + 1);
  const pass = (n) => {
    let k = 0; v[0] = 0; z[0] = -INF; z[1] = INF;
    for (let q = 1; q < n; q++) {
      let s;
      while ((s = ((g[q] + q * q) - (g[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k])) <= z[k]) k--;
      k++; v[k] = q; z[k] = s; z[k + 1] = INF;
    }
    k = 0;
    for (let q = 0; q < n; q++) { while (z[k + 1] < q) k++; d[q] = (q - v[k]) ** 2 + g[v[k]]; }
  };
  for (let x = 0; x < W_; x++) { for (let y = 0; y < H_; y++) g[y] = f[y * W_ + x]; pass(H_); for (let y = 0; y < H_; y++) out[y * W_ + x] = d[y]; }
  for (let y = 0; y < H_; y++) { for (let x = 0; x < W_; x++) g[x] = out[y * W_ + x]; pass(W_); for (let x = 0; x < W_; x++) out[y * W_ + x] = d[x]; }
  return out;
}

// A running mean over 2r + 1 texels, along and across, three times over (near enough a round blur); edges repeat.
function* blur(f, W_, H_, r) {
  const g = new Float32Array(Math.max(W_, H_)), w = 2 * r + 1;
  const line = (o, step, n) => {
    for (let i = 0; i < n; i++) g[i] = f[o + i * step];
    let sum = g[0] * (r + 1); for (let i = 1; i <= r; i++) sum += g[Math.min(n - 1, i)];
    for (let i = 0; i < n; i++) { f[o + i * step] = sum / w; sum += g[Math.min(n - 1, i + r + 1)] - g[Math.max(0, i - r)]; }
  };
  for (let t = 0; t < 3; t++) { for (let y = 0; y < H_; y++) line(y * W_, 1, W_); yield; for (let x = 0; x < W_; x++) line(x, W_, H_); yield; }
}

export const buildRiver = (...a) => whole(riverPieces(...a));
export function* riverPieces() {
  if (!NO_DEBRIS) readyFlotsam();
  texA.dispose(); texB.dispose();
  [texA, texB] = dummies();
  R = null; uRiverOn.value = 0;
  const meta = city.data?.meta;
  if (NO_RIVER || S.scene !== "cbd" || !meta?.river || !S.kind) { clearDebris(); return; }
  const width = meta.width, height = meta.height, TW = Math.round(width / RES), TH = Math.round(height / RES), N = TW * TH;
  const ox = width / 2, oz = height / 2;   // world = local − origin
  uBox.value.set(-ox, -oz, width, height);
  // the river: texels over held (channel) cells
  const wet = new Uint8Array(N), f = new Float32Array(N), land = new Float32Array(N);
  for (let b = 0; b < TH; b++, yield) for (let a = 0; a < TW; a++) {
    const i = Math.min(S.NX - 1, Math.floor((a + 0.5) * RES / S.DX)), j = Math.min(S.NY - 1, Math.floor((b + 0.5) * RES / S.DX));
    wet[b * TW + a] = S.kind[j * S.NX + i] === KIND.CHANNEL ? 1 : 0;
    f[b * TW + a] = wet[b * TW + a] ? 1e20 : 0; land[b * TW + a] = wet[b * TW + a] ? 0 : 1e20;
  }
  yield; const d2 = edt(f, TW, TH); yield;                       // to the nearest bank texel (the tile's edges aren't banks)
  // near the river (7 texels round it): where along and across the centreline
  const out2 = edt(land, TW, TH), near = new Uint8Array(N), off = new Float32Array(N); yield;   // off: m to the bank, less than 0 on land
  for (let c = 0; c < N; c++) { near[c] = out2[c] <= 49 ? 1 : 0; off[c] = (Math.min(24, Math.sqrt(d2[c])) - Math.min(24, Math.sqrt(out2[c]))) * RES; }
  yield; yield* blur(off, TW, TH, 3);
  yield; const line = smoothLine(meta.river.pts), L = line.length;
  // candidates per 20 m block: points within the nearest's distance + the block's diagonal
  const BK = 8, BW = Math.ceil(TW / BK), BH = Math.ceil(TH / BK), cand = new Array(BW * BH);
  const used = new Uint8Array(BW * BH);              // only blocks holding texels near the river
  for (let c = 0; c < N; c++) if (near[c]) used[Math.floor(Math.floor(c / TW) / BK) * BW + Math.floor((c % TW) / BK)] = 1;
  const ds = new Float32Array(L);
  for (let bj = 0; bj < BH; bj++, yield) for (let bi = 0; bi < BW; bi++) {
    if (!used[bj * BW + bi]) continue;
    const cx = (bi + 0.5) * BK * RES, cy = (bj + 0.5) * BK * RES;
    let best = Infinity;
    for (let k = 0; k < L; k++) { ds[k] = Math.hypot(line[k].x - cx, line[k].y - cy); if (ds[k] < best) best = ds[k]; }
    const lim = best + BK * RES * 1.5 + 6, list = [];
    for (let k = 0; k < L; k++) if (ds[k] <= lim) list.push(k);
    cand[bj * BW + bi] = list;
  }
  const s = new Float32Array(N), n = new Float32Array(N), kapA = new Float32Array(N), lagA = new Float32Array(N);
  const dx = new Float32Array(N), dz = new Float32Array(N);
  let sMin = Infinity, sMax = -Infinity;
  for (let b = 0; b < TH; b++, yield) for (let a = 0; a < TW; a++) {
    const c = b * TW + a; if (!near[c]) continue;
    const x = (a + 0.5) * RES, y = (b + 0.5) * RES;
    // onto the nearest segment of the line: n (the distance) is then continuous, s nearly so
    let best = Infinity, bs = 0, bn = 0;
    for (const k1 of cand[Math.floor(b / BK) * BW + Math.floor(a / BK)]) for (let k = k1 - 1; k <= k1; k++) {
      if (k < 0 || k >= L - 1) continue;
      const P = line[k], Q = line[k + 1], sx = Q.x - P.x, sy = Q.y - P.y, l2 = sx * sx + sy * sy || 1;
      const t = Math.max(0, Math.min(1, ((x - P.x) * sx + (y - P.y) * sy) / l2)), ex = x - P.x - sx * t, ey = y - P.y - sy * t, e = ex * ex + ey * ey;
      if (e < best) {
        best = e; bs = P.s + (Q.s - P.s) * t; bn = Math.sign(-sy * (x - P.x) + sx * (y - P.y)) * Math.sqrt(e);   // + to the left normal (−ty, tx)
        kapA[c] = P.kap + (Q.kap - P.kap) * t; lagA[c] = P.lag + (Q.lag - P.lag) * t;
        const tx = P.tx + (Q.tx - P.tx) * t, ty = P.ty + (Q.ty - P.ty) * t, tl = Math.hypot(tx, ty) || 1;
        dx[c] = tx / tl; dz[c] = ty / tl;
      }
    }
    s[c] = bs; n[c] = bn;
    if (wet[c]) { sMin = Math.min(sMin, s[c]); sMax = Math.max(sMax, s[c]); }
  }
  if (!(sMax > sMin)) { clearDebris(); return; }
  const s0 = Math.floor(sMin / 32) * 32 - 64;      // keep s small: from just upstream of the tile
  // speed share and lee
  yield; const k = new Float32Array(N), lee = new Float32Array(N), wake = new Float32Array(N), drawn = new Float32Array(N);
  for (let c = 0; c < N; c++) {
    if (!near[c]) continue;
    s[c] -= s0;
    const dB = Math.sqrt(d2[c]) * RES, bend = 1 + 0.35 * Math.max(-0.6, Math.min(0.6, -kapA[c] * n[c] * 1.5));
    lee[c] = smooth(0.1, 0.3, lagA[c] * n[c]) * (1 - smooth(20, 90, dB));
    const share = d => Math.min(1.25, (0.15 + 0.85 * Math.sqrt(Math.min(1, d / 60))) * bend * (1 - 0.6 * lee[c]));
    if (wet[c]) k[c] = share(dB);
    drawn[c] = dB > 45 ? k[c] : share(Math.max(0, off[c])) * (1 - smooth(0, 10, -off[c]));
  }
  // wakes behind piers: a widening trail downstream, a collar round the pier
  const piers = [];
  for (const [wx, wz, r] of riverPiers) { yield;
    const lx = wx + ox, ly = wz + oz, a0 = Math.floor(lx / RES), b0 = Math.floor(ly / RES);
    if (a0 < 0 || b0 < 0 || a0 >= TW || b0 >= TH || !wet[b0 * TW + a0] || k[b0 * TW + a0] < 0.2) continue;
    const c0 = b0 * TW + a0, sp = s[c0], np = n[c0], Lw = Math.min(140, Math.max(40, 18 * r)), reach = Math.ceil((Lw + r + 4) / RES);
    piers.push([wx, wz, r]);
    for (let b = Math.max(0, b0 - reach); b <= Math.min(TH - 1, b0 + reach); b++) for (let a = Math.max(0, a0 - reach); a <= Math.min(TW - 1, a0 + reach); a++) {
      const c = b * TW + a; if (!wet[c]) continue;
      const ds = s[c] - sp, dn = n[c] - np, dist = Math.hypot((a + 0.5) * RES - lx, (b + 0.5) * RES - ly);
      let w = (1 - smooth(r + 0.5, r + 4, dist)) * 0.9;
      if (ds > 0 && ds < Lw) {
        const wd = r + 1.5 + 0.15 * ds;
        w = Math.max(w, Math.pow(1 - ds / Lw, 1.3) * (1 - smooth(wd * 0.4, wd, Math.abs(dn))));
      }
      if (w > wake[c]) wake[c] = w;
    }
  }
  // textures
  yield; const A = new Uint16Array(N * 4), B = new Uint8Array(N * 4);
  for (let c = 0; c < N; c++) {
    const hi = Math.floor(s[c] / 32) * 32;
    A[c * 4] = half(hi); A[c * 4 + 1] = half(s[c] - hi); A[c * 4 + 2] = half(n[c]); A[c * 4 + 3] = half(lee[c]);
    B[c * 4] = Math.round(drawn[c] / 1.25 * 255); B[c * 4 + 1] = Math.round(wake[c] * 255);
    B[c * 4 + 2] = Math.round((dx[c] * 0.5 + 0.5) * 255); B[c * 4 + 3] = Math.round((dz[c] * 0.5 + 0.5) * 255);
  }
  texA = new THREE.DataTexture(A, TW, TH, THREE.RGBAFormat, THREE.HalfFloatType);
  texB = new THREE.DataTexture(B, TW, TH, THREE.RGBAFormat, THREE.UnsignedByteType);
  for (const t of [texA, texB]) { t.magFilter = t.minFilter = THREE.LinearFilter; t.needsUpdate = true; }
  R = { TW, TH, ox, oz, s, n, k, dx, dz, lee, wake, wet, sMin: sMin - s0, sMax: sMax - s0, piers };
  uRiverOn.value = 1;
  speedNow = -1; lastStage = NaN;
  yield; buildDebris();
}
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

// The drawn current, mid-channel (m/s), for the river at `stage` (m AHD at the City gauge).
export function riverSpeed(stage) {
  if (!S.profile) return 0;
  const [up, down] = S.profile(stage), slope = (up + down) / 2 / 1000;
  return Math.max(0.12, Math.pow(9.8 + Math.max(0, stage), 2 / 3) * Math.sqrt(slope) / 0.035);
}

// CPU reads (bilinear) at world x, z
// (No closure per call: this runs a dozen times per piece of debris every frame, and each closure was garbage.)
function at(arr, x, z) {
  const u = (x + R.ox) / RES - 0.5, v = (z + R.oz) / RES - 0.5, a = Math.floor(u), b = Math.floor(v), fu = u - a, fv = v - b;
  const W = R.TW, H = R.TH, a1 = a + 1, b1 = b + 1, ia = a >= 0 && a < W, ia1 = a1 >= 0 && a1 < W, jb = b >= 0 && b < H, jb1 = b1 >= 0 && b1 < H;
  const p = ia && jb ? arr[b * W + a] : 0, q = ia1 && jb ? arr[b * W + a1] : 0, r = ia && jb1 ? arr[b1 * W + a] : 0, s = ia1 && jb1 ? arr[b1 * W + a1] : 0;
  return (p * (1 - fu) + q * fu) * (1 - fv) + (r * (1 - fu) + s * fu) * fv;
}
function surface(x, z) {
  const d = fieldTex?.image.data; if (!d) return 0;
  const gi = x / S.DX + (S.NX - 1) / 2, gj = z / S.DX + (S.NY - 1) / 2;
  const i = Math.min(S.NX - 2, Math.max(0, Math.floor(gi))), j = Math.min(S.NY - 2, Math.max(0, Math.floor(gj)));
  const fu = Math.min(1, Math.max(0, gi - i)), fv = Math.min(1, Math.max(0, gj - j)), o = (j * S.NX + i) * 4, o2 = o + S.NX * 4;
  return (d[o] * (1 - fu) + d[o + 4] * fu) * (1 - fv) + (d[o2] * (1 - fu) + d[o2 + 4] * fu) * fv;
}

// The drawn current at world x, z (m/s: [east, south], one array used again).
const drawnFlow = [0, 0];
export function riverFlow(x, z) {
  drawnFlow[0] = drawnFlow[1] = 0;
  if (!R || speedNow <= 0) return drawnFlow;
  const dx = at(R.dx, x, z), dz = at(R.dz, x, z), v = speedNow * at(R.k, x, z) / (Math.hypot(dx, dz) || 1);
  drawnFlow[0] = dx * v; drawnFlow[1] = dz * v;
  return drawnFlow;
}

// ---------- floating debris ----------
// Logs, branches, mats of leaves and reeds, planks, a cool box or a wheelie bin here and there, carried down the river at the drawn
// current, more of them as the river rises (none at a high tide; all of them by about 4.2 m), and above 4.2 m a few loose pontoon
// sections like those the 2011 flood tore from the riverbank. They go round the bridges' piers, rubbing past or hanging a while on
// the upstream side. Moved on the CPU, in real seconds like the water's ripples; the shapes are flotsam.js's, shared with what
// drifts in the streets (drift.js). Drawn, not modelled: the model carries nothing.
const FLOATS = [
  // kind, count (desktop, phone), size range (1: as flotsam.js builds it)
  ["log", 64, 22, 0.6, 1.8], ["branch", 64, 18, 1.1, 2.6], ["mat", 60, 16, 0.9, 2.6], ["plank", 40, 8, 0.8, 1.8], ["box", 10, 3, 1, 1.15], ["bin", 4, 1, 1, 1], ["pontoon", 4, 2, 0.8, 1.1],
];
let kinds = null, items = [], rand = null;
// Each piece's position, heading and time stuck at the bank live in one Float64Array (P[it.o .. it.o + 3]), not on its
// object: written every frame for a few hundred pieces, object fields took a fresh boxed number per write (garbage).
let P = new Float64Array(0);
let spawn = [], inside = [];
function clearDebris() { kinds = null; items = []; }
function buildDebris() {
  clearDebris();
  if (NO_DEBRIS) return;
  const lo = quality === "low"; rand = rng(8821);
  // where they come onto the tile (the upstream end, away from the banks), and anywhere a jump puts them
  spawn = []; inside = [];
  for (let c = 0; c < R.TW * R.TH; c++) {
    if (!R.wet[c] || R.k[c] < 0.35) continue;
    inside.push(c);
    if (R.s[c] < R.sMin + 25) spawn.push(c);
  }
  if (!spawn.length) spawn = inside;
  kinds = FLOATS.map(([name, n, few, a, b]) => {
    const tints = tintsOf(name), list = Array.from({ length: lo ? few : n }, () => {
      const s = a + (b - a) * rand(), k = 0.8 + rand() * 0.3;
      return { s, len: KIND_OF[name].len * s, c: tints[Math.floor(rand() * tints.length)].map(v => v * k), yaw0: rand() * 6.28,
        spin: (rand() - 0.5) * 0.08, bias: (rand() - 0.5) * 0.8, ph: rand() * 6.28, wob: 0.5 + rand(), live: false, o: 0 };
    });
    return { name, k: KINDS.indexOf(name), list, out: 0 };
  });
  items = kinds.flatMap(d => d.list);
  P = new Float64Array(items.length * 4);
  items.forEach((it, n) => { it.o = n * 4; P[it.o + 2] = it.yaw0; });
  for (const it of items) place(it, true);
}
function place(it, anywhere) {
  const pool = anywhere ? inside : spawn, c = pool[Math.floor(rand() * pool.length)];
  P[it.o] = (c % R.TW + rand()) * RES - R.ox; P[it.o + 1] = (Math.floor(c / R.TW) + rand()) * RES - R.oz;
  P[it.o + 3] = 0;
}

let speedNow = -1, share = 0, clock = 0, lastStage = NaN;
// Once a frame, between flotsam's begin and end: the current from the river's stage (eased), and the debris moved along it (dt: real seconds).
export function updateRiver(dt) {
  if (!R) return;
  const target = riverSpeed(S.stage ?? 0);
  speedNow = speedNow < 0 ? target : speedNow + (target - speedNow) * (1 - Math.exp(-dt * 1.5));
  uRiverV.value = speedNow;
  if (!kinds) return;
  clock += dt;
  share = Math.min(1, Math.max(0, ((S.stage ?? 0) - 1.6) / 2.6)) ** 1.1;
  const big = (S.stage ?? 0) > 4.2, jump = !(Math.abs((S.stage ?? 0) - lastStage) < 0.3);   // a scrub or a new flood: anywhere
  lastStage = S.stage ?? 0;
  // From the map a log of its true size is a hair on the water: seen from higher up they are drawn larger, paler and a little proud.
  const up = uAbove.value = Math.min(1, Math.max(0, (camera.position.y - 40) / 160));
  for (const d of kinds) {
    const grow = d.name === "pontoon" ? 1 : 1 + up * 0.9;
    const live = d.name === "pontoon" ? (big ? d.list.length : 0) : Math.round(d.list.length * share);
    d.out = live;
    for (let j = 0; j < d.list.length; j++) {
      const it = d.list[j];
      if (j >= live) { it.live = false; continue; }
      if (!it.live) { place(it, jump); it.live = true; }
      // the current here, with a slow wander across it
      const o = it.o;
      let x = P[o], z = P[o + 1];
      const k = at(R.k, x, z), dx = at(R.dx, x, z), dz = at(R.dz, x, z), L = Math.hypot(dx, dz) || 1;
      const v = speedNow * k, wander = Math.sin(clock * 0.07 * it.wob + it.ph) * 0.12 * v;
      const ux = dx / L, uz = dz / L;
      let nx = x + (ux * v - uz * wander) * dt, nz = z + (uz * v + ux * wander) * dt;
      if (at(R.k, nx, nz) < 0.12) {                // at the bank: slide off it toward faster water
        const e = 3, gx = at(R.k, x + e, z) - at(R.k, x - e, z), gz = at(R.k, x, z + e) - at(R.k, x, z - e), gl = Math.hypot(gx, gz) || 1;
        nx = x + gx / gl * 0.6 * dt; nz = z + gz / gl * 0.6 * dt;
        P[o + 3] += dt;
      } else P[o + 3] = Math.max(0, P[o + 3] - dt);
      // a pier in the way: held off its face, slowed while it rubs along it, and swung round by it
      if (at(R.wake, x, z) > 0.4) for (const [px, pz, r] of R.piers) {
        const ex = nx - px, ez = nz - pz, room = r + it.len * 0.22 + 0.2; if (ex > room || ex < -room || ez > room || ez < -room) continue;
        const D = Math.hypot(ex, ez) || 0.01; if (D >= room) continue;
        nx = px + ex / D * room; nz = pz + ez / D * room; nx += (x - nx) * 0.35; nz += (z - nz) * 0.35;
        P[o + 2] += (ex * uz - ez * ux > 0 ? 0.25 : -0.25) * dt * Math.min(1, v);
      }
      x = nx; z = nz; P[o] = x; P[o + 1] = z;
      const sx = at(R.s, x, z);
      if (P[o + 3] > 90 || Math.abs(x) > R.ox - 2 || Math.abs(z) > R.oz - 2 || sx > R.sMax - 4 || k <= 0) { place(it, false); x = P[o]; z = P[o + 1]; }
      // turn toward the flow, with a little drift of its own
      const want = Math.atan2(-uz, ux) + it.bias, diff = Math.atan2(Math.sin(want - P[o + 2]), Math.cos(want - P[o + 2]));
      P[o + 2] += diff * Math.min(1, dt * 0.12) + it.spin * dt * (0.3 + v * 0.3);
      const bob = Math.sin(clock * 1.1 * it.wob + it.ph), lively = Math.min(1, v);
      put(d.k, x, surface(x, z) * W.vex + bob * 0.03 + up * 0.3, z, P[o + 2], bob * 0.03 * lively, Math.sin(clock * 0.9 * it.wob + it.ph * 2) * 0.04 * lively, it.s * grow, it.c);
    }
  }
}
// For console checks: what floats now.
export function riverState() {
  return { speed: +uRiverV.value.toFixed(2), share: +share.toFixed(2), piers: R?.piers.length ?? 0, items: kinds?.map(d => [d.name, d.out]) ?? [],
    inPiers: items.filter(it => it.live && R.piers.some(([x, z, r]) => Math.hypot(P[it.o] - x, P[it.o + 1] - z) < r)).length, atPiers: items.filter(it => it.live && R.piers.some(([x, z, r]) => Math.hypot(P[it.o] - x, P[it.o + 1] - z) < r + it.len * 0.22 + 0.4)).length };
}
