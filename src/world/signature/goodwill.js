// The Goodwill Bridge (2001; Cox Rayner Architects with Arup, built by John Holland), drawn over the deck bridges.js
// lays along its OpenStreetMap line. Published (Wikipedia; Structurae; Built Works): a pedestrian and cycle bridge
// 450 m long, 6.5 m wide, from South Bank by the Maritime Museum to Gardens Point; three segments in plan, the middle
// one straight; a "tilted double-arch", a steel half-through arch over the navigation channel, 102 m long, 10 m wide
// and 15 m high, 360 t, floated up the river on barges and lifted in whole; its far end rests on a pavilion in the
// middle of the river, which carries a steel mast and a cable-stayed (fan) span toward the city; 11.4–12.7 m clear
// over high water; four rest platforms and a pavilion viewing platform, seating bays outspanning the deck; a concrete
// deck with coloured bands.
// Measured here (the State's 2019 LiDAR point cloud along the OSM line, which runs about 2 m south-east of the real
// deck's middle): the arch's top 28.1 m AHD at about 200 m along the line, crossing the deck about 50 m either side
// and springing below it on a pier at the South Bank bank and on the pavilion; its two ribs about 10 m apart at the
// deck, leaning north-west (upstream) to meet near the crown; the pavilion 255–280 m along, a lower platform about
// 4.5 m AHD under the deck and a deck-level platform on the upstream side; the mast rising from the downstream side of
// the lower platform, leaning across the deck to 33.7 m AHD, a stay down to the upstream platform; river piers every
// 20 m from the pavilion to Gardens Point; a shade roof about 4–4.5 m over the deck along most of it, seating bays
// about 300 m and 340 m along. Seen in the 2022 aerial photo: a white arch with lattice bracing between its ribs, a
// reddish deck, pale blue-grey roof panels on posts.
// A guess: the arch's exact curve below the deck, the rib and lacing sections, the hangers, the cross girders and
// ties, the number and angle of the fan stays, the pier shapes, the shade roof's panels, the platforms' outlines and
// every colour. Scenery: the flood model never sees it.
import { C, member, beam, slab, tris, strip, pier, along } from "../bridgekit.js";
import { feet } from "./piers.js";

const WHITE = C("#ecedea"), CABLE = C("#8f979c"), ROOF = C("#b8c3ca"), DECK = C("#b48d82"), PALE = C("#d4d2ca");
const CONCRETE = C("#b3ad9f"), GLASS = C("#a9c3cc"), TIMBER = C("#8f7d68"), STEEL = C("#9aa1a5");

export const match = names => names.has("Goodwill Bridge");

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
// No generic piers along the stretch drawn here (see kurilpa.js): circles round where bridges.js would put them.
function clearAlong(seg, all, at, s0, s1, out) {
  const kept = [];                                     // where a generic pier still stands (another deck too near)
  for (let q = 19; q < seg.s.at(-1) - 6; q += 38) {
    if (q < s0 || q > s1) continue;
    const P = at(q);
    let r = 13;
    for (const g of all) {
      if (g === seg || g.xs === seg.xs) continue;
      for (let k = 0; k < g.xs.length; k++) r = Math.min(r, Math.hypot(g.xs[k] - P.x, g.ys[k] - P.y) - 0.5);
    }
    if (r >= 3) out.push([P.x, P.y, r]); else kept.push(q);
  }
  return kept;
}

