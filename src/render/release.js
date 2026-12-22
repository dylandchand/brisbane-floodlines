// Phones (the low tier): the stored copy of geometry the GPU already holds, freed on the CPU side. three keeps every
// attribute's typed array after uploading it, so the big static meshes (the city, the ground and water grids, the
// bridges, the landmarks, South Bank) sat in memory twice: about 200 MB of the 430–490 MB of script memory the phone
// tier used on 18 Dec 2026, which is what gets a tab killed on iPhones.
//
// An attribute is freed only once its buffer exists on the GPU (WebGPU `buffer`, WebGL 2 `bufferGPU`), and its array
// is swapped for an empty one of the same type: drawing never reads it again, but a pipeline made later for the same
// geometry (a new material, a shadow pass, the warm-up's stand-ins) still reads the array's type for its vertex layout,
// and `count` (a plain property) keeps the draw sizes. Attributes named in `keep` stay (the city's and landmarks'
// colours, repainted when roofs get wet). Nothing that reads a freed array back may be used afterwards: phones pick by
// marching over the height grid (world/index.js) instead of raycasting these meshes, and bounds are worked out before
// freeing. Desktop keeps everything (registering is a no-op there).
import { renderer, quality, params } from "./engine.js";
import { boot } from "./boot.js";

const queue = [];
let timer = 0, freed = 0;

// geometry: a BufferGeometry (or several sharing attributes: each is checked once). keep: attribute names to leave.
export function releaseLater(geometry, keep = []) {
  if (quality !== "low" || !geometry || params.has("norelease")) return;   // ?norelease: keep the copies, to compare
  if (!geometry.boundingSphere) geometry.computeBoundingSphere();
  if (!geometry.boundingBox) geometry.computeBoundingBox();
  const e = { g: geometry, keep: new Set(keep), gone: false };
  geometry.addEventListener("dispose", () => { e.gone = true; });   // a world rebuild: nothing left to free
  queue.push(e);
  if (!timer) timer = setInterval(sweep, 1000);
}

// Attributes no shader on the phone tier reads (the shopfronts' and streets' own, which only the full facade draws: 24 MB on 22 Dec
// 2026) are never uploaded, so they waited here for good. Once the city is on show and UNREAD s after the mesh's positions went up,
// they go too: by then its one facade, and its shadow, have been drawn.
const UNREAD = 10;
const done = new WeakSet();
// Looked up with has() first: get() makes an empty entry, and the WebGL backend then takes the attribute as created
// and never uploads it.
function uploaded(a) {
  const be = renderer.backend, b = be.getBufferAttribute ? be.getBufferAttribute(a) : a;
  if (!be.has(b)) return false;
  const d = be.get(b);
  return !!(d.buffer || d.bufferGPU);
}
// True once the attribute holds no CPU copy worth freeing (freed now or before, empty, or interleaved: left as is).
function free(a) {
  if (done.has(a) || a.isInterleavedBufferAttribute || !a.array?.length) return true;
  if (!uploaded(a)) return false;
  drop(a);
  return true;
}
function drop(a) {
  freed += a.array.byteLength;
  a.array = new a.array.constructor(0);
  done.add(a);
}
// Once a second: free what has been uploaded; an entry leaves the queue once all of it is freed, or its geometry is
// disposed of (a world rebuild).
function sweep() {
  for (let k = queue.length - 1; k >= 0; k--) {
    const { g, keep, gone } = queue[k];
    let all = true;
    if (gone) { queue.splice(k, 1); continue; }
    if (boot.done && !queue[k].up && g.attributes.position && done.has(g.attributes.position)) queue[k].up = performance.now();
    const unread = queue[k].up && performance.now() - queue[k].up > UNREAD * 1000;
    for (const [n, a] of Object.entries(g.attributes)) if (!keep.has(n) && !free(a)) { if (unread) drop(a); else all = false; }
    if (g.index && !free(g.index)) all = false;
    if (all) queue.splice(k, 1);
  }
  if (!queue.length) { clearInterval(timer); timer = 0; }
}
// For console checks: MB freed so far, entries still waiting.
export const releaseState = () => ({ freedMB: +(freed / 1e6).toFixed(1), waiting: queue.length });
if (import.meta.env?.DEV) window.__release = releaseState;
