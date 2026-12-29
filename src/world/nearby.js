// Drawing what is near instead of the whole tile (called by world/index.js as the city is built). Two kinds of mesh span the tile and
// were drawn whole in every pass (the view, both shadow maps, the water's mirror, each face of the glass's reflections), wherever the
// visitor stood:
//   inBlocks    big merged meshes (the buildings, the bridges), cut into blocks 400 m square that share the mesh's own vertex
//               buffers and one index buffer, so each pass skips the blocks it can't see. The whole mesh stays out of the scene, for
//               picking; a block always draws with the whole mesh's material, whatever city.js sets on it.
//   keepNear    street things standing still, thousands to a mesh (posts, plates, benches, planters, lamp poles): only those within
//               reach of the camera are drawn, from a full list kept aside. The reach is NEAR m at eye level, where a post at that
//               distance is a third of a pixel wide and usually behind a building, growing to farview.js's SMALL from the map.
// Desktops only: phones keep one city mesh, since a second index would cost them 10 MB. ?opening=old draws everything as before.
import * as THREE from "three/webgpu";
import { quality, OLD_OPENING, params } from "../render/engine.js";
import { sendFirst, sendRange } from "../render/upload.js";
import { onFar, SMALL } from "./farview.js";

const BLOCK = 400, NEAR = 420, STEP = 40;
export const nearOn = () => quality !== "low" && !OLD_OPENING && !params.has("nonear");

// ---- Merged meshes in blocks ----
export function inBlocks(scene, mesh) {
  if (!nearOn() || !mesh || mesh.parent !== scene || mesh.geometry.index) return null;
  const p = mesh.geometry.attributes.position.array, n = (p.length / 9) | 0, keys = new Map(), of = new Uint16Array(n);
  const count = [];
  for (let t = 0; t < n; t++) {
    const k = t * 9, key = Math.floor((p[k] + p[k + 3] + p[k + 6]) / 3 / BLOCK) * 4096 + Math.floor((p[k + 2] + p[k + 5] + p[k + 8]) / 3 / BLOCK);
    let b = keys.get(key);
    if (b === undefined) { keys.set(key, b = count.length); count.push(0); }
    of[t] = b; count[b]++;
  }
  const start = []; let at = 0;
  for (const c of count) { start.push(at); at += c; }
  const index = new Uint32Array(n * 3), fill = start.slice(), boxes = count.map(() => new THREE.Box3()), v = new THREE.Vector3();
  for (let t = 0; t < n; t++) {
    const b = of[t], o = fill[b]++ * 3;
    for (let k = 0; k < 3; k++) { index[o + k] = t * 3 + k; boxes[b].expandByPoint(v.fromArray(p, (t * 3 + k) * 3)); }
  }
  const attr = new THREE.BufferAttribute(index, 1), group = new THREE.Group();
  group.name = mesh.name;
  count.forEach((c, b) => {
    const g = new THREE.BufferGeometry();
    for (const [name, a] of Object.entries(mesh.geometry.attributes)) g.setAttribute(name, a);
    g.setIndex(attr); g.setDrawRange(start[b] * 3, c * 3);
    g.boundingBox = boxes[b]; g.boundingSphere = boxes[b].getBoundingSphere(new THREE.Sphere());
    const m = new THREE.Mesh(g, mesh.material);
    Object.defineProperty(m, "material", { get: () => mesh.material, set: x => { mesh.material = x; } });
    Object.assign(m, { name: mesh.name, castShadow: mesh.castShadow, receiveShadow: mesh.receiveShadow, renderOrder: mesh.renderOrder });
    m.userData.block = b;
    group.add(m);
  });
  mesh.updateMatrixWorld(true);
  scene.remove(mesh); scene.add(group);
  // Built again (a new world, the height slider): the builder throws the whole mesh away, and its blocks go with it.
  mesh.geometry.addEventListener("dispose", () => { scene.remove(group); for (const m of group.children) m.geometry.dispose(); });
  return group;
}

