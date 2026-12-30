// The split opening (22 Dec 2026): the map opens as soon as its own shaders are in, and street level is prepared while the
// visitor is already using it. Chrome and its relatives with WebGPU, not phones (splitOpening in render/engine.js);
// elsewhere, and with ?opening=old, world/warmup.js works as before.
//
// What made it possible: with the repeats gone (render/shaders.js) and the pipelines asked for side by side, the browser
// compiles them on threads of its own without holding up a frame (measured on a bare page: 90 pipelines at once, no frame
// gap over 50 ms). The page's own share, writing each shader's text, is 0.6 s in all and at most 40 ms at a time.
//
//   builtStep    after each step of building the city (ui/panels.js), under the loading stage: what is new is drawn once,
//                unseen, so its shaders start compiling while the rest is still being built.
//   openFirst    the rest of the map view's shaders and the post passes', all at once; the stage lifts when they are in.
//   prepareStreet  after that: everything near the ground, one object at a time, only in frames with time to spare (spare):
//                not while the camera moves or a finger or button is down, and slowly while a flood plays.
//   gentle       from the first view on, a frame never waits: an object whose shader isn't ready is left out until it is,
//                and new shaders' texts are written a few milliseconds' worth a frame.
// Walking in never waits either (ui/walkhud.js): the street shows at once with what is ready (the ground, the map's facades and
// water), and the kerbs, people, leaves, the walk water, its mirror and the full facades join as they come in.
import * as THREE from "three/webgpu";
import { renderer, scene, camera, controls, params, scenePass, pauseAuto, drawHold, drawPace, reflectionOutputs, splitOpening, isLite, streetWork } from "../render/engine.js";
import { probeParts } from "../render/probe.js";
import { drawNearOnce, sunCameras } from "../render/sky.js";
import { mainWritten } from "../render/shaders.js";
import { waterParts } from "../water/surface.js";
import { S } from "../sim/solver.js";
import { facadeMats } from "./city.js";
import * as world from "./index.js";
import { bootStep, boot } from "../render/boot.js";
import { breathe, drawable, leaves, exposeAll, compileOne, outputFrames, markStreet } from "./warmup.js";
import { solidsNear } from "../camera/solids.js";
import { walker } from "../camera/walk.js";
import { loadBark } from "./bark.js";
import { app } from "../ui/panels.js";
import { loading } from "../ui/loader.js";
import { turn, sums, doAhead } from "./pace.js";
import { front } from "../front/state.js";

