// The water field the GPU draws from: one RGBA float texel per model cell.
//   R  water surface height as drawn (ground + depth, metres, before exaggeration)
//   G  depth h from the model (metres)
//   B  velocity east (m/s)      A  velocity south (m/s)
// Dry cells next to water take the highest neighbouring wet surface, so the drawn surface runs on into the
// bank and meets the ground mesh at the true shoreline instead of ending in a ragged step. Dry cells away
// from water sit below the ground. The shader fades the surface out where interpolated depth reaches zero,
// so the run-on never shows water where the model has none.
import * as THREE from "three/webgpu";
import { textureLoad, ivec2, vec2, clamp, floor, min, mix, float } from "three/tsl";
import { S } from "../sim/solver.js";
import { flow } from "../sim/client.js";
import { groundCell } from "../world/layout.js";

const WET = 0.005;
export let fieldTex = null;
let eta = new Float32Array(0);

// The texture for this grid, made once per grid size, so materials built before the water (the city and
// ground read the water line from it) and the water itself share one.
export function fieldTexture() {
  if (fieldTex?.image.width === S.NX && fieldTex.image.height === S.NY) return fieldTex;
  fieldTex?.dispose();
  fieldTex = new THREE.DataTexture(new Float32Array(S.NX * S.NY * 4), S.NX, S.NY, THREE.RGBAFormat, THREE.FloatType);
  fieldTex.magFilter = fieldTex.minFilter = THREE.NearestFilter;
  return fieldTex;
}

export function buildField() {
  fieldTexture();
  eta = new Float32Array(S.NX * S.NY);
  updateField();
  return fieldTex;
}

// TSL: the water surface (m, before exaggeration) at world position p, bilinear over cells. Beside water it is
// the neighbouring water's level; well away from water it lies 1.5 m under the ground.
export function surfaceAt(p) {
  const tex = fieldTexture(), top = vec2(S.NX - 1, S.NY - 1), load = g => textureLoad(tex, ivec2(g)).x;
  const g = clamp(vec2(p.x.div(S.DX).add((S.NX - 1) / 2), p.z.div(S.DX).add((S.NY - 1) / 2)), vec2(0), top);
  const g0 = floor(g), f = g.sub(g0), g1 = min(g0.add(1), top);
  return mix(mix(load(g0), load(vec2(g1.x, g0.y)), f.x), mix(load(vec2(g0.x, g1.y)), load(g1), f.x), f.y);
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
