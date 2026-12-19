// Vehicles, and what floodwater does to them. Cars, utes, vans and buses with shaped bodies (carbody.js: a bonnet,
// a cabin with a sloped windscreen and rear glass, a boot, wheel arches, lamps, plates, mirrors), one of nine shapes
// per vehicle by a seeded draw, instanced: one draw per shape near the camera, with four wheels under arches; a
// coarse body per group beyond it (`NEAR`), with no wheels. Only vehicles on show are in the instance lists, kept
// packed (a vehicle leaving one moves the last into its place), and only the used part of each buffer goes to the
// GPU. (Until 20 Dec 2026 every vehicle was three boxes on wheels, all drawn whether on the road or not.)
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
import { vec3, uv, float, smoothstep, attribute, step, abs, color, mix } from "three/tsl";
import { quality, camera } from "../render/engine.js";
import { uNight } from "../render/sky.js";
import { reflectGlass } from "../render/probe.js";
import { sendFirst } from "../render/upload.js";
import { moveTraffic, addMover, resetTraffic } from "./traffic.js";
import { SHAPES, FAR, FAR_OF, PART, buildShape, wheelGeometry, lampsOf, heightOf } from "./carbody.js";

const DRAFT = [0.55, 0.65, Infinity];          // depth that lifts a car, a ute; buses are never parked here
const RISE = 0.35, FILL = 0.7, SETTLE = 1.1;   // above DRAFT: fully afloat by RISE, sinks back from FILL to SETTLE
const CLOSED = 0.05;                           // m of water that closes a road to traffic
// Shaped bodies and wheels within NEAR of the camera (in at the first figure, out past the second); farther, the
// coarse body (a car there is a few pixels long).
const NEAR = () => quality === "low" ? [70, 85] : [150, 175];
let fleet = [], pools = [], afloat = [], lastCheck = -Infinity, lastTime = NaN, lastFrame = NaN, lastBands = -Infinity;

export function resetVehicles() { fleet = []; pools = []; afloat = []; lastTime = NaN; lastFrame = NaN; lastBands = -Infinity; resetTraffic(); }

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
const PAINT_SUM = PAINT.reduce((a, [, w]) => a + w, 0);
function paintFor(shape, seed) {
  const r = hash(seed * 5.13 + 2.9);
  if (shape === "bus") return new THREE.Color(0xeeeeea);
  if (shape === "taxi") return new THREE.Color(r < 0.5 ? "#f1f1ee" : r < 0.7 ? "#bcbfc1" : "#e3b72a");
  const white = { van: 0.7, truck: 0.75, ute: 0.4 }[shape] || 0;
  if (r < white) return new THREE.Color(r < white * 0.85 ? "#f1f1ee" : "#e6e4dc");
  let x = hash(seed * 9.7 + 4.1) * PAINT_SUM, hex = PAINT[0][0];
  for (const [h, w] of PAINT) { if ((x -= w) < 0) { hex = h; break; } }
  return new THREE.Color(hex).offsetHSL(0, (hash(seed * 3.3) - 0.5) * 0.06, (hash(seed * 4.4) - 0.5) * 0.05);
}
// Hubs: silver on most, graphite on some, painted steel on vans and trucks.
const HUBS = [new THREE.Color("#a9adb0"), new THREE.Color("#3d4044"), new THREE.Color("#cfcfca")];
const hubFor = (shape, seed) => HUBS[shape === "van" || shape === "truck" || shape === "bus" ? 2 : hash(seed * 6.1) < 0.28 ? 1 : 0];

