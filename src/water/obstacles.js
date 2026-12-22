// Where a current meets something standing in it. The model's 5 m cells know the current in a street but not the posts, trunks
// and piers in its way, so water ran through them as if they weren't there. Here each one within about 25 m of the walker that
// stands in moving water is written into a small texture (which way and how far it is, how wide, how fast the water runs at it),
// and the walk water's shader draws what a current does there (pushNode):
//   ahead    the water banks up by v²/2g (1.3 cm at 0.5 m/s, 5 cm at 1 m/s) with a few short standing ripples in front of it
//   sides    two low ridges trailing back in a V
//   behind   a swaying, broken wake, with foam once the water runs at about 0.3 m/s
// The speed and direction are the model's own; the shapes are drawn by rule, not modelled. Where the water stands still, nothing.
// Trunks, posts and bollards, piers on land (the named bridges' own too), and cars that have come to rest; walls are left to the
// foam line along them.
import * as THREE from "three/webgpu";
import { texture, uniform, vec2, vec4, float, Fn, If, length, dot, exp, sin, cos, abs, max, min, sign, smoothstep, step, floor, time } from "three/tsl";
import { S } from "../sim/solver.js";
import { fieldTex } from "./field.js";
import { solidsNear } from "../camera/solids.js";
import { landPiers } from "../world/bridges.js";
import { handPiers } from "../world/signature/piers.js";
import { handPosts } from "../world/mainwalk/index.js";
import { obstacles } from "../world/props.js";
import { vehicles } from "../world/vehicles.js";

const N = 256, SPAN = 51.2, RES = SPAN / N, SLOW = 0.12;      // 20 cm texels; currents under SLOW m/s leave no mark
const data = new Uint16Array(N * N * 4), best = new Float32Array(N * N), half = THREE.DataUtils.toHalfFloat;
const uAt = uniform(new THREE.Vector2(1e6, 1e6));             // the square's corner, world x and z
let tex = null, near = [], piers = [], cx = Infinity, cz = Infinity, clock = 0, drawn = false;
export let standing = [];                                     // what stands in a current now: { x, z, r, v, ux, uz, y }, for the spray (wake.js)

function map() {
  if (tex) return tex;
  tex = new THREE.DataTexture(data, N, N, THREE.RGBAFormat, THREE.HalfFloatType);
  tex.magFilter = tex.minFilter = THREE.NearestFilter; tex.needsUpdate = true;
  return tex;
}

