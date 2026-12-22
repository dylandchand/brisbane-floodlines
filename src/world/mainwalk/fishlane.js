// The brick office block on Fish Lane with Saccharomyces Beer Cafe at its foot (unnamed on the map: five storeys,
// LiDAR 19–21 m). Brick piers between ribbons of dark window, pale floor slabs that stand out as sunshades, a wide
// pale eave, brick stair towers, and along the lane a single-storey brick front with black grilles and a hedge on its
// roof.
// By eye from Wikimedia Commons "Saccharomyces Beer Café in Fish Lane, South Brisbane, Queensland" and "Fish Lane,
// South Brisbane, 2020, 02", which show the lane side from both ends. The other three sides are drawn the same way
// without a picture of them. Which part is one storey and where the towers stand: 2019 LiDAR (4 m, and 18–19 m).
import { C } from "./kit.js";

const BRICK = C("#ab6a55"), PALE = C("#d8cfba"), EAVE = C("#dcd8cc"), FRAME = C("#33373a"), BLACK = C("#1f2122"), HEDGE = C("#3f5a2e"), HEDGE2 = C("#58763a");
export const CUT = 4.0;
export const STREET = { wall: BRICK, storey: 3.4, flags: 8, bay: 2.5, ww: 0.6, wh: 0.52 };   // brick with windows; only its mapped shops get shopfronts

export default function (K, { ring }) {
  const O = ring[13], d = [ring[0][0] - O[0], ring[0][1] - O[1]], l = Math.hypot(...d), ux = d[0] / l, uz = d[1] / l, at = (u, v) => [O[0] + ux * u - uz * v, O[1] + uz * u + ux * v];   // u along the south side, v to the south of it
  const brick = K.brick(BRICK), pale = K.render(PALE), frame = K.plain(FRAME), black = K.plain(BLACK), LEN = 88, N = -27, TOP = 18.8, H = 3.7, mid = at(44, -13);
  const face = (a, b, { from = CUT, out = 1.0 } = {}) => {
    const F = K.front(a, b, mid), L = F.L, n = Math.max(1, Math.round(L / 4.4)), w = L / n;
    F.rect(0, L, from, TOP, -0.35, brick);
    for (let y = 4.0; y < TOP - 1; y += H) {
      if (y < from - 0.1) continue;
      const y0 = y + 1.0, y1 = y + H - 0.45;             // brick spandrel, ribbon of glass, slab
      F.rect(0, L, y, y0, -0.05, brick); K.quad(F.at(0, y0, -0.35), F.at(L, y0, -0.35), F.at(L, y0, -0.05), F.at(0, y0, -0.05), [0, 1, 0], pale);
      for (let i = 0; i < n; i++) for (let j = 0; j < 3; j++) { const p = w - 0.7, s0 = i * w + 0.35 + p * j / 3, s1 = s0 + p / 3; F.glass(s0 + 0.05, s1 - 0.05, y0 + 0.05, y1, -0.3, { col: FRAME }); F.rect(s1 - 0.05, s1 + 0.05, y0, y1, -0.27, frame, K.fine); }
      for (let i = 0; i < n; i++) F.rect(i * w + 0.35, (i + 1) * w - 0.35, y0 + 0.62, y0 + 0.7, -0.27, frame, K.fine);
      F.box(0, L, y1, y + H, pale, -0.35, 0.0, { ends: 0 }); F.box(-0.1, L + 0.1, y + H - 0.24, y + H - 0.02, pale, 0, y + H > TOP - 1 ? 0.2 : out);
    }
    for (let i = 0; i <= n; i++) { const s = Math.min(L - 0.35, Math.max(0.35, i * w)); F.box(s - 0.35, s + 0.35, from, TOP, brick, -0.35, 0.12); }
    F.box(-1.2, L + 1.2, TOP, TOP + 0.32, K.plain(EAVE), -1, 1.7); F.box(0, L, TOP - 0.02, TOP + 0.9, pale, -2.2, -1.9);
  };
  // The lane side in four stretches between the towers, then the other sides.
  face(at(0, N), at(9.7, N)); face(at(18, N), at(54, N)); face(at(75.4, N), at(LEN, N)); face(at(54, -24.8), at(70.3, -24.8));
  face(at(LEN, N), at(LEN, 0)); face(at(0, N), at(0, 0)); face(at(0, 0), at(LEN, 0));
  for (const u of [54]) K.quad(...[[u, N, CUT], [u, -24.8, CUT], [u, -24.8, TOP], [u, N, TOP]].map(([a, b, h]) => { const p = at(a, b); return [p[0], K.ground + h, p[1]]; }), [ux, 0, uz], brick);
  // The brick stair towers, a storey over the eave, with a slot of glass up one side.
  for (const [u0, u1, v0, h] of [[9.7, 18, -31.6, 21.4], [70.4, 75.4, -31, 20.6]]) {
    const p = [at(u0, v0), at(u1, v0), at(u1, -22), at(u0, -22)]; K.walls(p, u1 > 20 ? CUT : 0, h, brick); K.level(p, h - 0.3, K.roofed(C("#9a958b")), { run: K.roof });
    K.walls(p, h - 0.02, h + 0.14, pale);
    const F = K.front(p[0], p[1], mid); for (let y = 5.2; y < h - 3; y += H) F.glass(F.L * 0.5 - 0.45, F.L * 0.5 + 0.45, y, y + 2.0, 0.02, { col: FRAME });
  }
  // The single-storey front along the lane: a black parapet screen and the hedge on its roof; grilles over the brick below.
  {
    const F = K.front(at(18, -29.7), at(40.7, -29.7), mid), L = F.L;
    K.level([at(18, -29.7), at(40.7, -29.7), at(40.7, N), at(18, N)], CUT, K.roofed(C("#8f8b82")), { run: K.roof });
    F.box(0, L, CUT - 0.1, CUT + 0.2, black, -0.3, 0.1, { back: true }); F.box(0, L, CUT + 0.75, CUT + 0.85, black, -0.12, 0.0, { back: true }); F.row(0, L, 0.3, 0.06, CUT + 0.2, CUT + 0.75, black, -0.09, -0.03);
    for (let s = 0.4, i = 0; s < L - 0.3; s += 0.62, i++) { const [x, z] = F.xz(s, -0.12 + ((i * 5) % 3) * 0.09), h = CUT + 0.95 + ((i * 7) % 4) * 0.11, r = 0.42 + ((i * 3) % 4) * 0.05; K.turned(x, z, [[0.05, h - 0.62], [r, h - 0.32], [r * 0.95, h], [0.02, h + 0.34]], K.plain(i % 3 ? HEDGE : HEDGE2), { sides: 6 }); }
  }
  const cap = K.roofed(C("#a7a297"));
  K.roofAt([at(1.5, N + 1.5), at(LEN - 1.5, N + 1.5), at(LEN - 1.5, -1.5), at(1.5, -1.5)], TOP + 0.34, cap);
  K.roofAt([at(5, -8), at(LEN - 5, -8), at(LEN - 5, -1.9), at(5, -1.9)], TOP + 1.9, cap); K.walls([at(5, -8), at(LEN - 5, -8), at(LEN - 5, -1.9), at(5, -1.9)], TOP, TOP + 1.9, K.plain(EAVE));
}
