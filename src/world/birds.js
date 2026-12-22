// Birds, for the life they give the place: white ibis pecking about the lawns and street bins near the walker (they hurry off when
// you come close, and fly if you keep coming), silver gulls over the river, and at dusk and dawn flying foxes
// streaming across the sky, as Brisbane's do. Scenery on simple rules, on computers only: nobody counted birds in these floods.
//
// One mesh a species, one material between them. Every bird is a record of three vec4s worked out on the CPU each frame (i0 place and
// size; i1 heading, pitch, roll, how far the neck is down; i2 the wing's two joints, how far it is spread, the legs), and
// the vertex shader bends the wings, neck and legs by them.
import * as THREE from "three/webgpu";
import { Fn, attribute, varyingProperty, varying, vec3, vec4, float, abs, sign, min, max, mix, sin, cos, step, cameraViewMatrix, faceDirection } from "three/tsl";
import { S, KIND } from "../sim/solver.js";
import { W, cellAt, groundAt, inTile } from "./layout.js";
import { scene as scene3, camera, controls, quality, params } from "../render/engine.js";
import { sendFirst } from "../render/upload.js";
import { sunHeight } from "../render/sky.js";
import { walker } from "../camera/walk.js";
import { pushOffSolids } from "../camera/solids.js";
import { deckTopsAt } from "../camera/decks.js";
import { drawnRain } from "./weather.js";
import { lawnAt, lawnHeight } from "./lawnedge.js";
import { deckOver } from "./bridges.js";
import { city } from "./city.js";

const CAP = { ibis: 9, gull: 12, fox: 80 }, REC = 12, TAU = Math.PI * 2;
const NECK_Y = 0.475, NECK_Z = 0.135, HIP_Y = 0.3, HIP_Z = 0.0;            // the ibis's, metres
let meshes = null, bins = null, tall = null, flocks = null, tick = 0;

