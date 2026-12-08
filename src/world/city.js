// CBD buildings: real OpenStreetMap footprints extruded to their heights (OSM height tag, else levels × 3.5 m,
// else a two-storey guess; tools/cbd/build.mjs records which). Towers mapped as building:part pieces are drawn
// from their parts. Everything is merged into one mesh with per-vertex colours, so ~1,300 buildings cost a
// single draw call. Drawn at true height whatever the vertical exaggeration; only the base follows the ground.
// The flow model never sees these meshes: it treats the footprint cells as solid walls.
import * as THREE from "three/webgpu";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { S, houseWet } from "../sim/solver.js";
import { W, rng, pickFrom } from "./layout.js";

const C = s => new THREE.Color(s);
const GLASS = ["#6f8593", "#7c8f99", "#5f7480", "#8b9aa0", "#73817f", "#9aa29c"].map(C);
const CONCRETE = ["#d6cfbf", "#c9bea8", "#ddd6c8", "#b9b09d", "#c2b193", "#cfc2a6", "#a9a49a"].map(C);
const BRICK = ["#b98a6e", "#c49a7c", "#a9785e"].map(C);
const ROOF = C("#a5a197"), ROOF_TALL = C("#8e8c86");
const SINK = 4;                                  // walls continue this far below the base, hiding slope gaps

const WET = C("#d6127e");
let mesh = null, data = null, roofs = new Map(), shown = new Map();   // building index → roof vertex ranges; wet state shown
export const city = { get data() { return data; } };
export function setCityData(d) { data = d; }

// Split a building's rings into shapes: outer rings, each with the holes that fall inside it.
function shapesOf(b, ox, oz) {
  const n = b.n || 1, toV = r => { const v = []; for (let k = 0; k < r.length; k += 2) v.push(new THREE.Vector2(r[k] - ox, -(r[k + 1] - oz))); return v; };
  const shapes = b.rings.slice(0, n).map(r => new THREE.Shape(toV(r)));
  for (const r of b.rings.slice(n)) {
    const p = new THREE.Vector2(r[0] - ox, -(r[1] - oz));
    const home = shapes.find(s => THREE.ShapeUtils.area(s.getPoints()) && pointIn(p, s.getPoints())) || shapes[0];
    home.holes.push(new THREE.Path(toV(r)));
  }
  return shapes;
}
function pointIn(p, pts) {
  let c = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++)
    if ((pts[i].y > p.y) !== (pts[j].y > p.y) && p.x < pts[i].x + (pts[j].x - pts[i].x) * (p.y - pts[i].y) / (pts[j].y - pts[i].y)) c = !c;
  return c;
}

function colourFor(b, r) {
  if (b.h >= 45) return pickFrom(r, GLASS);
  if (b.h < 14 && r() < 0.25) return pickFrom(r, BRICK);
  return pickFrom(r, CONCRETE);
}

export function buildCity(scene) {
  if (mesh) { scene.remove(mesh); mesh.geometry.dispose(); mesh = null; }
  if (S.scene !== "cbd" || !data) return;
  const ox = data.meta.width / 2, oz = data.meta.height / 2, parts = [];
  roofs = new Map(); shown = new Map();
  let offset = 0;
  data.buildings.forEach((b, k) => {
    if (b.hidden) return;
    const r = rng(7001 + k * 131), wall = colourFor(b, r), roof = b.h >= 45 ? ROOF_TALL : ROOF;
    const bottom = b.open ? Math.max(b.mh || 0, b.h - 0.6) : b.mh || 0, grounded = bottom === 0;
    const depth = b.h - bottom + (grounded ? SINK : 0);
    if (depth <= 0.2) return;
    let g;
    try { g = new THREE.ExtrudeGeometry(shapesOf(b, ox, oz), { depth, bevelEnabled: false, curveSegments: 1 }); }
    catch { return; }                               // a degenerate footprint: skip it rather than stop the build
    g.rotateX(-Math.PI / 2);
    g.translate(0, b.base * W.vex + bottom - (grounded ? SINK : 0), 0);
    // Colour: caps (group 0) as roof, sides (group 1) as wall.
    const n = g.attributes.position.count, col = new Float32Array(n * 3);
    for (const grp of g.groups) {
      const c = grp.materialIndex === 0 ? roof : wall;
      for (let v = grp.start; v < grp.start + grp.count; v++) { col[v * 3] = c.r; col[v * 3 + 1] = c.g; col[v * 3 + 2] = c.b; }
    }
    g.setAttribute("color", new THREE.BufferAttribute(col, 3));
    const cap = g.groups.find(grp => grp.materialIndex === 0);
    if (cap) roofs.set(k, { start: offset + cap.start, count: cap.count, col: roof });
    offset += n;
    g.clearGroups();
    delete g.attributes.uv;
    parts.push(g);
  });
  if (!parts.length) return;
  const merged = mergeGeometries(parts);
  for (const g of parts) g.dispose();
  mesh = new THREE.Mesh(merged, new THREE.MeshStandardNodeMaterial({ vertexColors: true, roughness: 0.78, metalness: 0.05 }));
  mesh.castShadow = mesh.receiveShadow = true;
  scene.add(mesh);
  linkParts();
}

// A wet-count building whose outline is drawn by its parts lights up those parts' roofs.
let drawnFor = new Map();
function linkParts() {
  drawnFor = new Map();
  const parts = [];
  data.buildings.forEach((b, k) => { if (b.part && roofs.has(k)) parts.push(k); });
  data.buildings.forEach((b, k) => {
    if (!b.hidden) { if (roofs.has(k)) drawnFor.set(k, [k]); return; }
    const outer = b.rings.slice(0, b.n || 1).map(r => { const v = []; for (let i = 0; i < r.length; i += 2) v.push(new THREE.Vector2(r[i], r[i + 1])); return v; });
    drawnFor.set(k, parts.filter(p => { const r = data.buildings[p].rings[0], pt = new THREE.Vector2(r[0], r[1]); return outer.some(o => pointIn(pt, o)); }));
  });
}

// Roofs of buildings with water at the door turn magenta (a map annotation; walk mode turns it off).
export function paintCity(on) {
  if (!mesh) return;
  const col = mesh.geometry.attributes.color, a = col.array;
  let changed = false;
  for (const hs of S.houses) {
    const wet = on && houseWet(hs);
    if ((shown.get(hs.b) || false) === wet) continue;
    shown.set(hs.b, wet);
    for (const d of drawnFor.get(hs.b) || []) {
      const r = roofs.get(d), c = wet ? WET : r.col;
      for (let v = r.start; v < r.start + r.count; v++) { a[v * 3] = c.r; a[v * 3 + 1] = c.g; a[v * 3 + 2] = c.b; }
    }
    changed = true;
  }
  if (changed) col.needsUpdate = true;
}
