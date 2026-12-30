// Light thrown on the ground after dark, as a map: street lamps' pools, lit shopfronts and lobbies spilling onto
// the footpath in front of them, the downlights under lit awnings and the fittings under bridge decks. No real lights (there are thousands of
// sources): a 1 m texture (2 m on phones) over the tile, built once per world from where the sources stand and
// read by the ground (and so the kerb skin) and the lower walls, × uNight. R holds the warm interior and awning
// light, G the street lamps, and B and A the offset to the nearest lamp head within 24 m, from which wet paving
// works out a real glossy highlight of that lamp (`nightReflect`). Drawn for the look: which shops are lit is the facade shader's own choice, repeated here (litBay) so the pavement is lit only
// in front of a lit window.
//
// Traffic signals change colour, so their light is a second, small texture round the viewer (`updateSignalGlow`),
// splatted again a few times a second from the same cycle the lanterns follow (streetlife.js `signalState`).
// Textures are few on purpose: the ground's shader is at WebGPU's 16 per stage, so the new data rides in spare
// channels and halves of existing ones (with a separate lamp map and signal map it reached 18 and the ground's
// reflections silently vanished).
import * as THREE from "three/webgpu";
import { texture, uniform, vec2, vec3, float, max, min, mix, smoothstep, step, floor, normalize, dot, If, reflect, cameraPosition, positionWorld, normalWorld } from "three/tsl";
import { S } from "../sim/solver.js";
import { quality, uploadEarly, renderer, params } from "../render/engine.js";
import { signalState, walkState, deadSignals } from "./streetlife.js";
import { uNight } from "../render/sky.js";
import { coverWindow } from "./cover.js";
import { loading } from "../ui/loader.js";
import { nightSum, shopSources, MAX, LAMP_REACH, sstep, pool, poolR, deckPool, deckR, firePool } from "./nightsum.js";
export { hash11, litBay, awningLit } from "./nightsum.js";

// Films of 2011 (?film&amber, dev server only): the street lamps were amber sodium ones, in every photograph of that night. The site keeps
// its own warm white.
const FILM = import.meta.env.DEV && params.has("film"), AMBER = FILM && params.has("amber");
// How strongly lamps light the walls beside them (a film sets it: its lens sees more than the eye).
export const lampWall = FILM ? uniform(0.4) : 0.4;
export const lampRGB = (r, g, b) => AMBER ? vec3(1, 0.49, 0.1) : vec3(r, g, b);

// One texture for every tile, sized for the CBD (2,000 × 2,100 m); smaller tiles use its top-left corner.
const SPAN_X = 2000, SPAN_Z = 2100;
let tex = null, res = 1, NX = 0, NZ = 0, data = null;
const uMap = uniform(new THREE.Vector4(-1000, -1050, 1 / SPAN_X, 1 / SPAN_Z));   // world x0, z0, then 1 / span

