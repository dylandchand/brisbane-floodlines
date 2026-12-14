// Moving traffic on the CBD's roads (illustrative). The cars streets.js stands in the lanes drive along them,
// keeping left in their lane, following the car ahead, stopping at the stop lines while the signals there show
// red or amber (streetlife.js: the same cycle the lights show), and at the end of a way carrying on along a way
// that starts there (mostly straight on, sometimes turning; never back the way they came). A car with no way to go
// on, going off the tile, or with water on the road ahead (roads under water are closed, as in vehicles.js) leaves,
// and comes back at the start of a dry way out of sight (where it comes onto the tile, for a way from off it). Real
// seconds, whatever the flood's speed. Only while the streets are close enough to see; cars over 400 m from the eye aren't redrawn.
// Decorative: the model never sees them, and they don't see each other across junctions.
import { S } from "../sim/solver.js";
import { groundAt } from "./layout.js";
import { camera } from "../render/engine.js";
import { signalState } from "./streetlife.js";

const V0 = { motorway: 16, trunk: 13, primary: 12, secondary: 11, tertiary: 10, busway: 11, unclassified: 8, residential: 8, living_street: 5, service: 5 };
const LEN = [4.5, 5.2, 12];                 // m: car, ute, bus
const ACC = 2.2, BRAKE = 4.5, GAP = 2.5;    // m/s², m/s², m bumper to bumper at rest
const AHEAD = 10, WET = 0.05;               // a car leaves if this much water stands on its road this far ahead
const DRAW = 400;                           // m: cars farther than this from the eye aren't redrawn
let R = null, movers = [], active = false, lastWet = 0;

export const setTrafficView = on => { active = on; };
export const resetTraffic = () => { R = null; movers = []; };

// The network: per way its arc lengths, lanes each way, stop lines each way, and where each way can go on.
// roads from features.json; slines from footpath.json; widthOf, fwdOf as streets.js lays the lanes.
export function initTraffic(roads, slines, ox, oz, widthOf, fwdOf) {
  const key = (x, y) => `${Math.round(x)},${Math.round(y)}`;
  const ways = roads.map(rd => {
    const p = rd.p, cum = [0];
    for (let k = 2; k < p.length; k += 2) cum.push(cum[cum.length - 1] + Math.hypot(p[k] - p[k - 2], p[k + 1] - p[k - 1]));
    const f = fwdOf(rd), n = p.length;
    const d0 = norm(p[2] - p[0], p[3] - p[1]), d1 = norm(p[n - 2] - p[n - 4], p[n - 1] - p[n - 3]);
    return { rd, p, cum, len: cum[cum.length - 1], wc: widthOf(rd), lw: widthOf(rd) / rd.l, f, v0: V0[rd.c] ?? 8,
      lanes: { 1: rd.o ? rd.l : f, [-1]: rd.o ? 0 : rd.l - f }, stops: { 1: [], [-1]: [] },
      a: key(p[0], p[1]), b: key(p[n - 2], p[n - 1]), d0, d1 };
  });
  for (const [ri, s, dir, g, ph] of slines || []) if (ways[ri]) ways[ri].stops[dir].push([dir > 0 ? s : ways[ri].len - s, g, ph]);
  for (const w of ways) for (const d of [1, -1]) w.stops[d].sort((a, b) => a[0] - b[0]);
  // Entries: (way, direction) pairs that start at a point; a car leaving a way at its exit point picks one.
  const entries = new Map(), exits = new Set();
  ways.forEach((w, ri) => {
    if (w.rd.c === "service" || w.len < 4) return;
    for (const d of [1, -1]) {
      if (!w.lanes[d]) continue;
      const at = d > 0 ? w.a : w.b; (entries.get(at) || entries.set(at, []).get(at)).push([ri, d]);
      exits.add(d > 0 ? w.b : w.a);
    }
  });
  R = { ways, entries, ox, oz };
  // Ways run on past the tile's edge: where each, each way, first comes onto the tile (cars start there, and leave
  // where they go off it).
  const t = {};
  ways.forEach((w, ri) => { w.qIn = {}; for (const d of [1, -1]) {
    if (!w.lanes[d]) continue;
    for (let q = 0; q <= w.len; q += 2) { place(t, { ri, dir: d, q, r: 0 }, true); if (onTile(t)) { w.qIn[d] = q; break; } }
  } });
  const sources = [], all = [];
  for (const [k, list] of entries) for (const e of list) {
    const q = ways[e[0]].qIn[e[1]]; if (q == null) continue;
    all.push(e); if (!exits.has(k) || q > 0) sources.push(e);
  }
  Object.assign(R, { sources, all });
}
const onTile = c => Math.abs(c.x) < R.ox - 3 && Math.abs(c.z) < R.oz - 3;
function norm(x, y) { const L = Math.hypot(x, y) || 1; return [x / L, y / L]; }

