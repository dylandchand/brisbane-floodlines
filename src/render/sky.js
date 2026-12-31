// Atmosphere: physical sky with clouds, sun with soft shadows fitted to the tile, image-based light, haze.
// Weather (setWeather): rain and cloud cover turn the day overcast: a low grey cloud deck over the sky, a weaker
// sun, flatter and greyer light; poor visibility draws the haze in. While a CBD flood plays they come from the
// weather record of that hour (world/weather.js); otherwise from the live model's rain, as before.
// While a recorded flood plays, the sun stands where it really was over Brisbane at that moment (setClock):
// low and orange near sunrise and sunset, and after dark a dim blue moonlight, lit windows and street lamps
// (uNight), with the exposure lifted so the streets still read. Otherwise it is a fixed afternoon sun.
import * as THREE from "three/webgpu";
import { cos, dFdx, dFdy, uniform, positionWorldDirection, positionWorld, positionView, cameraPosition, color, mix, smoothstep, max, min, floor, fract, sin, dot, vec3, vec4, step, float, Fn, time, mx_fractal_noise_float, mx_noise_float, fog, shadow as shadowOf, shadowPositionWorld, reference, screenCoordinate, interleavedGradientNoise, vec2, texture, abs, If } from "three/tsl";
import { SkyMesh } from "three/addons/objects/SkyMesh.js";
import { scene, renderer, quality, look, params, beforeRender, camera, FAR_LAYER, OWN_LAYER, SKY_AT } from "./engine.js";
import { sunDirection } from "./solar.js";
import { noise2 } from "../water/noise.js";

const SUN_DIR = new THREE.Vector3(-0.55, 0.62, -0.56).normalize();   // afternoon sun from the north-west (map north is −z)
// Film mode, 0 to 1: a night in a city whose power is cut, with no moon. The sky gives next to no light, and what there is comes brown from
// the lamps still on. The site keeps its own night (0).
export const cityDark = { v: 0, glow: 1 };
// … and by day, a hazier, paler sky, as over the flood on the afternoon of the 12th and the morning of the 13th.
export const uPale = uniform(0);
const FILM = import.meta.env.DEV && params.has("film");
export const moonShare = { v: 1 };        // (film mode takes the moon away once it has set)
export const MOON_DIR = new THREE.Vector3(-0.3, 0.85, 0.42).normalize();     // night light: high, from the south-west, behind the opening view (from in front, the water glinted)
export const uNight = uniform(0);                                    // 0 by day … 1 at night: lit windows and lamps
let sky, sun, hemi, pmrem, envRT, span = 960, envLevel = 0.3, centre = new THREE.Vector3();
const uSkyTop = uniform(1), uDark = uniform(0);   // the brightest the visible sky is drawn; how far it has turned into the night's
const wx = { rain: 0, cloud: 0, haze: 0 };                            // rain 0–1 (60 mm/h), cloud 0–1 of the sky, haze 0–1
const sunDir = SUN_DIR.clone(), lightDir = SUN_DIR.clone();
let clockMs = null, baked = null, bakedMs = 0;
const lerp = (a, b, t) => a + (b - a) * t;
const ss = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const C = h => new THREE.Color(h), lumOf = c => 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
// Night is drawn as a readable dusk: light blue moonlight strong enough that streets, water and the magenta
// roofs read as clearly as by day, with the lit windows and lamps saying it is night. A real dark night hid the
// flood for a third of each event (2022 rose overnight). ?realnight shows the dark version for comparison.
const REAL = params.has("realnight");
const N = REAL
  ? { moon: C(0x9fb6dc), moonI: 0.55, sky: C(0x3a5378), gnd: C(0x10161c), hemiI: 0.75, env: 0.2, haze: C(0x2a2b35), top: C(0x081220), bg: C(0x0d1a29), exp: 0.45, stars: 1, bloom: 0.68, thr: 1.1, vig: 0.2, sat: 0.1 }
  : { moon: C(0xc3d0e8), moonI: 1.7, sky: C(0x8ea5c9), gnd: C(0x3b4048), hemiI: 1.0, env: 0.55, haze: C(0x5a6a82), top: C(0x22365a), bg: C(0x2c3f60), exp: 0.2, stars: 0.5, bloom: 0.4, thr: 0.9, vig: 0.08, sat: 0.03 };
// The sun low down: a soft gold, not the deep orange (#ffa45c) that turned the whole city orange-brown at golden hour.
const WARM = C(0xfff1dc), LOW = C(0xffbf86), MOON = N.moon, HEMI_SKY = C(0xcfe3f5), HEMI_GND = C(0x7a6a50), NIGHT_SKY = N.sky, NIGHT_GND = N.gnd;
const tmpC = new THREE.Color(), NIGHT_BG = N.bg, NIGHT_HAZE = N.haze;

// The night sky: deep blue overhead, the city's own light glowing warm-grey along the horizon (the fog fades
// into the same colour), and a few faint stars high up: a city sky shows only the brightest.
function nightBase(d) {
  const up = max(d.y, 0);
  const sky = mix(hazeColour(d), color(N.top), smoothstep(0, 0.45, up));
  const cell = floor(d.mul(420)), hash = fract(sin(dot(cell, vec3(12.9898, 78.233, 37.719))).mul(43758.5453));
  const star = step(0.9984, hash).mul(smoothstep(0.25, 0.7, up)).mul(fract(hash.mul(91.7)).mul(0.5).add(0.15)).mul(N.stars).mul(uDeck.oneMinus());
  return sky.add(vec3(star));
}
const nightSky = () => cloudDeck(nightBase(positionWorldDirection), positionWorldDirection);
let nightBg = null;
// The night background (colour and sky node), for the shader warm-up: renderer.compileAsync leaves the background
// out, and its pipeline was otherwise compiled on the GPU at the first night moment (a 190 ms frame).
export const nightBackground = () => ({ color: NIGHT_BG, node: (nightBg ||= nightSky()) });

