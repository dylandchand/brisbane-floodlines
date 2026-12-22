// Rain landing near someone on foot: a small burst of droplets where each drop strikes the road, the footpath, a deck or standing
// water, and water dripping off the awnings' outer edges while the street is wet. Nothing lands under an awning or a bridge
// (world/cover.js). The CPU only says where and when, a few dozen new ones a frame; the GPU draws each one's quarter of a second.
// Drawn for the look: how many follows the rain drawn, where each falls is chance.
import * as THREE from "three/webgpu";
import { attribute, vec2, vec3, vec4, float, uniform, cameraPosition, normalize, cross, smoothstep, length, mix, max, mrt, varying, step, sin } from "three/tsl";
import { S } from "../sim/solver.js";
import { quality, camera, MIRROR_SKIP } from "../render/engine.js";
import { uNight } from "../render/sky.js";
import { sendRange } from "../render/upload.js";
import { cellAt, groundAt, W } from "../world/layout.js";
import { surfaceAt } from "../camera/decks.js";
import { walker } from "../camera/walk.js";
import { awnings, coverAt } from "../world/cover.js";
import { nightLightAt } from "../world/nightlight.js";
import { uRainWet } from "./field.js";

const LIFE = 0.26, REACH = 16;                       // a splash's seconds; how far off they land (m)
const EDGE = 20, EVERY = 0.32, G = 9.8;              // drips: how far off (m), how far apart along an edge (m)
const uNow = uniform(0);
let now = 0, crowns = null, drips = null, pts = [], ptsAt = null, spare = 0;

