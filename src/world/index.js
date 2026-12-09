// World facade: builds and refreshes everything drawn from the model (ground, houses, props, water, probe)
// and frames the camera. The UI talks to this, not to the individual modules.
import * as THREE from "three/webgpu";
import { S } from "../sim/solver.js";
import { scene, camera, controls, quality, pick } from "../render/engine.js";
import { fitSky } from "../render/sky.js";
import { W, cellX, cellZ, gridI, gridJ, groundCell, tileSpan } from "./layout.js";
import { buildGround, refreshGround, setGroundPhoto } from "./ground.js";
import { buildHouses, updateHouses as paintRoofs } from "./houses.js";
import { buildProps } from "./props.js";
import { buildCity, setCityData, paintCity } from "./city.js";
import { buildBridges } from "./bridges.js";
import { buildStreets, setStreetPaint } from "./streets.js";
import { settings } from "../render/engine.js";

// Aerial photo draped on the CBD ground (on) or the map colours with painted lane lines (off, the default).
export function setPhoto(on) { settings.photo = on; setGroundPhoto(on); setStreetPaint(!on); }
const photoUrl = () => import.meta.env.BASE_URL + "data/cbd/" + (quality === "low" ? "photo-low.webp" : "photo.webp");   // tier is set after import
import { buildWater, updateWater as paintWater, setWaterMode as waterMode } from "../water/surface.js";
import { buildRain, updateRain } from "../water/rain.js";
import { buildPipes, updatePipes, setPipesMode, setPipesShown, spillingCount } from "./pipes.js";

let ground, pin, rain = false;

function makePin() {
  const g = new THREE.Group(), mat = new THREE.MeshStandardNodeMaterial({ color: 0xd6127e, roughness: 0.4, emissive: 0x3a0420 });
  const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.18, 9, 10).translate(0, 4.5, 0), mat);
  const head = new THREE.Mesh(new THREE.SphereGeometry(1.1, 18, 12).translate(0, 9.6, 0), mat);
  stem.castShadow = head.castShadow = true;
  g.add(stem, head);
  return g;
}

// Where the camera starts (and where the compass sends it back): the sample suburb, or the middle of a dropped DEM.
export function frame() {
  const { pos, target } = framePose();
  camera.position.copy(pos);
  camera.far = tileSpan() * 25;
  camera.updateProjectionMatrix();
  controls.target.copy(target);
  controls.maxDistance = tileSpan() * 1.6;
  fitSky(tileSpan(), new THREE.Vector3(0, 0, 0));
}

// The overview viewpoint without moving there (the tour flies to it).
export function framePose() {
  const span = tileSpan();
  let target;
  if (S.proc && S.houses.length) {
    let x = 0, z = 0;
    for (const h of S.houses) { x += cellX(h.i); z += cellZ(h.j); }
    target = new THREE.Vector3(x / S.houses.length - 40, 4 * W.vex, z / S.houses.length);
  } else if (S.scene === "cbd") {
    target = new THREE.Vector3(-60, 30, -120);      // over Queen St Mall, the river bends either side
  } else {
    let lo = Infinity, hi = -Infinity;
    for (const v of S.z) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
    target = new THREE.Vector3(0, ((lo + hi) / 2) * W.vex, 0);
  }
  // View from the north-east: the afternoon sun (north-west, southern hemisphere) then rakes across the
  // scene from the side instead of shining into the lens, so roofs, trees and terrain read in relief.
  const dist = span * 0.62;
  return { pos: new THREE.Vector3(target.x + dist * 0.62, target.y + dist * 0.55, target.z - dist * 0.55), target };
}

// Fires "before" each rebuild (a DEM dropped, back to the sample) so walk mode can step out first.
export const rebuilds = new EventTarget();

export function buildWorld(probe) {
  rebuilds.dispatchEvent(new Event("before"));
  const cbd = S.scene === "cbd";
  ground = buildGround(scene, { photo: cbd ? photoUrl() : null, surface: cbd ? import.meta.env.BASE_URL + "data/cbd/surface.png" : null,
    streets: cbd ? import.meta.env.BASE_URL + "data/cbd/streets.webp" : null });
  buildHouses(scene);
  buildCity(scene);
  buildBridges(scene);
  buildStreets(scene);
  setPhoto(settings.photo);
  buildProps(scene, quality === "low" ? 0.45 : 1);
  buildWater(scene);
  buildPipes(scene);
  if (!rain) { buildRain(scene); rain = true; }
  if (!pin) { pin = makePin(); scene.add(pin); }
  frame();
  placePin(probe);
  paintRoofs(roofFlags);
}

// Terrain heights or kinds changed (levee painted or cleared).
export function refreshTerrain() { refreshGround(); paintWater(); }

export function setVex(v, probe) {
  W.vex = v;
  refreshGround();
  buildHouses(scene);
  buildCity(scene);
  buildBridges(scene);
  buildStreets(scene);
  setPhoto(settings.photo);
  buildProps(scene, quality === "low" ? 0.45 : 1);
  paintWater();
  placePin(probe);
  paintRoofs(roofFlags);
}

export function updateWater() { paintWater(); }
export function updateHouses() { paintRoofs(roofFlags); paintCity(roofFlags); }
// Magenta wet roofs are a map annotation; walk mode turns them off so the street looks like a street.
let roofFlags = true;
export function setRoofFlags(on) { roofFlags = on; paintRoofs(on); paintCity(on); setPipesShown(on); }
export function setWaterMode(m) { waterMode(m); setPipesMode(m); }
export { updateRain, setCityData, updatePipes, spillingCount };

export function placePin(probe) {
  const c = probe.j * S.NX + probe.i;
  pin.position.set(cellX(probe.i), (groundCell(c) + S.h[c]) * W.vex, cellZ(probe.j));
}

// Ground point under a pointer event (world coordinates), or null.
export function pointAtPointer(e) { return pick(e, [ground])?.point || null; }

// Grid cell under a pointer event, or null.
export function cellAtPointer(e) {
  const hit = pick(e, [ground]);
  if (!hit) return null;
  const i = Math.round(gridI(hit.point.x)), j = Math.round(gridJ(hit.point.z));
  return i >= 0 && j >= 0 && i < S.NX && j < S.NY ? { i, j } : null;
}
