// Drawing kit for the main walks' hand-made buildings (mainwalk/index.js): walls with real openings, mouldings,
// columns, balustrades and lettering, laid out along a building's own front. Every piece carries the facade
// attributes of city.js, so the city's one facade shader draws it: wall grain, wet walls, flood lines, lamplight,
// lit windows and power cuts come with it, and no shader is added.
//
// World metres (x east, z south from the tile's middle); heights in metres above the building's ground.
import { steady } from "../nightlight.js";
import { addClock } from "../clockhands.js";
import * as THREE from "three/webgpu";

const STYLE = { plain: -1, glass: 0, punched: 1, brick: 2, heritage: 3, flats: 4 };
const FLAG = { arched: 2, ashlar: 4, coursing: 8 };
const ROOF_CAP = -2;                                   // facade3.x on a roof the aerial photo is laid over (city.js)
export const C = s => new THREE.Color(s);

// One run of triangles with the facade attributes, grown as it is drawn.
class Run {
  constructor() { this.count = 0; this.room(3072); }
  // Typed arrays, doubled when full: lists of a few million numbers took a tenth of a second to grow and to clear away. (Places and
  // directions in full precision, for the order below.)
  room(n) {
    const grow = (a, T, w) => { const b = new T(n * w); if (a) b.set(a); return b; };
    this.cap = n; this.pos = grow(this.pos, Float64Array, 3); this.nor = grow(this.nor, Float64Array, 3); this.col = grow(this.col, Float32Array, 3);
    this.fa = grow(this.fa, Float32Array, 3); this.fb = grow(this.fb, Float32Array, 4); this.fc = grow(this.fc, Float32Array, 4); this.st = grow(this.st, Float32Array, 1);
  }
  v(p, n, q) {
    if (this.count === this.cap) this.room(this.cap * 2);
    const i = this.count++, a = i * 3, b = i * 4, { pos, nor, col, fa, fb, fc } = this;
    pos[a] = p[0]; pos[a + 1] = p[1]; pos[a + 2] = p[2]; nor[a] = n[0]; nor[a + 1] = n[1]; nor[a + 2] = n[2]; col[a] = q.col.r; col[a + 1] = q.col.g; col[a + 2] = q.col.b;
    fa[a] = steady(q.f[0]); fa[a + 1] = steady(q.f[1]); fa[a + 2] = q.f[2]; fb[b] = q.f2[0]; fb[b + 3] = q.f2[1];
    fc[b] = q.f3[0]; fc[b + 1] = q.f3[1]; fc[b + 2] = q.f3[2]; fc[b + 3] = q.f3[3]; this.st[i] = q.street;
  }
  // ring: the building's outline [[x, z], …]. Its triangles then go outermost first, so that from the street what stands
  // in front hides what is behind it before that is shaded, the same picture for less work: awnings and their undersides,
  // the upright faces by how far out their plane lies, then the rest. Pieces that share a plane keep the order they were
  // drawn in, as the later one shows.
  geometry(ring) {
    let order = null;
    if (ring) {
      const n = this.count / 3, P = this.pos, N = this.nor, m = ring.length, out = new Float32Array(n); let cx = 0, cz = 0; for (const p of ring) { cx += p[0] / m; cz += p[1] / m; }
      for (let t = 0; t < n; t++) {
        const i = t * 9, x = (P[i] + P[i + 3] + P[i + 6]) / 3 - cx, z = (P[i + 2] + P[i + 5] + P[i + 8]) / 3 - cz;
        if (Math.abs(N[i + 1]) < 0.3) { out[t] = Math.round((x * N[i] + z * N[i + 2]) * 40); continue; }      // to 2.5 cm
        let d = 1e9, inside = false;
        for (let k = 0; k < m; k++) {
          const a = ring[k], b = ring[k + 1 < m ? k + 1 : 0], ex = b[0] - a[0], ez = b[1] - a[1], px = x + cx - a[0], pz = z + cz - a[1], u = Math.max(0, Math.min(1, (px * ex + pz * ez) / (ex * ex + ez * ez || 1))), dx = px - u * ex, dz = pz - u * ez;
          d = Math.min(d, dx * dx + dz * dz); if ((a[1] > z + cz) !== (b[1] > z + cz) && px < ex * pz / ez) inside = !inside;
        }
        out[t] = !inside && d > 0.5 ? 1e6 : -1e6;
      }
      order = Array.from(out.keys()).sort((i, j) => out[j] - out[i] || i - j);
    }
    const sorted = (d, k) => { const e = new Float32Array(this.count * k), w = k * 3; if (!order) e.set(d.subarray(0, e.length)); else for (let j = 0, o = 0; j < order.length; j++) for (let c = order[j] * w, z = c + w; c < z; c++) e[o++] = d[c]; return e; };
    const g = new THREE.BufferGeometry(), a = (k, d, n) => g.setAttribute(k, new THREE.BufferAttribute(sorted(d, n), n));
    a("position", this.pos, 3); a("normal", this.nor, 3); a("color", this.col, 3); a("facade", this.fa, 3);
    a("facade2", this.fb, 4); a("facade3", this.fc, 4); a("street", this.st, 1);
    return g;
  }
}
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = a => { const L = Math.hypot(...a) || 1; return [a[0] / L, a[1] / L, a[2] / L]; };

