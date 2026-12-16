// Render engine: WebGPU renderer (WebGL2 fallback), camera, orbit controls, post pipeline, frame timing.
// Knows nothing about floods; world, water and sky modules add themselves to `scene`.
import * as THREE from "three/webgpu";
import { pass, mrt, output, normalView, vec4, vec3, vec2, screenUV, mix, float, uniform, smoothstep, abs, dot, convertToTexture, renderOutput } from "three/tsl";
import { bloom } from "three/addons/tsl/display/BloomNode.js";
import { ao } from "three/addons/tsl/display/GTAONode.js";
import { gaussianBlur } from "three/addons/tsl/display/GaussianBlurNode.js";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";

export const params = new URLSearchParams(location.search);
// ?nowarm: no shader warm-up while loading and the old swap of the post output, to compare against (world/warmup.js)
export const NOWARM = params.has("nowarm");

export const scene = new THREE.Scene();
export const camera = new THREE.PerspectiveCamera(35, 1, 0.5, 20000);
export const MIRROR_SKIP = 1;          // a layer the main camera sees and the water's reflection pass doesn't
camera.layers.enable(MIRROR_SKIP);
// A layer for things drawn only from afar (far trees: world/trees.js), which the sun's sharp near map can leave out
// (render/sky.js). Every camera that draws the scene sees it (the mirror's is a clone of this one; the probe's set it).
export const FAR_LAYER = 2;
camera.layers.enable(FAR_LAYER);
export let renderer, controls, pipeline, quality;
// orbit: false while walking or flying the tour, so OrbitControls stops steering the camera.
// tilt: false while walking (no miniature effect at eye level).
export const view = { orbit: true, tilt: true };
// The visitor's choices (ui/settings.js stores them): quality "auto" | "high" | "medium" | "low", tilt-shift.
export const settings = { quality: "auto", tilt: true, photo: false, clock: true, weather: true, silt: false };   // clock: daylight follows a recording's time; weather: its sky and rain from the record; silt: brown floodwater on the map in flood
// The look of the frame, set by sky.js for the time of day: bloom (desktop tier only; strength and the linear
// brightness it starts at) and a grade after tone mapping (saturation, an S-curve's share, vignette).
export const look = { bloom: uniform(0), threshold: uniform(1), sat: uniform(1), contrast: uniform(0), vignette: uniform(0) };
const uAspect = uniform(1);

// Device tier, fixed at load: "high" on desktop, "low" on phones or when asked with ?quality=low. It decides
// what is built (shadow map size, props density, whether the scene pass has an AO pipeline at all). Within it,
// the render level (high / medium / low) can change at any time: pixel ratio, ambient occlusion, tilt-shift.
function pickQuality() {
  const q = params.get("quality");
  if (q === "low" || q === "high") return q;
  const phone = matchMedia("(pointer: coarse)").matches && Math.min(screen.width, screen.height) < 820;
  return phone ? "low" : "high";
}

export async function initEngine(container) {
  quality = pickQuality();
  renderer = new THREE.WebGPURenderer({ antialias: true, forceWebGL: params.has("webgl"), trackTimestamp: params.has("gputime") });   // ?gputime: GPU time per frame (renderer.resolveTimestampsAsync), for checking costs
  level = quality === "low" ? "medium" : "high";
  renderer.setPixelRatio(pixelRatioFor(level));
  // Khronos PBR Neutral keeps the diorama's colours true; AgX greyed them out.
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.toneMappingExposure = 1.0;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;   // soft filtering comes from shadow.radius
  await renderer.init();
  container.prepend(renderer.domElement);

  controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  controls.maxPolarAngle = Math.PI * 0.46;
  controls.minDistance = 25;
  controls.zoomToCursor = true;          // the wheel zooms toward what the pointer is on, as a web map does
  controls.screenSpacePanning = false;   // right-drag slides across the ground rather than up into the sky

  buildPipeline();

  new ResizeObserver(() => {
    const w = container.clientWidth, h = container.clientHeight;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    uAspect.value = w / Math.max(1, h);
  }).observe(container);
}

