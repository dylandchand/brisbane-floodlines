// The stormwater network as drawn (CBD only), from the mirror S.drains (src/sim/drains.js); never writes it.
//   pipes     2.5 px lines (three's wide lines; plain WebGPU lines are 1 px) along Council's pipe routes, lifted
//             to the drawn water surface or the ground, whichever is higher, and shaded by how full each pipe
//             runs: grey when empty, blue as it fills, navy when full. Shown in the Depth map view only:
//             they are a diagram, not something you would see.
//   spilling  a magenta ring over each gully whose pit stands above the street water, pushing water out.
//   valves    a ring at each outlet with a backflow valve: ink when shut, brown when open.
// Rings keep a steady size on screen (scaled by their distance from the camera). Walk mode hides it all.
import * as THREE from "three/webgpu";
import { LineSegments2 } from "three/addons/lines/webgpu/LineSegments2.js";
import { LineSegmentsGeometry } from "three/addons/lines/LineSegmentsGeometry.js";
import { S } from "../sim/solver.js";
import { camera, renderer, MIRROR_SKIP } from "../render/engine.js";
import { W, sampleCells, groundCell } from "./layout.js";

const LIFT = 0.35, RING = 0.009;   // ring radius per metre of camera distance
let lines = null, spill = null, valves = null, vx = null, vcell = null, vgy = null, vpipe = null, mode = "real", shown = true;
const WIDTH = 2.5;                 // CSS pixels; the material's width is in device pixels
const EMPTY = new THREE.Color(0x46555d), FILLING = new THREE.Color(0x2f7fc1), FULL = new THREE.Color(0x0e3770), tmp = new THREE.Color();
const INK = new THREE.Color(0x13242e), BROWN = new THREE.Color(0xa8551b);
const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), v3 = new THREE.Vector3(), sc = new THREE.Vector3();

function dispose(scene) {
  for (const o of [lines, spill, valves]) if (o) { scene.remove(o); o.geometry.dispose(); o.material.dispose(); }
  lines = spill = valves = null;
}

function ringMesh(count, hex) {
  const g = new THREE.RingGeometry(0.6, 1, 28).rotateX(-Math.PI / 2);
  const mesh = new THREE.InstancedMesh(g, new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false }), Math.max(1, count));
  const c = new THREE.Color(hex);
  for (let k = 0; k < Math.max(1, count); k++) mesh.setColorAt(k, c);
  mesh.count = 0; mesh.frustumCulled = false; mesh.renderOrder = 4; mesh.layers.set(MIRROR_SKIP);
  return mesh;
}

export function buildPipes(scene) {
  dispose(scene);
  const D = S.drains;
  if (!D || !D.line) return;
  const { NX, NY, DX } = S, ox = NX * DX / 2, oz = NY * DX / 2, xs = [], cells = [], gy = [], owner = [];
  for (let k = 0; k < D.np; k++) {
    const L = D.line[k]; if (!L) continue;
    for (let i = 0; i + 3 < L.length; i += 2) {
      owner.push(k);
      for (const o of [i, i + 2]) {
        const x = L[o] - ox, z = L[o + 1] - oz;
        const ci = Math.min(NX - 1, Math.max(0, Math.floor(L[o] / DX))), cj = Math.min(NY - 1, Math.max(0, Math.floor(L[o + 1] / DX)));
        xs.push(x, z); cells.push(cj * NX + ci); gy.push(sampleCells(x, z, groundCell));
      }
    }
  }
  vx = Float32Array.from(xs); vcell = Int32Array.from(cells); vgy = Float32Array.from(gy); vpipe = Int32Array.from(owner);
  const g = new LineSegmentsGeometry();
  g.setPositions(new Float32Array(owner.length * 6));
  g.setColors(new Float32Array(owner.length * 6));
  const mat = new THREE.Line2NodeMaterial({ vertexColors: true, linewidth: 2, transparent: true, opacity: 0.92, depthWrite: false });
  lines = new LineSegments2(g, mat);
  lines.frustumCulled = false; lines.renderOrder = 3; lines.layers.set(MIRROR_SKIP);
  scene.add(lines);

  let nIn = 0, nV = 0;
  for (let n = 0; n < D.nn; n++) { if (D.inCell[n] >= 0) nIn++; if (D.valve[n]) nV++; }
  spill = ringMesh(nIn, 0xd6127e);
  valves = ringMesh(nV, 0x13242e);
  scene.add(spill, valves);
  show();
  updatePipes();
}

