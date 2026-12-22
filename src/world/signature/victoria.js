// The Victoria Bridge (1969; Co-Ordinator General's Department, chief engineer Albert Contessa; built by Hornibrook),
// drawn under and beside the decks bridges.js lays along its OpenStreetMap busway ("South East Busway") and the
// unnamed footway on its downstream side. Published: 313 m long, three spans (Wikipedia), the main span 146 m
// (Wikipedia's list of Australian bridges); a concrete haunched girder bridge (State Library of Queensland), box and
// haunched girders of prestressed concrete, the middle of the main span a drop-in span, built on falsework from river
// piles (Structurae); a precast segmental box girder (Austroads, ABC 2025); 11.4 m clear above HAT (MSQ air draft, as
// in bridges.js). Closed to general traffic on 24 January 2021 and rebuilt for Brisbane Metro, 2022–25: three lanes
// for Metro and buses, a separated two-way cycleway on the upstream side, and wider footpaths on both sides, the
// upstream (northern) one reopened in January 2025 (Brisbane City Council: Brisbane Metro project pages and
// construction notices). The deck's width (25 m) and upstream edge are OSM's outline of the bridge (way 483669189).
// Not published, so a guess: the side spans (taken as equal, (313 − 146) / 2 each, so the two piers stand in the
// river), the drop-in's length (40 m), the girder's depths (6.2 m over the piers, easing over 50 m to 1.6 m at the
// abutments and to the drop-in's depth, which is set by the published clearance under the middle of the main span), a
// single box under the whole deck, the piers' shape (an oval wall on a pile cap), the order across the deck (from
// upstream: footpath, cycleway, the busway OSM maps, a third bus lane, a barrier, the downstream footpath OSM maps
// widened), lamp posts every 26 m on both outer edges, and every colour. Scenery: the flood model never sees it.
import { C, HAT, tris, beam, member, along, pier } from "../bridgekit.js";
import { feet } from "./piers.js";

const CONCRETE = C("#bdb8ad"), SOFFIT = C("#a8a398"), PIERC = C("#aea99e"), CAP = C("#8f8b82"), JOINT = C("#4b4a47");
const PATH = C("#b9b4a8"), CYCLE = C("#4f5a52"), ASPHALT = C("#4a4b4d"), LINE = C("#e8e6dd");
const RAIL = C("#7f878c"), POLE = C("#8e959a"), LAMP = C("#d8d6cc");

// The bridge's ends (OSM's outline: North Quay and the Cultural Centre), and its upstream edge, local metres.
const N_END = [640, 985], S_END = [378, 1150];
const EDGE_UP = [[574.5, 1016.9], [409.3, 1113.9]];
const MAIN = 146, DROP = 40, CLEAR = 11.4;
const DP = 6.2, DA = 1.6, LH = 50;                       // depth over the piers, at the abutments; haunch length

export const match = names => names.has("South East Busway");

function proj(g, x, y) {
  let best = Infinity, q = 0;
  for (let k = 0; k < g.xs.length - 1; k++) {
    const ax = g.xs[k], ay = g.ys[k], dx = g.xs[k + 1] - ax, dy = g.ys[k + 1] - ay, L2 = dx * dx + dy * dy || 1e-9;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / L2));
    const ex = ax + dx * t - x, ey = ay + dy * t - y, d = ex * ex + ey * ey;
    if (d < best) { best = d; q = g.s[k] + (g.s[k + 1] - g.s[k]) * t; }
  }
  return { q, d: Math.sqrt(best) };
}
const AX = S_END[0] - N_END[0], AY = S_END[1] - N_END[1], AL = Math.hypot(AX, AY);
const onAxis = (x, y) => { const vx = x - N_END[0], vy = y - N_END[1];
  return { t: (vx * AX + vy * AY) / AL, n: (-vx * AY + vy * AX) / AL }; };
// A way across this bridge: its run over the river starts and ends near the axis, at least 150 m apart.
function crosses(g, kind) {
  if (g.kind !== kind) return false;
  const w = [...g.wet], w0 = w.indexOf(true), w1 = w.lastIndexOf(true);
  if (w0 < 0 || g.s[w1] - g.s[w0] < 150) return false;
  const a = onAxis(g.xs[w0], g.ys[w0]), b = onAxis(g.xs[w1], g.ys[w1]);
  return [a, b].every(p => Math.abs(p.n) < 25 && p.t > -40 && p.t < AL + 40) && Math.abs(b.t - a.t) > 140;
}

