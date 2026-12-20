// Walk mode: a person standing in the model. Eyes 1.65 m above the drawn ground; drag to look, WASD or the
// arrow keys (or the touch stick) to move, Shift to run. People on the footpaths are in the way too (they step aside). Water slows you in proportion to its depth; past
// chest height you are swimming and the modelled current carries you. House and building walls block you; fences, tanks
// and trees don't (they are scenery). Depth and velocity are read from the same model fields the water is
// drawn from, so what you see at your feet and what the gauge says agree.
// Going in, the camera swoops down from the map view to eye height, gliding forward onto the spot; leaving, it
// rises over the spot and flies back to the view it left. Reduced motion cuts instead.
import * as THREE from "three/webgpu";
import { camera, controls, view } from "../render/engine.js";
import { S } from "../sim/solver.js";
import { flow } from "../sim/client.js";
import { W, groundAt, sampleCells } from "../world/layout.js";
import { standAt } from "../world/kerb.js";
import { occupied } from "../world/houses.js";
import { pushOut } from "../world/city.js";
import { keepOffPeople } from "../world/people.js";

const EYE = 1.65, RADIUS = 0.35, WALK = 1.4, RUN = 4, SWIM_DEPTH = 1.3, LOOK = 0.0045;

// held: look around but don't move (ui/watch.js, watching the water rise at a door): no steps, no drift.
export const walker = { active: false, flying: false, held: false, x: 0, z: 0, yaw: 0, pitch: 0, depth: 0, u: 0, v: 0, swimming: false };
export const stick = { x: 0, y: 0 };            // touch stick: x strafe, y forward, each −1…1
const keys = new Set();
let saved = null, eyeY = 0;

const depthAt = (x, z) => sampleCells(x, z, c => S.h[c]);
const velAt = (x, z) => {
  if (flow.vel.length !== S.NX * S.NY * 2) return [0, 0];
  return [sampleCells(x, z, c => flow.vel[c * 2]), sampleCells(x, z, c => flow.vel[c * 2 + 1])];
};

// Push the walker's circle out of any house or CBD building walls, and keep them on the tile.
function collide() {
  for (const o of occupied) {
    const dx = walker.x - o.x, dz = walker.z - o.z;
    if (dx * dx + dz * dz > 400) continue;
    let lx = dx * o.cs - dz * o.sn, lz = dx * o.sn + dz * o.cs;
    const ex = o.bw + RADIUS, ez = o.bd + RADIUS;
    if (Math.abs(lx) >= ex || Math.abs(lz) >= ez) continue;
    if (ex - Math.abs(lx) < ez - Math.abs(lz)) lx = Math.sign(lx || 1) * ex; else lz = Math.sign(lz || 1) * ez;
    walker.x = o.x + lx * o.cs + lz * o.sn;
    walker.z = o.z - lx * o.sn + lz * o.cs;
  }
  const q = keepOffPeople(walker.x, walker.z, RADIUS);   // people on the footpath: a body's width, as they keep from you
  walker.x = q.x; walker.z = q.z;
  pushOut(walker, RADIUS);                                 // walls last: they win
  const lx = S.NX * S.DX / 2 - 3, lz = S.NY * S.DX / 2 - 3;
  walker.x = Math.max(-lx, Math.min(lx, walker.x));
  walker.z = Math.max(-lz, Math.min(lz, walker.z));
}

function sense() {
  walker.depth = Math.max(0, depthAt(walker.x, walker.z));
  [walker.u, walker.v] = walker.depth > 0.01 ? velAt(walker.x, walker.z) : [0, 0];
  walker.swimming = walker.depth > SWIM_DEPTH;
}

// ---------- the swoop in and out ----------
// A cubic Bézier from p0 to p3 through control points c1 and c2; the camera looks from `look0` toward `mid` (the
// spot on the ground) over the first half and on to `look1` over the second, and the field of view eases between.
const still = matchMedia("(prefers-reduced-motion: reduce)");
const ease = t => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);
let swoop = null;
export const swooping = () => swoop !== null;   // flying down into walk mode or back out of it
const V = () => new THREE.Vector3();

