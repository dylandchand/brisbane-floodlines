// Directed shots for the flood story (ui/tour.js runs them, ui/story.js says what they are): one picture a stop, with
// one slow move that ends where the picture is best, instead of a turntable.
//
//   an aerial   { pos, target }                   flown to (camera/tour.js flyTo), then a slow drift to `to`
//   a street    { street: true, pos, target }     on foot (walk mode, so the people, kerbs, reflections and the full
//               shopfronts are there), with the camera held on the shot instead of at the walker's eyes
//   both        to: { pos, target }, secs: how long the move takes (12 s)
//
// A drag, a pinch or a scroll takes the camera at once and the move ends there; in the street you can look round from
// the spot. Reduced motion shows the end of the move and doesn't move. While a street shot is up `walker.directed` is
// set and the page has `body.directed`: the story's card stays, walking's own bars don't show (ui/storyshots.css).
import * as THREE from "three/webgpu";
import { camera, controls, view, quality, splitOpening } from "../render/engine.js";
import { streetReady } from "../world/warmup.js";
import { wantStreet } from "../world/prepare.js";
import { walker, swooping } from "./walk.js";
import { walkAt, leaveWalk } from "../ui/walkhud.js";
import { flyTo, orbitPose, lens, plainLens, clearLift, endFlights, cardLift, STREET_FOV } from "./tour.js";

const still = matchMedia("(prefers-reduced-motion: reduce)");
const smooth = t => t * t * (3 - 2 * t);
const p = new THREE.Vector3(), q = new THREE.Vector3();
let shot = null, u = 0, set = null, veil = null;

export const directed = () => walker.directed;
// The yaw and pitch that look from `a` to `b` (walk.js's: yaw 0 faces north, anticlockwise).
const facing = (a, b) => { const dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z; return { yaw: Math.atan2(-dx, -dz), pitch: Math.atan2(dy, Math.hypot(dx, dz)) }; };

// Show a shot: from the air by a flight, into the street by walking's own swoop, from street to street by a cut through
// a short dark. `onArrive` runs once when the camera is there.
// Where street level's shaders have to be made first, with the page held up for a minute or more (a computer on WebGL 2:
// walkhud.js start), the story stays in the air and looks down on the same spot instead.
const noStreet = () => !splitOpening() && quality !== "low" && !streetReady();
export function playShot(s, onArrive) {
  const was = walker.directed;
  u = 0; set = null;
  if (s.street && !was && noStreet()) s = { ...orbitPose(s.target, -40, 50, 300), to: orbitPose(s.target, -34, 48, 270), secs: 14 };
  if (!s.street) {
    if (was) leaveStreet();
    shot = { ...s, live: false };
    const me = shot;
    flyTo(s, () => { controls.autoRotate = false; me.live = !!s.to; onArrive?.(); });
    return;
  }
  shot = { ...s, live: false, onArrive };
  if (was) dip();
  endFlights(); clearLift();
  walker.directed = true;
  document.body.classList.add("directed");
  const { yaw } = facing(s.pos, s.target);
  walkAt(s.pos.x, s.pos.z, yaw);                    // already on foot: this jumps there
  if (was) walker.yaw = yaw;
}

// A street shot is coming up: get street level ready ahead of it.
export function streetSoon() { if (splitOpening()) wantStreet(); }

// Back in the air from a street shot, the camera left where it was so a flight can start from there.
export function leaveStreet() {
  if (!walker.directed) return;
  const at = camera.position.clone(), to = camera.getWorldDirection(new THREE.Vector3()).multiplyScalar(40).add(at);
  release();
  leaveWalk(false);
  camera.position.copy(at); controls.target.copy(to); camera.lookAt(to);
}
// Hand a street shot over to walking (the visitor steps into it themselves).
export function release() {
  walker.directed = walker.held = false;
  document.body.classList.remove("directed");
  plainLens();
  shot = null;
}
export function endShot() { if (walker.directed) leaveStreet(); shot = null; }

// A cut between two streets goes through a quarter second of dark, so it reads as a cut and not a glitch.
function dip() {
  if (still.matches) return;
  if (!veil) { veil = document.createElement("div"); veil.className = "shot-veil"; document.getElementById("view").after(veil); }
  veil.getAnimations().forEach(a => a.cancel());
  veil.animate([{ opacity: 1 }, { opacity: 1, offset: 0.25 }, { opacity: 0 }], { duration: 700, easing: "ease-out" });
}

// Once a frame, after walking has placed its own camera. `hold`: the visitor has the camera (a drag), so the move stops.
export function updateShot(dt) {
  if (!shot) return;
  if (!shot.street) {
    if (!shot.live) return;
    u = still.matches ? 1 : Math.min(1, u + dt / (shot.secs || 12));
    const k = smooth(u);
    camera.position.lerpVectors(shot.pos, shot.to.pos, k);
    controls.target.lerpVectors(shot.target, shot.to.target, k);
    camera.lookAt(controls.target);
    if (u >= 1) shot.live = false;
    return;
  }
  if (!walker.active) return;                        // street level is still being got ready
  if (walker.flying || swooping()) { lens(camera, cardLift(), camera.fov); return; }
  if (!set) { walker.held = true; view.orbit = false; const f = shot.onArrive; shot.live = true; f?.(); if (!shot?.street) return; }
  // Looking round by hand (walk.js look and its keys turn the walker): the move ends, the spot stays.
  if (set && (Math.abs(walker.yaw - set.yaw) > 1e-5 || Math.abs(walker.pitch - set.pitch) > 1e-5)) shot.live = false;
  if (shot.live || !set) {
    if (shot.to) u = still.matches ? 1 : Math.min(1, u + dt / (shot.secs || 12)); else u = 0;
    const k = smooth(u);
    p.copy(shot.pos); q.copy(shot.target);
    if (shot.to) { p.lerp(shot.to.pos, k); q.lerp(shot.to.target, k); }
    const f = facing(p, q);
    walker.yaw = f.yaw; walker.pitch = f.pitch;
  }
  set = { yaw: walker.yaw, pitch: walker.pitch };
  walker.x = p.x; walker.z = p.z;                    // the things drawn round the walker (people, kerbs, reflections) follow
  camera.position.copy(p);
  camera.rotation.set(walker.pitch, walker.yaw, 0, "YXZ");
  lens(camera, cardLift(), STREET_FOV);
}

// A hand on the map ends an aerial's drift where it is.
export function takeCamera() { if (shot && !shot.street) shot.live = false; }