function ensure() {
  if (tex) return;
  res = quality === "low" ? 2 : 1;
  NX = SPAN_X / res; NZ = SPAN_Z / res;
  data = new Uint8Array(NX * NZ * 4);
  tex = new THREE.DataTexture(data, NX, NZ, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.magFilter = tex.minFilter = THREE.LinearFilter;
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
}
// The light at a world point (xz node): vec3, linear, before uNight. Warm interior white for R, the lamps' warmer
// sodium-ish white for G.
export function nightLightAt(xz) {
  ensure();
  const t = texture(tex, xz.sub(uMap.xy).mul(uMap.zw));
  return { shop: t.r.mul(MAX), lamp: t.g.mul(MAX), col: vec3(1, 0.86, 0.68).mul(t.r.mul(MAX)).add(lampRGB(1, 0.76, 0.5).mul(t.g.mul(MAX))) };
}

// How much lamp and shop light lies on the ground round a point, 0 … 1: the mean of three rings, out to 36 m. (1 until the map is in.)
export function lightRound(x, z) {
  if (!data || !landed) return 1;
  let sum = 0;
  for (const r of [6, 18, 36]) for (let a = 0; a < 8; a++) {
    const i = Math.floor((x + r * Math.cos(a * Math.PI / 4) - uMap.value.x) / res), j = Math.floor((z + r * Math.sin(a * Math.PI / 4) - uMap.value.y) / res);
    if (i >= 0 && j >= 0 && i < NX && j < NZ) sum += Math.min(255, data[(j * NX + i) * 4] + data[(j * NX + i) * 4 + 1]);
  }
  return sum / (24 * 255);
}

// 1 where a street lamp is lit, for the lamp's own head: it stands over the brightest spot of its pool, so once the pool is taken out of the
// map (dimLamp) the head is dark too, with nothing more to send.
export const lampOn = p => smoothstep(0.12, 0.35, nightLightAt(p.xz).lamp);

const f = Math.fround;
// Is a ground-storey window lit? id = its column × 11 (row 0; a lobby's is 0 throughout, lit as one); bid from the building's street level and roof.
export function bidOf(base, top) { return f(f(Math.floor(f(f(steady(base)) * 10) + 0.5) * 13) + f(Math.floor(f(f(steady(top)) * 10) + 0.5) * 7)); }
// The shader rounds those heights to whole decimetres, pixel by pixel: one lying right on the line between two (the Convention
// Centre's 3.25 m) came out as either from one pixel to the next, and its windows were static. So none lies there: moved up to 8 mm.
export function steady(y) { const v = y * 10 + 0.5, k = Math.floor(v); return (k + Math.min(0.92, Math.max(0.08, v - k)) - 0.5) / 10; }
let LAMPS = [], DECKS = [], FIRES = [], level = new Float32Array(0);

// Rebuild the map from the world just built: lamps [[x, headY, z, groundY, strength?]] (strength 1 when left out),
// frontage (city.js: lit-able ground storeys' walls) and the CBD's awnings.
// The sums are done on a thread of their own (night-worker.js): the map is dark until they land, well before the loading card lifts, and
// a map built again keeps the last one's light until then.
let job = null, landed = false;
export function buildNightLight({ lamps = [], frontage = [], awnings = null, origin = [0, 0], signals = null, deckLights = [], fires = [] } = {}) {
  ensure();
  const x0 = -S.NX * S.DX / 2, z0 = -S.NY * S.DX / 2;
  buildSignalHeads(signals, origin);
  LAMPS = lamps; DECKS = deckLights; FIRES = fires; level = new Float32Array(lamps.length).fill(1); patches.clear(); landed = false;
  stats = { lamps: lamps.length, frontage: frontage.length, awnings: awnings?.length || 0, deckLights: deckLights.length };
  const input = { res, NX, NZ, x0, z0, lamps, deckLights, fires, origin, awnings, frontage: frontage.map(({ ax, az, bx, bz, nx, nz, cellW, bid, power, whole }) => ({ ax, az, bx, bz, nx, nz, cellW, bid, power, whole })) };
  job?.terminate();
  const land = d => {
    job?.terminate(); job = null; landed = true;
    uMap.value.set(x0, z0, 1 / SPAN_X, 1 / SPAN_Z);
    data = tex.image.data = d; tex.needsUpdate = true;
    if (loading()) uploadEarly(tex);           // 17 MB: up to the GPU before the first frame (render/engine.js)
  };
  shops = { frontage: input.frontage, awnings, origin }; sources = null; stale.clear();
  try {
    job = new Worker(new URL("./night-worker.js", import.meta.url), { type: "module" });
    job.onmessage = e => land(e.data);
    job.onerror = e => { console.warn("night light on the main thread:", e.message || "worker"); land(nightSum(input)); };
    job.postMessage(input);
  } catch (e) { console.warn("night light on the main thread:", e.message); land(nightSum(input)); }
}
let stats = null;
// For console checks: what went in, and the stored light at a world point.
export const nightLightInfo = (x, z) => ({ ...stats, at: x == null ? null : (k => [data[k * 4], data[k * 4 + 1], data[k * 4 + 2], data[k * 4 + 3]])(Math.floor((z - uMap.value.y) / res) * NX + Math.floor((x - uMap.value.x) / res)) });

// ---- reflections of the sources in wet paving ----
// Wet ground at a point p mirrors what lies along the view ray reflected in its own surface (r, from the ground's
// real normal: on a bank rising toward or above the eye a level mirror sent r nowhere sensible). Followed up to a
// lamp head's height (LAMP_H over p), r lands at a point on the map, and the nearest-lamp offsets (B, A) read there
// name the lamp whose reflection could fall at p; its glossy highlight is then worked out (GGX with Smith's
// shadowing, the lamp as a point source), so a wet street draws each lamp out toward the eye as a streak, and a
// puddle as a sharper image. The highlight is shaped by how far r lands from that lamp (`REFL_R` along the view,
// `REFL_W` across it; shorter on rougher ground), brightest where r meets it and fading smoothly to nothing: that
// keeps streaks to their lamps and hides the seams where the nearest lamp changes. Seen from eye height, r's landing
// moves about 5.5 times as fast as p, along the view and across it alike, so a mask n times longer than wide is
// n times longer than wide on the ground, and that foreshortens to about n / 5 on screen: at 15 by 3.2 m (and
// capped at 1.1, so its middle was flat) every lamp left a round white disc on wet paving, and bloom spread them
// into a haze (Queen Street Mall at night in rain). At 18 by 1.1 m, a soft peak and a cap of 0.45 they are streaks
// running toward the eye. Lit shops are read from the spill (R) where r reaches 1.8 m, only where it is strong (within
// a metre or so of lit glass): a smear of light at the shop's foot; read everywhere, the spill across a mall of lit
// shops mirrored as a pale haze over the whole floor. Gone from higher up than 30 m (the map view). Not on phones.
const LAMP_H = 7.5, LAMP_I = 260, LAMP_CAP = 0.45, REFL_R = [22, 28], REFL_W = [0.9, 0.62];   // reach of a glint (m, at r's landing) along and across the view, smooth … rough
const FAR = [10, 45, 0.6, 0.15, 0.6];   // glints of lamps FAR[0] to FAR[1] m from the eye shrink to FAR[2] along the view and FAR[4] across it, and dim to FAR[3]
// ---- one lamp at a time (world/lampfail.js) ----
// Lamp k (its place in buildNightLight's list) at a share v of its light: the square of the map it can reach is worked out again and that square
// alone sent to the GPU, not the map's 17 MB: at least one a frame, and as many as fit in `ms` (1 to 2 ms each where lamps stand close).
const patches = new Set();
let patch = null, patchN = 0;
export function dimLamp(k, v) { if (LAMPS[k] && level[k] !== v) { level[k] = v; patches.add(k); } }
export const lampLevel = k => level[k];
// Films only (film.js, a shot's `dark`): each lamp's [x, height, z, …], and the light of shops, awnings and lamps taken off the ground
// wherever off(x, z) says so, until the page is loaded again.
export const lampSpots = () => LAMPS;
// `dead`(x, z): a building without power stands there, so what its shops and awnings throw on the ground beside it goes too.
export function blackOut(off, dead) {
  if (!data || !landed) return;
  const by = [2.5, 4.5].flatMap(r => [0, 1, 2, 3, 4, 5, 6, 7].map(a => [r * Math.cos(a * Math.PI / 4), r * Math.sin(a * Math.PI / 4)]));
  for (let j = 0, k = 0; j < NZ; j++) for (let i = 0; i < NX; i++, k += 4) {
    if (!data[k] && !data[k + 1]) continue;
    const x = uMap.value.x + (i + 0.5) * res, z = uMap.value.y + (j + 0.5) * res;
    if (off(x, z)) data[k] = data[k + 1] = 0;
    else if (data[k] && dead && by.some(([dx, dz]) => dead(x + dx, z + dz))) data[k] = 0;
  }
  tex.needsUpdate = true;
}
function makePatch() {
  if (patch) return;
  patchN = Math.ceil(2 * LAMP_REACH / res) + 2;
  patch = new THREE.DataTexture(new Uint8Array(patchN * patchN * 4), patchN, patchN, THREE.RGBAFormat, THREE.UnsignedByteType);
  patch.name = "lamp patch";
}
// ---- shops without power (world/power.js) ----
// What a shop throws on the ground goes out with its building: the map is redone a square at a time, as for a lamp, from the shops and awnings
// near it whose building still has its lights. Only after dark; the squares that changed by day wait for it.
let shops = null, sources = null, squares = null, acc = null, firstMs = 0, sent = 0;
export const shopsState = () => ({ sources: sources?.length ?? null, squares: squares?.size, waiting: stale.size, sent, firstMs });   // console checks
const stale = new Set();
export function shopsChanged(x, z) {                    // a building's power went or came back at a point (world metres)
  if (!sources) return;                                 // (the first look goes over them all)
  for (const [dx, dz] of [[-9, -9], [9, -9], [-9, 9], [9, 9]]) stale.add(squareAt(x + dx, z + dz));
}
const squareAt = (x, z) => Math.max(0, Math.min(Math.ceil(NX / patchN) - 1, Math.floor((x - uMap.value.x) / res / patchN))) + 1000 * Math.max(0, Math.min(Math.ceil(NZ / patchN) - 1, Math.floor((z - uMap.value.y) / res / patchN)));
export function sendShops(deadAt, ms = 1) {
  if (!landed || !shops || !renderer || (sources && !stale.size)) return;
  const t0 = performance.now(), dead = q => deadAt(q.wx - q.nx, q.wz - q.nz) || deadAt(q.wx - 3 * q.nx, q.wz - 3 * q.nz);   // (asked where the facade's shader asks)
  makePatch();
  if (!sources) {
    sources = shopSources(shops); squares = new Map();
    for (const q of sources) {
      const a = squareAt(q.x - q.rad, q.z - q.rad), b = squareAt(q.x + q.rad, q.z + q.rad), off = dead(q);
      for (let j = Math.floor(a / 1000); j <= Math.floor(b / 1000); j++) for (let i = a % 1000; i <= b % 1000; i++) {
        const k = i + 1000 * j; let l = squares.get(k); if (!l) squares.set(k, l = []); l.push(q); if (off) stale.add(k);
      }
    }
    firstMs = performance.now() - t0; return;           // (that is enough for one frame)
  }
  const D = patch.image.data, x0 = uMap.value.x, z0 = uMap.value.y, at = new THREE.Vector2(); acc ||= new Float32Array(patchN * patchN);
  for (const k of stale) {
    stale.delete(k);
    const near = squares.get(k); if (!near) continue;
    const i0 = (k % 1000) * patchN, j0 = Math.floor(k / 1000) * patchN, iN = Math.min(patchN, NX - i0), jN = Math.min(patchN, NZ - j0);
    acc.fill(0);
    for (const q of near) {
      if (dead(q)) continue;
      const a0 = Math.max(0, Math.floor((q.x - q.rad - x0) / res) - i0), a1 = Math.min(iN - 1, Math.ceil((q.x + q.rad - x0) / res) - i0);
      const b0 = Math.max(0, Math.floor((q.z - q.rad - z0) / res) - j0), b1 = Math.min(jN - 1, Math.ceil((q.z + q.rad - z0) / res) - j0);
      for (let j = b0; j <= b1; j++) for (let i = a0; i <= a1; i++) { const v = q.fn(x0 + (i0 + i + 0.5) * res, z0 + (j0 + j + 0.5) * res); if (v > 0) acc[j * patchN + i] += v; }
    }
    for (let j = 0; j < jN; j++) for (let i = 0; i < iN; i++) data[((j0 + j) * NX + i0 + i) * 4] = Math.min(255, Math.round(acc[j * patchN + i] / MAX * 255));
    // (The square sent is always a whole one: at the map's far edges it starts further in.)
    const i1 = Math.min(i0, NX - patchN), j1 = Math.min(j0, NZ - patchN);
    for (let j = 0; j < patchN; j++) { const o = ((j1 + j) * NX + i1) * 4; D.set(data.subarray(o, o + patchN * 4), j * patchN * 4); }
    patch.needsUpdate = true;
    renderer.copyTextureToTexture(patch, tex, null, at.set(i1, j1)); sent++;
    if (performance.now() - t0 > ms) break;
  }
}
export function sendLamps(ms = 2) {
  if (!landed || !patches.size || !renderer) return;
  makePatch();
  const x0 = uMap.value.x, z0 = uMap.value.y, near2 = (2 * LAMP_REACH + 2) ** 2, at = new THREE.Vector2(), D = patch.image.data;
  const t0 = performance.now(), by = [];
  for (const k of patches) {
    patches.delete(k);
    const [lx, , lz] = LAMPS[k];
    const i0 = Math.min(NX - patchN, Math.max(0, Math.floor((lx - LAMP_REACH - x0) / res))), j0 = Math.min(NZ - patchN, Math.max(0, Math.floor((lz - LAMP_REACH - z0) / res)));
    by.length = 0; for (let i = 0; i < LAMPS.length; i++) if (level[i] > 0 && (LAMPS[i][0] - lx) ** 2 + (LAMPS[i][2] - lz) ** 2 < near2) by.push(i);
    const decks = DECKS.filter(l => (l[0] - lx) ** 2 + (l[2] - lz) ** 2 < near2);
    for (let j = 0; j < patchN; j++) for (let i = 0; i < patchN; i++) {
      const px = x0 + (i0 + i + 0.5) * res, pz = z0 + (j0 + j + 0.5) * res, q = ((j0 + j) * NX + i0 + i) * 4;
      let g = 0, best = LAMP_REACH * LAMP_REACH, bx = -128, bz = -128;
      for (const n of by) {
        const l = LAMPS[n], dx = l[0] - px, dz = l[2] - pz, r2 = dx * dx + dz * dz;
        if (r2 < poolR(l) ** 2) g += pool(l, px, pz) * level[n];
        if (level[n] > 0.5 && r2 < best) { best = r2; bx = Math.round(dx / LAMP_REACH * 127); bz = Math.round(dz / LAMP_REACH * 127); }
      }
      for (const l of decks) if ((l[0] - px) ** 2 + (l[2] - pz) ** 2 < deckR(l) ** 2) g += deckPool(l, px, pz);
      for (const l of FIRES) if ((l[0] - px) ** 2 + (l[2] - pz) ** 2 < l[4] ** 2) g += firePool(l, px, pz);
      data[q + 1] = Math.min(255, Math.round(g / MAX * 255)); data[q + 2] = bx + 128; data[q + 3] = bz + 128;
      const e = (j * patchN + i) * 4;
      D[e] = data[q]; D[e + 1] = data[q + 1]; D[e + 2] = data[q + 2]; D[e + 3] = data[q + 3];
    }
    patch.needsUpdate = true;
    renderer.copyTextureToTexture(patch, tex, null, at.set(i0, j0));
    if (performance.now() - t0 > ms) break;
  }
}

// The glossy highlight at p (ground normal n, unit vector v to the eye) of a point source at (lxz, p.y + H): GGX D
// with roughness a, Smith's shadowing and masking (Schlick's form, k = a / 2: without it the highlight grew without
// bound at grazing angles and stood up the far side of every lamp as a spike), Fresnel from water's 0.02, times n·l
// over the squared distance. Linear radiance per unit intensity.
function glint(p, n, v, lxz, H, a) {
  const L = vec3(lxz.x, p.y.add(H), lxz.y), toL = L.sub(p), dist2 = dot(toL, toL).max(1);
  const l = toL.div(dist2.sqrt()), h = normalize(v.add(l));
  const a2 = a.mul(a), nh = dot(n, h).max(0), den = nh.mul(nh).mul(a2.sub(1)).add(1);
  const D = a2.div(den.mul(den).mul(Math.PI));
  const F = float(1).sub(dot(v, h).max(0)).pow(5).mul(0.98).add(0.02);
  const k = a.mul(0.5), nv = dot(n, v).max(0), nl = dot(n, l).max(0);
  const vis = float(0.25).div(nv.mul(k.oneMinus()).add(k).mul(nl.mul(k.oneMinus()).add(k)));
  return D.mul(F).mul(vis).mul(nl).div(dist2);
}

// Where the reflected ray r from p reaches H above p (horizontal), capped 200 m out.
const along = (p, r, H) => p.xz.add(r.xz.mul(min(float(H).div(r.y.max(0.005)), 200)));

// Wet paving's reflections at night (linear, before uNight): a = roughness of the wet film (0.04 a puddle … 0.14
// wet asphalt); n the ground's normal (world).
export function nightReflect(a, n = normalWorld, grit = float(1)) {   // grit: how the ground's grain breaks a streak up (0 … about 1.5)
  ensure();
  const p = positionWorld, e = cameraPosition.y.sub(p.y), d = p.xz.sub(cameraPosition.xz);
  const v = normalize(cameraPosition.sub(p)), nv = dot(n, v), r = reflect(v.negate(), n);
  // Nothing when the ground faces away or the reflected ray runs back into the ground.
  const seen = smoothstep(0.0, 0.05, nv).mul(smoothstep(0.0, 0.04, r.y));
  // The nearest lamp to where r reaches a head's height, read at its texel's centre (exact under linear filtering),
  // and how far r landed from it, along the view (where a streak runs) and across it. Looked up at five points
  // 7 m apart along the view, keeping the brightest: from one point alone a streak was cut off in a hard, stepped
  // line where the next lamp became the nearest (the map's 1 m texels), so streaks had to be kept to round blobs. (Three
  // points held 12 m of it: pale ovals floating on the paving, flat inside, as the cap cut every one to the same brightness.)
  const tL = along(p, r, LAMP_H), dh = normalize(r.xz.add(vec2(1e-5, 0))), rough = smoothstep(0.04, 0.14, a);
  const RA0 = mix(float(REFL_R[0]), float(REFL_R[1]), rough), RC0 = mix(float(REFL_W[0]), float(REFL_W[1]), rough);
  const lampAt = (k) => {
    const cellI = floor(tL.add(dh.mul(k)).sub(uMap.xy).div(res)).add(0.5), cell = cellI.mul(res).add(uMap.xy);
    const lt = texture(tex, cellI.mul(res).mul(uMap.zw));
    const lxz = cell.add(lt.ba.mul(255).sub(128).div(127).mul(LAMP_REACH)), o = tL.sub(lxz);
    // A lamp far from the eye leaves a shorter, dimmer glint (`FAR`). Seen from eye height, a glint 8–12 m off is
    // the mirror image of a lamp 45–70 m away; the glint's cap made every one as bright as a near lamp's, and they
    // stood on the paving as floating white drops, brighter than the lamps' own pools.
    const far = smoothstep(FAR[0], FAR[1], lxz.sub(cameraPosition.xz).length());
    const RA = RA0.mul(mix(float(1), float(FAR[2]), far)), RC = RC0.mul(mix(float(1), float(FAR[4]), far));
    const qa = dot(o, dh).div(RA), qc = o.x.mul(dh.y).sub(o.y.mul(dh.x)).div(RC);
    const q = qa.mul(qa).add(qc.mul(qc));   // (pow of a negative base is undefined in WGSL)
    const tail = q.min(1).oneMinus(), reach = tail.mul(tail).mul(tail).mul(lt.b.greaterThan(0.002).select(float(1), float(0)));
    const g = glint(p, n, v, lxz, float(LAMP_H), a).mul(LAMP_I);
    return g.div(g.div(LAMP_CAP * 1.5).add(1)).mul(reach).mul(mix(float(1), float(FAR[3]), far));
  };
  // Rougher ground: a dimmer, shorter streak.
  const lamp = max(lampAt(0), max(max(lampAt(-7), lampAt(7)), max(lampAt(-14), lampAt(14)))).mul(mix(float(1), float(0.85), rough)).mul(grit);
  const spill = texture(tex, along(p, r, 1.8).sub(uMap.xy).mul(uMap.zw)).r.mul(MAX);
  const shop = smoothstep(0.35, 1.1, spill).mul(spill.min(1.2));
  const fres = float(1).sub(nv.max(0)).pow(5).mul(0.98).add(0.02);
  const near = smoothstep(8, 30, e).oneMinus().mul(smoothstep(120, 220, d.length()).oneMinus()).mul(seen);
  return lampRGB(1, 0.8, 0.56).mul(lamp).add(vec3(1, 0.88, 0.72).mul(shop.mul(0.25).mul(fres)).mul(grit.mul(0.2).add(0.8)))   // (a wide glow: broken up as much it read as camouflage)
    .add(signalReflect(p, n, v, r, d, a).mul(grit.mul(0.7).add(0.3))).mul(near);
}

// The lamps mirrored in floodwater where it has no mirror of its own (phones and the lowest level: water/surface.js), as wet
// paving mirrors them but far cheaper: two reads of the map and no highlight model. n: the rippled surface (world), so
// a streak breaks up in the waves as a real one does. The light at each lamp's mirror image, 0 … 1, before Fresnel.
// clear(xz, h): how much of a lamp h m up at xz can be seen from here past the buildings (standin.js).
export function lampStreaks(n, clear = null) {
  ensure();
  const p = positionWorld, d = p.xz.sub(cameraPosition.xz), dh = normalize(d.add(vec2(1e-5, 0)));
  const r = reflect(normalize(p.sub(cameraPosition)), n), t = along(p, vec3(r.x, r.y.abs(), r.z), LAMP_H);   // (a ray sent down meets the next wave and comes back up)
  const lampAt = k => {
    const cellI = floor(t.add(dh.mul(k)).sub(uMap.xy).div(res)).add(0.5), lt = texture(tex, cellI.mul(res).mul(uMap.zw));
    const lxz = cellI.mul(res).add(uMap.xy).add(lt.ba.mul(255).sub(128).div(127).mul(LAMP_REACH)), o = t.sub(lxz), D = lxz.sub(cameraPosition.xz).length();
    // As long as the waves draw it out (a share of how far off the lamp is) and about as wide as its head.
    // (A film draws every small wave, so there the lamp is near its own size and the waves break its light into dashes.)
    const qa = dot(o, dh).div(FILM ? D.mul(0.05).clamp(0.8, 3) : D.mul(0.4).clamp(5, 24)), qc = o.x.mul(dh.y).sub(o.y.mul(dh.x)).div(FILM ? D.mul(0.006).add(0.3) : D.mul(0.012).add(0.4));
    // By the light under it (the lamps' channel at its foot): small lamps over doors, lower than this takes them to be, don't count.
    const foot = smoothstep(0.5, 1, texture(tex, lxz.sub(uMap.xy).mul(uMap.zw)).g.mul(MAX));
    const q = qa.mul(qa).add(qc.mul(qc));
    const light = (FILM ? smoothstep(0.45, 1, q).oneMinus() : smoothstep(0, 1, q).oneMinus().pow(2)).mul(foot).mul(step(0.002, lt.b)).mul(smoothstep(...(FILM ? [150, 260] : [50, 120]), D).oneMinus()).toVar();
    if (clear) If(light.greaterThan(0.004), () => { light.mulAssign(clear(lxz, LAMP_H)); });
    return light;
  };
  return FILM ? max(lampAt(0), max(lampAt(-7), lampAt(7))) : max(lampAt(-7), lampAt(7));   // (a film's lamps are small: where two stand close, both looks found the other one)
}

// ---- traffic signals: coloured light round the viewer ----
// Each vehicle lantern throws a pool of its lit colour on the road in front of it, toward the traffic it faces, and
// each pedestrian lantern a small one under it: the left half of one texture, 0.75 m texels over 192 m round the
// focus, RGB colour × strength (0 … SIG_MAX). The right half holds, per texel, the nearest lit vehicle lantern within
// 30 m (offset in R and G, its colour in B, its height in A), for its highlight in wet paving, as the lamps. Not on
// phones.
const SIG_N = 256, SIG_RES = 0.75, SIG_SPAN = SIG_N * SIG_RES, SIG_MAX = 3, SN_REACH = 30;
const sigData = new Uint8Array(2 * SIG_N * SIG_N * 4);
const sigTex = new THREE.DataTexture(sigData, 2 * SIG_N, SIG_N, THREE.RGBAFormat, THREE.UnsignedByteType);
sigTex.magFilter = sigTex.minFilter = THREE.LinearFilter;
sigTex.needsUpdate = true;
const uSig = uniform(new THREE.Vector4(0, 0, 1 / SIG_SPAN, 0));      // x0, z0, 1 / span, on
let sigHeads = [], sigAt = null, sigT = -1;
const SIG_COL = [[0.1, 1, 0.55], [1, 0.55, 0.05], [1, 0.08, 0.03]];   // green, amber, red (linear)
const PED_COL = [[0.85, 0.95, 1], [1, 0.12, 0.05]];                 // walking man, red man

function buildSignalHeads(signals, origin) {
  sigHeads = []; sigAt = null; uSig.value.w = 0;
  if (!signals || quality === "low") return;
  for (const s of signals) {
    const x = s[0] - origin[0], z = s[1] - origin[1], arm = s[2];
    for (let k = 5; k < s.length; k += 5) {
      const [type, fx, fz, g, ph] = s.slice(k, k + 5);
      if (type === 3) sigHeads.push({ ped: true, x: x + fx * 0.2, z: z + fz * 0.2, fx, fz, g, ph });
      else if (type === 2) sigHeads.push({ ped: false, x: x + s[3] * (arm - 0.3), z: z + s[4] * (arm - 0.3), fx, fz, g, ph, y: 5 });
      else sigHeads.push({ ped: false, x: x + fx * 0.2, z: z + fz * 0.2, fx, fz, g, ph, y: 3.2 });
    }
  }
}

// What is under cover from the rain (cover.js) rides in the left half's fourth channel: wanted by day too, but only while
// the ground is wet or it rains (rain).
const uCover = uniform(0);
let cover = null;
// Each frame (world/index.js) with the point to centre on (null: off). Splats again a few times a second, or when
// the focus has moved a sixth of the window. Nothing by day, but for the shelter in the rain, drawn again only as you move.
export function updateSignalGlow(fx, fz, rain = false) {
  const lit = sigHeads.length > 0 && uNight.value >= 0.02;
  if (fx == null || !(lit || rain)) { uSig.value.w = 0; uCover.value = 0; sigAt = null; cover = null; return; }
  const t = performance.now() / 1000;
  const moved = !sigAt || Math.abs(fx - sigAt[0]) > SIG_SPAN / 6 || Math.abs(fz - sigAt[1]) > SIG_SPAN / 6, shelter = moved || rain !== !!cover;
  if (!shelter && (!lit || t - sigT < 0.25) && (lit || !uSig.value.w)) return;
  sigT = t;
  if (moved) sigAt = [fx, fz];
  if (shelter) cover = rain ? coverWindow(sigAt[0] - SIG_SPAN / 2, sigAt[1] - SIG_SPAN / 2, SIG_N, SIG_RES) : null;
  uCover.value = cover ? 1 : 0;
  const x0 = sigAt[0] - SIG_SPAN / 2, z0 = sigAt[1] - SIG_SPAN / 2, W2 = 2 * SIG_N;
  const acc = new Float32Array(SIG_N * SIG_N * 3), best = new Float32Array(SIG_N * SIG_N).fill(Infinity);
  sigData.fill(0);
  const blink = Math.floor(t * 2) % 2 === 0;
  const range = (c, rad, o) => [Math.max(0, Math.floor((c - rad - o) / SIG_RES)), Math.min(SIG_N - 1, Math.floor((c + rad - o) / SIG_RES))];
  const put = (cx, cz, rad, col, fn) => {
    const [i0, i1] = range(cx, rad, x0), [j0, j1] = range(cz, rad, z0);
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const v = fn(x0 + (i + 0.5) * SIG_RES - cx, z0 + (j + 0.5) * SIG_RES - cz);
      if (v <= 0) continue;
      const q = (j * SIG_N + i) * 3;
      acc[q] += col[0] * v; acc[q + 1] += col[1] * v; acc[q + 2] += col[2] * v;
    }
  };
  for (const h of lit ? sigHeads : []) {
    if (h.x < x0 - SN_REACH || h.x > x0 + SIG_SPAN + SN_REACH || h.z < z0 - SN_REACH || h.z > z0 + SIG_SPAN + SN_REACH) continue;
    if (deadSignals.has(h.g)) continue;                      // its junction has lost its power (lampfail.js)
    if (h.ped) {
      const w = walkState(h.g, h.ph, t), col = w === 0 ? PED_COL[0] : w === 2 || blink ? PED_COL[1] : null;
      if (col) put(h.x, h.z, 2.2, col, (dx, dz) => 0.12 * (1 - sstep(0.4, 2.2, Math.hypot(dx, dz))));
      continue;
    }
    const st = signalState(h.g, h.ph, t), col = SIG_COL[st];
    // A pool 1–9 m in front of the lantern, wider as it goes, brightest about 3 m out.
    const a = h.y > 4 ? 0.35 : 0.2;
    put(h.x + h.fx * 4, h.z + h.fz * 4, 7, col, (dx, dz) => {
      const along = dx * h.fx + dz * h.fz + 4, across = Math.abs(dz * h.fx - dx * h.fz);
      if (along < 0) return 0;
      const wdt = 1 + along * 0.45;
      return a * (1 - sstep(0.5 * wdt, wdt, across)) * sstep(0, 1.5, along) * (1 - sstep(4, 8.5, along));
    });
    // Nearest lit lantern, in the right half.
    const [i0, i1] = range(h.x, SN_REACH, x0), [j0, j1] = range(h.z, SN_REACH, z0);
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const dx = h.x - (x0 + (i + 0.5) * SIG_RES), dz = h.z - (z0 + (j + 0.5) * SIG_RES), r2 = dx * dx + dz * dz, k = j * SIG_N + i;
      if (r2 > SN_REACH * SN_REACH || r2 >= best[k]) continue;
      best[k] = r2;
      const q = (j * W2 + SIG_N + i) * 4;
      sigData[q] = Math.round(dx / SN_REACH * 127) + 128; sigData[q + 1] = Math.round(dz / SN_REACH * 127) + 128;
      sigData[q + 2] = 1 + st; sigData[q + 3] = Math.round(h.y * 20);
    }
  }
  for (let j = 0; j < SIG_N; j++) for (let i = 0; i < SIG_N; i++) {
    const q = (j * SIG_N + i) * 3, o = (j * W2 + i) * 4;
    for (let c = 0; c < 3; c++) sigData[o + c] = Math.min(255, Math.round(acc[q + c] / SIG_MAX * 255));
    if (cover) sigData[o + 3] = cover[j * SIG_N + i];
  }
  uSig.value.set(x0, z0, 1 / SIG_SPAN, lit ? 1 : 0);
  sigTex.needsUpdate = true;
}

