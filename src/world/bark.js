// Bark for the trees near the viewer (trees.js): the shapes of trunks and limbs, and a surface by the tree's form.
//
// One photographed bark (Poly Haven's bark_platanus, CC0; tools/look/bark.mjs packs its slopes and tone, not its
// colour) wraps round every trunk at a tree's own size, strong or faint by form, over a pattern drawn for the form:
//   0 rough      most street trees: the photograph at full strength, furrowed;
//   1 gum        eucalypts: smooth and pale, in long patches where old bark has come away;
//   2 fig        smooth grey, faintly banded across;
//   3 ringed     palms and hoop pines: rings round the trunk.
// The forms are read from each crown's measured shape, not surveyed, so the bark is a likely one, not the tree's own.
// Until the photograph has loaded (after the first view; computers only) a flat stand-in is bound, so it builds no shader.
import * as THREE from "three/webgpu";
import { mudAt, mudColour } from "./highwater.js";
import { texture, uv, vec2, vec3, float, attribute, floor, fract, mix, select, smoothstep, max, distance, positionWorld, positionLocal, cameraPosition, normalWorldGeometry, normalize, cross, transformNormalToView, varying, Fn, texture3D, instanceColor } from "three/tsl";
import { quality } from "../render/engine.js";

export const BARK = { round: 0, umbrella: 0, column: 0, eucalypt: 1, fig: 2, palm: 3, conifer: 3, bamboo: 4 };
let photo = null, loading = false;
const tile = (data, n) => Object.assign(new THREE.DataTexture(data, n, n), { colorSpace: THREE.NoColorSpace, wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping,
  minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: true, anisotropy: 4, needsUpdate: true });
const flat = () => { const d = new Uint8Array(4 * 4 * 4); for (let k = 0; k < d.length; k += 4) d.set([128, 128, 127, 255], k); return tile(d, 4); };
export function loadBark() {
  if (loading || quality === "low" || !photo) return;
  loading = true;
  (async () => {
    const buf = await (await fetch(import.meta.env.BASE_URL + "data/look/bark.avif")).blob();
    const b = await createImageBitmap(buf, { colorSpaceConversion: "none", premultiplyAlpha: "none" }), cv = document.createElement("canvas");
    cv.width = b.width; cv.height = b.height; const g = cv.getContext("2d", { willReadFrequently: true }); g.drawImage(b, 0, 0); b.close();
    photo.value = tile(new Uint8Array(g.getImageData(0, 0, cv.width, cv.height).data.buffer), cv.width);
  })().catch(e => console.warn("bark not loaded:", e?.message || e));
}

// Each instance's bark: attribute "bk" (kind, radius at the foot in m, length in m, a random number). noise: trees.js's
// tiling 3D noise. sway(): the wind's displacement.
export function barkMaterial(std, low, sway, noise) {
  const m = std({ roughness: 0.93 });
  m.userData.blockSoft = true;             // the street look's bounced light (look/bounce.js)
  const disp = sway();
  m.positionNode = positionLocal.add(disp);
  if (low) return m;
  photo ||= texture(flat());
  const rest = positionWorld.sub(varying(disp)), bk = varying(attribute("bk", "vec4")), kind = bk.x, round_ = bk.y.mul(6.2832);
  // The photograph goes round the trunk a whole number of times, about 0.9 m each, and as far along as it does round.
  const times = max(1, floor(round_.div(0.9).add(0.5))), along = uv().y.mul(bk.z), size = round_.div(times);
  const q = vec2(uv().x.mul(times), along.div(size).add(bk.w)), t = photo.sample(q);
  const n = texture3D(noise(), rest.mul(vec3(0.9, 0.16, 0.9)).add(bk.w)), fine = texture3D(noise(), rest.mul(vec3(1.7, 0.55, 1.7)).add(bk.w.mul(1.7)));
  const near = float(1).sub(smoothstep(25, 70, distance(positionWorld, cameraPosition)));
  const is = k => kind.greaterThan(k - 0.5).and(kind.lessThan(k + 0.5));
  const gum = is(1), fig = is(2), ring = is(3), cane = is(4);
  const k = select(gum, float(0.28), select(fig, float(0.7), select(ring, float(0.55), select(cane, float(0.14), float(1)))));
  const r0 = t.b.mul(2), photoTone = mix(float(1), r0.mul(r0), k);
  // Gum: patches of new bark (cream) and old (grey-brown), long up the trunk. Rough: broad furrows between ridges.
  const patch_ = smoothstep(0.47, 0.55, n.a), rough = mix(float(0.72), float(1.12), smoothstep(0.32, 0.62, fine.a));
  const rg = fract(along.div(0.115).add(fine.r.mul(0.5)).add(n.g.mul(0.8))), ringTone = mix(float(0.66), float(1.08), smoothstep(0, 0.22, rg).mul(smoothstep(0.86, 1, rg).oneMinus().mul(0.4).add(0.6)));
  // A bamboo cane: smooth, with a pale ring over a dark line at each joint, about 38 cm apart.
  const jt = fract(along.div(0.38).add(bk.w.mul(7))), joint = mix(vec3(1), mix(vec3(0.5, 0.48, 0.42), vec3(1.55, 1.45, 1.25), smoothstep(0.03, 0.045, jt)), smoothstep(0.1, 0.125, jt).oneMinus().mul(near));
  const band = mix(float(0.8), float(1.12), smoothstep(0.35, 0.65, fine.g)).mul(mix(float(0.78), float(1.08), smoothstep(0.36, 0.58, n.b)));   // stains running down, pale lichen
  const tone = select(gum, mix(vec3(0.7, 0.66, 0.62), vec3(1.16, 1.12, 1.04), patch_), select(fig, vec3(band.mul(1.02), band, band.mul(0.97)), select(ring, vec3(mix(float(0.92), ringTone, near)), select(cane, joint.mul(mix(float(0.86), float(1.1), n.a)), mix(vec3(1), vec3(1.05, 1, 0.94), n.r).mul(mix(float(0.95), rough, near))))));
  // Damp and dirt at the foot.
  const sw = attribute("sway", "vec4"), up = varying(positionLocal.y.sub(sw.y)), foot = mix(vec3(0.62, 0.64, 0.56), vec3(1), smoothstep(-0.1, 0.9, up.add(n.b.mul(0.5))));
  // (Mud where the flood stood, highwater.js. The bark's own colour is multiplied in after this, so the mud is divided by it.)
  m.colorNode = mix(tone.mul(photoTone).mul(foot), mudColour().div(instanceColor.max(0.03)), mudAt(positionWorld));
  const N = normalWorldGeometry, T = normalize(cross(vec3(0, 1, 0.001), N)), U = cross(N, T);
  const s = t.rg.mul(2).sub(1).mul(k.mul(near).mul(0.9));
  m.normalNode = transformNormalToView(normalize(N.add(T.mul(s.x)).add(U.mul(s.y))));
  return m;
}

