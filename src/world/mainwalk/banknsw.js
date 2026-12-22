// The Bank of New South Wales, 33 Queen Street at the corner of George Street, 1928–30, Hall and Devereux (Queensland
// Heritage Register 600154; en.wikipedia.org/wiki/Bank_of_New_South_Wales_Building,_Brisbane): Helidon freestone over a
// grey granite base. On Queen Street a cut-stone ground storey with arched windows either side of an arched bronze door,
// a bracketed balcony, and on it four fluted Ionic columns four floors high under the bank's name.
// By eye from Wikimedia Commons "Bank of New South Wales 33 Queen St Brisbane P1210833" and others of its set. Heights:
// 2019 LiDAR, roof 28–30 m; the storeys are shared out from the photographs. The George Street front is drawn from the
// register's words (five bays, the middle three set back), as no open photograph of it was found, and the carving is
// reduced to rings and swags.
import { C } from "./kit.js";

const STONE = C("#cbb192"), PALE = C("#d3c0a2"), SHAFT = C("#c6b79c"), SHADE = C("#b59d7c"), GRANITE = C("#8f8f8c"), BRONZE = C("#4a3a29"), DOOR = C("#5d4329"), ROSE = C("#5c4036"), GOLD = C("#c9a24d"), DARK = C("#3a342b"), SASH = C("#40372b"), WHITE = C("#dedcd4");

