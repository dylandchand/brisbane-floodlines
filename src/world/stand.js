// The figure that shows where you'll stand while picking a spot to walk: a person on a ring, drawn larger the
// further away the camera is so it reads from the map view (true size up close). The ring sits on the water
// surface: magenta where you can stand, amber where you'd wade past the knee. When the spot under the pointer
// can't be stood on (a building, the river, water over waist height) the figure stands at the nearest place that
// can and a red ring with a cross marks the spot pointed at.
import * as THREE from "three/webgpu";
import { S } from "../sim/solver.js";
import { camera } from "../render/engine.js";
import { W, groundAt, evenAt, sampleCells } from "./layout.js";
import { standAt } from "./kerb.js";

const COL = { ok: 0xd6127e, wade: 0xc98a1c, no: 0xc0392b };
let fig = null, ring = null, miss = null, ringMat, spec = null;

export function buildStand(scene) {
  if (fig) return;
  const ink = new THREE.MeshStandardNodeMaterial({ color: 0x13242e, roughness: 0.6 });
  fig = new THREE.Group();
  const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.21, 0.78, 4, 12).translate(0, 0.21 + 0.39 + 0.42, 0), ink);
  const legs = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.12, 0.62, 10).translate(0, 0.31, 0), ink);
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.13, 16, 10).translate(0, 1.62, 0), ink);
  fig.add(body, legs, head);
  ringMat = new THREE.MeshBasicNodeMaterial({ color: COL.ok, side: THREE.DoubleSide });
  ring = new THREE.Mesh(new THREE.RingGeometry(0.62, 0.9, 40).rotateX(-Math.PI / 2), ringMat);
  const noMat = new THREE.MeshBasicNodeMaterial({ color: COL.no, side: THREE.DoubleSide });
  const bar = () => new THREE.PlaneGeometry(1.5, 0.2).rotateX(-Math.PI / 2);
  miss = new THREE.Group();
  miss.add(new THREE.Mesh(new THREE.RingGeometry(0.62, 0.85, 40).rotateX(-Math.PI / 2), noMat),
    new THREE.Mesh(bar().rotateY(Math.PI / 4), noMat), new THREE.Mesh(bar().rotateY(-Math.PI / 4), noMat));
  for (const o of [fig, ring, miss]) { o.visible = false; o.renderOrder = 5; o.traverse(m => { m.castShadow = false; m.receiveShadow = false; }); scene.add(o); }
}

// spec: null to hide, or { x, z, state: "ok" | "wade", from: { x, y, z } | null } (from: the spot pointed at, when
// the figure had to stand somewhere else).
export function showStand(s) {
  spec = s;
  if (!fig) return;
  fig.visible = ring.visible = !!s;
  miss.visible = !!s?.from;
  if (s) { ringMat.color.setHex(COL[s.state] || COL.ok); updateStand(); }
}

const surface = (x, z) => { const g = groundAt(x, z), h = sampleCells(x, z, c => S.h[c]) * W.vex; return h > 0 ? Math.max(g, g - evenAt(x, z) + h) : g; };
const tmp = new THREE.Vector3();

// Once a frame while shown: keep the size readable and the ring on the water as it rises.
export function updateStand() {
  if (!spec || !fig) return;
  const { x, z } = spec, g = spec.y ?? standAt(x, z);
  const k = THREE.MathUtils.clamp(camera.position.distanceTo(tmp.set(x, g, z)) / 55, 1, 26);
  fig.position.set(x, g, z); fig.scale.setScalar(k);
  ring.position.set(x, Math.max(g, surface(x, z)) + 0.06 * k, z); ring.scale.setScalar(k);
  if (spec.from) {
    const f = spec.from;
    miss.position.set(f.x, Math.max(f.y ?? -Infinity, surface(f.x, f.z)) + 0.06 * k, f.z); miss.scale.setScalar(k);   // on a roof, if one was hit
  }
}
