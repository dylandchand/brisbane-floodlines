// Drawing less from afar, once a frame before it is drawn (engine.js beforeRender), from the camera's position:
//   - the ground's and water's chunks: fine near the camera, coarse beyond (gridlod.js; hooked in by world/index.js);
//   - objects that can't be seen past a distance are hidden there (hideBeyond), in every pass:
//     small street things (SMALL): benches, bins, posts, lamp poles, wheels.
// Hiding is by `visible`, so only objects nothing else shows and hides are registered here.
import * as THREE from "three/webgpu";
import { beforeRender, camera } from "../render/engine.js";

const far = [], lods = [];
// Small street things (benches, bins, posts, lamp poles, wheels) go once the camera is this far from all of them:
// from there a bench is two or three pixels and a pole a fraction of one.
export const SMALL = 980;
let held = false;

// obj is hidden while the camera is over `dist` metres from its box (its geometry's, or an instanced mesh's
// instances'; computed now, so for objects that don't move).
export function hideBeyond(obj, dist) {
  const g = obj.geometry;
  if (obj.isInstancedMesh) { if (!obj.boundingBox) obj.computeBoundingBox(); }
  else if (!g.boundingBox) g.computeBoundingBox();
  obj.updateMatrixWorld(true);
  const box = (obj.isInstancedMesh ? obj.boundingBox : g.boundingBox).clone().applyMatrix4(obj.matrixWorld);
  far.push({ obj, dist, box });
}
// Objects built again (a world rebuild) are dropped from the list by their builder.
export function forgetFar(pred) { for (let k = far.length - 1; k >= 0; k--) if (pred(far[k].obj)) far.splice(k, 1); }
// fn(p) each frame with the camera's position (the grids' chunk choice).
export const onFar = fn => lods.push(fn);
// The shader warm-up shows everything and draws everything at full detail while it works.
export function holdFar(on) {
  held = on;
  if (on) for (const f of lods) f(camera.position, true);
}

beforeRender.push(() => {
  if (held) return;
  const p = camera.position;
  for (const f of lods) f(p, null);
  for (const e of far) e.obj.visible = e.box.distanceToPoint(p) < e.dist;
});
// For console checks: how many registered objects are shown now.
export const farState = () => ({ registered: far.length, shown: far.filter(e => e.obj.visible).length });
// The app's own copy, for console checks in dev (a module imported from the console can be a second copy).
if (import.meta.env?.DEV) window.__far = { holdFar, farState, list: far };
