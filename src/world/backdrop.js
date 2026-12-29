// The land beyond the tile, seen from eye level. From the map the tile is a model on a plinth (plinth.js); walking,
// the city used to end at the tile's edge in flat haze. The backdrop carries the ground on to 12 km each way (the
// State's QldDem, LiDAR where there is some: Mt Coot-tha, the ridges of Paddington and Spring Hill, the hills across the river),
// coloured from the State's aerial imagery; the river on past the tile's ends at the level the model holds at each
// end; and the suburbs as boxes from OpenStreetMap's footprints (every one 12 m or taller, the rest within 2.6 km
// of the tile). Built by tools/cbd/backdrop.mjs into backdrop.bin, backdrop.webp (and backdrop-near.webp, the 600 m
// round the tile at 2.5 m). Scenery only: the model ends
// at the tile's edge, and no floodwater is drawn beyond it (the river is held at its level in the channel).
//
// When: it shows as the camera comes down to the ground, fully below 150 m and gone above 350 m (camera height
// above sea level), thinning into the haze in between (blended, see haze and fadeOut). Walking it is always there; through the swoop
// down it fades in over the last few hundred metres and out again on the climb; in the map view it comes in only
// when the camera goes down near the streets. From the map's usual heights the tile stands on its plinth with, on
// desktop, a ring of the nearby blocks round it and a circle of the suburbs under the pointer (MAP_MODE below).
//
// Cheap: one grid (about 95,000 vertices, 20 m beside the tile to 250 m at its edge), the river's triangles of it
// drawn again as water, one instanced draw of boxes (14 triangles each), no shadows cast or taken, no new shader mid-walk (the meshes are in the scene from the
// start with stand-in geometry, so the warm-up compiles them; the data arrives after the first flood).
import * as THREE from "three/webgpu";
import {
  attribute, positionGeometry, positionWorld, cameraPosition, texture, uniform, varying, vec2, vec3, vec4, float, mix, max,
  min, step, abs, smoothstep, fract, floor, sin, cos, exp, dot, fwidth, uv, color, time, mx_noise_vec3, normalize,
  transformNormalToView,
} from "three/tsl";
import { S } from "../sim/solver.js";
import { W, groundCell } from "./layout.js";
import { uNight, cloudShade } from "../render/sky.js";
import { uSilt, uWalk, PAL, MUD } from "../water/surface.js";
import { sendRange } from "../render/upload.js";
import { quality, scene, params, isLite, renderer, MIRROR_SKIP } from "../render/engine.js";

