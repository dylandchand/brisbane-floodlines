// Vehicles, and what floodwater does to them. Cars, utes, vans, light trucks and buses with modelled bodies (carbody.js), one of
// nine shapes per vehicle by a seeded draw, all in the same three materials (carpaint.js), instanced: one draw per shape and
// level of detail. Three levels by distance from the camera (`BANDS`): beside you with clear windows over seats, a driver in the
// ones that move, and wheels that roll and steer; farther with dark glass (also all that phones get); then a coarse body with
// no wheels. Only vehicles on show are in the instance lists, kept packed (a vehicle leaving one moves the last into its place),
// and only the used part of each buffer goes to the GPU.
//
// In a flood (checked a few times a second against the water now, so a scrubbed recording is right at once):
//   traffic   in the lanes, queued or driving, is gone once water stands on the road at it or 6 m ahead or behind:
//             roads under water are closed, and nobody should be shown driving through a flood. On the CBD the
//             lane traffic moves (traffic.js), and turns away from flooded roads itself.
//   parked    cars stay where they were left while water rises round them. At `FLOAT` for its shape a car floats: its tail lifts
//             first, then the nose, and it rides nose down, listing, bobbing a little. The depths come from tests of real cars in a
//             tank (Smith, Modra, Tucker and Cox 2017, Vehicle Stability Testing for Flood Flows, UNSW Water Research Laboratory
//             technical report 2017/07): a small sedan floated at 0.6 m, a large four-wheel drive at 0.95 m, both rear first.
//             The shapes between are set between those two here, by size. In deep water a car fills and settles on the road.
//             One that has floated comes down a little out of its bay, turned, a wheel perhaps on the kerb.
//             The line the water reached stays on the paint, with silt under it.
// Illustrative: the model knows the depth at each car, not what any car did; how far one drifts, turns or lists is a seeded draw.
// Decorative: the model never sees them.
import * as THREE from "three/webgpu";
import { S } from "../sim/solver.js";
import { sim } from "../sim/client.js";
import { W, groundAt } from "./layout.js";
import { standAt } from "./kerb.js";
import { quality, camera, params, MIRROR_SKIP } from "../render/engine.js";
import { lively } from "./livewindows.js";
import { sendFirst } from "../render/upload.js";
import { moveTraffic, addMover, resetTraffic } from "./traffic.js";
import { SHAPES, FAR, FAR_OF, buildShape, wheelGeometry, driverGeometry, heightOf } from "./carbody.js";
import { bodyMaterial, glassMaterial, underMaterial, DRY_MARK, BEAM_W, BEAM_L, GLOW } from "./carpaint.js";

// Depth (m) of water that floats each shape: the two tested cars' figures, and by size between them.
export const FLOAT = { hatch: 0.6, sedan: 0.6, taxi: 0.6, wagon: 0.62, suv: 0.7, van: 0.75, ute: 0.85, truck: 0.95, bus: Infinity };
const REAR = 0.12;                             // m less water lifts the tail than the nose
const RISE = 0.35, FILL = 0.7, SETTLE = 1.1;   // above FLOAT: fully afloat by RISE, sinks back from FILL to SETTLE
const CLOSED = 0.05;                           // m of water that closes a road to traffic
// Level of detail 0 within the first pair of distances, 1 within the second (in at the first figure, out past the second).
const BANDS = () => quality === "low" ? [[-1, -1], [70, 85]] : [[46, 54], [150, 175]];
let fleet = [], pools = [], afloat = [], lastCheck = -Infinity, lastTime = NaN, lastFrame = NaN, lastBands = -Infinity, seenFrom = [Infinity, 0];

export function resetVehicles() { fleet = []; pools = []; winking.clear(); afloat = []; lastTime = NaN; lastFrame = NaN; lastBands = -Infinity; resetTraffic(); }

