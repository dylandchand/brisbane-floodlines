// The figure people.js draws: one body sculpted in code, worn differently by everyone. Nobody real is modelled.
//
// Three parts. `figure(level)` builds the mesh: a head with a face, hair in several styles, hands, and clothes as shapes of
// their own (trousers, shorts, a skirt, a shirt, a suit or rain jacket, hats, bags) over one body; every piece of dress is
// always in the mesh and folds away on whoever isn't wearing it. `figureMaterial()` is the one shader: it turns the joints
// it is handed, shapes the body (build, belly, bust, shoulders, a child's larger head) and colours the parts. `pose()` works
// the joints out here, in plain numbers: legs by where the feet are (planted while they carry weight, so nobody skates),
// hands by what they reach for.
//
// Levels: 3 within a few metres, 2 to 25 m, 1 beyond, 0 on phones. All share the shader, so a new level costs no opening time.
// Measures are metres on a figure 1.75 m tall, facing +z; +x is its left.
import * as THREE from "three/webgpu";
import { attribute, vec3, vec4, float, sin, cos, max, abs, exp, mix, step, floor, mod, clamp, dot, sqrt, sign, smoothstep, fract, Fn, varyingProperty, cameraViewMatrix } from "three/tsl";

export const HIP = 0.92, KNEE = 0.49, ANKLE = 0.075, SEAT = 0.53, SHOULDER = 1.42, ELBOW = 1.115, NECK = 1.525;
const HIP_X = 0.088, ARM_X = 0.178, THIGH = HIP - KNEE, SHIN = KNEE - ANKLE, UPPER = SHOULDER - ELBOW, FORE = ELBOW - 0.785;   // to the palm
export const CYCLE = 1.32, RUN_CYCLE = 2.3;              // m covered in one full cycle (two steps), walking and running, at height 1
export const STRIDE = 44;                                // floats an instance (11 vec4, `pose` and `dress` say which)

// What is worn or carried: bits of two masks (`wear` in looks.js), and which piece shows for each. Bits over 23 are the second's.
export const BIT = {
  trousers: 0, legs: 1, shorts: 2, skirt: 3, short: 4, bob: 5, long: 6, tight: 7, pony: 8, bun: 9, curly: 10, sunhat: 11, cap: 12,
  handbag: 13, backpack: 14, shoulderbag: 15, suit: 16, rain: 17, hoodup: 18, umbrella: 19, pram: 20, glasses: 21, phone: 22,
  apron: 24, tray: 25, collar: 26, belt: 27, hem: 28, sleeves: 29, tee: 30, hooddown: 31, coat: 32, tie: 33, paper: 34, stick: 35, crown: 36, shades: 37, tucked: 38, thongs: 39, cup: 40, laces: 41,
};
// Colours by part: the first eight are the person's own, the rest fixed or worked from those.
const C = { top: 0, bottom: 1, skin: 2, hair: 3, shoe: 4, second: 5, bag: 6, hat: 7, white: 8, dark: 9, lips: 10, jaw: 11, steel: 12, brow: 13, glow: 14, pale: 15 };

// ---------- sculpting ----------
const TAU = Math.PI * 2, clamp01 = x => Math.max(0, Math.min(1, x)), ss = (a, b, x) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const bump = (x, s) => Math.exp(-(x / s) * (x / s));
// A smooth pseudo-random wobble (−1 to 1), for cloth and hair.
const wob = (x, y, z) => (Math.sin(x * 1.7 + Math.sin(y * 1.3 + 0.7) * 1.9 + z) + Math.sin(y * 2.1 - z * 1.1 + Math.sin(x * 0.9 + 2) * 1.6) + Math.sin(z * 1.9 + x * 0.6 - y * 1.4)) / 3;
// Rings [y, half-width, front, back, middle x, middle z, squareness], smooth between them.
function ringAt(R, y) {
  let i = 0; while (i < R.length - 2 && y > R[i + 1][0]) i++;
  const a = R[i], b = R[i + 1], h = b[0] - a[0] || 1e-6, t = clamp01((y - a[0]) / h), p = R[i - 1] || a, q = R[i + 2] || b, out = [y];
  for (let k = 1; k < 7; k++) {
    const d = k === 6 ? 2 : 0, A = a[k] ?? d, B = b[k] ?? d, P = p[k] ?? d, Q = q[k] ?? d;
    const ma = a === p ? B - A : (B - P) / (b[0] - p[0] || 1) * h, mb = b === q ? B - A : (Q - A) / (q[0] - a[0] || 1) * h, t2 = t * t, t3 = t2 * t;
    out.push((2 * t3 - 3 * t2 + 1) * A + (t3 - 2 * t2 + t) * ma + (3 * t2 - 2 * t3) * B + (t3 - t2) * mb);
  }
  return out;
}
const pw = (v, p) => Math.sign(v) * Math.abs(v) ** (2 / p);
const onRing = (r, th) => { const s = pw(Math.sin(th), r[6]), c = pw(Math.cos(th), r[6]); return [r[4] + r[1] * s, r[0], r[5] + (c >= 0 ? r[2] : r[3]) * c]; };

class Sculpt {
  constructor(level) { this.level = level; this.pos = []; this.nor = []; this.rig = []; this.tag = []; this.idx = []; }
  n(...a) { return a[Math.min(this.level, a.length - 1)]; }       // a count by level: phones, far, near, close
  // A sheet of points at(u, v), u round it (closed with `wrap`), v along it. `t`: what it is: { bit, col, ao, side, hip,
  // shin, arm, head, flat (how far its light is taken as facing front or back only: where a sleeve meets the body, so the two
  // shade as one) }, numbers or functions of (point, u, v). Faces are turned outward from the sheet's middle.
  sheet(nu, nv, at, t, wrap = true) {
    const o = this.pos.length / 3, cols = wrap ? nu : nu + 1, P = [], I = [];
    for (let j = 0; j <= nv; j++) for (let i = 0; i < cols; i++) P.push(at(i / nu, j / nv));
    for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
      const a = j * cols + i, b = j * cols + (i + 1) % cols, c = a + cols, d = b + cols;
      for (const f of [[a, b, d], [a, d, c]]) { const [p, q, r] = f.map(k => P[k]); if (Math.hypot(...cross(p, q, r)) > 1e-10) I.push(f); }
    }
    const m = [0, 1, 2].map(k => P.reduce((a, p) => a + p[k], 0) / P.length), N = P.map(() => [0, 0, 0]);
    let out = 0;
    for (const [a, b, c] of I) { const x = cross(P[a], P[b], P[c]); for (let k = 0; k < 3; k++) { out += x[k] * ((P[a][k] + P[b][k] + P[c][k]) / 3 - m[k]); for (const v of [a, b, c]) N[v][k] += x[k]; } }
    const s = out < 0 ? -1 : 1, get = (v, d, ...a) => typeof v === "function" ? v(...a) : v ?? d;
    // Points that meet (a pole) share a normal, so tips shade smoothly.
    const seen = new Map();
    P.forEach((p, i) => { const k = p.map(x => Math.round(x * 1e4)).join(); if (seen.has(k)) { const q = seen.get(k); for (let a = 0; a < 3; a++) N[q][a] += N[i][a]; N[i] = N[q]; } else seen.set(k, i); });
    P.forEach((p, i) => {
      const u = (i % cols) / nu, v = Math.floor(i / cols) / nv, f = get(t.flat, 0, p, u, v), q = f ? [N[i][0] * (1 - f), N[i][1], N[i][2]] : N[i], L = Math.hypot(...q) * s || 1, arm = get(t.arm, 0, p, u, v), bit = t.bit ?? -1;
      this.pos.push(...p); this.nor.push(q[0] / L, q[1] / L, q[2] / L);
      this.rig.push(get(t.side, 0, p, u, v), get(t.hip, 0, p, u, v), get(t.shin, 0, p, u, v), arm);
      this.tag.push(bit < 0 ? 0 : bit < 24 ? 2 ** bit : -(2 ** (bit - 24)), get(t.col, 0, p, u, v), get(t.ao, 1, p, u, v), get(t.head, 0, p, u, v));
    });
    for (const [a, b, c] of I) this.idx.push(o + a, o + (s > 0 ? b : c), o + (s > 0 ? c : b));
  }
  // A solid of rings from y0 to y1 (or at the heights in `ys`). `fold`(theta, y, point): how far its surface stands out there.
  // `hem`: the foot turned in and dark, so an open end looks open. `lift`(theta, y): how much higher it is there (a slanting hem). `sx`, `cx`: mirrored or moved sideways.
  loft(R, seg, ys, t, { fold = null, hem = 0, lift = null, cx = 0, sx = 1, th0 = 0, th1 = TAU } = {}) {
    const Y = Array.isArray(ys) ? ys : Array.from({ length: ys + 1 }, (_, k) => R[0][0] + (R.at(-1)[0] - R[0][0]) * k / ys), wrap = th1 - th0 > TAU - 0.01, inn = hem ? 1 : 0;
    this.sheet(seg, Y.length - 1 + inn, (u, v) => {
      const j = Math.round(v * (Y.length - 1 + inn)), y = Y[Math.max(0, j - inn)], th = th0 + (th1 - th0) * u, r = ringAt(R, y), p = onRing(r, th);
      const f = fold ? fold(th, y, p) : 0, k = Math.hypot(p[0] - r[4], p[2] - r[5]) || 1, g = inn && !j ? 1 - hem / k : 1 + f / k;
      return [cx + sx * (r[4] + (p[0] - r[4]) * g), y + (inn && !j ? Math.min(0.03, hem * 1.6) : 0) + (lift ? lift(th, y) : 0), r[5] + (p[2] - r[5]) * g];
    }, inn ? { ...t, ao: (p, u, v) => v === 0 ? 0.3 : (typeof t.ao === "function" ? t.ao(p, u, v) : t.ao ?? 1) } : t, wrap);
  }
  ball(rx, ry, rz, x, y, z, seg, rows, t) {
    this.sheet(seg, rows, (u, v) => { const a = u * TAU, b = (v - 0.5) * Math.PI; return [x + rx * Math.sin(a) * Math.cos(b), y + ry * Math.sin(b), z + rz * Math.cos(a) * Math.cos(b)]; }, t);
  }
  box(w, h, d, x, y, z, t) {
    const e = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
    for (const n of e) { const a = [n[1], n[2], n[0]], b = [n[2], n[0], n[1]]; const o = this.pos.length / 3; this.sheet(1, 1, (u, v) => [0, 1, 2].map(k => [x, y, z][k] + [w, h, d][k] / 2 * (n[k] + a[k] * (u * 2 - 1) + b[k] * (v * 2 - 1))), t, false); this.face(o, n); }
  }
  // The sheet begun at vertex o is flat: give it this normal, wound to match.
  face(o, n) {
    const c = cross(...[0, 1, 2].map(k => { const i = this.idx[this.idx.length - 3 + k]; return this.pos.slice(i * 3, i * 3 + 3); }));
    if (c[0] * n[0] + c[1] * n[1] + c[2] * n[2] < 0) for (let i = this.idx.length - 6; i < this.idx.length; i += 3) [this.idx[i + 1], this.idx[i + 2]] = [this.idx[i + 2], this.idx[i + 1]];
    for (let i = o; i < this.pos.length / 3; i++) for (let k = 0; k < 3; k++) this.nor[i * 3 + k] = n[k];
  }
  // A round rod along points [x, y, z, radius]; `flat`: how thick across x.
  pipe(path, seg, t, flat = 1) {
    this.sheet(seg, path.length + 1, (u, v) => {
      const j = Math.round(v * (path.length + 1)), i = Math.max(0, Math.min(path.length - 1, j - 1)), [x, y, z, r] = path[i], a = path[Math.max(0, i - 1)], b = path[Math.min(path.length - 1, i + 1)];
      const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], L = Math.hypot(...d) || 1, dx = d[0] / L, dy = d[1] / L, dz = d[2] / L;
      const ref = Math.abs(dx) > 0.8 ? [0, 0, 1] : [1, 0, 0], q = ref[0] * dx + ref[1] * dy + ref[2] * dz, s = [ref[0] - q * dx, ref[1] - q * dy, ref[2] - q * dz], sl = Math.hypot(...s);
      const sx = s[0] / sl, sy = s[1] / sl, sz = s[2] / sl, tx = dy * sz - dz * sy, ty = dz * sx - dx * sz, tz = dx * sy - dy * sx, R = j === 0 || j === path.length + 1 ? 0 : r, A = u * TAU, ca = Math.cos(A) * R * flat, sa = Math.sin(A) * R;
      return [x + sx * ca + tx * sa, y + sy * ca + ty * sa, z + sz * ca + tz * sa];
    }, t);
  }
  geometry() {
    const g = new THREE.InstancedBufferGeometry(), f = (a, n) => new THREE.BufferAttribute(new Float32Array(a), n);
    g.setAttribute("position", f(this.pos, 3)); g.setAttribute("normal", f(this.nor, 3)); g.setAttribute("rig", f(this.rig, 4)); g.setAttribute("tag", f(this.tag, 4));
    g.setIndex(this.idx);
    return g;
  }
}
function cross(p, q, r) { const a = [q[0] - p[0], q[1] - p[1], q[2] - p[2]], b = [r[0] - p[0], r[1] - p[1], r[2] - p[2]]; return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]; }

