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
  hash, select, color, step, cameraPosition, dot, pow, reflector, exp, fwidth,
  Fn, viewportDepthTexture, perspectiveDepthToViewZ, cameraNear, cameraFar, positionView, screenUV,
} from "three/tsl";
import { S } from "../sim/solver.js";
// Note: WGSL leaves smoothstep undefined when low >= high, so falling edges are written 1 − smoothstep(lo, hi, x).
import { W, cellX, cellZ } from "../world/layout.js";
import { buildField, updateField, fieldTex } from "./field.js";
import { extentOverlay } from "../world/extent.js";
import { LOOK, uLook } from "../look/block.js";
import { rippleSlope } from "../look/materials.js";
import { uNight, uSun } from "../render/sky.js";
import { params, quality, camera, MIRROR_SKIP, isLite, renderer, scenePass } from "../render/engine.js";
import { releaseLater } from "../render/release.js";
import { wakeNode } from "./wake.js";
import { onProbeDraw, reflectGlass } from "../render/probe.js";
import { riseNode } from "../world/kerb.js";
import { nightLightAt, signalGlowAt } from "../world/nightlight.js";
import { riverAt, uRiverV, NO_RIVER, buildRiver, showDebris } from "./river.js";
import { gridChunks, chunkMeshes, fitChunks, chooseChunks } from "../world/gridlod.js";
import { reflectLite } from "../world/city.js";

// Floodwater colour depends on how you look at it. On the map it is blue, as maps draw water: from above,
// brown water read as dirt. At street level (walking, or the camera within about 130 m) it is the silty brown real
// Brisbane floodwater is: with the street mirrored in it, blue read as a swimming pool. The whole scene changes
// together, easing over half a second as you zoom or walk in (setSiltView), so no view shows both at once.
// ?silt keeps it brown and ?blue keeps it blue.
export const SILT = params.has("silt"), BLUE = !SILT && params.has("blue");
// Blue (21 Dec 2026): greyer and darker than the first map blue (#a3c8d4 … #3f80b4), which read as a saturated
// painted sheet from the map. farShallow and far: shallow and deep water seen from afar; chan and bank: the
// river's deep channel and its turbid margins from afar (floodwater on land is turbid too, so it matches bank).
export const PAL = { shallow: "#9dbec6", mid: "#62909f", deep: "#365f77", far: "#41708a", farShallow: "#658d97", chan: "#335d74", bank: "#6b9099" };
export const MUD = { shallow: "#b4a179", mid: "#907e56", deep: "#736440", far: "#8f6a2c" };
export const uSilt = uniform(SILT ? 1 : 0);   // 0 blue … 1 silty brown
let siltNow = SILT ? 1 : 0;
document.body.classList.toggle("silt", SILT);   // the legend's ramp follows
// target: 1 close up, 0 on the map; eased by dt (s).
export function setSiltView(target, dt) {
  if (SILT || BLUE) return;
  siltNow += (target - siltNow) * (1 - Math.exp(-dt * 5));
  uSilt.value = siltNow;
  const brown = siltNow > 0.5;
  if (brown !== document.body.classList.contains("silt")) document.body.classList.toggle("silt", brown);
}

export const uRain = uniform(0);       // 0 dry … 1 heavy rain, set by rain.js
export const uWalk = uniform(0);       // 1 in walk mode: at eye level the grazing sky reflection would wash the water out
const uPlane = uniform(-1e4);          // the walk mirror's plane (world y)
const uVex = uniform(1);
let mesh, drawn, vxN, mats = {}, mode = "real", walking = false, mirror = null, mirrorOn = false;   // mesh: the whole grid; drawn: its chunks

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
// Near the viewer the footpath stands 15 cm over the model's ground (kerb.js), so shallow water on it lay under the
// raised skin and vanished: shallow water is lifted by the rise (all of it under 15 cm, none from 40 cm, where the
// surface is level over road and footpath alike, as it should be).
function lift(m, F) {
  const g = toGrid(positionLocal.xz), e = 0.5, fv = F.bilinear(g);
  const rise = riseNode(positionLocal.xz).mul(smoothstep(0.15, 0.4, fv.y).oneMinus());
  m.positionNode = vec3(positionLocal.x, fv.x.mul(uVex).add(rise), positionLocal.z);
  const eL = F.bilinear(g.sub(vec2(e, 0))).x, eR = F.bilinear(g.add(vec2(e, 0))).x;
  const eU = F.bilinear(g.sub(vec2(0, e))).x, eD = F.bilinear(g.add(vec2(0, e))).x;
  return varying(normalize(vec3(eL.sub(eR).mul(uVex), float(S.DX), eU.sub(eD).mul(uVex))));
}

