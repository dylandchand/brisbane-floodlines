// Road closures, drawn (illustrative): where the model puts water on a stretch of road, traffic.js closes it from
// junction to junction, and this draws the closure at each dry end: a row of water-filled barriers, red and white,
// across the road, and a "ROAD CLOSED" board on legs in front, with a flashing amber lamp on top. Decorative: the
// model never sees them. Real closures are set by Council and police, often well before water reaches a road.
import * as THREE from "three/webgpu";
import { vec3, time, sin, step, float } from "three/tsl";
import { uNight } from "../render/sky.js";
import { quality } from "../render/engine.js";
import { groundAt } from "./layout.js";

const MAX_ROWS = 160, MAX_BLOCKS = 2400, BLOCK = 1.25;
let group = null, M = null;

export function buildClosures(scene) {
  if (group) { scene.remove(group); group.traverse(o => { o.geometry?.dispose(); o.material?.dispose?.(); o.material?.map?.dispose(); }); group = null; }
  group = new THREE.Group(); group.visible = false;
  const low = quality === "low";
  const std = o => new THREE.MeshStandardNodeMaterial({ roughness: 0.6, metalness: 0, ...o });
  // A water-filled barrier: a wide base and a narrower top, one box each, 1.2 m long.
  const block = new THREE.BoxGeometry(1.2, 0.5, 0.5).translate(0, 0.25, 0);
  const top = new THREE.BoxGeometry(1.2, 0.32, 0.3).translate(0, 0.66, 0);
  const box = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0);
  const mk = (geo, mat, n, shadow = true) => {
    const m = new THREE.InstancedMesh(geo, mat, n); m.count = 0;
    m.castShadow = shadow && !low; m.receiveShadow = true; group.add(m); return m;
  };
  const plastic = std({ roughness: 0.45 });
  // The board: real lettering (it says the same everywhere), white with a red border; grey behind.
  const cv = document.createElement("canvas"); cv.width = 512; cv.height = 256;
  const g = cv.getContext("2d");
  g.fillStyle = "#c8102e"; g.fillRect(0, 0, 512, 256);
  g.fillStyle = "#f4f4ef"; g.fillRect(18, 18, 476, 220);
  g.fillStyle = "#111"; g.font = "bold 104px Arial, Helvetica, sans-serif"; g.textAlign = "center"; g.textBaseline = "middle";
  g.fillText("ROAD", 256, 78); g.fillText("CLOSED", 256, 182);
  const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4;
  const lamp = new THREE.MeshBasicNodeMaterial({ color: 0xffffff });
  const blink = step(float(0), sin(time.mul(5.5)));                       // about once a second
  lamp.colorNode = vec3(1, 0.55, 0.08).mul(blink.mul(uNight.mul(2.5).add(1.6)).add(0.12));
  M = {
    base: mk(block, plastic, MAX_BLOCKS),
    top: mk(top, plastic, MAX_BLOCKS, false),
    face: mk(new THREE.PlaneGeometry(1.2, 0.6).translate(0, 0.3, 0.021), std({ map: tex, roughness: 0.5 }), MAX_ROWS, false),
    back: mk(box, std({ color: 0x8a8d8f, metalness: 0.4 }), MAX_ROWS),
    leg: mk(box, std({ color: 0x2a2c2e }), MAX_ROWS * 2),
    lamp: mk(new THREE.CylinderGeometry(0.09, 0.09, 0.14, 10).translate(0, 0.07, 0), lamp, MAX_ROWS, false),
  };
  M.base.setColorAt(0, WHITE); M.top.setColorAt(0, WHITE);   // so their materials are built with instance colours
  scene.add(group);
}

export const showClosures = on => { if (group) group.visible = on; };

const Q = new THREE.Quaternion(), UP = new THREE.Vector3(0, 1, 0), P = new THREE.Vector3(), S3 = new THREE.Vector3(), X = new THREE.Matrix4();
const RED = new THREE.Color(0xc8102e), WHITE = new THREE.Color(0xf2f2ee);

// rows: [x, z, h, width]: the row's middle in world metres, heading h facing away from the closed road (the way
// traffic arrives from), and the width to span (kerb to kerb).
export function drawClosures(rows) {
  if (!M) return;
  const n = { base: 0, face: 0, leg: 0 };
  const put = (m, k, x, y, z, h, sx = 1, sy = 1, sz = 1) => m.setMatrixAt(k, X.compose(P.set(x, y, z), Q.setFromAxisAngle(UP, h), S3.set(sx, sy, sz)));
  for (const [x, z, h, width] of rows.slice(0, MAX_ROWS)) {
    const cs = Math.cos(h), sn = Math.sin(h), ax = cs, az = -sn;     // across the road (local x), facing (sin h, cos h)
    const nb = Math.max(2, Math.round(width / BLOCK));
    for (let b = 0; b < nb && n.base < MAX_BLOCKS; b++) {
      const a = (b - (nb - 1) / 2) * BLOCK, px = x + ax * a, pz = z + az * a, y = groundAt(px, pz);
      put(M.base, n.base, px, y, pz, h); put(M.top, n.base, px, y, pz, h);
      const c = b % 2 ? WHITE : RED; M.base.setColorAt(n.base, c); M.top.setColorAt(n.base, c);
      n.base++;
    }
    // The board 1.2 m in front of the row's middle, its face toward arriving traffic.
    const bx = x + sn * 1.2, bz = z + cs * 1.2, y = groundAt(bx, bz), k = n.face++;
    put(M.face, k, bx, y + 0.95, bz, h);
    put(M.back, k, bx - sn * 0.01, y + 0.95, bz - cs * 0.01, h, 1.22, 0.62, 0.03);
    for (const s of [-0.5, 0.5]) put(M.leg, n.leg++, bx + ax * s - sn * 0.03, y, bz + az * s - cs * 0.03, h, 0.04, 0.97, 0.04);
    put(M.lamp, k, bx, y + 1.57, bz, h);
  }
  M.base.count = M.top.count = n.base; M.face.count = M.back.count = M.lamp.count = n.face; M.leg.count = n.leg;
  for (const m of Object.values(M)) { m.instanceMatrix.needsUpdate = true; if (m.instanceColor) m.instanceColor.needsUpdate = true; }
}
