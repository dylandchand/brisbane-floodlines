// The Kurilpa Bridge (2009; Cox Rayner Architects and Arup, built by Baulderstone), drawn over the deck bridges.js
// lays along its OpenStreetMap line. Published (Wikipedia; Structurae; the Kurilpa Bridge case study after the
// designers' and builders' documentation): 470 m long, a "hybrid tensegrity" bridge, the world's largest; three
// parts, a 120 m concrete spiral ramp at Kurilpa Point (seven spans up to 20 m on blade piers, 1 in 20), the
// tensegrity bridge (spans 57, 128 and 45 m, tied down at the outer ends of the side spans) and the North Quay
// landing; two river piers flanking the channel, twisted concrete blades on pile caps; pairs of raking steel masts
// from the tops of the main piers with minor masts about coplanar with them, raked both along and across the deck,
// 20 masts in all, about 30 m tall; 16 flying struts (spars, 17–24 m long) held only by cables; 80 main cables and
// 252 tensegrity cables; a continuous canopy on a secondary tensegrity frame, with 84 photovoltaic panels; a 6.5 m
// clear deck; two viewing platforms and two rest areas.
// Measured here (the State's 2019 LiDAR point cloud, classes 1 and 17, along the OSM line): the river piers at about
// 175 m and 301 m along the line (pile caps 2.5–4.4 m AHD); mast tops 42–43 m AHD round the south pier and 45–47 m
// round the north one, 35–40 m between; the canopy 4–11 m over the deck, wider than it. Seen in the 2022 aerial photo:
// white masts and spars standing out 8–10 m each side, pale canopy panels, platforms beside both piers.
// A guess: which mast is where and its exact rake (the point cloud shows clusters, not single members), where the
// spars hang, every cable, the panels' size, tilt and which carry photovoltaics, the platforms' size, the pier
// shapes and every colour. Scenery: the flood model never sees it.
import { C, member, beam, slab, tris, pier, along } from "../bridgekit.js";
import { feet } from "./piers.js";

const WHITE = C("#e9e9e4"), SPAR = C("#dedfda"), CABLE = C("#8e969b"), PANEL = C("#d2d5d3"), PV = C("#4b5866");
const CONCRETE = C("#b3ad9f"), PALE = C("#c7c2b6"), GLASS = C("#a9c3cc"), DECK = C("#a59e8e");

export const match = names => names.has("Kurilpa Bridge");

const rng = seed => () => { seed |= 0; seed = seed + 0x6d2b79f5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed);
  t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };

// Arc length of the point on the segment nearest a local point.
function sOf(seg, x, y) {
  let best = Infinity, bs = 0;
  for (let k = 0; k < seg.xs.length - 1; k++) {
    const ax = seg.xs[k], ay = seg.ys[k], dx = seg.xs[k + 1] - ax, dy = seg.ys[k + 1] - ay, L2 = dx * dx + dy * dy || 1;
    const u = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / L2));
    const d = Math.hypot(ax + u * dx - x, ay + u * dy - y);
    if (d < best) { best = d; bs = seg.s[k] + u * Math.sqrt(L2); }
  }
  return bs;
}
// No generic piers along the stretch drawn here: circles round where bridges.js would put them (every 38 m from 19 m,
// moved up to 12 m off a road), kept clear of other decks' lines so their piers stand.
function clearAlong(seg, all, at, s0, s1, out) {
  for (let q = 19; q < seg.s.at(-1) - 6; q += 38) {
    if (q < s0 || q > s1) continue;
    const P = at(q);
    let r = 13;
    for (const g of all) {
      if (g === seg || g.xs === seg.xs) continue;
      for (let k = 0; k < g.xs.length; k++) r = Math.min(r, Math.hypot(g.xs[k] - P.x, g.ys[k] - P.y) - 0.5);
    }
    if (r >= 3) out.push([P.x, P.y, r]);
  }
}