// ---- Street things near the camera ----
const kept = [];
const owns = o => { let q = o; while (q) { if (q.userData?.part) return q.userData.part; q = q.parent; } return ""; };
// Still things only: whoever moves, recolours or refills their instances (vehicles, people, trees, closures, signal lamps, whose
// colours are set by number each change) keeps them, and those are told apart by not filling their mesh,
// or by being unlit and coloured.
const still = o => o.isInstancedMesh && o.count === o.instanceMatrix.count && o.count >= 60 && !/^vehicles|^people/.test(o.name)
  && !(o.instanceColor && o.material.isMeshBasicNodeMaterial)
  // Only what farview.js already drops as too small from afar (userData.far), and the signals and signs, which go beyond 700 m:
  // awnings and lamp heads, which show or glow from much farther, stay.
  && ["streets", "street life", "trees"].includes(owns(o)) && (o.userData.far || owns(o) === "street life");

// Per-instance data a material reads by itself (instancedBufferAttribute: a sign's place in the lettering atlas) isn't on the
// geometry, so look for it in the material's nodes. Left out, every sign near the camera carried another sign's words.
function inMaterial(material) {
  const found = new Set();
  for (const k in material) if (/Node$/.test(k) && material[k]?.isNode) material[k].traverse(n => { if (n.value?.isInstancedBufferAttribute) found.add(n.value); });
  return [...found];
}

export function keepNear(scene) {
  kept.length = 0;
  if (!nearOn()) return;
  const shared = new Map(), found = [], reads = new Map();
  scene.traverse(o => { if (o.isInstancedMesh) { shared.set(o.geometry, (shared.get(o.geometry) || 0) + 1); if (still(o)) found.push(o); } });
  for (const m of found) {
    const own = Object.values(m.geometry.attributes).filter(a => a.isInstancedBufferAttribute);
    if (own.length && shared.get(m.geometry) > 1) continue;
    if (!m.boundingBox) m.computeBoundingBox();
    const s = m.boundingBox.getSize(new THREE.Vector3());
    if (Math.max(s.x, s.z) < 500) continue;
    if (!reads.has(m.material)) reads.set(m.material, inMaterial(m.material));   // (after the size: walking a material's nodes takes up to 20 ms)
    const read = reads.get(m.material);
    if (read.some(a => a.count !== m.count) || (read.length && found.some(o => o !== m && o.material === m.material))) continue;   // shared between meshes: leave it whole
    own.push(...read);
    if (!m.boundingSphere) m.computeBoundingSphere();                       // culled by all of them, whichever are drawn
    const parts = [m.instanceMatrix, m.instanceColor, ...own].filter(Boolean).map(a => ({ a, w: a.itemSize, all: a.array.slice() }));
    kept.push({ m, n: m.count, parts, at: null, r: 0 });
  }
}

function choose(e, p, r, all) {
  const { m, n, parts } = e, src = parts[0].all, r2 = r * r;
  let k = 0;
  for (let i = 0; i < n; i++) {
    const o = i * 16;
    if (!all && (src[o + 12] - p.x) ** 2 + (src[o + 13] - p.y) ** 2 + (src[o + 14] - p.z) ** 2 > r2) continue;
    for (const { a, w, all: from } of parts) { const A = a.array, d = k * w, s = i * w; for (let j = 0; j < w; j++) A[d + j] = from[s + j]; }
    k++;
  }
  m.count = k;
  for (const { a } of parts) sendFirst(a, k);
}
// A few meshes a frame once the camera has moved STEP metres (all at once for the shader warm-up and after a jump).
onFar((p, all) => {
  if (!kept.length) return;
  const up = Math.min(1, Math.max(0, (p.y - 40) / 160)), r = NEAR + (SMALL - NEAR) * up;
  let todo = 6;
  for (const e of kept) {
    if (e.m.instanceMatrix.array.length !== e.parts[0].all.length) continue;
    const far = e.at ? e.at.distanceTo(p) + Math.abs(e.r - r) : Infinity;
    if (all ? e.r === Infinity : e.r !== Infinity && far < STEP) continue;
    if (!all && far < 200 && --todo < 0) break;
    choose(e, p, r + STEP, all);
    (e.at ||= new THREE.Vector3()).copy(p); e.r = all ? Infinity : r;
  }
});
// One instance of such a mesh put somewhere else (afloat.js): in the full list too, so it isn't put back when the camera moves on.
export function moveOne(m, i, matrix) {
  const e = kept.find(e => e.m === m);
  if (e) { matrix.toArray(e.parts[0].all, i * 16); e.at = null; return; }
  m.setMatrixAt(i, matrix); sendRange(m.instanceMatrix, i, i);
}
if (import.meta.env?.DEV) window.__nearby = () => kept.map(e => [e.m.name, e.n, e.m.count]);
