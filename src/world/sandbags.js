// Sandbags along shopfronts and at doors, and black plastic behind some of them, while a real flood plays: what the photographs of
// central Brisbane on 12 and 13 January 2011 show at street level. Drawn for the look, by a rule: we have no record of which doors had them.
//
// The rule, from what the model knows. A shopfront (shopfronts.js) gets a bank of bags along the whole of it, and a street door with no
// shopfront (a building's own from the data, or each door of a hand-made building, mainwalk/) a low heap across it, where the playing
// flood's highest water there, or within 10 m (highwater.js), stands from NEAR under its footpath to DEEP over it. About one building in
// seven did without; where the water stopped short of the footpath, more, the farther it stopped (`share`). A bank stands knee high where the
// water reaches it, thigh high in places, one to three bags where it only came close; lower across the doors, so the way in still shows.
// People built for a higher flood than came, so the bags stand well over the water. A heap is one to three bags high. All of it is laid
// some hours before the water gets there (each building in its own time) and stays. None on a normal day, for a made-up flood, on the
// river's banks, on the road, or where something else stands. The model knows nothing of them and water passes them; the walker is kept
// off the high ones and nobody waits against a wall that has them.
//
// Bags are dropped one at a time on what lies there already (`pile`), so each tilts, sags and leans as the ones under it let it: a course
// along the wall like bricks, the next on its joints and a little farther in, some missing, some thrown down in front. From a random stream
// of its wall's own (nothing else in the city moves for them). A wall is worked out once, when the viewer first comes near; bags within
// REACH are drawn, the near ones with more to them, those along a wall far off as plain lumps. The full tier only: phones, and computers without WebGPU, draw flat shopfronts.
import * as THREE from "three/webgpu";
import { S, KIND } from "../sim/solver.js";
import { quality, params } from "../render/engine.js";
import { spotEntry } from "../ui/spots.js";
import { solidsWithin } from "../camera/solids.js";
import { city } from "./city.js";
import { shopFronts } from "./shopdetail.js";
import { doorSpan } from "./shopfronts.js";
import { standAt, kerbAt } from "./kerb.js";
import { W, cellAt, gridI, gridJ, rng, groundAt } from "./layout.js";
import { drawnDepthAt } from "../water/field.js";
import { lineAt, highwater, FLOODS, uPlay, OUT } from "./highwater.js";
import { handDoors } from "./mainwalk/index.js";
import { onFar } from "./farview.js";
import { bags as bagged } from "./bagged.js";
import { F, dressMesh, bagGeometry, sheetGeometry } from "./dressing.js";

const NEAR = 0.35, DEEP = 1.6;                           // m the flood's highest water may stand under and over the footpath at the wall
const REACH = 90, FINE = 15, PLAIN = 32, MOVE = 2;       // m from the viewer: bags drawn, bags in full, walls whose bags are plain lumps; how far to move before choosing again
const PITCH = 0.5, COURSE = 0.094, OFF = 0.335;          // m: bag to bag, course to course, a bag's middle out from the wall (past the front's own frame, shopdetail.js)
const MAX_FINE = 700, MAX_FAR = 3000, MAX_LUMPS = 5000, MAX_SHEET = 300;
const lin = s => { const c = new THREE.Color(s); return [c.r, c.g, c.b]; };
const WHITES = ["#f1efe9", "#ebe8e1", "#f4f3ef", "#e5e1d8", "#edebe5"].map(lin), HESSIAN = lin("#a99a7c");

const FILM = params.has("film");                         // (a film's frame waits until all of it is there)
let fine = null, far = null, lumps = null, sheets = null, base = null, walls = [], planned = "", job = null, at = null, laidThen = 0, drawnAt = 0, todo = false;

export function buildSandbags(scene) {
  for (const m of [fine, far, lumps, sheets]) m?.drop();
  fine = far = lumps = sheets = null; base = job = null; walls = []; planned = ""; at = null;
  if (S.scene !== "cbd" || quality === "low" || params.has("nosandbags")) return;
  fine = dressMesh(scene, bagGeometry(16, 14), MAX_FINE, "sandbags");
  far = dressMesh(scene, bagGeometry(6, 8), MAX_FAR, "sandbags far", false);
  lumps = dressMesh(scene, bagGeometry(3, 6), MAX_LUMPS, "sandbags distant", false);
  sheets = dressMesh(scene, sheetGeometry(), MAX_SHEET, "sandbags plastic");
}