function bezier(s, k, out) {
  const a = (1 - k) ** 3, b = 3 * (1 - k) ** 2 * k, c = 3 * (1 - k) * k * k, d = k ** 3;
  return out.set(0, 0, 0).addScaledVector(s.p0, a).addScaledVector(s.c1, b).addScaledVector(s.c2, c).addScaledVector(s.p3, d);
}
const aim = V(), tmp = V();
function fly(s) {
  s.u = 0;
  s.dur = still.matches ? 0.001 : THREE.MathUtils.clamp(1.3 + s.p0.distanceTo(s.p3) / 700, 1.8, 3.2);
  camera.rotation.order = "XYZ";
  swoop = s;
}

// Drive the swoop; once a frame, walking or not (the climb out runs after walking has ended).
export function updateSwoop(dt) {
  if (!swoop) return;
  const s = swoop;
  s.u = Math.min(1, s.u + dt / s.dur);
  const k = ease(s.u);
  camera.position.copy(bezier(s, k, tmp));
  if (s.u < 0.5) aim.lerpVectors(s.look0, s.mid, ease(s.u * 2)); else aim.lerpVectors(s.mid, s.look1, ease(s.u * 2 - 1));
  camera.up.set(0, 1, 0);
  camera.lookAt(aim);
  camera.fov = THREE.MathUtils.lerp(s.fov0, s.fov1, k); camera.updateProjectionMatrix();
  if (s.u < 1) return;
  swoop = null;
  s.done();
}

const forward = (yaw, pitch) => new THREE.Vector3(-Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch));

// yaw: radians, 0 facing north (−z), increasing anticlockwise; omitted, keep facing the way the map view looked.
// fly: swoop down from the map view (false cuts straight to eye height).
export function enterWalk(x, z, yaw, fly_ = true) {
  if (!walker.active && !swoop) saved = { pos: camera.position.clone(), target: controls.target.clone(), fov: camera.fov };
  const d = controls.target.clone().sub(camera.position);
  walker.yaw = yaw ?? Math.atan2(-d.x, -d.z);
  walker.pitch = -0.05;
  walker.x = x; walker.z = z;
  collide(); sense();
  eyeY = standAt(walker.x, walker.z) + EYE;
  walker.active = true;
  view.orbit = false; view.tilt = false; controls.enabled = false;
  const land = () => {
    walker.flying = false;
    camera.fov = 62; camera.near = 0.1; camera.updateProjectionMatrix();
    camera.rotation.order = "YXZ";
    place();
  };
  if (!fly_) { swoop = null; land(); return; }
  // Down from the view, coming in from behind the spot so the last moment is a short glide forward at eye height.
  walker.flying = true;
  const p3 = new THREE.Vector3(walker.x, eyeY, walker.z), p0 = camera.position.clone(), H = Math.max(10, p0.y - p3.y);
  const f = forward(walker.yaw, 0), fwd = forward(walker.yaw, walker.pitch);
  const flat = p3.clone().sub(p0).setY(0);
  fly({
    p0, p3,
    c1: p0.clone().addScaledVector(flat, 0.45).setY(p0.y - H * 0.25),
    c2: p3.clone().addScaledVector(f, -Math.min(60, H * 0.4)).setY(p3.y + Math.min(40, H * 0.15)),
    look0: controls.target.clone(), mid: new THREE.Vector3(walker.x, eyeY - EYE, walker.z), look1: p3.clone().addScaledVector(fwd, 40),
    fov0: camera.fov, fov1: 62, done: land,
  });
}

