// The Grand Arbour's bougainvillea close to: sprays of leaves and magenta bracts (leaves.js's cards) round the viewer, over the
// lumps southbank.js draws for the distance, which shrink away where the sprays are. Computers only.
// Which clump is where comes from southbank.js; how it breaks into sprays, and which flower, is made up here.
import * as THREE from "three/webgpu";
import { rng } from "./layout.js";
import { cardGeometry, leafMesh, leaves, packColour, packKind, STRIDE } from "./leaves.js";
import { sendFirst } from "../render/upload.js";

// Within NEAR metres, every second one past HALF, where the lumps are coming back under them (every spray to 92 m cost 0.36 ms a frame; southbank.js brings the lumps back from 22 to 40 m).
const NEAR = 48, HALF = 28, CAP = 4200, MOVE = 9;
const GREEN = ["#2f5223", "#3d6a2c", "#4c7335", "#587f3a"], BRACT = ["#a51e63", "#b82a73", "#c93a86", "#d4559a"];
let mesh = null, R = null, N = 0, last = null;

// clumps: [x, y, z, s, sy, turn], as southbank.js lays them: a flattened (sy small) or hanging (sy over 1) ball of radius s.
export function buildArbour(group, clumps) {
  last = null; N = 0; mesh = R = null; if (!clumps.length) return;
  // (Plain numbers into one array, each colour packed once: the city is waiting behind the loading card.)
  const r = rng(5107), c = new THREE.Color(), packed = (list, k) => list.map(h => packColour(c.set(h).multiplyScalar(k))), pinks = packed(BRACT, 1.15), greens = packed(GREEN, 1), kind = packKind(0);
  for (const q of clumps) N += q[4] > 1 ? 9 : 8;
  R = new Float32Array(N * STRIDE);
  let o = 0;
  for (const [x, y, z, s, sy] of clumps) {
    const fall = sy > 1, k = fall ? 9 : 8, size = Math.max(1, Math.round((s + 0.4) * 20)) * 1000 + Math.max(1, Math.round((s * sy + 0.35) * 20));
    for (let i = 0; i < k; i++) {
      // Spread over the clump: a roof's sprays lie flat over it, a fall's hang below one another and narrow to the tip.
      const u = (i + r() * 0.8) / k, a = i * 2.4 + r(), q = fall ? s * 0.42 * (1 - 0.6 * u) : Math.sqrt(u) * s * 0.86;
      const nx = Math.cos(a) * q, ny = fall ? s * sy * (0.75 - 1.75 * u) : (r() - 0.35) * s * sy * 0.9, nz = Math.sin(a) * q;
      const rad = fall ? 0.5 - 0.2 * u + r() * 0.12 : 0.52 + r() * 0.26, h = fall ? 0.42 : 0.3 + r() * 0.16;
      const pink = r() < (fall ? 0.62 : ny > 0 ? 0.62 : 0.3), list = pink ? pinks : greens, colour = list[(r() * list.length) | 0];
      R[o] = x + nx; R[o + 1] = y + ny; R[o + 2] = z + nz; R[o + 3] = r() * 6.28; R[o + 4] = rad; R[o + 5] = h; R[o + 6] = colour; R[o + 7] = kind;
      R[o + 8] = x; R[o + 9] = y; R[o + 10] = z; R[o + 11] = size; R[o + 12] = x + nx; R[o + 13] = y + ny - 0.3; R[o + 14] = z + nz; R[o + 15] = 10 + 0.4;
      o += STRIDE;
    }
  }
  mesh = leafMesh(cardGeometry(83, 16, 16, 0.52), leaves(), Math.min(N, CAP)); mesh.name = "arbour leaves";
  mesh.geometry.instanceCount = 1; mesh.visible = false; group.add(mesh);   // (one, so the warm-up has something to compile; seen only from near, so that is street level's, prepare.js)
}
// Once a frame: the sprays within reach, picked again when the viewer has moved.
export function updateArbour(eye) {
  if (!mesh || last && Math.hypot(eye.x - last.x, eye.z - last.z) < MOVE && Math.abs(eye.y - last.y) < 20) return;
  last = { x: eye.x, y: eye.y, z: eye.z };
  const D = mesh.userData.records, cap = D.array.length / STRIDE; let n = 0;
  if (eye.y < 140) for (let k = 0; k < N && n < cap; k++) { const o = k * STRIDE, d2 = (R[o] - eye.x) ** 2 + (R[o + 1] - eye.y) ** 2 + (R[o + 2] - eye.z) ** 2; if (d2 < NEAR * NEAR && (!(k & 1) || d2 < HALF * HALF)) { D.array.set(R.subarray(o, o + STRIDE), n * STRIDE); n++; } }
  mesh.geometry.instanceCount = n; mesh.visible = n > 0; if (n) sendFirst(D, n);
}
// For checks from the console.
export const arbourState = () => ({ sprays: mesh?.visible ? mesh.geometry.instanceCount : 0, of: N });