// The cloud deck: a low grey layer under the physical sky's own fair-weather cumulus, for broken to overcast skies
// (uDeck 0 … 1, from the cover: none under about 3 oktas). Seen from below as a plane about 600 m up. One slow, broad
// noise says where the layer is heavy and where it thins, and bends a finer one (four octaves) that gives it its rolls
// and ragged edges; the thin parts are lit through (uDeckLit), the heavy bases dark (uDeckDark), and it is brighter round
// where the sun stands behind it (uDeckSun), as a real grey sky is. At full cover it closes over the whole sky;
// between, the sky shows through the gaps. It fades into the haze over the lowest few degrees only (uDeckLow: more in
// rain and poor visibility): from a street, between buildings, the lowest 20 degrees are most of the sky you see, and
// faded over all of them it was one flat grey.
const uDeck = uniform(0), uDeckLit = uniform(new THREE.Color(0.5, 0.52, 0.55)), uDeckDark = uniform(new THREE.Color(0.25, 0.27, 0.3)), uDeckHaze = uniform(new THREE.Color(0.6, 0.62, 0.65));
const uDeckSun = uniform(0), uDeckLow = uniform(0.12);
function cloudDeck(base, d, at = time) {
  const up = max(d.y, 0), plane = d.xz.div(up.add(0.1)).toVar(), cov = uDeck;
  const broad = mx_noise_float(vec3(plane.mul(0.3).add(at.mul(0.004)), at.mul(0.0015))).toVar();              // about −0.7 … 0.7
  const n = mx_fractal_noise_float(vec3(plane.mul(0.7).add(broad.mul(0.55)).add(at.mul(0.007)), at.mul(0.002)), 4, 2.15, 0.52).mul(0.5).add(0.5).toVar();   // about 0 … 1
  // Broken cloud (up to about 6 oktas): what stands over the cut was all of one thickness, a patch of flat grey with a clean edge, like
  // cut card. There the thickness runs from the cloud's own edge inward, and finer lumps (two reads of the water's noise texture)
  // fray the edge and mottle the underside. A closed deck is as it was.
  const part = smoothstep(0.45, 0.85, cov).oneMinus().toVar();
  const lumps = noise2(plane.mul(2.6).add(at.mul(0.012))).x.mul(0.6).add(noise2(plane.mul(6.7).add(n.mul(3)).add(at.mul(0.02))).y.mul(0.4)).mul(part).toVar();
  const cut = cov.mul(-0.95).add(0.66), body = n.add(broad.mul(0.22)).toVar(), edge = body.add(lumps.mul(0.13)).sub(cut).toVar();
  const a = smoothstep(0, 0.22, edge).mul(smoothstep(0, 0.12, cov));
  const thick = mix(smoothstep(0.26, 0.8, body).mul(mix(float(0.75), float(1), cov)), smoothstep(0.06, 0.42, edge.add(lumps.mul(0.12))).mul(0.85), part);
  const glow = max(dot(d, uSun), 0).pow(5).mul(thick.oneMinus()).mul(uDeckSun);
  const deck = mix(color(uDeckLit), color(uDeckDark), thick).mul(glow.add(1));
  return mix(base, mix(color(uDeckHaze), deck, smoothstep(0, uDeckLow, up)), a);
}
// Aerial perspective. The fog was one flat colour, and from the map the far floor and the sky's lower edge met it as
// a grey wall with a band where the sky began. Now the haze has a colour by the direction you look through it
// (hazeColour): at the horizon the sky's own (uHaze, the colour the sky fades into below 0.25 of the way up, so land
// and sky meet without a line), looking down through it a little deeper and bluer (uHazeLow: air lit from above,
// seen against the ground), and toward the sun brighter and warmer (uHazeSun, the glow of light scattered forward;
// little under cloud). Distance sets how much of it there is: the old range fog from 1.6 to 6 tile spans, and under
// it a thin veil from the first few hundred metres (uAir, a few per cent: mixed in linear light, 7% already
// lifted the shaded sides of the city to a milky grey from 3.5 km), so the far side of the tile reads farther off.
export const uHaze = uniform(new THREE.Color(0.79, 0.86, 0.9));
const uHazeLow = uniform(new THREE.Color(0.6, 0.7, 0.8)), uHazeSun = uniform(new THREE.Color(0, 0, 0));
export const uSun = uniform(new THREE.Vector3().copy(SUN_DIR));
export const uMist = uniform(0);                   // the rain's own haze on foot (rain.js): the most it takes, 0 … about 0.5
const uFogNear = uniform(1500), uFogFar = uniform(6000), uAir = uniform(0), uAirLen = uniform(2500);
function hazeColour(d) {
  const sunGlow = max(dot(d, uSun), 0).pow(6).mul(smoothstep(-0.25, 0.1, d.y));
  return mix(color(uHazeLow), color(uHaze), smoothstep(-0.5, 0.02, d.y)).add(color(uHazeSun).mul(sunGlow));
}
// The fog's distances: those set by the light (fogAt), pushed out while the camera stands farther from the tile's
// middle than that, so the fog starts past the tile's far side wherever the camera is. From 3.5 km out the camera
// was already inside the fog, and the whole tile came out milky. Set once a frame (fogDistances, beforeRender).
const fogAt = { near: 1500, far: 6000 };
function fogDistances() {
  const d = camera.position.distanceTo(centre), near = Math.max(fogAt.near, d + span * 0.6);
  uFogNear.value = near; uFogFar.value = Math.max(fogAt.far, near + (fogAt.far - fogAt.near));
}
function hazeFog() {
  beforeRender.push(fogDistances);
  const v = positionWorld.sub(cameraPosition), dist = positionView.z.negate();
  const range = smoothstep(uFogNear, uFogFar, dist);
  const air = dist.div(uAirLen).negate().exp().oneMinus().mul(uAir);
  // Rain in the street hangs between you and what you look at, thicker near the ground.
  const wet = dist.div(170).negate().exp().oneMinus().mul(uMist).mul(positionWorld.y.sub(cameraPosition.y).div(70).max(0).negate().exp().mul(0.6).add(0.4));
  return fog(hazeColour(v.normalize()), max(range, air.oneMinus().mul(wet.oneMinus()).oneMinus()));
}
// Dress a physical sky with the deck (the visible sky, and the one baked into the environment light). The visible
// sky also fades into the haze over its lowest quarter, where the land's haze meets it (not the baked one: the
// light it gives the city stays the sky's own).
function dress(s, horizon = false) {
  const base = s.material.colorNode;
  s.material.colorNode = Fn(() => {
    const d = positionWorldDirection;
    if (!horizon) return vec4(cloudDeck(base.xyz, d, uStill).add(uSunSpot.mul(max(dot(d, uSun), 0).pow(SPOT))), 1);   // (sunSpot, below)
    // The visible one also turns into the night sky as the light goes (uDark), so the hand-over to the night's own
    // background (applyLight) can't be seen; under a deck the haze takes less of it, or the clouds never reached the rooftops.
    // On a fine day the physical sky's clouds came out lilac (more red in them than green) and its blue paler than Brisbane's: where there is
    // little blue it is cloud, and goes nearly white; where it is blue, it is deeper the higher one looks.
    const day = base.xyz.toVar(), blue = day.z.sub(max(day.x, min(day.y, day.x.mul(1.08)))).div(max(day.z, 1e-3)).clamp(0, 1).toVar();
    day.assign(mix(day, vec3(0.97, 1, 1.04).mul(dot(day, vec3(0.2126, 0.7152, 0.0722))), smoothstep(0.3, 0.5, blue).oneMinus().mul(uFair).mul(0.85)));
    day.mulAssign(mix(vec3(1), vec3(0.46, 0.68, 0.8), smoothstep(0.32, 0.56, blue).mul(smoothstep(0.02, 0.5, d.y)).mul(uFair)));
    const c = cloudDeck(mix(day, nightBase(d), uDark), d).toVar();
    // The physical sky is several times brighter than white round the sun: it set off the frame's bloom, which laid a
    // milky blue over every tree and tower standing against it. Held to uSkyTop here, and paler
    // the more it was held, as skies are toward the sun (not in the baked light).
    if (FILM) c.assign(mix(c, mix(vec3(0.55, 0.74, 0.87), vec3(0.34, 0.55, 0.76), smoothstep(0, 0.5, d.y)), uPale.mul(uDark.oneMinus()).mul(0.7)));
    const m = max(max(c.r, c.g), c.b), over = min(m, uSkyTop).div(max(m, 1e-3)), held = mix(c.mul(over), vec3(min(m, uSkyTop)), over.oneMinus().mul(0.35));
    return vec4(mix(hazeColour(d), held, smoothstep(-0.02, mix(float(0.26), float(0.1), uDeck), d.y).pow(0.8)), 1);
  })();
}

