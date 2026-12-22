// The Shrine of Remembrance in Anzac Square: a round colonnade on a drum at Ann Street's level, stairs curving round it to a landing
// and one flight down to the square, sandstone walls holding up the forecourt. Nothing in the map data has an outline for it, and the
// model's 5 m ground smears its walls into a dune, so besides drawing it this module puts the drawn ground right there (`fix`, read by
// layout.js). The square stays dry in all three floods, and the model's own ground is untouched.
//
// Known: 18 Doric columns in a circle 10 m across, of Helidon sandstone, about 7 m high, on three steps of Queensland granite;
// battle names and rosettes on the ring they carry; iron railings between them; the Eternal Flame in a bronze urn; twin stone stairs round
// it, 19 and 18 steps in their two rows; sandstone retaining walls (anzacsquare.qld.gov.au; the Heritage Register's text as
// Wikipedia gives it). From the State's 2019 LiDAR at 1 m: where it stands, every level, the walls' lines, the flight in the middle.
// By eye: the mouldings, the parapets, the stairs' exact ends, the pools' size, the crypt's door, that it is open to the sky.
import { S } from "../../sim/solver.js";
import { W, fixes } from "../layout.js";
import { raiseAt } from "../kerb.js";
import { kit, C } from "./kit.js";

export const anzacOn = !(new URLSearchParams(location.search).get("nomainwalk") ?? "x").split(",").some(k => k === "" || k === "anzac");

// Its own axes: t along Ann Street (to the north-east), s out over the square, metres from the colonnade's middle.
const CX = 45, CZ = -654, AX = 0.7503, AZ = -0.6611, NX = 0.6611, NZ = 0.7503;
const P = (t, s) => [CX + t * AX + s * NX, CZ + t * AZ + s * NZ];
const LOW = 8.1, LAND = 11.07, TOP = 14.4;                                       // the square, the landing, the platform
const FACE = -9.6, SIDE = 11.9, FRONT = 0.6, T0 = -31, T1 = 33, BACK = -13.6;     // the walls' lines, the slab's back edge
const R0 = 5.6, R1 = 7.6, R2 = 7.9, F0 = 20, F1 = 80, HALF = 2.4, S0 = 7.55, RUN = 0.28;   // the drum, the stairs' ring and its parapet, the flights' ends (degrees)
const street = t => 13.87 + 0.012 * (Math.max(0, -14 - t) + Math.max(0, t - 14));  // Ann Street's footpath
const rad = Math.PI / 180, S1 = S0 + 19 * RUN;
const curve = f => LAND + (street(0) - LAND) * Math.max(0, Math.min(1, (f - F0) / (F1 - F0)));

// Depth behind the walls' face (positive on the forecourt), and heights: what one stands on, and the drawn mesh, kept low under the slab
// (a mesh of 2.5 m squares can't make a wall: its slope hides behind the real one).
const local = (x, z) => [(x - CX) * AX + (z - CZ) * AZ, (x - CX) * NX + (z - CZ) * NZ];
const up = h => LOW * W.vex + h - LOW;
if (anzacOn) fixes.push({
  x0: 10, z0: -690, x1: 82, z1: -626,
  stand(x, z) {
    const [t, s] = local(x, z); if (t < T0 || t > T1 || s < BACK || s > S1 + 0.6) return null;
    const r = Math.hypot(t, s), f = Math.atan2(Math.abs(t), s) / rad;
    if (r < R0) return up(r < 5.05 ? TOP : r < 5.33 ? TOP - 0.18 : TOP - 0.36);
    if (s < FACE || (Math.abs(t) < SIDE && s < FRONT)) return up(street(t)) - raiseAt(x, z);
    if (r < R2) return up(curve(f));
    if (Math.abs(t) < HALF && s < S1) return up(LAND + (LOW - LAND) * Math.max(0, (s - S0) / (S1 - S0)));
    return up(LOW - 0.04);
  },
  mesh(x, z) {
    const [t, s] = local(x, z); if (t < T0 || t > T1 || s < BACK - 1.2 || s > S1 + 0.6) return null;
    return up(FACE - s > 1.9 || (SIDE - Math.abs(t) > 3.6 && FRONT - s > 1.9) ? street(t) - 0.17 : LOW - 0.04);
  },
});
export const anzacStairs = (x, z) => { if (!anzacOn) return false; const [t, s] = local(x, z); return Math.abs(t) < 5 && s > 4 && s < 26; };   // the map's own plain flight, left out

