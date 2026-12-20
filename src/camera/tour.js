// Camera flights for the guided tour. Each hop follows a Catmull-Rom spline from where the camera is to the
// next viewpoint, lifted in the middle so long hops arc over the suburb instead of ploughing through it, with
// an ease in and out. At a station the camera hands back to OrbitControls turning slowly (autoRotate), so
// the view stays alive and the visitor can drag to look around.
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
  flight = {
    path: new THREE.CatmullRomCurve3([p0, mid, pos.clone()]),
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
function poseCamera({ pos, target }, lift = cardLift()) {
  const { w, h } = offsetView(probe, lift, framed ? baseFov : camera.fov);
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

// A view of a patch of water: aimed at the weighted middle of points [x, y, z, w], pulled back until 80% of them
// sit in the part of the screen the card leaves free, from whichever of 8 headings needs the least distance
// (the usual south-westerly heading, across the river toward the towers, preferred a little), with `keep` (a point,
// the marker) in that free part too. Null with too few points, or with no heading that shows `keep`.
const EL = 42, FIT = 0.8;
export function framePoints(pts, keep = null) {
  if (!pts || pts.length < 4) return null;
  const step = Math.max(1, Math.floor(pts.length / 3000)), use = step > 1 ? pts.filter((_, k) => k % step === 0) : pts;
  let sw = 0, x = 0, y = 0, z = 0;
  for (const p of use) { const wt = p[3] ?? 1; sw += wt; x += p[0] * wt; y += p[1] * wt; z += p[2] * wt; }
  const target = new THREE.Vector3(x / sw, y / sw, z / sw), card = cardBox();
  let best = null;
  for (let k = 0; k < 8; k++) {
    const az = -40 + k * 45, pref = 1.25 - 0.25 * Math.cos(THREE.MathUtils.degToRad(k * 45));
    let top = null;
    for (let dist = 220; dist <= 3200; dist *= 1.1) {
      const pose = orbitPose(target, az, EL, dist);
      if (keep && !placeOnScreen([keep], pose, card, 0.18 * Math.min(innerWidth, innerHeight)).free) continue;   // the marker must show well in, clear of the card
      const f = placeOnScreen(use, pose, card).free;
      if (!top || f > top.f + 1e-6) top = { f, dist, pose };
      if (f >= FIT) break;
    }
    if (!top) continue;
    const score = top.f >= FIT ? top.dist * pref : 1e9 - top.f * 1e6;
    if (!best || score < best.score) best = { score, pose: top.pose };
  }
  return best ? best.pose : null;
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