export function initSky() {
  sky = new SkyMesh();
  sky.scale.setScalar(15000);
  sky.turbidity.value = 3.2;
  sky.rayleigh.value = 1.4;
  sky.mieCoefficient.value = 0.004;
  sky.mieDirectionalG.value = 0.8;
  sky.sunPosition.value.copy(SUN_DIR);
  dress(sky, !params.has("flathaze"));
  sky.renderOrder = SKY_AT;
  scene.add(sky);

  sun = new THREE.DirectionalLight(0xfff1dc, 3.2);
  sun.castShadow = true;
  const res = quality === "low" ? 2048 : 4096;
  sun.shadow.mapSize.set(res, res);
  sun.shadow.bias = 0;              // WebGPU: any depth bias here wipes out tree shadows; normalBias handles acne
  sun.shadow.normalBias = 0.5;
  sun.shadow.radius = 2;
  scene.add(sun, sun.target);
  if (TWO()) twoMaps(); else oneMap();

  hemi = new THREE.HemisphereLight(0xcfe3f5, 0x5d5a44, 0.55);
  scene.add(hemi);

  // scene.fog keeps the haze's horizon colour (world/backdrop.js and plinth.js fade into it); the fog drawn is the
  // node, which three takes over scene.fog. ?flathaze: the old flat fog, to compare.
  scene.fog = new THREE.Fog(0xc9dbe6, 1500, 6000);
  if (!params.has("flathaze")) scene.fogNode = hazeFog();
  pmrem = new THREE.PMREMGenerator(renderer);
}

// Fit the sun's shadow camera to the terrain tile so every house and tree casts a crisp shadow.
export function fitSky(tileSpan, at = new THREE.Vector3()) {
  span = tileSpan; centre.copy(at);
  focus = null;                      // the tile's map: half-width span × 0.72 covers its corners with the sun at 45° azimuth
  applyLight();                      // the fog's distances follow the span (and the haze)
}

// Walk mode: the shadow map covers a square round the walker instead of the whole tile. Over the tile a texel is
// 0.74 m and the shadow is offset 0.5 m along the surface normal (any less and the coarse map's acne shows), so
// nothing under half a metre cast a shadow on the ground and every shadow began away from its caster's foot:
// benches, bins, cars, shelters and trees stood on nothing. Over FOCUS × 2 m a texel is 8 cm (16 on phones), and
// a small offset is enough. The shadow camera stays as far from its centre as for the tile, so towers well
// outside the square, between it and a low sun, still shade it. Its centre snaps to whole texels in the light's
// view so shadow edges don't crawl as you walk.
//
// Two maps (desktop tier): the sharp square only reaches 160 m, and past it nothing cast a shadow, so the far half
// of a long street, and tower shadows across the river at a low sun, were flat. So the sun has two maps: the sharp
// one round the focus (`near`) and the whole tile at 0.74 m a texel (`far`), and each pixel takes the near map
// inside its square, the far map outside, blending over the square's last 6% (TwoMapShadow). In the map view the
// near square is centred on the orbit target and sized by the camera's distance (in steps of ×1.25, so zooming
// doesn't make edges swim), so a close view gets crisp shadows too; from far out it is off and the far map alone is
// today's single map. The far map's casters barely move (buildings, trees; cars and people are a few texels), so
// it is redrawn about 20 times a second and in its turn when the sun moves; the near map up to 60 times a second (twoMaps),
// but only once a frame: three redraws a shadow map for every camera that renders the scene (the water's mirror
// pass, the glass's reflection probe), which they don't need. Phones keep the single map.
// A function, not a constant: this module is imported before initEngine sets the tier, so a constant read `quality`
// as undefined and gave phones both maps (found 18 Dec 2026).
const FOCUS = 160, TWO = () => quality !== "low" && !params.has("onemap");   // ?onemap: the single map, for comparison
let focus = null;
// x, z: the centre of the sharp square; half: its half-width in metres (default FOCUS); null: the tile's map only.
export function setShadowFocus(x, z, half = FOCUS) {
  if (x === null ? !focus : focus && Math.abs(focus.x - x) < 0.01 && Math.abs(focus.z - z) < 0.01 && focus.half === half) return;
  focus = x === null ? null : { x, z, half };
  placeSun();
}
// The map view's sharp square for a camera d metres from its target: about 0.8 d across each way, in steps of
// ×1.25 from FOCUS; 0 (the tile's map alone) once that passes 0.4 of the tile, or on phones.
export function mapShadowHalf(d) {
  if (!TWO()) return 0;
  const half = FOCUS * 1.25 ** Math.max(0, Math.ceil(Math.log(d * 0.8 / FOCUS) / Math.log(1.25)));
  return half > span * 0.4 ? 0 : half;
}
const _f = new THREE.Vector3(), _r = new THREE.Vector3(), _u = new THREE.Vector3(), _c = new THREE.Vector3();
// One square map of the sun's light: centred at c (snapped to whole texels when snap), half-width half.
function aim(light, shadow, c, half, snap) {
  const cam = shadow.camera, d = span * 1.4;
  _c.copy(c);
  if (snap) {
    const t = 2 * half / shadow.mapSize.x;
    _f.copy(lightDir).negate(); _r.crossVectors(_f, THREE.Object3D.DEFAULT_UP).normalize(); _u.crossVectors(_r, _f);
    const a = _c.dot(_r), b = _c.dot(_u);
    _c.addScaledVector(_r, Math.round(a / t) * t - a).addScaledVector(_u, Math.round(b / t) * t - b);
  }
  light.position.copy(_c).addScaledVector(lightDir, d);
  light.target.position.copy(_c);
  light.updateMatrixWorld(); light.target.updateMatrixWorld();
  // The offset along the normal: about half a texel (8 cm texels: 4 cm; the tile's 0.74 m: 0.5 m).
  shadow.normalBias = Math.max(0.04, Math.min(0.5, 0.55 * 2 * half / shadow.mapSize.x));
  if (cam.right !== half || cam.far !== d + span * 1.6) {
    cam.left = -half; cam.right = half; cam.top = half; cam.bottom = -half;
    cam.near = span * 0.2; cam.far = d + span * 1.6;
    cam.updateProjectionMatrix();
  }
  shadow.updateMatrices(light);
}
const _at = new THREE.Vector3();
// How wide a square of the sharpest map in use is, in metres (computers 0.08 on foot, phones 0.16, the tile's 0.74 or more): for a
// material that casts from both its sides and so must look its shadow up further out than the maps' own offset (bridges.js).
export const uShadowTexel = uniform(0.08);
function placeSun() {
  uShadowTexel.value = 2 * (focus ? focus.half : span * 0.72) / sun.shadow.mapSize.x;
  if (!TWO()) {
    aim(sun, sun.shadow, focus ? _at.set(focus.x, centre.y, focus.z) : centre, focus ? focus.half : span * 0.72, !!focus);
    one.dirty = true;
    return;
  }
  aim(sun, sun.shadow, centre, span * 0.72, false);                 // the light itself (its direction) and nothing else
  maps.uNear.value = focus ? 1 : 0;                                 // (the two maps are aimed as they are drawn: twoMaps)
  // The tile's map only when the sun has moved (the sharp square moves with every step and every drag): at once for a jump in time,
  // in its turn for the sun's own slow way across.
  const went = maps.dir ? maps.dir.dot(lightDir) : -1;
  if (went < 0.9999) maps.farAt = maps.nearFor = 0;
  if (went < 0.99999999) { maps.farDirty = true; (maps.dir ||= new THREE.Vector3()).copy(lightDir); }
}

