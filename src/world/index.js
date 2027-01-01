// World facade: builds and refreshes everything drawn from the model (ground, houses, props, water, probe)
// and frames the camera. The UI talks to this, not to the individual modules.
import { bootWork } from "../render/boot.js";
import { whole, paced, doAhead } from "./pace.js";
import { lap } from "../render/prof.js";
import * as THREE from "three/webgpu";
import { S } from "../sim/solver.js";
import { scene, camera, controls, quality, pick, pointerRay, bounds, splitOpening } from "../render/engine.js";
import { fitSky } from "../render/sky.js";
import { W, cellX, cellZ, gridI, gridJ, groundCell, groundAt, tileSpan } from "./layout.js";
import { groundPieces, refreshGround, setGroundPhoto, groundLod } from "./ground.js";
import { onFar } from "./farview.js";
import { inBlocks, keepNear } from "./nearby.js";
import { releaseLater } from "../render/release.js";
import { buildHouses, updateHouses as paintRoofs } from "./houses.js";
import { buildProps, propPieces, updateTrees, lamps } from "./props.js";
import { buildNightLight, updateSignalGlow } from "./nightlight.js";
import { buildCity, cityPieces, setCityData as setCity, paintCity, city, topAt } from "./city.js";
import { setKerbData, updateKerb, resetKerb } from "./kerb.js";
import { buildLandmarks, landmarkPieces, setLandmarkData, landmarks } from "./landmarks.js";
import { buildSouthBank, southBankPieces, setSouthBankData, southbankLamps } from "./southbank.js";
import { buildWharf, wharfLamps } from "./wharf.js";
import { resetVehicles, updateVehicles } from "./vehicles.js";
import { bridgePieces, deckLights } from "./bridges.js";
import { anzacFires } from "./mainwalk/anzac.js";
import { deckTopsAt } from "../camera/decks.js";
import { buildStreets, streetPieces, setStreetPaint } from "./streets.js";
import { buildFootpath, plazaLamps } from "./footpath.js";
import { buildLawnEdge, updateLawnEdge } from "./lawnedge.js";
import { updateArbour } from "./arbour.js";
import { buildStreetLife, signalPieces, updateStreetLife } from "./streetlife.js";
import { setTrafficView } from "./traffic.js";
import { buildClosures } from "./closures.js";
import { buildSandbags } from "./sandbags.js";
import { buildBirds, updateBirds } from "./birds.js";
import { buildEdges, edgePieces } from "./edges.js";
import { buildLedges } from "./ledges.js";
import { buildPits } from "./pits.js";
import { buildKit, kitPieces } from "./kit.js";
import { buildDoors, doorLamps } from "./doors.js"; import { carparkLamps, updateCarparks } from "./carparks.js";
import { buildCycle, setCyclePaint } from "./cycle.js";
import { buildPeople, peoplePieces, updatePeople } from "./people.js";
import { updateOwnShadow } from "./ownshadow.js";
import { settings, params, MIRROR_SKIP } from "../render/engine.js";
import { cameraPosition, positionWorld, distance, smoothstep } from "three/tsl";

// Aerial photo draped on the CBD ground (on) or the map colours with painted lane lines (off, the default).
export function setPhoto(on) { settings.photo = on; setGroundPhoto(on); setStreetPaint(!on); setCyclePaint(!on); }
const photoUrl = () => import.meta.env.BASE_URL + "data/cbd/" + (quality === "low" ? "photo-low.webp" : "photo.webp");   // tier is set after import
import { buildPlinth, updatePlinth } from "./plinth.js";
import { updatePower } from "./power.js";
import { buildLampFail, updateLampFail, tickLamps } from "./lampfail.js";
import { buildBounce, updateBounce, startLook } from "../look/bounce.js";
export { updateBounce, startLook };
import { buildBackdrop, updateBackdropWater } from "./backdrop.js";
import { buildWater, updateWater as paintWater, setWaterMode as waterMode, waterLod } from "../water/surface.js";
import { riverPieces } from "../water/river.js";
import { fillStandin, standinPieces } from "../water/standin.js";
import { buildRain, updateRain } from "../water/rain.js";
import { drawnRain } from "./weather.js";
import { uRainWet } from "../water/field.js";
import { buildPipes, updatePipes, setPipesMode, setPipesShown, spillingCount } from "./pipes.js";
import { buildStand, showStand, updateStand } from "./stand.js";

