// The Kangaroo Point Bridge (opened 15 December 2024; Blight Rayner and Dissing+Weitling, engineering WSP, built by
// Besix Watpac, from a Cox and Arup reference design), drawn over the two decks bridges.js lays along its OpenStreetMap
// ways: a cycleway on the upstream (south) side and a footway on the downstream side, which OSM also outlines as one
// cable-stayed bridge (way 1358506442). Published (Brisbane City Council's Kangaroo Point Bridge pages; WSP's project
// page; the Lord Mayor's release of 2023; InDaily, 29 Nov 2023; Wikipedia): about 460 m of steel deck (Wikipedia's
// infobox says 470) from the corner of Alice and Edward Streets to Scott Street, Kangaroo Point; a single mast on a pier
// in the river carrying a 183 m cable-stayed main span; the mast 95 m above the water and 83 m above the deck, of four
// legs ("a triangular steel structure made up of four legs", lower legs 23 m and upper legs 25 m) capped by a 25 m
// masthead, the "pyramidion", which houses 32 stay cables, the legs held by a cruciform tie (the 2021 design change);
// separate walking and cycling paths at least 6.8 m wide together; shade cover on the walking side with solar panels on
// it; shaded rest nodes and viewing platforms; Stilts, a restaurant raised above the deck on the approach to the city
// landing; a lift from the deck down to C.T. White Park at the Kangaroo Point end; support pylons turned 45°.
// From the OSM outline, read here: the mast stands at its round widening (25 m across) about 140 m out from the city
// bank, and the main span runs 185 m to a smaller widening near the Kangaroo Point bank (so the main span is the
// Kangaroo Point side, the back span the city side); a wedge north of the footway near the city end is the restaurant.
// Not published, so a guess: the legs' plan (a square ±8 m about the deck's middle at deck level, meeting under the
// pyramidion), the tie's height, the stays in one plane down the middle between the paths (20 over the main span, 12
// over the back span), the back-span and approach piers (twin diamond columns every 42 m or so), the shade canopy's
// form (a mono-pitch roof on posts along the footway's outer edge), the rest node's planters and rail, the restaurant's
// form (a glazed box on stilts 2.6 m above the deck), the lift's side and spot, and every colour (white mast, grey
// stays, pale concrete). The decks' heights are bridges.js's, not the bridge's measured profile. Scenery: the flood
// model never sees it.
import { C, HAT, member, beam, slab, tris, strip, pier, along } from "../bridgekit.js";
import { feet } from "./piers.js";

const WHITE = C("#ecebe6"), STAY = C("#9ba3a8"), CONCRETE = C("#b8b2a5"), DECK = C("#a8a293");
const CANOPY = C("#e8e6df"), SOLAR = C("#2b3542"), GLASS = C("#a6c0c9"), GREEN = C("#5d7a43"), PLANTER = C("#8f877a");
const ROOF = C("#dedad0");

// Plan points read off the OSM outline (local metres): the mast's round widening and the main span's far pier.
const MAST = [1624.6, 1010.3], KP_PIER = [1774.2, 900.6];
// The restaurant wedge north of the footway, from the outline: where it starts and ends along the footway.
const STILTS = [[1503, 1054.3], [1534.4, 1066.7]];

export const match = names => names.has("Kangaroo Point Bridge");

// A plain copy of a segment (its arrays may be typed or keyed objects), turned to run west to east.
function norm(g) {
  const N = g.N || g.xs.length, rev = g.xs[0] > g.xs[N - 1], len = g.s[N - 1];
  const o = { names: g.names, kind: g.kind, w: g.w, xs: [], ys: [], s: [], Y: [], deck: [], hw: [], wet: [], N };
  for (let k = 0; k < N; k++) {
    const j = rev ? N - 1 - k : k;
    o.xs.push(g.xs[j]); o.ys.push(g.ys[j]); o.s.push(rev ? len - g.s[j] : g.s[j]);
    o.Y.push(g.Y[j]); o.deck.push(g.deck[j]); o.hw.push(g.hw[j]); o.wet.push(!!g.wet[j]);
  }
  return o;
}
// Nearest point on a segment's line to a plan point: arc length q and distance d.
function nearest(g, x, y) {
  let best = { q: 0, d: Infinity };
  for (let k = 1; k < g.N; k++) {
    const ax = g.xs[k - 1], ay = g.ys[k - 1], bx = g.xs[k] - ax, by = g.ys[k] - ay, L2 = bx * bx + by * by || 1e-9;
    const t = Math.max(0, Math.min(1, ((x - ax) * bx + (y - ay) * by) / L2));
    const d = Math.hypot(ax + bx * t - x, ay + by * t - y);
    if (d < best.d) best = { q: g.s[k - 1] + (g.s[k] - g.s[k - 1]) * t, d };
  }
  return best;
}
// A world point u metres along and v across (v > 0 to the left of the line) from a walk point, at height y.
const pt = (P, u, v, y) => [P.wx + P.dx * u - P.dy * v, y, P.wz + P.dy * u + P.dx * v];

