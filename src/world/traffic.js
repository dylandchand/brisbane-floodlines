// Moving traffic on the CBD's roads (illustrative). The cars streets.js stands in the lanes drive along them,
// keeping left in their lane, following the car ahead, stopping at the stop lines while the signals there show
// red or amber (streetlife.js: the same cycle the lights show), and at the end of a way carrying on along a way
// that starts there (mostly straight on, sometimes turning; never back the way they came). Real seconds, whatever
// the flood's speed. Only while the streets are close enough to see; cars over 400 m from the eye aren't redrawn.
//
// The flood and the hour:
//   closures  where the model puts water on a road, the stretch from junction to junction is closed, with barriers
//             at its dry ends (closures.js). Cars don't turn into it; one that meets a barrier waits, then turns
//             back if the road is two-way (else it waits, and leaves once out of sight). Reopens once dry.
//   how many  the share of cars on the road follows the hour of the flood's own clock (a made-up weekday curve,
//             lower at weekends) and falls as the river rises (a quarter of normal from 3.4 m at the City gauge):
//             people were told to stay out of the city. Cars leave and come back out of sight, except when the
//             clock jumps (a scrub), when it is set at once.
// A car going off the tile, or meeting water with nowhere to turn, leaves and comes back at the start of a dry way
// out of sight (where it comes onto the tile, for a way from off it).
// Decorative: the model never sees them, and they don't see each other across junctions.
import { S } from "../sim/solver.js";
import { groundAt } from "./layout.js";
import { camera } from "../render/engine.js";
import { signalState } from "./streetlife.js";
import { drawClosures, showClosures } from "./closures.js";
import { kerbAt } from "./kerb.js";

const V0 = { motorway: 16, trunk: 13, primary: 12, secondary: 11, tertiary: 10, busway: 11, unclassified: 8, residential: 8, living_street: 5, service: 5 };
const LEN = [4.5, 5.2, 12];                 // m: car, ute, bus
const ACC = 2.2, BRAKE = 4.5, GAP = 2.5;    // m/s², m/s², m bumper to bumper at rest
const AHEAD = 10, WET = 0.05;               // a car leaves if this much water stands on its road this far ahead
const DRAW = 400;                           // m: cars farther than this from the eye aren't redrawn
const OPEN = 0.02;                          // a closed road reopens once no water over this stands on it
const AWAY = 180;                           // m from the eye: cars leave and come back only farther off than this
// Share of the day's busiest traffic by hour (Brisbane time), a made-up weekday curve with two peaks.
const HOURS = [0.12, 0.08, 0.06, 0.06, 0.08, 0.18, 0.45, 0.85, 1, 0.85, 0.75, 0.75, 0.8, 0.8, 0.8, 0.85, 0.95, 1, 0.8, 0.55, 0.45, 0.38, 0.3, 0.2];
let R = null, movers = [], active = false, wasActive = false, lastWet = 0, clock = null, lastClock = null, share = 1;

export const setTrafficView = on => { active = on; showClosures(on && !!R); };
export const resetTraffic = () => { R = null; movers = []; wasActive = false; lastClock = null; };
// The flood's clock (ms), or null without one.
export const setTrafficClock = ms => { clock = ms; };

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
  // Sections, junction to junction (features.json's junction cuts, and the way's ends), each with the model's cells
  // under its carriageway, sampled every 2.5 m down the middle and toward each kerb.
  const { NX, NY, DX } = S, pt = {};
  for (const w of ways) {
    w.sec = [];
    if (!w.lanes[1] && !w.lanes[-1]) continue;
    const cuts = []; for (let k = 0; k < (w.rd.j || []).length; k += 2) cuts.push([w.rd.j[k], w.rd.j[k + 1]]);
    if (!cuts.length || cuts[0][0] > 1) cuts.unshift([0, 0]);
    if (cuts[cuts.length - 1][0] < w.len - 1) cuts.push([w.len, 0]);
    cuts.sort((a, b) => a[0] - b[0]);
    for (let k = 0; k + 1 < cuts.length; k++) {
      const [a, ha] = cuts[k], [b, hb] = cuts[k + 1]; if (b - a < 1) continue;
      const cells = new Set();
      for (let s = a; s <= b + 0.01; s += Math.min(2.5, b - a)) for (const f of [-0.35, 0, 0.35]) {
        pointAt(w, s, f * w.wc, pt);
        if (!onTile(pt)) continue;
        const i = Math.round(pt.x / DX + (NX - 1) / 2), j = Math.round(pt.z / DX + (NY - 1) / 2);
        if (i >= 0 && j >= 0 && i < NX && j < NY) cells.add(j * NX + i);
      }
      w.sec.push({ a, b, ha, hb, cells: Int32Array.from(cells), closed: false, sa: null, sb: null });
    }
  }
}
const onTile = c => Math.abs(c.x) < R.ox - 3 && Math.abs(c.z) < R.oz - 3;
function norm(x, y) { const L = Math.hypot(x, y) || 1; return [x / L, y / L]; }

