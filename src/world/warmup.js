// Building every shader before it is needed. three's WebGPU renderer builds a material's TSL graph and compiles its
// render pipeline the first time an object is drawn, in that frame: a flight to a part of the tile not yet seen,
// or the first time people, close trees, street furniture or the walk water come near, froze the page for up to
// several seconds (16 Dec 2026: 6 s on the first flight down to Queen Street Mall).
//
// While the first flood loads, this draws nothing new on screen: it
//   1. builds the near-only things round a CBD street corner (kerb skin, leafy trees, people near and far,
//      traffic signals and signs), as walking there would, and stands the water's other materials (map, depth
//      map, walk with its mirror) beside the water mesh;
//   2. makes everything visible and switches off frustum culling for a moment, and asks the renderer to compile
//      the scene for each place it is drawn into: the main scene pass (with its MRT), the walk water's mirror and
//      the glass's reflection probe, each of its six faces (renderer.compileAsync, which builds the graphs and pipelines off the frame
//      and yields between them; the render lists are taken at the call, so everything is put back at once);
//   3. draws one real frame of each post-processing output (with and without tilt-shift) with everything still
//      visible, for what compileAsync doesn't cover: the shadow maps' depth passes, the post passes, the probe's
//      blur and the night sky's background (one more frame with it set);
//   4. puts everything back. The next frame rebuilds what is near the real camera.
// ?nowarm skips it, to compare. `warmed()` resolves when it is done (the loading card waits for it).
import * as THREE from "three/webgpu";
import { renderer, scene, camera, controls, scenePass, outputPipelines, beforeRender, NOWARM, pauseAuto } from "../render/engine.js";
import { setShadowFocus, nightBackground } from "../render/sky.js";
import { probeParts } from "../render/probe.js";
import { newFrame } from "../render/prof.js";
import { waterParts } from "../water/surface.js";
import { holdFar } from "./farview.js";
import { S } from "../sim/solver.js";
import { updatePeople } from "./people.js";
import { standAt } from "./kerb.js";
import * as world from "./index.js";

let done = Promise.resolve(), running = false;
export const warmed = () => done;
export const warming = () => running;
export const stats = { ms: 0, pipelines: 0, steps: [] };

const raf = () => new Promise(r => { let k = false; const go = () => { if (!k) { k = true; r(); } }; requestAnimationFrame(go); setTimeout(go, 50); });

// Every object visible and drawn whatever the camera sees (lights keep their state: a light switched on changes
// every material's lighting and would compile variants that are never drawn).
function exposeAll() {
  const saved = [];
  scene.traverse(o => {
    if (o.isLight || o.isCamera) return;
    saved.push(o, o.visible, o.frustumCulled);
    o.visible = true; o.frustumCulled = false;
  });
  return () => { for (let k = 0; k < saved.length; k += 3) { saved[k].visible = saved[k + 1]; saved[k].frustumCulled = saved[k + 2]; } };
}

// renderer.compileAsync into a given target: the render list is taken synchronously at the call, so the caller's
// state can be put back straight after; the returned promise settles when the pipelines are compiled.
function compileInto(target, mrt, cam, face = 0) {
  const rt = renderer.getRenderTarget(), m = renderer.getMRT(), f = renderer.getActiveCubeFace();
  renderer.setRenderTarget(target, face);
  renderer.setMRT(mrt);
  const p = renderer.compileAsync(scene, cam);
  renderer.setRenderTarget(rt, f);
  renderer.setMRT(m);
  // Each of its steps puts back the target and MRT it started with (this one's), so set the caller's again at the end.
  return p.finally(() => { renderer.setRenderTarget(rt, f); renderer.setMRT(m); });
}

// The kerb skin, leafy trees, street furniture and people round (x, z), as if walking there; the camera is put back.
function nearThings(x, z) {
  const cam = camera.position.clone(), tgt = controls.target.clone();
  camera.position.set(x, standAt(x, z) + 1.65, z); controls.target.set(x, standAt(x, z), z - 20);
  camera.lookAt(controls.target); camera.updateMatrixWorld();
  world.updateKerbView(true, true);
  updatePeople(1 / 60, true);
  camera.position.copy(cam); controls.target.copy(tgt); camera.lookAt(tgt); camera.updateMatrixWorld();
}

