// Road closures, drawn (illustrative): where the model puts water on a stretch of road, traffic.js closes it from
// junction to junction, and this draws the closure at each dry end: a row of water-filled barriers, red and white,
// across the road, and in front a "ROAD CLOSED" board over a "WATER OVER ROAD" one on a weighted stand, with a flashing amber
// lamp at each top corner. Decorative: the model never sees them. Real closures are set by Council and police, often well before water reaches a road.
import * as THREE from "three/webgpu";
import { vec3, time, sin, step, float } from "three/tsl";
import { uNight } from "../render/sky.js";
import { quality } from "../render/engine.js";
import { groundAt } from "./layout.js";
import { vehicles } from "./vehicles.js";
import { SHAPES } from "./carbody.js";

const MAX_ROWS = 160, MAX_BLOCKS = 2400, BLOCK = 1.5;
let group = null, M = null;

// A water-filled barrier, 1.46 m long: a foot, sides leaning in to a narrow top, the top corners rounded off and each end
// stepped in where the next one hooks on; two dark slots for a forklift in the foot. (x along it.)
function barrier() {
  const prof = [[0.25, 0], [0.25, 0.13], [0.2, 0.2], [0.105, 0.52], [0.095, 0.8], [0.06, 0.85]], pos = [], col = [];
  const quad = (a, b, c, d, shade = 1) => { pos.push(...a, ...b, ...c, ...a, ...c, ...d); for (let k = 0; k < 18; k++) col.push(shade); };
  const L = [[-0.73, 0.72], [-0.7, 1], [-0.42, 1], [-0.4, 0.93], [-0.12, 0.93], [-0.1, 1], [0.1, 1], [0.12, 0.93], [0.4, 0.93], [0.42, 1], [0.7, 1], [0.73, 0.72]];   // along it: how full the section is (two sunk panels)
  const at = (k, j, sg) => { const [x, f] = L[k], [z, y] = prof[j]; return [x, y, sg * z * (j > 1 && j < 5 ? f : f < 0.9 ? 0.9 : 1)]; };
  for (let k = 0; k + 1 < L.length; k++) {
    for (let j = 0; j + 1 < prof.length; j++) { quad(at(k, j, 1), at(k + 1, j, 1), at(k + 1, j + 1, 1), at(k, j + 1, 1)); quad(at(k + 1, j, -1), at(k, j, -1), at(k, j + 1, -1), at(k + 1, j + 1, -1)); }
    const t = prof.length - 1; quad(at(k, t, 1), at(k + 1, t, 1), at(k + 1, t, -1), at(k, t, -1));
  }
  for (let j = 0; j + 1 < prof.length; j++) { const e = L.length - 1; quad(at(e, j, 1), at(e, j, -1), at(e, j + 1, -1), at(e, j + 1, 1), 0.7); quad(at(0, j, -1), at(0, j, 1), at(0, j + 1, 1), at(0, j + 1, -1), 0.7); }
  for (const x of [-0.3, 0.3]) for (const s of [1, -1]) { const z = s * 0.2515, a = [x - 0.1 * s, 0.0, z], b = [x + 0.1 * s, 0.0, z], c = [x + 0.1 * s, 0.075, z], d = [x - 0.1 * s, 0.075, z]; quad(a, b, c, d, 0.12); }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  g.computeVertexNormals();
  return g;
}

export function buildClosures(scene) {
  if (group) { scene.remove(group); group.traverse(o => { o.geometry?.dispose(); o.material?.dispose?.(); o.material?.map?.dispose(); }); group = null; }
  group = new THREE.Group(); group.visible = false;
  const low = quality === "low";
  const std = o => new THREE.MeshStandardNodeMaterial({ roughness: 0.6, metalness: 0, ...o });
  const box = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0);
  const mk = (geo, mat, n, shadow = true) => {
    const m = new THREE.InstancedMesh(geo, mat, n); m.count = 0;
    m.castShadow = shadow && !low; m.receiveShadow = true; group.add(m); return m;
  };
  const plastic = std({ roughness: 0.42, vertexColors: true });
  // The boards: plain words (they say the same everywhere), white with a red border; under it black on yellow. Grey behind.
  const cv = document.createElement("canvas"); cv.width = 512; cv.height = 384;
  const g = cv.getContext("2d"), word = (t, y, px) => { g.font = `bold ${px}px Arial, Helvetica, sans-serif`; g.fillText(t, 256, y); };
  g.fillStyle = "#c8102e"; g.fillRect(0, 0, 512, 256);
  g.fillStyle = "#f4f4ef"; g.fillRect(16, 16, 480, 224);
  g.fillStyle = "#111"; g.textAlign = "center"; g.textBaseline = "middle";
  word("ROAD", 78, 106); word("CLOSED", 184, 106);
  g.fillStyle = "#6f7274"; g.fillRect(0, 256, 512, 10);
  g.fillStyle = "#111"; g.fillRect(0, 266, 512, 118); g.fillStyle = "#f5c518"; g.fillRect(8, 274, 496, 102);
  g.fillStyle = "#111"; word("WATER OVER ROAD", 326, 50);
  const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4;
  const lamp = new THREE.MeshBasicNodeMaterial({ color: 0xffffff });
  const blink = step(float(0), sin(time.mul(5.5)));                       // about once a second
  lamp.colorNode = vec3(1, 0.55, 0.08).mul(blink.mul(uNight.mul(2.5).add(1.6)).add(0.12));
  M = {
    base: mk(barrier(), plastic, MAX_BLOCKS),
    face: mk(new THREE.PlaneGeometry(1.4, 1.05).translate(0, 0.525, 0.021), std({ map: tex, roughness: 0.5 }), MAX_ROWS, false),
    back: mk(box, std({ color: 0x8a8d8f, metalness: 0.4 }), MAX_ROWS),
    leg: mk(box, std({ color: 0x2a2c2e }), MAX_ROWS * 4),
    lamp: mk(new THREE.CylinderGeometry(0.075, 0.09, 0.13, 10).translate(0, 0.07, 0), lamp, MAX_ROWS * 2, false),
  };
  M.base.setColorAt(0, WHITE);                          // so its material is built with instance colours
  scene.add(group);
}

