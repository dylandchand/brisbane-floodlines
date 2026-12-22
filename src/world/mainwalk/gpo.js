// The General Post Office, 261 Queen Street, 1871–72 with its second wing of 1877–79, F. D. G. Stanley
// (en.wikipedia.org/wiki/General_Post_Office,_Brisbane): two long wings of sandstone with an arcade below and an open
// verandah of slender columns above, a pediment on each (a clock in the left one), and between them a tower over the
// way through to Elizabeth Street. By eye from Wikimedia Commons: "General Post Office, Queen Street, Brisbane,
// Queensland, 2020", "General Post Office tower, Brisbane, Queensland", "General Post Office central facade seen from
// Post Office Square, Brisbane", "General Post Office right wing seen from Post Office Square, Brisbane", "Brisbane
// GPO Queen St Brisbane DSCF3084" to "DSCF3089" and "P1010053". Heights: 2019 LiDAR, tower 16 m, wings 14–15 m, the
// later buildings behind 13–25 m; the lane through it is a gap in the mapped outline. Carving is reduced to plain
// blocks, the columns left of the clock are counted from a slanting view, and the Elizabeth Street side is a guess.
import { C } from "./kit.js";

const STONE = C("#cbb48e"), PALE = C("#d9c5a2"), BASE = C("#b9a07d"), SASH = C("#33372f"), IRON = C("#2c3431"), ROOF = C("#a3604f"), WHITE = C("#efece2"), DARK = C("#3a352c");

