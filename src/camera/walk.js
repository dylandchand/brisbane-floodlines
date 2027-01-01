// Walk mode: a person standing in the model. Eyes 1.65 m above the drawn ground; drag to look (or click, and the
// mouse looks until Esc: walkhud.js), W and S or ↑ and ↓ (or the touch stick) to walk, A and D to step aside, ← and →
// or Q and E to turn, Shift to run. Water slows you in proportion to its depth; past chest height you are swimming and
// the modelled current carries you. House and building walls block you, and so do the street's solid things (trunks,
// posts, benches, shelters, kiosks, fences, piers, cars: camera/solids.js) and people (they step aside); you slide
// along them. A railing round the tile's rim (camera/rim.js) stops you at its edge. Depth and velocity are read from
// the same model fields the water is drawn from, so what you see at your feet and what the gauge says agree.
// The body: you speed up over about 0.3 s and stop over 0.2 s; the head rises and falls with each step (a 0.78 m
// stride walking, longer running), no two steps quite alike, landing quicker than it rises; it sways and rolls a little,
// lurches wading and rises and falls swimming; a kerb up takes 0.15 s and a kerb down dips the eyes a few centimetres;
// running widens the view a little; standing still, a breath lifts the eyes a few millimetres (not on phones). "Head
// movement while walking" (Settings; off by default under reduced motion) turns all of that off but the easing.
// Going in, the camera swoops down from the map view to eye height, gliding forward onto the spot; leaving, it
// rises over the spot and flies back to the view it left. Reduced motion cuts instead.
import * as THREE from "three/webgpu";
import { camera, controls, view, quality } from "../render/engine.js";
import { S } from "../sim/solver.js";
import { flow } from "../sim/client.js";
import { W, groundAt, evenAt, sampleCells } from "../world/layout.js";
import { drawnDepthAt, surfaceOver } from "../water/field.js";
import { standAt } from "../world/kerb.js";
import { occupied } from "../world/houses.js";
import { pushOut } from "../world/city.js";
import { keepOffPeople } from "../world/people.js";
import { topOver } from "../water/standin.js";
import { pushOffSolids } from "./solids.js";
import { rimHalf, updateRim } from "./rim.js";
import { surfaceAt, pushOffDecks, pushOffPosts, DROP } from "./decks.js";

const EYE = 1.65, RADIUS = 0.35, WALK = 1.4, RUN = 4, SWIM_DEPTH = 1.3, LOOK = 0.0045;
const TURN = Math.PI / 2;                       // ← → and Q E: 90° a second
const UP = 10, DOWN = 15;                       // speed eases in (95% in 0.3 s) and out (0.2 s)
const STEP = 20;                                // a kerb or step up: 95% in 0.15 s
const FOV = 62, WIDEN = 4 / 62;                 // the view's height in degrees (Settings can change it), and the share running adds
const STRIDE = 0.78, STRIDE_RUN = 1.54, STROKE = 1.6;   // one footfall each
const RISE = 0.62;                              // the share of a step the head spends rising; it lands in the rest
const UNEVEN = { bob: 0.25, sway: 0.25, length: 0.07 }; // steps differ: up to this much shallower, narrower, and longer or shorter
const STILL = 1, INHALE = 0.42;                 // s of standing before the breath starts; the share of it breathing in

// held: look around but don't move (ui/watch.js, watching the water rise at a door): no steps, no drift.
// feet: the height of what you stand on (the ground, or a deck: camera/decks.js); deck: its name ("" unnamed) while
// on a deck, else null.
// directed: a flood story shot has the camera (camera/direct.js); the walker stands under it.
export const walker = { active: false, flying: false, held: false, directed: false, x: 0, z: 0, yaw: 0, pitch: 0, depth: 0, u: 0, v: 0, swimming: false, feet: 0, deck: null };
export const stick = { x: 0, y: 0 };            // touch stick: x strafe, y forward, each −1…1
const keys = new Set();
let saved = null, eyeY = 0;

