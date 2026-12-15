// Ground: a terrain mesh at twice the model's grid resolution, painted by a TSL material that reads the
// model's per-cell kinds (road, channel, levee, house; park and building on the CBD) from two small textures.
// Linear filtering gives smooth fields, so roads get rounded corners, kerbs and footpaths without extra
// geometry. On the CBD, ground that is not park is paved (plazas, footpaths, car parks). Where the 2022 aerial
// photo could be read (public/data/cbd/surface.webp, 1 m, from tools/cbd/survey.mjs), its lawn, ground under
// trees, asphalt and paving replace the map's guesses, in the same palette. Settings can instead drape the
// photo itself (photo.webp, 0.5 m; 1 m on the low tier); that is off by default.
// Streets on the CBD come from streets.webp (tools/cbd/streets.mjs): distance fields to the kerb line and to the
// footpath edge, so asphalt, kerb and channel, and concrete footpaths are drawn crisp at any zoom from 1 m
// texels, instead of following the model's 5 m road cells. Railway corridors are left as they were.
import * as THREE from "three/webgpu";
import { surfaceAt, wetAt } from "../water/field.js";
import { reflectGlass } from "../render/probe.js";
import { texture, uniform, positionWorld, cameraPosition, vec2, vec3, vec4, float, color, mix, smoothstep, fwidth, max, mx_fractal_noise_float, mx_noise_float, If, Fn } from "three/tsl";
import { quality } from "../render/engine.js";
import { groundDetail, kerbAngle } from "./grounddetail.js";
import { S, KIND } from "../sim/solver.js";
import { W, cellX, cellZ, groundCell, sampleCells } from "./layout.js";
import { extentOverlay } from "./extent.js";
import { nightLightAt, nightReflect, signalGlowAt } from "./nightlight.js";
import { uNight } from "../render/sky.js";

const SUB = 2;                       // mesh vertices per model cell along each axis
let mesh, kindTex, urbTex, uVex, uHill, uUrban, zRange;
const uPhoto = uniform(0);                    // 1 drapes the aerial photo where one is loaded, 0 the map colours
const photos = new Map();                     // url -> texture, kept across rebuilds (the CBD reloads often)
let photoOn = false;

function kindData() {
  const n = S.NX * S.NY, d = kindTex?.image.data.length === n * 4 ? kindTex.image.data : new Uint8Array(n * 4);
  for (let c = 0; c < n; c++) {
    const k = S.kind[c];
    d[c * 4] = k === KIND.ROAD ? 255 : 0;
    d[c * 4 + 1] = k === KIND.CHANNEL ? 255 : 0;
    d[c * 4 + 2] = k === KIND.LEVEE ? 255 : 0;
    d[c * 4 + 3] = k === KIND.ROOF ? 255 : 0;
  }
  return d;
}
function urbanData() {
  const n = S.NX * S.NY, d = urbTex?.image.data.length === n * 4 ? urbTex.image.data : new Uint8Array(n * 4);
  for (let c = 0; c < n; c++) {
    const k = S.kind[c];
    d[c * 4] = k === KIND.PARK ? 255 : 0;
    d[c * 4 + 1] = k === KIND.BUILDING ? 255 : 0;
  }
  return d;
}

