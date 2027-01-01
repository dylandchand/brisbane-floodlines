// The Port Office Hotel, 40 Edward Street at the corner of Margaret Street, 1876, James Cowlishaw (Queensland Heritage
// Register 600098; en.wikipedia.org/wiki/Port_Office_Hotel): two storeys of cream render with quoins, a corrugated iron
// awning on dark posts over both footpaths with pale scalloped valances, and above it a dark verandah closed in with
// louvres under a hipped iron roof. It stood in the flood of January 2011. By eye from Wikimedia Commons "Port Office
// Hotel Edward St and Margaret St Brisbane P1410737" and "P1410741", "BrisbanePortOfficeHotel", "Flooded Edward and
// Margaret Streets looking towards the Port Office Hotel" and "Looking down the flooded Margaret Street looking towards
// Edward Street and the Port Office Hotel". Heights: 2019 LiDAR, roof 8–10.5 m, the buildings behind 13–14 m; the storeys
// are shared out from the photographs. The order of the ground-floor doors and windows is partly a guess, as the awning's
// shade and parked cars hide some.
import { C } from "./kit.js";

const CREAM = C("#d2c2a0"), QUOIN = C("#e0d3b4"), BLACK = C("#25292c"), SLAT = C("#50575b"), PANEL = C("#aeaca1"), LACE = C("#b7b4aa"), TIN = C("#7489a2"), WHITE = C("#e9e6dc"), STONE = C("#9a8a72");
export const posts = [];

