// The street look: bounced light, photographed materials and livelier water over the whole CBD, seen from the street, on
// a computer with WebGPU (?oldlook leaves it out, to compare). LOOK is settled once, when the renderer has started and
// before any material is built. (It began on one South Brisbane block, hence the file's name.)
import { uniform } from "three/tsl";
import { params, quality, renderer, camera, isLite } from "../render/engine.js";

export let LOOK = false;
export function decideLook() { LOOK = !params.has("oldlook") && quality !== "low" && renderer.backend.isWebGPUBackend === true; return LOOK; }

// How much of it shows: all from the street, none from the map (130 m up) or at the lite level, where every branch on
// it is skipped.
export const uLook = uniform(0);
const ss = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
// Each frame: sets that, and says whether the camera is low enough that the light should be kept up to date (from
// 260 m, so it is ready by the end of a swoop down).
export function lookView() {
  const y = camera.position.y, on = !isLite();
  uLook.value = on ? 1 - ss(50, 130, y) : 0;
  return on && y < 260;
}
