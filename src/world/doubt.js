// The unsure edge: land that floods in some of the uncertainty runs and stays dry in others (tools/cbd/spread.mjs,
// ranges.bin: per flood the lowest and highest deepest water per cell over the runs). Drawn as orange dots over
// the ground and the water for the recording playing, when the switch is on; 2022 and 2011 only (1974 and the
// what-ifs weren't re-run). It is the reach over the whole flood, so it doesn't change as the flood plays.
// extentOverlay (extent.js) calls doubtOverlay, so every ground and water material carries it.
import * as THREE from "three/webgpu";
import { texture, uniform, vec2, dot, abs, smoothstep, fwidth, fract, mix, color, length } from "three/tsl";
import { S, KIND } from "../sim/solver.js";

const KEYS = ["2022", "2011"];
const WET = 0.05;                                 // m: wet, as the scores and spots.bin count it
export const uDoubt = uniform(new THREE.Vector2(0, 0));   // picks the flood: (1,0) 2022, (0,1) 2011
let tex = null, made = null, fringe = null;       // fringe: per key, Uint8Array(N) of 1 on unsure land

// lo, hi: Uint8 depth codes per cell; depth(code) turns one into metres.
export function setDoubt(list, depth) {
  fringe = {};
  for (const r of list || []) {
    if (!KEYS.includes(r.key)) continue;
    const f = new Uint8Array(r.lo.length);
    for (let c = 0; c < f.length; c++)
      f[c] = depth(r.lo[c]) < WET && depth(r.hi[c]) >= WET && S.kind[c] !== KIND.CHANNEL ? 1 : 0;
    fringe[r.key] = f;
  }
  fill();
}

// Show the band for recording `key` ("2022", "2011"; anything else hides it).
export function showDoubt(key) {
  const k = KEYS.indexOf(key);
  uDoubt.value.set(k === 0 ? 1 : 0, k === 1 ? 1 : 0);
}

// Is cell c on the unsure edge of flood `key`?
export const unsureAt = (key, c) => !!fringe?.[key]?.[c];

function fill() {
  if (!tex || tex.image.width !== S.NX || tex.image.height !== S.NY) return;
  const { NX, NY } = S, d = tex.image.data;
  d.fill(0);
  KEYS.forEach((key, b) => {
    const f = fringe?.[key]; if (!f || f.length !== NX * NY) return;
    for (let j = 0; j < NY; j++) for (let i = 0; i < NX; i++) {
      let s = 0, w = 0;
      for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
        const ii = i + di, jj = j + dj;
        if (ii < 0 || jj < 0 || ii >= NX || jj >= NY) continue;
        const k = (2 - Math.abs(di)) * (2 - Math.abs(dj));    // 1-2-1 tent, as the extent outline
        s += f[jj * NX + ii] * k; w += k;
      }
      d[(j * NX + i) * 4 + b] = Math.round(255 * s / w);
    }
  });
  tex.needsUpdate = true;
}

function doubtTexture() {
  if (tex && made === S.floods) return tex;
  tex?.dispose();
  made = S.floods;
  const n = S.floods ? S.NX * S.NY : 1;
  tex = new THREE.DataTexture(new Uint8Array(n * 4), S.floods ? S.NX : 1, S.floods ? S.NY : 1);
  tex.magFilter = tex.minFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  fill();
  return tex;
}

// Dots 3 m across every 9 m on the unsure land; from afar, where they would alias, an even orange tint.
export function doubtOverlay(col, p) {
  const t = doubtTexture();
  const uv = vec2(p.x.div(S.DX).add((S.NX - 1) / 2 + 0.5).div(S.NX), p.z.div(S.DX).add((S.NY - 1) / 2 + 0.5).div(S.NY));
  const m = dot(texture(t, uv).xy, uDoubt);
  const inside = smoothstep(0.3, 0.55, m);
  const g = p.xz.div(9), fg = fwidth(g.x).max(fwidth(g.y));
  const r = length(fract(g).sub(0.5)), far = smoothstep(0.12, 0.3, fg);
  const dotm = smoothstep(fg.mul(-1).add(0.17), fg.add(0.17), r).oneMinus().mul(far.oneMinus());   // falling edge as oneMinus: WGSL smoothstep needs lo < hi
  return mix(col, color("#e07b12"), inside.mul(dotm.mul(0.85).add(far.mul(0.45)).add(0.1)));
}
