// Sandbags along shopfronts and at doors, and black plastic behind some of them, while a real flood plays: what the photographs of
// central Brisbane on 12 and 13 January 2011 show at street level. Drawn for the look, by a rule: we have no record of which doors had them.
//
// The rule, from what the model knows. A shopfront (shopfronts.js), or a building's own street door where it has none, gets a wall
// where the playing flood's highest water there, or within 10 m (highwater.js), stands from NEAR under its footpath to DEEP over it;
// about one building in seven did without, more where the water stopped short. One course where the water only comes close, two where it
// reaches the wall, three over 20 cm. Across a door the wall is a course lower, or open, so the way in still shows. It is laid some
// hours before the water gets there (each building in its own time) and stays. None on a normal day, for a made-up flood, on the
// river's banks, on the road, or where something else stands. The model knows nothing of them and water passes them.
//
// Bags are laid like bricks, each a little off, from a random stream of its wall's own (nothing else in the city moves for them).
// A wall is worked out once, when the viewer first comes near; bags within REACH are drawn, the near ones with more to them.
// The full tier only: phones, and computers without WebGPU, draw flat shopfronts.
import * as THREE from "three/webgpu";
import { S, KIND } from "../sim/solver.js";
import { quality, params } from "../render/engine.js";
import { spotEntry } from "../ui/spots.js";
import { solidsWithin } from "../camera/solids.js";
import { city } from "./city.js";
import { shopFronts } from "./shopdetail.js";
import { doorSpan } from "./shopfronts.js";
import { standAt, kerbAt } from "./kerb.js";
import { W, cellAt, gridI, gridJ, rng } from "./layout.js";
import { lineAt, highwater, FLOODS, uPlay, OUT } from "./highwater.js";
import { onFar } from "./farview.js";
import { F, dressMesh, bagGeometry, sheetGeometry } from "./dressing.js";

const NEAR = 0.35, DEEP = 1.6;                           // m the flood's highest water may stand under and over the footpath at the wall
const REACH = 90, FINE = 15, MOVE = 2;                   // m from the viewer: bags drawn, bags in full; how far to move before choosing again
const PITCH = 0.5, COURSE = 0.094, OFF = 0.335;          // m: bag to bag, course to course, a bag's middle out from the wall (past the front's own frame, shopdetail.js)
const MAX_FINE = 700, MAX_FAR = 4200, MAX_SHEET = 300;
const lin = s => { const c = new THREE.Color(s); return [c.r, c.g, c.b]; };
const WHITES = ["#e2dfd6", "#dbd7cc", "#e8e5dd", "#d3cec1", "#dfddd5"].map(lin), HESSIAN = lin("#a99a7c");

const FILM = params.has("film");                         // (a film's frame waits until all of it is there)
let fine = null, far = null, sheets = null, base = null, walls = [], planned = "", job = null, at = null, laidThen = 0, todo = false;

