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
import { uniform, pmremTexture, positionWorld, vec3, vec4, float, dot, sqrt, max, min, mix, smoothstep, length, clamp, floor, fract, step, abs, atan, fwidth } from "three/tsl";
import { scene, renderer, quality, params, afterRender, FAR_LAYER, isLite } from "./engine.js";
import { uNight } from "./sky.js";

const SIZE = 256, R = 70;                 // face size; radius of the parallax sphere (m), about a street block
// Functions, not constants: this module is imported before initEngine sets the tier (constants gave phones both).
export const PROBE = () => quality !== "low" && !params.has("noprobe");   // ?noprobe: sky only, for comparison
const SKYLINE = () => quality !== "low" && !params.has("noskyline");      // ?noskyline: glass mirrors only the sky beyond the probe

export const uOn = uniform(0);                    // 0 … 1: eases in once the first cube is ready, out when walking ends
const uCentre = uniform(new THREE.Vector3());
// The scene's environment intensity is low (0.13 by day): it is a fill light, and at more it washed out shaded
// walls. The probe holds the street's real radiance, which the glass should mirror as it is, so its share is
// lifted back (most of the way: the cube is drawn without the main frame's AO and grade).
const uGain = uniform(1);
let rt = null, cube = null, skyNode = null, probeNode = null;
let face = -1, want = false, ready = false, last = new THREE.Vector3(1e9, 0, 0), age = 0, target = 0, settle = 0;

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
  constructor(weight, opts = {}) { super("vec3"); this.weight = weight; this.opts = opts; }
  setup(builder) {
    const dir0 = builder.context.getUV(this, builder), level = builder.context.getTextureLevel(this);
    if (!skyNode && scene.environment) skyNode = { value: scene.environment };
    if (!skyNode) return vec3(0);
    // The irradiance lookup (level 1, along the normal) keeps the sky: the probe is for what the glass mirrors,
    // and its diffuse light stays as it was.
    if (level.isConstNode) { const s0 = pmremTexture(skyNode.value, dir0, level); skyNodes.push(s0); return s0; }
    if (this.opts.soft) return vec3(0);
    const { bend, city, seed, ground, grey, open, both, near } = this.opts;
    const dir = bend ? dir0.add(bend).normalize() : dir0;
    let sky = pmremTexture(skyNode.value, dir, level);
    skyNodes.push(sky);
    if (city && SKYLINE()) { const nb = neighbours(positionWorld, dir, sky, level, seed, ground); sky = mix(sky, nb.rgb, nb.a.mul(city)); }
    if (!PROBE()) return sky;
    // Where the ray from this point along dir leaves the sphere round the probe: |o + t d| = R, o from the centre.
    const o = positionWorld.sub(uCentre), b = dot(o, dir), c = dot(o, o).sub(R * R);
    const t = b.negate().add(sqrt(max(b.mul(b).sub(c), 0)));
    // A sharper level than the sky's: real glazing is near a mirror; the sky's blur was set for its own look.
    let probe = pmremTexture(rt.texture, o.add(dir.mul(t)), level.mul(near ? mix(float(0.5), float(0.31), near) : 0.5)).mul(uGain).mul(uNight.mul(0.8).add(1)).toVar();   // after dark, unlit glass mirrors the lit street more
    if (both) probe = probe.mul(both);
    if (grey) probe = mix(probe, vec3(dot(probe, vec3(0.2126, 0.7152, 0.0722))), grey);
    const w = this.weight.mul(uOn).mul(smoothstep(R * 0.95, R * 0.6, length(o)));
    const seen = mix(sky, probe, w);
    return open ? mix(seen, sky.mul(uGain), open) : seen;
  }
}
const skyNodes = [];   // every material's copy of the sky lookup, pointed at the new texture when the sky re-bakes

// The one place glass gets the street's reflection: give any MeshStandardNodeMaterial (or physical) a share of
// glass, 0 … 1 (a number or a TSL node; per pixel for a facade whose windows are glass and walls aren't), and its
// reflections take the probe there and the sky elsewhere. The reflection follows the material's own normal,
// roughness and Fresnel (three's lighting does the lookup), so any shape works: towers, shaped roofs, landmark
// meshes, balcony glass. Which surfaces are glass, and how much, is the caller's business; nothing here knows any
// building. Where the probe isn't used (phones, ?noprobe) the material keeps the plain sky environment.
// opts (the city's facades): `bend`, a small vec3 added to the reflected direction (each pane tilted its own way);
// `city`, a weight (0 … 1) for the skyline drawn by rule where the probe doesn't reach (neighbours), with `seed`
// (the building's) and `ground` (its street level, world y); `both`, how many times stronger than one surface's (a pane has two); `near`, a weight for glass
// close by, which reads a sharper picture (0 … 1); `grey`, how much of the street's colour is left out (0 … 1); `open`, how much of all
// that gives way to open sky at its real strength, with the probe or without it (cars' windscreens, in films).
export function reflectGlass(material, share, opts = {}) {
  if (!(PROBE() || (SKYLINE() && opts.city)) || !scene.environment) return material;
  if (PROBE() && !rt) init();
  if (!skyNode) skyNode = { value: scene.environment };
  material.envNode = new ProbeEnv(typeof share === "number" ? float(share) : share, opts);
  return material;
}

// Only the sky's soft light, none of its reflection: for what draws its own (the street's water, whose mirror and stand-in hold the sky).
// The sky's picture has the sun's glow in it and no buildings, so with the sun low it shone in the water at the foot of a wall that hid the sun.
// (On phones the water is made before the sky is baked: the sky is looked for when the shader is, or it kept a second, unhidden sky for good.)
export function skyLightOnly(material) {
  material.envNode = new ProbeEnv(null, { soft: true });
  return material;
}

