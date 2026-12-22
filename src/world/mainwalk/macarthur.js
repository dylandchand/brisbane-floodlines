// MacArthur Chambers, corner of Queen and Edward Streets: the AMP building of 1931–34, F. R. Hall, nine storeys and an
// attic (Queensland Heritage Register 600147; en.wikipedia.org/wiki/MacArthur_Chambers): granite base, Helidon
// freestone, arched ground storey with giant columns at the Queen Street door, a statue group in a niche over it,
// pedimented first-floor windows, plain floors between banded corner strips, a two-storey colonnade and a heavy
// cornice.
// Rhythm, window counts and colours by eye from Wikimedia Commons: "MacArthur Chambers, Brisbane, Queensland 01" and
// "02", "MacArthur Chambers, Brisbane, 2025, 01" to "03", "Macarthur Chambers Edward St Brisbane P1180186" and
// "P1180187", "Apple Store, Brisbane 01.2014". Heights: 2019 LiDAR, parapet 45–46 m, raised middle 47–48 m, the strip
// behind 13 m; the storeys are shared out between them, not measured. The carving is left out, and the statues are
// plain figures.
// Its upper windows are lit after dark as homes are: Wikipedia has an apartment hotel in the building (2016).
import { C } from "./kit.js";

const STONE = C("#d3b99b"), PALE = C("#decab0"), PINK = C("#c09a84"), GRANITE = C("#8d8984"), BRONZE = C("#3b352d"), SASH = C("#4a4b48"), MARBLE = C("#d9cfbd"), PLANT = C("#c9cdcf");