// ---------- shapes: forward is +z, up +y, metres, the feet at 0 ----------
class Shape {
  constructor() { this.p = []; this.n = []; this.c = []; this.r = []; this.i = []; }
  v(x, y, z, nx, ny, nz, c, s = 0, leg = 0, neck = 0) { this.p.push(x, y, z); this.n.push(nx, ny, nz); this.c.push(c.r, c.g, c.b); this.r.push(s, leg, neck); return this.p.length / 3 - 1; }
  // A round body along a line of stations [y, z, half width, half height, colour, neck share]: rings, smoothly shaded.
  tube(st, sides, x0 = 0, leg = 0) {
    const first = this.p.length / 3;
    st.forEach(([y, z, w, h, c, neck = 0], k) => {
      const a = st[Math.max(0, k - 1)], b = st[Math.min(st.length - 1, k + 1)], ty = b[0] - a[0], tz = b[1] - a[1], l = Math.hypot(ty, tz) || 1, uy = tz / l, uz = -ty / l;
      const flare = ((a[2] + a[3]) - (b[2] + b[3])) / 2 / l;             // the sides lean as the body widens or narrows
      for (let j = 0; j < sides; j++) {
        const t = j / sides * TAU, cx = Math.cos(t), cy = Math.sin(t), nx = cx / Math.max(1e-3, w), nu = cy / Math.max(1e-3, h), m = Math.hypot(nx, nu) || 1;
        this.v(x0 + cx * w, y + uy * cy * h, z + uz * cy * h, nx / m, nu / m * uy + flare * ty / l, nu / m * uz + flare * tz / l, c, 0, leg, neck);
      }
    });
    for (let k = 0; k + 1 < st.length; k++) for (let j = 0; j < sides; j++) { const a = first + k * sides + j, b = first + k * sides + (j + 1) % sides; this.i.push(a, b, a + sides, b, b + sides, a + sides); }
  }
  // A wing each side: rows along the span [share, lead z, trail z, colour, trail colour], at height y.
  wings(L, y, rows) {
    for (const sd of [1, -1]) {
      const f = this.p.length / 3;
      for (const [s, lead, trail, c, ct] of rows) { this.v(sd * s * L, y, lead, 0, 1, 0, c, sd * s); this.v(sd * s * L, y - 0.008, trail, 0, 1, 0, ct || c, sd * s); }
      for (let k = 0; k + 1 < rows.length; k++) { const a = f + k * 2; if (sd < 0) this.i.push(a, a + 1, a + 2, a + 2, a + 1, a + 3); else this.i.push(a, a + 2, a + 1, a + 2, a + 3, a + 1); }
    }
  }
  build(cap) {
    const g = new THREE.InstancedBufferGeometry(), put = (n, a, k) => g.setAttribute(n, new THREE.Float32BufferAttribute(a, k));
    put("position", this.p, 3); put("normal", this.n, 3); put("color", this.c, 3); put("rig", this.r, 3); g.setIndex(this.i);
    const buf = new THREE.InstancedInterleavedBuffer(new Float32Array(cap * REC), REC);
    ["i0", "i1", "i2"].forEach((n, k) => g.setAttribute(n, new THREE.InterleavedBufferAttribute(buf, 4, k * 4)));
    g.instanceCount = 1;                                           // (one bird of no size, so the warm-up has it to compile)
    return { g, buf };
  }
}
const C = h => new THREE.Color(h);
function ibis() {
  const s = new Shape(), white = C(0xe6e2d6), cream = C(0xd5cfbf), black = C(0x17171a), skin = C(0x2a2324), leg = C(0x3a2b2b), plume = C(0x232327);
  // Tail plumes (black over the rump), body, breast, then the bare black neck and head, and the long bill curving down.
  s.tube([[0.375, -0.235, 0.012, 0.008, plume], [0.385, -0.2, 0.05, 0.03, plume], [0.4, -0.14, 0.07, 0.06, plume], [0.405, -0.135, 0.074, 0.064, white], [0.41, -0.05, 0.092, 0.088, white], [0.425, 0.04, 0.09, 0.09, white],
    [0.45, 0.105, 0.066, 0.07, white], [NECK_Y, NECK_Z, 0.04, 0.045, cream, 0.1], [0.515, 0.165, 0.026, 0.03, cream, 0.3], [0.52, 0.168, 0.024, 0.027, skin, 0.35], [0.57, 0.182, 0.02, 0.022, skin, 0.65], [0.622, 0.19, 0.021, 0.022, black, 0.9],
    [0.645, 0.21, 0.026, 0.028, black, 2], [0.644, 0.235, 0.022, 0.022, black, 2], [0.632, 0.26, 0.011, 0.012, black, 2], [0.606, 0.31, 0.008, 0.009, black, 2], [0.565, 0.352, 0.006, 0.007, black, 2], [0.515, 0.378, 0.003, 0.004, black, 2]], 8);   // (2: the head, on its own joint)
  for (const d of [1, -1]) {
    s.tube([[HIP_Y + 0.05, HIP_Z, 0.018, 0.02, cream], [HIP_Y - 0.04, 0.012, 0.009, 0.01, leg], [0.17, -0.012, 0.006, 0.007, leg], [0.012, 0.004, 0.0055, 0.006, leg]], 4, d * 0.04, d);
    for (const [ex, ez] of [[0, 0.075], [0.03, 0.06], [-0.03, 0.06], [0, -0.035]]) { const f = s.p.length / 3, x = d * 0.04; s.v(x - 0.005, 0.008, 0, 0, 1, 0, leg, 0, d); s.v(x + 0.005, 0.008, 0, 0, 1, 0, leg, 0, d); s.v(x + ex, 0.004, ez, 0, 1, 0, leg, 0, d); s.i.push(f, f + 1, f + 2); }
  }
  s.wings(0.58, 0.46, [[0.06, 0.09, -0.13, white], [0.25, 0.115, -0.14, white], [0.45, 0.12, -0.13, white], [0.65, 0.09, -0.13, white], [0.82, 0.04, -0.125, white, black], [0.94, -0.02, -0.12, black], [1, -0.07, -0.115, black]]);
  return s.build(CAP.ibis);
}
function gull() {
  const s = new Shape(), white = C(0xeceae4), grey = C(0x9aa3aa), black = C(0x1c1d20), red = C(0xa8321f);
  s.tube([[0, -0.2, 0.035, 0.005, white], [0.002, -0.13, 0.03, 0.02, white], [0.0, -0.03, 0.048, 0.045, white], [0.002, 0.06, 0.047, 0.046, white], [0.012, 0.125, 0.03, 0.032, white], [0.018, 0.16, 0.026, 0.028, white], [0.014, 0.182, 0.014, 0.015, white], [0.011, 0.19, 0.007, 0.009, red], [0.006, 0.222, 0.002, 0.003, red]], 7);
  s.wings(0.47, 0.022, [[0.05, 0.075, -0.075, grey], [0.25, 0.095, -0.07, grey], [0.45, 0.1, -0.06, grey], [0.65, 0.07, -0.06, grey, white], [0.82, 0.02, -0.07, white, black], [0.93, -0.03, -0.085, black], [1, -0.08, -0.1, black]]);
  return s.build(CAP.gull);
}
function fox() {
  const s = new Shape(), fur = C(0x1d1714), ruff = C(0x4a2a17), skin = C(0x0f0d0d);
  s.tube([[0, -0.12, 0.012, 0.012, fur], [0, -0.06, 0.045, 0.04, fur], [0.004, 0.03, 0.05, 0.047, fur], [0.01, 0.075, 0.042, 0.042, ruff], [0.016, 0.105, 0.03, 0.03, ruff], [0.016, 0.135, 0.027, 0.026, fur], [0.008, 0.17, 0.011, 0.011, fur], [0.004, 0.182, 0.004, 0.004, fur]], 7);
  // Ears, and the wing's scalloped back edge, drawn in to each finger.
  for (const d of [1, -1]) { const f = s.p.length / 3; s.v(d * 0.008, 0.035, 0.12, 0, 0, 1, fur); s.v(d * 0.026, 0.03, 0.118, 0, 0, 1, fur); s.v(d * 0.02, 0.062, 0.112, 0, 0, 1, fur); s.i.push(f, f + 1, f + 2); }
  s.wings(0.6, 0.012, [[0.05, 0.05, -0.11, skin], [0.2, 0.085, -0.07, skin], [0.34, 0.12, -0.13, skin], [0.45, 0.15, -0.075, skin], [0.6, 0.13, -0.15, skin], [0.72, 0.105, -0.075, skin], [0.86, 0.05, -0.13, skin], [1, -0.05, -0.09, skin]]);
  return s.build(CAP.fox);
}

