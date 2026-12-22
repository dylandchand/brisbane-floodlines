// The Captain Cook Bridge (1972; Co-Ordinator General's Department, chief engineer Albert Contessa; built by
// Transfield), drawn under the decks bridges.js lays along its two OpenStreetMap carriageways ("Pacific Motorway" /
// "Riverside Expressway"). Published: 555 m long, main span 183 m, 12.7 m clear under the main span (Wikipedia;
// Structurae; the air draft MSQ lists); a multi-span precast prestressed concrete free-cantilever bridge with drop-in
// mid-spans, box and haunched girders (Structurae); anchor cantilevers carrying a suspended drop-in span on halving
// joints, a post-tensioned precast box girder (Austroads, ABC 2022); two separate bridges, one each way, each a box
// girder with three webs, four halving joints in all (Freyssinet, strengthening case study); four lanes each way
// (Wikipedia). The ends of the structure are OSM's outline of it (relation 7401799, 553 m end to end; Wikipedia's
// coordinates fall at its middle). Not published, so a guess: the side spans (taken as 86 + 100 m each side of the
// main span, symmetric, so a pier stands at each bank and two in the river), the drop-in's length (55 m), the girder
// depths (9 m over the river piers, easing over 64 m to the drop-in's depth, which is set by the published clearance
// under the main span's middle, 2–3 m), the boxes' widths (from the drawn decks, so the two boxes differ where OSM's
// carriageways do), the piers' shape (one tapered wall under each box, on a pile cap in the river), lamp posts every
// 36.6 m on the outer edges, and every colour (weathered concrete). The tile's south edge cuts the bridge before its
// fourth pier and the Kangaroo Point abutment. Scenery: the flood model never sees it.
import { C, HAT, tris, slab, beam, member, along } from "../bridgekit.js";
import { feet } from "./piers.js";

const CONCRETE = C("#b4b0a6"), SOFFIT = C("#a29e95"), PIERC = C("#a9a59b"), JOINT = C("#4b4a47");
const CAP = C("#8f8b82"), POLE = C("#8e959a"), LAMP = C("#d8d6cc");

// OSM's outline of the bridge (both carriageways): the middle of its north (Gardens Point) and south (Kangaroo
// Point) ends, local metres.
const N_END = [1140, 1738], S_END = [1456, 2194];
const LENGTH = 555, MAIN = 183, DROP = 55;
const PIERS = [86, 186, 369, 469];                       // metres from the north end (guess, symmetric)
const MAINP = [186, 369], BANKP = [86, 469];
const CLEAR = 12.7;                                      // under the main span, above HAT (published)
const DP = 9, LH = 64;                                   // depth over the river piers, haunch length (guess)

export const match = names => names.has("Pacific Motorway") || names.has("Riverside Expressway");

// Arc length of the point on a segment nearest (x, y), and how far it is.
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
// Distance along and across the axis from the north end to the south end.
const AX = S_END[0] - N_END[0], AY = S_END[1] - N_END[1], AL = Math.hypot(AX, AY);
const onAxis = (x, y) => { const vx = x - N_END[0], vy = y - N_END[1];
  return { t: (vx * AX + vy * AY) / AL, n: (-vx * AY + vy * AX) / AL }; };
// A carriageway of this bridge: a road whose run over the river starts and ends on the axis, crossing (not along).
function isMine(g) {
  if (g.kind !== "road") return false;
  const w = [...g.wet], w0 = w.indexOf(true), w1 = w.lastIndexOf(true);
  if (w0 < 0 || g.s[w1] - g.s[w0] < 150) return false;
  const a = onAxis(g.xs[w0], g.ys[w0]), b = onAxis(g.xs[w1], g.ys[w1]);
  return [a, b].every(p => Math.abs(p.n) < 25 && p.t > -40 && p.t < AL + 40) && Math.abs(b.t - a.t) > 140;
}