export default function (K, { ring, shops }) {
  const [A, B, Cc, D] = ring, mid = [(A[0] + Cc[0]) / 2, (A[1] + Cc[1]) / 2];
  const wall = K.stone(STONE), trim = K.stone(PALE), pink = K.stone(PINK), base = K.stone(GRANITE), bronze = K.plain(BRONZE), sash = K.plain(SASH);
  const Y = { base: 1.1, arch: 6.7, ent: 7.6, floor1: 9.4, two: 14.5, step: 3.88, col: 33.9, corn: 42.2, roof: 44.3, top: 45.7 };
  const win = (s, y, w, h, o = {}) => ({ s, w, y0: y, y1: y + h, back: 0.35, home: true, frame: sash, bars: [w > 1.05 ? [0.33, 0.67] : [0.5], [0.62]], ...o });

  // One street front. pav: the end pavilions' width; mid0, mid1: the middle part; wins: the plain windows; arches.
  const front = (F, { pav, m0, m1, wins, pairMid, arches, pairs, cols, strips }) => {
    const L = F.L, holes = [];
    // Ground storey: arches down to the base course, a door in the middle on Queen Street.
    for (const a of arches) {
      const h = { s: a.s, w: a.w || 2.5, y0: a.door ? 0.05 : Y.base + 0.15, y1: Y.arch, rise: (a.w || 2.5) / 2, back: 0.6, frame: bronze, bars: [[0.33, 0.67], a.door ? [0.52] : [0.4, 0.78]], hood: { q: trim, w: 0.36, out: 0.1, key: 0.25 } };
      holes.push(h);
    }
    F.wall([0, L, 0, Y.ent], holes, wall);
    // the granite base between the openings
    let s = 0; for (const h of holes.slice().sort((a, b) => a.s - b.s)) { const e = h.s - h.w / 2 - 0.02; if (e > s) F.box(s, e, -1.2, Y.base, base, 0, 0.14); s = h.s + h.w / 2 + 0.02; if (h.y0 > 0.5) F.box(e, s, -1.2, Y.base, base, 0, 0.14); }
    F.box(s, L, -1.2, Y.base, base, 0, 0.14);
    const corner = { m0: F.first ? null : 1, m1: F.first ? 1 : null };
    F.mould(0, L, [[0, Y.ent - 0.2], [0.12, Y.ent - 0.2], [0.12, Y.ent + 0.55], [0.3, Y.ent + 0.7], [0.62, Y.ent + 0.95], [0.62, Y.ent + 1.15], [0, Y.ent + 1.2]], pink, corner);
    F.row(0.2, L - 0.2, 0.42, 0.2, Y.ent + 0.5, Y.ent + 0.78, pink, 0.1, 0.34);
    for (const c of cols) F.column(c, Y.base - 0.1, Y.ent - 0.15, 0.36, 0.28, pink, { cap: 0.5 });
    // First floor: a window under a pediment on a small balustrade in every bay; pairs in the pavilions.
    const up = [], wide = 1.35;
    const first = (c, w, niche) => {
      if (niche) { up.push({ s: c, w: 2.3, y0: Y.floor1 + 0.6, y1: Y.floor1 + 4.1, rise: 1.15, back: 0.8, frame: bronze, bars: [[0.5], [0.66]], hood: { q: trim, w: 0.3, out: 0.12, key: 0.3 } }); return; }
      up.push(win(c, Y.floor1 + 0.7, w, 2.5));
      F.box(c - w / 2 - 0.42, c - w / 2 - 0.14, Y.floor1 + 0.4, Y.floor1 + 3.4, trim, 0, 0.16); F.box(c + w / 2 + 0.14, c + w / 2 + 0.42, Y.floor1 + 0.4, Y.floor1 + 3.4, trim, 0, 0.16);
      F.band(c - w / 2 - 0.55, c + w / 2 + 0.55, Y.floor1 + 3.4, Y.floor1 + 3.66, 0.34, trim);
      K.quad(F.at(c - w / 2 - 0.6, Y.floor1 + 3.66, 0.3), F.at(c + w / 2 + 0.6, Y.floor1 + 3.66, 0.3), F.at(c, Y.floor1 + 4.25, 0.3), F.at(c, Y.floor1 + 4.25, 0.3), [F.n[0], 0, F.n[1]], trim);
      for (const e of [-1, 1]) K.quad(F.at(c + e * (w / 2 + 0.6), Y.floor1 + 3.66, 0), F.at(c + e * (w / 2 + 0.6), Y.floor1 + 3.66, 0.36), F.at(c, Y.floor1 + 4.32, 0.36), F.at(c, Y.floor1 + 4.32, 0), [F.r[0] * e, 1, F.r[1] * e], trim);
      F.row(c - w / 2 - 0.3, c + w / 2 + 0.3, 0.26, 0.13, Y.floor1 - 0.42, Y.floor1 + 0.36, trim, 0.1, 0.24);
    };
    for (const p of [pav / 2, L - pav / 2]) { for (const e of [-0.78, 0.78]) up.push(win(p + e, Y.floor1 + 0.7, 0.95, 2.5)); F.band(p - 1.6, p + 1.6, Y.floor1 + 3.4, Y.floor1 + 3.7, 0.3, trim); }
    for (const c of pairs) first(c.s, wide, c.niche);
    // Five plain floors, then two behind the colonnade.
    const sill = trim;
    for (let i = 0; i < 5; i++) {
      const y = Y.two + 0.95 + i * Y.step;
      for (const p of [pav / 2, L - pav / 2]) { for (const e of [-0.72, 0.72]) up.push(win(p + e, y, 0.9, 2.05)); F.box(p - 1.35, p + 1.35, y - 0.2, y, sill, 0, 0.16); F.rect(p - 1.1, p + 1.1, y - 1.15, y - 0.75, 0.03, trim); }
      for (const c of wins) up.push(...(c === pairMid ? [win(c - 0.62, y, 0.85, 2.05, { sill }), win(c + 0.62, y, 0.85, 2.05, { sill })] : [win(c, y, 1.3, 2.05, { sill })]));
    }
    for (let i = 0; i < 2; i++) {
      const y = Y.col + 0.75 + i * 4.0;
      for (const p of [pav / 2, L - pav / 2]) { for (const e of [-0.72, 0.72]) up.push(win(p + e, y, 0.9, 2.3)); F.box(p - 1.35, p + 1.35, y - 0.2, y, sill, 0, 0.16); }
      for (const c of wins) if (c < m0 || c > m1) up.push(win(c, y, 1.3, 2.3, { sill }));
    }
    // The middle of the two top floors is set back 0.7 m behind the colonnade.
    F.wall([[0, Y.ent], [L, Y.ent], [L, Y.corn], [m1, Y.corn], [m1, Y.col], [m0, Y.col], [m0, Y.corn], [0, Y.corn]], up, wall);
    const deep = 0.75, in_ = [], n3 = [0, 1, 2].map(i => m0 + (m1 - m0) * (i + 0.5) / 3);
    for (const c of n3) for (let i = 0; i < 2; i++) for (const e of [-0.72, 0.72]) in_.push(win(c + e, Y.col + 0.75 + i * 4.0, 1.0, 2.3, { back: 0.25 }));
    F.wall([m0, m1, Y.col, Y.corn], in_, wall, { o: -deep });
    F.rect(m0, m1, Y.col + 3.35, Y.col + 4.35, -deep + 0.06, trim);
    for (const [e, d] of [[m0, 1], [m1, -1]]) K.quad(F.at(e, Y.col, 0), F.at(e, Y.col, -deep), F.at(e, Y.corn, -deep), F.at(e, Y.corn, 0), [F.r[0] * d, 0, F.r[1] * d], wall);
    K.quad(F.at(m0, Y.col, 0), F.at(m1, Y.col, 0), F.at(m1, Y.col, -deep), F.at(m0, Y.col, -deep), [0, 1, 0], wall);
    K.quad(F.at(m0, Y.corn, 0.1), F.at(m1, Y.corn, 0.1), F.at(m1, Y.corn, -deep), F.at(m0, Y.corn, -deep), [0, -1, 0], trim);
    const w3 = (m1 - m0) / 3;
    for (let i = 0; i <= 3; i++) for (const e of i === 0 ? [0.45] : i === 3 ? [-0.45] : [-0.45, 0.45]) F.column(m0 + w3 * i + e, Y.col + 0.1, Y.corn, 0.36, -0.25, trim, { cap: 0.75, foot: 0.3, wide: 1.25 });
    // The balcony under it on brackets, and the string course that carries it round.
    F.band(m0 - 0.5, m1 + 0.5, Y.col - 0.95, Y.col + 0.1, 0.55, trim);
    F.row(m0, m1, 1.35, 0.3, Y.col - 1.6, Y.col - 0.95, trim, 0, 0.5, K.rest);
    F.mould(0, L, [[0, Y.col - 0.85], [0.12, Y.col - 0.8], [0.22, Y.col - 0.3], [0.22, Y.col - 0.05], [0, Y.col]], trim, corner);
    F.mould(0, L, [[0, Y.two - 0.3], [0.2, Y.two - 0.2], [0.2, Y.two + 0.05], [0, Y.two + 0.12]], trim, corner);
    F.mould(0, L, [[0, Y.floor1 - 0.5], [0.16, Y.floor1 - 0.5], [0.16, Y.floor1 + 0.4], [0, Y.floor1 + 0.45]], trim, corner);
    // Banded strips: blocks 0.56 m high with a dark joint between, up the corners and either side of the middle.
    if (K.low) for (const [a, b] of strips) for (const [y0, y1] of [[Y.floor1 + 0.5, Y.two - 0.35], [Y.two + 0.2, Y.col - 1.0], [Y.col + 0.1, Y.corn]]) F.box(a, b, y0, y1, wall, 0, 0.09, { top: false, bottom: false });
    else for (const [a, b] of strips) for (let y = Y.floor1 + 0.5; y < Y.corn - 0.3; y += 0.58) { if (Math.abs(y - Y.two) < 0.35 || (y > Y.col - 1.2 && y < Y.col + 0.1)) continue; F.box(a, b, y, y + 0.5, wall, 0, 0.09); }
    // Entablature, dentils, cornice, parapet, and the parapet's raised middle.
    F.mould(0, L, [[0, Y.corn], [0.12, Y.corn], [0.12, Y.corn + 0.75], [0.35, Y.corn + 0.95], [1.05, Y.corn + 1.25], [1.05, Y.corn + 1.6], [1.25, Y.corn + 1.85], [1.25, Y.corn + 2.05], [0.1, Y.corn + 2.15]], trim, corner);
    F.row(0, L, 0.5, 0.26, Y.corn + 0.72, Y.corn + 1.05, trim, 0.1, 0.5);
    F.mould(0, L, [[0.1, Y.corn + 2.1], [0.1, Y.top - 0.25], [0.25, Y.top - 0.2], [0.25, Y.top], [-0.45, Y.top], [-0.45, Y.roof]], trim, corner);
    F.box(m0 - 0.4, m1 + 0.4, Y.top - 0.1, 47.3, trim, -0.7, 0.22, { back: true }); F.band(m0 - 0.6, m1 + 0.6, 47.05, 47.45, 0.4, trim);
  };

  const Q = K.front(A, B, mid), E = K.front(D, A, mid);
  Q.first = true;                                       // Queen Street's right end meets Edward Street's left end at the corner
  const cQ = Q.L / 2, cE = E.L / 2;
  front(Q, { pav: 4.7, m0: 5, m1: Q.L - 5, wins: [cQ - 7.9, cQ - 3.95, cQ, cQ + 3.95, cQ + 7.9], pairMid: null,
    arches: [{ s: 2.35 }, { s: cQ - 5.7 }, { s: cQ, door: true }, { s: cQ + 5.7 }, { s: Q.L - 2.35 }],
    pairs: [{ s: cQ - 7.9 }, { s: cQ - 3.95 }, { s: cQ, niche: true }, { s: cQ + 3.95 }, { s: cQ + 7.9 }],
    cols: [cQ - 9, cQ - 8, cQ - 3.4, cQ - 2.4, cQ + 2.4, cQ + 3.4, cQ + 8, cQ + 9], strips: [[0.05, 1.0], [3.7, 4.65], [Q.L - 4.65, Q.L - 3.7], [Q.L - 1.0, Q.L - 0.05]] });
  front(E, { pav: 4.7, m0: cE - 5.6, m1: cE + 5.6, wins: [6.9, 10.4, cE - 3.6, cE, cE + 3.6, E.L - 10.4, E.L - 6.9], pairMid: cE,
    arches: [2.35, 6.9, 10.4, cE - 3.75, cE, cE + 3.75, E.L - 10.4, E.L - 6.9, E.L - 2.35].map(s => ({ s, w: 2.2 })),
    pairs: [6.9, 10.4, cE - 3.6, cE, cE + 3.6, E.L - 10.4, E.L - 6.9].map(s => ({ s })),
    cols: [], strips: [[0.05, 1.0], [3.7, 4.65], [cE - 6.7, cE - 5.65], [cE + 5.65, cE + 6.7], [E.L - 4.65, E.L - 3.7], [E.L - 1.0, E.L - 0.05]] });
  // The statue group in the niche (Commons: "MacArthur Chambers, Brisbane, 2025, 01"): a standing figure between two seated.
  for (const [s, h, r] of [[0, 2.5, 0.34], [-0.8, 1.35, 0.42], [0.8, 1.35, 0.42]]) { const [x, z] = Q.xz(cQ + s, s ? -0.05 : -0.15), y = Y.floor1 + 0.6; K.turned(x, z, [[r, y], [r * 0.95, y + h * 0.35], [r * 0.7, y + h * 0.6], [r * 0.8, y + h * 0.75], [0.1, y + h * 0.84], [0.15, y + h * 0.92], [0.01, y + h]], K.render(MARBLE), { sides: 8 }); }
  // The shop's name over the door, as the map has it, in plain letters (the arches hide the drawn shopfront's own sign).
  if (shops[0]) Q.text(shops[0], cQ, 4.05, 0.3, K.plain(C("#e9e6dc")), { o: -0.45 });

  // Backs: plain walls with the shader's own windows; the tower is 24.5 m deep from Edward Street, a 13 m strip behind.
  const back = K.grid("punched", STONE, { storey: 3.88, from: 5.5, top: Y.roof + 1.2, bay: 3.4, ww: 0.4, wh: 0.52, flags: 4 });
  const t = 24.5 / Q.L, u = 24.5 / Math.hypot(Cc[0] - D[0], Cc[1] - D[1]), B2 = [A[0] + (B[0] - A[0]) * t, A[1] + (B[1] - A[1]) * t], C2 = [D[0] + (Cc[0] - D[0]) * u, D[1] + (Cc[1] - D[1]) * u];
  K.walls([A, B, C2, D], 0, Y.top, back, e => e !== 2);
  K.walls([A, B, Cc, D], 9, Y.top, back, e => e !== 1);
  const cap = K.roofed(C("#a8a49b"));
  K.roofAt([A, B, Cc, D], Y.roof, cap);
  // Lift and plant rooms, pale grey, where the LiDAR has them (47–48 m over the middle).
  const P = K.front(D, A, mid), pl = K.plain(PLANT);
  P.box(13, 27, Y.roof, 47.8, pl, -19, -8, { back: true }); 
}
