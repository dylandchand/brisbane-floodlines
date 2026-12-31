// The Old Windmill on Wickham Terrace (1828), the oldest building in Queensland: a round tapering tower of weathered stucco with a
// railed gallery round its head, a small six-sided lookout room on it, and the mast with its copper time ball.
//
// Measured in the State's 2019 LiDAR points (heights above the tower's foot, 49.15 m AHD; radii about its own middle): the taper (PROF),
// the gallery's floor and rail, the room's roof, which stands 0.4 m to the south-east of the middle, the ball, the mast's top, and the edge of
// the raised garden along the street, where a low stone wall stands (WALL). The middle is those points' too: the map's outline stands 2 m
// off it. Which way the openings face, their sizes and the colours were judged by eye from photographs on Wikimedia Commons (looked at
// only), and six windows and doors in all are on record. The weathering is drawn, not copied; the flagpole beside it is left out.
import { C } from "./kit.js";

export const MIDDLE = [-289.8, -718.7];
// [height, radius]: every metre in the points, evened out.
const PROF = [[0, 4.3], [0.85, 4.12], [1.85, 3.92], [2.85, 3.74], [3.85, 3.57], [4.85, 3.39], [5.85, 3.21], [6.85, 3.02], [7.85, 2.82], [8.85, 2.65], [9.85, 2.46], [10.85, 2.33], [11.85, 2.27], [13.75, 2.25]];
const DECK = 13.9, RAIL = 15, EAVE = 15.85, TOP = 22.5, COURSES = [4.5, 8.4, 12.3];
const rad = h => { let k = 1; while (k < PROF.length - 1 && PROF[k][0] < h) k++; const [a, r] = PROF[k - 1], [b, s] = PROF[k]; return r + (s - r) * Math.max(0, Math.min(1, (h - a) / (b - a))); };

// Openings: the way they face (degrees from east toward south), foot, head and width (m).
const OPEN = [
  { f: 340, y0: 0, y1: 2.45, w: 1.25, door: true }, { f: 340, y0: 5.95, y1: 7.25, w: 0.9 },
  { f: 160, y0: 1.75, y1: 3.3, w: 0.9 }, { f: 160, y0: 5.95, y1: 7.25, w: 0.9 },
  { f: 250, y0: 9.45, y1: 10.8, w: 0.9 }, { f: 70, y0: 9.45, y1: 10.8, w: 0.9 },
];
// The garden wall along the street, and what stops the walker there.
const WALL = [[-304, -718.7], [-300.6, -720.3], [-297.4, -721.6], [-294.4, -723], [-291.2, -723.4], [-288, -723.45], [-284.8, -723.4], [-281.6, -723.2], [-278.4, -722.8], [-275.2, -722.3]];
export const posts = WALL.slice(1).flatMap((b, i) => { const a = WALL[i], n = 7; return Array.from({ length: n }, (_, k) => [a[0] + (b[0] - a[0]) * (k + 0.5) / n, a[1] + (b[1] - a[1]) * (k + 0.5) / n, 0.22]); });