// ---------- the head ----------
// The skull and jaw as rings: chin to crown. Features stand on it as soft bumps, by where a point is on the face.
const SKULL = [[1.536, 0.016, 0.026, 0.03, 0, 0.04], [1.545, 0.036, 0.05, 0.042, 0, 0.03], [1.56, 0.05, 0.071, 0.05, 0, 0.016], [1.58, 0.0595, 0.087, 0.058, 0, 0.002, 2.1], [1.6, 0.0645, 0.096, 0.068, 0, -0.006, 2.15],
  [1.625, 0.0685, 0.098, 0.08, 0, -0.008, 2.2], [1.655, 0.0725, 0.1, 0.09, 0, -0.008, 2.2], [1.69, 0.0755, 0.101, 0.094, 0, -0.008, 2.2], [1.72, 0.0755, 0.098, 0.092, 0, -0.008, 2.15], [1.742, 0.07, 0.088, 0.084, 0, -0.008, 2.1],
  [1.758, 0.058, 0.07, 0.069, 0, -0.009], [1.769, 0.037, 0.043, 0.045, 0, -0.01], [1.7745, 0.001, 0.001, 0.001, 0, -0.01]];
const EYE_Y = 1.66, EYE_X = 0.0305;
function feature(ax, y) {
  let d = 0.0034 * bump(ax - 0.027, 0.021) * bump(y - 1.683, 0.008);                                      // brow ridge
  d -= 0.0088 * bump(ax - EYE_X, 0.0165) * bump(y - EYE_Y, 0.011);                                         // eye sockets
  const down = clamp01((1.676 - y) / 0.052), under = ss(1.606, 1.619, y);
  d += (0.0045 + 0.0145 * down) * bump(ax, 0.0075 + 0.004 * down) * under * ss(1.69, 1.672, y);              // the nose
  d += 0.008 * bump(ax - 0.0115, 0.0065) * bump(y - 1.6175, 0.0065);                                         // its wings
  d += 0.0045 * bump(ax - 0.044, 0.018) * bump(y - 1.638, 0.017);                                           // cheekbones
  d += 0.0062 * bump(ax, 0.02) * bump(y - 1.597, 0.0045) + 0.0062 * bump(ax, 0.0175) * bump(y - 1.5865, 0.005);   // lips
  d -= 0.0045 * bump(ax, 0.023) * bump(y - 1.5915, 0.0022);                                                  // and the line between
  d -= 0.0035 * bump(ax, 0.02) * bump(y - 1.576, 0.005);                                                     // under them
  d += 0.0065 * bump(ax, 0.02) * bump(y - 1.557, 0.011);                                                     // the chin
  d -= 0.002 * bump(ax - 0.026, 0.007) * bump(y - 1.602, 0.016);                                             // the fold from nose to mouth
  return d;
}
function headPoint(th, y, face = 1) {
  const p = onRing(ringAt(SKULL, y), th);
  if (face) p[2] += feature(Math.abs(p[0]), y) * ss(0.035, 0.07, p[2]) * face;
  return p;
}
const FACE_Y = [1.536, 1.541, 1.549, 1.557, 1.566, 1.574, 1.5795, 1.584, 1.588, 1.5915, 1.5945, 1.598, 1.603, 1.608, 1.6125, 1.617, 1.622, 1.629, 1.638, 1.6465, 1.653, 1.659, 1.665, 1.672, 1.679, 1.687, 1.698, 1.715, 1.735, 1.753, 1.767, 1.7745];
const FACE_TH = [0, 0.055, 0.11, 0.165, 0.225, 0.29, 0.36, 0.44, 0.53, 0.65, 0.8, 1.0, 1.25, 1.55, 1.95, 2.45, Math.PI];
function shadeFace(p) {
  const ax = Math.abs(p[0]), y = p[1];
  if (p[2] < 0.03) return y < 1.56 ? 0.72 : 1;
  let a = 1 - 0.3 * bump(ax - EYE_X, 0.015) * bump(y - EYE_Y - 0.003, 0.008);
  a -= 0.4 * bump(ax, 0.012) * bump(y - 1.609, 0.0032) + 0.45 * bump(ax, 0.021) * bump(y - 1.5915, 0.0021);
  a -= 0.16 * bump(ax, 0.018) * bump(y - 1.576, 0.004) + 0.12 * bump(ax - 0.0225, 0.0045) * bump(y - 1.608, 0.012);
  return Math.max(0.35, a - 0.3 * ss(1.55, 1.536, y));
}
const isLip = p => Math.abs(p[0]) < 0.0235 - Math.abs(p[1] - 1.5915) * 0.9 && p[1] > 1.5825 && p[1] < 1.6 && p[2] > 0.05;
// How much of a beard grows here, 0 to 1: the jaw up to the ears, the chin, the upper lip.
const jawW = p => {
  if (p[2] < -0.02 || isLip(p)) return 0;
  const ax = Math.abs(p[0]), y = p[1], side = ss(0.022, 0.034, ax) * ss(1.608 + ss(0.045, 0.072, ax) * 0.045, 1.59 + ss(0.045, 0.072, ax) * 0.045, y), lip = ss(0.031, 0.024, ax) * ss(1.6145, 1.6095, y) * ss(1.598, 1.6025, y);
  return Math.max(side, ss(1.583, 1.573, y), lip) * ss(-0.02, 0.0, p[2]);
};

// Hair as a shell standing off the skull above a line that runs round the head: line(theta) its lower edge, off(theta, v)
// its thickness, v from that edge (0) to the crown (1).
function hairShell(b, bit, seg, rows, line, off, lump = 0.0015, freq = 1) {
  b.sheet(seg, rows, (u, v) => {
    const th = u * TAU, a = th > Math.PI ? TAU - th : th, y0 = line(a), y = y0 + (1.7744 - y0) * (1 - (1 - v) ** 1.25), p = headPoint(th, y, 0);
    const n = [p[0] / 0.0755, (p[1] - 1.665) / 0.11, (p[2] + 0.004) / 0.1], L = Math.hypot(...n) || 1, t = v === 0 ? (seg < 8 ? 0.003 : -0.006) : off(a, v) + (seg < 8 ? 0.008 + 0.014 * Math.sin(v * Math.PI) : 0) + lump * wob(th * 9 * freq, y * 60 * freq, th * 3);   // (with few sides, their flats must clear the skull)
    return [p[0] + n[0] / L * t, p[1] + n[1] / L * t, p[2] + n[2] / L * t];
  }, { bit, col: C.hair, head: 1, ao: (p, u, v) => (v < 0.02 ? 0.55 : 0.78 + 0.22 * v) * (0.9 + 0.14 * wob(u * TAU * 14, p[1] * 25, 3)) });
}
// Hair hanging round the back and sides, open at the face: rings [y, half-width, front, back, x, z] with the opening's half-angle.
function curtain(b, bit, seg, rows, R, open) {
  b.sheet(seg * 2, rows, (u, v) => {
    const y = R[0][0] + (R.at(-1)[0] - R[0][0]) * v, r = ringAt(R, y), o = open(v), inner = u >= 0.5, k = inner ? (u - 0.5) * 2 : u * 2, th = inner ? TAU - o - (TAU - 2 * o) * k : o + (TAU - 2 * o) * k;
    const p = onRing(r, th), edge = Math.min(1, Math.min(k, 1 - k) * 8), s = inner ? 1 - 0.016 / 0.09 * edge : (b.level ? 1 : 1.14) + 0.02 * wob(th * 11, y * 9, 1);
    return [p[0] * s, y - (b.level > 1 ? 0.008 * Math.abs(wob(th * 7, 0, 2)) * (1 - v) : 0), r[5] + (p[2] - r[5]) * s];
  }, { bit, col: C.hair, head: (p) => ss(1.44, 1.56, p[1]) * 0.6 + 0.4, ao: (p, u) => u >= 0.5 ? 0.45 : 0.85 + 0.14 * wob(u * TAU * 22, p[1] * 12, 3) });
}