// Rain drops' colour: pale by day; after dark dim, but lit by the lamps and shopfronts they fall past.
export function dropLight(xz) {
  const nl = nightLightAt(xz);
  return varying(mix(vec3(0.82, 0.86, 0.9), vec3(0.1, 0.12, 0.16).add(vec3(1, 0.78, 0.52).mul(nl.lamp.mul(0.75))).add(vec3(1, 0.88, 0.72).mul(nl.shop.mul(0.4))), uNight));
}
const quad = () => new THREE.BufferAttribute(new Float32Array([-1, 0, 0, 1, 0, 0, -1, 1, 0, 1, 1, 0]), 3);
function sheet(scene, n, name, make) {
  const g = new THREE.InstancedBufferGeometry(), a = new THREE.InstancedBufferAttribute(new Float32Array(n * 4).fill(-1e3), 4), b = new THREE.InstancedBufferAttribute(new Float32Array(n * 2), 2);
  g.setAttribute("position", quad()); g.setAttribute("spot", a); g.setAttribute("kind", b);
  g.setIndex([0, 1, 2, 2, 1, 3]); g.instanceCount = n;
  const m = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide });
  make(m);
  // As rain.js, no ambient occlusion on them. Their clear parts aren't drawn at all: they still wrote their own normal for the
  // occlusion to read, which lit the corner behind each splash as a pale square.
  m.alphaTest = 0.03;
  if (quality !== "low") m.mrtNode = mrt({ aoMask: vec4(0, 0, 0, m.opacityNode) });
  const mesh = new THREE.Mesh(g, m);
  mesh.name = name; mesh.frustumCulled = false; mesh.renderOrder = 3; mesh.visible = false; mesh.layers.set(MIRROR_SKIP);
  scene.add(mesh);
  return { mesh, a, b, n };
}
export function buildSplash(scene) {
  const low = quality === "low", at = attribute("spot", "vec4"), kind = attribute("kind", "vec2"), c = attribute("position", "vec3");
  // spot: x, y, z, when it lands; kind: half its width (m), a chance number.
  crowns = sheet(scene, low ? 160 : 900, "rain splashes", m => {
    const age = uNow.sub(at.w).div(LIFE), on = step(0, age).mul(step(age, 1)), t = age.clamp(0, 1);
    const side = normalize(cross(vec3(0, 1, 0), cameraPosition.sub(at.xyz))), w = kind.x;
    m.positionNode = at.xyz.add(side.mul(c.x.mul(w).mul(on))).add(vec3(0, c.y.mul(w).mul(1.5).mul(on), 0));
    const T = varying(t), r = varying(kind.y), q = varying(vec2(c.x, c.y));
    // A few droplets of all sizes thrown up and out, each its own way, thinning as they go, and the flash of the drop flattening.
    let k = float(0);
    for (let i = 0; i < 4; i++) {
      const s = sin(r.mul(241 + i * 97).add(i * 2.1)), h = sin(r.mul(413 + i * 61).add(i * 1.3)).mul(0.5).add(0.5), big = sin(r.mul(149 + i * 131)).mul(0.5).add(0.5);
      const at_ = vec2(s.mul(0.85).mul(T.mul(0.8).add(0.12)), h.mul(0.75).add(0.15).mul(T).mul(T.oneMinus()).mul(4).add(0.03));
      k = max(k, smoothstep(0, big.mul(0.13).add(0.06), length(q.sub(at_).mul(vec2(1, 1.3)))).oneMinus().mul(big.mul(0.6).add(0.4)));
    }
    const flat = smoothstep(0.15, 0.9, length(q.mul(vec2(1, 7)).div(T.mul(0.7).add(0.3)))).oneMinus().mul(T.oneMinus());
    m.colorNode = dropLight(at.xz);
    m.opacityNode = max(k.mul(T.mul(T).oneMinus()), flat.mul(0.8)).mul(smoothstep(REACH * 0.55, REACH, length(cameraPosition.sub(at.xyz))).oneMinus()).mul(0.5);
  });
  // spot: x, the edge's y, z, when it lets go; kind: how far it falls (m), a chance number.
  drips = sheet(scene, low ? 40 : 260, "awning drips", m => {
    const t = uNow.sub(at.w).max(0), fell = t.mul(t).mul(G / 2), on = step(fell, kind.x).mul(step(at.w, uNow));
    const to = cameraPosition.sub(at.xyz), side = normalize(cross(vec3(0, 1, 0), to)), d = length(to);
    const tall = t.mul(G * 0.022).add(0.015), wide = max(float(0.0025), d.mul(0.00062));
    m.positionNode = at.xyz.sub(vec3(0, fell, 0)).add(side.mul(c.x.mul(wide).mul(on))).add(vec3(0, c.y.mul(tall).mul(on), 0));
    m.colorNode = dropLight(at.xz).mul(1.15);
    // (fainter after dark: lit by the lamps against a black street they read as white dashes)
    m.opacityNode = varying(smoothstep(EDGE * 0.6, EDGE, d).oneMinus().mul(uNight.mul(-0.36).add(0.6))).mul(varying(c.y).mul(0.6).oneMinus());
  });
}

// Where a drop at (x, z) lands: the deck or ground at the walker's own level, or the water over it; null under cover.
function lands(x, z) {
  const c = cellAt(x, z); if (c < 0) return null;
  const s = surfaceAt(x, z, walker.feet), roof = coverAt(x, z);
  if (roof != null && s.y < roof - 0.5) return null;
  return s.deck == null && S.h[c] > 0.01 ? Math.max(s.y, groundAt(x, z) + S.h[c] * W.vex) : s.y;
}
function put(list, k, x, y, z, t, p, q) {
  list.a.array.set([x, y, z, t], k * 4); list.b.array.set([p, q], k * 2);
  list.lo = Math.min(list.lo, k); list.hi = Math.max(list.hi, k);
}
const send = l => { if (l.hi >= l.lo) for (const x of [l.a, l.b]) { x.clearUpdateRanges(); sendRange(x, l.lo, l.hi); } l.lo = 1e9; l.hi = -1; };

