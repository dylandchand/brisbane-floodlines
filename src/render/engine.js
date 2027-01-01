// Render engine: WebGPU renderer (WebGL2 fallback), camera, orbit controls, post pipeline, frame timing.
// Knows nothing about floods; world, water and sky modules add themselves to `scene`.
import * as THREE from "three/webgpu";
import { pass, mrt, output, normalView, vec4, vec3, vec2, screenUV, screenSize, mix, float, uniform, smoothstep, step, abs, max, dot, convertToTexture, renderOutput, getViewPosition } from "three/tsl";
import { bloom } from "three/addons/tsl/display/BloomNode.js";
import { ao } from "three/addons/tsl/display/GTAONode.js";
import { occlusion } from "./gtao.js";
import { gaussianBlur } from "three/addons/tsl/display/GaussianBlurNode.js";
import { fxaa } from "three/addons/tsl/display/FXAANode.js";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { boot } from "./boot.js";
import { shareShaders, shareReflections, plainShadows } from "./shaders.js";

export const params = new URLSearchParams(location.search);
// The order solid things are drawn in (renderOrder), so that little is shaded and then painted over: street things, people, trees and
// the ground first (0, nearest first), the walls after what stands before them, the sky last. Up to 0.46 ms a frame less on Edward Street.
export const WALLS_AT = 0.5, SKY_AT = 0.9;
// ?nowarm: no shader warm-up while loading and the old swap of the post output, to compare against (world/warmup.js)
export const NOWARM = params.has("nowarm");
// ?opening=old: the opening as it was on 22 Dec 2026 (everything prepared under the loading stage, each shader compiled on
// its own), to compare with the new one: fewer shaders (render/shaders.js), compiled side by side, and street level
// prepared after the map opens (world/warmup.js).
// ?opening=new asks for it in a browser that doesn't get it by itself, ?opening=share for the fewer shaders alone.
const OPENING = params.get("opening");
export const OLD_OPENING = OPENING === "old";
// The split opening (world/prepare.js): the map first, street level while it is in use. Chrome and its relatives on WebGPU:
// they compile shaders off the page's back. Firefox stops drawing while it compiles one (with ?opening=new the map came after
// 30 s instead of 47, then froze for up to 5 s at a time) and Safari is untried, so there, as
// on WebGL 2 and phones, the opening goes as before. splitWanted is the same answer before the engine has started.
// (Also tried in Firefox: this order with street level still under the stage. No quicker, 49 s against 50: it compiles one shader
// after another, about 38 s of them, whatever the order.)
const CHROMIUM = navigator.userAgentData?.brands?.some(b => b.brand === "Chromium") ?? /Chrome\//.test(navigator.userAgent);
export const FIREFOX = /Firefox\//.test(navigator.userAgent);
export const splitWanted = () => (CHROMIUM || OPENING === "new") && OPENING !== "share" && "gpu" in navigator && !OLD_OPENING && !NOWARM && !FORCE_WEBGL && pickQuality() !== "low";
export const splitOpening = () => splitWanted() && renderer?.backend.isWebGPUBackend === true;
const BOOT_INFO = params.has("boot") && !params.has("prof");   // ?prof keeps renderer.info itself
// After iOS took the graphics away once (WebGPU device lost: an iPhone ran out of GPU time or memory), this tab
// reloads on WebGL 2 (see graphicsLost below).
const LOST_KEY = "flood-a-street:gpuLost";
const lostBefore = (() => { try { return sessionStorage.getItem(LOST_KEY) || ""; } catch { return ""; } })();
// iPhones and iPads (every browser there is Safari's WebKit) start on WebGL 2: on WebGPU Dylan's iPhone lost the device
// and its loading screen ran at 2–10 fps; on WebGL 2 the loading screen ran at 60 and the map moved (19 Dec 2026).
// ?webgpu tries WebGPU there anyway.
const IOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
export const FORCE_WEBGL = params.has("webgl") || !!lostBefore || (IOS && !params.has("webgpu"));