// Where on a way: world x, z and heading, for progress q along direction dir in relative lane r (0 at the kerb).
function place(car, m, flat = false) {
  const w = R.ways[m.ri], s = m.dir > 0 ? m.q : w.len - m.q, { p, cum } = w;
  let lo = 0, hi = cum.length - 1;
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (cum[mid] <= s) lo = mid; else hi = mid; }
  const L = cum[hi] - cum[lo] || 1, u = Math.max(0, Math.min(1, (s - cum[lo]) / L));
  const dx = (p[2 * hi] - p[2 * lo]) / L, dy = (p[2 * hi + 1] - p[2 * lo + 1]) / L;
  const k = m.dir > 0 ? m.r : w.rd.l - 1 - m.r, off = -w.wc / 2 + (k + 0.5) * w.lw;
  car.x = p[2 * lo] + u * (p[2 * hi] - p[2 * lo]) - dy * off - R.ox;
  car.z = p[2 * lo + 1] + u * (p[2 * hi + 1] - p[2 * lo + 1]) + dx * off - R.oz;
  car.h = Math.atan2(dx * m.dir, dy * m.dir);
  if (!flat) car.y = groundAt(car.x, car.z);
}

// A car placed by streets.js on way ri, direction dir, lane index k (the way's own numbering), arc length s.
export function addMover(car, ri, dir, k, s) {
  const w = R?.ways[ri]; if (!w || !w.lanes[dir]) return;
  const m = { ri, dir, r: dir > 0 ? k : w.rd.l - 1 - k, q: dir > 0 ? s : w.len - s, v: 0, next: null, seed: Math.random() };
  m.v = w.v0 * 0.5; m.next = pickNext(m);
  car.move = m; movers.push(car);
}

const depth = (x, z) => {
  const { NX, NY, DX, h } = S, i = Math.round(x / DX + (NX - 1) / 2), j = Math.round(z / DX + (NY - 1) / 2);
  return i < 0 || j < 0 || i >= NX || j >= NY ? 0 : h[j * NX + i];
};
const wetAt = (ri, dir, q) => { const t = {}; place(t, { ri, dir, q, r: 0 }, true); return depth(t.x, t.z) > WET; };

// Where to go on from the end of a way: a way starting there, mostly straight on, never a U-turn, not flooded.
function pickNext(m) {
  const w = R.ways[m.ri], at = m.dir > 0 ? w.b : w.a, out = m.dir > 0 ? w.d1 : [-w.d0[0], -w.d0[1]];
  const opts = [];
  for (const [rj, d] of R.entries.get(at) || []) {
    if (rj === m.ri) continue;
    const v = R.ways[rj], into = d > 0 ? v.d0 : [-v.d1[0], -v.d1[1]], c = out[0] * into[0] + out[1] * into[1];
    if (c < -0.5 || wetAt(rj, d, Math.min(8, v.len))) continue;
    opts.push([rj, d, c > 0.85 ? 4 : 1]);
  }
  if (!opts.length) return null;
  let t = Math.random() * opts.reduce((a, o) => a + o[2], 0);
  for (const o of opts) if ((t -= o[2]) <= 0) return o;
  return opts[0];
}