// The towers round a glass wall, as it mirrors them beyond the probe: no geometry, a skyline drawn by rule round the
// reflecting point. The reflected ray's bearing falls in one of 40 sectors (offset by the building's seed), and each
// sector holds a neighbour, or now and then a gap (a street, open sky): its distance (30–200 m) and roof height (15–
// 165 m over the street, mostly low), and whether it is a glass or a concrete tower. Where the ray meets that face
// below its roof, it shows the face: storeys of 3.7 m, bays, its windows darker than its walls, lit by the sky the
// ray would otherwise have seen (so it darkens at dusk with everything else) and after dark a scatter of lit windows;
// where the ray drops to the street first, the street. Edges are softened by a pixel, and the detail by the glass's
// roughness. → vec4(colour, how much of it is a neighbour or the street rather than sky). For the look, not any real
// neighbour.
const hash = x => { const q = fract(x.mul(0.1031)); const r = q.mul(q.add(33.33)); return fract(r.mul(r.add(r))); };
function neighbours(p, d, sky, level, seed, ground) {
  const NB = 40;
  const e = clamp(d.y, -0.995, 0.995), te = e.div(sqrt(float(1).sub(e.mul(e))));   // the ray's slope (tan of its elevation)
  const a = atan(d.z, d.x).mul(NB / (2 * Math.PI)).add(fract(seed.mul(0.0137)).mul(NB)), bi = floor(a), bf = fract(a);
  const h1 = hash(bi.add(seed.mul(0.13))), h2 = hash(bi.mul(1.7).add(seed.mul(0.29)).add(3.1)), h3 = hash(bi.mul(2.3).add(seed.mul(0.71)).add(7.7));
  const D = h2.mul(170).add(30), top = ground.add(h1.mul(h1).mul(150).add(15));
  const y = p.y.add(D.mul(te)), dA = max(fwidth(a), 1e-4), dYh = max(fwidth(y), 0.05);
  const gap = step(0.8, h3);
  const edge = smoothstep(0, dA.mul(1.5), bf).mul(smoothstep(0, dA.mul(1.5), float(1).sub(bf)));
  const face = smoothstep(0, dYh, top.sub(y)).mul(step(ground, y)).mul(gap.oneMinus()).mul(edge);
  const street = step(y, ground).mul(step(te, 0));
  // On the face: storeys and bays at the distance D (bays 1.6 m on glass towers, 3.2 m on the rest).
  const glassT = step(0.55, h2.add(h1.mul(0.3)));
  const fs = y.sub(ground).div(3.7), across = bf.mul(D).mul(2 * Math.PI / NB).div(mix(float(3.2), float(1.6), glassT));
  const detail = smoothstep(0.25, 0.55, level).oneMinus().mul(smoothstep(0.15, 0.4, max(fwidth(fs), fwidth(across))).oneMinus());
  const winM = smoothstep(0.28, 0.33, fract(fs)).mul(smoothstep(0.88, 0.93, fract(fs)).oneMinus())
    .mul(smoothstep(0.1, 0.16, fract(across)).mul(smoothstep(0.84, 0.9, fract(across)).oneMinus()));
  const avgW = mix(float(0.27), float(0.62), glassT), w = mix(avgW, winM, detail);
  const wall = mix(vec3(0.46, 0.45, 0.42), vec3(0.2, 0.24, 0.27), glassT), pane = mix(vec3(0.13, 0.15, 0.17), vec3(0.17, 0.21, 0.25), glassT);
  const lit = step(0.84, hash(floor(fs).mul(7.1).add(floor(across).mul(3.3)).add(bi.mul(11.7)).add(seed))).mul(winM).mul(detail).add(w.mul(0.16).mul(detail.oneMinus()));
  const faceC = sky.mul(mix(wall, pane, w)).add(vec3(1, 0.78, 0.5).mul(lit).mul(uNight).mul(uGain).mul(0.25));
  const streetC = sky.mul(0.14);
  return vec4(mix(streetC, faceC, face), max(face, street));
}

// Each frame, from main.js: where the walker's eyes are, or null when not walking.
export function updateProbe(at, dt) {
  if (!skyNode) return;
  if (scene.environment && skyNode.value !== scene.environment) {
    skyNode.value = scene.environment;
    for (const n of skyNodes) n.value = scene.environment;
  }
  uGain.value = 0.8 / Math.max(0.05, scene.environmentIntensity);
  if (!rt) return;
  if (isLite()) at = null;                         // the lite level: the glass keeps the sky (fades out as on leaving)
  target = at && ready ? 1 : 0;
  uOn.value += Math.sign(target - uOn.value) * Math.min(Math.abs(target - uOn.value), dt * 2);
  if (!at) { ready = false; face = -1; last.set(1e9, 0, 0); settle = 0.6; return; }
  age += dt;
  if (settle > 0) { settle -= dt; return; }        // landing has enough to do; the glass keeps the sky for that long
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
const hides = [];
export function onProbeDraw(f) { hides.push(f); }
function drawFace() {
  if (!want || face < 0) return;
  if (cube.coordinateSystem !== renderer.coordinateSystem) { cube.coordinateSystem = renderer.coordinateSystem; cube.updateCoordinateSystem(); }
  const prev = renderer.getRenderTarget();
  for (const h of hides) h(true);
  rt.texture.mipmapsAutoUpdate = face === 5;
  renderer.setRenderTarget(rt, face);
  renderer.render(scene, cube.children[face]);
  renderer.setRenderTarget(prev);
  for (const h of hides) h(false);
  if (++face === 6) {
    face = -1; want = false;
    uCentre.value.copy(cube.position);
    rt.texture.needsPMREMUpdate = true;
    ready = true;
  }
}