// ---- Which walls ----
// The stretches of wall that could have bags: [{ k, nx, nz, c, u0, u1, doors: [[from, to]] }] in the wall's own measure (shopfronts.js: a
// point is (-nz u + nx c, nx u + nz c)), fronts that touch joined into one. It stops now and then, as plan() does, to go on in the next frame.
function* stretches() {
  const by = new Map(), out = [];
  for (const { c } of shopFronts()) {
    const w = c.face; if (!w) continue;
    const key = [c.k, w.nx.toFixed(2), w.nz.toFixed(2), Math.round(w.c * 4)].join(), [a, b] = doorSpan(c.type, c.q, c.c1 - c.c0);
    (by.get(key) || by.set(key, []).get(key)).push({ k: c.k, nx: w.nx, nz: w.nz, c: w.c, u0: w.c0, u1: w.c1, doors: [[w.c0 + a, w.c0 + b]], cover: c.lid < 1e3 && c.deep >= 1 });
  }
  for (const list of by.values()) {
    list.sort((a, b) => a.u0 - b.u0);
    let last = null;
    for (const f of list) {
      if (last && f.u0 - last.u1 < 0.3 && f.cover === last.cover) { last.u1 = f.u1; last.doors.push(...f.doors); } else out.push(last = f);
    }
  }
  yield;
  // Street doors with no shopfront there: a heap across the door and a little past it, no farther than the wall goes. A hand-made building
  // has no shopfronts and says where each of its doors is; of the others the data knows one door each.
  const { buildings, meta } = city.data, ox = meta.width / 2, oz = meta.height / 2, fronts = new Map(), own = new Set(handDoors.map(d => d.k));
  for (const f of out) (fronts.get(f.k) || fronts.set(f.k, []).get(f.k)).push(f);
  const heap = (k, x, z, nx, nz, w) => {
    if (out.some(f => f.heap && f.k === k && Math.hypot(f.at[0] - x, f.at[1] - z) < 1.2)) return;   // (a door drawn in two pieces)
    const b = buildings[k], u = -nz * x + nx * z, c = nx * x + nz * z;
    if (fronts.get(k)?.some(f => f.nx * nx + f.nz * nz > 0.9 && Math.abs(f.nx * x + f.nz * z - f.c) < 1 && Math.abs((f.u0 + f.u1) / 2 - (-f.nz * x + f.nx * z)) < (f.u1 - f.u0) / 2 + 1)) return;
    let lo = u, hi = u;
    for (const r of b.rings.slice(0, b.n || 1)) for (let i = 0, m = r.length / 2; i < m; i++) {
      const j = (i + 1) % m, x0 = r[2 * i] - ox, z0 = r[2 * i + 1] - oz, x1 = r[2 * j] - ox, z1 = r[2 * j + 1] - oz;
      if (Math.abs(nx * x0 + nz * z0 - c) > 0.3 || Math.abs(nx * x1 + nz * z1 - c) > 0.3) continue;
      const a = -nz * x0 + nx * z0, e = -nz * x1 + nx * z1;
      if (Math.min(a, e) < u + 0.2 && Math.max(a, e) > u - 0.2) { lo = Math.min(lo, a, e); hi = Math.max(hi, a, e); }
    }
    const past = w / 2 + 0.55;
    if (hi - lo > w) out.push({ k, nx, nz, c, u0: Math.max(lo, u - past), u1: Math.min(hi, u + past), doors: [[u - w / 2, u + w / 2]], cover: false, heap: true, at: [x, z] });
  };
  for (let k = 0; k < buildings.length; k++) {
    const b = buildings[k]; if (k % 50 === 49) yield;
    if (!b.door || own.has(k) || b.part || b.hidden || b.open || (b.mh || 0) > 2) continue;
    heap(k, b.door[0] - ox, b.door[1] - oz, b.door[2], b.door[3], 1.7);
  }
  for (const d of handDoors) heap(d.k, d.x, d.z, d.nx, d.nz, d.w);
  return out;
}
const chance = (a, b) => { let h = Math.imul(a + 7919, 2654435761) ^ Math.imul(b + 104729, 3266489917); h ^= h >>> 15; h = Math.imul(h, 2246822519); h ^= h >>> 13; return (h >>> 0) / 4294967296; };