let ground, pin, rain = false;

function makePin() {
  const g = new THREE.Group(), mat = new THREE.MeshStandardNodeMaterial({ color: 0xd6127e, roughness: 0.4, emissive: 0x3a0420 });
  const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.18, 9, 10).translate(0, 4.5, 0), mat);
  const head = new THREE.Mesh(new THREE.SphereGeometry(1.1, 18, 12).translate(0, 9.6, 0), mat);
  stem.castShadow = head.castShadow = true;
  // On foot the 9 m pole would stand in the view: a small ring on the water marks the spot instead, gone where you stand in it
  // (Stand here lands you there: it and its mirror image lay round a swimmer like blood in the water).
  const ring = new THREE.Mesh(new THREE.RingGeometry(0.55, 0.75, 40).rotateX(-Math.PI / 2).translate(0, 0.04, 0),
    new THREE.MeshBasicNodeMaterial({ color: 0xd6127e, side: THREE.DoubleSide, transparent: true, depthWrite: false }));
  ring.material.opacityNode = smoothstep(2.5, 5, distance(cameraPosition, positionWorld)).mul(0.85);
  ring.layers.set(MIRROR_SKIP);
  ring.visible = false;
  g.add(stem, head, ring);
  g.userData = { stem, head, ring };
  return g;
}

// Where the camera starts (and where the compass sends it back): the sample suburb, or the middle of a dropped DEM.
export function frame() {
  const { pos, target } = framePose();
  camera.position.copy(pos);
  camera.far = tileSpan() * 25;
  camera.updateProjectionMatrix();
  controls.target.copy(target);
  controls.maxDistance = tileSpan() * 1.6;
  fitSky(tileSpan(), new THREE.Vector3(0, 0, 0));
}

// The overview viewpoint without moving there (the tour flies to it).
export function framePose() {
  const span = tileSpan();
  let target;
  if (S.proc && S.houses.length) {
    let x = 0, z = 0;
    for (const h of S.houses) { x += cellX(h.i); z += cellZ(h.j); }
    target = new THREE.Vector3(x / S.houses.length - 40, 4 * W.vex, z / S.houses.length);
  } else if (S.scene === "cbd") {
    // The river and the city: from behind South Bank, looking north-east along the line from South Bank to the
    // heart of the CBD, aimed at the river's edge below the towers, so South Bank sits along the bottom, the
    // river crosses the middle and the city fills the top. The low sun (north-west) rakes from the left.
    // On a phone the bottom sheet covers the lower part of the view, so aim nearer the camera and stand back.
    const phone = innerWidth <= 720, az = -0.74;   // radians
    const t = phone ? new THREE.Vector3(-560, 15, 480) : new THREE.Vector3(-60, 15, -40), dist = span * (phone ? 1.0 : 0.88), el = phone ? 0.6 : 0.6;
    return { pos: new THREE.Vector3(t.x + Math.sin(az) * Math.cos(el) * dist, t.y + Math.sin(el) * dist, t.z + Math.cos(az) * Math.cos(el) * dist), target: t };
  } else {
    let lo = Infinity, hi = -Infinity;
    for (const v of S.z) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
    target = new THREE.Vector3(0, ((lo + hi) / 2) * W.vex, 0);
  }
  // View from the north-east: the afternoon sun (north-west, southern hemisphere) then rakes across the
  // scene from the side instead of shining into the lens, so roofs, trees and terrain read in relief.
  const dist = span * 0.62;
  return { pos: new THREE.Vector3(target.x + dist * 0.62, target.y + dist * 0.55, target.z - dist * 0.55), target };
}

