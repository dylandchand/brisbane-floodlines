// Rain: thin streaks falling through a box that travels with the camera, drawn entirely on the GPU. How many
// streaks draw scales with the rain rate drawn; the same level drives the ring ripples on the water.
import * as THREE from "three/webgpu";
import { attribute, vec3, vec4, float, time, cameraPosition, normalize, cross, mod, smoothstep, length, mix, uniform, mrt } from "three/tsl";
import { quality, MIRROR_SKIP } from "../render/engine.js";
import { uRain } from "./surface.js";
import { drawnRain } from "../world/weather.js";

const BOX = 90, LEN = 1.1, WIDTH = 0.014, SPEED = 9;
let mesh, max = 0;
const uCount = uniform(0);

export function buildRain(scene) {
  max = quality === "low" ? 2500 : 9000;
  const seed = new Float32Array(max * 4 * 3), corner = new Float32Array(max * 4 * 2), idx = new Uint32Array(max * 6);
  let s = 12345;
  const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
  for (let k = 0; k < max; k++) {
    const a = rnd() * BOX, b = rnd() * BOX, c = rnd() * BOX;
    for (let v = 0; v < 4; v++) {
      seed.set([a, b, c], (k * 4 + v) * 3);
      corner.set([v & 1 ? 1 : -1, v >> 1], (k * 4 + v) * 2);
    }
    idx.set([k * 4, k * 4 + 2, k * 4 + 1, k * 4 + 1, k * 4 + 2, k * 4 + 3], k * 6);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(new Float32Array(max * 4 * 3), 3));
  g.setAttribute("seed", new THREE.BufferAttribute(seed, 3));
  g.setAttribute("corner", new THREE.BufferAttribute(corner, 2));
  g.setIndex(new THREE.BufferAttribute(idx, 1));
  g.setDrawRange(0, 0);

  // Each drop wraps inside a box centred on the camera, so the box follows the view without popping.
  const sd = attribute("seed", "vec3"), cn = attribute("corner", "vec2");
  const fall = vec3(0, time.mul(-SPEED), 0);
  const centre = cameraPosition.add(mod(sd.add(fall).sub(cameraPosition), float(BOX)).sub(BOX / 2));
  const toCam = cameraPosition.sub(centre);
  const side = normalize(cross(vec3(0, 1, 0), toCam));
  const m = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide });
  m.positionNode = centre.add(side.mul(cn.x.mul(WIDTH))).add(vec3(0, cn.y.mul(LEN), 0));
  const near = length(toCam);
  m.colorNode = vec3(0.82, 0.86, 0.9);
  m.opacityNode = mix(float(0.04), float(0.32), cn.y).mul(smoothstep(BOX * 0.2, BOX * 0.5, near).oneMinus()).mul(smoothstep(5, 12, near));   // drops right at the lens read as pillars, so they fade out
  // Keep ambient occlusion off the streaks (see render/engine.js); the low tier has no AO pass to mask.
  if (quality !== "low") m.mrtNode = mrt({ aoMask: vec4(0, 0, 0, m.opacityNode) });
  mesh = new THREE.Mesh(g, m);
  mesh.visible = false;                 // until updateRain finds rain
  // Layer 1 (MIRROR_SKIP): the walk-mode reflection pass renders without the AO targets, and with only aoMask
  // to write the streaks' shader had no outputs at all. Its camera leaves this layer out.
  mesh.layers.set(MIRROR_SKIP);
  mesh.frustumCulled = false;
  mesh.renderOrder = 3;
  scene.add(mesh);
}

// Once a frame: match the streak count and ring ripples to the rain drawn (60 mm/h and up is full): the model's
// own on the sample suburb, the weather record's while a CBD flood plays (world/weather.js).
export function updateRain() {
  const level = Math.min(1, drawnRain() / 60);
  uRain.value = level;
  const n = Math.round(max * Math.sqrt(level));
  if (n !== uCount.value) { uCount.value = n; mesh.geometry.setDrawRange(0, n * 6); mesh.visible = n > 0; }
}
