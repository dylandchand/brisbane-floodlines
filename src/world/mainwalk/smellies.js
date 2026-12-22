// Smellie's Building, 32 Edward Street: the hardware warehouse of Smellie & Co., 1895–96, Claude William Chambers
// (Queensland Heritage Register 600097; en.wikipedia.org/wiki/Smellie's_Building): red brick, three arched bays between
// pilasters on a dark brick base with a Greek key band, small pediments over the pilasters, and a raised middle with the
// firm's name and the year. By eye from Wikimedia Commons "Smellie's Building 01" and "02" and "Smellie & Co 05.2013 181".
// Heights: 2019 LiDAR, side walls 11 m, the raised middle 14 m, the long roof behind in three ridges, 9–12.5 m; the parts
// of the front between are shared out from the photographs. The carved door case is reduced to plain panels, the key
// pattern to blocks, and the lower part of the right-hand window, behind a tree in every photograph, is a guess.
import { C } from "./kit.js";

const BRICK = C("#bf8268"), RAMP = C("#a98468"), DARK = C("#6b4b43"), TRIM = C("#a3927a"), PLINTH = C("#8c7a72"), WHITE = C("#ece8dd"), BLUE = C("#4d6272"), IRON = C("#5f6467"), GLASS = C("#b9d0cb");