// ---------- the whole figure ----------
export function figure(level) {
  const b = new Sculpt(level), low = level === 0, near = level >= 2, close = level === 3, n = (...a) => b.n(...a);
  const cloth = near ? 1 : 0;

  // Head and face, ears, eyes and brows.
  const ths = close ? [...FACE_TH, ...FACE_TH.slice(1, -1).reverse().map(t => TAU - t)] : null;
  const rows = close ? FACE_Y : near ? [1.536, 1.555, 1.575, 1.5915, 1.6025, 1.614, 1.632, 1.66, 1.68, 1.705, 1.74, 1.762, 1.7745] : low ? [1.536, 1.575, 1.66, 1.735, 1.7745] : [1.536, 1.565, 1.61, 1.655, 1.71, 1.755, 1.7745];
  const hs = ths ? ths.length : n(6, 8, 16);
  b.sheet(hs, rows.length - 1, (u, v) => headPoint(ths ? ths[Math.round(u * hs)] : u * TAU, rows[Math.round(v * (rows.length - 1))], low ? 0.8 : 1),
    { col: p => close && isLip(p) ? C.lips : near ? C.jaw - 0.44 + 0.88 * jawW(p) : C.skin, head: 1, ao: near ? shadeFace : p => p[2] > 0.05 && Math.abs(p[1] - EYE_Y) < 0.02 ? 0.75 : 1 });
  for (const s of [1, -1]) {
    if (near) b.ball(0.007, 0.03, 0.0175, 0.0745 * s, 1.648, -0.012, n(0, 0, 5, 9), n(0, 0, 4, 6), { col: C.skin, head: 1, ao: close ? p => 1 - 0.3 * bump(p[2] + 0.008, 0.009) * bump(p[1] - 1.65, 0.016) : 0.95 });
    if (!near) continue;
    const ez = headPoint(0.4, EYE_Y)[2] - 0.0048;
    b.ball(0.0132, 0.0055, 0.0072, EYE_X * s, EYE_Y, ez, close ? 9 : 5, close ? 5 : 3, { col: close ? C.pale : C.dark, head: 1, ao: close ? 0.6 : 1 });
    if (close) {
      b.ball(0.0056, 0.0053, 0.003, EYE_X * s, EYE_Y, ez + 0.0056, 7, 4, { col: C.dark, head: 1 });                                               // iris and pupil
      b.pipe([-1, -0.4, 0.3, 1].map(k => [(EYE_X + 0.0142 * k) * s, EYE_Y + 0.0052 - 0.0046 * k * k, ez + 0.0069 - 0.0042 * k * k, 0.0013]), 4, { col: C.dark, head: 1 });   // the upper lashes
      b.pipe([-1, -0.3, 0.4, 1].map(k => [(EYE_X + 0.015 * k) * s, EYE_Y + 0.0088 - 0.0042 * k * k, ez + 0.0058 - 0.004 * k * k, 0.0034]), 5, { col: C.skin, head: 1, ao: 0.88 });   // the lids
      b.pipe([-1, 0, 1].map(k => [(EYE_X + 0.0135 * k) * s, EYE_Y - 0.0068 + 0.0036 * k * k, ez + 0.0056 - 0.0036 * k * k, 0.0022]), 5, { col: C.skin, head: 1, ao: 0.84 });
    }
    b.pipe([-1, -0.35, 0.35, 1].map(k => { const x = 0.031 + 0.0175 * k, y = 1.6855 - 0.0012 * k - 0.003 * k * k; return [x * s, y, headPoint(Math.asin(Math.min(1, x / 0.0755)), y)[2] + 0.0005, 0.0032 - 0.0011 * Math.max(0, k)]; }), close ? 5 : 3, { col: C.brow, head: 1 });
  }
  // The neck, widening into the shoulders.
  b.loft([[1.43, 0.085, 0.05, 0.072, 0, -0.022], [1.465, 0.063, 0.05, 0.063, 0, -0.018], [1.5, 0.055, 0.051, 0.06, 0, -0.012], [1.55, 0.052, 0.049, 0.056, 0, -0.009], [1.59, 0.053, 0.05, 0.055, 0, -0.012]], n(6, 6, 10, 16), n(1, 2, 3, 5),
    { col: C.skin, head: p => ss(1.47, 1.56, p[1]) * 0.8, ao: p => 1 - 0.4 * ss(1.51, 1.56, p[1]) * ss(-0.03, 0.03, p[2]) });

  // Hair: a crop, a bob, long, tied back tight (with a tail or a bun), curls.
  const HS = n(6, 8, 14, 24), HR = n(2, 3, 5, 8);
  const front = (a, hi, side, ear, nape) => a < 0.75 ? hi - 0.004 * Math.cos(a * 4) : a < 1.15 ? hi + (side - hi) * ss(0.75, 1.15, a) : a < 1.7 ? side + (ear - side) * ss(1.2, 1.7, a) : ear + (nape - ear) * ss(1.7, 2.4, a);
  hairShell(b, BIT.short, HS, HR, a => front(a, 1.731, 1.668, 1.665, 1.6), (a, v) => 0.004 + (a < 1 ? 0.013 : 0.008) * ss(0, 0.45, v) + 0.006 * ss(0.5, 1, v) * (a < 1.4 ? 1 : 0.4), 0.0018);
  hairShell(b, BIT.tight, HS, HR, a => front(a, 1.737, 1.685, 1.66, 1.602), (a, v) => 0.004 + 0.006 * ss(0, 0.3, v), 0.0008);
  hairShell(b, BIT.curly, HS, HR, a => front(a, 1.734, 1.66, 1.645, 1.585), (a, v) => 0.012 + 0.032 * ss(0, 0.3, v), 0.0065, 1.4);
  hairShell(b, BIT.crown, HS, HR, a => front(a, 1.733, 1.7, 1.69, 1.65), (a, v) => 0.006 + 0.017 * ss(0, 0.3, v), near ? 0.0012 : 0);
  curtain(b, BIT.bob, n(4, 5, 9, 15), n(1, 2, 4, 7), [[1.55, 0.088, 0.075, 0.1, 0, -0.012], [1.6, 0.093, 0.07, 0.11, 0, -0.012], [1.67, 0.092, 0.075, 0.116, 0, -0.01], [1.74, 0.079, 0.07, 0.1, 0, -0.01]], v => 1.0 - 0.15 * v);
  curtain(b, BIT.long, n(4, 5, 9, 15), n(2, 3, 5, 9), [[1.36, 0.075, 0.02, 0.115, 0, -0.035], [1.43, 0.094, 0.04, 0.115, 0, -0.03], [1.51, 0.088, 0.055, 0.1, 0, -0.022], [1.6, 0.09, 0.068, 0.105, 0, -0.013], [1.68, 0.092, 0.075, 0.114, 0, -0.01], [1.74, 0.079, 0.07, 0.1, 0, -0.01]], v => 1.3 - 0.42 * v);
  b.pipe([[0, 1.7, -0.1, 0.017], [0, 1.705, -0.128, 0.024], [0, 1.67, -0.15, 0.031], [0, 1.61, -0.152, 0.03], [0, 1.55, -0.142, 0.023], [0, 1.5, -0.133, 0.009]].filter((_, k) => near || k % 2 || k === 0), n(3, 4, 6, 10), { bit: BIT.pony, col: C.hair, head: 1, ao: near ? (p, u) => 0.85 + 0.15 * Math.sin(u * TAU * 5) : 0.9 });
  b.ball(0.036, 0.034, 0.032, 0, 1.728, -0.112, n(4, 5, 7, 12), n(3, 3, 5, 7), { bit: BIT.bun, col: C.hair, head: 1, ao: near ? (p, u, v) => 0.85 + 0.15 * Math.sin(u * TAU * 3 + v * 9) : 0.9 });

  // A sun hat with a soft brim; a cap with its peak. The crowns stand clear of the hair.
  const crown = [[1.703, 0.093, 0.112, 0.112, 0, -0.008], [1.735, 0.091, 0.109, 0.11, 0, -0.008], [1.775, 0.083, 0.098, 0.1, 0, -0.008], [1.805, 0.066, 0.078, 0.08, 0, -0.008], [1.8145, 0.001, 0.001, 0.001, 0, -0.008]];
  const over = R => low ? R.map(r => [r[0] + (r[0] > 1.71 ? 0.012 : 0), r[1] * 1.27, r[2] * 1.24, r[3] * 1.24, r[4], r[5]]) : R;   // clear of the phones' coarse hair
  b.loft(over(crown), n(6, 8, 14, 22), n([1.703, 1.787, 1.8265], [1.703, 1.78, 1.8145], 4, 7), { bit: BIT.sunhat, col: C.hat, head: 1, ao: p => p[1] < 1.722 ? 0.55 : 1 });
  b.sheet(n(6, 9, 16, 26), n(1, 1, 2, 3), (u, v) => { const a = u * TAU, r = v > 0.99 ? 0.175 : 0.085 + 0.095 * v; return [Math.sin(a) * r, 1.708 - 0.022 * v * v + 0.008 * v * Math.sin(a * 2 + 1) - (v > 0.99 ? 0.006 : 0), Math.cos(a) * r * 1.1 - 0.008]; }, { bit: BIT.sunhat, col: C.hat, head: 1 });
  if (near) b.sheet(n(6, 10, 16, 26), 1, (u, v) => { const a = -u * TAU, r = 0.075 + 0.1 * v; return [Math.sin(a) * r, 1.704 - 0.028 * v * v + 0.008 * v * Math.sin(a * 2 + 1), Math.cos(a) * r * 1.1 - 0.008]; }, { bit: BIT.sunhat, col: C.hat, head: 1, ao: 0.42 });   // its underside
  b.loft(over([[1.7, 0.0895, 0.107, 0.106, 0, -0.008], [1.74, 0.086, 0.102, 0.102, 0, -0.008], [1.775, 0.07, 0.083, 0.084, 0, -0.008], [1.797, 0.04, 0.047, 0.048, 0, -0.008], [1.801, 0.001, 0.001, 0.001, 0, -0.008]]), n(6, 8, 14, 22), n([1.7, 1.787, 1.813], 3, 4, 6), { bit: BIT.cap, col: C.hat, head: 1 });
  b.sheet(n(2, 4, 8, 12), 3, (u, v) => { const a = (u - 0.5) * 2.1, r = [0, 1, 1, 0][Math.round(v * 3)], y = v > 0.5 ? 0.006 : 0; return [Math.sin(a) * (0.086 + 0.004 * r) * (low ? 1.12 : 1), 1.712 - y - r * (0.012 + 0.018 * Math.abs(a)), (low ? 0.034 : 0.02) + Math.cos(a) * (0.08 + 0.062 * r)]; }, { bit: BIT.cap, col: C.hat, head: 1, ao: (p, u, v) => v > 0.5 ? 0.5 : 0.95 }, false);
  if (near) for (const s of [1, -1]) {                                     // glasses: a frame round each eye, clear of cheek and brow, arms to the ears; dark lenses
    const faceZ = (x, y) => Math.max(...[-0.004, 0, 0.004].map(d => { let th = 0; while (th < 1.5 && headPoint(th, y + d)[0] < x) th += 0.02; return headPoint(th, y + d)[2]; }));
    const k = close ? 14 : 8, z0 = headPoint(0.4, EYE_Y)[2] + 0.0115, plane = (x, y) => z0 - (x / 0.0755) ** 2 * 0.026 + (EYE_Y - y) * 0.2;
    const at = (a, r) => { const x = 0.0325 + 0.0235 * pw(Math.sin(a), 3) * r, y = EYE_Y - 0.0015 + 0.0165 * pw(Math.cos(a), 3) * r * (1 - 0.12 * Math.sin(a) * r); return [x * s, y, plane(x, y)]; };
    let out = 0; for (let i = 0; i < 24; i++) { const [x, y, z] = at(i / 24 * TAU, 1); out = Math.max(out, faceZ(Math.abs(x), y) + 0.003 - z); }
    const push = q => [q[0], q[1], q[2] + out];
    b.pipe(Array.from({ length: k + 1 }, (_, i) => [...push(at(i / k * TAU, 1)), 0.0019]), close ? 5 : 3, { bit: BIT.glasses, col: C.dark, head: 1 });
    b.pipe([[0.055 * s, EYE_Y + 0.005, plane(0.055, EYE_Y) + out, 0.0018], [0.0745 * s, 1.664, 0.035, 0.0018], [0.0785 * s, 1.664, -0.005, 0.0018]], close ? 4 : 3, { bit: BIT.glasses, col: C.dark, head: 1 });
    if (s > 0) b.pipe([[0.01, EYE_Y + 0.004, z0 + out, 0.0018], [0, EYE_Y + 0.006, z0 + out + 0.001, 0.0018], [-0.01, EYE_Y + 0.004, z0 + out, 0.0018]], close ? 4 : 3, { bit: BIT.glasses, col: C.dark, head: 1 });
    b.sheet(k, 1, (u, v) => push(at(u * TAU, v * 0.98 + 0.01)), { bit: BIT.shades, col: C.dark, head: 1, ao: 1.4 });
  }

  // The torso in its shirt: chest, waist and seat, creases drawn to the waist and across the back.
  const TOP = [[1.3, 0.169, 0.121, 0.117, 0, -0.003, 2.65], [1.37, 0.176, 0.11, 0.12, 0, -0.008, 2.75], [1.412, 0.173, 0.089, 0.113, 0, -0.013, 2.6], [1.436, 0.158, 0.072, 0.101, 0, -0.018, 2.3], [1.456, 0.121, 0.061, 0.088, 0, -0.021, 2], [1.474, 0.09, 0.056, 0.077, 0, -0.022, 2], [1.49, 0.067, 0.054, 0.066, 0, -0.018, 2]];
  const TORSO = [[0.99, 0.156, 0.106, 0.112, 0, 0, 2.3], [1.06, 0.147, 0.104, 0.098, 0, 0, 2.3], [1.13, 0.147, 0.107, 0.093, 0, 0.002, 2.3], [1.22, 0.157, 0.117, 0.104, 0, 0, 2.35], ...TOP];
  const LOOSE = [[0.875, 0.186, 0.143, 0.154, 0, 0, 2.35], [0.95, 0.179, 0.133, 0.146, 0, 0, 2.35], [1.03, 0.165, 0.122, 0.125, 0, 0, 2.3], [1.13, 0.16, 0.12, 0.108, 0, 0.001, 2.3], [1.22, 0.163, 0.122, 0.109, 0, 0, 2.35], ...TOP];
  if (low) for (const r of LOOSE) if (r[0] < 1.25) for (const k of [1, 2, 3]) r[k] += 0.012;   // (the phones' few flats must clear what is under them)
  const hipW = p => 0.985 * ss(0.985, 0.86, p[1]), sideW = p => Math.max(-1, Math.min(1, p[0] / 0.055));
  const under = p => 1 - 0.26 * ss(0.13, 0.17, Math.abs(p[0])) * ss(1.1, 1.18, p[1]) * ss(1.32, 1.24, p[1]);
  const seam = p => 0.8 * ss(0.115, 0.165, Math.abs(p[0])) * ss(1.2, 1.3, p[1]);
  const crease = (th, y) => cloth * (0.0035 * wob(th * 2.2 + y * 13, y * 34 + Math.sin(th) * 4, th) * ss(1.3, 1.05, y) + 0.0025 * wob(th * 5, y * 22, 4) + 0.004 * bump(Math.abs(Math.sin(th)) - 0.42, 0.25) * bump(y - 1.3, 0.05) * (Math.cos(th) > 0 ? 1 : 0)) * (0.15 + 0.85 * ss(1.01, 1.08, y));
  b.loft(TORSO, n(6, 8, 14, 24), n([0.99, 1.13, 1.32, 1.43, 1.49], [0.99, 1.12, 1.28, 1.39, 1.44, 1.49], [0.99, 1.06, 1.13, 1.21, 1.29, 1.36, 1.41, 1.438, 1.458, 1.475, 1.49], [0.99, 1.02, 1.05, 1.08, 1.115, 1.15, 1.19, 1.23, 1.27, 1.31, 1.35, 1.385, 1.412, 1.434, 1.454, 1.472, 1.49]), { bit: BIT.tucked, col: C.top, ao: under, flat: seam }, { fold: crease });
  // Tucked in: a belt. A collar, turned down on the shoulders, and a tie.
  b.loft(LOOSE, n(6, 8, 14, 24), n([0.875, 0.97, 1.13, 1.32, 1.43, 1.49], [0.875, 1.0, 1.15, 1.3, 1.39, 1.44, 1.49], [0.875, 0.94, 1.02, 1.11, 1.2, 1.29, 1.36, 1.41, 1.438, 1.458, 1.475, 1.49], [0.875, 0.9, 0.93, 0.965, 1.0, 1.04, 1.08, 1.12, 1.16, 1.2, 1.24, 1.28, 1.32, 1.355, 1.385, 1.412, 1.434, 1.454, 1.472, 1.49]), { bit: BIT.hem, col: C.top, ao: under, flat: seam, side: sideW, hip: p => hipW(p) * 0.92 }, { hem: 0.012, fold: (th, y) => crease(th, Math.max(1.08, y)) + cloth * 0.0065 * Math.sin(th * 5 + Math.sin(th * 2) * 2 + y * 3) * ss(1.12, 0.9, y) });
  if (!low) b.loft([[0.982, 0.164, 0.113, 0.121, 0, 0, 2.3], [0.986, 0.1665, 0.1155, 0.1235, 0, 0, 2.3], [1.014, 0.163, 0.113, 0.116, 0, 0, 2.3], [1.018, 0.156, 0.107, 0.108, 0, 0, 2.3]], n(6, 8, 14, 22), 3, { bit: BIT.belt, col: p => near && Math.abs(p[0]) < 0.02 && p[2] > 0 ? C.steel : C.shoe });
  if (!low) {
    const NECKBAND = [1.515, 0.0625, 0.0585, 0.066, 0, -0.012, 2];
    b.sheet(n(0, 8, 16, 26), n(0, 1, 3, 4), (u, v) => {
      const a = 0.16 + (TAU - 0.32) * u, d = Math.min(a, TAU - a), point = bump(d - 0.5, 0.3), y = 1.513 - v * (0.03 + 0.026 * point), T = onRing(ringAt(TORSO, y), a), N = onRing(NECKBAND, a), k = v * v * (3 - 2 * v), o = 1 + 0.1 * Math.min(1, v * 3);
      return [(N[0] + (T[0] - N[0]) * k) * o, y + 0.004 * v, (N[2] + (T[2] - N[2]) * k + 0.012) * o - 0.012];
    }, { bit: BIT.collar, col: C.top, ao: (p, u, v) => v > 0.99 ? 0.72 : 1.05 }, false);
    if (near) b.pipe([[0, 1.486, 0.052, 0.011], [0, 1.46, 0.07, 0.014], [0, 1.3, 0.128, 0.022], [0, 1.1, 0.114, 0.027], [0, 1.06, 0.111, 0.006]], 6, { bit: BIT.tie, col: C.bag }, 1);
    if (!low && close) b.loft([[1.474, 0.093, 0.054, 0.08, 0, -0.022], [1.483, 0.083, 0.0565, 0.0745, 0, -0.021], [1.492, 0.0665, 0.049, 0.0655, 0, -0.019]], 20, 2, { bit: BIT.hem, col: C.top, ao: 0.82 });   // a neckband
  }

  // Trousers' seat, going with each thigh as it lifts; the legs under them; long, short or none; a skirt.
  b.loft([[0.79, 0.06, 0.04, 0.05, 0, -0.012], [0.82, 0.125, 0.075, 0.088, 0, -0.01, 2.2], [0.865, 0.163, 0.102, 0.122, 0, -0.006, 2.3], [0.92, 0.17, 0.108, 0.13, 0, -0.003, 2.35], [0.97, 0.161, 0.106, 0.119, 0, 0, 2.3], [1.0, 0.155, 0.103, 0.111, 0, 0, 2.3], [1.014, 0.135, 0.088, 0.092, 0, 0, 2.3]], n(6, 8, 14, 20), n([0.79, 0.85, 0.93, 1.014], [0.79, 0.85, 0.93, 1.0], [0.79, 0.825, 0.87, 0.93, 0.98, 1.014], 9), { col: C.bottom, side: sideW, hip: hipW, ao: p => (0.7 + 0.3 * ss(0.8, 0.88, p[1])) * (0.74 + 0.26 * Math.max(ss(0, 0.05, Math.abs(p[0]) - HIP_X), ss(0.86, 0.98, p[1]))) });
  const LEG = [[0.055, 0.031, 0.032, 0.036, 0, -0.012], [0.09, 0.033, 0.034, 0.04, 0, -0.012], [0.17, 0.038, 0.038, 0.05, 0, -0.012], [0.3, 0.05, 0.045, 0.069, 0, -0.012], [0.39, 0.052, 0.049, 0.062, 0, -0.01], [0.47, 0.052, 0.056, 0.05, 0, -0.002], [0.51, 0.054, 0.058, 0.05, 0, 0], [0.6, 0.062, 0.066, 0.062, 0, 0], [0.74, 0.074, 0.08, 0.079, 0, -0.002], [0.86, 0.082, 0.088, 0.09, 0, -0.004], [0.92, 0.07, 0.07, 0.07, 0, -0.004]];
  const shinW = p => ss(KNEE + 0.055, KNEE - 0.055, p[1]) + ss(0.115, 0.06, p[1]);
  for (const s of [1, -1]) {
    const inner = p => 0.72 + 0.28 * Math.max(ss(0.86, 0.6, p[1]), ss(0, 0.05, (p[0] - HIP_X * s) * s)), on = { side: s, hip: 1, shin: shinW };
    b.loft(LEG, n(4, 6, 9, 14), n([0.055, 0.32, 0.49, 0.92], [0.055, 0.3, 0.45, 0.54, 0.92], [0.055, 0.12, 0.22, 0.32, 0.41, 0.49, 0.57, 0.74, 0.92], 15), { ...on, bit: BIT.legs, col: C.skin, ao: inner }, { cx: HIP_X * s, sx: s });
    const loose = LEG.map(r => [r[0], ...[1, 2, 3].map(k => r[k] + 0.009 + 0.011 * ss(0.45, 0.1, r[0])), 0, r[5] - 0.002, 2.15]);
    loose[0] = [0.035, 0.0535, 0.079, 0.056, 0, 0.002, 2.15]; loose[1] = [0.09, 0.052, 0.062, 0.057, 0, -0.006, 2.15];
    if (low) for (const r of loose) if (r[0] < 0.3) for (const k of [1, 2, 3]) r[k] += 0.02;
    const breaks = (th, y) => 0.046 * ss(-0.3, 0.8, Math.cos(th)) * ss(0.2, 0.035, y);                 // the hem higher in front, over the shoe
    const drape = (th, y) => cloth * (0.0045 * Math.sin(y * 105 + 2.4 * Math.sin(th * 1.5 + s)) * bump(y - 0.09, 0.06) + 0.0026 * Math.sin(y * 70 + 2.4 * Math.cos(th + s * 0.6)) * bump(y - 0.48, 0.07) * (0.6 - 0.4 * Math.cos(th)) + 0.0018 * wob(th * 2 + s, y * 18, 1) + 0.0035 * bump(Math.sin(th / 2), 0.12));
    b.loft(loose, n(4, 6, 10, 16), n([0.035, 0.3, 0.49, 0.92], [0.035, 0.27, 0.44, 0.54, 0.92], [0.035, 0.075, 0.13, 0.25, 0.37, 0.44, 0.49, 0.54, 0.64, 0.78, 0.92], [0.035, 0.055, 0.075, 0.097, 0.12, 0.16, 0.23, 0.31, 0.38, 0.42, 0.45, 0.48, 0.51, 0.545, 0.6, 0.68, 0.78, 0.86, 0.92]), { ...on, bit: BIT.trousers, col: C.bottom, ao: inner }, { cx: HIP_X * s, sx: s, hem: low ? 0 : 0.012, fold: drape, lift: breaks });
    b.loft([[0.53, 0.077, 0.082, 0.084, 0, 0, 2.2], [0.62, 0.077, 0.084, 0.084, 0, 0, 2.2], [0.75, 0.083, 0.092, 0.094, 0, -0.002, 2.2], [0.87, 0.087, 0.095, 0.1, 0, -0.004, 2.2], [0.93, 0.07, 0.07, 0.07, 0, -0.004]], n(4, 6, 10, 16), n(2, 2, 4, 6), { ...on, bit: BIT.shorts, col: C.bottom, ao: inner }, { cx: HIP_X * s, sx: s, hem: 0.014, fold: (th, y) => cloth * 0.004 * wob(th * 2.4 + s, y * 30, 2) });
    // A shoe: flat under, a rounded toe, higher at the instep, its sole a band round the foot.
    const shoe = (grow, y0, y1, t, rows2) => b.sheet(n(5, 6, 10, 16), rows2, (u, v) => {
      const a = u * TAU, z = 0.052 + pw(Math.cos(a), 2.5) * (0.125 + grow), k = (z + 0.08) / 0.265, w = (0.036 + 0.0115 * Math.sin(clamp01(k) * Math.PI) + 0.008 * ss(0.4, 0.75, k)) * (1 - 0.16 * ss(0.8, 1.02, k)) + grow;
      const up = y1 == null ? Math.sin(v * Math.PI / 2) : v, top = y1 ?? 0.05 + 0.046 * ss(0.72, 0.3, k) - 0.008 * ss(0.85, 1, k) - 0.022 * ss(0.2, 0, k), r = y1 == null ? v > 0.999 ? 0 : (1 - up ** 2.4) ** (1 / 2.4) : 1;
      return [HIP_X * s + s * 0.006 * k + pw(Math.sin(a), 2.27) * w * r, y0 + (top - y0) * up, 0.052 + (z - 0.052) * (y1 == null ? 1 - 0.2 * up ** 3 : 1)];
    }, t);
    const foot = { side: s, hip: 1, shin: 2 };
    shoe(0, 0.014, null, { ...foot, col: C.shoe, ao: (p, u, v) => 0.8 + 0.2 * v }, n(2, 2, 4, 6));
    if (near) for (const e of [1, -1]) b.pipe([[(HIP_X + 0.008) * s, 0.05, 0.135, 0.004], [(HIP_X + 0.006 + e * 0.017) * s, 0.071, 0.1, 0.0045], [(HIP_X + 0.004 + e * 0.045) * s, 0.03, 0.045, 0.0045]], close ? 5 : 3, { ...foot, bit: BIT.thongs, col: C.dark });
    if (close) for (const [z, y] of [[0.045, 0.082], [0.06, 0.069], [0.076, 0.061]]) b.pipe([[(HIP_X + 0.004 - 0.019) * s, y - 0.0025, z, 0.0022], [(HIP_X + 0.004) * s, y, z + 0.002, 0.0026], [(HIP_X + 0.004 + 0.019) * s, y - 0.0025, z, 0.0022]], 4, { ...foot, bit: BIT.laces, col: C.dark, ao: 3 });
    if (near) shoe(0.0035, 0, 0.018, { ...foot, col: near ? C.pale : C.shoe, ao: 0.62 }, 1);
  }
  b.loft([[0.545, 0.215, 0.165, 0.18, 0, 0, 2.1], [0.66, 0.2, 0.15, 0.166, 0, 0, 2.15], [0.8, 0.186, 0.128, 0.146, 0, 0, 2.25], [0.92, 0.177, 0.114, 0.137, 0, 0, 2.3], [1.0, 0.16, 0.109, 0.116, 0, 0, 2.3], [1.024, 0.147, 0.1, 0.1, 0, 0, 2.3]], n(6, 10, 18, 28), n(2, 3, 6, 9), { bit: BIT.skirt, col: C.bottom, side: p => sideW(p) * 0.72 * ss(0.95, 0.7, p[1]), hip: p => ss(1.0, 0.84, p[1]) * 0.94, ao: p => 0.88 + 0.12 * ss(0.55, 0.7, p[1]) },
    { hem: 0.02, fold: (th, y) => (near ? 0.011 : 0) * Math.sin(th * 7 + Math.sin(th * 3) * 1.2) * ss(0.98, 0.58, y) });

  // Arms: bare, in a short sleeve, a long one, or a jacket's; hands with a thumb and fingers.
  const ARM = [[0.835, 0.0215, 0.0285, 0.0265], [0.87, 0.023, 0.029, 0.028], [0.96, 0.0315, 0.0355, 0.0345], [1.05, 0.0365, 0.04, 0.038], [ELBOW, 0.036, 0.0365, 0.039], [1.18, 0.0385, 0.042, 0.04], [1.28, 0.0415, 0.048, 0.044], [1.345, 0.045, 0.05, 0.049], [1.38, 0.0435, 0.05, 0.05, -0.004], [1.405, 0.036, 0.045, 0.048, -0.014], [1.422, 0.024, 0.034, 0.04, -0.03], [1.432, 0.008, 0.012, 0.018, -0.05]].map(r => [...r.slice(0, 4), r[4] ?? 0, r[0] > 1.38 ? -0.004 : 0]);
  const elbow = p => 1 + ss(ELBOW + 0.045, ELBOW - 0.045, p[1]);
  const SLEEVE = (y0, y1) => n([y0, 1.06, 1.17, 1.39, y1], [y0, 1.0, 1.07, 1.16, 1.37, 1.415, y1], [y0, 0.9, 0.98, 1.06, 1.115, 1.17, 1.28, 1.37, 1.41, y1], [y0, 0.875, 0.9, 0.93, 0.98, 1.03, 1.07, 1.1, 1.13, 1.165, 1.22, 1.29, 1.345, 1.38, 1.408, 1.426, y1]);
  for (const s of [1, -1]) {
    const on = { arm: p => s * elbow(p) }, X = { cx: ARM_X * s, sx: s }, inside = p => 1 - 0.24 * ss(0.02, -0.03, (p[0] - ARM_X * s) * s) * ss(1.32, 1.22, p[1]), join = p => 0.85 * ss(0.022, -0.02, (p[0] - ARM_X * s) * s) * ss(1.2, 1.3, p[1]);
    const grown = (R, g, y0) => R.filter(r => r[0] > y0 + 0.02).map(r => [r[0] + (r[0] > 1.41 ? g * 0.55 : 0), r[1] + g, r[2] + g, r[3] + g, r[4], r[5], 2.1]);
    b.loft(ARM, n(4, 5, 8, 12), n([0.835, 1.05, 1.18, 1.36], [0.835, 0.96, 1.07, 1.16, 1.432], [0.835, 0.9, 0.98, 1.06, 1.115, 1.17, 1.28, 1.38, 1.432], 13), { ...on, col: C.skin, ao: inside }, X);
    const cap = (g, y0, w) => { const R = grown(ARM, g, y0); R.unshift([y0, R[0][1] + w, R[0][2] + w, R[0][3] + w, 0, 0, 2.1]); return R; };
    b.loft(cap(0.0105, 1.235, 0.005), n(4, 5, 9, 15), n([1.235, 1.375, 1.42, 1.439], [1.235, 1.37, 1.418, 1.439], [1.235, 1.3, 1.35, 1.392, 1.42, 1.439], [1.235, 1.265, 1.3, 1.335, 1.365, 1.39, 1.412, 1.43, 1.439]), { ...on, bit: BIT.tee, col: C.top, ao: inside, flat: join }, { ...X, hem: 0.011, fold: (th, y) => cloth * 0.0035 * wob(th * 2 + s, y * 40, 5) });
    const wrinkle = g => (th, y) => cloth * g * (Math.sin(y * 95 + 2.2 * Math.sin(th + s)) * (0.9 * bump(y - ELBOW, 0.06) + 0.7 * bump(y - 0.89, 0.05)) + 0.8 * wob(th * 2, y * 30, s));
    b.loft(cap(0.0085, 0.855, 0.001), n(4, 5, 9, 15), SLEEVE(0.855, 1.4367), { ...on, bit: BIT.sleeves, col: C.top, ao: inside, flat: join }, { ...X, hem: low ? 0 : 0.008, fold: wrinkle(0.0032) });
    b.loft(cap(0.0175, 0.85, 0.004), n(4, 5, 9, 15), SLEEVE(0.85, 1.4416), { ...on, bit: BIT.coat, col: C.second, ao: inside, flat: join }, { ...X, hem: low ? 0 : 0.012, fold: wrinkle(0.0042) });
    const hand = { arm: s * 2, col: C.skin };
    if (low) b.ball(0.02, 0.07, 0.034, (ARM_X - 0.004) * s, 0.772, 0.004, 4, 2, hand);
    else {
      const palm = [[0.752, 0.0115, 0.034, 0.036, 0, 0.002, 2.5], [0.775, 0.0135, 0.036, 0.037, 0, 0.002, 2.5], [0.805, 0.0145, 0.034, 0.032, 0, 0.002, 2.4], [0.838, 0.0175, 0.025, 0.024, 0, 0, 2.2], [0.86, 0.018, 0.024, 0.023, 0, 0]];
      b.loft(close ? palm : [[0.675, 0.006, 0.02, 0.024, -0.017, 0, 2.6], [0.69, 0.009, 0.03, 0.032, -0.014, 0, 2.6], [0.735, 0.011, 0.034, 0.036, -0.004, 0, 2.5], ...palm.slice(1)], n(0, 5, 7, 11), close ? 5 : n(0, [0.675, 0.75, 0.86], [0.675, 0.69, 0.74, 0.8, 0.86]), hand, X);
      if (close) [-0.0265, -0.0085, 0.0095, 0.0265].forEach((z, i) => {
        const L = [0.062, 0.076, 0.082, 0.074][i], r = 0.0084, x = k => (ARM_X - 0.006 - 0.02 * k * k) * s;
        b.pipe([[x(0), 0.762, z, r], [x(0.4), 0.76 - L * 0.5, z, r], [x(1), 0.76 - L, z * 0.92, r * 0.78]], 5, { ...hand, ao: p => 0.8 + 0.2 * ss(0.77, 0.72, p[1]) });
      });
      if (near) b.pipe([[(ARM_X - 0.004) * s, 0.822, 0.024, 0.0115], [(ARM_X - 0.012) * s, 0.792, 0.043, 0.0108], [(ARM_X - 0.024) * s, 0.742, 0.05, 0.0075]], close ? 5 : 4, hand);
    }
  }

  // Jackets: a suit's, open over the shirt with its lapels; a rain jacket, zipped, with a hood up or down.
  {
    const shell = (g, y0, flare) => [[y0, 0.176 + g + flare, 0.126 + g + flare, 0.146 + g + flare, 0, 0, 2.25], [0.92, 0.172 + g, 0.12 + g, 0.14 + g, 0, 0, 2.3], [1.03, 0.158 + g, 0.112 + g, 0.12 + g, 0, 0, 2.3], ...TORSO.slice(2).map(r => [r[0], r[1] + g * (r[0] > 1.44 ? 0.6 : 1), r[2] + g * (r[0] > 1.44 ? 0.6 : 1), r[3] + g * (r[0] > 1.44 ? 0.6 : 1), 0, r[5], r[6]])];
    const seg = n(6, 9, 16, 26), rowsJ = n(5, 4, 9, 16), gap = y => 0.05 + 0.3 * ss(1.16, 1.42, y) + 0.12 * ss(1.0, 0.83, y);
    const R = shell(low ? 0.028 : 0.013, 0.82, 0.004), y1 = 1.49;   // (with few sides, its flats must clear the shirt)
    b.sheet(seg, rowsJ, (u, v) => { const y = low ? [0.82, 0.99, 1.13, 1.32, 1.43, 1.49][Math.round(v * 5)] : 0.82 + (y1 - 0.82) * v, a = gap(y) + (TAU - 2 * gap(y)) * u, r = ringAt(R, y), p = onRing(r, a), k = 1 + (cloth * 0.003 * wob(a * 2, y * 20, 7)) / 0.15; return [p[0] * k, y, r[5] + (p[2] - r[5]) * k]; }, { bit: BIT.suit, col: C.second, side: sideW, hip: p => hipW(p) * 0.92, ao: p => under(p) * (0.85 + 0.15 * ss(0.82, 0.87, p[1])) }, false);
    if (near) for (const s of [1, -1]) b.sheet(3, 8, (u, v) => { const y = 1.17 + 0.31 * v, g0 = gap(y) - 0.02, w = 0.34 * Math.sin(Math.min(1, v * 1.25) * Math.PI * 0.62), r = ringAt(R, y), p = onRing(r, g0 + w * u); return [p[0] * s * 1.02, y, p[2] + 0.006 - 0.002 * u]; }, { bit: BIT.suit, col: C.second, ao: (p, u) => u > 0.99 ? 0.6 : 1.12 }, false);
    const Q = shell(0.02, 0.8, 0.008);
    b.loft(Q, seg, n([0.8, 1.08, 1.32, 1.42, 1.49], [0.8, 0.95, 1.13, 1.32, 1.42, 1.49], [0.8, 0.87, 0.95, 1.04, 1.13, 1.22, 1.31, 1.38, 1.43, 1.465, 1.49], 18), { bit: BIT.rain, col: C.second, side: sideW, hip: p => hipW(p) * 0.92, ao: p => (near && Math.abs(p[0]) < 0.007 && p[2] > 0 ? 0.35 : 1) * under(p) }, { hem: low ? 0 : 0.016, fold: (th, y) => cloth * (0.006 * wob(th * 2.6, y * 26 + 3, 9) + 0.003 * Math.sin(th * 6 + y * 9)) });
    if (!low) b.sheet(n(0, 6, 12, 20), n(0, 3, 6, 8), (u, v) => { const a = 0.75 + (TAU - 1.5) * u, c = v * TAU, r = 0.03 * Math.sin(Math.PI * clamp01(0.12 + u * 0.76)); return [Math.sin(a) * (0.082 + r * Math.cos(c)), 1.485 + r * Math.sin(c) * 0.9, -0.018 + Math.cos(a) * (0.082 + r * Math.cos(c))]; }, { bit: BIT.hooddown, col: C.second, ao: (p, u, v) => 0.7 + 0.3 * Math.max(0, Math.sin(v * TAU)) });
    const HOOD = [[1.47, 0.092, 0.05, 0.098, 0, -0.02], [1.53, 0.088, 0.066, 0.104, 0, -0.014], [1.62, 0.1, 0.09, 0.122, 0, -0.012], [1.71, 0.1, 0.112, 0.126, 0, -0.012], [1.765, 0.083, 0.102, 0.11, 0, -0.012], [1.8, 0.047, 0.066, 0.068, 0, -0.012], [1.808, 0.001, 0.001, 0.001, 0, -0.012]].map(r => low ? [r[0], r[1] * 1.12, r[2] * 1.06, r[3] * 1.06, r[4], r[5]] : r), hr = n([0, 0.35, 0.8, 1], [0, 0.2, 0.45, 0.75, 1], 8, 11), hv = v => Array.isArray(hr) ? hr[Math.round(v * (hr.length - 1))] : v;
    for (const inn of near ? [0, 1] : [0]) b.sheet(n(5, 8, 14, 22), Array.isArray(hr) ? hr.length - 1 : hr, (u, v0) => { const v = hv(v0), y = 1.47 + 0.338 * v, o = 0.62 * ss(0.05, 0.3, v) * ss(0.86, 0.72, v) + 0.12 * ss(0.84, 0.72, v), a = inn ? TAU - o - (TAU - 2 * o) * u : o + (TAU - 2 * o) * u, r = ringAt(HOOD, y), p = onRing(r, a), k = inn ? 0.94 : 1; return [p[0] * k, y - inn * 0.004, r[5] + (p[2] - r[5]) * k]; }, { bit: BIT.hoodup, col: C.second, head: p => ss(1.48, 1.56, p[1]), ao: inn ? 0.4 : 1 }, false);
  }

  // Carried: a bag in the left hand, a bag on a strap, a backpack, an umbrella in the right hand, a pram, a phone, a cup,
  // a tray, an apron, a folded paper.
  const right = { arm: -2 }, left = { arm: 2 };
  const tub = (w, h, d, x, y, z, t, soft = 3.4) => b.loft([[y - h / 2, w * 0.36, d * 0.36, d * 0.36, 0, 0, soft], [y - h * 0.46, w / 2, d / 2, d / 2, 0, 0, soft], [y + h * 0.3, w * 0.5, d * 0.5, d * 0.5, 0, 0, soft], [y + h * 0.46, w * 0.45, d * 0.45, d * 0.45, 0, 0, soft], [y + h / 2, w * 0.2, d * 0.2, d * 0.2, 0, 0, soft]], n(4, 6, 10, 18), [y - h / 2, y - h * 0.46, y, y + h * 0.3, y + h * 0.46, y + h / 2].filter((_, k) => near || (k !== 2 && k !== 3)), t, { cx: x });
  const moved = (f, dz) => { const o = b.pos.length; f(); for (let k = o + 2; k < b.pos.length; k += 3) b.pos[k] += dz; };
  moved(() => tub(0.1, 0.27, 0.29, ARM_X + 0.012, 0.515, 0, { ...left, bit: BIT.handbag, col: C.bag, ao: p => 0.8 + 0.2 * ss(0.4, 0.55, p[1]) }), 0.004);
  if (!low) for (const x of near ? [-0.03, 0.02] : [0]) b.pipe([[ARM_X + 0.012 - x, 0.62, -0.07, 0.005], [ARM_X + 0.006 - x / 2, 0.71, -0.04, 0.005], [ARM_X + 0.004, 0.735, 0, 0.005], [ARM_X + 0.006 - x / 2, 0.71, 0.05, 0.005], [ARM_X + 0.012 - x, 0.62, 0.08, 0.005]], n(0, 3, 4, 6), { ...left, bit: BIT.handbag, col: C.bag, ao: 0.8 });
  moved(() => tub(0.29, 0.4, 0.15, 0, 1.24, 0, { bit: BIT.backpack, col: C.bag, ao: p => 0.75 + 0.25 * ss(-0.02, -0.06, p[2]) }, 3), -0.185);
  if (near) moved(() => tub(0.22, 0.17, 0.07, 0, 1.15, 0, { bit: BIT.backpack, col: C.bag, ao: p => p[1] > 1.21 ? 0.6 : 0.9 }, 3), -0.262);
  if (!low) for (const s of [1, -1]) b.pipe([[0.1 * s, 1.42, -0.12, 0.016], [0.112 * s, 1.462, -0.04, 0.017], [0.118 * s, 1.42, 0.075, 0.017], [0.125 * s, 1.3, 0.118, 0.016], [0.15 * s, 1.14, 0.05, 0.012], [0.14 * s, 1.08, -0.1, 0.01]], n(0, 3, 5, 7), { bit: BIT.backpack, col: C.bag, ao: 0.8 });
  moved(() => tub(0.08, 0.22, 0.26, 0.205, 0.95, 0, { bit: BIT.shoulderbag, col: C.bag }), 0.02);
  if (!low) b.pipe([[0.2, 1.05, 0.08, 0.008], [0.13, 1.17, 0.12, 0.009], [0.02, 1.31, 0.137, 0.009], [-0.08, 1.41, 0.085, 0.009], [-0.115, 1.455, -0.02, 0.009], [-0.06, 1.4, -0.125, 0.009], [0.06, 1.26, -0.128, 0.009], [0.2, 1.05, -0.05, 0.008]], n(0, 3, 5, 6), { bit: BIT.shoulderbag, col: C.bag, ao: 0.85 });
  const ux = -0.13, uz = 0.05, uy = 1.98, ribs = 8, us = n(8, 8, 16, 32);
  for (const inn of [0, 1]) b.sheet(us, n(1, 2, 3, 5), (u, v) => { const a = (inn ? -u : u) * TAU, k = 1 - v, q = Math.abs(((u * ribs) % 1) - 0.5) * 2, r = 0.51 * k * (1 - 0.06 * (1 - q) * k); return [ux + Math.sin(a) * r, uy + 0.2 * (1 - k ** 2.1) + 0.012 * (1 - q) * k - inn * 0.006, uz + Math.cos(a) * r]; }, { bit: BIT.umbrella, col: C.hat, ao: inn ? 0.45 : 1 });
  b.pipe([[-0.166, 1.11, 0.235, 0.009], [-0.163, 1.24, 0.205, 0.0065], [ux, uy + 0.235, uz, 0.005]], n(3, 4, 5, 7), { bit: BIT.umbrella, col: C.dark });
  // The pram: a hooded seat on a frame, pushed with both hands.
  const PR = { bit: BIT.pram, col: C.second };
  moved(() => tub(0.4, 0.3, 0.68, 0, 0.62, 0, { ...PR, ao: p => 0.7 + 0.3 * ss(0.5, 0.65, p[1]) }, 3), 0.98);
  b.ball(0.18, 0.075, 0.29, 0, 0.7, 0.98, n(5, 6, 10, 14), n(2, 2, 4, 5), { ...PR, col: C.pale, ao: p => 0.75 + 0.2 * ss(0.68, 0.77, p[1]) });
  b.sheet(n(2, 4, 8, 12), n(2, 3, 5, 7), (u, v) => { const a = v * 2.0, w = (u - 0.5) * Math.PI, c = Math.max(0, Math.cos(w)) ** 0.7; return [Math.sin(w) * 0.205, 0.7 + Math.sin(a) * 0.33 * c, 0.92 - Math.cos(a) * 0.29 * c]; }, { ...PR, ao: 0.9 }, false);
  b.pipe([[-0.24, 0.99, 0.37, 0.013], [0.24, 0.99, 0.37, 0.013]], n(3, 3, 5, 8), { bit: BIT.pram, col: C.dark });
  for (const s of [1, -1]) {
    b.pipe([[0.24 * s, 0.99, 0.37, 0.011], [0.23 * s, 0.6, 0.72, 0.011], [0.24 * s, 0.14, 1.24, 0.011]], n(3, 3, 4, 6), { bit: BIT.pram, col: C.steel });
    if (!low) b.pipe([[0.235 * s, 0.56, 1.0, 0.01], [0.24 * s, 0.14, 0.66, 0.01]], n(3, 3, 4, 6), { bit: BIT.pram, col: C.steel });
    for (const z of [0.66, 1.24]) b.sheet(n(6, 8, 12, 18), near ? 3 : 1, (u, v) => { const a = u * TAU, r = near ? [0.02, 0.11, 0.11, 0.02][Math.round(v * 3)] : [0.002, 0.11][Math.round(v)]; return [0.265 * s + (near ? v > 0.5 ? 0.016 : -0.016 : 0), 0.11 + Math.sin(a) * r, z + Math.cos(a) * r]; }, { bit: BIT.pram, col: C.dark });
  }
  if (!low) {
    // In the hand: over the palm's inner face, held by the fingers.
    b.box(0.009, 0.145, 0.07, -ARM_X + 0.021, 0.745, 0.012, { ...right, bit: BIT.phone, col: C.dark });
    if (near) b.box(0.002, 0.13, 0.062, -ARM_X + 0.0265, 0.745, 0.012, { ...right, bit: BIT.phone, col: C.glow });
    // A cup stands across the palm, upright once the forearm is level.
    b.sheet(n(0, 6, 10, 14), 4, (u, v) => { const a = u * TAU, j = Math.round(v * 4), r = [0.001, 0.026, 0.037, 0.039, 0.001][j], h = [0, 0, 0.1, 0.112, 0.116][j]; return [-ARM_X + 0.04 + Math.sin(a) * r, 0.735 + Math.cos(a) * r, -0.05 + h]; }, { ...right, bit: BIT.cup, col: (p, u, v) => v > 0.6 ? C.dark : C.white });
    b.sheet(n(0, 10, 18, 26), 4, (u, v) => { const a = u * TAU, r = [0.001, 0.17, 0.18, 0.165, 0.001][Math.round(v * 4)], y = [1.155, 1.155, 1.172, 1.162, 1.161][Math.round(v * 4)]; return [0.17 + Math.sin(a) * r, y, 0.4 + Math.cos(a) * r]; }, { bit: BIT.tray, col: C.dark });
    for (const [x, z] of [[0.11, 0.36], [0.24, 0.42], [0.16, 0.48]]) b.pipe([[x, 1.16, z, 0.028], [x, 1.21, z, 0.036], [x, 1.245, z, 0.038]], n(0, 5, 8, 12), { bit: BIT.tray, col: C.white });
    b.sheet(n(0, 5, 10, 14), n(0, 4, 9, 12), (u, v) => { const y = 0.6 + 0.72 * v, half = (y > 1.03 ? 0.62 : 1.18) * (1 - 0.12 * ss(1.1, 1.32, y)), a = (u - 0.5) * 2 * half, r = y > 0.875 ? ringAt(LOOSE, y) : [y, 0.186, 0.13 + 0.03 * ss(0.875, 0.6, y), 0.147, 0, 0, 2.2], p = onRing(r, a); return [p[0] * 1.06, y, p[2] * 1.05 + 0.008]; }, { bit: BIT.apron, col: C.second, hip: p => Math.min(0.94, hipW(p) * 0.955), side: p => sideW(p) * (1 - 0.45 * ss(0.85, 0.65, p[1])) }, false);
    b.box(0.012, 0.21, 0.15, 0, 1.17, 0.335, { bit: BIT.paper, col: C.white });
    b.pipe([[-ARM_X - 0.01, 0.775, 0.06, 0.012], [-ARM_X - 0.01, 0.785, 0, 0.012], [-ARM_X - 0.01, 0.76, -0.03, 0.011], [-ARM_X - 0.01, 0.02, 0.0, 0.01]], n(0, 4, 5, 7), { ...right, bit: BIT.stick, col: C.shoe });
  }
  return b.geometry();
}

