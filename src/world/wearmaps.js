// Where the street is worn: which lane a point on the road is in (wheel tracks, oil, seams, patches), and how far a building's
// wall is (the grime along its foot). Computers only. The ground's shader is at the limit of 16 textures, so these go in the
// fourth channel, unused until then, of the street map it already reads (streets.webp), filled in by a worker (wear-worker.js)
// once the map has opened: nothing waits for it, no shader is rebuilt, and until it lands the ground is drawn without them.
import * as THREE from "three/webgpu";
import { quality } from "../render/engine.js";
import { boot } from "../render/boot.js";

let input = null, state = 0;                      // 0 not asked for, 1 on its way, 2 in
let made = null;
const nodes = [];                                 // the ground's materials' texture nodes, waiting for it

// From streets.js, as it lays the streets: the roads and the buildings' outlines (local metres).
export function wearInput(roads, buildings, width) {
  input = { width, roads: roads.map(r => ({ p: r.p, c: r.c, l: r.l, k: r.k || r.w, t: r.t ?? r.w + Math.max(0, r.l - 2) * 3 })), rings: (buildings || []).filter(b => !(b.mh > 1)).flatMap(b => b.rings) };
}
// A ground material's texture node, to be handed the filled map when it comes.
export function wearNodes(node) { if (made) node.value = made; else nodes.push(node); }
// (The plain map's copy on the graphics card, 22 MB, is let go: nothing else reads it. It is sent again if it is ever wanted.)
const give = node => { const old = node.value; node.value = made; old.dispose(); };

// Asked for each time the kerbs near the viewer are looked at (kerb.js); starts once, after the opening.
export function wantWear() {
  if (state || !input || !boot.done || quality === "low") return;
  state = 1;
  const w = new Worker(new URL("./wear-worker.js", import.meta.url), { type: "module" });
  const end = why => { if (why) console.warn("street wear not made:", why); w.terminate(); };
  w.onerror = e => end(e.message || "worker");
  w.onmessage = ({ data }) => {
    if (data.error) return end(data.error);
    made = Object.assign(new THREE.DataTexture(data.d, data.w, data.h, THREE.RGBAFormat, THREE.UnsignedByteType), { magFilter: THREE.LinearFilter, minFilter: THREE.LinearMipmapLinearFilter,
      generateMipmaps: true, anisotropy: 8, wrapS: THREE.ClampToEdgeWrapping, wrapT: THREE.ClampToEdgeWrapping, colorSpace: THREE.NoColorSpace, needsUpdate: true });
    state = 2;
    for (const n of nodes.splice(0)) give(n);
    end();
  };
  w.postMessage({ url: new URL(`${import.meta.env.BASE_URL}data/cbd/streets.webp`, document.baseURI).href, ...input });
  input = null;
}
