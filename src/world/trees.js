// Trees from a few instanced parts: a trunk with a flared foot, a few main limbs reaching into the crown, and a crown of
// several clumps of leaves. Each clump is a cloud of cards, sprays of leaves drawn in code, over a small dark core
// (leaves.js); bark by form is bark.js's. The same clumps are drawn from the leaves over your head to 600 m, with fewer
// and larger cards as they go away, all by distance in the shader, so a crown keeps its shape and nothing jumps; past
// 600 m each tree is one or two blobs under the same kind of cards. Phones (the low tier) draw the blobs, and leaves on the few trees nearest (phoneLeaves).
// A crown over a carriageway is lifted to clear it by 4.5 m, over a footpath by 3 m, elsewhere by head height
// (props.js says which): its underside rises and its measured top stays, the trunk taller to suit.
// Everything near the camera sways in the wind (wind.js): each instance carries its tree's foot and height ("sway").
// The crown's centre, size and colour come from the caller (props.js: the photo survey, or a tree type).
import { sendFirst } from "../render/upload.js";
import * as THREE from "three/webgpu";
import { positionLocal, vec3, float, uv, smoothstep, mix, texture3D, abs, sin, fract, fwidth, max } from "three/tsl";
import { rng } from "./layout.js";
import { FAR_LAYER, isLite, camera, renderer, params } from "../render/engine.js";
import { treeSway, leafSway, frondSway } from "./wind.js";
import { uEye, uPix, uReach, KIND, STRIDE, packColour, packKind, leafMesh, cardGeometry, coreGeometry, lumpGeometry, leaves as sharedLeaves, coreMaterial, cover } from "./leaves.js";
import { BARK, barkMaterial, loadBark, trunkGeometry, limbGeometry, limbFine, caneGeometry, caneArch } from "./bark.js";

const UP = new THREE.Vector3(0, 1, 0);
// A shade of a crown's colour. offsetHSL works in linear light, where a dark crown's lightness is a few hundredths, so
// a darker clump could reach 0 and draw black: no shade goes below 0.55 of the crown's lightness.
const hs0 = {}, hs1 = {};
const shade = (c, dh, dl, ds = 0) => {
  c.getHSL(hs0);
  const o = c.clone().offsetHSL(dh, ds, dl);
  o.getHSL(hs1);
  return hs1.l < hs0.l * 0.55 ? o.setHSL((hs0.h + dh + 1) % 1, Math.min(1, Math.max(0, hs0.s + ds)), hs0.l * 0.55) : o;
};

// The far trunk: four sides, no flare (8 triangles against 64; under a pixel across from where it is drawn).
const farTrunkGeometry = () => new THREE.LatheGeometry([new THREE.Vector2(1.05, -0.02), new THREE.Vector2(0.6, 1)], 4);
// A tiling 3D noise, 32 texels a side, four smooth value noises (RGB a random direction field, A a scalar), each on a
// lattice of 8 a side (so a lump spans 4 texels and the hardware's trilinear filter is smooth across it). One fetch
// gives a leafy lump's bend and its density; no mipmaps (detail is faded by distance in the shader instead).
let noise3 = null;
function noiseTexture() {
  if (noise3) return noise3;
  const N = 32, G = 8, r = rng(1618), lat = [0, 1, 2, 3].map(() => Float32Array.from({ length: G * G * G }, () => r()));
  const data = new Uint8Array(N * N * N * 4), sm = t => t * t * (3 - 2 * t), at = (c, x, y, z) => lat[c][((z % G) * G + (y % G)) * G + (x % G)];
  for (let z = 0; z < N; z++) for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const fx = x * G / N, fy = y * G / N, fz = z * G / N, ix = Math.floor(fx), iy = Math.floor(fy), iz = Math.floor(fz);
    const u = sm(fx - ix), v = sm(fy - iy), w = sm(fz - iz), o = ((z * N + y) * N + x) * 4;
    for (let c = 0; c < 4; c++) {
      const l = (a, b, t) => a + (b - a) * t;
      const x00 = l(at(c, ix, iy, iz), at(c, ix + 1, iy, iz), u), x10 = l(at(c, ix, iy + 1, iz), at(c, ix + 1, iy + 1, iz), u);
      const x01 = l(at(c, ix, iy, iz + 1), at(c, ix + 1, iy, iz + 1), u), x11 = l(at(c, ix, iy + 1, iz + 1), at(c, ix + 1, iy + 1, iz + 1), u);
      data[o + c] = Math.round(255 * l(l(x00, x10, v), l(x01, x11, v), w));
    }
  }
  const t = new THREE.Data3DTexture(data, N, N, N);
  t.format = THREE.RGBAFormat; t.type = THREE.UnsignedByteType; t.colorSpace = THREE.NoColorSpace;
  t.minFilter = t.magFilter = THREE.LinearFilter; t.generateMipmaps = false;
  t.wrapS = t.wrapT = t.wrapR = THREE.RepeatWrapping; t.unpackAlignment = 1; t.needsUpdate = true;
  return (noise3 = t);
}