// ---------- the shader ----------
export function figureMaterial(low = false) {
  const F = Array.from({ length: 11 }, (_, k) => attribute("f" + k, "vec4")), rig = attribute("rig", "vec4"), tag = attribute("tag", "vec4");
  const mat = new THREE.MeshStandardNodeMaterial({ roughness: 0.85, metalness: 0 }); mat.userData.person = true;   // (look/bounce.js)
  const vN = varyingProperty("vec3", "vFigN"), vC = varyingProperty("vec3", "vFigC"), vK = varyingProperty("vec4", "vFigK");
  mat.positionNode = Fn(() => {
    const p = attribute("position", "vec3").toVar(), n = attribute("normal", "vec3").toVar();
    const [at, who, hips, feet, arms, lift, trunk, build, own, wear, misc] = F;
    const isArm = step(0.5, abs(rig.w)), isLeg = step(0.99, rig.y), sd = sign(p.x), head = tag.w;
    // Turn everything (or a share of it) about a line across the body.
    const turn = (y0, z0, a) => {
      const c = cos(a).toVar(), s = sin(a).toVar();
      p.assign(vec3(p.x, p.y.sub(y0).mul(c).sub(p.z.sub(z0).mul(s)).add(y0), p.y.sub(y0).mul(s).add(p.z.sub(z0).mul(c)).add(z0)));
      n.assign(vec3(n.x, n.y.mul(c).sub(n.z.mul(s)), n.y.mul(s).add(n.z.mul(c))));
    };
    // The build: thicker or thinner about each limb's own middle and the body's; a belly; a waist, bust and hips; the shoulders.
    const g = build.x, limb = max(isArm, isLeg), mid = sd.mul(isArm.mul(ARM_X).add(isLeg.mul(HIP_X))), thick = mix(g, float(1), head).toVar();
    const y = p.y.toVar(), belly = build.y.mul(0.085).mul(exp(y.sub(1.09).div(0.105).pow(2).negate())), front = smoothstep(0.0, 0.08, p.z).mul(float(1).sub(limb)).mul(float(1).sub(head));
    const wide = float(1).add(build.z.mul(exp(y.sub(0.92).div(0.1).pow(2).negate()).mul(0.07).sub(exp(y.sub(1.11).div(0.08).pow(2).negate()).mul(0.13)))).toVar();
    const ax = mid.mul(mix(float(1), misc.y, isArm)).mul(mix(mix(float(1), g, 0.45), float(1), isArm.mul(0.4)));
    const nx = mix(p.x.mul(thick).mul(mix(wide, float(1), limb)).mul(mix(float(1), misc.y, smoothstep(1.2, 1.36, y).mul(float(1).sub(head)).mul(float(1).sub(limb)))), ax.add(p.x.sub(mid).mul(thick)), limb);
    const bust = low ? float(0) : build.z.mul(0.036).mul(exp(abs(p.x).sub(0.068).div(0.05).pow(2).negate())).mul(exp(y.sub(1.272).div(0.05).pow(2).negate()));
    const out = belly.add(bust).mul(front).toVar();
    n.y.addAssign(n.z.mul(belly.mul(y.sub(1.09)).mul(2 / 0.011).add(bust.mul(y.sub(1.272)).mul(2 / 0.0025))).mul(front));
    p.assign(vec3(nx, y, p.z.mul(thick).add(out)));
    // A head's own size (a child's is larger for its height) and proportions.
    const hz = build.w, hv = fract(who.w.mul(vec3(17.3, 31.7, 53.9))).sub(0.5);
    p.assign(mix(p, vec3(p.x.mul(hz).mul(hv.x.mul(0.12).add(1)), p.y.sub(NECK).mul(hz).mul(hv.y.mul(0.08).add(1)).add(NECK), p.z.mul(hz).mul(hv.z.mul(0.1).add(1))), step(0.99, head)));
    // Legs: the foot about the ankle, the shin about the knee, the leg about the hip.
    const lr = rig.x.mul(0.5).add(0.5), footW = max(rig.z.sub(1), 0), of2 = v => mix(v.y, v.x, lr);
    turn(ANKLE, -0.01, of2(feet.xy).mul(footW));
    turn(KNEE, 0, of2(hips.zw).mul(clamp(rig.z, 0, 1)));
    turn(HIP, 0, of2(hips.xy).mul(rig.y));
    // Arms: the elbow, a turn of the upper arm, then the shoulder forward and out.
    const left = step(0, rig.w), pick = v => mix(v.y, v.x, left), sx = ax.toVar();
    turn(ELBOW, 0, pick(arms.zw).mul(clamp(abs(rig.w).sub(1), 0, 1)).mul(isArm));
    {
      const a = pick(lift.zw).mul(isArm), c = cos(a).toVar(), s = sin(a).toVar(), dx = p.x.sub(sx);
      p.assign(vec3(dx.mul(c).add(p.z.mul(s)).add(sx), p.y, p.z.mul(c).sub(dx.mul(s))));
      n.assign(vec3(n.x.mul(c).add(n.z.mul(s)), n.y, n.z.mul(c).sub(n.x.mul(s))));
    }
    turn(SHOULDER, 0, pick(arms.xy).mul(isArm));
    {
      const a = pick(lift.xy).mul(isArm), c = cos(a).toVar(), s = sin(a).toVar(), dx = p.x.sub(sx), dy = p.y.sub(SHOULDER);
      p.assign(vec3(dx.mul(c).sub(dy.mul(s)).add(sx), dx.mul(s).add(dy.mul(c)).add(SHOULDER), p.z));
      n.assign(vec3(n.x.mul(c).sub(n.y.mul(s)), n.x.mul(s).add(n.y.mul(c)), n.z));
    }
    const yaw = a => {
      const c = cos(a).toVar(), s = sin(a).toVar();
      p.assign(vec3(p.x.mul(c).add(p.z.mul(s)), p.y, p.z.mul(c).sub(p.x.mul(s))));
      n.assign(vec3(n.x.mul(c).add(n.z.mul(s)), n.y, n.z.mul(c).sub(n.x.mul(s))));
    };
    turn(NECK, -0.01, trunk.w.mul(head)); yaw(trunk.z.mul(head));
    // The trunk over the hips: turned against the legs, leaning; then the hips' own drop and sway over planted feet.
    const upper = max(isArm, smoothstep(0.93, 1.2, y).mul(float(1).sub(rig.y))).mul(float(1).sub(isLeg)).toVar();
    yaw(trunk.y.mul(upper)); turn(0.98, 0, trunk.x.mul(upper));
    p.assign(vec3(p.x.add(feet.w.mul(clamp(y.div(HIP), 0, 1))), p.y.sub(feet.z), p.z));
    // What this person isn't wearing folds to a point.
    const bit = tag.x, m = mix(who.z, who.y, step(0, bit)), show = mix(float(1), mod(floor(m.add(0.5).div(max(abs(bit), 1))), 2), step(0.5, abs(bit)));
    p.assign(mix(vec3(0, 1, 0), p, show).mul(who.x));
    // Colours: three bytes packed in a float, the square root of linear light.
    const open = v => { const r = floor(v.div(65536)), q = floor(v.sub(r.mul(65536)).div(256)), c = vec3(r, q, v.sub(r.mul(65536)).sub(q.mul(256))).div(255); return c.mul(c); };
    const id = tag.y, is = k => step(k - 0.5, id).mul(step(id, k + 0.5)), four = k => vec4(is(k), is(k + 1), is(k + 2), is(k + 3));
    const skin = open(own.z).toVar(), hair = open(own.w).toVar(), beard = fract(misc.x).mul(1.1);
    const col = open(dot(own, four(0)).add(dot(wear, four(4))))
      .add(vec3(0.72, 0.72, 0.7).mul(is(C.white))).add(vec3(0.017, 0.016, 0.017).mul(is(C.dark))).add(skin.mul(vec3(0.82, 0.57, 0.55)).mul(is(C.lips)))
      .add(mix(skin, hair, clamp(beard, 0, 0.8).mul(clamp(id.sub(C.jaw - 0.44).div(0.88), 0, 1))).mul(is(C.jaw))).add(vec3(0.32, 0.33, 0.35).mul(is(C.steel))).add(mix(hair, vec3(0.05, 0.035, 0.03), 0.35).mul(is(C.brow)))
      .add(vec3(0.3, 0.42, 0.6).mul(is(C.glow))).add(vec3(0.6, 0.59, 0.56).mul(is(C.pale)));
    vC.assign(col.mul(tag.z));
    vK.assign(vec4(is(C.top).mul(floor(misc.x)), y, attribute("position", "vec3").x, is(C.skin).add(is(C.jaw)).add(is(C.lips))));
    const c = cos(at.w).toVar(), s = sin(at.w).toVar();
    vN.assign(vec3(n.x.mul(c).add(n.z.mul(s)), n.y, n.z.mul(c).sub(n.x.mul(s))));
    return vec3(p.x.mul(c).add(p.z.mul(s)).add(at.x), p.y.add(at.y), p.z.mul(c).sub(p.x.mul(s)).add(at.z));
  })();
  mat.normalNode = cameraViewMatrix.mul(vec4(vN.normalize(), 0)).xyz.normalize();
  // Stripes or checks on some tops (misc.x: 1 broad stripes, 2 fine ones, 3 checks); skin a little smoother than cloth.
  const band = f => smoothstep(0.42, 0.5, abs(fract(f).sub(0.5)).mul(2).sub(0.02));
  const kind = vK.x, stripe = low ? float(0) : band(vK.y.mul(mix(float(14), float(38), step(1.5, kind)))).mul(step(0.5, kind)).mul(float(1).sub(step(2.5, kind)))
    .add(band(vK.y.mul(17)).add(band(vK.z.mul(17))).mul(0.5).mul(step(2.5, kind)));
  mat.colorNode = low ? vC : mix(vC, sqrt(vC).mul(0.55).add(0.25), stripe.mul(0.5));
  mat.roughnessNode = mix(float(0.88), float(0.62), vK.w);
  return mat;
}
// The instance buffer for `cap` figures on g.
export function figureBuffer(g, cap) {
  const buf = new THREE.InstancedInterleavedBuffer(new Float32Array(cap * STRIDE), STRIDE);
  for (let k = 0; k < 11; k++) g.setAttribute("f" + k, new THREE.InterleavedBufferAttribute(buf, 4, k * 4));
  g.instanceCount = 1;                                   // (never none: the warm-up needs something to draw)
  return buf;
}
export const pack = c => Math.round(Math.sqrt(clamp01(c[0])) * 255) * 65536 + Math.round(Math.sqrt(clamp01(c[1])) * 255) * 256 + Math.round(Math.sqrt(clamp01(c[2])) * 255);

