// Arriving. While the first flood loads, a still of the opening view (then a drone flight) shows under the loading stage (#still, the
// view as it is drawn: index.html, ui/loader.js), and the camera waits on that same view; when the flood is ready and
// nobody is reading the welcome card, the still fades into the live view and the flood's clock starts (main.js
// checks arriving()). There is no flight in: the visitor can move at once, and a flight would only delay that. A
// shared link lands on its own view the same way. Dragging or zooming the map takes over at once. The compass flies
// home the plain way (camera/tour.js flyTo).
import { camera, controls, renderer } from "../render/engine.js";
import { flyTo, updateFlight, endFlights } from "../camera/tour.js";
import * as world from "../world/index.js";
import { sharedPose } from "./share.js";

const $ = id => document.getElementById(id);
let phase = "off";        // "high": waiting on the opening view while it loads | "flying" (compass, a place) | "off"
let ready = false;

export const arriving = () => phase === "high";

// The city has just been built on first load: the camera on the view it will open on (the still shows the same).
export function liftOff() {
  const pose = sharedPose() || world.framePose();
  controls.target.copy(pose.target);
  camera.position.copy(pose.pos);
  camera.lookAt(pose.target);
  controls.autoRotate = false;
  phase = "high";
  document.body.classList.add("arriving");
}

// The first flood is ready to play.
export function arrivalReady() { ready = true; }

function settle() { phase = "off"; controls.autoRotate = false; document.body.classList.remove("arriving"); }

// The compass: back to the opening view, flown rather than cut.
export function flyHome() { if (!arriving()) flyToView(world.framePose()); }

// Fly to any pose ({ pos, target }), e.g. a place picked from the list; then call done.
export function flyToView(pose, done) {
  if (phase === "flying") endFlights();                    // a new destination replaces another flight
  document.body.classList.remove("arriving");
  controls.autoRotate = false;
  phase = "flying";
  flyTo(pose, () => { settle(); done?.(); });
}

// A drag, pinch or scroll takes the camera back from any flight, and ends the wait on the opening view.
function takeOver() {
  if (phase === "off") return;
  if (phase === "flying") endFlights();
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
  if (phase === "high" && ready && $("welcome").hidden) settle();
  if (phase === "flying") updateFlight(dt);
}
