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
  transformNormalToView, normalWorldGeometry, pow, reflect, select, distance,
} from "three/tsl";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { S } from "../sim/solver.js";
import { W, groundCell } from "./layout.js";
import { city } from "./city.js";
import { uNight, cloudShade, uLandDark } from "../render/sky.js";
import { uSilt, uWalk, PAL, MUD } from "../water/surface.js";
import { skyIn } from "../water/standin.js";
import { noise1, waves } from "../water/noise.js";
import { beyond } from "./signature/story.js";
import { sendRange, sendFirst } from "../render/upload.js";
import { quality, scene, params, renderer, MIRROR_SKIP } from "../render/engine.js";

const NEAR = 150, FAR = 350;                       // camera heights (m) between which it fades out
const OFF = params.has("noback");                  // ?noback: the plinth's edge as before, to compare
// From the map, on computers, all of it is there (30 Dec 2026): the city ended in blank grey, and read as unfinished. It is drawn as the
// model's setting, not as part of it: at the tile's edge its colours turn a third greyer and a little darker, its river stays blue, and it
// goes into the haze by how far past the edge it lies (LAND), wherever the camera is. Phones keep the plinth.
// Before that (Dylan, 21 Dec 2026) it was a ring of the blocks within RING m of the edge at RING_A and a circle of SPOT m under the pointer
// at SPOT_A. ?bdmode=both shows that; ?bdmode=all|ring|spot others, ?bdmap=0.4 (one strength for all), ?bdring=, ?bdspot= (m); ?bdmap=0: the plinth alone.
const MAP_MODE = ["all", "ring", "spot", "both", "land"].indexOf(params.get("bdmode") || (params.get("maplook") === "0" ? "both" : "land")), LANDED = MAP_MODE === 4;
const STRENGTH = params.has("bdmap") ? Math.max(0, Math.min(1, +params.get("bdmap") || 0)) : null;
const RING_A = STRENGTH ?? 0.18, SPOT_A = STRENGTH ?? 0.7, ALL_A = STRENGTH ?? 0.3;
const RING = +params.get("bdring") || 400, SPOT = +params.get("bdspot") || 450;
const SHADED = LANDED && quality !== "low" && !params.has("nofarshade");
const uShow = uniform(1);                          // 0 … 1, dithered
const LAND = { grey: 0.38, dark: 0.86, lift: 0.03, len: 2100, most: 0.92 };   // lift: the photo's own shadows aren't left black; len: m past the edge by which about two thirds of it is haze
const uMap = uniform(0);                           // 1: some of it shows from the map (desktop), by the mask below
const uSpot = uniform(new THREE.Vector3(0, 0, -1)); // the pointer on the ground (x, z) and whether it is there (z ≥ 0)
const uHalf = uniform(new THREE.Vector2(1000, 1050)); // the tile's half extents, m
// What shows at this fragment: everything at eye level (uShow), from the map uMap where the mode lets it.
const showNode = (() => {
  const p = positionWorld.xz;
  const out = max(abs(p).sub(uHalf), vec2(0)).length();
  const ring = smoothstep(RING * 0.55, RING, out).oneMinus().mul(RING_A);
  const spot = smoothstep(SPOT * 0.6, SPOT, p.sub(vec2(uSpot.x, uSpot.y)).length()).oneMinus().mul(step(0, uSpot.z)).mul(SPOT_A);
  const mask = MAP_MODE === 1 ? ring : MAP_MODE === 2 ? spot : MAP_MODE === 3 ? max(ring, spot) : LANDED ? float(1) : float(ALL_A);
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
let ground = null, houses = null, river = null, bridge = null, trees = null, nearTrees = null, group = null, data = null, loadP = null;

// The haze of distance: the far land takes the fog's colour (light it scatters toward you) on top of the scene's
// own fog, which only starts at 1.6 tile spans; 1 km out loses 6% of its colour, 6 km 30%. Fading out (uShow under
// 1, the camera climbing), it thins into that haze as it goes: its colour runs to the fog's while it turns
// transparent, so mid-swoop it reads as a haze lifting, not a sheet coming apart (a dither, alpha hashing, read as
// speckle there).
function haze(c, water = false) {
  const map = LANDED ? uMap.mul(uShow.oneMinus()) : float(0), grey = dot(c, vec3(0.2126, 0.7152, 0.0722));
  // (What is pale out there darkened most: a suburb of white roofs outshone the city.)
  const col = water ? c : mix(c, mix(c, vec3(1.02, 1, 0.95).mul(grey), LAND.grey).mul(smoothstep(0.25, 0.8, grey).mul(-0.34).add(LAND.dark)).add(LAND.lift).mul(uLandDark), map);
  const d = positionWorld.sub(cameraPosition).length();
  // Toward the backdrop's own edge (12 km out) the land goes wholly to the haze, so it doesn't end in a darker band
  // against the sky at low angles (Dylan, 21 Dec 2026).
  const edge = smoothstep(7000, 11500, max(abs(positionWorld.x), abs(positionWorld.z)));
  const out = max(abs(positionWorld.xz).sub(uHalf), vec2(0)).length();
  const a = max(mix(exp(d.div(-14000)).oneMinus().mul(0.85), exp(out.div(-LAND.len)).oneMinus().mul(LAND.most), map).oneMinus().mul(max(uShow, uMap)).oneMinus(), edge);   // from the map it keeps its colours and fades by opacity alone (fading into the haze's colour, the ring read as a pale band over the plinth's dark floor and vanished against the haze beyond)
  // (The clouds' shade is put on by hand, taking over from the sun's own as that ends past the rim, sky.js TwoMapShadow.)
  return { color: col.mul(a.oneMinus()).mul(mix(float(1), cloudShade(positionWorld), SHADED ? smoothstep(0, 450, out).mul(0.75) : 0.75)), emissive: vec3(fogCol).mul(a) };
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
  // Close to, a photo from above is a smear, and on a steep bank a stretched one: broken up by noise of three sizes, and rock and
  // scrub where it stands steep (the cliffs across the river).
  const p = positionWorld, grit = noise1(p.xz.div(0.7)).mul(0.13).add(noise1(p.xz.div(3.1)).mul(0.16)).add(noise1(p.xz.div(14)).mul(0.12)).add(1);
  const seam = noise1(vec2(p.x.add(p.z).div(9), p.y.div(1.3))).mul(0.5).add(noise1(vec2(p.x.sub(p.z).div(3.5), p.y.div(3))).mul(0.5));
  const rock = mix(mix(color("#6f6353"), color("#4a4338"), smoothstep(-0.35, 0.45, seam)), color("#46512f"), smoothstep(0.1, 0.5, noise1(p.xz.div(7).add(p.y.div(5)))));
  const steep = smoothstep(0.7, 0.86, normalWorldGeometry.y).oneMinus();
  // On foot at the rim the photo's white roofs and black shadows lay over the ground as smears: within 300 m its light and dark are drawn
  // two thirds of the way to one mid tone, and most of its colour is kept.
  const lum = dot(land, vec3(0.2126, 0.7152, 0.0722)).max(0.015), close = smoothstep(90, 300, p.sub(cameraPosition).length()).oneMinus().mul(uShow);
  const even = land.mul(pow(float(0.15).div(lum), close.mul(0.68)));
  const h = haze(mix(mix(even, rock, steep).mul(grit), wcol, pond));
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
  const tint = varying(attribute("bank", "float"));
  // (Blue: the model's own river colours, its channel's to its banks' (surface.js riverBlue), or the river changes colour along the tile's edge.)
  const blue = mix(mix(color(PAL.chan), color(PAL.bank), tint.mul(1.5)), color("#1a3a4a"), far.oneMinus().mul(0.85));
  const mud = mix(color(MUD.deep), color(MUD.far), far.mul(0.6));
  const col = mix(blue, mix(mud, color("#a08a5e"), tint), uSilt);
  // As strong as the tile's ripple on a running river (2.2 m and 1.25 m waves), each gone before a wave is a pixel or
  // two across (left in further, the finer one glittered brighter than the tile's water beside it).
  const w = positionWorld.xz, fw = fwidth(w.x).add(fwidth(w.y)), t = time.mul(0.12);
  // Past that the ripples are under a pixel: the water is drawn rougher instead, as a surface of small waves seen
  // from afar is (left glassy, it mirrored the pale sky in one sheet beside the tile's rippled water).
  const gone = f => smoothstep(0.45, 1.1, fw.mul(f));
  const octave = (f, a, seed) => mx_noise_vec3(vec3(w.mul(f), t.add(seed))).xy.mul(a).mul(gone(f).oneMinus());
  // (On foot those two, metres across and nothing finer, lay beyond the railing as black and white camouflage: a third of them
  // there, and the small waves the street's water has.)
  const go = (L, a, v) => { const c = Math.cos(a), s = Math.sin(a), g = waves(vec2(w.x.mul(c).add(w.y.mul(s)), w.y.mul(c).sub(w.x.mul(s))).div(L).add(vec2(time.mul(-v / L), 0))); return vec2(g.x.mul(c).sub(g.y.mul(s)), g.x.mul(s).add(g.y.mul(c))); };
  const pert = octave(0.45, 0.15, 0).add(octave(0.8, 0.08, 3)).mul(uWalk.mul(-0.7).add(1)).add(go(5.2, 0.5, 0.32).add(go(1.7, 2.3, 0.2).mul(0.7)).mul(uWalk).mul(0.07)).toVar();
  m.normalNode = transformNormalToView(normalize(vec3(pert.x, 1, pert.y)));
  // On foot, as the street's water is (surface.js walkWater): dark silt that takes little of the sun, and the sky in it. In the
  // map's silty ochre it lay beyond the railing like a ploughed field.
  const n = normalize(vec3(pert.x, 1, pert.y)), toEye = cameraPosition.sub(positionWorld).normalize();
  const fres = pow(abs(dot(toEye, n)).oneMinus().max(0), 5).mul(0.97).add(0.03), up = abs(reflect(toEye.negate(), n).y);
  const h = haze(mix(col, color("#332d21"), uWalk.mul(uSilt)), true);
  m.colorNode = h.color.mul(fres.mul(0.75).mul(uWalk).oneMinus());
  m.emissiveNode = h.emissive.add(col.mul(0.11).mul(uNight).mul(uWalk.oneMinus())).add(skyIn(up).mul(fres).mul(uNight.mul(0.35).add(0.8)).mul(uWalk));
  m.roughnessNode = mix(float(0.07), float(0.3), far).add(gone(0.45).mul(0.12));
  m.specularIntensityNode = mix(mix(float(0.9), float(0.15), uWalk), float(0.35), far).mul(uNight.mul(-0.45).add(1));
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
  // Flats, offices and workshops: a darker window a storey and a bay, evening out where they get too fine to draw. Without them
  // the nearest ones stood at the end of the street as blank white blocks.
  const plain = tower.oneMinus(), shed = step(2.5, kind.x).mul(step(kind.x, 3.5)).add(step(4.5, kind.x).mul(step(kind.x, 5.5))), home = step(kind.x, 0.5);
  const fy = fract(wy.div(3.1)), bay = fract(along.div(mix(float(2.6), float(3.4), home)));
  const pane = smoothstep(0.3, 0.33, fy).mul(smoothstep(0.76, 0.79, fy).oneMinus()).mul(smoothstep(0.2, 0.23, bay)).mul(smoothstep(0.74, 0.77, bay).oneMinus()).mul(step(0.4, wy));
  const panes = mix(pane, float(0.24), smoothstep(0.25, 0.8, max(fwidth(wy).div(3.1), fwidth(along).div(2.6)))).mul(plain).mul(shed.oneMinus());
  const weather = noise1(vec2(along.div(5), wy.div(9)).add(kind.y.mul(31))).mul(0.1).add(0.84).mul(smoothstep(0, 2.5, wy).mul(0.12).add(0.88));
  const h = haze(mix(mix(wallC.mul(weather), vec3(0.13, 0.16, 0.19), panes.mul(0.8)), rc.mul(0.9), roof));
  m.colorNode = h.color;
  // After dark: lit floors on towers (about one in five), a lit window on a third of the houses; to an even glow from afar.
  const hash = n => fract(sin(n.mul(12.9898)).mul(43758.5453));
  const floorLit = step(0.8, hash(floor(wy.div(3.3)).add(kind.y.mul(97))));
  const winTower = smoothstep(0.1, 0.2, fract(along.div(1.6))).mul(smoothstep(0.75, 0.85, fract(along.div(1.6))).oneMinus()).mul(band);
  const winHouse = step(kind.y, 0.33).mul(smoothstep(0.8, 1.0, wy)).mul(smoothstep(2.1, 2.3, wy).oneMinus()).mul(smoothstep(0.3, 0.4, fract(along.div(3.4)))).mul(smoothstep(0.65, 0.75, fract(along.div(3.4))).oneMinus());
  const fadeW = smoothstep(0.3, 1.0, fwidth(along).div(1.6));
  const lit = mix(mix(winHouse, step(kind.y, 0.33).mul(0.12), fadeW), mix(floorLit.mul(winTower), float(0.1), fadeW), tower).mul(roof.oneMinus());
  m.emissiveNode = h.emissive.add(vec3(1.0, 0.78, 0.5).mul(lit).mul(uNight).mul(0.4));
  // One the tile's edge cuts through is drawn only past the edge: the tile draws its own part (astride, below, marks them).
  const over = positionWorld.xz.abs().sub(uHalf);
  fadeOut(m, showNode.mul(varying(step(-0.004, rise)).add(step(0, max(over.x, over.y))).min(1)));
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

// Trees just beyond the edge: a lumpy crown where the 2.5 m photo is green, as nothing stood there but bare ground between blocks.
// Where one stands is the photo's; its size and shade are made up. Computers only (phones don't load that photo).
// Those within NEAR_TREE of the camera, seen through the fence at the end of a street, are rounder and lumpier and stand on
// trunks: a mesh of their own, its list made again as the camera moves (pickNear); the shader shows a tree in one or the other.
const TREES = 5000, NEAR_TREE = 120, MOST_NEAR = 560;
function treeGeometry(list, fine = false) {
  const g = fine ? new THREE.IcosahedronGeometry(1, 2) : new THREE.OctahedronGeometry(1, 1), P = [], n = [], q = new THREE.Vector3(), from = g.attributes.position;
  for (let v = 0; v < from.count; v++) {
    q.fromBufferAttribute(from, v);
    let k = 1 + 0.16 * Math.sin(q.x * 5 + 1) * Math.cos(q.z * 4.3) + 0.1 * Math.sin(q.y * 6 + q.x * 3);
    if (fine) k += 0.13 * Math.sin(q.x * 9 + 2) * Math.sin(q.z * 8 + 1) * Math.cos(q.y * 7) + 0.05 * Math.sin(q.x * 17 + q.y * 13) * Math.cos(q.z * 15);
    P.push(q.x * k, q.y * k * 0.78, q.z * k); n.push(q.x, q.y + 0.25, q.z);
  }
  // (The trunk: four sides, from below the ground, y −2, up into the crown.)
  if (fine) for (let s = 0; s < 4; s++) {
    const a = s * Math.PI / 2, b = a + Math.PI / 2, A = [Math.cos(a) * 0.07, Math.sin(a) * 0.07], B = [Math.cos(b) * 0.07, Math.sin(b) * 0.07], m = [Math.cos(a + Math.PI / 4), 0, Math.sin(a + Math.PI / 4)];
    for (const [c, y] of [[A, -2], [A, -0.4], [B, -0.4], [A, -2], [B, -0.4], [B, -2]]) { P.push(c[0], y, c[1]); n.push(...m); }
  }
  const geo = new THREE.InstancedBufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(P, 3)); geo.setAttribute("normal", new THREE.Float32BufferAttribute(n, 3)); g.dispose();
  geo.setAttribute("fine", new THREE.Float32BufferAttribute(new Float32Array(P.length / 3).fill(fine ? 1 : 0), 1));
  geo.setAttribute("tpos", new THREE.InstancedBufferAttribute(new Float32Array(list), 4));   // x, ground, z, radius
  geo.instanceCount = list.length / 4;
  return geo;
}
function treeMaterial() {
  const m = new THREE.MeshStandardNodeMaterial({ metalness: 0, roughness: 1 }), t = attribute("tpos", "vec4"), g = positionGeometry;
  const r = t.w.mul(select(distance(t.xz, cameraPosition.xz).lessThan(NEAR_TREE).equal(attribute("fine", "float").greaterThan(0.5)), float(1), float(0)));
  const turn = t.x.mul(3.7), c = cos(turn), s = sin(turn), q = vec3(g.x.mul(c).sub(g.z.mul(s)), g.y, g.x.mul(s).add(g.z.mul(c)));
  m.positionNode = vec3(t.x, t.y.mul(uVex), t.z).add(vec3(q.x.mul(r), select(g.y.lessThan(-1.5), float(-0.5), q.y.mul(r).add(r.mul(0.62)).add(1.4)), q.z.mul(r)));
  const own = varying(fract(t.x.mul(0.37).add(t.z.mul(0.73)))), low = varying(g.y), p = positionWorld, bole = smoothstep(-1.1, -0.98, low).oneMinus();
  const leaves = noise1(p.xz.div(0.32).add(p.y.mul(2.3))), lumps = noise1(p.xz.div(0.9).add(p.y.mul(0.8))).mul(0.35).add(noise1(p.xz.div(2.7).sub(p.y.mul(0.3))).mul(0.3));
  const eye = cameraPosition.sub(p), near = smoothstep(50, 130, eye.length()).oneMinus();
  const h = haze(mix(mix(color("#3d5a24"), color("#5d6d33"), own).mul(lumps.add(leaves.mul(near).mul(0.45)).add(0.85)).mul(smoothstep(-0.8, 0.5, low).mul(0.6).add(0.4)), color("#4a4036"), bole));
  m.colorNode = h.color; m.emissiveNode = h.emissive;
  // Close enough to tell, its rim is bitten into by leaves; farther off by whole clumps, or its eight sides show against the sky.
  const N = attribute("normal", "vec3"), nW = varying(vec3(N.x.mul(c).sub(N.z.mul(s)), N.y, N.x.mul(s).add(N.z.mul(c)))).normalize();
  m.maskNode = nW.dot(eye.normalize()).add(leaves.mul(0.42).mul(near)).add(lumps.mul(mix(float(0.75), float(0.4), near))).add(smoothstep(260, 420, eye.length())).add(bole.mul(2)).greaterThan(0.2);
  fadeOut(m, showNode.mul(uTrees));
  return m;
}
let nearAt = null;
function pickNear(camera, on) {
  const { x, z } = camera.position, list = data?.trees;
  if (!on || !list?.length) { nearTrees.visible = false; return; }
  if (!nearAt || Math.hypot(x - nearAt[0], z - nearAt[1]) > 20) {
    const a = nearTrees.geometry.attributes.tpos, R = NEAR_TREE + 20; let n = 0;
    for (let k = 0; k < list.length && n < MOST_NEAR; k += 4) if (Math.hypot(list[k] - x, list[k + 2] - z) < R) a.array.set(list.slice(k, k + 4), n++ * 4);
    nearTrees.geometry.instanceCount = n; nearAt = [x, z]; sendFirst(a, n);
  }
  nearTrees.visible = nearTrees.geometry.instanceCount > 0;
}
function groundFar(x, z) {
  const { nx, xs, zs } = data.header, G = data.ground, cell = (a, v) => { let k = 0; while (k < a.length - 2 && a[k + 1] <= v) k++; return k; };
  const i = cell(xs, x), j = cell(zs, z), u = Math.min(1, Math.max(0, (x - xs[i]) / (xs[i + 1] - xs[i]))), w = Math.min(1, Math.max(0, (z - zs[j]) / (zs[j + 1] - zs[j]))), a = j * nx + i;
  if (data.water[a] || data.water[a + 1] || data.water[a + nx] || data.water[a + nx + 1]) return null;
  return ((G[a] * (1 - u) + G[a + 1] * u) * (1 - w) + (G[a + nx] * (1 - u) + G[a + nx + 1] * u) * w) / 10;
}
function plantFar(image, box) {
  const [x0, z0, w, d] = box, M = 2, cw = Math.round(image.width / M), ch = Math.round(image.height / M), cv = new OffscreenCanvas(cw, ch), cx = cv.getContext("2d", { willReadFrequently: true });
  cx.drawImage(image, 0, 0, cw, ch);
  const px = cx.getImageData(0, 0, cw, ch).data, list = [], [XH, ZH] = data.header.hole, rnd = (a, b) => fract1(Math.sin(a * 12.9898 + b * 78.233) * 43758.5453);
  for (let gz = z0 + 4; gz < z0 + d - 4; gz += 7.5) for (let gx = x0 + 4; gx < x0 + w - 4; gx += 7.5) {
    const x = gx + (rnd(gx, gz) - 0.5) * 6, z = gz + (rnd(gz, gx) - 0.5) * 6, out = Math.max(Math.abs(x) - XH, Math.abs(z) - ZH);
    if (out < 3 || out > 420) continue;
    const o = (Math.floor((z - z0) / d * ch) * cw + Math.floor((x - x0) / w * cw)) * 4, r = px[o], g = px[o + 1], b = px[o + 2];
    if (!(g > r * 1.04 && g > b * 1.12 && r + g + b < 330)) continue;
    const y = groundFar(x, z); if (y === null) continue;
    list.push([out, x, y, z, 2.3 + 2.6 * rnd(x, z)]);
  }
  list.sort((p, q) => p[0] - q[0]);
  data.trees = list.slice(0, TREES).flatMap(t => t.slice(1));
}

function steelMaterial() {
  const m = new THREE.MeshStandardNodeMaterial({ metalness: 0, roughness: 0.7 }), h = haze(attribute("color", "vec3"));
  m.vertexColors = false; m.colorNode = h.color; m.emissiveNode = h.emissive;
  fadeOut(m, showNode.mul(uTrees));
  return m;
}
const speck = () => { const g = new THREE.BoxGeometry(0.01, 0.01, 0.01); g.deleteAttribute("uv"); g.translate(0, -500, 0); g.setAttribute("color", new THREE.Float32BufferAttribute(new Float32Array(g.attributes.position.count * 3), 3)); return g; };

export function buildBackdrop(scn = scene) {
  if (!group) {
    fogCol = uniform(scn.fog.color);
    group = new THREE.Group();
    group.name = "backdrop";
    ground = new THREE.Mesh(groundStandIn(), groundMaterial());
    houses = new THREE.Mesh(houseGeometry(1), houseMaterial());
    river = new THREE.Mesh(riverStandIn(), riverMaterial());
    // It casts no shadow but takes the city's: with the sun low the towers' shade crosses the river, and stopped dead at the tile's edge.
    // (The light is parallel, so the sun's map of the tile holds for wherever its shadows fall.)
    for (const o of [ground, houses, river]) { o.frustumCulled = false; o.castShadow = false; o.receiveShadow = SHADED; }
    ground.name = "backdrop ground"; houses.name = "backdrop buildings"; river.name = "backdrop river";
    // Blended (see fadeOut): the land first, then the buildings, both before every see-through thing of the tile's;
    // the river with the tile's water (renderOrder 2), over its own bed.
    ground.renderOrder = -2; houses.renderOrder = -1; river.renderOrder = 2;
    river.layers.set(MIRROR_SKIP);
    bridge = new THREE.Mesh(speck(), steelMaterial()); bridge.name = "backdrop bridge";
    trees = quality === "low" ? null : new THREE.Mesh(treeGeometry([0, -500, 0, 0.01]), treeMaterial());
    nearTrees = trees && new THREE.Mesh(treeGeometry(new Float32Array(MOST_NEAR * 4), true), trees.material);
    for (const o of [bridge, trees, nearTrees]) if (o) { o.frustumCulled = o === bridge; o.castShadow = o.receiveShadow = false; o.renderOrder = -1; o.layers.set(MIRROR_SKIP); group.add(o); }
    bridge.visible = false; if (trees) { trees.name = nearTrees.name = "backdrop trees"; trees.visible = nearTrees.visible = false; }   // (until the camera comes down: updateBackdrop)
    group.add(ground, houses, river);
    scn.add(group);
  }
  group.visible = S.scene === "cbd";
  uVex.value = W.vex;
  // the Story Bridge's north half (signature/story.js), which the tile's edge cuts through
  if (S.scene === "cbd" && beyond.parts.length) { bridge.geometry.dispose(); bridge.geometry = mergeGeometries(beyond.parts.map(g => (g.index ? g.toNonIndexed() : g))); beyond.parts = []; }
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
      if (trees) plantFar(nt.image, header.near);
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
    m.name = mesh.name; m.renderOrder = mesh.renderOrder; m.castShadow = false; m.receiveShadow = mesh.receiveShadow;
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
  // Out in the river, away from its banks, the coarse grid's bed comes up through a low river as dark shoals, seen from the map: 4 m down.
  const river1 = (i, j) => { const w = Wt[j * nx + i]; return w >= 1 && w <= 3; };
  const inRiver = (i, j) => { for (let q = -1; q <= 1; q++) for (let k = -1; k <= 1; k++) if (!river1(Math.min(nx - 1, Math.max(0, i + k)), Math.min(nz - 1, Math.max(0, j + q)))) return false; return true; };
  // the grid's vertices, then the skirt's inner ring (the tile's edge cells)
  const pos = [], uvs = [], wet = [], idx = [];
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
    const v = j * nx + i;
    pos.push(xs[i], (G[v] / 10 - (inRiver(i, j) ? 4 : 0)) * vex, zs[j]);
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
  const nb = b.x.length, own = astride(b); data.astride = own.size;
  const [ids, first] = byBlock(nb, k => blockAt(lineFrac(xs, b.x[k] / 2), lineFrac(zs, b.z[k] / 2), cut));
  putBlocks(houses, first.slice(1).map((end, q) => { box.makeEmpty(); const hg = houseGeometry(end - first[q], (ipos, isize, iwall, iroof, ivar) => {
    for (let i = 0; i < end - first[q]; i++) {
      const k = ids[first[q] + i];
      const type = b.kind[k] & 15, cutBy = own.get(k), pitched = !cutBy && b.kind[k] & 16, L = b.L[k] / 10, Wd = b.W[k] / 10, h = cutBy ? cutBy.h : b.h[k] / 10, base = cutBy ? cutBy.base : b.base[k] / 10;
      const r1 = fract1(k * 0.6180339 + 0.13), r2 = fract1(k * 0.7548776 + 0.57), r3 = fract1(k * 0.5698403 + 0.29);
      const rise = pitched ? Math.min(0.3 * Wd, 0.35 * h) : cutBy ? -0.008 : 0;
      ipos.set([b.x[k] / 2, base, b.z[k] / 2, b.t[k] / 256 * Math.PI], i * 4);
      isize.set([L, h - rise, Wd, rise], i * 4);
      const r = (L + Wd) / 2, y = base * vex; reach(b.x[k] / 2 - r, y - 2, b.z[k] / 2 - r, b.x[k] / 2 + r, y + h, b.z[k] / 2 + r);
      const wl = type === 0 ? WALLS.house : type === 2 ? WALLS.flats : type === 3 || type === 5 ? WALLS.shed : type >= 6 ? WALLS.tower : WALLS.work;
      iwall.set(pick(wl, r1), i * 3);
      iroof.set(pick(pitched ? ROOFS.pitched : ROOFS.flat, r2), i * 3);
      ivar.set([type, r3], i * 2);
    }
  }); hg.boundingSphere = box.getBoundingSphere(new THREE.Sphere()); return hg; }));
  data.buildings = nb;
  if (trees && data.trees?.length) { trees.geometry.dispose(); trees.geometry = treeGeometry(data.trees); nearAt = null; }
  updateBackdropWater();
}
const fract1 = v => v - Math.floor(v);

// Buildings the tile's edge cuts through are in both sets: the tile's own part, and here the whole of it as a box, whose height came
// from OpenStreetMap's tags or a guess, not the survey. Laid over each other they made half-finished towers with a second roof showing
// through (10 m against 96, 150 against 11). So a box takes the height and foot of the tile's building it runs into, and is drawn only
// past the edge. (The same building: the box covers most of the tile's piece. One that only clips a neighbour's corner stays as it is.)
// Box index → that building.
function astride(b) {
  const list = city.data?.buildings, out = new Map(), X = uHalf.value.x, Z = uHalf.value.y, N = 14;
  if (!list) return out;
  const near = list.map(o => { const r = o.rings[0]; let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity, a = 0; for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) { a += r[j] * r[i + 1] - r[i] * r[j + 1]; x0 = Math.min(x0, r[i]); x1 = Math.max(x1, r[i]); z0 = Math.min(z0, r[i + 1]); z1 = Math.max(z1, r[i + 1]); } return { o, r, area: Math.abs(a) / 2, x0: x0 - X, x1: x1 - X, z0: z0 - Z, z1: z1 - Z }; })
    .filter(e => e.x0 < 3 - X || e.x1 > X - 3 || e.z0 < 3 - Z || e.z1 > Z - 3);
  const inside = (r, x, z) => { let c = false; for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) if ((r[i + 1] > z) !== (r[j + 1] > z) && x < (r[j] - r[i]) * (z - r[i + 1]) / (r[j + 1] - r[i + 1]) + r[i]) c = !c; return c; };
  for (let k = 0; k < b.x.length; k++) {
    const x = b.x[k] / 2, z = b.z[k] / 2, L = b.L[k] / 10, w = b.W[k] / 10, far = (L + w) / 2;
    if (Math.abs(x) > X + far || Math.abs(z) > Z + far) continue;
    const c = Math.cos(b.t[k] / 256 * Math.PI), s = Math.sin(b.t[k] / 256 * Math.PI), hit = new Map();
    for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
      const u = ((i + 0.5) / N - 0.5) * L, v = ((j + 0.5) / N - 0.5) * w, px = x + u * c - v * s, pz = z + u * s + v * c;
      if (Math.abs(px) >= X || Math.abs(pz) >= Z) continue;
      const e = near.find(e => px > e.x0 && px < e.x1 && pz > e.z0 && pz < e.z1 && inside(e.r, px + X, pz + Z));
      if (e) hit.set(e, (hit.get(e) || 0) + 1);
    }
    const most = [...hit].sort((p, q) => q[1] - p[1])[0];
    if (most && most[1] * L * w / (N * N) > 0.5 * most[0].area) out.set(k, most[0].o);
  }
  return out;
}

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