export function buildSandbags(scene) {
  for (const m of [fine, far, sheets]) m?.drop();
  fine = far = sheets = null; base = job = null; walls = []; planned = ""; at = null;
  if (S.scene !== "cbd" || quality === "low" || params.has("nosandbags")) return;
  fine = dressMesh(scene, bagGeometry(16, 14), MAX_FINE, "sandbags");
  far = dressMesh(scene, bagGeometry(6, 8), MAX_FAR, "sandbags far", false);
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
  // Street doors with no shopfront there: 1.4 m to each side of the door, no farther than the wall goes.
  const { buildings, meta } = city.data, ox = meta.width / 2, oz = meta.height / 2, fronts = new Map();
  for (const f of out) (fronts.get(f.k) || fronts.set(f.k, []).get(f.k)).push(f);
  for (let k = 0; k < buildings.length; k++) {
    const b = buildings[k]; if (k % 50 === 49) yield;
    if (!b.door || b.part || b.hidden || b.open || (b.mh || 0) > 2) continue;
    const [dx, dy, nx, nz] = b.door, x = dx - ox, z = dy - oz, u = -nz * x + nx * z, c = nx * x + nz * z;
    if (fronts.get(k)?.some(f => f.nx * nx + f.nz * nz > 0.9 && Math.abs(f.nx * x + f.nz * z - f.c) < 1 && Math.abs((f.u0 + f.u1) / 2 - (-f.nz * x + f.nx * z)) < (f.u1 - f.u0) / 2 + 1)) continue;
    let lo = u, hi = u;
    for (const r of b.rings.slice(0, b.n || 1)) for (let i = 0, m = r.length / 2; i < m; i++) {
      const j = (i + 1) % m, x0 = r[2 * i] - ox, z0 = r[2 * i + 1] - oz, x1 = r[2 * j] - ox, z1 = r[2 * j + 1] - oz;
      if (Math.abs(nx * x0 + nz * z0 - c) > 0.3 || Math.abs(nx * x1 + nz * z1 - c) > 0.3) continue;
      const a = -nz * x0 + nx * z0, e = -nz * x1 + nx * z1;
      if (Math.min(a, e) < u + 0.2 && Math.max(a, e) > u - 0.2) { lo = Math.min(lo, a, e); hi = Math.max(hi, a, e); }
    }
    if (hi - lo > 2.4) out.push({ k, nx, nz, c, u0: Math.max(lo + 0.1, u - 2.3), u1: Math.min(hi - 0.1, u + 2.3), doors: [[u - 0.8, u + 0.8]], cover: false });
  }
  return out;
}
const chance = (a, b) => { let h = Math.imul(a + 7919, 2654435761) ^ Math.imul(b + 104729, 3266489917); h ^= h >>> 15; h = Math.imul(h, 2246822519); h ^= h >>> 13; return (h >>> 0) / 4294967296; };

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
    const skip = chance(f.k, 11);
    if (skip > (most < 0 ? 0.55 : 0.86)) continue;
    const x = -f.nz * (f.u0 + f.u1) / 2 + f.nx * f.c, z = f.nx * (f.u0 + f.u1) / 2 + f.nz * f.c, ci = Math.round(gridI(x + f.nx * OUT)), cj = Math.round(gridJ(z + f.nz * OUT));
    if (spot) for (let j = cj - R; j <= cj + R; j++) for (let i = ci - R; i <= ci + R; i++) if (i >= 0 && j >= 0 && i < S.NX && j < S.NY) { const q = spot.first[j * S.NX + i]; if (q !== 0xffff && q < first) first = q; }
    found.push({ ...f, want, x, z, y: standAt(x + f.nx, z + f.nz), half: (f.u1 - f.u0) / 2, laid: first < Infinity ? first * spot.step - (3 + 8 * chance(f.k, 5)) * 3600 : 0, rows: null });
  }
  return found;
}

