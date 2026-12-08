// Walk mode: a person standing in the model. Eyes 1.65 m above the drawn ground; drag to look, WASD or the
// arrow keys (or the touch stick) to move, Shift to run. Water slows you in proportion to its depth; past
// chest height you are swimming and the modelled current carries you. House and building walls block you; fences, tanks
// and trees don't (they are scenery). Depth and velocity are read from the same model fields the water is
// drawn from, so what you see at your feet and what the gauge says agree.
import { camera, controls, view } from "../render/engine.js";
import { S } from "../sim/solver.js";
import { flow } from "../sim/client.js";
import { W, groundAt, sampleCells } from "../world/layout.js";
import { occupied } from "../world/houses.js";
import { pushOut } from "../world/city.js";

const EYE = 1.65, RADIUS = 0.35, WALK = 1.4, RUN = 4, SWIM_DEPTH = 1.3, LOOK = 0.0045;

export const walker = { active: false, x: 0, z: 0, yaw: 0, pitch: 0, depth: 0, u: 0, v: 0, swimming: false };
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
  pushOut(walker, RADIUS);
  const lx = S.NX * S.DX / 2 - 3, lz = S.NY * S.DX / 2 - 3;
  walker.x = Math.max(-lx, Math.min(lx, walker.x));
  walker.z = Math.max(-lz, Math.min(lz, walker.z));
}

function sense() {
  walker.depth = Math.max(0, depthAt(walker.x, walker.z));
  [walker.u, walker.v] = walker.depth > 0.01 ? velAt(walker.x, walker.z) : [0, 0];
  walker.swimming = walker.depth > SWIM_DEPTH;
}

// yaw: radians, 0 facing north (−z), increasing anticlockwise; omitted, keep facing the way the map view looked.
export function enterWalk(x, z, yaw) {
  saved = { pos: camera.position.clone(), target: controls.target.clone(), fov: camera.fov };
  const d = controls.target.clone().sub(camera.position);
  walker.yaw = yaw ?? Math.atan2(-d.x, -d.z);
  walker.pitch = -0.05;
  walker.x = x; walker.z = z;
  collide(); sense();
  eyeY = groundAt(walker.x, walker.z) + EYE;
  walker.active = true;
  view.orbit = false; view.tilt = false; controls.enabled = false;
  camera.fov = 62; camera.near = 0.1; camera.updateProjectionMatrix();
  camera.rotation.order = "YXZ";
  place();
}

export function exitWalk() {
  if (!walker.active) return;
  walker.active = false; keys.clear(); stick.x = stick.y = 0;
  camera.fov = saved.fov; camera.near = 0.5; camera.updateProjectionMatrix();
  camera.position.copy(saved.pos); controls.target.copy(saved.target);
  camera.up.set(0, 1, 0); camera.lookAt(controls.target);
  view.orbit = true; view.tilt = true; controls.enabled = true;
  controls.update();
}

export function teleport(x, z) { walker.x = x; walker.z = z; collide(); sense(); eyeY = groundAt(x, z) + EYE; }

export function look(dx, dy) {
  walker.yaw -= dx * LOOK;
  walker.pitch = Math.max(-1.35, Math.min(1.2, walker.pitch - dy * LOOK));
}

function place() {
  camera.position.set(walker.x, eyeY, walker.z);
  camera.rotation.set(walker.pitch, walker.yaw, 0, "YXZ");
}

export function updateWalk(dt) {
  if (!walker.active) return;
  const k = c => keys.has(c);
  let fwd = (k("KeyW") || k("ArrowUp") ? 1 : 0) - (k("KeyS") || k("ArrowDown") ? 1 : 0) + stick.y;
  let side = (k("KeyD") || k("ArrowRight") ? 1 : 0) - (k("KeyA") || k("ArrowLeft") ? 1 : 0) + stick.x;
  const len = Math.hypot(fwd, side);
  if (len > 1) { fwd /= len; side /= len; }

  sense();
  let speed = k("ShiftLeft") || k("ShiftRight") ? RUN : WALK;
  if (walker.swimming) speed = 0.7;
  else if (walker.depth > 0.05) speed *= Math.max(0.2, 1 - walker.depth / 1.1);   // wading drags
  const sy = Math.sin(walker.yaw), cy = Math.cos(walker.yaw);
  walker.x += (-sy * fwd + cy * side) * speed * dt;
  walker.z += (-cy * fwd - sy * side) * speed * dt;
  if (walker.swimming) { walker.x += walker.u * 0.8 * dt; walker.z += walker.v * 0.8 * dt; }   // swept along
  collide(); sense();

  // Eyes stay 1.65 m above the ground; out of your depth they ride just above the surface instead.
  const ground = groundAt(walker.x, walker.z), surface = ground + walker.depth * W.vex;
  const want = walker.depth > EYE - 0.3 ? surface + 0.3 : ground + EYE;
  eyeY += (want - eyeY) * Math.min(1, dt * 8);
  place();
}

addEventListener("keydown", e => {
  if (!walker.active || e.target.closest?.("input, textarea, select, [contenteditable]")) return;
  if (/^(Key[WASD]|Arrow\w+|Shift\w+)$/.test(e.code)) { keys.add(e.code); if (e.code.startsWith("Arrow")) e.preventDefault(); }
});
addEventListener("keyup", e => keys.delete(e.code));
addEventListener("blur", () => keys.clear());