// The share of buildings that laid bags, by how far over the footpath the water came at its highest (m).
const share = d => d >= 0 ? 0.86 : 0.86 + d * 1.1;

// The walls for the playing flood (channel `play` of highwater.js), each with the seconds into its recording when they are laid.
function* plan(play) {
  const spot = spotEntry(FLOODS[play].key), R = 2, found = [];
  let done = 0;
  base ||= yield* stretches();
  for (const f of base) {
    if (++done % 20 === 0) yield;
    // The flood's highest water along it, every 2.5 m or so, against the footpath where the bags go.
    const n = Math.max(1, Math.round((f.u1 - f.u0) / 2.5)), want = [];
    let most = -Infinity, first = Infinity;
    for (let i = 0; i <= n; i++) {
      const u = f.u0 + (f.u1 - f.u0) * i / n, x = -f.nz * u + f.nx * (f.c + OFF), z = f.nx * u + f.nz * (f.c + OFF), la = lineAt(play, x + f.nx * (OUT - OFF), z + f.nz * (OUT - OFF));
      const d = la && la.carry > 0.3 ? la.level * W.vex - standAt(x, z) : -Infinity;
      want.push(d); if (d > most) most = d;
    }
    if (most < -NEAR || most > DEEP + 0.6) continue;
    if (chance(f.k, 11) > share(most)) continue;
    const x = -f.nz * (f.u0 + f.u1) / 2 + f.nx * f.c, z = f.nx * (f.u0 + f.u1) / 2 + f.nz * f.c, ci = Math.round(gridI(x + f.nx * OUT)), cj = Math.round(gridJ(z + f.nz * OUT));
    if (spot) for (let j = cj - R; j <= cj + R; j++) for (let i = ci - R; i <= ci + R; i++) if (i >= 0 && j >= 0 && i < S.NX && j < S.NY) { const q = spot.first[j * S.NX + i]; if (q !== 0xffff && q < first) first = q; }
    found.push({ ...f, want, x, z, y: standAt(x + f.nx, z + f.nz), half: (f.u1 - f.u0) / 2, laid: first < Infinity ? first * spot.step - (3 + 8 * chance(f.k, 5)) * 3600 : 0, rows: null });
  }
  return found;
}

// How thick a bag lies on 7 places along it by 5 across.
const THICK = Float64Array.from({ length: 35 }, (_, k) => { const a = (Math.floor(k / 5) - 3) * 0.07, b = (k % 5 - 2) * 0.064; return 0.104 * Math.sqrt(1 - Math.abs(a / 0.285) ** 3.2) * Math.sqrt(1 - Math.abs(b / 0.17) ** 2.6); });