// A member of constant section along a segment between arc lengths q0 and q1, its four corners given per station by
// sec(P) → [[off, y] × 4] (TL, BL, BR, TR; off to the left of the line), cut at the tile's edge; faces: left, bottom,
// right, and the top unless `open`. End caps at both ends.
function sweep(A, q0, q1, step, sec, col, inside, open = false) {
  const lo = Math.min(q0, q1), hi = Math.max(q0, q1), qs = [];
  for (let q = lo; q < hi; q += step) qs.push(q);
  qs.push(hi);
  const runs = []; let run = [];
  for (let i = 0; i < qs.length; i++) {
    const P = A.at(qs[i]);
    if (inside(P)) {
      if (!run.length && i > 0) run.push(edgeAt(A, qs[i - 1], qs[i], inside));
      run.push(qs[i]);
    } else if (run.length) { run.push(edgeAt(A, qs[i - 1], qs[i], inside)); runs.push(run); run = []; }
  }
  if (run.length) runs.push(run);
  const parts = [];
  for (const r of runs) {
    if (r.length < 2) continue;
    const rows = [[], [], [], []];
    for (const q of r) { const P = A.at(q), c = sec(P, q); for (let j = 0; j < 4; j++) rows[j].push(A.side(P, 1, c[j][0], c[j][1])); }
    const pos = [], faces = open ? [[0, 1], [1, 2], [2, 3]] : [[0, 1], [1, 2], [2, 3], [3, 0]];
    for (const [a, b] of faces) for (let i = 0; i < r.length - 1; i++)
      pos.push(...rows[a][i], ...rows[b][i], ...rows[b][i + 1], ...rows[a][i], ...rows[b][i + 1], ...rows[a][i + 1]);
    for (const i of [0, r.length - 1]) pos.push(...rows[0][i], ...rows[1][i], ...rows[2][i], ...rows[0][i], ...rows[2][i], ...rows[3][i]);
    parts.push(tris(pos, col));
  }
  return parts;
}
// Where the line leaves the tile between two stations, by halving.
function edgeAt(A, qa, qb, inside) {
  let a = qa, b = qb; const ina = inside(A.at(qa));
  for (let i = 0; i < 20; i++) { const m = (a + b) / 2; if (inside(A.at(m)) === ina) a = m; else b = m; }
  return ina ? a : b;
}
// A tapered wall pier with chamfered corners: `a` m along the deck, `b0` across at the foot and `b1` at the top.
function wallPier(P, wx, wz, y0, y1, a, b0, b1, col) {
  const ring = b => { const ha = a / 2, hb = b / 2, ch = Math.min(ha, hb) * 0.45, r = [];
    for (const [u, v] of [[ha - ch, hb], [ha, hb - ch], [ha, -hb + ch], [ha - ch, -hb], [-ha + ch, -hb], [-ha, -hb + ch], [-ha, hb - ch], [-ha + ch, hb]])
      r.push([wx + P.dx * u - P.dy * v, wz + P.dy * u + P.dx * v]);
    return r; };
  const lo = ring(b0), hi = ring(b1), pos = [];
  for (let i = 0; i < 8; i++) { const j = (i + 1) % 8;
    pos.push(lo[i][0], y0, lo[i][1], lo[j][0], y0, lo[j][1], hi[j][0], y1, hi[j][1], lo[i][0], y0, lo[i][1], hi[j][0], y1, hi[j][1], hi[i][0], y1, hi[i][1]); }
  for (let i = 1; i < 7; i++) pos.push(hi[0][0], y1, hi[0][1], hi[i][0], y1, hi[i][1], hi[i + 1][0], y1, hi[i + 1][1]);
  return tris(pos, col);
}
const octagon = (P, wx, wz, a, b) => { const ha = a / 2, hb = b / 2, ch = Math.min(ha, hb) * 0.4, r = [];
  for (const [u, v] of [[ha - ch, hb], [ha, hb - ch], [ha, -hb + ch], [ha - ch, -hb], [-ha + ch, -hb], [-ha, -hb + ch], [-ha, hb - ch], [-ha + ch, hb]])
    r.push([wx + P.dx * u - P.dy * v, wz + P.dy * u + P.dx * v]);
  return r; };

