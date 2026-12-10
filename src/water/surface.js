// Water surface. A grid at twice the model's resolution is lifted on the GPU to the water surface from the
// field texture (field.js), with normals from the same field. Two looks share that geometry:
//   realistic  muddy floodwater: depth darkens and thickens it, ripples drift with the modelled flow, foam
//              where water runs fast or thins out at the shore, rain rings, sky reflections
//   depth map  the model's true cells: each 6 m cell flat-coloured in the legend's depth bands, cell edges
//              drawn, no smoothing, no ripples. This is the honest view of what the model computed.
import * as THREE from "three/webgpu";
import {
  textureLoad, ivec2, vec2, vec3, float, uniform, positionLocal, positionWorld, varying, transformNormalToView,
  normalize, mix, smoothstep, clamp, floor, fract, min, max, abs, length, time, mx_noise_vec3, mx_noise_float,
  hash, select, color, step, cameraPosition,
} from "three/tsl";
import { S } from "../sim/solver.js";
// Note: WGSL leaves smoothstep undefined when low >= high, so falling edges are written 1 − smoothstep(lo, hi, x).
import { W, cellX, cellZ } from "../world/layout.js";
import { buildField, updateField } from "./field.js";
import { extentOverlay } from "../world/extent.js";
import { uNight } from "../render/sky.js";
import { params } from "../render/engine.js";

// Floodwater colour. Real Brisbane floodwater is brown with silt, but from above brown water read as dirt, so
// it is drawn blue, as maps draw water: pale in the shallows, deeper blue with depth. ?silt shows the silty brown.
export const SILT = params.has("silt");
if (SILT) document.body.classList.add("silt");   // the legend's ramp follows
const PAL = SILT ? { shallow: "#b4a179", mid: "#907e56", deep: "#736440", far: "#8f6a2c" }
  : { shallow: "#a3c8d4", mid: "#5f98b3", deep: "#356b90", far: "#3f80b4" };

export const uRain = uniform(0);       // 0 dry … 1 heavy rain, set by rain.js
export const uWalk = uniform(0);       // 1 in walk mode: at eye level the grazing sky reflection would wash the water out
const uVex = uniform(1);
let mesh, mats = {}, mode = "real";

const SUB = 2;                          // surface vertices per model cell along each axis

// Bilinear and nearest reads of the field texture at grid coordinates (cell centres on whole numbers).
function sampler(tex) {
  const top = vec2(S.NX - 1, S.NY - 1);
  const load = g => textureLoad(tex, ivec2(g));
  const bilinear = g => {
    const gc = clamp(g, vec2(0), top), g0 = floor(gc), f = gc.sub(g0), g1 = min(g0.add(1), top);
    const a = load(g0), b = load(vec2(g1.x, g0.y)), c = load(vec2(g0.x, g1.y)), d = load(g1);
    return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
  };
  const nearest = g => load(clamp(floor(g.add(0.5)), vec2(0), top));
  return { bilinear, nearest };
}
const toGrid = xz => vec2(xz.x.div(S.DX).add((S.NX - 1) / 2), xz.y.div(S.DX).add((S.NY - 1) / 2));

// Shared vertex stage: lift each vertex to the surface; normal from central differences of the surface.
function lift(m, F) {
  const g = toGrid(positionLocal.xz), e = 0.5;
  m.positionNode = vec3(positionLocal.x, F.bilinear(g).x.mul(uVex), positionLocal.z);
  const eL = F.bilinear(g.sub(vec2(e, 0))).x, eR = F.bilinear(g.add(vec2(e, 0))).x;
  const eU = F.bilinear(g.sub(vec2(0, e))).x, eD = F.bilinear(g.add(vec2(0, e))).x;
  return varying(normalize(vec3(eL.sub(eR).mul(uVex), float(S.DX), eU.sub(eD).mul(uVex))));
}