export default function windmill(K) {
  const [X, Z] = MIDDLE, G = K.ground, low = K.low, D = Math.PI / 180, mix = (a, b, t) => a.clone().lerp(b, Math.max(0, Math.min(1, t)));
  const base = K.stone(C("#a89c86")), trim = K.plain(C("#c8b48c")), dark = K.plain(C("#37322c")), deck = K.plain(C("#4b443b")), iron = K.plain(C("#6b3a2f")), copper = K.plain(C("#66705d")), tin = K.roofed(C("#8b8d88"), false), rock = K.stone(C("#85705f")), chain = K.plain(C("#3a3a38"));
  const P = (t, r, h) => [X + Math.cos(t) * r, G + h, Z + Math.sin(t) * r];

  // ---- The tower: a round wall with openings cut in it, its faces laid out by angle and height with the openings' edges among the lines. ----
  // Its stucco is sandy above, stained dark through the middle and under each course, paler and patchy at the foot.
  const sand = C("#c0ad8a"), grey = C("#8d8370"), pale = C("#a89f8c"), soot = C("#625c50"), wave = (t, a, b, c) => Math.sin(t * a + b) * Math.sin(t * (a + 4) + c);
  const stain = (t, h) => {
    const edge = 8.6 + 0.7 * wave(t, 3, 1, 2), c = h > edge ? mix(grey, sand, (h - edge) / 1.6) : mix(pale, grey, (h - 2 - wave(t, 5, 4, 1)) / 2.4);
    let s = 0.2 + 0.24 * wave(t, 7, h * 0.5, 3) + 0.14 * wave(t, 11, 2, h * 0.3); for (const y of COURSES) if (h < y && y - h < 1.4) s += (1 - (y - h) / 1.4) * (0.24 + 0.2 * wave(t, 9, y, 5));
    return { ...base, col: mix(c, soot, s) };
  };
  const N = low ? 20 : 48, holes = OPEN.map(o => ({ ...o, t: o.f * D, a: Math.asin(o.w / 2 / rad(o.y1)) }));
  const turn = t => +(((t % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI)).toFixed(4), apart = (a, b) => Math.abs(((a - b + 3 * Math.PI) % (2 * Math.PI)) - Math.PI);
  const angles = new Set(Array.from({ length: N }, (_, i) => turn(i / N * 2 * Math.PI))), levels = new Set([...PROF.map(p => p[0]), ...(low ? [] : PROF.slice(1).map((p, i) => (p[0] + PROF[i][0]) / 2))]);
  for (const h of holes) { angles.add(turn(h.t - h.a)); angles.add(turn(h.t + h.a)); levels.add(h.y0); levels.add(h.y1); }
  const near = (a, b) => b - a > 0.0005, A = [...angles].sort((a, b) => a - b).filter((v, i, l) => !i || near(l[i - 1], v)), H = [...levels].sort((a, b) => a - b).filter((v, i, l) => !i || near(l[i - 1], v));
  const nor = t => [Math.cos(t) * 0.985, 0.17, Math.sin(t) * 0.985];
  for (let i = 0; i < A.length; i++) {
    const a = A[i], b = i + 1 < A.length ? A[i + 1] : A[0] + 2 * Math.PI, m = (a + b) / 2;
    for (let j = 0; j + 1 < H.length; j++) {
      const y0 = H[j], y1 = H[j + 1], my = (y0 + y1) / 2;
      if (holes.some(h => my > h.y0 && my < h.y1 && apart(m, h.t) < h.a)) continue;
      const p = [[a, y0], [b, y0], [b, y1], [a, y1]].map(([t, y]) => [P(t, rad(y), y), nor(t), stain(t, y)]);
      for (const k of [0, 2, 1, 0, 3, 2]) K.rest.v(...p[k]);
    }
  }
  K.turned(X, Z, [[4.46, -1.2], [4.46, 0.24], [4.26, 0.32]], K.stone(C("#978d7a")), { sides: N });                    // a low plinth
  for (const y of COURSES) K.turned(X, Z, [[rad(y) - 0.02, y - 0.07], [rad(y) + 0.045, y - 0.05], [rad(y) + 0.035, y + 0.05], [rad(y) - 0.02, y + 0.08]], K.plain(C("#8f836c")), { sides: N });
  for (let i = 0; i < 12; i++) {                                                                                        // the square holes under the gallery
    const t = (i + 0.5) / 12 * 2 * Math.PI, c = [Math.cos(t), Math.sin(t)], e = [-c[1], c[0]], r = 2.27, q = (s, h) => [X + c[0] * r + e[0] * s, G + h, Z + c[1] * r + e[1] * s];
    K.quad(q(-0.1, 12.75), q(0.1, 12.75), q(0.1, 12.97), q(-0.1, 12.97), [c[0], 0, c[1]], dark, K.fine);
  }
  // Each opening: its jambs back to an upright pane or door set in the wall, and a drip mould over it.
  for (const h of holes) {
    const c = [Math.cos(h.t), Math.sin(h.t)], e = [-c[1], c[0]], rp = rad(h.y1) * Math.cos(h.a) - 0.2, w = h.w / 2, jamb = K.plain(C("#8f836d"));
    const Q = (s, y, r) => [X + c[0] * r + e[0] * s, G + y, Z + c[1] * r + e[1] * s], out = y => rad(y) * Math.cos(h.a) + 0.01;
    for (const s of [-w, w]) K.quad(Q(s, h.y0, rp), Q(s, h.y0, out(h.y0)), Q(s, h.y1, out(h.y1)), Q(s, h.y1, rp), [-e[0] * s, 0, -e[1] * s], jamb);
    K.quad(Q(-w, h.y0, rp), Q(w, h.y0, rp), Q(w, h.y0, out(h.y0) + (h.door ? 0 : 0.07)), Q(-w, h.y0, out(h.y0) + (h.door ? 0 : 0.07)), [0, 1, 0], jamb);
    K.quad(Q(-w, h.y1, rp), Q(w, h.y1, rp), Q(w, h.y1, out(h.y1)), Q(-w, h.y1, out(h.y1)), [0, -1, 0], jamb);
    const F = K.front([X + c[0] * rp + e[0] * w, Z + c[1] * rp + e[1] * w], [X + c[0] * rp - e[0] * w, Z + c[1] * rp - e[1] * w], [X, Z]), o = out(h.y1) - rp;
    F.box(-0.14, F.L + 0.14, h.y1 + 0.04, h.y1 + 0.16, jamb, o - 0.12, o + 0.1);
    if (h.door) {
      F.rect(0, F.L, h.y0, h.y1, 0, trim); F.frame({ s: F.L / 2, w: F.L, y0: 0, y1: h.y1 }, 0.03, K.plain(C("#a8946c")), [[0.5], [0.42, 0.8]], 0.09);
      K.doors.push([X + c[0] * rad(1), Z + c[1] * rad(1), c[0], c[1], h.w]);
    } else { F.glass(0, F.L, h.y0, h.y1, 0); F.frame({ s: F.L / 2, w: F.L, y0: h.y0, y1: h.y1 }, 0.04, trim, [[0.5], [0.33, 0.67]], 0.07); }
  }

  // ---- The gallery: brackets, a floor with a deep dark edge, an iron rail ----
  const S = low ? 8 : 16, RG = 2.95, round = { sides: low ? 16 : 32 };
  for (let i = 0; i < S; i++) {
    const t = (i + 0.5) / S * 2 * Math.PI, at = (r, h) => [X + Math.cos(t) * r, h, Z + Math.sin(t) * r];
    K.beam(at(2.2, 13.15), at(RG - 0.1, DECK - 0.3), 0.1, 0.12, deck); K.beam(at(RG - 0.08, DECK), at(RG - 0.08, RAIL), 0.05, 0.05, iron);
  }
  K.turned(X, Z, [[2.2, DECK - 0.3], [RG, DECK - 0.26], [RG + 0.04, DECK - 0.26], [RG + 0.04, DECK], [RG, DECK], [0.9, DECK + 0.01]], deck, round);
  const hoop = (r, h, w) => K.turned(X, Z, [[r - w, h - w], [r + w, h - w], [r + w, h + w], [r - w, h + w], [r - w, h - w]], iron, round);
  hoop(RG - 0.08, RAIL, 0.035); hoop(RG - 0.08, DECK + 0.14, 0.02);
  const B = low ? 32 : 112; for (let i = 0; i < B; i++) { const t = i / B * 2 * Math.PI; K.post(X + Math.cos(t) * (RG - 0.08), Z + Math.sin(t) * (RG - 0.08), 0.013, 0.013, DECK + 0.14, RAIL, iron, { sides: 4, run: K.fine }); }

  // ---- The lookout room and its low roof, off the middle; the mast through it, the ball and the vane ----
  const cx = X + 0.22, cz = Z + 0.35, six = r => Array.from({ length: 6 }, (_, i) => [cx + Math.cos((i + 0.5) / 3 * Math.PI) * r, cz + Math.sin((i + 0.5) / 3 * Math.PI) * r]);
  const room = six(1.5), eave = six(1.93), wood = K.plain(C("#bfa676")), frame = K.plain(C("#d8c69c"));
  for (let i = 0; i < 6; i++) {
    const j = (i + 1) % 6, F = K.front(room[i], room[j], [cx, cz]), m = F.L / 2, w = { y0: DECK + 0.88, y1: DECK + 1.72, back: 0.06, frame, bars: [[0.5], []] };
    F.wall([0, F.L, DECK, EAVE], [{ ...w, s: m - 0.33, w: 0.56 }, { ...w, s: m + 0.33, w: 0.56 }], wood);
    for (let y = DECK + 0.14; y < DECK + 0.8; y += 0.14) F.rect(0, F.L, y, y + 0.012, 0.008, dark, K.fine);                // its boards
    F.box(-0.04, 0.06, DECK, EAVE, frame, 0, 0.03);
    const [a, b] = [eave[i], eave[j]], up = [(a[0] + b[0]) / 2 - cx, 3, (a[1] + b[1]) / 2 - cz], v = (p, h) => [p[0], G + h, p[1]], tip = [cx, G + EAVE + 0.58, cz];
    K.quad(v(a, EAVE), v(b, EAVE), tip, tip, up, tin); K.quad(v(a, EAVE - 0.12), v(b, EAVE - 0.12), v(b, EAVE), v(a, EAVE), [up[0], 0, up[2]], frame);
  }
  K.level(eave, EAVE - 0.12, wood, { down: true });
  const mx = X - 0.12, mz = Z - 0.27, beam = (dx, dz, h, l, w) => K.beam([mx - dx * l, h, mz - dz * l], [mx + dx * l, h, mz + dz * l], w, w, dark, K.fine);
  K.post(mx, mz, 0.08, 0.035, EAVE + 0.2, TOP, K.plain(C("#8a8578")), { sides: 8 });
  K.turned(mx, mz, Array.from({ length: 13 }, (_, i) => { const a = -Math.PI / 2 + i / 12 * Math.PI; return [Math.max(0.05, Math.cos(a) * 0.6), 17.65 + Math.sin(a) * 0.6]; }), copper, { sides: low ? 10 : 20 });
  beam(1, 0, 21.4, 0.42, 0.03); beam(0, 1, 21.4, 0.42, 0.03); beam(0.8, 0.6, 22.2, 0.55, 0.035);

  // ---- The garden wall: rough stone, a pier every 3 m with a chain slung between ----
  WALL.forEach((p, i) => {
    K.post(p[0], p[1], 0.36, 0.34, -1.3, 0.82, rock, { sides: 4 }); K.turned(p[0], p[1], [[0.34, 0.8], [0.4, 0.82], [0.4, 0.92], [0.05, 1]], rock, { sides: 4 });
    const q = WALL[i + 1]; if (!q) return;
    K.beam([p[0], -0.5, p[1]], [q[0], -0.5, q[1]], 0.34, 1.6, rock);
    const at = u => [p[0] + (q[0] - p[0]) * u, 0.78 - 0.3 * (1 - (2 * u - 1) ** 2), p[1] + (q[1] - p[1]) * u], n = low ? 3 : 8;
    for (let k = 0; k < n; k++) K.beam(at(k / n), at((k + 1) / n), 0.035, 0.035, chain, K.fine);
  });
}
