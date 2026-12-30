// Street benches the flood lifts. Where the water stands over LIFT deep at a bench (footpath.js) its timber seat floats: one end comes up
// to the water while the other stays on the footpath, and once the water has gone it is left lying where it came down, a little turned.
// Two benches in five are fixed well enough to stand. Seen on Albert Street on the morning of 13 January 2011; which benches really lifted
// isn't known: a fixed draw by its place picks them. Drawing only: the walker and the people keep to where the bench first stood.
import * as THREE from "three/webgpu";
import { S } from "../sim/solver.js";
import { sim } from "../sim/client.js";
import { drawnDepthAt } from "../water/field.js";
import { onFar } from "./farview.js";
import { moveOne } from "./nearby.js";
import { kerbAt } from "./kerb.js";
import { cellAt } from "./layout.js";

const LIFT = 0.58, SEAT = 0.45, HALF = 0.72;             // m: water that lifts one; its seat's height; from its middle to each pair of legs
let mesh = null, benches = [], lastT = NaN, key = null;

// list: footpath.js's benches [[place, heading]], in the order of the mesh's instances.
export function floatBenches(m, list) {
  mesh = m; lastT = NaN; benches = [];
  list.forEach(([p, h], i) => {
    const q = Math.abs(Math.sin(p.x * 12.9898 + p.z * 78.233) * 43758.5453) % 1; if (q > 0.6) return;
    benches.push({ i, p, h, c: cellAt(p.x, p.z), low: q < 0.3 ? -1 : 1, turn: (q * 37 % 1 - 0.5) * 0.7, was: 0 });
  });
}
const M = new THREE.Matrix4(), N = new THREE.Matrix4();
function pose(b, up, moved) {
  const a = Math.asin(Math.min(0.55, up / (2 * HALF))), x = b.low * HALF;
  M.makeRotationY(b.h + (moved ? b.turn : 0)).setPosition(b.p);
  M.multiply(N.makeTranslation(x, 0, 0)).multiply(N.makeRotationZ(-b.low * a)).multiply(N.makeRotationX(a * 0.35 * Math.sign(b.turn))).multiply(N.makeTranslation(-x, 0, 0));
  moveOne(mesh, b.i, M);
}
onFar((p, all) => {
  if (!mesh || all || p.y > 400) return;
  const k = sim.recording || S.scene; if (k === key && Math.abs(S.time - lastT) < 60) return;
  key = k; lastT = S.time;
  const most = !sim.dry && sim.recording ? sim.recordedPeak() : null;
  if (!most && sim.recording && !sim.dry) lastT = NaN;      // (its frames are still being read: again next frame)
  for (const b of benches) {
    const d = Math.max(0, drawnDepthAt(b.p.x, b.p.z) - (kerbAt(b.p.x, b.p.z) > 0 ? 0.15 : 0)), wet = d > LIFT, moved = wet || (most?.[b.c] ?? 0) > LIFT + 0.15;
    const up = wet ? d - SEAT + 0.06 : 0, now = moved ? 1 + Math.round(up * 50) : 0;        // (to 2 cm)
    if (now !== b.was) { b.was = now; pose(b, up, moved); }
  }
});
export const benchState = () => ({ benches: benches.length, moved: benches.filter(b => b.was).length, up: benches.filter(b => b.was > 1).length });   // console checks
if (import.meta.env?.DEV) window.__benches = { state: benchState, get list() { return benches; } };