// One scene pass writing colour, view normals and an AO mask; GTAO reads depth + normals; AO darkens the image
// wherever the mask is 1. Thin see-through effects (rain) write 0 to the mask, because GTAO would read them as
// deep creases against the ground far behind and paint them dark.
// Outputs are built once and swapped as the level or tilt-shift changes:
//   ao / plain        with and without ambient occlusion
//   aoTilt / plainTilt  the same with tilt-shift: the top and bottom of the frame blurred, so the suburb
//                     reads as a miniature. Its strength (uTilt) rises with camera distance; it is off at
//                     street level, and the blur passes aren't run at all while it is off.
// Each output has a render pipeline of its own, all sharing the one scene pass. Swapping one pipeline's output
// node (needsUpdate) rebuilt the whole post graph's nodes every time the camera crossed the tilt-shift line
// (50–80 ms); switching between pipelines that are already built costs nothing (world/warmup.js builds both
// tilt variants while the first flood loads).
const uTilt = uniform(0);
const outputs = {}, pipes = {};
let level, outKey = "", scenePassNode = null;
export const scenePass = () => scenePassNode;

function tiltShift(src) {
  const sharp = convertToTexture(src);
  const blurred = gaussianBlur(sharp, vec2(1), 5, { resolutionScale: 0.5 });
  const band = smoothstep(0.12, 0.46, abs(screenUV.y.sub(0.5))).mul(uTilt);
  return mix(sharp, blurred, band);
}

// After tone mapping (so in display space): saturation, a share of a smooth S-curve for contrast, and a vignette.
function grade(node) {
  const c = renderOutput(node), rgb = c.rgb.clamp(0, 1);
  const sat = mix(vec3(dot(rgb, vec3(0.2126, 0.7152, 0.0722))), rgb, look.sat).clamp(0, 1);
  const curved = mix(sat, sat.mul(sat).mul(sat.mul(-2).add(3)), look.contrast);
  const d = screenUV.sub(0.5).mul(vec2(uAspect, 1)).length();
  return vec4(curved.mul(smoothstep(0.4, 1.05, d).mul(look.vignette).oneMinus()), c.a);
}

function pipelineFor(key) {
  if (!pipes[key]) {
    const p = pipes[key] = new THREE.RenderPipeline(renderer);
    p.outputColorTransform = false;                // grade() tone-maps and converts, then grades
    p.outputNode = outputs[key];
  }
  return pipes[key];
}
// The output pipelines this level can switch between (the warm-up draws each once).
export const outputPipelines = () => quality === "low" ? [pipes.plain] : [level === "low" ? "plain" : "ao"].flatMap(k => [k, k + "Tilt"]).map(pipelineFor);

function buildPipeline() {
  const scenePass = scenePassNode = pass(scene, camera);
  if (quality === "low") { outputs.plain = grade(scenePass); pipeline = pipelineFor("plain"); return; }   // phones
  scenePass.setMRT(mrt({ output, normal: normalView, aoMask: vec4(1) }));
  const color = scenePass.getTextureNode("output");
  // Bloom from the linear scene colour: lamps, lit windows and glints on the water glow at night.
  const glow = bloom(color, look.bloom, 0.55, look.threshold);
  const aoPass = ao(scenePass.getTextureNode("depth"), scenePass.getTextureNode("normal"), camera);
  aoPass.resolutionScale = 0.5;
  aoPass.radius.value = 1.2;
  aoPass.distanceExponent.value = 1.4;
  aoPass.scale.value = 1.1;
  const occl = mix(float(1), aoPass.getTextureNode().sample(screenUV).r, scenePass.getTextureNode("aoMask").r);
  const lit = vec4(color.rgb.mul(occl.mul(0.85).add(0.15)).add(glow.rgb), color.a);
  const plain = vec4(color.rgb.add(glow.rgb), color.a);
  outputs.ao = grade(lit);
  outputs.plain = grade(plain);
  outputs.aoTilt = grade(tiltShift(lit));
  outputs.plainTilt = grade(tiltShift(plain));
  chooseOutput(false);
}

function chooseOutput(tilt) {
  if (quality === "low") return;
  const key = (level === "low" ? "plain" : "ao") + (tilt ? "Tilt" : "");
  if (key === outKey) return;
  outKey = key;
  if (!NOWARM) { pipeline = pipelineFor(key); return; }
  pipeline = pipelineFor("plain");                 // ?nowarm: one pipeline whose output is swapped, as before 16 Dec 2026
  pipeline.outputNode = outputs[key];
  pipeline.needsUpdate = true;
}

function pixelRatioFor(l) {
  const cap = quality === "low" ? { high: 1.5, medium: 1.5, low: 1 }[l] : { high: 2, medium: 1.25, low: 1 }[l];
  return Math.min(cap, devicePixelRatio);
}

function applyLevel(l) {
  level = l;
  renderer.setPixelRatio(pixelRatioFor(l));
  outKey = ""; chooseOutput(uTilt.value > 0.01);
  settle = 0;
}