// ---------- the shader ----------
function birdMaterial() {
  const m = new THREE.MeshStandardNodeMaterial({ roughness: 0.8, metalness: 0, side: THREE.DoubleSide }), vN = varyingProperty("vec3", "vBirdN"), vC = varyingProperty("vec3", "vBirdC");
  const tip = (v, a) => { const c = cos(a), s = sin(a); return vec3(v.x, v.y.mul(c).sub(v.z.mul(s)), v.y.mul(s).add(v.z.mul(c))); };      // nose down by a
  m.positionNode = Fn(() => {
    const p = attribute("position", "vec3").toVar(), n = attribute("normal", "vec3").toVar(), rig = attribute("rig", "vec3");
    const i0 = attribute("i0", "vec4"), i1 = attribute("i1", "vec4"), i2 = attribute("i2", "vec4");
    // The wing: an inner arm raised by i2.x, the hand by i2.y more, both drawn into the body when folded.
    const s = abs(rig.x), sd = sign(rig.x), wing = step(0.001, s), L = p.x.div(mix(float(1), rig.x, wing)), arm = min(s, 0.42), hand = max(s.sub(0.42), 0), b = i2.x.add(i2.y), at = mix(i2.x, b, step(0.42, s));
    p.assign(mix(p, vec3(sd.mul(L).mul(arm.mul(cos(i2.x)).add(hand.mul(cos(b)))).mul(i2.z), p.y.add(L.mul(arm.mul(sin(i2.x)).add(hand.mul(sin(b)))).mul(i2.z)), p.z.mul(mix(float(0.55), float(1), i2.z))), wing));
    n.assign(mix(n, vec3(sd.mul(sin(at)).negate(), cos(at), 0), wing));
    // The neck, bent forward and down more the nearer the head; the head turns on it by less, so the bill points at the grass; the
    // body tips with them.
    const head = step(1.5, rig.z), down = i1.w.mul(min(rig.z, 1)).mul(1.75), nb = vec3(0, NECK_Y, NECK_Z), hj = vec3(0, 0.64, 0.2), nod = i1.w.mul(0.5);
    p.assign(mix(tip(p.sub(nb), down).add(nb), tip(hj.sub(nb), down).add(nb).add(tip(p.sub(hj), nod)), head)); n.assign(tip(n, mix(down, nod, head)));
    const leg = abs(rig.y), body = i1.w.mul(0.5).mul(leg.oneMinus()), hip = vec3(0, HIP_Y, HIP_Z);
    const lift = mix(i2.w.mul(rig.y).mul(0.5), float(1.5), step(1.5, i2.w)).mul(leg), turn = body.add(lift);
    p.assign(tip(p.sub(hip), turn).add(hip)); n.assign(tip(n, turn));
    // Rolled, pitched, turned and put in its place.
    const cr = cos(i1.z), sr = sin(i1.z), roll = v => vec3(v.x.mul(cr).sub(v.y.mul(sr)), v.x.mul(sr).add(v.y.mul(cr)), v.z);
    const ch = cos(i1.x), sh = sin(i1.x), yaw = v => vec3(v.x.mul(ch).add(v.z.mul(sh)), v.y, v.z.mul(ch).sub(v.x.mul(sh)));
    vC.assign(attribute("color", "vec3")); vN.assign(yaw(tip(roll(n), i1.y)));
    return yaw(tip(roll(p.mul(i0.w)), i1.y)).add(i0.xyz);
  })();
  m.colorNode = vC;
  // In the sun or out of it as one: the shadow map's squares are half a bird across, and its own shadow came out as speckle.
  m.receivedShadowPositionNode = varying(attribute("i0", "vec4").xyz.add(vec3(0, 0.95, 0)));
  m.normalNode = cameraViewMatrix.mul(vec4(vN.normalize(), 0)).xyz.normalize().mul(faceDirection);
  return m;
}