// A point on a way: world x, z at arc length s (from the way's start), off metres to the right of its direction;
// o.dx, o.dy the way's direction there.
function pointAt(w, s, off, o) {
  const { p, cum } = w;
  let lo = 0, hi = cum.length - 1;
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (cum[mid] <= s) lo = mid; else hi = mid; }
  const L = cum[hi] - cum[lo] || 1, u = Math.max(0, Math.min(1, (s - cum[lo]) / L));
  const dx = (p[2 * hi] - p[2 * lo]) / L, dy = (p[2 * hi + 1] - p[2 * lo + 1]) / L;
  o.x = p[2 * lo] + u * (p[2 * hi] - p[2 * lo]) - dy * off - R.ox;
  o.z = p[2 * lo + 1] + u * (p[2 * hi + 1] - p[2 * lo + 1]) + dx * off - R.oz;
  o.dx = dx; o.dy = dy;
  return o;
}

// Where on a way: world x, z and heading, for progress q along direction dir in relative lane r (0 at the kerb).
function place(car, m, flat = false) {
  const w = R.ways[m.ri], k = m.dir > 0 ? m.r : w.rd.l - 1 - m.r;
  pointAt(w, m.dir > 0 ? m.q : w.len - m.q, -w.wc / 2 + (k + 0.5) * w.lw, car);
  car.h = Math.atan2(car.dx * m.dir, car.dy * m.dir);
  if (!flat) car.y = groundAt(car.x, car.z);
}

// A car placed by streets.js on way ri, direction dir, lane index k (the way's own numbering), arc length s.
export function addMover(car, ri, dir, k, s) {
  const w = R?.ways[ri]; if (!w || !w.lanes[dir]) return;
  const m = { ri, dir, r: dir > 0 ? k : w.rd.l - 1 - k, q: dir > 0 ? s : w.len - s, v: 0, next: null, seed: Math.random(),
    rank: Math.random(), off: false, retire: false, wait: 0, stuck: false };
  m.v = w.v0 * 0.5; route(m);
  car.move = m; movers.push(car);
}

const depth = (x, z) => {
  const { NX, NY, DX, h } = S, i = Math.round(x / DX + (NX - 1) / 2), j = Math.round(z / DX + (NY - 1) / 2);
  return i < 0 || j < 0 || i >= NX || j >= NY ? 0 : h[j * NX + i];
};
const wetAt = (ri, dir, q) => { const t = {}; place(t, { ri, dir, q, r: 0 }, true); return depth(t.x, t.z) > WET; };

// Is the first stretch of way ri, entered in direction d, closed?
const entryClosed = (ri, d) => { const sec = R.ways[ri].sec; return !!sec.length && sec[d > 0 ? 0 : sec.length - 1].closed; };

// Where to go on from the end of a way: a way starting there, mostly straight on, never a U-turn, not closed or
// flooded. m.stuck when every way on was closed: the car stops at the end and waits.
function route(m) {
  const w = R.ways[m.ri], at = m.dir > 0 ? w.b : w.a, out = m.dir > 0 ? w.d1 : [-w.d0[0], -w.d0[1]];
  const opts = []; let shut = 0;
  for (const [rj, d] of R.entries.get(at) || []) {
    if (rj === m.ri) continue;
    const v = R.ways[rj], into = d > 0 ? v.d0 : [-v.d1[0], -v.d1[1]], c = out[0] * into[0] + out[1] * into[1];
    if (c < -0.5) continue;
    if (entryClosed(rj, d) || wetAt(rj, d, Math.min(8, v.len))) { shut++; continue; }
    opts.push([rj, d, c > 0.85 ? 4 : 1]);
  }
  m.stuck = !opts.length && shut > 0; m.next = null;
  if (!opts.length) return;
  let t = Math.random() * opts.reduce((a, o) => a + o[2], 0);
  for (const o of opts) if ((t -= o[2]) <= 0) { m.next = o; return; }
  m.next = opts[0];
}

