// Moving traffic on the CBD's roads (illustrative). The cars streets.js stands in the lanes drive along them,
// keeping left in their lane, following the car ahead, stopping at the stop lines while the signals there show
// red or amber (streetlife.js: the same cycle the lights show), and at the end of a way carrying on along a way
// that starts there (mostly straight on, sometimes turning; never back the way they came). Real seconds, whatever
// the flood's speed. Only while the streets are close enough to see; cars over 400 m from the eye aren't redrawn.
//
// The flood and the hour:
//   closures  where the model puts water on a road, the stretch from junction to junction is closed, with tape, cones and a board
//             at its dry ends (closures.js). Cars don't turn into it; one that meets a closure stops with room
//             to turn, waits, then turns back if the road is two-way (else it waits, and leaves once out of
//             sight). Reopens once dry.
//   how many  at most 60% of the lane cars streets.js places are on the road (all of them made queues at every
//             corner); the share follows the hour of the flood's own clock (a made-up weekday curve,
//             lower at weekends) and falls as the river rises (two thirds of normal from 3.4 m at the City gauge).
//             People were told to stay out of the city, so the real streets were emptier: until 23 Dec 2026 it was a
//             quarter of 45%, and the city looked deserted at the very moments people come to see. Cars leave and come back out of sight, except when the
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
// How they drive: each keeps the gap a driver would (about 1.2 s and 2.5 m behind the car ahead, more when closing on it: the
// intelligent driver model of Treiber, Hennecke and Helbing, 2000), and squeezes the pedals rather than stamping on them (`JERK`).
// Brake lights while it slows or stands; an indicator before a turn, a change of lane, or pulling in and out (`m.sign`). Buses
// keep to the kerb lane before one of their stops (footpath.json's stops, from OpenStreetMap), pull up at it and wait 8–18 s:
// made-up times, no timetable. A car brakes for people on the road ahead of it, and for you. In the tightest junctions two cars
// can still brush by a few tenths of a metre.
// Decorative: the model never sees them.
import { S } from "../sim/solver.js";
import { groundAt } from "./layout.js";
import { camera, isLite } from "../render/engine.js";
import { signalState, deadSignals } from "./streetlife.js";
import { drawClosures, showClosures } from "./closures.js";
import { kerbAt } from "./kerb.js";
import { SHAPES } from "./carbody.js";
import { city } from "./city.js";
import { peopleList } from "./people.js";
import { vehicles } from "./vehicles.js";
import { doAhead } from "./pace.js";

const V0 = { motorway: 16, trunk: 13, primary: 12, secondary: 11, tertiary: 10, busway: 11, unclassified: 8, residential: 8, living_street: 5, service: 5 };
const BRAKE = 4.5, GAP = 2.5;               // m/s² at the hardest, m bumper to bumper at rest
const PULL = [1.7, 1.4, 1.0], EASE = 1.8, HEADWAY = 1.2;   // m/s² pulling away (car, ute, bus), m/s² braking comfortably, s behind the car ahead
const JERK = [2.2, 6];                      // m/s³: how fast the pull and the braking build up
const AHEAD = 10, WET = 0.05;               // a car leaves if this much water stands on its road this far ahead
const DRAW = 400;                           // m: cars farther than this from the eye aren't redrawn
const OPEN = 0.02;                          // a closed road reopens once no water over this stands on it
const AWAY = 180;                           // m from the eye: cars leave and come back only farther off than this
const [DENSITY, STAY] = (new URLSearchParams(location.search).get("cars") || "0.6,0.66").split(",").map(Number);   // share of the placed lane cars on the road at the busiest hour; the part of them still out once the river is high (?cars=0.45,0.25: as before 23 Dec 2026)
const SEE = 16;                             // m: grid for the look-ahead
// Share of the day's busiest traffic by hour (Brisbane time), a made-up weekday curve with two peaks.
const HOURS = [0.2, 0.15, 0.12, 0.12, 0.15, 0.25, 0.5, 0.85, 1, 0.9, 0.8, 0.8, 0.85, 0.85, 0.85, 0.9, 0.95, 1, 0.85, 0.65, 0.55, 0.45, 0.38, 0.28];
const lc = { asked: 0, moved: 0, late: 0 };   // lane changes for turns, for console checks
let now = 0, R = null, movers = [], active = false, wasActive = false, lastWet = 0, clock = null, lastClock = null, share = 1;