// Back at the start of a dry way out of sight (now and then one coming in from the tile's edge), so the streets
// keep about the traffic they started with.
function respawn(car, lanes) {
  const m = car.move, cx = camera.position.x, cz = camera.position.z;
  for (let tries = 0; tries < 40; tries++) {
    const list = tries < 8 && R.sources.length && Math.random() < 0.3 ? R.sources : R.all;
    const [ri, d] = list[Math.floor(Math.random() * list.length)], w = R.ways[ri];
    const r = Math.floor(Math.random() * w.lanes[d]), t = {}, q0 = w.qIn[d] + 1;
    place(t, { ri, dir: d, q: q0, r }, true);
    if (Math.hypot(t.x - cx, t.z - cz) < 180 || wetAt(ri, d, Math.min(q0 + AHEAD, w.len))) continue;
    if ((lanes.get(`${ri},${d},${r}`) || []).some(o => Math.abs(o.move.q - q0) < 14)) continue;
    Object.assign(m, { ri, dir: d, r, q: q0, v: w.v0 * 0.6 }); m.next = pickNext(m);
    return true;
  }
  return false;
}

// Once a frame: move every car, and return those to redraw (within DRAW of the eye).
export function moveTraffic(dt, t) {
  if (!R || !movers.length || !active || dt <= 0) return null;
  dt = Math.min(dt, 0.1);
  const lanes = new Map(), lk = m => `${m.ri},${m.dir},${m.r}`;
  for (const car of movers) { if (car.state === 1) continue; const k = lk(car.move); (lanes.get(k) || lanes.set(k, []).get(k)).push(car); }
  for (const list of lanes.values()) list.sort((a, b) => a.move.q - b.move.q);
  const checkWet = t - lastWet > 0.5; if (checkWet) lastWet = t;
  const cx = camera.position.x, cz = camera.position.z, out = [];
  for (const list of lanes.values()) for (let i = 0; i < list.length; i++) {
    const car = list[i], m = car.move, w = R.ways[m.ri], half = LEN[car.kind] / 2;
    // The gap to the car ahead in the lane, or to the last car on the lane of the way it goes on to.
    let gap = Infinity;
    if (i + 1 < list.length) gap = list[i + 1].move.q - m.q - half - LEN[list[i + 1].kind] / 2;
    else if (m.next) {
      const v = R.ways[m.next[0]], nr = Math.min(m.r, v.lanes[m.next[1]] - 1), nl = lanes.get(`${m.next[0]},${m.next[1]},${nr}`);
      if (nl?.length) gap = w.len - m.q + nl[0].move.q - half - LEN[nl[0].kind] / 2;
    }
    // The next stop line ahead: stop 1.5 m short of it on red, or on amber when there's room to.
    for (const [q, g, ph] of w.stops[m.dir]) {
      const d = q - 1.5 - half - m.q; if (d < -1) continue;
      const st = signalState(g, ph, t);
      if (st === 2 || (st === 1 && d > m.v * m.v / (2 * BRAKE))) gap = Math.min(gap, d + GAP);
      break;
    }
    const want = Math.min(w.v0 * (0.85 + 0.3 * m.seed), Math.sqrt(Math.max(0, 2 * BRAKE * 0.8 * (gap - GAP))));
    m.v = Math.max(0, m.v + Math.max(-BRAKE * 2 * dt, Math.min(ACC * dt, want - m.v)));
    m.q += m.v * dt;
    if (m.q > w.len) {                                   // on to the next way, or away
      if (!m.next) { if (!respawn(car, lanes)) m.q = w.len; }
      else {
        const over = m.q - w.len, [rj, d] = m.next, v = R.ways[rj];
        Object.assign(m, { ri: rj, dir: d, r: Math.min(m.r, v.lanes[d] - 1), q: Math.min(over, v.len) });
        m.next = pickNext(m);
      }
    }
    // Water on the road ahead: this car turns back (leaves) and comes in again elsewhere.
    if (checkWet && S.h && (wetAt(m.ri, m.dir, Math.min(R.ways[m.ri].len, m.q + AHEAD)) || depth(car.x, car.z) > WET)) respawn(car, lanes);
    place(car, m);
    if (!onTile(car) && m.q > (R.ways[m.ri].qIn[m.dir] ?? 0) + 2 && respawn(car, lanes)) place(car, m);
    if ((car.x - cx) ** 2 + (car.z - cz) ** 2 < DRAW * DRAW) out.push(car);
  }
  return out;
}

export const trafficCount = () => movers.length;
