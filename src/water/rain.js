// Rain: thin streaks falling through a box that travels with the camera, drawn entirely on the GPU. How many
// streaks draw scales with the rain rate drawn; the same level drives the ring ripples on the water.
// From the map (21 Dec 2026) the drops a few metres from the lens were long white streaks across the whole screen,
// like scratches on the glass. With the camera's height the box grows (up to 3.5× across, from 60 to 450 m up) and the
// drops with it, so the nearest drawn are 17–42 m off, each sized to the screen (a pixel wide, 18 long): short faint
// streaks, a fine veil, never at the lens. At street level (under 60 m up) nothing changes. After dark the veil seen
// from up there is dimmer too.
import * as THREE from "three/webgpu";
import { attribute, vec3, vec4, float, time, cameraPosition, normalize, cross, mod, smoothstep, length, mix, uniform, mrt } from "three/tsl";
import { uNight } from "../render/sky.js";
import { quality, MIRROR_SKIP, camera } from "../render/engine.js";
import { uRain } from "./surface.js";
import { drawnRain } from "../world/weather.js";

const BOX = 90, LEN = 1.1, WIDTH = 0.014, SPEED = 9;
let mesh, max = 0, base = 0;
const UP = 3.5;          // how many more drops from high up (in a box 3.5× across, 43× the volume)
const uCount = uniform(0);

export function buildRain(scene) {
  base = quality === "low" ? 2500 : 9000;
  max = Math.round(base * UP);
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
  const high = smoothstep(60, 450, cameraPosition.y), k = high.mul(2.5).add(1), box = k.mul(BOX);   // k: the box's scale
  const centre = cameraPosition.add(mod(sd.mul(k).add(fall).sub(cameraPosition), box).sub(box.mul(0.5)));
  const toCam = cameraPosition.sub(centre);
  const side = normalize(cross(vec3(0, 1, 0), toCam));
  const m = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide });
  const near = length(toCam);
  // From high up each streak is sized to the screen: about a pixel wide and 18 long (half-width 0.00045 and
  // length 0.012 of the distance, at the map's 35° view), however far off it falls.
  const wide = mix(float(WIDTH), near.mul(0.00045), high), tall = mix(float(LEN), near.mul(0.012).clamp(0.3, 2.5), high);
  m.positionNode = centre.add(side.mul(cn.x.mul(wide))).add(vec3(0, cn.y.mul(tall), 0));
  m.colorNode = vec3(0.82, 0.86, 0.9).mul(uNight.mul(high).mul(-0.5).add(1));
  // drops right at the lens read as pillars, so they fade out; from high up a little fainter
  m.opacityNode = mix(float(0.04), float(0.32), cn.y).mul(smoothstep(box.mul(0.2), box.mul(0.5), near).oneMinus()).mul(smoothstep(k.mul(5), k.mul(12), near))
    .mul(high.mul(-0.25).add(1));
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
// From high up the box is far bigger, so more drops are drawn to keep a veil (as many as at street level up to 60 m
// up, UP× as many from 450 m).
export function updateRain() {
  const level = Math.min(1, drawnRain() / 60);
  uRain.value = level;
  const t = Math.min(1, Math.max(0, (camera.position.y - 60) / 390)), high = t * t * (3 - 2 * t);
  const n = Math.round(base * (1 + (UP - 1) * high) * Math.sqrt(level));
  if (n !== uCount.value) { uCount.value = n; mesh.geometry.setDrawRange(0, n * 6); mesh.visible = n > 0; }
}