export const setTrafficView = on => { active = on; showClosures(on && !!R); };
export const resetTraffic = () => { R = null; movers = []; parked = -1; wasActive = false; lastClock = null; };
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
  busStops();
}
// Which way and direction each mapped bus stop serves: the nearest one with the stop on its left, close to its kerb. → way.halts[dir],
// progress along the way of each stop's pole.
function busStops() {
  let id = 0;
  for (const [x, y] of city.data?.footpath?.stops || []) {
    let best = null;
    R.ways.forEach((w, ri) => {
      if (w.rd.y || w.rd.c === "service") return;
      const { p, cum } = w;
      for (let k = 1; k < cum.length; k++) {
        const ax = p[2 * k - 2], ay = p[2 * k - 1], ex = p[2 * k] - ax, ey = p[2 * k + 1] - ay, L = Math.hypot(ex, ey) || 1, u = ((x - ax) * ex + (y - ay) * ey) / (L * L);
        if (u < 0 || u > 1) continue;
        const side = (ex * (y - ay) - ey * (x - ax)) / L, dir = side < 0 ? 1 : -1;            // y runs south: < 0 is left of the way's direction
        const off = Math.abs(side) - w.wc / 2; if (!w.lanes[dir] || off > 7 || off < -2) continue;
        const s = cum[k - 1] + u * L, q = dir > 0 ? s : w.len - s;
        if (q > 14 && (!best || off < best.off)) best = { off, w, dir, q };
      }
    });
    if (best) ((best.w.halts ||= { 1: [], [-1]: [] })[best.dir]).push({ q: best.q, id: ++id });
  }
  for (const w of R.ways) if (w.halts) for (const d of [1, -1]) w.halts[d].sort((a, b) => a.q - b.q);
}
const hash = x => { const s = Math.sin(x) * 43758.5453; return s - Math.floor(s); };
const LK = (ri, dir, r) => (ri * 2 + (dir > 0 ? 1 : 0)) * 16 + r;   // a lane's key
const onTile = c => Math.abs(c.x) < R.ox - 3 && Math.abs(c.z) < R.oz - 3;
function norm(x, y) { const L = Math.hypot(x, y) || 1; return [x / L, y / L]; }

// A point on a way: world x, z at arc length s (from the way's start), off metres to the right of its direction;
// o.dx, o.dy the way's direction there. soft: round a bend the direction turns over `SOFT` m each side of it, not all at once, or a
// car metres off the middle hops sideways there.
const SOFT = 5;
function pointAt(w, s, off, o, soft = false) {
  const { p, cum } = w;
  let lo = 0, hi = cum.length - 1;
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (cum[mid] <= s) lo = mid; else hi = mid; }
  const L = cum[hi] - cum[lo] || 1, u = Math.max(0, Math.min(1, (s - cum[lo]) / L));
  let dx = (p[2 * hi] - p[2 * lo]) / L, dy = (p[2 * hi + 1] - p[2 * lo + 1]) / L;
  if (soft) {
    const back = u < 0.5, a = back ? lo - 1 : hi, d = (back ? u : 1 - u) * L, B = Math.min(SOFT, L / 2), l = a >= 0 && a + 1 < cum.length ? cum[a + 1] - cum[a] : 0;      // (a: the piece beyond the nearer bend)
    if (l > 0 && d < B) { const t = 0.5 - 0.5 * d / B; [dx, dy] = norm(dx * (1 - t) + (p[2 * a + 2] - p[2 * a]) / l * t, dy * (1 - t) + (p[2 * a + 3] - p[2 * a + 1]) / l * t); }
  }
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
  pointAt(w, m.dir > 0 ? m.q : w.len - m.q, -w.wc / 2 + (k + 0.5) * w.lw + (w.aside?.[k] || 0), car, true);
  car.h = Math.atan2(car.dx * m.dir, car.dy * m.dir);
  if (!flat) car.y = car.top ?? groundAt(car.x, car.z);
}