const sigUv = xz => xz.sub(uSig.xy).mul(uSig.z);
const inSig = uv => uv.x.greaterThan(0).and(uv.x.lessThan(1)).and(uv.y.greaterThan(0)).and(uv.y.lessThan(1)).select(uSig.w, float(0));
// The signals' coloured light at a world point (xz node): linear, before uNight. Clamped short of the seam.
export function signalGlowAt(xz) { const u = sigUv(xz); return texture(sigTex, vec2(u.x.clamp(0, 0.998).mul(0.5), u.y)).rgb.mul(SIG_MAX).mul(inSig(u)); }
// Under cover from the rain at a world point: 0 open … 1 sheltered, the edge ragged by `rag` (−0.5 … 0.5). Fades out at the window's edge.
export function shelterAt(xz, rag = float(0)) {
  const u = sigUv(xz), m = max(u.sub(0.5).abs().x, u.sub(0.5).abs().y);
  return smoothstep(0.22, 0.4, texture(sigTex, vec2(u.x.clamp(0, 0.998).mul(0.5), u.y.clamp(0, 1))).a.add(rag.mul(0.16))).mul(smoothstep(0.46, 0.5, m).oneMinus()).mul(uCover);
}
// The same height read smoothly, for a surface that asks what stands over it (bridge decks): 0 under open sky, fading out at the picture's rim.
export function coverOver(xz) {
  const u = sigUv(xz), m = max(u.sub(0.5).abs().x, u.sub(0.5).abs().y);
  return texture(sigTex, vec2(u.x.clamp(0, 0.998).mul(0.5), u.y.clamp(0, 1))).a.mul(255).sub(128).max(0).div(5).mul(smoothstep(0.46, 0.5, m).oneMinus()).mul(uCover);
}
// The cover's height over the ground there (m; over the river, from a level of 0), or 0: read at the texel, for falling rain (vertex stage).
export function clearanceNode(xz) {
  const u = sigUv(xz), m = max(u.sub(0.5).abs().x, u.sub(0.5).abs().y), c = floor(u.clamp(0, 0.999).mul(SIG_N)).add(0.5);
  const a = texture(sigTex, vec2(c.x.div(2 * SIG_N), c.y.div(SIG_N)), 0).a.mul(255);
  return a.sub(128).max(0).div(5).mul(m.lessThan(0.5).select(uCover, float(0)));
}
// Their highlights in wet paving: the nearest lit lantern to where a 4 m one would be mirrored here, as the lamps.
function signalReflect(p, n, v, r, d, a) {
  const t = along(p, r, 4), u = sigUv(t), dh = normalize(r.xz.add(vec2(1e-5, 0)));
  // Looked up at three points along the view, keeping the brightest, as the lamps: from one alone a streak ended in a hard flat
  // edge where the next lantern became the nearest. Narrow, dying away to its ends, and never flat: a wide even patch read as a
  // coloured lump lying on the road.
  const at = k => {
    const cellI = floor(t.add(dh.mul(k)).sub(uSig.xy).div(SIG_RES)).clamp(0, SIG_N - 1).add(0.5), cell = cellI.mul(SIG_RES).add(uSig.xy);
    const q = texture(sigTex, vec2(cellI.x.add(SIG_N).div(2 * SIG_N), cellI.y.div(SIG_N))), code = q.b.mul(255);
    const lxz = cell.add(q.rg.mul(255).sub(128).div(127).mul(SN_REACH));
    const col = code.lessThan(1.5).select(vec3(...SIG_COL[0]), code.lessThan(2.5).select(vec3(...SIG_COL[1]), vec3(...SIG_COL[2])));
    const o = t.sub(lxz), qa = dot(o, dh).div(10), qc = o.x.mul(dh.y).sub(o.y.mul(dh.x)).div(0.75), tail = qa.mul(qa).add(qc.mul(qc)).min(1).oneMinus();
    const g = glint(p, n, v, lxz, q.a.mul(255 / 20), a).mul(400);
    return col.mul(g.div(g.div(1.9).add(1))).mul(tail.mul(tail)).mul(code.greaterThan(0.5).select(inSig(u), float(0)));
  };
  // Not at your feet: a lantern a few metres off, at roughness 0.14, threw a wide coloured blob round the viewer.
  return max(at(0), max(at(-7), at(7))).mul(smoothstep(4, 12, d.length()));
}
