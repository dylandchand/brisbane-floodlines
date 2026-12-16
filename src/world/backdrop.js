// The land beyond the tile, seen from eye level. From the map the tile is a model on a plinth (plinth.js); walking,
// the city used to end at the tile's edge in flat haze. The backdrop carries the ground on to 12 km each way (the
// State's QldDem, LiDAR where there is some: Mt Coot-tha, the ridges of Paddington and Spring Hill, the hills across the river),
// coloured from the State's aerial imagery; the river on past the tile's ends at the level the model holds at each
// end; and the suburbs as boxes from OpenStreetMap's footprints (every one 12 m or taller, the rest within 2.6 km
// of the tile). Built by tools/cbd/backdrop.mjs into backdrop.bin and backdrop.webp. Scenery only: the model ends
// at the tile's edge, and no floodwater is drawn beyond it (the river is held at its level in the channel).
//
// When: it shows as the camera comes down to the ground, fully below 150 m and gone above 350 m (camera height
// above sea level), dithered in between (alpha hash, so no sorting). Walking it is always there; through the swoop
// down it fades in over the last few hundred metres and out again on the climb; in the map view it comes in only
// when the camera goes down near the streets. From the map's usual heights the plinth stays as it is.
//
// Cheap: one grid (about 95,000 vertices, 20 m beside the tile to 250 m at its edge), one instanced draw of boxes
// (14 triangles each), no shadows cast or taken, no new shader mid-walk (the meshes are in the scene from the
// start with stand-in geometry, so the warm-up compiles them; the data arrives after the first flood).
import * as THREE from "three/webgpu";
import {
  attribute, positionGeometry, positionWorld, cameraPosition, texture, uniform, varying, vec3, vec4, float, mix, max,
  step, abs, smoothstep, fract, floor, sin, cos, exp, dot, fwidth, uv,
} from "three/tsl";
import { S } from "../sim/solver.js";
import { W, groundCell } from "./layout.js";
import { uNight } from "../render/sky.js";
import { uSilt } from "../water/surface.js";
import { quality, scene, params } from "../render/engine.js";

const NEAR = 150, FAR = 350;                       // camera heights (m) between which it fades out
const OFF = params.has("noback");                  // ?noback: the plinth's edge as before, to compare
const uShow = uniform(1);                          // 0 … 1, dithered
const uLev = uniform(new THREE.Vector4(1, 1, 1, 1));   // the river's level at each crossing (× vex)
const uVex = uniform(1);
// Until the photo arrives a blank stands in with the same type and filters (as city.js's roof photo), so swapping it
// in builds no new shader.
const blank = new THREE.DataTexture(new Uint8Array([120, 125, 110, 255]), 1, 1);
Object.assign(blank, { colorSpace: THREE.SRGBColorSpace, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false, flipY: false, needsUpdate: true });
const colourMap = texture(blank);
let fogCol = null;
let ground = null, houses = null, group = null, data = null, loadP = null;

// The haze of distance: the far land takes the fog's colour (light it scatters toward you) on top of the scene's
// own fog, which only starts at 1.6 tile spans; 1 km out loses 6% of its colour, 6 km 30%.
function haze(col) {
  const d = positionWorld.sub(cameraPosition).length();
  const a = exp(d.div(-14000)).oneMinus().mul(0.85);
  return { color: col.mul(a.oneMinus()), emissive: vec3(fogCol).mul(a) };
}