// ang: the direction of its main wall (rad), which the shader lays roof seams along; never 0, it divides by it.
// low: phones, where each vertex kept costs memory: fewer sides to round things, fewer dentils and glazing bars.
export function kit(ground, seed = 0, ang = 0.01, low = false) {
  const roof = new Run(), rest = new Run(), fine = new Run();
  const K = { ground, roof, rest, fine, low, doors: [] };   // doors: the openings that come down to the footpath, [x, z, nx, nz, width] (sandbags.js)

  // ---- Paints: a colour and what the facade shader makes of it ----
  // A masonry wall whose windows are drawn here, not by the shader: the heritage style with its storeys pushed out of
  // sight below the street (one 400 m storey starting 20 m down), which leaves the material alone. `seed` moves the
  // building's number, by which the shader decides (by rule) whether an old building is floodlit after dark.
  const S0 = 400, sunk = ground - 20 - 1.12 * S0, under = ground - 12 - seed * 0.1;
  const masonry = (col, flags) => ({ col, f: [sunk, under, STYLE.heritage], f2: [S0, flags], f3: [0.3, 3, 0.4, 0.56], street: ground });
  K.brick = col => masonry(col, FLAG.coursing);
  K.stone = col => masonry(col, FLAG.ashlar);
  K.render = col => masonry(col, 0);
  K.plain = col => ({ col, f: [ground, ground + 200, STYLE.plain], f2: [3.5, 0], f3: [0, 3.2, 0.6, 0.52], street: ground });
  // The shader's own windows on a wall of no particular design (backs and sides): storeys of `storey` from `from` up.
  K.grid = (style, col, { storey, from, top, bay = 3.2, ww = 0.5, wh = 0.5, gs = ww * wh, flags = 0 }) => {
    const g0 = storey * (style === "punched" || style === "glass" ? 1.3 : 1.12);
    return { col, f: [ground + from - g0, ground + top, STYLE[style]], f2: [storey, flags], f3: [gs, bay, ww, wh], street: ground + from - g0 };
  };
  K.roofed = (col, photo = true) => ({ col, f: [ground, ground + 60, STYLE.plain], f2: [3.5, 0], f3: photo ? [ROOF_CAP, ang > 1 ? ang : ang + 2 * Math.PI, 0, 0] : [0, 3.2, 0.6, 0.52], street: ground });

  // A clock's hands (clockhands.js draws and turns them): the face's middle, its outward direction, each hand's size.
  K.clock = (c, n, o) => addClock({ c, n: [n[0], n[1]], ground, col: new THREE.Color("#1d2226"), ...o });

  // ---- Triangles ----
  const tri = (a, b, c, hint, q, run) => {
    const n = unit(cross(sub(b, a), sub(c, a)));
    if (dot(n, hint) < 0) { n[0] = -n[0]; n[1] = -n[1]; n[2] = -n[2]; [b, c] = [c, b]; }
    run.v(a, n, q); run.v(b, n, q); run.v(c, n, q);
  };
  K.quad = (a, b, c, d, hint, q, run = rest) => { tri(a, b, c, hint, q, run); tri(a, c, d, hint, q, run); };
  // A polygon lying in a plane: points [p, …] in space with their flat coordinates [[x, y], …] for cutting it up.
  const flat = (pts, holes, at, hint, q, run) => {
    const V = l => l.map(([x, y]) => new THREE.Vector2(x, y)), all = [...pts, ...holes.flat()].map(([x, y]) => at(x, y));
    for (const [i, j, k] of THREE.ShapeUtils.triangulateShape(V(pts), holes.map(V))) tri(all[i], all[j], all[k], hint, q, run);
  };
  // A level polygon (world [[x, z], …]) at height h: a roof, a deck, or its underside (down).
  K.level = (pts, h, q, { down = false, run = rest, holes = [] } = {}) => flat(pts, holes, (x, z) => [x, ground + h, z], [0, down ? -1 : 1, 0], q, run);
  K.roofAt = (pts, h, q, holes = []) => K.level(pts, h, q, { run: roof, holes });
  // Upright walls round an outline from h0 to h1 (h1 may be a function of x, z), facing out; skip(e) leaves an edge out.
  K.walls = (pts, h0, h1, q, skip = null) => {
    const H = typeof h1 === "function" ? h1 : () => h1, m = pts.length;
    let A = 0; for (let i = 0; i < m; i++) { const a = pts[i], b = pts[(i + 1) % m]; A += a[0] * b[1] - b[0] * a[1]; }
    for (let i = 0; i < m; i++) {
      if (skip?.(i)) continue;
      const a = pts[i], b = pts[(i + 1) % m], s = A > 0 ? 1 : -1, n = [(b[1] - a[1]) * s, 0, -(b[0] - a[0]) * s];
      K.quad([a[0], ground + h0, a[1]], [b[0], ground + h0, b[1]], [b[0], ground + H(...b), b[1]], [a[0], ground + H(...a), a[1]], n, q);
    }
  };
  // A moulding (profile [[out, y], …], as F.mould takes) carried round an outline with its corners mitred; skip(e) leaves
  // an edge out, whose neighbours still run into the corner; open: a line of walls with square ends, not a closed outline.
  K.around = (pts, prof, q, { skip = null, open = false, run = rest } = {}) => {
    const m = pts.length; let A = 0; for (let i = 0; i < m; i++) { const a = pts[i], b = pts[(i + 1) % m]; A += a[0] * b[1] - b[0] * a[1]; }
    const s = A > 0 ? 1 : -1, N = pts.map((a, i) => { const b = pts[(i + 1) % m], L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return [(b[1] - a[1]) / L * s, -(b[0] - a[0]) / L * s]; });
    const M = pts.map((_, i) => { if (open && (i === 0 || i === m - 1)) return N[i ? m - 2 : 0]; const p = N[(i + m - 1) % m], n = N[i], k = 1 + p[0] * n[0] + p[1] * n[1]; return k < 0.2 ? n : [(p[0] + n[0]) / k, (p[1] + n[1]) / k]; });
    for (let i = 0; i < m; i++) {
      if (skip?.(i) || (open && i === m - 1)) continue;
      const j = (i + 1) % m, P = (k, [o, y]) => [pts[k][0] + M[k][0] * o, ground + y, pts[k][1] + M[k][1] * o];
      for (let e = 0; e + 1 < prof.length; e++) { const u = prof[e], v = prof[e + 1]; K.quad(P(i, u), P(j, u), P(j, v), P(i, v), [N[i][0] * (v[1] - u[1]), u[0] - v[0], N[i][1] * (v[1] - u[1])], q, run); }
    }
  };
  // An upright round post or column (world x, z), r0 at the foot, r1 at the head.
  K.post = (x, z, r0, r1, h0, h1, q, { sides = 10, run = rest, dx = 0, dz = 0 } = {}) => {
    if (low) sides = Math.min(sides, 6);
    for (let i = 0; i < sides; i++) {
      const a = i / sides * Math.PI * 2, b = (i + 1) / sides * Math.PI * 2, P = (t, r, h, o) => [x + Math.cos(t) * r + o * dx, ground + h, z + Math.sin(t) * r + o * dz];
      const na = [Math.cos(a), 0, Math.sin(a)], nb = [Math.cos(b), 0, Math.sin(b)];
      const p = [P(a, r0, h0, 0), P(b, r0, h0, 0), P(b, r1, h1, 1), P(a, r1, h1, 1)];
      for (const [k, n] of [[0, na], [2, nb], [1, nb], [0, na], [3, na], [2, nb]]) run.v(p[k], n, q);
    }
  };
  // A turned piece (urn, finial, dome): profile [[radius, height], …] from the bottom up.
  K.turned = (x, z, prof, q, { sides = 10, run = rest } = {}) => {
    if (low) sides = Math.min(sides, 6);
    for (let i = 0; i + 1 < prof.length; i++) {
      const [r0, h0] = prof[i], [r1, h1] = prof[i + 1], ny = (r0 - r1) / (Math.hypot(r1 - r0, h1 - h0) || 1), nr = Math.sqrt(Math.max(0, 1 - ny * ny));
      for (let k = 0; k < sides; k++) {
        const a = k / sides * Math.PI * 2, b = (k + 1) / sides * Math.PI * 2, P = (t, r, h) => [x + Math.cos(t) * r, ground + h, z + Math.sin(t) * r], N = t => [Math.cos(t) * nr, ny, Math.sin(t) * nr];
        const p = [P(a, r0, h0), P(b, r0, h0), P(b, r1, h1), P(a, r1, h1)], n = [N(a), N(b), N(b), N(a)];
        for (const j of [0, 2, 1, 0, 3, 2]) run.v(p[j], n[j], q);
      }
    }
  };
  // A beam of square section between two points in space ([x, h, z]), w wide and t deep.
  K.beam = (a, b, w, t, q, run = rest) => {
    const d = unit(sub(b, a)), side = unit(Math.abs(d[1]) > 0.95 ? cross(d, [1, 0, 0]) : cross(d, [0, 1, 0])), up = cross(side, d);
    const P = (p, i, j) => [p[0] + side[0] * w / 2 * i + up[0] * t / 2 * j, ground + p[1] + side[1] * w / 2 * i + up[1] * t / 2 * j, p[2] + side[2] * w / 2 * i + up[2] * t / 2 * j];
    for (const [i0, j0, i1, j1, n] of [[-1, -1, 1, -1, up.map(v => -v)], [1, 1, -1, 1, up], [1, -1, 1, 1, side], [-1, 1, -1, -1, side.map(v => -v)]])
      K.quad(P(a, i0, j0), P(a, i1, j1), P(b, i1, j1), P(b, i0, j0), n, q, run);
    K.quad(P(a, -1, -1), P(a, 1, -1), P(a, 1, 1), P(a, -1, 1), d.map(v => -v), q, run);
    K.quad(P(b, -1, -1), P(b, 1, -1), P(b, 1, 1), P(b, -1, 1), d, q, run);
  };

  // ---- A front: the wall from a to b (world points on the outline), seen from the street. s runs from its left end
  // to its right as a person facing it sees it, y up from the ground, o out of the wall toward them. ----
  K.front = (a, b, inside) => {
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    let n = [-(b[1] - a[1]) / L, (b[0] - a[0]) / L];
    if ((inside[0] - a[0]) * n[0] + (inside[1] - a[1]) * n[1] > 0) n = [-n[0], -n[1]];
    const r = [n[1], -n[0]], o0 = (b[0] - a[0]) * r[0] + (b[1] - a[1]) * r[1] > 0 ? a : b, N = [n[0], 0, n[1]], R = [r[0], 0, r[1]];
    const at = (s, y, o = 0) => [o0[0] + r[0] * s + n[0] * o, ground + y, o0[1] + r[1] * s + n[1] * o];
    const neg = v => [-v[0], -v[1], -v[2]], UP = [0, 1, 0], DOWN = [0, -1, 0];
    const F = { L, n, r, at, xz: (s, o = 0) => { const p = at(s, 0, o); return [p[0], p[2]]; } };
    const uOf = s => { const p = at(s, 0); return -n[1] * p[0] + n[0] * p[2]; };   // along the wall as the shader measures it

    // A box standing on the wall from o0 to o1: front, top, bottom and ends (no back unless asked for).
    F.box = (s0, s1, y0, y1, q, o0 = 0, o1 = 0.1, { run = rest, back = false, ends = 3, top = true, bottom = true } = {}) => {
      const P = (s, y, o) => at(s, y, o);
      K.quad(P(s0, y0, o1), P(s1, y0, o1), P(s1, y1, o1), P(s0, y1, o1), N, q, run);
      if (back) K.quad(P(s0, y0, o0), P(s1, y0, o0), P(s1, y1, o0), P(s0, y1, o0), neg(N), q, run);
      if (top) K.quad(P(s0, y1, o0), P(s1, y1, o0), P(s1, y1, o1), P(s0, y1, o1), UP, q, run);
      if (bottom) K.quad(P(s0, y0, o0), P(s1, y0, o0), P(s1, y0, o1), P(s0, y0, o1), DOWN, q, run);
      if (ends & 1) K.quad(P(s0, y0, o0), P(s0, y0, o1), P(s0, y1, o1), P(s0, y1, o0), neg(R), q, run);
      if (ends & 2) K.quad(P(s1, y0, o0), P(s1, y0, o1), P(s1, y1, o1), P(s1, y1, o0), R, q, run);
    };
    // A flat piece of any outline in the wall's plane.
    F.flat = (pts, o, q, run = rest, holes = []) => flat(pts, holes, (s, y) => at(s, y, o), N, q, run);
    F.rect = (s0, s1, y0, y1, o, q, run = rest) => K.quad(at(s0, y0, o), at(s1, y0, o), at(s1, y1, o), at(s0, y1, o), N, q, run);
    // A moulding: a profile [[out, y], …] from its foot to its top, run along the wall. m0, m1: how far each end moves
    // along per metre out (1 meets another wall's moulding at a square outer corner, −1 at an inner one); null: a plain end.
    F.mould = (s0, s1, prof, q, { m0 = null, m1 = null, run = rest } = {}) => {
      const A = ([o, y]) => at(s0 - (m0 || 0) * o, y, o), B = ([o, y]) => at(s1 + (m1 || 0) * o, y, o);
      for (let i = 0; i + 1 < prof.length; i++) {
        const [o0, y0] = prof[i], [o1, y1] = prof[i + 1];
        if (o0 === o1 && y0 === y1) continue;
        K.quad(A(prof[i]), B(prof[i]), B(prof[i + 1]), A(prof[i + 1]), [n[0] * (y1 - y0), -(o1 - o0), n[1] * (y1 - y0)], q, run);
      }
      for (const [m, E, h] of [[m0, A, neg(R)], [m1, B, R]]) if (m === null) {
        const pts = prof.concat([[0, prof[prof.length - 1][1]], [0, prof[0][1]]]).filter((p, i, l) => i === 0 || p[0] !== l[i - 1][0] || p[1] !== l[i - 1][1]);
        flat(pts, [], (o, y) => E([o, y]), h, q, run);
      }
    };
    // A plain band: the simplest moulding.
    F.band = (s0, s1, y0, y1, out, q, opt) => F.mould(s0, s1, [[0, y0], [out, y0], [out, y1], [0, y1]], q, opt);
    // A cornice: foot at y0, top at y1, standing `out` metres off the wall, stepped out over a bed moulding.
    F.cornice = (s0, s1, y0, y1, out, q, opt) => { const h = y1 - y0;
      F.mould(s0, s1, [[0, y0], [out * 0.25, y0], [out * 0.3, y0 + h * 0.3], [out * 0.82, y0 + h * 0.45], [out * 0.82, y0 + h * 0.72], [out, y0 + h * 0.86], [out, y1], [0, y1 + 0.02]], q, opt); };
    // The same small box again and again: dentils, brackets, balusters.
    F.row = (s0, s1, step, w, y0, y1, q, o0, o1, run = fine) => {
      const k = Math.max(1, Math.round((s1 - s0) / (low ? step * 1.8 : step))), d = (s1 - s0) / k;
      for (let i = 0; i < k; i++) { const c = s0 + d * (i + 0.5); F.box(c - w / 2, c + w / 2, y0, y1, q, o0, o1, { run, top: false }); }
    };
    F.balustrade = (s0, s1, y0, y1, o, q, { step = 0.32, w = 0.14, deep = 0.22 } = {}) => {
      F.box(s0, s1, y0, y0 + 0.14, q, o - deep, o, { back: true }); F.box(s0, s1, y1 - 0.14, y1, q, o - deep - 0.03, o + 0.03, { back: true });
      const k = Math.max(1, Math.round((s1 - s0) / step)), d = (s1 - s0) / k;
      for (let i = 0; i < k; i++) { const c = s0 + d * (i + 0.5); F.box(c - w / 2, c + w / 2, y0 + 0.14, y1 - 0.14, q, o - deep + 0.04, o - 0.04, { run: fine, back: true, top: false, bottom: false }); }
    };
    // Glass: a pane of the shader's own windows, sized so one window just fills it, so it lights up after dark, shows a
    // room by day and goes out with the power like any other.
    const glass = (s0, s1, y0, y1, o, { col = C("#3a4046"), home = false, run = rest } = {}) => {
      const st = home ? STYLE.flats : STYLE.punched, head = home ? 0.86 : 0.84, share = head - 0.06, H = (y1 - y0) / share, w = (s1 - s0) / 0.96, u = Math.abs(uOf((s0 + s1) / 2));
      const bay = u > w / 2 ? u / (Math.max(0, Math.floor(u / w - 0.5)) + 0.5) : w;
      const foot = ground + y0 - 0.06 * H - (home ? 1.12 : 1.3) * H;
      F.rect(s0, s1, y0, y1, o, { col, f: [foot, ground + y1 + 6, st], f2: [H, 0], f3: [0.75, bay, 0.96, share], street: Math.min(ground, ground + y0 - 0.06 * H) }, run);
    };
    F.glass = glass;
    // An opening's outline: centre s, width w, foot y0, crown y1; `rise` is the arch's height (w/2 a half round).
    const outline = h => {
      const a = h.s - h.w / 2, b = h.s + h.w / 2, r = h.rise || 0, sp = h.y1 - r, pts = [[a, h.y0], [b, h.y0], [b, sp]];
      if (r) { const k = h.w > 2.2 ? 14 : 8; for (let i = 1; i < k; i++) { const t = i / k * Math.PI; pts.push([h.s + Math.cos(t) * h.w / 2, sp + Math.sin(t) * r]); } }
      pts.push([a, sp]);
      return r ? pts : [[a, h.y0], [b, h.y0], [b, h.y1], [a, h.y1]];
    };
    // A wall with openings. pts: its outline [[s, y], …]; o: how far out it stands; holes: [{ s, w, y0, y1, rise, back, glass,
    // home, bars: [[across], [up]], frame, sill }] with `back` the depth of the reveal, `glass` false for a way through,
    // `bars` as shares of the opening, `sill` a paint for a sill under it, `hood` { q, w, key } a moulding round its arch.
    F.wall = (pts, holes, q, { o = 0, run = rest } = {}) => {
      if (pts.length === 4 && !Array.isArray(pts[0])) { const [s0, s1, y0, y1] = pts; pts = [[s0, y0], [s1, y0], [s1, y1], [s0, y1]]; }
      const outs = holes.map(outline);
      for (const h of holes) if (h.y0 < 0.35 && h.y1 - Math.max(0, h.y0) > 1.9 && h.w > 0.8 && h.w < 4) K.doors.push([...F.xz(h.s, o), ...n, h.w]);
      F.flat(pts, o, q, run, outs);
      holes.forEach((h, i) => {
        const p = outs[i], back = h.back ?? 0.22, q2 = h.jamb || q;
        for (let k = 0; k < p.length; k++) {
          const a = p[k], b = p[(k + 1) % p.length], mx = (a[0] + b[0]) / 2 - h.s, my = (a[1] + b[1]) / 2 - (h.y0 + h.y1) / 2, ds = b[0] - a[0], dy = b[1] - a[1];
          let hs = -dy, hy = ds; if (hs * mx + hy * my > 0) { hs = -hs; hy = -hy; }
          K.quad(at(a[0], a[1], o), at(b[0], b[1], o), at(b[0], b[1], o - back), at(a[0], a[1], o - back), [r[0] * hs, hy, r[1] * hs], q2, run);
        }
        if (h.glass !== false) glass(h.s - h.w / 2 - 0.04, h.s + h.w / 2 + 0.04, h.y0 - 0.03, h.y1 + 0.03, o - back, { col: q.col, home: h.home });
        if (h.frame) F.frame(h, o - back + 0.03, h.frame, h.bars);
        if (h.sill) F.box(h.s - h.w / 2 - 0.12, h.s + h.w / 2 + 0.12, h.y0 - 0.16, h.y0, h.sill, o, o + 0.12, { run: fine });
        if (h.hood) F.hood(h, o, h.hood);
      });
    };
    // Sashes and glazing bars in front of a pane: a frame round the opening and bars at the given shares across and up.
    F.frame = (h, o, q, bars = [[0.5], [0.5]], w = 0.07) => {
      const a = h.s - h.w / 2, b = h.s + h.w / 2, r = h.rise || 0, sp = h.y1 - r;
      F.rect(a, a + w, h.y0, sp, o, q, fine); F.rect(b - w, b, h.y0, sp, o, q, fine); F.rect(a, b, h.y0, h.y0 + w, o, q, fine);
      if (!r) F.rect(a, b, h.y1 - w, h.y1, o, q, fine);
      else { const k = h.w > 2.2 ? 14 : 8; for (let i = 0; i < k; i++) { const t0 = i / k * Math.PI, t1 = (i + 1) / k * Math.PI, P = (t, e) => at(h.s + Math.cos(t) * (h.w / 2 - e), sp + Math.sin(t) * (r - e), o);
        K.quad(P(t0, 0), P(t1, 0), P(t1, w), P(t0, w), N, q, fine); } }
      const crown = s => r ? sp + r * Math.sqrt(Math.max(0, 1 - ((s - h.s) / (h.w / 2)) ** 2)) : h.y1;
      if (low && bars[0].length > 3) bars = [bars[0].filter((_, i) => i % 2), bars[1]];
      for (const x of bars[0]) { const s = a + h.w * x; F.rect(s - w * 0.36, s + w * 0.36, h.y0, crown(s), o, q, fine); }
      for (const y of bars[1]) { const v = h.y0 + (h.y1 - h.y0) * y; F.rect(a, b, v - w * 0.45, v + w * 0.45, o + 0.005, q, fine); }
    };
    // A moulding round an opening's arch (and down to `drop` below its spring), w wide and `out` proud, with a keystone.
    F.hood = (h, o, { q, w = 0.22, out = 0.08, drop = 0, key = 0, gap = 0 }) => {
      const r = h.rise || 0, sp = h.y1 - r, k = h.w > 2.2 ? 14 : 8, in0 = h.w / 2 + gap, E = o + out;
      const P = (t, e, oo) => at(h.s + Math.cos(t) * (in0 + e), sp + Math.sin(t) * ((r || h.w / 2) + gap + e), oo);
      if (r) for (let i = 0; i < k; i++) {
        const t0 = i / k * Math.PI, t1 = (i + 1) / k * Math.PI, m = (t0 + t1) / 2, rad = [r_(m)[0], Math.sin(m), r_(m)[1]];
        K.quad(P(t0, 0, E), P(t1, 0, E), P(t1, w, E), P(t0, w, E), N, q);
        K.quad(P(t0, w, o), P(t1, w, o), P(t1, w, E), P(t0, w, E), rad, q);
      }
      if (drop) for (const d of [-1, 1]) { const a = h.s + d * in0, b = h.s + d * (in0 + w); F.box(Math.min(a, b), Math.max(a, b), sp - drop, sp, q, o, E); }
      if (key) F.box(h.s - 0.14, h.s + 0.14, h.y1 - 0.05, h.y1 + w + key, q, o, E + 0.07);
    };
    const r_ = t => [r[0] * Math.cos(t), r[1] * Math.cos(t)];
    // A pediment from s0 to s1 standing on y0, `rise` high: its field at o, raking mouldings t thick and `out` proud, and
    // its own small roof running back `deep` metres (0: a free-standing gable, closed behind).
    F.pediment = (s0, s1, y0, rise, { o = 0, out = 0.4, t = 0.4, field, trim, roof: top = null, deep = 0, over = 0.15 } = {}) => {
      const m = (s0 + s1) / 2, a = s0 - over, b = s1 + over, back = deep ? o : o - 0.35;
      K.quad(at(a, y0, o), at(b, y0, o), at(m, y0 + rise, o), at(m, y0 + rise, o), N, field);
      if (!deep) K.quad(at(a, y0, back), at(b, y0, back), at(m, y0 + rise + t, back), at(m, y0 + rise + t, back), neg(N), field);
      for (const [e, d] of [[a, -1], [b, 1]]) {
        const P = (h, oo) => at(e, y0 + h, oo), Q = (h, oo) => at(m, y0 + rise + h, oo), up = [r[0] * d * rise, (b - a) / 2, r[1] * d * rise];
        K.quad(P(0, o + out), Q(0, o + out), Q(t, o + out), P(t, o + out), N, trim); K.quad(P(0, o), Q(0, o), Q(0, o + out), P(0, o + out), neg(up), trim);
        K.quad(P(t, back), Q(t, back), Q(t, o + out), P(t, o + out), up, trim); K.quad(P(0, back), P(t, back), P(t, o + out), P(0, o + out), [r[0] * d, 0, r[1] * d], trim);
        if (deep) K.quad(P(t, o), Q(t, o), at(m, y0 + rise + t, o - deep), at(m, y0 + rise + t, o - deep), up, top, roof);
      }
    };
    // A round disc or ring in the wall's plane, r0 inside (0 for a disc) to r1.
    F.disc = (s, y, r0, r1, o, q, { sides = 20, run = fine } = {}) => {
      if (low) sides = 10;
      const P = (i, e) => at(s + Math.cos(i / sides * Math.PI * 2) * e, y + Math.sin(i / sides * Math.PI * 2) * e, o);
      for (let i = 0; i < sides; i++) K.quad(P(i, r1), P(i + 1, r1), P(i + 1, r0), P(i, r0), N, q, run);
    };
    // An iron railing: a top rail, a foot rail and thin flat bars.
    F.railing = (s0, s1, y0, y1, o, q, step = 0.16) => {
      F.box(s0, s1, y1 - 0.05, y1, q, o - 0.03, o + 0.03, { run: fine, back: true, ends: 0 }); F.box(s0, s1, y0 + 0.08, y0 + 0.12, q, o - 0.02, o + 0.02, { run: fine, ends: 0, bottom: false });
      const k = Math.max(1, Math.round((s1 - s0) / (low ? step * 2 : step)));
      for (let i = 0; i <= k; i++) { const c = s0 + (s1 - s0) * i / k; F.rect(c - 0.014, c + 0.014, y0 + 0.1, y1 - 0.04, o, q, fine); }
    };
    // A column or half column standing on the wall, its middle `o` out: base, shaft and capital.
    F.column = (s, y0, y1, r0, o, q, { sides = 12, cap = 0.6, foot = 0.35, wide = 1.35, taper = 0.86, run = rest } = {}) => {
      const [x, z] = F.xz(s, o);
      K.post(x, z, r0, r0 * taper, y0 + foot, y1 - cap, q, { sides, run });
      F.box(s - r0 * wide, s + r0 * wide, y0, y0 + foot, q, o - r0 * wide, o + r0 * wide);
      F.box(s - r0 * 1.05, s + r0 * 1.05, y1 - cap, y1 - cap * 0.3, q, o - r0 * 1.05, o + r0 * 1.05); F.box(s - r0 * wide, s + r0 * wide, y1 - cap * 0.3, y1, q, o - r0 * wide, o + r0 * wide);
    };
    // A flat pilaster with a foot and a capital.
    F.pilaster = (s, y0, y1, w, q, { o = 0, out = 0.14, cap = 0.5, foot = 0.4 } = {}) => {
      F.box(s - w / 2, s + w / 2, y0, y1, q, o, o + out, { bottom: false });
      if (foot) F.box(s - w / 2 - 0.06, s + w / 2 + 0.06, y0, y0 + foot, q, o, o + out + 0.06);
      if (cap) F.box(s - w / 2 - 0.08, s + w / 2 + 0.08, y1 - cap, y1, q, o, o + out + 0.08);
    };
    // Raised lettering, plain capitals (or small letters) of one weight, centred on s with its foot at y.
    F.text = (str, s, y, h, q, { o = 0.05, w = h * 0.15, gap = 0.26, run = fine } = {}) => {
      const G = [...str].map(c => GLYPH[c] || GLYPH[c.toUpperCase()] || { w: 0.5, l: [] }), total = G.reduce((t, g) => t + (g.w + gap) * h, -gap * h);
      let x = s - total / 2;
      for (const g of G) {
        for (const line of g.l) for (let i = 0; i + 3 < line.length + 0; i += 2) {
          const ax = x + line[i] * h, ay = y + line[i + 1] * h, bx = x + line[i + 2] * h, by = y + line[i + 3] * h, d = Math.hypot(bx - ax, by - ay) || 1;
          const ex = (bx - ax) / d * w * 0.42, ey = (by - ay) / d * w * 0.42, px = -(by - ay) / d * w / 2, py = (bx - ax) / d * w / 2;
          K.quad(at(ax - ex + px, ay - ey + py, o), at(ax - ex - px, ay - ey - py, o), at(bx + ex - px, by + ey - py, o), at(bx + ex + px, by + ey + py, o), N, q, run);
        }
        x += (g.w + gap) * h;
      }
      return total;
    };
    return F;
  };
  return K;
}

