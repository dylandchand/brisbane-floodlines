// The water field the GPU draws from: one RGBA float texel per model cell.
//   R  water surface height as drawn (ground + depth, metres, before exaggeration)
//   G  depth h from the model (metres)
//   B  velocity east (m/s)      A  velocity south (m/s)
// Dry cells next to water take the highest neighbouring wet surface, so the drawn surface runs on into the
// bank and meets the ground mesh at the true shoreline instead of ending in a ragged step. Dry cells away
// from water sit below the ground. The shader fades the surface out where interpolated depth reaches zero,
// so the run-on never shows water where the model has none.
import * as THREE from "three/webgpu";
import { S } from "../sim/solver.js";
import { flow } from "../sim/client.js";
import { groundCell } from "../world/layout.js";

const WET = 0.005;
export let fieldTex = null;
let eta = new Float32Array(0);

export function buildField() {
  const n = S.NX * S.NY;
  fieldTex?.dispose();
  fieldTex = new THREE.DataTexture(new Float32Array(n * 4), S.NX, S.NY, THREE.RGBAFormat, THREE.FloatType);
  fieldTex.magFilter = fieldTex.minFilter = THREE.NearestFilter;
  eta = new Float32Array(n);
  updateField();
  return fieldTex;
}

export function updateField() {
  const { NX, NY, h } = S, n = NX * NY, d = fieldTex.image.data;
  const vel = flow.vel.length === n * 2 ? flow.vel : null;
  for (let c = 0; c < n; c++) eta[c] = h[c] > WET ? groundCell(c) + h[c] : NaN;
  for (let j = 0; j < NY; j++) for (let i = 0; i < NX; i++) {
    const c = j * NX + i, o = c * 4;
    let e = eta[c];
    if (e !== e) {                                   // dry: borrow the highest wet neighbour, else hide
      let best = -Infinity;
      for (let dj = -1; dj <= 1; dj++) {
        const jj = j + dj; if (jj < 0 || jj >= NY) continue;
        for (let di = -1; di <= 1; di++) {
          const ii = i + di; if (ii < 0 || ii >= NX) continue;
          const v = eta[jj * NX + ii]; if (v > best) best = v;
        }
      }
      e = best > -Infinity ? best : groundCell(c) - 1.5;
    }
    d[o] = e; d[o + 1] = h[c];
    d[o + 2] = vel ? vel[c * 2] : 0; d[o + 3] = vel ? vel[c * 2 + 1] : 0;
  }
  fieldTex.needsUpdate = true;
}
