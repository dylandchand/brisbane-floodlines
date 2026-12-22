// Brisbane Convention & Exhibition Centre, its Grey Street building of 2012
// (en.wikipedia.org/wiki/Brisbane_Convention_%26_Exhibition_Centre; COX): a long folded roof that runs out past the
// corner by the station on tall raked white columns, white terrace decks between them, a black box behind with the
// centre's name, blue glass, then a pleated bronze-grey metal screen along the street over a white-framed storey of
// angled fins.
// By eye from Wikimedia Commons "Brisbane Convention & Exhibition Centre, Grey Street extention" and "…, Grey Street,
// Brisbane". The roof's folds and heights are the 2019 LiDAR's (22–30 m); deck and column positions are judged from
// the two pictures. The halls behind (1995) keep their outline, height and aerial photo, with plain walls; the street
// behind the corner isn't in the pictures.
import { C } from "./kit.js";

const WHITE = C("#dedad0"), BLACK = C("#23272d"), ROOFEDGE = C("#3a3d40"), SOFFIT = C("#d9d5ca"), BRONZE = C("#9c8b77"), BRONZE2 = C("#84745f"), BLUE = C("#4a6b80"), SLOT = C("#e8ecec");
export const posts = [];                               // the raked columns' feet, for camera/solids.js

