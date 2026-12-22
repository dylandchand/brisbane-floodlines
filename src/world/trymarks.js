// The buildings a "Try it" run changed (ui/tryit.js), marked on the map: a badge standing over each, a green one with
// a tick where the change kept water from the door, an orange one with an exclamation mark where water came that
// hadn't, and the roof under it washed the same colour. The badges face the viewer at a steady size on screen and
// show through towers, so none is lost behind one; the shapes differ, not only the colours. And the wall being drawn
// (showWall): the ground's own levee is a dark step lost in a street's shade, so its cells stand as bright blocks,
// faintly there through whatever is in front.
import * as THREE from "three/webgpu";
import { S } from "../sim/solver.js";
import { scene, camera, renderer } from "../render/engine.js";
import { W, cellX, cellZ, groundCell } from "./layout.js";
import { city, topAt } from "./city.js";

export const DRY = "#1f9d63", WET = "#e8761a";
const PX = 11, LIFT = 6;                            // badge radius (CSS px); metres above the roof
let group = null, badges = [];
const m4 = new THREE.Matrix4(), pos = new THREE.Vector3(), size = new THREE.Vector3();

// A disc in a pale rim with its sign on it, drawn in that order in one mesh (depth isn't tested, so order is what counts).
function badge(hex, tick) {
  const P = [], C = [], tri = (pts, col) => { for (const [x, y] of pts) { P.push(x, y, 0); C.push(col.r, col.g, col.b); } };
  const disc = (r, col) => { for (let k = 0; k < 28; k++) { const a = k / 28 * 2 * Math.PI, b = (k + 1) / 28 * 2 * Math.PI; tri([[0, 0], [r * Math.cos(a), r * Math.sin(a)], [r * Math.cos(b), r * Math.sin(b)]], col); } };
  const bar = (x0, y0, x1, y1, w, col) => { const l = Math.hypot(x1 - x0, y1 - y0), ux = -(y1 - y0) / l * w, uy = (x1 - x0) / l * w; tri([[x0 + ux, y0 + uy], [x0 - ux, y0 - uy], [x1 - ux, y1 - uy]], col); tri([[x0 + ux, y0 + uy], [x1 - ux, y1 - uy], [x1 + ux, y1 + uy]], col); };
  const white = new THREE.Color("#fdfdf8"), c = new THREE.Color(hex);
  disc(1.22, white); disc(1, c);
  if (tick) { bar(-0.46, 0.02, -0.1, -0.36, 0.11, white); bar(-0.17, -0.38, 0.5, 0.4, 0.11, white); }
  else { bar(0, 0.6, 0, -0.12, 0.12, white); bar(0, -0.34, 0, -0.58, 0.12, white); }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(P, 3)); g.setAttribute("color", new THREE.Float32BufferAttribute(C, 3));
  return g;
}
const flat = o => new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide, transparent: true, depthWrite: false, toneMapped: false, ...o });

export function clearMarks() {
  if (!group) return;
  scene.remove(group);
  group.traverse(o => { o.geometry?.dispose(); o.material?.dispose(); });
  group = null; badges = [];
}

// dry, wet: indices into S.houses.
export function showMarks(dry, wet) {
  clearMarks();
  group = new THREE.Group();
  const bs = city.data?.buildings, ox = S.NX * S.DX / 2, oz = S.NY * S.DX / 2;
  for (const [list, hex, tick] of [[dry, DRY, true], [wet, WET, false]]) {
    if (!list.length) continue;
    const at = [], P = [];
    for (const k of list) {
      const hs = S.houses[k], b = bs?.[hs.b]; if (!b) continue;
      let top = b.h;
      for (const c of hs.cells) top = Math.max(top, topAt(hs.b, (c % S.NX + 0.5) * S.DX, (((c / S.NX) | 0) + 0.5) * S.DX));
      const y = b.base * W.vex + top;
      at.push([cellX(hs.i), y + LIFT, cellZ(hs.j)]);
      for (const r of b.rings.slice(0, b.n || 1)) {
        const pts = []; for (let i = 0; i + 1 < r.length; i += 2) pts.push(new THREE.Vector2(r[i] - ox, r[i + 1] - oz));
        for (const t of THREE.ShapeUtils.triangulateShape(pts, [])) for (const i of t) P.push(pts[i].x, y + 0.8, pts[i].y);
      }
    }
    const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.Float32BufferAttribute(P, 3));
    const wash = new THREE.Mesh(g, flat({ color: hex, opacity: 0.62 }));
    wash.renderOrder = 5;
    const mesh = new THREE.InstancedMesh(badge(hex, tick), flat({ vertexColors: true, depthTest: false }), Math.max(1, at.length));
    mesh.count = at.length; mesh.frustumCulled = false; mesh.renderOrder = 6;
    badges.push({ mesh, at });
    group.add(wash, mesh);
  }
  scene.add(group);
  updateMarks();
}

// cells: the wall's cells, already raised in S (buildWall), height in metres; none takes it away.
let wall = null;
export function showWall(cells, height = 2) {
  if (!cells.length) { if (wall) wall.visible = false; return; }
  if (!wall) {
    wall = new THREE.Group();
    const solid = new THREE.Mesh(new THREE.BufferGeometry(), flat({ vertexColors: true, opacity: 0.96 })), ghost = new THREE.Mesh(solid.geometry, flat({ vertexColors: true, opacity: 0.45, depthTest: false }));
    solid.renderOrder = 4; ghost.renderOrder = 3; solid.frustumCulled = ghost.frustumCulled = false;
    wall.add(ghost, solid); scene.add(wall);
  }
  const P = [], C = [], has = new Set(cells), h = S.DX / 2, top = new THREE.Color("#ffe07a"), side = new THREE.Color("#d79a1e");
  const quad = (a, b, c, d, col) => { for (const v of [a, b, c, a, c, d]) { P.push(...v); C.push(col.r, col.g, col.b); } };
  for (const c of cells) {
    const x = cellX(c % S.NX), z = cellZ((c / S.NX) | 0), y1 = groundCell(c) * W.vex + 0.25, y0 = y1 - height * W.vex - 0.5, x0 = x - h, x1 = x + h, z0 = z - h, z1 = z + h;
    quad([x0, y1, z0], [x0, y1, z1], [x1, y1, z1], [x1, y1, z0], top);
    if (!has.has(c - 1)) quad([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], side);
    if (!has.has(c + 1)) quad([x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], side);
    if (!has.has(c - S.NX)) quad([x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], side);
    if (!has.has(c + S.NX)) quad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], side);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(P, 3)); g.setAttribute("color", new THREE.Float32BufferAttribute(C, 3));
  wall.children[0].geometry.dispose(); for (const m of wall.children) m.geometry = g;
  wall.visible = true;
}

export const marksShown = on => { if (group) group.visible = on; };

// Once a frame while they show: turned to the camera, the same size on screen near and far (a little smaller from afar).
export function updateMarks() {
  if (!group?.visible) return;
  const px = 2 * Math.tan(camera.fov * Math.PI / 360) / (renderer.domElement.clientHeight || 800);
  for (const { mesh, at } of badges) {
    at.forEach(([x, y, z], k) => {
      pos.set(x, y, z);
      const d = camera.position.distanceTo(pos), r = PX * px * d * (d > 1200 ? Math.max(0.6, Math.sqrt(1200 / d)) : 1);
      m4.compose(pos, camera.quaternion, size.set(r, r, r));
      mesh.setMatrixAt(k, m4);
    });
    mesh.instanceMatrix.needsUpdate = true;
  }
}