const NEAR = 150, FAR = 350;                       // camera heights (m) between which it fades out
const OFF = params.has("noback");                  // ?noback: the plinth's edge as before, to compare
// From the map, on desktop, part of it stays in view so the tile reads in its city (Dylan chose the ring and the
// pointer's circle, 21 Dec 2026): a ring of the blocks within RING m of the tile's edge at RING_A, and a circle of
// SPOT m under the pointer at SPOT_A, both fading at their edges. Phones and the lite level keep the plinth alone
// (the cost on desktop: about 0.6 M triangles and 3 draw calls, no frame time measurable at the opening view).
// To try others: ?bdmode=all|ring|spot|both, ?bdmap=0.4 (one strength for all), ?bdring=, ?bdspot= (m); ?bdmap=0 off.
const MAP_MODE = ["all", "ring", "spot", "both"].indexOf(params.get("bdmode") || "both");
const STRENGTH = params.has("bdmap") ? Math.max(0, Math.min(1, +params.get("bdmap") || 0)) : null;
const RING_A = STRENGTH ?? 0.18, SPOT_A = STRENGTH ?? 0.7, ALL_A = STRENGTH ?? 0.3;
const RING = +params.get("bdring") || 400, SPOT = +params.get("bdspot") || 450;
const uShow = uniform(1);                          // 0 … 1, dithered
const uMap = uniform(0);                           // 1: some of it shows from the map (desktop), by the mask below
const uSpot = uniform(new THREE.Vector3(0, 0, -1)); // the pointer on the ground (x, z) and whether it is there (z ≥ 0)
const uHalf = uniform(new THREE.Vector2(1000, 1050)); // the tile's half extents, m
// What shows at this fragment: everything at eye level (uShow), from the map uMap where the mode lets it.
const showNode = (() => {
  const p = positionWorld.xz;
  const out = max(abs(p).sub(uHalf), vec2(0)).length();
  const ring = smoothstep(RING * 0.55, RING, out).oneMinus().mul(RING_A);
  const spot = smoothstep(SPOT * 0.6, SPOT, p.sub(vec2(uSpot.x, uSpot.y)).length()).oneMinus().mul(step(0, uSpot.z)).mul(SPOT_A);
  const mask = MAP_MODE === 1 ? ring : MAP_MODE === 2 ? spot : MAP_MODE === 3 ? max(ring, spot) : float(ALL_A);
  return max(uShow, uMap.mul(mask));
})();
const uLev = uniform(new THREE.Vector4(1, 1, 1, 1));   // the river's level at each crossing (× vex)
const uVex = uniform(1);
// Until the photo arrives a blank stands in with the same type and filters (as city.js's roof photo), so swapping it
// in builds no new shader.
const blank = new THREE.DataTexture(new Uint8Array([120, 125, 110, 255]), 1, 1);
Object.assign(blank, { colorSpace: THREE.SRGBColorSpace, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false, flipY: false, needsUpdate: true });
const colourMap = texture(blank);
// The 2.5 m ring round the tile (backdrop-near.webp), laid over the coarse colour near the tile; its box in world
// metres (x0, z0, width, depth) and whether it has arrived.
const blankN = blank.clone(); blankN.needsUpdate = true;
const nearMap = texture(blankN);
const uNearBox = uniform(new THREE.Vector4(-1600, -1650, 3200, 3300)), uNear = uniform(0);
let fogCol = null;
let ground = null, houses = null, river = null, group = null, data = null, loadP = null;

// The haze of distance: the far land takes the fog's colour (light it scatters toward you) on top of the scene's
// own fog, which only starts at 1.6 tile spans; 1 km out loses 6% of its colour, 6 km 30%. Fading out (uShow under
// 1, the camera climbing), it thins into that haze as it goes: its colour runs to the fog's while it turns
// transparent, so mid-swoop it reads as a haze lifting, not a sheet coming apart (a dither, alpha hashing, read as
// speckle there).
function haze(col) {
  const d = positionWorld.sub(cameraPosition).length();
  // Toward the backdrop's own edge (12 km out) the land goes wholly to the haze, so it doesn't end in a darker band
  // against the sky at low angles (Dylan, 21 Dec 2026).
  const edge = smoothstep(7000, 11500, max(abs(positionWorld.x), abs(positionWorld.z)));
  const a = max(exp(d.div(-14000)).oneMinus().mul(0.85).oneMinus().mul(max(uShow, uMap)).oneMinus(), edge);   // from the map it keeps its colours and fades by opacity alone (fading into the haze's colour, the ring read as a pale band over the plinth's dark floor and vanished against the haze beyond)
  // (It takes no shadows; the clouds' shade is put on by hand, or the patches would stop dead at the tile's rim.)
  return { color: col.mul(a.oneMinus()).mul(mix(float(1), cloudShade(positionWorld), 0.75)), emissive: vec3(fogCol).mul(a) };
}
// Faded by blending, drawn before the tile's own see-through things (the water, rain, glass), writing depth.
// Where nothing of it shows (from the map, outside the ring and the pointer's circle) its fragments are dropped, so
// they write no depth: ambient occlusion read the hidden suburbs' depth and drew them as grey shapes on the plinth's
// floor, with a hard line across the screen where its sampling ran out.
function fadeOut(m, alpha = showNode) {
  m.transparent = true; m.depthWrite = true;
  m.opacityNode = alpha;
  m.alphaTestNode = float(0.004);
}

