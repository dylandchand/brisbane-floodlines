// Camera flights for the guided tour. Each hop follows a Catmull-Rom spline from where the camera is to the
// next viewpoint, lifted in the middle so long hops arc over the suburb instead of ploughing through it, with
// an ease in and out. At a station the camera hands back to OrbitControls: on the sample suburb turning slowly
// (autoRotate), in the flood story moving as the stop's shot says (camera/direct.js). Either way a drag takes over.
import * as THREE from "three/webgpu";
import { camera, controls, view, renderer } from "../render/engine.js";

const TURN = 0.3;                                   // autoRotate speed at a station (a full turn in ~200 s)
let flight = null;

const ease = t => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);

// Viewpoint around a target: azimuth from south (+z) toward east (+x) and elevation, both in degrees.
export function orbitPose(target, az, el, dist) {
  const a = THREE.MathUtils.degToRad(az), e = THREE.MathUtils.degToRad(el);
  const pos = new THREE.Vector3(Math.sin(a) * Math.cos(e), Math.sin(e), Math.cos(a) * Math.cos(e)).multiplyScalar(dist).add(target);
  return { pos, target };
}

export function flyTo({ pos, target }, onArrive) {
  const p0 = camera.position.clone(), d = p0.distanceTo(pos);
  const mid = p0.clone().lerp(pos, 0.5);
  mid.y = Math.max(mid.y, (p0.y + pos.y) / 2 + d * 0.15);
  // From the street (a story shot, camera/direct.js) go up over the roofs first, then across.
  const low = p0.y - target.y < 25 && pos.y - p0.y > 60, up = p0.clone().lerp(pos, 0.12).setY(p0.y + (pos.y - p0.y) * 0.55);
  flight = {
    path: new THREE.CatmullRomCurve3(low ? [p0, up, pos.clone()] : [p0, mid, pos.clone()]),
    t0: controls.target.clone(), t1: target.clone(),
    u: 0, dur: THREE.MathUtils.clamp(1.6 + d / 200, 2.2, 5), onArrive,
  };
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) flight.dur = 0.001;
  view.orbit = false; controls.enabled = false; controls.autoRotate = false;
}

export const inFlight = () => flight !== null;   // for the benchmark (ui/bench.js)

export function updateFlight(dt) {
  if (!flight) return;
  flight.u = Math.min(1, flight.u + dt / flight.dur);
  const k = ease(flight.u);
  camera.position.copy(flight.path.getPointAt(k));
  controls.target.lerpVectors(flight.t0, flight.t1, k);
  camera.lookAt(controls.target);
  if (flight.u < 1) return;
  const done = flight.onArrive;
  flight = null;
  view.orbit = true; controls.enabled = true;
  controls.autoRotate = true; controls.autoRotateSpeed = TURN;
  done?.();
}

export function endFlights() {
  flight = null;
  controls.autoRotate = false;
  view.orbit = true; controls.enabled = true;
}

// Keep each station's subject clear of the tour card: shift the camera's optical centre up by `up` pixels (and
// right by `side`) by rendering part of a larger virtual frame, with the field of view widened to match so the
// visible window keeps its usual framing. Re-applied every frame, so it survives resizes.
let framed = "", baseFov = 0;
export const STREET_FOV = 56;                       // a street shot's vertical field of view (walking's own is 62)
export const lens = (c, lift, fov) => offsetView(c, lift, fov);
export function plainLens() {                       // the whole window again, after a street shot
  const el = renderer.domElement;
  camera.clearViewOffset(); camera.aspect = el.clientWidth / el.clientHeight; camera.updateProjectionMatrix();
}
function offsetView(c, { up = 0, side = 0 }, fov0) {
  const el = renderer.domElement, w = el.clientWidth || innerWidth, h = el.clientHeight || innerHeight;
  const d = Math.round(up), s = Math.round(side), H = h + 2 * d, Wd = w + 2 * s;
  c.fov = THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(fov0) / 2) * H / h));
  c.aspect = Wd / H;
  c.setViewOffset(Wd, H, 0, 2 * d, w, h);           // the left part of a wider frame: its middle sits `side` right of the screen's
  return { w, h };
}
export function liftView(lift) {
  if (typeof lift === "number") lift = { up: lift };
  const el = renderer.domElement, tag = () => `${el.clientWidth}x${el.clientHeight}x${Math.round(lift.up || 0)}x${Math.round(lift.side || 0)}x${camera.aspect}`;
  if (!el.clientWidth || tag() === framed) return;
  if (!framed) baseFov = camera.fov;
  offsetView(camera, lift, baseFov);                 // also updates the projection matrix
  framed = tag();
}

// How far the story card moves the view's middle (updateTour, ui/tour.js): on phones the card spans the bottom of the
// screen, so the view centres in what is left above it; on the desktop it sits at the bottom left, so the middle
// moves up and to the right a little.
export function cardLift() {
  const el = document.getElementById("tour");
  if (!el || el.hidden) return { up: 0, side: 0 };
  const card = el.offsetHeight;
  return innerWidth <= 720 ? { up: card / 2, side: 0 } : { up: card * 0.3, side: el.offsetWidth * 0.3 };
}

// ---------- framing ----------
// Where things fall on screen for a pose, as the camera would show it with the card's lift, without rendering.
const probe = new THREE.PerspectiveCamera(), pv = new THREE.Vector3();
// The map's own field of view, whatever the lens is doing now (a lift, or on foot).
let ownFov = 0;
const mapFov = () => (framed ? baseFov : document.body.classList.contains("walking") ? ownFov || 35 : (ownFov = camera.fov));
export function poseCamera({ pos, target, street }, lift = cardLift()) {
  const { w, h } = offsetView(probe, lift, street ? STREET_FOV : mapFov());
  probe.near = camera.near; probe.far = camera.far;
  probe.position.copy(pos); probe.up.set(0, 1, 0); probe.lookAt(target); probe.updateMatrixWorld();
  return { cam: probe, w, h };
}
// The story card's box on the canvas (px), or null.
export function cardBox() {
  const el = document.getElementById("tour");
  if (!el || el.hidden) return null;
  const c = el.getBoundingClientRect(), host = renderer.domElement.getBoundingClientRect();
  return c.height ? { l: c.left - host.left - 6, t: c.top - host.top - 6, r: c.right - host.left + 6, b: c.bottom - host.top + 6 } : null;
}
// Weighted shares of points [x, y, z, w] on screen, under the card, and in the part left free (8 px in from the edges).
export function placeOnScreen(pts, pose, card = cardBox(), margin = 8) {
  const { cam, w, h } = poseCamera(pose);
  let all = 0, on = 0, under = 0;
  for (const p of pts) {
    const wt = p[3] ?? 1;
    all += wt;
    pv.set(p[0], p[1], p[2]).project(cam);
    if (pv.z > 1 || pv.z < -1) continue;
    const x = (pv.x + 1) / 2 * w, y = (1 - pv.y) / 2 * h;
    if (x < margin || y < margin || x > w - margin || y > h - margin) continue;
    on += wt;
    if (card && x > card.l && x < card.r && y > card.t && y < card.b) under += wt;
  }
  return all ? { on: on / all, under: under / all, free: (on - under) / all } : { on: 0, under: 0, free: 0 };
}

export function clearLift() {
  if (!framed) return;
  const el = renderer.domElement;
  camera.clearViewOffset();
  camera.fov = baseFov;
  camera.aspect = el.clientWidth / el.clientHeight;
  camera.updateProjectionMatrix();
  framed = "";
}