export function build({ segs, all, ox, oz, hx, hz, groundY }) {
  const parts = [], clear = [];
  const foot = feet("captain cook");
  const mine = (all || segs).filter(isMine);
  if (!mine.length) return { parts, clear };
  const inside = P => Math.abs(P.x - ox) <= hx && Math.abs(P.y - oz) <= hz;
  const decks = mine.map(g => {
    const A = along(g, ox, oz), qN = proj(g, ...N_END).q, qS = proj(g, ...S_END).q;
    return { g, A, qN, dir: Math.sign(qS - qN) || 1 };
  });
  for (const D of decks) {
    const { A, qN, dir } = D, q = t => qN + dir * t;
    // The other carriageway's side: lamps stand on the outer edge.
    const mid = A.at(q(LENGTH / 2)), other = decks.find(E => E !== D);
    let outer = 1;
    if (other) { const o = other.A.at(proj(other.g, mid.x, mid.y).q); outer = -Math.sign(-(o.x - mid.x) * mid.dy + (o.y - mid.y) * mid.dx) || 1; }
    // Depth of the girder, road surface to soffit: the drop-in's depth leaves the published clearance under the
    // middle of the main span; haunched to 9 m over the river piers and a little over the bank piers.
    const M = A.at(q(PIERS[1] + MAIN / 2));
    const dm = Math.max(2.0, Math.min(3.0, M.deck - (HAT + CLEAR)));
    const depth = t => {
      let d = dm;
      for (const p of MAINP) { const x = Math.max(0, Math.abs(t - p) - 2.5); if (x < LH) d += (DP - dm) * (1 - x / LH) ** 2; }
      for (const p of BANKP) { const x = Math.abs(t - p); if (x < 20) d += 1.2 * (1 - x / 20) ** 2; }
      return d;
    };
    const tOf = qq => (qq - qN) * dir;
    const hw = A.at(q(LENGTH / 2)).h, tw = Math.max(1.8, hw * 0.62), bw = Math.max(1.4, hw * 0.5);
    // The box: three webs (the middle one hidden inside), sloping outer webs, its top tucked into the deck slab.
    parts.push(...sweep(A, q(0), q(LENGTH), 2, (P, qq) => {
      const d = depth(tOf(qq)), top = P.Y - 1.3, bot = P.Y - d;
      return [[tw, top], [bw, bot], [-bw, bot], [-tw, top]];
    }, CONCRETE, inside, true));
    // The soffit a shade darker: a skin just under the bottom flange.
    parts.push(...sweep(A, q(0), q(LENGTH), 2, (P, qq) => {
      const d = depth(tOf(qq)), bot = P.Y - d - 0.02;
      return [[bw + 0.02, bot + 0.3], [bw + 0.02, bot], [-bw - 0.02, bot], [-bw - 0.02, bot + 0.3]];
    }, SOFFIT, inside, true));
    // Halving joints at the ends of the drop-in span: a dark line round the box.
    for (const tj of [PIERS[1] + (MAIN - DROP) / 2, PIERS[1] + (MAIN + DROP) / 2]) {
      parts.push(...sweep(A, q(tj - 0.12), q(tj + 0.12), 1, P => {
        const d = depth(tj), top = P.Y - 1.3, bot = P.Y - d - 0.05;
        return [[tw + 0.05, top], [bw + 0.05, bot], [-bw - 0.05, bot], [-tw - 0.05, top]];
      }, JOINT, inside, true));
    }
    // Piers: a tapered wall under the box, standing on a pile cap where it is in the river.
    for (const tp of PIERS) {
      const P = A.at(q(tp));
      if (!inside(P)) continue;
      const main = MAINP.includes(tp), d = depth(tp), top = P.Y - d + 0.05, bed = groundY(P.x, P.y) - 0.5;
      const a = main ? 4.6 : 3.0, b1 = bw * 2 * 0.95, b0 = b1 * (main ? 0.82 : 0.9);
      parts.push(wallPier(P, P.wx, P.wz, bed, top, a, b0, b1, PIERC)); foot(P.wx, P.wz, P.dx, P.dy, a, b0);
      if (P.wet) {
        const c0 = HAT - 1.2 + P.lift, c1 = HAT + 0.7 + P.lift;
        if (c1 > bed) parts.push(slab(octagon(P, P.wx, P.wz, a + 4.5, b1 + 4), Math.max(bed, c0), c1, CAP));
      }
    }
    // Lamp posts on the outer edge, 12 m, an arm reaching over the outer lane.
    for (let t = 12; t < LENGTH - 5; t += 36.6) {
      const P = A.at(q(t));
      if (!inside(P)) continue;
      const foot = A.side(P, outer, P.h + 0.15, P.Y + 1.0), topP = A.side(P, outer, P.h + 0.15, P.Y + 12);
      const tip = A.side(P, outer, P.h - 2.2, P.Y + 12.3);
      parts.push(member(foot, topP, 0.13, 0.09, POLE, 6));
      parts.push(member(topP, tip, 0.06, 0.06, POLE, 4));
      const head = A.side(P, outer, P.h - 2.8, P.Y + 12.2);
      parts.push(beam(tip, head, 0.35, 0.18, LAMP));
    }
    // No generic piers under this carriageway: its piers are drawn here.
    for (let t = -4; t <= LENGTH + 4; t += 4) {
      const P = A.at(q(t));
      if (inside(P)) clear.push([P.x, P.y, P.h + 1.5]);
    }
  }
  return { parts, clear };
}