export function build({ segs, all, ox, oz, hx, hz, groundY }) {
  const parts = [], clear = [], roofs = [];
  const foot = feet("goodwill");
  const seg = segs.filter(g => g.wet.includes(true)).sort((a, b) => b.s.at(-1) - a.s.at(-1))[0];
  if (!seg) return { parts, clear };
  const { at, side, len } = along(seg, ox, oz);
  const T = (D, t, y) => side(D, -1, t, y);            // t > 0: upstream (north-west) of the line from South Bank
  const inside = (...pts) => pts.every(p => Math.abs(p[0]) <= hx && Math.abs(p[2]) <= hz);
  const put = (g, ...pts) => { if (inside(...pts)) parts.push(g); };
  const stick = (a, b, r0, r1, c, n) => put(member(a, b, r0, r1, c, n), a, b);
  const shifted = (D, t) => { const p = T(D, t, 0); return { ...D, wx: p[0], wz: p[2] }; };
  const rail = (pts, y, c = GLASS) => {                 // a glass balustrade 1.1 m high along world [x, z] points
    const g = [];
    for (let i = 0; i + 1 < pts.length; i++) {
      const [x0, z0] = pts[i], [x1, z1] = pts[i + 1];
      g.push(x0, y, z0, x1, y, z1, x1, y + 1.1, z1, x0, y, z0, x1, y + 1.1, z1, x0, y + 1.1, z0);
    }
    return tris(g, c);
  };

  // Where things stand, by place (local metres) so they hold if the line's length changes.
  const sA = sOf(seg, 1083.8, 2005.6) + 1;             // the arch's crown
  const sPav = sOf(seg, 1118.2, 1949.3);               // the pavilion
  const sR0 = sOf(seg, 1134.4, 1922.9);                // the first river pier toward Gardens Point
  const generic = clearAlong(seg, all, at, 120, len, clear);

  // ---- The deck's colour: the reddish concrete of the 2022 photo, laid just over the ribbon.
  {
    const L = [], Rr = [];
    for (let k = 0; k < seg.xs.length; k++) {
      const D = at(seg.s[k]); if (!inside([D.wx, 0, D.wz])) continue;
      L.push(T(D, D.h - 0.05, D.Y + 0.06)); Rr.push(T(D, -D.h + 0.05, D.Y + 0.06));
    }
    if (L.length > 1) parts.push(strip(L, Rr, DECK));
  }

  // ---- The arch: two white ribs, 10 m apart where they cross the deck, leaning upstream to meet near the crown, laced
  // together, springing below the deck on a pier by the South Bank bank and on the pavilion. Heights m AHD.
  const R = 110, zTop = 27.6, zDeck = 15.6;
  const zArch = d => {
    const a = Math.abs(d);
    if (a <= 50) return zTop - (R - Math.sqrt(R * R - a * a));
    const u = a - 50, z50 = zTop - (R - Math.sqrt(R * R - 2500));
    return z50 - 0.51 * u - 0.041 * u * u;
  };
  const rise = d => Math.max(0, Math.min(1, (zArch(d) - zDeck) / (zTop - zDeck)));
  const FOOT = [-5.0, 5.2], CROWN = [0.4, 1.6];        // rib offsets (m) at the deck and at the crown
  const ribT = (d, i) => FOOT[i] + (CROWN[i] - FOOT[i]) * rise(d);
  const rib = (d, i) => { const D = at(sA + d); return T(D, ribT(d, i), zArch(d) + D.lift); };
  for (const i of [0, 1]) {
    let prev = null;
    for (let d = -61; d <= 61.001; d += 2.5) {
      const p = rib(d, i);
      if (prev) stick(prev, p, 0.45, 0.45, WHITE, 8);
      prev = p;
    }
  }
  // Lacing between the ribs above the deck: a zigzag, the lattice the photo shows from above.
  for (let d = -46; d < 46; d += 4) {
    stick(rib(d, 0), rib(d + 2, 1), 0.16, 0.16, WHITE, 6);
    stick(rib(d + 2, 1), rib(d + 4, 0), 0.16, 0.16, WHITE, 6);
  }
  // Under the deck in the arch: cross girders out to ties along both edges, the deck widened between them (the point
  // cloud's deck is about 11 m wide here), hangers from the ribs to the ties, a handrail along the outer edges.
  const ext = [[[], []], [[], []]];
  for (let d = -50; d <= 50.001; d += 5) {
    const D = at(sA + d), y = D.Y;
    put(beam(T(D, FOOT[0] - 0.3, y - 0.8), T(D, FOOT[1] + 0.3, y - 0.8), 0.35, 0.6, STEEL), T(D, 0, y));
    for (const i of [0, 1]) {
      const sg = Math.sign(FOOT[i]);
      ext[i][0].push(T(D, sg * D.h, y - 0.04)); ext[i][1].push(T(D, FOOT[i], y - 0.04));
      if (Math.abs(d) <= 46) stick(rib(d, i), T(D, FOOT[i], y - 0.3), 0.045, 0.045, CABLE, 4);
      if (d < 50) {
        const E = at(sA + d + 5);
        put(beam(T(D, FOOT[i], y - 0.5), T(E, FOOT[i], E.Y - 0.5), 0.6, 0.9, WHITE), T(D, 0, y));
        stick(T(D, FOOT[i], y + 1.1), T(E, FOOT[i], E.Y + 1.1), 0.05, 0.05, STEEL, 4);
      }
      stick(T(D, FOOT[i], y), T(D, FOOT[i], y + 1.1), 0.04, 0.04, STEEL, 4);
    }
  }
  for (const i of [0, 1]) if (ext[i][0].length > 1) put(strip(ext[i][0], ext[i][1], DECK), ...ext[i][0]);

  // The springing pier on the South Bank bank: a wall across under both ribs, and a column up to the deck.
  {
    const D = at(sA - 60), bed = groundY(D.x, D.y) - 1, spring = 5 + D.lift;
    const a = Math.atan2(D.dy, D.dx), ca = Math.cos(a), sa = Math.sin(a);
    const ring = [[-4, FOOT[0] - 1.4], [4, FOOT[0] - 1.4], [4, FOOT[1] + 1.4], [-4, FOOT[1] + 1.4]]
      .map(([u, t]) => [D.wx + u * ca + t * sa, D.wz + u * sa - t * ca]);
    put(slab(ring, bed, spring, CONCRETE), [D.wx, spring, D.wz]);
    { const m = (FOOT[0] + FOOT[1]) / 2; foot(D.wx + m * sa, D.wz - m * ca, D.dx, D.dy, 8, FOOT[1] - FOOT[0] + 2.8); }
    put(pier(D, spring, D.Y - 1.4, 3, 2.4, CONCRETE, 12), [D.wx, spring, D.wz]);
  }

  // ---- The pavilion: a lower platform about 4.5 m AHD on a broad pier, carrying the arch's north end, the deck on a
  // column, and the mast; a viewing platform at deck level on the upstream side.
  {
    const P = at(sPav), bed = groundY(P.x, P.y), low = 4.6 + P.lift;
    put(pier(shifted(P, -2), bed, low - 1, 18, 9, CONCRETE, 18), [P.wx, low, P.wz]); foot(shifted(P, -2).wx, shifted(P, -2).wz, P.dx, P.dy, 18, 9, 18);
    const ring = [[-12, -4], [0, -15], [12, -4], [13, 6], [3, 10], [-9, 7]].map(([u, t]) => { const p = T(at(sPav + u), t, 0); return [p[0], p[2]]; });
    put(slab(ring, low - 1, low, PALE), [P.wx, low, P.wz]);
    put(pier(P, low, P.Y - 1.4, 4, 2.4, CONCRETE, 12), [P.wx, low, P.wz]);
    // The viewing platform: from the deck's upstream edge out to about 10.5 m, on two columns, with a glass rail.
    const plat = [[3, P.h], [24, P.h], [20, 10.5], [7, 10.5]].map(([u, t]) => { const D = at(sPav + u); return T(D, t, D.Y); });
    const py = (at(sPav + 3).Y + at(sPav + 24).Y) / 2;
    put(slab(plat.map(p => [p[0], p[2]]), py - 0.6, py - 0.04, TIMBER), ...plat);
    put(rail([plat[1], plat[2], plat[3], plat[0]].map(p => [p[0], p[2]]), py), ...plat);
    for (const [u, t] of [[10, 8], [18, 8]]) {
      const D = at(sPav + u), c = T(D, t, 0);
      stick([c[0], groundY(D.x, D.y), c[2]], [c[0], py - 0.6, c[2]], 0.5, 0.5, CONCRETE, 10); foot(c[0], c[2], 1, 0, 1, 1, 10);
    }
    // The mast: from the downstream side of the lower platform, leaning across the deck to 33.7 m AHD, a stay down to
    // the viewing platform and a fan of stays to both deck edges over the span toward Gardens Point.
    const base = T(at(sPav - 1), -10, low), apex = T(at(sPav + 1), 3.8, 33.7 + P.lift);
    stick(base, apex, 0.6, 0.28, WHITE, 10);
    stick(apex, T(at(sPav + 8), 10, py + 1.1), 0.07, 0.07, CABLE, 4);
    for (const u of [12, 18, 24, 30]) for (const sg of [1, -1]) {
      const D = at(sPav + u);
      stick(apex, T(D, sg * (D.h + 0.1), D.Y + 0.2), 0.05, 0.05, CABLE, 4);
    }
  }

  // ---- River piers every 20 m from the pavilion to Gardens Point: two columns and a crosshead.
  for (let q = sR0; q < len - 4; q += 19.8) {
    const D = at(q), bed = groundY(D.x, D.y) - 0.5, head = D.Y - 1.4;
    if (head - bed < 3 || generic.some(g => Math.abs(g - q) < 8)) continue;
    const top = [D.wx, head, D.wz];
    put(beam(T(D, -(D.h + 1.8), head - 0.4), T(D, D.h + 1.8, head - 0.4), 1.2, 0.8, CONCRETE), top);
    for (const sg of [1, -1]) { const c = shifted(D, sg * (D.h + 1.0)); put(pier(c, bed, head - 0.8, 1.2, 1.2, CONCRETE, 12), top); foot(c.wx, c.wz, 1, 0, 1.2, 1.2, 12); }
  }

  // ---- Seating bays outspanning the deck on the upstream side.
  for (const q of [sR0 + 6, sR0 + 46]) {
    const A = at(q - 3), B = at(q + 3), y = (A.Y + B.Y) / 2;
    const c = [T(A, A.h, y), T(B, B.h, y), T(B, B.h + 2, y), T(A, A.h + 2, y)];
    put(slab(c.map(p => [p[0], p[2]]), y - 0.5, y - 0.04, DECK), ...c);
    put(rail([c[1], c[2], c[3], c[0]].map(p => [p[0], p[2]]), y), ...c);
  }

  // ---- The shade roof: panels in 3 m bays, sloping down from the downstream edge (4.5 m) to the upstream (4.0 m), on
  // posts along the downstream edge every 6 m. On the South Bank approach, under the arch, and from the pavilion on.
  const runs = [[80, sA - 64], [sA - 47, sA + 47], [sPav + 26, Math.min(len - 4, sR0 + 115)]];
  for (const [q0, q1] of runs) {
    let n = 0;
    for (let q = q0; q + 3 <= q1; q += 3, n++) {
      const D0 = at(q), D1 = at(q + 3);
      { const p = T(D0, 0, D0.Y + 4), o = T(D1, 0, 0); roofs.push([(p[0] + o[0]) / 2, (p[2] + o[2]) / 2, D0.h + 1.3, p[1]]); }
      const hi = D => T(D, -(D.h + 0.9), D.Y + 4.5), lo = D => T(D, D.h + 1.1, D.Y + 4.0);
      const a = hi(D0), b = lo(D0), c = lo(D1), d = hi(D1);
      put(tris([...a, ...b, ...c, ...a, ...c, ...d], ROOF), a, c);
      put(beam(a, d, 0.15, 0.25, WHITE), a, d);
      if (n % 2 === 0) stick(T(D0, -(D0.h + 0.2), D0.Y), T(D0, -(D0.h + 0.2), D0.Y + 4.42), 0.08, 0.08, WHITE, 6);
    }
  }
  return { parts, clear, roofs };
}