// The sun's shadow maps are depth maps, but three gives each one a colour texture too (RGBA8, the map's size), read
// only by its VSM shadows, which aren't used here. One byte a texel instead of four: 2 × 50 MB less on desktop (two
// 4096² maps), 12.6 MB less on phones (one 2048² map).
const setupShadowRT = THREE.ShadowNode.prototype.setupRenderTarget;
THREE.ShadowNode.prototype.setupRenderTarget = function (shadow, builder) {
  const r = setupShadowRT.call(this, shadow, builder);
  if (shadow.isDirectionalLightShadow) r.shadowMap.texture.format = THREE.RedFormat;
  return r;
};

// How a shadow's edge is drawn in the sharp map (computers): crisp where the thing casting it is near the ground it falls on, softening with
// the height it falls from, as the sun's do. One softness for all of it, half a metre under thin cloud, melted a person's or a chair's shadow
// into a smudge under them, begun before their feet. Three sets of five looks at the map: a tight ring (A), the wide ring the sky asks for (B),
// and the wide ring counting only what stands more than RISE m toward the sun (F). Where the wide ring's shade comes from such things it is
// B, else A. ?oldshadows: B alone, as before.
const GOLDEN = 2.399963229728653, RISE = 3, TIGHT = 1.3;                                        // m; texels (8 cm)
const contactFilter = Fn(({ depthTexture, shadowCoord, shadow }) => {
  const texel = vec2(1).div(reference("mapSize", "vec2", shadow)), wide = reference("radius", "float", shadow);
  const range = reference("far", "float", shadow.camera).sub(reference("near", "float", shadow.camera));
  const phi = interleavedGradientNoise(screenCoordinate.xy).mul(6.28318530718).toVar(), z = shadowCoord.z.toVar(), zUp = z.sub(float(RISE).div(range)).toVar();
  // The five places are a Vogel disk's, fixed but for a turn that differs from pixel to pixel: the turn's sine and cosine are taken once and
  // the disk's own numbers written in. (three's vogelDiskSample works each place out by itself: fifteen sines in every lit shader's text,
  // 0.3 s of the opening.)
  const c = cos(phi).toVar(), s = sin(phi).toVar(), A = float(0).toVar(), B = float(0).toVar(), F = float(0).toVar();
  const lit = (uv, d) => texture(depthTexture, uv).compare(d);
  for (let k = 0; k < 5; k++) {
    const r = Math.sqrt((k + 0.5) / 5), x = r * Math.cos(k * GOLDEN), y = r * Math.sin(k * GOLDEN);
    const off = vec2(c.mul(x).sub(s.mul(y)), s.mul(x).add(c.mul(y))).mul(texel).toVar(), uv = shadowCoord.xy.add(off.mul(wide)).toVar();
    A.addAssign(lit(shadowCoord.xy.add(off.mul(TIGHT)), z)); B.addAssign(lit(uv, z)); F.addAssign(lit(uv, zUp));
  }
  A.mulAssign(0.2); B.mulAssign(0.2); F.mulAssign(0.2);
  const v = mix(A, B, F.oneMinus().div(max(B.oneMinus(), 0.05)).clamp(0, 1)).toVar();
  if (!renderer.backend.isWebGPUBackend || params.has("shadowdots")) return v;
  // Five looks, turned from pixel to pixel by a regular pattern, left the soft edges as a mesh of dots on grass and paths. The card works
  // pixels in blocks of two by two, and a difference across a block says what the pixel beside has: so each takes its block's average, twenty
  // looks for five. (three's dFdy is turned over: up the screen.)
  const at = screenCoordinate.xy.floor().mod(2).sub(0.5).toVar();
  v.subAssign(dFdx(v).mul(at.x)); v.addAssign(dFdy(v).mul(at.y));
  return v;
});

// ---------- the clouds' own shade ----------
// Under a sky with some cloud and some sun, patches of shade a few hundred metres across drift over the tile with the hour's wind:
// how much of the ground they take follows the record's cloud cover, where they lie is made up. It goes into the sun's
// shadow, so everything that takes a shadow takes it, and it is worked out from numbers alone: the ground has no texture to spare. Towers
// meet a patch a little before the street under them, as the light comes slanting.
// uShade: how much of the sun a patch takes (0: none about, or a full deck, which has no gaps to let the sun through).
const uShade = uniform(0), uShadeCut = uniform(0.6), uShadeAt = uniform(new THREE.Vector2()), uShadeSlant = uniform(new THREE.Vector2());
const CELL = 430, SHADE = 0.72;
const hash = p => fract(sin(dot(p, vec2(127.1, 311.7))).mul(43758.5453));
const lumps = p => { const i = floor(p).toVar(), f = fract(p).toVar(), u = f.mul(f).mul(f.mul(-2).add(3)).toVar();
  return mix(mix(hash(i), hash(i.add(vec2(1, 0))), u.x), mix(hash(i.add(vec2(0, 1))), hash(i.add(vec2(1, 1))), u.x), u.y); };
export const cloudShade = Fn(([p]) => {
  const s = float(1).toVar();
  If(uShade.greaterThan(0.002), () => {
    const q = p.xz.sub(uShadeAt).sub(uShadeSlant.mul(p.y)).div(CELL).toVar(), r = vec2(q.x.mul(1.9).add(q.y.mul(1.4)), q.y.mul(1.9).sub(q.x.mul(1.4))).toVar();
    const n = lumps(q).mul(0.62).add(lumps(r).mul(0.27)).add(lumps(r.mul(2.6).add(7.3)).mul(0.11));
    s.assign(smoothstep(uShadeCut.sub(0.045), uShadeCut.add(0.075), n).mul(uShade).oneMinus());
  });
  return s;
});
// Once a frame: the patches move with the wind at the clouds' height, about twice what the airport's mast reads.
export function driftClouds(toX, toZ, speed, dt) { const v = Math.max(4, speed * 2) * Math.min(dt, 0.1); uShadeAt.value.x += toX * v; uShadeAt.value.y += toZ * v; }