// Which shape a vehicle is: by kind (0 car, 1 ute, 2 bus) and a draw from its seed.
const pickW = (r, table) => { let a = 0; for (const [k, w] of table) { a += w; if (r < a) return k; } return table[table.length - 1][0]; };
function shapeFor(kind, seed) {
  if (kind === 2) return "bus";
  const r = hash(seed * 7.31 + 1.7);
  return kind === 1 ? pickW(r, [["ute", 0.45], ["van", 0.3], ["truck", 0.25]])
    : pickW(r, [["hatch", 0.3], ["sedan", 0.25], ["suv", 0.26], ["wagon", 0.12], ["taxi", 0.07]]);
}
// Paint by a weighted draw, roughly as Australian traffic runs: mostly white, greys, silver and black, then blues
// and reds, and now and then something bright. Each car's shade is nudged a little, so two white cars aren't one.
// Vans and trucks run whiter, utes a little; taxis are white, silver or yellow. (The colour streets.js and props.js
// pass in is not used; buses are white.)
const PAINT = [
  ["#f1f1ee", 24], ["#e6e4dc", 6], ["#bcbfc1", 12], ["#8d9194", 9], ["#5c6064", 9], ["#2b2e32", 6], ["#16171a", 9],
  ["#1f3352", 5], ["#2f5f9e", 4], ["#5d7d9a", 2], ["#9c2323", 4], ["#5e1a22", 2], ["#33503f", 2], ["#7a6248", 1.5],
  ["#c8b893", 1.5], ["#d8652a", 1], ["#e1bd2f", 0.6], ["#2b8790", 0.8], ["#7f9b3b", 0.4], ["#c33a6c", 0.3]];
const paintSum = list => list.reduce((a, [, w]) => a + w, 0), PAINT_SUM = paintSum(PAINT), PLAIN = PAINT.slice(0, 13), PLAIN_SUM = paintSum(PLAIN);
function paintFor(shape, seed, plain = false) {      // plain: not one of the rare bright ones
  const r = hash(seed * 5.13 + 2.9);
  if (shape === "bus") return new THREE.Color(0xeeeeea);
  if (shape === "taxi") return new THREE.Color(r < 0.5 ? "#f1f1ee" : r < 0.7 ? "#bcbfc1" : "#e3b72a");
  const white = { van: 0.7, truck: 0.75, ute: 0.4 }[shape] || 0;
  if (r < white) return new THREE.Color(r < white * 0.85 ? "#f1f1ee" : "#e6e4dc");
  let x = hash(seed * 9.7 + 4.1) * (plain ? PLAIN_SUM : PAINT_SUM), hex = PAINT[0][0];
  for (const [h, w] of plain ? PLAIN : PAINT) { if ((x -= w) < 0) { hex = h; break; } }
  return new THREE.Color(hex).offsetHSL(0, (hash(seed * 3.3) - 0.5) * 0.06, (hash(seed * 4.4) - 0.5) * 0.05);
}
// Along a kerb the car behind shouldn't be the same body again, nor usually the same sort of colour: then it draws again, from numbers of
// its own (nothing else's draws move). And no two parked cars are quite the same size: a few per cent either way.
const tone = c => { const h = c.getHSL({}); return h.s > 0.25 && h.l > 0.08 ? "colour" : h.l > 0.75 ? "white" : h.l > 0.25 ? "grey" : "dark"; };
function unlike(by, shape, seed) {
  for (let n = 1; n < 5 && (shape === by.shape || shape === "taxi" && n > 1); n++) shape = shapeFor(0, hash(seed * 23.17 + n * 4.71));
  let paint = paintFor(shape, seed);
  for (let n = 1; n < 3 && tone(paint) === tone(by.paint); n++) paint = paintFor(shape, hash(seed * 29.3 + n * 8.13), true);
  return [shape, paint];
}
const sizeOf = seed => new THREE.Vector3(1 + (hash(seed * 17.9 + 1.3) - 0.5) * 0.025, 1 + (hash(seed * 21.1 + 5.7) - 0.5) * 0.045, 1 + (hash(seed * 27.7 + 3.1) - 0.5) * 0.08);
// Wheels: silver on most, graphite on some, painted steel on vans, trucks and buses.
const HUBS = [new THREE.Color("#a4a8ac"), new THREE.Color("#2e3135"), new THREE.Color("#b4b4ae")];
const steel = shape => shape === "van" || shape === "truck" || shape === "bus";
const hubFor = (shape, seed) => HUBS[steel(shape) ? 2 : hash(seed * 6.1) < 0.28 ? 1 : 0];