// TSL, at world xz `p` with the drawn flow's unit direction `dir`: vec4(slope x, slope z, foam 0–1, broken water 0–1).
export function pushNode(p, dir) {
  // Each texel is read whole and its offset carried on to this pixel: blended between texels, two neighbours' offsets passed
  // through nought half way and drew a thin wake of nothing along the line where they meet.
  const at = floor(p.sub(uAt).div(RES)).add(0.5).toVar(), q = texture(map(), at.div(N)).toVar();
  return Fn(() => {
    const out = vec4(0).toVar();
    If(q.w.greaterThan(0.05), () => {
      const d = q.xy.add(p.sub(uAt).sub(at.mul(RES))).toVar(), r = q.z.max(0.05).toVar(), v = q.w.toVar(), D = length(d).max(0.02).toVar(), rad = d.div(D).toVar();
      const across = vec2(dir.y.negate(), dir.x), x = dot(d, dir).toVar(), y = dot(d, across).toVar(), e = max(D.sub(r), 0).toVar();
      const on = smoothstep(SLOW, SLOW * 2.5, v), ahead = x.negate().div(D).clamp(0, 1).toVar(), w = r.mul(0.5).add(0.1);
      const bank = exp(e.div(w).negate()).mul(ahead).mul(v.mul(v).mul(0.051).div(w).min(0.3));
      const ripple = cos(e.mul(2 * Math.PI).div(max(0.12, v.mul(v).mul(0.64)))).mul(exp(e.div(v.mul(0.6).add(0.15)).negate())).mul(ahead).mul(v.mul(0.3));
      const back = max(x, 0).toVar(), arm = abs(y).sub(r).sub(back.mul(0.34)).div(back.mul(0.03).add(0.12)).toVar();
      const ridge = arm.mul(exp(arm.mul(arm).negate())).mul(exp(back.div(v.mul(4).add(0.8)).negate())).mul(step(r.negate(), x)).mul(v.mul(0.4));
      // (Its beat goes by the post's width alone: by the speed too, the wake jumped sideways each time the replay's current changed.)
      const sway = sin(back.mul(0.9).sub(time.mul(0.36)).div(r.add(0.1))).mul(r).mul(0.5).mul(smoothstep(0, 3, back.div(r)));
      const wake = smoothstep(0.35, 1.15, abs(y.sub(sway)).div(r.add(back.mul(0.09)).add(0.03))).oneMinus().mul(step(0, x)).mul(exp(back.div(r.mul(8).add(v.mul(4))).negate()));
      const L = r.mul(14).add(v.mul(6)).add(1), reach = smoothstep(L.mul(0.5), L.mul(0.95), x).oneMinus();   // (gone before the square stamp() fills ends)
      const collar = exp(e.div(0.1).negate()).mul(ahead.mul(0.7).add(0.3));
      out.assign(vec4(rad.mul(bank.add(ripple)).add(across.mul(sign(y)).mul(ridge)), max(wake.mul(0.8), collar.mul(0.4)).mul(smoothstep(0.15, 0.5, v)), wake).mul(on).mul(reach));
    });
    return out;
  })();
}

const flowAt = (x, z) => {
  const d = fieldTex.image.data, i = Math.round(x / S.DX + (S.NX - 1) / 2), j = Math.round(z / S.DX + (S.NY - 1) / 2);
  if (i < 0 || j < 0 || i >= S.NX || j >= S.NY) return null;
  const o = (j * S.NX + i) * 4;
  return d[o + 1] > 0.05 ? [d[o + 2], d[o + 3], d[o]] : null;
};
// A named bridge's pier, by its outline (flat [x, z, …]): anything from a slim column to a wall 18 m long.
const outline = r => {
  const n = r.length / 2, p = { x: 0, z: 0, r, far: 0 };
  for (let k = 0; k < n; k++) { p.x += r[2 * k] / n; p.z += r[2 * k + 1] / n; }
  for (let k = 0; k < n; k++) p.far = Math.max(p.far, Math.hypot(r[2 * k] - p.x, r[2 * k + 1] - p.z));
  return p;
};
// As the current meets it: round things (what the shader draws) at its nose and its tail, as wide as it stands across the flow,
// a wide face as several side by side.
const WIDE = 1.2;
function faces({ x, z, r }) {
  const f = flowAt(x, z), v = f ? Math.hypot(f[0], f[1]) : 0; if (v < SLOW) return [];
  const ux = f[0] / v, uz = f[1] / v; let s0 = 0, s1 = 0, n0 = 0, n1 = 0;
  for (let k = 0; k < r.length; k += 2) { const dx = r[k] - x, dz = r[k + 1] - z, s = dx * ux + dz * uz, n = dz * ux - dx * uz; s0 = Math.min(s0, s); s1 = Math.max(s1, s); n0 = Math.min(n0, n); n1 = Math.max(n1, n); }
  const w = (n1 - n0) / 2, R = Math.min(w, WIDE), many = Math.max(1, Math.round(w / R)), ends = s1 - s0 > 3 * R ? [s0 + R, s1 - R] : [(s0 + s1) / 2], out = [];
  for (const s of ends) for (let i = 0; i < many; i++) { const n = many > 1 ? n0 + R + (n1 - n0 - 2 * R) * i / (many - 1) : (n0 + n1) / 2; out.push([x + ux * s - uz * n, z + uz * s + ux * n, R]); }
  return out;
}
function stamp() {
  if (drawn) { data.fill(0); best.fill(0); }
  const x0 = uAt.value.x, z0 = uAt.value.y, was = drawn;
  standing = []; drawn = false;
  const cars = vehicles().filter(c => c.state !== 1 && !c.move && Math.hypot(c.x - cx, c.z - cz) < SPAN / 2).map(c => [c.x, c.z, 0.95]);
  for (const [x, z, r] of near.concat(piers.flatMap(faces), cars)) {
    const f = flowAt(x, z); if (!f) continue;
    const v = Math.min(2.5, Math.hypot(f[0], f[1])); if (v < SLOW) continue;
    const ux = f[0] / v, uz = f[1] / v, L = r * 14 + v * 6 + 1, R = r + 2 + v;
    standing.push({ x, z, r, v, ux, uz, y: f[2] });
    const a0 = Math.max(1, Math.floor((x - x0 - L) / RES)), a1 = Math.min(N - 2, Math.ceil((x - x0 + L) / RES)), b0 = Math.max(1, Math.floor((z - z0 - L) / RES)), b1 = Math.min(N - 2, Math.ceil((z - z0 + L) / RES));
    for (let b = b0; b <= b1; b++) for (let a = a0; a <= a1; a++) {
      const dx = x0 + (a + 0.5) * RES - x, dz = z0 + (b + 0.5) * RES - z, s = dx * ux + dz * uz, n = Math.abs(dz * ux - dx * uz);
      if (s < -R || n > R + Math.max(0, s) * 0.45) continue;
      const w = (s > 0 ? 1 - s / L : 1 + s / R) * (1 - n / (R + Math.max(0, s) * 0.45)) * v, k = b * N + a;
      if (w <= best[k]) continue;
      best[k] = w; data[k * 4] = half(dx); data[k * 4 + 1] = half(dz); data[k * 4 + 2] = half(r); data[k * 4 + 3] = half(v);
      drawn = true;
    }
  }
  if (drawn || was) map().needsUpdate = true;
}

