// Arriving. While the first flood loads, the camera drifts high over the city from the east, so there is a city
// on screen from the moment it is built. Once the flood is ready and nobody is reading the welcome card, it
// swings round the city in a wide descending arc, sweeping in low over the river and easing back out to the
// opening view (about 7 s), and the flood's clock waits until it lands (main.js checks arriving()). The page
// stays usable meanwhile: the timeline and year buttons work during the flight. Dragging or zooming the map
// takes over at once. The compass flies home the plain way (camera/tour.js flyTo).
import * as THREE from "three/webgpu";
import { camera, controls, renderer, view } from "../render/engine.js";
import { flyTo, updateFlight, endFlights } from "../camera/tour.js";
import * as world from "../world/index.js";
import { tileSpan } from "../world/layout.js";
import { sharedPose } from "./share.js";

const $ = id => document.getElementById(id);
const still = matchMedia("(prefers-reduced-motion: reduce)");
let phase = "off";        // "high": turning over the city while it loads | "landing" | "flying" (compass, a place) | "off"
let ready = false;

export const arriving = () => phase === "high" || phase === "landing";

// Camera poses as spherical coordinates about a target: azimuth (atan2 of x over z, as OrbitControls keeps it),
// elevation, distance.
const sph = (pos, t) => { const v = pos.clone().sub(t), d = v.length(); return { az: Math.atan2(v.x, v.z), el: Math.asin(v.y / d), d }; };
const place = (t, az, el, d) => camera.position.set(t.x + Math.sin(az) * Math.cos(el) * d, t.y + Math.sin(el) * d, t.z + Math.cos(az) * Math.cos(el) * d);
const smoother = u => u * u * u * (u * (u * 6 - 15) + 10);
const clamp01 = u => Math.max(0, Math.min(1, u));

// High over the city while it loads: from the east-south-east (2 rad round from the opening view), drifting
// slowly toward it (at most half a radian, easing off), so the swing that follows keeps turning the same way.
let high = null;
const TURN = 2.0, DRIFT = 0.5;

// The city has just been built on first load: lift the camera high over it.
export function liftOff() {
  const end = sph(world.framePose().pos, world.framePose().target), t = new THREE.Vector3(80, 0, 40);
  high = { t, az: end.az + TURN, el: 0.95, d: tileSpan() * 1.25, time: 0 };
  controls.target.copy(t);
  place(t, high.az, high.el, high.d);
  camera.lookAt(t);
  controls.autoRotate = false;
  phase = "high";
  document.body.classList.add("arriving");
}

// The swing: azimuth, elevation, distance and target eased on their own curves. The turn runs the whole way;
// the descent starts a little late; the distance closes by a fifth and the elevation dips mid-flight, so the
// camera sweeps in low over the river and settles back out to the framed view.
let swing = null;
const SWING = 7;
function startSwing(pose, done) {
  const a = sph(camera.position, controls.target), b = sph(pose.pos, pose.target);
  let daz = b.az - a.az;
  while (daz > Math.PI) daz -= 2 * Math.PI;
  while (daz < -Math.PI) daz += 2 * Math.PI;
  swing = { u: 0, a, b, daz, t0: controls.target.clone(), t1: pose.target.clone(), done };
  if (still.matches) swing.u = 1;
  view.orbit = false; controls.enabled = false; controls.autoRotate = false;
}
function updateSwing(dt) {
  const w = swing;
  w.u = Math.min(1, w.u + dt / SWING);
  const u = w.u, bump = Math.sin(Math.PI * u) ** 2;
  const t = new THREE.Vector3().lerpVectors(w.t0, w.t1, smoother(clamp01(u / 0.85)));
  const az = w.a.az + w.daz * smoother(u);
  const el = w.a.el + (w.b.el - w.a.el) * smoother(clamp01((u - 0.08) / 0.82)) - 0.14 * bump;
  const d = (w.a.d + (w.b.d - w.a.d) * smoother(u)) * (1 - 0.2 * bump);
  controls.target.copy(t);
  place(t, az, el, d);
  camera.lookAt(t);
  if (u < 1) return;
  swing = null;
  view.orbit = true; controls.enabled = true;
  w.done?.();
}
function endSwing() {
  if (!swing) return;
  swing = null;
  view.orbit = true; controls.enabled = true;
}

// The first flood is ready to play.
export function arrivalReady() { ready = true; }

function land() {
  phase = "landing";
  controls.autoRotate = false;
  startSwing(sharedPose() || world.framePose(), settle);   // a shared link lands on its own view
}
function settle() { phase = "off"; high = null; controls.autoRotate = false; document.body.classList.remove("arriving"); }

// The compass: back to the opening view, flown rather than cut.
export function flyHome() { if (!arriving()) flyToView(world.framePose()); }

// Fly to any pose ({ pos, target }), e.g. a place picked from the list; then call done.
export function flyToView(pose, done) {
  if (phase === "landing") endSwing();                     // a new destination replaces the landing or another flight
  else if (phase !== "off" && phase !== "high") endFlights();
  document.body.classList.remove("arriving");
  controls.autoRotate = false;
  phase = "flying";
  flyTo(pose, () => { settle(); done?.(); });
}

// A drag, pinch or scroll takes the camera back from any flight. While still high over the city before the
// flood is ready, it also cancels the landing: the visitor has started looking around on their own.
function takeOver() {
  if (phase === "off") return;
  if (phase === "landing") endSwing();
  else if (phase !== "high") endFlights();
  settle();
}

// Walking in (ui/walkhud.js) ends any landing or flight, as a drag would.
export const stopFlights = () => takeOver();

export function initArrival() {
  const cv = renderer.domElement;
  cv.addEventListener("pointerdown", takeOver);
  cv.addEventListener("wheel", takeOver, { passive: true });
}

// Once a frame.
export function updateArrival(dt) {
  if (phase === "high" && high && !still.matches) {
    high.time += dt;
    place(high.t, high.az - DRIFT * (1 - Math.exp(-high.time / 25)), high.el, high.d);
    camera.lookAt(high.t);
  }
  if (phase === "high" && ready && $("welcome").hidden) land();
  if (phase === "landing" && swing) updateSwing(dt);
  if (phase === "flying") updateFlight(dt);
}
