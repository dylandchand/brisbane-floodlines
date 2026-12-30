// Building the shaders before they are drawn. three's renderer builds a material's shader the first time an object
// is drawn, in that frame, and the browser compiles it then: drawing the whole city for the first time froze the page
// for 11–20 s (Chrome and Firefox, 18 Dec 2026), and everything near the ground for another 10–20 s. While a shader
// compiles the browser draws nothing at all (in Firefox and WebGL its JavaScript stops too), so the work is done a
// couple of pipelines at a time, with a frame between, and in three parts:
//
//   warmFirst   before the first view, while the loading card and its still cover the page and nothing of the city is
//               drawn (engine.js drawHold): real frames of the opening view through each output, the objects coming in
//               a few at a time, new pipelines made asynchronously (drawAsync). The bar moves with them.
//   warmRest    after the first view (WebGPU only; on demand under WebGL): the near things (the kerb skin, leafy trees,
//               people, street furniture) built round a CBD street corner as walking there would, compiled one at a
//               time into the scene pass, the walk water's mirror and the glass's probe, then their shadow and post
//               passes drawn once (in a frame drawn over before it shows).
//   warmFacade  on demand, when the camera first comes near the ground or walking in: the full facade (the map view
//               draws the lite one meanwhile; world/city.js) and the walk water, the two largest shaders.
// Walking in waits for warmRest and warmFacade (ui/walkhud.js). Throughout, pipelines are made asynchronously, so an
// ordinary frame that meets one not ready leaves that object out rather than stopping. ?nowarm skips it all.
import * as THREE from "three/webgpu";
import { renderer, scene, camera, controls, scenePass, outputPipelines, beforeRender, NOWARM, pauseAuto, drawHold, render, params, reflectionOutputs } from "../render/engine.js";
import { setShadowFocus, nightBackground } from "../render/sky.js";
import { probeParts } from "../render/probe.js";
import { newFrame } from "../render/prof.js";
import { waterParts } from "../water/surface.js";
import { holdFar } from "./farview.js";
import { S } from "../sim/solver.js";
import { updatePeople } from "./people.js";
import { standAt } from "./kerb.js";
import { facadeMats } from "./city.js";
import * as world from "./index.js";
import { bootStep, boot } from "../render/boot.js";

let first = null, rest = null, restOK = false, restOn = false, facade = null, facadeOK = false, gen = 0;
export const restReady = () => restOK || NOWARM || S.scene !== "cbd";
export const facadeReady = () => facadeOK || NOWARM || S.scene !== "cbd";
// A new world (the sample suburb and back, a DEM) has new materials: street level is warmed again when next wanted.
// A warm-up still running for the old one finishes without marking the new one ready, and the next waits for it
// (two compiles at once trip over each other).
let stale = Promise.resolve();
world.rebuilds.addEventListener("before", () => {
  stale = Promise.all([rest, facade, stale]);
  gen++; rest = facade = null; restOK = facadeOK = false;
});
// The split opening (world/prepare.js) says when each part is in.
export function markStreet(part) { if (part === "facade") facadeOK = true; else restOK = true; }
export const streetReady = () => restReady() && facadeReady();
export const restRunning = () => restOn;
// Everything street level needs: walking in waits for it (ui/walkhud.js); coming near in the map view starts it.
export const warmStreet = progress => warmRest(f => progress?.(f * 0.6)).then(() => warmFacade(f => progress?.(0.6 + f * 0.4)));
export const stats = { first: 0, rest: 0, items: 0 };
const FIRST_PIPELINES = 130;   // about how many the first view makes (Chrome and Firefox, desktop, December 2026)

// A frame for the page to paint (the loading card) between compiles; a timer too, for a hidden page.
export const breathe = () => new Promise(r => { let k = false; const go = () => { if (!k) { k = true; r(); } }; requestAnimationFrame(() => setTimeout(go, 0)); setTimeout(go, 80); });

