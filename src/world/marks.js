// The map's three marks in one texture: Council's flood extent for the event picked (R), the unsure edge of the flood
// playing (G), another flood's furthest reach (B), and land (A, 0 on the river). extent.js, doubt.js and reach.js each
// own a channel and hand over a cell → 0/1 test whenever what they show changes. One texture because the ground's
// shader is at WebGPU's limit of 16 samplers. Each is blurred a little (a 1-2-1 tent) before upload, so its outline
// follows a smooth contour rather than the 5 m cell staircase.
import * as THREE from "three/webgpu";
import { texture, vec2 } from "three/tsl";
import { S, KIND } from "../sim/solver.js";

let tex = null, made = null;
const tests = [null, null, null];                 // R, G, B: cell → truthy, or null for nothing shown

export function setMark(ch, test) { tests[ch] = test; if (current()) { fill(ch); tex.needsUpdate = true; } }
const current = () => tex && S.floods && made === S.floods && tex.image.width === S.NX && tex.image.height === S.NY;

function fill(ch) {
  const { NX, NY } = S, d = tex.image.data, test = tests[ch], on = new Uint8Array(NX * NY);
  if (test) for (let c = 0; c < on.length; c++) on[c] = test(c) ? 1 : 0;
  for (let j = 0; j < NY; j++) for (let i = 0; i < NX; i++) {
    let s = 0, w = 0;
    if (test) for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
      const ii = i + di, jj = j + dj;
      if (ii < 0 || jj < 0 || ii >= NX || jj >= NY) continue;
      const k = (2 - Math.abs(di)) * (2 - Math.abs(dj));
      s += on[jj * NX + ii] * k; w += k;
    }
    d[(j * NX + i) * 4 + ch] = w ? Math.round(255 * s / w) : 0;
  }
}

function marksTexture() {
  if (tex && made === S.floods) return tex;
  tex?.dispose();
  made = S.floods;
  const ok = !!S.floods, n = ok ? S.NX * S.NY : 1;
  tex = new THREE.DataTexture(new Uint8Array(n * 4), ok ? S.NX : 1, ok ? S.NY : 1);
  tex.magFilter = tex.minFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  if (ok) {
    for (let c = 0; c < n; c++) tex.image.data[c * 4 + 3] = S.kind[c] === KIND.CHANNEL ? 0 : 255;
    for (const ch of [0, 1, 2]) fill(ch);
  }
  return tex;
}
// TSL: the marks at world position p.
export const marksAt = p => texture(marksTexture(), vec2(p.x.div(S.DX).add((S.NX - 1) / 2 + 0.5).div(S.NX), p.z.div(S.DX).add((S.NY - 1) / 2 + 0.5).div(S.NY)));