// ---- One wall ----
// Rows for dressing.js: { bags, sheets }, bags with their middle first so the nearest can be told apart.
function lay(f) {
  const r = rng(Math.imul(f.k + 1, 7907) ^ Math.round(f.u0 * 10) * 31 ^ Math.round(f.c * 10)), bags = [], plastic = [], { nx, nz } = f;
  const P = (u, out) => [-nz * u + nx * (f.c + out), nx * u + nz * (f.c + out)], out = f.cover ? 0 : 1;
  const reach = f.half + 2, near = solidsWithin(f.x - reach, f.z - reach, f.x + reach, f.z + reach);
  const free = (x, z, d) => {
    for (let q = 0; q < near.discs.length; q += 3) if (Math.hypot(near.discs[q] - x, near.discs[q + 1] - z) < near.discs[q + 2] + d) return false;
    for (let q = 0; q < near.segs.length; q += 5) {
      const [ax, az, bx, bz, w] = near.segs.slice(q, q + 5), ex = bx - ax, ez = bz - az, t = Math.max(0, Math.min(1, ((x - ax) * ex + (z - az) * ez) / (ex * ex + ez * ez || 1)));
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
  const tint = WHITES[Math.floor(r() * WHITES.length)], old = 0.86 + 0.14 * r(), odd = r() < 0.1 ? 0.12 : 0.02;   // one delivery of bags to a building, mostly
  // A bag with its foot's middle at (x, y, z), lying along (tx, tz), its ends rising `slope` over its length.
  const bag = (x, y, z, tx, tz, slope, dirt = 0) => {
    const roll = (r() - 0.5) * 0.16, l = Math.hypot(1, slope), sx = 0.94 + 0.13 * r(), sy = 0.9 + 0.16 * r(), sz = 0.93 + 0.14 * r();
    const X = [tx / l, slope / l, tz / l], Zh = [-tz, 0, tx], Y = [-Zh[2] * X[1], Zh[2] * X[0] - Zh[0] * X[2], Zh[0] * X[1]];   // Y = Z × X, then both turned by the roll
    const c = Math.cos(roll), s = Math.sin(roll), y2 = Y.map((v, i) => v * c + Zh[i] * s), z2 = Zh.map((v, i) => v * c - Y[i] * s);
    const base = r() < odd ? HESSIAN : tint, v = old * (0.9 + 0.13 * r()) * (1 - 0.12 * dirt), w = 0.015 + 0.03 * dirt * r();
    bags.push(x, y, z, r(), X[0] * sx, X[1] * sx, X[2] * sx, out, y2[0] * sy, y2[1] * sy, y2[2] * sy, 0.005 + 0.011 * r(), z2[0] * sz, z2[1] * sz, z2[2] * sz, 0, base[0] * v, base[1] * v * (1 - w * 0.5), base[2] * v * (1 - w * 2), -0.88);
  };
  const lvl = u => { const q = Math.max(0, Math.min(f.want.length - 1, (u - f.u0) / (f.u1 - f.u0) * (f.want.length - 1))), i = Math.min(f.want.length - 2, Math.floor(q)), a = f.want[i], b = f.want[i + 1] ?? a; return a === -Infinity || b === -Infinity ? (q - i < 0.5 ? a : b) : a + (b - a) * (q - i); };
  const less = r() < 0.3 ? 1 : 0, wave = r() * 6.28, bow = r() * 6.28;
  const height = u => {                                  // courses at u
    const d = lvl(u); if (d < -NEAR || d > DEEP) return 0;
    let n = d < 0 ? 1 : d < 0.2 ? 2 : 3;
    if (n > 1 && less && !(d > 0.1 && d < 0.34)) n--;      // (not where one more keeps its top above the water)
    if (n > 1 && Math.sin(u * 0.9 + wave) + Math.sin(u * 2.3 + wave * 2) > 1.15) n--;   // where they ran out, or it sagged
    for (const [a, b] of f.doors) if (u > a - 0.1 && u < b + 0.1) n--;
    return n;
  };
  const line = u => OFF + 0.035 * Math.sin(u * 0.55 + bow) + 0.02 * Math.sin(u * 1.7 + bow * 2);
  const twice = r() < 0.4;                               // a second bag's width at the foot of the higher walls
  const course = (j, out0, top) => {
    let u = f.u0 + 0.3 + (j % 2) * PITCH / 2 + r() * 0.06;
    for (; u < f.u1 - 0.24; u += PITCH + (r() - 0.35) * 0.05) {
      if (height(u - 0.12) <= j + top || height(u + 0.12) <= j + top) continue;
      const o = out0 + line(u) - j * 0.012 + (r() - 0.5) * 0.05, [x, z] = P(u, o); if (!free(x, z, 0.16)) continue;
      const [xa, za] = P(u - 0.2, o), [xb, zb] = P(u + 0.2, o), ya = standAt(xa, za), yb = standAt(xb, zb); if (Math.abs(yb - ya) > 0.14) continue;   // a step
      const yaw = (r() - 0.5) * (r() < 0.12 ? 0.5 : 0.14), flip = r() < 0.5 ? -1 : 1, cs = Math.cos(yaw) * flip, sn = Math.sin(yaw) * flip;
      // Along the wall: (nz, -nx), so that its own z faces out; turned end for end now and then.
      bag(x, (ya + yb) / 2 + j * COURSE - 0.012 * r() - 0.004, z, nz * cs + nx * sn, -nx * cs + nz * sn, (ya - yb) / 0.4 * flip + (r() - 0.5) * 0.07, j ? 0 : 1);
    }
  };
  for (let j = 0; j < 3; j++) course(j, 0, 0);
  if (twice) course(0, 0.3, 2);
  if (!bags.length) return { bags: new Float32Array(0), sheets: new Float32Array(0) };
  // A few left over: beside a door or at the wall's end, dropped any way round, and now and then a small heap.
  const loose = (x, z, y = standAt(x, z)) => { if (free(x, z, 0.24)) { const a = r() * 6.28; bag(x, y - 0.004, z, Math.cos(a), Math.sin(a), 0, 0.6); } };
  for (let k = Math.floor(r() * 1.4 + (f.half > 5 ? 0.9 : 0.2)); k > 0; k--) { const u = f.u0 + r() * (f.u1 - f.u0); if (height(u) > 0) loose(...P(u, 0.8 + r() * 0.35)); }
  if (r() < 0.3 && f.half > 3) {
    const u = f.u0 + (0.15 + 0.7 * r()) * (f.u1 - f.u0), o = 1.1 + r() * 0.3, [cx, cz] = P(u, o), k = kerbAt(cx, cz);
    if (height(u) > 0 && (k === null || k > 0.8) && !f.doors.some(([a, b]) => u > a - 0.9 && u < b + 0.9) && [[-0.5, 0], [0, 0], [0.5, 0]].every(([d, e]) => free(...P(u + d, o + e), 0.3)))
      for (const [d, e, j] of [[-0.3, -0.17, 0], [0.26, -0.18, 0], [-0.27, 0.17, 0], [0.31, 0.15, 0], [-0.06, -0.02, 1], [0.22, 0.1, 1]]) { if (j && r() < 0.35) continue; const [x, z] = P(u + d + (r() - 0.5) * 0.08, o + e), a = (r() - 0.5) * 0.7; bag(x, standAt(x, z) + j * COURSE - 0.005, z, nz * Math.cos(a) + nx * Math.sin(a), -nx * Math.cos(a) + nz * Math.sin(a), (r() - 0.5) * 0.1, 0.5); }
  }
  // Plastic behind the wall, in lengths off a roll, between the doors.
  if (r() < 0.42) {
    const tall = 0.72 + r() * 0.4, gaps = [f.u0, ...f.doors.flatMap(([a, b]) => [a - 0.04, b + 0.04]).sort((a, b) => a - b), f.u1];
    for (let i = 0; i + 1 < gaps.length; i += 2) {
      const L = gaps[i + 1] - gaps[i]; if (L < 0.7) continue;
      const m = Math.max(1, Math.round(L / 1.9)), w = L / m;
      for (let q = 0; q < m; q++) {
        const u = gaps[i] + (q + 0.5) * w; if (height(u) < 2 || height(u - w * 0.4) < 2 || height(u + w * 0.4) < 2 || r() < 0.1) continue;
        const [x, z] = P(u, 0.14 + (q % 2) * 0.008), h = tall * (0.94 + 0.12 * r()), wide = w + 0.12, tilt = (r() - 0.5) * 0.05, [xa, za] = P(u - w / 2, 0.2), [xb, zb] = P(u + w / 2, 0.2), ya = standAt(xa, za), yb = standAt(xb, zb);
        const s = r() < 0.5 ? 0.014 : 0.02;
        plastic.push(x, (ya + yb) / 2 - 0.04, z, r(), nz * wide, ya - yb + tilt, -nx * wide, out, 0, h, 0, 0, nx, 0, nz, 0, s, s, s * 1.08, -0.34);
      }
    }
  }
  return { bags: new Float32Array(bags), sheets: new Float32Array(plastic) };
}

// ---- What is near ----
function choose(p, spare) {
  const near = [];
  let n = 0, m = 0, s = 0, t0 = performance.now();
  todo = false;
  for (const f of walls) if (S.time >= f.laid) { const d = Math.hypot(Math.max(0, Math.abs(-f.nz * (p.x - f.x) + f.nx * (p.z - f.z)) - f.half), f.nx * (p.x - f.x) + f.nz * (p.z - f.z), p.y - f.y); if (d < REACH + MOVE) near.push([d, f]); }
  near.sort((a, b) => a[0] - b[0]);
  for (const [d, f] of near) {
    if (!f.rows) { if (performance.now() - t0 > spare) { todo = true; continue; } f.rows = lay(f); }   // (a few walls a frame)
    const B = f.rows.bags, L = f.rows.sheets;
    if (d > FINE) { const k = Math.min(B.length, (MAX_FAR - m) * F); far.array.set(k < B.length ? B.subarray(0, k) : B, m * F); m += k / F; }
    else for (let i = 0; i < B.length; i += F) {
      const close = (B[i] - p.x) ** 2 + (B[i + 1] - p.y) ** 2 + (B[i + 2] - p.z) ** 2 < FINE * FINE && n < MAX_FINE;
      if (!close && m >= MAX_FAR) continue;
      const to = close ? fine.array : far.array, o = (close ? n++ : m++) * F;
      for (let q = 0; q < F; q++) to[o + q] = B[i + q];
    }
    if (s + L.length / F <= MAX_SHEET) { sheets.array.set(L, s * F); s += L.length / F; }
  }
  fine.show(n); far.show(m); sheets.show(s);
  shown = { walls: near.length, fine: n, far: m, sheets: s };
}
let shown = {}, planMs = 0;
const hide = () => { if (at) { fine.show(0); far.show(0); sheets.show(0); at = null; shown = {}; } };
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
  if (at && !todo && laid === laidThen && Math.abs(p.x - at.x) + Math.abs(p.y - at.y) + Math.abs(p.z - at.z) < MOVE) return;
  const jump = !at || Math.hypot(p.x - at.x, p.z - at.z) > 30;
  (at ||= new THREE.Vector3()).copy(p); laidThen = laid;
  choose(p, FILM ? Infinity : jump ? 8 : 2.5);
});
export const sandbagState = () => ({ ...shown, all: walls.length, planMs });
if (import.meta.env?.DEV) window.__sandbags = { state: sandbagState, get walls() { return walls; }, get meshes() { return [fine, far, sheets]; }, lay };