function realistic(tex) {
  const F = sampler(tex), m = new THREE.MeshPhysicalNodeMaterial({ transparent: true, metalness: 0, ior: 1.333 });
  const nBase = lift(m, F);
  const p = positionWorld.xz, f = F.bilinear(toGrid(p));
  const h = f.y, vel = vec2(f.z, f.w), speed = length(vel);

  // Flow map: two noise layers dragged along the velocity, cross-faded so neither stretches for long.
  const cyc = time.mul(0.35), period = 1 / 0.35;
  const ph0 = fract(cyc), ph1 = fract(cyc.add(0.5)), w0 = abs(ph0.mul(2).sub(1)).oneMinus();
  const layer = (ph, seed, freq) => mx_noise_vec3(vec3(p.sub(vel.mul(ph.mul(period))).mul(freq), time.mul(0.12).add(seed))).xy;
  const flowed = (seed, freq) => mix(layer(ph1, seed + 7, freq), layer(ph0, seed, freq), w0);
  const ripple = flowed(0, 0.45).add(flowed(3, 1.6).mul(0.6)).mul(clamp(speed.mul(0.09), 0, 0.2).add(0.045));

  // Rain: a ring expanding in some 1.6 m cells each cycle; more cells light up as rain gets heavier.
  const q = p.div(1.6), id = floor(q), fq = fract(q);
  const r1 = hash(id.x.mul(127.1).add(id.y.mul(311.7))), r2 = hash(id.x.mul(269.5).add(id.y.mul(183.3)));
  const cycR = time.mul(0.9).add(r1), ph = fract(cycR);
  const on = step(hash(id.x.mul(17.3).add(id.y.mul(31.9)).add(floor(cycR).mul(7.7))), uRain.mul(0.55));
  const dv = fq.sub(vec2(r1, r2).mul(0.5).add(0.25)), dist = length(dv);
  const ring = smoothstep(0, 0.07, abs(dist.sub(ph.mul(0.45)))).oneMinus().mul(ph.oneMinus()).mul(on);
  const rings = dv.div(max(dist, 0.001)).mul(ring).mul(0.18);

  const pert = ripple.add(rings);
  m.normalNode = transformNormalToView(normalize(nBase.add(vec3(pert.x, 0, pert.y))));

  // Seen from the map (far), floodwater in a street read as grey paving: the sky's reflection and a thin film's
  // transparency took its colour. From afar it is drawn as the map shows water: a richer ochre, less mirror,
  // shallow water more opaque, and a pale wrack line where it meets dry ground. At street level (near, walk
  // mode) it stays as it was.
  const far = smoothstep(220, 900, positionWorld.sub(cameraPosition).length());
  // Colour: pale shallows, deeper blue with depth (silty brown with ?silt).
  let col = mix(color(PAL.shallow), color(PAL.mid), smoothstep(0, 0.8, h));
  col = mix(col, color(PAL.deep), smoothstep(0.8, 3.5, h));
  col = mix(col, color(PAL.far), far.mul(0.6));
  // Close up (walking, or zoomed right in) the map's pale blue read as painted plastic: water there is a darker,
  // greyer blue that the sky's reflection lightens toward the distance, and the ground shows through shallows.
  if (!SILT) col = mix(col, mix(color("#35606f"), color("#1a3a4a"), smoothstep(0, 1.5, h)), far.oneMinus().mul(0.85));
  // Foam: fast water and the thin edge, broken up by flowing noise.
  const foamN = mix(mx_noise_float(vec3(p.sub(vel.mul(ph1.mul(period))).mul(0.8), 5)), mx_noise_float(vec3(p.sub(vel.mul(ph0.mul(period))).mul(0.8), 9)), w0).mul(0.5).add(0.5);
  const fade = smoothstep(0.003, 0.03, h);
  const shore = smoothstep(0.006, 0.07, h).oneMinus().mul(fade).mul(far.mul(0.55).add(0.1));
  const foam = clamp(max(max(smoothstep(0.9, 2.2, speed), smoothstep(0.006, 0.035, h).oneMinus().mul(0.45)).mul(smoothstep(0.35, 0.75, foamN)), shore), 0, 1);
  const ov = extentOverlay(mix(col, color("#ece6d4"), foam), positionWorld);
  m.colorNode = ov.col;
  m.roughnessNode = max(mix(mix(float(0.07), float(0.3), far), float(0.55), foam), ov.line);
  // At dusk the blue sky it mirrors turned street water grey-blue; mirror less of it after dark.
  m.specularIntensityNode = mix(mix(float(0.9), float(SILT ? 0.45 : 0.5), uWalk), float(0.35), far).mul(uNight.mul(-0.45).add(1));
  const solid = max(far, uNight.mul(0.8));   // at night a see-through film shows nothing, so draw it as from afar
  const thick = SILT ? smoothstep(0, 0.35, h) : smoothstep(0, 0.4, h).mul(far.oneMinus()).add(smoothstep(0, 0.35, h).mul(far)).min(1);
  m.opacityNode = max(max(mix(mix(float(0.25), float(0.75), solid), float(0.95), thick), foam), ov.line).mul(fade);   // near, a film of water reads as a wet sheen; silty water is opaque by 35 cm
  m.envMapIntensity = 1.1;                // water mirrors the sky far more than lawn does
  // After dark floodwater lost its colour against the streets: it carries a little of its own silty colour, as
  // if lit by the city, and the wrack line a little more. Linear light.
  m.emissiveNode = mix(col, color("#ece6d4"), foam).mul(mix(float(0.11), float(0.1), foam)).mul(uNight).mul(fade);
  return m;
}