// Lanes past parked cars. Council's bays are measured where they are; the lanes are only laid out from each road's mapped width and
// lane count, so some run through the bays. Each such lane keeps clear of the cars parked along it: drawn over a little for the
// length of its way (`aside`, m to the right), or, where that would take it half out of its lane, not used if there is another (`shut`).
let parked = -1;
doAhead(() => R && clearParked());
function clearParked() {
  const all = vehicles(); if (all.length === parked) return; parked = all.length;
  const cars = all.filter(c => c.parked);
  const G = 40, near = new Map();
  for (const c of cars) { const k = cellKey(Math.floor(c.x0 / G), Math.floor(c.z0 / G)); (near.get(k) || near.set(k, []).get(k)).push(c); }
  for (const w of R.ways) {
    w.aside = null; w.shut = null; if (w.rd.y || w.rd.c === "service") continue;
    const need = new Float32Array(Math.ceil(w.rd.l)), seen = new Set(), { p, cum } = w;
    for (let k = 1; k < cum.length; k++) {
      const ax = p[2 * k - 2] - R.ox, az = p[2 * k - 1] - R.oz, ex = p[2 * k] - p[2 * k - 2], ez = p[2 * k + 1] - p[2 * k - 1], L = Math.hypot(ex, ez) || 1;
      for (let u = 0; u <= L + G; u += G / 2) {
        const v = Math.min(u, L), i = Math.floor((ax + ex / L * v) / G), j = Math.floor((az + ez / L * v) / G);
        for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (const c of near.get(cellKey(i + a, j + b)) || []) {
          const key = k * 100000 + c.tidP; if (c.tidP !== undefined && seen.has(key)) continue; c.tidP ??= tidP++; seen.add(k * 100000 + c.tidP);
          const rx = c.x0 - ax, rz = c.z0 - az, al = (rx * ex + rz * ez) / L; if (al < -2 || al > L + 2 || Math.abs(Math.sin(c.h0) * ex + Math.cos(c.h0) * ez) / L < 0.9) continue;
          const off = (ex * rz - ez * rx) / L, clear = SHAPES[c.shape].W / 2 + 1.2;                  // right of the way +
          for (let n = 0; n < need.length; n++) { const lane = -w.wc / 2 + (n + 0.5) * w.lw, d = lane - off; if (Math.abs(d) < clear && clear - Math.abs(d) > Math.abs(need[n])) need[n] = (d < 0 ? -1 : 1) * (clear - Math.abs(d)); }
        }
        if (u >= L) break;
      }
    }
    if (!need.some(v => v)) continue;
    w.aside = need.map(v => Math.max(-1.3, Math.min(1.3, v)));
    for (const d of [1, -1]) for (let r = 0; r < w.lanes[d]; r++) {
      const n = d > 0 ? r : w.rd.l - 1 - r; if (Math.abs(need[n]) > 0.9 && w.lanes[d] > 1) ((w.shut ||= { 1: [], [-1]: [] })[d])[r] = true;
    }
    if (w.shut) for (const d of [1, -1]) if (w.lanes[d] && Array.from({ length: Math.floor(w.lanes[d]) }, (_, r) => w.shut[d][r]).every(Boolean)) w.shut[d] = [];
  }
}
let tidP = 0;
// The lane to use on way w for one that would take lane r: that one, or the nearest that isn't shut.
function openLane(w, dir, r) {
  const sh = w.shut?.[dir]; if (!sh?.[r]) return r;
  for (let o = 1; o < w.lanes[dir]; o++) { if (r + o < w.lanes[dir] && !sh[r + o]) return r + o; if (r - o >= 0 && !sh[r - o]) return r - o; }
  return r;
}

// A car placed by streets.js on way ri, direction dir, lane index k (the way's own numbering), arc length s.
export function addMover(car, ri, dir, k, s) {
  const w = R?.ways[ri]; if (!w || !w.lanes[dir]) return;
  const m = { ri, dir, r: dir > 0 ? k : w.rd.l - 1 - k, q: dir > 0 ? s : w.len - s, v: 0, next: null, seed: Math.random(),
    rank: Math.random(), off: false, retire: false, wait: 0, waitJ: 0, stuck: false, brake: false, a: 0, sign: 0, served: 0, dwell: 0 };
  car.len = SHAPES[car.shape].L; m.bus = car.kind === 2;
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
  const need = cr > 0.35 ? 4 : cr < -0.35 ? 1 : 2, ok = r => ((bits[r] & 7) || 2) & need && !w.shut?.[m.dir]?.[r];
  if (ok(m.r)) return;
  let best = -1; for (let r = 0; r < bits.length; r++) if (ok(r) && (best < 0 || Math.abs(r - m.r) < Math.abs(best - m.r))) best = r;
  if (best >= 0) { lc.asked++; m.want = best; m.wantOn = m.ri * 2 + (m.dir > 0); }
}

