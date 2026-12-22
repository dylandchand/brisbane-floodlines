// Tattersall's Club, Edward and Queen Streets: three buildings on one outline. On Edward Street the club of 1925–26
// (Queensland Heritage Register 600093; en.wikipedia.org/wiki/Tattersalls_Club): dark red brick wings under pediments,
// an arched window with a small iron balcony in each, and between them a cream centre of three tall bays between giant
// pilasters, over a green awning. On Queen Street its later stone front, three bays. At the corner a sandstone-faced
// office block with deep window bays between piers under angular hoods.
// By eye from Wikimedia Commons: "Tattersalls Club, Edward Street facade, Brisbane, 2021", "Tattersall's Club building
// Edward St Brisbane P1090668", "Tattersalls Club, Queen Street Mall facade, Brisbane", "Tattersals Queen St Brisbane
// P1070542" to "P1070545". Heights: 2019 LiDAR: corner 29–30 m, Edward Street club 16 m, Queen Street club 17–20 m,
// the block behind 28–34 m. The corner block's bays are counted from one photograph, and its carved and cast ornament
// is left out.
import { C } from "./kit.js";

const BRICK = C("#7c5650"), CREAM = C("#e6ddc4"), GREEN = C("#1f4a37"), DGREEN = C("#26443a"), IRON = C("#22272a"), PANEL = C("#2c2b2e");
const TAN = C("#ccb08a"), TAN2 = C("#d7be98"), STONE = C("#d0ae94"), DARK = C("#33302c");

export const CUT = 5.6;                                // Edward Street climbs 1.5 m above its base
export const STREET = { wall: C("#d9cfb8"), storey: 4.3 };