const SHOP_GAIN = 0.4, LAMP_GAIN = 0.8;    // how strongly the ground takes the night light map's two parts
function material(zlo, zhi, photo = null, surface = null, streets = null) {
  uVex = uniform(W.vex);
  uHill = uniform(S.proc ? 6.5 : zlo + 0.62 * (zhi - zlo));
  uUrban = uniform(S.scene === "cbd" ? 1 : 0);
  const p = positionWorld;
  const uv = vec2(
    p.x.div(S.DX).add((S.NX - 1) / 2 + 0.5).div(S.NX),
    p.z.div(S.DX).add((S.NY - 1) / 2 + 0.5).div(S.NY),
  );
  const cell = texture(kindTex, uv), urb = texture(urbTex, uv);
  const elev = p.y.div(uVex);

  const broad = mx_fractal_noise_float(p.xz.mul(0.03), 3).mul(0.5).add(0.5);
  const fine = mx_noise_float(p.xz.mul(0.6));
  // Near the viewer, soft blends between surfaces (the 5 m park cells, the 1 m photo read) become sharper, ragged
  // edges: a blend over metres reads as a smear at your feet.
  const nearS = smoothstep(28, 40, p.sub(cameraPosition).length()).oneMinus();
  const crisp = (x, lo = 0.36, hi = 0.64) => mix(smoothstep(lo, hi, x), smoothstep(0.42, 0.58, x.add(fine.mul(0.16))), nearS);
  const patch = mx_noise_float(p.xz.mul(0.007)).mul(0.5).add(0.5);

  // Lawns and paddocks: two greens, sun-dried patches, a little grain.
  let col = mix(color("#4d7431"), color("#7a9443"), broad);
  col = mix(col, color("#a89c5c"), smoothstep(0.45, 0.85, patch).mul(0.55));
  col = col.mul(fine.mul(0.09).add(1));
  const lawn = col;
  // Weights of each surface for the detail near the viewer (grounddetail.js), kept alongside the colour.
  let wGrass = float(1), wPave = float(0), wTar = float(0), wUnder = float(0);
  const cover = (k, g, pv, t, u) => {   // the colour so far gives way to a new surface by k
    const keep = float(1).sub(k);
    wGrass = wGrass.mul(keep).add(k.mul(g)); wPave = wPave.mul(keep).add(k.mul(pv));
    wTar = wTar.mul(keep).add(k.mul(t)); wUnder = wUnder.mul(keep).add(k.mul(u));
  };
  // Bushland on the higher ground.
  const bush = mix(color("#56633a"), color("#7d7150"), broad);
  const kBush = smoothstep(uHill, uHill.add(3), elev).mul(uUrban.oneMinus());
  col = mix(col, bush, kBush);
  cover(kBush, 0, 0, 0, 1);
  // City paving wherever the CBD has no park, and building pads a shade darker.
  const paving = mix(color("#b8b2a4"), color("#a69f90"), broad).mul(fine.mul(0.05).add(1));
  const kPave = uUrban.mul(crisp(urb.r, 0.35, 0.65).oneMinus());
  col = mix(col, paving, kPave);
  cover(kPave, 0, 1, 0, 0);
  col = mix(col, color("#99948a"), uUrban.mul(smoothstep(0.5, 0.8, urb.g)));
  // River and creek banks: sand at the edge, mud below.
  const ch = cell.g;
  col = mix(col, color("#c3ae86"), smoothstep(0.06, 0.24, ch));
  cover(smoothstep(0.06, 0.24, ch), 0, 0, 0, 0);
  col = mix(col, mix(color("#6b5940"), color("#8a775a"), fine.mul(0.5).add(0.5)), smoothstep(0.3, 0.55, ch));
  // Streets from the model's road cells: footpath, kerb, asphalt (the sample, DEMs, and the CBD until its
  // street layout has loaded). (On the CBD the footpath band runs along every building: darker city stone.)
  const rd = cell.r;
  if (!streets) {
    col = mix(col, mix(color("#d9d2c2"), color("#aaa395"), uUrban), smoothstep(0.38, 0.42, rd));
    col = mix(col, mix(color("#c8c1b2"), color("#9a9487"), uUrban), smoothstep(0.6, 0.62, rd));
    col = mix(col, color("#55585c").mul(fine.mul(0.06).add(1)), smoothstep(0.68, 0.71, rd));
    cover(smoothstep(0.38, 0.42, rd), 0, 1, 0, 0);
    cover(smoothstep(0.68, 0.71, rd), 0, 0, 1, 0);
  }
  const puv = vec2(p.x.div(S.NX * S.DX).add(0.5), p.z.div(S.NY * S.DX).add(0.5));
  // Surface read from the aerial photo (CBD): R lawn, G ground under canopy, B asphalt, A read at all; the rest
  // of what was read is paving. Unread ground (deep shadow) keeps the map's colours. Not on river banks.
  if (surface) {
    const raw = texture(surface, puv);
    const sharp = x => mix(x, crisp(x), nearS);
    const sv = vec4(sharp(raw.r), sharp(raw.g), raw.b, raw.a);
    const under = mix(color("#56713c"), color("#6e6447"), broad).mul(fine.mul(0.08).add(1));
    const tar = color("#5a5d61").mul(fine.mul(0.06).add(1));
    let sc = mix(color("#b8b2a4"), color("#a69f90"), broad).mul(fine.mul(0.05).add(1));
    sc = mix(sc, lawn, sv.r);
    sc = mix(sc, under, sv.g);
    if (!streets) sc = mix(sc, tar, sv.b);          // with the street layout, asphalt comes from OSM instead
    const kRead = crisp(sv.a, 0.25, 0.75).mul(smoothstep(0.06, 0.24, ch).oneMinus());
    col = mix(col, sc, kRead);
    const sg = sv.r.mul(sv.g.oneMinus());
    cover(kRead, sg, float(1).sub(sg).sub(sv.g).max(0), 0, sv.g);
  }
  // Street layout (CBD): R kerb distance (−4 … 12 m), G footpath-edge distance (−4 … 4 m), B asphalt tone
  // (0 on railway corridors, which keep the colours above).
  let rough = mix(float(0.96), float(0.82), smoothstep(0.68, 0.71, rd));
  let kerbD = null, ang = null, seams = null;
  if (streets) {
    const st = texture(streets, puv);
    const d = st.r.mul(16).sub(4), f = st.g.mul(8).sub(4);
    const notRail = smoothstep(0.08, 0.2, st.b), tone = st.b.sub(0.25).div(0.75).clamp(0, 1);
    const aa = max(fwidth(d), 0.02), aaF = max(fwidth(f), 0.02);
    const below = (x, edge, w) => smoothstep(float(edge).sub(w), float(edge).add(w), x).oneMinus();   // 1 where x < edge, soft over ±w
    // Grain fades out where it would alias (far away or at grazing angles).
    const grainFade = smoothstep(0.08, 0.5, max(fwidth(p.x), fwidth(p.z))).oneMinus();
    const grain = mx_noise_float(p.xz.mul(3.1)).mul(grainFade);
    // Concrete footpaths and plazas: warm grey, faint slab mottling.
    const slab = mx_noise_float(p.xz.mul(0.45)).mul(0.5).add(0.5);
    const pave = mix(color("#b6afa1"), color("#a59e90"), slab).mul(grain.mul(0.035).add(1)).mul(broad.mul(0.06).add(0.97));
    col = mix(col, pave, below(f, 0, aaF).mul(notRail));
    cover(below(f, 0, aaF).mul(notRail), 0, 1, 0, 0);
    // The kerb's direction, for the paving joints: the kerb distance one texel east and south.
    const tx = 1 / (streets.image?.width || S.NX * S.DX), tz = 1 / (streets.image?.height || S.NY * S.DX);
    ang = kerbAngle(st.r, texture(streets, puv.add(vec2(tx, 0))).r, texture(streets, puv.add(vec2(0, tz))).r);
    kerbD = d;
    // Kerb and channel: kerb top (0 … 0.2 m outside the line), a dark hairline for the kerb face's shadow,
    // and a concrete channel 0.45 m wide on the road side.
    const kerbTop = color("#cdc8bc"), channel = color("#a4a097"), faceShadow = color("#5f5c57");
    col = mix(col, kerbTop, below(d, 0.2, aa).mul(smoothstep(aa.negate(), aa, d)).mul(notRail));
    col = mix(col, channel, below(d, 0, aa).mul(smoothstep(float(-0.45).sub(aa), float(-0.45).add(aa), d)).mul(notRail));
    col = mix(col, faceShadow, smoothstep(aa.mul(-1.5), float(0), d).mul(below(d, 0.03, aa)).mul(0.55).mul(notRail));
    // Asphalt: each street its own shade, resurfaced patches, aggregate grain, dust along the channel.
    const patchN = mx_noise_float(p.xz.mul(0.035)).add(mx_noise_float(p.xz.mul(0.11)).mul(0.4));
    let tar = mix(color("#404347"), color("#5b5e62"), tone);
    tar = tar.mul(smoothstep(0.25, 0.4, patchN).mul(-0.07).add(1));
    tar = tar.mul(grain.mul(0.06).add(1));
    tar = mix(tar, color("#6d6c68"), smoothstep(-1.4, -0.45, d).mul(0.35));
    const onTar = below(d, -0.45, aa).mul(notRail);
    col = mix(col, tar, onTar);
    cover(onTar, 0, 0, 1, 0);
    seams = { n: patchN, fw: fwidth(patchN) };
    rough = mix(rough, float(0.86), onTar);
  }
  // Aerial photo drape (CBD, Settings): replaces the painted ground, under the levees.
  if (photo) col = mix(col, texture(photo, puv).rgb, uPhoto);
  // Detail by surface within about 35 m of the camera (not over the photo, whose own grain is the detail).
  const wk = photo ? uPhoto.oneMinus() : float(1);
  col = col.mul(groundDetail({
    p, d: kerbD, ang, patch: seams, fw: max(fwidth(p.x), fwidth(p.z)), low: quality === "low",
    w: { grass: wGrass.mul(wk), pave: wPave.mul(wk), tar: wTar.mul(wk), under: wUnder.mul(wk) },
  }));
  // House pads and user-built levees (contour brown).
  col = mix(col, color("#b9b2a2"), smoothstep(0.55, 0.75, cell.a));
  col = mix(col, color("#a8551b").mul(fine.mul(0.08).add(1)), smoothstep(0.3, 0.6, cell.b));

  // Ground just above the water's edge is wet: darker and glossier for a few centimetres up the bank, so the
  // flood's edge reads as water soaking into the street rather than a sheet laid on it.
  const over = elev.sub(surfaceAt(p));
  const wet = smoothstep(0.0, 0.15, over).oneMinus();
  col = col.mul(wet.mul(0.4).oneMinus());
  rough = mix(rough, float(0.3), wet);

  // Ground the flood has been over (field.js wetAt: wet while water stands, drying over a few hours after it
  // leaves) and ground in the rain: darker, as soaked paving is, and glossy, so it mirrors the sky and, walking,
  // the street (the reflection probe, below), with lamps and lit windows in it after dark. Puddles stand in
  // hollows of the paving and asphalt, near mirrors. Grass takes less of it. Once dry, where the water stood
  // deep a film of pale silt is left, more the deeper it was. Drawn for the look (the model knows where the
  // water stood, not how paving dries or how much mud a flood leaves); not under the aerial photo.
  const wa = wetAt(p), hard = float(1).sub(wGrass).mul(photo ? uPhoto.oneMinus() : float(1)).toVar();   // paving, asphalt, soil: what turns glossy
  const wetK = wa.wet.mul(smoothstep(0.0, 0.15, over)).toVar();        // under the water itself it doesn't matter
  const pud = smoothstep(0.62, 0.78, mx_noise_float(p.xz.mul(0.09)).mul(0.6).add(mx_noise_float(p.xz.mul(0.37)).mul(0.4)).mul(0.5).add(0.5))
    .mul(smoothstep(0.45, 0.85, wa.wet)).mul(hard).mul(uUrban).toVar();
  const siltK = smoothstep(0.0, 0.6, wa.silt).mul(wa.wet.mul(1.4).oneMinus().max(0)).mul(smoothstep(0.0, 0.15, over)).mul(photo ? uPhoto.oneMinus() : float(1));
  col = mix(col, mix(col.mul(0.55), color("#a08c6c"), 0.6), siltK.mul(0.5));
  col = col.mul(wetK.mul(hard.mul(0.5).add(wGrass.mul(0.15))).add(pud.mul(0.1)).oneMinus());
  rough = mix(rough, mix(rough, float(0.5), hard), wetK);
  rough = mix(rough, float(0.05), pud);
  // Puddles mirror the street (the reflection probe, walking); wet paving keeps the sky's dim fill: at even a
  // fifth of the probe's street radiance, wet paving washed out to a pale blue instead of reading darker.
  const shine = pud.mul(0.8);

  col = col.toVar();                          // used by colour and the night light: computed once
  const m = new THREE.MeshStandardNodeMaterial();
  m.colorNode = extentOverlay(col, p).col;
  // After dark, light from lamps, lit windows and awnings (nightlight.js) on the ground, by its own colour.
  // Dark asphalt takes the light as if a little paler (its sheen under a lamp reads as the pool), so pools show on
  // the road as well as the footpath.
  const nl = nightLightAt(p.xz);
  // Traffic signals tint the road in front of them in their lit colour (nightlight.js, round the viewer). Wet paving
  // also mirrors lamp heads, lit windows and signals, drawn out toward the eye as streaks (`nightReflect`); puddles
  // most, wet asphalt and slabs less (a rough mirror), not on phones.
  const glossy = wetK.mul(hard).add(pud).min(1);
  // Behind a branch on the night uniform (uniform control flow, so texture sampling is allowed in it): by day the
  // ground skips it, which kept the map view's frame time at its old cost.
  const refl = quality === "low" ? vec3(0) : Fn(() => {
    const r = vec3(0).toVar();
    If(uNight.greaterThan(0.01), () => { r.assign(nightReflect(mix(float(0.14), float(0.04), pud)).mul(glossy)); });
    return r;
  })();
  m.emissiveNode = max(col, vec3(0.08)).mul(vec3(1, 0.86, 0.68)).mul(nl.shop.mul(SHOP_GAIN))
    .add(max(col, vec3(0.2)).mul(vec3(1, 0.76, 0.5)).mul(nl.lamp.mul(LAMP_GAIN)))
    .add(max(col, vec3(0.2)).mul(signalGlowAt(p.xz)).mul(glossy.mul(0.4).add(0.7)))
    .add(refl).mul(uNight);
  m.roughnessNode = rough;
  // Walking, wet ground mirrors the street from the reflection probe (probe.js), as glass does; dry ground keeps
  // the sky's environment.
  reflectGlass(m, shine);
  m.userData.photo = photo; m.userData.surface = surface; m.userData.streets = streets;
  m.metalnessNode = float(0);
  return m;
}

