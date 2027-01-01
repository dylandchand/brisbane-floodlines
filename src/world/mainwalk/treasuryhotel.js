// The Treasury Hotel, 175 George Street at the corner of Elizabeth Street, 1887–88, John Hall & Son (Queensland Heritage Register;
// en.wikipedia.org/wiki/Treasury_Hotel): three storeys of white render, a cut-off corner with the year over it, an iron awning on posts
// over both footpaths and a verandah above it with a raked iron roof, tall windows under small pediments, and a parapet of balusters
// between pedestals with urns; an arched carriageway at the George Street end. By eye from Wikimedia Commons "Treasury Hotel, Brisbane,
// Queensland" and "AUS Brisbane, Central Business District, George Street 022". Heights: 2019 LiDAR, top 14.1 m; the storeys are shared
// out from the photographs. Partly guessed: the order of the ground-floor doors and windows, the iron lace's pattern, and that the
// Elizabeth Street front is seven even bays (in the photographs its far end has paired arches, past the mapped outline).
import { C } from "./kit.js";

const WHITE = C("#ebdfcb"), TRIM = C("#f5ebd9"), BLACK = C("#22272a"), TILE = C("#2a2d2f"), TIN = C("#3e454a"), LINING = C("#bdb3a0"), LETTER = C("#8d887a");
// The corner is cut off 3.8 m wide, as in the photographs, not 1.4 m as mapped: index.js moves its two points (`recut`).
export const CORNER = [[-168.93, -70.55], [-165.12, -70.38]];
export const STREET = { wall: WHITE, storey: 4.3, flags: 0 };
export const posts = [];

