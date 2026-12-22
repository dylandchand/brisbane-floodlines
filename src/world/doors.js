// Where buildings meet the street (doors.json, tools/cbd/doors.mjs): entry canopies over main doors, street numbers
// beside them, and car park entrances in the walls OSM puts them on (a dark opening, the roller shutter's housing
// over it and a striped clearance band). Built in code and merged per 250 m block: one draw call a block for the
// canopies and car parks, one for the number plaques (lettered from a canvas atlas). Where each is comes from OSM and
// buildings.json; canopies' presence, sizes and looks are a rule. Scenery.
import * as THREE from "three/webgpu";
import { S } from "../sim/solver.js";
import { standAt } from "./kerb.js";
import { city, shopfrontAt } from "./city.js";
import { doorSpan, signSpan } from "./shopfronts.js";
import { quality } from "../render/engine.js";
import { hideBeyond, forgetFar } from "./farview.js";
import { blocks } from "./facadeparts.js";
import { canvas2d } from "../render/canvas2d.js";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { uNight } from "../render/sky.js";
import { vec3 } from "three/tsl";

let group = null, atlas = null;
// Downlights under the canopies, for the night light map (nightlight.js): [x, y, z, ground, strength], world metres.
export const doorLamps = [];
const c = new THREE.Color();
function paint(g, col) {
  g.deleteAttribute("uv");
  if (g.index) g = g.toNonIndexed();
  c.set(col);
  const a = new Float32Array(g.attributes.position.count * 3);
  for (let i = 0; i < a.length; i += 3) c.toArray(a, i);
  g.setAttribute("color", new THREE.BufferAttribute(a, 3));
  return g;
}
// In a door's own frame: x out of the wall, y up from the street, z along the wall.
const box = (dx, dy, dz, col, x, y, z) => paint(new THREE.BoxGeometry(dx, dy, dz).translate(x, y + dy / 2, z), col);
const CANOPY = { 1: [0x4b5155, 0x3a3f42], 2: [0xa9bcc3, 0x6d777b], 3: [0xc2bdb2, 0xa9a397] };
const besideAt = (x, z, nx, nz) => Math.max(standAt(x + nx * 0.4, z + nz * 0.4), standAt(x + nx * 1.5, z + nz * 1.5));

function canopy(w, d, kind, rods) {
  const [deck, trim] = CANOPY[kind], h = 3.3, out = [box(d, 0.16, w, deck, d / 2, h, 0), box(0.06, 0.32, w, trim, d - 0.03, h - 0.08, 0), box(0.12, 0.3, w, trim, 0.06, h - 0.07, 0)];
  if (kind === 2) for (let k = 1; k < 4; k++) out.push(box(d, 0.05, 0.05, trim, d / 2, h + 0.16, (k / 4 - 0.5) * w));
  if (rods) for (const s of [-1, 1]) {   // tie rods from the fascia's ends back up the wall
    const a = new THREE.Vector3(d - 0.05, h + 0.12, s * (w / 2 - 0.2)), b = new THREE.Vector3(0, h + 1.4, s * (w / 2 - 0.2)), L = a.distanceTo(b);
    const g = new THREE.CylinderGeometry(0.018, 0.018, L, 5).translate(0, L / 2, 0);
    g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize())).translate(a.x, a.y, a.z);
    out.push(paint(g, trim));
  }
  return out;
}
function carpark(w) {
  const out = [box(0.02, 2.55, w, 0x141617, 0.015, 0, 0), box(0.28, 0.32, w + 0.3, 0x5e6468, 0.14, 2.55, 0)];
  // The clearance band over it, yellow and black.
  const n = Math.round(w / 0.5);
  for (let k = 0; k < n; k++) out.push(box(0.03, 0.18, w / n, k % 2 ? 0x1b1b1b : 0xe2b322, 0.3, 2.62, (k + 0.5) / n * w - w / 2));
  return out;
}