// A member along the busway between arc lengths q0 and q1, its four corners per station from sec(P, q) → [[off, y] ×
// 4] (TL, BL, BR, TR; off to the left of the line); faces left, bottom, right, and the top unless `open`; capped.
function sweep(A, q0, q1, step, sec, col, open = false) {
  const lo = Math.min(q0, q1), hi = Math.max(q0, q1), r = [];
  for (let q = lo; q < hi; q += step) r.push(q);
  r.push(hi);
  if (r.length < 2) return [];
  const rows = [[], [], [], []];
  for (const q of r) { const P = A.at(q), c = sec(P, q); for (let j = 0; j < 4; j++) rows[j].push(A.side(P, 1, c[j][0], c[j][1])); }
  const pos = [], faces = open ? [[0, 1], [1, 2], [2, 3]] : [[0, 1], [1, 2], [2, 3], [3, 0]];
  for (const [a, b] of faces) for (let i = 0; i < r.length - 1; i++)
    pos.push(...rows[a][i], ...rows[b][i], ...rows[b][i + 1], ...rows[a][i], ...rows[b][i + 1], ...rows[a][i + 1]);
  for (const i of [0, r.length - 1]) pos.push(...rows[0][i], ...rows[1][i], ...rows[2][i], ...rows[0][i], ...rows[2][i], ...rows[3][i]);
  return [tris(pos, col)];
}
// A flat band across the deck between two offsets, its surface at y(P) (a top face only).
function band(A, q0, q1, step, o0, o1, y, col) {
  if (o1 > o0) [o0, o1] = [o1, o0];                               // so that it faces up, for the light
  const lo = Math.min(q0, q1), hi = Math.max(q0, q1), pos = [];
  let prev = null;
  for (let q = lo; ; q = Math.min(hi, q + step)) {
    const P = A.at(q), row = [A.side(P, 1, o0, y(P)), A.side(P, 1, o1, y(P))];
    if (prev) pos.push(...prev[0], ...row[0], ...row[1], ...prev[0], ...row[1], ...prev[1]);
    prev = row;
    if (q >= hi) break;
  }
  return tris(pos, col);
}