function groundMaterial() {
  const m = new THREE.MeshStandardNodeMaterial({ metalness: 0 });
  // Water not joined to the river (ponds, lakes, creeks above the tide) is coloured on the ground; the river has a
  // mesh of its own (riverMaterial).
  const pond = smoothstep(0.35, 0.65, varying(step(8.5, attribute("wet", "float"))));
  const wcol = mix(color(PAL.deep), color(MUD.deep), uSilt);
  // Near the tile the 2.5 m photo; the coarse one (6 m a pixel beside the tile, 80 m at the edge) elsewhere, the two
  // blended over the last 80 m of the ring.
  const q = positionWorld.xz.sub(uNearBox.xy), e = min(min(q.x, q.y), min(uNearBox.z.sub(q.x), uNearBox.w.sub(q.y)));
  const nearW = smoothstep(0, 80, e).mul(uNear);
  const land = mix(colourMap.sample(uv()).rgb, nearMap.sample(q.div(uNearBox.zw)).rgb, nearW);
  const h = haze(mix(land, wcol, pond));
  m.colorNode = h.color;
  m.emissiveNode = h.emissive;
  m.roughnessNode = mix(float(0.95), float(0.62), pond);
  fadeOut(m);
  return m;
}

// The river past the tile's ends, drawn as the tile's own floodwater is in its deep channel (surface.js,
// realistic(): the same colours by distance, blue on the map and silty brown close up, the bank's paler tint, the
// same roughness, mirror and opacity), so where it meets the tile's water no line shows. Its level: at the tile's
// edge cells exactly the model's water there (lv, updated with each water update), easing over the skirt's 22 m
// to the crossing's level (uLev), which it keeps out to the edge of the backdrop. Ripples are a cheaper version
// of the tile's, without the current's drift.
function riverMaterial() {
  const m = new THREE.MeshPhysicalNodeMaterial({ metalness: 0, ior: 1.333 });
  const lk = attribute("lk", "float"), lv = attribute("lv", "float");
  const hot = step(abs(vec4(1, 2, 3, 4).sub(lk)), vec4(0.5));
  const p = positionGeometry;
  m.positionNode = vec3(p.x, mix(dot(uLev, hot), lv, step(-500, lv)), p.z);
  const dist = positionWorld.sub(cameraPosition).length(), far = smoothstep(220, 900, dist);
  const blue = mix(mix(color(PAL.deep), color(PAL.far), far.mul(0.6)), color("#1a3a4a"), far.oneMinus().mul(0.85));
  const mud = mix(color(MUD.deep), color(MUD.far), far.mul(0.6));
  const tint = varying(attribute("bank", "float"));
  const col = mix(mix(blue, mud, uSilt), mix(color("#6d9aa3"), color("#a08a5e"), uSilt), tint);
  // As strong as the tile's ripple on a running river (2.2 m and 1.25 m waves), each gone before a wave is a pixel or
  // two across (left in further, the finer one glittered brighter than the tile's water beside it).
  const w = positionWorld.xz, fw = fwidth(w.x).add(fwidth(w.y)), t = time.mul(0.12);
  // Past that the ripples are under a pixel: the water is drawn rougher instead, as a surface of small waves seen
  // from afar is (left glassy, it mirrored the pale sky in one sheet beside the tile's rippled water).
  const gone = f => smoothstep(0.45, 1.1, fw.mul(f));
  const octave = (f, a, seed) => mx_noise_vec3(vec3(w.mul(f), t.add(seed))).xy.mul(a).mul(gone(f).oneMinus());
  const pert = octave(0.45, 0.15, 0).add(octave(0.8, 0.08, 3));
  m.normalNode = transformNormalToView(normalize(vec3(pert.x, 1, pert.y)));
  const h = haze(col);
  m.colorNode = h.color;
  m.emissiveNode = h.emissive.add(col.mul(0.11).mul(uNight));
  m.roughnessNode = mix(float(0.07), float(0.3), far).add(gone(0.45).mul(0.12));
  m.specularIntensityNode = mix(mix(float(0.9), mix(float(0.5), float(0.45), uSilt), uWalk), float(0.35), far).mul(uNight.mul(-0.45).add(1));
  m.envMapIntensity = 1.1;
  fadeOut(m, showNode.mul(0.95));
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
  const band = smoothstep(0.18, 0.24, fract(wy.div(3.3))).mul(smoothstep(0.84, 0.9, fract(wy.div(3.3))).oneMinus());
  const fade = smoothstep(0.35, 0.9, fwidth(wy).div(3.3));
  const glass = mix(band, float(0.6), fade).mul(tower);
  const wallC = mix(wall, vec3(0.3, 0.37, 0.43), glass.mul(0.7));
  const h = haze(mix(wallC, rc, roof));
  m.colorNode = h.color;
  // After dark: lit floors on towers (about one in five), a lit window on a third of the houses; to an even glow from afar.
  const hash = n => fract(sin(n.mul(12.9898)).mul(43758.5453));
  const floorLit = step(0.8, hash(floor(wy.div(3.3)).add(kind.y.mul(97))));
  const winTower = smoothstep(0.1, 0.2, fract(along.div(1.6))).mul(smoothstep(0.75, 0.85, fract(along.div(1.6))).oneMinus()).mul(band);
  const winHouse = step(kind.y, 0.33).mul(smoothstep(0.8, 1.0, wy)).mul(smoothstep(2.1, 2.3, wy).oneMinus()).mul(smoothstep(0.3, 0.4, fract(along.div(3.4)))).mul(smoothstep(0.65, 0.75, fract(along.div(3.4))).oneMinus());
  const fadeW = smoothstep(0.3, 1.0, fwidth(along).div(1.6));
  const lit = mix(mix(winHouse, step(kind.y, 0.33).mul(0.12), fadeW), mix(floorLit.mul(winTower), float(0.1), fadeW), tower).mul(roof.oneMinus());
  m.emissiveNode = h.emissive.add(vec3(1.0, 0.78, 0.5).mul(lit).mul(uNight).mul(0.4));
  fadeOut(m);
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
function riverStandIn() {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute([0, -500, 0, 1, -500, 0, 0, -500, 1], 3));
  geo.setAttribute("normal", new THREE.Float32BufferAttribute([0, 1, 0, 0, 1, 0, 0, 1, 0], 3));
  geo.setAttribute("lk", new THREE.Float32BufferAttribute([1, 2, 3], 1));
  geo.setAttribute("lv", new THREE.Float32BufferAttribute([-999, -999, -500], 1));
  geo.setAttribute("bank", new THREE.Float32BufferAttribute([0, 0.5, 1], 1));
  return geo;
}