// Every object visible and drawn whatever the camera sees (lights keep their state: a light switched on changes
// every material's lighting and would compile variants that are never drawn).
export function exposeAll() {
  const saved = [];
  scene.traverse(o => {
    if (o.isLight || o.isCamera) return;
    saved.push(o, o.visible, o.frustumCulled);
    o.visible = true; o.frustumCulled = false;
  });
  return () => { for (let k = 0; k < saved.length; k += 3) { saved[k].visible = saved[k + 1]; saved[k].frustumCulled = saved[k + 2]; } };
}

// The drawable objects, one per shader (material, attribute layout, whether shadows fall on it): those the view draws as it is (shown:
// visible all the way up, anywhere round the camera), or all of them.
export const drawable = o => (o.isMesh || o.isLine || o.isPoints || o.isSprite) && o.material && o.geometry;
export function leaves(shown) {
  const out = [], seen = new Set();
  const walk = (o, vis) => {
    if (o.isLight || o.isCamera) return;
    vis = vis && o.visible;
    if (drawable(o) && (vis || !shown)) {
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      const key = mats.map(m => m.id).join(",") + "|" + Object.entries(o.geometry.attributes).map(([k, a]) => k + a.itemSize).join(",") + (o.isInstancedMesh ? "|i" : "") + (o.receiveShadow ? "|r" : "");
      if (!seen.has(key)) { seen.add(key); out.push(o); }
    }
    for (const c of o.children) walk(c, vis);
  };
  walk(scene, true);
  return out;
}

// The big shaders count for more on the bar (compile times relative to the rest, Chrome).
const weight = o => o.material === facadeMats.full && facadeMats.full !== facadeMats.map ? 14 : o.material === facadeMats.map ? 5
  : o.name === "ground" || o.name === "kerb skin" ? 4 : o.name === "water" ? 3 : 1;

// Compile one object (and its children) for a target; the caller's target and MRT are put back.
export async function compileOne(o, target, mrt, cam) {
  const rt = renderer.getRenderTarget(), m = renderer.getMRT(), f = renderer.getActiveCubeFace();
  const vis = o.visible, cull = o.frustumCulled;
  o.visible = true; o.frustumCulled = false;
  renderer.setRenderTarget(target);
  renderer.setMRT(mrt);
  let p;
  try { p = renderer.compileAsync(o, cam, scene); }
  finally { o.visible = vis; o.frustumCulled = cull; renderer.setRenderTarget(rt, f); renderer.setMRT(m); }
  try { await p; } finally { renderer.setRenderTarget(rt, f); renderer.setMRT(m); }
}

// Compile a list for each target, telling `progress` (from → to, by weight) after each, with a frame between; under
// the loading stage (covered) a frame every 50 ms instead, since its video and gauge play on by themselves.
async function compileList(list, targets, progress, from, to) {
  const total = list.reduce((s, o) => s + weight(o), 0) * targets.length || 1;
  let done = 0, last = performance.now();
  for (const [target, mrt, cam] of targets) for (const o of list) {
    o.updateWorldMatrix(true, false);
    // One at a time: two compileAsync calls in flight clear each other's state (three r187: "_precompilationState
    // is null"), tried 18 Dec 2026.
    try { await compileOne(o, target, mrt, cam); } catch (e) { console.warn("compile", o.name, e); }
    done += weight(o); stats.items++;
    progress?.(from + (to - from) * done / total);
    if (!covered || performance.now() - last > 50) { await breathe(); last = performance.now(); }
  }
}
// Street level warmed under the loading stage (ui/panels.js, desktop with WebGPU): nobody sees the city, so it isn't
// drawn meanwhile (drawHold) and the compiles run back to back (a frame every 50 ms). On a cached return visit, street
// level took 26 s paced one object a frame and about 18 s this way (Chrome, 18 Dec 2026).
let covered = false;
export function warmCovered(progress) {
  covered = true; drawHold.on = true;
  return warmStreet(progress).finally(() => { covered = false; drawHold.on = false; });
}