export function buildBirds(scene = scene3) {
  if (meshes) { for (const k in meshes) { scene.remove(meshes[k].mesh); meshes[k].mesh.geometry.dispose(); } meshes.ibis.mesh.material.dispose(); }
  meshes = null; flocks = null; bins = null; tall = null;
  if (S.scene !== "cbd" || quality === "low" || params.has("nobirds")) return;
  const mat = birdMaterial(); meshes = {}; flocks = { ibis: [], gull: [], fox: [] };
  for (const [k, make] of [["ibis", ibis], ["gull", gull], ["fox", fox]]) {
    const { g, buf } = make(), mesh = new THREE.Mesh(g, mat);
    mesh.name = "birds " + k; mesh.frustumCulled = false; mesh.castShadow = k !== "fox"; mesh.receiveShadow = true; mesh.visible = false;   // (until there is one near: its shader is written with street level's, prepare.js)
    scene.add(mesh); meshes[k] = { mesh, buf };
  }
}

// ---------- where things are ----------
// The tops of buildings over 18 m, metres, on a 10 m grid.
const TG = 10;
function tallAt(x, z) {
  if (!tall) {
    const { width: w, height: h } = city.data.meta, nx = Math.ceil(w / TG), nz = Math.ceil(h / TG), a = new Float32Array(nx * nz);
    for (const b of city.data.buildings) {
      const top = (b.base || 0) + (b.h || 0); if (!(b.h > 18)) continue;
      const r = b.rings[0]; let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9;
      for (let k = 0; k < r.length; k += 2) { x0 = Math.min(x0, r[k]); x1 = Math.max(x1, r[k]); z0 = Math.min(z0, r[k + 1]); z1 = Math.max(z1, r[k + 1]); }
      for (let j = Math.max(0, Math.floor(z0 / TG)); j <= Math.min(nz - 1, Math.floor(z1 / TG)); j++) for (let i = Math.max(0, Math.floor(x0 / TG)); i <= Math.min(nx - 1, Math.floor(x1 / TG)); i++) a[j * nx + i] = Math.max(a[j * nx + i], top);
    }
    tall = { a, nx, nz, ox: w / 2, oz: h / 2 };
  }
  const i = Math.floor((x + tall.ox) / TG), j = Math.floor((z + tall.oz) / TG);
  return i < 0 || j < 0 || i >= tall.nx || j >= tall.nz ? 0 : tall.a[j * tall.nx + i] * W.vex;
}
// A heading near h with nothing taller than y in the next `far` metres, or null.
function clearHeading(x, z, h, y, far) {
  for (const o of [0, 0.4, -0.4, 0.8, -0.8, 1.3, -1.3, 1.9, -1.9]) {
    let ok = true;
    for (let d = 10; d <= far && ok; d += 10) ok = tallAt(x + Math.sin(h + o) * d, z + Math.cos(h + o) * d) < y - 4;
    if (ok) return h + o;
  }
  return null;
}
const wrap = a => a - TAU * Math.round(a / TAU), rand = (a, b) => a + Math.random() * (b - a);
const depth = (x, z) => { const c = cellAt(x, z); return c >= 0 && S.h ? S.h[c] : 0; };
const turnTo = (b, h, rate, dt) => { const d = wrap(h - b.h), t = Math.max(-rate * dt, Math.min(rate * dt, d)); b.h += t; return dt ? t / dt : 0; };
const isRiver = (x, z) => { const c = cellAt(x, z); return c >= 0 && S.kind[c] === KIND.CHANNEL; };
const seenFrom = new THREE.Frustum(), pv = new THREE.Matrix4(), ball = new THREE.Sphere();
const inSight = (x, y, z, r = 0.6) => { ball.center.set(x, y, z); ball.radius = r; return seenFrom.intersectsSphere(ball); };

