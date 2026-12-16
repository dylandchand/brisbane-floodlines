// Moving traffic on the CBD's roads (illustrative). The cars streets.js stands in the lanes drive along them,
// keeping left in their lane, following the car ahead, stopping at the stop lines while the signals there show
// red or amber (streetlife.js: the same cycle the lights show), and at the end of a way carrying on along a way
// that starts there (mostly straight on, sometimes turning; never back the way they came). Real seconds, whatever
// the flood's speed. Only while the streets are close enough to see; cars over 400 m from the eye aren't redrawn.
//
// The flood and the hour:
//   closures  where the model puts water on a road, the stretch from junction to junction is closed, with barriers
//             at its dry ends (closures.js). Cars don't turn into it; one that meets a barrier stops with room
//             to turn, waits, then turns back if the road is two-way (else it waits, and leaves once out of
//             sight). Reopens once dry.
//   how many  at most 45% of the lane cars streets.js places are on the road (all of them made queues at every
//             corner); the share follows the hour of the flood's own clock (a made-up weekday curve,
//             lower at weekends) and falls as the river rises (a quarter of normal from 3.4 m at the City gauge):
//             people were told to stay out of the city. Cars leave and come back out of sight, except when the
//             clock jumps (a scrub), when it is set at once.
// A car going off the tile, or meeting water with nowhere to turn, leaves and comes back at the start of a dry way
// out of sight (where it comes onto the tile, for a way from off it).
// Junctions (the junction cuts of features.json, joined across ways): a car turning right gives way to oncoming
// traffic going straight or left; a car gives way to one already in the junction; where both ways in have signals
// the lights decide, where only one has, the other gives way, and where neither has, a car gives way to one on a
// bigger road, and on an equal road to one coming from its right. Nobody
// goes in without room for the whole car beyond it. A car kept waiting over 6–10 s goes anyway (no deadlocks),
// but never through another: every car near the eye also looks along its own heading for any car in its path,
// whatever lane or way that car is on, and brakes for it (`sense`); of two that each block the other, one goes
// first. Two cars never come back onto the road at one spot.
// Road bridges (bridges.js `bridgeRoads`) are ways too, after the streets: cars drive on over the decks at the drawn
// deck's height instead of stopping where a ramp leaves the street. A deck is never closed by water under it.
// Cars slow for turns and follow one curve through each corner (`corner`), from their lane to the new one; at a
// closure they turn back in one sweep where the road is wide enough, else in a three-point turn (`turnBack`).
// Decorative: the model never sees them.
import { S } from "../sim/solver.js";
import { groundAt } from "./layout.js";
import { camera, isLite } from "../render/engine.js";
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
const DENSITY = 0.45;                       // share of the placed lane cars on the road at the busiest hour
const SEE = 16;                             // m: grid for the look-ahead
// Share of the day's busiest traffic by hour (Brisbane time), a made-up weekday curve with two peaks.
const HOURS = [0.12, 0.08, 0.06, 0.06, 0.08, 0.18, 0.45, 0.85, 1, 0.85, 0.75, 0.75, 0.8, 0.8, 0.8, 0.85, 0.95, 1, 0.8, 0.55, 0.45, 0.38, 0.3, 0.2];
const lc = { asked: 0, moved: 0, late: 0 };   // lane changes for turns, for console checks
let now = 0, R = null, movers = [], active = false, wasActive = false, lastWet = 0, clock = null, lastClock = null, share = 1;

export const setTrafficView = on => { active = on; showClosures(on && !!R); };
export const resetTraffic = () => { R = null; movers = []; wasActive = false; lastClock = null; };
// The flood's clock (ms), or null without one.
export const setTrafficClock = ms => { clock = ms; };

