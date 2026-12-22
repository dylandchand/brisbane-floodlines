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
import { renderer, scene, camera, controls, scenePass, pauseAuto, drawHold, drawPace, reflectionOutputs, splitOpening } from "../render/engine.js";
import { probeParts } from "../render/probe.js";
import { waterParts } from "../water/surface.js";
import { S } from "../sim/solver.js";
import { facadeMats } from "./city.js";
import * as world from "./index.js";
import { bootStep, boot } from "../render/boot.js";
import { breathe, drawable, leaves, exposeAll, compileOne, outputFrames, markStreet } from "./warmup.js";
import { walker } from "../camera/walk.js";
import { app } from "../ui/panels.js";
import { loading } from "../ui/loader.js";

// ---------- pipelines in flight ----------
const cores = navigator.hardwareConcurrency || 4;
const inflight = new Set();
let made = 0, hooked = false, divert = false, most = Infinity, calm = false, settledIn = false;
const known = ro => renderer._pipelines.get(ro).pipeline !== undefined;
// Once street level is in, the few large surfaces go back to being drawn only complete (a pause, as before, when the
// aerial photo is switched on, rather than a city without its ground for the seconds that takes).
const big = ro => ro.material === facadeMats.map || ro.material === facadeMats.full || ["ground", "water"].includes(ro.object?.name || ro.object?.parent?.name);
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
  const P = renderer._pipelines;
  P.updateForRender = ro => {
    // The sky's bake and the probe's blur (scenes of their own) are drawn once and kept, so they are drawn complete.
    if (ro.scene !== scene && !ro.object?.isQuadMesh) { P.getForRender(ro); return; }
    if (settledIn && big(ro)) { P.getForRender(ro); return; }
    // Next frame, unless it is the water: walking in changes its material, whose pipeline is ready (streetPart), and a flooded street
    // must not show dry while the queue is full.
    if (inflight.size >= most && !known(ro) && (ro.object?.name || ro.object?.parent?.name) !== "water") return;
    P.getForRender(ro, []);
  };
  // Shader texts written during a frame: BUILD ms' worth, the rest next frame (their objects are left out meanwhile).
  const N = renderer._nodes, direct = renderer._renderObjectDirect;
  // (_renderObjectDirect, not _handleObjectFunction: each nested render, a mirror or a shadow map, sets that back to this.)
  renderer._handleObjectFunction = renderer._renderObjectDirect = function (object, material, sc, cam, lights, group, clip, passId) {
    if (calm && sc === scene) {
      const ro = this._objects.get(object, material, sc, cam, lights, this._currentRenderContext, clip, passId);
      if (N.get(ro).nodeBuilderState === undefined && !N.nodeBuilderCache.has(ro.initialCacheKey)) {
        if (spent > BUILD) { left++; return; }
        const t0 = performance.now();
        direct.call(this, object, material, sc, cam, lights, group, clip, passId);
        spent += performance.now() - t0;
        return;
      }
    }
    return direct.call(this, object, material, sc, cam, lights, group, clip, passId);
  };
}
const BUILD = 6;
let spent = 0, left = 0;
export const prepState = () => ({ made, inflight: inflight.size, left, items: queue.length, phase, ...marks });

// ---------- the first view, under the loading stage ----------
let frames = null;
const culled = [], seen = new Set();
const draw = f => { const s = spent; f(); spent = s; };
function takeIn() {
  scene.traverse(o => { if (drawable(o) && !seen.has(o)) { seen.add(o); if (o.frustumCulled) { culled.push(o); o.frustumCulled = false; } } });
}
// Before the first step: the sky and its light, which every lit material's shader is written for. Without them the first
// ones were written, and compiled, twice.
export function beforeBuild() { if (splitOpening()) world.frame(); }
export function builtStep() {
  if (!splitOpening() || !drawHold.on) return;
  hook();
  frames ||= outputFrames();
  takeIn();                                  // everything the map shows, in view or not
  draw(frames[1]);
}
// The graphics card has done what it was given (the big textures, the frames above), or `ms` have passed: the first
// frame anyone sees shouldn't queue behind them.
export const gpuIdle = ms => Promise.race([renderer.backend.device?.queue.onSubmittedWorkDone(), new Promise(r => setTimeout(r, ms))]);
const FIRST = 112;                           // about how many pipelines the first view makes
export async function openFirst(progress) {
  hook(); pauseAuto(true);
  drawHold.on = drawPace.on = true;
  const t0 = performance.now(), tell = () => progress?.(Math.min(0.97, (made - inflight.size) / FIRST));
  try {
    frames ||= outputFrames();
    takeIn();
    // Every output drawn, then again once what it asked for has come back, until a round asks for nothing new.
    for (let m = -1; m !== made;) {
      m = made;
      for (const f of frames) { draw(f); tell(); await gpuIdle(3000); await breathe(); }
      while (inflight.size) { await Promise.race([Promise.race(inflight), breathe()]); tell(); }
    }
    await gpuIdle(1500);
  } finally { for (const o of culled) o.frustumCulled = true; culled.length = 0; drawHold.on = false; pauseAuto(false); }
  boot.warmFirst = Math.round(performance.now() - t0);
  bootStep("warm-up: done");
  progress?.(1);
}