// Instances of one mesh, `stride` per vehicle, packed from 0: add, remove (the last moves into the gap), and the
// used part sent to the GPU once a frame. Each instance has a matrix, a paint and a state (carpaint.js).
class Pool {
  constructor(name, geo, mat, cap, stride = 1, { paint = true } = {}) {
    this.name = name; this.stride = stride; this.slots = [];
    const n = Math.max(1, cap) * stride, inst = w => new THREE.InstancedBufferAttribute(new Float32Array(n * w), w);
    if (paint) geo.setAttribute("paint", this.paint = inst(3));
    geo.setAttribute("state", this.state = inst(4));
    this.mesh = new THREE.InstancedMesh(geo, mat, n);
    this.mesh.frustumCulled = false;          // the instances move: no fixed bounds hold them
    this.mesh.name = "vehicles " + name;
    this.sync(); pools.push(this);
  }
  add(car, paint, state) {
    const slot = { pool: this, i: this.slots.length };
    this.slots.push(slot); car.slots.push(slot);
    if (this.paint) for (let j = 0; j < this.stride; j++) paint.toArray(this.paint.array, (slot.i * this.stride + j) * 3);
    this.mark(slot, state); this.sync(); return slot;
  }
  mark(slot, state) { for (let j = 0; j < this.stride; j++) this.state.array.set(state, (slot.i * this.stride + j) * 4); this.marked = true; }
  put(slot, j, m) { m.toArray(this.mesh.instanceMatrix.array, (slot.i * this.stride + j) * 16); this.dirty = true; }
  remove(car, slot) {
    const last = this.slots.pop(), st = this.stride;
    if (last !== slot) {
      const from = this.slots.length, move = (a, w) => a.array.copyWithin(slot.i * st * w, from * st * w, (from + 1) * st * w);
      move(this.mesh.instanceMatrix, 16); move(this.state, 4); if (this.paint) move(this.paint, 3);
      this.slots[slot.i] = last; last.i = slot.i;
    }
    car.slots.splice(car.slots.indexOf(slot), 1);
    this.sync();
  }
  // Draw the vehicles in use; with none, nothing (the warm-up shows hidden meshes for itself: one zero-size set is there for it).
  sync() {
    const n = this.slots.length;
    this.mesh.count = Math.max(1, n) * this.stride; this.mesh.visible = n > 0;
    if (!n) this.mesh.instanceMatrix.array.fill(0, 0, this.stride * 16);
    this.dirty = this.marked = this.painted = true;
  }
  send() {
    if (this.dirty) sendFirst(this.mesh.instanceMatrix, this.mesh.count);
    if (this.marked) sendFirst(this.state, this.mesh.count);
    if (this.painted && this.paint) sendFirst(this.paint, this.mesh.count);
    this.dirty = this.marked = this.painted = false;
  }
}

const NONE = new THREE.Color(1, 1, 1);
const RIDERS = 9;                              // seats taken at most, drawn in a bus
// Per shape, in the vehicle's own frame: its wheels, its driver, the shade under it, its headlights' pool.
function layoutOf(name) {
  const s = SHAPES[name], bus = s.kind === 2, f = FAR[FAR_OF[name]], width = bus ? 0.3 : s.r > 0.35 ? 0.25 : 0.215;
  const wheels = s.axles.flatMap((a, k) => [1, -1].map(sx => {
    const w = s.truck && !k ? 0.44 : width;                                  // (a truck's twin rear wheels: one wide one)
    return { x: sx * (s.W / 2 - w / 2 - (bus ? 0.045 : 0.03)), y: s.r, z: a - s.L / 2, w, d: s.r * 2, front: k === s.axles.length - 1, sx };
  }));
  const hw = s.house.base.w / 0.8, driver = bus ? [-0.6, 1.02, s.L / 2 - 1.62] : [-0.37 * hw, s.hip + 0.02, s.seats[0] - s.L / 2 - 0.02];
  return { s, wheels, driver, base: s.axles[s.axles.length - 1] - s.axles[0], track: s.W - 0.3, mid: (s.axles[0] + s.axles[s.axles.length - 1]) / 2 - s.L / 2,
    far: new THREE.Matrix4().makeScale(s.W / f.W, heightOf(s) / heightOf(f), s.L / f.L),
    shade: new THREE.Matrix4().makeTranslation(0, 0.02, 0).multiply(new THREE.Matrix4().makeScale(s.W + 0.5, 1, s.L + 0.45)),
    beam: new THREE.Matrix4().makeTranslation(0, 0.07, s.L / 2 + 0.3 + BEAM_L / 2).multiply(new THREE.Matrix4().makeScale(BEAM_W, 1, BEAM_L)) };
}
// A flat unit square for the shade (mode 0) or the lights' pool (1).
function flat(mode) { const g = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2); g.setAttribute("mode", new THREE.BufferAttribute(new Float32Array(4).fill(mode), 1)); return g; }