// Fires "before" each rebuild (a DEM dropped, back to the sample) so walk mode can step out first, and "after".
export const rebuilds = new EventTarget();
// The ground and water draw in full only near the camera (gridlod.js), chosen once a frame (farview.js).
onFar((p, fine) => { groundLod(p, fine); waterLod(p, fine); });

// The world is built in steps (worldSteps); buildWorld runs them at once, buildWorldPaced a piece at a time (pace.js), so on the
// first load the page can draw the menu or the loading card and answer the mouse meanwhile.
// `building` is true meanwhile, and main.js leaves the world's per-frame updates alone until it is done.
export let building = false;
export function buildWorld(probe) { whole(worldSteps(probe)); }
export async function buildWorldPaced(probe, between) {
  building = true;
  try { await paced(worldSteps(probe), between); }
  finally { building = false; if (THREE.Cache.enabled) { THREE.Cache.clear(); THREE.Cache.enabled = false; } }
}
// The ground's map images. Without them the ground is built plain and gets its real material when they arrive, a step or two later:
// its shader, one of the slowest, was compiled twice, and the one that counts 2.5 s late. The split opening asks for the images
// as soon as the 3D view has started, and doesn't compile the plain one (groundPlain, read by world/prepare.js) while they come.
const coverMap = () => import.meta.env.BASE_URL + "data/cbd/" + (quality === "low" && !params.has("fullmaps") ? "landcover-2m.webp" : "landcover.webp");   // phones: the 2 m copy (tools/cbd/phonemaps.mjs)
const streetMap = () => import.meta.env.BASE_URL + "data/cbd/streets.webp";
let plain = null;
export const groundPlain = () => plain && ground?.material === plain;
export function preloadGround() {
  if (!splitOpening()) return;
  THREE.Cache.enabled = true;                      // three's image loader keeps them for ground.js, until the world is built
  for (const u of [coverMap(), streetMap()]) new THREE.ImageLoader().loadAsync(u).catch(() => {});
}
function* worldSteps(probe) {
  rebuilds.dispatchEvent(new Event("before"));
  resetKerb(scene); resetVehicles();
  const cbd = S.scene === "cbd";
  // Each step's new scene objects carry its name (userData.part), so ?costs (render/costs.js) can hide them by part.
  // A step's pieces: a plain function each (run at once), or a builder's generator.
  function* step(name, ...pieces) {
    const had = new Set(scene.children), t0 = performance.now(); let ms = 0;
    for (const f of pieces) {
      let t = performance.now(), g = f();
      if (g?.next) for (;;) { const r = g.next(); ms += performance.now() - t; if (r.done) break; yield; t = performance.now(); } else ms += performance.now() - t;
      yield;
    }
    bootWork(name, t0, ms);
    for (const o of scene.children) if (!had.has(o)) o.userData.part = name;
  }
  yield* step("ground", function* () { ground = yield* groundPieces(scene, { photo: cbd ? photoUrl() : null, landcover: cbd ? coverMap() : null, streets: cbd ? streetMap() : null }); }, () => { buildLedges(scene, ground); });
  plain = cbd && building ? ground.material : null;
  yield "ground";
  // The split opening (world/prepare.js) compiles each step's shaders while the next are built. The water's take longest, so it
  // comes as early as it can: after the bridges, whose piers the river's drawn current needs.
  const waterFirst = splitOpening(), bridges = () => step("bridges", deckPieces);
  const river = () => step("river", riverPieces);   // the river's drawn current
  const water = () => step("water", () => { buildWater(scene, true); });
  if (waterFirst) { yield* bridges(); yield "bridges"; yield* river(); yield "river"; yield* water(); yield "water"; }
  yield* step("houses", () => { buildHouses(scene); });
  yield* step("buildings", () => cityPieces(scene), () => { inBlocks(scene, city.mesh); });
  yield "buildings";
  yield* step("landmarks", () => landmarkPieces(scene));
  yield "landmarks";
  yield* step("South Bank", () => southBankPieces(scene));
  yield "South Bank";
  if (!waterFirst) { yield* bridges(); yield "bridges"; }
  yield* step("streets", () => streetPieces(scene), () => { buildFootpath(scene); }, () => { buildLawnEdge(scene); });
  yield "streets";
  yield* step("street life", () => signalPieces(scene), ...[buildClosures, buildSandbags].map(f => () => { f(scene); }), () => edgePieces(scene), () => { buildPits(scene); }, () => kitPieces(scene), ...[buildDoors, buildCycle].map(f => () => { f(scene); }), () => { setPhoto(settings.photo); });
  yield "street life";
  yield* step("trees", () => propPieces(scene, quality === "low" ? 0.45 : 1), () => { buildWharf(scene); }, () => peoplePieces(scene), () => { buildBirds(scene); });   // people after the trees: they walk round the trunks
  yield "trees";
  yield* step("water's stand-in mirror", standinPieces);   // what the plain street water mirrors: the city must stand
  yield* step("night light", () => { nightLight(); });
  yield "night light";
  if (!waterFirst) { yield* river(); yield "river"; yield* water(); yield "water"; }
  yield* step("plinth, backdrop, pipes", ...[buildPlinth, buildBackdrop, buildPipes].map(f => () => { f(scene); }));
  // Keep the city in reach: the orbit target stays over the tile (plus a tenth), the camera within 2.6 spans.
  bounds.hx = (S.NX - 1) / 2 * S.DX * 1.1; bounds.hz = (S.NY - 1) / 2 * S.DX * 1.1;
  controls.maxDistance = tileSpan() * 2.6;
  if (!rain) { buildRain(scene); rain = true; }
  if (!pin) { pin = makePin(); scene.add(pin); drawPin(); }
  buildStand(scene);
  keepNear(scene);                         // small street things: only those near the camera are drawn
  releasePaint();
  buildBounce();                           // the street look
  tops = null;
  frame();
  placePin(probe);
  paintRoofs(roofFlags);
  rebuilds.dispatchEvent(new Event("after"));
}

