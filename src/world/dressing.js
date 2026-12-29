// What people put out in the street before and during a flood: sandbags and plastic sheet (sandbags.js), closure tape and cones
// (closures.js). Shapes and one material for all of them, so they are one shader between them (computers and phones each their own).
//
// Each kind is one instanced mesh whose copies are placed by a row of F numbers:
//   (x, y, z, seed)       where its own origin goes; seed 0 to 1, its share of chance in the shader
//   (X axis, out)         world vectors its own x, y and z are laid along, with their lengths as scale;
//   (Y axis, bend)          out: 1 where rain reaches it, 0 under an awning; bend: a bag's shape bent by up to this many metres
//   (Z axis, hang)          hang: 0 for a thing that stands still, a tape's sag in metres, or -1 for a loose end
//   (r, g, b, finish)     its colour, times the shape's own; finish: over 0 a tape's stripes along its length (CHECKS and over: two rows of
//                         squares, that many less CHECKS), else minus the roughness
// A tape's shape runs from 0 to 1 along x and -0.5 to 0.5 up it: X is the whole way to its other end, Y its width, Z the way it faces.
import * as THREE from "three/webgpu";
import { attribute, positionGeometry, normalGeometry, normalLocal, positionWorld, normalWorld, varying, vec2, vec3, float, step, mix, abs, max, dot, sin, cos, fract, fwidth, smoothstep, Fn } from "three/tsl";
import { quality } from "../render/engine.js";
import { uNight } from "../render/sky.js";
import { surfaceAt, uRainWet } from "../water/field.js";
import { noise2 } from "../water/noise.js";
import { S } from "../sim/solver.js";
import { sendFirst } from "../render/upload.js";
import { nightLightAt, lampRGB, lampWall } from "./nightlight.js";
import { mudAt, mudColour, uMudAge } from "./highwater.js";
import { uWindDir, uWindFlut, uWindStr, uWindTime, gustAt } from "./wind.js";
import { W } from "./layout.js";

export const F = 20, CHECKS = 1000;

