// Vehicles, and what floodwater does to them. Boxy low-poly cars, utes and buses, instanced: four wheels under a
// body that clears the road, a glasshouse; buses get a white body with a dark window band. (Until 14 Dec 2026 one
// dark block stood in for the wheels, so every car sat on a plinth.)
//
// In a flood (checked a few times a second against the water now, so a scrubbed recording is right at once):
//   traffic   in the lanes, queued or driving, is gone once water stands on the road at it or 6 m ahead or behind:
//             roads under water are closed, and nobody should be shown driving through a flood. On the CBD the
//             lane traffic moves (traffic.js), and turns away from flooded roads itself.
//   parked    cars stay where they were left. Water rises round them; at about 0.55 m (a ute 0.65 m) a car
//             lifts off its wheels and floats, nose down and listing, bobbing a little, up to 0.35 m off the
//             road; once water is over the windows it has filled and settles back on the road, under water.
// Cars that drive carry head and tail lights: lit after dark (with a pool of light on the road ahead), tail
// lights bright while braking.
// Illustrative: the model knows the depth at each car, not what any car did. Decorative: the model never sees them.
import * as THREE from "three/webgpu";
import { S } from "../sim/solver.js";
import { W, groundAt } from "./layout.js";
import { vec3, uv, float, vec2, smoothstep } from "three/tsl";
import { quality } from "../render/engine.js";
import { uNight } from "../render/sky.js";
import { moveTraffic, addMover, resetTraffic } from "./traffic.js";
import { hideBeyond, forgetFar, SMALL } from "./farview.js";

const DRAFT = [0.55, 0.65, Infinity];          // depth that lifts a car, a ute; buses are never parked here
const RISE = 0.35, FILL = 0.7, SETTLE = 1.1;   // above DRAFT: fully afloat by RISE, sinks back from FILL to SETTLE
const CLOSED = 0.05;                           // m of water that closes a road to traffic
let fleet = [], meshes = [], afloat = [], lastCheck = -Infinity, lastTime = NaN, lastFrame = NaN;

export function resetVehicles() { fleet = []; meshes = []; afloat = []; lastTime = NaN; lastFrame = NaN; resetTraffic(); forgetFar(o => o.userData.far === "vehicles"); }

// cars: [x, z, heading, kind (0 car, 1 ute, 2 bus), colour, parked, lane]: lane ([way, direction, lane, arc
// length], traffic.js) sets it moving. Returns the meshes to add to the scene.
export function vehicleMeshes(cars) {
  const unit = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0);
  const wheel = new THREE.CylinderGeometry(0.5, 0.5, 1, 12).rotateZ(Math.PI / 2);   // lying across the car
  const std = o => new THREE.MeshStandardNodeMaterial({ roughness: 0.85, metalness: 0, ...o });
  const kinds = [
    ["tyre", unit, std({ color: 0x1d1f21, roughness: 0.9 })],
    ["wheel", wheel, std({ color: 0x18191a, roughness: 0.9 })],
    ["body", unit, std({ roughness: 0.35, metalness: 0.5 }), true],
    ["cabin", unit, std({ color: 0x24313b, roughness: 0.12, metalness: 0.5 })],
    ["busBody", unit, std({ color: 0xf1f0ea, roughness: 0.5, metalness: 0.2 })],
    ["busGlass", unit, std({ color: 0x1e2830, roughness: 0.1, metalness: 0.4 })],
    // Lights on the cars that drive (traffic.js): unlit, per-instance colour, on after dark; tail lights brighter
    // while braking. At night each throws a faint pool of light on the road ahead (not a real light).
    ["head", unit, lampMat(), true],
    ["tail", unit, lampMat(), true],
    ["beam", new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), beamMat(), false, true],
  ];
  const parts = Object.fromEntries(kinds.map(([k]) => [k, []]));
  const v = (x, y, z) => new THREE.Vector3(x, y, z);
  const first = fleet.length;
  // Each part in the car's own frame: x across, y up from the road, z along (forward).
  cars.forEach(([x, z, h, kind, col, parked, lane], n) => {
    const car = { x, z, h, kind, parked: !!parked, y: groundAt(x, z), parts: [], state: -1, lift: 0, seed: hash(x * 0.37 + z * 1.91) };
    const add = (k, p, s, c) => { car.parts.push([k, parts[k].length, p, s]); parts[k].push(c); };
    const wheels = (r, half, axles) => { for (const a of axles) for (const s of [-half, half]) add("wheel", v(s, r, a), v(0.24, r * 2, r * 2)); };
    if (kind === 2) {
      wheels(0.5, 1.05, [-3.6, 3.9]);
      add("busBody", v(0, 0.42, 0), v(2.5, 2.78, 12));
      add("busGlass", v(0, 1.55, 0), v(2.54, 1.05, 11.4));
    } else {
      const ute = kind === 1, len = ute ? 5.2 : 4.5;
      wheels(0.32, 0.76, [-(len / 2 - 0.85), len / 2 - 0.95]);
      add("tyre", v(0, 0.2, 0), v(1.5, 0.2, len - 0.9));          // the dark underbody, under the sills
      add("body", v(0, 0.36, 0), v(1.8, 0.62, len), col);
      add("cabin", v(0, 0.98, ute ? 0.7 : -0.15), v(1.58, 0.52, ute ? 2.0 : 2.4));
    }
    if (lane) {                                               // lights, on the cars that drive
      const bus = kind === 2, len = bus ? 12 : kind === 1 ? 5.2 : 4.5, hx = bus ? 0.9 : 0.62, hy = bus ? 0.55 : 0.6;
      for (const sx of [-hx, hx]) {
        add("head", v(sx, hy, len / 2 + 0.005), v(bus ? 0.3 : 0.32, bus ? 0.18 : 0.12, 0.04), HEAD);
        add("tail", v(sx, bus ? 0.75 : 0.68, -len / 2 - 0.045), v(bus ? 0.26 : 0.3, 0.14, 0.04), TAIL);
      }
      car.tails = car.parts.filter(p => p[0] === "tail");
      if (quality !== "low") { add("beam", v(0, 0.07, len / 2 + 0.3 + BEAM_L / 2), v(BEAM_W, 1, BEAM_L)); car.beam = car.parts[car.parts.length - 1][2]; car.front = len / 2 + 0.3; }
    }
    fleet.push(car);
    if (lane) addMover(car, ...lane);
  });
  const out = kinds.filter(([k]) => parts[k].length).map(([k, geo, mat, coloured, flat]) => {
    const m = new THREE.InstancedMesh(geo, mat, Math.max(1, parts[k].length));
    m.count = parts[k].length;
    if (coloured) parts[k].forEach((c, i) => m.setColorAt(i, c));
    m.castShadow = m.receiveShadow = !flat && k !== "head" && k !== "tail";
    if (flat) m.renderOrder = 2;
    // Wheels: under a pixel once the camera is over SMALL from every car (farview.js), so not drawn there.
    if (k === "wheel" || k === "tyre") { m.userData.far = "vehicles"; m.userData.farLater = true; }
    return [k, m];
  });
  const byKind = Object.fromEntries(out);
  for (let n = first; n < fleet.length; n++) for (const p of fleet[n].parts) p[0] = byKind[p[0]];
  for (let n = first; n < fleet.length; n++) pose(fleet[n], 0, 0);
  for (const [, m] of out) { m.instanceMatrix.needsUpdate = true; if (m.userData.farLater) hideBeyond(m, SMALL); }
  meshes.push(...out.map(([, m]) => m));
  return out.map(([, m]) => m);
}

