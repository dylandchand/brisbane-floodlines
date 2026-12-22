// South Brisbane Station, Grey Street, 1891 (Queensland Heritage Register 600307;
// en.wikipedia.org/wiki/South_Brisbane_railway_station): two storeys of orange-red brick with cream bands and arch
// hoods, a white parapet between dark cornices, and in the middle an entrance that steps forward under a pediment with
// a round panel, urns at its shoulders and a small balcony over cream columns and three arches; low iron-roofed
// awnings on cast-iron columns along the street either side.
// By eye from Wikimedia Commons: "South Brisbane railway station, 2025, 01" and "02", "South Brisbane railway station,
// Grey Street facade, Brisbane". Heights: 2019 LiDAR: parapet 10 m, roof ridge 11–12 m, awnings 3–4 m; the levels
// between are scaled off the last photograph. The map has the awnings as roofs at 10 m: they are drawn here at the
// LiDAR's height.
import { C } from "./kit.js";

const BRICK = C("#b56a4c"), CREAM = C("#ece4d2"), BROWN = C("#4b3230"), ROOF = C("#96503f"), SASH = C("#3b2c29"), POST = C("#e6e2d8"), RED = C("#a04a3c");
export const CUT = 3.7;
export const STREET = { wall: BRICK, storey: 3.4, flags: 2 | 8 };
export const posts = [];                               // the awnings' posts, for camera/solids.js: [x, z, radius]

