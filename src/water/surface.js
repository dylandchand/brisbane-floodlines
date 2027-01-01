// Water surface. A grid at twice the model's resolution is lifted on the GPU to the water surface from the
// field texture (field.js), with normals from the same field. Two looks share that geometry:
//   realistic  muddy floodwater: depth darkens and thickens it, ripples drift with the modelled flow, foam
//              where water runs fast or thins out at the shore, rain rings, sky reflections
//   depth map  the model's true cells: each 6 m cell flat-coloured in the legend's depth bands, cell edges
//              drawn, no smoothing, no ripples. This is the honest view of what the model computed.
import * as THREE from "three/webgpu";
import {
  textureLoad, ivec2, vec2, vec3, float, uniform, positionLocal, positionWorld, varying, transformNormalToView,
  normalize, mix, smoothstep, clamp, floor, fract, min, max, abs, length, time, hash, select, color, step, cameraPosition, dot, pow, reflect, reflector, exp, fwidth, sqrt,
  Fn, If, viewportDepthTexture, perspectiveDepthToViewZ, cameraNear, cameraFar, positionView, screenUV,
} from "three/tsl";
import { S } from "../sim/solver.js";
// Note: WGSL leaves smoothstep undefined when low >= high, so falling edges are written 1 − smoothstep(lo, hi, x).
import { W, cellX, cellZ } from "../world/layout.js";
import { buildField, updateField, fieldTex } from "./field.js";
import { extentOverlay } from "../world/extent.js";
import { LOOK, uLook } from "../look/block.js";
import { uNight, uSun, weatherNow } from "../render/sky.js";
import { params, quality, camera, MIRROR_SKIP, isLite, renderer, scene, scenePass } from "../render/engine.js";
import { releaseLater } from "../render/release.js";
import { wakeNode } from "./wake.js";
import { pushNode } from "./obstacles.js";
import { noise1, noise2, waves } from "./noise.js";
import { uWindStr } from "../world/wind.js";
import { streetPart } from "../world/prepare.js";
import { onProbeDraw, skyLightOnly } from "../render/probe.js";
import { openStandin, standin, clearTo } from "./standin.js";
import { openLast } from "./lastview.js";
import { riseNode } from "../world/kerb.js";
import { nightLightAt, signalGlowAt, shelterAt, lampStreaks, lampRGB } from "../world/nightlight.js";
import { riverAt, uRiverV, NO_RIVER, buildRiver } from "./river.js";
import { showDebris } from "./flotsam.js";
import { gridChunks, chunkMeshes, fitChunks, chooseChunks } from "../world/gridlod.js";
import { reflectLite } from "../world/city.js";
import "./natural.css";

