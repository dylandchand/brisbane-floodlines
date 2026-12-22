// The water round a wading walker: rings spreading from where they stood, a splash and a stronger ring on each
// stride, and the churn round their legs. Illustrative: the model's 5 m cells know nothing of a person.
//   rings   every quarter second the walker leaves a ring that spreads at 0.5 m/s and drifts with the modelled
//           current. Moving faster than the rings spread, their edges line up into a V behind the walker; standing
//           in a current, the same rings stream off downstream. Strength follows the walker's speed through the
//           water and the depth; nothing on dry ground, nothing swimming still.
//   spray   specks of water thrown up at the foot on each stride (a stroke when swimming), more running and
//           deeper, an instanced mesh moved on the CPU.
// The rings are drawn by the walk-mode water material (surface.js `wakeNode`), from one uniform per ring.
import { sendFirst } from "../render/upload.js";
import * as THREE from "three/webgpu";
import { uniform, uniformArray, vec2, float, length, exp, sin, cos, max, smoothstep, time, mrt, vec4, Fn, If, Loop } from "three/tsl";
import { W, groundAt } from "../world/layout.js";
import { quality, MIRROR_SKIP } from "../render/engine.js";
import { noise1 } from "./noise.js";
import { updateObstacles, standing } from "./obstacles.js";

const SPREAD = 0.5, R0 = 0.22, LIFE = 4;      // ring speed (m/s), starting radius (m), life (s)
const TAU = Math.PI * 2;
let rings = null, ringNode = null, every = 0.25, clock = 0, lastX = null, lastZ = 0, stride = 0, foot = 1;
const uFlow = uniform(new THREE.Vector2());    // the modelled current at the walker, m/s (x, z)
const uLeg = uniform(new THREE.Vector4());     // walker x, z, churn strength
let spray = null;

function makeRings() {
  const n = quality === "low" ? 8 : 20;
  every = quality === "low" ? 0.5 : 0.25;
  rings = Array.from({ length: n }, () => ({ u: { value: new THREE.Vector4(0, 0, 0, 0) }, x: 0, z: 0, age: LIFE, a0: 0 }));
  ringNode = uniformArray(rings.map(r => r.u.value), "vec4");
}

// Normal perturbation (xz), a signed crest (+) and trough (−) shade for a water pixel at world xz `p`. Each ring is a short wave packet
// round its edge; its strength (w) is set on the CPU with the fade by age, so the shader does no fading.
export function wakeNode(p) {
  if (!rings) makeRings();
  // (One loop over the rings, not twenty copies of it in the shader's text: that was a good part of its compile time.)
  const sum = Fn(() => {
    const s = vec4(0).toVar();
    Loop(rings.length, ({ i }) => {
      const e = ringNode.element(i).toVar();
      If(e.w.greaterThan(0.001), () => {
        const age = e.z, dv = p.sub(e.xy.add(uFlow.mul(age))).toVar(), d = length(dv).toVar();
        const x = d.sub(age.mul(SPREAD).add(R0)), w = age.mul(0.14).add(0.12), q = x.div(w);
        const env = exp(q.mul(q).negate()).mul(e.w).toVar();
        const ph = x.mul(float(TAU).div(age.mul(0.1).add(0.28))).toVar();   // wavelength 0.28 m, longer as it spreads
        s.addAssign(vec4(dv.div(max(d, 0.05)).mul(sin(ph).mul(env)), cos(ph).mul(env), 0));
      });
    });
    return s;
  })().toVar();
  const pert = sum.xy, shade = sum.z;
  // Churn round the legs: broken white water within half a metre while moving.
  const dl = length(p.sub(uLeg.xy));
  const churn = smoothstep(0.16, 0.45, dl).oneMinus().mul(smoothstep(0.1, 0.25, dl)).mul(uLeg.z)
    .mul(smoothstep(0.55, 0.85, noise1(p.mul(9).add(vec2(time.mul(1.7), time.mul(-1.1)))).mul(0.5).add(0.5)));
  return { pert: pert.mul(0.2), shade: shade.clamp(-1, 1), churn };
}

// ---------- spray ----------
function buildSpray(scene) {
  const n = quality === "low" ? 32 : 96;
  const m = new THREE.MeshStandardNodeMaterial({ color: "#d3c8b0", roughness: 0.2, metalness: 0, transparent: true, opacity: 0.7, depthWrite: false });
  if (quality !== "low") m.mrtNode = mrt({ aoMask: vec4(0, 0, 0, 0.7) });   // keep GTAO off the specks (see rain.js)
  const mesh = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 1), m, n);
  mesh.layers.set(MIRROR_SKIP);   // the reflection pass renders without the AO targets
  mesh.frustumCulled = false;
  mesh.castShadow = false;
  mesh.count = 0; mesh.visible = false; mesh.name = "wading spray";   // (none yet: with street level's shaders, not the map's, which it came in after)
  mesh.renderOrder = 3;
  scene.add(mesh);
  spray = { mesh, p: Array.from({ length: n }, () => ({ live: false, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, s: 0, floor: 0 })), next: 0 };
}

const M = new THREE.Matrix4(), Q = new THREE.Quaternion(), V = new THREE.Vector3(), SC = new THREE.Vector3();
let seed = 7;
const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);