export default function (K, { ring }) {
  const A = ring[0], B = ring[1], D = ring[3], mid = [(A[0] + ring[2][0]) / 2, (A[1] + ring[2][1]) / 2];
  const F = K.front(A, B, mid), L = F.L, c = L / 2, n = [F.n[0], 0, F.n[1]];                // Edward Street; the hotel's end is on the right
  const brick = K.brick(BRICK), dark = K.brick(DARK), trim = K.render(TRIM), stone = K.stone(PLINTH), white = K.plain(WHITE), side = K.brick(RAMP);
  const Y = { base: 1.3, key: 1.7, arch: 7.35, cap: 8.15, frieze: 8.75, corn: 9.45, top: 10.05, par: 11.1 };
  const pil = [[0, 1.75], [6.4, 7.95], [L - 7.95, L - 6.4], [L - 1.75, L]], bays = [[(1.75 + 6.4) / 2, 2.9, Y.arch], [c, 3.5, 7.95], [L - (1.75 + 6.4) / 2, 2.9, Y.arch]];

  // The wall, each opening stepped back twice under its arch.
  F.wall([0, L, -1.5, Y.top], bays.map(([s, w, y]) => ({ s, w: w + 0.8, y0: -1.5, y1: y + 0.4, rise: w / 2 + 0.4, back: 0.22, glass: false, hood: { q: trim, w: 0.24, out: 0.12, gap: 0.42, key: 0.75 } })), brick);
  bays.forEach(([s, w, y], i) => {
    const low = i === 1 ? -0.2 : i ? Y.key : -0.2, bars = i === 1 ? [0.2, 0.4, 0.6, 0.8] : [0.25, 0.5, 0.75];
    const up = { s, w, y0: 4.75, y1: y, rise: w / 2, back: 0.24, frame: white, bars: [bars, [0.25, 0.5, 0.75]] };
    F.wall([s - w / 2 - 0.42, s + w / 2 + 0.42, -1.5, y + 0.42], [up, { s, w, y0: low, y1: 4.3, back: 0.24, frame: i === 1 ? K.plain(IRON) : white, bars: i === 1 ? [[0.5], [0.72]] : i ? [bars, [0.25, 0.5, 0.75]] : [[0.27, 0.73], [0.66]] }], brick, { o: -0.22 });
    F.band(s - w / 2, s + w / 2, 4.3, 4.75, 0.1 - 0.22, i === 1 ? trim : white);
    for (const e of [-1, 1]) F.box(Math.min(s + e * (w / 2 + 0.4), s + e * (w / 2 + 1.05)), Math.max(s + e * (w / 2 + 0.4), s + e * (w / 2 + 1.05)), y - w / 2 - 0.3, y - w / 2, trim, 0, 0.14);
  });
  // The left-hand door: two leaves, white panels on blue-grey, under a small curved head.
  { const [s] = bays[0], q = K.plain(BLUE), o = -0.42; F.box(s - 1.4, s + 1.4, -0.3, 2.65, q, o, o + 0.05); for (const e of [-1, 1]) { F.box(s + e * 0.36 - 0.25, s + e * 0.36 + 0.25, 0.15, 1.1, white, o + 0.05, o + 0.08, { run: K.fine }); F.box(s + e * 0.36 - 0.25, s + e * 0.36 + 0.25, 1.3, 2.4, white, o + 0.05, o + 0.08, { run: K.fine }); F.box(s + e * 0.78 - 0.07, s + e * 0.78 + 0.07, -0.3, 2.9, white, o, o + 0.14); }
    F.box(s - 1.45, s + 1.45, 2.65, 2.9, white, o, o + 0.16); F.hood({ s, w: 1.3, y0: 2.5, y1: 3.45, rise: 0.55 }, o, { q: white, w: 0.18, out: 0.12 }); }
  // Base: a stone foot, dark brick and the key band, broken by the openings that come down to the ground.
  for (const [a, b] of [[0, bays[0][0] - 1.85], [bays[0][0] + 1.85, c - 2.15], [c + 2.15, L]]) {
    F.box(a, b, -1.5, 0.25, stone, 0, 0.2); F.box(a, b, 0.25, Y.base, dark, 0, 0.13); F.box(a, b, Y.base, Y.key, trim, 0, 0.17); F.row(a, b, 0.3, 0.16, Y.base + 0.12, Y.key - 0.1, K.render(C("#6f6353")), 0.17, 0.18);
  }
  // Pilasters with their caps, frieze lettering, the cornice.
  for (const [a, b] of pil) { F.box(a, b, Y.key, Y.cap, brick, 0, 0.16, { bottom: false }); F.box(a, b, Y.cap, Y.frieze, trim, 0, 0.2); F.box(a - 0.06, b + 0.06, Y.frieze - 0.16, Y.frieze, trim, 0, 0.3); F.box(a, b, Y.frieze, Y.corn, brick, 0, 0.16); }
  F.text("HARDWARE", bays[0][0], 8.75, 0.42, white, { o: 0.05, gap: 0.42 }); F.text("MACHINERY", bays[2][0], 8.75, 0.42, white, { o: 0.05, gap: 0.42 });
  F.mould(0, L, [[0, Y.corn - 0.12], [0.2, Y.corn - 0.08], [0.24, Y.corn + 0.16], [0.6, Y.corn + 0.32], [0.6, Y.corn + 0.48], [0.72, Y.top - 0.04], [0, Y.top + 0.08]], trim, { m0: 0, m1: 0 }); F.row(0, L, 0.36, 0.18, Y.corn + 0.02, Y.corn + 0.2, trim, 0.2, 0.42);
  // The parapet, its end piers under little pediments, and the raised middle.
  const wide = [pil[1][0], pil[2][1]], par = (a, b, y1) => { F.box(a, b, Y.top, y1, brick, -0.4, 0.02, { back: true }); F.box(a, b, y1, y1 + 0.13, trim, -0.46, 0.1, { back: true }); };
  par(1.75, wide[0], Y.par); par(wide[1], L - 1.75, Y.par); F.band(1.75, wide[0], 10.35, 10.45, 0.07, trim); F.band(wide[1], L - 1.75, 10.35, 10.45, 0.07, trim);
  const pier = (a, b, y0, y1) => { F.box(a, b, y0, y1, brick, -0.5, 0.16, { back: true }); F.pediment(a - 0.02, b + 0.02, y1 - 0.62, 0.34, { o: 0.16, out: 0.26, t: 0.16, field: trim, trim, over: 0.12 }); F.box(a - 0.05, b + 0.05, y1 - 0.8, y1 - 0.62, trim, 0.1, 0.36); F.box(a - 0.08, b + 0.08, y1, y1 + 0.16, trim, -0.58, 0.24, { back: true }); };
  for (const i of [0, 3]) pier(...pil[i], Y.top, 11.75); for (const i of [1, 2]) pier(...pil[i], Y.top, 13.6);
  { const a = pil[1][1], b = pil[2][0], cap = [[a, 13.2], [c, 13.95], [b, 13.2]];
    F.flat([[a, Y.top], [b, Y.top], ...cap.slice().reverse()], 0.02, brick); K.quad(F.at(a, Y.top, -0.4), F.at(b, Y.top, -0.4), F.at(b, 13.2, -0.4), F.at(a, 13.2, -0.4), [-n[0], 0, -n[2]], brick); K.quad(F.at(a, 13.2, -0.4), F.at(b, 13.2, -0.4), F.at(c, 13.95, -0.4), F.at(c, 13.95, -0.4), [-n[0], 0, -n[2]], brick);
    for (let i = 0; i < 2; i++) { const [p, q] = [cap[i], cap[i + 1]], up = [F.r[0] * (i ? 0.2 : -0.2), 1, F.r[1] * (i ? 0.2 : -0.2)]; K.quad(F.at(p[0], p[1], 0.14), F.at(q[0], q[1], 0.14), F.at(q[0], q[1] + 0.13, 0.14), F.at(p[0], p[1] + 0.13, 0.14), n, trim); K.quad(F.at(p[0], p[1] + 0.13, -0.46), F.at(q[0], q[1] + 0.13, -0.46), F.at(q[0], q[1] + 0.13, 0.14), F.at(p[0], p[1] + 0.13, 0.14), up, trim); K.quad(F.at(p[0], p[1], 0), F.at(q[0], q[1], 0), F.at(q[0], q[1], 0.14), F.at(p[0], p[1], 0.14), up.map(v => -v), trim); }
    F.band(a, b, 10.35, 10.45, 0.09, trim); F.mould(a, b, [[0.02, 11.75], [0.14, 11.78], [0.14, 11.95], [0.02, 12.0]], trim); F.mould(a, b, [[0.02, 12.38], [0.2, 12.45], [0.28, 12.58], [0.02, 12.66]], trim);
    const w = F.text("SMELLIE & C", c - 0.25, 10.68, 0.78, white, { o: 0.09, run: K.rest, gap: 0.2 }); F.text("O", c - 0.25 + w / 2 + 0.36, 11.06, 0.4, white, { o: 0.09, run: K.rest }); F.text("A . 1895 . D", c, 12.86, 0.34, white, { o: 0.07, gap: 0.4 }); }
  { const [x, z] = F.xz(c, -0.9); K.post(x, z, 0.07, 0.04, 12, 18.5, K.plain(C("#c9cbc9")), { sides: 6 }); }
  // The glass canopy over the middle door, on steel arms.
  F.box(c - 2.05, c + 2.05, 4.0, 4.12, K.plain(GLASS), 0.02, 2.3); for (const e of [-1.7, -0.6, 0.6, 1.7]) F.box(c + e - 0.05, c + e + 0.05, 3.78, 4.3, K.plain(IRON), 0, 2.2, { run: K.fine, back: true }); F.box(c - 2.05, c + 2.05, 3.86, 4.02, K.plain(IRON), 2.22, 2.34, { back: true });

  // Side and back walls, and the roof in three ridges running back from the street (u back, s across).
  const U = Math.hypot(D[0] - A[0], D[1] - A[1]) > 30 ? 39.6 : 39.6, P = (s, u) => F.xz(s, -u), at = (s, u, y) => F.at(s, y, -u), up = [0, 1, 0], R = [F.r[0], 0, F.r[1]], Rn = [-F.r[0], 0, -F.r[1]];
  const wall = (s, d) => { const hint = d > 0 ? R : Rn; K.quad(at(s, 0, -1.5), at(s, U, -1.5), at(s, U, 10.6), at(s, 0, 10.6), hint, side); K.quad(at(s, 0, 10.6), at(s, 3.2, 10.6), at(s, 0, 11.7), at(s, 0, 11.7), hint, side); K.quad(at(s - d * 0.35, 0, 8.6), at(s - d * 0.35, U, 8.6), at(s - d * 0.35, U, 10.6), at(s - d * 0.35, 0, 10.6), hint.map(v => -v), side); K.quad(at(s - d * 0.35, 0, 10.6), at(s - d * 0.35, U, 10.6), at(s, U, 10.6), at(s, 0, 10.6), up, trim); };
  wall(0, -1); wall(L, 1);
  K.quad(at(0, U, -1.5), at(L, U, -1.5), at(L, U, 11.2), at(0, U, 11.2), [-n[0], 0, -n[2]], side);
  const tin = K.roofed(C("#9aa0a0")), hs = [[0.35, 10.1], [4.8, 8.9], [8.0, 10.4], [8.0, 11.2], [c, 12.5], [L - 8.0, 11.2], [L - 8.0, 10.4], [L - 4.8, 8.9], [L - 0.35, 10.1]];
  for (let i = 0; i + 1 < hs.length; i++) { const [[s0, h0], [s1, h1]] = [hs[i], hs[i + 1]], stand = s0 === s1; K.quad(at(s0, 0.4, h0), at(s1, 0.4, h1), at(s1, U, h1), at(s0, U, h0), stand ? (i < 4 ? Rn : R) : up, stand ? K.plain(C("#7d8a8c")) : tin, stand ? K.rest : K.roof); }
}
