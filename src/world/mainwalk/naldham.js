// Naldham House, 33 Felix Street at Mary Street, 1864–89, McCredie Brothers and Chambers for the Australasian United
// Steam Navigation Company (Queensland Heritage Register 600133; en.wikipedia.org/wiki/Naldham_House): three storeys of
// white render, arcaded on the lower two floors to Mary Street, with round-headed windows between paired pilasters
// above, a balustraded parapet, and a tower at the river end under a green copper dome.
// By eye from Wikimedia Commons: "Naldham House, Brisbane 2024", "Naldham House 01", "Naldham House, Mary Street,
// Brisbane" and "Naldham House seen from L3 Waterfront Place, Brisbane". Heights: 2019 LiDAR, parapet 16 m, tower 25 m,
// the terrace over the arcade 11 m. Street trees hide most of the Mary Street front in every photograph, so its bays are
// counted from what shows between them; carving is left out.
import { C } from "./kit.js";

const WHITE = C("#ebe1cb"), TRIM = C("#f4ebd8"), SHADE = C("#bdb39e"), BASE = C("#d6ccb6"), SASH = C("#3c4141"), COPPER = C("#4d7565"), RIB = C("#3b5d50"), DARK = C("#3d3f3c");

export default function (K, { ring }) {
  const mid = [402, -238], low = K.low, wall = K.render(WHITE), trim = K.render(TRIM), shade = K.render(SHADE), base = K.render(BASE), sash = K.plain(SASH), copper = K.plain(COPPER), dark = K.plain(DARK), groove = K.render(C("#8f8b80")), roof = K.roofed(C("#c4c3bd"));
  const Y = { fl: 0.95, one: 5.2, deck: 10.35, arch: 14.2, corn: 14.95, par: 15.75, top: 16.65, roof: 15.4 };
  const arched = (s, w, y0, y1, o = {}) => ({ s, w, y0, y1, rise: w / 2, back: 0.3, frame: sash, bars: [w > 1.2 ? [0.33, 0.67] : [0.5], [0.45]], hood: { q: trim, w: 0.17, out: 0.07, key: 0.1 }, ...o });
  const flat = (s, w, y0, y1, o = {}) => ({ s, w, y0, y1, back: 0.3, frame: sash, bars: [[0.5], [0.5]], sill: trim, ...o });
  // Grooved courses on the ground storey, between its openings.
  const courses = (F, a, b, holes, o = 0) => { for (let y = Y.fl + 0.35; y < Y.one - 0.45; y += 0.46) { let s = a; for (const h of [...holes.filter(h => h.y0 < 4.6).sort((p, q) => p.s - q.s), { s: b + 1, w: 2, y0: 0, y1: 99 }]) { if (y + 0.4 < h.y0 || y > h.y1 + 0.25) continue; const e = h.s - h.w / 2 - (h.rise ? 0.2 : 0.05); if (e - s > 0.12) F.rect(s, e, y + 0.4, y + 0.45, o + 0.012, groove, K.fine); s = h.s + h.w / 2 + (h.rise ? 0.2 : 0.05); } } };
  const pier = (F, s, y0, y1, w, o = 0) => { F.box(s - w / 2, s + w / 2, y0, y1, trim, o, o + 0.13, { top: false, bottom: false }); F.box(s - w / 2 - 0.07, s + w / 2 + 0.07, y1 - 0.5, y1, trim, o, o + 0.21, { top: false }); F.box(s - w / 2 - 0.05, s + w / 2 + 0.05, y0, y0 + 0.3, trim, o, o + 0.18, { bottom: false }); };
  const pairs = (F, at, o = 0) => { for (const s of at) { for (const e of [-0.3, 0.3]) F.box(s + e - 0.18, s + e + 0.18, Y.deck + 0.55, Y.arch - 0.5, trim, o, o + 0.13, { top: false, bottom: false }); F.box(s - 0.56, s + 0.56, Y.arch - 0.5, Y.arch, trim, o, o + 0.21, { top: false }); F.box(s - 0.54, s + 0.54, Y.deck + 0.4, Y.deck + 0.8, trim, o, o + 0.19, { bottom: false }); } };
  // A balustrade as it is seen from the street: two rails, and flat balusters.
  const rails = (F, a, b, y0, y1, o, step) => { F.box(a, b, y0, y0 + 0.13, trim, o - 0.2, o, { ends: 0, bottom: false }); F.box(a, b, y1 - 0.14, y1, trim, o - 0.22, o + 0.03, { ends: 0, back: true }); const n = Math.max(1, Math.round((b - a) / (low ? step * 1.7 : step))), d = (b - a) / n; for (let i = 0; i < n; i++) F.rect(a + d * (i + 0.27), a + d * (i + 0.73), y0 + 0.13, y1 - 0.14, o - 0.06, trim, K.fine); };
  // A plain front of the three storeys: n bays, a window to each on every floor.
  const plain = (F, n, { wide = 1.45, m = 0.35 } = {}) => {
    const p = (F.L - 2 * m) / n, at = Array.from({ length: n }, (_, i) => m + p * (i + 0.5)), holes = at.flatMap(s => [flat(s, wide, 1.75, 4.3), flat(s, wide, 6.3, 9.1), arched(s, wide, 11.3, 13.75)]);
    F.wall([0, F.L, -1, Y.par], holes, wall); courses(F, 0, F.L, holes); if (n > 1) pairs(F, at.slice(1).map((s, i) => (s + at[i]) / 2)); for (const s of [m, F.L - m]) pier(F, s, Y.deck + 0.5, Y.arch, 0.5);
    return at;
  };
  const M = K.front(ring[0], ring[1], mid), R = K.front(ring[1], ring[2], mid);              // Mary Street from the river end; the narrow river front

  // ---- Mary Street: two open storeys between plain ends, the top floor set back over them ----
  const e = 3.4, n = 9, a = e, b = M.L - e, p = (b - a) / n, at = Array.from({ length: n }, (_, i) => a + p * (i + 0.5)), back = -1.9, set = -1.1;
  for (const [u, v] of [[0, a], [b, M.L]]) { const c = (u + v) / 2, h = [flat(c - 0.68, 0.85, 1.75, 4.3), flat(c + 0.68, 0.85, 1.75, 4.3), arched(c, 1.1, 6.2, 9.2), arched(c, 1.3, 11.3, 13.6)]; M.wall([u, v, -1, Y.par], h, wall); courses(M, u, v, h); for (const s of [u + 0.35, v - 0.35]) { pier(M, s, Y.deck + 0.5, Y.arch, 0.5); pier(M, s, Y.one + 0.4, Y.deck - 0.4, 0.5); } M.box(c - 1.0, c + 1.0, Y.deck + 0.05, Y.deck + 0.25, trim, 0, 0.75); rails(M, c - 0.95, c + 0.95, Y.deck + 0.25, Y.deck + 1.0, 0.72, 0.3); }
  const open = at.flatMap(s => [{ s, w: 2.3, y0: Y.fl, y1: 4.55, rise: 1.15, back: 0.5, glass: false }, { s, w: 2.45, y0: Y.one + 0.35, y1: 9.35, back: 0.4, glass: false }]);
  M.wall([a, b, -1, Y.deck], open, wall); courses(M, a, b, open.filter(h => h.rise));
  for (const s of at) { rails(M, s - 1.22, s + 1.22, Y.one + 0.35, Y.one + 1.2, -0.08, 0.36); }
  for (let i = 0; i <= n; i++) M.column(a + p * i, Y.one + 0.4, 9.45, 0.24, 0.12, trim, { sides: 8, cap: 0.45, foot: 0.25, run: K.rest });
  const doors = at.flatMap((s, i) => [flat(s, 1.35, i % 3 === 1 ? Y.fl : 1.75, 4.1, { sill: null }), flat(s, 1.35, Y.one + 0.4, 8.7, { sill: null })]); M.wall([a, b, 0, Y.deck], doors, shade, { o: back });
  for (const y of [Y.one + 0.3, Y.fl]) K.quad(M.at(a, y, back), M.at(b, y, back), M.at(b, y, -0.02), M.at(a, y, -0.02), [0, 1, 0], base); for (const y of [Y.one - 0.05, Y.deck - 0.3]) K.quad(M.at(a, y, back), M.at(b, y, back), M.at(b, y, -0.02), M.at(a, y, -0.02), [0, -1, 0], shade);
  for (const [s, k] of [[a, 1], [b, -1]]) K.quad(M.at(s, 0, back), M.at(s, 0, 0), M.at(s, Y.deck, 0), M.at(s, Y.deck, back), [M.r[0] * k, 0, M.r[1] * k], shade);
  K.quad(M.at(a, Y.deck, set), M.at(b, Y.deck, set), M.at(b, Y.deck, 0), M.at(a, Y.deck, 0), [0, 1, 0], base); rails(M, a, b, Y.deck + 0.05, Y.deck + 0.95, 0.02, 0.48);
  M.wall([a, b, Y.deck, Y.par], at.map(s => arched(s, 1.45, 11.3, 13.75)), wall, { o: set }); pairs(M, at.slice(1).map((s, i) => (s + at[i]) / 2), set); for (const [s, k] of [[a, 1], [b, -1]]) K.quad(M.at(s, Y.deck, set), M.at(s, Y.deck, 0), M.at(s, Y.par, 0), M.at(s, Y.par, set), [M.r[0] * k, 0, M.r[1] * k], wall);

  // ---- The river front, the sides toward Waterfront Place and the far end ----
  plain(R, 2, { wide: 1.2 }); R.text("1888", R.L / 2, Y.arch + 0.2, 0.42, dark, { o: 0.1, gap: 0.4 });
  const far = K.grid("heritage", WHITE, { storey: 4.75, from: 0.6, top: Y.par, bay: 2.9, ww: 0.42, wh: 0.52, flags: 2 });   // away from the main walks: the shader's own arched windows
  const back2 = [[5, 6, 1], [6, 7, 4], [7, 8, 1], [8, 9, 3], [9, 10, 1], [10, 11, 4], [11, 0, 4]].map(([i, j, k]) => { const F = K.front(ring[i], ring[j], mid); i === 5 ? plain(F, k) : F.rect(0, F.L, -1, Y.par, 0, F.L > 3 ? far : wall); return F; });
  { const F = back2[3], c = F.L / 2; F.text("NALDHAM HOUSE 1988", c, Y.arch + 0.2, 0.42, dark, { o: 0.1, gap: 0.3 }); F.box(c - 2.2, c + 2.2, Y.deck, Y.deck + 0.22, trim, 0, 1.0); rails(F, c - 2.15, c + 2.15, Y.deck + 0.22, Y.deck + 1.05, 0.96, 0.32); }

  // ---- What runs round it: plinth, storey bands, cornice, balustraded parapet ----
  const q = (F, s, o) => F.xz(s, o), top = [ring[0], q(M, b, 0), q(M, b, set), q(M, a, set), q(M, a, 0), ...ring.slice(1)], skip = { skip: i => i >= 6 && i <= 8 };   // the tower has its own
  K.around(ring, [[0, -1], [0.12, -1], [0.12, 0.9], [0, 1.0]], base, { skip: i => i === 0 }); for (const [u, v] of [[0, a], ...at.map((s, i) => [s + 1.15, at[i + 1] ? at[i + 1] - 1.15 : b]), [a, at[0] - 1.15], [b, M.L]]) M.box(u, v, -1, 0.95, base, 0, 0.12); M.box(a, b, -1, Y.fl, base, -0.5, 0);
  for (const i of [2, 5, 8]) for (let k = 0; k < 3; k++) M.box(at[i - 1] - 1.0, at[i - 1] + 1.0, -0.5, Y.fl - 0.02 - 0.17 * k, base, 0, 0.3 * (k + 1), { bottom: false });
  K.around(ring, [[0, Y.one - 0.3], [0.1, Y.one - 0.25], [0.1, Y.one], [0.22, Y.one + 0.08], [0.22, Y.one + 0.25], [0, Y.one + 0.32]], trim); K.around(ring, [[0, Y.deck - 0.45], [0.1, Y.deck - 0.4], [0.1, Y.deck - 0.15], [0.3, Y.deck - 0.05], [0.3, Y.deck + 0.12], [0, Y.deck + 0.18]], trim);
  K.around(top, [[0, Y.arch - 0.02], [0.08, Y.arch], [0.08, Y.corn - 0.2], [0.16, Y.corn - 0.15], [0.16, Y.corn], [0.5, Y.corn + 0.18], [0.5, Y.corn + 0.4], [0.62, Y.corn + 0.62], [0, Y.corn + 0.72]], trim, skip);
  { const m = top.length; for (let i = 0; i < m; i++) { if (i >= 6 && i <= 8) continue; const F = K.front(top[i], top[(i + 1) % m], mid); if (F.L < 1.5) { F.box(0, F.L, Y.par - 0.1, Y.top, trim, -0.3, 0, { back: true }); continue; } if (i < 6) for (let t = 0.3; t < F.L; t += low ? 1.4 : 0.8) F.box(t - 0.1, t + 0.1, Y.corn - 0.05, Y.corn + 0.2, trim, 0.14, 0.42, { run: K.fine, top: false, ends: 3 });
      const k = Math.max(1, Math.round(F.L / 3.3)), d = F.L / k; for (let j = 0; j < k; j++) rails(F, d * j + 0.55, d * (j + 1) - 0.55, Y.par - 0.05, Y.top - 0.1, -0.05, 0.48); for (let j = 0; j <= k; j++) F.box(Math.max(0, d * j - 0.55), Math.min(F.L, d * j + 0.55), Y.par - 0.1, Y.top, trim, -0.32, 0, { back: true }); } }
  K.roofAt(ring, Y.roof, roof);
  { const P = (u, v) => [ring[0][0] + 0.757 * u + 0.653 * v, ring[0][1] - 0.653 * u + 0.757 * v], h = ([x, z], y) => [x, K.ground + y, z], A = P(2.5, 3), B = P(33.2, 3), D = P(33.2, 12.2), G = P(2.5, 12.2), r0 = P(6, 7.6), r1 = P(29.7, 7.6), y0 = 15.45, y1 = 17.4, Q = (...l) => K.quad(...l, [0, 1, 0], roof, K.roof);   // the long low roof behind the parapet
    Q(h(A, y0), h(B, y0), h(r1, y1), h(r0, y1)); Q(h(G, y0), h(D, y0), h(r1, y1), h(r0, y1)); Q(h(A, y0), h(G, y0), h(r0, y1), h(r0, y1)); Q(h(B, y0), h(D, y0), h(r1, y1), h(r1, y1)); }

  // ---- The tower: a square shaft, an eight-sided lantern with arched openings, and the dome ----
  { const u = [0.757, -0.653], T = [ring[3], ring[4], ...[ring[4], ring[3]].map(c => [c[0] - u[0] * 5.6, c[1] - u[1] * 5.6])], c = [0, 1].map(k => T.reduce((t, v) => t + v[k], 0) / 4), top2 = 17.5;
    for (const [i, j] of [[2, 3], [3, 4], [4, 5]]) { const F = K.front(ring[i], ring[j], c), s = F.L / 2, big = i === 3, w = big ? 1.25 : 0.95; const holes = [big ? flat(s, 1.5, Y.fl, 4.0, { sill: null }) : flat(s, w, 1.75, 4.2), arched(s, w, 6.3, 9.0), arched(s, w, 11.3, 13.5)]; F.wall([0, F.L, -1, Y.par], holes, wall); courses(F, 0, F.L, holes); for (const e of big ? [0.35, 1.15, F.L - 1.15, F.L - 0.35] : [0.35, F.L - 0.35]) for (const [y0, y1] of [[Y.one + 0.4, Y.deck - 0.4], [Y.deck + 0.4, Y.arch]]) pier(F, e, y0, y1, 0.5); }
    K.around(T, [[0, Y.arch - 0.02], [0.1, Y.arch], [0.1, Y.corn - 0.1], [0.2, Y.corn], [0.6, Y.corn + 0.2], [0.6, Y.corn + 0.45], [0.75, Y.corn + 0.7], [0, Y.corn + 0.85]], trim); K.walls(T, Y.roof, top2 - 0.5, wall); K.around(T, [[-0.35, top2 - 0.8], [-0.35, top2 - 0.2], [-0.2, top2 - 0.15], [-0.2, top2], [-1.4, top2 + 0.05]], trim); K.level(T, top2 - 0.5, base);
    for (const t of T) { const x = c[0] + (t[0] - c[0]) * 0.86, z = c[1] + (t[1] - c[1]) * 0.86; K.turned(x, z, [[0.36, top2 - 0.5], [0.36, top2 + 0.3], [0.2, top2 + 0.4], [0.36, top2 + 0.7], [0.24, top2 + 0.95], [0.05, top2 + 1.2]], trim, { sides: 8 }); }
    const a0 = Math.atan2(u[1], u[0]) + Math.PI / 8, oct = r => Array.from({ length: 8 }, (_, i) => [c[0] + Math.cos(a0 + i * Math.PI / 4) * r, c[1] + Math.sin(a0 + i * Math.PI / 4) * r]), O = oct(2.3), y0 = top2 - 0.3, y1 = 21.3;
    O.forEach((v, i) => { const F = K.front(v, O[(i + 1) % 8], c), s = F.L / 2; F.wall([0, F.L, y0, y1], [arched(s, 0.85, 18.3, 20.4, { back: 0.25, frame: null, hood: null })], wall); K.post(v[0], v[1], 0.17, 0.15, y0 + 0.5, y1 - 0.2, trim, { sides: 6 }); });
    K.around(O, [[0, y0], [0.22, y0], [0.22, y0 + 0.5], [0, y0 + 0.6]], trim); K.around(O, [[0, y1 - 0.35], [0.12, y1 - 0.3], [0.12, y1 - 0.05], [0.4, y1 + 0.12], [0.5, y1 + 0.4], [0, y1 + 0.5]], trim);
    const dome = [[2.62, 21.72], [2.5, 21.95], [2.45, 22.5], [2.25, 23.2], [1.85, 23.8], [1.3, 24.25], [0.65, 24.6], [0.35, 24.75], [0.3, 25.0], [0.12, 25.15], [0.2, 25.4], [0, 25.9]]; K.turned(c[0], c[1], dome, copper, { sides: 16 });
    if (!low) for (let i = 0; i < 8; i++) { const t = a0 + i * Math.PI / 4, P = ([r, y]) => [c[0] + Math.cos(t) * r * 1.01, y, c[1] + Math.sin(t) * r * 1.01]; for (let k = 1; k < 6; k += 2) K.beam(P(dome[k]), P(dome[Math.min(k + 2, 6)]), 0.12, 0.08, K.plain(RIB), K.fine); }
  }
}
