// The Regent Building, 167 Queen Street Mall: the office front and foyer of the Regent Theatre, 1928–29, Hollinshed
// and Gailey and Charles N. Hollinshed (Queensland Heritage Register 600140;
// en.wikipedia.org/wiki/Regent_Theatre,_Brisbane). Cream render: three arched windows in a banded storey, two storeys
// between giant pilasters, a frieze with the name, a heavy bracketed cornice; a flat pale awning on rods. By eye from
// Wikimedia Commons "Regent Theatre, Brisbane 2020", "Regent Theatre Facade, 167 Queen Street" and "Regent Theatre,
// Queen Street Mall facade". Heights: 2019 LiDAR, 24 m at the front; the foyer runs 47 m back at 24–31 m. The plaster
// swags, lions and shields are reduced to plain blocks.
import { C } from "./kit.js";

const CREAM = C("#e3cfa8"), PALE = C("#ecdcbd"), SASH = C("#5b5348"), WHITE = C("#e9e8e2"), RED = C("#a2574a");
export const CUT = 7.1;                                // the Mall stands 2.9 m above the building's base here
export const STREET = { wall: C("#cbbf9f"), storey: 4.1, flags: 2 };   // no made-up shops: its one mapped shop is drawn

export default function (K, { ring }) {
  const F = K.front(ring[1], ring[2], ring[0]), L = F.L, c = L / 2, wall = K.render(CREAM), trim = K.render(PALE), sash = K.plain(SASH), white = K.plain(WHITE);
  const holes = [], bay = 3.35, s = i => c + i * bay;
  for (const i of [-1, 0, 1]) {
    holes.push({ s: s(i), w: 1.85, y0: 8.5, y1: 11.3, rise: 0.92, back: 0.4, frame: sash, bars: [[0.25, 0.5, 0.75], [0.35, 0.68]], sill: trim, hood: { q: trim, w: 0.3, out: 0.08 } });
    holes.push({ s: s(i), w: 1.75, y0: 13.3, y1: 15.4, back: 0.35, frame: sash, bars: [[0.25, 0.5, 0.75], [0.6]] });
    holes.push({ s: s(i), w: 1.75, y0: 16.9, y1: 18.95, back: 0.35, frame: sash, bars: [[0.25, 0.5, 0.75], [0.3, 0.65]] });
  }
  F.wall([0, L, CUT, 24.1], holes, wall);
  // The banded storey: courses with a joint between, broken by the arches.
  for (let y = 7.7; y < 11.7; y += 0.52) for (const [a, b] of [[0.05, s(-1) - 1.35], [s(-1) + 1.35, s(0) - 1.35], [s(0) + 1.35, s(1) - 1.35], [s(1) + 1.35, L - 0.05]]) F.box(a, b, y, y + 0.46, wall, 0, 0.07, { run: K.fine });
  for (const i of [-1, 0, 1]) { F.box(s(i) - 0.22, s(i) + 0.22, 11.15, 11.95, trim, 0, 0.3); F.row(s(i) - 0.95, s(i) + 0.95, 0.3, 0.16, 12.6, 13.12, trim, 0.02, 0.2); F.band(s(i) - 1.1, s(i) + 1.1, 13.1, 13.28, 0.26, trim);
    F.box(s(i) - 1.0, s(i) + 1.0, 15.65, 16.6, trim, 0, 0.05); F.box(s(i) - 0.25, s(i) + 0.25, 15.85, 16.4, wall, 0.05, 0.12, { run: K.fine }); }
  F.mould(0, L, [[0, 11.95], [0.18, 12.0], [0.32, 12.2], [0.32, 12.38], [0, 12.5]], trim);
  for (const x of [c - 5.35, c - bay / 2, c + bay / 2, c + 5.35]) { F.pilaster(x, 12.5, 19.7, 0.95, wall, { out: 0.24, cap: 0, foot: 0.42 }); F.box(x - 0.55, x + 0.55, 19.3, 20.2, trim, 0, 0.36); F.box(x - 0.3, x + 0.3, 19.5, 19.98, K.render(RED), 0.36, 0.42, { run: K.fine }); }
  F.band(0, L, 20.2, 20.55, 0.3, trim); F.rect(0.2, L - 0.2, 19.35, 20.0, 0.02, trim);
  F.text("REGENT  BUILDING", c, 20.95, 0.52, K.plain(C("#8a7a58")), { gap: 0.55, o: 0.03 });
  F.cornice(0, L, 21.8, 23.35, 1.35, trim, { m0: 0, m1: 0 }); F.row(0, L, 0.62, 0.3, 22.1, 22.55, trim, 0.2, 1.1, K.rest); F.row(0, L, 0.31, 0.16, 21.82, 22.02, trim, 0.1, 0.4);
  F.box(0, L, 23.35, 24.1, wall, -0.5, 0.15, { back: true }); F.box(-0.05, L + 0.05, 23.9, 24.2, trim, -0.55, 0.28, { back: true });
  // The awning: a flat pale tray with a ribbed edge, on rods from red bosses.
  const y = 6.6, out = 3.6;
  F.box(-0.6, L + 0.6, y, y + 0.7, white, 0.02, out); F.row(-0.6, L + 0.6, 0.24, 0.05, y + 0.04, y + 0.66, K.plain(C("#c9c9c4")), out, out + 0.03);
  for (const x of [1.1, c - 1.7, c + 1.7, L - 1.1]) { const a = F.xz(x, 0.12), b = F.xz(x, out - 0.4); K.beam([a[0], 11.4, a[1]], [b[0], y + 0.7, b[1]], 0.05, 0.05, K.plain(C("#8c8a84")), K.fine); F.box(x - 0.16, x + 0.16, 7.75, 8.07, K.render(RED), 0.08, 0.2, { run: K.fine }); }
  // The foyer and offices behind: plain walls at the LiDAR's heights.
  const side = K.grid("punched", C("#d6ccb0"), { storey: 3.9, from: 5, top: 28, bay: 4.2, ww: 0.3, wh: 0.4 }), cap = K.roofed(C("#a8a49b"));
  const [a0, a1, a2, a3, a4] = ring, q = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], m1 = q(a1, a0, 6 / 47), m2 = q(a3, a4, 1 / 42);
  K.walls([a0, m1, a1, a2, a3, m2, a4], CUT, 23.9, side, e => e === 2); K.roofAt([a0, a1, a2, a3, a4], 23.4, cap);
  K.walls([a0, m1, m2, a4], 23.4, 28.4, side); K.roofAt([a0, m1, m2, a4], 28.4, cap);
}