// Pipelines made asynchronously: a draw that meets a shader it hasn't used makes its pipeline there and then, and
// while the browser compiles it nothing is drawn (Chrome stopped for 6 s on the shadow maps' and post passes' 80
// pipelines, and for 15 s when a frame drew the walk water's mirror). While this is on (each warm-up, start to end) a
// draw only asks for the pipelines it lacks and leaves out what isn't ready; normal frames in between don't stall
// either, they just leave that object out for a frame or two. Pipelines.updateForRender is the hook three's draws use.
// A drawAsync pass asks for at most two new pipelines: Firefox compiles them one after another on its GPU thread and
// draws nothing meanwhile, so a frame asking for forty (a shadow map's) stopped the page for 7 s there.
let sink = null, asyncDepth = 0;
const PER_PASS = 2;
function asyncPipelines(on) {
  const P = renderer._pipelines;
  if (!P) return;
  if (on) {
    if (asyncDepth++ === 0) P.updateForRender = ro => {
      // Only the city's own objects and the post passes' quads: the sky's environment bake and the probe's blur
      // (PMREM, scenes of their own) are drawn once and kept, so one drawn without its sky would stay so.
      if (ro.scene !== scene && !ro.object?.isQuadMesh) { P.getForRender(ro); return; }
      if (sink && sink.length >= PER_PASS && P.get(ro).pipeline === undefined) return;   // next pass
      P.getForRender(ro, sink || []);
    };
  } else if (--asyncDepth === 0) delete P.updateForRender;
}
// Phones, from the first view on (ui/panels.js): every frame makes a new pipeline asynchronously and leaves that
// object out until it is ready, instead of stopping the page while it compiles. Street level isn't warmed ahead
// there, so things near the ground pop in a moment after they first come into view.
let always = false;
export function asyncAlways() { if (!always) { always = true; asyncPipelines(true); } }
// Draw `fn` until it asks for no new pipeline (each time after the last ones are in), then once more. progress
// hears how many pipelines it has made.
let made = 0;
async function drawAsync(fn, progress) {
  for (let pass = 0; pass < 400; pass++) {
    const promises = [];
    sink = promises; asyncPipelines(true);
    try { fn(); } finally { asyncPipelines(false); sink = null; }
    if (!promises.length) return;
    await Promise.all(promises.map(p => p.catch(() => {})));
    made += promises.length;
    progress?.(made);
    await breathe();
  }
  fn();
}

// One real frame of each output, for what compileAsync doesn't cover (the shadow maps' depth passes, the post passes,
// the night sky's background), as a list of draws, then `extra`. The caller draws the real frame over them in the
// same task, so none shows.
export function outputFrames(extra) {
  const frame = p => () => { newFrame(); for (const f of beforeRender) f(); p.render(); };
  const night = () => {
    const bg = [scene.background, scene.backgroundNode], n = nightBackground();
    scene.background = n.color; scene.backgroundNode = n.node;
    try { frame(outputPipelines()[0])(); } finally { [scene.background, scene.backgroundNode] = bg; }
  };
  return [night, ...outputPipelines().map(frame), ...(extra ? [extra] : [])];
}
const drawOutputs = extra => { for (const f of outputFrames(extra)) f(); };

// Before the first view; progress(0–1) as it goes.
export function warmFirst(progress) {
  if (NOWARM || !renderer || S.scene !== "cbd") { drawHold.on = false; return Promise.resolve(); }
  first ||= (async () => {
    const t0 = performance.now();
    pauseAuto(true); asyncPipelines(true);
    drawHold.on = true;                        // nothing of the city is drawn until its shaders are in
    try {
      await breathe();
      // Real frames of the view as it opens, each output in turn, a couple of new pipelines at a time (drawAsync):
      // the main pass's shaders, the shadow maps' and the post passes'. Not compileAsync, which built the main
      // pass's shaders without the shadow maps' state, so each was built again when first drawn (48 of 48 in Firefox).
      // Everything the map view shows is drawn whether in view or not, so turning the camera finds it ready.
      // The objects come in a few at a time, since building their shaders' graphs takes the page's own time too
      // (0.6 s for all of them at once in Chrome).
      const culled = [], shown = [];
      scene.traverse(o => { if (drawable(o) && o.frustumCulled) { culled.push(o); o.frustumCulled = false; } });
      scene.traverse(o => { if (drawable(o) && o.visible) shown.push(o); });
      for (const o of shown) o.visible = false;
      const m0 = made, frames = outputFrames(), tell = n => progress?.(Math.min(0.97, (n - m0) / FIRST_PIPELINES));
      try {
        for (let k = 0; k < shown.length; k += 4) {
          for (const o of shown.slice(k, k + 4)) o.visible = true;
          await drawAsync(frames[1], tell);
          await breathe();
        }
        for (const f of frames) { await drawAsync(f, tell); await breathe(); }
      } finally { for (const o of culled) o.frustumCulled = true; for (const o of shown) o.visible = true; }
      bootStep("warm-up: done");
      progress?.(1);
      await breathe();
    } finally { drawHold.on = false; pauseAuto(false); asyncPipelines(false); }
    stats.first = performance.now() - t0;
    boot.warmFirst = Math.round(stats.first);
  })().catch(e => console.warn("Shader warm-up:", e));
  return first;
}
export const warmedFirst = () => first || Promise.resolve();