export function buildBackdrop(scn = scene) {
  if (!group) {
    fogCol = uniform(scn.fog.color);
    group = new THREE.Group();
    group.name = "backdrop";
    ground = new THREE.Mesh(groundStandIn(), groundMaterial());
    houses = new THREE.Mesh(houseGeometry(1), houseMaterial());
    river = new THREE.Mesh(riverStandIn(), riverMaterial());
    for (const o of [ground, houses, river]) { o.frustumCulled = false; o.castShadow = o.receiveShadow = false; }
    ground.name = "backdrop ground"; houses.name = "backdrop buildings"; river.name = "backdrop river";
    // Blended (see fadeOut): the land first, then the buildings, both before every see-through thing of the tile's;
    // the river with the tile's water (renderOrder 2), over its own bed.
    ground.renderOrder = -2; houses.renderOrder = -1; river.renderOrder = 2;
    river.layers.set(MIRROR_SKIP);
    group.add(ground, houses, river);
    scn.add(group);
  }
  group.visible = S.scene === "cbd";
  uVex.value = W.vex;
  if (data && S.scene === "cbd") fill();
}

// ---- the data
export function loadBackdrop(dir) {
  loadP ||= (async () => {
    const low = quality === "low", blob = r => { if (!r.ok) throw new Error(r.status); return r.blob(); };
    const [bin, img, near] = await Promise.all([
      fetch(dir + "backdrop.bin").then(r => { if (!r.ok) throw new Error(r.status); return r.arrayBuffer(); }),
      fetch(dir + (low ? "backdrop-low.webp" : "backdrop.webp")).then(blob),
      low ? null : fetch(dir + "backdrop-near.webp").then(blob).catch(() => null),   // phones: the coarse colour only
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
    if (near && header.near) {
      const nt = new THREE.Texture(await createImageBitmap(near, { colorSpaceConversion: "none" }));
      Object.assign(nt, { colorSpace: THREE.SRGBColorSpace, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: true, flipY: false, anisotropy: 16, wrapS: THREE.ClampToEdgeWrapping, wrapT: THREE.ClampToEdgeWrapping, needsUpdate: true });
      nearMap.value = nt;
      uNearBox.value.set(...header.near);
      uNear.value = 1;
    }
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

// On computers the land and its buildings are cut into blocks by the grid's own lines (CUT each way, so the small ones lie by the tile),
// and the view, the water's mirror and the glass's cube each leave out those they can't see: whole, 600,000 triangles were worked out
// in every one of those pictures, about half of them behind one's back. Phones keep the two whole meshes.
const CUT = 3;
const blockAt = (u, v, n) => Math.min(n - 1, Math.floor(u * n)) * n + Math.min(n - 1, Math.floor(v * n));
// The things 0 … count - 1 by block (of: thing → block), in their own order within one: [ids, where each block starts], empty blocks left out.
function byBlock(count, of) {
  const b = Uint16Array.from({ length: count }, (_, k) => of(k)), n = b.reduce((a, v) => Math.max(a, v + 1), 0), start = new Uint32Array(n + 1), ids = new Uint32Array(count);
  for (const v of b) start[v + 1]++;
  for (let k = 0; k < n; k++) start[k + 1] += start[k];
  const at = start.slice(); for (let k = 0; k < count; k++) ids[at[b[k]]++] = k;
  return [ids, [...new Set(start)]];
}
// The mesh takes the first block's geometry, and meshes like it the others.
function putBlocks(mesh, geometries) {
  for (const m of mesh.userData.more || []) { group.remove(m); m.geometry.dispose(); }
  mesh.geometry.dispose(); mesh.geometry = geometries[0];
  mesh.userData.more = geometries.slice(1).map(g => {
    const m = new THREE.Mesh(g, mesh.material);
    m.name = mesh.name; m.renderOrder = mesh.renderOrder; m.castShadow = m.receiveShadow = false;
    group.add(m); return m;
  });
  for (const m of [mesh, ...mesh.userData.more]) m.frustumCulled = true;
}
const box = new THREE.Box3(), corner = new THREE.Vector3();
const reach = (x0, y0, z0, x1, y1, z1) => { box.expandByPoint(corner.set(x0, y0, z0)); box.expandByPoint(corner.set(x1, y1, z1)); };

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
  const edgeCells = new Map();   // skirt vertex → the tile's edge cell it stands on (river cells only)
  const inner = (c, x, z) => {
    const v = pos.length / 3;
    if (crossing.has(c)) edgeCells.set(v, c);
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
  for (let v = 0; v < wet.length; v++) if (wet[v] === 9) n.setXYZ(v, 0, 1, 0);   // ponds lie level
  const cut = quality === "low" ? 1 : CUT, [tri, from] = byBlock(idx.length / 3, t => blockAt(uvs[idx[t * 3] * 2], uvs[idx[t * 3] * 2 + 1], cut));
  const index = new Uint32Array(idx.length); tri.forEach((t, k) => { index[k * 3] = idx[t * 3]; index[k * 3 + 1] = idx[t * 3 + 1]; index[k * 3 + 2] = idx[t * 3 + 2]; });
  geo.setIndex(new THREE.BufferAttribute(index, 1));
  putBlocks(ground, from.slice(1).map((end, k) => {
    const g = new THREE.BufferGeometry(), a = from[k] * 3, b = end * 3;
    for (const name in geo.attributes) g.setAttribute(name, geo.attributes[name]);
    g.setIndex(geo.index); g.setDrawRange(a, b - a);
    box.makeEmpty(); for (let q = a; q < b; q++) { const v = index[q] * 3; box.expandByPoint(corner.set(pos[v], pos[v + 1], pos[v + 2])); }
    g.boundingSphere = box.getBoundingSphere(new THREE.Sphere());
    return g;
  }));
  data.triangles = idx.length / 3;
  river.geometry.dispose(); river.geometry = riverGeometry(geo, idx, wet, edgeCells);

  // the buildings
  const nb = b.x.length;
  const [ids, first] = byBlock(nb, k => blockAt(lineFrac(xs, b.x[k] / 2), lineFrac(zs, b.z[k] / 2), cut));
  putBlocks(houses, first.slice(1).map((end, q) => { box.makeEmpty(); const hg = houseGeometry(end - first[q], (ipos, isize, iwall, iroof, ivar) => {
    for (let i = 0; i < end - first[q]; i++) {
      const k = ids[first[q] + i];
      const type = b.kind[k] & 15, pitched = b.kind[k] & 16, L = b.L[k] / 10, Wd = b.W[k] / 10, h = b.h[k] / 10;
      const r1 = fract1(k * 0.6180339 + 0.13), r2 = fract1(k * 0.7548776 + 0.57), r3 = fract1(k * 0.5698403 + 0.29);
      const rise = pitched ? Math.min(0.3 * Wd, 0.35 * h) : 0;
      ipos.set([b.x[k] / 2, b.base[k] / 10, b.z[k] / 2, b.t[k] / 256 * Math.PI], i * 4);
      isize.set([L, h - rise, Wd, rise], i * 4);
      const r = (L + Wd) / 2, y = b.base[k] / 10 * vex; reach(b.x[k] / 2 - r, y - 2, b.z[k] / 2 - r, b.x[k] / 2 + r, y + h, b.z[k] / 2 + r);
      const wl = type === 0 ? WALLS.house : type === 2 ? WALLS.flats : type === 3 || type === 5 ? WALLS.shed : type >= 6 ? WALLS.tower : WALLS.work;
      iwall.set(pick(wl, r1), i * 3);
      iroof.set(pick(pitched ? ROOFS.pitched : ROOFS.flat, r2), i * 3);
      ivar.set([type, r3], i * 2);
    }
  }); hg.boundingSphere = box.getBoundingSphere(new THREE.Sphere()); return hg; }));
  data.buildings = nb;
  updateBackdropWater();
}
const fract1 = v => v - Math.floor(v);

// The river's own mesh: every triangle of the ground's with a river vertex (so the shoreline is where its level
// meets the ground), sharing the ground's positions. Per vertex: lk, the crossing it belongs to (a bank vertex
// takes its triangle's); lv, the level where the model gives it (the tile's edge cells), else −999; bank, the
// tile's paler water toward the banks (surface.js riverLook: 0.6 at the bank, none from about 50 m out).
let edgeList = null;
function riverGeometry(geo, idx, wet, edgeCells) {
  const nv = wet.length, lk = new Float32Array(nv), lv = new Float32Array(nv).fill(-999), bank = new Float32Array(nv), widx = [];
  const isRiver = v => wet[v] >= 1 && wet[v] <= 3;
  for (let t = 0; t < idx.length; t += 3) {
    const a = idx[t], b = idx[t + 1], c = idx[t + 2], r = isRiver(a) ? a : isRiver(b) ? b : isRiver(c) ? c : -1;
    if (r < 0) continue;
    widx.push(a, b, c);
    for (const v of [a, b, c]) if (!lk[v]) lk[v] = isRiver(v) ? wet[v] : wet[r];
  }
  // distance to the nearest land vertex, from a 40 m bucket grid of land vertices that touch the river
  const P = geo.attributes.position.array, B = new Map(), key = (x, z) => `${Math.floor(x / 40)},${Math.floor(z / 40)}`;
  for (let v = 0; v < nv; v++) if (lk[v] && !isRiver(v)) { const k = key(P[v * 3], P[v * 3 + 2]); (B.get(k) || B.set(k, []).get(k)).push(v); }
  for (let v = 0; v < nv; v++) if (isRiver(v)) {
    const x = P[v * 3], z = P[v * 3 + 2];
    let d = 120;
    for (let dz = -3; dz <= 3; dz++) for (let dx = -3; dx <= 3; dx++) for (const u of B.get(key(x + dx * 40, z + dz * 40)) || []) d = Math.min(d, Math.hypot(P[u * 3] - x, P[u * 3 + 2] - z));
    const k = 0.15 + 0.85 * Math.min(1, d / 60), s = Math.min(1, Math.max(0, (k - 0.3) / 0.65));
    bank[v] = 0.6 * (1 - s * s * (3 - 2 * s));
  } else if (lk[v]) bank[v] = 0.6;
  edgeList = [...edgeCells].filter(([v]) => lk[v]);
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", geo.attributes.position);
  g.setAttribute("normal", geo.attributes.normal);
  g.setAttribute("lk", new THREE.Float32BufferAttribute(lk, 1));
  g.setAttribute("lv", new THREE.Float32BufferAttribute(lv, 1));
  g.setAttribute("bank", new THREE.Float32BufferAttribute(bank, 1));
  g.setIndex(widx);
  return g;
}

// The river's level at each crossing: the water surface the model has in that crossing's edge cells (their middle
// value). Called with each water update.
const LV = [1, 1, 1, 1];
let SURF = new Float64Array(0);
export function updateBackdropWater() {
  if (!data || S.scene !== "cbd") return;
  const lv = LV.fill(1), cr = data.header.crossings;
  for (let k = 0; k < Math.min(4, cr.length); k++) {
    const cells = cr[k];
    if (SURF.length < cells.length) SURF = new Float64Array(cells.length * 2);
    for (let q = 0; q < cells.length; q++) SURF[q] = groundCell(cells[q]) + S.h[cells[q]];
    lv[k] = SURF.subarray(0, cells.length).sort()[cells.length >> 1] * W.vex;   // typed sort: numeric, no garbage
  }
  uLev.value.set(lv[0], lv[1], lv[2], lv[3]);
  // the skirt's inner ring on river cells: the model's own surface there, as the tile's water draws it (field.js:
  // ground + depth), so the two meet with no step; sent only when it moves
  const a = river?.geometry.attributes.lv;
  if (!a || !edgeList?.length) return;
  let lo = Infinity, hi = -1;
  for (const [v, c] of edgeList) {
    const y = (groundCell(c) + S.h[c]) * W.vex;
    if (Math.abs(a.array[v] - y) > 0.002) { a.array[v] = y; lo = Math.min(lo, v); hi = Math.max(hi, v); }
  }
  if (hi >= 0) sendRange(a, lo, hi);
}

// Each frame: how much of it shows, from the camera's height.
export function updateBackdrop(camera) {
  if (!group) return;
  const t = Math.min(1, Math.max(0, (camera.position.y - NEAR) / (FAR - NEAR)));
  const v = 1 - t * t * (3 - 2 * t);
  uShow.value = v;
  uMap.value = quality !== "low" && !isLite() && STRENGTH !== 0 ? 1 : 0;
  uHalf.value.set(S.NX * S.DX / 2, S.NY * S.DX / 2);
  if (!spotOn) { spotOn = true; listenSpot(camera); }
  group.visible = !OFF && !hold && S.scene === "cbd" && Math.max(v, uMap.value) > 0.002;
}
let hold = false, spotOn = false;
// The pointer's place on the ground (a level plane at 5 m), for the "spot" mode.
function listenSpot(camera) {
  if (MAP_MODE < 2) return;
  const el = renderer.domElement, ray = new THREE.Raycaster(), ndc = new THREE.Vector2(), hit = new THREE.Vector3();
  const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -5);
  el.addEventListener("pointermove", e => {
    const r = el.getBoundingClientRect();
    ndc.set((e.clientX - r.left) / r.width * 2 - 1, -(e.clientY - r.top) / r.height * 2 + 1);
    ray.setFromCamera(ndc, camera);
    uSpot.value.z = ray.ray.intersectPlane(plane, hit) ? 1 : -1;
    if (uSpot.value.z > 0) uSpot.value.set(hit.x, hit.z, 1);
  });
  el.addEventListener("pointerleave", () => { uSpot.value.z = -1; });
}
// For measuring: hide it whatever the camera (console: backdrop off and on in one page load).
export function holdBackdrop(off) { hold = !!off; }
export const backdropShown = () => (group?.visible ? uShow.value : 0);
export const backdropState = () => ({ loaded: !!data, triangles: data?.triangles, buildings: data?.buildings, show: uShow.value, levels: uLev.value.toArray?.() ?? [uLev.value.x, uLev.value.y, uLev.value.z, uLev.value.w] });
