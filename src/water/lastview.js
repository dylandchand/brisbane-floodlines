// Real reflections for water that has no mirror pass: phones, computers without WebGPU, the lowest quality level and the first
// seconds of an early walk. A mirror draws the street a second time; here the picture just drawn is kept at half its size, and
// the next frame's water looks up in it what its reflected ray meets. The stand-in (standin.js) says how far off that is, so a
// wall is found at the right height, windows, sky, trees and people with it. What is off the screen (the tops of towers near your
// feet, where water mirrors little anyway) stays the stand-in's. Kept only while such water is near the walker.
import * as THREE from "three/webgpu";
import { Fn, vec2, vec4, uniform, texture, smoothstep, max, abs, float } from "three/tsl";
import { renderer, scenePass, camera, afterRender, beforeRender, params } from "../render/engine.js";

const SHARE = 0.5, JUMP = 4;                              // of the picture's width and height; m the camera may move between two frames
const uView = uniform(new THREE.Matrix4()), uOn = uniform(0), from = new THREE.Vector3(), OFF = params.has("nolast");
export const lastView = { on: true };                     // (switched off to time it)
let target = null, quad = null, node = null, wanted = () => false;

// needed(): whether water that reads this is being drawn.
export function openLast(needed) {
  wanted = needed;
  if (target || OFF) return;
  target = new THREE.RenderTarget(8, 8, { type: THREE.HalfFloatType, depthBuffer: false });
  target.texture.name = "last view";
  node = texture(target.texture);
  beforeRender.push(() => { if (uOn.value && (!lastView.on || !wanted() || from.distanceTo(camera.position) > JUMP)) uOn.value = 0; });
  afterRender.push(keep);
}
const size = new THREE.Vector2();
function keep() {
  const pass = scenePass(); if (!pass || !lastView.on || !wanted()) return;
  if (!quad) { const m = new THREE.NodeMaterial(); m.fragmentNode = pass.getTextureNode("output"); m.depthTest = m.depthWrite = false; quad = new THREE.QuadMesh(m); quad.name = "last view"; }
  renderer.getDrawingBufferSize(size);
  const w = Math.max(8, Math.round(size.x * SHARE)), h = Math.max(8, Math.round(size.y * SHARE));
  if (target.width !== w || target.height !== h) target.setSize(w, h);
  const rt = renderer.getRenderTarget(), mrt = renderer.getMRT();
  renderer.setMRT(null); renderer.setRenderTarget(target); quad.render(renderer);
  renderer.setRenderTarget(rt); renderer.setMRT(mrt);
  uView.value.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse); from.copy(camera.position); uOn.value = 1;
}

// TSL: what the last picture shows where a ray from `at` along `way` (a metre along the ground, and its rise) meets something
// 1/near metres on (near 0: the sky), and in alpha how far to trust it.
export const lastSeen = (at, way, near) => OFF ? null : Fn(() => {
  const c = uView.mul(vec4(at.mul(near).add(way), near)).toVar(), q = c.xy.div(c.w.max(1e-4)).toVar(), out = max(abs(q.x), abs(q.y));
  const shows = smoothstep(0.82, 0.99, out).oneMinus().mul(c.w.greaterThan(1e-4).select(1, 0)).mul(uOn);
  return vec4(node.sample(vec2(q.x.mul(0.5).add(0.5), q.y.mul(-0.5).add(0.5))).level(float(0)).rgb, shows);
})();