function throwSpray(x, y, z, k, hx, hz) {
  const n = Math.round(spray.p.length * 0.3 * k);
  for (let i = 0; i < n; i++) {
    const s = spray.p[spray.next]; spray.next = (spray.next + 1) % spray.p.length;
    const a = rnd() * TAU, out = 0.25 + rnd() * 0.7, up = (0.9 + rnd() * 1.6) * (0.6 + 0.4 * k);
    Object.assign(s, { live: true, x: x + Math.cos(a) * 0.12, y: y + 0.02, z: z + Math.sin(a) * 0.12,
      vx: Math.cos(a) * out + hx * 0.8, vy: up, vz: Math.sin(a) * out + hz * 0.8, s: 0.003 + rnd() * rnd() * 0.012 * (0.6 + k), floor: y });
  }
}

function moveSpray(dt) {
  let n = 0;
  for (const s of spray.p) {
    if (!s.live) continue;
    s.vy -= 9.8 * dt; s.x += s.vx * dt; s.y += s.vy * dt; s.z += s.vz * dt;
    if (s.y < s.floor && s.vy < 0) { s.live = false; continue; }
    // Stretched a little along their flight, as a drop in motion reads.
    const sp = Math.hypot(s.vx, s.vy, s.vz);
    Q.setFromUnitVectors(V.set(0, 1, 0), V.set(s.vx, s.vy, s.vz).divideScalar(sp || 1));
    M.compose(V.set(s.x, s.y, s.z), Q, SC.set(s.s, s.s * (1 + Math.min(2, sp * 0.5)), s.s));
    spray.mesh.setMatrixAt(n++, M);
  }
  spray.mesh.count = n; spray.mesh.visible = n > 0;
  sendFirst(spray.mesh.instanceMatrix, n);
}

// ---------- each frame ----------
// w: the walker (walk.js); on: walking and landed. dt in seconds.
export function updateWake(dt, w, on, scene) {
  if (!rings) makeRings();
  if (!spray) buildSpray(scene);
  updateObstacles(on ? w : null, dt);
  if (!on || dt <= 0) {
    if (lastX !== null) { for (const r of rings) { r.age = LIFE; r.u.value.w = 0; } uLeg.value.z = 0; spray.mesh.count = 0; spray.mesh.visible = false; for (const s of spray.p) s.live = false; }
    lastX = null;
    return;
  }
  if (lastX === null) { lastX = w.x; lastZ = w.z; stride = 0; }
  const mx = w.x - lastX, mz = w.z - lastZ, md = Math.hypot(mx, mz);
  lastX = w.x; lastZ = w.z;
  const jump = md > 5;                                   // a jump on the mini-map, not a step
  const vx = jump ? 0 : mx / dt, vz = jump ? 0 : mz / dt;
  const fu = w.u || 0, fv = w.v || 0;
  uFlow.value.set(fu, fv);
  // Speed through the water: the walker's own movement against the current. Swimming, the current carries
  // you (walk.js moves a swimmer at 0.8 of it), so only the stroke counts.
  const k = w.swimming ? 0.8 : 1, rx = vx - fu * k, rz = vz - fv * k, rel = Math.hypot(rx, rz);
  const wet = smoothstep01(0.03, 0.2, w.depth);
  const amp = wet * smoothstep01(0.06, 0.9, rel) * (w.swimming ? 0.7 : 1);
  uLeg.value.set(w.x, w.z, w.swimming ? 0 : wet * smoothstep01(0.1, 0.8, rel) * 0.8, 0);

  for (const r of rings) {
    r.age = Math.min(LIFE, r.age + dt);
    const f = 1 - r.age / LIFE;
    r.u.value.set(r.x, r.z, r.age, r.a0 * f * f / Math.sqrt(1 + 2 * r.age));
  }
  const emit = (x, z, a) => {
    let o = rings[0];
    for (const r of rings) if (r.age > o.age) o = r;
    Object.assign(o, { x, z, age: 0, a0: a });
    o.u.value.set(x, z, 0, a);
  };
  clock += dt;
  if (clock >= every) { clock %= every; if (amp > 0.02) emit(w.x, w.z, amp); }

  // A stride (0.78 m, or a 1.6 m stroke swimming, as the footsteps in sound.js): a stronger ring and spray at the foot.
  if (!jump && wet > 0) stride += md;
  if (!wet) stride = 0;
  if (stride >= (w.swimming ? 1.6 : 0.78)) {
    stride = 0; foot = -foot;
    const sy = Math.sin(w.yaw), cy = Math.cos(w.yaw);
    const fx = w.x - sy * 0.4 + cy * 0.14 * foot, fz = w.z - cy * 0.4 - sy * 0.14 * foot;
    const surface = groundAt(fx, fz) + w.depth * W.vex;
    // Most spray shin to thigh deep; little at the ankle, less past the waist (legs push water, they don't kick it).
    const deep = w.swimming ? 0.5 : smoothstep01(0.03, 0.25, w.depth) * (1 - 0.6 * smoothstep01(0.9, 1.3, w.depth));
    const fast = smoothstep01(0.2, 2.5, Math.hypot(vx, vz));
    emit(fx, fz, Math.min(1.4, deep * (0.7 + 0.7 * fast)));
    throwSpray(fx, surface, fz, deep * (0.45 + 0.75 * fast), vx, vz);
  }
  // A fast current breaking on a post or trunk throws up a few drops (from about 0.9 m/s, rare in the model's streets).
  for (const o of standing) if (o.v > 0.9 && rnd() < dt * 5 * (o.v - 0.8) && Math.hypot(o.x - w.x, o.z - w.z) < 14)
    throwSpray(o.x - o.ux * (o.r + 0.05), o.y * W.vex, o.z - o.uz * (o.r + 0.05), 0.12, o.ux * 0.2, o.uz * 0.2);
  moveSpray(dt);
}

function smoothstep01(a, b, x) { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); }