// cars: [x, z, heading, kind (0 car, 1 ute, 2 bus), colour, parked, lane]: lane ([way, direction, lane, arc
// length], traffic.js) sets it moving. Returns the meshes to add to the scene.
export function* vehiclePieces(cars) {   // (a piece at a time: pace.js)
  const first = fleet.length, low = quality === "low", layouts = {};
  const ahead = new Map();                                                   // the last car put in each lane, for the one behind it
  let kerb = null;                                                           // the parked car before this one in the list: the next along the kerb
  const made = cars.map(([x, z, h, kind, , parked, lane]) => {
    const seed = hash(x * 0.37 + z * 1.91); let shape = shapeFor(kind, seed), paint = paintFor(shape, seed);
    if (parked && !kind && kerb && Math.hypot(kerb.x - x, kerb.z - z) < 13) [shape, paint] = unlike(kerb, shape, seed);
    // In a lane too: a queue at the lights was four red hatchbacks.
    if (lane && !kind) { const key = lane.slice(0, 3).join(), a = ahead.get(key); if (a) [shape, paint] = unlike(a, shape, seed); ahead.set(key, { shape, paint }); }
    if (parked) kerb = { x, z, shape, paint };
    const s = SHAPES[shape];
    return { x, z, h, x0: x, z0: z, h0: h, kind, shape, paint, size: parked && !kind ? sizeOf(seed) : null, hub: hubFor(shape, seed), lane, parked: !!parked, y: groundAt(x, z), slots: [], band: 2, state: -1,
      lift: 0, rear: 0, peak: 0, seed, front: s.L / 2 + 0.3, spin: seed * 40, steer: parked && hash(seed * 8.3) < 0.3 ? (hash(seed * 2.3) - 0.5) * 0.7 : 0,
      tp: 0, tr: 0, dive: 0, st: [lane ? 1 : 0, 0, 0, DRY_MARK], at: layouts[shape] ||= layoutOf(shape) };
  });
  // One mesh per shape and level, per far group, and for the wheels, drivers, shade and lights, each sized for every vehicle that
  // could use it.
  const body = bodyMaterial(), under = underMaterial(), glass = low ? null : glassMaterial();
  const count = f => made.filter(f).length, near = {}, clear = {}, mid = {}, far = {};
  for (const k of Object.keys(SHAPES)) { yield;
    const n = count(c => c.shape === k); if (!n) continue;
    mid[k] = new Pool(k, buildShape(k, 1).body, body, n);
    if (!low) { const g = buildShape(k, 0); near[k] = new Pool("near " + k, g.body, body, n); clear[k] = new Pool("glass " + k, g.glass, glass, n); }
  }
  yield; for (const k of Object.keys(FAR)) { const n = count(c => FAR_OF[c.shape] === k); if (n) far[k] = new Pool("far " + k, buildShape(Object.keys(SHAPES).find(j => SHAPES[j] === FAR[k]), 2).body, body, n); }
  const nSteel = count(c => steel(c.shape)), moving = count(c => c.lane), buses = count(c => c.kind === 2);
  const wheels = new Pool("wheels", wheelGeometry("plain"), body, made.length, 4);
  const alloys = low ? null : new Pool("alloy wheels", wheelGeometry("alloy"), body, made.length - nSteel, 4), steels = low || !nSteel ? null : new Pool("steel wheels", wheelGeometry("steel"), body, nSteel, 4);
  const shade = new Pool("shade", flat(0), under, made.length, 1, { paint: false });
  const beam = moving && !low ? new Pool("beam", flat(1), under, moving, 1, { paint: false }) : null;
  const winkers = low ? 0 : made.filter(mayWink).length, glow = winkers ? new Pool("hazard glow", flat(2), under, winkers, 1, { paint: false }) : null;
  const driver = moving && !low ? new Pool("drivers", driverGeometry(), body, moving) : null;
  const riders = buses && !low ? new Pool("riders", driverGeometry(), body, buses, RIDERS) : null;
  for (const car of made) { yield;
    const mine = !car.parked && car.lane;
    car.pools = [
      low ? [] : [near[car.shape], clear[car.shape], steel(car.shape) ? steels : alloys, shade, glow && mayWink(car) && glow, mine && driver, mine && car.kind === 2 && riders, mine && beam],
      [mid[car.shape], wheels, shade, glow && mayWink(car) && glow, mine && beam],
      [far[FAR_OF[car.shape]], mine && beam],
    ].map(l => l.filter(Boolean));
    car.roles = new Map([[near[car.shape], "body"], [clear[car.shape], "body"], [mid[car.shape], "body"], [far[FAR_OF[car.shape]], "far"], [alloys, "wheels"], [steels, "wheels"], [wheels, "wheels"], [shade, "shade"], [glow, "glow"], [beam, "beam"], [driver, "driver"], [riders, "riders"]]);
    car.band = bandOf(car, 2);
    fleet.push(car);
    if (car.lane) addMover(car, ...car.lane);
  }
  for (let n = first; n < fleet.length; n++, yield) place(fleet[n], 0);
  const all = [...Object.values(mid), ...Object.values(far), ...Object.values(near), wheels, alloys, steels, driver, riders, ...Object.values(clear), shade, beam, glow].filter(Boolean);
  for (const p of all) { yield;
    const m = p.mesh, flatOne = p === shade || p === beam || p === glow, clearOne = m.material === glass;
    m.castShadow = !flatOne && !clearOne && p !== driver && p !== riders; m.receiveShadow = !flatOne;
    m.renderOrder = p === glow ? 3 : clearOne ? 1 : 0;                       // the shade, then the windows, then the water (2), then what glows on it
    if (clearOne || flatOne) m.layers.set(MIRROR_SKIP);                      // not in the water's mirror or the glass's own reflections
    p.send();
  }
  return all.map(p => p.mesh);
}