function groundMaterial() {
  const m = new THREE.MeshStandardNodeMaterial({ metalness: 0 });
  const wet = attribute("wet", "float");
  // River vertices (joined to a crossing) stand at that crossing's level, or on their own ground where that is higher
  // (creeks running in above the tide).
  const hot = step(abs(vec4(1, 2, 3, 4).sub(wet)), vec4(0.5));
  const lvl = dot(uLev, hot), river = dot(hot, vec4(1));
  const p = positionGeometry;
  m.positionNode = vec3(p.x, mix(p.y, max(p.y, lvl), river), p.z);
  const water = smoothstep(0.35, 0.65, varying(step(0.5, wet)));
  // The river's colour as the tile's own at a distance: blue from the map, silty brown close up (plinth.js's section).
  const wcol = mix(vec3(0.025, 0.11, 0.24), vec3(0.16, 0.115, 0.05), uSilt);
  const land = colourMap.sample(uv()).rgb;
  const h = haze(mix(land, wcol, water));
  m.colorNode = h.color;
  m.emissiveNode = h.emissive;
  m.roughnessNode = mix(float(0.95), float(0.62), water);
  m.alphaHash = true;
  m.opacityNode = uShow;
  return m;
}
// colourMap.value is replaced when the texture arrives: the node keeps its own reference.
function setColourTexture(tex) { colourMap.value = tex; }

function houseMaterial() {
  const m = new THREE.MeshStandardNodeMaterial({ metalness: 0, roughness: 0.85, flatShading: true });
  const ip = attribute("ipos", "vec4"), is = attribute("isize", "vec4");   // x, base, z, angle; L, wall top, W, rise
  const g = positionGeometry, L = is.x, top = is.y, Wd = is.z, rise = is.w;
  // y: 0 the wall's foot (2 m into the ground, for slopes), 1 the eaves, 2 the ridge, whose ends draw in by half
  // the width (a hipped roof); a flat roof has no rise, and its four faces lie in one plane.
  const ridge = step(1.5, g.y);
  const u = mix(g.x.mul(L), g.x.sign().mul(max(L.sub(Wd).mul(0.5), 0)), ridge), w = g.z.mul(Wd).mul(ridge.oneMinus());
  const y = mix(mix(float(-2), top, step(0.5, g.y)), top.add(rise), ridge);
  const c = cos(ip.w), s = sin(ip.w);
  m.positionNode = vec3(ip.x.add(u.mul(c)).sub(w.mul(s)), ip.y.mul(uVex).add(y), ip.z.add(u.mul(s)).add(w.mul(c)));
  const roof = varying(attribute("part", "float")), wall = attribute("iwall", "vec3"), rc = attribute("iroof", "vec3");
  const kind = attribute("ivar", "vec2");                    // type, and a number 0 … 1 for this building
  // Towers: storeys 3.3 m, glass between spandrels, averaged to one tone once a storey is under a couple of pixels.
  const wy = varying(y), along = varying(u.add(w));
  const tower = step(5.5, kind.x);
  const band = smoothstep(0.18, 0.24, fract(wy.div(3.3))).mul(smoothstep(0.9, 0.84, fract(wy.div(3.3))));
  const fade = smoothstep(0.35, 0.9, fwidth(wy).div(3.3));
  const glass = mix(band, float(0.6), fade).mul(tower);
  const wallC = mix(wall, vec3(0.3, 0.37, 0.43), glass.mul(0.7));
  const h = haze(mix(wallC, rc, roof));
  m.colorNode = h.color;
  // After dark: lit floors on towers (about one in five), a lit window on a third of the houses; to an even glow from afar.
  const hash = n => fract(sin(n.mul(12.9898)).mul(43758.5453));
  const floorLit = step(0.8, hash(floor(wy.div(3.3)).add(kind.y.mul(97))));
  const winTower = smoothstep(0.1, 0.2, fract(along.div(1.6))).mul(smoothstep(0.85, 0.75, fract(along.div(1.6)))).mul(band);
  const winHouse = step(kind.y, 0.33).mul(smoothstep(0.8, 1.0, wy)).mul(smoothstep(2.3, 2.1, wy)).mul(smoothstep(0.3, 0.4, fract(along.div(3.4)))).mul(smoothstep(0.75, 0.65, fract(along.div(3.4))));
  const fadeW = smoothstep(0.3, 1.0, fwidth(along).div(1.6));
  const lit = mix(mix(winHouse, step(kind.y, 0.33).mul(0.12), fadeW), mix(floorLit.mul(winTower), float(0.1), fadeW), tower).mul(roof.oneMinus());
  m.emissiveNode = h.emissive.add(vec3(1.0, 0.78, 0.5).mul(lit).mul(uNight).mul(0.4));
  m.alphaHash = true;
  m.opacityNode = uShow;
  return m;
}