// What stops the walker: { discs: [[x, z, r]], segs: [[ax, az, bx, bz, half width]] }.
export function anzacSolids() {
  if (!anzacOn) return { discs: [], segs: [] };
  const segs = [], line = (a, b, w = 0.2) => segs.push([...P(...a), ...P(...b), w]), at = (r, f) => [r * Math.sin(f * rad), r * Math.cos(f * rad)];
  line([T0, FACE - 0.18], [-SIDE, FACE - 0.18]); line([SIDE, FACE - 0.18], [T1, FACE - 0.18]);
  for (const q of [-1, 1]) {
    line([q * (SIDE - 0.18), FACE], [q * (SIDE - 0.18), FRONT]); line([q * R2, FRONT - 0.18], [q * SIDE, FRONT - 0.18]);
    for (let f = 0; f < 85; f += 8.5) { if (f >= 17) line(at(7.75, q * f), at(7.75, q * (f + 8.5)), 0.15); line(at(R0 - 0.1, q * f), at(R0 - 0.1, q * (f + 8.5)), 0.1); }
    line([q * (HALF + 0.18), 7.2], [q * (HALF + 0.18), S1 + 0.3]);
    const [a, b, c, d] = POOL; line([q * a, c], [q * b, c]); line([q * b, c], [q * b, d]); line([q * b, d], [q * a, d]); line([q * a, d], [q * a, c]);
  }
  return { discs: [[CX, CZ, 4.95]], segs };
}
const POOL = [3.3, 9.6, 8.9, 12.2];
// The Eternal Flame for the night light map (nightlight.js): its light dies inside the drum's edge, since the map knows no heights and the
// drum's own wall stands below it.
export const anzacFires = () => anzacOn ? [[CX, up(TOP + 1.9), CZ, up(TOP), R0 + 0.7]] : [];