// Which level a car is drawn at from here, kept as it was inside a pair of distances.
function bandOf(car, was) {
  const d = Math.hypot(car.x - camera.position.x, car.z - camera.position.z), B = BANDS();
  for (let k = 0; k < 2; k++) if (d < B[k][was <= k ? 1 : 0]) return k;
  return 2;
}

// Put a vehicle in the meshes it should be in now (none when hidden), and pose it.
function place(car, t) {
  const want = car.state === 1 ? [] : car.pools[car.band];
  for (const slot of [...car.slots]) if (!want.includes(slot.pool)) slot.pool.remove(car, slot);
  for (const p of want) {
    if (car.slots.some(s => s.pool === p)) continue;
    const role = car.roles.get(p);
    p.add(car, role === "wheels" ? car.hub : role === "driver" || role === "riders" ? NONE : car.paint, role === "shade" ? SHADED : car.st).role = role;
  }
  if (want.length) { if (car.band < 2 && !car.move) settle(car); pose(car, t); }
}
const SHADED = [1, 0, 0, DRY_MARK];

const hash = x => { const s = Math.sin(x) * 43758.5453; return s - Math.floor(s); };

// Depth (m) at a world point, bilinear over the model's cells.
function depthAt(x, z, h = S.h) {
  const { NX, NY, DX } = S;
  const gx = Math.min(NX - 1, Math.max(0, x / DX + (NX - 1) / 2)), gz = Math.min(NY - 1, Math.max(0, z / DX + (NY - 1) / 2));
  const i = Math.min(NX - 2, Math.floor(gx)), j = Math.min(NY - 2, Math.floor(gz)), fx = gx - i, fz = gz - j, c = j * NX + i;
  return (h[c] * (1 - fx) + h[c + 1] * fx) * (1 - fz) + (h[c + NX] * (1 - fx) + h[c + NX + 1] * fx) * fz;
}

const M = new THREE.Matrix4(), C = new THREE.Matrix4(), N = new THREE.Matrix4(), Q = new THREE.Quaternion(), E = new THREE.Euler(0, 0, 0, "YXZ");
const UNIT = new THREE.Vector3(1, 1, 1), POS = new THREE.Vector3(), SC = new THREE.Vector3(), ZERO = new THREE.Matrix4().makeScale(0, 0, 0), SIZED = new THREE.Matrix4();
const TAU = 2 * Math.PI, turnTo = (a, b) => { const d = b - a; return d - Math.round(d / TAU) * TAU; };

// How the road tilts a car: the ground under its four wheels (the kerb too, `on`, for one that has come down across it) → its height, pitch (nose down
// +) and roll (left side up +).
function lie(car, on = groundAt) {
  const { base, track, mid } = car.at, fx = Math.sin(car.h), fz = Math.cos(car.h), g = (l, f) => on(car.x + fz * l + fx * f, car.z - fx * l + fz * f);
  const a = g(track / 2, mid + base / 2), b = g(-track / 2, mid + base / 2), c = g(track / 2, mid - base / 2), d = g(-track / 2, mid - base / 2);
  return [(a + b + c + d) / 4, Math.atan((c + d - a - b) / 2 / base), Math.atan((a + c - b - d) / 2 / track)];
}
// A still car on the ground it stands on (once, and again when the flood has moved it).
function settle(car) {
  const [y, p, r] = lie(car, car.adrift ? standAt : groundAt);
  car.y = y; car.tp = p; car.tr = r;
}