// The bridges' decks come as one mesh, which bridges.js keeps to itself: the biggest it adds.
const buildDecks = () => whole(deckPieces());
function* deckPieces() {
  const had = new Set(scene.children);
  yield* bridgePieces(scene); yield;
  const big = scene.children.filter(o => o.isMesh && !o.isInstancedMesh && !had.has(o)).sort((a, b) => b.geometry.attributes.position.count - a.geometry.attributes.position.count)[0];
  inBlocks(scene, big);
}

// Phones: the painted lines' positions and normals, 9 MB that nothing reads again once they are on the graphics card (the height
// slider lays them afresh).
function releasePaint() {
  scene.traverse(o => {
    const a = o.isMesh && !o.isInstancedMesh && o.material.polygonOffset && o.geometry.attributes;
    if (a && Object.keys(a).join() === "position,normal" && a.position.count > 2e4 && !["ground", "water", "kerb skin"].includes(o.name)) releaseLater(o.geometry);
  });
}

// The light map for after dark, from the lamps, lit shop and lobby windows, awnings and deck fittings just built.
function nightLight() {
  const m = city.data?.meta, cbd = S.scene === "cbd";
  const all = cbd ? [...lamps, ...plazaLamps, ...southbankLamps, ...wharfLamps, ...carparkLamps, ...doorLamps] : lamps;
  buildLampFail(all, k => k < all.length - (cbd ? doorLamps.length : 0), cbd ? city.data?.footpath?.signals : null, m ? [m.width / 2, m.height / 2] : [0, 0]);   // (a lamp over a door is its building's)
  buildNightLight({ lamps: all, frontage: cbd ? city.frontage : [], awnings: cbd ? city.data?.footpath?.awnings : null, signals: cbd ? city.data?.footpath?.signals : null, origin: m ? [m.width / 2, m.height / 2] : [0, 0], deckLights, fires: cbd ? anzacFires() : [] });
}

// Terrain heights or kinds changed (levee painted or cleared).
export function refreshTerrain() { refreshGround(); paintWater(); }