export function build({ segs, ox, oz, groundY }) {
  const parts = [], clear = [], roofs = [];
  const stand = feet("kangaroo point");
  const wet = segs.filter(g => g.wet.some(Boolean)).map(norm).sort((a, b) => b.s[b.N - 1] - a.s[a.N - 1]);
  if (!wet.length) return { parts, clear };
  const S0 = wet[0], S1 = wet[1] || null;
  const A0 = along(S0, ox, oz), A1 = S1 ? along(S1, ox, oz) : null;

  // The bridge's middle line: halfway between the two paths, at their mean deck, as wide as both together.
  const mid = { names: S0.names, kind: S0.kind, w: S0.w, xs: [], ys: [], s: [], Y: [], deck: [], hw: [], wet: [], N: S0.N };
  for (let k = 0; k < S0.N; k++) {
    let x = S0.xs[k], y = S0.ys[k], Y = S0.Y[k], dk = S0.deck[k], h = S0.hw[k];
    if (A1) {
      const n = nearest(S1, x, y);
      if (n.d < 8) { const Q = A1.at(n.q); x = (x + Q.x) / 2; y = (y + Q.y) / 2; Y = (Y + Q.Y) / 2; dk = (dk + Q.deck) / 2; h = n.d / 2 + (h + Q.h) / 2; }
    }
    const s = k ? mid.s[k - 1] + Math.hypot(x - mid.xs[k - 1], y - mid.ys[k - 1]) : 0;
    mid.xs.push(x); mid.ys.push(y); mid.s.push(s); mid.Y.push(Y); mid.deck.push(dk); mid.hw.push(h); mid.wet.push(S0.wet[k]);
  }
  const { at, side: W, len } = along(mid, ox, oz);
  // The footway is the northern path (the line runs west to east, so north is to its right, −1).
  const P0 = at(len / 2), fs = W(P0, 1, 1, 0)[2] > P0.wz ? -1 : 1;
  const foot = S1 && (S1.ys[S1.N >> 1] < S0.ys[S0.N >> 1]) ? { g: S1, A: A1 } : { g: S0, A: A0 };
  const other = foot.g === S0 ? A1 : A0;

  // No generic piers anywhere along it: its own are drawn here.
  for (let q = 0; q <= len; q += 20) { const P = at(q); clear.push([P.x, P.y, 14]); }
  clear.push([MAST[0], MAST[1], 30]);

  // The gap between the two paths, decked over (top and underside), where they run side by side.
  if (A1) {
    let top = [[], []], bot = [[], []];
    const flush = () => {
      if (top[0].length > 1) { parts.push(strip(top[0], top[1], DECK), strip(bot[0], bot[1], DECK)); }
      top = [[], []]; bot = [[], []];
    };
    for (let k = 0; k < S0.N; k++) {
      const P = A0.at(S0.s[k]), n = nearest(S1, P.x, P.y), Q = A1.at(n.q);
      const gap = n.d - P.h - Q.h;
      if (gap < 0.05 || gap > 3) { flush(); continue; }
      const ux = (Q.x - P.x) / n.d, uy = (Q.y - P.y) / n.d;
      const a = [P.x + ux * P.h - ox, P.y + uy * P.h - oz], b = [Q.x - ux * Q.h - ox, Q.y - uy * Q.h - oz];
      top[0].push([a[0], P.Y - 0.02, a[1]]); top[1].push([b[0], Q.Y - 0.02, b[1]]);
      bot[0].push([a[0], P.Y - 1.4, a[1]]); bot[1].push([b[0], Q.Y - 1.4, b[1]]);
    }
    flush();
  }

  // The mast's rest node: a round platform 25 m across the deck, on the mast pier, with a glass rail and planters.
  const qm = nearest(mid, MAST[0], MAST[1]).q, M = at(qm), deckM = M.Y - 0.03, RA = 12.5, RC = 13;
  const ring = [];
  for (let i = 0; i < 40; i++) { const th = i / 40 * Math.PI * 2; ring.push([Math.cos(th) * RA, Math.sin(th) * RC]); }
  parts.push(slab(ring.map(([u, v]) => { const p = pt(M, u, v, 0); return [p[0], p[2]]; }), deckM - 1.4, deckM, DECK));
  const rail = [];
  for (let i = 0; i < ring.length; i++) {
    const [u0, v0] = ring[i], [u1, v1] = ring[(i + 1) % ring.length];
    if (Math.abs(v0) < M.h + 0.6 || Math.abs(v1) < M.h + 0.6) continue;          // open where the paths run through
    const a = pt(M, u0, v0, deckM), b = pt(M, u1, v1, deckM);
    rail.push(...a, ...b, b[0], b[1] + 1.1, b[2], ...a, b[0], b[1] + 1.1, b[2], a[0], a[1] + 1.1, a[2]);
  }
  parts.push(tris(rail, GLASS));
  for (const v of [-10.3, 10.3]) {
    const box = (u0, u1, w, y0, y1, c) => parts.push(slab([pt(M, u0, v - w, 0), pt(M, u1, v - w, 0), pt(M, u1, v + w, 0), pt(M, u0, v + w, 0)].map(p => [p[0], p[2]]), y0, y1, c));
    box(-3, 3, 0.9, deckM, deckM + 0.7, PLANTER); box(-2.7, 2.7, 0.65, deckM + 0.7, deckM + 1.3, GREEN);
  }
  // The mast pier: an oval concrete pier from the bed to under the platform.
  parts.push(pier(M, groundY(M.x, M.y), deckM - 1.4, 16, 13, CONCRETE, 24)); stand(M.wx, M.wz, M.dx, M.dy, 16, 13, 24);

  // The mast: four white legs from a square ±8 m about the deck's middle, meeting under the pyramidion, which rises to
  // 95 m above the river; a cruciform tie between opposite legs.
  const yBase = deckM - 1.2, yHead = HAT + 70 + M.lift, yTop = HAT + 95 + M.lift;
  const leg = (su, sv, y) => {
    const t = (y - yBase) / (yHead - yBase), u = su * (8 + (1.7 - 8) * t), v = sv * (8.5 + (1.7 - 8.5) * t);
    return pt(M, u, v, y);
  };
  const corners = [[1, 1], [1, -1], [-1, -1], [-1, 1]];
  for (const [su, sv] of corners) {
    parts.push(member(leg(su, sv, yBase), leg(su, sv, yHead), 1.05, 0.75, WHITE, 8));
    // The pier's cradle: a concrete strut from the pier's shoulder out under each leg's foot.
    parts.push(member(pt(M, su * 4.5, sv * 3.5, deckM - 9), leg(su, sv, yBase), 1.1, 1.1, CONCRETE, 8));
  }
  const yTie = deckM + 19;
  parts.push(member(leg(1, 1, yTie), leg(-1, -1, yTie), 0.45, 0.45, WHITE, 6), member(leg(1, -1, yTie), leg(-1, 1, yTie), 0.45, 0.45, WHITE, 6));
  for (let i = 0; i < 4; i++) parts.push(member(leg(...corners[i], yHead - 0.6), leg(...corners[(i + 1) % 4], yHead - 0.6), 0.5, 0.5, WHITE, 6));
  // The pyramidion: a four-sided spire from the legs' head to the top.
  const pyr = [];
  const apex = pt(M, 0, 0, yTop), base = corners.map(([su, sv]) => pt(M, su * 2.1, sv * 2.1, yHead));
  for (let i = 0; i < 4; i++) pyr.push(...base[i], ...base[(i + 1) % 4], ...apex);
  pyr.push(...base[0], ...base[2], ...base[1], ...base[0], ...base[3], ...base[2]);
  parts.push(tris(pyr, WHITE));

  // The stays: 32 in one plane down the middle between the paths, from the pyramidion, 20 over the main span and 12
  // over the back span, the farthest highest.
  const qp = nearest(mid, KP_PIER[0], KP_PIER[1]).q;
  const lo = yHead + 3, hi = yTop - 5;
  for (let i = 0; i < 20; i++) {
    const D = at(qm + 20 + i * (qp - 8 - qm - 20) / 19);
    parts.push(member(pt(M, 0, 0, lo + i * (hi - lo) / 19), [D.wx, D.Y + 0.35, D.wz], 0.085, 0.085, STAY, 4));
  }
  for (let i = 0; i < 12; i++) {
    const q = qm - 18 - i * 10; if (q < 4) break;
    const D = at(q);
    parts.push(member(pt(M, 0, 0, lo + i * (hi - lo) / 11), [D.wx, D.Y + 0.35, D.wz], 0.085, 0.085, STAY, 4));
  }

  // Piers: the main span's far pier near the Kangaroo Point bank with a small viewing node on its upstream side, and
  // twin diamond columns (turned 45°) under a cap beam along the back span and the approaches.
  const twin = (q, col) => {
    const P = at(q), bed = groundY(P.x, P.y), capTop = P.Y - 1.4;
    if (capTop - bed < 3) return;
    const off = Math.max(1.2, P.h - 1.5);
    for (const sg of [1, -1]) {
      const c = pt(P, 0, sg * off, 0);
      parts.push(pier({ wx: c[0], wz: c[2], dx: P.dx, dy: P.dy }, bed, capTop - 1.2, col, col, CONCRETE, 4)); stand(c[0], c[2], P.dx, P.dy, col, col, 4);
    }
    parts.push(beam(pt(P, 0, P.h, capTop - 0.6), pt(P, 0, -P.h, capTop - 0.6), 2.2, 1.2, CONCRETE));
  };
  twin(qp, 3.4);
  for (const q of [qm - 42, qm - 84, qm - 126, 12, qp + 36, qp + 70]) if (q > 4 && q < len - 6) twin(q, 2.2);
  {
    const P = at(qp), node = [];
    for (let i = 0; i <= 12; i++) { const th = i / 12 * Math.PI; const p = pt(P, Math.cos(th) * 5, -fs * (P.h + Math.sin(th) * 4.5), 0); node.push([p[0], p[2]]); }
    parts.push(slab(node, P.Y - 1.2, P.Y - 0.03, DECK));
    const r = [];
    for (let i = 0; i < 12; i++) {
      const th0 = i / 12 * Math.PI, th1 = (i + 1) / 12 * Math.PI;
      const a = pt(P, Math.cos(th0) * 5, -fs * (P.h + Math.sin(th0) * 4.5), P.Y), b = pt(P, Math.cos(th1) * 5, -fs * (P.h + Math.sin(th1) * 4.5), P.Y);
      r.push(...a, ...b, b[0], b[1] + 1.1, b[2], ...a, b[0], b[1] + 1.1, b[2], a[0], a[1] + 1.1, a[2]);
    }
    parts.push(tris(r, GLASS));
  }

  // Stilts, the restaurant: a glazed box on stilts 2.6 m above the footway's deck, in the wedge north of it near the
  // city end, under a white roof that overhangs it.
  const F = foot.A, fq0 = nearest(foot.g, ...STILTS[0]).q, fq1 = nearest(foot.g, ...STILTS[1]).q;
  // The footway's outer side (away from the cycleway), as a sign across its own line.
  const fSide = (() => {
    if (!other) return fs;
    const P = F.at(len / 2), Q = other.at(nearest(other === A0 ? S0 : S1, P.x, P.y).q);
    return (Q.x - P.x) * -P.dy + (Q.y - P.y) * P.dx > 0 ? -1 : 1;
  })();
  const yF = F.at((fq0 + fq1) / 2).Y + 2.6;
  const wedge = u => 2 + 7 * Math.min(1, u / 0.75) * (u > 0.88 ? (1 - u) / 0.12 : 1);
  const foot0 = [], foot1 = [], roof0 = [], roof1 = [];
  for (let i = 0; i <= 10; i++) {
    const u = i / 10, P = F.at(fq0 + (fq1 - fq0) * u), e = P.h + 1.2;
    const a = pt(P, 0, fSide * e, 0), b = pt(P, 0, fSide * (e + wedge(u)), 0);
    foot0.push([a[0], a[2]]); foot1.push([b[0], b[2]]);
    const c = pt(P, 0, fSide * (e - 0.3), 0), d = pt(P, 0, fSide * (e + wedge(u) + 1), 0);
    roof0.push([c[0], c[2]]); roof1.push([d[0], d[2]]);
    if (i % 5 === 0) for (const p of [a, b]) parts.push(member([p[0], groundY(p[0] + ox, p[2] + oz) - 0.5, p[2]], [p[0], yF - 0.5, p[2]], 0.3, 0.3, WHITE, 8));
  }
  const ringOf = (r0, r1) => [...r0, ...r1.slice().reverse()];
  parts.push(slab(ringOf(foot0, foot1), yF - 0.5, yF, DECK));
  const inset = (r0, r1, d) => ringOf(r0.map((p, i) => [p[0] + (r1[i][0] - p[0]) * d, p[1] + (r1[i][1] - p[1]) * d]),
    r1.map((p, i) => [p[0] + (r0[i][0] - p[0]) * d, p[1] + (r0[i][1] - p[1]) * d]));
  parts.push(slab(inset(foot0, foot1, 0.06), yF, yF + 3.2, GLASS));
  parts.push(slab(ringOf(roof0, roof1), yF + 3.2, yF + 3.6, ROOF));

  // The shade over the footway: a mono-pitch roof on posts along its outer edge, solar panels on top, from end to end
  // but for the restaurant.
  const fl = foot.g.s[foot.g.N - 1];
  let under = [[], []], over = [[], []];
  const done = () => {
    if (under[0].length > 1) parts.push(strip(under[0], under[1], CANOPY), strip(over[0], over[1], SOLAR));
    under = [[], []]; over = [[], []];
  };
  for (let k = 0; k < foot.g.N; k++) {
    const q = foot.g.s[k];
    if (q < 6 || q > fl - 6 || (q > fq0 - 3 && q < fq1 + 3)) { done(); continue; }
    const P = F.at(q), o = pt(P, 0, fSide * (P.h + 0.5), 0), n = pt(P, 0, -fSide * (P.h - 0.1), 0);
    for (const g of [q, Math.min(fl - 6, q + 2.5)]) { const H = F.at(g), c = pt(H, 0, 0, 0); roofs.push([c[0], c[2], H.h + 0.9, H.Y + 3.1]); }
    under[0].push([o[0], P.Y + 3.7, o[2]]); under[1].push([n[0], P.Y + 3.1, n[2]]);
    over[0].push([o[0], P.Y + 3.78, o[2]]); over[1].push([n[0], P.Y + 3.18, n[2]]);
    if (k % 2 === 0) { const b = pt(P, 0, fSide * (P.h + 0.25), P.Y); parts.push(member(b, [b[0], P.Y + 3.7, b[2]], 0.1, 0.1, WHITE, 6)); }
  }
  done();

  // The lift down to C.T. White Park, at the Kangaroo Point end on the downstream side: a glass shaft in a white frame.
  {
    const P = at(Math.min(len - 8, qp + 45)), bed = groundY(P.x, P.y), y1 = P.Y + 3.4, v = fs * (P.h + 2.6);
    if (P.Y - bed > 3) {
      const sq = [[-1.6, -1.6], [1.6, -1.6], [1.6, 1.6], [-1.6, 1.6]].map(([a, b]) => { const p = pt(P, a, v + b, 0); return [p[0], p[2]]; });
      parts.push(slab(sq, bed, y1, GLASS)); { const m = pt(P, 0, v, 0); stand(m[0], m[2], P.dx, P.dy, 3.5, 3.5); }
      for (const [a, b] of [[-1.7, -1.7], [1.7, -1.7], [1.7, 1.7], [-1.7, 1.7]]) parts.push(member(pt(P, a, v + b, bed), pt(P, a, v + b, y1 + 0.3), 0.14, 0.14, WHITE, 4));
      parts.push(slab([[-2, -2], [2, -2], [2, 2], [-2, 2]].map(([a, b]) => { const p = pt(P, a, v + b, 0); return [p[0], p[2]]; }), y1, y1 + 0.35, WHITE));
      const link = [[-1.3, 0], [1.3, 0], [1.3, v], [-1.3, v]].map(([a, b]) => { const p = pt(P, a, b, 0); return [p[0], p[2]]; });
      parts.push(slab(link, P.Y - 0.6, P.Y - 0.04, DECK));
    }
  }
  return { parts, clear, roofs };
}
