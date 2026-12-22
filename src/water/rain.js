// Rain: thin streaks falling through a box that travels with the camera, drawn entirely on the GPU. How many
// streaks draw scales with the rain rate drawn; the same level drives the ring ripples on the water, and the splashes and
// drips round someone on foot (splash.js).
// In the street (reworked 22 Dec 2026: only some fifty drops were in view in the worst downpour, and none within 5 m) the box is 44 m across, so the
// drops are close together, each about a screen pixel wide, fainter with distance, leaning with the wind, and gone where an awning or a bridge
// is over them (nightlight.js clearanceNode), so from under an awning the rain hangs past its edge. After dark they are lit by the lamps
// and shopfronts they fall past.
// From the map (21 Dec 2026) the drops a few metres from the lens were long white streaks across the whole screen,
// like scratches on the glass. With the camera's height the box grows (from 60 to 450 m up, to 315 m across) and the
// drops with it, so the nearest drawn are 17–42 m off, each sized to the screen (a pixel wide, 18 long): short faint
// streaks, a fine veil, never at the lens. After dark the veil seen from up there is dimmer too.
import * as THREE from "three/webgpu";
import { attribute, vec3, vec4, float, cameraPosition, normalize, cross, mod, smoothstep, length, mix, max, uniform, mrt, varying } from "three/tsl";
import { uNight, uMist } from "../render/sky.js";
import { quality, MIRROR_SKIP, camera } from "../render/engine.js";
import { uRain } from "./surface.js";
import { surfaceAt, depthAt, updateRainWet } from "./field.js";
import { drawnRain, drawn } from "../world/weather.js";
import { uWindDir } from "../world/wind.js";
import { clearanceNode } from "../world/nightlight.js";
import { updateSplash, dropLight } from "./splash.js";
import { walker } from "../camera/walk.js";

const SPEED = 9, HIGH = 315;                      // m/s; the box from high up (m)
let mesh, max_ = 0, scene_ = null;
const uCount = uniform(0);
const uFell = uniform(new THREE.Vector3());       // how far the rain has fallen and drifted: summed, never time × a speed that varies
const uLean = uniform(new THREE.Vector3(0, -1, 0)); // the way it falls