export default function (K, { ring, shops }) {
  const [V0, V1, , B, D, V5, V6, V7, V8, V9] = ring, mid = [-163, -80], white = K.render(WHITE), trim = K.render(TRIM), black = K.plain(BLACK), tile = K.plain(TILE), tin = K.roofed(TIN, false), lining = K.plain(LINING), letter = K.plain(LETTER);
  const G = K.front(V1, B, mid), Q = K.front(B, D, mid), E = K.front(D, V5, mid), T = Math.tan(Math.PI / 8);        // the fronts meet at 45°: an outer line runs T × its distance past a corner
  // George Street stands 1.2 m over the building's base; Elizabeth Street falls from 0.6 m over it at the corner to 0.2 m under it. The floors are level.
  const Y = { gut: 4.1, aw: 4.7, deck: 5.1, rail: 6.12, head: 8.1, top: 8.85, sill: 9.6, win: 11.45, par: 12.6, cap: 13.5 }, street = (F, s) => F === E ? 0.58 - 0.037 * s : F === G ? 1.22 : 0.9;
  const ARCH = 3.7, out = 3.0, ver = 2.1, gb = (G.L - ARCH) / 3, eb = E.L / 7, foot = -1.3;
  const gs = [0, 1, 2].map(i => ARCH + gb * (i + 0.5)), es = [0, 1, 2, 3, 4, 5, 6].map(i => eb * (i + 0.5));

  // ---- Walls: the ground storey dark-tiled to the sills, doors to the verandah above it, sash windows on top ----
  const door = (s, w = 1.5, y1 = 3.85) => ({ s, w, y0: foot, y1, back: 0.3, frame: black, bars: [[0.5], [0.86]], home: true }), shop = (s, y0 = 1.72, w = 1.7) => ({ s, w, y0, y1: 3.75, back: 0.2, frame: black, bars: [[0.5], [0.7]], home: true });
  const french = s => ({ s, w: 1.25, y0: Y.deck + 0.08, y1: 7.6, back: 0.25, frame: black, bars: [[0.5], [0.8]], home: true }), sash = s => ({ s, w: 1.05, y0: Y.sill, y1: Y.win, back: 0.24, frame: black, bars: [[], [0.5]], home: true });
  const front = (F, low, mids, ups, base) => {
    F.wall([0, F.L, foot, Y.par], [...low, ...mids, ...ups], white);
    let a = 0; for (const h of [...low.filter(h => h.y0 < 1).sort((p, q) => p.s - q.s), { s: F.L + 1, w: 2 }]) { const b = h.s - h.w / 2; if (b - a > 0.05) { F.box(a, b, foot, base, tile, 0, 0.05, { ends: 0, bottom: false }); F.box(a, b, base, base + 0.08, black, 0, 0.08, { ends: 0 }); } a = h.s + h.w / 2; }
    for (const h of ups) {                                     // a moulded surround: a sill on two brackets, strips at the sides, a low pediment over
      const l = h.s - h.w / 2, r = h.s + h.w / 2;
      F.box(l - 0.28, r + 0.28, h.y0 - 0.16, h.y0, trim, 0, 0.2); for (const s of [l - 0.1, r + 0.1]) { F.box(s - 0.08, s + 0.08, h.y0 - 0.42, h.y0 - 0.16, trim, 0, 0.14, { top: false }); F.box(s - 0.09, s + 0.09, h.y0, h.y1 + 0.06, trim, 0, 0.07, { top: false, bottom: false }); }
      F.box(l - 0.2, r + 0.2, h.y1 + 0.06, h.y1 + 0.26, trim, 0, 0.09, { top: false }); F.box(l - 0.32, r + 0.32, h.y1 + 0.26, h.y1 + 0.35, trim, 0, 0.22);
      F.flat([[l - 0.1, h.y1 + 0.35], [r + 0.1, h.y1 + 0.35], [h.s + 0.16, h.y1 + 0.62], [h.s - 0.16, h.y1 + 0.62]], 0.1, trim);
    }
  };
  const way = { s: ARCH / 2 + 0.05, w: 2.7, y0: foot, y1: 4.95, rise: 1.1, back: 1.2, home: true };
  front(G, [way, door(gs[0]), shop(gs[1], 2.15), door(gs[2])], [sash(ARCH / 2), ...gs.map(french)].map((h, i) => i ? h : { ...h, y0: 5.95, y1: 7.7 }), [ARCH / 2, ...gs].map(sash), 2.0);
  front(Q, [door(Q.L / 2, 1.8)], [french(Q.L / 2)], [sash(Q.L / 2)], 2.0);
  front(E, [shop(es[0]), door(es[1], 1.5, 3.4), shop(es[2]), shop(es[3]), door(es[4], 1.5, 3.05), shop(es[5]), shop(es[6])], es.map(french), es.map(sash), 1.58);
  G.hood(way, 0, { q: trim, w: 0.24, out: 0.1, drop: 1.6, key: 0.16 });

  // ---- Cornice and parapet, carried round the corner ----
  const all = [V1, B, D, V5], open = { open: true };
  K.around(all, [[0, 9.0], [0.14, 9.0], [0.18, 9.14], [0, 9.18]], trim, open); K.around(all, [[0, 11.98], [0.05, 11.98], [0.05, 12.06], [0, 12.06]], trim, open);
  K.around(all, [[0, 12.22], [0.12, 12.22], [0.16, 12.34], [0.44, 12.38], [0.5, 12.5], [0.5, 12.58], [0, 12.62]], trim, open);
  const pairs = F => { const n = Math.round(F.L / 1.45); for (let i = 0; i <= n; i++) for (const e of [-0.12, 0.12]) { const s = Math.max(0.1, Math.min(F.L - 0.1, F.L * i / n + e)); F.box(s - 0.06, s + 0.06, 11.98, 12.36, trim, 0, 0.34, { run: K.fine, top: false }); } }; for (const F of [G, Q, E]) pairs(F);
  const urn = (F, s) => { F.box(s - 0.27, s + 0.27, Y.par, Y.cap + 0.1, trim, -0.34, 0.08, { back: true }); F.box(s - 0.33, s + 0.33, Y.cap + 0.1, Y.cap + 0.2, trim, -0.4, 0.14, { back: true }); const [x, z] = F.xz(s, -0.13), y = Y.cap + 0.2; K.turned(x, z, [[0.1, y], [0.07, y + 0.14], [0.2, y + 0.3], [0.25, y + 0.48], [0.14, y + 0.6], [0.16, y + 0.66], [0.02, y + 0.82]], trim, { sides: 8 }); };
  const rail = (F, a, b) => { F.box(a, b, Y.par, Y.par + 0.16, trim, -0.24, 0, { back: true }); F.balustrade(a, b, Y.par + 0.16, Y.cap, 0, trim, { step: 0.27, w: 0.13 }); };
  const panel = (F, a, b, word, h = 0.42) => { F.box(a, b, Y.par, Y.cap, white, -0.22, 0, { back: true }); F.box(a, b, Y.cap - 0.12, Y.cap, trim, -0.26, 0.06, { back: true }); if (word) F.text(word, (a + b) / 2, Y.par + 0.24, h, letter, { o: 0.05 }); };
  const parapet = (F, at, what) => { at.forEach((s, i) => { urn(F, Math.max(0.28, Math.min(F.L - 0.28, s))); if (i + 1 < at.length) { const a = Math.max(0.28, s) + 0.27, b = Math.min(F.L - 0.28, at[i + 1]) - 0.27; what[i] === "" ? rail(F, a, b) : panel(F, a, b, what[i] === "^" ? null : what[i], what[i].length > 6 ? 0.36 : 0.42); } }); };
  parapet(G, [0, ARCH, ARCH + gb, ARCH + gb * 2, G.L], ["", "HOTEL", "", ""]); parapet(E, [0, 1, 2, 3, 4, 5, 6, 7].map(i => eb * i), ["", "TREASURY", "", "^", "", "HOTEL", ""]); parapet(Q, [0, Q.L], ["1887"]);
  E.pediment(eb * 3 + 0.1, eb * 4 - 0.1, Y.cap, 0.5, { out: 0.16, t: 0.14, field: white, trim, over: 0.05 });
  { const c = Q.L / 2, arc = []; for (let i = 0; i <= 10; i++) { const t = i / 10 * Math.PI; arc.push([c + Math.cos(t) * 0.95, Y.cap + Math.sin(t) * 0.62]); } Q.flat(arc, 0.04, trim); K.quad(Q.at(c + 0.95, Y.cap, -0.2), Q.at(c - 0.95, Y.cap, -0.2), Q.at(c - 0.5, Y.cap + 0.56, -0.2), Q.at(c + 0.5, Y.cap + 0.56, -0.2), [-Q.n[0], 0, -Q.n[1]], trim);
    Q.disc(c, Y.cap + 0.24, 0.1, 0.17, 0.06, white); const [x, z] = Q.xz(c, -0.7); K.post(x, z, 0.05, 0.03, Y.par - 0.4, 18.2, trim, { sides: 6 }); K.turned(x, z, [[0.02, 18.2], [0.08, 18.28], [0.02, 18.38]], trim, { sides: 6 }); }

  // ---- The awning and the verandah. `path`: from past the carriageway, round the corner, to the far end ----
  const start = G.xz(ARCH), path = [start, B, D, V5], run = (F, o) => F === G ? [ARCH, G.L + T * o] : F === Q ? [-T * o, Q.L + T * o] : [-T * o, E.L];
  const roofOver = (y0, y1, o, t) => { K.around(path, [[o, y0 + t], [0.02, y1]], tin, open); K.around(path, [[0.02, y1 - t], [o, y0]], lining, open); K.around(path, [[o, y0 - 0.05], [o + 0.07, y0 - 0.05], [o + 0.07, y0 + t + 0.03], [o, y0 + t + 0.03]], black, open);
    for (const [F, s, d] of [[G, ARCH, -1], [E, E.L, 1]]) K.quad(F.at(s, y0, o), F.at(s, y0 + t, o), F.at(s, y1, 0), F.at(s, y1 - t, 0), [F.r[0] * d, 0, F.r[1] * d], black); };
  roofOver(Y.gut, Y.aw, out, 0.12); roofOver(Y.head, Y.top, ver + 0.25, 0.1);
  K.around(path, [[ver - 0.02, 4.5], [ver + 0.05, 4.5], [ver + 0.05, Y.deck + 0.04], [ver - 0.1, Y.deck + 0.04]], black, open); K.around(path, [[ver, Y.deck], [0, Y.deck + 0.02]], K.plain(C("#6b675e")), open);
  // Iron lace: a band of thin uprights between two rails with a ring at every second gap, seen from both sides.
  const lace = (F, a, b, y0, y1, o, step, rings) => {
    for (const [p, q] of [[y0, y0 + 0.035], [y1 - 0.04, y1]]) F.box(a, b, p, q, black, o - 0.02, o + 0.02, { run: K.fine, back: true, ends: 0 });
    const n = Math.max(1, Math.round((b - a) / (K.low ? step * 2 : step))), d = (b - a) / n;
    for (let i = 0; i < n; i++) { const s = a + d * (i + 0.5); F.box(s - 0.014, s + 0.014, y0, y1, black, o - 0.01, o + 0.01, { run: K.fine, back: true, ends: 0, top: false, bottom: false }); if (rings && !K.low && i % 2) F.disc(s, (y0 + y1) / 2 + (rings - 1) * 0.1, d * 0.5, d * 0.5 + 0.035, o + 0.012, black, { sides: 8 }); }
  };
  posts.length = 0;
  for (const F of [G, Q, E]) {
    const at = (o, k) => { const [a, b] = run(F, o); return F === Q ? [a, b] : F === G ? [0, 1, 2].map(i => ARCH + 0.08 + gb * i).concat(b) : [a].concat([1, 2, 3, 4, 5, 6, 7].map(i => eb * i - (i === 7 ? 0.08 : 0))); };
    const low = at(out - 0.06), up = at(ver - 0.04);
    low.forEach((s, i) => {
      if (F !== Q) { const [x, z] = F.xz(s, out - 0.06); posts.push([x, z, 0.1]); K.post(x, z, 0.075, 0.06, foot, Y.gut, black, { sides: 8 }); K.post(x, z, 0.12, 0.1, foot, street(F, s) + 0.5, black, { sides: 8, run: K.fine }); }
      if (i + 1 < low.length) { const a = s + 0.06, b = low[i + 1] - 0.06; lace(F, a, b, Y.gut - 0.34, Y.gut - 0.02, out - 0.06, 0.13, 1);
        for (const [p, d] of [[a, 1], [b, -1]]) { const u = F.xz(p, out - 0.06), v = F.xz(p + d * 0.42, out - 0.06); K.beam([u[0], Y.gut - 0.78, u[1]], [v[0], Y.gut - 0.34, v[1]], 0.03, 0.05, black, K.fine); } }
    });
    up.forEach((s, i) => {
      if (F !== Q) { const [x, z] = F.xz(s, ver - 0.04); K.post(x, z, 0.055, 0.05, Y.deck, Y.head, black, { sides: 6 }); }
      if (i + 1 < up.length) { const a = s + 0.05, b = up[i + 1] - 0.05; lace(F, a, b, Y.deck + 0.1, Y.rail, ver - 0.04, 0.12, 1); F.box(a, b, Y.rail, Y.rail + 0.05, black, ver - 0.08, ver, { run: K.fine, back: true, ends: 0 }); lace(F, a, b, Y.head - 0.26, Y.head - 0.02, ver - 0.04, 0.13, 0); }
    });
  }
  for (const [F, s] of [[G, ARCH + 0.02], [E, E.L - 0.02]]) { const a = F.xz(s, 0), b = F.xz(s, ver - 0.04); for (const y of [Y.deck + 0.15, Y.rail]) K.beam([a[0], y, a[1]], [b[0], y, b[1]], 0.04, 0.05, black, K.fine); for (let i = 1; i < 12; i++) { const p = F.xz(s, (ver - 0.04) * i / 12); K.post(p[0], p[1], 0.014, 0.014, Y.deck + 0.15, Y.rail, black, { sides: 4, run: K.fine }); } }
  // The map's name for the bar on a board at the corner of the verandah, in plain letters.
  if (shops[0]) { const [a, b] = run(Q, ver); Q.box(a + 0.5, b - 0.5, Y.deck + 0.28, Y.rail - 0.08, K.plain(C("#15191b")), ver, ver + 0.05, { back: true }); Q.text(shops[0], Q.L / 2, Y.deck + 0.5, 0.36, trim, { o: ver + 0.07, run: K.rest }); }

  // ---- The roof behind the parapet, and the sides and back ----
  const shape = [V0, V1, B, D, V5, V6, V7, V8, V9];
  K.roofAt(shape, Y.par - 0.15, K.roofed(C("#8f8d86"))); K.walls(shape, foot, Y.par + 0.3, K.grid("punched", C("#c9c4b6"), { storey: 4, from: 0.4, top: Y.par, bay: 3.4, ww: 0.28, wh: 0.4 }), e => e >= 1 && e <= 3);
}