// The Brisbane River in flood, drawn (river.js gives where along and across the channel, the share of the
// current's speed there, pier wakes and eddies; uRiverV the speed itself, from the stage and the slope). In
// channel coordinates (s along, n across), carried downstream with the local speed and cross-faded every few
// seconds like the flow map above:
//   slicks  long smooth bands, 100 m or more by 25 m, glassier and a shade apart, as a fast river shows from above
//   lines   foam and scum drawn out along the current, about a metre wide, in broken lengths
//   boils   water welling up, discs 4–12 m across spreading over 16 s with a ruffled rim, behind piers and in
//           eddies most, a few anywhere the river runs fast (desktop only)
//   chop    ripples carried with the current, stronger as it runs faster, none on a slick (desktop only)
//   wakes   foam trailing from each pier in the river
// Each term is zero off the river (rv.on) and fades before it is too fine for the pixels it lands on.
// map: the look from a height (the map material); walk mode's material (map false) keeps the close-up terms as they
// were at any distance.
function riverLook(p, lite, map = true) {
  const zero = { vel: vec2(0), pert: vec2(0), foam: float(0), tint: float(0), slick: float(0.5), rough: float(0), on: float(0), bands: float(0), turbid: float(0) };
  if (NO_RIVER || S.scene !== "cbd") return zero;
  const rv = riverAt(p), on = rv.on, v = uRiverV.mul(rv.k), across = vec2(rv.dir.y.negate(), rv.dir.x);
  const run = smoothstep(0.3, 1.8, v);
  const fwN = fwidth(rv.n).add(fwidth(rv.s)).mul(0.5).max(0.001);      // metres a pixel
  // Two layers carried downstream and cross-faded, each a new random field every cycle (so the river doesn't run
  // on a treadmill); `sharp` keeps each layer alone for half its life, so lines don't show double.
  const flowing = (T, sharp, fn) => {
    const c = time.div(T), a0 = fract(c), a1 = fract(c.add(0.5)), tri = abs(a0.mul(2).sub(1)).oneMinus();
    const w = sharp ? smoothstep(0.2, 0.8, tri) : tri;
    return mix(fn(rv.s.sub(v.mul(a1.mul(T))), floor(c.add(0.5)).mul(17.3).add(7.1)), fn(rv.s.sub(v.mul(a0.mul(T))), floor(c).mul(17.3)), w);
  };
  const slick = smoothstep(0.02, 0.35, flowing(40, false, (sq, sd) => mx_noise_float(vec2(sq.mul(0.008).add(sd), rv.n.mul(0.04)))));
  // A line where a noise across the river crosses zero, meandering slowly along it (a noise of both would fold
  // back on itself into chevrons); kept to at least a pixel wide and dimmed as it widens; broken into lengths.
  const line = (sq, sd) => {
    const m = mx_noise_float(vec2(sq.mul(0.005).add(sd), rv.n.mul(0.012))).mul(1.4);
    const a = mx_noise_float(vec2(rv.n.mul(0.24).add(m), sd.mul(0.37))), w = max(0.1, fwidth(a).mul(1.2));
    const l = smoothstep(0, w, abs(a)).oneMinus().mul(min(1, float(0.15).div(w)));
    return lite ? l.mul(smoothstep(0.1, 0.45, m)) : l.mul(smoothstep(0.1, 0.55, mx_noise_float(vec2(sq.mul(0.012).add(sd).add(3.3), rv.n.mul(0.07)))));
  };
  // The fine lines are for a close look only: from the map, lines a metre wide kept to a pixel read as white
  // scratches ruled across the river. They give way, as a pixel grows past 8–30 cm, to `bands`: the same current
  // seen from a height, broad soft streaks 10–20 m across and hundreds of metres long, a shade lighter and rougher
  // than the water beside them, never white.
  const fine = map ? smoothstep(0.08, 0.3, fwN).oneMinus() : smoothstep(1.5, 5, fwidth(rv.n)).oneMinus();
  let foam = flowing(12, true, line).mul(run).mul(0.32).mul(fine);
  const bandAt = (sq, sd) => {
    const m = mx_noise_float(vec2(sq.mul(0.0025).add(sd), rv.n.mul(0.006))).mul(1.2);
    const b = smoothstep(-0.05, 0.55, mx_noise_float(vec2(rv.n.mul(0.055).add(m), sq.mul(0.0012).add(sd.mul(0.37)))));
    return lite ? b : b.mul(smoothstep(-0.2, 0.4, mx_noise_float(vec2(sq.mul(0.004).add(sd).add(5.1), rv.n.mul(0.02)))));
  };
  const bands = !map ? float(0) : flowing(30, false, bandAt).mul(run.mul(0.7).add(0.3)).mul(fine.oneMinus()).mul(smoothstep(4, 9, fwN).oneMinus());
  // pier wakes: broken foam trailing the pier (from afar softer, so a wake isn't a bright white smear)
  const wakeN = flowing(6, false, (sq, sd) => mx_noise_float(vec2(sq.mul(0.06).add(sd), rv.n.mul(0.5))));
  foam = max(foam, smoothstep(-0.1, 0.45, wakeN).mul(rv.wake).mul(smoothstep(0.2, 1.2, v)).mul(map ? mix(float(0.6), float(0.15), smoothstep(0.1, 0.6, fwN)) : float(0.6)));
  let pert = vec2(0), boil = float(0);
  if (!lite) {
    const density = clamp(smoothstep(1.2, 3.2, v).mul(0.18).add(rv.wake.mul(0.9)).add(rv.lee.mul(0.35)), 0, 0.85);
    const TB = 16, cB = time.div(TB), b0 = fract(cB), b1 = fract(cB.add(0.5)), wB = abs(b0.mul(2).sub(1)).oneMinus(), C = 28;
    const boilAt = (ph, cyc, seed) => {
      const q = vec2(rv.s.sub(v.mul(ph.mul(TB))), rv.n).div(C), id = floor(q), fq = fract(q);
      const kk = id.x.mul(57.1).add(id.y.mul(113.7)).add(floor(cyc).mul(31.3)).add(seed);
      const dv = fq.sub(vec2(hash(kk.add(1.7)), hash(kk.add(9.2))).mul(0.5).add(0.25)).mul(C), d = length(dv);
      const r = ph.mul(5).add(2).mul(hash(kk.add(4.4)).mul(0.6).add(0.7));
      const live = step(hash(kk), density).mul(ph.mul(Math.PI).sin());
      const disc = smoothstep(0, r, d).oneMinus().mul(live), e = d.sub(r).div(1.1), rim = exp(e.mul(e).negate()).mul(live);
      const out = dv.div(max(d, 0.01));
      return { disc, rim, out: rv.dir.mul(out.x).add(across.mul(out.y)).mul(disc.mul(d.div(r)).mul(0.12).add(rim.mul(0.06))) };
    };
    const B0 = boilAt(b0, cB, 0), B1 = boilAt(b1, cB.add(0.5), 50);
    boil = mix(B1.disc, B0.disc, wB);
    const chop = flowing(7, false, (sq, sd) => mx_noise_vec3(vec3(sq.mul(0.22).add(sd), rv.n.mul(0.3), time.mul(0.25))).xy);
    // (the chop's ripples are a few metres long: past a pixel of about 40 cm they only glittered, so they fade into
    // roughness, `lost` below)
    const amp = run.mul(0.05).add(0.025).mul(slick.mul(0.7).oneMinus()).mul(boil.oneMinus()).mul(map ? smoothstep(0.12, 0.45, fwN).oneMinus() : smoothstep(1, 3, fwN).oneMinus());
    // (from the map a boil's bent rim read as a dimple in the sun's glint: gentler there)
    const boilK = map ? smoothstep(0.15, 0.6, fwN).mul(-0.65).add(1) : float(1);
    pert = rv.dir.mul(chop.x).add(across.mul(chop.y)).mul(amp).add(mix(B1.out, B0.out, wB).mul(boilK));
  }
  const tint = clamp(smoothstep(0.3, 0.95, rv.k).oneMinus().mul(0.6).add(rv.lee.mul(0.35)).add(boil.mul(0.15)).add(rv.wake.mul(0.25)), 0, 0.75).mul(on);
  // From the map (blue): how far toward the turbid bank water, from the deep channel's dark blue. The channel
  // shelves over the 60 m nearest each bank (the speed share), and eddies, boils and wakes stir silt up.
  const turbid = clamp(smoothstep(0.35, 1.0, rv.k).oneMinus().mul(0.9).add(rv.lee.mul(0.35)).add(boil.mul(0.12)).add(rv.wake.mul(0.3)), 0, 0.9);
  // roughness the chop no longer draws from afar (it scatters the sun into a broad glint instead of sparkles)
  const lost = lite || !map ? float(0) : smoothstep(0.12, 0.45, fwN).mul(run.mul(0.08).add(0.05));
  return { vel: rv.dir.mul(v).mul(on), pert: pert.mul(on), foam: foam.mul(on), tint, slick, on, bands: bands.mul(on), turbid,
    rough: slick.mul(-0.1).add(0.05).sub(boil.mul(0.06)).mul(run).add(bands.mul(0.08)).add(lost).mul(on) };
}