// Floodwater colour depends on how you look at it. On the map it is blue, as maps draw water: from above,
// brown water read as dirt. At street level (walking, or the camera within about 130 m) it is the silty brown real
// Brisbane floodwater is: with the street mirrored in it, blue read as a swimming pool. The whole scene changes
// together, easing over half a second as you zoom or walk in (setSiltView), so no view shows both at once.
// ?silt keeps it brown and ?blue keeps it blue.
export const SILT = params.has("silt"), BLUE = !SILT && params.has("blue");
// Blue (21 Dec 2026): greyer and darker than the first map blue (#a3c8d4 … #3f80b4), which read as a saturated
// painted sheet from the map. farShallow and far: shallow and deep water seen from afar; chan and bank: the
// river's deep channel and its turbid margins from afar (floodwater on land is turbid too, so it matches bank).
// near, nearDeep: the same water from close by; side, sideDeep: in section at the tile's edge (plinth.js).
const MAP_BLUE = { shallow: "#9dbec6", mid: "#62909f", deep: "#365f77", far: "#41708a", farShallow: "#658d97", chan: "#335d74", bank: "#6b9099", near: "#35606f", nearDeep: "#1a3a4a", side: "#4f84a2", sideDeep: "#1c3a54" };
// ?river=natural (22 Dec 2026): the river as it looked, beside the blue one to compare, never instead of it. An earlier brown read
// as dirt because it was pale, even and matt, like a graded road. This one is a deep grey-brown with a little
// green in the channel, browner and paler over the shallows and in the streets, and it is glossier (NATURAL below), so it takes the
// sky's light toward the distance as water does.
export const NATURAL = params.get("river") === "natural";
document.body.classList.toggle("river-natural", NATURAL);   // the keys' colours (natural.css)
const MAP_NATURAL = { shallow: "#aa9c80", mid: "#8b7c60", deep: "#625743", far: "#5f5643", farShallow: "#7c7058", chan: "#4a4334", bank: "#6c6049", near: "#6d6450", nearDeep: "#4a4536", side: "#7d7459", sideDeep: "#332f25" };
export const PAL = NATURAL ? MAP_NATURAL : MAP_BLUE;
// The palette as uniforms, so it can be tried out from the console without a new shader.
export const pal = Object.fromEntries(Object.entries(PAL).map(([k, v]) => [k, uniform(new THREE.Color(v))]));
// The natural river's share of plain grey sky, added all over: close by, always (looking down into it under cloud it went black
// and olive, where a real river is dull grey-brown), and everywhere at dusk.
Object.assign(pal, { sky: uniform(new THREE.Color("#66727a")), skyNear: uniform(0.13), skyDusk: uniform(0.4) });
export const MUD = { shallow: "#a6946c", mid: "#907e56", deep: "#736440", far: "#8f6a2c" };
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
// Films only (film.js, a shot's `muddy`): how far big brown water gives up its mirror to its own colour. A river in flood is rough and thick with
// silt, so even seen low across it stays brown in photographs, where the level sheet drawn here turns to sky.
export const uMuddy = uniform(0);
// … and `still`: street water as the photographs have it, without the slow swells, its small waves drawn one by one so that light on it
// breaks into short bright dashes instead of a soft column (a film averages 64 moments a frame, so they don't crawl).
export const uStill = uniform(0);
// … and `rough`, 0 to 1: a river in flood seen from close to it, restless: short steep waves on top of its own, more boils, more foam. (In
// the photographs towers never stand in it as clean columns.)
export const uRough = uniform(0);
// … and how strongly street lamps light the silt in it, and shine back off it.
export const uLampGlow = uniform(0.3), uLampShine = uniform(16);
const FILM = import.meta.env.DEV && params.has("film");
const uFull = uniform(1);               // 0 … 1: how much of the full walk water shows over the lite one's look, as it takes over
// How lively standing street water is, as a share of what a strong wind makes it: in every photograph of 13 January 2011 looked
// at (Edward, Eagle, Albert and Mary Streets) it lies nearly flat and mirrors the street cleanly. What a current adds is apart.
const uChop = uniform(1).onRenderUpdate(() => { const t = Math.min(1, Math.max(0, (uWindStr.value - 0.35) / 0.65)); return CHOP + (1 - CHOP) * t * t * (3 - 2 * t); }), CHOP = Math.min(1, Math.max(0, +(params.get("chop") ?? 0.22) || 0));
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
// up: metres added to it all.
function lift(m, F, up = 0) {
  const g = toGrid(positionLocal.xz), e = 0.5, fv = F.bilinear(g);
  const rise = riseNode(positionLocal.xz).mul(smoothstep(0.15, 0.4, fv.y).oneMinus());
  m.positionNode = vec3(positionLocal.x, fv.x.mul(uVex).add(up ? rise.add(up) : rise), positionLocal.z);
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
  // Metres a pixel, from the place itself: the channel's coordinates come from a texture, whose steps made this flicker from one block of
  // pixels to the next, and the lines below came out as rows of dots.
  const fwN = fwidth(p.x).add(fwidth(p.y)).mul(0.5).max(0.001);
  // Two layers carried downstream and cross-faded, each a new random field every cycle (so the river doesn't run
  // on a treadmill); `sharp` keeps each layer alone for half its life, so lines don't show double.
  const flowing = (T, sharp, fn) => {
    const c = time.div(T), a0 = fract(c), a1 = fract(c.add(0.5)), tri = abs(a0.mul(2).sub(1)).oneMinus();
    const w = sharp ? smoothstep(0.2, 0.8, tri) : tri;
    return mix(fn(rv.s.sub(v.mul(a1.mul(T))), floor(c.add(0.5)).mul(17.3).add(7.1)), fn(rv.s.sub(v.mul(a0.mul(T))), floor(c).mul(17.3)), w);
  };
  const slick = smoothstep(0.02, 0.35, flowing(40, false, (sq, sd) => noise1(vec2(sq.mul(0.008).add(sd), rv.n.mul(0.04)))));
  // A line where a noise across the river crosses zero, meandering slowly along it (a noise of both would fold
  // back on itself into chevrons); kept to at least a pixel wide and dimmed as it widens; broken into lengths.
  const line = (sq, sd) => {
    const m = noise1(vec2(sq.mul(0.005).add(sd), rv.n.mul(0.012))).mul(1.4);
    const a = noise1(vec2(rv.n.mul(0.24).add(m), sd.mul(0.37))), w = max(0.1, fwidth(a).mul(1.2));
    const l = smoothstep(0, w, abs(a)).oneMinus().mul(min(1, float(0.15).div(w)));
    return lite ? l.mul(smoothstep(0.1, 0.45, m)) : l.mul(smoothstep(0.1, 0.55, noise1(vec2(sq.mul(0.012).add(sd).add(3.3), rv.n.mul(0.07)))));
  };
  // The fine lines are for a close look only: from the map, lines a metre wide kept to a pixel read as white
  // scratches ruled across the river. They give way, as a pixel grows past 6–14 cm, to `bands`: the same current
  // seen from a height, broad soft streaks 10–20 m across and hundreds of metres long, a shade lighter and rougher
  // than the water beside them, never white.
  const fine = map ? smoothstep(0.06, 0.14, fwN).oneMinus() : smoothstep(1.5, 5, fwidth(rv.n)).oneMinus();
  let foam = flowing(12, true, line).mul(run).mul(0.32).mul(fine);
  const bandAt = (sq, sd) => {
    const m = noise1(vec2(sq.mul(0.0025).add(sd), rv.n.mul(0.006))).mul(1.2);
    const b = smoothstep(-0.05, 0.55, noise1(vec2(rv.n.mul(0.055).add(m), sq.mul(0.0012).add(sd.mul(0.37)))));
    return lite ? b : b.mul(smoothstep(-0.2, 0.4, noise1(vec2(sq.mul(0.004).add(sd).add(5.1), rv.n.mul(0.02)))));
  };
  const bands = !map ? float(0) : flowing(30, false, bandAt).mul(run.mul(0.7).add(0.3)).mul(fine.oneMinus()).mul(smoothstep(4, 9, fwN).oneMinus());
  // pier wakes: broken foam trailing the pier (from afar next to none: the expressway's row of piers along the bank striped the river white, like
  // a zebra)
  const wakeN = flowing(6, false, (sq, sd) => noise1(vec2(sq.mul(0.06).add(sd), rv.n.mul(0.5))));
  foam = max(foam, smoothstep(-0.1, 0.45, wakeN).mul(rv.wake).mul(smoothstep(0.2, 1.2, v)).mul(map ? mix(float(0.6), float(0.05), smoothstep(0.07, 0.28, fwN)) : float(0.6)));
  if (FILM) foam = foam.mul(uRough.mul(1.6).add(1)).min(0.85);
  let pert = vec2(0), boil = float(0);
  if (!lite) {
    const density = clamp(smoothstep(1.2, 3.2, v).mul(0.18).add(rv.wake.mul(0.9)).add(rv.lee.mul(0.35)).add(FILM ? uRough.mul(0.3) : 0), 0, 0.85);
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
    const chop = flowing(7, false, (sq, sd) => noise2(vec2(sq.mul(0.22).add(sd), rv.n.mul(0.3).add(time.mul(0.12)))));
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

// ---------- shared by the map's and the walk's water ----------
// Two layers dragged along the velocity, cross-faded so neither stretches for long: `two(fn)` mixes fn(position, layer's
// number) for the pair. Where the water is still the layers barely differ, and the mix keeps its strength half way (`even`).
function flowMap(p, vel) {
  const T = 1 / 0.35, cyc = time.mul(0.35), ph0 = fract(cyc), ph1 = fract(cyc.add(0.5)), w0 = abs(ph0.mul(2).sub(1)).oneMinus();
  const n0 = floor(cyc).mul(3.7), n1 = floor(cyc.add(0.5)).mul(3.7).add(1.9);      // a new piece of the noise each cycle
  const q0 = p.sub(vel.mul(ph0.mul(T))).toVar(), q1 = p.sub(vel.mul(ph1.mul(T))).toVar();
  const even = float(1).div(sqrt(w0.mul(w0).add(w0.oneMinus().mul(w0.oneMinus())))).toVar();
  return { cyc, ph0, ph1, w0, q0, q1, even, two: fn => mix(fn(q1, n1), fn(q0, n0), w0) };
}
// Rain: a ring expanding in some 1.6 m cells each cycle; more cells light up as rain gets heavier.
// size: the cells (m); beat: rings a second; most: the share of cells lit in the heaviest rain.
function rainRings(p, size = 1.6, beat = 0.9, most = 0.55, amp = 0.18) {
  const q = p.div(size), id = floor(q), fq = fract(q);
  const r1 = hash(id.x.mul(127.1).add(id.y.mul(311.7))), r2 = hash(id.x.mul(269.5).add(id.y.mul(183.3)));
  const cycR = time.mul(beat).add(r1), ph = fract(cycR);
  const on = step(hash(id.x.mul(17.3).add(id.y.mul(31.9)).add(floor(cycR).mul(7.7))), uRain.mul(most));
  const dv = fq.sub(vec2(r1, r2).mul(0.5).add(0.25)), dist = length(dv);
  const ring = smoothstep(0, 0.07, abs(dist.sub(ph.mul(0.45)))).oneMinus().mul(ph.oneMinus()).mul(on);
  return dv.div(max(dist, 0.001)).mul(ring).mul(amp);
}

// ---------- the map's water (and any view that isn't on foot) ----------
function realistic(tex) {
  const F = sampler(tex), m = new THREE.MeshPhysicalNodeMaterial({ transparent: true, metalness: 0, ior: NATURAL ? 1.5 : 1.333 });   // (1.5: the natural river mirrors twice as much sky as flat water would, as a ruffled one shows more of it)
  const nBase = lift(m, F);
  const p = positionWorld.xz, f = F.bilinear(toGrid(p)).toVar();
  const h = f.y.max(0), velM = vec2(f.z, f.w), speed = length(velM);   // (the field's depth is signed: below 0 on dry cells, field.js)
  // Phones (low tier) skip the finer detail below, seen only close up.
  const lite = quality === "low";
  // On the river the drawn current (river.js) carries the ripples, specks and scum lines as the model's own flow
  // does on land; foam and how rough the water is still follow the model's flow (the river's are in riverLook).
  const rv = riverLook(p, lite), vel = velM.add(rv.vel), speedD = length(vel);
  const flow = flowMap(p, vel), { two } = flow;
  // From the map the ripples (about 2 m and 60 cm) are a pixel or two across, and drawn they glittered as hard
  // sparkles over the whole river: each fades before it is a few pixels across, and what it took becomes roughness
  // (lostR), so the sun spreads into a soft glint.
  const fwP = fwidth(p.x).add(fwidth(p.y)).mul(0.5);           // metres a pixel
  const fadeR = freq => smoothstep(0.08 / freq, 0.35 / freq, fwP).oneMinus();
  const rAmp = clamp(speed.mul(0.09), 0, 0.2).add(0.045), f1 = fadeR(0.45), f2 = fadeR(1.6);
  const ripple = two((q, n) => noise2(q.mul(0.45).add(n))).mul(f1).add(two((q, n) => noise2(q.mul(1.6).add(n.add(11.3)))).mul(0.6).mul(f2)).mul(rAmp).mul(flow.even);
  const lostR = f1.oneMinus().add(f2.oneMinus().mul(0.6)).mul(rAmp).mul(1.3).min(0.3);
  const camDist = positionWorld.sub(cameraPosition).length(), near = smoothstep(25, 70, camDist).oneMinus();
  // (from the map rings a metre across only speckle: they fade, and rain roughens the water instead, as it does)
  const fRing = smoothstep(0.06, 0.25, fwP).oneMinus();
  const lostRain = fRing.oneMinus().mul(uRain).mul(0.18);
  const pert = ripple.add(rainRings(p).mul(fRing)).add(rv.pert);
  m.normalNode = transformNormalToView(normalize(nBase.add(vec3(pert.x, 0, pert.y))));

  // Seen from the map (far), floodwater in a street read as grey paving: the sky's reflection and a thin film's
  // transparency took its colour. From afar it is drawn as the map shows water: a richer ochre, less mirror,
  // shallow water more opaque, and a pale wrack line where it meets dry ground.
  const far = smoothstep(220, 900, camDist);
  // Colour: pale shallows, deeper with depth; blue on the map, silty brown close up (uSilt).
  const byDepth = (a, b, c) => mix(mix(a, b, smoothstep(0, 0.8, h)), c, smoothstep(0.8, 3.5, h));
  const mapCol = mix(byDepth(pal.shallow, pal.mid, pal.deep), mix(pal.farShallow, pal.far, smoothstep(0.3, 3, h)), far.mul(0.75));
  const mudCol = mix(byDepth(color(MUD.shallow), color(MUD.mid), color(MUD.deep)), color(MUD.far), far.mul(0.6));
  // The river from afar: dark in its deep channel, lighter and more turbid toward the banks (riverLook's turbid).
  const riverBlue = mix(pal.chan, pal.bank, rv.turbid);
  // Near water, the map's pale blue read as painted plastic: blue close by is a darker, greyer blue that the
  // sky's reflection lightens toward the distance.
  const blue = mix(mix(mapCol, riverBlue, rv.on), mix(pal.near, pal.nearDeep, smoothstep(0, 1.5, h)), far.oneMinus().mul(0.85));
  // Foam: fast water and the thin edge, broken up by flowing noise.
  const foamN = two((q, n) => noise1(q.mul(0.8).add(n))).mul(0.5).add(0.5);
  // The river's own water: paler and siltier toward the banks, in eddies, boils and pier wakes; slicks a shade apart.
  // (blue's banks are in riverBlue; the silty river keeps its paler margins by rv.tint) Slicks a shade apart, and
  // from afar the current's broad bands a shade lighter.
  const col = mix(blue, mix(mudCol, color("#a08a5e"), rv.tint), uSilt)
    .mul(rv.slick.sub(0.5).mul(rv.on).mul(0.1).add(1)).mul(rv.bands.mul(0.16).add(1)).toVar();
  const fade = smoothstep(0.003, 0.03, h);
  const shore = smoothstep(0.006, 0.07, h).oneMinus().mul(fade).mul(far.mul(0.55).add(0.1));
  const streaks = lite ? float(0) : scumLines(flow, vel, speedD).mul(near);
  const foam = clamp(max(max(max(max(smoothstep(0.9, 2.2, speed), smoothstep(0.006, 0.035, h).oneMinus().mul(0.45)).mul(smoothstep(0.35, 0.75, foamN)), shore), streaks), rv.foam), 0, 1).toVar();
  const ov = extentOverlay(mix(col, color("#ece6d4"), foam), positionWorld);
  m.colorNode = ov.col;
  m.roughnessNode = max(mix(mix(float(0.07), float(NATURAL ? 0.2 : 0.3), far).add(rv.rough).add(lostR).add(lostRain), float(0.55), foam), ov.line);
  // At dusk the blue sky it mirrors turned street water grey-blue; mirror less of it after dark.
  m.specularIntensityNode = mix(mix(float(0.9), mix(float(0.5), float(0.45), uSilt), uWalk), mix(float(NATURAL ? 1 : 0.45), float(0.35), uSilt), far).mul(uNight.mul(NATURAL ? 0 : -0.45).add(1));
  const solid = max(far, uNight.mul(0.8));   // at night a see-through film shows nothing, so draw it as from afar
  const thick = mix(smoothstep(0, 0.4, h).mul(far.oneMinus()).add(smoothstep(0, 0.35, h).mul(far)).min(1), smoothstep(0, 0.35, h), uSilt);
  m.opacityNode = max(max(mix(mix(float(0.25), float(0.75), solid), float(0.95), thick), foam), ov.line).mul(fade);   // near, a film of water reads as a wet sheen; silty water is opaque by 35 cm
  m.envMapIntensity = 1.1;                   // water mirrors the sky far more than lawn does
  // After dark floodwater lost its colour against the streets: it carries a little of its own silty colour, as
  // if lit by the city, and the wrack line a little more. Linear light.
  // Under a lamp or in front of a lit shopfront the silty water is lit too (the night light map, nightlight.js), and by
  // signals' coloured light (round the viewer).
  // (No shop light over floodwater deep enough to be in the shop: its power is off, power.js.)
  const nlw = nightLightAt(p);
  const lampsW = lampRGB(1, 0.76, 0.5).mul(nlw.lamp).add(vec3(1, 0.86, 0.68).mul(nlw.shop).mul(smoothstep(0.08, 0.25, h).oneMinus()));
  m.emissiveNode = mix(col, color("#ece6d4"), foam).mul(mix(float(0.11), float(0.1), foam))
    .add(col.mul(lampsW.add(signalGlowAt(p).mul(1.5))).mul(0.3)).mul(uNight).mul(fade);
  if (NATURAL) m.emissiveNode = m.emissiveNode.add(pal.sky.mul(mix(pal.skyNear.mul(far.oneMinus()), pal.skyDusk, uNight)).mul(uSilt.oneMinus()).mul(fade));
  return m;
}

// Scum lines drawn out along the flow, carried with it, so water that moves shows which way. Each line is cut into patches a
// few metres long by a coarser noise: unbroken, they read as ruled paint.
function scumLines(flow, vel, speedD) {
  // (A round noise averaged along the flow's direction. Stretching the noise in the flow's own coordinates put its origin at the
  // tile's middle, so half a kilometre out the smallest turn of the flow sheared the lines into fans of hairlines.)
  const dir = vel.div(max(speedD, 0.01)), drawnOut = (q, n) => [-1.2, -0.4, 0.4, 1.2].map(t => noise1(q.add(dir.mul(t)).mul(1.1).add(n))).reduce((a, b) => a.add(b)).mul(0.5);
  const streak = (q, n) => drawnOut(q, n).mul(smoothstep(0.0, 0.45, noise1(q.mul(0.18).add(n.add(3)))));
  return smoothstep(0.2, 0.7, flow.two(streak)).mul(smoothstep(0.08, 0.45, speedD)).mul(0.3);
}

// ---------- the water on foot ----------
// refl: the mirror of the street (a reflector node); null for phones and the lite version.
// plain: the lite version on a computer, which leaves out the finer detail as phones do. It is also what shows for the first
// seconds of an early walk, so its colours and murk are the full one's, line for line.
function walkWater(tex, refl = null, plain = false) {
  const F = sampler(tex), m = new THREE.MeshPhysicalNodeMaterial({ transparent: true, metalness: 0, ior: 1.333 });
  // Still water in a street is level, but the model's neighbouring cells stand 2 to 5 cm apart: too little to see, yet at eye level it bent the
  // reflections (without the mirror, the plain version's) into folds. A slope counts from 1 in 33, in full from 1 in 12.
  const nLift = lift(m, F), tilt = nLift.xz.div(nLift.y.max(0.05)).toVar(), nBase = normalize(vec3(0, 1, 0).add(vec3(tilt.x, 0, tilt.y).mul(smoothstep(0.03, 0.08, length(tilt))))).toVar();
  const phone = quality === "low", lite = phone || plain, look = LOOK;
  const p = positionWorld.xz, f = F.bilinear(toGrid(p)).toVar();
  const h = f.y.max(0).toVar(), velM = vec2(f.z, f.w), speed = length(velM).toVar();
  const rv = riverLook(p, lite, false), vel = velM.add(rv.vel).toVar(), speedD = length(vel).toVar(), dir = vel.div(max(speedD, 0.01)).toVar();
  const flow = flowMap(p, vel), { two } = flow;
  const eye = cameraPosition.sub(positionWorld).toVar(), camDist = length(eye).toVar(), toEye = eye.div(camDist).toVar(), near = smoothstep(25, 70, camDist).oneMinus();
  const fwP = fwidth(p.x).add(fwidth(p.y)).toVar();

  // The shape of the surface. Slow swells of a couple of metres and 60 cm, carried with the flow …
  const amp = clamp(speed.mul(0.09), 0, 0.2).add(uChop.mul(lite ? 0.045 : 0.03));
  let pert = two((q, n) => noise2(q.mul(0.45).add(n))).add(two((q, n) => noise2(q.mul(1.6).add(n.add(11.3)))).mul(0.6)).mul(amp).mul(flow.even);
  // … and on a computer small waves in three sizes, each running its own way (a breeze, and what walls send back), livelier
  // where the water runs and none in the last centimetres at the edge. `lost`: what is too fine to draw at this distance.
  let lost = float(0);
  const go = (q, L, a, v) => { const c = Math.cos(a), s = Math.sin(a), g = waves(vec2(q.x.mul(c).add(q.y.mul(s)), q.y.mul(c).sub(q.x.mul(s))).div(L).add(vec2(time.mul(-v / L), 0))); return vec2(g.x.mul(c).sub(g.y.mul(s)), g.x.mul(s).add(g.y.mul(c))); };
  if (lite) {
    // (Phones and the lowest level: two of them, a breeze's own, not carried by the flow. Without any, open water lay like milk
    // and mirrored a wall as one smooth slab.)
    const wA = clamp(speed.mul(0.1), 0, 0.08).add(uChop.mul(0.055)).mul(smoothstep(0.01, 0.2, h)).toVar();
    // (A third within a few metres of the eye, a hand across: swimming, 30 cm off the water, the others were each a screen wide and it looked smeared.)
    pert = pert.add(go(p, 2.6, 0.5, 0.25).add(go(p, 0.9, 2.3, 0.15).mul(0.6)).add(go(p, 0.27, 1.3, 0.1).mul(smoothstep(0.004, 0.03, fwP).oneMinus().mul(0.45))).mul(wA));
    lost = smoothstep(0.03, 0.5, fwP).mul(wA).mul(0.5);
  } else {
    const wA = clamp(speed.mul(0.16), 0, 0.14).add(uChop.mul(0.06)).mul(smoothstep(0.01, 0.2, h)).toVar();
    const drift = (L, a, v) => two((q, n) => go(q.add(n.mul(1.7)), L, a, v)).mul(flow.even);
    let chop = drift(5.2, 0.5, 0.32).add(drift(2.1, 2.3, 0.22).mul(0.7)).add(drift(0.83, 4.1, 0.15).mul(0.5)).mul(wA);
    lost = smoothstep(0.03, 0.5, fwP).mul(wA).mul(0.5);
    if (FILM) {
      const px = fwP.max(1e-4), fine = [[2.35, 0.4, 0.3, 0.045], [1.57, 1.3, 0.26, 0.05], [0.83, 0.75, 0.2, 0.06], [0.53, 2.2, 0.17, 0.06], [0.187, 2.7, 0.14, 0.07], [0.083, 5.0, 0.1, 0.05]].map(([L, a, v, k]) => drift(L, a, v).mul(k).mul(smoothstep(L / 2, L * 4, px).oneMinus())).reduce((a, b) => a.add(b));
      // Calmer and livelier patches a few metres wide: even all over, the ripples lined up into a weave.
      const lively = noise2(vec2(p.x.mul(0.86).add(p.y.mul(0.5)).div(2.7).add(time.mul(0.03)), p.y.mul(0.86).sub(p.x.mul(0.5)).div(4.3))), patchy = lively.x.mul(0.9).add(lively.y.mul(0.5)).add(0.85).clamp(0.2, 1.6);
      pert = pert.mul(uStill.mul(0.75).oneMinus()).add(fine.mul(uStill).mul(patchy)); chop = chop.mul(uStill.mul(0.7).oneMinus()); lost = lost.mul(uStill.mul(0.8).oneMinus());
    }
    if (FILM) {
      const px = fwP.max(1e-4), short = [[7, 0.3, 0.5, 0.35], [2.6, 1.9, 0.4, 0.8], [1.05, 3.6, 0.3, 0.7], [0.42, 5.2, 0.22, 0.55]].map(([L, a, v, k]) => drift(L, a, v).mul(k).mul(smoothstep(L / 2, L * 4, px).oneMinus())).reduce((a, b) => a.add(b));
      pert = pert.add(short.mul(uRough).mul(rv.on).mul(0.4)); lost = lost.add(uRough.mul(rv.on).mul(smoothstep(0.4, 5, px)).mul(0.07));
    }
    pert = pert.add(chop.mul(uFull));
  }
  const wk = wakeNode(p);
  // Rain on it: the wide rings of the big drops, and on computers, near you, the small quick ones that roughen the whole surface in a
  // downpour (two layers at a slant to each other, or their squares show). None under a bridge or an awning.
  const open = shelterAt(p).oneMinus().toVar(), wetNear = smoothstep(9, 24, camDist).oneMinus();
  const drops = lite ? vec2(0) : rainRings(p, 0.42, 1.7, 1.5, 0.16).add(rainRings(vec2(p.x.mul(0.8).sub(p.y.mul(0.6)), p.x.mul(0.6).add(p.y.mul(0.8))), 0.61, 1.4, 1.3, 0.15)).mul(wetNear);
  pert = pert.add(rainRings(p).add(drops).mul(open)).add(wk.pert).add(rv.pert);
  // Where a current meets a post, a trunk or a pier (obstacles.js).
  const push = pushNode(p, dir).toVar();
  pert = pert.add(push.xy.mul(lite ? 0.5 : 1));                     // (without the chop about it, it drew as rings in oil)
  if (!lite) pert = pert.add(two((q, n) => noise2(q.mul(4).add(n))).mul(push.w).mul(0.35));
  pert = pert.toVar();
  const nWorld = normalize(nBase.add(vec3(pert.x, 0, pert.y))).toVar();
  m.normalNode = transformNormalToView(nWorld);

  // Colour. Turbid water seen into gives back little light, more where shallow, with faint swirls of silt carried in the flow.
  // In the street look (bounced light) it is the milky brown of the real floods; without it that read as a sheet of sand,
  // so there it is a dark khaki.
  const foamN = two((q, n) => noise1(q.mul(0.8).add(n))).mul(0.5).add(0.5).toVar();
  const khaki = mix(mix(color("#796b4d"), color("#56503d"), smoothstep(0, 0.5, h)), color("#454134"), smoothstep(0.5, 1.6, h)).mul(foamN.mul(0.18).add(0.91));
  // (Phones have no bounced light: a little lighter silt, with the sun on it dimmed below as in the street look.)
  const mud = phone ? mix(color("#8a7d64"), color("#6f634d"), smoothstep(0.1, 1.2, h)).mul(foamN.mul(0.14).add(0.93)) : look ? mix(khaki, mix(color("#a99a80"), color("#94846a"), smoothstep(0.1, 1.2, h)).mul(foamN.mul(0.12).add(0.94)), uLook.mul(0.9)) : khaki;
  const blueNear = mix(pal.near, pal.nearDeep, smoothstep(0, 1.5, h));
  const col = mix(blueNear, mix(mud, color("#6e6248"), rv.tint), uSilt).mul(rv.slick.sub(0.5).mul(rv.on).mul(0.1).add(1)).toVar();

  // How much water the eye looks through: from the depth buffer on a computer (the ground, a kerb, a wall or a post behind
  // it); elsewhere from the depth and the angle of view over level ground.
  let path = h.div(abs(toEye.y).max(0.04)), touch = float(1), line = float(0);
  if (refl) {
    const behind = perspectiveDepthToViewZ(walkDepth().x, cameraNear, cameraFar);
    path = mix(path, positionView.z.sub(behind).max(0).mul(positionView.length().div(positionView.z.negate().max(0.01))), uFull).toVar();
    // Against walls, posts and kerbs the surface thins over the last couple of centimetres instead of ending in a cut line,
    // and a little scum gathers in broken lengths where the water runs along it, next to none where it stands.
    touch = smoothstep(0, 0.03, path);
    line = smoothstep(0.02, 0.12, path).oneMinus().mul(smoothstep(0.1, 0.22, h)).mul(smoothstep(12, 30, camDist).oneMinus())
      .mul(smoothstep(0.5, 0.8, foamN)).mul(smoothstep(0.04, 0.4, speed).mul(0.7).add(0.04)).mul(uFull);
  }

  // Foam and scum: fast water; a thread of froth along the edge, broken by the flowing noise; lines drawn out along the flow.
  const edgeN = noise1(p.mul(2.3)).toVar();                                     // rags the water's edge by a centimetre
  const hE = h.add(edgeN.mul(0.012)), fade = smoothstep(0.002, 0.022, hE).toVar();
  const froth = smoothstep(0.004, 0.014, hE).mul(smoothstep(0.014, 0.04, hE).oneMinus()).mul(smoothstep(0.52, 0.75, foamN)).mul(0.5);
  let foam = max(max(smoothstep(0.9, 2.2, speed).mul(smoothstep(0.35, 0.75, foamN)), froth), max(rv.foam, wk.churn));
  if (lite) {
    // (phones and the lowest level: flecks of two sizes)
    const v = two((q, n) => vec2(noise1(q.mul(5).add(n)), noise1(q.mul(17).add(n.add(9))))).mul(flow.even).toVar(), T = mix(float(0.95), float(0.2), push.z);
    foam = max(foam, smoothstep(T, T.add(0.5), v.x.mul(0.8).add(v.y.mul(0.9))).mul(smoothstep(0.02, 0.2, push.z)).mul(0.5));
  } else {
    // Where the current works on something (`stir`: along a wall or a shallow kerb, behind a post, a pier, a car or somebody's legs,
    // and wherever shallow water runs fast enough to break by itself, near the speed of its own waves): broken threads of fine froth,
    // drawn out along the flow, nearly closed at the wall and opening into flecks as they drift off; none in still water. (Lines
    // along a noise's zero read as handwriting, round patches as soap. Carried in the flow's two layers, like everything else here.)
    const stir = max(push.z, smoothstep(0.5, 1, speed.div(sqrt(h.max(0.04).mul(9.81)))).mul(smoothstep(0.25, 0.5, speed)).mul(0.6)).toVar();
    const lace = two((q, n) => { const a = [-0.32, 0, 0.32].map(t => noise1(q.add(dir.mul(t)).mul(3.4).add(n))).reduce((a, b) => a.add(b)).mul(0.58), g = noise2(q.mul(17).add(n.add(9))); return vec3(a, g); }).mul(flow.even).toVar();
    const T = mix(float(0.95), float(-0.2), stir), shed = smoothstep(T.add(0.12), T.add(0.48), lace.x.mul(1.2).add(lace.y.mul(0.55)).add(lace.z.mul(0.25))).mul(mix(float(0.35), float(0.8), stir)).mul(lace.z.mul(0.6).add(0.8).clamp(0.4, 1)).mul(smoothstep(0.02, 0.15, stir));
    foam = max(max(max(foam, line.mul(lace.y.mul(0.8).add(0.4).clamp(0, 0.8))), scumLines(flow, vel, speedD).mul(near)), shed);
  }
  foam = foam.clamp(0, 1).toVar();
  const froths = color("#e0d5bf");                                 // (brown-white: river froth, with silt in it)
  let surf = mix(col, froths, foam), speck = float(0);
  if (!lite) {
    // Floating leaves, sticks and litter, carried by the flow: a scatter of specks in each flow layer, scattered
    // afresh each cycle while that layer is faded out. Close up only (they would shimmer farther off), of many sizes.
    // (On the river, with its own floating debris, only within about 15 m: farther off they lined up in rows.)
    const specks = (q0, n, seed) => {
      const q = q0.div(0.8), id = floor(q), fq = fract(q);
      const k = id.x.mul(41.3).add(id.y.mul(289.1)).add(floor(n).mul(17.7)).add(seed);
      const off = vec2(hash(k.add(1.3)), hash(k.add(7.1))).mul(0.6).add(0.2), ang = hash(k.add(3.7)).mul(6.283);
      const d = fq.sub(off), cs = vec2(ang.cos(), ang.sin());
      const r = length(vec2(dot(d, cs), dot(d, vec2(cs.y.negate(), cs.x)).mul(2.4))), size = hash(k.add(9.3)).mul(0.9).add(0.25);
      return vec2(smoothstep(size.mul(0.035), size.mul(0.07), r).oneMinus().mul(step(hash(k), 0.035)), hash(k.add(5.5)));
    };
    const s0 = specks(flow.q0, flow.cyc, 0), s1 = specks(flow.q1, flow.cyc.add(0.5), 50);
    speck = s0.x.mul(flow.w0).add(s1.x.mul(flow.w0.oneMinus())).mul(near).mul(smoothstep(0.04, 0.12, h)).mul(rv.on.mul(smoothstep(8, 20, camDist)).oneMinus()).mul(uFull).toVar();
    const kind = select(s0.x.mul(flow.w0).greaterThan(s1.x.mul(flow.w0.oneMinus())), s0.y, s1.y);      // (its own layer's: a blend of the two changed a leaf's colour as it went)
    const speckCol = mix(mix(color("#3d3220"), color("#56622c"), step(0.5, kind)), color("#d8d2c0"), step(0.82, kind));
    surf = mix(surf, speckCol, speck);
  }
  // The rings round a wading walker: crests a little lighter, troughs darker, so they read looking down too
  // (where the water mirrors little and bent normals alone barely show).
  // The same for every wave and for a current's push, by its slope: a face turned from you shows you more of the lit silt under
  // it, one turned to you less. Without it the water at your feet, which mirrors only a few percent, lay flat as paint.
  const fwd = toEye.xz.negate().div(length(toEye.xz).max(0.001)).toVar(), away = dot(pert, fwd).toVar();
  surf = surf.mul(wk.shade.mul(0.22).add(1)).mul(away.mul(lite ? 1 : 1.9).add(1).clamp(0.6, 1.5)).toVar();

  // Fresnel: water mirrors the street at a glancing look and lets you see into it looking down, from the rippled normal, so
  // the chop at your feet catches the sky in glints and the mirror comes in unevenly rather than along a line; a little more
  // than Schlick's 2% straight down (3%), as a rippled surface shows a little more sky that way.
  let fres = pow(abs(dot(toEye, nWorld)).oneMinus().max(0), 5).mul(0.97).add(0.03).toVar();
  if (FILM) fres = fres.mul(uMuddy.mul(0.7).oneMinus()).toVar();
  // The mirror is one level plane, at the water round where the walker looks; where the surface stands off it (a
  // pool at another level, a street falling toward the river) the street seen in it slides off what it mirrors,
  // by twice the difference. There the mirror gives way, from 6 to 22 cm off, to the stand-in worked out from the city's
  // heights (standin.js), which is also all there is where no mirror is drawn.
  const onPlane = refl ? smoothstep(0.06, 0.22, abs(f.x.mul(uVex).sub(uPlane))).oneMinus().mul(uFull).toVar() : float(0);
  const shows = fres.mul(foam.max(speck).oneMinus()).mul(touch).toVar();
  // After dark the silt gives back next to nothing: at night street water is dark, and what it shows is the lamps and lit
  // windows in it. (Lit as by day it read as a smooth sheet of tan mud, brighter than the road beside it.)
  m.colorNode = surf.mul(fres.mul(foam.oneMinus()).mul(0.75).oneMinus()).mul(uNight.mul(phone ? -0.6 : NIGHT_DARK).add(1)).mul(FILM ? uMuddy.mul(0.9).add(1) : 1);
  m.roughnessNode = mix(float(0.07).add(rv.rough).add(lost), float(0.55), foam);
  const plainSpec = phone ? float(0.7) : mix(float(0.5), float(0.45), uSilt).mul(uNight.mul(-0.45).add(1));
  m.specularIntensityNode = refl ? mix(plainSpec, float(0.35), uFull) : plainSpec;
  // Murk: what lies under is seen by light that went down to it and came back up along the view ray, lost as exp(−7 m⁻¹ ×
  // that length), the way down taken as the view path × cos (as over level ground). Looking down, the kerb, road paint and
  // paving show faintly through 10–20 cm of clear water and are gone by 40 cm; silty floodwater (uSilt) hides them within a few centimetres. A few metres off, where the ray runs a long way under the
  // surface, even shallow water is opaque. After dark see-through water shows little, so it is drawn more solid.
  const body = exp(path.mul(abs(toEye.y).add(1)).mul(mix(float(7), float(24), uSilt).negate())).mul(uNight.mul(-0.5).add(1)).oneMinus().mul(touch);
  const alpha = max(max(body, foam.max(speck)), shows.mul(0.95)).mul(fade).toVar();
  m.opacityNode = alpha;
  m.envMapIntensity = 0.2; skyLightOnly(m);  // (the mirror and its stand-in hold the sky)

  // Light of its own after dark, linear: a little of its silty colour, as if lit by the city; lamps, shopfronts and signals
  // on the silt (little of it comes back) and caught on the slopes of the waves that lean their way.
  const nlw = nightLightAt(p);
  const lampsW = lampRGB(1, 0.76, 0.5).mul(nlw.lamp).add(vec3(1, 0.86, 0.68).mul(nlw.shop).mul(smoothstep(0.08, 0.25, h).oneMinus())).add(signalGlowAt(p).mul(1.5));
  const glint = lite ? float(0) : smoothstep(0.05, 0.16, length(pert)).mul(0.035);
  let glow = surf.mul(lite ? 0.045 : 0.02).add(surf.mul(lampsW).mul(fres.oneMinus().mul(lite ? 0.1 : FILM ? uLampGlow : 0.06))).add(lampsW.mul(glint)).mul(uNight).mul(fade);
  const gain = uNight.mul(look ? 0.35 : 0.4).add(look ? 0.8 : 0.55), ray = reflect(toEye.negate(), nWorld).toVar(), bounced = normalize(vec3(ray.x, abs(ray.y).add(0.004), ray.z)).toVar();
  if (refl) {
    // The mirror, bent by the waves as a level sheet of water bends it. A slope toward or away from you tilts the ray by
    // twice as much, up and down; a slope to the side turns it only by that times the sine of the angle you look at, so
    // reflections are drawn out into tall streaks, not blotches. A ray that would go down into the water comes back up
    // (it meets the next wave). Three reads along the way it is bent, wider where the waves are too fine to draw.
    const a = away, b = pert.y.mul(fwd.x).sub(pert.x.mul(fwd.y)), s = abs(toEye.y);
    const lift2 = k => abs(s.sub(a.mul(2 * k))).sub(s).add(lost.mul(k)).mul(MIRROR_BEND);
    const at = k => refl.sample(refl.uvNode.add(vec2(b.mul(s).mul(MIRROR_BEND * 1.2 * k), lift2(k)))).rgb;
    const seen = FILM ? mix(at(0.45).mul(0.35).add(at(1).mul(0.4)).add(at(1.7).mul(0.25)), at(1), uStill) : at(0.45).mul(0.35).add(at(1).mul(0.4)).add(at(1.7).mul(0.25));
    // Blending scales everything by the opacity, but a reflection doesn't fade where the water is clear: divide it
    // back out, so shallow water at your feet mirrors the sky as strongly as deep water does.
    glow = glow.add(seen.mul(shows).mul(onPlane).mul(gain).mul(fade).div(alpha.max(0.08)));
    glow = glow.add(Fn(() => {
      const s = vec3(0).toVar();
      If(onPlane.lessThan(0.99), () => { s.assign(standin(p, positionWorld.y, bounced, true).mul(shows).mul(onPlane.oneMinus()).mul(gain).mul(fade).div(alpha.max(0.08))); });
      return s;
    })());
    // The mirror's own picture of a lamp is a few pixels of its head, not as bright as the head is: the light drawn out toward the eye is
    // added by rule, as where there is no mirror.
    glow = glow.add(Fn(() => {
      const s = vec3(0).toVar();
      If(uNight.greaterThan(0.01), () => { s.assign(lampRGB(1, 0.8, 0.56).mul(lampStreaks(nWorld, clearTo(p, positionWorld.y))).mul(uNight).mul(FILM ? uLampShine : 5).mul(fres).mul(foam.oneMinus()).mul(fade).div(alpha.max(0.08))); });
      return s;
    })());
  }
  // No mirror here (phones and the lowest level): the stand-in's view of the street and the sky; in the shade of a low sun a
  // little more of the silt itself; after dark the street lamps drawn out toward the eye.
  if (!refl) glow = glow.add(standin(p, positionWorld.y, bounced, !phone, true).mul(shows).mul(gain).mul(fade).div(alpha.max(0.08))).add(Fn(() => {
    const seen = vec3(0).toVar();
    If(uNight.add(uLowSun).greaterThan(0.01), () => {
      seen.assign(surf.mul(uLowSun).mul(0.15).mul(fade).add(vec3(1, 0.8, 0.56).mul(lampStreaks(nWorld, clearTo(p, positionWorld.y))).mul(uNight).mul(fres).mul(foam.oneMinus()).mul(fade).div(alpha.max(0.08))));
    });
    return seen;
  })());
  m.emissiveNode = glow;
  if (look && refl) m.userData.blockMirror = true;
  if (look || phone) {
    // In full sun that brown, lit like paint, was as bright as the paving beside it and read as wet sand. Sunlight goes
    // into silty water and most of it is lost there, and what comes back shows the waves: brighter on the side of
    // each that faces the sun, darker behind. So the body takes about a quarter of the sun, by the chop's slope toward it; froth
    // floats on top and takes most of it. (Shade, lit by the sky and the street, is as it was.)
    const sunXZ = uSun.xz.div(uSun.y.max(0.25)), wave = dot(pert, sunXZ).mul(3.2).add(1).clamp(0.35, 2);
    m.receivedShadowNode = Fn(([sh]) => sh.mul(mix(float(1), mix(wave.mul(0.28), float(0.8), foam), phone ? float(1) : uLook)));
  }
  return m;
}
// 1 while the sun is low (up to about 12°, gone by 27°) in a clear sky, 0 at night, under cloud and through the day.
const ramp = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const uLowSun = uniform(0).onRenderUpdate(() => (1 - ramp(0.2, 0.45, uSun.value.y)) * (1 - uNight.value) * (1 - ramp(0.35, 1, weatherNow().cloud)));
const NIGHT_DARK = -0.78, MIRROR_BEND = 0.85;   // how far the silt darkens after dark; screens per radian the mirror moves (half the walk camera's cotangent)

const BANDS = ["#cfeaf3", "#8cc6e3", "#4a97cf", "#2161a8", "#0e3770"].map(c => color(c));
function depthMap(tex) {
  const F = sampler(tex), m = new THREE.MeshStandardNodeMaterial({ transparent: true, metalness: 0, roughness: 0.65 });
  const nBase = lift(m, F, 0.4);   // (a chart, seen from above: the drawn road's crown and kerbs cut shallow water into loose triangles)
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
  openStandin();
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
  openLast(() => walking && mode === "real" && mesh?.material === (mirror ? mats.walkLite : mats.walk) && wetNear());
  mats = { real: realistic(tex), depth: depthMap(tex), walk: walkWater(tex, mirror) };
  // The lite level has no mirror pass, but walking it keeps the walk water's close-up colour, murk, Fresnel and
  // wake (with the map material the water at your feet was a flat opaque tan sheet that read as mud): the phones'
  // version, the sky's reflection instead of the street's, murk from the depth and the angle of view.
  if (mirror) mats.walkLite = walkWater(tex, null, true);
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
// and so does the lite level (its own version, without the mirror's depth read and the finer detail). Someone who walks in
// before the full one is ready starts on the lite one (setWaterWalk("lite")), which prepares in a fraction of the time; the
// full one then comes in looking the same and eases into its mirror and waves over a second and a half (uFull).
let liteWalk = false, early = false, fullAt = 0;
// Is there water within about 70 m of the camera? Looked at now and then.
let wetAt = -1e9, wet = false;
function wetNear() {
  const t = performance.now(); if (t - wetAt < 400) return wet;
  wetAt = t; wet = false;
  const d = fieldTex.image.data, i0 = Math.round(camera.position.x / S.DX + (S.NX - 1) / 2), j0 = Math.round(camera.position.z / S.DX + (S.NY - 1) / 2), r = Math.ceil(70 / S.DX);
  for (let j = Math.max(0, j0 - r); j <= Math.min(S.NY - 1, j0 + r) && !wet; j += 2) for (let i = Math.max(0, i0 - r); i <= Math.min(S.NX - 1, i0 + r); i += 2) if (d[(j * S.NX + i) * 4 + 1] > 0.02) { wet = true; break; }
  return wet;
}
const pickMat = () => {
  if (!walking || mode !== "real") return mats[mode];
  if (early) return mats.walkLite && streetPart("waterLite") ? mats.walkLite : mats.real;
  return liteWalk && mats.walkLite ? mats.walkLite : mats[mirrorOn || !mirror ? "walk" : mats.walkLite ? "walkLite" : mode];
};
function setMat() {
  if (!mesh) return;
  const was = mesh.material, now = pickMat();
  if (now === was) return;
  mesh.material = now;
  if (now === mats.walk && was === mats.walkLite) { uFull.value = 0; fullAt = performance.now(); }
}
export function setWaterMode(m) { mode = m; setMat(); showDebris(m === "real"); }
// on: false, true, or "lite" (the full walk water isn't ready yet: the lite one as soon as it is).
export function setWaterWalk(on) { walking = !!on; early = on === "lite"; liteWalk = isLite(); if (!on) uFull.value = 1; setMat(); }
// The glass's reflection probe draws the water without the mirror (its pass is set up for the main camera).
onProbeDraw(on => { if (mesh && walking) mesh.material = on ? mats.real : pickMat(); });

// Set the mirror's plane to the water near where the walker looks: the median surface of wet cells within
// 50 m of a point 20 m ahead. Floods here are backwater, level to a few centimetres across a street. With no
// water there the mirror is switched off: the reflection pass draws the whole scene again, and in a dry street
// it would be paid for nothing (water farther off keeps the sky's reflection).
let lastPlane = 0;
export function placeMirror(x, z, yaw) {
  if (!mirror || !walking) return;
  const t = performance.now();
  if (uFull.value < 1) uFull.value = Math.min(1, (t - fullAt) / 1500);
  if (early) { setMat(); return; }
  if (t - lastPlane < 200) return; lastPlane = t;
  const lite = isLite();
  if (lite !== liteWalk) { liteWalk = lite; if (lite) mirrorOn = false; setMat(); }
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
  if (!v.length !== !mirrorOn) { mirrorOn = v.length > 0; setMat(); }
  if (!v.length) return;
  v.sort((a, b) => a[0] - b[0]);
  let acc = 0, k = 0;
  while (k < v.length - 1 && (acc += v[k][1]) < wsum / 2) k++;
  mirror.target.position.set(cx, v[k][0] * W.vex, cz);
  mirror.target.updateMatrixWorld();
  uPlane.value = v[k][0] * W.vex;
}
