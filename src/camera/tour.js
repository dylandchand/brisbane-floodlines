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

// Keep each station's subject clear of the tour card: shift the camera's optical centre up by `lift` pixels
// by rendering the lower part of a taller virtual frame, with the field of view widened to match so the
// visible window keeps its usual framing. Re-applied every frame, so it survives resizes.
let framed = "", baseFov = 0;
export function liftView(lift) {
  const el = renderer.domElement, w = el.clientWidth, h = el.clientHeight, d = Math.round(lift);
  if (!w || `${w}x${h}x${d}x${camera.aspect}` === framed) return;
  if (!framed) baseFov = camera.fov;
  const H = h + 2 * d;
  camera.fov = THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(baseFov) / 2) * H / h));
  camera.aspect = w / H;
  camera.setViewOffset(w, H, 0, 2 * d, w, h);       // also updates the projection matrix
  framed = `${w}x${h}x${d}x${camera.aspect}`;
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