export function setVex(v, probe) {
  W.vex = v;
  resetKerb(scene); resetVehicles();
  refreshGround(); buildLedges(scene, ground);
  buildHouses(scene);
  buildCity(scene); inBlocks(scene, city.mesh);
  buildLandmarks(scene);
  buildSouthBank(scene);
  buildDecks();
  buildStreets(scene);
  buildFootpath(scene);
  buildLawnEdge(scene);
  buildStreetLife(scene);
  buildClosures(scene);
  buildSandbags(scene);
  buildEdges(scene);
  buildPits(scene);
  buildKit(scene);
  buildDoors(scene);
  buildCycle(scene);
  setPhoto(settings.photo);
  buildProps(scene, quality === "low" ? 0.45 : 1);
  buildWharf(scene);
  buildPeople(scene);
  buildBirds(scene);
  fillStandin();
  keepNear(scene);
  releasePaint();
  nightLight();
  buildPlinth(scene);
  buildBackdrop(scene);
  paintWater();
  placePin(probe);
  paintRoofs(roofFlags);
  rebuilds.dispatchEvent(new Event("after"));
}

export function updateWater() { if (building) return; paintWater(); updatePower(); updateCarparks(); updateLampFail(); updatePlinth(); updateBackdropWater(); }
export function updateHouses() { paintRoofs(roofFlags); paintCity(roofFlags); }
// Magenta wet roofs are a map annotation; walk mode turns them off so the street looks like a street.
let roofFlags = true;
export function setRoofFlags(on) { roofFlags = on; paintRoofs(on); paintCity(on); setPipesShown(on); }
export function setWaterMode(m) { waterMode(m); setPipesMode(m); }
export { updateRain, updatePipes, spillingCount, showStand, updateStand };
export function setCityData(d) { setCity(d); setLandmarkData(d); setSouthBankData(d); setKerbData(d?.kerb, d?.footpath, d?.features, d?.meta, d?.kerbside); }
export { updateVehicles, updatePeople, updateOwnShadow, updateBirds };
// The kerb step round the walker, or round the map's target when the camera is within 400 m of it; the trees'
// leaf clumps round the camera; and the traffic signals' lights.

// While the camera moves fast (a flight, the swoop, a quick drag) nothing new is started: the kerb skin starts its
// next build, and the trees swap their near set, once it settles (moving under SETTLE m/s for a quarter second).
// What is near the camera at speed is a blur anyway, and the work fell on the frames of every flight.
// sync: finish the kerb skin at once (the shader warm-up).
const SETTLE = 30;
let lastCam = null, lastCamT = 0, slowFor = 0;
// Film mode renders at its own clock, so the camera's speed by the wall clock means nothing: build near things at once.
let filmSync = false;
export function setFilmSync(on) { filmSync = on; }
// While street level is prepared (world/prepare.js) the kerb skin is built round this place even from high up.
let prepareAt = null;
export function setPrepareAt(p) { prepareAt = p; }
export function updateKerbView(walking, sync = filmSync) {
  const now = performance.now(), dt = Math.max(1e-3, (now - lastCamT) / 1000);
  const speed = lastCam ? camera.position.distanceTo(lastCam) / dt : 0;
  (lastCam ||= camera.position.clone()).copy(camera.position); lastCamT = now;
  slowFor = speed < SETTLE ? slowFor + dt : 0;
  const settled = sync || slowFor > 0.25;
  const near = camera.position.distanceTo(controls.target) < 400;
  // The kerb skin draws with a copy of the ground's material, and three copies a material's userData through JSON: the ground
  // keeps its map textures there, which were written out as images each time (0.24 s in one frame). Only the plain values go.
  const own = ground?.material.userData;
  if (own && !own.toJSON) Object.defineProperty(own, "toJSON", { value() { return Object.fromEntries(Object.entries(this).filter(([, v]) => typeof v !== "object")); } });
  updateKerb(scene, ground, walking ? { x: camera.position.x, z: camera.position.z } : near ? { x: controls.target.x, z: controls.target.z } : prepareAt, settled, sync);
  lap("kerb skin");
  updateTrees(camera.position, settled);
  lap("trees");
  // Grass at the lawns' edges: round the viewer walking, or under a map camera within 40 m of the ground.
  updateArbour(camera.position);
  updateLawnEdge(walking || camera.position.y - controls.target.y < 40 ? { x: camera.position.x, z: camera.position.z } : null, settled, sync);
  lap("lawn edges");
  updateStreetLife(camera, controls.target, walking);
  lap("street life");
  // The signals' coloured light round the viewer, and on foot what the rain doesn't reach.
  if (walking) updateSignalGlow(camera.position.x, camera.position.z, drawnRain() > 0.05 || uRainWet.value > 0.02);
  else if (near) updateSignalGlow(controls.target.x, controls.target.z); else updateSignalGlow(null);
  tickLamps(Math.min(dt, 0.1));
  lap("signal glow");
  setTrafficView(walking || camera.position.distanceTo(controls.target) < 700);
}