export function warmUp() {
  if (NOWARM || running || !renderer || S.scene !== "cbd") return done;
  running = true;
  pauseAuto(true);                               // its frames say nothing about the machine's speed
  done = run().catch(e => console.warn("Shader warm-up:", e)).finally(() => { running = false; pauseAuto(false); });
  return done;
}

async function run() {
  const t0 = performance.now(), p0 = renderer._pipelines?.caches?.size ?? 0;
  const step = name => stats.steps.push(`${name} ${(performance.now() - t0).toFixed(0)} ms`);
  await raf(); await raf();                    // the first frames set up the passes' targets

  // 1. Near-only things round the signalised junction on Edward Street, built as if walking there.
  const x = 167, z = -345;
  nearThings(x, z);
  const { mesh, mats, mirror, chunk } = waterParts(), extra = [];
  if (mesh) for (const m of Object.values(mats)) {
    if (m === mesh.material) continue;
    const w = new THREE.Mesh((chunk ?? mesh).geometry, m);   // the chunks' geometry: a pipeline is keyed by it
    w.frustumCulled = false; w.receiveShadow = mesh.receiveShadow; w.renderOrder = mesh.renderOrder;
    extra.push(w);
  }
  step("near things built");

  // 2. Compile for the main pass, the mirror and the probe, one at a time (compileAsync keeps its state on the
  //    renderer, so two at once trip over each other). Frames go on being drawn meanwhile: compileAsync leaves its
  //    target and MRT set on the renderer while it waits, so engine.js's render() draws from a clean state. The
  //    water's other materials go into the main pass only: the mirror and the probe draw the water as it is (the
  //    probe always with the map material).
  const pass = scenePass(), mirrorCam = mirror ? mirror.reflector.getVirtualCamera(camera) : null, pp = probeParts();
  const targets = [[pass.renderTarget, pass.getMRT(), camera, extra]];
  if (mirror) targets.push([mirror.reflector.getRenderTarget(mirrorCam), null, mirrorCam, []]);
  if (pp) for (const cam of pp.cameras) targets.push([pp.rt, null, cam, []]);
  for (const [rt, mrt, cam, add] of targets) {
    for (const w of add) scene.add(w);
    const restore = exposeAll();
    let job;
    try { scene.updateMatrixWorld(); cam.updateMatrixWorld(); job = compileInto(rt, mrt, cam); } finally { restore(); for (const w of add) scene.remove(w); }
    await job;
  }
  step("compiled");

  // 3. One real frame of each output with everything showing: the shadow maps' passes and the post passes. The
  //    near things again first: frames drawn meanwhile from the real camera put them away.
  await raf();
  nearThings(x, z);
  const restore = exposeAll();
  holdFar(true);                               // everything shown, the ground and water at full detail (farview.js)
  try {
    setShadowFocus(x, z, 160);                 // the near shadow map is drawn too
    if (pp) pp.rt.texture.needsPMREMUpdate = true;   // and the probe's blur (its PMREM materials), unused until walking
    // The first frame with the night sky's background (compileAsync leaves backgrounds out); then as it was.
    const bg = [scene.background, scene.backgroundNode], night = nightBackground();
    scene.background = night.color; scene.backgroundNode = night.node;
    try { newFrame(); for (const f of beforeRender) f(); outputPipelines()[0].render(); }
    finally { [scene.background, scene.backgroundNode] = bg; }
    for (const p of outputPipelines()) { newFrame(); for (const f of beforeRender) f(); p.render(); }
    // And one with the walk water on the chunks the scene draws: compiling it on a stand-in mesh left a build
    // for walking in (the chunks' render objects keyed differently).
    // The lite level's walk water likewise, through the lite output (the last), so switching to Lite mid-walk
    // builds nothing.
    const outs = outputPipelines();
    for (const [m, out] of [[mats.walk, outs[0]], [mats.walkLite, outs[outs.length - 1]]]) {
      if (!mesh || !m || mesh.material === m) continue;
      const m0 = mesh.material; mesh.material = m;
      try { newFrame(); for (const f of beforeRender) f(); out.render(); } finally { mesh.material = m0; }
    }
  } finally { holdFar(false); restore(); setShadowFocus(null); }
  step("drawn");
  await raf();
  stats.ms = performance.now() - t0;
  stats.pipelines = (renderer._pipelines?.caches?.size ?? 0) - p0;
  console.info(`Shader warm-up: ${stats.pipelines} pipelines in ${stats.ms.toFixed(0)} ms (${stats.steps.join(", ")})`);
}