// Instances of one mesh, `stride` per vehicle, packed from 0: add, remove (the last moves into the gap), and the
// used part sent to the GPU once a frame.
class Pool {
  constructor(name, geo, mat, cap, stride, { paint = false, tint = false } = {}) {
    this.name = name; this.stride = stride; this.slots = [];
    if (paint) geo.setAttribute("paint", new THREE.InstancedBufferAttribute(new Float32Array(Math.max(1, cap) * stride * 3), 3));
    this.mesh = new THREE.InstancedMesh(geo, mat, Math.max(1, cap) * stride);
    if (tint) this.mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(Math.max(1, cap) * stride * 3), 3);
    this.mesh.frustumCulled = false;          // the instances move: no fixed bounds hold them
    this.mesh.name = "vehicles " + name;
    this.colours = paint ? geo.attributes.paint : tint ? this.mesh.instanceColor : null;
    this.sync(); pools.push(this);
  }
  add(car, locals, cols) {
    const slot = { pool: this, i: this.slots.length, locals };
    this.slots.push(slot); car.slots.push(slot);
    if (cols) for (let j = 0; j < this.stride; j++) cols[Math.min(j, cols.length - 1)].toArray(this.colours.array, (slot.i * this.stride + j) * 3);
    this.sync(); return slot;
  }
  remove(car, slot) {
    const last = this.slots.pop(), st = this.stride;
    if (last !== slot) {
      const from = this.slots.length, a = this.mesh.instanceMatrix.array;
      a.copyWithin(slot.i * st * 16, from * st * 16, (from + 1) * st * 16);
      if (this.colours) { const w = st * 3; this.colours.array.copyWithin(slot.i * w, from * w, (from + 1) * w); }
      this.slots[slot.i] = last; last.i = slot.i;
    }
    car.slots.splice(car.slots.indexOf(slot), 1);
    this.sync();
  }
  // Draw the vehicles in use; with none, one set of zero-size instances, so the mesh still draws (and its shader
  // is built with the rest during the warm-up, not on the first vehicle that comes near).
  sync() {
    const n = this.slots.length;
    this.mesh.count = Math.max(1, n) * this.stride;
    if (!n) this.mesh.instanceMatrix.array.fill(0, 0, this.stride * 16);
    this.dirty = this.tinted = true;
  }
  send() {
    if (this.dirty) sendFirst(this.mesh.instanceMatrix, this.mesh.count);
    if (this.tinted && this.colours) sendFirst(this.colours, this.mesh.count);
    this.dirty = this.tinted = false;
  }
}

// cars: [x, z, heading, kind (0 car, 1 ute, 2 bus), colour, parked, lane]: lane ([way, direction, lane, arc
// length], traffic.js) sets it moving. Returns the meshes to add to the scene.
export function vehicleMeshes(cars) {
  const first = fleet.length, low = quality === "low";
  const made = cars.map(([x, z, h, kind, , parked, lane]) => {
    const seed = hash(x * 0.37 + z * 1.91), shape = shapeFor(kind, seed), s = SHAPES[shape];
    return { x, z, h, kind, shape, paint: paintFor(shape, seed), hub: hubFor(shape, seed), lane, parked: !!parked, y: groundAt(x, z), slots: [], band: 1, state: -1, lift: 0, seed, front: s.L / 2 + 0.3 };
  });
  // One mesh per near shape, per far group, the wheels and the lamps, sized for every vehicle that could use it.
  const body = bodyMaterial(), wheelMat = wheelMaterial(), lamp = lampMat();
  const count = f => made.filter(f).length;
  const near = {}, far = {};
  for (const k of Object.keys(SHAPES)) { const n = count(c => c.shape === k); if (n) near[k] = new Pool(k, buildShape(SHAPES[k]), body, n, 1, { paint: true }); }
  for (const k of Object.keys(FAR)) { const n = count(c => FAR_OF[c.shape] === k); if (n) far[k] = new Pool("far " + k, buildShape(FAR[k], true), body, n, 1, { paint: true }); }
  const wheels = new Pool("wheels", wheelGeometry(), wheelMat, made.length, 4, { paint: true });
  const moving = count(c => c.lane);
  const head = moving ? new Pool("head", new THREE.BoxGeometry(1, 1, 1), lamp, moving, 2, { tint: true }) : null;
  const tail = moving ? new Pool("tail", new THREE.BoxGeometry(1, 1, 1), lamp, moving, 2, { tint: true }) : null;
  const beam = moving && !low ? new Pool("beam", new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), beamMat(), moving, 1) : null;
  // Each shape's parts in the vehicle's own frame (x across, y up from the road, z forward).
  const v = (x, y, z) => new THREE.Vector3(x, y, z), mat = (p, s) => new THREE.Matrix4().compose(p, ONE, s);
  const locals = {};
  for (const [k, s] of Object.entries(SHAPES)) {
    const f = FAR[FAR_OF[k]], { head: hl, tail: tl } = lampsOf(s), wx = s.W / 2 - 0.13 - (s.kind === 2 ? 0.05 : 0);
    locals[k] = {
      body: [new THREE.Matrix4()],
      far: [mat(v(0, 0, 0), v(s.W / f.W, heightOf(s) / heightOf(f), s.L / f.L))],
      // (a truck's rear wheels are twins: one wide wheel stands in for the pair)
      wheels: s.axles.flatMap((a, k) => [1, -1].map(sx => mat(v(sx * (wx - (s.truck && !k ? 0.08 : 0)), s.r, a - s.L / 2), v(s.kind === 2 ? 0.3 : s.truck && !k ? 0.42 : 0.24, s.r * 2, s.r * 2)))),
      head: [1, -1].map(sx => mat(v(sx * hl[0], hl[1], hl[2] + 0.012), v(hl[3], hl[4], 0.02))),
      tail: [1, -1].map(sx => mat(v(sx * tl[0], tl[1], tl[2] - 0.012), v(tl[3], tl[4], 0.02))),
      beam: [mat(v(0, 0.07, s.L / 2 + 0.3 + BEAM_L / 2), v(BEAM_W, 1, BEAM_L))],
    };
  }
  for (const car of made) {
    car.pools = { near: near[car.shape], far: far[FAR_OF[car.shape]], wheels, head: car.lane ? head : null, tail: car.lane ? tail : null, beam: car.lane ? beam : null };
    car.locals = locals[car.shape];
    car.band = bandOf(car, 1);
    fleet.push(car);
    if (car.lane) addMover(car, ...car.lane);
  }
  for (let n = first; n < fleet.length; n++) place(fleet[n], 0);
  const all = [...Object.values(near), ...Object.values(far), wheels, head, tail, beam].filter(Boolean);
  for (const p of all) {
    const m = p.mesh;
    m.castShadow = m.receiveShadow = p !== head && p !== tail && p !== beam;
    if (p === beam) m.renderOrder = 2;
    p.send();
  }
  return all.map(p => p.mesh);
}