// The marker shows unless something hides it: film mode leaves it out (showPin), the story hides it at stops that
// don't use it (hidePin), and walking swaps the pole for a ring on the water (pinWalking).
const pinState = { film: true, story: true, walking: false };
function drawPin() {
  if (!pin) return;
  const { stem, head, ring } = pin.userData;
  pin.visible = pinState.film && pinState.story;
  stem.visible = head.visible = !pinState.walking;
  // (Not in the simple view: there a pink ring is said to be water coming up a drain, and this one lay on dry hills after a search.)
  ring.visible = pinState.walking && !document.body.classList.contains("simple");
}
export function showPin(on) { pinState.film = on; drawPin(); }
export function hidePin(off) { pinState.story = !off; drawPin(); }
export function pinWalking(on) { pinState.walking = on; drawPin(); }
export const pinShown = () => !!pin?.visible;
export function placePin(probe) {
  const c = probe.j * S.NX + probe.i;
  pin.position.set(cellX(probe.i), (groundCell(c) + S.h[c]) * W.vex, cellZ(probe.j));
}

// Ground point under a pointer event (world coordinates), or null.
// Phones (the low tier) don't keep the meshes' triangles on the CPU after upload (render/release.js), so they find
// the ground and buildings by marching over the height grid (aimAt) instead of raycasting.
const LOW = () => quality === "low";
export function pointAtPointer(e) {
  if (LOW()) { const h = march(e, false); return h ? new THREE.Vector3(h.x, h.y, h.z) : null; }
  return pick(e, [ground])?.point || null;
}

// What a tap lands on: the grid cell, the world point, and the building or house there (an entry of S.houses), if
// any. On the CBD a tower's wall or roof is hit before the ground behind it; the hit is nudged 1.5 m along the
// ray so a point on a wall face falls in the building's own cells.
let owner = null, ownerFor = null;
export function houseAt(c) {
  if (ownerFor !== S.houses) {
    ownerFor = S.houses; owner = new Map();
    for (const hs of S.houses) for (const k of hs.cells) owner.set(k, hs);
  }
  return owner.get(c) || null;
}
export function inspectAt(e) {
  if (LOW()) return march(e, true);
  const hit = pick(e, [city.mesh, landmarks.mesh, ground].filter(Boolean));
  if (!hit) return null;
  const p = hit.point.clone();
  if (hit.object !== ground) { const d = p.clone().sub(camera.position).normalize(); p.addScaledVector(d, 1.5); }
  const i = Math.round(gridI(p.x)), j = Math.round(gridJ(p.z));
  if (i < 0 || j < 0 || i >= S.NX || j >= S.NY) return null;
  let house = houseAt(j * S.NX + i);
  if (!house && hit.object !== ground)               // a wall hit just outside the 5 m cells: look one cell around
    for (let dj = -1; dj <= 1 && !house; dj++) for (let di = -1; di <= 1 && !house; di++) {
      const ii = i + di, jj = j + dj;
      if (ii >= 0 && jj >= 0 && ii < S.NX && jj < S.NY) house = houseAt(jj * S.NX + ii);
    }
  return { i, j, x: p.x, z: p.z, house };
}

