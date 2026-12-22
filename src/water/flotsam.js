// What floats, as shapes: logs, branches, mats of leaves and twigs, planks, bottles, a cool box, a wheelie bin, a pontoon section.
// Built in code, no pictures. The river (river.js) and the streets round the walker (drift.js) draw from the same meshes: one
// instanced mesh a kind, all of one capacity, so they share one material and one shader.
//   begin()                    once a frame, before anything is put
//   put(k, x, y, z, ...)       one piece of kind k, its waterline at y
//   end()                      sends what was put
// Each shape lies along x with its waterline at y = 0, in metres. Its colours are its corners' (rgb), times the piece's own tint as
// far as the fourth value says: a bin's lid takes the tint, its body doesn't.
// Made-up things in plain colours, no names or marks on them. Drawn for the look: the model carries nothing.
import * as THREE from "three/webgpu";
import { attribute, vec3, mix, float, color, smoothstep, positionGeometry, uniform } from "three/tsl";
import { quality, params, scene, MIRROR_SKIP } from "../render/engine.js";
import { sendFirst } from "../render/upload.js";
import { rng } from "../world/layout.js";

export const NO_DEBRIS = params.has("nodebris");   // ?nodebris: none of it, for comparing costs

// ---------- shapes ----------
const C = h => { const c = new THREE.Color(h); return [c.r, c.g, c.b]; };
class Shape {
  constructor() { this.p = []; this.n = []; this.c = []; }
  tri(a, b, c, na, nb, nc, col, t = 0) { this.p.push(...a, ...b, ...c); this.n.push(...na, ...nb, ...nc); for (let k = 0; k < 3; k++) this.c.push(...col, t); }
  // A tapering stick through points [x, y, z, radius], its two ends closed in `end`.
  stick(pts, sides, col, end = col, t = 0) {
    const rings = pts.map(([x, y, z, r], i) => {
      const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)], d = new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]).normalize();
      const u = new THREE.Vector3(0, 1, 0).cross(d); if (u.lengthSq() < 1e-4) u.set(0, 0, 1); u.normalize();
      const v = d.clone().cross(u);
      return { d, q: Array.from({ length: sides }, (_, k) => { const A = k / sides * 6.2832, n = [0, 1, 2].map(j => u.getComponent(j) * Math.cos(A) + v.getComponent(j) * Math.sin(A)); return { n, p: [x + n[0] * r, y + n[1] * r, z + n[2] * r] }; }), at: [x, y, z] };
    });
    for (let i = 0; i < rings.length - 1; i++) for (let k = 0; k < sides; k++) {
      const A = rings[i].q[k], B = rings[i].q[(k + 1) % sides], D = rings[i + 1].q[k], E = rings[i + 1].q[(k + 1) % sides];
      this.tri(A.p, B.p, D.p, A.n, B.n, D.n, col, t); this.tri(B.p, E.p, D.p, B.n, E.n, D.n, col, t);
    }
    for (const [g, s] of [[rings[0], -1], [rings[rings.length - 1], 1]]) {
      const n = g.d.toArray().map(v => v * s);
      for (let k = 0; k < sides; k++) { const a = g.q[k].p, b = g.q[(k + 1) % sides].p; s > 0 ? this.tri(g.at, a, b, n, n, n, end, t) : this.tri(g.at, b, a, n, n, n, end, t); }
    }
  }
  // A leaf `l` long and `w` wide at (x, y, z), pointing along `a`, its tip lifted by `up`: pointed at both ends, a little cupped.
  leaf(x, y, z, a, l, w, up, col) {
    const ca = Math.cos(a), sa = Math.sin(a), P = (u, v, h) => [x + ca * u - sa * v, y + h, z + sa * u + ca * v], n = [-ca * up / l, 1, -sa * up / l], c = w * 0.18;
    const A = P(-l / 2, 0, 0), B = P(-l * 0.16, w * 0.46, up * 0.3 + c), D = P(l * 0.18, w * 0.4, up * 0.6 + c), E = P(l / 2, 0, up), F = P(l * 0.18, -w * 0.4, up * 0.6 + c), G = P(-l * 0.16, -w * 0.46, up * 0.3 + c);
    this.tri(A, B, G, n, n, n, col); this.tri(B, D, G, n, n, n, col); this.tri(G, D, F, n, n, n, col); this.tri(D, E, F, n, n, n, col);
  }
  // A box between two corners; taper: how much narrower (share) its far x end is.
  box(x0, y0, z0, x1, y1, z1, col, t = 0, taper = 0) {
    const m = (y0 + y1) / 2, q = (z0 + z1) / 2, k = 1 - taper, V = [[x0, y0, z0], [x1, m + (y0 - m) * k, q + (z0 - q) * k], [x1, m + (y1 - m) * k, q + (z0 - q) * k], [x0, y1, z0], [x0, y0, z1], [x1, m + (y0 - m) * k, q + (z1 - q) * k], [x1, m + (y1 - m) * k, q + (z1 - q) * k], [x0, y1, z1]];
    for (const [a, b, c, d, n] of [[0, 3, 2, 1, [0, 0, -1]], [4, 5, 6, 7, [0, 0, 1]], [0, 4, 7, 3, [-1, 0, 0]], [1, 2, 6, 5, [1, 0, 0]], [3, 7, 6, 2, [0, 1, 0]], [0, 1, 5, 4, [0, -1, 0]]]) { this.tri(V[a], V[b], V[c], n, n, n, col, t); this.tri(V[a], V[c], V[d], n, n, n, col, t); }
  }
  done() {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(new Float32Array(this.p), 3)); g.setAttribute("normal", new THREE.BufferAttribute(new Float32Array(this.n), 3)); g.setAttribute("paint", new THREE.BufferAttribute(new Float32Array(this.c), 4));
    return g;
  }
}
const LEAVES = ["#4b4430", "#5a4a31", "#42432c", "#66573a", "#4a3a26", "#52553a", "#6f6446"].map(C);
const BARK = C("#54483a"), WOOD = C("#a08a68"), TWIG = C("#4a3d2e");
const MAKE = {
  log(r) {
    const s = new Shape();
    s.stick([[-2.5, -0.02, 0.1, 0.2], [-1.6, 0, 0, 0.17], [-0.2, 0.03, -0.08, 0.15], [1.1, 0.02, 0.02, 0.13], [2.5, -0.03, 0.12, 0.09]], 8, BARK, WOOD);
    s.stick([[-0.6, 0.05, 0, 0.06], [-0.3, 0.28, 0.2, 0.04], [-0.1, 0.4, 0.42, 0.02]], 5, BARK, WOOD);
    s.stick([[0.9, 0.02, 0, 0.05], [1.3, 0.1, -0.35, 0.03]], 5, BARK, WOOD);
    return s.done();
  },
  branch(r) {
    const s = new Shape(), limb = [[-1.3, -0.02, 0.05, 0.045], [-0.6, 0.0, -0.05, 0.036], [0.1, 0.02, 0.03, 0.027], [0.8, 0.0, -0.06, 0.016], [1.3, 0.03, 0.05, 0.007]];
    s.stick(limb, 6, BARK, WOOD);
    for (let k = 0; k < 7; k++) {
      const x = -0.55 + k * 0.27, side = k % 2 ? 1 : -1, l = 0.55 * (1.15 - k * 0.1) * (0.75 + r() * 0.5), a = side * (0.6 + r() * 0.5), lift = r() * 0.16 - 0.04;
      const tip = [x + Math.cos(a) * l, lift, Math.sin(a) * l], mid = [x + Math.cos(a) * l * 0.5, lift * 0.7, Math.sin(a) * l * 0.55];
      s.stick([[x, 0.01, 0, 0.018], [...mid, 0.011], [...tip, 0.004]], 4, TWIG);
      for (let q = 0; q < 6; q++) { const u = 0.45 + r() * 0.6; s.leaf(x + (tip[0] - x) * u + (r() - 0.5) * 0.09, lift * u + (r() - 0.4) * 0.04, tip[2] * u + (r() - 0.5) * 0.09, r() * 6.28, 0.07 + r() * 0.05, 0.024 + r() * 0.018, (r() - 0.4) * 0.05, LEAVES[Math.floor(r() * 7)]); }
    }
    return s.done();
  },
  mat(r) {
    // A raft of leaves and reeds a few centimetres thick, heaped toward its middle and ragged at the edge, sticks caught in it; a
    // dark bed under them, so it holds together seen from afar.
    const s = new Shape(), edge = a => 0.62 + 0.2 * Math.sin(a * 2 + 1) + 0.14 * Math.sin(a * 5) + 0.08 * Math.sin(a * 9 + 2), heap = u => 0.05 * Math.max(0, 1 - u * 1.05), up = [0, 1, 0], bed = C("#38301f");
    const rag = Array.from({ length: 40 }, () => 0.34 + r() * 0.3), at = (a, u) => { const q = edge(a) * u; return [Math.cos(a) * q * 1.35, heap(u) - 0.022, Math.sin(a) * q * 0.85]; };
    for (let k = 0; k < 40; k++) s.tri(at(0, 0), at((k + 1) / 40 * 6.2832, rag[(k + 1) % 40]), at(k / 40 * 6.2832, rag[k]), up, up, up, bed);
    for (let k = 0; k < (quality === "low" ? 110 : 230); k++) {
      const a = r() * 6.283, u = r() ** 0.85, q = edge(a) * u * (r() < 0.12 ? 1.25 : 1);
      s.leaf(Math.cos(a) * q * 1.35, heap(u) - 0.004 + r() * 0.02, Math.sin(a) * q * 0.85, r() * 6.283, 0.055 + r() * 0.065, 0.022 + r() * 0.026, (r() - 0.35) * 0.04, LEAVES[Math.floor(r() * 7)]);
    }
    for (let k = 0; k < 14; k++) {
      const a = r() * 6.283, q = r() * 0.42, x = Math.cos(a) * q * 1.3, z = Math.sin(a) * q * 0.8, d = r() * 3.14, l = 0.22 + r() * 0.42, y = heap(q) + 0.015 + r() * 0.025;
      s.stick([[x - Math.cos(d) * l, y - 0.03, z - Math.sin(d) * l, 0.008 + r() * 0.006], [x, y, z, 0.009], [x + Math.cos(d + 0.2) * l, y - 0.02 + r() * 0.09, z + Math.sin(d + 0.2) * l, 0.004]], 4, k % 3 ? TWIG : C("#8a7c54"));
    }
    return s.done();
  },
  plank() { const s = new Shape(); s.box(-1, -0.026, -0.07, 1, 0.012, 0.07, C("#8d7857"), 1); s.box(0.2, 0.012, -0.05, 0.24, 0.016, 0.05, C("#5a4c39"), 1); return s.done(); },
  bottle() {
    const s = new Shape();
    s.stick([[-0.13, 0.012, 0, 0.026], [-0.12, 0.012, 0, 0.034], [0.045, 0.012, 0, 0.034], [0.085, 0.012, 0, 0.02], [0.11, 0.012, 0, 0.013]], 8, C("#ffffff"), C("#ffffff"), 1);
    s.stick([[0.11, 0.012, 0, 0.0165], [0.132, 0.012, 0, 0.0165]], 8, C("#3b6ea5"));
    return s.done();
  },
  box() { const s = new Shape(); s.box(-0.29, -0.1, -0.18, 0.29, 0.17, 0.18, C("#ffffff"), 1); s.box(-0.305, 0.17, -0.195, 0.305, 0.225, 0.195, C("#e9e6dc")); s.stick([[-0.2, 0.225, 0, 0.012], [-0.12, 0.262, 0, 0.012], [0.12, 0.262, 0, 0.012], [0.2, 0.225, 0, 0.012]], 4, C("#cfccc2")); return s.done(); },
  bin() {
    // On its side, lid (the tint) at the far end, wheels up in the air behind.
    const s = new Shape(), G = C("#23402f"), K = C("#17181a");
    s.box(0.5, -0.2, -0.29, -0.5, 0.33, 0.29, G, 0, 0.2);
    s.box(0.46, -0.22, -0.305, 0.515, 0.355, 0.305, G);
    s.box(0.515, -0.23, -0.31, 0.575, 0.37, 0.31, C("#ffffff"), 1);
    s.stick([[0.55, 0.4, -0.25, 0.018], [0.55, 0.4, 0.25, 0.018]], 6, G);
    for (const z of [-0.26, 0.2]) s.stick([[-0.44, 0.33, z, 0.1], [-0.44, 0.33, z + 0.055, 0.1]], 12, K, C("#3a3c3e"));
    s.stick([[-0.44, 0.33, -0.22, 0.014], [-0.44, 0.33, 0.22, 0.014]], 5, K);
    return s.done();
  },
  pontoon() {
    // A section of a floating walkway: concrete floats, a boarded deck, two pile guides and a length of bent rail.
    const s = new Shape(), F = C("#8f918d"), D = C("#94866c"), D2 = C("#84775f"), M = C("#aab0b2");
    for (const x of [-3.4, 0, 3.4]) s.box(x - 1.55, -0.35, -1.2, x + 1.55, 0.3, 1.2, F);
    for (let k = 0; k < 26; k++) s.box(-5 + k * 0.385, 0.3, -1.32, -5 + k * 0.385 + 0.365, 0.37, 1.32, k % 3 ? D : D2);
    s.box(-5.05, 0.22, -1.38, 5.05, 0.34, -1.32, M); s.box(-5.05, 0.22, 1.32, 5.05, 0.34, 1.38, M);
    for (const x of [-3.6, 3.2]) s.stick([[x, 0.3, 1.5, 0.05], [x, 0.75, 1.5, 0.05]], 6, M);
    s.stick([[-4.8, 1.35, -1.28, 0.025], [-2, 1.36, -1.28, 0.025], [0.6, 1.2, -1.34, 0.025], [1.9, 0.62, -1.7, 0.025]], 5, M);
    for (const x of [-4.8, -3.4, -2, -0.6]) s.stick([[x, 0.36, -1.28, 0.022], [x, 1.35, -1.28, 0.022]], 5, M);
    return s.done();
  },
};
// Per kind: its size as built, how much water it needs to float (m, at scale 1), the tints a piece may have.
export const KIND_OF = {
  log: { len: 5, wid: 0.4, draft: 0.16, tint: ["#ffffff"] },
  branch: { len: 2.6, wid: 0.7, draft: 0.05, tint: ["#ffffff"] },
  mat: { len: 1.8, wid: 1.1, draft: 0.02, tint: ["#ffffff"] },
  plank: { len: 2, wid: 0.14, draft: 0.026, tint: ["#ffffff", "#c9b79a", "#8f8a80", "#d8c7a4", "#a9a49a"] },
  bottle: { len: 0.27, wid: 0.07, draft: 0.022, tint: ["#c9d2cd", "#8fae95", "#e8e6de", "#b9c7cf", "#6f8f63"] },
  box: { len: 0.6, wid: 0.4, draft: 0.1, tint: ["#e4e1d6", "#2f5e9c", "#b23a31", "#dcd9ce"] },
  bin: { len: 1.08, wid: 0.62, draft: 0.21, tint: ["#a32a26", "#d2ab2c", "#a32a26", "#86a83a"] },
  pontoon: { len: 10, wid: 2.8, draft: 0.35, tint: ["#ffffff"] },
};
export const KINDS = Object.keys(KIND_OF);

