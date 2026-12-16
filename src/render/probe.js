// A reflection probe for the glass at street level. Until now every window reflected only the sky's environment,
// so a glass tower beside you mirrored a bright blue sky where the street, the buildings opposite and the
// floodwater should be. While walking, a cube camera a few metres above the walker draws the scene into a small
// cube (128 px a face), one face a frame after the main frame, and the cube is blurred into a PMREM once all six
// are done, so rough glass picks a blurrier level, as the sky's environment does. It is refreshed after the
// walker moves 6 m, or every couple of seconds for the light, the traffic and the water.
//
// Why a probe and not screen-space reflections: from the street, glass walls are seen at a slant and reflect
// what is beside or behind the viewer, which is off screen, so SSR would have little to show and its gaps would
// be largest exactly on the glass. A probe sees all round; its fault is parallax (it is drawn from one point), so
// the lookup is corrected against a sphere round the probe (a reflection at a point is looked up in the
// direction from the probe to where the reflected ray leaves the sphere), and it fades out toward the sphere's
// edge, where the sky takes over again.
//
// Materials opt in with reflectGlass(material, share) (below); the city's facades pass a glass share per pixel.
// Not on the low tier, and not in the map view, where the sky's reflection reads as glass from above.
import * as THREE from "three/webgpu";
import { uniform, pmremTexture, positionWorld, vec3, float, dot, sqrt, max, mix, smoothstep, length } from "three/tsl";
import { scene, renderer, quality, params, afterRender, FAR_LAYER, isLite } from "./engine.js";
import { uNight } from "./sky.js";

const SIZE = 128, R = 70;                 // face size; radius of the parallax sphere (m), about a street block
export const PROBE = quality !== "low" && !params.has("noprobe");   // ?noprobe: sky only, for comparison

const uOn = uniform(0);                    // 0 … 1: eases in once the first cube is ready, out when walking ends
const uCentre = uniform(new THREE.Vector3());
// The scene's environment intensity is low (0.13 by day): it is a fill light, and at more it washed out shaded
// walls. The probe holds the street's real radiance, which the glass should mirror as it is, so its share is
// lifted back (most of the way: the cube is drawn without the main frame's AO and grade).
const uGain = uniform(1);
let rt = null, cube = null, skyNode = null, probeNode = null;
let face = -1, want = false, ready = false, last = new THREE.Vector3(1e9, 0, 0), age = 0, target = 0;

function init() {
  rt = new THREE.CubeRenderTarget(SIZE, { type: THREE.HalfFloatType, generateMipmaps: true });
  cube = new THREE.CubeCamera(0.5, 1500, rt);
  for (const c of cube.children) { c.layers.set(0); c.layers.enable(FAR_LAYER); }   // layer 1 (rain, spray: MIRROR_SKIP) stays out of it
  scene.add(cube);
  afterRender.push(drawFace);
}

// The environment node for a material: the sky's PMREM, and the probe's where `weight` (a node, 0 … 1) says.
// It is used in the lighting's own contexts (reflection: the reflected direction and the roughness; irradiance:
// the normal), so it reads the lookup direction and level from them, as three's own PMREM node does.
class ProbeEnv extends THREE.Node {
  constructor(weight) { super("vec3"); this.weight = weight; }
  setup(builder) {
    const dir = builder.context.getUV(this, builder), level = builder.context.getTextureLevel(this);
    const sky = pmremTexture(skyNode.value, dir, level);
    skyNodes.push(sky);
    // The irradiance lookup (level 1, along the normal) keeps the sky: the probe is for what the glass mirrors,
    // and its diffuse light stays as it was.
    if (level.isConstNode) return sky;
    // Where the ray from this point along dir leaves the sphere round the probe: |o + t d| = R, o from the centre.
    const o = positionWorld.sub(uCentre), b = dot(o, dir), c = dot(o, o).sub(R * R);
    const t = b.negate().add(sqrt(max(b.mul(b).sub(c), 0)));
    // A sharper level than the sky's: real glazing is near a mirror; the sky's blur was set for its own look.
    const probe = pmremTexture(rt.texture, o.add(dir.mul(t)), level.mul(0.5)).mul(uGain).mul(uNight.mul(0.8).add(1));   // after dark, unlit glass mirrors the lit street more
    const w = this.weight.mul(uOn).mul(smoothstep(R * 0.95, R * 0.6, length(o)));
    return mix(sky, probe, w);
  }
}
const skyNodes = [];   // every material's copy of the sky lookup, pointed at the new texture when the sky re-bakes

// The one place glass gets the street's reflection: give any MeshStandardNodeMaterial (or physical) a share of
// glass, 0 … 1 (a number or a TSL node; per pixel for a facade whose windows are glass and walls aren't), and its
// reflections take the probe there and the sky elsewhere. The reflection follows the material's own normal,
// roughness and Fresnel (three's lighting does the lookup), so any shape works: towers, shaped roofs, landmark
// meshes, balcony glass. Which surfaces are glass, and how much, is the caller's business; nothing here knows any
// building. Where the probe isn't used (phones, ?noprobe) the material keeps the plain sky environment.
export function reflectGlass(material, share) {
  if (!PROBE || !scene.environment) return material;
  if (!rt) init();
  if (!skyNode) skyNode = { value: scene.environment };
  material.envNode = new ProbeEnv(typeof share === "number" ? float(share) : share);
  return material;
}

// Each frame, from main.js: where the walker's eyes are, or null when not walking.
export function updateProbe(at, dt) {
  if (!rt) return;
  if (isLite()) at = null;                         // the lite level: the glass keeps the sky (fades out as on leaving)
  if (scene.environment && skyNode.value !== scene.environment) {
    skyNode.value = scene.environment;
    for (const n of skyNodes) n.value = scene.environment;
  }
  target = at && ready ? 1 : 0;
  uGain.value = 0.8 / Math.max(0.05, scene.environmentIntensity);
  uOn.value += Math.sign(target - uOn.value) * Math.min(Math.abs(target - uOn.value), dt * 2);
  if (!at) { ready = false; face = -1; last.set(1e9, 0, 0); return; }
  age += dt;
  if (face < 0 && (last.distanceToSquared(at) > 36 || age > 2)) {
    cube.position.set(at.x, at.y + 3, at.z);       // a little above the eyes, to see both sides of a street
    cube.updateMatrixWorld();
    last.copy(at); age = 0; face = 0;
  }
  want = face >= 0;
}

// The cube's render target and its six faces' cameras, for the shader warm-up (world/warmup.js): materials built per
// object (instanced and the like) are built again for every camera, so each face is compiled.
export const probeParts = () => rt && { rt, cameras: cube.children };

// After the main frame: one face. The main frame has drawn the shadow maps and the water's mirror this frame
// (both are drawn once a frame, so the cube's cameras don't redraw them).
let hide = null;
export function onProbeDraw(f) { hide = f; }
function drawFace() {
  if (!want || face < 0) return;
  if (cube.coordinateSystem !== renderer.coordinateSystem) { cube.coordinateSystem = renderer.coordinateSystem; cube.updateCoordinateSystem(); }
  const prev = renderer.getRenderTarget();
  hide?.(true);
  rt.texture.mipmapsAutoUpdate = face === 5;
  renderer.setRenderTarget(rt, face);
  renderer.render(scene, cube.children[face]);
  renderer.setRenderTarget(prev);
  hide?.(false);
  if (++face === 6) {
    face = -1; want = false;
    uCentre.value.copy(cube.position);
    rt.texture.needsPMREMUpdate = true;
    ready = true;
  }
}
