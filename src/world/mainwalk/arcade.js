// Brisbane Arcade, 160 Queen Street Mall, 1923–24, Richard Gailey junior (Queensland Heritage Register 600058;
// en.wikipedia.org/wiki/Brisbane_Arcade): red face brick banded in cream, three storeys and five bays, the end bays
// with French doors on iron balconies under pediments, a dark cornice, a stepped brick parapet carrying the name, and
// a deep green panelled awning. By eye from Wikimedia Commons "Brisbane Arcade (31069662886)". Heights: 2019 LiDAR, 18
// m at the Mall front; behind it the arcade's raised roof at 18 m between lower ones at 13 m, and 21–22 m toward
// Adelaide Street. The Adelaide Street front follows the same design at its own height ("Brisbane Arcade 117 Adelaide
// St Brisbane P1150610"), more plainly.
import { C } from "./kit.js";

const BRICK = C("#a56b5b"), CREAM = C("#e9e1cd"), GREEN = C("#2f5347"), LGREEN = C("#8fae9d"), WHITE = C("#ecebe4"), PINK = C("#b98a7e"), IRON = C("#2b3234");
export const CUT = 6.9;                                // the Mall and Adelaide Street stand 2.5–3 m above its base
export const STREET = { wall: C("#3a3c3b"), storey: 3.9 };