// The kerb skin, leafy trees, street furniture and people round (x, z), as if walking there; the camera is put back.
function nearThings(x, z) {
  const cam = camera.position.clone(), tgt = controls.target.clone();
  camera.position.set(x, standAt(x, z) + 1.65, z); controls.target.set(x, standAt(x, z), z - 20);
  camera.lookAt(controls.target); camera.updateMatrixWorld();
  world.updateKerbView(true, true);
  updatePeople(1 / 60, true);
  camera.position.copy(cam); controls.target.copy(tgt); camera.lookAt(tgt); camera.updateMatrixWorld();
}

// After the first view: everything near the ground; progress(0–1) as it goes.
export function warmRest(progress) {
  if (restOK || NOWARM || !renderer || S.scene !== "cbd") return Promise.resolve();
  const g = gen;
  rest ||= (async () => {
    restOn = true;
    const t0 = performance.now();
    pauseAuto(true); asyncPipelines(true);
    try {
      await first; await stale;
      // 1. Near-only things round the signalised junction on Edward Street, built as if walking there, and stand-ins
      //    for shaders on no mesh yet: the full facade on the city's and the landmarks' geometry, the water's other
      //    materials on the drawn water chunk (a pipeline is keyed by the geometry it draws).
      const x = 167, z = -345;
      bootStep("street level: near things");
      nearThings(x, z);
      bootStep("street level: compiling");
      const extra = [];
      const stand = (geo, mat, like) => {
        const w = new THREE.Mesh(geo, mat);
        w.visible = false;                       // compiled one at a time (compileOne shows it); never drawn by a frame
        w.frustumCulled = false; w.name = like.name; w.castShadow = like.castShadow; w.receiveShadow = like.receiveShadow; w.renderOrder = like.renderOrder;
        extra.push(w);
      };
      const { mesh, mats, mirror, chunk } = waterParts(), waterOnly = [];
      if (mesh) for (const [k, m] of Object.entries(mats)) if (m !== mesh.material && !k.startsWith("walk")) { stand((chunk ?? mesh).geometry, m, mesh); waterOnly.push(extra[extra.length - 1]); }
      for (const w of extra) scene.add(w);
      const restore = exposeAll();
      let list;
      try { list = leaves(false); } finally { restore(); }
      // 2. Each into the scene pass, then the mirror and each face of the probe (the water as it is drawn there).
      const pass = scenePass(), mirrorCam = mirror ? mirror.reflector.getVirtualCamera(camera) : null, pp = probeParts();
      const others = [];
      if (mirror) others.push([mirror.reflector.getRenderTarget(mirrorCam), reflectionOutputs(), mirrorCam]);
      if (pp) for (const cam of pp.cameras) others.push([pp.rt, reflectionOutputs(), cam]);
      try {
        scene.updateMatrixWorld();
        for (const c of [camera, mirrorCam, ...(pp?.cameras || [])]) c?.updateMatrixWorld();
        await compileList(list, [[pass.renderTarget, pass.getMRT(), camera]], progress, 0, 0.6);
        await compileList(list.filter(o => !waterOnly.includes(o)), others, progress, 0.6, 0.92);
      } finally { for (const w of extra) scene.remove(w); }
      // 3. One frame of each output with everything showing (the shadow maps' and post passes' shaders for the near
      //    things, the probe's blur, the walk water and the full facade on the meshes themselves), then the real frame
      //    over them in the same task.
      await breathe();
      bootStep("street level: shadows and post");
      nearThings(x, z);
      if (pp) pp.rt.texture.needsPMREMUpdate = true;
      const m1 = made;
      await drawAsync(() => {
        const back = exposeAll();
        holdFar(true);
        try {
          setShadowFocus(x, z, 160);
          drawOutputs();
        } finally { holdFar(false); back(); setShadowFocus(null); }
        newFrame(); render(0);                   // the real frame, over them, in the same task
      }, n => progress?.(0.92 + 0.08 * Math.min(1, (n - m1) / 20)));
      progress?.(1);
      restOK = g === gen;
    } finally { restOn = false; pauseAuto(false); asyncPipelines(false); }
    stats.rest = performance.now() - t0;
    boot.warmRest = Math.round(stats.rest);
    bootStep("street level ready");
  })().catch(e => { restOK = g === gen; restOn = false; console.warn("Shader warm-up (street level):", e); });
  return rest;
}