// ---------- ibis ----------
const STAND = 0, WALK = 1, PECK = 2, HURRY = 3, FLY = 4;
function binsNear(x, z) {
  bins ||= (city.data?.footpath?.furniture || []).filter(f => f[4] !== 1 && f[4] != null).map(f => [f[0] - city.data.meta.width / 2, f[1] - city.data.meta.height / 2]);
  return bins.filter(b => (b[0] - x) ** 2 + (b[1] - z) ** 2 < 45 * 45);
}
const good = (x, z) => { const l = lawnAt(x, z); return l !== null && l < -0.3 && depth(x, z) < 0.12 && deckOver(x, z) === Infinity; };
function newIbis(f, anywhere) {
  const near = binsNear(f.x, f.z), atBin = flocks.ibis.filter(b => b.bin).length;
  for (let k = 0; k < 24; k++) {
    let x, z, bin = null;
    if (near.length && atBin < 3 && Math.random() < 0.4) { bin = near[Math.floor(Math.random() * near.length)]; const a = Math.random() * TAU; x = bin[0] + Math.sin(a) * 1.1; z = bin[1] + Math.cos(a) * 1.1; if (depth(x, z) > 0.08 || S.kind[cellAt(x, z)] === KIND.BUILDING) continue; }
    else {
      const mate = flocks.ibis.length && Math.random() < 0.6 ? flocks.ibis[Math.floor(Math.random() * flocks.ibis.length)] : null, a = Math.random() * TAU, d = mate ? rand(1.2, 4) : rand(9, 42);
      x = (mate ? mate.x : f.x) + Math.sin(a) * d; z = (mate ? mate.z : f.z) + Math.cos(a) * d; if (!good(x, z)) continue;
    }
    const q = { x, z }; pushOffSolids(q, 0.25);
    if ((q.x - f.x) ** 2 + (q.z - f.z) ** 2 < 36 || (!anywhere && inSight(q.x, groundAt(q.x, q.z) + 0.4, q.z) && (q.x - f.x) ** 2 + (q.z - f.z) ** 2 < 900)) continue;
    return { x: q.x, z: q.z, y: 0, h: Math.random() * TAU, mode: STAND, t: rand(0, 2), bin, tx: 0, tz: 0, ph: Math.random() * TAU, neck: 0, to: 0, leg: 0, spread: 0, v: 0, vy: 0, a: 0, s: rand(0.92, 1.08) };
  }
  return null;
}
function moveIbis(b, dt, f) {
  const dx = b.x - f.x, dz = b.z - f.z, d = Math.hypot(dx, dz) || 1;
  if (b.mode === FLY) {
    b.t += dt; b.v += (8 - b.v) * Math.min(1, dt * 1.2); b.vy += ((b.t < 4 ? 2.6 : 0.6) - b.vy) * Math.min(1, dt * 2.5);
    const way = clearHeading(b.x, b.z, b.h, b.y, 40); if (way !== null) turnTo(b, way, 1.4, dt); else b.vy = 4;
    b.x += Math.sin(b.h) * b.v * dt; b.z += Math.cos(b.h) * b.v * dt; b.y += b.vy * dt;
    b.spread = Math.min(1, b.spread + dt * 4); b.ph += dt * TAU * 2.9; b.to = 0.55; b.leg = b.t > 0.35 ? 2 : 0;
    b.neck += (b.to - b.neck) * Math.min(1, dt * 5);
    return d < 130 && inTile(b.x, b.z);
  }
  if (d > 75) return false;
  // Someone close: off at a hurry, and into the air if they keep coming or the water does.
  if (d < 1.7 || depth(b.x, b.z) > 0.22) { b.mode = FLY; b.t = 0; b.h = Math.atan2(dx, dz) + rand(-0.4, 0.4); b.v = 2; b.vy = 1.6; b.a = 0; return true; }
  if (d < 3.4 && b.mode !== HURRY) { b.mode = HURRY; b.t = rand(1.2, 2.2); b.tx = Math.atan2(dx, dz) + rand(-0.6, 0.6); }
  b.t -= dt;
  let v = 0;
  if (b.mode === HURRY) { turnTo(b, b.tx, 6, dt); v = 1.5; b.to = 0.05; if (b.t < 0) { b.mode = STAND; b.t = rand(0.8, 2); } }
  else if (b.mode === WALK) {
    const ex = b.tx - b.x, ez = b.tz - b.z; b.to = 0.12;
    if (ex * ex + ez * ez < 0.03 || b.t < 0) { b.mode = PECK; b.t = rand(1.5, 5); } else { turnTo(b, Math.atan2(ex, ez), 2.6, dt); v = 0.42; }
  } else if (b.mode === PECK) {                                      // the bill into the grass, a jab or two, up again
    b.to = 0.93 + 0.1 * Math.sin(b.ph * 2.1) * (Math.sin(b.ph * 0.37) > 0 ? 1 : 0.2); b.ph += dt * 6;
    if (b.t < 0) { b.mode = STAND; b.t = rand(0.4, 2.5); }
  } else {
    b.to = 0;
    if (b.t < 0) {
      if (Math.random() < 0.3) { b.mode = PECK; b.t = rand(1.5, 4); }
      else for (let k = 0; k < 8; k++) {
        const a = b.h + rand(-1.6, 1.6), r = b.bin ? rand(0.4, 1.4) : rand(0.8, 3.2), x = b.x + Math.sin(a) * r, z = b.z + Math.cos(a) * r;
        if (b.bin ? (x - b.bin[0]) ** 2 + (z - b.bin[1]) ** 2 > 2.6 || depth(x, z) > 0.08 : !good(x, z)) continue;
        b.mode = WALK; b.tx = x; b.tz = z; b.t = r / 0.42 + 1.5; break;
      }
      if (b.t < 0) b.t = 1;
    }
  }
  if (v) {
    const x = b.x + Math.sin(b.h) * v * dt, z = b.z + Math.cos(b.h) * v * dt, q = { x, z };
    if (S.kind[cellAt(x, z)] === KIND.BUILDING) { b.h += Math.PI * 0.6; b.t = Math.min(b.t, 0.3); } else { pushOffSolids(q, 0.16); b.x = q.x; b.z = q.z; }
    b.ph += dt * v * 13;
  }
  b.leg += ((v ? Math.sin(b.ph) * Math.min(1, 0.6 + v * 0.3) : 0) - b.leg) * Math.min(1, dt * 14);
  b.neck += (b.to - b.neck) * Math.min(1, dt * 7); b.spread = Math.max(0, b.spread - dt * 4);
  b.y = lawnHeight(b.x, b.z);
  return true;
}