// ---------- the meshes ----------
export const uAbove = uniform(0);                                // 0 near the water … 1 high above it: paler then, or it is lost on the map (river.js)
const TALL = new Set(["box", "bin", "pontoon"]);
const CAP = () => (quality === "low" ? 40 : 128);
let pool = null, shown = true;
function build() {
  const cap = CAP(), r = rng(90210), m = new THREE.MeshStandardNodeMaterial({ metalness: 0, side: THREE.DoubleSide });
  const paint = attribute("paint", "vec4"), wet = smoothstep(0.0, 0.05, positionGeometry.y).oneMinus();   // darker and shinier at the waterline
  // Everything the flood has carried wears its silt, thickest low down.
  const silt = smoothstep(0.02, 0.24, positionGeometry.y).oneMinus().mul(0.4).add(0.16);
  m.colorNode = mix(paint.xyz.mul(mix(vec3(1), attribute("tint", "vec3"), paint.w)), color("#6f6148"), silt).mul(wet.mul(-0.35).add(1)).mul(uAbove.mul(1.1).add(1));
  m.roughnessNode = mix(float(0.82), float(0.5), wet);
  pool = KINDS.map(name => {
    const g = MAKE[name](r), tint = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3), 3);
    g.setAttribute("tint", tint);
    const mesh = new THREE.InstancedMesh(g, m, cap);
    mesh.name = "flotsam " + name; mesh.frustumCulled = false; mesh.receiveShadow = true; mesh.castShadow = false; mesh.count = 0; mesh.visible = false;
    if (!TALL.has(name)) mesh.layers.set(MIRROR_SKIP);            // what lies flat hides its own reflection
    scene.add(mesh);
    return { mesh, tint, n: 0 };
  });
  // One log of no size until the debris first moves, so the shader they share is written with the river's step: first met once all the
  // others were in, it held the opening back by most of a second.
  pool[0].mesh.count = 1; pool[0].mesh.visible = true;
}
export function showDebris(on) { shown = on; if (pool) for (const p of pool) p.mesh.visible = on && p.n > 0; }
export const flotsamState = () => (pool ? Object.fromEntries(pool.map((p, k) => [KINDS[k], p.n])) : {});

const M = new THREE.Matrix4(), Q = new THREE.Quaternion(), E = new THREE.Euler(0, 0, 0, "YXZ"), P = new THREE.Vector3(), Z = new THREE.Vector3();
export function readyFlotsam() { if (!pool) build(); }       // with the river, so its shader is made with the rest of the map's
export function begin() { if (NO_DEBRIS) return; readyFlotsam(); for (const p of pool) p.n = 0; }
// yaw: the way it lies; roll and pitch: its rocking; s: its size (1 as built); c: its tint [r, g, b].
export function put(k, x, y, z, yaw, roll, pitch, s, c) {
  const p = pool?.[k]; if (!p || p.n >= p.tint.count) return;
  p.mesh.setMatrixAt(p.n, M.compose(P.set(x, y, z), Q.setFromEuler(E.set(roll, yaw, pitch)), Z.set(s, s, s)));
  p.tint.array.set(c, p.n * 3); p.n++;
}
export function end() {
  if (!pool) return;
  for (const p of pool) { p.mesh.count = p.n; p.mesh.visible = shown && p.n > 0; sendFirst(p.mesh.instanceMatrix, p.n); sendFirst(p.tint, p.n); }
}
export const tintsOf = name => KIND_OF[name].tint.map(C);
