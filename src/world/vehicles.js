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
// Illustrative: the model knows the depth at each car, not what any car did. Decorative: the model never sees them.
import * as THREE from "three/webgpu";
import { S } from "../sim/solver.js";
import { W, groundAt } from "./layout.js";
import { moveTraffic, addMover, resetTraffic } from "./traffic.js";

const DRAFT = [0.55, 0.65, Infinity];          // depth that lifts a car, a ute; buses are never parked here
const RISE = 0.35, FILL = 0.7, SETTLE = 1.1;   // above DRAFT: fully afloat by RISE, sinks back from FILL to SETTLE
const CLOSED = 0.05;                           // m of water that closes a road to traffic
let fleet = [], meshes = [], afloat = [], lastCheck = -Infinity, lastTime = NaN, lastFrame = NaN;

export function resetVehicles() { fleet = []; meshes = []; afloat = []; lastTime = NaN; lastFrame = NaN; resetTraffic(); }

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
    fleet.push(car);
    if (lane) addMover(car, ...lane);
  });
  const out = kinds.map(([k, geo, mat, coloured]) => {
    const m = new THREE.InstancedMesh(geo, mat, Math.max(1, parts[k].length));
    m.count = parts[k].length;
    if (coloured) parts[k].forEach((c, i) => m.setColorAt(i, c));
    m.castShadow = m.receiveShadow = true;
    return [k, m];
  });
  const byKind = Object.fromEntries(out);
  for (let n = first; n < fleet.length; n++) for (const p of fleet[n].parts) p[0] = byKind[p[0]];
  for (let n = first; n < fleet.length; n++) pose(fleet[n], 0, 0);
  for (const [, m] of out) m.instanceMatrix.needsUpdate = true;
  meshes.push(...out.map(([, m]) => m));
  return out.map(([, m]) => m);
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
  for (const [m, k, p, sc] of car.parts) m.setMatrixAt(k, M.multiplyMatrices(C, P.compose(p, ONE, sc)));
}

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
export function updateVehicles() {
  if (!fleet.length || !S.h) return;
  const now = performance.now(), t = now / 1000;
  const touched = new Set();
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
  for (const car of moveTraffic(dt, t) || []) { pose(car, 0, t); for (const [m] of car.parts) touched.add(m); }
  for (const m of touched) m.instanceMatrix.needsUpdate = true;
}

// For checks from the console: every vehicle with its state (-1 not yet checked, 0 as placed, 1 gone, 2 afloat).
export const vehicles = () => fleet;