// ---------- shapes: foot at y 0, length 1, radius 1 at the foot; uv x round, y along ----------
function tube(rings, seg, out, close = false) {
  const b = out.pos.length / 3;
  for (const [cx, cy, cz, r, lobes = 0, v = cy] of rings) for (let i = 0; i <= seg; i++) {
    const a = i / seg * Math.PI * 2, rr = r * (1 + lobes * (0.6 * Math.cos(3 * a + 0.7) + 0.4 * Math.cos(5 * a + 2.1)));
    out.pos.push(cx + Math.cos(a) * rr, cy, cz + Math.sin(a) * rr); out.nor.push(Math.cos(a), 0, Math.sin(a)); out.uv.push(i / seg, v);
  }
  for (let j = 0; j < rings.length - 1; j++) for (let i = 0; i < seg; i++) { const p = b + j * (seg + 1) + i, q = p + seg + 1; out.idx.push(p, q, p + 1, p + 1, q, q + 1); }
}
function geo(out) {
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(out.pos, 3)); g.setAttribute("normal", new THREE.Float32BufferAttribute(out.nor, 3)); g.setAttribute("uv", new THREE.Float32BufferAttribute(out.uv, 2));
  g.setIndex(out.idx);
  return g;
}
const blank = () => ({ pos: [], nor: [], uv: [], idx: [] });
// A trunk: flared and lobed at the foot, 0.6 at the top.
export function trunkGeometry(seg, fine = false) {
  const o = blank();
  tube(fine ? [[0, -0.02, 0, 1.62, 0.2], [0, 0.012, 0, 1.3, 0.16], [0, 0.04, 0, 1.08, 0.1], [0, 0.1, 0, 0.93, 0.06], [0.03, 0.3, 0.02, 0.82, 0.05], [-0.04, 0.6, 0.03, 0.72, 0.04], [0, 1, 0, 0.6]]
    : [[0, -0.02, 0, 1.35], [0, 0.03, 0, 1.12], [0, 0.12, 0, 0.92], [0, 0.4, 0, 0.78], [0, 1, 0, 0.6]], seg, o);
  return geo(o);
}
// A bamboo cane, straight below and arching over toward its tip, which lies CANE of its own radii out along +x.
export const CANE = 44, caneArch = u => CANE * Math.pow(u, 2.3);
export function caneGeometry(seg, rings) {
  const o = blank(); tube(rings.map(u => [caneArch(u), u ? u : -0.015, 0, 1 - 0.12 * u - 0.68 * u * u * u]), seg, o); return geo(o);
}
export const limbGeometry = seg => { const o = blank(); tube([[0, 0, 0, 1], [0, 1, 0, 0.28]], seg, o); return geo(o); };
// A limb near the viewer: bowed, with two forks and a few twigs. Across, everything is in units of its radius.
export function limbFine() {
  const o = blank(), bow = y => 1.7 * Math.sin(Math.PI * y), at = y => [bow(y), y, 0.6 * Math.sin(5 * y)];
  tube([0, 0.3, 0.55, 0.8, 1].map((y, i) => [...at(y), [1, 0.8, 0.62, 0.42, 0.2][i]]), 7, o);
  const fork = (y, x, z, to, r) => { const [a, b, c] = at(y); tube([[a, b, c, r], [a + x * 0.45, y + (to - y) * 0.55, c + z * 0.45, r * 0.7], [a + x, to, c + z, r * 0.25]], 5, o); };
  fork(0.42, -5, 3, 0.86, 0.5); fork(0.6, 5.5, -3.5, 1.02, 0.42); fork(0.75, -2.5, -5, 1.12, 0.3); fork(0.3, 3, 5.5, 0.62, 0.3);
  return geo(o);
}