// ---------- gulls ----------
const riverTop = (x, z) => groundAt(x, z) + depth(x, z) * W.vex;
function wayOver(b, f) {
  for (let k = 0; k < 14; k++) { const a = Math.random() * TAU, d = rand(15, 150), x = f.x + Math.sin(a) * d, z = f.z + Math.cos(a) * d; if (isRiver(x, z) && inTile(x, z, 10)) { b.wx = x; b.wz = z; b.alt = rand(3, 20); return true; } }
  return false;
}
function newGull(f, anywhere) {
  const b = { x: 0, z: 0, y: 0, h: Math.random() * TAU, ph: Math.random() * TAU, roll: 0, pitch: 0, flap: 1, t: 0, v: rand(7.5, 10), s: rand(0.92, 1.06), wx: 0, wz: 0, alt: 8 };
  if (!wayOver(b, f)) return null;
  b.x = b.wx; b.z = b.wz; b.y = riverTop(b.x, b.z) + b.alt;
  if (!anywhere && inSight(b.x, b.y, b.z) && (b.x - f.x) ** 2 + (b.z - f.z) ** 2 < 100 * 100) return null;
  return wayOver(b, f) ? b : null;
}
function moveGull(b, dt, f) {
  if ((b.x - f.x) ** 2 + (b.z - f.z) ** 2 > 230 * 230) return false;
  if ((b.wx - b.x) ** 2 + (b.wz - b.z) ** 2 < 144 || (b.wx - f.x) ** 2 + (b.wz - f.z) ** 2 > 180 * 180) { if (!wayOver(b, f)) return false; }
  let want = Math.atan2(b.wx - b.x, b.wz - b.z), top = isRiver(b.x, b.z) ? riverTop(b.x, b.z) : groundAt(b.x, b.z) + 14, y = top + b.alt, rise = 1.6;
  for (const d of [6, 14, 24]) { const t = deckTopsAt(b.x + Math.sin(b.h) * d, b.z + Math.cos(b.h) * d)[0]; if (t && t.y + 4 > y) { y = t.y + 6; rise = 5; } }   // over a bridge, not through it
  const way = clearHeading(b.x, b.z, want, b.y, 30); if (way !== null) want = way;
  const w = turnTo(b, want, 0.75, dt); b.roll += (Math.max(-0.7, Math.min(0.7, w * 0.9)) - b.roll) * Math.min(1, dt * 2.5);
  const vy = Math.max(-1.4, Math.min(rise, (y - b.y) * 0.5)); b.y += vy * dt; b.pitch += (-vy * 0.1 - b.pitch) * Math.min(1, dt * 2);
  if ((b.t -= dt) < 0) { b.glide = !b.glide; b.t = b.glide ? rand(1.5, 5) : rand(1.2, 3.5); }
  b.flap += ((b.glide && vy < 0.5 ? 0 : 1) - b.flap) * Math.min(1, dt * 3);
  b.ph += dt * TAU * 2.7; b.x += Math.sin(b.h) * b.v * dt; b.z += Math.cos(b.h) * b.v * dt;
  return true;
}

