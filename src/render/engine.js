// Render engine: WebGPU renderer (WebGL2 fallback), camera, orbit controls, post pipeline, frame timing.
// Knows nothing about floods; world, water and sky modules add themselves to `scene`.
import * as THREE from "three/webgpu";
import { pass, mrt, output, normalView, vec4, screenUV, mix, float } from "three/tsl";
import { ao } from "three/addons/tsl/display/GTAONode.js";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";

export const params = new URLSearchParams(location.search);

export const scene = new THREE.Scene();
export const camera = new THREE.PerspectiveCamera(35, 1, 0.5, 20000);
export let renderer, controls, pipeline, quality;
// orbit: false while walking, so OrbitControls stops steering the camera (walk.js does instead).
export const view = { orbit: true };

// Quality tier: "high" on desktop, "low" on phones or when asked with ?quality=low.
function pickQuality() {
  const q = params.get("quality");
  if (q === "low" || q === "high") return q;
  const phone = matchMedia("(pointer: coarse)").matches && Math.min(screen.width, screen.height) < 820;
  return phone ? "low" : "high";
}

export async function initEngine(container) {
  quality = pickQuality();
  renderer = new THREE.WebGPURenderer({ antialias: true, forceWebGL: params.has("webgl") });
  renderer.setPixelRatio(Math.min(quality === "low" ? 1.5 : 2, devicePixelRatio));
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

  buildPipeline();

  new ResizeObserver(() => {
    const w = container.clientWidth, h = container.clientHeight;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }).observe(container);
}

// One scene pass writing colour, view normals and an AO mask; GTAO reads depth + normals; AO darkens the image
// wherever the mask is 1. Thin see-through effects (rain) write 0 to the mask, because GTAO would read them as
// deep creases against the ground far behind and paint them dark.
function buildPipeline() {
  pipeline = new THREE.RenderPipeline(renderer);
  const scenePass = pass(scene, camera);
  if (quality === "low") { pipeline.outputNode = scenePass; return; }
  scenePass.setMRT(mrt({ output, normal: normalView, aoMask: vec4(1) }));
  const color = scenePass.getTextureNode("output");
  const aoPass = ao(scenePass.getTextureNode("depth"), scenePass.getTextureNode("normal"), camera);
  aoPass.resolutionScale = 0.5;
  aoPass.radius.value = 1.2;
  aoPass.distanceExponent.value = 1.4;
  aoPass.scale.value = 1.1;
  const occl = mix(float(1), aoPass.getTextureNode().sample(screenUV).r, scenePass.getTextureNode("aoMask").r);
  pipeline.outputNode = vec4(color.rgb.mul(occl.mul(0.85).add(0.15)), color.a);
}

export const backendName = () => (renderer.backend.isWebGPUBackend ? "WebGPU" : "WebGL 2");

// Frame timing for the on-screen readout.
let frames = 0, acc = 0, fps = 0;
export function render(dt) {
  if (view.orbit) controls.update(dt);   // dt keeps autoRotate (the tour's slow turn) independent of frame rate
  pipeline.render();
  frames++; acc += dt;
  if (acc >= 0.5) { fps = frames / acc; frames = 0; acc = 0; }
}
export const currentFps = () => fps;

const ray = new THREE.Raycaster(), ndc = new THREE.Vector2();
export function pick(e, objects) {
  const r = renderer.domElement.getBoundingClientRect();
  ndc.set((e.clientX - r.left) / r.width * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
  ray.setFromCamera(ndc, camera);
  return ray.intersectObjects(objects, false)[0] || null;
}