const HEAD = new THREE.Color(0.95, 0.92, 0.82), TAIL = new THREE.Color(0.55, 0.04, 0.03), BRAKE = new THREE.Color(1.7, 0.1, 0.06);
// Lamps: per-instance colour, dim by day, lit (and blooming) after dark.
function lampMat() {
  const m = new THREE.MeshBasicNodeMaterial({ color: 0xffffff });
  m.colorNode = vec3(1).mul(uNight.mul(2.4).add(0.3));
  return m;
}
// A headlight pool: brightest by the car, fading ahead and to the sides; added onto the scene, after dark only.
// Low beams on the road ahead: two lobes from the lamps (0.6 m either side of the middle), each spreading at about
// 16° and falling off with distance (an inverse square softened over the first metres), so the light is
// strongest 4–8 m ahead, overlaps into one pool farther on, and is gone by about 24 m. Additive, after dark only.
const BEAM_W = 9, BEAM_L = 24;
function beamMat() {
  const m = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
  const s = uv().y.oneMinus().mul(BEAM_L), a = uv().x.sub(0.5).mul(BEAM_W);   // m ahead of the bumper, m across
  const w = s.mul(0.28).add(0.35);
  const lobe = off => { const q = a.sub(off).div(w); return q.mul(q).oneMinus().max(0).pow(1.5); };
  const fall = float(1).div(s.div(9).pow(2).add(1)).mul(smoothstep(0.3, 4, s)).mul(smoothstep(BEAM_L * 0.7, BEAM_L, s).oneMinus());
  m.colorNode = vec3(1, 0.93, 0.8).mul(lobe(-0.6).add(lobe(0.6)).mul(fall)).mul(uNight).mul(float(0.2));
  m.polygonOffset = true; m.polygonOffsetFactor = -2; m.polygonOffsetUnits = -2;
  return m;
}

const hash = x => { const s = Math.sin(x) * 43758.5453; return s - Math.floor(s); };

// Depth (m) at a world point, bilinear over the model's cells.
function depthAt(x, z) {
  const { NX, NY, DX, h } = S;
  const gx = Math.min(NX - 1, Math.max(0, x / DX + (NX - 1) / 2)), gz = Math.min(NY - 1, Math.max(0, z / DX + (NY - 1) / 2));
  const i = Math.min(NX - 2, Math.floor(gx)), j = Math.min(NY - 2, Math.floor(gz)), fx = gx - i, fz = gz - j, c = j * NX + i;
  return (h[c] * (1 - fx) + h[c + 1] * fx) * (1 - fz) + (h[c + NX] * (1 - fx) + h[c + NX + 1] * fx) * fz;
}