// The next closure ahead of a car: progress (in its direction) of the barrier it must stop short of, or Infinity.
function closureAhead(m) {
  const w = R.ways[m.ri], sec = w.sec, n = sec.length;
  for (let k = 0; k < n; k++) {
    const x = sec[m.dir > 0 ? k : n - 1 - k]; if (!x.closed) continue;
    const q = m.dir > 0 ? x.sa : w.len - x.sb;
    if (q > m.q - 0.5) return q;
  }
  return Infinity;
}

// Check every stretch of road against the water; when any closes or opens, place the barriers again and let cars
// choose their way on again.
function updateClosures() {
  const h = S.h; if (!h) return false;
  let changed = false;
  for (const w of R.ways) for (const x of w.sec) {
    let d = 0; for (const c of x.cells) if (h[c] > d) d = h[c];
    const closed = x.closed ? d > OPEN : d > WET;
    if (closed !== x.closed) { x.closed = closed; changed = true; }
  }
  if (!changed) return false;
  const rows = [], pt = {};
  const dryAt = (w, s) => { pointAt(w, s, 0, pt); return onTile(pt) && depth(pt.x, pt.z) <= WET; };
  R.ways.forEach(w => w.sec.forEach((x, k) => {
    if (!x.closed) return;
    const half = (x.b - x.a) / 2, prev = w.sec[k - 1], next = w.sec[k + 1];
    // Each end: just past the junction into the closed stretch, else (that spot under water) just before it.
    for (const end of [0, 1]) {
      const at = end ? x.b : x.a, hj = end ? x.hb : x.ha, sg = end ? -1 : 1, nb = end ? next : prev;
      const inside = at + sg * Math.min(hj + 1, half), outside = at - sg * Math.min(hj + 1, nb ? (nb.b - nb.a) / 2 : 0);
      const s = dryAt(w, inside) ? inside : nb && !nb.closed && dryAt(w, outside) ? outside : null;
      x[end ? "sb" : "sa"] = s ?? inside;
      if (s === null || nb?.closed) continue;
      pointAt(w, s, 0, pt);
      if (rows.some(r => Math.hypot(r[0] - pt.x, r[1] - pt.z) < 3)) continue;   // two ways closed at one spot: one row
      // Kerb to kerb as drawn (wider than the way's width where the kerbs return at a junction), else the way's width.
      const nx = -pt.dy, nz = pt.dx, side = sgn => {
        for (let o = 0.25; o < 14; o += 0.25) { const k = kerbAt(pt.x + nx * o * sgn, pt.z + nz * o * sgn); if (k === null) return null; if (k > -0.3) return o; }
        return null;
      };
      const r = side(1), l = side(-1), wide = r !== null && l !== null && r + l < 24;
      const cx = wide ? pt.x + nx * (r - l) / 2 : pt.x, cz = wide ? pt.z + nz * (r - l) / 2 : pt.z;
      rows.push([cx, cz, Math.atan2(-sg * pt.dx, -sg * pt.dy), wide ? r + l : (w.rd.k ?? w.wc + 1) - 0.4]);
    }
  }));
  drawClosures(rows);
  return true;
}

// Back at the start of a dry way out of sight (now and then one coming in from the tile's edge), so the streets
// keep about the traffic they started with.
// A car leaving for good (fewer on the road now) is hidden instead.
function respawn(car, lanes) {
  const m = car.move, cx = camera.position.x, cz = camera.position.z;
  if (m.retire || m.rank >= share) { goOff(car); return true; }
  for (let tries = 0; tries < 40; tries++) {
    const list = tries < 8 && R.sources.length && Math.random() < 0.3 ? R.sources : R.all;
    const [ri, d] = list[Math.floor(Math.random() * list.length)], w = R.ways[ri];
    const r = Math.floor(Math.random() * w.lanes[d]), t = {}, q0 = w.qIn[d] + 1;
    place(t, { ri, dir: d, q: q0, r }, true);
    if (Math.hypot(t.x - cx, t.z - cz) < AWAY || entryClosed(ri, d) || wetAt(ri, d, Math.min(q0 + AHEAD, w.len))) continue;
    if ((lanes.get(`${ri},${d},${r}`) || []).some(o => Math.abs(o.move.q - q0) < 14)) continue;
    Object.assign(m, { ri, dir: d, r, q: q0, v: w.v0 * 0.6, wait: 0 }); route(m);
    car.turn = null;
    return true;
  }
  return false;
}
function goOff(car) { const m = car.move; m.off = true; m.retire = false; m.v = 0; car.turn = null; car.state = 1; car.dirty = true; }