// ---------- pipelines in flight ----------
const cores = navigator.hardwareConcurrency || 4;
const inflight = new Set();
let made = 0, hooked = false, divert = false, most = Infinity, calm = false, settledIn = false;
const known = ro => renderer._pipelines.get(ro).pipeline !== undefined;
// Once street level is in, the few large surfaces go back to being drawn only complete (a pause, as before, when the
// aerial photo is switched on, rather than a city without its ground for the seconds that takes).
const big = ro => ro.material === facadeMats.map || ro.material === facadeMats.full || ["ground", "water"].includes(ro.object?.name || ro.object?.parent?.name);
const isWater = o => (o?.name || o?.parent?.name) === "water";
// Never left out of the picture itself: the water, the ground and the walls, all drawn after the small near things. Those used up each frame's
// share, and whoever walked in met shop frames and balconies hanging in the air for up to a second and a half. (A mirror or the probe may wait.)
const must = (o, m, cam) => isWater(o) || cam === camera && (m === facadeMats.map || m === facadeMats.full || (o?.name || o?.parent?.name) === "ground");
function hook() {
  if (hooked) return;
  hooked = true;
  const be = renderer.backend, make = be.createRenderPipeline;
  be.createRenderPipeline = function (ro, promises) {
    if (!promises) return make.call(this, ro, promises);
    const mine = [];
    make.call(this, ro, mine);
    for (const p of mine) { made++; const q = p.catch(() => {}).finally(() => inflight.delete(q)); inflight.add(q); }
    if (!divert) promises.push(...mine);
  };
  const P = renderer._pipelines, get = P.getForRender;
  P.getForRender = function (ro, promises) { return textOnly ? null : get.call(this, ro, promises); };
  P.updateForRender = ro => {
    // The sky's bake and the probe's blur (scenes of their own) are drawn once and kept, so they are drawn complete.
    if (ro.scene !== scene && !ro.object?.isQuadMesh) { P.getForRender(ro); return; }
    if (settledIn && big(ro)) { P.getForRender(ro); return; }
    // Next frame, unless it must be there (must): walking in changes the water's material and the walls', whose pipelines are ready
    // (streetPart), and a flooded street must not show dry, or without its buildings, while the queue is full.
    if (inflight.size >= most && !known(ro) && !must(ro.object, ro.material, ro.camera)) return;
    P.getForRender(ro, []);
  };
  // What a frame may spend on things it meets for the first time: BUILD ms' worth, the rest next frame (they are left out meanwhile).
  // Not only shader texts: an object new to a pass costs about half a millisecond with every shader known already (three's
  // record of it, its bindings, its pipeline's lookup), and walking in meets hundreds at once in the sun's near map.
  const N = renderer._nodes, direct = renderer._renderObjectDirect;
  N.getForRenderAsync = async (ro, turn) => {
    building = ro.material;
    try { return await N.getForRender(ro, turn); } finally { building = null; }
  };
  // An object left out below has a record but no shader yet. When its shape or material was thrown away (the city built again, as by the
  // height slider), three wrote the shader there and then to look for buffers of its own, outside any pass and so with one output of
  // three; the text was kept, and the next pass to use it failed. It has no such buffers: nothing to look for.
  const bare = ro => N.get(ro).nodeBuilderState === undefined;
  const geos = renderer._geometries, dropG = geos.deleteNodeAttributes, binds = renderer._bindings, dropB = binds.deleteForRender;
  geos.deleteNodeAttributes = function (ro) { if (!bare(ro)) dropG.call(this, ro); };
  binds.deleteForRender = function (ro) { if (bare(ro)) this.delete(ro); else dropB.call(this, ro); };
  // (_renderObjectDirect, not _handleObjectFunction: each nested render, a mirror or a shadow map, sets that back to this.)
  renderer._handleObjectFunction = renderer._renderObjectDirect = function (object, material, sc, cam, lights, group, clip, passId) {
    if (calm && sc === scene) {
      if (this._currentSourceMaterial && !sunMaps.has(cam)) sunMaps.set(cam, { over: material, ctx: this._currentRenderContext, lights, clip, rt: this.getRenderTarget() });
      const src = this._currentSourceMaterial, keys = src ? keysOf5 : keysOf4;
      keys[0] = object; keys[1] = material; keys[2] = this._currentRenderContext; keys[3] = lights; if (src) keys[4] = src;
      const ro = this._objects.getChainMap(passId).get(keys);
      if (ro === undefined || !known(ro) || N.get(ro).nodeBuilderState === undefined) {
        const sure = !src && must(object, material, cam), text = () => written(N, ro ?? this._objects.get(object, material, sc, cam, lights, this._currentRenderContext, clip, passId));
        if (sure ? material === building && !text() : spent > (src ? BUILD / 2 : BUILD) || material === building) { left++; return; }      // (src: a shadow map; the picture itself comes first)
        const t0 = performance.now();
        // On the list below and not written yet: left out, and next in line, rather than written in this frame (50 ms for the kerb's).
        if (!src && queued.has(material) && !text()) { urgent.add(material); left++; spent += performance.now() - t0; return; }
        direct.call(this, object, material, sc, cam, lights, group, clip, passId);
        spent += performance.now() - t0;
        return;
      }
    }
    return direct.call(this, object, material, sc, cam, lights, group, clip, passId);
  };
}
const written = (N, ro) => N.get(ro).nodeBuilderState !== undefined || N.nodeBuilderCache.has(N.getForRenderCacheKey(ro)) || mainWritten(renderer, ro) !== undefined;
const queued = new Map(), urgent = new Set();   // materials on the list (how many items each), and those a frame has met
let building = null;                         // the material whose shader prepareStreet is writing, over a few frames: one that meets it leaves it out
const keysOf4 = [null, null, null, null], keysOf5 = [null, null, null, null, null];
const BUILD = 6;
let spent = 0, left = 0;
export const prepState = () => ({ made, inflight: inflight.size, left, items: queue.length, phase, ...marks });