// Write a vehicle's instance matrices: on the road or afloat, with its wheels turned as it has driven (t: seconds).
function pose(car, t) {
  if (!car.slots.length) return;
  const { base, wheels } = car.at, s = car.seed, lift = (car.lift + car.rear) / 2, f = Math.min(1, lift / RISE);
  let y = car.y, pitch = car.tp + car.dive, roll = car.tr;
  if (car.rear > 0) {
    const bob = 0.022 * f * Math.sin(t * 1.3 + s * 40);
    y += lift + bob;
    pitch = car.tp * (1 - f) + Math.atan((car.rear - car.lift) / base) + f * (0.018 + 0.012 * Math.sin(t * 0.9 + s * 17));
    roll = car.tr * (1 - f) + f * ((s * 7 % 1) - 0.5) * 0.13 + f * 0.013 * Math.sin(t * 1.1 + s * 9);
  }
  E.set(pitch, car.h, roll);
  C.compose(POS.set(car.x, y, car.z), Q.setFromEuler(E), UNIT);
  const size = car.size, body = size ? SIZED.copy(C).scale(size) : C;
  for (const slot of car.slots) {
    const p = slot.pool;
    if (slot.role === "body") p.put(slot, 0, body);
    else if (slot.role === "far") p.put(slot, 0, M.multiplyMatrices(body, car.at.far));
    else if (slot.role === "shade") p.put(slot, 0, car.rear > 0.25 ? ZERO : M.multiplyMatrices(C, car.at.shade));
    else if (slot.role === "glow") p.put(slot, 0, winking.has(car) ? M.compose(POS.set(car.x, groundAt(car.x, car.z) + Math.max(0.04, (car.deep || 0) + 0.03), car.z), Q.setFromEuler(E.set(0, car.h, 0)), SC.set(GLOW[0], 1, GLOW[1])) : ZERO);
    else if (slot.role === "beam") p.put(slot, 0, M.multiplyMatrices(C, N.multiplyMatrices(beamTilt(car), car.at.beam)));
    else if (slot.role === "wheels") wheels.forEach((w, j) => {
      E.set(w.sx > 0 ? car.spin : -car.spin, (w.sx > 0 ? 0 : Math.PI) + (w.front ? car.steer : 0), 0);
      p.put(slot, j, M.multiplyMatrices(C, N.compose(POS.set(w.x * (size ? size.x : 1), w.y - Math.min(0.07, (w.front ? car.lift : car.rear) * 0.4), w.z * (size ? size.z : 1)), Q.setFromEuler(E), SC.set(w.w, w.d, w.d))));
    });
    else if (slot.role === "driver") p.put(slot, 0, M.multiplyMatrices(C, N.makeTranslation(...car.at.driver)));
    else if (slot.role === "riders") for (let j = 0; j < RIDERS; j++) {
      const r = hash(s * 31.7 + j * 5.3); if (r > 0.75) { p.put(slot, j, ZERO); continue; }
      const L = car.at.s.L, side = j % 2 ? 1 : -1, z = 1.2 + 0.86 * (1 + j) - L / 2 + (side < 0 && j > 5 ? 0.86 : 0);
      p.put(slot, j, M.multiplyMatrices(C, N.makeTranslation(side * (r < 0.35 ? 0.98 : 0.54), car.at.s.hip + 0.02, z)));
    }
  }
}
// The headlight pool lies along the road ahead, not level with the car: on a street climbing 3% a level 24 m pool
// sank under the road after a couple of metres. Tilted about the front bumper to the ground 12 m ahead.
const TILT = new THREE.Matrix4(), TR = new THREE.Matrix4(), M3 = new THREE.Matrix4();
function beamTilt(car) {
  const fx = Math.sin(car.h), fz = Math.cos(car.h);
  // On a bridge deck the ground under it says nothing about the deck's slope: left level there.
  const slope = Math.abs(groundAt(car.x, car.z) - car.y) > 1 ? 0 : (groundAt(car.x + fx * 12, car.z + fz * 12) - car.y) / 12;
  const a = -Math.atan(Math.max(-0.3, Math.min(0.3, slope))) - car.tp - car.dive;      // (the car's own pitch is in its matrix)
  return TILT.makeTranslation(0, 0, car.front).multiply(TR.makeRotationX(a)).multiply(M3.makeTranslation(0, 0, -car.front));
}