export function build({ segs, all, ox, oz, hx, hz, groundY }) {
  const parts = [], clear = [], roofs = [];
  const stand = feet("kurilpa");
  const seg = segs.filter(g => g.wet.includes(true)).sort((a, b) => b.s.at(-1) - a.s.at(-1))[0];
  if (!seg) return { parts, clear };
  const { at, side, len } = along(seg, ox, oz);
  const T = (D, t, y) => side(D, -1, t, y);            // t > 0: upstream (north-west) of the line from Kurilpa Point
  const inside = (...pts) => pts.every(p => Math.abs(p[0]) <= hx && Math.abs(p[2]) <= hz);
  const put = (g, ...pts) => { if (inside(...pts)) parts.push(g); };
  const stick = (a, b, r0, r1, c, n) => put(member(a, b, r0, r1, c, n), a, b);
  const cable = (a, b, r = 0.035) => stick(a, b, r, r, CABLE, 3);
  const R = rng(20091004);

  // Where things stand, by place (local metres) so they hold if the line's length changes.
  const sP1 = sOf(seg, 170.3, 754.2), sP2 = sOf(seg, 289.4, 713.1);      // river piers (LiDAR pile caps)
  const sT0 = sOf(seg, 116.4, 772.8), sT1 = Math.min(len - 2, sP2 + 45);  // tie-downs: the spiral's end, the 45 m span
  clearAlong(seg, all, at, 0, sT1 + 4, clear);

  // ---- The spiral ramp at Kurilpa Point: six concrete blade piers between seven spans.
  const blade = (D, bed, top, across, thick, turn, c) => {
    const a = Math.atan2(D.dy, D.dx) + turn, ca = Math.cos(a), sa = Math.sin(a), u = across / 2, v = thick / 2;
    const ring = [[-v, -u], [v, -u], [v, u], [-v, u]].map(([p, q]) => [D.wx + p * ca - q * sa, D.wz + p * sa + q * ca]);
    return slab(ring, bed, top, c);
  };
  for (let k = 1; k < 7; k++) {
    const D = at(sT0 * k / 7), bed = groundY(D.x, D.y) - 0.5, top = D.Y - 1.4;
    if (top - bed > 1.5) { put(blade(D, bed, top, 2 * D.h + 1.4, 0.7, 0, PALE), [D.wx, top, D.wz]); stand(D.wx, D.wz, D.dx, D.dy, 0.7, 2 * D.h + 1.4); }
  }
  // Tie-downs at the outer ends of the side spans.
  for (const q of [sT0, sT1]) {
    const D = at(q), bed = groundY(D.x, D.y) - 0.5, top = D.Y - 1.4;
    if (top - bed > 1) { put(blade(D, bed, top, 2 * D.h + 2, 2.4, 0, CONCRETE), [D.wx, top, D.wz]); stand(D.wx, D.wz, D.dx, D.dy, 2.4, 2 * D.h + 2); }
  }

  // ---- The river piers: a pile cap at the water, a twisted blade, a head across the deck.
  const pierTop = [];
  for (const [q, cap] of [[sP1, 2.6], [sP2, 4.2]]) {
    const D = at(q), bed = groundY(D.x, D.y), top = D.Y - 1.4, capY = cap + D.lift;
    put(pier(D, bed, capY, 7, 12, CONCRETE, 16), [D.wx, top, D.wz]); stand(D.wx, D.wz, D.dx, D.dy, 7, 12, 16);
    const n = 12;
    for (let i = 0; i < n; i++) {
      const y0 = capY + (top - 1.2 - capY) * i / n, y1 = capY + (top - 1.2 - capY) * (i + 1) / n;
      put(blade(D, y0, y1 + 0.02, 6 + 3.2 * (i + 0.5) / n, 2.2, -0.28 + 0.56 * (i + 0.5) / n, CONCRETE), [D.wx, y1, D.wz]);
    }
    put(blade(D, top - 1.2, top, 2 * D.h + 5, 2.6, 0, CONCRETE), [D.wx, top, D.wz]);
    pierTop.push({ q, D, top });
  }

  // ---- Masts: at each river pier two pairs from the pier head, one raking back over the side span and one out over
  // the main span, leaning outward; tops at the measured heights (m AHD). Minor masts in pairs along the spans, from
  // under the deck edges, raking alternately.
  const tops = [];                                      // { q, sg, p } for the cables
  const mast = (base, q, sg, topT, topZ, r0, r1) => {
    const D = at(q), p = T(D, sg * (D.h + topT), topZ + D.lift);
    stick(base, p, r0, r1, WHITE, 8);
    tops.push({ q, sg, p });
  };
  const PRIMARY = [[sP1, [[-15, 42.4, 8.0], [14, 41.0, 6.8]]], [sP2, [[-14, 44.2, 6.6], [12, 46.6, 9.0]]]];
  for (const [q, set] of PRIMARY) {
    const B = at(q);
    for (const [ds, z, out] of set) for (const sg of [1, -1]) {
      const base = T(at(q + Math.sign(ds) * 1.2), sg * (B.h + 1.6), B.Y - 1.6);
      mast(base, q + ds + (sg > 0 ? 1.5 : -1.5), sg, out + (sg > 0 ? 1.2 : 0), z + (sg > 0 ? 0 : -1.2), 0.48, 0.2);
    }
  }
  const MINOR = [[sT0 + 17, 30.0], [sP1 + 37, 35.0], [sP1 + 58, 38.0], [sP1 + 78, 36.0], [sP1 + 96, 39.5], [sT1 - 11, 38.6]];
  MINOR.forEach(([q, z], i) => {
    for (const sg of [1, -1]) {
      const D = at(q), lean = ((i + (sg > 0 ? 0 : 1)) % 2 ? 1 : -1) * (5 + R() * 3);
      const base = T(D, sg * (D.h + 0.7), D.Y - 1.5);
      put(beam(T(D, sg * (D.h - 0.4), D.Y - 1.1), base, 0.35, 0.45, WHITE), base);   // outrigger from the edge beam
      mast(base, q + lean, sg, 5.5 + R() * 2.5, z - R() * 2, 0.36, 0.16);
    }
  });

  // ---- Flying struts: 16 spars beside the deck, cigar-shaped, held only by cables.
  const spars = [];
  const SPARS = [sT0 + 30, sP1 + 2, sP1 + 26, sP1 + 48, sP1 + 68, sP1 + 88, sP2 + 4, sP2 + 30];
  SPARS.forEach((q, i) => {
    for (const sg of [1, -1]) {
      const L = 17 + R() * 7, qa = q - L / 2, qb = q + L / 2, A = at(qa), B = at(qb);
      const outA = (i + (sg > 0 ? 0 : 1)) % 2 ? 7.5 : 5, outB = 12.5 - outA;
      const za = A.Y + 13 + R() * 6, zb = B.Y + 13 + R() * 6;
      const a = T(A, sg * (A.h + outA), za), b = T(B, sg * (B.h + outB), zb), m = a.map((v, k) => (v + b[k]) / 2);
      stick(a, m, 0.08, 0.3, SPAR, 6); stick(m, b, 0.3, 0.08, SPAR, 6);
      spars.push({ qa, qb, sg, a, b });
    }
  });

  // ---- Cables. Main stays: each mast top to the deck edge on its side, fanning both ways along the deck.
  const edge = (q, sg, up = 0.3) => { const D = at(Math.max(sT0, Math.min(sT1, q))); return T(D, sg * (D.h + 0.15), D.Y + up); };
  for (const { q, sg, p } of tops) {
    const big = PRIMARY.some(([qq]) => Math.abs(qq - q) < 20);
    const offs = big ? [-22, -14, -7, 7, 14, 22] : [-8, 0, 8];
    for (const d of offs) cable(p, edge(q + d, sg), big ? 0.045 : 0.035);
  }
  // Tensegrity cables: each spar end to the nearest two mast tops on its side and to the deck edge below it, and the
  // two spars of a pair tied across over the canopy.
  const nearTops = (q, sg, n) => tops.filter(t => t.sg === sg).sort((u, v) => Math.abs(u.q - q) - Math.abs(v.q - q)).slice(0, n);
  for (const sp of spars) {
    for (const [q, e] of [[sp.qa, sp.a], [sp.qb, sp.b]]) {
      for (const t of nearTops(q, sp.sg, 2)) cable(e, t.p, 0.03);
      cable(e, edge(q, sp.sg, 0.1), 0.03);
    }
  }
  for (let i = 0; i + 1 < spars.length; i += 2) cable(spars[i].b, spars[i + 1].a, 0.03);
  // Primary pairs tied across their tops.
  for (let i = 0; i + 1 < 8; i += 2) cable(tops[i].p, tops[i + 1].p, 0.04);

  // ---- The canopy: panels about the length of a deck slab (4.9 m) in two rows, each tilted its own way, on struts from
  // the deck edges; some are photovoltaic. From the tie-down at Kurilpa Point to the one at North Quay.
  for (let q = sT0 + 1.5; q + 4.9 <= sT1 - 1; q += 4.9) {
    { const D = at(q + 2.45), p = T(D, 0, D.Y + 4.6); roofs.push([p[0], p[2], D.h + 3, p[1]]); }
    for (const sg of [1, -1]) {
      const D0 = at(q + 0.2), D1 = at(q + 4.7), Dm = at(q + 2.45);
      const inner = 0.35 + R() * 0.3, outer = Dm.h + 2.6 + R() * 1.4, w = outer - inner, mid = sg * (inner + w / 2);
      const h = 4.8 + R() * 1.8, pitch = (R() - 0.5) * 1.0, roll = (R() - 0.5) * 0.3;
      const a = T(D0, mid, D0.Y + h - pitch), b = T(D1, mid, D1.Y + h + pitch);
      put(beam(a, b, w, 0.08, R() < 0.18 ? PV : PANEL, roll), a, b);
      // two struts from the deck edge up under the panel, splayed along the deck
      const foot = T(Dm, sg * (Dm.h + 0.1), Dm.Y + 0.9);
      for (const D of [D0, D1]) stick(foot, T(D, sg * (inner + w * 0.55), D.Y + h - 0.15), 0.06, 0.05, SPAR, 4);
      stick(T(Dm, sg * (Dm.h + 0.1), Dm.Y), foot, 0.08, 0.08, SPAR, 4);
    }
  }

  // ---- The two viewing platforms, beside the river piers on both sides, staggered: decks with a glass rail.
  const platform = (q0, q1, sg, out) => {
    const A = at(q0), B = at(q1), y = (A.Y + B.Y) / 2;
    const c = [T(A, sg * A.h, 0), T(B, sg * B.h, 0), T(B, sg * (B.h + out), 0), T(A, sg * (A.h + out), 0)];
    put(slab(c.map(p => [p[0], p[2]]), y - 0.55, y - 0.04, DECK), ...c);
    const g = [], r = [c[1], c[2], c[3], c[0]];
    for (let i = 0; i < 3; i++) {
      const [x0, , z0] = r[i], [x1, , z1] = r[i + 1];
      g.push(x0, y, z0, x1, y, z1, x1, y + 1.1, z1, x0, y, z0, x1, y + 1.1, z1, x0, y + 1.1, z0);
    }
    put(tris(g, GLASS), ...c);
  };
  for (const { q } of pierTop) { platform(q - 13, q - 1, 1, 4.5); platform(q + 1, q + 13, -1, 4.5); }

  return { parts, clear, roofs };
}