// Where a pointer points on the ground, cheaply enough to follow the mouse every frame: a march along the camera
// ray over the drawn ground, with each building or house standing as a block to its roof (CBD buildings at
// their drawn height, sample houses about 5 m). Returns the same shape as inspectAt, or null off the tile.
let tops = null, topsVex = 0, topMax = 0;
function roofTops() {
  if (tops && topsVex === W.vex) return tops;
  const N = S.NX * S.NY, bs = city.data?.buildings;
  tops = new Float32Array(N).fill(-Infinity); topsVex = W.vex; topMax = -Infinity;
  for (const hs of S.houses) {
    const b = bs && hs.b != null ? bs[hs.b] : null;
    for (const c of hs.cells) {
      tops[c] = b ? b.base * W.vex + topAt(hs.b, (c % S.NX + 0.5) * S.DX, (((c / S.NX) | 0) + 0.5) * S.DX) : groundCell(c) * W.vex + 5;
      if (tops[c] > topMax) topMax = tops[c];
    }
  }
  for (let c = 0; c < N; c++) { const g = groundCell(c) * W.vex; if (g > topMax) topMax = g; }
  return tops;
}
doAhead(() => roofTops());
export const aimAt = e => march(e, true);
// The march itself: over the ground with the buildings standing as blocks (tops), or over the ground alone.
function march(e, withTops) {
  const r = pointerRay(e), o = r.origin, d = r.direction, T = roofTops();
  const half = { x: S.NX * S.DX / 2, z: S.NY * S.DX / 2 };
  const surface = (x, z) => {
    const i = Math.round(gridI(x)), j = Math.round(gridJ(z));
    if (i < 0 || j < 0 || i >= S.NX || j >= S.NY) return -Infinity;
    const top = withTops ? T[j * S.NX + i] : -Infinity;
    return top > -Infinity ? top : groundAt(x, z);
  };
  let t = 0;
  if (o.y > topMax + 1) { if (d.y >= 0) return null; t = (o.y - topMax - 1) / -d.y; }   // straight down to the tallest roof
  const far = t + tileSpan() * 2.5, step = S.DX * 0.4;
  let prev = t, hit = -1, prevY = o.y + d.y * t;
  for (; t < far; t += step) {
    const x = o.x + d.x * t, z = o.z + d.z * t, y = o.y + d.y * t;
    if ((Math.abs(x) > half.x && x * d.x > 0) || (Math.abs(z) > half.z && z * d.z > 0) || y < -50) break;   // leaving the tile
    // A bridge's deck you could stand on (camera/decks.js), crossed from above on this step.
    if (withTops && S.scene === "cbd") for (const top of deckTopsAt(x, z)) if (prevY > top.y && y <= top.y + 0.05) {
      if (y > surface(x, z)) { const i = Math.round(gridI(x)), j = Math.round(gridJ(z)); if (i >= 0 && j >= 0 && i < S.NX && j < S.NY) return { i, j, x, y: top.y, z, house: null, deck: top.name, level: top.y }; }
    }
    if (y <= surface(x, z)) { hit = t; break; }
    prev = t; prevY = y;
  }
  if (hit < 0) return null;
  for (let k = 0; k < 6; k++) {                       // bisect the last step
    const m = (prev + hit) / 2, x = o.x + d.x * m, z = o.z + d.z * m;
    if (o.y + d.y * m <= surface(x, z)) hit = m; else prev = m;
  }
  const x = o.x + d.x * hit, z = o.z + d.z * hit, i = Math.round(gridI(x)), j = Math.round(gridJ(z));
  if (i < 0 || j < 0 || i >= S.NX || j >= S.NY) return null;
  return { i, j, x, y: o.y + d.y * hit, z, house: houseAt(j * S.NX + i) };
}

// Grid cell under a pointer event, or null.
export function cellAtPointer(e) {
  if (LOW()) { const h = march(e, false); return h ? { i: h.i, j: h.j } : null; }
  const hit = pick(e, [ground]);
  if (!hit) return null;
  const i = Math.round(gridI(hit.point.x)), j = Math.round(gridJ(hit.point.z));
  return i >= 0 && j >= 0 && i < S.NX && j < S.NY ? { i, j } : null;
}