export default function (K, { ring }) {
  const brick = K.brick(BRICK), cream = K.render(CREAM), green = K.plain(GREEN), pale = K.render(LGREEN), sash = K.plain(WHITE), pink = K.render(PINK), iron = K.plain(IRON), dark = K.plain(C("#3d4a44"));
  const front = (F, full) => {
    const L = F.L, c = L / 2, end = 4.3, mid = (L - 2 * end) / 3, holes = [], y1 = [9.0, 11.3], y2 = [12.6, 14.75], top = 17.0;
    const bays = [end / 2, end + mid * 0.45, c, L - end - mid * 0.45, L - end / 2];
    bays.forEach((s, i) => { const w = i === 2 ? 3.7 : i % 4 ? 2.6 : 2.9;
      for (const [a, b] of [y1, y2]) holes.push({ s, w, y0: a, y1: b, back: 0.3, frame: sash, bars: [i === 2 ? [0.125, 0.25, 0.375, 0.5, 0.625, 0.75, 0.875] : [0.17, 0.33, 0.5, 0.67, 0.83], [0.3, 0.62]] }); });
    F.wall([0, L, CUT, 15.5], holes, brick);
    // cream bands run through the brick at the sill, middle and head of each storey, between the windows
    const gaps = []; { let s = 0; bays.forEach((b, i) => { const w = (i === 2 ? 3.7 : i % 4 ? 2.6 : 2.9) / 2 + 0.18; gaps.push([s, b - w]); s = b + w; }); gaps.push([s, L]); }
    for (const y of [9.5, 10.85, 11.85, 13.2, 14.35]) for (const [a, b] of gaps) F.band(a, b, y, y + 0.3, 0.04, cream);
    F.band(0, L, 8.15, 8.35, 0.08, cream);
    bays.forEach((s, i) => { const w = (i === 2 ? 3.7 : i % 4 ? 2.6 : 2.9) / 2;
      for (const [a, b] of [y1, y2]) { F.box(s - w - 0.14, s - w, a - 0.1, b + 0.14, pink, 0, 0.07); F.box(s + w, s + w + 0.14, a - 0.1, b + 0.14, pink, 0, 0.07); F.box(s - w - 0.14, s + w + 0.14, b, b + 0.14, pink, 0, 0.07); }
      if (i % 4) { F.box(s - w * 0.75, s + w * 0.75, y2[0] - 0.5, y2[0] - 0.14, pale, 0, 0.06); F.box(s - w * 0.75, s + w * 0.75, y1[0] - 0.5, y1[0] - 0.14, pale, 0, 0.06); if (i !== 2) F.box(s - 0.35, s + 0.35, y1[1] + 0.18, y1[1] + 0.85, K.render(C("#6f9384")), 0, 0.14); }
      else for (const y of [y1[0], y2[0]]) {           // balconies on the end bays
        F.box(s - 1.75, s + 1.75, y - 0.3, y - 0.12, cream, 0, 0.95); F.box(s - 1.75, s + 1.75, y + 0.8, y + 0.86, iron, 0.88, 0.94, { run: K.fine, back: true });
        F.row(s - 1.72, s + 1.72, 0.16, 0.035, y - 0.12, y + 0.8, iron, 0.9, 0.93); for (const e of [-1.73, 1.73]) F.row(s + e - 0.03, s + e + 0.03, 1, 0.05, y - 0.12, y + 0.86, iron, 0, 0.94);
        for (const e of [-1, 1]) F.box(s + e - 0.14, s + e + 0.14, y - 0.75, y - 0.3, K.plain(GREEN), 0, 0.6); } });
    // cornice, pediments over the end bays, the stepped parapet and its name stone
    F.band(0, L, 15.05, 15.4, 0.1, pale); F.cornice(0, L, 15.4, 16.0, 0.85, dark, { m0: 0, m1: 0 }); F.row(0, L, 0.55, 0.22, 15.52, 15.76, dark, 0.1, 0.6);
    F.box(0, L, 15.95, top, brick, -0.4, 0.02, { back: true }); F.box(0, L, top - 0.02, top + 0.14, cream, -0.45, 0.08, { back: true });
    for (const s of [end / 2, L - end / 2]) {
      const n = [F.n[0], 0, F.n[1]], a = s - end / 2 - 0.25, b = s + end / 2 + 0.25, ap = 17.35;
      K.quad(F.at(a + 0.3, 16.0, 0.3), F.at(b - 0.3, 16.0, 0.3), F.at(s, ap - 0.3, 0.3), F.at(s, ap - 0.3, 0.3), n, cream);
      for (const [e, d] of [[a, -1], [b, 1]]) { K.quad(F.at(e, 15.97, 0.8), F.at(s, ap - 0.02, 0.8), F.at(s, ap + 0.32, 0.8), F.at(e, 16.3, 0.8), n, dark); K.quad(F.at(e, 16.3, 0), F.at(s, ap + 0.32, 0), F.at(s, ap + 0.32, 0.8), F.at(e, 16.3, 0.8), [F.r[0] * d, 1.5, F.r[1] * d], dark); K.quad(F.at(e, 15.97, 0), F.at(s, ap, 0), F.at(s, ap, 0.8), F.at(e, 15.97, 0.8), [0, -1, 0], pink); }
      F.box(s - end / 2 + 0.2, s + end / 2 - 0.2, top, 17.7, brick, -0.4, 0.0, { back: true }); F.box(s - end / 2 + 0.15, s + end / 2 - 0.15, 17.7, 17.84, cream, -0.45, 0.06, { back: true });
    }
    F.box(c - 2.7, c + 2.7, top, 18.1, brick, -0.4, 0.03, { back: true }); F.box(c - 2.75, c + 2.75, 18.1, 18.24, cream, -0.45, 0.09, { back: true });
    F.box(c - 1.6, c + 1.6, 16.45, 17.9, cream, 0.03, 0.12); F.text("BRISBANE", c, 17.3, 0.38, K.plain(C("#77694f")), { o: 0.14 }); F.text("ARCADE", c, 16.7, 0.38, K.plain(C("#77694f")), { o: 0.14 });
    if (!full) return;
    // the awning: a panelled green box, the name over the way in
    const y = 6.5, out = 3.5;
    F.box(-0.2, L + 0.2, y, y + 1.05, green, 0.02, out); F.box(-0.25, L + 0.25, y + 1.05, y + 1.2, K.plain(C("#3b6455")), 0.02, out + 0.08);
    F.row(0.1, L - 0.1, 1.55, 1.25, y + 0.2, y + 0.85, K.plain(C("#3a6153")), out, out + 0.03);
    F.box(c - 1.75, c + 1.75, y - 0.05, y + 1.45, K.plain(C("#2a4b40")), out - 0.1, out + 0.14, { back: true }); F.text("BRISBANE", c, y + 0.78, 0.38, sash, { o: out + 0.17 }); F.text("ARCADE", c, y + 0.2, 0.38, sash, { o: out + 0.17 });
    F.box(0, L, y - 0.06, y - 0.01, K.plain(C("#cfd3cc")), 0.05, out - 0.15, { top: false, ends: 0 });
  };
  const ins = [(ring[0][0] + ring[5][0]) / 2, (ring[0][1] + ring[5][1]) / 2];
  front(K.front(ring[1], ring[9], ins), true); front(K.front(ring[5], ring[7], ins), false);
  // Between the two fronts, at the LiDAR's heights: the front block, the arcade's raised roof between lower ones, the back block.
  const o = ring[1], d = [ring[2][0] - o[0], ring[2][1] - o[1]], l = Math.hypot(...d), ux = d[0] / l, uz = d[1] / l, at = (u, v) => [o[0] + ux * u - uz * v, o[1] + uz * u + ux * v];
  const v1 = ring[0], sg = (v1[0] - o[0]) * -uz + (v1[1] - o[1]) * ux > 0 ? 1 : -1, cap = K.roofed(C("#a39e94")), col = C("#b3a493");
  const mass = (u0, u1, a, b, h, skip) => { const p = [at(u0, a * sg), at(u1, a * sg), at(u1, b * sg), at(u0, b * sg)]; K.walls(p, CUT, h, K.grid("punched", col, { storey: 3.8, from: 5, top: h, bay: 4, ww: 0.3, wh: 0.4 }), skip); K.roofAt(p, h - 0.02, cap); };
  mass(0.4, 14, 0, 19.8, 16.2, e => e === 3); mass(14, 21, 0, 20, 14.8); mass(21, 66, 0, 20.6, 13); mass(21, 66, 6.8, 15.6, 18); mass(66, 84, 0.8, 21, 21.6); mass(84, 89, 1.8, 21.2, 16.2, e => e === 1);
}