export default function (K, { ring, shops }) {
  const NE = ring[2], SW = ring[0], mid = [213, -455], F = K.front(SW, NE, mid), L = F.L;   // seen from the street: 0 is the Creek Street end
  const wall = K.stone(STONE), trim = K.render(PALE), base = K.stone(BASE), sash = K.plain(SASH), iron = K.plain(IRON), roof = K.roofed(ROOF), under = K.render(C("#a89c84")), shade = K.stone(C("#75684f")), gloom = K.render(C("#5f5545"));
  const st = 1.2, Y = { floor: st + 0.8, spring: 5.75, crown: 6.55, str: 7.0, bal: 7.95, cap: 11.75, eave: 12.5, top: 15 }, deep = 2.9;

  // One stretch of the two-storey verandah: arches [s, width, steps?], columns above [s, …], solid from a to b.
  const gallery = (G, a, b, arches, cols, { r0 = a, r1 = b, m0 = 0, m1 = 0 } = {}) => {
    const holes = arches.map(([s, w = 1.62, step]) => ({ s, w, y0: step ? st - 0.35 : Y.floor, y1: Y.spring + w / 2, rise: w / 2, back: 0.6, glass: false, jamb: K.stone(C("#a8946f")), hood: { q: trim, w: 0.2, out: 0.06, key: 0.12 } }));
    G.wall([[a, -1.5], [b, -1.5], [b, Y.str], [a, Y.str]], holes, wall);
    let s = a; for (const h of [...holes, { s: b + 1, w: 2, y0: 9 }]) {                      // plinth, and the band the arches spring from
      const e = h.s - h.w / 2; G.box(s, e, -1.5, Y.floor - 0.05, base, 0, 0.1); if (e - s > 0.1) { G.box(s - 0.03, e + 0.03, Y.spring - 0.2, Y.spring, trim, -0.1, 0.09); G.box(s + 0.06, e - 0.06, 3.1, 4.9, base, 0, 0.05, { run: K.fine }); }
      if (h.y0 > st && h.y0 < 9) G.box(e, h.s + h.w / 2, -1.5, Y.floor, base, -0.6, 0.1); s = h.s + h.w / 2;
    }
    for (const [c, w = 1.62, step] of arches) if (step) for (let i = 0; i < 4; i++) G.box(c - w / 2, c + w / 2, -1, st + 0.2 * (i + 1), base, -0.6 - deep, -0.06 - 0.3 * i, { ends: 0, bottom: false });
    G.mould(a, b, [[0, Y.str], [0.12, Y.str + 0.05], [0.12, Y.bal - 0.32], [0.38, Y.bal - 0.12], [0.38, Y.bal], [-0.5, Y.bal]], trim, { m0, m1 });
    // the wall behind, a window to each bay on both floors
    const back = []; for (const [c, w = 1.62, step] of arches) if (c - 0.7 > r0 && c + 0.7 < r1) {
      back.push({ s: c, w: 1.3, y0: step ? Y.floor : Y.floor + 0.55, y1: 5.8, rise: 0.65, back: 0.2, frame: sash, bars: [[0.5], [0.62]] }, { s: c, w: 1.1, y0: Y.bal + 0.2, y1: 10.7, rise: 0.55, back: 0.2, frame: sash, bars: [[0.5], [0.6]], }); }
    G.wall([r0, r1, 1, Y.str], back.filter(h => h.y0 < Y.str), shade, { o: -deep }); G.wall([r0, r1, Y.str, Y.cap + 0.1], back.filter(h => h.y0 > Y.str), wall, { o: -deep });
    const lid = (y, h, q) => K.quad(G.at(a, y, 0), G.at(b, y, 0), G.at(b, y, -deep), G.at(a, y, -deep), [0, h, 0], q);
    lid(Y.floor, 1, shade); lid(Y.str - 0.1, -1, gloom); lid(Y.bal, 1, under); lid(Y.cap + 0.05, -1, under);
    // columns with their rail, and what they carry
    for (const c of cols) G.column(c, Y.bal, Y.cap, 0.16, -0.25, trim, { sides: 8, cap: 0.5, foot: 0.75, wide: 1.3, taper: 0.88 });
    const stops = [a, ...cols, b]; for (let i = 0; i + 1 < stops.length; i++) if (stops[i + 1] - stops[i] > 0.9) G.railing(stops[i] + 0.2, stops[i + 1] - 0.2, Y.bal, Y.bal + 0.85, -0.25, iron, 0.2);
    G.box(a, b, Y.cap, Y.eave - 0.15, trim, -0.55, 0.02, { back: true }); G.row(a, b, 1.12, 0.2, Y.cap + 0.2, Y.cap + 0.42, wall, 0.02, 0.06);
    G.mould(a, b, [[0, Y.eave - 0.35], [0.3, Y.eave - 0.2], [0.62, Y.eave - 0.1], [0.62, Y.eave + 0.1], [0, Y.eave + 0.12]], trim, { m0, m1 });
  };
  const T = [27.9, 34.7], tc = 31.3, cl = 16.3, cr = 48.6;                                  // the tower, and the middles of the two pediments
  const pier = (G, s0, s1) => { G.box(s0, s1, -1.5, Y.str, wall, -1.0, 0.14, { back: true }); G.box(s0, s1, Y.bal, Y.eave - 0.15, wall, -1.0, 0.14, { back: true }); G.box(s0 - 0.05, s1 + 0.05, Y.cap - 0.65, Y.cap, trim, -1.05, 0.22); G.box(s0 - 0.04, s1 + 0.04, Y.bal, Y.bal + 0.8, trim, -1.05, 0.2); for (let y = 2.3; y < 6.6; y += 0.75) G.box(s0, s1, y, y + 0.6, base, 0.14, 0.18, { run: K.fine }); };
  gallery(F, 0, T[0], [[2.2], [4.65], [6.9], [9.1], [11.25, 1.5], [14.05], [16.3, 1.7, 1], [18.55], [21.3, 1.5], [23.4], [25.55], [27.2, 1.0, 1]], [3.5, 5.8, 8.0, 10.2, cl - 4, cl - 3.35, cl - 1.13, cl + 1.13, cl + 3.35, cl + 4, 22.35, 24.5, 26.6], { r0: deep });
  gallery(F, T[1], L, [[35.4, 1.0, 1], [37.2], [39.4], [41.55], [43.6, 1.5], [46.33], [cr, 1.7, 1], [50.87], [53.5, 1.5], [55.45, 1.4]], [36.1, 38.3, 40.5, 42.6, cr - 4, cr - 3.35, cr - 1.13, cr + 1.13, cr + 3.35, cr + 4, 54.5]);
  pier(F, -0.12, 1.0); pier(F, L - 1.0, L);
  // The far end of the arcade and the verandah: stone, where the neighbour's glass wall would show through.
  { const e = L - 0.4, p = F.xz(e - 1), q = F.xz(e), n = [p[0] - q[0], 0, p[1] - q[1]]; for (const [y0, y1, m] of [[1, Y.str, shade], [Y.bal, Y.cap + 0.05, wall]]) K.quad(F.at(e, y0, 0), F.at(e, y0, -deep), F.at(e, y1, -deep), F.at(e, y1, 0), n, m); }
  // The side toward the Manor: the same verandah turned round the corner.
  const G = K.front(NE, ring[3], mid), far = Math.hypot(G.xz(0)[0] - NE[0], G.xz(0)[1] - NE[1]) > 1, S = s => far ? G.L - s : s, side = [2.3, 4.6, 6.9, 9.2, 11.5, 13.8], end = 15.2, lo = Math.min(S(0), S(end)), hi = Math.max(S(0), S(end));
  gallery(G, lo, hi, side.map(s => [S(s)]).sort((a, b) => a[0] - b[0]), [3.45, 5.75, 8.05, 10.35, 12.65].map(S).sort((a, b) => a - b), far ? { r1: hi - deep } : { r0: lo + deep });

  // Pediments: the clock on the left, a plain stone round on the right.
  for (const [c, clock] of [[cl, true], [cr, false]]) {
    F.pediment(c - 4.45, c + 4.45, Y.eave + 0.1, 1.95, { out: 0.62, t: 0.28, field: wall, trim, roof, deep: 5 });
    F.disc(c, 13.3, 0.62, 0.8, 0.06, trim, { run: K.rest }); F.disc(c, 13.3, 0, 0.62, 0.04, clock ? K.plain(WHITE) : trim, { run: K.rest });
    if (clock) { for (let i = 0; i < 12; i++) { const a = i / 12 * Math.PI * 2, x = c + Math.sin(a) * 0.52, y = 13.3 + Math.cos(a) * 0.52; F.rect(x - 0.025, x + 0.025, y - 0.05, y + 0.05, 0.05, K.plain(DARK), K.fine); }
      for (const [a, l] of [[-0.95, 0.33], [1.05, 0.47]]) { const x = Math.sin(a), y = Math.cos(a); K.quad(F.at(c - y * 0.025, 13.3 + x * 0.025, 0.06), F.at(c + y * 0.025, 13.3 - x * 0.025, 0.06), F.at(c + x * l + y * 0.012, 13.3 + y * l - x * 0.012, 0.06), F.at(c + x * l - y * 0.012, 13.3 + y * l + x * 0.012, 0.06), [F.n[0], 0, F.n[1]], K.plain(DARK), K.fine); } }
    for (const e of [-1, 1]) { const x = c + e * 1.05, w = e * 1.55; K.quad(F.at(x, 12.75, 0.05), F.at(x + w, 12.75, 0.05), F.at(x, 13.35, 0.05), F.at(x, 13.35, 0.05), [F.n[0], 0, F.n[1]], base, K.fine); }
  }
  F.text("GENERAL   POST   OFFICE", cr, 7.2, 0.27, K.plain(DARK), { o: 0.14, gap: 0.55 });
  if (shops[0]) F.text(shops[0], cr, 5.6, 0.13, K.plain(WHITE), { o: -deep + 0.06 });      // over the door inside the arcade, small enough to show whole through its arch

  // ---- The tower ----
  const [t0, t1] = T, o = 0.55, box = (d0, d1, a, b) => [F.xz(a, d0), F.xz(b, d0), F.xz(b, d1), F.xz(a, d1)];
  F.wall([t0, t1, -1.5, 13.0], [{ s: tc, w: 2.5, y0: -1.5, y1: st + 5.35, rise: 1.25, back: 1, glass: false, hood: { q: trim, w: 0.28, out: 0.12, key: 0.45 } },
    { s: tc, w: 1.4, y0: 8.65, y1: 11.3, rise: 0.7, back: 0.4, frame: sash, bars: [[0.5], [0.28, 0.52, 0.76]], hood: { q: trim, w: 0.34, out: 0.1, key: 0.2, drop: 0.2 } }], wall, { o });
  K.walls(box(o, -5, t0, t1), -1.5, 13.4, wall, e => e === 0);
  F.balustrade(tc - 1.05, tc + 1.05, 7.95, 8.65, o + 0.2, trim, { step: 0.26, w: 0.12 });
  const ends = [[t0, t0 + 1.95], [t1 - 1.95, t1]];
  for (const [a, b] of ends) {
    F.box(a, b, -1.5, st + 1.3, base, o, o + 0.24); F.box(a + 0.08, b - 0.08, st + 1.3, st + 3.8, wall, o, o + 0.14); F.box(a, b, st + 3.8, st + 4.05, trim, o, o + 0.22);
    F.box(a + 0.42, b - 0.42, st + 1.6, st + 3.5, K.plain(C("#474a45")), o + 0.14, o + 0.18); F.box(a + 0.5, b - 0.5, st + 4.4, st + 5.4, trim, o, o + 0.05, { run: K.fine });   // the honour boards
    F.box(a + 0.06, b - 0.06, 7.95, 8.75, trim, o, o + 0.2); for (const c of [a + 0.5, b - 0.5]) F.pilaster(c, 8.75, 12.1, 0.58, wall, { o, out: 0.16, cap: 0.55, foot: 0.25 });
    F.mould(a - 0.02, b + 0.02, [[o + 0.16, 12.1], [o + 0.24, 12.15], [o + 0.24, 12.55], [o + 0.6, 12.85], [o + 0.6, 13.15], [o, 13.25]], trim);
    F.box(a + 0.3, b - 0.55 * (a === t0 ? 1 : 0.55), 13.25, 15.35, wall, o - 1.2, o + 0.05, { back: true });
  }
  F.mould(t0, t1, [[o, 7.0], [o + 0.16, 7.05], [o + 0.16, 7.6], [o + 0.4, 7.8], [o + 0.4, 7.95], [o, 7.95]], trim); const tw = box(o, -5, t0, t1), behind = e => e === 2;
  K.around(tw, [[0, 12.1], [0.1, 12.15], [0.1, 12.55], [0.4, 12.85], [0.4, 13.1], [0, 13.2]], trim, { skip: behind });
  // the attic with its little blind arcade, and a last cornice
  const at0 = t0 + 0.3, at1 = t1 - 0.3; K.walls(box(o, -4.6, at0, at1), 13.0, 15.4, wall, e => e === 0);
  F.wall([at0, at1, 13.0, 15.4], [-2, -1, 0, 1, 2].map(i => ({ s: tc + i * 0.62, w: 0.42, y0: 13.75, y1: 14.85, rise: 0.21, back: 0.16, glass: false })), wall, { o }); F.rect(tc - 1.6, tc + 1.6, 13.6, 15.0, o - 0.16, trim);
  K.around(box(o, -4.6, at0, at1), [[0, 15.2], [0.12, 15.3], [0.4, 15.6], [0.4, 15.85], [0, 15.95]], trim); K.roofAt(box(o + 0.05, -4.65, at0, at1), 15.93, K.roofed(C("#a8a097")));
  for (const s of [-1.6, 0, 1.6]) { const [x, z] = F.xz(tc + s, -0.6); K.post(x, z, 0.06, 0.035, 15.9, 21.2, K.plain(WHITE), { sides: 6, run: K.fine }); }

  // ---- The way through, and the lane behind it ----
  const pass = K.render(C("#8f8269")), lane = K.grid("heritage", STONE, { storey: 4.4, from: 1.2, top: 13, bay: 3.4, ww: 0.36, wh: 0.5, flags: 4 }), quad = (p, q2, h0, h1, n, q) => K.quad([p[0], K.ground + h0, p[1]], [q2[0], K.ground + h0, q2[1]], [q2[0], K.ground + h1, q2[1]], [p[0], K.ground + h1, p[1]], n, q);
  const p0 = tc - 1.7, p1 = tc + 1.7, d1 = -23, d2 = -68, R = [F.r[0], 0, F.r[1]], Rn = [-F.r[0], 0, -F.r[1]];
  quad(F.xz(p0, -0.4), F.xz(p0, d1), 0, 6.9, R, pass); quad(F.xz(p1, -0.4), F.xz(p1, d1), 0, 6.9, Rn, pass); K.quad(F.at(p0, 6.85, -0.4), F.at(p1, 6.85, -0.4), F.at(p1, 6.85, d1), F.at(p0, 6.85, d1), [0, -1, 0], pass);
  quad(F.xz(p0 - 0.4, d1), F.xz(p0 - 0.4, d2), 0, 13, R, lane); quad(F.xz(p1 + 0.7, d1), F.xz(p1 + 0.7, d2), 0, 13, Rn, lane);
  K.quad(F.at(p0 - 0.4, st + 0.1, 0.3), F.at(p1 + 0.7, st + 0.1, 0.3), F.at(p1 + 0.7, 0.6, d2), F.at(p0 - 0.4, 0.6, d2), [0, 1, 0], K.plain(C("#b8a899")));
  F.wall([p0 - 0.4, p1 + 0.7, 0, 11], [{ s: tc + 0.15, w: 2.6, y0: 0.4, y1: 5.6, rise: 1.3, back: 0.5 }], wall, { o: d2 });

  // ---- Roofs, and the buildings behind, at the LiDAR's heights: u from Queen Street back, s along it ----
  const P = (s, u) => F.xz(s, -u), at = (s, u, y) => F.at(s, y, -u), e = 0.6, sl = 5, bk = 23, top = Y.eave + 0.12, U = [0, 1, 0];
  K.quad(at(-e, -e, top), at(L, -e, top), at(L, sl, Y.top), at(sl, sl, Y.top), U, roof, K.roof); K.quad(at(-e, -e, top), at(sl, sl, Y.top), at(sl, bk, Y.top), at(-e, bk, top), U, roof, K.roof);
  K.roofAt([P(sl, sl), P(L, sl), P(L, bk), P(sl, bk)], Y.top, roof);
  quad(P(L, -0.1), P(L, bk), -1.5, 12.4, R, K.grid("heritage", STONE, { storey: 5.3, from: 1.5, top: 12.4, bay: 3.4, ww: 0.36, wh: 0.5, flags: 6 })); K.quad(at(L, -e, top - 0.2), at(L, sl, Y.top), at(L, bk, Y.top), at(L, bk, top - 0.2), R, wall);
  const plain = K.roofed(C("#a8a097")), mass = (s0, s1, u0, u1, h, { from = -2, skip = null, q = null } = {}) => { const p = [P(s0, u0), P(s1, u0), P(s1, u1), P(s0, u1)]; K.walls(p, from, h, q || K.grid("heritage", STONE, { storey: 4.6, from: 0.6, top: h, bay: 3.3, ww: 0.4, wh: 0.5, flags: 6 }), skip); K.roofAt(p, h - 0.02, plain); };
  K.walls([P(0, end), P(0, bk), P(p0 - 0.4, bk), P(p0 - 0.4, end)], -1.5, 12.6, K.grid("heritage", STONE, { storey: 5.3, from: 1.5, top: 12.4, bay: 3.4, ww: 0.36, wh: 0.5, flags: 6 }), i => i === 3 || i === 2 || i === 1);
  mass(0, p0 - 0.4, bk, 48, 13.6); mass(0, p0 - 0.4, 48, 69, 12.2); mass(21.5, p0 - 0.4, 48.5, 56, 25, { from: 12 }); mass(17, p0 - 0.4, 56, 69, 20.6, { from: 12 }); mass(0, p0 - 0.4, 69, 84, 18.4);
  mass(p1 + 0.7, L, bk + 3, 38.5, 17.6, { from: -1 }); mass(43, L, 38.5, 68, 13.8); mass(p1 + 0.7, 43, 38.5, 68, 4.6); mass(p0 - 0.4, L, 68, 84, 12.4);
  { const r0 = bk + 3, r1 = 38.5, m = (r0 + r1) / 2, a = p1 + 0.7; K.quad(at(a, r0, 17.6), at(L, r0, 17.6), at(L, m, 21.6), at(a, m, 21.6), U, plain, K.roof); K.quad(at(a, r1, 17.6), at(L, r1, 17.6), at(L, m, 21.6), at(a, m, 21.6), U, plain, K.roof);
    for (const [s, n] of [[a, Rn], [L, R]]) K.quad(at(s, r0, 17.5), at(s, r1, 17.5), at(s, m, 21.6), at(s, m, 21.6), n, wall); }
}