// Plain letters as strokes in a box one unit high (x, y pairs), w wide.
const GLYPH = {
  A: { w: 0.62, l: [[0, 0, 0.31, 1, 0.62, 0], [0.12, 0.34, 0.5, 0.34]] }, B: { w: 0.52, l: [[0, 0, 0, 1, 0.38, 1, 0.48, 0.9, 0.48, 0.62, 0.38, 0.53, 0, 0.53], [0.38, 0.53, 0.52, 0.42, 0.52, 0.12, 0.4, 0, 0, 0]] },
  C: { w: 0.56, l: [[0.56, 0.84, 0.42, 1, 0.16, 1, 0, 0.82, 0, 0.18, 0.16, 0, 0.42, 0, 0.56, 0.16]] }, D: { w: 0.56, l: [[0, 0, 0, 1, 0.34, 1, 0.56, 0.78, 0.56, 0.22, 0.34, 0, 0, 0]] },
  E: { w: 0.46, l: [[0.46, 1, 0, 1, 0, 0, 0.46, 0], [0, 0.52, 0.38, 0.52]] }, F: { w: 0.44, l: [[0.44, 1, 0, 1, 0, 0], [0, 0.52, 0.36, 0.52]] },
  G: { w: 0.58, l: [[0.56, 0.84, 0.42, 1, 0.16, 1, 0, 0.82, 0, 0.18, 0.16, 0, 0.42, 0, 0.58, 0.14, 0.58, 0.46, 0.34, 0.46]] }, H: { w: 0.56, l: [[0, 0, 0, 1], [0.56, 0, 0.56, 1], [0, 0.52, 0.56, 0.52]] },
  I: { w: 0.06, l: [[0.03, 0, 0.03, 1]] }, L: { w: 0.44, l: [[0, 1, 0, 0, 0.44, 0]] }, M: { w: 0.7, l: [[0, 0, 0, 1, 0.35, 0.3, 0.7, 1, 0.7, 0]] }, N: { w: 0.58, l: [[0, 0, 0, 1, 0.58, 0, 0.58, 1]] },
  O: { w: 0.62, l: [[0.18, 0, 0, 0.2, 0, 0.8, 0.18, 1, 0.44, 1, 0.62, 0.8, 0.62, 0.2, 0.44, 0, 0.18, 0]] }, R: { w: 0.54, l: [[0, 0, 0, 1, 0.38, 1, 0.52, 0.88, 0.52, 0.6, 0.38, 0.48, 0, 0.48], [0.28, 0.48, 0.54, 0]] },
  S: { w: 0.52, l: [[0.5, 0.86, 0.38, 1, 0.14, 1, 0.01, 0.88, 0.01, 0.64, 0.14, 0.54, 0.38, 0.47, 0.52, 0.36, 0.52, 0.13, 0.38, 0, 0.14, 0, 0, 0.14]] }, T: { w: 0.54, l: [[0, 1, 0.54, 1], [0.27, 1, 0.27, 0]] },
  U: { w: 0.56, l: [[0, 1, 0, 0.2, 0.15, 0, 0.41, 0, 0.56, 0.2, 0.56, 1]] }, X: { w: 0.56, l: [[0, 0, 0.56, 1], [0, 1, 0.56, 0]] }, "&": { w: 0.62, l: [[0.62, 0, 0.12, 0.7, 0.12, 0.88, 0.24, 1, 0.38, 0.9, 0.36, 0.7, 0.02, 0.36, 0.02, 0.12, 0.18, 0, 0.36, 0, 0.6, 0.4]] },
  a: { w: 0.42, l: [[0.42, 0.68, 0.42, 0], [0.42, 0.56, 0.3, 0.68, 0.12, 0.68, 0, 0.54, 0, 0.14, 0.12, 0, 0.3, 0, 0.42, 0.12]] }, b: { w: 0.42, l: [[0, 1, 0, 0], [0, 0.12, 0.12, 0, 0.3, 0, 0.42, 0.14, 0.42, 0.54, 0.3, 0.68, 0.12, 0.68, 0, 0.56]] },
  e: { w: 0.42, l: [[0, 0.36, 0.42, 0.36, 0.42, 0.54, 0.3, 0.68, 0.12, 0.68, 0, 0.54, 0, 0.14, 0.12, 0, 0.3, 0, 0.42, 0.1]] }, h: { w: 0.4, l: [[0, 1, 0, 0], [0, 0.54, 0.12, 0.68, 0.28, 0.68, 0.4, 0.54, 0.4, 0]] },
  i: { w: 0.06, l: [[0.03, 0, 0.03, 0.68], [0.03, 0.86, 0.03, 0.94]] }, n: { w: 0.4, l: [[0, 0.68, 0, 0], [0, 0.54, 0.12, 0.68, 0.28, 0.68, 0.4, 0.54, 0.4, 0]] }, o: { w: 0.44, l: [[0.13, 0, 0, 0.15, 0, 0.53, 0.13, 0.68, 0.31, 0.68, 0.44, 0.53, 0.44, 0.15, 0.31, 0, 0.13, 0]] },
  r: { w: 0.26, l: [[0, 0.68, 0, 0], [0, 0.5, 0.12, 0.66, 0.26, 0.68]] }, s: { w: 0.36, l: [[0.35, 0.56, 0.25, 0.68, 0.1, 0.68, 0.01, 0.58, 0.01, 0.46, 0.1, 0.37, 0.26, 0.32, 0.36, 0.23, 0.36, 0.1, 0.26, 0, 0.1, 0, 0, 0.11]] },
  t: { w: 0.28, l: [[0.1, 0.94, 0.1, 0.1, 0.18, 0, 0.28, 0], [0, 0.68, 0.28, 0.68]] }, v: { w: 0.4, l: [[0, 0.68, 0.2, 0, 0.4, 0.68]] }, y: { w: 0.4, l: [[0, 0.68, 0.2, 0], [0.4, 0.68, 0.12, -0.28]] }, x: { w: 0.38, l: [[0, 0, 0.38, 0.68], [0, 0.68, 0.38, 0]] },
  J: { w: 0.4, l: [[0.4, 1, 0.4, 0.16, 0.28, 0, 0.12, 0, 0, 0.14]] }, K: { w: 0.54, l: [[0, 0, 0, 1], [0.54, 1, 0, 0.42], [0.18, 0.6, 0.54, 0]] }, P: { w: 0.5, l: [[0, 0, 0, 1, 0.36, 1, 0.5, 0.86, 0.5, 0.58, 0.36, 0.45, 0, 0.45]] },
  V: { w: 0.6, l: [[0, 1, 0.3, 0, 0.6, 1]] }, W: { w: 0.84, l: [[0, 1, 0.2, 0, 0.42, 0.8, 0.64, 0, 0.84, 1]] }, Y: { w: 0.56, l: [[0, 1, 0.28, 0.46, 0.56, 1], [0.28, 0.46, 0.28, 0]] }, "'": { w: 0.08, l: [[0.04, 1, 0.04, 0.74]] },
  c: { w: 0.4, l: [[0.4, 0.56, 0.29, 0.68, 0.12, 0.68, 0, 0.54, 0, 0.14, 0.12, 0, 0.29, 0, 0.4, 0.12]] }, d: { w: 0.42, l: [[0.42, 1, 0.42, 0], [0.42, 0.12, 0.3, 0, 0.12, 0, 0, 0.14, 0, 0.54, 0.12, 0.68, 0.3, 0.68, 0.42, 0.56]] },
  l: { w: 0.06, l: [[0.03, 0, 0.03, 1]] }, p: { w: 0.42, l: [[0, 0.68, 0, -0.28], [0, 0.12, 0.12, 0, 0.3, 0, 0.42, 0.14, 0.42, 0.54, 0.3, 0.68, 0.12, 0.68, 0, 0.56]] }, u: { w: 0.4, l: [[0, 0.68, 0, 0.14, 0.12, 0, 0.28, 0, 0.4, 0.14], [0.4, 0.68, 0.4, 0]] },
  g: { w: 0.42, l: [[0.42, 0.68, 0.42, -0.14, 0.3, -0.28, 0.1, -0.28], [0.42, 0.12, 0.3, 0, 0.12, 0, 0, 0.14, 0, 0.54, 0.12, 0.68, 0.3, 0.68, 0.42, 0.56]] }, m: { w: 0.66, l: [[0, 0.68, 0, 0], [0, 0.56, 0.1, 0.68, 0.22, 0.68, 0.33, 0.56, 0.33, 0], [0.33, 0.56, 0.44, 0.68, 0.56, 0.68, 0.66, 0.56, 0.66, 0]] },
  0: { w: 0.52, l: [[0.16, 0, 0, 0.2, 0, 0.8, 0.16, 1, 0.36, 1, 0.52, 0.8, 0.52, 0.2, 0.36, 0, 0.16, 0]] }, 1: { w: 0.2, l: [[0, 0.8, 0.16, 1, 0.16, 0]] },
  5: { w: 0.48, l: [[0.46, 1, 0.06, 1, 0.02, 0.54, 0.16, 0.62, 0.34, 0.62, 0.48, 0.48, 0.48, 0.16, 0.34, 0, 0.14, 0, 0, 0.12]] },
  8: { w: 0.48, l: [[0.14, 0.54, 0.02, 0.66, 0.02, 0.88, 0.14, 1, 0.34, 1, 0.46, 0.88, 0.46, 0.66, 0.34, 0.54, 0.14, 0.54, 0, 0.4, 0, 0.14, 0.14, 0, 0.34, 0, 0.48, 0.14, 0.48, 0.4, 0.34, 0.54]] },
  9: { w: 0.48, l: [[0.02, 0.12, 0.14, 0, 0.34, 0, 0.48, 0.2, 0.48, 0.84, 0.34, 1, 0.14, 1, 0, 0.84, 0, 0.58, 0.14, 0.44, 0.34, 0.44, 0.48, 0.58]] },
  ".": { w: 0.06, l: [[0.03, 0, 0.03, 0.1]] }, " ": { w: 0.3, l: [] },
};