// ---------- the first view, under the loading stage ----------
let frames = null;
const culled = [], seen = new Set();
const draw = f => { const s = spent; f(); spent = s; };
function takeIn(all) {
  const fresh = [], plain = !all && world.groundPlain();   // the ground waits for its maps
  scene.traverse(o => { if (drawable(o) && !seen.has(o) && !(plain && o.parent?.name === "ground")) { seen.add(o); fresh.push(o); if (o.frustumCulled) { culled.push(o); o.frustumCulled = false; } } });
  return fresh;
}
// Before the first step: the sky and its light, which every lit material's shader is written for. Without them the first
// ones were written, and compiled, twice.
export function beforeBuild() { if (splitOpening()) world.frame(); }
// Objects drawn for the first time, a few at a time with a turn for the page between: how many follows how long the last few took.
// (All at once held the page for up to half a second, which matters while the way in's menu is up; it is 0.8 s quicker over the whole opening,
// so a link to a moment still gets that.) Everything else the scene shows is hidden for the draw.
async function bits(list, f) {
  const by = new Map(); for (const o of list) if (o.visible) (by.get(o.material) || by.set(o.material, []).get(o.material)).push(o);
  const all = [...by.values()].flat();
  for (let k = 0, n = front.up ? 4 : all.length; k < all.length;) {
    const now = new Set(all.slice(k, k + n)), away = [...seen].filter(o => o.visible && !now.has(o));
    if (world.groundPlain()) scene.traverse(o => { if (o.name === "ground" && o.visible) away.push(o); });
    for (const o of away) o.visible = false;
    const t = performance.now();
    try { draw(f); } finally { for (const o of away) o.visible = true; }
    const ms = performance.now() - t; k += n;
    n = !front.up ? all.length : ms < 15 ? n * 2 : ms > 40 ? Math.max(1, n >> 1) : n;
    await turn();
  }
}
export async function builtStep() {
  if (!splitOpening() || !drawHold.on) return;
  hook();
  frames ||= outputFrames();
  const fresh = takeIn(false);                             // everything the map shows, in view or not
  // Only what this step added: the city so far was drawn again after every step, half a second in all (two on a slow
  // processor), for shaders already asked for.
  await bits(fresh, frames[1]);
}
// The graphics card has done what it was given (the big textures, the frames above), or `ms` have passed: the first
// frame anyone sees shouldn't queue behind them.
export const gpuIdle = ms => Promise.race([renderer.backend.device?.queue.onSubmittedWorkDone(), new Promise(r => setTimeout(r, ms))]);
const FIRST = 112;                           // about how many pipelines the first view makes
export async function openFirst(progress) {
  hook(); pauseAuto(true);
  drawHold.on = drawPace.on = true;
  const kerbs = [], t0 = performance.now(), tell = () => progress?.(Math.min(0.97, (made - inflight.size) / FIRST));
  try {
    frames ||= outputFrames();
    takeIn(true);
    // Every output drawn, then again once what it asked for has come back, until a round asks for nothing new.
    for (let m = -1, m0 = false; m !== made;) {
      m = made;
      for (const f of frames) { if (!m0 && front.up) { m0 = true; await bits(seen, f); } draw(f); tell(); await gpuIdle(3000); await breathe(); }
      if (listed !== gen && inflight.size && !slow()) {
        await writeAhead();
        // The kerbs it laid aren't part of the first view: drawn here, the opening waited 2.5 s for their shader on a return visit, and the face alone cost every visit one more round.
        scene.traverse(o => { if ((o.name === "kerb skin" || o.name === "kerb face") && o.visible) { o.visible = false; kerbs.push(o); } });
      }
      while (inflight.size) { await Promise.race([Promise.race(inflight), breathe()]); tell(); }
    }
    await gpuIdle(1500);
  } finally { for (const o of kerbs) o.visible = true; for (const o of culled) o.frustumCulled = true; culled.length = 0; drawHold.on = false; pauseAuto(false); }
  boot.warmFirst = Math.round(performance.now() - t0);
  bootStep("warm-up: done");
  progress?.(1);
}