// The network: per way its arc lengths, lanes each way, stop lines each way, and where each way can go on.
// roads from features.json; slines from footpath.json; widthOf, fwdOf as streets.js lays the lanes; decks: road
// bridges as roads ({ c, l, o, k, t, p, y: the deck's top per point }), numbered after the roads.
export function initTraffic(roads, slines, ox, oz, widthOf, fwdOf, decks = [], turns = []) {
  const key = (x, y) => `${Math.round(x)},${Math.round(y)}`;
  const ways = [...roads, ...decks].map(rd => {
    const p = rd.p, cum = [0];
    for (let k = 2; k < p.length; k += 2) cum.push(cum[cum.length - 1] + Math.hypot(p[k] - p[k - 2], p[k + 1] - p[k - 1]));
    const f = fwdOf(rd), n = p.length;
    const d0 = norm(p[2] - p[0], p[3] - p[1]), d1 = norm(p[n - 2] - p[n - 4], p[n - 1] - p[n - 3]);
    return { rd, p, cum, len: cum[cum.length - 1], wc: widthOf(rd), lw: widthOf(rd) / rd.l, f, v0: V0[rd.c] ?? 8,
      lanes: { 1: rd.o ? rd.l : f, [-1]: rd.o ? 0 : rd.l - f }, stops: { 1: [], [-1]: [] },
      a: key(p[0], p[1]), b: key(p[n - 2], p[n - 1]), d0, d1 };
  });
  for (const [ri, s, dir, g, ph] of slines || []) if (ways[ri]) ways[ri].stops[dir].push([dir > 0 ? s : ways[ri].len - s, g, ph]);
  // Turn lanes (footpath.json turns, from OSM turn:lanes): per direction, a bit mask per lane from the kerb out.
  for (const [ri, dir, ...bits] of turns || []) if (ways[ri] && bits.length === Math.ceil(ways[ri].lanes[dir])) (ways[ri].turn ||= {})[dir] = bits;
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
    if ((!w.lanes[1] && !w.lanes[-1]) || w.rd.y) continue;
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
  // Junctions: every way's junction cuts, those within 6 m of each other one junction; signalised when a stop line
  // stands within 30 m before it.
  const nodes = [];
  for (const w of ways) {
    w.cuts = [];
    const j = w.rd.j || [];
    for (let k = 0; k < j.length; k += 2) {
      pointAt(w, j[k], 0, pt);
      let J = nodes.findIndex(n => Math.abs(n.x - pt.x) < 6 && Math.abs(n.z - pt.z) < 6);
      if (J < 0) { J = nodes.length; nodes.push({ x: pt.x, z: pt.z, sig: false }); }
      w.cuts.push({ s: j[k], h: j[k + 1], J, e: [pt.dx, pt.dy], eR: [-pt.dx, -pt.dy], sig: { 1: false, [-1]: false } });
    }
    w.cuts.sort((a, b) => a.s - b.s);
    w.cutsR = [...w.cuts].reverse();
    for (const d of [1, -1]) for (const [q] of w.stops[d]) for (const c of w.cuts) {
      const en = d > 0 ? c.s - c.h : w.len - c.s - c.h;
      if (en > q - 2 && en < q + 30) { nodes[c.J].sig = true; c.sig[d] = true; }
    }
  }
  R.nodes = nodes;
}
const LK = (ri, dir, r) => (ri * 2 + (dir > 0 ? 1 : 0)) * 16 + r;   // a lane's key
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
  // On a deck: its top there (null where the deck wasn't drawn: the ground then).
  const y = w.rd.y; o.top = y ? (y[lo] != null && y[hi] != null ? y[lo] + u * (y[hi] - y[lo]) : y[lo] ?? y[hi]) : null;
  return o;
}

// Where on a way: world x, z and heading, for progress q along direction dir in relative lane r (0 at the kerb).
function place(car, m, flat = false) {
  const w = R.ways[m.ri], k = m.dir > 0 ? m.r : w.rd.l - 1 - m.r;
  pointAt(w, m.dir > 0 ? m.q : w.len - m.q, -w.wc / 2 + (k + 0.5) * w.lw, car);
  car.h = Math.atan2(car.dx * m.dir, car.dy * m.dir);
  if (!flat) car.y = car.top ?? groundAt(car.x, car.z);
}

// A car placed by streets.js on way ri, direction dir, lane index k (the way's own numbering), arc length s.
export function addMover(car, ri, dir, k, s) {
  const w = R?.ways[ri]; if (!w || !w.lanes[dir]) return;
  const m = { ri, dir, r: dir > 0 ? k : w.rd.l - 1 - k, q: dir > 0 ? s : w.len - s, v: 0, next: null, seed: Math.random(),
    rank: Math.random(), off: false, retire: false, wait: 0, waitJ: 0, stuck: false, brake: false };
  m.v = w.v0 * 0.5; route(m);
  car.move = m; car.snap = true; car.tid = movers.length; movers.push(car);
}

const depth = (x, z) => {
  const { NX, NY, DX, h } = S, i = Math.round(x / DX + (NX - 1) / 2), j = Math.round(z / DX + (NY - 1) / 2);
  return i < 0 || j < 0 || i >= NX || j >= NY ? 0 : h[j * NX + i];
};
const wetAt = (ri, dir, q) => { if (R.ways[ri].rd.y) return false; const t = {}; place(t, { ri, dir, q, r: 0 }, true); return depth(t.x, t.z) > WET; };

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
  m.stuck = !opts.length && shut > 0; m.next = null; m.want = null;
  if (!opts.length) return;
  let t = Math.random() * opts.reduce((a, o) => a + o[2], 0);
  for (const o of opts) if ((t -= o[2]) <= 0) { m.next = o; break; }
  m.next ||= opts[0];
  pickLane(m, out);
}

