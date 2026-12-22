// The Terminus (the Fox Hotel in the photographs), corner of Melbourne and Hope Streets, South Brisbane. A
// three-storey hotel of dark red-brown brick: a narrow cut-off corner between fluted cream strips, rows of small
// windows under tiled hoods on scrolled brackets, cream sill bands, a line of dentils, a brick parapet, and a dark
// roof deck set back on top; a street awning round the ground storey, arched over the door. By eye from Wikimedia
// Commons "The Fox Hotel, South Brisbane", "… 01" and "… 06" (2019–20).
// Heights: 2019 LiDAR, walls 16 m, roof deck 18 m. No heritage entry or article was found for it, so its date isn't
// given; the side away from the two streets isn't in the pictures and is left plain. Its name is the map's.
import { C } from "./kit.js";

const BRICK = C("#7b5146"), CREAM = C("#d8cdb4"), TILE = C("#5b524b"), DARK = C("#2f2d2c"), PALE = C("#cfc6b3"), AWN = C("#57504a");
export const CUT = 4.5;
export const STREET = { wall: C("#a08a6d"), storey: 3.9, flags: 2 };   // its own arched windows, not made-up shops: the one mapped shop is drawn

export default function (K, { ring, shops }) {
  const mid = [-848, 216], brick = K.brick(BRICK), cream = K.render(CREAM), tile = K.plain(TILE), dark = K.plain(DARK), sash = K.plain(DARK), pale = K.plain(PALE), TOP = 15.7;
  // The tall part stands on the two streets; a low yard building closes the back (LiDAR 5–9 m).
  const p = [ring[0], ring[1], ring[2], [-860.1, 211.2], [-857, 210.6], [-843, 201.4], ring[10], ring[11], ring[13]];
  const face = (a, b, n, name) => {
    const F = K.front(a, b, mid), L = F.L, holes = [], s0 = 2.2, s1 = L - 2.2, step = (s1 - s0) / n, at = i => s0 + step * (i + 0.5);
    for (const y of [6.0, 10.1]) for (let i = 0; i < n; i++) holes.push({ s: at(i), w: 1.15, y0: y, y1: y + 2.0, back: 0.35, frame: sash, bars: [[0.5], [0.5]], home: true });
    F.wall([0, L, CUT, TOP], holes, brick);
    for (const y of [5.7, 9.8]) F.band(0.2, L - 0.2, y, y + 0.26, 0.1, cream);
    for (const y of [8.2, 12.3]) {                      // the tiled hoods, on a pair of brackets either side of each window
      const a = s0 - 0.5, b = s1 + 0.5, P = (s, o, h) => F.at(s, h, o);
      K.quad(P(a, 0, y + 1.0), P(b, 0, y + 1.0), P(b - 0, 1.25, y + 0.25), P(a, 1.25, y + 0.25), [F.n[0], 1.5, F.n[1]], tile);
      F.box(a, b, y + 0.1, y + 0.25, dark, 1.17, 1.27, { back: true }); K.quad(P(a, 0, y + 0.18), P(b, 0, y + 0.18), P(b, 1.2, y + 0.18), P(a, 1.2, y + 0.18), [0, -1, 0], K.plain(C("#8b7f6c")));
      for (const [s, k] of [[a, -1], [b, 1]]) K.quad(P(s, 0, y + 0.12), P(s, 1.25, y + 0.12), P(s, 1.25, y + 0.25), P(s, 0, y + 1.0), [F.r[0] * k, 0, F.r[1] * k], tile);
      for (let i = 0; i < n; i++) for (const e of [-0.95, 0.95]) F.mould(at(i) + e - 0.13, at(i) + e + 0.13, [[0, y - 0.42], [0.22, y - 0.42], [0.34, y - 0.2], [0.95, y - 0.12], [1.0, y + 0.18], [0, y + 0.18]], cream);
    }
    F.row(0.2, L - 0.2, 0.62, 0.3, 13.75, 14.05, cream, 0, 0.12); F.band(0, L, 14.05, 14.35, 0.14, cream); F.box(0, L, TOP, TOP + 0.32, cream, -0.4, 0.12, { back: true });
    K.quad(F.at(0, 14, -0.38), F.at(L, 14, -0.38), F.at(L, TOP, -0.38), F.at(0, TOP, -0.38), [-F.n[0], 0, -F.n[1]], brick);
    // The street awning: a deep fascia with a row of small dentils, arched over the way in on one front.
    const y = 4.0, out = 3.0, c = L * 0.42;
    F.box(-0.1, L + 0.1, y + 0.1, y + 0.2, K.plain(C("#c9bfa9")), 0.02, out, { top: false }); F.box(-0.1, L + 0.1, y + 0.2, y + 0.3, dark, 0.02, out);
    F.box(-0.1, L + 0.1, y, y + 0.62, K.plain(AWN), out - 0.14, out, { back: true }); F.box(-0.1, L + 0.1, y + 0.62, y + 0.74, cream, out - 0.2, out + 0.1, { back: true }); F.row(0, L, 0.4, 0.14, y + 0.42, y + 0.58, cream, out, out + 0.06);
    if (name) {
      const arc = []; for (let i = 0; i <= 12; i++) { const t = i / 12 * Math.PI; arc.push([c + Math.cos(t) * 2.0, y + 0.6 + Math.sin(t) * 1.0]); }
      F.flat([...arc, [c - 2.0, y], [c + 2.0, y]], out + 0.1, K.plain(AWN)); F.flat([...arc, [c - 2.0, y], [c + 2.0, y]], out - 0.1, K.plain(AWN)); F.hood({ s: c, w: 4.0, y0: y, y1: y + 1.6, rise: 1.0 }, out + 0.1, { q: cream, w: 0.16, out: 0.08 });
      F.text(name, c, y + 0.62, 0.42, pale, { o: out + 0.14 });
    }
    for (let i = 0; i <= n; i++) { const s = 1 + (L - 2) * i / n, a = F.xz(s, 0.05), b = F.xz(s, out - 0.4); K.beam([a[0], 5.6, a[1]], [b[0], y + 0.3, b[1]], 0.05, 0.05, dark, K.fine); }
  };
  const name = (shops[0] || "").toUpperCase();
  face(ring[13], ring[0], 4, name); face(ring[1], ring[2], 4, null);
  {                                                     // the cut-off corner and its fluted strips
    const F = K.front(ring[0], ring[1], mid), L = F.L, c = L / 2;
    F.wall([0, L, CUT, TOP], [{ s: c, w: 1.2, y0: 6.0, y1: 7.6, back: 0.3, frame: sash }, { s: c, w: 1.2, y0: 10.1, y1: 12.1, back: 0.3, frame: sash }], brick);
    for (const y of [5.7, 9.8, 14.05]) F.band(0, L, y, y + 0.26, 0.1, cream); F.box(0, L, TOP, TOP + 0.32, cream, -0.4, 0.12, { back: true });
    for (const [a, b, s] of [[ring[13], ring[0], 0.75], [ring[1], ring[2], 0.75]]) { const G = K.front(a, b, mid), near = Math.hypot(G.xz(0)[0] - F.xz(c)[0], G.xz(0)[1] - F.xz(c)[1]) < 4 ? s : G.L - s; G.box(near - 0.62, near + 0.62, 5.9, 13.6, K.render(C("#8d867a")), 0, 0.12); for (const e of [-0.36, 0, 0.36]) G.box(near + e - 0.09, near + e + 0.09, 5.8, 13.7, cream, 0.12, 0.26); }
    F.box(-0.6, L + 0.6, 4.0, 4.62, K.plain(AWN), 2.86, 3.0, { back: true }); F.box(-1.4, L + 1.4, 4.1, 4.3, dark, 0.02, 2.95); F.box(-0.8, L + 0.8, 4.62, 4.74, cream, 2.8, 3.1, { back: true });
  }
  const side = K.grid("punched", C("#8a5c4c"), { storey: 4.1, from: 5.6, top: TOP, bay: 3.6, ww: 0.32, wh: 0.46, flags: 8 });
  K.walls(p, CUT, TOP, side, e => e <= 1 || e === 8); K.walls(p, 0, CUT, side, e => !(e >= 3 && e <= 5));
  const cap = K.roofed(C("#8c8880"));
  K.roofAt(p, 15.0, cap); K.roofAt(ring, CUT, cap);
  // The roof deck: a dark flat roof on posts, set back, over a screen hung with pale strips.
  const c0 = p.reduce((a, q) => [a[0] + q[0] / p.length, a[1] + q[1] / p.length], [0, 0]), inn = p.map(q => { const dx = c0[0] - q[0], dz = c0[1] - q[1], l = Math.hypot(dx, dz); return [q[0] + dx / l * 2.6, q[1] + dz / l * 2.6]; }), eave = p.map(q => { const dx = c0[0] - q[0], dz = c0[1] - q[1], l = Math.hypot(dx, dz); return [q[0] + dx / l * 1.3, q[1] + dz / l * 1.3]; });
  K.roofAt(eave, 18.1, cap); K.level(eave, 17.75, dark, { down: true }); K.walls(eave, 17.75, 18.1, dark);
  K.walls(inn, 15, 17.75, K.plain(C("#39342f")));
  for (const [a, b] of [[inn[8], inn[0]], [inn[1], inn[2]]]) { const F = K.front(a, b, c0); for (let s = 0.3, i = 0; s < F.L - 0.2; s += 0.42, i++) { const h = 0.7 + ((i * 7) % 5) * 0.16; F.box(s - 0.13, s + 0.13, 17.7 - h, 17.7, K.plain(C("#a99c84")), 0.1, 0.14, { run: K.fine, ends: 0, top: false }); } }
}