// How far a parked car's nose and tail are off the road at depth d, for one that floats at `at`: the tail from REAR less, both up to
// RISE, settled back once it has filled.
function lifts(d, at) {
  const x = d - at;
  if (x <= -REAR || x >= SETTLE) return [0, 0];
  if (x < 0) return [0, x + REAR];
  if (x < FILL) { const n = Math.min(x, RISE); return [n, n + REAR]; }
  const k = (SETTLE - x) / (SETTLE - FILL); return [RISE * k, (RISE + REAR) * k];
}
// The height the water has reached on a car's body, once it has stood `d` deep there (a floating car rises with it).
const reached = (d, at) => { const [n, r] = lifts(d, at); return d - (n + r) / 2; };

// A parked car in d metres of water, `pk` the deepest there so far: its lift, where it has come to rest, and the water's line on it.
function soak(car, d, pk) {
  const at = FLOAT[car.shape], s = car.seed, was = car.adrift || 0;
  [car.lift, car.rear] = lifts(d, at);
  // Once it has floated it doesn't come down where it was: up to about 0.4 m off and 13° round, by its seed.
  const x = Math.max(0, Math.min(1, (pk - at) / RISE)), w = x * x * (3 - 2 * x), r = k => hash(s * k + k) - 0.5;
  car.adrift = w;
  if (w !== was) {
    const a = r(12.7) * 0.7 * w, l = r(5.9) * 0.6 * w, fx = Math.sin(car.h0), fz = Math.cos(car.h0);
    car.x = car.x0 + fx * a + fz * l; car.z = car.z0 + fz * a - fx * l; car.h = car.h0 + r(3.1) * 0.46 * w;
    settle(car);
  }
  if (pk <= 0.03) return DRY_MARK;
  // While it stands in water nothing dries on it: the line is kept just under the surface, and goes up to the highest the water reached (`pk`)
  // as the last of it leaves.
  const gone = Math.max(0, Math.min(1, (0.14 - d) / 0.1)), now = reached(d, at) - 0.03;
  return car.y + (car.lift + car.rear) / 2 + now + (reached(pk, at) - now) * gone;
}

// The vehicle's lights and waterline, sent on when they change.
function tell(car, st) {
  if (st.every((v, k) => Math.abs(v - car.st[k]) < 0.004)) return;
  car.st = st;
  for (const slot of car.slots) if (slot.role !== "shade") slot.pool.mark(slot, st);
}

// Hazard lights. One parked car in six blinks them while the water stands between its sills and its lamps (6 to 45 cm): water in the wiring, or
// left on by whoever had to leave it. Past that the battery is under. By a rule, drawn for the look; near the viewer only.
const FILM = import.meta.env.DEV && params.has("film"), WINKS = 0.17, winking = new Set();
const mayWink = car => car.parked && hash(car.seed * 5.9 + 2) < WINKS, winks = (car, pk) => !FILM && mayWink(car) && pk > 0.06 && pk < 0.45 && !car.rear;
function wink(t) {
  for (const car of winking) if (car.slots.length) hazard(car, (t * 1.45 + car.seed * 3) % 1 < 0.52);
}
// On or off this moment (films switch one by hand).
export function hazard(car, on) { car.hazard = on ? 2 : 0; if (car.st[2] !== car.hazard) tell(car, [car.st[0], car.st[1], car.hazard, car.st[3]]); }