export default function (K, { ring, shops }) {
  const O = [-672.2, 347.6], d = [67.5, 109.6], l = Math.hypot(...d), ux = d[0] / l, uz = d[1] / l, at = (u, v) => [O[0] + ux * u - uz * v, O[1] + uz * u + ux * v];   // u along Grey Street from the corner, v away from it
  const uv = ([x, z]) => [(x - O[0]) * ux + (z - O[1]) * uz, -(x - O[0]) * uz + (z - O[1]) * ux], P = (u, v, h) => { const p = at(u, v); return [p[0], K.ground + h, p[1]]; };
  const white = K.render(WHITE), black = K.plain(BLACK), mid = at(60, 16), edge = K.plain(ROOFEDGE), soffit = K.plain(SOFFIT), glassy = (col, o) => K.grid("glass", col, o);

  // ---- The halls behind: the outline without the Grey Street strip ----
  const pts = ring.map(uv), strip = p => p[1] < 32.3 && p[0] > -24 && p[0] < 176 && !(Math.abs(p[0] - 69) < 0.6 || Math.abs(p[0] - 167.9) < 0.6);
  const halls = ring.filter((_, i) => !strip(pts[i]));
  K.walls(halls, -3.5, 22.1, K.grid("punched", C("#d5cdb6"), { storey: 5.5, from: 6, top: 22.1, bay: 3.2, ww: 0.85, wh: 0.6 }));
  K.roofAt(halls, 21.2, K.roofed(C("#d3d5d6")));
  K.walls(halls, 21.2, 22.1, K.plain(C("#cfc9ba")));

  // ---- The folded roof: [u0, u1, height over the street edge at u0 and u1, the same 12 m in] from the LiDAR ----
  const N = u => u <= 0 ? -u * 0.131 : u <= 128.7 ? 0 : (u - 128.7) * 0.14, S = u => u < 11.4 ? 19.8 + (u + 20.7) * 0.377 : 32;   // the strip's street and inner edges
  const folds = [[-23.6, 36, 24.9, 24.1, 26.0, 25.1], [36, 58, 22.4, 23.0, 23.3, 24.2], [58, 76, 25.6, 27.0, 26.9, 28.2], [76, 116, 24.3, 24.1, 25.1, 26.2], [116, 175, 28.9, 27.6, 30.2, 28.9]];
  for (const [u0, u1, a0, a1, b0, b1] of folds) {
    const e = u => N(u) - 1.5, m = u => Math.min(12, S(u) - 3), i = u => S(u) + (u < 12 ? 1.2 : 0), t = 0.55;
    const top = [[P(u0, e(u0), a0), P(u1, e(u1), a1), P(u1, m(u1), b1), P(u0, m(u0), b0)], [P(u0, m(u0), b0), P(u1, m(u1), b1), P(u1, i(u1), b1 - 0.5), P(u0, i(u0), b0 - 0.8)]];
    const rf = K.roofed(C("#b9bcbd"));
    for (const q of top) { K.quad(...q, [0, 1, 0], rf, K.roof); K.quad(...q.map(p => [p[0], p[1] - t, p[2]]), [0, -1, 0], soffit); }
    const down = (p, q, h) => K.quad([p[0], p[1] - t, p[2]], [q[0], q[1] - t, q[2]], q, p, h, edge);
    down(top[0][0], top[0][1], [uz, 0, -ux]); down(top[1][2], top[1][3], [-uz, 0, ux]);
    for (const [q0, q1, k] of [[top[0][0], top[0][3], -1], [top[1][0], top[1][3], -1], [top[0][1], top[0][2], 1], [top[1][1], top[1][2], 1]]) down(q0, q1, [ux * k, 0, uz * k]);
  }
  const under = u => { for (const [u0, u1, a0, a1] of folds) if (u <= u1) return a0 + (a1 - a0) * (u - u0) / (u1 - u0) - 0.5; return 27; };

  // ---- The corner by the station: decks, raked columns, the black box and its name ----
  const W0 = -2;
  const deck = (v1, y0, y1, up) => { const p = [at(-22.9, 3), at(-0.2, 0.05), at(W0, 0.1), at(W0, v1), at(-22.9 + (v1 - 3) * 0.131, v1)].filter((_, i) => i !== 1); K.level(p, y1, white); K.level(p, y0, soffit, { down: true }); K.walls(p, y0, y1, white, e => e === 1);
    const q = [p[3], p[0]]; const F = K.front(q[0], q[1], mid); F.box(0, F.L, y1, y1 + up, white, -0.25, 0, { back: true }); return p; };
  deck(19, 5.7, 6.7, 1.15); deck(14.5, 12.5, 13.5, 1.25);
  { const F = K.front(at(-22.9, 3), at(W0, 0.27), mid), rail = K.plain(C("#aebfc4")); for (const y of [6.7, 13.5]) { F.box(0.3, F.L, y + 0.05, y + 1.0, rail, -0.1, -0.06, { back: true }); F.box(0.3, F.L, y + 1.0, y + 1.06, K.plain(C("#8c9599")), -0.12, -0.03, { back: true }); } }
  posts.length = 0;
  for (const [b, t] of [[-17.8, -20.6], [-15.9, -16.0], [-14.2, -11.0], [-7.6, -7.4]]) { const v = N(b) + 0.35, p = at(b, v), q = at(t, N(t) + 0.35); K.beam([p[0], -1.2, p[1]], [q[0], 24.2, q[1]], 0.75, 1.05, white); posts.push([p[0], p[1], 0.65]); }
  for (const [v, k] of [[8.5, 0], [12.4, 0.7]]) { const a = at(-22.0 + (v - 3) * 0.131, v), b = at(-22.0 + (v + k - 3) * 0.131, v + k); K.beam([a[0], 7.8, a[1]], [b[0], 12.5, b[1]], 0.6, 0.6, white); }
  for (const v of [7, 12, 17.5]) { const a = at(-21.7 + (v - 3) * 0.131, v); K.beam([a[0], -1.2, a[1]], [a[0], 5.7, a[1]], 0.6, 0.6, white); posts.push([a[0], a[1], 0.45]); }
  // The black box: two storeys behind the terraces, its top standing out over the decks' end.
  const bx = [at(-15.5, 6), at(3, 4.5), at(3, 29), at(-17.4, 20.6)]; K.walls(bx, 6.7, 19.4, black, null); K.level(bx, 19.4, black);
  const bu = [at(-19.4, 5.5), at(-2, 5.5), at(-2, 20), at(-17.7, 20)]; K.walls(bu, 14.6, 19.4, black); K.level(bu, 19.4, black); K.level(bu, 14.6, black, { down: true });
  { const F = K.front(bu[0], bu[3], mid); F.text("Brisbane Convention & Exhibition Centre", F.L / 2, 18.35, 0.52, K.plain(C("#e6e7e4")), { gap: 0.19 }); for (let i = 0; i < 4; i++) F.box(F.L * (0.14 + 0.24 * i) - 0.06, F.L * (0.14 + 0.24 * i) + 0.06, 15.2, 17.5, K.plain(SLOT), 0, 0.05, { run: K.fine });
    const G = K.front(bu[0], bu[1], mid); for (const s of [3, 7, 11]) G.box(s - 0.06, s + 0.06, 15.2, 17.5, K.plain(SLOT), 0, 0.05, { run: K.fine });
    const H = K.front(bx[0], bx[1], mid); for (const s of [2, 6, 10]) { H.box(s - 0.06, s + 0.06, 8.6, 11, K.plain(SLOT), 0, 0.05, { run: K.fine }); H.glass(s + 0.8, s + 3.4, 6.9, 9.8, 0.03); } }
  // The ground storey: dark glass set back under the building, slim columns along the kerb side, canvas blinds at the corner.
  const g = [at(-19, 5.4), at(0, 3), at(128.7, 3), at(173, 9), at(173, 30), at(11.4, 30), at(-18, 19)]; K.walls(g, -1.2, 5.75, glassy(C("#46535a"), { storey: 5.6, from: 5.6, top: 30, bay: 2.4, ww: 0.94, wh: 0.85 }), e => e === 4 || e === 5); K.walls(g, 5.0, 5.75, black);
  K.level([at(-2, 0), at(128.7, 0), at(173.7, 6.3), at(173.7, 30), at(-2, 30)], 5.72, soffit, { down: true });
  for (let u = 6; u < 172; u += 8.2) { const [x, z] = at(u, N(u) + 0.6); K.post(x, z, 0.3, 0.3, -1.2, 5.75, white); posts.push([x, z, 0.32]); }
  { const F = K.front(at(-22.9, 3), at(-20.7, 19.8), mid), can = K.plain(C("#5d6063")); for (const [a, b] of [[1.2, 7.6], [8.2, 14.6]]) { const [p, q] = F.xz(0)[1] < F.xz(5)[1] ? [a, b] : [F.L - b, F.L - a]; for (const h of [[0, 1, 0], [0, -1, 0]]) K.quad(F.at(p, 5.6, 0.05), F.at(q, 5.6, 0.05), F.at(q, 3.4, 2.1), F.at(p, 3.4, 2.1), h, can); F.box(p, q, 3.15, 3.4, can, 2.06, 2.1, { back: true }); } }
  if (shops[0]) { const F = K.front(at(38.9, 3), at(46.9, 3), mid); F.text(shops[0], F.L / 2, 5.14, 0.42, K.plain(C("#e6e2d6")), { o: 0.04 }); }   // where the map has it

  // ---- Along Grey Street ----
  const G = (u0, u1, off = 0) => K.front(at(u0, N(u0) + off), at(u1, N(u1) + off), mid);
  const wallTo = (u0, u1, y0, q) => { const n = Math.ceil((u1 - u0) / 6); for (let i = 0; i < n; i++) { const a = u0 + (u1 - u0) * i / n, b = u0 + (u1 - u0) * (i + 1) / n; K.quad(P(a, N(a) + 0.4, y0), P(b, N(b) + 0.4, y0), P(b, N(b) + 0.4, under(b - 0.01)), P(a, N(a) + 0.4, under(a + 0.01)), [uz, 0, -ux], q); } };
  // blue glass beside the terraces, floor to roof
  wallTo(W0, 5, 5.7, glassy(BLUE, { storey: 3.4, from: 6, top: 60, bay: 1.7, ww: 0.95, wh: 0.9 }));
  K.quad(P(W0, 0.4, 5.7), P(W0, 5.5, 5.7), P(W0, 5.5, under(W0)), P(W0, 0.4, under(W0)), [-ux, 0, -uz], glassy(BLUE, { storey: 3.4, from: 6, top: 60, bay: 1.7, ww: 0.95, wh: 0.9 }));
  // the white frame with its angled fins over glass, one storey
  wallTo(5, 174, 5.7, glassy(C("#3f4c55"), { storey: 6.4, from: 6, top: 60, bay: 2.4, ww: 0.94, wh: 0.85 }));
  { const F = G(5, 37), a = 0, b = F.L; F.box(a, b, 5.7, 6.5, white, -0.4, 0.5); F.box(a, b, 12.4, 13.2, white, -0.4, 0.5); F.box(a, a + 0.6, 6.5, 12.4, white, -0.4, 0.5); F.box(b - 0.6, b, 6.5, 12.4, white, -0.4, 0.5);
    for (let s = 1.6; s < b - 1; s += 1.3) { const q = [F.at(s, 6.5, 0.42), F.at(s + 0.42, 6.5, -0.36), F.at(s + 0.42, 12.4, -0.36), F.at(s, 12.4, 0.42)]; K.quad(...q, [F.n[0], 0, F.n[1]], white); K.quad(...q, [-F.n[0], 0, -F.n[1]], white); } }
  // the pleated screen: panels that lean in and out in turn, creased at two heights
  const lit = K.plain(BRONZE), dim = K.plain(BRONZE2), pleat = (u0, u1, y0) => {
    const n = Math.round((u1 - u0) / 1.45); let r = 0.37; const rnd = () => (r = (r * 97.13 + 0.137) % 1);
    const col = i => { const w = i % 2 ? 0.75 : 0.12; return [w + rnd() * 0.25, w * 0.6 + rnd() * 0.55, w + rnd() * 0.2]; };
    let a = col(0);
    for (let i = 0; i < n; i++) {
      const b = col(i + 1), ua = u0 + (u1 - u0) * i / n, ub = u0 + (u1 - u0) * (i + 1) / n, ta = under(ua + 0.02) - 0.05, tb = under(ub - 0.02) - 0.05, ym = y0 + (ta - y0) * 0.42;
      const p = (u, o, y) => P(u, N(u) - o, y), q = i % 2 ? lit : dim;
      K.quad(p(ua, a[0], y0), p(ub, b[0], y0), p(ub, b[1], ym), p(ua, a[1], ym), [uz, 0, -ux], q); K.quad(p(ua, a[1], ym), p(ub, b[1], ym), p(ub, b[2], tb), p(ua, a[2], ta), [uz, 0, -ux], q);
      a = b;
    }
  };
  pleat(5, 37, 13.2); pleat(37, 58, 6.2); pleat(58, 76, 6.2); pleat(76, 112, 6.2);
  { const F = G(37, 112); F.box(0, F.L, 5.6, 6.2, white, -0.4, 0.3); }
  // the far end: dark cladding with a deck of windows
  { const F = G(116, 173.7); F.box(0, F.L, 5.7, 7.0, black, -0.4, 0.25); F.box(0, F.L, 13.0, 14.2, black, -0.4, 0.25); F.box(0, F.L, 20.4, 21.6, black, -0.4, 0.25); for (let s = 0; s < F.L; s += 7.2) F.box(s, s + 0.5, 7, 27, black, -0.4, 0.3); }
  // its south end and the narrow gap behind
  K.quad(P(174, 6.5, -1), P(175.6, 32.6, -1), P(175.6, 32.6, 28), P(174, 6.5, 27), [ux, 0, uz], glassy(C("#55606a"), { storey: 5.4, from: 5.7, top: 40, bay: 2.4, ww: 0.9, wh: 0.6 }));
  K.walls([at(-20.7, 19.8), at(11.4, 31.9), at(68, 31.9), at(68, 20)], -1, 23.5, K.render(C("#b3aea2")), e => e > 1);
}