let mat = null, matFor = "";
function material() {
  const now = [S.NX, S.NY, S.DX, W.vex].join();          // (the water's and mud's nodes take these in as numbers)
  if (mat && now === matFor) return mat;
  matFor = now;
  const m = mat = new THREE.MeshStandardNodeMaterial({ metalness: 0 });
  const A = attribute("dsA", "vec4"), B = attribute("dsB", "vec4"), C = attribute("dsC", "vec4"), D = attribute("dsD", "vec4"), E = attribute("dsE", "vec4");
  m.positionNode = Fn(() => {
    const g = positionGeometry, n = normalGeometry, s = A.w.mul(6.2832).toVar();
    // A bag, sheet or cone: bent a little along its length, its own way, then laid along its axes.
    const a = g.x.mul(8).add(s).toVar(), b = g.x.mul(5.5).add(s.mul(3.1)).toVar(), w = C.w;
    const q = vec3(g.x, g.y.add(sin(a).mul(w).mul(0.5)), g.z.add(sin(b).mul(w)));
    const nq = vec3(n.x.sub(cos(a).mul(w).mul(4).mul(n.y)).sub(cos(b).mul(w).mul(5.5).mul(n.z)), n.y, n.z);
    const still = A.xyz.add(B.xyz.mul(q.x)).add(C.xyz.mul(q.y)).add(D.xyz.mul(q.z));
    const nStill = B.xyz.mul(nq.x.div(max(dot(B.xyz, B.xyz), 1e-6))).add(C.xyz.mul(nq.y.div(max(dot(C.xyz, C.xyz), 1e-6)))).add(D.xyz.mul(nq.z.div(max(dot(D.xyz, D.xyz), 1e-6))));
    // A tape: hung between its ends, pushed downwind, waves running along it and a twist that comes and goes. (Speeds are fixed and only the
    // size follows the wind, or the waves would jump as it changes.)
    const t = g.x, L = B.xyz.length().toVar(), loose = step(D.w, -0.5), env = mix(sin(t.mul(3.1416)), t.mul(t), loose).toVar(), T = uWindTime;
    const gust = gustAt(A.x, A.z).toVar(), run = t.mul(L).toVar(), face = D.xyz;
    const push = dot(uWindDir, face.xz).mul(uWindStr).mul(gust).mul(L.mul(0.05).add(loose.mul(0.3)));
    const wave = sin(run.mul(2.4).sub(T.mul(5.2)).add(s)).add(sin(run.mul(6.3).sub(T.mul(9.7)).add(s.mul(2))).mul(0.35)).mul(uWindFlut).mul(gust).mul(loose.add(1.2));
    const th = sin(run.mul(1.7).add(s)).mul(0.55).add(sin(run.mul(3.1).sub(T.mul(4.1)).add(s)).mul(uWindFlut.mul(11).add(0.1))).mul(env).toVar(), c = cos(th), k = sin(th), wide = C.xyz.length();
    const hung = A.xyz.add(B.xyz.mul(t)).sub(vec3(0, t.mul(t.oneMinus()).mul(4).mul(max(D.w, 0)), 0)).add(face.mul(push.add(wave).mul(env))).add(C.xyz.mul(c).add(face.mul(wide.mul(k))).mul(g.y));
    const nHung = face.mul(c).sub(C.xyz.div(max(wide, 1e-4)).mul(k)).mul(n.z);
    const tape = step(0.0005, abs(D.w)).toVar();
    normalLocal.assign(mix(nStill, nHung, tape).normalize());
    return mix(still, hung, tape);
  })();

  const tone = varying(E, "vDsTone"), stripes = step(0.001, tone.w);
  // Tape: slanting bands of its colour on white, an even mix where they are finer than the pixels.
  // Or squares in two rows, each a half step on from the other.
  const squares = step(CHECKS - 0.5, tone.w), along = varying(vec2(positionGeometry.x.mul(E.w.max(0).sub(step(CHECKS - 0.5, E.w).mul(CHECKS))), positionGeometry.y), "vDsAlong");
  const u = along.x.add(mix(along.y.mul(0.4), step(0, along.y).mul(0.5), squares)), aa = fwidth(along.x).add(fwidth(along.y).mul(0.4)).toVar();
  const band = mix(smoothstep(float(0.5).sub(aa.min(0.45)), float(0.5).add(aa.min(0.45)), abs(fract(u).sub(0.5)).mul(2)), float(0.5), smoothstep(0.35, 0.8, aa));
  const base = mix(attribute("color", "vec3").mul(tone.xyz), mix(tone.xyz, vec3(0.78), band), stripes).toVar();
  const rough = mix(tone.w.negate().max(0.05), float(0.45), stripes);
  if (quality === "low") { m.colorNode = base; m.roughnessNode = rough; return m; }

  // A bag's cloth, near: a coarse weave, creases running in from its ends and drawn along it, a few scuffs, and nearly dark beneath, where the
  // next bag or the paving is hard against it. (The bounced light is read 1.4 m out, so a face looking down took light from under the ground.)
  const bag = step(tone.w, -0.7), at = varying(vec2(positionGeometry.x, positionGeometry.z.add(positionGeometry.y.mul(0.9))), "vDsAt"), own = varying(A.w, "vDsSeed").mul(37);
  const th = at.mul(150), fine = fwidth(th.x).add(fwidth(th.y)).toVar(), end = smoothstep(0.1, 0.27, abs(at.x)).toVar();
  const crease = noise2(vec2(at.x.mul(9).add(own), at.y.mul(34).add(own.mul(1.7)))).toVar(), scuff = noise2(at.mul(11).add(own.mul(2.3))).x;
  const weave = sin(th.x.mul(6.2832)).mul(sin(th.y.mul(6.2832))).mul(0.07).mul(smoothstep(0.35, 0.9, fine).oneMinus());
  const cloth = weave.add(crease.x.mul(end.mul(0.17).add(0.05))).add(crease.y.mul(0.05)).add(scuff.mul(0.07)).add(1);
  const dry = base.mul(mix(float(1), cloth.mul(smoothstep(-0.75, 0.05, normalWorld.y).mul(0.82).add(0.18)), bag)).toVar();

  // (The bags are white plastic weave, which darkens little.) Wet by rain where no awning keeps it off, and by the flood to a hand's breadth over its water; muddy once it has gone.
  const p = positionWorld, over = p.y.sub(surfaceAt(p).mul(W.vex)), soak = smoothstep(0.02, 0.11, over).oneMinus().mul(step(-1.4, over));
  const wet = max(soak, varying(B.w, "vDsOut").mul(uRainWet).mul(0.85)).toVar(), mud = mudAt(p).toVar();
  const col = mix(dry.mul(wet.mul(mix(float(0.42), float(0.2), bag)).oneMinus()), mudColour(), mud).toVar();
  m.colorNode = col;
  m.roughnessNode = mix(mix(rough, rough.min(0.5), wet), mix(float(0.5), float(0.95), uMudAge), mud);
  // After dark the lamps and shops light it as they do the wall behind (city.js), and its top a little more.
  const nl = nightLightAt(p.xz.add(normalWorld.xz.mul(0.5)));
  m.emissiveNode = col.mul(lampRGB(1, 0.76, 0.5).mul(nl.lamp).add(vec3(1, 0.86, 0.68).mul(nl.shop).mul(0.6))).mul(lampWall).mul(normalWorld.y.max(0).mul(0.35).add(0.75)).min(0.34).mul(uNight);
  return m;
}