// ---------- the pose ----------
// Where a hand's palm goes, for each thing hands do, worked back to the shoulder and elbow: x (+ outward from the middle on its
// own side), y, z on the standing figure, and how far the elbow swings in.
function reach(x, y, z, twist) {
  const dx = x - ARM_X, dy = y - SHOULDER, d = Math.min(UPPER + FORE - 0.002, Math.max(Math.abs(UPPER - FORE) + 0.05, Math.hypot(dx, dy, z)));
  const k = d / (Math.hypot(dx, dy, z) || 1), tx = dx * k, ty = dy * k, tz = z * k, e = Math.PI - Math.acos((UPPER * UPPER + FORE * FORE - d * d) / (2 * UPPER * FORE));
  const y1 = -UPPER - FORE * Math.cos(e), f = FORE * Math.sin(e), x1 = -f * Math.sin(twist), z1 = f * Math.cos(twist), R = Math.hypot(y1, z1), dl = Math.atan2(z1, y1), q = Math.asin(Math.max(-1, Math.min(1, tz / R)));
  let best = null;
  for (const a0 of [q - dl, Math.PI - q - dl]) {                  // the shoulder forward by a, then out by o
    const a = Math.atan2(Math.sin(a0), Math.cos(a0)), y2 = y1 * Math.cos(a) - z1 * Math.sin(a), o0 = Math.atan2(ty, tx) - Math.atan2(y2, x1), o = Math.atan2(Math.sin(o0), Math.cos(o0)), cost = Math.abs(o) + 0.3 * Math.abs(a);
    if (!best || cost < best.cost) best = { cost, a, e: -e, o, t: -twist };
  }
  return [best.a, best.e, best.o, best.t];                       // forward, elbow, out, turn
}
export const G = { WAVE: 1, EAR: 2, TEXT: 3, PHOTO: 4, POINT: 5, EAT: 6, FOLD: 7, TALK: 8, SIP: 9, DRINK: 10, RUN: 11, SERVE: 12, POCKET: 13, HIPS: 14, BEHIND: 15, READ: 16, RAIL: 17 };
const H = {
  wave: reach(0.32, 1.72, 0.16, 0.15), ear: reach(0.085, 1.6, 0.035, 0.35), text: reach(0.05, 1.21, 0.27, 0.75), text2: reach(0.045, 1.14, 0.24, 0.8), photo: reach(0.07, 1.5, 0.37, 0.5), point: reach(0.19, 1.36, 0.6, 0.3),
  table: reach(0.12, 1.17, 0.33, 0.55), mouth: reach(0.02, 1.53, 0.155, 0.45), fold: reach(-0.08, 1.2, 0.205, 1.1), fold2: reach(-0.09, 1.15, 0.185, 1.12), foldW: reach(-0.06, 1.2, 0.285, 1.05), foldW2: reach(-0.07, 1.15, 0.27, 1.05), talk: reach(0.15, 1.17, 0.27, 0.45), hold: reach(0.14, 1.14, 0.26, 0.4),
  lean: reach(0.14, 0.98, 0.35, 0.2), rail: reach(0.2, 1.02, 0.36, 0.35), tray: reach(0.17, 1.125, 0.33, 0.2), pocket: reach(0.195, 0.92, 0.055, 0.7), hips: reach(0.2, 1.03, 0.03, 1.2), behind: reach(0.03, 0.95, -0.15, 0.9), umb: reach(0.164, 1.2, 0.205, 0.4), pram: reach(0.2, 0.99, 0.37, 0.12), lap: reach(0.075, 1.04, 0.25, 0.6), strap: reach(0.03, 1.27, 0.155, 0.9), read: reach(0.09, 1.17, 0.31, 0.65),
};
// Each gesture's hands: the right one and the left (null: left as it was); a second place for hands that go back and forth.
const HANDS = { [G.WAVE]: [H.wave, null], [G.EAR]: [H.ear, null], [G.TEXT]: [H.text, H.text2], [G.PHOTO]: [H.photo, H.photo], [G.POINT]: [H.point, null], [G.EAT]: [H.table, H.table, H.mouth], [G.FOLD]: [H.fold, H.fold2], [G.TALK]: [H.talk, H.talk],
  [G.SIP]: [H.hold, null, H.mouth], [G.DRINK]: [H.lean, null], [G.SERVE]: [null, H.tray], [G.POCKET]: [H.pocket, H.pocket], [G.HIPS]: [H.hips, H.hips], [G.BEHIND]: [H.behind, H.behind], [G.READ]: [H.read, H.read], [G.RAIL]: [H.rail, H.rail] };