// Once a frame: a few times a second (or when the flood's clock jumps) check every vehicle against the water;
// every frame, bob the ones afloat; a few times a second, near or far from the camera.
export function updateVehicles() {
  if (!fleet.length || !S.h) return;
  const now = performance.now(), t = now / 1000;
  if (now - lastCheck > 300 || S.time !== lastTime && Math.abs(S.time - lastTime) > 600) {
    const back = S.time < lastTime - 1, deepest = sim.recordedPeak?.() ?? null;      // the recording's own deepest water so far; else what has been seen here
    lastCheck = now; lastTime = S.time; afloat = [];
    for (const car of fleet) {
      let state = 0;
      if (car.parked) {
        const d = depthAt(car.x0, car.z0) * W.vex;
        if (back) car.peak = 0;
        const pk = car.peak = Math.max(d, deepest ? depthAt(car.x0, car.z0, deepest) * W.vex : car.peak), lift = car.lift, rear = car.rear, drift = car.adrift;
        if (pk > 0.03 || car.st[3] !== DRY_MARK) tell(car, [0, 0, car.hazard || 0, soak(car, d, pk)]);
        const deeper = Math.abs(d - (car.deep || 0)) > 0.01; if (deeper) car.deep = d;
        if (car.band < 2 && winks(car, pk) && lively()) { if (!winking.has(car) || deeper) { winking.add(car); pose(car, t); } }
        else if (winking.delete(car)) { hazard(car, false); pose(car, t); }
        if (car.rear > 0) { state = 2; afloat.push(car); }
        if (state === car.state && state !== 2 && lift === car.lift && rear === car.rear && drift === car.adrift) continue;
      } else {
        if (car.move) state = car.move.off ? 1 : 0;   // traffic.js: off the road (fewer cars now)
        else {
          const sn = Math.sin(car.h) * 6, cs = Math.cos(car.h) * 6;
          const d = Math.max(depthAt(car.x, car.z), depthAt(car.x + sn, car.z + cs), depthAt(car.x - sn, car.z - cs));
          if (d > CLOSED) state = 1;
        }
        if (state === car.state) continue;
      }
      const shown = car.state !== 1; car.state = state;
      if (shown !== (state !== 1)) place(car, t); else pose(car, t);
    }
  } else for (const car of afloat) if (car.band < 2) pose(car, t);
  // (At once when the camera has jumped, or a car has come back into the traffic somewhere else, not up to a fifth of a second later.)
  const jumped = Math.hypot(camera.position.x - seenFrom[0], camera.position.z - seenFrom[1]) > 20;
  if (now - lastBands > 200 || jumped) {
    lastBands = now; seenFrom = [camera.position.x, camera.position.z];
    for (const car of fleet) { const b = bandOf(car, car.band); if (b !== car.band) { car.band = b; if (car.state !== 1) place(car, t); } }
  }
  const dt = lastFrame === lastFrame ? Math.min(0.1, t - lastFrame) : 0; lastFrame = t;
  for (const car of moveTraffic(dt, t) || []) {
    const leapt = !(Math.abs(car.x - car.lx) + Math.abs(car.z - car.lz) < 15);
    drive(car, dt, t);
    if (leapt) { const b = bandOf(car, 2); if (b !== car.band) { car.band = b; if (car.state !== 1) place(car, t); } }
    if ((car.state !== 1) !== (car.slots.length > 0)) place(car, t); else pose(car, t);
  }
  wink(t);
  for (const p of pools) p.send();
}

// A car traffic.js has just moved: its wheels, how it sits on the road and leans on its springs, and its lights.
function drive(car, dt, t) {
  const m = car.move, dx = car.x - (car.lx ?? car.x), dz = car.z - (car.lz ?? car.z), ds = Math.hypot(dx, dz), jump = car.lx === undefined || ds > 4;
  if (car.band < 2) {
    const deck = car.top != null || Math.abs(groundAt(car.x, car.z) - car.y) > 1;
    let y = car.y, p = car.tp, r = 0;
    if (!deck) [y, p, r] = lie(car); else if (!jump && ds > 0.02) p = Math.max(-0.12, Math.min(0.12, -Math.atan((car.y - car.ly) / ds) * (car.reversing ? -1 : 1)));
    const k = jump ? 1 : 1 - Math.exp(-dt * 9);
    car.y = y; car.tp += (p - car.tp) * k; car.tr += (r - car.tr) * k;
    if (jump) { car.steer = car.dive = 0; car.lv = m.v; }
    else {
      const way = car.reversing ? -1 : 1;
      car.spin += way * ds / car.at.s.r;
      if (ds > 0.004) { const want = Math.max(-0.6, Math.min(0.6, Math.atan(car.at.base * turnTo(car.lh, car.h) / ds) * way)); car.steer += (want - car.steer) * (1 - Math.exp(-dt * 7)); }
      // Nose down a little as it brakes, up as it pulls away; it leans out of a turn.
      const a = Math.max(-6, Math.min(4, dt > 0 ? (m.v - car.lv) / dt : 0));
      car.dive += (-a * 0.0045 - car.dive) * (1 - Math.exp(-dt * 5));
    }
  }
  car.lx = car.x; car.lz = car.z; car.lh = car.h; car.ly = car.y; car.lv = m.v;
  const ind = m.sign && (t * 1.45 + car.seed * 3) % 1 < 0.55 ? m.sign : 0;
  tell(car, [1, car.reversing ? -1 : m.brake ? 1 : 0, ind, DRY_MARK]);
}

// For checks from the console: every vehicle with its state (-1 not yet checked, 0 as placed, 1 gone, 2 afloat),
// shape and band (0 beside you, 1 near, 2 far); and the meshes with how many vehicles each holds.
export const vehicles = () => fleet;
export const vehiclePools = () => pools.map(p => ({ name: p.name, n: p.slots.length, count: p.mesh.count, tris: (p.mesh.geometry.attributes.position.count / 3) * (p.slots.length ? p.mesh.count : 0) }));