// ---------- street level, while the map is in use ----------
doAhead(() => solidsNear(camera.position.x, camera.position.z));               // what stops the walker, listed (11 ms)
let phase = "", queue = [], hurry = false, gen = 0;
const marks = { waterLite: false, water: false, mirror: false, probe: false, facade: false, near: false };
// (The lite level draws no mirror and no probe: they wait until the level climbs, see parked.)
export const streetPart = k => !splitOpening() || marks[k] || (k === "mirror" && marks.near && isLite());
const parked = q => (q.part === "mirror" || q.part === "probe") && isLite();
export const preparing = () => phase === "street";
export const prepShare = () => (total ? 1 - queue.length / total : 0);
let total = 0;
world.rebuilds.addEventListener("before", () => { gen++; queue = []; streetWork.on = false; for (const k in marks) marks[k] = false; settledIn = false; });
world.rebuilds.addEventListener("after", () => { if (phase && S.scene === "cbd") prepareStreet(); });
// Walking in: what the street needs first, without waiting for quiet moments.
export function wantStreet() { hurry = true; }

// Resolves in a frame with time to spare: the camera still, nothing held down or just touched, and while a flood plays (or the last
// frame ran long) only now and then.
let lastTouch = -1e9, held = 0, lastItem = 0, lastLong = -1e9, lastFrame = 0;
const cam = new THREE.Vector3(), aim = new THREE.Vector3();
for (const ev of ["pointerdown", "pointerup", "pointercancel", "wheel", "touchstart", "touchend", "keydown"]) addEventListener(ev, e => { lastTouch = performance.now(); if (ev === "pointerdown") held = 1; else if (ev !== "wheel" && ev !== "keydown") held = 0; }, { capture: true, passive: true });
export function updatePrepare() {
  spent = 0; left = 0;
  if (!phase) return;
  const now = performance.now();
  if (now - lastFrame > 40) lastLong = now;
  lastFrame = now;
  if (camera.position.distanceToSquared(cam) > 0.01 || controls.target.distanceToSquared(aim) > 0.01) { cam.copy(camera.position); aim.copy(controls.target); if (!walker.active) lastTouch = Math.max(lastTouch, now - 100); }
}
let busyFrom = 0;
async function spare() {
  for (;;) {
    await breathe();
    const now = performance.now(), gap = now - lastItem;
    if (inflight.size >= most) continue;
    if (hurry || walker.active) { if (gap > 12) break; continue; }
    if (document.hidden) { if (gap > 50) break; continue; }
    if (held || now - lastTouch < 300) { busyFrom ||= now; if (now - busyFrom > 3000 && gap > 200) break; continue; }   // a long drag: one now and then
    busyFrom = 0;
    if (gap > (app.playing || now - lastLong < 200 ? 70 : 16)) break;
  }
  lastItem = performance.now();
}

// Compile one object for a pass without waiting for its pipeline (createRenderPipeline above keeps it in `inflight`);
// returns the promises of the pipelines it asked for.
async function item(o, target, mrt, c) {
  const before = new Set(inflight);
  divert = true;
  try { o.updateWorldMatrix(true, false); await compileOne(o, target, mrt, c); }
  catch (e) { console.warn("prepare", o.name, e); }
  finally { divert = false; }
  return [...inflight].filter(p => !before.has(p));
}

// The same for one of the sun's two shadow maps, which three can't compile ahead for: its shadow material wears each caster's own shape only for the
// moment of its draw. So the caster is put through that moment here, as it will be drawn, up to the draw itself.
const sunMaps = new Map();                   // a map's camera → what a draw into it goes by, noted at its first draw (hook)
function shadowItem(o, cam) {
  const p = sunMaps.get(cam), R = renderer, made = [];
  if (!p) return made;
  const ctx = R._currentRenderContext, handle = R._handleObjectFunction, src = R._currentSourceMaterial, over = scene.overrideMaterial, rt = R.getRenderTarget(), mrt = R.getMRT(), face = R.getActiveCubeFace(), before = new Set(inflight);
  divert = true;
  try {
    R.setRenderTarget(p.rt); R.setMRT(null); R._currentRenderContext = p.ctx; scene.overrideMaterial = p.over;
    R._handleObjectFunction = (object, material, sc, c, lights, group, clip, id) => {
      const ro = R._objects.get(object, material, sc, c, lights, p.ctx, clip, id);
      if (known(ro)) return;
      ro.drawRange = object.geometry.drawRange; ro.group = group;
      R._geometries.updateForRender(ro); R._nodes.updateForRender(ro); R._bindings.updateForRender(ro); R._pipelines.getForRender(ro, made);
    };
    o.updateWorldMatrix(true, false);
    R.renderObject(o, scene, cam, o.geometry, o.material, null, p.lights, p.clip, null);
  } catch (e) { console.warn("prepare a shadow", o.name, e); }
  finally { divert = false; R._handleObjectFunction = handle; R._currentRenderContext = ctx; R._currentSourceMaterial = src; scene.overrideMaterial = over; R.setRenderTarget(rt, face); R.setMRT(mrt); }
  return [...inflight].filter(q => !before.has(q));
}

