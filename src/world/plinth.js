// The tile as a model on a plinth. Past its edges the bright lower half of the sky showed and the city
// floated over white; now the tile is a block cut out of the ground: the edge cells' ground continues down its
// sides as soil in layers, water stands in section where the river or a flood meets the edge (rising and
// falling with it), and the block sits on a dark base on a plain floor that fades into the haze. It owns the
// edge instead of pretending the city carries on. Scenery only: the model ends at the tile edge.
import * as THREE from "three/webgpu";
import { attribute, positionWorld, color, vec3, vec2, float, mix, smoothstep, floor, fract, sin, dot, abs, max, uniform, mx_noise_float } from "three/tsl";
import { S } from "../sim/solver.js";
import { W, cellX, cellZ, groundCell } from "./layout.js";
import { uNight, uMapLook } from "../render/sky.js";
import { MIRROR_SKIP } from "../render/engine.js";
import { uSilt, pal } from "../water/surface.js";

const LIP = 9, LIP_H = 7, DEPTH = 14;              // base: wider than the block by 9 m, 7 m deep; soil 14 m below the lowest edge ground
const uHalf = uniform(new THREE.Vector2());
let group = null, sides = null, base = 0;

// The four sides, each its own run of edge cells (corners in both), so the corners stay crisp.
function runs() {
  const { NX, NY } = S, st = Math.max(1, Math.round(Math.max(NX, NY) / 260));
  const run = (n, at) => { const out = []; for (let k = 0; k < n; k += st) out.push(at(k)); out.push(at(n - 1)); return out; };
  return [
    run(NX, i => i),                                  // north, west → east
    run(NY, j => j * NX + NX - 1),                    // east, north → south
    run(NX, i => (NY - 1) * NX + NX - 1 - i),         // south, east → west
    run(NY, j => (NY - 1 - j) * NX),                  // west, south → north
  ];
}

const ground = c => groundCell(c) * W.vex;
// Where a building stands across the tile's edge the model's ground is raised to its wall: the edge follows the real ground
// there, or a sheet of water colour climbs 8 m up beside it.
const top = c => { const g = groundCell(c); return (S.z[c] > g + 0.01 ? g : Math.max(g, S.z[c] + S.h[c])) * W.vex; };

function sideMaterial() {
  const m = new THREE.MeshStandardNodeMaterial({ roughness: 0.92, metalness: 0, side: THREE.DoubleSide });
  const p = positionWorld, bed = attribute("bed", "float");
  const along = p.x.add(p.z);
  // Water in section: darker with depth, the colour of the surface (blue on the map, brown close up).
  const below = bed.sub(p.y), wd = p.y.sub(bed);
  const water = mix(mix(pal.side, color(0x8a7550), uSilt), mix(pal.sideDeep, color(0x3d3322), uSilt), smoothstep(0, 9, attribute("wdepth", "float").sub(wd))).mul(0.95);
  // Soil: a dark topsoil band, then layers by height with wavy edges, rock grey toward the bottom.
  const wav = mx_noise_float(vec3(along.div(90), p.y.div(30), 3)).mul(1.4);
  const layer = floor(p.y.add(wav).div(3.2));
  const pick = fract(sin(layer.mul(12.9898)).mul(43758.5453));
  const strata = mix(mix(color(0x8c6c4b), color(0xa8845c), pick), color(0x6e5640), smoothstep(0.6, 0.9, pick));
  const deep = smoothstep(6, 16, below);
  const grain = mx_noise_float(vec3(along.div(6), p.y.div(2.5), 11)).mul(0.08).add(1);
  const soil = mix(mix(strata, color(0x7a756b), deep.mul(0.6)), color(0x4a3a2b), smoothstep(0.4, 1.4, below).oneMinus().mul(smoothstep(-0.01, 0.2, below))).mul(grain);
  const isWater = smoothstep(0.02, 0.12, wd);
  m.colorNode = mix(soil, water, isWater);
  // A model in a studio: the shaded sides still read, so the soil carries a little of its own light by day.
  m.emissiveNode = soil.mul(isWater.oneMinus()).mul(uNight.mul(-0.7).add(1).mul(0.14));
  m.roughnessNode = mix(float(0.95), float(0.35), isWater);
  return m;
}