// refl: walk mode's mirror of the street (a reflector node), or null for the map view and phones.
// wake: draw the rings and churn round a wading walker (wake.js); walk mode's material only.
// plain: leave out the finer detail as phones do (the chop, scum lines along the flow, floating specks, the river's
// boils), for the walk water at the lite level.
// The walk water's depth read: a copy of the main scene pass's depth, made each frame it is drawn. three r187 keeps a
// copy per render target, and for a depth texture with no target of its own it decides whether the copy is
// multisampled from the render target current when it asks. The shader and its bind group layout ask at different
// moments (a shader is built once, a layout per object, a compile yields between them), so now and then a layout
// came out single-sampled against a multisampled shader and the pipeline failed ("Binding multisampled flag (1)
// doesn't match the layout's (0)", about one load in six). Tied to the scene pass's target, the copy is always as
// multisampled as that pass, whatever is current. WebGPU only: WebGL 2 copies depth its own way.
function walkDepth() {
  const rt = scenePass()?.renderTarget;
  if (!rt || !renderer.backend.isWebGPUBackend) return viewportDepthTexture();
  const d = new THREE.DepthTexture();
  d.renderTarget = rt;                    // its sample count is the pass's: read by three, never drawn into
  return viewportDepthTexture(screenUV, null, d);
}