// The leg whose ankle is dz ahead of the hip and dy below it, the foot at `pitch` (toes down +): into L.
const L = [0, 0, 0];
function leg(dz, dy, pitch) {
  const d = Math.min(THIGH + SHIN - 0.0006, Math.hypot(dz, dy)), k = Math.PI - Math.acos((THIGH * THIGH + SHIN * SHIN - d * d) / (2 * THIGH * SHIN));
  const a = Math.atan2(dz, dy) + Math.acos(Math.min(1, (THIGH * THIGH + d * d - SHIN * SHIN) / (2 * THIGH * d)));
  L[0] = -a; L[1] = k; L[2] = pitch + a - k;
}
// Where the ankle is through a cycle u (0 the heel lands, 0.62 the toes leave): ahead of the hip, off the ground, the foot's
// pitch. On the ground it moves straight back at the pace walked, rolling over the ball of the foot; then it swings through.
const S_ = [0, 0, 0], BALL = 0.115, ROLL = 0.82, FRONT = 0.335;
function stepOf(u, run) {
  const d = 0.62 - 0.26 * run, C = CYCLE + (RUN_CYCLE - CYCLE) * run;
  if (u < d) {
    const w = u * 0.62 / d, back = FRONT - C * u, roll = ss(0.36, 0.63, w) * ROLL, strike = -0.3 * ss(0.1, 0, w) * (1 - run);
    if (roll > 0) { S_[0] = back + BALL - BALL * Math.cos(roll) + ANKLE * Math.sin(roll) * 0.9; S_[1] = ANKLE * Math.cos(roll) + BALL * Math.sin(roll); S_[2] = roll; }
    else { S_[0] = back; S_[1] = ANKLE - strike * 0.06; S_[2] = strike; }
    return;
  }
  const t = (u - d) / (1 - d), e = t * t * (3 - 2 * t), z0 = FRONT - C * d + BALL - BALL * Math.cos(ROLL) + ANKLE * Math.sin(ROLL) * 0.9, y0 = ANKLE * Math.cos(ROLL) + BALL * Math.sin(ROLL);
  S_[0] = z0 + (FRONT - z0) * (0.35 * t + 0.65 * e); S_[1] = y0 + (ANKLE + 0.018 - y0) * e + 0.035 * Math.sin(Math.PI * Math.min(1, t * 1.15)) * (1 - t) + run * 0.24 * Math.sin(Math.PI * t) * (1.15 - 0.7 * t);
  S_[2] = ROLL * (1 - ss(0, 0.6, t)) - 0.3 * ss(0.5, 1, t) * (1 - run * 0.7) + run * 0.5 * Math.sin(Math.PI * t) * (1 - t);
}
// One person's joints into D at e: `q` holds phase, amp (how full a stride, 0 standing), sit, run, g and gb (a gesture and how
// far it is taken up), gph (its clock), hy and hp (the head's turn and tilt), seed, s (their height), wide (how stout, 0 to 1), umb, pram, bag, age. Floats e+8 … e+27.
export function pose(D, e, q) {
  const amp = q.amp, sit = q.sit, run = q.run, still = Math.max(0, 1 - amp * 2) * (1 - sit), idle = q.gph * 0.9 + q.seed * 40, c0 = q.phase / TAU, uL = c0 - Math.floor(c0), uR = (c0 + 0.5) - Math.floor(c0 + 0.5);
  // Sitting: the hip at the chair's height whatever theirs, the thighs sloping so the feet come down to the ground if they can.
  const seatY = Math.min(0.8, SEAT / (q.s || 1)), thighs = sit * Math.acos(Math.max(-0.05, Math.min(0.5, (seatY - KNEE) / THIGH)));
  // The hips: lowest as each heel lands, over whichever foot carries; standing, the weight on one leg.
  const lazy = still * (q.seed < 0.5 ? 1 : -1) * (0.55 + 0.45 * Math.sin(idle * 0.21 + q.seed * 9)), dip = 0.036 * Math.min(1.3, amp) * (0.55 + 0.45 * Math.cos(c0 * 2 * TAU - 0.5)) + 0.006 * Math.abs(lazy) + run * 0.05;
  const sway = Math.sin(c0 * TAU - 0.2) * 0.016 * Math.min(1, amp) * (1 - run * 0.6) + lazy * 0.022, drop = dip * (1 - sit) + sit * (HIP - seatY);
  const reachY = HIP - dip;
  for (let k = 0; k < 2; k++) {                                  // the left leg (+x), then the right
    stepOf(k ? uR : uL, run);
    const rest = lazy * (k ? 1 : -1), z = S_[0] * amp + still * (0.045 * (k ? -1 : 1) * Math.sign(q.seed - 0.3) + 0.05 * Math.max(0, rest)), y = ANKLE + (S_[1] - ANKLE) * Math.min(1.1, amp);
    leg(z, reachY - y, S_[2] * Math.min(1, amp));
    D[e + 8 + k] = L[0] * (1 - sit) - thighs + sit * 0.05 * (k ? 1 : -1); D[e + 10 + k] = L[1] * (1 - sit) + thighs + sit * (q.seed - 0.5) * 0.5 * (k ? 1 : 0.4); D[e + 12 + k] = L[2] * (1 - sit) - sit * (q.seed - 0.5) * 0.4 * (k ? 1 : 0.4);
  }
  D[e + 14] = drop; D[e + 15] = sway;
  // Arms: swung against the legs, loosely bent; on the lap when sitting; held to an umbrella, a pram or a bag's weight.
  const gb = q.g ? q.gb : 0, pair = HANDS[q.g], beat = Math.sin(q.gph * 1.05 + q.seed * 6), up = pair?.[2] ? ss(0.35 + 0.4 * Math.min(1, amp), 0.85 + 0.12 * Math.min(1, amp), beat) : 0;
  const swing = Math.sin(c0 * TAU + 1.75) * (0.36 * Math.min(1.2, amp) + 0.45 * run);
  for (let k = 0; k < 2; k++) {
    const sg = k ? 1 : -1, sw = swing * sg, own = q.seed * 7 + k * 2.1;
    let a = -sw * (sw < 0 ? 1.25 : 0.95) + 0.02, b = -(0.16 + 0.05 * amp + 0.5 * Math.max(0, sw)), o = 0.075 + 0.03 * Math.sin(own), tw = 0.3;
    if (run) { a = a * (1 - run) + run * (-sw * 1.15 + 0.12); b = b * (1 - run) - run * (1.5 + 0.2 * sw); }
    const mixTo = (h, w) => { a += (h[0] - a) * w; b += (h[1] - b) * w; o += (h[2] - o) * w; tw += (-h[3] - tw) * w; };
    if (sit) mixTo(H.lap, sit);
    if (k === 0 && q.bag) { a = a * 0.4 - 0.02; b = b * (1 - 0.8 * (1 - sit)); }
    if (gb && pair) {
      const h = !k && q.bag ? null : pair[k ? 0 : 1];
      if (h) {
        mixTo(h, gb);
        if (q.g === G.FOLD) mixTo(k ? H.foldW : H.foldW2, gb * (q.wide || 0));
        if (up && k === 1) mixTo(pair[2], gb * up);
        if (q.g === G.TALK) { const f = q.gph * 2.1 + own; a -= gb * 0.22 * Math.max(0, Math.sin(f)); b += gb * 0.3 * Math.sin(f * 1.3 + 1); o += gb * 0.12 * Math.sin(f * 0.7); }
        else if (q.g === G.WAVE) o += gb * 0.22 * Math.sin(q.gph * 7);
      }
    }
    if (q.umb && k === 1) { mixTo(H.umb, q.umb); a += 0.02 * q.umb * Math.sin(c0 * 2 * TAU); }
    if (q.pram) mixTo(H.pram, 1);
    const breathe = 0.012 * Math.sin(idle * 1.4 + 1);
    // The figure's right is −x: its out and turn are mirrored.
    D[e + 16 + k] = a; D[e + 18 + k] = b; D[e + 20 + k] = (k ? -1 : 1) * (o + breathe); D[e + 22 + k] = (k ? 1 : -1) * tw;
  }
  // The trunk: a lean into the walk (more running, more with age, over a bubbler), turned against the hips, never quite still.
  const bend = q.g === G.DRINK ? gb * 0.75 : q.g === G.RAIL ? gb * 0.2 : q.g === G.EAT ? gb * (0.1 + 0.08 * up) : 0;
  D[e + 24] = 0.028 * Math.min(1, amp) + 0.13 * run + q.age * 0.2 + bend + (sit ? -0.04 * sit : 0) + 0.008 * Math.sin(idle * 1.4) + (q.pram ? 0.06 : 0);
  D[e + 25] = -Math.sin(c0 * TAU + 1.75) * 0.075 * Math.min(1.2, amp) * (q.pram ? 0.2 : 1) + still * 0.05 * Math.sin(idle * 0.31);
  D[e + 26] = q.hy; D[e + 27] = q.hp - D[e + 24] * 0.6 + 0.02 * Math.min(1, amp) * Math.cos(c0 * 2 * TAU);
}