// The next closure ahead of a car: progress (in its direction) of the closure it must stop short of, or Infinity.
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
  const w = R.ways[m.ri], half = car.len / 2;
  for (const c of m.dir > 0 ? w.cuts : w.cutsR) {
    const en = m.dir > 0 ? c.s - c.h : w.len - c.s - c.h, ex = en + 2 * c.h;
    if (ex <= m.q - half) continue;
    if (en - m.q - half > 40) return null;
    const e = m.dir > 0 ? c.e : c.eR;
    let x = e, to = 0;                             // (to: the lane it goes on to, by its key)
    const atEnd = m.dir > 0 ? c.s + c.h >= w.len - 0.5 : c.s - c.h <= 0.5;
    if (atEnd && m.next) { const [rj, d] = m.next, v = R.ways[rj]; to = 1 + LK(rj, d, openLane(v, d, Math.min(m.r, v.lanes[d] - 1))); x = m.next[1] > 0 ? v.d0 : [-v.d1[0], -v.d1[1]]; }
    const cr = e[0] * x[1] - e[1] * x[0];        // > 0 a right turn (x east, y south)
    return { J: c.J, m, to, en, ex, dist: en - m.q - half, inside: en <= m.q + half, e, x, right: cr > 0.35, left: cr < -0.35, cls: w.v0, sig: c.sig[m.dir] };
  }
  return null;
}