export function buildRain(scene) {
  scene_ = scene;
  const low = quality === "low", BOX = low ? 30 : 44;
  const max0 = max_ = low ? 8750 : 31500;
  const seed = new Float32Array(max0 * 4 * 3), corner = new Float32Array(max0 * 4 * 2), idx = new Uint32Array(max0 * 6);
  let s = 12345;
  const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
  for (let k = 0; k < max0; k++) {
    const a = rnd(), b = rnd(), c = rnd();
    for (let v = 0; v < 4; v++) {
      const o = (k * 4 + v) * 3, u = (k * 4 + v) * 2;
      seed[o] = a; seed[o + 1] = b; seed[o + 2] = c; corner[u] = v & 1 ? 1 : -1; corner[u + 1] = v >> 1;
    }
    const i = k * 6, q = k * 4; idx[i] = q; idx[i + 1] = q + 2; idx[i + 2] = q + 1; idx[i + 3] = q + 1; idx[i + 4] = q + 2; idx[i + 5] = q + 3;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(new Float32Array(max0 * 4 * 3), 3));
  g.setAttribute("seed", new THREE.BufferAttribute(seed, 3));
  g.setAttribute("corner", new THREE.BufferAttribute(corner, 2));
  g.setIndex(new THREE.BufferAttribute(idx, 1));
  g.setDrawRange(0, 0);
  // Each drop wraps inside a box centred on the camera, so the box follows the view without popping.
  const sd = attribute("seed", "vec3"), cn = attribute("corner", "vec2");
  const high = smoothstep(60, 450, cameraPosition.y), box = mix(float(BOX), float(HIGH), high);
  const centre = cameraPosition.add(mod(sd.mul(box).add(uFell).sub(cameraPosition), box).sub(box.mul(0.5))).toVar();
  const toCam = cameraPosition.sub(centre);
  const side = normalize(cross(uLean, toCam));
  const m = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide });
  const near = length(toCam);
  // In the street about 1.2 pixels wide and 0.45 m long (a drop's fall in a blink). From high up each streak is sized to the screen: about
  // a pixel wide and 18 long (half-width 0.00045 and length 0.012 of the distance, at the map's 35° view), however far off it falls.
  const wide = mix(max(float(0.0016), near.mul(0.00075)), near.mul(0.00045), high), tall = mix(sd.x.mul(0.3).add(0.3), near.mul(0.012).clamp(0.3, 2.5), high);
  // Under an awning or a deck there is none: the ground's height from the water's field, the cover's over it.
  const roof = clearanceNode(centre.xz), under = roof.greaterThan(0.1).and(centre.y.lessThan(surfaceAt(centre).sub(depthAt(centre.xz)).max(0).add(roof))).select(float(0), float(1));
  m.positionNode = centre.add(side.mul(cn.x.mul(wide).mul(under))).sub(uLean.mul(cn.y.mul(tall).mul(under)));
  m.colorNode = mix(dropLight(centre.xz), vec3(0.82, 0.86, 0.9).mul(uNight.mul(-0.5).add(1)), high);
  // A drop right at the lens reads as a pillar, so they come in from about a metre off, and are fainter the farther they are.
  const street = smoothstep(1, 3.5, near).mul(mix(float(0.3), float(0.12), smoothstep(2.5, 14, near))), veil = smoothstep(17, 42, near).mul(0.24);
  m.opacityNode = varying(mix(street, veil, high).mul(smoothstep(box.mul(0.28), box.mul(0.5), near).oneMinus())).mul(varying(mix(float(0.25), float(1), cn.y)));
  // Keep ambient occlusion off the streaks (see render/engine.js); the low tier has no AO pass to mask.
  if (!low) m.mrtNode = mrt({ aoMask: vec4(0, 0, 0, m.opacityNode) });
  mesh = new THREE.Mesh(g, m);
  mesh.visible = false;                 // until updateRain finds rain
  // Layer 1 (MIRROR_SKIP): the walk-mode reflection pass renders without the AO targets, and with only aoMask
  // to write the streaks' shader had no outputs at all. Its camera leaves this layer out.
  mesh.layers.set(MIRROR_SKIP);
  mesh.frustumCulled = false;
  mesh.renderOrder = 3;
  scene.add(mesh);
}

// Once a frame (dt its seconds): match the streak count and ring ripples to the rain drawn (60 mm/h and up is full): the model's
// own on the sample suburb, the weather record's while a CBD flood plays (world/weather.js); and how wet the ground is.
export function updateRain(dt = 0) {
  const level = Math.min(1, drawnRain() / 60);
  uRain.value = level;
  updateRainWet(dt);
  // Drops fall at about 9 m/s and are carried by about 0.4 of the airport's wind between the buildings.
  const w = drawn.wind * 0.4, d = uWindDir.value;
  uLean.value.set(d.x * w, -SPEED, d.y * w);
  uFell.value.addScaledVector(uLean.value, Math.min(dt, 0.1));
  uLean.value.normalize();
  const n = Math.round(max_ * Math.sqrt(level));
  if (n !== uCount.value) { uCount.value = n; mesh.geometry.setDrawRange(0, n * 6); mesh.visible = n > 0; }
  // The haze a downpour hangs over the street: none in light rain, on foot only (from the map the record's own visibility does it).
  const k = Math.min(1, Math.max(0, (level - 0.04) / 0.7)), to = walker.active && !walker.flying ? 0.55 * k ** 0.6 : 0;
  uMist.value += (to - uMist.value) * (1 - Math.exp(-Math.min(dt, 0.1) / 0.7));
  updateSplash(scene_, dt, level);
}