// The full facade (rooms behind the glass, window reveals, wall grain), for the main pass only: reflections draw the
// lite one (world/city.js reflectLite). Its shader is the largest by far, and while Chrome compiles it (2–5 s) the
// page draws nothing; so it isn't done after entry but when the camera first comes near the ground, or walking in.
export function warmFacade(progress) {
  if (facadeReady() || !renderer) return Promise.resolve();
  const g = gen;
  facade ||= (async () => {
    const t0 = performance.now();
    restOn = true;
    pauseAuto(true); asyncPipelines(true);
    try {
      await rest; await stale;
      const full = facadeMats.full !== facadeMats.map ? facadeMats.full : null, users = [];
      if (full) scene.traverse(o => { if (o.isMesh && o.material === facadeMats.map) users.push(o); });
      const pass = scenePass();
      if (full) await compileList(users.map(o => { const w = new THREE.Mesh(o.geometry, full); w.matrixWorld.copy(o.matrixWorld); w.castShadow = o.castShadow; w.receiveShadow = o.receiveShadow; w.name = o.name; return w; }),
        [[pass.renderTarget, pass.getMRT(), camera]], progress, 0, 0.9);
      // Then drawn once with the full facade on and the walk water (with its mirror of the street, and the lite
      // level's) on the water's own chunks, round the Edward Street corner, then over with the real frame. The walk
      // water's shader is the next largest: Firefox took 14 s over it, drawing nothing meanwhile, so it waits for
      // street level too.
      const m2 = made, { mesh, mats } = waterParts(), outs = outputPipelines();
      nearThings(167, -345);
      await drawAsync(() => {
        const back = exposeAll();
        holdFar(true);
        try {
          setShadowFocus(167, -345, 160);
          if (full) {
            for (const o of users) o.material = full;
            try { newFrame(); for (const f of beforeRender) f(); outs[0].render(); }
            finally { for (const o of users) o.material = facadeMats.map; }
          }
          for (const [m, out] of [[mats?.walk, outs[0]], [mats?.walkLite, outs[outs.length - 1]]]) {
            if (!mesh || !m || mesh.material === m) continue;
            const w0 = mesh.material; mesh.material = m;
            try { newFrame(); for (const f of beforeRender) f(); out.render(); } finally { mesh.material = w0; }
          }
        } finally { holdFar(false); back(); setShadowFocus(null); }
        newFrame(); render(0);
      }, n => progress?.(0.9 + 0.1 * Math.min(1, (n - m2) / 12)));
      facadeOK = g === gen;
    } finally { restOn = false; pauseAuto(false); asyncPipelines(false); }
    boot.warmFacade = Math.round(performance.now() - t0);
    bootStep("full facade ready");
  })().catch(e => { facadeOK = g === gen; restOn = false; console.warn("Shader warm-up (facade):", e); });
  return facade;
}
if (params.has("bootfacade")) window.__warmFacade = warmFacade;   // render/boot.js times it