export const scene = new THREE.Scene();
export const camera = new THREE.PerspectiveCamera(35, 1, 0.5, 20000);
// A layer the main camera sees and the water's mirror doesn't, nor the glass's probe. What lies flat and faces up belongs on it: the mirror
// looks from under the water's level, so it only ever sees such a thing's back, which isn't drawn, yet each cost a shader of its own (0.2 to
// 0.7 s) before street level was in.
export const MIRROR_SKIP = 1;
camera.layers.enable(MIRROR_SKIP);
// A layer for things drawn only from afar (far trees: world/trees.js), which the sun's sharp near map can leave out
// (render/sky.js). Every camera that draws the scene sees it (the mirror's is a clone of this one; the probe's set it).
export const FAR_LAYER = 2;
camera.layers.enable(FAR_LAYER);
export const OWN_LAYER = 3;            // only the sun's sharp map sees it: the walker's own shadow (world/ownshadow.js)
export let renderer, controls, pipeline, quality;
// orbit: false while walking or flying the tour, so OrbitControls stops steering the camera.
// tilt: false while walking (no miniature effect at eye level).
export const view = { orbit: true, tilt: true, story: false };   // story: the flood story is running (no tilt-shift)
// The visitor's choices (ui/settings.js stores them): quality "auto" | "high" | "medium" | "low" | "lite", tilt-shift.
export const settings = { quality: "auto", tilt: true, photo: false, clock: true, weather: true, silt: false };   // clock: daylight follows a recording's time; weather: its sky and rain from the record; silt: brown floodwater on the map in flood
// The look of the frame, set by sky.js for the time of day: bloom (desktop tier only; strength and the linear
// brightness it starts at) and a grade after tone mapping (saturation, highlights held, an S-curve's share, vignette).
export const look = { bloom: uniform(0), threshold: uniform(1), sat: uniform(1), contrast: uniform(0), vignette: uniform(0), warm: uniform(0), hold: uniform(0) };
const uAspect = uniform(1);

// Device tier, fixed at load: "high" on desktop, "low" on phones or when asked with ?quality=low. It decides
// what is built (shadow map size, props density, whether the scene pass has an AO pipeline at all). Within it,
// the render level can change at any time, from the best to the cheapest:
//   high, medium  ambient occlusion, bloom and tilt-shift; pixel ratio up to 2 or 1.25
//   low           no ambient occlusion or tilt-shift; pixel ratio 1
//   lite          also no bloom; and the scene sheds what costs most near the camera: the fine shadow map
//                 (sky.js), the glass's reflection probe (probe.js), the water's mirror (surface.js), leaf cards
//                 (trees.js), grass tufts (lawnedge.js), and most people and moving cars (people.js, traffic.js).
//                 Those modules ask isLite() each frame, so it switches without a reload.
// The low tier (phones) builds the cheap versions of all of that whatever the level, and auto starts it at medium.
export const LEVELS = ["high", "medium", "low", "lite"];
// Also read before initEngine (ui/loader.js: whether street level is prepared during the first load).
// WebGL 2 draws at the light tier on computers too (22 Dec 2026): its shaders are compiled one after another, and the full
// tier's took 49-90 s before the map showed and 72 s more before the first walk; the light tier's take about 14, and walking
// starts at once. ?quality=high asks for the full tier there.
let webgpu = "gpu" in navigator;                   // false once a browser that has it turns out to have no graphics card for it
export function pickQuality() {
  const q = params.get("quality");
  if (q === "low" || q === "high") return q;
  const phone = matchMedia("(pointer: coarse)").matches && Math.min(screen.width, screen.height) < 820;
  return phone || FORCE_WEBGL || !webgpu ? "low" : "high";
}