// Turn back: into the lane nearest the middle going the other way, swinging round over a few seconds.
const TURN = 4;
function turnBack(car, m) {
  const w = R.ways[m.ri];
  car.turn = { t: 0, x0: car.x, z0: car.z, h0: car.h };
  Object.assign(m, { dir: -m.dir, q: w.len - m.q, r: w.lanes[-m.dir] - 1, v: 0, wait: 0 }); route(m);
}
function swing(car) {
  const T = car.turn, u0 = Math.min(1, T.t / TURN), u = u0 * u0 * (3 - 2 * u0), k = 2.4;
  const f0x = Math.sin(T.h0), f0z = Math.cos(T.h0), f1x = Math.sin(car.h), f1z = Math.cos(car.h);
  const P = [T.x0, T.z0, T.x0 + f0x * k, T.z0 + f0z * k, car.x - f1x * k, car.z - f1z * k, car.x, car.z];
  const a = (1 - u) ** 3, b = 3 * (1 - u) ** 2 * u, c = 3 * (1 - u) * u * u, d = u ** 3;
  const da = -3 * (1 - u) ** 2, db = 3 * (1 - u) * (1 - 3 * u), dc = 3 * u * (2 - 3 * u), dd = 3 * u * u;
  const x = a * P[0] + b * P[2] + c * P[4] + d * P[6], z = a * P[1] + b * P[3] + c * P[5] + d * P[7];
  const tx = da * P[0] + db * P[2] + dc * P[4] + dd * P[6], tz = da * P[1] + db * P[3] + dc * P[5] + dd * P[7];
  car.x = x; car.z = z; if (tx * tx + tz * tz > 1e-6) car.h = Math.atan2(tx, tz);
  car.y = groundAt(x, z);
}

// How many cars should be on the road now (0–1): by the hour of the flood's clock and the river's height.
function targetShare() {
  let f = 0.85;
  if (clock != null) {
    const d = new Date(clock + 10 * 3600e3), hr = d.getUTCHours() + d.getUTCMinutes() / 60, i = Math.floor(hr) % 24, u = hr - Math.floor(hr);
    f = HOURS[i] * (1 - u) + HOURS[(i + 1) % 24] * u;
    if (d.getUTCDay() === 0 || d.getUTCDay() === 6) f *= 0.6;
  }
  const x = Math.max(0, Math.min(1, ((S.stage ?? 0) - 1.8) / 1.6));
  return Math.max(0.03, Math.min(1, f * (1 - 0.75 * x * x * (3 - 2 * x))));
}