// Must car a wait for another car (in list, at the same junction)?
function mustYield(a, list) {
  for (const b of list) {
    if (b === a) continue;
    const d = a.e[0] * b.e[0] + a.e[1] * b.e[1];
    if (d > 0.7 && (a.m.ri === b.m.ri && a.m.r === b.m.r || !a.to || a.to !== b.to)) continue;   // the same way in: they queue
    if (d > 0.7) { if (b.inside || b.m.v > 0.5 && (b.dist < a.dist || b.dist === a.dist && b.m.seed < a.m.seed)) return true; continue; }   // two lanes running into one: in turn, the nearer first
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

// Check every stretch of road against the water; when any closes or opens, place the closures again and let cars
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
  const shut = new Set(); for (const w of R.ways) for (const x of w.sec) if (x.closed) for (const c of x.cells) shut.add(c);
  drawClosures(rows, shut);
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
    const r = openLane(w, d, Math.floor(Math.random() * w.lanes[d])), t = {}, q0 = w.qIn[d] + 1;
    place(t, { ri, dir: d, q: q0, r }, true);
    if (Math.hypot(t.x - cx, t.z - cz) < AWAY || entryClosed(ri, d) || wetAt(ri, d, Math.min(q0 + AHEAD, w.len))) continue;
    if ((lanes.get(LK(ri, d, r)) || []).some(o => Math.abs(o.move.q - q0) < 14)) continue;
    if (fresh.some(f => f[0] === LK(ri, d, r) && Math.abs(f[1] - q0) < 14)) continue;
    Object.assign(m, { ri, dir: d, r, q: q0, v: w.v0 * 0.6, wait: 0, waitJ: 0, a: 0, sign: 0, dwell: 0 }); route(m);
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
      const a = {}, b = {}, r2 = openLane(v, d, Math.min(m.r, v.lanes[d] - 1));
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

// The look-ahead: how far along its heading, or its curve in a corner (sg 1 forward, −1 reversing), the nearest part of another car lies within
// `D` m, across a band a little wider than the car; Infinity if none. Of two cars that each have the other in their
// path, the one placed first goes (so they can't both wait for ever).
let grid = new Map();
const cellKey = (i, j) => (i + 4096) * 8192 + (j + 4096);
function inPath(a, b, sg, D) {
  if (Math.abs(a.y - b.y) > 3) return Infinity;           // on a deck over the other, or under it
  const fx = Math.sin(a.h) * sg, fz = Math.cos(a.h) * sg, bend = sg > 0 && a.cvOn ? Math.max(-0.2, Math.min(0.2, a.bend || 0)) : 0, bh = (b.len / 2) * 0.9, bs = Math.sin(b.h) * bh, bc = Math.cos(b.h) * bh;
  if ((b.x - a.x) * fx + (b.z - a.z) * fz < 0) return Infinity;      // more behind it than ahead: that one waits (or two side by side never part)
  let best = Infinity;
  for (let k = -1; k <= 1; k++) {
    const rx = b.x + bs * k - a.x, rz = b.z + bc * k - a.z, al = rx * fx + rz * fz;
    if (al > 0.3 && al < D && Math.abs(rx * fz - rz * fx - bend * Math.min(al * al, 64) / 2) < 1.75 && al < best) best = al;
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
    best = al; sensedCar = b;
  }
  return best;
}
let sensedCar = null;

// People on the road near the eye, by the same grid: those people.js draws, and you, when the camera is at someone's height.
let folk = new Map();
function gatherFolk() {
  folk = new Map();
  const put = (x, z) => { const k = kerbAt(x, z); if (k === null || k > -0.25) return; const c = cellKey(Math.floor(x / SEE), Math.floor(z / SEE)); (folk.get(c) || folk.set(c, []).get(c)).push([x, z]); };
  for (const p of peopleList()) put(p.x, p.z);
  const c = camera.position; if (c.y - groundAt(c.x, c.z) < 2.6) put(c.x, c.z);
}
// How far ahead of a car's nose the nearest of them is, in its path or a step from it (it steers with `bend`, rad a metre), within D m.
function someoneAhead(a, D, bend) {
  if (!folk.size || a.top != null) return Infinity;
  const fx = Math.sin(a.h), fz = Math.cos(a.h), hw = SHAPES[a.shape].W / 2 + 0.45, half = a.len / 2;
  const i0 = Math.floor(a.x / SEE), j0 = Math.floor(a.z / SEE), r = Math.ceil((D + half) / SEE);
  let best = Infinity;
  for (let i = i0 - r; i <= i0 + r; i++) for (let j = j0 - r; j <= j0 + r; j++) for (const [x, z] of folk.get(cellKey(i, j)) || []) {
    const rx = x - a.x, rz = z - a.z, al = rx * fx + rz * fz; if (al < half * 0.6 || al > half + D) continue;
    const side = rx * fz - rz * fx, off = side - bend * al * al / 2;             // + the car's left, as a turn that way
    if (Math.abs(off) < hw + (al - half) * 0.03 && al - half < best) best = al - half;
  }
  return best;
}

// Films only (film.js, a shot's `traffic`): a share of the cars there would be; 0 is an empty city, as that night was.
let filmShare = 1;
export const setFilmShare = v => { filmShare = v; };

// How many cars should be on the road now (0–1): by the hour of the flood's clock and the river's height.
function targetShare() {
  let f = 0.85;
  if (clock != null) {
    const d = new Date(clock + 10 * 3600e3), hr = d.getUTCHours() + d.getUTCMinutes() / 60, i = Math.floor(hr) % 24, u = hr - Math.floor(hr);
    f = HOURS[i] * (1 - u) + HOURS[(i + 1) % 24] * u;
    if (d.getUTCDay() === 0 || d.getUTCDay() === 6) f *= 0.75;
  }
  const x = Math.max(0, Math.min(1, ((S.stage ?? 0) - 1.8) / 1.6));
  return Math.max(0.02, Math.min(1, f * (1 - (1 - STAY) * x * x * (3 - 2 * x)))) * DENSITY * (isLite() ? 0.5 : 1);   // the lite render level: half the cars
}

// Once a frame: move every car, and return those to redraw (within DRAW of the eye, or just hidden or back).
export function moveTraffic(dt, t) {
  if (!R || !movers.length || !active || dt <= 0) { wasActive = active && wasActive; return null; }
  dt = Math.min(dt, 0.1); now = t; clearParked();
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
    if (updateClosures() || jump) for (const car of movers) if (!car.move.off) { const m = car.move; if (jump) m.r = openLane(R.ways[m.ri], m.dir, m.r); route(m); }
    // Fewer or more cars: leave out of sight (or at once on a jump), and come back out of sight.
    share = targetShare() * filmShare;
    let back = 0;                                         // at most 60 come back a check (each tries up to 40 spots), but all on a jump
    for (const car of movers) {
      const m = car.move, want = m.rank < share;
      if (!m.off && !want) { if (jump || far(car)) goOff(car); else m.retire = true; }
      else if (!m.off) m.retire = false;
      else if (want && (jump || back++ < 60)) { m.off = false; if (respawn(car, lanes) && !m.off) { car.state = 0; car.dirty = true; place(car, m); } else goOff(car); }
    }
  }
  gatherFolk();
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
    const w = R.ways[m.ri], half = car.len / 2;
    m.sign = 0;
    if (car.turn) {                                       // swinging round: stays put until it has
      if (!(m.near && sense(car, car.reversing ? -1 : 1, 3) < car.len / 2 + 0.8)) car.turn.t += dt;
      place(car, m); swing(car);
      m.sign = -1; m.brake = false; m.a = 0;
      if (car.turn.t >= car.turn.T) endTurn(car, m);
      out.push(car); continue;
    }
    // A bus with a stop ahead on this way moves over to the kerb lane for it.
    const halt = m.bus && w.halts ? w.halts[m.dir].find(h => h.id !== m.served && h.q + 0.6 - half - m.q > -1) : null, toHalt = halt ? halt.q + 0.6 - half - m.q : Infinity;
    if (toHalt < 90 && m.r > 0 && m.want == null && !w.shut?.[m.dir]?.[m.r - 1]) { m.want = m.r - 1; m.wantOn = m.ri * 2 + (m.dir > 0); }
    // Changing lane for a turn: at once out of sight, else when the lane beside is clear alongside.
    if (m.want != null && m.wantOn === m.ri * 2 + (m.dir > 0) && m.want !== m.r && m.want < w.lanes[m.dir]) {
      const side = lanes.get(LK(m.ri, m.dir, m.want));
      if (!m.near || !side?.some(o => Math.abs(o.move.q - m.q) < half + o.len / 2 + 3)) { m.side = m.want < m.r ? 1 : -1; m.r = m.want; m.want = null; lc.moved++; if (m.near) car.shift = true; }
      else if (w.len - m.q < 12) { m.want = null; lc.late++; }            // too late: it turns from the lane it is in
    }
    // What it must keep clear of ahead, each a gap (m, bumper to bumper) and how fast that is moving on: the gentlest pedal that suits
    // them all. `safe` is the fastest it could be going and still stop in time, for the hard stop.
    const v = m.v, v0 = w.v0 * (0.85 + 0.3 * m.seed), pull = PULL[car.kind];
    let gap = Infinity, safe = Infinity, acc = pull * (1 - (v / v0) ** 4);
    const mind = (g, vl = 0) => {
      if (g < gap) gap = g;
      const most = Math.sqrt(Math.max(0, 0.9 * vl * vl + 2 * BRAKE * 0.8 * (g - (vl > 0.5 ? 1 : GAP)))); if (most < safe) safe = most;
      if (g > 90) return;
      const want = GAP + Math.max(0, v * HEADWAY * (vl > 0.5 ? 1 : 0.35) + v * (v - vl) / (2 * Math.sqrt(pull * EASE)));
      acc = Math.min(acc, pull * (1 - (v / v0) ** 4 - (want / Math.max(0.3, g)) ** 2));
    };
    // The car ahead in the lane, or the last car on the lane of the way it goes on to.
    let lead = null, gapLead = Infinity;
    if (i + 1 < list.length) { lead = list[i + 1]; gapLead = lead.move.q - m.q - half - lead.len / 2; }
    else if (m.next) {
      const v = R.ways[m.next[0]], nr = openLane(v, m.next[1], Math.min(m.r, v.lanes[m.next[1]] - 1)), nl = lanes.get(LK(m.next[0], m.next[1], nr));
      if (nl?.length) { lead = nl[0]; gapLead = w.len - m.q + lead.move.q - half - lead.len / 2; }
    }
    if (lead) mind(gapLead, lead.move.v);
    const tb = turning.get(LK(m.ri, m.dir, m.r));
    if (tb) { if (t > tb[1]) turning.delete(LK(m.ri, m.dir, m.r)); else if (tb[0] > m.q) { gapLead = Math.min(gapLead, tb[0] - m.q - half - 3.5); mind(gapLead); } }
    // A closed road ahead: stop short of the tape (and its board), with room to turn; at the end of a way with every way on closed,
    // short of the end.
    const bar = Math.min(closureAhead(m) - 5.5, m.stuck ? w.len - endHalf(w, m.dir) - 4.5 : Infinity);
    const toBar = bar - half - m.q;
    mind(toBar + GAP);
    // The next stop line ahead: stop 1.5 m short of it on red, or on amber when there's room to.
    const lights = (stops, on) => {
      for (const [q, g, ph] of stops) {
        const d = on + q - 1.5 - half - m.q; if (d < -1) continue;
        const st = deadSignals.has(g) ? 0 : signalState(g, ph, t);
        if (st === 2 || (st === 1 && d > v * v / (2 * BRAKE * 0.7))) mind(d + GAP);
        return true;
      }
    };
    if (!lights(w.stops[m.dir], 0) && m.next && w.len - m.q < 50) lights(R.ways[m.next[0]].stops[m.next[1]], w.len);
    // A bus at its stop: up to the pole, a wait with the doors open, and off again once it has indicated.
    if (halt && m.r === 0) {
      if (m.dwell > 0) { m.dwell -= dt; mind(Math.max(0, toHalt) + GAP); if (m.dwell <= 0) { m.served = halt.id; m.dwell = 0; } }
      else { mind(toHalt + GAP); if (toHalt < 1.2 && v < 0.15) m.dwell = 8 + 10 * hash(halt.id * 3.7 + car.tid); }
    }
    // The junction ahead: give way, keep it clear, and slow for a turn.
    let cap = Infinity, yielding = false;
    const a = m.jn;
    if (a && !a.inside && a.dist < Math.max(8, v * v / (2 * EASE) + 6)) {
      let stop = m.waitJ < 6 + 4 * m.seed && mustYield(a, jun.get(a.J));
      if (!stop && lead && lead.move.v < 3 && gapLead < a.dist + a.ex - a.en + car.len + 1) stop = true;
      if (stop && !m.held && a.dist - 1 < v * v / (2 * BRAKE * 0.7)) stop = false;      // too close to stop for it now: on it goes, minding what is in its path
      if (stop) { mind(a.dist - 1 + GAP); yielding = true; }
    }
    m.held = yielding;
    if (a && (a.right || a.left)) {
      const vt = (a.left ? 3.5 : 5) * (m.bus ? 0.8 : 1);
      cap = a.inside ? vt : Math.sqrt(vt * vt + 2 * EASE * Math.max(0, a.dist));
      // Eases off for the turn from well before it.
      if (v > cap) acc = Math.min(acc, -EASE * Math.min(1.6, v / cap)); else if (v > cap - 0.6) acc = Math.min(acc, a.inside ? 0 : -EASE * 0.8);
    }
    m.waitJ = yielding && v < 0.5 ? (m.waitJ || 0) + dt : 0;
    // Whatever is in the way: brake for any car in the path ahead, whichever lane or way it is on, and for anyone on foot.
    let sensed = false;
    if (m.near) {
      const D = Math.max(8, v * v / (2 * EASE) + 8), gs = sense(car, 1, D) - half;
      if (gs < 90) { const b = sensedCar, vl = Math.max(0, b.move.v * Math.cos(b.h - car.h)); sensed = gs < gap && gs < GAP + 3; mind(gs, vl); }
      const gp = someoneAhead(car, Math.max(5, v * v / (2 * EASE) + 5), Math.max(-0.2, Math.min(0.2, car.bend || 0)));
      if (gp < 90) mind(gp + 0.6);
    }
    m.blockT = sensed && v < 0.3 ? (m.blockT || 0) + dt : 0;
    // The pedals move at a driver's pace, except that nothing is ever run into.
    acc = Math.max(-BRAKE, acc);
    m.a = v < 0.05 && acc <= 0 ? 0 : m.a + Math.max(-JERK[1] * dt, Math.min(JERK[0] * dt * (v < 1 ? 2 : 1), acc - m.a));
    const hard = Math.min(cap + 1.5, safe);
    m.v = Math.max(0, v + m.a * dt);
    if (m.v > hard) { m.v = Math.max(hard, v - BRAKE * 2 * dt); m.a = Math.min(m.a, dt > 0 ? (m.v - v) / dt * 0.5 : 0); }
    if (m.v < 0.12 && acc < 0.05) m.v = 0;
    // Brake lights: slowing (not merely easing off), or held at a stop.
    m.brake = m.v < 0.25 || (m.brake ? m.a < -0.25 : m.a < -0.6);
    // Indicators: for a turn from about 35 m before it, a change of lane, a bus pulling in or away, a car waiting to turn back.
    m.sign = m.bus && (m.dwell > 1.6 || toHalt < 28 && m.r === 0 && !m.dwell) ? 1 : m.bus && m.dwell > 0 ? -1
      : a && (a.left || a.right) && a.dist < 35 ? (a.left ? 1 : -1) : m.want != null && m.want !== m.r ? (m.want < m.r ? 1 : -1) : car.lc && m.side ? m.side : m.wait > 1 ? -1 : 0;
    m.q += m.v * dt;
    // Waiting at a closure (first in the queue): after a while turn back if the road is two-way; else leave once
    // out of sight.
    const ahead = i + 1 < list.length ? list[i + 1].move.q - list[i + 1].len / 2 - m.q - half : Infinity;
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
        Object.assign(m, { ri: rj, dir: d, r: openLane(v, d, Math.min(m.r, v.lanes[d] - 1)), q: Math.min(over, v.len) });
        route(m);
      }
    }
    // Water on the road ahead with no closure first (it rose round the car): turn back where it can, else leave.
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
    const hx = car.hx ?? car.x, hz = car.hz ?? car.z, ds = Math.hypot(car.x - hx, car.z - hz);         // how sharply it is steering, rad a metre, left +
    if (ds > 0.25) { let dh = car.h - car.hh; dh -= Math.round(dh / (2 * Math.PI)) * 2 * Math.PI; car.bend = ds < 4 && car.hh !== undefined ? dh / ds : 0; car.hx = car.x; car.hz = car.z; car.hh = car.h; } else if (car.hh === undefined) { car.hx = car.x; car.hz = car.z; car.hh = car.h; }
    // (And one drawn near here that has since driven far off: left alone it stood in the road as a ghost, in the boxy shape cars have
    // from afar, wherever the camera jumped to.)
    if (car.dirty || (car.x - cx) ** 2 + (car.z - cz) ** 2 < DRAW * DRAW || ((car.lx ?? car.x0) - cx) ** 2 + ((car.lz ?? car.z0) - cz) ** 2 < DRAW * DRAW) out.push(car);
  }
  // Cars just hidden or brought back, wherever they are.
  for (const car of movers) if (car.dirty) { car.dirty = false; if (!out.includes(car)) out.push(car); }
  return out;
}