// ---------- flying foxes ----------
// Which way the stream goes: out to feed at dusk, home before sunrise, the other way. The line itself is made up.
const OUT = [0.86, -0.51], SPAN = 240;
function newFox(f, home, anywhere) {
  const sg = home ? -1 : 1, along = anywhere ? rand(-SPAN, SPAN) : -SPAN * rand(0.85, 1), side = (Math.random() + Math.random() - 1) * 130;
  const b = { x: f.x + OUT[0] * sg * along - OUT[1] * side, z: f.z + OUT[1] * sg * along + OUT[0] * side, y: 0, h: Math.atan2(OUT[0] * sg, OUT[1] * sg), ph: Math.random() * TAU, roll: 0, v: rand(6, 8), s: rand(0.85, 1.1), way: Math.random() * TAU, t: 0, sg, vy: 0 };
  const g = groundAt(Math.max(-900, Math.min(900, b.x)), Math.max(-950, Math.min(950, b.z)));
  b.alt = g + rand(20, 62); b.y = b.alt;
  return tallAt(b.x, b.z) > b.y - 6 ? null : b;
}
function moveFox(b, dt, f) {
  b.t += dt;
  let want = Math.atan2(OUT[0] * b.sg, OUT[1] * b.sg) + Math.sin(b.t * 0.35 + b.way) * 0.22;
  const way = clearHeading(b.x, b.z, want, b.y, 60); b.vy += ((way === null ? 4 : Math.max(-1, Math.min(1, (b.alt - b.y) * 0.2)) + 0.35 * Math.sin(b.t * 0.9 + b.way)) - b.vy) * Math.min(1, dt);
  const w = turnTo(b, way ?? want, 0.6, dt); b.roll += (Math.max(-0.6, Math.min(0.6, w * 0.8)) - b.roll) * Math.min(1, dt * 2);
  b.ph += dt * TAU * (2.1 + 0.3 * Math.sin(b.way)); b.y += b.vy * dt; b.x += Math.sin(b.h) * b.v * dt; b.z += Math.cos(b.h) * b.v * dt;
  return (b.x - f.x) * OUT[0] * b.sg + (b.z - f.z) * OUT[1] * b.sg < SPAN;
}