// Leafy lumps for the crowns' cores and far blobs, from the noise above at one or two sizes (`lumps`: [size in m, bend]):
// the normal bends lump by lump, so light breaks up over a crown in masses, and the lumps' density darkens the gaps
// between them. Each size fades to its average before it is about 3 pixels across, so nothing shimmers from afar.
const lumpy = lumps => (p, dist) => {
  const pix = dist.mul(uPix); let bend = vec3(0), tone = float(1);
  for (const [lump, amp] of lumps) {
    const s = texture3D(noiseTexture(), p.div(lump * 8)), w = float(1).sub(smoothstep(lump * 0.13, lump * 0.38, pix));
    bend = bend.add(s.rgb.mul(2).sub(1).mul(w.mul(amp)));
    tone = tone.mul(mix(float(1), s.a.mul(0.9).add(0.55), w));
  }
  return { bend, tone };
};
// A palm's head: twelve fronds radiating from the top, rising a little and then drooping, each a strip folded
// into a shallow V along its midrib, reach 1. Drawn from both sides.
function frondGeometry(seed) {
  const r = rng(seed), pos = [], uvs = [], idx = [], NF = 18, NS = 7;
  for (let f = 0; f < NF; f++) {
    const a = f * Math.PI * 2 / NF + (r() - 0.5) * 0.3, ca = Math.cos(a), sa = Math.sin(a);
    const rise = 0.22 + r() * 0.2 - (f % 3 === 0 ? 0.25 : 0), droop = 0.55 + r() * 0.3, len = 0.85 + r() * 0.2;
    const base = pos.length / 3;
    for (let k = 0; k <= NS; k++) {
      const t = k / NS, d = t * len, y = rise * t - droop * t * t, w = 0.21 * Math.sin(Math.PI * Math.min(1, t * 1.15 + 0.05));
      const fold = w * 0.35;
      // left edge, midrib, right edge
      pos.push(ca * d - sa * w, y - fold, sa * d + ca * w, ca * d, y, sa * d, ca * d + sa * w, y - fold, sa * d - ca * w);
      uvs.push(-1, t, 0, t, 1, t);
    }
    for (let k = 0; k < NS; k++) {
      const p0 = base + k * 3, p1 = p0 + 3;
      idx.push(p0, p0 + 1, p1 + 1, p0, p1 + 1, p1, p0 + 1, p0 + 2, p1 + 2, p0 + 1, p1 + 2, p1 + 1);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}
// A fig's trunk radius by its height; its stems and their flared feet stand FIG_FOOT times as far out.
export const figTrunk = H => Math.min(1.2, 0.2 + H * 0.028), FIG_FOOT = 1.65;
// How far out any tree's foot stands as drawn.
export const footOf = (fig, H) => fig ? figTrunk(H) * FIG_FOOT : 1.35 * Math.min(0.5, 0.05 + H * 0.0085);
// A fig's buttress root: from the trunk (x 0) out along +x to the ground at x 1, its top falling from 1 to 0 in a
// concave sweep, a rounded ridge in section (half as wide as it stands tall at the trunk, rounding off where it meets
// the ground), its foot a little below the ground. Instances scale it (reach, height, width) and turn it about y.
function rootGeometry() {
  const NX = 10, NS = 10, pos = [], uvs = [], idx = [];
  for (let i = 0; i <= NX; i++) {
    const x = i / NX, top = Math.pow(1 - x, 1.3) * 0.95 + 0.05 * (1 - x), hw = 0.5 * (1 - 0.55 * x) + 0.08;
    for (let j = 0; j <= NS; j++) {
      const a = Math.PI * j / NS, c = Math.cos(a), sn = Math.sin(a);
      // A half ellipse over the ground: z across, y up from -0.06; squarer near the trunk, rounder at the tip.
      const k = Math.pow(sn, 0.7);
      pos.push(x, -0.06 + (top + 0.06) * k, hw * c * (0.7 + 0.3 * k));
      uvs.push(x, j / NS);
    }
  }
  for (let i = 0; i < NX; i++) for (let j = 0; j < NS; j++) {
    const a = i * (NS + 1) + j, b = a + NS + 1;
    idx.push(a, b, a + 1, a + 1, b, b + 1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

const BESIDE = [0.35, -0.35, 0.7, -0.7, 1.05, -1.05, 1.4, -1.4], ZED = new THREE.Vector3(0, 0, 1), tilt = new THREE.Quaternion();   // (a root's turns away from the kerb)
// Bands by distance from the camera: within CLOSE every card, the finer limbs and trunks; within NEAR two fifths of
// the cards; within FAR1 a fifth, on the same clumps; past it one or two blobs a tree with a few big cards each, and a
// four-sided trunk, on FAR_LAYER, which the sun's sharp near map leaves out while its square lies within FAR1 of the
// camera (sky.js). Phones: plain blobs, coarser past FAR1. Rebuilt when the camera moves MOVE, or stands still TURN round from before.
const MOVE = 12, BINS = 36, TURN = 0.9;
let CLOSE = 90, NEAR = 230;
export function setCloseTrees(m) { uReach.value = m / 90; CLOSE = m; NEAR = 230 * uReach.value; }   // film mode: every card farther out (no frame budget)
export const FAR1 = 600, FAR2 = 1200;
// Cards a clump in each band, of CARDS in all; and on each far blob.
const CARDS = 60, SOME = 24, FEW = 12, BLOB1 = 10, BLOB0 = 5;
// Phones: real leaves on the few trees nearest (`n` of them within `at` metres), in fewer and larger cards; what they may add up to in
// instances (trunks, clumps, limbs, roots, fronds) sizes their buffers. The lumps farther off, and at the lowest level. ?leafy=0: none.
export const phoneLeaves = { n: +(params.get("leafy") ?? 24), at: +(params.get("leafyat") ?? 75) };   // (n set live to time them)
const LEAFY = phoneLeaves.n, PCARDS = 24, PCARD = 0.42, ROOM = { t: 110, c: 460, l: 260, r: 110, f: 40, s: 160 };
// A crown the photo saw out over the road from a trunk on the footpath: the crown sits over the trunk's top, moved
// toward that side by up to SIDE of its radius, and spreads out on that side by up to SPREAD of it (props.js caps the
// trunk's lean at 8°, so the trunk can't carry the crown out there itself).
const SIDE = 0.15, SPREAD = 0.85, NSIDE = 0.1, NSPREAD = 0.6;

// Pack bark's items ([position, rotation (a number: about the vertical), scale, colour]) into matrices and colours.
function pack(items) {
  const M = new Float32Array(items.length * 16), C = new Float32Array(items.length * 3), m = new THREE.Matrix4(), q = new THREE.Quaternion();
  items.forEach(([p, rot, s, c], k) => {
    m.compose(p, typeof rot === "number" ? q.setFromAxisAngle(UP, rot) : rot, s).toArray(M, k * 16);
    C[k * 3] = c.r; C[k * 3 + 1] = c.g; C[k * 3 + 2] = c.b;
  });
  return { M, C };
}
// Pack leaves ([position, turn, scale, colour, crown]) into leaves.js's records.
function packLeaves(items, kinds) {
  const D = new Float32Array(items.length * STRIDE);
  items.forEach(([p, rot, s, c, cr], k) => {
    const o = k * STRIDE;
    D[o] = p.x; D[o + 1] = p.y; D[o + 2] = p.z; D[o + 3] = rot;
    D[o + 4] = s.x; D[o + 5] = s.y; D[o + 6] = packColour(c); D[o + 7] = packKind(kinds[k], s.z / s.x);
    D[o + 8] = cr.x; D[o + 9] = cr.y; D[o + 10] = cr.z; D[o + 11] = Math.min(999, Math.round(cr.R * 20)) * 1000 + Math.min(999, Math.round(cr.Ry * 20));
  });
  return D;
}
function lodMesh(geometry, material, cap) {
  const m = new THREE.InstancedMesh(geometry, material, Math.max(1, cap));
  m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(Math.max(1, cap) * 3), 3);
  m.count = 0; m.frustumCulled = false;                // instances change; they span the tile anyway
  for (const n of ["sway", "bk"]) geometry.setAttribute(n, new THREE.InstancedBufferAttribute(new Float32Array(Math.max(1, cap) * 4), 4));   // wind.js, bark.js
  m.castShadow = m.receiveShadow = true;
  return m;
}

// A frond is cut into leaflets either side of its midrib, slanting toward its tip; from afar it is one soft strip.
function frondLook(m) {
  const disp = frondSway(); m.positionNode = positionLocal.add(disp); m.userData.blockSoft = true;
  const s = abs(uv().x), t = uv().y, q = t.mul(30).sub(s.mul(2.2)), w = fwidth(q), rib = smoothstep(0.05, 0.08, s).oneMinus();
  const blade = float(0.4).sub(s.mul(s).mul(0.3)).sub(abs(fract(q).sub(0.5)));
  const c = max(mix(blade.div(max(w, 0.02)).add(0.5).clamp(0, 1), float(0.75), smoothstep(0.35, 0.9, w)), rib);
  cover(m, c);
  m.colorNode = vec3(mix(vec3(0.72, 0.74, 0.6), vec3(1.12, 1.1, 0.9), t).mul(mix(float(1), sin(q.mul(6.2832)).mul(0.14).add(1), smoothstep(0.35, 0.9, w).oneMinus())).mul(mix(vec3(1), vec3(1.25, 1.1, 0.7), rib)));
}

// Tall narrow crowns. The photo survey reads a crown's radius from the canopy it sees from above, which squeezes a
// tree standing among others to a sliver and a slender tree to its tip: a 1.9 m "crown" on an 18 m tree. Drawn as a
// round crown (or a few clumps) at the top, that read as a small ball on a long bare pole. A broadleaf tree 8 m or
// taller and over 3.2 times its crown radius gets a long crown down the trunk instead, in layers ("column" for a
// dense narrow broadleaf, an open, ragged version for eucalypts); conifers already carry tiers down the trunk.
export const isNarrow = (form, H, R) => form === "column" || ((form === "eucalypt" || form === "round") && H >= 8 && H / R >= 3.2);
// The radius a crown is drawn at: the photo's, widened on tall narrow crowns toward a slender tree's usual spread
// (a slender eucalypt or brush box spreads about 0.35–0.4 of its height: a radius of 0.19 or 0.17 of it; a pine 0.13),
// at most twice the photo's. props.js tests the street clearance with it.
export function drawnRadius(form, H, R) {
  if (form === "conifer") return Math.min(1.5 * R, Math.max(R, 0.13 * H));
  if (isNarrow(form, H, R)) return Math.min(2 * R, Math.max(R, (form === "eucalypt" ? 0.19 : 0.17) * H));
  return R;
}

// low: the phone tier (blobs only). instanced(geometry, material, items) and std(options) come from props.js.
export function treeMaker(low) {
  const plain = low && !LEAFY;                      // lumps alone
  const rs = rng(90210);                            // its own random stream, so props.js's draws don't shift
  const rx = rng(4471);                             // the spread clumps' own, so other trees' draws from rs don't shift
  const rf = rng(7719);                             // the figs' extra stems' own
  const rp = rng(5227);                             // the pines' tiers between tiers' own
  const cr = rng(3391);                             // the bamboo's own
  const trunks = [], blobs = [], limbs = [], roots = [], fronds = [], clumps = [], canes = [], trees = [], lifted = { n: 0, m: 0 }, tucked = { moved: 0, dropped: 0 };
  const top = new THREE.Vector3(), foot = new THREE.Vector3(), dir = new THREE.Vector3();

  // Base (x, y, z) on the ground, `lean` the trunk's rotation (a number: a turn about the vertical), height H,
  // crown radius R and squash sy, crown centre (cx, cz), leaf tint, bark colour; flat for umbrella crowns. `form`
  // picks the tree's build (props.js decides it from the crown's measured shape): round (the default), umbrella,
  // fig (a buttressed trunk under a broad low dome), eucalypt (a pale trunk under an open, scattered crown),
  // palm (a slim trunk and a head of fronds) or conifer (a straight trunk to the top, with tiers of foliage).
  // minBase: how far the crown must clear the ground at the trunk (4.65 over a carriageway, 3 over a footpath: props.js).
  // For a fig: `stem` its trunk's radius where there is no room for its full one, `room(x, z, dx, dz, L, r)` how far a root r wide
  // can run that way before the kerb, up to L, and `at(x, z)` the ground where it ends; `paved`: beside a street, where roots are kept short and low.
  // For bamboo: R how far its canes spread at the top, `face` the way its open side looks (0, 0: none), `kind` (bamboo.js), `straw` the colour of its old canes.
  // `gone`: worked out and dropped, for a tree left out late: the draws of the trees after it stay as they were.
  // `slope`: how steep the ground is there. The foot goes down as far as it falls across it, or the sawn end shows on the low side.
  function add(o) {
    if (!o.gone) return build(o);
    const all = [trunks, blobs, limbs, roots, fronds, clumps, canes, trees], n = all.map(l => l.length), was = [{ ...lifted }, { ...tucked }];
    build(o); all.forEach((l, i) => { l.length = n[i]; }); Object.assign(lifted, was[0]); Object.assign(tucked, was[1]);
  }
  function build({ x, y, z, lean, H, R, sy, cx, cz, tint, bark, flat = false, form = flat ? "umbrella" : "round", minBase = 0, stem = figTrunk(H), room = null, at = null, paved = false, slope = 0, face = null, kind = "", straw = null }) {
    const q = typeof lean === "number" ? new THREE.Quaternion().setFromAxisAngle(UP, lean) : lean.clone();
    let sink = slope * (form === "fig" ? stem * FIG_FOOT : footOf(false, H));
    if (form === "fig" && at) for (let i = 0; i < 8; i++) sink = Math.max(sink, y - at(x + Math.cos(i * 0.785) * stem * FIG_FOOT, z + Math.sin(i * 0.785) * stem * FIG_FOOT));
    sink = Math.min(2.5, sink);
    foot.set(x, y - 0.15 - sink, z);
    const t = { x: cx, y: y + H * 0.6, z: cz, fx: x, fy: y, fz: z, form, t0: trunks.length, b0: blobs.length, c0: clumps.length, l0: limbs.length, r0: roots.length, f0: fronds.length, s0: canes.length, need: minBase && form !== "palm" ? y + minBase : null };
    trees.push(t);
    // The crown this tree's leaves belong to (centre and radii, from where its clumps and blobs end up: done()).
    const crownC = { x: 0, y: 0, z: 0, R: 1, Ry: 1 }, crownB = { x: 0, y: 0, z: 0, R: 1, Ry: 1 };
    const put = (px, py, pz, rc, vs, dl, hue = 0, R_ = rs) => {
      R_();                                            // (kept so the draws after it don't move)
      clumps.push([new THREE.Vector3(px, py, pz), R_() * 6.3, new THREE.Vector3(rc, rc * vs, rc),
        shade(tint, hue + (R_() - 0.5) * 0.025, dl + (R_() - 0.5) * 0.04), crownC]);
    };
    // The spread toward where the photo saw the crown (cx, cz), from a point over the trunk: the crown's middle moves
    // toward it by up to side × the radius, and (sx, sz) is how much farther its clumps on that side reach (up to
    // spread × the radius). A clump at direction (ux, uz) from the middle moves out by the spread times how squarely it
    // faces that way.
    const sp = { x: 0, z: 0, sx: 0, sz: 0, s: 0 };
    const spread = (ax, az, Rr, side, most) => {
      const ox = cx - ax, oz = cz - az, o = Math.hypot(ox, oz);
      sp.x = ax; sp.z = az; sp.sx = sp.sz = sp.s = 0;
      if (o < 0.05) return sp;
      const k = Math.min(o, side * Rr), s = Math.min(o - k, most * Rr);
      sp.x = ax + ox / o * k; sp.z = az + oz / o * k; sp.s = s; sp.sx = ox / o * s; sp.sz = oz / o * s;
      return sp;
    };
    const facing = (ux, uz) => (sp.s > 0 ? Math.max(0, (ux * sp.sx + uz * sp.sz) / (Math.hypot(ux, uz) * sp.s || 1)) : 0);
    // The far blob, stretched toward the spread: its rotation turns its x axis that way.
    const blobTurn = r0 => (sp.s > 0.05 ? Math.atan2(-sp.sz, sp.sx) : r0);
    // Limbs end inside the clumps they reach for, darker than the trunk (in the crown's shade).
    const limbBark = bark.clone().multiplyScalar(0.72);
    const limb = (from, ex, ey, ez, r, k = 0.6) => {
      dir.set(ex, ey, ez).sub(from);
      const L = dir.length() * k; if (L < 0.4) return;
      dir.normalize();
      limbs.push([from.clone(), new THREE.Quaternion().setFromUnitVectors(UP, dir), new THREE.Vector3(r, L, r), limbBark, [ex, ey, ez, k]]);
    };
    // Lift the crown's underside so its lowest leaves clear minBase over the trunk's foot, keeping its top where it
    // was measured: the crown is squashed between the new underside and the old top (no flatter than 55% of its
    // depth, or 2.5 m; then the top rises too). The trunk grows to suit; whatever rises moves sideways with the
    // trunk's lean (so the crown stays over the trunk), and the limbs start that much higher up the trunk and are
    // aimed again at where their clumps went.
    const lift = ti => {
      if (!minBase) return;
      let lo = Infinity, hi = -Infinity;
      const span = (py, sy, k) => { lo = Math.min(lo, py - sy * k); hi = Math.max(hi, py + sy * k); };
      for (let k = t.b0; k < blobs.length; k++) span(blobs[k][0].y, blobs[k][2].y, 1);
      for (let k = t.c0; k < clumps.length; k++) span(clumps[k][0].y, clumps[k][2].y, 1.08);
      const nLo = y + minBase, d = nLo - lo; if (!(d > 0) || !(hi > lo)) return;
      const nHi = Math.max(hi, nLo + Math.max(2.5, (hi - lo) * 0.55)), f = (nHi - nLo) / (hi - lo);
      const tr = trunks[ti], up = dir.set(0, 1, 0).applyQuaternion(tr[1]), lx = up.x / up.y, lz = up.z / up.y;
      tr[2].y += d / Math.max(0.9, up.y);
      const ny = py => nHi - (hi - py) * f;
      const move = (p, s) => { const dy = ny(p.y) - p.y; p.x += dy * lx; p.z += dy * lz; p.y += dy; s.y *= f; };
      for (let k = t.b0; k < blobs.length; k++) move(blobs[k][0], blobs[k][2]);
      for (let k = t.c0; k < clumps.length; k++) move(clumps[k][0], clumps[k][2]);
      for (let k = t.l0; k < limbs.length; k++) {
        const L = limbs[k], a = L[4];
        L[0].x += d * lx; L[0].z += d * lz; L[0].y += d;
        if (!a) continue;
        const ey = ny(a[1]), dyA = ey - a[1];
        dir.set(a[0] + dyA * lx, ey, a[2] + dyA * lz).sub(L[0]);
        const len = dir.length() * a[3]; if (len < 0.4) continue;
        L[1].setFromUnitVectors(UP, dir.normalize()); L[2].y = len;
      }
      const dy = ny(t.y) - t.y; t.x += dy * lx; t.z += dy * lz; t.y += dy; lifted.n++; lifted.m += d;
    };
    // Limbs end inside a clump: a limb aimed between clumps, or short of its clump, poked out of the leaves as a
    // bare stick (a dead branch over the crown). Each aimed limb is followed along its line from the trunk to past
    // where it was aimed; it ends half way through the first clump it enters (within CORE of each clump's size: the
    // near clumps are drawn smaller, 0.86, and lumpy), and one that enters none is left out.
    const CORE = 0.6;
    const tuck = () => {
      const own = [];
      for (let k = t.c0; k < clumps.length; k++) { const [p, , sc] = clumps[k]; own.push(p.x, p.y, p.z, 1 / (sc.x * CORE), 1 / (sc.y * CORE)); }
      const inside = (x, y, z) => {
        for (let k = 0; k < own.length; k += 5) {
          const dx = (x - own[k]) * own[k + 3], dy = (y - own[k + 1]) * own[k + 4], dz = (z - own[k + 2]) * own[k + 3];
          if (dx * dx + dy * dy + dz * dz < 1) return true;
        }
        return false;
      };
      for (let k = t.l0; k < limbs.length; k++) {
        const L = limbs[k], a = L[4]; if (!a) continue;
        const o = L[0], d = dir.set(0, 1, 0).applyQuaternion(L[1]), reach = L[2].y / a[3] * 1.4, n = 40;
        let s0 = -1, s1 = -1;
        for (let i = 1; i <= n; i++) {
          const sv = reach * i / n, in_ = inside(o.x + d.x * sv, o.y + d.y * sv, o.z + d.z * sv);
          if (in_ && s0 < 0) s0 = sv;
          if (in_) s1 = sv; else if (s0 >= 0) break;
        }
        if (s0 < 0) { L[2].set(0, 0, 0); tucked.dropped++; continue; }
        const len = Math.max(0.4, s0 + (s1 - s0) * 0.5);
        if (Math.abs(len - L[2].y) > 0.05) tucked.moved++;
        L[2].y = len;
      }
    };
    // Fit each crown to its leaves as they finally stand (after the lift): the box round its clumps, and round its blobs.
    const fit = (cr, each) => {
      let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity, n = 0;
      each(([p, , sc]) => { const r = Math.max(sc.x, sc.z); x0 = Math.min(x0, p.x - r); x1 = Math.max(x1, p.x + r); z0 = Math.min(z0, p.z - r); z1 = Math.max(z1, p.z + r); y0 = Math.min(y0, p.y - sc.y); y1 = Math.max(y1, p.y + sc.y); n++; });
      if (!n) return;
      cr.x = (x0 + x1) / 2; cr.y = (y0 + y1) / 2; cr.z = (z0 + z1) / 2; cr.R = Math.max(0.3, Math.max(x1 - x0, z1 - z0) / 2); cr.Ry = Math.max(0.3, (y1 - y0) / 2);
    };
    const done = () => {
      fit(crownC, f => { for (let k = t.c0; k < clumps.length; k++) f(clumps[k]); });
      for (let k = t.b0; k < blobs.length; k++) blobs[k][4] = crownB;
      fit(crownB, f => { for (let k = t.b0; k < blobs.length; k++) f(blobs[k]); });
      t.tn = trunks.length - t.t0; t.bn = blobs.length - t.b0; t.cn = clumps.length - t.c0;
      t.ln = limbs.length - t.l0; t.rn = roots.length - t.r0; t.fn = fronds.length - t.f0; t.sn = canes.length - t.s0;
      // For the wind (wind.js): the tree's height from its foot to its highest leaves, and how freely it bends.
      let hi = t.y;
      for (let k = t.b0; k < blobs.length; k++) hi = Math.max(hi, blobs[k][0].y + blobs[k][2].y);
      for (let k = t.c0; k < clumps.length; k++) hi = Math.max(hi, clumps[k][0].y + clumps[k][2].y);
      for (let k = t.f0; k < fronds.length; k++) hi = Math.max(hi, fronds[k][0].y);
      t.H = Math.max(1, hi - y);
      // How far any of it reaches from its middle, seen from above, leaves and sway included (inView).
      t.rad = 0; const wide = (px, pz, r) => { t.rad = Math.max(t.rad, Math.hypot(px - t.x, pz - t.z) + r); };
      wide(x, z, 5);
      for (let k = t.b0; k < blobs.length; k++) wide(blobs[k][0].x, blobs[k][0].z, 2 * Math.max(blobs[k][2].x, blobs[k][2].z) + 1.5);
      for (let k = t.c0; k < clumps.length; k++) wide(clumps[k][0].x, clumps[k][0].z, 2 * clumps[k][2].x + 1.5);
      for (let k = t.f0; k < fronds.length; k++) wide(fronds[k][0].x, fronds[k][0].z, 1.6 * fronds[k][2].x + 1.5);
      t.flex = { fig: 0.4, conifer: 0.75, umbrella: 0.8, palm: 1.3, eucalypt: 1.1, bamboo: 0.8 }[form] ?? 1;
    };

    if (form === "palm" || form === "conifer" || form === "bamboo") t.straight = true;
    if (form === "bamboo") {
      // Canes from a foot some 1.5 m across, each leaning out its own way and toward the open side, arching over at the top. Leaves on the
      // canes' upper halves beside the path, so one sees in among them, and nearly to the ground on the stand's outer side.
      const nc = low ? (kind === "inner" ? 4 : 7) : kind === "inner" ? 5 : 11, [ox, oz] = face, tipV = new THREE.Vector3(), turn = new THREE.Quaternion(), wide = kind === "path" ? 0.6 : 0.8;
      const at = [];
      for (let i = 0; i < nc; i++) {
        const a = cr() * 6.2832, rho = wide * Math.sqrt(cr()), px = x + Math.cos(a) * rho, pz = z + Math.sin(a) * rho;
        let wx = Math.cos(a) * rho / wide * 0.7 + ox * 0.75 + (cr() - 0.5) * 0.6, wz = Math.sin(a) * rho / wide * 0.7 + oz * 0.75 + (cr() - 0.5) * 0.6; const w = Math.hypot(wx, wz) || 1; wx /= w; wz /= w;
        const h = H * (0.7 + 0.3 * cr()), rc = 0.04 + 0.026 * cr(), lean_ = 0.03 + 0.1 * cr() * Math.min(1, w);
        turn.setFromAxisAngle(UP, Math.atan2(-wz, wx)).multiply(tilt.setFromAxisAngle(ZED, -lean_));
        const c = shade(cr() < 0.3 ? straw : bark, (cr() - 0.5) * 0.02, (cr() - 0.5) * 0.05), sag = rc * (0.8 + 0.5 * cr());
        canes.push([new THREE.Vector3(px, y - 0.1 - sink, pz), turn.clone(), new THREE.Vector3(sag, h + sink, rc), c]);
        at.push([px, pz, turn.clone(), sag, h + sink]);
      }
      const on = (i, u) => { const [px, pz, tq, sag, h] = at[i % nc]; return tipV.set(caneArch(u) * sag, u * h, 0).applyQuaternion(tq).add(dir.set(px, y - 0.1 - sink, pz)); };
      const heads = kind === "inner" ? [0.93, 0.8, 0.96] : kind === "path" ? [0.95, 0.9, 0.76, 0.96, 0.62, 0.84] : [0.94, 0.88, 0.7, 0.54, 0.38, 0.24];
      heads.forEach((u, i) => {
        const p = on(i, u), rc = (kind === "inner" ? 2 : u > 0.88 ? 1.8 : 1.4) * (0.85 + 0.35 * cr());
        // Low leaves hang off the outer side, not in among the canes.
        const out = kind === "edge" ? 0.9 * (1 - u) + 0.2 : 0.2;
        if (!plain) put(p.x + ox * out, p.y - 0.2, p.z + oz * out, rc, 1.15, -0.03 + 0.05 * u, 0, cr);
      });
      // From afar one tall lump; on phones, whose lumps are seen from the path too, a higher and rounder one beside it, reaching over it.
      const m = on(0, 0.75).clone(), low_ = kind === "edge" ? 0.16 : low ? 0.6 : 0.42, mid = (low_ + 1) / 2, over = low && kind === "path" ? 0.9 : 0.5, wideB = low && kind !== "edge" ? 2.9 : R;
      t.x = x + ox * 0.6; t.y = y + H * mid; t.z = z + oz * 0.6;
      blobs.push([new THREE.Vector3((m.x + x) / 2 + ox * over, y + H * mid * 0.98, (m.z + z) / 2 + oz * over), cr() * 6.3, new THREE.Vector3(wideB, H * (1 - low_) * 0.52, wideB), tint]);
      return done();
    }
    if (form === "palm") {
      // A slim grey trunk to the crown, and two heads of drooping fronds at its top (the crown's photo radius is
      // the fronds' reach).
      const rT = Math.min(0.24, 0.12 + H * 0.005), Ht = Math.max(2, H - R * 0.25);
      trunks.push([foot.clone(), q, new THREE.Vector3(rT, Ht, rT), bark]);
      top.set(0, Ht, 0).applyQuaternion(q).add(foot);
      t.x = top.x; t.y = top.y; t.z = top.z;
      blobs.push([top.clone(), rs() * 6.3, new THREE.Vector3(R * 0.8, R * 0.35, R * 0.8), tint]);
      if (!plain) {
        const spin = new THREE.Quaternion().setFromAxisAngle(UP, rs() * 6.3);
        fronds.push([top.clone(), spin, new THREE.Vector3(R, R, R), tint]);
        fronds.push([top.clone().add(new THREE.Vector3(0, R * 0.12, 0)), spin.clone().multiply(new THREE.Quaternion().setFromAxisAngle(UP, 0.26)),
          new THREE.Vector3(R * 0.72, R * 0.9, R * 0.72), tint.clone().offsetHSL(0, 0, 0.04)]);
        limbs.push([top.clone().add(new THREE.Vector3(0, -R * 0.35, 0)), q, new THREE.Vector3(rT * 1.15, R * 0.4, rT * 1.15), shade(tint, 0, -0.06, -0.1)]);   // the green crownshaft
      }
      return done();
    }

    if (form === "conifer") {
      // Hoop, bunya and kauri pines: a straight trunk nearly to the top and tiers of foliage up it, widest low down.
      // Over a street the lowest tier starts high enough to clear it (minBase), as other crowns are lifted.
      const Rc = drawnRadius(form, H, R), rT = Math.min(0.6, 0.08 + H * 0.012), Ht = H * 0.94, rcMax = Math.max(0.7, Rc * 0.6);
      const u0 = Math.min(0.8, Math.max(0.3, (minBase + rcMax * 0.7) / Ht));
      const ti = trunks.length;
      trunks.push([foot.clone(), q, new THREE.Vector3(rT, Ht, rT), bark]);
      top.set(0, Ht, 0).applyQuaternion(q).add(foot);
      const mid = foot.clone().lerp(top, (u0 + 1) / 2 + 0.02);
      t.x = mid.x; t.y = mid.y; t.z = mid.z;
      blobs.push([mid, rs() * 6.3, new THREE.Vector3(Rc * 0.75, Ht * (1 - u0) * 0.52, Rc * 0.75), tint]);
      if (!plain) {
        const nt = Math.max(4, Math.min(10, Math.round(H * (1 - u0) / 2.3))), a0 = rs() * 6.3;
        for (let i = 0; i < nt; i++) {
          const u = u0 + (1 - u0) * i / (nt - 1), at = foot.clone().lerp(top, u), rr = Rc * (1.05 - 0.8 * (i / (nt - 1)));
          // Upper tiers hug the trunk and stand taller, and the top is a tall tuft round the trunk's tip: a single
          // small clump up there left the trunk as a bare stick over the crown.
          const m = i === nt - 1 ? 1 : 4, k = i / (nt - 1), top_ = m === 1;
          const rc = top_ ? Math.max(0.9, Rc * 0.32) : Math.max(0.95, rr * 0.55), vs = top_ ? 1.5 : 0.6 + 0.45 * k;
          for (let j = 0; j < m; j++) {
            const ang = a0 + i * 1.1 + j * Math.PI * 2 / m + (rs() - 0.5) * 0.8, rho = m === 1 ? 0 : rr * (0.45 + rs() * 0.25) * (1 - 0.4 * k);
            put(at.x + Math.cos(ang) * rho, at.y + (rs() - 0.5) * H * 0.04 - (top_ ? rc * 0.45 : 0), at.z + Math.sin(ang) * rho, rc * (0.8 + rs() * 0.4), vs, i > nt / 2 ? 0.07 : 0.03);
            if (m > 1 && j === 0) limb(at, at.x + Math.cos(ang) * rho, at.y + 0.3, at.z + Math.sin(ang) * rho, rT * 0.4, 1);
          }
          // Where the next tier is farther up than this one is deep, one between (a slim pine was a pole with three black pom-poms on it).
          const gap = (1 - u0) / (nt - 1) * Ht;
          if (!top_ && gap > rc * 1.3) for (let j = 0; j < 3; j++) {
            const ang = a0 + i * 1.1 + 0.55 + j * Math.PI * 2 / 3 + (rp() - 0.5) * 0.8, rho = rr * 0.5 * (1 - 0.4 * k);
            put(at.x + Math.cos(ang) * rho, at.y + gap * 0.5, at.z + Math.sin(ang) * rho, rc * (0.75 + rp() * 0.3), vs, 0.05, 0, rp);
          }
        }
      }
      lift(ti);
      tuck();
      return done();
    }

    if (isNarrow(form, H, R)) {
      // A tall narrow broadleaf: a crown down the upper half or more of the trunk, in layers of clumps round it,
      // widest a little below its middle and narrowing to the top ("column": dense, a brush box or lilly pilly) or
      // open and ragged with gaps and more limbs showing (eucalypts). From afar one tall blob, not a ball on a pole.
      const euc = form === "eucalypt", Rc = drawnRadius(form, H, R), y1 = y + H;
      let y0 = Math.max(y + H * (euc ? 0.42 : 0.34), y + minBase);
      if (y1 - y0 < 2.5) y0 = y1 - 2.5;                                  // lift() below makes room over a street
      const depth = y1 - y0, rT = Math.min(0.5, 0.05 + H * (euc ? 0.0105 : 0.009));
      const Ht = y0 - y + depth * (euc ? 0.6 : 0.5), ti = trunks.length;
      trunks.push([foot.clone(), q, new THREE.Vector3(rT, Ht, rT), bark]);
      top.set(0, Ht, 0).applyQuaternion(q).add(foot);
      // The crown's axis: from the trunk at the crown's foot up along the trunk's line to the top, ending a little
      // toward where the photo saw the crown; its clumps on that side reach farther out (the spread).
      const base = new THREE.Vector3(0, y0 - foot.y, 0).applyQuaternion(q).add(foot);
      const along = dir.set(0, 1, 0).applyQuaternion(q), ax = foot.x + along.x / along.y * (y1 - foot.y), az = foot.z + along.z / along.y * (y1 - foot.y);
      spread(ax, az, Rc, NSIDE, NSPREAD);
      const apex = new THREE.Vector3(sp.x, y1, sp.z);
      const axis = u => base.clone().lerp(apex, u);
      const mid = axis(0.46);
      t.x = mid.x; t.y = mid.y; t.z = mid.z;
      const rb = blobTurn(rs() * 6.3), wb = Rc * (euc ? 0.85 : 0.95);
      blobs.push([mid.clone().add(new THREE.Vector3(sp.sx * 0.4, 0, sp.sz * 0.4)), rb, new THREE.Vector3(wb + sp.s * 0.4, depth * 0.5, wb), tint]);
      if (plain) { lift(ti); return done(); }
      // Layers of upright clumps (taller than wide) that overlap the layer above and below, so the crown reads as one
      // leafy mass with a lumpy edge rather than a stack of discs; eucalypts' clumps stand farther out, with gaps.
      const prof = u => euc ? 0.72 + 0.28 * Math.sin(Math.PI * Math.min(1, 0.2 + 0.8 * u)) : 0.7 + 0.3 * Math.sin(Math.PI * Math.min(1, 0.3 + 0.78 * u));
      const nt = Math.max(3, Math.min(8, Math.round(depth / (Rc * (euc ? 1 : 0.85))))), a0 = rs() * 6.3, vs = euc ? 1 : 1.2;
      for (let i = 0; i < nt; i++) {
        const u = (i + 0.5) / nt, at = axis(u), p = prof(u), last = i === nt - 1;
        const m = last ? 2 : euc ? 2 + (rs() < 0.5 ? 1 : 0) : 3;
        for (let j = 0; j < m; j++) {
          const ang = a0 + i * 2.1 + j * Math.PI * 2 / m + (rs() - 0.5) * (euc ? 1.2 : 0.7);
          const rho = Rc * p * (last ? 0.2 : euc ? 0.38 + rs() * 0.24 : 0.26 + rs() * 0.14);
          const rc = Math.max(0.6, Rc * p * (euc ? 0.56 + rs() * 0.14 : 0.66 + rs() * 0.1) * (last ? 0.85 : 1));
          // Alternate clumps sit half a layer up or down, so the layers don't pinch in between (a stack of balls).
          let py = at.y + ((j % 2) - 0.5) * depth / nt * 0.5 + (rs() - 0.5) * depth / nt * (euc ? 0.4 : 0.2);
          py = Math.min(Math.max(py, y0 + rc * vs * 1.1), y1 - rc * vs * 0.7);
          const e = facing(Math.cos(ang), Math.sin(ang));
          const px = at.x + Math.cos(ang) * rho + sp.sx * e, pz = at.z + Math.sin(ang) * rho + sp.sz * e;
          put(px, py, pz, rc, vs, -0.05 + 0.08 * u);
          // Short limbs from the trunk out to the layers (every clump on eucalypts, one a layer on the rest).
          if (!last && (euc || j === 0)) { const from = axis(Math.max(0, u - 0.5 / nt)); limb(from, px, py, pz, rT * (euc ? 0.4 : 0.32), 0.7); }
        }
      }
      limb(top, apex.x, y1 - depth * 0.15, apex.z, rT * 0.45, 0.8);                // the leader up the middle
      lift(ti);
      tuck();
      return done();
    }

    // Broadleaf trees: a trunk into the crown's lower part, limbs and a crown of clumps.
    const fig = form === "fig", euc = form === "eucalypt", umb = form === "umbrella";
    // A tall tree with a narrow photo crown (squeezed between neighbours, or a slender tree) carries its leaves
    // down a longer crown, not on a small ball at the top of a bare pole.
    sy = Math.max(sy, Math.min(1.6, 0.2 * H / R));
    const cy = y + H - R * sy * 0.95;                                 // the crown's centre
    const rT = fig ? stem : Math.min(0.5, 0.05 + H * 0.0085);   // 10 m: 0.3 m across at chest height
    const Ht = Math.max(1.2, cy - y - R * sy * (fig ? 0.55 : 0.3)) + sink;
    const ti = trunks.length;
    trunks.push([foot.clone(), q, new THREE.Vector3(rT, Ht, rT), bark]);
    top.set(0, Ht, 0).applyQuaternion(q).add(foot);
    // The crown over the trunk's top, a little toward where the photo saw it, spreading out on that side.
    spread(top.x, top.z, R, SIDE, SPREAD);
    const sx = sp.sx, sz = sp.sz, ss = sp.s;
    cx = sp.x; cz = sp.z;
    t.x = cx; t.z = cz; t.y = cy;
    // From afar: one blob, and a second lower one on broad crowns.
    const rb = blobTurn(rs() * 6.3);
    blobs.push([new THREE.Vector3(cx + sx * 0.45, cy + R * sy * 0.05, cz + sz * 0.45), rb, new THREE.Vector3(R + ss * 0.5, R * sy, R), tint]);
    if (R > 3.5) {
      const a = rs() * Math.PI * 2;
      blobs.push([new THREE.Vector3(cx + Math.cos(a) * R * 0.45, cy - R * sy * 0.55, cz + Math.sin(a) * R * 0.45), rs() * 6.3, new THREE.Vector3(R * 0.7, R * 0.7 * sy, R * 0.7), shade(tint, 0, -0.035)]);
    }
    if (plain) { lift(ti); return done(); }
    // Near: a crowning clump over the middle, then a ring round it, rising and falling. Figs carry more, lower
    // and denser; eucalypts fewer, smaller and spread with gaps between.
    const n = fig ? Math.max(7, Math.min(12, Math.round(4 + R * 0.8))) : euc ? Math.max(5, Math.min(8, Math.round(3 + R * 0.7))) : Math.max(4, Math.min(8, Math.round(3 + R * 0.55)));
    const rc0 = R * (euc ? 0.42 : fig ? 0.4 : n > 6 ? 0.46 : 0.52), a0 = rs() * 6.3;
    const vs = (umb ? 0.62 : fig ? 0.7 : euc ? 0.62 : 0.78 + Math.min(sy, 0.72) * 0.25) * Math.max(1, Math.min(1.8, sy / 0.72));
    put(cx, cy + R * sy * (umb ? 0.12 : 0.25), cz, Math.max(0.9, R * (euc ? 0.42 : 0.58)), vs, 0.03);
    const ends = [];
    for (let k = 1; k < n; k++) {
      const ang = a0 + k * Math.PI * 2 / (n - 1) + (rs() - 0.5) * (euc ? 1 : 0.6), rc = rc0 * (0.85 + rs() * 0.3);
      const rho = (R - rc * 0.9) * (euc ? 0.9 + rs() * 0.35 : 0.85 + rs() * 0.25);
      const h = (rs() - (fig ? 0.62 : 0.55)) * R * sy * (umb ? 0.3 : euc ? 1.1 : 0.75);
      const e = facing(Math.cos(ang), Math.sin(ang));
      const px = cx + Math.cos(ang) * rho + sx * e, py = cy + h - ss * e * 0.12, pz = cz + Math.sin(ang) * rho + sz * e;
      put(px, py, pz, rc * (1 + 0.12 * e * ss / R), vs, h > 0 ? 0.025 : -0.045);
      if (euc || fig || k % 2 || n < 6) ends.push([px, py, pz]);
    }
    // A crown spreading far to one side: one or two more clumps out there, filling the reach, on limbs of their own
    // from lower on the trunk (the long limbs a street tree throws out over the road).
    const reach = [];
    if (ss > 0.25 * R) {
      const m = ss > 0.6 * R ? 2 : 1, a = Math.atan2(sz, sx);
      for (let j = 0; j < m; j++) {
        const ang = a + (m === 1 ? 0 : j ? 0.5 : -0.5) + (rx() - 0.5) * 0.3, rho = R * 0.5 + ss * (0.8 + rx() * 0.15);
        const rc = rc0 * (0.9 + rx() * 0.2), py = cy - R * sy * (0.1 + rx() * 0.15);
        const px = cx + Math.cos(ang) * rho, pz = cz + Math.sin(ang) * rho;
        put(px, py, pz, rc, vs, -0.02, 0, rx);
        reach.push([px, py, pz]);
      }
    }
    // Main limbs from high on the trunk out toward the clumps and a leader up the middle; hidden in the leaves
    // from outside, seen from under the crown. Eucalypts fork lower and show more of them.
    ends.length = Math.min(ends.length, fig || euc ? 6 : 4);
    ends.push([cx, cy + R * sy * 0.2, cz]);
    const from = foot.clone().lerp(top, euc ? 0.72 : 0.86);
    for (const [ex, ey, ez] of ends) limb(from, ex, ey, ez, rT * (fig ? 0.45 : euc ? 0.42 : 0.6), euc ? 0.55 : 0.6);
    const fork = foot.clone().lerp(top, 0.7);
    for (const [ex, ey, ez] of reach) limb(fork, ex, ey, ez, rT * 0.5, 0.8);
    lift(ti);
    // A fig's trunk is several stems grown together: three or four more round the first, leaning in to join it.
    if (fig) {
      const t0 = trunks[ti], Ht = t0[2].y, rT0 = t0[2].x, m = 3 + Math.floor(rf() * 2), b0 = rf() * 6.3, up = new THREE.Vector3(0, 1, 0).applyQuaternion(t0[1]);
      t0[2].x = t0[2].z = rT0 * 0.82;
      for (let i = 0; i < m; i++) {
        const a = b0 + i * Math.PI * 2 / m + (rf() - 0.5) * 0.7, k = 0.42 + rf() * 0.22, out = rT0 * (0.62 + rf() * 0.2), h = Ht * (0.72 + rf() * 0.26);
        dir.copy(up).multiplyScalar(h).add(new THREE.Vector3(Math.cos(a), 0, Math.sin(a)).multiplyScalar(-out * 0.7));
        trunks.push([foot.clone().add(new THREE.Vector3(Math.cos(a) * out, 0, Math.sin(a) * out)), new THREE.Quaternion().setFromUnitVectors(UP, dir.clone().normalize()), new THREE.Vector3(rT0 * k, dir.length(), rT0 * k), bark.clone().multiplyScalar(0.86 + rf() * 0.2)]);
      }
    }
    // A fig's buttress roots: rounded ridges of bark from the foot of the trunk, sweeping out and down into the
    // ground (rootGeometry), a little darker than the trunk. One that would cross the kerb turns to run beside it, as a street
    // tree's do, or stops short; each tips with the ground, so its end neither hangs over a slope nor sinks into it.
    if (fig) {
      const nr = 4 + Math.floor(rs() * 3), b0 = rs() * 6.3, rb = bark.clone().multiplyScalar(0.88);
      for (let i = 0; i < nr; i++) {
        const ang = b0 + i * Math.PI * 2 / nr + (rs() - 0.5) * 0.5, L = rT * (2.2 + rs() * 1.6) * (paved ? 0.8 : 1.15);
        let a = ang, len = L, tip = 0;
        if (room) {
          len = room(x, z, Math.cos(a), Math.sin(a), L, rT * 0.3);
          for (const d of BESIDE) { if (len >= L) break; const l = room(x, z, Math.cos(ang + d), Math.sin(ang + d), L, rT * 0.3); if (l > len + 0.2) { len = l; a = ang + d; } }
          if (len < rT * 1.3) continue;                    // (all inside the trunk's own foot)
          tip = Math.max(-0.9, Math.min(0.9, Math.atan2(at(x + Math.cos(a) * len, z + Math.sin(a) * len) - y, len)));
        }
        roots.push([new THREE.Vector3(x, y - 0.04, z), new THREE.Quaternion().setFromAxisAngle(UP, -a).multiply(tilt.setFromAxisAngle(ZED, tip)), new THREE.Vector3(len, rT * (1.75 + 0.3 * Math.sin(ang * 3.7)) * (0.7 + 0.3 * len / L) * (paved ? 0.6 : 1), rT * (paved ? 0.62 : 0.8)), rb]);
      }
    }
    tuck();
    done();
  }

  let lod = null;
  function meshes(instanced, std) {
    const sway0 = () => treeSway().disp, still = () => vec3(0);
    const bark = barkMaterial(std, low, sway0, noiseTexture), barkFar = std({ roughness: 0.95 });
    const far = m => { m.layers.set(FAR_LAYER); return m; };
    // Each instance's tree for the wind: foot (x, y, z) and height × 10 + flexibility / 2 (wind.js treeSway).
    const each = (list, at, w, f) => { const A = new Float32Array(list.length * w); for (const t of trees) { const [a, n] = at(t); for (let k = a; k < a + n; k++) f(A, k * w, t, list[k], k); } return A; };
    const wind = (A, o, t) => { A[o] = t.fx; A[o + 1] = t.fy; A[o + 2] = t.fz; A[o + 3] = Math.round(t.H * 10) + t.flex / 2; };
    const woody = (list, at) => Object.assign(pack(list), { W: each(list, at, 4, wind), B: each(list, at, 4, (A, o, t, it, k) => { A[o] = BARK[t.form] ?? 0; A[o + 1] = it[2].x; A[o + 2] = it[2].y; A[o + 3] = (k * 0.618) % 1; }) });
    const leafy = (list, at) => { const kinds = new Uint8Array(list.length); each(list, at, 0, (A, o, t, it, k) => { kinds[k] = KIND[t.form] ?? 0; }); const D = packLeaves(list, kinds); for (const t of trees) { const [a, n] = at(t); for (let k = a; k < a + n; k++) wind(D, k * STRIDE + 12, t); } return { D }; };
    const ssrc = woody(canes, t => [t.s0, t.sn]), tsrc = woody(trunks, t => [t.t0, t.tn]), bsrc = leafy(blobs, t => [t.b0, t.bn]), csrc = leafy(clumps, t => [t.c0, t.cn]);
    // The cores near (they sway), and the far blobs (they don't; on phones every blob).
    const blobM = coreMaterial(std, low ? () => leafSway(0.25) : null, low ? () => ({ bend: vec3(0), tone: float(1) }) : lumpy([[3, 0.55]]), low ? 1 : 0.97);
    const part = (g, m, cap, src) => ({ mesh: leafMesh(g, m, cap), src });
    lod = { near: new Uint8Array(trees.length), last: null, first: true, bands: [] };
    const cane = (seg, rings, cap = canes.length) => ({ mesh: lodMesh(caneGeometry(seg, rings), bark, cap), src: ssrc });
    if (low) {
      const t = { mesh: lodMesh(trunkGeometry(5), bark, trunks.length), src: tsrc }, tf = { mesh: far(lodMesh(farTrunkGeometry(), barkFar, trunks.length)), src: tsrc };
      const b = part(coreGeometry(11, 1), blobM, blobs.length, bsrc), bf = part(coreGeometry(11, 0), blobM, blobs.length, bsrc); far(bf.mesh);
      const tn = { mesh: lodMesh(trunkGeometry(10), bark, trunks.length), src: tsrc };
      const lump = part(lumpGeometry(11), coreMaterial(std, () => leafSway(0.25), () => ({ bend: vec3(0), tone: float(1) }), 1, true), blobs.length, bsrc);     // within CLOSE
      lod.bands = [[[tf, "t"], [bf, "b"]], [[tf, "t"], [bf, "b"]], [[t, "t"], [b, "b"]], [[tn, "t"], [lump, "b"]]];
      if (canes.length) lod.bands[3].push([cane(4, [0, 0.5, 1]), "s"]);
      if (!plain) {
        const frondM = std({ roughness: 0.7, side: THREE.DoubleSide }); frondLook(frondM);
        const cards = part(cardGeometry(11, PCARDS, PCARDS, PCARD), sharedLeaves(), ROOM.c, csrc), core = part(coreGeometry(11, 1), coreMaterial(std, () => leafSway(0.4), () => ({ bend: vec3(0), tone: float(1) })), ROOM.c, csrc);
        const limb = { mesh: lodMesh(limbGeometry(4), bark, ROOM.l), src: woody(limbs, t => [t.l0, t.ln]) }, root = { mesh: lodMesh(rootGeometry(), bark, ROOM.r), src: woody(roots, t => [t.r0, t.rn]) }, frond = { mesh: lodMesh(frondGeometry(31), frondM, ROOM.f), src: woody(fronds, t => [t.f0, t.fn]) };
        lod.bands.push([[tn, "t"], [cards, "c"], [core, "c"], [limb, "l"], [root, "r"], [frond, "f"]]);
        if (canes.length) lod.bands[4].push(lod.bands[3].at(-1));
        for (const l of [clumps, limbs, roots, fronds]) l.length = 0;   // packed: the lists themselves are some 60 MB, which phones haven't to spare
      }
    } else {
      const leaves = sharedLeaves(), coreM = coreMaterial(std, () => leafSway(0.4), lumpy([[1.6, 0.6]]));
      const n = clumps.length, frondM = std({ roughness: 0.7, side: THREE.DoubleSide }); frondLook(frondM);
      const lsrc = woody(limbs, t => [t.l0, t.ln]);
      const t2 = { mesh: lodMesh(trunkGeometry(14, true), bark, trunks.length), src: tsrc }, t1 = { mesh: lodMesh(trunkGeometry(7), bark, trunks.length), src: tsrc }, t0 = { mesh: far(lodMesh(farTrunkGeometry(), barkFar, trunks.length)), src: tsrc };
      const l2 = { mesh: lodMesh(limbFine(), bark, limbs.length), src: lsrc }, l1 = { mesh: lodMesh(limbGeometry(4), bark, limbs.length), src: lsrc };
      const root = { mesh: lodMesh(rootGeometry(), bark, roots.length), src: woody(roots, t => [t.r0, t.rn]) }, frond = { mesh: lodMesh(frondGeometry(31), frondM, fronds.length), src: woody(fronds, t => [t.f0, t.fn]) };
      const cards = [CARDS, SOME, FEW].map(k => part(cardGeometry(11, k, CARDS), leaves, n, csrc));
      const core1 = part(coreGeometry(11, 1), coreM, n, csrc), core0 = part(coreGeometry(11, 0), coreM, n, csrc);
      // The far blobs' cards: big enough already (the shader's growth with distance has stopped by there).
      const blob = [BLOB1, BLOB0].map(k => part(cardGeometry(29, k, k, 0.2, false, true), leaves, blobs.length, bsrc)), blobCore = [1, 0].map(k => part(coreGeometry(29, k), blobM, blobs.length, bsrc));
      for (const q of [...blob, ...blobCore]) far(q.mesh);
      for (const q of [cards[1], cards[2], ...blob]) q.mesh.castShadow = false;      // past CLOSE the core's shadow is enough (coreMaterial)
      lod.bands = [
        [[t0, "t"], [blob[1], "b"], [blobCore[1], "b"]], [[t0, "t"], [blob[0], "b"], [blobCore[0], "b"]],
        [[t1, "t"], [cards[2], "c"], [core0, "c"], [frond, "f"]],
        [[t1, "t"], [l1, "l"], [root, "r"], [cards[1], "c"], [core0, "c"], [frond, "f"]],
        [[t2, "t"], [l2, "l"], [root, "r"], [cards[0], "c"], [core1, "c"], [frond, "f"]],
      ];
      if (canes.length) { const far_ = cane(4, [0, 0.35, 0.7, 1]); far_.mesh.castShadow = false; lod.bands[2].push([far_, "s"]); lod.bands[3].push([far_, "s"]); lod.bands[4].push([cane(6, [0, 0.3, 0.52, 0.7, 0.86, 1]), "s"]); }
      lod.frond = frond;
    }
    lod.parts = [...new Set(lod.bands.flat().map(b => b[0]))];
    for (const q of lod.parts) {
      q.upTo = new Uint32Array(BINS); q.n = 0;
      if (low) continue;
      const put = n => { if (q.src.D) q.mesh.geometry.instanceCount = n; else q.mesh.count = n; };
      q.mesh.onBeforeRender = (r, s, cam) => { const b = cam.isPerspectiveCamera ? inView(cam) : BINS; if (b < BINS) put(q.upTo[b]); };
      q.mesh.onAfterRender = () => put(q.n);
    }
    return lod.parts.map(p => p.mesh);
  }

  // The trees are kept in the order of how far each stands off the way the camera faced when the lists were filled (in BINS steps of 5
  // degrees either side, less its own width and MOVE of walking), so a view that sees a sixth of the way round draws the front of each
  // list and stops: three quarters of the leaves were worked out behind one's back, in the view and again in the water's mirror.
  // inView: the last step a camera can see. All of them for the sun's maps, for the probe's faces up and down, after a jump, and as the
  // view turns away from that way, until the lists are next filled.
  const turnTo = (x, z) => { const d = Math.abs(Math.atan2(x, z) - lod.way) % (2 * Math.PI); return d > Math.PI ? 2 * Math.PI - d : d; };
  function inView(cam) {
    const e = cam.matrixWorld.elements, P = cam.projectionMatrix.elements;
    if (!lod.at || Math.hypot(e[12] - lod.at.x, e[14] - lod.at.z) > lod.slack) return BINS;
    const a = Math.atan(Math.hypot((1 + Math.abs(P[8])) / P[0], (1 + Math.abs(P[9])) / P[5])), level = Math.hypot(e[8], e[10]);   // the view's half angle, corner to middle
    if (Math.sin(a) >= level) return BINS;                              // it sees straight down or up
    return Math.min(BINS, Math.floor((turnTo(-e[8], -e[10]) + Math.asin(Math.sin(a) / level)) / Math.PI * BINS));
  }

  // Each frame, with the camera's position: which band each tree is in, and each part's instances to suit.
  // settled false (the camera moving fast): wait for it to settle, unless it has gone 100 m.
  // Bands (lod.near): 4 within CLOSE, 3 within NEAR, 2 within FAR1, 1 within FAR2, 0 beyond (phones: 3 within CLOSE, 2 within FAR1, else 0).
  // A camera high over the map moves farther before the bands are looked at again (5% of its height, up to 80 m).
  function update(p, settled = true) {
    uEye.value.copy(p);
    if (renderer) uPix.value = 2 * Math.tan(camera.fov * Math.PI / 360) / Math.max(1, renderer.domElement.height);
    const move = Math.max(MOVE, Math.min(80, (p.y - 30) * 0.05)), lite = isLite();
    if (lod && (lod.lite !== lite || lod.n !== phoneLeaves.n)) { lod.lite = lite; lod.n = phoneLeaves.n; lod.last = null; }   // the lite level: band 4 drawn as 3
    if (!lod) return;
    // The way the camera faces, and whether it has come to rest facing well off the way the lists are ordered by (inView). Only once it has
    // been still a while: filling them takes the script about 10 ms, a frame nobody misses then, but would halfway round a turn.
    camera.getWorldDirection(dir);
    const way = Math.atan2(dir.x, dir.z), now = performance.now();
    if (!(Math.abs(way - lod.seen) < 0.002)) lod.since = now;
    lod.seen = way;
    const turned = !low && settled && now - lod.since > 700 && lod.at === lod.last && dir.y ** 2 < 0.8 && turnTo(dir.x, dir.z) > TURN;
    if (!turned && lod.last && lod.last.distanceToSquared(p) < (settled ? move * move : 1e4)) return;
    // High over the map a drag swings the camera 100 m in a frame or two, and filling the lists each time (6 ms) made it stumble: there a
    // few times a second will do, since no tree is near enough for its band to be told apart.
    if (!settled && !lod.first && p.y > 150 && now - lod.filled < 300) return;
    const t0 = performance.now();
    lod.last = p.clone(); lod.filled = now;
    let changed = lod.first;
    // Phones: the nearest few, while their parts fit.
    const leafy = new Set(); if (low && !plain && !lite) {
      const room = { ...ROOM }, by = []; for (let i = 0; i < trees.length; i++) { const t = trees[i], d2 = (t.x - p.x) ** 2 + (t.y - p.y) ** 2 + (t.z - p.z) ** 2; if (d2 < phoneLeaves.at * phoneLeaves.at) by.push([d2, i]); }
      for (const [, i] of by.sort((a, b) => a[0] - b[0])) { const t = trees[i], u = { t: t.tn, c: t.cn, l: t.ln, r: t.rn, f: t.fn, s: t.sn }; if (leafy.size >= phoneLeaves.n) break; if (Object.keys(u).some(k => u[k] > room[k])) continue; for (const k in u) room[k] -= u[k]; leafy.add(i); }
    }
    for (let i = 0; i < trees.length; i++) {
      const t = trees[i], dx = t.x - p.x, dy = t.y - p.y, dz = t.z - p.z, d2 = dx * dx + dy * dy + dz * dz;
      let nr = d2 < CLOSE * CLOSE ? 4 : d2 < NEAR * NEAR ? 3 : d2 < FAR1 * FAR1 ? 2 : d2 < FAR2 * FAR2 ? 1 : 0;
      if (low) nr = leafy.has(i) ? 4 : nr >= 4 && trees[i].form !== "conifer" ? 3 : nr >= 2 ? 2 : 0;   // (a pine's tall crown drew the lumps out into drops)
      else if (lite && nr === 4) nr = 3;
      if (nr !== lod.near[i]) { lod.near[i] = nr; changed = true; }
      if (nr === 4 && !low) lod.close = true;
    }
    if (!changed && (low || p.y > 200)) return;         // (phones, and high over the map: the whole lists serve until a tree changes)
    lod.first = false;
    if (lod.close) loadBark();
    for (const q of lod.parts) q.n = 0;
    const span = { t: ["t0", "tn"], b: ["b0", "bn"], c: ["c0", "cn"], l: ["l0", "ln"], r: ["r0", "rn"], f: ["f0", "fn"], s: ["s0", "sn"] };
    const jobs = lod.bands.map(b => b.map(([q, k]) => [q, ...span[k]]));
    // In the order inView wants, and nearest first among those that lie the same way, so leaves behind leaves are mostly not worked out.
    lod.way = way; lod.at = lod.last; lod.slack = move + 2;
    const N = trees.length, bin = lod.bin ||= new Uint8Array(N), step = lod.step ||= new Uint8Array(N);
    for (let i = 0; i < N; i++) {
      const t = trees[i], dx = t.x - p.x, dz = t.z - p.z, d = Math.hypot(dx, dz), own = t.rad + lod.slack;
      if (low) continue;
      step[i] = Math.min(255, d / 5);
      bin[i] = d <= own ? 0 : Math.min(BINS - 1, Math.max(0, Math.floor((turnTo(dx, dz) - Math.asin(own / d)) / Math.PI * BINS)));
    }
    const sorted = (from, key, keys) => { const at = new Uint32Array(keys + 1), to = new Uint32Array(N); for (let i = 0; i < N; i++) at[key[i] + 1]++; for (let b = 0; b < keys; b++) at[b + 1] += at[b]; for (let k = 0; k < N; k++) { const i = from ? from[k] : k; to[at[key[i]]++] = i; } return [to, at]; };
    const [order, ends] = sorted(sorted(null, step, 256)[0], bin, BINS);     // ends[b]: where step b ends
    let b = 0; const mark = k => { for (; b < BINS && ends[b] <= k; b++) for (const q of lod.parts) q.upTo[b] = q.n; };
    mark(0);
    for (let k = 0; k < N; k++) {
      const i = order[k], t = trees[i];
      for (const [q, from, count] of jobs[lod.near[i]]) {
        const a = t[from], n = t[count], s = q.src; if (!n) continue;
        if (s.D) q.mesh.userData.records.array.set(s.D.subarray(a * STRIDE, (a + n) * STRIDE), q.n * STRIDE);
        else {
          q.mesh.instanceMatrix.array.set(s.M.subarray(a * 16, (a + n) * 16), q.n * 16);
          q.mesh.instanceColor.array.set(s.C.subarray(a * 3, (a + n) * 3), q.n * 3);
          const g = q.mesh.geometry.attributes; g.sway.array.set(s.W.subarray(a * 4, (a + n) * 4), q.n * 4); g.bk.array.set(s.B.subarray(a * 4, (a + n) * 4), q.n * 4);
        }
        q.n += n;
      }
      mark(k + 1);
    }
    // Send only the instances in use: the buffers are sized for every tree (44k clumps), and sending them whole
    // put about 19 MB on the GPU in one frame, a 100 ms stall during flights.
    for (const q of lod.parts) {
      if (q.src.D) { q.mesh.geometry.instanceCount = q.n; q.mesh.visible = q.n > 0; sendFirst(q.mesh.userData.records, q.n); continue; }
      q.mesh.count = q.n;
      if (!q.n) continue;
      const g = q.mesh.geometry.attributes;
      sendFirst(q.mesh.instanceMatrix, q.n); sendFirst(q.mesh.instanceColor, q.n); sendFirst(g.sway, q.n); sendFirst(g.bk, q.n);
    }
    lod.ms = performance.now() - t0;
  }
  // For console checks: how many crowns were lifted (and by how much in all), and instances drawn per part.
  // How far the lowest leaves of crowns that must clear a street (minBase; not palms) stand above that clearance:
  // the worst, and how many fall short by over 5 cm (blobs as drawn from afar, clumps near).
  const clearance = () => {
    let worst = Infinity, short = 0, n = 0;
    trees.forEach(t => {
      if (t.need == null) return;
      let lo = Infinity;
      for (let k = t.b0; k < t.b0 + t.bn; k++) lo = Math.min(lo, blobs[k][0].y - blobs[k][2].y);
      if (clumps.length) for (let k = t.c0; k < t.c0 + t.cn; k++) lo = Math.min(lo, clumps[k][0].y - clumps[k][2].y);
      const d = lo - t.need; n++; worst = Math.min(worst, d); if (d < -0.05) short++;
    });
    return { over: n, worst: +worst.toFixed(2), short };
  };
  // Trunk leans: how many trunks lean past 4, 6, 8, 10, 12, 15 and 20 degrees, and the most.
  const leans = () => {
    const at = [4, 6, 8, 10, 12, 15, 20], n = at.map(() => 0); let max = 0;
    for (const [, q] of trunks) {
      const a = Math.acos(Math.min(1, dir.set(0, 1, 0).applyQuaternion(q).y)) * 180 / Math.PI;
      max = Math.max(max, a); at.forEach((d, k) => { if (a > d) n[k]++; });
    }
    // The whole tree: the angle from the trunk's foot to the middle of its crown (palms and conifers left out).
    const cn = at.map(() => 0); let cmax = 0;
    for (const t of trees) {
      if (t.straight) continue;
      if (t.y - t.fy < 1) continue;                // small trees on a slope
      const a = Math.atan2(Math.hypot(t.x - t.fx, t.z - t.fz), t.y - t.fy) * 180 / Math.PI;
      cmax = Math.max(cmax, a); at.forEach((d, k) => { if (a > d) cn[k]++; });
    }
    return { trunks: trunks.length, max: +max.toFixed(1), over: Object.fromEntries(at.map((d, k) => [d, n[k]])),
      crownMax: +cmax.toFixed(1), crownOver: Object.fromEntries(at.map((d, k) => [d, cn[k]])) };
  };
  const state = () => ({ trees: trees.length, leans: leans(), tucked: { ...tucked }, roots: roots.length, lifted: lifted.n, liftedM: +lifted.m.toFixed(1), rebuildMs: lod?.ms, clearance: clearance(),
    close: lod ? lod.near.reduce((a, v) => a + (v === 4), 0) : 0, mid: lod ? lod.near.reduce((a, v) => a + (v === 3), 0) : 0,
    bands: lod ? [0, 1, 2, 3, 4].map(b => lod.near.reduce((a, v) => a + (v === b), 0)) : null,
    parts: lod ? lod.parts.map(q => q.n) : null });
  // For console checks: the trees within r m of (x, z), with their crown's colour (sRGB hex) and parts.
  const near = (x, z, r = 15) => trees.filter(t => Math.hypot(t.x - x, t.z - z) < r).map(t => {
    const col = clumps[t.c0] && t.cn ? clumps[t.c0][3] : blobs[t.b0]?.[3];
    return { x: +t.x.toFixed(1), z: +t.z.toFixed(1), y: +t.y.toFixed(1), col: col?.getHexString(THREE.SRGBColorSpace), raw: col && [col.r, col.g, col.b], form: t.form, clumps: t.cn, limbs: t.ln, roots: t.rn,
      crown: blobs.slice(t.b0, t.b0 + t.bn).map(([q, , s]) => [q.x, q.y, q.z, s.x, s.y]) };
  });
  // Where every tree meets the ground: the foot's radius as drawn, and each root as its way (dx, dz), length and the height its end lies at.
  const feet = () => trees.map(t => ({ x: t.fx, z: t.fz, y: t.fy, form: t.form, r: t.tn ? trunks[t.t0][2].x * (t.form === "fig" ? FIG_FOOT / 0.82 : 1.35) : 0,
    roots: roots.slice(t.r0, t.r0 + t.rn).map(([p, q, s]) => { const v = new THREE.Vector3(1, 0, 0).applyQuaternion(q instanceof THREE.Quaternion ? q : new THREE.Quaternion().setFromAxisAngle(UP, q)); return [v.x, v.z, s.x, p.y + v.y * s.x]; }) }));
  return { add, meshes, update, state, near, feet };
}