// { main, fine }: the whole, and its small parts for near.
export function buildAnzac(low) {
  if (!anzacOn || S.scene !== "cbd") return null;
  const K = kit(LOW * W.vex, 3, Math.atan2(AZ, AX), low), G = K.ground, H = h => G + h - LOW;
  const sand = K.stone(C("#cdbb9e")), wall = K.stone(C("#bcaa8f")), smooth = K.plain(C("#d0c0a4")), granite = K.plain(C("#a7a29b")), tread = K.plain(C("#b4afa7")), pave = K.plain(C(low ? "#b3aa9d" : "#938b80"));
  const bronze = K.plain(C("#4c4131")), iron = K.plain(C("#23262a")), pool = K.plain(C("#3d6468")), dark = K.plain(C("#1d1c1a")), flame = K.plain(C("#ff9a3c"));
  // A level face, and what stands on the platform, has its own height for a street level, so lamplight and the flame's reach it (city.js).
  const on = (q, h) => ({ ...q, street: G + h - LOW });
  const p3 = (t, s, h) => { const [x, z] = P(t, s); return [x, H(h), z]; }, dir = (t, s) => [t * AX + s * NX, 0, t * AZ + s * NZ], pol = (r, f, h) => p3(r * Math.sin(f * rad), r * Math.cos(f * rad), h);
  const N = low ? 0.5 : 1, UP = [0, 1, 0], DOWN = [0, -1, 0];
  const flat = (t0, t1, s0, s1, h, q, run) => K.quad(p3(t0, s0, h), p3(t1, s0, h), p3(t1, s1, h), p3(t0, s1, h), UP, on(q, h), run);
  const upright = (a, b, h0, h1, n, q, run) => K.quad(p3(...a, h0), p3(...b, h0), p3(...b, h1), p3(...a, h1), dir(...n), q, run);
  const box = (t0, t1, s0, s1, h0, h1, q, run) => { flat(t0, t1, s0, s1, h1, q, run); upright([t0, s0], [t1, s0], h0, h1, [0, -1], q, run); upright([t0, s1], [t1, s1], h0, h1, [0, 1], q, run); upright([t0, s0], [t0, s1], h0, h1, [-1, 0], q, run); upright([t1, s0], [t1, s1], h0, h1, [1, 0], q, run); };
  // Round pieces: an upright ring face (facing out, or in), a level ring, over f0…f1 degrees; heights may change with the angle.
  const arc = (r, h0, h1, q, { f0 = 0, f1 = 360, n = Math.round((f1 - f0) / 6 * N), inward = false, run } = {}) => {
    const A = typeof h0 === "function" ? h0 : () => h0, B = typeof h1 === "function" ? h1 : () => h1;
    for (let i = 0; i < n; i++) { const a = f0 + (f1 - f0) * i / n, b = f0 + (f1 - f0) * (i + 1) / n, m = (a + b) / 2 * rad, k = inward ? -1 : 1; K.quad(pol(r, a, A(a)), pol(r, b, A(b)), pol(r, b, B(b)), pol(r, a, B(a)), dir(Math.sin(m) * k, Math.cos(m) * k), q, run); }
  };
  const ring = (r0, r1, h, q, { f0 = 0, f1 = 360, n = Math.round((f1 - f0) / 6 * N), down = false, run } = {}) => {
    const A = typeof h === "function" ? h : () => h;
    for (let i = 0; i < n; i++) { const a = f0 + (f1 - f0) * i / n, b = f0 + (f1 - f0) * (i + 1) / n; K.quad(pol(r0, a, A(a)), pol(r1, a, A(a)), pol(r1, b, A(b)), pol(r0, b, A(b)), down ? DOWN : UP, down ? q : on(q, A(a)), run); }
  };

  // ---- The forecourt: its paving, the walls under it, a parapet along them ----
  const strips = [T0, -14, -SIDE, SIDE, 14, T1];
  for (let i = 0; i + 1 < strips.length; i++) { const a = strips[i], b = strips[i + 1]; K.quad(p3(a, BACK, street(a)), p3(b, BACK, street(b)), p3(b, FACE, street(b)), p3(a, FACE, street(a)), UP, on(pave, street(0))); }
  flat(-SIDE, SIDE, FACE, FRONT, street(0), pave);
  // Its slabs, 1.2 by 0.8 m in broken rows, a shade apart, 1 cm joints between them (the paving under them is the joint's colour).
  const shades = low ? [] : ["#b9b0a3", "#b3aa9d", "#bdb5a9", "#aea598"].map(c => K.plain(C(c)));
  for (let j = 0, s = BACK + 0.02, s1; !low && s < FRONT - 0.4; j++, s = s1 + 0.01) {
    const [a, b] = s < FACE - 0.5 ? [T0, T1] : [-SIDE + 0.36, SIDE - 0.36], strip = s < FACE - 0.5;
    s1 = Math.min(s + 0.79, FRONT - 0.36, strip && s + 1.1 > FACE - 0.36 ? FACE - 0.36 : 1e9);
    for (let i = 0, t = a - (j % 2) * 0.6; t < b; i++, t += 1.2) {
      const t0 = Math.max(a, t), t1 = Math.min(b, t + 1.19); if (t1 - t0 < 0.1 || Math.hypot((t0 + t1) / 2, (s + s1) / 2) < R0 - 0.9) continue;
      const q = shades[(i * 7 + j * 13 + ((i * j) % 5)) % 4]; K.quad(p3(t0, s, street(t0) + 0.006), p3(t1, s, street(t1) + 0.006), p3(t1, s1, street(t1) + 0.006), p3(t0, s1, street(t0) + 0.006), UP, on(q, street(0)), K.fine);
    }
  }
  const PAR = 1.0, TH = 0.36;
  const para = (a, b, n) => {                                                         // a wall from the square to the parapet's coping; n: out of the wall
    const ha = street(a[0]) + PAR, hb = street(b[0]) + PAR, o = (p, d) => [p[0] + n[0] * d, p[1] + n[1] * d], face = (d, la, lb, ta, tb, m, q) => K.quad(p3(...o(a, d), la), p3(...o(b, d), lb), p3(...o(b, d), tb), p3(...o(a, d), ta), dir(...m), q);
    face(0, LOW - 0.3, LOW - 0.3, ha, hb, n, wall); face(-TH, ha - PAR, hb - PAR, ha, hb, [-n[0], -n[1]], wall);
    for (const [d0, d1, h0, h1] of [[0.07, -TH - 0.07, 0, 0.16]]) { face(d0, ha + h0, hb + h0, ha + h1, hb + h1, n, smooth); face(d1, ha + h0, hb + h0, ha + h1, hb + h1, [-n[0], -n[1]], smooth); K.quad(p3(...o(a, d0), ha + h1), p3(...o(b, d0), hb + h1), p3(...o(b, d1), hb + h1), p3(...o(a, d1), ha + h1), UP, smooth); K.quad(p3(...o(a, d0), ha + h0), p3(...o(b, d0), hb + h0), p3(...o(b, 0), hb + h0), p3(...o(a, 0), ha + h0), DOWN, smooth); }
    // a plinth course at the foot and a string course at the paving's level
    for (const [h0, h1, d] of [[LOW - 0.3, LOW + 0.45, 0.09], [ha - PAR - 0.2, ha - PAR + 0.04, 0.06]]) { const e = h0 > LOW ? hb - ha : 0; face(d, h0, h0 + e, h1, h1 + e, n, smooth); K.quad(p3(...o(a, d), h1), p3(...o(b, d), h1 + e), p3(...o(b, 0), h1 + e), p3(...o(a, 0), h1), UP, smooth); }
  };
  para([T0, FACE], [-SIDE, FACE], [0, 1]); para([SIDE, FACE], [T1, FACE], [0, 1]);
  upright([T0, FACE], [T0, BACK], LOW, street(T0), [-1, 0], wall); upright([T1, FACE], [T1, BACK], LOW, street(T1), [1, 0], wall);
  for (const q of [-1, 1]) { para([q * SIDE, FACE], [q * SIDE, FRONT], [q, 0]); para([q * R2, FRONT], [q * SIDE, FRONT], [0, 1]); box(...(q < 0 ? [-SIDE - 0.12, -SIDE + 0.6] : [SIDE - 0.6, SIDE + 0.12]), FRONT - 0.6, FRONT + 0.12, LOW - 0.3, street(0) + PAR + 0.34, smooth); }
  for (const q of [-1, 1]) { const a = q * 7.46, b = q * 8.02, t0 = Math.min(a, b), t1 = Math.max(a, b); box(t0, t1, FRONT - 0.5, FRONT + 0.1, LOW - 0.3, street(0) + PAR + 0.34, smooth); }   // a pier where the stairs' parapet meets it
  // The door to the crypt, at the square's level under the south-western corner.
  upright([-10.9, FRONT + 0.03], [-9.1, FRONT + 0.03], LOW, LOW + 2.5, [0, 1], dark); box(-11.2, -10.9, FRONT, FRONT + 0.14, LOW, LOW + 2.5, smooth); box(-9.1, -8.8, FRONT, FRONT + 0.14, LOW, LOW + 2.5, smooth); box(-11.3, -8.7, FRONT, FRONT + 0.18, LOW + 2.5, LOW + 2.85, smooth);

  // ---- The drum, its three granite steps, the two curved flights and their parapet ----
  arc(R0, LAND - 0.1, street(0) + 0.02, sand, { f0: -90, f1: 90, n: 30 * N });
  for (let i = 0; i < 3; i++) { const r = R0 - i * 0.27, h = street(0) + i * 0.177; arc(r, h, h + 0.177, granite); ring(i < 2 ? r - 0.27 : 0, r, h + 0.177, tread); }
  const n = 18, df = (F1 - F0) / n;
  for (const q of [-1, 1]) {
    for (let i = 0; i < n; i++) {
      const a = F0 + i * df, b = a + df, h0 = LAND + (street(0) - LAND) * i / n, h1 = LAND + (street(0) - LAND) * (i + 1) / n, m = a * rad;
      K.quad(pol(R0, q * a, h0), pol(R1, q * a, h0), pol(R1, q * a, h1), pol(R0, q * a, h1), dir(-q * Math.cos(m), Math.sin(m)), granite);
      ring(R0, R1, h1, tread, { f0: q * a, f1: q * b, n: 1 });
    }
    ring(R0, R2, street(0), tread, { f0: q * F1, f1: q * 91, n: 2 });
    const rail = f => curve(Math.abs(f)) + 0.95, E = 85.6, D = 17.6;                  // (from the middle flight's cheek to the forecourt)
    arc(R2, LOW - 0.3, rail, wall, { f0: q * D, f1: q * E, n: 16 * N }); arc(R1, f => curve(Math.abs(f)) - 0.2, rail, wall, { f0: q * D, f1: q * E, n: 16 * N, inward: true });
    ring(R1 - 0.05, R2 + 0.06, f => rail(f) + 0.12, smooth, { f0: q * D, f1: q * E, n: 16 * N }); arc(R2 + 0.06, rail, f => rail(f) + 0.12, smooth, { f0: q * D, f1: q * E, n: 16 * N }); arc(R1 - 0.05, rail, f => rail(f) + 0.12, smooth, { f0: q * D, f1: q * E, n: 16 * N, inward: true });
  }
  ring(R0, R1, LAND, tread, { f0: -F0, f1: F0, n: 6 }); K.quad(p3(-HALF, 7, LAND), p3(HALF, 7, LAND), p3(HALF, S0, LAND), p3(-HALF, S0, LAND), UP, on(tread, LAND));
  // The tablet on the drum's front, over the landing.
  arc(R0 + 0.05, 11.95, 13.05, bronze, { f0: -9, f1: 9, n: 3 });
  // The middle flight, between stone cheeks that step down with it to a pier.
  for (let i = 0; i < 19; i++) { const s = S0 + i * RUN, h1 = LAND - (LAND - LOW) * i / 19, h0 = LAND - (LAND - LOW) * (i + 1) / 19; upright([-HALF, s], [HALF, s], h0, h1, [0, 1], granite); if (i < 18) flat(-HALF, HALF, s, s + RUN, h0, tread); }
  for (const q of [-1, 1]) {
    const t0 = q * HALF, t1 = q * (HALF + 0.36), y = s => LAND + 0.62 - (LAND - LOW) * Math.max(0, (s - S0) / (S1 - S0)), a = 7.1, b = S1 + 0.1;
    for (const [t, m] of [[t0, -q], [t1, q]]) K.quad(p3(t, a, LOW - 0.3), p3(t, b, LOW - 0.3), p3(t, b, y(b)), p3(t, a, LAND + 0.62), dir(m, 0), wall);
    K.quad(p3(t0, a, LAND + 0.62), p3(t1, a, LAND + 0.62), p3(t1, S0, LAND + 0.62), p3(t0, S0, LAND + 0.62), UP, smooth); K.quad(p3(t0, S0, LAND + 0.62), p3(t1, S0, LAND + 0.62), p3(t1, b, y(b)), p3(t0, b, y(b)), UP, smooth);
    const [m0, m1] = q < 0 ? [t1 - 0.12, t0 + 0.12] : [t0 - 0.12, t1 + 0.12]; box(m0, m1, b, b + 0.6, LOW - 0.3, LOW + 1.05, sand); box(m0 - 0.07, m1 + 0.07, b - 0.07, b + 0.67, LOW + 1.05, LOW + 1.2, smooth);
    // A shallow pool beside it.
    const [pa, pb, pc, pd] = POOL, lo = Math.min(q * pa, q * pb), hi = Math.max(q * pa, q * pb), e = 0.35;
    flat(lo + e, hi - e, pc + e, pd - e, LOW + 0.3, pool);
    box(lo, hi, pc, pc + e, LOW - 0.2, LOW + 0.45, granite); box(lo, hi, pd - e, pd, LOW - 0.2, LOW + 0.45, granite); box(lo, lo + e, pc, pd, LOW - 0.2, LOW + 0.45, granite); box(hi - e, hi, pc, pd, LOW - 0.2, LOW + 0.45, granite);
  }

  // ---- The colonnade: 18 Doric columns, the ring they carry (open to the sky), the urn ----
  const RC = 4.42, HC = TOP + 5.2, M = 18, column = on(sand, TOP), inner = on(smooth, TOP);
  for (let i = 0; i < M; i++) {
    const f = (i + 0.5) * 360 / M, t = RC * Math.sin(f * rad), s = RC * Math.cos(f * rad), [x, z] = P(t, s), h = y => y - LOW;
    K.turned(x, z, [[0.43, h(TOP)], [0.42, h(TOP + 1.7)], [0.34, h(HC - 0.42)], [0.36, h(HC - 0.38)], [0.5, h(HC - 0.2)]], column, { sides: 16 });
    const u = [Math.cos(f * rad), -Math.sin(f * rad)], v = [Math.sin(f * rad), Math.cos(f * rad)], c = (a, b) => P(t + u[0] * a + v[0] * b, s + u[1] * a + v[1] * b), sq = [c(-0.52, -0.5), c(0.52, -0.5), c(0.52, 0.5), c(-0.52, 0.5)];
    K.walls(sq, h(HC - 0.2), h(HC), inner); K.level(sq, h(HC - 0.2), smooth, { down: true });
    if (low) continue;
    // Flutes: a dark-free groove would cost thousands of faces; twelve thin fillets catch the light instead.
    for (let k = 0; k < 12; k++) { const g = (k + 0.5) * 30 * rad, a = [x + Math.cos(g) * 0.425, h(TOP + 0.02), z + Math.sin(g) * 0.425], b = [x + Math.cos(g) * 0.345, h(HC - 0.45), z + Math.sin(g) * 0.345]; K.beam(a, b, 0.035, 0.035, column, K.fine); }
    // Railings to the next column.
    const f2 = f + 360 / M, e = [RC * Math.sin(f2 * rad), RC * Math.cos(f2 * rad)], B = k => { const [X, Z] = P(t + (e[0] - t) * k, s + (e[1] - s) * k); return [X, Z]; };
    for (const y of [0.15, 1.1]) { const p = B(0.25), r = B(0.75); K.beam([p[0], h(TOP + y), p[1]], [r[0], h(TOP + y), r[1]], 0.05, 0.04, iron, K.fine); }
    for (let k = 0; k < 7; k++) { const p = B(0.29 + k * 0.07); K.beam([p[0], h(TOP + 0.05), p[1]], [p[0], h(TOP + 1.12), p[1]], 0.022, 0.022, iron, K.fine); }
  }
  const Q = { n: Math.round(54 * N) }, IN = { ...Q, inward: true };
  arc(4.86, HC, HC + 0.62, sand, Q); ring(4.86, 4.92, HC + 0.62, smooth, { ...Q, down: true }); arc(4.92, HC + 0.62, HC + 0.7, smooth, Q); ring(4.86, 4.92, HC + 0.7, smooth, Q);   // architrave and its band
  arc(4.86, HC + 0.7, HC + 1.32, sand, Q);                                                    // the frieze, with the battles' names
  ring(4.86, 5.2, HC + 1.32, smooth, { ...Q, down: true }); arc(5.2, HC + 1.32, HC + 1.56, smooth, Q); ring(3.95, 5.2, HC + 1.56, smooth, Q); arc(4.7, HC + 1.56, HC + 1.8, sand, Q); ring(4.1, 4.7, HC + 1.8, smooth, Q); arc(4.1, HC + 1.56, HC + 1.8, sand, IN);
  arc(3.95, HC, HC + 1.56, column, IN); ring(3.95, 4.86, HC, smooth, { ...Q, down: true });
  if (!low) for (let i = 0; i < 36; i++) { const f = i * 10, a = pol(4.86, f, HC + 1.01), b = pol(4.93, f, HC + 1.01), rel = p => [p[0], p[1] - G, p[2]]; K.beam(rel(a), rel(b), 0.3, 0.3, smooth, K.fine); K.beam(rel(b), rel(pol(4.96, f, HC + 1.01)), 0.14, 0.14, sand, K.fine); }   // rosettes
  const y = h => TOP + h - LOW;
  K.turned(CX, CZ, [[1.15, y(0)], [1.15, y(0.18)], [0.85, y(0.18)], [0.85, y(0.36)], [0.5, y(0.36)], [0.42, y(1.0)], [0.55, y(1.08)], [0.55, y(1.16)]], granite, { sides: 16 });
  K.turned(CX, CZ, [[0.16, y(1.16)], [0.13, y(1.26)], [0.42, y(1.46)], [0.55, y(1.66)], [0.58, y(1.7)], [0.5, y(1.72)], [0.1, y(1.6)]], bronze, { sides: 16 });
  for (const [r0, r1, a, b] of [[0.13, 0.17, 1.62, 1.74], [0.17, 0.09, 1.74, 1.95], [0.09, 0, 1.95, 2.15]]) K.post(CX, CZ, r0, r1, y(a), y(b), on(flame, TOP + a), { sides: 7 });   // (upright faces: they take its own light after dark)
  return { main: K.rest.geometry(), fine: K.fine.count ? K.fine.geometry() : null };
}