// ---------- each frame ----------
const last = { x: 1e9, z: 1e9 };
function put(a, k, b, heading, pitch, roll, neck, t1, t2, spread, leg, y = b.y) {
  const o = k * REC; a[o] = b.x; a[o + 1] = y; a[o + 2] = b.z; a[o + 3] = b.s; a[o + 4] = heading; a[o + 5] = pitch; a[o + 6] = roll; a[o + 7] = neck; a[o + 8] = t1; a[o + 9] = t2; a[o + 10] = spread; a[o + 11] = leg;
}
function send(k, n) { const m = meshes[k]; m.mesh.visible = n > 0; if (!n) return; m.mesh.geometry.instanceCount = n; sendFirst(m.buf, n); }
// walking: on foot, or a map view close enough to the ground for a bird to be more than a pixel.
export function updateBirds(dt, walking) {
  if (!meshes) return;
  const near = walking || (camera.position.distanceTo(controls.target) < 260 && camera.position.y < 260);
  if (!near) { if (flocks.on) { flocks.on = false; for (const k in meshes) meshes[k].mesh.visible = false; } return; }
  const f = walking ? walker : controls.target, jump = !flocks.on || (f.x - last.x) ** 2 + (f.z - last.z) ** 2 > 60 * 60;
  flocks.on = true; last.x = f.x; last.z = f.z; dt = Math.min(dt, 0.1);
  if (jump) { flocks.ibis = []; flocks.gull = []; flocks.fox = []; }
  seenFrom.setFromProjectionMatrix(pv.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse), camera.coordinateSystem);
  const sun = sunHeight(), rain = drawnRain(), dusk = sun > -0.2 && sun < -0.02, home = dusk && flocks.rising;
  const leap = Math.abs(sun - (flocks.sun ?? sun)) > 0.02;                 // the clock was dragged: the stream is already on its way
  if (flocks.sun !== undefined && sun !== flocks.sun) flocks.rising = sun > flocks.sun; flocks.sun = sun;
  const want = { ibis: walking && sun > 0.03 && rain < 8 ? CAP.ibis : 0, gull: sun > 0 && rain < 15 ? CAP.gull : 0, fox: dusk && rain < 10 ? CAP.fox : 0 };
  const make = { ibis: newIbis, gull: newGull, fox: (q, any) => newFox(q, home, any) };
  tick += dt;
  if (jump || leap || tick > 0.6) {
    tick = 0;
    for (const k in want) for (let n = jump || leap ? want[k] : 2; n > 0 && flocks[k].length < want[k]; n--) { const b = make[k](f, jump || (leap && k === "fox")); if (b) flocks[k].push(b); }
    if (!want.ibis && !walking) flocks.ibis = []; else if (!want.ibis) flocks.ibis = flocks.ibis.filter(b => inSight(b.x, b.y, b.z));    // gone to roost once nobody is looking
    if (!want.gull) flocks.gull = flocks.gull.filter(b => inSight(b.x, b.y, b.z));
  }
  flocks.ibis = flocks.ibis.filter(b => moveIbis(b, dt, f)); flocks.gull = flocks.gull.filter(b => moveGull(b, dt, f)); flocks.fox = flocks.fox.filter(b => moveFox(b, dt, f));
  let a = meshes.ibis.buf.array;
  flocks.ibis.forEach((b, k) => put(a, k, b, b.h, b.mode === FLY ? -0.12 : 0, 0, b.neck, 0.12 + 0.75 * Math.sin(b.ph), 0.45 * Math.sin(b.ph - 1), b.spread, b.leg, b.y + (b.mode === FLY ? 0 : 0.002)));
  a = meshes.gull.buf.array;
  flocks.gull.forEach((b, k) => put(a, k, b, b.h, b.pitch, b.roll, 0, 0.16 + b.flap * 0.55 * Math.sin(b.ph), -0.16 + b.flap * 0.42 * Math.sin(b.ph - 1), 1, 0));
  a = meshes.fox.buf.array;
  flocks.fox.forEach((b, k) => put(a, k, b, b.h, 0, b.roll, 0, 0.1 + 0.7 * Math.sin(b.ph), 0.1 + 0.55 * Math.sin(b.ph - 1.1), 1, 0));
  for (const k in meshes) send(k, flocks[k].length);
}
// For console checks.
export const birdState = () => flocks && { ibis: flocks.ibis.length, gull: flocks.gull.length, fox: flocks.fox.length, sun: +sunHeight().toFixed(3), flocks };
