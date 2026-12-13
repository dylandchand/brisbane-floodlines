// Another flood's furthest reach, set beside the one playing: where that flood's recording ever stood over 5 cm
// (spots.bin, its deepest water per cell), drawn as a purple line with a faint tint on the land inside. It is
// the whole flood at its worst, so it doesn't change as the flood playing moves on. The river counts as inside,
// so the line traces the flood's landward edge and not the riverbank. extentOverlay (extent.js) calls
// reachOverlay before Council's outline, so every ground and water material carries it, under the ink line.
import * as THREE from "three/webgpu";
import { texture, uniform, vec2, abs, smoothstep, fwidth, mix, color } from "three/tsl";
import { S, KIND } from "../sim/solver.js";

const WET = 0.05;                                 // m: wet, as the scores and spots.bin count it
export const REACH_COLOUR = "#6b3fa0";
export const uReach = uniform(0);                 // 1 while a reach is shown
let tex = null, made = null, mask = null;         // mask: Uint8Array(N), 1 inside the reach shown (river included)
let shown = "";

// peak: Uint8 depth codes per cell (spots.js) for the flood to show, or null to hide; depth(code) gives metres;
// key names it ("2011").
export function setReach(peak, depth, key = "") {
  mask = null;
  if (peak && peak.length === S.NX * S.NY) {
    mask = new Uint8Array(peak.length);
    for (let c = 0; c < mask.length; c++) mask[c] = S.kind[c] === KIND.CHANNEL || depth(peak[c]) >= WET ? 1 : 0;
  }
  uReach.value = mask ? 1 : 0;
  shown = mask ? key : "";
  fill();
}
// The flood whose reach is shown ("2011"), or "".
export const reachKey = () => shown;

// Is cell c (land) inside the reach shown?
export const inReach = c => !!mask?.[c] && S.kind[c] !== KIND.CHANNEL;

function fill() {
  if (!tex || tex.image.width !== S.NX || tex.image.height !== S.NY) return;
  const { NX, NY } = S, d = tex.image.data;
  d.fill(0);
  for (let j = 0; j < NY; j++) for (let i = 0; i < NX; i++) {
    const c = j * NX + i;
    d[c * 4 + 1] = S.kind[c] === KIND.CHANNEL ? 0 : 255;            // land, for the tint
    if (!mask) continue;
    let s = 0, w = 0;
    for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
      const ii = i + di, jj = j + dj;
      if (ii < 0 || jj < 0 || ii >= NX || jj >= NY) continue;
      const k = (2 - Math.abs(di)) * (2 - Math.abs(dj));            // 1-2-1 tent, as Council's outline
      s += mask[jj * NX + ii] * k; w += k;
    }
    d[c * 4] = Math.round(255 * s / w);
  }
  tex.needsUpdate = true;
}

function reachTexture() {
  if (tex && made === S.floods) return tex;
  tex?.dispose();
  made = S.floods;
  const ok = !!S.floods, n = ok ? S.NX * S.NY : 1;
  tex = new THREE.DataTexture(new Uint8Array(n * 4), ok ? S.NX : 1, ok ? S.NY : 1);
  tex.magFilter = tex.minFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  fill();
  return tex;
}

// Mix the reach into a colour node at world position p: { col, line } (line, for a see-through material's opacity).
export function reachOverlay(col, p) {
  const t = reachTexture();
  const uv = vec2(p.x.div(S.DX).add((S.NX - 1) / 2 + 0.5).div(S.NX), p.z.div(S.DX).add((S.NY - 1) / 2 + 0.5).div(S.NY));
  const tx = texture(t, uv), m = tx.x;
  // A line about 3 px wide whatever the zoom, with a pale halo, as Council's outline but purple.
  const w = fwidth(m).add(0.002), d = abs(m.sub(0.5));
  const line = smoothstep(w.mul(0.9), w.mul(1.7), d).oneMinus().mul(uReach);
  const halo = smoothstep(w.mul(1.7), w.mul(3.2), d).oneMinus().mul(uReach).sub(line).max(0);
  const inside = smoothstep(0.45, 0.55, m).mul(smoothstep(0.5, 0.9, tx.y)).mul(uReach);
  const ink = color(REACH_COLOUR);
  let out = mix(col, ink, inside.mul(0.1));
  out = mix(out, color("#fbfbf2"), halo.mul(0.5));
  out = mix(out, ink, line.mul(0.95));
  return { col: out, line: line.add(halo.mul(0.5)) };
}