export function build({ segs, all, ox, oz, groundY }) {
  const parts = [], clear = [];
  const stand = feet("victoria");
  const pool = all || segs;
  const bus = pool.filter(g => [...g.names].includes("South East Busway") && crosses(g, "road"))
    .sort((a, b) => b.s[b.s.length - 1] - a.s[a.s.length - 1])[0];
  if (!bus) return { parts, clear };
  const foot = pool.filter(g => g !== bus && crosses(g, "foot"))[0];
  const A = along(bus, ox, oz);
  const qN = proj(bus, ...N_END).q, qS = proj(bus, ...S_END).q, dir = Math.sign(qS - qN) || 1, L = Math.abs(qS - qN);
  const q = t => qN + dir * t, tOf = qq => (qq - qN) * dir;
  const side = (L - MAIN) / 2, PIERS = [side, side + MAIN];

  // Offsets across the deck, measured to the left of the busway line: the upstream edge from OSM's outline, the
  // downstream footway (bridges.js draws it) from its own line.
  const offOf = (P, x, y) => (x - P.x) * -P.dy + (y - P.y) * P.dx;
  const mid = A.at(q(L / 2));
  const [e0, e1] = EDGE_UP, ex = e1[0] - e0[0], ey = e1[1] - e0[1], el = Math.hypot(ex, ey);
  const footOnA = (P) => { const t = ((P.x - e0[0]) * ex + (P.y - e0[1]) * ey) / (el * el); return [e0[0] + ex * t, e0[1] + ey * t]; };
  const up = Math.sign(offOf(mid, ...footOnA(mid))) || 1;          // +1 when upstream is to the left
  const oA = Math.abs(offOf(mid, ...footOnA(mid)));                // ≈ 9.7 m
  let oF = 11.2, hF = 1.5;
  if (foot) {
    const os = [], AF = along(foot, ox, oz);
    for (let t = 60; t <= L - 60; t += 10) { const P = A.at(q(t)), F = AF.at(proj(foot, P.x, P.y).q);
      os.push(-up * offOf(P, F.x, F.y)); hF = F.h; }
    os.sort((a, b) => a - b); oF = os[os.length >> 1];
  }
  const hB = mid.h;                                                // the busway's half width as drawn
  const U = o => up * o;                                           // an offset toward upstream, as an offset to the left
  const dEdge = oF + hF + 0.3;                                     // the downstream edge, beyond the footway's parapet
  // One deck: no parapet between the busway and the third bus lane, nor on the footway's side facing it (the barrier
  // below stands between them). A segment's wall[0] is its left side.
  if (bus.wall) for (let k = 0; k < bus.N; k++) {
    const tk = tOf(bus.s[k]); if (tk < -2 || tk > L + 2) continue;
    bus.wall[up < 0 ? 0 : 1][k] = 0;
  }
  if (foot && foot.wall) for (let k = 0; k < foot.N; k++) {
    const pk = proj(bus, foot.xs[k], foot.ys[k]), tk = tOf(pk.q); if (tk < -2 || tk > L + 2) continue;
    const P = A.at(pk.q), F = along(foot, ox, oz).at(foot.s[k]);
    const toBus = (P.x - F.x) * -F.dy + (P.y - F.y) * F.dx;        // > 0: the busway lies to the footway's left
    foot.wall[toBus > 0 ? 0 : 1][k] = 0;
  }

  // Depth of the girder, road surface to soffit: the drop-in's depth leaves the published clearance under the middle
  // of the main span; haunched to 6.2 m over the piers; thin at the abutments, where the Riverside Expressway passes
  // under the North Quay end.
  const M = A.at(q(side + MAIN / 2));
  const dm = Math.max(1.8, Math.min(2.6, M.deck - (HAT + CLEAR)));
  const depth = t => {
    const inMain = t > PIERS[0] && t < PIERS[1];
    let d = inMain ? dm : DA + (dm - DA) * Math.min(1, Math.min(t, L - t) / side);
    for (const p of PIERS) { const x = Math.max(0, Math.abs(t - p) - 2); if (x < LH) d += (DP - d) * (1 - x / LH) ** 2; }
    return d;
  };

  // The deck slab across the whole width (bridges.js draws the busway and footway on it): its soffit and fascias.
  // Where the footway swings out from the bridge at its ends (down its ramps), the slab stops at the footway's inner
  // edge: carried on to its usual width it would stand as a low wall inside the footway, which drops below it there.
  const AF = foot ? along(foot, ox, oz) : null;
  const footOff = t => { const P = A.at(q(t)), F = AF.at(proj(foot, P.x, P.y).q); return -up * offOf(P, F.x, F.y); };
  const edgeAt = t => { if (!foot) return dEdge; const o = footOff(t); return o > oF + 0.5 ? Math.min(dEdge, o - hF - 0.05) : dEdge; };
  parts.push(...sweep(A, q(0), q(L), 3, (P, qq) => {
    const top = P.Y - 0.07, bot = P.Y - 1.5, e = edgeAt(tOf(qq));
    return [[U(oA), top], [U(oA), bot], [U(-e), bot], [U(-e), top]];
  }, CONCRETE, true));
  // The box under it, centred under the deck, with sloping webs.
  const cB = (oA - dEdge) / 2, tw = 6.8, bw = 5.6;
  parts.push(...sweep(A, q(0), q(L), 2, (P, qq) => {
    const d = Math.max(1.55, depth(tOf(qq))), top = P.Y - 1.45, bot = P.Y - d;
    return [[U(cB + tw), top], [U(cB + bw), bot], [U(cB - bw), bot], [U(cB - tw), top]];
  }, CONCRETE, true));
  parts.push(...sweep(A, q(0), q(L), 2, (P, qq) => {
    const bot = P.Y - Math.max(1.55, depth(tOf(qq))) - 0.02;
    return [[U(cB + bw + 0.02), bot + 0.2], [U(cB + bw + 0.02), bot], [U(cB - bw - 0.02), bot], [U(cB - bw - 0.02), bot + 0.2]];
  }, SOFFIT, true));
  // Joints at the ends of the drop-in span.
  for (const tj of [side + (MAIN - DROP) / 2, side + (MAIN + DROP) / 2]) {
    parts.push(...sweep(A, q(tj - 0.12), q(tj + 0.12), 1, P => {
      const d = depth(tj), top = P.Y - 1.45, bot = P.Y - d - 0.05;
      return [[U(cB + tw + 0.05), top], [U(cB + bw + 0.05), bot], [U(cB - bw - 0.05), bot], [U(cB - tw - 0.05), top]];
    }, JOINT, true));
  }

  // The deck beside the busway, a few centimetres under the drawn decks. Upstream: the cycleway, then the footpath to
  // a balustrade. Downstream: a third bus lane, a barrier, then footpath to the footway bridges.js draws.
  const sY = P => P.Y - 0.06;
  const cyc0 = hB, cyc1 = hB + 3.0, bal = oA - 0.35;
  parts.push(band(A, q(0), q(L), 4, U(cyc0), U(cyc1), sY, CYCLE));
  parts.push(band(A, q(0), q(L), 4, U(cyc1), U(bal), sY, PATH));
  const lane1 = -(hB + 3.4), bar0 = lane1, bar1 = lane1 - 0.45, fIn = -(oF - hF);
  parts.push(band(A, q(0), q(L), 4, U(-hB), U(lane1), sY, ASPHALT));
  if (fIn < bar1) parts.push(band(A, q(0), q(L), 4, U(bar1), U(fIn), sY, PATH));
  // Lines: the cycleway's dashed centre and the bus lane's edge.
  for (let t = 2; t < L - 2; t += 6) {
    parts.push(band(A, q(t), q(Math.min(L, t + 2.5)), 2.5, U((cyc0 + cyc1) / 2 - 0.05), U((cyc0 + cyc1) / 2 + 0.05), P => P.Y - 0.04, LINE));
  }
  parts.push(band(A, q(0), q(L), 4, U(lane1 + 0.25), U(lane1 + 0.12), P => P.Y - 0.04, LINE));
  // The barrier between the bus lane and the footpath (concrete, 1.1 m), and the upstream balustrade: a concrete
  // upstand with a steel rail on posts.
  // It runs only where the footway lies beside the bus lane: at the ends the footway turns off down its ramps, and a
  // barrier carried on straight would stand across them.
  let tb0 = 0, tb1 = L;
  if (foot) {
    const beside = t => Math.abs(footOff(t) - oF) < 1;
    const mid0 = L / 2;
    for (tb0 = mid0; tb0 > 0 && beside(tb0 - 1); tb0--);
    for (tb1 = mid0; tb1 < L && beside(tb1 + 1); tb1++);
  }
  if (tb1 - tb0 > 4) parts.push(...sweep(A, q(tb0), q(tb1), 4, P => [[U(bar0), P.Y + 1.1], [U(bar0), P.Y - 0.06], [U(bar1), P.Y - 0.06], [U(bar1), P.Y + 1.1]], CONCRETE));
  parts.push(...sweep(A, q(0), q(L), 4, P => [[U(bal), P.Y + 0.5], [U(bal), P.Y - 0.06], [U(oA), P.Y - 0.06], [U(oA), P.Y + 0.5]], CONCRETE));
  parts.push(...sweep(A, q(0), q(L), 4, P => [[U(bal + 0.1), P.Y + 1.35], [U(bal + 0.1), P.Y + 1.25], [U(bal + 0.2), P.Y + 1.25], [U(bal + 0.2), P.Y + 1.35]], RAIL));
  for (let t = 1; t < L; t += 2.5) {
    const P = A.at(q(t));
    parts.push(member(A.side(P, 1, U(bal + 0.15), P.Y + 0.5), A.side(P, 1, U(bal + 0.15), P.Y + 1.27), 0.03, 0.03, RAIL, 4));
  }

  // Piers: an oval wall under the box in the river, on a pile cap at the water.
  for (const tp of PIERS) {
    const P = A.at(q(tp)), c = A.side(P, 1, U(cB), 0), Pc = { ...P, wx: c[0], wz: c[2] };
    const top = P.Y - depth(tp) + 0.05, bed = groundY(P.x + (c[0] - P.wx), P.y + (c[2] - P.wz)) - 0.5;
    parts.push(pier(Pc, bed, top, 4.2, bw * 2 * 0.95, PIERC)); stand(c[0], c[2], P.dx, P.dy, 4.2, bw * 2 * 0.95, 20);
    const c0 = HAT - 1.2 + P.lift, c1 = HAT + 0.6 + P.lift;
    if (c1 > bed) parts.push(pier(Pc, Math.max(bed, c0), c1, 8, bw * 2 + 3, CAP));
  }

  // Lamp posts on both outer edges, every 26 m, staggered; 9 m with an arm over the deck.
  for (const [o, start] of [[oA - 0.2, 10], [-dEdge + 0.2, 23]]) {
    const inward = -Math.sign(o);
    for (let t = start; t < L - 5; t += 26) {
      const P = A.at(q(t)), foot0 = A.side(P, 1, U(o), P.Y + 0.5), top = A.side(P, 1, U(o), P.Y + 9);
      const tip = A.side(P, 1, U(o + inward * 1.6), P.Y + 9.2), head = A.side(P, 1, U(o + inward * 2.2), P.Y + 9.1);
      parts.push(member(foot0, top, 0.11, 0.08, POLE, 6), member(top, tip, 0.05, 0.05, POLE, 4), beam(tip, head, 0.32, 0.16, LAMP));
    }
  }

  // No generic piers under the bridge: across the whole deck from the river's edge on, and along the busway and the
  // footway at the North Quay end, where the Riverside Expressway passes under (its own piers stay).
  for (let t = -4; t <= L + 4; t += 4) {
    const P = A.at(q(t));
    if (t >= 48) { const c = A.side(P, 1, U(cB), 0); clear.push([c[0] + ox, c[2] + oz, (oA + dEdge) / 2 + 2]); }
    else for (const o of [0, -oF]) { const c = A.side(P, 1, U(o), 0); clear.push([c[0] + ox, c[2] + oz, (o ? hF : hB) + 1.5]); }
  }
  return { parts, clear };
}
