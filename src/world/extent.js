// Brisbane City Council's mapped flood extent for one event, drawn over the ground and the water: an ink
// outline with a faint tint inside. The extents are per-cell bits in S.floods (1 = 2022, 2 = 2011,
// 4 = 1974; tools/cbd/build.mjs). They are lightly blurred before upload so the outline follows a smooth
// contour rather than the 5 m cell staircase. Both the ground and water materials call extentOverlay(), so
// the outline stays visible where the model has flooded the ground.
import * as THREE from "three/webgpu";
import { texture, uniform, vec2, dot, abs, smoothstep, fwidth, fract, mix, color } from "three/tsl";
import { S, KIND } from "../sim/solver.js";
import { doubtOverlay } from "./doubt.js";
import { reachOverlay } from "./reach.js";

export const uExtent = uniform(new THREE.Vector3(0, 0, 0));   // picks the event: (1,0,0) 2022, (0,1,0) 2011, (0,0,1) 1974
// 0 while walking: map marks (Council's outline, the unsure dots, another flood's reach) are for the map view;
// at eye level they were drawn across the street as a jagged dark line.
export const uMarks = uniform(1);
const BITS = [1, 2, 4], YEARS = [2022, 2011, 1974];
let tex = null, made = null;

export function showExtent(year) {
  const k = YEARS.indexOf(year);
  uExtent.value.set(k === 0 ? 1 : 0, k === 1 ? 1 : 0, k === 2 ? 1 : 0);
}

function extentTexture() {
  if (tex && made === S.floods) return tex;
  tex?.dispose();
  made = S.floods;
  const { NX, NY } = S, f = S.floods;
  if (!f) { tex = new THREE.DataTexture(new Uint8Array(4), 1, 1); tex.needsUpdate = true; return tex; }
  const d = new Uint8Array(NX * NY * 4);
  for (let j = 0; j < NY; j++) for (let i = 0; i < NX; i++) {
    for (let b = 0; b < 3; b++) {
      let s = 0, w = 0;
      for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
        const ii = i + di, jj = j + dj;
        if (ii < 0 || jj < 0 || ii >= NX || jj >= NY) continue;
        const k = (2 - Math.abs(di)) * (2 - Math.abs(dj));      // 1-2-1 tent
        s += (f[jj * NX + ii] & BITS[b] ? 1 : 0) * k; w += k;
      }
      d[(j * NX + i) * 4 + b] = Math.round(255 * s / w);
    }
    d[(j * NX + i) * 4 + 3] = S.kind[j * NX + i] === KIND.CHANNEL ? 0 : 255;   // land, for the hatching
  }
  tex = new THREE.DataTexture(d, NX, NY);
  tex.magFilter = tex.minFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

// Mix the overlay into a colour node at world position p. Returns { col, line } so a transparent material
// can also raise its opacity under the line.
export function extentOverlay(col, p) {
  const plain = col;
  col = doubtOverlay(col, p);                  // the unsure edge of the model's own flood, under Council's outline
  const rc = reachOverlay(col, p);             // another flood's furthest reach, also under it
  col = rc.col;
  const t = extentTexture();
  const uv = vec2(p.x.div(S.DX).add((S.NX - 1) / 2 + 0.5).div(S.NX), p.z.div(S.DX).add((S.NY - 1) / 2 + 0.5).div(S.NY));
  const tx = texture(t, uv), m = dot(tx.xyz, uExtent);
  // Outline about 3 px wide whatever the zoom, with a pale halo so it reads on asphalt and on water.
  const w = fwidth(m).add(0.002), d = abs(m.sub(0.5));
  const line = smoothstep(w.mul(0.9), w.mul(1.7), d).oneMinus();
  const halo = smoothstep(w.mul(1.7), w.mul(3.2), d).oneMinus().sub(line);
  // Inside, on land: diagonal hatching every 8 m, fading to a flat tint where it would alias.
  const inside = smoothstep(0.45, 0.55, m).mul(smoothstep(0.5, 0.9, tx.w));    // land only: the river is in every extent
  const u = p.x.add(p.z).div(8), fu = fwidth(u), tri = abs(fract(u).sub(0.5)).mul(2);
  const hatch = smoothstep(fu.mul(-2).add(0.82), fu.mul(2).add(0.82), tri).mul(smoothstep(0.12, 0.3, fu).oneMinus());
  const ink = color("#13242e");
  let out = mix(col, ink, inside.mul(hatch.mul(0.4).add(0.07)));
  out = mix(out, color("#fbfbf2"), halo.mul(0.55));
  out = mix(out, ink, line.mul(0.95));
  return { col: mix(plain, out, uMarks), line: line.add(halo.mul(0.55)).add(rc.line).min(1).mul(uMarks), inside: inside.mul(uMarks) };
}