// The sun's two maps and the node that picks between them per pixel.
class TwoMapShadow extends THREE.ShadowBaseNode {
  constructor(light, near, far, uNear) {
    super(light);
    this.updateBeforeType = "none";            // the maps are marked for redrawing by beforeRender, not here
    // Made once: each shadow node owns its map, so one per material would draw the map once per material.
    this.nearS = shadowOf(near, near.shadow); this.farS = shadowOf(far, far.shadow);
    this.M = uniform(near.shadow.matrix); this.uNear = uNear;
    this.nearS.getShadowMaterial = () => this.farS.getShadowMaterial();     // the same shaders for both maps, written once
  }
  setup() {
    const { nearS, farS, M, uNear } = this;
    // Both maps are read and blended. Picking one in an If (as CSMShadowNode does) left the second's shared
    // set-up (the normal offset, the shadow position) inside the first branch, and it read garbage: no shadows.
    return Fn(b => {
      this.setupShadowPosition(b);
      const q = M.mul(vec4(shadowPositionWorld, 1)), uv = q.xy.div(q.w);
      const edge = min(min(uv.x, uv.x.oneMinus()), min(uv.y, uv.y.oneMinus()));
      // (The clouds' shade ends past the tile's rim: from the map there is only the plinth's plain floor there, going into the haze,
      // and patches on it read as stains on the sky. The land beyond, at eye level, puts its own on: backdrop.js haze.)
      const past = max(positionWorld.x.abs().sub(1000), positionWorld.z.abs().sub(1050));
      return mix(farS, nearS, smoothstep(0, 0.06, edge).mul(uNear)).mul(mix(cloudShade(positionWorld), float(1), smoothstep(0, 450, past)));
    })();
  }
}
// Phones' single map, paced as the far map is: redrawn every frame while it follows the walker (people and cars move
// in it), else every third frame and at once when the sun or the square moves. Redrawn every frame it cost the
// low tier a second full shadow pass (2 M triangles at the opening view) for casters that barely move.
const one = { dirty: true, n: 0 };
export const shadowHold = { on: false };   // ?costs: the phone map left as it is, to time a frame without its shadow pass
function oneMap() {
  sun.shadow.autoUpdate = false;
  beforeRender.push(() => {
    if (!shadowHold.on && (focus || one.dirty || ++one.n % 3 === 0)) { sun.shadow.needsUpdate = true; one.dirty = false; }
  });
}
let maps = null, once = null;
// The sharp map drawn one time while it is off, unseen, so that street level's shadows can be prepared for it (world/prepare.js).
export const sunCameras = () => (maps ? [maps.far.shadow.camera, maps.near.shadow.camera] : []);
export function drawNearOnce(x, z) { if (maps && !focus) once = { x, z }; }
function twoMaps() {
  const mk = () => { const o = new THREE.Object3D(); o.target = new THREE.Object3D(); o.castShadow = true; o.shadow = sun.shadow.clone(); scene.add(o, o.target); return o; };
  maps = { near: mk(), far: mk(), uNear: uniform(0), farDirty: true, n: 0, farAt: 0, nearAt: 0, nearFor: 0 };
  if (!params.has("oldshadows")) maps.near.shadow.filterNode = contactFilter;
  maps.near.shadow.autoUpdate = maps.far.shadow.autoUpdate = false;
  maps.far.shadow.camera.layers.mask = camera.layers.mask;   // (three copies those of whichever camera draws first, and the water's mirror sees fewer)
  maps.near.shadow.camera.name = "sun near map"; maps.far.shadow.camera.name = "sun far map";   // for __prof.passes()
  sun.shadow.shadowNode = new TwoMapShadow(sun, maps.near, maps.far, maps.uNear);
  // Before a frame is drawn: the near map (when in use), the far map in its turn. By the clock past 60 frames a second, and not both in
  // one frame: at 100 and more the maps were drawn far oftener than anything in them moves, and the frames that drew both stood out.
  // A map is aimed only when it is drawn: aimed at every step and drawn at every second one, its shadows would jump back and forth.
  // (A film takes every frame whole.)
  beforeRender.push(() => {
    if (!focus) maps.nearFor = 0;
    const now = performance.now(), near = !!focus && (now - maps.nearAt > 15 || FILM || maps.nearFor !== focus.half);
    if (near) {
      aim(maps.near, maps.near.shadow, _at.set(focus.x, centre.y, focus.z), focus.half, true);
      maps.near.shadow.needsUpdate = true; maps.nearAt = now; maps.nearFor = focus.half;
      // Far trees (their own layer: world/trees.js, past FAR1 = 600 m from the camera) can't stand in the square
      // while all of it lies within 520 m of the camera (80 m for the trees' bands to lag the camera), so the near
      // map leaves them out then; otherwise it draws what the camera does.
      const c = camera.position, h = Math.hypot(c.x - focus.x, c.z - focus.z) + focus.half * 1.415, v = c.y + 10;
      maps.near.shadow.camera.layers.mask = (Math.hypot(h, v) < 520 ? camera.layers.mask & ~(1 << FAR_LAYER) : camera.layers.mask) | 1 << OWN_LAYER;
    }
    else if (once) { aim(maps.near, maps.near.shadow, _at.set(once.x, centre.y, once.z), FOCUS, true); maps.near.shadow.needsUpdate = true; once = null; }
    if (++maps.n >= 3 && (maps.farDirty || now - maps.farAt > 48) && (!near || maps.n > 5) || !maps.farAt || FILM && maps.farDirty) {
      aim(maps.far, maps.far.shadow, centre, span * 0.72, false);
      maps.far.shadow.needsUpdate = true; maps.farDirty = false; maps.farAt = now; maps.n = 0;
    }
  });
}

// Environment lighting from the sky itself, so materials pick up its colour. Rebuilt when the mood changes.
// One sky and one target, reused: a new environment texture changes every material's cache key, and three then
// rebuilt every material's shader in that frame (about 280 ms; nine times in one stop of the flood story as the
// sun moved). Baked into the same target, the materials keep their shaders and see the new light.
let envScene = null, envSky = null;
// The sun's disc is left out of the baked sky, and its light put back as a glow about 3° wide. The disc is 3 pixels across there
// and up to 60,000 times as bright as white: which pixels it fell on changed from one bake to the next, and the whole scene's fill light with it, by
// 3 to 5 levels of 255 in one frame. Its light, from SkyMesh: min(E × what gets through the air, 80) × 760 over 2.1e-4 steradians.
// Dimmed by how much cloud there is, to about what got through on average, not by the one cloud in front of it.
// The baked clouds stand still, too (uStill): drifting by the wall clock, they had moved on by the next bake, however long that was.
const SPOT = 2000, uSunSpot = uniform(new THREE.Vector3()), uStill = uniform(0);
function sunSpot(y) {
  const through = (1 - ss(0, 0.6, uDeck.value)) * 760 * 2.09e-4 * (SPOT + 1) / (2 * Math.PI);
  const z = Math.acos(Math.min(1, Math.max(-1, y))), E = 1000 * Math.max(0, 1 - Math.exp((z - 1.61107) / 1.5)), air = 8400 * sky.rayleigh.value / (Math.max(0, y) + 0.15 * Math.max(0.5, 93.885 - z * 180 / Math.PI) ** -1.253);
  uSunSpot.value.fromArray([5.8045e-6, 1.35629e-5, 3.02659e-5].map(b => Math.min(80, E * Math.exp(-b * air)) * through));
}
function bakeEnvironment() {
  if (!envScene) {
    envScene = new THREE.Scene();
    envSky = new SkyMesh();
    envSky.scale.setScalar(1000);
    dress(envSky);
    envScene.add(envSky);
  }
  for (const k of ["turbidity", "rayleigh", "mieCoefficient", "mieDirectionalG", "cloudCoverage", "cloudDensity"]) envSky[k].value = sky[k].value;
  envSky.sunPosition.value.copy(sunDir); envSky.showSunDisc.value = envSky.cloudSpeed.value = 0; sunSpot(sunDir.y);
  // From a clean state, as engine.js's render() draws: the shader warm-up (world/warmup.js) leaves the target and MRT
  // it compiles for set on the renderer while it waits, and a bake in that window built the sky's shader against the
  // scene pass's MRT, whose outputs the bake's target doesn't have: a fragment shader with no outputs, an invalid
  // pipeline ("structures must have at least one member"), seen now and then about 20 s into a load, when the
  // day's weather eases in and the light is baked again.
  const rt = renderer.getRenderTarget(), mrt0 = renderer.getMRT(), face = renderer.getActiveCubeFace(), mip = renderer.getActiveMipmapLevel();
  if (rt || mrt0) { renderer.setRenderTarget(null); renderer.setMRT(null); }
  // The first time its shaders are only asked for, and it is baked again once the browser has made them on the side: made there and then,
  // the sky's held every picture on the page still for 0.6 s, the menu's too (the process that draws them all was making it).
  const be = renderer.backend, make = be.createRenderPipeline, first = !envRT && be.isWebGPUBackend, wait = [];
  if (first) be.createRenderPipeline = function (ro, list) { return make.call(this, ro, list || wait); };
  try { envRT = pmrem.fromScene(envScene, 0, 1, 2000, envRT ? { renderTarget: envRT } : {}); }
  finally { if (first) be.createRenderPipeline = make; if (rt || mrt0) { renderer.setRenderTarget(rt, face, mip); renderer.setMRT(mrt0); } }
  scene.environment = envRT.texture;
  scene.environmentIntensity = envLevel;
  if (first) Promise.allSettled(wait).then(bakeEnvironment);
}