// A unit box: walls from y 0 to 1, a roof from the eaves (1) to a ridge (2) along x; footprint ±0.5. No floor.
function unitHouse() {
  const P = [], R = [];
  const quad = (a, b, c, d, r) => { P.push(...a, ...b, ...c, ...a, ...c, ...d); for (let k = 0; k < 6; k++) R.push(r); };
  const tri = (a, b, c, r) => { P.push(...a, ...b, ...c); R.push(r, r, r); };
  const h = 0.5;
  // walls, counter-clockwise from outside
  quad([-h, 0, h], [h, 0, h], [h, 1, h], [-h, 1, h], 0);
  quad([h, 0, -h], [-h, 0, -h], [-h, 1, -h], [h, 1, -h], 0);
  quad([h, 0, h], [h, 0, -h], [h, 1, -h], [h, 1, h], 0);
  quad([-h, 0, -h], [-h, 0, h], [-h, 1, h], [-h, 1, -h], 0);
  // roof: two slopes and two hips; ridge points at x = ±0.5 (moved in by the shader), z 0
  quad([-h, 1, h], [h, 1, h], [h, 2, 0], [-h, 2, 0], 1);
  quad([h, 1, -h], [-h, 1, -h], [-h, 2, 0], [h, 2, 0], 1);
  tri([h, 1, h], [h, 1, -h], [h, 2, 0], 1);
  tri([-h, 1, -h], [-h, 1, h], [-h, 2, 0], 1);
  const geo = new THREE.InstancedBufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(P, 3));
  geo.setAttribute("part", new THREE.Float32BufferAttribute(R, 1));
  return geo;
}
function houseGeometry(n, fill) {
  const geo = unitHouse();
  const ipos = new Float32Array(n * 4), isize = new Float32Array(n * 4), iwall = new Float32Array(n * 3), iroof = new Float32Array(n * 3), ivar = new Float32Array(n * 2);
  if (fill) fill(ipos, isize, iwall, iroof, ivar);
  geo.setAttribute("ipos", new THREE.InstancedBufferAttribute(ipos, 4));
  geo.setAttribute("isize", new THREE.InstancedBufferAttribute(isize, 4));
  geo.setAttribute("iwall", new THREE.InstancedBufferAttribute(iwall, 3));
  geo.setAttribute("iroof", new THREE.InstancedBufferAttribute(iroof, 3));
  geo.setAttribute("ivar", new THREE.InstancedBufferAttribute(ivar, 2));
  geo.instanceCount = n;
  return geo;
}

// Stand-in ground (two triangles with every attribute), so the warm-up compiles the real thing's shader.
function groundStandIn() {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute([0, -500, 0, 1, -500, 0, 0, -500, 1], 3));
  geo.setAttribute("normal", new THREE.Float32BufferAttribute([0, 1, 0, 0, 1, 0, 0, 1, 0], 3));
  geo.setAttribute("uv", new THREE.Float32BufferAttribute([0, 0, 1, 0, 0, 1], 2));
  geo.setAttribute("wet", new THREE.Float32BufferAttribute([0, 1, 9], 1));
  return geo;
}