export default function (K, { ring }) {
  const A = ring[0], P = ring[7], mid = [90, -385], len = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]), lerp = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  const E = K.front(A, P, mid);                        // Edward Street, from the Queen Street corner (left) … as seen from the street
  const flip = Math.hypot(E.xz(0)[0] - A[0], E.xz(0)[1] - A[1]) > 1, S = u => flip ? E.L - u : u;   // u: metres from the Queen Street corner
  const range = (a, b) => [Math.min(S(a), S(b)), Math.max(S(a), S(b))];
  const brick = K.brick(BRICK), cream = K.render(CREAM), green = K.plain(GREEN), sash = K.plain(DGREEN), iron = K.plain(IRON), tan = K.stone(TAN), tan2 = K.stone(TAN2), dark = K.plain(DARK);

  // ---- The club on Edward Street: 24.6 m of front from u = 22 to the Elizabeth Street end ----
  {
    const [s0, s1] = range(22, E.L), W = s1 - s0, wing = 5.7, c = (s0 + s1) / 2, top = 15.7;
    const w1 = [s0, s0 + wing], w2 = [s1 - wing, s1], o = 0.35;
    for (const [a, b] of [w1, w2]) {
      const m = (a + b) / 2, holes = [
        { s: m, w: 1.75, y0: 6.7, y1: 8.7, back: 0.3, frame: sash, bars: [[0.25, 0.5, 0.75], [0.5]] },
        { s: m, w: 1.75, y0: 10.1, y1: 13.2, rise: 0.87, back: 0.35, frame: sash, bars: [[0.5], [0.45, 0.72]] }];
      F_wing(a, b, m, holes);
    }
    function F_wing(a, b, m, holes) {
      E.wall([a, b, CUT, 14.6], holes, brick, { o });
      for (const [e, d] of [[a, -1], [b, 1]]) K.quad(E.at(e, CUT, 0), E.at(e, CUT, o), E.at(e, top, o), E.at(e, top, 0), [E.r[0] * d, 0, E.r[1] * d], brick);
      // the voussoirs round the arch, splayed blocks standing apart
      const sp = 13.2 - 0.87;
      for (let i = 0; i < 11; i++) { const t0 = (i + 0.06) / 11 * Math.PI, t1 = (i + 0.94) / 11 * Math.PI, q = (t, r) => E.at(m + Math.cos(t) * r, sp + Math.sin(t) * r, o + 0.07); K.quad(q(t0, 0.9), q(t1, 0.9), q(t1, i === 5 ? 1.75 : 1.55), q(t0, i === 5 ? 1.75 : 1.55), [E.n[0], 0, E.n[1]], cream); }
      // balcony: a cream corbel and an iron rail
      E.mould(m - 1.25, m + 1.25, [[o, 8.95], [o + 0.35, 9.35], [o + 0.75, 9.75], [o + 0.8, 10.0], [o, 10.0]], cream);
      E.box(m - 1.2, m + 1.2, 10.95, 11.02, iron, o + 0.68, o + 0.76, { run: K.fine, back: true });
      E.row(m - 1.2, m + 1.2, 0.17, 0.035, 10.0, 10.95, iron, o + 0.7, o + 0.735);
      for (const e of [-1.2, 1.2]) E.box(m + e - 0.03, m + e + 0.03, 10.0, 11.05, iron, o, o + 0.76, { run: K.fine });
      E.band(m - 1.35, m + 1.35, CUT, 6.35, o + 0.08, cream);
      // cornice on brackets, pediment
      E.cornice(a, b, 14.2, 15.3, 0.95, cream, { m0: 0, m1: 0 }); E.row(a, b, 0.62, 0.24, 14.45, 14.85, cream, 0.1, 0.75);
      const f = [E.n[0], 0, E.n[1]], ap = 17.3;
      K.quad(E.at(a, 15.3, o), E.at(b, 15.3, o), E.at(m, ap, o), E.at(m, ap, o), f, brick);
      for (const [e, d] of [[a, -1], [b, 1]]) { const P0 = (h, out) => E.at(e - d * 0.0 + d * 0.15, 15.3 + h, out), P1 = (h, out) => E.at(m, ap + h, out);
        K.quad(P0(0, 0.75), P1(0, 0.75), P1(0.4, 0.75), P0(0.4, 0.75), f, cream); K.quad(P0(0.4, -0.3), P1(0.4, -0.3), P1(0.4, 0.75), P0(0.4, 0.75), [E.r[0] * d * 0.3, 1, E.r[1] * d * 0.3], cream); K.quad(P0(0, 0.35), P1(0, 0.35), P1(0, 0.75), P0(0, 0.75), [0, -1, 0], cream); }
      E.box(m - 0.32, m + 0.32, 15.7, 16.75, cream, o, o + 0.18);
      K.quad(E.at(a, 15.3, -0.35), E.at(b, 15.3, -0.35), E.at(m, ap + 0.35, -0.35), E.at(m, ap + 0.35, -0.35), [-E.n[0], 0, -E.n[1]], brick);
    }
    // The cream centre: six pilasters (doubled at the ends), three bays of green sashes with a dark panel between.
    const a = w1[1], b = w2[0], holes = [], bay = 3.35;
    for (const i of [-1, 0, 1]) { const s = c + i * bay; holes.push({ s, w: 2.35, y0: 6.55, y1: 13.0, back: 0.45, glass: false });
      E.glass(s - 1.2, s + 1.2, 6.5, 9.0, -0.45); E.glass(s - 1.2, s + 1.2, 10.85, 13.05, -0.45); E.box(s - 1.2, s + 1.2, 9.0, 10.85, K.plain(PANEL), -0.45, -0.3); E.box(s - 0.8, s + 0.8, 9.5, 10.35, K.plain(C("#38373b")), -0.3, -0.24, { run: K.fine });
      for (const [y0, y1] of [[6.55, 9.0], [10.85, 13.0]]) { E.frame({ s, w: 2.35, y0, y1 }, -0.41, sash, [[0.5], [0.45]], 0.13); E.frame({ s, w: 2.35, y0, y1 }, -0.415, sash, [[0.17, 0.33, 0.67, 0.83], [0.23, 0.72]], 0.06); } }
    E.wall([a, b, CUT, 13.3], holes, cream);
    E.band(a, b, CUT, 6.3, 0.22, cream); E.row(a, b, 0.33, 0.2, 5.95, 6.2, cream, 0.22, 0.27);
    for (const s of [c - 6.0, c - 5.1, c - bay / 2, c + bay / 2, c + 5.1, c + 6.0]) E.pilaster(s, 6.3, 13.3, 0.66, cream, { out: 0.2, cap: 0.6, foot: 0.3 });
    E.box(a, b, 13.3, 14.05, cream, 0, 0.26); E.text("TATTERSALLS  CLUB", c, 13.5, 0.36, K.plain(C("#6f6552")), { o: 0.28, gap: 0.5 });
    E.cornice(a, b, 14.05, 14.8, 0.8, cream, { m0: 0, m1: 0 }); E.row(a, b, 0.5, 0.2, 14.2, 14.5, cream, 0.1, 0.62);
    E.rect(a, b, 14.8, top - 0.25, 0, brick); E.box(a, b, top - 0.25, top + 0.05, cream, -0.4, 0.15, { back: true });
    K.quad(E.at(a, 14, -0.4), E.at(b, 14, -0.4), E.at(b, top, -0.4), E.at(a, top, -0.4), [-E.n[0], 0, -E.n[1]], brick);
    // The green awning across the whole front, arched over the arcade's door, hung on rods.
    const y = 5.1, out = 3.3, n = [E.n[0], 0, E.n[1]];
    E.box(s0, s1, y, y + 0.12, K.plain(C("#d8d6cc")), 0.02, out, { top: false });
    E.box(s0, s1, y + 0.12, y + 0.2, green, 0.02, out);
    for (const [p, q] of [[s0, c - 2.4], [c + 2.4, s1]]) E.box(p, q, y - 0.12, y + 0.62, green, out - 0.12, out, { back: true });
    const arc = []; for (let i = 0; i <= 10; i++) { const t = i / 10 * Math.PI; arc.push([c - Math.cos(t) * 2.4, y + 0.62 + Math.sin(t) * 0.62]); }
    E.flat([[c - 2.4, y - 0.12], ...arc, [c + 2.4, y - 0.12]].reverse(), out + 0.02, green); E.flat([[c - 2.4, y - 0.12], ...arc, [c + 2.4, y - 0.12]], out - 0.1, green);
    E.text("TATTERSALLS CLUB", c, y + 0.38, 0.3, K.plain(C("#c9a24a")), { o: out + 0.05 });
    for (const s of [s0 + 2, c - 3.4, c + 3.4, s1 - 2]) K.beam([...E.xz(s, 0.1), 0].slice(0, 1).concat([7.7, E.xz(s, 0.1)[1]]), [E.xz(s, out - 0.3)[0], y + 0.6, E.xz(s, out - 0.3)[1]], 0.06, 0.06, iron, K.fine);
    void n; void W;
  }

  // ---- The corner block: 22 m on Edward Street and 28.6 m on Queen Street, 29.5 m high ----
  const block = (F, a, b, bays, o0 = 0) => {
    const w = (b - a) / bays, holes = [], y2 = 15.0, y3 = 21.8;
    for (let i = 0; i < bays; i++) {
      const s = a + w * (i + 0.5);
      holes.push({ s, w: 2.1, y0: 6.2, y1: 8.6, back: 0.35, frame: dark, bars: [[0.5], []] }, { s, w: 2.1, y0: 10.2, y1: 12.6, back: 0.35, frame: dark, bars: [[0.5], []] });
      holes.push({ s, w: w - 1.15, y0: y2 - 0.8, y1: y3, back: 1.5, glass: false });
      F.glass(s - w / 2 + 0.5, s + w / 2 - 0.5, y2 - 0.9, 17.6, -1.5); F.glass(s - w / 2 + 0.5, s + w / 2 - 0.5, 18.4, y3 + 0.1, -1.5); F.box(s - w / 2 + 0.5, s + w / 2 - 0.5, 17.6, 18.4, dark, -1.5, -1.2);
      F.frame({ s, w: w - 1.15, y0: y2 - 0.8, y1: y3 }, -1.44, dark, [[0.33, 0.67], []], 0.1);
      holes.push({ s: s - 0.9, w: 0.85, y0: 25.4, y1: 26.3, back: 0.4 });
    }
    F.wall([a, b, CUT, 29.6], holes, tan, { o: o0 });
    // splayed hoods: a wedge that leans out over every second pair of bays
    const hood = (s0, s1, y) => { const d = 1.5, e = 0.75, h = 2.1, f = 1.15, P = (s, v, o) => F.at(s, y + v, o), N = [F.n[0], 0, F.n[1]];
      K.quad(P(s0 + e, f, d), P(s1 - e, f, d), P(s1 - e, h, d), P(s0 + e, h, d), N, tan2); K.quad(P(s0, 0, 0), P(s1, 0, 0), P(s1 - e, f, d), P(s0 + e, f, d), [N[0], -1, N[2]], tan2); K.quad(P(s0, h, 0), P(s1, h, 0), P(s1 - e, h, d), P(s0 + e, h, d), [0, 1, 0], tan2);
      for (const [s, k] of [[s0, 1], [s1, -1]]) { K.quad(P(s, 0, 0), P(s + e * k, f, d), P(s + e * k, h, d), P(s, h, 0), [N[0] - F.r[0] * k * 2, 0, N[2] - F.r[1] * k * 2], tan2); } };
    for (let i = 0; i < bays; i += 2) hood(a + w * i + 0.4, a + w * (i + 1) + 0.5, 22.2);
    for (let i = 1; i < bays; i += 2) hood(a + w * i + 0.9, a + w * (i + 1) - 0.3, 26.8);
    F.band(a, b, 13.4, 13.75, 0.18, tan2); F.band(a, b, CUT, CUT + 0.35, 0.12, tan2);
  };
  const [e0, e1] = range(0, 22); block(E, e0, e1, 5);
  const Qe = K.front(A, ring[3], mid), flipQ = len(Qe.xz(0), A) > 1, Rq = (a, b) => flipQ ? [Qe.L - b, Qe.L - a] : [a, b];
  const [q0, q1] = Rq(0, 27.4); block(Qe, q0, q1, 6);

  // ---- The club's Queen Street front, 13 m: three tall bays of paired windows between flat pilasters, its name above ----
  {
    const [a, b] = Rq(27.4, Qe.L), st = K.stone(STONE), pale = K.stone(C("#ddbfa6")), w = (b - a - 2.2) / 3, holes = [], c = (a + b) / 2, top = 19.2;
    for (let i = 0; i < 3; i++) { const s = a + 1.1 + w * (i + 0.5); for (const [y0, y1] of [[6.2, 8.4], [9.4, 11.8], [12.8, 15.0]]) holes.push({ s, w: 1.7, y0, y1, back: 0.4, frame: dark, bars: [[0.33, 0.67], [0.5]] });
      Qe.band(s - 0.85, s + 0.85, 8.5, 9.3, 0.05, pale); Qe.band(s - 0.85, s + 0.85, 11.9, 12.7, 0.05, pale); }
    Qe.wall([a, b, CUT, top], holes, st);
    for (let i = 0; i <= 3; i++) Qe.pilaster(a + 1.1 + w * i, 5.6, 15.6, 0.95, pale, { out: 0.16, cap: 0.45, foot: 0.5 });
    Qe.band(a, b, 15.6, 16.0, 0.22, pale); Qe.band(a, b, top - 0.35, top, 0.16, pale); Qe.row(a, b, 0.75, 0.35, 18.2, 18.6, pale, 0, 0.12);
    Qe.text("TATTERSALLS", c, 17.35, 0.6, K.plain(C("#5d4a3c"))); Qe.text("CLUB", c, 16.4, 0.6, K.plain(C("#5d4a3c")));
  }

  // ---- Behind the fronts: roofs and walls at the heights the LiDAR has ----
  const inner = E.n.map(v => -v), at = (u, v) => { const p = E.xz(S(u)); return [p[0] + inner[0] * v, p[1] + inner[1] * v]; };
  const plainBack = (col, top, from = 5) => K.grid("punched", col, { storey: 3.6, from, top, bay: 3.2, ww: 0.42, wh: 0.45 });
  const cap = K.roofed(C("#a39e94"));
  const mass = (u0, u1, v0, v1, h, col, from = CUT) => { const p = [at(u0, v0), at(u1, v0), at(u1, v1), at(u0, v1)]; K.walls(p, from, h, plainBack(col, h)); K.roofAt(p, h - 0.02, cap); };
  const p0 = [A, at(22, 0), at(22, 27.4), at(0, 27.4)];
  K.walls(p0, CUT, 29.6, plainBack(TAN, 29.6), e => e === 0 || e === 3); K.roofAt(p0, 29.0, cap);
  mass(22, 30, 7, 18, 34, C("#b9a68b")); mass(20, 30, 18, 38.5, 28.4, C("#b9a68b"));
  K.roofAt([at(22, 0.4), at(46.4, 0.4), at(46.4, 38.5), at(22, 38.5)], 15.2, cap);
  K.walls([at(22, 0), at(46.4, 0), at(46.4, 38.6), at(22, 38.6)], CUT, 15.7, plainBack(BRICK, 15.7), e => e === 0);
  K.roofAt([at(0, 27.4), at(20, 27.4), at(20, 40), at(0.4, 40)], 18.6, cap);
  K.walls([at(0, 27.4), at(22, 27.4), at(22, 40.2), at(0, 40.2)], CUT, 19, plainBack(STONE, 19), e => e === 3 || e === 0);
}
