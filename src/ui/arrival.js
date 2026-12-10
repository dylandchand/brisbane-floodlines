// Arriving. While the first flood loads, the camera turns slowly high over the river bend, so there is a city
// on screen from the moment it is built. Once the flood is ready and nobody is reading the welcome card, the
// camera glides down to the opening view, and the flood's clock waits until it lands (main.js checks
// arriving()). Dragging or zooming takes over at once. The compass flies home the same way.
import * as THREE from "three/webgpu";
import { camera, controls, renderer } from "../render/engine.js";
import { flyTo, updateFlight, endFlights } from "../camera/tour.js";
import * as world from "../world/index.js";
import { tileSpan } from "../world/layout.js";
import { sharedPose } from "./share.js";

const $ = id => document.getElementById(id);
const still = matchMedia("(prefers-reduced-motion: reduce)");
let phase = "off";        // "high": turning over the city while it loads | "landing" | "flying" (compass, a place) | "off"
let ready = false;

export const arriving = () => phase === "high" || phase === "landing";

// The city has just been built on first load: lift the camera high over the river bend, south-west of it,
// along the line the opening view looks down.
export function liftOff() {
  const span = tileSpan(), t = new THREE.Vector3(-250, 0, 120), az = -0.52, el = 1.0, dist = span * 1.1;
  camera.position.set(t.x + Math.sin(az) * Math.cos(el) * dist, t.y + Math.sin(el) * dist, t.z + Math.cos(az) * Math.cos(el) * dist);
  controls.target.copy(t);
  camera.lookAt(t);
  controls.autoRotate = !still.matches;
  controls.autoRotateSpeed = 0.5;                    // a full turn in about two minutes
  phase = "high";
}

// The first flood is ready to play.
export function arrivalReady() { ready = true; }

function land() {
  phase = "landing";
  controls.autoRotate = false;
  flyTo(sharedPose() || world.framePose(), settle);   // a shared link lands on its own view
}
function settle() { phase = "off"; controls.autoRotate = false; }

// The compass: back to the opening view, flown rather than cut.
export function flyHome() { if (!arriving()) flyToView(world.framePose()); }

// Fly to any pose ({ pos, target }), e.g. a place picked from the list; then call done.
export function flyToView(pose, done) {
  if (phase !== "off" && phase !== "high") endFlights();   // a new destination replaces the landing or another flight
  controls.autoRotate = false;
  phase = "flying";
  flyTo(pose, () => { settle(); done?.(); });
}

// A drag, pinch or scroll takes the camera back from any flight. While still high over the city before the
// flood is ready, it also cancels the landing: the visitor has started looking around on their own.
function takeOver() {
  if (phase === "off") return;
  if (phase !== "high") endFlights();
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
  if (phase === "high" && ready && $("welcome").hidden) land();
  if (phase === "landing" || phase === "flying") updateFlight(dt);
}