export default function (K, { ring, shops }) {
  const [V0, V1, V2, V3, V4, V5, V6, , V8] = ring, mid = [382, -62];
  const wall = K.render(CREAM), quoin = K.render(QUOIN), black = K.plain(BLACK), slat = K.plain(SLAT), panel = K.plain(PANEL), lace = K.plain(LACE), white = K.plain(WHITE), stone = K.stone(STONE), tin = K.roofed(TIN, false);
  const Y = { fl: 0.1, gut: 3.5, aw: 4.6, deck: 4.75, rail: 5.85, head: 7.65, eave: 7.95, ridge: 10.4 }, out = 3.05, path = [V8, V0, V1, V2], open = { open: true };
  const E = K.front(V1, V2, mid), M = K.front(V8, V0, mid), Co = K.front(V0, V1, mid);

  // ---- Ground floor: cream walls, quoin strips between the bays, doors and windows ----
  const door = (s, w = 1.35) => ({ s, w, y0: Y.fl - 0.2, y1: 3.0, back: 0.25, frame: black, bars: [[0.5], [0.76]] }), win = (s, w = 1.15, y0 = 1.05, y1 = 2.95) => ({ s, w, y0, y1, back: 0.2, frame: black, bars: [[0.5], [0.5]], sill: stone });
  const ground = (F, holes, strips) => {
    F.wall([0, F.L, -1.2, Y.deck], holes, wall);
    for (const [a, b] of strips) for (let y = 0.35; y < 3.9; y += 0.42) F.box(a, b, y, y + 0.38, quoin, 0, 0.05, { run: K.fine });
    let s = 0; for (const h of [...holes.filter(h => h.y0 < 0.2).sort((a, b) => a.s - b.s), { s: F.L + 1, w: 2 }]) { const e = h.s - h.w / 2; F.box(s, e, -1.2, 0.32, K.plain(C("#4a4540")), 0, 0.06); s = h.s + h.w / 2; }
  };
  const bay = (F, k) => F.L / k, be = bay(E, 5), bm = bay(M, 6);
  ground(E, [door(be * 0.5), win(be * 1.5), door(be * 2.5), door(be * 3.5), win(be * 4.5)], [0, 1, 2, 3, 4, 5].map(i => [Math.max(0, be * i - 0.32), Math.min(E.L, be * i + 0.32)]));
  ground(M, [win(bm * 0.5), win(bm * 1.5), door(bm * 2.5, 1.2), win(bm * 3.28, 0.75, 1.9, 2.95), win(bm * 3.78, 0.75, 1.9, 2.95), win(bm * 4.5), win(bm * 5.4)], [0, 1, 2, 3, 4, 5, 6].map(i => [Math.max(0, bm * i - 0.3), Math.min(M.L, bm * i + 0.3)]));
  ground(Co, [door(Co.L / 2, 1.7)], [[0, 0.5], [Co.L - 0.5, Co.L]]);

  // ---- The awning over the footpath: iron falling to a gutter, lined below, on posts with valances ----
  K.around(path, [[out, Y.gut + 0.12], [0.02, Y.aw]], K.plain(TIN), open); K.around(path, [[out, Y.gut + 0.14], [out + 0.09, Y.gut + 0.14], [out + 0.09, Y.gut - 0.02], [out, Y.gut - 0.02]], black, open); K.around(path, [[0.02, Y.aw - 0.14], [out, Y.gut]], K.plain(C("#c9c6bb")), open);
  posts.length = 0;
  const stand = (x, z) => { posts.push([x, z, 0.1]); K.post(x, z, 0.065, 0.065, -1.2, Y.gut, black, { sides: 6 }); };
  const valance = (F, a, b) => { const m = (a + b) / 2, w = (b - a) / 2, pts = [[a, Y.gut + 0.02], [b, Y.gut + 0.02]]; for (let i = 0; i <= 8; i++) { const t = 1 - i / 4; pts.push([m + w * t, Y.gut - 0.24 - 0.46 * t * t]); }
    F.flat(pts, out - 0.04, lace); K.quad(F.at(a, Y.gut, out - 0.06), F.at(b, Y.gut, out - 0.06), F.at(b, Y.gut - 0.24, out - 0.06), F.at(a, Y.gut - 0.24, out - 0.06), [-F.n[0], 0, -F.n[1]], lace);
    for (let i = 0; i < 8; i++) { const t0 = 1 - i / 4, t1 = 1 - (i + 1) / 4, y = t => Y.gut - 0.24 - 0.46 * t * t; K.quad(F.at(m + w * t0, y(t0) - 0.04, out - 0.02), F.at(m + w * t1, y(t1) - 0.04, out - 0.02), F.at(m + w * t1, y(t1), out - 0.02), F.at(m + w * t0, y(t0), out - 0.02), [F.n[0], 0, F.n[1]], white, K.fine); } };
  // The outer line of the posts runs a little past each front's ends, to where the fronts' outer lines meet.
  const far = (F, corner) => { const near = Math.hypot(F.xz(0)[0] - corner[0], F.xz(0)[1] - corner[1]) < 1; return near ? 0 : 1; }, tan = (a, b) => { const d = a.n[0] * b.n[0] + a.n[1] * b.n[1]; return Math.sqrt(Math.max(0, (1 - d) / (1 + d))); };
  const run = (F, k, end0, end1) => { const a = -end0 * out, b = F.L + end1 * out; for (let i = 0; i <= k; i++) { const s = a + 0.05 + (b - a - 0.1) * i / k; if (!(i === 0 && end0) || F === Co) stand(...F.xz(s, out - 0.08)); if (i < k) valance(F, a + 0.05 + (b - a - 0.1) * i / k, a + 0.05 + (b - a - 0.1) * (i + 1) / k); } };
  const tE = tan(E, Co), tM = tan(M, Co); run(Co, 2, far(Co, V0) ? tE : tM, far(Co, V0) ? tM : tE);
  { const c = far(E, V1); run(E, 5, c ? 0 : tE, c ? tE : 0); } { const c = far(M, V0); run(M, 6, c ? 0 : tM, c ? tM : 0); }

  // ---- The verandah above: pale panels below a rail, louvres over glass between dark posts ----
  const upper = (F, k, n) => { const w = F.L / k;
    F.rect(0, F.L, Y.aw - 0.1, Y.eave, -0.35, black); F.box(0, F.L, Y.deck - 0.2, Y.deck + 0.06, black, -0.3, 0.08); F.box(0, F.L, Y.rail, Y.rail + 0.1, black, -0.05, 0.08); F.box(0, F.L, Y.rail + 0.3, Y.rail + 0.35, slat, 0.02, 0.08, { run: K.fine }); F.box(0, F.L, Y.head, Y.eave, black, -0.3, 0.06);
    for (let i = 0; i <= k; i++) F.box(Math.max(0, w * i - 0.07), Math.min(F.L, w * i + 0.07), Y.deck, Y.head, black, -0.3, 0.1);
    for (let i = 0; i < k; i++) { const a = w * i + 0.12, b = w * (i + 1) - 0.12; F.glass(a, b, Y.rail + 0.1, Y.head, -0.12, { home: true }); for (let y = Y.rail + 0.16; y < Y.head - 0.04; y += K.low ? 0.26 : 0.13) F.rect(a, b, y, y + (K.low ? 0.15 : 0.075), 0, slat, K.fine);
      for (let j = 0; j < n; j++) { const p = a + (b - a) * j / n + 0.06, q = a + (b - a) * (j + 1) / n - 0.06; F.rect(p, q, Y.deck + 0.2, Y.rail - 0.1, 0.03, panel); if (j) F.box(p - 0.09, p - 0.03, Y.rail + 0.1, Y.head, black, -0.05, 0.03, { run: K.fine, top: false, bottom: false }); } } };
  upper(E, 5, 3); upper(M, 6, 2);
  F_corner(Co);
  function F_corner(F) { const L = F.L; F.rect(0, L, Y.aw - 0.1, Y.eave, -0.2, black); F.glass(0.1, L - 0.1, Y.rail + 0.35, Y.head, -0.08, { home: true }); F.box(0, L, Y.head, Y.eave, black, -0.2, 0.06); F.box(0.05, L - 0.05, Y.deck + 0.05, Y.rail + 0.22, black, -0.1, 0.16); F.text("PORT OFFICE HOTEL", L / 2, Y.deck + 0.42, 0.25, white, { o: 0.18, gap: 0.2 }); for (const s of [0, L]) F.box(s - 0.07, s + 0.07, Y.deck, Y.head, black, -0.1, 0.12); }

  // ---- The roof: hipped round the corner, two wings 10 m deep ----
  const inn = F => [-F.n[0], -F.n[1]], cut = (p, d, q, e) => { const k = d[0] * e[1] - d[1] * e[0], t = ((q[0] - p[0]) * e[1] - (q[1] - p[1]) * e[0]) / k; return [p[0] + d[0] * t, p[1] + d[1] * t]; };
  const off = (p, F, d) => [p[0] + inn(F)[0] * d, p[1] + inn(F)[1] * d], meet = d => cut(off(V8, M, d), M.r, off(V2, E, d), E.r), h = (p, y) => [p[0], K.ground + y, p[1]], up = [0, 1, 0], ov = -0.4, q4 = (a, b, c, d, y0, y1) => K.quad(h(a, y0), h(b, y0), h(c, y1), h(d, y1), up, tin, K.roof);
  K.around(path, [[0, Y.eave - 0.02], [0.42, Y.eave], [0.42, Y.eave + 0.14], [0, Y.eave + 0.16]], black, open);
  const r5 = meet(5), r10 = meet(10), e0 = cut(off(V0, Co, ov), Co.r, off(V8, M, ov), M.r), e1 = cut(off(V1, Co, ov), Co.r, off(V2, E, ov), E.r), ey = Y.eave + 0.1;
  q4(off(V8, M, ov), e0, r5, off(V8, M, 5), ey, Y.ridge); q4(e1, off(V2, E, ov), off(V2, E, 5), r5, ey, Y.ridge); q4(e0, e1, r5, r5, ey, Y.ridge);
  q4(off(V8, M, 10), r10, r5, off(V8, M, 5), ey, Y.ridge); q4(r10, off(V2, E, 10), off(V2, E, 5), r5, ey, Y.ridge);
  // The two wings' ends, and the plain walls behind.
  const ends = [[V8, M, M.r], [V2, E, E.r]]; for (const [V, F, r] of ends) { const s = Math.sign((V[0] - mid[0]) * r[0] + (V[1] - mid[1]) * r[1]), H = [r[0] * s, 0, r[1] * s], a = off(V, F, 0), b = off(V, F, 10), m = off(V, F, 5); K.quad(h(a, -1.2), h(b, -1.2), h(b, ey), h(a, ey), H, wall); K.quad(h(a, ey), h(b, ey), h(m, Y.ridge), h(m, Y.ridge), H, wall); }
  const plain = K.roofed(C("#a9a59b")), mass = (p, y0, y1, col = CREAM) => { K.walls(p, y0, y1, K.grid("punched", col, { storey: 3.4, from: 1, top: y1, bay: 3.4, ww: 0.3, wh: 0.36 })); K.roofAt(p, y1 - 0.02, plain); };
  const P = (u, v) => [V4[0] - 0.751 * u - 0.660 * v, V4[1] + 0.660 * u - 0.751 * v];
  mass([P(6, 0.1), P(25.1, 0.1), P(25.3, 6.4), P(6, 6.4)], -1.2, 13.8); mass([P(18.5, 6.4), P(25.3, 6.4), P(25.5, 19), P(18.5, 19)], -1.2, 12.3); mass([P(5.5, 6.4), P(18.5, 6.4), P(18.5, 13.5), P(9.5, 13.5)], -1.2, 8);
  // The passage door beside Smellie's: a dark glazed front under a flat white canopy.
  { const F = K.front(V3, V4, mid); F.wall([0, F.L, -1.2, 8.2], [{ s: F.L / 2, w: 3.6, y0: -0.2, y1: 3.0, back: 0.4, frame: black, bars: [[0.25, 0.5, 0.75], [0.75]] }, { s: F.L / 2, w: 2.6, y0: 4.9, y1: 6.9, back: 0.25, frame: black, bars: [[0.33, 0.67], []] }], wall); F.box(0.3, F.L - 0.1, 3.4, 3.62, white, 0.02, 2.6); F.box(0, F.L, 8.2, 8.4, quoin, -0.3, 0.06, { back: true }); K.roofAt([V3, V4, P(6, 0.1), P(6, 6.2)], 8.1, plain); K.walls([V3, V4, P(6, 0.1), P(6, 6.2)], 7, 8.2, wall, e => e === 0); }
  void V5; void V6; void shops;
}