export function buildBackdrop(scn = scene) {
  if (!group) {
    fogCol = uniform(scn.fog.color);
    group = new THREE.Group();
    group.name = "backdrop";
    ground = new THREE.Mesh(groundStandIn(), groundMaterial());
    houses = new THREE.Mesh(houseGeometry(1), houseMaterial());
    for (const o of [ground, houses]) { o.frustumCulled = false; o.castShadow = o.receiveShadow = false; }
    ground.name = "backdrop ground"; houses.name = "backdrop buildings";
    group.add(ground, houses);
    scn.add(group);
  }
  group.visible = S.scene === "cbd";
  uVex.value = W.vex;
  if (data && S.scene === "cbd") fill();
}

// ---- the data
export function loadBackdrop(dir) {
  loadP ||= (async () => {
    const [bin, img] = await Promise.all([
      fetch(dir + "backdrop.bin").then(r => { if (!r.ok) throw new Error(r.status); return r.arrayBuffer(); }),
      fetch(dir + (quality === "low" ? "backdrop-low.webp" : "backdrop.webp")).then(r => { if (!r.ok) throw new Error(r.status); return r.blob(); }),
    ]);
    const u = new Uint8Array(bin);
    if (String.fromCharCode(...u.subarray(0, 4)) !== "FLBD") throw new Error("not a backdrop file");
    const hl = new DataView(bin).getUint32(4, true), header = JSON.parse(new TextDecoder().decode(u.subarray(8, 8 + hl)));
    const raw = new Uint8Array(await new Response(new Blob([u.subarray(8 + hl)]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer());
    const { nx, nz, nb } = header, nv = nx * nz;
    let o = 0;
    const take = (T, n) => { const a = new T(raw.buffer.slice(o, o + n * T.BYTES_PER_ELEMENT)); o += n * T.BYTES_PER_ELEMENT; return a; };
    data = { header, ground: take(Int16Array, nv), water: take(Uint8Array, nv) };   // (take copies, so no alignment)
    data.b = { x: take(Int16Array, nb), z: take(Int16Array, nb), base: take(Int16Array, nb), L: take(Uint16Array, nb), W: take(Uint16Array, nb), h: take(Uint16Array, nb), t: take(Uint8Array, nb), kind: take(Uint8Array, nb) };
    const bmp = await createImageBitmap(img, { colorSpaceConversion: "none" });
    const tex = new THREE.Texture(bmp);
    Object.assign(tex, { colorSpace: THREE.SRGBColorSpace, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: true, flipY: false, anisotropy: 16, wrapS: THREE.ClampToEdgeWrapping, wrapT: THREE.ClampToEdgeWrapping, needsUpdate: true });
    setColourTexture(tex);
    if (group && S.scene === "cbd") fill();
  })().catch(e => { loadP = null; console.warn("backdrop not loaded:", e); });
  return loadP;
}

// u along the grid's lines (piecewise linear) for a world coordinate.
function lineFrac(a, x) {
  let lo = 0, hi = a.length - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (a[m] <= x) lo = m; else hi = m; }
  return (lo + Math.max(0, Math.min(1, (x - a[lo]) / (a[hi] - a[lo])))) / (a.length - 1);
}

const WALLS = {
  house: [[0.86, 0.84, 0.78], [0.9, 0.88, 0.82], [0.84, 0.79, 0.64], [0.55, 0.37, 0.29], [0.72, 0.76, 0.78], [0.78, 0.73, 0.66]],
  work: [[0.7, 0.68, 0.64], [0.78, 0.75, 0.7], [0.62, 0.62, 0.6], [0.82, 0.8, 0.76]],
  shed: [[0.66, 0.68, 0.7], [0.58, 0.6, 0.6], [0.74, 0.72, 0.66]],
  flats: [[0.88, 0.86, 0.8], [0.8, 0.78, 0.72], [0.74, 0.7, 0.64], [0.6, 0.45, 0.36]],
  tower: [[0.72, 0.72, 0.7], [0.62, 0.66, 0.7], [0.8, 0.78, 0.74], [0.5, 0.55, 0.6]],
};
const ROOFS = {
  pitched: [[0.55, 0.31, 0.23], [0.42, 0.44, 0.45], [0.8, 0.8, 0.76], [0.27, 0.29, 0.31], [0.47, 0.22, 0.18], [0.33, 0.39, 0.35], [0.5, 0.48, 0.44]],
  flat: [[0.72, 0.72, 0.7], [0.84, 0.84, 0.82], [0.56, 0.57, 0.58], [0.64, 0.62, 0.58]],
};
const pick = (list, r) => list[Math.min(list.length - 1, Math.floor(r * list.length))];

function fill() {
  const { header: H, ground: G, water: Wt, b } = data, { nx, nz, xs, zs } = H, vex = W.vex;
  uVex.value = vex;
  const [XH, ZH] = H.hole;
  const hole = (i, j) => Math.abs(xs[i]) < XH - 0.01 && Math.abs(zs[j]) < ZH - 0.01;
  // the grid's vertices, then the skirt's inner ring (the tile's edge cells)
  const pos = [], uvs = [], wet = [], idx = [];
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
    const v = j * nx + i;
    pos.push(xs[i], G[v] / 10 * vex, zs[j]);
    uvs.push(i / (nx - 1), j / (nz - 1));
    const w = Wt[v];
    wet.push(w === 0 ? 0 : w === 255 ? 9 : w);
  }
  for (let j = 0; j < nz - 1; j++) for (let i = 0; i < nx - 1; i++) {
    const cx = (xs[i] + xs[i + 1]) / 2, cz = (zs[j] + zs[j + 1]) / 2;
    if (Math.abs(cx) < XH && Math.abs(cz) < ZH) continue;
    const a = j * nx + i, b2 = a + 1, c = a + nx, d = c + 1;
    idx.push(a, c, b2, b2, c, d);
  }
  // Skirt: from each edge cell of the tile (its centre, the model's ground there) to the grid's hole, side by side.
  const { NX, NY, DX } = S, xe = (NX - 1) / 2 * DX, ze = (NY - 1) / 2 * DX;
  const crossing = new Map();
  H.crossings.forEach((cells, k) => { for (const c of cells) crossing.set(c, k + 1); });
  const inner = (c, x, z) => {
    const v = pos.length / 3;
    pos.push(x, groundCell(c) * vex, z);
    uvs.push(lineFrac(xs, x), lineFrac(zs, z));
    wet.push(crossing.get(c) || 0);
    return v;
  };
  const gi = (i, j) => j * nx + i;
  const ix0 = xs.findIndex(v => Math.abs(v + XH) < 0.05), ix1 = xs.findIndex(v => Math.abs(v - XH) < 0.05);
  const iz0 = zs.findIndex(v => Math.abs(v + ZH) < 0.05), iz1 = zs.findIndex(v => Math.abs(v - ZH) < 0.05);
  const sides = [
    // north, west → east
    [[...Array(NX).keys()].map(i => inner(i, (i - (NX - 1) / 2) * DX, -ze)), [...Array(ix1 - ix0 + 1).keys()].map(k => gi(ix0 + k, iz0))],
    // east, north → south
    [[...Array(NY).keys()].map(j => inner(j * NX + NX - 1, xe, (j - (NY - 1) / 2) * DX)), [...Array(iz1 - iz0 + 1).keys()].map(k => gi(ix1, iz0 + k))],
    // south, east → west
    [[...Array(NX).keys()].map(k => { const i = NX - 1 - k; return inner((NY - 1) * NX + i, (i - (NX - 1) / 2) * DX, ze); }), [...Array(ix1 - ix0 + 1).keys()].map(k => gi(ix1 - k, iz1))],
    // west, south → north
    [[...Array(NY).keys()].map(k => { const j = NY - 1 - k; return inner(j * NX, -xe, (j - (NY - 1) / 2) * DX); }), [...Array(iz1 - iz0 + 1).keys()].map(k => gi(ix0, iz1 - k))],
  ];
  // Zip each side's two rows into triangles by their share of the way along (both rows run corner to corner).
  for (const [A, B] of sides) {
    let a = 0, b2 = 0;
    const fa = k => k / (A.length - 1), fb = k => k / (B.length - 1);
    while (a < A.length - 1 || b2 < B.length - 1) {
      if (b2 === B.length - 1 || (a < A.length - 1 && fa(a + 1) < fb(b2 + 1))) { idx.push(A[a], A[a + 1], B[b2]); a++; }
      else { idx.push(A[a], B[b2 + 1], B[b2]); b2++; }
    }
  }
  // the corners: the tile's corner cell to the hole's corner is covered by the sides' end triangles
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geo.setAttribute("wet", new THREE.Float32BufferAttribute(wet, 1));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  const n = geo.attributes.normal;
  for (let v = 0; v < wet.length; v++) if (wet[v]) n.setXYZ(v, 0, 1, 0);   // water lies level
  ground.geometry.dispose(); ground.geometry = geo;
  data.triangles = idx.length / 3;

  // the buildings
  const nb = b.x.length;
  const hg = houseGeometry(nb, (ipos, isize, iwall, iroof, ivar) => {
    for (let k = 0; k < nb; k++) {
      const type = b.kind[k] & 15, pitched = b.kind[k] & 16, L = b.L[k] / 10, Wd = b.W[k] / 10, h = b.h[k] / 10;
      const r1 = fract1(k * 0.6180339 + 0.13), r2 = fract1(k * 0.7548776 + 0.57), r3 = fract1(k * 0.5698403 + 0.29);
      const rise = pitched ? Math.min(0.3 * Wd, 0.35 * h) : 0;
      ipos.set([b.x[k] / 2, b.base[k] / 10, b.z[k] / 2, b.t[k] / 256 * Math.PI], k * 4);
      isize.set([L, h - rise, Wd, rise], k * 4);
      const wl = type === 0 ? WALLS.house : type === 2 ? WALLS.flats : type === 3 || type === 5 ? WALLS.shed : type >= 6 ? WALLS.tower : WALLS.work;
      iwall.set(pick(wl, r1), k * 3);
      iroof.set(pick(pitched ? ROOFS.pitched : ROOFS.flat, r2), k * 3);
      ivar.set([type, r3], k * 2);
    }
  });
  houses.geometry.dispose(); houses.geometry = hg;
  data.buildings = nb;
  updateBackdropWater();
}
const fract1 = v => v - Math.floor(v);