// Head movement while walking (Settings), on unless the visitor asks for reduced motion; how fast the mouse turns you (1: a
// quarter of a degree a pixel); the height of the view in degrees. settings.js remembers all three.
export const feel = { bob: !matchMedia("(prefers-reduced-motion: reduce)").matches, mouse: 1, fov: FOV };
export const setWalkFeel = on => { feel.bob = !!on; };
// The stride: `phase` counts footfalls (each whole number is one: a foot down, the head at its lowest), `steps` the whole
// ones so far, which the footsteps' sound goes by (sound.js). `length` is the stride now (m).
export const stride = { phase: 0, steps: 0, length: STRIDE };
// The body's state: velocity over the ground (world m/s), turning rate, the head's bob, the kerb dip, the field of view.
let vx = 0, vz = 0, turnV = 0, amp = 0, run = 0, swimT = 0, dip = 0, dipV = 0, lastWant = NaN, fovNow = FOV;
let stood = 0, breaths = 0, breath = 0;         // s stood still, breaths since (the fraction: how far through one), the eyes' lift (m)
const bob = { y: 0, side: 0, roll: 0 };
export const walkBody = () => ({ speed: Math.hypot(vx, vz), turn: turnV, amp, run, bob: { ...bob }, dip, breath, fov: fovNow, eyeY, stride: { ...stride } });
// The story's street shots (camera/direct.js) keep the lens they were framed for.
const lensFov = () => (walker.directed ? FOV : feel.fov);

// How step (or breath) n differs from the next: 0…1, always the same for the same n, so nothing has to be kept. k: which trait.
const odd = (n, k) => { const x = Math.sin(n * 12.9898 + k * 78.233) * 43758.5453; return x - Math.floor(x); };
// Up from 0 to 1 over the first `rise` of a beat and back over the rest, level at both ends and at the top.
const arc = (s, rise) => (1 - Math.cos(Math.PI * (s < rise ? s / rise : (1 - s) / (1 - rise)))) / 2;

const depthAt = (x, z) => sampleCells(x, z, c => S.h[c]);
const velAt = (x, z) => {
  if (flow.vel.length !== S.NX * S.NY * 2) return [0, 0];
  return [sampleCells(x, z, c => flow.vel[c * 2]), sampleCells(x, z, c => flow.vel[c * 2 + 1])];
};

// Push the walker's circle out of any house or CBD building walls, the street's solid things and cars, and keep
// them on the tile, inside the rim's railing.
const onDeck = () => walker.deck !== null;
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
  // On a deck the street's things and people are below you; only cars on decks (and parapets, decks) count.
  pushOffSolids(walker, RADIUS, walker.feet, onDeck());   // trunks, posts, furniture, fences, piers, cars
  pushOffDecks(walker, RADIUS, walker.feet);              // parapets at your level, decks too low to walk under
  pushOffPosts(walker, RADIUS, walker.feet);              // masts, posts and rails on the hand-drawn bridges
  { const q = keepOffPeople(walker.x, walker.z, RADIUS, walker.feet); walker.x = q.x; walker.z = q.z; }   // people at your level: a body's width, as they keep from you
  pushOut(walker, RADIUS, walker.feet);                   // walls last: they win
  const [hx, hz] = rimHalf(), lx = hx - RADIUS - 0.05, lz = hz - RADIUS - 0.05;   // the rail at the rim
  walker.x = Math.max(-lx, Math.min(lx, walker.x));
  walker.z = Math.max(-lz, Math.min(lz, walker.z));
}