// Each frame: how much of it shows, from the camera's height. near: street level's shaders are in (world/prepare.js), which the trees and
// the bridge wait for, so the map opens without them. From the map the land comes in over a second and a half once it has arrived, and they after it.
let came = 0, stood = 0;
const uTrees = uniform(1);
export function updateBackdrop(camera, dt = 0, near = true) {
  if (!group) return;
  const t = Math.min(1, Math.max(0, (camera.position.y - NEAR) / (FAR - NEAR)));
  const v = 1 - t * t * (3 - 2 * t), map = quality !== "low" && STRENGTH !== 0;
  uShow.value = v;
  came = !data ? 0 : LANDED ? Math.max(0, Math.min(1, came + (map ? dt : -dt) / 1.5)) : 1; stood = LANDED && map && near && came === 1 ? Math.min(1, stood + dt / 1.5) : 0;
  uMap.value = map || LANDED ? came * came * (3 - 2 * came) : 0;   // (and out as slowly, where the level steps down to one without it)
  uTrees.value = Math.max(v, stood);
  uHalf.value.set(S.NX * S.DX / 2, S.NY * S.DX / 2);
  if (bridge) bridge.visible = v > 0.002 || stood > 0;   // (where the tile stands alone, half a bridge off its side would hang in the air)
  if (trees) { trees.visible = v > 0.002 || stood > 0; pickNear(camera, trees.visible); }
  if (!spotOn) { spotOn = true; listenSpot(camera); }
  group.visible = !OFF && !hold && S.scene === "cbd" && (map || uMap.value > 0 || v > 0.002);   // (there from the start, unseen, so the first view's shaders have it)
}
let hold = false, spotOn = false;
// The pointer's place on the ground (a level plane at 5 m), for the "spot" mode.
function listenSpot(camera) {
  if (MAP_MODE !== 2 && MAP_MODE !== 3) return;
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
// From the map: the land beyond is there to be pointed at (ui/explain.js).
export const landShown = () => LANDED && !!group?.visible && uMap.value > 0.5;
export const backdropShown = () => (group?.visible ? uShow.value : 0);
export const backdropState = () => ({ loaded: !!data, triangles: data?.triangles, buildings: data?.buildings, show: uShow.value, map: uMap.value, on: !!group?.visible, levels: uLev.value.toArray?.() ?? [uLev.value.x, uLev.value.y, uLev.value.z, uLev.value.w] });