// rainMmH: rain falling (0 clear, 60+ the heaviest); cloud: cover 0–1, or null to take it from the rain as before
// (the live model's rain slider); haze 0–1 from the visibility. Cheap to call every frame: it acts on changes.
export function setWeather(rainMmH, cloud = null, haze = 0) {
  const rain = Math.min(1, rainMmH / 60), c = cloud === null ? rain : Math.max(cloud, Math.min(1, rain * 2));
  if (Math.abs(rain - wx.rain) < 0.004 && Math.abs(c - wx.cloud) < 0.004 && Math.abs(haze - wx.haze) < 0.004) return;
  wx.rain = rain; wx.cloud = c; wx.haze = haze;
  applyLight();
}
export const weatherNow = () => ({ ...wx });

// ms: the moment the recording shows (UTC ms), or null for the fixed afternoon sun. Cheap to call every frame.
export function setClock(ms) {
  if (ms === null ? clockMs === null : clockMs !== null && Math.abs(ms - clockMs) < 60e3) return;
  clockMs = ms;
  if (ms === null) sunDir.copy(SUN_DIR); else sunDir.fromArray(sunDirection(ms));
  applyLight();
}
// The hour in Brisbane at the moment shown (0 to 24), or mid-afternoon where no clock runs.
export const hourNow = () => (clockMs === null ? 15 : ((clockMs / 36e5 + 10) % 24 + 24) % 24);
// The light now: its direction, the sun's or moon's and the sky's light (linear colour × intensity).
// (The hour's own, without the map's part in it: the street's bounced light and the water's stand-in sky are worked out from it.)
export const sunNow = () => ({ dir: lightDir, sun: hour.sun.toArray().map(v => v * hour.sunI), sky: hour.sky.toArray().map(v => v * hour.skyI) });
export const sunHeight = () => sunDir.y;                  // the sine of the sun's height: 0 on the horizon
export const daylight = () => ss(-0.1, 0.08, sunDir.y);   // 1 by day, 0 after civil twilight

// Tuned by eye on the map and in the street. Under a full deck: how much all the lights are raised (open), the share of the sun
// it takes (sunCut), the sky's light it adds (hemi) and its colours from above and below (neutral: warmer, the streets went
// brown), the deck's thin and heavy parts, how far shadows' edges soften, and the grade's extra colour, contrast and warmth.
// By day: the brightest the sky is drawn (skyTop) and how far pale things are held back (hold); at dusk, `least`.
const M = { open: 0.88, sunCut: 0.8, hemi: 0.5, sky: 0xd8dde4, gnd: 0x5d5b57, lit: [0.76, 0.78, 0.81], dark: [0.34, 0.365, 0.405], soft: 4, sat: 0.03, con: 0.1, warm: 0.004, skyTop: 1, hold: 0.06, least: 1.2 };
// ---------- the map's own light ----------
// From above, the light that suits the street left the city pale: roofs burnt out to a bluish white, walls all one light grey and little
// between a lit side and a shaded one. So the map has a light of its own, laid over the hour's (`hour`, as applyLight worked it out): a
// warmer, stronger sun and less of the sky's blue fill while it stands high, more of it when it is low (the shaded sides faced one there,
// black), a bluer moon, more contrast, and haze past the tile that is paler and cooler by day, gold with a low sun, deep blue at night.
// uMapLook, 0 … 1, is how much of it there is: whole from 160 m up, none on foot (main.js), where every one of these is the hour's own
// again. The shaders read it too: walls and roofs (city.js mapTone), the plinth's floor. Numbers only: nothing is baked or compiled for
// it. ?maplook=0 leaves it out, to compare; films have it with ?maplook=1.
// (Wider ambient occlusion for the map, 6 m for 1.2, was tried: no difference among the towers, and it greyed the big wheel's thin rim.)
const hour = { sun: C(0), sky: C(0), fog: C(0), fogLow: C(0), sunI: 0, skyI: 0 };
export const uMapLook = uniform(0), uLandDark = uniform(1);          // … and how dark the land past the tile is drawn (backdrop.js)
// Chosen by eye over six moments of the three floods. Gains multiply the hour's own; `con`, `hold`, `vig` and `air` add to it. low: with the
// sun low. dull: under cloud.
const MAP = {
  sun: 0xffdba8, sunMix: 0.75, sunGain: 1.4, sky: 0xbfe0ee, skyMix: 0.8, skyGain: 0.85, skyLow: 1.4, env: 0.6, exp: 1.1, expLow: 1.12, expDull: 1.06,
  sat: 1.03, con: 0.13, conDull: 0.05, hold: 0.05, vig: 0.04,
  fog: [0.8, 0.885, 0.93], fogDown: [0.6, 0.75, 0.85], fogMix: 0.9, fogLow: [0.95, 0.86, 0.74], fogLowMix: 0.55, far: 3.2, air: 0.02,
  moon: 0xaecbfa, moonGain: 1.3, moonSky: 0.9, moonFog: [0.07, 0.13, 0.225], moonDown: [0.045, 0.09, 0.165], bloom: 1.5, moonSat: 1.12, moonCon: 0.1, land: 0.62,
};
const SHARE = Math.min(1, Math.max(0, +(params.get("maplook") ?? (FILM ? 0 : 1)) || 0));
// The street's own light in sun, laid over the hour's the same way, whole on foot and none on the map. Set beside photographs of ten streets
// (31 Dec 2026), a sunny street was one pale grey: its shade had well over half the sun's light. There the sun is stronger and the sky's
// share smaller, so that shade is shade, and the sky overhead is a deeper blue (`fair`). None of it with the sun low, when the street
// is dark enough and the sky pale (at 6 am, where the walk from the menu starts, it was a midday blue): then the sky's share is larger
// instead (skyLow), as nearly every street is in shade. ?streetlook=0 leaves it out.
export const STREET = { sun: 1.32, sky: 0.62, env: 0.6, con: 0.2, sat: 1.06, hold: 0.02, exp: 1, low: 1, skyLow: 1.9 };
const STREET_SHARE = FILM || params.get("streetlook") === "0" ? 0 : 1;
export const uFair = uniform(0);          // 0 … 1: how much of a fine day's sky is drawn
// How far the eye has opened on foot where no lamp or shop is lit (world/lampfail.js), 1 being not at all: the whole picture is that much brighter.
const eye = { v: 1, exp: 1 };
// The day's light on open ground, for the eye (world/lampfail.js): the sun's and the sky's shares, and the way to the sun.
export const dayLight = () => ({ sun: lumOf(sun.color) * sun.intensity, sky: lumOf(hemi.color) * hemi.intensity, to: lightDir, cloud: hour.cloud });
export function openEye(v) { if (Math.abs(v - eye.v) > 0.002) { eye.v = v; renderer.toneMappingExposure = eye.exp * v; } }
export function setMapView(k) {
  k = Math.round(k * SHARE * 50) / 50;
  if (k !== uMapLook.value) { uMapLook.value = k; mapLight(); }
}
function mapLight() {
  const k = uMapLook.value, h = hour, m = MAP, by = (g, w) => 1 + (g - 1) * w, day = k * h.day, night = k * h.night, fine = day * h.up * (1 - h.cloud), low = fine * h.low, high = fine - low;
  const rgb = c => tmpC.setRGB(...c), s = STREET_SHARE * (1 - k) * h.day * h.up * (1 - h.cloud) * (1 - STREET.low * h.low), st = STREET, early = STREET_SHARE * (1 - k) * h.day * h.up * (1 - h.cloud) * h.low;
  sun.color.copy(h.sun).lerp(tmpC.set(m.sun), m.sunMix * fine).lerp(tmpC.set(m.moon), 0.7 * night);
  sun.intensity = h.sunI * by(m.sunGain, day) * by(m.moonGain, night) * by(st.sun, s);
  hemi.color.copy(h.sky).lerp(tmpC.set(m.sky), m.skyMix * fine);
  hemi.intensity = h.skyI * by(m.skyGain, high) * by(m.skyLow, low) * by(m.moonSky, night) * by(st.sky, s) * by(st.skyLow, early);
  scene.environmentIntensity = envLevel = h.env * by(m.env, day) * by(st.env, s);
  eye.exp = h.exp * by(m.exp, day) * by(m.expLow, low) * by(m.expDull, day * h.cloud) * by(st.exp, s); renderer.toneMappingExposure = eye.exp * eye.v;
  look.sat.value = h.sat * by(m.sat, day) * by(m.moonSat, night) * by(st.sat, s);
  look.contrast.value = h.con + m.con * day + m.conDull * day * h.cloud + m.moonCon * night + st.con * s;
  look.hold.value = h.hold + m.hold * day + st.hold * s; uFair.value = STREET_SHARE * h.day * h.up * (1 - h.cloud) * (1 - ss(0.1, 0.7, h.low)); look.vignette.value = h.vig + m.vig * k; look.bloom.value = h.bloom * by(m.bloom, night);
  uHaze.value.copy(h.fog).lerp(rgb(m.fog), m.fogMix * fine).lerp(rgb(m.fogLow), m.fogLowMix * low).lerp(rgb(m.moonFog), 0.9 * night);
  uHazeLow.value.copy(h.fogLow).lerp(rgb(m.fogDown), m.fogMix * fine).lerp(rgb(m.moonDown), 0.9 * night);
  scene.fog.color.copy(uHaze.value); uDeckHaze.value.copy(uHaze.value);
  fogAt.near = scene.fog.near = h.near; fogAt.far = scene.fog.far = h.far + (h.near + span * m.far - h.far) * k; uAir.value = h.air + m.air * k;
  uLandDark.value = by(m.land, night);
}
const SWAP = 0.0;                         // the sun's height (sine) at which the sun gives way to the moon