function sense() {
  // (On a footpath drawn evened out, the water drawn at your feet, or the card would say dry with your ankles under.)
  walker.depth = Math.max(0, evenAt(walker.x, walker.z) ? drawnDepthAt(walker.x, walker.z) : depthAt(walker.x, walker.z), surfaceOver(walker.x, walker.z, groundAt(walker.x, walker.z) / W.vex));
  // On a deck: the water's surface less your feet (dry on a bridge over a flooded street, wading on a boardwalk
  // the river has come over).
  if (onDeck()) walker.depth = Math.max(0, groundAt(walker.x, walker.z) / W.vex + walker.depth - walker.feet / W.vex);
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
// Whether a swoop keeps a metre over everything that stands (topOver: roofs, crowns and decks), down to the last few metres.
function clearWay(s) {
  for (let n = 1; n < 40; n++) {
    bezier(s, n / 40, tmp);
    if (Math.hypot(tmp.x - s.p3.x, tmp.z - s.p3.z) < 4) continue;
    if (tmp.y < topOver(tmp.x, tmp.z) + 1) return false;
  }
  return true;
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
// level: the height of a deck picked to stand on (omitted: the ground).
export function enterWalk(x, z, yaw, fly_ = true, level = null) {
  if (!walker.active && !swoop) saved = { pos: camera.position.clone(), target: controls.target.clone(), fov: camera.fov };
  const d = controls.target.clone().sub(camera.position);
  walker.yaw = yaw ?? Math.atan2(-d.x, -d.z);
  walker.pitch = -0.05;
  walker.x = x; walker.z = z;
  stand(level);
  still_();
  walker.active = true;
  view.orbit = false; view.tilt = false; controls.enabled = false;
  const land = () => {
    walker.flying = false;
    camera.fov = fovNow = lensFov(); camera.near = 0.1; camera.updateProjectionMatrix();
    camera.rotation.order = "YXZ";
    place();
  };
  if (!fly_) { swoop = null; land(); return; }
  // Down from the view, coming in from behind the spot so the last moment is a short glide forward at eye height.
  walker.flying = true;
  const p3 = new THREE.Vector3(walker.x, eyeY, walker.z), p0 = camera.position.clone(), H = Math.max(10, p0.y - p3.y);
  const f = forward(walker.yaw, 0), fwd = forward(walker.yaw, walker.pitch);
  const flat = p3.clone().sub(p0).setY(0);
  // The long glide first; where that way passes through a building or a crown, one that comes in shorter, higher and more from above.
  const way = (back, up, along, sink) => ({ p0, p3, c1: p0.clone().addScaledVector(flat, along).setY(p0.y - H * sink), c2: p3.clone().addScaledVector(f, -Math.min(back, H * 0.4)).setY(p3.y + Math.min(up, H * 0.6)) });
  const ways = [[60, Math.min(40, H * 0.15), 0.45, 0.25], [30, 30, 0.6, 0.15], [14, 45, 0.75, 0.05], [8, 80, 0.9, 0], [3, 140, 0.97, -0.05]].map(a => way(...a));
  const { c1, c2 } = ways.find(clearWay) || ways[ways.length - 1];
  fly({
    p0, p3, c1, c2,
    look0: controls.target.clone(), mid: new THREE.Vector3(walker.x, eyeY - EYE, walker.z), look1: p3.clone().addScaledVector(fwd, 40),
    fov0: camera.fov, fov1: lensFov(), done: land,
  });
}

// fly: rise over the spot and fly back to the view walking started from (false cuts back).
export function exitWalk(fly_ = true) {
  if (!walker.active) return;
  walker.active = false; walker.flying = false; walker.held = false; keys.clear(); stick.x = stick.y = 0;
  swoop = null; still_(); updateRim(false);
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

export function teleport(x, z, level = null) { if (walker.flying) return; walker.x = x; walker.z = z; stand(level); still_(); }
// Put the walker on what is at (x, z): the deck at `level`, or the ground.
function stand(level) {
  walker.feet = level ?? standAt(walker.x, walker.z); walker.deck = null;
  const s0 = surfaceAt(walker.x, walker.z, walker.feet); walker.feet = s0.y; walker.deck = s0.deck;
  eyeY = 0; collide(); sense();
  const s1 = surfaceAt(walker.x, walker.z, walker.feet); walker.feet = s1.y; walker.deck = s1.deck;
  eyeY = walker.feet + EYE;
}

// Standing still: no speed, no bob, dip or breath (entering, leaving, a jump).
function still_() { vx = vz = turnV = amp = run = dip = dipV = stood = breaths = breath = 0; lastWant = NaN; bob.y = bob.side = bob.roll = 0; }

// mouse: turned by a mouse (not a finger), at the speed chosen in Settings. Straight on, never smoothed: smoothing is delay.
export function look(dx, dy, mouse = false) {
  if (walker.flying) return;
  const k = mouse ? LOOK * feel.mouse : LOOK;
  walker.yaw -= dx * k;
  walker.pitch = Math.max(-1.35, Math.min(1.2, walker.pitch - dy * k));
}

// The camera at the eyes, moved by the bob (up and down, and sideways along the walker's right), the kerb dip and the breath.
function place() {
  const on = feel.bob ? 1 : 0, cy = Math.cos(walker.yaw), sy = Math.sin(walker.yaw);
  camera.position.set(walker.x + cy * bob.side * on, eyeY + (bob.y + dip + breath) * on, walker.z - sy * bob.side * on);
  camera.rotation.set(walker.pitch, walker.yaw, bob.roll * on, "YXZ");
}

const approach = (k, dt) => 1 - Math.exp(-k * dt);

// Standing still for a second, the eyes rise and sink 3 to 5 mm about every 4 s; the first step ends it within 0.1 s. Not on
// the phone tier, which rests when nothing moves (main.js): a breath there would be a reason to keep drawing.
function breathe(still, dt) {
  stood = still && feel.bob && quality !== "low" ? stood + dt : 0;
  if (stood > STILL) {
    const n = Math.floor(breaths);
    breath = (0.003 + 0.002 * odd(n, 5)) * arc(breaths - n, INHALE);
    breaths += dt / (3.6 + 0.8 * odd(n, 6));
  } else if (breath) { breaths = Math.ceil(breaths); breath *= Math.exp(-30 * dt); if (breath < 1e-5) breath = 0; }
}

export function updateWalk(dt) {
  if (!walker.active || walker.flying) return;
  dt = Math.min(dt, 0.1);
  const k = c => keys.has(c);
  let fwd = (k("KeyW") || k("ArrowUp") ? 1 : 0) - (k("KeyS") || k("ArrowDown") ? 1 : 0) + stick.y;
  let side = (k("KeyD") ? 1 : 0) - (k("KeyA") ? 1 : 0) + stick.x;
  const turn = (k("ArrowLeft") || k("KeyQ") ? 1 : 0) - (k("ArrowRight") || k("KeyE") ? 1 : 0);
  if (walker.held) fwd = side = 0;
  const len = Math.hypot(fwd, side);
  if (len > 1) { fwd /= len; side /= len; }

  // Turning from the keys, eased in and out (a tenth of a second or so), anticlockwise for ←.
  turnV += (turn * TURN - turnV) * approach(14, dt);
  walker.yaw += turnV * dt;

  sense();
  const running = k("ShiftLeft") || k("ShiftRight");
  let speed = running ? RUN : WALK;
  if (walker.swimming) speed = 0.7;
  else if (walker.depth > 0.05) speed *= Math.max(0.2, 1 - walker.depth / 1.1);   // wading drags
  const sy = Math.sin(walker.yaw), cy = Math.cos(walker.yaw);
  // Speed eases toward what the keys ask: in over about 0.3 s, out over 0.2 s.
  const tx = (-sy * fwd + cy * side) * speed, tz = (-cy * fwd - sy * side) * speed;
  const a = approach(Math.hypot(tx, tz) >= Math.hypot(vx, vz) ? UP : DOWN, dt);
  vx += (tx - vx) * a; vz += (tz - vz) * a;
  const x0 = walker.x, z0 = walker.z;
  let dx = vx * dt, dz = vz * dt;
  const drift = walker.swimming && !walker.held;
  if (drift) { dx += walker.u * 0.8 * dt; dz += walker.v * 0.8 * dt; }   // swept along
  walker.x += dx; walker.z += dz;
  collide();
  // Don't step off an edge: if what is under you now is more than DROP below your feet (off a deck without a
  // parapet, over a retaining wall), keep the part of the move that doesn't, or none of it.
  let sup = surfaceAt(walker.x, walker.z, walker.feet);
  if (sup.y < walker.feet - DROP && !walker.swimming) {
    const nx = walker.x, nz = walker.z;
    let ok = false;
    for (const [tx, tz] of [[nx, z0], [x0, nz]]) {
      if (surfaceAt(tx, tz, walker.feet).y >= walker.feet - DROP) { walker.x = tx; walker.z = tz; ok = true; break; }
    }
    if (!ok) { walker.x = x0; walker.z = z0; }
    sup = surfaceAt(walker.x, walker.z, walker.feet);
  }
  walker.feet = sup.y; walker.deck = sup.deck;
  // Blocked: keep only the speed that went somewhere (the slide along what stopped you).
  const mx = walker.x - x0 - (drift ? walker.u * 0.8 * dt : 0), mz = walker.z - z0 - (drift ? walker.v * 0.8 * dt : 0);
  if (Math.abs(walker.x - x0 - dx) + Math.abs(walker.z - z0 - dz) > 1e-4 && dt > 0) {
    const v = Math.hypot(vx, vz), m = Math.hypot(mx, mz) / dt;
    if (m < v) { vx = mx / dt; vz = mz / dt; const n = Math.hypot(vx, vz); if (n > v) { vx *= v / n; vz *= v / n; } }
  }
  sense();

  // The stride: footfalls by distance covered (a longer stride running; strokes swimming).
  const sp = Math.hypot(vx, vz);
  run += ((running && !walker.swimming && sp > WALK + 0.2 ? Math.min(1, (sp - WALK) / (RUN - WALK)) : 0) - run) * approach(6, dt);
  stride.length = walker.swimming ? STROKE : STRIDE + (STRIDE_RUN - STRIDE) * run;
  // No two steps are quite as long (from one's length to the next's across the step, so nothing jumps at a footfall).
  if (feel.bob && !walker.swimming) { const n = stride.steps, s = stride.phase - n; stride.length *= 1 + UNEVEN.length * (2 * (odd(n, 0) * (1 - s) + odd(n + 1, 0) * s) - 1); }
  stride.phase += Math.hypot(mx, mz) / stride.length;
  stride.steps = Math.floor(stride.phase);
  // How much the head moves: with speed, fading in and out with it.
  amp += (Math.min(1, sp / WALK) - amp) * approach(8, dt);
  if (walker.swimming) {
    // Swimming: a slow rise and fall and a gentle roll, whatever the strokes.
    swimT += dt;
    bob.y = 0.05 * Math.sin(swimT * 2.2); bob.side = 0; bob.roll = 0.012 * Math.sin(swimT * 2.2 + 1);
  } else {
    // Walking: down at each footfall, up between (±2 cm at most), across once a pair of steps (±1 cm) with a little roll
    // toward the foot carrying you (0.3°); about twice that running; wading, a slower, deeper lurch. Each footfall and each
    // rise is up to a quarter less than that, never more, and the head comes down quicker than it went up.
    const wade = Math.min(1, Math.max(0, (walker.depth - 0.2) / 0.6)), n = stride.steps, s = stride.phase - n;
    const big = 1 + run, low = 1 - UNEVEN.bob * odd(s < RISE ? n : n + 1, 1), top = 1 - UNEVEN.bob * odd(n, 2), e = s * s * (3 - 2 * s);
    const across = Math.sin(stride.phase * Math.PI) * (1 - UNEVEN.sway * (odd(n, 3) * (1 - e) + odd(n + 1, 3) * e));
    bob.y = 0.02 * big * (1 + 0.6 * wade) * ((low + top) * arc(s, RISE) - low) * amp;
    bob.side = 0.01 * big * (1 + wade) * across * amp;
    bob.roll = -0.0052 * big * (1 + 1.5 * wade) * across * amp;
  }
  breathe(!len && sp < 0.03 && !walker.swimming, dt);

  // Eyes stay 1.65 m above the ground; out of your depth they ride just above the surface instead.
  const ground = groundAt(walker.x, walker.z), surface = ground + walker.depth * W.vex, under = walker.feet;
  // Held (watching the water rise at a door), the eyes stay at least 0.9 m above the water, so the wall and the line on
  // it stay in view as the water passes head height.
  const afloat = walker.depth > EYE - 0.3;
  const surfaceY = onDeck() ? walker.feet + walker.depth * W.vex : surface;
  const want = walker.held ? Math.max(under + EYE, surfaceY + 0.9) : afloat ? surfaceY + 0.3 : under + EYE;
  if (walker.held || afloat) eyeY += (want - eyeY) * approach(8, dt);
  else {
    // On foot the eyes keep to the ground: a step up (a kerb, a stair) eases over 0.15 s; a step down (the ground
    // falling 5 cm or more within a frame, and more steeply than 1 in 1 under the distance walked) also dips the head
    // a few centimetres and back.
    const drop = lastWant - want;
    if (drop > 0.05 && drop > Math.hypot(mx, mz)) dipV = Math.min(dipV, -1.25 * Math.min(1, drop / 0.12));
    eyeY += (want - eyeY) * approach(STEP, dt);
  }
  lastWant = afloat || walker.held ? NaN : want;
  // The dip: a spring that settles in about a third of a second (critically damped, ω 12.5), solved exactly so it
  // behaves the same at any frame rate.
  { const W_ = 12.5, e = Math.exp(-W_ * dt), c = dipV + W_ * dip; dip = (dip + c * dt) * e; dipV = (dipV - W_ * c * dt) * e; }
  if (Math.abs(dip) < 1e-4 && Math.abs(dipV) < 1e-3) dip = dipV = 0;

  // Running widens the view a little.
  const f = lensFov() * (feel.bob ? 1 + WIDEN * run * amp : 1);
  fovNow += (f - fovNow) * approach(5, dt);
  if (Math.abs(camera.fov - fovNow) > 0.01) { camera.fov = fovNow; camera.updateProjectionMatrix(); }
  place();
  updateRim(true, walker.x, walker.z, dt);
}

addEventListener("keydown", e => {
  if (!walker.active || e.target.closest?.("input, textarea, select, [contenteditable]")) return;
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (/^(Key[WASDQE]|Arrow\w+|Shift\w+)$/.test(e.code)) { keys.add(e.code); if (e.code.startsWith("Arrow")) e.preventDefault(); }
});
addEventListener("keyup", e => keys.delete(e.code));
addEventListener("blur", () => keys.clear());