// Near (0) or far (1) from the camera, kept as it was inside the band between NEAR's two figures.
function bandOf(car, was) {
  const [a, b] = NEAR(), d2 = (car.x - camera.position.x) ** 2 + (car.z - camera.position.z) ** 2;
  return d2 < a * a ? 0 : d2 > b * b ? 1 : was;
}

// Put a vehicle in the meshes it should be in now (none when hidden), and pose it.
function place(car, t) {
  const P = car.pools, want = [];
  if (car.state !== 1) {
    if (car.band === 0) want.push(["near", P.near], ["wheels", P.wheels]); else want.push(["far", P.far]);
    if (P.head) want.push(["head", P.head], ["tail", P.tail]);
    if (P.beam) want.push(["beam", P.beam]);
  }
  for (const slot of [...car.slots]) if (!want.some(([, p]) => p === slot.pool)) slot.pool.remove(car, slot);
  for (const [role, p] of want) {
    if (car.slots.some(s => s.pool === p)) continue;
    const L = role === "near" ? car.locals.body : car.locals[role];
    const cols = role === "near" || role === "far" ? [car.paint] : role === "wheels" ? [car.hub] : role === "head" ? [HEAD, HEAD] : role === "tail" ? (car.braking ? [BRAKE, BRAKE] : [TAIL, TAIL]) : null;
    const slot = p.add(car, L, cols);
    if (role === "beam") slot.beam = true;
    if (role === "tail") car.tail = slot;
  }
  if (!car.slots.some(s => s.pool === P.tail)) car.tail = null;
  pose(car, car.lift, t);
}

const HEAD = new THREE.Color(0.95, 0.92, 0.82), TAIL = new THREE.Color(0.55, 0.04, 0.03), BRAKE = new THREE.Color(1.7, 0.1, 0.06);
// The bodies: one material for every shape, near and far; each triangle's `part` picks its colour, roughness and
// sheen, the paint is the vehicle's own (`paint`, per instance). Glass is dark and mirrors the sky (and, walking,
// the street through the probe).
function bodyMaterial() {
  const m = new THREE.MeshStandardNodeMaterial();
  const part = attribute("part", "float"), paint = attribute("paint", "vec3");
  const is = k => step(abs(part.sub(k)), 0.5);
  const tab = [   // part: colour, roughness, metalness
    [PART.trim, color(0x17191b), 0.72, 0],
    [PART.glass, color(0x34414b), 0.05, 0.85],
    [PART.chrome, color(0x9a9ea2), 0.3, 0.8],
    [PART.red, color(0x6e0d0b), 0.25, 0],
    [PART.lens, color(0xc9ccc8), 0.12, 0.3],
    [PART.plate, color(0xe8e6dc), 0.55, 0],
    [PART.sign, color(0x1a1208), 0.5, 0],
    [PART.box, color(0xe2e2dc), 0.5, 0.05],
    [PART.taxi, color(0xf2e6b0), 0.35, 0],
  ];
  let col = paint.mul(is(PART.paint)), rough = is(PART.paint).mul(0.32), metal = is(PART.paint).mul(0.3);
  for (const [k, c, r, mt] of tab) { col = col.add(c.mul(is(k))); rough = rough.add(is(k).mul(r)); metal = metal.add(is(k).mul(mt)); }
  m.colorNode = col; m.roughnessNode = rough; m.metalnessNode = metal;
  // A bus's destination sign: amber letters' glow, brighter after dark.
  // A taxi's roof sign: a warm white glow, stronger after dark.
  m.emissiveNode = vec3(1, 0.55, 0.12).mul(is(PART.sign)).mul(uNight.mul(1.2).add(0.35))
    .add(vec3(1, 0.86, 0.45).mul(is(PART.taxi)).mul(uNight.mul(0.9).add(0.12)));
  return reflectGlass(m, is(PART.glass));
}
function wheelMaterial() {
  const m = new THREE.MeshStandardNodeMaterial();
  const hub = step(abs(attribute("part", "float").sub(PART.chrome)), 0.5);
  m.colorNode = mix(color(0x1b1c1e), attribute("paint", "vec3"), hub);
  m.roughnessNode = float(0.9).sub(hub.mul(0.55)); m.metalnessNode = hub.mul(0.6);
  return m;
}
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