let hidden = false;
export const showClosures = on => { if (group) group.visible = on && !hidden; };
export const hideClosures = on => { hidden = on; };   // film mode: a shot without them

const Q = new THREE.Quaternion(), UP = new THREE.Vector3(0, 1, 0), P = new THREE.Vector3(), S3 = new THREE.Vector3(), X = new THREE.Matrix4();
const RED = new THREE.Color(0xc8102e), WHITE = new THREE.Color(0xf2f2ee);

// Is a parked car standing where a barrier would go? (Council would set it round the car; here that one is left out.)
function carAt(x, z, h, cars) {
  for (const c of cars) {
    const s = SHAPES[c.shape], fx = Math.sin(c.h0), fz = Math.cos(c.h0);
    for (const o of [-0.7, 0, 0.7]) { const dx = x + Math.cos(h) * o - c.x0, dz = z - Math.sin(h) * o - c.z0; if (Math.abs(dx * fx + dz * fz) < s.L / 2 + 0.35 && Math.abs(dx * fz - dz * fx) < s.W / 2 + 0.35) return true; }
  }
  return false;
}

// rows: [x, z, h, width]: the row's middle in world metres, heading h facing away from the closed road (the way
// traffic arrives from), and the width to span (kerb to kerb).
export function drawClosures(rows) {
  if (!M) return;
  const n = { base: 0, face: 0, leg: 0, lamp: 0 }, parked = vehicles().filter(c => c.parked);
  const put = (m, k, x, y, z, h, sx = 1, sy = 1, sz = 1) => m.setMatrixAt(k, X.compose(P.set(x, y, z), Q.setFromAxisAngle(UP, h), S3.set(sx, sy, sz)));
  for (const [x, z, h, width] of rows.slice(0, MAX_ROWS)) {
    const cs = Math.cos(h), sn = Math.sin(h), ax = cs, az = -sn;     // across the road (local x), facing (sin h, cos h)
    const nb = Math.max(2, Math.round(width / BLOCK)), reach = (width / 2 + 6) ** 2, cars = parked.filter(c => (c.x0 - x) ** 2 + (c.z0 - z) ** 2 < reach);
    for (let b = 0; b < nb && n.base < MAX_BLOCKS; b++) {
      const a = (b - (nb - 1) / 2) * BLOCK, px = x + ax * a, pz = z + az * a, y = groundAt(px, pz);
      if (cars.length && carAt(px, pz, h, cars)) continue;
      put(M.base, n.base, px, y, pz, h); M.base.setColorAt(n.base, b % 2 ? WHITE : RED);
      n.base++;
    }
    // The boards 1.2 m in front of the row's middle, their faces toward arriving traffic, on two posts with a foot each.
    const bx = x + sn * 1.2, bz = z + cs * 1.2, y = groundAt(bx, bz), k = n.face++;
    put(M.face, k, bx, y + 0.5, bz, h);
    put(M.back, k, bx - sn * 0.01, y + 0.49, bz - cs * 0.01, h, 1.42, 1.07, 0.03);
    for (const s of [-0.5, 0.5]) {
      put(M.leg, n.leg++, bx + ax * s - sn * 0.045, y, bz + az * s - cs * 0.045, h, 0.05, 1.58, 0.05);
      put(M.leg, n.leg++, bx + ax * s, y, bz + az * s, h, 0.09, 0.06, 0.85);
      put(M.lamp, n.lamp++, bx + ax * s * 1.12 - sn * 0.02, y + 1.56, bz + az * s * 1.12 - cs * 0.02, h);
    }
  }
  M.base.count = n.base; M.face.count = M.back.count = n.face; M.leg.count = n.leg; M.lamp.count = n.lamp;
  for (const m of Object.values(M)) { m.instanceMatrix.needsUpdate = true; if (m.instanceColor) m.instanceColor.needsUpdate = true; }
}