let pend = {};                               // part → the pipelines asked for
async function one(q) {
  queue.splice(queue.indexOf(q), 1);
  const m = q.o.material;
  if (q.sun) { (pend[q.part] ||= []).push(...shadowItem(q.o, q.sun)); return; }
  (pend[q.part] ||= []).push(...await item(q.o, ...q.t));
  if (queued.has(m) && q.part !== "mirror" && q.part !== "probe") { const n = queued.get(m) - 1; if (n) queued.set(m, n); else { queued.delete(m); urgent.delete(m); } }
}
// What there is to prepare, listed (under the loading stage on the first load): the walk water and the full facades first, the
// longest to compile, then everything near the ground, then the same for the mirror and the probe, which reuse those
// shaders and only need their own bookkeeping.
let planned = -1, listed = -1, textOnly = false;
const large = q => ["waterLite", "water", "facade"].includes(q.part) || q.o.name === "kerb skin";
// While the first view's shaders compile and the page would only wait: the texts of street level's largest shaders, 0.1 s in all.
// Each took one long piece out of a frame later (0.25 s on a slow processor). Their compiling starts when the map opens. Only while
// it waits, and not on a slow processor (slow), where the page never only waits: there this and the kerbs laid at once held the
// opening back by 3 s.
const SLOW = 11;                             // s the city took to build: 4-6 on a fast desktop, about 20 with its processor slowed four times
const slow = () => { const t = n => boot.steps.find(s => s[0] === n)?.[1], a = t("building the city"), b = t("warm-up"); return b - a > SLOW * 1000; };
const ahead = new Set();
async function writeAhead() {
  listStreet(); ahead.clear();
  for (const q of queue.filter(q => q.t === mainPass && large(q))) {
    if (!inflight.size) break;
    textOnly = true;
    try { await item(q.o, ...q.t); ahead.add(q); } finally { textOnly = false; }
  }
}
let mainPass = null;
function listStreet() {
  listed = gen;
  const { mesh, mats, mirror, chunk } = waterParts(), pass = scenePass(), plan = [];
  const stand = (geo, mat, like) => {
    const w = new THREE.Mesh(geo, mat);
    Object.assign(w, { name: like.name, castShadow: like.castShadow, receiveShadow: like.receiveShadow, renderOrder: like.renderOrder, matrixAutoUpdate: false });
    w.matrix.copy(like.matrixWorld); w.matrixWorld.copy(like.matrixWorld);
    return w;
  };
  const add = (part, os, t) => { for (const o of os) plan.push({ part, o, t }); };
  const main = mainPass = [pass.renderTarget, pass.getMRT(), camera], out = reflectionOutputs();
  const mirrorCam = mirror ? mirror.reflector.getVirtualCamera(camera) : null, pp = probeParts();
  // The kerb skin is built round where the visitor is looking (a few milliseconds a frame, as when walking; at once under the stage).
  world.setPrepareAt({ x: controls.target.x, z: controls.target.z });
  if (loading() && !slow()) world.updateKerbView(false, true);
  const restore = exposeAll();
  let list;
  try { list = leaves(false); } finally { restore(); }
  const water = k => stand((chunk ?? mesh).geometry, mats[k], mesh);
  if (mesh && mats?.walkLite) add("waterLite", [water("walkLite")], main);   // first: an early walk starts on it (water/surface.js)
  if (mesh && mats?.walk) add("water", [water("walk")], main);
  if (facadeMats.full !== facadeMats.map) scene.traverse(o => { if (o.isMesh && !o.userData.block && o.material === facadeMats.map) add("facade", [stand(o.geometry, facadeMats.full, o)], main); });
  add("near", list.filter(o => !seen.has(o) || !shown(o)), main);
  if (mesh) add("near", ["walkLite", "depth"].filter(k => mats?.[k]).map(water), main);
  // Their shadows, in the tile's map and in the sharp one round a walker, which hasn't been drawn yet from the opening view.
  if (!params.has("noshadowprep")) { drawNearOnce(controls.target.x, controls.target.z); for (const sun of sunCameras()) for (const o of list) if (o.castShadow && !Array.isArray(o.material)) plan.push({ part: "near", o, sun }); }
  if (mirror) add("mirror", list, [mirror.reflector.getRenderTarget(mirrorCam), out, mirrorCam]);
  if (pp) for (const c of pp.cameras) add("probe", list, [pp.rt, out, c]);
  queue = plan; total = plan.length; pend = {};
  queued.clear(); urgent.clear();
  for (const q of plan) if (q.t === main) queued.set(q.o.material, (queued.get(q.o.material) || 0) + 1);
}
export async function planStreet() {
  if (!splitOpening() || planned === gen) return;
  planned = gen; hook(); calm = true;
  if (listed !== gen) listStreet();
  // A few real frames, and the graphics card caught up with them, before the stage lifts: a card short of memory, or shared with
  // other programs, can be seconds behind here, and the map would open on a still picture.
  if (loading()) {
    for (const q of queue.filter(q => ahead.has(q))) await one(q);
    ahead.clear();
    for (let k = 0; k < 4; k++) await breathe();
    await gpuIdle(8000); await breathe(); await gpuIdle(2000); bootStep("graphics card caught up");
  }
}

