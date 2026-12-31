// The Old Windmill on Wickham Terrace (1828), the oldest building in Queensland: a round tapering tower with a railed gallery round its
// head, a small round lookout room on it, and the mast of the time ball.
//
// Measured in the State's 2019 LiDAR points (heights above its ground, 49.15 m AHD, and radii about the tower's own middle): the taper
// (PROF), the gallery's floor at 13.9 m and its rail, the room, its roof's edge at 15.9 m, the cap over it and the mast's top at 22.4 m. The
// middle is those points' too: the map's outline stands 2 m off it (`recut` can't say that, so `middle` does).
import { C } from "./kit.js";

export const MIDDLE = [-289.8, -718.7];
// [height, radius]: every half metre in the points, evened out.
const PROF = [[0, 4.3], [0.85, 4.12], [1.85, 3.92], [2.85, 3.74], [3.85, 3.57], [4.85, 3.39], [5.85, 3.21], [6.85, 3.02], [7.85, 2.82], [8.85, 2.65], [9.85, 2.46], [10.85, 2.33], [11.85, 2.27], [13.75, 2.25]];
const DECK = 13.9, RAIL = 15, EAVE = 15.95, TOP = 22.4;
const rad = h => { let k = 1; while (k < PROF.length - 1 && PROF[k][0] < h) k++; const [a, r] = PROF[k - 1], [b, s] = PROF[k]; return r + (s - r) * Math.max(0, Math.min(1, (h - a) / (b - a))); };

// Openings: the way they face (degrees from east toward south), foot, head and width (m); `door` comes down to the ground.
const OPEN = [
  { f: 135, y0: 0, y1: 2.25, w: 1.15, door: true },
  { f: 45, y0: 1.5, y1: 2.7, w: 0.75 }, { f: 225, y0: 1.5, y1: 2.7, w: 0.75 }, { f: 315, y0: 1.5, y1: 2.7, w: 0.75 },
  { f: 90, y0: 4.7, y1: 5.8, w: 0.7 }, { f: 180, y0: 4.7, y1: 5.8, w: 0.7 }, { f: 270, y0: 4.7, y1: 5.8, w: 0.7 }, { f: 0, y0: 4.7, y1: 5.8, w: 0.7 },
  { f: 135, y0: 7.8, y1: 8.8, w: 0.65 }, { f: 315, y0: 7.8, y1: 8.8, w: 0.65 },
  { f: 45, y0: 10.7, y1: 11.6, w: 0.6 }, { f: 225, y0: 10.7, y1: 11.6, w: 0.6 },
];