// Once a frame: move every car, and return those to redraw (within DRAW of the eye, or just hidden or back).
export function moveTraffic(dt, t) {
  if (!R || !movers.length || !active || dt <= 0) { wasActive = active && wasActive; return null; }
  dt = Math.min(dt, 0.1);
  // A jump: the first frame in view, or the flood's clock moved over 10 minutes since the last frame (a scrub).
  const jump = !wasActive || (clock == null) !== (lastClock == null) || clock != null && Math.abs(clock - lastClock) > 600e3;
  wasActive = true; lastClock = clock;
  const lanes = new Map(), lk = m => `${m.ri},${m.dir},${m.r}`;
  for (const car of movers) { if (car.move.off) continue; const k = lk(car.move); (lanes.get(k) || lanes.set(k, []).get(k)).push(car); }
  for (const list of lanes.values()) list.sort((a, b) => a.move.q - b.move.q);
  const checkWet = jump || t - lastWet > 0.5; if (checkWet) lastWet = t;
  const cx = camera.position.x, cz = camera.position.z, out = [];
  const far = car => (car.x - cx) ** 2 + (car.z - cz) ** 2 > AWAY * AWAY;
  if (checkWet) {
    if (updateClosures() || jump) for (const car of movers) if (!car.move.off) route(car.move);
    // Fewer or more cars: leave out of sight (or at once on a jump), and come back out of sight.
    share = targetShare();
    for (const car of movers) {
      const m = car.move, want = m.rank < share;
      if (!m.off && !want) { if (jump || far(car)) goOff(car); else m.retire = true; }
      else if (!m.off) m.retire = false;
      else if (want) { m.off = false; if (respawn(car, lanes) && !m.off) { car.state = 0; car.dirty = true; place(car, m); } else goOff(car); }
    }
  }
  for (const list of lanes.values()) for (let i = 0; i < list.length; i++) {
    const car = list[i], m = car.move; if (m.off) continue;
    const w = R.ways[m.ri], half = LEN[car.kind] / 2;
    if (car.turn) {                                       // swinging round: stays put until it has
      place(car, m); car.turn.t += dt; swing(car);
      if (car.turn.t >= TURN) car.turn = null;
      out.push(car); continue;
    }
    // The gap to the car ahead in the lane, or to the last car on the lane of the way it goes on to.
    let gap = Infinity;
    if (i + 1 < list.length) gap = list[i + 1].move.q - m.q - half - LEN[list[i + 1].kind] / 2;
    else if (m.next) {
      const v = R.ways[m.next[0]], nr = Math.min(m.r, v.lanes[m.next[1]] - 1), nl = lanes.get(`${m.next[0]},${m.next[1]},${nr}`);
      if (nl?.length) gap = w.len - m.q + nl[0].move.q - half - LEN[nl[0].kind] / 2;
    }
    // A closed road ahead: stop short of the barrier (and its board); at the end of a way with every way on closed,
    // short of the end.
    const bar = Math.min(closureAhead(m) - 2.6, m.stuck ? w.len - 2 : Infinity);
    const toBar = bar - half - m.q;
    gap = Math.min(gap, toBar + GAP);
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
    // Waiting at a closure (first in the queue): after a while turn back if the road is two-way; else leave once
    // out of sight.
    const ahead = i + 1 < list.length ? list[i + 1].move.q - LEN[list[i + 1].kind] / 2 - m.q - half : Infinity;
    if (toBar < 4 && m.v < 0.2 && ahead > toBar) {
      m.wait += dt;
      if (m.wait > 3 + 6 * m.seed) {
        m.wait = 0;
        if (w.lanes[-m.dir]) { place(car, m); turnBack(car, m); place(car, m); swing(car); out.push(car); continue; }
        if (far(car)) respawn(car, lanes); else route(m);
      }
    } else m.wait = 0;
    if (m.off) { out.push(car); continue; }
    if (m.q > w.len) {                                   // on to the next way, or away
      if (!m.next) { if (!respawn(car, lanes)) m.q = w.len; }
      else {
        const over = m.q - w.len, [rj, d] = m.next, v = R.ways[rj];
        Object.assign(m, { ri: rj, dir: d, r: Math.min(m.r, v.lanes[d] - 1), q: Math.min(over, v.len) });
        route(m);
      }
    }
    // Water on the road ahead with no barrier first (it rose round the car): turn back where it can, else leave.
    if (!m.off && checkWet && S.h) {
      const W2 = R.ways[m.ri], qa = Math.min(W2.len, m.q + AHEAD);
      if (depth(car.x, car.z) > WET) respawn(car, lanes);
      else if (closureAhead(m) - 2.6 > qa && wetAt(m.ri, m.dir, qa)) {
        if (W2.lanes[-m.dir] && !far(car)) { place(car, m); turnBack(car, m); }
        else respawn(car, lanes);
      }
    }
    if (m.off) { out.push(car); continue; }
    place(car, m);
    if (car.turn) swing(car);
    if (!onTile(car) && m.q > (R.ways[m.ri].qIn[m.dir] ?? 0) + 2 && respawn(car, lanes) && !m.off) place(car, m);
    if (car.dirty || (car.x - cx) ** 2 + (car.z - cz) ** 2 < DRAW * DRAW) out.push(car);
  }
  // Cars just hidden or brought back, wherever they are.
  for (const car of movers) if (car.dirty) { car.dirty = false; if (!out.includes(car)) out.push(car); }
  return out;
}

export const trafficCount = () => movers.length;
// For checks from the console: cars on the road, share wanted, closed stretches.
export const trafficState = () => ({ on: movers.filter(c => !c.move.off).length, of: movers.length, share,
  closed: R ? R.ways.reduce((a, w) => a + w.sec.filter(x => x.closed).length, 0) : 0, clock });