export async function prepareStreet() {
  drawPace.on = false;                         // on show from here: the screen sets the pace
  if (!splitOpening()) return;
  const g = gen;
  try {
    await planStreet();
    phase = "street"; streetWork.on = true;
    most = Math.max(2, Math.min(6, Math.floor(cores / 2)));   // leave the page and the flood model their cores
    const t0 = performance.now(), waits = [];
    let turn = Promise.resolve(), markedRest = false;
    const finish = part => waits.push(Promise.all(pend[part]).then(() => (turn = turn.then(() => takeTurn(part, g)))));
    for (const part in pend) if (!queue.some(q => q.part === part)) finish(part);
    bootStep("street level: in the background");
    loadBark();                                // the trees' bark photograph, which otherwise comes in after the walker does
    while (queue.length && g === gen) {
      if (queue.every(parked)) {                 // only what the lite level leaves out: street level is ready as it is drawn there
        if (!markedRest) { markedRest = true; hurry = streetWork.on = false; world.setPrepareAt(null); markStreet("rest"); bootStep("street ready"); }
        await new Promise(r => setTimeout(r, 500));
        continue;
      }
      await spare();
      // Several a frame where they are quick (a shader already written for another pass), up to 5 ms' worth.
      for (const t1 = performance.now(); g === gen && queue.length && performance.now() - t1 < 5 && inflight.size < most;) {
        const q = queue.find(q => urgent.has(q.o.material) && queued.has(q.o.material) && q.part !== "mirror" && q.part !== "probe") || queue.find(q => !parked(q));
        if (!q) break;
        const { part } = q;
        await one(q);
        if (!queue.some(q => q.part === part)) finish(part);
      }
    }
    await Promise.all(waits);
    if (g !== gen) return;
    phase = "ready"; hurry = false; settledIn = true;
    world.setPrepareAt(null);
    markStreet("rest");
    boot.street = Math.round(performance.now() - t0);
    bootStep(markedRest ? "street: the rest, for a higher level" : "street ready");
    sumsAhead(g);
  } catch (e) {
    console.warn("street level:", e);
    if (g !== gen) return;
    for (const k in marks) partIn(k, g);
    markStreet("rest"); phase = "ready";
  } finally { if (g === gen) streetWork.on = false; }
}
async function sumsAhead(g) { for (const f of sums) { await spare(); if (g !== gen) return; try { f(); } catch (e) { console.warn("ahead of the walk:", e); } } }
// Each part is switched on by itself, with the graphics card caught up and at least half a second after the one before: the mirror, the walk water, the
// glass's reflections and the full facades coming on together held up one frame for a third of a second.
let lastPart = -Infinity;
async function takeTurn(part, g) {
  await gpuIdle(1000);
  const wait = lastPart + 500 - performance.now();
  if (g === gen && wait > 0) await new Promise(r => setTimeout(r, wait));
  partIn(part, g); lastPart = performance.now();
}
function partIn(part, g) {
  if (g !== gen) return;
  marks[part] = true;
  if (part === "facade") markStreet("facade");
  bootStep(`street: ${part}`);
}
const shown = o => { for (let p = o; p; p = p.parent) if (!p.visible) return false; return true; };