function loadTex(url, srgb = true) {
  if (photos.has(url)) return Promise.resolve(photos.get(url));
  return new THREE.TextureLoader().loadAsync(url).then(t => {
    t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    t.flipY = false;                           // row 0 is north, like the kind textures
    t.needsUpdate = true;
    t.anisotropy = 8;
    t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
    photos.set(url, t);
    return t;
  });
}

// Drape the aerial photo (true) or show the map colours (false) on tiles that have a photo. The photo is only
// fetched once it is first switched on.
let wantPhoto = null;
export function setGroundPhoto(on) {
  photoOn = on; uPhoto.value = on ? 1 : 0;
  if (on && wantPhoto && mesh && !mesh.material.userData.photo) swapIn();
}
function swapIn() {
  const m = mesh, urls = [m.userData.surfaceUrl, photoOn ? wantPhoto : null, m.userData.streetsUrl];
  Promise.all(urls.map((u, k) => u ? loadTex(u, k === 1).catch(e => { console.warn("ground texture not loaded:", u, e); return null; }) : null)).then(([s, ph, st]) => {
    if (mesh !== m || (!s && !ph && !st)) return;
    const old = m.material;
    m.material = material(zRange[0], zRange[1], ph, s, st);
    old.dispose();
  });
}

export function buildGround(scene, { photo: photoUrl = null, surface: surfaceUrl = null, streets: streetsUrl = null } = {}) {
  if (mesh) { scene.remove(mesh); mesh.geometry.dispose(); mesh.material.dispose(); }
  kindTex?.dispose();
  kindTex = new THREE.DataTexture(kindData(), S.NX, S.NY, THREE.RGBAFormat);
  kindTex.magFilter = kindTex.minFilter = THREE.LinearFilter;
  kindTex.needsUpdate = true;
  urbTex?.dispose();
  urbTex = new THREE.DataTexture(urbanData(), S.NX, S.NY, THREE.RGBAFormat);
  urbTex.magFilter = urbTex.minFilter = THREE.LinearFilter;
  urbTex.needsUpdate = true;

  const vx = (S.NX - 1) * SUB + 1, vz = (S.NY - 1) * SUB + 1;
  const pos = new Float32Array(vx * vz * 3), idx = [];
  for (let b = 0; b < vz; b++) for (let a = 0; a < vx; a++) {
    const o = (b * vx + a) * 3;
    pos[o] = cellX(a / SUB); pos[o + 2] = cellZ(b / SUB);
  }
  for (let b = 0; b < vz - 1; b++) for (let a = 0; a < vx - 1; a++) {
    const p0 = b * vx + a, p1 = p0 + 1, p2 = p0 + vx, p3 = p2 + 1;
    idx.push(p0, p2, p1, p1, p2, p3);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  g.setIndex(idx);

  let zlo = Infinity, zhi = -Infinity;
  for (const v of S.z) { if (v < zlo) zlo = v; if (v > zhi) zhi = v; }
  zRange = [zlo, zhi];
  wantPhoto = photoUrl;
  const ph = photoOn && photoUrl ? photos.get(photoUrl) : null, sf = surfaceUrl ? photos.get(surfaceUrl) : null, sl = streetsUrl ? photos.get(streetsUrl) : null;
  mesh = new THREE.Mesh(g, material(zlo, zhi, ph || null, sf || null, sl || null));
  mesh.userData.surfaceUrl = surfaceUrl; mesh.userData.streetsUrl = streetsUrl;
  if ((surfaceUrl && !sf) || (streetsUrl && !sl) || (photoOn && photoUrl && !ph)) swapIn();
  mesh.receiveShadow = true;
  mesh.castShadow = true;
  scene.add(mesh);
  refreshGround();
  return mesh;
}

// Heights and kinds changed (levee edits, exaggeration): rewrite vertex heights and the kind texture.
export function refreshGround() {
  const p = mesh.geometry.attributes.position, a = p.array;
  for (let o = 0; o < a.length; o += 3) a[o + 1] = sampleCells(a[o], a[o + 2], groundCell) * W.vex;
  p.needsUpdate = true;
  mesh.geometry.computeVertexNormals();
  mesh.geometry.computeBoundingSphere();
  kindData();
  kindTex.needsUpdate = true;
  uVex.value = W.vex;
}