export default function (K, { ring, shops }) {
  const [N, X, S, B] = ring, mid = [(N[0] + S[0]) / 2, (N[1] + S[1]) / 2], low = K.low;
  const Q = K.front(N, X, mid), G = K.front(X, S, mid), c = Q.L / 2, g = G.L / 2;           // both: 0 at the left as seen from the street
  const wall = K.stone(STONE), trim = K.render(PALE), shaft = K.render(SHAFT), shade = K.stone(SHADE), granite = K.stone(GRANITE), bronze = K.plain(BRONZE), sash = K.plain(SASH), dark = K.plain(DARK), groove = K.render(C("#7d6748")), fine = { run: K.fine };
  const st = 1.2, Y = { plinth: 3.6, bal: 11.2, deck: 12.45, head: 23.7, corn: 26.0, top: 27.0, attic: 28.8, mid: 29.6, roof: 28.1 };
  const bf = 0.45, half = 6.7, open = 5.8, deep = 1.7;                                       // the middle of Queen Street: how far it stands out, half its width, half the opening, its depth
  const rows = [[12.9, 14.0], [15.2, 17.2], [18.3, 20.3], [21.35, 23.0]];

  // ---- Ground storey: granite, then cut stone in courses, with arched and barred square windows ----
  const ground = (F, bays, door) => {
    const holes = [];
    for (const s of bays) holes.push({ s, w: 2.2, y0: Y.plinth + 0.25, y1: 8.4, rise: 1.1, back: 0.5, frame: bronze, bars: [[0.17, 0.33, 0.5, 0.67, 0.83], low ? [0.4, 0.75] : [0.14, 0.28, 0.42, 0.56, 0.7, 0.84]], hood: { q: trim, w: 0.5, out: 0.07, key: 0.12 } }, { s, w: 1.45, y0: 9.35, y1: 10.55, back: 0.4, frame: bronze, bars: [[0.2, 0.4, 0.6, 0.8], [0.33, 0.67]] });
    if (door != null) holes.push({ s: door, w: 3.1, y0: st - 0.4, y1: 9.3, rise: 1.55, back: 1.2, glass: false, jamb: trim, hood: { q: trim, w: 0.55, out: 0.1, key: 0.5 } });
    F.wall([0, F.L, -1, Y.bal], holes, wall);
    const gaps = y => { const l = [[0, F.L]]; for (const h of holes) if (y + 0.42 > h.y0 && y < h.y1 + (h.rise ? 0.55 : 0)) { const w = h.rise ? h.w / 2 + 0.58 : h.w / 2 + 0.05, i = l.findIndex(([a, b]) => h.s > a && h.s < b); if (i >= 0) l.splice(i, 1, [l[i][0], h.s - w], [h.s + w, l[i][1]]); } return l; };
    for (let y = Y.plinth + 0.12; y < Y.bal - 0.3; y += 0.47) for (const [a, b] of gaps(y)) if (b - a > 0.15) F.rect(a, b, y + 0.41, y + 0.47, 0.012, groove, K.fine);
    const cut = door == null ? [[0, F.L]] : [[0, door - 1.62], [door + 1.62, F.L]];
    for (const [a, b] of cut) { F.box(a, b, -1, 2.35, granite, 0, 0.24); F.box(a, b, 2.35, Y.plinth - 0.12, granite, 0, 0.16); F.band(a, b, Y.plinth - 0.12, Y.plinth + 0.06, 0.24, granite); }
  };
  ground(Q, [c - 9.9, c - 5.1, c + 5.1, c + 9.9], c); ground(G, [-9.9, -4.7, 0, 4.7, 9.9].map(d => g + d), null);
  { // The bronze door in its arch: steps, a red granite surround with the bank's name, and a barred fanlight over it.
    const o = -1.15, a = c - 1.56, b = c + 1.56, y = st + 0.75; for (let i = 0; i < 4; i++) Q.box(a, b, -0.5, st + 0.19 * (i + 1), granite, o, 0.02 - 0.28 * i, { ends: 0, bottom: false });
    Q.glass(a, b, y + 3.6, 9.32, o + 0.02); Q.frame({ s: c, w: 3.1, y0: y + 3.9, y1: 9.3, rise: 1.55 }, o + 0.06, bronze, [[0.17, 0.33, 0.5, 0.67, 0.83], [0.25, 0.5, 0.75]]);
    const rose = K.plain(ROSE); Q.box(a, a + 0.36, st, y + 3.1, rose, o, o + 0.3); Q.box(b - 0.36, b, st, y + 3.1, rose, o, o + 0.3); Q.box(a, b, y + 3.1, y + 3.75, rose, o, o + 0.3); Q.band(a - 0.02, b + 0.02, y + 3.75, y + 3.95, 0.42, rose, { m0: 0, m1: 0 });
    Q.text("BANK OF NEW SOUTH WALES", c, y + 3.3, 0.2, K.plain(GOLD), { o: o + 0.33, gap: 0.16 }); Q.disc(c, y + 4.45, 0, 0.42, o + 0.2, rose, { sides: 14 });
    const leaf = K.plain(DOOR), panel = K.plain(C("#7a5a38")); Q.rect(a + 0.36, b - 0.36, y - 0.02, y + 3.1, o + 0.1, leaf); for (const e of [-1, 1]) for (let i = 0; i < 3; i++) { const p = c + e * 0.6; Q.rect(p - 0.36, p + 0.36, y + 0.25 + i * 0.95, y + 0.95 + i * 0.95, o + 0.13, panel, K.fine); Q.disc(p, y + 0.6 + i * 0.95, 0, 0.2, o + 0.15, leaf, { sides: 10 }); } Q.rect(c - 0.015, c + 0.015, y, y + 3.1, o + 0.13, dark, K.fine); }
  // The shop the map has here, on a small plate beside the door.
  if (shops[0]) { const n = shops[0].toUpperCase(); Q.box(c + 2.3, c + 4.3, 2.55, 3.25, K.plain(C("#26302f")), 0.14, 0.2, fine); Q.text(n, c + 3.3, 2.82, 0.16, K.plain(WHITE), { o: 0.215, gap: 0.2 }); }

  // ---- The balcony on its brackets ----
  { const a = c - half - 0.25, b = c + half + 0.25, o = 1.35; for (const d of [1.55, 3.45, 5.95]) for (const e of [-1, 1]) { const s = c + e * d; Q.box(s - 0.3, s + 0.3, Y.bal - 0.75, Y.bal - 0.12, trim, 0, 0.75); Q.box(s - 0.36, s + 0.36, Y.bal - 0.12, Y.bal, trim, 0, 0.95); Q.box(s - 0.24, s + 0.24, Y.bal - 1.0, Y.bal - 0.75, trim, 0, 0.4, fine); }
    Q.mould(a, b, [[0, Y.bal], [o - 0.3, Y.bal], [o - 0.2, Y.bal + 0.12], [o, Y.bal + 0.2], [o, Y.bal + 0.42], [o - 0.18, Y.bal + 0.46], [o - 0.18, Y.deck - 0.16], [o - 0.08, Y.deck - 0.14], [o - 0.08, Y.deck], [-deep, Y.deck]], trim);
    for (const d of [-3.35, 0, 3.35]) { Q.rect(c + d - 0.75, c + d + 0.75, Y.bal + 0.56, Y.deck - 0.24, o - 0.17, shade, K.fine); Q.disc(c + d, (Y.bal + Y.deck + 0.32) / 2, 0, 0.16, o - 0.15, trim, { sides: 12 }); }
    for (const d of [-5.1, 0, 5.1]) { const p = Q.at(c + d, 0, o - 0.3), t = Q.at(c + d * 1.04, 0, o + 0.75); K.beam([p[0], Y.deck, p[2]], [t[0], Y.deck + 3.6, t[2]], 0.06, 0.06, K.plain(WHITE), K.fine); } }
  // The string course that carries the balcony's line round both fronts.
  const sc = [[0, Y.bal + 0.05], [0.14, Y.bal + 0.1], [0.14, Y.bal + 0.45], [0, Y.bal + 0.5]]; K.around([N, X, S], sc, trim, { open: true }); K.around([N, X, S], sc.map(([o, y]) => [o, y + 0.95]), trim, { open: true });

  // ---- The floors above ----
  const win = (s, [y0, y1], w = 1.35, o = {}) => ({ s, w, y0, y1, back: 0.4, frame: sash, bars: [[0.33, 0.67], [0.7]], sill: trim, ...o });
  // Queen Street's plain ends, a window to each floor.
  for (const [a, b, s] of [[0, c - half, c - 9.7], [c + half, Q.L, c + 9.7]]) Q.wall([a, b, Y.bal, Y.head], rows.map(r => win(s, r, 1.3)), wall);
  // Its middle: the end piers, the wall set back behind the columns, floor and ceiling.
  for (const e of [-1, 1]) { const a = Math.min(c + e * open, c + e * half), b = Math.max(c + e * open, c + e * half); Q.box(a, b, Y.bal, Y.head, wall, -deep, bf, { bottom: false }); Q.band(a - 0.08, b + 0.08, Y.deck, Y.deck + 0.5, bf + 0.08, trim); Q.band(a - 0.06, b + 0.06, Y.head - 0.55, Y.head - 0.1, bf + 0.07, trim); }
  { const back = [], F = Q; for (const d of [-3.35, 0, 3.35]) rows.forEach((r, i) => back.push(win(c + d, r, i ? 1.75 : 1.65, { sill: null, bars: [[0.25, 0.5, 0.75], [0.72]] })));
    F.wall([c - open, c + open, Y.deck - 0.1, Y.head], back, shade, { o: -deep });
    for (const d of [-3.35, 0, 3.35]) { F.band(c + d - 1.2, c + d + 1.2, 14.45, 14.7, 0.3 - deep, trim); F.box(c + d - 1.15, c + d + 1.15, 14.05, 14.45, trim, -deep, 0.08 - deep, fine);
      for (const y of [17.75, 20.8]) { F.rect(c + d - 0.8, c + d + 0.8, y - 0.3, y + 0.3, 0.03 - deep, trim, K.fine); if (!d) F.disc(c, y, 0.13, 0.24, 0.05 - deep, shade); else for (let i = 0; i < 6; i++) { const p = t => [c + d + t * 0.5, y + 0.16 - 0.3 * (1 - t * t)], u = p(i / 3 - 1), v = p((i + 1) / 3 - 1); F.flat([u, v, [v[0], v[1] + 0.11], [u[0], u[1] + 0.11]], 0.05 - deep, shade, K.fine); } } }
    const flat = (y, dn, q) => K.quad(F.at(c - open, y, -deep), F.at(c + open, y, -deep), F.at(c + open, y, bf), F.at(c - open, y, bf), [0, dn, 0], q); flat(Y.head - 0.02, -1, shade); }
  // The four columns: a round base, a shaft with real flutes, and the scrolls of the capital.
  const drum = (s, y, r, o0, o1) => { const n = low ? 8 : 12, p = (i, o) => Q.at(s + Math.cos(i / n * 6.2832) * r, y + Math.sin(i / n * 6.2832) * r, o); for (let i = 0; i < n; i++) { const m = (i + 0.5) / n * 6.2832; K.quad(p(i, o0), p(i + 1, o0), p(i + 1, o1), p(i, o1), [Q.r[0] * Math.cos(m), Math.sin(m), Q.r[1] * Math.cos(m)], shaft); } Q.disc(s, y, 0.0, r, o1, shaft, { sides: n, run: K.rest }); Q.disc(s, y, r * 0.45, r * 0.62, o1 + 0.02, shade, { sides: n }); Q.disc(s, y, 0, r * 0.2, o1 + 0.02, shade, { sides: 8 }); };
  for (const d of [-5.02, -1.67, 1.67, 5.02]) {
    const s = c + d, o = -0.42, r = 0.62, foot = Y.deck + 0.42, cap = Y.head - 0.72, [x, z] = Q.xz(s, o);
    Q.box(s - 0.82, s + 0.82, Y.deck, Y.deck + 0.12, shaft, o - 0.82, o + 0.82, { bottom: false }); K.turned(x, z, [[0.8, Y.deck + 0.12], [0.82, Y.deck + 0.2], [0.72, Y.deck + 0.28], [0.74, Y.deck + 0.35], [r, foot]], shaft, { sides: 16 });
    if (low) K.post(x, z, r, r * 0.85, foot, cap + 0.2, shaft); else { const n = 20, p = (i, y, k) => { const t = i / (2 * n) * 6.2832, e = r * k * (i % 2 ? 0.91 : 1); return [x + Math.cos(t) * e, K.ground + y, z + Math.sin(t) * e]; }; for (let i = 0; i < 2 * n; i++) { const t = (i + 0.5) / (2 * n) * 6.2832; K.quad(p(i, foot, 1), p(i + 1, foot, 1), p(i + 1, cap + 0.2, 0.85), p(i, cap + 0.2, 0.85), [Math.cos(t), 0, Math.sin(t)], shaft); } }
    for (const e of [-1, 1]) drum(s + e * 0.62, cap + 0.18, 0.33, o - 0.6, o + 0.62); Q.box(s - 0.66, s + 0.66, cap + 0.2, cap + 0.52, shaft, o - 0.56, o + 0.58); Q.box(s - 0.8, s + 0.8, cap + 0.52, Y.head, trim, o - 0.7, o + 0.7);
  }
  // George Street: the middle three bays a little back between flat piers.
  { const a = g - 7.3, b = g + 7.3, ends = [[0, a, g - 9.9], [b, G.L, g + 9.9]]; for (const [p, q, s] of ends) G.wall([p, q, Y.bal, Y.head], rows.map(r => win(s, r, 1.3)), wall);
    G.wall([a, b, Y.bal, Y.head], [-4.7, 0, 4.7].flatMap(d => rows.map(r => win(g + d, r, 1.75, { bars: [[0.25, 0.5, 0.75], [0.72]] }))), wall, { o: -0.6 }); G.box(a, a + 0.02, Y.bal, Y.head, wall, -0.6, 0, { ends: 2 }); G.box(b - 0.02, b, Y.bal, Y.head, wall, -0.6, 0, { ends: 1 });
    K.quad(G.at(a, Y.bal, -0.6), G.at(b, Y.bal, -0.6), G.at(b, Y.bal, 0), G.at(a, Y.bal, 0), [0, 1, 0], trim); K.quad(G.at(a, Y.head, -0.6), G.at(b, Y.head, -0.6), G.at(b, Y.head, 0), G.at(a, Y.head, 0), [0, -1, 0], trim);
    for (const d of [-7.0, -2.35, 2.35, 7.0]) G.pilaster(g + d, Y.deck, Y.head, 0.95, wall, { o: -0.6, out: 0.35, cap: 0.6, foot: 0.45 }); }

  // ---- Architrave, frieze with the name, dentils, cornice and the plain parapet, carried round both fronts ----
  const p = (F, s, o) => F.xz(s, o), line = [N, p(Q, c - half, 0), p(Q, c - half, bf), p(Q, c + half, bf), p(Q, c + half, 0), X, S], opt = { open: true };
  K.around(line, [[-0.6, Y.head], [0.02, Y.head], [0.02, Y.head + 0.5], [0.1, Y.head + 0.55], [0.1, Y.head + 0.68], [0.0, Y.head + 0.72], [0.0, Y.corn - 0.35]], trim, opt);
  K.around(line, [[0, Y.corn - 0.35], [0.12, Y.corn - 0.3], [0.12, Y.corn], [0.38, Y.corn + 0.08], [0.85, Y.corn + 0.2], [0.85, Y.corn + 0.5], [1.05, Y.corn + 0.75], [1.05, Y.corn + 0.85], [0, Y.top]], trim, opt);
  for (const [F, a, b, o] of [[Q, 0, c - half, 0], [Q, c - half, c + half, bf], [Q, c + half, Q.L, 0], [G, 0, G.L, 0]]) F.row(a + 0.1, b - 0.1, 0.5, 0.26, Y.corn - 0.22, Y.corn + 0.06, trim, o + 0.1, o + 0.36);
  Q.text("BANK OF NEW SOUTH WALES", c, Y.head + 1.0, 0.56, dark, { o: bf + 0.04, gap: 0.3 }); for (const e of [-1, 1]) Q.disc(c + e * 5.95, Y.head + 1.28, 0.17, 0.3, bf + 0.04, dark);
  K.around([N, X, S], [[-0.05, Y.top - 0.1], [-0.05, Y.attic - 0.25], [0.08, Y.attic - 0.2], [0.08, Y.attic], [-0.55, Y.attic]], trim, opt);
  { const a = c - 6.2, b = c + 6.2, m = 1.7, h = Y.mid, pts = [[a, Y.top - 0.1], [b, Y.top - 0.1], [b, h - 0.35], [c + m, h - 0.1], [c + m, h + 0.2], [c - m, h + 0.2], [c - m, h - 0.1], [a, h - 0.35]]; Q.flat(pts, bf, trim); Q.flat(pts, -0.5, trim);
    const cope = [[b, Y.top], [b, h - 0.35], [c + m, h - 0.1], [c + m, h + 0.2], [c - m, h + 0.2], [c - m, h - 0.1], [a, h - 0.35], [a, Y.top]]; for (let i = 0; i + 1 < cope.length; i++) { const u = cope[i], v = cope[i + 1], ds = v[0] - u[0], dy = v[1] - u[1]; K.quad(Q.at(u[0], u[1], bf), Q.at(v[0], v[1], bf), Q.at(v[0], v[1], -0.5), Q.at(u[0], u[1], -0.5), [Q.r[0] * dy, -ds, Q.r[1] * dy], trim); }
    Q.disc(c, h - 0.75, 0.55, 0.78, bf + 0.06, shade); Q.disc(c, h - 0.75, 0, 0.5, bf + 0.04, trim); }

  // ---- The two sides against the neighbours, and the roof ----
  const side = K.grid("punched", STONE, { storey: 3.8, from: 1.2, top: Y.attic, bay: 4.2, ww: 0.28, wh: 0.4 }); K.walls([N, X, S, B], -1, Y.attic, side, i => i < 2);
  const roof = K.roofed(C("#a8a49b")); K.roofAt([N, X, S, B], Y.roof, roof);
  const P = (u, v) => [B[0] - 0.651 * u + 0.759 * v, B[1] - 0.759 * u - 0.651 * v], hut = [P(18, -1), P(24, -1), P(24, -23), P(18, -23)]; K.walls(hut, Y.roof - 0.1, 30.8, K.render(SHADE)); K.roofAt(hut, 30.8, roof);
}