function applyLight() {
  const y = sunDir.y, { rain, cloud, haze } = wx;
  const day = ss(-0.1, 0.08, y), up = ss(0, 0.14, y), warm = 1 - ss(0.04, 0.42, y), night = 1 - day;
  // How overcast: nothing under about 3 oktas (the physical sky's own scattered cumulus), the deck closing from
  // broken cloud to a full grey lid at 8.
  const t = ss(0.35, 1, cloud);
  uShade.value = !maps || params.has("noshade") ? 0 : SHADE * ss(0.06, 0.3, cloud) * (1 - ss(0.55, 0.76, cloud)) * up;   // (past 6 oktas the sun is weak already: more shade was only gloom)
  uShadeCut.value = 0.66 - 0.17 * cloud;
  uShadeSlant.value.set(lightDir.x, lightDir.z).multiplyScalar(1 / Math.max(0.25, lightDir.y));
  sky.sunPosition.value.copy(sunDir);
  // The physical sky goes a muddy brown-black once the sun is well down; full night is a plain dark blue.
  sky.visible = night < 0.97;
  uSkyTop.value = M.skyTop;
  uDark.value = ss(0.45, 0.95, night);
  scene.background = sky.visible ? null : NIGHT_BG;
  const bg = sky.visible ? null : (nightBg ||= nightSky());
  if (scene.backgroundNode !== bg) scene.backgroundNode = bg;
  // Fair weather: separate white heaps with an edge to them and blue between, about as much of the sky as the record says (they were sheets
  // that ran into one another, thin enough to see the blue through).
  const fair = STREET_SHARE * (1 - t);
  sky.cloudCoverage.value = lerp(0.25 + 0.6 * Math.min(1, cloud * 1.3), 0.14 + 0.52 * cloud, fair);
  sky.cloudDensity.value = lerp(0.35 + 0.5 * cloud, 1.2, fair); sky.cloudScale.value = lerp(0.0002, 0.0005, STREET_SHARE);
  sky.turbidity.value = 3.2 + 6 * t + 4 * haze;
  uDeck.value = t;
  // The deck's underside: pale grey where thin, slate where heavy (more so in rain), dimming with the day; after
  // dark lit from below by the city, a warm grey that keeps the night sky readable.
  const dim = 0.25 + 0.75 * up;
  uDeckLit.value.setRGB(...M.lit).multiplyScalar(dim * (1 - 0.2 * rain)).lerp(C(0x4a4a55), night);
  uDeckDark.value.setRGB(...M.dark).multiplyScalar(dim * (1 - 0.25 * rain)).lerp(C(0x2c2d36), night);
  // (With gaps in it the sun reaches the cloud itself: its edges go nearly white, and its underside is a paler, bluer grey.)
  const gaps = (1 - ss(0.45, 0.85, t)) * day;
  uDeckLit.value.lerp(tmpC.setRGB(0.95, 0.95, 0.95).multiplyScalar(dim), 0.75 * gaps); uDeckDark.value.lerp(tmpC.setRGB(0.55, 0.59, 0.66).multiplyScalar(dim), 0.7 * gaps);
  uDeckSun.value = 0.55 * day * up;
  uDeckLow.value = 0.1 + 0.14 * haze;
  // The light: the sun while it is up (never lower than 3°, so shadows stay on the tile), the moon after.
  if (y > SWAP) lightDir.set(sunDir.x, Math.max(0.05, y), sunDir.z).normalize(); else lightDir.copy(MOON_DIR);
  placeSun();
  sun.color.copy(WARM).lerp(LOW, warm * up * 0.8 * (1 - t)).lerp(C(0xe8edf2), t * 0.6);
  if (y <= SWAP) sun.color.copy(MOON);
  // Keep the fill low on a clear day so shadows read; cloud swaps direct sun for soft sky light: under a full deck
  // the sun keeps a tenth (shadows all but gone), the sky's light rises to make up most of it. The moon is barely
  // dimmed by cloud: the readable dusk is kept for the flood's sake. Under a full deck the sun keeps a fifth (was a
  // tenth): bright overcast still has a direction, faint soft shadows and lit and shaded walls, which the flat
  // overcast lacked. The light from below stays darker than the sky's, so roofs stand out from streets.
  // Sun and moon hand over at SWAP, where both are out: each fades over the few degrees next to it, and the sky's light
  // carries the street across the gap (`least`, below). They used to change places at full strength, a jump in one frame.
  const sunUp = ss(SWAP, 0.09, y), moonUp = ss(SWAP, -0.1, y);
  // Thin cloud spreads the sun over a patch of sky: what shadow is left has a soft edge.
  for (const s of maps ? [maps.near.shadow, maps.far.shadow] : [sun.shadow]) s.radius = 2 + M.soft * t * day * (maps && s === maps.near.shadow ? 1 : 0.4);
  // `open`: as a photographer would set the camera under cloud. There is a fifth of the light, and the frame was left that
  // dark (the city's middle tone half of what it is in sun, brown and shut in); all the lights are raised together,
  // so nothing else in the frame (haze, sky, signs, lit windows) moves.
  const open = 1 + M.open * t ** 1.3 * day;           // (little of it under half a sky of cloud: the sun still sets the exposure)
  sun.intensity = (y > SWAP ? 3.6 * (1 - M.sunCut * t ** 1.2) * (0.25 + 0.75 * up) * sunUp : N.moonI * moonShare.v * moonUp * (1 - 0.25 * t)) * open;
  hemi.color.copy(HEMI_SKY).lerp(C(M.sky), t).lerp(NIGHT_SKY, night);
  hemi.groundColor.copy(HEMI_GND).lerp(C(M.gnd), t).lerp(NIGHT_GND, night);
  const dark = cityDark.v * night;
  if (dark) { hemi.color.lerp(C(0x4a3c2e), dark); hemi.groundColor.lerp(C(0x3c2814), dark); }
  // The physical sky's environment is bright and blue: at 0.3 it lit walls facing away from the sun almost as
  // brightly as sunlit ones, pale lavender. Less of it, and a little more hemisphere light with warm ground
  // bounce, keeps the shadow sides neutral and the colours deeper. With the sun low the sky still lights the
  // shade (a little more hemisphere light), so shadowed streets at golden hour aren't brown-black.
  hemi.intensity = ((0.32 + 0.12 * warm * up + M.hemi * t * dim) * day + N.hemiI * night * (1 + 0.15 * t) * (1 - 0.7 * dark)) * open;
  // The least light level ground gets as the sun goes: rising to nearly the readable dusk's own (above), so evening goes
  // down to it once and stays. It sank to two thirds of it at sunset, and "night" then brightened by half.
  const level = lumOf(sun.color) * sun.intensity * lightDir.y + lumOf(hemi.color) * hemi.intensity, least = (REAL ? 0.4 : M.least) * (1 - ss(0.04, 0.42, y)) * (1 - 0.93 * dark);
  hemi.intensity += Math.max(0, least - level) / lumOf(hemi.color);
  envLevel = (0.13 + 0.32 * t) * (N.env + (1 - N.env) * day) * open * (1 - 0.75 * dark);
  // Haze: greyer and closer with cloud, rain and poor visibility (from 15 km down to 1 km), never so close that the
  // map view loses the far side of the tile.
  // Under cloud the haze is a soft pale grey (it was a colder, darker grey).
  const grey = Math.max(t, haze);
  tmpC.setRGB(0.79 - 0.12 * grey, 0.86 - 0.15 * grey, 0.9 - 0.16 * grey).lerp(NIGHT_HAZE, night);
  if (warm * day > 0) tmpC.lerp(C(0xe6cdb4), 0.18 * warm * up * (1 - t));
  if (dark) { tmpC.lerp(C(0x1c130b), dark); uDeckLit.value.lerp(C(0x2e2622), dark); uDeckDark.value.lerp(C(0x15100d), dark); }
  scene.fog.color.copy(tmpC);
  uDeckHaze.value.copy(tmpC);
  uHaze.value.copy(tmpC);
  // Looking down through the haze: by day a little deeper and bluer than the horizon (less so under cloud), at
  // night a little darker.
  uHazeLow.value.copy(tmpC).multiplyScalar(0.86 - 0.04 * night).lerp(C(0x6f93b8), 0.22 * day * (1 - 0.6 * grey));
  uHazeSun.value.copy(sun.color).multiplyScalar(0.22 * day * up * (1 - t) * (1 - 0.5 * haze));
  uSun.value.copy(sunDir);
  scene.fog.near = fogAt.near = span * 1.6 * (1 - 0.7 * haze - 0.15 * rain);
  scene.fog.far = fogAt.far = span * 6 * (1 - 0.6 * haze - 0.15 * rain);
  uAir.value = (0.02 + 0.015 * grey + 0.06 * haze) * (0.4 + 0.6 * day);
  uAirLen.value = span * (2 - 0.8 * haze);
  renderer.toneMappingExposure = (1 + N.exp * night) * (1 + 0.08 * t * day);
  uNight.value = night;
  // The frame's look: by day a little more colour and contrast and only the sun's glints bloom; at golden hour
  // a touch warmer (it was +8% saturation over an orange sun: the city went orange-brown); at night lamps, lit
  // windows and their reflections glow, with a deeper vignette.
  // Balanced by weather (21 Dec 2026): in sun the scene's own light and sky are already rich, so only a small boost
  // (it was +10%: the river went electric blue and the roofs punchy); under cloud the light is flat and grey, so a
  // little more contrast and a touch of warmth (white balance toward the warm grey of an overcast morning), where it
  // had less of both and read lifeless.
  const golden = warm * up * (1 - t), dull = t * day;
  look.bloom.value = (0.12 + N.bloom * night) * cityDark.glow;
  look.threshold.value = 1.4 - N.thr * night;
  look.sat.value = (1.04 + 0.02 * golden) * (1 + M.sat * dull) * (1 - N.sat * night);
  look.contrast.value = 0.15 + M.con * dull - 0.06 * night;
  look.hold.value = M.hold * day * (1 + 0.6 * t);   // (more under cloud, where the lights are raised: pale roofs burnt out)
  look.warm.value = M.warm * dull * (1 - 0.7 * rain) - 0.01 * golden;
  look.vignette.value = 0.16 + 0.04 * dull + N.vig * night;
  Object.assign(hour, { sunI: sun.intensity, skyI: hemi.intensity, env: envLevel, exp: renderer.toneMappingExposure, air: uAir.value, near: fogAt.near, far: fogAt.far,
    sat: look.sat.value, con: look.contrast.value, hold: look.hold.value, vig: look.vignette.value, bloom: look.bloom.value, day, up, low: warm, cloud: t, night });
  hour.sun.copy(sun.color); hour.sky.copy(hemi.color); hour.fog.copy(uHaze.value); hour.fogLow.copy(uHazeLow.value);
  mapLight();
  // Re-bake the environment as the sun and the weather move, a little at a time: at 0.7° of sun, a hundredth of the cloud cover (the
  // small clouds of a fine day count too), a twentieth of the rain or haze, a few times a second at most, and at once after a
  // jump. By coarse steps (every 29° round the compass) the whole scene's fill light turned warmer or cooler in one frame.
  const at = [sunDir.x / 0.012, sunDir.y / 0.012, sunDir.z / 0.012, cloud / 0.01, rain / 0.05, haze / 0.05], now = performance.now();
  const off = baked && at.map((v, i) => Math.abs(v - baked[i])), moved = off ? Math.max(Math.hypot(off[0], off[1], off[2]), off[3], off[4], off[5]) : Infinity;
  if (moved > 4 || (moved >= 1 && now - bakedMs > (quality === "low" ? 1000 : 250))) { baked = at; bakedMs = now; bakeEnvironment(); }
}
