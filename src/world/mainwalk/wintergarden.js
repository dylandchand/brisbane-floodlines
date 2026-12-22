// The Wintergarden, Queen Street Mall: a shopping centre of 1982 whose Mall front was hung in 2012 with a deep screen of
// cut and coloured metal by Studio 505, over a steel awning with an arched glass canopy at the main doors
// (en.wikipedia.org/wiki/Wintergarden,_Brisbane). So it stands here as it is now, not as it was in the 2011 flood.
// By eye from Wikimedia Commons: "Wintergarden facade in Queen Street Mall, Brisbane, 2019, 04", "Wintergarden facade
// Queen Street Mall Brisbane P1270101" and "P1270103", "Wintergarden Queen Street Mall, Brisbane 01" and "02",
// "Wintergarden, Brisbane, 2023 (01)", "Wall Queen St Brisbane 1 (31069642616)". The artwork is not copied: the webs,
// coloured pieces and folded wings are a pattern of our own from a fixed seed, in its colours and at about its size.
// Heights: 2019 LiDAR: front 27–28 m, roofs 22, 26 and 31 m, awning 5–6.4 m over the Mall. The walls away from the Mall
// are plain, and the canopy's place is judged from photographs and the mapped doors.
import { C } from "./kit.js";

const BACK = C("#4a5153"), PALE = C("#cfc8ba"), GLASS = C("#b4cfc3"), LID = C("#8b99a3"), LID2 = C("#6d7e90"), STEEL = C("#5d666b"), WHITE = C("#d9dad4");
const SILVER = ["#b9bfc3", "#9fa9b0", "#cbcdca"], WARM = ["#c9c6b2", "#c68f4e", "#aeb45c", "#8d8f8a", "#c4bda6", "#a9a0b2"], BRIGHT = ["#7f8d86", "#9da24c", "#b9874f", "#66795f", "#b5b09a", "#a3a558", "#8a8496", "#55696a", "#b98a4a", "#a2604c"], WING = ["#d8c6c0", "#a9806f", "#dcdbd6", "#98604f"];

export const CUT = 7.0;
export const STREET = { wall: C("#d6d0c1"), storey: 4.3, bay: 4, ww: 0.86, wh: 0.7 };   // the wide panes are for phones, which have no shopfronts