const BANDS = ["#cfeaf3", "#8cc6e3", "#4a97cf", "#2161a8", "#0e3770"].map(c => color(c));
function depthMap(tex) {
  const F = sampler(tex), m = new THREE.MeshStandardNodeMaterial({ transparent: true, metalness: 0, roughness: 0.65 });
  const nBase = lift(m, F);
  const g = toGrid(positionWorld.xz), h = F.nearest(g).y;
  let col = select(h.lessThan(3), BANDS[3], BANDS[4]);
  col = select(h.lessThan(2), BANDS[2], col);
  col = select(h.lessThan(1), BANDS[1], col);
  col = select(h.lessThan(0.3), BANDS[0], col);
  const e = abs(fract(g.add(0.5)).sub(0.5)), edge = step(0.46, max(e.x, e.y));
  const ov = extentOverlay(col.mul(edge.mul(-0.16).add(1)), positionWorld);
  m.colorNode = ov.col;
  m.normalNode = transformNormalToView(nBase);
  m.opacityNode = max(step(0.02, h).mul(0.9), ov.line.mul(step(0.02, h)));
  return m;
}

export function buildWater(scene) {
  if (mesh) { scene.remove(mesh); mesh.geometry.dispose(); for (const k in mats) mats[k].dispose(); }
  const tex = buildField();
  const vx = (S.NX - 1) * SUB + 1, vz = (S.NY - 1) * SUB + 1, pos = new Float32Array(vx * vz * 3), idx = [];
  for (let b = 0; b < vz; b++) for (let a = 0; a < vx; a++) { const o = (b * vx + a) * 3; pos[o] = cellX(a / SUB); pos[o + 2] = cellZ(b / SUB); }
  for (let b = 0; b < vz - 1; b++) for (let a = 0; a < vx - 1; a++) { const p0 = b * vx + a, p2 = p0 + vx; idx.push(p0, p2, p0 + 1, p0 + 1, p2, p2 + 1); }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  g.setIndex(idx);
  mats = { real: realistic(tex), depth: depthMap(tex) };
  mesh = new THREE.Mesh(g, mats[mode]);
  mesh.frustumCulled = false;           // heights come from the shader, so the CPU bounds are meaningless
  mesh.receiveShadow = true;
  mesh.renderOrder = 2;
  scene.add(mesh);
  updateWater();
}

export function updateWater() { uVex.value = W.vex; updateField(); }

export function setWaterMode(m) { mode = m; if (mesh) mesh.material = mats[m]; }
