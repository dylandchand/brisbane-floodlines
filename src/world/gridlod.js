// The ground and the water are grids of vertices at twice the model's cells (2.5 m on the CBD): 1.34 M triangles
// each, drawn whole in every pass. Near the camera that detail shows; from afar it doesn't (the ground is bilinear
// between the 5 m cells, so the 2.5 m vertices in between are averages of their neighbours, and the water's surface
// is lifted from the same cells). So each grid is cut into chunks about 400 m square, drawn as meshes of their own
// that share the grid's vertex buffers and one index buffer, which holds two builds of every chunk:
//   fine     every 2.5 m vertex, as before;
//   coarse   every other vertex inside the chunk (a quarter of the triangles), with the chunk's edges kept at full
//            detail (the squares along them are fanned from their middle vertex), so a fine chunk beside a coarse
//            one meets it vertex for vertex and no crack opens between them.
// Each frame a chunk draws its fine build when the camera is within FINE metres of its box, else its coarse one
// (a draw range into the shared index: nothing is sent to the GPU). Chunks have their own bounds, so the camera and
// the sun's near map skip the ones they can't see. Every pass draws the build the camera chose.
import * as THREE from "three/webgpu";

export const FINE = 380;            // m from the camera to a chunk's box within which it is drawn in full
const TARGET = 150;                 // a chunk is about this many vertex steps across

// vx × vz vertices, row-major (index b·vx + a). height(k): the vertex's height, to choose which diagonal splits each
// coarse square (the one through the vertices closer to the middle vertex's height); null keeps one diagonal.
// Returns { index (Uint32Array), chunks: [{ a0, a1, b0, b1, fine: [start, count], coarse: [start, count] }] }.
export function gridChunks(vx, vz, height = null) {
  const qx = vx - 1, qz = vz - 1;                   // quads each way (even: twice the cells less one)
  const cut = q => { const n = Math.max(1, Math.round(q / TARGET)), s = Math.ceil(q / n / 2) * 2, out = []; for (let o = 0; o < q; o += s) out.push([o, Math.min(q, o + s)]); return out; };
  const xs = cut(qx), zs = cut(qz);
  const idx = [], chunks = [];
  const at = (a, b) => b * vx + a;
  for (const [b0, b1] of zs) for (const [a0, a1] of xs) {
    const fine = idx.length;
    for (let b = b0; b < b1; b++) for (let a = a0; a < a1; a++) {
      const p0 = at(a, b), p2 = p0 + vx;
      idx.push(p0, p2, p0 + 1, p0 + 1, p2, p2 + 1);
    }
    const coarse = idx.length;
    for (let b = b0; b < b1; b += 2) for (let a = a0; a < a1; a += 2) {
      const A = at(a, b), B = at(a + 2, b), C = at(a + 2, b + 2), D = at(a, b + 2), M = at(a + 1, b + 1);
      const left = a === a0, right = a + 2 === a1, top = b === b0, bottom = b + 2 === b1;
      if (!left && !right && !top && !bottom) {
        // The fine grid's winding: (a, b) → (a, b+1) → (a+1, b).
        if (height && Math.abs((height(A) + height(C)) / 2 - height(M)) < Math.abs((height(B) + height(D)) / 2 - height(M)))
          idx.push(A, D, C, A, C, B);
        else idx.push(A, D, B, B, D, C);
        continue;
      }
      // On the chunk's edge: the corners, and the midpoints of the sides that lie on the edge, in the same turning
      // sense, fanned from the middle vertex.
      const ring = [A];
      if (left) ring.push(at(a, b + 1));
      ring.push(D);
      if (bottom) ring.push(at(a + 1, b + 2));
      ring.push(C);
      if (right) ring.push(at(a + 2, b + 1));
      ring.push(B);
      if (top) ring.push(at(a + 1, b));
      for (let k = 0; k < ring.length; k++) idx.push(M, ring[k], ring[(k + 1) % ring.length]);
    }
    chunks.push({ a0, a1, b0, b1, fine: [fine, coarse - fine], coarse: [coarse, idx.length - coarse] });
  }
  return { index: Uint32Array.from(idx), chunks };
}

// The chunks as meshes: each its own geometry sharing `attrs` (name → attribute) and the one index, with a box from
// the vertex positions in it (y widened by yPad: [below, above]). Returns a Group of them; `mesh.userData.chunk` holds
// the chunk.
export function chunkMeshes(grid, vx, attrs, material, yPad = [0, 0]) {
  const index = new THREE.BufferAttribute(grid.index, 1), group = new THREE.Group();
  for (const c of grid.chunks) {
    const g = new THREE.BufferGeometry();
    for (const [n, a] of Object.entries(attrs)) g.setAttribute(n, a);
    g.setIndex(index);
    g.setDrawRange(...c.fine);
    const m = new THREE.Mesh(g, material);
    m.userData.chunk = c;
    group.add(m);
  }
  fitChunks(group, vx, yPad);
  return group;
}
// Bounds again (heights changed): x and z from the chunk's corner vertices, y from every vertex in it. The corners
// and the last heights are kept on the chunk, so a grid whose CPU copy was freed after upload (the water's, on phones:
// render/release.js) is fitted from them.
export function fitChunks(group, vx, yPad = [0, 0]) {
  for (const m of group.children) {
    const c = m.userData.chunk, p = m.geometry.attributes.position.array;
    let lo = Infinity, hi = -Infinity;
    if (p.length) {
      for (let b = c.b0; b <= c.b1; b++) for (let a = c.a0; a <= c.a1; a++) { const y = p[(b * vx + a) * 3 + 1]; if (y < lo) lo = y; if (y > hi) hi = y; }
      const k0 = (c.b0 * vx + c.a0) * 3, k1 = (c.b1 * vx + c.a1) * 3;
      c.xz = [p[k0], p[k0 + 2], p[k1], p[k1 + 2]]; c.y = [lo, hi];
    } else [lo, hi] = c.y;
    const box = new THREE.Box3().setFromPoints([new THREE.Vector3(c.xz[0], lo - yPad[0], c.xz[1]), new THREE.Vector3(c.xz[2], hi + yPad[1], c.xz[3])]);
    m.geometry.boundingBox = box;
    m.geometry.boundingSphere = box.getBoundingSphere(new THREE.Sphere());
    c.box = box;
  }
}
// Each frame: the fine build for chunks within FINE of the camera, the coarse one beyond. `fine` forces one build
// (true or false) for every chunk; null chooses by distance.
export function chooseChunks(group, p, fine = null) {
  if (!group) return;
  for (const m of group.children) {
    const c = m.userData.chunk, f = fine ?? c.box.distanceToPoint(p) < FINE, r = f ? c.fine : c.coarse;
    if (m.geometry.drawRange.start !== r[0]) m.geometry.setDrawRange(r[0], r[1]);
  }
}