// ---- One wall ----
// Rows for dressing.js: { bags, sheets }, bags with their middle first so the nearest can be told apart.
function lay(f) {
  const r = rng(Math.imul(f.k + 1, 7907) ^ Math.round(f.u0 * 10) * 31 ^ Math.round(f.c * 10)), bags = [], plastic = [], { nx, nz } = f;
  const P = (u, out) => [-nz * u + nx * (f.c + out), nx * u + nz * (f.c + out)], out = f.cover ? 0 : 1;
  const reach = f.half + 2, near = solidsWithin(f.x - reach, f.z - reach, f.x + reach, f.z + reach);
  const free = (x, z, d) => {
    for (let q = 0; q < near.discs.length; q += 3) if (Math.hypot(near.discs[q] - x, near.discs[q + 1] - z) < near.discs[q + 2] + d) return false;
    for (let q = 0; q < near.segs.length; q += 5) {
      const S = near.segs, ax = S[q], az = S[q + 1], bx = S[q + 2], bz = S[q + 3], w = S[q + 4], ex = bx - ax, ez = bz - az, t = Math.max(0, Math.min(1, ((x - ax) * ex + (z - az) * ez) / (ex * ex + ez * ez || 1)));
      if (Math.hypot(ax + ex * t - x, az + ez * t - z) < w + d) return false;
    }
    for (const g of near.polys) {
      let inside = false;
      for (let a = 0, m = g.length / 2, b = m - 1; a < m; b = a++) {
        const ax = g[2 * a], az = g[2 * a + 1], bx = g[2 * b], bz = g[2 * b + 1], ex = bx - ax, ez = bz - az, t = Math.max(0, Math.min(1, ((x - ax) * ex + (z - az) * ez) / (ex * ex + ez * ez || 1)));
        if (Math.hypot(ax + ex * t - x, az + ez * t - z) < d) return false;
        if ((az > z) !== (bz > z) && x < ax + (bx - ax) * (z - az) / (bz - az)) inside = !inside;
      }
      if (inside) return false;
    }
    const k = kerbAt(x, z), c = cellAt(x, z);
    return !(k !== null && k < 0.12) && !(c >= 0 && S.kind[c] === KIND.CHANNEL);
  };
  const tint = WHITES[Math.floor(r() * WHITES.length)], old = 0.94 + 0.08 * r(), odd = r() < 0.08 ? 0.12 : 0.015;   // one delivery of bags to a building, mostly
  // A bag with its foot's middle at (x, y, z), lying along (tx, tz), its ends rising `slope` over its length and its far side `lean` over its width.
  const bag = (x, y, z, tx, tz, slope, lean, dirt = 0) => {
    const roll = -Math.atan(lean), l = Math.hypot(1, slope), sx = 0.93 + 0.15 * r(), sy = 0.88 + 0.2 * r(), sz = 0.93 + 0.16 * r();
    const X = [tx / l, slope / l, tz / l], Zh = [-tz, 0, tx], Y = [-Zh[2] * X[1], Zh[2] * X[0] - Zh[0] * X[2], Zh[0] * X[1]];   // Y = Z × X, then both turned by the roll
    const c = Math.cos(roll), s = Math.sin(roll), y2 = Y.map((v, i) => v * c + Zh[i] * s), z2 = Zh.map((v, i) => v * c - Y[i] * s);
    const base = r() < odd ? HESSIAN : tint, v = old * (0.91 + 0.12 * r()) * (1 - 0.1 * dirt), w = 0.01 + 0.03 * dirt * r();
    bags.push(x, y, z, r(), X[0] * sx, X[1] * sx, X[2] * sx, out, y2[0] * sy, y2[1] * sy, y2[2] * sy, 0.006 + 0.02 * r(), z2[0] * sz, z2[1] * sz, z2[2] * sz, 0, base[0] * v, base[1] * v * (1 - w * 0.5), base[2] * v * (1 - w * 2), -0.88);
  };
  const lvl = u => { const q = Math.max(0, Math.min(f.want.length - 1, (u - f.u0) / (f.u1 - f.u0) * (f.want.length - 1))), i = Math.min(f.want.length - 2, Math.floor(q)), a = f.want[i], b = f.want[i + 1] ?? a; return a === -Infinity || b === -Infinity ? (q - i < 0.5 ? a : b) : a + (b - a) * (q - i); };
  const care = chance(f.k, 17), wave = r() * 6.28, bow = r() * 6.28, peak = (f.u0 + f.u1) / 2 + (r() - 0.5) * 0.5, most = 2.1 + 1.3 * r();
  // How high it stands at u, in bags (not whole): 0 for none.
  const height = u => {
    const d = lvl(u); if (d < -NEAR || d > DEEP) return 0;
    if (f.heap) return Math.min(most, d < -0.2 ? 1.7 : 3.4) * (1.15 - 0.6 * Math.min(1, Math.abs(u - peak) / f.half) ** 1.6);   // highest at the door, falling away to each side
    // The bank: by the water, by how much trouble this building took, and up and down along its length where bags ran out or slid.
    let m = d < 0 ? 0.12 + 0.22 * care * (1 + d) : d > 0.62 ? 0.28 : 0.34 + 0.22 * care + 0.9 * Math.min(d, 0.22);
    m *= 0.92 + 0.2 * Math.sin(u * 0.62 + wave) + 0.17 * Math.sin(u * 1.57 + wave * 2.3) + 0.08 * Math.sin(u * 3.9 + bow);
    for (const [a, b] of f.doors) if (u > a - 0.1 && u < b + 0.1) m *= d < 0 ? 0.3 : 0.62;
    m *= Math.min(1, 0.45 + 0.6 * Math.min(u - f.u0, f.u1 - u));
    return m / COURSE;
  };
  // ---- The pile: how high the bags lie so far over the footpath, on squares of Q metres along the wall and out from it ----
  const Q = 0.07, U0 = f.u0 - 0.7, nu = Math.ceil((f.u1 - f.u0 + 1.4) / Q) + 1, no = 24, H = new Float32Array(nu * no), G = new Float32Array(nu);
  for (let i = 0, y0 = 0, y1 = 0; i < nu; i++) {         // its footpath at each step along it, read every 0.56 m and level across the bank
    if (i % 8 === 0) { y0 = i ? y1 : standAt(...P(U0, 0.45)); y1 = standAt(...P(U0 + (i + 8) * Q, 0.45)); }
    G[i] = y0 + (y1 - y0) * (i % 8) / 8;
  }
  const ground = u => G[Math.max(0, Math.min(nu - 1, Math.round((u - U0) / Q)))], got = new Float64Array(84);
  // One bag let down with its middle at (u, o), turned by `yaw` from the wall's own line: it lies as the squares under it do, evened out.
  const drop = (u, o, yaw, { dirt = 0, top = Infinity } = {}) => {
    const [x, z] = P(u, o), c = Math.cos(yaw), s = Math.sin(yaw), g0 = ground(u); let n = 0, sum = 0, ha = 0, hb = 0;
    if (Math.abs(ground(u - 0.2) - ground(u + 0.2)) > 0.14 || !free(x, z, 0.16)) return false;      // (a step in the footpath, or something stands there)
    for (let k = 0; k < 28; k++) {                       // seven places along it, four across
      const a = (k >> 2) * 0.07 - 0.21, b = (k & 3) * 0.07 - 0.105, i = Math.max(0, Math.min(nu - 1, Math.round((u + a * c + b * s - U0) / Q))), j = Math.round((o + a * s - b * c) / Q);
      const h = G[i] - g0 + (j < 0 || j >= no ? 0 : H[i * no + j]);
      got[n++] = a; got[n++] = b; got[n++] = h; sum += h; ha += h * a; hb += h * b;
    }
    const m = sum / 28, sa = Math.max(-0.42, Math.min(0.42, ha / 0.5488)), sb = Math.max(-0.5, Math.min(0.5, hb / 0.1715)); let up = -1;     // (the sums of a² and b²)
    for (let q = 0; q < 84; q += 3) up = Math.max(up, got[q + 2] - m - sa * got[q] - sb * got[q + 1]);
    const y = m + Math.max(0, up - 0.035) - 0.006; if (y > top) return false;   // (sand gives a little)
    const flip = r() < 0.5 ? -1 : 1;
    bag(x, g0 + y, z, (-nz * c + nx * s) * flip, (nx * c + nz * s) * flip, (sa + (r() - 0.5) * 0.08) * flip, (sb + (r() - 0.5) * 0.12) * flip, dirt);
    for (let e = 0; e < 7; e++) for (let w = 0; w < 5; w++) {      // the squares it covers now, rounded off to its edges
      const a = (e - 3) * 0.07, b = (w - 2) * 0.064, i = Math.round((u + a * c + b * s - U0) / Q), j = Math.round((o + a * s - b * c) / Q); if (i < 0 || j < 0 || i >= nu || j >= no) continue;
      const h = y + sa * a + sb * b + THICK[e * 5 + w] - (G[i] - g0); if (h > H[i * no + j]) H[i * no + j] = h;
    }
    return true;
  };
  const line = u => OFF + 0.03 * Math.sin(u * 0.55 + bow) + 0.02 * Math.sin(u * 1.7 + bow * 2);
  // Course on course along the wall, each on the joints of the last and a little nearer the wall, not all of them there.
  for (let j = 0; j < 8; j++) {
    let any = false;
    for (let u = f.u0 + (f.heap ? 0.16 : 0.3) + (j % 2) * PITCH / 2 + r() * 0.1; u < f.u1 - (f.heap ? 0.12 : 0.24); u += PITCH * (0.93 + 0.17 * r())) {
      const n = height(u); if (n < j + 0.55 || (j && r() < 0.07)) continue;
      any = true;
      const across = r() < (f.heap ? 0.16 : 0.06), yaw = across ? 1.57 + (r() - 0.5) * 0.7 : (r() - 0.5) * (r() < 0.2 ? 0.75 : 0.26);
      drop(u, line(u) + Math.max(0, Math.min(5, n) - 1 - j) * 0.045 + (across ? 0.08 : 0) + (r() - 0.5) * 0.07, yaw, { dirt: j ? 0 : 0.7 });
    }
    if (!any) break;
  }
  if (!bags.length) return { bags: new Float32Array(0), sheets: new Float32Array(0) };
  // A second width at the foot of the higher parts, in stretches; bags that were thrown on top; and bags at its foot, any way round, some
  // leaning on it, fewer farther out.
  for (let u = f.u0 + 0.3 + r() * 0.3; u < f.u1 - 0.3; u += PITCH * (0.95 + 0.3 * r())) {
    const n = height(u); if (n < 2.2 || Math.sin(u * 0.8 + wave * 3) + Math.sin(u * 1.9 + bow) < -0.2) continue;
    drop(u, line(u) + 0.27 + (r() - 0.5) * 0.09, (r() - 0.5) * 0.6, { dirt: 0.7 });
    if (n > 3.4 && r() < 0.6) drop(u + 0.2 * r(), line(u) + 0.2 + r() * 0.05, (r() - 0.5) * 0.7, { dirt: 0.3 });
  }
  const long = f.u1 - f.u0;
  for (let k = Math.round(long * (0.3 + 0.35 * r())); k > 0; k--) { const u = f.u0 + 0.3 + r() * (long - 0.6), n = height(u); if (n >= 1) drop(u, line(u) + (r() - 0.4) * 0.14, (r() - 0.5) * 1.9, { top: (n + 1) * COURSE }); }
  for (let k = Math.round((f.heap ? 1.3 : 0.4) + long * (0.35 + 0.4 * r())); k > 0; k--) {
    const u = f.u0 + r() * long, n = height(u); if (n < 0.8) continue;
    drop(u + (r() - 0.5) * 0.4, line(u) + 0.3 + (n > 2.2 ? 0.14 : 0) + 0.5 * r() ** 2, r() * 6.28, { dirt: 0.8 });
  }
  // Plastic behind the wall, in lengths off a roll, between the doors.
  if (!f.heap && r() < 0.42) {
    const tall = 0.78 + r() * 0.4, gaps = [f.u0, ...f.doors.flatMap(([a, b]) => [a - 0.04, b + 0.04]).sort((a, b) => a - b), f.u1];
    for (let i = 0; i + 1 < gaps.length; i += 2) {
      const L = gaps[i + 1] - gaps[i]; if (L < 0.7) continue;
      const m = Math.max(1, Math.round(L / 1.9)), w = L / m;
      for (let q = 0; q < m; q++) {
        const u = gaps[i] + (q + 0.5) * w; if (height(u) < 1.6 || height(u - w * 0.4) < 1.6 || height(u + w * 0.4) < 1.6 || r() < 0.1) continue;
        const [x, z] = P(u, 0.14 + (q % 2) * 0.008), h = tall * (0.94 + 0.12 * r()), wide = w + 0.12, tilt = (r() - 0.5) * 0.05, [xa, za] = P(u - w / 2, 0.2), [xb, zb] = P(u + w / 2, 0.2), ya = standAt(xa, za), yb = standAt(xb, zb);
        const s = r() < 0.5 ? 0.014 : 0.02;
        plastic.push(x, (ya + yb) / 2 - 0.04, z, r(), nz * wide, ya - yb + tilt, -nx * wide, out, 0, h, 0, 0, nx, 0, nz, 0, s, s, s * 1.08, -0.34);
      }
    }
  }
  // Where it is over the height of a step, in half metres along it: for whoever walks there.
  const high = new Uint8Array(Math.ceil(long / 0.5)); for (let i = 0; i < high.length; i++) high[i] = height(f.u0 + (i + 0.5) * 0.5) > 2.4 ? 1 : 0;
  return { bags: new Float32Array(bags), sheets: new Float32Array(plastic), high };
}