export async function initEngine(container) {
  if (!FORCE_WEBGL && webgpu) webgpu = !!await navigator.gpu.requestAdapter({ featureLevel: "compatibility" }).catch(() => null);   // as three asks
  quality = pickQuality();
  // Timestamp queries are asked for so the load-time benchmark (render/gpubench.js) can time the GPU where the
  // device has them; they are switched off again after init and on only while it measures, or always with
  // ?gputime (GPU time per frame from renderer.resolveTimestampsAsync, for checking costs).
  // Phones: no multisampling (on an iPhone 15 Pro Max it cost a quarter of the frame, `?costs`, 19 Dec 2026); FXAA in
  // the output pass smooths the edges instead (buildPipeline).
  renderer = new THREE.WebGPURenderer({ antialias: quality !== "low", forceWebGL: FORCE_WEBGL, trackTimestamp: true });
  // Phones start at low (pixel ratio 1) and auto climbs to medium after a minute at 55 fps or more; starting at
  // medium (1.5) meant half a minute or more of slow frames on an iPhone before auto stepped down.
  level = quality === "low" ? "low" : "high";
  if (quality === "low") picked = "low";
  boot.level = level;
  renderer.setPixelRatio(pixelRatioFor(level));
  // Khronos PBR Neutral keeps the diorama's colours true; AgX greyed them out.
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.toneMappingExposure = 1.0;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;   // soft filtering comes from shadow.radius
  await renderer.init();
  if (BOOT_INFO) renderer.info.autoReset = false;  // ?boot counts draws over every pass of a frame (see render)
  renderer.onDeviceLost = info => { renderer._onDeviceLost(info); graphicsLost(info); };
  canTime = renderer.backend.isWebGPUBackend && renderer.backend.trackTimestamp === true;
  if (!params.has("gputime")) renderer.backend.trackTimestamp = false;
  container.prepend(renderer.domElement);

  controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.maxPolarAngle = Math.PI * 0.46;
  controls.minDistance = 25;
  controls.zoomToCursor = true;          // the wheel zooms toward what the pointer is on, as a web map does
  controls.screenSpacePanning = false;   // right-drag slides across the ground rather than up into the sky
  // The wheel's notches are saved up and handed over a share a frame (glide, below): three's own handler zooms a whole notch at once.
  renderer.domElement.removeEventListener("wheel", controls._onMouseWheel);
  renderer.domElement.addEventListener("wheel", e => {
    if (!controls.enabled || !controls.enableZoom || controls.state !== -1) return;
    e.preventDefault();
    controls.dispatchEvent({ type: "start" }); controls.dispatchEvent({ type: "end" });   // (a scroll takes the camera from the story, as a drag does)
    wheel.x = e.clientX; wheel.y = e.clientY;
    wheel.left += controls._customWheelEvent(e).deltaY * 0.01 * controls.zoomSpeed * -Math.log(0.95);
  }, { passive: false });

  // Not on phones: they have no mirror or probe to share with, and opened a second or two later with it (three pairs of runs).
  // Chrome's family and Firefox (47 and 50 s to open against 61 and 75, 22 Dec 2026); Safari hasn't been tried with it.
  const share = !OLD_OPENING && (CHROMIUM || FIREFOX || OPENING === "new" || OPENING === "share") && renderer.backend.isWebGPUBackend && quality !== "low";
  if (share) shareShaders(renderer);
  if (!params.has("fullshadows")) plainShadows(renderer);
  buildPipeline();
  if (share) reflMRT = shareReflections(renderer, scene, scenePass);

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
//                     reads as a miniature. Its strength (uTilt: how far toward the blur, and how wide the
//                     blur, both uniforms) is set by the camera's distance (updateTilt); it is off at street
//                     level, and the blur passes aren't run at all while it is off.
// Each output has a render pipeline of its own, all sharing the one scene pass. Swapping one pipeline's output
// node (needsUpdate) rebuilt the whole post graph's nodes every time the camera crossed the tilt-shift line
// (50–80 ms); switching between pipelines that are already built costs nothing (world/warmup.js builds both
// tilt variants while the first flood loads).
const uTilt = uniform(0), uTiltR = uniform(1);
const outputs = {}, pipes = {};
let level, outKey = "", scenePassNode = null;
export const scenePass = () => scenePassNode;
// The outputs the mirror and the probe are drawn with (render/shaders.js), for the warm-up's compiles; null: plain colour.
let reflMRT = null;
export const reflectionOutputs = () => reflMRT?.() ?? null;

// The sharp band is the middle 40% of the frame (it was 24%), the blur rising softly over the rest and reaching
// about 0.8 of uTilt at the very edges (it was all of it from 4% in); the top, where the skyline and the far bank
// are, takes 0.7 of what the bottom does (the foreground is what sells the miniature). The blur's width follows
// the strength (uTiltR), so a faint effect is also a narrow one, not a ghost of a wide blur over a sharp picture.
function tiltShift(src) {
  const sharp = convertToTexture(src);
  const blurred = gaussianBlur(sharp, vec2(uTiltR), 5, { resolutionScale: 0.5 });
  const off = screenUV.y.sub(0.5), side = mix(float(1), float(TILT_TOP), step(off, 0));   // screenUV.y is 0 at the top
  const band = smoothstep(0.2, 0.62, abs(off)).mul(side).mul(uTilt);
  return mix(sharp, blurred, band);
}
const TILT_TOP = 0.7;

// After tone mapping (so in display space): saturation, a share of a smooth S-curve for contrast, and a vignette.
function grade(node) {
  const c = renderOutput(node), rgb = c.rgb.clamp(0, 1);
  // White balance first: look.warm > 0 warms (more red, less blue), as under an overcast sky.
  const wb = rgb.mul(vec3(look.warm.mul(0.55).add(1), look.warm.mul(0.12).add(1), look.warm.mul(-0.6).add(1))).clamp(0, 1);
  const sat = mix(vec3(dot(wb, vec3(0.2126, 0.7152, 0.0722))), wb, look.sat).clamp(0, 1);
  // look.hold: highlights held back, as a photographer exposes for pale stone in full sun. Bright tones (paving, pale walls)
  // come down by about that much, middle tones and white itself stay, so the steps between the brightest open up.
  const lum = dot(sat, vec3(0.2126, 0.7152, 0.0722)).toVar(), dip = smoothstep(0.5, 0.8, lum).mul(smoothstep(0.84, 1, lum).oneMinus()).mul(look.hold);
  const held = sat.mul(lum.sub(dip).div(max(lum, 1e-3)));
  const curved = mix(held, held.mul(held).mul(held.mul(-2).add(3)), look.contrast);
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
// All of them, so a level picked later (auto, the benchmark, Settings) doesn't build one while it is drawn.
export const outputPipelines = () => quality === "low" ? [pipes.plain] : ["ao", "aoTilt", "plain", "plainTilt", "lite"].map(pipelineFor);
const outputFor = (l, tilt) => quality === "low" ? "plain" : l === "lite" ? "lite" : (l === "low" ? "plain" : "ao") + (tilt ? "Tilt" : "");

// Ambient occlusion only over the tile (bounds, plus up to 300 m): kilometres out GTAO misread the plinth's floor (a
// huge flat plane at a grazing angle), darkened it to a dark grey and drew a hard line across the screen where it gave
// up. Fading it by view depth instead drew its own line across everything at that depth, so it fades by where the
// pixel is in the world. ?aoall keeps it everywhere, to compare.
const uAoBox = uniform(new THREE.Vector2(1e9, 1e9));   // set in render() from bounds
function onTile(scenePass) {
  // The scene camera's own matrices (in a post pass cameraProjectionMatrixInverse is the full-screen quad's).
  const v = getViewPosition(screenUV, scenePass.getTextureNode("depth").sample(screenUV).r, uniform(camera.projectionMatrixInverse));
  const w = uniform(camera.matrixWorld).mul(vec4(v, 1)).xyz;
  return smoothstep(0, 300, max(abs(w.x).sub(uAoBox.x), abs(w.z).sub(uAoBox.y))).oneMinus();
}
function buildPipeline() {
  const scenePass = scenePassNode = pass(scene, camera);
  if (quality === "low") { outputs.plain = params.has("nofxaa") ? grade(scenePass) : fxaa(grade(scenePass)); pipeline = pipelineFor("plain"); return; }   // phones
  scenePass.setMRT(mrt({ output, normal: normalView, aoMask: vec4(1) }));
  const color = scenePass.getTextureNode("output");
  // Bloom from the linear scene colour: lamps, lit windows and glints on the water glow at night.
  const glow = bloom(color, look.bloom, 0.55, look.threshold);
  // (gtao.js: the same picture for less, on WebGPU. On WebGL 2 it came out too light, so three's own stays there.)
  const aoPass = (params.has("aores") || !renderer.backend.isWebGPUBackend ? ao : occlusion)(scenePass.getTextureNode("depth"), scenePass.getTextureNode("normal"), camera);
  // Full resolution: at half (0.5) three r187's GTAO came out grainy over the lower half of a tilted view, with a hard
  // edge across the middle of the screen; denoising softened the grain but kept the edge. ?aores=0.5 to compare.
  aoPass.resolutionScale = Math.min(1, Math.max(0.25, +params.get("aores") || 1));
  aoPass.radius.value = 1.2;
  aoPass.distanceExponent.value = 1.4;
  aoPass.scale.value = 1.1;
  // Its samples are turned a different way at each pixel of a 5 x 5 tile, which showed as a halo of dots round posts and feet: close
  // to, take the mean of the 4 x 4 pixels round (four filtered reads). Only within 30 m, so roofs don't darken the sky behind them.
  const aoAt = (x, y) => aoPass.getTextureNode().sample(screenUV.add(vec2(x, y).div(screenSize))).r;
  const occl0 = mix(aoAt(-1.5, -1.5).add(aoAt(0.5, -1.5)).add(aoAt(-1.5, 0.5)).add(aoAt(0.5, 0.5)).mul(0.25), aoPass.getTextureNode().sample(screenUV).r, params.has("rawao") ? float(1) : smoothstep(20, 30, scenePass.getViewZNode().negate()));
  const occl = mix(float(1), occl0, scenePass.getTextureNode("aoMask").r.mul(onTile(scenePass)));
  const lit = vec4(color.rgb.mul(occl.mul(0.85).add(0.15)).add(glow.rgb), color.a);
  const plain = vec4(color.rgb.add(glow.rgb), color.a);
  outputs.ao = grade(lit);
  outputs.plain = grade(plain);
  outputs.aoTilt = grade(tiltShift(lit));
  outputs.plainTilt = grade(tiltShift(plain));
  outputs.lite = grade(color);                     // lite: no ambient occlusion, bloom or tilt-shift
  chooseOutput(false);
}

function chooseOutput(tilt) {
  if (quality === "low") return;
  const key = outputFor(level, tilt);
  if (key === outKey) return;
  outKey = key;
  if (!NOWARM) { pipeline = pipelineFor(key); return; }
  pipeline = pipelineFor("plain");                 // ?nowarm: one pipeline whose output is swapped, as before 16 Dec 2026
  pipeline.outputNode = outputs[key];
  pipeline.needsUpdate = true;
}

function pixelRatioFor(l) {
  const pr = +params.get("pr");                    // ?pr=1.5: a fixed pixel ratio, to see what sharpness costs on a device
  if (pr > 0) return Math.min(3, Math.max(0.5, pr));
  const cap = quality === "low" ? { high: 1.5, medium: 1.5, low: 1, lite: 1 }[l] : { high: 2, medium: 1.25, low: 1, lite: 1 }[l];
  return Math.min(cap, devicePixelRatio);
}

function applyLevel(l) {
  level = l; boot.level = l;
  renderer.setPixelRatio(pixelRatioFor(l));
  outKey = ""; chooseOutput(uTilt.value > 0.01);
  resetJudge();
}
export const isLite = () => level === "lite";
// The best level auto may use on this device tier (phones: medium).
const best = () => quality === "low" ? "medium" : "high";
const rank = l => LEVELS.indexOf(l);

// "auto" starts at the level the load-time benchmark picked (render/gpubench.js; the tier's best until it has run)
// and moves from there as frames go; a level picks it outright.
export function setQuality(q) {
  settings.quality = q; trial = null;
  applyLevel(q === "auto" ? (picked && rank(picked) >= rank(best()) ? picked : best()) : q);
}
export const renderLevel = () => level;
// The benchmark's pick: applied if the visitor is on auto.
let picked = null;
export function startLevel(l) {
  picked = l;
  if (settings.quality === "auto") applyLevel(rank(l) < rank(best()) ? best() : l);
}
// The benchmark draws frames of its own at each level it tries (without the auto judge, which it pauses).
export function benchLevel(l) { level = l; renderer.setPixelRatio(pixelRatioFor(l)); outKey = ""; chooseOutput(false); }
export function benchFrame() { for (const f of beforeRender) f(); pipeline.render(); for (const f of afterRender) f(); }
// Big image textures sent to the GPU ahead of their first draw, one per call. The first frame of the 3D view used to
// upload the street layout and land cover maps (17 MB each, with their mipmaps) and create the shadow maps all at
// once, which held the browser's GPU process for 0.44 s here and froze the loading video for as long (on a phone, for
// longer). Textures queued here go up one at a time between the city's building steps (ui/panels.js), each a short
// pause of its own. A texture still queued when the 3D view first draws simply goes up then, as before.
const early = [];
export function uploadEarly(t) { if (t && !early.includes(t)) early.push(t); }
export function uploadNext() {
  const t = early.shift();
  if (!t || !renderer) return false;
  try { renderer.initTexture(t); } catch (e) { console.warn("early upload failed:", e?.message || e); }
  return true;
}

export let canTime = false;                        // timestamp queries on this device (WebGPU with the feature)

// Auto quality: judge windows of real frame time. Nothing counts while the page is hidden, while the shader warm-up or the
// benchmark runs (pauseAuto), for 4 s after the page is shown, or in a window with a long stall (over 0.25 s: a background tab,
// a breakpoint, a hitch while loading), unless every window has one: a page that slow needs the change most.
//   Down: two windows in a row under 40 fps. How slow says how far: under 28 fps two levels at once, under 16 fps straight to
//       lite, instead of a level every 24 s (which took over a minute to settle, each step a visible change).
//   First minute: windows of 1 s, 3 s after opening; afterwards 2 s, and 20 s pass after any change before the next is judged.
//   Up: a minute of windows all at 55 fps or more (most screens show 60) lifts one level. A level that is left
//       for being slow within two minutes of being reached needs twice as long the next time (up to 16 minutes),
//       so a machine on the edge between two levels settles instead of flipping between them.
//   Busy: a window in which the frame loop's own script took over 60% of the time is held up by the page's script, which the
//       pixels a level saves don't help. Only lite sheds script (the near shadow map, the mirror, the probe, most people and
//       cars), so a page held up that way under 30 fps tries lite, once: if that isn't a fifth faster it goes back, and busy windows
//       count neither way from then on. (On a fast desktop Watch it rise ran at 32-41 fps at every level, high to lite alike,
//       so auto stepped down three times in two minutes and took ten to climb back.)
const HOLD = 20, UP = 60, UP_FPS = 55, DOWN_FPS = 40, BUSY = 0.6, BUSY_FPS = 30, EARLY = 60;
let settle = 0, settleFor = 4, winT = 0, winN = 0, winStall = false, winBusy = 0, slow = 0, slowest = 0, stalls = 0, good = 0, lastNow = 0, paused = 0;
// At lite because the page's own script was slow, at the benchmark (gpubench.js) or in the first minute. Other programs, or street
// level being prepared, can slow it for a moment on a fast machine, so 8 good seconds with script to spare take it straight back to
// the best level, once: a fast PC that had one bad second then drew lite at 95 fps for over a minute.
let hasty = false, returned = false;
export const streetWork = { on: false };           // world/prepare.js: street level is being prepared
export const startedForScript = () => { hasty = true; };
let upAt = -1e9, upTo = null, shownAt = 0, trial = null, scriptBound = false;
const upNeed = {};                                 // seconds of headroom needed to step up to a level
const autoLog = boot.levels = [];                                // the last level changes: [s since load, from, to, fps, busy share]
export const autoState = () => ({ level, settle: +settle.toFixed(1), settleFor, slow, good: +good.toFixed(1), need: { ...upNeed }, paused: paused > 0, picked, trial, scriptBound, log: autoLog.slice() });
export function pauseAuto(on) { paused = Math.max(0, paused + (on ? 1 : -1)); resetJudge(); }
// The city is on show from now (main.js, when the loading stage lifts): the first minute is judged quickly.
// (Not on the phone tier, which keeps its pace and its look.)
export function judgeFrom() { if (quality === "low") return; shownAt = performance.now(); resetJudge(3); }
const firstMinute = () => shownAt && performance.now() - shownAt < EARLY * 1000;
function resetJudge(hold = firstMinute() ? 3 : HOLD) { settle = 0; settleFor = hold; winT = winN = 0; winStall = false; winBusy = 0; slow = stalls = 0; good = 0; }
// main.js, once a frame: the ms its frame loop took (render() included: three's own script per frame).
export function frameWork(ms) { if (winN) winBusy += ms; }
function logLevel(t, to, fps, busy) { autoLog.push([Math.round(t), level, to, +fps.toFixed(1), +busy.toFixed(2)]); if (autoLog.length > 20) autoLog.shift(); }
function judgeFrame(now) {
  const real = lastNow ? (now - lastNow) / 1000 : 0;
  lastNow = now;
  if (document.hidden) { if (settle > 0 || winN) resetJudge(4); return; }
  if (settings.quality !== "auto" || paused) { winT = winN = 0; return; }
  if ((settle += real) < settleFor) return;
  if (real > 0.25) winStall = true;
  winT += real; winN++;
  if (winT < (firstMinute() ? 1 : 2)) return;
  const fpsW = winN / winT, stalled = winStall, span = winT, t = now / 1000, busy = winBusy / 1000 / winT, bound = busy > BUSY, own = winBusy / winN;
  winT = winN = 0; winStall = false; winBusy = 0;
  if (stalled) { if (++stalls < 3) return; } else stalls = 0;
  if (trial) {                                       // lite, tried for a page held up by its script: keep it or go back
    const { from, fps } = trial;
    trial.sum = (trial.sum || 0) + fpsW; if ((trial.n = (trial.n || 0) + 1) < 2) return;
    const got = trial.sum / 2; trial = null;
    if (got > fps * 1.2 || got >= DOWN_FPS) { hasty = !returned && firstMinute(); return; }
    scriptBound = true; logLevel(t, from, got, busy); applyLevel(from);
    return;
  }
  const r = rank(level), last = LEVELS.length - 1;
  if (bound && streetWork.on) return;                // the script is street level being prepared: over in seconds
  if (bound && fpsW < UP_FPS && (scriptBound || fpsW >= BUSY_FPS || r === last)) return;
  slowest = slow ? Math.max(slowest, fpsW) : fpsW;   // the better of the two windows decides how far
  slow = fpsW < DOWN_FPS ? slow + 1 : 0;
  if (slow >= 2 && r < last) {
    if (upTo === level && t - upAt < 120) upNeed[level] = Math.min(960, (upNeed[level] || UP) * 2);   // reached, then too slow
    upTo = null;
    const to = LEVELS[bound || slowest < 16 ? last : Math.min(last, r + (slowest < 28 ? 2 : 1))];
    logLevel(t, to, fpsW, busy);
    if (bound) trial = { from: level, fps: slowest };
    applyLevel(to);
    return;
  }
  good = fpsW >= UP_FPS ? good + span : 0;
  if (hasty && good >= 8 && own < 10) {              // it was a busy moment (ms a frame: at 190 fps, 5 ms is all the time there is)
    hasty = false; returned = true;
    if (r > rank(best())) { logLevel(t, best(), fpsW, busy); applyLevel(best()); return; }
  }
  const up = LEVELS[r - 1];
  if (up && rank(up) >= rank(best()) && good >= (upNeed[up] || UP)) {
    upAt = t; upTo = up;
    logLevel(t, up, fpsW, busy);
    applyLevel(up);
  }
}

// Tilt-shift strength by the camera's distance from what it looks at: none at street-block distances (under
// 260 m), strongest from 550 to 900 m (a few blocks, where the city reads as a model on a table), then lighter
// as the camera pulls back, to a third of that by 3 km: in the wide views it only hid the skyline and South Bank.
// At the opening view (about 1.85 km) it is a little over half. (It was 0.9 from 720 m out, at any distance.)
// ?tilt=0.5 scales it (0 off), to compare strengths.
const TILT_MAX = 0.75, TILT_SCALE = params.has("tilt") ? +params.get("tilt") : 1;
export function tiltFor(d) {
  const ss = THREE.MathUtils.smoothstep;
  return TILT_MAX * TILT_SCALE * ss(d, 260, 550) * (1 - 0.68 * ss(d, 900, 3000));
}
function updateTilt(dt) {
  const on = settings.tilt && view.tilt && !view.story && level !== "low" && level !== "lite";
  const want = on ? tiltFor(camera.position.distanceTo(controls.target)) : 0;
  uTilt.value += (want - uTilt.value) * Math.min(1, dt * 3);
  if (want === 0 && uTilt.value < 0.01) uTilt.value = 0;
  uTiltR.value = 0.4 + 0.8 * uTilt.value;          // the blur's width (1 was the old, at 0.9 strength)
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
// How closely the map follows the hand: a drag, and the wheel's zoom, close all but a third of the way in this many seconds. By the
// clock, not by the frame: at 8% a frame (until 30 Dec 2026) a drag trailed the mouse by 0.2 s at 60 frames a second and by more
// on a slower computer.
// Let go of, the map runs on from the speed it had and slows over COAST: what is still to go is stretched to suit, so its speed doesn't jump.
// A fast flick of the mouse runs on for longer, up to FLICK: from FAST[0] window heights a second (slower lets go as it always did) to FAST[1].
const FOLLOW = 0.035, COAST = 0.12, FLICK = 0.25, FAST = [1, 2], ZOOM_FOLLOW = 0.06;
// Low over the streets the same drag turns the view less, down to half: what is close goes by quickest. (Camera heights in metres.)
const LOW = 25, HIGH = 160, LOW_TURN = 0.5;
const wheel = { left: 0, x: 0, y: 0 }, finger = matchMedia("(pointer: coarse)"), calm = matchMedia("(prefers-reduced-motion: reduce)");   // (phones and tablets keep the glide and the turning they had)
let holding = false, coast = 0;                    // coast: the glide's length after letting go (s), 0 while following the hand
// How fast the hand is moving the map, in window heights a second, seen from how far the map went since the last frame. What is
// still to go says too little: OrbitControls also moves on by itself at every pointer move, so at 60 frames a second a third is left.
const hand = { speed: 0, theta: 0, phi: 0, x: 0, z: 0 };
function feelHand(dt) {
  const s = controls._spherical, t = controls.target, turn = s.theta - hand.theta, tall = 2 * s.radius * Math.tan(camera.fov * Math.PI / 360);
  const went = Math.hypot(Math.atan2(Math.sin(turn), Math.cos(turn)), s.phi - hand.phi) / (2 * Math.PI * controls.rotateSpeed) + Math.hypot(t.x - hand.x, t.z - hand.z) / tall;
  hand.speed = holding && dt > 0 ? hand.speed + (went / dt - hand.speed) * (1 - Math.exp(-dt / 0.03)) : 0;
  hand.theta = s.theta; hand.phi = s.phi; hand.x = t.x; hand.z = t.z;
}
function glide(dt) {
  const held = controls.state !== -1;
  if (held) { coast = 0; feelHand(dt); }
  else if (holding) {
    coast = finger.matches || calm.matches ? COAST : COAST + (FLICK - COAST) * THREE.MathUtils.smoothstep(hand.speed, ...FAST);
    const k = coast / FOLLOW; controls._sphericalDelta.theta *= k; controls._sphericalDelta.phi *= k; controls._panOffset.multiplyScalar(k);
  }
  holding = held;
  controls.rotateSpeed = finger.matches ? 1 : LOW_TURN + (1 - LOW_TURN) * THREE.MathUtils.smoothstep(camera.position.y, LOW, HIGH);
  controls.dampingFactor = 1 - Math.exp(-dt / (coast || FOLLOW));
  if (!wheel.left) return;
  if (!controls.enabled) { wheel.left = 0; return; }
  const part = Math.abs(wheel.left) < 0.0005 ? wheel.left : wheel.left * (1 - Math.exp(-dt / ZOOM_FOLLOW));
  wheel.left -= part;
  controls._updateZoomParameters(wheel.x, wheel.y);
  controls._dollyOut(Math.exp(-part));
}
// While set nothing is drawn (world/warmup.js, before the first view): a first frame of the whole city compiled every
// shader at once and froze the page for 11–16 s; the warm-up compiles them first, one at a time.
export const drawHold = { on: false };
// Under the loading stage nothing shows the canvas, so nothing slows the page to the graphics card's pace: frames were handed
// over faster than a busy card drew them, up to 8 s of them, and the map opened behind the queue (seen Dec 2026 on a card shared
// with other programs). While this is on, a frame waits until the last one is done (split opening only: world/prepare.js).
export const drawPace = { on: false, busy: false };
export function render(dt) {
  if (!params.has("aoall")) uAoBox.value.set(bounds.hx, bounds.hz);
  if (drawHold.on || (drawPace.on && drawPace.busy)) return;
  if (!view.orbit) wheel.left = 0;   // (nothing of a scroll is kept for after a walk or a flight)
  if (view.orbit) {
    glide(dt);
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
  if (diag.direct) renderer.render(scene, camera); else pipeline.render();   // ?costs: straight to the screen, no post pass
  for (const f of afterRender) f();
  if (rt || mrt0) { renderer.setRenderTarget(rt, face, mip); renderer.setMRT(mrt0); }
  if (drawPace.on) { drawPace.busy = true; renderer.backend.device.queue.onSubmittedWorkDone().finally(() => { drawPace.busy = false; }); }
  if (BOOT_INFO) {
    const r = renderer.info.render;
    boot.draws = r.drawCalls; boot.tris = (r.triangles / 1e6).toFixed(2); boot.pr = renderer.getPixelRatio();
    renderer.info.reset();
  }
  frames++; acc += dt;
  if (acc >= 0.5) { fps = frames / acc; frames = 0; acc = 0; }
}
export const currentFps = () => fps;
export const diag = { direct: false };   // render/costs.js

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

// The browser took the graphics away (WebGPU device lost, WebGL context lost): nothing can be drawn again in this
// page, so the 3D view froze while the panels still worked (Dylan's iPhone, 19 Dec 2026). The first time a WebGPU
// tab loses it, reload once on WebGL 2 (the hash keeps the flood, moment and view); after that, say so and offer a
// reload rather than looping.
function graphicsLost(info) {
  const api = info?.api === "WebGPU" ? "webgpu" : "webgl";
  let first = false;
  try { first = !lostBefore; sessionStorage.setItem(LOST_KEY, lostBefore ? "both" : api); } catch {}
  if (api === "webgpu" && first) { setTimeout(() => location.reload(), 300); return; }
  if (document.getElementById("gfxLost")) return;
  const card = document.createElement("div");
  card.id = "gfxLost";
  card.className = "card gfxlost";
  card.setAttribute("role", "alert");
  card.innerHTML = "<p><strong>The 3D view stopped.</strong> This device ran out of graphics memory.</p>" +
    "<button type=\"button\" class=\"btn\">Reload</button>";
  card.querySelector("button").onclick = () => location.reload();
  document.body.append(card);
}