// fly: rise over the spot and fly back to the view walking started from (false cuts back).
export function exitWalk(fly_ = true) {
  if (!walker.active) return;
  walker.active = false; walker.flying = false; walker.held = false; keys.clear(); stick.x = stick.y = 0;
  swoop = null;
  const back = () => {
    camera.fov = saved.fov; camera.near = 0.5; camera.updateProjectionMatrix();
    camera.position.copy(saved.pos); controls.target.copy(saved.target);
    camera.up.set(0, 1, 0); camera.lookAt(controls.target);
    view.orbit = true; view.tilt = true; controls.enabled = true;
    controls.update();
  };
  if (!fly_) { back(); return; }
  camera.near = 0.5; camera.updateProjectionMatrix();
  const p0 = camera.position.clone(), p3 = saved.pos.clone(), H = Math.max(10, p3.y - p0.y);
  const dir = new THREE.Vector3(); camera.getWorldDirection(dir);
  fly({
    p0, p3,
    c1: p0.clone().setY(p0.y + Math.min(60, H * 0.3)),
    c2: p3.clone().addScaledVector(p0.clone().sub(p3).setY(0), 0.35).setY(p3.y - H * 0.1),
    look0: p0.clone().addScaledVector(dir, 40), mid: new THREE.Vector3(walker.x, groundAt(walker.x, walker.z), walker.z), look1: saved.target.clone(),
    fov0: camera.fov, fov1: saved.fov, done: back,
  });
}

export function teleport(x, z) { if (walker.flying) return; walker.x = x; walker.z = z; collide(); sense(); eyeY = standAt(x, z) + EYE; }

export function look(dx, dy) {
  if (walker.flying) return;
  walker.yaw -= dx * LOOK;
  walker.pitch = Math.max(-1.35, Math.min(1.2, walker.pitch - dy * LOOK));
}

function place() {
  camera.position.set(walker.x, eyeY, walker.z);
  camera.rotation.set(walker.pitch, walker.yaw, 0, "YXZ");
}

export function updateWalk(dt) {
  if (!walker.active || walker.flying) return;
  const k = c => keys.has(c);
  let fwd = (k("KeyW") || k("ArrowUp") ? 1 : 0) - (k("KeyS") || k("ArrowDown") ? 1 : 0) + stick.y;
  let side = (k("KeyD") || k("ArrowRight") ? 1 : 0) - (k("KeyA") || k("ArrowLeft") ? 1 : 0) + stick.x;
  if (walker.held) fwd = side = 0;
  const len = Math.hypot(fwd, side);
  if (len > 1) { fwd /= len; side /= len; }

  sense();
  let speed = k("ShiftLeft") || k("ShiftRight") ? RUN : WALK;
  if (walker.swimming) speed = 0.7;
  else if (walker.depth > 0.05) speed *= Math.max(0.2, 1 - walker.depth / 1.1);   // wading drags
  const sy = Math.sin(walker.yaw), cy = Math.cos(walker.yaw);
  walker.x += (-sy * fwd + cy * side) * speed * dt;
  walker.z += (-cy * fwd - sy * side) * speed * dt;
  if (walker.swimming && !walker.held) { walker.x += walker.u * 0.8 * dt; walker.z += walker.v * 0.8 * dt; }   // swept along
  collide(); sense();

  // Eyes stay 1.65 m above the ground; out of your depth they ride just above the surface instead.
  const ground = groundAt(walker.x, walker.z), surface = ground + walker.depth * W.vex, under = standAt(walker.x, walker.z);
  // Held (watching the water rise at a door), the eyes stay at least 0.9 m above the water, so the wall and the line on
  // it stay in view as the water passes head height.
  const want = walker.held ? Math.max(under + EYE, surface + 0.9) : walker.depth > EYE - 0.3 ? surface + 0.3 : under + EYE;
  eyeY += (want - eyeY) * Math.min(1, dt * 8);
  place();
}

addEventListener("keydown", e => {
  if (!walker.active || e.target.closest?.("input, textarea, select, [contenteditable]")) return;
  if (/^(Key[WASD]|Arrow\w+|Shift\w+)$/.test(e.code)) { keys.add(e.code); if (e.code.startsWith("Arrow")) e.preventDefault(); }
});
addEventListener("keyup", e => keys.delete(e.code));
addEventListener("blur", () => keys.clear());