// The base under the block and the floor around it. The floor darkens toward the block (a soft contact
// shadow) and the fog fades it into the horizon.
// Far out (past the backdrop's land, 7–11.5 km from the middle) it goes wholly to the fog's colour, lit or not, so
// at low angles it meets the sky without a darker band along the horizon (the scene's fog alone left it about a
// fifth its own grey there).
function floorMaterial(fogColour) {
  const m = new THREE.MeshStandardNodeMaterial({ roughness: 1, metalness: 0 });
  const p = positionWorld;
  const out = vec2(abs(p.x).sub(uHalf.x), abs(p.z).sub(uHalf.y)).max(0).length();
  // From the map the floor was kilometres of the same lit grey up to that point, a grey wall across the top of a wide
  // view; now it thins into the haze from the block's edge outward (a third of the way by 2.5 km), so the land
  // pales toward the horizon as air does (21 Dec 2026). At eye level the backdrop's land covers it.
  const far = max(smoothstep(7000, 11500, max(abs(p.x), abs(p.z))), mix(smoothstep(300, 9000, out).pow(0.8), smoothstep(100, 5000, out).pow(0.75), uMapLook));   // (sooner in the map's own light, and cooler: a warm sun on this grey was the colour of cardboard)
  m.colorNode = mix(color(0x8e979c), color(0x7d95a6), uMapLook).mul(smoothstep(0, 260, out).mul(0.45).add(0.55)).mul(far.oneMinus());
  m.emissiveNode = vec3(uniform(fogColour)).mul(far);
  return m;
}

export function buildPlinth(scene) {
  if (group) { scene.remove(group); group.traverse(o => { o.geometry?.dispose(); o.material?.dispose(); }); }
  group = new THREE.Group();
  const R = runs();
  let lo = Infinity;
  for (const run of R) for (const c of run) lo = Math.min(lo, ground(c));
  base = lo - DEPTH * W.vex;
  const hx = cellX(S.NX - 1), hz = cellZ(S.NY - 1);
  uHalf.value.set(hx, hz);

  // Sides: per edge sample three heights, top (water or ground), bed (ground) and the bottom.
  const n = R.reduce((a, r) => a + r.length, 0);
  const pos = new Float32Array(n * 3 * 3), bed = new Float32Array(n * 3), wdepth = new Float32Array(n * 3), idx = [];
  sides = { cells: [], pos, bed, wdepth };
  let v = 0;
  for (const run of R) {
    const first = v;
    for (const c of run) {
      const i = c % S.NX, j = (c - i) / S.NX, x = cellX(i), z = cellZ(j);
      for (let k = 0; k < 3; k++) { pos[(v * 3 + k) * 3] = x; pos[(v * 3 + k) * 3 + 2] = z; }
      sides.cells.push(c);
      v++;
    }
    for (let k = first; k < v - 1; k++) {
      const a = k * 3, b = (k + 1) * 3;
      idx.push(a, a + 1, b, b, a + 1, b + 1);             // top → bed
      idx.push(a + 1, a + 2, b + 1, b + 1, a + 2, b + 2); // bed → bottom
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  geo.setAttribute("bed", new THREE.BufferAttribute(bed, 1));
  geo.setAttribute("wdepth", new THREE.BufferAttribute(wdepth, 1));
  geo.setIndex(idx);
  sides.mesh = new THREE.Mesh(geo, sideMaterial());
  sides.mesh.receiveShadow = true;
  sides.mesh.frustumCulled = false;
  // Normals once: each side is a vertical wall whose vertices move only up and down, so they never change. Worked
  // out on stand-in heights (top 1, bed 0, bottom −1) so no triangle is flat; heights() used to recompute them on
  // every centimetre the river moved, with a lot of garbage.
  for (let k = 0; k < sides.cells.length * 3; k++) pos[k * 3 + 1] = 1 - (k % 3);
  geo.computeVertexNormals();
  heights();

  // Base: a dark slab a little wider than the block, its top a ledge around the foot of the soil.
  const slab = new THREE.Mesh(new THREE.BoxGeometry(2 * hx + 2 * LIP, LIP_H, 2 * hz + 2 * LIP),
    new THREE.MeshStandardNodeMaterial({ color: 0x1c262d, roughness: 0.55, metalness: 0.1 }));
  slab.position.y = base - LIP_H / 2;
  slab.receiveShadow = slab.castShadow = true;

  const fl = new THREE.Mesh(new THREE.PlaneGeometry(60000, 60000).rotateX(-Math.PI / 2), floorMaterial(scene.fog.color));
  fl.position.y = base - LIP_H;
  fl.receiveShadow = true; fl.layers.set(MIRROR_SKIP);

  group.add(sides.mesh, slab, fl);
  scene.add(group);
}

// Heights of the sides: water stands in section where an edge cell is wet; only those move with the flood.
let lastStage = NaN;
function heights() {
  const { cells, pos, bed, wdepth } = sides;
  for (let k = 0; k < cells.length; k++) {
    const c = cells[k], g = ground(c), t = top(c);
    pos[(k * 3) * 3 + 1] = t; pos[(k * 3 + 1) * 3 + 1] = g; pos[(k * 3 + 2) * 3 + 1] = base;
    for (let q = 0; q < 3; q++) { bed[k * 3 + q] = g; wdepth[k * 3 + q] = t - g; }
  }
  const a = sides.mesh.geometry.attributes;
  a.position.needsUpdate = a.bed.needsUpdate = a.wdepth.needsUpdate = true;
}

// Called with each water update; skipped unless the river has moved a centimetre.
export function updatePlinth() {
  if (!sides || Math.abs(S.stage - lastStage) < 0.01) return;
  lastStage = S.stage;
  heights();
}