const M = new THREE.Matrix4(), C = new THREE.Matrix4(), Q = new THREE.Quaternion(), E = new THREE.Euler(0, 0, 0, "YXZ");
const ONE = new THREE.Quaternion(), UNIT = new THREE.Vector3(1, 1, 1), POS = new THREE.Vector3();

// Write a vehicle's instance matrices: on the road, lifted by `lift` with a float's list (t: seconds).
function pose(car, lift, t) {
  if (!car.slots.length) return;
  const f = lift / RISE, s = car.seed;
  const bob = lift > 0 ? 0.025 * Math.sin(t * 1.3 + s * 40) : 0;
  E.set(f * (-0.07 + 0.02 * Math.sin(t * 0.9 + s * 17)), car.h + f * (s - 0.5) * 0.25, f * ((s * 7 % 1) - 0.5) * 0.16 + f * 0.015 * Math.sin(t * 1.1 + s * 9));
  C.compose(POS.set(car.x, car.y + (lift + bob) * (lift > 0 ? 1 : 0), car.z), Q.setFromEuler(E), UNIT);
  for (const slot of car.slots) {
    const { pool, i, locals } = slot, st = pool.stride;
    for (let j = 0; j < st; j++) {
      if (slot.beam) M.multiplyMatrices(C, M2.multiplyMatrices(beamTilt(car), locals[j]));
      else M.multiplyMatrices(C, locals[j]);
      pool.mesh.setMatrixAt(i * st + j, M);
    }
    pool.dirty = true;
  }
}
// The headlight pool lies along the road ahead, not level with the car: on a street climbing 3% a level 24 m pool
// sank under the road after a couple of metres. Tilted about the front bumper to the ground 12 m ahead.
const TILT = new THREE.Matrix4(), TR = new THREE.Matrix4(), M2 = new THREE.Matrix4(), M3 = new THREE.Matrix4();
function beamTilt(car) {
  const fx = Math.sin(car.h), fz = Math.cos(car.h);
  // On a bridge deck the ground under it says nothing about the deck's slope: left level there.
  const slope = Math.abs(groundAt(car.x, car.z) - car.y) > 1 ? 0 : (groundAt(car.x + fx * 12, car.z + fz * 12) - car.y) / 12;
  const a = -Math.atan(Math.max(-0.3, Math.min(0.3, slope)));
  return TILT.makeTranslation(0, 0, car.front).multiply(TR.makeRotationX(a)).multiply(M3.makeTranslation(0, 0, -car.front));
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
// every frame, bob the ones afloat; a few times a second, near or far from the camera.
export function updateVehicles() {
  if (!fleet.length || !S.h) return;
  const now = performance.now(), t = now / 1000;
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
      const lifted = car.lift !== lift; car.lift = lift;
      if (state === car.state && state !== 2 && !lifted) continue;
      const shown = car.state !== 1; car.state = state;
      if (shown !== (state !== 1)) place(car, t); else pose(car, lift, t);
    }
  } else for (const car of afloat) pose(car, car.lift, t);
  if (now - lastBands > 200) {
    lastBands = now;
    for (const car of fleet) { const b = bandOf(car, car.band); if (b !== car.band) { car.band = b; if (car.state !== 1) place(car, t); } }
  }
  const dt = lastFrame === lastFrame ? t - lastFrame : 0; lastFrame = t;
  for (const car of moveTraffic(dt, t) || []) {
    if ((car.state !== 1) !== (car.slots.length > 0)) place(car, t); else pose(car, 0, t);
    if (car.tail && car.braking !== car.move.brake) {
      car.braking = car.move.brake;
      const { pool, i } = car.tail, a = pool.colours.array, c = car.braking ? BRAKE : TAIL;
      c.toArray(a, i * 6); c.toArray(a, i * 6 + 3); pool.tinted = true;
    }
  }
  for (const p of pools) p.send();
}

// For checks from the console: every vehicle with its state (-1 not yet checked, 0 as placed, 1 gone, 2 afloat),
// shape and band (0 near, 1 far); and the meshes with how many vehicles each holds.
export const vehicles = () => fleet;
export const vehiclePools = () => pools.map(p => ({ name: p.name, n: p.slots.length, count: p.mesh.count, tris: (p.mesh.geometry.attributes.position.count / 3) * p.mesh.count }));