// A mesh of up to `max` copies of `geo` (position, normal, color). Hidden, and one copy of no size, until show(n) says how many of
// `buf.array`'s rows to draw (never none, or the warm-up would have nothing to build a shader for).
export function dressMesh(scene, geo, max, name, shadow = true) {
  const g = new THREE.InstancedBufferGeometry();
  g.index = geo.index; for (const k of ["position", "normal", "color"]) g.setAttribute(k, geo.attributes[k]);
  const buf = new THREE.InstancedInterleavedBuffer(new Float32Array(max * F), F);
  ["dsA", "dsB", "dsC", "dsD", "dsE"].forEach((k, i) => g.setAttribute(k, new THREE.InterleavedBufferAttribute(buf, 4, i * 4)));
  g.instanceCount = 1;
  const mesh = new THREE.Mesh(g, material());
  mesh.name = name; mesh.frustumCulled = false; mesh.castShadow = shadow && quality !== "low"; mesh.receiveShadow = true; mesh.visible = false;
  scene.add(mesh);
  return { mesh, array: buf.array, max, show(n) { g.instanceCount = Math.max(1, n); mesh.visible = n > 0; sendFirst(buf, n); }, drop() { mesh.parent?.remove(mesh); g.dispose(); } };
}

// ---- Shapes ----
const tones = (g, f) => {
  const P = g.attributes.position, n = P.count, c = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) c.set(f(P.getX(i), P.getY(i), P.getZ(i), i), i * 3);
  g.setAttribute("color", new THREE.BufferAttribute(c, 3));
  return g;
};
const pow = (v, e) => Math.sign(v) * Math.abs(v) ** e;