const M = new THREE.Matrix4(), C = new THREE.Matrix4(), P = new THREE.Matrix4(), Q = new THREE.Quaternion(), E = new THREE.Euler(0, 0, 0, "YXZ");
const ONE = new THREE.Quaternion(), UNIT = new THREE.Vector3(1, 1, 1), POS = new THREE.Vector3();

// Write a car's part matrices: hidden (state 1), or on the road lifted by `lift` with a float's list (t: seconds).
function pose(car, lift, t) {
  if (car.state === 1) { for (const [m, k] of car.parts) m.setMatrixAt(k, M.makeScale(0, 0, 0)); return; }
  const f = lift / RISE, s = car.seed;
  const bob = lift > 0 ? 0.025 * Math.sin(t * 1.3 + s * 40) : 0;
  E.set(f * (-0.07 + 0.02 * Math.sin(t * 0.9 + s * 17)), car.h + f * (s - 0.5) * 0.25, f * ((s * 7 % 1) - 0.5) * 0.16 + f * 0.015 * Math.sin(t * 1.1 + s * 9));
  C.compose(POS.set(car.x, car.y + (lift + bob) * (lift > 0 ? 1 : 0), car.z), Q.setFromEuler(E), UNIT);
  for (const [m, k, p, sc] of car.parts) {
    P.compose(p, ONE, sc);
    if (p === car.beam) P.premultiply(beamTilt(car));
    m.setMatrixAt(k, M.multiplyMatrices(C, P));
  }
}
// The headlight pool lies along the road ahead, not level with the car: on a street climbing 3% a level 24 m pool
// sank under the road after a couple of metres. Tilted about the front bumper to the ground 12 m ahead.
const TILT = new THREE.Matrix4(), TR = new THREE.Matrix4();
function beamTilt(car) {
  const fx = Math.sin(car.h), fz = Math.cos(car.h);
  // On a bridge deck the ground under it says nothing about the deck's slope: left level there.
  const slope = Math.abs(groundAt(car.x, car.z) - car.y) > 1 ? 0 : (groundAt(car.x + fx * 12, car.z + fz * 12) - car.y) / 12;
  const a = -Math.atan(Math.max(-0.3, Math.min(0.3, slope)));
  return TILT.makeTranslation(0, 0, car.front).multiply(TR.makeRotationX(a)).multiply(M2.makeTranslation(0, 0, -car.front));
}
const M2 = new THREE.Matrix4();

// How far a parked car is off the road at depth d: afloat from its draft, settled back once it has filled.
function liftAt(d, kind) {
  const x = d - DRAFT[kind];
  if (x <= 0 || x >= SETTLE) return 0;
  if (x < RISE) return x;
  if (x < FILL) return RISE;
  return RISE * (SETTLE - x) / (SETTLE - FILL);
}

// Once a frame: a few times a second (or when the flood's clock jumps) check every vehicle against the water;
// every frame, bob the ones afloat.
const TOUCHED = new Set();
export function updateVehicles() {
  if (!fleet.length || !S.h) return;
  const now = performance.now(), t = now / 1000;
  const touched = TOUCHED; touched.clear();
  if (now - lastCheck > 300 || S.time !== lastTime && Math.abs(S.time - lastTime) > 600) {
    lastCheck = now; lastTime = S.time; afloat = [];
    for (const car of fleet) {
      let state = 0, lift = 0;
      if (car.parked) {
        lift = liftAt(depthAt(car.x, car.z) * W.vex, car.kind);
        if (lift > 0) { state = 2; afloat.push(car); }
      } else if (car.move) state = car.move.off ? 1 : 0;   // traffic.js: off the road (fewer cars now)
      else {
        const sn = Math.sin(car.h) * 6, cs = Math.cos(car.h) * 6;
        const d = Math.max(depthAt(car.x, car.z), depthAt(car.x + sn, car.z + cs), depthAt(car.x - sn, car.z - cs));
        if (d > CLOSED) state = 1;
      }
      car.lift = lift;
      if (state === car.state && state !== 2) continue;
      car.state = state; pose(car, lift, t);
      for (const [m] of car.parts) touched.add(m);
    }
  } else for (const car of afloat) { pose(car, car.lift, t); for (const [m] of car.parts) touched.add(m); }
  const dt = lastFrame === lastFrame ? t - lastFrame : 0; lastFrame = t;
  for (const car of moveTraffic(dt, t) || []) {
    pose(car, 0, t); for (const [m] of car.parts) touched.add(m);
    if (car.tails && car.braking !== car.move.brake) {
      car.braking = car.move.brake;
      for (const [m, k] of car.tails) { m.setColorAt(k, car.braking ? BRAKE : TAIL); m.instanceColor.needsUpdate = true; }
    }
  }
  for (const m of touched) m.instanceMatrix.needsUpdate = true;
}

// For checks from the console: every vehicle with its state (-1 not yet checked, 0 as placed, 1 gone, 2 afloat).
export const vehicles = () => fleet;