// The river's level at each crossing: the water surface the model has in that crossing's edge cells (their middle
// value). Called with each water update.
export function updateBackdropWater() {
  if (!data || S.scene !== "cbd") return;
  const lv = [1, 1, 1, 1];
  data.header.crossings.slice(0, 4).forEach((cells, k) => {
    const s = cells.map(c => S.z[c] + S.h[c]).sort((a, b) => a - b);
    lv[k] = s[s.length >> 1] * W.vex;
  });
  uLev.value.set(...lv);
}

// Each frame: how much of it shows, from the camera's height.
export function updateBackdrop(camera) {
  if (!group) return;
  const t = Math.min(1, Math.max(0, (camera.position.y - NEAR) / (FAR - NEAR))), v = 1 - t * t * (3 - 2 * t);
  uShow.value = v;
  group.visible = !OFF && !hold && S.scene === "cbd" && v > 0.002;
}
let hold = false;
// For measuring: hide it whatever the camera (console: backdrop off and on in one page load).
export function holdBackdrop(off) { hold = !!off; }
export const backdropShown = () => (group?.visible ? uShow.value : 0);
export const backdropState = () => ({ loaded: !!data, triangles: data?.triangles, buildings: data?.buildings, show: uShow.value, levels: uLev.value.toArray?.() ?? [uLev.value.x, uLev.value.y, uLev.value.z, uLev.value.w] });