// Where the way's lanes are marked for turns, the lane the car wants for the way it goes on to: the nearest lane
// marked for that turn (left, through or right; an unmarked lane counts as through), if its own isn't. None when
// no lane is marked for it, or too little of the way is left to change lanes.
function pickLane(m, out) {
  const w = R.ways[m.ri], bits = w.turn?.[m.dir];
  if (!bits || !m.next || w.len - m.q < 12) return;
  const v = R.ways[m.next[0]], into = m.next[1] > 0 ? v.d0 : [-v.d1[0], -v.d1[1]], cr = out[0] * into[1] - out[1] * into[0];
  const need = cr > 0.35 ? 4 : cr < -0.35 ? 1 : 2, ok = r => ((bits[r] & 7) || 2) & need;
  if (ok(m.r)) return;
  let best = -1; for (let r = 0; r < bits.length; r++) if (ok(r) && (best < 0 || Math.abs(r - m.r) < Math.abs(best - m.r))) best = r;
  if (best >= 0) { lc.asked++; m.want = best; m.wantOn = m.ri * 2 + (m.dir > 0); }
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

// The junction a car is in or coming to next (within 40 m), and how it goes through: heading in (e) and out (x).
function junctionOf(car, m) {
  const w = R.ways[m.ri], half = LEN[car.kind] / 2;
  for (const c of m.dir > 0 ? w.cuts : w.cutsR) {
    const en = m.dir > 0 ? c.s - c.h : w.len - c.s - c.h, ex = en + 2 * c.h;
    if (ex <= m.q - half) continue;
    if (en - m.q - half > 40) return null;
    const e = m.dir > 0 ? c.e : c.eR;
    let x = e;
    const atEnd = m.dir > 0 ? c.s + c.h >= w.len - 0.5 : c.s - c.h <= 0.5;
    if (atEnd && m.next) { const v = R.ways[m.next[0]]; x = m.next[1] > 0 ? v.d0 : [-v.d1[0], -v.d1[1]]; }
    const cr = e[0] * x[1] - e[1] * x[0];        // > 0 a right turn (x east, y south)
    return { J: c.J, m, en, ex, dist: en - m.q - half, inside: en <= m.q + half, e, x, right: cr > 0.35, left: cr < -0.35, cls: w.v0, sig: c.sig[m.dir] };
  }
  return null;
}

// Must car a wait for another car (in list, at the same junction)?
function mustYield(a, list) {
  for (const b of list) {
    if (b === a) continue;
    const d = a.e[0] * b.e[0] + a.e[1] * b.e[1];
    if (d > 0.7) continue;                                                   // the same way in: they queue
    if (!(b.inside || b.m.v > 0.5 && b.dist < Math.max(6, b.m.v * 3))) continue;   // not in it or coming
    if (d < -0.7) { if (a.right && !b.right) return true; continue; }       // turning right across oncoming traffic
    if (a.left && a.x[0] * b.x[0] + a.x[1] * b.x[1] < 0.7) continue;        // a left turn keeps to the kerb
    if (b.inside) return true;
    if (a.sig && b.sig) continue;                                            // the lights decide
    if (a.sig !== b.sig) { if (!a.sig) return true; continue; }              // no lights on its way in: give way to the lit one
    if (a.cls < b.cls) return true;                                          // the bigger road goes first
    if (a.cls === b.cls && a.e[0] * b.e[1] - a.e[1] * b.e[0] < -0.3) return true;   // give way to the right
  }
  return false;
}

// Half the junction at the end a car is heading for (where it waits when every way on is closed), else 1 m.
function endHalf(w, dir) {
  const c = dir > 0 ? w.cuts[w.cuts.length - 1] : w.cuts[0];
  return c && (dir > 0 ? c.s + c.h >= w.len - 0.5 : c.s - c.h <= 0.5) ? c.h : 1;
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
let fresh = [];                              // spots cars came back to this frame (not in the lane lists yet)
function respawn(car, lanes) {
  const m = car.move, cx = camera.position.x, cz = camera.position.z;
  if (m.retire || m.rank >= share) { goOff(car); return true; }
  for (let tries = 0; tries < 40; tries++) {
    const list = tries < 8 && R.sources.length && Math.random() < 0.3 ? R.sources : R.all;
    const [ri, d] = list[Math.floor(Math.random() * list.length)], w = R.ways[ri];
    const r = Math.floor(Math.random() * w.lanes[d]), t = {}, q0 = w.qIn[d] + 1;
    place(t, { ri, dir: d, q: q0, r }, true);
    if (Math.hypot(t.x - cx, t.z - cz) < AWAY || entryClosed(ri, d) || wetAt(ri, d, Math.min(q0 + AHEAD, w.len))) continue;
    if ((lanes.get(LK(ri, d, r)) || []).some(o => Math.abs(o.move.q - q0) < 14)) continue;
    if (fresh.some(f => f[0] === LK(ri, d, r) && Math.abs(f[1] - q0) < 14)) continue;
    Object.assign(m, { ri, dir: d, r, q: q0, v: w.v0 * 0.6, wait: 0, waitJ: 0 }); route(m);
    car.turn = null; car.snap = true; m.cv = null;
    fresh.push([LK(ri, d, r), q0]);              // so the next car back this frame doesn't land on it (two used to)
    return true;
  }
  return false;
}
function goOff(car) { const m = car.move; m.off = true; m.retire = false; m.v = 0; car.turn = null; car.state = 1; car.dirty = true; }

// Turn back: into the lane nearest the middle going the other way. A car drives it as a driver would: in one
// sweep where the road is wide enough for its turning circle, else a three-point turn (forward on full lock toward
// the far side, back on the other lock, forward into the lane), each leg slowing to a stop. Its place in the new
// lane is where the manoeuvre ends.
const LOCK = [4.6, 5.6, 9.5];               // m: turning radius of a car, a ute, a bus
const rightOf = a => [Math.cos(a), -Math.sin(a)];
const turning = new Map();                 // lane key → [q, until]: a car turning out of the lane there
function turnBack(car, m) {
  const w = R.ways[m.ri], x0 = car.x, z0 = car.z, h0 = car.h, f = [Math.sin(h0), Math.cos(h0)], rg = [-f[1], f[0]];
  const from = [LK(m.ri, m.dir, m.r), m.q];
  Object.assign(m, { dir: -m.dir, q: w.len - m.q, r: w.lanes[-m.dir] - 1, v: 0, wait: 0 });
  const tg = {}; place(tg, m, true);
  let L = (tg.x - x0) * rg[0] + (tg.z - z0) * rg[1];
  const Y = (tg.x - x0) * f[0] + (tg.z - z0) * f[1], side = L < 0 ? -1 : 1; L = Math.max(1, Math.abs(L));
  // Legs (heading from a0 to a1, radius R; on the turn, x is across toward the new lane, y ahead).
  let Rr = LOCK[car.kind] || 4.6, th = 0;
  if (L >= 2 * Rr) Rr = L / 2;
  else { let lo = 0, hi = Math.PI / 3; for (let k = 0; k < 30; k++) { th = (lo + hi) / 2; if (2 * Rr * (1 - Math.cos(th) + Math.cos(2 * th)) > L) lo = th; else hi = th; } }
  const legs = [], P = [0, 0];
  const leg = (a0, a1, rev) => {
    const c = rightOf(a0), C = rev ? [P[0] - Rr * c[0], P[1] - Rr * c[1]] : [P[0] + Rr * c[0], P[1] + Rr * c[1]];
    const len = Rr * (a1 - a0), dur = Math.max(1.2, len / (rev ? 1.3 : 2.2) * 1.5);
    legs.push({ a0, a1, rev, C, dur });
    const e = rightOf(a1); P[0] = C[0] + (rev ? Rr : -Rr) * e[0]; P[1] = C[1] + (rev ? Rr : -Rr) * e[1];
  };
  if (th > 0.01) { leg(0, th, false); leg(th, 2 * th, true); leg(2 * th, Math.PI, false); } else leg(0, Math.PI, false);
  // Into the new lane where the turn ends: P[1] metres ahead of the start, which is behind in the new direction.
  m.q = Math.max(0, Math.min(w.len, m.q + (Y - P[1])));
  car.turn = { deck: !!w.rd.y, t: 0, x0, z0, f, rg: [rg[0] * side, rg[1] * side], R: Rr, legs, T: legs.reduce((a, l) => a + l.dur + 0.4, -0.4) };
  turning.set(from[0], [from[1], now + car.turn.T + 1]);
  m.cv = null; route(m);
}
function swing(car) {
  const U = car.turn, Rr = U.R;
  let t = U.t, g = U.legs[U.legs.length - 1], u = 1;
  for (const l of U.legs) { if (t <= l.dur) { g = l; u = t / l.dur; break; } t -= l.dur + 0.4; if (t < 0) { g = l; u = 1; break; } }
  u = u * u * (3 - 2 * u);
  const a = g.a0 + (g.a1 - g.a0) * u, e = rightOf(a);
  const px = g.C[0] + (g.rev ? Rr : -Rr) * e[0], py = g.C[1] + (g.rev ? Rr : -Rr) * e[1];
  car.x = U.x0 + px * U.rg[0] + py * U.f[0]; car.z = U.z0 + px * U.rg[1] + py * U.f[1];
  const hx = Math.sin(a) * U.rg[0] + Math.cos(a) * U.f[0], hz = Math.sin(a) * U.rg[1] + Math.cos(a) * U.f[1];
  car.h = Math.atan2(hx, hz);
  car.reversing = g.rev && u < 1;
  if (!U.deck) car.y = groundAt(car.x, car.z);
}
// When a turn ends, the lane takes over: any gap between where the turn left the car and its lane fades out.
function endTurn(car, m) {
  const x = car.x, z = car.z, h = car.h;
  car.turn = null; car.reversing = false; place(car, m);
  car.snap = false; car.ox = x - car.x; car.oz = z - car.z; car.hv = h; car.x = x; car.z = z; car.h = h;
  car.px = x; car.pz = z;
}

// Through a corner: from a few metres before the end of a way (about where its junction begins) to as far along
// the next, the car follows one curve from its lane to the new one, tangent to both, so it sweeps round instead
// of pivoting where the ways meet.
// How far either side of the join: about the junction's half width plus a little for a turn (at least 5 m, the
// tightest a car turns comfortably), longer where it only runs on (lanes that don't line up shift gently), and
// never more than under half of either way.
function cornerLen(w, dir, v, d, ha, hb) {
  let a = Math.abs(hb - ha); a = Math.min(a, 2 * Math.PI - a);
  const want = a < 0.5 ? 15 : Math.max(5, Math.min(9, endHalf(w, dir) + 1.5));
  return Math.max(1, Math.min(want, w.len * 0.45, v.len * 0.45));
}
function corner(car, m) {
  car.cvOn = false;
  let cv = m.cv, s;
  if (cv && cv.rj === m.ri && cv.d === m.dir && m.q < cv.e) s = cv.e + m.q;
  else {
    const w = R.ways[m.ri];
    if (!m.next) { m.cv = null; return; }
    const [rj, d] = m.next, v = R.ways[rj];
    if (!cv || cv.ri !== m.ri || cv.dir !== m.dir || cv.rj !== rj || cv.d !== d || cv.r !== m.r) {
      const a = {}, b = {}, r2 = Math.min(m.r, v.lanes[d] - 1);
      place(a, { ri: m.ri, dir: m.dir, q: w.len - 0.01, r: m.r }, true); place(b, { ri: rj, dir: d, q: 0.01, r: r2 }, true);
      const e = cornerLen(w, m.dir, v, d, a.h, b.h);
      place(a, { ri: m.ri, dir: m.dir, q: w.len - e, r: m.r }, true);
      place(b, { ri: rj, dir: d, q: e, r: r2 }, true);
      const ya = a.top, yb = b.top;
      const ta = [Math.sin(a.h), Math.cos(a.h)], tb = [Math.sin(b.h), Math.cos(b.h)];
      // Handles as for a circular arc through the turn's angle (a third of the chord when it only runs on).
      let al = Math.abs(b.h - a.h); al = Math.min(al, 2 * Math.PI - al);
      const ch = Math.hypot(b.x - a.x, b.z - a.z), k = al > 0.2 ? 4 / 3 * Math.tan(al / 4) * ch / (2 * Math.sin(al / 2)) : ch / 3;
      cv = m.cv = { ri: m.ri, dir: m.dir, r: m.r, rj, d, e, ya, yb, P: [a.x, a.z, a.x + ta[0] * k, a.z + ta[1] * k, b.x - tb[0] * k, b.z - tb[1] * k, b.x, b.z] };
    }
    if (m.q < w.len - cv.e) return;
    s = m.q - (w.len - cv.e);
  }
  const u = Math.max(0, Math.min(1, s / (2 * cv.e))), P = cv.P;
  const a = (1 - u) ** 3, b = 3 * (1 - u) ** 2 * u, c = 3 * (1 - u) * u * u, d = u ** 3;
  const da = -3 * (1 - u) ** 2, db = 3 * (1 - u) * (1 - 3 * u), dc = 3 * u * (2 - 3 * u), dd = 3 * u * u;
  car.x = a * P[0] + b * P[2] + c * P[4] + d * P[6]; car.z = a * P[1] + b * P[3] + c * P[5] + d * P[7];
  const tx = da * P[0] + db * P[2] + dc * P[4] + dd * P[6], tz = da * P[1] + db * P[3] + dc * P[5] + dd * P[7];
  if (tx * tx + tz * tz > 1e-6) car.h = Math.atan2(tx, tz);
  // Onto or off a deck: its top at that end, the ground at the other.
  if (cv.ya == null && cv.yb == null) car.y = groundAt(car.x, car.z);
  else { const ya = cv.ya ?? groundAt(car.x, car.z), yb = cv.yb ?? groundAt(car.x, car.z); car.y = ya + (yb - ya) * u * u * (3 - 2 * u); }
  car.cvOn = true;
}

// Draw a car eased where its lane jumps (a gap left by a turn, or lanes that don't line up from one way to the
// next): the jump fades over the next few metres driven, and the heading turns toward the lane's over a few metres
// at bends in a way. On a corner curve the heading is the curve's own.
function ease(car, m, dt, onto) {
  if (car.snap || car.hv === undefined) { car.snap = false; car.ox = car.oz = 0; car.hv = car.h; car.lc = false; }
  else if (onto && !car.cvOn) { car.ox = car.px - car.x; car.oz = car.pz - car.z; car.lc = car.shift; }
  // A change of lane drifts over about 7 m driven (and slowly when stopped, so no car waits astride two lanes), the
  // nose turned along the drift; other jumps fade over 3.5 m.
  const k = 1 - Math.exp(-(car.lc ? Math.max(m.v, 1) / 7 : m.v / 3.5) * dt), kh = 1 - Math.exp(-m.v * dt / 1.2);
  car.ox *= 1 - k; car.oz *= 1 - k;
  if (car.lc && Math.abs(car.ox) + Math.abs(car.oz) < 0.05) car.lc = false;
  if (car.cvOn) car.hv = car.h;
  else { let d = car.h - car.hv; d -= Math.round(d / (2 * Math.PI)) * 2 * Math.PI; car.hv += d * kh; }
  car.x += car.ox; car.z += car.oz; car.h = car.hv;
  if (car.lc && !car.cvOn) {
    const mx = car.x - car.px, mz = car.z - car.pz;
    if (mx * mx + mz * mz > 1e-4) { car.h = Math.atan2(mx, mz); car.hv = car.h; }
  }
  if (Math.abs(car.ox) + Math.abs(car.oz) > 0.02 && !R.ways[m.ri].rd.y) car.y = groundAt(car.x, car.z);
  car.px = car.x; car.pz = car.z;
}

// The look-ahead: how far along its heading (sg 1 forward, −1 reversing) the nearest part of another car lies within
// `D` m, across a band a little wider than the car; Infinity if none. Of two cars that each have the other in their
// path, the one placed first goes (so they can't both wait for ever).
let grid = new Map();
const cellKey = (i, j) => (i + 4096) * 8192 + (j + 4096);
function inPath(a, b, sg, D) {
  if (Math.abs(a.y - b.y) > 3) return Infinity;           // on a deck over the other, or under it
  const fx = Math.sin(a.h) * sg, fz = Math.cos(a.h) * sg, bh = (LEN[b.kind] / 2) * 0.9, bs = Math.sin(b.h) * bh, bc = Math.cos(b.h) * bh;
  let best = Infinity;
  for (let k = -1; k <= 1; k++) {
    const rx = b.x + bs * k - a.x, rz = b.z + bc * k - a.z, al = rx * fx + rz * fz;
    if (al > 0.3 && al < D && Math.abs(rx * fz - rz * fx) < 1.75 && al < best) best = al;
  }
  return best;
}
function sense(a, sg, D) {
  const mx = a.x + Math.sin(a.h) * sg * D / 2, mz = a.z + Math.cos(a.h) * sg * D / 2, i0 = Math.floor(mx / SEE), j0 = Math.floor(mz / SEE);
  const r = Math.ceil(D / 2 / SEE);
  let best = Infinity;
  for (let i = i0 - r; i <= i0 + r; i++) for (let j = j0 - r; j <= j0 + r; j++) for (const b of grid.get(cellKey(i, j)) || []) {
    if (b === a || b.move.off) continue;
    const al = inPath(a, b, sg, D); if (al >= best) continue;
    if (b.tid > a.tid && !b.turn && inPath(b, a, 1, 30) < Infinity) continue;   // each in the other's way: a goes first
    best = al;
  }
  return best;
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
  return Math.max(0.02, Math.min(1, f * (1 - 0.75 * x * x * (3 - 2 * x)))) * DENSITY * (isLite() ? 0.5 : 1);   // the lite render level: half the cars
}

// Once a frame: move every car, and return those to redraw (within DRAW of the eye, or just hidden or back).
export function moveTraffic(dt, t) {
  if (!R || !movers.length || !active || dt <= 0) { wasActive = active && wasActive; return null; }
  dt = Math.min(dt, 0.1); now = t;
  // A jump: the first frame in view, or the flood's clock moved over 10 minutes since the last frame (a scrub).
  const jump = !wasActive || (clock == null) !== (lastClock == null) || clock != null && Math.abs(clock - lastClock) > 600e3;
  wasActive = true; lastClock = clock;
  const lanes = new Map(), lk = m => LK(m.ri, m.dir, m.r);
  for (const car of movers) { if (car.move.off) continue; const k = lk(car.move); (lanes.get(k) || lanes.set(k, []).get(k)).push(car); }
  for (const list of lanes.values()) list.sort((a, b) => a.move.q - b.move.q);
  fresh = [];
  const checkWet = jump || t - lastWet > 0.5; if (checkWet) lastWet = t;
  const cx = camera.position.x, cz = camera.position.z, out = [];
  const far = car => (car.x - cx) ** 2 + (car.z - cz) ** 2 > AWAY * AWAY;
  if (checkWet) {
    if (updateClosures() || jump) for (const car of movers) if (!car.move.off) route(car.move);
    // Fewer or more cars: leave out of sight (or at once on a jump), and come back out of sight.
    share = targetShare();
    let back = 0;                                         // at most 60 come back a check (each tries up to 40 spots), but all on a jump
    for (const car of movers) {
      const m = car.move, want = m.rank < share;
      if (!m.off && !want) { if (jump || far(car)) goOff(car); else m.retire = true; }
      else if (!m.off) m.retire = false;
      else if (want && (jump || back++ < 60)) { m.off = false; if (respawn(car, lanes) && !m.off) { car.state = 0; car.dirty = true; place(car, m); } else goOff(car); }
    }
  }
  // Who is in or coming to each junction: only cars within sight (DRAW, and a little) give way and ease round
  // corners; farther ones aren't drawn.
  const jun = new Map(), NEAR = (DRAW + 60) ** 2;
  grid = new Map();
  for (const list of lanes.values()) for (const car of list) {
    const m = car.move; m.jn = null; m.near = (car.x - cx) ** 2 + (car.z - cz) ** 2 < NEAR;
    if (m.off || !m.near) continue;
    const gk = cellKey(Math.floor(car.x / SEE), Math.floor(car.z / SEE)); (grid.get(gk) || grid.set(gk, []).get(gk)).push(car);
    if (car.turn) continue;
    const a = junctionOf(car, m); if (!a) continue;
    m.jn = a; (jun.get(a.J) || jun.set(a.J, []).get(a.J)).push(a);
  }
  for (const list of lanes.values()) for (let i = 0; i < list.length; i++) {
    const car = list[i], m = car.move; if (m.off) continue;
    const w = R.ways[m.ri], half = LEN[car.kind] / 2;
    if (car.turn) {                                       // swinging round: stays put until it has
      if (!(m.near && sense(car, car.reversing ? -1 : 1, 3) < LEN[car.kind] / 2 + 0.8)) car.turn.t += dt;
      place(car, m); swing(car);
      if (car.turn.t >= car.turn.T) endTurn(car, m);
      out.push(car); continue;
    }
    // Changing lane for a turn: at once out of sight, else when the lane beside is clear alongside.
    if (m.want != null && m.wantOn === m.ri * 2 + (m.dir > 0) && m.want !== m.r && m.want < w.lanes[m.dir]) {
      const side = lanes.get(LK(m.ri, m.dir, m.want));
      if (!m.near || !side?.some(o => Math.abs(o.move.q - m.q) < half + LEN[o.kind] / 2 + 3)) { m.r = m.want; m.want = null; lc.moved++; if (m.near) car.shift = true; }
      else if (w.len - m.q < 12) { m.want = null; lc.late++; }            // too late: it turns from the lane it is in
    }
    // The gap to the car ahead in the lane, or to the last car on the lane of the way it goes on to.
    let gap = Infinity, lead = null;
    if (i + 1 < list.length) { lead = list[i + 1]; gap = lead.move.q - m.q - half - LEN[lead.kind] / 2; }
    else if (m.next) {
      const v = R.ways[m.next[0]], nr = Math.min(m.r, v.lanes[m.next[1]] - 1), nl = lanes.get(LK(m.next[0], m.next[1], nr));
      if (nl?.length) { lead = nl[0]; gap = w.len - m.q + lead.move.q - half - LEN[lead.kind] / 2; }
    }
    const tb = turning.get(LK(m.ri, m.dir, m.r));
    if (tb) { if (t > tb[1]) turning.delete(LK(m.ri, m.dir, m.r)); else if (tb[0] > m.q) gap = Math.min(gap, tb[0] - m.q - half - 3.5); }
    const gapLead = gap;
    // A closed road ahead: stop short of the barrier (and its board), with room to turn; at the end of a way with every way on closed,
    // short of the end.
    const bar = Math.min(closureAhead(m) - 5.5, m.stuck ? w.len - endHalf(w, m.dir) - 4.5 : Infinity);
    const toBar = bar - half - m.q;
    gap = Math.min(gap, toBar + GAP);
    // The next stop line ahead: stop 1.5 m short of it on red, or on amber when there's room to.
    for (const [q, g, ph] of w.stops[m.dir]) {
      const d = q - 1.5 - half - m.q; if (d < -1) continue;
      const st = signalState(g, ph, t);
      if (st === 2 || (st === 1 && d > m.v * m.v / (2 * BRAKE))) gap = Math.min(gap, d + GAP);
      break;
    }
    // The junction ahead: give way, keep it clear, and slow for a turn.
    let cap = Infinity, yielding = false;
    const a = m.jn;
    if (a && !a.inside && a.dist < Math.max(8, m.v * m.v / (2 * BRAKE * 0.8) + 4)) {
      let stop = m.waitJ < 6 + 4 * m.seed && mustYield(a, jun.get(a.J));
      if (!stop && lead && lead.move.v < 3 && gapLead < a.dist + a.ex - a.en + LEN[car.kind] + 1) stop = true;
      if (stop) { gap = Math.min(gap, a.dist - 1 + GAP); yielding = true; }
    }
    if (a && (a.right || a.left)) {
      const vt = a.left ? 3.5 : 5;
      cap = a.inside ? vt : Math.sqrt(vt * vt + 2 * BRAKE * 0.6 * Math.max(0, a.dist));
    }
    m.waitJ = yielding && m.v < 0.5 ? (m.waitJ || 0) + dt : 0;
    // Whatever is in the way: brake for any car in the path ahead, whichever lane or way it is on.
    let sensed = false;
    if (m.near) { const gs = sense(car, 1, Math.max(8, m.v * m.v / (2 * BRAKE * 0.8) + 8)) - half; if (gs < gap) { gap = gs; sensed = gs < GAP + 3; } }
    m.blockT = sensed && m.v < 0.3 ? (m.blockT || 0) + dt : 0;
    const want = Math.min(w.v0 * (0.85 + 0.3 * m.seed), cap, Math.sqrt(Math.max(0, 2 * BRAKE * 0.8 * (gap - GAP))));
    const v0 = m.v;
    m.v = Math.max(0, m.v + Math.max(-BRAKE * 2 * dt, Math.min(ACC * dt, want - m.v)));
    m.brake = m.v < 0.3 || m.v < v0 - 0.8 * dt;           // brake lights: slowing, or held at a stop
    m.q += m.v * dt;
    // Waiting at a closure (first in the queue): after a while turn back if the road is two-way; else leave once
    // out of sight.
    const ahead = i + 1 < list.length ? list[i + 1].move.q - LEN[list[i + 1].kind] / 2 - m.q - half : Infinity;
    // Held up by a car across its path for a long while (a knot in a junction): out of sight, it leaves.
    if (m.blockT > 15 && far(car)) { m.blockT = 0; respawn(car, lanes); }
    if (toBar < 4 && m.v < 0.2 && ahead > toBar) {
      m.wait += dt;
      if (m.wait > 3 + 6 * m.seed) {
        m.wait = 0;
        const back = w.lanes[-m.dir] && lanes.get(LK(m.ri, -m.dir, w.lanes[-m.dir] - 1));
        const clear = !back || back.every(o => Math.abs(o.move.q - (w.len - m.q)) > 9);
        if (w.lanes[-m.dir] && clear) { turnBack(car, m); swing(car); out.push(car); continue; }
        if (w.lanes[-m.dir]) m.wait = 2 + 6 * m.seed;                   // the other lane is busy here: try again soon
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
    if (!m.off && checkWet && S.h && !R.ways[m.ri].rd.y) {
      const W2 = R.ways[m.ri], qa = Math.min(W2.len, m.q + AHEAD);
      if (depth(car.x, car.z) > WET) respawn(car, lanes);
      else if (closureAhead(m) - 2.6 > qa && wetAt(m.ri, m.dir, qa)) {
        if (W2.lanes[-m.dir] && !far(car)) turnBack(car, m);
        else respawn(car, lanes);
      }
    }
    if (m.off) { out.push(car); continue; }
    const ri0 = m.ri;
    place(car, m);
    if (car.turn) swing(car);
    if (!onTile(car) && m.q > (R.ways[m.ri].qIn[m.dir] ?? 0) + 2 && respawn(car, lanes) && !m.off) place(car, m);
    if (!car.turn) { if (m.near) { corner(car, m); ease(car, m, dt, m.ri !== ri0 || car.shift); } else { car.snap = true; car.cvOn = false; } }
    car.shift = false;
    if (car.dirty || (car.x - cx) ** 2 + (car.z - cz) ** 2 < DRAW * DRAW) out.push(car);
  }
  // Cars just hidden or brought back, wherever they are.
  for (const car of movers) if (car.dirty) { car.dirty = false; if (!out.includes(car)) out.push(car); }
  return out;
}

export const trafficCount = () => movers.length;
// Is a moving car within r metres of (x, z)? people.js looks before stepping onto a zebra.
export function carNear(x, z, r) {
  for (const c of movers) if (!c.move.off && c.move.v > 0.5 && (c.x - x) ** 2 + (c.z - z) ** 2 < r * r) return true;
  return false;
}
// For checks from the console: cars on the road, share wanted, closed stretches.
export const trafficState = () => ({ on: movers.filter(c => !c.move.off).length, of: movers.length, share,
  closed: R ? R.ways.reduce((a, w) => a + w.sec.filter(x => x.closed).length, 0) : 0, clock,
  turnWays: R ? R.ways.filter(w => w.turn).length : 0, laneChanges: { ...lc } });