export function buildDoors(scene) {
  forgetFar(o => o.userData.far === "doors");
  if (group) { scene.remove(group); group.traverse(o => o.geometry?.dispose()); group = null; }
  const D = city.data?.doors;
  if (S.scene !== "cbd" || !D) return;
  const low = quality === "low";
  const { width, height } = city.data.meta, ox = width / 2, oz = height / 2;
  const list = [];   // { x, z, geos(), plaque? }
  doorLamps.length = 0;
  const glows = [];
  const M = new THREE.Matrix4(), N = new THREE.Vector3(), UP = new THREE.Vector3(0, 1, 0), T = new THREE.Vector3();
  const frame = (x, z, nx, nz, y) => { N.set(nx, 0, nz); T.set(-nz, 0, nx); return M.makeBasis(N, UP, T).setPosition(x, y, z).clone(); };
  for (let i = 0; i < D.canopies.length; i += 7) {
    const [x0, y0, nx, nz, w, d, kind] = D.canopies.slice(i, i + 7), x = x0 - ox, z = y0 - oz, y = besideAt(x, z, nx, nz);
    const posts = d > 2.25;
    const geos = canopy(w, d, kind, !posts);
    if (posts) for (const s of [-1, 1]) {
      const px = x + nx * (d - 0.15) - nz * s * (w / 2 - 0.2), pz = z + nz * (d - 0.15) + nx * s * (w / 2 - 0.2), py = standAt(px, pz);
      geos.push(box(0.1, y + 3.3 - py, 0.1, CANOPY[kind][1], d - 0.15, py - y, s * (w / 2 - 0.2)));
    }
    list.push({ x, z, m: frame(x, z, nx, nz, y), geos });
    // Two downlights under it, lit after dark.
    for (const s of [-1, 1]) {
      const t = s * w / 4, lx = x + nx * d / 2 - nz * t, lz = z + nz * d / 2 + nx * t;
      doorLamps.push([lx, y + 3.2, lz, y, 0.45]);
      glows.push(new THREE.PlaneGeometry(0.3, 0.3).rotateX(Math.PI / 2).translate(lx, y + 3.215, lz));
    }
  }
  for (let i = 0; i < D.carparks.length; i += 5) {
    const [x0, y0, nx, nz, w] = D.carparks.slice(i, i + 5), x = x0 - ox, z = y0 - oz;
    list.push({ x, z, m: frame(x, z, nx, nz, Math.min(standAt(x + nx * 0.5, z + nz * 0.5), standAt(x + nx * 2, z + nz * 2))), geos: carpark(w) });
  }
  group = new THREE.Group(); group.name = "doors";
  const mat = new THREE.MeshStandardNodeMaterial({ vertexColors: true, roughness: 0.6, metalness: 0.2 });
  for (const b of blocks(list, e => [e.x, e.z], 250)) {
    const geos = [];
    for (const e of b) for (const g of e.geos) { g.applyMatrix4(e.m); geos.push(g); }
    const m = new THREE.Mesh(mergeGeometries(geos), mat);
    geos.forEach(g => g.dispose());
    m.castShadow = !low; m.receiveShadow = true; m.userData.far = "doors";
    group.add(m); hideBeyond(m, low ? 100 : 240);
  }

  if (glows.length) {
    const gm = new THREE.MeshStandardNodeMaterial({ color: 0xe8e6e0, roughness: 0.4 });
    gm.emissiveNode = vec3(1, 0.86, 0.66).mul(uNight.mul(4));
    const m = new THREE.Mesh(mergeGeometries(glows), gm);
    glows.forEach(g => g.dispose());
    group.add(m);
  }

  // Street numbers: a dark plaque 1.7 m to the right of the door (seen from the street), 2.3 m up; on a shopfront, whose sign and
  // glass are there, a smaller one on the lintel over the shop's own door (shopdetail.js's frame is 8.5 cm proud).
  if (!low && D.numbers.length) {
    const labels = [...new Set(D.numbers.filter((v, i) => i % 5 === 4))].slice(0, 512), cell = new Map(labels.map((l, k) => [l, k]));
    atlas?.dispose(); atlas = numberAtlas(labels);
    const plaques = [];
    for (let i = 0; i < D.numbers.length; i += 5) {
      const [x0, y0, nx, nz, label] = D.numbers.slice(i, i + 5), k = cell.get(label); if (k == null) continue;
      const x = x0 - ox, z = y0 - oz, w = 0.48;
      const g = new THREE.PlaneGeometry(w, 0.24).rotateY(Math.PI / 2);
      const uv = g.attributes.uv, cu = (k % 16) / 16, cv = 1 - (Math.floor(k / 16) + 1) / 32;
      for (let v = 0; v < uv.count; v++) uv.setXY(v, cu + uv.getX(v) / 16, cv + uv.getY(v) / 32);
      let px = x - (-nz) * 1.7, pz = z - nx * 1.7, py = besideAt(x, z, nx, nz) + 2.3, proud = 0.025;
      const s = low ? null : shopfrontAt(nx, nz, x, z) || shopfrontAt(nx, nz, px, pz);   // (phones draw no shopfronts)
      if (s) {
        const [d0, d1] = doorSpan(s.type, s.q, s.c1 - s.c0), w = s.face, u = w.c0 + (d0 + d1) / 2;
        px = -w.nz * u + w.nx * w.c; pz = w.nx * u + w.nz * w.c; py = s.floor + signSpan(s.h0).head - 0.045; proud = 0.104; g.scale(0.62, 0.62, 0.62);
      }
      g.applyMatrix4(frame(px, pz, nx, nz, py).multiply(new THREE.Matrix4().makeTranslation(proud, 0, 0)));
      plaques.push({ x, z, g });
    }
    const pm = new THREE.MeshStandardNodeMaterial({ map: atlas, roughness: 0.5, metalness: 0.2 });
    pm.polygonOffset = true; pm.polygonOffsetFactor = -1;
    for (const b of blocks(plaques, e => [e.x, e.z], 250)) {
      const m = new THREE.Mesh(mergeGeometries(b.map(e => e.g)), pm);
      b.forEach(e => e.g.dispose());
      m.userData.far = "doors";
      group.add(m); hideBeyond(m, 45);
    }
  }
  scene.add(group);
}

// 16 × 32 cells of 128 × 64 px: white numbers on a dark grey plaque with a thin border.
function numberAtlas(labels) {
  const W = 2048, H = 2048, cv = canvas2d(W, H), g = cv.getContext("2d");
  g.fillStyle = "#26292c"; g.fillRect(0, 0, W, H);
  g.textAlign = "center"; g.textBaseline = "middle";
  labels.forEach((l, k) => {
    const x = (k % 16) * 128, y = Math.floor(k / 16) * 64;
    g.strokeStyle = "#8d9296"; g.lineWidth = 3; g.strokeRect(x + 4, y + 4, 120, 56);
    g.fillStyle = "#f1efe8"; g.font = `bold 40px "Arial Narrow", "Roboto Condensed", Arial, sans-serif`;
    const s = Math.min(1, 104 / g.measureText(l).width);
    g.save(); g.translate(x + 64, y + 34); g.scale(s, 1); g.fillText(l, 0, 0); g.restore();
  });
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter;
  return t;
}
export const doorsState = () => group ? { meshes: group.children.length, shown: group.children.filter(m => m.visible).length } : null;