export default function (K, { ring }) {
  const E = ring[ring.length - 1], R = ring[1], mid = [52, -319], F = K.front(E, R, mid), L = F.L, low = K.low;
  let seed = 334; const rnd = () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; };
  const Y = { aw: 7.6, foot: 8.05, top: 27.6, roof: 26 }, arch = { a: 52, b: 80, rise: 2.7 };
  const over = s => s > arch.a && s < arch.b ? Math.sin((s - arch.a) / (arch.b - arch.a) * Math.PI) * arch.rise : 0;
  const paints = l => l.map(c => K.render(C(c))), pick = l => l[Math.floor(rnd() * l.length)];
  const silver = paints(SILVER), warm = paints(WARM), bright = paints(BRIGHT), wing = paints(WING), steel = K.plain(STEEL);

  // ---- The block behind: walls from the LiDAR's roof levels, with plain windows away from the Mall ----
  const roof = K.roofed(C("#b9b8b2")), side = top => K.grid("punched", PALE, { storey: 4.6, from: 2.1, top, bay: 4.4, ww: 0.42, wh: 0.5 });
  const P = (u, v) => [29.8 - 0.758 * u - 0.652 * v, -362.1 + 0.652 * u - 0.758 * v];      // u toward the Regent, v (negative) back from the Mall
  const mass = (p, y0, y1, skip) => { K.walls(p, y0, y1, side(y1), skip); K.roofAt(p, y1 - 0.9, roof); };
  // The Mall end's own wall is the screen's backing, so it is left out here.
  const J = P(-0.95, -47); mass([E, R, ring[2], ring[4], J, ring[11], ring[12], ring[13]], CUT, Y.top - 0.6, i => i === 0);
  mass([...ring.slice(4, 11), J], CUT, 22.9, i => i === 7);
  mass([P(-1.7, -90.3), P(19, -90.3), P(19, -47), P(-0.6, -47)], 22, 26.6); mass([P(-1.5, -84), P(9.5, -84), P(9.5, -47), P(-0.6, -47)], 26, 31.4);
  mass([P(40, -46.8), P(46.8, -46.8), P(46.8, -19), P(40, -19)], 26, 31.4); mass([P(0.5, -46.8), P(7.5, -46.8), P(7.5, -31), P(0.5, -31)], 26, 32.2);

  // ---- The backing: dark, with the pale green glass over the shops below it ----
  F.rect(0, L, CUT, Y.aw + 0.5, 0.02, K.plain(GLASS)); F.rect(0, L, Y.aw + 0.5, Y.top, 0.02, K.plain(BACK));
  F.box(0, L, Y.top - 0.12, Y.top, steel, -0.6, 1.0, { bottom: false }); for (const s of [0, L - 0.1]) F.box(s, s + 0.1, Y.foot, Y.top - 0.12, steel, 0, 0.95);

  // ---- The screen: a honeycomb of points shaken loose, its cells' holes shrunk by chance so what is left is an
  // uneven web. cell(i, j) is a middle, a node lies between three of them, and w is how far a hole stands off it. ----
  const comb = (size, shake) => {
    const nx = Math.ceil(L / size) + 2, ny = Math.ceil((Y.top - Y.foot) / (size * 0.866)) + 2, at = [];
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) { const s = (i - 0.5 + (j % 2) / 2) * size, y = Y.foot + (j - 0.5) * size * 0.866; at.push([s + (rnd() - 0.5) * shake * size + Math.sin(y * 0.55 + s * 0.09) * size * 0.5, y + (rnd() - 0.5) * shake * size + Math.sin(s * 0.31) * size * 0.45]); }
    const id = (i, j) => i < 0 || j < 0 || i >= nx || j >= ny ? -1 : j * nx + i, up = (i, j) => [id(i - 1 + j % 2, j + 1), id(i + j % 2, j + 1)], node = (a, b, c) => a < 0 || b < 0 || c < 0 ? null : { p: [0, 1].map(k => (at[a][k] + at[b][k] + at[c][k]) / 3), t: [a, b, c] };
    const A = (i, j) => node(id(i, j), id(i + 1, j), up(i, j)[1]), B = (i, j) => node(id(i, j), ...up(i, j));
    return { nx, ny, at, id, up, A, B };
  };
  const hold = p => [Math.min(L - 0.1, Math.max(0.1, p[0])), Math.min(Y.top - 0.12, Math.max(Y.foot + over(p[0]), p[1]))];
  const piece = (pts, o, q, run) => { const p = pts.map(hold); for (let k = 1; k + 1 < p.length; k++) { const a = p[0], b = p[k], c = p[k + 1]; if (Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1])) > 0.035) F.flat([a, b, c], o, q, run); } };
  const lerp = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  const web = (size, o, w0, w1, drop, paint) => {
    const G = comb(size, 1.0), w = G.at.map(() => w0 + (w1 - w0) * rnd() ** 1.6), h = (n, c) => lerp(n.p, G.at[c], w[c]);
    for (let j = 0; j < G.ny; j++) for (let i = 0; i < G.nx; i++) {
      const a = G.id(i, j), n1 = G.A(i, j), n2 = G.B(i, j), q = paint(G.at[a]);
      for (const n of [n1, n2]) if (n) piece(n.t.map(c => h(n, c)), o, q, K.fine);
      const [ul, ur] = G.up(i, j), low3 = j > 0 ? G.B(i + j % 2, j - 1) : null;            // the node under the edge to the right
      for (const [b, m, n] of [[G.id(i + 1, j), n1, low3], [ur, n1, n2], [ul, n2, i > 0 ? G.A(i - 1, j) : null]])
        if (b >= 0 && m && n && m.t.includes(b) && n.t.includes(a) && n.t.includes(b) && rnd() > drop) piece([h(m, a), h(n, a), h(n, b), h(m, b)], o, q, K.fine);
    }
  };
  // Which colour is where drifts along the front, as the real one's does.
  const zone = ([s, y], n) => { const v = Math.sin(s * 0.13 + 1.3) + Math.sin(y * 0.31 + s * 0.05) + Math.sin(s * 0.37 - y * 0.22) * 0.8; return Math.floor((v + 2.8) / 5.6 * n * 0.999); }, drift = l => p => l[rnd() < 0.3 ? Math.floor(rnd() * l.length) : Math.max(0, Math.min(l.length - 1, zone(p, l.length)))];
  // Coloured pieces behind it, five-cornered and no two alike.
  for (let k = 0, n = low ? 330 : 720; k < n; k++) { const s = (k + rnd()) / n * L, y = Y.foot + rnd() * (Y.top - Y.foot), z = 0.55 + rnd() ** 2 * 1.1, t = rnd() * 6.28; if (y < Y.foot + over(s) + z * 0.6) continue; piece([0, 1, 2, 3, 4].map(i => { const u = t + (i + rnd() * 0.7) * 1.2566, r = z * (0.55 + rnd() * 0.6); return [s + Math.cos(u) * r, y + Math.sin(u) * r]; }), 0.26 + (k % 5) * 0.03, drift(bright)([s, y]), K.rest); }
  web(low ? 2.3 : 1.5, 0.95, 0.05, 0.4, 0.13, () => pick(silver));
  // Strands: long bent strips crossing each other at every angle, which break the web's cells into a tangle.
  const strands = (n, len, w0, w1, o, paint, level = 7) => { for (let k = 0; k < n; k++) {
    let s = rnd() * L, y = Y.foot + 0.5 + rnd() * (Y.top - Y.foot - 1), a = (rnd() - 0.5) * level, w = w0 + rnd() * (w1 - w0); const m = low ? 4 : 7, bend = (rnd() - 0.5) * 1.8 / m, q = paint([s, y]);
    for (let i = 0; i < m; i++) { const d = len / m, s1 = s + Math.cos(a) * d, y1 = y + Math.sin(a) * d, v = w * (1 - 0.7 / m), x = -Math.sin(a) / 2, z = Math.cos(a) / 2; if (s1 < 0.4 || s1 > L - 0.4 || y1 > Y.top - 0.4 || y1 < Y.foot + over(s1) + 0.3) break; piece([[s - x * w, y - z * w], [s1 - x * v, y1 - z * v], [s1 + x * v, y1 + z * v], [s + x * w, y + z * w]], o, q, K.fine); s = s1; y = y1; w = v; a += bend + (rnd() - 0.5) * 0.3; }
  } };
  strands(low ? 80 : 120, 9, 0.16, 0.42, 0.6, drift(warm)); strands(low ? 40 : 75, 8, 0.1, 0.3, 1.0, () => pick(silver)); strands(14, 16, 0.4, 0.66, 1.03, () => silver[1], 1.2);
  // Pairs of folded wings standing out from it.
  for (let k = 0; k < 34; k++) {
    const s = 2 + rnd() * (L - 4), y = Y.foot + over(s) + 1.6 + rnd() * 15, z = 0.8 + rnd() * 0.8, t = rnd() * 6.28, q = pick(wing), X = [Math.cos(t), Math.sin(t)], T = [-X[1], X[0]], at = (a, b, o) => F.at(s + X[0] * a * z + T[0] * b * z, y + X[1] * a * z + T[1] * b * z, 1.05 + o * z);
    for (const e of [-1, 1]) for (const [p, r, m] of [[[0.05, 0.55], [0.95, 0.95], [0.8, 0.12]], [[0.05, -0.5], [0.6, -0.75], [0.8, 0.0]]]) K.quad(at(0, p[1] * 0.2, 0), at(e * p[0], p[1], 0.05), at(e * r[0], r[1], 0.42), at(e * m[0], m[1], 0.3), [F.n[0], 0, F.n[1]], q, K.fine);
  }

  // ---- The awning: a flat lid on steel rafters, and the arched glass canopy over the main doors ----
  const lid = K.plain(LID), lid2 = K.plain(LID2), pale = K.plain(WHITE);
  for (const [a, b] of [[8, arch.a], [arch.b, L]]) {
    F.box(a, b, Y.aw + 0.22, Y.aw + 0.3, lid, 0, 2.9, { back: false }); F.rect(a, b, Y.aw - 0.05, Y.aw + 0.22, 0.4, pale); F.box(a, b, Y.aw - 0.02, Y.aw + 0.34, steel, 2.9, 3.06, { back: true });
    const n = Math.round((b - a) / (low ? 3 : 1.7)); for (let i = 0; i <= n; i++) { const s = a + 0.1 + (b - a - 0.2) * i / n; F.box(s - 0.06, s + 0.06, Y.aw - 0.06, Y.aw + 0.22, steel, 0, 3.3, { run: K.fine, top: false }); }
  }
  { const n = low ? 10 : 18, w = arch.b - arch.a, e = i => { const s = arch.a + w * i / n, k = Math.sin(i / n * Math.PI); return { s, o: 3.0 + 1.3 * k, y: Y.aw + 0.3 + over(s) }; };
    for (let i = 0; i < n; i++) {
      const p = e(i), r = e(i + 1), q = i % 3 === 1 ? lid2 : lid, m = [[p.s, (p.y + Y.aw) / 2 + 0.55 * over(p.s) / arch.rise, p.o * 0.6], [r.s, (r.y + Y.aw) / 2 + 0.55 * over(r.s) / arch.rise, r.o * 0.6]];   // bulging a little between wall and edge
      for (const [d, off] of [[1, 0], [-1, -0.05]]) { const h = [F.n[0] * d, d, F.n[1] * d], c = d > 0 ? q : pale;
        K.quad(F.at(p.s, p.y + off, 0.9), F.at(r.s, r.y + off, 0.9), F.at(m[1][0], m[1][1] + off, m[1][2]), F.at(m[0][0], m[0][1] + off, m[0][2]), h, c); K.quad(F.at(m[0][0], m[0][1] + off, m[0][2]), F.at(m[1][0], m[1][1] + off, m[1][2]), F.at(r.s, Y.aw + 0.3 + off, r.o), F.at(p.s, Y.aw + 0.3 + off, p.o), h, c); }
      K.quad(F.at(p.s, Y.aw + 0.02, p.o + 0.05), F.at(r.s, Y.aw + 0.02, r.o + 0.05), F.at(r.s, Y.aw + 0.36, r.o + 0.05), F.at(p.s, Y.aw + 0.36, p.o + 0.05), [F.n[0], 0, F.n[1]], steel);
      if (i) { const b = (a, c) => { const A = F.at(...a), B = F.at(...c); K.beam([A[0], A[1] - K.ground, A[2]], [B[0], B[1] - K.ground, B[2]], 0.08, 0.1, steel, K.fine); }; b([p.s, p.y, 0.9], [p.s, m[0][1], m[0][2]]); b([p.s, m[0][1], m[0][2]], [p.s, Y.aw + 0.3, p.o]); }
    }
    F.rect(arch.a, arch.b, Y.aw - 0.05, Y.aw + 0.5, 0.03, K.plain(GLASS));
    for (let i = 0; i < n; i++) { const p = e(i), r = e(i + 1); K.quad(F.at(p.s, p.y - 0.05, 0), F.at(r.s, r.y - 0.05, 0), F.at(r.s, r.y - 0.05, 0.92), F.at(p.s, p.y - 0.05, 0.92), [0, -1, 0], pale); }   // closes the gap under the screen's foot
  }
}