// "auto" starts at the device tier's best level and steps down while frames stay slow; a level picks it outright.
export function setQuality(q) {
  settings.quality = q;
  applyLevel(q === "auto" ? (quality === "low" ? "medium" : "high") : q);
}
export const renderLevel = () => level;

// Auto quality: after a settling period, judge 2-second windows of real frame time. Windows with a long
// stall (tab in the background, a breakpoint, a hitch while loading) or a hidden page don't count. Two slow
// windows in a row (under 40 fps) drop one level. It never steps back up by itself, so it can't oscillate.
let settle = 0, winT = 0, winN = 0, winStall = false, slow = 0, lastNow = 0;
function judgeFrame(now) {
  const real = lastNow ? (now - lastNow) / 1000 : 0;
  lastNow = now;
  if (settings.quality !== "auto" || level === "low" || document.hidden) { winT = winN = 0; return; }
  if ((settle += real) < 4) return;
  if (real > 0.25) winStall = true;
  winT += real; winN++;
  if (winT < 2) return;
  const fpsW = winN / winT, stalled = winStall;
  winT = winN = 0; winStall = false;
  if (stalled) return;
  slow = fpsW < 40 ? slow + 1 : 0;
  if (slow >= 2) { slow = 0; applyLevel(level === "high" ? "medium" : "low"); }
}

// Tilt-shift strength: fades in as the camera pulls back past street-block distances.
function updateTilt(dt) {
  const on = settings.tilt && view.tilt && level !== "low";
  const want = on ? THREE.MathUtils.smoothstep(camera.position.distanceTo(controls.target), 260, 720) * 0.9 : 0;
  uTilt.value += (want - uTilt.value) * Math.min(1, dt * 3);
  if (want === 0 && uTilt.value < 0.01) uTilt.value = 0;
  chooseOutput(uTilt.value > 0);
}

export const backendName = () => (renderer.backend.isWebGPUBackend ? "WebGPU" : "WebGL 2");

// Frame timing for the on-screen readout.
let frames = 0, acc = 0, fps = 0;
// How far the orbit target may wander from the tile's centre (world metres, set by world/index.js), so a pan
// or a zoom toward the cursor can't lose the city off screen.
export const bounds = { hx: Infinity, hz: Infinity };
// Called once a frame just before it is drawn (sky.js marks which shadow maps to redraw).
export const beforeRender = [];
// Called once a frame just after it is drawn (the glass's reflection probe draws a face).
export const afterRender = [];
const shift = new THREE.Vector3();
export function render(dt) {
  if (view.orbit) {
    controls.update(dt);   // dt keeps autoRotate (the tour's slow turn) independent of frame rate
    const t = controls.target;
    shift.set(THREE.MathUtils.clamp(t.x, -bounds.hx, bounds.hx) - t.x, 0, THREE.MathUtils.clamp(t.z, -bounds.hz, bounds.hz) - t.z);
    if (shift.x || shift.z) { t.add(shift); camera.position.add(shift); }   // slide back, keeping the view's angle
  }
  judgeFrame(performance.now());
  updateTilt(dt);
  // renderer.compileAsync (the shader warm-up, world/warmup.js) leaves the target and MRT it compiles for set on
  // the renderer while it waits between steps; a frame drawn then compiled the post quad against them (an invalid
  // pipeline). Draw from a clean state and hand its state back.
  const rt = renderer.getRenderTarget(), mrt0 = renderer.getMRT(), face = renderer.getActiveCubeFace(), mip = renderer.getActiveMipmapLevel();
  if (rt || mrt0) { renderer.setRenderTarget(null); renderer.setMRT(null); }
  for (const f of beforeRender) f();
  pipeline.render();
  for (const f of afterRender) f();
  if (rt || mrt0) { renderer.setRenderTarget(rt, face, mip); renderer.setMRT(mrt0); }
  frames++; acc += dt;
  if (acc >= 0.5) { fps = frames / acc; frames = 0; acc = 0; }
}
export const currentFps = () => fps;

const ray = new THREE.Raycaster(), ndc = new THREE.Vector2();
// The camera ray through a pointer event (a THREE.Ray, reused between calls).
export function pointerRay(e) {
  const r = renderer.domElement.getBoundingClientRect();
  ndc.set((e.clientX - r.left) / r.width * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
  ray.setFromCamera(ndc, camera);
  return ray.ray;
}
export function pick(e, objects) {
  const r = renderer.domElement.getBoundingClientRect();
  ndc.set((e.clientX - r.left) / r.width * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
  ray.setFromCamera(ndc, camera);
  return ray.intersectObjects(objects, false)[0] || null;
}
