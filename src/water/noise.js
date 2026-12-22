// The water's noise, as one small tiling texture instead of functions worked out per pixel. The water shaders called three's
// Perlin noise up to forty times each; the compiler writes the whole function out at every call, which made the walk water the
// slowest shader on the site to prepare. A texture read is one instruction, and its mipmaps fade a pattern out as it gets too
// fine for the pixels, which the functions couldn't.
//   R, G  small waves, as the slope of the surface along x and z: sine waves that repeat over the tile, most within 60° of one
//         direction (a breeze) and the rest any way (walls and legs send them back), shorter ones lower, sharper at the crests
//   B, A  two Perlin noises, 32 cells to the tile (the same function as TSL's mx_noise_float in two dimensions)
import * as THREE from "three/webgpu";
import { texture } from "three/tsl";

const N = 256, CELLS = 32, WAVES = 44;
let tex = null;

function make() {
  let a = 7; const r = () => ((a = (a * 16807) % 2147483647) / 2147483647);
  // The waves: rows and columns by angle addition, so no sine is worked out per texel.
  const W = [];
  while (W.length < WAVES) {
    const n = 2 + Math.floor(36 * r() ** 1.8), th = r() < 0.7 ? (r() - 0.5) * 2.1 : r() * 6.283, i = Math.round(n * Math.cos(th)), j = Math.round(n * Math.sin(th));
    if (i || j) W.push([i, j, r() * 6.283, 1 / Math.hypot(i, j) ** 0.75]);
  }
  const s = new Float32Array(N * N * 2), T = 2 * Math.PI / N, sn = new Float64Array(N), cs = new Float64Array(N);
  for (const [i, j, ph, A] of W) {
    const l = Math.hypot(i, j), gx = A * i / l, gy = A * j / l;
    for (let x = 0; x < N; x++) { sn[x] = Math.sin(T * i * x); cs[x] = Math.cos(T * i * x); }
    for (let y = 0, k = 0; y < N; y++) {
      const sy = Math.sin(T * j * y + ph), cy = Math.cos(T * j * y + ph);
      for (let x = 0; x < N; x++, k += 2) { const q = (cs[x] * cy - sn[x] * sy) * (1 + 0.35 * (sn[x] * cy + cs[x] * sy)); s[k] += gx * q; s[k + 1] += gy * q; }
    }
  }
  let m = 0; for (const v of s) m += v * v;
  m = Math.sqrt(m / s.length) * 3;
  // The noises: a gradient (±1, ±2) or (±2, ±1) at each lattice point, eased between.
  const noise = () => {
    const G = [], out = new Float32Array(N * N), per = N / CELLS;
    for (let k = 0; k < CELLS * CELLS; k++) { const h = Math.floor(r() * 8), u = h & 1 ? -1 : 1, v = h & 2 ? -2 : 2; G.push(h < 4 ? [u, v] : [v, u]); }
    const at = (cx, cy, fx, fy) => { const g = G[(cy % CELLS) * CELLS + cx % CELLS]; return g[0] * fx + g[1] * fy; };
    const ease = t => t * t * t * (t * (t * 6 - 15) + 10);
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const gx = x / per, gy = y / per, cx = Math.floor(gx), cy = Math.floor(gy), fx = gx - cx, fy = gy - cy, u = ease(fx), v = ease(fy);
      const p = at(cx, cy, fx, fy) * (1 - u) + at(cx + 1, cy, fx - 1, fy) * u, q = at(cx, cy + 1, fx, fy - 1) * (1 - u) + at(cx + 1, cy + 1, fx - 1, fy - 1) * u;
      out[y * N + x] = 0.6616 * (p * (1 - v) + q * v);
    }
    return out;
  };
  const b = noise(), c = noise(), d = new Uint8Array(N * N * 4), code = v => Math.round(127.5 + 127.5 * Math.max(-1, Math.min(1, v)));
  for (let k = 0; k < N * N; k++) { d[k * 4] = code(s[k * 2] / m); d[k * 4 + 1] = code(s[k * 2 + 1] / m); d[k * 4 + 2] = code(b[k]); d[k * 4 + 3] = code(c[k]); }
  const t = new THREE.DataTexture(d, N, N, THREE.RGBAFormat, THREE.UnsignedByteType);
  Object.assign(t, { wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping, magFilter: THREE.LinearFilter, minFilter: THREE.LinearMipmapLinearFilter, generateMipmaps: true, anisotropy: 4, needsUpdate: true });
  return t;
}
const node = () => texture(tex ||= make());

// TSL, all about −1 … 1. waves(uv): slope at uv, in tiles. noise2(q): two noises at q, in lattice cells; noise1(q): one of them.
export const waves = uv => node().sample(uv).xy.mul(2).sub(1);
export const noise2 = q => node().sample(q.div(CELLS)).zw.mul(2).sub(1);
export const noise1 = q => node().sample(q.div(CELLS)).z.mul(2).sub(1);