function show() {
  if (lines) lines.visible = shown && mode === "depth" && S.drains?.on !== false;
  if (spill) spill.visible = shown && S.drains?.on !== false;
  if (valves) valves.visible = shown && S.drains?.on !== false && !document.body.classList.contains("simple");   // (only the full view's legend says what they are)
}
export function setPipesMode(m) { mode = m; show(); }
export function setPipesShown(on) { shown = on; show(); }

// Place one ring at world (x, y, z), sized for its distance from the camera.
function putRing(mesh, k, x, y, z) {
  v3.set(x, y, z);
  const r = Math.max(2.5, RING * camera.position.distanceTo(v3));
  m4.compose(v3, q, sc.set(r, 1, r));
  mesh.setMatrixAt(k, m4);
}

// Called every frame: pipe shading from the latest node levels, rings where gullies spill, valve rings.
export function updatePipes() {
  const D = S.drains;
  if (!D || !lines) return;
  show();
  if (!spill.visible) return;
  const { z, h, NX, NY, DX } = S, H = D.H, cx = i => (i - (NX - 1) / 2) * DX, cz = j => (j - (NY - 1) / 2) * DX;
  if (lines.visible) {
    lines.material.linewidth = WIDTH * renderer.getPixelRatio();
    // Each segment: both ends on the drawn water surface of their cell, or the ground; one colour per pipe.
    const P = lines.geometry.attributes.instanceStart.data, C = lines.geometry.attributes.instanceColorStart.data;
    const pa = P.array, ca = C.array;
    for (let s = 0; s < vpipe.length; s++) {
      const k = vpipe[s], f = Math.max(0, Math.min(1, 0.5 * (H[D.a[k]] - D.ia[k] + H[D.b[k]] - D.ib[k]) / D.d[k]));
      if (f >= 0.999) tmp.copy(FULL); else tmp.copy(EMPTY).lerp(FILLING, Math.min(1, f / 0.6));
      for (let e = 0; e < 2; e++) {
        const v = 2 * s + e, c = vcell[v], wet = h[c] > 0.005 ? groundCell(c) + h[c] : -Infinity, o = s * 6 + e * 3;
        pa[o] = vx[2 * v]; pa[o + 1] = Math.max(wet, vgy[v]) * W.vex + LIFT; pa[o + 2] = vx[2 * v + 1];
        ca[o] = tmp.r; ca[o + 1] = tmp.g; ca[o + 2] = tmp.b;
      }
    }
    P.needsUpdate = true; C.needsUpdate = true;
  }
  let ns = 0, nv = 0;
  const col = D.valves ? INK : BROWN;
  for (let n = 0; n < D.nn; n++) {
    const c = D.inCell[n];
    if (c >= 0) {
      const eta = z[c] + h[c];
      if (H[n] > eta + 0.005 && H[n] > z[c]) putRing(spill, ns++, cx(c % NX), (groundCell(c) + h[c]) * W.vex + LIFT, cz((c / NX) | 0));
    }
    if (D.valve[n]) {
      const r = D.river[n];
      valves.setColorAt(nv, col);
      putRing(valves, nv++, D.x[n] - NX * DX / 2, (groundCell(r) + h[r]) * W.vex + LIFT, D.y[n] - NY * DX / 2);
    }
  }
  spill.count = ns; valves.count = nv;
  spill.instanceMatrix.needsUpdate = valves.instanceMatrix.needsUpdate = true;
  valves.instanceColor.needsUpdate = true;
  if (valves.visible === document.body.classList.contains("simple")) show();
}

// Pipes and rings on screen right now, for the panel readout.
export function spillingCount() { return spill?.visible ? spill.count : 0; }