export default function (K, { ring }) {
  const O = ring[12], D = ring[13], far = [O[0] + (ring[4][0] - ring[3][0]), 0]; void far;
  const d = [D[0] - O[0], D[1] - O[1]], l = Math.hypot(...d), ux = d[0] / l, uz = d[1] / l, at = (u, v) => [O[0] + ux * u - uz * v, O[1] + uz * u + ux * v];   // u along the back wall, v toward Grey Street
  const brick = K.brick(BRICK), cream = K.render(CREAM), brown = K.plain(BROWN), sash = K.plain(SASH), mid = at(28, 5);
  const LEN = 56.4, V = 10.1, E0 = 23.4, E1 = 33.4, VE = 13.9;
  // One stretch of wall with round-headed upper windows at the given places.
  const upper = (a, b, ss, { m0 = 0, m1 = 0, w = 1.15, close = false } = {}) => {
    const F = K.front(a, b, mid), holes = ss.map(s => ({ s, w, y0: 4.95, y1: 7.3, rise: w / 2, back: 0.28, frame: sash, bars: [close ? [0.5] : [], [0.42]], hood: { q: cream, w: 0.27, out: 0.09, key: 0.12, gap: 0.04 } }));
    F.wall([0, F.L, CUT, 8.4], holes, brick);
    F.band(0, F.L, CUT - 0.15, 4.35, 0.1, cream, { m0, m1 });
    let p = 0; for (const h of holes.concat({ s: F.L + w / 2 + 0.31 })) { const e = h.s - w / 2 - 0.31; if (e > p + 0.05) F.band(p, e, 6.55, 6.78, 0.07, cream); p = h.s + w / 2 + 0.31; }
    for (const h of holes) F.box(h.s - 0.72, h.s + 0.72, 4.8, 4.95, cream, 0, 0.13);
    F.band(0, F.L, 7.85, 8.12, 0.08, cream, { m0, m1 });
    F.mould(0, F.L, [[0, 8.35], [0.12, 8.38], [0.42, 8.62], [0.5, 8.72], [0.5, 8.92], [0, 8.95]], brown, { m0, m1 });
    F.mould(0, F.L, [[0.02, 8.9], [0.02, 9.72]], cream, { m0, m1 });
    F.mould(0, F.L, [[0, 9.68], [0.16, 9.72], [0.24, 9.82], [0.24, 9.98], [-0.35, 9.98], [-0.35, 9.2]], brown, { m0, m1 });
    return F;
  };
  const row = (n, L, a) => Array.from({ length: n }, (_, i) => a + (L - 2 * a) * i / (n - 1));
  // Grey Street: the two wings, eight windows each, the entrance between them.
  upper(at(0.4, V), at(E0, V), row(8, E0 - 0.4, 1.55), { m0: 1, m1: -1 }); upper(at(E1, V), at(LEN, V), row(8, LEN - E1, 1.55), { m0: -1, m1: 1 });
  upper(at(E0, V), at(E0, VE), [1.9], { m0: -1, m1: 1 }); upper(at(E1, V), at(E1, VE), [1.9], { m0: 1, m1: -1 });
  for (const [a, b, n, L] of [[at(0, 0), at(0.4, V), 3, V], [at(LEN, 0), at(LEN, V), 3, V], [at(0, 0), at(LEN, 0), 16, LEN]]) upper(a, b, row(n, L, 2), { m0: 1, m1: 1 });
  const F = upper(at(E0, VE), at(E1, VE), [1.75, 4.0, 6.0, 8.25], { w: 1.25, close: true, m0: 1, m1: 1 }), c = F.L / 2;
  for (const s of [0.45, 2.88, 7.12, F.L - 0.45]) { F.box(s - 0.3, s + 0.3, 4.4, 7.35, brick, 0, 0.1); F.box(s - 0.36, s + 0.36, 7.35, 7.85, K.render(C("#a5563f")), 0, 0.16); }
  // The pediment, its round panel and triangles, the shell on top and the urns.
  const n = [F.n[0], 0, F.n[1]], ap = 11.75, y0 = 8.92, a = -0.35, b = F.L + 0.35;
  K.quad(F.at(0, y0, 0.05), F.at(F.L, y0, 0.05), F.at(c, ap - 0.15, 0.05), F.at(c, ap - 0.15, 0.05), n, brick);
  for (const [e, k] of [[a, -1], [b, 1]]) { K.quad(F.at(e, y0, 0.52), F.at(c, ap, 0.52), F.at(c, ap + 0.42, 0.52), F.at(e, y0 + 0.36, 0.52), n, brown); K.quad(F.at(e, y0 + 0.36, -0.35), F.at(c, ap + 0.42, -0.35), F.at(c, ap + 0.42, 0.52), F.at(e, y0 + 0.36, 0.52), [F.r[0] * k, 1.6, F.r[1] * k], brown); K.quad(F.at(e, y0, 0), F.at(c, ap, 0), F.at(c, ap, 0.52), F.at(e, y0, 0.52), [0, -1, 0], brown); }
  F.hood({ s: c, w: 1.5, y0: 9.4, y1: 10.95, rise: 0.75 }, 0.05, { q: cream, w: 0.13, out: 0.05 }); F.hood({ s: c, w: 1.5, y0: 9.4, y1: 10.95, rise: -0.75 }, 0.05, { q: cream, w: 0, out: 0.0 });
  for (let i = 0; i < 10; i++) { const t0 = Math.PI + i / 10 * Math.PI, t1 = Math.PI + (i + 1) / 10 * Math.PI, P = (t, r) => F.at(c + Math.cos(t) * r, 10.2 + Math.sin(t) * r, 0.1); K.quad(P(t0, 0.75), P(t1, 0.75), P(t1, 0.88), P(t0, 0.88), n, cream); }
  for (const k of [-1, 1]) for (const [s0, h0, s1, h1] of [[1.15, 9.35, 3.6, 9.35], [3.6, 9.35, 1.15, 10.5], [1.15, 10.5, 1.15, 9.35]]) { const dx = s1 - s0, dy = h1 - h0, g = Math.hypot(dx, dy), px = -dy / g * 0.06, py = dx / g * 0.06, Q = (s, h) => F.at(c + k * s, h, 0.1); K.quad(Q(s0 + px, h0 + py), Q(s0 - px, h0 - py), Q(s1 - px, h1 - py), Q(s1 + px, h1 + py), n, cream, K.fine); }
  const urn = (x, z, y, s = 1) => K.turned(x, z, [[0.2 * s, y], [0.2 * s, y + 0.1 * s], [0.08 * s, y + 0.2 * s], [0.3 * s, y + 0.5 * s], [0.32 * s, y + 0.72 * s], [0.14 * s, y + 0.95 * s], [0.05 * s, y + 1.15 * s], [0.01, y + 1.3 * s]], brown, { sides: 10 });
  { const [x, z] = F.xz(c, 0.1); K.turned(x, z, [[0.5, ap + 0.3], [0.42, ap + 0.5], [0.3, ap + 0.8], [0.01, ap + 1.0]], brown, { sides: 8 }); }
  for (const s of [0.55, F.L - 0.55]) { F.box(s - 0.45, s + 0.45, 8.9, 10.3, cream, -0.9, -0.05, { back: true }); F.box(s - 0.52, s + 0.52, 10.3, 10.45, brown, -0.97, 0.02, { back: true }); const [x, z] = F.xz(s, -0.48); urn(x, z, 10.45); }
  // The balcony over the arcaded entrance storey, with its own urns.
  F.mould(0, F.L, [[0, 4.05], [0.56, 4.1], [0.68, 4.3], [0.68, 4.5], [0, 4.55]], brown, { m0: 1, m1: 1 });
  F.box(2.6, F.L - 2.6, 4.1, 4.5, brown, 0, 0.9); F.balustrade(2.75, F.L - 2.75, 4.5, 5.3, 0.88, brown, { step: 0.24, w: 0.12 });
  for (const s of [2.6, F.L - 2.6]) { F.box(s - 0.25, s + 0.25, 4.5, 5.4, brown, 0.5, 0.98, { back: true }); const [x, z] = F.xz(s, 0.74); urn(x, z, 5.4, 0.75); }
  const eh = [{ s: 1.35, w: 1.4, y0: 0, y1: 2.95, rise: 0.7, back: 0.4, frame: sash, bars: [[0.5], [0.68]], hood: { q: cream, w: 0.2, out: 0.06 } }, { s: c, w: 3.4, y0: -0.6, y1: 3.25, rise: 1.1, back: 0.4, frame: sash, bars: [[0.25, 0.5, 0.75], [0.68]], hood: { q: cream, w: 0.24, out: 0.08, key: 0.1 } }, { s: F.L - 1.35, w: 1.4, y0: 0, y1: 2.95, rise: 0.7, back: 0.4, frame: sash, bars: [[0.5], [0.68]], hood: { q: cream, w: 0.2, out: 0.06 } }];
  F.wall([[0, -1], [F.L, -1], [F.L, 4.1], [0, 4.1]], eh, brick, { o: 0.48 });
  F.band(0, F.L, 3.6, 4.1, 0.62, cream); F.box(0, 0.42, -1, 3.6, cream, 0.48, 0.58); F.box(F.L - 0.42, F.L, -1, 3.6, cream, 0.48, 0.58);
  for (const s of [2.72, F.L - 2.72]) F.column(s, -0.8, 3.6, 0.27, 0.62, cream, { cap: 0.3, foot: 0.5 });
  for (const [s, k] of [[0, -1], [F.L, 1]]) K.quad(F.at(s, -1, 0), F.at(s, -1, 0.48), F.at(s, 4.1, 0.48), F.at(s, 4.1, 0), [F.r[0] * k, 0, F.r[1] * k], brick);
  // The street awnings: corrugated iron falling to a gutter on white posts with brackets.
  const iron = K.plain(ROOF), white = K.plain(POST); posts.length = 0;
  for (const [u0, u1] of [[0.4, E0], [E1, LEN]]) {
    const p = (u, v, h) => { const q = at(u, v); return [q[0], K.ground + h, q[1]]; }, v1 = VE + 0.1;
    K.quad(p(u0, V, 4.45), p(u1, V, 4.45), p(u1, v1, 3.15), p(u0, v1, 3.15), [0, 1, 0], iron); K.quad(p(u0, V, 4.38), p(u1, V, 4.38), p(u1, v1, 3.08), p(u0, v1, 3.08), [0, -1, 0], K.plain(C("#d9d4c8")));
    K.beam([...at(u0, v1)].toSpliced(1, 0, 3.05), [...at(u1, v1)].toSpliced(1, 0, 3.05), 0.12, 0.24, white);
    const k = Math.round((u1 - u0) / 3.3);
    for (let i = 0; i <= k; i++) { const u = u0 + 0.15 + (u1 - u0 - 0.3) * i / k, [x, z] = at(u, v1 - 0.05); posts.push([x, z, 0.12]); K.post(x, z, 0.09, 0.075, -1.2, 2.75, white, { sides: 8 }); K.post(x, z, 0.08, 0.17, 2.75, 2.98, white, { sides: 8 });
      for (const e of [-1, 1]) { if ((i === 0 && e < 0) || (i === k && e > 0)) continue; K.beam([x, 2.25, z], [...at(u + e * 0.7, v1 - 0.05)].toSpliced(1, 0, 2.92), 0.05, 0.09, white, K.fine); } }
  }
  // The hipped iron roof behind the parapet, and its round ventilators.
  const rf = K.roofed(ROOF, false), q = (u, v, h) => { const p = at(u, v); return [p[0], K.ground + h, p[1]]; }, i = 0.35, h0 = 9.35, h1 = 11.5, m = V / 2;
  const face = (p, hint) => { for (let k = 1; k + 1 < p.length; k++) K.quad(p[0], p[k], p[k + 1], p[k + 1], hint, rf, K.roof); };
  face([q(i, i, h0), q(LEN - i, i, h0), q(LEN - m, m, h1), q(m, m, h1)], [0, 1, 0]); face([q(i, V - i, h0), q(LEN - i, V - i, h0), q(LEN - m, m, h1), q(m, m, h1)], [0, 1, 0]);
  face([q(i, i, h0), q(i, V - i, h0), q(m, m, h1)], [0, 1, 0]); face([q(LEN - i, i, h0), q(LEN - i, V - i, h0), q(LEN - m, m, h1)], [0, 1, 0]);
  const cu = (E0 + E1) / 2; face([q(E0 + i, VE - 0.2, h0), q(cu, VE - 0.2, 11.6), q(cu, m, 11.6), q(E0 + i, m, h0)], [0, 1, 0]); face([q(E1 - i, VE - 0.2, h0), q(cu, VE - 0.2, 11.6), q(cu, m, 11.6), q(E1 - i, m, h0)], [0, 1, 0]);
  for (let u = 5; u < LEN; u += 6.6) if (u < E0 - 1 || u > E1 + 1) { const [x, z] = at(u, V - 2.2); K.turned(x, z, [[0.26, 9.6], [0.26, 10.75], [0.42, 10.8], [0.42, 10.95], [0.05, 11.15]], K.plain(RED), { sides: 8 }); }
}
