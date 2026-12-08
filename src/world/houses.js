// Procedural houses: one per model house, inside its 3×3-cell (18 m) footprint, facing its street.
// Low-set slab homes (the model treats each house as a solid block), hip or gable steel roofs,
// framed windows, a door, sometimes a porch and a rainwater tank, and a driveway out to the road.
// Everything is instanced, so 130 houses cost a handful of draw calls.
import * as THREE from "three/webgpu";
import { houseWet } from "../sim/solver.js";
import { W, groundAt, houseLots, pickFrom } from "./layout.js";

const C = s => new THREE.Color(s);
const WALLS = ["#efe6d2", "#e8dcc4", "#f4f1ea", "#d9c7a8", "#c9b79c", "#e9e2d6", "#b9876a", "#cfa889"].map(C);
const ROOFS = ["#dcdcd2", "#8a8d8f", "#5b5f62", "#3f4447", "#7b3b34", "#7f8c74", "#a6a39a"].map(C);  // steel roof colours
const DOORS = ["#3c5a73", "#6a3b2c", "#2f4a3a", "#f2efe6", "#8a6d4a"].map(C);
const TANKS = ["#dcdcd2", "#7f8c74", "#a6a39a", "#5b5f62"].map(C);
const FENCES = { brick: C("#9a5a43"), picket: C("#f1eee6"), steel: C("#6f746d") };
const WET = C("#d6127e");

let group, roofs = [], roofColours = [], lots = [];
export let carSpots = [], occupied = [];

// ---------- unit geometries (x across the facade, +z toward the street, y up, base at y = 0) ----------
function fromTris(pts) {
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pts.flat(), 3));
  g.computeVertexNormals();
  return g;
}
function hipRoof(ins = 0.3) {
  const A = [-0.5, 0, 0.5], B = [0.5, 0, 0.5], E = [-0.5, 0, -0.5], F = [0.5, 0, -0.5];
  const D = [-0.5 + ins, 1, 0], R = [0.5 - ins, 1, 0];
  return fromTris([A, B, R, A, R, D, F, E, D, F, D, R, E, A, D, B, F, R, A, E, F, A, F, B]);
}
function gableRoof() {
  const A = [-0.5, 0, 0.5], B = [0.5, 0, 0.5], E = [-0.5, 0, -0.5], F = [0.5, 0, -0.5];
  const D = [-0.5, 1, 0], R = [0.5, 1, 0];
  return fromTris([A, B, R, A, R, D, F, E, D, F, D, R, A, E, F, A, F, B]);
}
function gableEnds() {
  const A = [-0.5, 0, 0.5], B = [0.5, 0, 0.5], E = [-0.5, 0, -0.5], F = [0.5, 0, -0.5];
  return fromTris([E, A, [-0.5, 1, 0], B, F, [0.5, 1, 0]]);
}
const box = () => new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0);
const tank = () => new THREE.CylinderGeometry(1, 1, 1, 18).translate(0, 0.5, 0);

// ---------- instance batches ----------
class Batch {
  constructor(geometry, mat, coloured = true) { this.g = geometry; this.mat = mat; this.coloured = coloured; this.items = []; }
  add(pos, rotY, scale, col) { this.items.push([pos, rotY, scale, col]); }
  build(cast = true, receive = true) {
    const m = new THREE.InstancedMesh(this.g, this.mat, Math.max(1, this.items.length));
    m.count = this.items.length;
    const q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), mat = new THREE.Matrix4();
    this.items.forEach(([p, r, s, c], k) => {
      m.setMatrixAt(k, mat.compose(p, q.setFromAxisAngle(up, r), s));
      if (this.coloured) m.setColorAt(k, c);
    });
    m.castShadow = cast; m.receiveShadow = receive;
    return m;
  }
}
const std = (o = {}) => new THREE.MeshStandardNodeMaterial({ roughness: 0.85, metalness: 0, ...o });

