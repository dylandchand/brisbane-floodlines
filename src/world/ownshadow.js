// The visitor's own shadow: on foot in the sun it falls on the street and walks as they walk. One of people.js's figures in their
// place, on a layer that only the sun's sharp shadow map draws (sky.js), so nobody is ever seen standing there: not in the view, the
// water's mirror or the shop windows. Computers only: on phones the people cast none either.
import * as THREE from "three/webgpu";
import { figure, figureBuffer, pose, STRIDE } from "./figure.js";
import { makeLook, worn } from "./looks.js";
import { sendFirst } from "../render/upload.js";
import { OWN_LAYER, quality } from "../render/engine.js";
import { S } from "../sim/solver.js";
import { walker, walkBody } from "../camera/walk.js";

let mesh = null, buf = null, look = null, clock = 0;
const Q = { sit: 0, g: 0, gb: 0, gph: 0, hy: 0, hp: 0, umb: 0, pram: 0, bag: 0, seed: 0.5, age: 0 };

// With the people (people.js hands over their material, so there is no new shader to build).
export function buildOwnShadow(scene, material) {
  if (mesh) { scene.remove(mesh); mesh.geometry.dispose(); mesh = null; }
  if (quality === "low") return;
  const g = figure(1); buf = figureBuffer(g, 1);
  look = makeLook(() => 0.5);                                   // someone of middling height and build, in a T-shirt and trousers
  mesh = new THREE.Mesh(g, material);
  mesh.name = "own shadow"; mesh.frustumCulled = false; mesh.castShadow = true; mesh.receiveShadow = false; mesh.visible = false;
  mesh.layers.set(OWN_LAYER);
  scene.add(mesh);
}
// Each frame after the walker has moved. Not in the story's street shots (nobody is walking there), nor afloat.
export function updateOwnShadow(dt) {
  if (!mesh) return;
  mesh.visible = S.scene === "cbd" && walker.active && !walker.flying && !walker.directed && !walker.swimming;
  if (!mesh.visible) return;
  const b = walkBody(), D = buf.array;
  clock += dt;
  D.set(look.gpu, 0);
  D[0] = walker.x; D[1] = walker.feet; D[2] = walker.z; D[3] = walker.yaw + Math.PI;
  Object.assign(Q, { phase: b.stride.phase * Math.PI, amp: b.amp, run: b.run, gph: clock, hp: -walker.pitch * 0.6, seed: look.seed, s: look.s, wide: look.wide });
  pose(D, 0, Q);
  worn(look, D, 0, false, false, null, false);
  sendFirst(buf, 1);
}
