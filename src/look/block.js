// The street look: one block of South Brisbane drawn with bounced light, photographed materials and livelier water, seen
// from the street (on a computer with WebGPU; ?oldlook leaves it out, to compare). The rest of the city is drawn as
// before. LOOK is settled once, when the renderer has started and before any material is built.
import { smoothstep, positionWorld, uniform } from "three/tsl";
import { params, quality, renderer, camera } from "../render/engine.js";

export let LOOK = false;
export function decideLook() { LOOK = !params.has("oldlook") && quality !== "low" && renderer.backend.isWebGPUBackend === true; return LOOK; }

export const BOX = { x0: -990, x1: -742, z0: 56, z1: 372, y1: 42 };   // world metres
const EDGE = 14;
// How much of it shows: all from the street, none from the map (one block lit differently read as a patch from above).
const uView = uniform(0);
const ss = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
// Each frame: sets that, and says whether the camera is near enough that the light should be kept up to date.
export function blockView() {
  const p = camera.position;
  uView.value = 1 - ss(50, 130, p.y);
  return p.y < 260 && Math.hypot(p.x - (BOX.x0 + BOX.x1) / 2, p.z - (BOX.z0 + BOX.z1) / 2) < 700;
}
// 1 in the block, easing to 0 over its last 14 m and above its top.
export const inBlock = (p = positionWorld) => smoothstep(BOX.x0, BOX.x0 + EDGE, p.x).mul(smoothstep(BOX.x1 - EDGE, BOX.x1, p.x).oneMinus())
  .mul(smoothstep(BOX.z0, BOX.z0 + EDGE, p.z)).mul(smoothstep(BOX.z1 - EDGE, BOX.z1, p.z).oneMinus()).mul(smoothstep(BOX.y1 - 10, BOX.y1, p.y).oneMinus()).mul(uView);