// ---- For whoever walks there ----
// The bags' wall in front of which (x, z) stands less than `far` m out, or null. planned: also where the bags aren't worked out yet.
const FOOT = 0.72;                                       // m from the wall to the outer side of a bank
function wallAt(x, z, far, planned = false) {
  if (uPlay.value < 0 || (!at && !planned)) return null;
  for (const f of walls) {
    if ((!f.rows && !planned) || (f.rows && !f.rows.high) || S.time < f.laid) continue;
    const o = f.nx * x + f.nz * z - f.c; if (o < -0.2 || o > far) continue;
    const i = Math.floor((-f.nz * x + f.nx * z - f.u0) / 0.5); if (f.rows ? i >= 0 && i < f.rows.high.length && f.rows.high[i] : i >= 0 && i < f.half * 4) return f;
  }
  return null;
}
bagged.keepOff = (p, r) => { const f = wallAt(p.x, p.z, FOOT + r - 0.01); if (!f) return false; const o = FOOT + r - (f.nx * p.x + f.nz * p.z - f.c); p.x += f.nx * o; p.z += f.nz * o; return true; };
bagged.at = (x, z) => !!wallAt(x, z, 1, true);

// ---- What is near ----
function choose(p, spare) {
  const near = [];
  let n = 0, m = 0, l = 0, s = 0, t0 = performance.now();
  todo = false;
  for (const f of walls) if (S.time >= f.laid) { const d = Math.hypot(Math.max(0, Math.abs(-f.nz * (p.x - f.x) + f.nx * (p.z - f.z)) - f.half), f.nx * (p.x - f.x) + f.nz * (p.z - f.z), p.y - f.y); if (d < REACH + MOVE) near.push([d, f]); }
  near.sort((a, b) => a[0] - b[0]);
  for (const [d, f] of near) {
    if (!f.rows) { if (performance.now() - t0 > spare) { todo = true; continue; } f.rows = lay(f); }   // (a few walls a frame)
    const B = f.rows.bags, L = f.rows.sheets, x1 = f.x + f.nx, z1 = f.z + f.nz, deep = Math.max(0, drawnDepthAt(x1, z1)), murk = deep > 0.35 ? groundAt(x1, z1) + deep - 0.36 : -1e9;   // bags lying lower than this can't be seen through the water
    if (d > PLAIN) { const k = Math.min(B.length, (MAX_LUMPS - l) * F); lumps.array.set(k < B.length ? B.subarray(0, k) : B, l * F); l += k / F; }
    else if (d > FINE && murk < f.y - 0.05) { const k = Math.min(B.length, (MAX_FAR - m) * F); far.array.set(k < B.length ? B.subarray(0, k) : B, m * F); m += k / F; }
    else for (let i = 0; i < B.length; i += F) {
      const close = (B[i] - p.x) ** 2 + (B[i + 1] - p.y) ** 2 + (B[i + 2] - p.z) ** 2 < FINE * FINE && n < MAX_FINE;
      if (B[i + 1] < murk || (!close && m >= MAX_FAR)) continue;
      const to = close ? fine.array : far.array, o = (close ? n++ : m++) * F;
      for (let q = 0; q < F; q++) to[o + q] = B[i + q];
    }
    if (s + L.length / F <= MAX_SHEET) { sheets.array.set(L, s * F); s += L.length / F; }
  }
  fine.show(n); far.show(m); lumps.show(l); sheets.show(s);
  shown = { walls: near.length, fine: n, far: m, distant: l, sheets: s };
}
let shown = {}, planMs = 0;
const hide = () => { if (at) { fine.show(0); far.show(0); lumps.show(0); sheets.show(0); at = null; shown = {}; } };
onFar((p, all) => {
  if (!fine || all) return;
  const play = uPlay.value;
  if (play < 0 || !highwater.ready) return hide();
  const now = `${play}|${W.vex}|${!!spotEntry(FLOODS[play].key)}`;   // (again once the arrival times are in)
  if (planned !== now) {                                 // which walls, for this flood: a little in each frame, from the map view on
    if (job?.now !== now) { job = { now, run: plan(play) }; planMs = 0; }
    const t0 = performance.now(), spare = FILM ? Infinity : 1.5;
    let r; do r = job.run.next(); while (!r.done && performance.now() - t0 < spare);
    planMs += performance.now() - t0;
    if (!r.done) return hide();
    walls = r.value; planned = now; job = null; at = null;
  }
  if (p.y > 400) return hide();
  let laid = 0; for (const f of walls) if (S.time >= f.laid) laid++;
  if (at && !todo && laid === laidThen && Math.abs(S.time - drawnAt) < 900 && Math.abs(p.x - at.x) + Math.abs(p.y - at.y) + Math.abs(p.z - at.z) < MOVE) return;
  const jump = !at || Math.hypot(p.x - at.x, p.z - at.z) > 30;
  (at ||= new THREE.Vector3()).copy(p); laidThen = laid; drawnAt = S.time;
  choose(p, FILM ? Infinity : jump ? 8 : 2.5);
});
export const sandbagState = () => ({ ...shown, all: walls.length, planMs });
if (import.meta.env?.DEV) window.__sandbags = { state: sandbagState, get walls() { return walls; }, get meshes() { return [fine, far, lumps, sheets]; }, lay };