export function buildHouses(scene) {
  if (group) { scene.remove(group); group.traverse(o => o.geometry?.dispose()); }
  group = new THREE.Group();
  carSpots = []; occupied = []; roofs = []; roofColours = [];
  lots = houseLots();

  const B = {
    walls: new Batch(box(), std()),
    slab: new Batch(box(), std({ color: 0xcfc8b8, roughness: 0.95 }), false),
    hip: new Batch(hipRoof(), std({ roughness: 0.45, metalness: 0.35 })),
    gable: new Batch(gableRoof(), std({ roughness: 0.45, metalness: 0.35 })),
    ends: new Batch(gableEnds(), std()),
    frame: new Batch(box(), std({ color: 0xf6f4ee, roughness: 0.6 }), false),
    glass: new Batch(box(), std({ color: 0x1f2a33, roughness: 0.08, metalness: 0.4 }), false),
    door: new Batch(box(), std({ roughness: 0.6 })),
    post: new Batch(box(), std({ color: 0xf2efe8, roughness: 0.7 }), false),
    porch: new Batch(box(), std({ roughness: 0.45, metalness: 0.35 })),
    tank: new Batch(tank(), std({ roughness: 0.5, metalness: 0.3 })),
    drive: new Batch(box(), std({ color: 0xc9c3b6, roughness: 0.92 }), false),
    fence: new Batch(box(), std({ roughness: 0.8 })),
  };
  const roofOrder = [];   // which batch and index each house's roof landed in

  for (const L of lots) {
    const r = L.r, th = Math.atan2(L.fx, L.fz), cs = Math.cos(th), sn = Math.sin(th);
    const at = (lx, lz) => new THREE.Vector3(L.x + lx * cs + lz * sn, 0, L.z - lx * sn + lz * cs);
    const place = (lx, ly, lz, base = L.base * W.vex) => { const p = at(lx, lz); p.y = base + ly; return p; };
    const v = (x, y, z) => new THREE.Vector3(x, y, z);

    const w = 10 + r() * 3.5, d = 9 + r() * 3, wallH = 2.7 + r() * 0.35, floor = 0.3;
    const wall = pickFrom(r, WALLS), roofC = pickFrom(r, ROOFS);
    const gable = r() < 0.3, over = 0.65, roofH = (gable ? 0.42 : 0.3) * Math.min(w, d);

    B.slab.add(place(0, -0.35, 0), th, v(w + 0.8, floor + 0.35, d + 0.8));
    B.walls.add(place(0, floor, 0), th, v(w, wallH, d), wall);
    const roofPos = place(0, floor + wallH, 0), roofScale = v(w + 2 * over, roofH, d + 2 * over);
    if (gable) { B.gable.add(roofPos, th, roofScale, roofC); B.ends.add(roofPos, th, roofScale, wall); roofOrder.push(["gable", B.gable.items.length - 1]); }
    else { B.hip.add(roofPos, th, roofScale, roofC); roofOrder.push(["hip", B.hip.items.length - 1]); }
    roofColours.push(roofC);

    // Openings: a window is a white frame with dark glass set just proud of the wall.
    // rot turns the opening onto a side wall; the box is always sized width × height × depth before turning.
    const opening = (lx, lz, ow, oh, sill, rot, glass = true, doorC = null) => {
      const f = place(lx, floor + sill - 0.08, lz), g = place(lx, floor + sill, lz), facing = th + rot;
      B.frame.add(f, facing, v(ow + 0.16, oh + 0.16, 0.1));
      if (glass) B.glass.add(g, facing, v(ow, oh, 0.14));
      if (doorC) B.door.add(g, facing, v(ow, oh, 0.14), doorC);
    };
    const doorX = (r() < 0.5 ? -1 : 1) * (0.8 + r() * 1.2);
    opening(doorX, d / 2, 0.95, 2.1, 0, 0, false, pickFrom(r, DOORS));
    for (const wx of [-w / 2 + 1.8, w / 2 - 1.8]) if (Math.abs(wx - doorX) > 1.8) opening(wx, d / 2, 1.6, 1.25, 0.9, 0);
    for (const wz of [-d / 4, d / 4]) { opening(-w / 2, wz, 1.3, 1.1, 1.0, Math.PI / 2); opening(w / 2, wz, 1.3, 1.1, 1.0, Math.PI / 2); }
    for (const wx of [-w / 4, w / 4]) opening(wx, -d / 2, 1.4, 1.1, 1.0, 0);

    // Porch over the front door on some houses.
    if (r() < 0.45) {
      const pw = Math.min(w * 0.6, 6), pd = 2.2;
      B.porch.add(place(doorX, floor + wallH - 0.1, d / 2 + pd / 2), th, v(pw, 0.14, pd), roofC);
      for (const s of [-1, 1]) B.post.add(place(doorX + s * (pw / 2 - 0.15), floor, d / 2 + pd - 0.15), th, v(0.14, wallH - 0.1, 0.14));
    }
    // Rainwater tank beside the house.
    const side = r() < 0.5 ? -1 : 1;
    if (r() < 0.55) {
      const t = at(side * (w / 2 + 1.4), -d / 4);
      B.tank.add(new THREE.Vector3(t.x, groundAt(t.x, t.z), t.z), th, v(1.05, 2.1, 1.05), pickFrom(r, TANKS));
    }

    // Driveway on the other side, out to the street, with a car on about half of them.
    const dx = -side * (w / 2 + 1.9), z0 = -d / 2 + 1, z1 = L.front + 1.2, dl = z1 - z0, dc = at(dx, (z0 + z1) / 2);
    B.drive.add(new THREE.Vector3(dc.x, groundAt(dc.x, dc.z) - 0.32, dc.z), th, v(3.1, 0.38, dl));
    if (r() < 0.55) carSpots.push({ x: at(dx, d / 2 + 2.5).x, z: at(dx, d / 2 + 2.5).z, rot: th, r: r() });

    // Front fence along the footpath, with a gap for the driveway; a steel side fence on one side.
    const ff = r(), fz = L.front - 0.5;
    if (ff < 0.7) {
      const kind = ff < 0.25 ? "brick" : ff < 0.55 ? "picket" : "steel", fh = kind === "steel" ? 1.5 : kind === "brick" ? 0.85 : 1.0;
      const lo = -11, hi = 11, gap0 = dx - 1.8, gap1 = dx + 1.8;
      for (const [a, b] of [[lo, gap0], [gap1, hi]]) if (b - a > 0.5) {
        const c = at((a + b) / 2, fz);
        B.fence.add(new THREE.Vector3(c.x, groundAt(c.x, c.z) - 0.1, c.z), th, v(b - a, fh + 0.1, 0.12), FENCES[kind]);
      }
    }
    if (r() < 0.75) {
      const c = at(side * 11, (fz - 13) / 2);
      B.fence.add(new THREE.Vector3(c.x, groundAt(c.x, c.z) - 0.1, c.z), th, v(0.08, 1.9, fz + 13), FENCES.steel);
    }

    // hw/hd pad the lot for tree placement; bw/bd are the walls themselves, for walk-mode collision.
    occupied.push({ x: L.x, z: L.z, cs, sn, hw: w / 2 + 3, hd: d / 2 + 2.5, bw: w / 2 + 0.4, bd: d / 2 + 0.4, dx, front: L.front });
  }

  const meshes = Object.fromEntries(Object.entries(B).map(([k, b]) => [k, b.build(k !== "drive", true)]));
  for (const m of Object.values(meshes)) group.add(m);
  roofs = roofOrder.map(([k, i]) => [meshes[k], i]);
  scene.add(group);
}

// Roofs turn magenta while the house has water at the door (the model's 0.15 m test), so the
// "houses with water at the door" figure can be read straight off the map.
export function updateHouses(highlight = true) {
  const touched = new Set();
  lots.forEach((L, k) => {
    const [m, i] = roofs[k];
    m.setColorAt(i, highlight && houseWet(L.hs) ? WET : roofColours[k]);
    touched.add(m);
  });
  for (const m of touched) m.instanceColor.needsUpdate = true;
}
