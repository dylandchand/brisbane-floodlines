// Water surface, phase 1: one vertex per model cell at ground + depth, coloured by the depth ramp (the
// legend's colours), on a glossy material that picks up the sky. Phase 2 replaces the shading with
// flow ripples, foam and absorption; the per-cell geometry stays the honest base.
import * as THREE from "three/webgpu";
import { S } from "../sim/solver.js";
import { W, cellX, cellZ, groundCell } from "../world/layout.js";

const RAMP = [[0, "#cfeaf3"], [0.3, "#8cc6e3"], [1, "#4a97cf"], [2, "#2161a8"], [3, "#0e3770"]].map(([d, c]) => [d, new THREE.Color(c)]);
let mesh, pos, col;
const tmp = new THREE.Color();

function ramp(d, out) {
  for (let n = 1; n < RAMP.length; n++) {
    if (d <= RAMP[n][0] || n === RAMP.length - 1) {
      const a = RAMP[n - 1], b = RAMP[n], t = Math.max(0, Math.min(1, (d - a[0]) / (b[0] - a[0])));
      return out.copy(a[1]).lerp(b[1], t);
    }
  }
}

export function buildWater(scene) {
  if (mesh) { scene.remove(mesh); mesh.geometry.dispose(); }
  const { NX, NY } = S, p = new Float32Array(NX * NY * 3), idx = [];
  for (let j = 0; j < NY; j++) for (let i = 0; i < NX; i++) { const o = (j * NX + i) * 3; p[o] = cellX(i); p[o + 2] = cellZ(j); }
  for (let j = 0; j < NY - 1; j++) for (let i = 0; i < NX - 1; i++) { const a = j * NX + i, b = a + 1, c = a + NX, d = c + 1; idx.push(a, c, b, b, c, d); }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(p, 3));
  g.setAttribute("color", new THREE.BufferAttribute(new Float32Array(NX * NY * 3), 3));
  g.setIndex(idx);
  mesh = new THREE.Mesh(g, new THREE.MeshPhysicalNodeMaterial({
    vertexColors: true, transparent: true, opacity: 0.84, roughness: 0.06, metalness: 0, clearcoat: 0.6, clearcoatRoughness: 0.08,
  }));
  mesh.receiveShadow = true;
  mesh.renderOrder = 2;
  pos = g.attributes.position; col = g.attributes.color;
  scene.add(mesh);
  updateWater();
}

export function updateWater() {
  const n = S.NX * S.NY, h = S.h, a = pos.array, c = col.array;
  for (let k = 0; k < n; k++) {
    const d = h[k], gr = groundCell(k);
    if (d > 0.02) { a[k * 3 + 1] = (gr + d) * W.vex; ramp(d, tmp); }
    else { a[k * 3 + 1] = (gr - 0.6) * W.vex; tmp.setRGB(0.8, 0.9, 0.95); }   // dry: tucked under the ground
    c[k * 3] = tmp.r; c[k * 3 + 1] = tmp.g; c[k * 3 + 2] = tmp.b;
  }
  pos.needsUpdate = true; col.needsUpdate = true;
  mesh.geometry.computeVertexNormals();
  mesh.geometry.computeBoundingSphere();
}

export const depthAt = c => S.h[c];