// ---------- street level, while the map is in use ----------
let phase = "", queue = [], hurry = false, gen = 0;
const marks = { waterLite: false, water: false, mirror: false, probe: false, facade: false, near: false };
export const streetPart = k => !splitOpening() || marks[k];
export const preparing = () => phase === "street";
export const prepShare = () => (total ? 1 - queue.length / total : 0);
let total = 0;
world.rebuilds.addEventListener("before", () => { gen++; queue = []; for (const k in marks) marks[k] = false; settledIn = false; });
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

// What there is to prepare, listed (under the loading stage on the first load): the walk water and the full facades first, the
// longest to compile, then everything near the ground, then the same for the mirror and the probe, which reuse those
// shaders and only need their own bookkeeping.
let planned = -1;
export async function planStreet() {
  if (!splitOpening() || planned === gen) return;
  planned = gen; hook(); calm = true;
  const { mesh, mats, mirror, chunk } = waterParts(), pass = scenePass(), plan = [];
  const stand = (geo, mat, like) => {
    const w = new THREE.Mesh(geo, mat);
    Object.assign(w, { name: like.name, castShadow: like.castShadow, receiveShadow: like.receiveShadow, renderOrder: like.renderOrder, matrixAutoUpdate: false });
    w.matrix.copy(like.matrixWorld); w.matrixWorld.copy(like.matrixWorld);
    return w;
  };
  const add = (part, os, t) => { for (const o of os) plan.push({ part, o, t }); };
  const main = [pass.renderTarget, pass.getMRT(), camera], out = reflectionOutputs();
  const mirrorCam = mirror ? mirror.reflector.getVirtualCamera(camera) : null, pp = probeParts();
  const restore = exposeAll();
  let list;
  try { list = leaves(false); } finally { restore(); }
  const water = k => stand((chunk ?? mesh).geometry, mats[k], mesh);
  if (mesh && mats?.walkLite) add("waterLite", [water("walkLite")], main);   // first: an early walk starts on it (water/surface.js)
  if (mesh && mats?.walk) add("water", [water("walk")], main);
  if (facadeMats.full !== facadeMats.map) scene.traverse(o => { if (o.isMesh && !o.userData.block && o.material === facadeMats.map) add("facade", [stand(o.geometry, facadeMats.full, o)], main); });
  add("near", list.filter(o => !seen.has(o) || !shown(o)), main);
  if (mesh) add("near", ["walkLite", "depth"].filter(k => mats?.[k]).map(water), main);
  if (mirror) add("mirror", list, [mirror.reflector.getRenderTarget(mirrorCam), out, mirrorCam]);
  if (pp) for (const c of pp.cameras) add("probe", list, [pp.rt, out, c]);
  queue = plan; total = plan.length;
  // The kerb skin is built round where the visitor is looking (a few milliseconds a frame, as when walking).
  world.setPrepareAt({ x: controls.target.x, z: controls.target.z });
  // A few real frames, and the graphics card caught up with them, before the stage lifts: a card short of memory, or shared with
  // other programs, can be seconds behind here, and the map would open on a still picture.
  if (loading()) { for (let k = 0; k < 4; k++) await breathe(); await gpuIdle(8000); await breathe(); await gpuIdle(2000); bootStep("graphics card caught up"); }
}

export async function prepareStreet() {
  drawPace.on = false;                         // on show from here: the screen sets the pace
  if (!splitOpening()) return;
  const g = gen;
  try {
    await planStreet();
    phase = "street";
    most = Math.max(2, Math.min(6, Math.floor(cores / 2)));   // leave the page and the flood model their cores
    const t0 = performance.now(), pend = {}, waits = [];
    let turn = Promise.resolve();
    bootStep("street level: in the background");
    while (queue.length && g === gen) {
      await spare();
      // Several a frame where they are quick (a shader already written for another pass), up to 5 ms' worth.
      for (const t1 = performance.now(); g === gen && queue.length && performance.now() - t1 < 5 && inflight.size < most;) {
        const { part, o, t } = queue.shift();
        (pend[part] ||= []).push(...await item(o, ...t));
        if (!queue.some(q => q.part === part)) waits.push(Promise.all(pend[part]).then(() => (turn = turn.then(() => takeTurn(part, g)))));
      }
    }
    await Promise.all(waits);
    if (g !== gen) return;
    phase = "ready"; hurry = false; settledIn = true;
    world.setPrepareAt(null);
    markStreet("rest");
    boot.street = Math.round(performance.now() - t0);
    bootStep("street ready");
  } catch (e) {
    console.warn("street level:", e);
    if (g !== gen) return;
    for (const k in marks) partIn(k, g);
    markStreet("rest"); phase = "ready";
  }
}
// Each part is switched on by itself, with the graphics card caught up and half a second between: the mirror, the walk water, the
// glass's reflections and the full facades coming on together held up one frame for a third of a second.
async function takeTurn(part, g) {
  await gpuIdle(1000);
  partIn(part, g);
  if (g === gen) await new Promise(r => setTimeout(r, 500));
}
function partIn(part, g) {
  if (g !== gen) return;
  marks[part] = true;
  if (part === "facade") markStreet("facade");
  bootStep(`street: ${part}`);
}
const shown = o => { for (let p = o; p; p = p.parent) if (!p.visible) return false; return true; };