// A filled sandbag lying flat, 0.56 m long (x), 0.33 wide (z) and 0.125 high, its foot at y = 0: a sewn tube, so round along its sides and
// pinched to a flat seam at its ends; folds run in from the seams, and the sand sits in lumps. `ns` rings of `nr` points.
export function bagGeometry(ns, nr) {
  const pos = [], idx = [], shade = [], hl = 0.28;
  for (let i = 0; i <= ns; i++) {
    const s = Math.sin((i / ns * 2 - 1) * Math.PI / 2), e = Math.abs(s), end = Math.max(0, (e - 0.42) / 0.58) ** 1.5, hw = 0.165 * (1 - 0.13 * e ** 3), hv = 0.0575 * Math.max(0, 1 - e ** 3.4) ** 0.55 + 0.006;
    for (let j = 0; j < nr; j++) {
      const q = j / nr * 2 * Math.PI, c = Math.cos(q), y = Math.sin(q), lie = y < 0 ? 0.6 : 0.82;    // (flatter below, where it lies)
      const fold = Math.sin(c * 9 + s * 3 + (s > 0 ? 1.1 : 4)) * end * (1 - e ** 14) + 0.45 * Math.sin(s * 19 + c * 5) * Math.abs(c) ** 3 * (1 - end), lump = Math.sin(s * 5.2 + 0.7) * Math.cos(q * 2 + 1.3) + 0.6 * Math.sin(s * 9 + q);
      const d = fold * 0.0075 + lump * 0.0042 * (1 - e ** 6), z = pow(c, 0.8) * hw, v = pow(y, lie) * hv;
      pos.push(hl * s * (0.94 + 0.06 * c * c) + (s > 0.8 ? 0.006 * Math.sin(c * 7) : 0), Math.max(0, 0.0605 + v + d * y), z + d * c * 1.3);
      // Darker in the folds, at the seams and low on its sides, where the bags beside it keep the light off.
      const sh = (0.93 + fold * 0.085) * (1 - 0.45 * Math.max(0, -y) ** 0.7) * (1 - 0.24 * Math.max(0, (e - 0.86) / 0.14));
      shade.push(sh, sh * (0.985 - 0.02 * end), sh * (0.955 - 0.05 * end));
    }
  }
  for (let i = 0; i < ns; i++) for (let j = 0; j < nr; j++) { const a = i * nr + j, b = i * nr + (j + 1) % nr; idx.push(a, a + nr, b, b, a + nr, b + nr); }
  for (const [o, f] of [[0, 0], [ns * nr, 1]]) for (let j = 1; j + 1 < nr; j++) f ? idx.push(o, o + j + 1, o + j) : idx.push(o, o + j, o + j + 1);
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute("color", new THREE.Float32BufferAttribute(shade, 3)); g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

// A sheet of builder's plastic stood against a wall: x -0.5 to 0.5, y 0 to about 1, creased by up to 2 cm in z, its top edge uneven and
// falling forward a little.
export function sheetGeometry() {
  const nx = 22, ny = 9, g = new THREE.PlaneGeometry(1, 1, nx, ny).translate(0, 0.5, 0), P = g.attributes.position;
  for (let i = 0; i < P.count; i++) {
    const x = P.getX(i), y = P.getY(i), sag = 0.03 * Math.sin(x * 11 + 1) + 0.022 * Math.sin(x * 27 + 2);
    P.setY(i, y * (0.97 + sag * y));
    P.setZ(i, 0.011 * Math.sin(x * 31 + y * 4) * (0.35 + 0.65 * y) + 0.008 * Math.sin(x * 14 - y * 9 + 2) + 0.006 * Math.sin(y * 17 + x * 6) + 0.025 * Math.max(0, y - 0.86) / 0.14 + 0.06 * (1 - y) ** 5);
  }
  g.computeVertexNormals(); g.deleteAttribute("uv");
  return tones(g, () => [1, 1, 1]);
}

// A tape's strip: `n` lengths, each side its own face, so it needs no two-sided shader.
export function tapeGeometry(n = 28) {
  const pos = [], nor = [], idx = [];
  for (const side of [1, -1]) for (let i = 0; i <= n; i++) for (const y of [-0.5, 0.5]) { pos.push(i / n, y, 0); nor.push(0, 0, side); }
  for (let i = 0; i < n; i++) { const a = i * 2, b = a + (n + 1) * 2; idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3, b, b + 1, b + 2, b + 1, b + 3, b + 2); }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3)); g.setIndex(idx);
  return tones(g, () => [1, 1, 1]);
}

// A traffic cone, 0.7 m high: orange with a white collar, on a black square foot.
export function coneGeometry() {
  const orange = [0.83, 0.115, 0.02], white = [0.74, 0.74, 0.72], black = [0.025, 0.025, 0.027];
  const prof = [[0.142, 0.03, orange], [0.105, 0.29, orange], [0.105, 0.29, white], [0.072, 0.47, white], [0.072, 0.47, orange], [0.032, 0.69, orange], [0.02, 0.7, orange], [0.001, 0.7, orange]], N = 14;
  const pos = [], nor = [], col = [], idx = [];
  prof.forEach(([r, y, c], k) => {
    const [a, b] = prof[k + 1] && prof[k + 1][1] > y ? [prof[k], prof[k + 1]] : [prof[k - 1] || prof[k], prof[k]], dy = b[1] - a[1], dr = a[0] - b[0], l = Math.hypot(dy, dr) || 1, up = k > 5;
    for (let j = 0; j < N; j++) { const q = j / N * 2 * Math.PI; pos.push(Math.cos(q) * r, y, Math.sin(q) * r); nor.push(...(up ? [0, 1, 0] : [Math.cos(q) * dy / l, dr / l, Math.sin(q) * dy / l])); col.push(...c); }
  });
  for (let k = 0; k + 1 < prof.length; k++) for (let j = 0; j < N; j++) { const a = k * N + j, b = k * N + (j + 1) % N; idx.push(a, a + N, b, b, a + N, b + N); }
  const foot = new THREE.BoxGeometry(0.38, 0.035, 0.38).translate(0, 0.0175, 0), o = pos.length / 3, fp = foot.attributes.position, fn = foot.attributes.normal;
  for (let i = 0; i < fp.count; i++) { pos.push(fp.getX(i), fp.getY(i), fp.getZ(i)); nor.push(fn.getX(i), fn.getY(i), fn.getZ(i)); col.push(...black); }
  for (const i of foot.index.array) idx.push(o + i);
  foot.dispose();
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3)); g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3)); g.setIndex(idx);
  return g;
}