function realistic(tex, refl = null, wake = false, plain = false) {
  const F = sampler(tex), m = new THREE.MeshPhysicalNodeMaterial({ transparent: true, metalness: 0, ior: 1.333 });
  const nBase = lift(m, F);
  const p = positionWorld.xz, f = F.bilinear(toGrid(p));
  const h = f.y.max(0), velM = vec2(f.z, f.w), speed = length(velM);   // (the field's depth is signed: below 0 on dry cells, field.js)
  // Phones (low tier) skip the finer detail below: more noise and hash layers on every water pixel, for detail only
  // seen close up.
  const lite = quality === "low" || plain;
  // On the river the drawn current (river.js) carries the ripples, specks and scum lines as the model's own flow
  // does on land; foam and how rough the water is still follow the model's flow (the river's are in riverLook).
  const rv = riverLook(p, lite, !wake), vel = velM.add(rv.vel), speedD = length(vel);

  // Flow map: two noise layers dragged along the velocity, cross-faded so neither stretches for long.
  const cyc = time.mul(0.35), period = 1 / 0.35;
  const ph0 = fract(cyc), ph1 = fract(cyc.add(0.5)), w0 = abs(ph0.mul(2).sub(1)).oneMinus();
  const layer = (ph, seed, freq) => mx_noise_vec3(vec3(p.sub(vel.mul(ph.mul(period))).mul(freq), time.mul(0.12).add(seed))).xy;
  const flowed = (seed, freq) => mix(layer(ph1, seed + 7, freq), layer(ph0, seed, freq), w0);
  // From the map the ripples (about 2 m and 60 cm) are a pixel or two across, and drawn they glittered as hard
  // sparkles over the whole river: each fades before it is a few pixels across, and what it took becomes roughness
  // (lostR), so the sun spreads into a soft glint. Walk mode's water keeps them all (wake).
  const fwP = wake ? float(0) : fwidth(p.x).add(fwidth(p.y)).mul(0.5);           // metres a pixel
  const fadeR = freq => wake ? float(1) : smoothstep(0.08 / freq, 0.35 / freq, fwP).oneMinus();
  const rAmp = clamp(speed.mul(0.09), 0, 0.2).add(0.045), f1 = fadeR(0.45), f2 = fadeR(1.6);
  const ripple = flowed(0, 0.45).mul(f1).add(flowed(3, 1.6).mul(0.6).mul(f2)).mul(rAmp);
  const lostR = wake ? float(0) : f1.oneMinus().add(f2.oneMinus().mul(0.6)).mul(rAmp).mul(1.3).min(0.3);
  const camDist = positionWorld.sub(cameraPosition).length(), near = smoothstep(25, 70, camDist).oneMinus();

  // Walking, the water at your feet: a fine chop (wavelengths of about 30 and 12 cm) carried with the modelled
  // flow like the ripples above and stirring faster, stronger where the water runs, so the nearest metres move and
  // catch the light. Each band fades out before it is a few pixels across (fwidth), which at a grazing look is
  // within a few metres. Walk mode on desktop only.
  let chop = vec2(0);
  if (wake && !lite) {
    const fw = fwidth(p.x).add(fwidth(p.y));
    const layerC = (ph, seed, freq) => mx_noise_vec3(vec3(p.sub(vel.mul(ph.mul(period))).mul(freq), time.mul(0.9).add(seed))).xy;
    const flowedC = (seed, freq) => mix(layerC(ph1, seed + 7, freq), layerC(ph0, seed, freq), w0).mul(smoothstep(0.12 / freq, 0.4 / freq, fw).oneMinus());
    chop = flowedC(11, 3.4).add(flowedC(17, 8.5).mul(0.7)).mul(clamp(speed.mul(0.12), 0, 0.14).add(0.07)).mul(smoothstep(6, 20, camDist).oneMinus());
  }

  // The street look: a fine, sharp chop from a tile of small waves (look/materials.js) in three sizes, each running
  // its own way and carried by the flow, over the soft ripples above.
  const look = LOOK && wake && !lite;
  if (look) {
    const go = (q, L, a, v) => { const c = Math.cos(a), s = Math.sin(a), g = rippleSlope(vec2(q.x.mul(c).add(q.y.mul(s)), q.y.mul(c).sub(q.x.mul(s))).div(L).add(vec2(time.mul(-v / L), 0))); return vec2(g.x.mul(c).sub(g.y.mul(s)), g.x.mul(s).add(g.y.mul(c))); };
    const drift = (L, a, v) => mix(go(p.sub(vel.mul(ph1.mul(period))), L, a, v), go(p.sub(vel.mul(ph0.mul(period))).add(3.7), L, a, v), w0);
    const amp = clamp(speed.mul(0.15), 0, 0.12).add(0.075).mul(smoothstep(0.02, 0.2, h));
    chop = mix(chop, drift(5.2, 0.5, 0.32).add(drift(2.1, 2.3, 0.22).mul(0.7)).add(drift(0.83, 4.1, 0.15).mul(0.5)).mul(amp), uLook);
  }

  // Rain: a ring expanding in some 1.6 m cells each cycle; more cells light up as rain gets heavier.
  const q = p.div(1.6), id = floor(q), fq = fract(q);
  const r1 = hash(id.x.mul(127.1).add(id.y.mul(311.7))), r2 = hash(id.x.mul(269.5).add(id.y.mul(183.3)));
  const cycR = time.mul(0.9).add(r1), ph = fract(cycR);
  const on = step(hash(id.x.mul(17.3).add(id.y.mul(31.9)).add(floor(cycR).mul(7.7))), uRain.mul(0.55));
  const dv = fq.sub(vec2(r1, r2).mul(0.5).add(0.25)), dist = length(dv);
  const ring = smoothstep(0, 0.07, abs(dist.sub(ph.mul(0.45)))).oneMinus().mul(ph.oneMinus()).mul(on);
  // (from the map rings a metre across only speckle: they fade, and rain roughens the water instead, as it does)
  const fRing = wake ? float(1) : smoothstep(0.06, 0.25, fwP).oneMinus();
  const rings = dv.div(max(dist, 0.001)).mul(ring).mul(0.18).mul(fRing);
  const lostRain = wake ? float(0) : fRing.oneMinus().mul(uRain).mul(0.18);

  const wk = wake ? wakeNode(p) : null;
  const pert = (wk ? ripple.add(rings).add(wk.pert) : ripple.add(rings)).add(chop).add(rv.pert);
  const nWorld = normalize(nBase.add(vec3(pert.x, 0, pert.y)));
  m.normalNode = transformNormalToView(nWorld);

  // Seen from the map (far), floodwater in a street read as grey paving: the sky's reflection and a thin film's
  // transparency took its colour. From afar it is drawn as the map shows water: a richer ochre, less mirror,
  // shallow water more opaque, and a pale wrack line where it meets dry ground. At street level (near, walk
  // mode) it stays as it was.
  const far = smoothstep(220, 900, positionWorld.sub(cameraPosition).length());
  // Colour: pale shallows, deeper with depth; blue on the map, silty brown close up (uSilt).
  const ramp = P => mix(mix(mix(color(P.shallow), color(P.mid), smoothstep(0, 0.8, h)), color(P.deep), smoothstep(0.8, 3.5, h)),
    P.farShallow ? mix(color(P.farShallow), color(P.far), smoothstep(0.3, 3, h)) : color(P.far), far.mul(P.farShallow ? 0.75 : 0.6));
  // The river from afar: dark in its deep channel, lighter and more turbid toward the banks (riverLook's turbid).
  const riverBlue = mix(color(PAL.chan), color(PAL.bank), rv.turbid);
  // Near water, the map's pale blue read as painted plastic: blue close by is a darker, greyer blue that the
  // sky's reflection lightens toward the distance.
  const blue = mix(mix(ramp(PAL), riverBlue, rv.on), mix(color("#35606f"), color("#1a3a4a"), smoothstep(0, 1.5, h)), far.oneMinus().mul(0.85));
  // Foam: fast water and the thin edge, broken up by flowing noise.
  const foamN = mix(mx_noise_float(vec3(p.sub(vel.mul(ph1.mul(period))).mul(0.8), 5)), mx_noise_float(vec3(p.sub(vel.mul(ph0.mul(period))).mul(0.8), 9)), w0).mul(0.5).add(0.5);
  // Walking, the map's silt colours (lit by the sun like paint) read as a sheet of sand at your feet, and every
  // dark thing mirrored in the water (a crown, an awning, a pole) showed as a hard-edged tan patch beside the
  // mirrored sky. Turbid water seen into gives back little light: close up it is a dark khaki brown, a little
  // lighter where shallow, with faint swirls of silt carried in the flow (the foam noise, so no extra cost).
  const mud = wake
    ? mix(mix(color("#796b4d"), color("#56503d"), smoothstep(0, 0.5, h)), color("#454134"), smoothstep(0.5, 1.6, h)).mul(foamN.mul(0.18).add(0.91))
    : ramp(MUD);
  // (The street look: the milky brown of the real floods.)
  const mudT = look ? mix(mud, mix(color("#a99a80"), color("#94846a"), smoothstep(0.1, 1.2, h)).mul(foamN.mul(0.12).add(0.94)), uLook.mul(0.9)) : mud;
  // The river's own water: paler and siltier toward the banks, in eddies, boils and pier wakes; slicks a shade apart.
  // (blue's banks are in riverBlue; the silty river keeps its paler margins by rv.tint) Slicks a shade apart, and
  // from afar the current's broad bands a shade lighter.
  const col = mix(blue, mix(mudT, wake ? color("#6e6248") : color("#a08a5e"), rv.tint), uSilt)
    .mul(rv.slick.sub(0.5).mul(rv.on).mul(0.1).add(1)).mul(rv.bands.mul(0.16).add(1));
  const fade = smoothstep(0.003, 0.03, h);
  const shore = smoothstep(0.006, 0.07, h).oneMinus().mul(fade).mul(far.mul(0.55).add(0.1));
  // Scum lines drawn out along the flow, carried with it, so water that moves shows which way.
  const dir = vel.div(max(speedD, 0.01)), across = vec2(dir.y.negate(), dir.x);
  // Each line is cut into patches a few metres long by a coarser noise: unbroken, they read as ruled paint.
  const streak = (ph, seed) => {
    const q = p.sub(vel.mul(ph.mul(period)));
    const patch = smoothstep(0.0, 0.45, mx_noise_float(vec3(q.mul(0.18), seed + 3)));
    return mx_noise_float(vec3(dot(q, dir).mul(0.3), dot(q, across).mul(1.1), seed)).mul(patch);
  };
  const streaks = lite ? float(0) : smoothstep(0.2, 0.7, mix(streak(ph1, 21), streak(ph0, 13), w0)).mul(smoothstep(0.08, 0.45, speedD)).mul(0.3).mul(near);
  let foam = clamp(max(max(max(max(smoothstep(0.9, 2.2, speed), smoothstep(0.006, 0.035, h).oneMinus().mul(0.45)).mul(smoothstep(0.35, 0.75, foamN)), shore), streaks), rv.foam), 0, 1);
  // Walking on desktop, the water's thickness along the view ray comes from the depth buffer (the ground, a kerb,
  // a wall or a post behind it); elsewhere from the depth and the angle of view over level ground.
  const toEye = cameraPosition.sub(positionWorld).normalize();
  let path = h.div(abs(toEye.y).max(0.04));
  if (refl) {
    const behind = perspectiveDepthToViewZ(walkDepth().x, cameraNear, cameraFar);
    path = positionView.z.sub(behind).max(0).mul(positionView.length().div(positionView.z.negate().max(0.01)));
    // A scum line where the water meets walls, posts and kerbs: the ray reaches something standing in water a
    // few centimetres under the surface, though the water there is deep. Broken by the flowing foam noise.
    const contact = smoothstep(0.02, 0.14, path).oneMinus().mul(smoothstep(0.1, 0.22, h)).mul(smoothstep(20, 40, camDist).oneMinus())
      .mul(smoothstep(0.25, 0.6, foamN).mul(0.6).add(0.4)).mul(0.85);
    foam = max(foam, contact);
  }
  // Round a wading walker: churn at the legs.
  if (wk) foam = max(foam, wk.churn);
  // Floating leaves, sticks and litter, carried by the flow: a scatter of specks in each flow layer, scattered
  // afresh each cycle while that layer is faded out. Close up only (they would shimmer farther off).
  const specks = (ph, n, seed) => {
    const q = p.sub(vel.mul(ph.mul(period))).div(0.8), id = floor(q), fq = fract(q);
    const k = id.x.mul(41.3).add(id.y.mul(289.1)).add(floor(n).mul(17.7)).add(seed);
    const off = vec2(hash(k.add(1.3)), hash(k.add(7.1))).mul(0.6).add(0.2), ang = hash(k.add(3.7)).mul(6.283);
    const d = fq.sub(off), cs = vec2(ang.cos(), ang.sin());
    const r = length(vec2(dot(d, cs), dot(d, vec2(cs.y.negate(), cs.x)).mul(2.4)));
    // (The street look: a third as many, of many sizes. All one size, on brown water in the sun they read as a pattern.)
    const size = look ? mix(float(1), hash(k.add(9.3)).mul(0.9).add(0.25), uLook) : float(1);
    return vec2(smoothstep(size.mul(0.035), size.mul(0.07), r).oneMinus().mul(step(hash(k), look ? mix(float(0.09), float(0.03), uLook) : 0.09)), hash(k.add(5.5)));
  };
  const s0 = specks(ph0, cyc, 0), s1 = specks(ph1, cyc.add(0.5), 50);
  // (On the river, with its own floating debris, only within about 15 m: farther off they lined up in rows.)
  const speck = lite ? float(0) : s0.x.mul(w0).add(s1.x.mul(w0.oneMinus())).mul(near).mul(smoothstep(0.04, 0.12, h)).mul(rv.on.mul(smoothstep(8, 20, camDist)).oneMinus());
  const speckCol = mix(mix(color("#3d3220"), color("#56622c"), step(0.5, s0.y)), color("#d8d2c0"), step(0.82, mix(s1.y, s0.y, w0)));
  let surfCol = lite ? mix(col, color("#ece6d4"), foam) : mix(mix(col, color("#ece6d4"), foam), speckCol, speck);
  // The rings round a wading walker: crests a little lighter, troughs darker, so they read looking down too
  // (where the water mirrors little and bent normals alone barely show).
  if (wk) surfCol = surfCol.mul(wk.shade.mul(0.22).add(1));
  // Fresnel: water mirrors the street at a glancing look and lets you see into it looking down. Walking, from the
  // rippled normal, so the chop at your feet catches the sky in glints and the mirror comes in unevenly rather
  // than along a line; a little more than Schlick's 2% straight down (3%), as a rippled surface shows a little more sky that way.
  const fres = wake
    ? pow(abs(dot(toEye, nWorld)).oneMinus().max(0), 5).mul(0.97).add(0.03)
    : pow(abs(toEye.y).oneMinus().max(0), 5).mul(0.98).add(0.02);
  // The mirror is one level plane, at the water round where the walker looks; where the surface stands off it (a
  // pool at another level, a street falling toward the river) the street seen in it slides off what it mirrors,
  // by twice the difference. There the mirror gives way, from 6 to 22 cm off, to the reflection probe's view of
  // the street (probe.js: all round, from one point, softer), and beyond that to the sky.
  const onPlane = refl ? smoothstep(0.06, 0.22, abs(f.x.mul(uVex).sub(uPlane))).oneMinus() : float(1);
  const mirrorK = refl ? fres.mul(foam.max(speck).oneMinus()).mul(onPlane) : float(0);
  // Walking at night the moonlit silt read as a lit tan sheet, brighter than the road beside it, and drowned out
  // the lit windows and lamps in the mirror: after dark street water is darker and mirrors more (below).
  const ov = extentOverlay(refl ? surfCol.mul(fres.mul(0.75).oneMinus()).mul(uNight.mul(-0.35).add(1)) : surfCol, positionWorld);
  m.colorNode = ov.col;
  m.roughnessNode = max(mix(mix(float(0.07), float(0.3), far).add(rv.rough).add(lostR).add(lostRain), float(0.55), foam), ov.line);
  // At dusk the blue sky it mirrors turned street water grey-blue; mirror less of it after dark.
  m.specularIntensityNode = refl ? mix(float(0.35), float(0.6), onPlane.oneMinus()) : mix(mix(float(0.9), mix(float(0.5), float(0.45), uSilt), uWalk), mix(float(0.45), float(0.35), uSilt), far).mul(uNight.mul(-0.45).add(1));
  const solid = max(far, uNight.mul(0.8));   // at night a see-through film shows nothing, so draw it as from afar
  const thick = mix(smoothstep(0, 0.4, h).mul(far.oneMinus()).add(smoothstep(0, 0.35, h).mul(far)).min(1), smoothstep(0, 0.35, h), uSilt);
  // Walking, floodwater is murky: what lies under it is seen by light that went down to it and came back up along
  // the view ray, lost as exp(−7 m⁻¹ × that length), the way down taken as the view path × cos (as over level
  // ground). Looking down, the kerb, road paint and paving show faintly through 10–20 cm and are gone by 40 cm
  // (bright paint behind 1% showed against the dark water); a few metres off, where the ray runs a long way under
  // the surface, even shallow water is opaque. After dark see-through water shows little, so it is drawn more solid.
  const body = wake ? exp(path.mul(abs(toEye.y).add(1)).mul(-7)).mul(uNight.mul(-0.5).add(1)).oneMinus() : mix(mix(float(0.25), float(0.75), solid), float(0.95), thick);
  const alpha = max(max(max(body, foam.max(speck)), ov.line), mirrorK.mul(0.95)).mul(fade);   // near, a film of water reads as a wet sheen; silty water is opaque by 35 cm
  m.opacityNode = alpha;
  m.envMapIntensity = refl ? 0.2 : 1.1;   // water mirrors the sky far more than lawn does (walking, the mirror holds the sky)
  // After dark floodwater lost its colour against the streets: it carries a little of its own silty colour, as
  // if lit by the city, and the wrack line a little more. Linear light.
  let glow = mix(col, color("#ece6d4"), foam).mul(mix(float(refl ? 0.03 : 0.11), float(0.1), foam)).mul(uNight).mul(fade);
  // Under a lamp or in front of a lit shopfront the silty water is lit too (the night light map, nightlight.js).
  // Signals' coloured light (round the viewer) on the water too; their lanterns are in the mirror already.
  const nlw = nightLightAt(positionWorld.xz);
  // (No shop light over floodwater deep enough to be in the shop: its power is off, power.js.)
  const lampsW = vec3(1, 0.76, 0.5).mul(nlw.lamp).add(vec3(1, 0.86, 0.68).mul(nlw.shop).mul(smoothstep(0.08, 0.25, h).oneMinus()));
  glow = glow.add(col.mul(lampsW.add(signalGlowAt(positionWorld.xz).mul(1.5))).mul(refl ? fres.oneMinus().mul(0.35) : float(0.3)).mul(uNight).mul(fade));
  if (refl) {
    // The mirror, rippled: the street seen in the water, linear light from the reflection pass.
    refl.uvNode = refl.uvNode.add(pert.mul(0.35));
    // Blending scales everything by the opacity, but a reflection doesn't fade where the water is clear: divide it
    // back out, so shallow water at your feet mirrors the sky as strongly as deep water does.
    glow = glow.add(refl.rgb.mul(mirrorK).mul(uNight.mul(look ? 0.15 : 0.4).add(look ? 0.8 : 0.55)).mul(fade).div(alpha.max(0.08)));
  }
  m.emissiveNode = glow;
  if (look) {
    m.userData.blockMirror = true;
    // In full sun that brown, lit like paint, was as bright as the paving beside it and read as wet sand. Sunlight goes
    // into silty water and most of it is lost there, and what comes back shows the waves: brighter on the side of
    // each that faces the sun, darker behind. So the body takes about a quarter of the sun, by the chop's slope toward it. (Shade,
    // lit by the sky and the street, is as it was.)
    const sunXZ = uSun.xz.div(uSun.y.max(0.25)), wave = dot(chop.add(ripple), sunXZ).mul(3.2).add(1).clamp(0.35, 2);
    m.receivedShadowNode = Fn(([sh]) => sh.mul(mix(float(1), wave.mul(0.28), uLook)));
  }
  if (refl) reflectGlass(m, onPlane.oneMinus());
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

export function buildWater(scene, riverBuilt = false) {
  if (mesh) { scene.remove(drawn); drawn.children.forEach(c => c.geometry.dispose()); mesh.geometry.dispose(); for (const k in mats) mats[k].dispose(); }
  const tex = buildField();
  if (!riverBuilt) buildRiver();         // before the materials, which read its textures
  // Phones (the low tier) keep no index for the whole grid (16 MB): only its chunks are drawn (render/release.js).
  const low = quality === "low";
  const vx = (S.NX - 1) * SUB + 1, vz = (S.NY - 1) * SUB + 1, pos = new Float32Array(vx * vz * 3), idx = new Uint32Array(low ? 0 : (vx - 1) * (vz - 1) * 6);
  for (let b = 0; b < vz; b++) for (let a = 0; a < vx; a++) { const o = (b * vx + a) * 3; pos[o] = cellX(a / SUB); pos[o + 2] = cellZ(b / SUB); }
  if (!low) for (let b = 0, k = 0; b < vz - 1; b++) for (let a = 0; a < vx - 1; a++, k += 6) { const p0 = b * vx + a, p2 = p0 + vx; idx[k] = p0; idx[k + 1] = p2; idx[k + 2] = p0 + 1; idx[k + 3] = p0 + 1; idx[k + 4] = p2; idx[k + 5] = p2 + 1; }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  if (low) g.setDrawRange(0, 0); else g.setIndex(new THREE.BufferAttribute(idx, 1));
  // Walk mode's water mirrors the street: a reflection pass from a level plane at the water near the walker,
  // run only while that material is drawn. Phones keep the sky's reflection.
  if (mirror) { scene.remove(mirror.target); mirror = null; }
  if (quality !== "low") {
    mirror = reflector({ resolutionScale: 0.5, bounces: false });
    mirror.target.rotateX(-Math.PI / 2);
    mirror.reflector.getVirtualCamera(camera).layers.disable(MIRROR_SKIP);
    const ub = mirror.reflector.updateBefore.bind(mirror.reflector);   // the lite facade in the mirror (world/city.js)
    mirror.reflector.updateBefore = frame => { reflectLite(true); try { return ub(frame); } finally { reflectLite(false); } };
    scene.add(mirror.target);
  }
  mats = { real: realistic(tex), depth: depthMap(tex), walk: realistic(tex, mirror, true) };
  // The lite level has no mirror pass, but walking it keeps the walk water's close-up colour, murk, Fresnel and
  // wake (with the map material the water at your feet was a flat opaque tan sheet that read as mud): the phones'
  // version, the sky's reflection instead of the street's, murk from the depth and the angle of view.
  if (mirror) mats.walkLite = realistic(tex, null, true, true);
  mesh = new THREE.Mesh(g, pickMat());
  mesh.frustumCulled = false;           // heights come from the shader, so the CPU bounds are meaningless
  mesh.receiveShadow = true;
  mesh.renderOrder = 2;
  // What the scene draws: the grid in chunks, fine near the camera and coarse beyond (world/gridlod.js), each with
  // the whole mesh's material (switched by mode, walking and the probe). The heights come from the shader, so each
  // chunk's box spans the ground's range of heights and the water above it (fitWater).
  vxN = vx;
  drawn = chunkMeshes(gridChunks(vx, vz), vx, { position: g.attributes.position }, null);
  drawn.name = "water";
  for (const c of drawn.children) {
    Object.defineProperty(c, "material", { get: () => mesh.material, set() {}, configurable: true });
    c.receiveShadow = true; c.renderOrder = 2;
  }
  scene.add(drawn);
  updateWater();
  releaseLater(drawn.children[0]?.geometry);   // phones: the chunks' positions and index, once uploaded (render/release.js)
}

export function updateWater() { if (uVex.value !== W.vex || !drawn.userData.fit) fitWater(); uVex.value = W.vex; updateField(); }
// The chunks' boxes: from the lowest ground less 5 m to the highest plus 20 m (floods here stand under 9 m), × the
// height exaggeration. The vertex positions are all at 0, so the pads are the box.
function fitWater() {
  let lo = Infinity, hi = -Infinity;
  for (const v of S.z) { if (v < lo) lo = v; if (v > hi) hi = v; }
  fitChunks(drawn, vxN, [-(lo - 5) * W.vex, (hi + 20) * W.vex]);
  drawn.userData.fit = true;
}
// Each frame, with the camera's position: which chunks of the water are drawn in full.
export const waterLod = (p, fine) => chooseChunks(drawn, p, fine);
// The water mesh, its three materials and the walk mirror, for the shader warm-up (world/warmup.js).
export const waterParts = () => ({ mesh, mats, mirror, chunk: drawn?.children[0] });   // chunk: what the scene draws (its geometry for the warm-up)

// Walking, the walk material (the mirror where there is one, and the wake); phones have no mirror and use it always,
// and so does the lite level (its own version, without the mirror's depth read and the finer detail).
let liteWalk = false;
const pickMat = () => !walking || mode !== "real" ? mats[mode]
  : liteWalk && mats.walkLite ? mats.walkLite : mats[mirrorOn || !mirror ? "walk" : mode];
export function setWaterMode(m) { mode = m; if (mesh) mesh.material = pickMat(); showDebris(m === "real"); }
export function setWaterWalk(on) { walking = on; liteWalk = isLite(); if (mesh) mesh.material = pickMat(); }
// The glass's reflection probe draws the water without the mirror (its pass is set up for the main camera).
onProbeDraw(on => { if (mesh && walking) mesh.material = on ? mats.real : pickMat(); });

// Set the mirror's plane to the water near where the walker looks: the median surface of wet cells within
// 50 m of a point 20 m ahead. Floods here are backwater, level to a few centimetres across a street. With no
// water there the mirror is switched off: the reflection pass draws the whole scene again, and in a dry street
// it would be paid for nothing (water farther off keeps the sky's reflection).
let lastPlane = 0;
export function placeMirror(x, z, yaw) {
  if (!mirror || !walking) return;
  const t = performance.now(); if (t - lastPlane < 200) return; lastPlane = t;
  const lite = isLite();
  if (lite !== liteWalk) { liteWalk = lite; if (lite) mirrorOn = false; if (mesh) mesh.material = pickMat(); }
  if (lite) return;                      // the lite level: no mirror pass
  const d = fieldTex.image.data, cx = x - Math.sin(yaw) * 20, cz = z - Math.cos(yaw) * 20;
  const i0 = Math.round(cx / S.DX + (S.NX - 1) / 2), j0 = Math.round(cz / S.DX + (S.NY - 1) / 2), r = Math.ceil(50 / S.DX);
  // The level that matters most is the water nearest the walker (an error there shifts the reflection most on
  // screen): a median weighted by 1 / distance from the walker.
  const v = [];
  let wsum = 0;
  for (let j = Math.max(0, j0 - r); j <= Math.min(S.NY - 1, j0 + r); j++)
    for (let i = Math.max(0, i0 - r); i <= Math.min(S.NX - 1, i0 + r); i++) {
      const o = (j * S.NX + i) * 4; if (!(d[o + 1] > 0.02)) continue;
      const w = 1 / Math.max(6, Math.hypot(cellX(i) - x, cellZ(j) - z)); v.push([d[o], w]); wsum += w;
    }
  if (!v.length !== !mirrorOn) { mirrorOn = v.length > 0; if (mesh) mesh.material = pickMat(); }
  if (!v.length) return;
  v.sort((a, b) => a[0] - b[0]);
  let acc = 0, k = 0;
  while (k < v.length - 1 && (acc += v[k][1]) < wsum / 2) k++;
  mirror.target.position.set(cx, v[k][0] * W.vex, cz);
  mirror.target.updateMatrixWorld();
  uPlane.value = v[k][0] * W.vex;
}