// The awning edges near the walker, a drip point every EVERY metres: [x, y, z, fall, how often it drips (0 … 1)].
function edgePoints(x, z) {
  pts = []; ptsAt = [x, z];
  for (const a of awnings) {
    if (a.hand) continue;
    const ex = a.x + a.nx * (a.depth - 0.02), ez = a.z + a.nz * (a.depth - 0.02);
    if (Math.hypot(ex - x, ez - z) > EDGE + a.len / 2) continue;
    for (let s = -a.len / 2 + 0.1; s < a.len / 2; s += EVERY) {
      const r = Math.abs(Math.sin((ex + a.ux * s) * 12.9898 + (ez + a.uz * s) * 78.233) * 43758.5453) % 1, px = ex + a.ux * (s + r * 0.2), pz = ez + a.uz * (s + r * 0.2);
      if ((px - x) ** 2 + (pz - z) ** 2 > EDGE * EDGE) continue;
      const g = lands(px + a.nx * 0.3, pz + a.nz * 0.3);
      if (g != null && a.edge - g > 1) pts.push([px, a.edge, pz, a.edge - g, r]);
    }
  }
}

// Each frame (rain.js): level 0 … 1, how hard it rains.
export function updateSplash(scene, dt, level) {
  const on = walker.active && !walker.flying && (level > 0.004 || uRainWet.value > 0.35);
  if (!on) { if (crowns?.mesh.visible) { crowns.mesh.visible = drips.mesh.visible = false; ptsAt = null; } return; }
  if (!crowns) { buildSplash(scene); for (const l of [crowns, drips]) { l.lo = 1e9; l.hi = -1; } }
  now += Math.min(dt, 0.1); uNow.value = now;
  crowns.mesh.visible = drips.mesh.visible = true;
  const px = camera.position.x, pz = camera.position.z, A = crowns.a.array, e = camera.matrixWorld.elements, yaw = Math.atan2(-e[8], -e[10]);
  // The splashes that are over land again somewhere in front of the viewer, as many as the rain is hard.
  const want = Math.round((crowns.n - drips.n * 0.5) * Math.sqrt(level));
  for (let k = 0; k < want; k++) {
    if (now - A[k * 4 + 3] < LIFE) continue;
    for (let tries = 0; tries < 3; tries++) {
      const a = yaw + (Math.random() - 0.5) * 2.1, r = 0.9 + REACH * Math.random() ** 0.75, x = px + Math.sin(a) * r, z = pz + Math.cos(a) * r, y = lands(x, z);
      if (y == null) continue;
      put(crowns, k, x, y + 0.004, z, now + Math.random() * 0.12, 0.03 + Math.random() ** 2 * 0.045, Math.random());
      break;
    }
  }
  // Drips: each lets go at its own beat, quicker the harder it rains, and splashes where it lands.
  if (!ptsAt || Math.hypot(px - ptsAt[0], pz - ptsAt[1]) > 4) edgePoints(px, pz);
  const D = drips.a.array, F = drips.b.array, wet = Math.min(1, level * 3) + uRainWet.value * 0.1, last = Math.round(crowns.n - drips.n * 0.5);
  for (let k = 0; k < drips.n && pts.length; k++) {
    if (now < D[k * 4 + 3] + Math.sqrt(2 * F[k * 2] / G)) continue;
    const p = pts[Math.floor(Math.random() * pts.length)];
    if (Math.random() > wet * dt * (3 + 20 * p[4] * p[4])) continue;
    put(drips, k, p[0], p[1], p[2], now, p[3], p[4]);
    put(crowns, last + spare, p[0], p[1] - p[3] + 0.004, p[2], now + Math.sqrt(2 * p[3] / G), 0.05 + p[4] * 0.03, Math.random());
    spare = (spare + 1) % (crowns.n - last);
  }
  send(crowns); send(drips);
}
export const splashState = () => ({ on: !!crowns?.mesh.visible, points: pts.length, live: crowns ? Array.from({ length: crowns.n }, (_, k) => now - crowns.a.array[k * 4 + 3]).filter(v => v > -0.2 && v < LIFE).length : 0 });
