// Cycle markings on the road (kerbside.json `lanes`, tools/cbd/kerbside.mjs, from OSM's road tags): a painted bicycle
// lane is a solid white line 1.5 m out from the channel with a bicycle every 40 m; a shared lane is a bicycle under
// two chevrons every 30 m, 1 m out. Pieces lie on the drawn street as the lane and kerb paint do (streets.js), only
// where the lane's middle is between 0.3 and 2.2 m out from the kerb (so nothing runs across a junction), lettered
// from a small canvas atlas, merged per 250 m block. Hidden with the aerial photo, as the other paint is. Where the
// lanes are is OSM's; the line and symbol spacing are Brisbane's usual, by rule. Scenery.
import * as THREE from "three/webgpu";
import { S } from "../sim/solver.js";
import { standAt, kerbAt } from "./kerb.js";
import { MIRROR_SKIP } from "../render/engine.js";
import { city } from "./city.js";
import { hideBeyond, forgetFar } from "./farview.js";
import { blocks } from "./facadeparts.js";
import { canvas2d } from "../render/canvas2d.js";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";

let group = null, tex = null, on = true;
export function setCyclePaint(v) { on = v; if (group) group.visible = v; }

export function buildCycle(scene) {
  forgetFar(o => o.userData.far === "cycle");
  if (group) { scene.remove(group); group.traverse(o => o.geometry?.dispose()); group = null; }
  const K = city.data?.kerbside;
  if (S.scene !== "cbd" || !K?.lanes?.length) return;
  const { width, height } = city.data.meta, ox = width / 2, oz = height / 2;
  const pieces = [];   // { x, z, g }
  // A flat quad centred at (x, z), its length along (dx, dz), the atlas cell's u range [u0, u1].
  const quad = (x, z, dx, dz, len, wid, u0, u1) => {
    const nx = -dz * wid / 2, nz = dx * wid / 2, ax = dx * len / 2, az = dz * len / 2;
    const c = [[x - ax - nx, z - az - nz], [x + ax - nx, z + az - nz], [x + ax + nx, z + az + nz], [x - ax + nx, z - az + nz]];
    const y = c.map(([px, pz]) => standAt(px, pz) + 0.05);
    const P = [], U = [], uv = [[u0, 0], [u0, 1], [u1, 1], [u1, 0]];   // v along the length, u across
    for (const i of [0, 2, 1, 0, 3, 2]) { P.push(c[i][0], y[i], c[i][1]); U.push(...uv[i]); }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(P, 3));
    g.setAttribute("uv", new THREE.Float32BufferAttribute(U, 2));
    g.computeVertexNormals();
    pieces.push({ x, z, g });
  };
  const fits = (x, z) => { const d = kerbAt(x, z); return d != null && d < -0.3 && d > -2.2; };
  for (const { s, k, o, p } of K.lanes) {
    let since = k === 1 ? 20 : 15;
    for (let i = 0; i + 3 < p.length; i += 2) {
      const ax = p[i] - ox, az = p[i + 1] - oz, bx = p[i + 2] - ox, bz = p[i + 3] - oz, L = Math.hypot(bx - ax, bz - az);
      if (L < 0.5) continue;
      const dx = (bx - ax) / L, dz = (bz - az) / L, nx = dz * s, nz = -dx * s;   // left of the way (x east, z south): (dz, −dx)
      // Travel keeps left: a lane on the way's left runs with it, on its right against it.
      const tx = dx * s, tz = dz * s;
      for (let t = 0.5; t < L; t += 1) {
        const cx = ax + dx * t + nx * o, cz = az + dz * t + nz * o;
        if (!fits(cx, cz)) { since = Math.max(since, k === 1 ? 20 : 15); continue; }
        if (k === 1) quad(cx - nx * 0.75, cz - nz * 0.75, dx, dz, 1.02, 0.1, 0.68, 0.7);
        since += 1;
        if (since >= (k === 1 ? 40 : 30)) { since = 0; quad(cx, cz, tx, tz, k === 1 ? 1.6 : 2.6, 1.0, k === 1 ? 0 : 0.34, k === 1 ? 0.33 : 0.66); }
      }
    }
  }
  if (!pieces.length) return;
  tex ??= atlas();
  const mat = new THREE.MeshStandardNodeMaterial({ map: tex, transparent: false, alphaTest: 0.5, roughness: 0.75, metalness: 0, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  group = new THREE.Group(); group.name = "cycle"; group.visible = on;
  for (const b of blocks(pieces, e => [e.x, e.z], 250)) {
    const m = new THREE.Mesh(mergeGeometries(b.map(e => e.g)), mat);
    b.forEach(e => e.g.dispose());
    m.receiveShadow = true; m.userData.far = "cycle"; m.layers.set(MIRROR_SKIP);
    group.add(m); hideBeyond(m, 260);
  }
  scene.add(group);
}

// Three cells side by side, each 128 × 256 px, white on transparent, the symbol's top toward v = 1 (the way of travel):
// a bicycle; a bicycle under two chevrons (a shared lane); solid white (lines).
function atlas() {
  const cv = canvas2d(384, 256), g = cv.getContext("2d");
  g.clearRect(0, 0, 384, 256);
  g.strokeStyle = g.fillStyle = "#f1efe8"; g.lineWidth = 9; g.lineCap = g.lineJoin = "round";
  // A bicycle seen from above the road, drawn upright in its cell: rear wheel low, front wheel high.
  const bike = (cx, cy, s) => {
    g.save(); g.translate(cx, cy); g.scale(s, s);
    g.beginPath(); g.arc(0, 38, 22, 0, Math.PI * 2); g.stroke();
    g.beginPath(); g.arc(0, -38, 22, 0, Math.PI * 2); g.stroke();
    g.beginPath(); g.moveTo(0, 38); g.lineTo(-10, 0); g.lineTo(0, -38); g.moveTo(-10, 0); g.lineTo(12, -8); g.lineTo(0, 38); g.moveTo(-16, 4); g.lineTo(-4, 4); g.moveTo(4, -50); g.lineTo(20, -52); g.stroke();
    g.restore();
  };
  bike(64, 128, 1.45);
  bike(192, 170, 0.95);
  for (const y of [62, 96]) { g.beginPath(); g.moveTo(150, y + 26); g.lineTo(192, y); g.lineTo(234, y + 26); g.lineWidth = 12; g.stroke(); }
  g.fillRect(260, 0, 124, 256);
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  return t;
}