export const trafficCount = () => movers.length;
export const trafficCars = () => movers;     // for checks
// Is a moving car within r metres of (x, z)? people.js looks before stepping onto a zebra.
export function carNear(x, z, r) {
  for (const c of movers) if (!c.move.off && c.move.v > 0.5 && (c.x - x) ** 2 + (c.z - z) ** 2 < r * r) return true;
  return false;
}
// The moving cars nearest (x, z) within r metres, `n` at most, for their sound (audio/street.js).
export function carsAbout(x, z, r, n) {
  const out = [];
  for (const c of movers) if (!c.move.off && c.move.v > 0.8) { const d = (c.x - x) ** 2 + (c.z - z) ** 2; if (d < r * r) out.push([d, c]); }
  return out.sort((a, b) => a[0] - b[0]).slice(0, n).map(a => a[1]);
}
// For checks from the console: cars on the road, share wanted, closed stretches.
export const trafficState = () => ({ on: movers.filter(c => !c.move.off).length, of: movers.length, share,
  closed: R ? R.ways.reduce((a, w) => a + w.sec.filter(x => x.closed).length, 0) : 0, clock,
  aside: R ? R.ways.filter(w => w.aside).length : 0, shut: R ? R.ways.filter(w => w.shut).length : 0,
  halts: R ? R.ways.reduce((a, w) => a + (w.halts ? w.halts[1].length + w.halts[-1].length : 0), 0) : 0,
  turnWays: R ? R.ways.filter(w => w.turn).length : 0, laneChanges: { ...lc } });