// Each frame: at, the walker ({ x, z }), or null when not walking. Written again twice a second, as the current and the cars
// change, and when the walker has gone 8 m from its middle.
export function updateObstacles(at, dt) {
  if (!at || !tex || !fieldTex) { cx = Infinity; standing = []; return; }
  clock += dt;
  const moved = !(Math.hypot(at.x - cx, at.z - cz) < 8);
  if (!moved && clock < 0.5) return;
  clock = 0;
  if (moved) {
    cx = at.x; cz = at.z; uAt.value.set(cx - SPAN / 2, cz - SPAN / 2);
    // How wide each is at the water: a trunk's collision radius is its waist (0.05 m + 0.0085 × its height), and it is drawn wider
    // at its flared foot. Posts are 0.12 m or less, bins 0.3; anything wider than 0.45 is a low bush, which the water runs through, but
    // for the figs (far wider, with buttresses: their roots reach 2.4 times their foot, props.js) and the hand-made buildings' columns.
    const by = (x, z) => Math.hypot(x - cx, z - cz) < SPAN / 2;
    near = solidsNear(cx, cz, SPAN / 2).filter(d => d[3] < 0.45).map(([, x, z, r]) => [x, z, r > 0.125 && r < 0.29 ? r * 1.4 : r]);
    for (const [x, z, r, roots] of obstacles) if (roots && r < 0.45 && by(x, z)) near.push([x, z, roots / 2.4 * 1.1]);
    for (const [x, z, r] of handPosts) if (r >= 0.45 && by(x, z)) near.push([x, z, r]);
    for (const [x, z, , w] of landPiers) if (by(x, z)) near.push([x, z, w / 2]);
    piers = handPiers().map(outline).filter(p => Math.hypot(p.x - cx, p.z - cz) < SPAN / 2 + p.far);
  }
  stamp();
}