export default function windmill(K) {
  const [X, Z] = MIDDLE, G = K.ground, low = K.low, D = Math.PI / 180;
  const wall = K.stone(C("#ded5c2")), trim = K.plain(C("#efe9da")), wood = K.plain(C("#e6e0d0")), iron = K.plain(C("#3b3f40")), tin = K.roofed(C("#7f8a86"), false), dark = K.plain(C("#4a4034"));
  const P = (t, r, h) => [X + Math.cos(t) * r, G + h, Z + Math.sin(t) * r];

  // ---- The tower: a round wall with openings cut in it. Its faces are laid out by angle and height, with the openings' edges among the lines. ----
  const N = low ? 20 : 40, holes = OPEN.map(o => { const r = rad(o.y1), a = Math.asin(o.w / 2 / r); return { ...o, t: o.f * D, a }; });
  const angles = new Set(Array.from({ length: N }, (_, i) => +(i / N * 2 * Math.PI).toFixed(4))), levels = new Set(PROF.map(p => p[0]));
  const turn = t => +(((t % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI)).toFixed(4);
  for (const h of holes) { angles.add(turn(h.t - h.a)); angles.add(turn(h.t + h.a)); levels.add(h.y0); levels.add(h.y1); }
  const A = [...angles].sort((a, b) => a - b), H = [...levels].sort((a, b) => a - b), apart = (a, b) => Math.abs(((a - b + 3 * Math.PI) % (2 * Math.PI)) - Math.PI);
  const nor = t => { const k = 0.985; return [Math.cos(t) * k, 0.17, Math.sin(t) * k]; };
  for (let i = 0; i < A.length; i++) {
    const a = A[i], b = i + 1 < A.length ? A[i + 1] : A[0] + 2 * Math.PI, m = (a + b) / 2;
    for (let j = 0; j + 1 < H.length; j++) {
      const y0 = H[j], y1 = H[j + 1], my = (y0 + y1) / 2;
      if (holes.some(h => my > h.y0 && my < h.y1 && apart(m, h.t) < h.a)) continue;
      const p = [P(a, rad(y0), y0), P(b, rad(y0), y0), P(b, rad(y1), y1), P(a, rad(y1), y1)], n = [nor(a), nor(b), nor(b), nor(a)];
      for (const k of [0, 2, 1, 0, 3, 2]) K.rest.v(p[k], n[k], wall);
    }
  }
  K.turned(X, Z, [[4.42, -0.6], [4.42, 0.28], [4.3, 0.34], [4.24, 0.34]], wall, { sides: N });                    // a low plinth
  // Each opening: its jambs back to an upright pane or door set in the wall.
  for (const h of holes) {
    const c = [Math.cos(h.t), Math.sin(h.t)], e = [-c[1], c[0]], rp = rad(h.y1) * Math.cos(h.a) - 0.22, w = h.w / 2;
    const Q = (s, y, r) => [X + c[0] * r + e[0] * s, G + y, Z + c[1] * r + e[1] * s], out = y => rad(y) * Math.cos(h.a) + 0.01;
    for (const s of [-w, w]) K.quad(Q(s, h.y0, rp), Q(s, h.y0, out(h.y0)), Q(s, h.y1, out(h.y1)), Q(s, h.y1, rp), [-e[0] * s, 0, -e[1] * s], trim);
    K.quad(Q(-w, h.y0, rp), Q(w, h.y0, rp), Q(w, h.y0, out(h.y0) + (h.door ? 0 : 0.07)), Q(-w, h.y0, out(h.y0) + (h.door ? 0 : 0.07)), [0, 1, 0], trim);
    K.quad(Q(-w, h.y1, rp), Q(w, h.y1, rp), Q(w, h.y1, out(h.y1)), Q(-w, h.y1, out(h.y1)), [0, -1, 0], trim);
    const F = K.front([X + c[0] * rp + e[0] * w, Z + c[1] * rp + e[1] * w], [X + c[0] * rp - e[0] * w, Z + c[1] * rp - e[1] * w], [X, Z]);
    if (h.door) { F.rect(0, F.L, h.y0, h.y1, 0, dark); F.rect(F.L / 2 - 0.012, F.L / 2 + 0.012, h.y0, h.y1, 0.012, iron, K.fine); K.doors.push([X + c[0] * rad(1), Z + c[1] * rad(1), c[0], c[1], h.w]); }
    else { F.glass(0, F.L, h.y0, h.y1, 0); F.frame({ s: F.L / 2, w: F.L, y0: h.y0, y1: h.y1 }, 0.04, trim, [[0.5], [0.5]], 0.06); }
  }

  // ---- The gallery: struts, a boarded floor, a railing ----
  const S = low ? 8 : 16, RG = 2.95;
  for (let i = 0; i < S; i++) {
    const t = (i + 0.5) / S * 2 * Math.PI, at = (r, h) => [X + Math.cos(t) * r, h, Z + Math.sin(t) * r];
    K.beam(at(2.2, 12.75), at(RG - 0.12, DECK - 0.2), 0.1, 0.12, wood); K.beam(at(2.1, DECK - 0.16), at(RG, DECK - 0.16), 0.1, 0.14, wood);
    K.beam(at(RG - 0.08, DECK), at(RG - 0.08, RAIL), 0.08, 0.08, wood);
  }
  K.turned(X, Z, [[2.2, DECK - 0.08], [RG, DECK - 0.08], [RG + 0.04, DECK - 0.08], [RG + 0.04, DECK], [RG, DECK], [1, DECK + 0.01]], wood, { sides: low ? 16 : 32 });
  const hoop = (r, h, w) => K.turned(X, Z, [[r - w, h - w], [r + w, h - w], [r + w, h + w], [r - w, h + w], [r - w, h - w]], wood, { sides: low ? 16 : 32 });
  hoop(RG - 0.08, RAIL, 0.045); hoop(RG - 0.08, DECK + 0.14, 0.03);
  const B = low ? 32 : 96; for (let i = 0; i < B; i++) { const t = i / B * 2 * Math.PI; K.post(X + Math.cos(t) * (RG - 0.08), Z + Math.sin(t) * (RG - 0.08), 0.014, 0.014, DECK + 0.14, RAIL, wood, { sides: 4, run: K.fine }); }

  // ---- The lookout room, its roof, the cap over it, the mast and its ball ----
  const R = 1.45, M = 8, ring = Array.from({ length: M }, (_, i) => [X + Math.cos((i + 0.5) / M * 2 * Math.PI) * R, Z + Math.sin((i + 0.5) / M * 2 * Math.PI) * R]);
  for (let i = 0; i < M; i++) {
    const F = K.front(ring[i], ring[(i + 1) % M], [X, Z]), m = F.L / 2;
    F.wall([0, F.L, DECK, EAVE - 0.05], [i === 1 ? { s: m, w: 0.7, y0: DECK + 0.02, y1: DECK + 1.75, back: 0.06, glass: true, frame: trim, bars: [[], [0.45]] } : { s: m, w: 0.78, y0: DECK + 0.85, y1: DECK + 1.72, back: 0.06, frame: trim, bars: [[0.5], []] }], wood);
  }
  K.turned(X, Z, [[2.12, EAVE - 0.06], [2.14, EAVE + 0.02], [0.55, EAVE + 0.62]], tin, { sides: low ? 12 : 24, run: K.rest });
  K.turned(X, Z, [[1.4, EAVE - 0.04], [2.12, EAVE - 0.06]], wood, { sides: low ? 12 : 24 });
  K.turned(X, Z, [[0.5, EAVE + 0.55], [0.5, EAVE + 1.35], [0.92, EAVE + 1.35], [0.94, EAVE + 1.42], [0.1, EAVE + 1.95]], tin, { sides: low ? 8 : 16 });
  K.post(X, Z, 0.075, 0.045, EAVE + 1.9, TOP, wood, { sides: 8 });
  K.turned(X, Z, Array.from({ length: 9 }, (_, i) => { const a = -Math.PI / 2 + i / 8 * Math.PI; return [Math.max(0.05, Math.cos(a) * 0.38), EAVE + 2.6 + Math.sin(a) * 0.38]; }), dark, { sides: low ? 8 : 14 });
}
